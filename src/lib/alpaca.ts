import type { Account, Article, Bar, Clock, Mode, Order, Position, Quote, TradingDay } from "./types";

/** What the trader needs from a broker. Tests use a simulated one with the same shape. */
export interface Broker {
  account(): Promise<Account>;
  clock(): Promise<Clock>;
  calendar(start: string, end: string): Promise<TradingDay[]>;
  positions(): Promise<Position[]>;
  orders(q: { status: "open" | "all"; symbol?: string; after?: string }): Promise<Order[]>;
  orderByClientId(clientId: string): Promise<Order | null>;
  asset(symbol: string): Promise<{ tradable: boolean; exchange: string; name: string } | null>;
  buyBracket(o: { symbol: string; qty: number; stop: number; target: number; clientId: string }): Promise<Order>;
  protect(o: { symbol: string; qty: number; stop: number; target: number; clientId: string }): Promise<Order>;
  sell(o: { symbol: string; qty: number; clientId: string }): Promise<Order>;
  cancel(orderId: string): Promise<void>;
  quotes(symbols: string[]): Promise<Record<string, Quote>>;
  dailyBars(symbols: string[]): Promise<Record<string, Bar[]>>;
  priceAt(symbol: string, at: string): Promise<number | null>;
  news(since: string): Promise<Article[]>;
  /** Every tradable stock on the main US exchanges, with its company name. */
  companies(): Promise<Map<string, string>>;
}

// Paper trading only. There is deliberately no setting that can point this at a live account.
const TRADE = "https://paper-api.alpaca.markets/v2";
const DATA = "https://data.alpaca.markets";

export class AlpacaError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type J = Record<string, any>;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));

function toOrder(o: J): Order {
  return {
    id: o.id, clientId: o.client_order_id, symbol: o.symbol, side: o.side, type: o.type, status: o.status,
    qty: num(o.qty), filledQty: num(o.filled_qty), filledAvg: o.filled_avg_price ? Number(o.filled_avg_price) : null,
    filledAt: o.filled_at ?? null, submittedAt: o.submitted_at ?? o.created_at,
  };
}
const flatten = (list: J[]): Order[] => {
  const seen = new Map<string, Order>();
  const add = (o: J) => { seen.set(o.id, toOrder(o)); for (const l of o.legs ?? []) add(l); };
  list.forEach(add);
  return [...seen.values()];
};
const stripHtml = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/\s+/g, " ").trim();

/** New York wall-clock time to an exact instant, whatever the season. */
export function nyInstant(date: string, hhmm: string): string {
  const guess = new Date(`${date}T${hhmm}:00Z`);
  const shown = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(guess);
  const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const diff = (mins(hhmm) - mins(shown) + 1440) % 1440;
  return new Date(guess.getTime() + diff * 60000).toISOString();
}

/** The publisher behind the link. The feed labels every article with its own name, which says nothing about reliability. */
export function publisher(url: string | null, fallback: string): string {
  try { return new URL(url!).hostname.replace(/^www\./, "").toLowerCase(); } catch { return (fallback || "unknown").toLowerCase(); }
}
let companyCache: { at: number; map: Map<string, string> } | null = null;

export class AlpacaBroker implements Broker {
  constructor(private key: string, private secret: string) {}

  private async call(url: string, init: RequestInit = {}): Promise<any> {
    const reading = !init.method || init.method === "GET";
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          ...init, cache: "no-store", signal: AbortSignal.timeout(12000),
          headers: { "APCA-API-KEY-ID": this.key, "APCA-API-SECRET-KEY": this.secret, "Content-Type": "application/json" },
        });
        if (res.status === 204) return null;
        const text = await res.text();
        if (!res.ok) throw new AlpacaError(res.status, `Alpaca ${res.status}: ${text.slice(0, 300)}`);
        return text ? JSON.parse(text) : null;
      } catch (e) {
        const status = e instanceof AlpacaError ? e.status : 0;
        // Only reads are retried. An order that timed out may still have gone through.
        if (!reading || attempt >= 2 || (status && status !== 429 && status < 500)) throw e;
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
      }
    }
  }
  private post(path: string, body: J) { return this.call(`${TRADE}${path}`, { method: "POST", body: JSON.stringify(body) }); }

  async account() { const a = await this.call(`${TRADE}/account`); return { equity: num(a.equity), lastEquity: num(a.last_equity), cash: num(a.cash) }; }
  async clock() { const c = await this.call(`${TRADE}/clock`); return { now: new Date(c.timestamp).toISOString(), isOpen: !!c.is_open, nextOpen: new Date(c.next_open).toISOString(), nextClose: new Date(c.next_close).toISOString() }; }
  async calendar(start: string, end: string) {
    const list: J[] = await this.call(`${TRADE}/calendar?start=${start}&end=${end}`);
    return list.map((d) => ({ date: d.date, open: nyInstant(d.date, d.open), close: nyInstant(d.date, d.close) }));
  }
  async positions() {
    const list: J[] = await this.call(`${TRADE}/positions`);
    return list.map((p) => ({ symbol: p.symbol, qty: num(p.qty), avgEntry: num(p.avg_entry_price), price: num(p.current_price), marketValue: num(p.market_value) }));
  }
  async orders(q: { status: "open" | "all"; symbol?: string; after?: string }) {
    const p = new URLSearchParams({ status: q.status, limit: "500", nested: "true", direction: "desc" });
    if (q.symbol) p.set("symbols", q.symbol);
    if (q.after) p.set("after", q.after);
    return flatten(await this.call(`${TRADE}/orders?${p}`));
  }
  async orderByClientId(clientId: string) {
    try { return toOrder(await this.call(`${TRADE}/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`)); }
    catch (e) { if (e instanceof AlpacaError && e.status === 404) return null; throw e; }
  }
  async asset(symbol: string) {
    try { const a = await this.call(`${TRADE}/assets/${encodeURIComponent(symbol)}`); return { tradable: !!a.tradable && a.status === "active", exchange: a.exchange, name: a.name }; }
    catch (e) { if (e instanceof AlpacaError && (e.status === 404 || e.status === 422)) return null; throw e; }
  }
  async buyBracket(o: { symbol: string; qty: number; stop: number; target: number; clientId: string }) {
    return toOrder(await this.post("/orders", {
      symbol: o.symbol, qty: String(o.qty), side: "buy", type: "market", time_in_force: "gtc", order_class: "bracket", client_order_id: o.clientId,
      take_profit: { limit_price: o.target.toFixed(2) }, stop_loss: { stop_price: o.stop.toFixed(2) },
    }));
  }
  async protect(o: { symbol: string; qty: number; stop: number; target: number; clientId: string }) {
    return toOrder(await this.post("/orders", {
      symbol: o.symbol, qty: String(o.qty), side: "sell", type: "limit", time_in_force: "gtc", order_class: "oco", client_order_id: o.clientId,
      take_profit: { limit_price: o.target.toFixed(2) }, stop_loss: { stop_price: o.stop.toFixed(2) },
    }));
  }
  async sell(o: { symbol: string; qty: number; clientId: string }) {
    return toOrder(await this.post("/orders", { symbol: o.symbol, qty: String(o.qty), side: "sell", type: "market", time_in_force: "day", client_order_id: o.clientId }));
  }
  async cancel(orderId: string) {
    try { await this.call(`${TRADE}/orders/${orderId}`, { method: "DELETE" }); }
    catch (e) { if (!(e instanceof AlpacaError && (e.status === 404 || e.status === 422))) throw e; } // already gone
  }

  async quotes(symbols: string[]) {
    const out: Record<string, Quote> = {};
    if (!symbols.length) return out;
    const r: J = await this.call(`${DATA}/v2/stocks/snapshots?symbols=${symbols.map(encodeURIComponent).join(",")}&feed=iex`);
    for (const [s, v] of Object.entries((r.snapshots ?? r) as Record<string, J | null>)) {
      if (!v?.latestTrade) continue;
      out[s] = { price: num(v.latestTrade.p), tradeTime: v.latestTrade.t, bid: num(v.latestQuote?.bp), ask: num(v.latestQuote?.ap), prevClose: num(v.prevDailyBar?.c) };
    }
    return out;
  }
  async dailyBars(symbols: string[]) {
    if (!symbols.length) return {};
    const start = new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 10);
    const end = new Date(Date.now() - 20 * 60000).toISOString(); // the free plan withholds the latest 15 minutes
    const r: J = await this.call(`${DATA}/v2/stocks/bars?symbols=${symbols.map(encodeURIComponent).join(",")}&timeframe=1Day&start=${start}&end=${end}&limit=10000&feed=sip&adjustment=split`);
    return Object.fromEntries(Object.entries((r.bars ?? {}) as Record<string, J[]>).map(([s, b]) => [s, b.map((x) => ({ t: x.t, h: x.h, l: x.l, c: x.c, v: x.v }))]));
  }
  async priceAt(symbol: string, at: string) {
    const t = Date.parse(at), limit = Date.now() - 16 * 60000;
    const get = async (feed: string, end: number) => {
      const r: J = await this.call(`${DATA}/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=5Min&start=${new Date(t - 4 * 86400000).toISOString()}&end=${new Date(end).toISOString()}&limit=1&sort=desc&feed=${feed}`);
      return r.bars?.[0]?.c ? Number(r.bars[0].c) : null;
    };
    return t < limit ? get("sip", t) : get("iex", t);
  }
  async news(since: string) {
    const out: Article[] = [];
    let token = "";
    for (let page = 0; page < 40; page++) {
      const p = new URLSearchParams({ start: since, sort: "desc", limit: "50", include_content: "true" });
      if (token) p.set("page_token", token);
      const r: J = await this.call(`${DATA}/v1beta1/news?${p}`);
      for (const n of (r.news ?? []) as J[])
        out.push({ id: `n${n.id}`, source: publisher(n.url, n.source), headline: stripHtml(n.headline ?? ""), summary: stripHtml(n.summary ?? ""), content: stripHtml(n.content ?? "").slice(0, 2500), url: n.url || null, symbols: n.symbols ?? [], publishedAt: n.created_at });
      token = r.next_page_token;
      if (!token) return out;
    }
    return out;
  }
  async companies() {
    if (companyCache && Date.now() - companyCache.at < 12 * 3600000) return companyCache.map;
    const list: J[] = await this.call(`${TRADE}/assets?status=active&asset_class=us_equity`);
    const map = new Map(list.filter((a) => a.tradable && ["NYSE", "NASDAQ", "AMEX", "ARCA", "BATS"].includes(a.exchange)).map((a) => [a.symbol as string, String(a.name ?? "")]));
    companyCache = { at: Date.now(), map };
    return map;
  }
}

export function mode(): Mode { return process.env.PILOT_MODE === "GRADED" ? "GRADED" : "TEST"; }
export function brokerFromEnv(): Broker {
  const m = mode();
  const key = process.env[`ALPACA_${m}_KEY_ID`], secret = process.env[`ALPACA_${m}_SECRET`];
  if (!key || !secret) throw new Error(`Alpaca keys for the ${m} paper account are not set`);
  return new AlpacaBroker(key.trim(), secret.trim());
}

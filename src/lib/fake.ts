import { AlpacaError, type Broker } from "./alpaca";
import type { Judge } from "./judge";
import type { Article, Order, TradingDay, Verdict } from "./types";

type FakeOrder = Order & { group?: string };
const live = (o: Order) => !["filled", "canceled", "rejected"].includes(o.status);

/** A simulated broker for tests. Like Alpaca, it reserves shares for waiting sell orders and refuses to sell them twice. */
export class FakeBroker implements Broker {
  t = Date.now();
  isOpen = true;
  cash = 100000;
  price: Record<string, number> = { SPY: 600 };
  before: Record<string, number> = {};
  held: Record<string, { qty: number; avg: number }> = {};
  all: FakeOrder[] = [];
  articles: Article[] = [];
  loseReplyOnBuy = false;
  failBuy = false;
  calls = { buy: 0 };
  days: TradingDay[];
  private seq = 0;

  constructor() {
    // Trading days around the real "now", each open from two hours before it to four hours after.
    this.days = [-4, -3, -2, -1, 0, 1, 2].map((n) => {
      const x = this.t + n * 86400000;
      return { date: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(x), open: new Date(x - 2 * 3600000).toISOString(), close: new Date(x + 4 * 3600000).toISOString() };
    });
  }

  async account() {
    const equity = this.cash + Object.entries(this.held).reduce((n, [s, p]) => n + p.qty * this.price[s], 0);
    return { equity, lastEquity: 100000, cash: this.cash };
  }
  async clock() { return { now: new Date(this.t).toISOString(), isOpen: this.isOpen, nextOpen: "", nextClose: "" }; }
  async calendar() { return this.days; }
  async positions() {
    return Object.entries(this.held).filter(([, p]) => p.qty > 0).map(([symbol, p]) => ({ symbol, qty: p.qty, avgEntry: p.avg, price: this.price[symbol], marketValue: p.qty * this.price[symbol] }));
  }
  async orders(q: { status: "open" | "all"; symbol?: string }) {
    return this.all.filter((o) => (!q.symbol || o.symbol === q.symbol) && (q.status === "all" || live(o))).map((o) => ({ ...o }));
  }
  async orderByClientId(id: string) { return this.all.find((o) => o.clientId === id) ?? null; }
  async asset() { return { tradable: true, exchange: "NASDAQ", name: "Test" }; }

  private make(o: Partial<FakeOrder>): FakeOrder {
    const n = ++this.seq;
    const x: FakeOrder = { id: `o${n}`, clientId: `auto${n}`, symbol: "", side: "sell", type: "market", status: "new", qty: 0, filledQty: 0, filledAvg: null, filledAt: null, submittedAt: new Date().toISOString(), ...o };
    this.all.push(x);
    return x;
  }
  fill(o: FakeOrder, price = this.price[o.symbol]) {
    const p = (this.held[o.symbol] ??= { qty: 0, avg: 0 });
    if (o.side === "buy") { p.avg = price; p.qty += o.qty; this.cash -= o.qty * price; } else { p.qty -= o.qty; this.cash += o.qty * price; }
    Object.assign(o, { filledQty: o.qty, filledAvg: price, filledAt: new Date().toISOString(), status: "filled" });
    if (o.side === "sell" && o.group) for (const x of this.all) if (x.group === o.group && x !== o && live(x)) x.status = "canceled";
  }
  private legs(symbol: string, qty: number, group: string) {
    this.make({ symbol, qty, group, type: "stop", status: "held" });
    return this.make({ symbol, qty, group, type: "limit" });
  }
  private free(symbol: string) {
    return (this.held[symbol]?.qty ?? 0) - this.all.filter((o) => o.symbol === symbol && o.side === "sell" && o.status === "new").reduce((n, o) => n + o.qty, 0);
  }
  async buyBracket(o: { symbol: string; qty: number; stop: number; target: number; clientId: string }) {
    this.calls.buy++;
    if (this.failBuy) throw new Error("network down");
    if (this.all.some((x) => x.clientId === o.clientId)) throw new AlpacaError(422, "client_order_id must be unique");
    const e = this.make({ symbol: o.symbol, side: "buy", qty: o.qty, clientId: o.clientId });
    this.fill(e);
    this.legs(o.symbol, o.qty, e.id);
    if (this.loseReplyOnBuy) throw new Error("timed out");
    return e;
  }
  async protect(o: { symbol: string; qty: number; clientId: string }) {
    if (this.free(o.symbol) < o.qty) throw new AlpacaError(403, "insufficient qty available");
    return this.legs(o.symbol, o.qty, o.clientId);
  }
  async sell(o: { symbol: string; qty: number; clientId: string }) {
    if (this.free(o.symbol) < o.qty) throw new AlpacaError(403, "insufficient qty available for order");
    const x = this.make({ symbol: o.symbol, qty: o.qty, clientId: o.clientId });
    this.fill(x);
    return x;
  }
  async cancel(id: string) {
    const o = this.all.find((x) => x.id === id)!;
    for (const x of this.all) if (live(x) && (x === o || (o.group && x.group === o.group))) x.status = "canceled";
  }
  async quotes(symbols: string[]) {
    return Object.fromEntries(symbols.filter((s) => this.price[s]).map((s) => [s, { price: this.price[s], tradeTime: new Date().toISOString(), bid: this.price[s] - 0.01, ask: this.price[s] + 0.01, prevClose: this.price[s] }]));
  }
  async dailyBars(symbols: string[]) {
    return Object.fromEntries(symbols.map((s) => [s, Array.from({ length: 14 }, () => ({ t: "", h: 102, l: 98, c: 100, v: 5_000_000 }))]));
  }
  async priceAt(s: string) { return this.before[s] ?? this.price[s]; }
  async news() { return this.articles; }
  async companies() { return new Map([...new Set([...Object.keys(this.price), "ZZZ"])].map((s) => [s, `${s} Inc. Common Stock`])); }
  addNews(symbol: string, o: Partial<Article> = {}) {
    this.price[symbol] ??= 100;
    const id = `n${this.articles.length + 1}`;
    this.articles.push({ id, source: "benzinga", headline: `${symbol} wins a record five-year supply contract`, summary: "", content: "", url: `https://news.example/${id}`, symbols: [symbol], publishedAt: new Date(Date.now() - 20 * 60000).toISOString(), ...o });
  }
}

export const fakeJudge = (over: Partial<Verdict> = {}, ok = true): Judge => async (articles) => ({
  verdicts: ok ? articles.map((a) => ({ articleId: a.id, symbol: a.symbols[0], eventType: "contract_win", direction: "positive", strength: 0.8, mainSubject: true, explainsPastMove: false, breaksNotes: false, sector: "technology", quote: "wins a record five-year supply contract", reason: "A large new order should lift sales.", ...over })) : [],
  call: { id: crypto.randomUUID(), at: new Date().toISOString(), purpose: "news", model: "fake", tokensIn: 1, tokensOut: 1, costUsd: 0, ok, error: ok ? null : "down" },
});

import { brokerFromEnv, mode } from "./alpaca";

/** Read-only prices for the dashboards. Cached, so visitors can never use up the trader's Alpaca allowance. */
export type Live = {
  at: number; open: boolean; nextOpen: string; nextClose: string; equity: number; lastEquity: number; cash: number;
  positions: { symbol: string; qty: number; price: number; value: number; prevClose: number | null }[]; spy: { price: number; prevClose: number } | null;
};
export type Prices = Record<string, [number, number][]>; // symbol to [time, price], every 5 minutes

const kept = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ms: number, get: () => Promise<T>): Promise<T> {
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
  const value = get();
  kept.set(key, { at: Date.now(), value });
  value.catch(() => kept.delete(key));
  return value;
}

export const live = () => cached("live", 12000, async (): Promise<Live> => {
  const b = brokerFromEnv();
  const [clock, account, positions] = await Promise.all([b.clock(), b.account(), b.positions()]);
  const quotes = await b.quotes([...positions.map((p) => p.symbol), "SPY"]).catch(() => ({} as Awaited<ReturnType<typeof b.quotes>>));
  return {
    at: Date.now(), open: clock.isOpen, nextOpen: clock.nextOpen, nextClose: clock.nextClose, ...account,
    positions: positions.map((p) => ({ symbol: p.symbol, qty: p.qty, price: p.price, value: p.marketValue, prevClose: quotes[p.symbol]?.prevClose || null })),
    spy: quotes.SPY ? { price: quotes.SPY.price, prevClose: quotes.SPY.prevClose } : null,
  };
});

export const prices = (symbols: string[]) => cached(`prices:${symbols.join()}`, 60000, async (): Promise<Prices> => {
  const name = mode(), out: Prices = {};
  const headers = { "APCA-API-KEY-ID": process.env[`ALPACA_${name}_KEY_ID`]!.trim(), "APCA-API-SECRET-KEY": process.env[`ALPACA_${name}_SECRET`]!.trim() };
  let token = "";
  for (let page = 0; page < 4; page++) {
    const q = new URLSearchParams({ symbols: symbols.join(","), timeframe: "5Min", start: new Date(Date.now() - 5 * 86400000).toISOString(), limit: "10000", feed: "iex" });
    if (token) q.set("page_token", token);
    const r = await fetch(`https://data.alpaca.markets/v2/stocks/bars?${q}`, { headers, cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`prices ${r.status}`);
    const j = await r.json();
    for (const [s, bars] of Object.entries((j.bars ?? {}) as Record<string, { t: string; c: number }[]>)) (out[s] ??= []).push(...bars.map((x): [number, number] => [Date.parse(x.t) + 300000, x.c]));
    token = j.next_page_token;
    if (!token) break;
  }
  return out;
});

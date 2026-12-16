import type { View } from "@/lib/view";
import type { Trade } from "@/lib/types";

export const usd = (n: number, d = 2) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d });
export const change = (n: number) => `${n > 0 ? "+" : ""}${usd(n)}`;
export const pct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
export const tone = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : undefined);
export const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST` : "");
export const words = (s: string) => s.replace(/_/g, " ");
export const site = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; } };

export function Nav({ on }: { on: "anand" | "karthik" | "family" }) {
  const item = (k: typeof on, href: string, text: string) => <a href={href} aria-current={on === k ? "page" : undefined}>{text}</a>;
  return <nav aria-label="Views"><strong>Anchorline pilot</strong>{item("anand", "/", "Mr Anand")}{item("karthik", "/karthik", "Karthik")}{item("family", "/family", "Family")}</nav>;
}

export function Down({ on }: { on: "anand" | "karthik" | "family" }) {
  return <><Nav on={on} /><main><h1>The records can&apos;t be reached right now</h1><p>Trading runs separately from this page, and stop-losses stay in place at the broker. Please refresh in a minute.</p></main></>;
}

export function Status({ v }: { v: View }) {
  const late = v.tick && Date.now() - Date.parse(v.tick.at) > 25 * 60000;
  return <p className={late ? "warn" : "soft"}>{v.rehearsal ? "Rehearsal account. " : ""}Paper money only, no real money is used. {v.tick ? `${late ? "The system has not checked in since" : "Last checked"} ${when(v.tick.at)}.` : "Not started yet."}</p>;
}

/** Percentage gain on a trade: final if sold, otherwise at the latest price on record. */
export function result(t: Trade, v: View): { usd: number; pct: number } | null {
  if (t.pnl !== null && t.pnlPct !== null) return { usd: t.pnl, pct: t.pnlPct };
  const p = v.snap?.positions.find((x) => x.symbol === t.symbol);
  return p && t.entryPrice ? { usd: (p.price - t.entryPrice) * p.qty, pct: (p.price / t.entryPrice - 1) * 100 } : null;
}

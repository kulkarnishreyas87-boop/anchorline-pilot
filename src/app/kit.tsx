"use client";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Desk, DeskTrade } from "@/lib/desk";
import type { Live, Prices } from "@/lib/market";

export const usd = (n: number, d = 2) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
export const change = (n: number, d = 2) => `${n > 0 ? "+" : ""}${usd(n, d)}`;
export const pct = (n: number, d = 2) => `${n > 0 ? "+" : ""}${n.toFixed(d)}%`;
export const tone = (n: number | null | undefined) => (!n ? "" : n > 0 ? "up" : "down");
export const words = (s: string) => { const x = s.replace(/_/g, " "); return x.charAt(0).toUpperCase() + x.slice(1); };
export const site = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; } };
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const india = (t: number | string) => new Date((typeof t === "number" ? t : Date.parse(t)) + 5.5 * 3600000);
export const clock = (t: number | string) => { const d = india(t), h = d.getUTCHours(); return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
export const day = (t: number | string) => { const d = india(t); return `${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`; };
export const when = (t: number | string | null) => (t ? `${day(t)}, ${clock(t)}` : "");
const span = (ms: number) => { const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60); return h >= 48 ? `${Math.round(h / 24)} days` : h ? `${h}h ${m % 60}m` : `${m}m`; };

export const isOpen = (t: DeskTrade) => t.status === "open" || t.status === "exiting";
export type Holding = { symbol: string; qty: number; price: number; value: number; dayPct: number | null; trade: DeskTrade | null; gain: number | null; gainPct: number | null };

function useDesk(d: Desk) {
  const [live, setLive] = useState<Live | null>(null), [prices, setPrices] = useState<Prices>({}), [failed, setFailed] = useState(false);
  useEffect(() => {
    let stop = false;
    const get = async <T,>(url: string, use: (v: T) => void, bad?: () => void) => { try { const r = await fetch(url); if (stop || r.status === 204) return; if (!r.ok) throw 0; const v = await r.json(); if (!stop) use(v); } catch { if (!stop) bad?.(); } };
    const now = () => { if (!document.hidden) void get<Live>("/api/live", (v) => { setLive(v); setFailed(false); }, () => setFailed(true)); };
    const past = () => { if (!document.hidden) void get<Prices>("/api/prices", setPrices); };
    now(); past();
    const a = setInterval(now, 15000), b = setInterval(past, 120000);
    const back = () => { now(); };
    document.addEventListener("visibilitychange", back);
    return () => { stop = true; clearInterval(a); clearInterval(b); document.removeEventListener("visibilitychange", back); };
  }, []);
  return useMemo(() => {
    const at = live?.at ?? (d.snap ? Date.parse(d.snap.at) : null);
    const list = live ? live.positions : (d.snap?.positions ?? []).map((p) => ({ symbol: p.symbol, qty: p.qty, price: p.price, value: p.marketValue, prevClose: null as number | null }));
    const holdings: Holding[] = list.map((p) => {
      const trade = d.trades.find((t) => t.symbol === p.symbol && isOpen(t)) ?? null, e = trade?.entryPrice ?? null;
      return { symbol: p.symbol, qty: p.qty, price: p.price, value: p.value, dayPct: p.prevClose ? (p.price / p.prevClose - 1) * 100 : null, trade, gain: e ? (p.price - e) * p.qty : null, gainPct: e ? (p.price / e - 1) * 100 : null };
    }).sort((a, b) => b.value - a.value);
    const equity = live?.equity ?? d.snap?.equity ?? null, cash = live?.cash ?? d.snap?.cash ?? null, gain = equity !== null && d.start ? equity - d.start : null;
    const points = live && d.points.length && live.at > d.points.at(-1)![0] ? [...d.points, [live.at, live.equity] as [number, number]] : d.points;
    const closed = d.trades.filter((t) => t.status === "closed");
    return { d, live, prices, failed, at, holdings, equity, cash, gain, gainPct: gain !== null && d.start ? (gain / d.start) * 100 : null, today: live ? live.equity - live.lastEquity : null, points, closed, wins: closed.filter((t) => (t.pnl ?? 0) > 0).length };
  }, [d, live, prices, failed]);
}
export type State = ReturnType<typeof useDesk>;
const Ctx = createContext<State | null>(null);
export const useLiveDesk = () => useContext(Ctx)!;

/** What a trade has made: final if sold, otherwise at the latest price. */
export function result(t: DeskTrade, s: State): { usd: number; pct: number } | null {
  if (t.pnl !== null && t.pnlPct !== null) return { usd: t.pnl, pct: t.pnlPct };
  const h = s.holdings.find((x) => x.trade?.id === t.id);
  return h && h.gain !== null ? { usd: h.gain, pct: h.gainPct! } : null;
}

/** A figure that briefly lights up when the live price moves it. */
export function Num({ value, children, className = "" }: { value: number | null; children: React.ReactNode; className?: string }) {
  const last = useRef(value), el = useRef<HTMLSpanElement>(null), born = useRef(0);
  useEffect(() => { born.current = Date.now(); }, []);
  useEffect(() => {
    if (last.current !== null && value !== null && value !== last.current && Date.now() - born.current > 8000 && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      el.current?.animate([{ background: `var(--${value > last.current ? "up" : "down"}-wash)` }, { background: "transparent" }], { duration: 1100, easing: "ease-out" });
    last.current = value;
  }, [value]);
  return <span ref={el} className={`num ${className}`}>{children}</span>;
}
export const Gain = ({ usd: u, pct: p, d = 2 }: { usd: number; pct: number; d?: number }) => <Num value={u} className={tone(u)}>{change(u, d)} <span className="thin">({pct(p)})</span></Num>;

function Theme() {
  const flip = () => { const r = document.documentElement, dark = r.dataset.theme ? r.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches; r.dataset.theme = dark ? "light" : "dark"; try { localStorage.setItem("theme", r.dataset.theme); } catch { /* private window */ } };
  return <button className="icon" onClick={flip} aria-label="Switch between light and dark"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor" /></svg></button>;
}

function Market() {
  const s = useLiveDesk(), [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(t); }, []);
  if (!s.live || !now) return <span className="market">{s.failed ? "Live prices unavailable" : s.at ? `Prices from ${when(s.at)}` : "Not started"}</span>;
  return <span className={`market ${s.live.open ? "is-open" : ""}`}><i aria-hidden />{s.live.open ? <>US market open <span className="thin">closes in {span(Date.parse(s.live.nextClose) - now)}</span></> : <>US market closed <span className="thin">opens in {span(Date.parse(s.live.nextOpen) - now)}</span></>}</span>;
}

export type Who = "anand" | "karthik" | "family";
function Bar({ on }: { on: Who }) {
  const s = useLiveDesk(), spy = s.live?.spy, p = spy?.prevClose ? (spy.price / spy.prevClose - 1) * 100 : null;
  const link = (k: Who, href: string, text: string) => <a href={href} aria-current={on === k ? "page" : undefined}>{text}</a>;
  return (
    <header className="bar">
      <a className="brand" href="/"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><path d="M12 2v19M5 13c0 5 3.5 8 7 8s7-3 7-8M8 8h8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>Anchorline</a>
      <nav aria-label="Dashboards">{link("anand", "/", "Overview")}{link("karthik", "/karthik", "Trades")}{link("family", "/family", "Family")}</nav>
      <div className="feed">{spy && <span className="spy">S&amp;P 500 fund <Num value={spy.price}>{usd(spy.price)}</Num> {p !== null && <span className={tone(p)}>{pct(p)}</span>}</span>}<Market /><Theme /></div>
    </header>
  );
}

export function Frame({ d, on, children }: { d: Desk; on: Who; children: React.ReactNode }) {
  const s = useDesk(d), quiet = d.checkedAt && d.loadedAt - Date.parse(d.checkedAt) > 25 * 60000;
  return <Ctx.Provider value={s}>
    <Bar on={on} />
    {quiet && <p className="alert" role="status">The system has not checked in since {when(d.checkedAt)}. Stop-losses stay in place at the broker.</p>}
    {children}
    <footer><span>{d.rehearsal ? "Rehearsal account. " : ""}Paper money only. No real money is used.</span><span>{d.checkedAt && `System last checked ${when(d.checkedAt)} IST`}</span></footer>
  </Ctx.Provider>;
}
export function Panel({ title, aside, children, className = "" }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={`panel ${className}`}><header><h2>{title}</h2>{aside && <div className="aside">{aside}</div>}</header>{children}</section>;
}

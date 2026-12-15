import { mode } from "@/lib/alpaca";
import { PgStore } from "@/lib/store";
import type { AiCall, Decision, Snapshot, TickLog, Trade } from "@/lib/types";

export const dynamic = "force-dynamic";

const usd = (n: number, d = 2) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d });
const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST` : "");
const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const STATUS: Record<Trade["status"], string> = { planned: "Sending order", submitted: "Order sent", open: "Holding", exiting: "Selling", closed: "Sold", failed: "Not bought" };

async function load() {
  if (!process.env.DATABASE_URL) return null;
  try {
    const s = new PgStore(mode());
    const [trades, decisions, snaps, ticks, ai] = await Promise.all([s.list<Trade>("trade", 300), s.list<Decision>("decision", 40), s.list<Snapshot>("snapshot", 1), s.list<TickLog>("tick", 1), s.list<AiCall>("ai", 500)]);
    return { trades, decisions, snap: snaps[0], tick: ticks[0], ai };
  } catch (e) { console.error("page could not load records:", (e as Error).message); return null; }
}

export default async function Page() {
  const d = await load();
  if (!d) return <main><h1>Anchorline pilot</h1><p>The records can't be reached right now. Trading runs separately from this page. Please refresh in a minute.</p></main>;
  const today = day(new Date().toISOString());
  const todays = d.ai.filter((c) => day(c.at) === today);
  const cost = todays.reduce((n, c) => n + (c.costUsd ?? 0), 0);
  const closed = d.trades.filter((t) => t.status === "closed");
  const gain = closed.reduce((n, t) => n + (t.pnl ?? 0), 0);
  return (
    <main>
      <h1>Anchorline pilot</h1>
      <p className="soft">{mode() === "TEST" ? "Rehearsal account" : "Pilot account"}, paper money only. {d.tick ? `Last checked ${when(d.tick.at)}.` : "Not started yet."}</p>
      <dl className="facts">
        <div><dt>Portfolio value</dt><dd>{d.snap ? usd(d.snap.equity) : "No data yet"}</dd></div>
        <div><dt>Cash</dt><dd>{d.snap ? usd(d.snap.cash) : "No data yet"}</dd></div>
        <div><dt>Completed trades</dt><dd>{closed.length}</dd></div>
        <div><dt>Result of completed trades</dt><dd className={gain < 0 ? "down" : "up"}>{usd(gain)}</dd></div>
        <div><dt>AI cost today</dt><dd>{usd(cost, 4)}</dd></div>
      </dl>
      <h2>Trades</h2>
      {d.trades.length === 0 && <p className="soft">No trades yet. The system buys only when a specific piece of news passes every check.</p>}
      {d.trades.map((t) => (
        <article className="trade" key={t.id}>
          <h3><span>{t.symbol}, {STATUS[t.status]}</span>{t.pnl !== null && <span className={t.pnl < 0 ? "down" : "up"}>{usd(t.pnl)} ({t.pnlPct}%)</span>}</h3>
          <p className="soft">{t.entryPrice ? `${t.qty} shares at ${usd(t.entryPrice)}, ${when(t.entryAt)}` : `${t.plannedQty} shares planned`}{t.exitPrice ? `. Sold at ${usd(t.exitPrice)}, ${when(t.closedAt)}` : ""}</p>
          <p><a href={t.url} rel="noreferrer" target="_blank">{t.headline}</a></p>
          {t.exitReason && <p>{t.exitReason}</p>}
          <details><summary>Full reason for {t.symbol}</summary><p>{t.reason}</p></details>
        </article>
      ))}
      <h2>Latest decisions</h2>
      {d.decisions.length === 0 ? <p className="soft">No decisions yet.</p> : (
        <ul className="plain">{d.decisions.filter((x) => x.action !== "buy").map((x) => (
          <li key={x.id}><strong>{x.symbol}</strong> {x.action === "skip" ? "not bought" : x.action === "trim" ? "reduced" : "sold"}: {x.why} {x.url && <a href={x.url} rel="noreferrer" target="_blank">{x.headline}</a>} <span className="soft">{when(x.at)}</span></li>
        ))}</ul>
      )}
    </main>
  );
}

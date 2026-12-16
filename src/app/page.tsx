import { loadView } from "@/lib/view";
import { ValueChart } from "./chart";
import { Down, Nav, Status, change, pct, result, tone, usd, when } from "./ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mr Anand: overall summary | Anchorline pilot" };

export default async function Anand() {
  const v = await loadView();
  if (!v) return <Down on="anand" />;
  const g = v.start ? (v.gain / v.start) * 100 : 0, best = [...v.closed].sort((a, b) => (b.pnl ?? 0) - (a.pnl ?? 0));
  const invested = v.snap ? v.snap.equity - v.snap.cash : 0;
  return (
    <><Nav on="anand" /><main>
      <p className="soft">Overall summary for Mr Anand</p>
      <h1>{v.snap ? <>The pilot is worth {usd(v.snap.equity, 0)}, <span className={tone(v.gain)}>{v.gain === 0 ? "unchanged" : `${v.gain > 0 ? "up" : "down"} ${usd(Math.abs(v.gain), 0)} (${pct(g)})`}</span> since it began</> : "The pilot has not started yet"}</h1>
      <Status v={v} />
      <dl className="facts">
        <div><dt>Completed trades</dt><dd>{v.closed.length}</dd></div>
        <div><dt>Made money</dt><dd>{v.closed.length ? `${v.wins} of ${v.closed.length}` : "None yet"}</dd></div>
        <div><dt>Stocks held now</dt><dd>{v.held.length}</dd></div>
        <div><dt>In stocks / in cash</dt><dd>{v.snap ? `${Math.round((invested / v.snap.equity) * 100)}% / ${Math.round((v.snap.cash / v.snap.equity) * 100)}%` : "No data yet"}</dd></div>
      </dl>
      {v.start && <ValueChart label="Portfolio value" start={v.start} points={v.curve.map((p) => ({ at: p.at, value: p.equity }))} />}
      <h2>How it works</h2>
      <p>The system reads US company news all day. It buys only when one specific piece of good news passes every check, holds no more than {v.rules.maxPositionPct}% in any one stock, and sells within {v.rules.maxHoldDays} trading day{v.rules.maxHoldDays === 1 ? "" : "s"}. A stop-loss limits the damage when it is wrong.</p>
      {best.length > 0 && <><h2>{best.length > 1 ? "Best and worst completed trades" : "First completed trade"}</h2><ul className="plain">{[best[0], ...(best.length > 1 ? [best.at(-1)!] : [])].map((t) => <li key={t.id}><strong>{t.symbol}</strong> <span className={tone(t.pnl!)}>{change(t.pnl!)} ({pct(t.pnlPct!)})</span><br />{t.headline}</li>)}</ul></>}
      <h2>Held now</h2>
      {v.held.length === 0 ? <p className="soft">Nothing is held at the moment.</p> : <ul className="plain">{v.held.map((t) => { const r = result(t, v); return <li key={t.id}><strong>{t.symbol}</strong> {r && <span className={tone(r.usd)}>{change(r.usd)} ({pct(r.pct)})</span>}<br />{t.headline} <span className="soft">Bought {when(t.entryAt)}</span></li>; })}</ul>}
      <p className="soft">Every trade, with its full reason, is on <a href="/karthik">Karthik&apos;s page</a>.</p>
    </main></>
  );
}

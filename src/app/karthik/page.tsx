import { describe } from "@/lib/inbox";
import { loadView } from "@/lib/view";
import type { Trade } from "@/lib/types";
import { Down, Nav, Status, change, pct, result, site, tone, usd, when, words } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Karthik: every trade | Anchorline pilot" };

const STATUS: Record<Trade["status"], string> = { planned: "Sending order", submitted: "Order sent", open: "Holding", exiting: "Selling", closed: "Sold", failed: "Not bought" };

export default async function Karthik() {
  const v = await loadView();
  if (!v) return <Down on="karthik" />;
  const r = v.rules, total = v.costs.reduce((n, [, c]) => n + c.usd, 0);
  return (
    <><Nav on="karthik" /><main>
      <p className="soft">For Karthik</p>
      <h1>{v.trades.length === 0 ? "No trades yet" : `${v.trades.length} trade${v.trades.length === 1 ? "" : "s"}: ${v.closed.length} completed, ${v.trades.length - v.closed.length} open`}</h1>
      <Status v={v} />
      <p className="jump"><a href="#trades">Trades</a> <a href="#cost">Running cost</a> <a href="#conditions">Conditions</a> <a href="#sources">Source trust</a> <a href="#skipped">Not bought</a> <a href="#emails">Emails</a></p>
      <dl className="facts">
        <div><dt>Portfolio value</dt><dd>{v.snap ? usd(v.snap.equity) : "No data yet"}</dd></div>
        <div><dt>Since the start</dt><dd className={tone(v.gain)}>{change(v.gain)}</dd></div>
        <div><dt>Cash</dt><dd>{v.snap ? usd(v.snap.cash) : "No data yet"}</dd></div>
        <div><dt>AI cost today</dt><dd>{usd(v.costs[0]?.[0] === new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) ? v.costs[0][1].usd : 0, 3)}</dd></div>
      </dl>

      <h2 id="trades">Every trade and its reason</h2>
      {v.trades.length === 0 && <p className="soft">The system buys only when a specific piece of news passes every check.</p>}
      {v.trades.map((t) => { const x = result(t, v); return (
        <article className="trade" key={t.id}>
          <h3><span>{t.symbol} <small>{STATUS[t.status]}</small></span>{x && <span className={tone(x.usd)}>{change(x.usd)} ({pct(x.pct)})</span>}</h3>
          <p><a href={t.url} rel="noreferrer" target="_blank">{t.headline}</a> <span className="soft">{site(t.url)}, published {when(t.publishedAt)}</span></p>
          <p className="soft">{t.entryPrice ? `Bought ${t.qty} shares at ${usd(t.entryPrice)}, ${when(t.entryAt)}.` : `${t.plannedQty} shares ordered.`} {t.exitPrice ? `Sold at ${usd(t.exitPrice)}, ${when(t.closedAt)}.` : `Stop-loss ${usd(t.stop)}, target ${usd(t.target)}.`}</p>
          {t.status === "closed" && <p>Why sold: {t.exitReason}</p>}
          <details><summary>Full reason for buying {t.symbol}</summary><p>{t.reason}</p></details>
        </article>); })}

      <h2 id="cost">Daily running cost</h2>
      <p>{usd(total, 2)} so far, all of it for AI reading. Hosting, database, email, market data and the timer are on free plans.</p>
      {v.costs.length > 0 && <div className="scroll"><table><thead><tr><th>Day (India)</th><th className="n">AI calls</th><th className="n">Cost</th></tr></thead><tbody>{v.costs.map(([d, c]) => <tr key={d}><td>{new Date(`${d}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</td><td className="n">{c.calls}</td><td className="n">{usd(c.usd, 3)}</td></tr>)}</tbody></table></div>}

      <h2 id="conditions">Conditions in force</h2>
      <p>At most {r.maxPositionPct}% in one stock, {r.maxPositions} stocks at a time, {r.cashReservePct}% kept in cash, sold within {r.maxHoldDays} trading day{r.maxHoldDays === 1 ? "" : "s"}. {r.closeAll ? "Selling everything, buying stopped." : r.paused ? "Buying is paused." : "Buying is on."}</p>
      {v.changes.length === 0 ? <p className="soft">No changes have been emailed yet. Reply to any report to change a condition.</p> : <ul className="plain">{v.changes.map((c) => <li key={c.id}><span className="soft">Emailed {when(c.at)}</span>{describe(c).map((l) => <p key={l}>{l}</p>)}</li>)}</ul>}

      <h2 id="sources">How far each source is trusted</h2>
      <p>Trust starts between 0.50 and 0.65 and moves after each completed trade, judged against the S&amp;P 500. Lower trust means stronger news is needed to buy.</p>
      {v.trust.length === 0 ? <p className="soft">Changes appear after the first completed trade.</p> : <div className="scroll"><table><thead><tr><th>Source or kind of news</th><th className="n">Trades</th><th className="n">Beat the market</th><th className="n">Trust before</th><th className="n">Trust now</th></tr></thead><tbody>{v.trust.map((t) => <tr key={t.key}><td>{words(t.key.replace(/^source:/, "").replace(/^kind:/, "Kind: "))}</td><td className="n">{t.n}</td><td className="n">{t.wins}</td><td className="n">{t.history[0]?.before.toFixed(3)}</td><td className="n">{t.score.toFixed(3)}</td></tr>)}</tbody></table></div>}

      <h2 id="skipped">Considered but not bought</h2>
      {v.decisions.filter((d) => d.action === "skip").length === 0 ? <p className="soft">Nothing yet.</p> : <ul className="plain">{v.decisions.filter((d) => d.action === "skip").slice(0, 25).map((d) => <li key={d.id}><strong>{d.symbol}</strong> {d.why}<br />{d.url && <a href={d.url} rel="noreferrer" target="_blank">{d.headline}</a>} <span className="soft">{when(d.at)}</span></li>)}</ul>}

      <h2 id="emails">Emails</h2>
      {v.mails.length + v.reports.length === 0 ? <p className="soft">No emails yet. The daily report goes out at {r.reportTime} IST on US trading days.</p> : <>
        {v.reports.map((x) => <details key={x.id}><summary>{x.subject} ({x.status === "sent" ? "sent" : "not sent yet"})</summary><pre>{x.text}</pre></details>)}
        <ul className="plain">{v.mails.filter((m) => !m.auto).map((m) => <li key={m.id}><strong>{m.trusted ? "Karthik's address" : "Another sender"}</strong>: {m.subject} <span className="soft">{when(m.at)}</span><p>{m.trusted ? m.outcome ?? "Waiting to be read" : "Not followed. Only Karthik can change the pilot."}</p></li>)}</ul></>}
    </main></>
  );
}

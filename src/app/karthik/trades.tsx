"use client";
import { useEffect, useState } from "react";
import type { Desk, DeskTrade } from "@/lib/desk";
import { Chart } from "../charts";
import { Frame, Num, change, clock, day, isOpen, pct, result, site, tone, useLiveDesk, usd, when, words } from "../kit";
import { Watch } from "../watch";

export function Trades({ d }: { d: Desk }) { return <Frame d={d} on="karthik"><div className="desk"><Watch /><Body /></div></Frame>; }

const STATUS: Record<DeskTrade["status"], string> = { planned: "Sending", submitted: "Order sent", open: "Holding", exiting: "Selling", closed: "Sold", failed: "Not bought" };
const TABS = [["trades", "Trades"], ["skipped", "Not bought"], ["cost", "Running cost"], ["conditions", "Conditions"], ["sources", "Source trust"], ["emails", "Emails"]] as const;
type Tab = (typeof TABS)[number][0];
type Sort = "time" | "gain" | "symbol";

function Body() {
  const s = useLiveDesk(), { d } = s, [tab, setTab] = useState<Tab>("trades"), [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const go = () => {
      const h = decodeURIComponent(location.hash.slice(1));
      if (TABS.some(([k]) => k === h)) setTab(h as Tab);
      else if (d.trades.some((t) => t.id === h)) { setTab("trades"); setOpen(h); setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: "start" }), 60); }
    };
    go(); addEventListener("hashchange", go); return () => removeEventListener("hashchange", go);
  }, [d.trades]);
  const pick = (k: Tab) => { setTab(k); history.replaceState(null, "", `#${k}`); };
  const keys = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const k = TABS[(TABS.findIndex(([x]) => x === tab) + step + TABS.length) % TABS.length][0];
    pick(k); document.getElementById(`tab-${k}`)?.focus();
  };
  const total = d.costs.reduce((n, c) => n + c.usd, 0), today = d.costs.find((c) => c.day === new Date(d.loadedAt + 5.5 * 3600000).toISOString().slice(0, 10)), most = Math.max(...d.costs.map((c) => c.usd), 0.001);
  const openGain = s.holdings.reduce((n, h) => n + (h.gain ?? 0), 0), soldGain = s.closed.reduce((n, t) => n + (t.pnl ?? 0), 0), big = s.holdings[0];
  const cashPct = s.equity && s.cash !== null ? (s.cash / s.equity) * 100 : 0, bigPct = s.equity && big ? (big.value / s.equity) * 100 : 0;
  const panel = (k: Tab) => ({ id: `panel-${k}`, role: "tabpanel", "aria-labelledby": `tab-${k}`, hidden: tab !== k });
  return (
    <main>
      <h1 className="sr">Every trade and its reason</h1>
      <dl className="stats five">
        <div><dt>Portfolio value</dt><dd><Num value={s.equity}>{s.equity === null ? "No data yet" : usd(s.equity)}</Num></dd></div>
        <div><dt>Gain on stocks held</dt><dd><Num value={openGain} className={tone(openGain)}>{change(openGain)}</Num></dd></div>
        <div><dt>Gain on stocks sold</dt><dd className={tone(soldGain)}>{s.closed.length ? change(soldGain) : "None sold yet"}</dd></div>
        <div><dt>Cash</dt><dd>{s.cash === null ? "No data yet" : usd(s.cash)}</dd></div>
        <div><dt>Running cost today</dt><dd>{usd(today?.usd ?? 0, 3)} <small>{today?.calls ?? 0} AI calls</small></dd></div>
      </dl>
      <div className="panel">
        <div className="tabs" role="tablist" aria-label="Sections" onKeyDown={keys}>{TABS.map(([k, text]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls={`panel-${k}`} tabIndex={tab === k ? 0 : -1} onClick={() => pick(k)}>{text}{k === "trades" && <small>{d.trades.length}</small>}</button>)}</div>
        <div {...panel("trades")}><Book open={open} setOpen={setOpen} /></div>
        <div {...panel("skipped")}><Skipped /></div>
        <div {...panel("cost")} className="pad">
          <p><strong>{usd(total, 2)}</strong> so far, all of it for AI reading. Hosting, database, email, market data and the timer are on free plans.</p>
          {d.costs.length > 0 && <table><thead><tr><th>Day (India)</th><th className="n">AI calls</th><th className="n">Cost</th><th aria-hidden /></tr></thead><tbody>{d.costs.map((c) => <tr key={c.day}><td>{day(`${c.day}T06:00:00Z`)}</td><td className="n">{c.calls}</td><td className="n">{usd(c.usd, 3)}</td><td className="barcell" aria-hidden><i style={{ width: `${(c.usd / most) * 100}%` }} /></td></tr>)}</tbody></table>}
        </div>
        <div {...panel("conditions")} className="pad">
          <ul className="limits">
            <Limit name="Most in one stock" limit={`${d.rules.maxPositionPct}%`} part={bigPct / d.rules.maxPositionPct} text={big ? `Largest now: ${big.symbol}, ${bigPct.toFixed(1)}%` : "Nothing held"} />
            <Limit name="Stocks at a time" limit={String(d.rules.maxPositions)} part={s.holdings.length / Math.max(1, d.rules.maxPositions)} text={`Held now: ${s.holdings.length}`} />
            <Limit name="Least kept in cash" limit={`${d.rules.cashReservePct}%`} part={cashPct / 100} text={`In cash now: ${cashPct.toFixed(0)}%`} />
            <li><span>Sold within</span><strong>{d.rules.maxHoldDays} trading day{d.rules.maxHoldDays === 1 ? "" : "s"}</strong><small>Usually on day {Math.min(d.rules.planHoldDays, d.rules.maxHoldDays)}</small></li>
            <li><span>Buying</span><strong>{d.rules.closeAll ? "Stopped, selling all" : d.rules.paused ? "Paused" : "On"}</strong><small>Needs a news score of {d.rules.scoreBar} or more</small></li>
          </ul>
          <h3>Changes sent by email</h3>
          {d.changes.length ? <ul className="log">{d.changes.map((c) => <li key={c.id}><div>{c.lines.map((l) => <p key={l} className="ink">{l}</p>)}</div><time>{when(c.at)}</time></li>)}</ul> : <p className="soft">None yet. Karthik can reply to any report to change a condition.</p>}
        </div>
        <div {...panel("sources")} className="pad">
          <p>Trust starts between 0.50 and 0.65 and moves after each completed trade, judged against the S&amp;P 500. Lower trust means stronger news is needed to buy.</p>
          {d.trust.length ? <div className="scroll"><table><thead><tr><th>Source or kind of news</th><th className="n">Trades</th><th className="n">Beat the market</th><th className="n">Before</th><th className="n">Now</th></tr></thead><tbody>{d.trust.map((t) => <tr key={t.key}><td>{t.key.startsWith("source:") ? t.key.slice(7) : words(t.key.replace(/^\w+:/, ""))}</td><td className="n">{t.n}</td><td className="n">{t.wins}</td><td className="n">{t.before?.toFixed(3)}</td><td className={`n ${tone(t.before === null ? 0 : t.score - t.before)}`}>{t.score.toFixed(3)}</td></tr>)}</tbody></table></div> : <p className="soft">Changes appear here after the first completed trade.</p>}
        </div>
        <div {...panel("emails")} className="pad">
          {!d.mails.length && !d.reports.length && <p className="soft">No emails yet. The daily report goes out at {d.rules.reportTime} India time on US trading days.</p>}
          {d.reports.map((r) => <details key={r.id} className="mail"><summary><strong>{r.subject}</strong><small>{r.sent ? `Sent ${when(r.at)}` : "Not sent yet"}</small></summary><pre>{r.text}</pre></details>)}
          {d.mails.length > 0 && <ul className="log">{d.mails.map((m) => <li key={m.id}><div><strong>{m.karthik ? `Karthik: ${m.subject}` : m.subject}</strong><p>{m.outcome}</p></div><time>{when(m.at)}</time></li>)}</ul>}
        </div>
      </div>
    </main>
  );
}

function Limit({ name, limit, part, text }: { name: string; limit: string; part: number; text: string }) {
  return <li><span>{name}</span><strong>{limit}</strong><i><b style={{ width: `${Math.min(100, part * 100)}%` }} /></i><small>{text}</small></li>;
}

function Book({ open, setOpen }: { open: string | null; setOpen: (id: string | null) => void }) {
  const s = useLiveDesk(), [show, setShow] = useState<"all" | "held" | "sold">("all"), [q, setQ] = useState(""), [sort, setSort] = useState<{ by: Sort; down: boolean }>({ by: "time", down: true });
  const hit = (t: DeskTrade) => (show === "all" || (show === "sold") === (t.status === "closed")) && `${t.symbol} ${t.name} ${t.headline} ${site(t.url)}`.toLowerCase().includes(q.trim().toLowerCase());
  const rows = [...s.d.trades].sort((a, b) => (sort.down ? -1 : 1) * (sort.by === "symbol" ? a.symbol.localeCompare(b.symbol) : sort.by === "gain" ? (result(a, s)?.usd ?? 0) - (result(b, s)?.usd ?? 0) : (a.entryAt ?? a.createdAt).localeCompare(b.entryAt ?? b.createdAt)));
  const head = (by: Sort, text: string, cls = "") => <button className={cls} aria-pressed={sort.by === by} onClick={() => setSort({ by, down: sort.by === by ? !sort.down : by !== "symbol" })}>{text}<span aria-hidden>{sort.by === by ? (sort.down ? "↓" : "↑") : ""}</span></button>;
  return <>
    <div className="filter"><div className="seg" role="group" aria-label="Show">{(["all", "held", "sold"] as const).map((k) => <button key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{k === "all" ? "All" : k === "held" ? "Holding" : "Sold"}</button>)}</div><input type="search" placeholder="Search stock, company or news" aria-label="Search trades" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="row head">{head("symbol", "Stock")}<span>News it was bought on</span><span className="n">Bought at</span><span className="n">Now / sold at</span>{head("gain", "Gain", "n")}{head("time", "Time", "n")}</div>
    {rows.map((t) => <Row key={t.id} t={t} hide={!hit(t)} open={open === t.id} flip={() => setOpen(open === t.id ? null : t.id)} />)}
    {!rows.some(hit) && <p className="empty">{!s.d.trades.length ? "No trades yet. The system buys only when a specific piece of news passes every check." : show === "sold" && !q ? "Nothing has been sold yet." : "No trade matches that."}</p>}
  </>;
}

function Row({ t, hide, open, flip }: { t: DeskTrade; hide: boolean; open: boolean; flip: () => void }) {
  const s = useLiveDesk(), h = s.holdings.find((x) => x.trade?.id === t.id), x = result(t, s), now = t.exitPrice ?? h?.price ?? null;
  const entry = t.entryAt ? Date.parse(t.entryAt) : null, end = t.closedAt ? Date.parse(t.closedAt) + 3600000 : Infinity, from = Math.min(Date.parse(t.publishedAt), entry ?? Infinity) - 90 * 60000;
  const pts = (s.prices[t.symbol] ?? []).filter((p) => p[0] >= from && p[0] <= end);
  if (h && s.live?.open && pts.length && s.live.at > pts.at(-1)![0]) pts.push([s.live.at, h.price]);
  const at = (v: number) => `${Math.max(0, Math.min(100, ((v - t.stop) / (t.target - t.stop)) * 100))}%`;
  const refs = [{ value: t.target, label: "Target", cls: "up" }, ...(t.entryPrice ? [{ value: t.entryPrice, label: "Bought", cls: "ink" }] : []), { value: t.stop, label: "Stop", cls: "down" }];
  const marks = [{ t: Date.parse(t.publishedAt), label: "News" }, ...(entry ? [{ t: entry, label: "Bought" }] : []), ...(t.closedAt ? [{ t: Date.parse(t.closedAt), label: "Sold" }] : [])];
  return (
    <article id={t.id} className={`trade ${open ? "is-open" : ""}`} hidden={hide}>
      <div className="row" onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) flip(); }}>
        <span className="r-stock"><button onClick={flip} aria-expanded={open} aria-controls={`${t.id}-more`}><strong>{t.symbol}</strong></button><small>{t.name || words(t.sector)}</small></span>
        <span className="r-news"><a href={t.url} target="_blank" rel="noreferrer">{t.headline}</a><small>{site(t.url)}, {when(t.publishedAt)}</small></span>
        <span className="n r-in">{t.entryPrice ? usd(t.entryPrice) : "Waiting"}<small>{t.entryPrice ? t.qty : t.plannedQty} shares</small></span>
        <span className="n r-now"><Num value={now}>{now === null ? "" : usd(now)}</Num><small>{STATUS[t.status]}</small></span>
        <span className="n r-gain">{x && <><Num value={x.usd} className={tone(x.usd)}>{change(x.usd)}</Num><small className={tone(x.usd)}>{pct(x.pct)}</small></>}</span>
        <span className="n r-time">{day(t.entryAt ?? t.createdAt)}<small>{clock(t.entryAt ?? t.createdAt)}</small></span>
      </div>
      <div id={`${t.id}-more`} className="more" hidden={!open}>
        {open && pts.length > 1 && <Chart label={`${t.symbol} price`} height={260} series={[{ name: t.symbol, pts, cls: "c1" }]} refs={refs} marks={marks} />}
        {isOpen(t) && now !== null && t.entryPrice && <div className="gauge" role="img" aria-label={`Price ${usd(now)}, between stop-loss ${usd(t.stop)} and target ${usd(t.target)}`}><span className="down">Stop-loss<b>{usd(t.stop)}</b></span><i><u style={{ left: at(t.entryPrice) }} /><em style={{ left: at(now) }} /></i><span className="up">Target<b>{usd(t.target)}</b></span></div>}
        <div className="why">
          <div><h3>Why we bought</h3>{t.why && <p className="ink">{t.why}</p>}{t.quote && <blockquote>{t.quote}</blockquote>}<p><a href={t.url} target="_blank" rel="noreferrer">Read the article on {site(t.url)}</a></p>{t.exitReason && t.status === "closed" && <><h3>Why we sold</h3><p className="ink">{t.exitReason}</p></>}</div>
          <dl className="facts"><div><dt>Kind of news</dt><dd>{words(t.eventType)}</dd></div><div><dt>Sector</dt><dd>{words(t.sector)}</dd></div><div><dt>News score</dt><dd>{t.score.toFixed(2)}</dd></div><div><dt>Amount bought</dt><dd>{t.entryPrice ? usd(t.qty * t.entryPrice, 0) : "Waiting"}</dd></div>{t.closedAt && <div><dt>Sold</dt><dd>{when(t.closedAt)}</dd></div>}{t.excessPct !== null && <div><dt>Against the S&amp;P 500</dt><dd className={tone(t.excessPct)}>{pct(t.excessPct)}</dd></div>}</dl>
        </div>
        <details className="full"><summary>Full written reason, as recorded when buying</summary><p>{t.reason}</p></details>
      </div>
    </article>
  );
}

function Skipped() {
  const { d } = useLiveDesk(), [q, setQ] = useState(""), hit = (x: Desk["skips"][number]) => `${x.symbol} ${x.why} ${x.headline ?? ""}`.toLowerCase().includes(q.trim().toLowerCase());
  return <><div className="filter"><p>News that was considered but not bought, newest first.</p><input type="search" placeholder="Search" aria-label="Search news not bought" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <ul className="log pad">{d.skips.map((x) => <li key={x.id} hidden={!hit(x)}><strong className="sym">{x.symbol}</strong><div>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.headline}</a> : x.headline}<p>{x.why}</p></div><time>{when(x.at)}</time></li>)}</ul>{!d.skips.some(hit) && <p className="empty">{d.skips.length ? "Nothing matches that." : "Nothing yet."}</p>}</>;
}

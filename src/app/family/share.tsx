"use client";
import type { Desk } from "@/lib/desk";
import { Chart, Spark } from "../charts";
import { Frame, Gain, Num, Panel, pct, tone, useLiveDesk, usd, when } from "../kit";

const FAMILIES = 14, part = (n: number) => n / FAMILIES;
export function Share({ d }: { d: Desk }) { return <Frame d={d} on="family"><Body /></Frame>; }

function Body() {
  const s = useLiveDesk(), { d } = s;
  if (s.equity === null || !d.start) return <main className="calm"><h1 className="hero-label">The pilot has not started yet</h1></main>;
  const mine = part(s.equity), cash = part(s.cash!), stocks = mine - cash;
  return (
    <main className="calm">
      <section className="panel hero">
        <h1 className="hero-label">Your family&apos;s share</h1>
        <p className="big"><Num value={s.equity}>{usd(mine)}</Num></p>
        <p className="hero-gain"><Gain usd={part(s.gain!)} pct={s.gainPct!} /> since {when(d.startedAt)}, when it was {usd(part(d.start))}</p>
        <Chart label="Your family's share" height={250} series={[{ name: "Your share", pts: s.points.map((p) => [p[0], part(p[1])]), cls: "c1" }]} />
      </section>
      <Panel title="Where your share is now">
        <div className="split" role="img" aria-label={`${usd(stocks)} in stocks and ${usd(cash)} in cash`}><i style={{ width: `${(stocks / mine) * 100}%` }} /><b /></div>
        <div className="split-key"><span><i />In {s.holdings.length} stock{s.holdings.length === 1 ? "" : "s"} <strong>{usd(stocks)}</strong></span><span><b />In cash <strong>{usd(cash)}</strong></span></div>
        {s.holdings.length > 0 && <ul className="shares">{s.holdings.map((h) => <li key={h.symbol}><div><strong>{h.trade?.name || h.symbol}</strong><p>{h.trade ? <a href={h.trade.url} target="_blank" rel="noreferrer">{h.trade.headline}</a> : h.symbol}</p></div><Spark pts={s.prices[h.symbol]} /><span className="n"><Num value={h.value}>{usd(part(h.value))}</Num><small className={tone(h.gainPct)}>{h.gainPct === null ? "" : pct(h.gainPct)}</small></span></li>)}</ul>}
      </Panel>
      <Panel title="Good to know">
        <dl className="qa"><dt>How is my share worked out?</dt><dd>The pilot is one portfolio shared by {FAMILIES} families. This page shows an equal share, one fourteenth.</dd><dt>Is this real money?</dt><dd>No. This is a trial with paper money, so these are not real gains or losses.</dd><dt>What limits a loss?</dt><dd>At most {d.rules.maxPositionPct}% goes in one stock, and every stock has a stop-loss that sells it if the price falls too far.</dd><dt>Who can I ask?</dt><dd>Please speak to Karthik.</dd></dl>
      </Panel>
    </main>
  );
}

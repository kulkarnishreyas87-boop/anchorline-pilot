"use client";
import { useState } from "react";
import type { Desk } from "@/lib/desk";
import { Chart, HeatMap, type Series } from "./charts";
import { Frame, Gain, Num, Panel, change, pct, tone, useLiveDesk, usd, when } from "./kit";
import { Watch } from "./watch";

export function Overview({ d }: { d: Desk }) { return <Frame d={d} on="anand"><div className="desk"><Watch /><Body /></div></Frame>; }

function Body() {
  const s = useLiveDesk(), { d } = s, [range, setRange] = useState<"day" | "all">("all"), [vs, setVs] = useState(true);
  if (s.equity === null || !d.start || !d.startedAt) return <main><h1 className="hero-label">The pilot has not started yet</h1></main>;
  const start = d.start, began = Date.parse(d.startedAt), lastAt = s.points.at(-1)?.[0] ?? 0, long = s.points.length > 1 && lastAt - s.points[0][0] > 26 * 3600000, from = range === "day" && long ? lastAt - 24 * 3600000 : 0;
  // The same money in an S&P 500 fund from the same moment, worked out from real prices.
  const spy = s.prices.SPY ?? [], base = spy.filter((p) => p[0] <= began + 300000).at(-1)?.[1];
  const bench: [number, number][] = base ? [[began, start], ...spy.filter((p) => p[0] > began + 300000 && p[0] < (s.at ?? 0)).map((p): [number, number] => [p[0], (p[1] / base) * start]), ...(s.live?.spy ? [[s.live.at, (s.live.spy.price / base) * start] as [number, number]] : [])] : [];
  const series: Series[] = [{ name: "Portfolio", pts: s.points.filter((p) => p[0] >= from), cls: "c1" }];
  if (vs && bench.length > 1) series.push({ name: "S&P 500 fund", pts: bench.filter((p) => p[0] >= from), cls: "c2" });
  const benchPct = bench.length > 1 ? (bench.at(-1)![1] / start - 1) * 100 : null, inStocks = s.equity - s.cash!, ranked = [...s.closed].sort((a, b) => (b.pnl ?? 0) - (a.pnl ?? 0));
  const events = d.trades.flatMap((t) => [{ at: t.entryAt ?? t.createdAt, t, sold: false }, ...(t.closedAt ? [{ at: t.closedAt, t, sold: true }] : [])]).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  const funnel: [number, string][] = [[d.news.seen, "news articles received"], [d.news.read, "read by the AI"], [d.news.passed, "strong enough to consider"], [d.trades.length, "led to a purchase"]];
  return (
    <main>
      <section className="panel hero">
        <div className="hero-top">
          <div><h1 className="hero-label">Portfolio value</h1><p className="big"><Num value={s.equity}>{usd(s.equity)}</Num></p><p className="hero-gain"><Gain usd={s.gain!} pct={s.gainPct!} /> since {when(d.startedAt)}</p></div>
          <div className="tools">{long && <div className="seg" role="group" aria-label="Time range"><button aria-pressed={range === "day"} onClick={() => setRange("day")}>1 day</button><button aria-pressed={range === "all"} onClick={() => setRange("all")}>All</button></div>}
            {bench.length > 1 && <button className="toggle" aria-pressed={vs} onClick={() => setVs(!vs)}><i className="c2" />S&amp;P 500 fund {benchPct !== null && <span className={tone(benchPct)}>{pct(benchPct)}</span>}</button>}</div>
        </div>
        <Chart label="Portfolio value" series={series} height={290} digits={0} />
        {vs && bench.length > 1 && <p className="note"><i className="c1" />Portfolio <i className="c2" />The same {usd(start, 0)} put in an S&amp;P 500 fund (SPY) at the same moment</p>}
      </section>

      <dl className="stats">
        <div><dt>Today</dt><dd className={tone(s.today)}>{s.today === null ? "Waiting for prices" : change(s.today)}</dd></div>
        <div><dt>In stocks</dt><dd>{usd(inStocks, 0)} <small>{((inStocks / s.equity) * 100).toFixed(0)}%</small></dd></div>
        <div><dt>In cash</dt><dd>{usd(s.cash!, 0)} <small>{((s.cash! / s.equity) * 100).toFixed(0)}%</small></dd></div>
        <div><dt>Completed trades</dt><dd>{s.closed.length}{s.closed.length > 0 && <small>{s.wins} made money</small>}</dd></div>
      </dl>

      <Panel title="What we hold" aside="Size is the amount held, colour is the change since buying">
        {s.holdings.length ? <HeatMap items={s.holdings} total={s.equity} /> : <p className="empty">Everything is in cash at the moment.</p>}
      </Panel>

      <div className="two">
        <Panel title="From news to trade">
          <ol className="funnel">{funnel.map(([n, text]) => <li key={text}><strong>{n.toLocaleString("en-US")}</strong><span>{text}</span></li>)}</ol>
          <p className="note">At most {d.rules.maxPositionPct}% goes in one stock. Each is sold within {d.rules.maxHoldDays} trading day{d.rules.maxHoldDays === 1 ? "" : "s"}, or sooner if its stop-loss or target is reached.</p>
        </Panel>
        <Panel title="Latest activity" aside={<a href="/karthik">All trades</a>}>
          {events.length ? <ul className="log">{events.map((e) => <li key={`${e.t.id}${e.sold}`}><span className={`side ${e.sold ? "sell" : "buy"}`}>{e.sold ? "Sold" : e.t.entryPrice ? "Bought" : "Ordered"}</span><div><a href={`/karthik#${e.t.id}`}><strong>{e.t.symbol}</strong> {e.sold ? <span className={tone(e.t.pnl)}>{change(e.t.pnl ?? 0)}</span> : e.t.entryPrice && `${e.t.qty} at ${usd(e.t.entryPrice)}`}</a><p>{e.sold ? e.t.exitReason : e.t.headline}</p></div><time>{when(e.at)}</time></li>)}</ul> : <p className="empty">No trades yet.</p>}
        </Panel>
      </div>

      {ranked.length > 0 && <Panel title={ranked.length > 1 ? "Best and worst completed trades" : "First completed trade"}><ul className="log">{[ranked[0], ...(ranked.length > 1 ? [ranked.at(-1)!] : [])].map((t) => <li key={t.id}><div><a href={`/karthik#${t.id}`}><strong>{t.symbol}</strong> <Gain usd={t.pnl ?? 0} pct={t.pnlPct ?? 0} /></a><p>{t.headline}</p></div></li>)}</ul></Panel>}
    </main>
  );
}

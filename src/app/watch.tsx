"use client";
import { useState } from "react";
import { Spark } from "./charts";
import { Num, pct, tone, useLiveDesk, usd } from "./kit";

/** The holdings list that stays beside the work, with a small line for recent prices. */
export function Watch() {
  const s = useLiveDesk(), [q, setQ] = useState(""), [by, setBy] = useState<"gain" | "day">("gain");
  const list = s.holdings.filter((h) => `${h.symbol} ${h.trade?.name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <aside className="watch" aria-label="Holdings">
      <div className="watch-top"><input type="search" placeholder="Find a holding" aria-label="Find a holding" value={q} onChange={(e) => setQ(e.target.value)} />
        <button onClick={() => setBy(by === "gain" ? "day" : "gain")} title="Switch between change since buying and change today">{by === "gain" ? "Since buying" : "Today"}</button></div>
      <ul>{list.map((h) => { const p = by === "gain" ? h.gainPct : h.dayPct; return <li key={h.symbol}><a href={h.trade ? `/karthik#${h.trade.id}` : "/karthik"}><span className="w-name"><strong>{h.symbol}</strong><small>{h.trade?.name || `${h.qty} shares`}</small></span><Spark pts={s.prices[h.symbol]} /><span className="w-price"><Num value={h.price}>{usd(h.price)}</Num><small className={tone(p)}>{p === null ? "" : pct(p)}</small></span></a></li>; })}</ul>
      {!list.length && <p className="empty">{s.holdings.length ? "No holding matches that." : "Nothing is held right now."}</p>}
    </aside>
  );
}

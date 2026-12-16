"use client";
import { useEffect, useRef, useState } from "react";
import { day, clock, pct, usd, when, type Holding } from "./kit";

type Pt = [number, number];
export type Series = { name: string; pts: Pt[]; cls: string };
export type Ref = { value: number; label: string; cls: string };

function useWidth(first: number) {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(first);
  useEffect(() => { const el = ref.current; if (!el) return; const o = new ResizeObserver(([e]) => e.contentRect.width > 0 && setW(e.contentRect.width)); o.observe(el); return () => o.disconnect(); }, []);
  return [ref, w] as const;
}
const before = (pts: Pt[], t: number) => { let a = 0, b = pts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (pts[m][0] <= t) a = m; else b = m - 1; } return pts[a]; };

/** Lines over trading time. Nights and weekends are squeezed, as on any trading screen. */
export function Chart({ series, refs = [], marks = [], label, height = 300, digits = 2 }: { series: Series[]; refs?: Ref[]; marks?: { t: number; label: string }[]; label: string; height?: number; digits?: number }) {
  const [box, W] = useWidth(760), [hit, setHit] = useState<number | null>(null);
  const main = series[0]?.pts ?? [];
  if (main.length < 2) return <div ref={box} className="empty" style={{ height: 120 }}>The line appears after the next few checks.</div>;
  const times = [...new Set(series.flatMap((s) => s.pts.map((p) => p[0])))].sort((a, b) => a - b), run = [0];
  for (let i = 1; i < times.length; i++) run.push(run[i - 1] + Math.min(times[i] - times[i - 1], 20 * 60000));
  const R = refs.length ? 118 : 78, T = 14, B = 26, total = run.at(-1)! || 1;
  const x = (t: number) => { let a = 0, b = times.length - 1; if (t <= times[0]) return 0; if (t >= times[b]) return W - R; while (b - a > 1) { const m = (a + b) >> 1; if (times[m] <= t) a = m; else b = m; } return ((run[a] + (run[b] - run[a]) * ((t - times[a]) / (times[b] - times[a]))) / total) * (W - R); };
  const all = [...series.flatMap((s) => s.pts.map((p) => p[1])), ...refs.map((r) => r.value)], lo0 = Math.min(...all), hi0 = Math.max(...all), pad = (hi0 - lo0 || hi0 * 0.002) * 0.1, lo = lo0 - pad, hi = hi0 + pad;
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (height - T - B);
  const path = (pts: Pt[]) => pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join("");
  const step = (() => { const raw = (hi - lo) / 4, k = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * k).find((m) => m >= raw)!; })();
  const grid: number[] = []; for (let v = Math.ceil(lo / step) * step; v < hi; v += step) grid.push(v);
  // Labels on the right are pushed apart so they never overlap.
  const tags = refs.map((r) => ({ ...r, at: y(r.value) })).sort((a, b) => a.at - b.at); for (let i = 1; i < tags.length; i++) tags[i].at = Math.max(tags[i].at, tags[i - 1].at + 17);
  const move = (e: React.PointerEvent) => { const px = e.clientX - e.currentTarget.getBoundingClientRect().left; let best = main[0]; for (const p of main) if (Math.abs(x(p[0]) - px) < Math.abs(x(best[0]) - px)) best = p; setHit(best[0]); };
  const last = main.at(-1)!, sameDay = day(times[0]) === day(times.at(-1)!), hx = hit === null ? 0 : x(hit);
  return (
    <div ref={box} className="chart" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHit(null)}>
      <svg width={W} height={height} role="img" aria-label={`${label}. From ${usd(main[0][1], digits)} on ${when(main[0][0])} to ${usd(last[1], digits)} on ${when(last[0])}.`}>
        {grid.map((v) => <g key={v}><line x1="0" x2={W - R} y1={y(v)} y2={y(v)} className="grid" />{!refs.length && <text x={W - R + 8} y={y(v) + 4}>{usd(v, step < 1 ? 2 : 0)}</text>}</g>)}
        {tags.map((r) => <g key={r.label} className={r.cls}><line x1="0" x2={W - R} y1={y(r.value)} y2={y(r.value)} className="refline" /><text x={W - R + 8} y={r.at + 4}>{r.label} {usd(r.value, digits)}</text></g>)}
        {marks.filter((m) => m.t >= times[0]).map((m) => <g key={m.label}><line x1={x(m.t)} x2={x(m.t)} y1={T} y2={height - B} className="mark" /><text x={Math.min(x(m.t) + 5, W - R - 44)} y={T + 8}>{m.label}</text></g>)}
        <path d={`${path(main)}L${x(last[0])} ${height - B}L${x(main[0][0])} ${height - B}Z`} className={`area ${series[0].cls}`} />
        {[...series].reverse().map((s) => s.pts.length > 1 && <path key={s.name} d={path(s.pts)} className={`line ${s.cls}`} />)}
        <circle cx={x(last[0])} cy={y(last[1])} r="4" className={`end ${series[0].cls}`} />
        {hit !== null && <g><line x1={hx} x2={hx} y1={T} y2={height - B} className="cross" />{series.map((s) => s.pts.length > 1 && <circle key={s.name} cx={hx} cy={y(before(s.pts, hit)[1])} r="4.5" className={`end ${s.cls}`} />)}</g>}
        <text x="0" y={height - 6}>{sameDay ? clock(times[0]) : when(times[0])}</text><text x={W - R} y={height - 6} textAnchor="end">{sameDay ? `${clock(times.at(-1)!)} IST` : when(times.at(-1)!)}</text>
      </svg>
      {hit !== null && <div className="tip" style={hx > W / 2 ? { right: W - hx + 12 } : { left: hx + 12 }}><b>{when(hit)}</b>{series.map((s) => s.pts.length > 1 && <span key={s.name}><i className={s.cls} />{s.name} <strong>{usd(before(s.pts, hit)[1], digits)}</strong></span>)}</div>}
    </div>
  );
}

/** The last trading day or so of prices, coloured by the direction of that line itself. */
export function Spark({ pts }: { pts?: Pt[] }) {
  if (!pts || pts.length < 3) return <svg className="spark" width="64" height="26" aria-hidden />;
  const p = pts.slice(-78), v = p.map((x) => x[1]), lo = Math.min(...v), hi = Math.max(...v), up = v.at(-1)! >= v[0];
  return <svg className="spark" width="64" height="26" aria-hidden><path className={up ? "s-up" : "s-down"} d={v.map((n, i) => `${i ? "L" : "M"}${(i / (v.length - 1)) * 62 + 1} ${23 - ((n - lo) / (hi - lo || 1)) * 20}`).join("")} /></svg>;
}

/** Bigger tile, bigger holding. Colour shows the gain or loss since buying; the figure is always written too. */
export function HeatMap({ items, total }: { items: Holding[]; total: number }) {
  const [box, W] = useWidth(700), H = W < 480 ? 340 : 270, out: { h: Holding; x: number; y: number; w: number; t: number }[] = [];
  const sum = items.reduce((n, i) => n + i.value, 0);
  let rest = [...items], X = 0, Y = 0, w = W, t = H, left = sum;
  const worst = (row: Holding[], side: number, scale: number) => { const s = row.reduce((n, i) => n + i.value * scale, 0); return Math.max(...row.map((i) => { const a = i.value * scale; return Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)); })); };
  while (rest.length) {
    const scale = (w * t) / left, side = Math.min(w, t), row = [rest[0]]; let k = 1;
    while (k < rest.length && worst([...row, rest[k]], side, scale) <= worst(row, side, scale)) row.push(rest[k++]);
    const s = row.reduce((n, i) => n + i.value, 0), thick = (s * scale) / side; let pos = 0;
    for (const i of row) { const len = (i.value * scale) / thick; out.push(w >= t ? { h: i, x: X, y: Y + pos, w: thick, t: len } : { h: i, x: X + pos, y: Y, w: len, t: thick }); pos += len; }
    if (w >= t) { X += thick; w -= thick; } else { Y += thick; t -= thick; }
    left -= s; rest = rest.slice(k);
  }
  return <div ref={box} className="heat" style={{ height: H }}>{out.map(({ h, x, y, w, t }) => { const g = h.gainPct ?? 0, deep = Math.round(Math.min(Math.abs(g) / 4, 1) * 62 + 12); return <a key={h.symbol} href={h.trade ? `/karthik#${h.trade.id}` : "/karthik"} title={`${h.trade?.name || h.symbol}: ${usd(h.value, 0)}, ${((h.value / total) * 100).toFixed(1)}% of the portfolio`} style={{ left: x, top: y, width: w - 3, height: t - 3, background: g === 0 ? "var(--flat)" : `color-mix(in oklab, var(--heat-${g > 0 ? "up" : "down"}) ${deep}%, var(--flat))` }}><strong>{h.symbol}</strong><span>{h.gainPct === null ? "" : pct(g)}</span>{w > 110 && t > 84 && <small>{usd(h.value, 0)}</small>}</a>; })}</div>;
}

"use client";
import { useState } from "react";

type P = { at: string; value: number };
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** One line: value over time, with the starting value as a dashed reference. */
export function ValueChart({ points, start, label }: { points: P[]; start: number; label: string }) {
  const [hit, setHit] = useState<number | null>(null);
  if (points.length < 2) return <p className="soft">The chart appears once there are a few hours of records.</p>;
  const W = 720, H = 240, L = 92, R = 12, T = 16, B = 34;
  const all = [...points.map((p) => p.value), start], lo0 = Math.min(...all), hi0 = Math.max(...all), pad = Math.max((hi0 - lo0) * 0.15, start * 0.002), lo = lo0 - pad, hi = hi0 + pad;
  const t0 = Date.parse(points[0].at), t1 = Date.parse(points.at(-1)!.at);
  const x = (p: P) => L + ((Date.parse(p.at) - t0) / Math.max(1, t1 - t0)) * (W - L - R), y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W;
    let best = 0; points.forEach((p, i) => { if (Math.abs(x(p) - px) < Math.abs(x(points[best]) - px)) best = i; }); setHit(best);
  };
  const h = hit === null ? null : points[hit];
  return (
    <figure className="chart">
      <figcaption>{label} <span className="soft">{h ? `${when(h.at)}: ${usd(h.value)}` : `Now ${usd(points.at(-1)!.value)}`}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: from ${usd(points[0].value)} to ${usd(points.at(-1)!.value)}`} onPointerMove={move} onPointerLeave={() => setHit(null)}>
        {[hi0, lo0].filter((v, i, a) => a.indexOf(v) === i && Math.abs(y(v) - y(start)) > 14).map((v) => <text key={v} x={L - 8} y={y(v) + 4} textAnchor="end">{usd(v)}</text>)}
        <line x1={L} x2={W - R} y1={y(start)} y2={y(start)} className="ref" /><text x={L - 8} y={y(start) + 4} textAnchor="end">{usd(start)}</text>
        <polyline points={points.map((p) => `${x(p)},${y(p.value)}`).join(" ")} className="line" />
        {h && <><line x1={x(h)} x2={x(h)} y1={T} y2={H - B} className="cross" /><circle cx={x(h)} cy={y(h.value)} r="5" className="dot" /></>}
        <text x={L} y={H - 6}>{when(points[0].at)}</text><text x={W - R} y={H - 6} textAnchor="end">{when(points.at(-1)!.at)}</text>
      </svg>
      <p className="soft">Dashed line: starting value.</p>
    </figure>
  );
}

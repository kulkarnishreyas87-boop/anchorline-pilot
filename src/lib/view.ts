import { mode } from "./alpaca";
import { foldRules } from "./rules";
import { PgStore, equityByHour } from "./store";
import type { AiCall, Decision, InMail, Report, RuleChange, Snapshot, TickLog, Trade, Trust } from "./types";

export const FAMILIES = 14;

/** Everything the dashboard shows, read from the records only. Returns null if they can't be reached. */
export async function loadView() {
  if (!process.env.DATABASE_URL) return null;
  try {
    const m = process.env.VIEW_MODE || mode(), s = new PgStore(m);
    const [trades, decisions, snaps, ticks, ai, trust, changes, mails, reports, meta, curve] = await Promise.all([
      s.list<Trade>("trade", 500), s.list<Decision>("decision", 80), s.list<Snapshot>("snapshot", 1), s.list<TickLog>("tick", 1), s.list<AiCall>("ai", 5000), s.list<Trust>("trust", 100),
      s.list<RuleChange>("rules", 200), s.list<InMail>("email", 50), s.list<Report>("report", 30), s.get<{ startEquity: number; startedAt: string }>("meta", "portfolio"), equityByHour(m),
    ]);
    const snap = snaps[0] ?? null, start = meta?.startEquity ?? null;
    const closed = trades.filter((t) => t.status === "closed"), held = trades.filter((t) => t.status === "open" || t.status === "exiting");
    const costs = new Map<string, { calls: number; usd: number }>();
    for (const c of ai) {
      const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(c.at)), x = costs.get(d) ?? { calls: 0, usd: 0 };
      costs.set(d, { calls: x.calls + 1, usd: x.usd + (c.costUsd ?? 0) });
    }
    return {
      rehearsal: m !== "GRADED", trades: trades.filter((t) => t.status !== "failed"), closed, held, decisions, snap, start, startedAt: meta?.startedAt ?? null, tick: ticks[0] ?? null, trust, changes, mails, reports, curve,
      rules: foldRules(changes, Date.now()), costs: [...costs].sort((a, b) => b[0].localeCompare(a[0])),
      gain: snap && start ? snap.equity - start : 0, wins: closed.filter((t) => (t.pnl ?? 0) > 0).length,
    };
  } catch (e) { console.error("dashboard could not load:", (e as Error).message); return null; }
}
export type View = NonNullable<Awaited<ReturnType<typeof loadView>>>;

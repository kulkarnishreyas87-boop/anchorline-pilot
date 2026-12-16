import { mode } from "./alpaca";
import { describe } from "./inbox";
import { foldRules } from "./rules";
import { PgStore, equityPoints, eventsById, newsCounts } from "./store";
import type { AiCall, Decision, InMail, NewsEvent, Report, RuleChange, Snapshot, TickLog, Trade, Trust } from "./types";

/** "UNITEDHEALTH GROUP INCORPORATED (Delaware)" to "Unitedhealth Group". Only tidies the listed name. */
export function tidyName(s: string): string {
  const x = s.replace(/\s*\(.*?\)/g, "").replace(/[\s,]+(Class [A-Z]\b.*|Common (Stock|Shares).*|Ordinary Shares.*|American Depositary.*|ADS\b.*|ADR\b.*)$/i, "").replace(/[\s,]+(Inc|Incorporated|Corp|Corporation|Company|Co|Ltd|Limited|PLC|N\.?V|S\.?A)\.?$/i, "").replace(/[\s,&]+$/, "").trim();
  return x === x.toUpperCase() ? x.toLowerCase().replace(/(^|[\s\-&])\w/g, (c) => c.toUpperCase()) : x;
}

/** Everything the dashboards show, read from the records only. Returns null if they can't be reached. */
export async function loadDesk() {
  if (!process.env.DATABASE_URL) return null;
  try {
    const m = process.env.VIEW_MODE || mode(), s = new PgStore(m);
    const [trades, decisions, snaps, ticks, ai, trust, changes, mails, reports, meta, points, news] = await Promise.all([
      s.list<Trade>("trade", 300), s.list<Decision>("decision", 200), s.list<Snapshot>("snapshot", 1), s.list<TickLog>("tick", 1), s.list<AiCall>("ai", 5000), s.list<Trust>("trust", 100),
      s.list<RuleChange>("rules", 200), s.list<InMail>("email", 50), s.list<Report>("report", 30), s.get<{ startEquity: number; startedAt: string }>("meta", "portfolio"), equityPoints(m), newsCounts(m),
    ]);
    const real = trades.filter((t) => t.status !== "failed"), events = new Map((await eventsById<NewsEvent>(m, real.map((t) => t.eventId))).map((e) => [e.id, e]));
    const costs = new Map<string, { calls: number; usd: number }>();
    for (const c of ai) {
      const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(c.at)), x = costs.get(d) ?? { calls: 0, usd: 0 };
      costs.set(d, { calls: x.calls + 1, usd: x.usd + (c.costUsd ?? 0) });
    }
    const snap = snaps[0] ?? null, r = foldRules(changes, Date.now());
    return {
      rehearsal: m !== "GRADED", start: meta?.startEquity ?? null, startedAt: meta?.startedAt ?? null, snap, points, news, checkedAt: ticks[0]?.at ?? null, loadedAt: Date.now(),
      trades: real.map((t) => {
        const e = events.get(t.eventId), name = e?.article.companies?.[t.symbol];
        return {
          id: t.id, symbol: t.symbol, name: name ? tidyName(name) : "", sector: t.sector, status: t.status, headline: t.headline, url: t.url, publishedAt: t.publishedAt, eventType: t.eventType, quote: t.quote,
          why: e?.verdict?.reason ?? "", reason: t.reason, score: t.score, stop: t.stop, target: t.target, plannedQty: t.plannedQty, createdAt: t.createdAt, entryAt: t.entryAt, entryPrice: t.entryPrice, qty: t.qty, soldQty: t.soldQty,
          closedAt: t.closedAt, exitPrice: t.exitPrice, exitReason: t.exitReason, pnl: t.pnl, pnlPct: t.pnlPct, excessPct: t.excessPct,
        };
      }),
      skips: decisions.filter((d) => d.action === "skip").slice(0, 60).map((d) => ({ id: d.id, at: d.at, symbol: d.symbol, why: d.why, headline: d.headline ?? null, url: d.url ?? null })),
      costs: [...costs].sort((a, b) => b[0].localeCompare(a[0])).map(([day, c]) => ({ day, ...c })),
      rules: { maxPositionPct: r.maxPositionPct, maxPositions: r.maxPositions, cashReservePct: r.cashReservePct, maxHoldDays: r.maxHoldDays, planHoldDays: r.planHoldDays, scoreBar: r.scoreBar, paused: r.paused, closeAll: r.closeAll, reportTime: r.reportTime },
      changes: changes.map((c) => ({ id: c.id, at: c.at, lines: describe(c) })),
      trust: trust.map((t) => ({ key: t.key, n: t.n, wins: t.wins, score: t.score, before: t.history[0]?.before ?? null })),
      reports: reports.map((x) => ({ id: x.id, at: x.at, subject: x.subject, text: x.text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, (a) => (a === (process.env.PILOT_INBOX ?? process.env.PILOT_EMAIL)?.trim() ? a : "another sender")), sent: x.status === "sent" })),
      // Strangers' addresses and messages stay private: these pages are open to anyone with the link.
      mails: mails.filter((x) => !x.auto).map((x) => ({ id: x.id, at: x.at, karthik: x.trusted, subject: x.trusted ? x.subject : "Message from another sender", outcome: x.trusted ? x.outcome ?? "Waiting to be read" : "Not followed. Only Karthik can change the pilot." })),
    };
  } catch (e) { console.error("dashboard could not load:", (e as Error).message); return null; }
}
export type Desk = NonNullable<Awaited<ReturnType<typeof loadDesk>>>;
export type DeskTrade = Desk["trades"][number];
export const FAMILIES = 14;

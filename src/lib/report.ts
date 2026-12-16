import type { Broker } from "./alpaca";
import { describe, ist, type MailDeps } from "./inbox";
import { foldRules } from "./rules";
import type { Store } from "./store";
import type { AiCall, Decision, InMail, NewsEvent, Report, RuleChange, Snapshot, TickLog, Trade, TradingDay, Trust } from "./types";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const signed = (n: number) => `${n < 0 ? "down" : "up"} ${usd(Math.abs(n))}`;
const istDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(ms);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Which report, if any, should go out now: today's if its time has come, or last night's if it was missed and the market is still open. */
export function reportDue(now: number, time: string, calendar: TradingDay[], startedAt: string, done: Set<string>): { date: string; due: string } | null {
  for (const date of [istDate(now - 86400000), istDate(now)]) {
    const day = calendar.find((d) => d.date === date), due = Date.parse(`${date}T${time}:00+05:30`);
    if (!day || done.has(date) || now < due || now > Math.max(Date.parse(day.close), due + 3600000)) continue;
    if (Date.parse(startedAt) > due) continue; // the pilot wasn't running yet
    return { date, due: new Date(due).toISOString() };
  }
  return null;
}

/** Writes the report from the records. Code writes it, so the figures can't be invented. */
export async function buildReport(s: Store, date: string, since: string, startEquity: number, writeTo = ""): Promise<{ subject: string; text: string }> {
  const [trades, events, ticks, snaps, trust, changes, mails, ai, decisions] = await Promise.all([
    s.list<Trade>("trade", 500), s.list<NewsEvent>("event", 3000), s.list<TickLog>("tick", 600), s.list<Snapshot>("snapshot", 1), s.list<Trust>("trust", 100),
    s.list<RuleChange>("rules", 500), s.list<InMail>("email", 2000), s.list<AiCall>("ai", 1000), s.list<Decision>("decision", 500),
  ]);
  const after = (iso: string | null) => !!iso && iso > since;
  const bought = trades.filter((t) => after(t.entryAt)), sold = trades.filter((t) => t.status === "closed" && after(t.closedAt));
  const held = trades.filter((t) => t.status === "open" || t.status === "exiting"), closed = trades.filter((t) => t.status === "closed");
  const snap = snaps[0], rules = foldRules(changes, Date.now());
  const L: string[] = [];
  const section = (title: string, lines: string[]) => { if (lines.length) L.push("", title.toUpperCase(), ...lines); };

  L.push(bought.length || sold.length ? `Since the last report we bought ${plural(bought.length, "stock")} and sold ${sold.length}.` : "Nothing was bought or sold since the last report.");
  if (snap) L.push(`The portfolio is worth ${usd(snap.equity)}, ${signed(snap.equity - startEquity)} (${(((snap.equity - startEquity) / startEquity) * 100).toFixed(2)}%) since the pilot began. Cash is ${usd(snap.cash)}.`);
  L.push(`Completed trades so far: ${closed.length}.`);

  if (!bought.length) {
    const read = events.filter((e) => after(e.seenAt)), judged = read.filter((e) => e.verdict && e.status === "rejected");
    const best = judged.sort((a, b) => b.verdict!.strength - a.verdict!.strength)[0];
    const why: string[] = [];
    const opened = ticks.filter((t) => after(t.at) && t.open);
    if (!ticks.some((t) => after(t.at))) why.push("The system has no completed checks on record for this period.");
    else if (!opened.length) why.push("The market has not been open since the last report.");
    else if (rules.paused) why.push("You asked for buying to be paused.");
    else if (!read.length) why.push("No new articles came in while buying was allowed.");
    else why.push(`We checked ${plural(read.length, "new article")} and none passed every check. Buying without a good reason would be worse than waiting.`);
    if (best) why.push(`The strongest was about ${best.verdict!.symbol}: "${best.article.headline}". Not bought because: ${best.why}. ${best.article.url ?? ""}`.trim());
    section("Why nothing was bought", why);
  }
  section("Bought", bought.map((t) => {
    const v = events.find((e) => e.id === t.eventId)?.verdict;
    return `- ${t.symbol}: ${t.qty} shares at ${usd(t.entryPrice ?? 0)} (${usd(t.qty * (t.entryPrice ?? 0))}). Why: ${v?.reason ?? t.headline} News: "${t.headline}" ${t.url}`;
  }));
  section("Sold, and how those trades turned out", sold.map((t) => `- ${t.symbol}: sold at ${usd(t.exitPrice ?? 0)}, ${signed(t.pnl ?? 0)} (${t.pnlPct}%). ${t.exitReason}. Bought on: "${t.headline}" ${t.url}`));
  const trims = decisions.filter((d) => d.action === "trim" && after(d.at));
  section("Reduced", trims.map((d) => `- ${d.symbol}: ${d.why}`));
  // One line, so the email stays short. Each holding's stop-loss and reason are on the dashboard.
  section(`Still holding ${plural(held.length, "stock")}`, held.length ? [held.map((t) => {
    const p = snap?.positions.find((x) => x.symbol === t.symbol), change = p && t.entryPrice ? ((p.price - t.entryPrice) / t.entryPrice) * 100 : null;
    return change === null ? t.symbol : `${t.symbol} ${change < 0 ? "down" : "up"} ${Math.abs(change).toFixed(1)}%`;
  }).join(", ") + (snap ? " since buying." : ".")] : []);
  section("What we learned", trust.flatMap((t) => {
    const h = t.history.filter((x) => after(x.at));
    if (!h.length) return [];
    const [kind, name] = t.key.split(":"), from = h[0].before, to = h.at(-1)!.after;
    return [`- ${kind === "source" ? `News from ${name}` : `${name.replace(/_/g, " ")} news`} now counts for ${to < from ? "less" : "more"}: trust went from ${from} to ${to} after ${h.map((x) => x.symbol).join(", ")}.`];
  }));
  section("Conditions you changed", changes.filter((c) => after(c.at)).flatMap(describe).map((x) => `- ${x}`));
  const others = mails.filter((m) => after(m.at) && !m.auto && /not followed/i.test(m.outcome ?? ""));
  section("Other emails received", others.slice(0, 5).map((m) => `- ${m.outcome}`).concat(others.length > 5 ? [`- And ${others.length - 5} more.`] : []));
  const unread = mails.filter((m) => m.trusted && m.status === "waiting");
  const broken = ticks.filter((t) => after(t.at) && t.error).length;
  const deaf = ticks.filter((t) => after(t.at) && t.notes.some((n) => n.startsWith("Inbox unavailable"))).length;
  section("Problems", [
    ...(deaf ? [`- The inbox could not be checked ${plural(deaf, "time")}. Emails are kept and read as soon as it answers.`] : []),
    ...(unread.length ? [`- ${plural(unread.length, "email")} from you could not be read yet. It is being tried again every few minutes.`] : []),
    ...(broken ? [`- ${broken} of ${ticks.filter((t) => after(t.at)).length} checks had a fault. Stop-losses stay in place at the broker during a fault.`] : []),
  ]);
  const calls = ai.filter((c) => after(c.at)), cost = calls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
  L.push("", `Running cost since the last report: $${cost.toFixed(3)} for ${plural(calls.length, "AI call")}.`);
  L.push(`Paper money only. To change the pilot's conditions, reply to this email${writeTo ? ` or write to ${writeTo}` : ""}.`, "", "Anchorline pilot (automated)");
  const nice = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return { subject: `Anchorline pilot, ${nice}: ${bought.length || sold.length ? `${bought.length} bought, ${sold.length} sold` : "no trades"}${snap ? `, ${usd(snap.equity)}` : ""}`, text: L.join("\n") };
}

/** Every figure in an AI-edited report must already be in the original. */
export function sameFigures(original: string, edited: string): boolean {
  const nums = (t: string) => t.match(/\d[\d,]*(\.\d+)?/g) ?? [], known = new Set(nums(original));
  return nums(edited).every((n) => known.has(n));
}

export async function sendDueReport(s: Store, broker: Broker, d: MailDeps, notes: string[]): Promise<void> {
  const meta = await s.get<{ id: string; startedAt: string; startEquity: number }>("meta", "portfolio");
  if (!meta) return;
  const now = Date.parse((await broker.clock()).now), all = await s.list<Report>("report", 60);
  const calendar = await broker.calendar(istDate(now - 2 * 86400000), istDate(now + 86400000));
  const rules = foldRules(await s.list<RuleChange>("rules", 500), now);
  const hit = reportDue(now, rules.reportTime, calendar, meta.startedAt, new Set(all.filter((r) => r.status === "sent").map((r) => r.id)));
  if (!hit) return;
  let r = all.find((x) => x.id === hit.date);
  if (!r) {
    const last = all.filter((x) => x.status === "sent").sort((a, b) => b.at.localeCompare(a.at))[0];
    const draft = await buildReport(s, hit.date, last?.at ?? meta.startedAt, meta.startEquity, d.inbox ?? d.address);
    if (rules.reportNotes.length) {
      const edited = await d.revise(draft.text, rules.reportNotes);
      if (edited && sameFigures(draft.text, edited)) draft.text = edited;
      else notes.push("The report went out in its usual form because the edited version could not be checked");
    }
    r = { id: hit.date, due: hit.due, at: new Date().toISOString(), to: d.principal, ...draft, status: "sending", error: null };
    await s.put("report", r); // saved first, so a retry sends exactly the same email and Resend drops any duplicate
  }
  try { await d.send({ to: d.principal, subject: r.subject, text: r.text, key: `report-${r.id}-${r.at}` }); r.status = "sent"; r.error = null; } catch (e) { r.status = "failed"; r.error = (e as Error).message.slice(0, 300); notes.push(`Daily report not sent yet: ${r.error}`); }
  await s.put("report", r);
}

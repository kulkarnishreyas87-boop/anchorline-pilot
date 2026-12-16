import type { Store } from "./store";
import { foldRules } from "./rules";
import type { InMail, ListField, RuleChange, Rules, Snapshot, Trade, Trust } from "./types";

/** What the AI makes of an email. It only describes; the code below decides what may change. */
export type Reading = {
  writtenBy: "karthik" | "someone_else" | "unclear";
  otherName: string;
  kind: "change" | "question" | "change_and_question" | "other" | "automatic";
  changes: { field: string; op: "set" | "add" | "remove"; value: string; quote: string; from: string; until: string }[];
  unsupported: string[];
  question: string;
  unclear: string;
  summary: string;
};
export type ListedMail = { id: string; at: string; from: string; to: string[]; subject: string; messageId: string | null };
export type FullMail = { text: string; messageId: string | null; headers: Record<string, string>; dmarc: string | null; receivedFor?: string[] };
export type OutMail = { to: string; subject: string; text: string; key: string; inReplyTo?: string | null };

export type MailDeps = {
  address: string; // the address the pilot sends from
  inbox?: string; // where it receives, if that is a different address
  principal: string; // whose instructions count; several addresses are separated by commas
  list(since: string): Promise<ListedMail[]>;
  get(id: string): Promise<FullMail>;
  send(m: OutMail): Promise<void>; // throws if it did not go out
  read(text: string, subject: string, now: string, rules: Rules): Promise<Reading | null>;
  answer(question: string, facts: unknown): Promise<string | null>;
  revise(draft: string, notes: string[]): Promise<string | null>;
};

export const bare = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
const DAY = 86400000;
/** One form per mailbox, so capitals, +tags and Gmail's dots don't make the same person look like a stranger. */
export function mailbox(s: string): string {
  const [name, host = ""] = bare(s).split("@"), gmail = host === "gmail.com" || host === "googlemail.com";
  return `${gmail ? name.split("+")[0].replace(/\./g, "") : name.split("+")[0]}@${gmail ? "gmail.com" : host}`;
}
export const isPrincipal = (d: { principal: string }, from: string) => d.principal.split(",").filter((x) => x.trim()).map(mailbox).includes(mailbox(from));

/** Keeps only what the person newly wrote. Returns "" if there is nothing new, never the quoted history. */
export function newestPart(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim(), next = lines.slice(i, i + 3).map((x) => x.trim());
    if (l.startsWith(">")) continue;
    if (/^On\s/.test(l) && [1, 2, 3].some((n) => /\swrote:$/i.test(next.slice(0, n).join(" ")))) break;
    if (/^-{2,}\s*(Original|Forwarded) message/i.test(l)) break;
    if (/^From:\s/i.test(l) && next.slice(1).some((x) => /^(Sent|To|Date|Subject):\s/i.test(x))) break;
    out.push(lines[i]);
  }
  const top = out.join("\n").trim();
  if (top) return top;
  // Nothing above the quote: some people write underneath it. Only counts when the quote is marked with ">".
  const last = lines.findLastIndex((l) => l.trim().startsWith(">"));
  return last < 0 ? "" : lines.slice(last + 1).join("\n").trim();
}

export function isAutomatic(from: string, subject: string, h: Record<string, string>, trusted: boolean): boolean {
  const auto = h["auto-submitted"];
  // "auto-generated" can simply mean a script sent it, so from Karthik it is still read. "auto-replied" is an out-of-office.
  if (auto && auto.trim().toLowerCase() !== "no" && (!trusted || /^auto-replied/i.test(auto.trim()))) return true;
  if (h["x-autoreply"] || h["x-autorespond"]) return true;
  if (/^(mailer-daemon|postmaster)@/i.test(bare(from))) return true;
  if (/^(automatic reply|auto(matic)?[- ]?reply|out of office|undeliverable|delivery status notification)/i.test(subject)) return true;
  // Newsletter markings only count for strangers: a shared address can add list headers to genuine mail.
  return !trusted && (/^(no-?reply|donotreply)@/i.test(bare(from)) || !!h["list-unsubscribe"] || /bulk|junk/i.test(h["precedence"] ?? ""));
}

const NUMBERS: Record<string, [number, number, boolean]> = {
  maxPositionPct: [0.5, 100, false], targetPositionPct: [0.5, 100, false], maxPositions: [1, 100, true], cashReservePct: [0, 95, false],
  maxHoldDays: [1, 30, true], stopLossPct: [0.5, 50, false], maxBuysPerDay: [0, 50, true], minSources: [1, 5, true], minPrice: [0, 10000, false],
};
const FLAGS = new Set(["paused", "closeAll", "sellBanned"]);
const LISTS = new Set<string>(["bannedSymbols", "bannedSectors", "bannedSources", "onlySymbols", "onlySectors", "sellSymbols", "notes", "reportNotes"]);
export const SECTORS = ["technology", "communication", "consumer_discretionary", "consumer_staples", "healthcare", "financials", "industrials", "energy", "materials", "utilities", "real_estate", "other"];

/** Checks every change the AI proposes. Anything outside the known fields and ranges is reported back, never guessed. */
export function toChanges(m: { id: string; at: string }, r: Reading): { changes: RuleChange[]; problems: string[] } {
  const groups = new Map<string, RuleChange>(), problems: string[] = [];
  const when = (s: string) => (s && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null);
  for (const c of r.changes) {
    const from = when(c.from), until = when(c.until), said = c.quote || c.value;
    if ((c.from && !from) || (c.until && !until)) { problems.push(said); continue; }
    const key = `${from ?? ""}|${until ?? ""}`;
    const g = groups.get(key) ?? { id: `${m.id}-${groups.size + 1}`, at: m.at, from, until, summary: r.summary, quote: "", set: {}, add: {}, remove: {} };
    const set = g.set as Record<string, unknown>;
    if (NUMBERS[c.field] && c.op === "set") {
      const [lo, hi, whole] = NUMBERS[c.field], n = Number(c.value.replace(/[%$,\s]/g, ""));
      if (!c.value.trim() || !Number.isFinite(n) || n < lo || n > hi || (whole && !Number.isInteger(n))) { problems.push(said); continue; }
      set[c.field] = n;
    } else if (FLAGS.has(c.field) && c.op === "set" && /^(true|false)$/i.test(c.value.trim())) {
      const on = c.value.trim().toLowerCase() === "true";
      set[c.field] = on;
      if (c.field === "closeAll" && on) set.paused = true; // don't sell everything and buy it straight back
      if (c.field === "paused" && !on) set.closeAll = false;
    } else if (c.field === "reportTime" && c.op === "set" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(c.value.trim())) {
      set.reportTime = c.value.trim().padStart(5, "0");
    } else if (LISTS.has(c.field) && c.value.trim()) {
      const f = c.field as ListField, free = f === "notes" || f === "reportNotes";
      let items = (free ? [c.value] : c.value.split(",")).map((x) => x.trim()).filter(Boolean);
      if (!free && !(c.op === "remove" && items[0] === "*")) {
        if (f.endsWith("Symbols")) items = items.map((x) => x.toUpperCase()).filter((x) => /^[A-Z]{1,5}(\.[A-Z])?$/.test(x));
        else items = items.map((x) => x.toLowerCase().replace(f === "bannedSources" ? /^$/ : /[\s-]+/g, "_")).filter((x) => f === "bannedSources" || SECTORS.includes(x));
      }
      if (!items.length) { problems.push(said); continue; }
      if (c.op === "set") g.remove[f] = ["*"];
      const side = c.op === "remove" ? g.remove : g.add;
      side[f] = [...(side[f] ?? []), ...items];
    } else { problems.push(said); continue; }
    g.quote = [g.quote, c.quote].filter(Boolean).join(" / ").slice(0, 600);
    groups.set(key, g);
  }
  return { changes: [...groups.values()], problems };
}

const words = (s: string) => s.replace(/_/g, " ");
export const ist = (iso: string) => `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST`;

/** Says in plain words what a saved change does, written by code so it always matches what is enforced. */
export function describe(c: RuleChange): string[] {
  const s = c.set, out: string[] = [];
  if (s.maxPositionPct !== undefined) out.push(`No more than ${s.maxPositionPct}% of the portfolio in any one stock. Holdings near or above that are reduced at the next check while the market is open.`);
  if (s.targetPositionPct !== undefined) out.push(`New buys aim for about ${s.targetPositionPct}% of the portfolio each, staying under the limit per stock.`);
  if (s.maxPositions !== undefined) out.push(`No more than ${s.maxPositions} stocks at a time. If we hold more, the weakest are sold.`);
  if (s.cashReservePct !== undefined) out.push(`At least ${s.cashReservePct}% is kept in cash. If we have less, the weakest holdings are sold.`);
  if (s.maxHoldDays !== undefined) out.push(`Every position is sold within ${s.maxHoldDays} trading day${s.maxHoldDays === 1 ? "" : "s"}, counting the day it was bought.`);
  if (s.stopLossPct !== undefined) out.push(`The stop-loss is ${s.stopLossPct}% below the buying price, for current holdings too.`);
  if (s.maxBuysPerDay !== undefined) out.push(`No more than ${s.maxBuysPerDay} new buys a day.`);
  if (s.minSources !== undefined) out.push(`A buy now needs ${s.minSources} separate article${s.minSources === 1 ? "" : "s"} about the same stock.`);
  if (s.minPrice !== undefined) out.push(`No stocks priced under $${s.minPrice}.`);
  if (s.closeAll) out.push("Every position is sold at the next check while the market is open, and buying stops until you say to resume.");
  else if (s.paused) out.push("Buying stops until you say to resume. Sales and daily reports continue.");
  else if (s.paused === false) out.push("Buying resumes.");
  if (s.reportTime !== undefined) out.push(`The daily report goes out at ${s.reportTime} India time.`);
  const L: Record<ListField, [string, string]> = {
    bannedSymbols: ["Not buying these stocks:", "Allowed again:"], bannedSectors: ["Not buying in these sectors:", "Sectors allowed again:"], bannedSources: ["Not using these news sources:", "News sources allowed again:"],
    onlySymbols: ["Buying only these stocks:", "No longer limited to:"], onlySectors: ["Buying only in these sectors:", "No longer limited to these sectors:"], sellSymbols: ["Selling these, and not buying them again:", "May be bought again:"],
    notes: ["Checked before every buy:", "Condition dropped:"], reportNotes: ["In the daily report:", "Dropped from the daily report:"],
  };
  for (const f of Object.keys(L) as ListField[]) {
    const gone = c.remove[f]?.filter((x) => x !== "*");
    if (c.remove[f]?.includes("*") && !c.add[f]) out.push(`${L[f][1]} everything listed before`);
    if (gone?.length) out.push(`${L[f][1]} ${gone.map(words).join(", ")}`);
    const shown = f === "bannedSymbols" ? c.add[f]?.filter((x) => !c.add.sellSymbols?.includes(x)) : c.add[f];
    if (shown?.length) out.push(`${L[f][0]} ${shown.map(f === "notes" || f === "reportNotes" ? String : words).join(", ")}`);
  }
  if (s.sellBanned) out.push("Holdings covered by a ban are sold too.");
  else if (c.add.bannedSymbols?.some((x) => !c.add.sellSymbols?.includes(x)) || c.add.bannedSectors || c.add.onlySectors || c.add.onlySymbols) out.push("Shares we already hold are kept until their planned sale. Tell me if you want them sold now.");
  const span = [c.from && `from ${ist(c.from)}`, c.until && `until ${ist(c.until)}`].filter(Boolean).join(" ");
  return span ? out.map((x) => `${x} (${span})`) : out;
}

const sign = (d: MailDeps) => `\n\nTo change or ask anything, write to ${d.inbox ?? d.address}\n\nAnchorline pilot (automated)`;
const re = (s: string) => (/^re:/i.test(s) ? s : `Re: ${s || "your message"}`);

/** Collects new mail, files it, then deals with everything still waiting. Nothing is lost if a run fails half-way. */
export async function handleInbox(store: Store, d: MailDeps, notes: string[]): Promise<void> {
  const listed = await d.list(new Date(Date.now() - 7 * DAY).toISOString()).catch((e) => { notes.push(`Inbox unavailable: ${e.message.slice(0, 150)}`); return [] as ListedMail[]; });
  const own = [d.address, d.inbox ?? d.address].map(mailbox), hosts = own.map((x) => x.split("@")[1]);
  const mine = listed.filter((m) => m.to.some((t) => own.includes(mailbox(t))) && !own.includes(mailbox(m.from)));
  // Blind copies and forwards don't show our address, so ask who they were really delivered to.
  const hidden = listed.filter((m) => !own.includes(mailbox(m.from)) && !m.to.some((t) => hosts.includes(mailbox(t).split("@")[1])));
  for (const m of hidden.slice(0, 10)) if ((await d.get(m.id).catch(() => null))?.receivedFor?.some((t) => own.includes(mailbox(t)))) mine.push(m);
  const known = await store.known("email", mine.map((m) => m.id));
  for (const m of mine.filter((x) => !known.has(x.id)).sort((a, b) => a.at.localeCompare(b.at)))
    await store.add<InMail>("email", { id: m.id, at: m.at, from: m.from, subject: m.subject, text: null, messageId: m.messageId, auto: false, spoofed: false, status: "waiting", tries: 0, outcome: null, reply: null, replied: false, trusted: isPrincipal(d, m.from) });
  const waiting = (await store.list<InMail>("email", 2000)).filter((m) => m.status === "waiting")
    .sort((a, b) => Number(b.trusted) - Number(a.trusted) || a.at.localeCompare(b.at)); // Karthik first, so a pile of other mail can't hold him up
  for (const m of waiting.slice(0, 10)) {
    try {
      m.tries += 1;
      if (!m.outcome) await decide(store, d, m);
      await store.put("email", m); // the decision is saved before replying, so a failed reply is retried on its own
      if (m.outcome && m.reply) {
        await d.send({ to: bare(m.from), subject: re(m.subject), text: m.reply + sign(d), key: `reply-${m.id}`, inReplyTo: m.messageId });
        m.replied = true;
      }
      if (m.outcome) m.status = "handled";
    } catch (e) {
      notes.push(`Email from ${m.trusted ? "Karthik" : "someone else"} will be tried again: ${(e as Error).message.slice(0, 150)}`);
      if (!m.trusted && m.tries >= 40) { m.status = "handled"; m.outcome ??= `${bare(m.from)}: could not be read. Not followed.`; } // Karthik's is never given up on
    }
    await store.put("email", m);
  }
}

/** Works out what an email means and applies it. Leaves outcome empty if the AI couldn't read it, so it is tried again. */
async function decide(store: Store, d: MailDeps, m: InMail): Promise<void> {
  const full = await d.get(m.id);
  const h = Object.fromEntries(Object.entries(full.headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  m.text = newestPart(full.text).slice(0, 8000);
  m.messageId = full.messageId ?? m.messageId;
  m.auto = isAutomatic(m.from, m.subject, h, m.trusted);
  m.spoofed = m.trusted && full.dmarc?.toLowerCase() === "fail";
  if (m.auto) { m.outcome = "Automatic message, filed"; return; }
  if (m.spoofed) {
    m.outcome = "Claimed to be Karthik but failed the sender check, so not followed";
    m.reply = "An email using your address failed the sender check, so I haven't acted on it. If it was you, please send the instruction again.";
    return;
  }
  if (!m.text && m.trusted && m.subject.trim() && !/^(re|fwd?):/i.test(m.subject.trim())) m.text = m.subject.trim(); // the whole instruction was in the subject line
  if (!m.text) { m.outcome = "No new text to read"; if (m.trusted) m.reply = "I couldn't find any new text in your email, so nothing has changed. Please write the instruction in the body of the email."; return; }

  const now = new Date();
  const before = foldRules(await store.list<RuleChange>("rules", 500), now.getTime());
  const r = await d.read(m.text, m.subject, now.toISOString(), before);
  if (!r) throw new Error("the AI could not read it yet");
  if (r.kind === "automatic" && !(m.trusted && (r.changes.length || r.question))) { m.outcome = "Automatic message, filed"; return; }

  if (!m.trusted || r.writtenBy === "someone_else") {
    const asks = r.kind !== "other";
    m.outcome = `${r.otherName || (m.trusted ? "Someone else" : bare(m.from))}: ${r.summary}. Not followed, because only Karthik can change the pilot.`;
    const recent = (await store.list<InMail>("email", 200)).filter((x) => x.id !== m.id && x.reply && bare(x.from) === bare(m.from) && now.getTime() - Date.parse(x.at) < DAY).length;
    if (m.trusted || (asks && recent < 2)) m.reply = "Thank you for your message. The pilot follows instructions only from Karthik's own address, so nothing has been changed. If you are Karthik, please send it again from your usual address. I've noted your message in Karthik's next daily report.";
    return;
  }

  const { changes, problems } = toChanges(m, r);
  const parts: string[] = [];
  if (changes.length) {
    for (const c of changes) await store.add("rules", c);
    parts.push(`Done. ${changes.some((c) => c.from && Date.parse(c.from) > now.getTime()) ? "This is now set up:" : "This applies from now on:"}\n${changes.flatMap(describe).map((x) => `- ${x}`).join("\n")}`);
    const after = foldRules(await store.list<RuleChange>("rules", 500), now.getTime());
    if (after.maxPositionPct > before.maxPositionPct) parts.push(`This raises the risk: one bad result could now cost more, because a single stock can be ${after.maxPositionPct}% of the portfolio instead of ${before.maxPositionPct}%.`);
  }
  if (problems.length) parts.push(`I couldn't apply this part, so it has not changed anything: ${problems.map((p) => `"${p}"`).join("; ")}. Please give the exact number, stock or date.`);
  if (r.unsupported.length) parts.push(`I can't do this: ${r.unsupported.join("; ")}.`);
  if (r.unclear) parts.push(`One thing isn't clear: ${r.unclear}`);
  if (r.question && r.kind !== "change") {
    const a = await d.answer(r.question, await facts(store));
    if (!a && !changes.length) throw new Error("the AI could not answer yet");
    if (a) parts.push(a);
  }
  if (!parts.length) parts.push("Thank you, noted. Nothing in the pilot has changed.");
  m.reply = parts.join("\n\n");
  m.outcome = changes.length ? `Karthik changed the conditions: ${r.summary}` : `Karthik: ${r.summary}`;
}

/** The records the AI may answer from. Nothing secret is in here. */
async function facts(store: Store) {
  const [trades, trust, snaps, rules] = await Promise.all([store.list<Trade>("trade", 40), store.list<Trust>("trust", 50), store.list<Snapshot>("snapshot", 1), store.list<RuleChange>("rules", 500)]);
  return {
    portfolio: snaps[0] && { value: snaps[0].equity, cash: snaps[0].cash, at: ist(snaps[0].at) },
    rules: foldRules(rules, Date.now()),
    source_trust: trust.map((t) => ({ name: t.key, trades: t.n, wins: t.wins, trust: t.score })),
    trades: trades.filter((t) => t.status !== "failed").map((t) => ({ stock: t.symbol, status: t.status, shares: t.qty, bought: t.entryAt && ist(t.entryAt), buy_price: t.entryPrice, sold: t.closedAt && ist(t.closedAt), sell_price: t.exitPrice, result_usd: t.pnl, result_pct: t.pnlPct, why_bought: t.reason, why_sold: t.exitReason, news: t.headline, link: t.url })),
  };
}

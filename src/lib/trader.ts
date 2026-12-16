import { AlpacaError, type Broker } from "./alpaca";
import type { Judge } from "./judge";
import { dropReason, namesCompany, verdictProblem } from "./news";
import {
  MAX_MOVE_SINCE_NEWS_PCT, MIN_DOLLAR_VOLUME,
  banReason, bracketPrices, buyWindow, exitCall, finalScore, foldRules, lossGate, nyDate, sizeShares, startingTrust, stopPct, surplus, trustScore,
} from "./rules";
import type { Store } from "./store";
import { handleInbox, type MailDeps } from "./inbox";
import { sendDueReport } from "./report";
import type { Article, Decision, NewsEvent, Order, Position, RuleChange, Rules, TickLog, Trade, TradingDay, Trust } from "./types";

export type TickDeps = { broker: Broker; store: Store; judge: Judge; endDate?: string | null; mail?: MailDeps; linkOpens?: (url: string) => Promise<boolean>; sleep?: (ms: number) => Promise<void> };
export type TickResult = { skipped: true } | (TickLog & { skipped?: false });

const LIVE = new Set(["planned", "submitted", "open", "exiting"]);
const DONE = new Set(["filled", "canceled", "expired", "rejected", "done_for_day", "replaced"]);
const isOpen = (o: Order) => !DONE.has(o.status);
const MAX_BUYS_PER_TICK = 3;
const BATCH = 20, BATCHES = 8; // up to 160 articles read per run
const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function currentRules(store: Store, now = Date.now()): Promise<Rules> {
  return foldRules(await store.list<RuleChange>("rules", 500), now);
}

/** One full cycle. Safe to call at any time and as often as you like: a lock lets only one run. */
export async function runTick(d: TickDeps): Promise<TickResult> {
  const token = await d.store.lock("tick", 300);
  if (!token) return { skipped: true };
  const started = Date.now();
  const log: TickLog = { id: `t${started}`, at: new Date(started).toISOString(), ms: 0, open: false, bought: [], sold: [], newArticles: 0, notes: [], error: null };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { log.error = [log.error, `${name}: ${(e as Error).message.slice(0, 300)}`].filter(Boolean).join("; "); console.error(`${name} failed:`, (e as Error).message); }
  };
  try {
    // Email comes first, so a new condition applies to the very next decision. A fault in one step never stops the others.
    if (d.mail) await step("inbox", () => handleInbox(d.store, d.mail!, log.notes));
    await step("trading", () => new Cycle(d, log).run());
    if (d.mail) await step("report", () => sendDueReport(d.store, d.broker, d.mail!, log.notes));
  } finally {
    log.ms = Date.now() - started;
    await d.store.put("tick", log).catch((e) => console.error("could not save the run log:", e.message));
    await d.store.unlock("tick", token).catch(() => {});
  }
  return log;
}

class Cycle {
  private b: Broker;
  private s: Store;
  private sleep: (ms: number) => Promise<void>;
  private spy: number | null = null;

  constructor(private d: TickDeps, private log: TickLog) {
    this.b = d.broker;
    this.s = d.store;
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private note(s: string) { this.log.notes.push(s); }
  private async decide(x: Omit<Decision, "at">) { await this.s.add<Decision>("decision", { ...x, at: new Date().toISOString() }); }

  async run() {
    const { b, s } = this;
    const [clock, rules] = await Promise.all([b.clock(), currentRules(s)]);
    this.log.open = clock.isOpen;
    const today = nyDate(clock.now);
    const day = 86400000, t0 = Date.parse(clock.now);
    const calendar = await b.calendar(nyDate(new Date(t0 - 12 * day)), nyDate(new Date(t0 + 7 * day)));
    const todays = calendar.find((x) => x.date === today);
    this.spy = await b.quotes(["SPY"]).then((q) => q.SPY?.price ?? null).catch(() => null);

    // 1. Make our records match the broker's. Alpaca is always right.
    let trades = (await s.list<Trade>("trade", 1000)).filter((t) => LIVE.has(t.status));
    for (const t of trades) await this.guard(t.symbol, () => this.settle(t));
    trades = trades.filter((t) => LIVE.has(t.status));
    let positions = await b.positions();
    const account = await b.account();

    // 2. Exits come before anything else, and still run if the news or the AI is down.
    if (clock.isOpen) {
      const over = surplus(rules, positions, account.equity, account.cash);
      for (const t of trades.filter((x) => x.status === "open" || x.status === "exiting")) {
        await this.guard(t.symbol, async () => {
          const p = positions.find((x) => x.symbol === t.symbol);
          if (!p || p.qty <= 0) return;
          const extra = over[t.symbol];
          const call = (extra ? { qty: p.qty, kind: "sell" as const, reason: extra } : null) ?? exitCall(t, p, rules, account.equity, clock, calendar, this.d.endDate ?? null)
            ?? (t.status === "exiting" ? { qty: p.qty, kind: "sell" as const, reason: t.exitReason ?? "Finishing an earlier sale" } : null);
          if (call) await this.sellShares(t, call.qty, call.kind, call.reason);
          if (t.status === "open") await this.ensureProtected(t, rules);
        });
      }
      positions = await b.positions();
    }
    for (const p of positions) if (!trades.some((t) => t.symbol === p.symbol)) this.note(`${p.symbol} is held at Alpaca but has no trade record`);

    const meta = (await s.get<{ id: string; startedAt: string; startEquity: number; haltDate: string | null }>("meta", "portfolio")) ?? { id: "portfolio", startedAt: this.log.at, startEquity: account.equity, haltDate: null };
    const gate = lossGate(account, meta.startEquity, today, meta.haltDate);
    await s.put("meta", { ...meta, haltDate: gate.haltDate });
    await s.put("snapshot", { id: this.log.id, at: this.log.at, equity: account.equity, cash: account.cash, positions });

    // 3. Read the news and buy, only when buying is allowed.
    const stop = buyWindow(clock, todays, this.d.endDate ?? null)
      ?? (rules.closeAll ? "Karthik asked for every position to be closed" : rules.paused ? "Karthik has paused buying" : gate.buys ? null : gate.why);
    const late = rules.maxHoldDays === 1 && todays && Date.parse(todays.close) - t0 < 120 * 60000 ? "Too late in the day to buy under a one-day holding limit" : null;
    const soon = Date.parse(clock.nextOpen) - t0 < 2 * 3600000; // read overnight news before the open, so it is ready in time
    if ((clock.isOpen || soon) && !rules.paused && !rules.closeAll) await this.readNews(this.freshSince(t0, today, calendar), rules);
    if (stop ?? late) { this.note(`Not buying: ${stop ?? late}`); return; }
    const since = this.freshSince(t0, today, calendar);
    const now = await b.account(); // exits above may have changed the cash
    await this.buy({ rules, since, half: gate.half, trades, positions, equity: now.equity, cash: now.cash });
  }

  /** One stock's problem must not stop the others. */
  private async guard(symbol: string, fn: () => Promise<unknown>) {
    try { await fn(); } catch (e) { this.note(`${symbol}: ${(e as Error).message.slice(0, 200)}`); }
  }

  /** News counts as fresh if it came out since the last close, or within three hours. */
  private freshSince(now: number, today: string, calendar: TradingDay[]): number {
    const prev = calendar.filter((x) => x.date < today).at(-1);
    return Math.min(now - 3 * 3600000, prev ? Date.parse(prev.close) : now - 18 * 3600000);
  }

  /** Brings one trade up to date from its orders at the broker. */
  private async settle(t: Trade) {
    const orders = await this.b.orders({ status: "all", symbol: t.symbol, after: new Date(Date.parse(t.createdAt) - 60000).toISOString() });
    const entry = orders.find((o) => o.clientId === t.clientId) ?? (await this.b.orderByClientId(t.clientId));
    const age = Date.now() - Date.parse(t.createdAt);
    if (!entry) {
      if (age > 120000) { t.status = "failed"; t.exitReason = "The order never reached Alpaca"; await this.s.put("trade", t); }
      return;
    }
    if (t.status === "planned") t.status = "submitted";
    if (entry.filledQty > 0) {
      t.qty = entry.filledQty;
      t.entryPrice = entry.filledAvg;
      t.entryAt ??= entry.filledAt ?? new Date().toISOString();
      t.entryDate ??= nyDate(t.entryAt);
      t.spyEntry ??= this.spy;
    }
    if (t.status === "submitted") {
      if (entry.status === "filled" || (DONE.has(entry.status) && entry.filledQty > 0)) t.status = "open";
      else if (DONE.has(entry.status)) { t.status = "failed"; t.exitReason = `Alpaca ended the order as ${entry.status}`; }
      else if (age > 10 * 60000) await this.b.cancel(entry.id);
    }
    const sells = orders.filter((o) => o.side === "sell" && o.filledQty > 0);
    t.soldQty = sells.reduce((n, o) => n + o.filledQty, 0);
    t.proceeds = sells.reduce((n, o) => n + o.filledQty * (o.filledAvg ?? 0), 0);
    t.sellOrderIds = sells.map((o) => o.id);
    if ((t.status === "open" || t.status === "exiting") && t.qty > 0 && t.soldQty >= t.qty) await this.close(t, sells);
    await this.s.put("trade", t);
  }

  private async close(t: Trade, sells: Order[]) {
    const last = [...sells].sort((a, b) => (a.filledAt ?? "").localeCompare(b.filledAt ?? "")).at(-1)!;
    // If the stop or target filled just before our own sale, that is the true reason.
    if (last.type.startsWith("stop")) t.exitReason = `Stop-loss: the price fell about ${t.stopPct}% from where we bought`;
    else if (last.type === "limit") t.exitReason = "Target price reached";
    else t.exitReason ??= "Sold";
    t.status = "closed";
    t.closedAt = last.filledAt ?? new Date().toISOString();
    t.exitPrice = r2(t.proceeds / t.soldQty);
    const costBasis = t.qty * (t.entryPrice ?? 0);
    t.pnl = r2(t.proceeds - costBasis);
    t.pnlPct = r2((t.pnl / costBasis) * 100);
    t.spyExit = this.spy;
    const market = t.spyEntry && t.spyExit ? ((t.spyExit - t.spyEntry) / t.spyEntry) * 100 : 0;
    t.excessPct = r2(t.pnlPct - market);
    await this.learn(t);
    await this.decide({
      id: `close-${t.id}`, symbol: t.symbol, action: "sell", tradeId: t.id, headline: t.headline, url: t.url,
      why: `${t.exitReason}. Result: ${t.pnl >= 0 ? "gain" : "loss"} of ${money(Math.abs(t.pnl))} (${t.pnlPct}%), ${t.excessPct >= 0 ? "better" : "worse"} than the S&P 500 by ${Math.abs(t.excessPct)} points.`,
    });
    this.log.sold.push(t.symbol);
  }

  /** A closed trade changes how much its source and its kind of news count next time. */
  private async learn(t: Trade) {
    if (t.learned) return;
    for (const key of t.trustKeys) {
      const tr = (await this.s.get<Trust & { id: string }>("trust", key)) ?? { id: key, key, n: 0, wins: 0, score: startingTrust(key), history: [] };
      if (tr.history.some((h) => h.tradeId === t.id)) continue;
      const before = tr.score;
      tr.n += 1;
      tr.wins += (t.excessPct ?? 0) > 0 ? 1 : 0;
      tr.score = trustScore(tr.n, tr.wins, startingTrust(key));
      tr.history.push({ at: new Date().toISOString(), tradeId: t.id, symbol: t.symbol, excessPct: t.excessPct ?? 0, before, after: tr.score });
      await this.s.put("trust", tr);
    }
    t.learned = true;
  }

  private async openSells(symbol: string) {
    return (await this.b.orders({ status: "open", symbol })).filter((o) => o.side === "sell" && isOpen(o));
  }

  /** Alpaca reserves shares for the stop and target, so those are cancelled and confirmed gone before selling. */
  private async sellShares(t: Trade, qty: number, kind: "sell" | "trim", reason: string) {
    if (kind === "sell") { t.status = "exiting"; t.exitReason = reason; await this.s.put("trade", t); }
    for (const o of await this.openSells(t.symbol)) await this.b.cancel(o.id);
    let waiting = await this.openSells(t.symbol);
    for (let i = 0; i < 8 && waiting.length; i++) { await this.sleep(750); waiting = await this.openSells(t.symbol); }
    if (waiting.length) { this.note(`${t.symbol}: stop and target not cancelled yet, trying again next run`); return; }
    const p = (await this.b.positions()).find((x) => x.symbol === t.symbol); // the stop may have filled meanwhile
    const n = Math.min(qty, p?.qty ?? 0);
    if (n > 0) {
      t.exitSeq += 1;
      await this.s.put("trade", t);
      await this.b.sell({ symbol: t.symbol, qty: n, clientId: `${t.clientId}-x${t.exitSeq}` });
      if (kind === "trim") {
        await this.decide({ id: `trim-${t.id}-${t.exitSeq}`, symbol: t.symbol, action: "trim", why: `Sold ${n} shares. ${reason}`, tradeId: t.id });
        this.log.sold.push(`${t.symbol} (part)`);
      }
    }
    for (let i = 0; i < 5 && (await this.openSells(t.symbol)).length; i++) await this.sleep(700);
    await this.settle(t);
  }

  /** Every open holding must have a stop waiting at the broker. Puts one back if it is missing. */
  private async ensureProtected(t: Trade, rules: Rules) {
    if (t.entryAt && Date.now() - Date.parse(t.entryAt) < 60000) return;
    const want = rules.stopLossPct && t.entryPrice ? bracketPrices(t.entryPrice, rules.stopLossPct).stop : null;
    if (want && Math.abs(want - t.stop) > 0.02) {
      // Karthik changed the stop-loss: take the old one off, then the code below places the new one.
      for (const o of await this.openSells(t.symbol)) await this.b.cancel(o.id);
      for (let i = 0; i < 8 && (await this.openSells(t.symbol)).length; i++) await this.sleep(750);
      t.stop = want; t.stopPct = rules.stopLossPct!;
      await this.s.put("trade", t);
    }
    if ((await this.openSells(t.symbol)).length) return;
    const p = (await this.b.positions()).find((x) => x.symbol === t.symbol);
    if (!p || p.qty <= 0) return;
    if (p.price <= t.stop) return this.sellShares(t, p.qty, "sell", "Stop-loss: the price was already below the stop level");
    if (p.price >= t.target) return this.sellShares(t, p.qty, "sell", "Target price reached");
    t.exitSeq += 1;
    await this.s.put("trade", t);
    await this.b.protect({ symbol: t.symbol, qty: p.qty, stop: t.stop, target: t.target, clientId: `${t.clientId}-p${t.exitSeq}` });
    this.note(`${t.symbol}: stop-loss put back in place`);
  }

  /** Fetches new articles, files every one worth reading, and has the AI assess as many as fit in this run. */
  private async readNews(since: number, rules: Rules) {
    const cursor = await this.s.get<{ id: string; at: string }>("meta", "news");
    // Overlaps the last fetch by half an hour, because some articles arrive late.
    const from = Math.max(since, cursor ? Date.parse(cursor.at) - 30 * 60000 : 0), asked = new Date().toISOString();
    try {
      const [all, companies] = await Promise.all([this.b.news(new Date(from).toISOString()), this.b.companies()]);
      const known = await this.s.known("event", all.map((a) => a.id));
      const save: NewsEvent[] = [];
      for (const raw of all) {
        const us = raw.symbols.filter((x) => companies.has(x));
        if (known.has(raw.id) || !us.length) continue; // seen before, or not about a US-listed stock
        this.log.newArticles += 1;
        const named = us.filter((x) => namesCompany(raw, x, companies.get(x)!));
        const a: Article = { ...raw, symbols: named, companies: Object.fromEntries(named.map((x) => [x, companies.get(x)!])) };
        const why = named.length ? dropReason(a, Date.now(), since) : `The feed tagged this ${us.join(", ")}, but the article is about a different company`;
        save.push({ id: a.id, article: why ? { ...a, content: "" } : a, verdict: null, status: why ? "rejected" : "queued", why: why ?? "Waiting to be read", seenAt: asked });
      }
      await Promise.all(save.map((e) => this.s.add("event", e)));
      // Continue from the newest article, not from now: if the feed stalls, what it publishes late is still picked up.
      const newest = all.map((x) => new Date(x.publishedAt).toISOString()).sort().at(-1);
      if (newest) await this.s.put("meta", { id: "news", at: newest });
    } catch (e) { this.note(`News unavailable: ${(e as Error).message.slice(0, 150)}`); }

    const queue = (await this.s.list<NewsEvent>("event", 4000)).filter((e) => e.status === "queued" && Date.parse(e.article.publishedAt) >= since)
      .sort((x, y) => y.article.publishedAt.localeCompare(x.article.publishedAt));
    if (queue.length > BATCH * BATCHES) this.note(`${queue.length - BATCH * BATCHES} articles left for the next run`);
    const batches = Array.from({ length: BATCHES }, (_, i) => queue.slice(i * BATCH, (i + 1) * BATCH)).filter((x) => x.length);
    await Promise.all(batches.map(async (batch) => {
      const { verdicts, call } = await this.d.judge(batch.map((e) => e.article), rules.notes);
      await this.s.put("ai", call);
      if (!call.ok) { this.note(`AI unavailable, so these articles wait: ${call.error}`); return; }
      for (const e of batch) {
        const v = verdicts.find((x) => x.articleId === e.id) ?? null;
        const why = v ? verdictProblem(e.article, v) : "The AI gave no answer for this article";
        await this.s.put<NewsEvent>("event", { ...e, article: { ...e.article, content: e.article.content.slice(0, 600) }, verdict: v, status: why ? "rejected" : "candidate", why: why ?? v!.reason, seenAt: new Date().toISOString() });
      }
    }));
  }

  private async buy(c: { rules: Rules; since: number; half: boolean; trades: Trade[]; positions: Position[]; equity: number; cash: number }) {
    const { rules } = c;
    const events = (await this.s.list<NewsEvent>("event", 4000)).filter((e) => e.status === "candidate" && Date.parse(e.article.publishedAt) >= c.since);
    const groups = new Map<string, NewsEvent[]>();
    for (const e of events) groups.set(e.verdict!.symbol, [...(groups.get(e.verdict!.symbol) ?? []), e]);

    const ranked: { e: NewsEvent; all: NewsEvent[]; score: number; keys: string[] }[] = [];
    for (const all of groups.values()) {
      all.sort((a, b) => b.verdict!.strength - a.verdict!.strength);
      const e = all[0], keys = [`source:${e.article.source}`, `kind:${e.verdict!.eventType}`];
      const trusts = await Promise.all(keys.map(async (k) => (await this.s.get<Trust>("trust", k))?.score ?? startingTrust(k)));
      ranked.push({ e, all, keys, score: finalScore(e.verdict!.strength, trusts) });
    }
    ranked.sort((a, b) => b.score - a.score);

    const live = c.trades.filter((t) => LIVE.has(t.status));
    let count = new Set([...live.map((t) => t.symbol), ...c.positions.map((p) => p.symbol)]).size;
    let pending = (await this.b.orders({ status: "open" }))
      .filter((o) => o.side === "buy" && isOpen(o))
      .reduce((n, o) => n + (o.qty - o.filledQty) * (live.find((t) => t.clientId === o.clientId)?.plannedPrice ?? 0) * 1.01, 0);
    const recent = (await this.s.list<Trade>("trade", 200)).filter((t) => t.status !== "failed" && Date.now() - Date.parse(t.closedAt ?? t.createdAt) < 20 * 3600000);

    const today = nyDate(new Date());
    const already = recent.filter((t) => nyDate(t.createdAt) === today).length;
    const boughtToday = () => already + this.log.bought.length;

    for (const { e, all, score, keys } of ranked) {
      if (this.log.bought.length >= MAX_BUYS_PER_TICK) break;
      const v = e.verdict!, a = e.article, sym = v.symbol;
      /** final: never reconsider this news. Otherwise it may still qualify on a later run. */
      const skip = async (why: string, final = true) => {
        await this.decide({ id: `skip-${e.id}-${why.replace(/[\d.]+/g, "#").slice(0, 60)}`, symbol: sym, action: "skip", why, eventId: e.id, headline: a.headline, url: a.url });
        if (final) for (const x of all) await this.s.put("event", { ...x, status: "rejected", why });
      };
      await this.guard(sym, async () => {
        if (score < rules.scoreBar) return skip(`Score ${score} is below the ${rules.scoreBar} needed (news strength ${v.strength}, adjusted for trust)`);
        const ban = banReason(rules, sym, v.sector, a.source);
        if (ban) return skip(ban);
        if (rules.notes.length && rules.changedAt && e.seenAt < rules.changedAt) return skip("Read before Karthik's latest condition, so it wasn't checked against it");
        if (rules.maxBuysPerDay !== null && boughtToday() >= rules.maxBuysPerDay) return skip(`Karthik's limit of ${rules.maxBuysPerDay} buys a day is reached`, false);
        if (new Set(all.map((x) => x.article.url)).size < rules.minSources) return skip(`Needs ${rules.minSources} separate articles`, false);
        if (c.positions.some((p) => p.symbol === sym) || recent.some((t) => t.symbol === sym)) return skip("Already traded or held recently");
        if (count >= rules.maxPositions) return skip(`Already holding the maximum of ${rules.maxPositions} stocks`, false);

        const asset = await this.b.asset(sym);
        if (!asset?.tradable || !["NYSE", "NASDAQ", "AMEX", "ARCA", "BATS"].includes(asset.exchange)) return skip("Not tradable on a main US exchange");
        const q = (await this.b.quotes([sym]))[sym];
        if (!q?.price) return skip("No price available", false);
        if (Date.now() - Date.parse(q.tradeTime) > 20 * 60000) return skip("The latest price is too old to trust", false);
        if (q.price < rules.minPrice) return skip(`Price is under $${rules.minPrice}`);
        const bars = (await this.b.dailyBars([sym]))[sym]?.slice(-14) ?? [];
        if (bars.length < 10) return skip("Not enough price history");
        const range = bars.reduce((n, b) => n + ((b.h - b.l) / b.c) * 100, 0) / bars.length;
        const dollars = bars.reduce((n, b) => n + b.c * b.v, 0) / bars.length;
        if (dollars < MIN_DOLLAR_VOLUME) return skip("Too thinly traded to buy and sell safely");
        const before = await this.b.priceAt(sym, a.publishedAt);
        if (!before) return skip("Couldn't find the price from before the news", false);
        const moved = r2(((q.price - before) / before) * 100);
        if (moved > MAX_MOVE_SINCE_NEWS_PCT) return skip(`Already up ${moved}% since the news, so we're too late`);
        if (moved < -2) return skip(`Down ${-moved}% since the news: the market disagrees with the good news`);

        if (this.d.linkOpens && !(await this.d.linkOpens(a.url!))) return skip("The news link doesn't open, so the reason couldn't be checked");

        const sp = rules.stopLossPct ?? stopPct(range), { stop, target } = bracketPrices(q.price, sp);
        const qty = sizeShares({ rules, equity: c.equity, cash: c.cash, pendingBuys: pending, price: q.price, stopPct: sp, half: c.half, heldValue: 0 });
        if (qty < 1) return skip("Not enough free cash after the reserve", false);
        const pct = r2((qty * q.price * 100) / c.equity);
        const reason = `Bought because of this news: "${a.headline}" (${a.source}, ${a.publishedAt}). ${v.reason} The article says: "${v.quote}". Score ${score} (strength ${v.strength}, adjusted for how reliable this source and kind of news have been). The price had moved ${moved}% since the news. Size ${pct}% of the portfolio, stop-loss ${sp}% below at about ${money(stop)}, target about ${money(target)}, planned sale by trading day ${rules.planHoldDays}.`;
        const t: Trade = {
          id: `${sym}-${e.id}`, symbol: sym, sector: v.sector, status: "planned", clientId: `acl-${sym}-${e.id}`,
          eventId: e.id, headline: a.headline, url: a.url!, source: a.source, publishedAt: a.publishedAt, eventType: v.eventType, quote: v.quote,
          reason, score, trustKeys: keys, plannedQty: qty, plannedPrice: q.price, stopPct: sp, stop, target,
          createdAt: new Date().toISOString(), entryDate: null, entryAt: null, entryPrice: null, qty: 0, soldQty: 0, proceeds: 0,
          exitReason: null, exitSeq: 0, sellOrderIds: [], closedAt: null, exitPrice: null, pnl: null, pnlPct: null,
          spyEntry: this.spy, spyExit: null, excessPct: null, learned: false,
        };
        // The reason is saved before the order is sent, and the same news can only ever create one trade.
        if (!(await this.s.add("trade", t))) return;
        for (const x of all) await this.s.put("event", { ...x, status: "used", why: `Used for trade ${t.id}` });
        const reserved = qty * q.price * 1.01;
        count += 1;
        pending += reserved;
        try {
          await this.b.buyBracket({ symbol: sym, qty, stop, target, clientId: t.clientId });
        } catch (err) {
          // It may have gone through even though the answer was lost, so look before judging.
          const found = await this.b.orderByClientId(t.clientId).catch(() => null);
          if (!found) {
            if (!(err instanceof AlpacaError) || err.status < 400 || err.status >= 500) throw err; // the next run checks whether it arrived
            t.status = "failed";
            t.exitReason = err.message;
            await this.s.put("trade", t);
            await this.decide({ id: `fail-${t.id}`, symbol: sym, action: "skip", why: `Alpaca refused the order: ${err.message}`, eventId: e.id, headline: a.headline, url: a.url });
            count -= 1;
            pending -= reserved;
            return;
          }
        }
        t.status = "submitted";
        await this.s.put("trade", t);
        await this.decide({ id: `buy-${t.id}`, symbol: sym, action: "buy", why: reason, eventId: e.id, tradeId: t.id, headline: a.headline, url: a.url });
        this.log.bought.push(sym);
        await this.sleep(1200);
        await this.settle(t);
      });
    }
  }
}

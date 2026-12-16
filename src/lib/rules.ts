import type { Account, Clock, ListField, Position, RuleChange, Rules, Trade, TradingDay } from "./types";

/** Every limit in the pilot lives here as plain code. The AI never sees or sets any of it. */

export const DEFAULT_RULES: Rules = {
  version: 1, maxPositionPct: 10, targetPositionPct: 6, maxPositions: 15, cashReservePct: 5,
  maxHoldDays: 3, planHoldDays: 2, bannedSymbols: [], bannedSectors: [], paused: false, closeAll: false,
  minSources: 1, scoreBar: 0.65, notes: [],
  bannedSources: [], onlySymbols: [], onlySectors: [], sellSymbols: [], sellBanned: false, stopLossPct: null, maxBuysPerDay: null, minPrice: 5,
  reportTime: "19:30", reportNotes: [], changedAt: null,
};

/** The rules in force at a moment: the defaults plus each of Karthik's active changes, oldest first, so the newest wins. */
export function foldRules(changes: RuleChange[], now: number): Rules {
  const r: Rules = structuredClone(DEFAULT_RULES);
  for (const c of [...changes].sort((a, b) => a.at.localeCompare(b.at))) {
    if ((c.from && Date.parse(c.from) > now) || (c.until && Date.parse(c.until) <= now)) continue;
    Object.assign(r, c.set);
    for (const [k, v] of Object.entries(c.add) as [ListField, string[]][]) r[k] = [...new Set([...r[k], ...v])];
    for (const [k, v] of Object.entries(c.remove) as [ListField, string[]][]) r[k] = v.includes("*") ? [] : r[k].filter((x) => !v.includes(x));
    r.version += 1;
    r.changedAt = c.from && c.from > c.at ? c.from : c.at;
  }
  r.planHoldDays = Math.min(r.planHoldDays, r.maxHoldDays);
  return r;
}

/** Why a stock may not be held under Karthik's rules, or null. */
export function banReason(r: Rules, symbol: string, sector: string, source?: string): string | null {
  const name = sector.replace(/_/g, " ");
  if (r.sellSymbols.includes(symbol) || r.bannedSymbols.includes(symbol)) return "Karthik has ruled out this stock";
  if (r.bannedSectors.includes(sector)) return `Karthik has ruled out the ${name} sector`;
  if (r.onlySymbols.length && !r.onlySymbols.includes(symbol)) return "Karthik has limited the pilot to other stocks";
  if (r.onlySectors.length && !r.onlySectors.includes(sector)) return `Karthik has limited the pilot to other sectors, not ${name}`;
  if (source && r.bannedSources.some((b) => source.includes(b))) return `Karthik has ruled out ${source} as a source`;
  return null;
}

/** Holdings to sell because a new rule allows fewer stocks or needs more cash. The weakest go first. */
export function surplus(r: Rules, positions: Position[], equity: number, cash: number): Record<string, string> {
  const out: Record<string, string> = {};
  let count = positions.length, have = cash;
  for (const p of [...positions].sort((a, b) => a.price / a.avgEntry - b.price / b.avgEntry)) {
    if (count > r.maxPositions) out[p.symbol] = `Karthik's limit is now ${r.maxPositions} stocks at a time`;
    else if (r.cashReservePct > DEFAULT_RULES.cashReservePct && have < (equity * (r.cashReservePct - 0.5)) / 100) out[p.symbol] = `Karthik now wants at least ${r.cashReservePct}% kept in cash`;
    else continue;
    count -= 1; have += p.marketValue;
  }
  return out;
}

export const OPEN_WAIT_MIN = 10; // no buys in the first minutes: prices are erratic
export const CLOSE_WAIT_MIN = 15; // no buys this close to the end of the day
export const PLANNED_EXIT_AFTER_MIN = 60; // on the planned exit day, sell this long after the open
export const MAX_MOVE_SINCE_NEWS_PCT = 4;
export const MIN_DOLLAR_VOLUME = 20_000_000;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Calendar date in New York. After midnight in India it is still the previous US day. */
export function nyDate(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

/** Trading days held, counting the buying day as day 1. Weekends and holidays don't count. */
export function tradingDaysHeld(entryDate: string, today: string, calendar: TradingDay[]): number {
  return calendar.filter((d) => d.date >= entryDate && d.date <= today).length;
}

/** Stop distance from the stock's own recent daily range, kept between 3% and 7%. */
export function stopPct(avgDailyRangePct: number): number {
  if (!Number.isFinite(avgDailyRangePct) || avgDailyRangePct <= 0) return 5;
  return round2(Math.min(7, Math.max(3, avgDailyRangePct * 1.2)));
}

/** Most we may hold in one stock at the moment of buying; below the hard limit so a small rise can't break it. */
export const buyCapPct = (r: Rules) => r.maxPositionPct * 0.8;
/** Trim once a holding grows past this. */
export const trimAtPct = (r: Rules) => r.maxPositionPct * 0.95;

export type LossGate = { buys: boolean; half: boolean; why: string | null; haltDate: string | null };
/** Slows or stops buying after losses. Never waits for a person, because nobody is awake. */
export function lossGate(a: Account, startEquity: number, today: string, haltDate: string | null): LossGate {
  const day = a.lastEquity > 0 ? ((a.equity - a.lastEquity) / a.lastEquity) * 100 : 0;
  const total = ((a.equity - startEquity) / startEquity) * 100;
  if (total <= -6) {
    const halt = haltDate ?? today;
    if (halt === today) return { buys: false, half: true, why: `Portfolio is down ${round2(-total)}% overall, so no more buying today`, haltDate: halt };
    if (day <= -2) return { buys: false, half: true, why: `Portfolio is down ${round2(-day)}% today, so no more buying today`, haltDate: halt };
    return { buys: true, half: true, why: null, haltDate: halt };
  }
  if (day <= -2) return { buys: false, half: false, why: `Portfolio is down ${round2(-day)}% today, so no more buying today`, haltDate };
  return { buys: true, half: total <= -4, why: null, haltDate: total > -4 ? null : haltDate };
}

/** Is it a time of day when we buy? */
export function buyWindow(clock: Clock, today: TradingDay | undefined, endDate: string | null): string | null {
  if (!clock.isOpen || !today) return "The market is closed";
  const now = Date.parse(clock.now), open = Date.parse(today.open), close = Date.parse(today.close);
  if (now - open < OPEN_WAIT_MIN * 60000) return "Waiting for prices to settle after the open";
  if (close - now < CLOSE_WAIT_MIN * 60000) return "Too close to the end of the day";
  if (endDate && today.date > endDate) return "The pilot has ended";
  if (endDate && today.date === endDate && close - now < 120 * 60000) return "Last hours of the pilot: closing positions, not opening them";
  return null;
}

export type SizeInput = {
  rules: Rules; equity: number; cash: number; pendingBuys: number; price: number; stopPct: number; half: boolean; heldValue: number;
};
/** Whole shares to buy. Uses cash only, never borrowed buying power. Returns 0 when nothing fits. */
export function sizeShares(i: SizeInput): number {
  if (!(i.price > 0) || !(i.equity > 0)) return 0;
  const price = i.price * 1.003; // room for the price to move before the order fills
  let pct = Math.min(i.rules.targetPositionPct, buyCapPct(i.rules));
  pct = Math.min(pct, (pct * 5) / i.stopPct); // wider stop, smaller position
  if (i.half) pct /= 2;
  const byTarget = (i.equity * pct) / 100;
  const byCap = (i.equity * buyCapPct(i.rules)) / 100 - i.heldValue;
  const byCash = i.cash - i.pendingBuys - (i.equity * i.rules.cashReservePct) / 100;
  return Math.max(0, Math.floor(Math.min(byTarget, byCap, byCash) / price));
}

export type ExitCall = { qty: number; kind: "sell" | "trim"; reason: string } | null;
/** Should an open trade be sold now, and how much of it? */
export function exitCall(t: Trade, p: Position, rules: Rules, equity: number, clock: Clock, calendar: TradingDay[], endDate: string | null): ExitCall {
  const today = nyDate(clock.now);
  const day = calendar.find((d) => d.date === today);
  const held = t.entryDate ? tradingDaysHeld(t.entryDate, today, calendar) : 1;
  const all = (reason: string): ExitCall => ({ qty: p.qty, kind: "sell", reason });
  if (rules.closeAll) return all("Karthik asked for every position to be closed");
  if (rules.sellSymbols.includes(t.symbol)) return all("Karthik asked for this stock to be sold");
  const ban = rules.sellBanned ? banReason(rules, t.symbol, t.sector) : null;
  if (ban) return all(`${ban} and asked for holdings to be sold`);
  // With a one-day limit, the sale waits until shortly before the close of the buying day.
  const sameDay = rules.maxHoldDays === 1 && held === 1 && day && Date.parse(day.close) - Date.parse(clock.now) > 45 * 60000;
  if (held >= rules.maxHoldDays && !sameDay) return all(`Trading day ${held} of a ${rules.maxHoldDays}-day limit, so it must be sold`);
  if (endDate && day && (today > endDate || (today === endDate && Date.parse(day.close) - Date.parse(clock.now) <= 45 * 60000)))
    return all("The pilot is ending, so every position is closed");
  if (held >= rules.planHoldDays && !sameDay && day && Date.parse(clock.now) - Date.parse(day.open) >= PLANNED_EXIT_AFTER_MIN * 60000)
    return all(`Planned exit on trading day ${held}: the news should be in the price by now`);
  const weight = (p.marketValue / equity) * 100;
  if (weight > trimAtPct(rules)) {
    const keep = Math.floor((equity * Math.min(rules.targetPositionPct, buyCapPct(rules))) / 100 / p.price);
    const qty = p.qty - keep;
    if (qty > 0) return { qty, kind: qty >= p.qty ? "sell" : "trim", reason: `Holding had grown to ${round2(weight)}% of the portfolio, close to the ${rules.maxPositionPct}% limit` };
  }
  return null;
}

/** Trust starts at 0.6 and moves slowly: one result is weak evidence. */
export const TRUST_START = 0.6;
/** Where a publisher starts: company news wires and regulators a little higher, foreign-language sites lower. */
export function startingTrust(key: string): number {
  if (/^source:.*(sec\.gov|businesswire|globenewswire|prnewswire|newsfilecorp|accesswire|reuters|fda\.gov)/.test(key)) return 0.65;
  if (/^source:.*\.(?!com$|org$|net$|gov$|ca$|uk$|ai$|io$|co$|example$)[a-z]+$/.test(key)) return 0.5;
  return TRUST_START;
}
export function trustScore(n: number, wins: number, start = TRUST_START): number {
  return Math.round(((start * 12 + wins) / (12 + n)) * 1000) / 1000;
}
/** News strength adjusted by how far its source and kind of news have earned trust. */
export function finalScore(strength: number, trusts: number[]): number {
  const t = trusts.length ? trusts.reduce((a, b) => a + b, 0) / trusts.length : TRUST_START;
  return Math.min(1, Math.round(strength * (t / TRUST_START) * 1000) / 1000);
}
export const bracketPrices = (price: number, sp: number) => ({ stop: round2(price * (1 - sp / 100)), target: round2(price * (1 + (sp * 1.5) / 100)) });

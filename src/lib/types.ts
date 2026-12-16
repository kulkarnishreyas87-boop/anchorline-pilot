export type Mode = "TEST" | "GRADED";

/** The pilot's conditions. Karthik can change these by email; code enforces them. */
export type Rules = {
  version: number;
  maxPositionPct: number; // hard limit per stock, % of portfolio
  targetPositionPct: number; // what we normally buy
  maxPositions: number;
  cashReservePct: number;
  maxHoldDays: number; // trading days, the buying day counts as day 1
  planHoldDays: number; // normal exit day
  bannedSymbols: string[];
  bannedSectors: string[];
  bannedSources: string[];
  onlySymbols: string[]; // empty means any
  onlySectors: string[];
  sellSymbols: string[]; // sell these and don't buy them again until he lifts it
  sellBanned: boolean; // also sell holdings that a ban covers
  stopLossPct: number | null; // null: set from each stock's own movement
  maxBuysPerDay: number | null;
  minPrice: number;
  paused: boolean; // no new buys
  closeAll: boolean; // sell everything
  minSources: number; // separate articles needed behind a buy
  scoreBar: number; // strength x trust needed to buy
  notes: string[]; // written conditions the AI checks before each buy
  reportTime: string; // HH:MM, India time
  reportNotes: string[]; // what he wants different in the daily report
  changedAt: string | null; // when he last changed anything
};

export type ListField = "bannedSymbols" | "bannedSectors" | "bannedSources" | "onlySymbols" | "onlySectors" | "sellSymbols" | "notes" | "reportNotes";
/** One emailed change. The rules in force are the defaults plus every change active now, oldest first. */
export type RuleChange = {
  id: string; at: string; from: string | null; until: string | null; summary: string; quote: string;
  set: Partial<Rules>; add: Partial<Record<ListField, string[]>>; remove: Partial<Record<ListField, string[]>>;
};

export type InMail = {
  id: string; at: string; from: string; subject: string; text: string | null; messageId: string | null; auto: boolean; spoofed: boolean;
  status: "waiting" | "handled"; tries: number; outcome: string | null; reply: string | null; replied: boolean; trusted: boolean;
};
export type Report = { id: string; due: string; at: string; to: string; subject: string; text: string; status: "sending" | "sent" | "failed" | "saved"; error: string | null };

export type Account = { equity: number; lastEquity: number; cash: number };
export type Clock = { now: string; isOpen: boolean; nextOpen: string; nextClose: string };
export type TradingDay = { date: string; open: string; close: string };
export type Position = { symbol: string; qty: number; avgEntry: number; price: number; marketValue: number };
export type Order = {
  id: string; clientId: string; symbol: string; side: "buy" | "sell"; type: string; status: string;
  qty: number; filledQty: number; filledAvg: number | null; filledAt: string | null; submittedAt: string;
};
export type Quote = { price: number; tradeTime: string; bid: number; ask: number; prevClose: number };
export type Bar = { t: string; h: number; l: number; c: number; v: number };
export type Article = {
  id: string; source: string; headline: string; summary: string; content: string;
  url: string | null; symbols: string[]; publishedAt: string;
  companies?: Record<string, string>; // symbol to listed company name
};

export type Verdict = {
  articleId: string; symbol: string; eventType: string; direction: "positive" | "negative" | "mixed" | "neutral";
  strength: number; mainSubject: boolean; explainsPastMove: boolean; breaksNotes: boolean;
  sector: string; quote: string; reason: string;
};

export type NewsEvent = {
  id: string; article: Article; verdict: Verdict | null; status: "queued" | "candidate" | "rejected" | "used";
  why: string; seenAt: string;
};

export type TradeStatus = "planned" | "submitted" | "open" | "exiting" | "closed" | "failed";
export type Trade = {
  id: string; symbol: string; sector: string; status: TradeStatus; clientId: string;
  eventId: string; headline: string; url: string; source: string; publishedAt: string; eventType: string; quote: string;
  reason: string; score: number; trustKeys: string[];
  plannedQty: number; plannedPrice: number; stopPct: number; stop: number; target: number;
  createdAt: string; entryDate: string | null; entryAt: string | null; entryPrice: number | null; qty: number; soldQty: number; proceeds: number;
  exitReason: string | null; exitSeq: number; sellOrderIds: string[]; closedAt: string | null; exitPrice: number | null;
  pnl: number | null; pnlPct: number | null; spyEntry: number | null; spyExit: number | null; excessPct: number | null; learned: boolean;
};

export type Decision = { id: string; at: string; symbol: string; action: "buy" | "skip" | "sell" | "trim"; why: string; eventId?: string; tradeId?: string; headline?: string; url?: string | null };
export type Trust = { key: string; n: number; wins: number; score: number; history: { at: string; tradeId: string; symbol: string; excessPct: number; before: number; after: number }[] };
export type TickLog = { id: string; at: string; ms: number; open: boolean; bought: string[]; sold: string[]; newArticles: number; notes: string[]; error: string | null };
export type Snapshot = { id: string; at: string; equity: number; cash: number; positions: Position[] };
export type AiCall = { id: string; at: string; purpose: string; model: string; tokensIn: number; tokensOut: number; costUsd: number | null; ok: boolean; error: string | null };

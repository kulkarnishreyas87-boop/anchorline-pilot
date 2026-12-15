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
  paused: boolean; // no new buys
  closeAll: boolean; // sell everything
  minSources: number; // separate articles needed behind a buy
  scoreBar: number; // strength x trust needed to buy
  notes: string[]; // written conditions the AI checks before each buy
};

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
};

export type Verdict = {
  articleId: string; symbol: string; eventType: string; direction: "positive" | "negative" | "mixed" | "neutral";
  strength: number; mainSubject: boolean; explainsPastMove: boolean; breaksNotes: boolean;
  sector: string; quote: string; reason: string;
};

export type NewsEvent = {
  id: string; article: Article; verdict: Verdict | null; status: "candidate" | "rejected" | "used";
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

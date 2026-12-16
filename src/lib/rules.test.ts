import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RULES as R, buyWindow, exitCall, finalScore, lossGate, nyDate, sizeShares, stopPct, tradingDaysHeld, trustScore } from "./rules";
import type { Clock, Position, Trade, TradingDay } from "./types";

const cal: TradingDay[] = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"].map((d) => ({ date: d, open: `${d}T14:30:00Z`, close: `${d}T21:00:00Z` }));
const clock = (now: string, isOpen = true): Clock => ({ now, isOpen, nextOpen: "", nextClose: "" });
const pos = (qty: number, price: number): Position => ({ symbol: "AAA", qty, price, avgEntry: price, marketValue: qty * price });
const trade = (entryDate: string) => ({ entryDate }) as Trade;
const size = (o = {}) => sizeShares({ rules: R, equity: 100000, cash: 100000, pendingBuys: 0, price: 100, stopPct: 5, half: false, heldValue: 0, ...o });

test("New York date, not Indian date", () => {
  assert.equal(nyDate("2026-12-15T20:00:00Z"), "2026-12-15"); // 1:30 AM on the 16th in India
});
test("three trading days skip the weekend", () => {
  assert.equal(tradingDaysHeld("2026-12-18", "2026-12-18", cal), 1);
  assert.equal(tradingDaysHeld("2026-12-18", "2026-12-21", cal), 2);
  assert.equal(tradingDaysHeld("2026-12-18", "2026-12-22", cal), 3);
});
test("normal buy is about 6% and never above 8%", () => {
  assert.ok(size() * 100 <= 6000 && size() * 100 > 5800);
  assert.ok(size({ rules: { ...R, targetPositionPct: 50 } }) * 100 <= 8000);
});
test("a tighter limit from Karthik shrinks buys", () => {
  assert.ok(size({ rules: { ...R, maxPositionPct: 5 } }) * 100 <= 4000);
});
test("a wider stop means fewer shares", () => assert.ok(size({ stopPct: 7 }) < size({ stopPct: 5 })));
test("cash reserve and waiting orders are respected", () => {
  assert.equal(size({ cash: 5000 }), 0);
  assert.equal(size({ cash: 12000, pendingBuys: 7000 }), 0);
  assert.ok(size({ cash: 8000 }) * 100 <= 3000);
});
test("bad prices never produce a buy", () => {
  for (const price of [0, -1, NaN]) assert.equal(size({ price }), 0);
});
test("stop stays between 3% and 7%", () => {
  assert.equal(stopPct(0.5), 3); assert.equal(stopPct(20), 7); assert.equal(stopPct(NaN), 5);
});
test("forced exit on day 3, even at the open", () => {
  const e = exitCall(trade("2026-12-15"), pos(10, 100), R, 100000, clock("2026-12-17T14:31:00Z"), cal, null);
  assert.equal(e?.qty, 10); assert.match(e!.reason, /must be sold/);
});
test("planned exit on day 2 waits an hour", () => {
  assert.equal(exitCall(trade("2026-12-15"), pos(10, 100), R, 100000, clock("2026-12-16T15:00:00Z"), cal, null), null);
  assert.match(exitCall(trade("2026-12-15"), pos(10, 100), R, 100000, clock("2026-12-16T15:31:00Z"), cal, null)!.reason, /Planned exit/);
});
test("a holding that grows near 10% is trimmed, not sold out", () => {
  const e = exitCall(trade("2026-12-15"), pos(97, 100), R, 100000, clock("2026-12-15T16:00:00Z"), cal, null);
  assert.equal(e?.kind, "trim"); assert.ok(97 - e!.qty <= 70);
});
test("a new 5% limit trims existing holdings", () => {
  const e = exitCall(trade("2026-12-15"), pos(70, 100), { ...R, maxPositionPct: 5 }, 100000, clock("2026-12-15T16:00:00Z"), cal, null);
  assert.equal(e?.kind, "trim"); assert.ok((70 - e!.qty) * 100 <= 4000);
});
test("everything closes before the end date's close", () => {
  assert.match(exitCall(trade("2026-12-18"), pos(10, 100), R, 100000, clock("2026-12-18T20:20:00Z"), cal, "2026-12-18")!.reason, /ending/);
  assert.equal(exitCall(trade("2026-12-18"), pos(10, 100), R, 100000, clock("2026-12-18T20:20:00Z"), cal, null), null);
});
test("loss gates slow down, stop for a day, then resume at half size", () => {
  const g = (equity: number, last: number, halt: string | null = null, today = "2026-12-16") => lossGate({ equity, lastEquity: last, cash: 0 }, 100000, today, halt);
  assert.equal(g(97900, 100000).buys, false);
  assert.deepEqual([g(95900, 96000).buys, g(95900, 96000).half], [true, true]);
  assert.equal(g(93900, 94500).buys, false);
  const next = g(93900, 94000, "2026-12-16", "2026-12-17");
  assert.deepEqual([next.buys, next.half], [true, true]);
});
test("no buys just after the open, near the close or when shut", () => {
  assert.ok(buyWindow(clock("2026-12-16T14:35:00Z"), cal[2], null));
  assert.equal(buyWindow(clock("2026-12-16T14:41:00Z"), cal[2], null), null);
  assert.ok(buyWindow(clock("2026-12-16T20:50:00Z"), cal[2], null));
  assert.ok(buyWindow(clock("2026-12-16T16:00:00Z", false), cal[2], null));
});
test("trust moves slowly, and a source that keeps failing counts for less", () => {
  assert.equal(trustScore(0, 0), 0.6);
  assert.ok(trustScore(1, 0) > 0.54 && trustScore(1, 0) < 0.6);
  assert.ok(finalScore(0.7, [trustScore(4, 0)]) < R.scoreBar);
  assert.ok(finalScore(0.7, [trustScore(4, 4)]) > 0.7);
});

import { isListingPage } from "./news";
import test from "node:test";
import assert from "node:assert/strict";
import { FakeBroker, fakeJudge } from "./fake";
import { MemoryStore } from "./store";
import { runTick } from "./trader";
import { namesCompany } from "./news";
import { publisher } from "./alpaca";
import type { Article, Decision, NewsEvent, Rules, TickLog, Trade, Trust } from "./types";

const setup = () => ({ broker: new FakeBroker(), store: new MemoryStore(), judge: fakeJudge(), sleep: async () => {} });
type S = ReturnType<typeof setup>;
const trades = (s: S) => s.store.list<Trade>("trade");
const edit = async (s: S, change: Partial<Trade>) => { for (const t of await trades(s)) await s.store.put("trade", { ...t, ...change }); };
/** Pretend the position was bought this many trading days ago. */
const age = (s: S, days: number) => edit(s, { entryAt: new Date(Date.now() - days * 86400000).toISOString(), entryDate: s.broker.days[4 - days].date });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const setRules = (s: S, r: Partial<Rules>) => s.store.put("rules", { id: "r1", at: new Date().toISOString(), from: null, until: null, summary: "", quote: "", set: r, add: {}, remove: {} });
const waiting = (b: FakeBroker, sym: string) => b.all.filter((o) => o.symbol === sym && o.side === "sell" && ["new", "held"].includes(o.status));

test("good news leads to one explained, protected, correctly sized buy", async () => {
  const s = setup(); s.broker.addNews("AAA");
  const r = (await runTick(s)) as TickLog;
  assert.equal(r.error, null); assert.deepEqual(r.notes, []); assert.deepEqual(r.bought, ["AAA"]);
  const [t] = await trades(s);
  assert.equal(t.status, "open"); assert.match(t.url, /^https/); assert.match(t.reason, /record five-year/);
  assert.ok(t.qty > 0 && t.qty * 100 <= 8000);
  assert.equal(waiting(s.broker, "AAA").length, 2);
});

test("the same news never buys twice, across runs or at the same moment", async () => {
  const s = setup(); s.broker.addNews("AAA"); s.broker.addNews("AAA");
  const rs = await Promise.all([runTick(s), runTick(s), runTick(s)]);
  assert.equal(rs.filter((x) => x.skipped).length, 2);
  await runTick(s);
  assert.equal(s.broker.calls.buy, 1); assert.equal((await trades(s)).length, 1);
});

test("order sent but the reply was lost: found, not resent", async () => {
  const s = setup(); s.broker.addNews("AAA"); s.broker.loseReplyOnBuy = true;
  await runTick(s); s.broker.loseReplyOnBuy = false; await runTick(s);
  assert.equal(s.broker.calls.buy, 1); assert.equal((await trades(s))[0].status, "open");
});

test("order never arrived: dropped, not blindly resent", async () => {
  const s = setup(); s.broker.addNews("AAA"); s.broker.failBuy = true; await runTick(s);
  assert.equal((await trades(s))[0].status, "planned");
  await edit(s, { createdAt: ago(300000) });
  s.broker.failBuy = false; await runTick(s);
  assert.equal((await trades(s))[0].status, "failed"); assert.equal(s.broker.calls.buy, 1);
});

test("planned exit on day 2 cancels the stop first, then sells everything", async () => {
  const s = setup(); s.broker.addNews("AAA"); await runTick(s); await age(s, 1);
  s.broker.price.AAA = 103; await runTick(s);
  const [t] = await trades(s);
  assert.equal(t.status, "closed"); assert.match(t.exitReason!, /Planned exit/); assert.ok(t.pnl! > 0);
  assert.equal(s.broker.held.AAA.qty, 0); assert.equal(waiting(s.broker, "AAA").length, 0);
});

test("exits still work when the AI and the news are down", async () => {
  const s = setup(); s.broker.addNews("AAA"); await runTick(s); await age(s, 2);
  s.judge = fakeJudge({}, false); s.broker.news = async () => { throw new Error("news down"); };
  await runTick(s);
  const [t] = await trades(s);
  assert.equal(t.status, "closed"); assert.match(t.exitReason!, /must be sold/);
});

test("a stop-loss hit at the broker is recorded, and the source is trusted less", async () => {
  const s = setup(); s.broker.addNews("AAA"); await runTick(s);
  s.broker.price.AAA = 95; s.broker.fill(s.broker.all.find((o) => o.type === "stop")!, 95); await runTick(s);
  const [t] = await trades(s); assert.equal(t.status, "closed"); assert.match(t.exitReason!, /Stop-loss/);
  const tr = await s.store.get<Trust>("trust", "source:benzinga");
  assert.ok(tr!.score < 0.6); assert.equal(tr!.n, 1);
  await runTick(s); assert.equal((await s.store.get<Trust>("trust", "source:benzinga"))!.n, 1);
});

test("a missing stop-loss is put back", async () => {
  const s = setup(); s.broker.addNews("AAA"); await runTick(s);
  await edit(s, { entryAt: ago(120000) });
  for (const o of waiting(s.broker, "AAA")) o.status = "canceled";
  await runTick(s); assert.equal(waiting(s.broker, "AAA").length, 2);
});

test("a holding near 10% is trimmed and protected again", async () => {
  const s = setup(); s.broker.addNews("AAA"); await runTick(s);
  await edit(s, { target: 500, entryAt: ago(120000) });
  s.broker.price.AAA = 170; await runTick(s);
  assert.ok((s.broker.held.AAA.qty * 170) / (await s.broker.account()).equity < 0.08);
  assert.equal((await trades(s))[0].status, "open"); assert.equal(waiting(s.broker, "AAA").length, 2);
});

test("never more than fifteen stocks, and the cash reserve is kept", async () => {
  const s = setup(); for (let i = 0; i < 20; i++) s.broker.addNews(`S${i}`);
  for (let i = 0; i < 8; i++) await runTick(s);
  assert.equal((await s.broker.positions()).length, 15); assert.ok(s.broker.cash > 5000);
});

test("late, weak, invented or bad news is refused, with the reason kept", async () => {
  const cases: [string, (s: S) => void, RegExp][] = [
    ["late", (s) => { s.broker.before.AAA = 90; }, /too late/],
    ["weak", (s) => { s.judge = fakeJudge({ strength: 0.4 }); }, /below/],
    ["wrong stock", (s) => { s.judge = fakeJudge({ symbol: "ZZZ" }); }, /doesn't list/],
    ["made-up quote", (s) => { s.judge = fakeJudge({ quote: "profits will triple next year" }); }, /isn't in the article/],
    ["bad news", (s) => { s.judge = fakeJudge({ direction: "negative" }); }, /only buys on good news/],
    ["no link", (s) => { s.broker.articles[0].url = null; }, /No link/],
    ["old move", (s) => { s.broker.articles[0].headline = "Why AAA shares are surging today"; }, /already happened/],
  ];
  for (const [name, change, want] of cases) {
    const s = setup(); s.broker.addNews("AAA"); change(s); await runTick(s);
    assert.equal(s.broker.calls.buy, 0, name);
    assert.match((await s.store.list<NewsEvent>("event"))[0].why, want, name);
  }
});

test("a link to a list of headlines is never a reason to buy", () => {
  for (const u of ["https://x.com/theme/ai-semiconductors/", "https://x.com/tag/chips", "https://x.com/"]) assert.ok(isListingPage(u), u);
  for (const u of ["https://www.nasdaq.com/articles/jabil-boosts-fy27-outlook", "https://x.com/topics/chips/2026/jabil-raises-outlook", "https://x.com/sectors/jabil-raises-full-year-outlook", "https://x.com/?p=123"]) assert.ok(!isListingPage(u), u);
});

test("if the AI fails, articles wait and are read on the next run", async () => {
  const s = setup(); s.broker.addNews("AAA"); s.judge = fakeJudge({}, false); await runTick(s);
  assert.equal(s.broker.calls.buy, 0);
  s.judge = fakeJudge(); await runTick(s); assert.equal(s.broker.calls.buy, 1);
});

test("Karthik's pause, sector ban and close-all are obeyed", async () => {
  let s = setup(); s.broker.addNews("AAA"); await setRules(s, { paused: true }); await runTick(s);
  assert.equal(s.broker.calls.buy, 0);
  s = setup(); s.broker.addNews("AAA"); await setRules(s, { bannedSectors: ["technology"] }); await runTick(s);
  assert.equal(s.broker.calls.buy, 0); assert.match((await s.store.list<Decision>("decision"))[0].why, /ruled out/);
  s = setup(); s.broker.addNews("AAA"); await runTick(s); await setRules(s, { closeAll: true }); await runTick(s);
  assert.equal(s.broker.held.AAA.qty, 0);
});

test("news whose link doesn't open is not bought on", async () => {
  const s = setup(); s.broker.addNews("AAA"); await runTick({ ...s, linkOpens: async () => false });
  assert.equal(s.broker.calls.buy, 0); assert.match((await s.store.list<Decision>("decision"))[0].why, /link doesn't open/);
});

test("nothing is bought when the market is closed", async () => {
  const s = setup(); s.broker.addNews("AAA"); s.broker.isOpen = false; await runTick(s);
  assert.equal(s.broker.calls.buy, 0);
});

test("a symbol that belongs to a different company is refused", () => {
  const a = (headline: string) => ({ headline, summary: "", content: "" }) as Article;
  const no: [string, string, string][] = [["Canaccord Genuity Initiates Coverage of Remix", "CF", "CF Industries Holding, Inc."], ["Stifel keeps Buy on WELL Health Technologies", "WELL", "Welltower Inc."], ["Benz Mining Reports Wider Loss", "BZ", "KANZHUN LIMITED American Depositary Shares"], ["Citigroup Increases Target for Roche", "ROP", "Roper Technologies, Inc. Common Stock"], ["HydroGraph Clean Power Joins Group", "HG", "Hamilton Insurance Group, Ltd."], ["Americas Gold and Silver drill results", "USA", "Liberty All-Star Equity Fund"]];
  for (const [h, s, n] of no) assert.equal(namesCompany(a(h), s, n), false, s);
  const yes: [string, string, string][] = [["Sarepta upgraded", "SRPT", "Sarepta Therapeutics, Inc. Common Stock"], ["Nvidia unveils chip", "NVDA", "NVIDIA Corporation Common Stock"], ["Meta signs deal", "META", "Meta Platforms, Inc. Class A Common Stock"], ["Google wins", "GOOGL", "Alphabet Inc. Class A"], ["Coca-Cola raises guidance", "KO", "Coca-Cola Company"], ["Amazon expands", "AMZN", "Amazon.com, Inc."], ["CF Industries beats", "CF", "CF Industries Holding, Inc."]];
  for (const [h, s, n] of yes) assert.equal(namesCompany(a(h), s, n), true, s);
  assert.equal(publisher("https://www.businesswire.com/x", "fiscal.ai"), "businesswire.com");
});
test("overnight news is read before the open, then bought once trading starts", async () => {
  const s = setup(); s.broker.addNews("AAA"); s.broker.isOpen = false;
  const clock = s.broker.clock.bind(s.broker); s.broker.clock = async () => ({ ...(await clock()), nextOpen: new Date(Date.now() + 1800000).toISOString() });
  await runTick(s); assert.equal((await s.store.list<NewsEvent>("event"))[0].status, "candidate"); assert.equal(s.broker.calls.buy, 0);
  s.broker.isOpen = true; await runTick(s); assert.equal(s.broker.calls.buy, 1);
});

test("if the news feed stalls, articles it publishes late are still read", async () => {
  const s = setup(); const asked: number[] = [], news = s.broker.news.bind(s.broker);
  s.broker.news = (async (since: string) => { asked.push(Date.parse(since)); return news(); }) as typeof s.broker.news;
  s.broker.addNews("AAA", { publishedAt: ago(90 * 60000) });
  await runTick(s); await runTick(s);
  assert.ok(asked[1] <= Date.now() - 119 * 60000, "asks again from before the newest article");
});

test("on the last day, buying stops two hours before the close and everything is sold in the last 45 minutes", async () => {
  const s = setup(), today = s.broker.days[4], end = { ...s, endDate: today.date }, closesIn = (min: number) => { today.close = new Date(s.broker.t + min * 60000).toISOString(); };
  for (const x of ["AAA", "BBB", "CCC"]) s.broker.addNews(x);
  closesIn(180); await runTick(end);
  assert.equal(s.broker.calls.buy, 3);
  s.broker.addNews("DDD"); closesIn(100); const r = (await runTick(end)) as TickLog;
  assert.equal(s.broker.calls.buy, 3); assert.ok(r.notes.some((n) => /Last hours of the pilot/.test(n)));
  assert.ok((await trades(s)).every((t) => t.status === "open"));
  closesIn(40); await runTick(end);
  const all = await trades(s);
  assert.equal(all.length, 3); assert.ok(all.every((t) => t.status === "closed" && /pilot is ending/.test(t.exitReason!)));
  assert.ok(Object.values(s.broker.held).every((p) => p.qty === 0));
});

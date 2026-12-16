/**
 * Proves the real order path on the TEST paper account while the market is open: buy with stop and target,
 * then cancel those and sell, as a timed exit would. It uses a made-up article, so it refuses to run on GRADED.
 * Run: npx tsx --env-file=.env.local scripts/rehearse.ts [SYMBOL]
 */
import { AlpacaBroker } from "../src/lib/alpaca";
import { fakeJudge } from "../src/lib/fake";
import { MemoryStore } from "../src/lib/store";
import { runTick } from "../src/lib/trader";
import type { NewsEvent, Trade } from "../src/lib/types";

async function main() {
  const { ALPACA_TEST_KEY_ID: key, ALPACA_TEST_SECRET: secret, ALPACA_GRADED_KEY_ID: graded } = process.env;
  if (!key || !secret) throw new Error("Fill in ALPACA_TEST_KEY_ID and ALPACA_TEST_SECRET in .env.local first");
  if (key === graded) throw new Error("The TEST and GRADED keys are the same. Rehearsals must never touch the graded account");
  const symbol = (process.argv[2] ?? "KO").toUpperCase();
  const broker = new AlpacaBroker(key, secret);
  const clock = await broker.clock();
  console.log("connected. market open:", clock.isOpen, "account:", await broker.account());
  const real = await broker.news(new Date(Date.now() - 3 * 3600000).toISOString());
  console.log(`news: ${real.length} articles in the last 3 hours, ${real.filter((a) => a.url).length} with links, sources: ${[...new Set(real.map((a) => a.source))].join(", ")}`);
  if (!clock.isOpen) return console.log("The order test needs the market to be open.");
  if ((await broker.positions()).some((p) => p.symbol === symbol)) throw new Error(`${symbol} is already held, pick another symbol`);

  const name = (await broker.companies()).get(symbol);
  if (!name) throw new Error(`${symbol} is not a US-listed company`);
  broker.news = async () => [{ id: `rehearsal-${Date.now()}`, source: "rehearsal", headline: `${name} (${symbol}) wins a record five-year supply contract`, summary: "", content: "", url: "https://example.com/", symbols: [symbol], publishedAt: new Date(Date.now() - 5 * 60000).toISOString() }];
  const deps = { broker, store: new MemoryStore(), judge: fakeJudge() };
  const show = async (label: string, r: unknown) => {
    const [t] = await deps.store.list<Trade>("trade");
    console.log(`\n${label}`, JSON.stringify(r), t && { status: t.status, qty: t.qty, entry: t.entryPrice, exit: t.exitPrice, why: t.exitReason });
    for (const e of await deps.store.list<NewsEvent>("event")) console.log("news:", e.status, "-", e.why);
    console.log("waiting orders:", (await broker.orders({ status: "open", symbol })).map((o) => `${o.side} ${o.type} ${o.qty} ${o.status}`));
    return t;
  };
  await show("BUY", await runTick(deps));
  await new Promise((r) => setTimeout(r, 5000));
  const t = await show("CHECK", await runTick(deps));
  if (!t) return;
  await deps.store.put("trade", { ...t, entryDate: new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10) });
  await show("FORCED EXIT", await runTick(deps));
  console.log("still held:", (await broker.positions()).some((p) => p.symbol === symbol));
}
main().catch((e) => { console.error(e.message); process.exit(1); });

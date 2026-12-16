/** Runs full cycles on live news and prices with every order blocked. Run: npx tsx --env-file=.env.local scripts/dry-run.ts GRADED */
import { AlpacaBroker, AlpacaError } from "../src/lib/alpaca";
import { geminiJudge } from "../src/lib/judge";
import { linkOpens } from "../src/lib/news";
import { MemoryStore } from "../src/lib/store";
import { runTick } from "../src/lib/trader";
import type { AiCall, Decision, NewsEvent } from "../src/lib/types";
async function main() {
  const m = process.argv[2] === "TEST" ? "TEST" : "GRADED";
  const broker = new AlpacaBroker(process.env[`ALPACA_${m}_KEY_ID`]!.trim(), process.env[`ALPACA_${m}_SECRET`]!.trim());
  const blocked = async (o: unknown): Promise<never> => { console.log("WOULD ORDER", JSON.stringify(o)); throw new AlpacaError(422, "blocked: dry run"); };
  broker.buyBracket = blocked; broker.sell = blocked; broker.protect = blocked; broker.cancel = blocked as never;
  const store = new MemoryStore();
  for (let i = 0; i < Number(process.argv[3] ?? 3); i++) {
    const r = await runTick({ broker, store, judge: geminiJudge, linkOpens });
    console.log(`run ${i + 1}`, JSON.stringify(r));
  }
  const ev = await store.list<NewsEvent>("event", 5000), count: Record<string, number> = {};
  for (const e of ev) { const k = `${e.status}: ${e.status === "rejected" ? e.why.replace(/"[^"]*"|[A-Z]{2,5}(, )?|[\d.]+/g, "_").slice(0, 70) : ""}`; count[k] = (count[k] ?? 0) + 1; }
  console.log(Object.entries(count).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join("\n"));
  const ai = await store.list<AiCall>("ai"); console.log("AI calls", ai.length, "failed", ai.filter((a) => !a.ok).length, "cost $", ai.reduce((n, a) => n + (a.costUsd ?? 0), 0).toFixed(4));
  for (const e of ev.filter((x) => x.verdict && x.verdict.direction === "positive").sort((a, b) => b.verdict!.strength - a.verdict!.strength).slice(0, 22)) console.log(e.verdict!.strength, e.status, e.verdict!.symbol, e.article.source, "|", e.article.headline.slice(0, 95), "|", e.status === "candidate" ? "" : e.why.slice(0, 80));
  for (const d of await store.list<Decision>("decision", 60)) console.log("DECISION", d.symbol, d.action, d.why.slice(0, 130));
}
main();

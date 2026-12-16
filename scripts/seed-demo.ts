/** Fills a separate DEMO area with simulated trades so the pages can be checked. `clear` removes it. Never mixes with TEST or GRADED. */
import { Pool } from "pg";
import { FakeBroker, fakeJudge } from "../src/lib/fake";
import { PgStore } from "../src/lib/store";
import { runTick } from "../src/lib/trader";
async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query("DELETE FROM docs WHERE mode='DEMO'"); await pool.query("DELETE FROM locks WHERE name LIKE 'DEMO:%'");
  if (process.argv[2] !== "clear") {
    const b = new FakeBroker(), s = new PgStore("DEMO"), d = { broker: b, store: s, judge: fakeJudge(), sleep: async () => {} };
    for (const x of ["ALFA", "BRVO", "CHRL", "DLTA"]) b.addNews(x);
    await runTick(d); await runTick(d); b.price.ALFA = 95; b.price.BRVO = 104; b.price.CHRL = 102.4; b.price.DLTA = 99;
    b.fill(b.all.find((o) => o.symbol === "ALFA" && o.type === "stop")!, 95);
    b.addNews("ECHO"); d.judge = fakeJudge({ strength: 0.5 }); await runTick(d);
    await s.put("rules", { id: "demo", at: new Date().toISOString(), from: null, until: null, summary: "", quote: "", set: { maxPositionPct: 8 }, add: { bannedSectors: ["energy"] }, remove: {} });
    for (let i = 1; i < 40; i++) await pool.query("INSERT INTO docs(kind,mode,id,doc,created_at) VALUES('snapshot','DEMO',$1,$2,$3)", [`h${i}`, { id: `h${i}`, at: new Date(Date.now() - i * 3600000).toISOString(), equity: 100000 + Math.sin(i / 5) * 500 - i * 6, cash: 70000, positions: [] }, new Date(Date.now() - i * 3600000)]);
  }
  await pool.end(); process.exit(0);
}
main();

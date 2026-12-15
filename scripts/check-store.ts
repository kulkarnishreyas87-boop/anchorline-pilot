/** Checks the real database under a throwaway account name, then removes what it wrote. Run: npx tsx --env-file=.env.local scripts/check-store.ts */
import { Pool } from "pg";
import { FakeBroker, fakeJudge } from "../src/lib/fake";
import { PgStore } from "../src/lib/store";
import { runTick } from "../src/lib/trader";
import type { Trade } from "../src/lib/types";

async function main() {
  const mode = `CHECK-${Date.now()}`;
  const broker = new FakeBroker();
  broker.addNews("AAA");
  const deps = () => ({ broker, store: new PgStore(mode), judge: fakeJudge(), sleep: async () => {} });
  const both = await Promise.all([runTick(deps()), runTick(deps())]);
  await runTick(deps());
  const trades = await new PgStore(mode).list<Trade>("trade");
  console.log({ oneRunSkipped: both.filter((r) => r.skipped).length === 1, buyOrders: broker.calls.buy, trades: trades.length, status: trades[0]?.status, errors: both.map((r) => (r.skipped ? null : r.error ?? r.notes)) });
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const a = await pool.query("DELETE FROM docs WHERE mode = $1", [mode]);
  await pool.query("DELETE FROM locks WHERE name LIKE $1", [`${mode}:%`]);
  console.log("test rows removed:", a.rowCount);
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });

import { brokerFromEnv, mode } from "./alpaca";
import { geminiJudge } from "./judge";
import { mailFromEnv } from "./mail";
import { linkOpens } from "./news";
import { PgStore } from "./store";
import type { TickDeps } from "./trader";

/** Everything one run needs, from the live settings. Throws if the Alpaca keys are missing. */
export function liveDeps(): TickDeps {
  const broker = brokerFromEnv(), store = new PgStore(mode());
  return { broker, store, mail: mailFromEnv(mode(), store) ?? undefined, judge: geminiJudge, linkOpens, endDate: process.env.PILOT_END?.trim() || null };
}

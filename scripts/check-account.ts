/** Looks at a paper account without changing anything. Run: npx tsx --env-file=.env.local scripts/check-account.ts GRADED */
import { AlpacaBroker } from "../src/lib/alpaca";
import { dropReason } from "../src/lib/news";
async function main() {
  const m = process.argv[2] === "TEST" ? "TEST" : "GRADED";
  const key = process.env[`ALPACA_${m}_KEY_ID`], secret = process.env[`ALPACA_${m}_SECRET`];
  if (!key || !secret) throw new Error(`No ${m} keys`);
  const b = new AlpacaBroker(key.trim(), secret.trim());
  console.log(m, "account", await b.account(), "clock", await b.clock());
  console.log("positions", (await b.positions()).length, "orders ever", (await b.orders({ status: "all" })).length);
  console.log("calendar", (await b.calendar("2026-12-14", "2026-12-21")).map((d) => `${d.date} ${d.open.slice(11, 16)}-${d.close.slice(11, 16)}Z`).join(", "));
  const since = Date.now() - 24 * 3600000, news = await b.news(new Date(since).toISOString());
  const keep = news.filter((a) => !dropReason(a, Date.now(), since));
  console.log("news 24h", news.length, "kept", keep.length, "sources", [...new Set(news.map((a) => a.source))]);
  for (const a of keep.slice(0, 12)) console.log(" +", a.symbols.join(","), a.headline.slice(0, 110));
  console.log("quote", await b.quotes(["AAPL", "SPY"]));
  console.log("bars", (await b.dailyBars(["AAPL"])).AAPL?.length, "price 2h ago", await b.priceAt("AAPL", new Date(Date.now() - 7200000).toISOString()));
}
main().catch((e) => { console.error(e.message); process.exit(1); });

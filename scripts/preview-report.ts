/** Prints the next daily report as it stands now. Reads the records only: nothing is sent or saved. */
import { buildReport } from "../src/lib/report";
import { PgStore } from "../src/lib/store";
import type { Report } from "../src/lib/types";
(async () => {
  const s = new PgStore(process.argv[2] ?? "TEST"), meta = await s.get<{ startedAt: string; startEquity: number }>("meta", "portfolio");
  if (!meta) throw new Error("The pilot has not started");
  const last = (await s.list<Report>("report", 60)).filter((r) => r.status === "sent").sort((a, b) => b.at.localeCompare(a.at))[0];
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const r = await buildReport(s, date, last?.at ?? meta.startedAt, meta.startEquity, process.env.PILOT_INBOX);
  console.log(`Subject: ${r.subject}\n\n${r.text}`); process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });

import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { brokerFromEnv, mode } from "@/lib/alpaca";
import { geminiJudge } from "@/lib/judge";
import { mailFromEnv } from "@/lib/mail";
import { linkOpens } from "@/lib/news";
import { PgStore } from "@/lib/store";
import { runTick } from "@/lib/trader";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function allowed(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** The timer calls this. It answers at once and works in the background, because the timer gives up after 30 seconds. */
export async function POST(req: Request) {
  if (!allowed(req)) return Response.json({ ok: false, error: "Not allowed" }, { status: 401 });
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "DATABASE_URL is not set" }, { status: 503 });
  let broker;
  try { broker = brokerFromEnv(); } catch (e) { return Response.json({ ok: false, error: (e as Error).message }, { status: 503 }); }
  const store = new PgStore(mode());
  const deps = { broker, store, mail: mailFromEnv(mode(), store) ?? undefined, judge: geminiJudge, linkOpens, endDate: process.env.PILOT_END?.trim() || null };
  if (new URL(req.url).searchParams.get("wait") === "1") return Response.json(await runTick(deps));
  after(async () => { await runTick(deps).catch((e) => console.error("tick crashed:", e.message)); });
  return Response.json({ ok: true, started: true }, { status: 202 });
}

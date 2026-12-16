import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { liveDeps } from "@/lib/live";
import { runTick } from "@/lib/trader";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function allowed(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Starts a run with the secret. It answers at once and works in the background, because timers give up after 30 seconds. */
export async function POST(req: Request) {
  if (!allowed(req)) return Response.json({ ok: false, error: "Not allowed" }, { status: 401 });
  if (!process.env.DATABASE_URL) return Response.json({ ok: false, error: "DATABASE_URL is not set" }, { status: 503 });
  let deps;
  try { deps = liveDeps(); } catch (e) { return Response.json({ ok: false, error: (e as Error).message }, { status: 503 }); }
  if (new URL(req.url).searchParams.get("wait") === "1") return Response.json(await runTick(deps));
  after(async () => { await runTick(deps).catch((e) => console.error("tick crashed:", e.message)); });
  return Response.json({ ok: true, started: true }, { status: 202 });
}

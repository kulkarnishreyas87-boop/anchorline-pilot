import { after } from "next/server";
import { liveDeps } from "@/lib/live";
import { runTick } from "@/lib/trader";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The timer's address. It needs no secret because a caller can't choose anything: it takes no input, returns no data,
 * and starts at most one run every 4 minutes, which is what the timer does anyway.
 */
export async function POST() {
  let deps;
  try { deps = liveDeps(); } catch { return Response.json({ ok: false }, { status: 503 }); }
  const turn = await deps.store.lock("timer", 235).catch(() => undefined); // never released, so it expires by itself
  if (turn === undefined) return Response.json({ ok: false }, { status: 503 });
  if (!turn) return Response.json({ ok: true, started: false });
  after(async () => { await runTick(deps).catch((e) => console.error("tick crashed:", e.message)); });
  return Response.json({ ok: true, started: true }, { status: 202 });
}

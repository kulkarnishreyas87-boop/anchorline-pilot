import { createHmac, timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";

const NAMES = ["PILOT_MODE", "ALPACA_TEST_KEY_ID", "ALPACA_TEST_SECRET", "ALPACA_GRADED_KEY_ID", "ALPACA_GRADED_SECRET", "DATABASE_URL", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_PRICE_IN", "GEMINI_PRICE_OUT", "RESEND_API_KEY", "PILOT_EMAIL", "PILOT_INBOX", "KARTHIK_EMAIL", "TEST_KARTHIK_EMAIL"];

/** Says whether each setting matches the owner's copy, using fingerprints keyed with the timer secret. Never returns a value. */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  const given = Buffer.from(req.headers.get("authorization") ?? ""), want = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) return Response.json({ ok: false }, { status: 401 });
  const theirs = (await req.json()) as Record<string, string>;
  return Response.json(Object.fromEntries(NAMES.map((n) => {
    const v = process.env[n]?.trim().replace(/^["']|["']$/g, ""); // a pasted value may keep its quotes
    return [n, !v ? "missing" : createHmac("sha256", secret).update(`${n}:${v}`).digest("hex") === theirs[n] ? "ok" : "different"];
  })));
}

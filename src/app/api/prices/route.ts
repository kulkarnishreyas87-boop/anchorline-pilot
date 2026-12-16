import { mode } from "@/lib/alpaca";
import { prices } from "@/lib/market";
import { PgStore } from "@/lib/store";
import type { Trade } from "@/lib/types";
export const dynamic = "force-dynamic";
/** Price history for the stocks the pilot has traded, and the S&P 500 fund. The caller can't choose the stocks. */
export async function GET() {
  if (process.env.VIEW_MODE) return new Response(null, { status: 204 });
  try {
    const t = await new PgStore(mode()).list<Trade>("trade", 60);
    return Response.json(await prices([...new Set([...t.map((x) => x.symbol), "SPY"])].sort()), { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=60" } });
  } catch { return Response.json({ error: "Price history is unavailable right now" }, { status: 503 }); }
}

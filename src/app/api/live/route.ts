import { live } from "@/lib/market";
export const dynamic = "force-dynamic";
/** Current prices for the dashboards. Read-only. */
export async function GET() {
  if (process.env.VIEW_MODE) return new Response(null, { status: 204 }); // demo data has no live prices
  try { return Response.json(await live(), { headers: { "Cache-Control": "public, s-maxage=12, stale-while-revalidate=10" } }); }
  catch { return Response.json({ error: "Prices are unavailable right now" }, { status: 503 }); }
}

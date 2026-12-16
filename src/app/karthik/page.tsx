import { loadDesk } from "@/lib/desk";
import { Down } from "../down";
import { Trades } from "./trades";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trades for Karthik | Anchorline" };
export default async function Page() { const d = await loadDesk(); return d ? <Trades d={d} /> : <Down />; }

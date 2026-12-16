import { loadDesk } from "@/lib/desk";
import { Down } from "../down";
import { Share } from "./share";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your family's share | Anchorline" };
export default async function Page() { const d = await loadDesk(); return d ? <Share d={d} /> : <Down />; }

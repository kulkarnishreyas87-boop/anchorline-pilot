import { loadDesk } from "@/lib/desk";
import { Down } from "./down";
import { Overview } from "./overview";

export const dynamic = "force-dynamic";
export const metadata = { title: "Overview for Mr Anand | Anchorline" };
export default async function Page() { const d = await loadDesk(); return d ? <Overview d={d} /> : <Down />; }

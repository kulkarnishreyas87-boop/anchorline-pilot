// Compares the live site's settings with .env.local without showing any value. Run: node --env-file=.env.local scripts/check-live.mjs
import { createHmac } from "node:crypto";
const secret = process.env.CRON_SECRET.trim();
const body = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PILOT|ALPACA|DATABASE|GEMINI|RESEND|KARTHIK|TEST_KARTHIK)/.test(k)).map(([k, v]) => [k, createHmac("sha256", secret).update(`${k}:${v.trim()}`).digest("hex")]));
const r = await fetch("https://anchorline-pilot-sigma.vercel.app/api/check", { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
console.log(r.status, r.ok ? await r.json() : "");
process.exitCode = r.ok ? 0 : 1;

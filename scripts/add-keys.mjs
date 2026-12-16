// Asks for the missing settings, checks them, saves them to .env.local and copies the file for pasting into Vercel.
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";

const file = new URL("../.env.local", import.meta.url);
let text = readFileSync(file, "utf8");
const env = () => parseEnv(text);
const set = (k, v) => { const line = `${k}=${v}`, re = new RegExp(`^${k}=.*$`, "m"); text = re.test(text) ? text.replace(re, () => line) : `${text.trimEnd()}\n${line}\n`; };
const rl = createInterface({ input: process.stdin }), lines = rl[Symbol.asyncIterator]();
const ask = async (q) => { process.stdout.write(q); const r = await lines.next(); if (r.done) { console.log("\nStopped. Nothing more was saved."); process.exit(1); } return r.value.trim(); };
const account = async (id, secret) => { const r = await fetch("https://paper-api.alpaca.markets/v2/account", { headers: { "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret } }); return r.ok ? (await r.json()).id : null; };

const graded = await account(env().ALPACA_GRADED_KEY_ID?.trim() ?? "", env().ALPACA_GRADED_SECRET?.trim() ?? "");
let test = env().ALPACA_TEST_KEY_ID ? await account(env().ALPACA_TEST_KEY_ID.trim(), env().ALPACA_TEST_SECRET?.trim() ?? "") : null;
while (!test || test === graded) {
  const id = await ask("TEST account API key ID: "), secret = await ask("TEST account secret: ");
  test = await account(id, secret).catch(() => null);
  if (!test) console.log("Alpaca did not accept those. Check that they come from the paper account, then try again.\n");
  else if (test === graded) console.log("Those belong to the GRADED account. Switch to the other paper account in Alpaca, then try again.\n");
  else { set("ALPACA_TEST_KEY_ID", id); set("ALPACA_TEST_SECRET", secret); writeFileSync(file, text); console.log("TEST account connected and saved.\n"); }
}
if (!env().TEST_KARTHIK_EMAIL) {
  const mail = await ask("Your own email address, to play Karthik in rehearsals: ");
  if (/^\S+@\S+\.\S+$/.test(mail) && mail.toLowerCase() !== env().KARTHIK_EMAIL?.toLowerCase()) { set("TEST_KARTHIK_EMAIL", mail); writeFileSync(file, text); console.log("Saved.\n"); } else console.log("Skipped: that isn't a usable address.\n");
}
const copied = spawnSync("clip", { input: text.split(/\r?\n/).filter((l) => /^[A-Z_]+=./.test(l) && !l.startsWith("ENDPOINT")).join("\n") }).status === 0;
console.log(copied ? "All settings are on your clipboard. In Vercel, click the first Key box, press Ctrl+V, then Save." : "Saved, but copying to the clipboard failed. Open .env.local and copy it yourself.");
process.exit(0);

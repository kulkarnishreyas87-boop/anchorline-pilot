import type { Article, Verdict } from "./types";

/** Cheap checks before the AI reads anything. Returns why an article is dropped, or null to keep it. */
const AFTER_THE_FACT = /\b(why (is|are|did)\b.*\b(stock|shares)|shares? (is|are) (trading|moving|falling|rising|surging|soaring|jumping|climbing)|stocks? moving|stock(s)? (is|are) (trading|moving)|what'?s going on with|movers|top gainers|biggest (gainers|movers)|stocks to watch|here'?s how much|if you invested|unusual options|options (activity|trading)|short interest|price over earnings|technical analysis|insider (buys|sells)|stock hits 52|52-week|analyst(s)? (ratings|forecasts)|expert outlook|peer|market (clubhouse|update)|preview|earnings (scheduled|preview)|ahead of earnings|whale|crypto|bitcoin)\b/i;

/** Routine announcements and adverts that almost never move a large stock for days. */
const ROUTINE = /\b(maintains?|reaffirms?|reiterates?|price target|to (present|participate|attend|webcast)|conference|webcast|inducement grants?|insider|donat(es?|ion)|letter to shareholders|class action|shareholder alert|investors? (who|with) loss|law (firm|offices)|investigation on behalf|lead plaintiff)\b/i;

const SUFFIX = /\b(common|ordinary|class [a-z]|american depos\w*|depositary|shares?|stock|inc|incorporated|corp|corporation|co|company|companies|ltd|limited|plc|n\.?v|s\.?a|l\.?p|llc|holdings?|group|trust|the|new)\b/gi;
const GENERIC = new Set("american first united general national global western southern northern eastern international home five great advanced applied royal pacific atlantic central capital simply texas california canadian china liberty golden gold silver energy health digital data bank financial life world star best open block match target gap select".split(" "));
const tidy = (s: string) => s.toLowerCase().replace(/[\u2018\u2019']/g, "").replace(/&/g, " and ").replace(/\.com\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const ALSO: Record<string, string[]> = { GOOGL: ["google"], GOOG: ["google"], META: ["facebook", "instagram"], KO: ["coke"], RTX: ["raytheon"] };

/** Does the article really name this company? The feed often attaches a US symbol that belongs to a different business. */
export function namesCompany(a: Article, symbol: string, company: string): boolean {
  const text = ` ${tidy(`${a.headline} ${a.summary} ${a.content}`)} `;
  if (ALSO[symbol]?.some((n) => text.includes(` ${n} `))) return true;
  const w = tidy(company.replace(/ [-–] .*/, "").replace(SUFFIX, " ")).split(" ").filter(Boolean);
  if (!w.length) return false;
  if (w.length > 1 && text.includes(` ${w[0]} ${w[1]} `)) return true;
  return (w[0].length > 2 || w.length === 1) && !GENERIC.has(w[0]) && text.includes(` ${w[0]} `);
}

/** A topic, tag or front page: its contents change, so it can never show the reason for a trade. */
export function isListingPage(url: string): boolean {
  try { const p = new URL(url).pathname.toLowerCase().replace(/\/+$/, ""); return p === "" && !new URL(url).search || /\/(themes?|topics?|tags?|category|categories|sectors?)\/[^/-]+(-[^/-]+){0,2}$/.test(p); } catch { return true; }
}

export function dropReason(a: Article, nowMs: number, sinceMs: number): string | null {
  const t = Date.parse(a.publishedAt);
  if (!a.url || !/^https?:\/\//i.test(a.url)) return "No link to the news";
  if (isListingPage(a.url)) return "The link opens a list of headlines, not the article itself";
  if (!Number.isFinite(t) || t > nowMs + 60000) return "Publication time is missing or in the future";
  if (t < sinceMs) return "Too old";
  if (a.symbols.length === 0) return "Not about a listed stock";
  if (a.symbols.length > 3) return "Covers too many stocks to act on one";
  if (AFTER_THE_FACT.test(a.headline)) return "Commentary or a move that already happened, not a new event";
  if (ROUTINE.test(a.headline)) return "Routine announcement or advert";
  return null;
}

const plain = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

/** Checks the AI's answer against the article itself. Returns why it fails, or null. */
export function verdictProblem(a: Article, v: Verdict): string | null {
  if (!a.symbols.includes(v.symbol)) return `The AI named ${v.symbol || "no stock"}, which the article doesn't list`;
  const q = plain(v.quote).replace(/^["']|["'.]$/g, "");
  if (q.length < 12 || !plain(`${a.headline} ${a.summary} ${a.content}`).includes(q)) return "The AI's supporting quote isn't in the article";
  if (!v.mainSubject) return "The stock isn't the main subject";
  if (v.explainsPastMove) return "The article explains a move that already happened";
  if (v.direction !== "positive") return `The news is ${v.direction}, and the pilot only buys on good news`;
  if (v.breaksNotes) return "Goes against one of Karthik's written conditions";
  return null;
}

/** Does the news link open? Sites that only turn away automated visitors count as open; missing pages and dead sites don't. */
export async function linkOpens(url: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Mozilla/5.0 (compatible; news link check)", Accept: "text/html" } });
      await res.body?.cancel();
      return res.ok || [401, 403, 405, 406, 429, 503].includes(res.status);
    } catch { /* try once more */ }
  }
  return false;
}

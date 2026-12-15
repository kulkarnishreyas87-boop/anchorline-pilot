import type { Article, Verdict } from "./types";

/** Cheap checks before the AI reads anything. Returns why an article is dropped, or null to keep it. */
const AFTER_THE_FACT = /\b(why (is|are|did)\b.*\b(stock|shares)|shares? (is|are) (trading|moving|falling|rising|surging|soaring|jumping|climbing)|stocks? moving|stock(s)? (is|are) (trading|moving)|what'?s going on with|movers|top gainers|biggest (gainers|movers)|stocks to watch|here'?s how much|if you invested|unusual options|options (activity|trading)|short interest|price over earnings|technical analysis|insider (buys|sells)|stock hits 52|52-week|analyst(s)? (ratings|forecasts)|expert outlook|peer|market (clubhouse|update)|preview|earnings (scheduled|preview)|ahead of earnings|whale|crypto|bitcoin)\b/i;

export function dropReason(a: Article, nowMs: number, sinceMs: number): string | null {
  const t = Date.parse(a.publishedAt);
  if (!a.url || !/^https?:\/\//i.test(a.url)) return "No link to the news";
  if (!Number.isFinite(t) || t > nowMs + 60000) return "Publication time is missing or in the future";
  if (t < sinceMs) return "Too old";
  if (a.symbols.length === 0) return "Not about a listed stock";
  if (a.symbols.length > 3) return "Covers too many stocks to act on one";
  if (AFTER_THE_FACT.test(a.headline)) return "Commentary or a move that already happened, not a new event";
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

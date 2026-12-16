# Anchorline Capital: news-driven paper-trading pilot

An unattended system for a family office. It reads US company news, places **paper** trades on Alpaca within fixed limits, follows condition changes that Karthik emails, reports every evening before the US market opens, and shows three dashboard views.

**Dashboard:** https://anchorline-pilot-sigma.vercel.app
([Mr Anand](https://anchorline-pilot-sigma.vercel.app/), [Karthik](https://anchorline-pilot-sigma.vercel.app/karthik), [family contact](https://anchorline-pilot-sigma.vercel.app/family))

**Main idea: the AI reads, code decides.** Gemini turns articles and emails into structured facts. It never sets a trade size, breaks a limit or places an order.

## How it works

```mermaid
flowchart TD
  T[Timer, every 5 minutes] --> K[POST /api/timer]
  K --> I[1. Read Karthik's emails and update the rules]
  I --> S[2. Match records to Alpaca: orders, fills, holdings]
  S --> X[3. Sell first: time limit, new rules, oversized holdings, missing stop-loss]
  X --> N[4. Read new articles: right company, not old, not routine]
  N --> G[5. Gemini scores each article]
  G --> C[6. Code checks trust, price, limits, cash and link]
  C --> B[7. Save the reason, then buy with a stop-loss and target]
  B --> R[8. Send the daily report when due]
  S -. closed trades .-> L[Update trust in the source and kind of news]
  L -.-> C
  K <--> D[(Neon Postgres)]
  D --> W[Next.js dashboard]
```

## Limits enforced by code

| Rule | How |
|---|---|
| No stock above 10% | Buys about 6%, up to 15 stocks, never above 8%. Trimmed at 9.5% |
| Sold within three trading days | Planned sale on day 2, forced on day 3, counted on the New York calendar |
| Never out of cash | 5% reserve, sized from cash only, waiting orders counted, no borrowing |
| A reason for every trade | Saved before the order is sent, with the article, link and quote |
| Losses | Stop-loss held at Alpaca. Down 2% in a day: no more buys that day. Down 4% overall: half size. Down 6%: buying stops for the day |

A buy also needs: an article that names the company, a supporting quote found in that article, a working link, a price not already up more than 4%, enough trading volume, and a score above the bar.

## Sources and learning

News arrives through Alpaca's feed. Trust is kept for each **publisher** and each **kind of news**. Every completed trade is compared with the S&P 500 over the same time. Trust moves slowly, because one result is weak evidence, and lower trust means stronger news is needed before buying.

## Email

- Only Karthik's address can change the conditions. Forged senders, other people and quoted text are not followed.
- A change is checked, saved, confirmed in plain words and applied before the next trade. The newest change wins, and all are kept.
- An email the AI can't read yet, or a reply that fails to send, is tried again on the next run.

## When something fails

| Failure | What happens |
|---|---|
| AI or news down | No new buys. Sales, stop-losses and reports continue |
| Order reply lost | The order is looked up by its own ID before anything else is done |
| Two runs at once | A lock lets only one work |
| Someone else calls the timer address | It takes no input, returns no data and starts at most one run every 4 minutes |
| Timer stops | Stop-losses stay at Alpaca, and the dashboard shows when the system last checked in |

## Known limits

- A price can jump past a stop-loss overnight. Small positions limit the damage.
- Free market data covers one exchange live, so prices can differ slightly from the full market.
- Families are shown equal shares of one portfolio.

## Run it

```
npm install
cp .env.example .env.local   # fill in
npm test                     # no keys needed, uses a simulated broker
npm run dev
```

`scripts/rehearse.ts` places and closes one order on the TEST paper account. `scripts/dry-run.ts` runs on live news with every order blocked. The Alpaca address is fixed to paper trading, and there is no setting for a live account.

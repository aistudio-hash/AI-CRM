# BA research: at most ₹5 per report (design, 8 Dec 2026)

## Why
The owner wants no BA research report to cost more than ₹5, as a hard ceiling rather than an average. The live test of 8 Dec
(runs 5576–5578) cost ₹5.1–6.6 per report. Competitors backed by cited web pages matter more than polished report prose.

## Where the money goes today (per report, ₹85 = US$1)
| Part | Cost |
|---|---|
| Web searches, 3–4 at US$0.01 (₹0.85) each; up to 5 allowed (own 2 + competitors 3) | ₹2.5–3.4 (max ₹4.25) |
| Sonnet 5.5 writing the report (US$2 / US$10 per million tokens) | ₹2.1–2.7 |
| Haiku 5.5 reading the search results (US$0.10 / US$0.50) | ₹0.4–0.8 |

## Approaches considered
1. **Haiku writes every report.** Writing drops to about ₹0.15. Simple, but by itself it does not stop 5 searches plus large search results from going over.
2. **Fewer searches** (2 in total). Every search saved is ₹0.85, but fewer competitors are backed by cited pages (4 of 9 were in the test).
3. **Budget guard (chosen by the owner).** A hard cap on searches so the spend before writing stays well under ₹5, then the writer is
   chosen by what is left: Sonnet only if it still fits under ₹5, otherwise Haiku (the owner: "use Haiku if it cuts the cost").

## Design
- **Searches: at most 4 per report.**
  - The client: 1 search instead of 2. The CRM usually knows the client's website, and the website is read directly.
  - The competitors: up to 3, with the 3rd only when the first 2 found fewer than 2 businesses (as today).
  - This keeps the competitor searches, which back competitors with cited pages, and costs at most ₹3.4.
- **Guard in "Build the brief"** (a generated Code node, engine function in `n8n/ba-research/engine.mjs`):
  - It adds up the spend so far from the search step's usage (Haiku tokens + searches).
  - It picks the writer: Sonnet when spend + Sonnet's worst case (its input, and `max_tokens` lowered to 3,000) is at most ₹5, else Haiku.
  - With today's numbers that is Haiku in nearly every run.
  - "Claude: write the report" reads the model and `max_tokens` from the brief instead of a fixed `claude-sonnet-5-5` / 12,000.
- **Cost on record:** the report carries `cost: { inr, searches, writer }` so the real cost per report can be checked on later runs.
  - This is my call, for monitoring.
- **Prices** live in one constant in the engine (US$ per million tokens, per search, ₹ per US$), so a price change is one edit.

## Worst case after the change
4 searches ₹3.4 + Haiku reading up to about 150,000 tokens ₹1.3 + Haiku writing about ₹0.2 = about ₹4.9.

## Non-goals
- No Google Places, Gemini or new provider.
- No change to how competitors are screened.

## Anti-goals
- Never a report cut short or missing facts to save money; the checks in "Check the report" stay as they are.

## Left to the builder
- The exact Sonnet worst-case estimate (input tokens from the brief length).
- Tests: guard picks Haiku when over budget and Sonnet when well under, and the own search uses 1.
- Re-push the changed nodes and rerun the 3 test businesses once to measure.

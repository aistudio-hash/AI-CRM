# Reusing the Customer Qualification research engine in the Business Associate dashboard (4 Dec 2026)

Source read (not modified): `apurvasawantamuwa-hue/Customer_qualification`, commit `4fb570a` (1 Dec 2026), local clone `C:\Users\Admin\Desktop\amuwa-webapp`. Its 100 research tests pass.
n8n workflow `Zc1NX00hZe3q8Dew`: **not inspected yet** (the browser session expired after sign-in; it was only ever to be read, never activated, published or run). Everything below comes from the repository.

## 1. What Customer Qualification already has
- `research/engine.mjs` (2,185 lines, no imports, pure functions) with tests and saved search fixtures: rating and review-count parsing (commas, K, lakh, Zomato dining/delivery labels), same-name / branch / platform separation, niche classification, competitor gates, report validation, evidence freshness, website audit, Instagram block, "start here" choice, reuse guard.
- Its data came from a paid web-search model and a paid report-writing model (switched off 1 Dec). The engine itself makes no call. A no-AI writer (`localWriter`) is already in it.
- Nearby places from Geoapify (a free key, 7-day cache). A push of every lead step to the dashboard team's own Supabase Edge Function.

## 2. What the CRM worker already had
Playwright / Chromium page checks (website, booking, WhatsApp, chat, e-commerce, contact form, mobile), Instagram from the site's own link, Google reading (now off by default, see the handover), nearby competitors from open map data, recommendations from the live `crm_services` catalogue, retry of failed checks, the egress proxy.

## 3. Duplicated work
Rating / review parsing, "who is a competitor", report sanity checks, freshness, product ordering, reuse of a report. The CRM had **no** niche check: any `shop=clothes` listing was a competitor, so a shoe shop could be shown to a saree shop.

## 4. What is reused now (done, tested)
| Reused from Customer Qualification | Where in the CRM |
|---|---|
| `engine.mjs` itself, copied unchanged, pinned by commit and sha256 (`research-worker/vendor/`) | `src/cq.mjs` is the only bridge; a test fails if the copy drifts |
| `classifyNiche`, `selectCompetitors` (the gates: same trade, place, chain = reference, same products, same customer) | competitor step: listings are judged, rejected ones keep a reason and a source, chains are shown as reference |
| `extractNumbers`, `parseCount` | `parseReviews` |
| Tie-break AIQR, AI Website, AI CRM, Appointo, WhatsApp, Meta Ads, social, AI Calling | `server/ba/researchRecommend.ts` (same priority, this order) |
| "General suggestions" idea (AIQR, AI CRM) | `suggestions`, labelled as not based on a finding, kept apart from recommendations |
| Saved fixtures (`kayani`, `chitale`) | replayed in `test/cq.test.mjs`; the same answers as the original engine are asserted when the clone is present |

New on the CRM side (Customer Qualification has no equivalent): `src/reuse.mjs`. A saved report is reused only for the **same client record id**, never because a name or phone looks alike; the saved name and city must still match; each section has its own freshness (website 14 days, Instagram 7, reviews 14, competitors 30); only stale or failed sections are redone; a changed website drops the old site's findings instead of carrying them over; `RESEARCH_REUSE=0` turns it off.
Competitor accuracy step added on top: when map tags do not show what a listing sells, its own website words are read (inside the existing 4-site budget) and it is judged again.

## 5. Paid or unwanted dependencies
Removed or never imported: web-search model, writer model, Gemini, Perplexity, Google Places, Apify, any hosted browser, any required local model. The bridge has no network call (a test checks its source). Not taken: Geoapify (free, but a key that belongs to Customer Qualification, and still an open "rotate the key" item there). Dead code in the copied file (`searchPrompt`, `parseSearchResponse`, the n8n node builders) is never called.

## 6. How a Customer Qualification report reaches the CRM today
It does not. Customer Qualification pushes to **another** project (`rykfbtdomrypzmxinzgf`, the dashboard team's `lead-update` function) keyed by `?lead=<UUID>`; the CRM repository contains no receiver. So reuse of a Customer Qualification report would need a receiver on the CRM side plus the identity fields below. It is deliberately **not built**: it needs the owner's decision on who may send, and staging must stay apart from live Customer Qualification data. Until then the only reusable reports are the CRM's own (`ba_research_reports`, same client id).
If it is built: store the full report, the lead UUID, name, city, website, Instagram, phone and the per-source timestamps; run it through `planReuse` as another saved report; never match on phone or name alone.

## 7. Recommended approach (chosen)
A pinned, unmodified copy of the engine plus a thin adapter in the worker. Rejected: rewriting the rules (duplicates tested logic), moving the CRM into n8n (paid, public webhooks, CRM must stay the source of truth), an npm package or submodule (a second repository to run for one file). The CRM's database stays the source of truth.

## 8. Limits that remain
- Niche rules exist for **fashion only** (the engine has no word list for other trades). Other trades keep the map's own category, and the report says so.
- Open map data is thin: a live Pune run for a "Saree shop" found 5 listings, 3 without a website and without tags that say what they sell, 2 chains. The honest result was **no competitor**, with the reasons shown. More coverage needs a source this project may use (not Google Maps content; see the handover).
- Reviews and ratings come only from what the client's own site states, unless the owner turns on the logged-out Google reader (terms risk, off by default). Review counts and text from Google are not available for free.
- The n8n workflow was not read; nothing in it is assumed.
- Not ported yet: `validateReport` and `judgeFinding` (they need CQ's evidence structure, which the CRM does not produce), the website audit engine (`runAudit`), `resolveConflicts` (needs multi-platform listings).

## 9. The n8n workflow, read on 4 Dec 2026 (read-only; nothing run, saved, published or changed)
Workflow `Zc1NX00hZe3q8Dew` "Amuwa journey: research a business" on koku.app.n8n.cloud: **inactive**, 53 steps, 1,154 runs recorded (most from its 15-minute
"find stuck jobs" schedule; last runs 1 Dec 2026).
- **Every code step says "GENERATED from research/engine.mjs".** The workflow is the same engine the worker already vendors (pinned, hash-checked), wired
  together with HTTP steps. Nothing in it is missing from `vendor/cq-engine.mjs`.
- **Paid steps:** "Claude: search the web" (business discovery, Instagram handle, ratings and review counts, all found through Claude web search) and
  "Claude: write the report", plus a Perplexity search step (paid). Google Places is switched off. Without these the workflow has no discovery source, so it cannot run free.
- **Free steps:** the website audit (robots, pages, extra pages), Geoapify nearby search (needs its own API key), the request/duplicate guards, and the checks
  and parsers (`validateReport`, `identityOf`, `localWriter`, `selectCompetitors`).
- **Execution allowance:** the REST API shows no monthly execution quota (only the n8n billing page does), so it was not verified. It does not matter
  for the choice below.

**Decision:** no copy of the workflow and no n8n executions. The worker keeps calling the engine's functions directly (Chromium instead of Claude
search, OpenStreetMap instead of Geoapify, the CRM's own rule-based writer). Added on 4 Dec: the engine's name matcher (`brandMatch`, `matchEntity`) now
judges whether the website is this business (`identityCheck` in `src/cq.mjs`). When it is not confirmed, the pages stay on screen but **no recommendation
is built on them**, and the website becomes the first thing to confirm with the client.

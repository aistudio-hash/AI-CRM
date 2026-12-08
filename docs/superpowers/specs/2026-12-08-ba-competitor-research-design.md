# BA research: accurate competitors and a feature comparison (plan, 8 Dec 2026)

Status: **plan only, waiting for the owner's approval.** Nothing is built, nothing is changed in n8n, no research credit is spent.

Goal: the competitors on the research page are in the client's own trade and near the client, and for each one we check website, online
booking, WhatsApp, chat, online shop, Instagram and Google listing, so the page can show "they have it, this client doesn't".

## What happens today (read from the code, 8 Dec 2026)

| Step | Where | What it does | Problem |
|---|---|---|---|
| Nearby businesses | n8n `Plan nearby businesses` + `Geoapify: nearby businesses` | OpenStreetMap places of the same kind (salon: `service.beauty`) within 2.5 km, chains removed, up to 8 | Fine as a source. Usually no website listed. |
| Rival web search | n8n `Make the search questions` (rival prompt, 2 Claude web searches) | Looks up the nearby names, then the 2 best-rated local ones + "Instagram" | Already asks for website/Instagram, but nothing is stored per feature. |
| Screening | n8n `Collect the search results` → `selectCompetitors` | Trade, area, chain and niche checks in `scoreRival` | **Only for fashion.** For every other type (`taxonomyFor` is null) it takes the first 3 names unchecked: `out.direct = list.slice(0, 3)`. The White Door (salon) was never screened. |
| Competitor website audit | n8n `Plan audit …` / `Fetch audit …` / `Audit the sites` | Fetches up to **2** rival homepages (+2 pages, robots.txt respected), runs SEO/content checks, writes `report.audit` | Checks are SEO ones (`meta.*`, `crawl.*`, `content.booking`, `mobile.*`). No WhatsApp, chat, shop, Instagram or Google link. |
| CRM mapping | `server/ba/n8nResearch.ts` `mapN8nReport` | Turns competitors into cards | **Ignores `report.audit` entirely.** Every competitor signal is "Requires confirmation" (only `website` is set when a URL exists). Nearby OSM names are added as competitors too. |
| Highlight | `src/lib/baResearch.ts` `competitorInsights`, card in `ResearchWorkspacePage.tsx` | "N of M competitors show X" | Can only fire when the client's own state is `NOT_DETECTED`; chat is never checked for the client, Instagram and Google listing are never `NOT_DETECTED`. The card uses a looser rule ("client is not VERIFIED_PRESENT"), so it can say "client lacks it" when the client was simply not checked. |

So for The White Door: 7 OSM names arrived, none screened, none audited, and the CRM threw away the audit anyway. Nothing could be compared.

## 1. How competitors are found and filtered

Sources stay the same (no new paid API): OpenStreetMap nearby list + the existing rival web search.

1. **Candidates** = rival web search lines (`[RIVAL]`, each with a cited page) + the OSM nearby list (distance known).
2. **Gates for every business type** (move the taxonomy-free part of `scoreRival` in front of the fashion-only part):
   - a source page names it (cited search line, or OSM entry);
   - trade matches the client: `broadOfText(...) === job.businessType`, or for OSM entries the Geoapify category the search asked for;
   - area: OSM distance ≤ 2.5 km counts as "same area"; search lines use the existing `locationTier` (area / nearby / city), `none` is rejected;
   - national chains (`NEARBY_CHAINS`, `isNationalRival`) go to "reference", never competitor;
   - not the client itself (existing own-name check).
   Fashion keeps its niche score on top, unchanged.
3. **Ranking**: found in both OSM and a cited search line first, then same area before same city, then rated before unrated. Keep the top **3** as
   competitors (`maxDirect: 3`).
4. OSM names that were not confirmed by any cited page are **not** shown as competitors. They go to the "Not shown as competitors" list as
   "Nearby on the map, not checked".

## 2. Which features are checked per competitor, and how

All checks are rule-based on pages n8n already fetches or search pages Claude already cites. No AI judgement decides a feature.

| Feature | How it is checked | "Present" needs |
|---|---|---|
| Website | Own domain (not a listing/social host) from OSM `website`, the search line, or the listing | Homepage fetched and readable |
| Online booking | Homepage + up to 2 more pages: booking links/scripts (Fresha, Booksy, Setmore, Calendly, SimplyBook, Zomato/Dineout table booking…) or "book an appointment/now" buttons; **or** a cited listing page showing online booking | Link, script or button seen, with the page URL |
| WhatsApp | `wa.me`, `api.whatsapp.com`, `whatsapp://` links (same rule as the client) | Link seen |
| Chat | Chat widget scripts: tawk.to, Crisp, Intercom, Tidio, Freshchat, WATI, Gupshup… (from `research-worker/src/probe.mjs` SIGNALS) | Script seen |
| Online shop | Cart/checkout links, "add to cart/buy now", Razorpay/PayU/Paytm/Stripe scripts | Seen |
| Instagram | `instagram.com/<handle>` link on its homepage, or a cited search line naming the handle; followers only when a cited page shows them | Link or cited line |
| Google listing | Google Maps link on its homepage, or a cited search result on a Google host; rating/reviews only when cited | Link or cited result |
| Mobile friendly | Existing `mobile.viewport` audit check | Viewport tag seen |

A competitor with no website gets "No website found" for website and "Not checked (no website)" for on-site features, and still shows
Instagram and Google listing from the search. Expect this to be the common case for local salons: Instagram and Google will carry much of
the comparison.

**The client side** uses the same rules: add chat (and the shop/payment scripts) to `Website facts`, so the client's chat finding is
`NOT_DETECTED` or `VERIFIED_PRESENT` instead of always "to confirm".

### When does the page say "the client lacks it"

One shared rule, used by both the insight lines and the competitor card:

| Feature | "Client lacks it" only when | Otherwise |
|---|---|---|
| Website | client website finding is `NO_VERIFIED_RESULT` | — |
| Booking, WhatsApp, chat, online shop | client website was read and the feature is `NOT_DETECTED`, **or** the client has no website | to confirm |
| Instagram, Google listing | never (we can only fail to find them) | shown as **"Ask the client"**: "3 of 3 competitors are on Instagram; no account was found for this client" |
| Mobile friendly | `NOT_DETECTED` | to confirm |

Card chips: orange "They have it, not found for this client" (rule above), grey "Ask the client" (Instagram/Google, or client unchecked),
"Both have". Nothing claims a gap the research did not see.

## 3. Changes in n8n (the copy `MZFBkFUUx36PTbSy`, through the import file)

| Node | Change |
|---|---|
| `Collect the search results` | Generic gates from section 1 for all types; OSM entries become candidates with distance; top 3; unconfirmed OSM names into `rejected` with code `map_only`. |
| `Make the search questions` (rival prompt) | Ask for each named rival, one cited line per platform: own website, Instagram handle, Google listing, booking platform. Keep 2 searches. |
| `Plan audit robots` / `pages` / `extra pages`, `Audit the sites` | `maxAccepted` 2 → 3. Add checks `channel.whatsapp`, `channel.chat`, `channel.shop`, `channel.booking`, `link.instagram`, `link.google` on the HTML already fetched (no new requests). |
| `Website facts` | Add `chat` and the shop/payment scripts to the client features. |
| `Check the report` | Allow the new check ids in `validateAudit`; make sure each `report.competitors[]` item carries the `id` the audit subjects use. |

Rules: I edit `docs/n8n/amuwa-crm-ba-business-research.workflow.json` only. Updating the live workflow, publishing it, and the one paid test
run each wait for the owner's yes.

## 4. Changes in the CRM

- `shared/contracts.ts` `ResearchCompetitor`: `signals` gains `ecommerce`, `instagram`, `google_listing`; optional `instagram?: { handle, followers }`,
  `google?: { url, rating, reviews }`, `distanceM?`. Older stored reports have none of these: readers default to "Requires confirmation".
- `server/ba/n8nResearch.ts` `mapN8nReport`:
  - read `rep.audit.subjects` and match each to a competitor by id; map `channel.*`, `link.*`, `mobile.viewport` and the site status to signals
    (PASS → `VERIFIED_PRESENT`, NOT_FOUND/FAIL → `NOT_DETECTED`, NOT_AVAILABLE → `UNABLE_TO_VERIFY`, NOT_CHECKED → `REQUIRES_CONFIRMATION`), with the page URL;
  - fill Instagram/Google signals from cited rival lines when the site gave none;
  - stop adding unscreened `rep.nearby` names as competitors (they go to `rejected` as "Nearby on the map, not checked");
  - map the client's new chat/shop features;
  - update the section `detail` text (no more "their channels were not checked" when they were).
- `src/lib/baResearch.ts`: `COMPARE_COLUMNS` adds Online shop, Instagram, Google listing; one `clientLacks(report, key)` used by
  `competitorInsights` and the card; `INSIGHT_WORDS` covers all features; an `askClient` list for Instagram/Google.
- `ResearchWorkspacePage.tsx` competitor cards: use `clientLacks`; add the grey "Ask the client" chips; show distance when known.

No database migration: the report is stored as JSON.

## 5. Extra cost per report (each run is paid)

Today: about US$0.056 (₹4.7) for The White Door (3 searches, ~46k Haiku + ~3.7k Sonnet tokens).

| Extra | Estimate |
|---|---|
| Competitor homepage + 2 pages × 3 rivals (HTTP in the same n8n execution) | ₹0 (one execution either way; ~9 more requests) |
| Chat/shop/link checks on HTML already fetched | ₹0 |
| Longer rival prompt and answer (more cited lines per rival), still 2 searches | ~10–20k more Haiku input tokens: ≈ US$0.002 (₹0.2) |
| More competitor facts in the writer's brief | ~1–2k Sonnet in/out: ≈ US$0.005–0.01 (₹0.4–0.8) |
| *Optional* 3rd rival search, only when a top-3 rival has neither website nor Instagram found | US$0.01 + tokens ≈ ₹1 |

Expected: **+₹0.5 to ₹2 per report, about ₹5.5–7 in total.** To be measured on the first paid run before budgeting. Google Places stays off
(it would add its own per-call price; ask the owner first).

## 6. Tests (none execute the workflow or spend credit)

- n8n code: a Node test loads the jsCode of `Collect the search results` and `Audit the sites` from the import file and runs:
  salon candidates (one gym, one chain, one 12 km away, one confirmed nearby salon) → only the salon kept; saved HTML fixtures with
  wa.me / tawk.to / Razorpay / Fresha / instagram.com / maps.app.goo.gl → the right `channel.*` / `link.*` statuses; a page with none → NOT_FOUND.
- `supabase/tests/ba_research_n8n.test.ts`: a White-Door-shaped report with `audit` + 3 competitors → signals filled from the audit;
  OSM-only names not in `items`; an old report without `audit` still maps (all "to confirm").
- `baResearch` tests: `clientLacks` per feature row of the table above; `competitorInsights` and `comparisonTable` on an old stored report
  (missing new signals) do not crash and claim no gap; Instagram/Google only ever appear as "Ask the client".
- Then `npm run typecheck` and the unit tests; one paid n8n run for a new client only after the owner says yes.

## Open questions for the owner

1. The n8n code nodes say "GENERATED from research/engine.mjs. Change it there." That file is not in this repo (it lives with the web
   app's Customer Qualification research). Edit the CRM copy's JSON directly (fast, but the copy drifts from the original), or change
   `engine.mjs` and regenerate?
2. Allow the optional 3rd rival search (≈ +₹1 only when needed)?
3. Optional: turn on MCP access for workflow `MZFBkFUUx36PTbSy` (workflow settings) so I can read, not run, The White Door execution and
   use it as a real test fixture.

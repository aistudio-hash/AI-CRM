# Research worker (local, free)

Runs the Business Associate research jobs with Playwright + Chromium. No paid service. It is **not** part of the CRM app or its Worker bundle: it only polls the database for jobs the CRM queued.
It works only while it is running on a machine. If it is not running, a queued job stays "Queued" and the page says the worker may be offline.

## Set up (once)

```powershell
cd research-worker
npm install
npx playwright-core install chromium
npm run build
```

`npm run build` copies the CRM's recommendation rules into `src/generated/` (git-ignored) so the worker and the app use the same rules. Run it again after `server/ba/researchRecommend.ts` changes.

## Run

The worker reads `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `PRODUCTION_SUPABASE_HOST` from `../.env.local`. Use a **test or staging** project: it refuses to start against the production host, and also when `PRODUCTION_SUPABASE_HOST` is not set.

```powershell
npm run worker        # keeps polling every 10 seconds; Ctrl+C stops after the current job
npm run worker:once   # takes one waiting job and exits
```

The database migration `20270403000300_ba_research_jobs.sql` must have been run first.

## What it does for a job

1. Claims one job (`ba_research_claim`) and reports each real stage (`ba_research_progress`); a cancelled job is dropped at the next stage.
2. Opens the client's website in an isolated Chromium context. Every address, including each redirect hop and every page request, must be a public http(s) address on port 80/443 (`src/guard.mjs`).
3. Records what it found (booking, WhatsApp, chat, shop, contact form, mobile fit) with its evidence. A page that cannot be loaded is "Unable to verify", never a gap.
4. Finds nearby competitors (Google Places when its key is set, else free OpenStreetMap data) (the client's city and category must be on the lead) and reads up to 4 of their websites the same way. Free public map servers are slow and sometimes busy: a failed lookup is stored as "Unable to verify", and a new run tries again.
5. Reads social media and reviews from what the client's own website links to and states: the linked Instagram profile (public counts only, as a logged-out visitor), a Google listing link, and a rating the website states about itself (labelled as such, not checked on Google). With the keys set, the Google listing comes from the Google Places API and an Instagram profile the website does not link to is looked for by a free web search (see below). Nothing found means "Requires manual confirmation", never a gap. Google Maps pages are not opened.
6. Builds recommendations from the real service catalogue and stores the report (`ba_research_finish`). It ends as **Partial**: the text of reviews is not researched (and, without the keys, neither are Instagram accounts the website does not link to or Google ratings).

A **retry** (button "Retry failed checks") is handed the saved report and redoes only what was "Unable to verify", keeps everything verified, and stores a new merged report. It needs migration `20270403000400_ba_research_retry.sql`.

It never signs in, solves a CAPTCHA or bypasses a block, and always closes the browser.

## Reusing earlier research and the Customer Qualification rules (4 Dec 2026)
- `vendor/cq-engine.mjs` is the Customer Qualification research engine, copied **unchanged** (commit and sha256 in `vendor/cq-provenance.json`; `npm test` fails if the copy drifts). `src/cq.mjs` is the only code that talks to it: it judges nearby businesses (same trade, same products, chains as reference, reasons and sources kept) and parses ratings and review counts. It makes no network call. Niche rules exist for fashion only; other trades keep the open-map category and the report says so.
- `src/reuse.mjs`: before researching, the worker reads the client's newest saved report. It is reused only for the same client record, when the saved name and city still match; each section has its own age limit (website 14 days, Instagram 7, reviews 14, competitors 30). Fresh = reused whole (a few hundred milliseconds); stale or failed sections are redone and the rest kept; a changed website drops the old site's findings. `RESEARCH_REUSE=0` switches reuse off.
- Everything stays free: no paid writing model; the optional search and Google keys are kept to their free allowances (below). Comparison with the original engine and the limits: `docs/BA_RESEARCH_REUSE_COMPARISON.md`.

## Business discovery, map providers and limits (4 Dec 2026)
- **No website on file:** the worker looks up the business's own OpenStreetMap listing by name and city (`src/discover.mjs`, one Nominatim request).
  A listing with this business's name in the lead's city gives its website, Instagram and map type; a listing without a website is
  "no verified website found" (a possible gap, to confirm with the client). The listing's map type (e.g. `shop=bakery`) also decides which
  competitors are compared.
- **Free providers:** Nominatim (one request a second, enforced for the whole worker) and Overpass (three public servers; when all are busy,
  one more round after 8 seconds, so at most 6 requests). Answers are cached in memory for a day per category and place.
- **Fallback:** Geoapify Places (free plan, 3,000 credits a day, no billing; the Customer Qualification project's own plan, parsing,
  duplicate merging and cache, unchanged), used only when every Overpass server failed and only when `GEOAPIFY_API_KEY` is set. The worker
  stops at 500 credits a day. Only trades the CQ engine has verified map categories for (fashion, food, salon, jewellery, clinic, coaching,
  automobile, real estate) use it. Ola Maps is not used: the CQ project has no Ola integration to reuse.

## Google Places and free web search (5 Dec 2026)
All three are **off until their key is set**, and every request is first counted against that provider's free monthly allowance
(`src/quota.mjs`, counter file `.provider-usage.json`, gitignored). When one is used up or refuses its key, the worker carries on with the
next free provider; there is no CRM limit on research. No Claude (or other paid AI) call is made anywhere in business research.

| Provider | Used for | Key (env) | Get a key | Free allowance the worker keeps to |
|---|---|---|---|---|
| Google Places API (New) | the client's Google listing (rating, review count, website), nearby competitors | `GOOGLE_PLACES_API_KEY` | https://console.cloud.google.com/google/maps-apis/credentials (enable "Places API (New)" first: https://console.cloud.google.com/apis/library/places.googleapis.com) | 7,000 Text Search Enterprise + 35,000 Text Search Pro a month (Google's India pricing). Elsewhere set `GOOGLE_PLACES_ENTERPRISE_FREE=1000` and `GOOGLE_PLACES_PRO_FREE=5000`. |
| Tavily | the website (when none is on file or on a map) and the Instagram profile (when the website links to none) | `TAVILY_API_KEY` | https://app.tavily.com | 1,000 credits a month (`TAVILY_FREE_CREDITS`); a basic search is 1 credit |
| Exa (Lite search) | the same, when Tavily is used up or not set up | `EXA_API_KEY` | https://dashboard.exa.ai/api-keys | 2,500 Lite searches a month (`EXA_FREE_SEARCHES`; the $10 monthly credit) |
| Geoapify (OpenStreetMap data) | the client's own listing when Nominatim has none; competitors when the OpenStreetMap servers fail or find none (the exact trade only) | `GEOAPIFY_API_KEY` | https://myprojects.geoapify.com | 500 credits a day kept (free plan: 3,000 a day, no billing) |

- `RESEARCH_SEARCH_ORDER=tavily,exa` (default) sets which search provider is asked first.
- **Google needs a billing account** even for the free allowance. Setting it up is the owner's decision. Before turning the key on, set a
  quota cap on the Places API in the Cloud console (APIs & Services > Places API (New) > Quotas), for example 200 Text Search requests a
  day: that cap holds even where the worker's counter does not (the hosted runner starts each run at 0). Restrict the key to the Places API.
- **Order for one job:** website on file > website on the Google listing > website on the OpenStreetMap listing > web search (kept only
  when the address carries the business name, `pickOfficialWebsite`). Instagram: the one the website or map links to > web search (kept only
  when the handle or title carries the name, and the profile must then load in Chromium; the finding says it was found by search).
  Competitors: Google Places nearby (Pro fields only) > OpenStreetMap > Geoapify, for the trade the business name states when it states one ("... Dental Care" -> dentists, "... Bakery" -> bakeries), else the CRM category. Website checks are always Playwright (unchanged).
- **Job status:** COMPLETED when every step ran (what was not found stays in the report, to confirm); PARTIAL only when a website or service did not answer, and the job note names what.
- **Google's storage terms:** only place IDs may be stored. The report keeps the client's place ID (`business.googlePlaceId`) and, for
  competitors found on Google, a Maps link built from the place ID with the name left empty. The CRM research page reads the name, address,
  rating and review count live (`GET /api/ba/contacts/:id/research-google`, key on the server only, `server/ba/googlePlaces.ts`) and shows
  them with the "Google Maps" attribution. Each opening of a research page with Google data costs 1 Place Details Enterprise request (the
  client's rating) and 1 Pro request per Google-found business (up to 12), from the same free allowances; set the same key on the CRM server.
- Field masks: the client's listing asks for id, name, address, rating, review count, website, status, type and location (Enterprise); competitors
  for id, name, address, status and type (Pro). No phone numbers and no review text are ever asked for.

## Hosted run (GitHub Actions, free)
`.github/workflows/research-worker.yml` runs `node src/worker.mjs --drain` on a GitHub runner: it takes every waiting job, then stops. The CRM's
API starts it when a Business Associate asks for research (`server/ba/researchDispatch.ts`), only when `RESEARCH_DISPATCH_TOKEN` and
`RESEARCH_DISPATCH_REPO` are set on the staging site. Set the workflow's secrets as listed at the top of the file (staging values only).
Limits (checked 4 Dec 2026 on docs.github.com): a private repository on GitHub Free includes about 2,000 Linux minutes a month; without a
payment method GitHub stops runs when they are used up, it does not bill. A run costs about 2-3 minutes with setup (estimate: the workflow
has not run yet). **GitHub starts a workflow only once its file is on the default branch (`main`)**, so the hosted run works only after the
owner releases this to `main`; until then the worker runs on a PC. The run uses the `staging` branch's worker code
(`RESEARCH_DISPATCH_REF`, default `staging`). Why not Cloudflare or Supabase: Cloudflare Browser Rendering's free plan
allows 10 browser-minutes a day (about 5 runs), and Supabase Edge Functions stop at 150 seconds and cannot run Chromium.

## QA clients for testing (staging only)
`node --env-file=.env.local scripts/staging/ba-qa-clients.mjs` (from the CRM folder) adds 18 real businesses from OpenStreetMap
(`scripts/staging/ba-qa-clients.json`) as Telecaller hand-overs to `qa.business.associate@example.com`; `--remove` deletes them and
everything attached. It refuses unless `CRM_ENVIRONMENT=staging`. Temporary: remove them once the Telecaller dashboard hands real leads over.

## Tests

```powershell
npm test      # guard, probe, analyze and social (real Chromium), competitors, run, worker
```

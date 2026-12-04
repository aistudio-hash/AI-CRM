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
4. Finds nearby competitors from free OpenStreetMap data (the client's city and category must be on the lead) and reads up to 4 of their websites the same way. Free public map servers are slow and sometimes busy: a failed lookup is stored as "Unable to verify", and a new run tries again.
5. Reads social media and reviews from what the client's own website links to and states: the linked Instagram profile (public counts only, as a logged-out visitor), a Google listing link, and a rating the website states about itself (labelled as such, not checked on Google). No link means "Requires manual confirmation", never a gap. Google Maps itself is not opened.
6. Builds recommendations from the real service catalogue and stores the report (`ba_research_finish`). This version ends as **Partial**: Instagram accounts the website does not link to, and Google Maps reviews, are not researched.

A **retry** (button "Retry failed checks") is handed the saved report and redoes only what was "Unable to verify", keeps everything verified, and stores a new merged report. It needs migration `20270403000400_ba_research_retry.sql`.

It never signs in, solves a CAPTCHA or bypasses a block, and always closes the browser.

## Reusing earlier research and the Customer Qualification rules (4 Dec 2026)
- `vendor/cq-engine.mjs` is the Customer Qualification research engine, copied **unchanged** (commit and sha256 in `vendor/cq-provenance.json`; `npm test` fails if the copy drifts). `src/cq.mjs` is the only code that talks to it: it judges nearby businesses (same trade, same products, chains as reference, reasons and sources kept) and parses ratings and review counts. It makes no network call. Niche rules exist for fashion only; other trades keep the open-map category and the report says so.
- `src/reuse.mjs`: before researching, the worker reads the client's newest saved report. It is reused only for the same client record, when the saved name and city still match; each section has its own age limit (website 14 days, Instagram 7, reviews 14, competitors 30). Fresh = reused whole (a few hundred milliseconds); stale or failed sections are redone and the rest kept; a changed website drops the old site's findings. `RESEARCH_REUSE=0` switches reuse off.
- Everything stays free: no paid search or writing model, no key. Comparison with the original engine and the limits: `docs/BA_RESEARCH_REUSE_COMPARISON.md`.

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

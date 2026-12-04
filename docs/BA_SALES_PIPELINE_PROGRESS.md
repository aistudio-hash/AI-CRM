# BA sales intelligence: progress (resume file)

A new session reads this file, `git log`, `git status` and the latest test logs first, then continues from **Next action**.
Design and decisions: `docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md`.

- **Branch:** `claude/ba-sales-pipeline`, from `origin/staging` (commit `54d5e100`). Pull request into `staging` (not `main`).
- **Push:** works since 2 Dec 2026 (write access granted). `gh` is not installed, so the PR is opened on github.com.
- **Deploy:** the staging Worker deploys itself when `staging` changes (Cloudflare Git integration). A person merges the PR; nobody runs `wrangler deploy`.
- **Database:** migrations are pasted by the owner into the **staging** Supabase SQL editor (owner's decision). Nothing has been run on staging yet.

## Decisions taken with the owner (2 Dec 2026)

| Question | Answer |
|---|---|
| How work reaches staging | Owner grants write access; push a `claude/*` branch and open a PR into `staging` |
| Obscura | Not downloaded. Chromium + Playwright POC only; Obscura evaluated on paper only |
| Migrations on staging | Owner pastes them into the SQL editor |
| First slice | Pipeline + BA dashboard (PR 1) |
| Local DB tests | Official PostgreSQL 16.16 binaries extracted to `C:\Users\Admin\pgsql16` (no service), throwaway cluster on port 54329 |

## Phases (mapped to the request's 10 phases)

| Request phase | PR | State |
|---|---|---|
| 1 Investigation + plan | - | Done (design doc) |
| 2 Lead pipeline | PR 1 (stages, guard, last contacted, Team Lead reassign) + PR 2 (queue, Telecaller form fields, Telecaller progress view) | PR 1 implemented, PR 2 not started |
| 3 BA dashboard | PR 1 (Home metrics, needs attention, Assigned Leads, Kanban) + PR 5 (lead workspace tabs) | PR 1 implemented |
| 4 Browser POC | PR 4 | Not started |
| 5 Research engine | PR 3 | Not started |
| 6 AI sales intelligence | PR 3 | Not started |
| 7 Demo scheduling | PR 5 (Google Meet creation already exists in `server/meetings/google.ts`) | Not started |
| 8 Post-demo workflow | PR 5 | Not started |
| 9 QA | each PR | PR 1: see Tests |
| 10 Staging deployment | each PR | Blocked on push access |

## Telecaller <-> BA sync is staging's own feature (not this branch)

On 2 Dec 2026 another session merged "Telecaller and Business Associate dashboards share one lead and one demo" into `staging`
(`docs/TELECALLER_BA_SYNC.md`, migration `20270327000100_telecaller_ba_sync.sql`): Telecaller -> BA links set by the Super Admin / Department Head
(*Demo setup*), automatic hand-over when a linked Telecaller saves a lead, *Demo required*, a ten-value demo status, the BA pages
*Assigned Leads* and *Demo Management*, My Demos for every lead, notifications both ways and live updates. This covers the QA Telecaller /
QA Business Associate pairing (link them in *Demo setup*).

This branch had built a smaller version of the demo sync the same day. It was **reverted** (commit "Revert ... Telecaller My Demos and the BA see
the same demos") so nothing is done twice. What this branch adds on top of staging is the pipeline below; its page is now called
**Lead Pipeline** (`tasks`), next to staging's *Assigned Leads*. Staging's *Assigned Leads* "open contact" goes to the Lead Pipeline page.

## Audit of the original request (2 Dec 2026)

| Requirement | State | Where / what is missing |
|---|---|---|
| Single lead record Telecaller -> BA, Hot / Mediocre / Cold | Done | `customers` + `ba_contacts` (one per lead), label "Mediocre" for WARM |
| BA assignment in the department, history, reassignment with reason | Done | `telecaller_lead_convert`, `ba_contact_reassign` (Team Lead added) |
| Assignment queue when no BA is free, round-robin weights | Pending (PR 2) | today: a linked BA, else fewest open contacts; error when the department has none |
| Telecaller form fields, Telecaller progress view, Excel "Mediocre" | Pending (PR 2) | |
| BA Home metrics, needs attention, Lead Pipeline table + Kanban | Done | `HomePage.tsx`, `TasksPage.tsx` |
| Lead workspace with 11 tabs | Partial (PR 5) | detail page has facts, research, demos, quotations, scope, history; not tabbed |
| My Demos <-> BA demo sync, links, notifications, live updates | Done on staging | `docs/TELECALLER_BA_SYNC.md` (another session's work) |
| Google Calendar event + Meet link | Done (existing) | `server/meetings/google.ts`, conferenceDataVersion 1; staging sends no Google updates |
| Invitation e-mail | Done (existing) | meeting mirror + `stagingGuard` redirects every staging e-mail to the test inbox |
| Post-demo outcome (interested / quotation / lost) | Partial (PR 5) | Completed / Cancelled / no-show + feedback exist; no outcome form, completed demo still moves to Scope pending |
| Quotation generation, lead conversion to Accounts | Done (existing) | `ba_quotations`, payment workflow `PENDING_PAYMENT_CONFIRMATION` |
| AI research: identity check, website, sources | Partial (existing) | `server/ba/research.ts`: Tavily -> Claude web search, profile suggestions with sources, `uncertainMatch` flag, 30-day cache |
| Website analysis, Instagram / social analysis, competitors, comparison, AI sales recommendations | Pending (PR 3) | |
| Chromium + Playwright POC, provider abstraction, job queue | Pending (PR 4) | Obscura evaluated on paper only (owner's decision) |

## PR 1: files

- `supabase/migrations/20270403000100_ba_sales_pipeline.sql` (new)
- `supabase/tests/ba_sales_pipeline_test.sql` (new), `supabase/tests/run.sh` (one line)
- `shared/contracts.ts`, `shared/validation.ts` (BA block only)
- `server/repositories/BusinessAssociateRepository.ts`, `server/services/BusinessAssociateService.ts`, `server/controllers/index.ts`, `server/routes.ts` (`POST /ba/contacts/:id/contact-log`)
- `src/lib/api/endpoints.ts`, `src/components/business-associate/{BusinessAssociateDashboard,HomePage,TasksPage,ui}.tsx`
- "Warm" shown as "Mediocre": `src/components/telecaller/{ui,LeadsPage}.tsx`, `src/components/sales-head/{LeadList,SalesOverview,SalesReports}.tsx`, `src/components/departments/shared/DepartmentSalesOS.tsx`
- Browser tests updated for the new labels: `supabase/tests/e2e/{business-associate,field-visit,telecaller}.e2e.mjs`

## Migrations to run on staging (in order)

1. `supabase/migrations/20270403000100_ba_sales_pipeline.sql`

## Tests

Baseline before any change (2 Dec 2026, Windows, Node 24): `npm run typecheck` passed. `npm run test:unit` had 3 failures, none in this
project's files: the credential scan flags `src/dashboard-preview/runtime/demoSupabase.ts:180`, `cloudflare_worker` "built assets are cached
for a year" needs a prior build, and `ai_studio` "the seven report statuses and their wording".

PR 1 results (2 Dec 2026, local PostgreSQL 16.16 on Windows):

| Check | Result |
|---|---|
| `npm run typecheck` | passed |
| `tsc && vite build` (main + preview bundles) | passed. `npm run build` itself stops in `scripts/copy-ocr-assets.mjs` on this PC: a path with spaces becomes `C:\C:\...%20...` (a Windows-only issue in that script, not this change) |
| unit `telecaller_sheet` (33, incl. 7 new), `sales_dashboard_routing` (19) | passed |
| `test:db`: all migrations + every SQL suite, incl. `ba_sales_pipeline_test.sql` | passed. The final `staging_migrations.sh` step fails on Windows only: psql there ignores options after the database name (`role "-v" does not exist`). CI on Linux runs it normally |
| `test:api`, browser e2e | not run locally (no PostgREST / Playwright). The e2e scripts were updated for the new labels and are unverified until CI or a run with Playwright |
| Visual check | not done. The Dashboard Explorer preview did not render outside its host (stayed on sign-in); first look is on the test site after merge |

## Known gaps / follow-ups

- The Excel lead import still accepts only Hot / Warm / Cold text (`20261121000100`); accepting "Mediocre" belongs to PR 2.
- `telecaller_lead_convert` load-balances on `stage <> 'COMPLETED'`; Lost contacts still count as open load. PR 2.
- A completed demo still moves the contact to `SCOPE_PENDING` (existing behaviour), not `DEMO_COMPLETED`. Revisit in PR 5.
- The Kanban shows the newest 100 leads of the filter (one API page).

## Session log

### Session 1 (2 Dec 2026)

- Investigated the staging branch; wrote the design doc; implemented PR 1; local commit `4d67d408` on `claude/ba-sales-pipeline`.

### Session 2 (2 Dec 2026)

- Merged 17 staging commits; the migration moved from `20270326000100` (taken by Daily Report) to `20270327000100`; pushed the branch.
- Built a Telecaller <-> BA demo sync (13,450 database checks passed), then found staging had merged a fuller one (7 commits) the same day.
  On the owner's go-ahead: reverted ours, moved the migration to `20270328000100` (staging took `20270327000100`), merged staging,
  renamed this branch's page to **Lead Pipeline**, and updated `business-associate.e2e.mjs` to the merged menu.
- After the merge: typecheck and build passed; database 13,532 checks passed, 0 failed (both sync and pipeline suites).
- Staging's own `telecaller_ba_sync.test.ts` needs `--define:import.meta.env={}`, which `run-unit.sh` does not give it, so `npm run test:unit`
  fails it on staging too (it passes, 20 checks, with the define). Not this branch's file; reported, not changed.
- Windows note: `run.sh` stops at `accounts_desk_test.sql` (its backtick `\set` shells out to `sed` through cmd.exe). Run that file with the
  check inlined, then the suites after it, by hand. CI on Linux runs it normally.

## Digital Profile (3 Dec 2026, branch `claude/ba-digital-profile`, cut from this branch, not committed yet)

Design `docs/superpowers/specs/2026-12-03-ba-digital-profile-design.md`, plan `docs/superpowers/plans/2026-12-03-ba-digital-profile.md`.
A page per lead (opened from the lead page and from the Scope research panel) that checks the client's website (home page, robots.txt, sitemap.xml; no AI,
no credits) and lists the social links found. Every finding is Found / Not found on the home page / Unknown with its source and time.

- **Files:** `server/ba/digitalProfile.ts`, `src/lib/baDigitalProfile.ts`, `src/components/business-associate/DigitalProfilePage.tsx`, the BA block of `shared/{contracts,validation}.ts`,
  repository / service / controller / route / `src/lib/api/endpoints.ts`, `supabase/migrations/20270403000200_ba_digital_profile.sql`,
  `supabase/tests/ba_digital_profile.test.ts` (73 checks) and `ba_digital_profile_test.sql` (one line each in `run-unit.sh` and `run.sh`).
- **Migration `20270403000200_ba_digital_profile.sql`:** run by the owner on their Supabase test project (3 Dec 2026). Safe to run twice. Until it is run the page says it is not set up.
- **Results (local, Windows, PostgreSQL 16 scratch cluster):** unit file 74 ok; `npm run typecheck` clean; `vite build` passed; clean rebuild of all migrations + the Business Associate
  suites + the new SQL suite exit 0.
- **Browser check (local app, owner's Supabase test project, signed in as QA Business Associate, one made-up `[SAMPLE]` lead assigned directly in the database):**
  python.org from the Scope profile website: 20 checks with source and time, 2 social links, observed gaps; a typed `localhost` is refused with the plain message and nothing is stored;
  a site that does not exist: every check Unknown, no "not found" claims; `example.com` (tiny page with a script): the JavaScript notice shows; a double click on Check stores one run.
  Found and fixed: a missing site printed the raw `getaddrinfo ENOTFOUND` text in 17 rows; now "the address was not found." (test added, RED then GREEN).
- **Not checked in the browser:** "no website known" (covered by the unit and SQL tests), another Business Associate being refused (covered by the SQL suite), the link under the Scope research panel
  (needs a started Scope of Project, which is AI-assisted), and the pre-migration "not set up" message (the owner ran the migration first, so the real error text was never seen; the match pattern is unverified).
- **Fixed after the browser check:** a reload of the Digital Profile page now reopens the same client (remembered per browser tab; the other BA pages still forget it, an existing pattern);
  robots.txt / sitemap.xml now say "Not found at the usual address" (test added, RED then GREEN; unit file 75 ok).
- **Open design gap (owner, 3 Dec 2026):** the check starts only when the BA presses it. The intended flow is automatic on hand-over from the Telecaller (job queue + cron, see the sales-intelligence design,
  decision "Job queue"). The Telecaller's lead carries no website, so an automatic run first has to find it (the existing paid research search), then run this free check.
- **Running locally:** `npx vite --host 0.0.0.0 --port 3000` (`npm run dev` breaks on this folder's path with spaces). The dev server passes only some `.env.local` keys to the API, so start it with
  `CRM_ENVIRONMENT`, `PRODUCTION_SUPABASE_HOST` and `APP_URL` set in the shell, or the staging guard is off (health then says `production`).
- **Later slices:** competitors (needs a discovery source and billing approval), AI sales recommendations, browser providers, job queue.

## Research engine (free Playwright), started 3 Dec 2026

Design `docs/superpowers/specs/2026-12-03-ba-research-engine-design.md` (owner's brief and dashboard mock-up). Local research worker, no paid service, results shown from stored findings only.

- **Hand-over:** both QA accounts existed but were not linked (a Telecaller's lead would not have reached the Business Associate). QA Telecaller is now linked to QA Business Associate in the owner's test database
  (`telecaller_ba_links`, same department). Not yet exercised: saving a lead as QA Telecaller and watching it arrive (needs the Telecaller sign-in).
- **Catalogue:** the real services are in `crm_services` (AI_WEBSITE, APPOINTO, WHATSAPP_API, AI_CALLING, AI_CRM, GBP_MANAGEMENT, GMB_RANKING, SOCIAL_MEDIA_MANAGEMENT, META_ADS_MANAGEMENT, ...).
- **Built (step 2 of 6):** `server/ba/researchRecommend.ts` + `supabase/tests/ba_research_recommend.test.ts` (9 checks, in `run-unit.sh`). Gaps only from Not Detected on a loaded page; unable-to-verify becomes "confirm with the client".
- **Browser (owner approved the download, 3 Dec 2026):** `research-worker/` is its own package (`playwright-core` only, `node_modules` git-ignored, outside the app's `dependencies` and the Worker bundle);
  Chromium was installed with `npx playwright-core install chromium` into the user's `ms-playwright` folder. Smoke test: python.org loads in about 3 s at a phone width and the browser closes.
- **Built (step 4, first part):** `research-worker/src/probe.mjs` (booking, WhatsApp, chat, shop, contact form, fit at 390 px; findings in the `ResearchFinding` shape) + `research-worker/test/probe.test.mjs`
  (6 checks on fixture pages, no network; run with `node test/probe.test.mjs` in that folder). Real-site run on python.org: five Not Detected, mobile fit Verified.
- **Built (step 3):** migration `20270403000300_ba_research_jobs.sql` (jobs and reports, one active job per client, 20 runs a day (removed by `20270403000700`), worker steps claim/progress/finish for the service key only),
  API `GET/POST/DELETE /ba/contacts/:id/research-job`, the page `ResearchWorkspacePage.tsx` (from the owner's mock-up: status strip, 8 summary cards, 10 tabs, real stage, "worker offline" notice,
  not-set-up message; sections without a stored source say "Not researched yet"), helpers `src/lib/baResearch.ts`. Reached from the lead page button "Business research".
  Tests: `ba_research_job_test.sql` (RED then GREEN, migration run twice), `ba_research_view.test.ts` (11), `ba_research_recommend.test.ts` (9); typecheck and `vite build` clean.
  **Migration run by the owner on their test database (3 Dec 2026).** Browser check (local app, QA Business Associate): the page opens with "Not researched yet"; a double click on Generate queued exactly one job;
  a throwaway stand-in worker (not part of the repo) claimed it, probed python.org with Chromium and stored a partial report of 7 real findings and 3 recommendations (Appointo, WhatsApp API, AI Calling from the live catalogue,
  each with its source link); the open page picked the result up on its own (polling every 5 s only while a job is active) and showed Partially completed, Website Found, 3 opportunities, 7 of 11 checks (64%);
  a reload kept the report; Cancel research cancelled a second job and kept the report. Not checked: the "worker offline" notice (needs a 5 minute wait), the Website / Missing features / Sources tabs by eye.
- **Built (step 4, the real worker, 3 Dec 2026):** `research-worker/` now runs on its own (`npm run worker`, see its README). `guard.mjs` (only public http/https addresses on 80/443, 34 checks), `analyze.mjs`
  (isolated browser context; every request is fetched with redirects off and each redirect hop is guarded before it is fetched, because Chromium never routes the hop after a handed-back 3xx; time limits;
  plain-word errors; context always closed; 13 checks in a real Chromium against a local server, including a two-hop redirect into a blocked address, a redirect loop, 403, refused connection, no answer),
  `run.mjs` (stages Identifying business / Analyzing website / Identifying digital opportunities / Generating final report, stops when cancelled, no website on file = "to confirm" never a gap, crash = plain Failed; 12 checks),
  `worker.mjs` (polls every 10 s, refuses the production host and refuses to start if `PRODUCTION_SUPABASE_HOST` is not set, browser opened only for a waiting job and always closed, 3 minute hard limit on the site check; 11 checks).
  The recommendation rules are bundled from `server/ba/researchRecommend.ts` by `npm run build` (git-ignored output), so the worker and the app use the same rules.
  **Real run:** with the QA Business Associate's job queued from the page, `npm run worker:once` claimed it, ran Chromium on python.org and stored a Partial report in about 4 seconds; the page showed the real result and sources.
  Worker tests are not in `run.sh`/`run-unit.sh` (they need Chromium); run them with `cd research-worker && npm test` (76 checks).
- **Known limit:** a name that changes its DNS answer between the worker's check and the browser's (DNS rebinding) is not caught; keep the worker on a machine with no internal services (comment in `guard.mjs`). Pages keep their first address as the document address after a redirect (relative links resolve against it); the true final address is stored as the evidence.
- **Competitors (3 Dec 2026, owner chose "OpenStreetMap + site check"):** `research-worker/src/competitors.mjs`. The city is looked up on the free Nominatim place service (one request), then businesses of the same category within 8 km come from the public Overpass service
  (tried in turn on three public servers; an error, a timeout or an answer without a result list moves on to the next). Category words map to map tags (`categoryFilters`; an unmapped category or a missing/unknown city is "requires manual confirmation", a failed lookup is "unable to verify", an empty one says it proves nothing).
  Only numbers from the place lookup reach the map query. The client itself and duplicates are dropped; those with a website come first. A new stage "Researching competitors" opens up to 4 competitor websites with the same page checks as the client's (`analyze`); a competitor with no website listed is "to confirm" in every column, never "has none".
  A competitor failure never fails the job. Report gets `competitors` (type `ResearchCompetitorSection`, no migration: the report is JSON). Page: "Competitors identified" card, Competitors tab with the comparison table (client first) and plain insights such as "3 of 3 competitors whose website could be checked show online booking; not detected on this client's pages" (`comparisonTable`, `competitorInsights` in `src/lib/baResearch.ts`).
  Checks: worker 105 (competitors 23, runner 18), view 21. **Real run:** lead set to "Dental clinic", Pune; the worker returned 6 clinics (3 with readable websites, 1 unable to verify, 2 with no website listed) and the page showed the table and 3 insights.
  **Free-service reality:** the public Overpass servers are slow and flaky (30-50 s on the main one, one mirror had a broken database, repeated test calls got rate-limited), so a run can end with "Unable to verify: the free map service is busy" and then needs a retry later. Retry of failed checks is not built yet. Do not run it in a tight loop (fair use).
- **Retry failed checks (3 Dec 2026):** migration `20270403000400_ba_research_retry.sql` (**the owner must run it**; needs `20270403000300` first): `ba_research_jobs.retry`, `ba_research_retry(p_contact)` (own client only, needs a saved report, one active job per client, counts towards the 20 runs a day), and `ba_research_claim` now returns `retry` and `previous` (the latest saved report; null for a normal run).
  API `POST /ba/contacts/:id/research-job/retry`. Worker (`run.mjs`): a retry redoes only what was "Unable to verify" (the client site if any page check failed, a failed competitor lookup as a whole, each competitor site that did not answer), merges into the saved report (`mergeFindings`: a new verdict replaces an old one, a new failure never replaces a verdict),
  keeps earlier sources, works out recommendations again and stores a NEW report (the earlier one stays). Own stages: Reading saved research / Retrying website check / Retrying competitor checks / Identifying digital opportunities / Generating final report. A retry with no saved report runs as a full run.
  Page: "Retry failed checks (N)" next to Refresh when something failed (`failedChecks` in `src/lib/baResearch.ts`: Unable to verify findings, failed competitor lookup, competitor sites that did not answer; restricted / to-confirm / no-website are not counted), the failed checks are named in the status strip, and the job reads "Retry of failed checks: ...".
  Checks: SQL `ba_research_retry_test.sql` (registered in `run.sh`; it re-applies its own migration first because the jobs suite's "run twice" step puts the older functions back), worker 101 (runner 34), view 24. Before the migration is run the page shows the button and the app's standard "needs a database update" message.
  **Real run (owner ran the migration):** the retry queued from the page, the worker opened only the one failed competitor site (2.4 s), kept everything verified and stored a new report (earlier ones kept).
  **Wording fix:** the address guard now refuses with a reason that is safe to show: "This address is not allowed." (blocked), "The address was not found." (name does not exist) or "The address could not be looked up right now." (DNS did not answer); the analyzer treats anything the guard throws as a refusal. A competitor site that could not be checked keeps that reason (`note` on the competitor, shown under its name in the table; a retry that fails again shows the latest reason).
  Worker checks now 127 (guard 36, analysis 14, runner 37), view 25.
- **Instagram and Google (3 Dec 2026), terms-safe parts only:** the owner's question about reading Google Maps logged-out is still open (terms-of-service risk), so nothing is read from Google yet. New stage "Reading social media and reviews" (retry has "Retrying social media check").
  `research-worker/src/social.mjs`: the client website's own links give the Instagram handle (strict handle check, look-alike domains refused, posts/reels/explore are not profiles) and a Google listing link; JSON-LD on the site gives a rating the site states about itself.
  Instagram is opened only when the site links to a profile, as a visitor who is not logged in (through the same address guard): public counts = Verified present; a login wall or rate limit = Access restricted; a link to a profile that does not exist = Unable to verify; no link = Requires manual confirmation (nothing is searched, so never "not detected").
  Google: a listing link on the site is recorded as a link ("listing itself was not opened"); a rating is labelled "stated on the client's website, not checked on Google" (`reviews.origin = 'website'`); nothing found = to confirm, never "no verified result". Report gets `reviews` and `social.instagramHandle` (no migration, JSON).
  **Real run finding:** against the real @mozilla profile the guarded fetch got HTTP 200 "Profile isn't available" (a plain browser visit shows the profile), which is what Instagram serves to automated requests. That cannot be told from a deleted profile, so only a real 404 is "does not open a profile"; a 200 not-available is Access restricted ("open the link by hand"). In practice Instagram may therefore often read as restricted; sending the page's own browser traffic straight to instagram.com instead of through the guarded fetch is an open decision (it would skip the per-request redirect guard for that one host).
  Retry: an Instagram reading that failed is redone from the saved handle without reopening the website; Access restricted is not retried; `mergeFindings` now also stops a new restricted / to-confirm result from replacing an old verdict.
  Page: Instagram, Google rating and Google reviews cards come from stored data (rating shown with where it came from); Social media and Google reviews tabs explain the limits.
- **Sales pitch (3 Dec 2026):** `src/lib/baPitch.ts` builds it only from the stored report: opening, what was verified, opportunities (the real recommendations, high to low), the stored competitor sentences, discovery questions, demo plan, what to confirm, next step. It never says the client "lacks" something. Sales pitch tab: editable box, Copy, Reset. **Edits are kept in this browser only** (per saved report); saving edits in the CRM would need a new table and migration, not built.
  Checks: worker social 31, runner 48, view 29, pitch 16 (`ba_pitch` added to `run-unit.sh`).
- **4 Dec 2026, owner decisions:** (1) Instagram traffic may go straight through the browser for `www.instagram.com` only. `withGuardedPage(..., { direct })` loads those hosts with the browser's own network stack after the guard accepted the first address; Chromium does not route redirect hops of such a load, so every hop is recorded and checked after the load and a refused hop discards the result (known limit: that one redirect is fetched once before it is refused, so list only large trusted hosts). Real run: `@mozilla` now reads "Public profile: 66K followers, 554 posts" (it was "profile isn't available" through the guarded fetch).
  (2) Google Maps is now read logged-out: `research-worker/src/google.mjs` (`readGoogleListing`, `matchListing`, `ownNameTokens`). One search page per client (name + city, `hl=en`), no clicking, no scrolling, no login. A listing counts only when the client's distinctive name words (test tag, generic words and city dropped) are all in its name; two possible matches = "Requires manual confirmation" (not guessed); none = "No verified result found" with "this does not prove the client has no listing"; no name or no city = nothing searched. The star rating is stored with `origin: 'google'`; the review count is **not shown** to a logged-out visitor, so it stays "to confirm".
  A consent page or a CAPTCHA / unusual-traffic page is reported as **Access restricted**, is never answered and nothing tries to get past it (owner asked for a CAPTCHA bypass and for downloading Obscura: **declined**, both are against the rules this work follows; the owner said to stop and tell them if Maps did not work out, which was not needed: no CAPTCHA appeared in real runs).
  Runner: a Google reading never downgrades a verdict the website supports (a g.page link stays Verified present), replaces a "to confirm", is a source when Verified, never stops the job; retry searches again only for a failed (Unable to verify) reading, not for a wall.
  Real runs: `Clove Dental Clinic Viman Nagar, Pune` read 4.7 stars from its listing; the test lead (fake business) gave "No verified result found". Free-service reality: Maps draws results late (the reader waits for a listing or a place heading, up to 8 s) and may start showing consent/CAPTCHA pages if hit often; run it at job rate only.
  Checks: worker 186 (social 34, google 23, runner 56 ...).
- **Next:** review count / review text from Google (not shown logged-out; owner said "we will figure out a way"), identity matching beyond the name, saving pitch edits in the CRM. Obscura stays out (unvetted binary).

## 4 Dec 2026 (later): network-level SSRF fix, Google gating, reuse of the Customer Qualification engine
- **Network-level fix (done, tested):** the research browser now goes through a local egress proxy (`research-worker/src/egress.mjs`). The proxy resolves each name once, accepts it only when every answer is a public address, allows ports 80 and 443 only, refuses localhost and the CRM's own database hosts, and connects to the address it checked (no DNS-rebinding window). Chromium is launched with `--proxy-server`, no DNS of its own, no QUIC, no WebRTC leaks. Redirects, images, scripts, iframes, fetch, beacons, WebSockets, popups and service workers all go through it; a spy and a loopback canary prove "never contacted" (60 checks). The earlier per-request `direct` exception for Instagram is gone: Instagram now loads natively through the proxy and the real profile is read (`@mozilla`: 66K followers, 554 posts). `guard.mjs` `isPublicIp` was rewritten after the test found `[::ffff:127.0.0.1]` treated as public (50 checks).
- **Google Maps reading is OFF by default** (`RESEARCH_GOOGLE_MAPS_READ=1` turns it on): Google's Maps Platform terms forbid scraping and storing Maps content. The report has an "Open Google Reviews" link for the BA to check by hand. The official Places API (India free caps; needs a key and billing) is a possible later provider and was not activated.
- **Obscura / CAPTCHA:** both requests declined (unvetted binary; CAPTCHA bypass is against the rules this work follows).
- **Reuse of the Customer Qualification engine:** see `docs/BA_RESEARCH_REUSE_COMPARISON.md`. Vendored pinned copy + `src/cq.mjs` bridge (niche rules for competitors, rating parsing), `src/reuse.mjs` (reuse of a client's own saved report, per-section freshness, selective refresh), product tie-break and labelled general suggestions in `server/ba/researchRecommend.ts`. Screen shows relevance and reasons per competitor, "Not shown as competitors" with sources, the reuse note and the suggestions.
- **Checks (4 Dec):** worker guard 50, probe 6, analysis 18, social 32, google 22, egress 60, competitors 24, cq 27, reuse 19, runner 71, worker 18; recommend unit 14; typecheck clean. Real staging runs on the test lead: a second job in the same minute reused the saved report whole (under a second); changing the category to "Saree shop" redid only the competitors; the screened result was "no competitor" with 3 rejections and 2 chains shown as reference (open map data had no website or goods tags for them). The test lead was set back to "Dental clinic".
- **Not done yet:** n8n workflow read (needs a fresh sign-in), a receiver for Customer Qualification reports, persisted pitch edits (migration), identity candidate list with BA-confirmed branch, free-source benchmarks (dataset downloads need permission), QA-account end-to-end run (a person signs in), app-wide `npm run test:unit` and `test:db`, commit and PR into `staging`.

## Next action

- Open the PR into `staging` (https://github.com/shreya-amuwa/AI-CRM/compare/staging...claude/ba-sales-pipeline) with the migration listed; check CI.
- After the owner runs the migration on staging and merges: link QA Telecaller to QA Business Associate in *Demo setup* (if not done), then the
  two-account browser check on https://test.amuwacorporation.com/ (each account signed in by a person).
- Then PR 2 (assignment queue, Telecaller form fields, Telecaller progress view, Excel "Mediocre").

## Stop point, 4 Dec 2026 (afternoon): ready for the owner's local test, nothing committed since 5ffa4e98
Branch `claude/ba-digital-profile`. Commits so far are local only (never pushed). **Uncommitted:** the pitch storage (migration
`20270403000500_ba_research_pitch.sql`, its API, `ba_research_pitch_test.sql`), the report's 11 sections and pitch guide (`ResearchWorkspacePage.tsx`,
`baPitch.ts`, `baResearch.ts` `trustedReport`), the identity check (`research-worker/src/cq.mjs` `identityCheck`, `run.mjs` `recommendFor`), the demo
detail "Business research" button, and two fixes in shared files: `vite.config.ts` (the dev API now receives `CRM_ENVIRONMENT`,
`PRODUCTION_SUPABASE_HOST` and the staging e-mail settings; before, a local run against staging behaved like production) and `scripts/copy-ocr-assets.mjs`
(paths with spaces; `npm run dev` / `npm run build` now work in this folder).
- **Owner runs** `20270403000500_ba_research_pitch.sql` on AI-CRM-STAGING before testing pitch saving (the page says it is not set up until then).
- **Local run:** `.claude/launch.json` in the outer folder (name `crm-dev`, http://localhost:3000); worker: `cd research-worker; npm run build; node --env-file=../.env.local src/worker.mjs`.
- **n8n:** read on 4 Dec (see `BA_RESEARCH_REUSE_COMPARISON.md` section 9): every code step is generated from the engine already vendored; not used.
- **Test data written to staging:** two research jobs and reports for `[SAMPLE] Example Traders` (no requester), from worker runs with `RESEARCH_REUSE=0`.
- **Checks:** worker suite (11 suites, cq 36, runner 77) green; typecheck clean; `npm run build` passes; unit pitch 19, view 37, recommend 14;
  DB suite up to and including `ba_research_pitch_test.sql` (15 checks) passed. The full DB suite after the pitch migration is still to run (before the push).
- **Not done:** reuse of Customer Qualification reports (needs the owner's authorization to connect to live data); n8n execution quota (not visible through
  the API); none of the changed screens has been seen signed in yet (the owner's test is the first look).

# Handover: Business Associate sales pipeline (2 Dec 2026)

Everything done on this branch, how it fits with what is already on `staging`, what is left, and exactly what the owner does next.
The day-to-day resume file is `docs/BA_SALES_PIPELINE_PROGRESS.md`. The design is in `docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md`.

## Current: BA research cost guard and Business Journey Video (8 Dec 2026)
- **State:** on `claude/ba-research-mobile-cards`. Competitor research is commit `0028b09e`; the ₹5 budget guard and the video prompt are
  commit `23d64e72`; the save retry guard, Delete and "always pitch AIQR" are uncommitted. How both work: `docs/BA_RESEARCH_N8N.md` "Budget guard" and "Personalized Business Journey Video".
- **Migrations to run by hand:** `20270420000100_ba_video_prompts.sql` (saved video prompts) and `20270420000200_ba_video_prompt_retry_delete.sql`
  (a retried save returns the saved version instead of adding one; the assigned BA deletes a version). Renumbered twice because staging took
  earlier numbers; already run on the test database under the old names, and safe to run again. Before `…000200` saves still work without the
  retry guard, and Delete says the database needs an update.
- **n8n:** `MZFBkFUUx36PTbSy` (57 nodes with the new IF "Budget allows the writer?"), unpublished, manual runs only. Rollback: n8n version history.
- **Always pitched (owner, 8 Dec 2026):** AIQR on every report, then other catalogue products up to 5 in all, as "Also pitch" beside the
  evidence-based recommendations (`server/ba/researchRecommend.ts` `ALSO_PITCH`). They go into the pitch, the PDF and the video (AIQR first of the
  3 default products). Worded as what the product does, never as a gap. Applies to reports mapped from now on; older reports keep their list.
- **Checks:** typecheck and build passed; BA unit suites passed (competitor engine 53, video prompt 45, n8n 48, view 43, pitch 28, recommend 20,
  profile 75, dispatch 5, pdf 12, nav 34, Google Places 11). `test:db` (new `ba_video_prompt_test.sql`), `test:api` and the full `test:unit` were not run locally (no PostgreSQL here).
- **Paid test 5586 (8 Dec, The White Door):** 3 searches, Haiku writer, ₹3.27 estimated (₹90/$), 34.8 s, identity Confirmed.
  It showed map places tied to the wrong cited salons (loose name match); fixed in `baMapMatch` (distinctive-name match) and re-pushed,
  verified offline by replaying the run, **not yet on a paid run**. Only 1 recommendation came back (AI Calling).
- **Open:** more paid tests only with the owner's approval. CRM contacts need an address for
  competitors near the client; competitor ratings and followers rarely come back cited.
- **Staging merge freeze** since 7 Dec 2026: PR into `staging` can be opened, not merged.

## 1. Where the work is

| | |
|---|---|
| Repository | https://github.com/shreya-amuwa/AI-CRM |
| Branch | `claude/ba-sales-pipeline` at `34e6a2bc`, up to date with `staging` (Telecaller / BA sync and the head-leads speed fix merged in) |
| Target | `staging`. Never `main`, never production |
| Pull request | Being opened by the owner on 2 Dec 2026 (base `staging`, "Able to merge"): https://github.com/shreya-amuwa/AI-CRM/compare/staging...claude/ba-sales-pipeline. Suggested title: *BA sales pipeline: Lead Pipeline page, more stages, Log contact, Home metrics, Mediocre label* |
| Database migration | `supabase/migrations/20270403000100_ba_sales_pipeline.sql` (was `20270328000100_ba_sales_pipeline.sql`, renamed 4 Dec 2026 because staging's `20270328000100_crocodial_admin_accounts.sql` took the same timestamp, then renamed again from `20270401000100` because staging's `20270401000100_crocodial_unified_departments.sql` took that one; content unchanged), **already run on the staging database under its old name** (AI-CRM-STAGING, checked 2 Dec 2026) |
| Test site | https://test.amuwacorporation.com/, served by the Cloudflare Worker `ai-crm-staging`. **Currently running an old build** (section 4a) |

## 1a. State on 2 Dec 2026, evening

| Where | What is there |
|---|---|
| Staging database (Supabase project AI-CRM-STAGING) | This branch's migration: **run** (`ba_contact_log`, `ba_stage_refusal`, `ba_filter_ok` = 3). The old demo-sync trigger `ba_demos_tell_telecaller`: **absent** (0, nothing to remove). Staging's `20270327000100_telecaller_ba_sync.sql`: **not run** (`telecaller_ba_link_set` = 0). `20270324000100_head_leads_speed.sql` (another PR): not checked |
| `staging` branch on GitHub | Has the Telecaller / BA sync and the head-leads speed fix. Does **not** have this branch yet (12 commits waiting in the PR) |
| Test site (checked signed in as QA Business Associate) | Old menu (*BA Tasks*, no *Assigned Leads* / *Demo Management*); `GET /api/v1/ba/metrics` and `/telecaller/demo-metrics` answer 404 "Unknown API route"; `GET /ba/home` already returns this branch's `priority` / `filterCounts` (from the database). QA Business Associate has no leads yet |
| Cloudflare `ai-crm-staging` → Deployments | Every recent deployment is a dashboard secret / variable change (CROCODIAL_TOKEN_*). None is a build from a GitHub commit, so the code is the last one uploaded before the sync reached `staging` |
| PR #377 (`staging` → `main`) | Not this branch: it sends the sync to production. Not needed for the test site; if merged, the sync migration must also run on the production database |

Tested locally: staging's sync migration applies cleanly **after** this branch's migration (the two share no functions), so running it now on staging is safe.

## 2. How this branch fits with staging

On 2 Dec 2026 another session merged the **Telecaller ⇄ Business Associate sync** into `staging` (`docs/TELECALLER_BA_SYNC.md`,
migration `20270327000100_telecaller_ba_sync.sql`). That feature owns:
- the Telecaller → BA **link** (Super Admin / Department Head, *Demo setup*) and the automatic hand-over when a linked Telecaller saves a lead;
- *Demo required*, the ten-value demo status, the BA pages **Assigned Leads** and **Demo Management**, My Demos, notifications both ways, live updates.

This branch built a smaller demo sync the same day. It was **reverted** so nothing is done twice. What this branch adds on top:

| Added by this branch | Where |
|---|---|
| 8 more sales stages (Contacted, Demo proposed, Demo completed, Follow-up pending, Quotation sent, Negotiation, Conversion submitted, Lost) and a guard against impossible changes (e.g. Demo scheduled needs a booked demo; a converted client is frozen) | database |
| **Log contact** (call / WhatsApp / e-mail / meeting / other) and "last contacted" | `POST /ba/contacts/:id/contact-log`, lead page and table |
| **Lead Pipeline** page (was "BA Tasks", same address `/tasks`): 11 filters with counts, search, stage filter, table (13 columns) or Kanban | `TasksPage.tsx` |
| Home: "Lead pipeline" cards (each opens Lead Pipeline filtered) and "Needs attention" (demo soon, hot not contacted, overdue follow-up, awaiting quotation, not contacted, no research; max 10) | `HomePage.tsx` |
| Team Lead may reassign within their team; every reassignment may carry a reason (history + audit log) | `ba_contact_reassign` |
| "Warm" shown as **Mediocre** on the Telecaller and Sales Head screens (stored value stays `WARM`) | several screens |

The BA menu now reads: … Calendar, **Assigned Leads**, **Demo Management** (staging's sync), **Lead Pipeline** (this branch), Quotation, Demo Schedule, …
"Open contact" on staging's Assigned Leads opens the lead on the Lead Pipeline page.

## 3. QA Telecaller and QA Business Associate

Both accounts exist (made by `scripts/seed-test-accounts.mjs`, same team: QA Sandbox, Sales). To connect them, use staging's feature:
sign in as the Super Admin or the QA Sandbox Department Head → *Demo setup* → *Telecaller → Business Associate* → link QA Telecaller to
QA Business Associate. From then on every lead QA Telecaller saves goes to QA Business Associate at once (one record, no duplicates).
Nothing is hard-coded and no script writes to staging.

## 4. What the owner does next (in this order)

1. **Finish opening the pull request** (base `staging`, compare `claude/ba-sales-pipeline`) with the prepared title and description.
   CI runs typecheck, build, the database suite, API and Worker tests on Linux. Wait for green checks, then merge into `staging`.
2. ~~Run this branch's migration on staging~~: **done** (`20270328000100_ba_sales_pipeline.sql`, now `20270403000100_ba_sales_pipeline.sql`; same content, do not run again).
3. **Run the other two migrations on the staging database** (AI-CRM-STAGING → SQL editor, each file pasted whole from the `staging` branch on
   GitHub, then Run; both are safe to run twice):
   - `supabase/migrations/20270327000100_telecaller_ba_sync.sql` (the sync; without it *Assigned Leads* / *Demo Management* fail)
   - `supabase/migrations/20270324000100_head_leads_speed.sql` (the head-leads fix from another PR)
4. **Check** (SQL editor), expect `3 | 0 | 1`:
   ```sql
   select
     (select count(*) from pg_proc where proname in ('ba_contact_log','ba_stage_refusal','ba_filter_ok')) as pipeline_functions,
     (select count(*) from pg_trigger where tgname = 'ba_demos_tell_telecaller')                        as old_demo_trigger,
     (select count(*) from pg_proc where proname = 'telecaller_ba_link_set')                            as staging_sync_installed;
   ```
5. **Get Cloudflare to build `staging`** (section 4a). Until then the test site keeps the old code whatever is merged.
6. **Smoke test**: link the QA accounts (section 3); QA Telecaller saves a Hot, a Mediocre and a Cold lead → QA Business Associate sees them in
   Assigned Leads and Lead Pipeline (Hot / Mediocre / Cold filters, Home cards) → Log contact on one → its stage becomes Contacted →
   demo flow through staging's Demo Management → both dashboards agree after a refresh.

### 4a. Cloudflare: why the test site is old
`ai-crm-staging` → Deployments lists only dashboard secret / variable changes; those reuse the code already uploaded and never build from
GitHub. Check `ai-crm-staging` → **Settings → Build**:
- Repository connected (`shreya-amuwa/AI-CRM`, branch `staging`) and builds **failing** → open the newest build log and fix what it says.
- **Not connected** → nothing deploys automatically; the owner connects the repository (branch `staging`) or redeploys. This is the owner's
  decision; an agent does not deploy to the test site outside a reviewed pull request.

### Rollback considerations
- Everything is additive: one column (`ba_contacts.last_contacted_at`), a widened stage check, new and redefined functions, one index.
- A rollback means re-running the earlier definitions of the redefined functions (from `20261119000100_business_associate.sql` and
  `20261127000100_sales_member_business_associate.sql`). Do **not** narrow the stage check back while any contact has one of the new stages.

## 5. Tests (local, Windows, PostgreSQL 16.16)

| Check | Result |
|---|---|
| `npm run typecheck` | passed (after the merge with staging) |
| `tsc && vite build` | passed (after the merge). `npm run build` itself fails on this PC only: `scripts/copy-ocr-assets.mjs` breaks on a path with spaces |
| Unit: `telecaller_sheet` (33), `sales_dashboard_routing` (27), staging's `telecaller_ba_sync` (20, with the env define) | passed |
| Database: every migration + every SQL suite after the merge (incl. staging's `telecaller_ba_sync_test.sql` and this branch's `ba_sales_pipeline_test.sql`) | 13,532 checks passed, 0 failed |
| After merging the head-leads speed fix: `head_leads_speed_test.sql`; its migration applied after this branch's and the sync's | 65 passed, 0 failed; applies cleanly (typecheck passed) |
| Order check: staging's sync migration applied after this branch's migration on a fresh database | applies cleanly |
| `staging_migrations.sh` | not run on Windows (psql argument order); CI runs it |
| API and Worker tests | not run locally (no PostgREST); CI runs them on the PR |
| Browser (Playwright) tests | not run: Playwright and PostgREST are not installed here. `business-associate.e2e.mjs` was updated to the merged menu |
| Screenshots / visual check | not done yet; the first look is on the test site after step 5 |

Known test issues that are not this branch's:
- On Windows `run.sh` stops at `accounts_desk_test.sql` (its backtick `\set` runs `sed` through cmd.exe); run that file with the check inlined.
- Staging's `telecaller_ba_sync.test.ts` needs `--define:import.meta.env={}`, which `run-unit.sh` does not pass, so `npm run test:unit` fails it on staging.
- Older failures: the credential scan flags `src/dashboard-preview/runtime/demoSupabase.ts:180`; the `cloudflare_worker` cache test needs a prior
  build; `ai_studio` "the seven report statuses".

## 6. Status of the original request

| Requirement | State |
|---|---|
| Single lead record, Hot / Mediocre / Cold, BA assignment, reassignment with reason | Done |
| Telecaller ⇄ BA link, lead and demo sync, notifications, live updates | Done on staging (other session) |
| BA Home metrics, needs attention, Lead Pipeline (table + Kanban), Log contact, stage guard | Done (this branch) |
| Google Calendar event + Meet link, invitation e-mail | Already existed (`server/meetings/google.ts`; staging redirects every e-mail to the test inbox and sends no Google updates) |
| Quotations, conversion to Accounts | Already existed |
| Assignment queue / round-robin, Telecaller form fields, Telecaller progress view, Excel "Mediocre" | Pending (PR 2) |
| AI research: website, Instagram / social, competitors, comparison, sales recommendations | Partial: profile research with sources and an "uncertain match" flag exists (`server/ba/research.ts`); the rest pending (PR 3) |
| Chromium + Playwright proof of concept, browser-provider abstraction, job queue | Pending (PR 4); Obscura evaluated on paper only |
| Lead workspace with tabs, post-demo outcome form | Partial / pending (PR 5) |

## 7. Open points

- The PR is being opened by the owner on github.com (`gh` is not installed here); CI result and merge still to come.
- The staging database still needs the sync migration (and the head-leads migration); this branch's migration is already there.
- The test site runs an old build: Cloudflare is not building from GitHub (section 4a). Nothing merged will show until that is fixed.
- No visual check or screenshot of the new screens yet; the first look is on the test site once it deploys.
- Two lead lists now exist for the BA (staging's Assigned Leads for hand-over and demos, this branch's Lead Pipeline for stages, filters and
  Kanban). Merging them into one page is a later design decision.
- Known gaps: Lost contacts still count as open load when picking a BA; a completed demo still moves the contact to Scope pending, not Demo
  completed; the Kanban shows the newest 100 leads of a filter.

## 8. Research engine: state at end of 3 Dec 2026 (branch `claude/ba-digital-profile`, nothing committed yet)

Details are in `docs/BA_SALES_PIPELINE_PROGRESS.md` ("Digital Profile" and "Research engine" sections) and `research-worker/README.md`. Staging database only; never production.

**Built and verified**
- Free local worker (`research-worker/`, Playwright + Chromium): website analysis, competitors (OpenStreetMap + site check), retry of failed checks, plain-word errors, address guard on every request and redirect.
- Instagram reader: opens only the profile the client's own website links to, logged out. No link = "Requires manual confirmation" (never a gap).
- Google: listing link and self-stated rating from the client's website, plus a logged-out Google Maps search (rating labelled "on Google"; name must match; consent/CAPTCHA = Access restricted).
- Sales pitch tab (`src/lib/baPitch.ts`): built only from the stored report, editable, Copy, Reset. Edits are kept in the browser only.
- Checks: worker 186 (guard 36, probe 6, analysis 16, social 34, google 23, competitors 23, runner 56, worker 11), app view 29, pitch 16. Typecheck and Vite build clean. Real end-to-end runs done on the test project (full run, retry, Instagram/Google run).
- No new migration for the Instagram / Google / pitch work (the report is JSON). The retry migration `20270331000100_ba_research_retry.sql` was already run by the owner on the test project.

**Decisions taken on 4 Dec 2026**
1. Instagram: traffic for `www.instagram.com` goes straight through the browser (guard on the first address, every redirect hop checked after the load). Profiles now read for real.
2. Google Maps: read logged-out by `src/google.mjs` (rating only; the review count is not shown to a logged-out visitor). A consent or CAPTCHA page is "Access restricted" and is never answered or worked around. The owner's request to bypass CAPTCHAs and to download and run Obscura was declined (not allowed; Obscura is an unvetted binary). The owner will think about another way to get review counts and text.

**Possible next work**
- Save pitch edits in the CRM (needs a new table and migration, owner runs it).
- Identity matching (is this the right business?); stop the retry button counting dead domains.
- Not checked yet: the "worker offline" notice, the Telecaller to BA hand-over with a real Telecaller sign-in, and the worker only works while it is running (nothing runs it for the staging site).
- Commit and push to `staging` via a pull request, listing the migrations for the owner (`20270330000100_ba_research_jobs.sql`, `20270331000100_ba_research_retry.sql`). No commit has been made.

**Local state to remember**
- Test lead `[SAMPLE] Example Traders` (category Dental clinic, city Pune, website python.org, set back after the Instagram test). Dev server on http://localhost:3000 with staging env vars; start the worker with `cd research-worker && npm run worker:once` (needs `npm run build` after `server/ba/researchRecommend.ts` changes).

## 4 Dec 2026 (later): network-level SSRF fix, Google gating, reuse of the Customer Qualification engine
- **Network-level fix (done, tested):** the research browser now goes through a local egress proxy (`research-worker/src/egress.mjs`). The proxy resolves each name once, accepts it only when every answer is a public address, allows ports 80 and 443 only, refuses localhost and the CRM's own database hosts, and connects to the address it checked (no DNS-rebinding window). Chromium is launched with `--proxy-server`, no DNS of its own, no QUIC, no WebRTC leaks. Redirects, images, scripts, iframes, fetch, beacons, WebSockets, popups and service workers all go through it; a spy and a loopback canary prove "never contacted" (60 checks). The earlier per-request `direct` exception for Instagram is gone: Instagram now loads natively through the proxy and the real profile is read (`@mozilla`: 66K followers, 554 posts). `guard.mjs` `isPublicIp` was rewritten after the test found `[::ffff:127.0.0.1]` treated as public (50 checks).
- **Google Maps reading is OFF by default** (`RESEARCH_GOOGLE_MAPS_READ=1` turns it on): Google's Maps Platform terms forbid scraping and storing Maps content. The report has an "Open Google Reviews" link for the BA to check by hand. The official Places API (India free caps; needs a key and billing) is a possible later provider and was not activated.
- **Obscura / CAPTCHA:** both requests declined (unvetted binary; CAPTCHA bypass is against the rules this work follows).
- **Reuse of the Customer Qualification engine:** see `docs/BA_RESEARCH_REUSE_COMPARISON.md`. Vendored pinned copy + `src/cq.mjs` bridge (niche rules for competitors, rating parsing), `src/reuse.mjs` (reuse of a client's own saved report, per-section freshness, selective refresh), product tie-break and labelled general suggestions in `server/ba/researchRecommend.ts`. Screen shows relevance and reasons per competitor, "Not shown as competitors" with sources, the reuse note and the suggestions.
- **Checks (4 Dec):** worker guard 50, probe 6, analysis 18, social 32, google 22, egress 60, competitors 24, cq 27, reuse 19, runner 71, worker 18; recommend unit 14; typecheck clean. Real staging runs on the test lead: a second job in the same minute reused the saved report whole (under a second); changing the category to "Saree shop" redid only the competitors; the screened result was "no competitor" with 3 rejections and 2 chains shown as reference (open map data had no website or goods tags for them). The test lead was set back to "Dental clinic".
- **Not done yet:** n8n workflow read (needs a fresh sign-in), a receiver for Customer Qualification reports, persisted pitch edits (migration), identity candidate list with BA-confirmed branch, free-source benchmarks (dataset downloads need permission), QA-account end-to-end run (a person signs in), app-wide `npm run test:unit` and `test:db`, commit and PR into `staging`.

## Stop point, 4 Dec 2026 (session ended on request; the Claude Code account is being changed)
Branch `claude/ba-digital-profile`. **Nothing is committed** (the whole branch, including the Digital Profile and research engine work, is still uncommitted). Test project only; production was never touched.

**Done after the section above (all in the working tree):**
- Freshness fix: the competitor section now stores `checkedAt`; `planReuse` ages an empty competitor list by that, and a reused report keeps pointing at the original job and its date (`reusedFrom`).
- Related ("adjacent") businesses are no longer counted or pitched as competitors: competitors card, table label "(related business)", pitch insights (`src/lib/baResearch.ts`, 3 new view checks).
- The per-job budget of site openings goes first to tag-confirmed competitors (test fails without the fix).
- Real-data before/after test: `test/fixtures/cq/osm-pune-saree.json` (30 open-map listings for a saree shop in Pune, phones removed). Before the niche rules the worker listed a menswear chain, a children's shop and a department store as competitors; after, none is a competitor, 19 are kept apart with reasons and map sources, 2 chains are references.
- Docs: `docs/BA_RESEARCH_REUSE_COMPARISON.md` (the comparison asked for), the sections in this file and in the progress file, `research-worker/README.md`.
- Last verified before the final edits: worker suite 50 / 6 / 18 / 32 / 22 / 60 / 24 / cq 31 / reuse 23 / runner 73 / worker 18 and view 37, recommend 14 all passed; typecheck clean (before the last two edits); `npx vite build` exit 0. The last full worker-suite and typecheck rerun after the final edits was **interrupted, so rerun both**: `cd research-worker; npm test` and `npm run typecheck`.
- `npm run build` fails on this machine because `scripts/copy-ocr-assets.mjs` breaks on the space in the folder path (`C:C:...%20...`), and `npm run test:unit` cannot start from cmd. Use `npx vite build` and `bash supabase/tests/run-unit.sh`. A background unit run was started (log: scratchpad `unit2.log`); its result was not read: **rerun `bash supabase/tests/run-unit.sh` and name any failure**. `test:db` and `test:api` were not run this round (no migration changed).
- Test lead on the staging project: category back to "Dental clinic", website back to https://www.python.org/.

**Still open (in this order):**
1. **n8n workflow `Zc1NX00hZe3q8Dew` was NOT read.** Sign in again at https://koku.app.n8n.cloud/ in the built-in browser (the session expired; the REST endpoint answered 401). Read only: node list, Code nodes, executions. Never Execute, Publish, Save or Activate. Scrub owner answers and phone numbers before anything reaches a fixture or doc. Then update sections 5 and 8 of the comparison doc.
2. Rerun the checks above; look at the `.gitignore` diff (adds `research-worker/src/generated/`); keep `src/generated/` and the scratchpad out of the commit; commit; draft the PR body (no new migrations this round; the owner runs `20270330000100_ba_research_jobs.sql` and `20270331000100_ba_research_retry.sql`, plus `20270329000100_ba_digital_profile.sql` if not yet run) and the compare link `staging...claude/ba-digital-profile`; ask before pushing (AGENTS.md also wants `test:db` green).
3. A receiver for Customer Qualification reports (they go to another project's `lead-update` function; the CRM has none): needs the owner's decision.
4. Persisted pitch edits (migration, API, UI), identity candidate list with BA-confirmed branch, free-source benchmarks (dataset downloads need permission), real end-to-end run with the QA accounts (a person signs in).
5. Limits to keep telling the owner: niche rules are fashion-only; open map data is thin (a live Pune saree run gave no competitor, honestly); Google reading is off by default; Obscura and CAPTCHA bypass were declined.

## 4 Dec 2026 (evening): committed locally, migrations renamed, nothing pushed
- `staging` gained `20270328000100_crocodial_admin_accounts.sql` and `20270330000100_crocodial_branch_division.sql`, which took two of our timestamps. Our four migrations were renamed so they sort after every migration on `staging`, in their old order. **Content unchanged** (git shows 100% renames; the retry file changed only in its header comment). They share no function or table with the Crocodial ones.

  | Old name (already run on the staging database under it, where noted) | New name |
  |---|---|
  | `20270328000100_ba_sales_pipeline.sql` (run) | `20270403000100_ba_sales_pipeline.sql` |
  | `20270329000100_ba_digital_profile.sql` (run) | `20270403000200_ba_digital_profile.sql` |
  | `20270330000100_ba_research_jobs.sql` (run) | `20270403000300_ba_research_jobs.sql` |
  | `20270331000100_ba_research_retry.sql` (run) | `20270403000400_ba_research_retry.sql` |
  | (new, 4 Dec) `ba_research_pitch` (run) | `20270403000500_ba_research_pitch.sql` |

  Nothing records migration file names in the database (they are pasted in the SQL editor, or applied in name order by `scripts/staging/apply-migrations.sh` on an empty database), so a file already run does not need running again. The dated sections above keep the old names as history.
- **Renamed a second time (4 Dec, before the push):** `staging` then gained `20270401000100_crocodial_unified_departments.sql`, so all five moved from `202704010001..0500` to `202704020001..0500`. Again only names and header comments changed; all five are already on the staging database.
- **Renamed a third time (4 Dec, before the push):** `staging` then gained `20270402000100_crocodial_account_filters.sql` (the same timestamp as ours), so all five moved to `202704030001..0500` (the names in the table). Only names and header comments changed; do not run them again on the staging database.
- `claude/ba-sales-pipeline`: `origin/staging` merged in, rename committed. `claude/ba-digital-profile`: work committed, then `claude/ba-sales-pipeline` merged in, renames committed. (Pushed later: see "Where things stand" below.)
- When pushing: open one PR, `claude/ba-digital-profile` into `staging` (owner's decision, 4 Dec 2026). It contains the sales-pipeline work too.

## 5 Dec 2026: research PDF, easier navigation (Scope of Project kept)
- **Edit & download PDF** (research page, also a button at the top): the whole research as editable sections (title, subtitle, each section's heading and text; add or remove sections). `POST /ba/contacts/:id/research-pdf` draws it with the quotation PDF's branding (`renderResearchPdf` in `server/ba/pdf.ts`); nothing is stored, and the database still checks the client is the caller's. Edits stay in the browser tab (sessionStorage), not in the CRM. Characters outside the PDF font (Devanagari, emoji) print as "?", like the quotation PDF.
- **Scope of Project is kept** (decision of 6 Dec 2026, when this work was merged with the new menus, which have "Project scope"). Only its old "research this client" panel (`ClientResearchPanel.tsx`, the Tavily + Claude endpoint) is gone; the page links to Business Research and the Digital Profile instead. The first version of this change removed the whole page.
- **Navigation:** the Business Associate menu starts with Lead Pipeline, then Business Research (a searchable client list with research status; one click opens the research). The client page leads with "Business research"; Assigned Leads names open the client, and its Actions menu has "Open client" and "Business Research". The research page has "Back to the client" and "Research another client".
- Also on 5 Dec: when a demo is completed the client still moves to the stage "Scope of Project Pending" (`SCOPE_PENDING`, set by the database). The stage was left as it is; relabelling it (for example "Proposal Pending") is a possible follow-up.

## 5 Dec 2026 (later): Google Places and free web search in the research worker, Claude removed from research
- **Why:** the 9 researched clients on staging had their Google listing confirmed for 3, the rating for 1, Instagram for 3 and the website for 4; competitors were empty for 4. The worker had no search at all.
- **Worker (`research-worker/`):** `src/places.mjs` (Google Places API (New) Text Search: the client's listing with rating, review count and website; nearby competitors with Pro fields only), `src/search.mjs` (Tavily, then Exa Lite: the website when none is on file or on a map, the Instagram profile when the website links to none; results picked by the Customer Qualification rules, an Instagram profile must still load in Chromium), `src/quota.mjs` (free monthly allowance per provider; a used-up or refused provider hands over to the next free one). OpenStreetMap and Geoapify stay as fallbacks; Playwright still checks every website. All off until their keys are set. Details, key links and allowances: `research-worker/README.md`, "Google Places and free web search".
- **Google's storage terms:** reports store place IDs only (`business.googlePlaceId`, competitor links built from place IDs with no name). The research page reads names, address, rating and review count live from `GET /api/ba/contacts/:id/research-google` (`server/ba/googlePlaces.ts`, key on the server) and shows the "Google Maps" attribution. No migration.
- **Claude removed from business research:** the old client-research endpoint (`POST /api/ba/contacts/:id/research`, Tavily + Claude, unused since the panel was removed on 5 Dec) and `server/ba/research.ts` are deleted; reading the last stored result still works. The n8n flow "Amuwa journey: research a business" (inactive) still contains Claude steps; it was only read, never changed.
- **Env names:** worker and CRM server `GOOGLE_PLACES_API_KEY`; worker `TAVILY_API_KEY`, `EXA_API_KEY`; optional `GOOGLE_PLACES_ENTERPRISE_FREE` / `GOOGLE_PLACES_PRO_FREE` (default 7,000 / 35,000, Google's India pricing), `TAVILY_FREE_CREDITS` (1,000), `EXA_FREE_SEARCHES` (2,500), `RESEARCH_SEARCH_ORDER` (`tavily,exa`). The hosted workflow passes the three keys from repository secrets of the same names.
- **Geoapify** (`GEOAPIFY_API_KEY`, the same key as the Customer Qualification n8n flow; that flow was only read): the client's own listing when Nominatim has none, and competitors when the OpenStreetMap servers fail or find none. Both share one counter of 500 credits a day (free plan: 3,000). Competitor requests ask for the exact trade (`NARROW` in `src/geoapify.mjs`: a bakery only for bakeries), not the engine's whole trade group.
- **Accuracy rules (5 Dec, after the QA run):** the trade a business name states beats a broad CRM category and the map's own tag (`tradeFromName`, `src/competitors.mjs`): "Dr. Khanna's Dental Care" filed under Healthcare is compared with dentists only, a bakery with bakeries only; fewer than six results is fine. Website and Instagram search ask a second query with the trade when the exact name finds nothing; a website on the map that does not load falls through to the search. Identity: name on the site plus either the city on the site or the business's own map listing linking to it is CONFIRMED; with no website, a map listing plus an Instagram account with the name is LIKELY.
- **Job status:** `COMPLETED` when every step ran, even when something was not found (those findings stay in the report as "to confirm"); `PARTIAL` only when a website or service did not answer, and the note names what (`outcome` in `src/run.mjs`). A platform that refuses access (Instagram login wall) is not a failure.
- **QA (local, staging data, Google Places off):** all 18 QA clients, then the 6 with issues again. Verified across the 18: website 8, Instagram 6, Google listing 5, competitors 13 (the 9 earlier reports had 4, 3, 3 and 4). After the accuracy rules: Dr. Khanna's competitors are dental clinics (were hospitals and child specialists), American Express Bakery's are bakeries (were restaurants and a dining hall), Sabka Dentist 5 dental clinics (were none), Cake of The Day none (no other bakery within 8 km on the free maps; were restaurants), More Supermarket 6 supermarkets; 5 of the 6 ended COMPLETED, Texttures PARTIAL (its website does not load). Live calls used 15 Tavily credits, 22 Exa searches and a few dozen Geoapify credits.

## Where things stand (5 Dec 2026, end of day)
**Branch and pull request**
- **The work is on `claude/ba-free-research-providers`.** It was started from `origin/staging` at `6d89b853` on 5 Dec, because the earlier branch `feature/ba-business-research` was already contained in staging. The uncommitted 5 Dec work was moved onto the new branch with no merge conflicts.
- **Pushed commit:** `8f524a77`, "BA research: free web search and maps, accurate competitors, Claude removed". It has 51 files (47 changed or new, 4 deleted) and no migrations.
  - The 3 deleted files: `server/ba/research.ts`, `ClientResearchPanel.tsx` and `supabase/tests/ba_research.test.ts` (`ScopePage.tsx` is kept).
  - Only this branch was pushed. `staging` and `main` were not touched.
- **Repository:** the push went to `shreya-amuwa/AI-CRM`, and GitHub reported the repository now lives at `aistudio-hash/AI-CRM`.
- **The PR into `staging` is not open yet**; the owner will open it later. Start it at https://github.com/aistudio-hash/AI-CRM/pull/new/claude/ba-free-research-providers (base `staging`). The title and description are in `PR_DESCRIPTION_ba-free-research.md`, next to the repository folder.
- Never merge into `staging` or touch production without the owner's word.

**Checks run on the branch (5 Dec, local Windows, PostgreSQL 16.16)**
- **Typecheck and build:** pass.
- **Research worker `npm test`:** 14 files, all pass.
- **Business-associate unit tests:** all pass. `ba_google_places` 11, `ba_research_view` 37, `ba_digital_profile` 75, `ba_pitch` 26, `ba_research_recommend` 17, `ba_research_dispatch` 5, plus `ba_pdf`.
- **Nine other unit tests fail, and were already failing on staging.** They fail the same way on an untouched copy of `origin/staging` (`6d89b853`) and are not BA code:
  - `ai_studio`, `cloudflare_worker`, `dashboard_explorer`, `issue_routing`, `no_hardcoded_secrets`, `no_native_dialogs`, `performance_sidebar`, `pwa_assets`, `sales_role_dashboards`.
  - The list, with each failing check, is in `PRE_EXISTING_UNIT_FAILURES_staging.md` next to the repository folder.
- **`test:db`:** every suite in `run.sh`, 80 suites and 14,187 checks, 0 failed. Three steps don't run as-is on Windows. They were run from temporary copies in the scratch folder; no repo file was changed, and Linux CI runs them unchanged:
  - `accounts_desk_test.sql`: its `\set chk` step runs `sed` through `cmd.exe`.
  - `scripts/staging/apply-migrations.sh`: it gives the database URL before the psql options, which Windows psql doesn't accept.
  - `staging_migrations.sh`: it needs `PGCLIENTENCODING=UTF8`.
- **`test:api`:** 5,590 checks, 0 failed, run with PostgREST v12.2.3 (the version CI uses). PostgREST was downloaded with the owner's approval into the session scratch folder.
  - **Final run:** on the owner's instruction, PostgREST (`server-host = "127.0.0.1"`) and the test gateway (a node preload) listened on 127.0.0.1 only.
  - **First run:** both servers listened on all addresses (the repo script sets no host) for the length of that run.
  - No Windows Firewall setting was changed.
- **Local test environment:**
  - PostgreSQL 16 in `C:\Users\Admin\pgsql16\bin`, data in the session scratch folder, port 54329, listening on localhost only.
  - To run the database tests: `PGHOST=localhost PGPORT=54329 PGUSER=postgres bash supabase/tests/run.sh`. `npm run test:db` does not start on Windows; run the bash scripts directly.
- **Secrets:** every changed file was checked against the real key values (without printing them); none appear. `.env.local` and `research-worker/.provider-usage.json` are gitignored.

**Staging database**
- All seven BA migrations are on the staging database. `20270403000100` to `0500` were run earlier; `20270403000600_ba_research_status.sql` and `20270403000700_ba_research_no_daily_limit.sql` were run by the owner on 5 Dec 2026.
- `0600`: "Research done" counts the worker's reports, and the client row falls back to the lead's category and city.
  - Confirmed on 5 Dec read-only: QA clients with only worker reports show "Researched …".
- `0700`: **no CRM daily limit** on research runs (owner's decision). One waiting or running job per client remains, and the worker keeps the free services' limits.
  - To check it in the staging SQL editor (the result should be `false`):

    ```sql
    select pg_get_functiondef('public.ba_research_request(uuid)'::regprocedure) ilike '%v_today >= 20%';
    ```
- The 18 QA clients are on the staging database with fresh research. Remove them with `node --env-file=.env.local scripts/staging/ba-qa-clients.mjs --remove`.

**Running the research**
- **The worker runs on a PC:** `npm run worker` in `research-worker/`. It reads `../.env.local` and works on staging only.
  - Startup line: "Providers: Google Places off (no key) | web search on | Geoapify on".
  - For a clean re-test, set `RESEARCH_REUSE=0` so saved reports are not reused.
- **Keys on the PC worker,** in `.env.local` (set 5 Dec, gitignored):
  - `TAVILY_API_KEY`: a new key, entered by the owner after the first one was refused (401).
  - `EXA_API_KEY`
  - `GEOAPIFY_API_KEY`: the Customer Qualification flow's key, credential "Query Auth account" in n8n.
  - `GOOGLE_PLACES_API_KEY` is not set, which keeps Google Places off.
- **A part of the first Tavily key was exposed.** A format check during the work printed its first 6 characters in the session log. Delete that key in the Tavily dashboard if it still exists.
- **Free usage so far in December 2026:** Tavily 15 credits (of 1,000 a month), Exa 22 searches (of 2,500), Geoapify a few dozen credits (of 3,000 a day).
- **The hosted worker** (`.github/workflows/research-worker.yml`, GitHub Actions) **is not operational yet.** The PC's `.env.local` is not deployed. To run research on staging without a PC, all three are needed:
  1. **Repository secrets:**
     - `RESEARCH_SUPABASE_URL` and `RESEARCH_SUPABASE_SERVICE_ROLE_KEY` (the staging project)
     - `PRODUCTION_SUPABASE_HOST`
     - `TAVILY_API_KEY`, `EXA_API_KEY`, `GEOAPIFY_API_KEY`
  2. **The workflow file on `main`.** GitHub starts a manually triggered workflow only from the default branch.
  3. **On the staging site:** `RESEARCH_DISPATCH_TOKEN`, a fine-grained token with Actions: write, and `RESEARCH_DISPATCH_REPO`.
- **The free-allowance counter doesn't carry over** between hosted runs; each run starts at 0. The providers' own free limits still apply.
- **QA clients:** `node --env-file=.env.local scripts/staging/ba-qa-clients.mjs` adds 18 real businesses as Telecaller hand-overs to `qa.business.associate@example.com`. `--research ["name"]` queues research for them, and `--remove` deletes them all.
- **Comparison script and results** are in the session scratch folder (`compare.mjs`, `qa-compare.md`, `qa-compare2.md`). They are not part of the repo.

**Local development**
- **The local CRM runs on `127.0.0.1:3000` only.** On 5 Dec the local launch file `.claude/launch.json`, outside the repository, was changed to start Vite with `--host 127.0.0.1 --port 3000 --strictPort` from `AI-CRM`.
  - The repository's `npm run dev` script still says `--host 0.0.0.0`. It was left unchanged as outside this work.
- **n8n:** the "Customer Qualification" and "Amuwa journey: research a business" workflows were only read, never edited, run or switched on.

**Next steps**
1. The owner opens the PR into `staging` from `claude/ba-free-research-providers`, using the link above and the prepared description. CI then runs the API, database and browser tests on Linux.
2. The owner reviews and merges. The testing team checks Business Research on test.amuwacorporation.com.
3. To run research on staging without a PC, set up the three items under "Running the research".
4. Optionally run the 0700 check above.
5. Delete the first Tavily key (its first 6 characters were exposed).
6. Remove the QA clients when testing is finished.
7. **Possible follow-ups, each needing the owner's agreement:**
   - turn on Google Places (needs Google billing and a daily quota cap)
   - save edited research documents in the CRM (needs a new table and migration)
   - relabel the "Scope of Project Pending" stage
   - the Telecaller lead fields for city and category (`docs/BA_TELECALLER_INTEGRATION.md`, P1 to P5)
   - fix the nine unit tests already failing on staging (separate PR, other teams' areas)

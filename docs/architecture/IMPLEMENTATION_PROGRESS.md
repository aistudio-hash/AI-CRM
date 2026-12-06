# Implementation progress

The running log of the architecture, performance and security initiative, so a later session can continue without re-deriving
decisions. Update it with every pull request of the initiative. Never put a secret in it.

Documents: `ARCHITECTURE_AUDIT.md` (findings and issue ids), `PERFORMANCE_BASELINE.md` (measurements),
`OPTIMISATION_ROADMAP.md` (target and order), `SELF_HOSTED_SUPABASE_OPERATIONS.md` (server). How to work in this
repository: `AGENTS.md` and `docs/engineering/README.md`. Decisions: `decisions/`.

## Current state (update this section first when stopping or handing over)

*Last updated: 6 December 2026, batch 10 (the chat lists, DB-11).*

| | |
| --- | --- |
| Task in hand | Batch 10 (the staff list of client chats and the review list, DB-11) is in a pull request into `staging`. CI: the runner is on hold until the owner has spoken to the MD (`CI_AND_TESTING_ARCHITECTURE.md` §15); `ci.yml` stays on GitHub's runners while `CI_RUNS_ON` is not set |
| Branch / pull request | `claude/inspiring-ride-1gmlrb` → `staging` (batch 10; see the pull request list on GitHub for its number and state) |
| Merged so far | #412 (batch 1), #413 (batch 2), #414 (batch 3), #415 (batch 4), #416 (batch 5, knowledge transfer), #417 (batch 6), #419 (batch 7), #420 (CI audit, test-database guard, runner-ready workflow), #423 (batch 8), #448 (batch 9) |
| Waiting on the owner | (0) **Backups: the nightly backup workflow has never taken a backup** (its secrets are not set; every run skips the dump and reports success). (1) GitHub Actions minutes are used up: on hold until the owner has spoken to the MD: choose the runner's machine (a separate server, which needs a quote, or the Windows computer with WSL2), install and register it (`docs/engineering/SELF_HOSTED_RUNNER.md`), then set the repository variable `CI_RUNS_ON`; optional GitHub Pro for branch protection (`CI_AND_TESTING_ARCHITECTURE.md` §15). (2) Run the eight migrations `20270407000100`, `20270407000200`, `20270408000100`, `20270408000200`, `20270409000100`, `20270410000100`, `20270412000100_chat_unread_summary_set_based` (staging also has another migration at this timestamp, `field_lead_quick_capture_and_ceo_assign`: run both), `20270415000100` (in that order) on the testing database, then production. (3) **Open on purpose, to be closed:** on 6 December 2026 the owner chose to let anyone send leads for now (`WEBHOOK_ALLOW_UNSIGNED=true` on both Workers, set by the owner in Cloudflare) and fix it later. Remind the owner at every hand-over: generate `WEBHOOK_SECRET`, make every sender send it (`X-Webhook-Secret`), set it, then delete `WEBHOOK_ALLOW_UNSIGNED`. (4) Check the Google Apps Script deployment; rotate the two keys in git history. (5) Run the two read-only diagnostics and say where the server is |
| Blocked until then | every server change (Phase 7), the load test on the testing site and the capacity statement (Phase 8), the comparison on live figures (Phase 9) |
| Not blocked: good next tasks | customer search (DB-05); the Crocodial filters of the lead list (DB-03); the 307 KB shell (FE-02); mutation functions that return the row (API-05). Better after the live diagnostics: Crocodial held links (CROC-04) |
| Exact next step | DB-05 (customer search), or another of the "not blocked" tasks; read `docs/engineering/README.md` §1 for what to read; start from the latest `staging` |

How to use this section: `docs/engineering/DEVELOPMENT_WORKFLOW.md` §8.

## Status

| Phase | State |
| --- | --- |
| 0. Safety and environment | **Done** for the repository. Production / staging isolation, backups and server access: **not verified** (no access) |
| 1. Audit and baseline | **Done** from code and a scratch database. Live baseline: **waiting** for the diagnostics |
| 2. High-impact improvements | **Batch 1 merged** (#412); batch 2 below |
| 3. Frontend | Batch 2: pages loaded on demand in six dashboards, shared downloads for tickets and tasks, legacy leads only where shown. Batch 3: Support Member. Batch 6: Team Member and Team Lead. Boot endpoint and the shell not started |
| 4. Backend and database structure | Not started |
| 5. Security hardening | **Code part done** (batch 4). Needs the owner: SEC-01, SEC-03, the webhook secret. Open: `zod`, SEC-07 |
| 6. Crocodial | CROC-01 to CROC-03 fixed, the calls list and the sync status made fast. CROC-04 to CROC-06 not started |
| 7. Server | **Prepared, nothing applied**: settings proposal, compose example, restore drill, backup check. Waiting for the diagnostics and approval |
| 8. Scalability and reliability | **Local load test done**, two scale failures found and fixed. The run on the testing environment and the capacity statement are open |
| 9. Final validation | **Report written** (`FINAL_REPORT.md`) from local evidence. The comparison on live figures is open |

## Batch 1 (pull request into `staging`, December 2026)

### What changed

| Issue | Change | Files |
| --- | --- | --- |
| API-01 | E-mail / WhatsApp dispatch after pipeline writes, welcome e-mails and finance e-mails run after the answer on the Worker. The HR e-mail automation and the finance-mail **retry** still wait, because the person who pressed the button is looking for the result | `server/app.ts` |
| API-04 | Customer detail: owner summary, hand-over info and AI-website onboarding join the parallel batch | `server/services/PipelineService.ts` |
| CROC-01 | The due interval is the setting less 150 s | `server/crocodial/sync.ts` (`dueInterval`) |
| CROC-02 | Two accounts at a time; oldest sync first | `server/crocodial/sync.ts` (`CONNECTION_CONCURRENCY`), migration `20270407000100` |
| CROC-03 | A Refresh never asks for the full re-read | `server/crocodial/sync.ts` |
| DB-01 | `crocodial_ext_calls_lead_recent` created, `crocodial_ext_calls_lead` dropped; the exact duplicate `daily_report_revisions_report_idx` dropped | migration `20270407000100` |
| DB-02 | `croc_calls_search` fast path | migration `20270407000200` |
| SEC-04 | Sign-out forgets the cached leads (storage and memory); the lead list is read after a sign-in without needing a page reload | `src/lib/leadCache.ts`, `src/context/AuthContext.tsx`, `src/context/LeadStoreContext.tsx` |
| FE-01 (step 1) | `useTickets`: reads in two waves instead of four; one load at a time (a burst joins the load in flight); a change to read markers re-reads only the markers | `src/lib/support.ts` |
| FE-04 | `useLatestRequest`: an older answer never replaces a newer one. Applied to Crocodial leads, Team Lead customers, Security & Audit Logs, HR reviews | `src/lib/latestRequest.ts` and the four screens |
| FE-05 | HR reviews: the name box asks after a 300 ms pause instead of on every keystroke | `src/components/hr/reviews/EmployeeReviews.tsx` |
| Tooling | Read-only server and database diagnostics; a 2,000,000-call seed and benchmark | `scripts/ops/contabo-readonly-diagnostics.sh`, `supabase/maintenance/performance_diagnostics.sql`, `scripts/perf/seed-crocodial.sql`, `scripts/perf/bench-crocodial.sh` |

### Migrations for the owner to run (SQL editor; testing database first, then production)

1. `supabase/migrations/20270407000100_crocodial_sync_order_and_index_cleanup.sql`
2. `supabase/migrations/20270407000200_croc_calls_search_fast_path.sql`

Both are safe to run twice, touch no data and change no permission. The code works before they are run. Order between them does not
matter. Rollback is described at the top of each file.

### Tests added

| Test | Checks |
| --- | --- |
| `supabase/tests/crocodial_sync_order_test.sql` | due order, the hourly boundary (old interval skips, new interval is due), who may call `croc_sync_due`, the indexes |
| `supabase/tests/crocodial_calls_fast_path_test.sql` | the previous `croc_calls_search` kept as `test.old_croc_calls_search` and compared with the new one for 7 sorts × 22 filter sets × 2 pages × 4 people (1,232 requests, identical); own-calls-only, masked numbers, exact total, grants |
| `supabase/tests/crocodial_sync.test.ts` (extended) | the interval passed for 60 / 30 / 5 minutes; Refresh passes no full re-read; five accounts, two at a time, one failing |
| `supabase/tests/lead_cache.test.ts` | storage and memory are cleared; sign-out calls it before the session ends |

### Decisions made, and why

- **Work branch**: the session's assigned `claude/inspiring-ride-1gmlrb`, started from `staging` per `AGENTS.md`, instead of the
  `feature/...` name suggested in the brief.
- **Hyperdrive: no.** The Worker makes no direct PostgreSQL connection; there is nothing for it to pool.
- **No new dependency, no data library.** The API client and hooks stay; a 20-line guard hook covers stale answers.
- **`api_session` stays uncached**, as two earlier audits decided: it carries account status and the active department.
- **The calls list keeps an exact total.** An approximate total would be faster for very long periods but changes what the screen
  says; that is a product decision (roadmap §5).
- **Only the one exact duplicate index is dropped.** Three look-alikes differ in sort direction and are kept.
- **SEC-02 (webhook fails open) was not changed in code**: making it refuse would stop inbound leads on a deployment where the secret
  is not set yet. Confirm the secret first.
- **Tag counts (API-02) were not half-fixed.** The right fix is one grouped function with an equivalence test over about 25 filters;
  it is the first item of the next batch.
- **Pre-existing unit-test failures on `staging` were left alone** (TEST-01): they are in areas this change does not touch.

### Checks run for this batch

Recorded in the pull request description (typecheck, build, unit, database, API suites), with results.

## Batch 2 (pull request into `staging`, December 2026)

Batch 1 was merged as #412. Its two migrations still have to be run by the owner (testing database first).

### What changed (code only, **no migration**)

| Issue | Change | Files |
| --- | --- | --- |
| FE-02 | Pages opened from the menu are downloaded when first opened, in six dashboards (Sales Head, Unified, Department Head, Support Lead, Accounts, Telecaller); the Team Lead, Support Member and Team Member dashboards render their pages differently and are not converted yet. The landing page of each dashboard and sections inside a page stay normal imports, so the first screen does not wait twice | `src/lib/lazyPage.tsx`, the dashboards |
| FE-02 | JSZip is fetched when a spreadsheet is first read or written | `src/lib/loadJsZip.ts`, `src/lib/xlsxReader.ts`, `xlsxWorkbook.ts`, `xlsxWriter.ts` |
| FE-01 | Ticket lists and task lists of one tab that ask at the same moment share one download (`useTickets` has 13 call sites, `useWorkTasks` 21). Nothing is kept once the download ends. A reload after the person's own change never reuses a download that started before it | `src/lib/sharedLoad.ts`, `src/lib/support.ts`, `src/lib/workTasks.ts` |
| FE-03 | The legacy lead store reads the latest 100 `crm_leads` and opens its live channel only once a screen that shows them is opened (it was for everybody at sign-in) | `src/context/LeadStoreContext.tsx` |
| API-02 | Tag counts: each count asks for the number only (no row, no joined detail), and the division's teams are looked up once for all tags | `server/repositories/PipelineRepository.ts`, `server/services/PipelineService.ts` |
| API-07 | The server's own Supabase clients have a deadline: 60 s for the service role (`SERVICE_QUERY_TIMEOUT_MS`), 20 s for token checks | `server/db/supabase.ts` |

Measured (build, gzip, total before a landing screen is usable): Sales Head 771 → 524 KB, Unified 737 → 529 KB, Department Head
718 → 488 KB, Support Lead 689 → 510 KB, Accounts 452 → 332 KB, Telecaller 428 → 382 KB. Details in `PERFORMANCE_BASELINE.md` §2.1.

### Tests added

`supabase/tests/shared_load.test.ts` (14 checks: sharing, nothing kept, fresh requests, failures, and that both hooks use it).

### Decisions made, and why

- **API-02 was re-rated from P1 to P2.** The tag counts run only when somebody opens the tag filter, not on every load of the leads
  page, so the cheap fix (count-only queries) was made and the grouped function was not.
- **SEC-09 is not planned**: moving client rate limits to the database would add a round trip to every client request.
- **SEC-12 waits** for a check that Crocodial never redirects in normal use.
- **SEC-05 (Google Calendar connect) was not changed**: the fix alters the OAuth hand-over and cannot be tested here against Google; it
  needs a session on the testing environment with a real Google account.
- **A page's "Loading" line**: a page opened for the first time shows it for the moment its code arrives; the dashboard's frame and menu
  stay. After a release, a tab that still has the old version reloads itself as it already did for other on-demand code
  (`src/lib/chunkReload.ts`).

## Batch 3 (pull request into `staging`, December 2026)

Batches 1 and 2 were merged (#412, #413). The two migrations of batch 1 and the one below are for the owner to run.

### What changed

| Issue | Change | Files |
| --- | --- | --- |
| DB-04 | `croc_sync_status` decides "not attributed" for all records at once instead of running a function per stored call | migration `20270408000100`, test `crocodial_sync_status_fast_test.sql` |
| FE-02 | The Support Member dashboard loads its menu pages on demand (588 → 496 KB gzip before its landing screen) | `src/components/support-member/SupportMemberDashboard.tsx` |
| TEST-02 | CI: the API and Worker suites run in their own job, beside the database suite. The existing job keeps its name in case it is a required check | `.github/workflows/ci.yml` |
| Network | Smart Placement switched on for the **testing** Worker only, to measure whether running the Worker near the database shortens API calls | `wrangler.jsonc` (`env.staging`) |

### Migration for the owner to run

`supabase/migrations/20270408000100_croc_sync_status_set_based.sql` (safe to run twice, no data touched, no permission changed; the
code does not depend on it).

### Decisions made, and why

- **No boot endpoint (FE-03).** Sign-in requests already travel side by side; merging them saves twelve sign-in checks in the database
  but no waiting time, and one slow part would hold back the rest. The cheaper parts of FE-03 were done in batch 2.
- **`chat_unread_summary` was examined and left** (DB-09): the obvious reordering does not help, and a set-based access rule needs live
  figures to justify it. (Later corrected: a seeded scratch database was enough to show 72 s per call for a head; done in batch 9.)
- **CROC-04 left** until the diagnostics show whether held links are being rewritten in production.
- **Smart Placement only on the testing Worker.** It is reversible by deleting one block; production needs the comparison and approval.
- **Unit tests are not in CI** (TEST-03). Not added here: the eight checks that already fail on `staging` would turn every pull
  request red. They should be fixed by the owners of those areas first.

### How to judge Smart Placement on the testing site

1. Before this is deployed, note the `ms` of a few API access-log lines of the testing Worker (Cloudflare → `ai-crm-staging` → Logs) for
   one read route, for example `GET /api/v1/me`.
2. After deployment, use the testing site normally for a while (placement needs traffic before it decides), then compare the same route.
   The response header `cf-placement` says where the Worker ran (`remote-...` when it was moved, `local-...` when not).
3. If the times are not better, delete the `placement` block from `env.staging`.

## Batch 4: Phases 5, 7, 8 and 9 (pull request into `staging`, December 2026)

Batch 3 was merged as #414 while this work was under way, so batch 4 is its own pull request.

### What changed

| Phase | Issue | Change | Files |
| --- | --- | --- | --- |
| 8 → fix | DB-10 | The four scope functions ask per-person questions once per call; the overview decides the customer scope once | migration `20270408000200`, test `dashboard_scope_overview_fast_test.sql` |
| 8 → fix | API-09 | The pipeline list chooses the page by id, then reads the details of that page | `server/repositories/PipelineRepository.ts` |
| 5 | SEC-02 | The lead webhook refuses when no secret is configured; `WEBHOOK_ALLOW_UNSIGNED=true` opts out | `server/webhooks/leadIngest.ts`, `.env.example` |
| 5 | SEC-05 | Google Calendar connect is tied to the browser that started it | `server/meetings/google.ts`, `connect.ts`, `MeetingService.ts`, `server/app.ts`, `server/http/types.ts` |
| 5 | SEC-06 | `hono`, `@hono/node-server`, `nodemailer`, `minimatch` updated within range | `package-lock.json` |
| 5 | SEC-08 | `/health` returns the database error's code, not its text | `server/health.ts` |
| 5 | SEC-13 | Whole-schema guard test | `supabase/tests/schema_security_guard_test.sql` |
| 7 | OPS-02 | Daily backup-freshness check and weekly automated restore drill | `.github/workflows/db-backup-verify.yml`, `scripts/ops/restore-drill.sh` |
| 7 | | PostgreSQL settings proposal as statements (all commented out); compose override example | `supabase/maintenance/proposed_postgres_settings.sql`, `docs/architecture/examples/` |
| 8 | | Load-test tool, local runner, capacity report | `scripts/load/*`, `CAPACITY_AND_LOAD_TESTING.md` |
| 9 | | Final report: before / after, release plan, rollback, what is unverified | `FINAL_REPORT.md` |

### Migration for the owner to run

`supabase/migrations/20270408000200_dashboard_scope_overview_set_based.sql` (with the three earlier ones; list in `FINAL_REPORT.md` §4).

### Decisions made, and why

- **The load test was run locally only.** The testing environment was not reachable and its isolation is unconfirmed. The local run is
  not a capacity figure; it found two requests that would have taken the system down at realistic volumes, which is what it was for.
- **The lead list makes two requests instead of one.** One more round trip, in exchange for about twenty times less database work at
  32,000 leads. On a very small list the extra round trip costs a little; the trade is right as soon as a list has a few thousand rows.
- **Webhook: fail closed with an explicit opt-out**, rather than waiting for confirmation that the secret is set, because the testing
  environment sees the change first and the opt-out is a setting, not a deploy.
- **Google Calendar: a cookie, the only one the API sets.** It is HttpOnly, lasts ten minutes and is sent only to Google's return address.
- **SEC-07, SEC-10 not done; SEC-08 partly**: reasons in the audit register.
- **Nothing on the server was applied.** Phase 7 produced what can be reviewed and applied by somebody with access.

## Batch 5: knowledge transfer (documentation only, December 2026)

No application code changed. Written so that a later agent or developer does not have to repeat the audit.

| What | Where |
| --- | --- |
| Canonical agent rules, restructured: a "start here" section (the system in ten lines, what to read for which task, the things never to do), the real test commands, production rules, hand-over and knowledge upkeep | `AGENTS.md` |
| Claude Code entry point that imports the above | `CLAUDE.md` |
| Knowledge base: context, architecture map, workflow and Definition of Done, code patterns, database, security, performance, testing, business rules, Crocodial, infrastructure and troubleshooting, learnings | `docs/engineering/` (13 files; `README.md` is the navigation map) |
| Eleven decision records with their evidence and the conditions for revisiting them | `docs/architecture/decisions/` |
| Corrections to instructions that had gone stale | `docs/KT_GUIDE.md`, `docs/TESTING_CHECKLIST.md`, `docs/CANDIDATE_PORTAL.md` (a note) |

Deliberately not created, to keep one source for each thing: a second role matrix (the existing `docs/ROLE_AND_PERMISSION_MATRIX.md`
stays the matrix), a separate known-issues file (the register in `ARCHITECTURE_AUDIT.md` §5), separate API, troubleshooting and
Definition-of-Done files (sections of the guides).

## Batch 6: the red unit tests, a unit job in CI, two dashboards, R2 timeouts (pull request into `staging`, December 2026)

No migration. No behaviour change for users except that the Team Member and Team Lead dashboards download less at sign-in.

### What changed

| Change | Where | Issue |
| --- | --- | --- |
| The twelve unit and browser tests that failed on `staging` fixed, each at its cause (table in `docs/engineering/TESTING_GUIDE.md` §6). Only one product file changed for it: `DAILY_REPORT_*` notifications are now in the Reports category; the preview's fake session token no longer looks like a token; the Crocodial field map lists the lead fields the sync already stored | `supabase/tests/*`, `src/lib/notifications/notificationCategory.ts`, `src/dashboard-preview/runtime/demoSupabase.ts`, `shared/crocodialFields.ts` | TEST-01, TEST-04 |
| CI job "Unit and browser tests": build, then `npm run test:unit` with Chromium; fails if any browser test reports `SKIPPED` | `.github/workflows/ci.yml` | TEST-03 |
| Menu pages of the Team Member and Team Lead dashboards load on demand (`lazyPage`); the landing pages stay in the first download | `src/components/team-member/MemberSections.tsx`, `src/components/team-lead/TeamLeadDashboard.tsx` | FE-02 |
| R2 `HEAD`, range `GET` and `DELETE` get a 20 s deadline; a failed range read answers "service unavailable" instead of throwing | `server/storage/R2Driver.ts` | API-07 |

### Measured

- Dashboards, gzip, static-import closure, built the same way from untouched `staging` and from the branch: Team Lead 665 → 499 KB,
  Team Member 519 → 480 KB.
- Pipeline numbers at 100,000 customers (scratch database, warm, four roles): `customer_pipeline_counts` 74 to 123 ms, the lead
  list's exact count 40 to 84 ms, a page of leads 37 to 46 ms. Fast alone, so not changed (`PERFORMANCE_BASELINE.md` §3.2); they were
  the slowest routes in the 200-person local load test, which points at queuing. The load test on the testing site decides.

### Decisions made, and why

- **Fixed the tests, not the product**, except where the test was right (the notification category). Every change to a test keeps
  its intent; none was skipped or loosened. The `no_native_dialogs` rule now skips method declarations and still catches the five
  forms of a real call (self-checks in the test).
- **Not done, deliberately**: DB-09 (`chat_unread_summary`), CROC-04 and CROC-05 need either the equivalence method on real chat data
  or an answer from the owner on intended behaviour; SEC-06 (`zod` major version) touches every schema and is a release of its own.
- The CI unit job could not be seen running: GitHub Actions still refuses every job (OPS-04).

## Batch 7: Crocodial status filter, sync resume and rate-limit wait (pull request into `staging`, December 2026)

| Change | Where | Issue |
| --- | --- | --- |
| **Bug fixed:** the "Crocodial status" filter of the leads list and of the calls list offered statuses as Crocodial writes them ("Follow-Up") and then matched nothing for any status with a capital letter. Reproduced on a scratch database (0 leads, 0 calls); now case-insensitive | `20270409000100` (calls, one line), `server/repositories/PipelineRepository.ts` (leads) | CROC-06 |
| A pull that stopped part-way re-reads the last page it stored when it resumes, so rows that moved up in Crocodial's list in between are not skipped (and, after a full read, not marked missing) | `server/crocodial/sync.ts` (`resumePage`) | CROC-05 |
| A 429 is not waited out (a minute) past the run's deadline: the pull stops and resumes on the next run | `server/crocodial/client.ts`, `sync.ts` | CROC-06 |
| The lead webhook's header comment and `docs/SECURITY.md` said it stays open without a secret; it refuses (since batch 4) | `server/webhooks/leadIngest.ts`, `docs/SECURITY.md` | - |
| A SQL test that passed or failed by row order (two leads and a member moved in one `update`; a trigger reads the team) made deterministic | `supabase/tests/daily_report_submit_fix_test.sql` | L-25 |

### Migration for the owner to run

`20270409000100_croc_status_filter_any_case.sql`, **after** `20270407000200` (it replaces the same function with a one-line change).
Until it runs, the calls list keeps the bug; the leads list is fixed by the code alone.

### Decisions made, and why

- **CROC-05 fixed differently from the register's proposal** (L-24): restarting from page 1 would stop long top-ups from ever finishing.
- **Not changed:** the lease owner token (a migration for a race that was not seen), the directory rewriting about a hundred rows per
  account per run (cheap, and the missing-marking relies on it), CROC-04 (needs production facts), the division move (owner's rule).

## CI: runner-ready workflow and the test-database guard (pull request #420 into `staging`, December 2026)

The audit is `CI_AND_TESTING_ARCHITECTURE.md`; the owner approved the code side on 6 Dec 2026.

| Change | Where | Issue |
| --- | --- | --- |
| Every CI job runs where the repository variable `CI_RUNS_ON` says (GitHub's runners while it is not set) | `.github/workflows/ci.yml` | OPS-04, M1 |
| Each database job's PostgreSQL on a free port; PostgREST in the job's own temporary folder; `psql` and Chromium's libraries installed only where missing / where there is sudo | `ci.yml` | M2, M3 |
| The database suite skipped on pull requests that change nothing it reads; always run on `staging` and `main` | `ci.yml` (job "Choose the suites"), `scripts/ci/database-suite-needed.sh`, `supabase/tests/ci_selection_test.sh` | M4 |
| Every runner that drops databases refuses any server but a throw-away local one | `supabase/tests/test_db_guard.sh` in `run.sh`, `run-api.sh`, `run-worker.sh`, `staging_migrations.sh`, 38 `e2e/run-*.sh`; `test_db_guard_test.sh` | I-8, M8, L-26 |
| Test tiers, path table, guard | `AGENTS.md` §6, `CLAUDE.md`, `TESTING_GUIDE.md` §1.1, §1.2 | M9 |

No migration. Not done, on purpose: M5 (a clean-up step would repeat what checkout and the runner already do), caching PostgREST (a
cached binary on a persistent machine could be replaced by one branch for every later job). Not verified: the workflow on GitHub (the
allowance is spent, so no job can start there); it was checked with `actionlint` (WebAssembly build, which does not know `vars`) and the
selection script by its own tests.

## Batch 8: lead tag counts in one query (pull request into `staging`, December 2026)

| Change | Where | Issue |
| --- | --- | --- |
| Opening the tag filter of the Leads list counted the leads of each tag with its own database query (up to 60 at once, each through PostgREST as the caller). Now one grouped query, run as the caller: row security decides what is counted, exactly as for the list | `20270410000100` (`public.lead_tag_counts`), `server/repositories/PipelineRepository.ts` (`tagCountFilters`, `tagCountsGrouped`), `server/services/PipelineService.ts` | API-02 |
| The list and the count share the normalised values (Crocodial statuses as stored and in lower case, India-day timestamps, the payment day) so the two cannot drift apart | `PipelineRepository.ts` | - |

Tests: `lead_tag_counts_test.sql` (each of 8 personas counts exactly the leads its own query of customers returns; values are parameters; refusals;
anon refused; security invoker), `api_integration.test.ts` (5 personas × 26 filters: the endpoint's numbers equal the list's totals tag for
tag; with the right to call the function revoked the endpoint fails, so the grouped query is really used), `lead_tag_counts.test.ts` (the
filter mapping, the fall-back before the migration, no silent fall-back on another error).

### Migration for the owner to run

`20270410000100_lead_tag_counts_grouped.sql`, in any order after the earlier ones. Until it runs, the count works as before (tag by tag).

### Decisions made, and why

- **Security invoker, not definer:** the function decides nothing about who may see what; it only filters and counts what the caller's row
  security lets through. Nothing to keep in step with the access rules.
- **The queue filters (onboarding, consultant, hand-over) are left on the old path:** they join `customer_onboarding`, they are used by
  other screens than the tag filter, and grouping them would double the surface to keep equal to the list for no measured gain.
- **Measured gain is modest** (about 120 ms → 40 to 100 ms of database time for 7 tags on 101,222 customers); the larger effect is one request
  instead of up to 60 at once against PostgREST's connection pool on the shared 4 vCPU server.

## Batch 9: the chat badge without an access check per client chat (pull request into `staging`, December 2026)

| Change | Where | Issue |
| --- | --- | --- |
| The chat badge (`GET /chat/unread`, on every sign-in and after every chat change, for every employee) asked `private.chat_access` once per client chat of the department, and heads once more per client chat of the company: about 3 ms a chat. Now the caller's facts are read once and the access rule is worked out for all the chats in one query. Same function, same answers; no code change | `20270412000100` (`public.chat_unread_summary`) | DB-09 |
| Load data for chat | `scripts/perf/seed-chat.sql` (13,500 client chats, 279,000 messages, 300 internal chats) | - |

Measured (scratch database, 101,222 customers, `seed-chat.sql`, warm, one user): see `PERFORMANCE_BASELINE.md` §3.6. A Department Head:
72 s → about 0.5 s; every role under 0.6 s.

Tests: `chat_unread_summary_test.sql` keeps the old body and compares the two for every person of the departments with client chats,
one Department Head per department, the Super Admin, client logins and inactive people, with the shared Support desk on and off, on the
chats the suites leave plus about a hundred it adds (onboarding records naming members, leads and verifiers, active or not; Meta chats;
client support groups; deleted and read messages), all rolled back. The old body still calls `private.chat_access`, so a later change to the
access rules that the new function does not follow fails the test. Five deliberately wrong versions (no direct lead, no onboarding
journey check, no support group, no Meta verifier, no unified teams) were each caught. At scale, the 28 people of the scale database
get the same answers from both. The test takes about 2 to 3 minutes of `test:db`.

### Migration for the owner to run

`20270412000100_chat_unread_summary_set_based.sql`, in any order after the earlier ones. Until it runs, the badge works as before.

### Decisions made, and why

- **Only the badge, not the chat lists.** `chat_my_clients` still asks the Support member and lead functions for every onboarding and
  active customer of the department, and `chat_review_list` asks `private.chat_access` per chat. They run when a list is opened, not after
  every chat change. Measured afterwards: `chat_my_clients` takes 155 to 167 s for Support people on the same data, so it is the next task
  (audit DB-11; done in batch 10).
- **The rules are restated in the function, not called per row.** That was the point: per-row calls were the cost. The protection is
  the test: the old body goes through `private.chat_access`, so the two answers part as soon as one rule changes without the other.
- **`private.chat_unread` is still called per chat** (about 30 µs each). Inlining it would save a further 0.2 to 0.3 s for heads at this
  scale and restate one more rule; not worth it now.

## Batch 10: the staff list of client chats and the review list (pull request into `staging`, December 2026)

| Change | Where | Issue |
| --- | --- | --- |
| The staff list of client chats (`GET /chat/my-clients`) asked the Support member and lead functions, and often `meta_done`, for every onboarding and active customer of the department, and `client_group_member` for every client chat of the company. Now the member and lead come from one join (as in batch 9), `meta_done` only inside the onboarding journey, and the support groups start from the caller's own memberships. Same lists | `20270415000100` (`public.chat_my_clients`) | DB-11 |
| The review list of heads (`GET /chat/review`) looked up the caller's role and department for every chat. Now once. Chats with the same last-message time now come in a fixed order (by id), so a page can no longer repeat or skip one | `20270415000100` (`public.chat_review_list`) | DB-11 |

Measured (`PERFORMANCE_BASELINE.md` §3.7): the list, 159 to 221 s → 0.04 to 0.11 s for everyone in a department of 64,000 customers; the
review list, 13 to 15 s → 0.3 to 0.4 s for a Department Head. No code change.

Tests: `chat_my_clients_test.sql` keeps both old bodies. The list: 282 people (every person of the departments with onboarding or active
customers, one Department Head each, the Super Admin, every Meta verifier, a sample of others), three searches each, on added onboarding
records, chats and support groups (some including the customer's own member or lead), rolled back: all equal. The review list: 88 heads,
five pages and searches each: all equal. Client logins, inactive people and a Team Member are refused by both. Deliberately wrong versions
(no direct lead, no onboarding-journey check, support groups not excluding the member's own customers, no unified teams, a Department Head
seeing every department) were each caught; one more change (dropping the "has not left" filter before `client_group_member`) is not
caught and should not be: that function checks it itself. At scale: 9 kinds of person × 3 searches, the same lists. About 1 to 2
minutes of `test:db`.

### Migration for the owner to run

`20270415000100_chat_my_clients_set_based.sql`, in any order after the earlier ones. Until it runs, the lists work as before (slowly).

## Outstanding risks

- SEC-01, SEC-02, SEC-03 depend on live configuration and need the owner today.
- The server's real state is unknown (OPS-01); backups are unverified against the self-hosted database (OPS-02).
- API-01 behaviour note: on the Worker, onboarding e-mail / WhatsApp for a pipeline write now leaves a moment after the answer instead
  of before it. Screens that show delivery status update through the live channel on `automation_jobs`, as they already did for the
  scheduled retries. If a screen is found that expected the send to be finished when the save returns, that route can be put back to
  waiting with a one-line change in `server/app.ts`.
- CROC-02: two accounts are stored at once. Watch database CPU during the first syncs after release (`docker stats`); set
  `CONNECTION_CONCURRENCY` to 1 to go back to one at a time.
- After CROC-01 the sync really runs every hour, so about twice as often as before. A run that finds nothing new writes nothing
  (unchanged rows are skipped), but if the database is short of headroom set `CROCODIAL_SYNC_EVERY_MINUTES` accordingly.

## Approvals required before going further

| For | Why |
| --- | --- |
| Running the two migrations on production | production database change |
| Any item of `SELF_HOSTED_SUPABASE_OPERATIONS.md` §3, §4, §9 | production server configuration, restarts, firewall |
| Smart Placement on the production Worker | production deployment setting |
| SEC-07, SEC-08, multi-factor sign-in | change how people sign in or what an endpoint returns |
| API-03 | payment and invoice code |
| Rotating keys (SEC-03) | credentials |
| Any load test | only on the testing environment, after its isolation is confirmed |

## Next steps

Roadmap §3 "Phase 3: next, in this order". The first three now: run the diagnostics and the two batch 1 migrations; close SEC-01
to SEC-03; the boot endpoint (FE-03) together with on-demand pages for the Support Member and Team Member dashboards and a lighter shell.

## Dashboard simplification and Crocodial automation (started 6 December 2026)

A separate initiative; its plan and audit are in `docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md`, the design of its first project in
`docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md`, the build plan in `docs/superpowers/plans/2026-12-06-navigation-and-mobile-shell.md`.

| | |
| --- | --- |
| Done (pull requests open into `staging`, stacked: each contains the ones before) | 1.0 hand-overs to Business Associates only (#424, `claude/awesome-goldberg-gtg9n5`); 1.1 shared navigation and phone tab bar (#425); 1.2 Telecaller (#426); 1.3 Sales managers (#427); 1.4 Support member and lead (#428); 1.5 Sales Home "Today" (#429); project 2 quick field lead and CEO field-lead assignment (#432); project 3 Crocodial Demo Ready → Business Associate, built Off (#433); project 4 part 1, Support Department Head menu (#434); project 4.2–4.7, the remaining role menus the owner approved (Department Head variants, Accounts, consultant and Recruiter, Super Admin, HR, unified and General teams; `claude/menus-*`) |
| Waiting on the owner | (1) Review and merge in order: 1.0 → 1.1 → … → 1.5 → project 2 → project 3 → project 4 → 4.2 → … → 4.7. (2) Run, in this order, on the testing database first: `20270411000200_ba_handover_business_associates_only.sql` (renamed from `…000100`: `staging` took that timestamp), `20270412000100_field_lead_quick_capture_and_ceo_assign.sql`, `20270415000100_crocodial_demo_ready_handover.sql`. Project 2's screens need its migration before they reach people. (3) Decide D7 (Support and Crocodial lead tags; today calls only). (4) Only after testing in Preview: switch a Crocodial account's Demo Ready hand-over On (`docs/CROCODIAL_INTEGRATION.md`) |
| Known follow-ups | The e2e scripts (not in CI) still walk the old sidebars: `field-visit`, `business-associate`, `dashboards`, `ai-studio`; Team Lead and Department Head pages have no addresses of their own (remembered in the browser, as before); a Business Associate still books demos with their own Schedule Demo (D4 not changed); `ui_sales_role_dashboards` timed out once under load and passed on its re-run |
| Exact next step | review and merge the stack in order; then update the four e2e scripts for the new menus |

## AI Studio developer management initiative (separate from the batches above)

A second, separate initiative: a Jira / Linear-style developer management system built on the existing AI Studio department and Developer
Bugs module (no GitHub or CI integration). Its plan, decisions for the owner, audit findings (AS-01 to AS-13) and its own progress log are in
[`AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md`](AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md) (§1 decisions, §33 current state).

| | |
| --- | --- |
| Phase | 0 (audit and plan), 1a (audit fixes, `20270411000100`), 1b (Home, My Tasks, the phone tabs, `20270414000100`), 2a (project codes, task IDs, task fields, `20270414000200`), 2b (development stages, type rules, move, reassign, `20270414000300`) 2c (people on a task, checklist, blockers, notes, `20270414000400`), 2d (dependencies, subtasks, `20270414000500`) 3a (ticket details, triage, duplicates, `20270414000600`) 3b (tickets linked to tasks, `20270414000700`), 3c (reply targets, `20270414000800`) and 4a (milestones and sprints, `20270414000900`) done; 1a is merged (#430); later phases follow as stacked pull requests |
| Branches | `claude/amazing-pascal-ilo0v9` (plan) → `claude/ai-studio-1a-audit-fixes` → `claude/ai-studio-1b-workspace` → `claude/ai-studio-2a-task-fields` → `claude/ai-studio-2b-stages` → `claude/ai-studio-2c-task-work` → `claude/ai-studio-2d-links` → `claude/ai-studio-3a-ticket-triage` → `claude/ai-studio-3b-ticket-tasks` → `claude/ai-studio-3c-ticket-sla` → `claude/ai-studio-4a-milestones-sprints` → … each into `staging`, merged in that order |
| Waiting on the owner | review and merge; D1 to D15 are answered (plan §1.1) |
| Exact next step | Phase 4b (board, backlog without assignee; D13) from `claude/ai-studio-4a-milestones-sprints`, then 4c (workload); `CANCELLED` with Phase 8 (plan §30, §33) |

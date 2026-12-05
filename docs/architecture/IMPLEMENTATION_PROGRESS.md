# Implementation progress

The running log of the architecture, performance and security initiative, so a later session can continue without re-deriving
decisions. Update it with every pull request of the initiative. Never put a secret in it.

Documents: `ARCHITECTURE_AUDIT.md` (findings and issue ids), `PERFORMANCE_BASELINE.md` (measurements),
`OPTIMISATION_ROADMAP.md` (target and order), `SELF_HOSTED_SUPABASE_OPERATIONS.md` (server).

## Status

| Phase | State |
| --- | --- |
| 0. Safety and environment | **Done** for the repository. Production / staging isolation, backups and server access: **not verified** (no access) |
| 1. Audit and baseline | **Done** from code and a scratch database. Live baseline: **waiting** for the diagnostics |
| 2. High-impact improvements | **First batch done** (below) |
| 3. Frontend | Started (tickets hook, stale-answer guards). Bundle and boot work not started |
| 4. Backend and database structure | Not started |
| 5. Security hardening | SEC-04 fixed. SEC-01 to SEC-03 need the owner. Rest not started |
| 6. Crocodial | CROC-01 to CROC-03 fixed. CROC-04 to CROC-06 not started |
| 7. Server | Proposal written. Nothing applied. Waiting for diagnostics and approval |
| 8. Scalability and reliability | Not started |
| 9. Final validation | Not started |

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

Roadmap §3 "Phase 3: next, in this order". The first three: run the diagnostics; close SEC-01 to SEC-03; API-02.

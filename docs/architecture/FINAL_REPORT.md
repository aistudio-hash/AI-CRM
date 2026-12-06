# Final report of the architecture, performance and security initiative (December 2026)

What was found, what was changed, what it measurably did, how to release and undo it, and what is still open. One page that points to
the detail: `ARCHITECTURE_AUDIT.md` (findings), `PERFORMANCE_BASELINE.md` and `CAPACITY_AND_LOAD_TESTING.md` (measurements),
`OPTIMISATION_ROADMAP.md` (target and order), `SELF_HOSTED_SUPABASE_OPERATIONS.md` (server), `IMPLEMENTATION_PROGRESS.md` (batch by batch).

**One limit applies to everything below.** The live CRM, the testing site, the Supabase endpoint and the Contabo server could not be
reached from where this work was done. Every number is from the repository, a build, or a scratch database on the audit machine. Nothing
on any deployed system was measured, changed or load-tested. Section 6 lists what that leaves unverified.

## 1. Needs the owner first

| | What | Why it cannot wait |
| --- | --- | --- |
| OPS-04 | **GitHub Actions is refusing every job** ("recent account payments have failed or your spending limit needs to be increased") | No CI has run on recent pull requests, and the **nightly database backup workflow is refused the same way**. Fix the billing, then run "Database backup" by hand and check that a file arrives in the bucket |
| SEC-01 | Is the Google Apps Script deployment in `google-apps-script/Code.gs` live? | It answers anyone with every lead-sheet row, and its address is in the browser bundle |
| SEC-02 | Set `WEBHOOK_SECRET` on both Workers **before** batch 4 reaches them | Batch 4 makes the lead webhook refuse requests when no secret is set |
| SEC-03 | Rotate the Wabastore AI Calling key and the n8n forward token | Both are in git history |
| Migrations | Run the four migrations of §4, testing database first | The database-side fixes do nothing until then |

## 2. What changed, and what it did

Measured on a scratch database or a build, as marked. "At scale" means 100,000 customers and 2,000,000 Crocodial calls.

| Area | Before | After | Evidence |
| --- | --- | --- | --- |
| Scope overview (Team Lead / Department Head landing) at scale | over 120 s, cancelled | 2.1 s (Department Head), 1.1 s (Team Lead) | scratch database; equivalence test |
| The API under load at scale, default pool | stops answering from 50 people | no errors up to 200 people; P95 0.2 to 0.4 s up to 100 | local load test |
| Lead list page at 32,000 leads | 2.2 s | 0.3 to 0.4 s under load | captured SQL, load test |
| Crocodial sync status at scale | 102 s | 2.2 s | scratch database; equivalence test |
| Crocodial calls list at scale | 459 ms (Team Member), 1,502 ms (Super Admin, 30 days) | 54 ms, 414 ms | scratch database; 1,232 requests compared |
| Crocodial sync interval at the default setting | about 2 hours (inferred from code) | 1 hour | unit and SQL tests; confirm with diagnostics block 17 |
| Crocodial accounts per scheduled run | one after another, last ones cut off | two at a time, oldest first | unit test |
| Full re-read of a Crocodial account | any employee's Refresh could start it | Super Admin's Sync now only | unit test |
| Saving in the pipeline, users, finance | waited for e-mail / WhatsApp sending | sending happens after the answer | code |
| JavaScript before a landing screen (gzip) | 428 to 771 KB | 332 to 529 KB | build |
| Ticket / task lists mounted several times | one full download each | one shared download | unit test |
| Marking a ticket read | re-downloaded up to 1,000 tickets and 5,000 updates | re-reads the read markers | code |
| Legacy leads at sign-in | read and followed live for everybody | only where a screen shows them | code |
| Sign-out on a shared computer | previous person's leads stayed | forgotten | unit test |
| Lead webhook with no secret configured | accepted anyone | refuses (503) | unit test |
| Google Calendar connect | a link passed to a colleague attached their calendar | tied to the browser that started it | unit test |
| Dependency advisories | 1 high, 3 moderate | 1 high (`zod`), 1 moderate | `npm audit --omit=dev` |
| Whole-schema security properties | true, but nothing kept them true | a guard test fails by name | SQL test |
| CI | three suites in one job near its time limit | two jobs side by side | workflow (not yet run: OPS-04) |
| Backups | nightly dump; never verified | daily freshness check and weekly automated restore drill | workflow + `scripts/ops/restore-drill.sh`, tested locally |

Not changed, by decision (each explained in the audit): no cache of permissions, no Redis or queue service, no Hyperdrive (the Worker
opens no PostgreSQL connection), no single boot call at sign-in, no approximate totals.

## 3. Tests

| Suite | State on the final code |
| --- | --- |
| Typecheck, build | pass |
| Database suite (`npm run test:db`) | pass, including five new files: sync order, and calls fast path, sync status and scope overview (each comparing the new function with the previous one), and the schema guard |
| API suite (`npm run test:api`) | pass |
| Worker end-to-end (`npm run test:worker`) | pass |
| Unit suite (`npm run test:unit`) | new tests pass. Eight checks that fail on `staging` without these changes still fail (TEST-01), and one browser test fails after 18:30 UTC on any code (TEST-04). `npm run test:unit` is not run by CI (TEST-03) |
| CI on GitHub | **not run**: every job is refused (OPS-04) |

Equivalence tests are the regression evidence for the four database rewrites: each keeps the previous function body and requires the
new one to return the same result for several roles.

## 4. Release plan

Order matters only where stated. Everything goes to the testing environment first (`docs/TESTING_ENVIRONMENT.md`), then `main`.

**Before deploying**

1. GitHub Actions billing fixed; CI green on the pull request; a fresh backup exists (run "Database backup" by hand).
2. `WEBHOOK_SECRET` set on the Worker that is about to receive batch 4, and the senders (n8n, WhatsApp provider, forms) send it. If a
   sender cannot yet, set `WEBHOOK_ALLOW_UNSIGNED=true` for the moment.
3. Tell staff that "Connect Google Calendar" started before the release must be started again (a link older than the release is
   answered "expired").

**Migrations** (SQL editor, one file at a time; all are safe to run twice, touch no data and change no permission; the code works
before and after each):

| # | File | Does |
| --- | --- | --- |
| 1 | `20270407000100_crocodial_sync_order_and_index_cleanup.sql` | sync order; the missing calls index; one duplicate index |
| 2 | `20270407000200_croc_calls_search_fast_path.sql` | faster Crocodial calls list |
| 3 | `20270408000100_croc_sync_status_set_based.sql` | faster Crocodial sync status |
| 4 | `20270408000200_dashboard_scope_overview_set_based.sql` | faster scope overview (the most important of the four) |
| 5 | `20270409000100_croc_status_filter_any_case.sql` (batch 7; after no. 2) | the calls list's Crocodial status filter matches "Follow-Up" (a bug fix) |
| 6 | `20270410000100_lead_tag_counts_grouped.sql` (batch 8; any order) | the tag filter's counts in one query instead of one per tag (API-02); until it runs, the API counts tag by tag as before |
| 7 | `20270412000100_chat_unread_summary_set_based.sql` (batch 9; any order) | the chat badge without an access check per client chat (DB-09): same numbers, about 0.5 s instead of over a minute for a head at 13,500 client chats |
| 8 | `20270413000100_chat_my_clients_set_based.sql` (batch 10; any order) | the staff list of client chats and the review list (DB-11): same lists, under 0.4 s instead of minutes at 64,000 customers in a department |

**After deploying, watch for a day**

- The Worker's log for `503` from `/api/webhook` (a sender without the secret) and for "statement timeout".
- Database CPU during the first Crocodial syncs: they are now hourly and two accounts at a time (`CROCODIAL_SYNC_EVERY_MINUTES`,
  `CONNECTION_CONCURRENCY`).
- A first-time "Loading" line when a dashboard page is opened; a tab left open across the release reloads itself once.

## 5. Rollback

| What | How |
| --- | --- |
| Any code change | redeploy the previous version (Cloudflare → Worker → Deployments → roll back), or revert the pull request |
| Migration 1 | re-run `croc_sync_due` from `20270307000100`; re-create `crocodial_ext_calls_lead` and `daily_report_revisions_report_idx` from their original migrations |
| Migration 2 | re-run `croc_calls_search` from `20270402000100` |
| Migration 3 | re-run `croc_sync_status` from `20270115000200` |
| Migration 4 | re-run the four `private.scope_*` functions from `20261225000100` and `dashboard_scope_overview` from `20261110000100` |
| Webhook refusing | set `WEBHOOK_ALLOW_UNSIGNED=true` (a setting, no deploy) |
| Smart Placement on the testing Worker | delete the `placement` block of `env.staging` in `wrangler.jsonc` |
| The new CI job or the backup-check workflow | delete the job / the workflow file |

None of the migrations changes or deletes data, so none needs a data restore to undo.

## 6. Not verified, and what would verify it

| Not verified | Verify with |
| --- | --- |
| Every production number: page load, LCP, INP, API percentiles, CPU, memory, disk, connections | `PERFORMANCE_BASELINE.md` §5 |
| The server's configuration, containers, PostgreSQL settings, firewall | `scripts/ops/contabo-readonly-diagnostics.sh`, `supabase/maintenance/performance_diagnostics.sql` |
| That backups exist, are recent and restore | the new "Database backup check" workflow, once Actions runs again |
| The real capacity in people | `CAPACITY_AND_LOAD_TESTING.md` §3, on the testing environment |
| That the testing environment is isolated from production | its Worker's secrets against production's |
| Smart Placement's effect | access-log timings on the testing Worker before and after |
| The after-the-answer dispatch against real mail and WhatsApp providers | one save on the testing site with a test recipient |
| Google Calendar connect against Google | one connect on the testing site |
| Which Crocodial connections are enabled and healthy | Super Admin → Crocodial Integration |

## 7. Still open (in priority order)

1. The items of §1.
2. The server work of `SELF_HOSTED_SUPABASE_OPERATIONS.md` (settings proposal in `supabase/maintenance/proposed_postgres_settings.sql`,
   compose example in `docs/architecture/examples/`): each group needs the diagnostics first, approval, and a quiet hour.
3. The load test on the testing environment, and the capacity statement that comes out of it.
4. `zod` major upgrade (SEC-06); password change rule (SEC-07). (The failing unit checks and a unit job in CI, TEST-01 and TEST-03,
   were done in batch 6.)
5. Database functions that will be next to slow down with growth: `customer_pipeline_counts` and the lead list's exact count (the two
   slowest routes left at 200 people; measured alone in batch 6 at 74 to 123 ms and 40 to 84 ms, so the load test on the testing site
   should say whether they need work), customer search (DB-05), the Crocodial filters of the lead list (DB-03). (`chat_unread_summary`,
   DB-09, was done in batch 9.)
6. Crocodial held-link rewrites and safer resume (CROC-04, CROC-05); the payment-with-invoice chain (API-03, with Accounts).
7. Team Member and Team Lead dashboards and the 307 KB shell (FE-02).
8. Retention for the append-only tables (DB-08); continuous backup with point-in-time recovery.

## 8. Cost

Nothing in this initiative adds a paid service. The backup-check workflow uses GitHub Actions minutes (a few a day; about fifteen for
the weekly restore) and reads from the existing R2 bucket. No server upgrade is recommended on the evidence available
(`SELF_HOSTED_SUPABASE_OPERATIONS.md` §11); the one spending decision in front of the owner is the GitHub billing problem.

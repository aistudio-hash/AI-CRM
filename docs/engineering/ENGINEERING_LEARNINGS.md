# Engineering learnings

Things that went wrong, or were discovered the hard way, in this repository: what happened, why, what fixed it, and how not to
repeat it. Only verified entries. Add to it after any significant change that teaches something reusable
([DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) §9); correct an entry that turns out wrong.

Each entry: **Problem** / **Where** / **Cause** / **What did not work** (if anything) / **Fix** / **Prevention** / **Proof**.

## Database and scale

### L-01 One slow dashboard function took the whole API down at scale

- **Problem:** in a local load test with 100,000 customers the API stopped answering from 50 simultaneous people: every route returned 503 after exactly 10 seconds.
- **Where:** `dashboard_scope_overview` and `private.scope_customers / scope_tickets / scope_tasks / scope_people`.
- **Cause:** the scope functions evaluated `private.my_role()`, `private.my_department_id()` and `private.lead_sees(...)` **once per row**, and the overview called `scope_customers` ten times. One call ran over two minutes (92 s for a single pass as a Department Head). Each call held one of PostgREST's ten connections, so a few heads opening their dashboard starved every other request. Nothing looked slow on the small real data.
- **Fix:** scalar sub-selects so per-person questions run once per call; the Team Lead rule written as a set (`private.my_direct_people()`); the overview decides the scope once and reuses the ids. Migration `20270408000200`.
- **Result:** over 120 s → 2.1 s (Department Head), 1.1 s (Team Lead). Load test: no errors up to 200 people.
- **Prevention:** [DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5. Time every list, counter and permission helper on scale data **as a Department Head and a Team Lead**, not only as the Super Admin. Treat a multi-second function as an availability risk.
- **Proof:** `supabase/tests/dashboard_scope_overview_fast_test.sql`; `docs/architecture/CAPACITY_AND_LOAD_TESTING.md` §2.

### L-02 A list with joined details computed the details for every match

- **Problem:** `GET /pipeline/customers` took 2.2 s per page at 32,000 leads, while the same filter and sort alone took 40 ms.
- **Where:** `server/repositories/PipelineRepository.ts` (`list`).
- **Cause:** PostgREST turns embedded relations (`owner:profiles(...)`, `services:customer_services(...)`) into lateral joins placed **before** the `ORDER BY ... LIMIT`. PostgreSQL then computes them, under row-level security, for all 32,000 rows to return 25.
- **Fix:** select the ids of the page (same filters, order, range, exact count), then read the details `in (ids)` and put them back in order. One more round trip.
- **Prevention:** any PostgREST list that embeds relations over a table that grows uses the two-step form. To see what PostgREST really sends: `log_min_duration_statement` on a scratch server.
- **Proof:** `npm run test:api` (the list's checks are unchanged); the load test before and after.

### L-03 A lookup function per stored row in a status page

- **Problem:** the Super Admin's Crocodial sync status took 102 s on 2,000,000 calls; at about 150,000 it would pass the 8-second limit and stop opening.
- **Where:** `croc_sync_status` calling `private.croc_person_at(connection, user, time)` for every call, follow-up and lead.
- **Fix:** the helper's rule written in place as `not exists (...)` against the mappings, computed once for all connections; the per-user list and the total share one pass. Migration `20270408000100`. 102 s → 2.2 s.
- **What did not work at first:** replacing the function call with `not exists` *inside the correlated sub-queries* only got to 11.5 s, because each still ran per connection with a poor plan. Moving the work into common table expressions grouped by connection got to 2.2 s.
- **Proof:** `supabase/tests/crocodial_sync_status_fast_test.sql`.

### L-04 Joining before paging, and the planner reading a whole table

- **Problem:** the Crocodial calls list took 0.5 to 1.5 s on 2,000,000 calls; a Team Member's own list took 460 ms for a few thousand calls.
- **Cause:** (1) every call of the period was joined to its lead, link, customer and tag before counting and taking 20; (2) inside the function the planner chose a hash join that read all calls, because it could not estimate how few people the caller sees.
- **Fix:** count and sort the calls alone, join the details for the page; read calls per person through the existing index with `cross join lateral (... offset 0)`. Migration `20270407000200`. Team Member 459 → 54 ms.
- **Honest limit:** the whole-history view for the Super Admin barely improved (5.4 → 4.4 s) because the total is exact.
- **Prevention:** look at the plan **inside** the function with `auto_explain`; a query that is fast when typed can be slow inside `plpgsql`.

### L-05 A "due" interval equal to the scheduler's tick skips every second run

- **Problem:** the Crocodial sync, set to hourly, ran about every two hours (inferred from the code; reproduced in a test).
- **Where:** `croc_sync_due` and `server/crocodial/sync.ts`.
- **Cause:** a run stamps `last_run_at` a few seconds **after** its tick. At the next tick, exactly one interval later, the stamp is a few seconds younger than the interval, so the connection is "not due".
- **Fix:** ask for the setting less half a tick (`dueInterval`).
- **Prevention:** whenever a job's "run again after X" equals its trigger period, subtract a margin, and test the boundary.
- **Proof:** `supabase/tests/crocodial_sync_order_test.sql`, `crocodial_sync.test.ts`.

### L-06 `create index if not exists` matches the name, not the definition

- **Problem:** two migrations meant to replace an index with a better one and did nothing, for months.
- **Where:** `crocodial_ext_calls_lead` in `20270304000100` and `20270322000100`.
- **Cause:** they reused the existing index's name; "if not exists" saw the name and skipped.
- **Fix:** a new name, then drop the old (`20270407000100`). A test asserts the definition, not just the existence.
- **Prevention:** a changed index gets a new name. Assert `indexdef` in the test.

### L-07 Indexes that look like duplicates may differ in direction

- **Problem:** an earlier audit listed two "exact duplicate" indexes; a script built to drop four found only one that really was.
- **Cause:** the comparison ignored sort direction (`indoption`). `(conversation_id, seq desc)` is not `(conversation_id, seq)`.
- **Fix:** the migration compares keys, operator classes, direction, expressions and condition in the catalog before dropping, and drops only the plain copy of a constraint's index.
- **Prevention:** never drop an index on a name or column-list match. [DATABASE_GUIDE.md](DATABASE_GUIDE.md) §7.

### L-08 Finding the latest definition of a function

- **Problem:** reading an old definition and "fixing" behaviour that was already changed.
- **Cause:** 361 migrations redefine functions repeatedly; later files write `CREATE OR REPLACE FUNCTION` in upper case, so a lower-case `grep` stops at an old one. Also, 36 timestamp prefixes are shared by two or more files; order between them is by the full file name.
- **Prevention:** `grep -in`, read the last match; or ask a scratch database (`pg_get_functiondef`). Give a new migration a timestamp later than everything on `staging` and `main`.

### L-57 One test through the whole path finds what the tests of the parts do not (verified, 30 Dec 2026)
* **Trap:** every step from the Google Sheet to onboarding had its own test with its own made-up rows. Only one lead taken through all steps by a real Sales Executive over HTTP showed that a demo they book for a Business
  Associate counted for nobody but the Business Associate. **Rule:** a report or a workflow over several features gets one test that makes its data through the real routes (`api_integration.test.ts`, "the whole path").

### L-58 One fact in two lists: look for the copy before adding a second source to a count (verified, 30 Dec 2026)
* **Trap:** the score counted follow-ups from Crocodial and was to count the lead's follow-ups list as well. `private.croc_reconcile_one` copies Crocodial's follow-up date to `customers.next_follow_up_at`, and a trigger makes a
  row of the list from it: added up, every Crocodial follow-up would count twice and one of the two would look missed. The same holds for the dates on pitches. **Rule:** before adding a source to a figure, search who writes it
  (`select proname from pg_proc where prosrc ~ '<table or column>'`), and test one fact that is in both. A new scoring rule gets a start day (`private.sp_records_from()`), so that no past period changes.

### L-55 A date-and-time box has no time zone, and the database fills in its own (verified, 30 Dec 2026)
* **Trap:** `<input type="datetime-local">` gives `2026-12-31T10:00`. Sent like that, `::timestamptz` reads it in the session's zone, which is UTC: 15:30 in India. The contact history did this from its first day; nothing failed,
  the follow-ups were just late. **Rule:** the browser sends `new Date(value).toISOString()`, the schema demands an offset (`z.string().datetime({ offset: true })`), and the database function refuses a text without one.
  Test with the browser in `Asia/Kolkata` and the server in UTC.

### L-56 One value, many writers: follow it with a trigger instead of changing the writers (decision, 30 Dec 2026)
* `customers.next_follow_up_at` is written by many functions (lead form, contact, pitch, field visit, Telecaller, Crocodial, Accounts). The follow-up list follows it with one trigger, and writes back under a transaction-local setting (`crm.follow_up_sync`) so the two never call each
  other in a circle. The writers, and any older function a person runs again, keep working.

### L-54 Triggers of a table run in the order of their names, and the order can decide the result (verified, 30 Dec 2026)

Completing a demo fires `ba_demos_status_sync` (through the BA contact it marks the lead Ready to buy, which reads as stage Negotiation) and `ba_demos_sales_stage_upd` (Demo completed, forward only). In the other
order the lead would already be "in Negotiation" and stay there. PostgreSQL runs triggers of the same kind alphabetically, so the name is part of the logic: say so in the migration and test the result
(`sales_stage_automatic_test.sql`, part 1).

### L-53 One Escape key press can close two windows (verified, 29 Dec 2026)

`Dialog` listens for Escape on `document`, the older `Modal` on `window`. A key press reaches both, and React applies the first one's state change **between** the two listeners, so "is a window open on top?" is
already "no" when the pop-up underneath asks. A flag that is lowered as the top window closes therefore protects nothing: lower it in a timeout, after the key press has passed (`CustomerQuickView.tsx`, `overlay`).
`ui_lead_workspace.test.mjs` presses Escape in the booking window and checks that the lead stays open.

### L-52 "create table if not exists" hides a table of the same name with other columns

- **Problem:** `20270709000100` stopped in the SQL editor with *column c.last_used_at does not exist*. That database had run `20270616000100` (staging only), an older version of the same feature with the same table names.
- **Cause:** `if not exists` compares the name, not the columns. All suites passed, because they start from `main`'s migrations only.
- **Fix:** `20270709000200` with names of its own (`personal_sheet_*`), run instead of `20270709000100`; the SQL test now starts from a database that holds the older tables.
- **Prevention:** before naming a table or a function, look for the name on **every** remote branch, not only `main` (`git log --remotes --oneline -S'<name>' -- supabase/migrations`), and treat a check constraint
  that two branches rewrite (`drop constraint` + `add constraint`) as shared: allow what both of them write.

## API and frontend

### L-09 Work after a write was holding the answer

- **Problem:** every successful save under `/pipeline/customers/*` waited for the e-mail and WhatsApp dispatch (two or more database calls plus sending, up to 14 s of budget).
- **Fix:** `afterResponse(c, ...)` (Cloudflare `waitUntil`). Kept waiting only where the person pressed a button to send and looks at the result.
- **Prevention:** anything that is not part of the answer goes after it, and must be recoverable by the scheduled dispatch.

### L-10 The same list downloaded once per mounted hook

- **Problem:** `useTickets` (13 call sites) and `useWorkTasks` (21) each downloaded up to 6,000 rows, at sign-in and on every live change; marking one ticket read re-downloaded everything.
- **Fix:** `sharedLoad` shares a download that is under way; read markers are re-read on their own; one load at a time per hook.
- **What to watch:** a reload after the person's own change must not join a download that started before the change (`fresh`).
- **Prevention:** a hook that downloads a list is a shared resource; a dashboard that needs a number asks for the number.

### L-11 Older answers overwriting newer ones

- **Problem:** six list screens could show the result for "ab" after the result for "abc".
- **Fix:** `useLatestRequest` (`src/lib/latestRequest.ts`); debounce typing.
- **Prevention:** every list that reloads on a filter uses it.

### L-12 Lazy loading: where it helps and where it hurts

- **Finding:** role dashboards imported every page statically: 428 to 771 KB gzip before a landing screen. `lazyPage` for menu pages brought it to 332 to 529 KB.
- **What did not work:** making sections *inside* a page lazy (two loading flashes); making the landing page lazy (the first screen waits twice). Both were reverted.
- **Not solved:** the 307 KB shell. Its shared chunk is mostly Zod, icons and the API layer, used everywhere.

### L-13 The shared-browser leak was in storage, not in the API

- **Problem:** after sign-out the previous person's lead names and numbers were still in `localStorage` and in memory.
- **Fix:** `forgetCachedLeads()` on sign-out.
- **Prevention:** business data is not stored in the browser; anything kept in memory is dropped on sign-out. [CODE_PATTERNS.md](CODE_PATTERNS.md) §1.8.

### L-51 A hidden id in a spreadsheet row is copied with the row

- **Problem:** with an import key alone, a copied row in a Google Sheet looks "already uploaded" and its lead is lost without a word (reproduced in `personal_lead_sheet.test.ts`, with a simulated sheet).
- **Fix:** the phone number the key was used for is stored beside it; the script and `personal_sheet_apply` both treat a known key with another phone number as a new lead.
- **Prevention:** when results come back, find rows by key, not by row number (people sort sheets). Put `'` in front of outside text written with `setValues`: text that starts with `=`, `+`, `-` or `@` becomes a formula.

## Security

### L-14 "Optional until configured" is "open"

- **Problem:** the lead webhook accepted anybody's request while `WEBHOOK_SECRET` was unset, writing with the server's key.
- **Fix:** refuse (503) with no secret; `WEBHOOK_ALLOW_UNSIGNED=true` as the explicit opt-out.
- **Prevention:** an inbound endpoint with no secret configured refuses. [SECURITY_GUIDE.md](SECURITY_GUIDE.md) §4.

### L-15 A signed state is not a session

- **Problem:** "Connect Google Calendar": the callback has no CRM login, and the signed state named only the employee, so a link sent to a colleague attached the colleague's calendar.
- **Fix:** bind the state to the browser that started it (a random value in an HttpOnly cookie sent only to the callback; its hash in the state).
- **Prevention:** any flow that returns from a third party without the CRM's token must prove it is the same browser.

### L-16 A removed secret is still in history

- **Finding:** two third-party keys committed in September 2026 were removed from the files in November, with no record of rotation.
- **Prevention:** a committed secret is rotated at the provider. Editing it out changes nothing.

### L-33 A bare "You do not have permission" is often a missing grant, not a rule

- **Problem:** the Managing Director could not open Governance → Audit logs on the live CRM. `audit_log_search` ran as the caller
  (security invoker), and `audit_logs` has column-level grants; on a database whose grants differ, Postgres refuses with its own
  `permission denied for table ...` (42501). `fromDatabaseError` turns a 42501 without our `FORBIDDEN: ...` text into the generic
  message, so it looked like a role rule. (Verified on a scratch database: the old function fails that way, the new one does not.)
- **Fix:** 20270417000100: the viewer functions are `security definer` and apply the same scope as the row-level policies, in the query.
- **Prevention:** a read function that many roles call should not depend on the caller's table and column grants. When a refusal has no
  reason text, look for a missing grant first.

## Sales job role is not the hierarchy role

* **Trap (verified, 2026-12):** `profiles.sales_sub_role` exists only for a Team Member of a Sales team: the profiles trigger clears it for everyone else. So a Team Lead
  could not be a Sales Executive, and a report filtered by `profiles.role` (Department Head / Team Lead / Team Member) listed Sales by the wrong thing. The operational
  job role is `private.job_role_of(...)` (Team Member: from `sales_sub_role`; Team Lead / Department Head: `profiles.job_role`, migration `20270602000100`).
  Never filter or label a Sales report by `profiles.role`; see `docs/SALES_TEAM_JOB_ROLES.md`.
* **Trap (verified, 2026-12): a rule that takes the side from the team forgets the Department Heads.** They have no team, so `job_role_of` answered "none" for every
  head, even with a job role stored: the value was written, audited and never shown. Test a rule about people with a head, a head with no side set, and a CEO.
* **Trap: two columns for one idea lose the value at the border.** A Team Member's job role is `sales_sub_role` and a Team Lead's is `job_role`; the promotion cleared
  the first and filled neither. A `before update` trigger (`profiles_job_role`, `20270615000100`) carries it on every path, instead of each function that promotes.
* **Trap: a second request that repeats what the database does by itself.** The dialog first sent the job role after every promotion. Between the deployment and the
  migration that second request fails, so every promotion of a Sales Team Member would have ended in an error. Send only what the person changed.
* **Trap: a rule about who may be GIVEN a value also stops it from being taken away.** Values written by SQL, or left by a transfer, then stay on people whom no
  screen can correct. Check the target when giving; let removing pass.
* **Trap: "the department has a Sales team" is not "the department does Sales".** International and Reseller do Sales in one General team, and Amuwa Design Studio
  still has an old Sales team without Sales roles. Ask `private.department_has_sales` / `departmentHasSales`.
* **Pattern: a notification type of its own when nothing on the dashboard changes.** `ROLE_CHANGED` reloads the person's open CRM (`PLACEMENT_CHANGE_TYPES`).
* **Pattern: read a new column on a list by repeating the read without it on `42703`** (`withJobRole` in `ProfileRepository.ts`), so the list works on a database
  where the migration has not been run, and the screen can tell "no value" (`null`) from "not known" (absent).
* **Pattern: SQL tests that re-run an older migration restore its function bodies and can leave the old overload next to a new one** (a new default argument is a
  new signature). The newer migration drops the old signature, so test files that `\i` an old migration (`crocodial_activity_reports_test`, `employee_performance_test`,
  `hr_sync_daily_reports_test`) re-run the newer one after it.

## Process and tooling

### L-17 The unit suite was not in CI, and CI can be silently off

- **Finding:** `npm run test:unit` was not run by GitHub Actions, so twelve failing tests sat on `staging` (first counted as eight: see L-22). Separately, for a period every Actions job was refused for a billing reason, so no check ran at all and the nightly backup was refused too.
- **Fix:** the twelve were fixed and a "Unit and browser tests" job added to `.github/workflows/ci.yml` (batch 6). It fails when a browser test reports `SKIPPED`, so a missing Chromium cannot pass silently.
- **Prevention:** run the suites locally anyway; when checks fail instantly with no log, read the annotations; do not assume "CI is red" means the code is wrong, or "CI passed" means anything ran.

### L-18 Telling your failures from the ones already there

- **Method:** run the failing test on an untouched copy of `staging` (`git worktree add`), or with the `staging` versions of the files you touched. Used several times here; it avoided both blaming and hiding.
- **Also found:** one browser test fails only after 18:30 UTC, when India's date has moved on. A test that passes in the morning and fails at night is about time.

### L-19 A pull request can be merged while you are still adding to it

- **Problem:** more commits were made on a branch whose pull request had just been merged; the push was skipped, and the merged pull request's description was overwritten with text about the new work (restored at once).
- **Prevention:** before pushing or editing a pull request, check its state. If it was merged, start again from `staging` and open a new one.

### L-20 Tools that bite

- `supabase/tests/run.sh` is read by bash while it runs: editing it mid-run changes that run.
- SQL tests depend on the suite's order; one can fail when re-run alone on a used database.
- Some suites leave tables in `public`: a whole-schema assertion has to run right after the migrations.
- `npm audit fix --omit=dev` removes development dependencies from `node_modules`; run `npm install` after.
- Browser tests time out on a busy machine: do not run them alongside a load test or the database suite if it can be avoided.

### L-21 What could not be learned from the repository

The live system was never reachable during this work. Not known, and not to be assumed: production's data volumes, response times,
the server's configuration and location, which Crocodial accounts are enabled, whether the testing environment is really separate,
whether backups run and restore. `docs/architecture/FINAL_REPORT.md` §6 lists how each can be verified.

### L-22 Why the unit tests were red, and how a crash hid from the count

- **Problem:** twelve unit and browser tests failed on `staging`; an earlier count said eight.
- **Cause of the miscount:** the count grepped for failure lines. A test that crashes (an uncaught `TypeError`, a Playwright timeout) prints no "FAILED" line, so four were missed. Count the tests that printed **no pass line** instead ([TESTING_GUIDE.md](TESTING_GUIDE.md) §6).
- **Cause of the failures:** none was a product fault. Seven were tests left behind when a feature changed (new statuses, a page, a column added by a later `alter table`, a notification type with no category, a changed condition); two were fake APIs that answered every unknown route with `[]`, so a component that expected an object crashed when a new call was added to the screen; one compared with the UTC date instead of India's; one waited for a text that is on the page twice; one lacked a build define.
- **Prevention:** when a feature changes behaviour on purpose, change its tests in the same pull request. A browser-test fake that does not know a route should answer with the real shape (or fail loudly), not with an empty list. Dates in tests use `officeToday()`, never `new Date().toISOString().slice(0, 10)`. Wait for the visible element (`locator('visible=true')`) when a screen renders both a table and phone cards.

### L-23 Lower-casing one side of a comparison

- **Problem:** the "Crocodial status" filter of the leads list and of the calls list offered statuses such as "Follow-Up" and then found nothing for them.
- **Where:** `server/repositories/PipelineRepository.ts` (`crocStatuses`), `croc_calls_search` (`20270402000100` onwards).
- **Cause:** the chosen statuses were lower-cased, the stored ones were not (Crocodial's own case is kept). Every test used lower-case statuses, so it never showed. The status mapping table does lower-case its keys, which made "statuses are lower case" look like a rule; it was a rule of that table only.
- **Fix:** compare `lower(stored) = any(lowered choices)` in SQL (`20270409000100`); in the PostgREST list, match each choice as given and lower-cased.
- **Prevention:** normalise **both** sides or neither. Test with data in the shape the outside system really sends (mixed case, spaces), not the tidy shape of the fixtures.

### L-24 A proposed fix can be worse than the problem

- **Finding:** the audit proposed restarting interrupted Crocodial pulls from page 1 (CROC-05). Reading the run limits showed that a top-up longer than ten pages would then restart every run and never finish, and a full read of a large account would never mark anything missing. Re-reading one page back covers the same risk without either failure.
- **Prevention:** before implementing a proposal from the register, check it against the limits it runs under (page caps, time budgets, the size of the largest account). The register records the reasoning of the day, not a decision.

### L-25 One UPDATE over several rows, with a trigger that looks at the other rows

- **Problem:** `daily_report_submit_fix_test.sql` failed on one full run and passed on the next, with the same code ("no Team Lead is set for the member of a two-lead team").
- **Cause:** the test moved two Team Leads and a member into a team in **one** `update`. `private.tg_profiles_manager_guard` gives a member joining a team its sole Team Lead (`private.sole_team_lead`). Rows are updated in physical order, so when the member's row came after exactly one of the leads, that lead was its "sole" lead. Nothing in the product is wrong.
- **Fix:** two statements, leads first (batch 7).
- **Prevention:** when a row trigger reads other rows of the same table, set up test data in the order the real workflow uses, one statement per step. A SQL test that fails once and passes on a re-run is order or time, never "flaky" without a cause.


### L-26 A test runner trusts whatever server the environment names

- **Finding (6 Dec 2026, CI audit):** `run.sh`, `run-api.sh`, `run-worker.sh` and the e2e runners drop and create a database on whatever
  `PGHOST` names, and create roles and change role grants, which are server-wide. `TEST_DB` reaches `psql -d`, which also accepts a whole
  connection string. One wrong environment variable (or a tunnel on `localhost`) and a test run changes a real server's roles.
- **Fix:** `supabase/tests/test_db_guard.sh`, called first by every such runner; tests in `test_db_guard_test.sh`, including that each
  runner refuses a remote host.
- **Trap found on the way:** "the server has `supabase_admin`" looked like the obvious sign of a real Supabase server, but
  `scripts/ops/restore-drill.sh` creates that role (without login) on scratch servers, which would then refuse every suite. The guard
  looks for a Supabase role that **can log in**, the CRM in the `postgres` database, or the `_supabase` database.
- **Prevention:** a new script that drops, truncates or creates roles calls the guard first. Check a "sign" against every script that
  builds a scratch server before relying on it.

### L-27 Skipping CI work without breaking required checks

- **Rule:** select work with a job's `if:` (a skipped job counts as passed for a required check), never with the workflow's `paths:` (a
  workflow that does not start never reports, and a required check waits for ever). `ci.yml` selects only the database suite, only on pull
  requests (`scripts/ci/database-suite-needed.sh`); pushes to `staging` and `main` run everything.
- **Traps:** the `job` context (a service container's port) cannot be used in a job's `env:`, only in steps; and `vars` in `runs-on`
  is valid even though older linters (the WebAssembly `actionlint` on npm) call it undefined.

### L-28 `watchPosition` reports passing errors between fixes (verified, Chromium)

- **What:** while `navigator.geolocation.watchPosition` runs, Chromium calls the error callback with `POSITION_UNAVAILABLE` after a
  position change, and a watch with a `timeout` reports `TIMEOUT` whenever a fix is late; the watch keeps running and later fixes still
  arrive. Code that stopped on the first error took one reading instead of five (found by `ui_office_locations.test.mjs`).
- **Rule:** stop a watch only on `PERMISSION_DENIED` or at your own deadline; remember the last other error and report it only if no
  reading arrived (`captureReadings` in `src/lib/officeLocations.ts`). `getCurrentPosition` (the punch card) is not affected.

### L-29 Measuring a security-definer function: three ways to get a wrong number

- **Finding (6 Dec 2026, batch 9, `chat_unread_summary`):** the first profile of the chat access check said 6 s for 2,000 chats, then 1 ms.
  Both were wrong.
  - Run `set role authenticated` and then select from a table to feed the function, and **row security on that table** runs its own
    policy per row (here `chat_access` again). The function itself is security definer and reads without it. Profile the inner calls as the
    owner, with only `request.jwt.claims` set.
  - `select count(*) from (select f(x) ...)` **does not call `f`**: the planner drops an output column nobody reads. Use `count(f(x))`.
  - A fixed cost per call hides on small data: the first set-based version asked `direct_lead_of` for every Team Member on every call, so
    on the 570-person test database it was slower than the old body (60 ms against 20 ms) while over 100 times faster at scale. Time both
    sizes.
- **Also:** the cost of the old body in an equivalence test is people × chats × 3 ms; a test that compares every person on a few hundred
  chats took 13 minutes. Choose the people whose answer can differ (here: the departments that have chats, one head each) and say why.

### L-30 A re-run of an older migration narrows a check list a later one widened (verified, scratch database)

- **What:** SQL tests re-apply their own migration so they test its definitions even when a later migration redefined them. A migration
  that writes `drop constraint if exists ...; add constraint ... check (kind in (...))` puts back its own, shorter list. Once rows hold a
  value only the later migration allows (Phase 3b's `TASK_LINKED` history entries), re-running the older file fails with "check constraint
  ... is violated by some row". Run in date order once, as the owner does, it never shows.
- **Rule:** replace a check list only while it lacks the newest value this migration adds:
  `if not exists (select 1 from pg_constraint where conrelid = '<table>'::regclass and conname = '<name>' and pg_get_constraintdef(oid) like '%NEWEST%') then drop ...; add ...; end if;`
  in a `do $$ ... $$` block (`20270414000600_dev_ticket_triage.sql`, `20270414000700_dev_ticket_task_links.sql`). A test that needs a later
  migration's definitions re-applies that later file, not the older one.
- **Known limit:** migrations from before this rule still drop and re-add their lists, so on a long-lived scratch database that already holds
  newer values (`crm_dev`), their tests fail for this reason; the full suite on a fresh database is the check.

### L-31 A redefinition copied from an older body undoes the change in between, and the tests do not see it (verified, scratch database)

- **What:** two AI Studio migrations redefined a function from a body older than the latest one: `20270415002000` (Phase 7b) took
  `private.ai_studio_report_row` from `20270219000100` and dropped the `sentToHrAt` and `tlReviewedAt` keys that `20270302000100` had added;
  `20270415002300` (Phase 8a) took `private.tg_ai_studio_task_stage` from `20270414000300` and brought back the rule that a typed task whose
  type needs no approver may be completed from the progress form, which `20270414001600` (Phase 5d) had replaced with the sign-off.
- **Why the SQL suite missed both:** each test re-applies its own migration first (L-30), so the test of the middle migration ran against
  its own body and passed, and no later test checked the behaviour. Only the API suite, which runs against all migrations in date order,
  caught the first one ("the Team Lead approves (final); it is sent to HR"). The second showed only when a check was written for it.
- **Rule:** before redefining a function, take the body from the **latest** definition (`AGENTS.md` §3), and diff yours against it: every
  hunk should be your change. The test of a migration that redefines a function also checks what the function did before (one check is
  enough), so that a body copied from the wrong file fails there.
- **Check used:** for every function a branch redefines, compare the JSON keys, `raise exception` messages and `private.*` calls of each
  definition with the previous one, and read every difference that is lost. On the AI Studio stack it found these two and three intended
  changes (a reworded message, 5d's sign-off message, `ai_studio_on_task` in place of `ai_studio_can_see_task`).

### L-32 A test that measures "last week" shares people with a suite that books things "now" (verified, scratch database)

- **What:** `demo_performance_test.sql` counted the demos of last week for `dm_tc`. `demo_runtime_test.sql`, which runs earlier, books demos
  for the same people at `now()` ± 90 minutes. In the first hour or so of an India week (just after Monday 00:00 IST) some of those fall in
  the previous week, so "2 of 3 booked" became 2 of 5 and the database suite failed on `staging` and on every branch. Re-running the same
  file on the database it left behind reproduced it; mid-week it always passed.
- **Rule:** a test that checks exact counts for a past period uses a period no other suite's "now" can reach (here the week before last), or
  its own people. A test that relies on another suite's "now" data counts it across both sides of the boundary it may straddle.
- **Also:** time-of-day failures look like flakes. Note the India time of a failure (`TZ=Asia/Kolkata date`) before re-running.

### L-33 A browser test that reads `innerText` sees the text as drawn, not as written (verified, `ui_team_tasks.test.mjs`)

- **What:** four checks of the Team Tasks browser test failed on the first run although the screen was right: a badge written `Overdue`, a label `Work started` and a
  pill `Latest` are drawn in capitals by Tailwind's `uppercase`, and Playwright's `innerText` applies `text-transform`.
- **Rule:** assert visible text from a styled label with a case-insensitive pattern (`/overdue/i`), or read `textContent`, or match with `getByText`. Do not "fix" it by removing the
  style. Assert exact wording (`Completed 2 days late`) only on text that is not transformed.

### L-34 A permission that only some roles hold can be undone by an older, wider action (verified, `delete_crm_profile_test.sql`)

- **What:** Delete CRM (`20270418000100`) is for the Super Admin and authorised HR only, and it closes the account with the existing status
  `REVOKED`. The existing status change (`set_user_status`, the "Restore" in Team Members & Access) is open to a person's managers, so a
  Department Head could have restored a profile HR had just deleted: the new rule would have been one click deep.
- **Rule:** when a new, narrower permission reuses an existing state, look for every action that can leave that state and give it the same
  rule (here a `before update of status` trigger on `profiles` that only the deleting authority passes; sessions without a signed-in person,
  such as the SQL editor, are not blocked). Test the reverse action by a role that may do the forward one elsewhere.

### L-35 Never write `document.body.style.overflow` yourself: the app already locks the page for any full-screen pop-up (verified, `ui_team_tasks_scroll.test.mjs`)

- **What:** after the Team Tasks details closed, the page behind stayed frozen until a refresh. `watchOverlays()` (`src/lib/overlayScrollLock.ts`, started in `main.tsx`) locks the page for
  any fixed, high-z-index element that covers 90% of the screen, using the counted lock in `src/lib/scrollLock.ts`. `TaskDetails` also saved and restored `body.style.overflow` by hand.
  The panel saved `''` and set `hidden`; a frame later the watcher saved `hidden`; on close the panel restored `''` and the watcher then restored `hidden`. This is the same mistake
  `scrollLock.ts` was written to end, made again by a component that did not use it.
- **Rule:** a pop-up that needs the page locked calls `lockScroll()` and releases what it returns. Do not read or write `document.body.style.overflow` in a component. A full-screen pop-up is
  locked by the watcher anyway; calling `lockScroll()` too is harmless because locks are counted.
- **Test it with the watcher running:** a browser harness that does not call `watchOverlays()` never shows this bug (the earlier Team Tasks tests passed). The harness for the details now
  starts it, and the test closes the panel every way and with another lock held in either order.
- **Also:** do not put a callback prop in the dependency list of an effect that locks the page or moves focus (a parent that passes a new function each render re-runs it); keep the latest
  in a ref. Size full-screen panels with `dvh`, not `vh`.

### L-36 An allocation record taken after the insert sees a world the insert already changed (verified, scratch database)

- **What:** the first version of `demo_book` (migration `20270419000100`) listed the candidate Business Associates for the allocation record
  after it had inserted the hand-over (`ba_contacts`) and the demo. The hand-over fixes the client's Business Associate, so the candidate
  query returned only that person, and "the Department Head sees every candidate" failed: the record said one candidate where there were three.
- **Rule:** whatever explains a decision (candidates, ranks, "why") is computed in the same transaction **before** the rows the decision
  writes, and passed to the code that records it (`private.demo_allocation_candidates`, then `private.demo_allocation_record`).
- **Also:** `demo_pipeline_test.sql` re-applies the old migration `20270316000100`, so it tests the old definitions of the demo functions; the
  new ones are tested by `demo_allocation_availability_test.sql`, which re-applies `20270419000100` (the same pattern as L-30 / L-31).

### L-36 A demo fixture at "now() + N days" depends on the hour the suite runs once demos check availability (verified, scratch database)

- **What:** Appointo V1 (migration `20270423000100`) made the Business Associate's own demo form check working hours, Sundays and holidays.
  `business_associate_test.sql` and `telecaller_ba_sync_test.sql` booked demos at `now() + interval '2 days'`, which falls outside the
  working hours or on a Sunday depending on when the suite runs, so they failed at some hours only.
- **Rule:** a test demo is booked at a fixed working time: `test.work_at(n, 'HH:MM')` (the n-th Monday–Saturday without an office holiday,
  at least two days ahead, in Asia/Kolkata). Create such a helper as the owner (`reset role` first, then `set role authenticated` again): a
  function created in schema `test` while the role is `authenticated` fails with "permission denied for schema test".
- **Also:** a presenter's "recent demo" access must end when the client is reassigned, or a former holder keeps reading the client through the
  demos they gave as its holder (`business_associate_test.sql` "BA Alpha no longer has it" caught it).

### L-36 A Zod `superRefine` stays silent while any other field is invalid (verified, `ui_accounts_desk.test.mjs`)

- **What:** the manual income form (round 2, `20270421000100`) checked "Other needs its name" in the schema's `superRefine`. Zod runs a
  refinement only after the object itself has parsed, so with the payment method still empty the form showed "Choose the payment method"
  and nothing about the missing name; the person fixed one field, pressed Save again and only then saw the second message.
- **Rule:** a rule that ties two fields together stays in the schema (the server needs it), and a form that shows all its errors at once also
  checks it itself before calling `safeParse` (as `ManualIncomeForm` does for the department, the side and the Other name).

### L-37 A shared figure that one role reads with an addition becomes two figures (verified, scratch database)

- **What:** round 1 of the Accounts desk (`20270323000100`) added manual income on top of the shared Accounts totals only for the desk
  accountant. The other accountants, the Super Admin overview and Super Admin → Departments → Accounts kept verified payments only, so the
  company had two incomes for the same month, and every consistency test had to know which one it was comparing.
- **Rule:** an amount that belongs in the company's figures goes into the one shared function each screen reads (here
  `private.manual_income_active` inside `accounts_finance_summary`, `_by_department`, `_trend`, `dashboard_overview_departments` and
  `dashboard_company_overview`); a role-specific function returns the shared result rather than adding to it. `accounts_desk_round2_test.sql`
  checks that the desk, the shared, the Super Admin company and the Super Admin departments figures are equal.

### L-38 Widening a function's result makes every earlier file that defines it impossible to re-run (verified, scratch database)

- **What:** `20270422000100` added a `division` column to `private.desk_invoice_rows` (a `returns table` function), with `drop function if
  exists` first so it runs twice. The earlier file `20270421000100` defines it with `create or replace` and the old columns; once round 3 had
  run, re-applying round 2 failed with `cannot change return type of existing function`. Production never re-runs round 2, but three database
  tests re-apply it inside their transaction (the L-30 pattern), so the suite stopped there.
- **Rule:** when a migration changes a function's result columns, search `supabase/tests/` for files that `\i` an earlier migration defining
  it; there, `drop function if exists` it before that `\i` and re-apply the new migration after it (as `accounts_desk_test.sql`,
  `accounts_desk_round2_test.sql` and `accounts_other_customers_gst_test.sql` do). Say in the feature's rollout notes that the earlier file
  needs the drop if anyone re-runs it by hand.

### L-39 A feature gated by an empty hand-kept list is "merged and deployed" but invisible (verified, CI and Cloudflare checks on `f345212`)

- **What:** the Accounts desk (rounds 1 to 3, `20270323000100` to `20270422000100`) showed Customers, GST, manual income and the Other "+"
  only to profiles listed in `accounts_desk_members`. Every migration left the list empty, and `GET /accounts/desk/me` turned any refusal or
  error into `false`, so the dashboard quietly kept the old menu. The pull requests were merged to `main` and Cloudflare Workers Builds
  deployed them successfully, yet the owner saw nothing on the live CRM and reported the work as "not reflected in production".
- **Rule:** when access to a new screen depends on data the owner must add by hand (a list, a flag, a setting), say so as the **first** item
  of the pull request and of the rollout notes, give the exact statement and a read-only check, and prefer a rule derived from the role when
  the owner agrees. "Merged" and "deployed" are not "visible": state which login will see the feature and what that login needs.
- **Fixed by:** `20270423000100` (every active Accounts staff member, decided by the owner) and the round-4 line of
  `supabase/diagnostics/accounts_desk_check.sql`.

### "Merged" is not "visible": Accounts desk rounds 1 to 4 (verified in the repository, 2026-12-11)

* **Known limit / trap.** Rounds 1 to 4 of the Accounts desk were merged and are on `main`, yet an Accounts employee on the live CRM may see none of
  them: the desk (GST, Customers, manual income, Other "+") is shown only when `accounts_desk_me()` is true, which until `20270423000100` needed a
  hand-kept list that was empty, and every round's functions exist only after its migration is run by hand in the Supabase SQL editor. A green PR,
  a deploy and a build prove none of that. Check `supabase/diagnostics/accounts_desk_check.sql` on the live database after each round.
* **Decision.** The Accounts page is now part of the address (`/accounts/dashboard/:id/finance/expenses`), like the Support dashboards; a page
  remembered only in the browser cannot be linked to or opened by a reviewer.
* **Pattern.** A screen test that mounts the real dashboard (`ui_accounts_navigation.test.mjs`) found a real overlap (the Other card's + button
  over its rename controls) that the component-only tests could not see.

### Adding an argument to a database function, and tests that re-run an old migration (verified, 2026-12-16)

* **Trap.** `create or replace` with a new argument list creates a second function (an overload) next to the old one, and a call with only the
  old arguments is then "not unique". A test that re-runs the older migration (to prove it is safe twice) brings the old overload back.
* **Pattern.** `drop function if exists <old signature>` first, then create the new one with the new argument last and `default null`, so old
  callers keep working. In the test that re-runs the old migration, run the newer migration again right after it
  (`career_talent_pool_test.sql` does this for `20270509000200`). The server sends the new argument only when it has a value, so the code
  also works before the migration is run.
### L-40 A screen that looks a name up in a list read under a narrower rule than the record it names prints "Unknown" (verified, scratch database)

- **Problem:** Team Tasks rows and "Assigned by" lines read "Unknown" for some people, while the Daily Reports panel for the same person showed the right name, designation and department.
- **Where:** `src/lib/workTasks.ts` (`useWorkTasks`), `nameOf()` in `src/components/tasks/TaskParts.tsx`, `private.can_view_profile` against `work_tasks_select` / `private.can_view_work_task`.
- **Cause:** the screens read `profiles` under row-level security and looked each task's assignee and assigner up in it. A task is readable by its giver, its taker, everyone in its chain and the department's head; a profile only inside the caller's **active department** (heads) or own team. An Operations Head's task to the head of another department, a Department Head's task from the Operations Head, and a person who moved team all gave a readable task and an unreadable profile. The Daily Reports panel asks `employee_daily_reports`, which reads the profile on the server, so it was right.
- **What did not work:** widening `profiles` read access (it would list people nobody may list; rule 4 of `AGENTS.md` §0.3); a frontend fallback that hides the word (the name is still missing); the first version of the fix, which re-checked all 1000 tasks one by one with `private.can_view_work_task` (3 to 6 s for an Operations Head).
- **Fix:** `public.work_task_people()` (security invoker, so the table's own policy picks the tasks) plus `private.work_task_people(uuid[])` (security definer): the name, role, team, department, status and title of the people on the readable tasks and updates; a person the caller may already read costs one cheap check, any other stops at the first readable task. `useWorkTasks()` returns a `directory` for lookups next to `people` for pickers. Migration `20270509000200`; the code works before it is run.
- **Prevention:** when a screen shows a name for a record, ask which rule reads the name and whether it is the rule that reads the record. Never list a name through a policy that is narrower than the record; add a function that follows the record's own rule. Do not put extra people in a list a picker also reads.
- **Proof:** `supabase/tests/work_task_people_test.sql` (reproduced the missing name on the scratch database before the fix; each role afterwards; `profiles` still hides the head), `supabase/tests/ui_task_names.test.mjs`; 35 to 50 ms for 1000 tasks as Department Head, Operations Head and Super Admin.

### L-41 A SECURITY INVOKER function in `public` that names a `private.` function needs the caller to have USAGE on schema `private` (verified: live database, then scratch database)

- **Problem:** `POST /rest/v1/rpc/work_task_people` answered 403 on the live site although the grants on the two functions were right.
- **Cause:** PostgREST answers 403 for SQLSTATE 42501. The SQL body of an invoker function is looked up when it runs, as the signed-in role, so `private.work_task_people` needed USAGE on schema `private`. The repository grants it (`20261006000200`), the live database did not have it (`supabase/diagnostics/work_task_names_check.sql` section 5: `authenticated_can_use_private_schema = false`). Policies and SECURITY DEFINER functions never notice: they run with the owner's rights or with names already resolved.
- **Fix:** migration `20270516000100`: a SECURITY DEFINER door in `public` (`work_task_people_for(uuid[])`) that reaches `private.*` as its owner; `work_task_people()` calls the door. Nothing is granted on `private`.
- **Prevention:** a function that is called by `authenticated` and names `private.*` must be SECURITY DEFINER (or the schema grant must be part of the test). Test it with `revoke usage on schema private from authenticated` (section 5c of `work_task_people_test.sql`), and check the live grants with section 5 of the diagnostic. A 403 from PostgREST is a permission error: get the response body (`code`, `message`) before guessing.
- **Proof:** reproduced on the scratch database (403, `42501 permission denied for schema private`); after the migration 200 for Super Admin, Department Head, Team Lead and Team Member with the grant revoked, and `anon` refused.

### Sales Automation API: sync cursors, JSON numbers and the customer code (verified, 2026-12-17)

* **Trap: a bigint in JSON.** A cursor position emitted as a JSON number (an audit-log id, `9223372036854775807`) is read by JavaScript as a double and
  comes back as `9223372036854776000`, which the database then refuses. Cursor positions are **text** (`jsonb_typeof = 'string'` is tested).
* **Pattern: a sync feed that never misses.** Page by a keyset `(updated_at, id)` taken from the server's own `now()` (the customers trigger stamps it), serve
  only rows older than a settling window (10 s) because a transaction that began earlier can commit with an older time, and move an exhausted cursor to
  the settled horizon, never to "now". Delivery is at-least-once; the receiver upserts by id. Deletions have no row left: read them from the
  append-only audit log with their own position in the same cursor.
* **Pattern: a service that is not a person.** Keys with a fixed prefix, only the SHA-256 hash stored, shown once; the server calls
  `service_role`-only `security definer` functions that re-check the key and the key's department list themselves, so a mistake in the route cannot widen access.
  Tables get RLS and no policy; the management functions are `authenticated` and check `private.is_super_admin()`.
* **Test-fixture trap.** `customers.created_at` and `updated_at` are forced to `now()` by `tg_customers_before_write`: a fixture that needs distinct
  creation times sets `session_replication_role = replica` for one statement (scratch database only).
* **Observation (not changed here).** `customer_code` is `'CUS-' || lpad(nextval(...)::text, 5, '0')`: `lpad` TRUNCATES, so from the 100,000th customer
  the code is cut to five digits (`CUS-10000`) and collides with an earlier customer. Found while loading 200,000 test customers. Open question for the owner: widen the code before the customer count nears 100,000.
* **Trap: a migration that changes a function's argument list breaks every older test that re-runs an older migration.** `create or replace function` with a different
  argument list creates an *overload*, it does not replace. `20270525000100` replaced `recharge_rm_choices()` and `recharge_rm_report(...)` with versions that take one more
  argument (it drops the old ones first), so a test that `\i`s `20270522`/`20270524` after it would bring the old signatures back and PostgREST would see two functions of one name.
  The older recharge tests now re-run the later migrations too (22, 24, 25), and their privilege checks use the new signatures. Verified on a scratch database; known limit:
  pasting an older recharge migration after a newer one on a live database has the same effect, so run them in order.

### Sales leads from a Google Sheet: an integration that writes (verified, 2026-12-19)

* **Pattern: a key that must write acts as a person, for one transaction.** The bulk function sets `request.jwt.claims` (`set_config(..., true)`) to the
  Sales Department Head of the row's department, exactly as `private.sheet_sync_act_as` does, then calls the existing `lead_upload_evaluate`,
  `create_lead` and `lead_upload_finish`. No permission rule was copied: owner eligibility, duplicates, department, attribution and notifications
  are the existing ones, so they cannot drift. The cost: a department without an active Sales Department Head cannot receive uploads (refused row by
  row with that reason).
* **Trap: widening a read-only key by shipping a write endpoint.** Keys already handed to other teams were read only. Write is a separate column
  (`allow_lead_upload`, default false) the Managing Director switches per key; the function checks it itself, not only the route.
* **Pattern: idempotency that survives a split request.** One request can span departments, and each department needs its own actor and lock, so the
  stored unit is `(integration, batch_id, department)` (unique index with `coalesce(department_id, zero uuid)` because a null does not collide).
  The replay returns the stored rows; the stored content hash makes "same id, different rows" a 409.
* **Trap: the Add Lead mobile rule rejects invented numbers.** `mobileProblem` refuses numbers such as `9000000001` as "not a real mobile": use
  realistic synthetic numbers (`98765 43211`) in API and unit tests (the SQL layer only checks the shape).
* **Trap: spreadsheet cells.** A CSV cell that starts with `=`, `+`, `-` or `@` runs as a formula when opened; `csvCell` writes it as text. Sheet cells
  come from `getDisplayValues()` so a mobile number is never `9.0E+9`.
* **Testing an Apps Script without Google:** load the `.gs` text in `node:vm` with fakes for `SpreadsheetApp`, `UrlFetchApp`, `PropertiesService`,
  `LockService` and `Utilities` (`sales_leads_bulk_unit.test.ts`). It proves the logic, the request shapes and the retry; it does **not** prove
  Google's runtime, quotas or consent screen.

### Sales pipeline Phase 2: interest and pitch next to workflows that already own the same facts (verified, 2026-12-19)

* **Decision: derive a status that another workflow already owns, do not copy it.** The spec lists four states per service (interested, quoted,
  purchased, activated). Purchased is "the lead passed Accounts" (`lifecycle_stage` ONBOARDING or CUSTOMER) and activated is
  `customer_services.activation_confirmed_at`. `lead_interests` computes them on read, so no handover, payment or subscription function was
  edited and the two can never disagree. Only INTERESTED and QUOTED are stored (a check constraint), and Sales cannot write the others.
* **Trap: `customer_services` already carries plan, price and duration for the subscription** (`20261101000100`, `20261210000200`). The new
  interest row holds only the pre-sale facts (package, price told, billing, quantity, remarks); it has no duration or activation columns.
* **Pattern: a per-lead detail table read only through a function.** RLS on, no grant and no policy, the function calls
  `private.can_access_customer` once, not per row (the policy-per-row shape is the known slow one, `DATABASE_GUIDE.md` §5).
* **Trap: the test helper tables are not readable by `anon`.** A SQL test that switches to `set role anon` cannot read its own temp table of
  ids; use a literal id there (the refusal comes before the function runs).
* **Trap: invented fixtures collide in the full run.** A mobile number such as `9876541103` or a lead name prefix can exist in another suite's
  data. Count only inside your own departments, and name a fixture lead so it does not match a `like 'Your prefix%'` count in the same test.
* **Decision: compute a status that other workflows already move, do not store a second copy.** The 11 sales stages are `private.sales_stage_of(...)`
  over `lifecycle_stage`, `lead_status`, the owner's role and one nullable `customers.sales_stage`; a stored stage counts only while it agrees with
  `lead_status`. The lead form, assignment, the sheet upload and Accounts keep working and are all recorded by one AFTER trigger that compares the
  computed stage before and after, so no existing function was edited.
* **Trap: nothing in the app set `lifecycle_stage = 'LOST'` before Phase 3.** The value existed (screens map it) but no function wrote it.
  `private.tg_customers_lifecycle_guard` lets `lead_status` change only while the customer is a lead, and on insert only LEAD or CUSTOMER.
* **Trap: a plain `update customers set owner_id` in a SQL test as superuser fails** ("You cannot assign customers to this user"): the ownership
  trigger reads the signed-in person. Switch to `authenticated` and `test.login` the head who would do it.
* **Pattern: pass a reason to a trigger with `set_config('crm.x', v, true)`** (transaction-local) from the function that updates, and read it with
  `current_setting('crm.x', true)` in the trigger; reset it afterwards so a later statement in the same transaction is not tagged.
* **Pattern: a scoped row source for a read model.** `private.sales_pipeline_rows(filters jsonb)` (security definer, no grant) holds the caller's scope
  written on the row (the role, department, team and id looked up once as initplans, as `customer_pipeline_counts` does) and the filters; the public
  functions only aggregate or page over it. One place decides who sees what, and the board cannot disagree with the lead page.
* **Trap: per-group sub-selects over a CTE are quadratic.** The first overview scanned `rows` once per employee (five sub-selects each); one grouped
  pass (`group by owner, department, stage`, then re-grouped) took it from about 320 to 170 ms at 30,000 leads and does not grow with the number of employees.
* **Trap: customers Support imported are `CUSTOMER` rows too.** A "Won" count over `lifecycle_stage in ('ONBOARDING','CUSTOMER')` counts them; restrict to
  `coalesce(acquisition_division, 'SALES') = 'SALES'`. In a SQL test, make one with `app.attribution_edit = '1'` (a Support member cannot own a customer).
* **Trap: a superuser SQL test inherits the last `test.login`.** After `reset role` the JWT claims remain, so an `insert into customers` is checked as that
  person ("You cannot assign customers to this user"). Clear `request.jwt.claims`, or set it to the owner, before the insert.
* **Trap: a browser test of a filter bar has to open the phone fold first.** `PhoneFold` hides the filters below 768 px; click its toggle before `selectOption`.
* **Trap: a lead's services are `customer_services`, not `lead_service_interests`.** The form's services live in `customer_services`; the interest table
  holds only what Sales saved (status, package, price). A report over the interest table alone misses every lead nobody has edited (3 of 7 in the test).
  Join the two as `public.lead_interests` does (`coalesce(i.status, 'INTERESTED')`).
* **Trap: the pitch screen refuses a follow-up date in the past, a missed-follow-up report needs one.** `lead_pitch_add` raises "Choose a follow-up date from
  now to a year ahead". In a SQL test insert the history rows directly, with explicit `created_at` so "a later entry exists" is deterministic.
* **Trap: a CEO cannot be a second Sales head of the department they supervise.** The one-Sales-head trigger refuses it; give the CEO their own home
  department and grant the supervised one in `operations_head_departments` (that is how a real CEO is set up).
* **Pattern: one read function per report family, named by the caller.** `sales_pipeline_report(report, filters)` answers nine reports from the scoped row
  source of the board; a role that may not see one gets `restricted: true` and no rows (a stable answer the screen can explain), not an error.
* **Trap: a hidden filter must not stay active.** A date set on the follow-up report kept being sent (and counted) on the others while its field was
  hidden; the browser test caught it. Send and count only the filters the current view shows.
* **Trap: a browser test of a table report waits on text that also exists in a filter `<option>`.** `getByText('Referral')` resolves to the hidden option
  first; wait inside the table (`getByTestId('report-table').getByText(...)`).
* **Trap: a debounce that resets the page fires on opening, too.** `SalesRoleSection` ran `setTerm(search); setPage(1)` 300 ms after it mounted, with the same
  empty search, so a "Next page" clicked in the first 300 ms went back to page 1 (and `ui_sales_role_dashboards` failed about half its runs, on `main` too).
  Reset the page only when the applied search text differs from the last one applied.
* **Trap: `private.notify` and `notify_once` skip a notice whose recipient is the signed-in user.** Fine for "a manager did something to you", wrong for a notice about the person's
  own action (their demo, their call): nothing is sent and nothing fails. Write the `notifications` row directly (as `private.sm_emit` does) and test it with the recipient logged in.
* **Trap in SQL tests: a sub-select in the same statement cannot see the row a function inserts in that statement.** `select f() is null and (select ... from t where key = 'x') = 'y'`
  is null, so the check fails for the wrong reason. Make the call and the check two statements.
* **Trap: `array_agg` of no rows is null, so `coalesce(that, old_value)` silently ignores an empty list.** Validate "empty list" before the update (a rule with no roles was accepted and did nothing).
* **Trap: `case x when null` never matches.** Use `when x is null`. (It would have made every Sales Executive "not eligible".)
* **Pattern: an append-only ledger with `before update` raising, a unique `dedupe_key` and `insert ... on conflict do nothing`,** so retries, triggers and cron replays award and send nothing twice;
  a mistake is a reversal row (`reverses_id` unique: reversed once). Deletes stay possible so a deleted profile still cascades.
* **Pattern: a clock you can pass in.** `sm_emit(..., p_at)` takes the time of the event, so the quiet hours, the cooldown and the India day are tested at exact instants and in a UTC session.
* **Trap: joining mappings to calls counts a call once per mapping row.** A Crocodial extension can have an `APPROVED` and a `REVOKED` row for the same person; a plain join to
  `crocodial_employee_mappings` doubles the calls. Join a `select distinct connection_id, external_employee_id` and keep `private.croc_person_at(...) = person` for the date check.
* **Trap: a customer's team and acquisition division come from the owner at insert.** `customers_before_write` takes the team from the owner, so a test lead "in the Support team"
  owned by a Sales person is a Sales lead. To get a Support-acquired lead, create it owned by a Support employee, then change the owner (the acquisition never changes).
* **Pattern: re-awarding after a reversal.** A unique `dedupe_key` plus an append-only ledger would forbid giving points back when a demo becomes valid again. Treat an activity as awarded
  only while its newest award is not reversed, and store a later award as `<key>#<n>`; reversal takes the newest standing one. A test that re-runs an older migration (test 142 re-runs
  the foundation) restores the older function body, so each test file must `\i` every migration it needs, in order.
* **Pattern: one scheduled hook per feature on the existing 5-minute run,** `.catch`ed so a failure never stops the attendance reminders, answering `skipped` when the migration is not run
  (`isMissingFunction`) or the feature is off, and bounded by a time budget and a row limit so a late run catches up on the next one.
* **Pattern: a self-service read API that cannot name another person.** The four employee functions of Sales Motivation take no profile id and read `auth.uid()` only; the test lists
  `pg_proc.proargnames` and fails if one ever gains a `profile` / `user` / `employee` argument, and the API's strict query schema makes `employee=x` a 422. Cheaper to prove than a refusal per role.
* **Pattern: add a section to the shared Notification Center instead of a menu entry in every dashboard.** One component that renders `null` for the people it is not for (not eligible, system off,
  migration not run: the API answers "not eligible", never an error) needed no change in the Telecaller, Business Associate or member navigation.
* **Trap: a browser test reads a button's visible text, not its `aria-label`.** The unread dot is only in the label; read the label with `getAttribute('aria-label')`. And an `en-IN` number reads `1,25,000`.
* **Trap: `numeric` columns come back from PostgreSQL JSON as `6.00`.** `(j->>'target')::int` fails on it; cast to `numeric` in tests, and expect numbers (not strings) in the API shape.
* **Trap: a hook dependency on a new array each render loops forever.** A test stub of `useNotifications` must return a module-level constant for `notifications`, or `useEffect(load, [notifications])` re-runs on every render.
* **Pattern: one database function decides the scope of a leaderboard** (`sm_scope_people`), and every read function joins to it. The screens for the Managing Director, a Department Head and a Team Lead are the
  same component; what differs is only what the database returns (`scope` says which). Out-of-scope ids answer `NOT_FOUND`, not `FORBIDDEN`, so nobody can learn who exists elsewhere.
* **Trap: PostgreSQL 16 has no `min(uuid)`.** Use `(select id from t order by id limit 1)` in tests.
* **Trap: the `authenticated` role cannot call `private.*` helpers**, so a test check run as that role must use `current_date`, not `private.sm_day()`.
* **Trap: the engine's triggers add points and events of their own.** A test that inserts a demo gets the demo points automatically; computing the expected totals from what the test inserted
  double counts. Count the test's own people by name (the template database has other Sales employees) and read the day's events from the table instead of assuming them.
* **Trap: a browser-test label is not unique.** `getByLabel('Department')` also matches a region whose `aria-label` starts with it, and a button named `... Emp 1` matches `... Emp 10`. Give filters their own
  `aria-label` ("Department filter") and use `getByRole(..., { name, exact: true })`.
* **Trap: a plpgsql function cannot take a `record` parameter.** Pass the columns (`r.points, r.calls, ...`) or use a composite type. A `case ... end` inside an `if` condition needs parentheses to parse reliably.
* **Trap: a push queued inside the 5-minute run waits one cycle** when the delivery step ran earlier in the same call. The motivation run sends its own queued pushes after it writes them (bounded to 30 and 7 seconds).
* **Trap: `test.team()` and `test.dept()` obey row-level security.** Called as another department's head they return null, so "cannot set it for that team" passes because there is no id, not because of the permission
  check. Look the ids up as the superuser (a `security definer` helper) before testing a refusal.
* **Trap: checking a permission against an id the browser sent next to the real one.** A function that takes both a team and a department must look the department up from the team; test the refusal with the caller's own department id
  sent along.
* **Trap: "today" in a test.** `now() - interval '2 hours'` is yesterday just after India's midnight; start today's rows at India's midnight plus a minute.
* **Trap: a scheduled run with a cap per call** (300 people in the motivation run) does not reach everybody in one call on the database of the full suite, which holds more people: call it until all were seen.
* **Trap: an `sr-only` text in a table that scrolls sideways can widen the whole page.** It is absolutely positioned, so an `overflow-x-auto` box without `relative` does not contain it. It shows only where the text is wide enough
  (22 px on GitHub's fonts, nothing locally). Put `relative` on the box; test with wider text (`letter-spacing`).
* **Pattern: put what was said in the dedupe key.** The new-target message keeps the number and the start in its key, so the next change can tell whether the person already knows it.

### L-42 A span inside a heading does not take the heading's font, and the first animation frame can run time backwards (verified, `ui_proposal_site.test.mjs` and screenshots)
* **Trap: fonts.** `src/index.css` sets `*, ::before, ::after { font-family: var(--font-body) }` and gives headings `var(--font-heading) !important`. A
  `<span>` inside an `<h1>` therefore renders in the **body** font, not the heading's. Splitting a title into spans (to animate its words) silently
  changed the client proposal's serif titles to the sans face. Give such spans `font-family: var(--font-heading)` (the proposal uses `.pp-word *`).
* **Trap: `requestAnimationFrame` time.** The timestamp a frame callback receives is the start of the frame, which can be a few milliseconds **before**
  a `performance.now()` taken just before the loop was started. `dt = now - last` is then negative on the first frame; one canvas scene computed a
  radius from the running time, `arc()` threw on the negative radius and the loop never scheduled its next frame, so that industry's scene stayed
  blank. Clamp the step (`Math.max(0, …)`), in `src/components/quotations/proposalFx.ts`.

### L-43 One WebGL surface for a page full of animated scenes, and when not to wait for a shader (verified in Chromium with software rendering; not measured on a phone)
* **Pattern.** A browser allows few WebGL contexts and drops the oldest. The client proposal has up to four scenes, so `proposalShaders.ts` keeps one
  hidden surface; each scene paints its picture there and copies it onto its own 2D canvas in the same task (`drawImage`), then draws particles over it.
  The drawing buffer is only guaranteed until the task ends, so never keep the returned canvas for later.
* **Trap: asking for `LINK_STATUS` blocks** the main thread until the driver has compiled the shader. Ask `COMPLETION_STATUS_KHR`
  (`KHR_parallel_shader_compile`) first and show the CSS gradient until it is ready.
* **Trap: over-bright colour turns green.** Adding light to gold clips red first, then green, so highlights go lemon. Scale the colour back into range and
  mix the excess towards white (end of `TAIL`).

### L-44 A message that waits for something else needs a run after that something arrives (verified, `api_integration.test.ts`, 23 Dec 2026)
* **Trap:** the demo WhatsApp is queued by the Google Meet link, and was sent only right after the booking request and by the **daily** dispatch.
  A Meet link that came late, or a webhook that answered 503 ("try again in 10 minutes"), therefore waited until the next morning, often after
  the demo. The document said a 5-minute run sent it; the 5-minute route ran reminders only.
* **Rule:** a retry delay in minutes needs a run every few minutes. `/internal/attendance/reminders` now retries the Google sync and the demo messages.

### L-45 A SQL function called once per row from plpgsql is planned again every time (verified, 24 Dec 2026)
* **Trap:** `private.sp_payment_facts` takes 0.07 ms per payment inside one statement and about 1 ms when a plpgsql loop calls it: a `language sql` function keeps its plan only for
  the statement that calls it. A backfill of 20,000 payments took 47 s in a loop and 3 s as two `insert ... select`.
* **Rule:** write a backfill as one statement over all rows (`cross join lateral`), and keep the per-row function for the trigger. Test that both write the same rows.
* **Trap:** `case when ... then` inside a plpgsql `if ... then` needs brackets: the first `then` ends the condition.

### L-46 A large report function: JIT, nulls in least(), and team totals (verified, 24 Dec 2026)
* **Trap:** the planner's estimate for a big `with` statement passes `jit_above_cost`, and compiling took 5.6 of 8 seconds for 100 people. `set jit = off` on the function fixes it. `explain analyze` shows it as a
  slow first node, not as JIT.
* **Trap:** `least(null, 1)` is 1 and `greatest(null, 0)` is 0. "Reached / target, at most 1" without a target therefore counts as fully reached: filter those rows out.
* **Trap:** a department total "of its people" changes when somebody moves. Count by the department stored with the sale.
* **Trap when measuring:** `select r -> 'a', r -> 'b' from (select f() r) x` runs `f()` twice.

### L-47 Tests that fail once in a few runs: two causes found in this repository (verified, 25 and 27 Dec 2026)
* **Trap:** a test that looks for its rows on page 1 of a paged list. Many rows with the same time are ordered by a random id, so the row is on page 1 only sometimes (`sales_motivation_summaries_test.sql`: 9 of
  25 runs failed, 0 of 25 after). Read every page, or filter to the test's own rows.
* **Trap:** measuring a page before scrolling to its end: lazy parts change the height (`ui_proposal_site.test.mjs`). Scroll first, then measure in the same step.
* **Trap in a hand-made chart:** a grid line that is positioned lies above the bars and takes their clicks. Give the lines `pointer-events-none` and the bars `relative`.

### L-48 A new parameter on a function, and a CTE used by several others (verified, 27 Dec 2026)
* **Trap:** adding a parameter with a default creates a second function; dropping the old one helps only until somebody runs the older migration again. PostgREST then answers "could not choose the best candidate
  function". **Rule:** give the extended function a new name and drop the old one.
* **Trap:** PostgreSQL inlines a CTE that is read once, also into a subquery that runs per row: `sales_performance_overview` took 6.9 s, and 2.1 s with `as materialized` on the two CTEs that group people.
* **Trap in a browser test:** right after a click the page is not busy yet, so waiting for "not busy" returns at once and reads the old rows. Wait for the wanted request, then two frames, then "not busy".

### L-49 A motivation notice held back by the daily limit is used up (verified, 28 Dec 2026)
* **Trap:** `private.sm_emit` stores a notice that the daily limit (or, except for an achievement, the quiet hours or the cooldown) holds back under its dedupe key, so the same key never sends again. Right for "today's calls",
  wrong for something that happens once a month. **Rule:** for a rare notice, check the limit first (`private.sp_notices_full`) and come back the next day.

### L-50 A browser test that reads the screen right after a success message (verified, 28 Dec 2026)
* **Trap:** the message ("saved", "removed") shows before the list is read again, and one of the save before can still be on the screen. Reading the list or the last request at that moment fails now and then on a busy machine.
  **Rule:** wait for the thing itself (the changed line, the request), then check it. To prove such a fix, delay every answer of the fake API by 150 ms: the old test then fails each time.

# Stop expense e-mails to Department Heads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pull request 1 of the design: adding an expense (any department, any way) no longer e-mails (or WhatsApps) the Department Head; expense
e-mails still waiting in the queue are cancelled; payment e-mails are unchanged.

**Architecture:** One additive migration drops the trigger that queues `EXPENSE_ADDED` rows (`expense_allocations_mail` on `public.expense_allocations`)
and cancels the waiting ones. The sender (`server/automations/financeDispatcher.ts`) is untouched: it only sends what is queued. The tests that used
expense e-mails to exercise the sender switch to a payment e-mail queued directly.

**Tech Stack:** PostgreSQL / Supabase migrations, plpgsql tests (`supabase/tests/*.sql`), the API integration test (`supabase/tests/api_integration.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-10-customer-sheet-head-owners-cover-credit-design.md` (section 5.1).

## Global Constraints

- Branch from the latest `staging`; pull request into `staging` (AGENTS.md).
- Migration name `20270428000100_stop_expense_mails.sql` (later than every migration on `staging` and `main`; re-check with
  `git ls-tree --name-only origin/staging supabase/migrations/ | tail -1` and the same for `origin/main` just before committing, and rename if needed).
- The migration is safe to run twice, runs pasted as one script, deletes nothing: `drop trigger if exists`, and an `update` that only touches rows still
  waiting.
- Cancelled rows get status `CANCELLED` (already allowed by `finance_mail_events.status`) and the detail
  `Expense e-mails to Department Heads were switched off.`
- `PAYMENT_RECORDED` / `PAYMENT_VERIFIED` e-mails, `finance_mail_queue`, `private.tg_expense_allocation_mail()` (left in place, unused) and the
  sender are not changed.
- No WhatsApp is added anywhere.

## Review Focus

1. An expense with several departments (`accounts_add_expense_split`): no `EXPENSE_ADDED` row for any department. (Task 1 test.)
2. An expense edited after the change (`accounts_update_expense` with new allocations): still no row. (Task 1 test.)
3. An `EXPENSE_ADDED` row that was mid-retry (`QUEUED` with attempts > 0) when the migration runs: cancelled, never sent later. (Task 1 test.)
4. A department with no Department Head: no "no recipient" notice to the Super Admin for an expense any more, while a payment still produces one. (Task 2 test.)
5. The Accounts e-mail log still lists the old expense rows (sent, failed, cancelled) as they were. (Task 1 test.)

---

### Task 1: The migration and its database test

**Files:**
- Create: `supabase/migrations/20270428000100_stop_expense_mails.sql`
- Modify: `supabase/tests/finance_notifications_test.sql` (the block `each department's head gets one e-mail with only its own part`, around line 212)
- No change to `supabase/tests/run.sh`: it already applies every migration (the new one included) before the tests. The test file itself re-runs the
  new migration with `\i supabase/migrations/20270428000100_stop_expense_mails.sql` after inserting the waiting rows (it already `\i`s
  `20261209000400_expense_allocations.sql` the same way at line 12).

**Interfaces:**
- Produces: no trigger `expense_allocations_mail` on `public.expense_allocations`; no new `EXPENSE_ADDED` rows ever.

- [ ] **Step 1: Write the failing test.** Replace the `EXPENSE_ADDED` checks of that block with:
  - `test.check((select count(*) = 0 from finance_mail_events where kind = 'EXPENSE_ADDED' and event_token = (select id::text from ex where name = 'split')), 'an expense for three departments e-mails no Department Head')`
  - after `accounts_update_expense` changes the split's allocations (use the existing call pattern in the file): the same count is still 0, label `'changing the expense e-mails nobody either'`
  - insert one `EXPENSE_ADDED` row with status `QUEUED`, attempts 2 (through `private.finance_mail_queue('EXPENSE_ADDED', test.dept('finx-alpha'), null, 'old-token', '{}'::jsonb)` then `update ... set attempts = 2`) and one with status `SENT`, then `\i` the new migration; after it: the queued one is `CANCELLED` with detail `Expense e-mails to Department Heads were switched off.`, the sent one is still `SENT` (labels `'a waiting expense e-mail is cancelled, not sent later'`, `'a sent one stays in the log'`)
  - keep the existing `PAYMENT_RECORDED` checks of the file unchanged.
- [ ] **Step 2:** Run `supabase/tests/run.sh` (local PostgreSQL: `PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=... `). Expected: `TEST FAILED: an expense for three departments e-mails no Department Head`.
- [ ] **Step 3: Write the migration.** Header comment (what, why: the owner's decision of 2026-12-10, safe to run twice, run after the latest migration);
  `drop trigger if exists expense_allocations_mail on public.expense_allocations;`; then
  `update public.finance_mail_events set status = 'CANCELLED', detail = 'Expense e-mails to Department Heads were switched off.', updated_at = now()
   where kind = 'EXPENSE_ADDED' and status in ('QUEUED', 'SENDING');` (use the table's real column names for the detail / timestamp; check them in
  `20261209000300_finance_department_mail.sql`). Leave `SENDING` rows to the sender if cancelling them could race a send: decide by reading how the
  sender claims rows, and note the choice in the migration comment.
- [ ] **Step 4:** Run `supabase/tests/run.sh`. Expected: the new checks print `ok -`; the run then stops only at the known, unrelated
  `telecaller_performance_test.sql:231` (a hard-coded 2026-12-04 deadline) if that is still unfixed on `staging`.
- [ ] **Step 5:** Run the migration twice more on that database (`psql -v ON_ERROR_STOP=1 -f supabase/migrations/20270428000100_stop_expense_mails.sql`, twice). Expected: no error.
- [ ] **Step 6: Commit** "Stop expense e-mails to Department Heads" (migration + test).

### Task 2: The API test of the e-mail sender no longer relies on expense e-mails

**Files:**
- Modify: `supabase/tests/api_integration.test.ts` (the finance-mail block, about lines 1958-2010 on `staging`)

**Interfaces:**
- Consumes: Task 1 (no `EXPENSE_ADDED` rows are queued).

- [ ] **Step 1: Rewrite the block's checks** (keep every behaviour it proved, now with a payment e-mail):
  - after the split expense and `await go()`: `check(outbox.filter(o => o.path === '/emails').slice(mails0).filter(o => /^Expense allocated to/.test(o.body.subject)).length === 0, 'finance mail: adding an expense e-mails no Department Head')` and the database has no `EXPENSE_ADDED` row for `splitId`.
  - queue a payment e-mail directly for the sender checks: `await db.query("select private.finance_mail_queue('PAYMENT_RECORDED', $1, null, $2, $3::jsonb)", [wab.id, crypto.randomUUID(), JSON.stringify({ amount: 600, customer: 'API Probe', ... the payload keys the PAYMENT_RECORDED template reads })])`, then keep the checks: the head was e-mailed once, dispatching again sends nothing more, no reference / phone / address in it, Accounts sees it as `SENT` (`i.kind === 'PAYMENT_RECORDED'`), the list has no body, a provider outage is recorded then retried, a sent one cannot be retried, Sales cannot see or retry.
  - the "department without a head" checks: the expense for `API No Head` is still saved (201), and **no** `FINANCE_MAIL_NO_RECIPIENT` notification is created for it; a `PAYMENT_RECORDED` queued for that department still produces the no-recipient row and the Super Admin notice.
- [ ] **Step 2:** `npx esbuild supabase/tests/api_integration.test.ts --bundle --platform=node --format=esm --packages=external --outfile=/dev/null` (braces still match), then run `supabase/tests/run-api.sh` (local PostgreSQL + PostgREST v12.2.3). Expected: `=== N API INTEGRATION CHECKS PASSED ===`.
- [ ] **Step 3: Commit** "Tests: the finance e-mail sender is tested with payment e-mails".

### Task 3: Docs and the pull request

**Files:**
- Modify: `docs/ACCOUNTS_FINANCE_AND_WORKFLOW.md` or the doc that describes the Department Head finance e-mails (find it with `git grep -l EXPENSE_ADDED docs`): a new short section "Expense e-mails switched off (20270428000100)".

- [ ] **Step 1:** Write the section: expenses no longer e-mail the head; waiting ones were cancelled; payment e-mails unchanged; the log keeps old rows.
- [ ] **Step 2:** `git fetch origin staging && git merge origin/staging`; `npm run typecheck`, `npm run build`, `npm run test:unit` (no change expected), `test:db`, `test:api`.
- [ ] **Step 3:** Push; open the pull request into `staging`: what changed, **migration to run: `supabase/migrations/20270428000100_stop_expense_mails.sql`**, checks and results.

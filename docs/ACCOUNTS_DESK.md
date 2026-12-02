# Accounts desk: manual income, finance e-mail address, Sales / Support expenses, GST and Customers

Requested for **Manasi Chaulkar's** Account Dashboard. Migration `20270323000100_accounts_desk.sql` (safe to run twice; nothing existing is changed
or deleted). Tests: `supabase/tests/accounts_desk_test.sql`, the "Accounts desk" block of `api_integration.test.ts`,
`accounts_desk_validation.test.ts`, `ui_accounts_desk.test.mjs`.

## Who gets it (not by name)

The tools belong to the accountants listed in `public.accounts_desk_members` (one row per profile id). The list is empty after the migration.
Every desk function checks `private.require_accounts_desk()`: the caller must be in the list **and** be an ACTIVE member of the Accounts
department. Anyone else (another Accounts member, the Accounts Department Head, other departments, clients, and the Super Admin's own login)
gets `FORBIDDEN` from the database, whatever the screen shows. Suspending her or moving her out of Accounts removes the tools at once.

**Turn it on for Manasi** (once, as the owner in the Supabase SQL editor; use her login e-mail):

```sql
insert into public.accounts_desk_members (profile_id)
select id from public.profiles where email = '<manasi login e-mail>'
on conflict (profile_id) do nothing;
```

or, as the Super Admin through the database function: `select accounts_desk_set_member('<profile id>', true);` (audited
`ACCOUNTS_DESK_GRANTED` / `ACCOUNTS_DESK_REVOKED`; `false` takes it away).

The Account Dashboard asks `GET /accounts/desk/me` once; only when the answer is yes does it show the extra parts below. Other accountants'
dashboards, the Super Admin's dashboards and other departments are unchanged.

## What changes on her dashboard

| Section | Change |
| --- | --- |
| Account Overview | Total gross income and net include her manual income (note under the card); the 12-month trend too. |
| Income | **Add Income Manually** and the list of manual entries (remove with a reason; kept in the history). |
| Department Income | A department-wise income table (verified payments + manual income + total) with **Other** as the last row, an *Add income* link per row, the manual list; the department cards below are unchanged. |
| Finance e-mails | The **finance e-mail address** (sender of the Department Head finance e-mails, and the invoices sender when different) at the top of this section only. It is never on the Account Overview. Sending and the outbox are unchanged. |
| Expenses | *Add expense* asks **Sales or Support** once a department is chosen; a new section "Expenses by department, Sales and Support": totals per department and side, a filter with `Wabastore (Sales)`, `Wabastore (Support)`, ... and a side selector per expense. |
| **GST** (new) | Every non-cancelled invoice with GST: client, invoice number and date, invoice amount, GST, remaining, status (Paid / Partially Paid / Pending), last payment date and reference; *Record payment*; *History*. |
| **Customers** (new) | Customer table (name, company, contact, total purchases, last purchase) with search and filter; **View History** opens one customer by id; Back keeps the search, filter and page. |

## Rules

**Manual income** (`manual_income_entries`): a revenue department **or** Other with a typed name (2 to 80 characters), amount above zero with
at most 2 decimals, date today or earlier, source, optional description and transaction / reference number. Same request id = the same entry
(double clicks, retries). A reference is unique among manual entries, and a reference that already exists as a customer, add-on or invoice
payment or as an invoice number / invoice payment reference is refused (`CONFLICT`): that money is already income, so it cannot be counted
twice. A wrong entry is voided with a reason, never deleted. "Consulting" and " consulting " are the same Other name.

**Totals**: the desk reads the shared Accounts figures (`accounts_finance_summary`, `_by_department`, `_trend`) and adds the active manual
income on top (`accounts_desk_finance_summary`, `accounts_desk_finance_trend`, `accounts_desk_department_income`). The shared functions are
**not** changed, so other accountants and the Super Admin Overview keep exactly the figures they had (verified customer payments only); the
Super Admin Overview / Accounts Department consistency check still holds.

**Expense sides** (`department_expenses.division`: `SALES`, `SUPPORT` or NULL = not set): the side applies to the expense's department
allocations. A department's Sales + Support + not-set parts add up to its total; the company total still counts every expense once.
Existing expenses keep their departments and are listed as *side not set* until a side is chosen. A Support-side department (Wabatalk, D Talk's
Support side) has only a Support side; a company-wide expense has none. Add / edit with a side go through the existing split functions in the
same transaction. Changes are audited (`EXPENSE_SIDE_SET`).

**GST** (`gst_payment_records`, linked to the invoice and its customer from the invoice row, never from the browser):
* invoice whose payment is confirmed (`generated_invoices.lifecycle = 'PAID'`): GST paid, with the invoice's payment date and reference;
* otherwise: the GST payments recorded here, capped at the invoice's GST. Partially paid shows the remaining GST; nothing recorded = Pending.
* Generating an invoice never marks GST as paid. More than the remaining GST, a future date, a cancelled or GST-free invoice are refused. The
  invoice row is locked while a payment is recorded, so two simultaneous payments cannot exceed the GST. Removing a payment needs a reason and
  keeps it in the history. Audited (`GST_PAYMENT_RECORDED`, `GST_PAYMENT_VOIDED`).

**Customers / history**: purchases are the orders the Business Reports use (`private.business_orders()` plus paid monthly plans) with their
payments from `private.business_ledger()`; invoices from `generated_invoices` with their lines and GST status; services from
`customer_services` (current = live / setting up / paused, previous = expired / cancelled). Everything is selected by the customer id. A customer
with no orders and no invoices shows "No previous purchase history available for this customer."

## API (all refuse anyone but the desk accountant in the database)

| Method | Path |
| --- | --- |
| GET | `/accounts/desk/me` (`{ desk }` for anyone signed in) |
| GET | `/accounts/desk/summary`, `/accounts/desk/trend`, `/accounts/desk/department-income` |
| GET / POST | `/accounts/desk/manual-income`; POST `/accounts/desk/manual-income/:id/void` `{ reason }` |
| GET | `/accounts/desk/finance-email` |
| GET | `/accounts/desk/expense-categories`, `/accounts/desk/expenses?departmentId&division=SALES|SUPPORT|UNSET` |
| POST / PATCH | `/accounts/desk/expenses` (`{ expense, division }`), `/accounts/desk/expenses/:id`; PATCH `/accounts/desk/expenses/:id/side` `{ division }` |
| GET | `/accounts/desk/gst`, `/accounts/desk/gst/:invoiceId`; POST `/accounts/desk/gst/:invoiceId/payments`; POST `/accounts/desk/gst-payments/:id/void` |
| GET | `/accounts/desk/customers`, `/accounts/desk/customers/:id/history` |

Works the same on the Cloudflare Worker and Vercel deployments (same routes; no new secret or setting). The finance e-mail address comes from
the existing e-mail settings (`EMAIL_FROM`, `EMAIL_FROM_CLIENT`, `EMAIL_REPLY_TO*`).

## Rollout

1. Run `supabase/migrations/20270323000100_accounts_desk.sql` in the Supabase SQL editor.
2. Add Manasi to `accounts_desk_members` (SQL above).
3. Deploy. Before the migration runs, `/accounts/desk/me` fails and the dashboard simply shows no desk sections; nothing else is affected.

## Known limits

* The Super Admin Overview and other accountants' totals do not include manual income (by design: their dashboards were not to change).
* An expense split across several departments has one side for all of them.
* GST paid on a payment-confirmed invoice comes from the invoice payment; a GST payment cannot be recorded on top of it.

## The sections do not appear on her dashboard

The new screens are part of every deployment of `main`. If they do not appear on her dashboard, the cause is almost always the database:

1. Run `supabase/diagnostics/accounts_desk_check.sql` (read-only) in the Supabase SQL editor with her login e-mail. It shows whether the
   migration ran (tables, the expense side column, all 24 functions), whether her profile is an active Accounts member, and whether she is on
   the desk list.
2. Fix what it reports: run the migration (safe to run again; if the SQL editor times out, run it again), and / or add her to
   `accounts_desk_members` (Rollout, step 2). Run the check again until every line says OK.
3. She reloads the CRM. No redeploy or cache purge is needed: the dashboard asks `GET /accounts/desk/me` each time it opens.

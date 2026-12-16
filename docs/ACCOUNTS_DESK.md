# Accounts desk: manual income, finance e-mail address, Sales / Support expenses, GST and Customers

Requested for **Manasi Chaulkar's** Account Dashboard. Migration `20270323000100_accounts_desk.sql` (safe to run twice; nothing existing is changed
or deleted). Tests: `supabase/tests/accounts_desk_test.sql`, the "Accounts desk" block of `api_integration.test.ts`,
`accounts_desk_validation.test.ts`, `ui_accounts_desk.test.mjs`.

## Who gets it

**Since round 4 (`20270423000100`, decided by the owner on 2026-12-09): every ACTIVE Accounts staff member** (an Accounts profile with the
role Team Head or Team Member) has the desk: Customers and GST in the sidebar, manual income and Edit on Department Income, the Other "+",
View Details and Edit. Anyone already listed in `public.accounts_desk_members` keeps it too. Still refused by the database (`FORBIDDEN`),
whatever the screen shows: the Accounts **Department Head**, every other department, clients and the Super Admin's own login. Suspending
someone or moving them out of Accounts removes the tools at once. To give the Accounts Department Head the tools as well, change
`private.is_accounts_desk()` (one line) in a new migration.

Before round 4 the tools belonged only to the accountants listed by hand in `accounts_desk_members`, which every migration left empty. That is
why rounds 1 to 3 were merged and deployed but did not appear on the live Accounts dashboard: the screen asks `GET /accounts/desk/me`, and for
everyone not on the empty list it answered "no", so the old menu was shown with no message. See "The sections do not appear" below.

The list and `accounts_desk_set_member()` (Super Admin, audited `ACCOUNTS_DESK_GRANTED` / `ACCOUNTS_DESK_REVOKED`) still work, but since
round 4 they matter only for an Accounts profile without a staff role.

The Account Dashboard asks `GET /accounts/desk/me` once; only when the answer is yes does it show the parts below. Other departments and the
Super Admin's dashboards are unchanged.

## What changes on the Accounts dashboard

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

**Totals** (changed in round 2, below): until `20270421000100` the desk added the manual income on top of the shared figures, which stayed
verified payments only. Since round 2 the shared figures themselves include it, and the desk functions return them unchanged.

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

* (Before `20270421000100` only.) The Super Admin Overview and other accountants' totals did not include manual income. Since round 2 they do.
* Other is not a department: it has no employees, no Sales / Support sides, no business detail and no department dashboard.
* Finance e-mails are only *sent* by the CRM; there is no inbound finance mailbox. Whether they are really delivered depends on the deployment's
  `AUTOMATION_MODE` (the default `dry_run` lists them as "Dry run - not sent") and, for the twice-daily batch, `SCHEDULED_ENABLED`.
* An expense split across several departments has one side for all of them.
* GST paid on a payment-confirmed invoice comes from the invoice payment; a GST payment cannot be recorded on top of it.

## The sections do not appear on the Accounts dashboard

The new screens are part of every deployment of `main` (Cloudflare Workers Builds deploys each merge to `main`). If Customers, GST or Add
Income do not appear for an Accounts employee, the cause is the database, not the deployment:

1. Run `supabase/diagnostics/accounts_desk_check.sql` (read-only) in the Supabase SQL editor with that employee's login e-mail. It shows
   which of the four migrations ran (expected `24`, `2 / 9`, `4 / 10`, `3 / 1`), whether the profile is an active Accounts member, and
   whether it has the tools.
2. Fix what it reports: run the missing migration(s) in order (each is safe to run again; if the SQL editor times out, run it again). Before
   round 4, an employee also had to be on `accounts_desk_members`; after it, an active Accounts Team Head / Team Member needs nothing else.
3. The employee reloads the CRM. No redeploy or cache purge is needed: the dashboard asks `GET /accounts/desk/me` each time it opens.

## Round 2 (migration `20270421000100_accounts_desk_round2.sql`)

### What changes

| Section | Change |
| --- | --- |
| Department Income cards | Each card shows Earnings, Expenses and Net; on the desk each card (Other included) has **Manually Add Income**, which opens the form with that department chosen. The Other card has no Sales / Support business detail. |
| Add Income Manually | Fields: Department (or Other with its name), **Sales or Support** (a department with one side takes it; one with both must choose; Other has none), **Client name**, Amount, Payment date, **Payment method** (UPI, bank transfer, cash, card, cheque, other), Transaction reference, Description. The list shows "Department – Side", the client and the method. |
| Expenses | *Add expense* has **Booked to**: "Wabastore – Sales", "Wabastore – Support", "Wabatalk – Support", ... built from each department's sides, then **Other**, or company-wide / split across departments as before. "Expenses by department, Sales and Support" has an Other row with its total and an Other filter. The shared expense list labels an Other expense "Other". |
| Account Overview | The income note counts verified payments and manual income separately; a line shows Other's income, expenses and net. |
| **GST** (sidebar entry) | Cards: taxable amount, GST (with CGST / SGST / IGST), invoice amount, paid, unpaid. Tabs All / Paid / Unpaid / Partially Paid with counts; filters department, invoice date from / to, client (name, business, invoice number or GSTIN). Table: invoice number, client, department, date, GSTIN, taxable, CGST, SGST, IGST, total GST, total, payment status (Paid green, Partially Paid orange, Unpaid red, with the amount paid and due), **View Invoice** (the paid PDF when fully paid, else the issued one). The earlier GST payment tracker stays as a second tab of the page. |
| **Finance Email** (sidebar entry) | The finance e-mails have their own sidebar entry, so it opens the finance e-mails, not Finance's first tab (Income). |
| Customers – View History | Summary cards (total purchases, invoiced, paid, outstanding); purchases with paid and outstanding; invoices with department, GST split, amount paid, outstanding, payment status (Paid / Partially Paid / Unpaid) and View Invoice; the **transaction history** (every payment, verified, awaiting verification, refunded). |
| Super Admin → Departments → Accounts, Super Admin company overview | The same figures as Accounts: manual income included, the Other box last. |

### One set of figures

* `private.manual_income_active(from, to)` is the only reader of active manual income. `accounts_finance_summary`, `accounts_finance_by_department`
  (each department + a final **Other** row with `departmentId: null`, `isOther: true`), `accounts_finance_trend`, `dashboard_overview_departments`
  and `dashboard_company_overview` all add it once. The desk's `accounts_desk_finance_summary` / `_trend` / `_department_income` now return the
  shared figures unchanged, so the desk, the other accountants and the Super Admin read the same numbers.
* `dashboard_company_overview` keeps its old body as `private.dashboard_company_overview_base()` (renamed on the first run) and adds the
  manual income on top, so nothing it already returned changes meaning.
* Other income is the manual income booked to Other; Other expenses are the expenses with `department_expenses.is_other` and no department
  allocation (`private.other_expenses`). An expense is either in a department or in Other, never both, so the company total counts it once.
* Manual income refuses (`CONFLICT`) an identical entry without a reference (same department or Other name, side, client, date and amount)
  as well as the duplicate references refused before.

### GST and payment status

`private.desk_invoice_rows(customer)` works out every invoice's amount paid in one pass with the same rule as `private.invoice_payment_summary`
(customer ledger: the customer's verified payments pay invoices in issue order; add-on ledger: the add-on's payments; invoice ledger: its
`invoice_payments`; an add-on / invoice-ledger invoice whose lifecycle is PAID is fully paid). The round-2 test compares it with
`invoice_payment_summary` for every invoice. The taxable amount, CGST, SGST, IGST and totals are read from `generated_invoices` as stored when
the invoice was issued; nothing is recalculated and no rate is hard-coded. There is no second invoice table: a payment recorded or confirmed
anywhere in Accounts changes the status the next time the page is read.

### Finance e-mail delivery

Finance e-mails are queued by database triggers (`finance_mail_events`) and sent by the request hook and the cron. The hook ran after payments
and invoices but **not** after a desk expense was saved, so expense e-mails waited for the twice-daily batch; round 2 sends the queue after a
desk expense is added or changed too. Delivery still depends on `AUTOMATION_MODE` (`dry_run` by default) and `SCHEDULED_ENABLED`, which are
deployment settings this change does not touch.

### API (round 2)

| Method | Path |
| --- | --- |
| POST | `/accounts/desk/manual-income` now takes `division`, `clientName` (required), `paymentMethod` (required); `source` is optional |
| POST / PATCH | `/accounts/desk/expenses` (`{ expense, division, other }`), `/accounts/desk/expenses/:id` |
| GET | `/accounts/desk/expenses?other=true` |
| GET | `/accounts/desk/gst-invoices?status=PAID|PARTIAL|UNPAID&departmentId&from&to&search&page&pageSize` |
| GET | `/accounts/desk/customers/:id/history` now has `summary` and `transactions` |

### Rollout

1. Run `supabase/migrations/20270421000100_accounts_desk_round2.sql` in the Supabase SQL editor (safe to run twice). It needs
   `20270323000100_accounts_desk.sql` first.
2. Before it runs, the deployed code keeps working: the screens read the old functions (no Other row, no history summary); manual income is
   saved with the earlier function (the client name as its source, the side and method in its description); booking an expense to Other and
   the GST dashboard tab answer "This feature needs a database update" (the GST payment tracker tab works).

## Round 3 (migration `20270422000100_accounts_other_customers_gst.sql`)

### What changes

| Section | Change |
| --- | --- |
| Finance → Department Income → **Other** card | A **"+"** at the top right offers **Add Income** and **Add Expense**. The form: transaction title, type (Income / Expense), amount, date, category, payment mode, description, reference number and an optional supporting document (PNG, JPEG, WebP or PDF, at most 5 MB). **View Details** lists every Other transaction (filters: type, search, from / to) with the all-time income, expenses and net, an **Edit** button on each, the document, and its **History** (who added or edited it, when, with each changed field before → after). The department cards keep **Manually Add Income**. |
| **Customers** (its own sidebar entry, after Finance) | Every CRM customer of every department, one row per customer record: customer name (opens the history), company, department, business type (Sales / Support / both, from its invoices, else its orders), total invoice amount, amount paid, outstanding, payment status (Paid green, Partially Paid orange, Unpaid red, No invoice grey) and View History. Filters: name / company / phone / e-mail / code, department, Sales / Support, payment status, invoice date range. Cards: customers, invoiced, paid, outstanding of the selection. |
| Customer history | Adds the customer and business details (company, code, contact, customer since, departments, Sales / Support, GSTIN), each invoice's side, GSTIN and tax treatment, **Download** next to View Invoice, the **payment receipts** on file (view / download), and **discounts and adjustments** (refunded and rejected payments, cancelled invoices; the page says the CRM records no discounts, because no invoice or payment has a discount field). |
| **GST** | Cards: total taxable, total GST (CGST / SGST / IGST), **GST received from customers**, **outstanding customer GST**, **total GST invoices**. Columns: customer, company, department (with Sales / Support), GSTIN, invoice no, date, taxable, CGST, SGST, IGST, total GST, invoice amount, amount paid, outstanding, payment status, View Invoice. Filters: customer, department, **Sales / Support**, status tabs, **Month**, **Financial Year** (1 April – 31 March), **Custom range**. **Excel** and **PDF** export exactly the filtered records. The status is the customer's invoice payment, not a GST return or remittance. |
| Sidebar | Attendance, Meetings, Notice Board, Wallet (every dashboard), then Home, Payments, Finance, **Customers**, **GST**, Finance Email, Reports. Customers is no longer a Finance tab. |

### Rules

* **No second ledger.** Other income is a `manual_income_entries` row with no department; an Other expense is a `department_expenses` row with
  `is_other` and no allocation (round 2). `accounts_other_save` adds through the functions that already add them (the request id makes a retry
  one entry; a reference already counted as a payment, invoice or manual income is refused), so the shared figures (`accounts_finance_summary`,
  the Other card, the Super Admin overview) count each once. An edit changes that row in place: totals move by the difference, never twice.
* **Edits** lock the row, accept only an active Other entry of the same type (a department's income or expense is not edited here, a removed
  entry cannot be edited), check the same rules as an add, count `edit_count`, keep `updated_by` / `updated_at`, and write
  `OTHER_INCOME_EDITED` / `OTHER_EXPENSE_EDITED` to the audit log with the values before and after. `accounts_other_history` reads the audit log.
* **Documents** (`finance_documents`, private bucket `finance-documents`): the database books the upload (type, size, a path of its own under
  `other/<id>/`), the server issues one signed upload, inspects the stored object (exists, size, content matches the type) before it is
  READY, and opens it only through a 2-minute link after the database has confirmed the accountant (`FINANCE_DOCUMENT_VIEWED` audited). Only
  the uploader's own READY document (or the one already attached) can be attached.
* **GST received** of an invoice = its GST × (amount paid ÷ invoice total), capped at the GST; outstanding GST = GST − received. The paid
  amount is `private.desk_invoice_rows`' (the same rule as `private.invoice_payment_summary`), which now also returns the invoice's side: the
  order's revenue attribution, else the customer's default side.
* **Customers ledger** totals are the invoices' (`desk_invoice_rows`, not cancelled), so its invoiced and paid totals equal the GST register's;
  the database test checks that, and that every customer appears once.
* Exports read every page (100 rows a call, at most 20,000 rows) with the filters on screen; the totals in the file are the database's own.
  The PDF uses the standard Latin-1 font: ₹ is written "Rs." and other scripts are replaced with "?".

### API (round 3)

| Method | Path |
| --- | --- |
| GET | `/accounts/desk/other-transactions?kind=INCOME|EXPENSE&search&from&to&page&pageSize` |
| POST | `/accounts/desk/other-transactions` (`{ kind, title, date, amount, category, paymentMethod, description?, reference?, documentId?, requestId }`) |
| PATCH | `/accounts/desk/other-transactions/:kind/:id` (same body; the kind must match) |
| GET | `/accounts/desk/other-transactions/:kind/:id/history` |
| POST | `/accounts/desk/finance-documents` (`{ fileName, mimeType, sizeBytes }`), `/:id/complete`, `/:id/abort`; GET `/:id/url?action=view|download` |
| GET | `/accounts/desk/gst-register?status&search&departmentId&division=SALES|SUPPORT&from&to&page&pageSize` |
| GET | `/accounts/desk/customer-ledger?search&departmentId&division&status=PAID|PARTIAL|UNPAID|NO_INVOICE&from&to&page&pageSize` |
| GET | `/accounts/desk/customers/:id/history` now also has `receipts`, `adjustments`, `discountsRecorded` and each invoice's `division`, `gstin`, `taxTreatment` |

### Rollout

1. Run `supabase/migrations/20270422000100_accounts_other_customers_gst.sql` in the Supabase SQL editor (safe to run twice). It needs
   `20270421000100_accounts_desk_round2.sql` first. `supabase/diagnostics/accounts_desk_check.sql` then says `4 / 10` on the round-3 line.
2. Before it runs, the deployed code keeps working: Customers and GST show the round-2 lists with a note that the rest needs the update (GST
   received, Sales / Support and the exports are disabled); the Other "+" and View Details answer that the section needs the update.
3. Re-running the round-2 file after round 3 needs `drop function if exists private.desk_invoice_rows(uuid);` first (round 3 added a column);
   the database tests do that. Nobody needs to re-run round 2 in production.

## Round 4 (migration `20270423000100_accounts_desk_all_staff.sql`)

### What changes

| Section | Change |
| --- | --- |
| Who has it | Every active Accounts staff member (above). |
| Department Income cards | Each department card has **+ Add Income** and **View Details** (its Sales and Support business); a card shows the Sales / Support split of its manual income. |
| Add Income form | Department, Business type (Sales / Support where the department has both; a one-sided department takes its side), **Income title**, **Customer** (an existing CRM customer, searched by name, company or phone; nothing new is created) or the payer's name, Income amount, **Income category** (a list), Payment date, Payment mode, Transaction reference, Description, **Supporting document** (optional), Save and Cancel. |
| Manually entered income | Each entry shows its title, department and side, category and customer, and has **Edit** (every field, the amount included) and **History** (who added / edited it, when, each changed field before → after). Remove (with a reason) is unchanged. |
| Other | The Add Income / Add Expense form and Edit gain **Received from** (income) / **Paid to** (expense); View Details shows it. |

### Rules

* `public.accounts_manual_income_save(p_id, ...)` adds (`p_id` null) or edits one entry. An addition goes through
  `accounts_manual_income_record` (same request id = one entry; the side; a reference already counted as a payment or invoice is refused; the
  same payer, date and amount twice without a reference is refused), then stores the title, category, customer and document. An edit locks
  the row, checks the same rules against every other entry, and writes `MANUAL_INCOME_EDITED` with the values before and after. A removed
  entry cannot be edited.
* The totals read the entries themselves (`private.manual_income_active`), so an edit moves the department card, Account Overview and the
  Super Admin figures by the difference only. Verified customer payments are never edited here (they keep the payment correction workflow).
* Received from / Paid to: the income's `client_name`; the expense's new `department_expenses.paid_to`. `accounts_other_save` has a
  12-argument version with `p_party`; the 11-argument version keeps the stored value. A changed party is audited with before and after.

### API (round 4)

| Method | Path |
| --- | --- |
| POST | `/accounts/desk/manual-income` also takes `title`, `category`, `customerId`, `documentId` (with a title or a category the whole entry is checked as on the form; `clientName` is optional when `customerId` is given) |
| PATCH | `/accounts/desk/manual-income/:id` edit (body as the form) |
| GET | `/accounts/desk/other-transactions/INCOME/:id/history` is also the history of a department's manual income |
| POST / PATCH | `/accounts/desk/other-transactions` take `party` (left out = keep the stored value) |

### Rollout

1. Run `supabase/migrations/20270423000100_accounts_desk_all_staff.sql` in the Supabase SQL editor (safe to run twice; needs rounds 1 to 3
   first). `supabase/diagnostics/accounts_desk_check.sql` then says `3 / 1` on the round-4 line and OK for an Accounts staff member.
2. Before it runs, the deployed code keeps working as round 3: only listed accountants see the desk; Add Income with a title saves the
   round-2 way (title and category kept in the description); Edit and the customer choice say the update is needed; Other saves without
   Received from / Paid to.


## Round 5: Finance sub-menu, page addresses, the Other card's name, the customer dialog (migration `20270428000200`)

**What changed on screen** (verified by `supabase/tests/ui_accounts_navigation.test.mjs` and `ui_accounts_desk.test.mjs`):

* **Sidebar.** Attendance, Meetings, Notice Board, Wallet, Home, Payments, **Finance** (expands), Finance Email, Reports, **GST**, **Customers**
  (GST and Customers only for the desk, as before; they are primary entries, not Finance pages). Finance opens and closes with its arrow and
  holds Income, Department Income, Income by Division, Customer Revenue, Expenses, Payout Requests, Wallet Credits (the former horizontal
  Finance tabs, which are gone). Finance stays open while one of its pages is open, also when opened by address.
* **Addresses.** `/accounts/dashboard/:id[/<workspace>[/<page>]]`, e.g. `/finance/expenses`, `/finance/department-income`, `/gst`, `/customers`.
  The page is read from the address (refresh, direct links, Back and Forward work); it used to be remembered only in the browser, so a link
  could not name a page. Old one-word addresses and page ids still resolve (`resolvePage`). Payments and Reports pages have addresses too.
* **Other card.** An Edit (pencil) icon beside its name renames it (2 to 40 characters, no `<` `>`; Save, Cancel, Enter, Escape; success and
  error messages). "Other" is not a stored category: it is the bucket of income and expenses with no department. Only its **display name**
  is stored (`accounts_display_labels`, key `OTHER_INCOME_CARD`); the bucket, its transactions, amounts and totals are untouched, and no other
  "Other" (payment mode, category, source) changes. Audited as `OTHER_LABEL_EDITED` with before and after.
* **Customers.** The customer's name and View History open the same dialog (fade and scale in, Close button, Escape, focus kept inside and
  returned, the page behind does not scroll). The table behind keeps its search, filters and page. The summary also shows Total GST, Active
  and Expired packages and Upcoming renewals, counted only from recorded invoices and service statuses.

**API.** `GET /accounts/desk/other-label` (any Accounts staff member; `Other` until renamed or before the migration), `PATCH
/accounts/desk/other-label` `{ label }` (the desk; before the migration: CONFLICT "needs 20270428000200").

**Rollout.** Run `supabase/migrations/20270428000200_accounts_other_label.sql` (safe to run twice; needs `20270423000100`). Until then the card
keeps the name Other and a rename says the update is needed; everything else works without it.

**Known limits (not built, on purpose).** Issued invoices are immutable (trigger `generated_invoices_immutable`), so the GSTIN, GST rate and
applicability of an issued invoice cannot be edited here: a correction is a cancelled invoice and a new one (the existing workflow). The GST
page records customer-side GST payments with reference and remarks (round 2/3); the CRM stores no government remittance, so none is shown.

## Round 6: department and division summary, "Customer" in the sidebar (migration `20270506000100`)

* **Department Income** shows, above the department cards, every revenue department split into **Sales** and **Support** with income, expense and
  net, each row naming its categories exactly ("Whatsbox Sales Income", "Whatsbox Sales Expense", and the same for Support and for Wabastore),
  a department total (Sales + Support + not classified) and filters for department, division and date range, plus a CSV of the filtered rows.
  It comes from one function, `public.accounts_division_summary(department, division, from, to)`, that groups what the department cards already
  count (verified payments by the division stored with the order's attribution, active manual income, department expense allocations), so
  the totals equal the cards and nothing is counted twice (checked by `accounts_division_summary_test.sql`). A record whose division is not set
  is shown as **Not classified** (amber, counted in the department total) and is never guessed: open the entry and choose its division.
  A single-side department (Wabatalk: Support) has only its own side. Income and expenses booked to Other stay on the Other card.
* **Sidebar.** `Customer` (the Customers page, renamed) now follows Reports, then GST. Both only for the accountant's desk, as before.
* **Customer dialog.** Shows the customer's address (`customers.address`, `city`) where recorded, through `accounts_customer_address` (the history
  function itself is unchanged); a customer without purchases says "No previous service history found."
* **API.** `GET /accounts/finance/division-summary?departmentId&division&from&to` (any Accounts staff member; before the migration: CONFLICT
  "needs 20270506000100").
* **Rollout.** Run `supabase/migrations/20270506000100_accounts_division_summary.sql` (read-only functions, safe to run twice).
* **Open data mapping.** Entries saved without a Sales / Support side (older manual income, older expenses) show as Not classified until Accounts
  choose the side; nothing is assigned automatically.

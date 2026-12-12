# One customer sheet, Department Heads as owners, shared support, covering credit, and no expense mails: design

Status: decided with the owner in conversation on 2026-12-10; section 5.2 / 5.3 updated on 2026-12-11 (see "Decisions of 2026-12-11"). Built on the latest `staging` and delivered as several pull requests into `staging` (section 9).
Calls marked **(my call)** were not decided by the owner; they can be overruled while reading.

## 1. Why

- **Expense mails are noise.** Every manual expense allocated to a department e-mails its Department Head. The owner does not want any message
  (e-mail or WhatsApp) to the head when an expense is added.
- **Customer sheets are confusing and break.** Three customer formats exist: the Add Customer upload (`Customer_Upload_Template.xlsx`, one row per
  customer), the Import Customers one-sheet file (`Existing_Customers_One_Sheet.xlsx`, 88 columns) and the older multi-tab file. The Google Sheet
  (Apps Script) sync was built for the one-sheet file. The owner wants **one format, the Add Customer template, everywhere**.
- **A Department Head cannot add their own customers.** Every import names the Relationship Manager, and the database accepts only a member of a
  Support team (`import_customer_data`: *Support Team Member "X" was not found in your Support team(s)*; `can_assign_customer_owner` requires the owner
  to be in a team). A head is in no team, so their own name is always refused.
- **Customers must not be stranded when their owner is away.** The head's and a Team Lead's customers must still get support when they are on leave,
  and a Team Member who collects a payment while covering must get the credit for it.

## 2. Goals

1. No e-mail or WhatsApp to a Department Head when an expense is added (any department, any way an expense is added).
2. One customer sheet format (the Add Customer template) for: Add Customer > Upload, Import Customers, the Google Sheet sync, and every sample
   download. Older files still upload during the changeover but are no longer offered.
3. The Google Sheet sync works with that format, including rows that name the Department Head.
4. A Department Head can own customers (as their Relationship Manager), by sheet and by Add Customer.
5. A Department Head's own customers are always open to the department's Support Team Leads and Support Team Members; a Support Team Lead's own
   customers are always open to the Support Team Members of their team; they can give support but not change ownership or money.
6. When the owner of a customer is absent, a Support person who collects a payment for that customer (recharge, renewal, part payment) can send it to
   Accounts as **collected by me, covering for <owner>**; the credit then goes to the collector, and Accounts sees who collected it and for whom.

## 3. Non-goals and anti-goals

- No WhatsApp for expenses is added anywhere (there is none today; keep it so).
- Payment e-mails to the head (payment recorded / verified) are **unchanged**: only expense mails stop.
- Sales is out of scope for covering credit (owner's decision: Support only for now).
- Usage data (WhatsApp account, campaigns, AI calls, RCS and voice, monthly deliverables) is **not** in the one format; it is entered on the customer's
  page. Old files that carry it still import during the changeover.
- Sales lead uploads (`Upload Leads`) and the Department Head's Sheet Upload to Telecallers are **not** customer sheets and keep their own formats.
- **Anti-goals:** a payment credited twice or to someone who did not collect it; a covering member able to change an owner, a price, a payment or an
  invoice; customers of one department visible to another; a head's customers visible to Sales or to another department's Support; a Google Sheet
  that silently skips rows; old expense e-mails sent later from the queue.

## 4. Approaches considered

| Decision | Options | Chosen |
|---|---|---|
| One sheet format | **A.** the Add Customer template everywhere, old formats only read during a changeover · B. the template plus usage columns · C. keep both offered | **A** (owner) |
| Cover for an owner's customers | a. a backup the owner picks, active on leave days · **b. always shared with the team** · c. temporarily move the customers | **b**, extended by the owner to Support Team Members (head's customers) and to a Team Lead's customers |
| When a covering member may take the credit | **a. only when the CRM knows the owner is away** · b. whenever the sender says so · c. a + manager-approved exceptions | **a** (owner) |
| Stopping expense mails | stop queuing them in the database (and cancel those waiting) · filter in the sender | **stop queuing** (my call): nothing is queued, nothing can be sent later, the payment mails are untouched |

## 5. Decisions

### 5.1 No expense mails to the Department Head
- `private.tg_expense_allocation_mail()` (`20261209000400_expense_allocations.sql`) queues `EXPENSE_ADDED` rows in `public.finance_mail_events`. A new
  migration drops that trigger (`expense_allocations_mail`) and marks every `EXPENSE_ADDED` row still `QUEUED` (or retrying) as `CANCELLED` with the reason
  "Expense e-mails to Department Heads were switched off" **(my call: cancel, not delete; the history stays)**.
- `finance_mail_queue` keeps accepting the other kinds. The Accounts e-mail log keeps showing the old expense rows as they were.
- A test proves an expense added by every path (Accounts Desk, allocation to several departments, edit) queues no `EXPENSE_ADDED` row and creates no
  WhatsApp / message row.

### 5.2 One customer sheet format
- **The format** is the Add Customer template `public/templates/Customer_Upload_Template.xlsx` ("customer-rows" in `shared/existingCustomerImport.ts`):
  Relationship Manager, Customer Name, Business Name, Mobile, E-mail, City, Client Login E-mail, Client Password, Service 1 to 5 (Service, Plan, Price,
  Billing Cycle, Start Date, Expiry Date, Status), Notes. Its columns do not change.
- **Offered everywhere:** Add Customer > Upload customer details (as today), **Import Customers** (its template download becomes this file; the one-sheet
  and multi-tab downloads are removed), the Google Sheet sync page, and `docs/SAMPLE_SHEETS.md`.
- **Changeover (my call):** a one-sheet or multi-tab file that is uploaded is still read (the parser already recognises all three), with a notice
  "This is the old customer sheet. Next time use the new one-row-per-customer sheet (Download template)". Removing the old readers is a later decision.
- **Google Sheet sync:** the script (`src/lib/sheetSyncScript.ts`) looks for a tab named **Customers** first (my call: the Add Customer template's tab
  name, to be checked in the file), then `Import`, then the first tab with the template's headings; its "not found" message names the new template.
  The script stored in each team's sheet is a copy: the sync page shows "Your sheet runs an older script: copy the new one" when an old script calls
  (the script sends its version with each call **(my call)**), and the old script keeps working until it is replaced.
- **Before building, reproduce the failure** the owner saw with the Add Customer template in a Google Sheet (old script, new script, a row naming the
  head, a row naming a member), and record the exact messages in the pull request.

### 5.3 A Department Head can own customers
- The Relationship Manager of a customer may be: a Support Team Member or Team Lead of the department (as today), **or a Department Head whose
  side is Support or not set** (`profiles.head_division` SUPPORT or NULL) **and whose scope covers that department** (by name or CRM e-mail). A Sales-side
  head does not own customers this way **(my call)**. A head who covers several departments: the customer gets the department the head is working in
  (the active department of the upload / the form, `private.scoped_department`), never chosen per row **(my call)**. Who may name whom:
  - the head may name themselves or any Support member / Team Lead of their department;
  - a Team Lead may name themselves or a member of their team (as today), not the head;
  - a Team Member always gets the customers for themselves (as today).
- A head-owned customer has the head's department and **no team** (`team_id` null). Lists, counts and filters that group by team show such customers
  under "Department Head (own customers)" instead of losing them.
- Everything that follows the owner works for the head: tickets and renewal reminders go to the owner, the client dashboard shows the head as
  Relationship Manager, recharges are credited to the head as RM (`private.support_member_of` must return the head for their own customers),
  income and reports count the head's customers in the department.
- Places that refuse an owner without a team today must accept a Support-side head: `private.can_assign_customer_owner`,
  `import_customer_data` (the Relationship Manager and "Brought by" checks), the Add Customer form's owner list, `private.support_member_of`,
  and the offboarding hand-over (a head leaving hands over their customers like anyone else). The builder searches for every other `team_id is null`
  / "not in a team" refusal on the customer path and lists them in the pull request.
- Sales is unchanged: a Sales Department Head owning leads keeps today's rules.

### 5.4 Shared support for an owner's customers (always)
- **What already exists:** the Support desk (`docs/SHARED_CLIENT_SUPPORT_ACCESS.md`, `private.shared_support_ok`, switch
  `access_settings.support_desk_department_wide`, on by default) already lets every active Support Team Member and Team Lead of the customer's department
  open its customers, chat and tickets. While it is on, the owner's request is already met for customers in a team. **This work keeps the desk as it
  is (nothing is narrowed, my call)** and makes sure head-owned customers (no team) are included in it; the rules below are what applies when the
  Super Admin has switched the desk off.
- **A Department Head's own customers** are open to every active **Support Team Lead and Support Team Member of that department** (base department,
  Support side).
- **A Support Team Lead's own customers** are open to the active **Support Team Members of that Team Lead's team**.
- Existing visibility is unchanged otherwise (with the desk off: a Team Member's customers are seen by their Team Lead and head, not by other members).
- **Unified Sales + Support departments (my call):** the same rules on their Support side only; "Support Team Members" means members of the
  department's Support-division teams. Sales-side staff of a unified department never get a head's customers through this.
- **What the team may do with these customers (my call):** open the customer and its history, reply to / work / resolve its tickets, add notes and
  follow-ups, update services, usage and client documents, send client-login help, record a recharge / payment for Accounts (5.5).
  **Not:** change the owner or Relationship Manager, change prices or agreed amounts, verify payments, issue invoices, delete the customer.
- Every action by someone other than the owner is recorded with the person and "for <owner>'s customer" (activity and audit).
- Implemented once in the database as a helper (for example `private.can_support_customer(profile, customer)`) used by the customer, ticket, note,
  follow-up and recharge functions and by their RLS select policies, never only in the screens.

### 5.5 Collected while the owner is away: who gets the credit
- **Absent** means, for the owner on that day (India time): an **approved leave** covering the day (a half day covers only its half), **or** the owner
  marked **"I'm away"** for that time (new: any owner of customers may set a start and end, with a reason; ends automatically), **or** **no Punch In**
  that day under the attendance rules that already exist **(my call: reuse the existing "Absent" definition - the person's own day start plus
  `absent_after_minutes`, as the Super Admin's attendance alert uses it; weekly off days and company holidays never count as absent)**.
- **Whose customers:** any customer whose Relationship Manager is absent (a Team Member, a Team Lead or a head), for any Support person who may support
  that customer (5.4 and the desk) **(my call: the owner described the Team Lead case; the same rule covers the others)**.
- **Where the choice appears:** the form that sends a payment to Accounts for a customer: Panel / Message recharge, and the customer payment requests
  Support sends (renewal, part payment). The builder confirms the exact functions (`support_recharge_*`, the payment-request path used by Support) and
  lists them.
- **The form:** shows the Relationship Manager and, when they are absent, a choice **Who collected this payment?** - *<RM>* or *Me, covering for <RM>*,
  with a required short reason when covering. When the RM is not absent the covering option is shown greyed with "Asha is at work today". The person
  sending is always recorded.
- **Stored on the payment** (database decides, never the browser): `collected_by` (the person who collected), `covering_for` (the RM, when covering),
  `covering_reason`, and the absence that allowed it (leave id / away id / no punch). The credit field the reports read (`rm_id` for recharges, the
  equivalent for payment requests) is the collector when covering. Refused with a clear message if the RM is not absent at that moment.
- **Accounts sees** "Collected by Priya, covering for Asha (on leave)" in the verification queue. The RM and their manager are notified once.
- **Owner's decision (2026-12-10): the payment is recorded in the name of the person who collected it, for every payment Support sends to Accounts**
  (Panel / Message recharges, renewals, part payments). The collector gets the person-level credit: RM performance, the person's income figures and
  **any Support incentive paid on that payment**. For payment requests and payments, which have no credit column today, a credit column is added
  (`credited_to`, defaulting to today's rule so nothing else changes) and the person-level reports and the Support incentive rules read it.
- **Department income does not change:** the collector is in the same department, so department totals stay the same.
- **Credit counts only when Accounts confirms** the money arrived (as today).
- The owner of the customer does not change; only that payment is credited to the collector. When the owner is back, their customers' payments count
  for them again.
- **Payments already in the CRM are not changed**; the rule applies to payments sent after it goes live.
- **Support only for now** (owner's decision): Sales leads and Sales payments (`send_lead_to_accounts`) keep today's rules; the same rule can be added
  for Sales later.

## 6. Permissions summary

| Action | Who (database-enforced) |
|---|---|
| Expense e-mail to the head | nobody (switched off) |
| Name the head as Relationship Manager | the head themselves (own department); the Super Admin |
| See / support a head's customers | the head, the department's Support Team Leads and Support Team Members, CEO, Super Admin |
| See / support a Team Lead's customers | the Team Lead, their team's Support Team Members, their head, CEO, Super Admin |
| Change owner, prices, verify payments, invoices, delete | unchanged (never a covering member) |
| Send a payment as "covering for" | a Support person who may support the customer, only while its RM is absent |
| Set "I'm away" | any active person for themselves |

## 7. Edge cases

- The head is also absent and a Team Lead covers: same rule, the Team Lead may collect "covering for" the head.
- The RM returns mid-day (punches in after the start): from then on covering is refused; a payment already sent keeps its credit.
- Two people send the same payment: the existing duplicate checks of recharges / payment requests apply; "covering" adds no second credit.
- The RM leaves the company or is suspended: today's rules (a customer without an RM cannot take a recharge) and the offboarding hand-over apply.
- A head moves department or stops being head: their customers stay theirs; who may support them follows the customer's department.
- A Google Sheet row names someone of another department, or an inactive person: refused with the row number and the name.
- An old-format file uploaded after the change: read, with the "old sheet" notice.
- Older database (migration not run): the sheet and cover screens show "not available yet"; nothing breaks.

## 8. Tests

Database: expense paths queue nothing; the head as RM accepted for their department and refused for another; covering visibility for head's and
Team Lead's customers, refused for other departments, Sales and other teams; covering credit allowed only with leave / away / no punch, refused
otherwise; credit counted once after Accounts confirms. Unit: the parser and the Apps Script against a simulated sheet in the one format (head row,
member row, old-script call). API and browser: the import screens offer only the one template; the send-to-Accounts form's choice, greyed state and
reason; phone width.

## 9. Delivery (pull requests into `staging`, each with its migrations listed)

1. Stop expense mails (one small migration).
2. The head as owner + one format (import, Add Customer, Google Sheet sync, templates).
3. Shared support: head-owned customers in the existing Support desk, and the 5.4 rules for when the desk is switched off (small).
4. "I'm away" and covering credit on payments sent to Accounts (recharges, renewals, part payments; the credit column, the person-level reports and the
   Support incentive rules that read it).

## 10. Left to the owner / open

- When pull request 2 is on the test site: everyone using the Google Sheet sync copies the new script into their sheet once.
- The exact message the owner saw ("no team member found ...") will be reproduced in pull request 2; if it comes from another screen, that screen is
  added there.

## Decisions of 2026-12-11 (pull request 2)

- **Which heads can own customers (owner's decision, option a):** only a **Support-side** Department Head (`profiles.head_division = 'SUPPORT'`,
  a CEO with that side included). A head whose side is Sales or not set who names themselves gets: "Your side isn't set to Support. Ask the Managing
  Director to set it, or name a Support team member." (On 2026-12-11 the live database had 4 Support-side heads and 1 Support-side CEO; 3 heads
  and 2 CEOs with no side.)
- **Where a head's customer sits:** as the CRM already does for a head's own leads (`private.lead_team_of`, `tg_customers_before_write`), the
  customer is placed in the department's first Support team (the head's side). This replaces "no team" in 5.3: tickets and recharges
  (`private.support_member_of` returns the head) then work without new rules. The Support team sees these customers only while the Support desk
  switch is on; it has been off on the live CRM since `20270114000100`, so pull request 3 opens them with the desk off (5.4).
- **Who may name the head:** the head themselves and the Super Admin. A Team Lead, a Team Member or another head of the same department may not.
- **Google Sheet sync:** verified that the sync script has not changed since 2026-11-26 and every copy already reads the Add Customer template
  (tab "Import", else any tab with its headings). The sync failed for the same reason as the upload (the head's own name). **The script is not
  changed**, so nobody has to copy a new one; the "older script" notice of 5.2 is dropped.
- **A head who covers several departments (owner's decision of 2026-12-12, option a):** as 5.3 says, the head's own customer goes to the
  department the head is working in (its Support team), where their access covers that department's Support side; a later edit keeps it there.
  The Google Sheet sync has no chosen department and uses the home department.

# Employee transfer between departments (Super Admin)

Status: **parts 1 and 2 built** (database, API, tests; the screen under Super Admin → Company → Employee transfer). Part 3 (the separate "Reassign work" step) is a separate change.
Migration: `supabase/migrations/20270503000100_employee_transfer.sql`. Tests: `supabase/tests/employee_transfer_test.sql`, `employee_transfer_concurrency_test.sh`,
`employee_transfer_validation.test.ts`, and a block in `api_integration.test.ts`. Screen test: `supabase/tests/ui_employee_transfer.test.mjs` (harness `supabase/tests/ui/employee_transfer_harness.tsx`).

## What it does

The Managing Director (Super Admin, and nobody else) moves an active employee from one department to another: department, team, role, Team Lead, Department
Head relation and the access that follows from them change; the **account, sign-in identity, history and every record the person created stay**. Nothing is
created for the person. The move is made by `staff_change_placement` (the function behind *Change placement*), so every rule of that function applies as before;
the transfer adds the checks below it, the history, the date, the notifications and the audit entry.

## Decisions of the owner (2026-12)

* **Customers and tickets block the transfer.** A person who owns customers, looks after customers as Support Team Member, Team Lead or Meta verifier, or has open
  tickets assigned cannot be transferred. The summary shows the numbers and says to reassign first. Nothing is reassigned by the transfer and nothing is
  changed silently. Why: a customer follows its owner (`private.tg_customers_before_write` copies the owner's team and department on every write), so moving the
  owner would silently move the customer's department and its reports. Revenue attribution (`customers.acquisition_department_id`) is never touched.
* **Statuses:** a transfer dated today is applied at once and recorded **Completed**. A later date is saved **Pending**; the daily job applies it on the day,
  and the Super Admin can **Cancel** it before. **Rejected** is a due transfer that failed its check when the day came (the reason is kept; the Super Admin is told).

## Rules

* Roles: only the three that exist (Department Head, Team Lead, Team Member). A CEO (Operations Head) and the Managing Director account are not transferred here.
  Only an active person can be transferred. The destination must be another department (inside a department use *Change placement*).
* CEO: the destination CEO must be the one the destination department really has for that function (Sales or Support); a department with none is chosen with no CEO.
* Team Member: a team of the destination department; its Team Lead is chosen (or is the only one); the Sales role is kept inside Sales and cleared in Support.
* Team Lead leaving: the team must keep another Team Lead when it still has Team Members, and the Team Members that report to them need a named successor Team Lead
  of the same team.
* Department Head leaving: another Department Head must cover the same side (Sales/Support, or both) of the department they leave. Arriving: that side of the
  destination department must be free (one head per side).
* A date cannot be in the past or more than 180 days ahead. One pending transfer per person (a unique index, so two clicks or two sessions cannot both succeed).
* Security: the functions are `security definer`, refuse everybody but an active Super Admin, and the API refuses earlier. The history table is readable by the
  Super Admin only and writable by the transfer functions only.
* All or nothing: a transfer runs in one transaction with the person's row locked; a failure at any step undoes every earlier step (the grants revoked, the
  placement, the history row). The daily job runs each due transfer in its own sub-transaction.

## What the transfer writes

* `employee_transfers` (append-only; a finished row cannot be changed or deleted): previous and new CEO, department, role, team and Team Lead, reason, remarks,
  effective date, who started it, who completed/cancelled/rejected it and when, and a snapshot of the names at that moment.
* `team_assignments` (the existing placement history), the audit log (`EMPLOYEE_TRANSFERRED`, `EMPLOYEE_TRANSFER_SCHEDULED`, `EMPLOYEE_TRANSFER_CANCELLED`,
  `EMPLOYEE_TRANSFER_REJECTED`) and notifications: the employee, the previous Department Head and the destination Department Head (`EMPLOYEE_TRANSFERRED`, the HR
  category), the destination Team Lead (`TEAM_MEMBER_ASSIGNED`, from the placement function). Nothing is sent outside the CRM by this change.

## API (Super Admin only)

`GET /employee-transfers/employees` (search, ceoId, departmentId, role, teamId, status, page, pageSize), `GET /employee-transfers/destinations`,
`GET /employee-transfers/history`, `GET /employee-transfers/impact/:id`, `POST /employee-transfers/preview`, `POST /employee-transfers`,
`POST /employee-transfers/:id/cancel`. The daily job is `employee_transfer_apply_due()` (service role), called from `/internal/automations/dispatch`; it is quiet
when the migration has not been run.

## Rollout and limits

* The code works before the migration is run (the endpoints then answer "needs a database update"); the migration changes nothing that exists.
* The CRM has no employee-number column: the screen shows the first 8 characters of the account id plus the e-mail.
* Known limit: the CEO shown for a person is the one the department has for their function; a Department Head with no side shows the department-level CEO.
* Not built yet: the explicit, authorized reassignment of customers, tickets, Relationship Manager and onboarding work (part 3, reusing the
  offboarding scan and the reassignment queue).

## The screen (part 2)

Super Admin → Company → **Employee transfer** (`src/components/superadmin/EmployeeTransfer.tsx`). It is routed and listed for the Super Admin only; the API and
the database refuse anybody else, so hiding it is not the protection.

* **Employees:** ID (first 8 characters of the account id), name, e-mail, CEO, department, role, Department Head, Team Lead, team and status. Search (name, e-mail,
  ID) and filters (CEO, department, role, team, status) are made by the server; the list is paged (20 a page). *Transfer* is off for a CEO, for someone who is not
  active and for someone who already has a Pending transfer.
* **Transfer form:** destination CEO (narrows the departments), department (never the one the person is in), role (Department Head, Team Lead, Team Member), team,
  Team Lead (chosen for you when the team has one), the Team Lead who takes over their Team Members (when a Team Lead leaves), Sales role, the side of a Department
  Head, the effective date (today or later) and a mandatory reason (3 to 500 characters) with optional remarks. The CEO sent is the one the department shows for
  that function; the database checks it again.
* **Summary first:** *Show summary* calls the preview and shows from and to, the errors that stop it, the blockers with their counts (customers, tickets), warnings,
  the work counts, and says that customers, Sales department attribution, revenue attribution, Support customers, Relationship Manager assignments, tickets, onboarding
  ownership and sales, payment and invoice records do not change. It says whether the transfer applies at once (dated today) or is saved Pending (a later date).
  Any change to the placement drops the summary; the confirmation box and *Transfer employee* / *Schedule transfer* work only on a summary with no error and no
  blocker, with a reason written.
* **History:** every transfer with status (Pending, Completed, Cancelled, Rejected), from and to, effective date, reason, who started it and who completed or
  cancelled it, the reason for a rejection or a cancellation, and the access that was revoked. Search and filters (status, department, CEO) are made by the server.
  A Pending row has *Cancel transfer* with an optional note.
* **Before the migration is run** the screen shows the error and says which migration is missing, and offers nothing to change.

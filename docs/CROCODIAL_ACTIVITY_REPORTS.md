# Crocodial activity: HR's direct access (migration `20270503000100`)

**Update (supersedes the "Send to HR" flow below).** HR no longer waits for a head to send anything. **HR > Crocodial Activity** reads the synchronised Crocodial
data directly, for any period of up to 93 days, so history stays reachable (Daily / Weekly / Monthly with Previous / Next, or a custom range).

* **Employee activity** (default tab): employees department by department, Sales and Support apart; filters: department, designation, employee name (instant, in the page)
  and period. Columns: Employee Name, Department, Designation, Activity Date (the day of the person's latest call in the period), Actions. **View Activity** opens the
  figures, every call (time in India, type, masked number, duration, status; paged) and the follow-ups. **Download PDF** is that employee's report (up to the newest
  5,000 calls, said on the page when there are more); **Department PDF** and **Consolidated PDF** reuse the heads' PDF drawing.
* **Sent reports (archive)**: the reports sent before this change, unchanged and downloadable.
* **Heads** (Operations Head, Department Head): the **Send to HR** button is gone; **Export PDF** stays. The old send endpoint and table are left in place, unused by any screen.
* **Database**: `private.croc_report_core` is the report builder (moved unchanged out of `public.croc_report_build`, plus each person's `lastActivityAt`); the heads' function and
  `public.croc_hr_activity` are thin wrappers, so HR's figures are the heads' and the dashboard's. `croc_hr_options`, `croc_hr_employee_activity` are new. Scope: `private.is_hr_leadership()`
  (Super Admin and every non-Recruiter HR member: all departments) or `private.department_hr_scope()` (a Department HR: their own department); anyone else is refused
  (403), an employee outside the scope is "not found". Read-only; nothing is stored. Heads' own visibility is unchanged (`private.croc_report_visible` = `croc_can_view` or HR scope).
* API: `GET /crocodial/hr/activity | options | employee | employee/daily | pdf | employee/pdf` (`employee/pdf?layout=daily` is the weekly PDF).

---

# Crocodial activity reports (Export PDF · Send to HR · HR "Crocodial Activity")

Migration `20270502000100_crocodial_activity_reports.sql`. **Not run by the code: the owner runs it in the Supabase SQL editor.** Until it is run the
screens show nothing new (no buttons, no menu entry, no error): `GET /crocodial/report/access` answers "no access" when the database function is missing.

## What it does

| Who | Where | What |
| --- | --- | --- |
| Operations Head (shown as "CEO"), Department Head | Crocodial dashboard, under the sync buttons | Filters (department, division, designation, employee; the period is the dashboard's own date buttons or custom range), the live report, **Export PDF**, **Send to HR**, and "Reports I sent to HR" |
| HR (every active HR member who is not a Recruiter), Managing Director | HR side panel > Reports > **Crocodial Activity** | Every report sent, Sales and Support apart and by department; filter by department / side / sender / period; search; **View** (inside the CRM) and **Download** |
| A Department HR (HR (Digitree) ...) | their dashboard > Crocodial Activity | Only their own department's reports |

A report is **one department and one side** (Sales or Support). Choosing several departments or "Sales and Support" gives one section (one page group, own
totals) per department and side in the PDF, and **Send to HR creates one report, one PDF and one notification per section**. Sales and Support are never added
together and nothing is totalled across departments.

## One source of figures

`public.croc_report_build(from, to, department, division, designation, profile)` builds the report. Per person it uses the same helpers `public.croc_activity` (and so
`croc_team_activity`, the existing dashboard) uses: `private.croc_person_state`, `croc_window`, `croc_call_summary`, `croc_person_calls`, `croc_number_key`, and a copy of
`croc_activity`'s follow-up logic (`private.croc_report_followups`). It skips what a report never shows (the per-day chart, recent calls, lead counts), which is most of
`croc_activity`'s cost: measured on the 2,000,000-call scale seed (25 people), 90 days took about 6.5 s against about 40 s for `croc_team_activity` (7 days: 0.5 s against 1.2 s).
So for the same period and people the figures are identical: `supabase/tests/crocodial_activity_reports_test.sql` compares them person by person (calls, unique numbers,
incoming / missed, follow-ups, last synchronisation, freshness) and total by total, including a one-side department where connection rate and unique numbers must match exactly.
**If `croc_activity`'s call or follow-up rules ever change, change `croc_report_followups` with them: that test will fail until you do.** The screen shows that object, the PDF is drawn from it
(`server/crocodial/reportPdf.ts` formats, it computes nothing), and the saved copy is that object. Facts this relies on, all unchanged:

* attribution only through an approved mapping in effect at the call's time; unmapped users' calls are nobody's; rows Crocodial no longer returns (`missing_since`) are not counted;
* duplicates cannot occur: the key is `(connection_id, external_id)`; "unique numbers" counts the last 10 digits once (and once across the section's people);
* `connected` / `not connected` are as Crocodial marked them; an outgoing call with no status is shown as "unknown status" (never counted as failed): `made = connected + not connected + unknown`;
* talk time is the duration of connected outgoing calls; connection % = connected / outgoing;
* follow-ups: scheduled / completed are those whose scheduled date is inside the period; pending = scheduled - completed (as the dashboard); **overdue is "as of the report date", not windowed**;
* an employee whose Crocodial data has never been read is "not available" (no figures, never zeros, left out of the totals); data older than 24 hours is flagged;
* days are India calendar days; the period is at most 93 days (the existing limit); every time printed is India time. The sync reads every page of Crocodial
  (500 rows a page, see `CROCODIAL_GUIDE.md` §4), the report is an aggregate over the stored rows, not over what a screen shows.

Not Crocodial data and not in the report: demos (CRM).

## Who may do what (enforced in the database; the API and screens only repeat it)

| | |
| --- | --- |
| Prepare / export / send | stored role `DEPARTMENT_HEAD` (Operations Heads included) who is not in the HR department, and only for people `private.croc_can_view` lets them see (their own departments and sides; an Operations Head's assigned departments). The Super Admin, Team Leads, Team Members, HR and Accounts cannot |
| Read the HR inbox | `private.is_hr_leadership()` (Super Admin; every active HR member who is not a Recruiter) = every report; a Department HR (`private.department_hr_scope()`) = their own department's; a sender = their own (while still a head) |
| Anyone else | a report they may not open is "not found", the same answer as one that does not exist; lists refuse (403) |

No department, role, id or designation sent by the browser grants anything: they only narrow. The table `croc_activity_reports` has no grants (RLS on, no policy): it
is reached only through the functions.

## Send to HR, step by step

1. The server asks `croc_report_build` (as the caller) and skips sections already sent unchanged or with nobody's data read.
2. For each remaining section it draws the PDF **from that section** and stores it in the private bucket `hr-documents` under `crocodial-reports/<department>/<uuid>.pdf` (`StorageRepository.storeGenerated`: the provider is asked for size and `%PDF`).
3. It calls `croc_report_submit` with the section's figures hash and the file's size and SHA-256. The database **builds the report again** and refuses (`CONFLICT`) if the figures changed since the PDF was drawn; refuses a duplicate; stores the report (figures + file reference); notifies HR (`CROC_ACTIVITY_REPORT_RECEIVED`, category Reports) and, for that department, its Department HR; writes the audit row. If anything fails the stored file is removed (no orphans).
4. Duplicates: the same sender, department, side, period, filters and figures cannot be sent twice (unique `(submitted_by, dedupe_key)`; advisory lock against two tabs). A retried click carries the same request id (a UUID derived per section) and returns the same report. New calls change the figures, so the same filters are then a new report; the history keeps both.
5. Opening: `GET /crocodial/reports/:id/file?action=VIEW|DOWNLOAD` asks the database first (audited), then reads the file and **verifies its SHA-256** before serving it as base64. The storage location never reaches the browser.

## API

`GET /crocodial/report/access | options | preview | pdf` · `POST /crocodial/report/submit` · `GET /crocodial/reports` (`mine=true` for the sender's history) ·
`GET /crocodial/reports/filters` · `GET /crocodial/reports/:id/file`. Types: `shared/contracts.ts` ("Crocodial activity reports"), schemas: `shared/validation.ts`.

## Tests

`supabase/tests/crocodial_activity_reports_test.sql` (figures, equality with the dashboard, filters, permissions, duplicates, retry, notifications, audit, HR scope),
`crocodial_report_pdf.test.ts` (the PDF's content, pagination, page numbers), `crocodial_report_service.test.ts` (send flow with fakes: orphan files, checksum, older database),
`ui_crocodial_reports.test.mjs` (both screens, desktop and phone), and a block in `api_integration.test.ts` (real HTTP > PostgREST > PostgreSQL, real PDF and storage).

## Known limits

* The PDF uses the standard fonts: names with characters outside Latin-1 (for example Devanagari) cannot be drawn and are left out of the PDF (they show on screen).
* Which HR members count as "the respective HR" is the existing rule (all non-Recruiter HR members; a Department HR for their department). There is no per-department HR assignment table.
* A person with two approved Crocodial mappings is reported in the department and side of the latest one (their calls are counted across all their mappings, as on the dashboard).

* Observed (not changed here): `croc_team_activity`, the existing dashboard function, takes about 40 s for 90 days on the 2,000,000-call scale seed (per-day chart per person); the report does not have that cost.

## HR: Sync All Employee Data and Daily Reports (migration `20270509000100_hr_crocodial_sync_and_daily_reports.sql`)

Run after `20270507000100`; read-only apart from the refresh request rows the existing refresh writes; safe to run twice.

* **Sync All Employee Data** (HR > Crocodial Activity > Employee activity) is the existing refresh with a new scope `HR` (`croc_refresh_request('HR')`): it covers every
  connected employee HR may read (central HR: all departments, Sales and Support; a Department HR: their own department) and reuses the employees' own sync
  (`runCrocodialSync`, one account-level read per connection, a running read is joined, one under 2 minutes old is not repeated), so no record is duplicated and only
  APPROVED employee mappings are read. The button shows progress and "Last synced", reloads the figures when the read is over, and lists each employee whose data
  could not be synchronised (`croc_hr_sync_status`, `GET /crocodial/hr/sync/:id`). HR no longer depends on employees pressing Sync My Data.
* **HR > Daily Reports > Sales / Support** (`hr_daily_reports`, `GET /hr/daily-reports`) lists the submitted daily reports (`work_reports`, drafts never) of the Department
  Heads, Team Leads and Team Members of that side, with Employee Name, Designation and date filters, and View Report (Work Completed, Work Pending, Additional Notes).
  A report is visible as soon as it is submitted. A Department Head belongs to the side(s) in `department_access` (else `head_division`, else both). Central HR reads every
  department, a Department HR their own. AI Studio keeps its own report tables and screens (unchanged).

### HR > Reports > Daily Reports: Department dropdown and Sync Data (migration `20270510000100_hr_daily_reports_department_filter.sql`)

Run after `20270509000100`. The daily reports page is one entry, **Daily Reports**, in the HR sidebar's **Reports** section (it replaces the separate Sales / Support entries). It has a Sales / Support
switch, a **Department** dropdown (the departments of that side HR may read; `hr_daily_reports` takes `p_department` and answers with `departments`), the Designation, Employee Name and date filters, and
a **Sync Data** button: the existing Crocodial refresh for every connected employee (scope HR), which reloads the list when it finishes. The migration drops the seven-argument `hr_daily_reports` of
`20270509000100` (PostgREST cannot choose between two functions that differ by a defaulted argument): run the migrations in order, and do not run `20270509000100` again after this one.

## HR Weekly report: one card per date (no migration)

*Decision.* In HR > Crocodial Activity > one employee, the **Weekly** period shows the figures of the whole week (counted over the week) and then one card
for every date of the week (Monday to Sunday), each with outgoing calls, connected, not connected, connection %, talk time, unique numbers, follow-ups
(completed / scheduled) and incoming / missed. A date without calls is a zero card (connection % `N/A`). No individual call is listed: the Daily, Monthly and
Custom views keep the call table. `Weekly PDF` (and the row's `Download PDF` while Weekly is chosen) is the same layout (`employee/pdf?layout=daily`).

*How.* `GET /crocodial/hr/employee/daily?profileId&from&to` (at most 14 days) calls the existing `croc_hr_employee_activity` once for the whole period and once per
date with `limit 1`, so every figure follows the same connected / talk-time / unique-number rules and the same HR permission check (`private.croc_hr_can_read()`).
The week's unique numbers and connection % come from the whole-period read, never from adding up the days (the same number called on two days counts once).
*Known limit:* one database read per date (8 for a week); the unique-number count cannot be rebuilt in the browser because phone numbers are masked.

## AI Studio > Reports: period choices and PDFs

*Decision.* The department and Team Lead report lists get **Daily / Weekly / Custom range** (they only set the From / To dates the list already filters by; a
week is Monday to Sunday) and **Individual Employee PDF / Team Lead PDF / Complete Team PDF**. The Team Lead filter narrows the Employee filter to that team.
The PDFs are made in the browser from the same list and detail calls as the screen (`src/components/ai-studio/reportDownloads.ts`), so the database still decides
which reports the caller reads: the submitted Work Completed, Work Pending and Additional Notes word for word, the submission date and status, the employee,
designation, team and Team Lead, the period and the task completion details. Drafts never appear. No migration.

## Support employees: the standard report plus Support parameters (migration `20270603000100_crocodial_support_customers_approached.sql`)

Every employee on the **Support** side (any department) gets the standard Crocodial Activity report with the Support parameters added,
automatically: nothing is set per person, and a newly mapped Support employee has it at once. Who may see whom is unchanged (`croc_report_visible`).
Sales employees keep their job-role reports (Telecaller, Business Associate, Sales Executive); nothing about them changed.

| Figure | Source |
| --- | --- |
| Total Outgoing Calls, Connected Calls, Not Connected Calls, Connection % | existing (outgoing calls) |
| Total Incoming Calls, Missed Calls | existing (shown as two cards, no longer "incoming / missed") |
| Total Call Duration | existing talk time (connected outgoing calls) |
| Unique Numbers | existing (each phone number called once) |
| Follow-ups | existing (completed / scheduled) |
| **Customers Approached** | **new**: the different CRM customers behind the employee's outgoing and incoming calls: the call's Crocodial lead, linked to a customer by the existing lead reconciliation (`crocodial_crm_lead_links`). A customer called ten times, or reached through two Crocodial leads, is one. Missed calls do not count. Kept apart from Unique Numbers. |

* One list (`shared/crocodialSupport.ts`) feeds the screen and every PDF, so they cannot differ.
* **Never 0 for missing data:** Customers Approached is `null` (N/A) before the migration is run, for an employee whose Crocodial data was not read, and
  when no lead of the employee's Crocodial account is linked to the CRM (lead linking not in use there). Once the account links leads, 0 is a real 0.
* Daily / Monthly / Custom: the ten figures as cards, with the detailed call history and the follow-ups under them, as before.
* Weekly: the week's figures, then one row for each date and a **Weekly Total** row counted over the whole period (not added up from the days: a customer
  approached on two days is one). The individual weekly PDF is **one A4 landscape page** with the same table.
* Department PDF (Support section): the ten figures as cards, an employee table with all ten columns and a department total (each customer and number once
  across the employees).
* The department report's data hash is unchanged, so a report already sent to HR is still recognised as sent.
* Tests: `crocodial_activity_reports_test.sql` (two Support employees, repeated calls, two leads for one customer, a missed-call-only customer, an
  unlinked lead, the department total, one date, N/A before linking, scope refusal), `crocodial_report_pdf.test.ts`, `ui_crocodial_reports.test.mjs`.
  Evidence files (scratch-database data, test names only): `docs/screenshots/support-crocodial-report/`.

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

`public.croc_report_build(from, to, department, division, designation, profile)` builds the report. It calls `public.croc_activity` for each person (the same
call `croc_team_activity`, the existing dashboard, makes) and the same helpers (`private.croc_person_calls`, `croc_number_key`, `croc_window`), so for the same period
and people the figures are identical (`supabase/tests/crocodial_activity_reports_test.sql` proves person by person and total by total, including a one-side
department where connection rate and unique numbers must match exactly). The screen shows that object, the PDF is drawn from it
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

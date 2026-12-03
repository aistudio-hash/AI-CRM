# Amuwa Design Studio: weekly reports, PDFs and forwarding to HR / the Superadmin

Migration `supabase/migrations/20270327000100_design_studio_weekly_reports.sql` (safe to run twice; nothing is deleted; no existing function, table or
workflow is changed). Department: **Amuwa Design Studio** (slug `designstudio`), not AI Design Studio and not AI Studio.

```
Team Member submits the daily report -> Team Lead approves (unchanged)
  -> the Department Head (Mansi Wadekar) reviews the weekly reports built from the daily reports
  -> forwards an individual, team or department report to HR (Payal Chinchghare) and / or the Superadmin
  -> the recipients view, download, add remarks and mark it reviewed -> the Department Head sees the status and the remarks
```

Nobody's name is in the code: the **department and the role** decide (the Department Head of `designstudio`), and the HR recipients are a list the
Superadmin keeps (the migration adds Payal Chinchghare to it when exactly one active HR member has that name).

## Department Head: Daily Reports > Weekly Reports

A **Weekly Reports** tab in the existing Daily Reports page (no new sidebar entry), shown only to the Department Head of Amuwa Design Studio.

* **Week:** Current Week, Previous Week or a Custom Date Range (up to 31 days).
* **Summary cards:** total employees, reports submitted (of expected), reports missing, pending approval, approved, forwarded.
* **Missing reports** are the working days (Monday to Saturday, from the day the person joined up to today, without an approved full-day leave) with
  no submitted report. They are listed by date and never counted as work.
* **Individual Reports:** one row per Team Lead and Team Member: name, designation, team, reporting Team Lead, week, tasks (completed / assigned),
  the latest Work Completed / Work Pending / Additional Note, submission status, Team Lead approval (a Team Lead's own reports: the Department Head's),
  forwarding status, and View / PDF / Forward. Filters: team, Team Lead, Team Member, submission status, approval status, forwarding status.
* **Team Reports:** a card per team with all its people, and View / PDF / Forward for the whole team.
* **Department Reports:** the whole department, with View / PDF / Forward.
* **Forwarded Reports:** every report the Department Head sent, with each recipient's review status and remarks.
* **View** shows the report as it will be sent: per person the missing days and each day's Work Completed, Work Pending and Additional Note with its
  approval (and the reviewer's remarks of a returned report).
* **Forward** opens the report for review first, then **Send to HR**, **Send to Superadmin** or **Send to Both**.

Nothing is typed again: the weekly report is built by the database (`private.dsw_build`) from `work_reports` (the daily reports keep their fields and
word limits; nothing is copied into them or deleted).

## Forwarding

* The report is saved as it is at that moment (`dsw_forwards.content`), with the sender, the type and subject, the week and the time, and one row per
  recipient (`dsw_forward_targets`: HR, SUPER_ADMIN) holding the recipient's review status, remarks, reviewer and time.
* **No duplicates:** each Send carries a request id (a double click or a retry returns the first result); a report already sent unchanged to the same
  recipient is refused with "already sent to ... on ...". If the report changed (a day approved later, a new report), it can be sent again as a new version.
* **Notifications** (`DSW_WEEKLY_REPORT_RECEIVED`) go to the named HR members and / or every active Superadmin; a review or remark notifies the sender
  (`DSW_WEEKLY_REPORT_REVIEWED`). Clicking opens the report in the recipient's dashboard. Every forward and review is in the audit log.

## HR: Reports > Department Weekly Reports

HR's menu has a **Reports** section with *Daily Reports – AI Studio* (unchanged) and **Department Weekly Reports**, shown to the HR members named to
receive weekly reports. Columns: department, Department Head, reporting week, report type, received, HR review status, HR remarks, View report and
Download PDF. Filters: department, week, report type, review status. Opening a report shows the complete saved report; HR saves remarks and marks it
reviewed. Another HR member who is not named gets no entry and is refused by the database.

## Superadmin: Reports & Performance > Department Weekly Reports

A tab of the existing Reports & Performance page (no Amuwa Design Studio module is added to the sidebar): the reports sent to the Superadmin, with the
same filters, View, Download PDF, remarks and Mark as reviewed, and the **HR recipients of weekly reports** list (add or remove an active HR member).

## PDF

Drawn on the server (`server/reports/weeklyPdf.ts`, pdf-lib) from the database's report, or from the saved copy for a forwarded report (what the
recipient received). A4, the Amuwa Corporation logo and title on every page, department, Department Head, reporting week, report type, forwarded by /
when, generation time, the summary, a team-by-team table, then each person's days with Work Completed, Work Pending, Additional Note, the task summary
and the approval status; page numbers. Text is wrapped to the column (long words are broken, never cut off) and a line never splits across pages.
The standard PDF fonts draw Latin text only: typographic quotes and dashes become plain ones, the rupee sign becomes "Rs.", and other characters
(for example Devanagari) are left out of the PDF; they are shown in full on screen.

## Data and API

| Table | Purpose |
| --- | --- |
| `dsw_forwards` | a forwarded report: department, type, subject, week, saved content and its hash, version, sender, time, request id |
| `dsw_forward_targets` | each recipient of a forward: HR or SUPER_ADMIN, review status, remarks, reviewer, time |
| `dsw_hr_recipients` | the HR members who receive the reports sent to HR |

RLS is on and nothing is granted to the app roles; every read and write goes through `security definer` functions that read the caller from the login.

| Method and path | Who | Function |
| --- | --- | --- |
| `GET /design-studio/weekly/access` | anyone signed in | `dsw_access` |
| `GET /design-studio/weekly?from&to` | the Department Head | `dsw_weekly` |
| `GET /design-studio/weekly/report?type&subjectId&from&to` and `/report/pdf` | the Department Head | `dsw_report` |
| `POST /design-studio/weekly/forwards` `{ type, subjectId?, from, to, targets, requestId }` (strict) | the Department Head | `dsw_forward` |
| `GET /design-studio/weekly/forwards?from&to&type&reviewStatus&departmentId&page&pageSize` | the head, named HR, the Superadmin | `dsw_forwards_list` |
| `GET /design-studio/weekly/forwards/:id` and `/:id/pdf` | the head, the recipients | `dsw_forward_get` |
| `POST /design-studio/weekly/forwards/:id/review` `{ remarks?, reviewed }` | the recipient (HR on HR's row, the Superadmin on theirs) | `dsw_forward_review` |
| `GET` / `POST /design-studio/weekly/hr-recipients` | the Superadmin | `dsw_hr_recipients_list`, `dsw_hr_recipient_set` |

## Deploying

Run `20270327000100_design_studio_weekly_reports.sql` in the Supabase SQL editor, then deploy the app. Then check, as the Superadmin, Reports &
Performance > Department Weekly Reports > *HR recipients*: Payal Chinchghare should be listed (the migration adds her only when exactly one active HR
member has that name; otherwise add her there). Before the migration, the new tab and pages show an error and nothing else changes.

## Tests

* `supabase/tests/design_studio_weekly_test.sql`: the week built from the daily reports (missing days, Team Lead's own reports, approvals), who may
  read it, forwarding (both, HR, Superadmin, double click, duplicates, versions), notifications, the recipients' lists, filters and reviews, nobody else.
* `supabase/tests/design_studio_weekly.test.ts` (unit): schemas, the PDF (pages, A4, wrapping, characters), the file name.
* The *Amuwa Design Studio weekly reports* block of `api_integration.test.ts`.
* Browser: `supabase/tests/e2e/run-design-studio-weekly.sh` with the accounts of the Team Member, Team Lead, Department Head, HR and the Superadmin.

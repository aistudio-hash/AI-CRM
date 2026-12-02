# Daily Report: Previous Reports

Migration `supabase/migrations/20270326000100_daily_report_previous_reports.sql` (safe to run twice; nothing is deleted; the existing submit and approval
functions are not changed).

Every employee who writes daily reports can see, preview, edit and resubmit their own submitted reports from a **Previous Reports** tab inside the
existing Daily Report page. No sidebar entry was added. It covers both report systems:

* the work reports of every department except AI Studio (`work_reports`), and
* AI Studio's daily reports (`ai_studio_daily_reports`).

## Tabs

| Who | Daily Report page tabs |
| --- | --- |
| Team Member | **Daily Report** (the form, was *Submit Daily Report*), **Previous Reports**, My Reports (drafts and returned reports, unchanged), Task Reports |
| Team Lead | **My Daily Reports**, **Previous Reports**, **Team Member Reports**, Team Reporting Overview, Task Reports |
| Department Head | **My Daily Reports**, **Previous Reports**, **Department Reports** (was *Team Reports*), Pending Approvals, Daily Department Summary, Weekly Department Report, Task Reports |
| AI Studio Team Member | **Daily Report**, **Previous Reports**, My Reports |
| AI Studio Team Lead | My Daily Reports, **Previous Reports**, Team Member Reports |

The AI Studio Department Head (the Super Admin) does not write daily reports, so their page is unchanged. The Operations Head and the Super Admin do
not write work reports either.

## The table

Report date · Project / assigned task (or *No assigned task*) · Work completed (preview) · Submitted (the original submission, and the latest
resubmission) · one column per reporting level · Final status · Last updated · **Preview** and **Edit**.

* Latest first. Filters: date range, approval status (Pending (any), Approved, Rejected, Returned for Correction, Resubmitted) and a search over the
  three fields, the title and the task / project names. Filtering, searching and paging happen in the database (10, 20 or 50 a page).
* Wide screens show the table; phones and tablets show one card per report with the same information and buttons.
* Colours: green approved (and forwarded to HR), amber pending, red rejected, blue resubmitted, orange returned, grey for *Awaiting Previous
  Approval* / *Not Applicable*.

### Levels, by department (all read from the records)

| Department | Columns | Where each status comes from |
| --- | --- | --- |
| Every department except AI Studio | Team Lead Approval, Department Head Review, Operations Head Review | `tl_status`; `dh_status` (the Department Head's existing daily approval of Team Member / Team Lead reports) with the weekly report's state as a note; the weekly department report (`work_report_packages`) that covers the report date: *Awaiting Previous Approval* until the Department Head submits the week, *Pending* while it waits for the Operations Head, *Approved* / *Returned* after their decision, *Not Applicable* where the department has no Operations Head. A Department Head's own report is reviewed daily by the Operations Head. |
| AI Studio | Team Lead Approval, HR Forwarding (and Department Head Approval for a Team Lead's own report or a member without a Team Lead) | the report's status and `tl_*` / `dh_*`; HR: *Forwarded to HR* once the current version reached HR (`hr_sent_revision = revision`). No Department Head step is added to a Team Member's report. |

Statuses: Pending Approval, Approved, Rejected, Returned for Correction, Resubmitted, Awaiting Previous Approval, Not Applicable (and Forwarded to HR).
The weekly reviews stay weekly: nothing here makes them daily approvals.

## Preview

Employee, department / team, designation, reporting date, project and tasks, Work Completed, Work Pending, Additional Note, original submission time,
last edited time, latest submission, version, final status, each level's status with the approver, the date and time and the remarks of a rejection
or return; the earlier versions (their text and their approvals) and the approval history. Available for every submitted report, whatever its status.

## Edit and resubmit

* **Edit** (in the row or the preview) opens the saved Work Completed, Work Pending and Additional Note in a dialog with the live word counters of
  every daily report form (`ReportWordFields`): Work Completed 10 to 150 words, Work Pending and the Additional Note within the limits the other forms
  use (Work Pending is 150 words since `20270319000100`; the Additional Note 50). The reporting date, title and tasks are kept as submitted.
* **Cancel** closes it; **Save & Resubmit** sends it. The button is disabled while saving; the server's message is shown next to the buttons.
* Allowed for any submitted report: pending, approved, rejected, returned. A draft is edited in the Daily Report form as before.
* What the database does (`work_report_edit_resubmit` / `ai_studio_report_edit_resubmit`, one transaction, row locked):
  1. only the author (anybody else gets *Not found*); refuses an edit that changes nothing, and a stale version (`expectedRevision`, concurrent edits /
     double clicks);
  2. keeps the version as it stood, with all its approvals, in `daily_report_revisions`;
  3. updates the same report (no second report): new text, version + 1, `last_edited_at`, `edit_count`, the approvals of the current version cleared;
  4. routes it like a first submission: a Team Member's report to their Team Lead (*Pending Team Lead Approval*, shown as *Resubmitted*), a Team Lead's
     to the Department Head, a Department Head's to the Operations Head; AI Studio as `ai_studio_daily_report_save` does;
  5. records the step in the report's history (with the changed fields for AI Studio) and the audit log;
  6. notifies the reviewer (`REPORT_EDITED_RESUBMITTED` / `AI_STUDIO_REPORT_EDITED`, opening the report), an earlier approver who is not asked again
     (`REPORT_EDITED_APPROVAL_RESET`), and, for an AI Studio report HR already had, the named HR employees (`AI_STUDIO_REPORT_EDITED_HR`);
  7. **weekly report**: if a weekly department report already covers the day (submitted to, or approved by, the Operations Head), it goes back to the
     Department Head as *Revision required* with a note, so it is resubmitted and approved again; if HR had already started its review, its status
     stays, it is flagged (`daily_edit_flagged_at`) and HR is told. Everyone concerned gets `REPORT_WEEKLY_DAILY_EDITED`. The flag clears when the
     Department Head resubmits the week.
* After the reviewer approves, the report continues through the existing hierarchy (Department Head; for AI Studio, HR receives the new version).
* The reviewer screens are unchanged: the edited report appears in the Team Lead's *Team Member Reports* (AI Studio: *Awaiting my approval*).

## Data and API

| Table | Change |
| --- | --- |
| `daily_report_revisions` (new) | one row per earlier version: source, report, version, the full row as it was, the status when edited, who and when. RLS on, no grants. |
| `work_reports`, `ai_studio_daily_reports` | `first_submitted_at`, `last_edited_at`, `edit_count` (filled by a trigger on submission; older rows read the first submission from their history) |
| `work_report_packages` | `daily_edit_flagged_at`, `daily_edit_note` |

| Method and path | Function |
| --- | --- |
| `GET /work-reports/previous?from&to&status&search&page&pageSize` | `work_reports_previous` |
| `GET /work-reports/previous/:id` | `work_report_previous_get` |
| `POST /work-reports/previous/:id/resubmit` `{ workCompleted, pendingWork?, remarks?, expectedRevision? }` (strict) | `work_report_edit_resubmit` |
| `GET /ai-studio/previous-reports`, `GET /ai-studio/previous-reports/:id`, `POST /ai-studio/previous-reports/:id/resubmit` | the `ai_studio_*` equivalents |

Shapes: `PreviousReportPage`, `PreviousReportDetail` (`shared/contracts.ts`); schemas `previousReportsQuerySchema`, `previousReportEditSchema`
(`shared/validation.ts`); labels and colours `shared/previousReports.ts`. Screens: `src/components/reports/previous/PreviousReports.tsx`, used by
`ReportsWorkspace.tsx` and AI Studio's `DailyReportsPage`.

## Deploying

Run `20270326000100_daily_report_previous_reports.sql` in the Supabase SQL editor, then deploy the app. Before the migration the new tab shows an error
message and nothing else changes; the rest of the app works as before.

## Tests

* `supabase/tests/daily_report_previous_test.sql`: listing, filters, preview, edit of a pending, approved, returned and rejected report, approvals reset
  and kept in the revisions, the weekly report sent back, notifications, no duplicates, nobody else can preview or edit, AI Studio with HR.
* `supabase/tests/daily_report_previous.test.ts` (unit): schemas, labels, colours, columns.
* The *Previous Reports* block of `api_integration.test.ts`.
* Browser: `supabase/tests/e2e/run-previous-reports.sh` (desktop and phone, Sales and AI Studio).

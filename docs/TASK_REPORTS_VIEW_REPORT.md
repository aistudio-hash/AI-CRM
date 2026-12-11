# Task Reports: View Report (an employee's daily reports, read in place)

Migration `supabase/migrations/20270428000100_employee_daily_reports_view.sql` (one new function; safe to run twice; no table, column, policy,
trigger or existing function is changed; nothing is deleted). The code works before the migration is run: the page and the new button are there, and
the window says the reports could not be loaded until the function exists.

## What it is

On **Team Tasks → Task Reports → Reports** (the page of `src/components/tasks/head/HeadReports.tsx`) both tables, **By team lead** and **By team member**,
have a new last column, **Action**, right after Completion, with a **View Report** button for every person. It opens a side panel (a full-width sheet on a
phone) with what that person actually wrote in the Daily Report module:

* Employee name, designation, department (once at the top, and on every card)
* Report date, **Work Completed**, **Work Pending**, **Additional Note** (an empty field reads "Not provided")
* Submission date and time (the first submission; an edited and resubmitted report also shows when it was edited, and carries the latest text)
* History, latest first, twenty at a time with **Load older reports**
* Filters **Today**, **Last 7 Days**, **Last 30 Days**, **All Time**, **Custom Date Range**. The window opens on the period the Task Reports page is on
  (All time / Last 30 days / Last 7 days). Last 7 / 30 Days include today; the dates are office time (India), the same "today" as the daily report form.
* "No daily reports submitted for the selected period." when there is none; a **Close** button, the X and Escape.

The page itself is unchanged: same columns, cards, filters, Export (the CSV has no Action column) and completion figures. The component is shared, so the
button appears on every dashboard that shows this page: the Department Head dashboard (`DepartmentHeadDashboard`, which includes Amuwa Design Studio's
Department Head) and the unified International / Reseller dashboard.

## Data

No new table and no copy. `public.employee_daily_reports(employee, from, to, limit, offset)` reads the live rows of `work_reports` (the Daily Report
module), by the employee's user id (`author_id`): a report written without an assigned task is the same kind of row and is included; an edited and
resubmitted report is the same row with the new text (`work_report_edit_resubmit`), so only the latest saved text is shown and never twice; drafts are
never returned; ordering is report date, then submission time, newest first. API: `GET /work-reports/employee/:id/daily-reports?from&to&limit&offset`
(`WorkReportService.employeeDailyReports`, one repository call, no new service or table).

## Who may read whose reports (the database decides)

| Caller | May read |
| --- | --- |
| Superadmin | every department (AI Studio keeps its own report table and screens) |
| Operations Head | the Department Heads, Team Leads and Team Members of the departments they are in charge of |
| Department Head | the Team Leads and Team Members of their department, within their division and team scope |
| Team Lead | their own Team Members |
| Team Member, HR as such, clients, visitors | nothing (their own reports are in My Reports) |

The person must be in `private.daily_report_people()` (exactly the set the Daily Reports hierarchy screen lists for that role) or be the caller, and each
report is checked again with `private.can_view_report()`, the row rule that opens one report elsewhere. An id outside the line and an id that does not
exist get the same `FORBIDDEN` answer, so ids cannot be probed. The browser sends only the employee id and dates; the query schema is strict (no role,
department or other employee). A person who has left (inactive) is not in `daily_report_people()`, so their reports are not opened here.

## Tests

`supabase/tests/employee_daily_reports_test.sql` (every role, the refusals, ordering, range, paging, drafts, edited reports), the block "Task Reports >
View Report" in `api_integration.test.ts`, `employee_daily_reports.test.ts` (schema, service, periods), `ui_view_report.test.mjs` (the table, the
window, filters, paging, refusal, stale answers, phone width).

## Known limits

* Rows whose person is not in the caller's reporting line (for example a task assigned to someone from another department) show the refusal in the window.
* No export of the reports from the window; the Task Reports Export is unchanged.

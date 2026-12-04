# Daily reports: direct visibility through the hierarchy

Migration `supabase/migrations/20270401000100_daily_report_direct_visibility.sql` (safe to run twice; nothing is deleted; existing reports, reviews and
history are kept).

A submitted daily report is visible **at once** to every higher authority of the author's reporting hierarchy. No approval, no weekly report and no
manual forwarding is needed for anyone to see it, and it does not matter whether the report links an assigned task.

| Author | The report is visible at once to |
| --- | --- |
| Team Member | their Team Lead, their Department Head(s), their Operations Head |
| Team Member with no Team Lead | their Department Head(s), their Operations Head |
| Team Lead | their Department Head(s), their Operations Head |
| Department Head | their Operations Head |

* The relationships are the actual ones in the database (the member's Team Lead `private.direct_lead_of`, the Department Heads who cover the
  department and the team's function `private.head_covers`, the Operations Head(s) of the department `private.report_oh_ids` /
  `department_operations_owner` / `operations_head_departments`). Nothing is hard-coded; nobody unrelated sees the report.
* One report record. Nothing is copied per recipient.
* An Operations Head assigned to several departments sees all of them.
* Departments with combined Sales and Support (International, Reseller) follow the same rules (`private.scopes_of`).
* **AI Studio** keeps its own daily reports, its HR forwarding and its recipients (Team Lead -> HR, the Super Admin reads every report); it is
  not part of this view (`docs/AI_STUDIO_DAILY_REPORTS.md`).

## Why reports were not visible before

| Cause | Where | Fixed by |
| --- | --- | --- |
| The Department Head's *Department Reports* showed a Team Member's report only after the Team Lead approved it. | `work_reports_department`, the Department Head's *Pending Approvals* | `daily_reports_hierarchy` lists every submitted report; the old box is replaced. |
| The Operations Head's *Department Reports* listed the Department Heads; the Team Leads and Team Members opened only after the Department Head sent the weekly report, and members only once approved. | `work_reports_operations_department` (`released` = weekly package sent) | `daily_reports_hierarchy` shows every level at once. The old view is kept as *Weekly Department View*. |
| A Team Member with no Team Lead could not submit ("You are not assigned to a Team Lead yet"). | `work_report_submit`, `work_report_edit_resubmit` | They submit to the Department Head(s) of their department. |
| Submitting notified only the next reviewer. | `work_report_submit` | Every higher authority is notified once (below). |

The row check itself (`private.can_view_report`) already let these people read a submitted report; the lists decided what they could find. Reports
without tasks were never refused by the database: the form now says plainly that tasks are optional and a failed task list never blocks Submit.

## Statuses

* **Submitted** / **Pending Submission** are the primary statuses (a person card is *Submitted* when every expected report of the range is in,
  *x of y submitted* for part of a longer range, *Pending Submission* when none is, *No report due* on days nobody is expected to report).
* **Reviewed** / **Not reviewed** is information only. The Team Lead's and Department Head's reviews (approve, reject, request a revision) are kept
  in the *Review Queue* tab, for the weekly cycle and Performance Management; they never decide who can see a report.
* Expected reports per person and day follow the existing rule (`private.report_expected_days`: working days of `report_settings`, from the day the
  person joined, not on approved full-day leave).

## Screens (the Daily Reports page)

| Who | Tab | What it shows |
| --- | --- | --- |
| Team Member | Daily Report | The form names everyone the report becomes visible to. Assigned tasks are optional; *No tasks are assigned to you* is not an error. After Submit: *Daily report submitted successfully. It is now visible to ...* |
| Team Lead | **Team Member Reports** | Summary (members, expected, submitted, pending, %) and one card per Team Member: name, designation, team, report date, Submitted / Pending Submission, submission time, View Report. |
| Team Lead | Review Queue | The optional review (was the content of *Team Member Reports*). |
| Department Head | **Department Reports** | Summary (Team Leads, Team Members, expected, submitted, pending, %). **Team Lead Reports**: a card per Team Lead (their own report). **Team Member Reports**: an expandable box per team (Team Lead, every member, the counts) and *Reporting to the Department Head* for members with no team. |
| Department Head | Review Queue | The optional reviews (was *Pending Approvals*). |
| Operations Head / Super Admin | **Department Reports** | Overall summary, then an expandable box per assigned department (name, Department Head, Team Leads, Team Members, expected, submitted, pending, %). Inside: **Department Head Reports**, **Team Lead Reports**, **Team Member Reports** (a box per team). |
| Operations Head / Super Admin | Weekly Department View | The earlier weekly view (department boxes, the weekly package, Department Head daily reports to decide on). |

* Every box opens and closes on its own; cards open one report at a time. A card with several reports (a longer range) lists them. While an
  employee name, designation or Submitted / Pending filter is set, the boxes open so the matches are on screen.
* **The report** (`DailyReportDetail`): employee, designation, department, team, reporting authority, report date, submission time, last update;
  Work Completed, Work Pending and Additional Note in full (never truncated); the linked tasks with their live status, or *No assigned tasks linked
  to this report.*; the employee's previous reports (each opens in the same panel); who can see it; *Review (optional)* for a reviewer.
  Opening a report changes nothing (it is not marked "under review").
* **Filters** (in the database): Today, Yesterday, Specific date, Current week, Previous week, Custom date range (at most 93 days); Department
  (Operations Head / Super Admin), Team (Department Head and above), Designation, Employee name, Submitted / Pending reports.
* Loading, empty and error states; desktop and phone layouts; the page refreshes by itself when a report changes (`useReportsLive`).

## Notifications

On every submission (`work_report_submit`), once per person:

* the reviewer (the Team Lead; the Department Head for a Team Lead or a member with no Team Lead; the Operations Head for a Department Head):
  `REPORT_SUBMITTED` / `REPORT_RESUBMITTED`;
* every other higher authority (`private.report_audience`: Department Head(s), Operations Head): `DAILY_REPORT_SUBMITTED`.

When a previous report is edited and resubmitted (`work_report_edit_resubmit`), the reviewer is told as before and the rest of the hierarchy gets
`DAILY_REPORT_UPDATED`. The report keeps its original submission time (`first_submitted_at`) and records the edit (`last_edited_at`, `edit_count`,
`daily_report_revisions`).

## Word limits

Work Completed 10 to 150 words (required), **Work Pending at most 100 words** (it was 150 since `20270319000100`), Additional Note at most 50 words, in
every daily report form, the API (`DAILY_REPORT_FIELDS`, 422) and the database (`private.report_word_max`). Older reports keep their text; the
limits apply when they are submitted again.

## Data and API

No table changes; one index (`work_reports_author_report_date_idx`).

| Function | Who | What |
| --- | --- | --- |
| `daily_reports_hierarchy(from, to, department?, team?, designation?, search?, status?)` | Team Lead, Department Head, Operations Head, Super Admin | The caller's hierarchy (`private.daily_report_people`), the counts and every submitted report of the range (each re-checked with `private.can_view_report`). Others: 403. |
| `daily_report_view(id)` | the author and every higher authority | One report in full. Anybody else: 404. |
| `work_report_submit`, `work_report_edit_resubmit` | the author | No Team Lead -> the Department Head; the whole hierarchy notified. |
| `work_reports_context` | everyone | adds `visibleTo`. |
| `private.is_report_reviewer`, `private.report_review_stage` | | the Department Head reviews a member with no Team Lead directly. |

| Method and path | Function |
| --- | --- |
| `GET /work-reports/hierarchy?from&to&departmentId&teamId&designation&search&status` | `daily_reports_hierarchy` (schema `dailyReportHierarchyQuerySchema`, strict) |
| `GET /work-reports/hierarchy/reports/:id` | `daily_report_view` |

Shapes: `DailyReportHierarchy`, `DailyReportView` (`shared/contracts.ts`). Screens: `src/components/reports/hierarchy/*`.

## Deploying

Run `20270401000100_daily_report_direct_visibility.sql` in the Supabase SQL editor, then deploy the app.

* Before the migration, the new tabs show an error message (the functions do not exist yet) and everything else works as before.
* After the migration, an older app keeps working; Work Pending over 100 words is refused by the database.

## Tests

* `supabase/tests/daily_report_direct_visibility_test.sql`: with and without tasks; visible at once to the Team Lead, Department Head and Operations
  Head before any review; nobody else (another team's Team Lead, another department's Department Head and Operations Head, a colleague); the Team
  Lead's and the Department Head's own reports; a member with no Team Lead; reviews as information; the counts; two departments for one
  Operations Head; every filter; editing keeps one record and the first submission time; notifications once each; no direct table access.
* `supabase/tests/daily_report_direct_visibility.test.ts` (unit): the query schema, the date filters, the word limits, a report without tasks.
* The *Daily reports: direct visibility* block of `api_integration.test.ts`.
* Browser: `supabase/tests/e2e/run-daily-report-hierarchy.sh` (the form without tasks, the three dashboards, the report in full, filters, live update,
  phone width). `reports-approval`, `previous-reports` and `design-studio-weekly` use the *Review Queue* tab for the optional reviews.

## Daily Reports redesign (one layout at every level)

The screens above were redesigned so every level reads the same way (no database change; the data is still `daily_reports_hierarchy` and
`daily_report_view`). Order on the page: heading, filter bar, compact summary, one section per designation, one card per employee, the report
opening inside its card.

| Dashboard | Heading | Filters (same bar, same style) | Sections |
| --- | --- | --- | --- |
| Operations Head / Super Admin | Department Reports | **Department** (All Assigned Departments + each assigned department), Date, Employee Name, Report Submission Status | Department Head Reports, Team Lead Reports, Team Member Reports |
| Department Head | Department Reports | **Team Lead / Team** (All Teams + each team, named by its Team Lead), Date, Employee Name, Report Submission Status | Team Lead Reports, Team Member Reports |
| Team Lead | Team Member Reports | **Team Member** (All Team Members + each member of their team), Date, Report Submission Status | Team Member Reports |
| Team Member | My Reports | Date, Report Submission Status; *Previous Reports* and *Submit Daily Report* buttons | a card per day (today shows *Not Submitted* until a report is sent) |

* **Date** defaults to today; any earlier date can be chosen. **Clear Filters** goes back to today with no other filter. Every change reloads the cards
  and the summary at once.
* **Summary**: Total Employees, Reports Submitted, Reports Pending, counted from the cards on screen (they always match).
* **Cards**: name, designation, department (Operations Head), team, **Submitted** / **Not Submitted** (an employee who sent nothing is still shown),
  submission time and **View Report**. Approval is never the card's status; *No report due* is shown on a day nobody expected a report (leave, holiday).
* **View Report** opens the report inside the card (no other page): employee, designation, department, team, report date, submission time, Work Completed
  (max 150 words), Work Pending (max 100), Additional Note (max 50) in full, and the assigned tasks only when the report links any (*Submitted without
  assigned tasks.* otherwise). **Close Report** closes it. Each card opens and closes on its own. Reviewing stays optional (*Review (optional)*), and
  the review status is shown inside the report as information only.
* Selecting a Team Lead (Department Head) shows that Team Lead's own report and the reports of their team's members. The Team Lead's member filter
  narrows the cards of their own team (the database already lists only that team).
* The Team Member's card offers View Report, **Edit** (a draft or a report sent back: the form; a submitted report: the existing edit and resubmit of
  Previous Reports, which the database allows or refuses) and **History** (the existing report dialog with its approval history).
* The Operations Head's *Weekly Department View* no longer repeats "Department Head daily reports awaiting your decision"; those optional decisions are in
  *Weekly Approvals*. Weekly reports, PDF downloads, HR forwarding and AI Studio's own reports are unchanged.

Browser test: `supabase/tests/e2e/run-daily-report-hierarchy.sh` (the three dashboards and My Reports, every filter, the summary against the cards, cards
opening independently, a report with and one without tasks, an earlier date, phone width).

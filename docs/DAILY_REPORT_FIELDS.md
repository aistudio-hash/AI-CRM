# Daily reports: three fields, every department

Migration `supabase/migrations/20270308000100_daily_report_three_fields.sql` (safe to run again).

Every daily report on assigned work has the same three fields. All three are optional, and each has a word limit:

| Field | Max words | Stored in |
| --- | ---: | --- |
| Work Completed | 150 | `work_completed` |
| Work Pending | 100 | `pending_work` |
| Additional Note | 50 | `remarks` |

* **Words, not characters.** A word is a whitespace-separated piece that contains a letter or a digit (`countWords` in `shared/validation.ts`,
  `private.word_count` in the database).
* **Live counters.** Each field shows a live counter, for example `0/150 words`. When a field is over its limit, the counter turns red and says by
  how much, and Submit is disabled.
* **Checked three times.** The shared schema (form and API, 422), the database function (`private.report_word_limits`) and, for AI Studio, a trigger
  on every submission and every Team Lead correction.
* **One component.** `src/components/common/ReportWordFields.tsx` is used by every form below and by the Team Lead's edit form.
* **Workflows unchanged.** Submission, Team Lead approval, Department Head review, notifications and AI Studio's Sent to HR all work as before. The
  reviewer sees the same three fields.
* **Older reports.** Reports made before this migration keep their other fields (progress, reason for delay, challenges, tomorrow's plan, links,
  description). These are shown only when they have text. The word limits apply to them only when they are submitted again.

## The forms

| Form | Who | What changed |
| --- | --- | --- |
| **Task Daily Report** (`TaskReports.tsx`) | Sales, Support, International, Reseller and every department with work tasks | **Removed:** Progress (%) and Reason for delay. **Required:** at least one of the three fields; the 10-character minimum is gone. **Kept:** the task and the date. **Progress:** the report stores the task's own progress, so Performance Management figures still work. The "pending work below 100%" and "reason past the deadline" rules are gone, and an older client that still sends progress is accepted. |
| **AI Studio daily report** (`DailyReportForm.tsx`) | AI Studio Team Members and Team Leads | **Kept:** the picked tasks, whose recorded work is still shown read-only. **Removed:** the *Additional information* section (additional work, challenges, tomorrow's plan, general remarks) and the Daily Work Description (`description_required` now defaults to false). **Still required:** some work: a picked task with work recorded that day, or Work Completed. |
| **AI Design Studio daily report** (`AdsReports.tsx`) | AI Design Studio members and leads | **Removed:** challenges and links. **Required:** at least one of the three fields; Work Completed may now be empty. **Kept:** the client and assignment pickers. |
| **AI Studio one-task report** (`ReportForm`, used only to correct older reports made with it) | AI Studio | Shows the same three fields. The word limits are checked by the API. |

## Database

| Table | Change |
| --- | --- |
| `task_daily_reports` | `work_completed` may be empty (null). New `field_word_limits` column: false for older rows, true from now on. |
| `ai_studio_daily_reports` | New `field_word_limits` column. `description_required` defaults to false. |
| `ads_reports` | `work_completed` may be empty. |

Functions changed: `task_report_submit`, `task_report_reviewer_edit`, `ai_studio_daily_report_save`, the AI Studio report trigger and
`ads_report_submit`. Each is a copy of its latest version, with every change marked `(20270308000100)`.

## Deploying

Run the migration, then deploy the app; the order does not matter much:

* The new app only sends what the old functions also accept, apart from an empty Work Completed.
* Old clients keep working against the new functions.

## Tests

* `supabase/tests/daily_report_fields_test.sql`: the limits; the Task Daily Report (empty refused, one field enough, the task's progress kept, no
  reason for delay, the Team Lead's correction within the limits, approval unchanged); AI Studio (no description needed, limits, a correction
  over a limit refused, approval and Sent to HR unchanged); AI Design Studio.
* `supabase/tests/daily_report_fields.test.ts` (unit).
* The API checks in `api_integration.test.ts`.
* The browser tests `ui_task_reports_performance`, `ui_ai_studio_daily_report` and `ui_ai_studio_hr`.

## One Daily Report form, Work Completed required (migration `20270312000100_daily_report_form.sql`)

This section replaces what the sections above say about the fields being optional.

| Field | Rule | Stored in |
| --- | --- | --- |
| Work Completed | **required**, 10 to 150 words | `work_completed` (the work report: `content.workCompleted`) |
| Work Pending | optional, at most 100 words | `pending_work` (`content.pendingWork`) |
| Additional Note | optional, at most 50 words | `remarks` (`content.remarks`) |

* **Every daily report** uses the same component (`ReportWordFields`), in the same order and with the same rules and messages:
  * the Task Daily Report;
  * the AI Studio daily report (and its older one-task form);
  * the AI Design Studio daily report;
  * **the work report of the Reports menu** (`reports/DailyReportForm.tsx`), which keeps its task lists and replaces the 500-character *Remarks / Work
    Summary* with the three fields.
* **The form**
  * A *Daily Report* heading and a one-line purpose.
  * Each field says whether it is required or optional, with its limit.
  * Field sizes:
    * Work Completed is full width and taller.
    * Work Pending and the Additional Note sit side by side on wide screens and stack on phones.
    * Each grows while you type, up to a limit, then scrolls.
  * Counters under each field (`0 / 150 words`):
    * An over-limit field turns red and says by how much; Submit is disabled.
    * Below the minimum, Work Completed says how many words are still needed, once the field was left or Submit was pressed.
  * Actions sit at the bottom right (Cancel, Save draft where drafts exist, Submit Daily Report); on a phone they stack, with Submit on top.
* **Drafts may be short.** The minimum is checked on submission; the maximums on every save of a work report draft.
* **Checked three times:**
  * the shared schema: `dailyReportProblems`, `reportSubmitProblems` in `shared/validation.ts` (422);
  * the database: `private.report_word_limits` (minimum and maximums) and `private.report_word_max` (maximums);
  * for AI Studio, the report trigger.
  * `private.report_word_limits` is already called by every submission and every reviewer correction, so those functions were not copied again.
  * `private.clean_task_report` and `work_report_submit` (the work report) are copies with the change marked `20270312000100`.
* **Older reports** are unchanged. When one is submitted again, or a reviewer corrects its text, it must follow the rules (for example, add Work
  Completed).
* **Reviewers** see the same three labels: the work report's `ReportContentView` shows Work Completed, Work Pending and Additional Note for reports with
  task lists.

### Deploying

Run `20270312000100_daily_report_form.sql`, then deploy the app.
* Before the migration, the new app still works: the old functions accept what it sends. A work report's Work Completed and Work Pending are then not
  stored.
* After the migration, an old app can no longer submit a report without Work Completed: deploy together.

### Tests

* `supabase/tests/daily_report_form_test.sql`:
  * the rules;
  * the Task Daily Report, including the Team Lead's correction;
  * AI Studio: a short draft, submission, and the trigger;
  * AI Design Studio;
  * the work report: a short draft, submission refused below 10 words, the three fields stored.
* `daily_report_fields.test.ts` (unit).
* The API checks in `api_integration.test.ts`.
* The browser tests:
  * `ui_task_reports_performance`, including the work report form, desktop and phone layout, and growing fields;
  * `ui_ai_studio_daily_report`;
  * `ui_ai_studio_hr`.

## Submit fix, Work Pending 150 words (migration `20270319000100_daily_report_submit_fix.sql`)

This section replaces what the sections above say about Work Pending's limit (100 words) and the work report's 500-character remark.

| Field | Rule |
| --- | --- |
| Work Completed | required, 10 to 150 words |
| Work Pending | optional, **at most 150 words** (was 100), every department |
| Additional Note | optional, at most 50 words (the work report's separate 500-character cap is gone; every field stays under 4000 characters) |

### Why Submit stopped working

Submit on the Daily Report of the Reports menu saves the report as a draft, then submits it. A submission that was refused (no Team Lead yet,
a network error, the page closed) or a **Save as draft** therefore left a draft for that date. Whenever the person opened the form again, the form
created a *new* report, and the database refused it ("You already have a report for this date"), so every Submit failed. The message also
sat at the top of the form, out of view of the button.

### What changed

* **Database** (`work_report_save`): a new report for a date where the author's own **draft** exists continues that draft. Two saves at the
  same moment (double click, network retry) are serialised by an advisory lock on the author and the date, so only one report is made. A date
  already submitted, approved or sent back gets a clear message instead.
* **Routing shown = routing used** (`work_reports_context`): a Team Member's form names the Team Lead the report really goes to
  (`private.direct_lead_of`, the same as `work_report_submit`), not every Team Lead of the team. A member of a two-lead team with no lead set
  is told before submitting; the Department Head assigns one.
* **The form** (`reports/DailyReportForm.tsx`):
  * opens the person's own draft for the chosen date;
  * guards against repeated clicks and shows a spinner while submitting;
  * stops a submission without a reviewer before anything is saved;
  * shows errors next to the buttons and keeps what was typed;
  * says *"Daily report submitted successfully and sent to your Team Lead for approval."* only after the database confirmed it.
* `ReportWordFields`: a field the form empties after a successful submission no longer shows "at least 10 words".
* Approvals, the Department Head stage, notifications and live updates are unchanged.

### Deploying

Run `20270319000100_daily_report_submit_fix.sql`, then deploy the app.
* Before the migration, the new app still works. The old limits apply on the server (Work Pending 100 words), and a stale draft is opened in
  the form instead of being continued by the database.

### Tests

* `supabase/tests/daily_report_submit_fix_test.sql`: the limits; a draft continued, not duplicated; a clear message for a submitted or returned
  date; the member cannot approve or edit their own submitted report; the Team Lead returns, the member resubmits, the Team Lead approves; a
  two-lead team; another team's Team Lead refused.
* The unit, API and browser tests now check 150 words for Work Pending.

## With or without assigned tasks, Update Progress on the page, Submit for everyone (migration `20270326000100_daily_report_without_tasks.sql`)

The three fields above are unchanged (Work Completed required, 10 to 150 words; Work Pending up to 150; Additional Note up to 50). A task is never required.

### Why Submit failed

* **No Team Lead could be worked out.** `work_report_submit` refused a Team Member ("You are not assigned to a Team Lead yet") when `private.direct_lead_of` found no single lead: a team with two or more Team Leads and none chosen for the member, or a team with no Team Lead at all. With or without tasks, those employees could never submit.
* **The Task Reports tab** is a report *on a task*: with no task its Submit button was always disabled.
* **AI Studio:** Submit was silently disabled when no reviewer was known, and a task preview that failed to load blocked Submit with "still being prepared".

### Routing now (agreed)

| The member's team | Who approves the daily report |
| --- | --- |
| A direct Team Lead (chosen, or the team's only one) | that Team Lead, then the Department Head (unchanged) |
| Several Team Leads, none chosen | any Team Lead of the team; the first to decide approves and becomes the report's Team Lead; then the Department Head |
| No Team Lead | the Department Head(s) covering the team, at the Team Lead step; their decision is final (recorded as both steps) |
| Nobody at all | refused, with what to do ("ask HR or the Super Admin"); a draft can still be saved |

The form says which (`work_reports_context.memberRoute`), the notification goes to whoever may decide, the Department Head finds these reports in *Pending Approvals*. Nobody else can see or decide them. AI Studio keeps its own rule (no Team Lead: the Department Head; the Team Lead's approval sends the report to HR).

### The Assigned tasks section (`src/components/reports/AssignedTasksPanel.tsx`)

Every Daily Report (all departments, and AI Studio) shows the person's assigned tasks above the three fields:

* **No task:** "No assigned tasks available. You can still submit your daily report." The form is used as usual.
* **Each task:** name, project (AI Studio) or customer, assigned by, assigned on, deadline, status, progress and **Update Progress**.
* **Update Progress** opens a form inside the card: progress 0–100 %, status (In Progress, On Hold, Completed; *Assigned* is a task's starting status, it is shown but not chosen), work completed, work pending, remarks (the reason when On Hold). **Save Progress** writes to the task's own record:
  * work tasks: `POST /work-reports/my-tasks/:id/progress` → `submit_work_update` (the assignee only; On Hold is the task's `BLOCKED`; kept in the task history);
  * AI Studio tasks: `POST /ai-studio/tasks/:id/update` (`ai_studio_task_update`), the three answers in the update's note.
  The page does not change or reload; what was typed in the report stays; the card shows the new figures at once and every dashboard reads the same task record. Updating a task and submitting the report are independent: a report can be submitted without updating any task.
* Rules (one schema, `dailyTaskProgressSchema`, the same as both database functions): Completed is 100 %, otherwise 0–99 %; On Hold needs a reason; otherwise what was done (10 characters).
* Work reports: ticked tasks are listed in the report; the ones the task records show as completed count as completed (the separate "Completed tasks" tick list is gone).

### Submit

* A spinner while it runs; one submission however often the button is pressed (and nothing after the database confirmed it).
* The server's own message next to the button when it fails; nothing typed is lost; success is shown only after the database confirmed the submission.
* The Task Reports tab without tasks says so and opens the Daily Report form.

### Performance Management and weekly reports

Team Member daily reports (with or without tasks) now count in Performance Management next to the task reports: submitted / approved (once the Team Lead approved) / returned / pending, and reporting consistency (a day with a daily report is a reporting day). For a Team Lead, the daily reports they reviewed count as reviews. Weekly reports were already built from the daily reports, with or without tasks. A report without tasks shows its Work Completed in the lists instead of "0 of 0 assigned tasks completed".

### Deploying

Run `supabase/migrations/20270326000100_daily_report_without_tasks.sql` (after `20270325000100`), then deploy the app. Before the migration the new app still works: the task cards show without "assigned by"; Update Progress for work tasks needs the new API route only; the old routing applies.

### Tests

* `supabase/tests/daily_report_without_tasks_test.sql` (49 checks): no task, one, several, without updating; Update Progress (assignee only); revision and resubmission; two Team Leads; no Team Lead; double submission; another person's report or task; Performance Management; AI Studio to HR.
* `supabase/tests/daily_report_progress.test.ts` (unit), the "daily report API" checks of `api_integration.test.ts`, and the browser tests `ui_task_reports_performance` (no task, task cards, Update Progress, a failed submission, several clicks, phone) and `ui_ai_studio_daily_report` (task cards, Update Progress).

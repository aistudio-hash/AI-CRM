# AI Studio: one daily report built from the tasks

Migration `20270219000100_ai_studio_consolidated_reports.sql`. Screens: `src/components/ai-studio/DailyReportForm.tsx`, `ReportWork.tsx`,
`TaskReportsPanel.tsx`, `AiStudioReports.tsx`.

An employee writes **one report per day**. They pick the tasks they worked on, from any of their projects. The report then shows what is
already recorded on those tasks for that date: completion details, work updates, progress and links. The employee only types what is not in
the tasks.

## What was there before (audit)

| Area | Before | Now |
|---|---|---|
| Task history `ai_studio_task_updates` | One row per assignment, progress update or edit. Never changed in practice, but nothing enforced it. | Write-once: a trigger refuses any `UPDATE`. A submitted report points at these rows. |
| Completion details | `tasks.completion_note`, and the same text as the note of the COMPLETED history entry. | Read from the history entry (once). Never copied. |
| "Attachments" | Up to 5 **web links** on the task (`tasks.attachments`). Each update replaced the list. No files are uploaded anywhere in AI Studio. | The task's list is recorded on a history entry **when it changes** (`task_updates.links`). A report shows the links of its day. |
| Daily report | One per person, date, **project and task**. "Work completed" was typed and required. | One per person and day, any number of tasks (max 30). The typed text is optional when the tasks carry the work. |
| Department Head | List by project, task, status, date and person. | Adds counts (projects, tasks, completed, cross-team), a blockers flag, and filters for blockers and cross-team. The report opens project by project. |

There are no stored files in AI Studio, so there is no file object to duplicate, sign or retain. The link rules below apply instead. If file
uploads are added later, they belong on the task update (one stored object), and a report keeps referencing the update.

## Data (references only)

```
ai_studio_daily_reports        report_date, status, review, revision; the person's ADDITIONAL text only:
                               work_completed, pending_work, blockers, tomorrow_plan, remarks
                               (project_id and task_id are null for these reports)
  └ ai_studio_report_tasks          (report_id, task_id, position)      the tasks picked
      └ ai_studio_report_task_updates  (report_id, task_id, update_id)  the history entries, fixed on submit
            └ ai_studio_task_updates   note, status, progress, links, created_at   (write-once: single source of truth)
```

* **Foreign keys.** `(report_id, task_id)` must be one of the report's tasks. `(update_id, task_id)` must be an entry of **that** task (a
  composite key on the history), so the database itself refuses a reference to another task's entry.
* **Uniqueness.** One consolidated report per person and day. A task appears once per report, and a history entry once per report.
* **Kind.** A report cannot change between one-task and consolidated (trigger).
* **What a report adds:**
  * 1 report row, holding only the typed text;
  * 1 small row per task;
  * 1 small row per referenced entry (3 uuids).
  It adds no history entry, changes no task, and copies no text or link. A link list is stored only when it changes on the task.

## How a report is built (`private.ai_studio_report_work`, one query for all tasks)

**For a draft or a returned report:** the author's own progress entries on each picked task whose date in India time (`Asia/Kolkata`) is the
report date, up to now, in order (`seq`).

**For a submitted report:** exactly the entries in `ai_studio_report_task_updates`.

**For each task it returns:**
* the day's entries;
* the state the day ended with (status, progress);
* progress before the day;
* the completion time, if completed that day;
* the links in effect at the day's last entry;
* "cross-team" (given by a Team Lead who is not the person's own);
* the task's current state (so a reviewer can see "Now 100% (after this report)").

A task with no entry that day returns `noUpdate`. The form then says *"No work update has been recorded for this task on the selected
reporting date."* and offers **Open task**. Nothing older is shown as new work.

**Tasks offered for a date** (`ai_studio_daily_report_options`): my tasks that were given by that date and not completed before it. This covers
open tasks, tasks worked on that day, and tasks completed that day. A task completed at 12:13 can still be picked at 18:30.

## Submitting (`ai_studio_daily_report_save`)

**1. Checks the database makes**
* the role: an AI Studio Team Member or Team Lead;
* the date: not in the future, at most 60 days back;
* every task: mine, and open on that date;
* at most 30 tasks;
* text: at most 4000 characters per part;
* to submit: a recorded entry that day, **or** "additional work" text.

**2. What the form sends**
* The form sends `expectedUpdateIds`, the entries the person saw.
* If the tasks changed since then, nothing is submitted (`409`). The form refreshes the preview, keeps what was typed, and the person
  confirms again.

**3. One transaction**
* save the report and its tasks;
* fix the entries;
* route it as before: Team Member → their Team Lead → Department Head, or straight to the Department Head when there is no Team Lead or it
  is a Team Lead's own report;
* record the history event and the audit entry (with the task and update ids);
* notify.

**4. Repeated clicks**
* A second "new report" for the day is refused (`409`, and a unique index).
* Submitting a submitted report is refused, so a double click sends one report and one notification.

**5. Returned reports**
* Edit and resubmit as before (`revision + 1`). The entries are fixed again at resubmission.
* The approval history keeps every round, and the audit log keeps the ids of each submission.

**6. The confirmation**
The in-app dialog shows, for example: "Submit Daily Report? 3 projects · 5 tasks · 4 recorded work updates · 3 submitted links". Its buttons
are **Review report** and **Confirm submission**. No browser `confirm()` is used.

## Historical accuracy

A submitted report references history entries. History entries cannot be changed, so the report keeps showing the progress, notes and links
of its day even after the task moves on. For example, a report submitted at 60% still shows 60% after the task reaches 100%; the reviewer
also sees "Now 100% (after this report)".

The task's **title, description and deadline** are read live. A later rename shows the new title in old reports. These are task metadata,
not work done that day.

## Who sees what (unchanged rules, enforced by the database)

| Person | Sees |
|---|---|
| The author | their own reports, drafts included; only their own tasks can be picked or previewed |
| Their Team Lead | their Team Members' submitted reports, in full, and reviews them; may correct the typed text (`ai_studio_report_lead_edit`). For a consolidated report "work completed" may stay empty. |
| A Team Lead who gave a cross-team task | **only that task's part** of a report, in the task window ("Reported in daily reports", `ai_studio_task_reports`). The full report is `NOT_FOUND` for them. |
| Department Head / Super Admin | every submitted report |
| Anyone else | nothing (`NOT_FOUND` / `FORBIDDEN`) |

* A reviewer reads the task work **through the report**: the report function is security definer and checks the report's own rules. A report
  reference does not open any other data of the task or project.
* Links are http(s) only: the database checks them when they are saved, and the screen checks again before a link becomes clickable. They
  open in a new tab with `rel="noopener noreferrer nofollow"`. Nothing is fetched from them.

## Every kind of work, labelled (AI Studio developer management, Phase 7a; migration 20270415001900)

Since the development stages, code review, tests, QA and blockers (Phases 2 to 6), much of a developer's work is recorded as history entries
other than progress updates. A daily report now shows them as it shows the progress updates (plan §19; the approval chain is unchanged, D1):

* **Which entries:** the person's own entries of the day on the tasks they pick, of the kinds progress, stage moved, review (a code review
  submission or decision, a completion request), test result, QA decision, blocker (raised or resolved), handover, reopened and contribution
  (`private.ai_studio_report_entry_kinds`). Changes to the task (assigned, edited, reassigned, cancelled) and other people's entries are not
  the person's work and are not shown.
* **Labelled:** each entry says what it is ("Stage moved · Planning → In development", "Review · In development → Code review", "Test result"),
  so a review step is never read as finished code. A progress update reads as before ("In progress · 60%").
* **Counted:** the summary adds the work updates by kind ("Work updates: 2 progress updates · 1 stage move · 1 test result"); the total
  "Work updates" counts them all.
* **Submitted:** the report references exactly the entries shown, and the "your tasks were updated" check compares the same list. A report
  submitted before the migration keeps the progress entries it referenced.

Changed functions (each a copy of its latest definition with only the marked lines changed): `private.ai_studio_report_work`,
`private.ai_studio_work_summary` (`byKind` added), `public.ai_studio_daily_report_options`, `public.ai_studio_daily_report_save`. Before the
migration the API answers as before and the screen shows every entry as a progress update. Tests: `supabase/tests/ai_studio_report_activity_test.sql`,
`ai_studio_report_activity.test.ts`, `ui_ai_studio_report_activity.test.mjs`, the "AI Studio Phase 7a" block of `api_integration.test.ts`.
The work on other people's tasks followed in Phase 7b, ticket work in Phase 7c and summaries for a period in Phase 7d (below).

## Work on other people's tasks (AI Studio developer management, Phase 7b; migration 20270415002000)

People record work on tasks that are not theirs: a contributor's note, a code review decision, a test result, a QA decision, a completion
approval. The daily report now includes it, so a reviewer's or a Team Lead's day of reviews can be reported (plan §19; D1 unchanged):

* **Which tasks are offered:** as before, the person's own tasks open on the date; and also **each task of someone else on which the person
  recorded work that day** (an entry of a kind listed in Phase 7a, written by the person) **and may still open** (`private.ai_studio_on_task`:
  the people who see the task, and the people on it). A task of someone else on which the person only changed something (edited it) is not
  offered, nor one the person can no longer open. Nothing is offered that was not recorded.
* **Marked:** in the form and in the report such a task says "Helping · <name>'s task" (whose task it is now).
* **Only the person's own entries:** as in Phase 7a, the report shows the entries the person wrote, never the assignee's.
* **Never the person's completion:** approving someone else's completion moves their task to Done; it does not count as the person's
  completed task. A helped task is left out of completed, in progress, on hold and "without update" in the summary and the report list's
  counts; the summary says "Helped on N tasks of other people".
* **Kept as submitted:** a submitted report stores, per task, whether it was the person's own or one they helped on
  (`ai_studio_report_tasks.role`), so a later reassignment does not change what the report said. Every report from before the migration
  has only own tasks (`OWN`, the column's default).
* **Who reads:** unchanged. The task's own list of reports (`ai_studio_task_reports`) now also lists a helper's submitted report that
  includes the task, with the helper's entries; whoever may open the task already reads those entries in its history.

Changed functions (each a copy of its latest definition with only the marked lines changed): `private.ai_studio_checked_tasks`,
`private.ai_studio_report_work` (`helping`, `assigneeName`), `private.ai_studio_work_summary` (`helping`), `private.ai_studio_report_row`,
`public.ai_studio_daily_report_options` (`helping`, `assigneeName`), `public.ai_studio_daily_report_save`. Added:
`private.ai_studio_helped_tasks`, `ai_studio_report_tasks.role`, the index `ai_studio_task_updates_author_at_idx` (a person's entries of a day
of every kind; the older index covers progress entries only). Before the migration the API answers as before and nothing is marked.
Tests: `supabase/tests/ai_studio_report_helping_test.sql`, `ai_studio_report_helping.test.ts`, `ui_ai_studio_report_helping.test.mjs`, the
"AI Studio Phase 7b" block of `api_integration.test.ts`.

## Ticket work (AI Studio developer management, Phase 7c; migration 20270415002100)

A developer records the work on a ticket of the Developers team as a progress update (the Bugs section, "Add update"). That work now reaches
their daily report (plan §19; D1 unchanged; D8: the Managing Director reads counts only):

* **Which updates:** the person's own ticket progress updates of the report day (Indian time). They join the report by themselves: there is
  nothing to pick, and the form shows them under "Ticket work", even when no task is picked. Other people's updates, comments and the
  updates of another day are not included.
* **Who reads what** (decided by the database for each reader):
  * a reader on the Developers team (`private.is_developer`, the Bugs section's own rule) reads each update's ticket reference, the
    status it moved to and the person's note;
  * every other reader (a Team Lead who is not a developer, the Managing Director, HR) reads only "N ticket updates on M tickets" and
    "The ticket details are for the Developers team only".
  * Nothing else of a ticket is ever sent with a report: not its title, its reporter, its description or other people's comments.
* **Submitted:** the report references exactly the updates shown (`ai_studio_report_ticket_events`). Each update has a stable identifier
  (`dev_bug_events.uid`) that the preview lists with the task entries, so the "your tasks were updated" check also covers an update
  recorded after the preview. A report with ticket work and no task may be submitted. A report submitted before the migration shows no
  ticket work (nothing is added afterwards).

Changed functions (each a copy of its latest definition with only the marked lines changed): `public.ai_studio_daily_report_preview`
(`tickets`; the ticket updates' identifiers in `updateIds`), `public.ai_studio_daily_report_options` (`ticketUpdatesOnDate`),
`public.ai_studio_daily_report_save`, `private.ai_studio_report_detail` (`tickets`). Added: `dev_bug_events.uid` (filled for every row),
the indexes `dev_bug_events_uid_uidx` and `dev_bug_events_actor_progress_idx`, the table `ai_studio_report_ticket_events` (no grants),
`private.ai_studio_report_ticket_events`, `private.ai_studio_report_tickets_view`. Before the migration the API answers as before and the
form shows no ticket work. Tests: `supabase/tests/ai_studio_report_tickets_test.sql`, `ai_studio_report_tickets.test.ts`,
`ui_ai_studio_report_tickets.test.mjs`, the "AI Studio Phase 7c" block of `api_integration.test.ts`.

## Work summaries for a period (AI Studio developer management, Phase 7d; migration 20270415002200)

A read-only summary of the work recorded in a period (plan §19; D1: the daily and weekly reports and their approval are unchanged; D8:
tickets as counts only). It is counted from what is already recorded, in one query; nothing is stored and nothing is scored.

* **Where:** the *Work Summary* tab of the Daily Report page (Team Member, Team Lead), and the *Work Summaries* tab of the department's
  Daily Reports page (Department Head, Managing Director). The period defaults to the last seven days; it may cover up to 93 days and
  may not end in the future (checked on the screen, in the API and in the database).
* **What, per person:** the work entries of the kinds a daily report shows (Phase 7a), by kind; the tasks worked on and, among them, other
  people's tasks helped on (Phase 7b); the tasks completed (their own); the daily reports submitted, approved, waiting, returned and rejected;
  the ticket progress updates and the tickets they were on (counts only, never a reference).
* **Scopes and who may read** (decided by the database; anything else is "not found"):

  | Scope | Who |
  |---|---|
  | a person | the person; their Team Lead; the Department Head and the Managing Director (AI Studio's people) |
  | a team (a Team Lead and the members they lead) | that Team Lead; the Department Head and the Managing Director, any team |
  | a project | a Team Lead on the project or its lead; the Department Head and the Managing Director |

  A Team Member reads only their own summary (a team or a project: "forbidden").
* **A project's summary** counts only the work on the project's tasks, for its members and anyone who recorded work on its tasks in the
  period; it has no reports and no tickets (those belong to a person, not a project). A Team Lead on a project therefore reads those counts
  for everyone who worked on it, including people outside their team (owner's call to confirm).

Added: `public.ai_studio_work_summary_period(p_scope, p_id, p_from, p_to)`. Before the migration the API answers `null` and the tab says
summaries are not switched on yet. Tests: `supabase/tests/ai_studio_work_summaries_test.sql`, `ai_studio_work_summaries.test.ts`,
`ui_ai_studio_work_summaries.test.mjs`, the "AI Studio Phase 7d" block of `api_integration.test.ts`.

## API (`/api/v1/ai-studio/...`)

| Method and path | Body / query | Function |
|---|---|---|
| `GET daily-reports/options` | `?date=YYYY-MM-DD` | `ai_studio_daily_report_options` |
| `POST daily-reports/preview` | `{ reportDate, taskIds }` | `ai_studio_daily_report_preview` |
| `POST daily-reports` | `{ reportDate, taskIds, workCompleted?, pendingWork?, blockers?, tomorrowPlan?, remarks?, submit, expectedUpdateIds? }` (strict: no task text, links or files) | `ai_studio_daily_report_save` |
| `PATCH daily-reports/:id` | same | `ai_studio_daily_report_save` |
| `GET tasks/:id/reports` | | `ai_studio_task_reports` |
| `GET work-summaries` | `?scope=PERSON\|TEAM\|PROJECT&id=&from=YYYY-MM-DD&to=YYYY-MM-DD` (Phase 7d) | `ai_studio_work_summary_period` |
| `GET reports` | adds `blockers=true\|false` and `crossTeam=true\|false` | `ai_studio_reports_page` |

The older `ai_studio_reports_list` and `/reports` (one-task) endpoints still work.

## Performance

* One query builds the work of all the tasks in a report, with no per-task requests.
* Lookups use these indexes:
  * history by task and time (existing);
  * history by author and time for progress entries (new);
  * report tasks by task;
  * report entries by entry.
* The preview is debounced (250 ms), and an older answer never replaces a newer one.
* Nothing is downloaded: links are only shown.

## Tests

* `supabase/tests/ai_studio_daily_reports_test.sql` (50 checks) covers:
  * which tasks are offered for a date;
  * completion details exactly as written;
  * multiple projects in one report;
  * updates of a date only (later work excluded);
  * several updates in one day, in order;
  * a task with no update that day;
  * draft and submit;
  * the "tasks changed" refusal;
  * duplicate submission;
  * references only (no history entry added, no task changed, no text copied);
  * the composite key refusing another task's entry;
  * historical stability after the task reaches 100%;
  * link snapshots;
  * the reviewer, the other Team Lead (task part only), another member;
  * Department Head filters (blockers, cross-team, project through tasks);
  * the two-step approval;
  * no specific task;
  * returned and resubmitted.
* The API integration tests (in `api_integration.test.ts`) cover:
  * the endpoints;
  * the strict body, which refuses task text;
  * the 409 cases;
  * access.
* `supabase/tests/ui_ai_studio_daily_report.test.mjs` (78 browser checks, at 1280, 390 and 320 px) covers:
  * grouping and search;
  * read-only fetched work;
  * exact completion details;
  * safe links;
  * "Open task";
  * only new remarks typed;
  * the in-app confirmation and "Review report";
  * the refresh on a 409;
  * the request carrying ids only;
  * the Department Head's view;
  * no sideways scrolling;
  * no browser dialogs.

## Deploying and rolling back

**Deploying**
1. Run `20270219000100_ai_studio_consolidated_reports.sql` in the Supabase SQL editor. It is additive and safe to run twice.
2. Deploy the app. The Submit Daily Report tab uses the new form. Older reports open in the old form.

**Rolling back the app**
* Redeploy the previous build.
* The old one-task form still works on the new database.
* Consolidated reports already made remain in the database, but the old screens cannot open them.

**Rolling back the database** (only if no consolidated report needs to be kept):

```sql
drop function if exists public.ai_studio_task_reports(uuid), public.ai_studio_daily_report_save(uuid, date, uuid[], text, text, text, text, text, boolean, uuid[]),
  public.ai_studio_daily_report_preview(date, uuid[]), public.ai_studio_daily_report_options(date),
  public.ai_studio_reports_page(text, uuid, text, uuid, uuid, date, date, integer, integer, boolean, boolean);
delete from public.ai_studio_daily_reports where project_id is null;
drop table if exists public.ai_studio_report_task_updates, public.ai_studio_report_tasks;
drop trigger if exists ai_studio_task_updates_immutable on public.ai_studio_task_updates;
drop trigger if exists ai_studio_task_updates_links on public.ai_studio_task_updates;
drop trigger if exists ai_studio_daily_reports_kind on public.ai_studio_daily_reports;
```

Then re-run the earlier versions of the redefined functions:
* `ai_studio_reports_list`, `ai_studio_report_row` and `ai_studio_report_detail`, from `20270105000100` and `20270214000100`;
* `ai_studio_report_lead_edit`, from `20270214000100`.

The `links` and `tomorrow_plan` columns can stay; they are unused by the old code.

## Known limits

* **Performance Management** counts consolidated reports since `20270221000100` (`performance_member_work` reads
  `ai_studio_report_tasks`). This line said otherwise until the 2026-12 audit (AS-10).
* **Older history entries** have no link list. Only each task's latest entry was filled with the task's current links, which were true at
  that entry. Earlier link lists were never recorded, so they cannot be shown.
* **Working hours** are not recorded anywhere in AI Studio, so the report shows none. Progress or task counts are not hours.
* **Task metadata** (title, description, deadline) is read live, not as it was on the day.

## Straight to HR (20270506000100)

Migration `20270506000100_ai_studio_reports_direct_to_hr.sql` (AI Studio only; safe to run twice; nothing deleted). Amuwa Design Studio and every other department are unchanged.

* **Both HRs.** Payal Chinchghare and Simran Kumari are named in `ai_studio_hr_viewers` (each only when exactly one active HR member has that name; otherwise
  the migration prints a notice and the Super Admin names them on the page). Both have the same, independent access to *HR > Daily Reports – AI Studio*;
  nobody else in HR does. One report row serves both: nothing is copied per HR person.
* **No Department Head approval for a Team Lead's report.** On submission it is final (`APPROVED`, approved at submission) and reaches HR at once. Team Lead
  reports that were waiting for the Department Head when the migration ran become final the same way.
* **A Team Member's report reaches HR on submission**, not after the Team Lead's approval (`private.tg_ai_studio_report_flow`). The Team Lead still sees it and
  may still review it; the Department Head and the Super Admin still see every report. Returned and rejected reports keep their status.
* **HR's list** (`ai_studio_hr_performance`) holds every submitted AI Studio report of the period, older ones included, with its status.
* **The screen**: a new default view *All Reports* with Department (AI Studio), Team Lead / Team Member, Employee name and the date range; each row has
  **View Report** (Work Completed, Work Pending, Additional Notes and the tasks) and **PDF** (built in the browser from the report HR already received).

## The simple report (20270620000100)

The form is one page: tick the tasks (each with its own deadline), Work Completed, Work Pending, the progress of each ticked task, Submit Report.
No preview, confirmation, draft button or additional note; nothing about stages, reviews, tests, deployments, releases or sign-off is asked. Those
records stay where they were, on the tasks. The rules of the text (10 to 150 and 100 words), one report per day, and the work recorded on the tasks
and tickets joining the report are unchanged.

* **Submitting** is `ai_studio_daily_report_submit`: the progress of the selected tasks and `ai_studio_daily_report_save` in one transaction, so a
  refused report changes no task. Only the caller's own, open, selected tasks move; an unchanged percentage writes no history.
* **100%**: a task without a type is completed (Work Completed is its completion note). A development task (one with a type) shows 100% and stays in
  progress: its Team Lead is told, and the sign-off on the task is neither asked of the employee nor skipped.
* **History**: the trigger `ai_studio_report_snapshot` stores each task's deadline, progress and status on `ai_studio_report_tasks` when a report is
  submitted. Later changes of the task, or a correction of the report's text, do not change them. Reports from before the migration got the deadline
  the task had when it was run; their progress still comes from the day's history.
* **Status against the deadline** (`deadlineStatus`): Completed, Overdue, Due today, On track, No deadline. In a report it is the day of the submission.
* Before the migration the options carry no `progressInForm`: the form shows no deadline and no progress and saves as before.

## The report form and HR's forwarding (no migration)

* The form asks: Assigned task (optional), Work Completed, Work Pending, Progress Update, Additional Note. **Progress Update is stored in
  `work_description`** (up to 2,000 characters). No progress percentage is asked; task progress stays in the task screens.
* AI Studio report views and PDFs show no percentages.
* HR > Daily Reports – AI Studio holds the review list (View Report, Add Review, View Review, PDF). The separate "Daily Report Reviews" menu entry
  is gone; old links to it open the same page.
* **Send to Super Admin** (`SendToSuperAdmin.tsx`) turns the filtered reports into one PDF, grouped by team and employee, and sends it through
  `hr_md_reports` (see `HR_REPORTS_TO_SUPER_ADMIN.md`). Only the named sender can use it. A fingerprint in the note (`Ref AIS-…`) stops the same
  reports being sent twice; this is checked by the screen, not by the database.

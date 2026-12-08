# Team Tasks: the CEO's task list, the task details and what the person who delegated a task can do

Migration `supabase/migrations/20270416000100_team_task_management.sql` (safe to run twice; nothing is deleted or changed, no existing function is replaced).
It **extends** the Task module (`work_tasks`, `work_task_updates`, `work_task_details`; [WORK_TASKS.md](WORK_TASKS.md), [TASK_MANAGEMENT_V2.md](TASK_MANAGEMENT_V2.md)).
The code works before the migration is run: the management panel then stays out and everything else shows.

## What people see

| Where | What |
| --- | --- |
| CEO: *Team tasks -> Assign -> Tasks you assigned* | The cards are the same, now **clickable** ("View details", a click anywhere on a card, or Enter on it). New: **search** (employee name, also the people below them, or task title), **filters** (status incl. Overdue, department, priority, deadline: due today / in 7 days / overdue / none), **sort** (latest update, progress high / low, overdue first, newest), an *Overdue* badge, *Last activity* (the newest update anywhere in the chain) and a *View details* link on each person below. The list reloads by itself when an employee updates (Realtime on `work_tasks` and `work_task_updates`, one reload for a burst, an older answer never replaces a newer one). |
| Task details (the existing workspace, opened from this list and from every other task card) | **Overview** now also shows level (CEO / Department Head / Team Lead / Team Member), *Work started* (the first update) and *Completed*. **Progress** shows the deadline state (*On track*, *Due today*, *Delayed · n days past the due date*, *Completed on time*, *Completed n days late*) and the remaining work the employee reported. **Work updates** (oldest first, flip to newest first, never edited) show for each update **status and progress before -> after**; web links in an update open in a new tab. **Completion details** (once Completed): when, by whom, final progress, work completed, final remarks, issues, deliverable links and the approval status of the task's daily reports. **Who has this task**: the delegation chain; open anyone to see their own updates. **Activity timeline** now also lists comments, feedback, change requests, a reopening and a new due date. The panel follows live changes (one reload per burst). |
| The person who gave the task, or someone above them (*Manage this task*) | **Comment, feedback or request changes** (the employee is told; the changes request is urgent and not possible on a completed task), **Reopen task** (a Completed or Not completed task goes back to In progress; a reason; progress stays as it was, at most 99%, or a value 0 to 99), **Change due date** (today or later, on an unfinished task, with an optional reason), **View complete work history**. |

## Who may direct a task (`private.work_task_can_direct`)

An active Department Head or Team Lead (the CEO is a Department Head with the Operations Head flag) who **is not the task's assignee** and who gave the task or one of its ancestors,
or is the assignee of one of its ancestors (a Team Lead who passed it on). So the CEO directs the whole chain they started; a Department Head the part they gave out; a Team Lead their members' tasks.
**Not**: the employee, a Team Lead of another team, a head of another department or function, the Super Admin (read only). Reading is wider and unchanged (`private.can_view_work_task`);
the activity, like the update requests, is read only by the assignee, whoever may direct the task and the Super Admin (`private.work_update_can_see`).
Every action checks this inside its own database function; the screen only hides the buttons.

## Database

* `work_task_activity` (append-only: a signed-in user cannot edit or delete a row; RLS on, **no** direct grants; only the functions and the service role touch it): `COMMENT`, `FEEDBACK`, `CHANGES_REQUESTED`, `REOPENED`, `DUE_DATE_CHANGED`, with who, when, the text and before / after.
* `work_task_management(task)` -> what the caller may do, the activity, the task's daily-report approvals (`task_daily_reports`, only those `private.tdr_can_view` lets the caller read).
* `work_task_add_note(task, kind, body)` (3 to 2000 characters; the same message twice within 2 minutes is one entry), `work_task_reopen(task, reason, progress)`, `work_task_set_due_date(task, date, reason)`.
  Each audits (`TASK_FEEDBACK`, `TASK_REOPENED`, `TASK_DUE_DATE_CHANGED`, ...) and tells the assignee: a comment, feedback or change request sends its own notice (`TASK_COMMENT`, `TASK_FEEDBACK`, `TASK_CHANGES_REQUESTED`, the last one urgent); a reopen and a new due date send nothing extra, because the existing trigger on `work_tasks` (`private.tg_work_tasks_notify_changes`) already sends `TASK_REOPENED` and `TASK_DEADLINE_CHANGED`. The reason is in the activity the employee can read.
  A comment also touches `work_tasks.updated_at` so an open list reloads.
* The employee's update history (`work_task_updates`) is never touched: reopening changes the task row and adds an activity entry; the employee's next update continues the history.

## API (route -> controller -> service (Zod) -> repository -> database function)

`GET /work-tasks/:id/management`, `POST /work-tasks/:id/notes` `{ kind, body }`, `POST /work-tasks/:id/reopen` `{ reason, progress? }`, `POST /work-tasks/:id/due-date` `{ dueDate, reason? }`.
Schemas `taskNoteSchema`, `taskReopenSchema`, `taskDueDateSchema` (shared with the forms). Nothing names a user or a role.

## Not built (the data model does not have it)

* **Under Review** status. The task statuses are Pending, In progress, Blocked, Completed, Not completed; Overdue is calculated. A *per-task approval* does not exist either; the existing approval is of the daily reports on the task, and that status is shown.
* **Attachments** on an update (there is no task attachment storage). A link written in an update is shown as a link, and the completion lists the links.
* The CEO list is filtered and sorted in the browser over the (at most 200) tasks `operations_tasks` returns; it has no paging.
* Moving a **parent** task back when a member's task is reopened: parents are not rolled up in this data model, so nothing else changes.

## Tests

`supabase/tests/task_management_actions_test.sql` (who may and may not, validation, the history untouched, notifications, audit, append-only, approvals, the migration run twice), `team_task_view.test.ts` (history before / after, delayed / overdue, links, search, filters, sorts, the forms' schemas),
`ui_team_tasks.test.mjs` (browser: click opens details, the figures, history, completion, actions and refusals, live refresh without duplicates, 390 px), and a block in `api_integration.test.ts`.

## Scrolling and the page lock

The details panel is the only scroll area while it is open: it is sized with `100dvh` / `92dvh` and a flex column in which the header is fixed and the body (`workspace-body`) has `min-h-0 flex-1 overflow-y-auto`, so the first detail and the last
activity are both reachable with the mouse wheel and by touch, never sideways (long links wrap). The page behind is locked with the shared counted lock (`src/lib/scrollLock.ts`), together with the app's pop-up watcher, and is
unlocked again however the panel closes (Escape, the close button, a click outside, being replaced). Never write `body.style.overflow` in a component (ENGINEERING_LEARNINGS L-34). Test: `supabase/tests/ui_team_tasks_scroll.test.mjs`.


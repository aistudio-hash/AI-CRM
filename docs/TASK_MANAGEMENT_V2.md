# Task management v2: assignment, tracking and work updates

Migration `supabase/migrations/20270117000100_task_work_updates_v2.sql`. It improves the **existing** Task module (`work_tasks`, `work_task_updates`, the
hierarchy and the work update requests of `20270116000100`). Nothing was replaced: the Department Head → Team Lead → Team Member hierarchy, who may
assign to whom, who sees which task, the roles and the statuses are unchanged. Every existing function still works; the migration only adds.

## What changed for people

| Who | What is new |
| --- | --- |
| Team Lead, Department Head | **Assign task** opens a panel: task information (title, description, priority Low / Medium / High / **Urgent**, due date, optional customer) and assignment (a searchable list with initials, name, designation, team; several people for a Team Lead). Validation, a loading state, success and the database's refusal are all shown. |
| Everyone | **Task tracker**: summary cards (Total, Assigned, In Progress, Blocked, Completed, Overdue, Awaiting Update), filters (All Tasks, My Tasks, Assigned by Me, In Progress, Blocked, Completed, Overdue, Awaiting Update), search by task title or employee name, sorted overdue first, then Urgent / High, then the closest due date. 15 tasks are shown at a time ("Show more"). |
| Everyone | **Task details** (side panel): Overview, Work Progress, Update Requests, Activity Timeline. |
| Employee (assignee) | **Submit work update**: status (In progress / Blocked / Completed / Not completed), progress %, work completed, remaining work, blockers, next steps, new expected completion date. |
| Department Head, Team Lead | **Request update** from the task details (existing feature); the employee answers that specific request from the same form. |

## Statuses

The lifecycle is mapped onto the existing statuses, nothing was added to them:

| Lifecycle | Stored as |
| --- | --- |
| Assigned | `ASSIGNED` |
| In Progress | `IN_PROGRESS` |
| Blocked | `BLOCKED` |
| Completed | `COMPLETED` |
| Overdue | **Calculated**: due date before today and not `COMPLETED`. It is never stored and an employee cannot set it. |
| Awaiting Employee Update | **Calculated**: an open update request on the task. |
| Accepted | Not supported by the data model (there is no accept step); not added. |

## Work updates

`public.submit_work_update(p_task, p_status, p_progress, p_completed, p_remaining, p_blockers, p_next, p_expected, p_request)`

- Only the **task's assignee** may call it (read from the signed-in session; no role or user id is accepted). Anyone else gets `42501` (HTTP 403).
- Each call **adds a row** to `work_task_updates` (the history) and the task shows the latest. Nothing is overwritten.
- A real update is required: what was done (at least 10 characters), or, for Blocked / Not completed, what is in the way (at least 10 characters).
  The same update twice in a row is refused.
- Progress is the employee's report: **Completed is exactly 100%** and anything else is below 100%. A status change alone never sets the progress.
- A completed task takes no more updates, and a completed task is never overdue.
- With `p_request` it answers that update request (the request must be addressed to the caller, for that task, and still open). The requester and anyone
  who sent a reminder are notified.
- The history is protected by a trigger: a signed-in user cannot edit or delete an update row, directly or through a function.
- The old `submit_task_update` keeps working for any older screen.

`public.work_task_details(p_task)` returns the overview, the update history, the update requests, the timeline and what the caller may do (`canUpdate`,
`canRequest`, `canManage`). It answers only for people who may **already** read the task (`private.can_view_work_task`); others get a not-found / forbidden
error. The timeline lists: created, assigned, progress updates, update requested, reminder, employee responded.

## Notifications (the existing system, `private.notify_once` so an identical unread one is not repeated)

| Type | To | When |
| --- | --- | --- |
| `TASK_ASSIGNED` (existing) | the assignee | a task is assigned |
| `WORK_UPDATE_REQUESTED`, `WORK_UPDATE_FOLLOW_UP` (existing) | the employee | an update is requested / a reminder |
| `WORK_UPDATE_SUBMITTED` | who gave the task, who asked, whoever sent a reminder | an update (In progress) is submitted |
| `TASK_BLOCKED` (urgent) | the same, and whoever gave the task above them | the status is Blocked |
| `TASK_COMPLETED` | the same | the final update is submitted |
| `TASK_NOT_COMPLETED` (urgent) | the same | the employee reports it could not be completed |

All of them carry `entity_type = 'work_task'` and the task id: clicking one opens the task (the tracker opens its details panel) and open lists refresh live.

## Not built (the data model does not support it)

- **Category** on a task (no such column).
- **Accepted** status and **reassignment** history (the Team Lead's delegation is shown in the timeline as an assignment).
- **Attachments** on an update (the project has no task attachment storage).
- A Department Head choosing **several** assignees at once (one function, one assignee); a Team Lead can choose several members.

## Tests

- `supabase/tests/task_work_updates_v2_test.sql`: 62 checks against the real functions (assignment incl. Urgent, validation, history, request linkage,
  notifications, overdue, every refusal, history protection, existing functions unchanged, the migration run twice).
- `supabase/tests/task_tracker.test.ts`: 20 checks (cards, the eight filters, sorting, assignment form rules).
- `supabase/tests/ui_task_management.test.mjs`: 50 browser checks (assignment panel, tracker, details panel, update form, phone width).
- `supabase/tests/ui_work_updates.test.mjs`: updated for the unified answer form.

## Task workspace (click a task card)

Clicking a task card opens the **task workspace**: a large panel (about 94% of the screen width and 92% of its height on a computer or tablet, the whole
screen on a phone). Nothing new was added to the database: it uses `work_task_details`, `submit_work_update`, `submit_task_update` and the update request
functions described above.

- **Header**: task id, status, priority, overdue, title, assignee (initials, designation, team), assigned by, due date, progress bar and the time of the
  latest update. **Overview**: description, instructions, assignee, assigner, department, customer, created / assigned / due dates, progress, latest update.
  **Progress**: current progress, status, last progress update, expected completion (from the latest update that gave one), number of updates.
  **Work updates**: the complete history, oldest first (it can be flipped), each with who, when, %, status, work completed, remaining work, blockers,
  next steps and expected date. **Update requests**: who asked, when, the message, the status and the answer. **Activity timeline**: created, assigned,
  status changes, progress updates, update requests, reminders, answers, completion.
- **Actions** (bottom bar, only what the database says the person may do): the assignee gets *Start task* (Pending only; the existing status update to
  In progress), *Update progress*, *Mark as blocked*, *Submit completion* (each opens the work update form on that status; nothing is sent until the
  person submits it, and only an explicit *Completed* update completes a task) and *Respond to request*. A Department Head / Team Lead who may ask gets
  *Request update* and a reminder on a waiting request. Anyone else who can read the task gets no actions.
- **Cards**: clicking anywhere on a task card (Team Member, Support Member, Team Lead, Department Head pages and the task tracker) opens its workspace,
  except on the card's own buttons, fields, links, expanders and while selecting text. A card can also be opened with Enter when it has focus.
- Escape or the close button returns to the list; the page behind does not scroll while it is open.
- Not shown because the data model has none: reassignment events, comments and attachments.

## Team tasks: the view of the person who gave a task (20270420000100)

The Operations Head's **Team tasks → Assign** page ("Tasks you assigned") now opens each task, shows live progress and lets the giver act on it. Nothing
new was built for the employee's side: it is the same `work_tasks`, `work_task_updates`, `work_task_details` and `submit_work_update` described above.

**Click a task.** Every card of the list (and every person below it in the chain, and the "From the CEO" tasks a Department Head received) opens the task
workspace of that exact task, with *View details and work updates* as a visible hint. Enter on a focused card opens it too.

**What the details now show** (all read from the database, none stored in the screen): employee, designation and **management level** (CEO / Department
Head / Team Lead / Team Member), who delegated it, department, team, priority, assigned date, **start date** (the first work update), deadline, status,
completion date, progress, last update time, the number of updates, the remaining work of the latest update, and **timing**: on track, due today, overdue by
N days, completed on time or completed N days late (calculated from the dates; never stored). Every work update shows its author, time, the status and
progress it **replaced and the new ones** (for the first update: Pending 0%), what was done, what remains, blockers, next steps and any web links in the
text (links open in a new tab, safely). **Completion details**: completion date and time, final progress, who completed it, the final update's description,
remarks and links, and the complete history below.

**The screen follows the employee.** The open details and the list reload when `work_tasks` / `work_task_updates` change (the existing realtime channel, one
per tab), and after any action of the giver. No page reload.

**The giver's actions** (only the person who *gave* the task, `work_tasks.assigned_by`; decided in the database, `canDirect` in the details; a manager higher
up the chain keeps reading the task and *Request update*, nothing more):

| Action | Endpoint → database function | Rule |
| --- | --- | --- |
| Add comment / Send feedback / Request changes | `POST /work-tasks/:id/notes` → `work_task_add_note` | 5 to 2000 characters. Changes cannot be requested on a completed task (reopen it). The same note twice within 2 minutes is stored once. The assignee is notified (changes requested is urgent). |
| Reopen task | `POST /work-tasks/:id/reopen` → `work_task_reopen` | Completed tasks only; a reason of 10 to 2000 characters. Goes back to **In progress** at the progress the employee last reported before completing (never an invented number); every earlier update stays. The assignee is notified (urgent). |
| Change deadline | `POST /work-tasks/:id/deadline` → `work_task_set_due` | A task that is not completed; from today to two years ahead; optional reason. The assignee is told by the existing due-date notification. |
| View work history | (screen) | Scrolls to the complete update history. |

Each action writes a row to `work_task_notes` (append-only: a signed-in user cannot edit or delete it; it goes with the task when the task is deleted), an
audit row (`TASK_NOTE_ADDED`, `TASK_REOPENED`, `TASK_DEADLINE_CHANGED`) and shows in the activity timeline. The notes are visible to whoever may see the
employee's updates (the assignee, whoever may ask for an update, the Super Admin).

**The list**: search by employee (any person in the chain) or task title; filters for status (including Overdue), department, priority and deadline
(overdue, due today, next 7 days, none); sorting by newest, latest update (the newest update anywhere in the chain), progress and overdue first. Done on
the up to 200 tasks the database returns for the Operations Head.

**Rollout.** Run `supabase/migrations/20270420000100_task_manager_feedback_reopen_deadline.sql` in the Supabase SQL editor. The screens work before it: the
details simply have no notes, management level or start date, and the giver's buttons stay hidden until the details report `canDirect`.

**Not built, because the data model has none** (and a workflow was not invented): an **Under review** status or an approval step on tasks (a task is
Pending / In progress / Blocked / Completed / Not completed, plus *Overdue* calculated; after *Request changes* the task shows a **Changes requested**
badge until the employee updates it); **file attachments** on updates (links in the update text are shown instead); **reassignment** events; replies by
the employee to a comment (they answer with a work update).

**Tests**: `supabase/tests/task_manager_actions_test.sql` (database: every action, every refusal, history kept, notes immutable, migration run twice),
`task_team_view.test.ts` (previous/new status, timing, links, filters and sorting, form rules), `ui_team_tasks_detail.test.mjs` (click-through, details,
history, completion, actions, live refresh, read-only for a manager who did not give the task, 390 px phone) and a block in `api_integration.test.ts`.

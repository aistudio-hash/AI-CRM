# Bugs: shared tracking by the three developers

Migration: `supabase/migrations/20270312000400_bug_shared_tracking.sql` (run after the migrations already on main; safe to run twice,
nothing is deleted or changed in the existing bugs, events, files or assignments).

## What changed

Before (`20270122000400`): the Team Lead assigned every bug to one developer, the other developer did not even see it, and only the assigned
developer (or the lead) could change its status. A bug waited for its single assignee.

Now a bug has **no mandatory assignee**. The three developers (the Team Lead, Ashish Sinha, Siddhesh Shinde, as listed in the Super Admin's
developers list) all see every bug and all work on it together. Employees still report bugs from *Raise an Issue* exactly as before; the
Super Admin still keeps the developers list; nobody else sees a bug except the person who reported it.

The Team Lead can still name a **primary contact** (the old "assign"): it is optional, is kept in the assignment history and the audit log,
notifies that developer, and **never hides a bug or blocks anybody**.

## Who may do what (enforced in the database functions and the row level security policies)

| | Reporter | Developer (any of the three) | Team Lead | Super Admin / others |
| --- | --- | --- | --- | --- |
| See the bug | own bugs | every bug | every bug | none |
| Add a progress update, change status / progress | no | yes, any bug | yes | no |
| Reply to the reporter / ask for information | follow-up only | yes | yes | no |
| Internal comment | no | yes | yes | no |
| Name a primary contact | no | no | yes | no |

`private.bug_visible` / `private.bug_team_visible` are the one rule (used by the functions and the policies): the reporter, or a developer.

## Add Progress Update

`POST /api/v1/bugs/:id/updates` → `BugService.addUpdate` (Zod `bugProgressUpdateSchema`) → `BugRepository.addUpdate` → `public.bug_dev_add_update`.

Body: `work` (what was worked on, required), `status`, `progress` (0-100), `notes`, `expectedVersion`, `clientRequestId`.
The person is **never** in the request: the database takes it from the login.

* Every update is a new `PROGRESS` entry in `dev_bug_events` (append-only: a trigger refuses update and delete): the text, the notes, the status and
  progress **before and after**, the author and the time. Nobody's entry is ever replaced.
* Status and progress are saved on the bug (`dev_bugs.status`, `progress`, `version`, `last_update_at`, `last_update_by`).
* A resolved bug is 100% done and needs its resolution text (the notes, else what was worked on): the reporter reads it. Resolving, rejecting,
  closing, reopening and "waiting for information" keep their existing effects (reporter notification, escalation update on the employee's issue).
* **Duplicates:** the same `clientRequestId` from the same person on the same bug is stored once (a double click or a retry returns the first update).
* **Conflicts:** when `expectedVersion` is sent and the bug was changed by somebody else since (version moved), a change of status or progress is
  refused with `CONFLICT` ("Another developer updated this bug while you were writing…") instead of overwriting it. A note that changes neither
  is still added. The row is locked while it is updated, so simultaneous saves queue; the screen offers "Load the latest version" and keeps what was typed.
* The other two developers are notified of each update (`DEV_BUG_PROGRESS`); every update is audited (`DEV_BUG_PROGRESS_UPDATED`).
* The quick status change (`POST /bugs/:id/status`) is the same update written as one line, so it is attributed and counted too.
* The work log (the `PROGRESS` entries) is internal: the reporter sees the status, the progress and the resolution, not who did what.

## Status, progress, contributors

* Statuses: the existing ones (`PENDING` = Open, `UNDER_REVIEW`, `IN_PROGRESS`, `NEEDS_INFO`, `RESOLVED`, `REJECTED`, `CLOSED`) plus **`TESTING`**.
  The existing "Pending" wording is kept for `PENDING`. No other status was added.
* `dev_bugs.progress` (0-100, table check) is the overall progress; the list, the bug and the reporter's own view show it.
* **Contributors** are derived from the history (progress updates, comments, replies, status changes), never stored, so they cannot drift:
  `private.dev_bug_contributors`. Each shows the number of updates. The list shows their names; the bug shows names, counts and the latest update.
* The Bugs page: filters Open / I worked on / Pending / Under Review / In Progress / Testing / Pending Information / Resolved / Rejected / Closed / All,
  a table with Priority, Progress and "Worked on by", a team panel (each developer's number of updates), and for each bug the title, description,
  priority, status, progress, created date, latest update, contributors, the progress and activity history and the **Add Progress Update** form.

## Tests

* `supabase/tests/bug_shared_tracking_test.sql` (79 checks): no assignee needed; all three see and open the same bug; three people update it and none overwrites
  another; contributors and latest update; conflict and duplicate handling; validation; reporter / outsider / Super Admin blocked; history cannot be
  rewritten; the primary contact hides nothing; follow-ups reach the whole team; constraints.
* `supabase/tests/bug_progress_validation.test.ts` (20 checks): the Zod rules.
* `supabase/tests/api_integration.test.ts` "Bugs for the Developers team": the HTTP routes, permissions, three updates by three people, a conflict and **three
  simultaneous saves** (one wins, two get a conflict; simultaneous notes are all kept).
* `supabase/tests/ui_bugs.test.mjs` (browser): all three developers see every bug, the progress form, contributors, the conflict message and a double click.
* `developer_bugs_test.sql` and `issue_routing_test.sql` keep testing the earlier migrations they apply themselves (they re-apply their own migration first).

## Audit fixes (migration 20270411000100)

From the AI Studio developer management audit (`docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §3):

* The reporter's own list (`bug_my_list`) no longer carries the developers' names (`contributors`, `lastUpdateBy`), like the reporter's bug view; it accepts
  the **Testing** filter.
* An internal comment is audited (`DEV_BUG_COMMENTED`, with the length, not the text) and bumps the bug's version, so a screen loaded before it is told.
* The quick status change takes `expectedVersion` (`POST /bugs/:id/status`, optional): a change from an out-of-date screen is refused with `CONFLICT`.
  Without it, it works as before.
* The first bug form's function `bug_submit` is no longer callable by signed-in users (`bug_report` replaced it).

Tests: `supabase/tests/ai_studio_dev_audit_fixes_test.sql`.

## Ticket details, triage and duplicates (Phase 3a, migration 20270414000600)

From the AI Studio developer management plan (`docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §12; owner's decisions D9, D10, D11).

* **Raise an Issue** offers five more categories: Security, Server / infrastructure, Screen / design (UI / UX), Technical help, Integration.
  HR's escalation of an employee's issue keeps its six categories. `SECURITY` tickets are seen by every developer, like any other (D9).
* An optional **More details** section: the application (an AI Studio project that is active, on hold or completed: `GET /bugs/projects`),
  module, page address, what was expected, what happened, the effect on work (`BLOCKS_WORK`, `SLOWS_WORK`, `MINOR`, `COSMETIC`), where
  (`PRODUCTION`, `TESTING`, `OTHER`), device, browser, system and extra notes. Device, browser, system and where start from the browser
  (`src/components/issues/ticketSystem.ts`: the kind of device and the names and major versions only, never the whole browser string) and can be
  changed. The section and the new categories appear only when `GET /bugs/projects` answers (the migration has run); before that the form is as it was.
* **Triage** (`POST /bugs/:id/triage`, `bug_triage`): the Team Lead of the Developers team (`dev_team_members.is_lead`, D10) confirms the
  category and priority and sets the application, module and effect on work, on the version the screen loaded (`CONFLICT` otherwise). The
  same triage again changes nothing. An internal `TRIAGED` history entry lists what changed; audited as `DEV_BUG_TRIAGED`. Developers get a
  **To triage** list (new and under-review tickets never triaged, oldest first) with its count.
* **Duplicate of** (`POST /bugs/:id/duplicate`, `bug_mark_duplicate`): the lead names the original by its reference (`BUG-2026-00031`, any letter
  case) or id. A duplicate of a duplicate points at the original; a ticket is never its own duplicate; a closed ticket and a ticket others
  duplicate are refused. The ticket becomes **Duplicate**, the reporter is told and reads "Duplicate of BUG-… (its status)" (never its id or the
  team's triage). Audited as `DEV_BUG_DUPLICATE`. A **Duplicates** list for the team and the reporter.
* **Reopening:** a Closed, Rejected or Duplicate ticket is reopened by the lead only, through every path (a progress update, the status button,
  asking the reporter for information); other developers can still add notes and reply. Every reopening (also of a Resolved ticket, by the
  developers or by the reporter's follow-up) adds one to `reopen_count`, and the status entry says `reopened`. Leaving Duplicate clears `duplicate_of`.
* The Super Admin still has no Bugs section (D8): triage and duplicates are refused like every other bug function.

Tests: `supabase/tests/dev_ticket_triage_test.sql`, `supabase/tests/dev_ticket_triage.test.ts`, the API block "Developer tickets Phase 3a".

## Tickets linked to AI Studio tasks (Phase 3b, migration 20270414000700)

From the AI Studio developer management plan (`docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §12; owner's decision D8).

* **Link a task** (`POST /bugs/:id/tasks`, `bug_link_task`): any developer links a ticket to an AI Studio task they can open, by its task ID
  (`AIW-123`) or id, with an optional note (at most 500 characters). A task they cannot open is "not found". The same link again changes nothing;
  a ticket has at most 20 tasks. Stored in `dev_bug_task_links` (no direct table access; RLS on). An internal `TASK_LINKED` history entry;
  audited as `DEV_BUG_TASK_LINKED`.
* **Create a task from the ticket** (`POST /bugs/:id/tasks/new`, `bug_create_task`): goes through `ai_studio_task_create`, so only the people who
  may give tasks in AI Studio (its Admin, Head and Team Leads) can, under the same rules, and the request key makes a repeated click create one
  task. The form starts from the ticket (title, description and steps, the priority, a task type from the category, what happened and what
  was expected); it never copies the reference, the reporter or the page address. The database copies nothing from the ticket into the task.
* **Not on** a duplicate ("link the work to the original ticket") or a closed or rejected ticket ("reopen it first"): `CONFLICT`.
* **Remove a link** (`DELETE /bugs/:id/tasks/:taskId`, `bug_unlink_task`): the person who linked it, the developer-team lead, or whoever may
  edit the task; anyone else is `FORBIDDEN`. `TASK_UNLINKED` entry; audited as `DEV_BUG_TASK_UNLINKED`.
* **The reporter** is told "Work on your issue BUG-… is scheduled" on the first link, and their ticket reads "Work scheduled" or "Linked work
  done" while it is open. They never see the tasks (`work` is `NONE`, `SCHEDULED` or `DONE`; `tasks` is for the team only).
* **When every linked task is completed** (a trigger on `ai_studio_tasks`), an open ticket gets a `TASKS_DONE` entry and its assignee, the
  people who linked it and the developer-team lead are told once. The ticket is not resolved by itself: a developer checks and resolves it.
* **In AI Studio** the task window lists the tickets it works on (`GET /ai-studio/tasks/:id/tickets`, `ai_studio_task_tickets`), for
  developers only. The Managing Director opens every task but reads no ticket (D8): the answer is `null` and nothing is shown.
* Before the migration runs the functions are missing: the Bugs page and the task window show nothing new.

Tests: `supabase/tests/dev_ticket_task_links_test.sql`, `supabase/tests/dev_ticket_task_links.test.ts`, the API block "Developer tickets Phase 3b".

## Reply targets and escalation (Phase 3c, migration 20270414000800)

From the AI Studio developer management plan (`docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §12.4; owner's decisions D6 and D8).

* **Targets** (`dev_bug_sla_targets`), in working minutes: Urgent (the brief's "Critical") 15, High 60, Medium 240, Low 540 (one working day),
  feature requests 1080 (two working days, whatever their priority). Each has an escalation time (twice the target to start with) and an optional
  resolution target, empty for now (D6: until three months of data exist). They are targets, not promises.
* **The hours that count** (`dev_bug_sla_settings`): 10:00 to 19:00 India time on working days (`private.office_working_day`: the attendance
  days and the holiday calendar); the Managing Director may let Urgent tickets count on every day. Only tickets raised after the targets were
  switched on are measured, so the first run does not escalate every old open ticket; switching escalation off and on again starts afresh.
* **Measured from the history** (`private.dev_bug_sla`, no clock table): *acknowledged* (the first thing the team did after the ticket was
  raised), *first reply* (a reply to the reporter or a status change: asking for information counts), *investigation* (the first progress
  update), *resolved*. The reporter's own follow-ups never stop the clock, and what happened with the submission itself (the automatic routing) is
  not a reply. Time in Needs information is time waiting for the reporter and is not counted against a resolution target. Computed only for
  the tickets on the page shown.
* **The team** sees the reply clock on each row of the Bugs page ("Reply due in 40 min", "No reply: 35 min past the target", "Replied in
  40 min") and every measure on the ticket. The reporter never sees it.
* **Escalation** (`dev_bug_sla_run`, a step of the reminders' 5-minute run, service role only): a ticket past its reply target with no reply is
  sent, once, to the developer-team lead(s) and the ticket's primary contact (urgent for an Urgent ticket), audited as `DEV_BUG_SLA_ESCALATED`.
  Past its escalation time the Managing Director is told **how many** tickets, once per ticket, never a title or a reference (D8); the
  notice opens AI Studio's Projects page.
* **Settings** (`GET` / `PATCH /bugs/sla`, `bug_sla_settings`, `bug_sla_settings_save`): on AI Studio's Projects page, next to the stages per
  task type. The Managing Director changes the targets, the hours, the Urgent rule and whether escalation runs (each value checked; audited as
  `DEV_BUG_SLA_SETTINGS` with before and after) and reads the counts (open, urgent, to triage, past the reply target, escalated). Developers
  read them; anyone else gets nothing. The Super Admin still opens no ticket.
* Before the migration runs the functions are missing: the Bugs page and AI Studio show nothing new and the 5-minute run skips the step.

Tests: `supabase/tests/dev_ticket_sla_test.sql`, `supabase/tests/dev_ticket_sla.test.ts`, `supabase/tests/ui_ticket_sla.test.mjs`, the API block
"Developer tickets Phase 3c".

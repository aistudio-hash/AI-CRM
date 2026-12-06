# AI Studio department

A project-based department inside the existing CRM: **AI CRM, AI Website, AIQR** and any project the Department Head adds. Migrations
`supabase/migrations/20270105000100_ai_studio.sql`, `20270106000100_ai_studio_superadmin_head.sql` and `20270107000100_ai_studio_members_without_team_lead.sql`, `20270108000100_ai_studio_dashboard_routing.sql` and `20270120000100_ai_studio_project_deadlines.sql` (run in this order; safe to run twice; nothing is deleted, no other department is touched).
Tests: `supabase/tests/ai_studio_test.sql` (database, permission-denied cases included), the *AI Studio* block of `api_integration.test.ts`,
`supabase/tests/ai_studio.test.ts` (routing, form rules) and the browser test `supabase/tests/e2e/run-ai-studio.sh` (the Super Admin, two Team Leads and two Team Members in real browsers: the unchanged Super Admin dashboard, the workspace, creating a Team Lead and a Team Member through the forms, tasks, the Team Member -> Team Lead -> Super Admin approval, phone and tablet widths).

## Who manages AI Studio: the Super Admin is its Department Head

There is **no Department Head account** for AI Studio and none has to be created. The Super Admin keeps their own role and dashboard and manages AI Studio through
`private.ai_studio_role() = 'ADMIN'` (projects, people, tasks, every report, and the **final approval** of daily reports). Nothing is granted to any other role.

| Person | Stored as | `profiles.default_dashboard` | Opens |
| --- | --- | --- | --- |
| Super Admin | `SUPER_ADMIN` (unchanged, not placed in the department) | `super-admin` | the existing Super Admin dashboard, plus one new sidebar entry **AI Studio** (group "AI Studio") that opens the AI Studio workspace |
| Team Lead | `TEAM_HEAD`, department `ai-studio` | `ai-studio-lead` | `/ai-studio/dashboard/:id` (Lead menu) |
| Team Member | `TEAM_MEMBER` | `ai-studio-member` | same address (Member menu) |
| Department Head (optional, not needed) | `DEPARTMENT_HEAD` | `ai-studio-head` | same address (Head menu); if one ever exists they have the same powers inside AI Studio |

**The workspace** (`AiStudioWorkspace`, opened from the Super Admin sidebar or from the AI Studio card in Departments; "Back to Super Admin" returns): menu
Attendance, Meeting Requests (the CRM's own pages that the shell adds to every menu; Attendance opens the register narrowed to AI Studio), Overview, Projects,
Team Leads, Team Members, Tasks, Daily Reports, Chat, Notification Center. *Add Team Lead* / *Add Team Member* are the CRM's employee form with the department and the role fixed
(`StaffManagementPanel lockedRole`): Select Project (with Add Project) and, for a Team Member, the reporting Team Lead (active AI Studio Team Leads only; only that lead's projects are offered).

Employees are created through the existing flow (`POST /users`); a Team Lead adds their own Team Members. A Team Member belongs to **one** Team Lead through the existing
`profiles.manager_id` (`private.direct_lead_of`); the Super Admin names or changes it with `ai_studio_set_lead` (wrapping the existing `assign_direct_lead`; the new lead must be on the member's projects).

## Which dashboard an employee opens (routing)

The dashboard follows the employee's **department** (and then the role), never the role name alone: a Sales, a Support and an AI Studio Team Lead are all "Team Lead" and open three different dashboards.

* **Client** (`toAuthUser` / `isAiStudioStaff` in `src/lib/auth/roleMapping.ts`, navigation only): AI Studio is checked first, before the Sales / Support Team Lead rules. A person is AI Studio staff when their department is AI Studio (slug
  `ai-studio`, else the name "AI Studio"); only when a profile arrives without any department does the dashboard value the database computed from that same department decide. The team's division (Sales / Support) never matters.
  AI Studio Team Leads and Team Members share ONE component (`AiStudioDashboard`) and ONE menu: Attendance, Meeting Request, Overview, Projects (Assigned Tasks / Ongoing Tasks), Daily Report, then Raise an Issue, Chat, Notification Center
  (Leave and the bell are in the top bar). The Team Lead only gets more inside Daily Report (*My Daily Reports* and *Team Member Reports* tabs) and the team's tasks inside Projects. Route guard: each Team Lead is sent back to their own
  address (`/team-lead/...`, `/support-lead/...`, `/ai-studio/...`).
* **Database** (`profiles.default_dashboard`, migration 20270108000100): `private.ai_studio_department()` finds the department by slug, else by name; the trigger gives `ai-studio-head` / `-lead` / `-member` from that department before any Sales /
  Support rule, and the migration recomputes the value for everybody already in AI Studio.
* Tests: `ai_studio.test.ts` (profile shapes, route guard), the department checks at the top of `ai_studio_test.sql`, and the browser test (real Sales, Support and AI Studio Team Lead accounts; desktop and phone sidebars).

## Team Members without a Team Lead (migration 20270107000100)

A Team Member can be created, and given a project, **before any Team Lead exists**; the Team Lead is assigned later by the Super Admin.

* **Optional and independent.** *Reporting Team Lead (optional)* on the Add Team Member form; the project and the Team Lead do not depend on each other (every non-archived project is offered; a member can be on a project their
  Team Lead is not on). A project is still chosen for a new member. A Team Lead adding their own member can give only the projects they are on themselves.
* **No hidden assignment.** The CRM's shared rule "a member of a team with exactly one Team Lead belongs to that lead" is switched off for AI Studio only (`private.direct_lead_of` and the `profiles_manager_guard` trigger),
  so the first Team Lead created does not silently take every earlier member. Members that relied on that shortcut keep their lead (written into `manager_id` first). Other departments are unchanged.
* **Team Members page (Super Admin workspace).** All Team Members with *Employee, Project, Created, Status (Not Assigned / Assigned), Assigned Team Lead*; filter *All / Not Assigned to Team Lead / Assigned to Team Lead*; select one
  or many (or all listed) and **Assign Team Lead** (a list of active AI Studio Team Leads). `POST /ai-studio/people/assign-lead` -> `ai_studio_assign_lead(members[], lead)`: Super Admin / Department Head only, all or nothing, audited,
  the Team Lead and the members are notified; assigned members appear in the Team Lead's dashboard (people, team tasks, team reports). Unassigned members stay visible with a banner counting them.
* **Reports without a Team Lead.** The member logs in, sees their projects and tasks (the Super Admin can give one directly) and submits daily reports; the form says "straight to <Super Admin>". The report goes
  `PENDING_DH_APPROVAL` (the history says why) and only the Super Admin sees and decides it.
* **Assigned later.** New reports follow Team Member -> Team Lead -> Super Admin. A report already submitted keeps its route, status and history: the new Team Lead does not see it and it still waits for the Super Admin;
  approved reports are untouched. A returned or draft report follows the route in force when it is submitted again.
* **Leave and other shared features:** an unassigned member's leave uses the existing rule "the Super Admin decides a step nobody else can".

## Data (all new tables are `ai_studio_*`; RLS on, no grants to `anon` / `authenticated`, all access through `security definer` functions)

| Table | What |
| --- | --- |
| `ai_studio_projects` | name (unique, case/space-insensitive), description, status (ACTIVE, ON_HOLD, COMPLETED, ARCHIVED). Seeded: AI CRM, AI Website, AIQR. |
| `ai_studio_project_members` | who works on which project. A Team Lead on one or more projects; a Team Member only on projects their own Team Lead is on. |
| `ai_studio_tasks`, `ai_studio_task_updates` | tasks (project, assignee, assigned by, deadline, priority, status, progress, completion note, up to 5 http(s) links) and the progress / status history. |
| `ai_studio_daily_reports`, `ai_studio_report_events` | the daily report and its complete approval history (who, when, status, remarks). |

Existing tables reused: `departments`, `teams`, `profiles` (`manager_id`), `notifications`, `audit_logs`, attendance, meetings (Google Calendar), chat, leave.
Tasks are separate from `work_tasks` on purpose: they need a project, a different status set and no change to the heavily-used Department Head > Team Lead >
Team Member task functions of the other departments.

## Permissions (enforced in the database; the browser sends no role, team or reviewer)

* **Projects.** Head and Super Admin: all projects, add / edit, put Team Leads on projects. Team Lead: only their projects; puts their own Team Members
  on them. Team Member: only theirs. Duplicate names are refused (`CONFLICT`). A person cannot be taken off a project while they have open tasks in it, and a
  Team Lead not while their members are on it.
* **Tasks.** Head / Super Admin give a task to a Team Lead or a Team Member of the project; a Team Lead only to their own Team Members. Only the assignee
  updates progress (In progress, On hold with a reason, Completed with completion details; 100% only by completing). The assigner, the assignee's Team Lead,
  the Head and the Super Admin can change details and the deadline (the assignee is notified of a new deadline). A Team Member sees only their tasks; a
  Team Lead their own and their team's; another Team Lead's never.
* **Daily reports.** Date, project, task, work completed (required to submit), in progress, pending, blockers, remarks. Statuses: Draft, Submitted,
  Pending Team Lead Approval, Returned by Team Lead, Pending Department Head Approval, Returned by Department Head, Approved
  (`SUBMITTED` is recorded as the first history step; the report is then immediately *Pending ... Approval*).

  ```
  Team Member (no Team Lead yet) submits -> Pending Department Head Approval -> (Super Admin approves) -> Approved
  Team Member submits -> Pending Team Lead Approval -> (Team Lead approves) -> Approved, and sent once to HR's named viewers   (since 20270308000100)
  Team Lead submits   -> Pending Department Head Approval -> (Super Admin approves) -> Approved   (no stage after the Super Admin)
  A return (remarks required) goes back to the author; resubmitting repeats the chain from the start and keeps every earlier step in the history.
  ```

  Only the report's own Team Lead decides a Team Member's report, and that decision is final (`20270308000100_report_hierarchy.sql`; before it the Super Admin approved a second time); only the Super Admin (the Department Head of AI Studio) decides a Team Lead's own report and the report of a member without a Team Lead; nobody decides their own report. A draft is private to its author. One report per person, day, project and task (a double click opens the same report). A Team
  Member without a Team Lead cannot submit (the form says so). Dates: today back to 60 days (Indian time), never the future.
* **Another department** (including another Department Head) gets `FORBIDDEN` from every AI Studio function.

* **Performance records** (`20270411000100`): AI Studio has no Department Head account, so the Super Admin (Managing Director) decides AI Studio Team Leads'
  performance records and those of Team Members without a Team Lead (`private.perf2_can_decide`), from *AI Studio > Performance* in their workspace. A Team
  Lead still decides their own members. Other departments are unchanged.

## Notifications (existing notification centre; they open the item)

New task, task updated / completed (assigner and Team Lead), new deadline, added to a project, report submitted (Team Lead; or the Head for a Team Lead's
report), approved by the Team Lead (author and Head), returned (author, and the Team Lead after a Head's return), approved by the Head (author and Team Lead).
Entity types `ai_studio_task` / `ai_studio_report` open the AI Studio Projects / Daily Report page (`aiStudioEvents.ts`). Meeting, leave and chat events are the
existing ones.

## Screens (`src/components/ai-studio/`)

Menu order: **Attendance, Meeting Request** (the shell's own pages, label set with `meetingsLabel`), **Overview, Projects, Daily Report**, then Raise an Issue, Chat and
Notification Center; Leave and the bell are in the top bar. The Head's menu: Overview, Project Management, Tasks, Team Management, Daily Reports.
All screens reuse the Department Head design pieces (`tasks/head/headParts`), the pipeline's inputs and dialogs and `DashboardShell`.

*Add Team Member* (`StaffManagementPanel`, also the Super Admin's general Team Members page): for the AI Studio department a Team Lead or Team Member also gets **Select Project** (projects read from the
database; one or more; **Add Project** opens *Project Name* + optional *Project Description* + *Save Project*, the new project is stored and selected) and, when
the Head or Super Admin adds a Team Member, **Team Lead**. `POST /users` takes `aiStudioProjectIds` / `aiStudioLeadId`; `ai_studio_project_check` validates them BEFORE the
account exists and the account is removed again if assigning fails. On a database without the migration, creating people in other departments still works.

## API (`/api/v1/ai-studio/...`)

`GET overview | people | projects | tasks | tasks/:id | reports | reports/context | reports/:id`, `POST projects`, `PATCH projects/:id`, `POST projects/:id/assign`,
`POST people/:id/lead`, `POST tasks`, `PATCH tasks/:id`, `POST tasks/:id/update`, `POST reports`, `PATCH reports/:id`, `DELETE reports/:id` (draft), `POST reports/:id/review`.
Schemas: `shared/validation.ts` (AI Studio block), types: `shared/contracts.ts`.

## Project deadlines and the clock (migration 20270119000100)

Every project can have a **deadline**, and the people who work on it see a **clock counting down to it** on their dashboard so they can follow it strictly.

* **Who sets it.** Only the Super Admin / the AI Studio Department Head: *Project Management > Add project / Edit* has *Deadline (optional, Indian time)* with a **Clear** button
  (`POST` / `PATCH /ai-studio/projects`, field `deadlineAt`; left out = unchanged, `null` = none). A Team Lead and a Team Member are refused by the database. A deadline must be in the future (a project whose
  deadline already passed can still be renamed, put on hold or completed with it unchanged) and within five years. A refused deadline saves nothing, not even the project.
* **Who sees it.** `GET /ai-studio/deadlines` (`ai_studio_deadlines()`): the Super Admin / Department Head see every running project that has a deadline; a Team Lead and a Team Member only the projects
  they are on (the rule of the project list). Completed and archived projects are off the clock (their deadline stays on the record).
* **The clock** (`DeadlineClock.tsx`, on the **Overview** of every AI Studio dashboard: Team Member, Team Lead and the Super Admin's workspace). The nearest deadline is a large clock of days, hours, minutes and seconds that
  ticks every second; the other projects are listed below with the time left and their open tasks. Green = three days or more, amber = under three days, red = under a day, solid red = **overdue** (the clock then counts
  how long ago it passed). A small ticking chip also shows on every project card (*Projects* and *Project Management*), a finished project's chip shows the date only.
* **Correct time on any computer.** The list comes with the server's own time and every browser counts to it, so a computer with a wrong clock shows the right time left. One timer serves the whole page.
* **Who is told.** Setting, changing or clearing a deadline notifies the Team Leads and Team Members already on the project (`AI_STUDIO_PROJECT_DEADLINE`, opens *Projects*) and is audited with the old and new moment
  (`AI_STUDIO_PROJECT_DEADLINE`). Saving a project without touching the deadline changes and tells nobody.
* **The remote developer.** The developers of AI Studio, wherever they work from, are its Team Members (and Team Leads) and open the same dashboard, so they get the clock there. There is no separate remote-developer role in the CRM.
* **Database.** `ai_studio_projects.deadline_at` (nullable); `ai_studio_projects_list()` adds `deadlineAt`; new `ai_studio_project_save_with_deadline()` (checks the deadline, calls the unchanged `ai_studio_project_save()`, then sets
  and announces the deadline, all in one transaction) and `ai_studio_deadlines()`. Before the migration is run the app still saves projects as before; only the deadline field and the clock need it.
* **Not included:** reminders at fixed times (for example one day before); the clock is shown, and the people are told when a deadline changes.
* Tests: `ai_studio_deadlines_test.sql` (permissions, who sees what, refusals, notifications, audit), the *AI Studio deadline* block of `api_integration.test.ts`, `ai_studio_deadline.test.ts` (the arithmetic, Indian time, the form
  rule) and `ui_ai_studio_deadlines.test.mjs` (a real browser: ticking, the server's clock, tones, overdue, phone width).

## Rollout

1. Run `20270105000100_ai_studio.sql`, then `20270106000100_ai_studio_superadmin_head.sql`, in the Supabase SQL editor (each one script; each ends with `notify pgrst, 'reload schema'`).
2. Deploy the app. Before the migration the app still works; the AI Studio department does not exist yet.
3. Super Admin: sidebar > AI Studio > Team Leads > Add Team Lead (choosing their projects), then Team Members > Add Team Member (choosing the Team Lead and project). No Department Head is created.

## Known limits

* An Operations Head does not see AI Studio (the department has no Sales / Support function; a head with several departments is not modelled here).
* Offboarding an AI Studio employee does not reassign their open AI Studio tasks automatically; the Head changes them with *Edit task* / re-assigns in Project Management.
* Report attachments are not supported (reports are text); task attachments are links, as in the work reports of other departments.
* Live push (Realtime) is not used (no timers either): a page reads again after the person's own action, and a page opened from a notification reads fresh. Someone else's change shows after the next action or reload.

## One daily report built from the tasks (migration 20270219000100)

New daily reports are one per person and day and are built from the work already recorded on the tasks. See
**docs/AI_STUDIO_DAILY_REPORTS.md**. Older one-project / one-task reports (below) stay as they are and still open.

## A shorter daily report

The daily report form asks three things: **Work Completed Today** (required), **Pending Work** and **Challenges / Blockers**. *Work In Progress* (the same as pending
work) and *Remarks or Additional Updates* were removed from the form. Nothing changed in the database or the API (the two parts were already optional): an older report
that has text in them still shows it, in the report and in the form when it is edited, so nothing written earlier is lost.

## Cross-team task assignment (migration 20270221000100)

A Team Lead on a project can give its tasks to members of other AI Studio teams (a task-level permission: nobody changes team). Only the Team Lead who gave
a cross-team task, or the Department Head, changes it; the employee's own Team Lead sees it for workload. The rules, the permission matrix, the data, the
notifications and the rollout are in [AI_STUDIO_CROSS_TEAM.md](AI_STUDIO_CROSS_TEAM.md).

## Home, My Tasks and the phone tab bar (AI Studio developer management, Phase 1b; migration 20270414000100)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §5 and §6.

* **Home** (the Team Member's and Team Lead's landing page, the former Overview): one call, `GET /ai-studio/home` → `ai_studio_home()`, for the
  signed-in person only.
  * **Next up**: the one task to work on next, with the reason shown. The rule is in the database: not on hold and not completed; overdue first,
    then due today, then priority (Urgent, High, Medium, Low), then in progress before not started, then the most advanced, the nearest
    deadline, the oldest.
  * Counts that open their list: Overdue, Due today, On hold (top five shown in place), In progress, Not started, Done this week (open My Tasks
    on that status).
  * Daily report today (and how many were returned), the person's own open tickets from Raise an Issue (and those waiting for their answer).
  * A Team Lead also sees **My team**: their own Team Members' overdue and on-hold tasks, the daily reports waiting for them, and last week's
    weekly report. Another Team Lead's team is never counted.
  * The Managing Director and any other department get `FORBIDDEN`; the Managing Director keeps the department Overview.
  * Before the migration is run the route answers `null` and the screen shows the earlier Overview.
* **My Tasks** (`/ai-studio/dashboard/<id>/my-tasks`): the Assigned Tasks, Ongoing Tasks and (Team Lead) Team Tasks views, moved here from
  Projects. A task has its own address, `/my-tasks/<task id>`, which opens it. **Projects** keeps the project cards (and the Team Lead's
  *Assign task*).
* **Menu**: Home, My Tasks, Projects, Daily Report (and for a Team Lead Weekly Report and Performance Management), then Raise an Issue, Chat,
  Notification Center. The Department Head's menu is unchanged.
* **Phone and tablet**: the shell's five-tab phone bar, Home · Tasks · Projects (Team Lead) or Issues (Team Member) · Reports ·
  Chat; the hamburger keeps the whole menu (`docs/MOBILE_UI_GUIDELINES.md` "Phone tab bar and workspace tabs").
* Every page except the landing one is loaded when first opened (`lazyPage`), here and in the Managing Director's workspace.

Tests: `supabase/tests/ai_studio_home_test.sql`, the "AI Studio Phase 1b" block of `api_integration.test.ts`, `ai_studio.test.ts` (addresses),
`ui_ai_studio_home.test.mjs` (browser), and the updated e2e scripts `e2e/ai-studio.e2e.mjs` and `e2e/ai-studio-cross-team.e2e.mjs`.

## Task IDs, task types and task details (AI Studio developer management, Phase 2a; migration 20270414000200)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §7.1, §8.2 to §8.4.

* **Project code** (`CRM`, `AIQR`, 2 to 10 capitals or digits, unique). The migration sets it only for the three projects whose names match
  exactly: AI CRM → `CRM`, AIQR → `AIQR`, AI Website → `AIW` (and only when the code is free). The Managing Director or a Department Head sets
  the others in *Edit project*. When a project first gets a code, its existing tasks get IDs in the order they were made. Once its tasks have
  IDs the code cannot change (`CONFLICT`).
* **Task ID** (`CRM-0142`): given when the task is made, from the project's counter (a row lock on the project keeps two tasks made at the same
  moment from getting the same number), and never changed. A project without a code gives no IDs until it gets one. Shown on the task rows
  and in the task window; `/my-tasks/CRM-0142` opens the task (`GET /ai-studio/tasks/resolve/:ref`, only a task the person may see; any other
  answer is `NOT_FOUND`).
* **Task fields** (all optional): type (Feature, Bug fix, Improvement, UI / UX, Research, Testing, Security, Infrastructure, Refactoring,
  Documentation, Maintenance, Technical debt), complexity (Small, Medium, Large, Complex), estimate in hours (0.5 to 999), start date,
  business objective, acceptance criteria (up to 20), and technical sections (what happens now, what should happen, requirements,
  references, implementation notes, repository link, branch, pull request and documentation links). The first deadline is kept
  (`original_due_date`) for new tasks.
* **Assign task** takes the new fields (folded sections). Each form sends a request key: a double click or a retry after a lost answer
  returns the task already made (AS-06). The earlier fields and every earlier rule (who may give whom a task, cross-team, notifications,
  audit) are those of `ai_studio_task_assign`, which the new `ai_studio_task_create` calls unchanged.
* **Edit details** in the task window (the Team Lead who gave it, the Department Head: the same people as *Edit task*) sends the whole set with
  the version the window loaded; if someone changed the task in between, the save is refused (`CONFLICT`) instead of overwriting. The history
  says which fields changed (long texts only that they changed) and it is on the audit trail (`AI_STUDIO_TASK_DETAILS_EDITED`).
* **Project details** (*Edit project*, Managing Director / Department Head): code, business objective, owner, project lead (an AI Studio Team
  Lead), start date, priority, up to 5 repository links. On the audit trail (`AI_STUDIO_PROJECT_DETAILS_UPDATED`).
* Before the migration is run: the forms hide the new sections (the project list has no `code`), the earlier assign path is used, and an ID in
  an address is reported as not found.
* Not yet: searching by task ID in the global search, the `PLANNING` project status, showing *Urgent* as *Critical* (plan §8.2) — later phases.

API: `POST /ai-studio/tasks` (new optional fields and `clientRequestId`; answers `duplicate` and `fieldsSaved`),
`PATCH /ai-studio/tasks/:id/details`, `GET /ai-studio/tasks/resolve/:ref`, `PATCH /ai-studio/projects/:id/details`.
Tests: `supabase/tests/ai_studio_task_fields_test.sql`, `ai_studio_task_fields.test.ts`, the "AI Studio Phase 2a" block of `api_integration.test.ts`.

## Development stages, the rules per task type and reassigning (AI Studio developer management, Phase 2b; migration 20270414000300)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §8.6, §9.1 to §9.4 (owner's decisions D2, D3).

* **Stage beside the status** (`dev_stage`): Assigned, Planning, In development, Code review, Testing, Ready for release, Deployed, Done.
  The status is kept and follows the stage both ways, in one trigger: a stage move sets the status (Assigned / In progress / Completed), and
  the earlier *Update progress* form moves the stage (In progress → In development, Completed → Done). Every reader of the status (reports,
  performance, Home, overview, weekly figures, HR) keeps its answer. Backlog and Cancelled are reserved: nothing sets them yet.
* **Rules per task type** (`ai_studio_task_type_rules`, the plan's table): whether a type goes through code review, QA and release, and whether
  an approver completes it. Seeded: Feature, Bug fix, Improvement, UI / UX, Security, Refactoring, Technical debt and Infrastructure go through
  all three; Maintenance through review and release; Testing through QA; Documentation and Research go straight to the approver. Everyone in
  AI Studio reads them (*Stages per task type* on the Projects page); only the Managing Director changes them, on the audit trail
  (`AI_STUDIO_TYPE_RULE_CHANGED`). A changed rule applies to the next move; a task already past a stage keeps it.
* **Who moves a task** (the database works out the buttons, `private.ai_studio_next_stages`, and checks every move again):
  the assignee moves it to Planning / In development and hands it on to the next stage its type needs; the **approver** (the people who may edit
  the task: the Team Lead who gave it or the assignee's own Team Lead, the Department Head, the Managing Director) moves it on from review,
  testing and release, completes it, sends it back to development from review or testing **with a reason**, and reopens a Done task **with a
  reason** (`reopen_count`). Until the review, QA and release records of phases 5 and 6 exist, those decisions are the approver's.
* A typed task whose type needs approval can no longer be completed by its assignee with *Update progress* (it says to move it to its last
  stage and tell the approver). A task **without a type** keeps today's rule: no stages are offered, *Update progress* works as before.
* Each move takes a row lock, checks the version the window loaded (`CONFLICT` if someone changed the task), and answers a repeated request
  key once (a double click makes one move). The history shows each move (`STAGE`, `REOPENED`); the audit trail has
  `AI_STUDIO_TASK_STAGE_CHANGED` / `AI_STUDIO_TASK_REOPENED`. The assignee hears when the approver moves the task; the approver (and the
  assignee's Team Lead) hear when it is handed to them (`AI_STUDIO_TASK_STAGE`, *Tasks* category).
* **Reassign** (task window, the same people as *Edit task*): another person under the rules of giving a task (`ai_studio_task_assign`), with a
  reason (3 to 500 characters). History `REASSIGNED`, audit `AI_STUDIO_TASK_REASSIGNED`; the new assignee, the earlier one and the new
  assignee's Team Lead are told. A completed task is not reassigned.
* Before the migration is run: the task window has no stage block, the list no stage badge, the Projects page no rules card (the task has no
  `devStage`, the rules call answers null).
* Not yet: the Cancelled status (with Phase 8, which redefines the readers of the status: every one of them must learn it), the review, QA and release records
  (phases 5 and 6), the Kanban board (phase 4).

API: `POST /ai-studio/tasks/:id/move` (`stage`, `note`, `expectedVersion`, `clientRequestId`; answers `duplicate`),
`POST /ai-studio/tasks/:id/reassign` (`assigneeId`, `reason`, `expectedVersion`), `GET /ai-studio/type-rules`, `PATCH /ai-studio/type-rules/:type`.
The task window (`GET /ai-studio/tasks/:id`) adds `nextStages`, `stagePath`, `canReassign`, and `stageFrom` / `stageTo` on history entries.
Tests: `supabase/tests/ai_studio_dev_stages_test.sql`, `ai_studio_dev_stages.test.ts`, the "AI Studio Phase 2b" block of `api_integration.test.ts`.

## People on a task, checklist, blockers and notes (AI Studio developer management, Phase 2c; migration 20270414000400)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §8.5, §9.5, §10.2, §10.3 (owner's decision D4).

* **People on a task** (`ai_studio_task_people`): contributors, a code reviewer and a QA reviewer, besides the one assignee. The people who may
  edit the task (the Team Lead who gave it or the assignee's Team Lead, the Department Head, the Managing Director) add and remove them under
  the rules of giving a task: a Team Lead adds Team Members of the project (another team's member only on a project the Team Lead is on); the
  Department Head may add a Team Lead. Nobody reviews or tests their own task, and the QA reviewer is not a contributor (D4). At most 12 people.
  The person added is told (`AI_STUDIO_TASK_PEOPLE`); history `EDITED` with the person; audit `AI_STUDIO_TASK_PERSON_ADDED` / `_REMOVED`.
* **Who sees it**: a person on a task opens its window, opens it by its address or ID, and finds it under *My Tasks → Helping on*. The task
  lists, reports, counts and performance still read the earlier rule (`ai_studio_can_see_task`); a person who only helps does not see the
  task's daily reports, delete it or change its progress.
* **Checklist** (`ai_studio_task_checklist`): small steps without an owner, at most 50, 1 to 300 characters each. The assignee and the people
  who may edit add and remove steps; they and the people on the task tick them (who and when are kept). A full checklist moves nothing.
* **Blockers** (`ai_studio_task_blockers`): a kind (missing requirements, waiting for approval, external API, infrastructure, test environment
  unavailable, another task, access, AI tool limit, other), what blocks, the person or team it needs, the next action. Raised by the people
  working on the task (assignee, people on it, editors), at most 10 open; the same open blocker raised again is one blocker. Resolved by the
  person who raised it, the assignee or the editors, with an optional resolution. History `BLOCKER`, audit `AI_STUDIO_TASK_BLOCKER_RAISED` /
  `_RESOLVED` (with how long it was open); the assignee, the person who gave the task, the assignee's Team Lead and the person it waits for are
  told (`AI_STUDIO_TASK_BLOCKER`). A task with an open blocker shows *Blocked* in the lists and the window.
* **Notes**: the people working on the task add a note to the history (`CONTRIBUTION`), once per request key. Only the assignee changes the
  progress, with *Update progress*, as before.
* A completed task: nothing is added or ticked; an open blocker can still be closed.
* Before the migration is run: the task window has none of these sections (no `people`), My Tasks has no *Helping on* tab.
* Dependencies between tasks and subtasks are Phase 2d (next section); blocked time in performance is Phase 8.

API: `POST /ai-studio/tasks/:id/people`, `DELETE /ai-studio/tasks/:id/people/:profileId/:role`, `POST /ai-studio/tasks/:id/checklist`,
`PATCH /ai-studio/checklist/:itemId`, `DELETE /ai-studio/checklist/:itemId`, `POST /ai-studio/tasks/:id/blockers`,
`POST /ai-studio/blockers/:blockerId/resolve`, `POST /ai-studio/tasks/:id/notes`, `GET /ai-studio/tasks-helping`. The task window adds `people`,
`myTaskRoles`, `checklist`, `blockers`, `canManagePeople`, `canKeepChecklist`, `canWorkOn`, `helperOnly`; a task row adds `blocked`.
Tests: `supabase/tests/ai_studio_task_work_test.sql`, `ai_studio_task_work.test.ts`, the "AI Studio Phase 2c" block of `api_integration.test.ts`.

## Dependencies between tasks and subtasks (AI Studio developer management, Phase 2d; migration 20270414000500)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §10.1, §10.2.

* **Links** (`ai_studio_task_links`): a task *waits for* another (`DEPENDS_ON`; the other end reads *blocks*), *relates to* another
  (`RELATES_TO`) or is a *duplicate of* another (`DUPLICATE_OF`). The other task is given by its task ID (`CRM-0142`) or id, and must be one the
  caller may open. Made by the assignee of the task (while it is open) or by a person who may edit both tasks. The same link twice is one link.
  A dependency that would go in a circle (directly or through other tasks) is refused; the check runs under one advisory lock, so two people
  linking at the same time cannot make a circle between them. A link is removed by the assignee of the waiting task, the person who made it, or a
  person who may edit both. History `EDITED` with the link, audit `AI_STUDIO_TASK_LINKED` / `_UNLINKED`; the assignee of the other task is told
  (`AI_STUDIO_TASK_DEPENDENCY`).
* **Ready to start**: when a task is completed, the assignees of the open tasks that wait for it are told (`AI_STUDIO_TASK_DEPENDENCY_DONE`,
  once per pair even if the task is reopened and completed again). A dependency moves nothing by itself: a waiting task can still be started.
* **Subtasks** (`ai_studio_tasks.parent_task_id`): one level only, in the parent's project, at most 50 per task. The people who may edit the
  parent (a Team Lead, the Department Head, the Managing Director) add a subtask with every rule of giving a task (the project comes from the
  parent, never from the browser; a request key makes a double click one subtask), or put an existing task under a parent, or take it out
  (audit `AI_STUDIO_TASK_PARENT_CHANGED`). A task with subtasks cannot become one. Deleting a parent leaves its subtasks as tasks.
* **The task window** shows the parent, the subtasks (*n of m done*) and the links, each opening in the same window with *Back*. Only the tasks
  the caller may open are listed; the others are counted (*1 linked task is not yours to open*), and a parent the caller may not open is shown as
  such. *Waits for n tasks that are not finished yet* is shown while a dependency is open.
* Before the migration is run: the window has none of these sections (no `links`).

API: `POST /ai-studio/tasks/:id/links`, `DELETE /ai-studio/links/:linkId`, `POST /ai-studio/tasks/:id/subtasks`,
`PATCH /ai-studio/tasks/:id/parent`. The task window adds `parent`, `subtasks`, `links`, `canLink`, `canAddSubtask`; a task row adds
`parentTaskId`. Tests: `supabase/tests/ai_studio_task_links_test.sql`, `ai_studio_task_links.test.ts`, the "AI Studio Phase 2d" block of
`api_integration.test.ts`.

## Milestones and sprints (AI Studio developer management, Phase 4a; migration 20270414000900)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §7.4, §11.2.

* **Who plans**: the Managing Director, the Department Head and the project's lead (`ai_studio_projects.lead_id`, set in the project's details).
  Another Team Lead on the project, a Team Member, another department: refused (`FORBIDDEN`). **Who reads** a project's plan: whoever sees the
  project in the project list (the Managing Director, the Department Head, its members, whoever has a task in it) and its lead; anyone else gets
  "not found". An archived project's plan is read-only.
* **Milestones** (`ai_studio_milestones`): title, description, target date, the person responsible (an active person of AI Studio or the
  Managing Director; told with `AI_STUDIO_MILESTONE`), what "done" means, the milestone it waits for (same project, never in a circle), an order.
  *Mark done* needs every task in it completed or cancelled and the milestone it waits for done; otherwise a written reason (at least 10
  characters), kept on the milestone and audited as `AI_STUDIO_MILESTONE_DONE_OVERRIDE`. A milestone can be reopened or cancelled. No task goes
  into a milestone that is done or cancelled. A milestone past its target date and still open is *late*.
* **Sprints** (`ai_studio_sprints`): a project's time box of at most 8 weeks, *Planned → Running → Closed*, one running per project (also a
  unique index). Optional capacity in hours, a goal, retrospective notes. *Close* freezes the sprint's numbers (`summary`: tasks, done,
  cancelled, carried over, blocked, hours committed and done, capacity) and moves each unfinished task to a planned sprint of the project or
  out of any sprint (the person closing chooses one for all), recording `carried_over_from` and a history entry on each task. A closed sprint
  keeps its name and dates; only its notes change. Sprints across projects are not built (plan §11.2 allows them; left for later).
* **A task's plan**: the task window shows its milestone and sprint (and the sprint it was carried over from) to everyone who opens it; a
  planner who may open the task chooses them there. Each change writes the task's history (`EDITED` with `milestone` / `sprint` from and to) and
  the audit log (`AI_STUDIO_TASK_PLANNED`). The task's version moves on, as with every change of a task.
* **Progress**: the average progress of the tasks that are not cancelled (as the project list counts it), and, when at least 70% of them carry an
  estimate, the same weighted by the estimated hours. The screen says which one it shows. Committed hours above the sprint's capacity are flagged.
* **Only the tasks the reader may open are listed**; the others are counted (*2 you cannot open*), never named.
* **Screens**: *Milestones and sprints* on each project card (Project Management and the Team Lead's / Team Member's Projects) opens the plan;
  the planner adds and edits milestones and sprints, starts and closes sprints. Before the migration is run the plan says it is not switched on
  and the task window shows nothing new.

API: `GET /ai-studio/projects/:id/plan`, `POST /ai-studio/projects/:id/milestones`, `PATCH /ai-studio/milestones/:milestoneId`,
`POST /ai-studio/milestones/:milestoneId/status`, `POST /ai-studio/projects/:id/sprints`, `PATCH /ai-studio/sprints/:sprintId`,
`POST /ai-studio/sprints/:sprintId/start`, `POST /ai-studio/sprints/:sprintId/close`, `GET` and `PATCH /ai-studio/tasks/:id/plan`. A change
carries the version the screen loaded (`CONFLICT` otherwise). Tests: `supabase/tests/ai_studio_milestones_sprints_test.sql`,
`ai_studio_plan.test.ts`, `ui_ai_studio_plan.test.mjs`, the "AI Studio Phase 4a" block of `api_integration.test.ts`.

## The project board (AI Studio developer management, Phase 4b; migration 20270414001000)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §9.3, §11.1.

* **Columns** over the task's development stage: Backlog · Assigned · In development (with Planning) · Code review · Testing · Release (Ready
  for release and Deployed) · Done (the last 14 days). Cancelled tasks are not on the board. A task without a type is on the board in its
  stage too; it has no moves (it keeps the progress form). The Backlog column also holds the items nobody has yet (Phase 4d, below).
* **Who reads**: whoever sees the project (as the plan); anyone else gets "not found", another department "forbidden". **The cards** are the
  tasks the reader may open (the task window's rule, so a reviewer on a task sees its card); the others are counted (*2 you cannot open*),
  never named. The people offered as a filter are the assignees of those cards.
* **Counts** are exact; a column shows 50 cards, newest change first, and *Show more* asks for 50 more (at most 500).
* **Filters**: sprint (or *In no sprint*), person, task type, priority, blocked only, overdue only. The database checks them again (a sprint
  of another project is refused).
* **Moving a card** is the task window's move (`ai_studio_task_move`): each card carries the moves its reader may make now (`nextStages`); a
  reviewer or QA person on a task, or a Team Lead at a stage that is the assignee's, has none. *Move to* on the card works on every screen and
  by keyboard; on a wide screen a card can also be dragged to a column (native drag and drop, no library). A drop the reader may not make
  changes nothing and says why. A move that needs a reason (sending back) asks for it first. Every move carries the version the board loaded
  and a request key: a board that is stale gets the database's "someone changed this task" and reads itself again.
* **Phone**: one column at a time (a column chooser), no sideways scroll; a wide screen shows the columns side by side, scrolling inside
  the board.
* **Screens**: *Board* on each project card (Project Management and the Team Lead's / Team Member's Projects), next to *Milestones and sprints*.
  A card's title opens the task window. Before the migration is run the board says it is not switched on.

API: `GET /ai-studio/projects/:id/board?sprint=&assignee=&type=&priority=&blocked=&overdue=&limits=TESTING:100` (read only; moves are
`POST /ai-studio/tasks/:id/move`). Tests: `supabase/tests/ai_studio_board_test.sql`, `ai_studio_board.test.ts`, `ui_ai_studio_board.test.mjs`,
the "AI Studio Phase 4b" block of `api_integration.test.ts`.

## Workload and capacity (AI Studio developer management, Phase 4c; migration 20270414001100)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §11.3, §18.

* **Who is listed** (decided by the database, plan §18): a Team Member themselves; a Team Lead themselves and their team's members (members
  whose manager they are, in their team); the Managing Director and the Department Head every active Team Lead and Team Member of AI Studio.
  The Managing Director and the Department Head appear themselves only when they have open tasks. Another department is refused.
* **Open work** per person: open tasks (not completed, not cancelled), by stage, overdue, blocked (an open blocker), on hold, without a due
  date, and the remaining estimate of all of it (estimate × (1 − progress)). The counts include every open task of the person, also tasks
  another Team Lead gave them. **The next deadlines** (at most three, most urgent first) are only tasks the reader may open.
* **The window**: from today, 7 days, 2 weeks (the default), 4 or 8 weeks (at most 9 weeks; the database checks it). The capacity counts
  from today: the days gone are gone.
* **Capacity** = the working days left in the window (`private.office_working_day`: Sundays and the office holidays are not), minus approved
  leave (a half day counts half; a request not yet approved does not), × the hours of a working day (7 to start with; the Managing Director
  changes it, 1 to 12 in half hours, audited as `AI_STUDIO_WORKLOAD_SETTINGS_CHANGED` with before and after).
* **Effort due** = the remaining estimate of the open tasks due by the end of the window (overdue ones included). Tasks without an
  estimate are counted and shown, never guessed: the effort is a range whose high end counts each of them at the average estimate.
* **The load** is judged only when at least 70% of the tasks due carry an estimate: *Over capacity* (the estimated effort alone is more
  than the capacity), *May be over* (it would be with the unestimated tasks at the average), *Fits*; otherwise *Not enough estimates*;
  *Nothing due* when nothing is. Never from task counts.
* **Screen**: the *Workload and capacity* card on AI Studio's Projects page (Project Management, and the Team Lead's and Team Member's
  Projects), with the window chooser and, for the Managing Director, the hours of a working day. Before the migration the card is not shown.

API: `GET /ai-studio/workload?from=YYYY-MM-DD&to=YYYY-MM-DD` (read only), `PATCH /ai-studio/workload/settings` `{ hoursPerDay }`
(Managing Director). Tests: `supabase/tests/ai_studio_workload_test.sql`, `ai_studio_workload.test.ts`, `ui_ai_studio_workload.test.mjs`,
the "AI Studio Phase 4c" block of `api_integration.test.ts`.

## The backlog without an assignee (AI Studio developer management, Phase 4d; migration 20270414001200)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §9.2; the owner's decision D13 (a).

* **What it is**: a task in the Backlog stage that nobody has yet. A task may be without an assignee **only in Backlog** (a check
  constraint, and a trigger that refuses in words: "Assign the task before it leaves the backlog."; an assigned task can never be left
  without one). It is an ordinary row of `ai_studio_tasks`: no second task list.
* **Who adds** (`ai_studio_backlog_add`): the Managing Director, the Department Head, and a Team Lead on the project or the project's lead.
  The project must be active. The same fields as a new task (type, priority, estimate, deadline, description, the structured fields) and
  the same request key, so a double click or a retry adds one item. Nobody is told: nobody has it yet. History "Added to the backlog, not
  assigned yet."; audit `AI_STUDIO_BACKLOG_ITEM_ADDED`.
* **Who sees and changes an item nobody has**: the same people. **A Team Member does not see the backlog's unassigned items.** Every
  assigned task keeps exactly the answer it had: the SQL test compares the old and the new bodies of `ai_studio_can_see_task`,
  `ai_studio_can_edit_task` and `ai_studio_is_approver` over every person and task.
* **Giving it to a person** (`ai_studio_backlog_assign`): with the rules of a new task, unchanged (who may give whom a task, cross-team,
  on the project). It moves to Assigned; the history, audit (with `fromBacklog`) and notices are those of a new task. Giving an item
  someone already has is a conflict; so is a stale screen (the version it loaded). Reassigning an item nobody has is refused: "Nobody has
  this task yet. Give it from the backlog."
* **Readers**: every list built on `private.ai_studio_task_row` shows the item as "Not assigned". Readers that join the assignee
  themselves (global search, performance, weekly statistics, workload) leave it out: it is nobody's work yet.
* **Screen**: on the project board, "+ Add to the backlog" in the Backlog column (for whom the database allows), "Not assigned" on the
  card with "Give to…" (the people the database offers, from the same picker as a new task), and "Not assigned" in the person filter.
  The task window offers "Give to…" instead of "Reassign" when nobody has the task.

API: `POST /ai-studio/projects/:id/backlog` (201, or 200 with `duplicate` for the same request key), `POST /ai-studio/tasks/:id/assign`
`{ assigneeId, expectedVersion? }`; `GET /ai-studio/projects/:id/board?assignee=NONE`. Before the migration both writes answer that the
backlog is not switched on. Tests: `supabase/tests/ai_studio_backlog_test.sql`, `ai_studio_backlog.test.ts`, `ui_ai_studio_backlog.test.mjs`,
the "AI Studio Phase 4d" block of `api_integration.test.ts`.

## Code review in rounds (AI Studio developer management, Phase 5a; migration 20270414001300)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §15; the owner's decision D4.

* **A round** (`ai_studio_task_reviews`, kind `CODE`): what the assignee submits for review:
  * what was done (at least 10 characters);
  * the repository link, branch, commit and up to 10 pull request links;
  * the files and areas changed, the decisions made and the known limitations.
  * The links are typed by a person and **never checked against GitHub**: the screen says "Entered by …, not verified". Nothing calls GitHub.
* **Who submits:** only the assignee, for a task whose type needs code review (the type rules), from *In development* or *Code review*.
  * From In development the task moves to Code review.
  * A new round supersedes the earlier ones. They stay readable, marked as no longer counting; an earlier approval "no longer applies".
  * A request key means a double click or a retry submits once.
  * The reviewers on the task are told. With none, the person who gave the task and the assignee's Team Lead are told.
* **Who decides:** a reviewer on the task (Phase 2c) or the task's approver (the people who decide its stages), never the assignee nor the person who submitted the round. Only the latest round can be decided, once; a trigger keeps a decided round and what was submitted unchanged.
  * *Approved*: the task goes on to its next stage (Testing, or Ready for release). When the next stage is Done, it waits in Code review for its approver to complete it.
  * *Changes requested* or *Rejected*: back to In development, with comments (at least 3 characters).
  * The assignee is told. History kind `REVIEW`, audit `AI_STUDIO_REVIEW_SUBMITTED` / `AI_STUDIO_REVIEW_DECIDED`.
* **The moves:** for a type that needs code review, the plain move into Code review and out of it to the next stage are replaced by the review.
  * The approver keeps "Send back to development" from Code review.
  * A task that was in Code review before the migration: the assignee submits its first round there.
  * A type whose rule no longer needs review keeps the moves it had. Every other stage answers as before (the SQL test compares the old body over every task).
  * On the board, a drop into or out of Code review says to open the task.
* **Who reads:** whoever may open the task, the people on it included.
* **Screen:** the *Code review* section of the task window: where the review stands, "Submit for code review" (or "Submit a new round") for the assignee, Approve / Request changes / Reject for the reviewer, and the rounds, newest first. Before the migration nothing is shown.

API: `GET /ai-studio/tasks/:id/reviews`, `POST /ai-studio/tasks/:id/reviews` (201, or 200 with `duplicate`), `POST /ai-studio/reviews/:reviewId/decision`
`{ decision, comments?, expectedVersion? }`. Before the migration the reads answer null and the writes say code review is not switched on.
Tests: `supabase/tests/ai_studio_code_review_test.sql`, `ai_studio_code_review.test.ts`, `ui_ai_studio_review.test.mjs`, the "AI Studio Phase 5a"
block of `api_integration.test.ts` (and the 2b block, whose feature now goes through the review).

## Test cases, results and templates (AI Studio developer management, Phase 5b; migration 20270414001400)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §16; the owner's decision D4 (no QA role: a QA reviewer is a person on the task).

* **A test case** (`ai_studio_test_cases`): a title (3 to 200 characters), steps, the expected result and whether it is required. Where it came from
  is kept: written by hand, from a template, or from the task's acceptance criteria. At most 100 cases a task; the same title twice is the same case
  (a double click adds one).
  * **Who writes the plan:** the assignee, the people who may edit the task, and its QA reviewer, while the task is open.
  * A case that was run is **not rewritten**: it stays as it was tested; add a new case instead.
  * **Removing** a case: one never run, by anyone who writes the plan. One that was run, only by the person who gave the task (or anyone who may edit
    it) or the QA reviewer, with a reason. A removed case stays readable, with who removed it and why. Nothing is deleted.
* **A result** (`ai_studio_test_runs`, append-only: a trigger refuses any change or delete): of a case or of a run of the whole task.
  * In progress, Passed, Failed (says what failed), Blocked (says why), or Not applicable (a case only; a required case says why).
  * The environment, the command and suite, the numbers of tests **as typed** (blank is unknown, never 0; passed and failed never add up to more than
    the total), an excerpt of the output as pasted, notes and up to 5 links (http(s) only).
  * **Who records:** the people working on the task (the assignee, the people on it, the QA reviewer).
  * **Labelled by the database, never by the browser:** *Verified by QA* when the person who records it is the task's QA reviewer and not its
    assignee; otherwise *Developer-submitted*. Nothing is checked against GitHub or CI.
  * A case's result is its latest; every earlier result stays in its history. A request key means a retry records once.
  * Failed or Blocked: a `TEST` row in the task's history, and the assignee is told (`AI_STUDIO_TEST_FAILED` / `AI_STUDIO_TEST_BLOCKED`) when someone
    else recorded it. Audit `AI_STUDIO_TEST_RESULT_RECORDED`.
* **Templates** (`ai_studio_test_templates`): the five lists of the brief are seeded (Feature, Bug fix, Database, Security, Infrastructure). Everyone
  in AI Studio reads the ones in use; the Managing Director adds, changes and switches them off (a version number refuses a change made from a stale
  screen). A change applies to the next plan; cases already added stay as they are. Audit `AI_STUDIO_TEST_TEMPLATE_SAVED`.
* **Who reads:** whoever may open the task.
* **Screens:** the *Tests* section of the task window (where the tests stand, the required cases still open, the cases with their latest result and
  history, "Add a case", "From a template", "From the acceptance criteria", "Record a result", and the runs of the whole task); the *Test templates*
  card on Projects. Before the migration nothing is shown.
* **Not in this phase:** evidence files (5c); the QA decision, the completion approval and the definition of done that uses these results (5d).

API: `GET /ai-studio/tasks/:id/tests`; `POST /ai-studio/tasks/:id/test-cases` (201, or 200 with `duplicate`), `…/test-cases/from-template`
`{ templateId }`, `…/test-cases/from-criteria`; `PATCH /ai-studio/test-cases/:caseId`; `POST /ai-studio/test-cases/:caseId/remove` `{ reason? }`;
`POST /ai-studio/tasks/:id/test-runs` (201, or 200 with `duplicate`); `GET` and `POST /ai-studio/test-templates`, `PATCH /ai-studio/test-templates/:templateId`.
Before the migration the reads answer null and the writes say testing is not switched on.
Tests: `supabase/tests/ai_studio_test_cases_test.sql`, `ai_studio_test_cases.test.ts`, `ui_ai_studio_tests.test.mjs`, the "AI Studio Phase 5b" block
of `api_integration.test.ts`.

## Evidence files of a test result (AI Studio developer management, Phase 5c; migration 20270414001500)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §16 ("Files").

* **A file** (`ai_studio_test_evidence_files`) belongs to one recorded result (Phase 5b): a screenshot (PNG, JPEG, WebP) or a PDF, up to 5 MB,
  at most 10 a result. A log is pasted into the result's output (5b), not attached: the server's content check refuses `text/plain` for every
  upload today (see `docs/architecture/ARCHITECTURE_AUDIT.md` §5), and changing it would change the chat and ticket attachments too.
* **Who adds:** only the person who recorded the result, while the task is open. Nobody adds files to someone else's result; the Team Lead and
  the QA reviewer record their own result and attach to that. A file is only ever added: it is never replaced or deleted, like the result.
* **Who reads:** whoever may open the task. Files are private (bucket `ai-studio-evidence`, no public address) and open through a link that works
  for 2 minutes, issued only after the database allowed it.
* **How a file is stored** (the same steps as the payment proofs): the database books the upload (it checks the person, the result, the type and
  the size); the browser sends the file straight to storage with a signed, single-use link; the server then looks at the stored object (it
  exists, its size, its first bytes match its type) before the database marks it ready (audit `AI_STUDIO_TEST_EVIDENCE_ADDED`). A refused or
  abandoned upload is given up and its object removed. At most 10 uploads in progress a person an hour; one left pending for a day is given up.
* **Screen:** under each result in the *Tests* section of the task window, its files (name, size, who added it, when) and, on the reader's own
  results, "Add evidence". The database says which results the reader may add to (`canAddTo`). Before the migration no files are shown.

API: `GET /ai-studio/tasks/:id/test-evidence` (`{ files, canAddTo }`), `POST /ai-studio/test-runs/:runId/evidence` `{ fileName, mimeType, sizeBytes }`
(201, the signed upload), `POST /ai-studio/test-evidence/:fileId/complete`, `POST /ai-studio/test-evidence/:fileId/abort`,
`GET /ai-studio/test-evidence/:fileId/url?action=view|download`. Before the migration the list answers null and the writes say evidence files are
not switched on.
Tests: `supabase/tests/ai_studio_test_evidence_test.sql`, `ai_studio_test_evidence.test.ts`, `ui_ai_studio_evidence.test.mjs`, the "AI Studio
Phase 5c" block of `api_integration.test.ts`.

## QA decision, completion and the definition of done (AI Studio developer management, Phase 5d; migration 20270414001600)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §16.4, §16.5, §9.2 (owner's decision D4: the Team Lead or the Managing Director
approve; a per-task QA reviewer; no new role).

* **The QA decision** (a QA round in `ai_studio_task_reviews`): while a typed task is in Testing, a QA reviewer on the task or its approver,
  never its assignee, records *Approve QA*, *More testing* (it stays in Testing) or *Return to development* (with the failure details; the
  approved code review round is marked as no longer applying). Approval needs at least one recorded result, every required test case's latest
  result Passed or Not applicable, and every acceptance criterion ticked as met (the criteria are stored with the decision). Approved moves the
  task on (Ready for release), or, when Done is next, it waits in Testing for the completion. When a task enters Testing (by a review, a move or
  anything else) its QA reviewers are told.
* **The completion**: at the task's last stage before Done, its assignee asks for it with the implementation summary (started from the latest
  code review summary), whether the documentation was updated, and the known limitations ("none" is an answer). The task's approver (the Team
  Lead who gave it, the assignee's Team Lead, the Department Head, an administrator; never the assignee nor the person who asked) approves it,
  asks for changes (it stays) or returns it to development. For a type without QA the approver ticks the acceptance criteria. A type whose rule
  needs no approver is completed by the request itself, under the same checks (the assignee then ticks the criteria). A newer request supersedes
  the earlier one; a request made before the work went back to development cannot be approved.
* **The definition of done** (`private.ai_studio_done_checks`), for the type's rules: the latest code review round approved since the work last
  went (back) into development; every required test case passed or not applicable; QA approved since then; deployed (Phase 6 adds "verified"
  through the release records); the acceptance criteria all met; the summary, the documentation answer and the limitations given. Approval is
  refused with the list of what is missing. The approver and the time are stored on the round; the history keeps the checks that held.
* **Moves**: Done is never a plain move of a typed task, and Testing is left through the QA decision (the approver keeps "send back to
  development"); every other move is as before. The progress form no longer completes a typed task. A task without a type is unchanged.
* **Screen**: the *Sign-off* section of the task window: where it stands, the definition of done item by item, the QA form, the completion
  form or the approver's form (whichever the database allows the reader), and the QA decisions and completion requests. The board says that a
  card dropped on Done or out of Testing is completed or passed in the task window.

API: `GET /ai-studio/tasks/:id/signoff`, `POST /ai-studio/tasks/:id/qa-decision` `{ decision, comments?, criteria?: boolean[], expectedVersion?,
clientRequestId? }` (201; 200 for the same request again), `POST /ai-studio/tasks/:id/completion` `{ summary, documentationUpdated, limitations,
criteria?, expectedVersion?, clientRequestId? }` (201; 200 again), `POST /ai-studio/completions/:reviewId/decision` `{ decision, comments?,
criteria?, expectedVersion? }`. Before the migration the reader answers null (no section) and the writes say the sign-off is not switched on.
Audit: `AI_STUDIO_QA_DECIDED`, `AI_STUDIO_COMPLETION_REQUESTED`, `AI_STUDIO_COMPLETION_DECIDED`, `AI_STUDIO_TASK_COMPLETED`. Notices:
`AI_STUDIO_QA_REQUESTED`, `AI_STUDIO_QA_DECIDED`, `AI_STUDIO_COMPLETION_REQUESTED`, `AI_STUDIO_COMPLETION_DECIDED`.
Tests: `supabase/tests/ai_studio_signoff_test.sql`, `ai_studio_signoff.test.ts`, `ui_ai_studio_signoff.test.mjs`, the "AI Studio Phase 5d" block of
`api_integration.test.ts` (and the Phase 2b block, which now passes Testing and Done through the sign-off).

## Release records (AI Studio developer management, Phase 6a; migration 20270415001700)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §17 (owner's decision D5: the project's Team Lead approves every release,
Production included; the Managing Director, AI Studio's administrator, may too). Everything is typed in by people: nothing is read from GitHub,
CI or a deployment system.

* **A release** (`ai_studio_releases`): a version (unique in its project, case and spaces ignored), an environment (Development, Testing,
  Staging, Production), notes, a planned date, the person responsible, known limitations and a rollback reference. The Managing Director, the
  Department Head or the project's lead creates and changes it while it is Planned or Approved; a change to an Approved release withdraws the
  approval. The same request key twice makes one release.
* **Its tasks** (`ai_studio_release_items`): a task of the same project whose type needs a release, in Ready for release or Deployed, that
  the person adding it may open, and that is in no other open release of the same environment; at most 100. Removing a task keeps its row
  (who and when). A change to the tasks also withdraws an approval. A reader who may not open a task sees it counted, not named.
* **Its events** (`ai_studio_release_events`, append-only): *Approve* (Planned, with at least one task; the project's lead or an
  administrator), *Deployment started* (Approved or Failed → Deploying), *Deployed* (→ Deployed, at a time in the last 30 days, now when
  blank), *Failed* (with what happened), *Waiting for verification* (stays Deployed), *Verified* (→ Verified) and *Rolled back* (from
  Deploying, Deployed, Failed or Verified, with what happened and where it went back to). They are recorded by whoever may plan the project
  or the person responsible, while that person has an AI Studio role. Each event, creation, change and task added or removed is in the
  history, and every change uses the version check.
* **6a itself moves no task.** What a release does to its tasks is Phase 6b (below).
* **Screen**: the *Releases* panel of a project (the project cards and the management page): the releases with their status, tasks and
  history, the form of a release and the buttons the database allows the reader.

API: `GET /ai-studio/projects/:id/releases`, `POST /ai-studio/releases` `{ projectId, version, environment, notes?, plannedDate?, responsibleId?,
knownLimitations?, rollbackReference?, clientRequestId? }` (201; 200 for the same request again), `PATCH /ai-studio/releases/:id` (the same
without `projectId`, with `expectedVersion`), `POST /ai-studio/releases/:id/items` and `/items/remove` `{ taskId, expectedVersion? }`,
`POST /ai-studio/releases/:id/events` `{ event, note?, deployedAt?, rollbackReference?, expectedVersion?, clientRequestId? }`. Before the
migration the reader answers null (no panel) and the writes say releases are not switched on. Audit: `AI_STUDIO_RELEASE_CREATED`,
`AI_STUDIO_RELEASE_CHANGED`, `AI_STUDIO_RELEASE_RECORDED`. Notices: `AI_STUDIO_RELEASE_RESPONSIBLE`, `AI_STUDIO_RELEASE_APPROVED`,
`AI_STUDIO_RELEASE_PROBLEM` (a failure or a rollback, to the project's lead).
Tests: `supabase/tests/ai_studio_releases_test.sql`, `ai_studio_releases.test.ts`, `ui_ai_studio_releases.test.mjs`, the "AI Studio Phase 6a"
block of `api_integration.test.ts`.

## What a Production release does to its tasks (AI Studio developer management, Phase 6b; migration 20270415001800)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §17 ("Recording 'deployed' moves the release's tasks to DEPLOYED; 'verified'
allows DONE").

* **Deployed**: a **Production** release recorded as deployed marks its tasks that wait in Ready for release as Deployed. Each move is one
  stage line in the task's history (by whoever recorded it, naming the release), on the audit trail, and the assignee is told. A task
  already deployed is left as it is. An attempt, a failure, a verification pending and an approval move nothing.
* **Rolled back**: a Production release rolled back sends back to Ready for release the tasks *it* marked Deployed, unless another
  Production release holding the task still stands deployed or verified. A completed task is not reopened (its approver reopens it, as
  before). The note says what happened.
* **Other environments** (Development, Testing, Staging) move no task: Deployed is the stage before Done, and Done means it is live.
* **The definition of done** of a type that needs a release gains **Release verified**: a Production release holding the task was verified
  since the work last went (back) into development. It says what it waits for (no release yet, the release that waits for its verification,
  a verification from before the work went back).
* **Unchanged**: the approver may still mark a task Deployed by hand (20270414000300); it then still needs a verified Production release
  to be completed.
* **Screen**: the form of *Deployed*, *Verified* and *Rolled back* on a Production release says first what it does to the tasks; the
  *Sign-off* section shows the new line.

Audit: `AI_STUDIO_TASK_STAGE_CHANGED` (with the release). Notice: `AI_STUDIO_TASK_STAGE` ("Deployed: …", "Rolled back: …"). Tests:
`supabase/tests/ai_studio_release_effects_test.sql`, `ai_studio_releases.test.ts`, `ui_ai_studio_releases.test.mjs`, the "AI Studio Phase 6b" block
of `api_integration.test.ts` (the Phase 2b and 5d blocks now complete a task with a verified Production release).

## Cancelled tasks (AI Studio developer management, Phase 8a; migration 20270415002300)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §9.1 and the owner's decision D14 ("Add Cancelled": deleting loses history;
Delete stays for a task created by mistake).

* **Who cancels**: the person who gave the task, the assignee's Team Lead, the Department Head or the Managing Director (the people who may
  change the task), never the assignee alone. A reason is required (3 to 1000 characters). *Cancel task* is in the task window when the
  database says so (`canCancel`).
* **Not cancelled**: a completed task (reopen it first), a task with open subtasks (complete or cancel them first), a task in a release that
  is planned, approved, deploying or failed. A second request with the same key is made once; an old version is refused.
* **What it does**: the task gets the status and the stage *Cancelled*, who cancelled it, when and why; one history line (with the stage it
  had); the audit trail (`AI_STUDIO_TASK_CANCELLED`); a notice to the assignee, the person who gave it (not the canceller) and the assignees of
  tasks that wait for it (`AI_STUDIO_TASK_CANCELLED`).
* **A cancelled task** is not open, overdue, due or waited for, and is left out of every count: Home, the overview, people, projects,
  deadlines, workload and capacity, the weekly figures, AI Studio's performance, a ticket's linked work, the board. The task lists leave it
  out unless the *Cancelled* filter is chosen. Its window shows when, by whom and why. A daily report may still name it on a date before it
  was cancelled. Reports, history and approved records already written are not changed.
* **Nothing on it changes** until it is restored: the database refuses every change of the task and of what hangs off it (history,
  checklist, people, blockers, links, reviews, tests, evidence, release items), whichever function makes it: "This task was cancelled.
  Restore it before changing it." Its window shows what was done and offers nothing but restoring: the task detail turns every action off,
  and (Phase 11) so do the code review, tests and evidence, sign-off and plan sections for what they read (`noActions`).
* **Restore**: the same people, with an optional note; it goes back to the stage it had (a task cancelled when on hold is on hold again).
  Audit `AI_STUDIO_TASK_RESTORED`; notice `AI_STUDIO_TASK_RESTORED`.

API: `POST /ai-studio/tasks/:id/cancel` (`reason`, `expectedVersion`, `clientRequestId`), `POST /ai-studio/tasks/:id/restore` (`note`,
`expectedVersion`); `GET /ai-studio/tasks?status=CANCELLED`. Before the migration is run the screens offer no cancel and the two routes
answer that it is not switched on yet. Tests: `supabase/tests/ai_studio_cancelled_tasks_test.sql`, `ai_studio_cancelled_tasks.test.ts`,
`ui_ai_studio_cancel_task.test.mjs`, the "AI Studio Phase 8a" block of `api_integration.test.ts`.

## The draft scorecard (AI Studio developer management, Phase 8b; migration 20270415002400)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §20 and the owner's decision D7 ("Stored as a draft; the current score keeps
running until the Managing Director activates it").

* **Nothing changes in performance**: performance records, their automatic score and their approval are as before. There is no approval or
  switch-over in this phase.
* **The policy**: in versions (`ai_studio_scorecard_policies`). Version 1 is the brief's weights as a draft: Delivery 25, Implementation quality 25,
  Testing and reliability 20, Ownership 10, Team contribution 10, Documentation and reporting 10. Only the Managing Director changes the
  draft: whole-number weights that add up to 100, the team contribution target per 30 days (default 8), a note; a change made on an old
  revision is refused; every change is audited (`AI_STUDIO_SCORECARD_DRAFT_SAVED`).
* **Side by side**: the *Scorecard (draft)* tab of the performance page (a Team Lead: their members; the Department Head and the Managing
  Director: every Team Member or one Team Lead's). Per Team Member, for a period of up to 93 days (the last 30 by default): the current
  automatic score, the draft's score, the difference, each category, and its evidence:
  * Delivery: tasks completed in the period with a deadline, completed on or before it.
  * Implementation quality: code reviews approved in the period, approved in the first round; tasks completed in the period, never reopened.
  * Testing and reliability: QA approvals in the period, in the first round.
  * Ownership: requested changes (code review or QA) in the period followed by a new round.
  * Team contribution: reviews and QA decisions for others and other people's tasks worked on, against the target, at most 100.
  * Documentation and reporting: the daily reports approved and the reporting consistency (the current score's own figures).
* **Fairness**: a category without data is *No data*, left out and the others re-weighted, never counted as zero. Cancelled tasks are left
  out. No activity tracking, commit counts or lines of code. The screen says the scores inform reviews and do not set pay or discipline.
* **Not shown to Team Members** (their own approved records are D12, Phase 8c).

API: `GET /ai-studio/scorecard`, `PATCH /ai-studio/scorecard/draft` (`weights`, `teamTarget`, `note`, `expectedRevision`), `GET
/ai-studio/scorecard/preview?from&to&leadId`. Before the migration is run the tab says it is not switched on yet. Tests:
`supabase/tests/ai_studio_scorecard_draft_test.sql`, `ai_studio_scorecard_draft.test.ts`, `ui_ai_studio_scorecard.test.mjs`, the "AI Studio
Phase 8b" block of `api_integration.test.ts`.

## My Performance (AI Studio developer management, Phase 8c; migration 20270415002500)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §20 point 5 and the owner's decision D12 ("AI Studio members see their own
approved records, acknowledge or ask for a correction; other departments unchanged").

* **Who**: AI Studio's Team Members only (since 20270213000100 nobody reads their own performance record; that stays so for every other
  department and for Team Leads). *My Performance* is in the Team Member's menu.
* **What they see**: their own records once **approved** (not pending, not returned): the period, the score, the rating, the reviewer's
  remarks, who approved it and when, and the figures the score came from ("no data" where nothing was recorded).
* **Their answer**: *Acknowledge*, or *Ask for a correction* with remarks (10 to 2000 characters). One answer per version of the record; the
  same answer again is done once. When the reviewer changes the record afterwards (a new version), they are asked again.
* **What it does**: a line in the record's history (*Acknowledged by the employee*, *Correction asked for by the employee*, shown on the
  reviewers' Performance page), the audit trail (`AI_STUDIO_PERFORMANCE_ACKNOWLEDGED`, `AI_STUDIO_PERFORMANCE_CORRECTION_REQUESTED`), and for
  a correction a notice to the reviewer (`REPORT_PERFORMANCE_CORRECTION_ASKED`). The reviewer corrects the record with the existing functions
  (update the evaluation; the Managing Director reopens it); this changes nobody's score, rating or approval by itself.

API: `GET /ai-studio/my-performance`, `POST /ai-studio/my-performance/:id/answer` (`decision`, `remarks`, `version`). Before the migration is
run the page says it is not switched on yet. Tests: `supabase/tests/ai_studio_my_performance_test.sql`, `ai_studio_my_performance.test.ts`,
`ui_ai_studio_my_performance.test.mjs`, the "AI Studio Phase 8c" block of `api_integration.test.ts`; `e2e/ai-studio.e2e.mjs` expects the new
menu entry.

## The Engineering Command Centre (AI Studio developer management, Phase 9a; migration 20270415002600)

Plan: `docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md` §24 and the owner's decision D8 ("the Managing Director sees counts only" of
tickets).

* **Who**: the Managing Director (and a Department Head of AI Studio, should there be one). It is the first entry of the AI Studio workspace
  and the page it opens on; the Overview stays the next entry. Team Leads, Team Members and other departments are refused by the database.
* **The numbers** (one call, `ai_studio_command_centre()`): active projects (and on hold); open tasks, by stage, overdue, blocked, on hold,
  without an assignee; tickets **as numbers only** (open, urgent, not triaged, past the reply target, escalated; the same figures as the
  reply-target card, never a title or a reference, D8); what waits for a decision (code reviews, completion approvals, Production releases,
  daily reports for the final approval); this week (done, due and done of those due, milestones) and the completed tasks of the last six weeks.
* **Needs attention** (seven lists, each opened on its own, 20 at a time with *Show more*, `ai_studio_attention(kind, offset, limit)`):
  overdue High and Urgent tasks; tasks blocked for more than 2 working days (a blocker raised before then and not resolved); code reviews
  and completion approvals waiting more than a working day; tasks in Testing for more than a working day; Production releases still
  Planned (waiting for their approval, D5); daily reports returned and not sent again; people whose estimated work due in the next two
  weeks is more than their working hours (the workload rule of Phase 4c). Working days follow the office calendar. Cancelled tasks are in
  none of them. **Every count is the size of its list**: both read the same database function with the same kind (tested list by list,
  page by page). A task opens the task; a release opens its project's releases; a report opens the report; a person over capacity shows the
  figures (nothing to open).
* Nothing is written; reading it is not audited (no ticket content is read).

API: `GET /ai-studio/command-centre`, `GET /ai-studio/command-centre/attention?kind&offset&limit`. Before the migration is run the page says
it is not switched on yet. Tests: `supabase/tests/ai_studio_command_centre_test.sql`, `ai_studio_command_centre.test.ts`,
`ui_ai_studio_command_centre.test.mjs`, the "AI Studio Phase 9a" block of `api_integration.test.ts`; `e2e/ai-studio.e2e.mjs` expects the
workspace to open on the command centre.

**Project and person views (Phase 9b; migration 20270415002700).** From the command centre's *Projects and people* card (any project, any
Team Lead or Team Member of AI Studio), or from a person in the *Over capacity* list:

* **A project** (`ai_studio_project_view`): status, code, owner, lead, dates, objective, documentation and repository links; its people; open
  tasks by stage (cancelled ones counted apart), overdue, blocked, waiting on another task; the first 10 overdue and blocked tasks (each opens
  the task); milestones (a late one marked); the last 5 releases; its tickets as **numbers only** (open, urgent; D8).
* **A person** (`ai_studio_person_view`, AI Studio only: anyone else is "not found"): role, Team Lead, projects; open tasks by stage, overdue,
  on hold, blocked, the first 10 open ones; the last 30 days in numbers (tasks completed, code reviews and QA decisions made, blockers raised,
  ticket progress updates as a **count**, daily reports by status, weekly reports for a Team Lead); what waits for them (code reviews where
  they are the named reviewer, daily reports to review); capacity for the next two weeks; their last 6 approved performance records.
  Attendance stays on the Attendance page.
* The Managing Director (and a Department Head) only; read only. API: `GET /ai-studio/command-centre/projects/:id`,
  `GET /ai-studio/command-centre/people/:id`. Tests: `supabase/tests/ai_studio_views_test.sql`, the 9b checks of
  `ai_studio_command_centre.test.ts` and `ui_ai_studio_command_centre.test.mjs`, the "AI Studio Phase 9b" block of `api_integration.test.ts`.

**Prompt and handover (Phase 10a; migration 20270415002800; plan §25).** In the task window, the people working on an open task (the
assignee, a contributor, a reviewer: `canWorkOn`) see *Working with an AI agent*:

* **Prompt from this task**: a starting prompt for an AI coding agent, made in the browser from what the window shows (key, title, project,
  type, priority, stage, due date, objective, description, acceptance criteria, the technical sections, checklist, open blockers, links). It
  tells the agent to follow the repository's `CLAUDE.md` and `AGENTS.md`, to keep secrets and customer data out, to report real test results
  and to end with a handover; it says the person stays responsible for what is merged. Editable, copied with a button. **No AI service is
  called and nothing is sent to the server.**
* **Leave a handover** (`ai_studio_task_handover`): a summary (10–2000 characters) and the exact next step (3–1000) are required; the AI tool
  used, the plan, done, pending, files changed, decisions, tests, blockers (each at most 2000) and up to 10 http(s) links are optional. Any
  other field is refused, so a private reasoning transcript cannot be stored. It becomes a `HANDOVER` entry of the task's history (the summary
  as its note, the fields shown under it), counts as work of the day for the daily report, and tells the assignee when someone else left it.
  One request key per form: a retry saves it once. Refused for a completed or cancelled task and for anyone not working on it.
* API: `POST /ai-studio/tasks/:id/handover`. Tests: `supabase/tests/ai_studio_handover_test.sql`, `ai_studio_handover.test.ts`,
  `ui_ai_studio_handover.test.mjs`, the "AI Studio Phase 10a" block of `api_integration.test.ts`.

**Knowledge base and learnings (Phase 10b; migration 20270415002900; plan §26).** A *Knowledge Base* page for every AI Studio role (the
Managing Director's workspace, the Department Head's, Team Lead's and Team Member's dashboards; address `/ai-studio/dashboard/<id>/knowledge`):

* **Documents** (`ai_studio_kb_links`): links, **not copies**. Each is a web address (http or https) or a path in the repository, never both;
  a path opens the file on GitHub (`https://github.com/aistudio-hash/AI-CRM/blob/main/<path>`) as a plain link, with no GitHub API call. A
  category (the thirteen of the plan), an optional project and description. Seeded with the canonical documents (`AGENTS.md`, `CLAUDE.md`, the
  `docs/engineering/` guides, the ADRs, the architecture audit, this document, the plan, the testing environment, the role matrix). Searched
  (title, description, path, address) and filtered by category on the server, 30 at a time.
* **Learnings** (`ai_studio_learnings`): title, problem and solution required; root cause, files, decisions, lessons, prevention, tests,
  known limitations optional (each at most 4000 characters); on a task (it takes the task's project) or a project or neither. In the task
  window of a done Large / Complex task or bug fix, *Write down what was learned* is offered (never required); a done task shows its learnings.
  One request key per form; a change carries the version (a stale one is refused).
* **Who:** an entry without a project is read by everyone in AI Studio; one with a project by the people who see that project (members, its
  lead, its assignees, the Department Head, the Managing Director). Anyone in AI Studio adds; the author changes or removes their own, a Team
  Lead, the Department Head or the Managing Director any (a seeded link: only they). Removing archives; nothing is deleted. Another
  department is refused.
* **In the CRM's search (Phase 10c; migration 20270415003000).** Ctrl / Cmd + K finds the knowledge base's documents (by title, description,
  path or address) and learnings (by title, problem, solution, lessons or task key) for the people who may read them, with the same rules
  (`private.search_ai_studio_knowledge`; nothing archived; a project's entry only for those who see the project; nothing for another
  department). They are the last two groups, after every earlier one. A result is a kind and an id only: a document opens the Knowledge Base
  on that one document (read again by its id, so the server checks it again; *Show all documents* goes back to the list), a learning opens
  on the Learnings tab with its window open. One that is gone says so. Tests: `ai_studio_knowledge_search_test.sql`,
  `ai_studio_knowledge_search.test.ts`, `ui_ai_studio_knowledge_search.test.mjs`, the "AI Studio Phase 10c" block of `api_integration.test.ts`.
* API: `GET/POST /ai-studio/knowledge/links`, `PATCH /ai-studio/knowledge/links/:id`, `POST /ai-studio/knowledge/links/:id/archive`,
  `GET/POST /ai-studio/knowledge/learnings`, `GET/PATCH /ai-studio/knowledge/learnings/:id`, `POST /ai-studio/knowledge/learnings/:id/archive`.
  Tests: `supabase/tests/ai_studio_knowledge_test.sql`, `ai_studio_knowledge.test.ts`, `ui_ai_studio_knowledge.test.mjs`, the "AI Studio
  Phase 10b" block of `api_integration.test.ts`.

## Screen widths and the cancelled task's window (AI Studio developer management, Phase 11)

* **Every page of every role, at every width of the plan (§28).** `ui_ai_studio_widths.test.mjs` opens each page of the AI Studio menus of the
  Department Head, the Team Lead, the Team Member and the Managing Director's workspace, in the real dashboards, at 1280, 768, 430, 390, 360
  and 320 px: the page opens, nothing is wider than the screen and there is no script error (when something is too wide it names the
  innermost element that sticks out). The API answers empty lists or "not found", so what is measured is the shell, the menus, the titles,
  the filters, the empty states and the error banners; each page's own browser test covers its full data. Found and fixed: the status filter
  of the Managing Director's *Weekly Reports* was 12 px wider than a 320 px screen (its longest choice set its width).
* **A cancelled task's sections** (code review, tests and evidence, sign-off, plan) show what was done and offer no button; before, they
  offered buttons the database then refused. Nothing changed in the database.

## Who sees which task, worked out once per call (AI Studio developer management, Phase 11b; migration 20270415003100)

The task lists (My Tasks, ongoing, Team tasks), the overview, the project list and AI Studio's part of global search used to check
`private.ai_studio_can_see_task` row by row. At 50,000 tasks that took up to 15 seconds for a Team Lead (register entry AS-14).
`private.ai_studio_task_scope()` now answers once per call: the caller's role and, for a Team Lead, the members they directly lead and the
projects whose backlog they see. Each function compares the task's columns with that. **The rule is unchanged** and who sees what is the
same; `ai_studio_can_see_task` stays for the places that check one task. The previous bodies are kept and compared in
`supabase/tests/ai_studio_task_visibility_fast_test.sql`. The numbers are in `docs/architecture/PERFORMANCE_BASELINE.md` §3.7.


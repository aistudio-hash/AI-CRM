# AI Studio Developer Management System: Phase 0 audit and plan

Status: **Phase 0 (read-only audit and plan). Nothing is built yet.** Written 6 December 2026 from the code on `staging`
(`8140592`) and every migration up to `20270409000100`. Where an older document disagrees with the code, the code is quoted.

What this is: the plan for turning the existing AI Studio department (projects, tasks, daily reports) and the existing Developer Bugs
module ("Raise an Issue to Developer Team") into one developer-management system: task IDs, a development lifecycle, tickets linked to
tasks, a Kanban and sprint board, manual code review and QA, release tracking, reports, fair performance and management dashboards. It
stays inside the CRM, on the same tables where they fit.

**Out of scope (owner's instruction):** GitHub API, webhooks, GitHub Actions or CI monitoring, self-hosted runners, automated deployment
tracking, any change to `.github/workflows/`, branch protection or repository settings. Pull request links, review results, test results
and deployments are **typed in by people** and labelled as such.

How to read it: §1 is the decision list (what the owner must approve). §2 to §4 are the audit. §5 onwards is the design, numbered to match
the 27 deliverables of the brief (index in §32). Progress is tracked in §33 and in `docs/architecture/IMPLEMENTATION_PROGRESS.md`.

Statement kinds, as in `docs/engineering/README.md`: **[verified]** read in the code; **[proposal]** this plan's recommendation;
**[decision needed]** only the owner can settle it; **[known limit]**.

---

## 1. Decisions for the owner (please answer before Phase 2 starts)

Each has a recommendation. Phase 1 (§30) can start before they are answered: it changes navigation and adds no new rules.

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| D1 | **Daily report approval chain.** The brief says Developer → Team Lead → Managing Director. Since migration `20270308000100_report_hierarchy.sql` the code does **Team Member → Team Lead (final) → sent to HR's named viewers**; the Managing Director decides only reports with no Team Lead and Team Leads' own reports, and receives the Team Lead's **weekly** report | (a) keep the current chain; (b) restore a Managing Director step after the Team Lead | **(a) keep.** It was an owner decision three months ago, and the Managing Director already sees the weekly report and every daily report read-only. Restoring the step brings back a daily approval queue for one person |
| D2 | **Development stages** | (a) the nine stages of the brief as a new `dev_stage` field next to the existing `status` (§9); (b) replace `status` | **(a).** `status` (ASSIGNED / IN_PROGRESS / ON_HOLD / COMPLETED) is read by the daily report, performance, search, overview, weekly report and HR views. A separate stage field with a fixed mapping changes none of them |
| D3 | **Which stages each task type needs** (code review, QA, deployment) | the table in §9.4, editable later by the Managing Director | Approve §9.4 as the starting rules |
| D4 | **Who verifies and approves completion** | (a) the project's Team Lead, or the Managing Director; (b) a new QA role | **(a), plus a per-task "QA reviewer"** who can be any active AI Studio person except the implementer. No new stored role (§16.4) |
| D5 | **Release approval** | who may mark a release approved for Production | **Managing Director for Production; the project's Team Lead for Development / Testing / Staging** |
| D6 | **Ticket SLA targets** | the brief's table (Critical 15 min … Feature 2 working days) | Approve as **response targets only**, measured in office working hours (§12.4). Resolution targets left empty until three months of data exist. Critical coverage hours: **10:00 to 19:00 IST working days** unless told otherwise |
| D7 | **Performance weights** (25/25/20/10/10/10) | approve, change, or keep the current automatic score | Store as a **draft policy**; keep the current automatic score (§20) until approved. Approve only after one month of running both side by side |
| D8 | **Managing Director access to bug / ticket details.** Today the Super Admin is **blocked** from every bug (`private.is_developer` excludes `SUPER_ADMIN`; tests assert it) | (a) keep blocked, show counts only; (b) metadata only: reference, title, project, category, priority, status, SLA, primary contact, dates; never internal comments, work log or attachments; (c) full | **(b), audited on every open, switchable off in a setting.** The attention queue (§24) needs titles. (c) is not recommended |
| D9 | **Security tickets** | (a) as today (all developers see every bug); (b) category `SECURITY` visible only to the developer team lead and developers the lead names | **(b)** |
| D10 | **"Team Lead" of tickets.** Bugs have their own lead (`dev_team_members.is_lead`, today one person) who is not necessarily an AI Studio `TEAM_HEAD` | (a) keep the developer-team lead as the triage lead; (b) make every AI Studio Team Lead a triager | **(a)**, and let the developer-team lead name extra triagers later if needed |
| D11 | **Ticket IDs.** The brief shows `TKT-1042`. Bugs already have `BUG-YYYY-NNNNN`; `TKT-NNNNNN` is already used by **client support tickets** | (a) keep `BUG-…`; (b) new `TKT-…` | **(a).** A second `TKT-` series would collide with client tickets in search and in people's heads |
| D12 | **"My Performance" for developers.** Since `20270213000100` members cannot see their own performance (deliberately removed in every department) | (a) keep hidden; (b) members see their own **approved** records and acknowledge them | **(b) for AI Studio only**, because the brief asks for employee acknowledgement and correction requests (§20.6) |
| D13 | **Backlog items without an assignee.** `ai_studio_tasks.assignee_id` is `NOT NULL` | (a) allow an empty assignee only in stage Backlog; (b) Backlog items assigned to the Team Lead | **(a)**, done in Phase 4 with every function that reads `assignee_id` re-tested |
| D14 | **Cancelled tasks** | (a) new status `CANCELLED` (excluded from performance, reports and counts); (b) delete as today | **(a)**: deleting loses history. Delete stays for tasks created by mistake |
| D15 | **Who approves an AI Studio Team Lead's performance** (problem AS-13: today nobody can) | (a) the Managing Director, as for daily reports with no Team Lead; (b) leave as is | **(a)** |

### 1.1 The owner's answers (6 December 2026)

| # | Answer | Effect on this plan |
| --- | --- | --- |
| D1 | **Keep the current chain** (Team Lead final → HR; Managing Director for no-lead and Team Lead reports, plus weekly) | §19 unchanged |
| D2 | **New stage field beside the status** | §9 as written |
| D3 | **The proposed table** (§9.4) | as written |
| D4 | **Team Lead / Managing Director approve; a per-task QA reviewer** (no new role) | §16.4 as written |
| D5 | **The project's Team Lead approves every release, Production included** (the Managing Director, as AI Studio's administrator, may too) | §17, §18 |
| D6 | **Approved: response targets in office hours 10:00-19:00 IST on working days**, waiting for the reporter excluded, no resolution targets yet | §12.4 |
| D7 | **Stored as a draft; the current score keeps running** until the Managing Director activates it | §20 |
| D8 | **Counts only.** The Managing Director keeps no access to ticket contents: the command centre and the attention queue show numbers (open, critical, untriaged, over SLA), never titles or references | §5.1, §12.4, §18, §24 |
| D9 | **All developers, as today.** `SECURITY` is a category with no extra restriction | §12.1 |
| D10 | **The developer-team lead triages** | §12.3 |
| D11 | **Keep `BUG-YYYY-NNNNN`** | as written |
| D12 | **AI Studio members see their own approved records**, acknowledge or ask for a correction; other departments unchanged | §20 |
| D13 | **An empty assignee is allowed only in Backlog** | §9.2 |
| D14 | **Add Cancelled** | §9.1 |
| D15 | **The Managing Director approves AI Studio Team Lead performance records** | AS-13, fixed in Phase 1a |
| AS-12 | **Keep** (authors may edit and resubmit approved or rejected reports) | no change |
| Projects | **Codes for the three existing projects only**; new projects are created in the screen | §7.1 |
| Pull requests | **Stacked**: one branch per phase (`claude/ai-studio-…`), each started from the previous phase's branch, each pull request into `staging`, merged in order | §30 |

---

## 2. What exists today (inventory) [verified]

### 2.1 AI Studio department

Docs: `docs/AI_STUDIO.md`, `AI_STUDIO_CROSS_TEAM.md`, `AI_STUDIO_DAILY_REPORTS.md`, `AI_STUDIO_HR_PERFORMANCE.md`, `REPORTING_HIERARCHY.md`,
`TASK_DELETION.md`. Nineteen migrations from `20270105000100_ai_studio.sql` to `20270401000100_daily_report_direct_visibility.sql`.

**People and roles.** `private.ai_studio_role()` returns `ADMIN` (the Super Admin, shown as Managing Director, who acts as the department
head), `HEAD` (an optional Department Head, none exists), `LEAD` (`TEAM_HEAD`), `MEMBER` (`TEAM_MEMBER`); anyone else gets nothing. A member
belongs to one Team Lead through `profiles.manager_id` (`private.direct_lead_of`, no "sole lead" fallback in AI Studio). Members may exist
without a lead; their reports go straight to the Managing Director.

**Tables** (RLS on, no grants to `anon` / `authenticated`, all access through `security definer` functions):

| Table | Holds |
| --- | --- |
| `ai_studio_projects` | name (unique, case-insensitive), description, status `ACTIVE / ON_HOLD / COMPLETED / ARCHIVED`, `deadline_at`. Seeded: AI CRM, AI Website, AIQR. **No code, owner, lead, dates, priority, repository** |
| `ai_studio_project_members` | (project, person). No project role |
| `ai_studio_tasks` | project, title, description, priority `LOW / MEDIUM / HIGH / URGENT`, `assignee_id` (one, required), `assigned_by`, `due_date`, status `ASSIGNED / IN_PROGRESS / ON_HOLD / COMPLETED`, progress 0-100, started / completed / last update, completion note, `attachments` (up to 5 http(s) links), cross-team fields `assignment_type`, `owner_lead_id`, `assignee_lead_id`, `assignee_team_id` |
| `ai_studio_task_updates` | the task history: kind `ASSIGNED / PROGRESS / EDITED`, status, progress, note, links snapshot, `details` (field from/to). **Write-once** (a trigger refuses updates) |
| `ai_studio_daily_reports` (+ `_report_tasks`, `_report_task_updates`, `_report_events`, `_report_hr_sends`) | one consolidated report per person per day that **references** the task history entries of that day; statuses `DRAFT, PENDING_TL_APPROVAL, RETURNED_BY_TL, REJECTED_BY_TL, PENDING_DH_APPROVAL, RETURNED_BY_DH, APPROVED`; full event history; revisions in `daily_report_revisions` |
| `ai_studio_weekly_reports` (+ events) | one per Team Lead per ISO week, to the Managing Director: `DRAFT / SUBMITTED / RETURNED / ACKNOWLEDGED`, frozen stats |
| `ai_studio_hr_viewers` | HR staff named by the Managing Director who receive approved reports |

**Rules worth keeping:**
- Task visibility (`private.ai_studio_can_see_task`): Admin / Head all; Lead: tasks they gave, their own, their direct members'; Member: own.
- Editing (`private.ai_studio_can_edit_task`): not once completed; Admin / Head; the giving Team Lead; the member's own lead only for
  same-team tasks.
- **Only the assignee records progress** (`ai_studio_task_update`); COMPLETED is terminal (no reopen); progress < 100 until completed.
- Cross-team: a Team Lead on a project may give its tasks to another team's member; the member's own lead sees but cannot edit.
- Deletion: hard delete with an audited snapshot (`ai_studio_task_delete`), never of a task assigned to oneself.
- Daily report submit checks the update ids the person saw (`409` if the tasks changed), one report per day (unique index), approval by the
  report's own Team Lead only, word limits (`report_word_limits`).
- Performance: `perf2_member_ai` / `perf2_lead_ai` compute counts and a score with **weights hard-coded in SQL** (member: completion 35,
  progress 15, on time 20, reports approved 15, consistency 15). Records in `performance_records` (PENDING → APPROVED / RETURNED, rating 1-5,
  remarks, append-only history). Members cannot see their own.
- Search: `global_search` returns AI Studio tasks, projects and reports (no key search).

**API:** 43 routes under `/api/v1/ai-studio/...` (`server/routes.ts:428-497`) → `aiStudioController` → `AiStudioService` (Zod, `shared/validation.ts:3373-3598`)
→ `AiStudioRepository` → one RPC each. Previous-report routes go through `PreviousReportRepository`.

**Screens** (`src/components/ai-studio/`, 17 files, 3,040 lines): `AiStudioDashboard` (Head / Lead / Member, one URL segment per page),
`AiStudioWorkspace` (the Managing Director's workspace inside the Super Admin dashboard), overview with the deadline clock, projects,
tasks (`TaskDialog`, `AssignTaskDialog`, `AssigneePicker` with workload), daily, previous and weekly reports, people, team management.

**Tests:** six SQL files (`ai_studio_*_test.sql`), four unit files, three `ui_ai_studio_*.test.mjs` browser tests, two e2e flows
(`run-ai-studio.sh`, `run-ai-studio-cross-team.sh`), and AI Studio blocks in `api_integration.test.ts`.

### 2.2 Developer Bugs ("Raise an Issue to Developer Team")

Doc: `docs/BUG_SHARED_TRACKING.md` (and `EMPLOYEE_ISSUES.md` for the HR side). Seven migrations, latest `20270312000400_bug_shared_tracking.sql`.

- **One table for every technical report:** `dev_bugs`, reference `BUG-YYYY-NNNNN`, reporter snapshot (name, department, designation),
  title, description, steps, category `BUG / FEATURE_REQUEST / ACCESS_LOGIN / DATA_ISSUE / PERFORMANCE / OTHER`, priority
  `LOW / MEDIUM / HIGH / URGENT`, status `PENDING (Open) / UNDER_REVIEW / IN_PROGRESS / TESTING / NEEDS_INFO / RESOLVED / REJECTED / CLOSED`,
  progress, `version`, optional primary contact (`assigned_to`), `source` (employee, HR report, HR escalation, Dashboard Explorer),
  `client_request_id` (idempotent submit). 20 reports per person per day.
- `dev_bug_events` is append-only: `SUBMITTED, ASSIGNED, STATUS, COMMENT, MESSAGE, PROGRESS`, each `ALL` (reporter sees) or `DEV` (internal).
  Contributors are **derived** from it (`private.dev_bug_contributors`), never stored.
- Screenshots and files: `employee_issue_attachments` (private bucket, 5 MB, PNG / JPEG / WEBP / PDF / TXT / CSV / DOCX / XLSX, signed
  single-use upload, content signature checked, 120 s download links, downloads audited).
- **Who sees a bug:** the reporter (own, without the internal work log and comments) and the developer team (`dev_team_members`, kept by the
  Super Admin; today three people). **The Super Admin is excluded** from every bug function.
- Concurrency: row lock, `expectedVersion` → `CONFLICT`, `clientRequestId` per progress update.
- Form: `src/components/issues/BugReport.tsx` (`BugReportSection`) inside `RaiseIssuePage`, mounted in 13 dashboards including AI Studio
  and HR. Fields: title, category, priority, description, steps, up to 5 files (HR adds affected department / employee). **No project,
  module, device, browser, environment, expected / actual behaviour, business impact.**
- Developer screen: `src/components/bugs/BugsPage.tsx`, a shell overlay that appears in any dashboard for developers.
- **Not present:** link to AI Studio tasks, triage step, duplicates, SLA, project / application, severity, edit of priority after submit.

### 2.3 Separate systems that are not reused for this

- `support_tickets` (`TKT-NNNNNN`): **client** support tickets with a customer, own SLA and escalation. Not for internal developer tickets.
- `work_tasks` / `work_task_updates` (Task Management v2, work update requests): the Department Head → Team Lead → Team Member tasks of
  the other departments. AI Studio tasks are deliberately separate (`docs/AI_STUDIO.md`). Neither is merged into the other.
- `employee_issues`: "Raise an Issue to HR". HR can escalate one into a linked `dev_bugs` row (kept as is).

### 2.4 Shared infrastructure that the new work reuses

| Need | Existing piece |
| --- | --- |
| Notifications | `private.notify` / `private.notify_once` with a `dedupeKey` (unique index `notifications_dedupe_key`); categories by type regex in `src/lib/notifications/notificationCategory.ts` (guard test `notification_category.test.ts`); opening by `entity_type` in `src/components/issues/issueEvents.ts` |
| Push | `notification_deliveries` outbox (new `kind` needs a check-constraint migration) |
| Scheduled work | the Worker's 5-minute tick (`/internal/attendance/reminders` → `runScheduledNotifications`) and the twice-daily dispatch; pattern in `docs/engineering/CODE_PATTERNS.md` §2.7: an idempotent `public.<x>_run(p_now)` for `service_role` with dedupe keys |
| Audit | `private.write_audit` → `audit_logs` (protected from update / delete); `private.tg_append_only()` for history tables |
| Uploads | `StorageRepository.createUploadTarget / inspectFile`, `matchesSignature`, `TicketFiles` component; reference flow `PaymentProofService` |
| Settings | singleton settings rows (e.g. `report_settings`), per-department defaults (`ticket_sla_settings`), `crm_settings` key / value |
| Working days | `office_holidays`, `private.office_working_day(day)`, `attendance_settings` (reminder times 10:00 / 19:00, days Mon-Sat) |
| Leave | `leave_requests` (approved leave for capacity) |
| Search | `global_search` sections + `CommandPalette` kinds (4 steps, `docs/GLOBAL_SEARCH_ARCHITECTURE.md`) |
| UI | `DashboardShell`, `BottomSheet`, `SideDrawer`, `headParts` cards and tabs, `lazyPage`, `useLatestRequest`, `sharedLoad`; the client portal's 5-tab bottom bar (`src/client/ClientApp.tsx`, `.cd-tabbar`) is the only bottom bar in the app |

---

## 3. Problems found during the audit (not fixed in Phase 0)

None is a security emergency. Proposed for one small "audit fixes" pull request (Phase 1a, §30) unless noted.

| ID | Finding | Evidence | Proposed fix |
| --- | --- | --- | --- |
| AS-01 | The **reporter's** bug list returns developer names (`contributors`, `lastUpdateBy`): `bug_my_list` uses `private.dev_bug_row`, which since `20270312000400` always adds them, although the comment says the reporter's list never shows them. The screen does not display them | `20270312000400_bug_shared_tracking.sql:136-138`; `20270128000200…:277` | Reporter list without those two fields |
| AS-02 | `bug_my_list` refuses the `TESTING` filter that Zod allows | `20270128000200…:274`; `shared/validation.ts:3800` | Accept `TESTING` |
| AS-03 | `bug_dev_comment` is not audited and does not bump `version` (the comment says it does) | `20270312000400…:460-476` | Audit `DEV_BUG_COMMENTED`; bump version |
| AS-04 | `bug_dev_set_status` passes no expected version, so the quick status change can overwrite another developer's change | `20270312000400…:307-332` | Accept and pass `expectedVersion` |
| AS-05 | Legacy `public.bug_submit` is still granted to `authenticated` and skips category and priority | `20270122000300…:208` | Revoke (no caller in the app; check first) |
| AS-06 | AI Studio: `ai_studio_task_assign` and `ai_studio_task_update` have no idempotency key: a double click creates two tasks or two progress entries; progress updates are not audited | `20270221000100…:145`, `20270105000100…:713` | `clientRequestId` (Phase 2a): **done for creating a task** (`ai_studio_task_create`); a stage move answers a repeated request key once (Phase 2b, `ai_studio_task_move`); a repeated *Update progress* and its audit remain open (Phase 2c, richer progress updates) |
| AS-07 | AI Studio notifications use plain `private.notify` (no dedupe) | all AI Studio migrations | `notify_once` with keys for new events; leave old events alone |
| AS-08 | The e2e test `run-ai-studio.sh` asserts text that changed in the 5 December redesign ("Back to Super Admin", the first five menu labels, identical Lead / Member menus) and will fail | `supabase/tests/e2e/ai-studio.e2e.mjs:~242` | **Partly done in 1b**: menus, My Tasks and the Managing Director button updated. Still failing (seen 2026-12-06): its daily report steps use the one-task form that `20270312000100` replaced; a rewrite of that half is open |
| AS-09 | Stale text: `DevTeamPanel.tsx:33` describes the old single-assignee rule; `DevBugSource` in `shared/contracts.ts` lacks `DASHBOARD_EXPLORER` | | Text fixes |
| AS-10 | Document drift: `docs/AI_STUDIO.md` still describes Team Lead → Super Admin approval (now Team Lead final → HR); `AI_STUDIO_DAILY_REPORTS.md` says consolidated reports are not counted in performance (`performance_member_work` in `20270221000100` counts them) | | Correct both docs in Phase 1 |
| AS-11 | AI Studio pages are imported statically (not `lazyPage`), and the Managing Director's workspace shows the Wallet entry that the Super Admin dashboard hides | `AiStudioDashboard.tsx:17-21`, `AiStudioWorkspace.tsx` | Phase 1 |
| AS-12 | `report_edit_resubmit` lets an author edit and resubmit an **approved** or **rejected** daily report (snapshot kept, approvals cleared). This looks intended by `DAILY_REPORT_PREVIOUS_REPORTS.md` but is worth confirming | `20270326000100…:663` | Confirm with the owner; no change proposed |
| AS-13 | **Nobody can decide an AI Studio Team Lead's performance record.** `private.perf2_can_decide` lets only a Department Head covering the department decide a `TEAM_HEAD` record; AI Studio has no Department Head and the Super Admin only reads. Found by reading the code (not reproduced) | `20270209000100_task_daily_reports_performance.sql:155-160` (not redefined later); `docs/TASK_DAILY_REPORTS_PERFORMANCE.md:76` | Let the AI Studio `ADMIN` (Managing Director) decide AI Studio Team Lead records, as for daily reports. Needs the owner's yes (it is a permission change); Phase 8 or earlier |

---

## 4. Gap analysis (brief → what exists → what to do)

Legend: **Done** exists and is kept; **Partial** exists, needs extending; **New** nothing exists.

| Brief § | Capability | State | Plan |
| --- | --- | --- | --- |
| 4 | Unified developer workspace, 12-item sidebar | Partial: menu of 6-9 items, no My Tasks / Tickets / Board / QA / Releases / KB / My Performance pages | §5 |
| 5 | Action-oriented home page | Partial: overview counts + deadline clock | §5.2, one `ai_studio_home()` call |
| 6 | Project codes, owner, lead, dates, priority, repository links, docs | Partial: name, description, status, deadline, members | §7: add columns, no new table |
| 7 | Project statuses incl. Planning; honest progress | Partial: no Planning; progress = task average | Add `PLANNING`; estimate-weighted progress with "insufficient estimates" (§7.3) |
| 8 | Milestones | New | `ai_studio_milestones` (§7.4) |
| 9-10 | Structured task fields, task types | New (title / description only) | Columns on `ai_studio_tasks` + one `jsonb` for technical sections (§8.2) |
| 11 | Human-readable task IDs | New | `CRM-0142` from a per-project counter under a row lock (§8.3) |
| 12 | Priority Critical/High/Medium/Low; complexity; estimates | Partial: LOW..URGENT | Keep stored values, **display URGENT as Critical** (§8.4); add complexity and optional hours |
| 13 | Owner + contributors, reviewer, QA, approver | Partial: one assignee | `ai_studio_task_people` (§8.5) |
| 14-15 | Development lifecycle with rules per type | New | `dev_stage` + mapping + type rules (§9) |
| 16 | Richer progress updates, append-only | Partial: note / status / progress, write-once | Add stage, remaining work, blocker, delay reason, new estimate, evidence links, optional minutes (§9.5) |
| 17 | Dependencies with cycle detection | New | `ai_studio_task_links` (§10.1) |
| 18 | Subtasks and checklists | New | `parent_task_id` + `ai_studio_task_checklist` (§10.2) |
| 19 | Kanban with backend-checked moves | New | Board over `dev_stage`, keyboard controls first, drag optional (§11.1) |
| 20 | Sprints | New | `ai_studio_sprints` + history of sprint changes (§11.2) |
| 21 | Employee ticket form | Partial: `BugReportSection` | Add fields, keep the form (§12.1) |
| 22 | Categories incl. security, infra, UI/UX, assistance | Partial: 6 categories | Add 5 values; restrict Security (D9) |
| 23 | Ticket lifecycle incl. Duplicate, Reopened | Partial: 8 statuses | Add `DUPLICATE`; "Reopened" as an event + counter (§12.2) |
| 24 | Shared bug collaboration | **Done** | Keep unchanged |
| 25 | Triage workspace | New | Triage tab + `bug_triage` function (§12.3) |
| 26 | Ticket ↔ task links (many-to-many) | New | `dev_bug_task_links` (§13) |
| 27 | SLA and escalation | New for bugs (client tickets have their own) | `dev_bug_sla_settings` + measured from events + 5-minute run (§12.4) |
| 28 | Manual code review rounds | New | `ai_studio_task_reviews` (§15) |
| 29-31 | Test plans, cases, results, manual evidence | New | `ai_studio_test_cases` + `ai_studio_test_runs` (§16) |
| 32-33 | QA approval and definition of done | New | Review kind `QA` / `COMPLETION` + completion gate (§16.4) |
| 34-35 | Releases and deployment records | New | `ai_studio_releases` + items + events (§17) |
| 36-38 | Workload, capacity, blockers | Partial: workload counts in the assign form | Remaining-estimate workload, capacity from working days and leave, `ai_studio_task_blockers` (§11.3, §10.3) |
| 39-42 | Daily and weekly reports | **Mostly done** | Include new activity kinds automatically; weekly summaries per person / project (§19) |
| 43-51 | Fair performance | Partial: automatic score, approval, history | Versioned policy (inactive until approved), rubric with evidence, acknowledgement (§20) |
| 52-55 | Engineering command centre, attention queue | Partial: overview counts | §24 |
| 56-58 | Prompt generator, handover | New | Template in the browser, handover as a task update kind (§25) |
| 59-60 | Knowledge base, learnings | New | Link registry to repository docs + learnings on tasks (§26) |
| 61-62 | Notifications and reminders | Partial | New types with dedupe keys; one reminders run in the 5-minute tick (§21) |
| 63-64 | Mobile 5-tab bottom navigation | New for staff dashboards | Staging's `mobileTabs` on `DashboardShell` (§6; the opt-in `bottomTabs` first written in 1b was dropped for it) |
| 65-67 | Security, audit | **Done** (model) | Follow the same model; matrix in §18 |
| 68-69 | No GitHub / CI; future-ready | n/a | Manual records with an `evidence_source` field (§29) |

---

## 5. Developer workspace (deliverable 4) [proposal]

### 5.1 Navigation

The shell (`DashboardShell`) already puts **Attendance, Meetings, Notice Board, Wallet** and (for developers) **Bugs** at the top of every
staff menu. The AI Studio menu adds its own items after them. Proposed AI Studio items, by role:

| Item | Developer (Member) | Team Lead | Managing Director workspace | Replaces / reuses |
| --- | --- | --- | --- | --- |
| Home | yes | yes | Command Centre (§24) | today's Overview (deadline clock kept) |
| Projects | yes | yes | yes (manage) | today's Projects / Project Management |
| My Tasks | yes | yes | – | tabs now inside Projects (Assigned / Ongoing) move here |
| Tickets & Bugs | yes* | yes* | counts only (D8) | the shell's Bugs overlay (developers) + "My tickets" for everyone |
| Board (Kanban and sprints) | yes | yes | yes | new |
| Testing & QA | yes | yes | yes | new |
| Releases | yes | yes | yes | new |
| Daily Reports | yes | yes (+ Team reports tab) | yes (department view) | existing |
| My Performance | yes (D12) | yes | – | new view over existing records |
| Knowledge Base | yes | yes | yes | new |
| Team (Lead and MD): Assignment, Workload, Team Reports, Performance, Approvals | – | yes | yes | today's Team / Performance Management / Weekly Report pages, grouped |
| More: Raise an Issue, Chat, Notification Center | yes | yes | yes | existing |

\* Developers on the developer team see the triage and work views; other AI Studio people see only "My tickets" (their own reports), as today.

Rules: one entry per workspace, statuses are tabs and filters inside it (never separate menu entries). The existing Bugs overlay stays
for developers in other dashboards. The shell gains an option to **not** add its Bugs overlay inside AI Studio, because Tickets & Bugs
replaces it there.

### 5.2 Home page (deliverable 5)

One database call (`ai_studio_home()`) returns small counts and the top five items for each card, for the caller only. Every card opens
the matching filtered list (`/ai-studio/dashboard/:id/tasks?filter=overdue`).

```
┌ Home ──────────────────────────────────────────────── Fri 6 Dec ┐
│ Next up: CRM-0142 Quick Add Lead · High · due today   [Open]     │
├──────────────┬──────────────┬──────────────┬─────────────────────┤
│ Due today  3 │ Overdue    1 │ Blocked    1 │ Returned to me   2  │
│ In dev     4 │ Waiting my   │ To test    2 │ Daily report:       │
│              │ review     2 │              │ not submitted [Go]  │
├──────────────┴──────────────┴──────────────┴─────────────────────┤
│ My open tickets 5 (1 critical)          Project deadlines (clock)│
└──────────────────────────────────────────────────────────────────┘
```

"Next up" is chosen by a fixed, explained rule: overdue first, then due today, then priority, then stage closest to done; the reason is
shown ("Overdue by 1 day"). No charts on the developer home.

### 5.3 Team Lead dashboard (deliverable 5, Team Lead)

Same home plus a **Team** strip: tasks waiting for my review / QA, unassigned or untriaged tickets (if triager), blocked tasks in my team,
overloaded people (§11.3), daily reports waiting for me, weekly report due. Each opens the exact list.

### 5.4 Managing Director dashboard: see §24.

### 5.5 Routing

`src/utils/router.ts` allows one page segment (`/ai-studio/dashboard/:id/:page`). Extend to an optional record segment
(`/ai-studio/dashboard/:id/:page/:ref`, e.g. `/tasks/CRM-0142`, `/tickets/BUG-2026-00042`) and query filters, so cards, notifications and
search open exact records and links can be shared. All pages through `lazyPage`. Keep the existing remembered-page behaviour.

---

## 6. Mobile navigation (deliverables 19, 20) [proposal]

> **Update (staging merge, December 2026):** `staging` has since gained its own phone tab bar (`MobileTabBar`, the `mobileTabs` prop of
> `DashboardShell`, five tabs, no "More"; `docs/MOBILE_UI_GUIDELINES.md` "Phone tab bar and workspace tabs"). Phase 1b now uses that bar
> rather than a second one: Home · Tasks · Projects (Team Lead) or Issues (Team Member) · Reports · Chat. The plan below is kept as written.

There is **no** bottom tab bar in any staff dashboard and no written "navigation simplification" document in the repository; the only
bottom bar is the client portal's (`.cd-tabbar`: 5 columns, 52 px targets, safe-area padding, hidden while the keyboard is open). Plan:

1. Add an optional `bottomTabs` prop to `DashboardShell` (shared, opt-in, no change for dashboards that do not pass it). Port the client
   portal's behaviour to Tailwind and theme tokens: below 1024 px a fixed bar of exactly five items, `aria-current`, badges, safe area, hidden
   when `html[data-kbd='1']`; the hamburger drawer stays for everything else ("More" opens the drawer).
2. Write the rules into `docs/MOBILE_UI_GUIDELINES.md` (new section "Bottom tabs") so other dashboards can adopt it later.
3. AI Studio tabs: **Developer** Home · Tasks · Tickets · Testing · Reports. **Team Lead** Home · Projects · Tasks · Tickets · Team.
   No QA tab set (no QA role, D4).

```
Phone 390 px (Developer)                    Desktop
┌──────────────────────────┐                ┌──────────┬───────────────────────────────┐
│ ☰  AI Studio   🔍  🔔     │                │ Home     │  My Tasks   [Filters ▾]       │
├──────────────────────────┤                │ Projects │  ┌──────────────────────────┐ │
│ Next up: CRM-0142  [Open]│                │ My Tasks │  │ CRM-0142 Quick Add Lead  │ │
│ ┌────────┐ ┌────────┐    │                │ Tickets  │  │ In development · 60% · ⏰ │ │
│ │Due   3 │ │Overdue1│    │                │ Board    │  ├──────────────────────────┤ │
│ └────────┘ └────────┘    │                │ Testing  │  │ CRM-0143 Error handling  │ │
│ ┌────────┐ ┌────────┐    │                │ Releases │  │ Code review · 90%        │ │
│ │Review 2│ │Blocked1│    │                │ Reports  │  └──────────────────────────┘ │
│ └────────┘ └────────┘    │                │ My Perf. │                               │
├──────────────────────────┤                │ KB  More │                               │
│ Home Tasks Tickets Test Rep│              └──────────┴───────────────────────────────┘
└──────────────────────────┘
```

Lists become cards below 768 px (today's AI Studio tables scroll sideways inside a box). Forms open as `BottomSheet` on phones. The board
on a phone is **one column at a time** with a stage selector and "Move to…" buttons (no drag).

---

## 7. Projects (deliverable 7) [proposal]

### 7.1 Data: extend `ai_studio_projects` (no new project table)

Add, all nullable or defaulted: `code text` (2-10 upper-case letters / digits, unique, **set once**: it can change only while the project
has no task, because task keys contain it), `business_objective`, `owner_id` (accountable person), `lead_id` (the assigned Team Lead; Team
Leads stay project members as today), `start_date`, `priority`, `repository_links jsonb` (up to 5 labelled http(s) links),
`next_task_number int`. Status gains `PLANNING`. The existing `deadline_at` is the **target completion date**.

Existing projects are **not** recreated. The migration sets codes only where the name matches exactly (AI CRM → `CRM`, AIQR → `AIQR`,
AI Website → `AIW`); others stay empty until the Managing Director sets one. New projects (Careers `CAREERS`, Recruitment Portal `RECRUIT`,
Whatsbox `WB`, Infrastructure `INFRA`) are created by the Managing Director in the screen, not by the migration.

`ai_studio_project_members` gains a nullable `project_role` (`LEAD / DEVELOPER / QA / OBSERVER`) for "QA responsibilities"; empty means
"from their CRM role", so every existing row keeps its meaning.

### 7.2 Who

Create, edit, set code / owner / lead / status: Managing Director (and a Department Head if one ever exists), as today. A Team Lead edits
milestones and members of projects they lead. Members read.

### 7.3 Honest progress

`progress = Σ(estimate × task progress) / Σ(estimate)` over non-cancelled tasks, where estimate = hours if given, else complexity points
(Small 1, Medium 3, Large 5, Complex 8). If fewer than 70% of open tasks have an estimate or complexity, the screen shows **"Progress not
reliable: 6 of 14 tasks have no estimate"** instead of a percentage, plus "milestones done: 2 of 5". Never a plain task count.

### 7.4 Milestones (deliverable 8)

New table `ai_studio_milestones`: project, title, description, target date, responsible person, completion criteria, `position`, status
(`OPEN / DONE / CANCELLED`), approval (`approved_by`, `approved_at` when marked done by the project lead or Managing Director), `depends_on`
(another milestone of the same project). Tasks get `milestone_id`. Milestone progress uses the same weighted rule over its tasks. Marking
done needs every linked task completed or cancelled, or an override reason (audited).

---

## 8. Task assignment architecture (deliverable 8) [proposal]

### 8.1 One task table

Everything stays in `ai_studio_tasks`. Task types, subtasks and backlog items are rows of that table. No second task system, no copy per
contributor.

### 8.2 New columns (all nullable or defaulted; old rows keep working)

| Column | Notes |
| --- | --- |
| `task_key text unique`, `task_number int` | §8.3 |
| `task_type` | `FEATURE, BUG_FIX, IMPROVEMENT, UI_UX, RESEARCH, TESTING, SECURITY, INFRASTRUCTURE, REFACTORING, DOCUMENTATION, MAINTENANCE, TECH_DEBT`. Null on old tasks = "legacy", which keeps today's completion rule |
| `complexity` | `SMALL, MEDIUM, LARGE, COMPLEX` |
| `estimate_hours numeric(6,1)` | optional; never required for `RESEARCH` |
| `business_objective`, `acceptance_criteria jsonb` | criteria as a list of short items (each later marked met / not met in QA) |
| `tech jsonb` | the optional technical sections: existing behaviour, expected behaviour, technical requirements, references, implementation instructions, repository URL, branch, pull request links, documentation links. One `jsonb` because they are shown, not filtered; validated by Zod and by a database check of shape and length |
| `dev_stage`, `stage_changed_at` | §9 |
| `parent_task_id`, `milestone_id`, `sprint_id` | §10.2, §7.4, §11.2 |
| `start_date`, `original_due_date` | the first due date is kept; changes are in the history (§9.6) |
| `reopen_count int default 0` | |
| `version int default 1` | optimistic concurrency, as `dev_bugs.version` |
| `client_request_id text` | unique per (assigned_by, client_request_id): a double click returns the first task (fixes AS-06) |

The assign form uses **progressive disclosure**: title, project, type, assignee, priority, due date are visible; "Details", "Technical",
"People", "Planning" are collapsed sections. Nothing beyond today's required fields becomes required.

### 8.3 Task IDs (`CRM-0142`)

On create, in the same transaction: `update ai_studio_projects set next_task_number = next_task_number + 1 where id = … returning …`
(the row lock serialises concurrent creates; no sequence per project is needed), then `task_key = code || '-' || lpad(n, 4, '0')`. Stable for
life: never reused, not changed if the project is renamed. Tasks of a project with no code get a key when the code is first set (one
statement, in creation order). The UUID stays the primary key; the API accepts either. `global_search` gains an exact-key match ranked first;
the router accepts `/tasks/CRM-0142`.

### 8.4 Priority and complexity

Stored priorities stay `LOW / MEDIUM / HIGH / URGENT` (performance, overview and the assign form read them). **`URGENT` is shown as
"Critical"** everywhere in AI Studio; no data change. Complexity and estimate are separate fields; neither is required.

### 8.5 People on a task

| Role | Where | Rule |
| --- | --- | --- |
| Assigned by | `assigned_by` (existing) | from the login |
| Owner / implementer | `assignee_id` (existing) | the one accountable person; only they record progress, as today |
| Contributors | `ai_studio_task_people (task_id, profile_id, role='CONTRIBUTOR')` | may add progress notes (§9.5) and are credited; unique per task and person |
| Code reviewer | same table, role `REVIEWER` | cannot be the owner |
| QA reviewer | same table, role `QA` | cannot be the owner or a contributor who wrote code on it (D4) |
| Completion approver | not stored: the giving Team Lead, the project lead or the Managing Director (§16.4) | recorded on the decision |

Assigning cross-team keeps today's rules. Adding people uses the same scope check as assigning (a Team Lead may add only people they may assign).

### 8.6 Reassignment

New `ai_studio_task_reassign(task, new_assignee, reason)` for the same people who may edit: writes an `ASSIGNED` history entry with
from / to, notifies old and new assignee, audited. Progress history stays with the task (credited to whoever wrote it).

---

## 9. Development lifecycle (deliverable 9) [proposal, D2 / D3]

### 9.1 Stage field next to the status

`dev_stage`: `BACKLOG, ASSIGNED, PLANNING, IN_DEVELOPMENT, CODE_REVIEW, TESTING, READY_FOR_RELEASE, DEPLOYED, DONE, CANCELLED`.

The existing `status` is **kept and derived** from the stage by the same function that changes the stage, so every reader of `status`
(reports, performance, overview, weekly stats, HR, search) keeps working:

| `dev_stage` | `status` |
| --- | --- |
| BACKLOG, ASSIGNED | `ASSIGNED` |
| PLANNING … DEPLOYED | `IN_PROGRESS` (or `ON_HOLD` while on hold) |
| DONE | `COMPLETED` |
| CANCELLED | `CANCELLED` (new status, D14; the performance and report functions are updated in the same pull request to skip it) |

Exception states are **flags, not stages**: *Blocked* = an open blocker (§10.3); *On hold* = `status ON_HOLD` (existing, needs a reason);
*Changes requested* = the latest review round says so (§15); *Reopened* = `reopen_count > 0` and a `REOPENED` history entry. A card shows its
stage plus these flags.

Old tasks: the migration sets `dev_stage` from `status` (ASSIGNED → ASSIGNED, IN_PROGRESS / ON_HOLD → IN_DEVELOPMENT, COMPLETED → DONE).
`ai_studio_task_update` keeps working exactly as today for **legacy tasks** (`task_type` null).

### 9.2 Transitions (one function: `ai_studio_task_move(task, stage, note, expected_version, client_request_id)`)

| From → to | Who | Needs |
| --- | --- | --- |
| BACKLOG → ASSIGNED | assigner scope (§8.5) | an assignee and a due date |
| ASSIGNED → PLANNING / IN_DEVELOPMENT | the owner | – |
| PLANNING → IN_DEVELOPMENT | the owner | – |
| IN_DEVELOPMENT → CODE_REVIEW | the owner | a review submission (§15) when the type needs review |
| CODE_REVIEW → TESTING | the reviewer's **Approved** decision moves it | – |
| CODE_REVIEW → IN_DEVELOPMENT | the reviewer's **Changes requested** | comments |
| TESTING → READY_FOR_RELEASE | the QA reviewer's **Passed** decision | every required test case passed or N/A with a reason (§16) |
| TESTING → IN_DEVELOPMENT | QA **Failed** | failure details; the code review approval is invalidated (§15.3) |
| READY_FOR_RELEASE → DEPLOYED | a release record marks it deployed (§17) | – |
| DEPLOYED (or the last required stage) → DONE | the completion approver (§16.4) | definition of done (§16.5) |
| DONE → IN_DEVELOPMENT (reopen) | completion approver | reason; `reopen_count + 1` |
| any open → CANCELLED | assigner scope | reason |

Stages a type does not need are skipped automatically (the next allowed stage is offered). Every move: row lock, `expected_version` check
(`CONFLICT` with "someone changed this task"), a history entry with from / to, an audit entry, the right notification.

### 9.3 Board moves

The Kanban board calls the same function. A card dropped on a column the rules do not allow snaps back with the server's message; a move
that needs a form (review submission, QA result, reason) opens that form first.

### 9.4 Required stages by type (D3)

| Type | Code review | QA | Release / deploy | Approver |
| --- | --- | --- | --- | --- |
| Feature, Bug fix, Improvement, UI/UX, Security, Refactoring, Tech debt | yes | yes | yes | yes |
| Infrastructure | yes | yes (infra template) | yes | yes |
| Maintenance | yes | optional | yes | yes |
| Testing | no | yes | no | yes |
| Documentation | optional (a reviewer reads it) | no | no | yes |
| Research | no | no | no | yes (findings recorded) |
| Legacy (no type) | no | no | no | no: today's rule (the assignee completes) |

Stored in `ai_studio_task_type_rules` (one row per type, editable by the Managing Director, audited) so the rule can change without a migration.

### 9.5 Progress updates (deliverable 16)

`ai_studio_task_updates` stays the one write-once history. New nullable columns: `stage_from`, `stage_to`, `remaining_work`, `delay_reason`,
`new_estimate_date`, `minutes_spent` (optional, never inferred), `client_request_id` (unique per task and author). New `kind` values:
`STAGE, REVIEW, TEST, QA, BLOCKER, HANDOVER, REOPENED, REASSIGNED, CANCELLED, CONTRIBUTION`. The owner and contributors may add progress
notes; only the owner changes `progress`. Progress can no longer reach 100 on its own for typed tasks: 100% / DONE needs the approver.

### 9.6 Deadlines

Changing a due date writes `EDITED` with from / to (already the case) and keeps `original_due_date`. Performance (§20) measures lateness
against the due date in force **and** reports the original date, and counts an extension as "approved" only when made by the giving
Team Lead or Managing Director with a reason. Moving a date never erases earlier lateness from the history.

---

## 10. Dependencies, subtasks, blockers (deliverables 8, 13) [proposal]

### 10.1 Dependencies: `ai_studio_task_links`

`(from_task, to_task, kind)` with kind `DEPENDS_ON, RELATES_TO, DUPLICATE_OF`; "Blocks" is the reverse of "Depends on" (stored once,
shown both ways). Unique per pair and kind; no self-links. A new `DEPENDS_ON` link is refused if it closes a cycle (recursive query over
`DEPENDS_ON` inside the insert function, under a lock on the two tasks). Parent / subtask is **not** a link kind: it is `parent_task_id`
(below), so the two cannot contradict each other. When a task on which others depend reaches DONE, the owners of dependent tasks are
notified once (dedupe key); nothing is completed automatically.

Who may link: anyone who may edit both tasks, or the owner of the dependent task if they can see the other one.

### 10.2 Subtasks and checklists

- **Subtask** = a task with `parent_task_id` in the same project, one level deep (a subtask cannot have subtasks; a task cannot be its own
  ancestor). It has its own key (`CRM-0150`), owner and stage.
- **Checklist** = `ai_studio_task_checklist (task_id, position, text, done, done_by, done_at)`, for small steps that do not need an owner.
- Parent progress shown as "3 of 7 subtasks done, 5 of 9 checklist items"; when the parent has estimates on subtasks the weighted rule of
  §7.3 is used. A full checklist **does not** move the stage or satisfy acceptance criteria.

### 10.3 Blockers: `ai_studio_task_blockers`

`task_id, category (MISSING_REQUIREMENTS, WAITING_APPROVAL, EXTERNAL_API, INFRASTRUCTURE, TEST_ENV_UNAVAILABLE, DEPENDENCY, ACCESS, AI_TOOL_LIMIT,
OTHER), description, depends_on_task, needs_from (person) / needs_team (text), expected_next_action, raised_by, raised_at, resolved_by,
resolved_at, resolution`. A task is *Blocked* while it has an open blocker. Blocked time = sum of open intervals, reported separately from
development time and excluded from lateness in performance (§20.4). Raising one notifies the owner's Team Lead and the named person; a blocker
open for two working days is in the attention queue.

---

## 11. Kanban, sprints, workload (deliverable 12) [proposal]

### 11.1 Board

Columns: Backlog · Assigned · In development (incl. Planning) · Code review · Testing · Ready for release · Done (last 14 days). Filters:
project, person, team, priority, type, sprint, deadline (overdue / this week), complexity, blocked. Column counts are exact (`count(*)`
in the same call). One call `ai_studio_board(filters)` returns at most 50 cards per column, newest change first, with "Show more" per column
(paged in the database, ids first then details, ADR-0007).

Accessible first: each card has a **"Move to…"** menu and keyboard support; drag and drop is added with native HTML5 events on desktop only
(no new library, ADR-0010), and both call `ai_studio_task_move`.

### 11.2 Sprints

`ai_studio_sprints`: project (or null for a cross-project sprint), name, goal, start, end, status `PLANNED / ACTIVE / CLOSED`, planned
capacity (hours, optional), retrospective notes, closed by / at. Tasks get `sprint_id`. Optional per project: a project that never creates a
sprint simply uses the board.

- Adding / removing a task to a sprint writes a history entry (`EDITED`, `sprint` from / to).
- Closing a sprint: the person chooses, for each unfinished task, "next sprint" or "backlog"; each move is recorded (`carried_over_from`),
  and the sprint stores a **frozen summary** (planned, completed, carried over, blocked, by estimate and by count) so later edits do not
  change history.
- Sprint view: backlog, active, closed; planned vs completed (by estimate when available); spill-over list; blocked work.

### 11.3 Workload and capacity

Per person: active tasks by stage, overdue, blocked, next deadlines, **remaining effort** = Σ estimate × (1 − progress) over open tasks
(tasks without an estimate counted and shown as "5 tasks not estimated"), and **capacity** = working days in the window (`private.office_working_day`)
minus approved leave × hours per day (a new setting, default 7). Overload = remaining effort due in the window > capacity, shown as a range
and only when at least 70% of the effort is estimated; otherwise "not enough estimates". Never raw task counts alone.

Assignment suggestions (in the assign form): the people on the project ordered by free capacity before the due date, with the reason
("18 h free before 12 Dec; no Critical tasks; on leave 9 Dec"). Never auto-assigns.

---

## 12. Internal ticketing (deliverable 10) [proposal]

### 12.1 The same form, more fields

`BugReportSection` stays the only employee form; the HR and Dashboard Explorer paths stay. New optional fields on `dev_bugs`:
`project_id` (AI Studio project, the application), `module` (free text, 120), `affected_url` (the page; pre-filled from the page the person came
from), `expected_behaviour`, `actual_behaviour`, `business_impact` (`BLOCKS_WORK / SLOWS_WORK / MINOR / COSMETIC`), `device`, `browser`, `os`,
`environment` (`PRODUCTION / TESTING / OTHER`), `extra_notes`. Device, browser and OS are **pre-filled from the browser** and editable; no
other personal data. The reporter's name, department and designation are already taken from the login. Screenshots: the existing upload,
with `accept="image/*" capture` on phones (camera).

Categories gain `SECURITY, INFRASTRUCTURE, UI_UX, TECH_ASSISTANCE, INTEGRATION`. `SECURITY` is visible to the developer team like any other ticket (D9).

### 12.2 Lifecycle

| Brief | Stored | Note |
| --- | --- | --- |
| New | `PENDING` | label "New" for developers; reporters keep "Open / Pending" text |
| Under review | `UNDER_REVIEW` | |
| Assigned | (no status) | shown when a primary contact or a linked task exists |
| In progress / Testing / Waiting for information | `IN_PROGRESS` / `TESTING` / `NEEDS_INFO` | |
| Resolved / Closed / Rejected | existing | |
| Duplicate | **new `DUPLICATE`** + `duplicate_of` | the reporter sees "Duplicate of BUG-2026-00031" and that ticket's status |
| Reopened | event `STATUS` with `reopened: true`, `reopen_count` | today the reporter's follow-up already reopens |

A transition table is added (today any developer may set any status): CLOSED, DUPLICATE and REJECTED can only be reopened by the triage lead
or by the reporter's follow-up (existing behaviour for RESOLVED / NEEDS_INFO). Shared collaboration (§24 of the brief) is unchanged.

### 12.3 Triage

A **Triage** tab for the developer-team lead (D10): New and Under-review tickets, oldest first, with SLA clocks. Actions, each one function
call, audited, history entry: confirm priority and category; set project; request information (existing); mark duplicate; name the primary
contact (existing); link an existing task or **create tasks from the ticket** (pre-filled title, description, steps, expected / actual,
screenshots referenced, not copied); schedule (put the linked task in a sprint); escalate (the Managing Director is told only that a critical ticket was escalated, with no title or reference, D8). `triaged_by`,
`triaged_at` stored on the ticket.

### 12.4 SLA (D6)

- `dev_bug_sla_settings` (like `ticket_sla_settings`): per priority (and `FEATURE_REQUEST`): response minutes, optional resolution minutes,
  escalate-after minutes; plus coverage hours (default 10:00-19:00 IST) and whether Critical counts outside working days. Editable by the
  Managing Director, audited.
- Measured from `dev_bug_events` (no new clock table): **acknowledged** = first developer event; **first response** = first `MESSAGE` to the
  reporter or status change; **investigation start** = first `PROGRESS`; **resolved** = `resolved_at`. Time in `NEEDS_INFO` and outside
  working hours (`private.office_working_day` + coverage hours) is excluded. One function `private.dev_bug_sla(bug)` computes it; lists
  call it only for the page of rows shown.
- Escalation: `public.dev_bug_sla_run(p_now)` (service role, in the existing 5-minute tick) notifies the developer lead, then the Managing
  Director (a count, no title or reference: D8), once per ticket and threshold (`notify_once`, dedupe key `DEVSLA|bug|threshold`).
- Reports: breaches, reopened tickets, time waiting for the reporter, per month. Targets are labelled "targets", not guarantees.

---

## 13. Ticket ↔ task relationship (deliverable 11) [proposal]

New `dev_bug_task_links (bug_id, task_id, linked_by, linked_at, note)`, primary key `(bug_id, task_id)` (no duplicate links), so one ticket
can have many tasks and many duplicate tickets can point to one task (through the duplicate's master ticket and its links).

- Who links: developers (who can see the ticket) **and** can see or edit the task. The link shows the task key and stage to developers; the
  reporter sees only "Work scheduled" and, when all linked tasks are DONE, "Fix verified, awaiting confirmation". No internal task details.
- When the last linked task reaches DONE, the ticket's developers are notified **"All linked work is done: resolve the ticket?"**. A person
  resolves it with a resolution note (existing rule). Never automatic.
- A task's page lists its tickets (reference, title, reporter's department, priority, age).

---

## 14. Sprint and Kanban design (deliverable 12): §11.

---

## 15. Manual code review (deliverable 13) [proposal]

`ai_studio_task_reviews` (one row per round and kind):

| Column | |
| --- | --- |
| `task_id, kind (CODE / QA / COMPLETION / RELEASE_CHECK), round` | unique (task, kind, round) |
| submission (by the owner) | `submitted_by, submitted_at, repository_url, branch, pr_urls jsonb, commit_ref, summary, files_summary, decisions, limitations, evidence_source ('MANUAL')` |
| decision (by the reviewer) | `reviewer_id, decision (PENDING / APPROVED / CHANGES_REQUESTED / REJECTED), comments, decided_at` |
| `superseded_at` | set when a newer round starts |

1. Submitting a new round supersedes the previous one; old rounds stay readable (history).
2. The reviewer cannot be the owner; decided rows are immutable (append-only trigger on decided rows).
3. **Invalidation:** when the owner submits a revised implementation after an approval (a new CODE round), or QA fails, the earlier CODE
   approval no longer counts toward the definition of done; the screen says "Approval of round 2 no longer applies (new code submitted)".
4. Pull request links are shown as **"Link entered by <name>, not verified"**. Nothing calls GitHub.

---

## 16. Testing and QA (deliverable 14) [proposal]

### 16.1 Test cases: `ai_studio_test_cases`

`task_id, position, title, steps, expected_result, required bool, source_template, created_by`. Created by the owner or QA reviewer; can be
filled from a template (§16.3). Acceptance criteria of the task are offered as test cases.

### 16.2 Test runs: `ai_studio_test_runs` (append-only)

`case_id (or null for a whole-task run), task_id, result (NOT_TESTED / IN_PROGRESS / PASSED / FAILED / BLOCKED / NOT_APPLICABLE),
actual_result, environment, tester_id, run_at, failure_details, reason (required for NOT_APPLICABLE on a required case), evidence_source
(DEVELOPER_SUBMITTED / QA_VERIFIED), command, suite, tests_total / tests_passed / tests_failed (nullable: only what the person typed),
output_excerpt (≤ 4000 chars), evidence links / files`. A case's current result is its latest run; earlier runs are the retest history.

The screen labels every run with who ran it and **"Developer-submitted"** or **"Verified by QA"**. Counts are never filled in by the system.

### 16.3 Templates

`ai_studio_test_templates (name, task_types[], items jsonb)`, seeded with the brief's five lists (Feature, Bug fix, Database change, Security
change, Infrastructure change), editable by the Managing Director.

### 16.4 QA decision and completion approval (D4)

QA reviewer records a `QA` review: Approve / Reject / Request more testing / Return to development, remarks, and acceptance criteria met
(each item). The **completion approver** (giving Team Lead, project lead or Managing Director; never the owner) records the `COMPLETION`
review, which moves the task to DONE. On a small team the Team Lead may be both QA reviewer and approver; the owner never.

### 16.5 Definition of done (enforced in `ai_studio_task_move` → DONE)

For the task's type rules (§9.4): acceptance criteria all marked met; latest CODE round approved and not superseded; every required test
case passed or N/A with a reason; QA approved; release item deployed **and** verified (if release is required); implementation summary
present; "documentation updated" and "known limitations" answered (a checkbox and a text, "none" allowed). The refusal lists what is
missing. The approver and time are stored.

Files: test evidence and screenshots use the existing upload path (§2.4) with a new bucket `ai-studio-evidence` (private, 5 MB, images,
PDF, text), so every file has a database row, a checked type and short-lived links.

---

## 17. Releases (deliverable 15) [proposal]

`ai_studio_releases`: project, name / version (unique per project), notes, environment (`DEVELOPMENT / TESTING / STAGING / PRODUCTION`; a
project lists the environments it uses), planned date, deployed at, responsible person, status (`PLANNED / APPROVED / DEPLOYING / DEPLOYED /
FAILED / ROLLED_BACK / VERIFIED`), known limitations, rollback reference, `approved_by` (D5: the project's Team Lead or the Managing Director, any environment).

`ai_studio_release_items (release_id, task_id | bug_id)`: tasks must be READY_FOR_RELEASE to be added; bugs included are listed in notes.
`ai_studio_release_events` (append-only): attempted, succeeded, failed, rolled back, verification pending, verified, each with who, when,
note. Recording "deployed" moves the release's tasks to DEPLOYED; "verified" allows DONE. All of it is typed in by people and labelled
manual; nothing calls Cloudflare.

---

## 18. Roles and permissions (deliverable 18) [proposal]

Enforced in `security definer` functions as today; the browser never sends a role or a reviewer.

| Action | Developer (Member) | Team Lead | Managing Director | Developer team (bugs) | Other employee | Suspended / former / other dept |
| --- | --- | --- | --- | --- | --- | --- |
| See projects | own projects | projects they are on | all | – | – | none |
| Create / configure project, code, milestones | – | milestones of projects they lead | yes | – | – | none |
| See a task | own, contributor, reviewer, QA on it | given by them, own team's, own | all | – | – | none |
| Create / assign task | – | own team, cross-team on their projects (existing) | yes | – | – | none |
| Edit task details, deadline | – | as `can_edit_task` (existing) | yes | – | – | none |
| Record progress / move own stages | owner | owner (own tasks) | – | – | – | none |
| Add progress note | owner, contributors | same | – | – | – | none |
| Code review decision | if named reviewer | if named reviewer | if named reviewer | – | – | none |
| QA decision | if named QA reviewer | same | same | – | – | none |
| Completion approval | – | giving lead, project lead | yes | – | – | none |
| Link dependencies | if can edit / own the dependent | same | yes | – | – | none |
| Sprints | read | create / close for projects they lead | yes | – | – | none |
| Releases: record | responsible person | yes (their projects) | yes | – | – | none |
| Release approval | – | every environment of their projects (D5) | all | – | – | none |
| Raise a ticket | yes | yes | – (as today) | yes | yes | none |
| See ticket details | own reported | own reported (or as developer) | **none: counts only (D8)** | all (D9) | own reported | none |
| Triage, duplicates, SLA settings | – | – | SLA settings | developer-team lead | – | none |
| Link ticket ↔ task | – | if developer and can see the task | – | yes (can see task) | – | none |
| Workload of a person | own | own team + cross-team counts | all | – | – | none |
| Daily report approval | – | own members (final) | no-lead and Team Lead reports | – | – | none |
| Performance record | own approved (D12) | own members | read all; decide Team Lead records (AS-13) | – | – | none |
| Scorecard policy | – | – | draft, approve | – | – | none |

Every "none" row is a test. Attendance on the developer monitoring page follows the existing attendance rules (the Team Lead sees their
members; the Managing Director all).

---

## 19. Daily and weekly reports (deliverable 16) [proposal]

- **Keep** the consolidated daily report and its approval chain (D1). New history kinds (stage moves, review submissions and decisions, test
  runs, QA decisions, handovers, ticket progress) appear in the report's "work recorded today" automatically, grouped as **Completed /
  In progress / Reviewed / Tested / Tickets / Discussed**, each labelled by kind, so a review is not shown as finished code. Nothing is
  added that was not recorded.
- Ticket work: the developer's `dev_bug_events` PROGRESS entries of the day are offered in the same way (read through a function that
  checks bug visibility; reviewers of the report see the ticket reference and the developer's own note only, never internal comments of others).
- New optional typed section: **tomorrow's plan** (column exists), plus **links**.
- Weekly: keep the Team Lead → Managing Director weekly report. Add read-only **summaries** (person, project, team) for any period, built
  from approved daily reports and task / ticket history by one aggregate function per view. Approved weekly reports keep their frozen stats.

---

## 20. Performance framework (deliverable 17) [proposal, D7, D12]

1. **Nothing changes on activation day.** The current automatic score keeps running and producing `performance_records` as today.
2. `ai_studio_scorecard_policies (version, status DRAFT / APPROVED / RETIRED, weights jsonb, rubric jsonb, effective_from, approved_by)`.
   The brief's weights are stored as **draft version 1**. A record stores the policy version it was computed with, so approving a new
   policy never changes approved records (corrections go through the existing reopen / update functions and are audited).
3. Categories and evidence (each shows its numbers and "no data" when absent; missing data is **left out and re-weighted**, never zero):
   - Delivery (25): on-time against due date in force, original vs final dates, approved extensions, estimate vs actual, milestone completion,
     cycle time, **blocked time excluded**.
   - Implementation quality (25): code review outcomes (rounds to approval), acceptance criteria met at QA, reopened tasks, verified
     regressions (a production bug linked to a released task), plus a **reviewer rubric** (1-5 with written evidence) for maintainability and standards.
   - Testing and reliability (20): required tests recorded, QA first-pass rate, production regressions. Failures found **before** release are
     not penalised.
   - Ownership (10): blockers raised within a working day, updates on time when stale-update reminders fire, review feedback followed up. Not the number of updates.
   - Team contribution (10): reviews done, QA done for others, contributions on others' tasks and shared bugs (credited to each contributor
     from the history, not to the owner).
   - Documentation and reporting (10): daily reports approved, learnings recorded on large tasks, handovers.
4. Fairness: leave, blocked time, external failures (blocker categories), dependencies, manager-requested changes (changes requested
   with category "scope change"), emergency bug work are shown next to the score and excluded from lateness.
5. Workflow: existing `performance_records` approval (Team Lead → member; Managing Director → Team Lead) + new **employee acknowledgement /
   request a correction** (D12) with remarks, history in `performance_record_history`.
6. No surveillance: no screenshots, keystrokes, activity tracking, commit counts or lines of code. Scores inform reviews; the screens say
   they do not set pay or discipline.

---

## 21. Notifications and reminders [proposal]

New types, all through `private.notify_once` with a dedupe key and entity types `ai_studio_task`, `ai_studio_release`, `ai_studio_sprint`,
`dev_bug` (existing): `AI_STUDIO_TASK_REASSIGNED`, `AI_STUDIO_TASK_STAGE`, `AI_STUDIO_REVIEW_REQUESTED`, `AI_STUDIO_REVIEW_DECIDED`,
`AI_STUDIO_QA_REQUESTED`, `AI_STUDIO_QA_DECIDED`, `AI_STUDIO_BLOCKER_RAISED`, `AI_STUDIO_BLOCKER_RESOLVED`, `AI_STUDIO_DEPENDENCY_DONE`,
`AI_STUDIO_RELEASE_*`, `AI_STUDIO_TASK_DUE_SOON`, `AI_STUDIO_TASK_OVERDUE`, `AI_STUDIO_TASK_STALE`, `AI_STUDIO_REPORT_PENDING`,
`DEV_BUG_TRIAGED`, `DEV_BUG_LINKED`, `DEV_BUG_SLA_ESCALATED`. Each gets a category rule (guard test) and an opening branch.

Who: only the people on the item (owner, giver, reviewer, QA, lead); never the whole team for minor changes.

Reminders: one `public.ai_studio_reminders_run(p_now)` (service role) as a step in the existing 5-minute tick, each reminder once per
item and day by dedupe key: due tomorrow (at 10:00), overdue (daily at 10:00), no update for 3 working days on an In-development task,
review / QA waiting over 1 working day, critical ticket unacknowledged after its SLA, daily report not submitted by 19:00 on a working day.
No new scheduler. Per-type preferences do not exist in the CRM; not built now (all of these are operational).

---

## 22. Database changes (deliverable 21)

Proposed, by phase. All additive, `if not exists`, safe to run twice, no temporary tables, `security definer` functions with
`set search_path = ''`, RLS on with no grants, `revoke … from public, anon` + `grant execute … to authenticated`, audit on every decision.
Timestamps later than everything on `staging` and `main` when each is written (today: after `20270409000100`).

| Phase | Migration (working name) | Objects |
| --- | --- | --- |
| 1 | `ai_studio_home` | `ai_studio_home()`; AS-01..05 fixes in a separate `dev_bug_audit_fixes` |
| 2a | `ai_studio_task_keys` | project columns + `PLANNING`; task columns of §8.2 except stage; key back-fill; `task_assign` / `task_edit` / `task_get` / `tasks_page` / search redefined; `client_request_id` |
| 2b | `ai_studio_dev_stages` | `dev_stage`, `CANCELLED`, `ai_studio_task_type_rules`, `ai_studio_task_move`, `ai_studio_task_reassign`, history columns and kinds; perf / report functions skip CANCELLED |
| 2c | `ai_studio_task_structure` | `ai_studio_task_people`, `ai_studio_task_links`, `ai_studio_task_checklist`, `ai_studio_task_blockers`, `parent_task_id` |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_bug_task_links` | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_ticket_task_links` (`20270414000700`, done) | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter, the task window's tickets |
| 3c | `dev_bug_sla` | `dev_bug_sla_settings`, `private.dev_bug_sla`, `dev_bug_sla_run` |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_ticket_task_links` (`20270414000700`, done) | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter, the task window's tickets |
| 3c | `dev_ticket_sla` (`20270414000800`, done) | `dev_bug_sla_targets`, `dev_bug_sla_settings`, `dev_bug_sla_escalations`, `private.dev_bug_sla`, `dev_bug_sla_run`, `bug_sla_settings(_save)` |
| 4 | `ai_studio_board_sprints` | `ai_studio_milestones`, `ai_studio_sprints`, `milestone_id` / `sprint_id`, `ai_studio_board`, workload / capacity, backlog without assignee (D13) |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_ticket_task_links` (`20270414000700`, done) | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter, the task window's tickets |
| 3c | `dev_ticket_sla` (`20270414000800`, done) | `dev_bug_sla_targets`, `dev_bug_sla_settings`, `dev_bug_sla_escalations`, `private.dev_bug_sla`, `dev_bug_sla_run`, `bug_sla_settings(_save)` |
| 4a | `ai_studio_milestones_sprints` (`20270414000900`, done) | `ai_studio_milestones`, `ai_studio_sprints`, `milestone_id` / `sprint_id` / `carried_over_from`, `ai_studio_plan`, `ai_studio_task_plan(_set)` |
| 4b, 4c | `ai_studio_board`, workload | `ai_studio_board`, workload / capacity, backlog without assignee (D13) |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_ticket_task_links` (`20270414000700`, done) | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter, the task window's tickets |
| 3c | `dev_ticket_sla` (`20270414000800`, done) | `dev_bug_sla_targets`, `dev_bug_sla_settings`, `dev_bug_sla_escalations`, `private.dev_bug_sla`, `dev_bug_sla_run`, `bug_sla_settings(_save)` |
| 4a | `ai_studio_milestones_sprints` (`20270414000900`, done) | `ai_studio_milestones`, `ai_studio_sprints`, `milestone_id` / `sprint_id` / `carried_over_from`, `ai_studio_plan`, `ai_studio_task_plan(_set)` |
| 4b | `ai_studio_board` (`20270414001000`, done) | `ai_studio_board`, `private.ai_studio_board_card` (read only) |
| 4c | workload | workload / capacity, backlog without assignee (D13) |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_ticket_task_links` (`20270414000700`, done) | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter, the task window's tickets |
| 3c | `dev_ticket_sla` (`20270414000800`, done) | `dev_bug_sla_targets`, `dev_bug_sla_settings`, `dev_bug_sla_escalations`, `private.dev_bug_sla`, `dev_bug_sla_run`, `bug_sla_settings(_save)` |
| 4a | `ai_studio_milestones_sprints` (`20270414000900`, done) | `ai_studio_milestones`, `ai_studio_sprints`, `milestone_id` / `sprint_id` / `carried_over_from`, `ai_studio_plan`, `ai_studio_task_plan(_set)` |
| 4b | `ai_studio_board` (`20270414001000`, done) | `ai_studio_board`, `private.ai_studio_board_card` (read only) |
| 4c | `ai_studio_workload` (`20270414001100`, done) | `ai_studio_workload_settings`, `ai_studio_capacity`, `ai_studio_workload_settings_save` |
| 4d | backlog without assignee | tasks without an assignee in Backlog (D13) |
| 3a | `dev_ticket_triage` (`20270414000600`, done) | ticket columns, categories, `DUPLICATE`, reopening by the lead only, triage, duplicate of |
| 3b | `dev_ticket_task_links` (`20270414000700`, done) | `dev_bug_task_links`, a task from a ticket, "Work scheduled" for the reporter, the task window's tickets |
| 3c | `dev_ticket_sla` (`20270414000800`, done) | `dev_bug_sla_targets`, `dev_bug_sla_settings`, `dev_bug_sla_escalations`, `private.dev_bug_sla`, `dev_bug_sla_run`, `bug_sla_settings(_save)` |
| 4a | `ai_studio_milestones_sprints` (`20270414000900`, done) | `ai_studio_milestones`, `ai_studio_sprints`, `milestone_id` / `sprint_id` / `carried_over_from`, `ai_studio_plan`, `ai_studio_task_plan(_set)` |
| 4b | `ai_studio_board` (`20270414001000`, done) | `ai_studio_board`, `private.ai_studio_board_card` (read only) |
| 4c | `ai_studio_workload` (`20270414001100`, done) | `ai_studio_workload_settings`, `ai_studio_capacity`, `ai_studio_workload_settings_save` |
| 4d | `ai_studio_backlog` (`20270414001200`, done) | `assignee_id` empty only in Backlog; `ai_studio_backlog_add`, `ai_studio_backlog_assign`; the visibility helpers extended for an empty assignee |
| 5 | `ai_studio_reviews_qa` | `ai_studio_task_reviews`, `ai_studio_test_cases`, `ai_studio_test_runs`, `ai_studio_test_templates`, evidence bucket + files table, definition-of-done gate |
| 5a | `ai_studio_code_review` (`20270414001300`, done) | `ai_studio_task_reviews` (all four kinds; `CODE` used), `ai_studio_review_submit`, `ai_studio_review_decide`, `ai_studio_task_reviews`; `private.ai_studio_next_stages` through the review |
| 5b | `ai_studio_test_cases` (`20270414001400`, done) | `ai_studio_test_cases`, `ai_studio_test_runs` (append-only), `ai_studio_test_templates` (five seeded), `ai_studio_task_tests`, `ai_studio_test_case_add/update/remove`, `ai_studio_test_cases_from_template/_from_criteria`, `ai_studio_test_run_record`, `ai_studio_test_templates`, `ai_studio_test_template_save` |
| 5c | `ai_studio_test_evidence` (`20270414001500`, done) | bucket `ai-studio-evidence`, `ai_studio_test_evidence_files`, `ai_studio_evidence_begin_upload / _pending_upload / _complete_upload / _abort_upload`, `ai_studio_task_evidence`, `ai_studio_evidence_download` |
| 5d | `ai_studio_signoff` (`20270414001600`, done) | the `QA` and `COMPLETION` rounds (`criteria`, `documentation_updated` added), `ai_studio_task_signoff`, `ai_studio_qa_decide`, `ai_studio_completion_request`, `ai_studio_completion_decide`, `private.ai_studio_done_checks`; Done only through the sign-off (`private.ai_studio_next_stages`, the progress-form trigger) |
| 6a | `ai_studio_releases` (`20270414001700`, done) | `ai_studio_releases`, `ai_studio_release_items`, `ai_studio_release_events` (append-only), `ai_studio_releases`, `ai_studio_release_save`, `ai_studio_release_item_add`, `ai_studio_release_item_remove`, `ai_studio_release_record`; no task moves |
| 6b | `ai_studio_release_effects` (`20270414001800`, done) | trigger `ai_studio_release_events_effects` (`private.tg_ai_studio_release_effects`): a deployed Production release marks its tasks deployed, a rollback sends back those it marked; `private.ai_studio_task_release`; "Release verified" in `private.ai_studio_done_checks` |
| 7a | `ai_studio_report_activity` (`20270414001900`, done) | `private.ai_studio_report_entry_kinds`; `private.ai_studio_report_work`, `private.ai_studio_work_summary` (`byKind`), `ai_studio_daily_report_options`, `ai_studio_daily_report_save` read every kind of work |
| 7b | `ai_studio_report_helping` (`20270414002000`, done) | `ai_studio_report_tasks.role`, `private.ai_studio_helped_tasks`, index `ai_studio_task_updates_author_at_idx`; `private.ai_studio_checked_tasks`, `private.ai_studio_report_work`, `private.ai_studio_work_summary` (`helping`), `private.ai_studio_report_row`, `ai_studio_daily_report_options`, `ai_studio_daily_report_save` offer and keep the tasks of others the person worked on |
| 7c | `ai_studio_report_tickets` (`20270414002100`, done) | `dev_bug_events.uid`, `ai_studio_report_ticket_events`, `private.ai_studio_report_ticket_events`, `private.ai_studio_report_tickets_view`; `ai_studio_daily_report_preview`, `ai_studio_daily_report_options`, `ai_studio_daily_report_save`, `private.ai_studio_report_detail` carry the person's ticket updates of the day |
| 7d | `ai_studio_work_summaries` (`20270414002200`, done) | `public.ai_studio_work_summary_period` (person, team, project; up to 93 days; nothing stored) |
| 8a | `ai_studio_cancelled_tasks` (`20270414002300`, done) | status and stage `CANCELLED` with `cancelled_at`, `cancelled_by`, `cancel_reason`; `public.ai_studio_task_cancel`, `public.ai_studio_task_restore`; guards on the task and its parts; 27 readers skip cancelled tasks |
| 8b | `ai_studio_scorecard_draft` (`20270414002400`, done) | `public.ai_studio_scorecard_policies` (versions; version 1 the brief's weights as a draft); `public.ai_studio_scorecard_policies()`, `public.ai_studio_scorecard_policy_save` (the Managing Director), `public.ai_studio_scorecard_preview` (current score next to the draft's; nothing stored) |
| 8c | `ai_studio_my_performance` (`20270414002500`, done) | `public.ai_studio_performance_answers`; `public.ai_studio_my_performance()`, `public.ai_studio_performance_acknowledge`; `performance_record_history.action` also ACKNOWLEDGED, CORRECTION_REQUESTED |
| 8 | `ai_studio_scorecard` | policies, rubric ratings, acknowledgement |
| 9a | `ai_studio_command_centre` (`20270414002600`, done) | `public.ai_studio_command_centre()` (numbers; tickets as counts, D8), `public.ai_studio_attention(kind, offset, limit)`; `private.ai_studio_attention_items` (one source for each count and its list), `private.ai_studio_working_cutoff`; two partial indexes |
| 9b | `ai_studio_views` (`20270414002700`, done) | `public.ai_studio_project_view(project)`, `public.ai_studio_person_view(person)` (the Managing Director; tickets as counts, D8) |
| 9 | `ai_studio_command_centre` | `ai_studio_command_centre()`, attention queue, person view |
| 10a | `ai_studio_handover` (`20270414002800`, done) | `public.ai_studio_task_handover(task, handover, request key)`: a `HANDOVER` entry of `ai_studio_task_updates` (no new table) |
| 10b | `ai_studio_knowledge` (`20270414002900`, done) | `ai_studio_kb_links` (seeded), `ai_studio_learnings`; `ai_studio_kb_list/save/archive`, `ai_studio_learnings_list`, `ai_studio_learning_get/save/archive`; `private.ai_studio_seen_projects` |
| 10c | `ai_studio_knowledge_search` (`20270414003000`, done) | `private.search_ai_studio_knowledge`; `public.global_search` with two groups added (`ai_studio_doc`, `ai_studio_learning`) |
| 2-10 | `ai_studio_reminders` (with the phase that needs it) | `ai_studio_reminders_run` |

Why new tables at all: people on a task, links, checklist items, blockers, review rounds, test cases and runs, releases, sprints and
milestones are **one-to-many** records with their own author, time and decision; putting them in `jsonb` on the task would lose
constraints (uniqueness, foreign keys, append-only) and make them unsearchable. Everything shown-not-filtered (technical sections, links)
stays in `jsonb` on the task.

---

## 23. API changes (deliverable 22)

Same layering: route (`server/routes.ts`, AI Studio block) → `aiStudioController` → `AiStudioService` (Zod, strict, in one
"AI Studio developer management" block of `shared/validation.ts`; types in one block of `shared/contracts.ts`) → repository (one RPC). New
service files only if `AiStudioService.ts` grows past readability (`AiStudioReleaseService`, `AiStudioQaService`). Proposed routes:

```
GET  /ai-studio/home                         GET  /ai-studio/board?project&sprint&...
POST /ai-studio/tasks/:id/move               POST /ai-studio/tasks/:id/reassign
GET|POST|DELETE /ai-studio/tasks/:id/people  GET|POST|DELETE /ai-studio/tasks/:id/links
GET|POST|PATCH /ai-studio/tasks/:id/checklist  POST /ai-studio/tasks/:id/blockers, POST /ai-studio/blockers/:id/resolve
POST /ai-studio/tasks/:id/reviews            POST /ai-studio/reviews/:id/decision
GET|POST /ai-studio/tasks/:id/test-cases     POST /ai-studio/test-cases/:id/runs   GET /ai-studio/qa?view=mine|team
GET|POST|PATCH /ai-studio/milestones          GET|POST|PATCH /ai-studio/sprints, POST /ai-studio/sprints/:id/close
GET|POST|PATCH /ai-studio/releases           POST /ai-studio/releases/:id/items, /events, /approve
GET  /ai-studio/workload?from&to             GET  /ai-studio/command-centre, /attention
GET|POST /ai-studio/knowledge                 GET  /ai-studio/tasks/:id/prompt (template data only)
POST /bugs/:id/triage  POST /bugs/:id/duplicate  GET|POST|DELETE /bugs/:id/tasks  GET|PATCH /bugs/sla-settings
```

Existing routes keep their shapes; new response fields are optional. Writes take `clientRequestId` and, where they change a shared
record, `expectedVersion` (409 `CONFLICT`). Lists are paged (≤ 100).

---

## 24. Managing Director: Engineering Command Centre (deliverable 6) [proposal]

Landing page of the Managing Director's AI Studio workspace, in **two calls**: `ai_studio_command_centre()` (counts only) and
`ai_studio_attention(page)` (the queue). Project and person views load when opened.

```
┌ Engineering Command Centre ────────────────────────────────────────────────┐
│ Active projects 6 · Tasks: in dev 21 · review 5 · testing 4 · ready 2       │
│ Overdue 3 · Blocked 2 · Open tickets 14 (Critical 1) · Approvals waiting 4  │
├──────────────── Needs attention ─────────────────────────┬─ This week ──────┤
│ ● 1 critical ticket over its response target (count only) │ Done 12 / plan 15 │
│ ● CRM-0142 High, overdue 2 days, blocked: waiting approval│ Week trend ▁▃▅▆   │
│ ● Release CRM 2.4 Production waiting for your approval   │ Milestones 2 / 5  │
│ ● Developer A: 46 h estimated work due before 12 Dec (cap 28)│                   │
└───────────────────────────────────────────────────────────┴──────────────────┘
```

Attention queue items: ticket **counts** (critical open, untriaged, over response target; D8: no titles), overdue High / Critical tasks, blocked work (> 2 working days),
untriaged tickets, reviews and QA waiting > 1 working day, production releases waiting for approval, returned daily reports, people over
capacity. Each opens the exact record. Every count equals its list (same function, same filter; tested).

Project view (§53 of the brief) and developer view (§54): status, owner, members, milestones, tasks by stage, open tickets, delayed tasks,
dependencies, releases, documentation links; for a person: projects, tasks, overdue, blockers, ticket contributions, reviews, QA, daily and
weekly reports, attendance (existing rules), performance history, pending approvals.

---

## 25. AI-assisted development (Part N) [proposal]

- **Prompt generator:** a template filled **in the browser** from the task (project, key, objective, current and expected behaviour,
  acceptance criteria, technical constraints, references, security and testing requirements, definition of done for the type, "follow the
  repository's CLAUDE.md and AGENTS.md"). Review, edit, copy. No AI API call, nothing stored unless the developer saves it as a link.
- **Session handover:** a `HANDOVER` task update with structured fields (agent used, plan, summary, done, pending, files, decisions, tests
  run and results, blockers, next step, links). It appears in the task history and the daily report. The form says not to paste private
  reasoning transcripts; length-limited.
- Accountability text on the review and QA forms: an agent's claim is not evidence; the developer confirms they ran the tests.

---

## 26. Knowledge base (Part O) [proposal]

- `ai_studio_kb_links`: title, category (project docs, architecture, coding standards, database, security, testing, troubleshooting,
  known issues, ADRs, guides, runbooks, learnings, agent instructions), project, URL or repository path (e.g.
  `docs/engineering/DATABASE_GUIDE.md`, opened on GitHub), description. Seeded with the canonical repository documents. **Links, not copies.**
- `ai_studio_learnings`: problem, root cause, solution, files, decisions, lessons, prevention, tests, limitations, linked task. Offered (not
  required) when a Large / Complex task or a bug fix reaches DONE.
- Both searchable through `global_search` (new section) and the KB page filter.

---

## 27. Performance impact (deliverable 23)

| Screen | Calls on open | Database work |
| --- | --- | --- |
| Home (developer) | session + `ai_studio_home` + deadlines (existing) = 3 | counts over the caller's own tasks (index `assignee_id, status`), ≤ 5 rows per card |
| My Tasks | 1 | paged, ids first (existing `tasks_page` pattern) |
| Board | 1 | ≤ 50 cards per column + exact counts; new index `(project_id, dev_stage)`, `(sprint_id)` |
| Command Centre | 2 | grouped counts over open tasks / open bugs only (partial indexes on open states) |
| Ticket list | 1 | existing `bug_dev_list` + SLA computed for the visible page only |

Expected size: a small department (the developer list holds three people today); even at 30 people and 50 tasks a person a month the task table stays under 100,000 rows in five years.
Budgets from `PERFORMANCE_GUIDE.md`: ≤ 4 calls per landing screen, < 1 s per list function and < 3 s per overview at seeded scale
(500,000 history rows), no per-row function in a `where`, no new Realtime channel, no polling (reload after the person's action; reminders
are server-side). Each phase measures its new functions with `auto_explain` on seeded data and records the numbers in `PERFORMANCE_BASELINE.md`.

---

## 28. Regression testing plan (deliverable 24)

Every phase: `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run test:db`, `npm run test:api` (`AGENTS.md` §6), plus the
AI Studio and bug browser tests it touches. New tests per phase:

- **SQL** (`supabase/tests/ai_studio_<feature>_test.sql`): each function's rules, every "none" cell of §18 (another Team Lead, a member of
  another team, another department, a suspended and a former member, the Super Admin where blocked), idempotency (same `clientRequestId`
  twice), conflicts (`expected_version`), cycles, the definition of done refusals, append-only history, migration run twice.
- **API block** in `api_integration.test.ts` per phase: the routes, strict bodies, 403 / 404 / 409.
- **Unit**: Zod rules, stage mapping, progress weighting, capacity arithmetic, prompt template.
- **Browser** (`ui_*.test.mjs`): new pages at 1280, 768, 430, 390, 360, 320 px; no sideways scroll; bottom tabs; keyboard moves on the board.
- **Kept green:** all existing AI Studio, bug, daily report, performance, search, notification category and schema security tests.
  `run-ai-studio.sh` is updated in Phase 1 (AS-08).
- Nothing runs against the testing or production database; the owner runs migrations.

---

## 29. Future integration compatibility (deliverable 27)

Kept so a later, approved GitHub / CI integration can **add** evidence without rebuilding: stable task keys (branch names like
`claude/CRM-0142-…`), project codes, repository URLs per project, structured review rounds and test runs with an `evidence_source` column
(today only `MANUAL` / `DEVELOPER_SUBMITTED` / `QA_VERIFIED`; later e.g. `GITHUB_VERIFIED`), release records with environments, and the
audit trail. Not built now: no webhook endpoint, no placeholder service, no token storage, no workflow changes.

---

## 30. Phased rollout (deliverable 25)

Each phase is one or more small pull requests into `staging`, each working on its own and before its migration is run (the screen hides
what needs the missing function, `isMissingFunction`).

| Phase | Pull requests | Needs decisions |
| --- | --- | --- |
| 0 | this plan (docs only) | – |
| 1a | audit fixes AS-01..05, AS-09, AS-10 (small migration + text) | – |
| 1b | workspace: lazy pages, router record segment, Home (`ai_studio_home`), My Tasks page, menu regrouping, five phone tabs (staging's `mobileTabs`), e2e menu test updated | – |
| 2a | project codes, task keys, types, complexity, estimates, structured fields, idempotent create | D2 not needed yet |
| 2b | stages, type rules, move / reassign / cancel, richer progress updates | D2, D3, D14 |
| 2c | people on a task, checklist, blockers, notes | D4 |
| 2d | dependencies between tasks, subtasks | – |
| 3a | ticket fields, categories, triage, duplicate, reopening (done; D8 and D9 need no change: the Managing Director still has no access, `SECURITY` is seen by every developer) | D8, D9, D10, D11 |
| 3b | ticket ↔ task links, a task from a ticket (done; the Managing Director reads no ticket from a task, D8) | D8 |
| 3c | SLA settings, measurement, escalation run (done; reply targets only, resolution targets empty; the Managing Director reads counts) | D6 |
| 4a | milestones and sprints (done; project sprints only, cross-project sprints left for later; planners: the Managing Director, the Department Head, the project's lead) | – |
| 4b | the board (done; columns over the stage, moves through `ai_studio_task_move`, filters, "Show more"; opened from the project cards) | – |
| 4c | workload and capacity (done; per person: open work, deadlines, effort due against working days minus leave; judged only with 70% estimated) | – |
| 4d | backlog without an assignee (done; added by the Managing Director, the Department Head or a Team Lead on the project, seen only by them, given with the rules of a new task) | D13 |
| 5 | reviews, test cases / runs / templates, evidence files, QA and completion gate | D4 |
| 5a | code review in rounds (done; the assignee submits, a reviewer on the task or the approver decides; the review moves the task) | D4 |
| 5b | test cases, results and templates (done; results labelled by the database, Developer-submitted or Verified by QA) | D4 |
| 5c | evidence files (done; only the person who recorded a result adds files to it; private, 2-minute links) | D4 |
| 5d | QA decision, completion approval, definition of done (done; Done only through the sign-off, refused with the list of what is missing) | D4 |
| 6a | release records: versions, environments, tasks, approval, deployment, failure, verification and rollback events (done; no task moves) | D5 |
| 6b | release effects on the tasks and "Release verified" in the definition of done (done; Production releases only; the plain move to Deployed kept) | D5 |
| 7a | every kind of work in the daily report, labelled (done; the person's own entries on their own tasks) | D1 |
| 7b | work on other people's tasks in the daily report (done; offered only when the person recorded work on it that day and may still open it; never the person's completion) | D1 |
| 7c | ticket work in the daily report (done; the person's own ticket progress updates of the day; a developer reader reads references and notes, any other reader, the Managing Director included, counts only) | D1, D8 |
| 7d | summaries for a period (done; a person, a Team Lead's team, a project; work entries by kind, tasks worked on and helped on, completed, daily reports by status, ticket updates as counts; a project's without reports or tickets; nothing stored or scored) | D1, D8 |
| 8 | 8a: cancelled tasks (done; D14). 8b: the draft scorecard policy and its side-by-side preview (done; D7). 8c: My Performance, acknowledgement and correction (done; D12) | D7, D12, D14 |
| 9 | 9a: command centre and attention queue (done; the workspace's landing page; tickets as counts; every count the size of its list). 9b: project / person views (done; opened from the command centre; tickets as counts; attendance left to its page) | D8 |
| 10 | 10a: prompt generator and handover (done; the prompt made in the browser, no AI call; the handover's fields only, no reasoning transcript). 10b: knowledge base and learnings (done; links not copies, seeded with the repository's documents; learnings offered on a done Large / Complex task or bug fix). 10c: the knowledge base in the CRM's global search (done) | – |
| 11 | full role × screen-width pass, measurements, regression clean-up | – |

---

## 31. Rollback strategy (deliverable 26)

- Code first, migration later (ADR-0011): every pull request's code works on a database without its migration, so **rolling back the app**
  is a redeploy of the previous build; new columns and tables are ignored by old code.
- Migrations only add columns (nullable / defaulted), tables, check values and function bodies. Each migration's header names the earlier
  function versions to re-run and the `drop function` lines for new functions. No data is deleted, no column changes meaning, `status`
  keeps its values (only `CANCELLED` is added).
- The stage system is reversible: `status` is maintained throughout, so turning stages off (hiding the screens) leaves every older feature
  correct.
- Settings that change behaviour (type rules, SLA, D8 access, scorecard policy) are rows, switchable without a deploy.

---

## 32. Deliverables index (brief §89 → this document)

1 audit §2 · 2 inventory §2.1-2.2 · 3 gap analysis §4 · 4 developer workspace §5 · 5 Team Lead dashboard §5.3 · 6 Managing Director
dashboard §24 · 7 project workflow §7 · 8 task assignment §8, §10 · 9 lifecycle §9 · 10 ticketing §12 · 11 ticket-task §13 · 12 sprint / Kanban §11 ·
13 code review §15 · 14 QA §16 · 15 releases §17 · 16 reports §19 · 17 performance §20 · 18 permission matrix §18 · 19 wireframes §5.2, §6,
§24 · 20 navigation mapping §5.1 · 21 database §22 · 22 API §23 · 23 performance impact §27 · 24 regression plan §28 · 25 rollout §30 ·
26 rollback §31 · 27 future integration §29. Problems found: §3. Decisions: §1.

---

## 33. Progress log

| Date | Phase | What | Branch / PR |
| --- | --- | --- | --- |
| 2026-12-06 | 0 | Read-only audit of AI Studio (19 migrations, API, 17 screens, tests), Developer Bugs (7 migrations), shared infrastructure; this plan. No code, no migration, no test run (documentation only) | `claude/amazing-pascal-ilo0v9` |
| 2026-12-06 | 1a | Audit fixes AS-01 to AS-05, AS-09, AS-10, AS-13 (migration `20270411000100_ai_studio_dev_audit_fixes.sql`); the Managing Director's *Performance* page in the AI Studio workspace; Wallet hidden there. Test `ai_studio_dev_audit_fixes_test.sql`, API block "AI Studio Phase 1a audit fixes" | `claude/ai-studio-1a-audit-fixes` |
| 2026-12-06 | 1b | Home (`ai_studio_home`, migration `20270414000100`), My Tasks, task addresses `/my-tasks/<id>`, menu regrouped, five phone tabs (first an opt-in `bottomTabs` in `DashboardShell`; replaced by staging's `mobileTabs` when staging gained its own phone tab bar), lazy pages (AS-11). AS-08 partly: the e2e menu / My Tasks / Managing Director assertions are updated; the e2e script still fails later at the daily report steps, which use the one-task report form removed by `20270312000100` (open, see AS-08) | `claude/ai-studio-1b-workspace` |
| 2026-12-06 | 2a | Project codes and task IDs (`CRM-0142`, given on insert from the project counter; existing tasks numbered when a project first gets a code), task type, complexity, estimate, start date, business objective, acceptance criteria, technical sections, `original_due_date`, `version` (optimistic concurrency), `client_request_id` (AS-06); project owner, lead, start date, priority, repository links. Migration `20270414000200_ai_studio_task_fields.sql`; tests `ai_studio_task_fields_test.sql`, `ai_studio_task_fields.test.ts`, API block "AI Studio Phase 2a". Deferred: `PLANNING` status, search by ID, *Critical* label | `claude/ai-studio-2a-task-fields` |
| 2026-12-06 | 2b | Development stage beside the status (`dev_stage`, kept in step with the status by one trigger both ways), rules per task type (`ai_studio_task_type_rules`, D3; the Managing Director changes them), `ai_studio_task_move` (assignee hands on, approver moves on / sends back / completes / reopens with a reason; row lock, version, request key), `ai_studio_task_reassign` (reason, the rules of giving a task), history kinds and `stage_from` / `stage_to`, `reopen_count`. Migration `20270414000300_ai_studio_dev_stages.sql`; tests `ai_studio_dev_stages_test.sql`, `ai_studio_dev_stages.test.ts`, API block "AI Studio Phase 2b". Deferred: `CANCELLED` (Phase 8, which redefines the status readers: every one must learn it), richer progress updates (2c) | `claude/ai-studio-2b-stages` |
| 2026-12-06 | 2c | People on a task (`ai_studio_task_people`: contributor, code reviewer, QA reviewer under the rules of giving a task; D4 separation), checklist (`ai_studio_task_checklist`), blockers (`ai_studio_task_blockers`, a repeated raise is one blocker), notes from the people on a task (`CONTRIBUTION`, request key); *Helping on* in My Tasks; `blocked` on task rows. The lists keep `ai_studio_can_see_task`. Migration `20270414000400_ai_studio_task_work.sql`; tests `ai_studio_task_work_test.sql`, `ai_studio_task_work.test.ts`, API block "AI Studio Phase 2c". `CANCELLED` moved to Phase 8 (it must change every status reader, which Phase 8 redefines anyway). Split: dependencies and subtasks are Phase 2d | `claude/ai-studio-2c-task-work` |
| 2026-12-06 | 2d | Dependencies between tasks (`ai_studio_task_links`: depends on, relates to, duplicate of; a circle is refused under an advisory lock), the assignees of waiting tasks told when the task they wait for is completed (trigger, once per pair), subtasks (`parent_task_id`, one level, same project, at most 50; `ai_studio_subtask_create` reuses `ai_studio_task_create`), the window's parent / subtasks / links (only tasks the caller may open; the others counted). Migration `20270414000500_ai_studio_task_links.sql`; tests `ai_studio_task_links_test.sql`, `ai_studio_task_links.test.ts`, API block "AI Studio Phase 2d" | `claude/ai-studio-2d-links` |
| 2026-12-06 | 3a | Tickets: five more categories; optional details on Raise an Issue (application, module, page, expected / actual, effect on work, where, device / browser / system started from the browser); the developer-team lead's triage (category, priority, application, module, effect; on the loaded version; `TRIAGED` event and audit) and "duplicate of" (by reference, always the original; the reporter reads its reference and status); To triage (oldest first) and Duplicates lists; Closed / Rejected / Duplicate reopened by the lead only, every reopening counted (`reopen_count`). Not done from §12.1: the page address is not pre-filled (the form does not know the page the person came from), and phones keep the existing file picker. Migration `20270414000600_dev_ticket_triage.sql`; tests `dev_ticket_triage_test.sql`, `dev_ticket_triage.test.ts`, API block "Developer tickets Phase 3a" | `claude/ai-studio-3a-ticket-triage` |
| 2026-12-06 | 3b | Tickets linked to AI Studio tasks (`dev_bug_task_links`: by task ID, at most 20, a note; removed by whoever linked it, the lead or the task's editor), a task created from a ticket through `ai_studio_task_create` (its rules and request key; the form starts from the ticket, the database copies nothing), the reporter told "Work scheduled" and shown "Linked work done" without seeing the tasks, `TASKS_DONE` when every linked task is completed (a trigger; the ticket stays open for a developer to resolve), the task window's tickets for developers only (D8). Re-running an older bug migration no longer narrows a check list a later one widened. |
| 2026-12-06 | 3c | Reply targets in working time (`dev_bug_sla_targets`: the brief's table, escalation at twice the target, no resolution target yet; `dev_bug_sla_settings`: 10:00 to 19:00 India time on working days, Urgent every day optional, measured from when switched on), measured from the ticket's history (acknowledged, first reply, investigation, resolved, waiting for the reporter), the clock on the team's rows and ticket, escalation in the 5-minute run (the lead and the primary contact once; the Managing Director a count once per ticket, D8), the settings card on AI Studio's Projects page (the Managing Director edits, audited; developers read). |
| 2026-12-06 | 4a | Milestones (`ai_studio_milestones`: target date, person responsible, what done means, waits for another milestone never in a circle; done only with every task finished or an audited reason) and sprints (`ai_studio_sprints`: at most 8 weeks, one running per project, closing freezes the numbers and carries the unfinished tasks to the next planned sprint or out of any sprint, `carried_over_from`); a task's milestone and sprint in the task window (history and audit); the plan on each project card. Planners: the Managing Director, the Department Head, the project's lead. | `claude/ai-studio-4a-milestones-sprints` |
| 2026-12-06 | 4b | The project board (`ai_studio_board`, read only): Backlog, Assigned, In development (with Planning), Code review, Testing, Release (Ready for release, Deployed), Done (14 days); exact counts, 50 cards a column with "Show more" (at most 500), newest change first; filters sprint / no sprint / person / type / priority / blocked / overdue; cards only of tasks the reader may open (the others counted); each card carries the moves its reader may make, made with `ai_studio_task_move` ("Move to" on every screen, drag on a wide one; a reason asked first where needed; a drop not allowed changes nothing). Opened from the project cards. The Backlog column stays empty until D13 (4d) | `claude/ai-studio-4b-board` |
| 2026-12-06 | 4c | Workload and capacity (`ai_studio_capacity`, read only, and the hours of a working day, `ai_studio_workload_settings`, Managing Director only, audited): who is listed is the plan's §18 (a member themselves, a Team Lead their team, the Managing Director and the Department Head all of AI Studio); per person the open work by stage, overdue, blocked, on hold, without a due date, the next three deadlines the reader may open, the effort due in the window (estimate × (1 − progress), the unestimated counted, a range) against the capacity (working days left minus approved leave, a half day half, × the hours of a day); the load judged only with 70% of the tasks due estimated. The card on AI Studio's Projects page | `claude/ai-studio-4c-workload` |
| 2026-12-06 | 4d | The backlog without an assignee (D13 (a)): `assignee_id` may be empty only in Backlog (a check and a trigger); `ai_studio_backlog_add` (the Managing Director, the Department Head, a Team Lead on the project or its lead; the task fields and request key of a new task; nobody told) and `ai_studio_backlog_assign` (the rules, history, audit and notices of a new task; to Assigned; a conflict if someone has it or the screen is stale); seeing and changing an item nobody has only for those people, every assigned task answered as before (old and new helper bodies compared in the test); reassigning one refused; the board's "+ Add to the backlog", "Give to…" and "Not assigned" filter; "Give to…" in the task window | `claude/ai-studio-4d-backlog` |
| 2026-12-06 | 5a | Code review in rounds (`ai_studio_task_reviews`, kind `CODE`; the table holds the four kinds of §15): the assignee submits (summary, links typed and never verified, files, decisions, limitations; a request key), from In development (the task moves to Code review) or Code review; a new round supersedes the earlier ones; a reviewer on the task or the approver decides the latest round, never the assignee nor the submitter; approved moves the task on (or waits for the approver when Done is next), changes requested or rejected sends it back with comments; decided rounds and submissions cannot change (trigger). `private.ai_studio_next_stages`: no plain move into or out of Code review where the type needs it, the approver keeps "send back"; every other stage unchanged (compared in the test). The *Code review* section of the task window | `claude/ai-studio-5a-code-review` |
| 2026-12-06 | 5b | Test cases (`ai_studio_test_cases`: by hand, from a template or from the acceptance criteria; the assignee, the editors and the QA reviewer write the plan; a case that was run is never rewritten, and is removed only by an editor or the QA reviewer with a reason; nothing deleted), results (`ai_studio_test_runs`, append-only: in progress, passed, failed, blocked, not applicable; counts as typed; output excerpt; up to 5 links; *Verified by QA* only for the task's QA reviewer who is not the assignee, decided by the database; failed / blocked tell the assignee), templates (five seeded; the Managing Director keeps them, versioned). The *Tests* section of the task window and the *Test templates* card. Phase 5 re-split: 5c evidence files, 5d QA decision, completion and definition of done | `claude/ai-studio-5b-test-cases` |
| 2026-12-06 | 5c | Evidence files of a test result (`ai_studio_test_evidence_files`, private bucket `ai-studio-evidence`: PNG, JPEG, WebP, PDF; 5 MB; 10 a result; a log is pasted into the result, text files are not taken because the shared content check refuses `text/plain`): only the person who recorded the result adds files, while the task is open; booked by the database, uploaded with a signed single-use link, the stored object checked (exists, size, first bytes) before it is ready; never replaced or deleted; whoever may open the task reads them through 2-minute links | `claude/ai-studio-5c-test-evidence` |
| 2026-12-06 | 5d | The QA decision (a QA round: a QA reviewer on the task or the approver, never the assignee; approve needs a recorded result, every required case passed or not applicable, every criterion met; more testing stays; returned goes back to development and the code approval no longer applies), the completion (the assignee asks at the last stage with the summary, the documentation answer and the limitations; the approver signs it off, asks for changes or returns it; a type without an approver completes on the request), the definition of done (`private.ai_studio_done_checks`: approvals count only since the work last went into development; deployed now, verified with Phase 6). Done is never a plain move of a typed task; the progress form does not complete one; QA reviewers are told when a task enters Testing. The *Sign-off* section of the task window | `claude/ai-studio-5d-signoff` |
| 2026-12-06 | 6a | Release records (`ai_studio_releases`: version unique per project, environment, notes, planned date, the person responsible, limitations, rollback reference; tasks of a type that needs a release, Ready for release or Deployed, in no other open release of the same environment; events append-only): the Managing Director, the Department Head or the project's lead plans; the project's lead or an administrator approves (D5); the planners or the person responsible record the deployment, failure, verification and rollback; a change after approval withdraws it; tasks a reader may not open are counted, not named. No task moves in 6a. The *Releases* panel of a project | `claude/ai-studio-6a-releases` |
| 2026-12-06 | 6b | A Production release recorded as deployed marks its tasks in Ready for release as Deployed (a stage line naming the release, audit, the assignee told); a rollback sends back those it marked unless another deployed Production release holds them, never a completed task; other environments move nothing. "Release verified" joins the definition of done of a type that needs a release (verified since the work last went into development). The approver's plain move to Deployed is kept. The event form says what it does to the tasks first | `claude/ai-studio-6b-release-effects` |
| 2026-12-06 | 7a | The daily report shows every kind of work the person recorded that day on the tasks they pick (progress, stage moves, review steps, test results, QA decisions, blockers, handovers, reopening, contributions), each labelled, counted by kind; changes to the task and other people's entries are not included; the submission references and compares the same list; the approval chain unchanged (D1) | `claude/ai-studio-7a-report-activity` |
| 2026-12-06 | 7b | The daily report also offers each task of someone else on which the person recorded work that day and may still open (marked "Helping", with whose it is); only the person's own entries; never counted as the person's completion, in progress or on hold; each task's role kept with the submitted report (`ai_studio_report_tasks.role`). Split: ticket work is 7c, summaries for a period 7d | `claude/ai-studio-7b-report-helping` |
| 2026-12-06 | 7c | The person's own ticket progress updates of the day join their daily report by themselves (shown in the form, even with no task); a reader on the Developers team reads the reference, status and note, any other reader (the Managing Director included, D8) counts only; nothing else of a ticket; the submission references and compares them (`dev_bug_events.uid`, `ai_studio_report_ticket_events`) | `claude/ai-studio-7c-report-tickets` |
| 2026-12-06 | 7d | Work summaries for a period (`ai_studio_work_summary_period`): a person (themselves, their Team Lead, the Department Head, the Managing Director), a Team Lead's team, a project (a Team Lead on it, the Department Head, the Managing Director); up to 93 days; counted from what is recorded, nothing stored or scored; tickets as counts only (D8). The *Work Summary* tab of the Daily Report pages | `claude/ai-studio-7d-work-summaries` |
| 2026-12-06 | 8a | Cancelled tasks (D14): the person who gave a task, the assignee's Team Lead, the Department Head or the Managing Director cancels it with a reason (not the assignee alone; not a completed task, one with open subtasks or one in a release not deployed yet) and restores it to the stage it had. A cancelled task is left out of open work, counts, workload, the weekly figures and AI Studio's performance, and of the default task lists (a *Cancelled* filter shows them); nothing on it or hanging off it can change until it is restored (database guards). Delete stays for a task made by mistake. The 5d API block of 6b now expects the *Release verified* check (6b fix). |
| 2026-12-06 | 8b | The draft scorecard (D7): version 1 is the brief's weights stored as a draft; only the Managing Director changes it (whole-number weights that add up to 100, the team contribution target, a note; audited); a *Scorecard (draft)* tab on the performance page shows, per Team Member, the current automatic score next to the draft's, each category from what is recorded (code and QA review rounds, reopened tasks, deadlines, review follow-up, reviews and work for others, daily reports) with its evidence; no data is left out and re-weighted, never zero; cancelled tasks are left out. Readers: a Team Lead (their members), the Department Head, the Managing Director. Nothing changes a performance record or the current score; there is no approval or switch-over yet (a later step for the owner, after running both side by side). |
| 2026-12-06 | 8c | My Performance (D12): an AI Studio Team Member reads their own approved performance records (score, rating, the reviewer's remarks, the figures) and acknowledges each one or asks for a correction with remarks; one answer per version of the record (a record changed afterwards is asked again); the answer is in the record's history and the audit trail; a correction asked for tells the reviewer (`REPORT_PERFORMANCE_CORRECTION_ASKED`), who corrects it with the existing functions. Team Leads, other departments and the records themselves unchanged. |
| 2026-12-06 | 9a | The Engineering Command Centre (plan §24, D8): the Managing Director's landing page in the AI Studio workspace. The department in numbers (projects, open tasks by stage, overdue, blocked, on hold; tickets as counts only; what waits for a decision; this week and six weeks of completed tasks) and seven attention lists (overdue High / Urgent, blocked > 2 working days, reviews and completions waiting > 1 working day, Testing > 1 working day, Production releases waiting for approval, returned daily reports, over capacity), each count the size of its list (one database function for both), opened 20 at a time; each item opens its record. Nothing written. |
| 2026-12-06 | 9b | The project and person views of the command centre (plan §24, D8): a project's people, open tasks by stage, overdue / blocked / waiting tasks, milestones, releases, links and its tickets as numbers; an AI Studio person's projects, open tasks, the last 30 days in numbers (ticket updates as a count), what waits for them, capacity and approved performance. Opened from a *Projects and people* card or a person over capacity. Read only. |
| 2026-12-06 | 10a | The prompt and the handover (plan §25): in the task window, the people working on an open task make a starting prompt for an AI coding agent from the task (in the browser; editable; copied; it points to the repository's `CLAUDE.md` and `AGENTS.md`; no AI service is called) and leave a handover at the end of a session (summary and next step required; plan, done, pending, files, decisions, tests, blockers, links optional; no other field). It is a `HANDOVER` entry of the task's history, counts in the daily report and tells the assignee. |
| 2026-12-06 | 10b | The knowledge base and learnings (plan §26): a *Knowledge Base* page for every AI Studio role; documents as links (a web address, or a repository path opened on GitHub as a plain link), seeded with the canonical documents; learnings (problem, root cause, solution, files, decisions, lessons, prevention, tests, limitations) on a task or a project, offered when a Large / Complex task or a bug fix is done. An entry of a project only for the people who see it; anyone adds, the author or a Team Lead / the Managing Director changes and archives. The global search section is not built yet. |
| 2026-12-06 | 10c | The knowledge base in the CRM's global search (plan §26): documents and learnings are two new groups of Ctrl / Cmd + K, after every earlier group, with the knowledge base's own rules; a result opens the Knowledge Base on that document or learning. `global_search` is otherwise unchanged (its latest body copied, two groups added). |
| 2026-12-06 | 11 | The role × screen-width pass (§28): every page of every AI Studio role's menu at 1280 to 320 px in the real dashboards (one overflow found and fixed: the Weekly Reports status filter at 320 px); a cancelled task's sections offer nothing (the known limit of 8a). Measured at 50,000 tasks and 500,000 history rows (`PERFORMANCE_BASELINE.md` §3.7): four screens over budget, one cause (AS-14). |
| 2026-12-06 | 11b | AS-14: who may see a task is worked out once per call (`20270414003100`, `private.ai_studio_task_scope`) in the task lists, the overview, the project list and global search; the same answers (the old bodies kept and compared in `ai_studio_task_visibility_fast_test.sql`, and at 50,000 tasks). At that scale the Team Lead's team list went from 15 s to 40 ms, the overview from 7 s to 71 ms, search from 2 to 8 s to 75 to 163 ms, the project list from 1 to 2 s to under 100 ms (`PERFORMANCE_BASELINE.md` §3.7). |

**Current state.** Phases 0, 1a (merged, #430), 1b, 2a, 2b, 2c, 2d, 3a, 3b, 3c, 4a, 4b, 4c, 4d, 5a, 5b, 5c, 5d, 6a, 6b, 7a, 7b, 7c, 7d, 8a, 8b, 8c, 9a, 9b, 10a, 10b, 10c, 11 (the role × width pass, a cancelled task's sections, the measurements at 50,000 tasks) and 11b (AS-14, the visibility set) are done, each a pull request stacked on the previous one into `staging`. **Exact next step:**
The owner's review of the stacked pull requests. At 50,000 tasks only the Managing Director's Command Centre is still near its budget (2.4 to 2.9 s, under the 3 s of §27); it has its own counts and was not part of AS-14. Open question for the owner: should AI Studio's Team Leads also see their own approved records (D12 names the members; not built). Open for the owner: when to approve the draft scorecard and switch the scores over (not built; D7 says after running both side by side). Reports of SLA breaches per month are not built yet (open).
Open from 1b: rewrite the daily-report half of `supabase/tests/e2e/ai-studio.e2e.mjs` for the consolidated report form (AS-08).
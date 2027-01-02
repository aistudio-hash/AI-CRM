# Roles, designations and permissions

## Designations (Task 06)

The two top designations were renamed. **Only the names people see changed.** The internal role keys, the database enum values, the
JWT claims, the API parameters and every permission check are unchanged, so renaming a role grants nothing and takes nothing away.

| Internal key (unchanged) | Old designation | New designation |
| --- | --- | --- |
| `SUPER_ADMIN` | Super Admin (also called "the CEO" in the meeting-approval features) | **Managing Director** |
| `DEPARTMENT_HEAD` with `profiles.is_operations_head = true` | Operations Head | **CEO** |
| `DEPARTMENT_HEAD` | Department Head | Department Head |
| `TEAM_HEAD` | Team Lead | Team Lead |
| `TEAM_MEMBER` | Team Member | Team Member |

**Hierarchy:** Managing Director → CEO → Department Head → Team Lead → Team Member. Parallel departments, Sales / Support functions,
Technical Consultants, Meta Verifiers, HR roles and every reporting line stay as they were.

A CEO still sees only the departments and functions assigned to them (`operations_head_departments`, `private.scopes_of`): a Support CEO
does not see Sales.

### Where the names come from

**`shared/roleNames.ts`** is the single source:

- `ROLE_DISPLAY_NAMES`: the designation of each role. `src/lib/auth/roleMapping.ts` (`ROLE_LABELS`, `OPERATIONS_HEAD_LABEL`) reads it.
- `relabelRoles(text)`: converts **system text** written in the internal wording to the new designations, in one pass:
  - "Super Admin" → "Managing Director";
  - "Operations Head" → "CEO";
  - the internal "CEO", which means the Super Admin, → "Managing Director".
- `designationLabel(value)`: shows a stored designation value (e.g. "Operations Head" saved on an employee record) with the new
  name. Exact matches only; a designation someone typed is shown as written.

**Rule for developers:** text written by the **database** and the **server** keeps the internal wording ("Super Admin", "Operations
Head", and "CEO" for the Super Admin). It is converted exactly once, where it reaches a person:

| Where | How |
| --- | --- |
| API errors (server and database messages, validation messages) | `AppError.toBody()` in `server/http/errors.ts` |
| Errors from direct Supabase calls in the browser | `errorMessage()` in `src/lib/api/client.ts` |
| Notifications in the app (bell, Notification Center) | `toAppNotification()` in `src/context/NotificationContext.tsx`: the title always; the body unless someone wrote it (chat, announcements) |
| Database labels shown on screens | `relabelRoles(m.kindLabel)` for meeting kinds; `relabelRoles(x.roleLabel)` in meeting summaries; `designationLabel()` for designation lists and the HR directory |

**Never** run `relabelRoles` on:

- text that already uses the new names: it would read the new "CEO" as the old one;
- what a person wrote: chat, notes, notices, customer data.

Screens' own text (`src/`) is written with the new names directly. It was converted once with a TypeScript syntax-tree script that
changed only string literals, template text and JSX text, never identifiers, keys or comments.

**What was deliberately not renamed:**

- role keys and values: `SUPER_ADMIN`, `is_operations_head`, `OPERATIONS_HEAD`, `CEO_MEETING`, routes, component and function names;
- the stored designation value "Operations Head", which is data and is shown through `designationLabel`;
- comments and the database's own messages: about 720 SQL strings, converted at display instead of being rewritten in hundreds of
  functions;
- historical records.

**A real rename of the keys** would need a separate, backward-compatible migration: new enum values alongside the old ones, a
dual-read period, then a cut-over. It is not needed for this change.

## Who may do what (summary)

The database enforces every rule (`security definer` functions and RLS); the API checks again; the screens only follow.

| Capability | Managing Director (`SUPER_ADMIN`) | CEO (Operations Head) | Department Head | Team Lead | Team Member | HR staff |
| --- | --- | --- | --- | --- | --- | --- |
| Company-wide dashboards, reports, audit log | yes | — | — | — | — | HR views only |
| Departments and functions | all | assigned ones only | own (and any extra function given) | own team | self | all (HR modules) |
| Attendance register and locations of others | yes | no (lunch durations in scope only) | no | no | no | yes |
| Team attendance status (see `docs/ATTENDANCE_MANAGEMENT.md`) | all | departments in scope | own departments in scope | — | — | all |
| Approve attendance corrections | yes | in scope | in scope | — | — | yes |
| Approve the Managing Director's meeting requests | only the Managing Director | — | — | — | — | — |
| Meeting Decisions (meeting summary reports) | yes | own scope's summaries | own scope's summaries | own team | attended | — |
| Create Department Heads / CEOs | yes | no | no | no | no | request only |
| Delete CRM Profile (soft deletion; `docs/DELETE_CRM_PROFILE.md`) | yes, any department (never a Managing Director) | no | no | no | no | only the HR members named for Team Members (any department); a Department HR: Team Leads / Team Members of their own department |

Details live with each feature:

- `docs/OPERATIONS_HEAD.md` and `docs/FUNCTION_SCOPES.md` (CEO scopes);
- `docs/CEO_MEETING_APPROVAL.md` (the Managing Director's time);
- `docs/MEETING_SUMMARIES.md`;
- `docs/ATTENDANCE_PUNCH.md` and `docs/ATTENDANCE_MANAGEMENT.md`;
- `docs/DELETE_CRM_PROFILE.md` (Delete CRM and Deleted CRM Profiles).

Those documents were written before the rename and may still say "Super Admin" or "Operations Head": read them as "Managing Director"
and "CEO".

## Dashboard Explorer (docs/DASHBOARD_EXPLORER.md)

| Who | Dashboard Explorer | Improvement requests |
| --- | --- | --- |
| Managing Director (`SUPER_ADMIN`, active) | Previews every position's dashboard with demonstration data in an isolated frame (no employee account, session or record) | Sends and follows them |
| CEO (`DEPARTMENT_HEAD` + `is_operations_head`) | No | No |
| Department Head, Team Lead, Team Member | No | No |

The database functions check the caller (`private.dashboard_explorer_actor`); the CEO flag grants nothing here.

## HR Assistant = HR Head (migration 20270427000100)

Owner decision, 10 Dec 2026: the company has one HR Assistant and two HR Recruiters and no HR Head, so the HR Assistant does everything the
HR Head did. The HR Admin Head role stays in the system, unused for now.

| | Before | Since 20270427000100 |
| --- | --- | --- |
| Who counts as HR leadership (`private.is_hr_leadership()`) | Managing Director, HR Department Head | Managing Director, **every active HR member who is not an HR Recruiter** (Department Head, Team Lead, Team Member; with or without the "HR Assistant" designation) |
| Allocate vacancies, all recruitment, correct a final decision | HR Department Head | + HR Assistant |
| Set HR designations | HR Department Head | + HR Assistant, **never their own** (Managing Director excepted) |
| Letter and offer templates, paid-leave settings, office locations | HR Department Head | + HR Assistant |
| Review / internship decisions (Extend, Not confirm, Hold), exceptional decisions | HR Department Head / Team Lead | + HR Assistant, never for themselves |
| Telecaller performance settings, final placement after training | HR Department Head | + HR Assistant |
| Told about waiting vacancies, new applications, failed candidate e-mails | HR Department Head | + HR Assistant |

Unchanged: HR Recruiters keep their own-vacancy limits; Super Admin-only actions; nobody decides their own confirmation.

Since `20270428000200`, the automatic steps that name ONE HR person use `private.hr_default_reviewer()`: the HR Department Head if there
is one, otherwise the longest-serving active HR member who is not an HR Recruiter (an "HR Assistant" designation first), never the employee.
They are the HR reviewer of a confirmation / internship review (`rv_assign`), who in HR is told a review was decided (`rv_tell`), and the HR
reviewer of a telecaller's performance review (`tc_hr_reviewer`; a reviewer set in the policy still wins). A Recruiter is never picked.

## HR test invitations: one set of rules (migration 20270501000100)

Owner decision, 11 Dec 2026. Inviting a candidate to a portal test follows the same rules for HR staff (`public.hr_career_invite`) and for HR
Recruiters (`public.recruiter_assessment_invite`): the question set must not be archived, and a set made for a department can only be sent to a
vacancy of that department (a set with no department, a general one, can go anywhere). The refusals read the same:
`VALIDATION_ERROR: This question set is archived...` and `...is for another department...`. The training-day invitation
(`hr_career_training_invite`) is unchanged. The migration reads `archived_at` and `department_id` as JSON, so a database that has not run the
question bank migration (20270424000100) behaves as before.

## Add Team Member from a selected candidate (migration 20270501000200)

Owner decision, 11 Dec 2026. On the HR dashboard, the candidate's Offer, joining & induction screen has **Add as team member** once the candidate is
selected (stage SELECTED, JOINING, TRAINING or COMPLETED). It opens **Employee Requests** with the form already started from the application:
name, e-mail (the candidate's sign-in address), phone, the joining date of the offer (an accepted offer's, else the released or draft one) and
the department of the position. A banner names the candidate and the position and says to check every field; **Clear** empties the form.

- **Read only.** `public.hr_candidate_employee_prefill(application)` only reads. The request is made with the ordinary form and goes to the same
  approver as any employee request; nothing about who may add an employee changes. The role, side, birth date, blood group and emergency
  contact (which an application does not hold) stay for HR to fill in.
- **Who:** HR staff (the HR Assistant and the HR Admin Head) and the Super Admin. An HR Recruiter, another department, an employee and a candidate
  are refused. Only a selected candidate can be read.
- **API:** `GET /hr/recruitment/careers/applications/:id/employee-prefill` (route, controller, service, repository, then the function).
- The screen asks through `src/components/employees/candidatePrefill.ts`; a request made before the Employee Requests page is on screen waits and
  is used once. The form accepts a joining date up to a year ahead, so a far-away offer date has to be corrected by HR.

## Task Reports: View Report (docs/TASK_REPORTS_VIEW_REPORT.md)

| Who | Reads an employee's submitted daily reports (Task Reports > Reports > View Report) |
| --- | --- |
| Superadmin | Every department's Team Leads and Team Members and the Department Heads (not AI Studio, which has its own reports) |
| Operations Head | The people of the departments they are in charge of |
| Department Head | The Team Leads and Team Members of their department (their division and team scope) |
| Team Lead | Their own Team Members |
| Team Member, HR as such, client, visitor | No |

Checked in the database (`public.employee_daily_reports`: the person must be in the caller's `private.daily_report_people()`, every report passes `private.can_view_report()`); the screen decides nothing.

## Task screens: the names of the people on a task (migration 20270509000200)

Decision, 16 Dec 2026 (a bug: "Unknown" instead of a name in Team Tasks). The task screens look a name up in the list of `profiles` the signed-in person
may read, but a task is readable under a wider rule than a profile is: an Operations Head reads the task they gave the Department Head of **another
department** (and that head's department is outside the Operations Head's active one), a Department Head reads "Assigned by <Operations Head>", and a
person who changed team stays on the tasks they already had. The task was visible, the profile was not, and the row read "Unknown".

* **Row-level security on `profiles` is unchanged.** Nobody can list more people than before; the pickers (who may be given a task) still use the old list.
* **New, read only:** `public.work_task_people()` returns the name, role, team, department, status and job title (nothing else: no e-mail, phone, address,
  document) of the people on the tasks, and on the task updates, **that the caller may already read**. `private.work_task_people(uuid[])` does the work and
  keeps working if it is called with made-up ids: it returns a person only if the caller may read that profile anyway, or may read a task the person is on.
* **Migration 20270516000100** (a 403 `permission denied for schema private` on a database where `authenticated` has no USAGE on `private`): the function the screens call is now an invoker wrapper over `public.work_task_people_for(uuid[])`, a SECURITY DEFINER door to the same private helper, which makes the same checks. Nothing is granted on `private`; who is returned is unchanged.
* **Screens:** `useWorkTasks()` returns `people` (offer as a choice) and `directory` (look a name up: `nameOf`, `isDirectMemberTask`). Before the migration is
  run the call fails quietly and the screens behave as before.
* **Not changed:** who may read, give or change a task; the Daily Reports panel (`public.employee_daily_reports` already read the profile on the server).
* **No data repair is needed.** `work_tasks.assignee_id` and `assigned_by` are `NOT NULL` foreign keys to `profiles`: a task cannot point at a missing profile.
  Every "Unknown" was a profile the caller's scope hides, not a broken record. `supabase/diagnostics/work_task_names_check.sql` (read only) shows it on a live database.
* **Tests:** `supabase/tests/work_task_people_test.sql` (each role, the refusals, and that `profiles` is still hidden) and `supabase/tests/ui_task_names.test.mjs`.

## Sales Automation API (docs/SALES_AUTOMATION_API.md, migration 20270518000100)

| Capability | Managing Director | CEO | Department Head | Team Lead / Member | External Sales Automation system (integration key) |
| --- | --- | --- | --- | --- | --- |
| Create, change, disable, rotate, read the audit of an integration | yes | no | no | no | no |
| Read leads, activities, departments, employees through `/api/v1/sales-automation` | no (uses the CRM) | no | no | no | only the Sales departments ticked for its key; read only |
| See an employee's e-mail in the feed | sets "share employee e-mail" per integration | — | — | — | only when the Managing Director allowed it |
| Support-owned customers, other departments, other CEOs' departments | — | — | — | — | never |
| Switch "lead upload" on or off for a key (migration 20270527000100) | yes | no | no | no | no (off by default for every key) |
| Upload leads from a Google Sheet (`POST /leads/bulk`, docs/SALES_LEADS_SHEETS_UPLOAD.md) | no (uses Upload Leads) | no | no | no | only a key that has lead upload ON, only into its ticked departments; the lead goes to an active Sales employee of that department, else the Sales Department Head |
| Read the import history and the failed rows of an upload | — | — | — | — | only the key that made the upload |

### Upload Leads from an employee's own Google Sheet (migration 20270709000200, docs/PERSONAL_LEAD_SHEET.md)

| Capability | Sales Team Member | Sales Team Lead | Sales Department Head | Support, Accounts, HR, others |
| --- | --- | --- | --- | --- |
| Get, replace or cancel their own key; see their own totals and history | yes | yes | yes | no |
| Upload leads from the sheet (saved as that person) | their own leads | theirs and their team's | their Sales teams' | no |
| Preview: check rows without saving | yes | yes | yes | no |
| See or cancel somebody else's key | no | no | no | no |

The key follows its owner: it stops working when the person is suspended or may no longer upload leads.

### Customer interest and sales pitch on a lead (migration 20270528000100, docs/SALES_SERVICE_INTEREST_PITCH.md)

All of it is read and written through database functions that check the lead with the same rule as the lead itself (`can_access_customer`): the
owner, the Team Lead who sees that owner, the Department Head of the department, the Managing Director. Anyone else gets "not found".

| Capability | Managing Director | Department Head | Team Lead | Team Member (owner) | Anyone else (another member, Support, Accounts, clients) |
| --- | --- | --- | --- | --- | --- |
| Read a lead's interests and pitches | yes | own department | own team's leads | own leads | no (404) |
| Note package, price told, billing, quantity, remarks; set Interested / Quoted | yes | own department | own team's leads | own leads | no |
| Record a pitch (append only, never edited or deleted) | yes | own department | own team's leads | own leads | no |
| Set Purchased or Activated by hand | no, never | no | no | no | no: Purchased follows Accounts, Activated follows Support |
| Change anything once the lead is converted (onboarding or customer) | no | no | no | no | no (409) |
| Create or change a service package | yes | no | no | no | no |

### Sales stage and stage history on a lead (migration 20270529000100, docs/SALES_STAGE_HISTORY.md)

Read and written through `lead_stage` and `lead_stage_set`, which check the lead with `can_access_customer`. The history table has no grant.

| Capability | Managing Director | Department Head | Team Lead | Team Member (owner) | Anyone else (another member, Support, Accounts, clients) |
| --- | --- | --- | --- | --- | --- |
| Read the stage and its history | yes | own department | own team's leads | own leads | no (404) |
| Move a lead between the open stages | yes | own department | own team's leads | own leads | no |
| Mark a lead Lost (reason required) and reopen it (note required) | yes | own department | own team's leads | own leads | no |
| Set Won by hand | no, never | no | no | no | no: Won follows Accounts |
| Change the stage while Accounts has the lead, or after conversion | no | no | no | no | no (409) |

### Pipeline overview and stage board (migration 20270604000100, docs/SALES_PIPELINE_BOARD.md)

Read only, through `sales_pipeline_overview` and `sales_pipeline_leads`; the scope is applied on the row, with the same rule as the lead itself.

| Capability | Managing Director | Department Head | Team Lead | Team Member | Anyone else (Support, Accounts, clients) |
| --- | --- | --- | --- | --- | --- |
| Counts per stage, follow-ups due, the lead cards | every department | own department | own and own members' leads | own leads | nothing (empty; clients refused) |
| Employee-wise and department-wise counts | yes | own department | own team | own row only | nothing |
| List the active packages | yes (also inactive) | yes | yes | yes | any signed-in employee |

### Pipeline reports (migration 20270606000100, docs/SALES_PIPELINE_REPORTS.md)

Read only, through `sales_pipeline_report`; the lead reports use the same row source and scope as the board.

| Capability | Managing Director | Department Head | Team Lead | Team Member | Anyone else (Support, Accounts, clients) |
| --- | --- | --- | --- | --- | --- |
| Conversion, service, package, follow-up, lost-reason and source reports | every department | own department | own and own members' leads | own leads | nothing (empty; clients refused) |
| CEO-wise pipeline | yes | no (`restricted`) | no | no | no |
| Google Sheets import history (department keys and employees' own sheets) | every import | own department's imports | no (`restricted`) | no (`restricted`) | no |
| Work done (20270713000100; the people of the Sales performance page) | everybody in Sales | own department | own team and own work | own work | nothing (empty; clients refused) |

### My performance (stage 5, docs/SALES_PERFORMANCE.md)

| | Own score and history |
| --- | --- |
| Telecaller, Business Associate, Sales Executive, Business Partner | yes, their own only |
| Everybody else | the routes answer "not evaluated", without a score |

Routes: `GET /sales-performance/me`, `/sales-performance/me/history`. They accept no person's id (422); the database answers for who is signed in.

### Sales performance of other people (migration 20270630000100, docs/SALES_PERFORMANCE.md stage 6)

| Action | Managing Director | HR | Department HR | CEO, Department Head | Team Lead | Employees, Accounts, Support, clients |
| --- | --- | --- | --- | --- | --- | --- |
| Scores, comparison, one person's report and history | everybody | everybody | own department | own Sales departments | own team | nobody (empty list; `NOT_FOUND` for a person) |
| Read the targets, points and rating limits in force | yes | yes | own department's | own departments' | own department's | no (`FORBIDDEN`) |
| Correct a stored report (preview included) | yes, with a reason | no | no | no | no | no |

Routes: `GET /sales-performance/overview`, `/targets`, `/people/:id`, `/people/:id/history`, `/reports/:id`; `POST /sales-performance/reports/:id/correct`.

### Sales performance settings (migration 20270618000100, docs/SALES_PERFORMANCE.md)

Screen: Super Admin, Management, Automations, Sales performance settings. Routes: `/sales-performance/settings`, `/sales-performance/targets`.

| Action | Managing Director | Everybody else (CEO, Department Head, Team Lead, HR, Accounts, employees) |
| --- | --- | --- |
| See and change the weights, the rating limits and the role and department targets | yes | no (`FORBIDDEN`) |
| Read or write a payment credit or a lead's owner history directly | no (no grant) | no (no grant) |

Who has a score: Team Members in a Sales role and, since migration 20270706000100, a Sales Team Lead with a job role. Reading the score (migration 20270619000100): an employee their own; a Team Lead their people; a Department Head the department; a CEO the departments they manage; HR and the Managing Director
everybody; Accounts, Support and the rest nobody else (`NOT_FOUND`, the same answer as for a person who does not exist).

Stored reports and history (migration 20270629000100): the same, and who may see the department a report was made in may also read that report after the person has moved. Correcting a report: the Managing
Director only (`FORBIDDEN` for everybody else, also for the preview). Storing reports: the server only. Editing or deleting one: nobody.

### Sales Motivation settings (migration 20270608000100, docs/SALES_MOTIVATION.md)

Stage 1 has no screen: only database functions. Points and notices are written by the server only.

| Capability | Managing Director | Department Head | Team Lead | Sales Team Member | Anyone else |
| --- | --- | --- | --- | --- | --- |
| Switch the system on, set targets, points rules, quiet hours, limits | yes (audited) | no | no | no | no |
| Earn points and receive motivation notices | no | no | no | yes: Telecaller, Business Associate, Business Partner, Sales Executive (not Influencer, Visit Sales) | never (Support, Technical, Accounts, HR...) |
| Read or write the points tables directly | no | no | no | no | no (no grant: functions only) |
| See own points, progress and motivation notices (Notification Center section, migration 20270609000200) | no | no | no | yes, own only: the same four Sales roles, while the system is on | no |
| Mark own motivation notices read | no | no | no | yes, own only | no |
| Ask for another person's points or notices | no function or route takes a person's id | | | | |
| Open the Sales Motivation settings screen (migration 20270613000100) | yes | no (403) | no (403) | no | no |
| Change the reminder time and the summaries switch (migration 20270614000100) | yes | no (403) | no (403) | no | no |
| Change the time of the morning message (migration 20270617000100) | yes | no (403) | no (403) | no | no |
| Set or remove a demo target for a department, a Sales team or a Business Associate (migration 20270617000100) | yes, any department | yes: departments they cover (a CEO: their scope), as for the call targets | no (403) | no (403) | HR leadership: yes; others no (403) |
| Read the demo targets | yes | their own departments | those that apply to their own team | no list (403); a Business Associate sees their own number as progress | HR staff: yes; others no (403) |
| See the leaderboard, overview, notice delivery and any employee's points history | yes: everybody in Sales | yes: their own department, only if it covers Sales | yes: their own team | no (403) | no (403) |
| An employee outside the caller's scope | n/a | `NOT_FOUND` | `NOT_FOUND` | | |

### Salary and payroll (migration 20270721000200, docs/SALARY_PAYROLL.md)

| Capability | Managing Director | Accounts | HR (not recruiters) | Employee | Team Lead, Department Head, Operations Head |
| --- | --- | --- | --- | --- | --- |
| See salaries and the month's payroll | yes | yes | no: attendance without amounts | own only, behind the Wallet PIN | no (403) |
| Set a salary, finalise, adjust, record a payment | yes | yes, never their own; an adjustment needs a second person | no (403) | no | no (403) |
| Verify attendance, decide a day or a sandwich case, correct punches | yes | no (403) | yes, never their own | no | no (403) |
| Switch payroll and the sandwich policy on | yes (audited) | no | no | no | no |

### Amuwa Design Studio's stored invoices (migration 20270722000100, docs/DESIGN_STUDIO_INVOICES.md)

| Capability | Super Admin | Department Head of Amuwa Design Studio | Everybody else (its team, other heads, HR, Accounts) |
| --- | --- | --- | --- |
| Upload, list, view, download, delete | yes | yes | no (403) |

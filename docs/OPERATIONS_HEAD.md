# Operations Head: creation and several departments on one account

Migration: `supabase/migrations/20261218000100_operations_head_creation.sql` (re-runnable; nothing is deleted or rewritten).

Hierarchy: Super Admin > Operations Head > Department Head > Team Lead > Team Member. Team Members report to their Team Lead, Team Leads to their Department Head, Department Heads to the Operations Head accountable for their department (`department_operations_owner`), Operations Heads to the Super Admin. The Operations Head is **not** a Department Head: it is a `DEPARTMENT_HEAD`-class profile with `profiles.is_operations_head = true` (so every existing role rule keeps working) that supervises departments instead of being the head of one.

## The creation error, and its root cause

> "Wabastore already has a Support Department Head (...). A department can have only one for each side."

The form, the API and the database all treated a new Operations Head as a **Department Head first** and only set the flag afterwards (`set_operations_head`, a second call):

1. the form (`StaffManagementPanel`) mapped *Operations Head* to the role `DEPARTMENT_HEAD`, computed the "existing head of this side" for it and showed the warning and disabled the button;
2. `UserService.create` called `assert_can_create_user('DEPARTMENT_HEAD', home department, side)`, which applies the one-head-per-department-and-side rule;
3. the profile `INSERT` fired `tg_profiles_one_department_head` - again before the flag existed;
4. `department_head_of()` also counted an Operations Head as the head of its home department, so Operations Heads and Department Heads could block each other.

## What changed

* `department_head_of()` ignores Operations Heads; `tg_profiles_one_department_head` skips them (and checks again when someone stops being one). **The rule for Department Heads is unchanged** (still refused: a second head of a department / side).
* `provision_auth_user` creates the profile **as an Operations Head from the start** when the Super Admin asks (`provisioned_operations_head` in the service-only app metadata; anyone else is refused). `assert_can_create_operations_head` is the form's check (Super Admin only, no Department Head uniqueness).
* **Many-to-many**: `operations_head_departments (profile_id, department_id, granted_by, created_at, updated_at)`, primary key `(profile_id, department_id)` (no duplicates), foreign keys with cascade, no direct access. It is read by `private.my_scopes()` / `private.scopes_of()` as *whole departments*, so the dashboard, RLS and the active-department switch follow it, for **any** department (also Accounts or HR, which have only a General team). The older `(department, function)` pairs keep working.
* `operations_head_assign_new` (create form) and `operations_head_scope_set` (Super Admin, *Operations Heads*) write that table. A department nobody was accountable for becomes the new head's; one that already has an accountable Operations Head keeps it. Adding or removing a department needs no new account; removing one takes the access away at once and deletes nothing (the department, its Department Head, people and records stay). At least one department is required; the person's home department stays among the assigned ones (HR opens its own hub without an Operations Dashboard, so a new Operations Head is placed in the first assigned department that is not HR).
* Suspending (`POST /users/:id/status`) removes the scope and blocks sign-in; reactivating gives the same departments back.

## The form

*Team Members > Add Team Member > Operations Head*: name, e-mail (the sign-in; the "Username" of the form is the full name), password, contact numbers, joining date, date of birth, blood group, position, and a **multi-select of departments** (checkboxes, the selection is listed under it). No Sales/Support function, no Department Head warning. "Will open: Operations Head Dashboard". The request is `POST /users` with `operationsHead: true` and `departmentIds: [...]` (an older client that sends one department with `additionalAccess` pairs keeps working).

## The dashboard

*Operations Dashboard* shows only the assigned departments, side by side, with a **Department filter** ("All my departments (consolidated)" or one department, which narrows the totals and opens its management view): Department Heads, Team Leads / Members, work waiting, Department Head activity and approvals. Reports from Department Heads, performance and notifications are in the same sidebar (*Reports*, *Top Performers & Rankings*, *Notification Center*).

## Permissions (database, not the screen)

Super Admin: everything (creates, edits departments, suspends/reactivates, sees activity). Operations Head: only assigned departments; cannot change their own or anyone's departments, create or promote an Operations Head, or create a Department Head. Department Head / Team Lead / Team Member: unchanged.

## Tests

`supabase/tests/operations_head_creation_test.sql`, `api_integration.test.ts` ("Operations Head: created from the Super Admin form..."), `supabase/tests/e2e/run-operations-head.sh` (the scenario of the task in a real browser).

## Sales / Support function and several departments (migration 20261224000100)

An Operations Head's departments now follow their function (Sales, Support or both), and a Department Head may be given another department's function when nobody heads it. See [FUNCTION_SCOPES.md](FUNCTION_SCOPES.md).

## Operations Head sees Department Heads (migration 20270422000100)

**Requirement (owner).** An Operations Head (CEO) of Sales, Support or both must see the Department Heads, Team Leads and Team Members of the
departments they are assigned to, with attendance, punch times, status, activities, tasks, reports and history, and the employee / attendance /
activity lists must include the Department Heads. Several departments: the Department Heads of all of them. Strictly by department and by
function. No new power to write.

**The rule (one place).** `private.oh_supervises_head(viewer, head)`: the viewer is an active Operations Head, the target is an active Department
Head (not an Operations Head) with a home department, and some row of `private.scopes_of(viewer)` has the target's (base) department and
`division is null or head_division is null or division = head_division`. A Department Head with no fixed side (`head_division` null, the "Head of
Sales and Support" shape) works in both functions, so a Sales-only and a Support-only Operations Head both see them. This is the rule the
Operations dashboard, "Department Head activity", the Assign page, the daily-report hierarchy and the reports already used.

### Root cause per surface

| Surface | Before | Cause |
| --- | --- | --- |
| Team attendance, the dashboard "Today" card, punch in / out and status (`attendance_team_overview` via `private.attendance_team_visible`) | A Sales-only or Support-only Operations Head did not see a Department Head with no side. | It decided with `private.scope_covers(viewer, dept, private.mms_division_of(person))`; for a Department Head `mms_division_of` is `head_division`, which is null, and `scope_covers` is false for a null division when the scope is one function. |
| Lunch breaks (`attendance_lunch_overview`) | Same. | Same expression inline. The rows also did not say the role. |
| Attendance corrections (`private.attendance_can_approve`, the requests list) | Same. | Same expression. |
| Department attendance (`head_attendance_list` via `private.head_attendance_rows`) | A Support-only Operations Head saw the SALES Department Head of the same department. | Decided by the head's active side (`x-active-division`) only, and ignored the Operations Head's own function. |
| People the database lets a head read (profiles row-level security, `private.can_view_profile`), which feeds the people lists of tasks, Members and access, search and the dropdowns | Both directions of the previous row. | Same cause. |
| Tasks (assign, assigned tasks and progress), reports and daily activities (`operations_task_assignees`, `operations_tasks`, `work_tasks`, `operations_dashboard`, `operations_department_activity`, `daily_reports_hierarchy`, `operations_people_daily`) | Already correct. | They already used the rule above. The new test asserts it so it cannot regress. |
| Performance | No Department Head rows. | There are no performance records for Department Heads in the database (performance is computed for Team Leads and Team Members). Nothing was invented; the test asserts the current behaviour. |

### What changed

* `private.oh_supervises_head`, and the four attendance functions above, `private.oh_dh_rule` (null unless the viewer is an Operations Head and
  the target a Department Head) used by `private.can_view_profile` and `private.head_attendance_rows`. **Only Operations Head viewers are
  affected**: a Department Head, Team Lead and Team Member keep exactly what they had (the test compares them before and after).
* `attendance_lunch_overview` returns `role` per row (the screen shows a Role column and filter when it is there; an older database simply has no
  column).
* Screens: *Attendance > Team attendance* titles a person by their designation, else their role (a Department Head without a designation showed the
  raw key `DEPARTMENT_HEAD`) and has a **Role** filter built from the roles the database returned; *Lunch breaks* has the same Role column and filter.
  No list is hard-coded: if the database does not list a Department Head, the screen cannot.
* Safe to run twice; the code works before the migration is run (the Role filter lists only the roles it receives, the lunch Role column appears
  only when the database sends it).

### Tests

`supabase/tests/oh_department_heads_test.sql` (registered in `supabase/tests/run.sh`): a Sales-only Operations Head sees the Sales and the side-less
Department Head, with and without a fixed active side, in attendance, corrections, tasks, reports; a Support-only one the Support and the side-less
one; one with two departments the Department Heads of both; never a Department Head of an unassigned department or of the other function; a
Department Head, Team Lead and Team Member gain nothing; the migration run three times changes nothing. `supabase/tests/ui_team_attendance.test.mjs`
covers the role title and the Role filter.

### Decisions for the owner to confirm

* A Department Head with no fixed side is shown to an Operations Head of **either** function (it works in both). The alternative (hide it from
  both) is the old behaviour.
* A correction request of a Department Head can now be decided by the Operations Head who sees them (it could already be decided by HR, the
  Super Admin and, for an Operations Head, only when the side matched). Nobody else gained that power.
* The Operations Head still does not see other Operations Heads, and Department Head performance is not shown because it does not exist.

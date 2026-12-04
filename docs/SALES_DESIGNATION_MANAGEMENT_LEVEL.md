# Sales designation and management level

Migration `supabase/migrations/20270331000100_sales_designation_management_level.sql` (additive, safe to run twice). Run it in the Supabase SQL editor **before** deploying the app
(the app reads the new `profiles.sales_designation` column).

A Sales employee has two separate properties:

| | What it is | Where it lives | Decides |
| --- | --- | --- | --- |
| **Designation** | what the person does: Telecaller, Business Associate, Sales Executive, Business Partner | `profiles.sales_designation` (new) | the title shown; for a Team Member also the Sales role (`sales_sub_role`) |
| **Management level** | Team Member, Team Lead, Department Head (the CEO stays the separate Operations Head role) | `profiles.role` (unchanged) | the **dashboard** and **every permission** |

A designation never grants a permission. Permissions, scopes, RLS and the dashboards come from the management level exactly as before.

## Who may hold which level

| Designation | Team Member | Team Lead | Department Head |
| --- | :-: | :-: | :-: |
| Telecaller | yes | **no** | **no** |
| Business Associate | yes | yes | yes |
| Sales Executive | yes | yes | yes |
| Business Partner | yes | yes | yes |

Enforced in the database, so it holds for every screen, API call or SQL function: the trigger `profiles_a_sales_designation` raises
`VALIDATION_ERROR: A Telecaller can only be a Team Member.` on any insert or update of `role`, `team_id`, `head_division`, `sales_designation` or `sales_sub_role`
(this also stops `assign_user` from promoting a Telecaller). The screens never offer an ineligible option: choosing *Telecaller* limits the **Role** list to
*Team Member*; the **Management level** list in the edit dialog is rebuilt from the chosen designation (`salesLevelsForDesignation`, `shared/contracts.ts`).

## Dashboards

| Management level | Dashboard |
| --- | --- |
| Team Member | the Sales Team Member dashboard (Telecaller: Telecaller dashboard, Business Associate: Business Associate dashboard, as before) |
| Team Lead | the Sales Team Lead dashboard |
| Department Head | the Sales Department Head dashboard |
| CEO | the existing CEO dashboard (unchanged; not offered here) |

`private.tg_profiles_default_dashboard` is **not changed**. The new trigger runs before it (trigger names fire alphabetically) and keeps `sales_designation` and `sales_sub_role` in step
for Team Members (Telecaller / Business Associate / Business Partner stored as before; Sales Executive = no Sales role). For a Team Lead or Department Head `sales_sub_role` stays empty,
as it always was, so a promoted Business Associate loses only the Team-Member-only Sales behaviour (BA tasks, hand-overs, incentives of the Team Member role) and gets the level's dashboard.
A Business Partner Team Member still opens the existing "not set up yet" page (unchanged).

The designation is shown as **"Business Associate – Team Lead"** (`salesDesignationTitle`) in the staff list, the employee's edit dialog, the creation confirmation and the header.

## Reporting hierarchy

CEO → Department Head → Team Lead → Team Members.

* A **Team Member** reports to their Team Lead (`profiles.manager_id`, only ever a Team Lead of the same team: the existing `profiles_manager_guard`). It is chosen while adding them (Department Head / Super Admin;
  a Team Lead's own new member is theirs) or later with *Assign to Team Lead* (`POST /department/employees/:id/assign-lead`, which keeps `team_assignments` history).
* A **Team Lead** reports to the **Department Head** of their department and side; a **Department Head** reports to the **CEO** who owns the department (`department_operations_owner`), else the Managing Director.
  These two lines are derived from the department, never typed by a screen, so an invalid line (self-reporting, a Team Member under a Team Member, a Support head over a Sales Lead) cannot be stored.
* `GET /users/:id/reporting-line` and `GET /reporting-manager-options?role=&departmentId=&teamId=` (only for the people who may place that level) feed the screens.

## Changing an existing employee

*Staff Management → the employee → Edit designation & level* (Super Admin: any Sales employee; Department Head: Team Leads and Team Members of the department; Team Lead: only the designation of their Team Members).
`POST /users/:id/sales-profile { designation, role?, teamId?, headDivision? }` → `public.sales_profile_set` (level + designation in one transaction) or `public.set_sales_designation` (designation only).

Safety rules (database):

* never your own level, the Managing Director's or a CEO's; only active employees; only people who may already place that role (`actor_can_assign_role`, `can_manage_profile`);
* a **Team Lead who still has Team Members cannot be moved down** (`CONFLICT`) until the members have another Team Lead, so nobody is left without a line;
* promotion to Department Head is refused while the person still owns customers; moving to another team moves their customers with them (as `assign_user` does);
* nothing is deleted: tasks, leads, reports, `team_assignments` and the audit log keep their history. Every change writes `SALES_PROFILE_SET` / `SALES_DESIGNATION_SET` (before / after) to the audit log and tells the person.

## Creating an employee

`POST /users` accepts `salesDesignation` and (Team Members only) `managerId`. Order: the schema → `assert_sales_staff_allowed` **before the account exists** (nothing is left behind on a bad combination)
→ the account → `set_sales_designation` → `assign_member_to_team_lead` if a manager was chosen; any failure removes the new account again. Only the Super Admin, Department Head and Team Lead of the team
may set a designation. Without `salesDesignation` nothing changes (the old `salesSubRole` still works; a Sales Team Member with no Sales role is a Sales Executive).

## Existing employees (migration mapping)

| Existing | Becomes |
| --- | --- |
| Sales Team Member, no Sales role | Sales Executive |
| Telecaller / Business Associate / Business Partner Team Member | the same designation |
| Influencer, Visit Sales Team Member | unchanged, no designation (still work through `sales_sub_role`) |
| Sales Team Lead, Sales Department Head | **no designation** until an administrator sets one (not guessed) |
| everyone outside Sales | unchanged |

## Not covered

* The HR *employee request* flow does not carry a designation: set it from **Edit designation & level** after the request is approved.
* Existing Team Leads and Department Heads show their plain level until a designation is set.
* Designation is displayed in the staff list, edit dialog, creation confirmation and header; other widgets still show the level.

## Tests

`supabase/tests/sales_designation_test.sql` (database: the rule, trigger, backfill, creation pre-check, who may change what, promotion / demotion with dashboards, the reporting line and options, security),
`sales_designation.test.ts` (shared rule, schemas, service order and roll-back), the "Sales designation and management level" block of `api_integration.test.ts`, and the updated
`ui_designstudio_roles.test.mjs` (the creation dropdown).

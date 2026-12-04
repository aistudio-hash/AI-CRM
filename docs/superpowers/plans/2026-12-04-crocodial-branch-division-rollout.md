# Crocodial: dynamic branch rollout and a Sales / Support division: plan

Request: make the Rollout, the department link, the Crocodial user list and the CRM employee list follow the selected Crocodial branch
(Admin account > branch > department > division > users > employees), then let the division be **Sales or Support**.
Built on the Admin-account connections of `feature/crocodial-wabastar-sales-integration` (PR #379); this branch contains that work.

## Assessment: why everything is "M Pillar Sales"

| Where | Finding |
|---|---|
| Rollout list | **Data, not code.** `crocodial_rollout` is seeded with one row (M Pillar, Sales, "Crocodial pilot"). The page lists only the rows that exist and has no way to add another department, so the pilot looks like a fixed value. `croc_rollout_set` already upserts any department. |
| "Departments this connection serves" | Lists `allowed` rollout rows, one line per department, each with its own branch dropdown. The branch is a property of the **link**, so it is the department that drives the screen, not the branch. |
| CRM employee label | **Frontend default.** `MappingForm` has `departmentName = 'M Pillar'` and the label ends in the fixed word "Sales". The list itself is already dynamic (`croc_mapping_candidates(connection, department)`). |
| Sales only | **Database.** `division in ('SALES')` is a check constraint on `crocodial_rollout`, `crocodial_department_links`, `crocodial_employee_mappings`; `croc_rollout_set`, `croc_department_link_save`, `croc_mapping_check/create/candidates` hard-code `'SALES'`. |
| One department per branch | Unique index `(connection_id, branch_external_id)`: a branch cannot serve both a Sales link and a Support link of the same department. |
| Tokens | Server-side only (`credential_ref` names the setting; the token never reaches the browser). Unchanged. |

Already correct and reused as is: Admin-account connection, branch discovery (`crocodial_ext_branches`, refreshed by Test connection), branch guard on
mappings (a user must belong to the link's branch), `croc_profile_check` (eligibility by department id and team division), `croc_can_view` (scope by division),
lead import gated per link (OFF by default, Sales-only setter), sync per connection (leased, rate limited, logged).

## What changes

1. **Rollout (Super Admin):** an "Allow Crocodial for" row: department + division (Sales / Support) + Allow. Existing rows keep Pause / Allow again. Allowing is only permission; nothing is linked or switched on by it.
2. **Branch context per connection:** a searchable branch picker (all branches of that Admin account, plus "Not tied to a branch" for old links). Choosing a branch changes nothing in the database.
3. **3. Departments this connection serves:** shows the links of the selected branch (`Wabastar · Sales`, `Wabastar · Support`), each with its own switch. A branch with no link offers department + division and "Link (stays off)": linking and switching on are separate actions.
4. **4. People:** the division is a dropdown (Sales / Support) over the links of the selected branch. The Crocodial user list is the branch's unmapped users; the CRM employee list is `croc_mapping_candidates(connection, department, division)`; the label is `CRM employee (<department> <division>)`. Changing branch, department or division clears both selections and the check, and a late answer for a previous selection is ignored.
5. **5. Sync:** the status of the selected connection plus the stored counts of the selected branch (from the account overview); selecting a branch never starts a sync.

## Data

No new table. One migration `20270330000100_crocodial_branch_division.sql` (additive, safe to run twice):
- division checks become `('SALES', 'SUPPORT')` on the three tables (existing rows are all `SALES`, unchanged);
- the branch index becomes `(connection_id, branch_external_id, division)`: a branch serves one department **per division**;
- `croc_rollout_set`, `croc_department_link_save`, `croc_department_link_branch_set` accept `SUPPORT` (Super Admin only);
- `croc_mapping_check / create / candidates` get a new overload with a required `p_division`; the old 4-argument (and 2-argument candidates) functions stay as thin wrappers that call it with `'SALES'`, so every existing caller is unchanged.

## Permissions

Support (rollout, link, mapping) is configured by the **Super Admin only**; a CEO / connection manager is refused (`FORBIDDEN`) for any non-Sales division and the automatic
rollout stays Sales-only. Nothing is switched on automatically: a Support link is created off. Eligibility stays `croc_profile_check`: department id + team division, so a
Support employee is never offered for Sales and the reverse; the database re-checks on propose. Visibility is `croc_can_view(profile, department, mapping division)`:
a head whose scope is Sales does not see Support-mapped activity and the reverse. Crocodial roles (Admin, branch head, manager) grant nothing.

## Edge cases

Sales and Support of one department on one branch do not overwrite each other (separate link and mapping rows; one Crocodial user still has one live mapping per connection).
Re-running the migration changes nothing. Before the migration runs the page keeps working for Sales (the division defaults to Sales; Support options are refused by the database with the old message).
Lead import stays Sales-only: a Support link cannot turn it on, so no Crocodial lead is ever imported into a CRM pipeline for Support.

## Tests

`supabase/tests/crocodial_division_test.sql` (registered in `run.sh`): constraints, Support off by default, CEO refused, Sales/Support eligibility both ways, branch per division,
independent Sales and Support mappings and links, rollout pause of one division leaves the other, visibility isolation, M Pillar rows unchanged. Updated browser test for the page, unit test for the new schemas.

## Rollout

Run `20270330000100_crocodial_branch_division.sql` in the Supabase SQL editor. Then: Rollout > allow the department + division, pick the branch, link it (off), map people, switch on.

## Not built (no verified Crocodial API support, or out of scope)

Managers / branch heads / roles; a per-branch sync (Crocodial's lead and call lists have no verified branch filter: the sync reads the account and attributes by mapping);
a Support dashboard that shows Crocodial figures (none exists today: Support activity is stored, attributed and visible to its authorised viewers through the existing Calls list and Super Admin views).

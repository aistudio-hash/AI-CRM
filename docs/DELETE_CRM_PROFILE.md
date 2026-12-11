# Delete CRM Profile

Migration `20270418000100_delete_crm_profile.sql` (additive, safe to run twice). The **Delete CRM** trigger in HR → Team Members (beside
Intern and Employee) and in the Super Admin's department-wise **Team Members & Access**, plus the **Deleted CRM Profiles** tab in both.

## What "delete" means here

A **soft deletion**. Nothing is removed from the database:

| Done | How |
| --- | --- |
| CRM access revoked, login disabled | `profiles.status = 'REVOKED'`. `private.my_role()` / `private.my_id()` answer only for `ACTIVE`, so every database function and policy that checks the caller refuses the person. The API refuses every request of a non-`ACTIVE` profile (`assertActive`, all routes except `GET /me`). The API then bans the Auth user (`ban_duration`), as for any status change |
| Existing sessions end | in the same transaction the person's rows in `auth.refresh_tokens` / `auth.sessions` are deleted where the Auth schema allows it, so no session can be renewed. An access token already issued is refused by the API at once (above) |
| Who / when / why | `profiles.crm_deleted_at`, `crm_deleted_by`, `crm_deletion_reason` (and `status_reason`, `status_changed_at`, `status_changed_by`) |
| Audit | `audit_logs` action `CRM_PROFILE_DELETED` (actor, reason, previous status, items queued) |
| Out of active lists and counts | every active list and count already filters `status = 'ACTIVE'` (Team Members, task and lead assignment dropdowns, attendance, performance, rosters). Proved for HR Team Members, the Team Lead roster, the Department Head task assignees and the lead owners in `supabase/tests/delete_crm_profile_test.sql` |
| No reports, punches, meetings, notices, chats | those functions require an active role and refuse the person (punch in / out and report submission are proved in the test) |
| Open work | clients, verifications, direct reports, open tasks and (for a Department Head) the department go to the existing **Reassignment Required** queue (`docs/EMPLOYEE_OFFBOARDING.md`), and the department's managers are notified. Leads and customers the person owns keep their owner and stay visible to the department's managers, who reassign them with the existing owner change |
| History kept | attendance, daily reports, salary, incentives, performance, customers, tasks, chats and audit are not touched |

## Who may delete (decided by the database)

`private.crm_delete_authority()`:

| Who | Scope |
| --- | --- |
| Super Admin (Managing Director) | every department |
| **Authorised HR** = the HR members named for HR → Team Members (`hr_intern_managers`, the list the Super Admin keeps with `hr_intern_manager_set`; `private.is_intern_manager()`) | every department |
| Department HR (`hr_sub_role = 'HR_DEPARTMENT'`, `private.department_hr_scope()`) | Team Leads and Team Members of their own department |
| Operations Head (CEO), Department Head, Team Lead, Team Member, any other HR member | **never**, whatever else they may manage |

Nobody deletes a Managing Director profile or their own profile, and only an `ACTIVE` or `SUSPENDED` account can be deleted. A deleted profile
can be restored (status changed back) **only** by the Super Admin or authorised HR: a trigger refuses everybody else, so a Department Head's
existing "Restore" cannot undo HR's deletion. A restore clears the stamp and is audited as `CRM_PROFILE_RESTORED`.

Refusals: `FORBIDDEN` (403) for anybody not allowed, for a Managing Director target, for one's own profile and for a Department HR outside
their department; `NOT_FOUND` (404) for an unknown id; `CONFLICT` (409) for an account already deleted (a second click or a retry);
`VALIDATION_ERROR` (422) for a reason that is missing, under 5 or over 500 characters.

## API

| Route | Database function |
| --- | --- |
| `GET /crm-profiles/delete-access` → `{ allowed, scope: 'ALL' \| 'DEPARTMENT' \| null, departmentId }` | `crm_delete_access()` |
| `GET /crm-profiles/:id/delete-preview` → name, employee ID, e-mail, department, designation, status, open work counts | `crm_profile_delete_preview(id)` |
| `POST /crm-profiles/:id/delete { reason }` (sensitive rate limit) | `crm_profile_delete(id, reason)`, then the Auth ban |
| `GET /crm-profiles/deleted?q&departmentId&page&pageSize` | `crm_deleted_profiles_list(filters)` |

Shapes and the Zod schemas: `shared/crmProfileDeletion.ts`. Code: `server/services/UserService.ts` (`crmDelete…`),
`server/repositories/ProfileRepository.ts`.

## Screens

* `src/components/hr/internships/TeamMembers.tsx`: tabs **Active Employees** / **Deleted CRM Profiles**; the red **Delete CRM** button beside
  Intern and Employee (not on one's own row, not on an HR-only record without a CRM account).
* `src/components/common/StaffManagementPanel.tsx` (the Super Admin's department-wise Team Members & Access, and HR's Access Control): the
  same button in each eligible member's actions and the same two tabs.
* `src/components/hr/crmProfiles/DeleteCrmDialog.tsx`: the popup (details read from the server, the warning, the mandatory reason, Cancel /
  Confirm Delete, loading state, one request per click, success and error notifications).
* `src/components/hr/crmProfiles/DeletedCrmProfiles.tsx`: the list (Employee Name, Employee ID, Email Address, Department, Designation,
  Deleted By, Deleted Date, Deleted Time (India), Reason for Deletion, Account Status) and a details view.
* `src/lib/crmDeleteAccess.ts`: asks `delete-access` once per person and session. People who are not allowed see neither the button nor the
  tab; the database refuses them anyway.

## Known limits (verified by reading the code, December 2026)

* **Team Members & Access** (the account administration list of a department) still lists revoked accounts, deleted ones included, with
  their status and a status filter, as it did for offboarded people before. HR → Team Members and every assignment list do not.
* Within the lifetime of an access token issued before the deletion (Supabase's default is one hour), a direct call to PostgREST that does
  not go through the API could still read a few of the person's **own** rows whose policy checks only `auth.uid()` (their meeting requests,
  issues, employee files, approval requests). Writes and every other read are refused. The API refuses everything at once.
* Deleting the Auth sessions needs the Auth schema to accept it from the function's owner; if it does not, the deletion still completes
  (`sessionsEnded: false` in the audit) and the API ban plus the status check still apply.

## Tests

`supabase/tests/delete_crm_profile_test.sql` (database: every role, scope, protection, history, queue, restore guard),
`supabase/tests/api_integration.test.ts` (the "Delete CRM Profile" block: direct API calls by each refused role, the expired session),
`supabase/tests/crm_profile_deletion.test.ts` (validation, the order database → ban), `supabase/tests/ui_delete_crm_profile.test.mjs`
(the screens at desktop and phone width).

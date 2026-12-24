# Job role in "Change role / team" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Managing Director (and a CEO in their departments) chooses the Sales / Support job role of a person in "Change role / team"; a promotion keeps
the job role; HR's reports show it for Team Leads and Department Heads.

**Architecture:** One additive migration (rule, trigger, one checked function, HR roster), one small API route, one pure module that says which job roles a
position offers, and the dialog and staff list that use it. `staff_change_placement` is not touched.

**Tech Stack:** PostgreSQL / plpgsql, Hono + Zod, React + Tailwind; tests in `supabase/tests` (SQL, unit, Playwright, API).

**Spec:** `docs/superpowers/specs/2026-12-23-job-role-in-change-role-dialog-design.md`

**After the final review** the behaviour changed in a few places (the spec's §2, §5 and §6 are the current version): the job role is sent only when another one is
chosen, with the note; `staff_set_job_role` has a third argument, `p_note`; International, Reseller and the Design Studios; a job role a head already has can
always be changed or taken away; what a move takes away is in the audit log.

## Global Constraints

- Branch `claude/serene-maxwell-28kon2` from `origin/main`; the pull request goes into `main` (the owner asked for that), then the same change into `staging`.
- Migration name `20270615000100_job_role_choice.sql`; before committing, check it is later than every migration on `main`, `staging` and the open pull requests.
- The migration changes no data, is safe to run twice and pasted as one script; the code works before it is run, and it works with today's code.
- Job roles of a Sales Team Lead / Department Head: `BUSINESS_ASSOCIATE`, `TELECALLER`, `SALES_EXECUTIVE`, or none ("Not assigned").
- Who may set one: the Managing Director, or a CEO who oversees the department. Refusals are `FORBIDDEN:` / `NOT_FOUND:` / `CONFLICT:` / `VALIDATION_ERROR:`.
- A job role changes no permission, dashboard, team or manager.
- No real staff names or e-mails in code, tests or documents.

## Review Focus

1. The owner runs their own SQL (`update profiles set job_role = 'BUSINESS_ASSOCIATE' ...`) after this migration, for a head with no side set: the trigger must
   not undo it. (Task 1 test.)
2. A Sales Department Head opens the Employee Performance report: they must not suddenly see Department Heads in it. (Task 1 test.)
3. The staff list on a database without `profiles.job_role` (the test site): it still loads, with no job role shown and no box for leads and heads. (Tasks 2 and 3 tests.)
4. An Influencer promoted to Team Lead: "Not assigned", not a refusal or a wrong job role. (Tasks 1 and 3 tests.)
5. The team is switched in the dialog from Sales to Support and back: the job role chosen first is still there, and nothing invalid is ever sent. (Task 3 test.)

---

### Task 1: The database

**Files:**
- Create: `supabase/migrations/20270615000100_job_role_choice.sql`
- Create: `supabase/tests/job_role_choice_test.sql`; add its line to `supabase/tests/run.sh` after `sales_job_roles_test.sql`

**Interfaces:**
- Consumes: `private.placement_scope_covers(actor, department, division)`, `private.can_view_profile`, `private.write_audit`, `private.notify`,
  `private.croc_hr_can_read()`, `private.perf_visible`, `profiles.job_role` (`20270602000100`).
- Produces:
  - `private.job_role_of(p_role text, p_sub text, p_team_division text, p_job_role text) returns text` (same signature);
  - trigger `profiles_job_role` before insert or update of `role, team_id, head_division, is_operations_head, job_role`;
  - `public.staff_set_job_role(p_profile uuid, p_job_role text) returns jsonb` → `{ "id", "jobRole", "changed" }`;
  - `private.perf_roster(p_department uuid, p_designation text, p_profile uuid)` (same signature and columns).

- [ ] **Step 1: Write the failing test** `job_role_choice_test.sql`: departments `jrc-a` (Sales, Support), `jrc-b` (Sales), `jrc-c` (the CEO's home, General),
  people `jrc_*` made with `test.create_auth_user`; each call as the signed-in person. Assertions:
  - *who may:* `jrc_dh` (plain Department Head), `jrc_lead`, `jrc_member` → `Managing Director or a CEO`; the CEO for a person of `jrc-b` → refused; for
    themselves → `your own`; on `sa` → refused; on another CEO → `is a CEO`; `anon` → permission denied.
  - *whom:* a Team Member → `Team Lead or Department Head`; a Support Team Lead, a Support head, a head of `jrc-c` (no Sales team) → `Only Sales`; a suspended lead →
    `active`; `'INFLUENCER'` → `Choose Business Associate`.
  - *the change:* `job_role` set, nothing else in the row changed except `updated_at`; one `SALES_SUB_ROLE_SET` audit with `jobRole` / `previousJobRole` by the
    caller; one `USER_JOB_ROLE_CHANGED` notification; the same value again → `changed: false`, no new audit or notification; `null` → not assigned.
  - *promotions:* a Business Associate through `staff_change_placement`, a Telecaller through `assign_user` (as `jrc_dh`), a member without a Sales role →
    `BUSINESS_ASSOCIATE`, `TELECALLER`, `SALES_EXECUTIVE`; an Influencer → null; Team Lead → Department Head keeps it.
  - *clearing:* moved to Support, set to the Support side, made CEO → null; a head with no side set keeps a job role written by plain SQL.
  - *HR:* `perf_report_as` for `jrc-a` as `sa` and as the HR head lists the lead and the head under their job role (the head with no team); as `jrc_dh_sales`
    the same people as before, no head; `job_role_of('DEPARTMENT_HEAD', null, null, 'BUSINESS_ASSOCIATE')` = `BUSINESS_ASSOCIATE`.
- [ ] **Step 2: Run it** on a scratch database with the migrations and `rls_test.sql`; expected: FAIL, `staff_set_job_role` does not exist.
- [ ] **Step 3: Write the migration.** The rule reads a head without a team from `job_role`; the trigger function is `private.tg_profiles_job_role()`; the
  function locks the row (`for update`) and checks in the order of `staff_change_placement`. The CEO's scope is checked with
  `coalesce(team division, head_division)`. In `perf_roster` the team becomes a left join and a person without a team is returned only when
  `croc_hr_can_read()` or the caller is the `SUPER_ADMIN`.
- [ ] **Step 4: Run it again**, then `sales_job_roles_test.sql`, `employee_performance_test.sql`, `crocodial_activity_reports_test.sql`,
  `staff_placement_change_test.sql`; expected: all pass.
- [ ] **Step 5: Commit** `Job role choice: the database part`.

### Task 2: The API

**Files:**
- Modify: `shared/contracts.ts` (`Profile.jobRole`, `StaffJobRoleResult`), `shared/validation.ts` (`staffJobRoleSchema`), `server/repositories/ProfileRepository.ts`,
  `server/services/UserService.ts`, `server/controllers/index.ts`, `server/routes.ts`, `src/lib/api/endpoints.ts`
- Test: `supabase/tests/job_role_choice.test.ts` (unit; add to the list in `run-unit.sh`), one block in `supabase/tests/api_integration.test.ts`

**Interfaces:**
- Consumes: `public.staff_set_job_role` (Task 1).
- Produces:
  - `Profile.jobRole?: CrocReportJobRole | null` (absent: the database has no job roles yet; null: none, and always null for a Team Member);
  - `StaffJobRoleResult { id: string; jobRole: CrocReportJobRole | null; changed: boolean }`;
  - `staffJobRoleSchema = z.object({ role: z.enum(CROC_REPORT_JOB_ROLES).nullable() }).strict()`;
  - `POST /users/:id/job-role` → `UserService.setJobRole(actor, id, body)` → `ProfileRepository.setJobRole(id, role)`;
  - `usersApi.setJobRole(id: string, role: CrocReportJobRole | null): Promise<StaffJobRoleResult>`.

- [ ] **Step 1: Write the failing unit test:** `ProfileRepository.list` and `departmentHeads` with a fake client: `job_role` is asked for and mapped; on error
  `42703` the read is repeated without it and `'jobRole' in item` is false; another error is thrown, not repeated; `findById` never asks for it. Schema:
  the three values and null pass, `INFLUENCER`, a missing `role` and an extra field do not. Service: a Team Lead and a Team Member get `FORBIDDEN` before any call.
- [ ] **Step 2: Run it**; expected: FAIL (no `staffJobRoleSchema`).
- [ ] **Step 3: Implement.** `list` builds its query in a function of the column list, so the repeat is the same query.
- [ ] **Step 4: Add the API block** (just before the final log line): `sa` sets a Sales Team Lead's job role and the list shows it; `dh`, `a`, no session → 403, 403,
  401; a Team Member, a Support Team Lead, `INFLUENCER` → 422; promoting a Business Associate with `PATCH /users/:id` keeps it.
- [ ] **Step 5: Run** the unit test, `npm run typecheck` and `npm run test:api`; expected: pass.
- [ ] **Step 6: Commit** `Job role choice: the API`.

### Task 3: The screen

**Files:**
- Create: `src/lib/auth/jobRoles.ts`
- Modify: `src/components/common/ChangePlacementDialog.tsx`, `src/components/common/StaffManagementPanel.tsx` (list rows only)
- Test: `supabase/tests/job_role_choice.test.ts` (the module), `supabase/tests/ui_staff_placement.test.mjs` with `supabase/tests/ui/staff_placement_harness.tsx`

**Interfaces:**
- Consumes: `usersApi.setJobRole`, `Profile.jobRole` (Task 2).
- Produces:
  - `type JobRole = SalesSubRole | 'SALES_EXECUTIVE' | 'NOT_ASSIGNED' | 'SUPPORT_MEMBER' | 'TECHNICAL_CONSULTANT' | 'META_VERIFIER'`; `JOB_ROLE_LABELS: Record<JobRole, string>`;
  - `jobRoleChoices(role: Role, side: TeamDivision | null | undefined): JobRole[]` (the first one is the default; empty: no box);
  - `currentJobRole(p: Profile): JobRole | null`;
  - `jobRoleFor(choices: JobRole[], picked: JobRole | null, current: JobRole | null): JobRole | null` (picked if offered, else current if offered, else the default);
  - `headSide(p: Pick<Profile, 'headDivision' | 'isOperationsHead'>, teams: Pick<Team, 'division'>[]): TeamDivision | null` (`SALES` for a Sales head, or a head
    with no side set where there is a Sales team; never for a CEO);
  - `staffJobRoleText(p: Profile, teams: Pick<Team, 'division'>[]): string | null` for the list ("Business Associate", "Job role not assigned", or null).

- [ ] **Step 1: Write the failing unit tests** of the module: the table of the spec (section 2) for every position and side; the current job role of each kind of
  person; Influencer → Team Lead gives `NOT_ASSIGNED`; Team Lead with a job role → Team Member keeps it; no job role column → `staffJobRoleText` is null.
- [ ] **Step 2: Implement the module**; run; expected: pass.
- [ ] **Step 3: Change the browser test first.** Test id `placement-job-role` replaces `placement-sales-role`; "New role" offers exactly Team Member, Team Lead,
  Department Head. Checks: the Sales member's six choices; a Business Associate made Team Lead opens on Business Associate and sends the placement, then the
  job role; a Sales head shows and changes it without a placement request; an unlabelled head too; a head on the Support side and a Support Team Lead have no box;
  a Support member made Meta Verifier; Sales → Support → Sales keeps the first choice; a refused job role after a saved placement says the role and team were
  saved; a database without job roles shows no box for a lead; phone width.
- [ ] **Step 4: Run it**; expected: FAIL (no `placement-job-role`).
- [ ] **Step 5: Change the dialog and the list.** After the placement: the Support flags as today, or for a Sales lead / head the job role on the screen
  whenever it or the current one is not "Not assigned". The box's value is derived with `jobRoleFor`, never reset by an effect.
- [ ] **Step 6: Run** the browser test and the other tests of the panel (`ui_hr_designations`, `ui_designstudio_roles`, `ui_unified_existing_departments`,
  `staff_designation`, `staff_placement`); take screenshots (desktop, phone) and look at them.
- [ ] **Step 7: Commit** `Job role choice: the dialog and the staff list`.

### Task 4: Documents and the full check

**Files:** `docs/SALES_TEAM_JOB_ROLES.md`, `docs/SALES_ROLES.md`, `docs/META_VERIFIER_DEPARTMENTS.md`, `docs/TEAM_LEAD_OWNERSHIP.md`, `docs/CHANGELOG.md`,
`docs/engineering/BUSINESS_RULES.md`, `docs/engineering/ENGINEERING_LEARNINGS.md`

- [ ] **Step 1:** Write how the job role is chosen, kept and cleared, and the known limit (a lead or head added with the Add form starts as "Not assigned").
- [ ] **Step 2:** Run typecheck, build, `test:unit`, `test:db`, `test:api`, `test:worker`; expected: all pass.
- [ ] **Step 3:** One fresh reviewer over the whole branch; fix what it finds, re-run what the fixes touch.
- [ ] **Step 4:** Merge the latest `origin/main`, check the migration number again, push, open the pull request into `main` with the migration to run.
- [ ] **Step 5:** Bring the change into `staging` with a second pull request (`docs/TESTING_ENVIRONMENT.md` §1.2).

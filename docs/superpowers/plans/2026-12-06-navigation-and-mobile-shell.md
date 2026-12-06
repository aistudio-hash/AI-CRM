# Project 1, pull requests 1.0 and 1.1: hand-overs to Business Associates only, shared navigation, phone tab bar, Sales Executive / Business Associate menus

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop Sales Executives receiving Telecaller hand-overs (keeping what they hold reachable and reassignable), and give the shared
Sales dashboard (Sales Executive and Business Associate) the new role menus, workspace tabs, addresses and the five-tab phone bar,
built on shared pieces the next dashboards reuse.

**Architecture:** One migration adds `private.ba_handover_eligible` and switches the five "choose a person for a hand-over" functions to
it, plus a read function for managers. On the frontend a pure `roleNav` module defines the menu shape (workspaces with tabs, five phone tabs,
addresses, aliases); `DashboardShell` gains a phone tab bar; `baNav.ts` is the first role menu and `BusinessAssociateDashboard` renders from
it, reusing every existing page component.

**Tech Stack:** PostgreSQL (Supabase, `security definer` functions), Hono API (route → controller → service with Zod → repository),
React 18 + Vite + Tailwind, `lucide-react` icons, hand-written router. Tests: SQL (`supabase/tests/*_test.sql` with `test.check` /
`test.must_fail`), unit (`supabase/tests/*.test.ts`, esbuild + node, own `check()`), browser (`supabase/tests/ui_*.test.mjs`, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md` (approved 6 December 2026). Audit:
`docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md`.

**Scope of this plan:** pull requests **1.0** (Tasks 1–4) and **1.1** (Tasks 5–10). Pull requests 1.2 (Telecaller), 1.3 (Sales Team Lead,
Sales Department Head and CEO), 1.4 (Support) and 1.5 (Home pages) each get their own plan once 1.1 is merged, because they reuse the
interfaces 1.1 creates and change code 1.1 touches.

**Two corrections to the spec found while planning (tell the owner in the pull request):**
1. There is no Reassign screen for hand-overs today: `POST /ba/contacts/:id/reassign` exists but no component calls it. Task 3 builds the
   dialog.
2. "Leads I added" needs a list of the leads a person created with their assignment state; no such query exists
   (`field_visit_leads_list` filters by scope, not by creator). It moves to project 2 (field lead capture). In 1.1 the Field visits tabs
   are Overview · Assigned · My visits.

## Global Constraints

- Branches from the latest `origin/staging`: `claude/nav-1-0-ba-handover` for Tasks 1–4, `claude/nav-1-1-shell-ba` for Tasks 5–10 (from
  `staging` after 1.0 is merged, or from 1.0's branch if it is not yet). Pull requests into `staging`, never `main` (`AGENTS.md` §1).
- `git fetch origin staging && git merge origin/staging` right before every push (`AGENTS.md` §2).
- Migration name: a timestamp later than every file in `origin/staging` and `origin/main` `supabase/migrations/` at push time (today the
  latest is `20270409000100`): `20270410000100_ba_handover_business_associates_only.sql` unless a later one has landed.
- Migration rules (`AGENTS.md` §3): idempotent, runs pasted as one script, no temporary tables, `security definer` + `set search_path = ''`,
  errors as `FORBIDDEN:` / `NOT_FOUND:` / `VALIDATION_ERROR:`, `revoke all … from public, anon` + `grant execute … to authenticated` after
  each public function. Copy the **latest** definition of every function you change and change only what the task says.
- The code must work before the owner runs the migration (the Demos entry rule and the held-hand-overs panel must handle the function not
  existing yet: the panel shows nothing on a `404`/missing-function error).
- Menus are navigation only; never hide something the person holds; never show something the database refuses.
- No new request on dashboard open except the one `/ba/metrics` call for a Sales Executive (spec §5.5), and none per page change.
- No new dependency, no router or data library (ADR-0010). Icons from `lucide-react`.
- Labels exactly as spec §5.6 and Appendix A; stored ids and values unchanged.
- Phone: bar below 1024 px (`lg` breakpoint, `menuState.ts` uses `(min-width:1024px)`), ≥ 44 px targets, `env(safe-area-inset-bottom)`.
- Checks before each push: `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run test:db`, `npm run test:api`,
  `npm run test:worker`; results quoted in the pull request (CI is not running). Never weaken a test.

## Review Focus

1. **A Sales Executive who already holds hand-overs** opens the dashboard after the migration: still sees Demos and every contact, can open
   and work each one, and a manager can move each one to a Business Associate. (Task 1 SQL test; Task 9 unit test on the gate.)
2. **An old address or notification** (`/business-associate/dashboard/:id/assigned-leads`, `…/demo-schedule`, `…/field-visit-all-leads`, a
   `BA_CONTACT_ASSIGNED` notification, `openSync` events) opens the matching new workspace tab, not Home. (Task 8 alias test; Task 9 UI test.)
3. **Phone keyboard open in a form** (Add lead, a demo dialog): the tab bar disappears and does not cover the submit button; reappears when the
   keyboard closes. (Task 7 UI test.)
4. **A page with a long list on a 320 px phone**: the last row and its actions are visible above the bar; nothing scrolls sideways. (Task 7
   UI test; mobile audit in Task 10.)
5. **Browser Back after switching workspace tabs**: returns to the previous tab, and the active phone tab follows. (Task 9 UI test.)

---

## Pull request 1.0: hand-overs go to Business Associates only

### Task 1: Migration and SQL tests

**Files:**
- Create: `supabase/migrations/20270410000100_ba_handover_business_associates_only.sql`
- Create: `supabase/tests/ba_handover_eligible_test.sql`
- Modify: `supabase/tests/run.sh` (one line for the new test, before the `staging_migrations.sh` line)
- Modify: `supabase/tests/business_associate_test.sql` (the section `a Sales member works as a Business Associate (migration 20261127000100)`, lines ~283–315)

**Interfaces:**
- Produces: `private.ba_handover_eligible(p_profile uuid) returns boolean`;
  `public.ba_contacts_held_by_sales_executives() returns jsonb` (array of
  `{contactId, leadId, leadName, company, holderId, holderName, stage, demoStatus, nextDemoAt, assignedAt}`, ordered by `assignedAt`).

- [ ] **Step 1: Write the failing test `supabase/tests/ba_handover_eligible_test.sql`**

Follow `supabase/tests/telecaller_ba_sync_test.sql` for set-up (own department slug `bhe`, Sales team, users created with
`test.create_auth_user`, `\i` the new migration twice at the top, clean slate with `session_replication_role = replica`). People: `bhe_dh`
(Department Head, Sales), `bhe_tl` (Team Lead), `bhe_tc` (Telecaller), `bhe_ba` (Business Associate), `bhe_se` (Sales member, no
sub-role), `bhe_tl2` + `bhe_se2` in a second Sales team of the department, a Support head of another department `bhe_sup`. Checks, each a
`test.check` / `test.must_fail`:

```sql
-- as reset role
select test.check(private.ba_handover_eligible(test.id('bhe_ba')), 'a Business Associate can receive hand-overs');
select test.check(not private.ba_handover_eligible(test.id('bhe_se')), 'a Sales Executive cannot');
select test.check(not private.ba_handover_eligible(test.id('bhe_tc')), 'a Telecaller cannot');
select test.check(private.ba_eligible(test.id('bhe_se')), 'a Sales Executive keeps the Business Associate functions (ba_eligible unchanged)');
-- a member with no sub-role in a unified team stays eligible: create department 'bhe-u' with unified_sales_support = true (as
-- supabase/tests/operations_unified_scope_test.sql line 27 does), a team in it, and member bhe_um with no sub-role
select test.check(private.ba_handover_eligible(test.id('bhe_um')), 'a unified-team member still can');
-- as bhe_tc
select test.must_fail($$select telecaller_lead_convert(test.bhe_lead('BHE One'), test.id('bhe_se'), null)$$, 'a Telecaller cannot hand to a Sales Executive', 'Business Associate');
select test.check((telecaller_lead_convert(test.bhe_lead('BHE Two'), null, null) ->> 'assignedTo')::uuid = test.id('bhe_ba'), 'automatic choice picks the Business Associate');
select test.check(not exists (select 1 from jsonb_array_elements(ba_assignees()) x where (x ->> 'id')::uuid = test.id('bhe_se')), 'the assignee list leaves Sales Executives out');
-- as bhe_dh
select test.must_fail($$select telecaller_ba_link_set(test.id('bhe_tc'), test.id('bhe_se'))$$, 'a Telecaller cannot be linked to a Sales Executive', 'Business Associate');
select test.must_fail($$select ba_contact_reassign(test.bhe_contact('BHE Held'), test.id('bhe_se'), null)$$, 'nor a hand-over reassigned to one', 'Business Associate');
-- an existing link to a Sales Executive (inserted as reset role, the old rule) is no longer used: with no explicit choice and the department
-- having a Business Associate, ba_pick_for(bhe_tc, true) returns bhe_ba
select test.check(private.ba_pick_for(test.id('bhe_tc'), true) = test.id('bhe_ba'), 'an old link to a Sales Executive is skipped');
select test.check(private.ba_pick_for(test.id('bhe_tc'), false) is null, 'and without fallback nobody is picked');
-- held hand-overs: 'BHE Held' inserted as reset role into ba_contacts with assigned_to = bhe_se, team = first team, stage 'NEW';
-- 'BHE Done' assigned to bhe_se with stage 'COMPLETED'; 'BHE Other' assigned to bhe_se2 (second team)
-- as bhe_se
select test.check((ba_contacts_list() ->> 'total')::int >= 1, 'the Sales Executive still sees the hand-over they hold');
select test.check((ba_contact_update(test.bhe_contact('BHE Held'), '{"requirements":"x"}') ->> 'requirements') = 'x', 'and still works it');
select test.must_fail($$select ba_contacts_held_by_sales_executives()$$, 'a member cannot list held hand-overs', 'FORBIDDEN');
-- as bhe_dh
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 2, 'the Department Head sees both open held hand-overs of the department, not the completed one');
-- as bhe_tl
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 1, 'a Team Lead sees only their team''s');
-- as bhe_tc, bhe_ba: must_fail FORBIDDEN; as bhe_sup: returns 0 rows
select test.check((ba_contact_reassign(test.bhe_contact('BHE Held'), test.id('bhe_ba'), 'Sales Executives no longer give demos') ->> 'assignedTo')::uuid = test.id('bhe_ba'), 'the Department Head moves it to a Business Associate');
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 1, 'and it leaves the list');
```

Add `test.bhe_lead(text)` and `test.bhe_contact(text)` helpers like `test.tba_lead` / `test.tba_contact`.

- [ ] **Step 2: Add the run line and run the test to see it fail**

`supabase/tests/run.sh`: `$PSQL -d "$DB" -o /dev/null -f supabase/tests/ba_handover_eligible_test.sql 2>&1 | sed -E "s/^psql:[^ ]+ NOTICE:  //"`
Run: `npm run test:db` (or, with the test database up, the single `psql` line above). Expected: FAIL, the migration file does not exist.

- [ ] **Step 3: Write the migration**

1. `private.ba_handover_eligible(p_profile uuid)`: `language sql stable security definer set search_path = ''`; true when the profile is
   `status = 'ACTIVE'`, `role = 'TEAM_MEMBER'`, and (`sales_sub_role = 'BUSINESS_ASSOCIATE'` or (`sales_sub_role is null` and
   `private.team_unified(t.id)`)). Grants as `private.ba_eligible` in `20261127000100` lines 23–24.
2. Copy verbatim, replacing every `private.ba_eligible(` with `private.ba_handover_eligible(` and nothing else, the latest:
   `private.ba_pick_for` (`20270327000100` lines 150–167), `public.telecaller_ba_link_set` (`20270327000100`),
   `public.ba_assignees` and `public.telecaller_lead_convert` (`20261127000100`), `public.ba_contact_reassign(uuid, uuid, text)`
   (`20270403000100`). Repeat each one's `revoke` / `grant` lines. Update the validation messages that said "Business Associate or Sales
   member" (if any) to say "Business Associate".
3. `public.ba_contacts_held_by_sales_executives()`: `stable security definer`. Caller check identical to `ba_contact_reassign` (role in
   `SUPER_ADMIN`, `DEPARTMENT_HEAD`, `TEAM_HEAD`, else `FORBIDDEN: Only the Super Admin, the Department Head or the Team Lead can see this.`).
   Rows: `ba_contacts c` joined to the holder `profiles p` (`p.id = c.assigned_to`, `p.role = 'TEAM_MEMBER'`, `p.sales_sub_role is null`) and
   `teams t` (`t.division = 'SALES'`), `c.stage <> 'COMPLETED'`; scope exactly as `ba_contact_reassign`: Department Head
   `c.department_id = private.my_department_id()`, Team Lead `c.team_id = private.my_team_id()`. `nextDemoAt` = earliest `ba_demos.starts_at`
   with `status in ('SCHEDULED','RESCHEDULED') and starts_at > now()`. One set-based query (no per-row function in `where`), limit 200.
4. Header comment: what changed and why (owner's decision 6 December 2026: Sales Executives never give demos), that nothing is deleted, and
   "Run the whole file at once".

- [ ] **Step 4: Update `business_associate_test.sql`'s Sales-member section to the new rule**

Keep its structure and every refusal. Change: the Telecaller's hand-over to `tm_a` must now **fail** (`'Business Associate'`); insert the
'Member Handover' contact for `tm_a` directly as `reset role` (an existing hand-over from before the rule) and keep every following check
that the Sales member works it and others cannot; the Department Head's reassign to `tm_s2` must now **fail**, and a reassign to `ba_b`
succeeds. Section heading becomes `a Sales member keeps the hand-overs they already hold, and receives no new ones (20270410000100)`.

- [ ] **Step 5: Run the SQL tests**

Run: `npm run test:db`. Expected: `ba_handover_eligible_test` and `business_associate_test` pass; `telecaller_ba_sync_test`,
`ba_sales_pipeline_test` still pass. If another test fails because it hands a contact to a Sales member, apply Step 4's treatment to it and
name it in the pull request.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20270410000100_ba_handover_business_associates_only.sql supabase/tests/ba_handover_eligible_test.sql supabase/tests/run.sh supabase/tests/business_associate_test.sql
git commit   # "Hand-overs go to Business Associates only" + what/why + attribution lines
```

### Task 2: API for held hand-overs

**Files:**
- Modify: `shared/contracts.ts` (one block "Hand-overs held by Sales Executives (20270410000100)" after `BaAssignee`, line ~4430)
- Modify: `server/repositories/BusinessAssociateRepository.ts`, `server/services/BusinessAssociateService.ts`, `server/controllers/index.ts` (next to `ba.reassign`, line ~1087), `server/routes.ts` (next to `/ba/contacts/:id/reassign`, line ~1053)
- Modify: `src/lib/api/endpoints.ts` (`businessAssociateApi`, line ~854)
- Test: `supabase/tests/api_integration.test.ts` (one `{ … }` block before the final `console.log`)

**Interfaces:**
- Consumes: `ba_contacts_held_by_sales_executives()` (Task 1).
- Produces: `interface BaHeldHandover { contactId: string; leadId: string; leadName: string; company: string | null; holderId: string; holderName: string; stage: string; demoStatus: string | null; nextDemoAt: string | null; assignedAt: string }`;
  `GET /ba/held-by-sales-executives` → `BaHeldHandover[]`; `businessAssociateApi.heldBySalesExecutives(): Promise<BaHeldHandover[]>`;
  existing `businessAssociateApi.assignees()` → `BaAssignee[]` and `businessAssociateApi.reassign(id, assigneeId, reason?)`.

- [ ] **Step 1: Write the failing API check** in `api_integration.test.ts`: as the Department Head fixture `GET /ba/held-by-sales-executives` → `200` and an array; as a Telecaller → `403`; as a Sales member → `403`.
- [ ] **Step 2: Run** `npm run test:api`. Expected: FAIL (404 route).
- [ ] **Step 3: Implement** repository `heldBySalesExecutives(): Promise<BaHeldHandover[]>` (`this.rpc('ba_contacts_held_by_sales_executives')`), service method with no input, controller `heldBySalesExecutives`, route `{ method: 'GET', path: '/ba/held-by-sales-executives', handler: ba.heldBySalesExecutives }`, frontend `heldBySalesExecutives: () => api.get<BaHeldHandover[]>('/ba/held-by-sales-executives')`.
- [ ] **Step 4: Run** `npm run test:api` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Held hand-overs panel with a Reassign dialog

**Files:**
- Create: `src/components/business-associate/HeldHandoversPanel.tsx`
- Modify: `src/components/sales-head/roles/SalesRoleSection.tsx` (render the panel above the Business Associate list, role `business-associate` only)
- Modify: the Sales Team Lead's team page in `src/components/team-lead/TeamLeadDashboard.tsx` (render the panel on the `team` page when the team's division is `SALES`)
- Test: `supabase/tests/ui_held_handovers.test.mjs` (pattern: `supabase/tests/ui_sales_role_dashboards.test.mjs`), add to `run-unit.sh` `for ui in` list

**Interfaces:**
- Consumes: `businessAssociateApi.heldBySalesExecutives`, `.assignees`, `.reassign` (Task 2).
- Produces: `export const HeldHandoversPanel: React.FC<{ teamLead?: boolean }>`.

- [ ] **Step 1: Write the failing UI test** with a stubbed API: (a) two held rows → a section "Hand-overs held by Sales Executives (2)" with lead, holder, demo status, next demo and a "Reassign" button each; (b) Reassign opens a dialog listing `assignees()`, requires a choice, sends `reassign(contactId, assigneeId, reason)`, closes, removes the row, shows the success toast "Moved to <name>."; (c) empty list → the panel renders nothing; (d) the endpoint answers 404 or 500 → renders nothing, no error banner; (e) `teamLead` and `assignees()` empty → the dialog says "Your team has no Business Associate. Ask the Department Head to move this hand-over." and has no submit button.
- [ ] **Step 2: Run** `npm run build && node supabase/tests/ui_held_handovers.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the panel (one fetch on mount, no polling; dialog uses the existing modal component used by `TlCustomersSection`'s `ReassignModal` for look and focus handling; button disabled while saving; server message shown on error).
- [ ] **Step 4: Run** the UI test and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Documents and pull request 1.0

**Files:** `docs/SALES_ROLES.md`, `docs/BUSINESS_ASSOCIATE.md`, `docs/TELECALLER_BA_SYNC.md` (a new section each: Sales Executives no longer receive hand-overs, what they keep, where managers reassign), `docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md` (progress line), `docs/engineering/BUSINESS_RULES.md` §1 (one line under the Sales Team Member row).

- [ ] **Step 1:** Write the sections; mark the two spec corrections (top of this plan) in the plan doc.
- [ ] **Step 2:** Run all checks (Global Constraints). Expected: all pass; record counts.
- [ ] **Step 3:** Merge `origin/staging`, push `claude/nav-1-0-ba-handover`, open the pull request into `staging` with: what and why, **migration to run: `20270410000100_ba_handover_business_associates_only.sql`** (testing database first), that nothing changes until it is run, the checks with results, what was not tested (a real Sales Executive account on the test site).

---

## Pull request 1.1: shared navigation, phone tab bar, Sales Executive and Business Associate menus

### Task 5: The menu model (`roleNav`)

**Files:**
- Create: `src/components/layout/roleNav.ts`
- Test: `supabase/tests/role_nav.test.ts` (style of `sales_head_nav.test.ts`), add `role_nav` to `run-unit.sh`'s `for t in` list

**Interfaces:**
- Produces:
```ts
export interface NavTab<P extends string> { page: P; label: string; segment: string }          // segment '' = the workspace's default tab
export interface NavWorkspace<P extends string> { id: WorkspaceId; label?: string; tabs: NavTab<P>[]; badge?: number }
export interface NavGroup<P extends string> { label?: string; workspaces: NavWorkspace<P>[] }
export interface RoleMenu<P extends string> {
  groups: NavGroup<P>[];
  mobileTabs: readonly [MobileTab, MobileTab, MobileTab, MobileTab, MobileTab];
  aliases: Record<string, P>;            // old page ids and old single address segments -> page
}
export interface MobileTab { workspace: WorkspaceId; label?: string; page?: string }   // page: the tab to open (default: first tab)
export function workspaceOfPage<P extends string>(menu: RoleMenu<P>, page: P): NavWorkspace<P> | undefined;
export function pathOfPage<P extends string>(menu: RoleMenu<P>, page: P): string;        // 'demos/scheduled', 'demos', '' for home
export function pageFromPath<P extends string>(menu: RoleMenu<P>, segments: string[], home: P): P;  // two segments, then one, then aliases, else home
export function allPages<P extends string>(menu: RoleMenu<P>): P[];
export function toShellGroups<P extends string>(menu: RoleMenu<P>, icons: Record<WorkspaceId, React.ElementType>): ShellNavGroup[];  // one ShellNavItem per workspace, id = workspace id
export function searchEntries<P extends string>(menu: RoleMenu<P>): { navId: P; label: string; parent?: string }[];  // every tab, labelled "Workspace › Tab"
```
(`WorkspaceId` from Task 6; `ShellNavGroup` from `shell.tsx`.)

- [ ] **Step 1: Write the failing tests** with a small fixture menu: `pathOfPage` of a default tab is the workspace segment alone and of another tab `ws/tab`; `pageFromPath(['ws','tab'])` → that page; `pageFromPath(['old-seg'])` → alias target; unknown → `home`; `toShellGroups` gives one item per workspace in group order; `searchEntries` covers every tab; a workspace id appearing twice throws.
- [ ] **Step 2: Run** `bash supabase/tests/run-unit.sh` (or the single-test esbuild + node lines from it). Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `roleNav.ts` (pure, no React import except the type).
- [ ] **Step 4: Run** the unit test. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 6: The workspace catalogue

**Files:**
- Create: `src/components/layout/workspaces.ts`
- Test: extend `supabase/tests/role_nav.test.ts`

**Interfaces:**
- Produces: `export type WorkspaceId = 'home' | 'pipeline' | 'demos' | 'crocodial' | 'field-visits' | 'my-tasks' | 'customers' | 'follow-ups' | 'quotations' | 'project-scope' | 'calendar' | 'subscriptions' | 'invoices' | 'service-delivery' | 'daily-reports' | 'demo-languages' | 'chat' | 'notifications' | 'raise-issue' | 'settings' | 'add-lead'` (later plans add ids);
  `export const WORKSPACES: Record<WorkspaceId, { label: string; segment: string; icon: React.ElementType }>`.
  Labels and segments: Home `''`; Sales pipeline `pipeline`; Demos `demos`; Crocodial `crocodial`; Field visits `field-visits`; My tasks `my-tasks`;
  Customers `customers`; Customer follow-ups `follow-ups`; Quotations `quotations`; Project scope `project-scope`; Calendar `calendar`;
  Subscriptions `subscriptions`; Invoices `invoices`; Service delivery `service-delivery`; Daily reports `work-reports`; Demo languages
  `my-languages`; Chat `chat`; Notifications `notifications`; Raise an issue `raise-issue`; Settings `settings`; Add lead `add-lead`.
  Icons (lucide): Home, Target, CalendarClock, PhoneCall, MapPinned, CheckSquare, Users, ListChecks, FileText, FileSignature, CalendarDays,
  Receipt, FileText, PackageCheck, ClipboardList (reports: use `REPORTS_NAV.icon`), Languages, MessageCircle, Bell, LifeBuoy, Settings, Plus.

- [ ] **Step 1: Write the failing test:** every segment is unique and lowercase-kebab; no segment equals `tasks` (old meanings, spec §5.2).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 7: Phone tab bar, keyboard detection, workspace tabs component

**Files:**
- Create: `src/lib/useKeyboardOpen.ts` (move the detection from `src/lib/chat/useFillViewport.ts`; `useFillViewport` calls it so chat behaves as before)
- Create: `src/components/layout/MobileTabBar.tsx`, `src/components/layout/WorkspaceTabs.tsx`
- Modify: `src/components/layout/shell.tsx` (`DashboardShellProps` + render), `src/components/common/EnvironmentBanner.tsx` (sit above the bar when it shows: a CSS variable `--tabbar-h` set by the bar, `bottom: calc(var(--tabbar-h, 0px) + 0.5rem)`)
- Test: `supabase/tests/ui_mobile_tab_bar.test.mjs` (add to `run-unit.sh` `for ui in` list)

**Interfaces:**
- Produces:
  `DashboardShellProps.mobileTabs?: { id: string; label: string; icon: React.ElementType; active: boolean; badge?: number }[]` (exactly five;
  `onSelect(id)` is reused; the shell does not render the bar when `mobileTabs` is absent, so other dashboards are unchanged);
  `useKeyboardOpen(): boolean` (also sets `html[data-kbd="1"]` while open, as today);
  `WorkspaceTabs: React.FC<{ tabs: { id: string; label: string; badge?: number }[]; active: string; onSelect: (id: string) => void; label: string }>`
  (renders nothing for a single tab; `role="tablist"` row, arrow-key movement, horizontally scrollable inside its own box on a phone).
- Bar rules: `lg:hidden fixed bottom-0 inset-x-0`, 5 equal columns, icon + label, `min-h-[56px]`, `padding-bottom: env(safe-area-inset-bottom)`;
  `main` gets `pb-[calc(72px+env(safe-area-inset-bottom))] lg:pb-0` when the bar is shown; hidden when `useKeyboardOpen()` is true or
  `document.body` has `data-dialog-open` (set by the shared modal while open: add the attribute in the shared modal component the
  dashboards use; if there are several, the ones under `src/components/common/`); `z-index` below dialogs.

- [ ] **Step 1: Write the failing UI test** (Playwright, a small page that mounts `DashboardShell` with five `mobileTabs`, as other `ui_*` tests mount components): at 360×740 five buttons with labels, the active one has `aria-current="page"`; tapping one calls `onSelect`; a long list's last row is fully visible above the bar after scrolling to the bottom; focusing a text input with the keyboard simulated (`window.visualViewport` resize as `useFillViewport`'s test does) hides the bar; opening a modal hides it; at 1280 px no bar; no element wider than the viewport at 320 px; `WorkspaceTabs` with four tabs fits 360 px without page overflow and arrow keys move selection.
- [ ] **Step 2: Run** `npm run build && node supabase/tests/ui_mobile_tab_bar.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `useKeyboardOpen`, `MobileTabBar`, `WorkspaceTabs`, the shell prop, the banner offset, the modal attribute.
- [ ] **Step 4: Run** the new test and `ui_mobile_chat`, `ui_mobile_dialogs`, `environment_banner` (unit). Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 8: The Sales Executive / Business Associate menu (`baNav.ts`)

**Files:**
- Create: `src/components/business-associate/baNav.ts`
- Test: `supabase/tests/ba_nav.test.ts` (add `ba_nav` to `run-unit.sh`)

**Interfaces:**
- Consumes: `roleNav` (Task 5), `WORKSPACES` (Task 6), `FieldVisitPage` and `FIELD_VISIT_SEGMENT` from `FieldVisitWorkspace.tsx`.
- Produces: `export type BaSection` (today's `Section` type moved here unchanged, plus `'crocodial-calls' | 'crocodial-leads' | 'demos-to-schedule' | 'demos-done'`);
  `export function baMenu(o: { businessAssociate: boolean; showDemos: boolean }): RoleMenu<BaSection>`.

Menu (spec Appendix A; tabs listed as `page:segment`):
- Top (no label): `home`; `field-visits` › `fv-overview:''`, `fv-assigned:assigned`, `fv-my-visits:my-visits`, `fv-history:history`
  (history shown as a tab until 1.5 folds it into My visits); `pipeline` › `leads:''`, `potential:potential-customers`,
  `onboarding:onboarding`, `part-payments:payment-status`; for a Business Associate, or a Sales Executive with `showDemos`: `demos` ›
  `demos-to-schedule:''`, `demos:scheduled`, `demos-done:done`, `assigned-leads:all-handovers`, `tasks:board`, plus for a Sales Executive
  `scope:project-scope`; `crocodial` › `crocodial-calls:''`, `crocodial-leads:leads`; `work-tasks` (workspace `my-tasks`).
- Sales Executive groups: "Customers": `customers`, `follow-ups`, `quotations` (single tab `quotations`), `calendar`; "Billing and delivery":
  `subscriptions`, `invoices`, `delivery` (workspace `service-delivery`); "Me": `work-reports` (Daily reports); "Help": `chat`,
  `notifications`, `raise-issue`, `settings`.
- Business Associate groups: "Selling": `quotations` › `quotation:''` (Mine), `quotations:all`; `scope` (Project scope); `customers`;
  `follow-ups`; `calendar`; "Billing and delivery" as above; "Me": `work-reports`, `demo-languages`; "Help" as above. The Business Associate
  also has `field-visits` in "Selling" instead of the top group.
- `mobileTabs`: Sales Executive `home`, `field-visits` ("Visits"), `add-lead` ("Add lead", page `fv-add`), `crocodial`, `my-tasks` ("Tasks");
  Business Associate `home`, `pipeline` ("Leads"), `demos`, `crocodial`, `my-tasks` ("Tasks").
- `aliases`: every old `SEGMENT` value and old page id → page: `assigned-leads`→`assigned-leads`, `demo-management`→`demos-to-schedule`,
  `demo-schedule`→`demos`, `tasks`→`tasks`, `quotation`→`quotation`, `scope-of-project`→`scope`, `customer-onboarding`→`onboarding`,
  `part-payments`→`part-payments`, `delivery-queue`→`delivery`, `my-languages`→`demo-languages`, every `FIELD_VISIT_SEGMENT` value →
  its page, except `field-visit-all-leads` / `-my-leads` / `-department-leads` / `-to-accounts` / `-returned` → `fv-overview`
  (Overview keeps those filters; the dashboard passes the filter, Task 9) and `field-visit-add-lead` → `fv-add`.
  Pages that are not menu entries but stay reachable by link: `fv-add`, `digital-profile`, `research`, `income` (keep in `allPages`
  through a hidden workspace or an explicit `extraPages` list in the menu; choose one and test it).

- [ ] **Step 1: Write the failing tests:** both variants have exactly five mobile tabs with the labels above; each mobile tab's workspace exists
  in the menu (`add-lead` resolves to `fv-add`); every entry of today's `NAV` and `FIELD_VISIT_NAV` (copy the id list into the test as
  `OLD_IDS`) resolves through the menu or `aliases` to a page in `allPages` **for the Business Associate**; for a Sales Executive with
  `showDemos: false` every old id resolves except the Business Associate-only ones (`assigned-leads`, `demo-management`, `tasks`, `quotation`,
  `demos`, `scope`, `demo-languages`), which resolve to `home`; with `showDemos: true` they resolve to their Demos tabs (and
  `demo-languages` still to `home`); no workspace appears twice; labels match spec §5.6 (`Service delivery`, `Customer follow-ups`,
  `Potential customers`, `Payment status`, `Project scope`, `Demo languages`, `Notifications`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `baMenu`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 9: Wire the dashboard

**Files:**
- Modify: `src/components/business-associate/BusinessAssociateDashboard.tsx`
- Modify: `src/utils/router.ts:75` (`baMatch` accepts up to two page segments: `(?:\/[^/]+(?:\/[^/]+)?)?`)
- Modify: `src/components/business-associate/AssignedLeadsPage.tsx` (optional prop `initialDemoStatus?: string`, seeds `demoStatus`)
- Modify: `src/components/field-visit/FieldVisitWorkspace.tsx` (optional `initialFilter` for Overview, used by the old-address aliases; read the
  filter tab ids from the Overview component)
- Modify: `src/components/business-associate/HomePage.tsx` (remove the two Crocodial panels; they move to the Crocodial workspace)
- Create: `src/components/business-associate/useBaMetricsOnce.ts`
- Create: `src/components/business-associate/CrocodialWorkspacePage.tsx` (tabs render `CrocodialActivityPanel` with `showDemos` and `CrocodialLeadsPanel` with `hideWhenOff={false}`)
- Test: update `supabase/tests/ui_sales_role_dashboards.test.mjs`, `supabase/tests/sales_dashboard_routing.test.ts`, `supabase/tests/e2e/business-associate.e2e.mjs`, `supabase/tests/e2e/telecaller-ba-sync.e2e.mjs`, `supabase/tests/e2e/field-visit.e2e.mjs`; add checks to `supabase/tests/ui_mobile_tab_bar.test.mjs` or a new `ui_ba_navigation.test.mjs`

**Interfaces:**
- Consumes: `baMenu`, `roleNav` helpers, `WORKSPACES`, `MobileTabBar` via `DashboardShell.mobileTabs`, `WorkspaceTabs`, `businessAssociateApi.metrics()`.
- Produces: `useBaMetricsOnce(enabled: boolean): BaDashboardMetrics | null` (one request per dashboard mount, shared through a module-level
  promise reset on sign-out; `HomePage` uses it instead of its own `/ba/metrics` call so Home makes no extra request);
  `parseBaPage(path: string, menu: RoleMenu<BaSection>): BaSection` (replaces today's export; `sales_dashboard_routing.test.ts` updated).

Rules:
- `showDemos` = Business Associate, or `metrics.totalAssignedLeads > 0` for a Sales Executive; `useBaMetricsOnce(!isBA)`. Until metrics arrive a
  Sales Executive's menu has no Demos; an address inside Demos waits for metrics before deciding (shows the page loader, then the page or Home).
- `open(page)` navigates to `BA_BASE(userId) + '/' + pathOfPage(menu, page)`; `popstate` re-parses; `go: BaNavigate` and `useOpenSyncRequest`
  keep their page ids (`demo-management` now resolves to `demos-to-schedule`, `assigned-leads` to the All handovers tab).
- Sidebar `active` = the current page's workspace id; `onSelect(workspaceId)` opens that workspace's first tab, or the page an id names when
  it is a page (search, aliases).
- Inside a multi-tab workspace render `WorkspaceTabs` above the page component; tabs map to today's components: `demos-to-schedule` →
  `AssignedLeadsPage mode="demos" initialDemoStatus="DEMO_REQUIRED"`, `demos-done` → `AssignedLeadsPage mode="demos" initialDemoStatus="DEMO_COMPLETED"`,
  `demos` → `DemoSchedulePage`, `assigned-leads` → `AssignedLeadsPage mode="leads"`, `tasks` → `TasksPage` (tab label "Board"),
  `crocodial-calls` / `crocodial-leads` → `CrocodialWorkspacePage` with that tab. Quotations › Mine is today's `quotation` page.
- Page title of the `AssignedLeadsPage` inside Demos stays as today; the workspace tab row carries the new names.
- Switch every page import to `lazyPage()` (`src/lib/lazyPage.tsx`) as the Telecaller dashboard does; `HomePage` stays eager.
- `mobileTabs` from `menu.mobileTabs`, icons from `WORKSPACES`, active = the tab whose workspace holds the page; chat badge on `chat` workspace,
  reports badge on `daily-reports`, pipeline counts unchanged.

- [ ] **Step 1: Update the tests first:** `sales_dashboard_routing.test.ts` expects two-segment addresses and the aliases of Task 8; UI test at
  390×844 as a Business Associate: tabs Home · Leads · Demos · Crocodial · Tasks, Demos opens "To schedule" with its four other tabs, Back
  returns to the previous tab and the Demos tab stays active; as a Sales Executive with `totalAssignedLeads: 0`: tabs Home · Visits · Add lead ·
  Crocodial · Tasks, no Demos in the drawer, `/…/demo-management` opens Home; with `totalAssignedLeads: 1`: Demos present, opening
  `/…/assigned-leads` lands on All handovers; `/…/field-visit-all-leads` opens Field visits › Overview with the All filter; a
  `BA_CONTACT_ASSIGNED` notification opens All handovers; global search finds "Demos › Scheduled"; the number of API requests on opening Home
  as a Business Associate is not higher than before (count with the stub server; record before/after); the e2e files' selectors follow the
  new labels without dropping a step.
- [ ] **Step 2: Run** `npm run build && bash supabase/tests/run-unit.sh`. Expected: the updated tests FAIL.
- [ ] **Step 3: Implement** the wiring above.
- [ ] **Step 4: Run** `npm run typecheck && npm run build && bash supabase/tests/run-unit.sh`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 10: Phone audit, documents and pull request 1.1

**Files:** `docs/MOBILE_UI_GUIDELINES.md` (new section: the phone tab bar and `WorkspaceTabs`, how a dashboard adopts them),
`docs/SALES_ROLES.md`, `docs/BUSINESS_ASSOCIATE.md`, `docs/FIELD_VISIT.md` (new menu), `docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md`
(progress), `docs/engineering/CODE_PATTERNS.md` §1 (the role-menu pattern, one paragraph).

- [ ] **Step 1:** Run `node scripts/mobile-audit/run.mjs ui_sales_role_dashboards ui_mobile_tab_bar` (add the new UI test names). Expected: exit 0, nothing scrolls sideways at 320 / 360 / 390 / 430 / 768.
- [ ] **Step 2:** Write the documents.
- [ ] **Step 3:** Run all checks (Global Constraints). Expected: pass.
- [ ] **Step 4:** Merge `origin/staging`, push `claude/nav-1-1-shell-ba`, open the pull request into `staging`: what changed with a before/after
  menu for both roles, no migration, request counts before/after, checks with results, what was not tested (real phones: Android Chrome and
  iOS Safari on the test site), the two spec corrections.

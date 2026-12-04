# Crocodial Integration page: simpler layout - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Super Admin's long Crocodial Integration page with folded sections: Connection status by Admin account (nested Technical details / Settings) and a Department + Division picker that shows only that department's People / Sync / Leads / Settings.

**Architecture:** Layout-only refactor of `src/components/crocodial/CrocodialAdminPage.tsx` (MD scope). Shared pieces move to `CrocodialAdminParts.tsx`; two new section components; a `Disclosure` building block in `ui.tsx`. The CEO scope keeps its current rendering. No API, database or permission change.

**Tech Stack:** React + TypeScript + Tailwind, Playwright browser tests with a fake API (`supabase/tests/ui_crocodial*.test.mjs`, harness `supabase/tests/ui/crocodial_harness.tsx`).

**Spec:** `docs/superpowers/specs/2026-12-04-crocodial-admin-ui-simplify-design.md`

## Global Constraints

- No change to API calls, request bodies, permissions or data; every action available today stays reachable on the MD page.
- CEO page (`scope="CEO"`) renders exactly as before; `ui_crocodial_ceo_setup` passes unchanged.
- Sections closed by default except People; a closed section's body is not mounted.
- A Crocodial user without a mapping is "Not mapped"; never "has no CRM account".
- Keep existing `data-testid`s where the element still exists (`croc-connection`, `croc-mapping`, `croc-mapping-form`, `croc-sync`, `croc-health-*`, `croc-rollout`, `croc-audit`, `croc-test`, `croc-test-result`, `croc-key-source`, `croc-managed-by`).
- Mobile (390 px): no sideways page scroll.

## Review Focus

- A department served by two accounts: the Admin account picker switches People/Sync/Leads to that account; nothing of the other account shows.
- Changing Department or Division resets the Map preselection and the Manage-open rows (no stale person from the previous department).
- A link with no branch (older set-up): People lists all the account's users; mappings with no branch still appear.
- Health report request fails: status line falls back to stored health; page still usable.
- A refused action (e.g. linking a branch already linked) shows its message in the section that caused it, not lost at the top.

---

### Task 1: Building blocks (Disclosure, shared parts, HealthDetails)

**Files:**
- Modify: `src/components/crocodial/ui.tsx` (add `Disclosure`)
- Create: `src/components/crocodial/CrocodialAdminParts.tsx` (move from `CrocodialAdminPage.tsx`: `errText`, `when`, `HEALTH`, `MD_OFF`, `linkBadge`, `ConnectionForm`, `MappingForm`, `CountFrom`, `MappingCard`, `SyncPanel`, `RESOURCE_LABEL`, all exported)
- Modify: `src/components/crocodial/CrocodialConnectionHealth.tsx` (extract `HealthDetails`)
- Modify: `src/components/crocodial/CrocodialAdminPage.tsx` (import the moved parts)

**Interfaces:**
- Produces: `Disclosure: React.FC<{ title: React.ReactNode; summary?: React.ReactNode; right?: React.ReactNode; defaultOpen?: boolean; testId?: string; nested?: boolean; children: React.ReactNode }>` - header `<button aria-expanded>`; body mounted only when open; `data-testid={testId}` on the wrapper, `data-open` attribute "true"/"false".
- Produces: `MappingForm` gains `initialExternalId?: number` (preselects the Crocodial user; the parent remounts it with a key when it changes).
- Produces: `HealthDetails: React.FC<{ health: CrocodialConnectionHealth; server: CrocodialHealthReport['server'] }>` - the per-connection block (category, historical note, mismatch, `dl`, runtimes table) with the same test ids; `CrocodialConnectionHealth` renders it per connection (unchanged output).

- [ ] **Step 1:** Move the parts and add the interfaces above (pure move + the two additions).
- [ ] **Step 2:** Run `npm run typecheck` → no errors; `npm run build`; `node supabase/tests/ui_crocodial.test.mjs`, `ui_crocodial_branches`, `ui_crocodial_division`, `ui_crocodial_ceo_setup` → all PASSED (refactor changes nothing visible).
- [ ] **Step 3:** Commit `Crocodial admin: move shared parts, add Disclosure and HealthDetails`.

### Task 2: Connection status by Admin account

**Files:**
- Create: `src/components/crocodial/CrocodialAccountStatus.tsx`
- Modify: `src/components/crocodial/CrocodialAdminPage.tsx` (MD branch renders it instead of `CrocodialConnectionHealth` and the per-connection header/key/overview blocks)
- Test: `supabase/tests/ui_crocodial.test.mjs` (+ fake API answers already there)

**Interfaces:**
- Consumes: Task 1 parts; `crocodialApi.connectionHealth()`, `healthCategory`, `HealthDetails`.
- Produces: `CrocodialAccountStatus: React.FC<{ data: CrocodialAdminOverview; sync: CrocodialSyncStatus[]; busy: string | null; run: Run; reloadKey: number; onFlash: (t: string) => void; reload: () => void }>` where `type Run = (key: string, fn: () => Promise<unknown>, text?: string, at?: string) => Promise<void>` (exported from Parts). Each connection: `Disclosure testId="croc-connection"`; summary = served links `Dept · Division`, badge (`healthCategory` label/tone, fallback `HEALTH`), On/Off, last success. Body: facts (`data-testid="croc-account-facts"`), buttons Test connection (`croc-test`), Sync now, Switch on/off, Edit; nested `Disclosure testId="croc-technical"` (HealthDetails + server line) and `Disclosure testId="croc-settings"` (managed by, key source, `CrocodialKeyForm`, `CrocodialAccountOverview`, edit form).

- [ ] **Step 1: Update `ui_crocodial.test.mjs`** - add checks: on load every `[data-testid=croc-connection]` has `data-open="false"` and no `croc-health-connection` is in the DOM; opening an account shows `croc-account-facts` with "people mapped" text; opening `croc-technical` shows `croc-health-category` for that account only; Test connection still posts `/crocodial/connections/:id/test` and shows `croc-test-result`. Rewrite existing steps that read the key/managed-by/health to open the account (and Settings / Technical details) first; keep every assertion.
- [ ] **Step 2:** Run `node supabase/tests/ui_crocodial.test.mjs` → FAIL (no Disclosure yet).
- [ ] **Step 3:** Implement `CrocodialAccountStatus` and wire it in the MD page.
- [ ] **Step 4:** Run the test → PASSED; `ui_crocodial_ceo_setup` → PASSED.
- [ ] **Step 5:** Commit `Crocodial admin: connection status by Admin account, details folded`.

### Task 3: Departments view

**Files:**
- Create: `src/components/crocodial/CrocodialDepartmentView.tsx`
- Modify: `src/components/crocodial/CrocodialAdminPage.tsx` (MD branch: render it; remove the MD-only branch picker / BranchLinks / Step 4 code from the per-connection map; the CEO branch stays)
- Modify: `src/components/crocodial/CrocodialBranchLinks.tsx` only if a helper is reused (`divisionLabel`, `linkName`, `DIVISION_OPTIONS` stay exported); remove `BranchPicker`/`BranchLinks` only if nothing else imports them
- Test: `supabase/tests/ui_crocodial_branches.test.mjs`, `supabase/tests/ui_crocodial_division.test.mjs`

**Interfaces:**
- Consumes: Task 1 parts (`MappingForm` with `initialExternalId`, `MappingCard`, `SyncPanel`, `Disclosure`), `Run`.
- Produces: `CrocodialDepartmentView: React.FC<{ data: CrocodialAdminOverview; sync: CrocodialSyncStatus[]; busy: string | null; run: Run; onFlash: (t: string) => void; reload: () => void }>`.
  - Pickers: `<select aria-label="Department">`, `<select aria-label="Division">` (Sales/Support), and `<select aria-label="Admin account">` only when 2+ links serve the pair. Options: departments allowed in rollout or linked. Choice kept with `useSessionState('crm:croc-admin:dept', ...)` from `../leadTags/TagFilters`. Default: first department with a link.
  - Served-by line `data-testid="croc-served-by"`: `<account> · branch <name> (id N) · On|Off`.
  - No link: rollout not allowed → `data-testid="croc-dept-not-allowed"` text "Not allowed in Rollout"; else form `data-testid="croc-dept-link-form"` (Admin account select, Crocodial branch select of that account, button "Link (stays off)" → `saveDepartmentLink({connectionId, departmentId, division, enabled:false, stage:'PILOT'})` then `setDepartmentLinkBranch(id, branch)`).
  - `Disclosure testId="croc-people" defaultOpen`: table `data-testid="croc-people-table"`, one `tr[data-testid="croc-person"]` per Crocodial user of the link's branch (all account users if the link has no branch; users mapped in this dept+division whose branch is null also listed). Status text: "Approved · In effect" / "Approved · Not in effect" / "Pending" / "Mapped to <Dept Division>" / "Not mapped". Actions: "Map" (sets `initialExternalId`, scrolls the form into view) for Not mapped; "Manage" toggles a row with the existing `MappingCard` (Pending rows start open). Then the not-in-effect warning, `MappingForm`, and hint "Not in the list? Add them as a team member of <Dept> <Division> first." Reset Map/Manage state when department, division or account changes.
  - `Disclosure testId="croc-dept-sync"`: `SyncPanel` of the serving connection.
  - `Disclosure testId="croc-dept-leads"`: `CrocodialLeadPipeline connectionId`.
  - `Disclosure testId="croc-dept-settings"`: branch select `aria-label="Crocodial branch of <Dept> · <Division>"` (`setDepartmentLinkBranch`), link stage badge, "Switch on"/"Switch off" (`croc-link-toggle`, `saveDepartmentLink` with `!enabled`).

- [ ] **Step 1: Rewrite the two tests for the department flow**, keeping their behavioural checks: branches - picking a department shows only its served-by account/branch and only that branch's Crocodial users; changing a link's branch in Settings sends one PATCH for that link only; an unlinked allowed department shows the link form and linking sends the save + branch calls; an older mapping with no branch shows under its user's branch; the account overview still loads only when opened (Connection status > Settings). Division - Support picked shows only Support links/people and the mapping form `data-division="SUPPORT"` with label `CRM employee (<Dept> Support)`; a department served by two accounts shows the Admin account picker and switching it changes the People rows; changing department clears a Map preselection. Add: 390 px no sideways scroll.
- [ ] **Step 2:** Run both → FAIL.
- [ ] **Step 3:** Implement `CrocodialDepartmentView`; wire it; remove the replaced MD code.
- [ ] **Step 4:** Run `ui_crocodial`, `ui_crocodial_branches`, `ui_crocodial_division`, `ui_crocodial_ceo_setup`, `ui_crocodial_source_filters` → PASSED; `npm run typecheck`.
- [ ] **Step 5:** Commit `Crocodial admin: departments view with People, Sync, Leads and Settings`.

### Task 4: Fold Rollout / Add account / History; docs; full checks

**Files:**
- Modify: `src/components/crocodial/CrocodialAdminPage.tsx` (MD: Rollout `Disclosure testId="croc-rollout-section"`, Add an Admin account `Disclosure` with `ConnectionForm`, History `Disclosure`)
- Modify: `docs/CROCODIAL_INTEGRATION.md` (short "Page layout" section: where each task lives now)
- Test: `supabase/tests/ui_crocodial.test.mjs` (rollout allow/pause steps open the Rollout section first)

- [ ] **Step 1:** Update the rollout/history checks to open their sections; assert all three are closed on load.
- [ ] **Step 2:** Implement; run the five Crocodial browser tests → PASSED.
- [ ] **Step 3:** `npm run typecheck && npm run build && npm run test:unit` → no new failures (known unrelated failures on staging: `no_hardcoded_secrets`, `ai_studio`, `issue_routing`, `sales_role_dashboards`, `ui_hr_shell`).
- [ ] **Step 4:** Screenshot the MD page (desktop + 390 px) from the harness for the owner.
- [ ] **Step 5:** Merge `origin/staging`, commit `Crocodial admin: fold rollout, add-account and history; docs`, push `claude/awesome-cray-76sc2y`.

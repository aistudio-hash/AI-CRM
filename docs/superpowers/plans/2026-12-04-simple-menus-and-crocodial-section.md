# Simple menus (phone bottom bar + explained "More") and a Crocodial section everywhere: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pull request 1 of the design: every dashboard gets a phone bottom bar (4 most-used items + More), More lists the role's whole
current menu in plain groups with one line on what each item is for, and every Sales and Support dashboard gets a Crocodial menu entry.

**Architecture:** Frontend only, no migration. One pure module holds the descriptions and each role's preferred bottom items, and picks
the bar's items from the menu a dashboard already builds. One component (`MobileNav`) draws the bar and the More sheet from the same
`ShellNavGroup[]` the side menu uses, so the two can never disagree. `DashboardShell` (16 dashboards) and `TeamMemberLayout` render it.
A `CrocodialSection` page wraps the existing Crocodial panels and always says something (connected, team, or "not connected yet").

**Tech Stack:** React 18 + TypeScript + Tailwind, lucide-react icons, the existing `BottomSheet`, esbuild unit tests
(`supabase/tests/*.test.ts`), Playwright browser tests with a harness (`supabase/tests/ui/*_harness.tsx`, `*.test.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-04-sales-field-leads-simple-ui-design.md` (sections 5.4 Part A and 5.5).

## Global Constraints

- **No feature is removed from anyone's dashboard**; nothing is reordered beyond what a dashboard already does; side menus keep working as today.
- Bottom bar: phones and tablets only (below the `lg` breakpoint, 1024 px, the same breakpoint as the sidebar drawer); 5 buttons, the last is always **More**; 44 px minimum touch targets; `pb-[env(safe-area-inset-bottom)]`; the current page highlighted with `aria-current="page"`.
- More: the role's **whole current menu** (including the shell's shared entries: Attendance, Meetings, Notice Board, Wallet, Bugs), grouped as the side menu groups it, each item with one line on what it is for; an item without a description shows only its name.
- Descriptions: plain simple English, one sentence, at most 90 characters, no jargon ("Crocodial" is allowed: it is the app's name).
- Not-connected Crocodial text, exactly: `Your Crocodial account isn't connected yet. Ask your administrator.`
- Follow `AGENTS.md`: branch `claude/serene-maxwell-28kon2`, pull request into `staging`, add the new unit test name to the `for t in ...` list and the browser test to the `for ui in ...` list of `supabase/tests/run-unit.sh` without removing anyone's; no `package-lock.json` changes.
- Scope of "every dashboard" in this pull request: the 16 dashboards on `DashboardShell` (including the Technical Support consultant, through `ConsultantLayout`) and `TeamMemberLayout`. The older department-view sidebar (`src/components/layout/Sidebar.tsx`, rendered from `src/App.tsx` for the Super Admin's and HR's department workspaces) has no Sales or Support frontline users; it gets the same `MobileNav` in a follow-up pull request, which the pull request description names.
- Use existing pieces: `BottomSheet` (`src/components/common/BottomSheet.tsx`), `closeMenu` (`menuState.ts`), `CrocodialActivityPanel`, `CrocodialLeadsPanel`, `CrocodialTeamPanel`, `crocodialApi.refreshCapabilities()`.

## Review Focus

1. **A menu entry with sub-pages** (Team Lead "My Leads", Telecaller "Field Visit"): it is not a page. The bar must open its first sub-page, and More must list its sub-pages, never a dead button. (Test in Task 1 and Task 2.)
2. **A preferred item the person's menu does not have** (a Team Lead not connected to Crocodial, an older role): the bar fills the slot from the menu in order and never shows a duplicate or an empty slot. (Task 1.)
3. **The bar covering the page's last rows or a page's own sticky Save button on a phone**: the content area reserves the bar's height below `lg`. (Task 3 browser check at 390 px: the last element of a long page is reachable and not under the bar.)
4. **Shell overlays** (Attendance, Meetings, Notice Board, Wallet): choosing one from the bar or More must open it exactly as the side menu does (through the shell's `select`), and the bar highlights it. (Task 3.)
5. **Crocodial capabilities request fails or the database is older**: the Crocodial page shows an error with Try again, never a blank page and never zeros. (Task 5.)

---

### Task 1: The menu descriptions and the bottom-bar picker

**Files:**
- Create: `src/components/layout/mobileNav.ts`
- Test: `supabase/tests/mobile_nav.test.ts`
- Modify: `supabase/tests/run-unit.sh` (add `mobile_nav` to the `for t in ...` list)

**Interfaces:**
- Produces:
  - `export const NAV_DESCRIPTIONS: Readonly<Record<string, string>>` (key: menu id, value: one line)
  - `export function describeNav(id: string): string | undefined`
  - `export type BottomBarRole = 'TELECALLER' | 'BUSINESS_ASSOCIATE' | 'SALES_MEMBER' | 'SUPPORT_MEMBER' | 'TEAM_LEAD' | 'SUPPORT_LEAD' | 'SALES_HEAD' | 'DEPARTMENT_HEAD' | 'UNIFIED'`
  - `export const BOTTOM_BAR_PREFERENCES: Readonly<Record<BottomBarRole, readonly string[]>>`
  - `export interface BottomBarEntry { id: string; label: string; icon: React.ElementType }` where `id` is always a page id
  - `export function pickBottomItems(groups: ShellNavGroup[], preferred: readonly string[], max?: number): BottomBarEntry[]` (default `max` 4)

- [ ] **Step 1: Write the failing test** `supabase/tests/mobile_nav.test.ts` (same `check` style as `field_visit_tracking.test.ts`). Fixture groups: `[{ items: [__attendance, home] }, { label: 'Sales', items: [leads, { id: 'fv', children: [{id:'fv-add'},{id:'fv-mine'}] }, demos] }, { label: 'Work', items: [tasks] }]`. Assertions:
  - `pickBottomItems(g, ['home','leads','missing','__attendance'])` ids are `['home','leads','__attendance','fv-add']` (missing skipped, filled from menu order with the first page of the parent `fv`).
  - `pickBottomItems(g, ['fv'])[0].id === 'fv-add'` and its label is the parent's label (`'Field Visit'`).
  - `pickBottomItems(g, ['home','home','leads'])` has no duplicate ids.
  - `pickBottomItems([{ items: [home] }], [])` returns exactly `[home]` (never pads).
  - every value of `NAV_DESCRIPTIONS` is non-empty, ends with `.`, and is at most 90 characters.
  - every id in every `BOTTOM_BAR_PREFERENCES` list is unique within its list and has at most 4 entries.
  - `describeNav('__attendance')` is defined; `describeNav('no-such-id')` is `undefined`.
- [ ] **Step 2:** Run `npm run test:unit 2>&1 | grep -A3 "=== mobile_nav"`. Expected: the build fails (module missing).
- [ ] **Step 3: Implement `src/components/layout/mobileNav.ts`.** `ShellNavGroup` is a type import from `./shell`. Picking: flatten the groups in order into page entries (an item with `children` contributes one entry per child, and a lookup from the parent id to its first child labelled with the parent's label); take preferred ids in order (a parent id resolves to its first child), skip unknown ids and repeats, then fill from the flattened order up to `max`.
  Preferences (spec 5.4; ids that a menu lacks fall back automatically):

  | Role | Preferred |
  |---|---|
  | TELECALLER | `home`, `leads`, `crocodial-section`, `__attendance` |
  | BUSINESS_ASSOCIATE | `home`, `leads`, `demos`, `__attendance` |
  | SALES_MEMBER | `home`, `leads`, `crocodial-section`, `__attendance` |
  | SUPPORT_MEMBER | `customers`, `my-clients`, `tickets`, `__attendance` |
  | TEAM_LEAD | `overview`, `customers`, `my-leads-group`, `crocodial-section` |
  | SUPPORT_LEAD | `dashboard`, `customers`, `tickets`, `crocodial-section` |
  | SALES_HEAD / DEPARTMENT_HEAD / UNIFIED | `overview`, `leads`, `customers`, `crocodial-section` |

  Descriptions: one line for each id listed in this table and for the shared ids (`__attendance`, `__meetings`, `__notices`, `__wallet`, `__bugs`, `__ceo_availability`) and these menu ids: `home`, `dashboard`, `overview`, `leads`, `my-leads`, `potential`, `onboarding`, `part-payments`, `customers`, `my-clients`, `tasks`, `work-tasks`, `follow-ups`, `calendar`, `demos`, `call-performance`, `quotations`, `invoices`, `delivery`, `tickets`, `recharges`, `import`, `add-customer`, `subscriptions`, `scope`, `demo-languages`, `assigned-leads`, `notifications`, `settings`, `chat`, `raise-issue`, `work-reports`, `income`, `team-members`, `team`, `performance`, `assigned-tasks`, `field-visits`, `crocodial-section`, `crocodial`, `crocodial-me`, `crocodial-leads`. Examples of the tone: `__attendance`: "Punch in when you start and punch out when you finish." · `potential`: "Leads that showed real interest and may buy soon." · `part-payments`: "Customers who paid part of the amount; the rest is still due." · `scope`: "Write down exactly what the customer gets, before the work starts." · `crocodial-section`: "Your calls from the Crocodial app: how many, connected, talk time." The owner reviews the wording on the test site.
- [ ] **Step 4:** Run `npm run test:unit 2>&1 | grep -A12 "=== mobile_nav"`. Expected: all `ok -`, no `not ok`.
- [ ] **Step 5: Commit** `git add src/components/layout/mobileNav.ts supabase/tests/mobile_nav.test.ts supabase/tests/run-unit.sh && git commit` with the message "Menus: one-line descriptions and the phone bottom-bar picker".

### Task 2: The bottom bar and the More sheet component

**Files:**
- Create: `src/components/layout/MobileNav.tsx`
- Create: `supabase/tests/ui/mobile_nav_harness.tsx` (renders `DashboardShell` with a Telecaller-like menu, the Field Visit parent and the shared entries; uses `supabase/tests/ui/meetings_stubs.ts` for the Supabase client as `ui_sales_role_dashboards.test.mjs` does)
- Create: `supabase/tests/ui_mobile_nav.test.mjs`
- Modify: `supabase/tests/run-unit.sh` (add `ui_mobile_nav` to the `for ui in ...` list)

**Interfaces:**
- Consumes: `pickBottomItems`, `describeNav`, `BottomBarEntry` (Task 1); `ShellNavGroup` (`shell.tsx`); `BottomSheet`.
- Produces: `export const MobileNav: React.FC<{ groups: ShellNavGroup[]; active: string; onSelect: (id: string) => void; preferred?: readonly string[] }>`.
  The bar has `data-testid="mobile-bottom-bar"` and is a `<nav aria-label="Quick menu">` with class `lg:hidden fixed bottom-0 inset-x-0 z-30`. The More button has the text `More` and opens `<BottomSheet title="More" testId="more-sheet">`. Each More row is a `<button>` with the item's name and, under it, its description; groups keep their side-menu labels (an unlabelled first group is titled "Main"). Choosing a row calls `onSelect(id)` and closes the sheet. More is highlighted when the active page is not one of the 4 bar items.

- [ ] **Step 1: Write the failing browser test** `ui_mobile_nav.test.mjs` (pattern of `ui_sales_role_dashboards.test.mjs`: esbuild the harness, a local server, Chromium). At **390×844**:
  - the bar is visible with exactly 5 buttons, labels `Home`, `Leads`, `Crocodial`, `Attendance`, `More`;
  - tapping `Leads` makes the harness's current page `leads` and gives that button `aria-current="page"`;
  - tapping `More` shows `more-sheet`; it contains every side-menu entry name, including `Notice Board`, `Wallet` and both Field Visit sub-pages, and the text `Punch in when you start and punch out when you finish.`;
  - tapping `Notice Board` in More closes the sheet and the harness shows the Notice Board overlay;
  - the harness page's last element (`data-testid="page-end"`) scrolled into view is not covered by the bar (its bottom is above the bar's top).
  At **1280×800**: the bar is not visible (`isVisible()` false) and the side menu still lists every entry.
- [ ] **Step 2:** Run `npm run build && node supabase/tests/ui_mobile_nav.test.mjs`. Expected: fails (component missing).
- [ ] **Step 3: Implement `MobileNav`** in `src/components/layout/MobileNav.tsx`. Icons from the `ShellNavItem`; More uses lucide `MoreHorizontal`.
- [ ] **Step 4:** Leave the test failing until Task 3 wires the shell, or have the harness render `MobileNav` beside `DashboardShell`'s content only for this step; it passes fully after Task 3.
- [ ] **Step 5: Commit** "Menus: phone bottom bar and the More sheet".

### Task 3: Wire the bar into `DashboardShell` and `TeamMemberLayout`

**Files:**
- Modify: `src/components/layout/shell.tsx` (`DashboardShellProps`, `DashboardShell`, `NavButton`)
- Modify: `src/components/team-member/TeamMemberLayout.tsx`

**Interfaces:**
- Consumes: `MobileNav` (Task 2).
- Produces: `DashboardShellProps.bottomBar?: readonly string[]` (preferred ids; omitted means the first 4 pages of the menu); `NavButton` gets an optional `description?: string` rendered as the button's `title` (desktop tooltip) only.

- [ ] **Step 1:** Extend `ui_mobile_nav.test.mjs` with: on desktop, hovering the side-menu `Attendance` button exposes `title` equal to its description; and a second harness case rendering `TeamMemberLayout` at 390 px shows the bar with `More` and its sheet lists `Leads`.
- [ ] **Step 2:** Run it. Expected: the new checks fail.
- [ ] **Step 3: Implement.** In `DashboardShell`, render `<MobileNav groups={navGroups} active={shownActive} onSelect={id => select(id)} preferred={bottomBar} />` after `<main>`, and give `<main>` the classes `pb-24 lg:pb-0` (keep `flush` pages: add the padding to them too, since Chat's composer must not sit under the bar). Pass `description={describeNav(it.id)}` to each `NavButton`. In `TeamMemberLayout`, build a `ShellNavGroup[]` from the items it already renders (the shared overlays + its `navItems`, with `PIPELINE_CHILDREN` as the `leads` children) and render `MobileNav` with `onSelect={id => handleNavClick(id as TeamMemberNav)}` and `preferred={BOTTOM_BAR_PREFERENCES.SALES_MEMBER}`; reserve the same bottom padding.
- [ ] **Step 4:** Run `npm run typecheck && npm run build && node supabase/tests/ui_mobile_nav.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Run the existing shell-dependent browser tests that cover phones: `node supabase/tests/ui_mobile_dialogs.test.mjs`, `ui_mobile_chat.test.mjs`, `ui_unified_dashboard.test.mjs`, `ui_department_head_dashboard.test.mjs`, `ui_global_search.test.mjs`. Expected: PASS (a failure caused by the bar covering a button is fixed in the shell, never by weakening the test).
- [ ] **Step 6: Commit** "Menus: bottom bar on every shared dashboard and the Team Member layout".

### Task 4: Each role's bottom-bar choice

**Files:**
- Modify: `src/components/telecaller/TelecallerDashboard.tsx`, `src/components/business-associate/BusinessAssociateDashboard.tsx`, `src/components/support-member/SupportMemberDashboard.tsx`, `src/components/support-lead/SupportLeadDashboard.tsx`, `src/components/team-lead/TeamLeadDashboard.tsx`, `src/components/sales-head/SalesHeadDashboard.tsx`, `src/components/tasks/DepartmentHeadDashboard.tsx`, `src/components/unified/UnifiedDashboard.tsx`

**Interfaces:**
- Consumes: `BOTTOM_BAR_PREFERENCES` (Task 1), `DashboardShellProps.bottomBar` (Task 3).

- [ ] **Step 1:** Add to `mobile_nav.test.ts` a check per role that `pickBottomItems(<that role's fixture menu copied from the dashboard's NAV ids listed in this plan's Task 1 table>, BOTTOM_BAR_PREFERENCES.<ROLE>)` returns 4 distinct entries.
- [ ] **Step 2:** Run it; expected PASS for the picker (fixtures only), confirming the preferences resolve.
- [ ] **Step 3:** Pass `bottomBar={BOTTOM_BAR_PREFERENCES.<ROLE>}` to each `DashboardShell` above (the Department Head dashboard uses `DEPARTMENT_HEAD`, the unified one `UNIFIED`). No other change to these files in this task.
- [ ] **Step 4:** `npm run typecheck`. Expected: no errors.
- [ ] **Step 5: Commit** "Menus: the four most-used items per role".

### Task 5: The Crocodial section on every Sales and Support dashboard

**Files:**
- Create: `src/components/crocodial/CrocodialSection.tsx`
- Modify: the eight dashboards of Task 4 and `src/components/team-member/TeamMemberLayout.tsx` (+ `TEAM_MEMBER_NAVS`)
- Create: `supabase/tests/ui/crocodial_section_harness.tsx`, `supabase/tests/ui_crocodial_section.test.mjs`; add `ui_crocodial_section` to `run-unit.sh`

**Interfaces:**
- Consumes: `crocodialApi.refreshCapabilities()` (returns `CrocodialRefreshCapabilities`: `active`, `kind`, `self.state`, `eligible`), `CrocodialActivityPanel`, `CrocodialLeadsPanel`, `CrocodialTeamPanel`.
- Produces: `export const CROCODIAL_SECTION_NAV_ID = 'crocodial-section'`; `export const CrocodialSection: React.FC` (no props: the database decides what the signed-in person may see).

- [ ] **Step 1: Write the failing browser test** with a fake `/api/v1/crocodial/refresh-capabilities` (and the endpoints the panels call), one case each:
  - not mapped (`self.state: 'NOT_MAPPED'`, `kind: 'EMPLOYEE'`): the page heading `Crocodial` and exactly `Your Crocodial account isn't connected yet. Ask your administrator.`;
  - connected employee: `My Crocodial Activity` is shown, the not-connected text is not;
  - manager not connected himself but with a team (`kind` not `EMPLOYEE`, `eligible: true`): `Team Crocodial Activity` is shown;
  - the capabilities request answers 500: a `role="alert"` message with a `Try again` button; pressing it after the server recovers shows the activity.
- [ ] **Step 2:** Run it; expected FAIL.
- [ ] **Step 3: Implement `CrocodialSection`:** `PageTitle` "Crocodial" with the subtitle "Your calls from the Crocodial app (read-only)."; load capabilities once (and on Try again); connected → `CrocodialActivityPanel` + `CrocodialLeadsPanel` (`hideWhenOff={false}`); manager with `eligible` or a team → `CrocodialTeamPanel` (below the own panels when both); neither → the not-connected card (same look as the existing `croc-not-connected` box, `data-testid="croc-section-not-connected"`). Performance figures are not added here (spec: later).
- [ ] **Step 4: Add the menu entry** `{ id: CROCODIAL_SECTION_NAV_ID, label: 'Crocodial', icon: PhoneCall }` and render `<CrocodialSection />` for it in: Telecaller, Business Associate, Sales Team Member (`TeamMemberLayout`), Support member, Support Lead, Department Head, Unified, in each dashboard's Sales or Work group spec. In the Team Lead and Sales Head dashboards keep their existing Crocodial entries; add `crocodial-section` only when they would otherwise show none (`!crocodial.self && !crocodial.team`), so a manager always has a Crocodial entry.
- [ ] **Step 5:** Run `npm run typecheck && npm run build && node supabase/tests/ui_crocodial_section.test.mjs && node supabase/tests/ui_crocodial_team.test.mjs && node supabase/tests/ui_sales_role_dashboards.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** "Crocodial: a Crocodial section on every Sales and Support dashboard".

### Task 6: Docs, full checks, pull request

**Files:**
- Modify: `docs/MOBILE_UI_GUIDELINES.md` (new section "Bottom bar and More"), `docs/CROCODIAL_INTEGRATION.md` (new section "Crocodial section on every Sales and Support dashboard")

- [ ] **Step 1:** Write both sections (what the person sees, where the descriptions and preferences live, how to add a description for a new menu item).
- [ ] **Step 2:** `git fetch origin staging && git merge origin/staging`, then run `npm run typecheck`, `npm run build`, `npm run test:unit` (needs no database). `npm run test:db` and `npm run test:api` need PostgreSQL / PostgREST: run them if available; this pull request changes no SQL or API, so report them as not affected if they cannot run here. Expected: everything that runs passes.
- [ ] **Step 3:** Commit, `git push -u origin claude/serene-maxwell-28kon2`, open the pull request **into `staging`** (template headings if present): what changed, "No migration", the checks and their results, and a request that the owner reviews the menu descriptions and the bottom-bar choices on test.amuwacorporation.com.

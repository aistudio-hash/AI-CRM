# Project 1: role navigation and the mobile shell (design)

Status: **draft for the owner's approval** (6 December 2026). Part of the dashboard simplification initiative; the audit behind it is
`docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md` (sections cited as "audit §n"). Approved mockups:
https://claude.ai/artifact/FsMVqPPmprCuqmtxUwXkcV (boards "Sales Executive on a phone", "Business Associate and Telecaller on a phone",
"Menus by role").

## 1. Intent

Employees do not know which page to use: the Sales Executive and Business Associate menu has 27 entries and 39 pages, the same screen
appears under two names, four different things are called "tasks", and there is no phone navigation beyond a hamburger drawer. Many
Sales Executives work in the field on phones. The owner wants every employee to see a short menu organised by what they do, with the
five things they use most as tabs at the bottom of the phone screen, and every page they have today still reachable.

Success: a Sales or Support employee finds their daily work without training; every existing page has exactly one place; the phone
has a five-tab bar; nothing anyone could do before is lost; no new load on the database.

## 2. Goals, non-goals, anti-goals

**Goals**

1. One typed menu module per dashboard, built from one shared catalogue of workspace names and icons.
2. New desktop menus and five phone tabs for: Sales Executive, Business Associate, Telecaller, Sales Team Lead, Sales Department Head and
   Sales CEO, Support Team Member, Support Team Lead, Support Department Head (the "Menus by role" board is the specification).
3. Pages that are the same data under two names become one page, or tabs of one workspace (audit §3.1).
4. Every page and workspace tab has its own web address; old addresses still open the right place.
5. One Crocodial entry in each of those menus (one workspace with tabs, built from the existing Crocodial components).
6. Sales Executives stop receiving Telecaller hand-overs and demos (owner's decision, 6 December 2026); work they already hold is not lost.
7. Home pages for the Sales Executive and the Business Associate as in the mockups.

**Non-goals (later projects)**

* The quick Add Lead form and CEO field-lead assignment: project 2. Until then the Add lead tab opens today's field-visit Add Lead form.
* Crocodial status automation and the "From Crocodial: Demo Ready" source line: project 3.
* Accounts, HR, consultant, Meta Verifier, Super Admin, Unified, AI Studio and General-team menus; Support lead tags from Crocodial: project 4.
* Redesigning the inside of existing pages, beyond putting them under workspace tabs.

**Anti-goals (failure even if it "works")**

* An existing page, action or report becomes unreachable for someone who has it today.
* A menu shows something the database would refuse, or hides work a person really holds.
* Opening the dashboard makes more requests than today, or a menu change triggers a full refetch.
* The bottom bar covers a submit button, the last row of a list, or sits over an open dialog or keyboard.
* A second navigation architecture (router library, new state library) appears.

## 3. Constraints

* `AGENTS.md` in full: pull requests into `staging`; no migration run by the agent; the code must work before the owner runs the
  migration, and the migration with the old code.
* Hand-written router (`src/utils/router.ts`) and `DashboardShell` (`src/components/layout/shell.tsx`) stay; no data-fetching library
  (ADR-0010). Menus are navigation only; permissions stay in the database (ADR-0001).
* The database server is small: no new polling, no per-page extra request.
* Tests that pin today's menus must be updated, never deleted or weakened (audit §3.2 lists them).
* Staging shows a fixed `EnvironmentBanner` at the bottom of the screen.

## 4. Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **A. Shared building blocks + one menu module per dashboard**: shared catalogue of workspace names/icons, shell bottom bar, one pure `…Nav.ts` per dashboard in the shape of `src/components/unified/unifiedNav.ts` | Menus still per dashboard, but one shape, one vocabulary; small pull requests; few merge conflicts | **Chosen by the owner** |
| B. One central registry of every page for every role | Purest single source, but one file every branch edits (the conflict pattern `AGENTS.md` §4 warns about), role rules copied into the browser, all 17 dashboards change at once | Rejected |
| C. Replace the router with a routing library | A rewrite and a second architecture | Rejected |

## 5. Design

### 5.1 Shared pieces (new)

* **`src/components/layout/workspaces.ts`**: the catalogue. For each workspace id (`home`, `pipeline`, `crocodial`, `field-visits`,
  `demos`, `quotations`, `customers`, `support-desk`, `billing`, `tasks`, `team-tasks`, `team`, `reports`, `lead-assignment`,
  `sales-settings`, `calling-lists`, `my-leads`, …): its label, its icon, its address segment. Labels follow the mockups and §5.6.
* **Menu module shape** (pure TypeScript, no React), one per dashboard:
  * `groups`: the desktop menu (`ShellNavGroup[]`), entries referring to catalogue ids;
  * `tabs`: exactly five catalogue ids for the phone bar (a unit test enforces five);
  * `paths`: page id → address segment(s), including workspace tabs (`demos/to-schedule`);
  * `aliases`: every old page id and old address segment → its new page and tab (for links, notifications, remembered pages);
  * `canOpen(who, page)`: which variant of the role has which page (same idea as `unifiedNav.ts`).
* **`WorkspaceTabs`** (shared component): the row of tabs inside a workspace, address-backed (`/…/demos/scheduled`), keyboard usable,
  scrollable on a phone without overflowing the page. Each tab renders an existing page component unchanged.
* **Bottom bar in `DashboardShell`**: new optional prop `mobileTabs`. Below 1024 px it draws a fixed five-column bar (icon + short label,
  ≥ 44 px targets, `env(safe-area-inset-bottom)`), adds matching bottom padding to the content, and hides while the on-screen keyboard is
  open and while a full-screen dialog is open. The keyboard detection in `src/lib/chat/useFillViewport.ts` (sets `html[data-kbd]`) is
  chat-only today: lift the detection into a small shared hook used by the shell. The client portal's `.cd-tabbar` is the visual and
  behavioural reference. The hamburger drawer stays and shows the full menu. `EnvironmentBanner` moves above the bar when the bar is shown.
  The active tab is the one whose workspace contains the current page.
* **Global search** keeps registering every menu entry, and now each workspace tab, through `useSearchPages`.

### 5.2 Addresses

* Every dashboard in scope addresses its pages as `/<base>/:id/<workspace>[/<tab>]`. The router regexes for those dashboards accept two
  segments (the Sales Head already does). Dashboards that only remember their page in `localStorage` today (Team Lead, Department Head)
  move to address-backed pages; `useRememberedPage` still restores the last page when the address has none.
* Old segments and old page ids resolve through `aliases`; an unknown segment opens Home (as `unifiedNav.ts` does).
* Window events (`openChat`, `openReports`, `openSync`, …), `?open=` links and `openNotificationTarget` keep working; where they name an
  old page id they resolve through `aliases`.

### 5.3 The menus

The "Menus by role" mockup board is the specification of every entry, group, workspace tab and phone tab. Summary:

| Role (dashboard) | Phone tabs | Notes |
| --- | --- | --- |
| Sales Executive (`BusinessAssociateDashboard`, no sub-role) | Home · Visits · Add lead · Crocodial · Tasks | Demos only while they still hold a hand-over or demo (§5.5) |
| Business Associate (same dashboard) | Home · Leads · Demos · Crocodial · Tasks | Demos = To schedule · Scheduled · Done · All handovers |
| Telecaller (`TelecallerDashboard`) | Home · Calling · Leads · Demos · Crocodial | Hot/Warm/Cold and Follow-up due are filters in My leads |
| Sales Team Lead (`TeamLeadDashboard`, Sales team) | Home · Leads · Crocodial · Team · Tasks | General-team Team Leads keep today's menu (project 4) |
| Sales Department Head, Sales CEO (`SalesHeadDashboard`) | Home · Leads · Assign · Crocodial · Team | Lead Assign and Sheet Upload become one "Import leads" tab |
| Support Team Member (`SupportMemberDashboard`) | Home · Customers · Tickets · Crocodial · Tasks | |
| Support Team Lead (`SupportLeadDashboard`), Support Department Head (`DepartmentHeadDashboard`, Support side) | Home · Customers · Support · Crocodial · Team | Other `DepartmentHeadDashboard` users (Accounts, no side, Support/general CEO) keep today's menu until project 4 |

Conditions that exist today are kept (CEO-only items, unified supervision, Accounts desk, developer Bugs entry, etc.): the menu module
carries them as `canOpen` variants or as entries the dashboard filters with the data it already has.

**Workspaces that merge today's pages** (each tab renders today's component):

| Workspace | Tabs ← today's pages |
| --- | --- |
| Demos (Business Associate) | To schedule ← Demo Management (filtered to pending / proposed / required); Scheduled ← Demo Schedule; Done ← Demo Management (completed, cancelled, no-show); All handovers ← Assigned Leads + Lead Pipeline (list / board switch) |
| Field visits (Sales Executive, BA, Telecaller) | Overview; Assigned ← Department Head Assigned Leads; My visits ← My Field Visits + Visit History; Leads I added ← Add-lead history with Waiting / Assigned / All. All / My / Department Leads, To Accounts and Returned by Accounts are already the Leads page's own tabs: the field copies are removed from the menu and reachable as Sales pipeline › Leads filters and Payment status |
| Sales pipeline | Leads · Potential customers · Onboarding · Payment status (today's Leads ▸ Leads / Potential / Customer onboarding / Part payments) |
| Quotations (BA) | Mine ← Quotation (`ba_quotations_list`); All I can see ← Quotations (`quotation_list`) |
| Crocodial (staff) | My calls ← `CrocodialActivity`; My leads ← `CrocodialLeads`; Follow-ups where the components show them. Managers: Overview / Team ← `CrocodialTeamPanel`, Leads, Calls, Integration (CEO) ← `CrocodialAdminPage` |
| Lead assignment (Sales Head) | Assign leads ← Lead Assign; Import leads ← Sheet Upload (same component, one entry); Field leads waiting ← Pending Assignment; Calling lists ← Telecaller Sheets |
| Team, Reports and income, Sales settings, Team tasks, Customers, Support desk, Billing and renewals | grouping of today's pages as listed on the mockup board |

The Crocodial panels move from the staff Home pages into the Crocodial workspace. A person with no approved mapping sees the existing
"not connected / pending / switched off" message there, not an empty page.

### 5.4 Home pages (Sales Executive and Business Associate)

As in the mockups: attendance, the primary action, then at most five cards, each opening the filtered workspace. Every card uses data from
a call the dashboard already makes or from one existing endpoint; the page loads the cards progressively and adds no polling. The exact
cards are the builder's call within that rule.

### 5.5 Sales Executives no longer take hand-overs (database, its own pull request, first)

Today `private.ba_eligible` (latest `20270127000100`) counts a Sales Team Member with no sub-role as a Business Associate, so they can be
picked for, offered, linked to and reassigned Telecaller hand-overs and demos (migration `20261127000100`).

* New helper `private.ba_handover_eligible(profile)`: active `TEAM_MEMBER` with `sales_sub_role = 'BUSINESS_ASSOCIATE'`, or no sub-role in a
  unified (International / Reseller) team. Unified departments keep today's behaviour.
* Use it instead of `ba_eligible` in the functions that **choose or offer a person for hand-over**: `private.ba_pick_for`
  (`20270327000100`), `public.ba_assignees`, `public.telecaller_lead_convert` (latest `20261127000100`), `public.ba_contact_reassign`
  (both overloads; latest 3-argument version `20270403000100`), `public.telecaller_ba_link_set` (`20270327000100`).
* **Do not change** `private.ba_eligible` or `private.is_business_associate`: Sales Executives keep the Business Associate functions on
  their own contacts (quotations, scope documents, notes, demos they already hold), so nothing they hold today breaks.
* Existing data is not changed or deleted. An existing Telecaller link to a Sales Executive stops being used (the pick falls back as
  it already does when a link is not eligible). Hand-overs a Sales Executive holds stay theirs until a manager reassigns them.
* New read function for heads, `public.ba_contacts_held_by_sales_executives()`: open hand-overs (stage not `COMPLETED`) whose
  `assigned_to` is a Sales member without sub-role, within the caller's scope (same scope rule as `ba_contact_reassign`'s callers:
  Super Admin, Department Head over the department, Team Lead over their direct people), with lead, holder, demo status and next demo.
  Shown in the Sales Head's Team › Business Associates tab and the Team Lead's Team workspace as "Hand-overs held by Sales Executives",
  each with the existing Reassign action.
* Sales Executive menu: the Demos entry (Business Associate pages, unchanged) is shown while `ba_dashboard_metrics` for that person
  reports open hand-overs or upcoming demos. That figure comes from the `/ba/metrics` call the Home page already makes; the dashboard
  must not add a request per page for it (share the one result).
* Migration: one file, timestamp later than every migration on `staging` and `main` at the time of the pull request, idempotent,
  `security definer`, `set search_path = ''`, grants as `AGENTS.md` §3. Before the owner runs it, the old rule applies and the menu
  still shows Demos to anyone holding hand-overs, so the code works either way.

### 5.6 Labels

User-facing renames only; stored values and ids do not change.

| Today | New |
| --- | --- |
| Lead Assign / Sheet Upload (same page) | Assign leads / Import leads |
| Telecaller Sheets; Telecaller's "Tasks" | Calling lists |
| Mediocre | Warm |
| Potential | Potential customers |
| Part payments; To Accounts; Returned by Accounts | Payment status (with those as filters) |
| Client Hand-overs | Client handover |
| Delivery Queue | Service delivery |
| Notification Center | Notifications |
| Scope of Project | Project scope |
| My Assigned Tasks | My tasks |
| Tasks & Follow-ups | Customer follow-ups |
| Performance Management | Team performance (managers) |
| "Team Leads" (Support Lead: the team's leads) | Team's sales leads |
| My Languages | Demo languages |
| Captured leads (brief) | Leads I added |

### 5.7 Load

* The Business Associate / Sales Executive dashboard imports every page eagerly today: switch it to `lazyPage()` like the other
  dashboards.
* Menu and tab bar read only data the dashboard already loads (pipeline counts, chat and report badges, `/ba/metrics`). Count requests on
  open before and after each pull request (browser test or network log) and put the numbers in the pull request.
* Known and **not** changed here: `teamMemberStore.connect` reads up to 500 customers on every Business Associate / Sales Executive
  visit (audit §2). Recorded as a follow-up.

## 6. Delivery: pull requests into `staging`, in order

| # | Contents | Migration |
| --- | --- | --- |
| 1.0 | §5.5: hand-over eligibility, held-hand-overs list and its screen, tests | yes, one file |
| 1.1 | Catalogue, menu module shape, `WorkspaceTabs`, shell bottom bar, keyboard hook, Business Associate / Sales Executive menus and addresses, lazy pages, Crocodial workspace (staff) | no |
| 1.2 | Telecaller | no |
| 1.3 | Sales Team Lead, Sales Department Head and CEO | no |
| 1.4 | Support Team Member, Support Team Lead, Support Department Head | no |
| 1.5 | Sales Executive and Business Associate Home pages | no |

Each works on its own; each updates `docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md` and the feature docs it changes
(`docs/SALES_ROLES.md`, `docs/BUSINESS_ASSOCIATE.md`, `docs/MOBILE_UI_GUIDELINES.md`, `docs/FIELD_VISIT.md`).

## 7. Testing

* **Unit (per menu module):** exactly five tabs; every tab and entry is a catalogue id; every page id of today's menu resolves (directly or
  through `aliases`) to a page the same role variant can open; old address segments resolve; `canOpen` variants (Sales Executive vs
  Business Associate, CEO vs Department Head) match the board.
* **Updated, not weakened:** `sales_head_nav.test.ts`, `performance_sidebar.test.ts`, `sales_dashboard_routing.test.ts`,
  `unified_dashboard.test.ts` (unchanged menus must still pass), `e2e/business-associate.e2e.mjs`, `e2e/telecaller-ba-sync.e2e.mjs`,
  `e2e/field-visit.e2e.mjs`; the Super Admin's Dashboard Explorer previews.
* **Database (1.0):** a Sales Executive is not picked, offered, linked or accepted as reassign target; a Business Associate still is;
  a unified-team member still is; a Sales Executive still reads and works on a contact they already hold; the held-hand-overs list
  returns only in-scope rows and refuses a Telecaller, a member and a Support head; both before-and-after cases of an existing link.
* **Browser, phone widths 320 / 360 / 390 / 430 / 768 and desktop:** five tabs with labels; active tab; drawer opens the full menu; no
  horizontal overflow (`scripts/mobile-audit/run.mjs`); bar hidden with the keyboard open and under dialogs; last list row and form
  submit buttons not covered; Back / Forward between workspace tabs; a deep link to a workspace tab; an old address; a notification
  opening its page; global search finding a workspace tab; department switching for a head.
* `npm run typecheck`, `build`, `test:unit`, `test:db`, `test:api`, `test:worker` locally (CI is not running, audit §1), results in each
  pull request.

## 8. Rollout and rollback

* 1.0 migration: the owner runs it on the testing database, then production. Before it is run, nothing changes in behaviour.
* 1.1–1.5 are code only; the testing team checks each on test.amuwacorporation.com with the test accounts of each role. Rollback: revert
  the pull request; no data depends on the new menus. Rollback of 1.0's rule: a new migration putting `ba_eligible` back in those
  functions (no data to restore).

## 9. Decided, and left to the builder

**Decided by the owner:** order of projects (1 → 2 → 3 → 4); approach A; Sales Executives never give demos; the mockups as the menu
specification.

**Calls made in this design (owner may correct):** Telecaller's fifth tab is Demos; Sales Team Lead has no lead-assignment tab;
"Leads I added"; Support's Crocodial shows calls only; Telecaller gets no new Chat or Settings entry; general-team Team Leads and other
Department Head variants wait for project 4; held hand-overs are surfaced to managers rather than moved automatically.

**Left to the builder:** file names; icon choice (inline stroke icons in the existing style); exact Home cards within §5.4's rule; how the
shell detects a full-screen dialog; component structure of `WorkspaceTabs`.

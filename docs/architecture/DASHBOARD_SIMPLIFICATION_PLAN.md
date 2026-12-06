# Dashboard simplification, mobile navigation and Crocodial workflow automation

Status: **Phase 0 and Phase 1 done (read-only audit, 6 December 2026). Project 1 under way: pull request 1.0 (hand-overs to Business Associates only) built.** No code, schema or configuration has changed. The design
(Phase 2 onwards) is not approved yet; the decisions it needs are in §9.

Audited at `staging` = `8140592`. Where a database function is defined in several migrations the latest one was read. "Verified" means
read in code or SQL; "doc" means only a document says it; anything else is marked unverified.

---

## 1. Phase 0: safety and current state

| Item | Finding |
| --- | --- |
| Repository | `aistudio-hash/AI-CRM`. Working branch `claude/awesome-goldberg-gtg9n5`, level with `origin/staging` (`8140592`), no local work |
| Rules | `AGENTS.md` (canonical), `CLAUDE.md` (points to it), `docs/engineering/*` (knowledge base), `docs/architecture/decisions/0001–0011` |
| Environments | live: `crm.amuwacorporation.com`, Worker `ai-crm` (branch `main`). Test: `test.amuwacorporation.com`, Worker `ai-crm-staging` (branch `staging`), its own Supabase database, `CRM_ENVIRONMENT=staging` guard on every outbound sender |
| Crocodial on staging | **not connected** (no tokens; `docs/TESTING_ENVIRONMENT.md` §2). Every Crocodial automation must be tested with recorded or synthetic fixtures |
| Migrations | 362 files, run by hand by the owner, possibly days after the code (ADR-0011). Five migrations from batches 1–7 still wait to be run (`IMPLEMENTATION_PROGRESS.md`, Current state). What is deployed on the live or test database was **not checked**: no query was run on either |
| CI | GitHub Actions refuses every job (billing, OPS-04). Checks must be run locally and their output quoted in each pull request |
| Production values not knowable from the repo | `CROCODIAL_SYNC_EVERY_MINUTES` (code default 60; kept from the Cloudflare dashboard by `keep_vars`), which Crocodial connections are live, whether a "Demo Ready" status or tag exists |

## 2. How navigation works today

* **One shared shell, no shared menu definition.** `src/components/layout/shell.tsx` (`DashboardShell`, `SidebarFrame`, `NavButton`,
  `NavParent`, `TopBar`) draws every modern dashboard, but each dashboard hard-codes its own `NAV` array. Only
  `sales-head/salesHeadNav.ts` and `unified/unifiedNav.ts` are separate, typed, testable menu modules; `unifiedNav.ts` (menu by
  `who`, `canOpen`, path map) is the pattern to generalise.
* The shell adds Attendance, Meetings, Notice Board, Wallet (and Bugs for developers, Managing Director Availability where set) on top of
  every menu.
* Two older menus sit outside it: `TeamMemberLayout.tsx` and the legacy `layout/Sidebar.tsx` (HR panel and the Super Admin's department
  panels).
* **Pages are a `useState` id inside each dashboard.** Some dashboards keep it in the URL (Business Associate, Telecaller, Sales Head,
  Support Lead, Support Member, Recruiter, Department HR, Unified); others only in `localStorage` (Team Lead, Team Member, Accounts,
  Super Admin, Department Head, Technical Consultant / Meta Verifier), so their pages cannot be deep-linked or reached with Back.
* Deep links, notifications and pushes travel as window events (`openChat`, `openReports`, …) and `?open=` URLs. Global search (Ctrl+K)
  indexes whatever each shell registers through `useSearchPages`. Department switching remounts the head dashboards by `scopeKey`.
* **Mobile:** below 1024 px the sidebar becomes a drawer opened from a hamburger. **No staff dashboard has a bottom tab bar.** The client
  portal already has a 5-tab bar with safe-area padding that hides while the keyboard is open (`src/client/client.css` `.cd-tabbar`,
  `html[data-kbd]`): the pattern to reuse. On the test site `EnvironmentBanner` is fixed to the bottom and would overlap a tab bar.
* **Load:** the Business Associate / Sales Executive dashboard (the phone-heavy role) imports every page eagerly and, on every visit,
  `teamMemberStore.connect` reads up to 500 customers plus the `member_*` tables and opens a realtime channel, whichever page is open.

## 3. Navigation inventory (Phase 1)

Counts are clickable top-level rows including the shell entries / destinations once nested items are counted.

| Role (stored as) | Dashboard | Rows / destinations | Crocodial in the menu |
| --- | --- | --- | --- |
| Sales Executive (`TEAM_MEMBER`, Sales, no sub-role) | `BusinessAssociateDashboard` | **27 / 39** | none (Home panels only) |
| Business Associate (`sales_sub_role = BUSINESS_ASSOCIATE`) | same, **identical menu** | 27 / 39 | none (Home panels only) |
| Telecaller | `TelecallerDashboard` | 12 / 21 | none (Home panels only) |
| Sales Team Lead | `TeamLeadDashboard` | 19–22 / 22–25 | 3 items, if mapped |
| Sales Department Head | `SalesHeadDashboard` (`salesHeadNav.ts`) | 32–35 / 37–40 | up to 3 items |
| Sales CEO (Operations Head) | same | 34–38 | 4 items incl. Integration |
| Support Team Member | `SupportMemberDashboard` | 23 / 23 | none |
| Support Team Lead | `SupportLeadDashboard` | 22 / 22 | none |
| Support Department Head / Support CEO / head without a side | `DepartmentHeadDashboard` | 29–30 | none |
| Accounts Department Head / staff | `DepartmentHeadDashboard` / `AccountsDashboard` | 26 / 25–27 | none |
| Technical Consultant / Meta Verifier | `ConsultantLayout` | 14 / 12 | none |
| Super Admin (Managing Director) | `SuperAdminDashboard` | 27 | 2 items + Lead tags |
| HR Admin Head / HR Assistant | legacy `Sidebar` (`hrNav`) | about 28–31 | none |
| HR Recruiter | `RecruiterDashboard` | 17 | none |
| Department HR | `DepartmentHrDashboard` | 7 | none |
| Team Member (General team) | `TeamMemberLayout` | 17 / 20 | none |
| Unified (International, Reseller) member / lead / head | `UnifiedDashboard` | 16 / 21 / 24 | none |

The item-by-item list for every dashboard is in Appendix A; the Sales ones are repeated here because they drive the redesign.

**Business Associate and Sales Executive (same menu):** Dashboard · Leads ▸ (Leads, Potential, Customer onboarding, Part payments) ·
My Customers · Tasks & Follow-ups · My Tasks · Field Visit ▸ 10 pages · Calendar · Quotations · Assigned Leads · Demo Management · Lead
Pipeline · Quotation · Demo Schedule · Scope of Project · My Languages · Subscriptions · Invoices · Delivery Queue · Chat · Notification
Center · Daily Reports · Raise an Issue · Settings (+ shell). `docs/SALES_ROLES.md` says Business Associate work is extra for a BA; the
screen shows it to every Sales Executive too.

**Telecaller:** Home · Leads · My Demos · Field Visit ▸ 10 · My Call Performance · Tasks (calling sheets) · Daily Reports · Raise an Issue
(+ shell). No Chat, Notification Center or Settings entry.

**Field Visit ▸ (Telecaller, BA, Sales Executive):** Overview · Department Head Assigned Leads · Add Lead · All Leads · My Leads ·
Department Leads · To Accounts · Returned by Accounts · My Field Visits · Visit History.

### 3.1 Duplicates and confusing labels

| Pair | What it really is |
| --- | --- |
| Lead Assign / Sheet Upload (Sales Head) | **the same component** with two titles: a genuine duplicate |
| Assigned Leads / Demo Management (BA) | the same page, the second filtered to contacts with a demo status |
| Quotation / Quotations (BA) | the same table (`ba_quotations`): own hand-over quotations vs everything visible |
| Field Visit All / My / Department / To Accounts / Returned vs the Leads page tabs | the same customers through two database functions: the same filters shown twice (row-for-row equality unverified) |
| Lead Pipeline / Assigned Leads (BA) | the same hand-over records (`ba_contacts`), Kanban vs list. A **different entity** from Leads (`customers`) |
| Department Head Assigned Leads / Assigned Leads | **different**: field-visit assignments vs Telecaller hand-overs |
| Demo Schedule / Demo Management / My Demos | overlapping views of `ba_demos` (BA calendar, hand-overs with a demo status, Telecaller's bookings) |
| Tasks & Follow-ups / My Tasks / My Assigned Tasks / Tasks (Telecaller) | **four different things**: customer follow-ups, manager-assigned work, the same work under another name, calling sheets |
| Calendar / Meetings | different: personal calendar entries vs Google-linked meetings |
| Notification Center / the bell | the same data in two places |
| Hot / Mediocre / Cold | not menu items: tabs in the Sales Head Lead List and a filter elsewhere ("Mediocre" = WARM) |
| "Team Leads" (Support Lead, Unified) | the team's **leads** (customers), not people |

### 3.2 Problems this confirms

1. The two most phone-dependent roles have the longest menu (39 destinations) and no direct way to Add Lead or Crocodial.
2. Similar labels hide four task concepts and three demo views; one page appears under two names.
3. Crocodial is spread over 2–4 entries for managers, a Home panel for staff, and nothing at all for Support.
4. Half the dashboards cannot be deep-linked or navigated with Back.
5. Several tests pin today's menus (`sales_head_nav.test.ts`, `unified_dashboard.test.ts`, `performance_sidebar.test.ts`,
   `sales_dashboard_routing.test.ts`, `e2e/business-associate.e2e.mjs`, `e2e/telecaller-ba-sync.e2e.mjs`, `e2e/field-visit.e2e.mjs`) and
   the Super Admin's Dashboard Explorer previews every role's dashboard: both must move with any redesign.

## 4. Field lead capture (Quick Add Lead)

* **No minimal mode exists.** A service is required at every layer, including the database: `create_lead` raises
  "Select at least one service" (`20261022000100`). The full Add Lead form also demands a plan, duration and amount for every service
  picked (`LeadForms.tsx:427-445`). The API and SQL accept subscription terms as optional, so only the **service** rule is in the database.
* Mandatory today: name, company, phone, source, ≥ 1 service. Optional already: WhatsApp, category, address, e-mail, notes. **No location
  field** exists on a lead.
* The Telecaller's own lead dialog is a separate form: no photo scan, **no idempotency key** (a network retry can create a second lead),
  source changeable, temperature and call status required.
* **Photo scan** works well and should be kept as it is: on-device Tesseract, never uploaded, fills only empty fields, asks "Use the
  photo's value / Keep mine" on conflict, never reads the person's name.
* **Retries:** the full form sends a `clientRequestId`; `create_lead_once` dedupes on (creator, request id) under an advisory lock.
* **Duplicates:** no duplicate-phone check on single lead creation (only on sheet and bulk upload).
* **Drafts / offline:** none. A reload loses the form.

## 5. Field lead routing and assignment

* A lead saved with source "Field visit" by an active Sales `TEAM_MEMBER` (no sub-role, Telecaller or BA) gets a
  `field_visit_lead_routes` row `PENDING` (trigger in `20261228000100`). Team Leads and `VISIT_SALES` are not counted as field staff.
  While pending, the creator owns the lead, and a guard trigger stops members and Team Leads changing its owner, stage or payment state.
* Queue, eligible Telecallers and assign: `field_visit_lead_queue`, `field_visit_lead_telecallers`, `field_visit_lead_assign` (API
  `/field-visits/lead-queue…`). Assignment locks the rows, keeps `created_by`, writes an assignment event, an activity and an audit
  entry, and notifies the Telecaller and the creator. Reassignment is allowed; repeating the same Telecaller is a no-op.
* **Who may assign:** an active `DEPARTMENT_HEAD` who is **not** an Operations Head, within `head_covers`. The CEO is refused by the gate,
  by `head_covers` itself (it excludes Operations Heads), by the notification list, and the page is hidden for them. The Super Admin is
  refused too. **Letting the CEO assign therefore changes a scope rule, not just a screen** (§9, D1).
* The gate does not check `head_division = 'SALES'`; scope stops a Support head in practice.
* Telecaller eligibility: active, `TELECALLER`, Sales team, same base department, inside the head's scope. No workload rule.
* Unverified: the guard trigger locks customer then route, `field_visit_lead_assign` route then customer (possible deadlock).
* Visit proof is enforced in the database and must survive: one in-progress visit per person (advisory lock + partial unique index),
  completion needs a location and at least one stored photo.

## 6. Crocodial today

* **API (verified in `server/crocodial/client.ts`):** GET only, six resources (`employees`, `branches`, `leads`, `call-logs`, `followups`,
  `remarks`), `updated_since` sent, 500 per page, 1.2 s between requests, 429 → wait 60 s twice. **No write-back. No webhook receiver.**
  The documents disagree on whether Crocodial offers webhooks; nothing verifies it either way. A lead has **one free-text `status`** and
  no separate tags field. Unverified: whether a status change moves the lead's `updated_at` (incremental sync depends on it).
* **Sync:** the Worker's 5-minute cron calls the sync when `CROCODIAL_SYNC_EVERY_MINUTES` says it is due (allowed 5/10/15/20/30/60,
  default 60). Budget 25 s, two accounts at a time, oldest first, 10-minute overlap, 10 pages per resource per scheduled run, unchanged
  rows not rewritten. Five accounts in 25 s every 5 minutes is **unmeasured**; the oldest-first order catches up on the next tick.
* **Data:** `crocodial_ext_leads` keeps only the **current** status (no history). `crocodial_crm_lead_links.external_status` keeps the
  status at the last reconcile and is overwritten. Assignee changes have a history table; status changes do not.
* **Status → tag already works.** `crocodial_status_mappings` maps a status (per connection) to a `lead_tags` row, whose `stage` is the
  "counts as" (NEW / CONTACTED / INTERESTED / READY_TO_BUY); a trigger keeps `customers.lead_status` in step. Unknown or ignored statuses
  change nothing. Mappings are set by the Managing Director or a CEO over all the connection's departments, and audited.
* **Reconcile** (`croc_reconcile_one`, service role, from the sync): only for links whose department has lead import PREVIEW/IMPORT.
  Applies the tag unless the CRM record was edited more recently; never touches a record past `LEAD` (PROTECTED); follows the Crocodial
  assignee unless the CRM owner was overridden; creates a CRM lead for an unmatched record only in IMPORT mode; ambiguous phone/e-mail
  matches are held for review.
* **No hook for a workflow action.** No transition table, no outbox, no trigger on a status change.
* **Things that would look like a "new" Demo Ready but are not:** remapping a status, switching a department's import mode, the first
  IMPORT (whole backlog), a weekly full re-read.
* **Support:** lead import is refused for Support (`croc_lead_import_set` is Sales-only), so Support leads never get tags from
  Crocodial; Support dashboards have no Crocodial screen at all.
* **Visibility** (`croc_can_view`): yourself; Super Admin; a head whose scopes cover the department and division; a Team Lead for their
  direct people. Calls search totals use the same filtered set as the page (verified).

## 7. Business Associate hand-over and demos today

* The lead is always the `customers` row. A hand-over is a separate `ba_contacts` row, **one per lead** (unique `lead_id`), with
  `telecaller_id`, `assigned_to`, `assigned_by` and a 10-value `demo_status` (`DEMO_REQUIRED` … `CLIENT_NO_SHOW`). Calling sheets
  (`telecaller_contacts`) are separate and do not link to leads.
* **Four existing ways to hand over**, all creating that one row: Convert, the automatic hand-over on save, "Demo required", and
  booking a demo. The shared core `private.ba_sync_lead(lead, old_temp, demo_required)` is idempotent (unique row, row lock,
  `notify_once` dedupe keys), keeps the Telecaller's attribution, audits with `auto: true`, and **does not need a signed-in caller**.
  It does nothing unless the lead's owner is a Telecaller.
* **"Demo Ready" does not exist anywhere** in the CRM. The nearest state is `demo_status = 'DEMO_REQUIRED'`, counted in the BA's
  "Pending Demos" card.
* **Two booking engines:**
  * the demo pipeline (`demo_slots`, `demo_book`): skills, language, working hours, leave, meetings, Google busy, daily limit,
    least-loaded choice, advisory locks, idempotency key, client time zone. **Only a Telecaller or the Super Admin may use it.**
  * the BA's own "Schedule Demo" (`ba_demo_save`): any time the BA types; checks only "not in the past" and "no overlap with my demos".
* Once a lead has a hand-over, the pipeline offers **only that BA** for booking (skill not checked).
* A completed demo pays the incentive only when the authorised person attended; it pays the demo's BA and `ba_contacts.telecaller_id`.
  Telecaller demo performance counts `ba_demos.booked_by`, which is empty when a BA schedules it.

## 8. What already exists vs what is missing

| Requirement | Exists | Missing |
| --- | --- | --- |
| Role sidebars | shell, two menu modules | one typed config for every role; capability-aware BA vs Sales Executive menus |
| Mobile 5-tab bar | client portal pattern, drawer | staff bottom bar, consistent URL pages |
| Quick Add Lead | photo scan, idempotent full form, field route | a capture mode without service/subscription; Telecaller form idempotency; drafts |
| Field lead assignment | queue, assign, audit, notifications | CEO / Operations Head assignment (scope rule); one screen both levels share |
| Crocodial workspace | panels, filters, admin and mapping UI | one entry per dashboard; Support data |
| Status → CRM tag | mappings, reconcile, protection | Support import; "applies even when import is off" decision |
| Status → workflow action | `ba_sync_lead` as an action | transition record, action rules, activation time, preview, monitor |
| Demo Ready → BA | hand-over row and `DEMO_REQUIRED` | trigger for non-Telecaller owners; BA booking through the safe engine |

## 9. Decisions needed before Phase 2

| # | Decision | Why it matters |
| --- | --- | --- |
| D1 | May the CEO (Operations Head) assign field leads, and within which departments? | requires changing `head_covers` or a separate scope check, a security rule |
| D2 | Minimum to save a field lead: may a lead be saved **without a service**? | the database requires one today; relaxing it only for field capture is a migration |
| D3 | Who is the Business Associate for a Demo Ready lead: chosen at hand-over (today's model), or matched at booking? | decides whether early assignment pins the BA and skips skill/language matching |
| D4 | May a Business Associate book through the safe demo engine? | today only Telecallers and the Super Admin may |
| D5 | Demo Ready on a lead whose CRM owner is not a Telecaller: hand over or not? | the existing core skips such leads |
| D6 | Activation: automation counts only status changes seen after a set time, per connection and department; no backlog unless approved | stops thousands of historical hand-overs |
| D7 | Should Support use Crocodial tags at all (lead import is Sales-only today)? | a business rule, not a technical one |
| D8 | Sync interval target (5 minutes?) | needs measuring on the test site with fixtures first; live value unknown |
| D9 | If Crocodial moves a lead out of Demo Ready after hand-over: leave the hand-over, withdraw only an unscheduled request, or flag for a manager? | conflict rule |

## 10. Proposed split into projects

The brief is several projects that can ship separately. Each gets its own design and pull requests into `staging`.

| # | Project | Database changes | Depends on |
| --- | --- | --- | --- |
| P1 | **Navigation and mobile shell**: one typed menu config, role menus, 5-tab bottom bar, URL pages everywhere, one Crocodial entry where data exists, label clean-up | none | — |
| P2 | **Field lead capture and assignment**: Quick Add Lead, Telecaller form idempotency, CEO assignment, shared queue | yes (D1, D2) | — |
| P3 | **Crocodial transitions and Demo Ready hand-over**: transition record, action rules, activation/preview, BA hand-over, BA booking through the engine, monitor | yes (D3–D6, D9) | P1 for the Pending Demo Scheduling screen |
| P4 | **Support Crocodial and remaining roles**: Support workspace, Accounts/HR/consultant menus and homepages | maybe (D7) | P1 |

## 11. Audit notes

The four Phase 1 audits (navigation per role, field lead capture and assignment, Crocodial sync and mapping, BA hand-over and demos) were
run on 6 December 2026 against `8140592`. Their file and line references are summarised in §2–§7 and Appendix A; re-check line numbers against the
latest `staging` before changing code.

## Appendix A: menus as they are (6 December 2026)

"+shell" = Attendance, Meetings, Notice Board, Wallet (and Bugs for developers) added by `DashboardShell`.

| Dashboard (file) | Menu |
| --- | --- |
| Business Associate = Sales Executive (`business-associate/BusinessAssociateDashboard.tsx` NAV 53–94) | **Overview:** Dashboard. **Sales & Leads:** Leads ▸ [Leads (tabs All/My/Department/To Accounts/Returned), Potential, Customer onboarding, Part payments]; My Customers; Tasks & Follow-ups (`member_follow_ups`); My Tasks (work tasks); Field Visit ▸ 10; Calendar; Quotations (`quotation_list`). **Business Associate:** Assigned Leads (`ba_assigned_leads`); Demo Management (same page, demos); Lead Pipeline (`ba_contacts_list`, Kanban); Quotation (`ba_quotations_list`); Demo Schedule (`ba_demos_list`); Scope of Project; My Languages. **Subscriptions & Services:** Subscriptions, Invoices, Delivery Queue. **Communication:** Chat, Notification Center, Daily Reports, Raise an Issue. **Account:** Settings. +shell |
| Telecaller (`telecaller/TelecallerDashboard.tsx` 32–45) | Home. **Sales:** Leads, My Demos, Field Visit ▸ 10, My Call Performance. **Work:** Tasks (calling sheets), Daily Reports. **Team:** Raise an Issue. +shell |
| Sales Department Head / Sales CEO (`sales-head/salesHeadNav.ts` 24–120) | Operations Dashboard (CEO), International & Reseller (CEO supervising a unified department), Overview. **Leads:** Leads ▸ [Lead List (tabs All/Hot/Mediocre/Cold/Unassigned/Assigned/Follow-up Required/Converted), Lead Assign], Sheet Upload, Telecaller Sheets, Lead tags (CEO), Field Visits ▸ [Pending Assignment (not CEO), Active Field Visits], Lead Welcome WhatsApp (not CEO). **My Sales:** My Leads ▸ 4 steps. **Work:** Assign Task, Daily Tasks, Work Updates, Performance Management, Top Performers. **Income & Reports:** Department Income, Incentive setup, Quotations, Sales Reports, Demo setup, Demo performance, Daily Reports. **Crocodial:** My Activity, My Leads, Department Activity / Crocodial Overview, Integration (CEO). **Customers:** Service Prices, Client Notices. **Team:** Team Members & Access, Internship Reviews, Telecaller ▸ [List, Performance], Business Associate ▸ [List]. **Communication:** Raise an Issue, Chat, Notification Center. +shell |
| Team Lead (`team-lead/TeamLeadDashboard.tsx` 76–125) | Overview. **Sales:** My Leads ▸ 4, Quotations, Demo performance. **Income:** Incentive setup. **Crocodial** (if mapped): My Activity, My Leads, Team Activity. **Team:** Team Customers, Assign Task, Performance Management, Telecaller Performance, Daily Reports, Field Visits. **People:** Team Members & Access, Raise an Issue, Chat, Notification Center. +shell |
| Support Team Lead (`support-lead/SupportLeadDashboard.tsx` 51–71) | Dashboard. **Work:** Assign Task, Performance Management, Daily Reports, Tickets, Delivery Queue, Invoices, Recharges. **Customers:** Customers, Client Hand-overs, Import Customers, Team Leads (the team's leads), Client documents, Client calendar. **Team:** Team Members & Access, Raise an Issue, Chat, Notification Center. +shell |
| Support Team Member (`support-member/SupportMemberDashboard.tsx` 38–60) | Dashboard - Existing Customers. **Work:** My Assigned Tasks, Daily Reports, Tickets, Delivery Queue, Invoices, Recharges. **Customers:** My Clients, Add Customer, Import Customers, Client documents, Client calendar. **My Leads:** My Leads, Potential, Customer Onboarding, Part Payments. **Team:** Raise an Issue, Chat, Notification Center. +shell |
| Department Head: Support, no side, Accounts; Support/general CEO (`tasks/DepartmentHeadDashboard.tsx` 79–150) | Overview (+ Operations Dashboard, Demo performance for a CEO). **Work:** Payment confirmations (Accounts), Assign Task, Work Updates, Task Reports, Daily Reports, Performance Management, Top Performers, Daily Tasks, Team Activity, Monthly Plans (Accounts) or Department Income, Incentive setup (Support side or CEO), Telecaller Sheets and Service Prices (not Support side). **Customers:** Client Hand-overs, Leads (not Accounts), Customers, Invoices, Quotations, Recharges (Support side), Import Customers, Support Desk, Client Notices. **Team:** Team Attendance, Internship Reviews, Team Members & Access, Raise an Issue, Chat, Notification Center. +shell |
| Accounts staff (`accounts/AccountsDashboard.tsx` 92–130) | Account Overview. **Payments:** Confirmation, Client Logins, Business Verification, Part Payment, Invoices, Recharge verification, Monthly Plans. **Finance:** Income, Department Income, Income by Division, Customer-wise Revenue, Finance e-mails, Expenses, GST and Customers (accountant's desk), Payout requests, Wallet credits & report, Business Reports. **Team:** Daily Reports, Raise an Issue, Chat, Notification Center. +shell |
| Technical Consultant / Meta Verifier (`support/consultant/ConsultantLayout.tsx` 35–64) | **Customers:** Customers, Add-ons Services (not verifier), Follow-ups (not verifier), Onboarding Customers / Verification Customers. **Client portal:** Client documents, Client calendar. **Team:** Daily Reports, Raise an Issue, Chat, Notification Center. +shell |
| Super Admin (`superadmin/SuperAdminDashboard.tsx` 62–108) | Overview. **Company:** Departments, Team Members, Department Income, Incentive Section, Demo setup, Demo performance, Quotations, Wallet (admin), Performance Management, Top Performers, Reports & Performance, Business Reports. **AI Studio.** **Management:** Dashboard Explorer. **Governance:** Security & Audit Logs. **Automations:** Lead Welcome WhatsApp, Lead tags, Crocodial Integration, Crocodial Activity. **Communication:** Chat, Notification Center, Notification Health, Email Management. +shell (no Wallet) |
| HR Admin Head / HR Assistant (legacy `layout/Sidebar.tsx` `hrNav` 352–392) | Attendance, Meetings, Notice Board, MD Availability, Wallet. **Work:** Dashboard, Employee Requests, HR & Operations, Recruitment Management, Training, Employee Confirmations, Internship Reviews, Paid Leave, Employee Issues, Raise an Issue, Meeting Requests, Field Visit Tracking, + conditional Add Member, Recruitment Portal, Team Members, Attendance Statement & Export, Telecaller Performance, Recharge Reminder Calls, Performance Reviews. **Reports:** Daily Reports – AI Studio, Department Weekly Reports (by access). **Employee Letters:** NDA, Offer, Experience. **Team:** Access Control, Client Notices. **Communication:** Chat, Notification Center |
| HR Recruiter (`hr-recruiter/RecruiterDashboard.tsx` 33–53) | **Work:** Dashboard, Call Management, Interview Management. **Recruitment:** Vacancies, Candidate Applications, Candidate Pipeline, Assessment & Test Results, Selection & Rejection. **Management:** Recruitment Reports, Settings. **Communication:** Chat, Notifications. +shell |
| Department HR (`hr/DepartmentHrDashboard.tsx` 21–47) | Employees, Employee Confirmations, Notifications. +shell |
| Team Member, General team (`team-member/TeamMemberLayout.tsx` 75–95) | Attendance, Meetings, Notice Board, Wallet, Home, My Leads ▸ 4, My Customers, Calendar, Invoices, My Assigned Tasks, Tasks & Follow-ups, Daily Reports, Delivery Queue, Settings, Raise an Issue, Chat, Notification Center |
| Unified: International, Reseller (`unified/unifiedNav.ts` 84–130) | All: Overview, Add Lead, My Leads ▸ 4, Customers, Support Tickets, Daily Reports, Raise an Issue, Chat, Notification Center, Profile. Head adds: Performance Management, Department Leads, Lead Assignment, Sales Performance, Sales Reports, Customer Issues, Team Activity, Task Management ▸ 4, Team Members, Team Attendance. Lead adds: Performance Management, Team Leads, Lead Follow-ups, Sales Performance, Team Activity, Assign Task, Team Members. Member adds: Lead Follow-ups, My Assigned Tasks |

## 12. Decisions taken by the owner (6 December 2026)

| # | Decision |
| --- | --- |
| Order | Projects 1 → 2 → 3 → 4; one branch and one pull request into `staging` per phase |
| Sales Executives | Only Business Associates give demos; Sales Executives receive no new hand-overs (pull request 1.0) |
| D1 | The CEO (Operations Head) may assign field leads in the Sales departments they run |
| D2 | A field lead needs name, business and mobile; the location is captured automatically; a photo of the visiting card or shop banner is required. Service is optional for field leads only |
| D6 | The Demo Ready automation is built switched off, with a preview; only changes seen after it is switched on per Crocodial account are acted on |
| D7 | Support keeps Crocodial **calls only**: no Crocodial lead import or status → tag for Support (`croc_lead_import_set` stays Sales-only) |
| Menus | The remaining role menus (`docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md`) are approved and built |

Decisions D3, D4, D5, D7, D8 and D9 were not put to the owner; each project's pull request states the safest choice it made.

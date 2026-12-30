# Changelog

All notable changes to the Amuwa CRM (crm.amuwacorporation.com and the Client Portal at `/client/`). The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/):

* **MAJOR**: a change that breaks existing users or integrations (a removed screen, a changed API contract, a migration that cannot run on
  the live data without manual steps).
* **MINOR**: new features that are backwards compatible (new screens, new optional API fields, additive migrations).
* **PATCH**: fixes only.

`package.json` says `1.0.0` and there are no git tags yet. Everything up to the start of the upgrade below counts as **1.0.0**.
A version is tagged (`v1.1.0`) only when the owner approves the release (see `RELEASE_PLAN.md`).

## [Unreleased] - proposed 1.1.0

Management, attendance, notifications and mobile-first UI upgrade (Tasks 01-08). Every change is additive. No API contract or role key
changed, and nothing existing was removed. It is therefore a **minor** release.

### Added
* **Contact history and follow-ups in the Sales performance score** from 1 January 2027 (docs/SALES_PERFORMANCE.md). A lead reached in the contact history (Connected, Replied, Met) is a lead contacted, once; the
  follow-ups are those of the lead's follow-ups list: done with a result, missed without one. Earlier periods keep their figures.
  Migration: `20270715000100_score_contact_history_follow_ups.sql` (after `20270713000100`).
* **Work done** (docs/SALES_PIPELINE_REPORTS.md §2.1), a new report on the Reports tab: per Sales employee and period, leads uploaded, assigned and contacted, calls, pitches, demos, quotations, won, lost, conversion
  and the revenue Accounts verified. Team Leads and Department Heads now have the Reports tab next to their leads. *Sheets imports* also lists uploads from employees' own Google Sheets; *Follow-up completion* reads
  the follow-ups of the leads.
* **Reminders of follow-ups** (docs/LEAD_FOLLOW_UPS.md). The owner of a lead is told when a planned follow-up is due (opened from the bell, it shows the lead) and once a morning how many are overdue.
  Migration for both: `20270713000100_activity_report_follow_up_reminders.sql` (after `20270711000100`).
* **Follow-ups with a purpose, notes and a result** (docs/LEAD_FOLLOW_UPS.md). The Follow-ups tab of a lead plans, changes and closes follow-ups; a result goes into the contact history and can plan the next one. *Leads ›
  Follow-ups* lists overdue, today's, upcoming and closed follow-ups over all the leads a person works on. The lead's follow-up date stays the earliest planned one, whoever writes it.
* **Packages and prices** (docs/QUOTATION_CART_AND_PROPOSALS.md). The Managing Director adds and changes packages on one screen, with a history of every price change. Linked to a CRM service, a package can also be
  chosen on Product Pitch.
* **Alternate phone, website and state** on a lead; the Google Sheet upload fills them (docs/PERSONAL_LEAD_SHEET.md).
  Migration for all three: `20270711000100_packages_follow_ups_lead_fields.sql` (after `20270709000300`).
* **Sales stages move by themselves** (docs/SALES_STAGE_HISTORY.md). Booking a demo, completing it, sending a quotation and a client's price request move the lead to Demo scheduled, Demo completed, Quotation sent and
  Negotiation. Forward only; Won still follows Accounts and Lost still needs a person and a reason. The history says what moved the lead. A completed demo no longer reads as Negotiation.
  Migration `20270710000100_sales_stage_automatic.sql` (after `20270709000300`).
* **One lead page for everyone** (docs/LEAD_WORKSPACE.md). The salesperson's own lead page and the lead pop-up of heads and managers are now the same workspace: eight facts at the top, buttons for every next step
  (call, WhatsApp, add interaction, pitch product, add package and price, schedule demo, add follow-up, create quotation, update stage) and nine tabs (Overview, Customer Information, Contact History, Product Pitch,
  Packages & Pricing, Demos, Follow-ups, Quotations, Activity Timeline). The timeline says who did what. No rule, table or function changed, and there is no migration of its own.
* **Upload Leads from Google Sheets, for each employee** (docs/PERSONAL_LEAD_SHEET.md). Upload Leads now opens *Upload Leads from Google Sheets*: each Sales employee connects their own sheet with a personal key
  and uploads from the sheet's *Amuwa CRM* menu (validate, preview, upload, history, failed rows). Leads are saved with that person's permissions, and a repeated upload adds nothing twice. The Excel / CSV upload stays
  behind *Upload a file instead*; the department keys keep working. Migration `20270709000200_personal_sheet_own_names.sql` (after `20270527000100`; it replaces `20270709000100`, which does not need to be run).
* **Campaigns on the customer's page** (docs/CLIENT_DASHBOARD.md). Support opens a customer and adds, edits or removes their campaigns right there, and edits the WhatsApp API totals with one button. Fixes a Support
  Team Member being refused for customers they added or imported themselves. Migration `20270703000100_client_campaigns_own_customers.sql` (after `20270702000100`).
  The Support Team Member's *My clients* tab is now called *Clients in onboarding*, which is what it lists; when it is empty it points to Home, where their existing customers are.
* **Support adds a client's campaigns by hand** (docs/CLIENT_DASHBOARD.md). Customers, *Calendar & campaigns*, choose the client, *Campaigns*: add a campaign after it was run, with its results, correct it or
  remove it. The client sees it on their Campaigns page. Until now campaigns could only come from the Excel import. Migration `20270702000100_support_client_campaigns.sql`.
* **Sales performance evaluation, stage 7: motivation notices about the score** (docs/SALES_PERFORMANCE.md). Sales people are told when they reach 80% and 100% of a monthly target, when a week or month was their
  best, and when a week was better than the one before. Never about a lower score, no points, and within the motivation settings. Migration `20270701000100_sales_performance_notices.sql` (after `20270629000100`).
* **Sales performance also scores Team Leads who sell** (docs/SALES_PERFORMANCE.md, "Team Leads with a job role"). A Sales Team Lead with the job role Sales Executive, Business Associate or Telecaller is on the
  page and in the reports, scored on their own work. The scores of the others do not change. Migration `20270706000100_sales_performance_team_leads.sql` (after `20270704000100`).
* **The sales performance report is sent to HR by itself** (docs/SALES_PERFORMANCE.md, "The report for HR"). On the first working day after each week and month, HR gets a notice (and a push) with the average score, the
  ratings, the highest scores and who needs attention; it opens the whole report. A department's own HR gets their department only. Migration `20270704000100_sales_performance_hr_report.sql` (after `20270629000100`).
* **Sales performance evaluation, stage 6: the managers' screen** (docs/SALES_PERFORMANCE.md). Team Leads, Department Heads, CEOs, HR and the Managing Director see the scores of their own Sales people for a day,
  week, month or chosen dates: who is below target, departments, teams and roles compared, the targets in force, and each person's report. The Managing Director can correct a stored report with a reason. The
  settings tab under Automations is now called *Sales performance settings*. Migration `20270630000100_sales_performance_managers.sql` (after `20270629000100`).
* **Sales performance evaluation, stage 5: My performance** (docs/SALES_PERFORMANCE.md). Telecallers, Business Associates, Sales Executives and Business Partners see their own score for the day, week, month
  or chosen dates: rating, activity and result, target against achievement, follow-ups, funnel, revenue, the period before and a chart of past periods. For Telecallers it is the first tab of My performance; their
  calls are the second. Routes `GET /sales-performance/me` and `/me/history`. No migration; the page needs `20270619000100`, its chart `20270629000100`.
* **Sales performance evaluation, stage 4: stored reports, history and corrections** (docs/SALES_PERFORMANCE.md). Migration `20270629000100_sales_performance_reports.sql` (needs `20270619000100` first): the
  5-minute run stores everybody's report for each day, week and month that is over; a stored report is never edited, only corrected by the Managing Director as a new version with a reason. A sale that Accounts
  moves between Sales and Support now moves its credit too. No screen yet, and nobody is messaged.
* **Sales performance evaluation, stage 3: the settings screen** (docs/SALES_PERFORMANCE.md). No migration. The Managing Director sets the targets per Sales role and department (day, week, month), the six weights,
  the rating limits and the least points for a rating, sees how many of the 100 points can count, and the history (Super Admin, Management, Automations, Sales performance). Needs migration `20270618000100`.
* **Sales performance evaluation, stage 2: the calculation** (docs/SALES_PERFORMANCE.md). Migration `20270619000100_sales_performance_score.sql` (database only, read functions): the figures, targets, score out of
  100 and rating of a Sales employee for a day, a week, a month or a range, and the list for managers with totals that count a sale once. No screen yet. Needs migration `20270618000100` first.
* **Sales performance evaluation, stage 1: foundation** (docs/SALES_PERFORMANCE.md, plan in docs/SALES_PERFORMANCE_PLAN.md). Migration `20270618000100_sales_performance_foundation.sql` (database only):
  weekly and department targets, weights and rating limits with history, a ledger of verified and reversed sale payments with the closer and the Telecaller, and the history of lead owners. Nothing
  a user can see changes. Needs migration `20270617000100` first.
* **Job role in "Change role / team"** (docs/SALES_TEAM_JOB_ROLES.md). The Managing Director, and a CEO for their departments, chooses what a person works as next to the position: Business Associate, Telecaller or Sales Executive for Sales Team Members, Team Leads and Department Heads, the heads of International and Reseller included (Team Members also Influencer, Visit Sales, Business Partner), Technical Consultant or Meta Verifier for Support Team Members (moved from the *New role* list). A promotion keeps the job role, the staff list shows it, and HR's Employee Performance report of a department also lists the Department Heads who have one. For Team Leads and Department Heads it changes no permission or dashboard. New: `POST /users/:id/job-role`. Migration `20270615000100_job_role_choice.sql`.
* **Sales Motivation, stage 7: demo targets for Business Associates, a morning message and a new-target message** (docs/SALES_MOTIVATION.md). Migration `20270617000100_sales_demo_targets.sql`: a daily demo
  target for a department, a team or one Business Associate (set by whoever sets the call targets, "Demo targets" tab of Telecaller Performance), progress notices that follow it, "Good morning! Today's target
  is ..." for Telecallers and Business Associates (new setting: morning time, default 10:00) and a message when a call or demo target is set or changed. Needs migration `20270614000100` first.
* **Sales Motivation, stage 6: a tapped push opens the Notification Center** (docs/SALES_MOTIVATION.md). No migration. The service worker routes a push tagged `sm-...` to `/?open=notifications`
  (or posts `open-notification-center` to an open CRM window) and the Telecaller and Business Associate / Sales Executive dashboards show their Notification Center page. Unit and browser tests.
* **Sales Motivation, stage 5: push, the daily reminder and the weekly and monthly summaries** (docs/SALES_MOTIVATION.md). Migration `20270614000100_sales_motivation_summaries.sql`: push for
  every motivation notice (new delivery kind `SALES_MOTIVATION`, never in the quiet hours), a daily reminder, a Monday summary and a summary on the 1st, run by the existing 5-minute Worker run,
  two new settings (reminder time, summaries switch) and the push outcome in the delivery status. E-mail stays off. Needs migration `20270613000100` first. Test 146, a browser test and API checks.
* **Sales Motivation, stage 4: Managing Director settings and the leaderboard** (docs/SALES_MOTIVATION.md). Migration `20270613000100_sales_motivation_admin.sql` (read-only functions:
  leaderboard, overview, one person's points, notice delivery), `/api/v1/sales-motivation/{settings,targets,rules,leaderboard,overview,employees/:id/points,deliveries}`, a "Sales motivation"
  settings screen for the Managing Director (on/off, quiet hours and limits, targets, points rules) and a "Motivation leaderboard" for the Managing Director (everybody in Sales), a Sales
  Department Head (their department) and a Sales Team Lead (their team). The scope is decided in the database; no private employee data is returned. Needs migration `20270609000200` first.
* **Sales Motivation, stage 3: the employee Notification Center** (docs/SALES_MOTIVATION.md). Migration `20270609000200_sales_motivation_center.sql` (read functions for the
  signed-in person only), `/api/v1/sales-motivation/me/...` and a "Sales motivation" section on the Notification Center page of a Telecaller, Business Associate or Sales Executive:
  points (today, week, month, total), progress against targets, notices with the Achievements / Targets / Reminders filters, mark read, points history. Hidden for everybody else
  and while the system is off. Test 144, a browser test and API checks.
* **Sales Motivation, stage 2: facts and rules** (docs/SALES_MOTIVATION.md). Migration `20270609000100_sales_motivation_engine.sql`: points and notices for valid demos, qualified
  leads, conversions, Telecaller call milestones, all-follow-ups-done and monthly revenue, from the tables that own each fact; triggers at the moment a demo, hand-over or
  conversion happens, reversal when a demo stops being valid, and `sales_motivation_run` called from the existing 5-minute run. Off until the Super Admin switches it on; nothing
  is changed in the demo, incentive, payment or onboarding flows. Test 143 and an API check.
* **Sales Motivation, stage 1: foundation** (docs/SALES_MOTIVATION.md, docs/SALES_MOTIVATION_ARCHITECTURE.md). Migration `20270608000100_sales_motivation_foundation.sql` (database only, switched off by default): settings, targets, points rules, an append-only points ledger and an events table, the eligibility rule (active Sales Team Members: Telecaller, Business Associate, Business Partner, Sales Executive), the server-side award / reversal / notice writers with duplicate prevention, daily cap, cooldown and India-time quiet hours, and Managing Director only functions to change them (audited). No screen, trigger or cron yet; points are separate from incentives and salary.
* **Sales pipeline, Phase 4b: reports** (docs/SALES_PIPELINE_REPORTS.md). Migration `20270606000100_sales_pipeline_reports.sql` (one read function, `sales_pipeline_report`): `GET /pipeline/reports/:report` for employee-, department- and CEO-wise conversion, service-wise interest, package-wise sales, follow-up completion, lost reasons, lead source performance and the Google Sheets import history, with the board's filters. A "Reports" tab beside the Pipeline board for the Sales Team Member and the Managing Director's Wabastore Sales page. Each report shows only the leads the person may open; the CEO-wise report is for the Managing Director, the import history for the Managing Director and Department Heads. Nothing is written and no existing function changed.
* **Sales pipeline, Phase 4a: pipeline overview and stage board** (docs/SALES_PIPELINE_BOARD.md). Migration `20270604000100_sales_pipeline_board.sql` (read functions only): `GET /pipeline/board/overview` and `/pipeline/board/leads`, with summary cards (total, new, assigned, interested, follow-ups due, quotations, won, lost), the filters of the spec and Kanban, table, employee-wise and department-wise views. A "Pipeline board" tab next to the Leads list for the Sales Team Member and the Managing Director's Wabastore Sales page. Each person sees only their own scope (the database decides); nothing is written and no existing function changed.
* **Sales pipeline, Phase 3: the sales stage and its history** (docs/SALES_STAGE_HISTORY.md). Migration `20270529000100_sales_stage_history.sql`: the 11 stages (New lead … Won, Lost) computed from the existing lifecycle and lead status, an append-only history of every change (who, when, from, to, note, automatic or by Sales), lost reasons, and `GET`/`POST /pipeline/customers/:id/stage`. Won is never set by hand; Lost needs a reason and can be reopened with a note. A "Sales stage" card on the lead page. No existing column, role, status or payment function changed; the card shows a note until the migration is run.
* **Sales pipeline, Phase 2: customer interest and sales pitch on the lead** (docs/SALES_SERVICE_INTEREST_PITCH.md). Migration `20270528000100_sales_service_interest_pitch.sql`: service packages (the Managing Director manages them), a per-service "what the customer wants" record (package, the price told to the customer, billing, quantity, remarks; the status Interested / Quoted is set by Sales, Purchased follows Accounts and Activated follows Support), and an append-only pitch history (date, service, what the customer said, Cold/Warm/Hot, next action, follow-up, quotation and demo status). Two new sections on the lead page. No invoice, quotation, deal amount or payment reads the new data. The sections show "database update needed" until the migration is run.
* **Sales leads from a Google Sheet** (docs/SALES_LEADS_SHEETS_UPLOAD.md, plan in docs/SALES_PIPELINE_PLAN.md). Migration `20270527000100_sales_leads_bulk_upload.sql`: `POST /api/v1/sales-automation/leads/bulk` (and `/validate`, the import history, the failed rows as a CSV) creates leads from a sheet with the existing Upload Leads checks, duplicate rule and ownership triggers, idempotent by `batch_id`, partial success, row-wise errors. **Off for every key until the Managing Director switches "Allow lead upload" on for it** (a new switch on the Sales API screen), so every existing read-only key stays read only. Apps Script and sheet template in `docs/sales-sheets/`. No existing endpoint or screen changes; two backward-compatible changes inside `lead_upload_evaluate` (a service is optional only for the sheet upload; WhatsApp and address are carried).
* **Careers welcome WhatsApp** (docs/CAREERS_WELCOME_WHATSAPP.md). Migration `20270525000100_career_welcome_whatsapp.sql`: every new candidate gets one welcome message on WhatsApp through its own webhook (`CAREERS_WHATSAPP_WEBHOOK_URL`, stage code `CANDIDATE_WELCOME`, dry run by default). No API field is added: the careers sign-up call is unchanged.
* **Sales API screen for the Managing Director** (docs/SALES_AUTOMATION_API.md §3). Management > Automations > Sales API: create an integration for another team (name, the Sales departments to share, requests a minute, e-mail sharing, expiry), copy its key once, edit, disable / enable, make a new key and read the recent requests. Uses the existing `/sales-automation/integrations` API; no migration.
* **Sales Automation API** (docs/SALES_AUTOMATION_API.md). Migration `20270518000100_sales_automation_api.sql` and `/api/v1/sales-automation/*`: a read-only, server-to-server feed of Sales leads for the external Sales Automation system (`GET /leads`, `/leads/:id`, `/leads/sync`, `/leads/:id/activities`, `/departments`, `/employees`). Each integration has its own key (only the SHA-256 hash is stored, shown once), its own list of Sales departments (the Managing Director ticks them; no "all"), its own rate limit and an audit of every request. Leads carry the employee, team, Team Lead, Department Head, CEO and the original acquisition (revenue attribution is untouched); follow-ups and activity come from the CRM's real records, `null`/empty otherwise. Incremental sync uses a server-side keyset cursor `(updated_at, id)` with a 10-second settling window, and announces deletions as tombstones from the audit log. New index `customers_updated_at_id_idx`. The Managing Director manages integrations through `/sales-automation/integrations`. Additive; the code answers 503 until the migration is run. Webhooks were evaluated and not built (polling is the delivery path).
* **Recharges: "Recharge Handled By / Relationship Manager" is required, from the customer's department, with designation and search** (docs/SUPPORT_RECHARGES.md). Migration `20270525000100_recharge_handled_by.sql` keeps the customer's own RM on every recharge (frozen, `assigned_rm_id`), checks the handler against the customer's department in the database, adds the "customer's own RM" report filter and the "for colleagues' customers" column, and shows both RMs and the customer's department to Accounts and Support.
* **Recharges: the recorder can choose the Relationship Manager who is credited** (docs/SUPPORT_RECHARGES.md). Migration `20270524000100_recharge_choose_rm.sql` adds `recharge_rm_choices()` and lets `recharge_create` take an optional `rmId`: another active Support member (Team Member, Team Lead or Department Head) of the recorder's own department, checked in the database (`private.recharge_rm_ok`). The customer's own RM stays the default and is not changed; the choice is kept in the audit log and the timeline, and a customer with no RM can be recorded by choosing one. The form shows the selector only when the database offers it, so the screen works before the migration is run.
* **Recharges: the RM report with every bucket apart, and filters** (docs/SUPPORT_RECHARGES.md). Migration `20270522000100_recharge_rm_report.sql` adds `recharge_rm_report` (Pending, Verified, Completed, Rejected and Not received kept apart; the confirmed total is verified + completed with the GST counted once; filters for date, type, status, RM, customer and the customer's department), `recharge_report_filters`, the customer's department and the RM's name stored on each recharge, and indexes. RM performance screen shows them and falls back to the older report until the migration is run. Additive; nothing is credited to a wallet.
* **Employee transfer between departments, part 3b: the Reassign work dialog** (docs/EMPLOYEE_TRANSFER.md). Super Admin → Company → Employee transfer gets a **Reassign work** button on each employee and inside the blockers of a transfer summary. The dialog shows the customers and open tickets the person holds, lets the Super Admin choose one colleague per kind (nobody is chosen for them; a kind with nobody goes to the Reassignment Required queue), shows a summary, asks for a reason and a confirmation, and then says what moved, what waits in the queue and whether a transfer is still blocked. No new migration.
* **Employee transfer between departments, part 3: Reassign work, database and API** (docs/EMPLOYEE_TRANSFER.md). Migration `20270504000200_employee_reassign_work.sql` adds the explicit step that clears what blocks a transfer: the Super Admin sees what a person holds (customers they own, look after or verify, and open tickets) and the colleagues who could take it, chooses one colleague per kind of work, gives a reason and confirms. Everything moves in one transaction; an item with no colleague chosen or one that colleague cannot take goes to the Reassignment Required queue and stays with the person until a manager resolves it. An owner changes only within the customer's own team, so no customer changes team, department or revenue attribution. Audited, with notices to the new holders. The queue also resolves the two new kinds (owner, ticket). API: `GET /employee-transfers/work/:id`, `POST /employee-transfers/work/:id/reassign`. The screen follows in a separate change.
* **Employee transfer between departments, part 2: the screen** (docs/EMPLOYEE_TRANSFER.md). Super Admin → Company → Employee transfer: the employee list (ID, CEO, department, role, Department Head, Team Lead, team, status) with search, filters and paging; a transfer form (destination CEO, department, role, team, Team Lead, date, mandatory reason) that shows a summary of the change, the customers and tickets that block it and what does not move, and asks for an explicit confirmation before it applies at once (dated today) or is saved Pending (a later date); and the transfer history with filters and *Cancel transfer* for Pending rows. Works with the part 1 migration only; before it is run the screen says so. No migration.
* **Employee transfer between departments, part 1: database and API** (docs/EMPLOYEE_TRANSFER.md). Migration `20270503000250_employee_transfer.sql` adds the append-only history table `employee_transfers` (Pending, Completed, Cancelled, Rejected) and Super Admin only functions: a list of employees with their CEO, Department Head and Team Lead, the destinations, an impact summary, a preview (the summary the Super Admin confirms), the transfer itself (applied at once when dated today, saved Pending when dated later), cancel, the history, and a daily job for due transfers. The placement is made by the existing `staff_change_placement`; the person keeps the same account and history, the grants for the department they leave are revoked, and customers, tickets, Relationship Manager assignments, onboarding and revenue attribution are never moved: a person who still holds any of them cannot be transferred until they are reassigned. API: `/employee-transfers/*`. The screen and the reassignment step follow in separate changes.
* **Support allocation, step 1: Sales-to-Support mapping (schema + two Super Admin functions)** (docs/SUPPORT_ALLOCATION.md). Migration `20270429000100_support_allocation_schema.sql` adds `department_support_mapping` (which Support department serves a Sales department's NEW customers, versioned, from a date, entered by hand by the Super Admin), the optional `support_department_teams` shared-workforce link, each customer's current Support assignment and its history, and `set_support_mapping` / `set_support_department_team` (Super Admin only, audited). It seeds nothing, nothing reads the tables yet and no existing behaviour changes. Routing, access and the screens are later steps.
* **Support allocation, step 2: routing at the Accounts confirmation** (docs/SUPPORT_ALLOCATION.md). Migration `20270429000200_support_allocation_routing.sql` records, when Accounts confirms a customer, which Support department serves it (the Sales department's mapping in force at that moment; its own department when unmapped), with a Sales snapshot, history and audit entry. Nobody is moved and no existing customer changes. The consultant notice goes to the assigned department's Team Leads and Consultants, and when none exist to its Department Head, then the Support Operations Head, then the Super Admins. Hand-over, tickets and desk access follow in step 3.
* **Support allocation, step 3a: the assigned Support department can act** (docs/SUPPORT_ALLOCATION.md). Migration `20270430000300_support_allocation_access.sql`: the Support-side checks of the onboarding verification and the hand-over (Technical Consultant, Department Head, Team Lead, Team Member) compare the customer's assigned Support department; a Department Head may assign directly when the Support department has no Team Lead; the hand-over updates the customer's Support assignment and history. Customers without an assignment behave as before. Tickets, the desk and chat follow in step 3b.
* **Support allocation, step 3b: tickets, follow-ups, chat, service set-up and the desk follow the assignment** (docs/SUPPORT_ALLOCATION.md). Migration `20270430000400_support_allocation_desk.sql`: a client-portal ticket is created in the Support department that serves the customer (its Relationship Manager's team, else the department's Support team), so the serving Team Lead and Department Head see and escalate it; the Technical Consultant follow-up, the Relationship Manager chat list, client activity, service set-up, `head_customer_tickets` and the Support desk compare the serving department. Customers without an assignment behave as before; `support_desk_department_wide` is untouched.
* **Support allocation, step 4: the Super Admin Support mapping screen** (docs/SUPPORT_ALLOCATION.md). Migration `20270501000500_support_allocation_admin.sql` adds two read-only Super Admin functions (`support_mapping_overview`, `support_mapping_preview`). New page Super Admin > Company > Support mapping: each Sales department's current mapping, a waiting change and its history, the Support departments' staffing, and a Change form whose preview (who serves new customers, who receives them, problems and warnings) must be looked at before Save mapping is enabled. Saving uses `set_support_mapping` and is audited. Nothing is moved and no existing customer changes.
* **Team Tasks: details and management** (docs/TEAM_TASKS_MANAGEMENT.md). The CEO's *Tasks you assigned* cards open the task's details (progress, every
  update with the status and progress before and after, completion details, the delegation chain, daily-report approvals) and the list has search, filters,
  sorting and live refresh. The person who delegated a task (or someone above them) can comment, send feedback, request changes, reopen a finished task and
  move its due date; the database decides who. Migration `20270416000100_team_task_management.sql`; works before it is run (the actions are hidden).

* **Dashboard Explorer** (docs/DASHBOARD_EXPLORER.md). The Managing Director previews every position's real dashboard (34 positions: CEO, Sales,
  Support, HR, Accounts, AI Studio, AI Design Studio, unified and general teams) with demonstration data in an isolated, sandboxed frame. It has
  no network access and cannot read the Managing Director's session, and no employee account is used. The preview offers a permanent PREVIEW MODE
  toolbar, desktop / tablet / mobile widths, scenarios, simulated actions and Reset. "Suggest improvement" files a Developer Team feature request
  with the dashboard, page and screen size, and the Managing Director follows its status. Only an active Managing Director may use it, and
  previews are audited. Migration `20270301000100_dashboard_explorer.sql`. First version: overview data for the core Sales and Support
  dashboards; other department pages say they have no demonstration data yet.

* **AI Studio: cross-team task assignment** (docs/AI_STUDIO_CROSS_TEAM.md). A Team Lead on a project can give a task of that project to a member of
  another AI Studio team, from a grouped, searchable list with each person's workload and a heavy-load warning; the server decides the assignment type and
  keeps the project-owning team and the employee's team; nobody's team, Team Lead or project membership changes. Only the Team Lead who gave a cross-team
  task (or the Department Head) changes it; the employee's Team Lead sees it and is notified. Task filters (my team / cross-team / overdue), task details
  (ownership), notifications, performance figures and Ctrl+K search for AI Studio tasks, projects and reports. Works with main's daily report (#319).
  Migration `20270221000100_ai_studio_cross_team.sql`.
* **Deleting assigned tasks** (docs/TASK_DELETION.md). Team Leads delete the tasks they assigned; Department Heads and Operations Heads delete tasks
  within their department and function, in the Task module of every department, AI Studio and AI Design Studio. Team Members (Telecallers, Business
  Associates and every member designation) cannot, and the Super Admin's access is unchanged. The database checks the role and scope on every delete; the
  button appears only when it says so and opens a confirmation naming the task. Sub-tasks, updates and per-task reports go with the task; the assignee is
  notified and the delete is audited. Migration `20270220000100_task_deletion.sql`.
* **AI Studio: one daily report built from the tasks** (docs/AI_STUDIO_DAILY_REPORTS.md): the employee picks the tasks they worked on, from
  any of their projects, and the report shows the completion details, work updates and links already recorded on those tasks for that
  date, read-only. Only new remarks are typed (additional work, pending work, blockers, tomorrow's plan, remarks). The report stores
  references to the task history, never copies; a submitted report keeps showing its day. The Team Lead and Department Head read it
  project by project (with counts, blockers and cross-team filters); the Team Lead who gave a cross-team task sees only that task's part,
  in the task window. Older one-task reports stay as they are. Migration `20270219000100_ai_studio_consolidated_reports.sql`.
* **Global search (Ctrl / Cmd + K)** (docs/GLOBAL_SEARCH_ARCHITECTURE.md, docs/COMMAND_PALETTE_GUIDE.md): a command palette on every staff
  dashboard. It finds the dashboard's own pages (with aliases) and the employees, customers, leads, meetings, support tickets,
  departments and notices the person may already open. The database's row-level rules decide (security invoker). Results open the exact
  record: records open in a panel with its own address (Back / Forward / refresh), meetings and notices open on their pages. Recent items
  are kept per person, by id only. The header has a search field (an icon on phones). Migration `20270215000100_global_search.sql`.

* **In-app feedback instead of browser pop-ups** (docs/APP_FEEDBACK_SYSTEM.md): toasts, confirmation dialogs (with a destructive style,
  a safe default button, an optional typed confirmation and in-dialog retry) and input dialogs for reasons. All 58 uses of the browser's
  `alert()`, `confirm()` and `prompt()` in 40 files are replaced; a unit test (`no_native_dialogs`) fails if one comes back.

- **Team attendance for the CEO and Department Heads** (Task 01, #290):
  - **Screen:** Attendance → Team, plus a summary card on their dashboards. Each employee gets one status from: Shift Not Started,
    Present, Late, Not Punched In, Absent, Approved Leave, Half Day, On Break, Shift Completed, Weekly Off, Holiday.
  - **Layout:** summary cards that filter the list, a department breakdown, and filters for date, department, team, status and search.
    It has a compact phone layout.
  - **Scope:** checked in the database (`attendance_team_overview`).
- **Safe Punch In / Punch Out** (Task 02, #290):
  - **Confirmation dialogs:** "Start your workday?" and "End your workday?".
  - **Punch Out figures:** worked, break and net time, and the shift end, all from the server's clock.
  - **No duplicates:** one request id per dialog, so a double click or retry never records a second punch.
- **Attendance correction requests** (Task 02, #290):
  - **Kinds:** a missed Punch In or Punch Out, resume the day, and others.
  - **Who decides:** HR, the Managing Director, or the CEO / Department Head whose scope covers the employee.
  - **Audit:** every request and decision is in the audit trail.
- **Meeting notifications on phones** (Task 05, #292):
  - **Participants:** their meeting notices (invited, moved, cancelled, approvals, summaries) are pushed to their devices.
  - **Reminders:** 15 minutes before and at the start, in addition to 24 h and 1 h.
  - **Tap:** a tap opens the meeting.
- **Meeting awareness for the Managing Director** (Task 05, #292):
  - **What they get:** a notice when an internal team meeting they are not in is scheduled, moved or cancelled, plus reminders.
  - **Privacy:** the lock screen never shows a meeting title. A tap opens the read-only report view.
  - **Settings:** Attendance → Reminders → Meeting notifications.
- **Mobile audit tool** (Task 04, #294): `scripts/mobile-audit/` checks every screen the browser tests open at 9 widths, from 320 to
  1440 px.
- **Documentation** (Task 08): `RELEASE_PLAN.md`, `ATTENDANCE_MANAGEMENT.md`, `ROLE_AND_PERMISSION_MATRIX.md`,
  `NOTIFICATION_ARCHITECTURE.md`, `MOBILE_UI_GUIDELINES.md`, `TESTING_CHECKLIST.md`, `DEPLOYMENT_AND_ROLLBACK.md`, `KT_GUIDE.md` and
  this changelog.

### Changed

- **Role names on screen** (Task 06, #288):
  - "Super Admin" is shown as **Managing Director**.
  - "Operations Head" is shown as **CEO**.
  - Display only, through one mapping (`shared/roleNames.ts`). Role keys and permissions are unchanged.
- **Company notice popup** (Task 03, #294):
  - **Phones:** a compact bottom sheet (at most about 55% of the screen) with "View full notice".
  - **Larger screens:** a centred dialog.
  - **Behaviour:** focus kept inside, the page locked behind it, and it never opens over another dialog.
- **Punch Out** (#296):
  - Punching out before the shift end no longer shows a warning or asks for a reason. The confirmation is enough.
  - The company switch `early_punch_out_reason_required` is now off by default.
- **The Managing Director's dashboard** shows the "Turn on notifications" banner, worded for meeting updates (#292).

### Fixed
* **The next action date of a contact was saved 5 hours 30 minutes late**: 10:00 became 15:30. It is now saved as typed; dates saved earlier are not corrected.
* **A lead's status or stage could not be saved on a database that ran both versions of the sales stages** (*column "reason" ... does not exist*): the trigger of the older version (`20270617000100`, on `staging` only)
  is removed. No lead is changed. Migration `20270709000300_remove_older_stage_trigger.sql` (after `20270529000100`).
* **A campaign with more failed than sent messages could not be saved** ("cannot be more than sent"). On the WhatsApp panel failed is not part of sent (sent + failed = everyone). The client's Campaigns page now
  shows failed as a share of everyone too, not of sent. Migration `20270705000100_client_campaign_failed_count.sql` (after `20270703000100`).
* **Add a lead failed for everyone with "You do not have permission to perform this action."** The live database had lost USAGE on schema `private` for the signed-in role, so `create_lead` (a SECURITY INVOKER function that names `private.set_customer_services`) was refused with 42501 "permission denied for schema private". Migration `20270519000100_grant_usage_private_schema.sql` restores the grant that `20261006000200` makes (one statement, safe to run twice, nothing else exposed); test `supabase/tests/grant_usage_private_test.sql`. Nothing in the code changes.
* **Meetings (and Attendance, Bugs, Notice Board, Wallet) opened with no page padding when the Chat page was the page underneath.** The dashboard shell dropped its padding for the Chat page (`flush`) and kept dropping it while an overlay was open, so the title, buttons, tabs and cards touched the left edge. An overlay now always gets the normal page padding. Test `ui_shell_overlay_padding`.
* **Team Tasks names: the `work_task_people` call answered 403 on the live database.** Cause (verified on the live database with `supabase/diagnostics/work_task_names_check.sql` section 5): `authenticated` has no USAGE on schema `private` there, and the invoker function named `private.work_task_people` as the signed-in role (`42501 permission denied for schema private`). Migration `20270516000100_work_task_people_without_private_usage.sql` adds `public.work_task_people_for(uuid[])` (SECURITY DEFINER, same checks as before) and points `public.work_task_people()` at it; nothing is granted on `private`, no policy changes, the front end is unchanged. Run it after `20270509000200`. The diagnostic gained sections 5 and 6 (read only). `index.html` now carries `mobile-web-app-capable` next to the iOS `apple-mobile-web-app-capable`. The Cloudflare Insights CSP message is Cloudflare's automatic Web Analytics being blocked by our CSP (turn the automatic setup off in the Cloudflare dashboard); the install-banner message is informational.
* **Team Tasks and task screens showed "Unknown" for people on tasks the viewer can read** (docs/ROLE_AND_PERMISSION_MATRIX.md, "Task screens: the names of the people on a task"). An Operations Head's task to the head of another department, the Operations Head on a Department Head's "Assigned by" line, and a person who changed team after getting a task were readable tasks whose profile the viewer's scope does not list, so the name lookup found nobody. Migration `20270509000200_work_task_people.sql` adds `public.work_task_people()` (read only; name, role, team, department, status and title of the people on tasks and updates the caller may already read). Row-level security on `profiles` is unchanged; the screens use a separate name directory (`useWorkTasks().directory`) and the pickers still use `people`. The code works before the migration is run. The Daily Reports panel was already correct. Tests: `work_task_people_test.sql`, `ui_task_names.test.mjs`.
* **Team Tasks: the task details scroll, and the page is unlocked when they close.** The details panel locked the page by writing `body.style.overflow` itself while the app's own
  pop-up watcher (`overlayScrollLock.ts`) locked it too; each remembered the other's `hidden` and put it back, so the page stayed frozen after closing until a refresh. The panel now uses the shared
  counted lock (`scrollLock.ts`). The panel is also sized with `dvh`, scrolls only in its body (`min-h-0`, `overflow-y-auto`, never sideways, `touch-pan-y`) and no longer re-locks when its parent re-renders.
  Test: `ui_team_tasks_scroll.test.mjs`. No migration.

* **Add Team Member: "Choose a designation." although CEO was selected.** Choosing the CEO role set the designation to its on-screen label ("CEO")
  instead of the stored value (`Operations Head`, shown as CEO), so the dropdown looked right while the form held a value no option has, and
  picking "CEO" again changed nothing. The form now keeps the stored value and never holds a designation its dropdown does not offer. The
  validation is unchanged. No migration.

- **Meeting notices** never reached a phone, and there was no reminder close to the start (#292).
- **Sideways scrolling on phones** in four places (#294):
  - Client Portal → Client Manual;
  - the HR date filters;
  - a long login e-mail in the staff-added confirmation;
  - Crocodial open follow-ups.
- **The dark "Something went wrong" page** flashed for 2-4 seconds after a deployment while the page reloaded itself (fix PR after
  #294). It now shows a quiet "Loading the latest version…". A real crash shows a light error page without internal details.

### Database migrations in this release

* `20270219000100_ai_studio_consolidated_reports.sql`: `ai_studio_report_tasks`, `ai_studio_report_task_updates` (references only), the links
  of a task update (`ai_studio_task_updates.links`, stored when they change), write-once task history, and the daily report functions
  (additive; safe to run twice).
* `20270215000100_global_search.sql`: `global_search`, `search_record`, private candidate helpers and trigram indexes (additive; safe to run twice).

Run in the Supabase SQL editor, in this order, **before** the matching code is deployed. Every one is additive and safe to run twice. See
`DEPLOYMENT_AND_ROLLBACK.md`.

| Migration | From |
| --- | --- |
| `20270205000200_team_attendance_corrections.sql` | #290 |
| `20270208000100_meeting_push.sql` | #292 |
| `20270208000200_meeting_oversight_notifications.sql` | #292 |
| `20270211000100_punch_out_no_reason.sql` | #296 |

Also on `main`, from other work merged in the same period, so they go out with the same deployment:

- `20270205000100_notice_board_delete.sql` (#289);
- `20270206000100_hr_offer_templates.sql` (#291);
- `20270207000100_employee_wallet.sql` (#293);
- `20270209000100_task_daily_reports_performance.sql` (#297);
- `20270210000100_unified_performance_hierarchy.sql` (#300).

Check which of these have already been run (see `DEPLOYMENT_AND_ROLLBACK.md`, "Which migrations have run?").

## [1.0.0]

The CRM as it was before this upgrade (all work merged up to #287).

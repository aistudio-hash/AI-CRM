# Support allocation (Sales-to-Support mapping and shared workforce)

Status: **steps 1, 2 and 3a built** (schema and Super Admin functions; routing at the Accounts confirmation; the assigned Support department can act on the customer). Steps 3b and 4 each need their own approval.
This replaces the first draft (a COMMON / DEDICATED mode per business unit), which was never run on any database.

## Two independent relationships

* **A. Organisational ownership** (unchanged): which Operations Head ("CEO") covers a department, who heads it, who reports to whom
  (`operations_head_departments`, `department_function_owner`, `department_access`, `profiles.manager_id`).
* **B. Sales-to-Support service mapping** (new): which **Support department** serves the **new** customers of a **Sales department**. It may cross CEOs, several
  Sales departments may use one Support department, and it never changes ownership, reporting, a facet, revenue attribution or an existing customer.

## Decisions of the owner (2026-12)

* The Super Admin enters every mapping **by hand** in the dashboard. Nothing is seeded, inferred or bulk-applied.
* Digitree Sales is to be served by a new **Wabatree** Support department (with its own Department Head, Team Lead and Team Members); D Talk Sales stays with D Talk
  Support. Wabatalk stays the D Talk Support facet (`departments.facet_of`), untouched. The departments and people are created by hand with the existing tools.
* Routing (step 2) only sets the Support **department**; the Department Head then chooses the Team Lead or Team Member as today. When the team has no Team Lead,
  the Department Head may assign to themselves or to a Team Member (step 3).
* **Existing customers never move.** A mapping applies only to customers whose payment Accounts confirms (`customer_onboarding.accounts_confirmed_at`) on or after
  the mapping's start. A Sales department with no mapping is served by its own department, as today.

## Step 1: what exists now (migration `20270429000100_support_allocation_schema.sql`)

| Object | Holds |
| --- | --- |
| `department_support_mapping` | Append-only versions: Sales department, Support department (NULL = "no mapping from then on"), `effective_from`, a mandatory reason, who. The row in force at a time is the one with the latest `effective_from` not after it (index `department_support_mapping_lookup_idx`). Rows are never edited; only a row that has not started yet can be removed (cancelled). |
| `support_department_teams` | Optional shared workforce: an existing Support team linked to a Support department. A team may serve several Support departments; nobody changes department or account. Links are closed (`unlinked_at`), never edited or deleted. |
| `customer_support_assignments` | One current row per customer: the Sales snapshot (`sales_owner_id`, `sales_department_id`, `sales_team_id`) next to the Support department, team, lead and member (the Relationship Manager), the mapping used, the Accounts confirmation time and the type (`BACKFILL`, `ROUTED`, `MANUAL`). |
| `customer_support_assignment_history` | Append-only: previous and new department, team, lead and member, who, when, why, source. |
| `set_support_mapping(p_sales, p_support, p_reason, p_from)` | Super Admin only, audited (`SUPPORT_MAPPING_SET`). `p_support` NULL = unmap. `p_from` NULL = now; a date in the past is refused. Repeating the same mapping is a no-op. A change that has not started yet is replaced. One change at a time per Sales department (advisory lock). Writes no customer, team or person. |
| `set_support_department_team(p_support, p_team, p_linked)` | Super Admin only, audited (`SUPPORT_TEAM_LINKED` / `SUPPORT_TEAM_UNLINKED`). Support teams only. Idempotent. |

All four tables have row level security on and **no** table grant for `anon` or `authenticated`; only the two functions write. The migration is re-runnable and writes no rows.
There is no separate "active" flag: the mapping in force is derived from the dates, and "unmapped" is a row with no Support department.

## Step 2: routing at the Accounts confirmation (migration `20270429000200_support_allocation_routing.sql`)

Needs step 1 (it refuses to run without it). The only changes are in the database functions; no application code changed.

* `private.route_customer_support(customer)`: called by `confirm_accounts_payment` with the customer row already locked. It keeps an existing assignment (a retry or a second
  call changes nothing); otherwise it reads the **latest mapping row of the customer's Sales department that started on or before `accounts_confirmed_at`** and records the
  Support **department** in `customer_support_assignments`, with a snapshot of the Sales side (the seller is `customers.acquired_by`, else the owner only when the owner sits in a
  Sales team), one history row (`ROUTED`, with the reason and the mapping version) and one `SUPPORT_ROUTED` audit entry. It chooses **no team, lead or member**: the Support Department
  Head does that by hand, as today. No mapping, or a "no mapping" row, means served by its own department, as before. Nothing is written to `customers`.
* `confirm_accounts_payment`: the previous body plus that one call, just before `forward_to_consultant`.
* `forward_to_consultant`: the Support Team Leads and Technical Consultants who are told are those of the **assigned** Support department. **New fallback:** when nobody of that
  department qualifies (today the notice goes to nobody, for example D Talk), the Support Department Head(s) are told, else the Support Operations Head, else the Super Admins.
  The Meta Verifier route is unchanged.
* **Not done on purpose (step 3):** the hand-over functions, tickets and the Support desk still compare the customer's own department with the person's. Until step 3 is deployed,
  do not map a Sales department to another Support department on a live database: the customer would be recorded and announced there, but its people could not yet act on it.
* Not covered by tests: two sessions confirming the same customer at the same instant (the customer row lock and the `on conflict` insert make the second a no-op; the second
  confirmation is refused with CONFLICT as before).

## Step 3a: the assigned Support department can act (migration `20270430000300_support_allocation_access.sql`)

Needs steps 1 and 2. Changes the **Support-side** checks of the onboarding verification and the hand-over chain; a customer without an assignment, or served by its own
department, behaves exactly as before.

* **One rule:** the Support-side comparison "the customer's department = my department" now compares the customer's **assigned Support department** (the customer's own
  department when it has no assignment). The lookup is a primary-key read of `customer_support_assignments` inside each definer function; the Meta Verifier scope
  (`in_verifier_scope`, by the customer's department) is untouched.
* **Helpers changed (latest definitions copied, one comparison changed):** `can_review_onboarding`, `can_view_onboarding_review`, `can_consult_customer`,
  `can_correct_onboarding_item`, `tc_owns_onboarding_item`, `can_write_consultant_notes`, `can_read_consultant_notes`, `can_manage_addons`, `wf_can_tc`. The two read-only ones
  still let the customer's own (Sales-side) Department Head see the customer; for the acting ones only the Support department's people can act.
* **Hand-over chain:** `send_to_department_head` tells the Department Head(s) of the assigned department; `pass_to_team_lead` is called by that Department Head and the lead must
  belong to that department; `assign_to_team_member` is unchanged for a Team Lead. **New (owner's decision):** when the assigned Support department has **no active Support
  Team Lead**, its Department Head may assign the customer to themselves or to an active Team Member of that department. With a Team Lead present the Department Head must
  still pass it to the lead. Passing and assigning update the customer's `customer_support_assignments` row (team, lead, member) and write a `HANDOVER` history row.
* **Policies:** `customers_select_review` and `customers_select_dh_handover` also admit customers assigned to the person's Support department, through two small set-returning
  helpers (`support_assigned_customer_ids`, `support_routed_away_customer_ids`, evaluated once per query, indexed), and the customer's own Support people no longer see, in
  these two queues, a customer that was routed away from them. The owner, the Sales hierarchy, Accounts and the hand-over assignees keep their existing policies.
* **Not changed (3b):** tickets (`client_ticket_owner`, `ticket_department_head`, escalation), the Support desk (`customers_select_support`, `shared_support_ok`,
  `desk_tickets`), client chat, member dashboards, client activity (`can_serve_client`), service set-up (`may_set_service_setup`), follow-ups and invoices. They still use the
  customer's own department, so the Relationship Manager of a mapped customer cannot yet use those parts for it. `support_desk_department_wide` stays off.
* **Do not map a Sales department to another Support department on a live database before 3b is deployed** unless that is acceptable: the customer is verified and handed over
  by the mapped department, but tickets, the desk and chat for it still follow the customer's own department.

## Step 3b: tickets, follow-ups, chat, service set-up and the desk (migration `20270430000400_support_allocation_desk.sql`)

Needs steps 1 to 3a. Same rule as 3a: the Support-side comparison "customer's department = my department" compares the customer's **assigned Support department**
(its own department when it has no assignment). Latest live definitions were copied with only that comparison changed.

* **Tickets:** a ticket raised in the client portal (`open_client_create_ticket`) is created in the **serving** Support department, in the team of the customer's Relationship
  Manager / Team Lead (`client_ticket_owner`, whose fallback team is the first Support team of the serving department). The existing checks (`support_tickets_select`,
  `can_manage_ticket`, `ticket_department_head`, the escalation trigger) then work unchanged for the serving Team Lead and Department Head; with nobody assigned and no
  Team Lead the ticket starts with the serving Department Head. The serving Department Head is notified (not the Sales-side one). Existing tickets are not changed.
* **Follow-ups:** `schedule_tc_followup` creates the Technical Consultant follow-up in the serving department and picks its consultant there; the follow-up screens
  already compare the follow-up's own department.
* **Staff-created tickets:** `can_view_customer` now lets the serving Department Head see the customer (the Sales-side Department Head keeps seeing it). Staff tickets take the
  department of the assignee or creator, as before.
* **Client chat:** `chat_my_clients` (Relationship Manager / Team Lead branch) matches the serving department. The Meta Verifier branch is Sales-side routing and is unchanged.
* **Client activity and service set-up:** `can_serve_client` and `may_set_service_setup` use the serving department. The Sales-side Department Head no longer acts for a
  customer routed away from them. `head_customer_tickets` is readable by the serving Department Head and still by the Sales-side one.
* **Support desk (switch stays off):** `shared_support_ok`, `chat_desk_clients` and the policy `customers_select_support` match the serving department, the policy through the
  two set helpers of 3a (no per-row function call added). `support_desk_department_wide` is not touched.
* **Not changed on purpose:** reports and dashboards that count a customer by its own department (Sales side): `division_*_overview`, `dashboard_scope_overview`,
  `head_customer_directory`, `customer_pipeline_counts`, `handover_reconciliation_report`, the Meta Verifier routing, `recharge_create`, `lead_upload_evaluate`.
* **Open question for the owner:** a Sales-side Department Head no longer sees NEW tickets of a customer routed away from them (the ticket carries the serving department).
  They still see the customer and the list through `head_customer_tickets`. Giving them the ticket rows too is a policy change, not made here.
* **Tested on a scratch database only** (`support_allocation_desk_test.sql`): portal and staff tickets, escalation, notifications, who may read them, set-up and activity
  rights, follow-up, RM chat, the desk switched on for the test, and the unassigned customer behaving as before.

## Step 4: the Super Admin mapping screen (migration `20270501000400_support_allocation_admin.sql`)

Needs steps 1 and 2. **Super Admin > Company > Support mapping.** Where the owner enters every Sales-to-Support mapping by hand (nothing is seeded, inferred or applied
in bulk). The screen only calls the database; every rule stays in the database.

* **Database (read-only, Super Admin only, nothing written):** `support_mapping_overview()` returns each Sales department (a department with a Sales team, or a unified one)
  with the mapping in force now, a change waiting for its start, the whole version history (who, why, from when) and how many customers it routed away or serves itself;
  and each Support department (a Support team, or unified) with its staffing (Department Head, Team Leads, Team Members, Technical Consultants) and how many customers other
  departments send to it. `support_mapping_preview(sales, support, from)` says before saving who serves new customers afterwards, who would receive them (Team Lead, else
  Department Head, else nobody), what stays as it is, the **problems** that block the save (a start in the past, a start not after the current mapping's) and the **warnings**
  (no Department Head, no Team Lead, nobody active, a waiting change that would be replaced). Saving uses `set_support_mapping` from step 1 (audited `SUPPORT_MAPPING_SET`).
* **API (the database checks the role):** `GET /support-allocation/mapping` (overview), `POST /support-allocation/mapping/preview`, `POST /support-allocation/mapping`
  (`{ salesDepartmentId, supportDepartmentId | null, effectiveFrom?, reason }`; null = its own department; returns the refreshed overview). No person, role or customer is
  sent by the browser.
* **Screen:** one card per Sales department (served by whom since when, a waiting change, customers routed away, History), a Change form (Support department, start now or at a
  chosen time, reason, **Preview**) and a table of the Support departments with their staffing. **Save mapping stays disabled until the preview has been looked at, shows no
  problem and a reason is written; changing any field drops the preview.** Before the migration is run the screen says so and offers nothing to change.
* **Not built, on purpose:** the optional workforce link (`set_support_department_team`) has no screen: nothing reads it (the owner decided Wabatree is its own Support
  department with its own staff), so a control for it would do nothing. The CEO (Operations Head) and Department screens already exist (Team members, Departments); creating
  Wabatree and its four people is done there by hand, not here. Nothing in this step moves a person, a team or a customer.
* **Tested on a scratch database only:** `support_allocation_admin_test.sql` (refusals per role, the overview, a waiting change, the preview, no writes) and
  `ui_support_mapping.test.mjs` (desktop and phone, fake API). The API block in `api_integration.test.ts` was written but **not run here** (no PostgREST in this
  container): GitHub CI runs it.

## Next steps (not built, each needs approval)

* Backfill of customers confirmed before step 2 (a one-off, only if the owner asks for it).

## Known limits

* Backfill of existing customers is not part of step 1. Without a row, a customer keeps today's behaviour.
* Steps 1 to 3b must all be deployed (code) and run (migrations) before a Sales department is mapped to another Support department on a live database.

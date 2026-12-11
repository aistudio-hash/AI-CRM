# Support allocation (Sales-to-Support mapping and shared workforce)

Status: **step 1 of 4, the schema and two Super Admin functions.** Nothing reads the new tables yet, so no behaviour has changed. Steps 2 to 4 each need their own approval.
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

## Next steps (not built, each needs approval)

2. Routing inside `confirm_accounts_payment`: with the customer row locked, keep an existing assignment, otherwise read the Sales department's mapping in force at
   `accounts_confirmed_at`, record the Support department, notify its Department Head (falling back to the Support Operations Head, then the Super Admin) and write
   the history and audit entry.
3. Access: the hand-over functions, `support_member_of` / `support_lead_of`, tickets, the Support desk and chat read the assignment first, with indexed set-based
   checks and no new per-row function calls; a Department Head may assign directly when the team has no Team Lead. `support_desk_department_wide` stays off.
4. The Super Admin screens (CEOs, departments, Sales-to-Support mapping with a preview and history, workforce) and their API.

## Known limits

* Backfill of existing customers is not part of step 1. Without a row, a customer keeps today's behaviour.
* The Support-side hand-over, tickets and desk are still tied to the customer's own department until step 3. Do not map a Sales department to another Support
  department on a live database before steps 2 and 3 are deployed: the mapping would be recorded but nothing would use it.

# Support allocation (Common and Dedicated Support per business unit)

Status: **step 1 of 4, the tables only.** Nothing reads them yet, so no behaviour has changed. Steps 2 to 4 each need their own approval.

## The agreed model (decisions of the owner, 2026-12)

* Today one **common Support workforce** serves the customers of Wabastore, Whatsbox, Digitree and D Talk. Common Support is represented by **existing Support
  teams**; there is no "Central Support" department.
* Every business unit (the customer's Sales department) can later switch **its own** setting between `COMMON` and `DEDICATED` Support. One unit's change never
  touches another unit.
* **Option 1 ownership.** When a unit goes Dedicated, existing customers, their Relationship Managers, tickets and in-progress onboarding stay where they are. Only
  a customer whose payment **Accounts confirms on or after the unit's effective date** (`customer_onboarding.accounts_confirmed_at`) follows the new setting.
  Nothing is bulk-transferred.
* The Wabatalk link to D Talk (`departments.facet_of` / `facet_division`, `departments_facet_unique`) is not touched, and revenue attribution is unchanged.
* `customers.department_id` / `team_id` keep meaning the **Sales** placement. Support gets its own columns.

## Step 1: what exists now (migration `20270427000100_support_allocation_schema.sql`)

| Table | Holds |
| --- | --- |
| `support_unit_config` | One row per business unit and **version**: `mode`, `effective_from`, `is_active`, a mandatory `reason`, `superseded_at`. One current version per unit (a partial unique index). A change is a new version; rows are never edited or deleted (a trigger refuses it). |
| `support_unit_config_teams` | The existing Support teams a version uses (the Common group, or the dedicated team). A team of any department may be listed, so no new department is needed. Only Support teams (or a unified Sales & Support department's teams) are accepted; rows are fixed once added. |
| `customer_support_assignments` | One current row per customer: the Sales snapshot (`sales_owner_id`, `sales_department_id`, `sales_team_id`) next to the Support team, department, lead and member (the Relationship Manager), the mode and config version used, the Accounts confirmation time, and the type (`BACKFILL`, `ROUTED`, `MANUAL`). |
| `customer_support_assignment_history` | Append-only: previous and new team, department, lead and member, who, when, why, and the source. |

All four tables have row level security on and **no** table grant for `anon` or `authenticated`. The next steps add `SECURITY DEFINER` functions that check the
caller. The migration is re-runnable and writes no rows.

## Next steps (not built, each needs approval)

2. The routing function, called inside `confirm_accounts_payment`: lock the customer, keep an existing assignment, otherwise read the unit's configuration in force at
   `accounts_confirmed_at`, choose the team, lead and member with the existing hand-over rules, write the history and the audit entry.
3. Access: the hand-over functions, `support_member_of` / `support_lead_of`, tickets, the Support desk and chat read the assignment first; the department-wide Support
   rule is narrowed so a Dedicated team cannot see customers that stay with Common Support. Needs the live data on how the common pool is staffed.
4. The Super Admin screen (Organization Structure, Support Allocation) and its API.

## Known limits

* `support_unit_config` and its teams use `on delete restrict`, so a department or team that a configuration refers to cannot be deleted while the history exists.
* A backfill of existing customers is **not** part of step 1. Without a row, a customer keeps today's behaviour.

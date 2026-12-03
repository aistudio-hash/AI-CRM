# Department Head → Leads: "canceling statement due to statement timeout"

Migration: `supabase/migrations/20270324000100_head_leads_speed.sql` (run it after the migrations already on main; safe to run twice;
no data, rule or permission changes).

## The error

The Department Head's **Leads** page showed a red *canceling statement due to statement timeout* and stayed on *Loading leads…*.
Supabase gives a request from a logged-in user about 8 seconds. The page's one database call (`public.head_lead_list`) needed longer on a
department with thousands of customers, so Postgres cancelled it.

## Why it was slow (`20270125000100_department_head_dashboard.sql`)

1. **The department's leads were read four times for one page** (the summary, the sources list, the count and the list), each time through a
   `SECURITY DEFINER` function that Postgres cannot fold into the query.
2. **The team rule ran once per customer row.** `private.sales_scope_team(team_id)` looks up the head's active division each time it is called.
   20,000 customers = 20,000 calls, four times.
3. **"Was this converted customer once a lead?"** looked in `customer_activities` for a `LEAD_CREATED` row with no index made for it, so it read
   that customer's whole activity history. It ran for every onboarding / customer row.

## What changed

* A **partial index** `customer_activities_lead_created_idx (customer_id) where type = 'LEAD_CREATED'`: the lookup in (3) is one index probe.
* `private.head_leads` and `private.head_customers` ask the **same** `sales_scope_team` function **once per team** (a handful) instead of once per
  customer. A customer with no team is still in scope, as before.
* `public.head_lead_list` reads the department's leads **once** (one materialised set) and builds the summary, the sources, the count and the page
  from it. The JSON it returns has the same shape and the same numbers.

## Measured

Local copy of the database with 20,000 customers in the Wabastore Sales department, the Sales Department Head logged in:

| | `head_lead_list(null, null, null, 15, 0)` |
| --- | --- |
| before | **cancelled at 8000 ms** (`canceling statement due to statement timeout`, the same error) |
| after | **≈ 0.8 – 0.9 s** |

(The numbers are from a scratch database, not the live one; the live gain depends on its size and load, but the error was reproduced exactly.)

## Proof that the answers are unchanged

`supabase/tests/head_leads_speed_test.sql` keeps the **old** function bodies (copied from `20270125000100`) as `test.old_*` and compares them with
the new ones for the Sales head, the Support head and another department's head: the same customer ids from `head_leads` / `head_customers`,
and a **byte-identical** `head_lead_list` result for every status, search, source and page combination (including the cap and floor of the
page size and the "unknown status" error). It also checks the content (which rows each head sees, a never-lead customer not listed, a Team Member still
refused), that the index exists, that the function reads the leads once, and that the team scope is decided per team.

## Not changed (follow-up)

`head_customer_list` (the Customers page) uses `head_customers` several times in the same way. It benefits from the per-team scope change but still
reads the set more than once; if the Customers page ever slows down, give it the same one-read treatment.

## To run

Supabase → SQL editor → paste and run `20270324000100_head_leads_speed.sql`. Then reload the Department Head → Leads page.

# Pipeline overview and stage board (Sales pipeline, Phase 4a)

Status marks: **verified** (seen running in the tests named), **decision**, **known limit**. Written 20 Dec 2026.
Plan and phases: [SALES_PIPELINE_PLAN.md](SALES_PIPELINE_PLAN.md); the stage itself: [SALES_STAGE_HISTORY.md](SALES_STAGE_HISTORY.md).
Migration: `supabase/migrations/20270604000100_sales_pipeline_board.sql` (read functions only: no table, column or existing function is
changed; safe to run twice; run by the owner in the Supabase SQL editor). The code works before it is run (the board shows a note).
Phase 4 is split: **4a** (this), **4b** reports (conversion by employee / department / CEO, service and package interest, follow-up completion, lost
reasons, source performance, import history), **4c** notifications (assigned, reassigned, follow-up due, demo, quotation, won, lost).

## 1. What the user sees

A **Pipeline board** tab next to **Leads list** on:

* Sales Team Member > Leads (their own leads);
* Managing Director > Wabastore Sales > Leads (the department's leads; the department filter is fixed).

The board has: summary cards (Total leads, New leads, Assigned leads, Interested leads, Follow-ups due, Quotations sent, Won, Lost); filters
(department, employee, lead status, source, service, package, sale status Open / Won / Lost, created dates, follow-up dates; on a phone they fold
behind "Show filters"); and four views: **Kanban** (one column per stage with its count, ten cards, "Load more"), **Table** (25 a page),
**Employee-wise** and **Department-wise** (one row each with the count at every stage; a click narrows the board to that employee or department).
A card opens the lead page only for a lead; a Potential, Onboarding or Lost one is shown but not opened here.

## 2. Rules (verified: `supabase/tests/sales_pipeline_board_test.sql`, 140)

| Rule | Detail |
| --- | --- |
| Scope | Written on the row, as `customer_pipeline_counts` and `can_access_customer` do: the Managing Director every lead, a Department Head their department, a Team Lead their own and their members' leads, a Team Member their own. Another department, Support and Accounts see nothing. Asking for another department with a filter returns nothing. |
| The stage | `private.sales_stage_of` (Phase 3), so the board and the lead page always agree (tested). |
| Won | Only customers Sales acquired (`acquisition_division = 'SALES'`, or not recorded: the rule revenue attribution uses for a first sale). Customers Support imported are not counted as sales won. |
| Follow-ups due | Open leads (not Won, not Lost) whose next follow-up date has passed. |
| Filters | All optional, validated (`salesPipelineFiltersSchema`, strict); the same filters apply to the counts, the columns and the table. Team Lead is in the API (`teamLeadId`) but has no control on the screen yet. |
| Paging | A page is at most 100 leads; the list is newest stage change first. |
| Row source | `private.sales_pipeline_rows` is not callable by users; the two public functions are the only way in. Nothing is written. |

API: `GET /api/v1/pipeline/board/overview` and `GET /api/v1/pipeline/board/leads` (filters, `page`, `pageSize` as query parameters).

## 3. Performance (measured on a scratch database, not the live one)

30,000 leads of one employee, as the Managing Director: overview about 170 ms, a page of 25 about 330 ms (it also counts). The employee and
department tables come from one grouped pass over the rows (not one scan per employee). The live server is shared (4 vCPU): measure there before relying on it.

## 4. Known limits (not verified or not built)

* The board is not on the Team Lead's or Department Head's own dashboards, nor the Business Associate's: those pages need a new navigation entry in each
  dashboard (a separate small change). The API already answers them with their own scope (tested).
* No CEO filter on the board and no Team Lead control on the screen (the CEO-wise view is a report: [SALES_PIPELINE_REPORTS.md](SALES_PIPELINE_REPORTS.md)).
* A card cannot be dragged to another stage (the stage is changed on the lead page).
* Not run: a real database or the live app; `test:worker`.

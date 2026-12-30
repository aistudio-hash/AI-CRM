# Sales pipeline reports (Sales pipeline, Phase 4b)

Status marks: **verified** (seen running in the tests named), **decision**, **known limit**. Written 22 Dec 2026.
Plan and phases: [SALES_PIPELINE_PLAN.md](SALES_PIPELINE_PLAN.md); the board these reports sit beside: [SALES_PIPELINE_BOARD.md](SALES_PIPELINE_BOARD.md).
Migration: `supabase/migrations/20270606000100_sales_pipeline_reports.sql` (one read function: no table, column or existing function is changed; safe to
run twice; run by the owner in the Supabase SQL editor, after `20270527000100`, `20270528000100`, `20270529000100` and `20270604000100`). The code works
before it is run (the tab shows a note). Phase 4 is split: 4a overview and board, **4b** reports (this), **4c** notifications ([LEAD_FOLLOW_UPS.md](LEAD_FOLLOW_UPS.md)).

**30 Dec 2026, migration `20270713000100_activity_report_follow_up_reminders.sql`** (after `20270703000100` and `20270711000100`): the report **Work done**, follow-up completion from the lead's follow-ups, and the
employees' own Google Sheets in the import report. The other reports answer as before. Until it is run only *Work done* says that a database update is needed.

## 1. What the user sees

A **Reports** tab next to **Leads list** and **Pipeline board** on Sales Team Member > Leads and on Managing Director > Wabastore Sales > Leads (the
department filter is fixed there), and a **Reports** tab next to the leads list of a Team Lead and a Department Head. Ten reports, one at a time, each with a line saying what it counts:

| Report | What it shows |
| --- | --- |
| Employee-wise conversion | leads, open, won, lost, conversion, win rate and won value per employee |
| Work done | per employee, in a period: leads uploaded, assigned and contacted, calls, products pitched, demos booked and held, quotations, won, lost, conversion and revenue |
| Department-wise conversion | the same per department |
| CEO-wise pipeline | the same per CEO, over the departments each CEO supervises, with those departments named; leads no CEO covers are listed as "No CEO assigned" |
| Service-wise interest | per service: leads, Interested, Quoted, won, lost, conversion |
| Package-wise sales | per service and package: leads, quoted, won leads, quoted value and sold value (price x quantity); interests with no package are listed as "No package chosen" |
| Follow-up completion | per employee: planned, completed, missed, upcoming, closed and the completion rate |
| Lost reasons | the reason chosen when each lost lead moved to Lost, with the share; "Not recorded" for a lead lost with no reason |
| Lead sources | per source: leads, open, won, lost, conversion, win rate, won value |
| Sheets imports | the Google Sheets uploads, newest first (when, file, key or whose own sheet, department, rows, created, duplicates, invalid, failed) with totals over all of them |

Filters (on a phone they fold behind "Show filters"): department, employee, source, service, created dates; the follow-up report adds follow-up dates; the
import report has only the department and the dates; *Work done* has the department, the employee and the period. A filter that a report does not show is neither sent nor counted in "Clear N filters".

## 2. Rules (verified: `supabase/tests/sales_pipeline_reports_test.sql`, 141)

| Rule | Detail |
| --- | --- |
| Scope | The reports read `private.sales_pipeline_rows` (Phase 4a): exactly the leads the caller may open, with the board's filters and the Phase 3 stage. A Team Member sees own leads, a Team Lead the team's, a Department Head the department's, the Managing Director every department. The row source is not callable directly. |
| Conversion | **Conversion** = won of all leads in the filters; **win rate** = won of the decided ones (won + lost). Both are percentages with one decimal, and null (shown as a dash) when nothing is counted, never a division by zero. Won value = the deal amount of won leads. |
| Won | Only customers Sales acquired (the rule of the board): customers Support imported are not sales won. |
| CEO-wise | **Managing Director only**; anyone else gets `restricted: true` and no rows (the screen says who it is for). A CEO is an active Operations Head; the leads of a department count under every CEO whose scope covers its Sales side (`private.scope_covers`, evaluated once per CEO and department, never per lead). With several CEOs over one department the rows can add up to more than the totals, which count every lead once (the screen says so). |
| Service and package | A lead's services are its `customer_services`; a saved interest adds the status, package and price (Interested until Sales says Quoted), the same reading as `lead_interests`. Value = price x quantity (quantity 1 when empty). "Won" is the lead's stage, so a won lead's interests count as sold. |
| Follow-ups | The follow-ups of the leads (`lead_follow_ups`, since 20270713000100), per employee who owns the lead now. **Completed**: a result was written, reached or not. **Closed**: cancelled, or the lead is Won or Lost now. **Missed**: its time has passed, no result, the lead is open. **Upcoming**: not yet due. Completion rate = completed / (completed + missed). A date in the pitch history from before the follow-ups list is read as before (a later entry completes it); one date is never counted twice. The follow-up date filters narrow these entries (not the lead's "next follow-up"). |
| Lost reasons | The latest move to Lost of each lost lead in scope (`lead_stage_history`); the report always counts lost leads whatever sale status the filter says. |
| Imports | `lead_upload_batches` from a Google Sheet: with a department key, or from an employee's own sheet (since 20270713000100; "<name> (own Google Sheet)"). Manual file uploads are not listed. The Managing Director sees every import, a Department Head those of their department, everyone else gets `restricted: true`. A batch where every row was invalid has no department and is visible to the Managing Director only. The newest 50 are listed; the totals cover all that match. |
| Period | The created dates are the lead's creation date (for imports, the import's date). |

API: `GET /api/v1/pipeline/reports/:report` with `report` one of `conversion-employee`, `conversion-department`, `conversion-ceo`, `services`,
`packages`, `follow-ups`, `lost-reasons`, `sources`, `imports`, `activity`, and the board's filters as query parameters (strict: an unknown one is a 422).
Every report answers `{ report, restricted, rows, ... }`; types are in `shared/contracts.ts` (`SalesPipelineReport`).

### 2.1 Work done (`ACTIVITY`, verified: `activity_report_follow_up_reminders_test.sql`, 166)

* **Whose work:** the active people of the Sales teams that the caller sees on the Sales performance page (`private.perf_visible`): own work, the team, the department, everybody. Never Support or Accounts.
* **Period:** the day the work was done, not the day the lead was made. No dates: this month up to today. At most one year.
* **Source:** the figures of the Sales performance evaluation (`private.sp_figures`), so a number here and there is the same. Counted here, because the evaluation does not have them:
  uploads (`lead_upload_batches`), the contact history before 1 January 2027 (`lead_interactions`: a lead reached there is a lead contacted, once per lead; from that day the evaluation counts it), and demos somebody booked for a colleague to give.
* **Calls** are the answered ones: from Crocodial, or from the contact history for a person without Crocodial.
* **Demos** counts what was booked in the period, **Demos done** what was held, for who booked it, who gave it and the lead's Telecaller. The evaluation counts by the date of the demo, for who gives it.
* **Won and revenue** follow the payment that Accounts verified, less what was reversed. A sale or a demo that two people share counts for each of them and once in the totals. Support is not part of it.

## 3. Performance (measured on a scratch database, not the live one)

30,000 leads of one employee with about 60,000 pitch entries and 4,500 lost-reason rows, as the Managing Director: each report 220 to 410 ms (the follow-up
report the slowest); the import report about 4 ms. The cost is the row source (a scan of the leads with the stage computed per row, as on the board); the
reports then aggregate once. *Work done* (30 Dec 2026, scratch database): 441 employees, 20,000 leads and 20,000 contacts in 0.5 to 0.7 s. The live server is shared (4 vCPU): measure there before relying on it.

## 4. Known limits (not verified or not built)

* Not run: a real database or the live app; `test:worker`. The three-way tab (Leads list, Pipeline board, Reports) on the two pages has no browser test of
  its own: the reports view and the board view are each tested alone (`ui_sales_reports.test.mjs`, `ui_stage_board.test.mjs`).
* Reports are not on the Business Associate dashboard; the API answers them with their own scope.
* No export to CSV or PDF, no charts: tables and totals only.
* No CEO filter on the other reports and no Team Lead control on the screen (the API has `teamLeadId`).
* "Follow-up completion" does not say whether a follow-up was done on its day.
* "Work done" lists the people who are active now; the work of somebody who left is not shown.
* A service quoted before Phase 2 existed, or a lead converted before it, has no saved interest: it counts as Interested with no package.

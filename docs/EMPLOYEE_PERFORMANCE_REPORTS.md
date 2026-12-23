# Employee Performance reports

HR > **Employee Performance** (sidebar, Reports group; also in a Department HR's own dashboard) reports the performance of **Telecallers, Business Associates
and Sales Executives**, department by department. It reuses the existing modules and creates no new data: every figure is read, as the signed-in person, by
one database function from the tables that already hold it.

Migration: `supabase/migrations/20270507000100_employee_performance_reports.sql` (read-only; safe to run twice; run it **after** `20270503000100`, then
`notify pgrst, 'reload schema';`). Before it is run the code simply shows no "Employee Performance" entry.

## Screen and downloads

* Filters depend on each other: **Department** (the CRM's own departments) > **Designation** (only those the department has) > **Employee Name** (only those of that
  department and designation). "All Designations" / "All Employees" are the defaults. Period: Daily, Weekly, Monthly (Previous / Next) or a custom range, at most 93 days.
* **View Report**, **Download Individual PDF**, **Download Designation-wise PDF**, **Download Complete Department PDF**. The department PDF lists Telecaller,
  Business Associate and Sales Executive apart, each with every person's figures and totals, and the department's proposals and revenue counted once.
* Each PDF carries the Amuwa branding, employee / department / designation, the date range, the role's parameters, the figures, bar charts and the generation date. A
  PDF is drawn from the same `perf_report` answer as the screen, so it can never show more than the screen may.

## Parameters and where they come from

| Designation | Parameter | Source and rule |
| --- | --- | --- |
| Telecaller | Total Calls | Crocodial outgoing calls, by call time |
| | Total Call Duration | Crocodial talk time of connected calls |
| | Total Hot Leads | Crocodial leads whose status is **Hot** (the existing status, never "Interested"), updated in the period, each lead (phone number) once |
| | Total Demos Scheduled | Appointo demos of their leads (`croc_demo_rows`), by demo time, not cancelled; a rescheduled demo is one |
| | Total Demos Attempted | of those: completed, or the client did not attend |
| Business Associate | Total Connected Calls, Total Call Duration | Crocodial, as above |
| | Total Leads | Sales Pipeline leads assigned in the period, each once |
| | Total Demos Given | Appointo, completed demos |
| | Total Proposals Sent | Proposals, by sent date; a revised or re-sent proposal is one (latest sent revision) |
| | Total Daily Follow-ups | Sales Pipeline contact events, one per lead per day (not Crocodial follow-ups: no double count) |
| | Total Amount Proposed | Proposals, latest sent revision |
| | Total Amount Received | Accounts **VERIFIED** payments, by verification date |
| Sales Executive | Total Unique Visits | Field Visit completed visits, one per shop per day |
| | Total Shops Covered | shops visited or captured, each once |
| | Total Demos | Appointo demos of the leads they **originated** |
| | Total Proposals Sent / Amount Proposed / Amount Received | on the leads they originated |

A Sales Executive stays credited with a lead they found even when it is transferred to a Business Associate through Appointo (`field_visit_lead_routes.created_by`).
**Department revenue is never double counted:** `departments[].once` counts a proposal or payment credited to both a Business Associate and a Sales Executive once.

**Not available is not zero.** When a source cannot be read for a person (Crocodial not connected or not yet synchronised, no mapping) the figure is `null`, shown as "N/A",
left out of the totals and counted in `unavailable`.

## Demo Meeting Summary and team-wise PDF (20270608000100)

The report and every PDF list the Business Associates' demo meetings, client by client (`perf_demo_meetings`, the same people as the figures; at most 300): real date and
duration, the meeting's summary, requirements and action items, next follow-up and quotation status. No figure is taken from them. **Download Team-wise PDF** is the department
report narrowed to one team. See `DEMO_MEETING_NOTES.md`.

Together with the features of `20270526000100` below: the Weekly PDF of one employee keeps its single date-by-date page, and a Business Associate's demo meetings of that
week, when there are any, follow on their own pages. The meetings are listed by the **recorded** job role, so somebody HR only *reports as* a Business Associate gets the
figures without a meeting list (not a "none", which could be wrong). The employee list is `perf_options_all`'s; the teams come from `perf_options`, so either migration can be
run first.

## Who may read what (decided in the database, PDFs included)

Super Admin: everyone. HR: everyone (central HR) or their own department (Department HR). Operations Head: assigned departments. Department Head: their department.
Team Lead: their team's people. Any employee: their own report. Others see nothing (an empty report; the PDF answers "not found").

## Known limits

* Crocodial stores a lead's **current** status only, so "Hot leads" are the leads that are Hot now and were updated in the period.
* The screen is delivered for HR; the other roles' permissions are enforced in the database and the API (`/employee-performance/report`, `/pdf`) and need only a screen.

## Every employee, and a reporting job role (migration 20270526000100)

HR asked for the filters to start from the person. The screen now reads **Employee Name > Job Role > Department**:

* **Employee Name** lists everyone HR may see (`perf_options_all`), whatever their designation, team or department and whether or not they have any activity. A
  person with no designation is listed as "(No job role)".
* **Job Role** always offers All Job Roles, Telecaller, Business Associate and Sales Executive, whatever the department has.
* Choosing an employee fills in their recorded job role and department (the department is then shown, not chosen). HR may pick another job role to report them
  as: the report and the individual PDF are drawn for that role (`perf_report_as`, `reportAs` in the API) and **nothing is written**: the employee's designation
  stays as it is. An employee with no job role and none chosen gets "choose the Job Role", not an empty or zero report.
* Without an employee, a department (and optionally a job role) gives the combined report and the designation-wise / department PDFs, exactly as before
  (`perf_report_as` without an employee is `perf_report`, checked in `employee_performance_test.sql`).
* **Department Heads with a job role** (migration `20270609000100`) are in their department's report and PDF for HR and the Managing Director; no other reader sees
  them there.
* **Who sees whom is unchanged.** Only HR and the Super Admin get the people without a designation; every other role's list is `perf_roster`'s. (`perf_visible`
  lets a Sales Department Head see their whole department, Support included; the designation rule is what kept those people out, so it stays for them.)
* Before the migration is run the API falls back to `perf_options` / `perf_report`: the list is the people with a designation, as before, and only choosing a
  different job role for an employee answers "needs a database update".

# Sales job roles (Telecaller / Sales Executive / Business Associate), kept apart from the hierarchy

*Verified from the code and tested on a scratch database (SQL, unit and browser tests); not run on the testing or the live database.*

## Two different things

| | Stored in | Values | Decides |
| --- | --- | --- | --- |
| **Hierarchy role** (organisation) | `profiles.role` | Super Admin, Department Head, Team Lead (`TEAM_HEAD`), Team Member | management, permissions, who sees whom |
| **Operational job role** (Sales) | `profiles.sales_sub_role` for a Team Member; **`profiles.job_role`** (migration `20270602000100`) for a Team Lead or Department Head | Telecaller, Business Associate, Sales Executive | which figures a Sales person is reported on |

A Team Lead can be a Sales Executive: `job_role` is separate, so nobody is demoted or turned into a Team Member to get a job role.
The Crocodial Activity and Employee Performance screens, their filters and their PDFs list **Sales by job role**, never by Department Head / Team Lead / Team Member.
Support keeps the Designation filter (a Support person has no job role).

`private.job_role_of(role, sales_sub_role, team_division, job_role)` is the one rule both reports read:

* a Department Head, who has no team: `profiles.job_role` (since `20270615000100`; before that a head was always "Not assigned");
* not in a Sales team: none;
* a Team Member of a Sales team: derived from `sales_sub_role` exactly as before (`TELECALLER`, `BUSINESS_ASSOCIATE`, or Sales Executive when it is empty; Influencer, Visit Sales and Business Partner have none). That column still drives the dashboards (`telecaller`, `business-associate`, `sales-member`) and the Crocodial / Appointo / Field Visit routing, so it stays the source for members and can never disagree with the report;
* a Team Lead of a Sales team: `profiles.job_role`.

Reporting history is not edited: past calls, demos, leads, visits, proposals and payments stay with the person who earned them.

## Choosing the job role on screen: "Change role / team" (migration `20270615000100_job_role_choice.sql`)

*Decided by the owner on 2026-12-23. Verified by the SQL, unit, API and browser tests; not run on the testing or the live database.*

Team Members → a person → **Change role / team** has a **Job role** box next to the position. It opens on what the person works as now.

| Position after the change | Job role offers | Saved as |
| --- | --- | --- |
| Team Member of a Sales team | Sales Executive, Telecaller, Business Associate, Influencer, Visit Sales, Business Partner | the Sales role (`sales_sub_role`, `staff_change_placement`): it decides their dashboard and hand-overs, as before |
| Team Lead of a Sales team; Department Head on the Sales side, or with no side set in a department that does Sales work (a Sales team, or one team for Sales and Support together: International, Reseller) | Not assigned, Business Associate, Telecaller, Sales Executive | `profiles.job_role`, `POST /users/:id/job-role` → `public.staff_set_job_role` |
| Department Head who has a job role already, whatever teams the department has | the same list, so what HR's reports show can be changed or taken away (in the Design Studios only taken away) | the same |
| Team Member of a Support team | Support Team Member, Technical Consultant, Meta Verifier | the two Support flags ([META_VERIFIER_DEPARTMENTS.md](META_VERIFIER_DEPARTMENTS.md)) |
| Everyone else (Support Team Leads and heads, CEOs, HR, Accounts, General teams, whoever leads in Amuwa Design Studio or AI Design Studio) | no box | |

* **Who:** the Managing Director, and a CEO for people in the departments they oversee; the database decides (`staff_set_job_role`). Nobody changes their own.
* **For a Team Lead or Department Head it decides only what HR's reports list them as**, and since `20270706000100` a Sales Team Lead who has one also gets a
  Sales performance score in that role ([SALES_PERFORMANCE.md](SALES_PERFORMANCE.md), "Team Leads with a job role"). No permission, team, dashboard or hand-over changes. The change is in the
  audit log (`SALES_SUB_ROLE_SET`: before, after and the note) and the person is told (`USER_JOB_ROLE_CHANGED`, which does not reload their open dashboard).
* **A promotion keeps it.** A Team Member made Team Lead or Department Head, with this dialog or with the *Make Team Lead* / *Make Department Head* buttons,
  keeps the job role they worked as. Influencer, Visit Sales and Business Partner have no equivalent there: "Not assigned". The database does this, so the dialog
  sends a job role only when another one was chosen.
* **It is cleared where it cannot apply** (trigger `profiles_job_role`): a team outside Sales, a Department Head on the Support side, a CEO, a head who comes into a
  department without Sales. The audit log then has a `SALES_SUB_ROLE_SET` record with the job role before it and the reason. A head who stays where they are keeps
  what they were given, also by SQL.
* **The staff list** shows it for Sales Team Leads and Department Heads, and "Job role not assigned" when there is none. The heads of International and Reseller
  are not reminded.
* **HR > Employee Performance** of a department, and its PDF, also list the Department Heads who have a job role, for HR and the Managing Director only.
* **Before the migration is run** everything works as it did, promotions included: only choosing a job role for a Team Lead or Department Head answers "needs a
  database update", and a promotion does not carry the job role over yet. On a database without `profiles.job_role` the box is not shown for them.
* **Known limits:** a Team Lead or Department Head added with the *Add Team Member* form starts as "Not assigned"; choose the job role here afterwards. Team Members
  and Team Leads of International and Reseller stay "Not assigned" in HR's lists: their one team is not a Sales team, and those departments have no Sales roles.

Code: `src/lib/auth/jobRoles.ts` (what each position offers), `ChangePlacementDialog.tsx`, `StaffManagementPanel.tsx`. Tests: `job_role_choice_test.sql`,
`job_role_choice.test.ts`, `ui_staff_placement.test.mjs` and the "job role API" block of `api_integration.test.ts`.

## The update: `private.apply_sales_job_roles(telecaller_email, executive_email, department_id, expected_changes, also_business_associate_emails)`

Migration `20270602000100_sales_job_roles.sql` adds the column and this function (it changes **no data** when run; it replaces `apply_sales_team_job_roles` of `20270601000100`, which refused Team Leads).
It is for the Supabase SQL editor (service role); the app cannot call it. It refuses, changing nothing, unless both people exist, are ACTIVE, are a Team Member or Team Lead of a SALES team and are in **the same department**. Then:

* the first email becomes a **Telecaller**, the second a **Sales Executive**;
* every other ACTIVE **Team Member** of that department's Sales teams becomes a **Business Associate** (one holding Influencer, Visit Sales or Business Partner is skipped and listed);
* a Team Lead or Department Head is **never made a Team Member, never demoted, keeps every permission**: only `job_role` is written for them. The other Team Leads are listed (`notChanged`) and become Business Associates only if their email is passed in the optional last argument;
* Team Members also get the matching `sales_sub_role` (so the dashboards follow); a Team Lead's dashboard does not change;
* role, status, team, department and manager are never written; each change writes an audit record `SALES_SUB_ROLE_SET` (previous job role and sales role included); running it again changes nothing.

### Step 1: preview (changes nothing). Confirm the department and the exact people

```sql
select jsonb_pretty(private.apply_sales_job_roles('26mayuripatil@gmail.com', 'sushant.amuwa@gmail.com'));
```

Read `department` (name and id), `people` (each person: hierarchy role, team, current job role, the job role they would get, whether it changes), `notChanged`
(Team Leads and others the update does not touch), `skipped`, and `changes`. Check that it is the Whatsbox Sales department and the people you expect.
If a person you want as a Business Associate (for example Dipali Gupta) is listed under `notChanged` because she is a Team Lead, pass her email as the fifth argument in both steps.

### Step 2: apply, only after confirming. Pass the department id and the number of changes the preview showed

```sql
select jsonb_pretty(private.apply_sales_job_roles('26mayuripatil@gmail.com', 'sushant.amuwa@gmail.com', '<department id from the preview>', <changes from the preview>));
-- with a Team Lead added as a Business Associate:
-- select jsonb_pretty(private.apply_sales_job_roles('26mayuripatil@gmail.com', 'sushant.amuwa@gmail.com', '<department id>', <changes>, array['dipali@example.com']));
```

A department id that is not the two people's department, or a count that no longer matches (somebody changed in between), is refused. Run it on the testing database first, then the live one, each time with its own preview.

## Screens and filters

* **HR > Crocodial Activity:** the filter is **Job Role** (All Job Roles, Telecaller, Business Associate, Sales Executive) for Sales and for "All departments"; a Support department shows **Designation**. The Sales table is Employee Name | Department | Job Role (the hierarchy designation is the small grey line under it). A Team Lead with no job role shows "Not assigned". The API takes `jobRole` (sent only when chosen); the department and employee PDFs print the Job Role column and the "Job Role:" filter.
* **HR > Employee Performance:** unchanged screen; its roster (`private.perf_roster`, `private.perf_people`) now reads the same `job_role_of`, so a Team Lead who is a Sales Executive appears under Sales Executive.
* Before the migration is run the screens work as before (the job-role filter is sent only when chosen, and people without `jobRole` in the answer are shown as before).

## Not decided here (open questions)

* "Total Proposals Sent / Amount Proposed" count the latest **sent** revision of each quotation (`sent_at` set), not a quotation that is only FINAL
  and unsent. Say so if finalised-but-unsent quotations should count.
* A Team Member who already holds Influencer, Visit Sales or Business Partner is skipped, not overwritten.

## Call summary in the Daily report (Telecaller and Business Associate)

*Decision (no migration).* Under one Telecaller's or Business Associate's report, HR > Employee Performance shows **Total Calls, Call Duration, Incoming, Outgoing,
Customers Approached** for the period on screen (so for Daily, the day), and the individual PDF prints the same. It is read from the existing HR Crocodial
activity (`croc_hr_employee_activity`), so it uses the same call rules and the same HR permission as the Crocodial Activity page; a reader who may not read
that gets the report without the block, and an employee whose Crocodial data has not been read says so (never zeros). A Sales Executive has none.

*Definitions (a proposal, to be confirmed):* Total Calls = outgoing + incoming + missed (the role table's own "Total Calls" stays outgoing only); Customers
Approached = different phone numbers called, so ten calls to one number are one customer; Call Duration = talk time of connected calls.
*Known limit:* the department and designation-wise views and PDFs do not carry it (one employee at a time).

## Role-specific reports in HR > Crocodial Activity and Employee Performance (verified in the browser tests with sample data; not yet seen on real data)

* **View Activity** of a Sales employee who has a job role shows only that role's parameters (Telecaller, Business Associate or Sales Executive, as in
  `shared/performanceMetrics.ts`), read through the Employee Performance report (`perf_report` / `perf_report_as`). A Sales Executive gets no call
  figures and no call log; a Telecaller or Business Associate keeps the call log and follow-ups under the role figures. Support is unchanged.
* **Weekly** (one employee): `GET /employee-performance/daily` returns one row for each date plus the period's own totals (counted over the whole period,
  not added up from the days). It reuses the same report function, one read per day; no new reporting engine and no migration.
* **PDF:** the individual Weekly PDF (`/employee-performance/pdf?scope=INDIVIDUAL&layout=weekly`) is one A4 landscape page with the same table. The Sales
  department PDFs are the role-wise report (a section for each job role). Known limit: "Download All Departments Report" (no department chosen) is still
  the generic Crocodial PDF; Monthly and Custom periods show totals, not date by date.

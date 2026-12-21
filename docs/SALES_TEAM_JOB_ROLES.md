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

* not in a Sales team: none;
* a Team Member of a Sales team: derived from `sales_sub_role` exactly as before (`TELECALLER`, `BUSINESS_ASSOCIATE`, or Sales Executive when it is empty; Influencer, Visit Sales and Business Partner have none). That column still drives the dashboards (`telecaller`, `business-associate`, `sales-member`) and the Crocodial / Appointo / Field Visit routing, so it stays the source for members and can never disagree with the report;
* a Team Lead or Department Head in a Sales team: `profiles.job_role`.

Reporting history is not edited: past calls, demos, leads, visits, proposals and payments stay with the person who earned them.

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

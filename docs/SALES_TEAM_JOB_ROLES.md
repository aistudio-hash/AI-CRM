# Sales team job roles (Telecaller / Sales Executive / Business Associate)

*Verified from the code and tested on a scratch database; not run on the testing or the live database.*

## What the job role is

A Sales Team Member's job role is **`profiles.sales_sub_role`** and nothing else. The designation text shown in a screen is not the role.

| Job role | `sales_sub_role` | Dashboard (`default_dashboard`, set by the profiles trigger) |
| --- | --- | --- |
| Telecaller | `TELECALLER` | `telecaller` |
| Business Associate | `BUSINESS_ASSOCIATE` | `business-associate` |
| Sales Executive | `null` (a Team Member of a Sales team with no Sales role) | `sales-member` |

Everything reads this column: the dashboards, Crocodial / Appointo / Field Visit routing, and HR > Employee Performance (`private.perf_designation`,
`private.perf_roster`). Changing it is the whole mapping; the report's filters (Employee Name, Job Role, Department) and its three parameter sets
(`shared/performanceMetrics.ts`) already follow it. Reporting history is not edited: past calls, demos, leads, visits, proposals and payments stay with
the person who earned them.

## The update: `private.apply_sales_team_job_roles(telecaller_email, executive_email, confirm_team)`

Migration `20270601000100_sales_team_job_roles.sql` only **adds** this function (no data changes). It is for the Supabase SQL editor (service role); the app
cannot call it. It refuses, changing nothing, unless both people exist, are ACTIVE Team Members of a SALES team and are in **the same team**; then:

* the first email becomes a Telecaller, the second a Sales Executive;
* every other ACTIVE **Team Member of that same team** becomes a Business Associate (one holding Influencer, Visit Sales or Business Partner is skipped and listed);
* Team Leads, Department Heads, other teams and departments, status, manager and every permission are never touched;
* each change writes an audit record `SALES_SUB_ROLE_SET` with the previous value; running it again changes nothing.

### Step 1: preview (changes nothing). Confirm the team and the people

```sql
select jsonb_pretty(private.apply_sales_team_job_roles('26mayuripatil@gmail.com', 'sushant.amuwa@gmail.com'));
```

Read `team` (name, department, id) and `businessAssociates`. Check that it is the right team and the right people.

### Step 2: apply, only after confirming, passing the team id from the preview

```sql
select jsonb_pretty(private.apply_sales_team_job_roles('26mayuripatil@gmail.com', 'sushant.amuwa@gmail.com', '<team id from the preview>'));
```

A team id that is not the two people's team is refused. Run on the testing database first, then the live one, each time with its own preview.

## Not decided here (open questions)

* "Total Proposals Sent / Amount Proposed" count the latest **sent** revision of each quotation (`sent_at` set), not a quotation that is only FINAL
  and unsent. Say so if finalised-but-unsent quotations should count.
* The existing Telecaller or other Business Associates of the team are overwritten only between TELECALLER and BUSINESS_ASSOCIATE; the other Sales
  roles are kept.

## Call summary in the Daily report (Telecaller and Business Associate)

*Decision (no migration).* Under one Telecaller's or Business Associate's report, HR > Employee Performance shows **Total Calls, Call Duration, Incoming, Outgoing,
Customers Approached** for the period on screen (so for Daily, the day), and the individual PDF prints the same. It is read from the existing HR Crocodial
activity (`croc_hr_employee_activity`), so it uses the same call rules and the same HR permission as the Crocodial Activity page; a reader who may not read
that gets the report without the block, and an employee whose Crocodial data has not been read says so (never zeros). A Sales Executive has none.

*Definitions (a proposal, to be confirmed):* Total Calls = outgoing + incoming + missed (the role table's own "Total Calls" stays outgoing only); Customers
Approached = different phone numbers called, so ten calls to one number are one customer; Call Duration = talk time of connected calls.
*Known limit:* the department and designation-wise views and PDFs do not carry it (one employee at a time).

# The job role in "Change role / team": design

Status: approved by the owner on 2026-12-23. One pull request straight into `main` (the owner asked for that, so the change is live at once), then the same
change into `staging`. Calls marked **(my call)** were not decided by the owner. Changed after the final review, the same day: International, Reseller and Amuwa
Design Studio, a job role a head already has, promotions before the migration is run, the note, and the audit record of a job role that a move takes away.

## 1. Why

HR's Crocodial Activity lists Sales people by **job role** (Business Associate, Telecaller, Sales Executive). Team Leads and Department Heads show
"Not assigned" there, and nobody can change that on screen:

- **Team Leads:** `profiles.job_role` exists since `20270602000100`, but only an SQL function writes it.
- **Department Heads:** always "Not assigned", even with a job role saved. The rule (`private.job_role_of`) reads the side from the person's team, and a
  Department Head has no team.
- **After a promotion:** a Business Associate made Team Lead loses the job role, because a Team Member's job role is their Sales role
  (`sales_sub_role`), which the profile drops when they stop being a Team Member.

## 2. What the owner gets

The Managing Director (and a CEO, in their own departments) chooses the job role in the dialog they already use:

```
Change role / team · <name>
Now: Team Lead · Not assigned · Sales · D Talk Corporation

New role *   [ Team Lead            v ]
Team *       [ Sales                v ]
Job role     [ Business Associate   v ]   (new)
Note         [                        ]
```

| Position after the change | Job role offers |
| --- | --- |
| Team Member of a Sales team | Sales Executive, Telecaller, Business Associate, Influencer, Visit Sales, Business Partner (the old "Sales role" box, same meaning) |
| Team Lead of a Sales team; Department Head on the Sales side, or with no side set in a department that does Sales work: it has a Sales team, or one team for Sales and Support together (International, Reseller) **(my call for those two)** | Not assigned, Business Associate, Telecaller, Sales Executive |
| Department Head who has a job role already, whatever teams the department has | the same list: HR's reports show it, so it must be possible to change it or take it away (in the Design Studios only to take it away) |
| Team Member of a Support team | Support Team Member, Technical Consultant, Meta Verifier (the last two move here from "New role") |
| Anyone else (Support Team Leads and heads, HR, Accounts, General teams, whoever leads in the Design Studios) | no box |

- The box opens on the person's current job role. **Every promotion keeps it**, also the "Make Team Lead" and "Make Department Head" buttons of the
  staff list **(my call: otherwise those buttons would bring "Not assigned" back)**.
- The staff list shows the job role of Sales Team Leads and Department Heads, and "Job role not assigned" when there is none (the heads of International and
  Reseller are not reminded: their people do Sales and Support in one).
- Each change is in the audit log with the note, and the person is told. A job role that a move takes away is in the audit log too.
- HR's Employee Performance report of a department, and its PDF, also list the Department Heads who have a job role.

## 3. What does not change

- For Team Leads and Department Heads the job role decides only which figures HR reports them on. Their position, access and dashboard stay, and they
  receive no demos or hand-overs (those go to Team Members with the Business Associate Sales role).
- For Team Members the box is the old Sales role: it still decides their dashboard and hand-overs.
- Who may use the dialog: the Managing Director, and a CEO for people in departments they oversee. Nobody else.
- No data is changed by the migration. The owner's own SQL of 2026-12-23 makes today's unassigned Sales leads and heads Business Associates.

## 4. Approaches

| | How | Verdict |
| --- | --- | --- |
| **A. A Job role box next to the position** | the position (`profiles.role`) and the job role stay two choices, as the database keeps them | **chosen** |
| B. One list with every combination ("Team Lead: Business Associate", ...) | 3 positions × up to 6 job roles in one list | too long, and it hides that access follows the position only |
| C. A new hierarchy role for Business Associate | a new `app_role` value | would change permissions and dozens of rules to fix a label |

In the database **(my call)**: a small function of its own, `staff_set_job_role`, instead of a new argument on `staff_change_placement`. That function moves
people, reports and customers; it stays untouched, and the old code keeps working with the new database and the other way round.

## 5. The parts

- **Database** (one migration, `20270609000100_job_role_choice.sql`; the numbers before it are taken on `staging` and by an open pull request):
  - `private.job_role_of`: a Department Head without a team is read from `profiles.job_role`;
  - `private.department_has_sales`: a Sales team, or one team for Sales and Support. Not the Design Studios (Amuwa Design Studio still has an old Sales team);
  - a trigger on `profiles` keeps `job_role` truthful, as the existing triggers do for `sales_sub_role` and the Support flags: a Team Member who becomes a
    Team Lead or Department Head keeps the job role they worked as; it is cleared where it cannot apply (a team outside Sales, a head on the Support side, a CEO,
    a head who comes into a department without Sales), and the audit log says so;
  - `public.staff_set_job_role(profile, job role, note)`: Managing Director or CEO in scope; only an active Sales Team Lead or Department Head, but one that a
    head has already can always be changed or taken away; audited (`SALES_SUB_ROLE_SET`, before, after and the note); saving the same value again does nothing.
    The person is told with a type of its own (`USER_JOB_ROLE_CHANGED`): `ROLE_CHANGED` would reload their open dashboard and say it was updated, and it is
    not **(my call)**;
  - `private.perf_roster`: Department Heads with a job role, for HR and the Managing Director only **(my call: every other reader sees exactly what they saw)**.
- **API:** `POST /users/:id/job-role` `{ role, note? }`. The staff list carries `jobRole`; on a database without the column the list works as before.
- **Screen:** the box, the "Now" line and the staff list. The box is hidden for leads and heads when the database has no job roles yet.

## 6. Failure cases

| Case | What happens |
| --- | --- |
| The code is live, the migration is not run yet | everything works as today, promotions too (they do not carry the job role over yet); choosing a job role for a lead or head answers "This feature needs a database update that has not been applied yet" |
| The position is saved, the job role is refused | the dialog says so, stays open and the list reloads (as for the Support positions today) |
| Double click, retry | the second save finds the same value: no second audit record or message |
| A promotion through the dialog | the box opens on what the database keeps by itself, so nothing more is sent; another choice is sent after the placement |
| A move that ends the job role (Support, CEO, a department without Sales) | the database takes it away and writes it to the audit log |
| The person was moved to Support meanwhile | the database refuses: only Sales people have a job role |

# Sales performance evaluation

Status marks: **verified** (seen running in the test named), **decision**, **known limit**. The rules, the owner's decisions and the seven stages:
[SALES_PERFORMANCE_PLAN.md](SALES_PERFORMANCE_PLAN.md) (approved 24 Dec 2026).

## Stage 1: the foundation (migration `20270618000100_sales_performance_foundation.sql`, database only)

Nothing a user can see changes, and there is no API route or screen yet. **The recording starts on the day the migration is run.** It needs
`20270617000100_sales_demo_targets.sql` first, is safe to run twice, and changes no payment, invoice, incentive or lead.

### What it adds

| Object | Holds |
| --- | --- |
| `sales_motivation_targets` | now also a weekly value, an optional department and two metrics (`LEADS_CONTACTED`, `LEADS_PITCHED`). A department's number wins over the role's, separately for day, week and month (`private.sp_target`) |
| `sales_performance_policies` | the six weights (15, 10, 15, 10, 25, 25; always 100 together), the rating limits (90, 75, 60, 40), the least points that must apply for a rating (50). One row per period of validity |
| `sales_performance_credits` | a **ledger**: one row when a payment of a sale is verified, one negative row when it is reversed. Both people on the same row (closer and Telecaller) |
| `lead_owner_history` | who a Sales lead was assigned to, by whom and when |

### Rules (verified, `sales_performance_foundation_test.sql`)

* **One number everywhere.** The motivation progress, reminders and summaries read the same target as the score will. The existing "Targets" settings show and change the
  role's daily and monthly numbers as before; a change there keeps the weekly number.
* **History.** A change starts today. Earlier days keep the old target, weights and limits. Saving the same numbers again adds nothing.
* **The closer** is the person of `private.business_ledger()`: who submitted the sale to Accounts, never the lead's current owner. The test compares every payment the other
  suites create with that ledger: the same customer, amount, division, department and person, and the same total.
* **The Telecaller** is `ba_contacts.telecaller_id` of the lead on the day the payment is verified.
* **Credit does not move.** A new lead owner, or a transfer of the employee, changes nothing that was recorded. The database refuses an edit of a credit; only an empty closer may be
  filled in, by the first request to Accounts.
* **A reversal** is a negative row on the day it is reversed, for the same people. The day is the India day.
* **A payment that is deleted** (with its customer, or by hand in the SQL editor) takes its credit with it. Accounts can only reverse a payment, never delete it.
* **Not a sale:** add-ons, renewals and additional invoices are not recorded. A customer Support acquired is recorded with division `SUPPORT`, and will not count for Sales.
* **Payments come first.** If a credit cannot be written, the payment is still verified and the failure is in the audit log (`SP_ERROR`). `private.sp_credits_sync()` fills it in.

### Who may do what

`sales_performance_settings_get`, `sales_performance_policy_set`, `sales_performance_target_set` and `sales_performance_target_end` refuse everyone but the Managing Director.
Every change is in the audit log (`SP_POLICY_SET`, `SP_TARGET_SET`, `SP_TARGET_ENDED`). The tables have row-level security and no grant to any user role.

### What the migration fills in for the past (`origin`)

| Value | Meaning |
| --- | --- |
| `LIVE` | recorded when it happened |
| `BACKFILL` (credits) | an older payment, with the team, department and Telecaller the people have **now**, not then. A reversal gets its day from the audit log |
| `AUDIT` (owners) | from the audit log of the reassignments |
| `ASSUMED` (owners) | no record of a move: today's owner since the lead was created |

### Performance (measured on a scratch database, not the live one)

An upload of 2,000 leads: 2.1 to 2.4 s without the trigger, 2.1 to 2.2 s with it. A verified payment: about 1.5 ms more. The one-time fill: 40,000 leads with 438,000 audit rows
1.5 s, 21,000 payments 3 s.

### Known limits

* If Accounts later moves a sale between Sales and Support (revenue attribution), a credit that is already recorded keeps its division until the stage 4 migration is run; from then on it moves along.
* A field Sales Executive who found a lead that a Business Associate closed gets no sale credit: the owner's decision names the closer and the Telecaller.
* Not run: the live or the testing database.

## Stage 2: the calculation (migration `20270619000100_sales_performance_score.sql`, database only)

Read functions and indexes. It stores nothing, changes no existing function, and there is still no API route or screen. It needs stage 1 first and is safe to run twice.

| Function | Answers |
| --- | --- |
| `sales_performance_get(person, kind, day, from, to)` | one person's figures, categories, score, rating, and the period before |
| `sales_performance_list(kind, day, from, to, department, team, role, sort, page, page size)` | the people the caller may see, with totals and one line per team |

`kind` is `DAY`, `WEEK` (Monday to Sunday), `MONTH` or `CUSTOM` (at most 93 days), always India time. A period in the future is refused. A period that is not over is measured up to
today against the target up to today; `fullTarget` is the whole period's.

### How each figure is counted (verified, `sales_performance_score_test.sql`)

| Figure | Counted |
| --- | --- |
| Leads contacted (from 1 January 2027 also the contact history, last section) | different leads, by phone number, with an answered Crocodial call to a lead, a contact, conversation or pitch written down, a completed visit or a completed demo. **By the day it was recorded**: a date typed in by hand moves nothing |
| Successful conversations | of those, the leads with a call as long as the motivation setting asks (60 s) or a conversation, client response, visit or demo recorded |
| Interested / not interested | of the leads contacted, what the lead says **now** |
| Follow-ups due (from 1 January 2027 the follow-ups list, last section) | planned in Crocodial or on a pitch, for a day of the period, unless the lead was won or lost before. They belong to who planned them, or to who has the lead on that day |
| Completed / on time / overdue | done at all / done by the end of the due day / past and not done |
| Demos | completed only with a decision maker present and nobody missing. Cancelled apart; missed = nobody came, or never closed. A Telecaller has the demos of the leads they handed over |
| Quotations | sent once, on the day of the first sending, for the sender. A draft is not sent; a revision is no second quotation and brings its value |
| Conversions | +1 when the first payment that stands is verified, -1 when the last one is reversed. Parts of one sale are one conversion |
| Amounts, kept apart | quotation value, approved (sent to Accounts and not returned), verified (order value of the conversions), collected, reversed, and collected less reversed (`verifiedRevenue`, the one that is scored) |
| Conversion rate | won, as a share of all leads assigned, contacted or won in the period |

Calls are `null`, not 0, for somebody whose Crocodial data cannot be read.

### Targets and score

* **Targets** are built day by day: working days only, less approved leave (half a day: half), not before the person joined. A month without leave asks for exactly the monthly number.
* **A category** gives weight x reached / target, never more than the weight and never less than 0. Pitches and quotations share their category; one of them without a target leaves it to the other.
* **Follow-ups:** never more is asked for than was due. A Telecaller without a lead target is measured by calls against the call target.
* **What does not apply** is left out and the rest is scaled to 100: no target, nothing due, a day off, or Crocodial not readable (`reason`). `coverage` says how many of the 100 points
  apply; under 50 there is a number but the rating is `NOT_ENOUGH_DATA`.
* **A daily report** measures what has a daily target by that day, and the rest, always conversions and revenue, by the month so far (`basis: MONTH_TO_DATE`). It is compared with the working day before.
* **Both are credited, a total counts once.** The closer and the Telecaller each have the whole sale. A department's or team's total takes each sale once, by the team the two were in when the
  payment was verified, so somebody who moves neither takes a sale away nor brings one along.
* The weights and limits are the ones in force at the end of the period. The unrounded score decides the rating.

### Who sees what

The rule of the Employee Performance report (`private.perf_visible`): an employee themselves, a Team Lead their people, a Department Head the department, a CEO the departments they manage,
HR and the Managing Director everybody. Anybody else gets "not found", also for a person who does not exist. Support, Influencer and Visit Sales are not evaluated.
A Team Lead is evaluated only with a job role (since `20270706000100`, last section).

### Performance (measured on a scratch database, not the live one)

107 people, 300,000 calls, 50,000 leads contacted and 1,000 sales in the month: the whole company's month 2.5 s, one person 0.2 to 0.3 s. Stage 4 stores closed periods, so they are not calculated again.

### Known limits

* Interested, not interested and the agreed amounts are read as they are now: in a period without a stored report (stage 4), those side figures can still change. The score does not use them.
* An event recorded late, and an approved leave or a lead contacted entered later, changes an earlier period for the same reason.
* A payment recorded before stage 1 has the team and Telecaller of the day the stage 1 migration was run (see "What the migration fills in").
* Not run: the live or the testing database. The Crocodial figures were tested with made-up calls.

## Stage 3: the settings screen (no migration)

Super Admin dashboard, Management, Automations, tab **Sales performance settings** (called *Sales performance* until stage 6, which uses that name for the scores). It uses the functions of stage 1, so migration `20270618000100` must have been run; before that the page says
that the settings are not set up yet, and nothing else changes.

| Part | What the Managing Director does there |
| --- | --- |
| Targets | choose a Sales role and "All departments" or one department, and fill in per day, per week, per month (one is enough). An empty department field shows the general number it follows. Remove ends a target |
| "Up to N of 100 points can count" | which categories have a target for that role, and a warning when so few apply that nobody would get a rating (**decision**: shown because an empty target silently leaves a category out) |
| Weights and ratings | the six weights with their total (it can only be saved at 100), the four rating limits, the least points that must apply. Saving asks first: the new numbers also rate the current week and month |
| History | earlier weights, limits and targets, with their dates and who set them |

| Route | Function |
| --- | --- |
| `GET /sales-performance/settings` (`?history=true`) | `sales_performance_settings_get` |
| `PATCH /sales-performance/settings` (weights, ratings, minCoverage, all three) | `sales_performance_policy_set` |
| `POST /sales-performance/targets` (salesRole, metric, departmentId or null, daily, weekly, monthly) | `sales_performance_target_set` |
| `POST /sales-performance/targets/:id/end` | `sales_performance_target_end` |

Every answer is the whole settings object as it is after the change. The database refuses everybody but the Managing Director (**verified** through the API for a Department Head, a
Team Lead, an employee, a Support member and a Technical Consultant; `api_integration.test.ts`). The screen: `ui_sales_performance_settings.test.mjs`, desktop and phone width.

* **Set elsewhere, on purpose:** the Telecaller call target (Telecaller targets) and the demo targets of Business Associates for a department, team or person (Telecaller Performance, Demo targets).
* **Known limit:** the "points that can count" line looks at the targets of this screen. It cannot see a demo target set for one team or person, and counts a Telecaller's lead contact as if a call
  target exists.
* Two metrics of the motivation system (successful calls, qualified leads) are not part of the score and stay in the Sales motivation settings.

## Stage 4: stored reports, history and corrections (migration `20270629000100_sales_performance_reports.sql`, database and the 5-minute run)

Nothing a user can see changes yet: the screens are stages 5 and 6. It needs `20270619000100` first, is safe to run twice, and **the first reports are of the day it is run**
(the week and the month that day belongs to are stored whole when they are over). No message is sent to anybody, and it does not depend on the Sales motivation switch.

### When a report is stored

The 5-minute scheduled run (`server/automations/salesPerformance.ts`, called in `/internal/attendance/reminders`) calls `sales_performance_reports_run`, service role only:

| Report | Stored | For |
| --- | --- | --- |
| Day | the next morning from 6:00 (India) | every working day; a Sunday or office holiday has none |
| Week, Monday to Sunday | Monday from 6:00 | everybody with a scored Sales role at that moment |
| Month | the 1st from 6:00 | the same |

* 6:00, not midnight (**decision**): the calls of the evening are still being synchronised at midnight.
* At most 40 people a call, no new period after 2 seconds, at most 5 calls or about 6 seconds a run. What is left is done 5 minutes later. If the scheduled run was down, everything since is caught up,
  the oldest first (**verified**).
* One report per person and period, whatever runs twice (unique key, and one run at a time).
* If one person's report cannot be calculated, the others are stored; the person is noted in `sales_performance_runs.failed` and in the audit log (`SP_ERROR`) and not tried again.
  Reading that person's period then calculates it.

### What is stored, and what can change it

`sales_performance_reports`: the figures, each category with its target, weight and points, the weights and rating limits, the score, and the role, department and team **with their names of that time**.
New targets, new weights, a renamed department, a transfer, a promotion or somebody leaving change no stored report (**verified**). The table refuses every edit, also from the database's own functions;
nobody has a grant on it.

**Correction** (`sales_performance_report_correct`, Managing Director only): the report is calculated again from what the CRM knows now, for example after a leave that was approved late, with the targets and
weights that were in force in the period. It needs a reason, can be previewed, and makes a new version; the old one stays readable. Nobody can type in a figure or a score. Refused when nothing would
change, and when the person has another role, department or team by now or has left (**known limit**: the calculation reads those as they are today, so the result would be wrong). Audit: `SP_REPORT_CORRECTED`.

**A sale that Accounts moves between Sales and Support** (`set_order_attribution`) now moves its credit at once, so open periods and totals are right. A report that is already stored keeps the sale until it is
corrected. A payment that is reversed is deducted in the month of the reversal (the owner's decision), so it needs no correction.

### Reading

| Function | Answers |
| --- | --- |
| `sales_performance_get` | as in stage 2; a stored period is answered from the report, with `report` (id, version, correction). A range of one's own choice is always calculated |
| `sales_performance_list` | as in stage 2; `stored` says that the period is answered from its reports, `failed` how many are missing. Departments, teams and roles are those of that time |
| `sales_performance_history` | a person's stored days, weeks or months, the newest first |
| `sales_performance_report_get` | one report, also an old version, with the list of versions |

Who sees what is the rule of stage 2, and in addition: whoever may see the department a report was made in may read that report after the person has moved, but nothing from after the move. A Team Lead sees
the earlier reports of the people they lead today. There is no API route yet; stages 5 and 6 add them with their screens.

### Performance (measured on a scratch database, not the live one)

A run with nothing to do: 1 ms. With 7 scored people and 300,000 calls, one period takes about 0.3 to 0.8 s; the time limit kept every catch-up call at 1.7 to 2.4 s.

### Known limits

* The totals of a list (conversions, revenue) come from the payment credits, not from the stored reports, so that a sale is counted once. After a sale is moved to Support they differ from the
  stored reports of that period until those are corrected.
* Somebody who left, or lost the Sales role, before a week or month was over has their daily reports, but none for that week or month.
* Running an older sales performance migration again afterwards brings back its older functions: run this one again after it.
* Not run: the live or the testing database.

## Stage 5: My performance (no migration)

Every person who is evaluated sees their own score. **Decision:** the page names nobody in its requests, so there is no id to change; the database answers for who is signed in.

| Who | Where |
| --- | --- |
| Business Associate, Sales Executive | menu, Me, **My performance** |
| Telecaller | menu, Me, **My performance**: tab *My score*; the calls against the call target (My Call Performance) are its second tab, *My calls*, and the old `call-performance` address still opens them |
| Business Partner | their page has no dashboard yet; the score stands under that notice (**decision**: an evaluated person must be able to see it). Influencer and Visit Sales are not evaluated and see the notice only |

What it shows: today, this week and this month at a glance; earlier periods and other dates (at most 93 days); the score, its rating, activity and result, and how many of the 100 points apply; each part
with its target until today, the achievement in percent and the target of the whole period, or why the part is left out; follow-ups pending and overdue; the conversion funnel; six amounts, each on its own
(quoted, sent to Accounts, verified sales, payments, reversals, verified revenue); the last 12 stored periods as a chart and a table; and every figure beside the period before.

| Route | Function | Query |
| --- | --- | --- |
| `GET /sales-performance/me` | `sales_performance_get` | `kind` DAY, WEEK, MONTH (default) or CUSTOM; `day` (any day of the period, today when left out); `from` and `to` for CUSTOM |
| `GET /sales-performance/me/history` | `sales_performance_history` | `kind` DAY, WEEK or MONTH, `page`, `pageSize` (at most 60) |

* **Before the migrations are run:** without `20270619000100` the page says that the score is not set up yet; with it but without `20270629000100` everything works except the chart, which says that
  reports are not stored yet (the history answers `null`).
* A period that is over is the stored report; a corrected one says when, by whom and why.
* **A running week or month stands beside the whole of the one before** in the table of figures, and the page says so. The score is not distorted: it is measured against the target until today.
* The funnel counts what happened in the days shown, not one group of leads followed to the end: a later step can be larger than an earlier one, and the page says so.
* **Verified**: `my_performance.test.ts`, `ui_my_sales_performance.test.mjs` (desktop and phone width, with a fake API), `api_integration.test.ts` (each of the four roles reads their own; somebody else's id
  is refused; a Team Lead and a Support member get no score; a colleague's stored report is not in one's history).
* Cost: three reports and one history when the page opens (0.2 to 0.8 s each on a scratch database). There is no timer; *Refresh* reads them again.
* **Known limit:** a Business Partner has little recorded activity in the CRM today, so their score will mostly read "Not enough data".

## Stage 6: Sales performance for the managers (migration `20270630000100_sales_performance_managers.sql`)

One screen for everybody who answers for Sales people. The database decides whose scores it holds; the same page shows a Team Lead one team and the Managing Director the company.

| Who | Where | Whose scores |
| --- | --- | --- |
| Team Lead (Sales) | Team, **Sales performance** | their own team |
| Department Head and CEO (Sales) | Team, **Sales performance** | the department; for a CEO every Sales department they manage |
| Managing Director | Money and reports, **Sales performance** | everybody |
| HR | Reports, **Sales Performance** | everybody |
| Department HR | Reports, **Sales Performance** | their department |

Employees keep *My performance* (stage 5). Accounts, Support and clients have no such page, and the database gives them nobody. The International and Reseller departments are not evaluated and have no page.

### What it shows

* **Period**: day, week, month or other dates (at most 93 days), earlier ones with the arrows. A period that is over shows its stored reports ("Final reports").
* **People**: average score, how many are below a target, customers won and verified revenue; then each person with score, rating, activity and result, follow-ups done of those due and overdue, demos booked and
  completed, customers, conversion rate, verified revenue, and what is below target in words. Filters by department, team, role and rating; six orders; 25 a page.
* **Compare**: departments, teams and roles side by side, with how many of their people reach the target of each part. A name opens its people.
* **Targets**: the targets, points and rating limits in force today, read only. The Managing Director changes them under Automations, Sales performance settings (stage 3).
* **One person**: the whole report of stage 5 with its history, and for a stored report its versions. Only the Managing Director sees *Calculate again*: it shows what would change, asks for a reason, and stores a
  new version (the rules of stage 4). There is no field for a score or a figure anywhere.

**Decision: "below target"** means that a part of the score that applies has a target above 0 and the person has not reached it. In a running period it is the target until today. A part that does not apply is not below target.

**Decision: a sale that two people share** counts for each of them, in each of their teams and roles, and once in the total (the owner's rule of stage 2). The lines of a comparison can therefore add up to more than the total; the page says so.

### API and database

| Route | Function |
| --- | --- |
| `GET /sales-performance/overview` | `sales_performance_overview(kind, day, from, to, department, team, role, sort, page, page size, show)` (new) |
| `GET /sales-performance/targets` | `sales_performance_targets()` (new); refused for anybody without people to answer for |
| `GET /sales-performance/people/:id`, `/people/:id/history` | `sales_performance_get`, `sales_performance_history` |
| `GET /sales-performance/reports/:id` | `sales_performance_report_get` |
| `POST /sales-performance/reports/:id/correct` | `sales_performance_report_correct`; the body is `{ "preview": true }` or `{ "reason": "..." }` and nothing else (422) |

* Somebody outside one's scope and somebody who does not exist get the same answer: not found. A department or team outside the scope gives an empty list.
* `sales_performance_overview` replaces `sales_performance_list` of stage 4, which no screen used. It has a new name so that running an older migration again cannot leave two functions that PostgREST cannot tell apart.
* **Before the migration is run** the page says that the reports are not set up yet; everything else in the CRM works as before. It needs `20270619000100` and `20270629000100` first and stops with a message without them.
* **Verified**: `sales_performance_managers_test.sql` (each role and its refusals; the overview gives the same people, scores and totals as the list it replaces), `api_integration.test.ts`, `team_performance.test.ts`,
  `ui_team_sales_performance.test.mjs` (desktop and phone width, with a fake API), and the menu tests.

### Performance (measured on a scratch database, not the live one)

107 people, a running month: 2.1 to 2.9 s, the same as the list it replaces; a period that is over reads its stored reports and is faster. The page asks once for People and Compare together and has no timer.

### Known limits

* A running month of the whole company is calculated anew for every filter, order or page.
* Not run: the live or the testing database.

## Stage 7: motivation notices about the score (migration `20270701000100_sales_performance_notices.sql`, the 5-minute run)

The notices the owner's list asked for and the motivation system did not have. They go to the person themselves, in the Notification Center and as a push, through `private.sm_emit` like every other
motivation notice, so the rules of [SALES_MOTIVATION.md](SALES_MOTIVATION.md) apply: the main switch, the quiet hours, the push switch, only Sales people. **No points, and nothing touches salary, wallet or incentives.**

| Notice | When | Says |
| --- | --- | --- |
| **Close to your monthly target** | 80% of a monthly target | "4 customers won this month, 80% of your target of 5. Almost there!" |
| **Monthly target reached** | 100% | "Congratulations! 5 customers won this month: you reached your target of 5." |
| **Your best week so far** / **Your best month so far** | The score of the week or month that ended is higher than every earlier one | the score, and of how many weeks or months it is the best |
| **Better than the week before** | At least 1 point more than the week before, and not already the best | both scores |

* **Monthly targets** (decision): leads contacted, follow-ups, demos, leads pitched, quotations and customers won, for whoever has a monthly number (department before role). The number is the one that was set,
  also when it began in the middle of the month: the score asks for less then, but nobody is congratulated early. Each person is looked at at most once an hour and gets one notice each time, 100% before 80%.
  Each notice comes once per person, target and month.
* **Left out on purpose:** revenue (it has its own 50%, 80% and 100% notices since stage 2 of the motivation system), and the monthly demo number of a Business Associate who has a demo target of their own (daily).
* **The score** (decision) is read from the stored report, never calculated again. It is compared with reports in force, with a rating, made in the same Sales role. A best needs 3 earlier weeks or 2 earlier
  months, and must be higher, not equal. **A lower score is never mentioned**, and no colleague's number is ever shown.
* The score notices come from 11:00, after the weekly summary and the morning message, until 3 days after the period ended, with the switch "Morning message, daily reminder, weekly and monthly summaries, best
  score and better week". A report corrected afterwards sends nothing new.
* **The daily limit:** somebody who already had as many notices as allowed that day is looked at again the next day; the notice is not lost.
* `public.sales_performance_notices_run(p_now, p_limit)`, `service_role` only, at most 100 people a run; the next run goes on. `sales_performance_notice_checks` keeps what was looked at (no user can read it). One
  person's failure goes to the audit log (`SP_ERROR`) and stops nobody else; the target check tries that person again the next day.
* **Before the migration is run** the 5-minute run answers `MIGRATION_NOT_RUN` for this step and does everything else. The migration needs `20270617000100` and `20270629000100` first, and stops with a message without them.
* **Verified**: `sales_performance_notices_test.sql` (157, 44 checks) and a block in `api_integration.test.ts`.

### Performance (measured on a scratch database, not the live one)

100 people: 1.5 to 1.9 s once an hour (one calculation for all of them); 6 ms for the runs in between.

### Known limits

* Daily and weekly numbers of these six parts have no 80% notice of their own (calls and daily demos have theirs since the motivation stages). The evening reminder tells what is open today.
* The monthly revenue notices use the deal amount when a customer is won; the score uses the payments that Accounts verified. The two can differ.
* Follow-ups that stayed open from earlier days have no notice of their own: the evening reminder counts those of today, My performance shows all overdue ones.
* The first "better" notice needs two stored weeks, the first "best" four weeks or three months after the reports of stage 4 begin.
* Not run: the live or the testing database.

## The report for HR (migration `20270704000100_sales_performance_hr_report.sql`, the 5-minute run)

The owner asked (28 Dec 2026) that the report goes to HR by itself. Until then HR had to open the Sales performance screen.

* **What:** a notice with the report in short: how many people, the average score, how many have each rating, the three highest (rated Good or better), who needs attention (Needs improvement or Requires
  attention, at most 10 names), how many have not enough data. Opening it shows HR's Sales performance page on that week or month, with every person and every figure.
* **When (decision):** the **weekly** report (Monday to Sunday) and the **monthly** report, on the first working day after the period, from 10:00 to 20:00 India time, after all its reports are stored. No daily one.
  A report is sent up to 7 days after its period ended (somebody who joins HR in those days gets it too); older ones are not sent afterwards.
* **To whom:** everybody in the HR department except a Recruiter and the Operations Head, about all Sales people; a department's own HR (Department HR) about their department only. The same people and the same scope as on the
  screen (**verified** against `private.perf_visible`). A department without Sales people gets nothing.
* **Push:** also on the devices where the person turned notifications on (kind `HR_REPORT`). It has the numbers only, **no employee's name**, because it shows on a locked phone. Tapping it opens the same page.
* **Once:** `sales_performance_hr_sends` holds one row per person and report (no user can read it). A failure goes to the audit log (`SP_ERROR`, job `HR_REPORT`) and is tried again the next day. A report the Managing Director corrects
  later is not sent again; the screen shows the corrected one.
* It does not depend on the Sales Motivation switch, its quiet hours or its daily limit. No e-mail or WhatsApp is sent: the scores stay inside the CRM.
* `public.sales_performance_hr_report_run(p_now)`, `service_role` only. **Before the migration is run** this step answers `MIGRATION_NOT_RUN` and everything else works as before.
* The totals of customers won and revenue are not in the notice: a sale that two people share would count twice there. The screen counts it once.
* **Verified:** `sales_performance_hr_report_test.sql` (158, 24 checks), `api_integration.test.ts`, `notification_open.test.ts`, `sales_motivation_push_open.test.ts` (the service worker) and `ui_team_sales_performance.test.mjs`.
* **Not run:** the live or the testing database; a real push on a device.

## Team Leads with a job role (migration `20270706000100_sales_performance_team_leads.sql`)

Only Team Members were scored. A Team Lead who sells as well was missing from the page, also after they were given the job role Sales Executive (reported on 28 Dec 2026).

* **Who (decision, to be confirmed by the owner with the release):** a Team Lead of a Sales team whose job role (`profiles.job_role`: *Team Members*, *Change role / team*) is Sales Executive, Business Associate or
  Telecaller is scored in that role, with that role's targets. Without a job role: no score, as before. Never a Department Head, a CEO or a Support Team Lead.
* **On what:** their own work only, never their team's. A follow-up they plan on a member's lead stays the member's.
* **Nothing changes for the others.** Every figure of the Team Members is the same, and so are the sales of a department and of the company: a Team Lead's sale was in them already. The averages and the number of
  people do include the Team Lead now, also for the team they lead.
* **Who sees it:** as in "Who sees what": the Team Lead themselves (in Team, Sales performance, with their team), the Department Head, CEO, HR and the Managing Director. Not their team members and not another Team Lead.
* **A Team Member who is made Team Lead** keeps their job role (`20270615000100`), and so their score. Choose *Not assigned* for a Team Lead who should not be scored.
* **Stored reports:** a period that is already stored stays as it is, without the Team Lead. Every period stored after the migration has them, and so has the report for HR.
* **Not changed:** the role, permissions and dashboard of a Team Lead; motivation points and notices, which stay for Team Members (`private.sm_role_of`). The score reads `private.sp_role_of`.
* **Known limits:** without targets for the role the rating is "Not enough data"; a Team Lead has no *My performance* page of their own.
* **Before the migration is run** everything works as before.
* **Verified:** `sales_performance_team_leads_test.sql` (159, 31 checks; the Team Members' figures are compared with the functions as they were). **Not run:** the live or the testing database.

## Contact history and follow-ups (migration `20270715000100_score_contact_history_follow_ups.sql`)

Owner's decision of 30 Dec 2026: what is written in the contact history of a lead and closed in its follow-ups list counts in the score, **from 1 January 2027** (`private.sp_records_from()`).

| | Before | From 1 January 2027 |
| --- | --- | --- |
| Contact history (`lead_interactions`) | not counted | Connected, Replied and Met: the lead is contacted, and a successful conversation. Any other result: not |
| Follow-ups | Crocodial, and the dates on pitches | Crocodial, and the follow-ups list of the lead (`lead_follow_ups`), which has the dates of pitches too |

* **Contacts:** for who wrote it, on the day it was written (nobody can type that day). One lead and phone number counts once in a period, whatever else reached it. A call typed in is no call of the call target.
* **A follow-up** is asked for on the day of its date. **Done:** a result was written, also when nobody answered; **on time:** by the end of that day. **Missed:** its time passed without a result.
  Not asked for: a cancelled one, and an open one of a lead that was lost, won or sent to Accounts by the end of that day.
* **Whose:** as before: who planned it, unless the lead was given to somebody else before that day; planned by a manager or by an import: who has the lead on that day.
* **Crocodial copies its follow-up date to the lead**, and so into the list. The two (same lead, same day) are one follow-up: Crocodial's, done when either of the two is. Deleted in Crocodial and still open here: not asked for.
* **No date before the start changes.** December, older periods and stored reports keep their figures. A week that has days on both sides counts each day by its own rule.
* Weights, targets and Sales motivation (daily points) do not change. The *Work done* report no longer adds what the score counts now.
* **Known limits:** a contact is what the employee typed: the CRM cannot prove it, as with pitches and conversations. A follow-up moved to a later date is asked for on the new date, also when it was overdue; the lead's
  activity and the audit log keep the old date (`FOLLOW_UP_MOVED`). A second follow-up planned here for the same lead and day as one of Crocodial is not asked for separately.
* **Before the migration is run** everything works as before. Run after 1 January, the days in between that are already stored keep the old rule.
* **Speed** (scratch database, one month of 360 people, 20,000 leads, 100,000 contacts, 80,000 follow-ups): everybody 1.2 s, one person 0.1 s.
* **Verified:** `score_contact_history_follow_ups_test.sql` (167; the figures of everybody in March 2026 are compared with the function as it was). **Not run:** the live or the testing database.

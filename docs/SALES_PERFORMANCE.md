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

* If Accounts later moves a sale between Sales and Support (revenue attribution), a credit that is already recorded keeps its division. Stage 4 brings the correction.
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
| Leads contacted | different leads, by phone number, with an answered Crocodial call to a lead, a contact, conversation or pitch written down, a completed visit or a completed demo. **By the day it was recorded**: a date typed in by hand moves nothing |
| Successful conversations | of those, the leads with a call as long as the motivation setting asks (60 s) or a conversation, client response, visit or demo recorded |
| Interested / not interested | of the leads contacted, what the lead says **now** |
| Follow-ups due | planned in Crocodial or on a pitch, for a day of the period, unless the lead was won or lost before. They belong to who planned them, or to who has the lead on that day |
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

### Performance (measured on a scratch database, not the live one)

107 people, 300,000 calls, 50,000 leads contacted and 1,000 sales in the month: the whole company's month 2.5 s, one person 0.2 to 0.3 s. Stage 4 stores closed periods, so they are not calculated again.

### Known limits

* Interested, not interested and the agreed amounts are read as they are now: until stage 4 stores reports, those side figures of an old month can still change. The score does not use them.
* An event recorded late, and an approved leave or a lead contacted entered later, changes an earlier period for the same reason.
* A payment recorded before stage 1 has the team and Telecaller of the day the stage 1 migration was run (see "What the migration fills in").
* Not run: the live or the testing database. The Crocodial figures were tested with made-up calls.

## Stage 3: the settings screen (no migration)

Super Admin dashboard, Management, Automations, tab **Sales performance**. It uses the functions of stage 1, so migration `20270618000100` must have been run; before that the page says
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

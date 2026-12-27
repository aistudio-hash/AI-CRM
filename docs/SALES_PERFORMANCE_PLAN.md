# Sales performance evaluation: plan

Status: **approved by the owner on 24 Dec 2026.** Stages 1 to 5 are built ([SALES_PERFORMANCE.md](SALES_PERFORMANCE.md)); stages 6 and 7 are not.
Marks: **decision** (the owner chose it), **proposal** (approved with this plan), **verified** (read in the code or the latest migration).

## 1. What the owner decided (decision, 24 Dec 2026)

| Question | Answer |
| --- | --- |
| Who gets a sale's conversion and revenue | The **closer** and the lead's **Telecaller** each get it in full in their own score. Team and department totals count the sale **once**. Incentives and the Wallet are not touched. |
| A category that does not apply | It is left out and the score is **scaled to 100**, with "based on 75 of 100 points" beside it. Under 50 applicable points: "Not enough data" and no rating. |
| A payment reversed after its report is final | The old report stays. The amount is **deducted in the month of the reversal**, with a line that says why. |

## 2. What exists already and is reused (verified)

| Existing | Used for |
| --- | --- |
| `private.business_ledger()` | The official rule for who closed a sale: the person who submitted it to Accounts, never the lead's current owner. It also separates Sales from Support money. |
| `sales_motivation_targets` | Daily and monthly targets per Sales role (Managing Director) |
| `telecaller_targets`, `sales_motivation_demo_targets` | Call targets, and demo targets per department, team or person (the second is in pull request 700) |
| `private.perf_visible`, `perf_roster` | Who may see whom: self, Team Lead, Department Head, CEO, HR, Managing Director |
| `ba_demos`, `ba_quotations`, `lead_pitch_history`, `ba_contact_events`, `crocodial_ext_calls` | Demos, quotations, pitches and follow-ups, contacts, calls |
| `sm_emit`, `sm_award`, the 5-minute run | Motivation notices and points |

Employee Performance (HR), Telecaller Performance, Top Performers, the pipeline reports and the motivation leaderboard stay as they are.

**Missing today:**

* No score that combines activity and results for Sales roles.
* Targets have no weekly value and no department.
* `customers.owner_id` is only the current owner; old owners are in the audit log only.
* A reversed payment has no reversal date of its own (only the audit log has it), and the employee's credit is worked out live, so it can change later.

## 3. Rules (proposal)

### 3.1 Score

Category score = min(actual / target, 1) x weight. Activity (50) + Result (50), scaled as in section 1.

| Category | Weight | Actual | Not applicable when |
| --- | ---: | --- | --- |
| Lead contact | 15 | different leads the person contacted | no target |
| Follow-ups | 10 | follow-ups done of those due. The target is never more than the number due | nothing was due |
| Demos | 15 | completed demos the client attended | no target |
| Pitches and quotations | 10 | different leads pitched, and quotations sent: 5 points each | no target for either (with one target, it takes all 10) |
| Conversions | 25 | sales with a payment Accounts verified | no target |
| Verified revenue | 25 | money verified by Accounts, less reversals; never below 0 points | no target |

* No target means "not applicable", never full points and never zero.
* A source that cannot be read (for example Crocodial not connected) shows N/A, not 0.
* Working days: Sundays and approved leave lower the daily and monthly targets, as call targets already do.
* **Daily report:** demos, quotations, conversions and revenue have monthly targets, so the daily score compares the month so far with the target for the
  month so far. The day's own numbers are shown next to it. Otherwise almost every day would score zero for sales.
* Week = Monday to Sunday. All dates are Asia/Kolkata.
* Ratings: 90 Outstanding, 75 Excellent, 60 Good, 40 Needs Improvement, below 40 Requires Attention. The unrounded score decides.

### 3.2 Who gets credit

| Activity | Credited to | Counted on |
| --- | --- | --- |
| Lead contact | who made the contact | day of contact; one lead once per period |
| Follow-up | who was due to do it | the due day |
| Demo | the presenter; for a Telecaller, demos completed from leads they handed over | day of the demo |
| Quotation | who sent it; a revision is not a second quotation | day sent |
| Conversion | the closer, and the lead's Telecaller | day of the first verified payment |
| Revenue | the closer, and the lead's Telecaller | day Accounts verified it; a reversal on the day it is reversed |

Credit is stored when the payment is verified. Moving the lead or the employee later never changes it. Only Sales money counts: add-ons and renewals
belong to Support, as in the Business Reports.

### 3.3 Four money figures, never mixed

Quotation value (sent), approved sales value (agreed amount of submitted sales), Accounts-verified sales value (agreed amount of sales with a verified
payment) and amount collected (verified payments, less reversals). **Only the amount collected is scored.** It includes GST, as the Business Reports do.

### 3.4 Who sees and changes what (enforced in the database)

| Role | Access |
| --- | --- |
| Telecaller, Business Associate, Sales Executive, Business Partner | own score and reports |
| Team Lead | own team |
| Department Head | own department |
| CEO | the Sales departments they manage |
| HR | read only, the people HR may already see |
| Managing Director (Super Admin) | everything; the only one who changes targets, weights, ratings and makes a correction |

Existing call targets and Business Associate demo targets are still set by the people who set them today, and are used as they are. Team Leads, Department
Heads, Influencers and Visit Sales are not scored.

### 3.5 Reports and history

* Open periods are calculated when read. Closed ones are stored automatically: a day the next morning, a week on Monday, a month on the 1st.
* A stored report keeps the figures, targets, weights, rating limits, department, team and role **of that time**. Later changes do not alter it.
* A correction is a new version with a reason, made by the Managing Director. The old version stays. Nobody can type in a score.
* **Known limit:** recording starts when the first migration is run. Earlier periods can be shown as activity figures, but not as reliable final scores.

## 4. Data to add (proposal)

| Object | Why existing ones are not enough |
| --- | --- |
| `sales_motivation_targets`: optional weekly value and department, and the metrics leads contacted and leads pitched | One place for targets. A department target wins over the role's. Existing rows keep their meaning. |
| `sales_performance_policies` | Weights and rating limits, with dates and history |
| `sales_performance_credits` | One row per payment with both credited people, one negative row per reversal, unique keys, append-only |
| `lead_owner_history` | Assigned leads per period after a transfer |
| `sales_performance_reports` | Stored daily, weekly and monthly reports with versions |

All have row-level security and no direct grants. No existing money, invoice, incentive or onboarding function is changed.

## 5. Stages: one pull request each

| Stage | Delivers | Visible to users |
| --- | --- | --- |
| 1 | Foundation: targets, weights, ratings, payment credit and owner history | nothing yet; starts recording |
| 2 | Calculation: all figures and the score for a day, week, month or custom range, with permissions | nothing yet |
| 3 | Settings screen for the Managing Director: targets by role and department, weights, ratings | Managing Director |
| 4 | Automatic daily, weekly and monthly reports, history and corrections | nothing yet |
| 5 | **My Performance** for the four Sales roles | employees |
| 6 | **Sales Performance** for Team Lead, Department Head, CEO, HR and Managing Director | managers |
| 7 | Motivation notices that do not exist yet: 80% of target, personal best, better than last week | employees |

Each stage has one migration at most, which the owner runs; the code works before it is run. Stage 1 depends on pull request 700 being merged.

## 6. Tests

Every item of the request's section 15, plus: refusals for each role (another person, team and department), totals counted once when two people are credited,
a payment verified twice, a sale verified in one month and reversed in the next, a transfer in the middle of a period, a target changed after a report is final,
equal answers with the existing Business Reports, and timing on a large scratch database (the live server is small and shared).

## 7. To check while building

* Whether Crocodial calls can be matched to CRM leads reliably enough to count as "lead contacted". If not, they stay a separate call figure.
* "Interested" and "Not interested" are stored as the lead's current status, so for past periods they describe the lead now.
* Invoice payments are reversed in a different way from sale payments; both must be recorded.

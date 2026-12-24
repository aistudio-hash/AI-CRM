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

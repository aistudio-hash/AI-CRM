# Salary, attendance-based payroll and the Salary Wallet

Migrations, in this order: `20270720000100_paid_leave_monthly_expiry.sql`, `20270720000200_salary_payroll.sql`. Both are additive and safe to run twice.
Tests: `supabase/tests/salary_payroll_test.sql` (rules, permissions), `supabase/tests/e2e/run-salary-payroll.sh` (the month end to end in a browser, every role).

## Switched off until approved

| Switch | Who | While off |
| --- | --- | --- |
| Payroll (`payroll_settings.enabled`, with the first month) | Super Admin > Money and reports > Salary and payroll > Payroll rules | Accounts enters salaries and everybody concerned checks the preview. Nothing can be finalised or paid; employees see no payroll figure |
| Sandwich leave (`sandwich_enabled`) | the same dialog | possible cases are shown, nothing is deducted |
| Two paid leaves a month, expiring (`paid_leave_settings.expire_at_month_end`) | HR > Paid Leave > Policy settings | paid leave works as before (unused days carry forward) |

Switching payroll or the sandwich policy on needs a written note of who approved it and its legal check; it is audited.

## The calculation

One function, `private.payroll_days`, over the existing day engine (`private.att_day_rows`): every screen, export and PDF uses it.

* Per day = monthly salary / calendar days of the month. Day salaries are added exactly and rounded once, so a month without deductions is exactly the salary.
* Weekly offs (the days outside `attendance_settings.reminder_days`), holidays and "office closed" days are paid without a punch.
* Each day uses the salary in force on that day (joining, last working day and a raise inside a month are therefore right by themselves).
* Late (after 10:30) is counted, never deducted.

| Working day | Counts as |
| --- | --- |
| in before 13:00, out from 18:30 | full day |
| in 13:00 to 15:00, out from 18:30 | half day |
| in before 13:00, out 15:00 to 15:30 | half day (the morning half) |
| in after 15:00; no punch-out; out at any other time; punched in on a full-day leave | **HR verification required**: neither paid nor deducted until HR decides |
| approved half-day leave and the other half worked | half a day, plus the other half when the leave is paid |
| no punch-in | the approved leave (paid 100%, unpaid 0%), otherwise absent (0%) |
| a correction or a leave request for the day still waits | the month waits for the decision |

**18:30 and 15:30 are this implementation's choice, to be confirmed by the company.** The brief gives no rule for leaving early; they mirror the 30-minute arrival grace
and can be changed in Payroll rules.

**Sandwich leave.** A run of off days with an unpaid full day (unpaid leave or absence) directly before and after it, also across two months. HR approves or
rejects the run; only an approved one costs its days, and only while it is still true. If one side is corrected, the off day is paid again by itself. At a month's end the
month waits until the day after the run is known.

Open months are always computed, so an approved correction, leave or salary shows at once and nothing can be counted twice.

## The month

1. **HR** (HR > Attendance & Payroll Verification) settles the days that wait: how the day counts, or corrected punches, always with a reason (kept, audited, shown to
   the employee). A decision lapses when the punches change afterwards. Then HR verifies the person's month; a later change asks for verification again.
   HR records the last working day of a leaver. Nobody verifies their own attendance. HR's answers hold no amount.
2. **Accounts** (Salary Management) finalises everybody who is ready; the others are listed with what they wait for. The figures and every day are then locked
   (`payroll_records`, `salary_daily_ledger`).
3. **Adjustments** (statutory amounts such as PF, ESI, PT and TDS, allowances, recoveries, corrections) are entered by one Accounts person and approved by another, before or after
   finalising, until the month is paid. Statutory amounts are entered, not calculated.
4. **Payment** is a record of a payment made outside the CRM. No money is moved. An Accounts head or lead can remove a wrong record, with a reason.

If attendance changes after the lock, Accounts sees the difference on the breakdown and decides on an adjustment.

## Monthly paid leave (the expiry switch)

* Eligible from the later of HR's approved confirmation date and six months of service. Nobody is confirmed automatically.
* The month's leaves (2) are credited in full on the 1st, or the moment the confirmation is approved; once a month, by a unique key.
* A paid leave uses the leaves of the month it is taken in; one request stays in one month. Beyond them: unpaid leave.
* What is left is written off after the month (`MONTHLY_EXPIRY`, by the existing daily job `paid-leave-accrual`, or when a balance is read). Days a waiting request
  needs are kept until it is decided.
* Balances from before the first month and opening balances are a separate pool that never expires here. Statutory leave outside the CRM's ledger: HR marks
  the day "Statutory paid leave".

## Who

| | Sees | Does |
| --- | --- | --- |
| Employee | own salary only, behind the Wallet PIN (the functions take no employee id) | downloads the statement |
| Accounts | every salary and month | sets salaries (never their own), finalises, adjusts, records payments |
| HR (not recruiters) | attendance, leave, confirmation; no amount | verifies, corrects, decides sandwich cases |
| Super Admin | everything | the same, and the switches |
| Team Lead, Department Head, Operations Head | nothing | nothing |

Enforced in the database: the tables have row-level security and no grant; each function checks the caller. The audit log records what happened without amounts
(it has more readers than salaries do); notifications hold no amount.

## Known limits

* The salary in the HR record (`hr_employees.monthly_salary`, free text) is not used and not changed; Accounts sees it as a hint while no salary is entered.
* "Office closed today" was stored for one date only; each closure is kept from this migration on. Enter earlier ones as holidays before running payroll for that time.
* Payroll covers people with a CRM login. HR records without one have no attendance to calculate from.
* Times (a development machine, 331 people): the month's report 1.9 s, HR's list 3 s. Finalising and verifying go in batches of 50.

## Going back

Switch payroll off (the screens return to the preview, the Wallet to the expected salary). The tables and finalised months stay.

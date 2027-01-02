-- =============================================================================
-- Salary, attendance-based payroll and the Salary Wallet (migrations 20270721000100, 20270721000200; docs/SALARY_PAYROLL.md).
-- Uses sa, acc_m, dh_acc, hr_head, dh_wab, th_wab, tm_a from rls_test.sql; adds its own employees (pr_*). Synthetic data in fixed past months:
-- February 2023 (28 days), February 2024 (29), June 2026 (30; starts on a Monday), May 2026 (31). Safe to run again on a fresh database.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Salary and payroll'
reset role;
select set_config('request.jwt.claims', '', false);
-- earlier suites run older copies of the paid leave functions: these migrations are applied last, twice (they must be safe to run twice)
\i supabase/migrations/20270721000100_paid_leave_monthly_expiry.sql
\i supabase/migrations/20270721000200_salary_payroll.sql
\i supabase/migrations/20270721000100_paid_leave_monthly_expiry.sql
\i supabase/migrations/20270721000200_salary_payroll.sql

select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.create_auth_user(n, replace(n, '_', '.') || '@example.com', jsonb_build_object('full_name', 'Payroll ' || n),
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
  from unnest(array['pr_a', 'pr_b', 'pr_c', 'pr_d', 'pr_e']) n;
reset role;
select set_config('request.jwt.claims', '', false);
insert into employee_personal_details (profile_id, joining_date) select test.id(n), date '2022-01-10' from unnest(array['pr_a', 'pr_b', 'pr_c', 'pr_d', 'pr_e']) n
  on conflict (profile_id) do update set joining_date = excluded.joining_date;
delete from office_holidays where day between '2023-01-01' and '2026-07-31';

create or replace function test.pr_at(p_day date, p_time text) returns timestamptz language sql immutable as $$ select (p_day + p_time::time) at time zone 'Asia/Kolkata' $$;
-- a punch in and out on every Monday to Saturday of a month (never touching a day already there)
create or replace function test.pr_fill(p_name text, p_month date) returns void language sql as $$
  insert into public.attendance_records (profile_id, attendance_date, punch_in_at, punch_out_at)
  select test.id(p_name), g::date, test.pr_at(g::date, '10:05'), test.pr_at(g::date, '19:00')
    from generate_series(p_month, p_month + interval '1 month' - interval '1 day', interval '1 day') g where extract(isodow from g) <> 7
  on conflict (profile_id, attendance_date) do nothing $$;
create or replace function test.pr_punch(p_name text, p_day date, p_in text, p_out text) returns void language sql as $$
  insert into public.attendance_records (profile_id, attendance_date, punch_in_at, punch_out_at) values (test.id(p_name), p_day, test.pr_at(p_day, p_in), test.pr_at(p_day, p_out))
  on conflict (profile_id, attendance_date) do update set punch_in_at = excluded.punch_in_at, punch_out_at = excluded.punch_out_at $$;
create or replace function test.pr_off(p_name text, p_day date) returns void language sql as $$ delete from public.attendance_records where profile_id = test.id(p_name) and attendance_date = p_day $$;
create or replace function test.pr_leave(p_name text, p_from date, p_to date, p_type text default 'FULL_DAY', p_shift text default null, p_status text default 'APPROVED') returns void language sql as $$
  insert into public.leave_requests (employee_id, leave_type, start_date, end_date, half_day_shift, reason, status) values (test.id(p_name), p_type, p_from, p_to, p_shift, 'Payroll test', p_status) $$;
-- the figures of a month, as the table owner
create or replace function test.pr_fig(p_name text, p_month date, p_path text default '{attendanceSalary}') returns text language sql security definer as $$
  select figures #>> p_path::text[] from private.payroll_month_rows(p_month, array[test.id(p_name)]) $$;
create or replace function test.pr_day(p_name text, p_day date, p_col text) returns text language sql security definer as $$
  select to_jsonb(d) ->> p_col from private.payroll_days(p_day, p_day, array[test.id(p_name)]) d $$;
create or replace function test.pr_json(p jsonb, p_name text) returns jsonb language sql as $$ select x from jsonb_array_elements(p -> 'items') x where (x ->> 'profileId')::uuid = test.id(p_name) $$;
grant execute on all functions in schema test to authenticated, anon, service_role;

\echo '   1. Who may set and see salaries'
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select payroll_salary_list()$$, 'a Team Member cannot list salaries', 'FORBIDDEN');
select test.must_fail($$select payroll_salary_set(test.id('pr_a'), 10000, '2023-01-01', null, gen_random_uuid())$$, 'or set one', 'FORBIDDEN');
select test.must_fail($$select * from salary_rates$$, 'or read the table', 'permission denied');
select test.must_fail($$select * from payroll_records$$, 'or the payroll records', 'permission denied');
select test.login('th_wab');
select test.must_fail($$select payroll_report('2026-06-01')$$, 'a Team Lead has no payroll', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail($$select payroll_report('2026-06-01')$$, 'nor a Department Head', 'FORBIDDEN');
select test.must_fail($$select payroll_employee_month(test.id('pr_a'), '2026-06-01')$$, 'not even for one of their people', 'FORBIDDEN');
select test.must_fail($$select payroll_hr_month('2026-06-01')$$, 'nor the HR verification', 'FORBIDDEN');
select test.login('hr_head');
select test.must_fail($$select payroll_salary_set(test.id('pr_a'), 10000, '2023-01-01', null, gen_random_uuid())$$, 'HR cannot set a salary', 'FORBIDDEN');
select test.must_fail($$select payroll_report('2026-06-01')$$, 'and sees no salary report', 'FORBIDDEN');
select test.login('acc_m');
select test.must_fail($$select payroll_salary_set(test.id('acc_m'), 10000, '2023-01-01', null, gen_random_uuid())$$, 'Accounts cannot set their own salary', 'FORBIDDEN');
select test.must_fail($$select payroll_salary_set(test.id('pr_a'), 0, '2023-01-01', null, gen_random_uuid())$$, 'a salary is more than zero', 'VALIDATION_ERROR');
select test.check((test.pr_json(payroll_salary_list(), 'pr_a') ->> 'monthlySalary') is null, 'an employee without a salary is listed as not set');
select payroll_salary_set(test.id(n), 10000, '2022-01-10', 'Joining salary', gen_random_uuid()) from unnest(array['pr_a', 'pr_b', 'pr_c', 'pr_d']) n;
select payroll_salary_set(test.id('pr_e'), 10000, '2026-06-01', 'Joining salary', '11111111-1111-4111-8111-111111111111');
select payroll_salary_set(test.id('pr_e'), 10000, '2026-06-01', 'Joining salary', '11111111-1111-4111-8111-111111111111');
select test.check(jsonb_array_length(payroll_salary_history(test.id('pr_e'))) = 1, 'the same form sent twice is one salary');
select test.must_fail($$select payroll_settings_set(true, '2023-02-01', false, '18:30', '15:30', 'Approved by the board')$$, 'Accounts cannot switch payroll on', 'FORBIDDEN');
select test.must_fail($$select payroll_history()$$, 'the company overview is for the Super Admin', 'FORBIDDEN');
reset role;

\echo '   2. Calendar days: 28, 29, 30 and 31; Sundays are paid without a punch'
select test.pr_fill('pr_a', m) from unnest(array[date '2023-02-01', date '2024-02-01', date '2026-06-01', date '2026-05-01']) m;
select test.check(test.pr_fig('pr_a', '2023-02-01', '{perDay}') = '357.14' and test.pr_fig('pr_a', '2023-02-01', '{halfDay}') = '178.57', '28 days: 357.14 and 178.57');
select test.check(test.pr_fig('pr_a', '2024-02-01', '{perDay}') = '344.83' and test.pr_fig('pr_a', '2024-02-01', '{halfDay}') = '172.41', '29 days (leap year): 344.83 and 172.41');
select test.check(test.pr_fig('pr_a', '2026-06-01', '{perDay}') = '333.33' and test.pr_fig('pr_a', '2026-06-01', '{halfDay}') = '166.67', '30 days: 333.33 and 166.67');
select test.check(test.pr_fig('pr_a', '2026-05-01', '{perDay}') = '322.58' and test.pr_fig('pr_a', '2026-05-01', '{halfDay}') = '161.29', '31 days: 322.58 and 161.29');
select test.check(bool_and(test.pr_fig('pr_a', m)::numeric = 10000 and test.pr_fig('pr_a', m, '{earnedToDate}')::numeric = 10000), 'no deduction: exactly the monthly salary in each of them')
  from unnest(array[date '2023-02-01', date '2024-02-01', date '2026-06-01', date '2026-05-01']) m;
select test.check(test.pr_day('pr_a', '2026-06-07', 'status') = 'WEEKLY_OFF' and test.pr_day('pr_a', '2026-06-07', 'units')::numeric = 1 and test.pr_fig('pr_a', '2026-06-01', '{paidWeeklyOffs}') = '4', 'the 4 Sundays are paid weekly offs');

\echo '   3. The validation table of the brief (10,000 in a 30-day month)'
select test.pr_leave('pr_a', '2026-06-10', '2026-06-10'); select test.pr_off('pr_a', '2026-06-10');
select test.check(test.pr_fig('pr_a', '2026-06-01')::numeric = 9666.67 and test.pr_day('pr_a', '2026-06-10', 'status') = 'UNPAID_LEAVE', 'one unpaid leave: 9,666.67');
update leave_requests set paid = true where employee_id = test.id('pr_a') and start_date = '2026-06-10';
select test.check(test.pr_fig('pr_a', '2026-06-01')::numeric = 10000 and test.pr_fig('pr_a', '2026-06-01', '{paidLeaveDays}')::numeric = 1, 'an approved paid leave: 10,000');
select test.pr_fill('pr_b', '2026-06-01');
select test.pr_punch('pr_b', '2026-06-02', '13:30', '19:00'); select test.pr_punch('pr_b', '2026-06-03', '10:00', '15:00');
select test.check(test.pr_fig('pr_b', '2026-06-01')::numeric = 9666.67 and test.pr_fig('pr_b', '2026-06-01', '{halfDays}') = '2', 'two half days (an afternoon and a morning): 9,666.67');
select test.pr_fill('pr_c', '2026-06-01');
select test.pr_punch('pr_c', d, '11:45', '19:00') from unnest(array[date '2026-06-02', date '2026-06-03', date '2026-06-04', date '2026-06-05', date '2026-06-08']) d;
select test.pr_punch('pr_c', '2026-06-09', '10:30', '19:00');
select test.check(test.pr_fig('pr_c', '2026-06-01')::numeric = 10000 and test.pr_fig('pr_c', '2026-06-01', '{lateArrivals}') = '5' and test.pr_fig('pr_c', '2026-06-01', '{deductions,late}') = '0',
  'five late arrivals: 10,000, counted, nothing deducted (10:30 is not late)');
select test.pr_fill('pr_d', '2026-06-01');
select test.pr_off('pr_d', '2026-06-13'); select test.pr_off('pr_d', '2026-06-15'); select test.pr_leave('pr_d', '2026-06-13', '2026-06-13'); select test.pr_leave('pr_d', '2026-06-15', '2026-06-15');
select test.check(test.pr_day('pr_d', '2026-06-14', 'sandwich') = 'CANDIDATE' and test.pr_fig('pr_d', '2026-06-01')::numeric = 9333.33, 'unpaid Saturday and Monday: the Sunday is a candidate, nothing is deducted for it by itself');

\echo '   4. What HR has to verify'
select test.pr_punch('pr_b', '2026-06-04', '15:01', '19:00');
select test.check(test.pr_day('pr_b', '2026-06-04', 'issue') = 'PUNCH_IN_AFTER_3PM' and test.pr_day('pr_b', '2026-06-04', 'units') is null, 'a Punch In after 3 PM waits for HR');
select test.pr_punch('pr_b', '2026-06-05', '15:00', '19:00');
select test.check(test.pr_day('pr_b', '2026-06-05', 'status') = 'HALF_DAY', '3 PM itself is still a half day');
select test.pr_punch('pr_b', '2026-06-08', '12:59', '19:00');
select test.check(test.pr_day('pr_b', '2026-06-08', 'status') = 'LATE', 'before 1 PM is a late full day');
select test.pr_punch('pr_b', '2026-06-09', '10:00', null);
select test.check(test.pr_day('pr_b', '2026-06-09', 'issue') = 'MISSING_PUNCH_OUT', 'a missing Punch Out waits for HR');
select test.pr_punch('pr_b', '2026-06-11', '10:00', '17:00');
select test.check(test.pr_day('pr_b', '2026-06-11', 'issue') = 'LEFT_EARLY', 'leaving between the two halves waits for HR: no rule deducts it');
select test.pr_off('pr_b', '2026-06-12');
select test.check(test.pr_day('pr_b', '2026-06-12', 'status') = 'ABSENT' and test.pr_day('pr_b', '2026-06-12', 'units') = '0', 'no Punch In on a working day is an unpaid absence');
select test.pr_leave('pr_b', '2026-06-12', '2026-06-12', 'FULL_DAY', null, 'PENDING_HR');
select test.check(test.pr_day('pr_b', '2026-06-12', 'issue') = 'LEAVE_WAITING', 'while its leave request waits, the month waits too');
delete from leave_requests where employee_id = test.id('pr_b') and status = 'PENDING_HR';

set role authenticated;
select test.login('hr_head');
select test.must_fail($$select payroll_day_review(test.id('pr_b'), '2026-06-04', 'FULL_DAY', '')$$, 'HR gives a reason', 'reason');
select test.must_fail($$select payroll_day_review(test.id('hr_head'), '2026-06-04', 'FULL_DAY', 'Client visit before')$$, 'nobody verifies themselves', 'FORBIDDEN');
select test.must_fail($$select payroll_day_review(test.id('pr_b'), '2026-06-07', 'UNPAID_ABSENCE', 'Was away')$$, 'a Sunday cannot be made an absence', 'working day');
select payroll_day_review(test.id('pr_b'), '2026-06-04', 'HALF_DAY', 'Came after a client visit');
select payroll_day_review(test.id('pr_b'), '2026-06-11', 'FULL_DAY', 'Left for a site visit');
select payroll_attendance_correct(test.id('pr_b'), '2026-06-09', '10:00', '19:00', 'Forgot to punch out, seen on camera');
select test.check((payroll_hr_employee(test.id('pr_b'), '2026-06-01') ->> 'pendingVerification')::int = 0, 'after HR''s decisions nothing waits');
select test.check(payroll_hr_employee(test.id('pr_b'), '2026-06-01')::text !~* '(salary|earned|deduction|perDay)"', 'HR''s answer holds no amount');
select test.check((test.pr_json(payroll_hr_month('2026-06-01'), 'pr_b'))::text !~* '(salary|earned|deduction|perDay)"', 'nor does HR''s list');
reset role;
-- 4 half days (2, 3, 4, 5 June) and one absence = 3 days
select test.check(test.pr_fig('pr_b', '2026-06-01')::numeric = 9000, 'the salary follows each decision at once: 9,000');
select test.check((select count(*) from attendance_events where profile_id = test.id('pr_b') and note like 'HR payroll correction:%') = 1, 'the corrected punch is in the attendance history, with HR''s reason');
select test.pr_punch('pr_b', '2026-06-04', '15:20', '19:00');
select test.check(test.pr_day('pr_b', '2026-06-04', 'issue') = 'PUNCH_IN_AFTER_3PM', 'a decision no longer counts once the punches change');
set role authenticated; select test.login('hr_head');
select payroll_day_review(test.id('pr_b'), '2026-06-04', 'HALF_DAY', 'Came after a client visit');
reset role;

\echo '   5. Sandwich leave'
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select payroll_sandwich_decide(test.id('pr_d'), '2026-06-14', true, 'Both sides unpaid')$$, 'no sandwich day is deducted while the policy is off', 'not switched on');
select test.login('sa');
select test.must_fail($$select payroll_settings_set(true, '2026-05-01', true, '18:30', '15:30', null)$$, 'switching on needs the approval in writing', 'approved');
select payroll_settings_set(true, '2026-05-01', true, '18:30', '15:30', 'Test: approved by the owner after the legal check');
select test.login('hr_head');
select test.must_fail($$select payroll_sandwich_decide(test.id('pr_d'), '2026-06-21', true, 'Both sides unpaid')$$, 'an ordinary Sunday is not a sandwich', 'both sides');
select payroll_sandwich_decide(test.id('pr_d'), '2026-06-14', true, 'Both sides unpaid');
select payroll_sandwich_decide(test.id('pr_d'), '2026-06-14', true, 'Both sides unpaid');
reset role;
select test.check(test.pr_fig('pr_d', '2026-06-01')::numeric = 9000 and test.pr_fig('pr_d', '2026-06-01', '{deductions,sandwich}')::numeric = 333.33 and test.pr_fig('pr_d', '2026-06-01', '{sandwichDays}') = '1',
  'approved: three days, 9,000, shown separately, once however often it is approved');
select test.pr_punch('pr_d', '2026-06-15', '10:00', '19:00'); update leave_requests set status = 'REJECTED_BY_HR' where employee_id = test.id('pr_d') and start_date = '2026-06-15';
select test.check(test.pr_day('pr_d', '2026-06-14', 'sandwich') is null and test.pr_fig('pr_d', '2026-06-01')::numeric = 9666.67, 'leave on one side only: the Sunday is paid again by itself');
-- two off days in a row, and across the month end (Sunday 31 May 2026; Monday 1 June a holiday)
select test.pr_fill('pr_d', '2026-05-01');
select test.pr_off('pr_d', '2026-05-30'); select test.pr_off('pr_d', '2026-06-01'); select test.pr_off('pr_d', '2026-06-02');
insert into office_holidays (day, name) values ('2026-06-01', 'Payroll test holiday');
select test.check(test.pr_day('pr_d', '2026-05-31', 'sandwich') = 'CANDIDATE' and test.pr_day('pr_d', '2026-06-01', 'sandwich') = 'CANDIDATE', 'Saturday 30 May and Tuesday 2 June unpaid: the Sunday and the holiday between, in two months, are candidates');
select test.check(test.pr_day('pr_a', '2026-06-01', 'status') = 'HOLIDAY' and test.pr_day('pr_a', '2026-06-01', 'units')::numeric = 1, 'the holiday is paid for everybody else');
set role authenticated; select test.login('hr_head');
select payroll_sandwich_decide(test.id('pr_d'), '2026-06-01', true, 'Both sides unpaid, across the month');
reset role;
select test.check(test.pr_day('pr_d', '2026-05-31', 'status') = 'SANDWICH_LEAVE' and test.pr_day('pr_d', '2026-06-01', 'status') = 'SANDWICH_LEAVE', 'one decision covers the whole run, each day in its own month');
select test.check(test.pr_fig('pr_d', '2026-05-01')::numeric = round(10000 - 2 * 10000 / 31.0, 2) and test.pr_fig('pr_d', '2026-06-01')::numeric = 9000, 'May loses 2 days of 31, June 3 days of 30');

\echo '   6. Joining, leaving and a raise inside a month'
select test.pr_fill('pr_e', '2026-06-01');
update employee_personal_details set joining_date = '2026-06-16' where profile_id = test.id('pr_e');
select test.check(test.pr_fig('pr_e', '2026-06-01')::numeric = 5000 and test.pr_day('pr_e', '2026-06-15', 'status') = 'NOT_JOINED', 'joined on the 16th: 15 of 30 days');
set role authenticated; select test.login('hr_head');
select payroll_last_day_set(test.id('pr_e'), '2026-06-25', 'Resigned');
reset role;
select test.check(test.pr_fig('pr_e', '2026-06-01')::numeric = 3333.33, 'last working day the 25th: 10 of 30 days');
select test.check(not (test.id('pr_e') = any (private.payroll_people('2026-07-01', null, null))), 'and not in the next month''s payroll');
set role authenticated; select test.login('hr_head'); select payroll_last_day_set(test.id('pr_e'), null, 'Entered by mistake');
select test.login('acc_m');
select payroll_salary_set(test.id('pr_e'), 12000, '2026-06-21', 'Increment', gen_random_uuid());
reset role;
select test.check(test.pr_fig('pr_e', '2026-06-01')::numeric = round(5 * 10000 / 30.0 + 10 * 12000 / 30.0, 2), 'a raise from the 21st: each day at its own rate');
select test.check(test.pr_fig('pr_e', '2026-06-01', '{salaryRevised}') = 'true' and (select count(*) from salary_rates where profile_id = test.id('pr_e') and voided_at is null) = 2, 'both salaries stay in the history');
select test.must_fail($$update salary_rates set monthly_salary = 1 where profile_id = test.id('pr_e')$$, 'salary history cannot be edited', 'FORBIDDEN');

\echo '   7. HR verifies, Accounts finalises, the month is locked'
set role authenticated;
select test.login('acc_m');
select test.check(payroll_finalise('2026-06-01', array[test.id('pr_b')]) #> '{skipped,0,blockers}' ? 'HR_NOT_VERIFIED', 'not before HR verified the attendance');
select test.login('hr_head');
select test.check((payroll_attendance_verify('2026-06-01', array[test.id('pr_a'), test.id('pr_b'), test.id('pr_d')]) ->> 'verified')::int = 3, 'HR verifies three people');
reset role;
select test.pr_punch('pr_a', '2026-06-22', '10:00', null);
set role authenticated;
select test.login('hr_head');
select test.check(payroll_attendance_verify('2026-06-01', array[test.id('pr_a')]) #> '{skipped,0,blockers}' ? 'ATTENDANCE_PENDING', 'a pending day cannot be verified');
select test.login('acc_m');
select test.check((payroll_finalise('2026-06-01', array[test.id('pr_a'), test.id('pr_b')]) ->> 'finalised')::int = 1, 'the person who is ready is finalised, the one with a pending day is not');
select test.check((payroll_finalise('2026-06-01', array[test.id('pr_b')]) ->> 'finalised')::int = 0, 'a second click finalises nothing twice');
select test.check((payroll_employee_month(test.id('pr_b'), '2026-06-01') ->> 'payable')::numeric = 9000, 'payable 9,000');
select test.must_fail($$select payroll_salary_set(test.id('pr_b'), 20000, '2026-06-10', null, gen_random_uuid())$$, 'a salary cannot be changed inside a finalised month', 'finalised');
select test.login('hr_head');
select test.must_fail($$select payroll_day_review(test.id('pr_b'), '2026-06-12', 'FULL_DAY', 'Was at the client')$$, 'nor a day', 'finalised');
reset role;
select test.must_fail($$update payroll_records set attendance_salary = 1$$, 'not even in the table', 'locked');
select test.must_fail($$delete from salary_daily_ledger$$, 'nor its days', 'locked');
select test.check((select count(*) from salary_daily_ledger where profile_id = test.id('pr_b')) = 30, 'all 30 days are kept with the month');
select test.pr_punch('pr_b', '2026-06-12', '10:00', '19:00');
set role authenticated;
select test.login('acc_m');
select test.check((payroll_employee_month(test.id('pr_b'), '2026-06-01') ->> 'payable')::numeric = 9000 and (payroll_employee_month(test.id('pr_b'), '2026-06-01') ->> 'changedAfterFinal')::numeric = 333.33,
  'attendance corrected later changes nothing in the locked month; Accounts sees the difference');
select payroll_adjustment_create(test.id('pr_b'), '2026-06-01', 'CORRECTION', 333.33, 'Day corrected after finalising', '22222222-2222-4222-8222-222222222222');
select payroll_adjustment_create(test.id('pr_b'), '2026-06-01', 'CORRECTION', 333.33, 'Day corrected after finalising', '22222222-2222-4222-8222-222222222222');
reset role;
select id as adj from payroll_adjustments where profile_id = test.id('pr_b') \gset
select id as pay from payroll_records where profile_id = test.id('pr_b') \gset
select test.check((select count(*) from payroll_adjustments where profile_id = test.id('pr_b')) = 1, 'the adjustment is one, however often the form is sent');
set role authenticated;
select test.login('acc_m');
select test.must_fail(format($$select payroll_adjustment_decide(%L, true)$$, :'adj'), 'whoever entered it cannot approve it', 'FORBIDDEN');
select test.must_fail(format($$select payroll_payment_record(%L, '2026-07-01', 'UPI', null, null, 9000)$$, :'pay'), 'nothing is paid while it waits', 'waiting');
select test.login('dh_acc');
select test.check((payroll_adjustment_decide(:'adj', true) ->> 'payable')::numeric = 9333.33, 'a second person approves it: 9,333.33');
select test.must_fail(format($$select payroll_payment_record(%L, '2026-07-01', 'UPI', null, null, 9000)$$, :'pay'), 'a payment is for the amount on the screen', 'changed');
select test.check(payroll_payment_record(:'pay', '2026-07-01', 'UPI', 'UTR-1', null, 9333.33) #>> '{payment,amount}' = '9333.33', 'the payment is recorded');
select test.must_fail(format($$select payroll_payment_record(%L, '2026-07-01', 'UPI', null, null, 9333.33)$$, :'pay'), 'once', 'already');
select test.login('sa');
select test.check((payroll_history() -> 0 ->> 'payable')::numeric = 9333.33 and (payroll_history() -> 0 ->> 'paid')::numeric = 9333.33, 'the Super Admin sees the month');
reset role;
select test.check(not exists (select 1 from audit_logs where action in ('SALARY_SET', 'PAYROLL_FINALISED', 'PAYROLL_ADJUSTMENT_CREATED', 'SALARY_PAYMENT_RECORDED') and metadata::text ~ '(10000|9000|9333|333\.33)'), 'the audit log says what happened, never an amount');
select test.check((select count(*) from notifications where type like 'WALLET_SALARY_%' and recipient_id = test.id('pr_b')) = 2 and not exists (select 1 from notifications where type in ('WALLET_SALARY_FINALISED', 'WALLET_SALARY_PAID') and (title || body) ~ '[0-9]{3,}[.]|₹'), 'nor does a notification');

\echo '   8. The employee''s own Salary Wallet'
create or replace function test.pr_wallet(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', test.id(p_name), 'role', 'authenticated', 'session_id', gen_random_uuid())::text, false) $$;
grant execute on function test.pr_wallet(text) to authenticated;
set role authenticated;
select test.pr_wallet('pr_b');
select test.must_fail($$select my_salary_wallet('2026-06-01')$$, 'the salary is behind the Wallet PIN', 'WALLET_LOCKED');
select wallet_pin_set('4829', '4829');
select (wallet_summary() ->> 'balance')::numeric as bal \gset
select test.check((my_salary_wallet('2026-06-01') #>> '{statement,payable}')::numeric = 9333.33 and jsonb_array_length(my_salary_wallet('2026-06-01') -> 'days') = 30, 'the employee sees their own statement and all 30 days');
select test.check(:bal = 0 and (wallet_summary() ->> 'availableToWithdraw')::numeric = 0, 'a salary never becomes withdrawable wallet money');
select test.check(jsonb_array_length(my_salary_days('2026-06-01', '2026-06-07')) = 7, 'and any range of their days');
select test.check((my_salary_wallet() #>> '{statement,earnedToDate}')::numeric <= (my_salary_wallet() #>> '{statement,eligibleSalary}')::numeric
   and not exists (select 1 from jsonb_array_elements(my_salary_wallet() -> 'days') d where (d ->> 'date')::date > private.office_today() and d ->> 'earned' is not null), 'a future day is never shown as earned');
select test.must_fail($$select payroll_employee_month(test.id('pr_b'), '2026-06-01')$$, 'the Accounts view stays closed to them, for themselves too', 'FORBIDDEN');
select test.login('sa');
select payroll_settings_set(false, '2026-05-01', false, '18:30', '15:30', null);
select test.pr_wallet('pr_b'); select wallet_pin_unlock('4829');
select test.check(my_salary_wallet('2026-06-01') = '{"active": false}'::jsonb, 'switched off: no employee sees payroll figures');
select test.login('acc_m');
select test.must_fail($$select payroll_finalise('2026-06-01', array[test.id('pr_d')])$$, 'and nothing can be finalised', 'not switched on');
reset role;

select test.check((select bool_and(provolatile = 'v') and count(*) = 5 from pg_proc where prosrc like '%private.wallet_me()%' and pronamespace = 'public'::regnamespace), 'every function behind the Wallet PIN may write (PostgREST runs a stable one read-only, and the PIN check renews the unlock)');

\echo '   9. Two paid leaves a month: eligibility, the month of the confirmation, expiry'
select enabled, monthly_days, partial_month_rule, coalesce(accrual_start_month::text, '') as accrual_start_month from paid_leave_settings \gset old_
update paid_leave_settings set enabled = true, accrual_start_month = private.ist_month() - interval '3 months', monthly_days = 2, partial_month_rule = 'NEXT_FULL_MONTH', expire_at_month_end = false, expiry_from_month = null;
delete from hr_probation_cycles where profile_id in (test.id('pr_a'), test.id('pr_b'), test.id('pr_c'), test.id('pr_d'));
insert into hr_probation_cycles (employee_key, profile_id, employee_name, employee_email, employee_code, joining_date, probation_end, status)
select test.id(n)::text, test.id(n), n, n || '@example.com', n, j, (j + interval '6 months')::date, 'PENDING'
  from (values ('pr_a', (private.ist_month() - interval '9 months')::date), ('pr_b', (private.ist_month() - interval '9 months')::date), ('pr_c', (private.ist_month() - interval '2 months')::date), ('pr_d', (private.ist_month() - interval '9 months')::date)) v(n, j);
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select paid_leave_expiry_set(true, '2030-01-01')$$, 'an employee cannot change the policy', 'FORBIDDEN');
select test.login('sa');
select test.must_fail(format($$select paid_leave_expiry_set(true, %L)$$, (date_trunc('month', now()) - interval '2 months')::date), 'the expiry never reaches back', 'this month or a later');
select paid_leave_expiry_set(true, (now() at time zone 'Asia/Kolkata')::date);
select test.login('pr_a');
select test.check((my_paid_leave_balance() ->> 'available')::numeric = 0, 'six months done, not confirmed by HR: no paid leave');
select test.must_fail(format($$select submit_paid_leave_request('FULL_DAY', %L, %L, null, 'Family function')$$, private.office_today() + 1, private.office_today() + 1), 'and none can be asked for', 'confirmation');
reset role;
update hr_probation_cycles set probation_end = probation_end + 90 where profile_id = test.id('pr_b');
select private.paid_leave_accrue_all();
select test.check((private.paid_leave_balance_json(test.id('pr_b')) ->> 'available')::numeric = 0, 'an extended probation gives none');
update hr_probation_cycles set status = 'APPROVED', effective_date = private.office_today(), approved_at = now() where profile_id in (test.id('pr_a'), test.id('pr_c'));
select test.check((select sum(days) from paid_leave_ledger where profile_id = test.id('pr_a')) = 2, 'confirmed today, in the middle of a month: both leaves at once');
select test.check((select count(*) from paid_leave_ledger where profile_id = test.id('pr_c')) = 0, 'confirmed before six months are done: still none');
select private.paid_leave_accrue_all(); select private.paid_leave_accrue_all();
select test.check((select count(*) from paid_leave_ledger where profile_id = test.id('pr_a')) = 1, 'the nightly run credits nothing twice');
-- as if the policy and the confirmation were already running last month
update paid_leave_settings set expiry_from_month = private.ist_month() - interval '1 month';
update hr_probation_cycles set status = 'APPROVED', effective_date = (private.ist_month() - interval '1 month')::date, approved_at = now() where profile_id = test.id('pr_d');
select test.check((select count(*) filter (where entry_type = 'MONTHLY_CREDIT') = 2 and count(*) filter (where entry_type = 'MONTHLY_EXPIRY' and days = -2) = 1 from paid_leave_ledger where profile_id = test.id('pr_d')),
  'last month''s two unused leaves expired, this month''s two are there');
select test.check((private.paid_leave_balance_json(test.id('pr_d')) ->> 'available')::numeric = 2, 'no carry forward: 2, not 4');
insert into paid_leave_ledger (profile_id, entry_type, days, entry_month, note) values (test.id('pr_d'), 'OPENING_BALANCE', 3, private.ist_month() - interval '1 month', 'Earlier entitlement');
select private.paid_leave_accrue_all();
select test.check((private.paid_leave_balance_json(test.id('pr_d')) ->> 'available')::numeric = 5 and (private.paid_leave_balance_json(test.id('pr_d')) ->> 'carriedForward')::numeric = 3, 'an earlier entitlement is kept apart and never expires here');
-- a leave next month uses next month's two
select private.payroll_month_end(private.office_today()) as mend \gset
set role authenticated;
select test.login('pr_a');
select test.must_fail(format($$select submit_paid_leave_request('FULL_DAY', %L, %L, null, 'Across the month end')$$, :'mend', :'mend'::date + 1), 'a paid request stays in one month', 'each month');
reset role;
select (private.ist_month() + interval '1 month')::date + 7 + (8 - extract(isodow from (private.ist_month() + interval '1 month')::date + 7)::int) as nextmon \gset
set role authenticated;
select test.login('pr_a');
select submit_paid_leave_request('FULL_DAY', :'nextmon', :'nextmon', null, 'Next month') ->> 'id' as lv \gset
select submit_paid_leave_request('HALF_DAY', :'nextmon'::date + 1, null, 'MORNING', 'Next month half') ->> 'id' as lv2 \gset
select test.must_fail(format($$select submit_paid_leave_request('FULL_DAY', %L, %L, null, 'One more day')$$, :'nextmon'::date + 2, :'nextmon'::date + 2), 'beyond the two days: unpaid leave', '0.5 paid leave');
reset role;
update leave_requests set status = 'APPROVED' where id in (:'lv', :'lv2');
select test.check((select sum(days) from paid_leave_ledger where profile_id = test.id('pr_a') and entry_month = (private.ist_month() + interval '1 month')::date) = -1.5
   and (private.paid_leave_balance_json(test.id('pr_a')) ->> 'available')::numeric = 2, 'a day and a half are taken from the month of the leave; this month keeps its 2');

-- leave the shared settings as they were
update paid_leave_settings set enabled = :'old_enabled', monthly_days = :'old_monthly_days', partial_month_rule = :'old_partial_month_rule', accrual_start_month = nullif(:'old_accrual_start_month', '')::date,
  expire_at_month_end = false, expiry_from_month = null;
delete from office_holidays where name = 'Payroll test holiday';
\echo '=== SALARY AND PAYROLL TESTS PASSED ==='

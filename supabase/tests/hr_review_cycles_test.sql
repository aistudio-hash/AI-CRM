-- =============================================================================
-- Employee confirmation reviews (20270312000100), HR-only since 20270321000100: T-10 / T-4 reminders to HR, HR's Confirm button (Pending and
-- Overdue), the final decision (confirm, extend, on hold) without Department Head / CEO reports; the Department Head / CEO evaluations,
-- revision and reassignment on an internship cycle; the attendance day engine and the holiday calendar.
-- "Today" of the planner is injected (hr_schedule_emails(p_today)); no e-mail is sent: only the queue is exercised.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 140. Employee confirmation reviews'
reset role;
-- other suites re-run older migrations (which redefine some of these functions): this one runs its own, twice (safe to run again)
-- the older migration below knows fewer e-mail kinds: take out what the day-before reminders (20270713000100) queued in other suites
delete from hr_email_events where kind in ('BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR');
\i supabase/migrations/20270312000100_employee_review_cycles.sql
\i supabase/migrations/20270312000100_employee_review_cycles.sql
\i supabase/migrations/20270321000100_hr_only_employee_confirmation.sql
\i supabase/migrations/20270321000100_hr_only_employee_confirmation.sql
-- ... and the HR team's Confirm (20270420000100), the latest definition of the confirmation functions
\i supabase/migrations/20270420000100_hr_team_can_confirm_employees.sql
\i supabase/migrations/20270420000100_hr_team_can_confirm_employees.sql
-- 10 Dec 2026: the HR Assistant (every HR member who is not a Recruiter) has the HR Head's powers
\i supabase/migrations/20270427000100_hr_assistant_has_hr_head_powers.sql
\i supabase/migrations/20270427000100_hr_assistant_has_hr_head_powers.sql
-- 10 Dec 2026: without an HR Head the HR Assistant is the HR reviewer
\i supabase/migrations/20270428000200_hr_reviewer_without_head.sql
\i supabase/migrations/20270428000200_hr_reviewer_without_head.sql

create or replace function test.as_id(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false)
$$;
grant execute on function test.as_id(uuid) to authenticated;

-- people: employees in Whatsbox Sales (Department Head dh_wbx), a CEO for Whatsbox Sales, an HR Assistant (not a decider)
do $$
begin
  if not exists (select 1 from test.users where name = 'rv_ceo') then
    perform test.create_auth_user('rv_ceo', 'rv.ceo@amuwa.com', '{"full_name":"RV Whatsbox CEO"}', jsonb_build_object('provisioned_by', test.id('sa'),
      'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('whatsbox'), 'provisioned_head_division', 'SALES', 'provisioned_operations_head', true));
    perform test.create_auth_user('rv_hrtm', 'rv.hrtm@amuwa.com', '{"full_name":"RV HR Assistant"}', jsonb_build_object('provisioned_by', test.id('hr_head'),
      'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)));
    perform test.create_auth_user(n, n || '@rv.example', jsonb_build_object('full_name', 'RV ' || initcap(replace(n, 'rv_', ''))),
      jsonb_build_object('provisioned_by', test.id('th_wbx'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('whatsbox', 'Sales')))
      from unnest(array['rv_emp', 'rv_two', 'rv_three', 'rv_late', 'rv_gap', 'rv_left', 'rv_jan', 'rv_up']) n;
  end if;
end $$;
update profiles set status = 'ACTIVE', is_operations_head = true where id = test.id('rv_ceo');
delete from operations_head_departments where profile_id = test.id('rv_ceo');
insert into operations_head_departments (profile_id, department_id, division) values (test.id('rv_ceo'), test.dept('whatsbox'), 'SALES');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'rv\_%');
delete from employee_personal_details where profile_id in (select id from test.users where name like 'rv\_%');
insert into employee_personal_details (profile_id, joining_date) values
  (test.id('rv_emp'), date '2026-09-14'),    -- 6 months -> 14 Mar 2027
  (test.id('rv_two'), date '2026-09-20'),    -- 20 Mar 2027
  (test.id('rv_three'), date '2026-09-25'),  -- 25 Mar 2027
  (test.id('rv_late'), date '2026-09-10'),   -- 10 Mar 2027: found late (fewer than 10 days left)
  (test.id('rv_gap'), date '2026-09-07'),    -- 7 Mar 2027: missed runs, only the current stage
  (test.id('rv_left'), date '2026-09-16'),
  (test.id('rv_jan'), date '2026-08-31'),    -- month end -> 28 Feb 2027
  (test.id('rv_up'), date '2026-10-20');     -- 20 Apr 2027: still Upcoming when HR confirms it
update profiles set status = 'REVOKED' where id = test.id('rv_left');

create or replace function test.cyc(p text) returns uuid language sql stable security definer as
  $$ select id from hr_probation_cycles where profile_id = test.id(p) order by created_at desc limit 1 $$;
create or replace function test.rv_ev(p_kind text, p text, p_role text default null) returns bigint language sql stable security definer as
  $$ select count(*) from hr_email_events where kind = p_kind and cycle_id = test.cyc(p) and (p_role is null or payload ->> 'recipientRole' = p_role) $$;
create or replace function test.hr_n() returns bigint language sql stable as
  $$ select count(*) from private.hr_notify_recipients() $$;
-- the planner runs as the service, with nobody signed in
create or replace function test.sched(p date) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', false);
  return hr_schedule_emails(p);
end $$;
grant execute on all functions in schema test to authenticated;

\echo '   dates and the start of the review'
select test.sched(date '2027-03-01');
select test.check((select probation_end = date '2027-03-14' and original_end = date '2027-03-14' and cycle_type = 'PROBATION' and review_round = 1
                     from hr_probation_cycles where id = test.cyc('rv_emp')), 'six calendar months from joining (14 Sep -> 14 Mar), original date kept');
select test.check((select probation_end = date '2027-02-28' from hr_probation_cycles where id = test.cyc('rv_jan')), 'a 31 August joiner is due on 28 February (month end)');
select test.check(test.cyc('rv_left') is null, 'an inactive employee gets no review');
select test.check((select review_started_at is null from hr_probation_cycles where id = test.cyc('rv_emp')) and test.rv_ev('REVIEW_FIRST', 'rv_emp') = 0,
  'eleven days or more before: no review and no reminder yet');
-- rv_late: 9 days left on the first run (found late) -> first stage with the real number of days
select test.check(test.rv_ev('REVIEW_FIRST', 'rv_late') > 0 and (select bool_and((payload ->> 'daysLeft')::int = 9) from hr_email_events where cycle_id = test.cyc('rv_late') and kind = 'REVIEW_FIRST'),
  'a cycle found with 9 days left gets the first reminder saying 9 days (never "10")');
-- rv_gap: 6 days left now; the planner did not run for a week -> next run is at 3 days left: only the second stage
select test.check(test.rv_ev('REVIEW_FIRST', 'rv_gap') > 0, 'rv_gap got its first reminder at 6 days');
delete from hr_email_events where cycle_id = test.cyc('rv_gap');
delete from hr_review_notice_log where cycle_id = test.cyc('rv_gap');
update hr_probation_cycles set review_started_at = null where id = test.cyc('rv_gap');
select test.sched(date '2027-03-04');
select test.check(test.rv_ev('REVIEW_FIRST', 'rv_gap') = 0 and test.rv_ev('REVIEW_SECOND', 'rv_gap') > 0,
  'after downtime only the current (second) stage goes out, not both together');

select test.check((select review_started_at is not null and dh_reviewer_id is null and ceo_reviewer_id is null and hr_reviewer_id is not null and config_issue is null
                     from hr_probation_cycles where id = test.cyc('rv_emp')),
  'ten days before: the review starts with HR only (20270321000100: no Department Head or CEO reviewer, so no "reviewer missing")');
select test.check(test.rv_ev('REVIEW_FIRST', 'rv_emp', 'HR') = test.hr_n() and test.rv_ev('REVIEW_FIRST', 'rv_emp', 'DH') = 0 and test.rv_ev('REVIEW_FIRST', 'rv_emp', 'CEO') = 0,
  'the first reminder goes to HR only');
select test.check((select bool_and((payload ->> 'daysLeft')::int = 10 and payload ->> 'employeeName' = 'RV Emp' and payload ->> 'department' = 'Whatsbox'
                                    and payload ->> 'joiningDate' = '2026-09-14' and payload ->> 'probationEndDate' = '2027-03-14' and payload ->> 'reviewPath' = '/?review=' || test.cyc('rv_emp')
                                    and payload ->> 'hrStatus' = 'NOT_STARTED' and send_after = timestamptz '2027-03-04 10:00:00+05:30')
                     from hr_email_events where cycle_id = test.cyc('rv_emp') and kind = 'REVIEW_FIRST'),
  'it carries the employee, dates, days left (10), the HR status and the link, at 10:00 India time');
select test.check((select count(*) = 0 from notifications where type = 'EMPLOYEE_REVIEW_REMINDER' and entity_id = test.cyc('rv_emp') and recipient_id = test.id('dh_wbx')),
  'the Department Head gets no reminder for a confirmation');
select test.check((select count(*) >= 1 from notifications where type = 'EMPLOYEE_REVIEW_REMINDER' and entity_id = test.cyc('rv_emp') and body like 'Please confirm the employee in Employee Confirmations%'),
  'HR''s in-app reminder asks HR to confirm');
select test.sched(date '2027-03-04');
select test.sched(date '2027-03-05');
select test.check((select count(*) from hr_email_events where kind in ('REVIEW_FIRST', 'REVIEW_SECOND') and cycle_id = test.cyc('rv_emp')) = test.hr_n(),
  'running the planner again (same day, next day) sends nothing twice');

\echo '   who may open a review; no Department Head / CEO stage'
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select hr_review_detail(test.cyc('rv_emp'))$$, 'an employee of another department cannot open it', 'not found');
select test.check(jsonb_array_length(hr_reviews_list() -> 'rows') = 0, 'nor list it');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_emp'))$$, 'nor confirm it', 'not found');
select test.login('rv_emp');
select test.must_fail($$select hr_review_detail(test.cyc('rv_emp'))$$, 'the employee cannot open their own review', 'not found');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_emp'))$$, 'nor confirm themselves', 'not found');
select test.login('dh_wab');
select test.must_fail($$select hr_review_detail(test.cyc('rv_emp'))$$, 'another department''s head cannot open it', 'not found');
select test.login('dh_wbx');
select test.check((select count(*) = 0 from jsonb_array_elements(hr_review_my_queue() -> 'rows') r where r ->> 'id' = test.cyc('rv_emp')::text),
  'the Department Head has no confirmation in their review queue');
select test.check(not (hr_review_detail(test.cyc('rv_emp')) ->> 'canDecide')::boolean, 'the Department Head can read it but does not decide');
select test.must_fail($$select hr_review_save(test.cyc('rv_emp'), 'DH', '{"ratings":{"work_quality":4},"recommendation":"CONFIRM","submit":true}')$$,
  'no Department Head report is taken for a confirmation', 'approved by HR only');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_emp'))$$, 'the Department Head cannot confirm (no bypass of HR)', 'FORBIDDEN');
select test.must_fail($$select hr_confirm_probation(test.cyc('rv_emp'))$$, 'not through the old Confirm either', 'FORBIDDEN');
select test.must_fail($$select hr_review_decide(test.cyc('rv_emp'), '{"decision":"CONFIRM","reason":"All good here"}')$$, 'nor record the decision', 'FORBIDDEN');
select test.login('th_wbx');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_emp'))$$, 'a Team Lead cannot confirm', 'not found');
select test.as_id(test.id('rv_ceo'));
select test.must_fail($$select hr_review_save(test.cyc('rv_emp'), 'CEO', '{"ratings":{"overall":3}}')$$, 'no CEO report is taken for a confirmation', 'approved by HR only');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_emp'))$$, 'the CEO does not confirm either', 'FORBIDDEN');
select test.login('rv_hrtm');
select test.must_fail($$select hr_review_reassign(test.cyc('rv_emp'), 'DH', test.id('dh_wbx'), 'add one')$$, 'HR cannot assign a Department Head reviewer to a confirmation', 'approved by HR only');
-- an HR Assistant (a Team Member of the HR department, 'Team Member' on screen) confirms since 20270420000100 (proved below), and since 20270427000100
-- (no HR Head at the company) also records the final decisions (Extend / Not confirm / Hold); not done here, so the cycle stays open for what follows
select test.check((hr_reviews_list() ->> 'canConfirm')::boolean, 'an HR Assistant sees the Confirm button');
select test.check((hr_review_detail(test.cyc('rv_emp')) ->> 'canDecide')::boolean, 'and may record the final decision (the HR Head''s powers)');
select test.login('hr_head');
select test.check((hr_review_detail(test.cyc('rv_emp')) ->> 'overall') = 'AWAITING_HR_DECISION', 'a started confirmation waits for HR alone');
select test.check((hr_reviews_list() ->> 'canConfirm')::boolean, 'the HR Department Head sees the Confirm button');
reset role;

\echo '   the second reminder: HR only'
-- rv_two becomes an internship (test only): the Department Head / CEO report mechanics are exercised on it below
update hr_probation_cycles set cycle_type = 'INTERNSHIP', period_months = 3 where id = test.cyc('rv_two');
select test.sched(date '2027-03-10');
select test.check(test.rv_ev('REVIEW_SECOND', 'rv_emp', 'HR') = test.hr_n() and test.rv_ev('REVIEW_SECOND', 'rv_emp', 'DH') = 0 and test.rv_ev('REVIEW_SECOND', 'rv_emp', 'CEO') = 0,
  'four days before: the second reminder to HR only');
select test.check((select (payload ->> 'daysLeft')::int = 4 from hr_email_events where cycle_id = test.cyc('rv_emp') and kind = 'REVIEW_SECOND' limit 1), 'with the real days left');
select test.check(test.rv_ev('REVIEW_FIRST', 'rv_two', 'DH') = 1 and test.rv_ev('REVIEW_FIRST', 'rv_two', 'CEO') = 1,
  'an internship review still asks the Department Head and the CEO');

\echo '   HR''s Confirm button: Pending and Overdue, saved, history kept, once only'
-- rv_gap's confirmation date is made to lie 21 days in the past (test only), so it is Overdue today
update hr_probation_cycles set probation_end = private.hr_today() - 21, original_end = private.hr_today() - 21 where id = test.cyc('rv_gap');
create temp table rv_gap_before as select joining_date, probation_end, original_end from hr_probation_cycles where id = test.cyc('rv_gap');
grant all on rv_gap_before to authenticated;
set role authenticated;
select test.login('hr_head');
select test.check((select count(*) = 1 from jsonb_array_elements(hr_reviews_list('{"window":"OVERDUE"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_gap')::text),
  'the overdue employee is in the Overdue list');
select test.check((select r ->> 'overall' = 'UPCOMING' and r -> 'hr' ->> 'status' = 'NOT_STARTED' from jsonb_array_elements(hr_reviews_list() -> 'rows') r where r ->> 'id' = test.cyc('rv_up')::text),
  'a later employee is Pending (Upcoming) with HR approval not started');
create temp table rv_conf as select hr_review_confirm(test.cyc('rv_gap'), 'Confirmed after the overdue review') as j;
grant all on rv_conf to authenticated;
select test.check((select j ->> 'status' = 'CONFIRMING' and j ->> 'overall' = 'CONFIRMING' and j -> 'hr' ->> 'status' = 'CONFIRMED' and (j ->> 'confirmedDaysLate')::int = 21
                          and j -> 'confirmedBy' ->> 'id' = test.id('hr_head')::text and j ->> 'confirmedAt' is not null and j ->> 'duplicate' is null from rv_conf),
  'HR confirms an Overdue employee: Confirmed, by whom and when, 21 days late');
select test.check((select count(*) = 0 from jsonb_array_elements(hr_reviews_list('{"window":"OVERDUE"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_gap')::text)
              and (select count(*) = 1 from jsonb_array_elements(hr_reviews_list('{"window":"CONFIRMED"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_gap')::text),
  'they leave the Overdue list and are listed as Confirmed');
select test.check((hr_review_confirm(test.cyc('rv_gap')) ->> 'duplicate')::boolean, 'a second press (double click, retry) changes nothing');
select test.check(hr_review_confirm(test.cyc('rv_up')) -> 'hr' ->> 'status' = 'CONFIRMED', 'HR confirms a Pending (Upcoming) employee too, with no Department Head or CEO report');
reset role;
select test.check((select c.joining_date = b.joining_date and c.probation_end = b.probation_end and c.original_end = b.original_end and c.effective_date = b.probation_end
                          and c.status = 'CONFIRMING' and c.approved_by = test.id('hr_head') and c.approved_at is not null and c.decision = 'CONFIRM'
                     from hr_probation_cycles c, rv_gap_before b where c.id = test.cyc('rv_gap')),
  'saved in the database: the joining date and the due date are unchanged; the approver and the time are recorded');
select test.check((select count(*) = 1 and bool_and(details ->> 'wasOverdue' = 'true' and (details ->> 'daysOverdue')::int = 21 and details ->> 'previousStatus' = 'OVERDUE'
                                               and decided_by = test.id('hr_head'))
                     from hr_review_decisions where cycle_id = test.cyc('rv_gap')),
  'one decision record keeps the history that the employee was overdue');
select test.check((select count(*) = 1 from hr_probation_cycles where profile_id = test.id('rv_gap')), 'no second confirmation record was created');
select test.check((select count(*) = 1 from hr_email_events where kind = 'CONFIRMATION_EMPLOYEE' and cycle_id = test.cyc('rv_gap')), 'one confirmation e-mail is queued (not two)');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_CONFIRMED_BY_HR' and entity_id = test.cyc('rv_gap') and metadata ->> 'before' = 'OVERDUE'),
  'the confirmation is audited once, with the status before');
select test.sched(private.hr_today() + 7);
select test.check((select status = 'CONFIRMING' from hr_probation_cycles where id = test.cyc('rv_gap')) and
                  (select count(*) = 0 from hr_email_events where kind = 'PROBATION_OVERDUE_HR' and cycle_id = test.cyc('rv_gap') and created_at > (select approved_at from hr_probation_cycles where id = test.cyc('rv_gap'))),
  'a later planner run never makes the confirmed employee overdue again');
update hr_email_events set send_after = now() - interval '1 minute' where cycle_id = test.cyc('rv_gap') and kind in ('CONFIRMATION_EMPLOYEE', 'CONFIRMATION_HR') and status = 'PENDING';
select hr_email_claim_cycle(test.cyc('rv_gap'), 'live');
select hr_email_finish(id, 'SENT', 'ok') from hr_email_events where cycle_id = test.cyc('rv_gap') and status = 'SENDING';
select test.check((select status = 'APPROVED' from hr_probation_cycles where id = test.cyc('rv_gap')), 'once the e-mail is sent the employee is confirmed (APPROVED, as before)');
set role authenticated;
select test.login('hr_head');
select test.check((hr_review_confirm(test.cyc('rv_gap')) ->> 'duplicate')::boolean and (hr_review_detail(test.cyc('rv_gap')) -> 'hr' ->> 'status') = 'CONFIRMED',
  'still Confirmed, and pressing again does nothing');
select test.must_fail($$select hr_review_confirm(gen_random_uuid())$$, 'an unknown record is not found', 'not found');
reset role;

\echo '   HR team members confirm too (20270420000100); a Recruiter, a Team Lead and everybody else still cannot'
do $$
begin
  if not exists (select 1 from test.users where name = 'rv_recr') then
    perform test.create_auth_user('rv_recr', 'rv.recr@amuwa.com', '{"full_name":"RV HR Recruiter"}', jsonb_build_object('provisioned_by', test.id('hr_head'),
      'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)));
  end if;
end $$;
update profiles set status = 'ACTIVE', hr_sub_role = 'HR_RECRUITER' where id = test.id('rv_recr');
-- rv_jan's confirmation date is made 12 days past (test only): an Overdue employee for the HR Assistant to confirm
update hr_probation_cycles set probation_end = private.hr_today() - 12, original_end = private.hr_today() - 12 where id = test.cyc('rv_jan');
set role authenticated;
select test.login('rv_hrtm');
select test.check((hr_reviews_list() ->> 'canConfirm')::boolean
              and (select count(*) = 1 from jsonb_array_elements(hr_reviews_list('{"window":"OVERDUE"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_jan')::text),
  'the HR Assistant sees the Confirm button and the overdue employee');
create temp table rv_hrtm_conf as select hr_review_confirm(test.cyc('rv_jan'), 'Confirmed by the HR Assistant') as j;
grant all on rv_hrtm_conf to authenticated;
select test.check((select j ->> 'status' = 'CONFIRMING' and j ->> 'overall' = 'CONFIRMING' and j -> 'hr' ->> 'status' = 'CONFIRMED' and (j ->> 'confirmedDaysLate')::int = 12
                          and j -> 'confirmedBy' ->> 'id' = test.id('rv_hrtm')::text and j ->> 'confirmedAt' is not null and j ->> 'duplicate' is null from rv_hrtm_conf),
  'the HR Assistant confirms an Overdue employee: Confirmed, by whom and when, 12 days late');
select test.check((select count(*) = 0 from jsonb_array_elements(hr_reviews_list('{"window":"OVERDUE"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_jan')::text)
              and (select count(*) = 1 from jsonb_array_elements(hr_reviews_list('{"window":"CONFIRMED"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_jan')::text),
  'they leave the Overdue list and are listed as Confirmed');
select test.check((hr_review_confirm(test.cyc('rv_jan')) ->> 'duplicate')::boolean, 'a second press by the HR Assistant changes nothing');
select test.must_fail($$select hr_confirm_probation(test.cyc('rv_jan'))$$, 'nor does the old Confirm start it twice', 'already in progress');
select test.must_fail($$select hr_review_decide(test.cyc('rv_emp'), '{"decision":"HOLD","reason":"Waiting for the project result","nextReviewDate":"2099-01-01"}')$$,
  'the final decisions (hold, extend, not confirm) are the HR Assistant''s too since 20270427000100: past the permission check, only the date is refused', 'Choose the next review date');
reset role;
select test.check((select status = 'CONFIRMING' and approved_by = test.id('rv_hrtm') and approved_at is not null and decided_by = test.id('rv_hrtm') and decision = 'CONFIRM'
                     from hr_probation_cycles where id = test.cyc('rv_jan')),
  'saved in the database: the HR Assistant is recorded as the approver, with the time');
select test.check((select count(*) = 1 from hr_email_events where kind = 'CONFIRMATION_EMPLOYEE' and cycle_id = test.cyc('rv_jan')), 'one confirmation e-mail is queued (not two)');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_CONFIRMED_BY_HR' and entity_id = test.cyc('rv_jan') and actor_id = test.id('rv_hrtm')),
  'the confirmation is audited once, with the HR Assistant as the actor');
-- never oneself, whoever the signed-in person is (the rule, on a copy of a cycle that belongs to the HR Assistant)
select test.as_id(test.id('rv_hrtm'));
select test.check(private.rv_can_confirm(c) and not private.rv_can_confirm(jsonb_populate_record(null::public.hr_probation_cycles, to_jsonb(c) || jsonb_build_object('profile_id', test.id('rv_hrtm')))),
  'an HR Assistant confirms other people, never themselves') from hr_probation_cycles c where c.id = test.cyc('rv_emp');
-- since 20270427000100 the HR Assistant has the HR Head's right on an internship too; the internship itself is refused by its type, as for the HR Head
select test.check((select cycle_type = 'INTERNSHIP' from hr_probation_cycles where id = test.cyc('rv_two')), 'fixture: rv_two is an internship');
select test.must_fail($$select hr_confirm_probation(test.cyc('rv_two'))$$, 'and an internship is not confirmed here', 'internship review');
set role authenticated;
select test.login('rv_recr');
select test.check(not (hr_reviews_list() ->> 'canConfirm')::boolean, 'an HR Recruiter does not get the Confirm button');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_emp'))$$, 'an HR Recruiter cannot confirm', 'not found|forbidden');
select test.must_fail($$select hr_confirm_probation(test.cyc('rv_emp'))$$, 'nor through the old Confirm', 'forbidden');
select test.login('th_wbx');
select test.check(not (hr_reviews_list() ->> 'canConfirm')::boolean, 'a Team Lead does not get the Confirm button');
select test.login('tm_a');
select test.check(not (hr_reviews_list() ->> 'canConfirm')::boolean, 'nor an ordinary Team Member');
select test.must_fail($$select hr_confirm_probation(test.cyc('rv_emp'))$$, 'who also cannot confirm through the old Confirm', 'forbidden');
reset role;
select test.check((select status = 'PENDING' from hr_probation_cycles where id = test.cyc('rv_emp')), 'none of the refused attempts changed the employee');

\echo '   extension without management reports, then the decision path'
insert into hr_email_events (event_key, kind, cycle_id, recipient_email, recipient_name, event_date, send_after, status)
values ('TEST_OBSOLETE:' || test.cyc('rv_emp'), 'REVIEW_SECOND', test.cyc('rv_emp'), 'x@rv.example', 'X', date '2027-03-12', now() + interval '1 day', 'PENDING');
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select hr_review_decide(test.cyc('rv_emp'), '{"decision":"EXTEND","reason":"Needs more time on targets","extensionMonths":"2"}')$$,
  'an extension records the improvement expected', 'improvement');
select test.check((select j ->> 'dueDate' = '2027-05-14' and (j ->> 'round')::int = 2 and j ->> 'originalEnd' = '2027-03-14' and j ->> 'status' = 'PENDING'
                     and j -> 'hr' ->> 'status' = 'NOT_STARTED' and jsonb_array_length(j -> 'extensions') = 1 and not (j -> 'decisions' -> 0 ->> 'exceptional')::boolean
                     from (select hr_review_decide(test.cyc('rv_emp'), '{"decision":"EXTEND","reason":"Needs more time on targets","extensionMonths":"2","expectations":"Reach 80% of the target","hrEvaluation":{"answers":{"observations":"Punctual"}}}') as j) x),
  'HR extends by two months without any Department Head / CEO report: new date 14 May, round 2, original 14 March kept');
reset role;
select test.check((select status = 'SKIPPED' and last_error like 'Superseded%' from hr_email_events where event_key = 'TEST_OBSOLETE:' || test.cyc('rv_emp')),
  'a reminder still queued for the old date is cancelled');
select test.check((select count(*) = 1 from hr_review_evaluations where cycle_id = test.cyc('rv_emp') and round = 1 and reviewer_role = 'HR' and status = 'SUBMITTED'),
  'HR''s round-1 notes are preserved');
select test.check((select count(*) = 1 from hr_probation_cycles where profile_id = test.id('rv_emp')), 'no second cycle was created');
select test.sched(date '2027-05-04');
select test.check((select count(*) = test.hr_n() from hr_email_events where cycle_id = test.cyc('rv_emp') and kind = 'REVIEW_FIRST' and event_key like '%:2:%'),
  'the reminders are recalculated for the revised date (round 2, ten days before 14 May, HR only)');
set role authenticated;
select test.login('hr_head');
select test.check(hr_review_decide(test.cyc('rv_emp'), '{"decision":"CONFIRM","reason":"Targets reached during the extension","effectiveDate":"2027-05-14","hrEvaluation":{"answers":{"finalAssessment":"Confirmed"}}}') ->> 'status' = 'CONFIRMING',
  'HR confirms in the review page too, with no management report (CONFIRMING until the confirmation e-mail is sent)');
select test.must_fail($$select hr_review_decide(test.cyc('rv_emp'), '{"decision":"CONFIRM","reason":"Again please confirm"}')$$, 'a decided review cannot be decided twice', 'already decided');
reset role;
select test.check((select decision = 'CONFIRM' and decided_by = test.id('hr_head') and effective_date = date '2027-05-14' and not decision_exceptional from hr_probation_cycles where id = test.cyc('rv_emp')),
  'the decision, the decision-maker and the effective date are recorded (not an exceptional decision)');
select test.check((select count(*) = 1 from hr_email_events where kind = 'CONFIRMATION_EMPLOYEE' and cycle_id = test.cyc('rv_emp')), 'one confirmation e-mail is queued');
select test.check((select count(*) = 2 from hr_review_decisions where cycle_id = test.cyc('rv_emp')), 'the decision history has the extension and the confirmation');
select test.check((select count(*) = 1 from audit_logs where action = 'EMPLOYEE_REVIEW_DECIDED' and entity_id = test.cyc('rv_emp') and metadata ->> 'decision' = 'CONFIRM'), 'audited');

\echo '   internship reviews keep the Department Head / CEO reports: missing reviewer, evaluation, revision, exceptional decision'
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('dh_wbx');
select test.sched(date '2027-03-10');
update profiles set status = 'ACTIVE' where id = test.id('dh_wbx');
select test.check((select config_issue = 'NO_DEPARTMENT_HEAD' and dh_reviewer_id is null from hr_probation_cycles where id = test.cyc('rv_two')),
  'no active Department Head: recorded as a configuration issue, not skipped');
select test.check((select count(*) = 1 from notifications where type = 'EMPLOYEE_REVIEW_CONFIG' and entity_id = test.cyc('rv_two') and recipient_id = test.id('hr_head')
                     and body like 'Reviewer missing (no Department Head)%'), 'and HR is told to assign one');
set role authenticated;
select test.login('rv_hrtm');
select test.must_fail($$select hr_review_reassign(test.cyc('rv_two'), 'DH', test.id('rv_two'), 'self')$$, 'the employee cannot review themselves', 'not the employee');
select test.check(hr_review_reassign(test.cyc('rv_two'), 'DH', test.id('dh_wbx'), 'Department Head is back') -> 'dh' -> 'reviewer' ->> 'id' = test.id('dh_wbx')::text,
  'HR reassigns the pending review');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_two'))$$, 'the Confirm button is not for internships', 'FORBIDDEN|internship review');
reset role;
select test.check((select config_issue is null from hr_probation_cycles where id = test.cyc('rv_two')), 'the configuration issue is cleared');
select test.check((select count(*) >= 1 from hr_review_assignments where cycle_id = test.cyc('rv_two') and changed_by = test.id('rv_hrtm') and to_id = test.id('dh_wbx')),
  'the assignment history is kept');
set role authenticated;
select test.login('dh_wbx');
select test.check((select count(*) = 1 from jsonb_array_elements(hr_review_my_queue() -> 'rows') r where r ->> 'id' = test.cyc('rv_two')::text and r ->> 'myRole' = 'DH'),
  'the Department Head finds the internship review in their queue');
select test.check(hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"work_quality":4,"attendance":null},"answers":{"strengths":"Fast learner"}}') -> 'dh' ->> 'status' = 'DRAFT',
  'a draft is saved and is not a submission');
select test.must_fail($$select hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"work_quality":4},"submit":true}')$$, 'submitting needs a recommendation', 'recommendation');
select test.must_fail($$select hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"work_quality":7},"recommendation":"COMPLETE","submit":true}')$$, 'ratings are 1 to 5', '1 to 5');
select test.must_fail($$select hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"work_quality":2},"recommendation":"NOT_CONTINUE","answers":{"recommendationReason":"no"},"submit":true}')$$,
  'not recommending needs a detailed reason', 'in detail');
select test.must_fail($$select hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"work_quality":3},"recommendation":"EXTEND","answers":{"recommendationReason":"Needs more time"},"submit":true}')$$,
  'an extension recommendation needs the duration and the improvement expected', 'duration');
select test.must_fail($$select hr_review_save(test.cyc('rv_two'), 'CEO', '{"ratings":{"work_quality":3}}')$$, 'the Department Head cannot write the CEO''s report', 'FORBIDDEN');
select test.check(hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"attendance":1},"answers":{"recommendationReason":"Absent on most days without informing anyone"},"recommendation":"NOT_CONTINUE","submit":true}') -> 'dh' ->> 'status' = 'SUBMITTED',
  'the Department Head submits');
select test.must_fail($$select hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"work_quality":1},"recommendation":"COMPLETE","submit":true}')$$,
  'a submitted report cannot be changed without a revision', 'return it for revision');
select test.login('rv_hrtm');
select test.check(hr_review_return(test.cyc('rv_two'), 'DH', 'Please add the key observations') -> 'dh' ->> 'status' = 'RETURNED', 'HR returns the report for revision');
select test.login('dh_wbx');
select test.check(hr_review_save(test.cyc('rv_two'), 'DH', '{"ratings":{"attendance":1},"answers":{"recommendationReason":"Absent on most days without informing anyone","observations":"12 absences"},"recommendation":"NOT_CONTINUE","submit":true}') -> 'dh' ->> 'status' = 'SUBMITTED',
  'the Department Head revises and submits again');
reset role;
select test.check((select count(*) = 2 from hr_review_evaluation_versions v join hr_review_evaluations e on e.id = v.evaluation_id where e.cycle_id = test.cyc('rv_two') and e.reviewer_role = 'DH'),
  'both submitted versions are kept');
select test.check((select count(*) >= 1 from notifications where type = 'EMPLOYEE_REVIEW_SUBMITTED' and recipient_id = test.id('hr_head') and entity_id = test.cyc('rv_two')
                     and body not like '%absences%'), 'HR is told, without the report''s content');
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select hr_review_decide(test.cyc('rv_two'), '{"decision":"NOT_CONTINUE","reason":"Attendance is far below what the role needs"}')$$,
  'without the CEO report an internship decision is refused by default', 'both needed');
select test.login('rv_hrtm');
-- since 20270427000100 the HR Assistant may also decide with a report missing (the HR Head's powers): past the permission check, only the short reason is refused
select test.must_fail($$select hr_review_decide(test.cyc('rv_two'), '{"decision":"NOT_CONTINUE","reason":"short","exceptional":true}')$$,
  'the HR Assistant may decide with a report missing (a reason is still required)', 'reason');
select test.login('rv_recr');
select test.must_fail($$select hr_review_decide(test.cyc('rv_two'), '{"decision":"NOT_CONTINUE","reason":"Attendance is far below what the role needs","exceptional":true}')$$,
  'an HR Recruiter may not', 'FORBIDDEN|not found');
select test.login('hr_head');
select test.must_fail($$select hr_review_decide(test.cyc('rv_two'), '{"decision":"NOT_CONTINUE","reason":"short","exceptional":true}')$$, 'a reason is required', 'reason');
select test.check(hr_review_decide(test.cyc('rv_two'), '{"decision":"NOT_CONTINUE","reason":"Attendance far below what the role needs; the CEO is on leave and agreed by phone","exceptional":true}') ->> 'status' = 'NOT_CONTINUED',
  'the HR Department Head records an exceptional decision with the documented reason');
reset role;
select test.check((select status = 'ACTIVE' from profiles where id = test.id('rv_two')), 'nobody is deactivated by the decision (the exit process is separate)');
select test.check((select decision_exceptional from hr_probation_cycles where id = test.cyc('rv_two')), 'the decision is marked exceptional');

\echo '   on hold, then confirmed by HR'
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select hr_review_decide(test.cyc('rv_three'), '{"decision":"HOLD","reason":"Waiting for the project result"}')$$, 'a hold needs the next review date', 'next review date');
select test.check(hr_review_decide(test.cyc('rv_three'), jsonb_build_object('decision', 'HOLD', 'reason', 'Waiting for the project result', 'nextReviewDate', private.hr_today() + 20)) ->> 'status' = 'ON_HOLD',
  'HR puts the decision on hold');
reset role;
select test.check((select hold_owner = test.id('hr_head') and hold_next_review = private.hr_today() + 20 from hr_probation_cycles where id = test.cyc('rv_three')),
  'the responsible person and the next review date are recorded');
select test.sched(private.hr_today() + 20);
select test.check((select count(*) = 1 from notifications where type = 'EMPLOYEE_REVIEW_HOLD_DUE' and entity_id = test.cyc('rv_three') and recipient_id = test.id('hr_head')),
  'on that date the case comes back to HR');
set role authenticated;
select test.login('hr_head');
select test.check((select count(*) >= 1 from jsonb_array_elements(hr_reviews_list('{"window":"PENDING_DECISION"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_three')::text),
  'and it is in HR''s pending decisions');
select test.check((select j ->> 'status' = 'CONFIRMING' and j ->> 'holdNextReview' is null from (select hr_review_confirm(test.cyc('rv_three')) as j) x),
  'HR confirms the employee on hold with the Confirm button');

\echo '   HR list, filters, failed e-mail visibility'
select test.check((hr_reviews_list() -> 'cards' ->> 'confirmed')::int >= 3 and (hr_reviews_list() -> 'cards' ->> 'extended')::int >= 1, 'the cards count confirmed and extended cases');
select test.check((select bool_and(r ->> 'department' = 'Whatsbox') from jsonb_array_elements(hr_reviews_list(jsonb_build_object('departmentId', test.dept('whatsbox'))) -> 'rows') r),
  'the department filter');
select test.check((select count(*) = 0 from jsonb_array_elements(hr_reviews_list('{"employee":"RV Emp","window":"OVERDUE"}') -> 'rows') r), 'the window filter');
reset role;
update hr_email_events set status = 'FAILED', last_error = 'SMTP error 550'
 where id = (select id from hr_email_events where cycle_id = test.cyc('rv_late') and kind = 'REVIEW_FIRST' order by id limit 1);
set role authenticated;
select test.login('hr_head');
select test.check((select count(*) = 1 from jsonb_array_elements(hr_review_detail(test.cyc('rv_late')) -> 'reminders') r where r ->> 'status' = 'FAILED' and r ->> 'error' = 'SMTP error 550'),
  'a reminder that could not be delivered is visible to HR');
select test.check((select count(*) = 0 from jsonb_array_elements(hr_reviews_list('{"pendingRole":"DH"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_late')::text),
  'the pending Department Head filter never lists a confirmation');
reset role;

\echo '   HR extends a probation (20270423000300): Extend, then Confirm'
-- the older migration below knows fewer e-mail kinds: take out what the day-before reminders (20270713000100) queued in other suites
delete from hr_email_events where kind in ('BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR');
\i supabase/migrations/20270423000300_hr_probation_extend.sql
\i supabase/migrations/20270423000300_hr_probation_extend.sql
reset role;
-- rv_late is made overdue by 20 days (test only)
update hr_probation_cycles set probation_end = private.hr_today() - 20, original_end = private.hr_today() - 20 where id = test.cyc('rv_late');
create temp table rv_x1_before as select probation_end as e from hr_probation_cycles where id = test.cyc('rv_late');
grant all on rv_x1_before to authenticated;
set role authenticated;
select test.login('rv_recr');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets')$$, 'an HR Recruiter cannot extend', 'not found|forbidden');
select test.login('th_wbx');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets')$$, 'a Team Lead cannot extend', 'not found|forbidden');
select test.login('tm_a');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets')$$, 'a Team Member of another department cannot extend', 'not found|forbidden');
select test.login('dh_wbx');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets')$$, 'the Department Head cannot extend', 'forbidden');
select test.as_id(test.id('rv_ceo'));
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets')$$, 'an Operations Head cannot extend', 'forbidden|not found');
select test.login('rv_late');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets')$$, 'the employee cannot extend their own probation', 'not found|forbidden');

select test.login('rv_hrtm');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), null, null, 'Needs more time on targets')$$, 'a duration or a date is needed', 'Choose an extension');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, current_date + 400, 'Needs more time on targets')$$, 'not both', 'Choose an extension');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 0, null, 'Needs more time on targets')$$, 'a zero extension is refused', '1 and 365');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, '  ')$$, 'a reason is needed', 'reason');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), null, private.hr_today() - 30, 'Needs more time on targets')$$, 'a date before the current end is refused', 'revised end date');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 30, null, 'Needs more time on targets', private.hr_today() - 3)$$, 'a stale screen (end date moved) is refused', 'changed');
select test.must_fail($$select hr_review_extend(test.cyc('rv_two'), 30, null, 'Needs more time on targets')$$, 'an internship is not extended here', 'internship|decided');
reset role;
select test.check((select count(*) = 0 from hr_review_extensions where cycle_id = test.cyc('rv_late')) and (select probation_end = e from hr_probation_cycles, rv_x1_before where id = test.cyc('rv_late')),
  'none of the refused attempts changed the date or wrote history');
select test.check((select count(*) = 0 from hr_email_events where kind = 'PROBATION_EXTENDED_EMPLOYEE' and cycle_id = test.cyc('rv_late')), 'nor queued an e-mail');

-- 15 days from an overdue date that stays in the past: still overdue, with the new date
set role authenticated;
select test.login('rv_hrtm');
create temp table rv_x1 as select hr_review_extend(test.cyc('rv_late'), 15, null, 'Targets missed; give one more cycle', private.hr_today() - 20) as j;
grant all on rv_x1 to authenticated;
select test.check((select (j ->> 'dueDate')::date = private.hr_today() - 5 and j ->> 'overall' = 'OVERDUE' and (j ->> 'round')::int = 2 and (j ->> 'extensionCount')::int = 1
                          and j ->> 'status' = 'PENDING' and (j ->> 'duplicate')::boolean = false from rv_x1),
  'a 15-day extension moves the date, keeps the employee Pending and still Overdue when the new date has passed');
select test.check((select (j ->> 'originalEnd')::date = private.hr_today() - 20 from rv_x1), 'the original end date is kept');
select test.check((hr_review_extend(test.cyc('rv_late'), 15, null, 'Targets missed; give one more cycle', private.hr_today() - 20) ->> 'duplicate')::boolean,
  'pressing the same extension twice returns the first one');
reset role;
select test.check((select count(*) = 1 from hr_review_extensions where cycle_id = test.cyc('rv_late')), 'and writes one history row, not two');
select test.check((select count(*) = 1 from hr_email_events where kind = 'PROBATION_EXTENDED_EMPLOYEE' and cycle_id = test.cyc('rv_late')), 'and queues one e-mail, not two');

-- a second extension to a date in the future: no longer overdue
set role authenticated;
select test.login('rv_hrtm');
create temp table rv_x2 as select hr_review_extend(test.cyc('rv_late'), 30, null, 'Improvement plan agreed with the team lead', private.hr_today() - 5) as j;
grant all on rv_x2 to authenticated;
select test.check((select (j ->> 'dueDate')::date = private.hr_today() + 25 and j ->> 'overall' <> 'OVERDUE' and (j ->> 'daysLeft')::int = 25 and (j ->> 'extensionCount')::int = 2 from rv_x2),
  'a 30-day extension to a future date removes the Overdue state (25 days left)');
select test.check((select count(*) = 0 from jsonb_array_elements(hr_reviews_list('{"window":"OVERDUE"}') -> 'rows') r where r ->> 'id' = test.cyc('rv_late')::text),
  'the employee leaves the Overdue list');
select test.check((select (r ->> 'extensionCount')::int = 2 from jsonb_array_elements(hr_reviews_list() -> 'rows') r where r ->> 'id' = test.cyc('rv_late')::text),
  'and the list shows the employee as extended');
reset role;
select test.check((select count(*) = 2 and bool_and(decided_by = test.id('rv_hrtm')) and min(old_end) = private.hr_today() - 20 and max(new_end) = private.hr_today() + 25
                     from hr_review_extensions where cycle_id = test.cyc('rv_late')),
  'the history keeps both extensions: old date, new date and the HR user who approved');
select test.check((select count(*) = 2 and bool_and(details ->> 'source' = 'HR_EXTEND') from hr_review_decisions where cycle_id = test.cyc('rv_late') and decision = 'EXTEND'),
  'the decision log records both');
select test.check((select count(*) = 2 and bool_and(actor_id = test.id('rv_hrtm')) from audit_logs where action = 'EMPLOYEE_PROBATION_EXTENDED' and entity_id = test.cyc('rv_late')),
  'each extension is audited with the HR user as actor');
select test.check((select count(*) = 2 and bool_and(status = 'PENDING') and bool_and(recipient_email = 'rv.late@rv.example' or recipient_email like '%@%')
                     from hr_email_events where kind = 'PROBATION_EXTENDED_EMPLOYEE' and cycle_id = test.cyc('rv_late')),
  'one e-mail per extension is queued for the employee');
select test.check((select (payload ->> 'probationEndDate')::date = private.hr_today() + 25 and (payload ->> 'previousDueDate')::date = private.hr_today() - 5 and payload ->> 'employeeName' is not null
                     from hr_email_events where event_key = 'PROBATION_EXTENDED_EMPLOYEE:' || test.cyc('rv_late') || ':2'),
  'the e-mail carries the revised date');
select test.check((select count(*) = 0 from hr_email_events where cycle_id = test.cyc('rv_late') and kind = 'CONFIRMATION_EMPLOYEE'), 'an extension sends no confirmation e-mail');

-- the employee is still eligible: Confirm works after an extension; after that no more extensions
set role authenticated;
select test.login('rv_hrtm');
select test.check(hr_review_confirm(test.cyc('rv_late'), 'Confirmed after the extension') ->> 'status' = 'CONFIRMING', 'Confirm still works after an extension');
select test.must_fail($$select hr_review_extend(test.cyc('rv_late'), 15, null, 'Too late to extend now')$$, 'a confirmed employee can no longer be extended', 'already confirmed');
reset role;
select test.check((select count(*) = 1 from hr_email_events where kind = 'CONFIRMATION_EMPLOYEE' and cycle_id = test.cyc('rv_late')), 'and exactly one confirmation e-mail is queued');
-- later suites re-run the older migration that holds the shorter list of e-mail kinds: the queued extension e-mails (test data) are removed so it still applies
delete from hr_email_events where kind = 'PROBATION_EXTENDED_EMPLOYEE';

\echo '   attendance day engine and holidays'
delete from office_holidays where day in (date '2026-11-02');
insert into office_holidays (day, name) values (date '2026-11-02', 'Test Holiday');
delete from attendance_records where profile_id = test.id('rv_jan') and attendance_date between date '2026-11-02' and date '2026-11-04';
insert into attendance_records (profile_id, attendance_date, punch_in_at, punch_out_at) values
  (test.id('rv_jan'), date '2026-11-03', timestamptz '2026-11-03 10:05+05:30', null),
  (test.id('rv_jan'), date '2026-11-04', timestamptz '2026-11-04 10:45+05:30', timestamptz '2026-11-04 18:00+05:30');
delete from attendance_lunches where profile_id = test.id('rv_jan') and attendance_date = date '2026-11-04';
insert into attendance_lunches (profile_id, attendance_date, started_at, ended_at) values
  (test.id('rv_jan'), date '2026-11-04', timestamptz '2026-11-04 13:00+05:30', timestamptz '2026-11-04 13:40+05:30'),
  (test.id('rv_jan'), date '2026-11-04', timestamptz '2026-11-04 13:30+05:30', timestamptz '2026-11-04 14:00+05:30');
select test.check((select status = 'HOLIDAY' and not scheduled and holiday = 'Test Holiday' from private.att_day_rows(date '2026-11-02', date '2026-11-02', array[test.id('rv_jan')])),
  'a holiday in the calendar is a holiday, not an absence');
select test.check((select status = 'MISSING_PUNCH_OUT' and gross_minutes is null and net_minutes is null and incomplete from private.att_day_rows(date '2026-11-03', date '2026-11-03', array[test.id('rv_jan')])),
  'a missing Punch Out is marked incomplete and no hours are invented');
select test.check((select status = 'LATE' and late_minutes = 15 and break_minutes = 60 and break_count = 2 and gross_minutes = 435 and net_minutes = 375
                     from private.att_day_rows(date '2026-11-04', date '2026-11-04', array[test.id('rv_jan')])),
  'overlapping breaks are counted once (13:00-14:00 = 60 min); net = gross - breaks; late after 10:30');
select test.check(not private.office_working_day(date '2026-11-02'), 'the holiday is not a working day for the reminders either');
select test.check((select status = 'NOT_JOINED' from private.att_day_rows(date '2026-08-30', date '2026-08-30', array[test.id('rv_jan')])), 'before joining: not counted');
delete from office_holidays where day = date '2026-11-02';
delete from attendance_records where profile_id = test.id('rv_jan') and attendance_date between date '2026-11-03' and date '2026-11-04';
delete from attendance_lunches where profile_id = test.id('rv_jan') and attendance_date = date '2026-11-04';

\echo '=== EMPLOYEE CONFIRMATION REVIEW TESTS PASSED ==='

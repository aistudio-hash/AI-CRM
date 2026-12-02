-- =============================================================================
-- HR Team Members + Internship Reviews Confirm (migration 20270324000100): the Team Members list and its Intern / Employee member type, the
-- 3-month completion date, overdue, the e-mail status and retry, Confirm (only once the completion date is reached; the overdue status goes away
-- for good; the dates and the e-mail history are kept), and who may do it (only the HR members named for intern management).
-- Runs after hr_intern_management_test (which re-runs 20270320000100), so this migration is applied again first (also proving it runs twice).
-- Uses hr_head (another HR member) and th_wbx; creates its own people (tmx_hr, tmx_a, tmx_b, tmx_c).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- HR Team Members and internship Confirm'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270324000100_hr_team_members_intern_confirm.sql
\i supabase/migrations/20270324000100_hr_team_members_intern_confirm.sql

do $$
begin
  if not exists (select 1 from test.users where name = 'tmx_hr') then
    perform test.create_auth_user('tmx_hr', 'tmx.hr@tm.example', '{"full_name":"TM HR Member"}',
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER',
                         'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)));
    perform test.create_auth_user(n, n || '@tm.example', jsonb_build_object('full_name', 'TM ' || upper(replace(n, 'tmx_', ''))),
      jsonb_build_object('provisioned_by', test.id('th_wbx'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('whatsbox', 'Sales')))
      from unnest(array['tmx_a', 'tmx_b', 'tmx_c']) n;
  end if;
end $$;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'tmx\_%');
insert into hr_intern_managers (profile_id) values (test.id('tmx_hr')) on conflict do nothing;

create or replace function test.k(p text) returns text language sql stable as $$ select test.id(p)::text $$;
create or replace function test.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function test.tmcy(p text) returns public.hr_probation_cycles language sql stable security definer set search_path = '' as $$
  select c.* from public.hr_probation_cycles c where c.employee_key = test.k(p) order by c.created_at desc limit 1 $$;
create or replace function test.tmrow(p text, p_filters jsonb default '{}') returns jsonb language sql stable as $$
  select r from jsonb_array_elements(public.hr_team_members_list(
           jsonb_build_object('pageSize', 200, 'q', case p when 'tmx_hr' then 'tmx.hr@tm.example' else p || '@tm.example' end) || p_filters) -> 'rows') r
   where r ->> 'employeeKey' = test.k(p) $$;
create or replace function test.tmir(p text, p_filters jsonb default '{}') returns jsonb language sql stable as $$
  select r from jsonb_array_elements(public.hr_internships_list(p_filters) -> 'rows') r where r ->> 'employeeKey' = test.k(p) $$;
grant execute on all functions in schema test to anon, authenticated;

delete from hr_email_events where employee_key in (select id::text from test.users where name like 'tmx\_%');
delete from hr_internship_log where employee_key in (select id::text from test.users where name like 'tmx\_%');
delete from hr_probation_cycles where employee_key in (select id::text from test.users where name like 'tmx\_%');
delete from hr_employees where profile_id in (select id from test.users where name like 'tmx\_%');
delete from employee_personal_details where profile_id in (select id from test.users where name like 'tmx\_%');
insert into employee_personal_details (profile_id, joining_date) values (test.id('tmx_a'), test.today() - 100);

\echo '   who may use it'
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select hr_team_members_list('{}')$$, 'another HR member cannot open Team Members', 'FORBIDDEN');
select test.must_fail($$select hr_internship_confirm(test.k('tmx_a'), null)$$, 'another HR member cannot confirm', 'FORBIDDEN');
select test.must_fail($$select hr_internship_email_retry(test.k('tmx_a'))$$, 'another HR member cannot retry an e-mail', 'FORBIDDEN');
select test.login('th_wbx');
select test.must_fail($$select hr_team_members_list('{}')$$, 'a Team Lead cannot open Team Members', 'FORBIDDEN');
select test.login('tmx_a');
select test.must_fail($$select hr_internship_confirm(test.k('tmx_a'), null)$$, 'an intern cannot confirm their own internship', 'FORBIDDEN');
reset role;

\echo '   Team Members: the table and the member type'
set role authenticated;
select test.login('tmx_hr');
select test.check((select r ->> 'memberType' = 'EMPLOYEE' and r ->> 'name' = 'TM A' and r ->> 'email' = 'tmx_a@tm.example'
                          and (r ->> 'joiningDate')::date = test.today() - 100 and r ->> 'department' is not null
                     from (select test.tmrow('tmx_a') r) x),
  'a team member is listed with name, department, joining date, e-mail and member type Employee');
select test.check((test.tmrow('tmx_hr') ->> 'isSelf')::boolean, 'the HR member''s own row is marked (they cannot change their own type)');
select test.check(test.tmrow('tmx_a', '{"memberType":"INTERN"}') is null and test.tmrow('tmx_a', '{"memberType":"EMPLOYEE"}') is not null, 'member type filter');
select test.check(test.tmrow('tmx_a', '{"q":"tm a"}') is not null and test.tmrow('tmx_b', '{"q":"tm a"}') is null, 'search by name');
select test.check((select jsonb_array_length(r -> 'rows') = 1 and (r ->> 'total')::int > 1 from (select hr_team_members_list('{"pageSize":1,"page":2}') r) x),
  'paged in the database');

\echo '   Intern: routed to Internship Reviews with the 3-month completion date'
select test.check((hr_intern_set_type(test.k('tmx_a'), 'INTERN') ->> 'employmentType') = 'INTERN', 'Intern trigger');
select test.check(test.tmrow('tmx_a') ->> 'memberType' = 'INTERN', 'Team Members shows Intern');
select test.check((select (r ->> 'joiningDate')::date = test.today() - 100 and (r ->> 'dueDate')::date = (test.today() - 100 + interval '3 months')::date
                     from (select test.tmir('tmx_a') r) x),
  'the member is in Internship Reviews with the recorded joining date and a completion date 3 calendar months later');
select test.check((select (r ->> 'dueDate')::date = (test.today() - 100 + interval '3 months')::date and r ->> 'internshipStatus' = 'OVERDUE'
                          and (r ->> 'daysOverdue')::int = test.today() - (test.today() - 100 + interval '3 months')::date and (r ->> 'canConfirm')::boolean
                     from (select hr_internship_set_dates(test.k('tmx_a'), test.today() - 100, null, null) r) x),
  'dates confirmed: past the completion date it is Overdue, with the days overdue, and Confirm is allowed');
select test.check(('2026-11-30'::date + make_interval(months => 3))::date = '2027-02-28' and ('2026-12-15'::date + make_interval(months => 3))::date = '2027-03-15',
  'three calendar months, month end handled (30 Nov -> 28 Feb)');
select test.check(test.tmrow('tmx_a') ->> 'internshipStatus' = 'OVERDUE', 'Team Members shows the internship status too');

\echo '   Employee: no internship tracking'
select test.check((hr_intern_set_type(test.k('tmx_c'), 'EMPLOYEE') -> 'internship') = 'null'::jsonb and test.tmir('tmx_c') is null,
  'Employee trigger: not in Internship Reviews, no completion date');
select test.check(test.tmrow('tmx_c') ->> 'memberType' = 'EMPLOYEE', 'Team Members shows Employee');

\echo '   the e-mail status, and retrying a failed one'
select test.check(test.tmir('tmx_a') ->> 'emailStatus' = 'PENDING', 'the dates e-mail is queued: Pending');
reset role;
update hr_email_events set status = 'FAILED', last_error = 'provider down', attempts = 5
 where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_ASSIGNED' and recipient_email = 'tmx_a@tm.example';
set role authenticated;
select test.login('tmx_hr');
select test.check((select r ->> 'emailStatus' = 'FAILED' and (r ->> 'emailFailed')::int = 1 from (select test.tmir('tmx_a') r) x), 'a failed e-mail shows Failed');
select test.check((hr_internship_email_retry(test.k('tmx_a')) ->> 'emailStatus') = 'PENDING', 'retry: queued again (Pending)');
select test.must_fail($$select hr_internship_email_retry(test.k('tmx_a'))$$, 'nothing failed: retry is refused', 'no failed e-mail');
reset role;
select test.check((select count(*) = 1 from hr_email_events where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_ASSIGNED' and recipient_email = 'tmx_a@tm.example'),
  'the retry re-uses the same e-mail (no duplicate)');
update hr_email_events set status = 'SENT', sent_at = now() where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_ASSIGNED';
select hr_internship_schedule_emails(test.today());
select hr_internship_schedule_emails(test.today());
select test.check((select count(*) = 1 from hr_email_events where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_OVERDUE'), 'the overdue e-mail is queued once');
update hr_email_events set status = 'SENT', sent_at = now() where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_OVERDUE';
set role authenticated;
select test.login('tmx_hr');
select test.check((select r ->> 'emailStatus' = 'SENT' and r ->> 'emailSentAt' is not null and r ->> 'emailKind' = 'INTERNSHIP_OVERDUE' from (select test.tmir('tmx_a') r) x),
  'Sent, with the time it was sent');
select test.check(test.tmir('tmx_a') ->> 'internshipStatus' = 'OVERDUE', 'sending the e-mail does not remove the overdue status');

\echo '   Confirm only once the completion date is reached'
select hr_intern_set_type(test.k('tmx_b'), 'INTERN');
select hr_internship_set_dates(test.k('tmx_b'), test.today() - 10, null, null);
select test.check(not (test.tmir('tmx_b') ->> 'canConfirm')::boolean, 'an ongoing internship cannot be confirmed yet');
select test.must_fail($$select hr_internship_confirm(test.k('tmx_b'), null)$$, 'premature confirmation is refused', 'can be confirmed from');
select test.check((hr_internship_set_dates(test.k('tmx_b'), test.today() - 10, test.today(), null) ->> 'internshipStatus') = 'DUE', 'completion date today: Due');
select test.check((test.tmir('tmx_b') ->> 'canConfirm')::boolean, 'on the completion day Confirm is allowed');
reset role;
select hr_internship_schedule_emails(test.today());
select hr_internship_schedule_emails(test.today());
select test.check((select count(*) = 1 from hr_email_events where employee_key = test.k('tmx_b') and kind = 'INTERNSHIP_DUE_SOON'),
  'the completion e-mail reminder also goes on the completion day itself, once');

\echo '   Confirm: completed, no longer overdue, recorded with who and when'
create temp table tm_before as
  select (select count(*) from hr_email_events where employee_key = test.k('tmx_a')) n, joining_date, probation_end from test.tmcy('tmx_a');
grant select on tm_before to authenticated;
set role authenticated;
select test.login('tmx_hr');
select test.check((select r ->> 'internshipStatus' = 'COMPLETED' and r ->> 'daysOverdue' is null and not (r ->> 'canConfirm')::boolean
                          and r ->> 'confirmedBy' = 'TM HR Member' and r ->> 'confirmedAt' is not null
                          and (r ->> 'overdueDaysAtCompletion')::int = (select test.today() - probation_end from tm_before)
                     from (select hr_internship_confirm(test.k('tmx_a'), null) r) x),
  'Confirm: Completed, the overdue days gone, who confirmed and when, how late it was');
select test.must_fail($$select hr_internship_confirm(test.k('tmx_a'), null)$$, 'confirming twice is refused', 'already completed');
select test.check(test.tmir('tmx_a', '{"internshipStatus":"OVERDUE"}') is null, 'no longer in the Overdue list');
select test.check(test.tmir('tmx_a', '{"internshipStatus":"COMPLETED"}') is not null, 'kept under Completed (history)');
select test.check((select r ->> 'internshipStatus' = 'COMPLETED' from (select test.tmir('tmx_a') r) x), 'still Completed when the list is loaded again (saved, not hidden)');
select test.check(exists (select 1 from jsonb_array_elements(hr_internship_detail(test.k('tmx_a')) -> 'history') h
                           where h ->> 'action' = 'CONFIRMED' and h ->> 'by' = 'TM HR Member' and (h -> 'details' ->> 'daysOverdue') is not null),
  'the history shows the confirmation and the overdue days');
reset role;
select test.check((select c.status = 'COMPLETED' and c.joining_date = b.joining_date and c.probation_end = b.probation_end
                          and c.completion_confirmed_by = test.id('tmx_hr') and c.completion_confirmed_at is not null
                     from test.tmcy('tmx_a') c, tm_before b),
  'saved on the internship; the joining and completion dates are unchanged');
select test.check((select count(*) >= (select n from tm_before) from hr_email_events where employee_key = test.k('tmx_a') and status <> 'SKIPPED')
                  and exists (select 1 from hr_email_events where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_OVERDUE' and status = 'SENT'),
  'the e-mail history is kept');
select test.check(exists (select 1 from hr_email_events where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_COMPLETED'), 'the completion e-mail is queued');
select hr_internship_schedule_emails(test.today() + 1);
select test.check((select count(*) = 1 from hr_email_events where employee_key = test.k('tmx_a') and kind = 'INTERNSHIP_OVERDUE'), 'no overdue e-mail after Confirm');
select test.check(exists (select 1 from profiles where id = test.id('tmx_a') and status = 'ACTIVE'), 'the account is not touched');

\echo '   Intern back to Employee keeps the history'
set role authenticated;
select test.login('tmx_hr');
select hr_intern_set_type(test.k('tmx_a'), 'EMPLOYEE');
select test.check(test.tmrow('tmx_a') ->> 'memberType' = 'EMPLOYEE', 'Employee again');
reset role;
select test.check((select status = 'COMPLETED' and completion_confirmed_at is not null from test.tmcy('tmx_a'))
                  and (select count(*) >= 3 from hr_internship_log where employee_key = test.k('tmx_a')),
  'the completed internship and its history are kept');

delete from hr_email_events where employee_key in (select id::text from test.users where name like 'tmx\_%');
select set_config('request.jwt.claims', '', false);
\echo '=== HR TEAM MEMBERS TESTS PASSED ==='

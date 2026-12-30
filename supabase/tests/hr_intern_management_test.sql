-- =============================================================================
-- Intern management (migration 20270320000100): only the named HR member (Payal Chinchghare) may use it; Intern / Employee on the HR record;
-- the internship dates (3 months by default, a manual due date kept), the status from the saved dates, extension, review, completion, the
-- internship e-mails once per occasion, and changing back to Employee without losing the history. Runs last (after hr_internship_reviews_test).
-- Uses sa, hr_head (HR Department Head: another HR member) and th_wbx; creates its own people (im_payal, im_a, im_b, im_c).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Intern management (Payal only)'
reset role;
select set_config('request.jwt.claims', '', false);

do $$
begin
  if not exists (select 1 from test.users where name = 'im_payal') then
    perform test.create_auth_user('im_payal', 'payal.im@amuwa.com', '{"full_name":"Payal  Chinchghare"}',
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER',
                         'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)));
    perform test.create_auth_user(n, n || '@im.example', jsonb_build_object('full_name', 'IM ' || upper(replace(n, 'im_', ''))),
      jsonb_build_object('provisioned_by', test.id('th_wbx'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('whatsbox', 'Sales')))
      from unnest(array['im_a', 'im_b', 'im_c']) n;
  end if;
end $$;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'im\_%');
-- the migration finds Payal by her name among the active HR members (run last, twice)
-- the older migration below knows fewer e-mail kinds: take out what the day-before reminders (20270713000100) queued in other suites
delete from hr_email_events where kind in ('BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR');
\i supabase/migrations/20270320000100_hr_intern_management.sql
\i supabase/migrations/20270320000100_hr_intern_management.sql

create or replace function test.k(p text) returns text language sql stable as $$ select test.id(p)::text $$;
create or replace function test.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function test.icy(p text) returns public.hr_probation_cycles language sql stable security definer set search_path = '' as $$
  select c.* from public.hr_probation_cycles c where c.employee_key = test.k(p) order by c.created_at desc limit 1 $$;
create or replace function test.irow(p text) returns jsonb language sql stable security definer set search_path = '' as $$ select private.in_row(test.k(p)) $$;
create or replace function test.mails(p text, p_kind text) returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.hr_email_events where employee_key = test.k(p) and kind = p_kind $$;
grant execute on all functions in schema test to anon, authenticated;

-- fixtures: im_a is an employee with a joining date 40 days ago and an untouched confirmation cycle; im_b and im_c have no HR record and no date
delete from hr_email_events where employee_key in (select id::text from test.users where name like 'im\_%');
delete from hr_probation_cycles where employee_key in (select id::text from test.users where name like 'im\_%');
delete from hr_employees where profile_id in (select id from test.users where name like 'im\_%');
delete from employee_personal_details where profile_id in (select id from test.users where name like 'im\_%');
insert into employee_personal_details (profile_id, joining_date) values (test.id('im_a'), test.today() - 40);
insert into hr_employees (id, name, email, status, profile_id) select 'IM-A', p.full_name, p.email, 'Full-Time', p.id from profiles p where p.id = test.id('im_a');
insert into hr_probation_cycles (employee_key, profile_id, hr_record_id, employee_name, employee_email, employee_code, department_id, department_name,
                                 joining_date, probation_end, original_end, period_months, cycle_type, employment_type)
select test.k('im_a'), p.id, 'IM-A', p.full_name, p.email, 'IM-A', p.department_id, 'Whatsbox', test.today() - 40, (test.today() - 40 + interval '6 months')::date,
       (test.today() - 40 + interval '6 months')::date, 6, 'PROBATION', 'Full-Time'
  from profiles p where p.id = test.id('im_a');
create temp table im_before as select id, role, department_id, team_id, status, email from profiles where id in (test.id('im_a'), test.id('im_b'));

\echo '   who may use it'
select test.check(exists (select 1 from hr_intern_managers where profile_id = test.id('im_payal')) and (select count(*) = 1 from hr_intern_managers),
  'the migration names Payal Chinchghare (found by her name among the active HR members), and nobody else');
set role authenticated;
select test.login('im_payal');
select test.check((hr_intern_access() ->> 'allowed')::boolean, 'Payal has intern management');
select test.login('hr_head');
select test.check(not (hr_intern_access() ->> 'allowed')::boolean, 'another HR member (the HR Department Head) does not');
select test.must_fail($$select hr_internships_list('{}')$$, 'another HR member cannot open Internship management', 'FORBIDDEN');
select test.must_fail($$select hr_intern_set_type(test.k('im_b'), 'INTERN')$$, 'another HR member cannot mark an intern', 'FORBIDDEN');
select test.must_fail($$select hr_internship_set_dates(test.k('im_a'), test.today(), null, null)$$, 'another HR member cannot set internship dates', 'FORBIDDEN');
select test.must_fail($$select hr_internship_complete(test.k('im_a'), null)$$, 'another HR member cannot complete an internship', 'FORBIDDEN');
select test.check((hr_reviews_list('{"type":"INTERNSHIP"}') is not null), 'another HR member keeps the existing Internship Reviews list');
select test.login('sa');
select test.check(not (hr_intern_access() ->> 'allowed')::boolean, 'the Super Admin is not given the feature (she manages the list)');
select test.must_fail($$select hr_internships_list('{}')$$, 'the Super Admin cannot use it either', 'FORBIDDEN');
select test.login('th_wbx');
select test.must_fail($$select hr_intern_set_type(test.k('im_b'), 'INTERN')$$, 'a Team Lead cannot', 'FORBIDDEN');
select test.must_fail($$select hr_intern_manager_set(test.id('hr_head'), true)$$, 'only the Super Admin edits the list', 'FORBIDDEN');
reset role;

\echo '   Intern / Employee'
set role authenticated;
select test.login('im_payal');
select test.check((select r ->> 'employmentType' = 'EMPLOYEE' and r -> 'internship' = 'null'::jsonb from (select hr_intern_set_type(test.k('im_b'), 'EMPLOYEE') r) x),
  'Employee for an employee changes nothing (not in Internship Reviews)');
select test.check(not exists (select 1 from jsonb_array_elements(hr_internships_list('{}') -> 'rows') r where r ->> 'employeeKey' = test.k('im_b')),
  'an employee is not in Internship Reviews');
select test.check((hr_intern_set_type(test.k('im_b'), 'INTERN') #>> '{internship,internshipStatus}') = 'NOT_SET', 'Intern: the member is in Internship Reviews, dates not set yet');
select test.must_fail($$select hr_intern_set_type(test.k('im_payal'), 'INTERN')$$, 'Payal cannot change her own type', 'own employment type');
reset role;
select test.check((select count(*) = 1 and bool_and(status = 'Intern' and data ->> 'statusBeforeIntern' = 'Full-Time') from hr_employees where profile_id = test.id('im_b')),
  'the type is saved on the member''s one HR record (made for an account that had none)');
select test.check((select bool_and(p.role = b.role and p.department_id is not distinct from b.department_id and p.team_id is not distinct from b.team_id
                                   and p.status = b.status and p.email = b.email) from profiles p join im_before b using (id)),
  'the account, role, department, team and login are not touched');

\echo '   an employee''s untouched confirmation cycle becomes the internship, and back'
set role authenticated;
select test.login('im_payal');
select hr_intern_set_type(test.k('im_a'), 'INTERN');
reset role;
select test.check((select cycle_type = 'INTERNSHIP' and joining_date = test.today() - 40 and probation_end = (test.today() - 40 + interval '3 months')::date
                          and pre_intern_end = (test.today() - 40 + interval '6 months')::date and dates_set_at is null from test.icy('im_a')),
  'Intern: the same cycle (same start date) becomes a 3-month internship; no second cycle');
select test.check((select count(*) = 1 from hr_probation_cycles where employee_key = test.k('im_a')), 'one cycle for the person');
set role authenticated;
select test.login('im_payal');
select test.check((hr_intern_set_type(test.k('im_a'), 'EMPLOYEE') ->> 'employmentType') = 'EMPLOYEE', 'Employee again');
reset role;
select test.check((select cycle_type = 'PROBATION' and probation_end = (test.today() - 40 + interval '6 months')::date and status = 'PENDING' from test.icy('im_a'))
                  and (select status = 'Full-Time' from hr_employees where id = 'IM-A'),
  'Employee: the confirmation cycle is back with its own dates; the HR status is the one before');
set role authenticated;
select test.login('im_payal');
select hr_intern_set_type(test.k('im_a'), 'INTERN');

\echo '   the dates: 3 months by default, a manual due date is kept, validation'
select test.check((select (r ->> 'dueDate')::date = (test.today() + 5 + interval '3 months')::date and r ->> 'internshipStatus' = 'UPCOMING'
                          and (r ->> 'datesConfirmed')::boolean and not (r ->> 'dueDateManual')::boolean
                     from (select hr_internship_set_dates(test.k('im_b'), test.today() + 5, null, null) r) x),
  'joining date in 5 days: the due date defaults to 3 months later; Upcoming');
reset role;
select test.check((select joining_date = test.today() + 5 from employee_personal_details where profile_id = test.id('im_b'))
                  and (select joining_date = to_char(test.today() + 5, 'YYYY-MM-DD') from hr_employees where profile_id = test.id('im_b')),
  'the joining date HR chose is saved where the HR records keep it (not the account''s creation date)');
select test.check(test.mails('im_b', 'INTERNSHIP_ASSIGNED') >= 2, 'the dates e-mail is queued for the intern and HR');
select test.check((select count(*) = 1 from hr_email_events where employee_key = test.k('im_b') and kind = 'INTERNSHIP_ASSIGNED' and recipient_email = 'im_b@im.example'),
  'to the intern''s own e-mail address');
set role authenticated;
select test.login('im_payal');
create temp table im_n as select test.mails('im_b', 'INTERNSHIP_ASSIGNED') n;
select hr_internship_set_dates(test.k('im_b'), test.today() + 5, null, null);
select test.check(test.mails('im_b', 'INTERNSHIP_ASSIGNED') = (select n from im_n), 'saving the same dates again queues nothing new');
select test.check(((hr_internship_set_dates(test.k('im_b'), test.today() + 5, test.today() + 70, null) ->> 'dueDateManual')::boolean), 'HR sets a different due date by hand');
select test.check(((hr_internship_set_dates(test.k('im_b'), test.today() + 6, null, null) ->> 'dueDate')::date = test.today() + 70),
  'a later change of the joining date keeps the hand-set due date');
select test.must_fail($$select hr_internship_set_dates(test.k('im_b'), test.today() + 6, test.today() + 5, null)$$, 'a due date before the joining date is refused',
  'cannot be earlier than the joining date');
select test.must_fail($$select hr_internship_set_dates(test.k('im_c'), test.today(), null, null)$$, 'dates for someone who is not an intern are refused', 'not an intern');

\echo '   overdue from the saved due date, the e-mail once, an extension recalculates'
select test.check((hr_internship_set_dates(test.k('im_a'), test.today() - 40, test.today() - 3, null) ->> 'internshipStatus') = 'OVERDUE',
  'the due date has passed: Overdue (from the saved date, not 3 months after the account was made)');
select test.check(((test.irow('im_a') ->> 'daysOverdue')::int = 3), 'three days overdue');
reset role;
select test.check(private.in_status('PENDING', test.today() - 10, test.today(), test.today()) = 'DUE'
                  and private.in_status('PENDING', test.today() - 10, test.today() + 1, test.today()) = 'ONGOING'
                  and private.in_status('COMPLETED', test.today() - 10, test.today() - 5, test.today()) = 'COMPLETED',
  'Due on the due date, Ongoing before it, Completed once completed');
select hr_internship_schedule_emails(test.today());
select test.check(test.mails('im_a', 'INTERNSHIP_OVERDUE') = 1, 'the overdue e-mail is queued once, to the intern');
select hr_internship_schedule_emails(test.today());
select hr_internship_schedule_emails(test.today() + 1);
select test.check(test.mails('im_a', 'INTERNSHIP_OVERDUE') = 1, 'the planner running again (or the next day) does not repeat it');
select test.check(test.mails('im_b', 'INTERNSHIP_OVERDUE') = 0 and test.mails('im_b', 'INTERNSHIP_DUE_SOON') = 0, 'an internship not due yet gets nothing');
update hr_email_events set status = 'PENDING' where employee_key = test.k('im_a') and kind = 'INTERNSHIP_OVERDUE';
set role authenticated;
select test.login('im_payal');
select test.must_fail($$select hr_internship_extend(test.k('im_a'), test.today() + 20, '')$$, 'an extension needs a reason', 'Say why');
select test.check((hr_internship_extend(test.k('im_a'), test.today() + 20, 'Needs two more weeks on the CRM project') ->> 'internshipStatus') = 'ONGOING',
  'extended: Ongoing again at once');
reset role;
select test.check((select review_round = 2 and probation_end = test.today() + 20 and original_end = test.today() - 3 from test.icy('im_a'))
                  and exists (select 1 from hr_review_extensions x where x.cycle_id = (test.icy('im_a')).id and x.new_end = test.today() + 20),
  'the same record, next round; the original date and the extension are kept');
select test.check(not exists (select 1 from hr_email_events where employee_key = test.k('im_a') and kind = 'INTERNSHIP_OVERDUE' and status = 'PENDING'),
  'the queued overdue e-mail of the old date is cancelled');
select test.check(test.mails('im_a', 'INTERNSHIP_EXTENDED') >= 2, 'the extension e-mail is queued for the intern and HR');
select hr_internship_schedule_emails(test.today() + 15);
select test.check(test.mails('im_a', 'INTERNSHIP_DUE_SOON') = 1, 'five days before the new date: the due-soon e-mail, once');

\echo '   review, completion'
set role authenticated;
select test.login('im_payal');
select test.check((hr_internship_review(test.k('im_a'), 'REVIEWED', 'Good progress on the CRM project') ->> 'reviewStatus') = 'REVIEWED', 'HR records the review');
select test.check(jsonb_array_length(hr_internship_detail(test.k('im_a')) -> 'history') >= 5, 'every action is in the history');
select test.check((select (r ->> 'internshipStatus') = 'COMPLETED' and (r ->> 'reviewStatus') = 'COMPLETED' from (select hr_internship_complete(test.k('im_a'), 'Completed well') r) x),
  'Mark completed: Completed');
select test.must_fail($$select hr_internship_complete(test.k('im_a'), null)$$, 'completing twice is refused', 'already completed');
reset role;
select test.check((select status = 'COMPLETED' and completed_on is not null from test.icy('im_a')) and exists (select 1 from profiles where id = test.id('im_a') and status = 'ACTIVE'),
  'the record is kept and the account is not touched');
select test.check(not exists (select 1 from hr_email_events where employee_key = test.k('im_a') and kind in ('INTERNSHIP_DUE_SOON', 'INTERNSHIP_OVERDUE', 'REVIEW_FIRST', 'REVIEW_SECOND') and status = 'PENDING'),
  'no reminder is left waiting');
select hr_internship_schedule_emails(test.today() + 30);
select test.check(test.mails('im_a', 'INTERNSHIP_OVERDUE') = 1, 'no overdue e-mail after completion');
select test.check(test.mails('im_a', 'INTERNSHIP_COMPLETED') >= 2, 'the completion e-mail is queued for the intern and HR');
set role authenticated;
select test.login('im_payal');
select test.check(not exists (select 1 from jsonb_array_elements(hr_internships_list('{"internshipStatus":"OVERDUE"}') -> 'rows') r where r ->> 'employeeKey' = test.k('im_a')),
  'a completed internship is not in the overdue list');
select test.check(exists (select 1 from jsonb_array_elements(hr_internships_list('{"internshipStatus":"COMPLETED"}') -> 'rows') r where r ->> 'employeeKey' = test.k('im_a')),
  'it is under Completed');

\echo '   filters'
select test.check((select bool_and((r ->> 'departmentId')::uuid = test.dept('whatsbox')) and count(*) >= 2
                     from jsonb_array_elements(hr_internships_list(jsonb_build_object('departmentId', test.dept('whatsbox'))) -> 'rows') r), 'department filter');
select test.check(not exists (select 1 from jsonb_array_elements(hr_internships_list(jsonb_build_object('departmentId', test.dept('hr'))) -> 'rows') r
                         where r ->> 'employeeKey' in (test.k('im_a'), test.k('im_b'))), 'another department: none of them');
select test.check((select count(*) = 1 from jsonb_array_elements(hr_internships_list(jsonb_build_object('dueFrom', test.today() + 60, 'dueTo', test.today() + 80)) -> 'rows') r
                    where r ->> 'employeeKey' = test.k('im_b')), 'due date filter');
-- counts this test's own people only: another suite's intern can have a fixed joining date (hr_email_test: 2026-12-15) that equals today + 6 on 9 December
select test.check((select count(*) = 1 from jsonb_array_elements(hr_internships_list(jsonb_build_object('joiningFrom', test.today() + 6, 'joiningTo', test.today() + 6, 'reviewStatus', 'PENDING')) -> 'rows') r
                    where r ->> 'employeeKey' in (test.k('im_a'), test.k('im_b'))),
  'joining date and review status filters');

\echo '   back to Employee: out of the active list, the history kept'
select hr_intern_set_type(test.k('im_b'), 'EMPLOYEE');
select test.check(not exists (select 1 from jsonb_array_elements(hr_internships_list('{}') -> 'rows') r where r ->> 'employeeKey' = test.k('im_b')),
  'changed to Employee: not in the active Internship Reviews');
select test.check(exists (select 1 from jsonb_array_elements(hr_internships_list('{"internshipStatus":"WITHDRAWN"}') -> 'rows') r where r ->> 'employeeKey' = test.k('im_b')),
  'the internship is still on record (shown under Changed to Employee)');
reset role;
select test.check((select status = 'DISMISSED' and withdrawn_at is not null and probation_end = test.today() + 70 from test.icy('im_b'))
                  and (select count(*) >= 4 from hr_internship_log where employee_key = test.k('im_b')),
  'its dates and history are kept');
set role authenticated;
select test.login('im_payal');
select test.check((hr_intern_set_type(test.k('im_b'), 'INTERN') #>> '{internship,internshipStatus}') = 'UPCOMING', 'Intern again: the same internship is back');

\echo '   the Super Admin edits the list'
select test.login('sa');
select hr_intern_manager_set(test.id('hr_head'), true);
select test.login('hr_head');
select test.check((hr_intern_access() ->> 'allowed')::boolean, 'an HR member the Super Admin adds can use it');
select test.login('sa');
select hr_intern_manager_set(test.id('hr_head'), false);
select test.must_fail($$select hr_intern_manager_set(test.id('th_wbx'), true)$$, 'only HR members can be added', 'active HR member');
select test.login('hr_head');
select test.check(not (hr_intern_access() ->> 'allowed')::boolean, 'removed again');
reset role;

delete from hr_email_events where employee_key in (select id::text from test.users where name like 'im\_%');
select set_config('request.jwt.claims', '', false);
\echo '=== INTERN MANAGEMENT TESTS PASSED ==='

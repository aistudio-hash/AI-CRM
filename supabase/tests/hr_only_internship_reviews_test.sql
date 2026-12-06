-- =============================================================================
-- Internship Reviews: HR only (20270416000100). A Department Head / CEO (also one who was assigned as a reviewer before the change) cannot list,
-- open, write, reassign or decide an internship review, gets no reminder for it; HR keeps every action and decides without management reports.
-- Employee confirmations (PROBATION) are unchanged. Runs after hr_review_cycles_test.sql (its people: dh_wbx, rv_ceo, rv_hrtm, hr_head).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Internship Reviews: HR only'
reset role;
\i supabase/migrations/20270416000100_hr_only_internship_reviews.sql
\i supabase/migrations/20270416000100_hr_only_internship_reviews.sql

do $$
begin
  if not exists (select 1 from test.users where name = 'ho_int') then
    perform test.create_auth_user(n, n || '@ho.example', jsonb_build_object('full_name', 'HO ' || initcap(replace(n, 'ho_', ''))),
      jsonb_build_object('provisioned_by', test.id('th_wbx'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('whatsbox', 'Sales')))
      from unnest(array['ho_int', 'ho_new', 'ho_emp']) n;
  end if;
end $$;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'ho\_%');
delete from hr_probation_cycles where profile_id in (select id from test.users where name like 'ho\_%');

-- ho_int: an internship cycle assigned to the Department Head and the CEO before the change (with a draft report); ho_emp: a confirmation (HR-only already, 20270321000100)
insert into hr_probation_cycles (employee_key, profile_id, employee_name, employee_email, employee_code, department_id, department_name, joining_date, probation_end, original_end,
                                 period_months, cycle_type, employment_type, dh_reviewer_id, ceo_reviewer_id, hr_reviewer_id, review_started_at)
select p.id::text, p.id, p.full_name, p.email, 'HO-TEST', p.department_id, d.name, private.hr_today() - 85, private.hr_today() + 5, private.hr_today() + 5, 3, x.t, x.e,
       test.id('dh_wbx'), test.id('rv_ceo'), test.id('hr_head'), now()
  from (values ('ho_int', 'INTERNSHIP', 'Intern'), ('ho_emp', 'PROBATION', 'Employee')) x(who, t, e)
  join profiles p on p.id = test.id(x.who) join departments d on d.id = p.department_id;
insert into hr_probation_cycles (employee_key, profile_id, employee_name, employee_email, employee_code, department_id, department_name, joining_date, probation_end, original_end,
                                 period_months, cycle_type, employment_type)
select p.id::text, p.id, p.full_name, p.email, 'HO-TEST', p.department_id, d.name, private.hr_today() - 85, private.hr_today() + 5, private.hr_today() + 5, 3, 'INTERNSHIP', 'Intern'
  from profiles p join departments d on d.id = p.department_id where p.id = test.id('ho_new');
create or replace function test.hocyc(p text) returns uuid language sql stable security definer as
  $$ select id from hr_probation_cycles where profile_id = test.id(p) order by created_at desc limit 1 $$;
grant execute on function test.hocyc(text) to authenticated;
insert into hr_review_evaluations (cycle_id, round, reviewer_role, reviewer_id, status, ratings, version)
values (test.hocyc('ho_int'), 1, 'DH', test.id('dh_wbx'), 'DRAFT', '{"learning": 4}', 1) on conflict do nothing;

\echo '   assignment and reminders'
select private.rv_assign(test.hocyc('ho_new'));
select test.check((select dh_reviewer_id is null and ceo_reviewer_id is null and hr_reviewer_id is not null and config_issue is null
                     from hr_probation_cycles where id = test.hocyc('ho_new')), 'a new internship gets only the HR reviewer and no "reviewer missing" issue');
delete from hr_email_events where cycle_id = test.hocyc('ho_int');
select private.rv_remind(c, 'FIRST', private.hr_today()) from hr_probation_cycles c where c.id = test.hocyc('ho_int');
select test.check((select count(*) > 0 from hr_email_events where cycle_id = test.hocyc('ho_int') and payload ->> 'recipientRole' = 'HR')
                  and not exists (select 1 from hr_email_events where cycle_id = test.hocyc('ho_int') and payload ->> 'recipientRole' in ('DH', 'CEO')),
  'the internship reminder goes to HR only, even to an old cycle with a Department Head / CEO on it');

\echo '   a Department Head and a CEO: no access, whatever they call'
set role authenticated;
select test.login('dh_wbx');
select test.check(not exists (select 1 from jsonb_array_elements(hr_review_my_queue() -> 'rows') r where r ->> 'id' = test.hocyc('ho_int')::text),
  'the Department Head''s queue no longer lists the internship assigned to them');
select test.must_fail($$select hr_review_detail(test.hocyc('ho_int'))$$, 'the Department Head cannot open the internship review (direct link)', 'not found');
select test.must_fail($$select hr_review_save(test.hocyc('ho_int'), 'DH', '{"ratings":{"learning":4},"recommendation":"CONVERT","submit":true}')$$,
  'nor submit a report on it', 'not found');
select test.must_fail($$select hr_review_decide(test.hocyc('ho_int'), '{"decision":"CONVERT","reason":"Strong reports from both"}')$$,
  'nor decide it', 'not found');
select test.login('rv_ceo');
select test.check(not exists (select 1 from jsonb_array_elements(hr_review_my_queue() -> 'rows') r where r ->> 'id' = test.hocyc('ho_int')::text),
  'the CEO''s queue no longer lists it');
select test.must_fail($$select hr_review_detail(test.hocyc('ho_int'))$$, 'the CEO cannot open it', 'not found');
select test.must_fail($$select hr_review_save(test.hocyc('ho_int'), 'CEO', '{"ratings":{"overall":4},"recommendation":"CONVERT","submit":true}')$$,
  'nor submit the CEO report', 'not found');
select test.login('ho_int');
select test.must_fail($$select hr_review_detail(test.hocyc('ho_int'))$$, 'the intern cannot open their own review', 'not found');

\echo '   HR keeps every action'
select test.login('rv_hrtm');
select test.check(exists (select 1 from jsonb_array_elements(hr_reviews_list('{"type":"INTERNSHIP"}') -> 'rows') r where r ->> 'id' = test.hocyc('ho_int')::text),
  'HR lists the internship review');
select test.check(hr_review_detail(test.hocyc('ho_int')) ->> 'id' = test.hocyc('ho_int')::text, 'HR opens it');
select test.check(hr_review_detail(test.hocyc('ho_emp')) ->> 'id' = test.hocyc('ho_emp')::text, 'and confirmations as before');
select test.must_fail($$select hr_review_reassign(test.hocyc('ho_int'), 'DH', test.id('dh_wbx'), 'back to the head')$$,
  'HR cannot hand an internship review to a Department Head', 'HR only');
select test.must_fail($$select hr_review_reassign(test.hocyc('ho_int'), 'CEO', test.id('rv_ceo'), 'back to the CEO')$$, 'nor to a CEO', 'HR only');
select test.check((hr_reviews_list() -> 'cards' ->> 'pendingDh')::int = 0 and (hr_reviews_list() -> 'cards' ->> 'pendingCeo')::int = 0,
  'no "pending Department Head / CEO report" counts');
select test.login('hr_head');
select test.check(hr_review_decide(test.hocyc('ho_int'), '{"decision":"COMPLETE","reason":"Internship completed as planned"}') ->> 'status' = 'COMPLETED',
  'HR decides without waiting for management reports');
reset role;
select test.check((select count(*) = 1 from hr_review_evaluations where cycle_id = test.hocyc('ho_int')), 'the old draft report is kept (nothing deleted)');
select test.check((select dh_reviewer_id = test.id('dh_wbx') from hr_probation_cycles where id = test.hocyc('ho_int')), 'and the old assignment is kept as history');
select test.check(not exists (select 1 from hr_probation_cycles where cycle_type = 'INTERNSHIP' and status in ('PENDING', 'ON_HOLD') and config_issue is not null),
  'no open internship carries a "reviewer missing" issue');

delete from hr_probation_cycles where profile_id in (select id from test.users where name like 'ho\_%');
\echo '=== HR-ONLY INTERNSHIP REVIEW TESTS PASSED ==='

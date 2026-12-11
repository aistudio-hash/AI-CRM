-- =============================================================================
-- HR Assistants in the existing HR Recruiter workspace (migration 20261231000300): the same per-record limits as an HR Recruiter, no leadership
-- powers, the HR dashboard kept. Reuses hr_head (HR leadership), rr_rec1 / rr_rec2 (HR Recruiters), rr_asst (an HR member WITHOUT a designation),
-- tm_a and the career applications of the recruitment suites.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 133. HR Assistant: the Recruitment Portal with the Recruiter''s limits'
reset role;
\i supabase/migrations/20261231000300_hr_assistant_recruitment.sql
\i supabase/migrations/20261231000300_hr_assistant_recruitment.sql

delete from auth.users where email = 'ha.asst@example.com';
delete from test.users where name = 'ha_asst';
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.create_auth_user('ha_asst', 'ha.asst@example.com', '{"full_name":"HA Assistant"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_department_id', test.dept('hr'), 'provisioned_team_id', test.team('hr', 'RR HR Team')));
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set status = 'ACTIVE' where id = test.id('ha_asst');
set role authenticated;
select test.login('hr_head');
select set_hr_sub_role(test.id('ha_asst'), 'HR_ASSISTANT');
reset role;
select test.check((select hr_sub_role = 'HR_ASSISTANT' and coalesce(default_dashboard::text, '') <> 'hr-recruiter' from profiles where id = test.id('ha_asst')),
  'fixture: an HR Assistant (designation kept, HR dashboard kept)');

-- two vacancies that have applications: one goes to the HR Assistant, one to a Recruiter
create temp table ha (k text primary key, id uuid);
grant all on ha to authenticated;
insert into ha select 'mine', posting_id from (select distinct posting_id from career_applications order by posting_id limit 1) x;
insert into ha select 'theirs', posting_id from (select distinct posting_id from career_applications where posting_id <> (select id from ha where k = 'mine') order by posting_id limit 1) x;
insert into ha select 'app_mine', (select id from career_applications where posting_id = (select id from ha where k = 'mine') limit 1);
insert into ha select 'app_theirs', (select id from career_applications where posting_id = (select id from ha where k = 'theirs') limit 1);
select test.check((select count(*) = 4 from ha where id is not null), 'fixture: two vacancies with applications');

\echo '   the HR Assistant has the HR Head''s powers (owner decision, 10 Dec 2026, migration 20270427000100)'
-- Before 20270427000100 an HR Assistant had a Recruiter's per-record limits. The company has no HR Head, so every HR member who is not an
-- HR Recruiter now does everything the HR Head does; the Recruiter's limits are unchanged (checked at the end).
set role authenticated;
select test.login('ha_asst');
select test.check((recruiter_vacancy_assign((select id from ha where k = 'mine'), test.id('ha_asst')) ->> 'responsibleId')::uuid = test.id('ha_asst')
                  and (recruiter_vacancy_assign((select id from ha where k = 'theirs'), test.id('rr_rec1')) ->> 'responsibleId')::uuid = test.id('rr_rec1'),
  'an HR Assistant allocates vacancies, to themselves and to a Recruiter');
select test.check((select (recruiter_context() ->> 'isLeadership')::boolean and recruiter_context() ->> 'designation' = 'HR Assistant'),
  'the HR Assistant opens the Recruitment Portal with the HR Head''s view');
select test.check(private.recruiter_can_access((select id from ha where k = 'app_mine')) and private.recruiter_can_access((select id from ha where k = 'app_theirs')),
  'and works on every application, a Recruiter''s included');
select test.check((select count(*) = 1 from jsonb_array_elements(recruiter_vacancies()) x where (x ->> 'id')::uuid = (select id from ha where k = 'theirs')), 'sees the Recruiter''s vacancy');
select test.check(jsonb_array_length(recruiter_directory()) >= 1, 'and the leadership lists');
select test.check(private.is_hr_staff(), 'and keeps the HR dashboard pages');
select test.check((select (recruiter_vacancy_save(jsonb_build_object('title', 'HA Field Sales Executive', 'departmentId', test.dept('wabastore'), 'openings', 2,
                     'description', 'Meet shop owners and explain our WhatsApp products to them.', 'employmentType', 'FULL_TIME', 'location', 'Pune',
                     'status', 'DRAFT', 'responsibleId', test.id('rr_rec1'))) ->> 'responsibleId')::uuid = test.id('rr_rec1')),
  'a vacancy the HR Assistant creates can be given to a Recruiter');
select test.must_fail($$select set_hr_sub_role(test.id('ha_asst'), 'HR_RECRUITER')$$, 'but nobody changes their own HR designation', 'own HR designation');

\echo '   an HR member without a designation is HR too; nobody outside HR gained anything'
select test.login('rr_asst');
select test.check((recruiter_context() ->> 'isLeadership')::boolean, 'an HR member without a designation (not a Recruiter) also has the HR Head''s powers');
select test.login('tm_a');
select test.must_fail($$select recruiter_context()$$, 'nor an ordinary employee', 'FORBIDDEN');
select test.login('rr_rec1');
select test.check((select (recruiter_context() ->> 'isRecruiter')::boolean) and private.recruiter_can_access((select id from ha where k = 'app_theirs'))
                  and not private.recruiter_can_access((select id from ha where k = 'app_mine')), 'the Recruiter''s access is unchanged (their own vacancy only)');
select test.check(not private.is_hr_staff(), 'and the Recruiter still does not get the HR staff pages');
reset role;
delete from career_postings where title = 'HA Field Sales Executive';

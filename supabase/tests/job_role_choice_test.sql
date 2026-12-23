-- =============================================================================
-- The job role chosen in "Change role / team" (migration 20270608000100_job_role_choice). Proves:
--   * public.staff_set_job_role(): only the Managing Director, or a CEO for a department they oversee; only for an active Team Lead of a Sales team or a
--     Department Head on the Sales side; audited with before and after, the person is told, the same value again does nothing;
--   * a promotion keeps the job role on every path (staff_change_placement, assign_user), and it is cleared where it cannot apply;
--   * a job role written by plain SQL for a head with no side set is kept (the owner's own update of 2026-12-23 may run after this migration);
--   * HR's Employee Performance report also lists the Department Heads who have a job role; a Sales Department Head's lists the same people as before.
-- Synthetic departments jrc-a ... jrc-e. Every call is made as the signed-in person. Runs after rls_test.sql (reuses sa, hr_head).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- job role choice (Change role / team)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270608000100_job_role_choice.sql
\i supabase/migrations/20270608000100_job_role_choice.sql

delete from auth.users where email like 'jrc.%@example.com';
delete from test.users where name like 'jrc\_%';
delete from teams where department_id in (select id from departments where slug like 'jrc-%');
delete from departments where slug like 'jrc-%';
-- jrc-a: both sides, overseen by the CEO; jrc-b: a head with no side set; jrc-c: the CEO's home; jrc-d: no head yet; jrc-e: no Sales team
insert into departments (slug, name) values ('jrc-a', 'JRC Alpha'), ('jrc-b', 'JRC Beta'), ('jrc-c', 'JRC Home'), ('jrc-d', 'JRC Delta'), ('jrc-e', 'JRC Plain');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug in ('jrc-a', 'jrc-b', 'jrc-d');
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug = 'jrc-a';
insert into teams (department_id, name, division) select d.id, 'General', 'GENERAL' from departments d where d.slug in ('jrc-c', 'jrc-e');

create or replace function test.jrc_mk(p_name text, p_role text, p_dept text, p_team text default null, p_side text default null) returns uuid language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', false);
  select test.create_auth_user(p_name, 'jrc.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'JRC ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_department_id', test.dept(p_dept),
      'provisioned_team_id', case when p_team is null then null else test.team(p_dept, p_team) end, 'provisioned_head_division', p_side)));
$$;
-- looked up as the table owner: the signed-in person may not see these rows
create or replace function test.jrc_job(p_name text) returns text language sql stable security definer as $$ select job_role from public.profiles where id = test.id(p_name) $$;
create or replace function test.jrc_audits(p_name text) returns bigint language sql stable security definer as $$
  select count(*) from public.audit_logs where action = 'SALES_SUB_ROLE_SET' and entity_id = test.id(p_name) and metadata ? 'jobRole' $$;
create or replace function test.jrc_told(p_name text) returns bigint language sql stable security definer as $$
  select count(*) from public.notifications where recipient_id = test.id(p_name) and type = 'USER_JOB_ROLE_CHANGED' $$;
create or replace function test.jrc_team(p_department text, p_team text) returns uuid language sql stable security definer as $$ select test.team(p_department, p_team) $$;
create or replace function test.jrc_dept(p_slug text) returns uuid language sql stable security definer as $$ select id from public.departments where slug = p_slug $$;
grant execute on all functions in schema test to anon, authenticated;

select test.jrc_mk('jrc_ceo', 'DEPARTMENT_HEAD', 'jrc-c');
select test.jrc_mk('jrc_hs', 'DEPARTMENT_HEAD', 'jrc-a', null, 'SALES');
select test.jrc_mk('jrc_hp', 'DEPARTMENT_HEAD', 'jrc-a', null, 'SUPPORT');
select test.jrc_mk('jrc_hb', 'DEPARTMENT_HEAD', 'jrc-b');
select test.jrc_mk('jrc_he', 'DEPARTMENT_HEAD', 'jrc-e');
select test.jrc_mk('jrc_l1', 'TEAM_HEAD', 'jrc-a', 'Sales');
select test.jrc_mk('jrc_l2', 'TEAM_HEAD', 'jrc-a', 'Sales');
select test.jrc_mk('jrc_off', 'TEAM_HEAD', 'jrc-a', 'Sales');
select test.jrc_mk('jrc_lp', 'TEAM_HEAD', 'jrc-a', 'Support');
select test.jrc_mk('jrc_lb', 'TEAM_HEAD', 'jrc-b', 'Sales');
select test.jrc_mk('jrc_ld', 'TEAM_HEAD', 'jrc-d', 'Sales');
select test.jrc_mk('jrc_ba', 'TEAM_MEMBER', 'jrc-a', 'Sales');
select test.jrc_mk('jrc_tc', 'TEAM_MEMBER', 'jrc-a', 'Sales');
select test.jrc_mk('jrc_se', 'TEAM_MEMBER', 'jrc-a', 'Sales');
select test.jrc_mk('jrc_in', 'TEAM_MEMBER', 'jrc-a', 'Sales');
reset role;
select set_config('request.jwt.claims', '', false);
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('jrc_ba');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('jrc_tc');
update profiles set sales_sub_role = 'INFLUENCER' where id = test.id('jrc_in');
update profiles set status = 'SUSPENDED' where id = test.id('jrc_off');
update profiles set is_operations_head = true where id = test.id('jrc_ceo');
insert into operations_head_departments (profile_id, department_id) values (test.id('jrc_ceo'), test.dept('jrc-a')) on conflict do nothing;
select test.check((select count(*) = 14 from profiles where email like 'jrc.%@example.com' and status = 'ACTIVE'), 'the JRC people exist');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   who may set a job role'
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE')$$, 'nobody who is signed out', 'permission denied');
set role authenticated;
select test.login('jrc_hs');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE')$$, 'not a Department Head, even of the same Sales side', 'Managing Director or a CEO');
select test.login('jrc_l2');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE')$$, 'not a Team Lead', 'Managing Director or a CEO');
select test.login('jrc_ba');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE')$$, 'not a Team Member', 'Managing Director or a CEO');
select test.login('hr_head');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE')$$, 'not HR', 'Managing Director or a CEO');
select test.login('jrc_ceo');
select test.must_fail($$select staff_set_job_role(test.id('jrc_lb'), 'BUSINESS_ASSOCIATE')$$, 'a CEO not for a department they do not oversee', '(not found|oversee)');
select test.must_fail($$select staff_set_job_role(test.id('jrc_ceo'), 'BUSINESS_ASSOCIATE')$$, 'nobody for themselves', 'your own');
select test.must_fail($$select staff_set_job_role(test.id('sa'), 'BUSINESS_ASSOCIATE')$$, 'nobody for the Managing Director', '(not found|cannot be changed)');
select test.login('sa');
select test.must_fail($$select staff_set_job_role(test.id('jrc_ceo'), 'BUSINESS_ASSOCIATE')$$, 'a CEO has no Sales job role', 'is a CEO');
select test.must_fail($$select staff_set_job_role(gen_random_uuid(), 'BUSINESS_ASSOCIATE')$$, 'nor an unknown person', 'not found');
-- a CEO of the Support function only: the Sales side is not theirs
reset role;
update operations_head_departments set division = 'SUPPORT' where profile_id = test.id('jrc_ceo');
set role authenticated;
select test.login('jrc_ceo');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE')$$, 'a CEO of the Support function not for a Sales Team Lead', '(not found|oversee)');
select test.must_fail($$select staff_set_job_role(test.id('jrc_hs'), 'BUSINESS_ASSOCIATE')$$, 'nor for the head of the Sales side', '(not found|oversee)');
reset role;
update operations_head_departments set division = null where profile_id = test.id('jrc_ceo');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   whose job role can be set, and which'
set role authenticated;
select test.login('sa');
select test.must_fail($$select staff_set_job_role(test.id('jrc_ba'), 'TELECALLER')$$, 'a Team Member''s job role is their Sales role', 'Sales role');
select test.must_fail($$select staff_set_job_role(test.id('jrc_lp'), 'BUSINESS_ASSOCIATE')$$, 'a Support Team Lead has none', 'Only Sales');
select test.must_fail($$select staff_set_job_role(test.id('jrc_hp'), 'BUSINESS_ASSOCIATE')$$, 'the head of the Support side has none', 'Only Sales');
select test.must_fail($$select staff_set_job_role(test.id('jrc_he'), 'BUSINESS_ASSOCIATE')$$, 'a head of a department without Sales has none', 'Only Sales');
select test.must_fail($$select staff_set_job_role(test.id('jrc_off'), 'BUSINESS_ASSOCIATE')$$, 'a suspended person is left alone', 'active');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'INFLUENCER')$$, 'Influencer is not a job role of a Team Lead', 'Choose Business Associate');
select test.must_fail($$select staff_set_job_role(test.id('jrc_l1'), 'TEAM_HEAD')$$, 'nor is a hierarchy role', 'Choose Business Associate');
reset role;
select test.check((select count(*) = 0 from profiles where email like 'jrc.%@example.com' and job_role is not null), 'and none of those refusals changed anything');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   the change: only the job role, audited, the person is told once'
create table public.jrc_before as select * from profiles where email like 'jrc.%@example.com';
grant select on public.jrc_before to public;
set role authenticated;
select test.login('jrc_ceo');
select test.check(staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE') = jsonb_build_object('id', test.id('jrc_l1'), 'jobRole', 'BUSINESS_ASSOCIATE', 'changed', true),
  'the CEO makes a Sales Team Lead a Business Associate');
select test.login('sa');
select test.check(staff_set_job_role(test.id('jrc_hs'), 'SALES_EXECUTIVE') ->> 'jobRole' = 'SALES_EXECUTIVE', 'the Managing Director sets the job role of the head of the Sales side');
select test.check(staff_set_job_role(test.id('jrc_hb'), 'TELECALLER') ->> 'jobRole' = 'TELECALLER', 'and of a head with no side set in a department that has a Sales team');
reset role;
select test.check(test.jrc_job('jrc_l1') = 'BUSINESS_ASSOCIATE' and test.jrc_job('jrc_hs') = 'SALES_EXECUTIVE' and test.jrc_job('jrc_hb') = 'TELECALLER', 'the three job roles are stored');
select test.check((select count(*) = 0 from public.jrc_before b join profiles p using (id)
                    where to_jsonb(p) - 'job_role' - 'updated_at' is distinct from to_jsonb(b) - 'job_role' - 'updated_at'),
  'and nothing else changed for anybody: position, team, manager, side, dashboard and access are the same');
select test.check((select actor_id = test.id('jrc_ceo') and metadata ->> 'jobRole' = 'BUSINESS_ASSOCIATE' and metadata ? 'previousJobRole' and metadata ->> 'previousJobRole' is null
                     and department_id = test.dept('jrc-a') and team_id = test.team('jrc-a', 'Sales')
                     from audit_logs where action = 'SALES_SUB_ROLE_SET' and entity_id = test.id('jrc_l1')), 'the audit log has who, before and after');
select test.check((select title = 'Your job role has changed' and body like 'Your job role is now Business Associate.%' and actor_id = test.id('jrc_ceo')
                     from notifications where recipient_id = test.id('jrc_l1') and type = 'USER_JOB_ROLE_CHANGED'), 'the person is told');
select test.check((select count(*) = 0 from notifications where recipient_id = test.id('jrc_l1') and type in ('ROLE_CHANGED', 'TEAM_ASSIGNED')), 'without the notice that reloads their dashboard: it did not change');
set role authenticated;
select test.login('jrc_ceo');
select test.check(staff_set_job_role(test.id('jrc_l1'), 'BUSINESS_ASSOCIATE') ->> 'changed' = 'false', 'the same job role again: nothing to do');
select test.check(test.jrc_audits('jrc_l1') = 1 and test.jrc_told('jrc_l1') = 1, 'no second audit record and no second message');
select test.check(staff_set_job_role(test.id('jrc_l1'), 'TELECALLER') ->> 'changed' = 'true', 'another job role');
select test.check(staff_set_job_role(test.id('jrc_l1'), null) = jsonb_build_object('id', test.id('jrc_l1'), 'jobRole', null, 'changed', true), 'and back to "Not assigned"');
reset role;
select test.check(test.jrc_job('jrc_l1') is null and test.jrc_audits('jrc_l1') = 3 and test.jrc_told('jrc_l1') = 3, 'each real change is audited and told');
select test.check((select jsonb_agg(metadata -> 'previousJobRole' order by created_at, id) @> '["BUSINESS_ASSOCIATE", "TELECALLER"]' from audit_logs where action = 'SALES_SUB_ROLE_SET' and entity_id = test.id('jrc_l1')),
  'with the job role before it');
drop table public.jrc_before;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   a promotion keeps the job role'
set role authenticated;
select test.login('sa');
select staff_change_placement(test.id('jrc_ba'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Sales'));
select test.check(test.jrc_job('jrc_ba') = 'BUSINESS_ASSOCIATE', 'a Business Associate made Team Lead in the dialog is still a Business Associate');
select test.login('jrc_hs');
select assign_user(test.id('jrc_tc'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Sales'));
select test.check(test.jrc_job('jrc_tc') = 'TELECALLER', 'a Telecaller made Team Lead by their Department Head (Make Team Lead) is still a Telecaller');
select test.login('sa');
select staff_change_placement(test.id('jrc_se'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Sales'));
select test.check(test.jrc_job('jrc_se') = 'SALES_EXECUTIVE', 'a member with no Sales role is a Sales Executive, and stays one');
select staff_change_placement(test.id('jrc_in'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Sales'));
select test.check(test.jrc_job('jrc_in') is null, 'an Influencer has no job role a Team Lead can have: not assigned');
select staff_set_job_role(test.id('jrc_ld'), 'BUSINESS_ASSOCIATE');
select staff_change_placement(test.id('jrc_ld'), 'DEPARTMENT_HEAD', test.jrc_dept('jrc-d'));
select test.check(test.jrc_job('jrc_ld') = 'BUSINESS_ASSOCIATE', 'a Team Lead made Department Head keeps the job role');
-- back to a Team Member: the Sales role they are given counts, then the next promotion carries that one
select staff_change_placement(test.id('jrc_ba'), 'TEAM_MEMBER', null, test.jrc_team('jrc-a', 'Sales'), test.id('jrc_l1'), test.id('jrc_l1'), 'TELECALLER');
select staff_change_placement(test.id('jrc_ba'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Sales'));
select test.check(test.jrc_job('jrc_ba') = 'TELECALLER', 'a promotion carries the Sales role of today, not an old job role');
select staff_change_placement(test.id('jrc_ba'), 'TEAM_MEMBER', null, test.jrc_team('jrc-a', 'Sales'), test.id('jrc_l1'), test.id('jrc_l1'), 'TELECALLER');
reset role;
update profiles set role = 'TEAM_HEAD', job_role = 'SALES_EXECUTIVE' where id = test.id('jrc_ba');
select test.check(test.jrc_job('jrc_ba') = 'SALES_EXECUTIVE', 'a job role given in the promoting statement itself is respected');
set role authenticated;
select test.login('sa');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   it is cleared where it cannot apply'
select staff_change_placement(test.id('jrc_ba'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Support'));
select test.check(test.jrc_job('jrc_ba') is null, 'moved to lead a Support team: no job role');
select staff_change_placement(test.id('jrc_ba'), 'TEAM_HEAD', null, test.jrc_team('jrc-a', 'Sales'));
select test.check(test.jrc_job('jrc_ba') is null, 'and an old one does not come back with them');
select set_head_division(test.id('jrc_ld'), 'SALES');
select test.check(test.jrc_job('jrc_ld') = 'BUSINESS_ASSOCIATE', 'a head labelled Sales keeps it');
select set_head_division(test.id('jrc_ld'), 'SUPPORT');
select test.check(test.jrc_job('jrc_ld') is null, 'a head moved to the Support side has none');
select set_operations_head(test.id('jrc_hb'), true);
select test.check(test.jrc_job('jrc_hb') is null, 'a head made CEO has none');
reset role;
-- the owner's update of 2026-12-23, run as plain SQL after this migration, for a head with no side set (also one whose department has no Sales team)
update profiles set job_role = 'BUSINESS_ASSOCIATE' where id in (test.id('jrc_he'), test.id('jrc_l2'));
select test.check(test.jrc_job('jrc_he') = 'BUSINESS_ASSOCIATE' and test.jrc_job('jrc_l2') = 'BUSINESS_ASSOCIATE', 'a job role written by plain SQL for a head with no side set, or a Sales Team Lead, is kept');
update profiles set job_role = 'BUSINESS_ASSOCIATE' where id in (test.id('jrc_hp'), test.id('jrc_lp'), test.id('jrc_ceo'));
select test.check((select count(*) = 0 from profiles where id in (test.id('jrc_hp'), test.id('jrc_lp'), test.id('jrc_ceo')) and job_role is not null), 'but not for the Support side or a CEO');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   HR sees the job role of Department Heads; a Sales Department Head sees the same people as before'
select test.check(private.job_role_of('DEPARTMENT_HEAD', null, null, 'BUSINESS_ASSOCIATE') = 'BUSINESS_ASSOCIATE' and private.job_role_of('DEPARTMENT_HEAD', null, null, null) is null
  and private.job_role_of('TEAM_MEMBER', null, null, 'BUSINESS_ASSOCIATE') is null and private.job_role_of('TEAM_HEAD', null, 'SUPPORT', 'BUSINESS_ASSOCIATE') is null
  and private.job_role_of('TEAM_MEMBER', 'TELECALLER', 'SALES', 'BUSINESS_ASSOCIATE') = 'TELECALLER', 'the rule: a head (who has no team) from the stored job role, everybody else as before');
update profiles set job_role = 'BUSINESS_ASSOCIATE' where id = test.id('jrc_hs');
create or replace function test.jrc_report(p_department text) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', e ->> 'name', 'as', s ->> 'designation', 'team', e ->> 'teamName') order by e ->> 'name'), '[]')
    from jsonb_array_elements(perf_report_as(current_date, current_date, test.jrc_dept(p_department)) -> 'sections') s, jsonb_array_elements(s -> 'employees') e $$;
set role authenticated;
select test.login('hr_head');
select test.check(test.jrc_report('jrc-a') = jsonb_build_array(
    jsonb_build_object('name', 'JRC hs', 'as', 'BUSINESS_ASSOCIATE', 'team', null), jsonb_build_object('name', 'JRC l2', 'as', 'BUSINESS_ASSOCIATE', 'team', 'Sales'),
    jsonb_build_object('name', 'JRC se', 'as', 'SALES_EXECUTIVE', 'team', 'Sales'), jsonb_build_object('name', 'JRC tc', 'as', 'TELECALLER', 'team', 'Sales')),
  'HR''s department report lists the Department Head (no team) and the Team Leads under their job role');
select test.check((select count(*) = 1 from jsonb_array_elements(perf_options_all() -> 'employees') x where x ->> 'name' = 'JRC hs' and x ->> 'designation' = 'BUSINESS_ASSOCIATE'), 'and HR finds the head under that job role in the employee list');
select test.login('sa');
select test.check(test.jrc_report('jrc-a') @> '[{"name": "JRC hs"}]', 'the Managing Director sees the same');
select test.login('jrc_hs');
select test.check(not test.jrc_report('jrc-a') @> '[{"name": "JRC hs"}]' and test.jrc_report('jrc-a') @> '[{"name": "JRC l2"}, {"name": "JRC tc"}]', 'the Sales Department Head''s own report has their Team Leads and no Department Head, as before');
select test.login('jrc_l2');
select test.check(not test.jrc_report('jrc-a') @> '[{"name": "JRC hs"}]', 'nor has a Team Lead''s');
reset role;
select set_config('request.jwt.claims', '', false);

delete from auth.users where email like 'jrc.%@example.com';
delete from test.users where name like 'jrc\_%';
delete from teams where department_id in (select id from departments where slug like 'jrc-%');
delete from departments where slug like 'jrc-%';
\echo '   job role choice: all checks passed'

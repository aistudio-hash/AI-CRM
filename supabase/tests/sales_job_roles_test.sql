-- =============================================================================
-- Sales job roles (migration 20270602000100): the OPERATIONAL job role (Telecaller / Business Associate / Sales Executive) is kept apart from the
-- hierarchy role (Department Head / Team Lead / Team Member). Proves:
--   * private.apply_sales_job_roles() previews (changes nothing) and applies to ONE department, only with the confirmed department id and the change
--     count the preview showed; refusals change nothing; the app cannot call it; a second run changes nothing and writes no audit;
--   * a Team Lead can be a Sales Executive: only profiles.job_role is written for him, his role, status, team, department, manager, dashboard stay;
--   * Team Members get the matching sales_sub_role (the dashboards follow); a member holding another Sales role is skipped; an inactive member, another
--     department and a Support team are untouched;
--   * HR > Employee Performance and HR > Crocodial Activity read the same job role (roster, filter, "jobRole" of each person), and the hierarchy
--     Designation filter still works for the same people.
-- Synthetic data only. Runs after rls_test.sql (reuses sa, hr_head, test.team, test.create_auth_user).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Sales job roles'
reset role;
select set_config('request.jwt.claims', '', false);
-- other test files re-run older migrations: the newest definitions are restored
\i supabase/migrations/20270502000100_crocodial_activity_reports.sql
\i supabase/migrations/20270503000100_crocodial_hr_activity.sql
\i supabase/migrations/20270507000100_employee_performance_reports.sql
\i supabase/migrations/20270526000100_employee_performance_any_role.sql
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270609000100_job_role_choice.sql

delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_JRTEST';
drop table if exists public.jr_before;
drop table if exists public.jr_audit0;

-- a department of its own with two Sales teams and a Support team, and a Sales team of another department
insert into departments (slug, name) values ('jr-dept', 'JR Department') on conflict (slug) do nothing;
insert into teams (department_id, name, division) select test.dept('jr-dept'), n, d::team_division from (values ('JR Sales', 'SALES'), ('JR Sales Two', 'SALES'), ('JR Support', 'SUPPORT')) x(n, d)
  where not exists (select 1 from teams t where t.department_id = test.dept('jr-dept') and t.name = x.n);
insert into teams (department_id, name, division) select test.dept('whatsbox'), 'JR Sales Other', 'SALES' where not exists (select 1 from teams where department_id = test.dept('whatsbox') and name = 'JR Sales Other');

create or replace function test.jr_user(p_name text, p_full text, p_role text, p_dept text, p_team text) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', p_full),
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team(p_dept, p_team)));
  end if;
end $$;
create or replace function test.jr_email(p text) returns text language sql stable as $$ select replace(p, '_', '.') || '@example.com' $$;
grant execute on all functions in schema test to anon, authenticated;
-- the concerned department: an unnamed Team Lead, the Telecaller, the Sales Executive (a TEAM LEAD), three members, one inactive, one Influencer,
-- a member of the second Sales team and that team's Team Lead (chosen as a Business Associate too)
select test.jr_user('jr_lead', 'JR Lead', 'TEAM_HEAD', 'jr-dept', 'JR Sales');
select test.jr_user('jr_tc', 'JR Telecaller', 'TEAM_MEMBER', 'jr-dept', 'JR Sales');
select test.jr_user('jr_se', 'JR Executive', 'TEAM_HEAD', 'jr-dept', 'JR Sales');
select test.jr_user('jr_m1', 'JR Member One', 'TEAM_MEMBER', 'jr-dept', 'JR Sales');
select test.jr_user('jr_m2', 'JR Member Two', 'TEAM_MEMBER', 'jr-dept', 'JR Sales');
select test.jr_user('jr_m3', 'JR Member Three', 'TEAM_MEMBER', 'jr-dept', 'JR Sales');
select test.jr_user('jr_off', 'JR Inactive Member', 'TEAM_MEMBER', 'jr-dept', 'JR Sales');
select test.jr_user('jr_inf', 'JR Influencer', 'TEAM_MEMBER', 'jr-dept', 'JR Sales');
select test.jr_user('jr_two', 'JR Second Team Member', 'TEAM_MEMBER', 'jr-dept', 'JR Sales Two');
select test.jr_user('jr_ext', 'JR Second Team Lead', 'TEAM_HEAD', 'jr-dept', 'JR Sales Two');
select test.jr_user('jr_oth', 'JR Other Department Member', 'TEAM_MEMBER', 'whatsbox', 'JR Sales Other');
select test.jr_user('jr_sup', 'JR Support Member', 'TEAM_MEMBER', 'jr-dept', 'JR Support');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'jr\_%');
update profiles set status = 'SUSPENDED' where id = test.id('jr_off');
-- today (reset on every run): the Telecaller is a Business Associate, one member already a Telecaller, one an Influencer, nobody has a job_role
update profiles set job_role = null where id in (select id from test.users where name like 'jr\_%');
update profiles set sales_sub_role = null where id in (select id from test.users where name like 'jr\_%');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('jr_tc');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('jr_m1'), test.id('jr_off'), test.id('jr_oth'));
update profiles set sales_sub_role = 'INFLUENCER' where id = test.id('jr_inf');
update profiles set manager_id = test.id('jr_lead') where id in (test.id('jr_tc'), test.id('jr_m1'), test.id('jr_m2'));

create table public.jr_audit0 as select count(*)::int as c from audit_logs where action = 'SALES_SUB_ROLE_SET' and metadata ->> 'via' = 'migration 20270602000100' and entity_id in (select id from test.users where name like 'jr\_%');
create table public.jr_before as select id, sales_sub_role, job_role, role::text as role, status::text as status, team_id, department_id, default_dashboard, manager_id
  from profiles where id in (select id from test.users where name like 'jr\_%');
create or replace function test.jr_changed() returns bigint language sql stable as $$
  select count(*) from public.jr_before b join profiles p using (id)
   where (p.sales_sub_role, p.job_role, p.role::text, p.status::text, p.team_id, p.department_id, p.manager_id, p.default_dashboard)
         is distinct from (b.sales_sub_role, b.job_role, b.role, b.status, b.team_id, b.department_id, b.manager_id, b.default_dashboard) $$;
grant select on public.jr_before to public;
create or replace function test.jr_job(p text) returns text language sql stable as $$ select job_role from profiles where id = test.id(p) $$;
create or replace function test.jr_sub(p text) returns text language sql stable as $$ select sales_sub_role from profiles where id = test.id(p) $$;
grant execute on all functions in schema test to anon, authenticated;

-- the preview: names the department and who would change, changes nothing --------------------------------------------------------------------------
create temp table jr_preview as select private.apply_sales_job_roles(test.jr_email('jr_tc'), test.jr_email('jr_se')) as j;
select test.check((select j ->> 'applied' from jr_preview) = 'false' and (select (j ->> 'changed')::int from jr_preview) = 0 and test.jr_changed() = 0, 'the preview changes nothing');
select test.check((select j #>> '{department,id}' from jr_preview) = test.dept('jr-dept')::text and (select j #>> '{department,name}' from jr_preview) = 'JR Department', 'the preview names the exact department');
select test.check((select (j ->> 'changes')::int from jr_preview) = 6, 'six people would change (the Telecaller, the Executive, three members and the second team member)');
select test.check((select jsonb_agg(x ->> 'name' order by x ->> 'name') from jr_preview, jsonb_array_elements(j -> 'people') x where x ->> 'becomes' = 'BUSINESS_ASSOCIATE')
  = '["JR Member One", "JR Member Three", "JR Member Two", "JR Second Team Member"]'::jsonb, 'the Business Associates are the active members of the department''s Sales teams (not the inactive, the Influencer, Support or another department)');
select test.check((select x ->> 'hierarchyRole' from jr_preview, jsonb_array_elements(j -> 'people') x where x ->> 'name' = 'JR Executive') = 'TEAM_HEAD'
  and (select x ->> 'becomes' from jr_preview, jsonb_array_elements(j -> 'people') x where x ->> 'name' = 'JR Executive') = 'SALES_EXECUTIVE', 'the Sales Executive is shown as a Team Lead whose job role becomes Sales Executive');
select test.check((select jsonb_agg(x ->> 'name' order by x ->> 'name') from jr_preview, jsonb_array_elements(j -> 'notChanged') x) = '["JR Lead", "JR Second Team Lead"]'::jsonb, 'the other Team Leads are listed as not changed');
select test.check((select jsonb_agg(x ->> 'name') from jr_preview, jsonb_array_elements(j -> 'skipped') x) = '["JR Influencer"]'::jsonb, 'and the Influencer is listed as skipped');

-- refusals change nothing ------------------------------------------------------------------------------------------------------------------------
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.oth@example.com', test.dept('jr-dept'), 6)$$, 'two people of different departments are refused', 'not in the same department');
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.se@example.com', test.dept('whatsbox'), 6)$$, 'confirming another department than theirs is refused', 'department confirmed is not');
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.se@example.com', test.dept('jr-dept'), 99)$$, 'a change count that differs from the preview is refused', 'preview showed 99');
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.se@example.com', test.dept('jr-dept'))$$, 'the apply without the change count is refused', 'preview showed');
select test.must_fail($$select private.apply_sales_job_roles('nobody@example.com', 'jr.se@example.com')$$, 'an unknown email is refused', 'No profile');
select test.must_fail($$select private.apply_sales_job_roles('jr.off@example.com', 'jr.se@example.com')$$, 'an inactive person is refused', 'not ACTIVE');
select test.must_fail($$select private.apply_sales_job_roles('jr.sup@example.com', 'jr.se@example.com')$$, 'a Support team member is refused', 'not in a Sales team');
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.tc@example.com')$$, 'the same person twice is refused', 'same person');
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.se@example.com', test.dept('jr-dept'), 7, array['jr.sup@example.com'])$$, 'a Support person cannot be added as a Business Associate', 'not an active Team Member or Team Lead of a Sales team');
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.se@example.com', test.dept('jr-dept'), 7, array['jr.oth@example.com'])$$, 'nor a person of another department', 'not an active Team Member or Team Lead');
select test.check(test.jr_changed() = 0, 'and none of those refusals changed anything');
-- the app cannot call it
set role authenticated;
select test.must_fail($$select private.apply_sales_job_roles('jr.tc@example.com', 'jr.se@example.com', null)$$, 'an app user cannot call it', 'permission denied');
reset role;

-- the apply: with the second Team Lead chosen as a Business Associate too -------------------------------------------------------------------------
create temp table jr_apply as select private.apply_sales_job_roles(test.jr_email('jr_tc'), test.jr_email('jr_se'), test.dept('jr-dept'), 7, array[test.jr_email('jr_ext')]) as j;
select test.check((select j ->> 'applied' from jr_apply) = 'true' and (select (j ->> 'changed')::int from jr_apply) = 7, 'the apply changes the seven people whose role differed');
select test.check(test.jr_job('jr_tc') = 'TELECALLER' and test.jr_sub('jr_tc') = 'TELECALLER', 'the named Telecaller is a Telecaller (member: sales role set too)');
select test.check(test.jr_job('jr_se') = 'SALES_EXECUTIVE' and test.jr_sub('jr_se') is null, 'the named Team Lead is a Sales Executive (job role only, no sales role)');
select test.check(test.jr_job('jr_m1') = 'BUSINESS_ASSOCIATE' and test.jr_sub('jr_m1') = 'BUSINESS_ASSOCIATE' and test.jr_sub('jr_m2') = 'BUSINESS_ASSOCIATE' and test.jr_sub('jr_m3') = 'BUSINESS_ASSOCIATE'
  and test.jr_sub('jr_two') = 'BUSINESS_ASSOCIATE', 'the remaining members are Business Associates (one was a Telecaller)');
select test.check(test.jr_job('jr_ext') = 'BUSINESS_ASSOCIATE' and test.jr_sub('jr_ext') is null, 'the chosen second Team Lead is a Business Associate by job role only');
select test.check(test.jr_job('jr_lead') is null and test.jr_sub('jr_lead') is null, 'the Team Lead not chosen is untouched');
select test.check(test.jr_sub('jr_inf') = 'INFLUENCER' and test.jr_job('jr_inf') is null, 'a member with another Sales role is left alone');
select test.check(test.jr_sub('jr_off') = 'TELECALLER' and test.jr_job('jr_off') is null and test.jr_sub('jr_oth') = 'TELECALLER' and test.jr_job('jr_oth') is null and test.jr_job('jr_sup') is null,
  'an inactive member, another department and the Support member are untouched');
select test.check((select count(*) from public.jr_before b join profiles p using (id) where (p.role::text, p.status::text, p.team_id, p.department_id, p.manager_id) is distinct from (b.role, b.status, b.team_id, b.department_id, b.manager_id)) = 0,
  'no role, status, team, department or manager changed: hierarchy and administrative access are untouched');
select test.check((select default_dashboard from profiles where id = test.id('jr_se')) is not distinct from (select default_dashboard from public.jr_before where id = test.id('jr_se'))
  and (select default_dashboard from profiles where id = test.id('jr_ext')) is not distinct from (select default_dashboard from public.jr_before where id = test.id('jr_ext')), 'a Team Lead keeps his dashboard');
select test.check((select default_dashboard from profiles where id = test.id('jr_tc')) = 'telecaller' and (select default_dashboard from profiles where id = test.id('jr_m2')) = 'business-associate', 'the members'' dashboards follow their roles');
select test.check((select count(*) from audit_logs where action = 'SALES_SUB_ROLE_SET' and metadata ->> 'via' = 'migration 20270602000100' and entity_id in (select id from test.users where name like 'jr\_%')) - (select c from public.jr_audit0) = 7, 'seven audit records were written');
select test.check((select metadata ->> 'previousSalesSubRole' from audit_logs where action = 'SALES_SUB_ROLE_SET' and entity_id = test.id('jr_tc') order by created_at desc limit 1) = 'BUSINESS_ASSOCIATE', 'with the previous role');

-- HR > Employee Performance reads the job role --------------------------------------------------------------------------------------------------
select test.login('sa');
select test.check((select designation from private.perf_roster(test.dept('jr-dept'), null, test.id('jr_tc'))) = 'TELECALLER'
  and (select designation from private.perf_roster(test.dept('jr-dept'), null, test.id('jr_se'))) = 'SALES_EXECUTIVE'
  and (select designation from private.perf_roster(test.dept('jr-dept'), null, test.id('jr_m2'))) = 'BUSINESS_ASSOCIATE'
  and (select designation from private.perf_roster(test.dept('jr-dept'), null, test.id('jr_ext'))) = 'BUSINESS_ASSOCIATE', 'Employee Performance lists them as Telecaller, Sales Executive (a Team Lead) and Business Associate');
select test.check((select count(*) from private.perf_roster(test.dept('jr-dept'), 'BUSINESS_ASSOCIATE', null) where full_name like 'JR %') = 5, 'the Business Associate filter returns the four members and the second Team Lead');
select test.check((select count(*) from private.perf_roster(test.dept('jr-dept'), null, test.id('jr_inf'))) = 0 and (select count(*) from private.perf_roster(test.dept('jr-dept'), null, test.id('jr_lead'))) = 0,
  'a member with another Sales role and a Team Lead without a job role are not in the three-role report');

-- HR > Crocodial Activity reads it too: connect the people to a synthetic account -----------------------------------------------------------------
select set_config('request.jwt.claims', '', false);
reset role;
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('JR account', 'CROCODIAL_TOKEN_JRTEST', true, 'Asia/Kolkata');
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('jr-dept'), 'SALES', true) on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled) select id, test.dept('jr-dept'), 'SALES', true from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_JRTEST';
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select c.id, 940000 + row_number() over (order by u.name), u.name, u.id, test.dept('jr-dept'), 'SALES', 'APPROVED', now() - interval '30 days', now() - interval '30 days'
  from crocodial_connections c, test.users u where c.credential_ref = 'CROCODIAL_TOKEN_JRTEST' and u.name in ('jr_tc', 'jr_se', 'jr_m1', 'jr_m2', 'jr_lead');
select test.login('hr_head');
create temp table jr_hr as select public.croc_hr_activity(current_date, current_date, test.dept('jr-dept'), 'SALES') as j;
create temp table jr_people as select p as x from jr_hr, jsonb_array_elements(j -> 'sections') s, jsonb_array_elements(s -> 'people') p;
select test.check((select x ->> 'jobRole' from jr_people where x ->> 'name' = 'JR Telecaller') = 'TELECALLER' and (select x ->> 'jobRole' from jr_people where x ->> 'name' = 'JR Executive') = 'SALES_EXECUTIVE'
  and (select x ->> 'jobRole' from jr_people where x ->> 'name' = 'JR Member Two') = 'BUSINESS_ASSOCIATE', 'HR Crocodial Activity gives every person the job role');
select test.check((select x ->> 'jobRole' from jr_people where x ->> 'name' = 'JR Lead') is null, 'a Team Lead without a job role has none');
select test.check((select x ->> 'designation' from jr_people where x ->> 'name' = 'JR Executive') = 'Team Lead' and (select x ->> 'role' from jr_people where x ->> 'name' = 'JR Executive') = 'TEAM_HEAD',
  'while the hierarchy designation of the Sales Executive is still Team Lead');
select test.check((select jsonb_agg(p ->> 'name' order by p ->> 'name') from public.croc_hr_activity(current_date, current_date, test.dept('jr-dept'), 'SALES', null, null, 'SALES_EXECUTIVE') j,
    jsonb_array_elements(j -> 'sections') s, jsonb_array_elements(s -> 'people') p) = '["JR Executive"]'::jsonb, 'the Job Role filter returns exactly the Sales Executive (a Team Lead)');
select test.check((select jsonb_agg(p ->> 'name' order by p ->> 'name') from public.croc_hr_activity(current_date, current_date, test.dept('jr-dept'), 'SALES', null, null, 'BUSINESS_ASSOCIATE') j,
    jsonb_array_elements(j -> 'sections') s, jsonb_array_elements(s -> 'people') p) = '["JR Member One", "JR Member Two"]'::jsonb, 'the Business Associate filter returns the connected Business Associates');
select test.check((select public.croc_hr_activity(current_date, current_date, test.dept('jr-dept'), 'SALES', null, null, 'TELECALLER') -> 'filters' ->> 'jobRole') = 'TELECALLER', 'the report echoes the job-role filter');
select test.check((select jsonb_agg(p ->> 'name' order by p ->> 'name') from public.croc_hr_activity(current_date, current_date, test.dept('jr-dept'), 'SALES', 'TEAM_HEAD') j,
    jsonb_array_elements(j -> 'sections') s, jsonb_array_elements(s -> 'people') p) = '["JR Executive", "JR Lead"]'::jsonb, 'the hierarchy Designation filter still works as before (Team Leads)');
select test.must_fail($$select public.croc_hr_activity(current_date, current_date, null, null, null, null, 'TEAM_HEAD')$$, 'a hierarchy role is not a job role', 'Telecaller, Business Associate or Sales Executive');

-- running it again changes nothing and writes nothing -------------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '', false);
reset role;
select test.check((select (private.apply_sales_job_roles(test.jr_email('jr_tc'), test.jr_email('jr_se'), test.dept('jr-dept'), 0, array[test.jr_email('jr_ext')]) ->> 'changed')::int) = 0, 'a second run changes nothing');
select test.check((select count(*) from audit_logs where action = 'SALES_SUB_ROLE_SET' and metadata ->> 'via' = 'migration 20270602000100' and entity_id in (select id from test.users where name like 'jr\_%')) - (select c from public.jr_audit0) = 7, 'and writes no audit record');

-- clean up so the file can run again ------------------------------------------------------------------------------------------------------------------
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_JRTEST';
drop table public.jr_before;
drop table public.jr_audit0;
\echo '--- Sales job roles OK'

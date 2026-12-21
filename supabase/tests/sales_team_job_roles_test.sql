-- =============================================================================
-- Sales team job roles (migration 20270601000100): private.apply_sales_team_job_roles() previews and then applies Telecaller / Sales Executive /
-- Business Associate to ONE Sales team: the preview changes nothing, an uncertain or wrongly confirmed team changes nothing, only ACTIVE Team Members
-- of that team change, Team Leads / other teams / other departments / other Sales roles are untouched, a re-run changes nothing, every change is
-- audited, and HR > Employee Performance (perf_roster) and the dashboard value follow. Synthetic data only.
-- Runs after rls_test.sql (reuses sa, test.team, test.create_auth_user).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Sales team job roles'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270601000100_sales_team_job_roles.sql
\i supabase/migrations/20270601000100_sales_team_job_roles.sql

-- two Sales teams of one department of their own (so the existing fixtures' members are not in them) and a Support team
insert into teams (department_id, name, division) select test.dept('wabastore'), 'JR Sales', 'SALES' where not exists (select 1 from teams where department_id = test.dept('wabastore') and name = 'JR Sales');
insert into teams (department_id, name, division) select test.dept('wabastore'), 'JR Sales Two', 'SALES' where not exists (select 1 from teams where department_id = test.dept('wabastore') and name = 'JR Sales Two');
insert into teams (department_id, name, division) select test.dept('wabastore'), 'JR Support', 'SUPPORT' where not exists (select 1 from teams where department_id = test.dept('wabastore') and name = 'JR Support');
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
-- the concerned team: a lead, the Telecaller, the Sales Executive, three more members, one inactive, one Influencer
select test.jr_user('jr_lead', 'JR Lead', 'TEAM_HEAD', 'wabastore', 'JR Sales');
select test.jr_user('jr_tc', 'JR Telecaller', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
select test.jr_user('jr_se', 'JR Executive', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
select test.jr_user('jr_m1', 'JR Member One', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
select test.jr_user('jr_m2', 'JR Member Two', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
select test.jr_user('jr_m3', 'JR Member Three', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
select test.jr_user('jr_off', 'JR Inactive Member', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
select test.jr_user('jr_inf', 'JR Influencer', 'TEAM_MEMBER', 'wabastore', 'JR Sales');
-- unrelated people: another Sales team of the same department, a Sales team of another department, a Support member
select test.jr_user('jr_two', 'JR Second Team Member', 'TEAM_MEMBER', 'wabastore', 'JR Sales Two');
select test.jr_user('jr_oth', 'JR Other Department Member', 'TEAM_MEMBER', 'whatsbox', 'JR Sales Other');
select test.jr_user('jr_sup', 'JR Support Member', 'TEAM_MEMBER', 'wabastore', 'JR Support');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'jr\_%');
update profiles set status = 'SUSPENDED' where id = test.id('jr_off');
-- today: the Telecaller is a Business Associate, the Executive a Telecaller, one member already a Telecaller, one an Influencer (all to be corrected or kept)
update profiles set sales_sub_role = null where id in (test.id('jr_lead'), test.id('jr_m2'), test.id('jr_m3'), test.id('jr_sup'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('jr_tc');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('jr_se'), test.id('jr_m1'));
update profiles set sales_sub_role = 'INFLUENCER' where id = test.id('jr_inf');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('jr_two'), test.id('jr_oth'), test.id('jr_off'));

create table public.jr_audit0 as select count(*)::int as c from audit_logs where action = 'SALES_SUB_ROLE_SET' and metadata ->> 'via' = 'migration 20270601000100' and entity_id in (select id from test.users where name like 'jr\_%');
create table public.jr_before as select id, sales_sub_role, role::text as role, status::text as status, team_id, department_id, default_dashboard, manager_id
  from profiles where id in (select id from test.users where name like 'jr\_%');
create function test.jr_changed() returns bigint language sql stable as $$
  select count(*) from public.jr_before b join profiles p using (id)
   where (p.sales_sub_role, p.role::text, p.status::text, p.team_id, p.department_id, p.manager_id) is distinct from (b.sales_sub_role, b.role, b.status, b.team_id, b.department_id, b.manager_id) $$;
grant select on public.jr_before to public;
create function test.jr_role(p text) returns text language sql stable as $$ select sales_sub_role from profiles where id = test.id(p) $$;
grant execute on all functions in schema test to anon, authenticated;

-- the preview: names the team and who would change, changes nothing -----------------------------------------------------------------------------
create temp table jr_preview as select private.apply_sales_team_job_roles(test.jr_email('jr_tc'), test.jr_email('jr_se')) as j;
select test.check((select j ->> 'applied' from jr_preview) = 'false' and (select (j ->> 'changed')::int from jr_preview) = 0 and test.jr_changed() = 0, 'the preview changes nothing');
select test.check((select j #>> '{team,id}' from jr_preview) = test.team('wabastore', 'JR Sales')::text and (select j #>> '{team,name}' from jr_preview) = 'JR Sales', 'the preview names the exact team');
select test.check((select jsonb_agg(x ->> 'name' order by x ->> 'name') from jr_preview, jsonb_array_elements(j -> 'businessAssociates') x) = '["JR Member One", "JR Member Three", "JR Member Two"]'::jsonb,
  'it lists exactly the three active members who would become Business Associates (not the lead, the two named people, the inactive member or the Influencer)');
select test.check((select jsonb_agg(x ->> 'name') from jr_preview, jsonb_array_elements(j -> 'skipped') x) = '["JR Influencer"]'::jsonb, 'and the Influencer is listed as skipped');

-- an uncertain or wrong team is refused and nothing changes ------------------------------------------------------------------------------------------
select test.must_fail($$select private.apply_sales_team_job_roles('jr.tc@example.com', 'jr.two@example.com', test.team('wabastore', 'JR Sales'))$$, 'two people of different teams: the team is not certain', 'not in the same team');
select test.must_fail($$select private.apply_sales_team_job_roles('jr.tc@example.com', 'jr.oth@example.com', test.team('wabastore', 'JR Sales'))$$, 'two people of different departments are refused', 'not in the same team');
select test.must_fail($$select private.apply_sales_team_job_roles('jr.tc@example.com', 'jr.se@example.com', test.team('wabastore', 'JR Sales Two'))$$, 'confirming another team than theirs is refused', 'team confirmed is not the team');
select test.must_fail($$select private.apply_sales_team_job_roles('nobody@example.com', 'jr.se@example.com', test.team('wabastore', 'JR Sales'))$$, 'an unknown email is refused', 'No profile');
select test.must_fail($$select private.apply_sales_team_job_roles('jr.lead@example.com', 'jr.se@example.com', test.team('wabastore', 'JR Sales'))$$, 'a Team Lead cannot be the named Telecaller', 'must be Team Members');
select test.must_fail($$select private.apply_sales_team_job_roles('jr.off@example.com', 'jr.se@example.com', test.team('wabastore', 'JR Sales'))$$, 'an inactive person is refused', 'must be ACTIVE');
select test.must_fail($$select private.apply_sales_team_job_roles('jr.sup@example.com', 'jr.sup@example.com', test.team('wabastore', 'JR Support'))$$, 'the same person twice is refused', 'same person');
select test.must_fail($$select private.apply_sales_team_job_roles('jr.sup@example.com', 'jr.m1@example.com', test.team('wabastore', 'JR Support'))$$, 'a Support team is refused', 'not in the same team');
select test.check(test.jr_changed() = 0, 'and none of those refusals changed anything');
-- the app cannot call it
set role authenticated;
select test.must_fail($$select private.apply_sales_team_job_roles('jr.tc@example.com', 'jr.se@example.com', null)$$, 'an app user cannot call it', 'permission denied');
reset role;

-- the apply -----------------------------------------------------------------------------------------------------------------------------------------------
create temp table jr_apply as select private.apply_sales_team_job_roles(test.jr_email('jr_tc'), test.jr_email('jr_se'), test.team('wabastore', 'JR Sales')) as j;
select test.check((select j ->> 'applied' from jr_apply) = 'true' and (select (j ->> 'changed')::int from jr_apply) = 5, 'the apply changes the five people whose role differed (Telecaller, Executive, three members)');
select test.check(test.jr_role('jr_tc') = 'TELECALLER', 'the named Telecaller is a Telecaller');
select test.check(test.jr_role('jr_se') is null, 'the named Sales Executive is a Sales Executive (no Sales role)');
select test.check(test.jr_role('jr_m1') = 'BUSINESS_ASSOCIATE' and test.jr_role('jr_m2') = 'BUSINESS_ASSOCIATE' and test.jr_role('jr_m3') = 'BUSINESS_ASSOCIATE', 'the remaining members are Business Associates (one was a Telecaller)');
select test.check(test.jr_role('jr_inf') = 'INFLUENCER', 'a member with another Sales role is left alone');
select test.check(test.jr_role('jr_off') = 'TELECALLER' and test.jr_role('jr_two') = 'TELECALLER' and test.jr_role('jr_oth') = 'TELECALLER', 'an inactive member, another team and another department are untouched');
select test.check(test.jr_role('jr_lead') is null and test.jr_role('jr_sup') is null, 'the Team Lead and the Support member are untouched');
select test.check((select count(*) from public.jr_before b join profiles p using (id) where (p.role::text, p.status::text, p.team_id, p.department_id, p.manager_id) is distinct from (b.role, b.status, b.team_id, b.department_id, b.manager_id)) = 0,
  'no role, status, team, department or manager changed: administrative access is untouched');
select test.check((select count(*) from public.jr_before b join profiles p using (id) where p.sales_sub_role is distinct from b.sales_sub_role) = 5, 'exactly five rows changed in all');
-- the dashboards follow
select test.check((select default_dashboard from profiles where id = test.id('jr_tc')) = 'telecaller' and (select default_dashboard from profiles where id = test.id('jr_se')) = 'sales-member'
  and (select default_dashboard from profiles where id = test.id('jr_m1')) = 'business-associate', 'the dashboard follows each role (telecaller, sales-member, business-associate)');
-- every change is audited
select test.check((select count(*) from audit_logs where action = 'SALES_SUB_ROLE_SET' and metadata ->> 'via' = 'migration 20270601000100' and entity_id in (select id from test.users where name like 'jr\_%')) - (select c from public.jr_audit0) = 5, 'five audit records were written');
select test.check((select metadata ->> 'previousSalesSubRole' from audit_logs where action = 'SALES_SUB_ROLE_SET' and entity_id = test.id('jr_tc') order by created_at desc limit 1) = 'BUSINESS_ASSOCIATE', 'with the previous role');
select test.login('sa');
-- HR > Employee Performance reads the role: the roster (database function behind the report) shows the three designations
select test.check((select designation from private.perf_roster(test.dept('wabastore'), null, test.id('jr_tc'))) = 'TELECALLER'
  and (select designation from private.perf_roster(test.dept('wabastore'), null, test.id('jr_se'))) = 'SALES_EXECUTIVE'
  and (select designation from private.perf_roster(test.dept('wabastore'), null, test.id('jr_m2'))) = 'BUSINESS_ASSOCIATE', 'Employee Performance lists them as Telecaller, Sales Executive and Business Associate');
select test.check((select count(*) from private.perf_roster(test.dept('wabastore'), 'BUSINESS_ASSOCIATE', null) where full_name like 'JR Member %') = 3, 'the Business Associate filter returns the three members');
select test.check((select count(*) from private.perf_roster(test.dept('wabastore'), null, test.id('jr_inf'))) = 0, 'a member with another Sales role is not in the three-role report');

select set_config('request.jwt.claims', '', false);

-- running it again changes nothing and writes nothing -------------------------------------------------------------------------------------------------------
select test.check((select (private.apply_sales_team_job_roles(test.jr_email('jr_tc'), test.jr_email('jr_se'), test.team('wabastore', 'JR Sales')) ->> 'changed')::int) = 0, 'a second run changes nothing');
select test.check((select count(*) from audit_logs where action = 'SALES_SUB_ROLE_SET' and metadata ->> 'via' = 'migration 20270601000100' and entity_id in (select id from test.users where name like 'jr\_%')) - (select c from public.jr_audit0) = 5, 'and writes no audit record');

-- clean up so the file can run again ------------------------------------------------------------------------------------------------------------------------
drop table public.jr_before;
drop table public.jr_audit0;
\echo '--- Sales team job roles OK'

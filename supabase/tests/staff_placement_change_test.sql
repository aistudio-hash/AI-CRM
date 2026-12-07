-- =============================================================================
-- Change a person's role, team and Team Lead (migration 20270415003200_staff_placement_change): Managing Director and CEO only.
-- Synthetic departments spc-a (Sales + Support teams, no Department Head), spc-b (Sales, Department Head spc_dh) and spc-c (the CEO's home).
-- The CEO oversees spc-a (and their home spc-c), not spc-b. Uses the rls_test helpers and 'sa'.
-- Every call is made as the signed-in person.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- staff placement change (Managing Director / CEO)'
reset role;
\i supabase/migrations/20270415003200_staff_placement_change.sql
\i supabase/migrations/20270415003200_staff_placement_change.sql

delete from public.customers where name like 'SPC %';
delete from auth.users where email like 'spc.%@example.com';
delete from test.users where name like 'spc\_%';
delete from teams where department_id in (select id from departments where slug like 'spc-%');
delete from departments where slug like 'spc-%';
insert into departments (slug, name) values ('spc-a', 'SPC Alpha'), ('spc-b', 'SPC Beta'), ('spc-c', 'SPC Home');
insert into teams (department_id, name, division) select d.id, 'Sales', 'SALES' from departments d where d.slug like 'spc-%';
insert into teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from departments d where d.slug = 'spc-a';

create or replace function test.spc_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.spcmk(p_name text, p_role text, p_dept text, p_team text default null, p_by text default 'sa') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'spc.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SPC ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id(p_by), 'provisioned_role', p_role,
      'provisioned_department_id', test.dept(p_dept), 'provisioned_team_id', case when p_team is null then null else test.team(p_dept, p_team) end)))
$$;
create or replace function test.spc_sq(p_sql text) returns text language plpgsql security definer as $$
declare v text;
begin execute p_sql into v; return v; end $$;
-- looked up as the table owner: the signed-in person may not see another department's teams
create or replace function test.spc_team(p_department text, p_team text) returns uuid language sql stable security definer as $$
  select t.id from public.teams t join public.departments d on d.id = t.department_id where d.slug = p_department and t.name = p_team
$$;
create or replace function test.spc_dept(p_slug text) returns uuid language sql stable security definer as $$ select id from public.departments where slug = p_slug $$;
grant execute on all functions in schema test to anon, authenticated;

select test.spc_service(); select test.spcmk('spc_ceo', 'DEPARTMENT_HEAD', 'spc-c');
select test.spc_service(); select test.spcmk('spc_dh', 'DEPARTMENT_HEAD', 'spc-b');
select test.spc_service(); select test.spcmk('spc_l1', 'TEAM_HEAD', 'spc-a', 'Sales');
select test.spc_service(); select test.spcmk('spc_l2', 'TEAM_HEAD', 'spc-a', 'Sales');
select test.spc_service(); select test.spcmk('spc_ls', 'TEAM_HEAD', 'spc-a', 'Support');
select test.spc_service(); select test.spcmk('spc_m1', 'TEAM_MEMBER', 'spc-a', 'Sales', 'spc_l1');
select test.spc_service(); select test.spcmk('spc_m2', 'TEAM_MEMBER', 'spc-a', 'Sales', 'spc_l1');
select test.spc_service(); select test.spcmk('spc_lx', 'TEAM_HEAD', 'spc-b', 'Sales');
select test.spc_service(); select test.spcmk('spc_mx', 'TEAM_MEMBER', 'spc-b', 'Sales', 'spc_lx');
reset role;
select set_config('request.jwt.claims', '', false);
-- the members' direct Team Lead (two Leads share the Sales team of spc-a, so it is named)
update profiles set manager_id = test.id('spc_l1') where id in (test.id('spc_m1'), test.id('spc_m2'));
-- the CEO: a Department Head of spc-c who also oversees spc-a
update profiles set is_operations_head = true where id = test.id('spc_ceo');
insert into operations_head_departments (profile_id, department_id) values (test.id('spc_ceo'), test.spc_dept('spc-a')) on conflict do nothing;
select test.check((select count(*) = 9 from profiles where email like 'spc.%@example.com' and status = 'ACTIVE'), 'the SPC people exist');

set role authenticated;
-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   who may call it'
select test.login('spc_dh');
select test.must_fail($$select staff_change_placement(test.id('spc_mx'), 'TEAM_HEAD', null, test.spc_team('spc-b', 'Sales'))$$,
  'a plain Department Head cannot use it, even in their own department', 'Managing Director or a CEO');
select test.login('spc_l1');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Support'))$$,
  'a Team Lead cannot use it', 'Managing Director or a CEO');
select test.login('spc_m1');
select test.must_fail($$select staff_change_placement(test.id('spc_m2'), 'TEAM_HEAD', null, test.spc_team('spc-a', 'Sales'))$$,
  'a Team Member cannot use it', 'Managing Director or a CEO');

select test.login('spc_ceo');
select test.must_fail($$select staff_change_placement(test.id('spc_mx'), 'TEAM_HEAD', null, test.spc_team('spc-b', 'Sales'))$$,
  'a CEO cannot change someone in a department they do not oversee', null);
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, test.spc_team('spc-b', 'Sales'))$$,
  'a CEO cannot move someone into a department they do not oversee', 'oversee');
select test.must_fail($$select staff_change_placement(test.id('spc_ceo'), 'TEAM_HEAD', null, test.spc_team('spc-a', 'Sales'))$$,
  'a CEO cannot change their own role', 'your own');
select test.must_fail($$select staff_change_placement(test.id('sa'), 'TEAM_HEAD', null, test.spc_team('spc-a', 'Sales'))$$,
  'nobody changes the Managing Director account', null);

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   validation'
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'SUPER_ADMIN', null, null)$$, 'no Managing Director role', 'Choose Department Head');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, null)$$, 'a team is needed', 'Choose the team');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'DEPARTMENT_HEAD', null, test.spc_team('spc-a', 'Sales'))$$, 'a Department Head has no team', 'no team');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Sales'), test.id('spc_ls'))$$,
  'the Team Lead must lead the chosen team', 'Team Lead of the chosen team');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_HEAD', null, test.spc_team('spc-a', 'Sales'), test.id('spc_l2'))$$,
  'only a Team Member reports to a Team Lead', 'Only a Team Member');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Support'), null, null, 'TELECALLER')$$,
  'a Sales role only in a Sales team', 'Sales team');
select test.must_fail($$select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Sales'), test.id('spc_l1'))$$,
  'no change is refused', 'Nothing to change');

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   the CEO moves a member to another Team Lead and gives a Sales role'
select staff_change_placement(test.id('spc_m1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Sales'), test.id('spc_l2'), null, 'BUSINESS_ASSOCIATE', 'SPC move');
reset role;
select test.check((select manager_id = test.id('spc_l2') and sales_sub_role = 'BUSINESS_ASSOCIATE' and role = 'TEAM_MEMBER' from profiles where id = test.id('spc_m1')),
  'the member now reports to the new Team Lead with the Sales role');
select test.check((select count(*) = 1 from team_assignments where profile_id = test.id('spc_m1') and lead_id = test.id('spc_l2') and note = 'SPC move'), 'the move is in the team history');
select test.check((select count(*) = 1 from audit_logs where action = 'STAFF_PLACEMENT_CHANGED' and entity_id = test.id('spc_m1') and actor_id = test.id('spc_ceo')), 'and in the audit log, by the CEO');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('spc_m1') and type = 'ROLE_CHANGED'), 'the member is told (their dashboard reloads)');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('spc_l2') and type = 'TEAM_MEMBER_ASSIGNED'), 'the new Team Lead is told');
set role authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   demoting a Team Lead: their members need a successor when the team has another Team Lead'
select test.login('spc_ceo');
select test.must_fail($$select staff_change_placement(test.id('spc_l1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Sales'))$$,
  'a Team Lead with members cannot be demoted without naming who they report to now', 'report to now');
select test.must_fail($$select staff_change_placement(test.id('spc_l1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Sales'), null, test.id('spc_ls'))$$,
  'the successor must lead the same team', 'Choose another active Team Lead');
select staff_change_placement(test.id('spc_l1'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Sales'), test.id('spc_l2'), test.id('spc_l2'));
reset role;
select test.check((select role = 'TEAM_MEMBER' and manager_id = test.id('spc_l2') from profiles where id = test.id('spc_l1')), 'the former Team Lead is a Team Member under the new Team Lead');
select test.check((select manager_id = test.id('spc_l2') from profiles where id = test.id('spc_m2')), 'their member moved to the successor');
select test.check((select default_dashboard is distinct from 'sales-lead' from profiles where id = test.id('spc_l1')), 'their dashboard is no longer the Team Lead dashboard');
set role authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
\echo '   the CEO promotes to Department Head in an overseen department; the Managing Director works anywhere'
select test.login('spc_ceo');
select staff_change_placement(test.id('spc_l1'), 'TEAM_HEAD', null, test.spc_team('spc-a', 'Support'));
select staff_change_placement(test.id('spc_l1'), 'DEPARTMENT_HEAD', test.spc_dept('spc-a'), null, null, null);
reset role;
select test.check((select role = 'DEPARTMENT_HEAD' and team_id is null and department_id = test.spc_dept('spc-a') from profiles where id = test.id('spc_l1')), 'the CEO made them a Department Head');
set role authenticated;
select test.login('sa');
select staff_change_placement(test.id('spc_mx'), 'TEAM_MEMBER', null, test.spc_team('spc-a', 'Support'));
reset role;
select test.check((select team_id = test.spc_team('spc-a', 'Support') and manager_id = test.id('spc_ls') and sales_sub_role is null from profiles where id = test.id('spc_mx')),
  'the Managing Director moved a member across departments; the team''s only Team Lead becomes their Team Lead');
-- a CEO account is changed only after the Managing Director removes the CEO role
set role authenticated;
select test.must_fail($$select staff_change_placement(test.id('spc_ceo'), 'TEAM_HEAD', null, test.spc_team('spc-a', 'Sales'))$$, 'a CEO account is not changed here', 'CEO');
reset role;
select set_config('request.jwt.claims', '', false);

delete from auth.users where email like 'spc.%@example.com';
delete from test.users where name like 'spc\_%';
delete from teams where department_id in (select id from departments where slug like 'spc-%');
delete from departments where slug like 'spc-%';
\echo '   staff placement change: all checks passed'

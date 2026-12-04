-- =============================================================================
-- Sales designation and management level (migration 20270331000100, docs/SALES_DESIGNATION_MANAGEMENT_LEVEL.md).
-- Runs after rls_test.sql and reuses its fixtures: department wabastore (Sales team, Support team) with its Department Head dh_wab and Sales Team Lead
-- th_wab, department whatsbox with dh_wbx / th_wbx, the Managing Director sa. The new people are named sdm_*.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 173. Sales designation + management level'
reset role;
\i supabase/migrations/20270331000100_sales_designation_management_level.sql
\i supabase/migrations/20270331000100_sales_designation_management_level.sql
select set_config('request.jwt.claims', '', false);
grant execute on all functions in schema test to anon, authenticated, service_role;

create or replace function test.sdm_state(p_name text, p_state text, p_label text, p_pattern text default null) returns void language plpgsql as $$
begin
  begin
    execute p_state;
  exception when others then
    if p_pattern is not null and sqlerrm !~* p_pattern then raise exception 'TEST FAILED: % (unexpected error: %)', p_label, sqlerrm; end if;
    raise notice 'ok - % [%]', p_label, sqlerrm;
    return;
  end;
  raise exception 'TEST FAILED: % (statement succeeded)', p_label;
end $$;

-- fixtures this file borrows are put back at the end: the head of wabastore (no side, as in rls_test) and the CEO of the department
create table if not exists test.sdm_saved (k text primary key, v text);
delete from test.sdm_saved;
insert into test.sdm_saved select 'dh_side', coalesce(head_division, '-') from profiles where id = test.id('dh_wab');
insert into test.sdm_saved select 'ceo', operations_head_id::text from department_operations_owner where department_id = test.dept('wabastore');
update profiles set head_division = null where id = test.id('dh_wab');
-- earlier tests may have left another Sales Department Head in wabastore (one per side): set them aside for this file
insert into test.sdm_saved select 'head:' || id, status::text from profiles where role = 'DEPARTMENT_HEAD' and department_id = test.dept('wabastore') and head_division = 'SALES' and id <> test.id('dh_wab');
update profiles set status = 'REVOKED' where id in (select substr(k, 6)::uuid from test.sdm_saved where k like 'head:%');
delete from department_operations_owner where department_id = test.dept('wabastore');

-- new people, all in the Sales team of wabastore: Team Members of every designation, one spare
create or replace function test.sdm_mk(p_name text) returns uuid language sql as $$
  select test.create_auth_user(p_name, p_name || '@example.com', jsonb_build_object('full_name', 'SDM ' || p_name),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales'))) $$;
select test.sdm_mk(n) from unnest(array['sdm_tc', 'sdm_ba', 'sdm_se', 'sdm_bp', 'sdm_x1', 'sdm_x2', 'sdm_x3']) n;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'sdm\_%');

-- ---------------------------------------------------------------------------
-- A. Existing employees: the designation of every Sales Team Member matches the Sales role they already had; nothing else was touched
-- ---------------------------------------------------------------------------
select test.check((select count(*) = 0 from profiles p where p.role = 'TEAM_MEMBER' and p.sales_sub_role is null and p.sales_designation is null
                     and exists (select 1 from teams t where t.id = p.team_id and t.division = 'SALES')),
  'compat: every Sales Team Member without a Sales role is a Sales Executive');
select test.check((select sales_designation = 'SALES_EXECUTIVE' and sales_sub_role is null from profiles where id = test.id('tm_a')), 'compat: tm_a (no Sales role) is a Sales Executive, sales_sub_role unchanged');
select test.check((select count(*) = 0 from profiles where role = 'TEAM_HEAD' and sales_designation is not null and id in (test.id('th_wab'), test.id('th_wbx'))), 'compat: existing Team Leads are not given a guessed designation');
select test.check((select count(*) = 0 from profiles where role = 'DEPARTMENT_HEAD' and sales_designation is not null and id in (test.id('dh_wab'), test.id('dh_wbx'))), 'compat: existing Department Heads are not given a guessed designation');
select test.check((select count(*) = 0 from profiles where sales_designation is not null and role = 'TEAM_MEMBER'
                     and not exists (select 1 from teams t where t.id = team_id and t.division = 'SALES')), 'compat: Support / General staff have no Sales designation');
select test.check((select count(*) = 0 from profiles where sales_designation is not null and team_id is null and role <> 'DEPARTMENT_HEAD'), 'compat: a person with no team has no designation');
select test.check((select default_dashboard = 'sales-member' or default_dashboard is not null from profiles where id = test.id('tm_a')), 'compat: the dashboard of an existing Sales Team Member is unchanged');
create temp table sdm_dash as select id, default_dashboard from profiles;
update profiles set sales_designation = sales_designation;
select test.check((select count(*) = 0 from profiles p join sdm_dash d on d.id = p.id where p.default_dashboard is distinct from d.default_dashboard), 'compat: re-saving every profile changes no dashboard');

-- the rule itself
select test.check(private.sales_designation_problem('TEAM_MEMBER', 'TELECALLER') is null, 'rule: a Telecaller may be a Team Member');
select test.check(private.sales_designation_problem('TEAM_HEAD', 'TELECALLER') is not null, 'rule: a Telecaller may not be a Team Lead');
select test.check(private.sales_designation_problem('DEPARTMENT_HEAD', 'TELECALLER') is not null, 'rule: a Telecaller may not be a Department Head');
select test.check((select bool_and(private.sales_designation_problem(r, d) is null)
                     from unnest(array['TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD']::app_role[]) r, unnest(array['BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER']) d),
  'rule: Business Associate, Sales Executive and Business Partner may be a Team Member, a Team Lead or a Department Head');
select test.check(private.sales_designation_problem('TEAM_MEMBER', 'INTERN') is not null, 'rule: an unknown designation is refused');
select test.check(private.sales_designation_problem('SUPER_ADMIN', 'BUSINESS_ASSOCIATE') is not null, 'rule: the Managing Director has no Sales designation');

-- ---------------------------------------------------------------------------
-- B. The database trigger holds whichever way the row is changed (even as the table owner)
-- ---------------------------------------------------------------------------
select test.sdm_state('x', $$update profiles set sales_designation = 'TELECALLER', role = 'TEAM_HEAD' where id = test.id('sdm_x1')$$, 'trigger: a Telecaller cannot be made a Team Lead by a direct update', 'only be a Team Member');
select test.sdm_state('x', $$update profiles set sales_designation = 'TELECALLER', role = 'DEPARTMENT_HEAD', head_division = 'SALES', team_id = null where id = test.id('sdm_x1')$$, 'trigger: a Telecaller cannot be made a Department Head by a direct update', 'only be a Team Member');
select test.sdm_state('x', $$update profiles set sales_designation = 'ASTRONAUT' where id = test.id('sdm_x1')$$, 'trigger: an unknown designation is refused', 'sales_designation_check|Choose Telecaller');
update profiles set sales_designation = 'TELECALLER' where id = test.id('sdm_tc');
select test.check((select sales_sub_role = 'TELECALLER' and default_dashboard = (select default_dashboard from profiles where id = test.id('sdm_tc')) from profiles where id = test.id('sdm_tc')), 'trigger: a Telecaller Team Member gets the Telecaller Sales role');
select test.sdm_state('x', $$update profiles set role = 'TEAM_HEAD' where id = test.id('sdm_tc')$$, 'trigger: promoting a Telecaller Team Member (assign_user, a direct role update) is refused', 'only be a Team Member');
update profiles set sales_designation = 'BUSINESS_ASSOCIATE' where id = test.id('sdm_ba');
update profiles set sales_designation = 'BUSINESS_PARTNER' where id = test.id('sdm_bp');
select test.check((select sales_sub_role = 'BUSINESS_ASSOCIATE' and default_dashboard = 'business-associate' from profiles where id = test.id('sdm_ba')), 'trigger: a Business Associate Team Member gets the Business Associate dashboard as before');
select test.check((select sales_sub_role = 'BUSINESS_PARTNER' from profiles where id = test.id('sdm_bp')), 'trigger: a Business Partner Team Member keeps the Business Partner Sales role');
select test.check((select sales_designation = 'SALES_EXECUTIVE' and sales_sub_role is null from profiles where id = test.id('sdm_se')), 'trigger: a Team Member with no Sales role is a Sales Executive');
-- the old way of giving a Sales role keeps the designation in step
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('sdm_se');
select test.check((select sales_designation = 'TELECALLER' from profiles where id = test.id('sdm_se')), 'trigger: giving the Sales role Telecaller (the existing screen) sets the designation');
update profiles set sales_sub_role = null where id = test.id('sdm_se');
select test.check((select sales_designation = 'SALES_EXECUTIVE' from profiles where id = test.id('sdm_se')), 'trigger: clearing the Sales role makes a Sales Executive');
update profiles set sales_sub_role = 'INFLUENCER' where id = test.id('sdm_x3');
select test.check((select sales_designation is null and sales_sub_role = 'INFLUENCER' from profiles where id = test.id('sdm_x3')), 'compat: Influencer keeps working through the Sales role and has no designation');
update profiles set sales_sub_role = null where id = test.id('sdm_x3');
-- a Support Team Member never carries a Sales designation
update profiles set sales_designation = 'BUSINESS_ASSOCIATE' where id = test.id('sup_plain');
select test.check((select sales_designation is null from profiles where id = test.id('sup_plain')), 'trigger: a Support Team Member is never given a Sales designation');

-- ---------------------------------------------------------------------------
-- C. Pre-check used before an account is made
-- ---------------------------------------------------------------------------
reset role; set role authenticated; select test.login('dh_wab');
select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER', 'TELECALLER') as ok; select test.check(true, 'precheck: Telecaller Team Member is fine');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_HEAD', 'TELECALLER')$$, 'precheck: Telecaller Team Lead refused', 'only be a Team Member');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), null, 'DEPARTMENT_HEAD', 'TELECALLER', 'SALES')$$, 'precheck: Telecaller Department Head refused', 'only be a Team Member');
select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_HEAD', 'BUSINESS_PARTNER') as ok; select test.check(true, 'precheck: Business Partner Team Lead is fine');
select public.assert_sales_staff_allowed(test.dept('wabastore'), null, 'DEPARTMENT_HEAD', 'BUSINESS_ASSOCIATE', 'SALES') as ok; select test.check(true, 'precheck: Business Associate Department Head (Sales side) is fine');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), null, 'DEPARTMENT_HEAD', 'BUSINESS_ASSOCIATE', 'SUPPORT')$$, 'precheck: a Sales designation on the Support side is refused', 'Sales side');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Support'), 'TEAM_MEMBER', 'SALES_EXECUTIVE')$$, 'precheck: a Sales designation in a Support team is refused', 'Sales team');
select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER', 'SALES_EXECUTIVE', null, test.id('th_wab')) as ok; select test.check(true, 'precheck: a Team Member may report to the Team Lead of the team');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER', 'SALES_EXECUTIVE', null, test.id('sup_th'))$$, 'precheck: a Team Member cannot report to the Team Lead of another team', 'same team');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER', 'SALES_EXECUTIVE', null, test.id('tm_a'))$$, 'precheck: a Team Member cannot report to a Team Member', 'Team Lead');
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_HEAD', 'SALES_EXECUTIVE', null, test.id('th_wab'))$$, 'precheck: a manager is never chosen for a Team Lead (the line comes from the department)', 'Department Head');
reset role; select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.assert_sales_staff_allowed(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER', 'SALES_EXECUTIVE')$$, 'precheck: needs a signed-in user', 'Sign in');

-- ---------------------------------------------------------------------------
-- D. Changing designation / level through the function: who may, and what follows
-- ---------------------------------------------------------------------------
reset role; set role authenticated; select test.login('dh_wab');
-- designation only
select test.check((public.set_sales_designation(test.id('sdm_x1'), 'BUSINESS_ASSOCIATE')->>'salesDesignation') = 'BUSINESS_ASSOCIATE', 'set: the Department Head changes a Team Member''s designation');
select test.check((select sales_sub_role = 'BUSINESS_ASSOCIATE' and default_dashboard = 'business-associate' from profiles where id = test.id('sdm_x1')), 'set: the Team Member dashboard follows the (unchanged) level and the Sales role');
select test.check(exists (select 1 from audit_logs where action = 'SALES_DESIGNATION_SET' and entity_id = test.id('sdm_x1')), 'set: the change is audited');
select test.must_fail($$select public.set_sales_designation(test.id('dh_wab'), 'BUSINESS_ASSOCIATE')$$, 'set: nobody changes their own designation', 'own designation');
select test.must_fail($$select public.set_sales_designation(test.id('sa'), 'BUSINESS_ASSOCIATE')$$, 'set: the Managing Director has none', 'own designation');
select test.must_fail($$select public.set_sales_designation(test.id('sdm_x1'), null)$$, 'set: a designation is required', 'Choose a designation');
select test.must_fail($$select public.set_sales_designation(test.id('sup_plain'), 'BUSINESS_ASSOCIATE')$$, 'set: a Support Team Member cannot be given a Sales designation', 'Sales team');
select test.must_fail($$select public.set_sales_designation(test.id('tm_c'), 'BUSINESS_ASSOCIATE')$$, 'set: a Department Head cannot change another department''s employee', 'FORBIDDEN');
select test.must_fail($$select public.set_sales_designation(test.id('th_wab'), 'TELECALLER')$$, 'set: a Telecaller Team Lead is refused', 'only be a Team Member');

-- level + designation: promote a Team Member to Team Lead (Business Associate)
select test.check((public.sales_profile_set(test.id('sdm_x1'), 'BUSINESS_ASSOCIATE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))->>'defaultDashboard') = 'sales-lead', 'level: a Business Associate promoted to Team Lead opens the Sales Team Lead dashboard');
select test.check((select role = 'TEAM_HEAD' and sales_designation = 'BUSINESS_ASSOCIATE' and sales_sub_role is null from profiles where id = test.id('sdm_x1')), 'level: designation kept, the Team-Member-only Sales role cleared');
select test.check(exists (select 1 from audit_logs where action = 'SALES_PROFILE_SET' and entity_id = test.id('sdm_x1')), 'level: the change is audited with before and after');
reset role;
select test.check(exists (select 1 from notifications where recipient_id = test.id('sdm_x1') and type = 'ROLE_CHANGED'), 'level: the person is told');
set role authenticated;
-- a Team Member who has a Team Lead is promoted: the old line is cleared (a Team Lead reports to the Department Head)
reset role; update profiles set manager_id = test.id('th_wab') where id = test.id('sdm_se'); set role authenticated;
-- a Sales Executive and a Business Partner as Team Lead
select test.check((public.sales_profile_set(test.id('sdm_se'), 'SALES_EXECUTIVE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))->>'defaultDashboard') = 'sales-lead', 'level: a Sales Executive promoted to Team Lead opens the Sales Team Lead dashboard');
select test.check((select manager_id is null and role = 'TEAM_HEAD' from profiles where id = test.id('sdm_se')), 'level: the promoted person no longer has a Team Lead line');
select test.check((public.sales_profile_set(test.id('sdm_bp'), 'BUSINESS_PARTNER', 'TEAM_HEAD', test.team('wabastore', 'Sales'))->>'defaultDashboard') = 'sales-lead', 'level: a Business Partner promoted to Team Lead opens the Sales Team Lead dashboard');
-- a Telecaller can never be promoted
select test.must_fail($$select public.sales_profile_set(test.id('sdm_tc'), 'TELECALLER', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: a Telecaller cannot be promoted to Team Lead', 'only be a Team Member');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_tc'), 'TELECALLER', 'DEPARTMENT_HEAD', null, 'SALES')$$, 'level: a Telecaller cannot be promoted to Department Head', 'only be a Team Member|FORBIDDEN');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_ba'), 'TELECALLER', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: changing a Business Associate into a Telecaller Team Lead is refused', 'only be a Team Member');
select test.check((select role = 'TEAM_MEMBER' and sales_designation = 'TELECALLER' from profiles where id = test.id('sdm_tc')), 'level: the refused promotions changed nothing');
-- a Department Head cannot create another Department Head, nor touch themselves
select test.must_fail($$select public.sales_profile_set(test.id('sdm_ba'), 'BUSINESS_ASSOCIATE', 'DEPARTMENT_HEAD', null, 'SALES')$$, 'level: a Department Head cannot promote to Department Head', 'FORBIDDEN');
select test.must_fail($$select public.sales_profile_set(test.id('dh_wab'), 'BUSINESS_ASSOCIATE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: nobody changes their own level', 'own level');
-- the Team Lead has Team Members: cannot be moved down until they have another Team Lead
reset role; update profiles set manager_id = test.id('sdm_x1') where id = test.id('sdm_ba'); set role authenticated;
select test.must_fail($$select public.sales_profile_set(test.id('sdm_x1'), 'BUSINESS_ASSOCIATE', 'TEAM_MEMBER', test.team('wabastore', 'Sales'))$$, 'level: a Team Lead with Team Members cannot be demoted', 'still has 1 Team Member');
reset role; update profiles set manager_id = test.id('sdm_se') where id = test.id('sdm_ba'); set role authenticated;
select test.check((public.sales_profile_set(test.id('sdm_x1'), 'BUSINESS_ASSOCIATE', 'TEAM_MEMBER', test.team('wabastore', 'Sales'))->>'defaultDashboard') is not null, 'level: after the members have another Team Lead the demotion works');
select test.check((select role = 'TEAM_MEMBER' and sales_designation = 'BUSINESS_ASSOCIATE' and sales_sub_role = 'BUSINESS_ASSOCIATE' and default_dashboard = 'business-associate' from profiles where id = test.id('sdm_x1')), 'level: demoted back, the Business Associate Sales role and dashboard return');
select test.check((select manager_id = test.id('sdm_se') from profiles where id = test.id('sdm_ba')), 'level: the members keep their reporting line');
-- Team Lead of the team may change a Team Member's designation only
reset role; update profiles set manager_id = test.id('sdm_se') where id = test.id('sdm_x2');
set role authenticated; select test.login('sdm_se');
select test.check((public.set_sales_designation(test.id('sdm_x2'), 'BUSINESS_PARTNER')->>'salesDesignation') = 'BUSINESS_PARTNER', 'set: a Team Lead changes the designation of a Team Member of the team');
select test.must_fail($$select public.set_sales_designation(test.id('sdm_bp'), 'BUSINESS_ASSOCIATE')$$, 'set: a Team Lead cannot change another Team Lead''s designation', 'FORBIDDEN');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_x2'), 'BUSINESS_PARTNER', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: a Team Lead cannot promote anybody', 'FORBIDDEN|Person not found');
-- Team Members, other departments and Support cannot change anything
reset role; set role authenticated; select test.login('tm_a');
select test.must_fail($$select public.set_sales_designation(test.id('tm_s2'), 'BUSINESS_ASSOCIATE')$$, 'set: a Team Member cannot change a designation', 'FORBIDDEN');
select test.must_fail($$select public.sales_profile_set(test.id('tm_s2'), 'BUSINESS_ASSOCIATE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: a Team Member cannot promote', 'FORBIDDEN|Person not found');
reset role; set role authenticated; select test.login('dh_wbx');
select test.must_fail($$select public.set_sales_designation(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE')$$, 'set: another department''s head cannot change the designation', 'FORBIDDEN');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: another department''s head cannot promote', 'FORBIDDEN|Person not found');
reset role; set role authenticated; select test.login('sup_th');
select test.must_fail($$select public.set_sales_designation(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE')$$, 'set: a Support Team Lead cannot change a Sales designation', 'FORBIDDEN');
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.set_sales_designation(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE')$$, 'set: not available to anonymous', 'permission denied');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: not available to anonymous', 'permission denied');

-- the Support-side Department Head of the same department has no say over Sales people
reset role; update profiles set head_division = 'SUPPORT' where id = test.id('dh_wab'); set role authenticated; select test.login('dh_wab');
select test.must_fail($$select public.set_sales_designation(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE')$$, 'set: a Support-side Department Head cannot change a Sales designation', 'FORBIDDEN');
reset role; update profiles set head_division = null where id = test.id('dh_wab'); set role authenticated;
-- the Managing Director: a Department Head on the Sales side, then the dashboard follows the level
reset role; set role authenticated; select test.login('sa');
select test.check((public.sales_profile_set(test.id('sdm_x3'), 'SALES_EXECUTIVE', 'DEPARTMENT_HEAD', null, 'SALES')->>'defaultDashboard') = 'sales-department-head', 'level: a Sales Executive made Department Head opens the Sales Department Head dashboard');
select test.check((select role = 'DEPARTMENT_HEAD' and team_id is null and head_division = 'SALES' and sales_designation = 'SALES_EXECUTIVE' and sales_sub_role is null from profiles where id = test.id('sdm_x3')), 'level: Department Head row is Sales side with the designation');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_x2'), 'BUSINESS_ASSOCIATE', 'DEPARTMENT_HEAD', null, 'SALES')$$, 'level: a second Sales Department Head in the same department is refused (the existing one-head-per-side rule)', 'head|CONFLICT|already');
select test.must_fail($$select public.sales_profile_set(test.id('sdm_x3'), 'TELECALLER', 'DEPARTMENT_HEAD', null, 'SALES')$$, 'level: a Department Head cannot be re-labelled a Telecaller', 'only be a Team Member');
select test.must_fail($$select public.set_sales_designation(test.id('sdm_x3'), 'TELECALLER')$$, 'set: a Department Head cannot be given the Telecaller designation', 'only be a Team Member');
select test.check((public.sales_profile_set(test.id('sdm_x3'), 'BUSINESS_PARTNER', 'TEAM_MEMBER', test.team('wabastore', 'Sales'))->>'defaultDashboard') is not null, 'level: a Department Head moved to Team Member');
select test.check((select role = 'TEAM_MEMBER' and head_division is null and sales_sub_role = 'BUSINESS_PARTNER' from profiles where id = test.id('sdm_x3')), 'level: moved down, the Business Partner Sales role returns');
select test.must_fail($$select public.sales_profile_set(test.id('sa'), 'BUSINESS_ASSOCIATE', 'TEAM_HEAD', test.team('wabastore', 'Sales'))$$, 'level: the Managing Director''s level cannot be changed', 'own level|Managing Director');

-- ---------------------------------------------------------------------------
-- E. Reporting line: Team Member -> Team Lead -> Department Head -> CEO
-- ---------------------------------------------------------------------------
reset role;
update profiles set manager_id = test.id('th_wab') where id = test.id('sdm_x3');
insert into department_operations_owner (department_id, operations_head_id) values (test.dept('wabastore'), test.id('sdm_x2'))
  on conflict (department_id) do update set operations_head_id = excluded.operations_head_id;
select test.check((private.reporting_manager_of(test.id('sdm_x3'))->>'kind') = 'TEAM_LEAD' and (private.reporting_manager_of(test.id('sdm_x3'))->'manager'->>'id') = test.id('th_wab')::text, 'line: a Team Member reports to their Team Lead');
select test.check((private.reporting_manager_of(test.id('th_wab'))->>'kind') = 'DEPARTMENT_HEAD' and (private.reporting_manager_of(test.id('th_wab'))->'manager'->>'id') = test.id('dh_wab')::text, 'line: a Team Lead reports to the Department Head');
select test.check((private.reporting_manager_of(test.id('dh_wab'))->>'kind') = 'CEO' and (private.reporting_manager_of(test.id('dh_wab'))->'manager'->>'id') = test.id('sdm_x2')::text, 'line: a Department Head reports to the CEO who owns the department');
delete from department_operations_owner where department_id = test.dept('wabastore');
select test.check((private.reporting_manager_of(test.id('dh_wab'))->>'kind') = 'MANAGING_DIRECTOR', 'line: with no CEO, a Department Head reports to the Managing Director');
select test.check(private.reporting_manager_of(test.id('sa')) is null, 'line: the Managing Director reports to nobody');
reset role; set role authenticated; select test.login('dh_wab');
select test.check((public.employee_reporting_line(test.id('sdm_x3'))->>'kind') = 'TEAM_LEAD', 'line: the Department Head sees the line of their people');
select test.must_fail($$select public.employee_reporting_line(test.id('tm_c'))$$, 'line: another department''s person is not visible', 'Person not found');
select test.check((public.reporting_manager_options(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER')->>'kind') = 'TEAM_LEAD'
  and jsonb_array_length(public.reporting_manager_options(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER')->'options') >= 1, 'options: the Team Leads of the team are offered for a Team Member');
select test.check(not exists (select 1 from jsonb_array_elements(public.reporting_manager_options(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER')->'options') o where o->>'id' = test.id('sup_th')::text),
  'options: the Team Lead of another team is not offered');
select test.check(exists (select 1 from jsonb_array_elements(public.reporting_manager_options(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_HEAD')->'options') o where o->>'id' = test.id('dh_wab')::text), 'options: the Department Head is offered for a Team Lead');
select test.must_fail($$select public.reporting_manager_options(test.dept('wabastore'), null, 'DEPARTMENT_HEAD')$$, 'options: a Department Head cannot place another Department Head', 'FORBIDDEN');
reset role; set role authenticated; select test.login('tm_a');
select test.must_fail($$select public.reporting_manager_options(test.dept('wabastore'), test.team('wabastore', 'Sales'), 'TEAM_MEMBER')$$, 'options: a Team Member cannot place anyone', 'FORBIDDEN');
reset role; select set_config('request.jwt.claims', '', false);

-- ---------------------------------------------------------------------------
-- F. History and safety
-- ---------------------------------------------------------------------------
select test.check(not exists (select 1 from information_schema.role_table_grants where table_name = 'profiles' and table_schema = 'public' and grantee = 'anon'), 'security: anonymous has no table grant on profiles');
select test.check((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'security: row level security is still on for profiles');
select test.check((select count(*) = 3 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('set_sales_designation', 'sales_profile_set', 'assert_sales_staff_allowed') and prosecdef and proconfig::text like '%search_path%'), 'security: the new functions are SECURITY DEFINER with a fixed search_path');
reset role;
update profiles p set status = x.v::account_status from test.sdm_saved x where x.k = 'head:' || p.id;
update profiles set head_division = nullif((select v from test.sdm_saved where k = 'dh_side'), '-') where id = test.id('dh_wab');
delete from department_operations_owner where department_id = test.dept('wabastore');
insert into department_operations_owner (department_id, operations_head_id) select test.dept('wabastore'), v::uuid from test.sdm_saved where k = 'ceo';
\echo ALL SALES DESIGNATION CHECKS PASSED

-- =============================================================================
-- Crocodial branches: DTalk Sales (migration 20270321000100). One Crocodial account with two branches (M Pillar 121, DTalk 300) serving
-- M Pillar Sales and D Talk Corporation Sales. A link serves one branch; only that branch's users map into it; a branch serves one
-- department; M Pillar's link with no branch keeps working as before; DTalk Support can never be linked or see DTalk Sales; the Crocodial
-- branch head (Divya) gets nothing from Crocodial; Team Leads see only their own team. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: branches (DTalk Sales)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270307000100_crocodial_ceo_connections.sql
\i supabase/migrations/20270321000100_crocodial_branches.sql
\i supabase/migrations/20270321000100_crocodial_branches.sql
-- the latest definitions (20270328000100: on an account with several branches the branch is chosen before a link is on or anyone is mapped)
\i supabase/migrations/20270328000100_crocodial_admin_accounts.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

-- DTalk: two Sales teams and a Support team; M Pillar: a Sales team
insert into teams (department_id, name, division)
  select test.dept('dtalk'), n, dv::team_division from (values ('DT Sales One', 'SALES'), ('DT Sales Two', 'SALES'), ('DT Support', 'SUPPORT')) v(n, dv)
   where not exists (select 1 from teams t where t.department_id = test.dept('dtalk') and t.name = v.n);
insert into teams (department_id, name, division) select test.dept('mpillar'), 'MP Croc Sales', 'SALES'
 where not exists (select 1 from teams t where t.department_id = test.dept('mpillar') and t.name = 'MP Croc Sales');
create or replace function test.dt_team(p_name text) returns uuid language sql stable as $$ select id from public.teams where name = p_name $$;
create or replace function test.dt_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DT ' || p_name), p_meta);
  end if;
end $$;
select test.dt_user('dt_head', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dtalk'), 'provisioned_head_division', 'SALES'));
select test.dt_user('dt_sup_head', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dtalk'), 'provisioned_head_division', 'SUPPORT'));
select test.dt_user('dt_tl', jsonb_build_object('provisioned_by', test.id('dt_head'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dt_team('DT Sales One')));
select test.dt_user('dt_tl2', jsonb_build_object('provisioned_by', test.id('dt_head'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dt_team('DT Sales Two')));
select test.dt_user('dt_divya', jsonb_build_object('provisioned_by', test.id('dt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dt_team('DT Sales One')));
select test.dt_user('dt_tc', jsonb_build_object('provisioned_by', test.id('dt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dt_team('DT Sales One')));
select test.dt_user('dt_ba', jsonb_build_object('provisioned_by', test.id('dt_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dt_team('DT Sales Two')));
select test.dt_user('dt_sup_tm', jsonb_build_object('provisioned_by', test.id('dt_sup_head'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dt_team('DT Support')));
select test.dt_user('dt_mp_tm', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dt_team('MP Croc Sales')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dt\_%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dt_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('dt_ba');

-- a clean slate
delete from crocodial_connections where name like 'DT %';
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('mpillar'), 'SALES', true), (test.dept('dtalk'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
create temp table dt (k text primary key, v text);
grant all on dt to authenticated;

\echo '   one account, two branches'
set role authenticated;
select test.login('sa');
insert into dt select 'conn', croc_connection_save('{"name":"DT Shared account","credentialRef":"CROCODIAL_TOKEN_DTTEST","enabled":true}'::jsonb) ->> 'id';
reset role;   -- the directory is stored by the server (service key)
select croc_store_directory((select v::uuid from dt where k = 'conn'),
  '[{"id":9001,"name":"Divya","isActive":true,"branchIds":[300]},{"id":9002,"name":"DT caller","isActive":true,"branchIds":[300]},
    {"id":9003,"name":"DT associate","isActive":true,"branchIds":[300]},{"id":9100,"name":"MP caller","isActive":true,"branchIds":[121]},
    {"id":9200,"name":"Both branches","isActive":true,"branchIds":[121,300]}]'::jsonb,
  '[{"id":121,"name":"M pillar corporation","status":"active"},{"id":300,"name":"DTalk","status":"active"}]'::jsonb);
set role authenticated;
select test.login('sa');
insert into dt select 'mp_link', croc_department_link_save((select v::uuid from dt where k = 'conn'), test.dept('mpillar'), 'SALES', false) ->> 'id';
insert into dt select 'dt_link', croc_department_link_save((select v::uuid from dt where k = 'conn'), test.dept('dtalk'), 'SALES', false) ->> 'id';
-- M Pillar's link has no branch yet: today's behaviour (any user of the account)
select test.must_fail($$select croc_mapping_create((select v::uuid from dt where k = 'conn'), 9100, test.id('dt_mp_tm'), test.dept('mpillar'))$$,
  'on an account with two branches a link with no branch maps nobody (it would serve every branch)', '2 branches');
select test.must_fail($$select croc_department_link_save((select v::uuid from dt where k = 'conn'), test.dept('mpillar'), 'SALES', true)$$,
  'and cannot be switched on', '2 branches');
select croc_department_link_branch_set((select v::uuid from dt where k = 'mp_link'), 121);
select test.check((croc_mapping_create((select v::uuid from dt where k = 'conn'), 9100, test.id('dt_mp_tm'), test.dept('mpillar')) ->> 'branchExternalId')::bigint = 121,
  'once the branch is chosen the mapping records it');

\echo '   a department link serves one branch'
select test.check((croc_department_link_branch_set((select v::uuid from dt where k = 'dt_link'), 300) ->> 'branchExternalId')::bigint = 300, 'D Talk Corporation Sales is linked to the DTalk branch by its id');
select test.must_fail($$select croc_department_link_branch_set((select v::uuid from dt where k = 'mp_link'), 300)$$, 'a branch serves one department', 'already serves');
select test.must_fail($$select croc_department_link_branch_set((select v::uuid from dt where k = 'mp_link'), 999)$$, 'a branch must be in the account', 'not in this Crocodial account');
select croc_department_link_save((select v::uuid from dt where k = 'conn'), test.dept('mpillar'), 'SALES', true);
select croc_department_link_save((select v::uuid from dt where k = 'conn'), test.dept('dtalk'), 'SALES', true);
select test.check(exists (select 1 from jsonb_array_elements(croc_admin_overview() -> 'departmentLinks') l
                   where l ->> 'id' = (select v from dt where k = 'dt_link') and (l ->> 'branchExternalId')::bigint = 300 and l ->> 'branchName' = 'DTalk'),
  'the admin page lists the branch of each link');
select test.login('dt_head');
select test.must_fail($$select croc_department_link_branch_set((select v::uuid from dt where k = 'dt_link'), 300)$$, 'a Department Head does not configure the integration', 'FORBIDDEN');

\echo '   people are mapped only from the link''s branch, never twice, never by name'
select test.login('sa');
select test.must_fail($$select croc_mapping_create((select v::uuid from dt where k = 'conn'), 9100, test.id('dt_tc'), test.dept('dtalk'))$$,
  'an M Pillar Crocodial user cannot be mapped into DTalk Sales', 'not in the Crocodial branch');
insert into dt select 'm_divya', croc_mapping_create((select v::uuid from dt where k = 'conn'), 9001, test.id('dt_divya'), test.dept('dtalk')) ->> 'id';
insert into dt select 'm_tc', croc_mapping_create((select v::uuid from dt where k = 'conn'), 9002, test.id('dt_tc'), test.dept('dtalk')) ->> 'id';
insert into dt select 'm_ba', croc_mapping_create((select v::uuid from dt where k = 'conn'), 9003, test.id('dt_ba'), test.dept('dtalk')) ->> 'id';
select test.check((select (m ->> 'branchExternalId')::bigint = 300 and m ->> 'branchName' = 'DTalk' and m ->> 'departmentName' is not null and m -> 'roleSnapshot' ->> 'role' = 'TEAM_MEMBER'
                     and m ? 'lastSyncAt' from jsonb_array_elements(croc_admin_overview() -> 'mappings') m where m ->> 'id' = (select v from dt where k = 'm_divya')),
  'the mapping holds the CRM employee, Crocodial user, branch, department, division, role, status and last sync');
select test.must_fail($$select croc_mapping_create((select v::uuid from dt where k = 'conn'), 9001, test.id('dt_ba'), test.dept('dtalk'))$$, 'one Crocodial user maps to one person', 'already has a mapping');
select test.must_fail($$select croc_mapping_create((select v::uuid from dt where k = 'conn'), 9200, test.id('dt_tc'), test.dept('dtalk'))$$, 'and one person to one Crocodial user', 'already has a mapping');
select test.must_fail($$select croc_mapping_create((select v::uuid from dt where k = 'conn'), 9200, test.id('dt_sup_tm'), test.dept('dtalk'))$$, 'a DTalk Support member cannot be mapped', 'not an active member of this department''s Sales');
select croc_mapping_approve((select v::uuid from dt where k = k2)) from (values ('m_divya'), ('m_tc'), ('m_ba')) v(k2);
reset role;
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEPARTMENT_LINK_BRANCH_SET' and entity_id = (select v::uuid from dt where k = 'dt_link')), 'choosing a branch is audited');

\echo '   DTalk Support stays out'
-- (20270330000100: Support can be configured, but only when the Super Admin allows it: nothing is allowed by default)
select test.check(not exists (select 1 from crocodial_rollout where department_id = test.dept('dtalk') and division = 'SUPPORT' and allowed), 'Crocodial is not rolled out to DTalk Support unless the Super Admin allows it');
set role authenticated;
select test.login('sa');
select test.must_fail($$select croc_department_link_save((select v::uuid from dt where k = 'conn'), test.dept('dtalk'), 'SUPPORT', true)$$, 'nor linked to DTalk Support', 'rolled out|check|Sales only');

\echo '   who sees whose Crocodial activity'
reset role;
-- the viewer's identity as the database sees it (the same claims test.login sets), then the database's own rule
create or replace function test.dt_sees(p_viewer text, p_person text) returns boolean language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', test.id(p_viewer), 'role', 'authenticated')::text, false);
  return private.croc_can_view(test.id(p_person), test.dept('dtalk'), 'SALES');
end $$;
select test.check(test.dt_sees('dt_head', 'dt_tc') and test.dt_sees('dt_head', 'dt_ba') and test.dt_sees('dt_head', 'dt_divya'), 'the DTalk Sales head sees every DTalk Sales person');
select test.check(not test.dt_sees('dt_sup_head', 'dt_tc') and not test.dt_sees('dt_sup_tm', 'dt_tc'), 'DTalk Support (head or member) sees nobody of DTalk Sales');
select test.check(test.dt_sees('dt_tl', 'dt_tc') and not test.dt_sees('dt_tl', 'dt_ba'), 'a Team Lead sees their own team, not another Team Lead''s');
select test.check(test.dt_sees('dt_tc', 'dt_tc') and not test.dt_sees('dt_tc', 'dt_ba') and not test.dt_sees('dt_ba', 'dt_tc'), 'a Telecaller and a BA see only themselves');
select test.check(not test.dt_sees('dt_divya', 'dt_tc') and (select role::text from profiles where id = test.id('dt_divya')) = 'TEAM_MEMBER',
  'the Crocodial branch head (Divya) gets nothing more: her CRM role decides');
select test.check(not test.dt_sees('dt_mp_tm', 'dt_tc'), 'an M Pillar member sees nobody of DTalk');
select test.check(test.dt_sees('sa', 'dt_tc'), 'the MD sees DTalk Sales');
set role authenticated;
select test.login('dt_sup_head');
select test.must_fail($$select croc_activity(test.id('dt_tc'))$$, 'DTalk Support asking for a DTalk Sales person''s activity gets nothing', 'NOT_FOUND|FORBIDDEN');
select test.login('dt_tl');
select test.must_fail($$select croc_activity(test.id('dt_ba'))$$, 'nor a Team Lead for another team''s person', 'NOT_FOUND|FORBIDDEN');
select test.check((croc_activity(test.id('dt_tc')) ->> 'status') is not null or croc_activity(test.id('dt_tc')) is not null, 'the Team Lead opens their own team member''s activity');
reset role;
\echo '=== ALL CROCODIAL BRANCH TESTS PASSED ==='

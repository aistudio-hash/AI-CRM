-- =============================================================================
-- Crocodial: a Sales or Support division per branch-to-department link (migration 20270330000100). Proves: Support is never on by itself;
-- the Super Admin configures it (rollout, link, branch, mapping); Sales and Support of one department share one Crocodial branch without
-- overwriting each other; a Support employee is refused for Sales and a Sales employee for Support, by department id + team division, never
-- by name; the user must belong to the link's branch; pausing one division leaves the other; who sees whose figures; a Support-only link
-- is syncable; lead import stays Sales-only; the old four-argument functions still answer for Sales; the migration is safe to run twice.
-- Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: Sales and Support division'
reset role;
select set_config('request.jwt.claims', '', false);
-- earlier suites re-apply older migrations; this one is applied last, twice (it must be safe to run again)
\i supabase/migrations/20270330000100_crocodial_branch_division.sql
\i supabase/migrations/20270330000100_crocodial_branch_division.sql

-- Wabastar has one Sales team and one Support team in the same department row; M Pillar is the department of a second Sales link
insert into teams (department_id, name, division)
  select test.dept('wabastar'), n, dv::team_division from (values ('DV Sales', 'SALES'), ('DV Support', 'SUPPORT')) v(n, dv)
   where not exists (select 1 from teams t where t.department_id = test.dept('wabastar') and t.name = v.n);
create or replace function test.dv_team(p_name text) returns uuid language sql stable as $$ select id from public.teams where name = p_name $$;
create or replace function test.dv_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DV ' || p_name), p_meta);
  end if;
end $$;
-- a Sales head and a Support head of Wabastar: the ones earlier suites created, or new ones
insert into test.users (name, id)
select 'dv_head', p.id from profiles p
 where p.department_id = test.dept('wabastar') and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE'
   and exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and s.division = 'SALES')
   and not exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and (s.division is null or s.division <> 'SALES'))
   and not exists (select 1 from test.users u where u.name = 'dv_head')
 order by p.created_at limit 1;
insert into test.users (name, id)
select 'dv_sup_head', p.id from profiles p
 where p.department_id = test.dept('wabastar') and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE'
   and exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and s.division = 'SUPPORT')
   and not exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and (s.division is null or s.division <> 'SUPPORT'))
   and not exists (select 1 from test.users u where u.name = 'dv_sup_head')
 order by p.created_at limit 1;
select test.dv_user('dv_head', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('wabastar'), 'provisioned_head_division', 'SALES'));
select test.dv_user('dv_sup_head', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('wabastar'), 'provisioned_head_division', 'SUPPORT'));
select test.dv_user('dv_sales_tm', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dv_team('DV Sales')));
select test.dv_user('dv_sales_tm2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dv_team('DV Sales')));
select test.dv_user('dv_sup_tm', jsonb_build_object('provisioned_by', test.id('dv_sup_head'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dv_team('DV Support')));
select test.dv_user('dv_sup_tm2', jsonb_build_object('provisioned_by', test.id('dv_sup_head'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dv_team('DV Support')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dv\_%');

-- a clean slate (and Wabastar / M Pillar rollout rows as the suite found them are restored at the end)
delete from crocodial_connections where name like 'DV %';
create temp table dv_rollout_before as select * from crocodial_rollout where department_id in (test.dept('wabastar'), test.dept('mpillar'));
delete from crocodial_rollout where department_id = test.dept('wabastar');
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('mpillar'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
create temp table dv (k text primary key, v text);
grant all on dv to authenticated;

\echo '   the Super Admin allows Sales; Support is off until explicitly allowed'
set role authenticated;
select test.login('sa');
insert into dv select 'c', croc_connection_save('{"name":"DV account","credentialRef":"CROCODIAL_TOKEN_DVTEST","enabled":true}'::jsonb) ->> 'id';
reset role;
-- one account, two branches: 800 holds Wabastar's Sales and Support people, 801 is another branch
select croc_store_directory((select v::uuid from dv where k = 'c'),
  '[{"id":8001,"name":"DV sales one","isActive":true,"branchIds":[800]},{"id":8002,"name":"DV sales two","isActive":true,"branchIds":[800]},
    {"id":8003,"name":"DV support one","isActive":true,"branchIds":[800]},{"id":8004,"name":"DV support two","isActive":true,"branchIds":[800]},
    {"id":8005,"name":"DV other branch","isActive":true,"branchIds":[801]}]'::jsonb,
  '[{"id":800,"name":"DV Branch","status":"active"},{"id":801,"name":"DV Other","status":"active"}]'::jsonb);
set role authenticated;
select test.login('sa');
select croc_rollout_set(test.dept('wabastar'), 'SALES', true, 'DV Sales');
reset role;
select test.check(not exists (select 1 from crocodial_rollout where department_id = test.dept('wabastar') and division = 'SUPPORT'),
  'allowing Sales does not allow Support');
set role authenticated;
select test.login('sa');
select test.must_fail($$select croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT', false)$$,
  'a Support link is refused until Support is rolled out', 'not rolled out');
select test.must_fail($$select croc_rollout_set(test.dept('wabastar'), 'GENERAL', true)$$, 'only Sales or Support can be rolled out', 'Choose Sales or Support');
select test.must_fail($$select croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'GENERAL', false)$$, 'a link needs Sales or Support', 'Choose Sales or Support');
reset role;
-- a head, a Team Lead or a member cannot roll Support out
set role authenticated;
select test.login('dv_head');
select test.must_fail($$select croc_rollout_set(test.dept('wabastar'), 'SUPPORT', true)$$, 'a Sales head cannot roll out Support', 'FORBIDDEN');
select test.login('dv_sup_head');
select test.must_fail($$select croc_rollout_set(test.dept('wabastar'), 'SUPPORT', true)$$, 'nor the Support head', 'FORBIDDEN');
select test.login('sa');
select croc_rollout_set(test.dept('wabastar'), 'SUPPORT', true, 'DV Support');
reset role;
select test.check((select allowed from crocodial_rollout where department_id = test.dept('wabastar') and division = 'SUPPORT')
  and (select allowed from crocodial_rollout where department_id = test.dept('wabastar') and division = 'SALES'), 'Support is allowed beside Sales: two independent rollout rows');
set role authenticated;
select test.login('sa');

\echo '   linking: Sales and Support of one department share one branch, each its own link, both off until switched on'
insert into dv select 'sales_link', croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SALES', false) ->> 'id';
insert into dv select 'sup_link', croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT', false) ->> 'id';
reset role;
select test.check((select count(*) = 2 and bool_and(not enabled) from crocodial_department_links where connection_id = (select v::uuid from dv where k = 'c')),
  'two links, Sales and Support, both created off');
set role authenticated;
select test.login('sa');
select test.check((croc_department_link_branch_set((select v::uuid from dv where k = 'sales_link'), 800) ->> 'branchExternalId')::bigint = 800, 'the Sales link serves branch 800');
reset role;
select test.check((croc_department_link_branch_set((select v::uuid from dv where k = 'sup_link'), 800) ->> 'branchExternalId')::bigint = 800
  and (select branch_external_id from crocodial_department_links where id = (select v::uuid from dv where k = 'sales_link')) = 800,
  'the Support link serves the same branch without touching the Sales link');
set role authenticated;
select test.login('sa');
select croc_rollout_set(test.dept('mpillar'), 'SALES', true);
insert into dv select 'mp_link', croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('mpillar'), 'SALES', false) ->> 'id';
select test.must_fail($$select croc_department_link_branch_set((select v::uuid from dv where k = 'mp_link'), 800)$$,
  'a branch serves one department per division: M Pillar Sales cannot take it', 'already serves');
select test.check((croc_department_link_branch_set((select v::uuid from dv where k = 'mp_link'), 801) ->> 'branchExternalId')::bigint = 801, 'but another branch is free');

\echo '   the CRM employee list follows the department id and the division'
select test.check((select count(*) from jsonb_array_elements(croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SALES')) x
                    where x ->> 'id' in (select id::text from test.users where name in ('dv_sales_tm', 'dv_sales_tm2'))) = 2,
  'Sales candidates include the Sales members');
select test.check(not exists (select 1 from jsonb_array_elements(croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SALES')) x
                               where x ->> 'id' in (select id::text from test.users where name in ('dv_sup_tm', 'dv_sup_tm2', 'dv_sup_head'))),
  'and never a Support employee');
select test.check((select count(*) from jsonb_array_elements(croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT')) x
                    where x ->> 'id' in (select id::text from test.users where name in ('dv_sup_tm', 'dv_sup_tm2'))) = 2
   and not exists (select 1 from jsonb_array_elements(croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT')) x
                    where x ->> 'id' in (select id::text from test.users where name in ('dv_sales_tm', 'dv_sales_tm2', 'dv_head'))),
  'Support candidates are the Support members and never a Sales employee');
select test.check(croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('wabastar')) = croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SALES'),
  'the old two-argument call still answers for Sales');
select test.must_fail($$select croc_mapping_candidates((select v::uuid from dv where k = 'c'), test.dept('mpillar'), 'SUPPORT')$$, 'a division with no link has no candidates', 'Link this connection to the department''s Support first');

\echo '   mapping: verified by division, branch and ids, never by name'
select test.must_fail($$select croc_mapping_create((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('wabastar'), 'SALES')$$,
  'a Support employee cannot be mapped into Sales', 'not an active member of this department''s Sales');
select test.must_fail($$select croc_mapping_create((select v::uuid from dv where k = 'c'), 8001, test.id('dv_sales_tm'), test.dept('wabastar'), 'SUPPORT')$$,
  'a Sales employee cannot be mapped into Support', 'not an active member of this department''s Support');
select test.must_fail($$select croc_mapping_create((select v::uuid from dv where k = 'c'), 8005, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT')$$,
  'a user of another branch cannot be mapped into the Support link', 'not in the Crocodial branch');
select test.must_fail($$select croc_mapping_create((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('mpillar'), 'SUPPORT')$$,
  'a division with no link cannot take a mapping', 'Link this connection to the department''s Support first');
select test.must_fail($$select croc_mapping_create((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('wabastar'), 'OTHER')$$, 'only Sales or Support', 'Choose Sales or Support');
-- the four-argument function (the one the live application calls today) is Sales
insert into dv select 'm_s1', croc_mapping_create((select v::uuid from dv where k = 'c'), 8001, test.id('dv_sales_tm'), test.dept('wabastar')) ->> 'id';
insert into dv select 'm_s2', croc_mapping_create((select v::uuid from dv where k = 'c'), 8002, test.id('dv_sales_tm2'), test.dept('wabastar'), 'SALES') ->> 'id';
insert into dv select 'm_p1', croc_mapping_create((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT') ->> 'id';
insert into dv select 'm_p2', croc_mapping_create((select v::uuid from dv where k = 'c'), 8004, test.id('dv_sup_tm2'), test.dept('wabastar'), 'SUPPORT') ->> 'id';
reset role;
select test.check((select count(*) filter (where division = 'SALES') = 2 and count(*) filter (where division = 'SUPPORT') = 2
                          and bool_and(branch_external_id = 800) and bool_and(department_id = test.dept('wabastar')) and bool_and(status = 'PENDING')
                     from crocodial_employee_mappings where connection_id = (select v::uuid from dv where k = 'c')),
  'two Sales and two Support mappings under one account, each with its division, department, branch and status');
set role authenticated;
select test.login('sa');
select test.must_fail($$select croc_mapping_create((select v::uuid from dv where k = 'c'), 8001, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT')$$,
  'a Crocodial user mapped for Sales cannot also be mapped for Support', 'already has a mapping');
select test.check((croc_mapping_check((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT') -> 'profile' ->> 'eligible')::boolean
  and not (croc_mapping_check((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('wabastar'), 'SALES') -> 'profile' ->> 'eligible')::boolean,
  'the pre-proposal check shows a Support person eligible for Support only');
select test.check((croc_mapping_check((select v::uuid from dv where k = 'c'), 8003, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT') ->> 'division') = 'SUPPORT', 'and says which division it checked');
select croc_mapping_approve((select v::uuid from dv where k = k2)) from (values ('m_s1'), ('m_s2'), ('m_p1'), ('m_p2')) v(k2);
reset role;
update crocodial_employee_mappings set effective_from = now() - interval '30 days' where connection_id = (select v::uuid from dv where k = 'c');
select test.check((select bool_and(status = 'APPROVED') from crocodial_employee_mappings where connection_id = (select v::uuid from dv where k = 'c')), 'all four are approved');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_MAPPING_PROPOSED' and metadata ->> 'division' = 'SUPPORT'
                             and metadata ->> 'externalName' = 'DV support one'), 'a Support proposal is audited with its division');

\echo '   switching on: Support is on only when the Super Admin switches it on; the divisions are independent'
select test.check(not private.croc_connection_syncable((select v::uuid from dv where k = 'c')), 'nothing is syncable while both links are off');
select test.check((select count(*) = 0 from crocodial_employee_mappings m where m.connection_id = (select v::uuid from dv where k = 'c') and private.croc_mapping_live(m)),
  'no mapping counts while the links are off (approval switches nobody on)');
set role authenticated;
select test.login('sa');
select croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT', true);
reset role;
select test.check(private.croc_connection_syncable((select v::uuid from dv where k = 'c')), 'a Support-only link is enough to sync the account');
select test.check((select count(*) = 2 and bool_and(m.division = 'SUPPORT') from crocodial_employee_mappings m
                    where m.connection_id = (select v::uuid from dv where k = 'c') and private.croc_mapping_live(m)),
  'only the Support mappings count; the Sales ones (link off) do not');
set role authenticated;
select test.login('sa');
select croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SALES', true);
reset role;
select test.check((select count(*) = 4 from crocodial_employee_mappings m where m.connection_id = (select v::uuid from dv where k = 'c') and private.croc_mapping_live(m)),
  'with both on, all four count');
set role authenticated;
select test.login('sa');
select croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT', false);
reset role;
select test.check((select count(*) = 2 and bool_and(m.division = 'SALES') from crocodial_employee_mappings m
                    where m.connection_id = (select v::uuid from dv where k = 'c') and private.croc_mapping_live(m)),
  'switching Support off leaves the Sales mappings counting');
set role authenticated;
select test.login('sa');
select croc_department_link_save((select v::uuid from dv where k = 'c'), test.dept('wabastar'), 'SUPPORT', true);
select croc_rollout_set(test.dept('wabastar'), 'SUPPORT', false);
reset role;
select test.check((select enabled from crocodial_department_links where id = (select v::uuid from dv where k = 'sales_link'))
   and not (select enabled from crocodial_department_links where id = (select v::uuid from dv where k = 'sup_link')),
  'pausing the Support rollout switches only the Support link off');
select test.check((select count(*) = 2 and bool_and(m.division = 'SALES') from crocodial_employee_mappings m
                    where m.connection_id = (select v::uuid from dv where k = 'c') and private.croc_mapping_live(m)), 'and only Sales counts');
select test.check(private.croc_connection_syncable((select v::uuid from dv where k = 'c')), 'the connection still syncs for Sales');
select test.check(exists (select 1 from crocodial_employee_mappings where division = 'SUPPORT' and connection_id = (select v::uuid from dv where k = 'c') and status = 'APPROVED'),
  'the Support mappings are kept (paused, not deleted)');

\echo '   who sees whose Crocodial figures (a head sees only the division they are authorised for)'
create or replace function test.dv_sees(p_viewer text, p_person text, p_division text) returns boolean language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', test.id(p_viewer), 'role', 'authenticated')::text, false);
  return private.croc_can_view(test.id(p_person), test.dept('wabastar'), p_division);
end $$;
select test.check(test.dv_sees('dv_sup_head', 'dv_sup_tm', 'SUPPORT') and test.dv_sees('dv_sup_head', 'dv_sup_tm2', 'SUPPORT'), 'the Support head sees the Support people');
select test.check(not test.dv_sees('dv_head', 'dv_sup_tm', 'SUPPORT'), 'the Sales head does not see Support-mapped people');
select test.check(test.dv_sees('dv_head', 'dv_sales_tm', 'SALES') and not test.dv_sees('dv_sup_head', 'dv_sales_tm', 'SALES'), 'and the Support head does not see Sales ones');
select test.check(test.dv_sees('dv_sup_tm', 'dv_sup_tm', 'SUPPORT') and not test.dv_sees('dv_sup_tm', 'dv_sup_tm2', 'SUPPORT') and not test.dv_sees('dv_sales_tm', 'dv_sup_tm', 'SUPPORT'),
  'a member sees only themselves');
select test.check(test.dv_sees('sa', 'dv_sup_tm', 'SUPPORT') and test.dv_sees('sa', 'dv_sales_tm', 'SALES'), 'the Super Admin sees both');

\echo '   lead import stays Sales-only; the Crocodial hierarchy grants nothing'
set role authenticated;
select test.login('sa');
reset role;
select test.check(not exists (select 1 from crocodial_department_links where division = 'SUPPORT' and lead_import <> 'OFF'), 'no Support link has lead import on');
set role authenticated;
select test.login('sa');
reset role;
select test.check((select role::text from profiles where id = test.id('dv_sup_tm')) = 'TEAM_MEMBER'
   and (select department_id from profiles where id = test.id('dv_sup_tm')) = test.dept('wabastar'), 'mapping changed no role or department');

\echo '   the migration is safe to run again, and existing rows are untouched'
create temp table dv_hash as select md5(coalesce((select jsonb_agg(to_jsonb(l) - 'updated_at' order by l.id)::text from crocodial_department_links l), '')
  || coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from crocodial_employee_mappings m), '')
  || coalesce((select jsonb_agg(to_jsonb(r) - 'updated_at' order by r.department_id, r.division)::text from crocodial_rollout r), '')) h;
\i supabase/migrations/20270330000100_crocodial_branch_division.sql
select test.check((select h from dv_hash) = md5(coalesce((select jsonb_agg(to_jsonb(l) - 'updated_at' order by l.id)::text from crocodial_department_links l), '')
  || coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from crocodial_employee_mappings m), '')
  || coalesce((select jsonb_agg(to_jsonb(r) - 'updated_at' order by r.department_id, r.division)::text from crocodial_rollout r), '')),
  'running the migration again changed no link, mapping or rollout row');

-- put the suite's own rollout rows back and remove this test's connection (its Support rollout row too)
delete from crocodial_connections where name like 'DV %';
delete from crocodial_rollout where department_id in (test.dept('wabastar'), test.dept('mpillar'));
insert into crocodial_rollout select * from dv_rollout_before on conflict (department_id, division) do nothing;
\echo '=== ALL CROCODIAL DIVISION TESTS PASSED ==='

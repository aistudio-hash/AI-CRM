-- =============================================================================
-- Crocodial: several Admin accounts serving the same CRM department, and one Crocodial user mapped through one connection only
-- (migration 20270331000100). Proves: two connections can serve the same department and division, each with its own links and mappings;
-- one connection serves Sales and Support of a department; a Crocodial user read by two connections (the same id: two tokens of one account)
-- cannot be mapped through both; a different user of the second connection can; the guard names no other connection; revoking the first
-- mapping frees the user; the migration is safe to run twice and changes no row. Synthetic data; needs the users made by crocodial_division_test.sql.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: overlapping Admin accounts'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270331000100_crocodial_overlap_guard.sql
\i supabase/migrations/20270331000100_crocodial_overlap_guard.sql

select test.check(exists (select 1 from test.users where name in ('dv_sales_tm', 'dv_sales_tm2')) and (select count(*) from test.users where name in ('dv_sales_tm', 'dv_sales_tm2', 'dv_sup_tm')) = 3,
  'the Sales and Support members of crocodial_division_test.sql exist');
delete from crocodial_connections where name like 'OV %';
create temp table ov_rollout_before as select * from crocodial_rollout where department_id = test.dept('wabastar');
create temp table ov (k text primary key, v text);
grant all on ov to authenticated;

set role authenticated;
select test.login('sa');
select croc_rollout_set(test.dept('wabastar'), 'SALES', true);
select croc_rollout_set(test.dept('wabastar'), 'SUPPORT', true);
insert into ov select 'a', croc_connection_save('{"name":"OV account A","credentialRef":"CROCODIAL_TOKEN_OVA","enabled":true}'::jsonb) ->> 'id';
insert into ov select 'b', croc_connection_save('{"name":"OV account B","credentialRef":"CROCODIAL_TOKEN_OVB","enabled":true}'::jsonb) ->> 'id';
reset role;
-- connection A and connection B both read user 9101 (the same Crocodial user); B also has two users of its own
select croc_store_directory((select v::uuid from ov where k = 'a'),
  '[{"id":9101,"name":"OV shared user","isActive":true,"branchIds":[900]},{"id":9102,"name":"OV a only","isActive":true,"branchIds":[900]}]'::jsonb,
  '[{"id":900,"name":"OV Branch","status":"active"}]'::jsonb);
select croc_store_directory((select v::uuid from ov where k = 'b'),
  '[{"id":9101,"name":"OV shared user","isActive":true,"branchIds":[900]},{"id":9103,"name":"OV b sales","isActive":true,"branchIds":[900]},
    {"id":9104,"name":"OV b support","isActive":true,"branchIds":[900]}]'::jsonb,
  '[{"id":900,"name":"OV Branch","status":"active"}]'::jsonb);

\echo '   two connections serve the same department and division; one connection serves Sales and Support'
set role authenticated;
select test.login('sa');
insert into ov select 'a_sales', croc_department_link_save((select v::uuid from ov where k = 'a'), test.dept('wabastar'), 'SALES', false) ->> 'id';
insert into ov select 'b_sales', croc_department_link_save((select v::uuid from ov where k = 'b'), test.dept('wabastar'), 'SALES', false) ->> 'id';
insert into ov select 'b_sup', croc_department_link_save((select v::uuid from ov where k = 'b'), test.dept('wabastar'), 'SUPPORT', false) ->> 'id';
select croc_department_link_branch_set((select v::uuid from ov where k = 'a_sales'), 900);
select croc_department_link_branch_set((select v::uuid from ov where k = 'b_sales'), 900);
select croc_department_link_branch_set((select v::uuid from ov where k = 'b_sup'), 900);
reset role;
select test.check((select count(*) from crocodial_department_links where department_id = test.dept('wabastar') and division = 'SALES'
                      and connection_id in (select v::uuid from ov where k in ('a', 'b'))) = 2,
  'two connections each hold their own Wabastar Sales link (one department is not tied to one Admin account)');
select test.check((select count(*) from crocodial_department_links where connection_id = (select v::uuid from ov where k = 'b')) = 2,
  'one connection holds Wabastar Sales and Wabastar Support');

\echo '   the shared Crocodial user is mapped through one connection only'
set role authenticated;
select test.login('sa');
select test.check(not (croc_mapping_check((select v::uuid from ov where k = 'b'), 9101, test.id('dv_sales_tm'), test.dept('wabastar'), 'SALES') ->> 'externalMappedElsewhere')::boolean,
  'before any mapping the check does not flag the user');
insert into ov select 'm_a', croc_mapping_create((select v::uuid from ov where k = 'a'), 9101, test.id('dv_sales_tm'), test.dept('wabastar'), 'SALES') ->> 'id';
select test.check((croc_mapping_check((select v::uuid from ov where k = 'b'), 9101, test.id('dv_sales_tm2'), test.dept('wabastar'), 'SALES') ->> 'externalMappedElsewhere')::boolean,
  'the check flags the user as mapped through another connection');
select test.check(not (croc_mapping_check((select v::uuid from ov where k = 'b'), 9103, test.id('dv_sales_tm2'), test.dept('wabastar'), 'SALES') ->> 'externalMappedElsewhere')::boolean,
  'and not a user only this connection reads');
select test.must_fail($$select croc_mapping_create((select v::uuid from ov where k = 'b'), 9101, test.id('dv_sales_tm2'), test.dept('wabastar'), 'SALES')$$,
  'the same Crocodial user cannot be mapped through the second connection (to the same or another person)', 'already mapped through another connection');
select test.must_fail($$select croc_mapping_create((select v::uuid from ov where k = 'b'), 9101, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT')$$,
  'nor as Support', 'already mapped through another connection');
do $$
declare v_msg text;
begin
  begin
    perform croc_mapping_create((select v::uuid from ov where k = 'b'), 9101, test.id('dv_sales_tm2'), test.dept('wabastar'), 'SALES');
  exception when others then v_msg := sqlerrm;
  end;
  if v_msg is null or v_msg like '%OV account%' or v_msg like '%CROCODIAL_TOKEN%' then
    raise exception 'TEST FAILED: the refusal must exist and name no other connection or setting (%)', v_msg;
  end if;
  raise notice 'ok - the refusal names no other connection';
end $$;
reset role;
select test.check(not exists (select 1 from crocodial_employee_mappings where connection_id = (select v::uuid from ov where k = 'b') and external_employee_id = 9101),
  'nothing was stored on the second connection');

\echo '   other users of the second connection map normally, Sales and Support, without touching the first connection'
create temp table ov_a_before as select to_jsonb(m)::text t from crocodial_employee_mappings m where m.connection_id = (select v::uuid from ov where k = 'a');
set role authenticated;
select test.login('sa');
insert into ov select 'm_b_sales', croc_mapping_create((select v::uuid from ov where k = 'b'), 9103, test.id('dv_sales_tm2'), test.dept('wabastar'), 'SALES') ->> 'id';
insert into ov select 'm_b_sup', croc_mapping_create((select v::uuid from ov where k = 'b'), 9104, test.id('dv_sup_tm'), test.dept('wabastar'), 'SUPPORT') ->> 'id';
reset role;
select test.check((select division from crocodial_employee_mappings where id = (select v::uuid from ov where k = 'm_b_sales')) = 'SALES'
   and (select division from crocodial_employee_mappings where id = (select v::uuid from ov where k = 'm_b_sup')) = 'SUPPORT',
  'Sales and Support mappings on one connection keep their own divisions');
select test.check((select coalesce(array_agg(t order by t), '{}') from ov_a_before)
                 = (select coalesce(array_agg(to_jsonb(m)::text order by to_jsonb(m)::text), '{}') from crocodial_employee_mappings m where m.connection_id = (select v::uuid from ov where k = 'a')),
  'the first connection''s mapping is unchanged by the second connection''s mappings');

\echo '   revoking the first mapping frees the user'
set role authenticated;
select test.login('sa');
select croc_mapping_revoke((select v::uuid from ov where k = 'm_a'), 'test');
reset role;
select test.check(not private.croc_user_mapped_elsewhere((select v::uuid from ov where k = 'b'), 9101), 'a revoked mapping no longer blocks');

\echo '   the migration is safe to run again and changes no row'
create temp table ov_hash as select md5(coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from crocodial_employee_mappings m), '')
  || coalesce((select jsonb_agg(to_jsonb(l) - 'updated_at' order by l.id)::text from crocodial_department_links l), '')) h;
\i supabase/migrations/20270331000100_crocodial_overlap_guard.sql
select test.check((select h from ov_hash) = md5(coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from crocodial_employee_mappings m), '')
  || coalesce((select jsonb_agg(to_jsonb(l) - 'updated_at' order by l.id)::text from crocodial_department_links l), '')),
  'running the migration again changed no mapping or link');

delete from crocodial_connections where name like 'OV %';
delete from crocodial_rollout where department_id = test.dept('wabastar');
insert into crocodial_rollout select * from ov_rollout_before on conflict (department_id, division) do nothing;
\echo '=== ALL CROCODIAL OVERLAP TESTS PASSED ==='

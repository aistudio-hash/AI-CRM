-- =============================================================================
-- Crocodial filters by Admin account, branch and division (migration 20270402000100). Two Admin accounts read different branches and divisions of
-- the same department (Aarti: Sales branch 11, Ashwini: Support branch 22). The calls search filters by connection, branch and division in the database
-- before the page is cut; the filter options list real combinations only, for the people the caller may see; the Leads columns answer only for a
-- lead the caller can read. Synthetic data (department whatsbox); safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial account / branch / division filters'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270322000100_lead_call_tag_filters.sql
\i supabase/migrations/20270402000100_crocodial_account_filters.sql
\i supabase/migrations/20270402000100_crocodial_account_filters.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into teams (department_id, name, division)
  select test.dept('whatsbox'), n, dv::team_division from (values ('AF Sales', 'SALES'), ('AF Support', 'SUPPORT')) v(n, dv)
   where not exists (select 1 from teams t where t.department_id = test.dept('whatsbox') and t.name = v.n);
create or replace function test.af_team(p_name text) returns uuid language sql stable as $$ select id from public.teams where name = p_name $$;
create or replace function test.af_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'AF ' || p_name), p_meta);
  end if;
end $$;
select test.af_user('af_sales', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.af_team('AF Sales')));
select test.af_user('af_support', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.af_team('AF Support')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'af\_%');

delete from crocodial_connections where name in ('AF Aarti', 'AF Ashwini');
set session_replication_role = replica;
delete from customers where name like 'AF %';
set session_replication_role = origin;
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('whatsbox'), 'SALES', true), (test.dept('whatsbox'), 'SUPPORT', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_connections (name, credential_ref, enabled) values ('AF Aarti', 'CROCODIAL_TOKEN_AFAARTI', true), ('AF Ashwini', 'CROCODIAL_TOKEN_AFASHWINI', true);
create or replace function test.af_conn(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.crocodial_connections where name = p_name $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
insert into crocodial_ext_branches (connection_id, external_id, name, status) values (test.af_conn('AF Aarti'), 11, 'AF Whatsbox Sales branch', 'active'), (test.af_conn('AF Ashwini'), 22, 'AF Whatsbox Support branch', 'active');
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, branch_external_id, status, approved_at, effective_from) values
  (test.af_conn('AF Aarti'), 701, 'sales person', test.id('af_sales'), test.dept('whatsbox'), 'SALES', 11, 'APPROVED', now(), now() - interval '60 days'),
  (test.af_conn('AF Ashwini'), 801, 'support person', test.id('af_support'), test.dept('whatsbox'), 'SUPPORT', 22, 'APPROVED', now(), now() - interval '60 days');
insert into customers (name, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status) values
  ('AF sales lead', '+919822000001', test.dept('whatsbox'), test.af_team('AF Sales'), test.id('af_sales'), 'LEAD', 'NEW'),
  ('AF support lead', '+919822000002', test.dept('whatsbox'), test.af_team('AF Support'), test.id('af_support'), 'LEAD', 'NEW'),
  ('AF plain lead', '+919822000003', test.dept('whatsbox'), test.af_team('AF Sales'), test.id('af_sales'), 'LEAD', 'NEW');
create or replace function test.af_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
insert into crocodial_ext_leads (connection_id, external_id, name, status) values (test.af_conn('AF Aarti'), 1, 'S', 'interested'), (test.af_conn('AF Ashwini'), 1, 'T', 'follow-up');
insert into crocodial_crm_lead_links (connection_id, external_lead_id, status, customer_id, external_status, department_id, external_owner_ext) values
  (test.af_conn('AF Aarti'), 1, 'LINKED', test.af_lead('AF sales lead'), 'interested', test.dept('whatsbox'), 701),
  (test.af_conn('AF Ashwini'), 1, 'LINKED', test.af_lead('AF support lead'), 'follow-up', test.dept('whatsbox'), 801);
-- the same Crocodial lead id (1) exists in both accounts: they are different leads, never merged
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected)
select test.af_conn('AF Aarti'), 3000 + g, 701, 1, '+919822000001', 'S', 'outgoing', now() - make_interval(hours => g), 60, true from generate_series(1, 3) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected)
select test.af_conn('AF Ashwini'), 3000 + g, 801, 1, '+919822000002', 'T', 'incoming', now() - make_interval(hours => g), 90, true from generate_series(1, 2) g;
create or replace function test.af_total(p_filter jsonb) returns integer language sql stable as $$ select (croc_calls_search(p_filter, 'newest', 0, 100) ->> 'total')::int $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   calls: Admin account, branch, division'
set role authenticated;
select test.login('sa');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Aarti'))) = 3, 'Admin account Aarti: only the calls of its mapped people (3)');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Ashwini'))) = 2, 'Admin account Ashwini: only its calls (2); the same Crocodial call ids of the other account are not mixed in');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Ashwini'), 'division', 'SUPPORT')) = 2, 'Ashwini + Support: 2');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Ashwini'), 'division', 'SALES')) = 0, 'Ashwini + Sales: nothing');
select test.check(test.af_total(jsonb_build_object('departmentId', test.dept('whatsbox'), 'division', 'SUPPORT', 'connectionId', test.af_conn('AF Aarti'))) = 0,
  'Whatsbox Support through the Sales account: nothing (Support and Sales never show each other)');
select test.check(test.af_total(jsonb_build_object('branchId', 22)) >= 2 and test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Aarti'), 'branchId', 22)) = 0,
  'a branch id belongs to its own Admin account: branch 22 through Aarti is nothing');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Aarti'), 'branchId', 11)) = 3, 'account + branch together');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Aarti'), 'crocStatuses', jsonb_build_array('interested'), 'callTypes', jsonb_build_array('outgoing'))) = 3
  and test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Aarti'), 'callTypes', jsonb_build_array('incoming'))) = 0,
  'combines with the existing status and call-type filters');
select test.check((croc_calls_search(jsonb_build_object('connectionId', test.af_conn('AF Aarti')), 'newest', 0, 2) ->> 'total')::int = 3
  and jsonb_array_length(croc_calls_search(jsonb_build_object('connectionId', test.af_conn('AF Aarti')), 'newest', 0, 2) -> 'items') = 2,
  'filtered before the page is cut: the total is 3, the page 2');
select test.login('af_support');
select test.check(test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Aarti'))) = 0 and test.af_total(jsonb_build_object('connectionId', test.af_conn('AF Ashwini'))) = 2,
  'a Support member sees only their own calls, whatever Admin account is asked for');

\echo '   filter options'
select test.login('sa');
select test.check(exists (select 1 from jsonb_array_elements(croc_filter_options()) e where e ->> 'connection' = 'AF Ashwini' and (e ->> 'branchId')::bigint = 22
    and e ->> 'branch' = 'AF Whatsbox Support branch' and e ->> 'division' = 'SUPPORT' and e ->> 'department' = 'Whatsbox')
  and exists (select 1 from jsonb_array_elements(croc_filter_options()) e where e ->> 'connection' = 'AF Aarti' and e ->> 'division' = 'SALES' and (e ->> 'branchId')::bigint = 11),
  'the options are the real account / branch / department / division combinations');
select test.login('af_support');
select test.check(not exists (select 1 from jsonb_array_elements(croc_filter_options()) e where e ->> 'connection' = 'AF Aarti')
  and exists (select 1 from jsonb_array_elements(croc_filter_options()) e where e ->> 'connection' = 'AF Ashwini'), 'a member is offered only their own account');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(not has_function_privilege('anon', 'public.croc_filter_options()', 'execute'), 'anon cannot run the options');

\echo '   Leads columns'
set role authenticated;
select test.login('sa');
select test.check((select count(*) from customers c where c.name like 'AF %' and public.crocodial_connection(c) = test.af_conn('AF Ashwini') and public.crocodial_branch(c) = 22) = 1
  and (select count(*) from customers c where c.name like 'AF %' and public.crocodial_connection(c) = test.af_conn('AF Aarti') and public.crocodial_branch(c) = 11) = 1
  and (select count(*) from customers c where c.name = 'AF plain lead' and public.crocodial_connection(c) is null and public.crocodial_branch(c) is null) = 1,
  'a linked lead carries its Admin account and its owner''s branch; a CRM-only lead carries none');
select test.login('af_sales');
select test.check((select count(*) from customers c where c.name like 'AF %' and public.crocodial_connection(c) = test.af_conn('AF Ashwini')) = 0, 'a Sales member''s Leads filter never reaches the Support account''s lead');
reset role;
create temp table af_row as select * from customers where name = 'AF support lead';
grant select on af_row to authenticated;
set role authenticated;
select test.login('af_sales');
select test.check((select public.crocodial_connection(x) is null and public.crocodial_branch(x) is null
                     from af_row r cross join lateral (select jsonb_populate_record(null::public.customers, to_jsonb(r)) as x) y),
  'someone else''s lead handed to the columns directly answers nothing');
reset role;
\echo '=== ALL CROCODIAL ACCOUNT FILTER TESTS PASSED ==='

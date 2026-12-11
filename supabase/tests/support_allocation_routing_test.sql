-- =============================================================================
-- Support allocation, step 2 (migration 20270429000200): routing at the Accounts confirmation. Chained after support_allocation_schema_test.sql.
-- The Support department is recorded from the mapping in force at the real confirmation time; an unmapped Sales department is served by its own department;
-- earlier customers are never touched; nothing is moved; the right people are told. Own synthetic departments (sas-a, sas-b, sas-c).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 124. Support allocation: routing at Accounts confirmation'
reset role;

create temp table sasr_before as
  select (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments) as depts,
         (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers) as custs;

\i supabase/migrations/20270429000200_support_allocation_routing.sql
\i supabase/migrations/20270429000200_support_allocation_routing.sql

-- fixtures: three business units (Sales and Support team each), a Department Head each for A and B, a Team Lead in B's Support team, a seller in A's Sales team
insert into public.departments (slug, name) values ('sas-a', 'SAS Alpha'), ('sas-b', 'SAS Beta'), ('sas-c', 'SAS Gamma') on conflict do nothing;
insert into public.teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from public.departments d where d.slug like 'sas-%';
insert into public.teams (department_id, name, division) select d.id, 'Sales', 'SALES' from public.departments d where d.slug like 'sas-%';
select test.create_auth_user('sas_dh_a', 'sas.dh.a@amuwa.com', '{"full_name":"SAS DH A"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sas-a')));
select test.create_auth_user('sas_dh_b', 'sas.dh.b@amuwa.com', '{"full_name":"SAS DH B"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sas-b')));
select test.create_auth_user('sas_tl_b', 'sas.tl.b@amuwa.com', '{"full_name":"SAS TL B"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_b'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.team('sas-b', 'Support')));
select test.create_auth_user('sas_sm_b', 'sas.sm.b@amuwa.com', '{"full_name":"SAS Seller B"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_b'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-b', 'Sales')));
select test.create_auth_user('sas_sm_a', 'sas.sm.a@amuwa.com', '{"full_name":"SAS Seller A"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_a'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-a', 'Sales')));

-- a customer in onboarding that Sales has already sent to Accounts (owner = the seller, as for a new customer); triggers off for the insert only
create or replace function test.sasr_cust(p_company text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, acquired_by, name, company, phone, lifecycle_stage, department_id, team_id, deal_amount, amount_received)
  values (test.id('sas_sm_a'), test.id('sas_sm_a'), 'Client ' || p_company, 'SASR ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'ONBOARDING',
          test.dept('sas-a'), test.team('sas-a', 'Sales'), 1000, 0) returning id into v_id;
  insert into public.customer_onboarding (customer_id, stage, started_by, sent_to_accounts_at) values (v_id, 'COLLECT_REQUIREMENTS', test.id('sas_sm_a'), now());
  perform set_config('session_replication_role', 'origin', true);
  return v_id;
end $$;
create temp table sasr_c (k text primary key, id uuid);
insert into sasr_c select 'c1', test.sasr_cust('One');
insert into sasr_c select 'c2', test.sasr_cust('Two');
insert into sasr_c select 'c3', test.sasr_cust('Three');
insert into sasr_c select 'c4', test.sasr_cust('Four');
create or replace function test.sasr(p_k text) returns uuid language sql stable as $$ select id from sasr_c where k = p_k $$;
create or replace function test.sasr_notified(p_who text, p_k text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.notifications n where n.recipient_id = test.id(p_who) and n.type = 'ONBOARDING_FORWARDED' and n.entity_id = test.sasr(p_k))
$$;
grant all on sasr_c to authenticated;
grant execute on function test.sasr(text), test.sasr_notified(text, text) to authenticated;

\echo '   no mapping: served by its own department, the Department Head is told (no Team Lead or Consultant exists), nothing else changes'
set role authenticated;
select test.login('sa');
select public.confirm_accounts_payment(test.sasr('c1'), 'confirmed by test');
reset role;
select test.check((select a.support_department_id = test.dept('sas-a') and a.mapping_id is null and a.assignment_type = 'ROUTED' and a.sales_department_id = test.dept('sas-a')
                          and a.sales_team_id = test.team('sas-a', 'Sales') and a.sales_owner_id = test.id('sas_sm_a')
                          and a.support_team_id is null and a.support_lead_id is null and a.support_member_id is null
                          and a.confirmed_at = (select accounts_confirmed_at from public.customer_onboarding where customer_id = a.customer_id)
                     from public.customer_support_assignments a where a.customer_id = test.sasr('c1')),
                  'no mapping: the customer is served by its own department; the Sales side is a snapshot; no team, lead or member is chosen; the real confirmation time is stored');
select test.check((select count(*) = 1 from public.customer_support_assignment_history where customer_id = test.sasr('c1') and source = 'ROUTED' and reason = 'No mapping: served by its own department'),
                  'one history row says why');
select test.check((select count(*) = 1 from public.audit_logs where action = 'SUPPORT_ROUTED' and entity_id = test.sasr('c1')), 'the routing is audited');
select test.check(test.sasr_notified('sas_dh_a', 'c1'), 'nobody of the department qualified, so its Department Head was told (before, nobody was)');
select test.check((select stage = 'SETUP' and forwarded_to_support_at is not null from public.customer_onboarding where customer_id = test.sasr('c1')), 'the customer was still forwarded as before');
select test.check((select owner_id = test.id('sas_sm_a') and department_id = test.dept('sas-a') and team_id = test.team('sas-a', 'Sales') from public.customers where id = test.sasr('c1')),
                  'the customer row (owner, department, team) is untouched: Sales ownership never changes');

\echo '   idempotent: a second call changes nothing, a second confirmation is refused'
select test.check((select private.route_customer_support(test.sasr('c1')) = test.dept('sas-a')), 'routing again returns the same Support department');
select test.check((select count(*) = 1 from public.customer_support_assignment_history where customer_id = test.sasr('c1'))
                  and (select count(*) = 1 from public.audit_logs where action = 'SUPPORT_ROUTED' and entity_id = test.sasr('c1')), 'and writes no second history or audit row');
set role authenticated;
select test.login('sa');
select test.must_fail($$select public.confirm_accounts_payment(test.sasr('c1'), null)$$, 'a customer cannot be confirmed twice', 'already confirmed');
reset role;
select test.check((select count(*) = 1 from public.customer_support_assignments where customer_id = test.sasr('c1')), 'still one assignment');

\echo '   a mapping by the Super Admin: later confirmations follow it, earlier customers stay'
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'Alpha is served by Beta Support');
reset role;
select pg_sleep(0.05);
set role authenticated;
select test.login('sa');
select public.confirm_accounts_payment(test.sasr('c2'), null);
reset role;
select test.check((select a.support_department_id = test.dept('sas-b') and a.mapping_id is not null and a.sales_department_id = test.dept('sas-a')
                     from public.customer_support_assignments a where a.customer_id = test.sasr('c2')),
                  'confirmed after the mapping: served by Beta, Sales side still Alpha');
select test.check((select h.reason like 'Served by another Support department (mapping version 1)' from public.customer_support_assignment_history h where h.customer_id = test.sasr('c2')), 'the history names the mapping version');
select test.check(test.sasr_notified('sas_tl_b', 'c2') and not test.sasr_notified('sas_dh_a', 'c2') and not test.sasr_notified('sas_dh_b', 'c2'),
                  'Beta''s Team Lead was told (Alpha''s Department Head was not; Beta''s Department Head is only the fallback)');
select test.check((select a.support_department_id = test.dept('sas-a') and a.mapping_id is null from public.customer_support_assignments a where a.customer_id = test.sasr('c1')),
                  'the customer confirmed BEFORE the mapping keeps its Support department: nothing was moved');
select test.check((select owner_id = test.id('sas_sm_a') and department_id = test.dept('sas-a') and team_id = test.team('sas-a', 'Sales') and lifecycle_stage = 'ONBOARDING'
                     from public.customers where id = test.sasr('c2')),
                  'the Sales ownership, department and team of the mapped customer are untouched');

\echo '   in-progress onboarding follows the mapping only when it is confirmed after the start; a future mapping is not in force yet'
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-c'), 'Alpha moves to Gamma next month', now() + interval '30 days');
select public.confirm_accounts_payment(test.sasr('c3'), null);
reset role;
select test.check((select a.support_department_id = test.dept('sas-b') from public.customer_support_assignments a where a.customer_id = test.sasr('c3')),
                  'a mapping that starts in the future is not used: the mapping in force at the confirmation is');

\echo '   "no mapping from then on" and a mapping to its own department'
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sas-a'), null, 'Back to its own Support', now() + interval '31 days');
reset role;
select test.check((select count(*) = 2 from public.department_support_mapping where sales_department_id = test.dept('sas-a')), 'Alpha has two mapping rows: Beta (in force) and the pending "no mapping" (the pending Gamma one was replaced)');
select test.check((select private.route_customer_support(test.sasr('c4')) is null), 'routing refuses to act before the Accounts confirmation (no timestamp yet): returns nothing and records nothing');
select test.check((select count(*) = 0 from public.customer_support_assignments where customer_id = test.sasr('c4')), 'no assignment exists before confirmation');

\echo '   nobody at all in the Support department: the Super Admins are told'
-- Gamma has no Department Head, Team Lead or Consultant, and no Operations Head covers it
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sas-b'), test.dept('sas-c'), 'Beta Sales is served by Gamma Support (nobody there yet)', now() + interval '1 second');
reset role;
select pg_sleep(1.2);
-- a customer of Beta's Sales
create or replace function test.sasr_cust_b(p_company text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, acquired_by, name, company, phone, lifecycle_stage, department_id, team_id, deal_amount, amount_received)
  values (test.id('sas_sm_b'), test.id('sas_sm_b'), 'Client ' || p_company, 'SASR ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'ONBOARDING',
          test.dept('sas-b'), test.team('sas-b', 'Sales'), 1000, 0) returning id into v_id;
  insert into public.customer_onboarding (customer_id, stage, started_by, sent_to_accounts_at) values (v_id, 'COLLECT_REQUIREMENTS', test.id('sas_sm_b'), now());
  perform set_config('session_replication_role', 'origin', true);
  return v_id;
end $$;
insert into sasr_c select 'c5', test.sasr_cust_b('Five') on conflict (k) do update set id = excluded.id;
-- confirmed by an Accounts member: private.notify never tells the person doing the action, so the Super Admin must not be the one confirming
set role authenticated;
select test.login('acc_m');
select public.confirm_accounts_payment(test.sasr('c5'), null);
reset role;
select test.check((select a.support_department_id = test.dept('sas-c') and a.sales_owner_id = test.id('sas_sm_b') from public.customer_support_assignments a where a.customer_id = test.sasr('c5')),
                  'Beta''s customer is served by Gamma; the seller on record is its acquirer');
select test.check(test.sasr_notified('sa', 'c5'), 'Gamma has nobody to tell, so the Super Admin was told rather than nobody');

\echo '   nothing else changed'
select test.check((select b.depts = (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments
                                       where slug not like 'sas-%') from sasr_before b),
                  'every department row (facet_of, facet_division, revenue and unified flags) is identical: the Wabatalk facet is untouched');
select test.check((select b.custs = (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers
                                       where coalesce(company, '') not like 'SASR %') from sasr_before b),
                  'no pre-existing customer changed owner, department, team or stage');

-- tidy: the synthetic rows (history guards and the append-only audit log are switched off only here)
alter table public.department_support_mapping disable trigger department_support_mapping_guard;
alter table public.audit_logs disable trigger audit_logs_protect;
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company like 'SASR %');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company like 'SASR %');
delete from public.department_support_mapping where sales_department_id in (select id from public.departments where slug like 'sas-%');
delete from public.audit_logs where department_id in (select id from public.departments where slug like 'sas-%') or entity_id in (select id from public.customers where company like 'SASR %');
delete from public.notifications where entity_id in (select id from public.customers where company like 'SASR %');
delete from public.customer_activities where customer_id in (select id from public.customers where company like 'SASR %');
delete from public.customers where company like 'SASR %';
delete from auth.users where email like 'sas.%@amuwa.com';
delete from test.users where name like 'sas\_%';
delete from public.teams where department_id in (select id from public.departments where slug like 'sas-%');
delete from public.departments where slug like 'sas-%';
alter table public.audit_logs enable trigger audit_logs_protect;
alter table public.department_support_mapping enable trigger department_support_mapping_guard;
drop function test.sasr(text), test.sasr_notified(text, text), test.sasr_cust(text), test.sasr_cust_b(text);
\echo '=== SUPPORT ALLOCATION ROUTING TESTS PASSED ==='

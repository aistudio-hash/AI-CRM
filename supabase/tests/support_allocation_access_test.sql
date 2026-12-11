-- =============================================================================
-- Support allocation, step 3a (migration 20270430000300): the Support department that serves a customer can act on it (verification and the hand-over chain).
-- Chained after support_allocation_routing_test.sql. Own synthetic departments: sas-a (Sales, with its own old Support people), sas-b (the Support department a is
-- mapped to, with a Team Lead), sas-c (a Support department WITHOUT a Team Lead), sas-e (a Sales department mapped to sas-c).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 125. Support allocation: the assigned Support department acts on the customer'
reset role;

create temp table sasa_before as
  select (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments) as depts,
         (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers) as custs;

\i supabase/migrations/20270430000300_support_allocation_access.sql
\i supabase/migrations/20270430000300_support_allocation_access.sql

delete from test.users where name like 'sas\_%';   -- names left by an earlier suite
insert into public.departments (slug, name) values ('sas-a', 'SAS Alpha'), ('sas-b', 'SAS Beta'), ('sas-c', 'SAS Gamma'), ('sas-e', 'SAS Epsilon') on conflict do nothing;
insert into public.teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from public.departments d where d.slug like 'sas-%';
insert into public.teams (department_id, name, division) select d.id, 'Sales', 'SALES' from public.departments d where d.slug like 'sas-%';
-- Department Heads
select test.create_auth_user('sas_dh_' || x, 'sas.dh.' || x || '@amuwa.com', '{"full_name":"SAS DH"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sas-' || x))) from unnest(array['a', 'b', 'c', 'e']) x;
-- Team Leads of a and b (c has none); Technical Consultants of a, b and c; members
select test.create_auth_user('sas_tl_' || x, 'sas.tl.' || x || '@amuwa.com', '{"full_name":"SAS TL"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_' || x), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.team('sas-' || x, 'Support'))) from unnest(array['a', 'b']) x;
select test.create_auth_user('sas_tc_' || x, 'sas.tc.' || x || '@amuwa.com', '{"full_name":"SAS TC"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_' || x), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-' || x, 'Support'), 'provisioned_technical_consultant', true)) from unnest(array['a', 'b', 'c']) x;
select test.create_auth_user('sas_tm_b', 'sas.tm.b@amuwa.com', '{"full_name":"SAS TM B"}',
  jsonb_build_object('provisioned_by', test.id('sas_tl_b'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-b', 'Support')));
select test.create_auth_user('sas_tm_a', 'sas.tm.a@amuwa.com', '{"full_name":"SAS TM A"}',
  jsonb_build_object('provisioned_by', test.id('sas_tl_a'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-a', 'Support')));
select test.create_auth_user('sas_tm_c', 'sas.tm.c@amuwa.com', '{"full_name":"SAS TM C"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_c'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-c', 'Support')));
select test.create_auth_user('sas_sm_a', 'sas.sm.a@amuwa.com', '{"full_name":"SAS Seller A"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_a'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-a', 'Sales')));
select test.create_auth_user('sas_sm_e', 'sas.sm.e@amuwa.com', '{"full_name":"SAS Seller E"}',
  jsonb_build_object('provisioned_by', test.id('sas_dh_e'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sas-e', 'Sales')));

-- a customer in onboarding that Sales already sent to Accounts and whose documents are all authorized
create or replace function test.sasa_cust(p_company text, p_dept text, p_seller text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, acquired_by, name, company, phone, lifecycle_stage, department_id, team_id, deal_amount, amount_received)
  values (test.id(p_seller), test.id(p_seller), 'Client ' || p_company, 'SASA ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'ONBOARDING',
          test.dept(p_dept), test.team(p_dept, 'Sales'), 1000, 0) returning id into v_id;
  insert into public.customer_onboarding (customer_id, stage, started_by, sent_to_accounts_at) values (v_id, 'COLLECT_REQUIREMENTS', test.id(p_seller), now());
  perform set_config('session_replication_role', 'origin', true);
  return v_id;
end $$;
create temp table sasa_c (k text primary key, id uuid);
grant all on sasa_c to authenticated;
create or replace function test.sasa(p_k text) returns uuid language sql stable as $$ select id from sasa_c where k = p_k $$;
create or replace function test.sasa_told(p_who text, p_type text, p_k text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.notifications n where n.recipient_id = test.id(p_who) and n.type = p_type and n.entity_id = test.sasa(p_k))
$$;
create or replace function test.sasa_seen(p_k text) returns bigint language sql stable as $$ select count(*) from public.customers where id = test.sasa(p_k) $$;
create or replace function test.sasa_onb(p_k text, p_col text) returns text language plpgsql security definer set search_path = '' as $$
declare r text;
begin execute format('select %I::text from public.customer_onboarding where customer_id = $1', p_col) into r using test.sasa(p_k); return r; end $$;
grant execute on function test.sasa(text), test.sasa_told(text, text, text), test.sasa_seen(text), test.sasa_onb(text, text), test.sasa_cust(text, text, text) to authenticated;

\echo '   the mappings are entered by the Super Admin; the customers are confirmed by Accounts'
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sas-a'), test.dept('sas-b'), 'Alpha is served by Beta Support');
select public.set_support_mapping(test.dept('sas-e'), test.dept('sas-c'), 'Epsilon is served by Gamma Support (no Team Lead)');
reset role;
select pg_sleep(0.05);
insert into sasa_c select 'c1', test.sasa_cust('One', 'sas-a', 'sas_sm_a');
insert into sasa_c select 'c4', test.sasa_cust('Four', 'sas-a', 'sas_sm_a');
insert into sasa_c select 'c2', test.sasa_cust('Two', 'sas-e', 'sas_sm_e');
insert into sasa_c select 'c3', test.sasa_cust('Three', 'sas-e', 'sas_sm_e');
set role authenticated;
select test.login('acc_m');
select public.confirm_accounts_payment(test.sasa('c1'), null);
select public.confirm_accounts_payment(test.sasa('c4'), null);
select public.confirm_accounts_payment(test.sasa('c2'), null);
select public.confirm_accounts_payment(test.sasa('c3'), null);
reset role;
-- every document is authorized (review_state is derived from these counters) and the Meta step, where the journey asks for it, is done
update public.customer_onboarding set items_total = 1, items_saved = 1, items_verified = 1, meta_status = 'COMPLETED', meta_completed_at = now() where customer_id in (select id from sasa_c);
select test.check((select count(*) = 4 and bool_and(support_department_id <> sales_department_id) from public.customer_support_assignments where customer_id in (select id from sasa_c)),
                  'all four customers are routed to another Support department');

\echo '   reading: the assigned Support department sees the customer, its old Support people and other departments do not'
set role authenticated;
select test.login('sas_tc_b'); select test.check(test.sasa_seen('c1') = 1, 'the Technical Consultant of the assigned department sees the customer');
select test.login('sas_tl_b'); select test.check(test.sasa_seen('c1') = 1, 'the Team Lead of the assigned department sees the customer');
select test.login('sas_tc_a'); select test.check(test.sasa_seen('c1') = 0, 'the customer''s OWN Support consultant no longer sees what was routed away');
select test.login('sas_tl_a'); select test.check(test.sasa_seen('c1') = 0, 'nor its own Support Team Lead');
select test.login('sas_tc_c'); select test.check(test.sasa_seen('c1') = 0, 'a consultant of an unrelated Support department sees nothing');
select test.login('sas_sm_a'); select test.check(test.sasa_seen('c1') = 1, 'the seller (owner) still sees the customer: Sales ownership is unchanged');
reset role;

\echo '   verification and the hand-over: only the assigned department can act'
set role authenticated;
select test.login('sas_tc_a');
select test.must_fail($$select public.send_to_department_head(test.sasa('c1'), 'x')$$, 'the old Support consultant cannot send it on', 'Customer not found');
select test.login('sas_tc_c');
select test.must_fail($$select public.send_to_department_head(test.sasa('c1'), 'x')$$, 'a consultant of an unrelated department cannot', 'Customer not found');
select test.login('sas_dh_a');
select test.must_fail($$select public.pass_to_team_lead(test.sasa('c1'), test.id('sas_tl_a'), null)$$, 'the Department Head of the sales side cannot pass it', 'Customer not found');
select test.login('sas_tc_b');
select public.send_to_department_head(test.sasa('c1'), 'verified');
reset role;
select test.check(test.sasa_onb('c1', 'handover_stage') = 'DEPARTMENT_HEAD', 'the assigned consultant sent it to the Department Head');
select test.check(test.sasa_told('sas_dh_b', 'HANDOVER_TO_DEPARTMENT_HEAD', 'c1') and not test.sasa_told('sas_dh_a', 'HANDOVER_TO_DEPARTMENT_HEAD', 'c1'),
                  'the Department Head of the assigned department was told, the Sales side''s Department Head was not');
set role authenticated;
select test.login('sas_dh_b');
select test.check(test.sasa_seen('c1') = 1, 'the assigned Department Head sees the handed-over customer');
select test.must_fail($$select public.pass_to_team_lead(test.sasa('c1'), test.id('sas_tl_a'), null)$$, 'a Team Lead of another department cannot be chosen', 'Choose an active Support Team Lead of this department');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c1'), test.id('sas_tm_b'), null)$$, 'with a Team Lead in the department the Department Head cannot skip him', 'Customer not found');
select public.pass_to_team_lead(test.sasa('c1'), test.id('sas_tl_b'), 'please take it');
reset role;
select test.check(test.sasa_onb('c1', 'handover_stage') = 'TEAM_LEAD' and test.sasa_onb('c1', 'team_lead_id') = test.id('sas_tl_b')::text, 'passed to the Team Lead of the assigned department');
select test.check((select a.support_lead_id = test.id('sas_tl_b') and a.support_member_id is null and a.support_team_id = test.team('sas-b', 'Support') from public.customer_support_assignments a where a.customer_id = test.sasa('c1')),
                  'the Support assignment follows: lead and team recorded');
set role authenticated;
select test.login('sas_tl_a');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c1'), test.id('sas_tm_a'), null)$$, 'the old Team Lead cannot assign', 'Customer not found');
select test.login('sas_tl_b');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c1'), test.id('sas_tm_a'), null)$$, 'a member of another department cannot be chosen', 'Choose an active Team Member of your team');
select public.assign_to_team_member(test.sasa('c1'), test.id('sas_tm_b'), 'yours');
reset role;
select test.check(test.sasa_onb('c1', 'handover_stage') = 'TEAM_MEMBER' and test.sasa_onb('c1', 'team_member_id') = test.id('sas_tm_b')::text, 'assigned to the Team Member');
select test.check((select a.support_member_id = test.id('sas_tm_b') and a.support_lead_id = test.id('sas_tl_b') from public.customer_support_assignments a where a.customer_id = test.sasa('c1')),
                  'the Support assignment now names the Relationship Manager');
select test.check((select count(*) = 3 from public.customer_support_assignment_history where customer_id = test.sasa('c1') and source in ('ROUTED', 'HANDOVER')),
                  'the history has three rows: routed, passed to the lead, assigned to the member');
set role authenticated;
select test.login('sas_tm_b'); select test.check(test.sasa_seen('c1') = 1, 'the assigned Team Member sees the customer');
select test.login('sas_tm_a'); select test.check(test.sasa_seen('c1') = 0, 'a Team Member of the old Support department does not');
reset role;

\echo '   no Team Lead in the Support department: the Department Head assigns to themselves or to a Team Member, nobody else may'
set role authenticated;
select test.login('sas_tc_c');
select public.send_to_department_head(test.sasa('c2'), 'verified');
select public.send_to_department_head(test.sasa('c3'), 'verified');
select test.login('sas_dh_c');
select test.must_fail($$select public.pass_to_team_lead(test.sasa('c2'), test.id('sas_tl_b'), null)$$, 'there is no Team Lead of this department to pass to', 'Choose an active Support Team Lead of this department');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c2'), test.id('sas_tm_b'), null)$$, 'a member of another department cannot be chosen', 'Choose yourself or an active Support Team Member');
select public.assign_to_team_member(test.sasa('c2'), test.id('sas_tm_c'), 'you take it');
select public.assign_to_team_member(test.sasa('c3'), test.id('sas_dh_c'), null);
reset role;
select test.check(test.sasa_onb('c2', 'team_member_id') = test.id('sas_tm_c')::text and test.sasa_onb('c2', 'handover_stage') = 'TEAM_MEMBER' and test.sasa_onb('c2', 'team_lead_id') is null,
                  'the Department Head assigned it to a Team Member (no Team Lead involved)');
select test.check(test.sasa_onb('c3', 'team_member_id') = test.id('sas_dh_c')::text, 'the Department Head kept the customer for themselves');
select test.check((select a.support_member_id = test.id('sas_tm_c') and a.support_lead_id is null from public.customer_support_assignments a where a.customer_id = test.sasa('c2')), 'the assignment records the member and no lead');
select test.check((select count(*) = 1 from public.audit_logs where action = 'HANDOVER_TO_TEAM_MEMBER' and entity_id = test.sasa('c2') and (metadata ->> 'by_department_head')::boolean), 'the audit entry says the Department Head did it');
set role authenticated;
select test.login('sas_dh_e');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c4'), test.id('sas_tm_c'), null)$$, 'the sales-side Department Head cannot assign', 'Customer not found');
select test.login('sas_tm_c');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c3'), test.id('sas_tm_c'), null)$$, 'a Team Member cannot assign', 'Customer not found');
select test.login('sas_dh_b');
select test.must_fail($$select public.assign_to_team_member(test.sasa('c2'), test.id('sas_tm_b'), null)$$, 'another department''s head cannot assign', 'Customer not found');
reset role;

\echo '   a customer without an assignment behaves exactly as before'
create or replace function test.sasa_plain(p_company text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, acquired_by, name, company, phone, lifecycle_stage, department_id, team_id, deal_amount, amount_received)
  values (test.id('sas_sm_a'), test.id('sas_sm_a'), 'Client ' || p_company, 'SASA ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'ONBOARDING',
          test.dept('sas-a'), test.team('sas-a', 'Sales'), 1000, 0) returning id into v_id;
  insert into public.customer_onboarding (customer_id, stage, started_by, sent_to_accounts_at, accounts_confirmed_at, forwarded_to_support_at, items_total, items_saved, items_verified, meta_status, meta_completed_at)
  values (v_id, 'SETUP', test.id('sas_sm_a'), now(), now(), now(), 1, 1, 1, 'COMPLETED', now());
  perform set_config('session_replication_role', 'origin', true);
  return v_id;
end $$;
insert into sasa_c select 'c5', test.sasa_plain('Five');
select test.check((select count(*) = 0 from public.customer_support_assignments where customer_id = test.sasa('c5')), 'the legacy-style customer has no assignment');
set role authenticated;
select test.login('sas_tc_a'); select test.check(test.sasa_seen('c5') = 1, 'its own Support consultant sees it, as before');
select test.login('sas_tc_b'); select test.check(test.sasa_seen('c5') = 0, 'the other department''s consultant does not');
select test.login('sas_tc_a');
select public.send_to_department_head(test.sasa('c5'), 'verified');
select test.login('sas_dh_a');
select public.pass_to_team_lead(test.sasa('c5'), test.id('sas_tl_a'), null);
select test.login('sas_tl_a');
select public.assign_to_team_member(test.sasa('c5'), test.id('sas_tm_a'), null);
reset role;
select test.check(test.sasa_onb('c5', 'handover_stage') = 'TEAM_MEMBER' and test.sasa_onb('c5', 'team_member_id') = test.id('sas_tm_a')::text, 'the whole chain works for a customer served by its own department');
select test.check((select count(*) = 0 from public.customer_support_assignments where customer_id = test.sasa('c5')), 'and records no assignment for it');

\echo '   nothing else changed'
select test.check((select b.depts = (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments
                                       where slug not like 'sas-%') from sasa_before b), 'every department row, the Wabatalk facet included, is identical');
select test.check((select b.custs = (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers
                                       where coalesce(company, '') not like 'SASA %') from sasa_before b), 'no pre-existing customer changed owner, department, team or stage');
select test.check((select count(*) = 5 and bool_and(department_id in (test.dept('sas-a'), test.dept('sas-e')) and owner_id in (test.id('sas_sm_a'), test.id('sas_sm_e')))
                     from public.customers where company like 'SASA %'), 'the synthetic customers kept their Sales department and owner through the whole chain');

-- tidy
alter table public.department_support_mapping disable trigger department_support_mapping_guard;
alter table public.audit_logs disable trigger audit_logs_protect;
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company like 'SASA %');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company like 'SASA %');
delete from public.department_support_mapping where sales_department_id in (select id from public.departments where slug like 'sas-%');
delete from public.audit_logs where department_id in (select id from public.departments where slug like 'sas-%') or entity_id in (select id from public.customers where company like 'SASA %');
delete from public.notifications where entity_id in (select id from public.customers where company like 'SASA %');
delete from public.customer_activities where customer_id in (select id from public.customers where company like 'SASA %');
delete from public.customers where company like 'SASA %';
delete from auth.users where email like 'sas.%@amuwa.com';
delete from test.users where name like 'sas\_%';
delete from public.teams where department_id in (select id from public.departments where slug like 'sas-%');
delete from public.departments where slug like 'sas-%';
alter table public.audit_logs enable trigger audit_logs_protect;
alter table public.department_support_mapping enable trigger department_support_mapping_guard;
drop function test.sasa(text), test.sasa_told(text, text, text), test.sasa_seen(text), test.sasa_onb(text, text), test.sasa_cust(text, text, text), test.sasa_plain(text);
\echo '=== SUPPORT ALLOCATION ACCESS TESTS PASSED ==='

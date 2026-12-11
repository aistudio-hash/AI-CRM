-- =============================================================================
-- Support allocation, step 3b (migration 20270429000400): tickets, follow-ups, client chat, service set-up and the Support desk follow the assignment.
-- Chained after support_allocation_access_test.sql. Own synthetic departments: sdk-a (Sales, with its own old Support people), sdk-b (the Support department a is
-- mapped to, with a Team Lead), sdk-c (a Support department WITHOUT a Team Lead), sdk-e (a Sales department mapped to sdk-c).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 126. Support allocation: tickets, follow-ups, chat and the desk follow the assigned Support department'
reset role;

create temp table sdk_before as
  select (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments) as depts,
         (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers) as custs,
         (select support_desk_department_wide from public.access_settings where id) as desk_flag;

\i supabase/migrations/20270429000400_support_allocation_desk.sql
\i supabase/migrations/20270429000400_support_allocation_desk.sql

delete from test.users where name like 'sdk\_%';
insert into public.departments (slug, name) values ('sdk-a', 'SDK Alpha'), ('sdk-b', 'SDK Beta'), ('sdk-c', 'SDK Gamma'), ('sdk-e', 'SDK Epsilon') on conflict do nothing;
insert into public.teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from public.departments d where d.slug like 'sdk-%';
insert into public.teams (department_id, name, division) select d.id, 'Sales', 'SALES' from public.departments d where d.slug like 'sdk-%';
select test.create_auth_user('sdk_dh_' || x, 'sdk.dh.' || x || '@amuwa.com', '{"full_name":"SDK DH"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sdk-' || x))) from unnest(array['a', 'b', 'c', 'e']) x;
select test.create_auth_user('sdk_tl_' || x, 'sdk.tl.' || x || '@amuwa.com', '{"full_name":"SDK TL"}',
  jsonb_build_object('provisioned_by', test.id('sdk_dh_' || x), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.team('sdk-' || x, 'Support'))) from unnest(array['a', 'b']) x;
select test.create_auth_user('sdk_tc_' || x, 'sdk.tc.' || x || '@amuwa.com', '{"full_name":"SDK TC"}',
  jsonb_build_object('provisioned_by', test.id('sdk_dh_' || x), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sdk-' || x, 'Support'), 'provisioned_technical_consultant', true)) from unnest(array['a', 'b', 'c']) x;
select test.create_auth_user('sdk_tm_b', 'sdk.tm.b@amuwa.com', '{"full_name":"SDK TM B"}',
  jsonb_build_object('provisioned_by', test.id('sdk_tl_b'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sdk-b', 'Support')));
select test.create_auth_user('sdk_tm_a', 'sdk.tm.a@amuwa.com', '{"full_name":"SDK TM A"}',
  jsonb_build_object('provisioned_by', test.id('sdk_tl_a'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sdk-a', 'Support')));
select test.create_auth_user('sdk_sm_a', 'sdk.sm.a@amuwa.com', '{"full_name":"SDK Seller A"}',
  jsonb_build_object('provisioned_by', test.id('sdk_dh_a'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sdk-a', 'Sales')));
select test.create_auth_user('sdk_sm_e', 'sdk.sm.e@amuwa.com', '{"full_name":"SDK Seller E"}',
  jsonb_build_object('provisioned_by', test.id('sdk_dh_e'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sdk-e', 'Sales')));

-- mappings by the Super Admin
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sdk-a'), test.dept('sdk-b'), 'Alpha is served by Beta Support');
select public.set_support_mapping(test.dept('sdk-e'), test.dept('sdk-c'), 'Epsilon is served by Gamma Support (no Team Lead)');
reset role;
select pg_sleep(0.05);

-- live customers (stage CUSTOMER, confirmed by Accounts, set up); c3 is not mapped to anything (a legacy-style customer of sdk-a)
create or replace function test.sdk_cust(p_company text, p_dept text, p_seller text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, acquired_by, name, company, phone, lifecycle_stage, department_id, team_id, deal_amount, amount_received)
  values (test.id(p_seller), test.id(p_seller), 'Client ' || p_company, 'SDK ' || p_company, '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'CUSTOMER',
          test.dept(p_dept), test.team(p_dept, 'Sales'), 1000, 0) returning id into v_id;
  insert into public.customer_onboarding (customer_id, stage, started_by, sent_to_accounts_at, accounts_confirmed_at, forwarded_to_support_at, items_total, items_saved, items_verified, meta_status, meta_completed_at, onboarding_completed_at)
  values (v_id, 'SETUP', test.id(p_seller), now(), now(), now(), 1, 1, 1, 'COMPLETED', now(), now());
  perform set_config('session_replication_role', 'origin', true);
  return v_id;
end $$;
create temp table sdk_c (k text primary key, id uuid);
grant all on sdk_c to authenticated;
create or replace function test.sdk(p_k text) returns uuid language sql stable as $$ select id from sdk_c where k = p_k $$;
create or replace function test.sdk_seen(p_k text) returns bigint language sql stable as $$ select count(*) from public.customers where id = test.sdk(p_k) $$;
create or replace function test.sdk_tickets(p_k text) returns bigint language sql stable as $$ select count(*) from public.support_tickets where customer_id = test.sdk(p_k) $$;
create or replace function test.sdk_told(p_who text, p_k text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.notifications n where n.recipient_id = test.id(p_who) and n.type = 'TICKET_FROM_CLIENT'
                    and n.entity_id in (select id from public.support_tickets where customer_id = test.sdk(p_k)))
$$;
create or replace function test.sdk_serve(p_k text) returns boolean language sql stable security definer set search_path = '' as $$ select private.can_serve_client(test.sdk(p_k)) $$;
create or replace function test.sdk_setup(p_k text) returns boolean language sql stable security definer set search_path = '' as $$ select private.may_set_service_setup(test.sdk(p_k), 'WHATSAPP_API_BLUE_TICK') $$;
create or replace function test.sdk_ticket_of(p_k text, p_col text) returns text language plpgsql security definer set search_path = '' as $$
declare r text;
begin execute format('select %I::text from public.support_tickets where customer_id = $1 and created_by is null order by created_at desc limit 1', p_col) into r using test.sdk(p_k); return r; end $$;
grant execute on function test.sdk(text), test.sdk_seen(text), test.sdk_tickets(text), test.sdk_told(text, text), test.sdk_serve(text), test.sdk_setup(text), test.sdk_ticket_of(text, text), test.sdk_cust(text, text, text) to authenticated;

insert into sdk_c select 'c1', test.sdk_cust('One', 'sdk-a', 'sdk_sm_a');      -- a -> b, handed to a Team Lead and a Team Member of b
insert into sdk_c select 'c2', test.sdk_cust('Two', 'sdk-e', 'sdk_sm_e');      -- e -> c (no Team Lead there), not handed over yet
insert into sdk_c select 'c3', test.sdk_cust('Three', 'sdk-a', 'sdk_sm_a');    -- a -> b, then the assignment is removed again: a customer served by its own department
select private.route_customer_support(id) from sdk_c;
delete from public.customer_support_assignment_history where customer_id = test.sdk('c3');
delete from public.customer_support_assignments where customer_id = test.sdk('c3');
update public.customer_onboarding set handover_stage = 'TEAM_MEMBER', team_lead_id = test.id('sdk_tl_b'), team_member_id = test.id('sdk_tm_b') where customer_id = test.sdk('c1');
update public.customer_onboarding set handover_stage = 'TEAM_MEMBER', team_lead_id = test.id('sdk_tl_a'), team_member_id = test.id('sdk_tm_a') where customer_id = test.sdk('c3');
select test.check((select count(*) = 2 and bool_and(support_department_id <> sales_department_id) from public.customer_support_assignments where customer_id in (select id from sdk_c)),
                  'two customers are routed to another Support department, one is served by its own');

-- client logins
select test.create_auth_user('sdk_cl_' || k, 'sdk.cl.' || k || '@example.com', '{}'::jsonb, jsonb_build_object('provider', 'email', 'client_customer_id', id)) from sdk_c;
insert into public.customer_client_accounts (customer_id, auth_user_id, email) select id, test.id('sdk_cl_' || k), 'sdk.cl.' || k || '@example.com' from sdk_c;
insert into public.customer_services (customer_id, service_code, setup_status) select id, 'WHATSAPP_API_BLUE_TICK', 'READY' from sdk_c on conflict do nothing;

\echo '   tickets raised by the client are created in the department that serves the customer'
set role authenticated;
select test.login('sdk_cl_c1'); select public.client_create_ticket('Panel does not open', 'The panel does not open for me at all', 'TECHNICAL', null);
select test.login('sdk_cl_c2'); select public.client_create_ticket('Panel does not open', 'The panel does not open for me at all', 'TECHNICAL', null);
select test.login('sdk_cl_c3'); select public.client_create_ticket('Panel does not open', 'The panel does not open for me at all', 'TECHNICAL', null);
reset role;
select test.check(test.sdk_ticket_of('c1', 'department_id') = test.dept('sdk-b')::text, 'a routed customer''s ticket belongs to the serving Support department');
select test.check(test.sdk_ticket_of('c1', 'assignee_id') = test.id('sdk_tm_b')::text and test.sdk_ticket_of('c1', 'team_id') = test.team('sdk-b', 'Support')::text,
                  'it is assigned to the customer''s Relationship Manager, in the serving department''s team');
select test.check(test.sdk_ticket_of('c2', 'department_id') = test.dept('sdk-c')::text and test.sdk_ticket_of('c2', 'team_id') = test.team('sdk-c', 'Support')::text,
                  'a customer routed to a department without a Team Lead gets a ticket in that department and its Support team');
select test.check(test.sdk_ticket_of('c2', 'escalation_level') = 'DH' and test.sdk_ticket_of('c2', 'escalated_to') = test.id('sdk_dh_c')::text,
                  'with nobody assigned and no Team Lead it starts with the serving Department Head');
select test.check(test.sdk_ticket_of('c3', 'department_id') = test.dept('sdk-a')::text, 'a customer served by its own department keeps its ticket there, as before');
select test.check(test.sdk_told('sdk_dh_b', 'c1') and not test.sdk_told('sdk_dh_a', 'c1'), 'the serving Department Head is told of the ticket, the Sales side''s is not');
select test.check(test.sdk_told('sdk_tm_b', 'c1') and test.sdk_told('sdk_tl_b', 'c1') and not test.sdk_told('sdk_tm_a', 'c1') and not test.sdk_told('sdk_tl_a', 'c1'),
                  'the Relationship Manager and Team Lead of the serving department are told, the old Support side is not');
select test.check(test.sdk_told('sdk_dh_c', 'c2') and not test.sdk_told('sdk_dh_e', 'c2'), 'the same for the department without a Team Lead');
select test.check(test.sdk_told('sdk_dh_a', 'c3'), 'and for a customer served by its own department the Department Head is told, as before');

\echo '   who can read the ticket'
set role authenticated;
select test.login('sdk_tm_b'); select test.check(test.sdk_tickets('c1') = 1, 'the Relationship Manager sees it');
select test.login('sdk_tl_b'); select test.check(test.sdk_tickets('c1') = 1, 'the Team Lead of the serving department sees it');
select test.login('sdk_dh_b'); select test.check(test.sdk_tickets('c1') = 1, 'the Department Head of the serving department sees it');
select test.login('sdk_tm_a'); select test.check(test.sdk_tickets('c1') = 0, 'a Team Member of the old Support department does not');
select test.login('sdk_tl_a'); select test.check(test.sdk_tickets('c1') = 0, 'nor its Team Lead');
select test.login('sdk_dh_c'); select test.check(test.sdk_tickets('c1') = 0 and test.sdk_tickets('c2') = 1, 'an unrelated Department Head sees nothing of it, and sees the ticket routed to their own department');
select test.login('sdk_dh_a'); select test.check(test.sdk_tickets('c3') = 1, 'the Department Head of the own department still sees the ticket of a customer it serves itself');
reset role;

\echo '   the Department Head''s view of one customer'' tickets, and staff-created tickets'
set role authenticated;
select test.login('sdk_dh_b'); select test.check(jsonb_array_length(public.head_customer_tickets(test.sdk('c1'))) = 1, 'the serving Department Head can open the customer''s ticket list');
select test.login('sdk_dh_a'); select test.check(jsonb_array_length(public.head_customer_tickets(test.sdk('c1'))) = 1, 'so can the Sales-side Department Head (the customer is still theirs to view)');
select test.login('sdk_dh_c'); select test.must_fail($$select public.head_customer_tickets(test.sdk('c1'))$$, 'an unrelated Department Head cannot', 'Customer not found');
select test.login('sdk_dh_b'); select public.create_support_ticket(test.sdk('c1'), 'Follow up on the panel', 'Please call the client', 'GENERAL', 'MEDIUM', test.id('sdk_tm_b'));
select test.login('sdk_dh_c'); select test.must_fail($$select public.create_support_ticket(test.sdk('c1'), 'Not mine', 'Not my customer', 'GENERAL', 'MEDIUM', null)$$, 'an unrelated Department Head cannot raise a ticket on it', 'Customer not found');
reset role;
select test.check((select count(*) = 1 from public.support_tickets where customer_id = test.sdk('c1') and created_by = test.id('sdk_dh_b') and department_id = test.dept('sdk-b')), 'the staff ticket was raised in the serving department');

\echo '   client activity and service set-up'
set role authenticated;
select test.login('sdk_dh_b'); select test.check(test.sdk_serve('c1') and test.sdk_setup('c1'), 'the serving Department Head can act for the customer');
select test.login('sdk_tc_b'); select test.check(test.sdk_serve('c1') and test.sdk_setup('c1'), 'so can a consultant of the serving department');
select test.login('sdk_tm_b'); select test.check(test.sdk_serve('c1') and test.sdk_setup('c1'), 'and the Relationship Manager');
select test.login('sdk_dh_a'); select test.check(not test.sdk_serve('c1') and not test.sdk_setup('c1'), 'the Sales-side Department Head no longer acts for a customer routed away');
select test.login('sdk_tc_a'); select test.check(not test.sdk_serve('c1') and not test.sdk_setup('c1'), 'nor a consultant of the old Support department');
select test.login('sdk_tc_c'); select test.check(not test.sdk_serve('c1') and not test.sdk_setup('c1'), 'nor an unrelated consultant');
select test.login('sdk_dh_a'); select test.check(test.sdk_serve('c3') and test.sdk_setup('c3'), 'a customer served by its own department behaves as before');
select test.login('sdk_tc_a'); select test.check(test.sdk_serve('c3'), 'including its own consultant');
reset role;

\echo '   the Technical Consultant follow-up is created where the customer is served'
select private.schedule_tc_followup(test.sdk('c1'), 'sdk test');
select private.schedule_tc_followup(test.sdk('c3'), 'sdk test');
select test.check((select f.department_id = test.dept('sdk-b') and f.assigned_to = test.id('sdk_tc_b') from public.tc_followups f where f.customer_id = test.sdk('c1')),
                  'a routed customer''s follow-up belongs to the serving department and its consultant');
select test.check((select f.department_id = test.dept('sdk-a') and f.assigned_to = test.id('sdk_tc_a') from public.tc_followups f where f.customer_id = test.sdk('c3')),
                  'a customer served by its own department gets it there, as before');

\echo '   the Relationship Manager''s chat list'
set role authenticated;
select test.login('sdk_tm_b'); select test.check((select coalesce(jsonb_path_exists(public.chat_my_clients(null), '$[*] ? (@.customerId == $id)', jsonb_build_object('id', test.sdk('c1'))), false)), 'the Relationship Manager of the serving department lists the customer');
select test.login('sdk_tm_a'); select test.check((select coalesce(jsonb_path_exists(public.chat_my_clients(null), '$[*] ? (@.customerId == $id)', jsonb_build_object('id', test.sdk('c3'))), false)), 'a customer served by its own department is listed as before');
select test.check(not (select coalesce(jsonb_path_exists(public.chat_my_clients(null), '$[*] ? (@.customerId == $id)', jsonb_build_object('id', test.sdk('c1'))), false)), 'and the old Support side does not list a routed customer');
reset role;

\echo '   the Support desk (department-wide switch on, only for this test)'
update public.access_settings set support_desk_department_wide = true where id;
set role authenticated;
select test.login('sdk_tc_b'); select test.check(test.sdk_seen('c1') = 1, 'with the desk on, the serving department sees the routed customer');
select test.check((select count(*) >= 1 from jsonb_array_elements(public.desk_tickets() -> 'tickets') t where t ->> 'customer_id' = test.sdk('c1')::text), 'and its ticket on the desk');
select test.check((select coalesce(jsonb_path_exists(public.chat_desk_clients(null), '$[*] ? (@.customerId == $id)', jsonb_build_object('id', test.sdk('c1'))), false)), 'and the client in the desk chat list');
select test.login('sdk_tc_a'); select test.check(test.sdk_seen('c1') = 0, 'the customer''s own Support department no longer sees it on the desk');
select test.check(not exists (select 1 from jsonb_array_elements(public.desk_tickets() -> 'tickets') t where t ->> 'customer_id' = test.sdk('c1')::text), 'nor its ticket');
select test.check(test.sdk_seen('c3') = 1, 'while a customer it serves itself stays on its desk');
select test.login('sdk_tc_c'); select test.check(test.sdk_seen('c1') = 0 and test.sdk_seen('c2') = 1, 'an unrelated department sees only what is assigned to it');
reset role;
update public.access_settings set support_desk_department_wide = (select desk_flag from sdk_before) where id;

\echo '   nothing else changed'
select test.check((select b.depts = (select md5(coalesce(string_agg(concat_ws('|', id, slug, facet_of, facet_division, generates_revenue, unified_sales_support), ';' order by id), '')) from public.departments
                                       where slug not like 'sdk-%') from sdk_before b), 'every department row, the Wabatalk facet included, is identical');
select test.check((select b.custs = (select md5(coalesce(string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id), '')) from public.customers
                                       where coalesce(company, '') not like 'SDK %') from sdk_before b), 'no pre-existing customer changed owner, department, team or stage');
select test.check((select count(*) = 3 and bool_and(department_id in (test.dept('sdk-a'), test.dept('sdk-e')) and owner_id in (test.id('sdk_sm_a'), test.id('sdk_sm_e')))
                     from public.customers where company like 'SDK %'), 'the synthetic customers kept their Sales department and owner');
select test.check((select support_desk_department_wide is not distinct from (select desk_flag from sdk_before) from public.access_settings where id), 'the desk switch is back to what it was');

-- tidy
alter table public.department_support_mapping disable trigger department_support_mapping_guard;
alter table public.audit_logs disable trigger audit_logs_protect;
delete from public.support_ticket_updates where ticket_id in (select id from public.support_tickets where customer_id in (select id from public.customers where company like 'SDK %'));
delete from public.notifications where entity_id in (select id from public.support_tickets where customer_id in (select id from public.customers where company like 'SDK %'))
   or entity_id in (select id from public.customers where company like 'SDK %');
delete from public.support_tickets where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.tc_followups where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.department_support_mapping where sales_department_id in (select id from public.departments where slug like 'sdk-%');
delete from public.audit_logs where department_id in (select id from public.departments where slug like 'sdk-%') or entity_id in (select id from public.customers where company like 'SDK %')
   or entity_id in (select id from public.profiles where email like 'sdk.%@amuwa.com');
delete from public.customer_activities where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.client_notifications where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.customer_client_accounts where customer_id in (select id from public.customers where company like 'SDK %');
delete from public.customers where company like 'SDK %';
delete from auth.users where email like 'sdk.%@amuwa.com' or email like 'sdk.cl.%@example.com';
delete from test.users where name like 'sdk\_%';
delete from public.teams where department_id in (select id from public.departments where slug like 'sdk-%');
delete from public.departments where slug like 'sdk-%';
alter table public.audit_logs enable trigger audit_logs_protect;
alter table public.department_support_mapping enable trigger department_support_mapping_guard;
drop function test.sdk(text), test.sdk_seen(text), test.sdk_tickets(text), test.sdk_told(text, text), test.sdk_serve(text), test.sdk_setup(text), test.sdk_ticket_of(text, text), test.sdk_cust(text, text, text);
\echo '=== SUPPORT ALLOCATION DESK TESTS PASSED ==='

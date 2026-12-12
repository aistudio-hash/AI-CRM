-- =============================================================================
-- Removing a Crocodial connection (migration 20270428000300): only the Super Admin; the connection's name must be typed; refused while
-- it is switched on, once anybody was approved on it, or while a Crocodial lead is linked to a CRM lead through it. A removal deletes the
-- connection's own data only (CRM customers, people, departments, the rollout and other connections are untouched) and is audited first.
-- Uses its own connections (removed at the end). Synthetic data only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: removing a connection'
reset role;
\i supabase/migrations/20270428000300_crocodial_connection_remove.sql
\i supabase/migrations/20270428000300_crocodial_connection_remove.sql

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_RMTEST%';
insert into crocodial_connections (name, credential_ref, enabled) values ('RM Ashwini', 'CROCODIAL_TOKEN_RMTEST_A', true) returning id as c \gset
insert into crocodial_connections (name, credential_ref, enabled) values ('RM Other', 'CROCODIAL_TOKEN_RMTEST_B', false) returning id as other \gset
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('whatsbox'), 'SUPPORT', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled) values (:'c', test.dept('whatsbox'), 'SUPPORT', false);
insert into crocodial_department_links (connection_id, department_id, division, enabled) values (:'other', test.dept('whatsbox'), 'SUPPORT', false);
insert into crocodial_ext_branches (connection_id, external_id, name, status) values (:'c', 9101, 'RM branch', 'active'), (:'other', 9101, 'RM branch', 'active');
insert into crocodial_ext_calls (connection_id, external_id, lead_ext, call_type, call_at, duration_seconds, connected)
values (:'c', 9101, 1, 'outgoing', now(), 30, true), (:'other', 9101, 1, 'outgoing', now(), 30, true);
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status)
values (:'c', 9101, 'rm pending', test.id('tm_a'), test.dept('whatsbox'), 'SUPPORT', 'PENDING');
select count(*) as rollout_before from crocodial_rollout \gset
select count(*) as customers_before from customers \gset

\echo '   who may remove it'
set role authenticated;
select test.login('dh_wab');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwini'), 'a Department Head cannot remove a connection', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwini'), 'nor can a team member', 'FORBIDDEN');
select test.login('sa');
select test.must_fail(format('select croc_connection_remove(%L, %L)', gen_random_uuid(), 'x'), 'an unknown connection is not found', 'NOT_FOUND');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwin'), 'the name must be typed exactly', 'VALIDATION_ERROR');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwini'), 'a connection that is switched on is refused', 'CONFLICT');
reset role;
update crocodial_connections set enabled = false where id = :'c';

\echo '   nothing already counted or linked is lost'
update crocodial_employee_mappings set status = 'APPROVED', approved_at = now(), effective_from = now() where connection_id = :'c';
set role authenticated;
select test.login('sa');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwini'), 'a connection with an approved person is refused', 'CONFLICT');
reset role;
update crocodial_employee_mappings set status = 'REVOKED', ended_at = now() where connection_id = :'c';
set role authenticated;
select test.login('sa');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwini'), 'so is one whose approved person was later revoked (their calls counted)', 'CONFLICT');
reset role;
-- a request refused without ever being approved (REVOKED, never approved) does not block a removal: the removal below runs with it
update crocodial_employee_mappings set approved_at = null, effective_from = null where connection_id = :'c';
set session_replication_role = replica;   -- a fixture row only
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source)
values ('RM Linked lead', 'RM Co', '+919811100001', test.dept('whatsbox'), (select id from teams where department_id = test.dept('whatsbox') order by name limit 1), test.id('tm_a'), 'LEAD', 'NEW', 'WARM', 'Crocodial') returning id as cust \gset
set session_replication_role = origin;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status) values (:'c', 9101, :'cust', 'LINKED');
set role authenticated;
select test.login('sa');
select test.must_fail(format('select croc_connection_remove(%L, %L)', :'c', 'RM Ashwini'), 'a connection with a Crocodial lead linked to a CRM lead is refused', 'CONFLICT');
reset role;
delete from crocodial_crm_lead_links where connection_id = :'c';
select count(*) as customers_before from customers \gset

\echo '   removing it'
set role authenticated;
select test.login('sa');
select test.check(not exists (select 1 from jsonb_array_elements(croc_connection_remove(:'c', '  rm ashwini ') -> 'connections') x where (x ->> 'id')::uuid = :'c'),
  'the Super Admin removes a switched-off connection (name typed, any case; a request never approved does not block it) and the overview no longer lists it');
reset role;
select test.check(not exists (select 1 from crocodial_connections where id = :'c')
                  and not exists (select 1 from crocodial_department_links where connection_id = :'c')
                  and not exists (select 1 from crocodial_ext_branches where connection_id = :'c')
                  and not exists (select 1 from crocodial_ext_calls where connection_id = :'c')
                  and not exists (select 1 from crocodial_employee_mappings where connection_id = :'c'), 'its links, branches, calls and the never-approved request go with it');
select test.check(exists (select 1 from crocodial_connections where id = :'other')
                  and exists (select 1 from crocodial_department_links where connection_id = :'other')
                  and exists (select 1 from crocodial_ext_calls where connection_id = :'other'), 'another connection, even on the same department and branch id, is untouched');
select test.check((select count(*) from crocodial_rollout) = :rollout_before and (select count(*) from customers) = :customers_before
                  and exists (select 1 from customers where id = :'cust'), 'the rollout and CRM customers are untouched');
select test.check((select metadata ->> 'name' = 'RM Ashwini' and (metadata ->> 'calls')::int = 1
                          and (metadata ->> 'departmentLinks')::int = 1 and actor_id = test.id('sa')
                     from audit_logs where action = 'CROCODIAL_CONNECTION_REMOVED' and entity_id = :'c'), 'the removal is audited with who, the name and what was removed');
select test.check(not has_function_privilege('anon', 'public.croc_connection_remove(uuid, text)', 'execute'), 'nobody signed out can call it');
-- the same setting name can be used again: the connection is set up afresh
insert into crocodial_connections (name, credential_ref, enabled) values ('RM Ashwini', 'CROCODIAL_TOKEN_RMTEST_A', false);
select test.check(exists (select 1 from crocodial_connections where name = 'RM Ashwini'), 'the connection can be set up again with the same name and setting');

set session_replication_role = replica;
delete from customers where id = :'cust';
set session_replication_role = origin;
delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_RMTEST%';
\echo '=== CROCODIAL CONNECTION REMOVE TESTS PASSED ==='

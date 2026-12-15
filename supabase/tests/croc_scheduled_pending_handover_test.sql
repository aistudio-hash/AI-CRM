-- =============================================================================
-- Crocodial Scheduled statuses (migration 20270426000200): a change that cannot be booked yet (PENDING_DETAILS, SLOT_UNAVAILABLE) still
-- hands the lead to the department's Business Associate as Demo required, once, with the lead id kept and nothing booked. Not in preview,
-- not with the automation off, not for a Demo Ready change, not past the lead stage. Uses the departments and people of
-- appointo_choose_ba_test.sql (run before this file). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial Scheduled: a change that waits for details still reaches the Business Associate'
reset role;
\i supabase/migrations/20270426000200_croc_scheduled_pending_handover.sql
\i supabase/migrations/20270426000200_croc_scheduled_pending_handover.sql

set session_replication_role = replica;
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'CSP %');
delete from ba_contacts where lead_id in (select id from customers where name like 'CSP %');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CSPTEST';
delete from customers where name like 'CSP %';
set session_replication_role = origin;

insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('CSP Pending', 'Kale Dairy', '+919844400001', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('CSP Slot', 'Joshi Tiles', '+919844400002', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'WARM', 'Crocodial'),
  ('CSP Preview', 'More Agro', '+919844400003', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('CSP Ready', 'Pawar Motors', '+919844400004', test.dept('cba'), test.cba_team(), test.id('cba_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('CSP', 'CROCODIAL_TOKEN_CSPTEST', true, 'Asia/Kolkata');
select id as csp_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CSPTEST' \gset
insert into crocodial_demo_ready_settings (connection_id, mode, statuses, schedule_statuses, activated_at)
values (:'csp_conn', 'ON', '{}', '{"demo ready"}', now() - interval '1 day')
on conflict (connection_id) do update set mode = 'ON', schedule_statuses = '{"demo ready"}', activated_at = excluded.activated_at;
insert into crocodial_status_transitions (connection_id, external_lead_id, to_status, mode, kind, customer_id) values
  (:'csp_conn', 9201, 'demo ready', 'ON', 'SCHEDULED', (select id from customers where name = 'CSP Pending')),
  (:'csp_conn', 9202, 'demo ready', 'ON', 'SCHEDULED', (select id from customers where name = 'CSP Slot')),
  (:'csp_conn', 9203, 'demo ready', 'PREVIEW', 'SCHEDULED', (select id from customers where name = 'CSP Preview')),
  (:'csp_conn', 9204, 'demo ready', 'ON', 'DEMO_READY', (select id from customers where name = 'CSP Ready'));
create or replace function test.csp_contact(p_name text) returns public.ba_contacts language sql stable as $$
  select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

update crocodial_status_transitions set outcome = 'PENDING_DETAILS' where connection_id = :'csp_conn' and external_lead_id = 9201;
select test.check((test.csp_contact('CSP Pending')).demo_status = 'DEMO_REQUIRED', 'details missing: the lead is with a Business Associate as Demo required');
select test.check((test.csp_contact('CSP Pending')).assigned_to in (test.id('cba_ba1'), test.id('cba_ba2'), test.id('cba_ba3')), 'a Business Associate of the lead''s department');
select test.check(not exists (select 1 from ba_demos d where d.contact_id = (test.csp_contact('CSP Pending')).id), 'nothing is booked (not Demo Scheduled)');
select test.check((select count(*) from notifications where type = 'BA_DEMO_REQUIRED' and entity_id = (test.csp_contact('CSP Pending')).id) = 1, 'the Business Associate is told once');
update crocodial_status_transitions set outcome = 'PENDING_DETAILS', attempts = attempts + 1 where connection_id = :'csp_conn' and external_lead_id = 9201;
update crocodial_status_transitions set outcome = 'SLOT_UNAVAILABLE' where connection_id = :'csp_conn' and external_lead_id = 9201;
select test.check((select count(*) from ba_contacts where lead_id = (select id from customers where name = 'CSP Pending')) = 1
  and (select count(*) from notifications where type = 'BA_DEMO_REQUIRED' and entity_id = (test.csp_contact('CSP Pending')).id) = 1,
  'later syncs add no second client and no second notice');

update crocodial_status_transitions set outcome = 'SLOT_UNAVAILABLE' where connection_id = :'csp_conn' and external_lead_id = 9202;
select test.check((test.csp_contact('CSP Slot')).demo_status = 'DEMO_REQUIRED', 'time not free: the lead is with a Business Associate as Demo required');

update crocodial_status_transitions set outcome = 'PENDING_DETAILS' where connection_id = :'csp_conn' and external_lead_id = 9203;
select test.check((test.csp_contact('CSP Preview')).id is null, 'a preview hands nothing over');
update crocodial_status_transitions set outcome = 'NO_BA' where connection_id = :'csp_conn' and external_lead_id = 9204;
select test.check((test.csp_contact('CSP Ready')).id is null, 'a Demo Ready change is left to its own step');

update crocodial_demo_ready_settings set mode = 'OFF' where connection_id = :'csp_conn';
update crocodial_status_transitions set outcome = 'PENDING' where connection_id = :'csp_conn' and external_lead_id = 9202;
delete from ba_contacts where lead_id = (select id from customers where name = 'CSP Slot');
update crocodial_status_transitions set outcome = 'PENDING_DETAILS' where connection_id = :'csp_conn' and external_lead_id = 9202;
select test.check((test.csp_contact('CSP Slot')).id is null, 'with the automation switched off nothing is handed over');
select test.check(not has_function_privilege('authenticated', 'private.tg_croc_scheduled_pending_handover()', 'execute'), 'the trigger function is not callable');

\echo '--- Crocodial Scheduled pending hand-over: all checks passed'

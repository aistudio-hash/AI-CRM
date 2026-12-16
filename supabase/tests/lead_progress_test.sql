-- =============================================================================
-- A lead's call status and lead status follow connected Crocodial calls and demos (migration 20270505000100).
-- Runs after demo_pipeline_test.sql (its people dm_*). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Lead progress from calls and demos'
reset role;
set session_replication_role = replica;
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'LP %');
delete from ba_contacts where lead_id in (select id from customers where name like 'LP %');
delete from crocodial_ext_calls where connection_id in (select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_LPTEST');
delete from crocodial_crm_lead_links where connection_id in (select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_LPTEST');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_LPTEST';
delete from customers where name like 'LP %';
set session_replication_role = origin;

insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('LP', 'CROCODIAL_TOKEN_LPTEST', true, 'Asia/Kolkata');
select id as lp_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_LPTEST' \gset
insert into customers (owner_id, name, company, phone, department_id, team_id, lifecycle_stage, lead_status, call_status, lead_source) values
  (test.id('dm_tc'), 'LP Called', 'Called Co', '+919870100001', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial'),
  (test.id('dm_tc'), 'LP Demo', 'Demo Co', '+919870100002', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial'),
  (test.id('dm_tc'), 'LP Customer', 'Customer Co', '+919870100003', test.dept('dmp'), test.dm_team(), 'CUSTOMER', 'NEW', 'PENDING', 'Crocodial'),
  (test.id('dm_tc'), 'LP Backfill', 'Backfill Co', '+919870100004', test.dept('dmp'), test.dm_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial');
create or replace function test.lp(p_name text) returns public.customers language sql stable security definer set search_path = '' as $$ select * from public.customers where name = p_name $$;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status, last_applied_at)
select :'lp_conn', x.e, (test.lp(x.n)).id, 'LINKED', now() - interval '1 day'
  from (values (7101, 'LP Called'), (7103, 'LP Customer'), (7104, 'LP Backfill')) x(e, n);
update customers set updated_at = now() - interval '1 day' where name in ('LP Called', 'LP Customer', 'LP Backfill');
update crocodial_crm_lead_links set last_applied_at = (select updated_at from customers where name = 'LP Called') where external_lead_id = 7101 and connection_id = :'lp_conn';

\echo '   a connected Crocodial call'
insert into crocodial_ext_calls (connection_id, external_id, lead_ext, call_type, call_at, connected) values (:'lp_conn', 1, 7101, 'outgoing', now(), false);
select test.check((test.lp('LP Called')).call_status = 'PENDING' and (test.lp('LP Called')).lead_status = 'NEW', 'a call that did not connect changes nothing');
update crocodial_ext_calls set connected = true where connection_id = :'lp_conn' and external_id = 1;
select test.check((test.lp('LP Called')).call_status = 'CONTACTED' and (test.lp('LP Called')).lead_status = 'CONTACTED', 'a connected call: call status Contacted, lead status Contacted');
select test.check((test.lp('LP Called')).lead_tag_id = private.lead_tag_seed('CONTACTED'), 'the lead tag follows (the Contacted seed tag)');
select test.check((select k.last_applied_at >= (test.lp('LP Called')).updated_at from crocodial_crm_lead_links k where k.connection_id = :'lp_conn' and k.external_lead_id = 7101),
  'the system write does not count as a CRM edit (later Crocodial statuses still apply)');
insert into crocodial_ext_calls (connection_id, external_id, lead_ext, call_type, call_at, connected) values (:'lp_conn', 3, 7103, 'outgoing', now(), true);
select test.check((test.lp('LP Customer')).call_status = 'PENDING', 'a record past the lead stage is not changed');

\echo '   demos'
update customers set call_status = 'CONTACTED' where name = 'LP Demo';
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, demo_status)
  select id, department_id, team_id, owner_id, test.id('dm_ba_hi'), 'DEMO_REQUIRED' from customers where name = 'LP Demo';
select test.check((test.lp('LP Demo')).call_status = 'INTERESTED' and (test.lp('LP Demo')).lead_status = 'INTERESTED', 'Demo required: call status Interested, lead status Interested');
update customers set call_status = 'NOT_INTERESTED' where name = 'LP Demo';
update ba_contacts set demo_status = 'DEMO_SCHEDULED' where lead_id = (test.lp('LP Demo')).id;
select test.check((test.lp('LP Demo')).call_status = 'NOT_INTERESTED', 'a call status set by a person (Not Interested) is never overwritten');
update ba_contacts set demo_status = 'DEMO_COMPLETED' where lead_id = (test.lp('LP Demo')).id;
select test.check((test.lp('LP Demo')).lead_status = 'READY_TO_BUY' and (test.lp('LP Demo')).lifecycle_stage = 'LEAD', 'Demo Done: lead status Ready to buy, still a lead');
update ba_contacts set demo_status = 'DEMO_SCHEDULED' where lead_id = (test.lp('LP Demo')).id;
select test.check((test.lp('LP Demo')).lead_status = 'READY_TO_BUY', 'never moved back');
select test.check(exists (select 1 from ba_contact_events e join ba_contacts c on c.id = e.contact_id where c.lead_id = (test.lp('LP Demo')).id and e.note like 'Lead updated by the system:%'),
  'a live change is noted on the Business Associate''s timeline');

\echo '   the one-time correction'
set session_replication_role = replica;
insert into crocodial_ext_calls (connection_id, external_id, lead_ext, call_type, call_at, connected) values (:'lp_conn', 4, 7104, 'incoming', now(), true);
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, demo_status)
  select id, department_id, team_id, owner_id, test.id('dm_ba_hi'), 'DEMO_COMPLETED' from customers where name = 'LP Backfill';
set session_replication_role = origin;
select test.check((test.lp('LP Backfill')).call_status = 'PENDING', 'before the correction the old lead still says Pending');
\i supabase/migrations/20270505000100_lead_progress_from_calls_and_demos.sql
select test.check((test.lp('LP Backfill')).call_status = 'INTERESTED' and (test.lp('LP Backfill')).lead_status = 'READY_TO_BUY', 'the correction applies the rules to existing leads');
select test.check(not exists (select 1 from ba_contact_events e join ba_contacts c on c.id = e.contact_id where c.lead_id = (test.lp('LP Backfill')).id),
  'without a timeline note for each contact');
select test.check((test.lp('LP Demo')).call_status = 'NOT_INTERESTED' and (test.lp('LP Customer')).call_status = 'PENDING', 'and it leaves person-set values and customers alone');
\i supabase/migrations/20270505000100_lead_progress_from_calls_and_demos.sql
select test.check((test.lp('LP Backfill')).lead_status = 'READY_TO_BUY', 'running the migration again changes nothing');
\echo '   lead progress: all checks passed'

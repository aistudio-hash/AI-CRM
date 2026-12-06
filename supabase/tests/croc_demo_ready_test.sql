-- =============================================================================
-- Crocodial "Demo Ready" -> Business Associate hand-over (migration 20270413000100; design
-- docs/superpowers/specs/2026-12-06-crocodial-demo-ready-handover-design.md). Built switched off: Off records nothing, Preview records
-- what would happen and changes nothing, On hands over only changes seen after it was switched on. Only real changes INTO a Demo Ready
-- status count (not the backlog, not a letter-case change, not an unchanged re-read). Only a Telecaller's lead that is still a lead;
-- managers of the account only; the processing is the service role's.
-- Own department (cdr) and people; synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 172. Crocodial Demo Ready hand-over'
reset role;
\i supabase/migrations/20270413000100_crocodial_demo_ready_handover.sql
\i supabase/migrations/20270413000100_crocodial_demo_ready_handover.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('cdr', 'CDR Sales') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select test.dept('cdr'), 'CDR Team', 'SALES'::team_division where not exists (select 1 from teams where department_id = test.dept('cdr') and name = 'CDR Team');
create or replace function test.cdr_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'CDR ' || p_name), p_meta);
  end if;
end $$;
select test.cdr_user('cdr_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('cdr'), 'provisioned_head_division', 'SALES'));
select test.cdr_user('cdr_tl', jsonb_build_object('provisioned_by', test.id('cdr_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdr') and name = 'CDR Team')));
select test.cdr_user('cdr_tc', jsonb_build_object('provisioned_by', test.id('cdr_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdr') and name = 'CDR Team')));
select test.cdr_user('cdr_ba', jsonb_build_object('provisioned_by', test.id('cdr_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdr') and name = 'CDR Team')));
select test.cdr_user('cdr_se', jsonb_build_object('provisioned_by', test.id('cdr_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdr') and name = 'CDR Team')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'cdr%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('cdr_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('cdr_ba');
-- a clean slate for a rerun
set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDRTEST';
delete from notifications where recipient_id in (select id from test.users where name like 'cdr%');
delete from ba_contacts where lead_id in (select id from customers where name like 'CDR %');
delete from customers where name like 'CDR %';
delete from telecaller_ba_links where telecaller_id in (select id from test.users where name like 'cdr%');
set session_replication_role = origin;
insert into telecaller_ba_links (telecaller_id, ba_id, department_id, set_by) values (test.id('cdr_tc'), test.id('cdr_ba'), test.dept('cdr'), test.id('cdr_dh'));
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('CDR', 'CROCODIAL_TOKEN_CDRTEST', true, 'Asia/Kolkata');
select id as cdr_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDRTEST' \gset
insert into customers (owner_id, name, phone, lifecycle_stage, lead_status, call_status, lead_source, lead_temperature) values
  (test.id('cdr_tc'), 'CDR One', '+919880000001', 'LEAD', 'NEW', 'PENDING', 'Website', 'HOT'),
  (test.id('cdr_tc'), 'CDR Two', '+919880000002', 'LEAD', 'NEW', 'PENDING', 'Website', 'WARM'),
  (test.id('cdr_se'), 'CDR Seller Lead', '+919880000003', 'LEAD', 'NEW', 'PENDING', 'Website', 'HOT'),
  (test.id('cdr_tc'), 'CDR Paying', '+919880000004', 'CUSTOMER', 'NEW', 'PENDING', 'Website', 'HOT'),
  (test.id('cdr_tc'), 'CDR Later', '+919880000005', 'LEAD', 'NEW', 'PENDING', 'Website', 'HOT');
create or replace function test.cdr_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
grant execute on function test.cdr_lead(text) to authenticated;
-- Crocodial's leads as the sync stored them (the backlog: last changed a week ago), and their links to the CRM leads
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, external_updated_at)
select :'cdr_conn', x.id, x.name, x.phone, x.status, now() - interval '7 days'
  from (values (7001, 'One', '+919880000001', 'Interested'), (7002, 'Two', '+919880000002', 'Interested'), (7003, 'Seller', '+919880000003', 'Interested'),
               (7004, 'Paying', '+919880000004', 'Interested'), (7006, 'Unlinked', '+919880000006', 'Interested'),
               (7009, 'Backlog Demo Ready', '+919880000009', 'Demo Ready')) x(id, name, phone, status);
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status)
select :'cdr_conn', x.e, test.cdr_lead(x.n), 'LINKED'
  from (values (7001, 'CDR One'), (7002, 'CDR Two'), (7003, 'CDR Seller Lead'), (7004, 'CDR Paying'), (7009, 'CDR Later')) x(e, n);
create or replace function test.cdr_status(p_ext bigint, p_status text) returns void language sql security definer set search_path = '' as
  $$ update public.crocodial_ext_leads set status = p_status, external_updated_at = now() where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDRTEST') and external_id = p_ext $$;
create or replace function test.cdr_tr(p_ext bigint) returns public.crocodial_status_transitions language sql stable security definer set search_path = '' as
  $$ select * from public.crocodial_status_transitions where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDRTEST') and external_lead_id = p_ext order by observed_at desc, id desc limit 1 $$;
create or replace function test.cdr_count() returns bigint language sql stable security definer set search_path = '' as
  $$ select count(*) from public.crocodial_status_transitions where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDRTEST') $$;

\echo '   switched off by default: nothing is recorded'
select test.cdr_status(7001, 'Demo Ready');
select test.check(test.cdr_count() = 0, 'with no settings (Off) a change into Demo Ready records nothing');
select test.cdr_status(7001, 'Interested');

\echo '   who may change it'
set role authenticated;
select test.login('cdr_dh');
select test.must_fail(format($$select croc_demo_ready_set(%L, 'PREVIEW', array['Demo Ready'])$$, :'cdr_conn'), 'a Department Head who is not a CEO cannot switch it', 'FORBIDDEN');
select test.must_fail(format($$select croc_demo_ready_get(%L)$$, :'cdr_conn'), 'nor read it', 'FORBIDDEN');
select test.login('cdr_tc');
select test.must_fail(format($$select croc_demo_ready_set(%L, 'ON', array['Demo Ready'])$$, :'cdr_conn'), 'a Telecaller cannot switch it', 'FORBIDDEN');
select test.must_fail(format($$select croc_demo_ready_process(%L, 10)$$, :'cdr_conn'), 'and nobody signed in runs the processing', 'permission denied');
select test.login('sa');
select test.must_fail(format($$select croc_demo_ready_set(%L, 'ON', array[]::text[])$$, :'cdr_conn'), 'On needs at least one status', 'VALIDATION_ERROR');
select test.must_fail(format($$select croc_demo_ready_set(%L, 'MAYBE', array['Demo Ready'])$$, :'cdr_conn'), 'an unknown mode is refused', 'VALIDATION_ERROR');
select test.must_fail(format($$select croc_demo_ready_set(%L, 'PREVIEW', array[repeat('x', 121)])$$, :'cdr_conn'), 'a status is at most 120 characters', 'VALIDATION_ERROR');
select test.check((croc_demo_ready_set(:'cdr_conn', 'PREVIEW', array['  Demo Ready ', 'demo ready', 'Ready for Demo']) -> 'statuses') = '["demo ready", "ready for demo"]'::jsonb,
  'the Super Admin switches Preview on; statuses are kept trimmed, lower case, once');
reset role;
select test.check((select activated_at > now() - interval '1 minute' and updated_by = test.id('sa') from crocodial_demo_ready_settings where connection_id = :'cdr_conn'), 'the switch-on time and who are recorded');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEMO_READY_SET' and entity_id = :'cdr_conn' and metadata ->> 'mode' = 'PREVIEW'), 'the change is audited');

\echo '   what counts as a change into Demo Ready'
select test.check(test.cdr_count() = 0, 'switching it on records nothing (the backlog already in Demo Ready, 7009, is not a change)');
select test.cdr_status(7002, 'Interested');
select test.check(test.cdr_count() = 0, 'an unchanged status records nothing');
select test.cdr_status(7001, 'DEMO READY');
select test.check(test.cdr_count() = 1 and (test.cdr_tr(7001)).from_status = 'Interested' and (test.cdr_tr(7001)).to_status = 'DEMO READY'
  and (test.cdr_tr(7001)).mode = 'PREVIEW' and (test.cdr_tr(7001)).outcome = 'PENDING', 'a change into Demo Ready (any letter case) is recorded, waiting');
select test.cdr_status(7001, 'Demo Ready');
select test.check(test.cdr_count() = 1, 'a letter-case change inside Demo Ready is not a new change');
select test.cdr_status(7009, 'Ready For Demo');
select test.check(test.cdr_count() = 1, 'moving from one Demo Ready status to another is not a new change');
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, external_updated_at) values (:'cdr_conn', 7010, 'Old New Row', '+919880000010', 'Demo Ready', now() - interval '3 days');
select test.check(test.cdr_count() = 1, 'a lead first seen already in Demo Ready, last changed before the switch-on, is backlog');
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, external_updated_at) values (:'cdr_conn', 7011, 'New Row', '+919880000011', 'demo ready', now());
select test.check(test.cdr_count() = 2 and (test.cdr_tr(7011)).from_status is null, 'a lead first seen in Demo Ready, changed after the switch-on, counts');

\echo '   preview: what would happen, no CRM change'
select test.cdr_status(7003, 'Demo Ready');
select test.cdr_status(7004, 'Demo Ready');
select test.cdr_status(7006, 'Demo Ready');
set role service_role;
select croc_demo_ready_process(:'cdr_conn', 50) as r \gset
reset role;
select test.check((:'r'::jsonb ->> 'processed')::int = 3 and (:'r'::jsonb ->> 'waiting')::int = 2, 'three transitions are settled, the two without a CRM lead wait');
select test.check((test.cdr_tr(7001)).outcome = 'PREVIEW' and (test.cdr_tr(7001)).business_associate = test.id('cdr_ba') and (test.cdr_tr(7001)).customer_id = test.cdr_lead('CDR One'),
  'preview: the Telecaller''s lead would go to their Business Associate');
select test.check((test.cdr_tr(7003)).outcome = 'NOT_TELECALLER', 'a lead whose owner is not a Telecaller is not handed over (recorded)');
select test.check((test.cdr_tr(7004)).outcome = 'NOT_A_LEAD', 'a record past the lead stage is not handed over (recorded)');
select test.check((test.cdr_tr(7006)).outcome = 'PENDING' and (test.cdr_tr(7006)).next_attempt_at > now() and (test.cdr_tr(7011)).outcome = 'PENDING', 'with no CRM lead linked yet it waits and is tried again later');
select test.check(not exists (select 1 from ba_contacts where lead_id = test.cdr_lead('CDR One')), 'the preview handed nothing over');

\echo '   on: hand-overs for changes seen after it was switched on'
set role authenticated;
select test.login('sa');
select croc_demo_ready_set(:'cdr_conn', 'ON', array['Demo Ready']);
reset role;
select test.cdr_status(7002, 'Demo Ready');
select test.cdr_status(7001, 'Interested');
select test.cdr_status(7001, 'Demo Ready');
select test.check((test.cdr_tr(7002)).mode = 'ON' and (test.cdr_tr(7001)).mode = 'ON', 'changes after the switch are recorded as On');
set role service_role;
select croc_demo_ready_process(:'cdr_conn', 50) as r2 \gset
reset role;
select test.check((test.cdr_tr(7002)).outcome = 'HANDED_OVER' and (test.cdr_tr(7002)).contact_id is not null and (test.cdr_tr(7002)).business_associate = test.id('cdr_ba'), 'On: the lead is handed over');
select test.check((select demo_status = 'DEMO_REQUIRED' and assigned_to = test.id('cdr_ba') and telecaller_id = test.id('cdr_tc') from ba_contacts where lead_id = test.cdr_lead('CDR Two')),
  'to the Telecaller''s Business Associate, marked Demo required, the Telecaller kept');
select test.check(exists (select 1 from notifications where recipient_id = test.id('cdr_ba')), 'the Business Associate is notified');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEMO_READY_HANDOVER' and entity_id = test.cdr_lead('CDR Two')), 'the automatic hand-over is audited');
select test.check((select count(*) from crocodial_status_transitions where connection_id = :'cdr_conn' and external_lead_id = 7001 and outcome = 'PREVIEW') = 1
  and (test.cdr_tr(7001)).outcome = 'HANDED_OVER', 'the earlier Preview stays a Preview; the change after the switch hands over');
-- running again changes nothing
set role service_role;
select croc_demo_ready_process(:'cdr_conn', 50) as r3 \gset
reset role;
select test.check((select count(*) from ba_contacts where lead_id in (test.cdr_lead('CDR One'), test.cdr_lead('CDR Two'))) = 2, 'processing again makes no second hand-over');
-- Crocodial moves it out and back in: the existing hand-over is kept, the same Business Associate
select test.cdr_status(7002, 'Interested');
select test.check((select assigned_to = test.id('cdr_ba') from ba_contacts where lead_id = test.cdr_lead('CDR Two')), 'moving out of Demo Ready leaves the hand-over as it is');

\echo '   a lead whose CRM link arrives later; the waiting limit'
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status) values (:'cdr_conn', 7011, test.cdr_lead('CDR Later'), 'LINKED')
  on conflict (connection_id, external_lead_id) do update set customer_id = excluded.customer_id, status = 'LINKED';
update crocodial_status_transitions set next_attempt_at = now() - interval '1 second' where connection_id = :'cdr_conn' and external_lead_id in (7006, 7011);
update crocodial_status_transitions set observed_at = now() - interval '4 days' where connection_id = :'cdr_conn' and external_lead_id = 7006;
set role service_role;
select croc_demo_ready_process(:'cdr_conn', 50);
reset role;
select test.check((test.cdr_tr(7011)).outcome = 'PREVIEW', 'a transition seen in Preview stays a Preview when its link arrives after the switch to On');
select test.check((test.cdr_tr(7006)).outcome = 'NO_CRM_LEAD', 'after 3 days without a CRM lead it is closed as No CRM lead');

\echo '   switched off before it was acted on'
select test.cdr_status(7001, 'Interested');
select test.cdr_status(7001, 'Demo Ready');
set role authenticated;
select test.login('sa');
select croc_demo_ready_set(:'cdr_conn', 'OFF', array['Demo Ready']);
reset role;
set role service_role;
select croc_demo_ready_process(:'cdr_conn', 50);
reset role;
select test.check((test.cdr_tr(7001)).outcome = 'SWITCHED_OFF', 'switched off before processing: nothing is done, and it says so');
select test.cdr_status(7001, 'Interested');
select test.cdr_status(7001, 'Demo Ready');
select test.check((test.cdr_tr(7001)).outcome = 'SWITCHED_OFF', 'and while Off nothing new is recorded');

\echo '   the monitor'
set role authenticated;
select test.login('sa');
select croc_demo_ready_get(:'cdr_conn') as g \gset
reset role;
select test.check((:'g'::jsonb ->> 'mode') = 'OFF' and jsonb_array_length(:'g'::jsonb -> 'recent') >= 8 and (:'g'::jsonb -> 'counts' ->> 'HANDED_OVER')::int >= 2
  and (:'g'::jsonb -> 'statusesSeen') ? 'demo ready', 'the monitor shows the mode, the counts, the latest transitions and the statuses seen');
select test.check((select bool_and(r ? 'leadName') from jsonb_array_elements(:'g'::jsonb -> 'recent') r), 'each transition names the lead');

\echo '   the tables are not open to the browser'
select test.check(not has_table_privilege('authenticated', 'public.crocodial_status_transitions', 'select') and not has_table_privilege('authenticated', 'public.crocodial_demo_ready_settings', 'select'),
  'no direct access to the settings or the transitions');

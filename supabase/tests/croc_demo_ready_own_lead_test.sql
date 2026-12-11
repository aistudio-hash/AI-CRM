-- =============================================================================
-- Demo Ready → a Business Associate's own lead (migration 20270422000100): when the hand-over is On, a lead owned by an active Business
-- Associate that moves into Demo Ready goes on their Demos board marked Demo required (one contact, one notification, audited); Preview
-- changes nothing; a lead already with another Business Associate asks that one; an open demo is not overwritten; a lead owned by anyone
-- else is still not acted on; a Telecaller's lead is still handed over as before. Own department (cdo) and people; safe to run again.
-- Runs after croc_demo_ready_test.sql (which re-runs 20270413000100: this file puts back the current definitions).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 172b. Crocodial Demo Ready: a Business Associate''s own lead'
reset role;
\i supabase/migrations/20270422000100_demo_ready_ba_own_lead.sql
\i supabase/migrations/20270422000100_demo_ready_ba_own_lead.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('cdo', 'CDO Sales') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select test.dept('cdo'), 'CDO Team', 'SALES'::team_division where not exists (select 1 from teams where department_id = test.dept('cdo') and name = 'CDO Team');
create or replace function test.cdo_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'CDO ' || p_name), p_meta);
  end if;
end $$;
select test.cdo_user('cdo_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('cdo'), 'provisioned_head_division', 'SALES'));
select test.cdo_user('cdo_tl', jsonb_build_object('provisioned_by', test.id('cdo_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdo') and name = 'CDO Team')));
select test.cdo_user('cdo_tc', jsonb_build_object('provisioned_by', test.id('cdo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdo') and name = 'CDO Team')));
select test.cdo_user('cdo_ba', jsonb_build_object('provisioned_by', test.id('cdo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdo') and name = 'CDO Team')));
select test.cdo_user('cdo_ba2', jsonb_build_object('provisioned_by', test.id('cdo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdo') and name = 'CDO Team')));
select test.cdo_user('cdo_se', jsonb_build_object('provisioned_by', test.id('cdo_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select id from teams where department_id = test.dept('cdo') and name = 'CDO Team')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'cdo%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('cdo_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('cdo_ba'), test.id('cdo_ba2'));
update profiles set sales_sub_role = null where id = test.id('cdo_se');
-- a clean slate for a rerun
set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDOTEST';
delete from notifications where recipient_id in (select id from test.users where name like 'cdo%');
delete from ba_contacts where lead_id in (select id from customers where name like 'CDO %');
delete from customers where name like 'CDO %';
delete from telecaller_ba_links where telecaller_id in (select id from test.users where name like 'cdo%');
set session_replication_role = origin;
insert into telecaller_ba_links (telecaller_id, ba_id, department_id, set_by) values (test.id('cdo_tc'), test.id('cdo_ba2'), test.dept('cdo'), test.id('cdo_dh'));
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('CDO', 'CROCODIAL_TOKEN_CDOTEST', true, 'Asia/Kolkata');
select id as cdo_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDOTEST' \gset
insert into customers (owner_id, name, phone, lifecycle_stage, lead_status, call_status, lead_source, lead_temperature) values
  (test.id('cdo_ba'), 'CDO Own', '+919890000001', 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('cdo_ba'), 'CDO Own Held', '+919890000002', 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'WARM'),
  (test.id('cdo_ba'), 'CDO Own Preview', '+919890000003', 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('cdo_se'), 'CDO Seller', '+919890000004', 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('cdo_tc'), 'CDO Called', '+919890000005', 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT');
create or replace function test.cdo_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
grant execute on function test.cdo_lead(text) to authenticated;
-- 'CDO Own Held' is already with the other Business Associate (an earlier hand-over)
insert into ba_contacts (lead_id, department_id, team_id, assigned_to, assigned_by)
  select test.cdo_lead('CDO Own Held'), test.dept('cdo'), p.team_id, p.id, p.id from profiles p where p.id = test.id('cdo_ba2');
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, external_updated_at)
select :'cdo_conn', x.id, x.name, x.phone, 'Interested', now() - interval '7 days'
  from (values (8001, 'Own', '+919890000001'), (8002, 'Own Held', '+919890000002'), (8003, 'Own Preview', '+919890000003'),
               (8004, 'Seller', '+919890000004'), (8005, 'Called', '+919890000005')) x(id, name, phone);
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status)
select :'cdo_conn', x.e, test.cdo_lead(x.n), 'LINKED'
  from (values (8001, 'CDO Own'), (8002, 'CDO Own Held'), (8003, 'CDO Own Preview'), (8004, 'CDO Seller'), (8005, 'CDO Called')) x(e, n);
create or replace function test.cdo_status(p_ext bigint, p_status text) returns void language sql security definer set search_path = '' as
  $$ update public.crocodial_ext_leads set status = p_status, external_updated_at = now() where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDOTEST') and external_id = p_ext $$;
create or replace function test.cdo_tr(p_ext bigint) returns public.crocodial_status_transitions language sql stable security definer set search_path = '' as
  $$ select * from public.crocodial_status_transitions where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDOTEST') and external_lead_id = p_ext order by observed_at desc, id desc limit 1 $$;
create or replace function test.cdo_notes(p_who text) returns integer language sql stable security definer set search_path = '' as
  $$ select count(*)::int from public.notifications where recipient_id = test.id(p_who) and type = 'BA_DEMO_REQUIRED' $$;

\echo '   preview: says what would happen, changes nothing'
set role authenticated;
select test.login('sa');
select croc_demo_ready_set(:'cdo_conn', 'PREVIEW', array['Demo Ready']);
reset role;
select test.cdo_status(8003, 'Demo Ready');
set role service_role;
select croc_demo_ready_process(:'cdo_conn', 50) as p1 \gset
reset role;
select test.check((test.cdo_tr(8003)).outcome = 'PREVIEW' and (test.cdo_tr(8003)).business_associate = test.id('cdo_ba')
                  and (test.cdo_tr(8003)).detail like '%own lead: would mark Demo required on their Demos board%',
  'preview: a Business Associate''s own lead would go on their own Demos board');
select test.check(not exists (select 1 from ba_contacts where lead_id = test.cdo_lead('CDO Own Preview')) and test.cdo_notes('cdo_ba') = 0, 'preview: nothing created, nobody notified');

\echo '   on: the Business Associate''s own lead goes on their Demos board'
set role authenticated;
select test.login('sa');
select croc_demo_ready_set(:'cdo_conn', 'ON', array['Demo Ready']);
reset role;
select test.cdo_status(8001, 'Demo Ready');
select test.cdo_status(8002, 'Demo Ready');
select test.cdo_status(8004, 'Demo Ready');
select test.cdo_status(8005, 'Demo Ready');
set role service_role;
select croc_demo_ready_process(:'cdo_conn', 50) as p2 \gset
reset role;
select test.check((:'p2'::jsonb ->> 'ownLead')::int = 2 and (:'p2'::jsonb ->> 'handedOver')::int = 1, 'the run reports two own leads and one hand-over');
select test.check((test.cdo_tr(8001)).outcome = 'OWN_LEAD' and (test.cdo_tr(8001)).business_associate = test.id('cdo_ba') and (test.cdo_tr(8001)).contact_id is not null,
  'On: the lead is recorded as the Business Associate''s own lead');
select test.check((select demo_status = 'DEMO_REQUIRED' and assigned_to = test.id('cdo_ba') and telecaller_id is null from ba_contacts where lead_id = test.cdo_lead('CDO Own')),
  'it is on their own Demos board, Demo required, with no Telecaller');
select test.check((select owner_id = test.id('cdo_ba') from customers where name = 'CDO Own'), 'the lead still belongs to them (nothing handed to anyone else)');
select test.check(test.cdo_notes('cdo_ba') = 1, 'the Business Associate is notified once');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEMO_READY_OWN_LEAD' and entity_id = test.cdo_lead('CDO Own')), 'it is audited');
set role authenticated;
select test.login('cdo_ba');
select test.check(exists (select 1 from jsonb_array_elements(ba_assigned_leads() -> 'items') i where i ->> 'clientName' = 'CDO Own' and i ->> 'demoStatus' = 'DEMO_REQUIRED'),
  'the Business Associate sees it in their list, Demo required');
select test.login('cdo_tc');
select test.must_fail($$select ba_assigned_leads()$$, 'a Telecaller cannot read a Business Associate''s list');
reset role;

\echo '   a lead already with another Business Associate asks that one'
select test.check((test.cdo_tr(8002)).outcome = 'OWN_LEAD' and (test.cdo_tr(8002)).business_associate = test.id('cdo_ba2')
                  and (select demo_status = 'DEMO_REQUIRED' and assigned_to = test.id('cdo_ba2') from ba_contacts where lead_id = test.cdo_lead('CDO Own Held'))
                  and (select count(*) from notifications where recipient_id = test.id('cdo_ba2') and type = 'BA_DEMO_REQUIRED' and body like 'CDO Own Held %') = 1,
  'the existing contact is kept and its Business Associate is asked and notified');

\echo '   anyone else, and a Telecaller''s lead (unchanged)'
select test.check((test.cdo_tr(8004)).outcome = 'NOT_TELECALLER' and (test.cdo_tr(8004)).detail like '%neither a Telecaller nor a Business Associate%'
                  and not exists (select 1 from ba_contacts where lead_id = test.cdo_lead('CDO Seller')),
  'a lead owned by a Sales member with no Sales role is still not acted on, with the reason');
select test.check((test.cdo_tr(8005)).outcome = 'HANDED_OVER'
                  and (select assigned_to = test.id('cdo_ba2') and telecaller_id = test.id('cdo_tc') and demo_status = 'DEMO_REQUIRED' from ba_contacts where lead_id = test.cdo_lead('CDO Called')),
  'a Telecaller''s lead is handed to their Business Associate as before');

\echo '   again, and out and back in'
set role service_role;
select croc_demo_ready_process(:'cdo_conn', 50) as p3 \gset
reset role;
select test.check((select count(*) from ba_contacts where lead_id = test.cdo_lead('CDO Own')) = 1 and test.cdo_notes('cdo_ba') = 1, 'processing again: one contact, one notification');
select test.cdo_status(8001, 'Interested');
select test.cdo_status(8001, 'Demo Ready');
set role service_role;
select croc_demo_ready_process(:'cdo_conn', 50) as p4 \gset
reset role;
select test.check((test.cdo_tr(8001)).outcome = 'OWN_LEAD' and (test.cdo_tr(8001)).detail like '%already has an open demo%' and test.cdo_notes('cdo_ba') = 1,
  'back into Demo Ready while the demo request is still open: recorded, nothing overwritten, no second notification');
-- once that demo is over, a new change into Demo Ready asks again
update ba_contacts set demo_status = 'DEMO_COMPLETED' where lead_id = test.cdo_lead('CDO Own');
select test.cdo_status(8001, 'Interested');
select test.cdo_status(8001, 'Demo Ready');
set role service_role;
select croc_demo_ready_process(:'cdo_conn', 50) as p5 \gset
reset role;
select test.check((select demo_status = 'DEMO_REQUIRED' from ba_contacts where lead_id = test.cdo_lead('CDO Own')) and test.cdo_notes('cdo_ba') = 2,
  'after the last demo is over, a new change asks for a demo again');

\echo '   an inactive Business Associate'
update profiles set status = 'SUSPENDED' where id = test.id('cdo_ba');
update ba_contacts set demo_status = 'DEMO_COMPLETED' where lead_id = test.cdo_lead('CDO Own');
select test.cdo_status(8001, 'Interested');
select test.cdo_status(8001, 'Demo Ready');
set role service_role;
select croc_demo_ready_process(:'cdo_conn', 50) as p6 \gset
reset role;
select test.check((test.cdo_tr(8001)).outcome = 'NOT_TELECALLER' and (select demo_status = 'DEMO_COMPLETED' from ba_contacts where lead_id = test.cdo_lead('CDO Own')),
  'a suspended Business Associate''s lead is not acted on');
update profiles set status = 'ACTIVE' where id = test.id('cdo_ba');

\echo '   not open to the browser'
set role authenticated;
select test.login('cdo_ba');
select test.must_fail($$select private.ba_own_lead_demo_required(test.cdo_lead('CDO Own'))$$, 'a signed-in person cannot call the helper', 'permission denied');
select test.must_fail($$select croc_demo_ready_process(test.id('sa'), 10)$$, 'nor the processing', 'permission denied');
reset role;

set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CDOTEST';
set session_replication_role = origin;
\echo '=== CROCODIAL DEMO READY OWN LEAD TESTS PASSED ==='

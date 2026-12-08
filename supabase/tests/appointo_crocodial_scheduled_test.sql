-- =============================================================================
-- Appointo V1: a Crocodial "Scheduled" disposition books the demo automatically (migration 20270422000200; design
-- docs/superpowers/specs/2026-12-08-appointo-design.md, "Crocodial Scheduled disposition"). Off by default; managers only; the linked CRM
-- lead (never a new one); the time, product and language Crocodial and the CRM hold, never an invented time; booked through demo_book as
-- the lead's Telecaller with the hybrid allocation; Pending scheduling details; the requested time not free -> alternatives, no booking;
-- repeated syncs and retries book once; ownership unchanged; the three dashboards and the notifications; the service role only.
-- Own department (csd) and people; synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo: Crocodial Scheduled disposition books the demo'
reset role;
\i supabase/migrations/20270413000100_crocodial_demo_ready_handover.sql
\i supabase/migrations/20270419000100_demo_allocation_and_ba_availability.sql
\i supabase/migrations/20270422000100_appointo_hybrid_allocation.sql
\i supabase/migrations/20270422000200_appointo_crocodial_scheduled.sql
\i supabase/migrations/20270422000200_appointo_crocodial_scheduled.sql
-- the snapshot above recreated the 8-argument demo_book next to Appointo's 9-argument one
drop function if exists public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text);
grant usage on schema test to service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('csd', 'CSD Sales') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select test.dept('csd'), 'Sales', 'SALES'::team_division where not exists (select 1 from teams where department_id = test.dept('csd') and name = 'Sales');
create or replace function test.csd_team() returns uuid language sql stable as $$ select id from public.teams where department_id = test.dept('csd') and name = 'Sales' $$;
create or replace function test.csd_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'CSD ' || p_name), p_meta);
  end if;
end $$;
select test.csd_user('csd_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('csd'), 'provisioned_head_division', 'SALES'));
select test.csd_user('csd_tl', jsonb_build_object('provisioned_by', test.id('csd_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.csd_team()));
select test.csd_user('csd_tc', jsonb_build_object('provisioned_by', test.id('csd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.csd_team()));
select test.csd_user('csd_tc2', jsonb_build_object('provisioned_by', test.id('csd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.csd_team()));
select test.csd_user('csd_se', jsonb_build_object('provisioned_by', test.id('csd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.csd_team()));
select test.csd_user('csd_ba', jsonb_build_object('provisioned_by', test.id('csd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.csd_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'csd%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('csd_tc'), test.id('csd_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('csd_ba');

-- a clean slate for a rerun
set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CSDTEST';
delete from demo_allocations where lead_id in (select id from customers where name like 'CSD %');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'CSD %');
delete from meetings where host_id = test.id('csd_ba');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'CSD %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'CSD %');
delete from ba_contacts where lead_id in (select id from customers where name like 'CSD %');
delete from customer_services where customer_id in (select id from customers where name like 'CSD %');
delete from customers where name like 'CSD %';
delete from ba_availability_blocks where ba_id = test.id('csd_ba');
delete from notifications where recipient_id in (select id from test.users where name like 'csd%');
set session_replication_role = origin;

select code as csd_svc, name as csd_svc_name from crm_services where is_active order by sort_order limit 1 \gset
insert into ba_product_skills (ba_id, service_code, active) values (test.id('csd_ba'), :'csd_svc', true) on conflict (ba_id, service_code) do update set active = true;
insert into staff_locale (profile_id, languages, timezone) values (test.id('csd_ba'), '[{"code":"hi","level":"NATIVE"},{"code":"en","level":"FLUENT"}]', 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) values (test.id('csd_ba'), 6, 0) on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;

-- a working day 2 or more days ahead (Mon-Sat, no holiday) at a time in Asia/Kolkata
create or replace function test.csd_at(p_hhmm text, p_n integer default 0) returns timestamptz language sql stable as $$
  select (d::date::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' from generate_series(current_date + 2, current_date + 30, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset p_n limit 1 $$;

insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('CSD', 'CROCODIAL_TOKEN_CSDTEST', true, 'Asia/Kolkata');
select id as csd_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CSDTEST' \gset
insert into customers (owner_id, name, company, phone, department_id, team_id, lifecycle_stage, lead_status, call_status, lead_source, lead_temperature) values
  (test.id('csd_tc'), 'CSD Ready', 'Ready Traders', '+919870000001', test.dept('csd'), test.csd_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('csd_tc'), 'CSD Missing', 'Missing Traders', '+919870000002', test.dept('csd'), test.csd_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('csd_tc'), 'CSD Busy', 'Busy Traders', '+919870000003', test.dept('csd'), test.csd_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('csd_se'), 'CSD Seller', 'Seller Traders', '+919870000004', test.dept('csd'), test.csd_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('csd_tc'), 'CSD Preview', 'Preview Traders', '+919870000005', test.dept('csd'), test.csd_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT'),
  (test.id('csd_tc'), 'CSD Ready Demo', 'Demo Ready Traders', '+919870000006', test.dept('csd'), test.csd_team(), 'LEAD', 'NEW', 'PENDING', 'Crocodial', 'HOT');
create or replace function test.csd_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
grant execute on function test.csd_lead(text) to authenticated, service_role;
-- the Crocodial leads (last changed a week ago), with the product written in Crocodial, linked to the CRM leads
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, products, external_updated_at)
select :'csd_conn', x.id, x.name, x.phone, 'Interested', x.products, now() - interval '7 days'
  from (values (8001, 'Ready', '+919870000001', :'csd_svc_name'), (8002, 'Missing', '+919870000002', null), (8003, 'Busy', '+919870000003', lower(:'csd_svc')),
               (8004, 'Seller', '+919870000004', :'csd_svc_name'), (8005, 'Preview', '+919870000005', :'csd_svc_name'),
               (8006, 'Ready Demo', '+919870000006', :'csd_svc_name'), (8007, 'Unlinked', '+919870000007', :'csd_svc_name')) x(id, name, phone, products);
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status)
select :'csd_conn', x.e, test.csd_lead(x.n), 'LINKED'
  from (values (8001, 'CSD Ready'), (8002, 'CSD Missing'), (8003, 'CSD Busy'), (8004, 'CSD Seller'), (8005, 'CSD Preview'), (8006, 'CSD Ready Demo')) x(e, n);
-- the Telecaller's follow-up for the appointment, as Crocodial stores it (Ready at 11:00, Busy at 12:00 of the first working day)
insert into crocodial_ext_followups (connection_id, external_id, lead_ext, scheduled_at, done, external_created_at, external_updated_at)
values (:'csd_conn', 9801, 8001, test.csd_at('11:00'), false, now(), now()), (:'csd_conn', 9803, 8003, test.csd_at('12:00'), false, now(), now()),
       (:'csd_conn', 9804, 8004, test.csd_at('15:00'), false, now(), now()), (:'csd_conn', 9805, 8005, test.csd_at('16:00'), false, now(), now());
create or replace function test.csd_status(p_ext bigint, p_status text) returns void language sql security definer set search_path = '' as
  $$ update public.crocodial_ext_leads set status = p_status, external_updated_at = now() where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CSDTEST') and external_id = p_ext $$;
create or replace function test.csd_tr(p_ext bigint) returns public.crocodial_status_transitions language sql stable security definer set search_path = '' as
  $$ select * from public.crocodial_status_transitions where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_CSDTEST') and external_lead_id = p_ext order by id desc limit 1 $$;
create or replace function test.csd_demos(p_lead text) returns bigint language sql stable security definer set search_path = '' as
  $$ select count(*) from public.ba_demos d join public.ba_contacts k on k.id = d.contact_id join public.customers l on l.id = k.lead_id where l.name = p_lead $$;
grant usage on schema test to service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
create temp table csd (k text primary key, v jsonb);
grant all on csd to authenticated, service_role;

\echo '   off by default; only the account''s managers choose the Scheduled statuses'
select test.csd_status(8001, 'Scheduled');
select test.check(test.csd_tr(8001) is null, 'with no settings (Off) a change into Scheduled records nothing');
select test.csd_status(8001, 'Interested');
set role authenticated;
select test.login('csd_dh');
select test.must_fail(format($$select croc_demo_ready_schedule_set(%L, array['Scheduled'])$$, :'csd_conn'), 'a Department Head who is not a CEO cannot set the Scheduled statuses', 'FORBIDDEN');
select test.login('csd_tc');
select test.must_fail(format($$select croc_demo_ready_schedule_set(%L, array['Scheduled'])$$, :'csd_conn'), 'nor a Telecaller', 'FORBIDDEN');
select test.must_fail(format($$select croc_schedule_prepare(%L, 10)$$, :'csd_conn'), 'a signed-in person cannot run the booking step', 'permission denied');
select test.must_fail($$select croc_schedule_book(1, '{}'::jsonb)$$, 'nor book a request', 'permission denied');
select test.login('sa');
select croc_demo_ready_set(:'csd_conn', 'ON', array['Demo Ready']);
select test.must_fail(format($$select croc_demo_ready_schedule_set(%L, array['Demo Ready'])$$, :'csd_conn'), 'a status cannot mean both Demo Ready and Scheduled', 'both');
select test.check((croc_demo_ready_schedule_set(:'csd_conn', array['  Scheduled ', 'scheduled']) -> 'scheduleStatuses') = '["scheduled"]'::jsonb, 'the Scheduled statuses are kept trimmed and in lower case, once');
reset role;

\echo '   a Scheduled disposition with every detail: booked automatically as the Telecaller, with the hybrid allocation'
select test.csd_status(8001, 'Scheduled');
select test.csd_status(8006, 'Demo Ready');
select test.check((test.csd_tr(8001)).kind = 'SCHEDULED' and (test.csd_tr(8001)).outcome = 'PENDING' and (test.csd_tr(8006)).kind = 'DEMO_READY',
  'the change into Scheduled is recorded as SCHEDULED; Demo Ready stays Demo Ready');
set role service_role;
insert into csd select 'prep1', croc_schedule_prepare(:'csd_conn', 50);
reset role;
select test.check(jsonb_array_length((select v -> 'ready' from csd where k = 'prep1')) = 1
                  and (select v -> 'ready' -> 0 ->> 'leadId' from csd where k = 'prep1') = test.csd_lead('CSD Ready')::text
                  and (select v -> 'ready' -> 0 -> 'candidates' from csd where k = 'prep1') = jsonb_build_array(test.id('csd_ba')),
  'prepare returns the linked CRM lead, ready, with its eligible Business Associates (for their calendars)');
select test.check((test.csd_tr(8006)).outcome = 'PENDING', 'the booking step leaves a Demo Ready change to the Demo Ready step');
set role service_role;
insert into csd select 'book1', croc_schedule_book((test.csd_tr(8001)).id, '{}'::jsonb);
reset role;
select test.check((select v ->> 'outcome' from csd where k = 'book1') = 'BOOKED' and (test.csd_tr(8001)).demo_id is not null, 'the demo is booked, with no step in the CRM');
select test.check((select d.starts_at = test.csd_at('11:00') and d.assigned_to = test.id('csd_ba') and d.booked_by = test.id('csd_tc') and d.service_code = :'csd_svc'
                          and d.idempotency_key = 'croc-sched-' || (test.csd_tr(8001)).id and d.interpreter_id is null
                     from ba_demos d where d.id = (test.csd_tr(8001)).demo_id),
  'at the time Crocodial holds, for the product written there, presented by the eligible BA, booked by the lead''s Telecaller (the requested time, not one invented)');
select test.check((select owner_id from customers where name = 'CSD Ready') = test.id('csd_tc')
                  and (select assigned_to from ba_contacts where lead_id = test.csd_lead('CSD Ready')) = test.id('csd_ba'),
  'the lead stays the Telecaller''s; the client''s Business Associate is the presenter of its first demo (the hand-over rule)');
select test.check(exists (select 1 from meetings where source_type = 'ba_demo' and source_id = (test.csd_tr(8001)).demo_id and host_id = test.id('csd_ba')),
  'the demo is on the BA''s calendar (the existing meeting, where the Google Meet link is made)');
select test.check(exists (select 1 from notifications where recipient_id = test.id('csd_ba') and type = 'BA_DEMO_BOOKED')
                  and exists (select 1 from notifications where recipient_id = test.id('csd_tc') and type = 'DEMO_AUTO_BOOKED'),
  'the Business Associate and the Telecaller are notified');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_SCHEDULED_BOOKED' and entity_id = (test.csd_tr(8001)).demo_id), 'the automatic booking is audited');
set role authenticated;
select test.login('csd_tc');
select test.check((select count(*) from jsonb_array_elements(telecaller_demos_list(null, 'Ready Traders', 1, 20) -> 'items') i where i -> 'demo' ->> 'id' = (test.csd_tr(8001)).demo_id::text) = 1,
  'the Telecaller sees it in My appointments');
select test.login('csd_ba');
select test.check(exists (select 1 from jsonb_array_elements(ba_demos_list()) x where x ->> 'id' = (test.csd_tr(8001)).demo_id::text), 'the Business Associate sees it in Appointo');
reset role;
select test.check((select count(*) from demo_allocations a where a.lead_id = test.csd_lead('CSD Ready')) = 1, 'the allocation is recorded once');

\echo '   repeated syncs and retries never book twice'
set role service_role;
insert into csd select 'again', croc_schedule_book((test.csd_tr(8001)).id, '{}'::jsonb);
reset role;
select test.check((select (v ->> 'repeated')::boolean from csd where k = 'again') and test.csd_demos('CSD Ready') = 1, 'booking the same request again returns its result and books nothing');
select test.csd_status(8001, 'Interested');
select test.csd_status(8001, 'Scheduled');
set role service_role;
select croc_schedule_prepare(:'csd_conn', 50);
reset role;
select test.check((test.csd_tr(8001)).outcome = 'ALREADY_BOOKED' and test.csd_demos('CSD Ready') = 1, 'Scheduled again while the demo is coming up: nothing more is booked');

\echo '   missing details: Pending scheduling details, never an invented time'
select test.csd_status(8002, 'Scheduled');
set role service_role;
insert into csd select 'prep2', croc_schedule_prepare(:'csd_conn', 50);
reset role;
select test.check((test.csd_tr(8002)).outcome = 'PENDING_DETAILS' and (test.csd_tr(8002)).details -> 'missing' = '["TIME", "PRODUCT"]'::jsonb and test.csd_demos('CSD Missing') = 0,
  'no time and no product: pending scheduling details, nothing booked');
select test.check((select count(*) from notifications where recipient_id = test.id('csd_tc') and type = 'DEMO_SCHEDULING_DETAILS' and entity_id = test.csd_lead('CSD Missing')) = 1,
  'the Telecaller is told what is missing');
set role authenticated;
select test.login('csd_tc');
select test.check((select count(*) from jsonb_array_elements(croc_schedule_requests_mine()) x where x ->> 'leadId' = test.csd_lead('CSD Missing')::text and x ->> 'outcome' = 'PENDING_DETAILS') = 1,
  'it is in the Telecaller''s list to complete');
select test.login('csd_tc2');
select test.check(jsonb_array_length(croc_schedule_requests_mine()) = 0, 'another Telecaller does not see it');
reset role;
-- the Telecaller sets the follow-up and the product in Crocodial; a later sync completes the booking (the notice is not repeated)
insert into crocodial_ext_followups (connection_id, external_id, lead_ext, scheduled_at, done, external_created_at, external_updated_at)
values (:'csd_conn', 9802, 8002, test.csd_at('14:00'), false, now(), now());
update crocodial_ext_leads set products = :'csd_svc_name' where connection_id = :'csd_conn' and external_id = 8002;
update crocodial_status_transitions set next_attempt_at = now() where id = (test.csd_tr(8002)).id;
set role service_role;
select croc_schedule_book(((x ->> 'id')::bigint), '{}'::jsonb) from jsonb_array_elements(croc_schedule_prepare(:'csd_conn', 50) -> 'ready') x;
reset role;
select test.check((test.csd_tr(8002)).outcome = 'BOOKED' and test.csd_demos('CSD Missing') = 1
                  and (select starts_at from ba_demos where id = (test.csd_tr(8002)).demo_id) = test.csd_at('14:00'), 'once the details are there, a later sync books it at that time');
select test.check((select count(*) from notifications where recipient_id = test.id('csd_tc') and type = 'DEMO_SCHEDULING_DETAILS' and entity_id = test.csd_lead('CSD Missing')) = 1,
  'the missing-details notice was sent once');

\echo '   the time asked for is not free: no booking, the next free times'
insert into ba_availability_blocks (ba_id, kind, starts_at, ends_at, note) values (test.id('csd_ba'), 'BLOCKED', test.csd_at('11:30'), test.csd_at('13:30'), 'CSD block');
select test.csd_status(8003, 'Scheduled');
set role service_role;
insert into csd select 'busy', croc_schedule_book(((x ->> 'id')::bigint), '{}'::jsonb) from jsonb_array_elements(croc_schedule_prepare(:'csd_conn', 50) -> 'ready') x;
reset role;
select test.check((test.csd_tr(8003)).outcome = 'SLOT_UNAVAILABLE' and test.csd_demos('CSD Busy') = 0, 'the BA is blocked at the time asked for: nothing is booked');
select test.check(jsonb_array_length((test.csd_tr(8003)).alternatives) between 1 and 3
                  and not exists (select 1 from jsonb_array_elements((test.csd_tr(8003)).alternatives) a
                                   where tstzrange((a ->> 'start')::timestamptz, (a ->> 'end')::timestamptz) && tstzrange(test.csd_at('11:30'), test.csd_at('13:30'))),
  'the next free times are offered, none inside the block');
select test.check(exists (select 1 from notifications where recipient_id = test.id('csd_tc') and type = 'DEMO_SCHEDULING_DETAILS' and entity_id = test.csd_lead('CSD Busy')),
  'the Telecaller is told the time is not free');
set role authenticated;
select test.login('csd_tc');
select test.check((select jsonb_array_length(x -> 'alternatives') from jsonb_array_elements(croc_schedule_requests_mine()) x where x ->> 'leadId' = test.csd_lead('CSD Busy')::text) >= 1,
  'and sees the free times to choose from');
reset role;
-- a Google calendar busy at the time (the server passes it) is not free either
select test.csd_status(8003, 'Interested');
delete from ba_availability_blocks where ba_id = test.id('csd_ba');
select test.csd_status(8003, 'Scheduled');
select jsonb_build_object(test.id('csd_ba')::text, jsonb_build_array(jsonb_build_object('start', test.csd_at('11:00'), 'end', test.csd_at('13:00'))))::text as csd_busy \gset
set role service_role;
select croc_schedule_book(((x ->> 'id')::bigint), :'csd_busy'::jsonb) from jsonb_array_elements(croc_schedule_prepare(:'csd_conn', 50) -> 'ready') x;
reset role;
select test.check((test.csd_tr(8003)).outcome = 'SLOT_UNAVAILABLE' and test.csd_demos('CSD Busy') = 0, 'a busy Google calendar at that time: nothing is booked');

\echo '   only a Telecaller''s linked lead; Preview books nothing; an unlinked lead is never created'
select test.csd_status(8004, 'Scheduled');
select test.csd_status(8007, 'Scheduled');
set role service_role;
select croc_schedule_prepare(:'csd_conn', 50);
reset role;
select test.check((test.csd_tr(8004)).outcome = 'NOT_TELECALLER' and test.csd_demos('CSD Seller') = 0, 'a lead a Sales Executive owns is not booked automatically');
select test.check((test.csd_tr(8007)).outcome = 'PENDING' and not exists (select 1 from customers where phone = '+919870000007'),
  'a Crocodial lead with no CRM link waits; no CRM lead is created by the booking step');
set role authenticated;
select test.login('sa');
select croc_demo_ready_set(:'csd_conn', 'PREVIEW', array['Demo Ready']);
reset role;
select test.csd_status(8005, 'Scheduled');
set role service_role;
select croc_schedule_prepare(:'csd_conn', 50);
reset role;
select test.check((test.csd_tr(8005)).outcome = 'PREVIEW' and (test.csd_tr(8005)).detail like 'Preview: would book%' and test.csd_demos('CSD Preview') = 0,
  'Preview records what it would book and books nothing');
set role authenticated;
select test.login('sa');
select test.check(exists (select 1 from jsonb_array_elements(croc_demo_ready_get(:'csd_conn') -> 'recent') r where r ->> 'kind' = 'SCHEDULED' and r ->> 'outcome' = 'BOOKED'),
  'the managers'' monitor lists the Scheduled changes and their outcome');
select croc_demo_ready_set(:'csd_conn', 'OFF', array['Demo Ready']);
reset role;

\echo '=== APPOINTO CROCODIAL SCHEDULED TESTS PASSED ==='

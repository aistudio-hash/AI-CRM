-- =============================================================================
-- Automatic demo booking for Demo Ready leads (migration 20270423000100). Own department (dab), people and Crocodial account; synthetic
-- data; safe to run again. Runs after croc_demo_ready_own_lead_test.sql.
--   settings and who may change them; Preview books nothing; On: the lead's Business Associate at the earliest free slot after the lead
--   time, held (no meeting, so no invitation), the Business Associate told; the account's default product and language; another Business
--   Associate when the lead's own does not speak the language or is busy; a Business Associate's own lead; nothing twice; Confirm makes the
--   meeting; a held demo cannot be handed back and its deadline moves with it; not confirmed in time: released, Demo required again;
--   skipped with a reason; a person's booking (demo_book) unchanged; nothing of it is open to the browser.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 172c. Automatic demo booking (Demo Ready)'
reset role;
\i supabase/migrations/20270422000100_demo_ready_ba_own_lead.sql
\i supabase/migrations/20270423000100_demo_autobook.sql
\i supabase/migrations/20270423000100_demo_autobook.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dab', 'DAB Demos') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select test.dept('dab'), 'Sales', 'SALES'::team_division where not exists (select 1 from teams t where t.department_id = test.dept('dab') and t.name = 'Sales');
create or replace function test.dab_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dab') and t.name = 'Sales' $$;
create or replace function test.dab_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DAB ' || p_name), p_meta);
  end if;
end $$;
select test.dab_user('dab_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dab'), 'provisioned_head_division', 'SALES'));
select test.dab_user('dab_tl', jsonb_build_object('provisioned_by', test.id('dab_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dab_team()));
select test.dab_user('dab_tc', jsonb_build_object('provisioned_by', test.id('dab_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dab_team()));
select test.dab_user('dab_ba1', jsonb_build_object('provisioned_by', test.id('dab_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dab_team()));
select test.dab_user('dab_ba2', jsonb_build_object('provisioned_by', test.id('dab_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dab_team()));
select test.dab_user('dab_ba3', jsonb_build_object('provisioned_by', test.id('dab_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dab_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dab%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dab_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dab_ba1'), test.id('dab_ba2'), test.id('dab_ba3'));

-- a clean slate (earlier runs)
set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_DABTEST';
delete from demo_allocations where ba_id in (select id from test.users where name like 'dab_ba%');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d where d.assigned_to in (select id from test.users where name like 'dab_ba%'));
delete from meetings where host_id in (select id from test.users where name like 'dab_ba%');
delete from ba_demos where assigned_to in (select id from test.users where name like 'dab_ba%');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DAB %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DAB %');
delete from customers where name like 'DAB %';
delete from telecaller_ba_links where telecaller_id in (select id from test.users where name like 'dab%');
delete from notifications where recipient_id in (select id from test.users where name like 'dab%');
set session_replication_role = origin;

select code as dab_svc from crm_services where is_active order by sort_order limit 1 \gset
insert into ba_product_skills (ba_id, service_code, active) values (test.id('dab_ba1'), :'dab_svc', true), (test.id('dab_ba2'), :'dab_svc', true), (test.id('dab_ba3'), :'dab_svc', true)
  on conflict (ba_id, service_code) do update set active = true;
insert into staff_locale (profile_id, languages, language_codes, timezone) values
  (test.id('dab_ba1'), '[{"code":"hi","level":"NATIVE"},{"code":"en","level":"FLUENT"}]', array['hi', 'en'], 'Asia/Kolkata'),
  (test.id('dab_ba2'), '[{"code":"hi","level":"FLUENT"}]', array['hi'], 'Asia/Kolkata'),
  (test.id('dab_ba3'), '[{"code":"ta","level":"NATIVE"}]', array['ta'], 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, language_codes = excluded.language_codes, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) values (test.id('dab_ba1'), 6, 0), (test.id('dab_ba2'), 6, 0), (test.id('dab_ba3'), 6, 0)
  on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;
update demo_settings set min_notice_minutes = 30, slot_grid_minutes = 15, search_horizon_days = 14 where id;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'dab_svc', 45, 15)
  on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;
insert into telecaller_ba_links (telecaller_id, ba_id, department_id, set_by) values (test.id('dab_tc'), test.id('dab_ba1'), test.dept('dab'), test.id('dab_dh'));

insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source, language) values
  ('DAB One', 'Shah Paints', '+919822200001', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'hi'),
  ('DAB Two', 'Rao Traders', '+919822200002', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', null),
  ('DAB Tamil', 'Iyer Silks', '+919822200003', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'ta'),
  ('DAB Own', 'Gupta Bakers', '+919822200004', test.dept('dab'), test.dab_team(), test.id('dab_ba2'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'hi'),
  ('DAB Busy', 'Nair Optics', '+919822200005', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'hi'),
  ('DAB NoProduct', 'Das Tailors', '+919822200006', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'hi'),
  ('DAB Manual', 'Joshi Books', '+919822200007', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'hi'),
  ('DAB Off', 'Bose Lamps', '+919822200008', test.dept('dab'), test.dab_team(), test.id('dab_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'hi');
-- the leads' own products: One and Tamil and Busy and Own have one; Two and NoProduct have none (the account default, or nothing)
insert into customer_services (customer_id, service_code) select id, :'dab_svc' from customers where name in ('DAB One', 'DAB Tamil', 'DAB Own', 'DAB Busy', 'DAB Manual', 'DAB Off')
  on conflict do nothing;
create or replace function test.dab_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('DAB', 'CROCODIAL_TOKEN_DABTEST', true, 'Asia/Kolkata');
select id as dab_conn from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_DABTEST' \gset
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, external_updated_at)
select :'dab_conn', x.id, x.name, x.phone, 'Interested', now() - interval '7 days'
  from (values (9001, 'One', '+919822200001'), (9002, 'Two', '+919822200002'), (9003, 'Tamil', '+919822200003'), (9004, 'Own', '+919822200004'),
               (9005, 'Busy', '+919822200005'), (9006, 'NoProduct', '+919822200006'), (9008, 'Off', '+919822200008')) x(id, name, phone);
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status)
select :'dab_conn', x.e, test.dab_lead(x.n), 'LINKED'
  from (values (9001, 'DAB One'), (9002, 'DAB Two'), (9003, 'DAB Tamil'), (9004, 'DAB Own'), (9005, 'DAB Busy'), (9006, 'DAB NoProduct'), (9008, 'DAB Off')) x(e, n);
create or replace function test.dab_status(p_ext bigint, p_status text) returns void language sql security definer set search_path = '' as
  $$ update public.crocodial_ext_leads set status = p_status, external_updated_at = now() where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_DABTEST') and external_id = p_ext $$;
create or replace function test.dab_tr(p_ext bigint) returns public.crocodial_status_transitions language sql stable security definer set search_path = '' as
  $$ select * from public.crocodial_status_transitions where connection_id = (select id from public.crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_DABTEST') and external_lead_id = p_ext order by id desc limit 1 $$;
create or replace function test.dab_demo(p_lead text) returns public.ba_demos language sql stable security definer set search_path = '' as
  $$ select d.* from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id where l.name = p_lead order by d.created_at desc limit 1 $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   the setting: the account''s managers only, checked'
set role authenticated;
select test.login('dab_tc');
select test.must_fail(format('select croc_demo_autobook_set(%L, ''ON'', null, ''hi'', 120, 60)', :'dab_conn'), 'a Telecaller cannot switch Auto-book', 'FORBIDDEN');
select test.login('sa');
select test.must_fail(format('select croc_demo_autobook_set(%L, ''ON'', null, ''hindi'', 120, 60)', :'dab_conn'), 'a language must be a two-letter code', 'language');
select test.must_fail(format('select croc_demo_autobook_set(%L, ''ON'', null, ''hi'', 70, 60)', :'dab_conn'), 'booking must leave time to call before the deadline', 'at least 30 minutes');
select test.must_fail(format('select croc_demo_autobook_set(%L, ''ON'', ''no-such-product'', ''hi'', 120, 60)', :'dab_conn'), 'the default product must exist', 'product');
select croc_demo_ready_set(:'dab_conn', 'ON', array['demo ready']);
select test.check((croc_demo_autobook_set(:'dab_conn', 'PREVIEW', null, 'hi', 120, 60) -> 'autobook' ->> 'mode') = 'PREVIEW', 'the MD sets Auto-book to Preview');
reset role;
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEMO_AUTOBOOK_SET' and entity_id = :'dab_conn'::uuid), 'the change is audited');

\echo '   preview: says what it would book, books nothing'
select test.dab_status(9001, 'Demo Ready');
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_demo_ready_process(:'dab_conn', 50) as p1 \gset
select croc_autobook_run(:'dab_conn', '{}'::jsonb, 20) as a1 \gset
reset role;
select test.check((test.dab_tr(9001)).outcome = 'HANDED_OVER' and (test.dab_tr(9001)).autobook_state = 'PREVIEW'
                  and (test.dab_tr(9001)).autobook_detail like 'Preview: would book DAB dab_ba1 on %held until %', 'preview: the lead''s Business Associate and the time it would book');
select test.check((test.dab_demo('DAB One')).id is null, 'preview: no demo is booked');

\echo '   on: booked at the earliest free slot after the lead time, held for the Business Associate''s confirmation'
set role authenticated;
select test.login('sa');
select croc_demo_autobook_set(:'dab_conn', 'ON', :'dab_svc', 'hi', 120, 60);
reset role;
select test.dab_status(9002, 'Demo Ready');
select test.dab_status(9003, 'Demo Ready');
select test.dab_status(9004, 'Demo Ready');
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_demo_ready_process(:'dab_conn', 50) as p2 \gset
select croc_autobook_candidates(:'dab_conn') as cands \gset
select croc_autobook_run(:'dab_conn', '{}'::jsonb, 20) as a2 \gset
reset role;
select test.check((:'cands'::jsonb ->> 'waiting')::int = 3 and :'cands'::jsonb -> 'baIds' ? test.id('dab_ba1')::text and :'cands'::jsonb -> 'baIds' ? test.id('dab_ba3')::text,
  'the sync is told whose Google busy times to read (the leads'' Business Associates and the other candidates)');
select test.check((:'a2'::jsonb ->> 'booked')::int = 3, 'three demos booked');
select test.check((select d.assigned_to = test.id('dab_ba1') and d.status = 'SCHEDULED' and d.auto_booked and d.booked_by is null and d.created_by is null
                          and d.hold_expires_at = d.starts_at - interval '60 minutes' and d.starts_at >= now() + interval '120 minutes'
                          and d.language = 'hi' and d.service_code = :'dab_svc'
                     from test.dab_demo('DAB Two') d),
  'a lead with no product or language: the account''s defaults; the lead''s Business Associate; at least 2 hours ahead; held until 1 hour before');
select test.check(not exists (select 1 from meetings m where m.source_type = 'ba_demo' and m.source_id = (test.dab_demo('DAB Two')).id),
  'held: no meeting is made, so Google and the client hear nothing');
select test.check((test.dab_tr(9002)).autobook_state = 'BOOKED' and (test.dab_tr(9002)).autobook_demo_id = (test.dab_demo('DAB Two')).id
                  and (test.dab_tr(9002)).autobook_detail like 'Booked with DAB dab_ba1 on %waiting for their confirmation%', 'the panel says what was booked');
select test.check((select (private.ba_demo_row(d) ->> 'heldUntil') is not null and (private.ba_demo_row(d) ->> 'autoBooked')::boolean from test.dab_demo('DAB Two') d),
  'the Business Associate''s demo list shows it is waiting for their confirmation');
select test.check(exists (select 1 from notifications n where n.recipient_id = test.id('dab_ba1') and n.type = 'BA_DEMO_HELD' and n.body like 'Rao Traders:%Call the client, then press Confirm%'),
  'the Business Associate is told to call the client and confirm');
select test.check((select booked_from = 'AUTOMATIC' and reason like 'DAB dab_ba1 was chosen:%' from demo_allocations where demo_id = (test.dab_demo('DAB Two')).id),
  'the allocation is recorded as an automatic booking, with its reason');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEMO_AUTOBOOKED' and entity_id = (test.dab_demo('DAB Two')).id), 'it is audited');
select test.check((select demo_status = 'DEMO_SCHEDULED' from ba_contacts where lead_id = test.dab_lead('DAB Two')), 'the lead shows Demo scheduled (the usual sync)');
select test.check((select d.assigned_to = test.id('dab_ba3') and d.language = 'ta' from test.dab_demo('DAB Tamil') d)
                  and (test.dab_tr(9003)).autobook_detail like '%not the lead''s own Business Associate%'
                  and (select assigned_to = test.id('dab_ba1') from ba_contacts where lead_id = test.dab_lead('DAB Tamil')),
  'a Tamil client: the Business Associate who speaks Tamil gives the demo; the lead stays with its Business Associate');
select test.check((select d.assigned_to = test.id('dab_ba2') from test.dab_demo('DAB Own') d), 'a Business Associate''s own lead: booked with them');

\echo '   the lead''s Business Associate busy (Google): the best free one of the department'
select test.dab_status(9005, 'Demo Ready');
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_demo_ready_process(:'dab_conn', 50) as p3 \gset
select croc_autobook_run(:'dab_conn', jsonb_build_object(test.id('dab_ba1')::text, jsonb_build_array(jsonb_build_object('start', now(), 'end', now() + interval '30 days'))), 20) as a3 \gset
reset role;
select test.check((select d.assigned_to = test.id('dab_ba2') from test.dab_demo('DAB Busy') d), 'busy all fortnight in Google: another Hindi-speaking Business Associate is booked');

\echo '   nothing twice'
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_autobook_run(:'dab_conn', '{}'::jsonb, 20) as a4 \gset
reset role;
select test.check((:'a4'::jsonb ->> 'booked')::int = 0
                  and (select count(*) from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'DAB %') = 4,
  'running again books nothing more');

\echo '   confirm: the meeting is made, and the usual invitation follows'
set role authenticated;
select test.login('dab_ba2');
select test.must_fail(format('select ba_demo_confirm(%L)', (test.dab_demo('DAB Two')).id), 'another Business Associate cannot confirm it', 'NOT_FOUND');
select test.login('dab_ba1');
select test.check((ba_demo_confirm((test.dab_demo('DAB Two')).id) ->> 'heldUntil') is null, 'the Business Associate confirms it');
select test.check((ba_demo_confirm((test.dab_demo('DAB Two')).id) ->> 'confirmedAt') is not null, 'confirming again changes nothing');
reset role;
select test.check(exists (select 1 from meetings m where m.source_type = 'ba_demo' and m.source_id = (test.dab_demo('DAB Two')).id and m.status = 'SCHEDULED'),
  'confirmed: the meeting is made (Google, the Meet link and the client''s invitation follow from it)');
select test.check(exists (select 1 from ba_demo_events where demo_id = (test.dab_demo('DAB Two')).id and kind = 'CONFIRMED'), 'the confirmation is recorded');

\echo '   a held demo stays with its Business Associate; moving it moves the deadline'
set role authenticated;
-- (the Hindi one: another Hindi-speaking Business Associate is free, so only the hold stops it)
select test.login('dab_ba2');
select test.must_fail(format('select demo_hand_back(%L, null)', (test.dab_demo('DAB Busy')).id), 'a held demo cannot be handed back, even when another Business Associate is free', 'waiting for confirmation');
reset role;
update ba_demos set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = (test.dab_demo('DAB Tamil')).id;
select test.check((select hold_expires_at = starts_at - interval '60 minutes' from test.dab_demo('DAB Tamil')), 'moved a day later: the deadline moves with it');

\echo '   not confirmed in time: released, the lead needs a demo again'
update ba_demos set hold_expires_at = now() - interval '1 minute' where id = (test.dab_demo('DAB Own')).id;
select set_config('request.jwt.claims', '', false);   -- the scheduled tick runs with nobody signed in
select private.demo_pipeline_tick() as tick \gset
select test.check((:'tick'::jsonb ->> 'released')::int >= 1 and (test.dab_demo('DAB Own')).status = 'CANCELLED', 'the tick releases it');
select test.check((select demo_status = 'DEMO_REQUIRED' from ba_contacts where lead_id = test.dab_lead('DAB Own')), 'the lead is Demo required again');
select test.check(not exists (select 1 from meetings m where m.source_type = 'ba_demo' and m.source_id = (test.dab_demo('DAB Own')).id), 'no meeting was ever made for it');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dab_ba2') and type = 'BA_DEMO_RELEASED'), 'the Business Associate is told to book it by hand');

\echo '   skipped, with the reason'
set role authenticated;
select test.login('sa');
select croc_demo_autobook_set(:'dab_conn', 'ON', null, 'hi', 120, 60);
reset role;
select test.dab_status(9006, 'Demo Ready');
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_demo_ready_process(:'dab_conn', 50) as p4 \gset
select croc_autobook_run(:'dab_conn', '{}'::jsonb, 20) as a5 \gset
reset role;
select test.check((test.dab_tr(9006)).autobook_state = 'SKIPPED' and (test.dab_tr(9006)).autobook_detail like 'No product:%' and (test.dab_demo('DAB NoProduct')).id is null,
  'no product on the lead and no default: skipped, the Business Associate books it');
select test.check((select demo_status = 'DEMO_REQUIRED' from ba_contacts where lead_id = test.dab_lead('DAB NoProduct')), 'and it is still Demo required');
-- switched off after it was queued
select test.dab_status(9008, 'Demo Ready');
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_demo_ready_process(:'dab_conn', 50) as p5 \gset
reset role;
set role authenticated;
select test.login('sa');
select croc_demo_autobook_set(:'dab_conn', 'OFF', null, 'hi', 120, 60);
reset role;
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_autobook_run(:'dab_conn', '{}'::jsonb, 20) as a6 \gset
reset role;
select test.check((test.dab_tr(9008)).autobook_state = 'SKIPPED' and (test.dab_tr(9008)).autobook_detail like '%switched off%' and (test.dab_demo('DAB Off')).id is null,
  'switched off before it was booked: nothing is booked');
-- off: nothing is queued at all
select test.dab_status(9008, 'Interested');
update ba_contacts set demo_status = 'DEMO_COMPLETED' where lead_id = test.dab_lead('DAB Off');
select test.dab_status(9008, 'Demo Ready');
select set_config('request.jwt.claims', '', false);   -- the sync runs with nobody signed in
set role service_role;
select croc_demo_ready_process(:'dab_conn', 50) as p6 \gset
reset role;
select test.check((test.dab_tr(9008)).outcome = 'HANDED_OVER' and (test.dab_tr(9008)).autobook_state is null, 'Auto-book off: the hand-over happens, nothing is queued');

\echo '   a person''s booking is unchanged'
set role authenticated;
select test.login('dab_tc');
select demo_book(test.dab_lead('DAB Manual'), :'dab_svc', 'hi', 'Asia/Kolkata', s.start, 'key-dab-manual-0001') as m1
  from (select ((demo_slots(test.dab_lead('DAB Manual'), :'dab_svc', 'hi', 'Asia/Kolkata', null, null, '{}'::jsonb, 1) -> 'slots' -> 0 ->> 'start'))::timestamptz as start) s \gset
reset role;
select test.check((select d.hold_expires_at is null and not d.auto_booked and d.booked_by = test.id('dab_tc') from test.dab_demo('DAB Manual') d)
                  and exists (select 1 from meetings m where m.source_type = 'ba_demo' and m.source_id = (test.dab_demo('DAB Manual')).id)
                  and (select booked_from = 'TELECALLER' from demo_allocations where demo_id = (test.dab_demo('DAB Manual')).id),
  'a Telecaller''s booking: not held, the meeting made at once, recorded as the Telecaller''s');

\echo '   the panel and the browser'
set role authenticated;
select test.login('sa');
select test.check((select (x -> 'autobook' ->> 'mode') = 'OFF' and x -> 'autobookCounts' ? 'BOOKED'
                          and exists (select 1 from jsonb_array_elements(x -> 'recent') r where r ->> 'autobookState' = 'BOOKED')
                     from (select croc_demo_ready_get(:'dab_conn') x) q), 'the panel shows the setting, the counts and each lead''s booking');
select test.must_fail(format('select croc_autobook_run(%L, ''{}''::jsonb, 5)', :'dab_conn'), 'a signed-in person cannot run the booking', 'permission denied');
select test.must_fail(format('select croc_autobook_candidates(%L)', :'dab_conn'), 'nor read the candidates', 'permission denied');
select test.must_fail(format('select private.demo_book_core(%L, %L, ''hi'', ''Asia/Kolkata'', now() + interval ''1 day'', ''key-dab-core-0001'')', test.dab_lead('DAB Manual'), :'dab_svc'),
  'nor call the booking core without the permission check', 'permission denied');
reset role;

set session_replication_role = replica;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_DABTEST';
set session_replication_role = origin;
\echo '=== DEMO AUTOBOOK TESTS PASSED ==='

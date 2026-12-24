-- =============================================================================
-- The client moves their own demo (migration 20270607000100): only a free time of its own Business Associate, the same row, everybody told,
-- one new WhatsApp message. Uses the department and helpers of demo_whatsapp_test.sql. Synthetic data, no message sent.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Client reschedules a demo'
reset role;
\i supabase/migrations/20270607000100_demo_client_reschedule.sql
\i supabase/migrations/20270607000100_demo_client_reschedule.sql

begin;
update demo_whatsapp_settings set enabled = true where id;
-- the Business Associate works every day, all day
insert into ba_availability_blocks (ba_id, kind, starts_at, ends_at, created_by)
  select test.id('dwa_ba1'), 'AVAILABLE', d::timestamp at time zone 'Asia/Kolkata', (d::timestamp + interval '23 hours 45 minutes') at time zone 'Asia/Kolkata', test.id('dwa_ba1')
    from generate_series(((now() at time zone 'Asia/Kolkata')::date + 1)::timestamp, ((now() at time zone 'Asia/Kolkata')::date + 9)::timestamp, interval '1 day') g(d);
delete from office_holidays where day between current_date and current_date + 10;
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DWA Move', 'Move Co', '+919855500021', test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DWA Other', 'Other Co', '+919855500022', test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), test.id('dwa_ba1'), test.id('dwa_tc') from customers l where l.name in ('DWA Move', 'DWA Other');
create or replace function test.mv_at(p_days int, p_hour int) returns timestamptz language sql stable as $$
  select ((now() at time zone 'Asia/Kolkata')::date + p_days)::timestamp at time zone 'Asia/Kolkata' + make_interval(hours => p_hour) $$;
create or replace function test.mv_book(p_name text, p_start timestamptz) returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by, booked_by, client_timezone)
  values (test.dwa_contact(p_name), 'Demo', p_start, p_start + interval '45 minutes', 'ONLINE', 'Google Meet', test.id('dwa_ba1'), 'SCHEDULED', test.id('dwa_tc'), test.id('dwa_tc'), 'Asia/Kolkata') returning id $$;
create temp table mv (k text primary key, id uuid);
grant all on mv to service_role, authenticated, anon;
insert into mv values ('a', test.mv_book('DWA Move', test.mv_at(6, 11))), ('b', test.mv_book('DWA Other', test.mv_at(7, 11)));
select test.dwa_link((select id from mv where k = 'a'), 'https://meet.google.com/mov-aaaa-one');
create or replace function test.mv(p text) returns uuid language sql stable security definer as $$ select id from pg_temp.mv where k = p $$;
create or replace function test.mv_slots(p_day int, p_busy jsonb default '[]') returns jsonb language sql stable as $$
  select public.demo_public_slots((select id from mv where k = 'a'), (now() at time zone 'Asia/Kolkata')::date + p_day, p_busy) -> 'slots' $$;
create or replace function test.mv_has(p_slots jsonb, p_at timestamptz) returns boolean language sql immutable as $$
  select exists (select 1 from jsonb_array_elements_text(p_slots) x where x::timestamptz = p_at) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- only the API server
set local role authenticated;
select test.login('dwa_ba1');
select test.must_fail($$select public.demo_public_get(gen_random_uuid())$$, 'a signed-in person cannot call the client functions', 'permission denied');
select test.must_fail($$select public.demo_public_slots(gen_random_uuid())$$, 'nor list the free times', 'permission denied');
select test.must_fail($$select public.demo_public_reschedule(gen_random_uuid(), now())$$, 'nor move a demo with them', 'permission denied');
reset role;
set local role anon;
select test.must_fail($$select public.demo_public_reschedule(gen_random_uuid(), now())$$, 'a visitor without the server cannot either', 'permission denied');
reset role;

select set_config('request.jwt.claims', '', false); -- the server acts for the client: nobody is signed in
select test.check(has_function_privilege('service_role', 'public.demo_public_get(uuid)', 'execute') and has_function_privilege('service_role', 'public.demo_public_slots(uuid,date,jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.demo_public_reschedule(uuid,timestamptz,jsonb)', 'execute'), 'the API server can');
select test.check(demo_public_get(gen_random_uuid()) is null, 'an unknown demo is nothing');
select test.check((g ->> 'clientName') = 'DWA Move' and (g ->> 'meetLink') = 'https://meet.google.com/mov-aaaa-one' and (g ->> 'blockedReason') is null and not (g ? 'phone'),
  'the client sees their own demo, and no contact details') from demo_public_get(test.mv('a')) g;
select test.check(test.mv_has(test.mv_slots(7), test.mv_at(7, 15)) and not test.mv_has(test.mv_slots(7), test.mv_at(7, 11)) and not test.mv_has(test.mv_slots(7), test.mv_at(7, 11) - interval '30 minutes'),
  'free times: not over the Business Associate''s other demo');
select test.check(not test.mv_has(test.mv_slots(6), test.mv_at(6, 11)) and test.mv_has(test.mv_slots(6), test.mv_at(6, 11) + interval '15 minutes'),
  'the demo''s own time is not offered again, and does not block the times around it');
select test.check(not test.mv_has(test.mv_slots(7, jsonb_build_array(jsonb_build_object('start', test.mv_at(7, 15), 'end', test.mv_at(7, 16)))), test.mv_at(7, 15)), 'nor over their Google Calendar');
select test.check((s ->> 'day') is not null and jsonb_array_length(s -> 'slots') > 0
  and (select count(distinct (x::timestamptz at time zone 'Asia/Kolkata')::date) from jsonb_array_elements_text(s -> 'slots') x) = 1, 'without a day: the first day with a free time')
  from demo_public_slots(test.mv('a')) s;
select test.check(jsonb_array_length(test.mv_slots(40)) = 0, 'no time past the booking horizon');

select test.must_fail($$select demo_public_reschedule(test.mv('a'), test.mv_at(7, 11))$$, 'a time already taken is refused', 'CONFLICT: That time was just taken');
select test.must_fail($$select demo_public_reschedule(test.mv('a'), now() - interval '1 day')$$, 'a past time is refused', 'VALIDATION_ERROR');
select test.must_fail($$select demo_public_reschedule(test.mv('a'), test.mv_at(7, 15) + interval '7 minutes')$$, 'a time off the grid is refused', 'VALIDATION_ERROR');
select test.must_fail($$select demo_public_reschedule(test.mv('a'), test.mv_at(40, 11))$$, 'a time past the horizon is refused', 'VALIDATION_ERROR');
select test.must_fail($$select demo_public_reschedule(gen_random_uuid(), test.mv_at(7, 15))$$, 'an unknown demo is refused', 'NOT_FOUND');

reset role;
-- the client was told about the first time
update demo_whatsapp_dispatches set status = 'ACCEPTED', accepted_at = now() where demo_id = test.mv('a');
select test.check((demo_public_reschedule(test.mv('a'), test.mv_at(7, 15)) ->> 'startsAt')::timestamptz = test.mv_at(7, 15), 'a free time is taken');
select demo_public_reschedule(test.mv('a'), test.mv_at(7, 15)); -- the double click
reset role;
select test.check((select count(*) from ba_demos where contact_id = test.dwa_contact('DWA Move')) = 1, 'the same demo moved: no second appointment');
select test.check((select status = 'RESCHEDULED' and reschedule_count = 1 and ends_at = starts_at + interval '45 minutes' and assigned_to = test.id('dwa_ba1') from ba_demos where id = test.mv('a')),
  'once (the double click changed nothing), with its length and its Business Associate');
select test.check((select starts_at = test.mv_at(7, 15) and meet_link = 'https://meet.google.com/mov-aaaa-one' and google_sync_status in ('PENDING', 'NOT_CONNECTED') from meetings where source_type = 'ba_demo' and source_id = test.mv('a')),
  'its meeting moved with the same link and is sent to Google again');
select test.check((select count(*) from demo_whatsapp_dispatches where demo_id = test.mv('a') and status = 'PENDING' and starts_at = test.mv_at(7, 15)) = 1, 'exactly one new WhatsApp message is queued');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dwa_ba1') and type = 'BA_DEMO_RESCHEDULED' and entity_id = test.mv('a')), 'the Business Associate is told');
select test.check(exists (select 1 from notifications where recipient_id = test.id('dwa_tc') and type = 'TC_DEMO_RESCHEDULED'), 'the Telecaller is told');
select test.check(exists (select 1 from ba_demo_events where demo_id = test.mv('a') and kind = 'RESCHEDULED' and data ->> 'by' = 'CLIENT')
  and exists (select 1 from audit_logs where action = 'DEMO_RESCHEDULED_BY_CLIENT' and entity_id = test.mv('a')), 'and it is on record');

update ba_demos set status = 'CANCELLED' where id = test.mv('a');
select test.check((demo_public_get(test.mv('a')) ->> 'blockedReason') like 'This demo was cancelled%' and (demo_public_get(test.mv('a')) -> 'meetLink') = 'null', 'a cancelled demo says so');
select test.must_fail($$select demo_public_reschedule(test.mv('a'), test.mv_at(7, 16))$$, 'and cannot be moved', 'CONFLICT: This demo was cancelled');
select test.must_fail($$select demo_public_slots(test.mv('a'))$$, 'nor lists times', 'CONFLICT');
reset role;
rollback;
\echo '=== CLIENT RESCHEDULE TESTS PASSED ==='

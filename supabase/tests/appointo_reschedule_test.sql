-- The client's rescheduling page and the Amuwa summary in the demo reports (20270702000100, docs/DEMO_WHATSAPP.md, docs/DEMO_MEETING_NOTES.md).
-- One demo from booking to HR's report, presented by somebody else than the client's own Business Associate. Uses the people of appointo_slots_test.sql
-- (department slt), everything in one transaction that is rolled back. Synthetic data; no message is sent.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo reschedule and summaries'
reset role;
\i supabase/migrations/20270702000100_appointo_reschedule_and_summaries.sql
\i supabase/migrations/20270702000100_appointo_reschedule_and_summaries.sql
\i supabase/migrations/20270704000100_summary_to_hr.sql
\i supabase/migrations/20270704000100_summary_to_hr.sql
grant execute on all functions in schema test to anon, authenticated, service_role;
begin;
select set_config('request.jwt.claims', '', true);
update demo_settings set min_notice_minutes = 0, slot_grid_minutes = 15, search_horizon_days = 14, default_start = '08:00', default_end = '22:00', default_weekdays = '{1,2,3,4,5,6}' where id;
update demo_whatsapp_settings set enabled = true where id;
delete from office_holidays where day between current_date and current_date + 20;
delete from ba_availability_blocks where ba_id in (test.id('slt_ba1'), test.id('slt_ba2')); delete from meeting_availability where host_id in (test.id('slt_ba1'), test.id('slt_ba2'));
update ba_demos set status = 'CANCELLED' where assigned_to in (test.id('slt_ba1'), test.id('slt_ba2')) and status in ('SCHEDULED', 'RESCHEDULED');
delete from notifications where recipient_id in (select id from test.users where name like 'slt%');
create or replace function test.ars_day(n int) returns date language sql stable as $$
  select d::date from generate_series((now() at time zone 'Asia/Kolkata')::date + 1, (now() at time zone 'Asia/Kolkata')::date + 12, interval '1 day') d where extract(dow from d) <> 0 order by d offset n limit 1 $$;
create or replace function test.ars_at(n int, p_time text) returns timestamptz language sql stable as $$ select (test.ars_day(n)::text || ' ' || p_time)::timestamp at time zone 'Asia/Kolkata' $$;

insert into google_calendar_connections (profile_id, google_email, refresh_token_enc, status, scopes, calendar_id) values (test.id('slt_ba1'), 'slt.ba1@example.com', 'x', 'CONNECTED', 'https://www.googleapis.com/auth/calendar.events', 'primary')
  on conflict (profile_id) do update set status = 'CONNECTED', scopes = excluded.scopes;
-- the client belongs to slt_ba2; the demo is presented by slt_ba1
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source)
  select 'ARS Asha', 'ARS Foods', '+919855511001', test.dept('slt'), t.id, test.id('slt_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial' from teams t where t.department_id = test.dept('slt') limit 1;
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source)
  select 'ARS Secret', 'ARS Secret Client', '+919855511002', test.dept('slt'), t.id, test.id('slt_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial' from teams t where t.department_id = test.dept('slt') limit 1;
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, l.department_id, l.team_id, test.id('slt_tc'), test.id('slt_ba2'), test.id('slt_tc') from customers l where l.name like 'ARS %';
create temp table a (k text primary key, id uuid) on commit drop; grant all on a to authenticated, service_role, anon;
create or replace function test.ars_book(p_name text, p_ba text, p_start timestamptz) returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by, booked_by, client_timezone)
  select c.id, 'ARS demo', p_start, p_start + interval '45 minutes', 'ONLINE', 'Google Meet', test.id(p_ba), 'SCHEDULED', test.id('slt_tc'), test.id('slt_tc'), 'Asia/Kolkata'
    from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name returning id $$;
insert into a values ('d', test.ars_book('ARS Asha', 'slt_ba1', test.ars_at(0, '10:00'))), ('other', test.ars_book('ARS Secret', 'slt_ba1', test.ars_at(1, '14:00')));
create or replace function test.ars(p text) returns uuid language sql stable security definer as $$ select id from pg_temp.a where k = p $$;
update meetings set meet_link = 'https://meet.google.com/ars-aaaa-one', google_event_id = 'arsevent1', google_owner_id = test.id('slt_ba1'), google_sync_status = 'SYNCED', google_synced_at = now() where source_id = test.ars('d');
update demo_whatsapp_dispatches set status = 'ACCEPTED', accepted_at = now() where demo_id = test.ars('d');
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   who hears of a change at once: Realtime asks this policy'
set local role authenticated;
select test.login('slt_ba1'); select test.check((select count(*) from ba_demos where id = test.ars('d')) = 1, 'the presenter reads their demo''s row (they did not: a moved demo stayed at its old time on their open screen)');
select test.login('slt_ba2'); select test.check((select count(*) from ba_demos where id = test.ars('d')) = 1, 'the client''s own Business Associate as before');
select test.login('slt_tc'); select test.check((select count(*) from ba_demos where id = test.ars('d')) = 0, 'a Telecaller reads no demo rows (they are notified)');
select test.login('dwa_ba1'); select test.check((select count(*) from ba_demos where id = test.ars('d')) = 0, 'nor does a Business Associate who has nothing to do with it');
select test.must_fail(format('update ba_demos set title = %L where id = %L', 'x', test.ars('d')), 'and nobody writes it', 'permission denied');
reset role;

\echo '   the day as the client sees it'
select set_config('request.jwt.claims', '', true);
-- lunch, a colleague's meeting they are invited to, Google, leave, a holiday
insert into ba_availability_blocks (ba_id, kind, weekday, start_time, end_time, created_by) select test.id('slt_ba1'), 'BREAK', g, '13:00', '14:00', test.id('slt_ba1') from generate_series(0, 6) g;
with m as (insert into meetings (kind, title, host_id, created_by, starts_at, ends_at, status, mode, booked_via) values ('MEETING', 'ARS Secret review', test.id('slt_tl'), test.id('slt_tl'), test.ars_at(1, '16:00'), test.ars_at(1, '17:00'), 'SCHEDULED', 'IN_PERSON', 'STAFF') returning id)
  insert into meeting_attendees (meeting_id, profile_id, role) select id, test.id('slt_ba1'), 'REQUIRED' from m;
set session_replication_role = replica;
insert into leave_requests (employee_id, leave_type, start_date, end_date, status, reason) values (test.id('slt_ba1'), 'FULL_DAY', test.ars_day(2), test.ars_day(2), 'APPROVED', 'Family function out of town');
set session_replication_role = origin;
insert into office_holidays (day, name) values (test.ars_day(3), 'ARS holiday');
create or replace function test.ars_slots(n int) returns jsonb language sql stable as $$ select public.demo_public_slots(test.ars('d'), test.ars_day(n),
  jsonb_build_array(jsonb_build_object('start', test.ars_at(1, '11:00'), 'end', test.ars_at(1, '12:00')))) $$;
create or replace function test.ars_state(n int, p_time text) returns text language sql stable as $$ select x ->> 'state' from jsonb_array_elements(test.ars_slots(n) -> 'times') x where (x ->> 'at')::timestamptz = test.ars_at(n, p_time) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.check(test.ars_state(1, '09:30') = 'AVAILABLE' and test.ars_state(1, '18:00') = 'AVAILABLE', 'free times are available');
select test.check(test.ars_state(1, '14:00') = 'BUSY' and test.ars_state(1, '14:30') = 'BUSY', 'over another demo: busy');
select test.check(test.ars_state(1, '11:00') = 'BUSY' and test.ars_state(1, '10:30') = 'BUSY' and test.ars_state(1, '12:00') = 'AVAILABLE', 'over their Google Calendar: busy, until it ends');
select test.check(test.ars_state(1, '16:00') = 'BUSY' and test.ars_state(1, '17:00') = 'AVAILABLE', 'over a CRM meeting a colleague invited them to: busy');
select test.check(test.ars_state(1, '13:00') = 'UNAVAILABLE' and test.ars_state(1, '12:30') = 'UNAVAILABLE', 'in the lunch break, or running into it: unavailable');
select test.check(test.ars_state(0, '10:00') = 'CURRENT', 'the demo''s own time is said to be its own');
select test.check((s -> 'times' -> 0 ->> 'at')::timestamptz = test.ars_at(1, '08:00') and (s -> 'times' -> -1 ->> 'at')::timestamptz = test.ars_at(1, '21:00'), 'from the first to the last working time') from test.ars_slots(1) s;
select test.check((select array_agg(distinct k order by k) from jsonb_array_elements(s -> 'times') t, jsonb_object_keys(t) k) = array['at', 'state'] and s::text not ilike '%secret%' and s::text not ilike '%slt%', 'and never why, nor whose meeting it is') from test.ars_slots(1) s;
select test.check(not exists (select 1 from jsonb_array_elements(test.ars_slots(1) -> 'times') x where x ->> 'state' <> 'AVAILABLE' and (test.ars_slots(1) -> 'slots') @> jsonb_build_array(x -> 'at')), 'a time that is not available is not in the list of free times');
select test.check(jsonb_array_length(test.ars_slots(3) -> 'times') = 0, 'a holiday has no times');
select test.check(jsonb_array_length(test.ars_slots(2) -> 'times') = 0, 'nor has a day of approved leave');
create temp table ov on commit drop as select demo_public_slots(test.ars('d')) as v;
select test.check((select count(*) from ov, jsonb_array_elements(v -> 'days')) = 15 and (select x ->> 'state' from ov, jsonb_array_elements(v -> 'days') x where (x ->> 'day')::date = test.ars_day(3)) = 'CLOSED'
  and (select x ->> 'state' from ov, jsonb_array_elements(v -> 'days') x where (x ->> 'day')::date = test.ars_day(1)) = 'AVAILABLE', 'the whole booking period, date by date: a holiday is closed');
select test.check(not exists (select 1 from ov, jsonb_array_elements(v -> 'days') x where extract(dow from (x ->> 'day')::date) = 0 and x ->> 'state' <> 'CLOSED'), 'a Sunday nobody opened is closed');
select test.check((select x ->> 'state' from jsonb_array_elements(demo_public_slots(test.ars('d'), null, jsonb_build_array(jsonb_build_object('start', test.ars_at(1, '00:00'), 'end', test.ars_at(1, '23:59')))) -> 'days') x where (x ->> 'day')::date = test.ars_day(1)) = 'FULL', 'a date with nothing free is full');
select test.check((select v ->> 'day' from ov)::date = (select min((x ->> 'day')::date) from ov, jsonb_array_elements(v -> 'days') x where x ->> 'state' = 'AVAILABLE'), 'the first free date is opened');

\echo '   the client moves it; every screen has the new time'
select test.must_fail(format('select demo_public_reschedule(%L, %L)', test.ars('d'), test.ars_at(1, '14:00')), 'a busy time is refused, whatever the page sent', 'CONFLICT: That time was just taken');
select test.must_fail(format('select demo_public_reschedule(%L, %L)', test.ars('d'), test.ars_at(1, '16:00')), 'also over the meeting they are invited to', 'CONFLICT');
select test.must_fail(format('select demo_public_reschedule(%L, %L)', test.ars('d'), test.ars_at(1, '13:00')), 'also in the lunch break', 'CONFLICT');
select test.check((select starts_at = test.ars_at(0, '10:00') and status = 'SCHEDULED' and reschedule_count = 0 from ba_demos where id = test.ars('d')), 'a refused move changed nothing');
select demo_public_reschedule(test.ars('d'), test.ars_at(1, '09:00')); select demo_public_reschedule(test.ars('d'), test.ars_at(1, '09:00'));
select test.check((select count(*) from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name = 'ARS Asha') = 1
  and (select starts_at = test.ars_at(1, '09:00') and assigned_to = test.id('slt_ba1') and reschedule_count = 1 from ba_demos where id = test.ars('d')), 'the same demo, once, with the same Business Associate');
select test.login('slt_ba1');
select test.check((select (x ->> 'startsAt')::timestamptz = test.ars_at(1, '09:00') from jsonb_array_elements(ba_demos_list()) x where x ->> 'id' = test.ars('d')::text), 'Upcoming');
select test.check((select (x ->> 'startsAt')::timestamptz = test.ars_at(1, '09:00') from jsonb_array_elements(ba_demo_board() -> 'items') x where x ->> 'id' = test.ars('d')::text), 'Dashboard');
select test.check((select (x ->> 'startsAt')::timestamptz = test.ars_at(1, '09:00') from jsonb_array_elements(demo_day() -> 'upcoming') x where x ->> 'id' = test.ars('d')::text), 'Coming days');
select test.check((select jsonb_array_length(x -> 'moves') = 1 and (x -> 'moves' -> 0 ->> 'from')::timestamptz = test.ars_at(0, '10:00') and (x -> 'moves' -> 0 ->> 'byClient')::boolean from jsonb_array_elements(ba_demos_list()) x where x ->> 'id' = test.ars('d')::text),
  'with the earlier time, and that the client moved it');
select test.check(exists (select 1 from notifications where recipient_id = test.id('slt_ba1') and type = 'BA_DEMO_RESCHEDULED' and entity_id = test.ars('d')), 'the presenter is notified');
select test.login('slt_tc');
select test.check((select (x -> 'demo' ->> 'startsAt')::timestamptz = test.ars_at(1, '09:00') from jsonb_array_elements(telecaller_demos_list(null, 'ARS Foods', 1, 50) -> 'items') x), 'the Telecaller''s My Demos');
select test.check(exists (select 1 from notifications where recipient_id = test.id('slt_tc') and type = 'TC_DEMO_RESCHEDULED'), 'and they are notified: their open screen reads again');
select set_config('request.jwt.claims', '', true);
select test.check((select starts_at = test.ars_at(1, '09:00') and google_event_id = 'arsevent1' and google_sync_status = 'PENDING' and meet_link = 'https://meet.google.com/ars-aaaa-one' from meetings where source_id = test.ars('d')), 'the same Google event waits for its new time, with the same Meet link and host');
select test.check((select count(*) from demo_whatsapp_dispatches where demo_id = test.ars('d') and status = 'PENDING' and starts_at = test.ars_at(1, '09:00')) = 1, 'one WhatsApp with the new time is queued');
select test.check((select (x ->> 'state') = 'AVAILABLE' from jsonb_array_elements(demo_public_slots(test.ars('other'), test.ars_day(0)) -> 'times') x where (x ->> 'at')::timestamptz = test.ars_at(0, '10:00')), 'the old time is free for the next client');
-- a colleague moves it too: both earlier times stay
update ba_contacts set assigned_to = test.id('slt_ba1') where id = (select contact_id from ba_demos where id = test.ars('d'));
select test.login('slt_ba1');
select ba_demo_save(test.ars('d'), null, jsonb_build_object('startsAt', test.ars_at(1, '18:00'), 'endsAt', test.ars_at(1, '18:45')));
select test.check((select jsonb_array_length(x -> 'moves') = 2 and not (x -> 'moves' -> 1 ->> 'byClient')::boolean and (x -> 'moves' -> 1 ->> 'from')::timestamptz = test.ars_at(1, '09:00') from jsonb_array_elements(ba_demos_list()) x where x ->> 'id' = test.ars('d')::text), 'every earlier time is kept, also when we moved it');
select set_config('request.jwt.claims', '', true);

\echo '   the meeting, its summary, and both reports'
-- held today under the Meeting Assistant at the demo's present time
update ba_demos set starts_at = date_trunc('minute', now()) - interval '20 minutes', ends_at = date_trunc('minute', now()) + interval '25 minutes', started_at = now() - interval '20 minutes' where id = test.ars('d');
insert into meet_sessions (demo_id, ba_id, meeting_code, client_name, business_name, lead_id, scheduled_start, scheduled_end, meeting_status, joined_at, client_joined_at, last_seen_at, consent_at)
  select d.id, d.assigned_to, 'ars-aaaa-one', 'ARS Asha', 'ARS Foods', c.lead_id, d.starts_at, d.ends_at, 'IN_PROGRESS', now() - interval '19 minutes', now() - interval '18 minutes', now(), now() from ba_demos d join ba_contacts c on c.id = d.contact_id where d.id = test.ars('d');
create or replace function test.ars_row() returns jsonb language sql stable security definer as $$ select private.demo_notes_row(d) from public.ba_demos d where d.id = test.ars('d') $$;
select test.check(test.ars_row() ->> 'syncStatus' = 'IN_PROGRESS', 'while it runs: in progress');
update ba_demos set status = 'COMPLETED', ended_at = now() where id = test.ars('d');
select test.check(test.ars_row() ->> 'syncStatus' = 'AWAITING_NOTES' and test.ars_row() ->> 'syncNote' is null, 'ended, and the summary not written yet: being prepared, with no word of permission');
select private.meet_session_finish((select id from meet_sessions where demo_id = test.ars('d')), jsonb_build_object('final', true, 'reason', 'LEFT', 'joinedAt', now() - interval '19 minutes', 'clientJoinedAt', now() - interval '18 minutes', 'endedAt', now(),
  'connectedSeconds', 1140, 'waitingSeconds', 60, 'interactionSeconds', 1080, 'disconnectedSeconds', 0, 'captureSeconds', 1100, 'rejoins', 0, 'presenceKnown', true, 'incomplete', '[]'::jsonb, 'transcript', 'ARS Asha: we need more calls',
  'generated', jsonb_build_object('summary', 'The meeting covered AI Calling. The client wants a quotation.', 'engineVersion', '1.5.0', 'details', jsonb_build_object('sections',
     '{"summary":["The meeting covered AI Calling."],"requirements":["The client wants more calls."],"discussion":["The Business Associate explained the price.","The client asked about support."],"actionItems":["The Business Associate committed to sharing the quotation."]}'::jsonb))));
select test.check((select demo_id = test.ars('d') and lead_id is not null and ba_id = test.id('slt_ba1') and duration_minutes = 19 from transcript_summaries where demo_id = test.ars('d')), 'the summary belongs to the same appointment, moved twice before it was held');
select test.check(r ->> 'source' = 'AMUWA' and r ->> 'syncStatus' = 'SYNCED' and r ->> 'summary' = 'The meeting covered AI Calling.' and r ->> 'requirements' = 'The client wants more calls.' and r ->> 'discussion' = E'The Business Associate explained the price.\nThe client asked about support.'
  and r ->> 'actionItems' like '%quotation%' and (r ->> 'durationSeconds')::int = 1140 and r ->> 'clientName' = 'ARS Asha' and r ->> 'businessName' = 'ARS Foods' and r ->> 'demoId' = test.ars('d')::text, 'every part of it, the client, and the measured length') from test.ars_row() r;
-- a missed and a cancelled one, the same day
insert into a values ('missed', test.ars_book('ARS Secret', 'slt_ba1', date_trunc('hour', now()) - interval '1 hour')), ('cancelled', test.ars_book('ARS Secret', 'slt_ba1', date_trunc('hour', now()) + interval '1 hour'));
update ba_demos set no_show = 'CLIENT', status = 'CANCELLED' where id = test.ars('missed'); update ba_demos set status = 'CANCELLED' where id = test.ars('cancelled');
create or replace function test.ars_today() returns date language sql stable as $$ select (coalesce((test.ars_row() ->> 'actualStart')::timestamptz, (test.ars_row() ->> 'scheduledStart')::timestamptz) at time zone 'Asia/Kolkata')::date $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.login('slt_ba1');
select test.check((select count(*) filter (where x ->> 'demoId' = test.ars('d')::text and x ->> 'source' = 'AMUWA' and x ->> 'summary' like '%AI Calling%') = 1 and count(*) filter (where x ->> 'demoId' in (test.ars('missed')::text, test.ars('cancelled')::text)) = 0
  from jsonb_array_elements(ba_demo_report(test.ars_today(), test.ars_today()) -> 'demos') x), 'the Business Associate''s report has it by itself, and no missed or cancelled demo');
select test.login('sa');
select test.check((select count(*) filter (where x ->> 'demoId' = test.ars('d')::text and x ->> 'actionItems' like '%quotation%' and not (x ? 'documentUrl')) = 1 and count(*) filter (where x ->> 'demoId' in (test.ars('missed')::text, test.ars('cancelled')::text)) = 0
  from jsonb_array_elements(ba_demo_reports(test.ars_today(), test.ars_today(), null, test.id('slt_ba1')) -> 'items') x), 'and so has HR''s, with nothing submitted');
select test.check(jsonb_array_length(ba_demo_reports(test.ars_today(), test.ars_today(), null, null, 'ARS Foods') -> 'items') = 1, 'found by the client''s name');
select test.login('slt_tc');
select test.check(coalesce(jsonb_array_length(ba_demo_reports(test.ars_today(), test.ars_today()) -> 'items'), 0) = 0, 'a Telecaller reads nobody''s');

-- nobody pressed End Demo: the summary still goes to HR, and the demo's status is left to its Business Associate
select set_config('request.jwt.claims', '', true);
update ba_demos set status = 'RESCHEDULED', ended_at = null where id = test.ars('d');
select test.login('sa');
select test.check((select x ->> 'summary' like '%AI Calling%' and (x ->> 'durationSeconds')::int = 1140 and (x ->> 'conducted')::boolean and x ->> 'demoStatus' = 'RESCHEDULED' from jsonb_array_elements(ba_demo_reports(test.ars_today(), test.ars_today(), null, test.id('slt_ba1')) -> 'items') x where x ->> 'demoId' = test.ars('d')::text), 'End Demo was not pressed: HR reads the summary and its length all the same');
select set_config('request.jwt.claims', '', true);
create temp table was on commit drop as select starts_at, ends_at from ba_demos where id = test.ars('d');
update ba_demos set starts_at = test.ars_at(5, '10:00'), ends_at = test.ars_at(5, '10:45') where id = test.ars('d');
select test.login('sa');
select test.check(jsonb_array_length(ba_demo_reports(test.ars_day(5), test.ars_day(5), null, test.id('slt_ba1')) -> 'items') = 0, 'moved to a coming date: not reported before it is held');
select set_config('request.jwt.claims', '', true);
update ba_demos set starts_at = w.starts_at, ends_at = w.ends_at, status = 'COMPLETED', ended_at = now() from was w where id = test.ars('d');

\echo '   whose words stand'
select test.login('slt_ba1');
select transcript_summary_update((select (test.ars_row() ->> 'summaryId')::uuid), '{"editedSummary":"My own words."}'::jsonb);
select test.check(r ->> 'summary' = 'My own words.' and r ->> 'actionItems' is null and (r ->> 'edited')::boolean, 'a summary its Business Associate edited stands alone') from test.ars_row() r;
select demo_notes_save(test.ars('d'), '{"summary":"Corrected in the report.","requirements":"","discussion":"A point.","actionItems":"Call on Friday.","followUp":""}'::jsonb);
update demo_meeting_notes set edited_at = now() + interval '1 second' where demo_id = test.ars('d');
select test.check(r ->> 'summary' = 'Corrected in the report.' and r ->> 'actionItems' = 'Call on Friday.' and r ->> 'requirements' is null, 'a later correction in the report wins') from test.ars_row() r;
reset role;
select test.check((select generated_summary like 'The meeting covered%' and transcript like 'ARS Asha%' from transcript_summaries where demo_id = test.ars('d')), 'the engine''s text and the transcript are kept');
update demo_meeting_notes set edited = null where demo_id = test.ars('d'); update transcript_summaries set edited_summary = null, generated_details = '{"evidence":[{"statement":"The client asked about the pricing."},{"statement":"The Business Associate committed to a visit."},{"statement":"The Business Associate committed to a visit."}]}' where demo_id = test.ars('d');
select test.check(r ->> 'summary' like 'The meeting covered AI Calling. The client wants%' and r ->> 'actionItems' = 'The Business Associate committed to a visit.', 'a summary from before the parts were kept: whole, with its next steps') from test.ars_row() r;
update transcript_summaries set generated_summary = null, processing_status = 'INSUFFICIENT' where demo_id = test.ars('d');
select test.check(r ->> 'syncStatus' = 'NOTES_UNAVAILABLE' and r ->> 'syncNote' like 'Too little was said%', 'nothing to summarise is said, not made up') from test.ars_row() r;
update demo_meeting_notes set original_text = 'Old notes', extracted = '{"summary":"What Google wrote."}', document_url = 'https://docs.google.com/document/d/x/edit', sync_status = 'SYNCED' where demo_id = test.ars('d');
insert into demo_meeting_notes (demo_id, original_text, extracted, document_url, sync_status) select test.ars('d'), 'Old notes', '{"summary":"What Google wrote."}', 'https://docs.google.com/document/d/x/edit', 'SYNCED' where not exists (select 1 from demo_meeting_notes where demo_id = test.ars('d'));
select test.check(r ->> 'source' = 'GEMINI' and r ->> 'summary' = 'What Google wrote.' and r ->> 'documentUrl' is not null, 'notes Google wrote before are still there, with their document') from test.ars_row() r;

\echo '   Google is asked for the times only'
insert into a values ('plain', test.ars_book('ARS Secret', 'slt_ba1', date_trunc('hour', now()) - interval '2 hours'));
update meetings set meet_link = 'https://meet.google.com/ars-bbbb-two', google_owner_id = test.id('slt_ba1') where source_id = test.ars('plain');
create or replace function test.ars_claimed(p uuid) returns text language sql as $$ select string_agg(x ->> 'kind', ',') from jsonb_array_elements(public.demo_notes_claim(25, p)) x $$;
select test.check(test.ars_claimed(test.ars('plain')) is null, 'without the permission to read Meet nothing is asked');
select test.check((select sync_status from demo_meeting_notes where demo_id = test.ars('plain')) <> 'PERMISSION_REQUIRED', 'and nobody is told to give one');
update google_calendar_connections set scopes = scopes || ' https://www.googleapis.com/auth/meetings.space.readonly https://www.googleapis.com/auth/meetings.space.settings https://www.googleapis.com/auth/documents.readonly' where profile_id = test.id('slt_ba1');
select test.check(test.ars_claimed(test.ars('plain')) = 'SYNC', 'who gave it before: when the meeting took place, never automatic notes');
insert into a values ('soon', test.ars_book('ARS Secret', 'slt_ba1', test.ars_at(4, '10:00')));
update meetings set meet_link = 'https://meet.google.com/ars-cccc-tre', google_owner_id = test.id('slt_ba1') where source_id = test.ars('soon');
select test.check(not exists (select 1 from jsonb_array_elements(demo_notes_claim(25)) x where x ->> 'kind' = 'CONFIGURE'), 'no coming demo has Gemini''s notes switched on');
rollback;
\echo '=== APPOINTO RESCHEDULE TESTS PASSED ==='

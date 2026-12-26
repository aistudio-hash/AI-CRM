-- Start / End on every upcoming demo, the Meet on the Google account connected now, and notes of short or early demos (20270622000100).
-- Uses the people of demo_meet_presenter_host_test.sql (runs after it). Synthetic data; safe to run again.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Demos started at any time'
reset role;
\i supabase/migrations/20270317000100_demo_pipeline_runtime.sql
\i supabase/migrations/20270608000100_demo_meeting_notes.sql
\i supabase/migrations/20270621000100_demo_meet_presenter_host.sql
\i supabase/migrations/20270622000100_demo_start_any_time.sql
\i supabase/migrations/20270622000100_demo_start_any_time.sql
grant execute on all functions in schema test to anon, authenticated, service_role;
set session_replication_role = replica;
delete from demo_meeting_notes where demo_id in (select id from ba_demos where title like 'ANY %');
delete from ba_demo_events where demo_id in (select id from ba_demos where title like 'ANY %');
delete from meetings where source_id in (select id from ba_demos where title like 'ANY %');
delete from ba_demos where title like 'ANY %';
delete from google_calendar_connections where profile_id = test.id('dmh_ba1');
insert into google_calendar_connections (profile_id, google_email, refresh_token_enc, connected_at, scopes) values (test.id('dmh_ba1'), 'old@example.com', 'v1:x:y:z', now() - interval '3 days',
  'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/meetings.space.readonly https://www.googleapis.com/auth/meetings.space.settings https://www.googleapis.com/auth/documents.readonly');
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by)
select test.dmh_contact('DMH Legacy'), v.t, now() + v.i, now() + v.i + interval '45 minutes', 'ONLINE', 'Google Meet', test.id('dmh_ba1'), v.s, test.id('dmh_tc')
  from (values ('ANY far', interval '3 days', 'SCHEDULED'), ('ANY other', interval '4 days', 'SCHEDULED'), ('ANY old', interval '-3 days', 'SCHEDULED'), ('ANY off', interval '5 days', 'CANCELLED')) v(t, i, s);
insert into meetings (kind, title, host_id, starts_at, ends_at, mode, meet_link, status, booked_via, source_type, source_id, google_event_id, google_owner_id, google_sync_status, google_synced_at)
select 'DEMO', d.title, d.assigned_to, d.starts_at, d.ends_at, 'GOOGLE_MEET', 'https://meet.google.com/' || v.code, 'SCHEDULED', 'SYSTEM', 'ba_demo', d.id, 'ev-' || v.code, d.assigned_to, 'SYNCED', now() - interval '2 days'
  from (values ('ANY far', 'fff-ffff-fff'), ('ANY other', 'ooo-oooo-ooo'), ('ANY old', 'ppp-pppp-ppp')) v(t, code) join ba_demos d on d.title = v.t;
set session_replication_role = origin;
create or replace function pg_temp.demo(p text) returns uuid language sql as $$ select id from public.ba_demos where title = p $$;
create or replace function pg_temp.sync(p text) returns text language sql as $$ select google_sync_status::text from public.meetings where source_id = pg_temp.demo(p) $$;
create or replace function pg_temp.n(p text) returns public.demo_meeting_notes language sql as $$ select n from public.demo_meeting_notes n where n.demo_id = pg_temp.demo(p) $$;
create temp table anyt as select title, id from ba_demos where title like 'ANY %';
grant select on anyt to authenticated;

\echo '   another Google account'
select public.mtg_connection_saved(test.id('dmh_ba2'));
select test.check(pg_temp.sync('ANY far') = 'SYNCED', 'someone else connecting Google changes nothing');
\i supabase/migrations/20270622000100_demo_start_any_time.sql
select test.check(pg_temp.sync('ANY far') = 'SYNCED', 'the one-time repair leaves a demo sent after the connection was made');
update google_calendar_connections set google_email = 'new@example.com', connected_at = now() where profile_id = test.id('dmh_ba1');
\i supabase/migrations/20270622000100_demo_start_any_time.sql
select test.check(pg_temp.sync('ANY far') = 'PENDING' and pg_temp.sync('ANY other') = 'PENDING' and pg_temp.sync('ANY old') = 'SYNCED', 'the one-time repair sends the upcoming demos made before the connection again, never a past one');
update meetings set google_sync_status = 'SYNCED' where source_id = pg_temp.demo('ANY far');
select public.mtg_connection_saved(test.id('dmh_ba1'));
select test.check(pg_temp.sync('ANY far') = 'PENDING' and pg_temp.sync('ANY old') = 'SYNCED', 'connecting Google sends that person''s upcoming demos to the account connected now');
select public.mtg_sync_done((select id from meetings where source_id = pg_temp.demo('ANY far')), (select version from meetings where source_id = pg_temp.demo('ANY far')), true, 'ev-new', 'primary', 'https://meet.google.com/nnn-nnnn-nnn', null, false, false, test.id('dmh_ba1'));
select test.check((select meet_link = 'https://meet.google.com/nnn-nnnn-nnn' and google_event_id = 'ev-new' from meetings where source_id = pg_temp.demo('ANY far')), 'the new event''s own Meet link replaces the old account''s');

\echo '   Start and End days before the time'
select public.demo_notes_claim(25) is not null;
update demo_meeting_notes set auto_notes = 'FAILED', auto_notes_error = 'refused', auto_notes_attempts = 5 where demo_id = pg_temp.demo('ANY far');
select test.login('dmh_ba1');
select test.check((select string_agg(x ->> 'title', ',' order by x ->> 'startsAt') from jsonb_array_elements(demo_day() -> 'upcoming') x where x ->> 'title' like 'ANY %') = 'ANY far,ANY other'
  and (select bool_and((x ->> 'canStart')::boolean) from jsonb_array_elements(demo_day() -> 'upcoming') x where x ->> 'title' like 'ANY %'), 'the coming days'' demos are listed, each can be started; past and cancelled ones are not');
select test.check((demo_notes_get((select id from anyt where title = 'ANY far')) ->> 'syncNote') like '%did not switch on automatic notes: refused%', 'notes that could not be switched on say so');
select test.must_fail($$select demo_notes_request_sync((select id from anyt where title = 'ANY far'))$$, 'no sync before it is started', 'not started');
select test.must_fail($$select demo_end((select id from anyt where title = 'ANY far'), true, true, null)$$, 'End needs Start', 'Start the demo first');
select test.check((demo_start((select id from anyt where title = 'ANY far')) ->> 'running')::boolean, 'a demo three days away is started');
select test.login('dmh_ba2');
select test.must_fail($$select demo_start((select id from anyt where title = 'ANY other'))$$, 'another Business Associate cannot start it', 'not found');
reset role;
create temp table j as select public.demo_notes_claim(1, pg_temp.demo('ANY far')) as v;
select test.check((select jsonb_array_length(v) = 1 and v -> 0 ->> 'kind' = 'CONFIGURE' from j), 'Start asks Google again to switch the notes on, also after five refusals');
select public.demo_notes_configured((pg_temp.n('ANY far')).id, 'nnn-nnnn-nnn', true);
select test.check(public.demo_notes_claim(1, pg_temp.demo('ANY far')) = '[]'::jsonb, 'once on, nothing more is asked at the start');
update meetings set google_sync_status = 'SYNCED' where source_id = pg_temp.demo('ANY far'); -- the worker's answer to the start itself
select public.mtg_connection_saved(test.id('dmh_ba1'));
select test.check((select meet_link from meetings where source_id = pg_temp.demo('ANY far')) = 'https://meet.google.com/nnn-nnnn-nnn' and pg_temp.sync('ANY far') <> 'PENDING', 'a running demo keeps its Meet');
select test.login('dmh_ba1');
select test.check((demo_end((select id from anyt where title = 'ANY far'), true, false, 'Wants 200 cards') ->> 'status') = 'COMPLETED', 'and ended two minutes later');
select test.check((select jsonb_build_object('s', v ->> 'summary', 'k', v ->> 'source') from (select demo_notes_get((select id from anyt where title = 'ANY far')) v) x) = '{"s":"Wants 200 cards","k":"MANUAL"}'::jsonb, 'what was written at End Demo is the note until Gemini''s arrive');
reset role;
delete from j; insert into j select public.demo_notes_claim(1, pg_temp.demo('ANY far'));
select test.check((select v -> 0 ->> 'kind' = 'SYNC' and (v -> 0 ->> 'startsAt')::timestamptz <= now() from j), 'the notes are looked up at once, from the real start');
select test.check(public.demo_notes_result((pg_temp.n('ANY far')).id, 'nnn-nnnn-nnn', '{"outcome":"NOT_STARTED"}') = 'SCHEDULED' and (pg_temp.n('ANY far')).sync_error like 'The demo has ended%', 'no meeting at Google: said, though the booked time is still to come');
select test.check(public.demo_notes_claim(25) is not null and (pg_temp.n('ANY far')).next_check_at < now() + interval '15 minutes', 'and it is not put off to the booked time');
select public.demo_notes_result((pg_temp.n('ANY far')).id, 'nnn-nnnn-nnn', jsonb_build_object('outcome', 'SYNCED', 'actualStart', now() - interval '2 minutes', 'actualEnd', now(), 'durationSeconds', 120, 'text', 'Gemini', 'extracted', jsonb_build_object('summary', 'Gemini summary')));
select test.login('dmh_ba1');
select test.check((demo_notes_get((select id from anyt where title = 'ANY far')) ->> 'summary') = 'Gemini summary' and (demo_notes_get((select id from anyt where title = 'ANY far')) ->> 'source') = 'GEMINI', 'a two-minute meeting''s Gemini notes are stored and take their place');
reset role;
\echo '=== DEMO START ANY TIME TESTS PASSED ==='

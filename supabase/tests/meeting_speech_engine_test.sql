-- How a meeting was transcribed, and times that were measured (20270625000100). Uses the people of demo_meeting_notes_test.sql and the clients of meeting_fixtures.sql; runs after meeting_assistant_test.sql. Safe to run again.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Meeting speech engine'
reset role;
\i supabase/tests/meeting_fixtures.sql
\i supabase/migrations/20270625000100_meeting_speech_engine.sql
\i supabase/migrations/20270625000100_meeting_speech_engine.sql
delete from public.meet_sessions; delete from public.meet_devices;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title like 'MS %'); delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title like 'MS %'); delete from public.ba_demos where title like 'MS %';
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, language, started_at, ended_at)
select c.id, v.t, now() - interval '2 minutes', now() + interval '20 minutes', 'ONLINE', test.id('pf_ba'), v.st, test.id('pf_ba'), 'hi', v.a, v.b
  from (values ('MS heard', 'SCHEDULED', null::timestamptz, null::timestamptz), ('MS clicked', 'COMPLETED', now() - interval '55 minutes', now())) v(t, st, a, b)
  cross join lateral (select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name in ('DN One', 'Rahul') limit 1) c;
insert into public.meetings (kind, title, host_id, starts_at, ends_at, mode, meet_link, status, booked_via, source_type, source_id)
select 'DEMO', d.title, d.assigned_to, d.starts_at, d.ends_at, 'GOOGLE_MEET', 'https://meet.google.com/sss-aaaa-one', 'SCHEDULED', 'SYSTEM', 'ba_demo', d.id from public.ba_demos d where d.title = 'MS heard';
set session_replication_role = origin;
create temp table sv (k text primary key, v jsonb);
grant all on sv to authenticated, service_role;
create or replace function pg_temp.k(n int) returns text language sql as $$ select repeat(n::text, 64) $$;
create or replace function pg_temp.s() returns uuid language sql as $$ select (v ->> 'sessionId')::uuid from sv where k = 's' $$;
create or replace function pg_temp.e(more jsonb default '{}') returns jsonb language sql as $$ select '{"method":"SPEECH","model":"turbo-f16","state":"LISTENING","mic":"ON","tab":"ON","micSpeechMs":1000,"tabSpeechMs":2000,"audioMs":3000,"processedMs":900,"unclear":1,"echoes":0,"gaps":[]}'::jsonb || more $$;
set role authenticated;
select test.login('dmh_ba1'); select public.meet_device_connect(pg_temp.k(5)) is not null as c \gset
select test.login('pf_ba'); select public.meet_device_connect(pg_temp.k(4)) is not null as c \gset
set role service_role;
insert into sv select 's', public.meet_ext_start(pg_temp.k(4), d.id, 'sss-aaaa-one') from public.ba_demos d where d.title = 'MS heard';
select public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e()) is not null as c \gset
select test.check((select v ->> 'state' = 'DONE' and (v ->> 'tabSpeechMs')::int = 5000 and jsonb_array_length(v -> 'gaps') = 1 from public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e('{"state":"DONE","tabSpeechMs":5000,"gaps":[{"from":"x","to":"y","reason":"TOO_SLOW"}]}')) v), 'how it was transcribed is kept, one row a meeting, the latest');
select test.must_fail($$select public.meet_ext_engine(pg_temp.k(5), pg_temp.s(), pg_temp.e())$$, 'another Business Associate''s extension cannot write it', 'Meeting not found');
select test.must_fail($$select public.meet_ext_engine(pg_temp.k(9), pg_temp.s(), pg_temp.e())$$, 'nor an unknown key', 'not connected');
set role authenticated;
select test.must_fail($$select * from public.meet_session_engine$$, 'the table cannot be read', 'permission denied');
select test.must_fail($$select public.meet_engine_read(pg_temp.s())$$, 'nor the server''s function called', 'permission denied');
select test.login('pf_ba');
select test.check(public.meet_engine_get(pg_temp.s()) ->> 'method' = 'SPEECH', 'its Business Associate reads it');
insert into sv select 'a', public.meet_activity_list();
select test.check((select x -> 'seconds' = 'null' and x ->> 'summaryStatus' = 'NOT_CAPTURED' and x ->> 'meetingStatus' = 'COMPLETED' from sv, jsonb_array_elements(v -> 'items') x join public.ba_demos d on d.id = (x ->> 'demoId')::uuid where k = 'a' and d.title = 'MS clicked'), '55 minutes between Start Demo and End Demo are no meeting time');
select test.check((select x ->> 'method' = 'SPEECH' from sv, jsonb_array_elements(v -> 'items') x where k = 'a' and x ->> 'sessionId' = pg_temp.s()::text) and (select (v -> 'cards' ->> 'measured')::int = 0 and (v -> 'cards' ->> 'totalSeconds')::int = 0 from sv where k = 'a'), 'and are in no total');
select test.login('dmh_ba1');
select test.must_fail($$select public.meet_engine_get(pg_temp.s())$$, 'another Business Associate does not', 'Meeting not found');
select test.login('dmh_tc');
select test.must_fail($$select public.meet_engine_get(pg_temp.s())$$, 'nor a Telecaller', 'for Business Associates');
reset role;
select test.check(not has_function_privilege('anon', 'public.meet_ext_engine(text, uuid, jsonb)', 'execute') and not has_function_privilege('anon', 'public.meet_engine_get(uuid)', 'execute'), 'signed-out visitors reach nothing');
delete from public.meet_sessions; delete from public.meet_devices;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title like 'MS %'); delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title like 'MS %'); delete from public.ba_demos where title like 'MS %';
set session_replication_role = origin;
\i supabase/tests/meeting_fixtures_remove.sql
\echo '=== MEETING SPEECH ENGINE TESTS PASSED ==='

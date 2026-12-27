-- Which language packs a meeting was transcribed with and what went wrong (20270626000100). Uses the people of demo_meeting_notes_test.sql and the clients of meeting_fixtures.sql; runs after meeting_speech_engine_test.sql. Safe to run again.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Meeting languages'
reset role;
\i supabase/tests/meeting_fixtures.sql
delete from public.meet_sessions; delete from public.meet_devices;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title = 'ML heard'); delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title = 'ML heard'); delete from public.ba_demos where title = 'ML heard';
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, language)
select c.id, 'ML heard', now() - interval '2 minutes', now() + interval '20 minutes', 'ONLINE', test.id('pf_ba'), 'SCHEDULED', test.id('pf_ba'), 'ta' from (select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name in ('DN One', 'Rahul') limit 1) c;
insert into public.meetings (kind, title, host_id, starts_at, ends_at, mode, meet_link, status, booked_via, source_type, source_id)
select 'DEMO', d.title, d.assigned_to, d.starts_at, d.ends_at, 'GOOGLE_MEET', 'https://meet.google.com/mmm-llll-one', 'SCHEDULED', 'SYSTEM', 'ba_demo', d.id from public.ba_demos d where d.title = 'ML heard';
set session_replication_role = origin;
drop table if exists lv; create temp table lv (k text primary key, v jsonb); grant all on lv to authenticated, service_role;
create or replace function pg_temp.k(n int) returns text language sql as $$ select repeat(n::text, 64) $$;
create or replace function pg_temp.s() returns uuid language sql as $$ select (v ->> 'sessionId')::uuid from lv where k = 's' $$;
create or replace function pg_temp.e(more jsonb default '{}') returns jsonb language sql as $$ select '{"method":"SPEECH","model":"swift","state":"LISTENING","mic":"ON","tab":"ON","micSpeechMs":1000,"tabSpeechMs":2000,"audioMs":3000,"processedMs":900,"unclear":1,"echoes":0,"gaps":[]}'::jsonb || more $$;
set role authenticated; select test.login('dmh_ba1'); select public.meet_device_connect(pg_temp.k(5)) is not null as c \gset
select test.login('pf_ba'); select public.meet_device_connect(pg_temp.k(4)) is not null as c \gset
set role service_role;
insert into lv select 's', public.meet_ext_start(pg_temp.k(4), d.id, 'mmm-llll-one') from public.ba_demos d where d.title = 'ML heard';
-- a meeting of version 1.1.1, stored before this migration
select public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e()) is not null as c \gset
reset role;
\i supabase/migrations/20270626000100_meeting_languages.sql
\i supabase/migrations/20270626000100_meeting_languages.sql
set role authenticated; select test.login('pf_ba');
select test.check((select v ->> 'model' = 'swift' and v -> 'packs' = '[]' and (v ->> 'unsure')::int = 0 and v -> 'diagnostics' = '[]' and (v ->> 'tabSpeechMs')::int = 2000 from public.meet_engine_get(pg_temp.s()) v), 'a meeting recorded before the migration stays as it was');
set role service_role;
select test.check((select v -> 'packs' = '["shruti-ta","omni"]' and (v ->> 'unsure')::int = 3 and v #>> '{diagnostics,0,code}' = 'DELAYED' from public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e('{"model":"omni","packs":["shruti-ta","omni"],"unsure":3,"diagnostics":[{"at":"2026-12-28T05:00:00Z","code":"DELAYED","detail":"40 seconds behind"}]}')) v), 'the language packs in their order, unsure sentences and what went wrong are kept');
select test.check((select v -> 'packs' = '[]' and v ->> 'model' = 'swift' from public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e()) v), 'an extension of version 1.1.1 is still accepted');
select test.must_fail(format($$select public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e(jsonb_build_object('diagnostics', jsonb_build_array(%L))))$$, repeat('x', 21000)), 'no room for anything long: no transcript can be hidden there', 'meet_session_engine_diagnostics_check');
select test.must_fail($$select public.meet_ext_engine(pg_temp.k(5), pg_temp.s(), pg_temp.e())$$, 'another Business Associate''s extension cannot write it', 'Meeting not found');
select test.must_fail($$select public.meet_ext_engine(pg_temp.k(9), pg_temp.s(), pg_temp.e())$$, 'nor an unknown key', 'not connected');
set role authenticated;
select test.must_fail($$select packs from public.meet_session_engine$$, 'the table cannot be read', 'permission denied');
select test.must_fail($$select public.meet_ext_engine(pg_temp.k(4), pg_temp.s(), pg_temp.e())$$, 'nor the extension''s function called by a signed-in person', 'permission denied');
select test.login('dmh_ba1'); select test.must_fail($$select public.meet_engine_get(pg_temp.s())$$, 'another Business Associate does not read it', 'Meeting not found');
select test.login('dmh_tc'); select test.must_fail($$select public.meet_engine_get(pg_temp.s())$$, 'nor a Telecaller', 'for Business Associates');
reset role;
select test.check(not has_function_privilege('anon', 'public.meet_ext_engine(text, uuid, jsonb)', 'execute') and not has_function_privilege('authenticated', 'private.meet_engine_row(uuid)', 'execute'), 'signed-out visitors reach nothing');
delete from public.meet_sessions; delete from public.meet_devices;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title = 'ML heard'); delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title = 'ML heard'); delete from public.ba_demos where title = 'ML heard';
set session_replication_role = origin;
\i supabase/tests/meeting_fixtures_remove.sql
\echo '=== MEETING LANGUAGES TESTS PASSED ==='

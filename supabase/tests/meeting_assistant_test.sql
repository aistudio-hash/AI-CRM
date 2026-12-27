-- Amuwa Meeting Assistant (20270624000100): the extension's key, one session per demo however often it reconnects, consent, nothing twice, the end of a meeting,
-- the broken-off ones, Meeting activity, and who is refused. Uses the people of demo_meeting_notes_test.sql and the demos of meeting_fixtures.sql. Safe to run again.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Amuwa Meeting Assistant'
reset role;
\i supabase/tests/meeting_fixtures.sql
\i supabase/migrations/20270624000100_meeting_assistant.sql
\i supabase/migrations/20270624000100_meeting_assistant.sql
delete from public.meet_sessions; delete from public.meet_devices; delete from public.transcript_summaries;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title like 'MA %'); delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title like 'MA %'); delete from public.ba_demos where title like 'MA %';
set session_replication_role = origin;
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by, language)
select c.id, v.t, v.s, v.s + interval '30 minutes', 'ONLINE', test.id(v.who), 'SCHEDULED', test.id('pf_ba'), 'hi'
  from (values ('MA now', now() + interval '10 minutes', 'pf_ba'), ('MA later', now() + interval '3 days', 'pf_ba'), ('MA other', now() + interval '20 minutes', 'dmh_ba1')) v(t, s, who)
  cross join lateral (select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'DN One' limit 1) c;
update public.meetings m set meet_link = 'https://meet.google.com/' || v.code || '?authuser=0', google_event_id = 'ev-' || v.code
  from (values ('MA now', 'mmm-aaaa-now'), ('MA later', 'mmm-aaaa-ltr'), ('MA other', 'mmm-aaaa-oth')) v(t, code) join public.ba_demos d on d.title = v.t where m.source_type = 'ba_demo' and m.source_id = d.id;
create temp table md as select title, id from public.ba_demos where title like 'MA %';
create temp table mv (k text primary key, v jsonb);
grant all on md, mv to authenticated, service_role;
create or replace function pg_temp.k(n int) returns text language sql as $$ select repeat(n::text, 64) $$;
create or replace function pg_temp.d(t text) returns uuid language sql as $$ select id from md where title = t $$;
create or replace function pg_temp.s() returns uuid language sql as $$ select (v ->> 'sessionId')::uuid from mv where k = 'start' $$;
create or replace function pg_temp.u(n int) returns text language sql as $$ select '00000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create or replace function pg_temp.ev(n int, kind text, ago interval) returns jsonb language sql as $$ select jsonb_build_object('id', pg_temp.u(n), 'kind', kind, 'at', now() - ago) $$;
create or replace function pg_temp.cap(n int, ver int, t text, ago interval) returns jsonb language sql as $$
  select jsonb_build_object('id', pg_temp.u(n), 'seq', n, 'version', ver, 'speaker', 'Rahul', 'speakerId', null, 'self', false, 'text', t, 'language', 'hi', 'startedAt', now() - ago, 'endedAt', now() - ago + interval '2 seconds') $$;
create or replace function pg_temp.batch(e jsonb, c jsonb default '[]', more jsonb default '{}') returns jsonb language sql as $$ select jsonb_build_object('sentAt', now(), 'connected', true, 'events', e, 'captions', c) || more $$;
create or replace function pg_temp.done(more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('final', true, 'reason', 'LEFT_CALL', 'joinedAt', now() - interval '10 minutes', 'endedAt', now(), 'clientJoinedAt', now() - interval '8 minutes', 'presenceKnown', true, 'connectedSeconds', 600, 'waitingSeconds', 120,
    'interactionSeconds', 480, 'disconnectedSeconds', 0, 'captureSeconds', 470, 'rejoins', 0, 'incomplete', '[]'::jsonb, 'summaryLanguage', 'AUTO', 'transcript', 'Rahul: Yes.',
    'generated', jsonb_build_object('summary', 'Generated.', 'engineVersion', '1.1.0', 'details', '{}'::jsonb)) || more $$;

\echo '   the key'
set role authenticated;
select test.login('dmh_tc');
select test.must_fail($$select public.meet_device_connect(pg_temp.k(9))$$, 'a Telecaller cannot connect the extension', 'for Business Associates');
select test.must_fail($$select public.meet_activity_list()$$, 'nor open Meeting activity', 'for Business Associates');
select test.login('pf_ba');
insert into mv select 'dev', public.meet_device_connect(pg_temp.k(1));
select test.login('dmh_ba1');
select public.meet_device_connect(pg_temp.k(2)) is not null as c \gset
select test.must_fail($$select public.meet_ext_appointments(pg_temp.k(1))$$, 'a signed-in person cannot call the extension''s functions, not even with a key', 'permission denied');
select test.must_fail($$select * from public.meet_session_captions$$, 'nor read the tables', 'permission denied');
set role service_role;
select test.must_fail($$select public.meet_ext_appointments(pg_temp.k(3))$$, 'an unknown key is refused', 'not connected');
insert into mv select 'app', public.meet_ext_appointments(pg_temp.k(1));
select test.check((select count(*) filter (where x ->> 'code' = 'mmm-aaaa-now' and x ->> 'language' = 'hi') = 1 and count(*) filter (where x ->> 'code' in ('mmm-aaaa-oth')) = 0 from mv, jsonb_array_elements(v -> 'demos') x where k = 'app'), 'the extension sees its owner''s demos with their Meet codes and language, and nobody else''s');

\echo '   one session'
select test.must_fail($$select public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA other'), 'mmm-aaaa-oth')$$, 'a demo of another Business Associate is refused', 'not booked with you');
select test.must_fail($$select public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA now'), 'xyz-abcd-xyz')$$, 'another Google Meet is refused: a personal meeting never becomes a demo', 'not the one of the demo');
insert into mv select 'start', public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA now'), 'mmm-aaaa-now');
select test.check((public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA now'), 'mmm-aaaa-now')) ->> 'sessionId' = pg_temp.s()::text, 'joining again finds the same session');
reset role;
select test.check((select s.lead_id is not null and s.department_id is not null and s.meeting_id is not null and s.google_event_id = 'ev-mmm-aaaa-now' and s.booked_by is not null and s.meeting_status = 'WAITING' from public.meet_sessions s where s.id = pg_temp.s()), 'the appointment''s ids are kept on it; waiting for the client');
select test.check((select started_at is not null and status = 'SCHEDULED' and ended_at is null from public.ba_demos where title = 'MA now'), 'the demo is started, and how it went is still for its Business Associate to say');
select test.check((select m.google_event_id = 'ev-mmm-aaaa-now' and m.meet_link like '%mmm-aaaa-now%' and m.host_id = test.id('pf_ba') from public.meetings m where m.source_id = pg_temp.d('MA now')), 'the calendar event, the link and the organiser are as they were');
set role service_role;
select public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA later'), 'mmm-aaaa-ltr') is not null as c \gset
reset role;
select test.check((select started_at is null from public.ba_demos where title = 'MA later'), 'opening the Meet of a demo days ahead does not start it');

\echo '   what was said'
set role service_role;
select test.must_fail($$select public.meet_ext_sync(pg_temp.k(1), pg_temp.s(), pg_temp.batch('[]', jsonb_build_array(pg_temp.cap(1, 1, 'Hello', '1 minute'))))$$, 'nothing is kept before the participants agreed', 'agreed to it');
select public.meet_ext_sync(pg_temp.k(1), pg_temp.s(), pg_temp.batch(jsonb_build_array(pg_temp.ev(101, 'JOINED', '9 minutes'), pg_temp.ev(102, 'PEER_JOINED', '8 minutes'), pg_temp.ev(103, 'CONSENT', '8 minutes')),
  jsonb_build_array(pg_temp.cap(1, 1, 'We need', '7 minutes'), pg_temp.cap(1, 2, 'We need a CRM', '7 minutes'), pg_temp.cap(2, 1, 'Yes.', '6 minutes')), '{"transcriptStatus":"CAPTURING","language":"hi"}')) ->> 'meetingStatus' = 'IN_PROGRESS' as c \gset
select test.check(:'c'::boolean, 'the client is there: in progress');
select public.meet_ext_sync(pg_temp.k(1), pg_temp.s(), pg_temp.batch(jsonb_build_array(pg_temp.ev(103, 'CONSENT', '8 minutes')), jsonb_build_array(pg_temp.cap(1, 1, 'We need', '7 minutes'), pg_temp.cap(2, 1, 'Yes.', '6 minutes')))) is not null as c \gset
select test.check((select jsonb_array_length(v -> 'captions') = 2 and v -> 'captions' -> 0 ->> 'text' = 'We need a CRM' and jsonb_array_length(v -> 'events') = 3 from public.meet_ext_material(pg_temp.k(1), pg_temp.s()) v), 'a batch sent twice changes nothing, and an older version never replaces a newer one');
select test.must_fail($$select public.meet_ext_sync(pg_temp.k(2), pg_temp.s(), pg_temp.batch('[]'))$$, 'another Business Associate''s extension cannot write into it', 'Meeting not found');
select test.must_fail($$select public.meet_ext_material(pg_temp.k(2), pg_temp.s())$$, 'nor read it', 'Meeting not found');
select public.meet_ext_sync(pg_temp.k(1), pg_temp.s(), pg_temp.batch(jsonb_build_array(pg_temp.ev(104, 'CONSENT_WITHDRAWN', '3 minutes')), jsonb_build_array(pg_temp.cap(3, 1, 'After no', '1 minute')))) is not null as c \gset
select test.check((select jsonb_array_length(v -> 'captions') = 2 from public.meet_ext_material(pg_temp.k(1), pg_temp.s()) v), 'what was said after the permission was withdrawn is not kept, whatever the browser sends');

\echo '   the end'
insert into mv select 'end', public.meet_ext_finish(pg_temp.k(1), pg_temp.s(), pg_temp.done());
select test.check((select v ->> 'meetingStatus' = 'COMPLETED' and v ->> 'transcriptStatus' = 'SYNCHRONISED' and v ->> 'summaryStatus' = 'GENERATED' from mv where k = 'end'), 'completed, with its summary');
select test.check((public.meet_ext_finish(pg_temp.k(1), pg_temp.s(), pg_temp.done()) ->> 'summaryId') = (select v ->> 'summaryId' from mv where k = 'end'), 'the end sent twice: the same summary');
reset role;
select test.check((select count(*) = 1 and bool_and(source = 'EXTENSION' and duration_minutes = 10 and lead_id is not null) from public.transcript_summaries), 'one record, in the phase 1 table');
set role authenticated; select test.login('pf_ba');
select public.transcript_summary_update((select (v ->> 'summaryId')::uuid from mv where k = 'end'), '{"editedSummary":"My words.","reviewed":true}') is not null as c \gset
set role service_role;
select public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA now'), 'mmm-aaaa-now') is not null as c \gset
select public.meet_ext_finish(pg_temp.k(1), pg_temp.s(), pg_temp.done('{"transcript":"Rahul: Yes.\nRahul: One more thing.","rejoins":1}')) is not null as c \gset
reset role;
select test.check((select count(*) = 1 and bool_and(transcript like '%One more thing.' and edited_summary = 'My words.' and review_status = 'DRAFT') from public.transcript_summaries), 'back in the meeting: the same record goes on, the person''s own text is kept and is to be read again');
select test.must_fail($$update public.transcript_summaries set transcript = 'x'$$, 'the transcript still cannot be changed otherwise', 'cannot be changed');

\echo '   broken off, failed, missed'
set role service_role;
select public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA now'), 'mmm-aaaa-now') is not null as c \gset
select test.check(public.meet_sessions_claim(5) = '[]'::jsonb, 'a meeting that is running is left alone');
reset role; update public.meet_sessions set last_seen_at = now() - interval '6 minutes' where id = pg_temp.s(); set role service_role;
select test.check((select jsonb_array_length(v) = 1 and v -> 0 ->> 'sessionId' = pg_temp.s()::text from public.meet_sessions_claim(5) v) and public.meet_sessions_claim(5) = '[]'::jsonb, 'after the reconnection time it is closed, once');
select test.check((public.meet_sessions_finish(pg_temp.s(), pg_temp.done(jsonb_build_object('lastSeenAt', now() - interval '20 minutes'))) ->> 'skipped')::boolean, 'it came back in the meantime: it is not closed');
select test.check(public.meet_sessions_finish(pg_temp.s(), pg_temp.done(jsonb_build_object('lastSeenAt', now(), 'generated', null, 'error', 'No.', 'transcript', 'Rahul: Yes. More.'))) ->> 'summaryStatus' = 'FAILED', 'a summary that failed is said');
reset role; update public.meet_sessions set summary_after = now() - interval '1 minute' where id = pg_temp.s(); set role service_role;
select test.check(jsonb_array_length(public.meet_sessions_claim(5)) = 1, 'and tried again');
select test.check((public.meet_ext_finish(pg_temp.k(1), (select (public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA later'), 'mmm-aaaa-ltr') ->> 'sessionId')::uuid), pg_temp.done('{"transcript":null,"generated":null,"clientJoinedAt":null}'))) ->> 'meetingStatus' = 'MISSED', 'nobody else came, and it could be seen: missed');
select test.check((public.meet_ext_finish(pg_temp.k(1), (select (public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA later'), 'mmm-aaaa-ltr') ->> 'sessionId')::uuid), pg_temp.done('{"transcript":null,"generated":null}'))) ->> 'meetingStatus' = 'COMPLETED', 'held without a transcript: completed, never missed');

\echo '   Meeting activity'
set role authenticated; select test.login('pf_ba');
insert into mv select 'act', public.meet_activity_list(jsonb_build_object('from', (now() at time zone 'Asia/Kolkata')::date - 5, 'to', (now() at time zone 'Asia/Kolkata')::date + 5));
select test.check((select (v ->> 'connected')::boolean and (v -> 'cards' ->> 'completed')::int >= 2 and (v -> 'cards' ->> 'totalSeconds')::int >= 1200 from mv where k = 'act'), 'the cards count the period');
select test.check((select x ->> 'meetingStatus' = 'COMPLETED' and (x ->> 'seconds')::int = 600 and x ->> 'summaryId' is not null from mv, jsonb_array_elements(v -> 'items') x where k = 'act' and x ->> 'sessionId' = pg_temp.s()::text), 'the demo with its real duration');
select test.check((select count(*) = (v ->> 'total')::int and bool_and(x ->> 'meetingStatus' = 'MISSED') from public.meet_activity_list(jsonb_build_object('from', (now() at time zone 'Asia/Kolkata')::date - 5, 'meetingStatus', 'MISSED')) v, jsonb_array_elements(v -> 'items') x group by v), 'filtered by status');
select test.must_fail($$select public.meet_activity_list('{"from":"2020-01-01","to":"2026-01-01"}')$$, 'at most a year', 'at most one year');
select test.check((public.meet_session_get(pg_temp.s()) -> 'captions' -> 0 ->> 'text') = 'We need a CRM', 'the captured captions can be read');
select test.check((public.meet_join_prepare(pg_temp.d('MA later')) ->> 'code') = 'mmm-aaaa-ltr', 'Join in the CRM names the appointment');
reset role; update public.ba_demos set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day', status = 'RESCHEDULED' where title = 'MA later'; set role authenticated;
select test.check((select count(*) = 2 and count(*) filter (where x ->> 'meetingStatus' = 'RESCHEDULED') = 1 from public.meet_activity_list(jsonb_build_object('from', (now() at time zone 'Asia/Kolkata')::date, 'to', (now() at time zone 'Asia/Kolkata')::date + 9)) v, jsonb_array_elements(v -> 'items') x where x ->> 'demoId' = pg_temp.d('MA later')::text), 'a moved demo: the meeting held at the old time and the new appointment');
select test.login('dmh_ba1');
select test.must_fail($$select public.meet_session_get(pg_temp.s())$$, 'another Business Associate opens nothing', 'Meeting not found');
select test.must_fail($$select public.meet_session_material(pg_temp.s())$$, 'nor retries it', 'Meeting not found');
select test.must_fail($$select public.meet_join_prepare(pg_temp.d('MA now'))$$, 'nor joins as its Business Associate', 'not booked with you');
select test.check(not exists (select 1 from public.meet_activity_list(jsonb_build_object('from', (now() at time zone 'Asia/Kolkata')::date - 5, 'to', (now() at time zone 'Asia/Kolkata')::date + 5)) v, jsonb_array_elements(v -> 'items') x where x ->> 'demoId' = pg_temp.d('MA now')::text), 'nor sees it in the list');
reset role; update public.ba_demos set assigned_to = test.id('dmh_ba1') where title = 'MA later'; set role service_role;
select test.must_fail($$select public.meet_ext_start(pg_temp.k(1), pg_temp.d('MA later'), 'mmm-aaaa-ltr')$$, 'a demo that went to somebody else is refused to the one before', 'not booked with you');

\echo '   the key ends'
set role authenticated; select test.login('pf_ba');
select public.meet_device_revoke() is not null as c \gset
set role service_role;
select test.must_fail($$select public.meet_ext_appointments(pg_temp.k(1))$$, 'a disconnected browser reaches nothing', 'not connected');
reset role; update public.profiles set status = 'SUSPENDED' where id = test.id('dmh_ba1'); set role service_role;
select test.must_fail($$select public.meet_ext_appointments(pg_temp.k(2))$$, 'nor does the browser of somebody who left', 'not connected');
reset role; update public.profiles set status = 'ACTIVE' where id = test.id('dmh_ba1');
select test.check(not has_function_privilege('anon', 'public.meet_device_connect(text, text)', 'execute') and not has_function_privilege('anon', 'public.meet_ext_sync(text, uuid, jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.meet_sessions_claim(integer)', 'execute'), 'signed-out visitors reach nothing');
select test.check(not exists (select 1 from public.audit_logs where metadata::text like '%We need a CRM%'), 'the audit log never holds what was said');
delete from public.meet_sessions; delete from public.meet_devices; delete from public.transcript_summaries;
set session_replication_role = replica;
delete from public.meetings where source_id in (select id from public.ba_demos where title like 'MA %'); delete from public.ba_demo_events where demo_id in (select id from public.ba_demos where title like 'MA %'); delete from public.ba_demos where title like 'MA %';
set session_replication_role = origin;
\i supabase/tests/meeting_fixtures_remove.sql
\echo '=== AMUWA MEETING ASSISTANT TESTS PASSED ==='

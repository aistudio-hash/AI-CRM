-- Demo meeting notes (20270608000100): the sync's states, one row per demo however often it is synced, the original kept apart from the edits, the
-- daily report's facts, the summaries of a submitted report and of Employee Performance, and who may read or change what.
-- Uses the people of employee_performance_test.sql (runs right after it).
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Demo meeting notes'
reset role;
\i supabase/migrations/20270608000100_demo_meeting_notes.sql
\i supabase/migrations/20270608000100_demo_meeting_notes.sql

-- fixtures: five demos of the Associate on two clients (triggers off: no real booking, mail or message)
set session_replication_role = replica;
delete from public.quotation_negotiations where quotation_no = 'DN-Q1';
delete from public.quotation_proposals where quotation_no = 'DN-Q1';
delete from public.ba_quotations where quotation_no = 'DN-Q1';
delete from public.demo_meeting_notes;
delete from public.ba_contact_events where note like 'Demo meeting notes%';
delete from public.google_calendar_connections where profile_id = test.id('pf_ba');
delete from public.meetings where source_id in (select id from public.ba_demos where title like 'DN %');
delete from public.ba_demos where title like 'DN %';
delete from public.ba_contacts where lead_id in (select id from public.customers where name in ('DN One', 'DN Two'));
delete from public.customers where name in ('DN One', 'DN Two');
delete from public.work_reports where title = 'DN report';
insert into public.customers (owner_id, team_id, department_id, name, company, phone, lifecycle_stage)
select test.id('pf_ba'), test.team('mpillar', 'Sales'), test.dept('mpillar'), n, co, ph, 'LEAD' from (values ('DN One', 'DN Foods', '9899200001'), ('DN Two', 'DN 100% Tiles', '9899200002')) v(n, co, ph);
insert into public.ba_contacts (lead_id, department_id, team_id, assigned_to, assigned_at, next_follow_up)
select l.id, test.dept('mpillar'), test.team('mpillar', 'Sales'), test.id('pf_ba'), now() - interval '50 days', (now() at time zone 'Asia/Kolkata')::date + 2 from public.customers l where l.name in ('DN One', 'DN Two');
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, created_by)
select c.id, v.t, v.s, v.s + interval '10 minutes', v.m, test.id('pf_ba'), v.st, test.id('pf_ba')
  from (values ('DN One', 'DN held', now() - interval '20 minutes', 'ONLINE', 'COMPLETED'), ('DN Two', 'DN next', now() + interval '1 day', 'ONLINE', 'SCHEDULED'),
               ('DN Two', 'DN office', now() - interval '3 days', 'IN_PERSON', 'COMPLETED'), ('DN Two', 'DN never', now() - interval '2 days', 'ONLINE', 'SCHEDULED'),
               ('DN Two', 'DN off', now() - interval '1 day', 'ONLINE', 'CANCELLED')) v(n, t, s, m, st)
  join public.customers l on l.name = v.n join public.ba_contacts c on c.lead_id = l.id;
insert into public.meetings (kind, title, host_id, starts_at, ends_at, mode, meet_link, status, booked_via, source_type, source_id, google_event_id, google_owner_id)
select 'DEMO', d.title, d.assigned_to, d.starts_at, d.ends_at, 'GOOGLE_MEET', 'https://meet.google.com/' || v.code, 'SCHEDULED', 'SYSTEM', 'ba_demo', d.id, 'ev-' || v.code, d.assigned_to
  from (values ('DN held', 'aaa-aaaa-aaa'), ('DN next', 'bbb-bbbb-bbb'), ('DN never', 'ccc-cccc-ccc'), ('DN off', 'ddd-dddd-ddd')) v(t, code) join public.ba_demos d on d.title = v.t;
set session_replication_role = origin;
create or replace function pg_temp.demo(p text) returns uuid language sql as $$ select id from public.ba_demos where title = p $$;
create or replace function pg_temp.n(p text) returns public.demo_meeting_notes language sql as $$ select n from public.demo_meeting_notes n where n.demo_id = pg_temp.demo(p) $$;
create or replace function pg_temp.put(p text, p_json jsonb) returns text language sql as $$ select public.demo_notes_result((pg_temp.n(p)).id, (pg_temp.n(p)).meeting_code, p_json) $$;
create temp table ids as select title, id from public.ba_demos where title like 'DN %';
grant select on ids to authenticated;

\echo '   the sync: permission first'
select test.check(public.demo_notes_claim(20) = '[]'::jsonb, 'an organiser who has not connected Google: nothing is asked of Google');
select test.check((pg_temp.n('DN held')).sync_status = 'PERMISSION_REQUIRED' and (pg_temp.n('DN next')).sync_status = 'SCHEDULED' and (pg_temp.n('DN off')).id is null,
  'a demo that is due says the permission is missing; a coming one is Scheduled; a cancelled demo has no row');
insert into public.google_calendar_connections (profile_id, google_email, refresh_token_enc, scopes) values (test.id('pf_ba'), 'ba@example.com', 'x', 'openid https://www.googleapis.com/auth/calendar.events');
select test.check(public.demo_notes_claim(20) = '[]'::jsonb and private.demo_notes_google(test.id('pf_ba')) = 'NEEDS_PERMISSION', 'a calendar-only connection is not enough');
update public.google_calendar_connections set scopes = scopes || ' https://www.googleapis.com/auth/meetings.space.readonly https://www.googleapis.com/auth/meetings.space.settings https://www.googleapis.com/auth/documents.readonly' where profile_id = test.id('pf_ba');
create temp table claim as select public.demo_notes_claim(20) as v;
select test.check((select count(*) filter (where j ->> 'kind' = 'SYNC') = 2 and count(*) filter (where j ->> 'kind' = 'CONFIGURE' and j ->> 'meetingCode' = 'bbb-bbbb-bbb') = 1 and count(*) = 3
                     from claim, jsonb_array_elements(v) j), 'once allowed: the two past demos are looked up and automatic notes are switched on for the coming one');
select test.check(public.demo_notes_claim(20) = '[]'::jsonb, 'a second run at the same moment claims nothing again');

\echo '   the states'
select public.demo_notes_configured((pg_temp.n('DN next')).id, 'bbb-bbbb-bbb', true);
select test.check((pg_temp.n('DN next')).auto_notes = 'ON', 'automatic notes are recorded as switched on');
select test.check(pg_temp.put('DN held', '{"outcome":"NOT_STARTED"}') = 'SCHEDULED' and (pg_temp.n('DN held')).sync_error like '%no meeting on this link yet%', 'the time has passed but Google shows no meeting: still Scheduled, never completed by the clock');
select test.check(pg_temp.put('DN held', jsonb_build_object('outcome', 'IN_PROGRESS', 'actualStart', now() - interval '18 minutes')) = 'IN_PROGRESS' and (pg_temp.n('DN held')).actual_end is null, 'In progress');
select test.check(pg_temp.put('DN held', jsonb_build_object('outcome', 'AWAITING', 'actualStart', now() - interval '18 minutes', 'actualEnd', now() - interval '5 minutes', 'durationSeconds', 780)) = 'AWAITING_NOTES'
  and (pg_temp.n('DN held')).next_check_at between now() + interval '4 minutes' and now() + interval '6 minutes', 'Awaiting notes: looked up again in five minutes');
select test.check(pg_temp.put('DN held', '{"outcome":"ERROR","retry":true,"error":"Google is busy"}') = 'SYNC_FAILED' and (pg_temp.n('DN held')).next_check_at > now() and (pg_temp.n('DN held')).sync_error = 'Google is busy', 'Sync failed keeps the reason and is tried again');
select test.check(pg_temp.put('DN held', '{"outcome":"ERROR","retry":false,"error":"no"}') = 'SYNC_FAILED' and (pg_temp.n('DN held')).next_check_at is null, 'a refusal that cannot change is not retried');
select test.check(pg_temp.put('DN never', '{"outcome":"NOT_STARTED"}') = 'NOTES_UNAVAILABLE' and (pg_temp.n('DN never')).next_check_at is null and (pg_temp.n('DN never')).actual_start is null,
  'a day later without any Google meeting: Notes unavailable, and the search ends');
select test.check((select status from public.ba_demos where title = 'DN never') = 'SCHEDULED', 'the demo''s own status is never changed by the sync');
select test.check(public.demo_notes_result((pg_temp.n('DN held')).id, 'zzz-zzzz-zzz', '{"outcome":"SYNCED","text":"other"}') = 'DROPPED' and (pg_temp.n('DN held')).original_text is null, 'a result for a link the demo no longer has is dropped');
select test.must_fail($$select pg_temp.put('DN held', '{"outcome":"DONE"}')$$, 'an unknown outcome is refused', 'Unknown outcome');

\echo '   synced once, however often'
create temp table notes as select jsonb_build_object('outcome', 'SYNCED', 'actualStart', now() - interval '18 minutes', 'actualEnd', now() - interval '5 minutes', 'durationSeconds', 780,
  'conferenceRecordId', 'rec1', 'smartNoteId', 'sn1', 'documentId', 'doc1234567890', 'documentUrl', 'https://docs.google.com/document/d/doc1234567890/edit', 'documents', '[]'::jsonb,
  'text', 'ORIGINAL TEXT', 'extracted', jsonb_build_object('summary', 'They want a menu site.', 'requirements', '• Needs online orders', 'actionItems', '• Send the quotation')) as v;
select test.check(pg_temp.put('DN held', (select v from notes)) = 'SYNCED' and pg_temp.put('DN held', (select v from notes)) = 'SYNCED', 'synced, and synced again');
select test.check((select count(*) from public.demo_meeting_notes where demo_id = pg_temp.demo('DN held')) = 1
  and (select count(*) from public.ba_contact_events e where e.note like 'Demo meeting notes%They want a menu site.') = 1, 'one row of notes and one entry in the client''s history');
select test.check(pg_temp.put('DN held', '{"outcome":"ERROR","error":"down","retry":true}') = 'SYNCED' and (pg_temp.n('DN held')).original_text = 'ORIGINAL TEXT', 'a later failure never loses the notes');
select test.must_fail($$update public.demo_meeting_notes set document_url = 'https://evil.example/x' where demo_id = pg_temp.demo('DN held')$$, 'only a Google document can be linked', 'document_url');

\echo '   the Business Associate'
set role authenticated;
select test.login('pf_ba');
select test.check((select (v ->> 'total')::int >= 4 and v ->> 'google' = 'READY' and not exists (select 1 from jsonb_array_elements(v -> 'items') i where i ->> 'demoId' = (select id::text from ids where title = 'DN off'))
                     from (select public.demo_notes_list(null, 'DN ') as v) x), 'the list: their demos, coming ones too, without the cancelled one, and that Google is ready');
select test.check((select (v ->> 'total')::int = 1 and v -> 'items' -> 0 ->> 'summary' = 'They want a menu site.' and v -> 'items' -> 0 ->> 'source' = 'GEMINI' and (v -> 'items' -> 0 ->> 'durationSeconds')::int = 780
                     from (select public.demo_notes_list('SYNCED', 'DN Foods') as v) x), 'their demo with its notes, by status and business name');
select test.check((select (public.demo_notes_list(null, '100%') ->> 'total')::int = 3 and (public.demo_notes_list(null, '%zz') ->> 'total')::int = 0), 'a percent sign is searched as written; the cancelled demo is not listed');
select test.check((select i ->> 'syncStatus' = 'NOTES_UNAVAILABLE' and i ->> 'syncNote' like 'In-person%' from (select public.demo_notes_get((select id from ids where title = 'DN office')) as i) x), 'an in-person demo says why it has no notes');
select test.check((select v ->> 'summary' = 'My words' and v ->> 'requirements' = '• Needs online orders' and v ->> 'originalText' = 'ORIGINAL TEXT' and v -> 'original' ->> 'summary' = 'They want a menu site.' and (v ->> 'edited')::boolean
                     from (select public.demo_notes_save((select id from ids where title = 'DN held'), '{"summary":" My words ","hack":"x"}') as v) x), 'an edit replaces only that part; the original is untouched');
select test.check((select v ->> 'source' = 'MANUAL' and v ->> 'syncStatus' = 'NOTES_UNAVAILABLE' from (select public.demo_notes_save((select id from ids where title = 'DN office'), '{"summary":"Met at the shop"}') as v) x), 'manual notes when Gemini has none');
select test.must_fail($$select public.demo_notes_save((select id from ids where title = 'DN never'), '{"summary":" "}')$$, 'manual notes need a summary', 'Write the meeting summary');
select test.must_fail($$select public.demo_notes_save((select id from ids where title = 'DN next'), '{"summary":"x"}')$$, 'no notes before the demo', 'once the demo has started');
select test.must_fail($$select public.demo_notes_request_sync((select id from ids where title = 'DN next'))$$, 'no sync before the demo', 'not started yet');
select test.must_fail($$select public.demo_notes_request_sync((select id from ids where title = 'DN office'))$$, 'no sync for an in-person demo', 'in-person');
select test.check(public.demo_notes_request_sync((select id from ids where title = 'DN held')), 'Sync again');
select test.must_fail($$select public.demo_notes_request_sync((select id from ids where title = 'DN held'))$$, 'but not twice at once', 'just started');
select test.must_fail($$select * from public.demo_meeting_notes$$, 'nobody reads the table itself', 'permission denied');
select test.must_fail($$select public.demo_notes_claim(5)$$, 'the worker''s functions are the server''s only (claim)', 'permission denied');
select test.must_fail($$select public.demo_notes_result(gen_random_uuid(), 'a', '{}')$$, 'and (result)', 'permission denied');
reset role;
select test.check((select count(*) = 1 and bool_and(j ->> 'demoId' = pg_temp.demo('DN held')::text) from jsonb_array_elements(public.demo_notes_claim(5, pg_temp.demo('DN held'))) j), 'and the server then looks up that demo only');
select pg_temp.put('DN held', (select v || '{"extracted":{"summary":"Newer original"}}' from notes));
select test.check((pg_temp.n('DN held')).edited ->> 'summary' = 'My words' and (pg_temp.n('DN held')).extracted ->> 'summary' = 'Newer original', 'a new sync never overwrites what the Business Associate wrote');

\echo '   the daily report'
set role authenticated;
select test.login('pf_ba');
create temp table draft as select public.demo_notes_daily_draft((select (starts_at at time zone 'Asia/Kolkata')::date from public.ba_demos where title = 'DN held')) as v;
select test.check((select count(*) = 1 from draft, jsonb_array_elements(v -> 'demos') d where d ->> 'businessName' = 'DN Foods' and d ->> 'summary' = 'My words'), 'the day''s completed demo once, with the notes as edited, after three syncs');
select test.check((select v -> 'quotationsToPrepare' ? 'DN Foods' and exists (select 1 from jsonb_array_elements(v -> 'followUps') f where f ->> 'client' = 'DN Foods') from draft), 'a client without a quotation and the follow-up date are pending');
select test.check((select not (v -> 'negotiations' ? 'DN Foods') from draft), 'no negotiation, none listed');
reset role;
set session_replication_role = replica;
insert into public.ba_quotations (quotation_no, contact_id, customer_id, status, items, total, owner_id, created_by) select 'DN-Q1', c.id, c.lead_id, 'SENT', '[]'::jsonb, 10, test.id('pf_ba'), test.id('pf_ba')
  from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'DN One';
insert into public.quotation_proposals (quotation_no, quotation_id, customer_id, owner_id, token) select 'DN-Q1', q.id, q.customer_id, q.owner_id, repeat('d', 43) from public.ba_quotations q where q.quotation_no = 'DN-Q1';
insert into public.quotation_negotiations (proposal_id, quotation_no, status, requested_version) select id, quotation_no, 'COUNTER_SENT', 1 from public.quotation_proposals where quotation_no = 'DN-Q1';
set session_replication_role = origin;
set role authenticated;
select test.login('pf_ba');
select test.check(public.demo_notes_daily_draft() -> 'negotiations' ? 'DN Foods', 'a counteroffer waiting for the client is an open negotiation');
reset role;
update public.quotation_negotiations set status = 'DECLINED' where quotation_no = 'DN-Q1';
set role authenticated;
select test.login('pf_ba');
select test.check(not public.demo_notes_daily_draft() -> 'negotiations' ? 'DN Foods', 'a declined one is not');
select test.login('pf_tc');
select test.check(public.demo_notes_daily_draft() is null, 'nobody but a Business Associate has such a draft');

\echo '   who may read'
select test.must_fail($$select public.demo_notes_list()$$, 'the page is for Business Associates', 'Business Associates');
select test.must_fail($$select public.demo_notes_get((select id from ids where title = 'DN held'))$$, 'a Telecaller cannot open the notes', 'NOT_FOUND');
select test.must_fail($$select public.demo_notes_save((select id from ids where title = 'DN held'), '{"summary":"x"}')$$, 'or change them', 'NOT_FOUND');
select test.must_fail($$select public.demo_notes_request_sync((select id from ids where title = 'DN held'))$$, 'or sync them', 'NOT_FOUND');
select test.login('dh_wab');
select test.must_fail($$select public.demo_notes_get((select id from ids where title = 'DN held'))$$, 'another department''s head cannot', 'NOT_FOUND');
select test.login('pf_tl');
select test.check((public.demo_notes_get((select id from ids where title = 'DN held')) ->> 'canEdit')::boolean = false, 'the Team Lead of the client''s team (who may read the client) reads them and may not edit');
select test.must_fail($$select public.demo_notes_save((select id from ids where title = 'DN held'), '{"summary":"x"}')$$, 'their save is refused', 'NOT_FOUND');
select test.login('client_a');
select test.must_fail($$select public.demo_notes_get((select id from ids where title = 'DN held'))$$, 'a client never can', 'NOT_FOUND');

\echo '   Employee Performance'
select test.login('hr_head');
create temp table hr as select public.perf_demo_meetings(current_date - 6, current_date, null, null, test.id('pf_ba')) as v;
select test.check((select count(*) = 1 and bool_and(i ->> 'summary' = 'My words' and not i ? 'documentUrl' and not i ? 'discussion' and i -> 'businessAssociate' ->> 'name' = 'PF Associate') from hr, jsonb_array_elements(v -> 'items') i where i ->> 'businessName' = 'DN Foods'),
  'HR sees each demo meeting once, without the document link or the discussion');
select test.check((select not exists (select 1 from hr, jsonb_array_elements(v -> 'items') i where i ->> 'demoId' = (select id::text from ids where title = 'DN never'))), 'a meeting that never took place is not listed');
select test.check((select e ->> 'teamName' is not null and e ->> 'teamId' is not null from jsonb_array_elements(public.perf_options() -> 'employees') e where e ->> 'name' = 'PF Associate'), 'the filter choices name the team');
select test.login('dh_wab');
select test.check((public.perf_demo_meetings(current_date - 6, current_date, null, null, test.id('pf_ba')) ->> 'total')::int = 0, 'another department''s head sees none');
select test.login('pf_tc');
select test.check((public.perf_demo_meetings(current_date - 6, current_date) ->> 'total')::int = 0, 'a Telecaller sees none');

\echo '   beside a submitted report'
reset role;
set session_replication_role = replica;
insert into public.work_reports (kind, author_id, author_name, department_id, team_id, title, report_date, period_start, period_end, status, submitted_at)
select 'MEMBER', p.id, p.full_name, p.department_id, p.team_id, 'DN report', x.d, x.d, x.d, 'SUBMITTED', now() from public.profiles p, (select (starts_at at time zone 'Asia/Kolkata')::date as d from public.ba_demos where title = 'DN held') x where p.id = test.id('pf_ba');
set session_replication_role = origin;
insert into ids select title, id from public.work_reports where title = 'DN report';
set role authenticated;
select test.login('pf_dh');
select test.check((select count(*) = 1 from jsonb_array_elements(public.demo_notes_for_report((select id from ids where title = 'DN report'))) i where i ->> 'summary' = 'My words'), 'whoever may read the report sees its demo summaries');
select test.login('pf_tc');
select test.must_fail($$select public.demo_notes_for_report((select id from ids where title = 'DN report'))$$, 'whoever may not read the report does not', 'NOT_FOUND');
set role anon;
select test.must_fail($$select public.demo_notes_get(gen_random_uuid())$$, 'signed out: refused', 'permission denied');

\echo '   a demo that moves to another link'
reset role;
update public.demo_meeting_notes set auto_notes = 'ON' where demo_id = pg_temp.demo('DN next');
set session_replication_role = replica;
update public.meetings set meet_link = 'https://meet.google.com/eee-eeee-eee' where source_id = pg_temp.demo('DN next');
set session_replication_role = origin;
select test.check((select count(*) = 1 from jsonb_array_elements(public.demo_notes_claim(20)) j where j ->> 'kind' = 'CONFIGURE' and j ->> 'meetingCode' = 'eee-eeee-eee'), 'automatic notes are switched on again for the new link');

\echo '   a demo the client moves to a later time (the same link)'
select public.demo_notes_configured((pg_temp.n('DN next')).id, 'eee-eeee-eee', true);
set session_replication_role = replica;
update public.ba_demos set starts_at = starts_at + interval '2 days', ends_at = ends_at + interval '2 days', status = 'RESCHEDULED' where title = 'DN next';
update public.meetings m set starts_at = d.starts_at, ends_at = d.ends_at from public.ba_demos d where d.id = m.source_id and d.title = 'DN next';
set session_replication_role = origin;
select test.check(public.demo_notes_claim(20) = '[]'::jsonb and (pg_temp.n('DN next')).next_check_at = (select starts_at from public.ba_demos where title = 'DN next') and (pg_temp.n('DN next')).auto_notes = 'ON',
  'it is looked up at its new time, and automatic notes stay on');

set session_replication_role = replica;
delete from public.quotation_negotiations where quotation_no = 'DN-Q1';
delete from public.quotation_proposals where quotation_no = 'DN-Q1';
delete from public.ba_quotations where quotation_no = 'DN-Q1';
delete from public.work_reports where title = 'DN report';
delete from public.demo_meeting_notes;
delete from public.google_calendar_connections where profile_id = test.id('pf_ba');
delete from public.meetings where source_id in (select id from ids);
delete from public.ba_contact_events where contact_id in (select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name in ('DN One', 'DN Two'));
delete from public.ba_demos where title like 'DN %';
delete from public.ba_contacts where lead_id in (select id from public.customers where name in ('DN One', 'DN Two'));
delete from public.customers where name in ('DN One', 'DN Two');
set session_replication_role = origin;
\echo '=== DEMO MEETING NOTES TESTS PASSED ==='

-- AI Meeting Summary records (20270623000100): own records only, the transcript never changes, the generated and the edited text stay apart, a demo's ids
-- come from the demo. Uses the people of demo_meeting_notes_test.sql and the demos of meeting_fixtures.sql. Safe to run again.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Meeting Summary records'
reset role;
\i supabase/tests/meeting_fixtures.sql
\i supabase/migrations/20270623000100_transcript_summaries.sql
\i supabase/migrations/20270623000100_transcript_summaries.sql
delete from public.transcript_summaries;
create temp table ts (k text primary key, v jsonb);
create temp table tdemo as select title, id from public.ba_demos where title in ('DN held', 'DN off');
grant all on ts, tdemo to authenticated;
create or replace function pg_temp.body(p jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('requestId', '11111111-1111-4111-8111-111111111111', 'clientName', 'Made Up', 'businessName', '100% Tiles', 'meetingAt', now() - interval '1 hour', 'durationMinutes', 12,
    'language', 'HINGLISH', 'transcript', 'Client: hello', 'editedSummary', null) || p $$;
create or replace function pg_temp.made(p text) returns jsonb language sql as $$ select jsonb_build_object('summary', p, 'engineVersion', '1.0.0', 'details', '{"flags":[]}'::jsonb) $$;

-- as a signed-in person of the API, not as the owner of the database
set role authenticated;
select test.login('pf_ba');
insert into ts select 'a', public.transcript_summary_create(pg_temp.body(jsonb_build_object('demoId', (select id from tdemo where title = 'DN held'), 'leadId', gen_random_uuid(), 'businessAssociateId', gen_random_uuid())), pg_temp.made('Generated text.'));
select test.check((select v ->> 'generatedSummary' = 'Generated text.' and v -> 'editedSummary' = 'null' and v ->> 'transcript' = 'Client: hello' and v ->> 'reviewStatus' = 'DRAFT' and v ->> 'processingStatus' = 'COMPLETED' from ts where k = 'a'), 'saved: the transcript and the generated text, not reviewed yet');
select test.check((select v ->> 'meetingId' is not null and v ->> 'leadId' is not null and v ->> 'demoId' is not null and v ->> 'associateName' is not null from ts where k = 'a'), 'the meeting, the lead and the Business Associate come from the demo and the login');
select test.check((select public.transcript_summary_create(pg_temp.body(), pg_temp.made('Another')) ->> 'id' = v ->> 'id' from ts where k = 'a'), 'the same Save sent twice is one record');
insert into ts select 'b', public.transcript_summary_create(pg_temp.body('{"requestId":"22222222-2222-4222-8222-222222222222","clientName":"No Demo","businessName":"","editedSummary":"My words."}'), pg_temp.made(''));
select test.check((select v ->> 'processingStatus' = 'INSUFFICIENT' and v -> 'generatedSummary' = 'null' and v ->> 'editedSummary' = 'My words.' and v -> 'demoId' = 'null' from ts where k = 'b'), 'without a demo, and with nothing generated, the person''s own text is saved');
select test.must_fail($$select public.transcript_summary_create(pg_temp.body('{"requestId":"33333333-3333-4333-8333-333333333333","transcript":"  "}'), pg_temp.made('x'))$$, 'an empty transcript is refused', 'Paste the meeting transcript');
select test.must_fail($$select public.transcript_summary_create(pg_temp.body(jsonb_build_object('requestId', gen_random_uuid(), 'demoId', gen_random_uuid())), pg_temp.made('x'))$$, 'an unknown demo is refused', 'Demo not found');

\echo '   edit, regenerate, review'
update ts set v = public.transcript_summary_update((v ->> 'id')::uuid, '{"reviewed":true}') where k = 'a';
select test.check((select v ->> 'reviewStatus' = 'REVIEWED' and v ->> 'reviewedAt' is not null from ts where k = 'a'), 'marked as reviewed');
update ts set v = public.transcript_summary_update((v ->> 'id')::uuid, '{"editedSummary":"Edited text."}') where k = 'a';
select test.check((select v ->> 'editedSummary' = 'Edited text.' and v ->> 'generatedSummary' = 'Generated text.' and v ->> 'reviewStatus' = 'DRAFT' from ts where k = 'a'), 'an edit is kept beside the generated text and must be reviewed again');
update ts set v = public.transcript_summary_update((v ->> 'id')::uuid, '{"reviewed":true}') where k = 'a';
update ts set v = public.transcript_summary_regenerate((v ->> 'id')::uuid, 'ENGLISH', pg_temp.made('Second text.')) where k = 'a';
select test.check((select v ->> 'generatedSummary' = 'Second text.' and v ->> 'editedSummary' = 'Edited text.' and v ->> 'reviewStatus' = 'REVIEWED' and v ->> 'language' = 'ENGLISH' and v ->> 'transcript' = 'Client: hello' from ts where k = 'a'), 'Regenerate replaces only the generated text');
update ts set v = public.transcript_summary_update((v ->> 'id')::uuid, '{"editedSummary":null}') where k = 'a';
select test.check((select v -> 'editedSummary' = 'null' and v ->> 'reviewStatus' = 'DRAFT' and v ->> 'preview' = 'Second text.' from ts where k = 'a'), 'back to the generated text: to be reviewed again');
update ts set v = public.transcript_summary_update((v ->> 'id')::uuid, '{"editedSummary":null}') where k = 'b';
select test.must_fail($$select public.transcript_summary_update((select (v ->> 'id')::uuid from ts where k = 'b'), '{"reviewed":true}')$$, 'a record without any summary cannot be reviewed', 'Write the summary');

\echo '   the history'
select test.check((public.transcript_summary_list() ->> 'total')::int = 2 and not (public.transcript_summary_list() -> 'items' -> 0 ? 'transcript'), 'the list shows the own records, without the transcripts');
select test.check((public.transcript_summary_list('100%') ->> 'total')::int = 1 and (public.transcript_summary_list('no d') ->> 'total')::int = 1 and (public.transcript_summary_list('%') ->> 'total')::int = 1, 'search by client or business; % is a letter like any other');

\echo '   who'
select test.must_fail($$select * from public.transcript_summaries$$, 'the table itself cannot be read', 'permission denied');
select test.login('dmh_ba1');
select test.check((public.transcript_summary_list() ->> 'total')::int = 0, 'another Business Associate sees none of them');
select test.must_fail($$select public.transcript_summary_get((select (v ->> 'id')::uuid from ts where k = 'a'))$$, 'nor opens one', 'not found');
select test.must_fail($$select public.transcript_summary_update((select (v ->> 'id')::uuid from ts where k = 'a'), '{"editedSummary":"x"}')$$, 'nor edits one', 'not found');
select test.must_fail($$select public.transcript_summary_regenerate((select (v ->> 'id')::uuid from ts where k = 'a'), null, pg_temp.made('x'))$$, 'nor regenerates one', 'not found');
select test.must_fail($$select public.transcript_summary_create(pg_temp.body(jsonb_build_object('requestId', gen_random_uuid(), 'demoId', (select id from tdemo where title = 'DN held'))), pg_temp.made('x'))$$, 'nor uses a demo of somebody else', 'Demo not found');
select test.login('dmh_tc');
select test.must_fail($$select public.transcript_summary_list()$$, 'a Telecaller has no such page', 'for Business Associates');
select test.must_fail($$select public.transcript_summary_get((select (v ->> 'id')::uuid from ts where k = 'a'))$$, 'and opens nothing', 'for Business Associates');
reset role;
select test.must_fail($$update public.transcript_summaries set transcript = 'changed'$$, 'the original transcript cannot be changed, not even by the server', 'cannot be changed');
select test.check((select count(*) from public.audit_logs where entity_type = 'transcript_summary') >= 6 and not exists (select 1 from public.audit_logs where entity_type = 'transcript_summary' and metadata::text like '%Client: hello%'), 'every change is in the audit log, without what was said');
select test.check(not has_function_privilege('anon', 'public.transcript_summary_list(text, integer, integer)', 'execute') and not has_function_privilege('anon', 'public.transcript_summary_create(jsonb, jsonb)', 'execute'), 'signed-out visitors reach nothing');
\i supabase/tests/meeting_fixtures_remove.sql
\echo '=== AI MEETING SUMMARY RECORD TESTS PASSED ==='

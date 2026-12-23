-- =============================================================================
-- Voice test for telecalling (migration 20270605000100): HR asks a candidate for a short voice recording, the candidate reserves an upload, only
-- the server can mark it submitted (after checking the stored file), HR listens and records the result. Who may do what, that the candidate never
-- sees the result or HR's note, and that nothing leaks between candidates, Recruiters or departments. The application's stage never changes.
-- Runs after recruiter_workflow_test.sql (same database): reuses its users rr_rec1 (the Recruiter of the vacancy), rr_rec2 (another Recruiter),
-- rr_asst (HR Assistant), tm_a (another department) and its candidates rr.c1 / rr.c2. Cleans up after itself.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Voice test for telecalling: HR asks, the candidate records, the server verifies, HR reviews, nobody else'
reset role;
\i supabase/migrations/20270605000100_career_voice_tests.sql
\i supabase/migrations/20270605000100_career_voice_tests.sql
-- its own storage bucket (20270605000200), also twice
\i supabase/migrations/20270605000200_career_voice_bucket.sql
\i supabase/migrations/20270605000200_career_voice_bucket.sql
-- the candidate is e-mailed too (20270606000200), also twice
\i supabase/migrations/20270606000200_career_step_emails.sql
\i supabase/migrations/20270606000200_career_step_emails.sql
select test.check((select not public and file_size_limit = 3145728 and allowed_mime_types = array['audio/wav'] from storage.buckets where id = 'career-voice'),
  'voice recordings have a private bucket of their own: audio/wav, at most 3 MB');
select test.check((select allowed_mime_types = array['application/pdf'] from storage.buckets where id = 'career-resumes'), 'the resume bucket still accepts only PDF');

create temp table vt (k text primary key, v uuid);
grant all on vt to authenticated, service_role;
insert into vt select 'app', a.id from career_applications a join auth.users u on u.id = a.applicant_id join career_postings j on j.id = a.posting_id
  where u.email = 'rr.c2@example.com' and j.title = 'RR Backend A';
insert into vt select 'cand', applicant_id from career_applications where id = (select v from vt where k = 'app');
insert into vt select 'other', id from auth.users where email = 'rr.c1@example.com';
insert into vt select 'otherapp', (select a.id from career_applications a where a.applicant_id = (select v from vt where k = 'other') order by a.created_at limit 1);
select test.check((select count(*) = 4 from vt where v is not null), 'fixture: a candidate, their application to Recruiter 1''s vacancy, another candidate');
create temp table vt_orig as select id, stage from career_applications where id = (select v from vt where k = 'app');
update career_applications set stage = 'SCREENING' where id = (select v from vt where k = 'app');
delete from career_voice_tests where application_id in (select v from vt where k in ('app', 'otherapp'));
create temp table vtt (k text primary key, v uuid);
grant all on vtt to authenticated, service_role;

-- ------------------------------------------------------------------ HR asks
\echo '   HR asks for a voice test'
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select recruiter_voice_tests((select v from vt where k = 'app'))$$, 'another department cannot see voice tests');
select test.must_fail($$select recruiter_voice_test_request((select v from vt where k = 'app'), 'Please introduce yourself in Hindi for one minute.')$$, 'another department cannot ask for one');
select test.login('rr_rec2');
select test.must_fail($$select recruiter_voice_test_request((select v from vt where k = 'app'), 'Please introduce yourself in Hindi for one minute.')$$,
  'another Recruiter cannot ask for one on a vacancy that is not theirs', 'NOT_FOUND');
select test.login('rr_rec1');
select test.check((select (x ->> 'canRequest')::boolean and jsonb_array_length(x -> 'items') = 0 from (select recruiter_voice_tests((select v from vt where k = 'app')) x) y),
  'the Recruiter of the vacancy may ask, and nothing has been asked yet');
select test.must_fail($$select recruiter_voice_test_request((select v from vt where k = 'app'), 'Too short')$$, 'the prompt needs at least 10 characters', '10 to 1000');
select test.must_fail($$select recruiter_voice_test_request((select v from vt where k = 'app'), repeat('x', 1001))$$, 'the prompt is limited to 1000 characters', '10 to 1000');
select test.must_fail($$select recruiter_voice_test_request(gen_random_uuid(), 'Please introduce yourself in Hindi for one minute.')$$, 'an unknown application is not found', 'NOT_FOUND');
insert into vtt select 't1', (recruiter_voice_test_request((select v from vt where k = 'app'), '  Please introduce yourself in Hindi for one minute.  ') ->> 'id')::uuid;
select test.must_fail($$select recruiter_voice_test_request((select v from vt where k = 'app'), 'Please read this paragraph aloud, slowly and clearly.')$$,
  'one voice test waits at a time', 'already waiting');
select test.check((select (x ->> 'canRequest')::boolean = false and x -> 'items' -> 0 ->> 'status' = 'REQUESTED' and x -> 'items' -> 0 ->> 'prompt' = 'Please introduce yourself in Hindi for one minute.'
                          and (x -> 'items' -> 0 ->> 'hasAudio')::boolean = false
                     from (select recruiter_voice_tests((select v from vt where k = 'app')) x) y), 'HR sees it waiting, with the trimmed prompt and no recording');
select test.must_fail($$select recruiter_voice_test_review((select v from vtt where k = 't1'), 'PASSED')$$, 'a result cannot be recorded before the recording arrives', 'once the candidate has sent');
select test.must_fail($$select recruiter_voice_test_audio((select v from vtt where k = 't1'))$$, 'there is no recording to listen to yet', 'No recording yet');
reset role;
select test.check((select count(*) = 1 from career_events where application_id = (select v from vt where k = 'app') and kind = 'CAREER_VOICE_TEST_REQUESTED'
                     and detail ->> 'voice_test_id' = (select v::text from vtt where k = 't1')),
  'the candidate gets an update that a voice test was requested');
select test.check((select count(*) = 1 from career_mail_jobs m join career_events e on e.id = m.event_id where e.kind = 'CAREER_VOICE_TEST_REQUESTED'
                     and e.detail ->> 'voice_test_id' = (select v::text from vtt where k = 't1') and m.recipient = 'rr.c2@example.com' and m.status = 'PENDING'),
  'and one e-mail is queued for it, to the candidate''s own address');

-- ------------------------------------------------------------------ the candidate reserves an upload
\echo '   the candidate reserves the upload; only the server can complete it'
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'other'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select jsonb_array_length(career_voice_test() -> 'items') = 0), 'another candidate does not see the voice test');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"R2"}')$$,
  'another candidate cannot record for it', 'NOT_FOUND');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"READ_UPLOAD"}')$$, 'or read its upload', 'NOT_FOUND');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select jsonb_array_length(x -> 'items') = 1 and x -> 'items' -> 0 ->> 'status' = 'REQUESTED' and x -> 'items' -> 0 ->> 'vacancy' = 'RR Backend A'
                          and (x -> 'items' -> 0 ->> 'maxSeconds')::int = 60 and not (x -> 'items' -> 0) ? 'note' and not (x -> 'items' -> 0) ? 'upload'
                     from (select career_voice_test() x) y), 'the candidate sees the request with the vacancy and the one-minute limit');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":3145729,"storage_provider":"R2"}')$$, 'more than 3 MB is refused', 'at most one minute');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":0,"storage_provider":"R2"}')$$, 'an empty recording is refused', 'at most one minute');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":"1000","storage_provider":"R2"}')$$, 'the size must be a number', 'at most one minute');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"DROPBOX"}')$$, 'an unknown storage is refused', 'at most one minute');
select test.must_fail($$select career_voice_test_verified((select v from vtt where k = 't1'), 1000, 'x/voice/sealed/y.wav')$$, 'the candidate cannot mark their own upload as submitted', 'permission denied');
select test.check((select x -> 'upload' ->> 'path' like (select v::text from vt where k = 'cand') || '/voice/%.wav' and (x -> 'upload' ->> 'size')::int = 1000 and x -> 'upload' ->> 'provider' = 'R2' and x -> 'upload' ->> 'bucket' = 'career-voice'
                     from (select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"R2"}') x) y),
  'the upload is reserved under the candidate''s own folder');
select test.check((select x -> 'upload' ->> 'path' is not null and x ->> 'status' = 'REQUESTED' from (select career_voice_test((select v from vtt where k = 't1'), '{"action":"READ_UPLOAD"}') x) y),
  'the server can read the reserved upload as the candidate; the test is still only requested');
reset role;
set role authenticated;
select test.login('rr_rec1');
select test.must_fail($$select career_voice_test_verified((select v from vtt where k = 't1'), 1000, 'x/voice/sealed/y.wav')$$, 'a Recruiter cannot mark it submitted either', 'permission denied');
reset role;

-- ------------------------------------------------------------------ the server completes it
\echo '   the server marks it submitted and HR is told'
-- the server's own client carries no person's login
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.must_fail($$select career_voice_test_verified((select v from vtt where k = 't1'), 0, 'x/voice/sealed/y.wav')$$, 'the server''s own call is checked too: a size is needed', 'Invalid recording');
select test.check((career_voice_test_verified((select v from vtt where k = 't1'), 1000, 'cand/voice/sealed/one.wav') ->> 'status') = 'SUBMITTED', 'the verified recording makes the test submitted');
select test.check((career_voice_test_verified((select v from vtt where k = 't1'), 1000, 'cand/voice/sealed/two.wav') ->> 'path') = 'cand/voice/sealed/one.wav',
  'a repeated completion keeps the first sealed recording');
reset role;
select test.check((select status = 'SUBMITTED' and storage_path = 'cand/voice/sealed/one.wav' and upload_path is null and submitted_at is not null from career_voice_tests where id = (select v from vtt where k = 't1')),
  'the row holds the sealed path and the reservation is cleared');
select test.check((select count(*) = 1 from notifications where type = 'RECRUITER_VOICE_TEST_SUBMITTED' and recipient_id = test.id('rr_rec1') and entity_id = (select v from vt where k = 'app')
                     and created_at >= (select submitted_at from career_voice_tests where id = (select v from vtt where k = 't1'))),
  'the Recruiter of the vacancy is told the recording arrived');
select test.check((select count(*) = 1 from career_mail_jobs m join career_events e on e.id = m.event_id where e.kind = 'CAREER_VOICE_TEST_SUBMITTED'
                     and e.detail ->> 'voice_test_id' = (select v::text from vtt where k = 't1') and m.recipient = 'rr.c2@example.com'),
  'the candidate gets one e-mail that the recording was received (the repeated completion adds none)');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_voice_test((select v from vtt where k = 't1'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"R2"}')$$, 'a submitted test takes no second recording', 'already been submitted');
select test.check((select x -> 'items' -> 0 ->> 'status' = 'SUBMITTED' from (select career_voice_test() x) y), 'the candidate sees it as submitted');
reset role;

-- ------------------------------------------------------------------ HR listens and records the result
\echo '   HR listens and records the result; the candidate never sees it'
set role authenticated;
select test.login('rr_rec2');
select test.must_fail($$select recruiter_voice_test_audio((select v from vtt where k = 't1'))$$, 'another Recruiter cannot listen', 'NOT_FOUND');
select test.must_fail($$select recruiter_voice_test_review((select v from vtt where k = 't1'), 'PASSED')$$, 'or record a result', 'NOT_FOUND');
select test.login('tm_a');
select test.must_fail($$select recruiter_voice_test_audio((select v from vtt where k = 't1'))$$, 'another department cannot listen');
select test.login('rr_asst');
select test.check((select x ->> 'path' = 'cand/voice/sealed/one.wav' and x ->> 'bucket' = 'career-voice' and x ->> 'fileName' like 'voice-test-%.wav'
                     from (select recruiter_voice_test_audio((select v from vtt where k = 't1')) x) y), 'the HR Assistant can listen to any application''s recording');
select test.login('rr_rec1');
select test.must_fail($$select recruiter_voice_test_review((select v from vtt where k = 't1'), 'MAYBE')$$, 'the result must be passed or failed', 'passed, failed or cancel');
select test.must_fail($$select recruiter_voice_test_review((select v from vtt where k = 't1'), 'CANCEL')$$, 'a submitted test cannot be cancelled', 'still waiting');
select test.must_fail($$select recruiter_voice_test_review((select v from vtt where k = 't1'), 'PASSED', repeat('x', 1001))$$, 'the note is limited', 'under 1000');
select test.must_fail($$select recruiter_voice_test_review(gen_random_uuid(), 'PASSED')$$, 'an unknown voice test is not found', 'NOT_FOUND');
select test.check((select x ->> 'status' = 'PASSED' and x ->> 'note' = 'Clear voice, good Hindi' and x ->> 'reviewedAt' is not null
                     from (select recruiter_voice_test_review((select v from vtt where k = 't1'), 'PASSED', ' Clear voice, good Hindi ') x) y), 'the Recruiter records passed with a note');
select test.must_fail($$select recruiter_voice_test_review((select v from vtt where k = 't1'), 'FAILED')$$, 'a result is recorded only once', 'only once');
select test.check((select (x ->> 'canRequest')::boolean from (select recruiter_voice_tests((select v from vt where k = 'app')) x) y), 'after a result HR may ask again');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select i ->> 'status' = 'REVIEWED' and not i ? 'note' and i::text not like '%Clear voice%' and i::text not like '%PASSED%'
                     from (select career_voice_test() -> 'items' -> 0 as i) y), 'the candidate sees only that it was reviewed: not the result, not the note');
reset role;
select test.check((select stage = 'SCREENING' from career_applications where id = (select v from vt where k = 'app')), 'the application''s stage did not move');
select test.check((select count(*) = 2 from career_mail_jobs m join career_events e on e.id = m.event_id where e.detail ->> 'voice_test_id' = (select v::text from vtt where k = 't1')),
  'recording the result sends the candidate no e-mail');
select test.check((select count(*) >= 1 from audit_logs where action = 'CAREER_VOICE_TEST_PASSED' and entity_id = (select v from vt where k = 'app')), 'the result is in the audit log');

-- ------------------------------------------------------------------ the welcome e-mail (20270606000200)
\echo '   one welcome e-mail for a new candidate account'
begin;
insert into auth.users (email, email_confirmed_at, raw_user_meta_data) values ('vt.new@example.com', now(), '{"candidate_portal":true}'), ('vt.stranger@example.com', now(), '{}');
create temp table vt_new on commit drop as select id, email from auth.users where email in ('vt.new@example.com', 'vt.stranger@example.com');
grant select on vt_new to authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from vt_new where email = 'vt.new@example.com'), 'role', 'authenticated')::text, true);
set local role authenticated;
select test.check(jsonb_array_length(career_notifications()) = 0, 'a new candidate''s updates start empty: the welcome is not shown there');
select test.check(jsonb_array_length(career_notifications()) = 0, 'and stay empty on the next request');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select id from vt_new where email = 'vt.stranger@example.com'), 'role', 'authenticated')::text, true);
select test.must_fail('select career_notifications()', 'an account that is not a candidate account is still refused', 'not registered for the candidate portal');
reset role;
select test.check((select count(*) = 1 from career_mail_jobs m join career_events e on e.id = m.event_id where e.kind = 'CAREER_WELCOME' and m.recipient = 'vt.new@example.com'),
  'exactly one welcome e-mail is queued, however many requests follow');
select test.check((select count(*) = 0 from career_mail_jobs where recipient = 'vt.stranger@example.com'), 'and none for the refused account');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'other'), 'role', 'authenticated')::text, true);
set local role authenticated;
select test.check(career_notifications() is not null, 'an existing candidate opens the portal');
reset role;
select test.check((select count(*) <= 1 from career_events where kind = 'CAREER_WELCOME' and applicant_id = (select v from vt where k = 'other')), 'and is not welcomed again');
rollback;

-- ------------------------------------------------------------------ one e-mail per step (20270606000200)
\echo '   the e-mail queue says which step each message is about'
begin;
update career_mail_jobs set status = 'SENT' where status = 'PENDING';
select private.career_event((select v from vt where k = 'cand'), (select v from vt where k = 'app'), x.kind, x.detail)
  from (values ('CAREER_STAGE_CHANGED', '{"before":"SUBMITTED","after":"SCREENING"}'::jsonb), ('CAREER_INTERVIEW_UPDATED', '{"status":"CANCELLED"}'),
               ('CAREER_TEST_SUBMITTED', '{"score":7,"status":"X"}'), ('CAREER_DECISION_RECORDED', '{"decision":"REJECTED"}')) x(kind, detail);
create temp table vt_claim on commit drop as select x ->> 'kind' as kind, x ->> 'step' as step, x ->> 'role' as role, x ->> 'name' as name, x::text as whole from jsonb_array_elements(career_mail_claim(false)) x;
select test.check((select count(*) = 3 from vt_claim), 'screening, an interview change and a submitted test are e-mailed; the decision is not (it has its own letter)');
select test.check((select step = 'SCREENING' from vt_claim where kind = 'CAREER_STAGE_CHANGED') and (select step = 'CANCELLED' from vt_claim where kind = 'CAREER_INTERVIEW_UPDATED'),
  'a stage change carries the new stage, an interview its status');
select test.check((select step is null and whole not like '%score%' from vt_claim where kind = 'CAREER_TEST_SUBMITTED'), 'the submitted test carries neither a step nor the score');
select test.check((select bool_and(role = (select snapshot #>> '{job,title}' from career_applications where id = (select v from vt where k = 'app'))
                                   and name is not distinct from (select coalesce(nullif(btrim(name), ''), (select raw_user_meta_data ->> 'name' from auth.users u where u.id = p.id)) from career_applicants p where p.id = (select v from vt where k = 'cand'))) from vt_claim),
  'each names the job applied for and the candidate');
rollback;

-- ------------------------------------------------------------------ a scheduled call (20270608000300)
\echo '   the candidate is e-mailed when HR schedules a call'
\i supabase/migrations/20270608000300_career_call_email.sql
\i supabase/migrations/20270608000300_career_call_email.sql
begin;
update career_mail_jobs set status = 'SENT' where status = 'PENDING';
set local role authenticated;
select test.login('rr_rec1');
select recruiter_call_save((select v from vt where k = 'app'), jsonb_build_object('action', 'SCHEDULE', 'scheduledAt', now() + interval '1 day', 'note', 'private HR note'));
select recruiter_call_save((select v from vt where k = 'app'), jsonb_build_object('action', 'RECORD', 'outcome', 'ANSWERED'));
select recruiter_call_save((select v from vt where k = 'app'), jsonb_build_object('action', 'SCHEDULE', 'scheduledAt', now() - interval '1 hour'));
reset role;
create temp table vt_call on commit drop as select x from jsonb_array_elements(career_mail_claim(false)) x;
select test.check((select count(*) = 1 and bool_and(x ->> 'kind' = 'CAREER_CALL_SCHEDULED' and x ->> 'recipient' = 'rr.c2@example.com' and (x ->> 'at')::timestamptz > now()) from vt_call),
  'one e-mail for the planned call, with its time; none for a call that was only recorded or lies in the past');
select test.check((select bool_and(x::text not like '%private HR note%') from vt_call), 'HR''s note is not in it');
rollback;

-- ------------------------------------------------------------------ cancel, limits, a closed application
\echo '   cancelling, the attempt limit and a closed application'
set role authenticated;
select test.login('rr_rec1');
insert into vtt select 't2', (recruiter_voice_test_request((select v from vt where k = 'app'), 'Please read this paragraph aloud, slowly and clearly.') ->> 'id')::uuid;
select test.check((recruiter_voice_test_review((select v from vtt where k = 't2'), 'CANCEL', 'Wrong prompt') ->> 'status') = 'CANCELLED', 'HR can cancel a test that is still waiting');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select jsonb_array_length(career_voice_test() -> 'items') = 1), 'a cancelled test is not shown to the candidate');
select test.must_fail($$select career_voice_test((select v from vtt where k = 't2'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"R2"}')$$, 'and takes no recording', 'NOT_FOUND');
select test.login('rr_rec1');
insert into vtt select 't3', (recruiter_voice_test_request((select v from vt where k = 'app'), 'Please read this paragraph aloud, slowly and clearly.') ->> 'id')::uuid;
reset role;
update career_voice_tests set upload_count = 10 where id = (select v from vtt where k = 't3');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from vt where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_voice_test((select v from vtt where k = 't3'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"R2"}')$$, 'after ten attempts the candidate is sent to HR', 'Too many attempts');
reset role;
update career_voice_tests set upload_count = 0 where id = (select v from vtt where k = 't3');
update career_applications set stage = 'REJECTED' where id = (select v from vt where k = 'app');
set role authenticated;
select test.must_fail($$select career_voice_test((select v from vtt where k = 't3'), '{"action":"BEGIN","size_bytes":1000,"storage_provider":"R2"}')$$, 'a closed application takes no recording', 'closed');
select test.login('rr_rec1');
select test.check((recruiter_voice_test_review((select v from vtt where k = 't3'), 'CANCEL') ->> 'status') = 'CANCELLED', 'HR can still cancel the waiting test of a closed application');
select test.must_fail($$select recruiter_voice_test_request((select v from vt where k = 'app'), 'Please read this paragraph aloud, slowly and clearly.')$$, 'and cannot ask a closed application for a new one', 'closed');
reset role;

-- ------------------------------------------------------------------ tests made before the bucket existed (20270605000200)
\echo '   a test from before the voice bucket: a waiting one moves, a recorded one stays where its recording is'
reset role;
update career_applications set stage = 'SCREENING' where id = (select v from vt where k = 'app');
insert into career_voice_tests (application_id, prompt, requested_by, status, storage_bucket, upload_path, upload_size, storage_provider)
  values ((select v from vt where k = 'app'), 'Please introduce yourself in Hindi for one minute.', test.id('rr_rec1'), 'REQUESTED', 'career-resumes', 'cand/voice/old.wav', 500, 'SUPABASE') returning id \gset old_
insert into career_voice_tests (application_id, prompt, requested_by, status, storage_bucket, storage_path, size_bytes, storage_provider, submitted_at)
  values ((select v from vt where k = 'otherapp'), 'Please introduce yourself in Hindi for one minute.', test.id('rr_rec1'), 'SUBMITTED', 'career-resumes', 'other/voice/sealed/kept.wav', 500, 'R2', now()) returning id \gset kept_
\i supabase/migrations/20270605000200_career_voice_bucket.sql
select test.check((select storage_bucket = 'career-voice' and upload_path is null and upload_size is null and status = 'REQUESTED' from career_voice_tests where id = :'old_id'),
  'a waiting test moves to the voice bucket and its unfinished upload is dropped (the candidate sends again)');
select test.check((select storage_bucket = 'career-resumes' and storage_path = 'other/voice/sealed/kept.wav' and status = 'SUBMITTED' from career_voice_tests where id = :'kept_id'),
  'a test that already has a recording keeps the bucket it was stored in');
delete from career_voice_tests where id in (:'old_id', :'kept_id');
update career_applications set stage = 'REJECTED' where id = (select v from vt where k = 'app');

-- anonymous visitors reach nothing
set role anon;
select test.must_fail($$select career_voice_test()$$, 'a visitor cannot call the candidate''s function', 'permission denied');
select test.must_fail($$select recruiter_voice_tests(gen_random_uuid())$$, 'or HR''s', 'permission denied');
reset role;

-- ------------------------------------------------------------------ clean up
delete from career_voice_tests where application_id = (select v from vt where k = 'app');
update career_applications set stage = (select stage from vt_orig) where id = (select v from vt where k = 'app');
\echo '   ok: voice test for telecalling'

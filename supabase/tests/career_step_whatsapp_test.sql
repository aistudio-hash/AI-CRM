-- =============================================================================
-- Careers WhatsApp for every step (migration 20270615000100): which step queues which message, the number, one waiting update per application, partner
-- requests, only approved templates are handed out, retries, old messages dropped, only the service role, and never a stop for the caller. After
-- recruiter_workflow_test.sql (its candidate rr.c2 and vacancy). Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Careers WhatsApp for every step'
reset role;
\i supabase/migrations/20270615000100_career_step_whatsapp.sql
\i supabase/migrations/20270615000100_career_step_whatsapp.sql
begin;
create temp table w on commit drop as select a.id as app, a.applicant_id as cand from career_applications a join auth.users u on u.id = a.applicant_id join career_postings j on j.id = a.posting_id
  where u.email = 'rr.c2@example.com' and j.title = 'RR Backend A';
select test.check((select count(*) = 1 from w), 'fixture: a candidate with an application');
delete from career_step_whatsapp;
update career_applicants set phone = '+91 98200 00456' where id = (select cand from w);
create function pg_temp.ev(k text, d jsonb) returns void language sql as $$ select private.career_event((select cand from w), (select app from w), k, d) $$;
select pg_temp.ev(k, d::jsonb) from (values ('CAREER_APPLICATION_SUBMITTED', '{}'), ('CAREER_TEST_INVITED', '{}'), ('CAREER_INTERVIEW_UPDATED', '{"status":"SCHEDULED"}'), ('CAREER_INTERVIEW_UPDATED', '{"status":"COMPLETED"}'),
  ('CAREER_CALL_SCHEDULED', '{"at":"2026-12-28T06:00:00Z"}'), ('CAREER_STAGE_CHANGED', '{"after":"SCREENING"}'), ('CAREER_DECISION_RECORDED', '{"decision":"SELECTED"}'), ('CAREER_OFFER_UPDATED', '{"status":"DRAFT"}'),
  ('CAREER_TEST_SUBMITTED', '{}')) v(k, d);
select test.check((select array_agg(template order by template) = array['amuwa_application_received', 'amuwa_application_update', 'amuwa_call_scheduled', 'amuwa_interview_update', 'amuwa_test_ready'] from career_step_whatsapp),
  'applied, test, interview, call and update; a finished interview, a draft offer and the candidate''s own step send nothing; two waiting updates are one');
select test.check((select bool_and(phone = '9820000456' and role <> '') and count(*) filter (where at is not null) = 1 from career_step_whatsapp), 'the ten-digit number, the job, and the time of the call only');
select test.check(jsonb_array_length(career_step_whatsapp_claim('{}', 'live')) = 0, 'no approved template: nothing is handed out');
create temp table c on commit drop as select x from jsonb_array_elements(career_step_whatsapp_claim(array['amuwa_test_ready', 'amuwa_call_scheduled'], 'live')) x;
select test.check((select count(*) = 2 and bool_and(x ->> 'to' = '+919820000456') from c), 'only the approved templates are handed out, with the number');
select test.check(jsonb_array_length(career_step_whatsapp_claim(array['amuwa_test_ready', 'amuwa_call_scheduled'], 'live')) = 0, 'and never twice');
select test.check((select bool_and(career_step_whatsapp_finish((x ->> 'id')::uuid, case when x ->> 'template' = 'amuwa_test_ready' then 'ACCEPTED' else 'RETRY' end, 'x', 200, 'wamid') in ('ACCEPTED', 'RETRY')) from c), 'the answer is recorded');
select test.check((select next_attempt_at > now() + interval '9 minutes' from career_step_whatsapp where status = 'RETRY'), 'a busy provider is tried again after 10 minutes');
select test.must_fail($$select career_step_whatsapp_finish((select id from career_step_whatsapp where status = 'ACCEPTED'), 'ACCEPTED')$$, 'a sent message is final', 'not being processed');
update career_step_whatsapp set status = 'PROCESSING', locked_until = now() - interval '1 minute' where status = 'RETRY';
update career_step_whatsapp set created_at = now() - interval '25 hours' where template = 'amuwa_interview_update';
select career_step_whatsapp_claim(array['amuwa_interview_update'], 'live');
select test.check((select status = 'SKIPPED' from career_step_whatsapp where template = 'amuwa_interview_update') and (select status = 'FAILED' from career_step_whatsapp where template = 'amuwa_call_scheduled'),
  'a message older than a day is dropped, and a lost attempt is not repeated');
-- no usable number, and a broken queue, never stop the step itself
delete from career_step_whatsapp;
update career_applicants set phone = '12345' where id = (select cand from w);
update auth.users set raw_user_meta_data = raw_user_meta_data - 'phone' where id = (select cand from w);
select pg_temp.ev('CAREER_STAGE_CHANGED', '{"after":"ON_HOLD"}');
select test.check((select count(*) = 0 from career_step_whatsapp), 'without a valid mobile number nothing is queued');
-- partners
insert into partner_requests (name, mobile) values ('Asha Partner', '9820000789');
update partner_requests set note = 'x' where mobile = '9820000789';
update partner_requests set status = 'CALLED' where mobile = '9820000789';
update partner_requests set status = 'NEW' where mobile = '9820000789';
update partner_requests set status = 'CALLED' where mobile = '9820000789';
select test.check((select array_agg(template || ':' || partner_status order by template) = array['amuwa_partner_enquiry:NEW', 'amuwa_partner_update:CALLED'] from career_step_whatsapp), 'a partner gets one message for the request and one per status');
alter table career_step_whatsapp add constraint broken check (template <> 'amuwa_partner_update') not valid;
update partner_requests set status = 'AGREED' where mobile = '9820000789';
select test.check((select status = 'AGREED' from partner_requests where mobile = '9820000789'), 'a problem in the queue never stops HR''s change');
set local role authenticated;
select test.must_fail('select * from career_step_whatsapp', 'staff and candidates cannot read the queue', 'permission denied');
select test.must_fail($$select career_step_whatsapp_claim(array['amuwa_test_ready'], 'live')$$, 'or take from it', 'permission denied');
reset role;
rollback;
\echo '=== CAREERS STEP WHATSAPP TESTS PASSED ==='

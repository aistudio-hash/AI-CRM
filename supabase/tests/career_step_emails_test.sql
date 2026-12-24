-- =============================================================================
-- Candidate e-mails for every step (migrations 20270606000200 and 20270608000300): one welcome e-mail per candidate account, which step each queued
-- message is about, and the e-mail for a planned call. Runs after recruiter_workflow_test.sql (same database): reuses its Recruiter rr_rec1 and its
-- candidates rr.c1 / rr.c2. Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Candidate e-mails: the welcome, one per step, and a planned call'
reset role;
\i supabase/migrations/20270606000200_career_step_emails.sql
\i supabase/migrations/20270606000200_career_step_emails.sql

create temp table vt (k text primary key, v uuid);
grant all on vt to authenticated, service_role;
insert into vt select 'app', a.id from career_applications a join auth.users u on u.id = a.applicant_id join career_postings j on j.id = a.posting_id
  where u.email = 'rr.c2@example.com' and j.title = 'RR Backend A';
insert into vt select 'cand', applicant_id from career_applications where id = (select v from vt where k = 'app');
insert into vt select 'other', id from auth.users where email = 'rr.c1@example.com';
select test.check((select count(*) = 3 from vt where v is not null), 'fixture: a candidate, their application to Recruiter 1''s vacancy, another candidate');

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

-- the later scripts define the claim again: back to the newest one for the tests that follow
\i supabase/migrations/20270608000400_interview_one_per_round.sql
reset role;
drop table vt;
\echo '=== CANDIDATE STEP E-MAIL TESTS PASSED ==='

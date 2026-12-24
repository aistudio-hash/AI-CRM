-- =============================================================================
-- The candidate sees the test's "Instructions for the candidate" (migration 20270605000300): public.career_assessment returns one new field,
-- `instructions`, and answers exactly as before otherwise. The body it had before (20261220030000) is kept here as test.old_career_assessment,
-- and both are called for the same candidate through a whole test (the list, before starting, started, answers saved, submitted): the answers
-- must be equal once the new field is taken out. Also: the candidate gets what HR wrote, never HR's own note or the answer key, and nobody else
-- gets anything.
-- Runs after recruiter_workflow_test.sql (same database): reuses its candidates rr.c1 / rr.c2 and the staff member tm_a. Cleans up after itself.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Test instructions for the candidate: one new field, the same answer otherwise'
reset role;
\i supabase/migrations/20270605000300_career_test_instructions.sql
\i supabase/migrations/20270605000300_career_test_instructions.sql

-- the body before this change, word for word (DATABASE_GUIDE section 6)
create or replace function test.old_career_assessment(p_id uuid default null,p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid:=private.career_me_id(); a public.career_attempts; t public.career_tests; k text; qs jsonb;
begin
 -- Finalize expired attempts before returning a candidate's state. Every save/submit also checks the server deadline.
 for a in select x.* from public.career_attempts x join public.career_applications c on c.id=x.application_id
   where c.applicant_id=me and x.started_at is not null and x.submitted_at is null and x.deadline<=clock_timestamp() loop
  perform private.career_finish(a.id);
 end loop;
 if p_id is null then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'application_id',x.application_id,'title',testrow.title,'duration_minutes',testrow.duration_minutes,'available_until',x.available_until,
    'started_at',x.started_at,'deadline',x.deadline,'submitted_at',x.submitted_at,'score',x.score,'passed',x.passed,'question_count',jsonb_array_length(testrow.questions),'version',x.version))
    from public.career_attempts x join public.career_tests testrow on testrow.id=x.test_id join public.career_applications c on c.id=x.application_id where c.applicant_id=me),'[]');
 end if;
 select x.* into a from public.career_attempts x join public.career_applications c on c.id=x.application_id where x.id=p_id and c.applicant_id=me for update of x;
 if a.id is null then raise exception 'NOT_FOUND: Assessment not found.'; end if;
 select * into t from public.career_tests where id=a.test_id;
 if p_data->>'action'='START' and a.started_at is null then
  if a.available_until<=clock_timestamp() or not exists(select 1 from public.career_applications where id=a.application_id and ((stage='ASSESSMENT' and a.training_enrollment_id is null) or (stage='TRAINING' and training_enrollment_id=a.training_enrollment_id))) then raise exception 'CONFLICT: This assessment is no longer available.'; end if;
  if a.training_day is not null and exists(select 1 from public.hr_training_enrollments e join public.hr_training_programs p on p.id=e.program_id where e.id=a.training_enrollment_id and (p.is_cancelled or private.hr_today()<p.start_date+(a.training_day-1))) then raise exception 'CONFLICT: This training day has not started or its program was cancelled.'; end if;
  update public.career_attempts set started_at=now(),deadline=least(available_until,now()+make_interval(mins=>t.duration_minutes)),version=version+1 where id=a.id returning * into a;
 elsif p_data->>'action' in ('SAVE','SUBMIT') and a.submitted_at is null then
  if a.started_at is null then raise exception 'CONFLICT: Start the test first.'; end if;
  if not exists(select 1 from public.career_applications where id=a.application_id and ((stage='ASSESSMENT' and a.training_enrollment_id is null) or (stage='TRAINING' and training_enrollment_id=a.training_enrollment_id))) then raise exception 'CONFLICT: This application is no longer in assessment.'; end if;
  if clock_timestamp()<a.deadline then
   if (p_data->>'version')::integer is distinct from a.version then raise exception 'CONFLICT: Answers changed in another window. Reload the test.'; end if;
   if jsonb_typeof(p_data->'answers') is distinct from 'object' or pg_column_size(p_data->'answers')>20000 then raise exception 'VALIDATION_ERROR: Invalid answers.'; end if;
   for k in select jsonb_object_keys(p_data->'answers') loop
    if k !~ '^(0|[1-9][0-9]{0,2})$' or k::integer>=jsonb_array_length(t.questions) or jsonb_typeof(p_data->'answers'->k)<>'number'
      or (p_data->'answers'->>k)::numeric<>trunc((p_data->'answers'->>k)::numeric)
      or (p_data->'answers'->>k)::integer not between 0 and jsonb_array_length(t.questions->(k::integer)->'options')-1 then raise exception 'VALIDATION_ERROR: Invalid question or answer.'; end if;
   end loop;
   update public.career_attempts set answers=p_data->'answers',version=version+1 where id=a.id returning * into a;
  end if;
  if p_data->>'action'='SUBMIT' or clock_timestamp()>=a.deadline then perform private.career_finish(a.id); end if;
 end if;
 select * into a from public.career_attempts where id=p_id;
 select coalesce(jsonb_agg(jsonb_build_object('prompt',q->>'prompt','options',q->'options')),'[]') into qs from jsonb_array_elements(t.questions) q;
 return (to_jsonb(a)-'test_id')||jsonb_build_object('title',t.title,'server_time',clock_timestamp(),'questions',case when a.started_at is not null and a.submitted_at is null then qs else '[]'::jsonb end);
end $$;
grant execute on function test.old_career_assessment(uuid, jsonb) to authenticated;

create temp table ti (k text primary key, v uuid);
grant all on ti to authenticated, service_role;
insert into ti select 'app', a.id from career_applications a join auth.users u on u.id = a.applicant_id join career_postings j on j.id = a.posting_id
  where u.email = 'rr.c2@example.com' and j.title = 'RR Backend A';
insert into ti select 'cand', applicant_id from career_applications where id = (select v from ti where k = 'app');
insert into ti select 'other', id from auth.users where email = 'rr.c1@example.com';
select test.check((select count(*) = 3 from ti where v is not null), 'fixture: a candidate with an application, and another candidate');
create temp table ti_orig as select id, stage from career_applications where id = (select v from ti where k = 'app');
update career_applications set stage = 'ASSESSMENT' where id = (select v from ti where k = 'app');
-- a question set with instructions (and HR's own note), and one without; both sent to the candidate
with t as (insert into career_tests (title, duration_minutes, pass_percent, questions, instructions, description)
  values ('TI product knowledge', 10, 50, '[{"prompt":"Q1","options":["a","b"],"correct":1},{"prompt":"Q2","options":["c","d","e"],"correct":0}]'::jsonb,
          E'Read the WhatsApp API guide first.\nKeep a pen ready.', 'HR note: internal only') returning id)
insert into ti select 'test', id from t;
with t as (insert into career_tests (title, duration_minutes, pass_percent, questions)
  values ('TI no instructions', 10, 50, '[{"prompt":"Q1","options":["a","b"],"correct":0}]'::jsonb) returning id)
insert into ti select 'test2', id from t;
with t as (insert into career_attempts (application_id, test_id, available_until)
  values ((select v from ti where k = 'app'), (select v from ti where k = 'test'), now() + interval '2 days') returning id)
insert into ti select 'att', id from t;
with t as (insert into career_attempts (application_id, test_id, available_until)
  values ((select v from ti where k = 'app'), (select v from ti where k = 'test2'), now() + interval '2 days') returning id)
insert into ti select 'att2', id from t;

-- the same answer once the new field is taken out: the list, and one test (the server's clock is read at different moments, so it is left out)
create function pg_temp.same_list() returns boolean language sql as $$
  select (select jsonb_agg(e - 'instructions' order by e ->> 'id') from jsonb_array_elements(public.career_assessment()) e)
       = (select jsonb_agg(e order by e ->> 'id') from jsonb_array_elements(test.old_career_assessment()) e)
$$;
create function pg_temp.same_one(p_id uuid) returns boolean language sql as $$
  select (public.career_assessment(p_id) - 'instructions' - 'server_time') = (test.old_career_assessment(p_id) - 'server_time')
$$;
grant execute on function pg_temp.same_list(), pg_temp.same_one(uuid) to authenticated;

-- ------------------------------------------------------------------ the candidate
\echo '   the candidate: the instructions are there, everything else is as before'
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ti where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select count(*) >= 2 from jsonb_array_elements(career_assessment())), 'the comparison is about real rows: the candidate has at least the two new tests');
select test.check(pg_temp.same_list(), 'the list answers as before once the new field is taken out');
select test.check((select e ->> 'instructions' = E'Read the WhatsApp API guide first.\nKeep a pen ready.' from jsonb_array_elements(career_assessment()) e where e ->> 'id' = (select v::text from ti where k = 'att')),
  'the list carries what HR wrote for the candidate, line break included');
select test.check((select e ? 'instructions' and e -> 'instructions' = 'null'::jsonb from jsonb_array_elements(career_assessment()) e where e ->> 'id' = (select v::text from ti where k = 'att2')),
  'a test without instructions says so (null), it does not leave the field out');
select test.check((select x::text not like '%HR note%' and x::text not like '%"correct"%' from (select career_assessment() x) y), 'the list never carries HR''s own note or an answer key');
select test.check(pg_temp.same_one((select v from ti where k = 'att')), 'before starting: one test answers as before');
select test.check((select x ->> 'instructions' like 'Read the WhatsApp API guide first.%' and jsonb_array_length(x -> 'questions') = 0 and x ->> 'started_at' is null
                     from (select career_assessment((select v from ti where k = 'att')) x) y), 'before starting the candidate sees the instructions and no question yet');
-- start through the new version
select test.check((select x ->> 'started_at' is not null and jsonb_array_length(x -> 'questions') = 2 and x ->> 'instructions' like 'Read the%' and x::text not like '%"correct"%' and x::text not like '%HR note%'
                     from (select career_assessment((select v from ti where k = 'att'), '{"action":"START"}') x) y), 'starting gives the two questions, still with the instructions and without the answer key');
select test.check(pg_temp.same_one((select v from ti where k = 'att')), 'started: one test answers as before');
-- save an answer through the new version
select test.check((select x -> 'answers' = '{"0": 1}'::jsonb from (select career_assessment((select v from ti where k = 'att'),
                     jsonb_build_object('action', 'SAVE', 'version', (career_assessment((select v from ti where k = 'att')) ->> 'version')::int, 'answers', '{"0":1}'::jsonb)) x) y), 'an answer is saved as before');
select test.check(pg_temp.same_one((select v from ti where k = 'att')), 'with a saved answer: one test answers as before');
-- the second test is started through the OLD version: both versions read what the other wrote
select test.check((select x ->> 'started_at' is not null from (select test.old_career_assessment((select v from ti where k = 'att2'), '{"action":"START"}') x) y), 'the old version starts the second test');
select test.check(pg_temp.same_one((select v from ti where k = 'att2')) and pg_temp.same_list(), 'a test started by the old version reads the same through both');
-- submit through the new version: graded as before
select test.check((select (x ->> 'passed')::boolean and x ->> 'submitted_at' is not null and jsonb_array_length(x -> 'questions') = 0 and x ->> 'instructions' like 'Read the%'
                     from (select career_assessment((select v from ti where k = 'att'),
                       jsonb_build_object('action', 'SUBMIT', 'version', (career_assessment((select v from ti where k = 'att')) ->> 'version')::int, 'answers', '{"0":1,"1":0}'::jsonb)) x) y),
  'submitting grades the test as before (both answers right: passed)');
select test.check(pg_temp.same_one((select v from ti where k = 'att')) and pg_temp.same_list(), 'submitted: one test and the list answer as before');
reset role;

-- ------------------------------------------------------------------ nobody else
\echo '   nobody else gets anything'
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ti where k = 'other'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_assessment((select v from ti where k = 'att'))$$, 'another candidate cannot open the test', 'NOT_FOUND');
select test.check((select count(*) = 0 from jsonb_array_elements(career_assessment()) e where e ->> 'id' in (select v::text from ti where k in ('att', 'att2'))), 'and does not see it in their list');
select test.login('tm_a');
select test.must_fail($$select career_assessment()$$, 'a staff member is not a candidate');
reset role;
set role anon;
select test.must_fail($$select career_assessment()$$, 'a visitor cannot call it', 'permission denied');
reset role;

-- ------------------------------------------------------------------ clean up
delete from career_attempts where id in (select v from ti where k in ('att', 'att2'));
delete from career_tests where id in (select v from ti where k in ('test', 'test2'));
update career_applications set stage = (select stage from ti_orig) where id = (select v from ti where k = 'app');
drop function test.old_career_assessment(uuid, jsonb);
\echo '   ok: test instructions for the candidate'

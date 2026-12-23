-- =============================================================================
-- The candidate sees the test's "Instructions for the candidate" before starting (asked in the hiring meeting: tell the candidate what to study
-- before the product-knowledge test).
--
-- HR already writes these in the question bank (career_tests.instructions, 20270424000100), up to 2000 characters, but the candidate's function
-- never returned them, so they were shown to nobody. This adds one field, `instructions`, to what public.career_assessment returns: in the list
-- of the candidate's tests and in a single test. It is null when HR wrote none.
--
-- SAME ANSWER otherwise: the body is the one from 20261220030000 with those two additions and nothing else changed (the deadline, the checks,
-- the saving and the grading are untouched). supabase/tests/career_test_instructions_test.sql keeps the old body and requires both versions to
-- answer the same once the new field is taken out.
--
-- Never returned to the candidate, as before: the answer key, "About this set" (career_tests.description, HR's own note) and anything about
-- other candidates.
-- Safe to run twice. Old code ignores the new field.
-- =============================================================================

create or replace function public.career_assessment(p_id uuid default null,p_data jsonb default null)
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
    'started_at',x.started_at,'deadline',x.deadline,'submitted_at',x.submitted_at,'score',x.score,'passed',x.passed,'question_count',jsonb_array_length(testrow.questions),'version',x.version,'instructions',testrow.instructions))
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
 return (to_jsonb(a)-'test_id')||jsonb_build_object('title',t.title,'instructions',t.instructions,'server_time',clock_timestamp(),'questions',case when a.started_at is not null and a.submitted_at is null then qs else '[]'::jsonb end);
end $$;
revoke all on function public.career_assessment(uuid,jsonb) from public,anon;
grant execute on function public.career_assessment(uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';

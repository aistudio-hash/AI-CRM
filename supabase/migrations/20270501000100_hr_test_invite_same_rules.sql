-- =============================================================================
-- HR staff and HR Recruiters follow the same rules when they invite a candidate to a portal test (owner decision, 11 Dec 2026).
--
-- A Recruiter's invitation (public.recruiter_assessment_invite) refuses a question set that is archived and a set made for another department
-- than the vacancy's. The HR staff invitation (public.hr_career_invite, the HR Assistant's path) only checked that the test exists, so it
-- let an archived set or a set for another department through. It now refuses both, with the same wording as the Recruiter's.
--
-- Safe to run twice. Works before the question bank migration (20270424000100): the two columns are read from the row as JSON, so a database
-- without them behaves exactly as before. The code needs no change.
-- Unchanged on purpose: public.hr_career_training_invite (training-day assessments) and public.recruiter_assessment_invite.
-- =============================================================================

-- public.hr_career_invite: latest definition from 20261220020000_candidate_assessments_workflow.sql; plus the archived and department rules
create or replace function public.hr_career_invite(p_application uuid,p_test uuid,p_until timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 c public.career_applications;
 a public.career_attempts;
 ct public.career_tests;
 v_vacancy_dept uuid;
 v_set_dept uuid;
begin
 perform private.hr_require_staff();
 select * into c from public.career_applications where id=p_application for update;
 if c.id is null then raise exception 'NOT_FOUND: Application not found.'; end if;
 if c.stage not in ('SUBMITTED','SCREENING','ASSESSMENT','ON_HOLD') or p_until is null or p_until<=now() then raise exception 'VALIDATION_ERROR: Choose an active application and future deadline.'; end if;
 select * into ct from public.career_tests where id=p_test;
 if ct.id is null then raise exception 'NOT_FOUND: Test not found.'; end if;
 -- the same two rules as a Recruiter's invitation (the columns come from 20270424000100; read as JSON so an older database still works)
 if to_jsonb(ct) ->> 'archived_at' is not null then
  raise exception 'VALIDATION_ERROR: This question set is archived. Choose another test.' using errcode = 'P0001';
 end if;
 v_set_dept := nullif(to_jsonb(ct) ->> 'department_id', '')::uuid;
 if v_set_dept is not null then
  select pos.department_id into v_vacancy_dept from public.career_postings cp join public.hr_positions pos on pos.id = cp.position_id where cp.id = c.posting_id;
  if v_vacancy_dept is distinct from v_set_dept then
   raise exception 'VALIDATION_ERROR: This question set is for another department. Choose a set for this vacancy''s department or a general one.' using errcode = 'P0001';
  end if;
 end if;
 insert into public.career_attempts(application_id,test_id,available_until) values(c.id,p_test,p_until) on conflict(application_id,test_id) do nothing returning * into a;
 if a.id is null then select * into a from public.career_attempts where application_id=c.id and test_id=p_test; return to_jsonb(a)-'answers'; end if;
 update public.career_applications set stage='ASSESSMENT',version=version+1,updated_at=now() where id=c.id;
 perform private.career_event(c.applicant_id,c.id,'CAREER_TEST_INVITED',jsonb_build_object('attempt_id',a.id));
 perform private.rec_event(c.hr_candidate_id,'ASSESSMENT','Candidate invited to portal assessment');
 return to_jsonb(a)-'answers';
end $$;
revoke all on function public.hr_career_invite(uuid,uuid,timestamptz) from public,anon;
grant execute on function public.hr_career_invite(uuid,uuid,timestamptz) to authenticated;

notify pgrst, 'reload schema';

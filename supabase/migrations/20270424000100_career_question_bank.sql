-- Question bank for portal assessments: reusable, department-specific MCQ sets that HR Recruiters import from an Excel template.
-- A set is a row of public.career_tests (the existing immutable test), so invitations, the locked test page, scoring and results are unchanged.
-- Safe to run twice. Old code keeps working before this runs (it only reads the columns it already knew).

alter table public.career_tests add column if not exists department_id uuid references public.departments(id) on delete set null;
alter table public.career_tests add column if not exists description text;
alter table public.career_tests add column if not exists instructions text;
alter table public.career_tests add column if not exists archived_at timestamptz;
alter table public.career_tests add column if not exists source text not null default 'MANUAL';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'career_tests_source_check') then
    alter table public.career_tests add constraint career_tests_source_check check (source in ('MANUAL', 'EXCEL'));
  end if;
end $$;
create index if not exists career_tests_department_idx on public.career_tests(department_id) where archived_at is null;

-- The tests an invitation can use: not archived; with the department a set is meant for.
create or replace function public.recruiter_tests()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.recruiter_require();
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'durationMinutes', t.duration_minutes, 'passPercent', t.pass_percent,
                     'questions', jsonb_array_length(t.questions), 'departmentId', t.department_id, 'department', d.name) order by t.title)
                   from public.career_tests t left join public.departments d on d.id = t.department_id where t.archived_at is null), '[]'::jsonb);
end $$;
revoke all on function public.recruiter_tests() from public, anon;
grant execute on function public.recruiter_tests() to authenticated;

-- Everything in the bank, archived sets optional.
create or replace function public.recruiter_question_bank(p_archived boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.recruiter_require();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'title', t.title, 'description', t.description, 'instructions', t.instructions,
      'departmentId', t.department_id, 'department', d.name, 'durationMinutes', t.duration_minutes, 'passPercent', t.pass_percent,
      'questions', jsonb_array_length(t.questions), 'source', t.source, 'archived', t.archived_at is not null, 'createdAt', t.created_at,
      'createdBy', p.full_name, 'timesUsed', (select count(*) from public.career_attempts a where a.test_id = t.id)) order by t.created_at desc)
    from public.career_tests t left join public.departments d on d.id = t.department_id left join public.profiles p on p.id = t.created_by
    where (p_archived or t.archived_at is null)), '[]'::jsonb);
end $$;
revoke all on function public.recruiter_question_bank(boolean) from public, anon;
grant execute on function public.recruiter_question_bank(boolean) to authenticated;

-- Save a set read from the Excel template. Rules are checked here whatever the browser sent.
create or replace function public.recruiter_question_set_save(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q jsonb;
  v_id uuid;
  v_dept uuid;
  v_title text := btrim(coalesce(p_data->>'title', ''));
  v_n integer;
begin
  perform private.recruiter_require();
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'VALIDATION_ERROR: Send the question set.' using errcode = 'P0001'; end if;
  if length(v_title) not between 2 and 160 then raise exception 'VALIDATION_ERROR: Give the set a name of 2 to 160 letters.' using errcode = 'P0001'; end if;
  if coalesce(p_data->>'durationMinutes', '') !~ '^\d{1,3}$' or (p_data->>'durationMinutes')::integer not between 1 and 180 then
    raise exception 'VALIDATION_ERROR: Time allowed must be 1 to 180 minutes.' using errcode = 'P0001'; end if;
  if coalesce(p_data->>'passPercent', '') !~ '^\d{1,3}$' or (p_data->>'passPercent')::integer not between 1 and 100 then
    raise exception 'VALIDATION_ERROR: Pass mark must be 1 to 100 percent.' using errcode = 'P0001'; end if;
  if length(coalesce(p_data->>'description', '')) > 500 or length(coalesce(p_data->>'instructions', '')) > 2000 then
    raise exception 'VALIDATION_ERROR: The description or instructions are too long.' using errcode = 'P0001'; end if;
  if nullif(p_data->>'departmentId', '') is not null then
    if p_data->>'departmentId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'VALIDATION_ERROR: Choose a department from the list.' using errcode = 'P0001'; end if;
    v_dept := (p_data->>'departmentId')::uuid;
    if not exists (select 1 from public.departments where id = v_dept) then raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0001'; end if;
  end if;
  if jsonb_typeof(p_data->'questions') is distinct from 'array' then raise exception 'VALIDATION_ERROR: The set has no questions.' using errcode = 'P0001'; end if;
  v_n := jsonb_array_length(p_data->'questions');
  if v_n not between 1 and 100 then raise exception 'VALIDATION_ERROR: A set needs 1 to 100 questions (this one has %).', v_n using errcode = 'P0001'; end if;
  for q in select value from jsonb_array_elements(p_data->'questions') loop
    if jsonb_typeof(q) <> 'object' or length(btrim(coalesce(q->>'prompt', ''))) not between 1 and 2000
       or jsonb_typeof(q->'options') is distinct from 'array' or jsonb_array_length(q->'options') not between 2 and 6
       or coalesce(q->>'correct', '') !~ '^\d$' or (q->>'correct')::integer >= jsonb_array_length(q->'options')
       or exists (select 1 from jsonb_array_elements(q->'options') x where jsonb_typeof(x) <> 'string' or length(btrim(x #>> '{}')) not between 1 and 500) then
      raise exception 'VALIDATION_ERROR: Every question needs its text, 2 to 6 choices and one correct choice.' using errcode = 'P0001';
    end if;
  end loop;
  if exists (select 1 from public.career_tests where archived_at is null and lower(title) = lower(v_title) and department_id is not distinct from v_dept) then
    raise exception 'CONFLICT: A set with this name already exists for this department. Archive it first or use another name.' using errcode = 'P0001';
  end if;
  insert into public.career_tests (title, duration_minutes, pass_percent, questions, created_by, department_id, description, instructions, source)
  values (v_title, (p_data->>'durationMinutes')::integer, (p_data->>'passPercent')::integer,
          (select jsonb_agg(jsonb_build_object('prompt', btrim(x.value->>'prompt'), 'options', x.value->'options', 'correct', (x.value->>'correct')::integer) order by x.ord)
             from jsonb_array_elements(p_data->'questions') with ordinality x(value, ord)),
          private.my_id(), v_dept, nullif(btrim(coalesce(p_data->>'description', '')), ''), nullif(btrim(coalesce(p_data->>'instructions', '')), ''), 'EXCEL')
  returning id into v_id;
  perform private.write_audit('CAREER_QUESTION_SET_SAVED', 'career_test', v_id, null, null, jsonb_build_object('title', v_title, 'questions', v_n));
  return jsonb_build_object('id', v_id, 'questions', v_n);
end $$;
revoke all on function public.recruiter_question_set_save(jsonb) from public, anon;
grant execute on function public.recruiter_question_set_save(jsonb) to authenticated;

-- Archive (hide from new invitations; past results keep working) or bring a set back.
create or replace function public.recruiter_question_set_archive(p_id uuid, p_archived boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.career_tests;
begin
  perform private.recruiter_require();
  select * into t from public.career_tests where id = p_id for update;
  if t.id is null then raise exception 'NOT_FOUND: Question set not found.' using errcode = 'P0001'; end if;
  if p_archived is null then raise exception 'VALIDATION_ERROR: Choose archive or restore.' using errcode = 'P0001'; end if;
  if p_archived and t.archived_at is null then
    update public.career_tests set archived_at = now() where id = p_id;
  elsif not p_archived and t.archived_at is not null then
    if exists (select 1 from public.career_tests where archived_at is null and id <> p_id and lower(title) = lower(t.title) and department_id is not distinct from t.department_id) then
      raise exception 'CONFLICT: Another set with this name is already in use for this department.' using errcode = 'P0001'; end if;
    update public.career_tests set archived_at = null where id = p_id;
  end if;
  perform private.write_audit(case when p_archived then 'CAREER_QUESTION_SET_ARCHIVED' else 'CAREER_QUESTION_SET_RESTORED' end, 'career_test', p_id, null, null, jsonb_build_object('title', t.title));
  return jsonb_build_object('id', p_id, 'archived', p_archived);
end $$;
revoke all on function public.recruiter_question_set_archive(uuid, boolean) from public, anon;
grant execute on function public.recruiter_question_set_archive(uuid, boolean) to authenticated;

-- Invitation: same as before (20261222000300), plus: an archived set cannot be used and a department set only goes to that department's vacancies.
create or replace function public.recruiter_assessment_invite(p_application uuid, p_test uuid, p_until timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.career_applications;
  t public.career_attempts;
  ct public.career_tests;
  v_before text;
  v_vacancy_dept uuid;
begin
  perform private.recruiter_assert_access(p_application);
  select * into a from public.career_applications where id = p_application for update;
  if a.stage not in ('SUBMITTED', 'SCREENING', 'ASSESSMENT', 'ON_HOLD') or p_until is null or p_until <= now() then
    raise exception 'VALIDATION_ERROR: Choose an open application and a deadline in the future.' using errcode = 'P0001';
  end if;
  select * into ct from public.career_tests where id = p_test;
  if ct.id is null then
    raise exception 'NOT_FOUND: Test not found.' using errcode = 'P0001';
  end if;
  if ct.archived_at is not null then
    raise exception 'VALIDATION_ERROR: This question set is archived. Choose another test.' using errcode = 'P0001';
  end if;
  if ct.department_id is not null then
    select pos.department_id into v_vacancy_dept from public.career_postings cp join public.hr_positions pos on pos.id = cp.position_id where cp.id = a.posting_id;
    if v_vacancy_dept is distinct from ct.department_id then
      raise exception 'VALIDATION_ERROR: This question set is for another department. Choose a set for this vacancy''s department or a general one.' using errcode = 'P0001';
    end if;
  end if;
  v_before := private.recruiter_stage_of(a.id);
  insert into public.career_attempts (application_id, test_id, available_until) values (a.id, p_test, p_until)
  on conflict (application_id, test_id) do nothing returning * into t;
  if t.id is null then
    select * into t from public.career_attempts where application_id = a.id and test_id = p_test;
    return jsonb_build_object('id', t.id, 'alreadyInvited', true);
  end if;
  update public.career_applications set stage = 'ASSESSMENT', version = version + 1, updated_at = now() where id = a.id;
  perform private.career_event(a.applicant_id, a.id, 'CAREER_TEST_INVITED', jsonb_build_object('attempt_id', t.id));
  perform private.rec_event(a.hr_candidate_id, 'ASSESSMENT', 'Candidate invited to portal assessment');
  perform private.recruiter_log(a.id, v_before, 'Assessment invitation sent');
  return jsonb_build_object('id', t.id, 'alreadyInvited', false);
end $$;
revoke all on function public.recruiter_assessment_invite(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.recruiter_assessment_invite(uuid, uuid, timestamptz) to authenticated;

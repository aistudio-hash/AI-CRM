-- =============================================================================
-- Voice test for telecalling (owner decision, 22 Dec 2026): HR asks a candidate to record a short voice sample on the careers website, listens to
-- it in the CRM and records the result. Audio only, about one minute.
--
-- Flow: HR requests a voice test for an application and writes what the candidate should say (the prompt). The candidate records it on the careers
-- website, which uploads one WAV file (at most 3 MB). The server checks the stored file and seals a copy before the test counts as submitted (the
-- same way a resume is completed: the browser can never mark its own upload as done). HR listens through a short-lived link and records
-- PASSED or FAILED with a note. One test waits per application; HR can cancel a waiting one and can ask again after a result.
--
-- What it does NOT do: it never moves the application's stage and never rejects anybody. It is information for HR, like a call note.
-- The candidate sees only: requested, submitted, reviewed. The result and HR's note stay inside the CRM.
--
-- Who: the candidate for their own application; the Recruiter for their own vacancies; HR staff (the HR Assistant) for every application
-- (private.recruiter_assert_access). Everyone else is refused.
-- The candidate is told through the careers event CAREER_VOICE_TEST_REQUESTED (shown in the portal's updates; not e-mailed: the shared
-- private.career_event is not changed). HR is told through the CRM notifications when the recording arrives.
--
-- Safe to run twice. The code works before it is run (the new screens ask for functions that do not exist yet and show nothing).
-- =============================================================================

create table if not exists public.career_voice_tests (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.career_applications (id),
  -- what the candidate is asked to say, written by HR
  prompt text not null check (length(prompt) between 10 and 1000),
  status text not null default 'REQUESTED' check (status in ('REQUESTED', 'SUBMITTED', 'PASSED', 'FAILED', 'CANCELLED')),
  requested_by uuid not null,
  -- the upload in progress: reserved by the candidate, never trusted until the server has checked the stored file
  upload_path text,
  upload_size bigint check (upload_size is null or upload_size between 1 and 3145728),
  upload_count integer not null default 0,
  -- the sealed recording, set only by the server after verification
  storage_provider text check (storage_provider is null or storage_provider in ('SUPABASE', 'R2')),
  storage_bucket text not null default 'career-resumes',
  storage_path text,
  size_bytes bigint,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create unique index if not exists career_voice_tests_one_waiting_idx on public.career_voice_tests (application_id) where status = 'REQUESTED';
create index if not exists career_voice_tests_app_idx on public.career_voice_tests (application_id, created_at);
alter table public.career_voice_tests enable row level security;
revoke all on public.career_voice_tests from public, anon, authenticated;

-- an application that is over takes no new voice test and no new recording
create or replace function private.career_voice_closed(a public.career_applications)
returns boolean language sql immutable set search_path = '' as $$
  select a.stage in ('REJECTED', 'WITHDRAWN', 'COMPLETED')
$$;
revoke all on function private.career_voice_closed(public.career_applications) from public, anon, authenticated;

-- what HR sees
create or replace function private.career_voice_json(v public.career_voice_tests)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'applicationId', v.application_id, 'prompt', v.prompt, 'status', v.status, 'requestedAt', v.created_at,
           'submittedAt', v.submitted_at, 'reviewedAt', v.reviewed_at, 'note', v.review_note, 'hasAudio', v.storage_path is not null, 'sizeBytes', v.size_bytes)
$$;
revoke all on function private.career_voice_json(public.career_voice_tests) from public, anon, authenticated;

-- what the candidate sees: never the result or HR's note
create or replace function private.career_voice_candidate_json(v public.career_voice_tests, p_vacancy text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'applicationId', v.application_id, 'vacancy', p_vacancy, 'prompt', v.prompt,
           'status', case when v.status in ('PASSED', 'FAILED') then 'REVIEWED' else v.status end,
           'maxSeconds', 60, 'maxBytes', 3145728, 'requestedAt', v.created_at, 'submittedAt', v.submitted_at)
$$;
revoke all on function private.career_voice_candidate_json(public.career_voice_tests, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The candidate's side
-- ---------------------------------------------------------------------------
-- no id: the candidate's voice tests (cancelled ones are not shown).
-- id + { action: 'BEGIN', size_bytes, storage_provider }: reserves the upload of one recording.
-- id + { action: 'READ_UPLOAD' }: the reserved upload, for the server's verification.
create or replace function public.career_voice_test(p_id uuid default null, p_data jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  v public.career_voice_tests;
  a public.career_applications;
  v_size bigint;
begin
  if p_id is null then
    return jsonb_build_object('items', coalesce((select jsonb_agg(private.career_voice_candidate_json(t, j.title) order by t.created_at desc)
             from public.career_voice_tests t join public.career_applications c on c.id = t.application_id join public.career_postings j on j.id = c.posting_id
            where c.applicant_id = me and t.status <> 'CANCELLED'), '[]'::jsonb));
  end if;
  select * into v from public.career_voice_tests where id = p_id for update;
  if v.id is not null then select * into a from public.career_applications where id = v.application_id and applicant_id = me; end if;
  if v.id is null or a.id is null or v.status = 'CANCELLED' then raise exception 'NOT_FOUND: Voice test not found.' using errcode = 'P0001'; end if;

  if p_data ->> 'action' = 'BEGIN' then
    if v.status <> 'REQUESTED' then raise exception 'CONFLICT: This voice test has already been submitted.' using errcode = 'P0001'; end if;
    if private.career_voice_closed(a) then raise exception 'CONFLICT: This application is closed.' using errcode = 'P0001'; end if;
    if jsonb_typeof(p_data -> 'size_bytes') is distinct from 'number' or (p_data ->> 'size_bytes')::numeric <> trunc((p_data ->> 'size_bytes')::numeric)
       or (p_data ->> 'size_bytes')::numeric not between 1 and 3145728 or coalesce(p_data ->> 'storage_provider', '') not in ('R2', 'SUPABASE') then
      raise exception 'VALIDATION_ERROR: Record a voice sample of at most one minute.' using errcode = 'P0001';
    end if;
    -- bounds abandoned uploads for one test
    if v.upload_count >= 10 then raise exception 'CONFLICT: Too many attempts for this voice test. Contact HR.' using errcode = 'P0001'; end if;
    v_size := (p_data ->> 'size_bytes')::bigint;
    update public.career_voice_tests
       set upload_path = me::text || '/voice/' || gen_random_uuid()::text || '.wav', upload_size = v_size, storage_provider = p_data ->> 'storage_provider',
           upload_count = upload_count + 1
     where id = v.id returning * into v;
  elsif p_data ->> 'action' is distinct from 'READ_UPLOAD' then
    return private.career_voice_candidate_json(v, (select j.title from public.career_postings j where j.id = a.posting_id));
  end if;
  return private.career_voice_candidate_json(v, (select j.title from public.career_postings j where j.id = a.posting_id))
      || jsonb_build_object('upload', jsonb_build_object('provider', v.storage_provider, 'bucket', v.storage_bucket, 'path', v.upload_path, 'size', v.upload_size));
end $$;
revoke all on function public.career_voice_test(uuid, jsonb) from public, anon;
grant execute on function public.career_voice_test(uuid, jsonb) to authenticated;

-- Server only: after the stored file has been checked and a sealed copy written, the test becomes submitted and HR is told.
create or replace function public.career_voice_test_verified(p_id uuid, p_size bigint, p_path text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.career_voice_tests;
  a public.career_applications;
  v_to uuid;
  v_name text;
begin
  select * into v from public.career_voice_tests where id = p_id for update;
  if v.id is null then raise exception 'NOT_FOUND: Voice test not found.' using errcode = 'P0001'; end if;
  -- a repeated completion keeps the first sealed recording (the caller removes its duplicate)
  if v.status <> 'REQUESTED' then return jsonb_build_object('id', v.id, 'status', v.status, 'path', v.storage_path); end if;
  if p_size is null or p_size not between 1 and 3145728 or coalesce(p_path, '') = '' then raise exception 'VALIDATION_ERROR: Invalid recording.' using errcode = 'P0001'; end if;
  update public.career_voice_tests set status = 'SUBMITTED', storage_path = p_path, size_bytes = p_size, submitted_at = now(), upload_path = null, upload_size = null
   where id = v.id returning * into v;
  select * into a from public.career_applications where id = v.application_id;
  select coalesce(hc.owner_id, j.responsible_id), ap.name into v_to, v_name
    from public.career_postings j join public.career_applicants ap on ap.id = a.applicant_id left join public.hr_candidates hc on hc.id = a.hr_candidate_id
   where j.id = a.posting_id;
  if v_to is not null then
    perform private.notify(v_to, 'RECRUITER_VOICE_TEST_SUBMITTED', 'Voice test received: ' || coalesce(nullif(v_name, ''), 'candidate'), 'Listen to the recording and record the result.', 'career_application', a.id);
  else
    perform private.notify_hr_leadership('RECRUITER_VOICE_TEST_SUBMITTED', 'Voice test received: ' || coalesce(nullif(v_name, ''), 'candidate'), 'Listen to the recording and record the result.', a.posting_id);
  end if;
  perform private.career_event(a.applicant_id, a.id, 'CAREER_VOICE_TEST_SUBMITTED', jsonb_build_object('voice_test_id', v.id));
  return jsonb_build_object('id', v.id, 'status', v.status, 'path', v.storage_path);
end $$;
revoke all on function public.career_voice_test_verified(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.career_voice_test_verified(uuid, bigint, text) to service_role;

-- ---------------------------------------------------------------------------
-- HR's side (the Recruiter of the vacancy, the HR Assistant, HR leadership)
-- ---------------------------------------------------------------------------
create or replace function public.recruiter_voice_tests(p_application uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  a public.career_applications;
begin
  perform private.recruiter_assert_access(p_application);
  select * into a from public.career_applications where id = p_application;
  return jsonb_build_object(
    'canRequest', not private.career_voice_closed(a) and not exists (select 1 from public.career_voice_tests t where t.application_id = a.id and t.status = 'REQUESTED'),
    'items', coalesce((select jsonb_agg(private.career_voice_json(t) order by t.created_at desc) from public.career_voice_tests t where t.application_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.recruiter_voice_tests(uuid) from public, anon;
grant execute on function public.recruiter_voice_tests(uuid) to authenticated;

create or replace function public.recruiter_voice_test_request(p_application uuid, p_prompt text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.career_applications;
  v public.career_voice_tests;
  v_prompt text := btrim(coalesce(p_prompt, ''));
begin
  perform private.recruiter_assert_access(p_application);
  select * into a from public.career_applications where id = p_application for update;
  if length(v_prompt) not between 10 and 1000 then
    raise exception 'VALIDATION_ERROR: Write what the candidate should say (10 to 1000 characters).' using errcode = 'P0001';
  end if;
  if private.career_voice_closed(a) then raise exception 'CONFLICT: This application is closed.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.career_voice_tests t where t.application_id = a.id and t.status = 'REQUESTED') then
    raise exception 'CONFLICT: A voice test is already waiting for this candidate.' using errcode = 'P0001';
  end if;
  insert into public.career_voice_tests (application_id, prompt, requested_by) values (a.id, v_prompt, auth.uid()) returning * into v;
  perform private.career_event(a.applicant_id, a.id, 'CAREER_VOICE_TEST_REQUESTED', jsonb_build_object('voice_test_id', v.id));
  return private.career_voice_json(v);
end $$;
revoke all on function public.recruiter_voice_test_request(uuid, text) from public, anon;
grant execute on function public.recruiter_voice_test_request(uuid, text) to authenticated;

-- action PASSED | FAILED (a submitted test, with an optional note), CANCEL (a test still waiting for the candidate)
create or replace function public.recruiter_voice_test_review(p_id uuid, p_action text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.career_voice_tests;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v from public.career_voice_tests where id = p_id for update;
  -- an unknown test and a test outside the caller's scope look the same
  perform private.recruiter_assert_access(coalesce(v.application_id, p_id));
  if p_action is null or p_action not in ('PASSED', 'FAILED', 'CANCEL') then
    raise exception 'VALIDATION_ERROR: Choose passed, failed or cancel.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 1000 then raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001'; end if;
  if p_action = 'CANCEL' then
    if v.status <> 'REQUESTED' then raise exception 'CONFLICT: Only a voice test that is still waiting can be cancelled.' using errcode = 'P0001'; end if;
    update public.career_voice_tests set status = 'CANCELLED', reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note where id = v.id returning * into v;
  else
    if v.status <> 'SUBMITTED' then raise exception 'CONFLICT: Record a result once the candidate has sent the recording, and only once.' using errcode = 'P0001'; end if;
    update public.career_voice_tests set status = p_action, reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note where id = v.id returning * into v;
  end if;
  perform private.write_audit('CAREER_VOICE_TEST_' || v.status, 'career_application', v.application_id, null, null,
    jsonb_build_object('actor_auth_id', auth.uid(), 'voice_test_id', v.id, 'note', v_note));
  return private.career_voice_json(v);
end $$;
revoke all on function public.recruiter_voice_test_review(uuid, text, text) from public, anon;
grant execute on function public.recruiter_voice_test_review(uuid, text, text) to authenticated;

-- where the sealed recording is, for the server to sign a short-lived link (the browser never receives the path)
create or replace function public.recruiter_voice_test_audio(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.career_voice_tests;
begin
  select * into v from public.career_voice_tests where id = p_id;
  perform private.recruiter_assert_access(coalesce(v.application_id, p_id));
  if v.storage_path is null then raise exception 'NOT_FOUND: No recording yet.' using errcode = 'P0001'; end if;
  return jsonb_build_object('provider', v.storage_provider, 'bucket', v.storage_bucket, 'path', v.storage_path, 'fileName', 'voice-test-' || left(v.id::text, 8) || '.wav');
end $$;
revoke all on function public.recruiter_voice_test_audio(uuid) from public, anon;
grant execute on function public.recruiter_voice_test_audio(uuid) to authenticated;

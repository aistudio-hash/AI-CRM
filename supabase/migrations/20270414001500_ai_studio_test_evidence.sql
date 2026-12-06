-- =============================================================================
-- AI Studio developer management, Phase 5c: evidence files of a test result (screenshots and PDFs).
-- Plan: docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §16 ("Files"); needs Phase 5b (20270414001400_ai_studio_test_cases).
--
-- A file belongs to one recorded result (ai_studio_test_runs) and is added by the person who recorded it, while the task is open. The files are
-- PRIVATE (bucket ai-studio-evidence, no public address): the browser uploads straight to storage with a signed, single-use link the API
-- issues AFTER the database allowed it; the API checks the stored object's size and real content type; a file opens through a link that works
-- for 2 minutes, issued only when the database says the caller may open the task. The same steps as the payment proofs (20270406000100).
-- A result stays as it was recorded (5b): a file is only ever added, never replaced or deleted. Nothing is checked against GitHub or CI.
-- Text files are not taken: the server's content check refuses text/plain for every upload today (a log goes in the result's pasted output).
-- Safe to run twice. Nothing is deleted.
-- =============================================================================

create table if not exists public.ai_studio_test_evidence_files (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  run_id uuid not null references public.ai_studio_test_runs (id) on delete cascade,
  uploader_id uuid not null references public.profiles (id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 5242880),
  status text not null default 'PENDING' check (status in ('PENDING', 'READY', 'FAILED')),
  storage_bucket text not null default 'ai-studio-evidence',
  storage_path text not null,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  created_at timestamptz not null default now()
);
create index if not exists ai_studio_test_evidence_task_idx on public.ai_studio_test_evidence_files (task_id, status);
create index if not exists ai_studio_test_evidence_run_idx on public.ai_studio_test_evidence_files (run_id);
create index if not exists ai_studio_test_evidence_pending_idx on public.ai_studio_test_evidence_files (uploader_id, created_at) where status = 'PENDING';
alter table public.ai_studio_test_evidence_files enable row level security;
revoke all on public.ai_studio_test_evidence_files from public, anon, authenticated;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('ai-studio-evidence', 'ai-studio-evidence', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Uploading: book the file (the database checks the person, the result, the type and the size), then the API hands out the signed upload
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_evidence_begin_upload(p_run uuid, p_file_name text, p_mime text, p_size bigint)
returns public.ai_studio_test_evidence_files language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_studio_test_runs;
  t public.ai_studio_tasks;
  v_me uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  f public.ai_studio_test_evidence_files;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into r from public.ai_studio_test_runs where id = p_run;
  if r.id is not null then select * into t from public.ai_studio_tasks where id = r.task_id; end if;
  if r.id is null or t.id is null or not private.ai_studio_on_task(t) then
    raise exception 'NOT_FOUND: Test result not found.' using errcode = 'P0001';
  end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  -- the evidence of a result is added by the person who recorded it: nobody adds files to someone else's result
  if r.tester_id is distinct from v_me then
    raise exception 'FORBIDDEN: Only the person who recorded this result adds its evidence.' using errcode = '42501';
  end if;
  if length(v_name) < 1 or length(v_name) > 200 then
    raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001';
  end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf') then
    raise exception 'VALIDATION_ERROR: Evidence is a screenshot (PNG, JPEG or WebP) or a PDF.' using errcode = 'P0001';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then
    raise exception 'VALIDATION_ERROR: Files can be at most 5 MB.' using errcode = 'P0001';
  end if;
  update public.ai_studio_test_evidence_files set status = 'FAILED'
   where uploader_id = v_me and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.ai_studio_test_evidence_files x where x.uploader_id = v_me and x.status = 'PENDING' and x.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'VALIDATION_ERROR: Too many uploads in progress. Wait a moment and try again.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.ai_studio_test_evidence_files x where x.run_id = r.id and x.status in ('READY', 'PENDING')) >= 10 then
    raise exception 'VALIDATION_ERROR: A result can have at most 10 evidence files.' using errcode = 'P0001';
  end if;
  insert into public.ai_studio_test_evidence_files (id, task_id, run_id, uploader_id, file_name, mime_type, size_bytes, storage_path)
  values (v_id, t.id, r.id, v_me, v_name, p_mime, p_size, format('%s/%s/%s', t.id, v_id, private.chat_clean_name(v_name)))
  returning * into f;
  return f;
end $$;

-- the caller's own upload that is still pending (and the task still one they may open)
create or replace function private.ai_studio_evidence_own_pending(p_file uuid)
returns public.ai_studio_test_evidence_files language plpgsql stable security definer set search_path = '' as $$
declare
  f public.ai_studio_test_evidence_files;
  t public.ai_studio_tasks;
begin
  select * into f from public.ai_studio_test_evidence_files x where x.id = p_file and x.status = 'PENDING' and x.uploader_id = auth.uid();
  if f.id is not null then select * into t from public.ai_studio_tasks where id = f.task_id; end if;
  if f.id is null or t.id is null or not private.ai_studio_on_task(t) then
    raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001';
  end if;
  return f;
end $$;
revoke all on function private.ai_studio_evidence_own_pending(uuid) from public, anon, authenticated;

create or replace function public.ai_studio_evidence_pending_upload(p_file uuid)
returns public.ai_studio_test_evidence_files language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  return private.ai_studio_evidence_own_pending(p_file);
end $$;

create or replace function public.ai_studio_evidence_complete_upload(p_file uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  f public.ai_studio_test_evidence_files;
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  f := private.ai_studio_evidence_own_pending(p_file);
  if p_size is null or p_size < 1 or p_size > 5242880 then
    raise exception 'VALIDATION_ERROR: Files can be at most 5 MB.' using errcode = 'P0001';
  end if;
  select * into t from public.ai_studio_tasks where id = f.task_id;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  update public.ai_studio_test_evidence_files set status = 'READY', size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag)
   where id = f.id returning * into f;
  perform private.write_audit('AI_STUDIO_TEST_EVIDENCE_ADDED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('fileId', f.id, 'runId', f.run_id, 'mime', f.mime_type, 'size', f.size_bytes));
  return jsonb_build_object('id', f.id, 'runId', f.run_id, 'name', f.file_name, 'mime', f.mime_type, 'size', f.size_bytes);
end $$;

create or replace function public.ai_studio_evidence_abort_upload(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_studio_test_evidence_files x set status = 'FAILED' where x.id = p_file and x.status = 'PENDING' and x.uploader_id = auth.uid();
end $$;

-- ---------------------------------------------------------------------------
-- Reading: the evidence of a task's results, for whoever may open the task (and which results the caller may add to); one file, through a
-- short-lived link
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_evidence(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'runId', f.run_id, 'name', f.file_name, 'mime', f.mime_type, 'size', f.size_bytes,
        'uploadedByName', p.full_name, 'uploadedAt', f.created_at) order by f.created_at, f.id)
        from public.ai_studio_test_evidence_files f
        left join public.profiles p on p.id = f.uploader_id
       where f.task_id = t.id and f.status = 'READY'), '[]'::jsonb),
    -- the results the caller may add files to: their own, while the task is open (the database checks again on every upload)
    'canAddTo', case when private.ai_studio_task_open(t) then coalesce((
      select jsonb_agg(r.id order by r.seq) from public.ai_studio_test_runs r where r.task_id = t.id and r.tester_id = auth.uid()), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;

create or replace function public.ai_studio_evidence_download(p_file uuid)
returns public.ai_studio_test_evidence_files language plpgsql stable security definer set search_path = '' as $$
declare
  f public.ai_studio_test_evidence_files;
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into f from public.ai_studio_test_evidence_files x where x.id = p_file and x.status = 'READY';
  if f.id is not null then select * into t from public.ai_studio_tasks where id = f.task_id; end if;
  if f.id is null or t.id is null or not private.ai_studio_on_task(t) then
    raise exception 'NOT_FOUND: File not found.' using errcode = 'P0001';
  end if;
  return f;
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.ai_studio_evidence_begin_upload(uuid, text, text, bigint)', 'public.ai_studio_evidence_pending_upload(uuid)',
    'public.ai_studio_evidence_complete_upload(uuid, bigint, text)', 'public.ai_studio_evidence_abort_upload(uuid)',
    'public.ai_studio_task_evidence(uuid)', 'public.ai_studio_evidence_download(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

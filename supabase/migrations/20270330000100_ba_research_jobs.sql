-- Business Associate research: jobs and reports. The Business Associate asks for research on one of their own clients; a separate worker (a local program that runs a
-- free browser, outside this database and outside the web app) claims the job, reports its real progress and stores the result. Nothing here calls a paid service.
-- The database decides who may start, cancel and read research (the Business Associate the client is assigned to starts and cancels it; the Business Associate, Team Lead,
-- Department Head and Super Admin read it), allows one active job per client, limits a person to 20 runs a day (India time), and keeps partial results.
-- The worker's three steps (claim, progress, finish) can only be called with the service key, never by a signed-in user.
-- Safe to run twice.

create table if not exists public.ba_research_jobs (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.ba_contacts(id) on delete cascade,
  requested_by uuid references public.profiles(id) on delete set null,
  status text not null default 'QUEUED' check (status in ('QUEUED', 'IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED')),
  stage text check (stage is null or length(stage) <= 80),                       -- the stage the worker is really in
  stages_done jsonb not null default '[]'::jsonb check (jsonb_typeof(stages_done) = 'array' and pg_column_size(stages_done) <= 4000),
  error text check (error is null or length(error) <= 500),                      -- what could not be done (kept with a partial result)
  worker text check (worker is null or length(worker) <= 80),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists ba_research_jobs_contact_idx on public.ba_research_jobs (contact_id, created_at desc);
create index if not exists ba_research_jobs_person_idx on public.ba_research_jobs (requested_by, created_at desc);
-- one active job per client: a double click or a second request cannot start a second browser session
create unique index if not exists ba_research_jobs_one_active on public.ba_research_jobs (contact_id) where status in ('QUEUED', 'IN_PROGRESS');
alter table public.ba_research_jobs enable row level security;
revoke all on table public.ba_research_jobs from public, anon, authenticated;

create table if not exists public.ba_research_reports (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.ba_contacts(id) on delete cascade,
  job_id uuid references public.ba_research_jobs(id) on delete set null,
  report jsonb not null check (jsonb_typeof(report) = 'object' and pg_column_size(report) <= 200000),
  created_at timestamptz not null default now()
);
create index if not exists ba_research_reports_contact_idx on public.ba_research_reports (contact_id, created_at desc);
alter table public.ba_research_reports enable row level security;
revoke all on table public.ba_research_reports from public, anon, authenticated;

create or replace function private.ba_research_job_json(j public.ba_research_jobs)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', j.id, 'contactId', j.contact_id, 'status', j.status, 'stage', j.stage, 'stagesDone', j.stages_done, 'error', j.error,
                            'createdAt', j.created_at, 'startedAt', j.started_at, 'finishedAt', j.finished_at);
$$;
revoke all on function private.ba_research_job_json(public.ba_research_jobs) from public, anon, authenticated;

create or replace function private.ba_research_report_json(r public.ba_research_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'contactId', r.contact_id, 'jobId', r.job_id, 'report', r.report, 'createdAt', r.created_at);
$$;
revoke all on function private.ba_research_report_json(public.ba_research_reports) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The Business Associate's side
-- ---------------------------------------------------------------------------
-- Queue research for one of the signed-in Business Associate's own clients. Starting it never contacts the client.
create or replace function public.ba_research_request(p_contact uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
  v_today int;
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs)
  select count(*) into v_today from public.ba_research_jobs
   where requested_by = private.my_id() and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date;
  if v_today >= 20 then
    raise exception 'CONFLICT: You have used today''s 20 research runs. Saved reports still open; new research is possible again tomorrow.' using errcode = 'P0001';
  end if;
  begin
    insert into public.ba_research_jobs (contact_id, requested_by) values (c.id, private.my_id()) returning * into j;
  exception when unique_violation then
    raise exception 'CONFLICT: Research is already waiting or running for this client.' using errcode = 'P0001';
  end;
  return private.ba_research_job_json(j);
end $$;

-- Stop the waiting or running job of one of the signed-in Business Associate's own clients (the worker is told on its next progress step).
create or replace function public.ba_research_cancel(p_contact uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
begin
  c := private.ba_my_contact(p_contact);
  update public.ba_research_jobs set status = 'CANCELLED', finished_at = now()
   where contact_id = c.id and status in ('QUEUED', 'IN_PROGRESS') returning * into j;
  if j.id is null then
    raise exception 'NOT_FOUND: No research is waiting or running for this client.' using errcode = 'P0001';
  end if;
  return private.ba_research_job_json(j);
end $$;

-- The newest job and the newest report of a client (no work is started), for whoever may read the client.
create or replace function public.ba_research_status(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
  r public.ba_research_reports;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not private.ba_can_read(c.assigned_to, c.department_id, c.team_id) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into j from public.ba_research_jobs where contact_id = c.id order by created_at desc, id limit 1;
  select * into r from public.ba_research_reports where contact_id = c.id order by created_at desc, id limit 1;
  return jsonb_build_object('job', case when j.id is null then null else private.ba_research_job_json(j) end,
                            'report', case when r.id is null then null else private.ba_research_report_json(r) end);
end $$;

-- ---------------------------------------------------------------------------
-- The worker's side (service key only)
-- ---------------------------------------------------------------------------
-- Takes the oldest waiting job (or one whose worker has been silent for 20 minutes) and returns what the research is told about the client. Null when nothing waits.
create or replace function public.ba_research_claim(p_worker text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
begin
  select * into j from public.ba_research_jobs
   where status = 'QUEUED' or (status = 'IN_PROGRESS' and started_at < now() - interval '20 minutes')
   order by created_at, id limit 1 for update skip locked;
  if j.id is null then return null; end if;
  update public.ba_research_jobs set status = 'IN_PROGRESS', started_at = now(), worker = left(p_worker, 80), stage = null, stages_done = '[]'::jsonb
   where id = j.id returning * into j;
  select * into c from public.ba_contacts where id = j.contact_id;
  select * into l from public.customers where id = c.lead_id;
  return jsonb_build_object('jobId', j.id, 'contactId', c.id,
    'business', coalesce(nullif(trim(l.company), ''), l.name), 'category', nullif(trim(l.business_category), ''), 'city', nullif(trim(l.city), ''),
    'address', nullif(trim(l.address), ''), 'phone', nullif(trim(l.phone), ''), 'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''));
end $$;

-- Records the stage the worker is in. True while the job is still in progress; false once it was cancelled (the worker must stop).
create or replace function public.ba_research_progress(p_job uuid, p_stage text, p_done jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(coalesce(p_done, '[]'::jsonb)) <> 'array' then
    raise exception 'VALIDATION_ERROR: The completed stages must be a list.' using errcode = 'P0001';
  end if;
  update public.ba_research_jobs set stage = left(p_stage, 80), stages_done = coalesce(p_done, '[]'::jsonb) where id = p_job and status = 'IN_PROGRESS';
  return found;
end $$;

-- Ends the job and stores its report (kept for a partial result too). False when the job is no longer in progress (cancelled or already finished).
create or replace function public.ba_research_finish(p_job uuid, p_status text, p_report jsonb, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
begin
  if p_status is null or p_status not in ('COMPLETED', 'PARTIAL', 'FAILED') then
    raise exception 'VALIDATION_ERROR: Unknown research status.' using errcode = 'P0001';
  end if;
  if p_report is not null and (jsonb_typeof(p_report) <> 'object' or pg_column_size(p_report) > 200000) then
    raise exception 'VALIDATION_ERROR: The research report is not valid.' using errcode = 'P0001';
  end if;
  if p_report is null and p_status <> 'FAILED' then
    raise exception 'VALIDATION_ERROR: The research report is not valid.' using errcode = 'P0001';
  end if;
  update public.ba_research_jobs set status = p_status, finished_at = now(), error = nullif(left(p_error, 500), '')
   where id = p_job and status = 'IN_PROGRESS' returning * into j;
  if j.id is null then return false; end if;
  if p_report is not null then
    insert into public.ba_research_reports (contact_id, job_id, report) values (j.contact_id, j.id, p_report);
  end if;
  return true;
end $$;

revoke all on function public.ba_research_request(uuid) from public, anon;
revoke all on function public.ba_research_cancel(uuid) from public, anon;
revoke all on function public.ba_research_status(uuid) from public, anon;
grant execute on function public.ba_research_request(uuid) to authenticated;
grant execute on function public.ba_research_cancel(uuid) to authenticated;
grant execute on function public.ba_research_status(uuid) to authenticated;
revoke all on function public.ba_research_claim(text) from public, anon, authenticated;
revoke all on function public.ba_research_progress(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.ba_research_finish(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.ba_research_claim(text) to service_role;
grant execute on function public.ba_research_progress(uuid, text, jsonb) to service_role;
grant execute on function public.ba_research_finish(uuid, text, jsonb, text) to service_role;

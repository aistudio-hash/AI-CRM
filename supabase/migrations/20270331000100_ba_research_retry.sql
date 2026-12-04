-- Business Associate research: retry of failed checks. Builds on 20270330000100_ba_research_jobs.sql (run that first).
-- A retry is a research job marked `retry`. The worker is handed the client's latest saved report, redoes only the checks that could not be verified
-- (a website that did not load, a map lookup that was busy, a competitor site that did not answer), keeps everything that was verified, and stores the merged
-- result as a new report; the earlier report stays. A retry follows the same rules as a normal run: the client must be the signed-in Business Associate's own,
-- one active job per client, and it counts towards the day's 20 runs. A retry needs a saved report to build on.
-- Safe to run twice.

alter table public.ba_research_jobs add column if not exists retry boolean not null default false;

create or replace function private.ba_research_job_json(j public.ba_research_jobs)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', j.id, 'contactId', j.contact_id, 'status', j.status, 'stage', j.stage, 'stagesDone', j.stages_done, 'error', j.error,
                            'retry', j.retry, 'createdAt', j.created_at, 'startedAt', j.started_at, 'finishedAt', j.finished_at);
$$;
revoke all on function private.ba_research_job_json(public.ba_research_jobs) from public, anon, authenticated;

-- Queue a retry of the failed checks for one of the signed-in Business Associate's own clients. Starting it never contacts the client.
create or replace function public.ba_research_retry(p_contact uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
  v_today int;
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs)
  if not exists (select 1 from public.ba_research_reports where contact_id = c.id) then
    raise exception 'VALIDATION_ERROR: There is no saved research to retry. Generate the research first.' using errcode = 'P0001';
  end if;
  select count(*) into v_today from public.ba_research_jobs
   where requested_by = private.my_id() and (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date;
  if v_today >= 20 then
    raise exception 'CONFLICT: You have used today''s 20 research runs. Saved reports still open; new research is possible again tomorrow.' using errcode = 'P0001';
  end if;
  begin
    insert into public.ba_research_jobs (contact_id, requested_by, retry) values (c.id, private.my_id(), true) returning * into j;
  exception when unique_violation then
    raise exception 'CONFLICT: Research is already waiting or running for this client.' using errcode = 'P0001';
  end;
  return private.ba_research_job_json(j);
end $$;

-- The worker's claim, now also saying whether this is a retry and handing over the latest saved report (null for a normal run).
create or replace function public.ba_research_claim(p_worker text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
  prev jsonb;
begin
  select * into j from public.ba_research_jobs
   where status = 'QUEUED' or (status = 'IN_PROGRESS' and started_at < now() - interval '20 minutes')
   order by created_at, id limit 1 for update skip locked;
  if j.id is null then return null; end if;
  update public.ba_research_jobs set status = 'IN_PROGRESS', started_at = now(), worker = left(p_worker, 80), stage = null, stages_done = '[]'::jsonb
   where id = j.id returning * into j;
  select * into c from public.ba_contacts where id = j.contact_id;
  select * into l from public.customers where id = c.lead_id;
  if j.retry then
    select report into prev from public.ba_research_reports where contact_id = c.id order by created_at desc, id limit 1;
  end if;
  return jsonb_build_object('jobId', j.id, 'contactId', c.id,
    'business', coalesce(nullif(trim(l.company), ''), l.name), 'category', nullif(trim(l.business_category), ''), 'city', nullif(trim(l.city), ''),
    'address', nullif(trim(l.address), ''), 'phone', nullif(trim(l.phone), ''), 'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''),
    'retry', j.retry, 'previous', prev);
end $$;

revoke all on function public.ba_research_retry(uuid) from public, anon;
grant execute on function public.ba_research_retry(uuid) to authenticated;
revoke all on function public.ba_research_claim(text) from public, anon, authenticated;
grant execute on function public.ba_research_claim(text) to service_role;

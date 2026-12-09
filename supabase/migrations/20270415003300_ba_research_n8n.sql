-- Business Associate research runs in n8n (the "Amuwa CRM — BA Business Research" workflow) instead of the PC research worker.
-- Builds on 20270403000300_ba_research_jobs.sql and 20270403000400_ba_research_retry.sql (run those first).
-- The web app's server starts exactly the job the Business Associate asked for (ba_research_start), sends it to n8n, and n8n's report comes back
-- through the server's authenticated callback into the existing ba_research_finish. The research worker (research-worker/) is kept, but it can no
-- longer take a job that n8n is running, so one request is never researched (and paid for) twice.
-- Service key only, like the worker's own functions. Safe to run twice.

-- Moves one waiting job to "in progress" for the named runner and returns what the research is told about the client (the same fields as ba_research_claim).
-- Null when the job is not waiting any more (cancelled, already started or finished): the caller must then not start any research.
create or replace function public.ba_research_start(p_job uuid, p_worker text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
begin
  update public.ba_research_jobs set status = 'IN_PROGRESS', started_at = now(), worker = left(p_worker, 80), stage = null, stages_done = '[]'::jsonb
   where id = p_job and status = 'QUEUED' returning * into j;
  if j.id is null then return null; end if;
  select * into c from public.ba_contacts where id = j.contact_id;
  select * into l from public.customers where id = c.lead_id;
  return jsonb_build_object('jobId', j.id, 'contactId', c.id,
    'business', coalesce(nullif(trim(l.company), ''), l.name), 'category', nullif(trim(l.business_category), ''), 'city', nullif(trim(l.city), ''),
    'address', nullif(trim(l.address), ''), 'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''), 'retry', j.retry);
end $$;

-- The worker's claim (latest body: 20270403000400), unchanged except that it never re-claims a job n8n is running.
create or replace function public.ba_research_claim(p_worker text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
  prev jsonb;
begin
  select * into j from public.ba_research_jobs
   where status = 'QUEUED' or (status = 'IN_PROGRESS' and started_at < now() - interval '20 minutes' and worker is distinct from 'n8n')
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

revoke all on function public.ba_research_start(uuid, text) from public, anon, authenticated;
grant execute on function public.ba_research_start(uuid, text) to service_role;
revoke all on function public.ba_research_claim(text) from public, anon, authenticated;
grant execute on function public.ba_research_claim(text) to service_role;

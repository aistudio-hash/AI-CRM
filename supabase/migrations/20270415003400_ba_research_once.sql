-- Business Associate research in n8n is paid: it runs once per client (owner's decision, 7 Dec 2026). Run after 20270415003300_ba_research_n8n.sql.
-- ba_research_start (the server calls it before every n8n request) now refuses a client that already has a finished n8n research, so a refresh,
-- a retry or a direct API call never pays for the same client twice. Reports made by the free PC worker do not count. Service key only. Safe to run twice.
create or replace function public.ba_research_start(p_job uuid, p_worker text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
begin
  if p_worker = 'n8n' and exists (
    select 1 from public.ba_research_jobs q join public.ba_research_jobs d on d.contact_id = q.contact_id
     where q.id = p_job and d.id <> p_job and d.worker = 'n8n' and d.status in ('COMPLETED', 'PARTIAL')) then
    raise exception 'CONFLICT: This client already has its business research. It is done once per client to save research credit.';
  end if;
  update public.ba_research_jobs set status = 'IN_PROGRESS', started_at = now(), worker = left(p_worker, 80), stage = null, stages_done = '[]'::jsonb
   where id = p_job and status = 'QUEUED' returning * into j;
  if j.id is null then return null; end if;
  select * into c from public.ba_contacts where id = j.contact_id;
  select * into l from public.customers where id = c.lead_id;
  return jsonb_build_object('jobId', j.id, 'contactId', c.id,
    'business', coalesce(nullif(trim(l.company), ''), l.name), 'category', nullif(trim(l.business_category), ''), 'city', nullif(trim(l.city), ''),
    'address', nullif(trim(l.address), ''), 'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''), 'retry', j.retry);
end $$;

revoke all on function public.ba_research_start(uuid, text) from public, anon, authenticated;
grant execute on function public.ba_research_start(uuid, text) to service_role;

-- Business Associate research: no CRM daily limit (owner's decision, 4 Dec 2026). Before this, a Business Associate could request at most
-- 20 research runs (including retries) a day. The two request functions are copied from 20270403000300_ba_research_jobs.sql and
-- 20270403000400_ba_research_retry.sql with only that count removed. Unchanged: own client only, one waiting or running job per client,
-- a retry needs a saved report. The research worker keeps its own limits on the free map and web services. Safe to run twice.

create or replace function public.ba_research_request(p_contact uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs)
  begin
    insert into public.ba_research_jobs (contact_id, requested_by) values (c.id, private.my_id()) returning * into j;
  exception when unique_violation then
    raise exception 'CONFLICT: Research is already waiting or running for this client.' using errcode = 'P0001';
  end;
  return private.ba_research_job_json(j);
end $$;
revoke all on function public.ba_research_request(uuid) from public, anon;
grant execute on function public.ba_research_request(uuid) to authenticated;

create or replace function public.ba_research_retry(p_contact uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs)
  if not exists (select 1 from public.ba_research_reports where contact_id = c.id) then
    raise exception 'VALIDATION_ERROR: There is no saved research to retry. Generate the research first.' using errcode = 'P0001';
  end if;
  begin
    insert into public.ba_research_jobs (contact_id, requested_by, retry) values (c.id, private.my_id(), true) returning * into j;
  exception when unique_violation then
    raise exception 'CONFLICT: Research is already waiting or running for this client.' using errcode = 'P0001';
  end;
  return private.ba_research_job_json(j);
end $$;
revoke all on function public.ba_research_retry(uuid) from public, anon;
grant execute on function public.ba_research_retry(uuid) to authenticated;

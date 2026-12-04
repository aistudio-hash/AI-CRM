-- Business Associate research: the sales pitch the Business Associate edited, saved in the CRM. Builds on 20270402000300_ba_research_jobs.sql (run that first).
-- One saved pitch per client. It remembers which research report it was written from, so a newer research run never replaces it: the screen offers
-- the new research's pitch and the Business Associate decides. Only the Business Associate the client is assigned to saves it; the Business Associate,
-- Team Lead, Department Head and Super Admin read it (the same rule as the research report). Safe to run twice.

create table if not exists public.ba_research_pitch (
  contact_id uuid primary key references public.ba_contacts(id) on delete cascade,
  report_id uuid references public.ba_research_reports(id) on delete set null,   -- the report the pitch was written from (null: that report is gone)
  body text not null check (length(body) between 1 and 20000),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.ba_research_pitch enable row level security;
revoke all on table public.ba_research_pitch from public, anon, authenticated;

create or replace function private.ba_research_pitch_json(p public.ba_research_pitch)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('contactId', p.contact_id, 'reportId', p.report_id, 'body', p.body, 'updatedAt', p.updated_at,
                            'updatedBy', (select full_name from public.profiles where id = p.updated_by));
$$;
revoke all on function private.ba_research_pitch_json(public.ba_research_pitch) from public, anon, authenticated;

-- The saved pitch of a client (null when none was saved).
create or replace function public.ba_research_pitch_get(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  p public.ba_research_pitch;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not private.ba_can_read(c.assigned_to, c.department_id, c.team_id) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into p from public.ba_research_pitch where contact_id = c.id;
  return case when p.contact_id is null then null else private.ba_research_pitch_json(p) end;
end $$;

-- Save the pitch of one of the signed-in Business Associate's own clients. p_report: the report it was written from (must be this client's).
create or replace function public.ba_research_pitch_save(p_contact uuid, p_report uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  p public.ba_research_pitch;
  b text := btrim(coalesce(p_body, ''));
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs)
  if b = '' then raise exception 'VALIDATION_ERROR: The pitch is empty. Write it or rebuild it from the research.' using errcode = 'P0001'; end if;
  if length(b) > 20000 then raise exception 'VALIDATION_ERROR: The pitch is too long (at most 20,000 characters).' using errcode = 'P0001'; end if;
  if p_report is not null and not exists (select 1 from public.ba_research_reports where id = p_report and contact_id = c.id) then
    raise exception 'NOT_FOUND: That research report is not this client''s.' using errcode = 'P0001';
  end if;
  insert into public.ba_research_pitch as t (contact_id, report_id, body, updated_by, updated_at)
  values (c.id, p_report, b, private.my_id(), now())
  on conflict (contact_id) do update set report_id = excluded.report_id, body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into p;
  return private.ba_research_pitch_json(p);
end $$;

revoke all on function public.ba_research_pitch_get(uuid) from public, anon;
revoke all on function public.ba_research_pitch_save(uuid, uuid, text) from public, anon;
grant execute on function public.ba_research_pitch_get(uuid) to authenticated;
grant execute on function public.ba_research_pitch_save(uuid, uuid, text) to authenticated;

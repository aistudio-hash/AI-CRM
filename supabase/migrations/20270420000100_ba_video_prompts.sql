-- Business Associate research: the "Personalized Business Journey Video" prompts the Business Associate saved (8 Dec 2026). Builds on
-- 20270403000300_ba_research_jobs.sql and 20270403000500_ba_research_pitch.sql (run those first).
-- Every save is kept as a new version, so the Business Associate can open earlier prompts. The prompt is written in the browser from the stored
-- research report by a fixed template: no paid call, no video service, nothing sent to the customer. Only the Business Associate the client is
-- assigned to saves; the Business Associate, Team Lead, Department Head and Super Admin read (the same rule as the research report). Safe to run twice.

create table if not exists public.ba_video_prompts (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.ba_contacts(id) on delete cascade,
  report_id uuid references public.ba_research_reports(id) on delete set null,   -- the report it was written from (null: that report is gone)
  language text not null check (length(language) between 1 and 40),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and length(settings::text) <= 20000),
  body text not null check (length(body) between 1 and 40000),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ba_video_prompts_contact_idx on public.ba_video_prompts (contact_id, created_at desc);
alter table public.ba_video_prompts enable row level security;
revoke all on table public.ba_video_prompts from public, anon, authenticated;

create or replace function private.ba_video_prompt_json(p public.ba_video_prompts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'contactId', p.contact_id, 'reportId', p.report_id, 'language', p.language, 'settings', p.settings,
                            'body', p.body, 'createdAt', p.created_at, 'createdBy', (select full_name from public.profiles where id = p.created_by));
$$;
revoke all on function private.ba_video_prompt_json(public.ba_video_prompts) from public, anon, authenticated;

-- The saved video prompts of a client, newest first (at most 20).
create or replace function public.ba_video_prompt_list(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not private.ba_can_read(c.assigned_to, c.department_id, c.team_id) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(private.ba_video_prompt_json(v) order by v.created_at desc)
                   from (select * from public.ba_video_prompts where contact_id = c.id order by created_at desc limit 20) v), '[]'::jsonb);
end $$;

-- Save a new version for one of the signed-in Business Associate's own clients. p_report: the report it was written from (must be this client's).
create or replace function public.ba_video_prompt_save(p_contact uuid, p_report uuid, p_language text, p_settings jsonb, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  p public.ba_video_prompts;
  b text := btrim(coalesce(p_body, ''));
  l text := btrim(coalesce(p_language, ''));
  s jsonb := coalesce(p_settings, '{}'::jsonb);
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs)
  if b = '' then raise exception 'VALIDATION_ERROR: The video prompt is empty. Generate it from the research first.' using errcode = 'P0001'; end if;
  if length(b) > 40000 then raise exception 'VALIDATION_ERROR: The video prompt is too long (at most 40,000 characters).' using errcode = 'P0001'; end if;
  if l = '' or length(l) > 40 then raise exception 'VALIDATION_ERROR: Choose the language of the video.' using errcode = 'P0001'; end if;
  if jsonb_typeof(s) <> 'object' or length(s::text) > 20000 then raise exception 'VALIDATION_ERROR: The video settings are not valid.' using errcode = 'P0001'; end if;
  if p_report is not null and not exists (select 1 from public.ba_research_reports where id = p_report and contact_id = c.id) then
    raise exception 'NOT_FOUND: That research report is not this client''s.' using errcode = 'P0001';
  end if;
  insert into public.ba_video_prompts (contact_id, report_id, language, settings, body, created_by)
  values (c.id, p_report, l, s, b, private.my_id())
  returning * into p;
  return private.ba_video_prompt_json(p);
end $$;

revoke all on function public.ba_video_prompt_list(uuid) from public, anon;
revoke all on function public.ba_video_prompt_save(uuid, uuid, text, jsonb, text) from public, anon;
grant execute on function public.ba_video_prompt_list(uuid) to authenticated;
grant execute on function public.ba_video_prompt_save(uuid, uuid, text, jsonb, text) to authenticated;

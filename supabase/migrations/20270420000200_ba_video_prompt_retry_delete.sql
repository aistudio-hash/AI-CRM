-- Business Associate research: saved "Business Journey Video" prompts, part 2 (8 Dec 2026). Builds on 20270420000100_ba_video_prompts.sql (run it first).
-- 1. A retried save no longer makes a second version: the browser sends one request key per prompt text, and a save that repeats a key the client
--    already has returns that saved version instead of inserting (a slow connection, a double click, or a reply lost after the row was written).
-- 2. The Business Associate the client is assigned to may delete a saved version (the same rule as saving). Safe to run twice.

alter table public.ba_video_prompts add column if not exists request_key uuid;
-- null keys never clash (versions saved before this migration, or by older code)
create unique index if not exists ba_video_prompts_request_key_idx on public.ba_video_prompts (contact_id, request_key);

-- Save a new version; p_request_key: the same key again returns the version already saved with it (no second row).
create or replace function public.ba_video_prompt_save(p_contact uuid, p_report uuid, p_language text, p_settings jsonb, p_body text, p_request_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  p public.ba_video_prompts;
  b text := btrim(coalesce(p_body, ''));
  l text := btrim(coalesce(p_language, ''));
  s jsonb := coalesce(p_settings, '{}'::jsonb);
begin
  c := private.ba_my_contact(p_contact);   -- own contact only (locked while this call runs, so two retries cannot both insert)
  if p_request_key is not null then
    select * into p from public.ba_video_prompts where contact_id = c.id and request_key = p_request_key;
    if p.id is not null then return private.ba_video_prompt_json(p); end if;
  end if;
  if b = '' then raise exception 'VALIDATION_ERROR: The video prompt is empty. Generate it from the research first.' using errcode = 'P0001'; end if;
  if length(b) > 40000 then raise exception 'VALIDATION_ERROR: The video prompt is too long (at most 40,000 characters).' using errcode = 'P0001'; end if;
  if l = '' or length(l) > 40 then raise exception 'VALIDATION_ERROR: Choose the language of the video.' using errcode = 'P0001'; end if;
  if jsonb_typeof(s) <> 'object' or length(s::text) > 20000 then raise exception 'VALIDATION_ERROR: The video settings are not valid.' using errcode = 'P0001'; end if;
  if p_report is not null and not exists (select 1 from public.ba_research_reports where id = p_report and contact_id = c.id) then
    raise exception 'NOT_FOUND: That research report is not this client''s.' using errcode = 'P0001';
  end if;
  insert into public.ba_video_prompts (contact_id, report_id, language, settings, body, created_by, request_key)
  values (c.id, p_report, l, s, b, private.my_id(), p_request_key)
  returning * into p;
  return private.ba_video_prompt_json(p);
end $$;

-- Delete one saved version of one of the signed-in Business Associate's own clients.
create or replace function public.ba_video_prompt_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_contact uuid;
begin
  select contact_id into v_contact from public.ba_video_prompts where id = p_id;
  if v_contact is null then raise exception 'NOT_FOUND: That video prompt was not found.' using errcode = 'P0001'; end if;
  perform private.ba_my_contact(v_contact);   -- the assigned Business Associate only; anyone else gets NOT_FOUND
  delete from public.ba_video_prompts where id = p_id;
end $$;

revoke all on function public.ba_video_prompt_save(uuid, uuid, text, jsonb, text, uuid) from public, anon;
revoke all on function public.ba_video_prompt_delete(uuid) from public, anon;
grant execute on function public.ba_video_prompt_save(uuid, uuid, text, jsonb, text, uuid) to authenticated;
grant execute on function public.ba_video_prompt_delete(uuid) to authenticated;

-- =============================================================================
-- AI Meeting Summary, phase 1 (docs/MEETING_SUMMARY_ENGINE.md): the transcripts a Business Associate gives the CRM's own summary engine, the summary the
-- engine wrote and the Business Associate's edited version. Run it after 20270622000100.
--
-- Why a new table: demo_meeting_notes holds ONE row per demo, written by Google's Gemini sync. These records may have no demo at all (typed in while
-- testing), and must keep the transcript, the generated text and the edited text apart.
--
-- public.meeting_summaries is something else (the written minutes of internal team meetings, 20270124000200) and is not touched.
--
-- What:
--  * public.transcript_summaries. The transcript never changes after it is saved. generated_* is written with the transcript and by "Regenerate";
--    edited_summary is the person's own text and is never overwritten by the engine;
--  * the ids of the demo, its meeting, its lead and its Business Associate are read from the demo here, never taken from the browser;
--  * source: MANUAL now; EXTENSION is for a later caption capture, which will use the same table;
--  * review_status: a summary is a DRAFT until its Business Associate marks it REVIEWED; any later change of the text makes it a DRAFT again.
--    Nothing here feeds a performance figure.
--
-- Who: a Business Associate sees and changes only their own records. Nobody else yet, HR included: that is a later phase with its own rules.
-- Before it is run the page still generates summaries, but cannot save them. Safe to run twice. Deletes nothing.
-- Way back: `drop table public.transcript_summaries` and the functions public.transcript_summary_* (loses the saved records).
-- =============================================================================

create table if not exists public.transcript_summaries (
  id uuid primary key default gen_random_uuid(),
  ba_id uuid not null references public.profiles (id) on delete restrict,
  demo_id uuid references public.ba_demos (id) on delete set null,
  meeting_id uuid references public.meetings (id) on delete set null,
  lead_id uuid references public.customers (id) on delete set null,
  source text not null default 'MANUAL' check (source in ('MANUAL', 'EXTENSION')),
  client_name text check (length(client_name) <= 160),
  business_name text check (length(business_name) <= 200),
  meeting_at timestamptz not null,
  actual_start timestamptz,
  actual_end timestamptz check (actual_end is null or actual_start is null or actual_end >= actual_start),
  duration_minutes integer check (duration_minutes between 1 and 1440),
  language text not null default 'AUTO' check (language in ('AUTO', 'ENGLISH', 'HINDI', 'HINGLISH', 'MARATHI', 'GUJARATI')),
  transcript text not null check (length(transcript) between 1 and 200000),
  generated_summary text check (length(generated_summary) <= 20000),
  -- what the reader should check, the quotes behind each sentence, the corrected names
  generated_details jsonb not null default '{}'::jsonb check (jsonb_typeof(generated_details) = 'object'),
  engine_version text not null check (length(engine_version) <= 20),
  generated_at timestamptz not null default now(),
  edited_summary text check (length(edited_summary) <= 20000),
  edited_at timestamptz,
  processing_status text not null default 'COMPLETED' check (processing_status in ('PENDING', 'COMPLETED', 'INSUFFICIENT', 'FAILED')),
  review_status text not null default 'DRAFT' check (review_status in ('DRAFT', 'REVIEWED')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  -- the same "Save" sent twice is one record
  request_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ba_id, request_id)
);
create index if not exists transcript_summaries_ba_idx on public.transcript_summaries (ba_id, meeting_at desc, id);
create index if not exists transcript_summaries_demo_idx on public.transcript_summaries (demo_id) where demo_id is not null;
create index if not exists transcript_summaries_meeting_idx on public.transcript_summaries (meeting_id) where meeting_id is not null;
create index if not exists transcript_summaries_lead_idx on public.transcript_summaries (lead_id) where lead_id is not null;
alter table public.transcript_summaries enable row level security;
revoke all on public.transcript_summaries from public, anon, authenticated;

create or replace function private.tg_transcript_summaries_keep()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.transcript is distinct from old.transcript or new.ba_id is distinct from old.ba_id then
    raise exception 'CONFLICT: The original transcript cannot be changed.' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists transcript_summaries_keep on public.transcript_summaries;
create trigger transcript_summaries_keep before update on public.transcript_summaries for each row execute function private.tg_transcript_summaries_keep();

create or replace function private.transcript_summary_row(s public.transcript_summaries, p_full boolean)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'demoId', s.demo_id, 'meetingId', s.meeting_id, 'leadId', s.lead_id, 'businessAssociateId', s.ba_id, 'source', s.source,
      'clientName', s.client_name, 'businessName', s.business_name, 'meetingAt', s.meeting_at, 'actualStart', s.actual_start, 'actualEnd', s.actual_end,
      'durationMinutes', s.duration_minutes, 'language', s.language, 'engineVersion', s.engine_version, 'generatedAt', s.generated_at, 'editedAt', s.edited_at,
      'processingStatus', s.processing_status, 'reviewStatus', s.review_status, 'reviewedAt', s.reviewed_at, 'createdAt', s.created_at, 'updatedAt', s.updated_at,
      'preview', left(coalesce(s.edited_summary, s.generated_summary), 240))
    || case when p_full then jsonb_build_object('transcript', s.transcript, 'generatedSummary', s.generated_summary, 'editedSummary', s.edited_summary, 'details', s.generated_details,
            'associateName', (select x.full_name from public.profiles x where x.id = s.ba_id))
       else '{}'::jsonb end
$$;
revoke all on function private.transcript_summary_row(public.transcript_summaries, boolean) from public, anon, authenticated;

/* The caller's own record, or "not found". */
create or replace function private.transcript_summary_own(p_id uuid, p_lock boolean)
returns public.transcript_summaries language plpgsql security definer set search_path = '' as $$
declare
  s public.transcript_summaries;
begin
  perform private.require_business_associate();
  if p_lock then select * into s from public.transcript_summaries where id = p_id and ba_id = private.my_id() for update;
  else select * into s from public.transcript_summaries where id = p_id and ba_id = private.my_id(); end if;
  if s.id is null then raise exception 'NOT_FOUND: Meeting summary not found.' using errcode = 'P0002'; end if;
  return s;
end $$;
revoke all on function private.transcript_summary_own(uuid, boolean) from public, anon, authenticated;

create or replace function public.transcript_summary_list(p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 50));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform private.require_business_associate();
  if v_q is not null then v_q := '%' || replace(replace(replace(left(v_q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  return (
    with mine as (select s.id, s.meeting_at from public.transcript_summaries s where s.ba_id = me and (v_q is null or s.client_name ilike v_q or s.business_name ilike v_q)),
    page as (select m.id from mine m order by m.meeting_at desc, m.id offset (v_page - 1) * v_size limit v_size)
    select jsonb_build_object('total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(private.transcript_summary_row(s, false) order by s.meeting_at desc, s.id) from page p join public.transcript_summaries s on s.id = p.id), '[]'::jsonb)));
end $$;
revoke all on function public.transcript_summary_list(text, integer, integer) from public, anon;
grant execute on function public.transcript_summary_list(text, integer, integer) to authenticated;

create or replace function public.transcript_summary_get(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return private.transcript_summary_row(private.transcript_summary_own(p_id, false), true);
end $$;
revoke all on function public.transcript_summary_get(uuid) from public, anon;
grant execute on function public.transcript_summary_get(uuid) to authenticated;

-- p: requestId, demoId, clientName, businessName, meetingAt, durationMinutes, language, transcript, editedSummary (or null)
-- p_generated: summary, details, engineVersion (what the engine answered for exactly this transcript)
create or replace function public.transcript_summary_create(p jsonb, p_generated jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  d public.ba_demos;
  s public.transcript_summaries;
  v_text text := nullif(btrim(coalesce(p_generated ->> 'summary', '')), '');
  v_edit text := nullif(btrim(coalesce(p ->> 'editedSummary', '')), '');
begin
  perform private.require_business_associate();
  select * into s from public.transcript_summaries where ba_id = me and request_id = (p ->> 'requestId')::uuid;
  if s.id is not null then return private.transcript_summary_row(s, true); end if;
  if nullif(btrim(coalesce(p ->> 'transcript', '')), '') is null then raise exception 'VALIDATION_ERROR: Paste the meeting transcript.' using errcode = 'P0001'; end if;
  if length(p ->> 'transcript') > 200000 then raise exception 'VALIDATION_ERROR: The transcript can have at most 2,00,000 characters.' using errcode = 'P0001'; end if;
  if p ->> 'meetingAt' is null then raise exception 'VALIDATION_ERROR: Enter the date and time of the meeting.' using errcode = 'P0001'; end if;
  if nullif(p ->> 'demoId', '') is not null then
    select * into d from public.ba_demos where id = (p ->> 'demoId')::uuid and assigned_to = me;
    if d.id is null then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002'; end if;
  end if;
  insert into public.transcript_summaries (ba_id, demo_id, meeting_id, lead_id, client_name, business_name, meeting_at, actual_start, actual_end, duration_minutes, language, transcript,
    generated_summary, generated_details, engine_version, processing_status, edited_summary, edited_at, request_id)
  values (me, d.id, (select m.id from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id order by m.created_at desc limit 1),
    (select c.lead_id from public.ba_contacts c where c.id = d.contact_id),
    nullif(btrim(coalesce(p ->> 'clientName', '')), ''), nullif(btrim(coalesce(p ->> 'businessName', '')), ''), (p ->> 'meetingAt')::timestamptz, d.started_at, d.ended_at,
    nullif(p ->> 'durationMinutes', '')::integer, coalesce(nullif(p ->> 'language', ''), 'AUTO'), p ->> 'transcript',
    v_text, coalesce(p_generated -> 'details', '{}'::jsonb), p_generated ->> 'engineVersion', case when v_text is null then 'INSUFFICIENT' else 'COMPLETED' end,
    case when v_edit is distinct from v_text then v_edit end, case when v_edit is distinct from v_text and v_edit is not null then now() end, (p ->> 'requestId')::uuid)
  on conflict (ba_id, request_id) do nothing returning * into s;
  if s.id is null then select * into s from public.transcript_summaries where ba_id = me and request_id = (p ->> 'requestId')::uuid;
  else insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (me, 'TRANSCRIPT_SUMMARY_SAVED', 'transcript_summary', s.id, jsonb_build_object('engine', s.engine_version, 'edited', s.edited_summary is not null)); end if;
  return private.transcript_summary_row(s, true);
end $$;
revoke all on function public.transcript_summary_create(jsonb, jsonb) from public, anon;
grant execute on function public.transcript_summary_create(jsonb, jsonb) to authenticated;

-- "Regenerate" for a saved record: the generated text is replaced, the person's own version is kept
create or replace function public.transcript_summary_regenerate(p_id uuid, p_language text, p_generated jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.transcript_summaries := private.transcript_summary_own(p_id, true);
  v_text text := nullif(btrim(coalesce(p_generated ->> 'summary', '')), '');
begin
  update public.transcript_summaries set language = coalesce(p_language, language), generated_summary = v_text, generated_details = coalesce(p_generated -> 'details', '{}'::jsonb),
         engine_version = p_generated ->> 'engineVersion', generated_at = now(), processing_status = case when v_text is null then 'INSUFFICIENT' else 'COMPLETED' end,
         -- a reviewed text that changed must be read again; an edited one did not change
         review_status = case when edited_summary is null and v_text is distinct from generated_summary then 'DRAFT' else review_status end,
         reviewed_at = case when edited_summary is null and v_text is distinct from generated_summary then null else reviewed_at end,
         reviewed_by = case when edited_summary is null and v_text is distinct from generated_summary then null else reviewed_by end
   where id = s.id returning * into s;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (private.my_id(), 'TRANSCRIPT_SUMMARY_REGENERATED', 'transcript_summary', s.id, jsonb_build_object('engine', s.engine_version));
  return private.transcript_summary_row(s, true);
end $$;
revoke all on function public.transcript_summary_regenerate(uuid, text, jsonb) from public, anon;
grant execute on function public.transcript_summary_regenerate(uuid, text, jsonb) to authenticated;

-- p: editedSummary (null = back to the generated text) and / or reviewed
create or replace function public.transcript_summary_update(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.transcript_summaries := private.transcript_summary_own(p_id, true);
  v_edit text := nullif(btrim(coalesce(p ->> 'editedSummary', '')), '');
  v_text text;
begin
  v_text := coalesce(s.edited_summary, s.generated_summary);
  if p ? 'editedSummary' then
    if length(v_edit) > 20000 then raise exception 'VALIDATION_ERROR: The summary can have at most 20,000 characters.' using errcode = 'P0001'; end if;
    if v_edit is not distinct from btrim(s.generated_summary) then v_edit := null; end if;
    update public.transcript_summaries set edited_summary = v_edit, edited_at = case when v_edit is null then null else now() end where id = s.id returning * into s;
    if coalesce(s.edited_summary, s.generated_summary) is distinct from v_text then
      update public.transcript_summaries set review_status = 'DRAFT', reviewed_by = null, reviewed_at = null where id = s.id returning * into s;
      insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (private.my_id(), 'TRANSCRIPT_SUMMARY_EDITED', 'transcript_summary', s.id, jsonb_build_object('restored', v_edit is null));
    end if;
  end if;
  if p ? 'reviewed' then
    if (p ->> 'reviewed')::boolean and coalesce(s.edited_summary, s.generated_summary) is null then
      raise exception 'VALIDATION_ERROR: Write the summary before you mark it as reviewed.' using errcode = 'P0001';
    end if;
    update public.transcript_summaries set review_status = case when (p ->> 'reviewed')::boolean then 'REVIEWED' else 'DRAFT' end,
           reviewed_by = case when (p ->> 'reviewed')::boolean then private.my_id() end, reviewed_at = case when (p ->> 'reviewed')::boolean then now() end
     where id = s.id returning * into s;
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (private.my_id(), 'TRANSCRIPT_SUMMARY_REVIEWED', 'transcript_summary', s.id, jsonb_build_object('reviewed', (p ->> 'reviewed')::boolean));
  end if;
  return private.transcript_summary_row(s, true);
end $$;
revoke all on function public.transcript_summary_update(uuid, jsonb) from public, anon;
grant execute on function public.transcript_summary_update(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

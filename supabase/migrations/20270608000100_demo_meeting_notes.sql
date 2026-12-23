-- =============================================================================
-- Demo meeting notes: Google Meet's Gemini notes ("smart notes") of a Business Associate demo, kept in the CRM (docs/DEMO_MEETING_NOTES.md).
--
-- Why: the Business Associate rewrote every demo by hand in the daily report. The notes Gemini writes in their own Google account are fetched by
-- the Worker (server/meetings/smartNotes.ts, service role) and stored here; the daily report, the client's history and HR's Employee
-- Performance read them from here.
--
-- What:
--  * one table, public.demo_meeting_notes, ONE row per demo (unique demo_id): a repeated sync updates the same row, so nothing is ever listed or
--    reported twice. Reports read this table; no copy is made of it. A new table because public.meetings is shared by every kind of meeting and
--    is read by many screens, and notes are confidential to the demo's own people;
--  * the original notes (original_text, extracted) are written by the sync only; what the Business Associate changes is kept apart in `edited`;
--  * the actual start and end come from Google's conference record. The demo's own status is NOT changed here: completing a demo is the Business
--    Associate's decision and pays incentives (ba_demos_incentives);
--  * nothing of Appointo's allocation, booking or Meet link creation is changed;
--  * perf_options also names each employee's team, for the team-wise PDF.
--
-- Who: the presenter and whoever may already read the client (private.ba_can_read) open a demo's notes; only the presenter or the client's
-- Business Associate edits them or asks for a new sync. A submitted daily report shows the summaries to the people who may read that report; HR
-- and management see them in Employee Performance under its own rule (private.perf_visible). Never the client, never a public proposal page.
--
-- Run it after 20270607000200 (Negotiations): it stops with a message, changing nothing, when that one was not run.
-- Safe to run twice. Adds one table, one index and functions; replaces perf_options (two added keys). Deletes nothing.
-- Way back: the code works without it; `drop table public.demo_meeting_notes` loses only the stored copies (the Google documents stay).
-- =============================================================================

do $$ begin
  if to_regclass('public.quotation_negotiations') is null then
    raise exception 'Run 20270607000200_quotation_negotiations.sql first, then this file again.';
  end if;
end $$;

create table if not exists public.demo_meeting_notes (
  id uuid primary key default gen_random_uuid(),
  demo_id uuid not null unique references public.ba_demos (id) on delete cascade,
  lead_id uuid references public.customers (id) on delete cascade,
  ba_id uuid references public.profiles (id) on delete set null,
  google_owner_id uuid references public.profiles (id) on delete set null,
  google_event_id text check (length(google_event_id) <= 1024),
  meeting_code text check (length(meeting_code) <= 128),
  conference_record_id text check (length(conference_record_id) <= 200),
  smart_note_id text check (length(smart_note_id) <= 300),
  document_id text check (length(document_id) <= 200),
  document_url text check (document_url is null or (document_url ~ '^https://docs\.google\.com/' and length(document_url) <= 500)),
  -- every notes document when the call was left and joined again: [{ conferenceRecordId, smartNoteId, documentId, url }]
  documents jsonb not null default '[]'::jsonb check (jsonb_typeof(documents) = 'array'),
  original_text text check (length(original_text) <= 200000),
  extracted jsonb check (extracted is null or jsonb_typeof(extracted) = 'object'),
  edited jsonb check (edited is null or jsonb_typeof(edited) = 'object'),
  edited_by uuid references public.profiles (id) on delete set null,
  edited_at timestamptz,
  actual_start timestamptz,
  actual_end timestamptz,
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  sync_status text not null default 'SCHEDULED' check (sync_status in
    ('SCHEDULED', 'IN_PROGRESS', 'AWAITING_NOTES', 'SYNCED', 'NOTES_UNAVAILABLE', 'PERMISSION_REQUIRED', 'SYNC_FAILED')),
  sync_error text check (length(sync_error) <= 500),
  sync_attempts integer not null default 0,
  next_check_at timestamptz,
  last_sync_at timestamptz,
  requested_at timestamptz,
  -- switching automatic note-taking on for the meeting: ON, FAILED, or null (not done yet)
  auto_notes text check (auto_notes in ('ON', 'FAILED')),
  auto_notes_error text check (length(auto_notes_error) <= 500),
  auto_notes_attempts integer not null default 0,
  auto_notes_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists demo_meeting_notes_due_idx on public.demo_meeting_notes (next_check_at) where next_check_at is not null;
create index if not exists demo_meeting_notes_lead_idx on public.demo_meeting_notes (lead_id);
create index if not exists meetings_ba_demo_start_idx on public.meetings (starts_at) where source_type = 'ba_demo';
alter table public.demo_meeting_notes enable row level security;
revoke all on public.demo_meeting_notes from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- what a person's Google connection allows: READY, NEEDS_PERMISSION (connected before the notes permissions existed, or one was unticked), NOT_CONNECTED
create or replace function private.demo_notes_google(p_profile uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select case when g.status <> 'CONNECTED' then 'NOT_CONNECTED'
      when coalesce(g.scopes, '') like '%/auth/meetings.space.readonly%' and g.scopes like '%/auth/documents.readonly%'
       and g.scopes like '%/auth/meetings.space.settings%' then 'READY' else 'NEEDS_PERMISSION' end
    from public.google_calendar_connections g where g.profile_id = p_profile), 'NOT_CONNECTED')
$$;
revoke all on function private.demo_notes_google(uuid) from public, anon, authenticated;

-- the notes people read: the Business Associate's version of a field when they changed it, else what was taken from the original
create or replace function private.demo_notes_text(n public.demo_meeting_notes, p_key text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(case when n.edited ? p_key then n.edited ->> p_key else n.extracted ->> p_key end), '')
$$;
revoke all on function private.demo_notes_text(public.demo_meeting_notes, text) from public, anon, authenticated;

-- the client's latest quotation: Quotations decides it, never the notes
create or replace function private.demo_notes_quotation(p_contact uuid, p_lead uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('quotationNo', q.quotation_no, 'status', q.status, 'sentAt', q.sent_at)
    from public.ba_quotations q where q.contact_id = p_contact or q.customer_id = p_lead
   order by q.created_at desc limit 1
$$;
revoke all on function private.demo_notes_quotation(uuid, uuid) from public, anon, authenticated;

-- one demo with its notes. Used for the rows of one page / one report, never in a where
create or replace function private.demo_notes_row(d public.ba_demos)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.demo_meeting_notes;
  c public.ba_contacts;
  l public.customers;
  v_link text;
  v_status text;
  v_note text;
begin
  select * into n from public.demo_meeting_notes x where x.demo_id = d.id;
  select * into c from public.ba_contacts x where x.id = d.contact_id;
  select * into l from public.customers x where x.id = c.lead_id;
  if n.id is not null and d.mode <> 'IN_PERSON' then
    v_status := n.sync_status;
    v_note := n.sync_error;
  elsif d.starts_at > now() then
    v_status := 'SCHEDULED';
  elsif d.mode = 'IN_PERSON' then
    v_status := 'NOTES_UNAVAILABLE';
    v_note := 'In-person demo: Google Meet took no notes. Add them yourself.';
  else
    select m.meet_link into v_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id;
    if v_link ~* '^https://meet\.google\.com/' and d.starts_at > now() - interval '7 days' then
      v_status := 'SCHEDULED';
      v_note := 'Not checked with Google yet.';
    else
      v_status := 'NOTES_UNAVAILABLE';
      v_note := case when v_link ~* '^https://meet\.google\.com/' then 'This demo is older than the automatic notes. You can still add notes yourself.'
                     else 'This demo had no Google Meet link. Add the notes yourself.' end;
    end if;
  end if;
  return jsonb_build_object(
    'demoId', d.id, 'contactId', c.id, 'leadId', c.lead_id, 'clientName', l.name, 'businessName', l.company,
    'service', (select s.name from public.crm_services s where s.code = d.service_code),
    'scheduledStart', d.starts_at, 'scheduledEnd', d.ends_at, 'mode', d.mode, 'demoStatus', d.status,
    'actualStart', n.actual_start, 'actualEnd', n.actual_end, 'durationSeconds', n.duration_seconds,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'summary', private.demo_notes_text(n, 'summary'), 'requirements', private.demo_notes_text(n, 'requirements'),
    'discussion', private.demo_notes_text(n, 'discussion'), 'actionItems', private.demo_notes_text(n, 'actionItems'),
    'followUp', private.demo_notes_text(n, 'followUp'),
    'nextFollowUp', c.next_follow_up, 'quotation', private.demo_notes_quotation(c.id, c.lead_id),
    'source', case when n.original_text is not null then 'GEMINI' when n.edited is not null then 'MANUAL' end,
    'edited', n.edited is not null, 'documentUrl', n.document_url,
    'syncStatus', v_status, 'syncNote', v_note, 'lastSyncAt', n.last_sync_at, 'nextCheckAt', n.next_check_at, 'autoNotes', n.auto_notes);
end $$;
revoke all on function private.demo_notes_row(public.ba_demos) from public, anon, authenticated;

-- may the caller change this demo's notes: its presenter, or the Business Associate the client belongs to
create or replace function private.demo_notes_own(d public.ba_demos)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_id() is not null and (d.assigned_to = private.my_id()
      or exists (select 1 from public.ba_contacts c where c.id = d.contact_id and c.assigned_to = private.my_id()))
$$;
revoke all on function private.demo_notes_own(public.ba_demos) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The Worker (service role only)
-- ---------------------------------------------------------------------------
-- The work that is due: meetings to switch automatic notes on for (CONFIGURE) and meetings to look up (SYNC). Also creates / refreshes the rows
-- of recent and coming online demos. p_demo: only that demo ("Sync again").
create or replace function public.demo_notes_claim(p_limit integer default 6, p_demo uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 6), 25));
  v jsonb;
begin
  insert into public.demo_meeting_notes as n (demo_id, lead_id, ba_id, google_owner_id, google_event_id, meeting_code, next_check_at)
  select d.id, c.lead_id, d.assigned_to, coalesce(m.google_owner_id, m.host_id), m.google_event_id,
         lower(substring(m.meet_link from '(?i)^https://meet\.google\.com/([a-z]+-[a-z]+-[a-z]+)')), greatest(d.starts_at, now())
    from public.meetings m
    join public.ba_demos d on d.id = m.source_id
    join public.ba_contacts c on c.id = d.contact_id
   where m.source_type = 'ba_demo' and d.mode = 'ONLINE' and d.status <> 'CANCELLED'
     and m.meet_link ~* '^https://meet\.google\.com/[a-z]+-[a-z]+-[a-z]+'
     and case when p_demo is null then m.starts_at > now() - interval '7 days' and m.starts_at < now() + interval '14 days'
              else d.id = p_demo and m.starts_at > now() - interval '29 days' end
  on conflict (demo_id) do update set
      ba_id = excluded.ba_id, google_owner_id = excluded.google_owner_id, google_event_id = excluded.google_event_id, meeting_code = excluded.meeting_code,
      -- another link (another Business Associate, or a new event): automatic notes are switched on again there
      auto_notes = case when n.meeting_code is distinct from excluded.meeting_code then null else n.auto_notes end,
      auto_notes_attempts = case when n.meeting_code is distinct from excluded.meeting_code then 0 else n.auto_notes_attempts end,
      auto_notes_after = case when n.meeting_code is distinct from excluded.meeting_code then now() else n.auto_notes_after end,
      sync_status = 'SCHEDULED', sync_error = null, sync_attempts = 0, next_check_at = excluded.next_check_at, updated_at = now()
   where n.original_text is null
     and (n.meeting_code is distinct from excluded.meeting_code or n.google_owner_id is distinct from excluded.google_owner_id
          -- moved to a later time after it was already looked up
          or (excluded.next_check_at > now() and n.actual_start is null and n.next_check_at is distinct from excluded.next_check_at));

  -- the organiser has not allowed the CRM to read notes: said on the row, and claimed as soon as they do (next_check_at stays due)
  update public.demo_meeting_notes n set sync_status = 'PERMISSION_REQUIRED', updated_at = now(),
         sync_error = 'Allow the CRM to read your Google Meet notes, then they are fetched automatically.'
   where n.next_check_at <= now() and n.original_text is null and n.sync_status <> 'PERMISSION_REQUIRED'
     and private.demo_notes_google(n.google_owner_id) <> 'READY';

  with due as (
    select n.id, 'SYNC' as kind, n.next_check_at as at
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
     where n.next_check_at <= now() and n.meeting_code is not null and d.status <> 'CANCELLED' and (p_demo is null or n.demo_id = p_demo)
       and d.starts_at > now() - interval '29 days' and private.demo_notes_google(n.google_owner_id) = 'READY'
    union all
    select n.id, 'CONFIGURE', d.starts_at - interval '14 days'
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
     where p_demo is null and n.auto_notes is distinct from 'ON' and n.auto_notes_attempts < 5 and n.auto_notes_after <= now()
       and n.meeting_code is not null and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now()
       and private.demo_notes_google(n.google_owner_id) = 'READY'
  ), picked as (
    select n.id, x.kind from public.demo_meeting_notes n join (select * from due order by at limit v_limit) x on x.id = n.id
       for update of n skip locked
  ), u as (
    -- a lease: a run that stops half-way is tried again after ten minutes
    update public.demo_meeting_notes n
       set next_check_at = case when p.kind = 'SYNC' then now() + interval '10 minutes' else n.next_check_at end,
           auto_notes_after = case when p.kind = 'CONFIGURE' then now() + interval '10 minutes' else n.auto_notes_after end
      from picked p where n.id = p.id
    returning n.id, p.kind, n.demo_id, n.google_owner_id, n.meeting_code
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'demoId', u.demo_id, 'ownerId', u.google_owner_id, 'meetingCode', u.meeting_code,
           'startsAt', d.starts_at, 'endsAt', d.ends_at)), '[]'::jsonb)
    into v from u join public.ba_demos d on d.id = u.demo_id;
  return v;
end $$;
revoke all on function public.demo_notes_claim(integer, uuid) from public, anon, authenticated;
grant execute on function public.demo_notes_claim(integer, uuid) to service_role;

-- automatic note-taking was switched on for the meeting (or refused)
create or replace function public.demo_notes_configured(p_id uuid, p_code text, p_ok boolean, p_error text default null, p_final boolean default false)
returns void language sql security definer set search_path = '' as $$
  update public.demo_meeting_notes
     set auto_notes = case when p_ok then 'ON' else 'FAILED' end, auto_notes_error = case when p_ok then null else left(p_error, 500) end,
         auto_notes_attempts = case when p_ok then 0 when p_final then 5 else auto_notes_attempts + 1 end,
         auto_notes_after = now() + make_interval(mins => 5 * (2 ^ least(auto_notes_attempts, 6))::integer), updated_at = now()
   where id = p_id and meeting_code = p_code
$$;
revoke all on function public.demo_notes_configured(uuid, text, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.demo_notes_configured(uuid, text, boolean, text, boolean) to service_role;

-- What the Worker found. p.outcome: NOT_STARTED, IN_PROGRESS, AWAITING, SYNCED, UNAVAILABLE, PERMISSION, ERROR (p.retry). A result for a meeting
-- code the demo no longer has is dropped. Retries are bounded: five minutes apart for the first hour, then half an hour, until a day after the meeting.
create or replace function public.demo_notes_result(p_id uuid, p_code text, p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  n public.demo_meeting_notes;
  d public.ba_demos;
  v_out text := p ->> 'outcome';
  v_status text;
  v_error text := left(p ->> 'error', 500);
  v_next timestamptz;
  v_since timestamptz;
  v_first boolean;
begin
  select * into n from public.demo_meeting_notes where id = p_id for update;
  if n.id is null or n.meeting_code is distinct from p_code then return 'DROPPED'; end if;
  select * into d from public.ba_demos where id = n.demo_id;
  if v_out not in ('NOT_STARTED', 'IN_PROGRESS', 'AWAITING', 'SYNCED', 'UNAVAILABLE', 'PERMISSION', 'ERROR') or v_out is null then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;

  if v_out = 'SYNCED' then
    v_first := n.original_text is null;
    update public.demo_meeting_notes set
      conference_record_id = p ->> 'conferenceRecordId', smart_note_id = p ->> 'smartNoteId', document_id = p ->> 'documentId',
      document_url = p ->> 'documentUrl', documents = coalesce(p -> 'documents', '[]'::jsonb),
      original_text = left(p ->> 'text', 200000), extracted = p -> 'extracted',
      actual_start = (p ->> 'actualStart')::timestamptz, actual_end = (p ->> 'actualEnd')::timestamptz, duration_seconds = (p ->> 'durationSeconds')::integer,
      sync_status = 'SYNCED', sync_error = null, sync_attempts = 0, next_check_at = null, last_sync_at = now(), updated_at = now()
     where id = p_id returning * into n;
    -- the client's history, once: a later "Sync again" adds no second entry
    if v_first then
      insert into public.ba_contact_events (contact_id, kind, note, actor_id)
      values (d.contact_id, 'NOTE', left('Demo meeting notes (Google Meet, ' || to_char(n.actual_start at time zone 'Asia/Kolkata', 'DD Mon YYYY') || '): '
        || coalesce(private.demo_notes_text(n, 'summary'), 'open Appointo, Meeting notes, to read them.'), 1900), null);
    end if;
    return 'SYNCED';
  end if;

  -- notes already stored are never lost to a later failed or empty look-up
  if n.original_text is not null then
    update public.demo_meeting_notes set sync_status = 'SYNCED', next_check_at = null, updated_at = now(),
           sync_error = left('The notes shown are the ones fetched earlier. ' || coalesce(v_error, 'Google had no newer version.'), 500) where id = p_id;
    return 'SYNCED';
  end if;

  v_since := coalesce((p ->> 'actualEnd')::timestamptz, d.ends_at);
  v_next := now() + case when now() < v_since + interval '1 hour' then interval '5 minutes' else interval '30 minutes' end;
  if v_out = 'IN_PROGRESS' then
    v_status := 'IN_PROGRESS';
    v_next := now() + interval '5 minutes';
  elsif v_out = 'NOT_STARTED' then
    v_status := 'SCHEDULED';
    if now() > v_since + interval '1 day' then
      v_status := 'NOTES_UNAVAILABLE'; v_next := null;
      v_error := 'Google shows no meeting on this link: the demo was not held on its Google Meet link.';
    elsif now() > d.ends_at then
      v_error := 'The scheduled time has passed, but Google shows no meeting on this link yet.';
    end if;
  elsif v_out = 'AWAITING' then
    v_status := 'AWAITING_NOTES';
    if now() > v_since + interval '1 day' then
      v_status := 'NOTES_UNAVAILABLE'; v_next := null;
      v_error := 'The meeting took place, but Gemini made no notes for it.';
    end if;
  elsif v_out = 'UNAVAILABLE' then
    v_status := 'NOTES_UNAVAILABLE'; v_next := null;
  elsif v_out = 'PERMISSION' then
    v_status := 'PERMISSION_REQUIRED';
    v_next := case when n.sync_attempts < 8 then now() + interval '1 hour' end;
  else
    v_status := 'SYNC_FAILED';
    v_next := case when coalesce((p ->> 'retry')::boolean, false) and n.sync_attempts < 8
                   then now() + make_interval(mins => least(240, 5 * (2 ^ n.sync_attempts)::integer)) end;
  end if;
  update public.demo_meeting_notes set sync_status = v_status, sync_error = v_error, next_check_at = v_next, last_sync_at = now(), updated_at = now(),
         sync_attempts = case when v_out in ('PERMISSION', 'ERROR') then sync_attempts + 1 else 0 end,
         conference_record_id = coalesce(p ->> 'conferenceRecordId', conference_record_id),
         actual_start = coalesce((p ->> 'actualStart')::timestamptz, actual_start),
         actual_end = case when v_out = 'IN_PROGRESS' then null else coalesce((p ->> 'actualEnd')::timestamptz, actual_end) end,
         duration_seconds = case when v_out = 'IN_PROGRESS' then null else coalesce((p ->> 'durationSeconds')::integer, duration_seconds) end
   where id = p_id;
  return v_status;
end $$;
revoke all on function public.demo_notes_result(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.demo_notes_result(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- The Business Associate: Appointo > Meeting notes
-- ---------------------------------------------------------------------------
create or replace function public.demo_notes_list(p_status text default null, p_search text default null, p_page integer default 1, p_page_size integer default 20)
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
    with mine as (
      select d.id, d.starts_at from public.ba_demos d
        join public.ba_contacts c on c.id = d.contact_id
        join public.customers l on l.id = c.lead_id
        left join public.demo_meeting_notes n on n.demo_id = d.id
       where (d.assigned_to = me or c.assigned_to = me) and d.status <> 'CANCELLED'
         and (v_q is null or l.name ilike v_q or l.company ilike v_q)
         -- a demo without a row: coming, or never on Google Meet
         and (p_status is null or coalesce(n.sync_status, case when d.starts_at > now() then 'SCHEDULED' else 'NOTES_UNAVAILABLE' end) = p_status)),
    page as (select m.id, row_number() over (order by m.starts_at > now(), m.starts_at desc, m.id) as rn from mine m)
    select jsonb_build_object('total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size, 'google', private.demo_notes_google(me),
      'items', coalesce((select jsonb_agg(private.demo_notes_row(d) order by p.rn) from page p join public.ba_demos d on d.id = p.id
                          where p.rn > (v_page - 1) * v_size and p.rn <= v_page * v_size), '[]'::jsonb)));
end $$;
revoke all on function public.demo_notes_list(text, text, integer, integer) from public, anon;
grant execute on function public.demo_notes_list(text, text, integer, integer) to authenticated;

create or replace function public.demo_notes_get(p_demo uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d public.ba_demos;
  n public.demo_meeting_notes;
begin
  select * into d from public.ba_demos where id = p_demo;
  if private.my_id() is null or d.id is null or not (private.demo_notes_own(d)
     or exists (select 1 from public.ba_contacts c where c.id = d.contact_id and private.ba_can_read(c.assigned_to, c.department_id, c.team_id))) then
    raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002';
  end if;
  select * into n from public.demo_meeting_notes where demo_id = d.id;
  return private.demo_notes_row(d) || jsonb_build_object('canEdit', private.demo_notes_own(d), 'originalText', n.original_text, 'original', n.extracted,
    'documents', coalesce(n.documents, '[]'::jsonb), 'editedAt', n.edited_at, 'editedBy', (select p.full_name from public.profiles p where p.id = n.edited_by));
end $$;
revoke all on function public.demo_notes_get(uuid) from public, anon;
grant execute on function public.demo_notes_get(uuid) to authenticated;

-- the Business Associate's own version (or manual notes when Gemini made none); null = back to the original. The original is never touched.
create or replace function public.demo_notes_save(p_demo uuid, p_content jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  n public.demo_meeting_notes;
  v jsonb;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null or not private.demo_notes_own(d) then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002'; end if;
  if d.status = 'CANCELLED' then raise exception 'CONFLICT: This demo was cancelled.' using errcode = 'P0001'; end if;
  if d.starts_at > now() then raise exception 'VALIDATION_ERROR: Notes can be added once the demo has started.' using errcode = 'P0001'; end if;
  insert into public.demo_meeting_notes (demo_id, lead_id, ba_id, sync_status)
  select d.id, c.lead_id, d.assigned_to, 'NOTES_UNAVAILABLE' from public.ba_contacts c where c.id = d.contact_id
  on conflict (demo_id) do nothing;
  select * into n from public.demo_meeting_notes where demo_id = d.id for update;
  if p_content is not null then
    select jsonb_object_agg(k, btrim(p_content ->> k)) into v
      from unnest(array['summary', 'requirements', 'discussion', 'actionItems', 'followUp']) k where p_content ->> k is not null;
    if exists (select 1 from jsonb_each_text(coalesce(v, '{}'::jsonb)) x where length(x.value) > 8000) then
      raise exception 'VALIDATION_ERROR: Write at most 8,000 characters in each part.' using errcode = 'P0001';
    end if;
    if n.original_text is null and coalesce(v ->> 'summary', '') = '' then
      raise exception 'VALIDATION_ERROR: Write the meeting summary.' using errcode = 'P0001';
    end if;
  end if;
  update public.demo_meeting_notes set edited = v, edited_by = private.my_id(), edited_at = now(), updated_at = now() where id = n.id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (private.my_id(), case when p_content is null then 'DEMO_NOTES_RESTORED' else 'DEMO_NOTES_EDITED' end, 'ba_demo', d.id,
          jsonb_build_object('manual', n.original_text is null));
  return public.demo_notes_get(d.id);
end $$;
revoke all on function public.demo_notes_save(uuid, jsonb) from public, anon;
grant execute on function public.demo_notes_save(uuid, jsonb) to authenticated;

-- "Sync again": makes the demo due now; the API then runs the sync for it. At most once in 30 seconds.
create or replace function public.demo_notes_request_sync(p_demo uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  n public.demo_meeting_notes;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null or not private.demo_notes_own(d) then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0002'; end if;
  if d.status = 'CANCELLED' then raise exception 'CONFLICT: This demo was cancelled.' using errcode = 'P0001'; end if;
  if d.mode = 'IN_PERSON' then raise exception 'VALIDATION_ERROR: An in-person demo has no Google Meet notes. Add them yourself.' using errcode = 'P0001'; end if;
  if d.starts_at > now() then raise exception 'VALIDATION_ERROR: The demo has not started yet.' using errcode = 'P0001'; end if;
  if d.starts_at < now() - interval '29 days' then
    raise exception 'VALIDATION_ERROR: Google keeps a meeting''s record for 30 days. Add the notes yourself.' using errcode = 'P0001';
  end if;
  select * into n from public.demo_meeting_notes where demo_id = d.id for update;
  if n.requested_at > now() - interval '30 seconds' then
    raise exception 'CONFLICT: A sync was just started. Try again in half a minute.' using errcode = 'P0001';
  end if;
  update public.demo_meeting_notes set next_check_at = now(), sync_attempts = 0, requested_at = now() where id = n.id;
  return true;
end $$;
revoke all on function public.demo_notes_request_sync(uuid) from public, anon;
grant execute on function public.demo_notes_request_sync(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The daily report
-- ---------------------------------------------------------------------------
-- The caller's own day, from the records: the form writes it out within the report's word limits (shared/baDailyReport.ts) for them to review.
-- null for anybody who is not a Business Associate.
create or replace function public.demo_notes_daily_draft(p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_day date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
  v_start timestamptz := v_day::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (v_day + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if me is null or not coalesce(private.is_business_associate(), false) then return null; end if;
  return (
    with q as (
      -- the newest revision of each quotation number that is mine
      select distinct on (x.quotation_no) x.quotation_no, x.contact_id, x.customer_id, x.sent_at, x.created_at, x.status,
             min(x.created_at) over (partition by x.quotation_no) as first_at
        from public.ba_quotations x where coalesce(x.owner_id, x.created_by) = me order by x.quotation_no, x.revision desc),
    qn as (select q.*, coalesce(l.company, l.name) as client from q
             left join public.ba_contacts c on c.id = q.contact_id left join public.customers l on l.id = coalesce(q.customer_id, c.lead_id))
    select jsonb_build_object('date', v_day,
      'demos', coalesce((select jsonb_agg(private.demo_notes_row(d) order by d.starts_at) from public.ba_demos d
                          where d.assigned_to = me and d.status = 'COMPLETED' and d.starts_at >= v_start and d.starts_at < v_end), '[]'::jsonb),
      -- Google shows the meeting took place, but its outcome is not recorded: the Business Associate decides it, nothing is assumed
      'outcomeToRecord', coalesce((select jsonb_agg(coalesce(l.company, l.name) order by d.starts_at) from public.ba_demos d
                          join public.demo_meeting_notes n on n.demo_id = d.id join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                          where d.assigned_to = me and d.status in ('SCHEDULED', 'RESCHEDULED') and n.actual_end is not null
                            and d.starts_at >= v_start and d.starts_at < v_end), '[]'::jsonb),
      'quotationsPrepared', coalesce((select jsonb_agg(client order by first_at) from qn where first_at >= v_start and first_at < v_end), '[]'::jsonb),
      'quotationsSent', coalesce((select jsonb_agg(client order by sent_at) from qn where sent_at >= v_start and sent_at < v_end), '[]'::jsonb),
      'followUpsDone', coalesce((select jsonb_agg(distinct coalesce(l.company, l.name)) from public.ba_contact_events e
                          join public.ba_contacts c on c.id = e.contact_id join public.customers l on l.id = c.lead_id
                          where e.actor_id = me and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end), '[]'::jsonb),
      'quotationsToPrepare', coalesce((select jsonb_agg(distinct coalesce(l.company, l.name)) from public.ba_demos d
                          join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                          where d.assigned_to = me and d.status = 'COMPLETED' and d.starts_at >= v_end - interval '30 days' and d.starts_at < v_end
                            and not exists (select 1 from public.ba_quotations x where x.contact_id = c.id or x.customer_id = c.lead_id)), '[]'::jsonb),
      'quotationsToSend', coalesce((select jsonb_agg(client order by created_at) from qn
                          where sent_at is null and status in ('DRAFT', 'FINAL') and created_at >= v_end - interval '30 days'), '[]'::jsonb),
      'followUps', coalesce((select jsonb_agg(jsonb_build_object('client', coalesce(l.company, l.name), 'date', c.next_follow_up) order by c.next_follow_up)
                          from public.ba_contacts c join public.customers l on l.id = c.lead_id
                          where c.assigned_to = me and c.next_follow_up > v_day and c.next_follow_up <= v_day + 7), '[]'::jsonb),
      -- a conversation the client opened that is neither agreed nor declined (20270607000200)
      'negotiations', coalesce((select jsonb_agg(coalesce(l.company, l.name) order by g.requested_at desc) from public.quotation_negotiations g
                          join public.quotation_proposals p on p.id = g.proposal_id
                          left join public.ba_contacts c on c.id = p.contact_id left join public.customers l on l.id = coalesce(p.customer_id, c.lead_id)
                          where p.owner_id = me and g.closed_at is null and g.status in ('NEW_REQUEST', 'UNDER_REVIEW', 'COUNTER_SENT')), '[]'::jsonb)));
end $$;
revoke all on function public.demo_notes_daily_draft(date) from public, anon;
grant execute on function public.demo_notes_daily_draft(date) to authenticated;

-- the demo summaries beside a submitted daily report: for exactly the people who may read that report
create or replace function public.demo_notes_for_report(p_report uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.work_reports;
begin
  select * into r from public.work_reports where id = p_report;
  if r.id is null or (r.status = 'DRAFT' and r.author_id is distinct from auth.uid()) or not private.can_view_report(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(private.demo_notes_row(d) - 'documentUrl' order by d.starts_at) from public.ba_demos d
    left join public.demo_meeting_notes n on n.demo_id = d.id
   where d.assigned_to = r.author_id and d.status <> 'CANCELLED' and (d.status = 'COMPLETED' or n.actual_end is not null or n.edited is not null)
     and d.starts_at >= r.period_start::timestamp at time zone 'Asia/Kolkata' and d.starts_at < (r.period_end + 1)::timestamp at time zone 'Asia/Kolkata'), '[]'::jsonb);
end $$;
revoke all on function public.demo_notes_for_report(uuid) from public, anon;
grant execute on function public.demo_notes_for_report(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- HR > Employee Performance: the demo meetings of the Business Associates the caller may see (private.perf_roster), at most 300
-- ---------------------------------------------------------------------------
create or replace function public.perf_demo_meetings(p_from date default null, p_to date default null, p_department uuid default null, p_designation text default null, p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w record;
  v_people uuid[];
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);
  select coalesce(array_agg(r.profile_id), '{}') into v_people from private.perf_roster(p_department, p_designation, p_profile) r where r.designation = 'BUSINESS_ASSOCIATE';
  return (
    with x as (select d.id, d.starts_at, count(*) over () as n from public.ba_demos d left join public.demo_meeting_notes m on m.demo_id = d.id
                where d.assigned_to = any (v_people) and d.starts_at >= w.o_start and d.starts_at < w.o_end and d.status <> 'CANCELLED'
                  and (d.status = 'COMPLETED' or m.actual_end is not null or m.edited is not null)
                order by d.starts_at desc, d.id limit 300)
    select jsonb_build_object('total', coalesce(max(x.n), 0),
      'items', coalesce(jsonb_agg(private.demo_notes_row(d) - 'documentUrl' - 'discussion' order by d.starts_at desc, d.id), '[]'::jsonb))
      from x join public.ba_demos d on d.id = x.id);
end $$;
revoke all on function public.perf_demo_meetings(date, date, uuid, text, uuid) from public, anon;
grant execute on function public.perf_demo_meetings(date, date, uuid, text, uuid) to authenticated;

-- as 20270507000100, and each employee's team (for the team-wise PDF)
create or replace function public.perf_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  return (
    with r as (select x.*, p.team_id from private.perf_roster(null, null, null) x join public.profiles p on p.id = x.profile_id)
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name) order by department_name)
                                 from (select distinct department_id, department_name from r) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'departmentId', department_id, 'designation', designation,
                                                                 'teamId', team_id, 'teamName', team_name) order by full_name) from r), '[]'::jsonb))
  );
end $$;
revoke all on function public.perf_options() from public, anon;
grant execute on function public.perf_options() to authenticated;

notify pgrst, 'reload schema';

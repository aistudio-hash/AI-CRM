-- =============================================================================
-- Amuwa Meeting Assistant, phase 2 (docs/MEETING_ASSISTANT.md): a demo's Google Meet captions, its real times and its summary reach the CRM by
-- themselves, from our own Chrome extension. Run it after 20270623000100.
--
-- What:
--  * meet_devices: a Business Associate's browser. The CRM page gives the extension its own key (only its SHA-256 is stored). The key reaches nothing
--    but the meet_ext_* functions below, as its owner, and is refused as soon as the owner is no longer an active Business Associate;
--  * meet_sessions: ONE row per demo, Business Associate and booked time, however often they reconnect. It copies the ids of the appointment, the
--    lead, the department, the Calendar event and who booked it, so that a later HR report needs no new structure;
--  * meet_session_events (joined, left, consent, language, ...) and meet_session_captions (every caption as Google Meet showed it);
--  * the cleaned transcript and its summary are a row of transcript_summaries (source EXTENSION): the phase 1 screen, rules and audit log are reused.
--
-- Who: a Business Associate, their own demos and sessions only. Nobody else yet, HR included (phase 3).
-- Not changed: calendar events, Meet links, organisers, Google connections, no-show rules. Joining within an hour of the booked time starts the demo,
-- as "Start Demo" does; how the demo went is still said by the person in "End Demo".
-- Safe to run twice. Deletes nothing. Before it is run the CRM works as before and the extension says that it is not set up.
-- Way back: drop the four meet_* tables and the functions public.meet_* / private.meet_*.
-- =============================================================================

create table if not exists public.meet_devices (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  label text check (length(label) <= 120),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null default now() + interval '90 days',
  revoked_at timestamptz
);
create index if not exists meet_devices_owner_idx on public.meet_devices (profile_id) where revoked_at is null;

create table if not exists public.meet_sessions (
  id uuid primary key default gen_random_uuid(),
  demo_id uuid not null references public.ba_demos (id) on delete cascade,
  ba_id uuid not null references public.profiles (id) on delete restrict,
  meeting_id uuid references public.meetings (id) on delete set null,
  google_event_id text,
  meeting_code text not null check (meeting_code ~ '^[a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4}$'),
  lead_id uuid references public.customers (id) on delete set null,
  department_id uuid references public.departments (id) on delete set null,
  booked_by uuid references public.profiles (id) on delete set null,
  booked_via text,
  client_name text,
  business_name text,
  scheduled_start timestamptz not null,
  scheduled_end timestamptz not null,
  preferred_language text,
  caption_language text check (length(caption_language) <= 40),
  meeting_status text not null default 'JOINING' check (meeting_status in ('JOINING', 'WAITING', 'IN_PROGRESS', 'INTERRUPTED', 'COMPLETED', 'MISSED')),
  transcript_status text not null default 'NOT_STARTED' check (transcript_status in ('NOT_STARTED', 'CAPTURING', 'PAUSED', 'CAPTURED', 'PARTIAL', 'SYNCHRONISING', 'SYNCHRONISED', 'SYNC_FAILED')),
  summary_status text not null default 'PENDING' check (summary_status in ('PENDING', 'GENERATING', 'GENERATED', 'FAILED')),
  summary_error text check (length(summary_error) <= 300),
  summary_attempts integer not null default 0,
  summary_after timestamptz,
  consent_at timestamptz,
  consent_withdrawn_at timestamptz,
  joined_at timestamptz,
  client_joined_at timestamptz,
  ended_at timestamptz,
  end_reason text check (length(end_reason) <= 40),
  -- seconds; null = could not be verified, never a guess
  connected_seconds integer,
  waiting_seconds integer,
  interaction_seconds integer,
  disconnected_seconds integer,
  capture_seconds integer,
  rejoin_count integer not null default 0,
  incomplete_periods jsonb not null default '[]'::jsonb,
  last_seen_at timestamptz,
  finalised_at timestamptz,
  summary_id uuid references public.transcript_summaries (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (demo_id, ba_id, scheduled_start)
);
create index if not exists meet_sessions_ba_idx on public.meet_sessions (ba_id, scheduled_start desc);
create index if not exists meet_sessions_department_idx on public.meet_sessions (department_id, scheduled_start desc);
create index if not exists meet_sessions_open_idx on public.meet_sessions (last_seen_at) where finalised_at is null;
create index if not exists meet_sessions_summary_due_idx on public.meet_sessions (summary_after) where finalised_at is not null and summary_status <> 'GENERATED';

create table if not exists public.meet_session_events (
  session_id uuid not null references public.meet_sessions (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('JOINED', 'LEFT', 'PEER_JOINED', 'PEER_LEFT', 'PRESENCE_KNOWN', 'CONSENT', 'CONSENT_WITHDRAWN', 'CAPTURE_ON', 'CAPTURE_OFF', 'CAPTIONS_LOST', 'CAPTIONS_BACK', 'LANGUAGE', 'STOPPED')),
  at timestamptz not null,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and length(data::text) <= 1000),
  received_at timestamptz not null default now(),
  primary key (session_id, id)
);

create table if not exists public.meet_session_captions (
  session_id uuid not null references public.meet_sessions (id) on delete cascade,
  id uuid not null,
  seq integer not null check (seq >= 0),
  -- a caption grows while a person speaks: a later version replaces an earlier one, never the other way round
  version integer not null default 1,
  speaker text check (length(speaker) <= 160),
  speaker_id text check (length(speaker_id) <= 200),
  is_self boolean not null default false,
  text text not null check (length(text) between 1 and 20000),
  language text check (length(language) <= 40),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  received_at timestamptz not null default now(),
  primary key (session_id, id)
);
create index if not exists meet_session_captions_order_idx on public.meet_session_captions (session_id, started_at, seq);

alter table public.meet_devices enable row level security;
alter table public.meet_sessions enable row level security;
alter table public.meet_session_events enable row level security;
alter table public.meet_session_captions enable row level security;
revoke all on public.meet_devices, public.meet_sessions, public.meet_session_events, public.meet_session_captions from public, anon, authenticated;

-- how long a dropped meeting is waited for before it is closed (minutes); changed with: update public.meet_settings set reconnect_minutes = 10;
create table if not exists public.meet_settings (only_row boolean primary key default true check (only_row), reconnect_minutes integer not null default 5 check (reconnect_minutes between 1 and 60));
insert into public.meet_settings default values on conflict do nothing;
alter table public.meet_settings enable row level security;
revoke all on public.meet_settings from public, anon, authenticated;

-- ---- the extension's key

create or replace function public.meet_device_connect(p_key_hash text, p_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v public.meet_devices;
begin
  perform private.require_business_associate();
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'VALIDATION_ERROR: The key could not be made. Try again.' using errcode = 'P0001'; end if;
  -- at most five browsers a person: the ones not used for longest are signed out
  update public.meet_devices set revoked_at = now() where id in (
    select id from public.meet_devices where profile_id = me and revoked_at is null order by coalesce(last_used_at, created_at) desc offset 4);
  insert into public.meet_devices (profile_id, key_hash, label) values (me, p_key_hash, left(nullif(btrim(p_label), ''), 120)) returning * into v;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (me, 'MEET_ASSISTANT_CONNECTED', 'meet_device', v.id, '{}'::jsonb);
  return jsonb_build_object('deviceId', v.id, 'expiresAt', v.expires_at, 'profileId', me, 'name', (select p.full_name from public.profiles p where p.id = me));
end $$;
revoke all on function public.meet_device_connect(text, text) from public, anon;
grant execute on function public.meet_device_connect(text, text) to authenticated;

create or replace function public.meet_device_revoke()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  update public.meet_devices set revoked_at = now() where profile_id = private.my_id() and revoked_at is null;
  get diagnostics n = row_count;
  if n > 0 then insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (private.my_id(), 'MEET_ASSISTANT_DISCONNECTED', 'profile', private.my_id(), jsonb_build_object('browsers', n)); end if;
  return jsonb_build_object('revoked', n);
end $$;
revoke all on function public.meet_device_revoke() from public, anon;
grant execute on function public.meet_device_revoke() to authenticated;

/* The key's owner, for this one call: from here on every rule that asks "who is calling" sees them. */
create or replace function private.meet_act_as(p_key_hash text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v public.meet_devices;
begin
  if coalesce(p_key_hash, '') ~ '^[0-9a-f]{64}$' then
    select * into v from public.meet_devices where key_hash = p_key_hash and revoked_at is null and expires_at > now();
  end if;
  if v.id is null or not private.ba_eligible(v.profile_id) then
    raise exception 'FORBIDDEN: This browser is not connected to the CRM any more. Open the CRM and sign in as a Business Associate.' using errcode = '42501';
  end if;
  if v.last_used_at is null or v.last_used_at < now() - interval '1 hour' then update public.meet_devices set last_used_at = now() where id = v.id; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v.profile_id, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
  return v.profile_id;
end $$;
revoke all on function private.meet_act_as(text) from public, anon, authenticated;

create or replace function private.meet_code(p_link text)
returns text language sql immutable set search_path = '' as $$ select lower(substring(p_link from '(?i)^https://meet\.google\.com/([a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4})(?:[/?#]|$)')) $$;
revoke all on function private.meet_code(text) from public, anon, authenticated;

-- the caller's demos the extension may work on: from two days ago (one still open) to two weeks ahead. Their Meet codes are compared in the browser,
-- so the code of a personal meeting never leaves it
create or replace function public.meet_ext_appointments(p_key_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.meet_act_as(p_key_hash);
begin
  return jsonb_build_object('associate', jsonb_build_object('id', me, 'name', (select p.full_name from public.profiles p where p.id = me)),
    'reconnectMinutes', (select s.reconnect_minutes from public.meet_settings s),
    'demos', coalesce((select jsonb_agg(jsonb_build_object('demoId', x.id, 'code', x.code, 'clientName', x.client, 'businessName', x.business, 'language', x.language,
        'startsAt', x.starts_at, 'endsAt', x.ends_at, 'joinedFromCrmAt', x.asked) order by abs(extract(epoch from x.starts_at - now())))
      from (select d.id, private.meet_code(coalesce(d.meeting_link, m.meet_link)) as code, l.name as client, l.company as business, coalesce(d.language, l.language) as language, d.starts_at, d.ends_at,
                   (select s.created_at from public.meet_sessions s where s.demo_id = d.id and s.ba_id = me and s.scheduled_start = d.starts_at and s.joined_at is null) as asked
              from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
              left join public.meetings m on m.source_type = 'ba_demo' and m.source_id = d.id
             where d.assigned_to = me and d.mode = 'ONLINE' and d.starts_at between now() - interval '2 days' and now() + interval '14 days'
               and (d.status in ('SCHEDULED', 'RESCHEDULED') or d.ended_at > now() - interval '3 hours')) x where x.code is not null), '[]'::jsonb));
end $$;
revoke all on function public.meet_ext_appointments(text) from public, anon, authenticated;
grant execute on function public.meet_ext_appointments(text) to service_role;

/* The session of the caller's demo: made once, found again on every reconnection. The demo, its Business Associate and its Meet code are all checked. */
create or replace function private.meet_session_open(p_demo uuid, p_code text)
returns public.meet_sessions language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  d public.ba_demos;
  c public.ba_contacts;
  l public.customers;
  m public.meetings;
  s public.meet_sessions;
begin
  select * into d from public.ba_demos where id = p_demo and assigned_to = me;
  if d.id is null then raise exception 'NOT_FOUND: This demo is not booked with you any more.' using errcode = 'P0002'; end if;
  if d.status not in ('SCHEDULED', 'RESCHEDULED') and coalesce(d.ended_at, '-infinity') < now() - interval '3 hours' then raise exception 'CONFLICT: This demo is %.', lower(d.status) using errcode = 'P0001'; end if;
  select * into m from public.meetings where source_type = 'ba_demo' and source_id = d.id;
  if p_code is null or p_code is distinct from private.meet_code(coalesce(d.meeting_link, m.meet_link)) then
    raise exception 'CONFLICT: This Google Meet is not the one of the demo. Open it with Join Google Meet in the CRM.' using errcode = 'P0001';
  end if;
  select * into c from public.ba_contacts where id = d.contact_id;
  select * into l from public.customers where id = c.lead_id;
  insert into public.meet_sessions (demo_id, ba_id, meeting_id, google_event_id, meeting_code, lead_id, department_id, booked_by, booked_via, client_name, business_name, scheduled_start, scheduled_end, preferred_language)
  values (d.id, me, m.id, m.google_event_id, p_code, l.id, c.department_id, coalesce(d.booked_by, d.created_by), d.booked_via, left(l.name, 160), left(l.company, 200), d.starts_at, d.ends_at, coalesce(d.language, l.language))
  on conflict (demo_id, ba_id, scheduled_start) do update set meeting_code = excluded.meeting_code, meeting_id = excluded.meeting_id, google_event_id = excluded.google_event_id, updated_at = now()
  returning * into s;
  return s;
end $$;
revoke all on function private.meet_session_open(uuid, text) from public, anon, authenticated;

-- "Join Google Meet" in the CRM: the appointment is noted before the Meet opens, so the extension knows which one was meant
create or replace function public.meet_join_prepare(p_demo uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
begin
  perform private.require_business_associate();
  s := private.meet_session_open(p_demo, (select private.meet_code(coalesce(d.meeting_link, m.meet_link)) from public.ba_demos d left join public.meetings m on m.source_type = 'ba_demo' and m.source_id = d.id where d.id = p_demo and d.assigned_to = private.my_id()));
  return jsonb_build_object('sessionId', s.id, 'demoId', s.demo_id, 'code', s.meeting_code);
end $$;
revoke all on function public.meet_join_prepare(uuid) from public, anon;
grant execute on function public.meet_join_prepare(uuid) to authenticated;

-- the person is in the meeting
create or replace function public.meet_ext_start(p_key_hash text, p_demo uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
begin
  perform private.meet_act_as(p_key_hash);
  s := private.meet_session_open(p_demo, p_code);
  update public.meet_sessions set last_seen_at = now(), joined_at = coalesce(joined_at, now()), updated_at = now(),
         -- back in a meeting that was closed: the same record goes on
         finalised_at = null, ended_at = null, end_reason = null, meeting_status = case when client_joined_at is null then 'WAITING' else 'IN_PROGRESS' end
   where id = s.id returning * into s;
  if exists (select 1 from public.ba_demos d where d.id = s.demo_id and d.started_at is null and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at < now() + interval '1 hour') then
    perform public.demo_start(s.demo_id);
  end if;
  return jsonb_build_object('sessionId', s.id, 'nextSeq', (select coalesce(max(x.seq) + 1, 0) from public.meet_session_captions x where x.session_id = s.id), 'consentAt', s.consent_at,
    'language', s.caption_language, 'preferredLanguage', s.preferred_language, 'clientName', s.client_name, 'businessName', s.business_name);
end $$;
revoke all on function public.meet_ext_start(text, uuid, text) from public, anon, authenticated;
grant execute on function public.meet_ext_start(text, uuid, text) to service_role;

create or replace function private.meet_session_own(p_id uuid)
returns public.meet_sessions language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
begin
  select * into s from public.meet_sessions where id = p_id and ba_id = private.my_id() for update;
  if s.id is null then raise exception 'NOT_FOUND: Meeting not found.' using errcode = 'P0002'; end if;
  return s;
end $$;
revoke all on function private.meet_session_own(uuid) from public, anon, authenticated;

-- a batch of what happened and what was said. Everything carries the id the browser gave it: the same batch sent again changes nothing
create or replace function public.meet_ext_sync(p_key_hash text, p_session uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
  -- the browser's clock may be wrong: its times are moved to ours
  v_shift interval := now() - coalesce((p ->> 'sentAt')::timestamptz, now());
  v_consent timestamptz;
  v_withdrawn timestamptz;
begin
  perform private.meet_act_as(p_key_hash);
  s := private.meet_session_own(p_session);
  if abs(extract(epoch from v_shift)) < 30 then v_shift := interval '0'; end if;
  if jsonb_array_length(coalesce(p -> 'events', '[]'::jsonb)) > 200 or jsonb_array_length(coalesce(p -> 'captions', '[]'::jsonb)) > 200 then
    raise exception 'VALIDATION_ERROR: Send at most 200 at a time.' using errcode = 'P0001';
  end if;
  insert into public.meet_session_events (session_id, id, kind, at, data)
  select s.id, (e ->> 'id')::uuid, e ->> 'kind', least((e ->> 'at')::timestamptz + v_shift, now()), coalesce(e -> 'data', '{}'::jsonb) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) e
  on conflict do nothing;
  select max(at) filter (where kind = 'CONSENT'), max(at) filter (where kind = 'CONSENT_WITHDRAWN') into v_consent, v_withdrawn from public.meet_session_events where session_id = s.id;
  if jsonb_array_length(coalesce(p -> 'captions', '[]'::jsonb)) > 0 then
    if v_consent is null then raise exception 'FORBIDDEN: Nothing is kept before the participants agreed to it.' using errcode = '42501'; end if;
    if (select count(*) from public.meet_session_captions x where x.session_id = s.id) > 20000 then raise exception 'VALIDATION_ERROR: This meeting has reached the largest transcript the CRM keeps.' using errcode = 'P0001'; end if;
    insert into public.meet_session_captions as k (session_id, id, seq, version, speaker, speaker_id, is_self, text, language, started_at, ended_at)
    select distinct on (c ->> 'id') s.id, (c ->> 'id')::uuid, (c ->> 'seq')::integer, (c ->> 'version')::integer, nullif(c ->> 'speaker', ''), nullif(c ->> 'speakerId', ''), coalesce((c ->> 'self')::boolean, false),
           c ->> 'text', nullif(c ->> 'language', ''), least((c ->> 'startedAt')::timestamptz + v_shift, now()), least(greatest((c ->> 'endedAt')::timestamptz, (c ->> 'startedAt')::timestamptz) + v_shift, now())
      from jsonb_array_elements(p -> 'captions') c
     -- said after the permission was withdrawn: not kept, whatever the browser sends
     where v_withdrawn is null or v_withdrawn < v_consent or (c ->> 'startedAt')::timestamptz + v_shift <= v_withdrawn
     order by c ->> 'id', (c ->> 'version')::integer desc
    on conflict (session_id, id) do update set text = excluded.text, version = excluded.version, ended_at = excluded.ended_at, speaker = coalesce(excluded.speaker, k.speaker)
     where excluded.version > k.version;
  end if;
  update public.meet_sessions set last_seen_at = greatest(last_seen_at, least(coalesce((p ->> 'seenAt')::timestamptz, (p ->> 'sentAt')::timestamptz, now()) + v_shift, now())),
         consent_at = coalesce(consent_at, v_consent), consent_withdrawn_at = case when v_withdrawn > v_consent then v_withdrawn end,
         client_joined_at = coalesce(client_joined_at, (select min(e.at) from public.meet_session_events e where e.session_id = s.id and e.kind = 'PEER_JOINED')),
         caption_language = coalesce(nullif(p ->> 'language', ''), caption_language),
         transcript_status = case when finalised_at is not null then transcript_status else coalesce(nullif(p ->> 'transcriptStatus', ''), transcript_status) end, updated_at = now()
   where id = s.id returning * into s;
  if s.finalised_at is null then
    update public.meet_sessions set meeting_status = case when coalesce((p ->> 'connected')::boolean, true) then case when s.client_joined_at is null then 'WAITING' else 'IN_PROGRESS' end else 'INTERRUPTED' end
     where id = s.id returning * into s;
  end if;
  return jsonb_build_object('sessionId', s.id, 'meetingStatus', s.meeting_status, 'finalised', s.finalised_at is not null, 'summaryStatus', s.summary_status);
end $$;
revoke all on function public.meet_ext_sync(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.meet_ext_sync(text, uuid, jsonb) to service_role;

/* Everything a session is worked out from (the times and the cleaned transcript are made by the server, shared/meetAssistant). */
create or replace function private.meet_session_material(s public.meet_sessions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('sessionId', s.id, 'clientName', s.client_name, 'businessName', s.business_name, 'associateName', (select p.full_name from public.profiles p where p.id = s.ba_id),
    'language', coalesce(s.caption_language, s.preferred_language), 'preferredLanguage', s.preferred_language, 'lastSeenAt', s.last_seen_at, 'joinedAt', s.joined_at, 'consentAt', s.consent_at, 'summaryId', s.summary_id, 'finalised', s.finalised_at is not null,
    'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.at, 'data', e.data) order by e.at, e.received_at) from public.meet_session_events e where e.session_id = s.id), '[]'::jsonb),
    'captions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'seq', x.seq, 'speaker', x.speaker, 'self', x.is_self, 'text', x.text, 'language', x.language, 'startedAt', x.started_at, 'endedAt', x.ended_at)
                                 order by x.started_at, x.seq) from public.meet_session_captions x where x.session_id = s.id), '[]'::jsonb))
$$;
revoke all on function private.meet_session_material(public.meet_sessions) from public, anon, authenticated;

create or replace function public.meet_ext_material(p_key_hash text, p_session uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.meet_act_as(p_key_hash);
  return private.meet_session_material(private.meet_session_own(p_session));
end $$;
revoke all on function public.meet_ext_material(text, uuid) from public, anon, authenticated;
grant execute on function public.meet_ext_material(text, uuid) to service_role;

create or replace function private.tg_transcript_summaries_keep()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- (20270624000100) one exception: a meeting that went on after it was closed has a longer transcript. Every caption stays as it was captured
  if (new.transcript is distinct from old.transcript and not (old.source = 'EXTENSION' and coalesce(current_setting('crm.meet_transcript', true), '') = old.id::text)) or new.ba_id is distinct from old.ba_id then
    raise exception 'CONFLICT: The original transcript cannot be changed.' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $$;

/* The end of a meeting, or of its transcription (p.final = false). p: what the server worked out of the material. Once more changes nothing. */
create or replace function private.meet_session_finish(p_session uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
  t public.transcript_summaries;
  v_final boolean := coalesce((p ->> 'final')::boolean, true);
  v_text text := nullif(p ->> 'transcript', '');
  v_summary text := nullif(btrim(coalesce(p #>> '{generated,summary}', '')), '');
  v_start timestamptz := (p ->> 'joinedAt')::timestamptz;
  v_end timestamptz := (p ->> 'endedAt')::timestamptz;
  v_minutes integer;
begin
  select * into s from public.meet_sessions where id = p_session for update;
  if s.id is null then raise exception 'NOT_FOUND: Meeting not found.' using errcode = 'P0002'; end if;
  v_minutes := least(1440, greatest(1, round(coalesce((p ->> 'connectedSeconds')::numeric, 0) / 60)))::integer;
  if v_text is not null and p -> 'generated' is not null and jsonb_typeof(p -> 'generated') = 'object' then
    select * into t from public.transcript_summaries where id = s.summary_id for update;
    if t.id is null then
      insert into public.transcript_summaries (ba_id, demo_id, meeting_id, lead_id, source, client_name, business_name, meeting_at, actual_start, actual_end, duration_minutes, language, transcript,
        generated_summary, generated_details, engine_version, processing_status, request_id)
      values (s.ba_id, s.demo_id, s.meeting_id, s.lead_id, 'EXTENSION', s.client_name, s.business_name, coalesce(v_start, s.scheduled_start), v_start, v_end, v_minutes, coalesce(nullif(p ->> 'summaryLanguage', ''), 'AUTO'), v_text,
        v_summary, coalesce(p #> '{generated,details}', '{}'::jsonb), p #>> '{generated,engineVersion}', case when v_summary is null then 'INSUFFICIENT' else 'COMPLETED' end, s.id)
      on conflict (ba_id, request_id) do update set updated_at = now() returning * into t;
      insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata) values (s.ba_id, 'TRANSCRIPT_SUMMARY_SAVED', 'transcript_summary', t.id, jsonb_build_object('engine', t.engine_version, 'source', 'EXTENSION', 'session', s.id));
    elsif t.transcript is distinct from v_text then
      perform set_config('crm.meet_transcript', t.id::text, true);
      update public.transcript_summaries set transcript = v_text, generated_summary = v_summary, generated_details = coalesce(p #> '{generated,details}', '{}'::jsonb), engine_version = p #>> '{generated,engineVersion}',
             generated_at = now(), processing_status = case when v_summary is null then 'INSUFFICIENT' else 'COMPLETED' end, review_status = 'DRAFT', reviewed_at = null, reviewed_by = null,
             actual_start = v_start, actual_end = v_end, duration_minutes = v_minutes where id = t.id;
      perform set_config('crm.meet_transcript', '', true);
    else
      update public.transcript_summaries set actual_start = v_start, actual_end = v_end, duration_minutes = v_minutes where id = t.id;
    end if;
  end if;
  update public.meet_sessions set
      summary_id = coalesce(t.id, summary_id),
      summary_status = case when t.id is not null then 'GENERATED' when v_text is null then 'PENDING' else 'FAILED' end,
      summary_error = case when t.id is null and v_text is not null then left(coalesce(p ->> 'error', 'The summary could not be written.'), 300) end,
      summary_attempts = case when t.id is null and v_text is not null then summary_attempts + 1 else 0 end,
      summary_after = case when t.id is null and v_text is not null and summary_attempts < 5 then now() + interval '10 minutes' end,
      joined_at = coalesce(v_start, joined_at), client_joined_at = coalesce((p ->> 'clientJoinedAt')::timestamptz, client_joined_at),
      connected_seconds = (p ->> 'connectedSeconds')::integer, waiting_seconds = (p ->> 'waitingSeconds')::integer, interaction_seconds = (p ->> 'interactionSeconds')::integer,
      disconnected_seconds = (p ->> 'disconnectedSeconds')::integer, capture_seconds = (p ->> 'captureSeconds')::integer, rejoin_count = coalesce((p ->> 'rejoins')::integer, 0),
      incomplete_periods = coalesce(p -> 'incomplete', '[]'::jsonb),
      transcript_status = case when v_text is null then case when consent_at is null then 'NOT_STARTED' else 'PARTIAL' end when jsonb_array_length(coalesce(p -> 'incomplete', '[]'::jsonb)) > 0 then 'PARTIAL' else 'SYNCHRONISED' end,
      ended_at = case when v_final then v_end else ended_at end, end_reason = case when v_final then left(p ->> 'reason', 40) else end_reason end,
      finalised_at = case when v_final then coalesce(finalised_at, now()) else finalised_at end,
      -- nobody else came, and that could be seen: missed. A transcript that failed never makes a meeting missed
      meeting_status = case when not v_final then meeting_status when (p ->> 'presenceKnown')::boolean and (p ->> 'clientJoinedAt') is null and v_text is null then 'MISSED' else 'COMPLETED' end,
      updated_at = now()
   where id = s.id returning * into s;
  return jsonb_build_object('sessionId', s.id, 'meetingStatus', s.meeting_status, 'transcriptStatus', s.transcript_status, 'summaryStatus', s.summary_status, 'summaryId', s.summary_id, 'connectedSeconds', s.connected_seconds);
end $$;
revoke all on function private.meet_session_finish(uuid, jsonb) from public, anon, authenticated;

create or replace function public.meet_ext_finish(p_key_hash text, p_session uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.meet_act_as(p_key_hash);
  perform private.meet_session_own(p_session);
  return private.meet_session_finish(p_session, p);
end $$;
revoke all on function public.meet_ext_finish(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.meet_ext_finish(text, uuid, jsonb) to service_role;

-- every five minutes: meetings that broke off and did not come back within the reconnection time, and summaries that failed
create or replace function public.meet_sessions_claim(p_limit integer default 5)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  with due as (
    select s.id from public.meet_sessions s
     where (s.finalised_at is null and s.joined_at is not null and s.last_seen_at < now() - make_interval(mins => (select x.reconnect_minutes from public.meet_settings x)) and coalesce(s.summary_after, '-infinity') < now())
        or (s.finalised_at is not null and s.summary_status = 'FAILED' and s.summary_after < now())
     order by s.last_seen_at limit greatest(1, least(coalesce(p_limit, 5), 25)) for update skip locked),
  taken as (update public.meet_sessions s set summary_after = now() + interval '10 minutes' from due where s.id = due.id returning s.*)
  select coalesce(jsonb_agg(private.meet_session_material(t::public.meet_sessions) || jsonb_build_object('reason', coalesce(t.end_reason, 'CONNECTION_LOST'))), '[]'::jsonb) into v from taken t;
  return v;
end $$;
revoke all on function public.meet_sessions_claim(integer) from public, anon, authenticated;
grant execute on function public.meet_sessions_claim(integer) to service_role;

create or replace function public.meet_sessions_finish(p_session uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- the meeting came back while it was being closed: nothing is closed
  if exists (select 1 from public.meet_sessions s where s.id = p_session and s.finalised_at is null and s.last_seen_at > (p ->> 'lastSeenAt')::timestamptz) then return jsonb_build_object('skipped', true); end if;
  return private.meet_session_finish(p_session, p);
end $$;
revoke all on function public.meet_sessions_finish(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.meet_sessions_finish(uuid, jsonb) to service_role;

-- "Retry" in the CRM: the person's own session, worked out again by the server
create or replace function public.meet_session_material(p_session uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_business_associate();
  return private.meet_session_material(private.meet_session_own(p_session));
end $$;
revoke all on function public.meet_session_material(uuid) from public, anon;
grant execute on function public.meet_session_material(uuid) to authenticated;

-- ---- Meeting Activity: every online demo of the person, with or without the extension

create or replace function private.meet_activity(p_ba uuid, p_from timestamptz, p_to timestamptz)
returns table (demo_id uuid, session_id uuid, summary_id uuid, client text, business text, scheduled_start timestamptz, scheduled_end timestamptz, joined_at timestamptz, ended_at timestamptz,
  seconds integer, language text, meeting_status text, transcript_status text, summary_status text, review_status text)
language sql stable security definer set search_path = '' as $$
  with own as (
    select d.id as demo, d.starts_at, d.ends_at, d.status, d.started_at, d.ended_at, d.no_show, coalesce(d.language, l.language) as lang, l.name, l.company, s as s
      from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
      left join public.meet_sessions s on s.demo_id = d.id and s.ba_id = p_ba and s.scheduled_start = d.starts_at
     where d.assigned_to = p_ba and d.mode = 'ONLINE' and d.starts_at >= p_from and d.starts_at < p_to
    union all
    -- meetings held at an earlier time of a moved demo, or before it went to somebody else
    select d.id, s.scheduled_start, s.scheduled_end, 'MOVED', null, null, null, s.preferred_language, s.client_name, s.business_name, s
      from public.meet_sessions s join public.ba_demos d on d.id = s.demo_id
     where s.ba_id = p_ba and s.scheduled_start >= p_from and s.scheduled_start < p_to and s.joined_at is not null and (d.assigned_to <> p_ba or d.starts_at <> s.scheduled_start)
  )
  select o.demo, (o.s).id, t.id, o.name, o.company, o.starts_at, o.ends_at, coalesce((o.s).joined_at, o.started_at), coalesce((o.s).ended_at, o.ended_at),
    coalesce((o.s).connected_seconds, case when (o.s).joined_at is null and o.started_at is not null and o.ended_at > o.started_at then extract(epoch from o.ended_at - o.started_at)::integer end),
    coalesce((o.s).caption_language, o.lang),
    case when (o.s).joined_at is not null then (o.s).meeting_status when o.status = 'COMPLETED' then 'COMPLETED' when o.status = 'CANCELLED' then 'CANCELLED' when o.no_show is not null then 'MISSED'
         when o.started_at is not null then 'IN_PROGRESS' when o.ends_at < now() then 'MISSED' when (o.s).created_at > now() - interval '15 minutes' then 'JOINING' when o.status = 'RESCHEDULED' then 'RESCHEDULED' else 'SCHEDULED' end,
    coalesce((o.s).transcript_status, case when t.id is not null then 'SYNCHRONISED' else 'NOT_STARTED' end),
    case when t.review_status = 'REVIEWED' then 'REVIEWED' when t.processing_status = 'INSUFFICIENT' and t.edited_summary is null then 'REVIEW_REQUIRED' when t.id is not null and (o.s).transcript_status = 'PARTIAL' then 'REVIEW_REQUIRED'
         when t.id is not null then 'GENERATED' else coalesce((o.s).summary_status, 'PENDING') end, t.review_status
  from own o left join lateral (
    select x.id, x.review_status, x.processing_status, x.edited_summary from public.transcript_summaries x where x.ba_id = p_ba and x.demo_id = o.demo and ((o.s).summary_id = x.id or ((o.s).summary_id is null and x.source = 'MANUAL'))
     order by x.created_at desc limit 1) t on true
$$;
revoke all on function private.meet_activity(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- p: from, to (days, both included, in India time), client, business, meetingStatus, summaryStatus, language, page, pageSize
create or replace function public.meet_activity_list(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date := coalesce((p ->> 'from')::date, v_today);
  v_to date := coalesce((p ->> 'to')::date, v_today);
  v_size integer := greatest(1, least(coalesce((p ->> 'pageSize')::integer, 20), 50));
  v_page integer := greatest(1, coalesce((p ->> 'page')::integer, 1));
  v_client text := lower(nullif(btrim(p ->> 'client'), ''));
  v_business text := lower(nullif(btrim(p ->> 'business'), ''));
begin
  perform private.require_business_associate();
  if v_to < v_from or v_to - v_from > 366 then raise exception 'VALIDATION_ERROR: Choose a period of at most one year.' using errcode = 'P0001'; end if;
  return (
    with a as (select * from private.meet_activity(me, v_from::timestamp at time zone 'Asia/Kolkata', (v_to + 1)::timestamp at time zone 'Asia/Kolkata')),
    f as (select * from a where (v_client is null or position(v_client in lower(coalesce(a.client, ''))) > 0) and (v_business is null or position(v_business in lower(coalesce(a.business, ''))) > 0)
            and (p ->> 'meetingStatus' is null or a.meeting_status = p ->> 'meetingStatus') and (p ->> 'summaryStatus' is null or a.summary_status = p ->> 'summaryStatus') and (p ->> 'language' is null or a.language = p ->> 'language'))
    select jsonb_build_object('from', v_from, 'to', v_to, 'page', v_page, 'pageSize', v_size, 'total', (select count(*) from f),
      'connected', exists (select 1 from public.meet_devices x where x.profile_id = me and x.revoked_at is null and x.expires_at > now()),
      'cards', jsonb_build_object(
        'scheduledToday', (select count(*) from public.ba_demos d where d.assigned_to = me and d.mode = 'ONLINE' and d.status <> 'CANCELLED' and (d.starts_at at time zone 'Asia/Kolkata')::date = v_today),
        'completed', (select count(*) from f where meeting_status = 'COMPLETED'), 'missed', (select count(*) from f where meeting_status = 'MISSED'),
        'totalSeconds', (select coalesce(sum(seconds), 0) from f where meeting_status = 'COMPLETED'), 'averageSeconds', (select round(avg(seconds)) from f where meeting_status = 'COMPLETED' and seconds is not null),
        'pendingSummaries', (select count(*) from f where meeting_status = 'COMPLETED' and session_id is not null and summary_status in ('PENDING', 'GENERATING', 'FAILED'))),
      'items', coalesce((select jsonb_agg(jsonb_build_object('demoId', x.demo_id, 'sessionId', x.session_id, 'summaryId', x.summary_id, 'clientName', x.client, 'businessName', x.business, 'scheduledStart', x.scheduled_start,
          'scheduledEnd', x.scheduled_end, 'joinedAt', x.joined_at, 'endedAt', x.ended_at, 'seconds', x.seconds, 'language', x.language, 'meetingStatus', x.meeting_status, 'transcriptStatus', x.transcript_status,
          'summaryStatus', x.summary_status) order by x.scheduled_start desc, x.demo_id) from (select * from f order by f.scheduled_start desc, f.demo_id offset (v_page - 1) * v_size limit v_size) x), '[]'::jsonb)));
end $$;
revoke all on function public.meet_activity_list(jsonb) from public, anon;
grant execute on function public.meet_activity_list(jsonb) to authenticated;

create or replace function public.meet_session_get(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.meet_sessions;
begin
  perform private.require_business_associate();
  select * into s from public.meet_sessions where id = p_session and ba_id = private.my_id();
  if s.id is null then raise exception 'NOT_FOUND: Meeting not found.' using errcode = 'P0002'; end if;
  return private.meet_session_material(s) || jsonb_build_object('demoId', s.demo_id, 'scheduledStart', s.scheduled_start, 'scheduledEnd', s.scheduled_end, 'endedAt', s.ended_at, 'endReason', s.end_reason,
    'clientJoinedAt', s.client_joined_at, 'connectedSeconds', s.connected_seconds, 'waitingSeconds', s.waiting_seconds, 'interactionSeconds', s.interaction_seconds, 'disconnectedSeconds', s.disconnected_seconds,
    'captureSeconds', s.capture_seconds, 'rejoins', s.rejoin_count, 'incomplete', s.incomplete_periods, 'consentWithdrawnAt', s.consent_withdrawn_at, 'meetingStatus', s.meeting_status, 'transcriptStatus', s.transcript_status,
    'summaryStatus', s.summary_status, 'summaryError', s.summary_error,
    'nextFollowUp', (select c.next_follow_up from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where d.id = s.demo_id and d.assigned_to = s.ba_id));
end $$;
revoke all on function public.meet_session_get(uuid) from public, anon;
grant execute on function public.meet_session_get(uuid) to authenticated;

notify pgrst, 'reload schema';

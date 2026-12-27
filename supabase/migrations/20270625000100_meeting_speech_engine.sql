-- =============================================================================
-- Amuwa Meeting Assistant, phase 2.1 (docs/MEETING_SPEECH.md): how a transcript was made, and meeting times that were measured. Run it after 20270624000100.
--
-- What:
--  * meet_session_engine: one row per meeting with how it was transcribed (Google Meet's captions or the extension's own speech engine), whether the microphone and the client were heard,
--    how much speech was found, and which periods are missing. Never a word of what was said, never sound;
--  * Meeting activity shows a duration only when the extension measured it. Before, a demo without the extension showed the time between Start Demo and End Demo (a call of a minute could read 55
--    minutes) and counted it in the totals. A finished meeting without a transcript says NOT_CAPTURED instead of waiting for a summary for ever.
--
-- Who: as in 20270624000100, a Business Associate and their own meetings only.
-- Safe to run twice. Deletes nothing. Before it is run everything of phase 2 works as before.
-- Way back: run the functions meet_activity and meet_activity_list of 20270624000100 again; drop table public.meet_session_engine and the functions public.meet_ext_engine, public.meet_engine_*.
-- =============================================================================

create table if not exists public.meet_session_engine (
  session_id uuid primary key references public.meet_sessions (id) on delete cascade,
  method text not null check (method in ('CAPTIONS', 'SPEECH')),
  model text check (length(model) <= 60),
  state text not null check (state in ('LISTENING', 'BEHIND', 'FINISHING', 'DONE')),
  mic text not null check (mic in ('ON', 'NOT_ALLOWED', 'UNAVAILABLE')),
  tab text not null check (tab in ('ON', 'LOST')),
  mic_speech_ms bigint not null default 0,
  tab_speech_ms bigint not null default 0,
  audio_ms bigint not null default 0,
  processed_ms bigint not null default 0,
  unclear integer not null default 0,
  echoes integer not null default 0,
  gaps jsonb not null default '[]'::jsonb check (jsonb_typeof(gaps) = 'array' and length(gaps::text) <= 40000),
  updated_at timestamptz not null default now()
);
alter table public.meet_session_engine enable row level security;
revoke all on public.meet_session_engine from public, anon, authenticated;

create or replace function private.meet_engine_row(p_session uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('method', e.method, 'model', e.model, 'state', e.state, 'mic', e.mic, 'tab', e.tab, 'micSpeechMs', e.mic_speech_ms, 'tabSpeechMs', e.tab_speech_ms, 'audioMs', e.audio_ms, 'processedMs', e.processed_ms,
    'unclear', e.unclear, 'echoes', e.echoes, 'gaps', e.gaps) from public.meet_session_engine e where e.session_id = p_session
$$;
revoke all on function private.meet_engine_row(uuid) from public, anon, authenticated;

create or replace function public.meet_ext_engine(p_key_hash text, p_session uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.meet_act_as(p_key_hash);
  perform private.meet_session_own(p_session);
  insert into public.meet_session_engine as e (session_id, method, model, state, mic, tab, mic_speech_ms, tab_speech_ms, audio_ms, processed_ms, unclear, echoes, gaps)
  values (p_session, p ->> 'method', p ->> 'model', p ->> 'state', p ->> 'mic', p ->> 'tab', (p ->> 'micSpeechMs')::bigint, (p ->> 'tabSpeechMs')::bigint, (p ->> 'audioMs')::bigint, (p ->> 'processedMs')::bigint, (p ->> 'unclear')::integer,
    (p ->> 'echoes')::integer, coalesce(p -> 'gaps', '[]'::jsonb))
  on conflict (session_id) do update set method = excluded.method, model = excluded.model, state = excluded.state, mic = excluded.mic, tab = excluded.tab, mic_speech_ms = excluded.mic_speech_ms, tab_speech_ms = excluded.tab_speech_ms,
    audio_ms = excluded.audio_ms, processed_ms = excluded.processed_ms, unclear = excluded.unclear, echoes = excluded.echoes, gaps = excluded.gaps, updated_at = now();
  return private.meet_engine_row(p_session);
end $$;
revoke all on function public.meet_ext_engine(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.meet_ext_engine(text, uuid, jsonb) to service_role;

-- for the server, which has checked the caller (or closes a meeting that broke off)
create or replace function public.meet_engine_read(p_session uuid)
returns jsonb language sql stable security definer set search_path = '' as $$ select private.meet_engine_row(p_session) $$;
revoke all on function public.meet_engine_read(uuid) from public, anon, authenticated;
grant execute on function public.meet_engine_read(uuid) to service_role;

-- the person's own meeting
create or replace function public.meet_engine_get(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_business_associate();
  if not exists (select 1 from public.meet_sessions s where s.id = p_session and s.ba_id = private.my_id()) then raise exception 'NOT_FOUND: Meeting not found.' using errcode = 'P0002'; end if;
  return private.meet_engine_row(p_session);
end $$;
revoke all on function public.meet_engine_get(uuid) from public, anon;
grant execute on function public.meet_engine_get(uuid) to authenticated;

-- Meeting activity: as in 20270624000100, with measured times only, NOT_CAPTURED, and the method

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
  select o.demo, (o.s).id, t.id, o.name, o.company, o.starts_at, o.ends_at, (o.s).joined_at, (o.s).ended_at,
    -- only what the extension measured: the time between Start Demo and End Demo is not the length of a meeting
    (o.s).connected_seconds,
    coalesce((o.s).caption_language, o.lang),
    case when (o.s).joined_at is not null then (o.s).meeting_status when o.status = 'COMPLETED' then 'COMPLETED' when o.status = 'CANCELLED' then 'CANCELLED' when o.no_show is not null then 'MISSED'
         when o.started_at is not null then 'IN_PROGRESS' when o.ends_at < now() then 'MISSED' when (o.s).created_at > now() - interval '15 minutes' then 'JOINING' when o.status = 'RESCHEDULED' then 'RESCHEDULED' else 'SCHEDULED' end,
    coalesce((o.s).transcript_status, case when t.id is not null then 'SYNCHRONISED' else 'NOT_STARTED' end),
    case when t.review_status = 'REVIEWED' then 'REVIEWED' when t.processing_status = 'INSUFFICIENT' and t.edited_summary is null then 'REVIEW_REQUIRED' when t.id is not null and (o.s).transcript_status = 'PARTIAL' then 'REVIEW_REQUIRED'
         when t.id is not null then 'GENERATED'
         -- over, and nothing was written down: no summary will come
         when coalesce((o.s).finalised_at is not null or (o.s).joined_at is null, true) and (o.status in ('COMPLETED', 'CANCELLED') or o.ends_at < now()) and coalesce((o.s).transcript_status, 'NOT_STARTED') = 'NOT_STARTED' then 'NOT_CAPTURED'
         else coalesce((o.s).summary_status, 'PENDING') end, t.review_status
  from own o left join lateral (
    select x.id, x.review_status, x.processing_status, x.edited_summary from public.transcript_summaries x where x.ba_id = p_ba and x.demo_id = o.demo and ((o.s).summary_id = x.id or ((o.s).summary_id is null and x.source = 'MANUAL'))
     order by x.created_at desc limit 1) t on true
$$;
revoke all on function private.meet_activity(uuid, timestamptz, timestamptz) from public, anon, authenticated;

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
        'completed', (select count(*) from f where meeting_status = 'COMPLETED'), 'missed', (select count(*) from f where meeting_status = 'MISSED'), 'measured', (select count(*) from f where meeting_status = 'COMPLETED' and seconds is not null),
        'totalSeconds', (select coalesce(sum(seconds), 0) from f where meeting_status = 'COMPLETED'), 'averageSeconds', (select round(avg(seconds)) from f where meeting_status = 'COMPLETED' and seconds is not null),
        'pendingSummaries', (select count(*) from f where meeting_status = 'COMPLETED' and session_id is not null and summary_status in ('PENDING', 'GENERATING', 'FAILED'))),
      'items', coalesce((select jsonb_agg(jsonb_build_object('demoId', x.demo_id, 'sessionId', x.session_id, 'summaryId', x.summary_id, 'clientName', x.client, 'businessName', x.business, 'scheduledStart', x.scheduled_start,
          'scheduledEnd', x.scheduled_end, 'joinedAt', x.joined_at, 'endedAt', x.ended_at, 'seconds', x.seconds, 'language', x.language, 'meetingStatus', x.meeting_status, 'transcriptStatus', x.transcript_status,
          'summaryStatus', x.summary_status, 'method', (select e.method from public.meet_session_engine e where e.session_id = x.session_id)) order by x.scheduled_start desc, x.demo_id) from (select * from f order by f.scheduled_start desc, f.demo_id offset (v_page - 1) * v_size limit v_size) x), '[]'::jsonb)));
end $$;
revoke all on function public.meet_activity_list(jsonb) from public, anon;
grant execute on function public.meet_activity_list(jsonb) to authenticated;

notify pgrst, 'reload schema';

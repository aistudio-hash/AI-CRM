-- =============================================================================
-- Demo Google Meet link on the presenting Business Associate's own Google Calendar (December 2026;
-- plan docs/superpowers/plans/2026-12-11-demo-meet-link-whatsapp.md, PR A).
--
-- Why: the Google event of a meeting goes on its organiser's calendar, private.mtg_organiser = coalesce(google_owner_id, created_by,
-- host_id) (20270113000100). A demo is created by whoever booked it, usually the Telecaller, so the demo (and its Meet link) went on the
-- Telecaller's calendar, or nowhere when the Telecaller had not connected Google. The Business Associate presents the demo and must own
-- the meeting (one click starts it, they admit the client).
--
-- What:
--  * for meetings mirrored from a BA demo (source_type 'ba_demo') the organiser is the host, the presenting BA: coalesce(google_owner_id,
--    host_id). Every other meeting is unchanged (creator, then host);
--  * when a demo moves to another BA (a re-match, a reassignment) the event leaves the old BA's calendar: it is queued in
--    meeting_stale_events (the worker deletes it quietly, sendUpdates=none) and the meeting is sent to the new BA's calendar, which makes a
--    new Meet link. A link typed by hand (mode ONLINE_LINK) is kept;
--  * future scheduled demos already on someone else's calendar (the Telecaller who booked them) are moved the same way, once.
--
-- Safe to run twice. Adds one table and replaces four functions; deletes nothing. Before it is run nothing changes; the code reads the new
-- worker functions only when they exist.
-- =============================================================================

create table if not exists public.meeting_stale_events (
  id bigserial primary key,
  meeting_id uuid references public.meetings (id) on delete set null,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  calendar_id text not null check (length(calendar_id) <= 300),
  event_id text not null check (length(event_id) <= 1024),
  created_at timestamptz not null default now(),
  done_at timestamptz,
  attempts integer not null default 0,
  error text check (error is null or length(error) <= 500)
);
create unique index if not exists meeting_stale_events_key on public.meeting_stale_events (owner_id, calendar_id, event_id);
create index if not exists meeting_stale_events_waiting on public.meeting_stale_events (created_at) where done_at is null;
alter table public.meeting_stale_events enable row level security;
revoke all on public.meeting_stale_events from public, anon, authenticated;

-- whose Google Calendar holds (or will hold) the event: a demo's presenter; any other meeting its creator, then its host
create or replace function private.mtg_organiser(m public.meetings)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when m.source_type = 'ba_demo' then coalesce(m.google_owner_id, m.host_id)
              else coalesce(m.google_owner_id, m.created_by, m.host_id) end
$$;
revoke all on function private.mtg_organiser(public.meetings) from public, anon, authenticated;

-- the event of a demo that changed presenter leaves the previous calendar (deleted quietly by the worker), and the meeting is sent again
create or replace function private.mtg_demo_host_moved(new public.meetings, old public.meetings)
returns public.meetings language plpgsql security definer set search_path = '' as $$
begin
  if new.source_type = 'ba_demo' and new.host_id is distinct from old.host_id and old.google_event_id is not null
     and old.google_owner_id is not null and old.google_owner_id is distinct from new.host_id then
    insert into public.meeting_stale_events (meeting_id, owner_id, calendar_id, event_id)
    values (old.id, old.google_owner_id, coalesce(old.google_calendar_id, 'primary'), old.google_event_id)
    on conflict do nothing;
    new.google_event_id := null;
    new.google_calendar_id := null;
    new.google_owner_id := null;
    -- the generated link belonged to the old event; a link typed by hand stays
    if new.mode <> 'ONLINE_LINK' then
      new.meet_link := null;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.mtg_demo_host_moved(public.meetings, public.meetings) from public, anon, authenticated;

create or replace function private.tg_meetings_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.google_sync_status := case when private.mtg_connected(private.mtg_organiser(new)) then 'PENDING' else 'NOT_CONNECTED' end;
    new.google_sync_after := now();
    return new;
  end if;
  -- (20270429000100) a demo given to another Business Associate: its event moves to the new presenter's calendar
  new := private.mtg_demo_host_moved(new, old);
  if (new.title, new.description, new.starts_at, new.ends_at, new.status, new.mode, new.location, new.host_id, new.timezone)
     is distinct from (old.title, old.description, old.starts_at, old.ends_at, old.status, old.mode, old.location, old.host_id, old.timezone)
     or new.version is distinct from old.version then
    new.updated_at := now();
    if new.google_sync_status is not distinct from old.google_sync_status then
      new.google_sync_status := case when private.mtg_connected(private.mtg_organiser(new)) then 'PENDING' else 'NOT_CONNECTED' end;
      new.google_sync_attempts := 0;
      new.google_sync_after := now();
      new.google_sync_error := null;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.tg_meetings_touch() from public, anon, authenticated;

-- a (re)connected calendar: the meetings it organises are sent to Google (the organiser written out: no function call per row)
create or replace function public.mtg_connection_saved(p_profile uuid)
returns void language sql security definer set search_path = '' as $$
  update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
   where case when m.source_type = 'ba_demo' then coalesce(m.google_owner_id, m.host_id)
              else coalesce(m.google_owner_id, m.created_by, m.host_id) end = p_profile
     and m.google_sync_status in ('NOT_CONNECTED', 'FAILED') and m.ends_at > now()
     and m.status in ('SCHEDULED', 'CANCELLED', 'DECLINED')
$$;
revoke all on function public.mtg_connection_saved(uuid) from public, anon, authenticated;
grant execute on function public.mtg_connection_saved(uuid) to service_role;

-- the worker: old events to delete from a calendar (service role only)
create or replace function public.mtg_stale_claim(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  with c as (
    select s.id from public.meeting_stale_events s
     where s.done_at is null and s.attempts < 5
     order by s.created_at
     limit greatest(1, least(coalesce(p_limit, 20), 100))
     for update skip locked
  ), u as (
    update public.meeting_stale_events s set attempts = s.attempts + 1 from c where s.id = c.id
    returning s.id, s.owner_id, s.calendar_id, s.event_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'ownerId', u.owner_id, 'calendarId', u.calendar_id, 'eventId', u.event_id)), '[]'::jsonb)
    into v from u;
  return v;
end $$;
revoke all on function public.mtg_stale_claim(integer) from public, anon, authenticated;
grant execute on function public.mtg_stale_claim(integer) to service_role;

create or replace function public.mtg_stale_done(p_id bigint, p_ok boolean, p_error text default null)
returns void language sql security definer set search_path = '' as $$
  update public.meeting_stale_events
     set done_at = case when p_ok or attempts >= 5 then now() end,
         error = case when p_ok then null else left(coalesce(p_error, 'Google Calendar refused the deletion.'), 500) end
   where id = p_id and done_at is null
$$;
revoke all on function public.mtg_stale_done(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.mtg_stale_done(bigint, boolean, text) to service_role;

-- ---------------------------------------------------------------------------
-- The demo's client is no longer a Google guest (the worker leaves them out of the event), so the CRM e-mails them itself: confirmed,
-- new time, cancelled, another Business Associate. Only the client (the guests outside the company), never the colleagues: they have
-- their notifications. A client without an e-mail address gets none (WhatsApp, PR B); the demo is saved either way.
-- ---------------------------------------------------------------------------
create or replace function private.mtg_mail_client(m public.meetings, p_kind text)
returns void language sql security definer set search_path = '' as $$
  insert into public.meeting_mail_outbox (meeting_id, to_email, to_name, kind, meeting_version, send_after)
  select m.id, lower(a.email), a.name, p_kind, m.version, now()
    from public.meeting_attendees a
   where a.meeting_id = m.id and a.profile_id is null and a.email is not null
  on conflict do nothing
$$;
revoke all on function private.mtg_mail_client(public.meetings, text) from public, anon, authenticated;

create or replace function private.mtg_mirror_ba_demo(new public.ba_demos)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c record;
  v_prev public.meetings;
  m public.meetings;
  v_kind text;
begin
  select coalesce(nullif(btrim(cu.email), ''), ba.profile ->> 'email') as email, coalesce(cu.name, cu.company) as name, cu.phone, cu.id as customer_id
    into c from public.ba_contacts ba left join public.customers cu on cu.id = ba.lead_id where ba.id = new.contact_id;
  select * into v_prev from public.meetings where source_type = 'ba_demo' and source_id = new.id;
  perform private.mtg_mirror('ba_demo', new.id, 'DEMO', new.title, new.description, new.assigned_to, new.created_by, new.starts_at, new.ends_at,
    case new.mode when 'IN_PERSON' then 'IN_PERSON' else 'GOOGLE_MEET' end, new.location, new.meeting_link,
    case new.status when 'CANCELLED' then 'CANCELLED' when 'COMPLETED' then 'COMPLETED' else 'SCHEDULED' end,
    c.email, c.name, c.phone, null, c.customer_id);
  -- (20270429000100) the client's e-mail for this change (one per kind and meeting version: a repeat adds nothing)
  select * into m from public.meetings where source_type = 'ba_demo' and source_id = new.id;
  if m.id is null then
    return;
  end if;
  v_kind := case
    when v_prev.id is null then case when m.status = 'SCHEDULED' and m.starts_at > now() then 'CONFIRMED' end
    when m.status = 'CANCELLED' and v_prev.status <> 'CANCELLED' then case when m.starts_at > now() then 'CANCELLED' end
    when m.status <> 'SCHEDULED' or m.starts_at <= now() then null
    when v_prev.status <> 'SCHEDULED' then 'CONFIRMED'
    when m.starts_at is distinct from v_prev.starts_at then 'RESCHEDULED'
    when m.host_id is distinct from v_prev.host_id then 'HOST_CHANGED'
  end;
  if v_kind is not null then
    perform private.mtg_mail_client(m, v_kind);
  end if;
exception when others then
  -- the demo itself must never fail because of the calendar
  raise warning 'meeting mirror of demo % failed: %', new.id, sqlerrm;
end $$;
revoke all on function private.mtg_mirror_ba_demo(public.ba_demos) from public, anon, authenticated;

-- once: future scheduled demos already on another calendar than their presenter's (booked by a Telecaller) move to the presenter
do $$
declare
  m public.meetings;
begin
  for m in select * from public.meetings
            where source_type = 'ba_demo' and status = 'SCHEDULED' and starts_at > now()
              and google_event_id is not null and google_owner_id is not null and google_owner_id <> host_id
            for update loop
    insert into public.meeting_stale_events (meeting_id, owner_id, calendar_id, event_id)
    values (m.id, m.google_owner_id, coalesce(m.google_calendar_id, 'primary'), m.google_event_id)
    on conflict do nothing;
    update public.meetings set google_event_id = null, google_calendar_id = null, google_owner_id = null,
           meet_link = case when mode = 'ONLINE_LINK' then meet_link end,
           google_sync_status = case when private.mtg_connected(host_id) then 'PENDING' else 'NOT_CONNECTED' end,
           google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
     where id = m.id;
  end loop;
  -- demos that waited for a creator who never connected Google: their presenter may be connected
  update public.meetings set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
   where source_type = 'ba_demo' and status = 'SCHEDULED' and starts_at > now() and google_sync_status = 'NOT_CONNECTED'
     and google_event_id is null and private.mtg_connected(host_id);
end $$;

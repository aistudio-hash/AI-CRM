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
--  * a demo whose event is already on someone else's calendar (booked by a Telecaller before this migration; the client is a Google guest
--    there) stays where it is and Google keeps telling its client, as before, until its presenter changes. Moving it would delete the
--    client's calendar entry without a word;
--  * an event created on the old presenter's calendar while the presenter changed (a sync in flight) is cleaned up the same way.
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
alter table public.meeting_stale_events add column if not exists last_tried_at timestamptz;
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
       -- a failed deletion is tried again after 5, 10, 20, 40 minutes, not at every run
       and (s.last_tried_at is null or s.last_tried_at < now() - make_interval(mins => 5 * (2 ^ (s.attempts - 1))::integer))
     order by s.created_at
     limit greatest(1, least(coalesce(p_limit, 20), 100))
     for update skip locked
  ), u as (
    update public.meeting_stale_events s set attempts = s.attempts + 1, last_tried_at = now() from c where s.id = c.id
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

-- the worker's result, now told whose calendar it used (p_owner; absent from older workers). A demo whose presenter changed while its
-- event was being made on the old presenter's calendar: that event is queued for deletion and the meeting goes to the new presenter (a
-- link from the old event is never kept). Otherwise as in 20270113000100.
drop function if exists public.mtg_sync_result(uuid, integer, boolean, text, text, text, text, boolean, boolean);
create or replace function public.mtg_sync_result(p_id uuid, p_version integer, p_ok boolean, p_event_id text default null,
  p_calendar_id text default null, p_meet_link text default null, p_error text default null, p_skipped boolean default false,
  p_event_removed boolean default false, p_owner uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m public.meetings;
begin
  select * into m from public.meetings where id = p_id for update;
  if m.id is null then
    return;
  end if;
  if p_ok and not p_event_removed and p_event_id is not null and p_owner is not null and m.source_type = 'ba_demo'
     and p_owner is distinct from private.mtg_organiser(m) then
    insert into public.meeting_stale_events (meeting_id, owner_id, calendar_id, event_id)
    values (m.id, p_owner, coalesce(p_calendar_id, 'primary'), p_event_id)
    on conflict do nothing;
    update public.meetings set google_sync_status = case when private.mtg_connected(private.mtg_organiser(m)) then 'PENDING' else 'NOT_CONNECTED' end,
           google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
     where id = p_id;
    return;
  end if;
  if p_ok then
    update public.meetings set
      google_event_id = case when p_event_removed then null else coalesce(p_event_id, google_event_id) end,
      google_calendar_id = case when p_event_removed then null else coalesce(p_calendar_id, google_calendar_id) end,
      -- the calendar that now holds the event (the next change goes there); none once the event is removed
      google_owner_id = case when p_event_removed then null
                             when p_event_id is not null then coalesce(google_owner_id, p_owner, private.mtg_organiser(m))
                             else google_owner_id end,
      meet_link = case when mode = 'GOOGLE_MEET' and p_meet_link ~* '^https://[^\s]+$' then p_meet_link else meet_link end,
      -- changed again while syncing: stays pending
      google_sync_status = case when version <> p_version then 'PENDING' when p_skipped then 'SKIPPED' else 'SYNCED' end,
      google_sync_after = now(), google_sync_error = null, google_synced_at = now(),
      google_sync_attempts = case when version <> p_version then 0 else google_sync_attempts end
     where id = p_id;
  else
    update public.meetings set google_sync_status = 'FAILED', google_sync_error = left(coalesce(p_error, 'Google Calendar refused the change.'), 500),
           google_sync_after = now() + make_interval(mins => least(240, 5 * (2 ^ greatest(google_sync_attempts - 1, 0))::integer))
     where id = p_id;
    if m.google_sync_attempts >= 5 then
      -- the person whose calendar could not be updated is told
      perform private.notify_once(private.mtg_organiser(m), 'MEETING_SYNC_FAILED', 'Google Calendar could not be updated: ' || m.title,
        left(coalesce(p_error, 'Google Calendar refused the change.'), 300), 'meeting', m.id, jsonb_build_object('meetingId', m.id));
    end if;
  end if;
end $$;
revoke all on function public.mtg_sync_result(uuid, integer, boolean, text, text, text, text, boolean, boolean, uuid) from public, anon, authenticated;
grant execute on function public.mtg_sync_result(uuid, integer, boolean, text, text, text, text, boolean, boolean, uuid) to service_role;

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
  -- an event made before this migration on the booker's calendar still has the client as a Google guest: Google tells them (no second e-mail)
  if v_kind is not null and not (m.google_event_id is not null and m.google_owner_id is not null and m.google_owner_id <> m.host_id) then
    perform private.mtg_mail_client(m, v_kind);
  end if;
exception when others then
  -- the demo itself must never fail because of the calendar
  raise warning 'meeting mirror of demo % failed: %', new.id, sqlerrm;
end $$;
revoke all on function private.mtg_mirror_ba_demo(public.ba_demos) from public, anon, authenticated;

-- once: demos that waited for a creator who never connected Google may have a connected presenter (events already made stay where they are)
do $$
begin
  update public.meetings set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
   where source_type = 'ba_demo' and status = 'SCHEDULED' and starts_at > now() and google_sync_status = 'NOT_CONNECTED'
     and google_event_id is null and private.mtg_connected(host_id);
end $$;

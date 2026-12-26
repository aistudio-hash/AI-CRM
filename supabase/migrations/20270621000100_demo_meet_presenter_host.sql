-- =============================================================================
-- The presenting Business Associate hosts the demo's Google Meet (26 Dec 2026; docs/DEMO_MEET_HOST.md).
--
-- Why: a Business Associate who clicked "Join Google Meet" was asked by Google to wait for the host. Google makes the organiser of the
-- calendar event the host of its Meet, and 20270430000100 puts a demo's event on its presenter's calendar, but only for events made after it
-- was run, and only while the presenter does not change: a demo whose event was already on someone else's calendar (the Telecaller who booked
-- it) "stays where it is", so its Meet keeps the Telecaller as host and the Business Associate waits in the lobby. The same happens when the
-- Business Associate connects Google only after the demo was booked: nothing moves the event.
--
-- What (a demo's meeting only: source_type 'ba_demo'; every other meeting is unchanged):
--  1. private.mtg_demo_host_moved: an upcoming, scheduled demo whose event is on another person's calendar moves to its presenter's calendar
--     as soon as the presenter has a connected Google Calendar (the old event is deleted quietly; a new Meet link is made on the presenter's
--     calendar). A demo given to another Business Associate moves as before, connected or not. A presenter without Google keeps the old link
--     (a waiting room is better than no link) and sees the warning to connect.
--  2. public.mtg_connection_saved: connecting Google also moves the upcoming demos that person presents from someone else's calendar.
--  3. Once, here: the upcoming demos already on someone else's calendar whose presenter is connected are moved now.
--  4. private.demo_day_row: 'meetHost' says whose calendar holds the link: PRESENTER (the Business Associate hosts), OTHER (someone else does:
--     Google makes the Business Associate wait), TYPED (a link typed in Demo Management), null (no link yet, or in person).
--  5. The dashboard's link is the calendar event's own link, never an old copy. Saving a demo from a form that shows the current link (the
--     Business Associate's reschedule form fills "Meeting link" with it) stored Google's generated link in ba_demos.meeting_link as if it had
--     been typed: from then on the dashboard showed that copy before the event's link, the meeting turned into "a link typed by hand"
--     (mode ONLINE_LINK), and after a reassignment or a move the new event got no Meet of its own, so the Business Associate opened the old
--     Meet, hosted by someone else, while their Google Calendar showed the right one. Now:
--       * private.tg_ba_demos_generated_link: a meeting_link equal to the demo's generated Meet link is not stored (any writer);
--       * private.mtg_demo_host_moved: a demo's meeting that goes back from ONLINE_LINK to GOOGLE_MEET drops the copied link, so the worker
--         records the event's own Meet link again (mtg_sync_done stores what Google returns for the event);
--       * once, here: an upcoming online demo whose ba_demos.meeting_link is a meet.google.com link while the CRM keeps a Google event for it
--         has that copy cleared (kept in demo_meet_link_repairs, so it can be put back). Links to other services (Zoom, ...) are never touched.
--
-- The client is told the new link by the demo WhatsApp (the trigger meetings_demo_whatsapp, 20270430000200) and the demo e-mail, as for any
-- other change of link. Meetings are never made public and Google's host controls are not touched.
--
-- Safe to run twice (the second run finds nothing to move). Deletes no CRM data: only the old Google event, through the existing
-- meeting_stale_events queue. Before it is run nothing changes.
-- =============================================================================

-- 1. a demo's event belongs on its presenter's calendar
create or replace function private.mtg_demo_host_moved(new public.meetings, old public.meetings)
returns public.meetings language plpgsql security definer set search_path = '' as $$
begin
  -- (20270621000100) a demo's link stops being "typed": the copied Meet link goes, and the event's own link is recorded at the next sync
  if new.source_type = 'ba_demo' and old.mode = 'ONLINE_LINK' and new.mode = 'GOOGLE_MEET' and new.meet_link is not distinct from old.meet_link then
    new.meet_link := null;
  end if;
  if new.source_type = 'ba_demo' and old.google_event_id is not null and old.google_owner_id is not null
     and old.google_owner_id is distinct from new.host_id
     and (new.host_id is distinct from old.host_id
          -- (20270621000100) the presenter unchanged but not the organiser: moved once the presenter can hold it, for a demo still to come
          or (new.status = 'SCHEDULED' and new.ends_at > now() and new.mode = 'GOOGLE_MEET' and private.mtg_connected(new.host_id))) then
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

-- 5a. Google's generated link is never stored as a typed link of the demo
create or replace function private.tg_ba_demos_generated_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.meeting_link is not null and new.meeting_link is distinct from (case when tg_op = 'UPDATE' then old.meeting_link end)
     and exists (select 1 from public.meetings m
                  where m.source_type = 'ba_demo' and m.source_id = new.id and m.mode = 'GOOGLE_MEET'
                    and m.meet_link is not null and lower(m.meet_link) = lower(btrim(new.meeting_link))) then
    new.meeting_link := case when tg_op = 'UPDATE' then old.meeting_link end;
  end if;
  return new;
end $$;
revoke all on function private.tg_ba_demos_generated_link() from public, anon, authenticated;
drop trigger if exists ba_demos_generated_link on public.ba_demos;
create trigger ba_demos_generated_link before insert or update of meeting_link on public.ba_demos
  for each row execute function private.tg_ba_demos_generated_link();

-- 2. a (re)connected calendar: the meetings it organises are sent to Google, and the upcoming demos its owner presents come to it
create or replace function public.mtg_connection_saved(p_profile uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
   where case when m.source_type = 'ba_demo' then coalesce(m.google_owner_id, m.host_id)
              else coalesce(m.google_owner_id, m.created_by, m.host_id) end = p_profile
     and m.google_sync_status in ('NOT_CONNECTED', 'FAILED') and m.ends_at > now()
     and m.status in ('SCHEDULED', 'CANCELLED', 'DECLINED');
  -- (20270621000100) the trigger moves each one (private.mtg_demo_host_moved) and the worker makes the presenter's own Meet link
  update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
   where m.source_type = 'ba_demo' and m.host_id = p_profile and m.google_owner_id is not null and m.google_owner_id <> p_profile
     and m.google_event_id is not null and m.status = 'SCHEDULED' and m.mode = 'GOOGLE_MEET' and m.ends_at > now();
end $$;
revoke all on function public.mtg_connection_saved(uuid) from public, anon, authenticated;
grant execute on function public.mtg_connection_saved(uuid) to service_role;

-- 3. once: the upcoming demos already on someone else's calendar, whose presenter is connected
update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
 where m.source_type = 'ba_demo' and m.google_owner_id is not null and m.google_owner_id <> m.host_id and m.google_event_id is not null
   and m.status = 'SCHEDULED' and m.mode = 'GOOGLE_MEET' and m.ends_at > now()
   and exists (select 1 from public.google_calendar_connections g where g.profile_id = m.host_id and g.status = 'CONNECTED');

-- 5b. once: the copies already stored (kept, so a link someone did type can be put back by hand)
create table if not exists public.demo_meet_link_repairs (
  demo_id uuid primary key references public.ba_demos (id) on delete cascade,
  old_link text not null,
  repaired_at timestamptz not null default now()
);
alter table public.demo_meet_link_repairs enable row level security;
revoke all on public.demo_meet_link_repairs from public, anon, authenticated;
with fix as (
  select d.id, d.meeting_link from public.ba_demos d
    join public.meetings m on m.source_type = 'ba_demo' and m.source_id = d.id
   where d.meeting_link ~* '^https://meet\.google\.com/' and d.mode = 'ONLINE' and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now()
     and m.google_event_id is not null
), kept as (
  insert into public.demo_meet_link_repairs (demo_id, old_link) select id, meeting_link from fix on conflict (demo_id) do nothing returning demo_id
)
update public.ba_demos d set meeting_link = null from kept where d.id = kept.demo_id;

-- 4. Today's demos (latest body 20270501000600) with whose calendar holds the Meet link
create or replace function private.demo_day_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.demo_row(d) || jsonb_build_object(
    'running', d.started_at is not null and d.ended_at is null,
    'authorisedPersonAttended', d.authorised_person_attended,
    'overrunPrompted', d.overrun_prompted_at is not null and d.ended_at is null, 'overrunAnswer', d.overrun_answer,
    'handedBackFrom', (select p.full_name from public.profiles p where p.id = d.handed_back_from),
    'next', (select jsonb_build_object('id', n.id, 'title', n.title, 'startsAt', n.starts_at) from private.demo_next_of(d) n where n.id is not null),
    'canStart', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and now() >= d.starts_at - interval '15 minutes',
    'canHandBack', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null and d.starts_at > now(),
    'mode', d.mode,
    'meetSync', (select m.google_sync_status from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1),
    -- (20270621000100) whose Google Calendar holds the link: Google makes that person the Meet's host
    'meetHost', case when d.mode = 'IN_PERSON' then null
                     when nullif(btrim(d.meeting_link), '') is not null then 'TYPED'
                     else (select case when m.meet_link is null then null
                                       when m.google_owner_id = d.assigned_to then 'PRESENTER' else 'OTHER' end
                             from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1) end)
$$;
revoke all on function private.demo_day_row(public.ba_demos) from public, anon, authenticated;

notify pgrst, 'reload schema';

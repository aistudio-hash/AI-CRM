-- =============================================================================
-- Every upcoming demo can be started and ended, its Meet is on the Google account that is connected NOW, and short demos get notes
-- (26 Dec 2026; docs/DEMO_START_ANY_TIME.md). Runs after 20270621000100.
--
-- Why:
--  * Start Demo appeared only from 15 minutes before the start, and only for today's demos. The owner wants Start / End on every upcoming demo.
--  * A Business Associate who connected ANOTHER Google account kept the demos booked before on the old account's calendar: the CRM knows the
--    person whose calendar holds an event, not which of their Google accounts. They were asked to wait for the host on those demos, and the
--    notes could neither be switched on nor read (Google shows a meeting to its organiser).
--  * Notes were switched on only before the booked start, and a demo held earlier than booked was looked up only from the booked time on.
--
-- What:
--  1. private.demo_day_row, public.demo_start: no 15-minute limit. public.demo_day also returns 'upcoming': the coming days' demos, and one of an
--     earlier day still running. private.demo_next_of: a demo started days early still sees the demos really next.
--  2. public.mtg_connection_saved: connecting Google sends the person's upcoming demos to that account again. The same account: the event is
--     found and nothing changes. Another account: Google does not know the event, so the worker makes a new one, whose Meet they host.
--     Once, here: the upcoming demos last sent to Google before the presenter's current connection was made.
--  3. Notes: switched on also when the demo is started and while it runs; looked up from the real start; asked for right after End Demo.
--     When Gemini wrote nothing, what the Business Associate wrote at End Demo is shown as their own notes (nothing is stored or made up).
--     A refusal to switch on automatic notes is shown instead of "Scheduled" alone.
--
-- A new link reaches the client as any other change of link does (demo WhatsApp, 20270430000200). Demos already started keep their link.
-- Safe to run twice. Deletes nothing. Before it is run the old rules hold.
-- =============================================================================

-- 1. Start at any time

create or replace function private.demo_next_of(d public.ba_demos)
returns public.ba_demos language sql stable security definer set search_path = '' as $$
  select x.* from public.ba_demos x
   where x.assigned_to = d.assigned_to and x.id <> d.id and x.status in ('SCHEDULED', 'RESCHEDULED') and x.started_at is null and x.starts_at >= least(d.starts_at, coalesce(d.started_at, d.starts_at))
   order by x.starts_at limit 1
$$;
revoke all on function private.demo_next_of(public.ba_demos) from public, anon, authenticated;

create or replace function private.demo_day_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.demo_row(d) || jsonb_build_object(
    'running', d.started_at is not null and d.ended_at is null,
    'authorisedPersonAttended', d.authorised_person_attended,
    'overrunPrompted', d.overrun_prompted_at is not null and d.ended_at is null, 'overrunAnswer', d.overrun_answer,
    'handedBackFrom', (select p.full_name from public.profiles p where p.id = d.handed_back_from),
    'next', (select jsonb_build_object('id', n.id, 'title', n.title, 'startsAt', n.starts_at) from private.demo_next_of(d) n where n.id is not null),
    'canStart', d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is null,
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

create or replace function public.demo_day(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := coalesce((select l.timezone from public.staff_locale l where l.profile_id = private.my_id()),
                        (select h.timezone from public.meeting_host_settings h where h.host_id = private.my_id()), 'Asia/Kolkata');
  v_day date := coalesce(p_day, (now() at time zone v_tz)::date);
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return jsonb_build_object('day', v_day, 'timezone', v_tz,
    'items', coalesce((select jsonb_agg(private.demo_day_row(d) order by d.starts_at) from public.ba_demos d
                        where d.assigned_to = private.my_id() and (d.starts_at at time zone v_tz)::date = v_day and d.status <> 'CANCELLED'), '[]'::jsonb),
    -- (20270622000100) the coming days, the next 50; a demo of another day that is running comes first. Only beside today's list
    'upcoming', case when p_day is null then coalesce((select jsonb_agg(private.demo_day_row(u.d) order by u.running desc, (u.d).starts_at) from (
        select d, d.started_at is not null as running from public.ba_demos d
         where d.assigned_to = private.my_id() and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ended_at is null
           and (d.starts_at at time zone v_tz)::date <> v_day
           and (d.starts_at > now() or d.started_at is not null)
         order by (d.started_at is not null) desc, d.starts_at limit 50) u), '[]'::jsonb) else '[]'::jsonb end);
end $$;
revoke all on function public.demo_day(date) from public, anon;
grant execute on function public.demo_day(date) to authenticated;

create or replace function public.demo_start(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
begin
  if d.status not in ('SCHEDULED', 'RESCHEDULED') then raise exception 'CONFLICT: This demo is %.', lower(d.status) using errcode = 'P0001'; end if;
  if d.started_at is not null then return private.demo_day_row(d); end if;
  update public.ba_demos set started_at = now(), no_show = case when no_show = 'BA' then null else no_show end, updated_at = now() where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id) values (d.id, 'STARTED', private.my_id());
  -- (20270622000100) the notes: tried again now if they could not be switched on, and looked up from the real start on
  update public.demo_meeting_notes set next_check_at = now() + interval '3 minutes',
         auto_notes_attempts = case when auto_notes = 'ON' then auto_notes_attempts else 0 end,
         auto_notes_after = case when auto_notes = 'ON' then auto_notes_after else now() end, updated_at = now()
   where demo_id = d.id and original_text is null;
  return private.demo_day_row(d);
end $$;
revoke all on function public.demo_start(uuid) from public, anon;
grant execute on function public.demo_start(uuid) to authenticated;

create or replace function public.demo_end(p_id uuid, p_completed boolean, p_authorised boolean default false, p_feedback text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos := private.demo_mine(p_id);
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  if d.started_at is null then raise exception 'VALIDATION_ERROR: Start the demo first.' using errcode = 'P0001'; end if;
  if d.ended_at is not null then raise exception 'CONFLICT: This demo has ended already.' using errcode = 'P0001'; end if;
  if p_completed is null then raise exception 'VALIDATION_ERROR: Say whether the demo was completed.' using errcode = 'P0001'; end if;
  if v_feedback is not null and length(v_feedback) > 3000 then raise exception 'VALIDATION_ERROR: Keep the feedback under 3000 characters.' using errcode = 'P0001'; end if;
  update public.ba_demos set ended_at = now(), feedback = coalesce(v_feedback, feedback),
         status = case when p_completed then 'COMPLETED' else 'CANCELLED' end,
         authorised_person_attended = p_completed and coalesce(p_authorised, false), updated_at = now()
   where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'ENDED', private.my_id(), jsonb_build_object('minutes', round(extract(epoch from d.ended_at - d.started_at) / 60)));
  -- (20270622000100) Gemini's notes are asked for at the next 5-minute run, whatever the booked time was
  update public.demo_meeting_notes set next_check_at = now(), sync_attempts = 0, updated_at = now() where demo_id = d.id and original_text is null;
  if p_completed then
    insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'COMPLETED', private.my_id(), jsonb_build_object('authorisedPersonAttended', d.authorised_person_attended));
    perform private.ba_event(d.contact_id, 'DEMO', format('Demo "%s" completed.', d.title));
    perform private.ba_advance(d.contact_id, 'SCOPE_PENDING', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING', 'DEMO_SCHEDULED']);
  elsif not exists (select 1 from public.ba_demos x where x.contact_id = d.contact_id and x.status in ('SCHEDULED', 'RESCHEDULED')) then
    perform private.ba_advance(d.contact_id, 'IN_PROGRESS', array['DEMO_SCHEDULED']);
  end if;
  return private.demo_day_row(d);
end $$;
revoke all on function public.demo_end(uuid, boolean, boolean, text) from public, anon;
grant execute on function public.demo_end(uuid, boolean, boolean, text) to authenticated;


-- 2. The Meet is on the Google account that is connected now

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
  -- (20270622000100) the demos on this person's calendar may be on ANOTHER Google account of theirs: sent again (see the heading)
  update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
    from public.ba_demos d
   where m.source_type = 'ba_demo' and d.id = m.source_id and d.started_at is null
     and m.host_id = p_profile and m.google_owner_id = p_profile
     and m.google_event_id is not null and m.status = 'SCHEDULED' and m.mode = 'GOOGLE_MEET' and m.ends_at > now();
end $$;
revoke all on function public.mtg_connection_saved(uuid) from public, anon, authenticated;
grant execute on function public.mtg_connection_saved(uuid) to service_role;

-- once: the demos last sent to Google before the current connection was made
update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now(), google_sync_error = null
  from public.ba_demos d, public.google_calendar_connections g
 where m.source_type = 'ba_demo' and d.id = m.source_id and d.started_at is null
   and g.profile_id = m.host_id and g.status = 'CONNECTED' and m.google_owner_id = m.host_id
   and coalesce(m.google_synced_at, m.created_at) < g.connected_at
   and m.google_event_id is not null and m.status = 'SCHEDULED' and m.mode = 'GOOGLE_MEET' and m.ends_at > now();

-- 3. Notes

create or replace function private.demo_notes_row(d public.ba_demos)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.demo_meeting_notes;
  c public.ba_contacts;
  l public.customers;
  v_link text;
  v_status text;
  v_note text;
  v_said text;
begin
  select * into n from public.demo_meeting_notes x where x.demo_id = d.id;
  select * into c from public.ba_contacts x where x.id = d.contact_id;
  select * into l from public.customers x where x.id = c.lead_id;
  if n.id is not null and d.mode <> 'IN_PERSON' then
    v_status := n.sync_status;
    v_note := coalesce(n.sync_error, case when n.auto_notes = 'FAILED' and n.original_text is null
      then 'Google did not switch on automatic notes' || coalesce(': ' || n.auto_notes_error, '.') || ' Start "Take notes for me" in the Meet yourself.' end);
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
  -- (20270622000100) what the Business Associate wrote at End Demo, while there are no other notes
  v_said := case when n.original_text is null and n.edited is null and d.status = 'COMPLETED' then nullif(btrim(d.feedback), '') end;
  return jsonb_build_object(
    'demoId', d.id, 'contactId', c.id, 'leadId', c.lead_id, 'clientName', l.name, 'businessName', l.company,
    'service', (select s.name from public.crm_services s where s.code = d.service_code),
    'scheduledStart', d.starts_at, 'scheduledEnd', d.ends_at, 'mode', d.mode, 'demoStatus', d.status, 'demoStartedAt', d.started_at,
    'actualStart', n.actual_start, 'actualEnd', n.actual_end, 'durationSeconds', n.duration_seconds,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'summary', coalesce(private.demo_notes_text(n, 'summary'), v_said), 'requirements', private.demo_notes_text(n, 'requirements'),
    'discussion', private.demo_notes_text(n, 'discussion'), 'actionItems', private.demo_notes_text(n, 'actionItems'),
    'followUp', private.demo_notes_text(n, 'followUp'),
    'nextFollowUp', c.next_follow_up, 'quotation', private.demo_notes_quotation(c.id, c.lead_id),
    'source', case when n.original_text is not null then 'GEMINI' when n.edited is not null or v_said is not null then 'MANUAL' end,
    'edited', n.edited is not null, 'documentUrl', n.document_url,
    'syncStatus', v_status, 'syncNote', v_note, 'lastSyncAt', n.last_sync_at, 'nextCheckAt', n.next_check_at, 'autoNotes', n.auto_notes);
end $$;
revoke all on function private.demo_notes_row(public.ba_demos) from public, anon, authenticated;

create or replace function public.demo_notes_claim(p_limit integer default 6, p_demo uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 6), 25));
  v jsonb;
begin
  insert into public.demo_meeting_notes as n (demo_id, lead_id, ba_id, google_owner_id, google_event_id, meeting_code, next_check_at)
  select d.id, c.lead_id, d.assigned_to, coalesce(m.google_owner_id, m.host_id), m.google_event_id,
         lower(substring(m.meet_link from '(?i)^https://meet\.google\.com/([a-z]+-[a-z]+-[a-z]+)')), greatest(least(d.starts_at, coalesce(d.started_at, d.starts_at)), now())
    from public.meetings m
    join public.ba_demos d on d.id = m.source_id
    join public.ba_contacts c on c.id = d.contact_id
   where m.source_type = 'ba_demo' and d.mode = 'ONLINE' and d.status <> 'CANCELLED'
     and m.meet_link ~* '^https://meet\.google\.com/[a-z]+-[a-z]+-[a-z]+'
     and case when p_demo is null then m.starts_at > now() - interval '7 days' and (m.starts_at < now() + interval '14 days' or d.started_at is not null)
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

  with wanted as (
    select n.id, 'SYNC' as kind, n.next_check_at as at
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
     where n.next_check_at <= now() and n.meeting_code is not null and d.status <> 'CANCELLED' and (p_demo is null or n.demo_id = p_demo)
       and d.starts_at > now() - interval '29 days' and private.demo_notes_google(n.google_owner_id) = 'READY'
    union all
    select n.id, 'CONFIGURE', d.starts_at - interval '14 days'
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
     where (p_demo is null or n.demo_id = p_demo) and n.auto_notes is distinct from 'ON' and n.auto_notes_attempts < 5 and n.auto_notes_after <= now()
       and n.meeting_code is not null and d.status in ('SCHEDULED', 'RESCHEDULED')
       -- (20270622000100) also while the demo runs; "Sync again" and Start ask for one demo
       and d.ended_at is null and (d.started_at is not null or (p_demo is null and d.starts_at > now()))
       and private.demo_notes_google(n.google_owner_id) = 'READY'
  ), due as (
    -- one job per demo and run: the notes are switched on (CONFIGURE) before they are looked up (SYNC)
    select distinct on (w.id) w.id, w.kind, w.at from wanted w order by w.id, w.kind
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
           'startsAt', least(d.starts_at, coalesce(d.started_at, d.starts_at)), 'endsAt', greatest(d.ends_at, coalesce(d.ended_at, d.ends_at)))), '[]'::jsonb)
    into v from u join public.ba_demos d on d.id = u.demo_id;
  return v;
end $$;
revoke all on function public.demo_notes_claim(integer, uuid) from public, anon, authenticated;
grant execute on function public.demo_notes_claim(integer, uuid) to service_role;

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

  v_since := coalesce((p ->> 'actualEnd')::timestamptz, d.ended_at, d.ends_at);
  v_next := now() + case when now() < v_since + interval '1 hour' then interval '5 minutes' else interval '30 minutes' end;
  if v_out = 'IN_PROGRESS' then
    v_status := 'IN_PROGRESS';
    v_next := now() + interval '5 minutes';
  elsif v_out = 'NOT_STARTED' then
    v_status := 'SCHEDULED';
    if now() > v_since + interval '1 day' then
      v_status := 'NOTES_UNAVAILABLE'; v_next := null;
      v_error := 'Google shows no meeting on this link: the demo was not held on its Google Meet link.';
    elsif now() > coalesce(d.ended_at, d.ends_at) then
      v_error := case when d.ended_at is null then 'The scheduled time has passed, but Google shows no meeting on this link yet.'
                      else 'The demo has ended, but Google shows no meeting on this link yet. Was it held as the connected Google account?' end;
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
  if d.starts_at > now() and d.started_at is null then raise exception 'VALIDATION_ERROR: Notes can be added once the demo has started.' using errcode = 'P0001'; end if;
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
  if d.starts_at > now() and d.started_at is null then raise exception 'VALIDATION_ERROR: The demo has not started yet.' using errcode = 'P0001'; end if;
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


notify pgrst, 'reload schema';

-- =============================================================================
-- DEMO_SCHEDULED: the event a Telecaller's new demo hands to the WhatsApp automation (docs/DEMO_WHATSAPP.md, "The DEMO_SCHEDULED event")
--
-- When a Telecaller books a demo ("Send to Business Associate", private.demo_book_core), the booking writes, in one transaction, the demo with
-- its Business Associate and then exactly one append-only row of demo_allocations. A trigger on that row queues one event in the same
-- transaction: no event without a committed demo, no second event for the same demo (unique on demo + type), and none for a reschedule, a
-- reassignment, an edit or a cancellation, which never write an allocation. A problem while queueing is a warning: it never undoes a booking.
--
--   demo_events   one row per event: PENDING -> PROCESSING -> SENT, or back to PENDING with a later next_attempt_at (5, 15, 60, 240 minutes;
--                 5 attempts) -> FAILED. No name, number, address or remark is stored here: the worker reads the demo's records when it sends.
--
-- The server (service role) claims and finishes; the webhook's address is only in the server's secret.
--
-- The owner's choice (25 Dec 2026): with the webhook set up, the automation is the ONE booking confirmation of these demos. The CRM's own BOOKED
-- message (demo_whatsapp_dispatches) stands down for them (demo_event_take_over, called by the server only while the webhook is set up); its
-- "moved" and "cancelled" messages go on, because a sent event counts as "the client was told" (private.demo_wa_told, redefined here).
-- Until the secret is set, and for every other demo, nothing changes. Re-runnable. Sends nothing.
-- =============================================================================

create table if not exists public.demo_events (
  id uuid primary key default gen_random_uuid(),          -- the event id: the same on every attempt, so the automation can drop a repeat
  demo_id uuid not null references public.ba_demos (id) on delete cascade,
  event_type text not null default 'DEMO_SCHEDULED' check (event_type in ('DEMO_SCHEDULED')),
  status text not null default 'PENDING' check (status in ('PENDING', 'PROCESSING', 'SENT', 'FAILED')),
  attempts integer not null default 0 check (attempts >= 0),
  queued_at timestamptz not null default now(),           -- moved by "Send again": an event not sent within a day is too old to announce
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_attempt_at timestamptz,
  sent_at timestamptz,
  http_status integer,
  error text check (length(error) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (demo_id, event_type)
);
-- what the client was told by the last attempt: the start, and whether (and which) Meet link was in it (a hash, never the link)
alter table public.demo_events add column if not exists told_starts_at timestamptz;
alter table public.demo_events add column if not exists told_link_md5 text;
create index if not exists demo_events_due_idx on public.demo_events (next_attempt_at) where status in ('PENDING', 'PROCESSING');
alter table public.demo_events enable row level security;
revoke all on public.demo_events from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Queueing: a Telecaller's booking, in its own transaction
-- ---------------------------------------------------------------------------
create or replace function private.tg_demo_scheduled_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.demo_events (demo_id, event_type) values (new.demo_id, 'DEMO_SCHEDULED') on conflict (demo_id, event_type) do nothing;
  return null;
exception when others then
  raise warning 'DEMO_SCHEDULED not queued for demo %: %', new.demo_id, sqlerrm; -- never undoes the booking
  return null;
end $$;
revoke all on function private.tg_demo_scheduled_event() from public, anon, authenticated;
drop trigger if exists demo_allocations_scheduled_event on public.demo_allocations;
create trigger demo_allocations_scheduled_event after insert on public.demo_allocations
  for each row when (new.booked_from = 'TELECALLER') execute function private.tg_demo_scheduled_event();

-- The client's number in international form: an Indian mobile as the other demo messages take it, else a number saved with its + country code.
create or replace function private.demo_event_phone(p_customer uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce('+91' || private.lead_wa_number(c.id),
                  (select n from (values (1, regexp_replace(coalesce(c.whatsapp, ''), '[\s().-]', '', 'g')), (2, regexp_replace(coalesce(c.phone, ''), '[\s().-]', '', 'g'))) v(o, n)
                    where n ~ '^\+[1-9]\d{7,14}$' and n !~ '^\+91' order by o limit 1))
    from public.customers c where c.id = p_customer
$$;
revoke all on function private.demo_event_phone(uuid) from public, anon, authenticated;

create or replace function private.demo_event_json(x public.demo_events)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'type', x.event_type, 'status', x.status, 'attempts', x.attempts, 'lastAttemptAt', x.last_attempt_at,
    'sentAt', x.sent_at, 'httpStatus', x.http_status, 'error', x.error, 'nextAttemptAt', case when x.status = 'PENDING' then x.next_attempt_at end,
    'createdAt', x.created_at,
    'canRetry', x.status = 'FAILED' and exists (select 1 from public.ba_demos d where d.id = x.demo_id and (d.assigned_to = private.my_id() or private.demo_can_manage(d.assigned_to))))
$$;
revoke all on function private.demo_event_json(public.demo_events) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The people: the event's state (as demo_whatsapp_for_demo) and "Send again" (as demo_whatsapp_retry: the presenter or their manager)
-- ---------------------------------------------------------------------------
create or replace function public.demo_event_for_demo(p_demo uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare x public.demo_events;
begin
  if not private.demo_wa_can_view(p_demo) then
    raise exception 'FORBIDDEN: You cannot see this demo.' using errcode = '42501';
  end if;
  select * into x from public.demo_events where demo_id = p_demo and event_type = 'DEMO_SCHEDULED';
  return case when x.id is not null then private.demo_event_json(x) end;
end $$;
revoke all on function public.demo_event_for_demo(uuid) from public, anon;
grant execute on function public.demo_event_for_demo(uuid) to authenticated;

create or replace function public.demo_event_retry(p_demo uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  x public.demo_events;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then
    raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001';
  end if;
  if not (d.assigned_to = private.my_id() or private.demo_can_manage(d.assigned_to)) then
    raise exception 'FORBIDDEN: Only the presenting Business Associate or their manager can send the booking event again.' using errcode = '42501';
  end if;
  select * into x from public.demo_events where demo_id = p_demo and event_type = 'DEMO_SCHEDULED' for update; -- a double click waits here
  if x.id is null then
    raise exception 'CONFLICT: There is no booking event for this demo.' using errcode = 'P0001';
  end if;
  if x.status = 'SENT' then
    raise exception 'CONFLICT: The booking event was already sent.' using errcode = 'P0001';
  end if;
  if x.status = 'FAILED' then
    -- the same row, so the same event id: a repeat the automation already handled is recognised as one
    update public.demo_events set status = 'PENDING', attempts = 0, queued_at = now(), next_attempt_at = now(), locked_until = null, error = null, http_status = null, updated_at = now()
     where id = x.id returning * into x;
    perform private.write_audit('DEMO_EVENT_RETRY', 'ba_demo', p_demo, null, null, jsonb_build_object('event', x.event_type));
  end if;
  return private.demo_event_json(x);
end $$;
revoke all on function public.demo_event_retry(uuid) from public, anon;
grant execute on function public.demo_event_retry(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The server (service role)
-- ---------------------------------------------------------------------------
create or replace function public.demo_event_claim(p_limit integer default 5, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  x public.demo_events;
  d public.ba_demos;
  v_why text;
  v_ids uuid[] := '{}';
  v_failed uuid;
begin
  -- an attempt whose result was never recorded (the server stopped) is tried again like a timeout: the event id is the same
  for v_failed in
    with u as (
      update public.demo_events
         set status = case when attempts >= 5 then 'FAILED' else 'PENDING' end, error = 'The result of the last attempt was not recorded.',
             locked_until = null, next_attempt_at = v_now, updated_at = v_now
       where status = 'PROCESSING' and locked_until < v_now
      returning demo_id, status)
    select demo_id from u where status = 'FAILED'
  loop
    perform private.demo_wa_notify_failed(v_failed, 'The demo confirmation did not reach the WhatsApp automation');
  end loop;

  for x in
    select * from public.demo_events q where q.status = 'PENDING' and q.next_attempt_at <= v_now
     order by q.next_attempt_at limit 20 for update skip locked
  loop
    exit when cardinality(v_ids) >= greatest(1, coalesce(p_limit, 5));
    select * into d from public.ba_demos where id = x.demo_id;
    -- Google is still making the Meet link: wait for it, at most 15 minutes, so the one confirmation has it
    if d.status in ('SCHEDULED', 'RESCHEDULED') and d.mode = 'ONLINE' and private.demo_wa_link(d) is null and x.queued_at > v_now - interval '15 minutes'
       and exists (select 1 from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id and m.google_sync_status in ('PENDING', 'FAILED')) then
      update public.demo_events set next_attempt_at = v_now + interval '3 minutes', updated_at = v_now where id = x.id;
      continue;
    end if;
    v_why := case
      -- booked before the webhook was set up: the client has the CRM's own confirmation already (or an attempt at it is under way)
      when exists (select 1 from public.demo_whatsapp_dispatches w where w.demo_id = d.id and w.intent = 'ANNOUNCE' and w.status in ('PROCESSING', 'RETRY', 'ACCEPTED', 'DELIVERED', 'READ'))
        then 'The client was already told by the CRM''s own message.'
      when d.status not in ('SCHEDULED', 'RESCHEDULED') then 'The demo is no longer scheduled.'
      when d.starts_at <= v_now then 'The demo has already started.'
      -- the address was set, or the server came back, long after the booking: no late "your demo is booked"
      when x.queued_at < v_now - interval '24 hours' then 'Not sent within a day of the booking.'
      when private.demo_event_phone((select c.lead_id from public.ba_contacts c where c.id = d.contact_id)) is null then 'The client has no valid WhatsApp or mobile number.'
    end;
    if v_why is not null then
      update public.demo_events set status = 'FAILED', error = v_why, updated_at = v_now where id = x.id;
      if v_why like 'The client has no%' then
        perform private.demo_wa_notify_failed(x.demo_id, v_why);
      end if;
      continue;
    end if;
    update public.demo_events set status = 'PROCESSING', attempts = attempts + 1, last_attempt_at = v_now, locked_until = v_now + interval '5 minutes', updated_at = v_now,
           told_starts_at = d.starts_at, told_link_md5 = md5(private.demo_wa_link(d))
     where id = x.id;
    v_ids := v_ids || x.id;
  end loop;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'type', e.event_type, 'attempt', e.attempts, 'occurredAt', e.created_at,
             'customer', jsonb_build_object('id', l.id, 'name', l.name, 'company', l.company, 'phone', private.demo_event_phone(l.id),
                                            'email', nullif(btrim(coalesce(l.email, c.profile ->> 'email')), '')),
             'demo', jsonb_build_object('id', dd.id, 'status', dd.status, 'service', dd.service_code, 'serviceName', sv.name, 'startsAt', dd.starts_at, 'endsAt', dd.ends_at,
                                        'timezone', coalesce(nullif(dd.client_timezone, ''), 'Asia/Kolkata'), 'language', dd.language, 'mode', dd.mode,
                                        'note', dd.description, 'meetLink', private.demo_wa_link(dd)),
             'telecaller', jsonb_build_object('id', t.id, 'name', t.full_name, 'phone', t.phone),
             'businessAssociate', jsonb_build_object('id', b.id, 'name', b.full_name, 'phone', b.phone),
             'department', jsonb_build_object('id', dp.id, 'name', dp.name),
             'contactId', c.id) order by e.created_at)
      from public.demo_events e
      join public.ba_demos dd on dd.id = e.demo_id
      join public.ba_contacts c on c.id = dd.contact_id
      join public.customers l on l.id = c.lead_id
      left join public.profiles t on t.id = dd.booked_by
      left join public.profiles b on b.id = dd.assigned_to
      left join public.departments dp on dp.id = c.department_id
      left join public.crm_services sv on sv.code = dd.service_code
     where e.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.demo_event_claim(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.demo_event_claim(integer, timestamptz) to service_role;

create or replace function public.demo_event_finish(p_event uuid, p_attempt integer, p_outcome text, p_http integer default null, p_error text default null, p_now timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  x public.demo_events;
  v_status text;
begin
  if p_outcome not in ('SENT', 'RETRY', 'FAILED') then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;
  select * into x from public.demo_events where id = p_event for update;
  if x.id is null then
    raise exception 'NOT_FOUND: Event not found.' using errcode = 'P0001';
  end if;
  -- the attempt too: a slow run whose lease ended must not overwrite the attempt that replaced it
  if x.status <> 'PROCESSING' or x.attempts <> p_attempt then
    raise exception 'CONFLICT: This attempt is not being processed.' using errcode = 'P0001';
  end if;
  v_status := case when p_outcome = 'RETRY' then case when x.attempts >= 5 then 'FAILED' else 'PENDING' end else p_outcome end;
  update public.demo_events
     set status = v_status, http_status = p_http, locked_until = null, updated_at = v_now,
         error = case when v_status <> 'SENT' then left(p_error, 300) end,
         sent_at = case when v_status = 'SENT' then v_now end,
         next_attempt_at = case when v_status = 'PENDING' then v_now + (array[5, 15, 60, 240])[x.attempts] * interval '1 minute' else next_attempt_at end
   where id = x.id returning * into x;
  if v_status = 'FAILED' then
    perform private.demo_wa_notify_failed(x.demo_id, p_error);
  end if;
  return jsonb_build_object('status', v_status, 'attempts', x.attempts);
end $$;
revoke all on function public.demo_event_finish(uuid, integer, text, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.demo_event_finish(uuid, integer, text, integer, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- One confirmation, not two
-- ---------------------------------------------------------------------------
-- Has the lead been told about this demo? As before (20270430000200), and also when the automation took the booking event.
create or replace function private.demo_wa_told(p_demo uuid, p_mode text, p_except uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.demo_whatsapp_dispatches x
                  where x.demo_id = p_demo and x.intent = 'ANNOUNCE' and x.id is distinct from p_except
                    and (x.status in ('ACCEPTED', 'DELIVERED', 'READ') or (p_mode = 'dry_run' and x.status = 'DRY_RUN')))
      or exists (select 1 from public.demo_events e where e.demo_id = p_demo and e.status = 'SENT')
$$;
revoke all on function private.demo_wa_told(uuid, text, uuid) from public, anon, authenticated;

-- Called before each claim of the CRM's own messages while the webhook is set up: the due announcements of a demo with a booking event.
--   the event is still to go             the announcement waits
--   it was sent with this time and link  the announcement is not needed (AUTOMATION)
--   it was sent without a link           not sent either (one confirmation), but the people are told to share the link themselves
--   it failed                            not sent (the people were told); "Send again" is theirs to press
--   it was sent, then the demo moved     left alone: it goes as RESCHEDULED
-- Never touches a message somebody asked for with "Send again", or a demo whose client already has the CRM's own confirmation.
create or replace function public.demo_event_take_over()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select w.id, w.demo_id, w.meet_link, w.starts_at, e.status, e.told_starts_at, e.told_link_md5
      from public.demo_whatsapp_dispatches w join public.demo_events e on e.demo_id = w.demo_id
     where w.status = 'PENDING' and w.next_attempt_at <= now() and w.intent = 'ANNOUNCE' and w.requested_by is null
       and not exists (select 1 from public.demo_whatsapp_dispatches o where o.demo_id = w.demo_id and o.intent = 'ANNOUNCE' and o.status in ('ACCEPTED', 'DELIVERED', 'READ'))
     order by w.next_attempt_at limit 200 for update of w skip locked
  loop
    if r.status in ('PENDING', 'PROCESSING') then
      update public.demo_whatsapp_dispatches set next_attempt_at = now() + interval '3 minutes', updated_at = now() where id = r.id;
    elsif r.status = 'FAILED' then
      update public.demo_whatsapp_dispatches set status = 'SKIPPED', kind = 'BOOKED', detail = 'The booking confirmation could not be sent. Tell the client yourself, or use Send again.', updated_at = now() where id = r.id;
    elsif r.starts_at = r.told_starts_at and r.told_link_md5 = md5(r.meet_link) then
      update public.demo_whatsapp_dispatches set status = 'SKIPPED', kind = 'BOOKED', detail = 'AUTOMATION: The booking confirmation went through the WhatsApp automation.', updated_at = now() where id = r.id;
    elsif r.starts_at = r.told_starts_at and r.told_link_md5 is null then
      update public.demo_whatsapp_dispatches set status = 'SKIPPED', kind = 'BOOKED', detail = 'The booking confirmation went before the Meet link existed. Share the link with the client yourself.', updated_at = now() where id = r.id;
      perform private.demo_wa_notify_failed(r.demo_id, 'The booking confirmation went before the Meet link existed');
    else
      continue;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.demo_event_take_over() from public, anon, authenticated;
grant execute on function public.demo_event_take_over() to service_role;

notify pgrst, 'reload schema';

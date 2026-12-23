-- =============================================================================
-- The client moves their own demo from the private link in the WhatsApp confirmation (docs/DEMO_WHATSAPP.md, "Reschedule link").
-- Depends on 20270423000100 (private.demo_ba_free) and 20270430000200 (demo WhatsApp).
--
-- Three functions for the API server only (service role). The server opens them after it verified the link's signature, which names one demo:
--   demo_public_get         what the client may see of their own demo (null: no such demo)
--   demo_public_slots       the free times of the demo's own Business Associate on one day, or on the first day that has any
--   demo_public_reschedule  moves THAT demo: the same row, so no second appointment; the time is checked again inside the Business Associate's
--                           locks, as a booking is. The existing triggers do the rest: meeting and Google Calendar, the Telecaller's and the
--                           booker's notices, the client's e-mail and the new WhatsApp message.
-- No table or existing function is changed. Safe to run twice.
-- =============================================================================

-- Why the client cannot move this demo online now, or null when they can.
create or replace function private.demo_public_block(d public.ba_demos)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when d.status = 'CANCELLED' then 'This demo was cancelled. Please contact us to book another one.'
    when d.status not in ('SCHEDULED', 'RESCHEDULED') then 'This demo is already finished.'
    when d.started_at is not null or d.starts_at <= now() then 'This demo has already started. Please contact us to arrange another time.'
    when d.mode <> 'ONLINE' then 'This demo takes place in person. Please contact us to change the time.'
    when not exists (select 1 from public.profiles p where p.id = d.assigned_to and p.status = 'ACTIVE') then 'Please contact us to change the time of this demo.'
  end
$$;
revoke all on function private.demo_public_block(public.ba_demos) from public, anon, authenticated;

create or replace function private.demo_public_tz(d public.ba_demos)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(d.client_timezone, ''), (select m.timezone from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1), 'Asia/Kolkata')
$$;
revoke all on function private.demo_public_tz(public.ba_demos) from public, anon, authenticated;

create or replace function private.demo_public_buffer(d public.ba_demos)
returns interval language sql stable security definer set search_path = '' as $$
  select make_interval(mins => case when d.service_code is null then 0
    else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end)
$$;
revoke all on function private.demo_public_buffer(public.ba_demos) from public, anon, authenticated;

create or replace function public.demo_public_get(p_demo uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'clientName', l.name, 'company', l.company, 'service', (select s.name from public.crm_services s where s.code = d.service_code),
           'baId', d.assigned_to, 'baName', b.full_name, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'timezone', private.demo_public_tz(d),
           'status', d.status, 'meetLink', case when d.status in ('SCHEDULED', 'RESCHEDULED') then private.demo_wa_link(d) end,
           'blockedReason', private.demo_public_block(d),
           'lastDay', ((now() + make_interval(days => s.search_horizon_days)) at time zone private.demo_public_tz(d))::date)
    from public.ba_demos d
    join public.ba_contacts c on c.id = d.contact_id
    join public.customers l on l.id = c.lead_id
    left join public.profiles b on b.id = d.assigned_to
    cross join public.demo_settings s
   where d.id = p_demo and s.id
$$;
revoke all on function public.demo_public_get(uuid) from public, anon, authenticated;
grant execute on function public.demo_public_get(uuid) to service_role;

-- p_day is a date in the client's time zone. p_busy: the Business Associate's Google Calendar, [{start, end}], read by the server.
create or replace function public.demo_public_slots(p_demo uuid, p_day date default null, p_busy jsonb default '[]'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.demo_settings;
  d public.ba_demos;
  v_tz text;
  v_why text;
  v_grid integer;
  v_until timestamptz;
  v_t timestamptz;
  v_day date := p_day;
  v_out jsonb := '[]'::jsonb;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then raise exception 'NOT_FOUND: This link is not valid.' using errcode = 'P0001'; end if;
  v_why := private.demo_public_block(d);
  if v_why is not null then raise exception 'CONFLICT: %', v_why using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  v_tz := private.demo_public_tz(d);
  v_grid := s.slot_grid_minutes * 60;
  v_t := greatest(now() + make_interval(mins => s.min_notice_minutes), case when p_day is not null then p_day::timestamp at time zone v_tz end);
  v_until := least(now() + make_interval(days => s.search_horizon_days), case when p_day is not null then (p_day + 1)::timestamp at time zone v_tz end);
  v_t := to_timestamp(ceil(extract(epoch from v_t) / v_grid) * v_grid);
  while v_t < v_until loop
    -- without a day: stop at the end of the first day that has a free time
    exit when p_day is null and v_day is not null and (v_t at time zone v_tz)::date <> v_day;
    if v_t <> d.starts_at
       and private.demo_ba_free(d.assigned_to, v_t, v_t + (d.ends_at - d.starts_at) + private.demo_public_buffer(d), p_busy, d.id) then
      v_out := v_out || to_jsonb(v_t);
      v_day := (v_t at time zone v_tz)::date;
    end if;
    v_t := v_t + make_interval(secs => v_grid);
  end loop;
  return jsonb_build_object('day', v_day, 'slots', v_out);
end $$;
revoke all on function public.demo_public_slots(uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.demo_public_slots(uuid, date, jsonb) to service_role;

create or replace function public.demo_public_reschedule(p_demo uuid, p_start timestamptz, p_busy jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.demo_settings;
  d public.ba_demos;
  c public.ba_contacts;
  v_old timestamptz;
  v_ba uuid;
  v_why text;
  v_name text;
begin
  -- the presenter's locks before the row, in the order a booking takes them
  select assigned_to into v_ba from public.ba_demos where id = p_demo;
  if v_ba is null then raise exception 'NOT_FOUND: This link is not valid.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_ba::text));
  perform private.mtg_lock_host(v_ba);
  select * into d from public.ba_demos where id = p_demo for update;
  if d.assigned_to is distinct from v_ba then
    raise exception 'CONFLICT: Your demo was just changed. Open the link again.' using errcode = 'P0001';
  end if;
  v_why := private.demo_public_block(d);
  if v_why is not null then raise exception 'CONFLICT: %', v_why using errcode = 'P0001'; end if;
  -- a double click or a repeated request: the demo already has this time
  if p_start = d.starts_at then return public.demo_public_get(d.id); end if;
  select * into s from public.demo_settings where id;
  if p_start is null or p_start < now() + make_interval(mins => greatest(s.min_notice_minutes - 5, 0))
     or p_start > now() + make_interval(days => s.search_horizon_days)
     or mod(extract(epoch from p_start)::numeric, s.slot_grid_minutes * 60) <> 0 then
    raise exception 'VALIDATION_ERROR: Choose one of the times offered.' using errcode = 'P0001';
  end if;
  if not private.demo_ba_free(v_ba, p_start, p_start + (d.ends_at - d.starts_at) + private.demo_public_buffer(d), p_busy, d.id) then
    raise exception 'CONFLICT: That time was just taken. Choose another time.' using errcode = 'P0001';
  end if;
  v_old := d.starts_at;
  update public.ba_demos set starts_at = p_start, ends_at = p_start + (d.ends_at - d.starts_at), status = 'RESCHEDULED',
         reschedule_count = reschedule_count + 1, updated_at = now()
   where id = d.id returning * into d;
  select * into c from public.ba_contacts where id = d.contact_id;
  select coalesce(l.company, l.name) into v_name from public.customers l where l.id = c.lead_id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'RESCHEDULED', null, jsonb_build_object('from', v_old, 'to', d.starts_at, 'by', 'CLIENT'));
  perform private.ba_event(c.id, 'DEMO', format('The client moved the demo "%s" from %s to %s.', d.title,
    to_char(v_old at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
  perform private.notify(v_ba, 'BA_DEMO_RESCHEDULED', 'The client moved a demo',
    format('%s: now at %s.', v_name, to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM')), 'ba_demo', d.id);
  perform private.write_audit('DEMO_RESCHEDULED_BY_CLIENT', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('from', v_old, 'to', d.starts_at));
  return public.demo_public_get(d.id);
end $$;
revoke all on function public.demo_public_reschedule(uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.demo_public_reschedule(uuid, timestamptz, jsonb) to service_role;

notify pgrst, 'reload schema';

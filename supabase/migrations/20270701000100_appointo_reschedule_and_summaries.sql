-- =============================================================================
-- Appointo: the client's rescheduling page, and the Amuwa meeting summary in the Business Associate's and HR's demo reports
-- (docs/DEMO_WHATSAPP.md "The client's reschedule page", docs/DEMO_MEETING_NOTES.md). Run after 20270628000100.
--
-- 1. A demo's own presenter may read its row. Only the client's Business Associate could, so when somebody else presents (automatic allocation) the
--    live update of a moved demo never reached the presenter's open screen.
-- 2. The client's page shows the day as it is: free, busy or closed, and the days of the whole booking period. Never why, and never whose meeting.
--    A CRM meeting the Business Associate is only invited to counts as busy, here and in the allocation.
-- 3. The earlier times of a moved demo are kept and shown, also when a colleague moved it.
-- 4. Every demo report takes the notes from the CRM's own summary engine. Nothing is asked of Gemini any more; notes it wrote before are kept and
--    still shown. Google is asked only when a meeting began and ended, where the Meeting Assistant did not measure it.
--
-- No row is changed or deleted, no column is added. Safe to run twice; the code works before and after it.
-- =============================================================================

-- ---- 1. the presenter reads their own demo ---------------------------------------------------------------------------------------------------
do $$ begin
  alter policy ba_demos_select on public.ba_demos using (
    assigned_to = (select private.my_id())
    or exists (select 1 from public.ba_contacts c where c.id = ba_demos.contact_id and private.ba_can_read(c.assigned_to, c.department_id, c.team_id)));
end $$;

-- ---- 2. who is free, and what the client sees of it ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.demo_ba_free(p_ba uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_busy jsonb DEFAULT '[]'::jsonb, p_except uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tz text := private.ba_tz(p_ba);
  v_day date := (p_start at time zone v_tz)::date;
  v_last date := ((p_end - interval '1 second') at time zone v_tz)::date;
  v_gap integer := coalesce((select c.min_gap_minutes from public.ba_capacity c where c.ba_id = p_ba), 0);
  v_max integer := coalesce((select c.max_demos_per_day from public.ba_capacity c where c.ba_id = p_ba), 6);
begin
  if not private.ba_hours_ok(p_ba, p_start, p_end) then return false; end if;
  if exists (select 1 from public.office_holidays h where h.day between v_day and v_last) then return false; end if;
  if exists (select 1 from public.leave_requests r where r.employee_id = p_ba and r.status = 'APPROVED' and r.start_date <= v_last and r.end_date >= v_day) then return false; end if;
  if exists (select 1 from public.meetings m where m.host_id = p_ba and m.status in ('REQUESTED', 'PROPOSED', 'SCHEDULED')
               and (p_except is null or m.source_id is distinct from p_except)
               and tstzrange(m.starts_at - make_interval(mins => v_gap), m.ends_at + make_interval(mins => v_gap)) && tstzrange(p_start, p_end)) then return false; end if;
  -- (20270701000100) a meeting of somebody else that this person is invited to and did not decline
  if exists (select 1 from public.meeting_attendees a join public.meetings m on m.id = a.meeting_id
              where a.profile_id = p_ba and a.response <> 'DECLINED' and m.status = 'SCHEDULED' and m.host_id <> p_ba and (p_except is null or m.source_id is distinct from p_except)
                and m.ends_at > p_start - make_interval(mins => v_gap) and m.starts_at < p_end + make_interval(mins => v_gap)) then return false; end if;
  if exists (select 1 from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED') and d.id is distinct from p_except
               and tstzrange(d.starts_at - make_interval(mins => v_gap),
                             d.ends_at + make_interval(mins => greatest(v_gap, case when d.service_code is null then 0
                               else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end)))
                   && tstzrange(p_start, p_end)) then return false; end if;
  -- a demo of another time that is being held now: this moment is taken too
  if exists (select 1 from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED') and d.id is distinct from p_except
               and d.started_at > now() - interval '4 hours' and d.ended_at is null
               and tstzrange(d.started_at, greatest(now(), d.started_at + (d.ends_at - d.starts_at)), '[]') && tstzrange(p_start, p_end)) then return false; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_busy, '[]'::jsonb)) b
              where tstzrange((b ->> 'start')::timestamptz, (b ->> 'end')::timestamptz) && tstzrange(p_start, p_end)) then return false; end if;
  if (select count(*) from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED') and d.id is distinct from p_except
        and coalesce(d.held_at, d.starts_at) >= v_day::timestamp at time zone v_tz and coalesce(d.held_at, d.starts_at) < (v_day + 1)::timestamp at time zone v_tz) >= v_max then return false; end if;
  return true;
end $function$;

-- One start time for the client: AVAILABLE, BUSY (within the working hours, but taken) or UNAVAILABLE (outside them, a break, leave, a holiday).
create or replace function private.demo_public_state(d public.ba_demos, p_start timestamptz, p_busy jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_end timestamptz := p_start + (d.ends_at - d.starts_at) + private.demo_public_buffer(d);
  v_tz text := private.ba_tz(d.assigned_to);
  v_from date := (p_start at time zone v_tz)::date;
  v_to date := ((v_end - interval '1 second') at time zone v_tz)::date;
begin
  if not private.ba_hours_ok(d.assigned_to, p_start, v_end)
     or exists (select 1 from public.office_holidays h where h.day between v_from and v_to)
     or exists (select 1 from public.leave_requests r where r.employee_id = d.assigned_to and r.status = 'APPROVED' and r.start_date <= v_to and r.end_date >= v_from) then
    return 'UNAVAILABLE';
  end if;
  return case when private.demo_ba_free(d.assigned_to, p_start, v_end, p_busy, d.id) then 'AVAILABLE' else 'BUSY' end;
end $$;
revoke all on function private.demo_public_state(public.ba_demos, timestamptz, jsonb) from public, anon, authenticated;

-- The start times of one date (in the client's time zone) that can be asked for; `main`: the half hours, which are the ones shown.
create or replace function private.demo_public_grid(p_day date, p_tz text, p_from timestamptz, p_until timestamptz, p_grid integer)
returns table (t timestamptz, main boolean) language sql stable set search_path = '' as $$
  select g, p_grid >= 1800 or mod(extract(epoch from g - (p_day::timestamp at time zone p_tz))::numeric, 1800) = 0
    from generate_series(to_timestamp(ceil(extract(epoch from greatest(p_from, p_day::timestamp at time zone p_tz)) / p_grid) * p_grid),
                         least(p_until, (p_day + 1)::timestamp at time zone p_tz) - interval '1 second', make_interval(secs => p_grid)) g
$$;
revoke all on function private.demo_public_grid(date, text, timestamptz, timestamptz, integer) from public, anon, authenticated;

-- p_day is a date in the client's time zone. p_busy: the Business Associate's Google Calendar, [{start, end}], read by the server.
--   slots  every free start time of the day (as before)
--   times  the day as it is shown: each half hour from the first to the last working time, with its state. CURRENT is the demo's own time
--   days   only without a day asked: every date of the booking period, AVAILABLE, FULL or CLOSED
create or replace function public.demo_public_slots(p_demo uuid, p_day date default null, p_busy jsonb default '[]'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.demo_settings;
  d public.ba_demos;
  v_tz text;
  v_why text;
  v_grid integer;
  v_from timestamptz;
  v_until timestamptz;
  v_day date := p_day;
  v_days jsonb;
  v_d date;
  v_state text;
  v_best text;
  v_t timestamptz;
  v_slots jsonb;
  v_times jsonb;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then raise exception 'NOT_FOUND: This link is not valid.' using errcode = 'P0001'; end if;
  v_why := private.demo_public_block(d);
  if v_why is not null then raise exception 'CONFLICT: %', v_why using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  v_tz := private.demo_public_tz(d);
  v_grid := s.slot_grid_minutes * 60;
  v_from := now() + make_interval(mins => s.min_notice_minutes);
  v_until := now() + make_interval(days => s.search_horizon_days);

  if p_day is null then
    v_days := '[]'::jsonb;
    for v_d in select g::date from generate_series((now() at time zone v_tz)::date::timestamp, (v_until at time zone v_tz)::date::timestamp, interval '1 day') g loop
      v_best := 'CLOSED';
      for v_t in select x.t from private.demo_public_grid(v_d, v_tz, v_from, v_until, v_grid) x order by x.main desc, x.t loop
        continue when v_t = d.starts_at;
        v_state := private.demo_public_state(d, v_t, p_busy);
        if v_state = 'AVAILABLE' then v_best := v_state; exit; end if;
        if v_state = 'BUSY' then v_best := 'FULL'; end if;
      end loop;
      v_days := v_days || jsonb_build_object('day', v_d, 'state', v_best);
      if v_day is null and v_best = 'AVAILABLE' then v_day := v_d; end if;
    end loop;
  end if;

  with t as materialized (
    select x.t, x.main, case when x.t = d.starts_at then 'CURRENT' else private.demo_public_state(d, x.t, p_busy) end as state
      from private.demo_public_grid(v_day, v_tz, v_from, v_until, v_grid) x),
  -- half hours; a free time between them only on a day that has no other
  shown as (select t.* from t where t.main or t.state = 'CURRENT' or (t.state = 'AVAILABLE' and not exists (select 1 from t f where f.main and f.state = 'AVAILABLE'))),
  span as (select min(w.t) as a, max(w.t) as z from shown w where w.state <> 'UNAVAILABLE')
  select coalesce((select jsonb_agg(t.t order by t.t) from t where t.state = 'AVAILABLE'), '[]'::jsonb),
         coalesce((select jsonb_agg(jsonb_build_object('at', w.t, 'state', w.state) order by w.t) from shown w, span where w.t between span.a and span.z), '[]'::jsonb)
    into v_slots, v_times;
  return jsonb_strip_nulls(jsonb_build_object('days', v_days)) || jsonb_build_object('day', v_day, 'slots', v_slots, 'times', v_times);
end $$;
revoke all on function public.demo_public_slots(uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.demo_public_slots(uuid, date, jsonb) to service_role;

-- ---- 3. the earlier times of a moved demo ----------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.ba_demo_row(d ba_demos)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'description', d.description, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'heldAt', d.held_at, 'endedAt', coalesce(d.held_until, d.ended_at),
    'mode', d.mode, 'location', d.location, 'meetingLink', d.meeting_link, 'assignedTo', d.assigned_to, 'assignee', (select p.full_name from public.profiles p where p.id = d.assigned_to),
    'internalNotes', d.internal_notes, 'status', d.status, 'rescheduleCount', d.reschedule_count,
    -- (20270701000100) the earlier times of a moved demo, oldest first
    'moves', case when d.reschedule_count > 0 then coalesce((select jsonb_agg(jsonb_build_object('from', e.data ->> 'from', 'to', e.data ->> 'to', 'at', e.at, 'byClient', e.data ->> 'by' = 'CLIENT') order by e.at, e.id)
               from public.ba_demo_events e where e.demo_id = d.id and e.kind = 'RESCHEDULED' and e.data ? 'from'), '[]'::jsonb) else '[]'::jsonb end, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes,
    'authorisedPersonAttended', d.authorised_person_attended,
    'client', (select l.name from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id),
    'company', (select l.company from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id))
$function$;

CREATE OR REPLACE FUNCTION public.ba_demo_save(p_id uuid, p_contact uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.ba_contacts;
  d public.ba_demos;
  v_start timestamptz;
  v_end timestamptz;
  v_mode text;
  v_loc text;
  v_link text;
  v_title text;
  v_old_start timestamptz;
  v_moved boolean := false;
  v_ba uuid;
begin
  perform private.require_business_associate();
  if jsonb_typeof(p_data) <> 'object' then raise exception 'VALIDATION_ERROR: The demo is not valid.' using errcode = 'P0001'; end if;
  if p_id is null then
    c := private.ba_my_contact(p_contact);
    if not private.ba_handover_eligible(c.assigned_to) then
      raise exception 'FORBIDDEN: Only Business Associates give demos. Ask your Team Lead or Department Head to reassign this client.' using errcode = '42501';
    end if;
  else
    select * into d from public.ba_demos where id = p_id for update;
    if d.id is null then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001'; end if;
    c := private.ba_my_contact(d.contact_id);
    if d.status in ('COMPLETED', 'CANCELLED') then raise exception 'CONFLICT: A % demo cannot be changed.', lower(d.status) using errcode = 'P0001'; end if;
    v_old_start := d.starts_at;
  end if;
  v_ba := coalesce(d.assigned_to, c.assigned_to);
  v_title := btrim(coalesce(p_data ->> 'title', d.title, ''));
  v_mode := coalesce(p_data ->> 'mode', d.mode);
  v_loc := nullif(btrim(coalesce(case when p_data ? 'location' then p_data ->> 'location' else d.location end, '')), '');
  v_link := nullif(btrim(coalesce(case when p_data ? 'meetingLink' then p_data ->> 'meetingLink' else d.meeting_link end, '')), '');
  begin
    v_start := coalesce((p_data ->> 'startsAt')::timestamptz, d.starts_at);
    v_end := coalesce((p_data ->> 'endsAt')::timestamptz, d.ends_at);
  exception when others then raise exception 'VALIDATION_ERROR: Enter a valid date and time.' using errcode = 'P0001';
  end;
  if length(v_title) < 1 or length(v_title) > 200 then raise exception 'VALIDATION_ERROR: Enter the demo title.' using errcode = 'P0001'; end if;
  if v_mode is null or v_mode not in ('ONLINE', 'IN_PERSON') then raise exception 'VALIDATION_ERROR: Choose Online or In person.' using errcode = 'P0001'; end if;
  if v_start is null or v_end is null then raise exception 'VALIDATION_ERROR: Enter the date and the start and end time.' using errcode = 'P0001'; end if;
  if v_end <= v_start then raise exception 'VALIDATION_ERROR: The end time must be after the start time.' using errcode = 'P0001'; end if;
  if v_end - v_start > interval '12 hours' then raise exception 'VALIDATION_ERROR: A demo can last at most 12 hours.' using errcode = 'P0001'; end if;
  if v_mode = 'IN_PERSON' and v_loc is null then raise exception 'VALIDATION_ERROR: Enter where the demo takes place.' using errcode = 'P0001'; end if;
  if v_mode = 'ONLINE' and v_loc is null and v_link is null then raise exception 'VALIDATION_ERROR: Enter the meeting platform or the meeting link.' using errcode = 'P0001'; end if;
  if v_mode = 'IN_PERSON' then v_link := null; end if;
  if v_link is not null and v_link !~* '^https?://[^\s]+$' then raise exception 'VALIDATION_ERROR: The meeting link must start with http:// or https://.' using errcode = 'P0001'; end if;
  if p_id is null or v_start is distinct from v_old_start then
    if v_start < now() - interval '5 minutes' then raise exception 'VALIDATION_ERROR: Choose a time that has not passed yet.' using errcode = 'P0001'; end if;
  end if;
  -- one person at a time: the presenter's lock and the meeting host's lock, as the booking takes them
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_ba::text));
  perform private.mtg_lock_host(v_ba);
  if exists (select 1 from public.ba_demos x where x.assigned_to = v_ba and x.status in ('SCHEDULED', 'RESCHEDULED') and x.id is distinct from p_id
               and tstzrange(x.starts_at, x.ends_at) && tstzrange(v_start, v_end)) then
    raise exception 'CONFLICT: % already % a demo at that time. Choose another time.', case when v_ba = private.my_id() then 'You' else 'The Business Associate' end,
      case when v_ba = private.my_id() then 'have' else 'has' end using errcode = 'P0001';
  end if;
  if p_id is null or v_start is distinct from d.starts_at or v_end is distinct from d.ends_at then
    if not private.demo_ba_free(v_ba, v_start, v_end + make_interval(mins => case when d.service_code is null then 0
         else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end), '[]'::jsonb, p_id) then
      raise exception 'CONFLICT: % not available at that time (outside the working hours, a blocked time, leave, a holiday, another demo or meeting, or the daily limit). Choose another time or change My availability.',
        case when v_ba = private.my_id() then 'You are' else 'The Business Associate is' end using errcode = 'P0001';
    end if;
  end if;
  if p_id is null then
    insert into public.ba_demos (contact_id, title, description, starts_at, ends_at, mode, location, meeting_link, assigned_to, internal_notes, created_by)
    values (c.id, v_title, nullif(btrim(coalesce(p_data ->> 'description', '')), ''), v_start, v_end, v_mode, v_loc, v_link, c.assigned_to, nullif(btrim(coalesce(p_data ->> 'internalNotes', '')), ''), private.my_id())
    returning * into d;
    perform private.ba_event(c.id, 'DEMO', format('Demo "%s" scheduled for %s.', d.title, to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
    perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  else
    v_moved := v_start is distinct from d.starts_at or v_end is distinct from d.ends_at;
    update public.ba_demos set title = v_title,
      description = case when p_data ? 'description' then nullif(btrim(coalesce(p_data ->> 'description', '')), '') else description end,
      starts_at = v_start, ends_at = v_end, mode = v_mode, location = v_loc, meeting_link = v_link,
      internal_notes = case when p_data ? 'internalNotes' then nullif(btrim(coalesce(p_data ->> 'internalNotes', '')), '') else internal_notes end,
      status = case when v_moved then 'RESCHEDULED' else status end, reschedule_count = reschedule_count + case when v_moved then 1 else 0 end, updated_at = now()
     where id = d.id returning * into d;
    if v_moved then
      insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, 'RESCHEDULED', private.my_id(), jsonb_build_object('from', v_old_start, 'to', d.starts_at, 'by', 'STAFF'));
      perform private.ba_event(c.id, 'DEMO', format('Demo "%s" rescheduled from %s to %s.', d.title, to_char(v_old_start at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
    end if;
  end if;
  return private.ba_demo_row(d);
end $function$;

-- ---- 4. the meeting notes of every report: the CRM's own summary --------------------------------------------------------------------------------
-- The summary of a demo written by the CRM's engine: found by the demo itself, so a demo that was moved keeps it. The one of the meeting at the demo's
-- present time first; one with words before one without.
create or replace function private.demo_summary_of(d public.ba_demos)
returns public.transcript_summaries language sql stable security definer set search_path = '' as $$
  select t.* from public.transcript_summaries t left join public.meet_sessions s on s.summary_id = t.id
   where t.demo_id = d.id and t.ba_id = d.assigned_to
   order by (coalesce(t.edited_summary, t.generated_summary) is not null) desc, (s.scheduled_start is not distinct from d.starts_at) desc, t.created_at desc limit 1
$$;
revoke all on function private.demo_summary_of(public.ba_demos) from public, anon, authenticated;

-- One part of it (summary, requirements, discussion, actionItems). A text its Business Associate edited stands alone: the engine's parts could contradict it.
-- A summary written before the engine kept its parts apart: the next steps are the statements that say so.
create or replace function private.demo_summary_part(t public.transcript_summaries, p_key text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(case
    when t.edited_summary is not null then case when p_key = 'summary' then t.edited_summary end
    when t.generated_summary is null then null
    when jsonb_typeof(t.generated_details #> array['sections', p_key]) = 'array' then
      (select string_agg(x, E'\n' order by n) from jsonb_array_elements_text(t.generated_details #> array['sections', p_key]) with ordinality e(x, n))
    when p_key = 'summary' then t.generated_summary
    when p_key = 'actionItems' and jsonb_typeof(t.generated_details -> 'evidence') = 'array' then
      (select string_agg(y.x, E'\n' order by y.n) from (select e.v ->> 'statement' as x, min(e.n) as n from jsonb_array_elements(t.generated_details -> 'evidence') with ordinality e(v, n) group by 1) y
        where y.x ~ '(committed to|agreed to proceed|requested (?!a discount))')
  end), '')
$$;
revoke all on function private.demo_summary_part(public.transcript_summaries, text) from public, anon, authenticated;

create or replace function private.demo_notes_row(d public.ba_demos)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.demo_meeting_notes;
  c public.ba_contacts;
  l public.customers;
  t public.transcript_summaries;
  s public.meet_sessions;
  v_ai boolean;
  v_later boolean;   -- the summary was edited after the notes of the report were corrected
  v_status text;
  v_note text;
  v_said text;
begin
  select * into n from public.demo_meeting_notes x where x.demo_id = d.id;
  select * into c from public.ba_contacts x where x.id = d.contact_id;
  select * into l from public.customers x where x.id = c.lead_id;
  t := private.demo_summary_of(d);
  select * into s from public.meet_sessions x where x.demo_id = d.id and x.ba_id = d.assigned_to order by (x.scheduled_start = d.starts_at) desc, x.joined_at desc nulls last limit 1;
  v_ai := coalesce(t.edited_summary, t.generated_summary) is not null;
  v_later := t.edited_summary is not null and n.edited is not null and t.edited_at > n.edited_at;
  -- (20270622000100) what the Business Associate wrote at End Demo, while there are no other notes
  v_said := case when not v_ai and n.original_text is null and n.edited is null and d.status = 'COMPLETED' then nullif(btrim(d.feedback), '') end;
  if v_ai or n.original_text is not null or n.edited is not null then
    v_status := 'SYNCED';
  elsif s.joined_at is not null and s.finalised_at is null then
    v_status := case when d.status = 'COMPLETED' then 'AWAITING_NOTES' else 'IN_PROGRESS' end;
  elsif s.summary_status in ('GENERATING', 'FAILED') and s.summary_after is not null then
    v_status := 'AWAITING_NOTES';
  elsif t.id is not null then
    v_status := 'NOTES_UNAVAILABLE'; v_note := 'Too little was said clearly to write a summary. You can still add notes yourself.';
  elsif s.summary_status = 'FAILED' then
    v_status := 'NOTES_UNAVAILABLE'; v_note := 'The summary could not be written. You can still add notes yourself.';
  elsif d.status in ('SCHEDULED', 'RESCHEDULED') and d.started_at is not null and d.ended_at is null then
    v_status := 'IN_PROGRESS';
  elsif d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now() then
    v_status := 'SCHEDULED';
  else
    v_status := 'NOTES_UNAVAILABLE';
    v_note := case when d.mode = 'IN_PERSON' then 'It was held in person. Add the notes yourself.' else 'The meeting was not transcribed. Add the notes yourself.' end;
  end if;
  return jsonb_build_object(
    'demoId', d.id, 'contactId', c.id, 'leadId', c.lead_id, 'clientName', l.name, 'businessName', l.company,
    'service', (select x.name from public.crm_services x where x.code = d.service_code),
    'scheduledStart', d.starts_at, 'scheduledEnd', d.ends_at, 'mode', d.mode, 'demoStatus', d.status, 'demoStartedAt', d.started_at,
    -- what was measured: the same meeting for all three (held_seconds is only set then)
    'actualStart', case when d.held_seconds is not null then d.held_at else n.actual_start end, 'actualEnd', case when d.held_seconds is not null then d.held_until else n.actual_end end,
    'durationSeconds', coalesce(d.held_seconds, n.duration_seconds),
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to))
  || jsonb_build_object(
    -- the person's correction, else the CRM's summary, else what Gemini wrote before
    'summary', case when v_ai and (v_later or not coalesce(n.edited ? 'summary', false)) then private.demo_summary_part(t, 'summary') else coalesce(private.demo_notes_text(n, 'summary'), v_said) end,
    'requirements', case when v_ai and not coalesce(n.edited ? 'requirements', false) then private.demo_summary_part(t, 'requirements') else private.demo_notes_text(n, 'requirements') end,
    'discussion', case when v_ai and not coalesce(n.edited ? 'discussion', false) then private.demo_summary_part(t, 'discussion') else private.demo_notes_text(n, 'discussion') end,
    'actionItems', case when v_ai and not coalesce(n.edited ? 'actionItems', false) then private.demo_summary_part(t, 'actionItems') else private.demo_notes_text(n, 'actionItems') end,
    'followUp', case when v_ai and not coalesce(n.edited ? 'followUp', false) then null else private.demo_notes_text(n, 'followUp') end,
    'nextFollowUp', c.next_follow_up, 'quotation', private.demo_notes_quotation(c.id, c.lead_id),
    'source', case when v_ai then 'AMUWA' when n.original_text is not null then 'GEMINI' when n.edited is not null or v_said is not null then 'MANUAL' end,
    'edited', n.edited is not null or t.edited_summary is not null, 'documentUrl', case when not v_ai then n.document_url end, 'summaryId', t.id,
    'syncStatus', v_status, 'syncNote', v_note, 'lastSyncAt', n.last_sync_at, 'nextCheckAt', n.next_check_at, 'autoNotes', n.auto_notes);
end $$;

CREATE OR REPLACE FUNCTION public.demo_notes_claim(p_limit integer DEFAULT 6, p_demo uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  with wanted as (
    -- (20270701000100) only when the meeting began and ended, where the Meeting Assistant did not measure it. No notes are switched on, asked for or waited for
    select n.id, 'SYNC' as kind, n.next_check_at as at
      from public.demo_meeting_notes n join public.ba_demos d on d.id = n.demo_id
      join public.google_calendar_connections g on g.profile_id = n.google_owner_id and g.status = 'CONNECTED' and g.scopes like '%/auth/meetings.space.readonly%'
     where n.next_check_at <= now() and n.meeting_code is not null and n.original_text is null and d.status <> 'CANCELLED' and (p_demo is null or n.demo_id = p_demo)
       and d.starts_at > now() - interval '29 days'
       and not exists (select 1 from public.meet_sessions s where s.demo_id = d.id and s.ba_id = d.assigned_to and s.finalised_at is not null and s.connected_seconds > 0)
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
end $function$;

notify pgrst, 'reload schema';

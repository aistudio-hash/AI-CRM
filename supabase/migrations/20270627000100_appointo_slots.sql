-- =============================================================================
-- Appointo: slots are released by themselves, hours without a fixed 10-6, and meetings counted on the day they took place
-- (docs/APPOINTO_SLOTS.md).
--
--   1. held_at: when a completed demo really took place. The booked time (starts_at) never changes; lists, counts and reports use held_at.
--   2. Hours: no fixed 10:00-18:00 and no fixed Sunday off. A Business Associate's own hours decide, with several ranges a day, Sundays,
--      times past midnight, date-specific hours and additional hours ('EXTRA', on top of the usual ones). Someone who has set nothing gets the
--      company's default, which is a setting (demo_settings.default_*), not code; Sunday is never in it unless the CEO / MD puts it there.
--   3. A demo held before its booked time gives the booked time back: at End Demo, and when the Meeting Assistant's record of a meeting with
--      the client is closed. The transcript and the summary play no part in it.
--   4. A Google event deleted by its organiser cancels the demo that is still to come. Only a deletion Google confirms counts; a completed demo
--      is never touched. The server asks Google (server/meetings/calendarCheck.ts); these functions decide.
--   5. demo_reservations_reconcile(): finds and corrects what was left behind before this migration. It is NOT run here.
--
-- Nothing is deleted: no meeting, transcript, summary, diagnostic or history row. Safe to run twice. The code works before it is run.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. When a completed demo took place
-- ---------------------------------------------------------------------------
alter table public.ba_demos add column if not exists held_at timestamptz;
comment on column public.ba_demos.held_at is 'When a COMPLETED demo really took place (the Meeting Assistant, Google''s record, or Start Demo); null until then. starts_at stays the booked time.';

create or replace function private.tg_ba_demos_held_at()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'COMPLETED' then
    new.held_at := null;
  else
    new.held_at := coalesce(
      (select min(s.joined_at) from public.meet_sessions s where s.demo_id = new.id and s.ba_id = new.assigned_to and s.scheduled_start = new.starts_at and s.meeting_status = 'COMPLETED'),
      (select n.actual_start from public.demo_meeting_notes n where n.demo_id = new.id),
      new.started_at, new.starts_at);
  end if;
  return new;
end $$;
drop trigger if exists ba_demos_held_at on public.ba_demos;
create trigger ba_demos_held_at before insert or update of status, started_at, starts_at, assigned_to, held_at on public.ba_demos
  for each row execute function private.tg_ba_demos_held_at();

-- Google's record or the Meeting Assistant's can arrive after End Demo
create or replace function private.tg_demo_held_at_later()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.ba_demos d set held_at = now() where d.id = new.demo_id and d.status = 'COMPLETED';
  return null;
end $$;
drop trigger if exists demo_notes_held_at on public.demo_meeting_notes;
create trigger demo_notes_held_at after update of actual_start on public.demo_meeting_notes
  for each row when (new.actual_start is distinct from old.actual_start) execute function private.tg_demo_held_at_later();
drop trigger if exists meet_sessions_held_at on public.meet_sessions;
create trigger meet_sessions_held_at after update of joined_at, meeting_status on public.meet_sessions
  for each row when (new.meeting_status = 'COMPLETED' and (new.joined_at is distinct from old.joined_at or old.meeting_status <> 'COMPLETED')) execute function private.tg_demo_held_at_later();

create index if not exists ba_demos_assignee_day_idx on public.ba_demos (assigned_to, (coalesce(held_at, starts_at)));

-- ---------------------------------------------------------------------------
-- 2. Working hours
-- ---------------------------------------------------------------------------
alter table public.demo_settings add column if not exists default_start time not null default '08:00';
alter table public.demo_settings add column if not exists default_end time not null default '22:00';
alter table public.demo_settings add column if not exists default_weekdays smallint[] not null default '{1,2,3,4,5,6}';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'demo_settings_default_hours_check') then
    alter table public.demo_settings add constraint demo_settings_default_hours_check
      check (default_end > default_start and default_weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]);
  end if;
end $$;
-- a demo can start at the next free time: nobody chose the half hour of notice (updated_by), it was only the first default
alter table public.demo_settings alter column min_notice_minutes set default 0;
update public.demo_settings set min_notice_minutes = 0 where id and min_notice_minutes = 30 and updated_by is null;

-- 'EXTRA': additional hours on a date, on top of that day's usual hours ('AVAILABLE' replaces them)
alter table public.ba_availability_blocks drop constraint if exists ba_availability_blocks_kind_check;
alter table public.ba_availability_blocks add constraint ba_availability_blocks_kind_check check (kind in ('AVAILABLE', 'EXTRA', 'BLOCKED', 'BREAK', 'MEETING'));
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ba_availability_blocks_extra_dated') then
    alter table public.ba_availability_blocks add constraint ba_availability_blocks_extra_dated check (kind <> 'EXTRA' or weekday is null);
  end if;
end $$;

/* Is this whole time inside the hours, and not blocked? The hours of each day it touches: the date's own hours, else the weekly ones, else the
   company's default; plus additional hours. Ranges that touch count as one, so a demo may run past midnight when both days are open. */
create or replace function private.ba_hours_ok(p_ba uuid, p_start timestamptz, p_end timestamptz)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := private.ba_tz(p_ba);
  v_day date := (p_start at time zone v_tz)::date;
  v_last date := ((p_end - interval '1 second') at time zone v_tz)::date;
  v_weekly boolean := exists (select 1 from public.meeting_availability a where a.host_id = p_ba);
  v_from timestamptz;
  v_to timestamptz;
  v_open timestamptz := p_start;   -- open from p_start up to here
  v_next timestamptz;
begin
  if p_end <= p_start or v_last - v_day > 1 then return false; end if;
  for i in 0..12 loop
    v_day := (v_open at time zone v_tz)::date;
    v_from := v_day::timestamp at time zone v_tz;
    v_to := (v_day + 1)::timestamp at time zone v_tz;
    v_next := (select max(b.ends_at) from public.ba_availability_blocks b
                where b.ba_id = p_ba and b.kind = 'EXTRA' and b.starts_at <= v_open and b.ends_at > v_open);
    if exists (select 1 from public.ba_availability_blocks b where b.ba_id = p_ba and b.kind = 'AVAILABLE' and b.starts_at >= v_from and b.starts_at < v_to) then
      v_next := greatest(v_next, (select max(b.ends_at) from public.ba_availability_blocks b
                                   where b.ba_id = p_ba and b.kind = 'AVAILABLE' and b.starts_at >= v_from and b.starts_at <= v_open and b.ends_at > v_open));
    elsif v_weekly then
      v_next := greatest(v_next, (select max((v_day::timestamp + a.end_time) at time zone v_tz) from public.meeting_availability a
                                   where a.host_id = p_ba and a.weekday = extract(dow from v_day)::int
                                     and (v_day::timestamp + a.start_time) at time zone v_tz <= v_open and (v_day::timestamp + a.end_time) at time zone v_tz > v_open));
    else
      v_next := greatest(v_next, (select (v_day::timestamp + s.default_end) at time zone v_tz from public.demo_settings s
                                   where s.id and extract(dow from v_day)::int = any (s.default_weekdays)
                                     and (v_day::timestamp + s.default_start) at time zone v_tz <= v_open and (v_day::timestamp + s.default_end) at time zone v_tz > v_open));
    end if;
    if v_next is null then return false; end if;
    v_open := v_next;
    exit when v_open >= p_end;
  end loop;
  if v_open < p_end then return false; end if;
  if exists (select 1 from public.ba_availability_blocks b where b.ba_id = p_ba and b.kind not in ('AVAILABLE', 'EXTRA') and b.starts_at is not null
               and b.starts_at < p_end and b.ends_at > p_start) then return false; end if;
  v_day := (p_start at time zone v_tz)::date;
  return not exists (select 1 from public.ba_availability_blocks b, (values (v_day), (v_last)) x(day)
                      where b.ba_id = p_ba and b.weekday = extract(dow from x.day)::int
                        and (b.valid_from is null or x.day >= b.valid_from) and (b.valid_until is null or x.day <= b.valid_until)
                        and (x.day::timestamp + b.start_time) at time zone v_tz < p_end and (x.day::timestamp + b.end_time) at time zone v_tz > p_start);
end $$;

/* Free for a demo: the hours, holidays, leave, meetings, other demos with their buffers, Google's busy times and the daily limit. A completed or
   cancelled demo never holds its booked time; a completed one counts towards the limit of the day it took place. */
create or replace function private.demo_ba_free(p_ba uuid, p_start timestamptz, p_end timestamptz, p_busy jsonb default '[]'::jsonb, p_except uuid default null)
returns boolean language plpgsql stable security definer set search_path = '' as $$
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
end $$;


-- the booker never chooses the Business Associate: a choice sent by a Telecaller or a Sales Executive is not used (an older screen may still
-- send one), the allocation decides. Kept for a manager's use of the same function.
create or replace function private.demo_chosen_ba(p_ba uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when private.my_role() = 'SUPER_ADMIN' then p_ba end
$$;

CREATE OR REPLACE FUNCTION private.demo_slots_core(p_lead uuid, p_service text, p_language text, p_client_tz text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_busy jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 10, p_ba uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.demo_settings;
  v_dur integer;
  v_buf integer;
  v_start timestamptz;
  v_until timestamptz;
  v_t timestamptz;
  v_pick record;
  v_out jsonb := '[]'::jsonb;
  v_n integer := 0;
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 96);
  v_any boolean;
begin
  perform private.demo_require_booker(p_lead);
  p_ba := private.demo_chosen_ba(p_ba);
  if not exists (select 1 from public.crm_services where code = p_service and is_active) then raise exception 'VALIDATION_ERROR: Choose the product to demo.' using errcode = 'P0001'; end if;
  if p_language is not null and lower(p_language) !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the client''s language.' using errcode = 'P0001'; end if;
  if not private.demo_valid_timezone(p_client_tz) then raise exception 'VALIDATION_ERROR: Choose the client''s time zone.' using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  select coalesce(d.duration_minutes, 45), coalesce(d.buffer_minutes, 15) into v_dur, v_buf
    from (select 1) one left join public.demo_product_settings d on d.service_code = p_service;
  select exists (select 1 from private.demo_candidates(p_lead, p_service, p_language)) into v_any;
  if not v_any then
    return jsonb_build_object('slots', '[]'::jsonb, 'durationMinutes', v_dur, 'clientTimezone', p_client_tz,
      'reason', 'No Business Associate of this lead''s department demos this product yet. Ask your Department Head to set the products of the Business Associates.');
  end if;
  -- choose-ba: only the times this Business Associate is free, when the booker chose one the allocation could pick
  if p_ba is not null and not exists (select 1 from private.demo_candidates(p_lead, p_service, p_language) x where x.ba_id = p_ba) then
    raise exception 'VALIDATION_ERROR: That Business Associate cannot give this demo: choose a Business Associate of the lead''s department who demos this product.' using errcode = 'P0001';
  end if;
  v_start := greatest(now() + make_interval(mins => s.min_notice_minutes),
                      case when p_from is null then now() else (p_from::timestamp at time zone p_client_tz) end);
  v_until := least(now() + make_interval(days => s.search_horizon_days),
                   case when p_to is null then 'infinity'::timestamptz else ((p_to + 1)::timestamp at time zone p_client_tz) end);
  v_t := to_timestamp(ceil(extract(epoch from v_start) / (s.slot_grid_minutes * 60)) * (s.slot_grid_minutes * 60));
  while v_t + make_interval(mins => v_dur) <= v_until and v_n < v_limit loop
    if p_ba is null then
      select * into v_pick from private.demo_pick(p_lead, p_service, p_language, v_t, v_t + make_interval(mins => v_dur + v_buf), p_busy);
    else
      select x.ba_id, x.speaks into v_pick from private.demo_candidates(p_lead, p_service, p_language) x
       where x.ba_id = p_ba and private.demo_ba_free(p_ba, v_t, v_t + make_interval(mins => v_dur + v_buf), coalesce(p_busy -> p_ba::text, '[]'::jsonb));
    end if;
    if v_pick.ba_id is not null then
      v_out := v_out || jsonb_build_object('start', v_t, 'end', v_t + make_interval(mins => v_dur),
        'localStart', to_char(v_t at time zone p_client_tz, 'YYYY-MM-DD"T"HH24:MI'), 'localLabel', to_char(v_t at time zone p_client_tz, 'Dy DD Mon, HH12:MI AM'),
        'needsInterpreter', not v_pick.speaks);
      v_n := v_n + 1;
    end if;
    v_t := v_t + make_interval(mins => s.slot_grid_minutes);
  end loop;
  return jsonb_build_object('slots', v_out, 'durationMinutes', v_dur, 'clientTimezone', p_client_tz,
    'reason', case when v_n = 0 and p_ba is not null then 'This Business Associate is not free in this period. Try other dates, or let the system choose the Business Associate.'
                   when v_n = 0 then 'No Business Associate is free in this period. Try other dates: the next free times are shown when you search without dates.' end);
end $function$;

CREATE OR REPLACE FUNCTION private.demo_book_core(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamp with time zone, p_key text, p_busy jsonb DEFAULT '{}'::jsonb, p_note text DEFAULT NULL::text, p_interpreter_confirmed boolean DEFAULT false, p_ba uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.demo_settings;
  l public.customers;
  c public.ba_contacts;
  d public.ba_demos;
  v_dur integer;
  v_buf integer;
  v_end timestamptz;
  v_ba uuid;
  v_speaks boolean;
  v_tried uuid[] := '{}';
  v_pick record;
  v_ba_row public.profiles;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_me_name text := (select full_name from public.profiles where id = private.my_id());
  v_cands jsonb;
  v_fixed boolean;
  v_preferred uuid;
begin
  perform private.demo_require_booker(p_lead);
  p_ba := private.demo_chosen_ba(p_ba);
  if p_key is null or length(p_key) < 8 or length(p_key) > 100 then raise exception 'VALIDATION_ERROR: The booking is missing its key.' using errcode = 'P0001'; end if;
  select * into d from public.ba_demos where idempotency_key = p_key;
  if d.id is not null then
    -- appointo: a repeated key is the same request only from the same booker for the same lead
    if d.booked_by is distinct from private.my_id()
       or not exists (select 1 from public.ba_contacts k where k.id = d.contact_id and k.lead_id = p_lead) then
      raise exception 'CONFLICT: This booking key was used already.' using errcode = 'P0001';
    end if;
    return private.demo_row(d) || jsonb_build_object('repeated', true);
  end if;
  if v_note is not null and length(v_note) > 1000 then raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.crm_services where code = p_service and is_active) then raise exception 'VALIDATION_ERROR: Choose the product to demo.' using errcode = 'P0001'; end if;
  if p_language is not null and lower(p_language) !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the client''s language.' using errcode = 'P0001'; end if;
  if not private.demo_valid_timezone(p_client_tz) then raise exception 'VALIDATION_ERROR: Choose the client''s time zone.' using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  if p_start is null or p_start < now() + make_interval(mins => greatest(s.min_notice_minutes - 5, 0)) or p_start > now() + make_interval(days => s.search_horizon_days) then
    raise exception 'VALIDATION_ERROR: Choose one of the times offered.' using errcode = 'P0001';
  end if;
  select coalesce(x.duration_minutes, 45), coalesce(x.buffer_minutes, 15) into v_dur, v_buf
    from (select 1) one left join public.demo_product_settings x on x.service_code = p_service;
  v_end := p_start + make_interval(mins => v_dur);
  select * into l from public.customers where id = p_lead for update;           -- one booking at a time per lead
  -- a second booking for the same lead while one is still coming up is refused (a double submit with a new key, two people at once)
  if exists (select 1 from public.ba_demos x join public.ba_contacts k on k.id = x.contact_id
              where k.lead_id = l.id and x.status in ('SCHEDULED', 'RESCHEDULED') and x.ends_at > now()) then
    raise exception 'CONFLICT: This lead already has a demo coming up. Reschedule that demo instead of booking another.' using errcode = 'P0001';
  end if;
  -- appointo: nobody speaks the language: the booker must confirm they interpret (never assumed)
  if p_language is not null and not coalesce(p_interpreter_confirmed, false)
     and exists (select 1 from private.demo_candidates(p_lead, p_service, lower(p_language)))
     and not exists (select 1 from private.demo_candidates(p_lead, p_service, lower(p_language)) x where x.speaks) then
    raise exception 'VALIDATION_ERROR: No Business Associate speaks the client''s language. Confirm that you will interpret, or choose another language.' using errcode = 'P0001';
  end if;
  v_preferred := private.demo_preferred_ba(p_lead, p_service, lower(p_language));
  -- choose-ba: the booker chose the Business Associate. They must be one the allocation could pick (active BA of the lead's department with
  -- the product, and a speaker when anyone speaks the language) and free with the buffer, checked inside their lock. No silent fallback to
  -- somebody else: the booker asked for this person.
  if p_ba is not null then
    select c2.ba_id, c2.speaks into v_pick from private.demo_candidates(p_lead, p_service, p_language) c2 where c2.ba_id = p_ba;
    if v_pick.ba_id is null then
      raise exception 'VALIDATION_ERROR: That Business Associate cannot give this demo: choose a Business Associate of the lead''s department who demos this product.' using errcode = 'P0001';
    end if;
    perform pg_advisory_xact_lock(hashtext('ba_demo:' || p_ba::text));
    perform private.mtg_lock_host(p_ba);
    if not private.demo_ba_free(p_ba, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> p_ba::text, '[]'::jsonb)) then
      raise exception 'CONFLICT: That Business Associate is not free at that time any more. Choose another time.' using errcode = 'P0001';
    end if;
    v_ba := p_ba;
    v_speaks := v_pick.speaks;
  end if;
  while v_ba is null loop
    select * into v_pick from private.demo_pick(p_lead, p_service, p_language, p_start, v_end + make_interval(mins => v_buf), p_busy)
     where ba_id <> all(v_tried) limit 1;
    if v_pick.ba_id is null then
      select c2.ba_id, c2.speaks into v_pick from private.demo_candidates(p_lead, p_service, p_language) c2
       where c2.ba_id <> all(v_tried) and private.demo_ba_free(c2.ba_id, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> c2.ba_id::text, '[]'::jsonb))
       limit 1;
      if v_pick.ba_id is null then
        raise exception 'CONFLICT: That time was just taken. Choose another time.' using errcode = 'P0001';
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_pick.ba_id::text));
    perform private.mtg_lock_host(v_pick.ba_id);
    if private.demo_ba_free(v_pick.ba_id, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> v_pick.ba_id::text, '[]'::jsonb)) then
      v_ba := v_pick.ba_id;
      v_speaks := v_pick.speaks;
      exit;
    end if;
    v_tried := v_tried || v_pick.ba_id;
  end loop;
  -- appointo: a guard: when someone speaks the language only speakers are candidates (a busy speaker makes the time taken), so a presenter who
  -- does not speak it means nobody does; the booker interprets only if they confirmed, whatever changes in the candidate rules later
  if p_language is not null and not v_speaks and not coalesce(p_interpreter_confirmed, false) then
    raise exception 'VALIDATION_ERROR: No Business Associate who speaks the client''s language is free at that time. Confirm that you will interpret, or choose another time.' using errcode = 'P0001';
  end if;
  select * into v_ba_row from public.profiles where id = v_ba;
  select * into c from public.ba_contacts where lead_id = l.id for update;
  -- what the choice was made from, before this booking changes the figures
  v_fixed := v_preferred is not null and v_preferred = v_ba;
  v_cands := private.demo_allocation_candidates(p_lead, p_service, lower(p_language), p_start, v_end + make_interval(mins => v_buf), p_busy, v_ba);
  if c.id is null then
    -- a new lead: the presenter becomes the client's Business Associate (the existing hand-over rules)
    begin
      insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note)
      values (l.id, v_ba_row.department_id, v_ba_row.team_id, case when private.is_telecaller() then private.my_id() end, v_ba, private.my_id(), v_note)
      returning * into c;
    exception when unique_violation then
      raise exception 'CONFLICT: This lead was just handed over. Try again.' using errcode = 'P0001';
    end;
    perform private.ba_event(c.id, 'ASSIGNED', format('Demo booked by %s; matched to %s.', v_me_name, v_ba_row.full_name));
  end if;
  update public.customers set language = coalesce(lower(p_language), language), timezone = p_client_tz, updated_at = now() where id = l.id;
  insert into public.ba_demos (contact_id, title, description, starts_at, ends_at, mode, location, assigned_to, internal_notes, created_by,
                               service_code, language, client_timezone, booked_by, booked_via, interpreter_id, idempotency_key)
  values (c.id, left(format('Demo: %s for %s', (select name from public.crm_services where code = p_service), coalesce(l.company, l.name)), 200), v_note,
          p_start, v_end, 'ONLINE', 'Google Meet', v_ba, null, private.my_id(),
          p_service, lower(p_language), p_client_tz, private.my_id(), 'PIPELINE', case when not v_speaks then private.my_id() end, p_key)
  returning * into d;
  update public.meetings set timezone = p_client_tz where source_type = 'ba_demo' and source_id = d.id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'BOOKED', private.my_id(), jsonb_build_object('ba', v_ba, 'language', lower(p_language), 'clientTimezone', p_client_tz, 'interpreter', not v_speaks, 'tried', to_jsonb(v_tried),
                                                            'bookedFrom', private.demo_booker_kind(private.my_id()), 'relationshipBa', c.assigned_to, 'preferred', v_fixed,
                                                            'chosenByBooker', p_ba is not null));
  perform private.demo_allocation_record(d, l.id, lower(p_language), v_cands, v_fixed);
  perform private.ba_event(c.id, 'DEMO', format('Demo booked by %s for %s (client time %s)%s.', v_me_name, to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'),
    to_char(d.starts_at at time zone p_client_tz, 'DD Mon YYYY HH12:MI AM'), case when c.assigned_to <> v_ba then format(', presented by %s', v_ba_row.full_name) else '' end));
  perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  if v_ba <> private.my_id() then
    perform private.notify(v_ba, 'BA_DEMO_BOOKED', 'New demo assigned',
      format('%s: %s at %s, booked by %s%s.', coalesce(l.company, l.name), (select name from public.crm_services where code = p_service),
             to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM'), v_me_name,
             case when not v_speaks then ' (the booker interprets)' else '' end), 'ba_demo', d.id);
  end if;
  -- appointo: the client's own Business Associate hears who presents their client's demo (they keep the client and the follow-up)
  if c.assigned_to <> v_ba and c.assigned_to <> private.my_id() then
    perform private.notify(c.assigned_to, 'BA_DEMO_PRESENTED_BY_OTHER', 'A colleague presents your client''s demo',
      format('%s: %s presents the demo at %s. The client stays yours.', coalesce(l.company, l.name), v_ba_row.full_name,
             to_char(d.starts_at at time zone private.ba_tz(c.assigned_to), 'DD Mon HH12:MI AM')), 'ba_contact', c.id);
  end if;
  perform private.write_audit('DEMO_BOOKED', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'ba', v_ba, 'interpreter', not v_speaks, 'chosenByBooker', p_ba is not null,
    'bookedFrom', private.demo_booker_kind(private.my_id()), 'relationshipBa', c.assigned_to));
  return private.demo_row(d);
end $function$;

CREATE OR REPLACE FUNCTION public.ba_availability_weekly_save(p_hours jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := private.my_id();
  v_before uuid[];
begin
  perform private.require_business_associate();
  if p_hours is null or jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) > 28 then
    raise exception 'VALIDATION_ERROR: Send the working hours as a list (at most 28 periods).' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_hours) = 0 then
    raise exception 'VALIDATION_ERROR: Keep at least one day open. To be away, block the dates or apply for leave.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_hours) e
              where jsonb_typeof(e -> 'weekday') <> 'number' or (e ->> 'weekday')::numeric not in (0, 1, 2, 3, 4, 5, 6)
                 or coalesce(e ->> 'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(e ->> 'end', '') !~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'
                 or (e ->> 'end')::time <= (e ->> 'start')::time) then
    raise exception 'VALIDATION_ERROR: Each period needs a day, a start and an end after the start (HH:MM).' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_hours) a, jsonb_array_elements(p_hours) b
              where a <> b and a ->> 'weekday' = b ->> 'weekday'
                and (a ->> 'start')::time < (b ->> 'end')::time and (b ->> 'start')::time < (a ->> 'end')::time) then
    raise exception 'VALIDATION_ERROR: Two periods of the same day overlap.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || me::text));
  perform private.mtg_lock_host(me);
  v_before := private.ba_demos_outside_hours(me);
  delete from public.meeting_availability where host_id = me;
  insert into public.meeting_availability (host_id, weekday, start_time, end_time)
  select me, (e ->> 'weekday')::smallint, (e ->> 'start')::time, (e ->> 'end')::time
    from jsonb_array_elements(p_hours) e;
  perform private.ba_availability_after_change(me, v_before);
  perform private.write_audit('BA_AVAILABILITY_HOURS_SAVED', 'profile', me, (select department_id from public.profiles where id = me), (select team_id from public.profiles where id = me),
    jsonb_build_object('periods', jsonb_array_length(p_hours)));
  perform private.ba_availability_changed(me, 'working hours');
  return public.ba_availability_get((now() at time zone private.ba_tz(me))::date, (now() at time zone private.ba_tz(me))::date + 6, null);
end $function$;

CREATE OR REPLACE FUNCTION public.ba_availability_block_save(p_id uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := private.my_id();
  v_tz text := private.ba_tz(me);
  b public.ba_availability_blocks;
  v_kind text := upper(coalesce(p_data ->> 'kind', ''));
  v_recurring boolean := coalesce((p_data ->> 'recurring')::boolean, false);
  v_note text := nullif(btrim(coalesce(p_data ->> 'note', '')), '');
  v_start timestamptz;
  v_end timestamptz;
  v_wd smallint;
  v_st time;
  v_et time;
  v_vf date;
  v_vu date;
  v_before uuid[];
begin
  perform private.require_business_associate();
  if v_kind not in ('AVAILABLE', 'EXTRA', 'BLOCKED', 'BREAK', 'MEETING') then raise exception 'VALIDATION_ERROR: Choose what this time is: available, blocked, break or meeting.' using errcode = 'P0001'; end if;
  if v_note is not null and length(v_note) > 300 then raise exception 'VALIDATION_ERROR: Keep the note under 300 characters.' using errcode = 'P0001'; end if;
  begin
    if v_recurring then
      if v_kind in ('AVAILABLE', 'EXTRA') then raise exception 'VALIDATION_ERROR: Weekly available time is set in the working hours; add extra hours for a particular date.' using errcode = 'P0001'; end if;
      v_wd := (p_data ->> 'weekday')::smallint;
      v_st := (p_data ->> 'startTime')::time;
      v_et := (p_data ->> 'endTime')::time;
      v_vf := nullif(p_data ->> 'validFrom', '')::date;
      v_vu := nullif(p_data ->> 'validUntil', '')::date;
      if v_wd is null or v_wd not between 0 and 6 or v_st is null or v_et is null or v_et <= v_st then
        raise exception 'VALIDATION_ERROR: Choose the day and a start before the end.' using errcode = 'P0001';
      end if;
      if v_vf is not null and v_vu is not null and v_vu < v_vf then raise exception 'VALIDATION_ERROR: The last date is before the first.' using errcode = 'P0001'; end if;
    else
      v_start := (p_data ->> 'startsAt')::timestamptz;
      v_end := (p_data ->> 'endsAt')::timestamptz;
      if v_start is null or v_end is null or v_end <= v_start then raise exception 'VALIDATION_ERROR: Choose a start before the end.' using errcode = 'P0001'; end if;
      if (v_start at time zone v_tz)::date <> ((v_end - interval '1 second') at time zone v_tz)::date then
        raise exception 'VALIDATION_ERROR: A block ends on the day it starts. Add one block per day.' using errcode = 'P0001';
      end if;
      if v_end <= now() then raise exception 'VALIDATION_ERROR: This time is already past.' using errcode = 'P0001'; end if;
      if v_start > now() + interval '365 days' then raise exception 'VALIDATION_ERROR: Plan at most a year ahead.' using errcode = 'P0001'; end if;
    end if;
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'VALIDATION_ERROR: A date or time is not valid.' using errcode = 'P0001';
  end;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || me::text));
  perform private.mtg_lock_host(me);
  if p_id is not null then
    select * into b from public.ba_availability_blocks where id = p_id and ba_id = me for update;
    if b.id is null then raise exception 'NOT_FOUND: Availability entry not found.' using errcode = 'P0001'; end if;
  end if;
  if v_kind = 'AVAILABLE' and exists (select 1 from public.ba_availability_blocks x where x.ba_id = me and x.kind = 'AVAILABLE' and x.id is distinct from p_id
                                        and x.starts_at < v_end and x.ends_at > v_start) then
    raise exception 'CONFLICT: These hours overlap other extra hours of that day. Change those instead.' using errcode = 'P0001';
  end if;
  v_before := private.ba_demos_outside_hours(me);
  if p_id is null then
    insert into public.ba_availability_blocks (ba_id, kind, starts_at, ends_at, weekday, start_time, end_time, valid_from, valid_until, note, created_by)
    values (me, v_kind, v_start, v_end, v_wd, v_st, v_et, v_vf, v_vu, v_note, me) returning * into b;
  else
    update public.ba_availability_blocks set kind = v_kind, starts_at = v_start, ends_at = v_end, weekday = v_wd, start_time = v_st, end_time = v_et,
           valid_from = v_vf, valid_until = v_vu, note = v_note, updated_at = now()
     where id = p_id returning * into b;
  end if;
  perform private.ba_availability_after_change(me, v_before);
  perform private.write_audit(case when p_id is null then 'BA_AVAILABILITY_BLOCK_ADDED' else 'BA_AVAILABILITY_BLOCK_CHANGED' end, 'ba_availability_block', b.id,
    (select department_id from public.profiles where id = me), (select team_id from public.profiles where id = me), private.ba_block_json(b));
  perform private.ba_availability_changed(me, lower(v_kind));
  return private.ba_block_json(b);
end $function$;

CREATE OR REPLACE FUNCTION public.ba_availability_get(p_from date, p_to date, p_ba uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ba uuid := coalesce(p_ba, private.my_id());
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_ba is null or p_ba = private.my_id() then
    perform private.require_business_associate();
  elsif not private.demo_can_manage(p_ba) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'VALIDATION_ERROR: Choose a period of up to 62 days.' using errcode = 'P0001'; end if;
  v_tz := private.ba_tz(v_ba);
  v_from := p_from::timestamp at time zone v_tz;
  v_to := (p_to + 1)::timestamp at time zone v_tz;
  return jsonb_build_object(
    'baId', v_ba, 'name', (select full_name from public.profiles where id = v_ba), 'timezone', v_tz, 'editable', v_ba = private.my_id(),
    'from', p_from, 'to', p_to,
    'defaultHours', not exists (select 1 from public.meeting_availability a where a.host_id = v_ba),
    -- what applies while they have set nothing themselves (demo_settings)
    'defaults', (select jsonb_build_object('start', to_char(s.default_start, 'HH24:MI'), 'end', to_char(s.default_end, 'HH24:MI'), 'weekdays', to_jsonb(s.default_weekdays)) from public.demo_settings s where s.id),
    'weekly', coalesce((select jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time)
                          from public.meeting_availability a where a.host_id = v_ba), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(private.ba_block_json(b) order by b.weekday nulls first, b.starts_at, b.start_time)
                          from public.ba_availability_blocks b where b.ba_id = v_ba
                           and ((b.starts_at is not null and b.starts_at < v_to and b.ends_at > v_from)
                                or (b.weekday is not null and (b.valid_until is null or b.valid_until >= p_from) and (b.valid_from is null or b.valid_from <= p_to)))), '[]'::jsonb),
    'demos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'startsAt', coalesce(d.held_at, d.starts_at),
                                'endsAt', case when d.held_at is null then d.ends_at else greatest(d.held_at + interval '5 minutes', coalesce(d.ended_at, d.held_at + (d.ends_at - d.starts_at))) end,
                                'status', d.status, 'title', d.title,
                                'client', coalesce(l.company, l.name), 'contactId', d.contact_id) order by coalesce(d.held_at, d.starts_at))
                         from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                        where d.assigned_to = v_ba and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED') and coalesce(d.held_at, d.starts_at) < v_to
                          and case when d.held_at is null then d.ends_at > v_from else d.held_at >= v_from end), '[]'::jsonb),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'startsAt', m.starts_at, 'endsAt', m.ends_at, 'title', m.title) order by m.starts_at)
                            from public.meetings m where m.host_id = v_ba and m.status in ('REQUESTED', 'PROPOSED', 'SCHEDULED')
                             and m.source_type is distinct from 'ba_demo' and m.starts_at < v_to and m.ends_at > v_from), '[]'::jsonb),
    'leave', coalesce((select jsonb_agg(jsonb_build_object('start', r.start_date, 'end', r.end_date) order by r.start_date)
                         from public.leave_requests r where r.employee_id = v_ba and r.status = 'APPROVED' and r.end_date >= p_from and r.start_date <= p_to), '[]'::jsonb),
    'holidays', coalesce((select jsonb_agg(h.day order by h.day) from public.office_holidays h where h.day between p_from and p_to), '[]'::jsonb),
    'demoMinutes', coalesce((select jsonb_agg(distinct coalesce(x.duration_minutes, 45)) from public.ba_product_skills s left join public.demo_product_settings x on x.service_code = s.service_code
                              where s.ba_id = v_ba and s.active), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.demo_config()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'headlineMetric', s.headline_metric, 'overrunWarningMinutes', s.overrun_warning_minutes, 'searchHorizonDays', s.search_horizon_days,
    'minNoticeMinutes', s.min_notice_minutes,
    'defaultHours', jsonb_build_object('start', to_char(s.default_start, 'HH24:MI'), 'end', to_char(s.default_end, 'HH24:MI'), 'weekdays', to_jsonb(s.default_weekdays)), 'slotGridMinutes', s.slot_grid_minutes,
    'canEditProducts', private.demo_is_ceo_or_md(), 'canEditHeadline', private.my_role() = 'SUPER_ADMIN',
    'products', coalesce((select jsonb_agg(jsonb_build_object('serviceCode', c.code, 'name', c.name,
                   'durationMinutes', coalesce(d.duration_minutes, 45), 'bufferMinutes', coalesce(d.buffer_minutes, 15), 'configured', d.service_code is not null,
                   'actual', (select case when count(*) >= 3 then jsonb_build_object('demos', count(*),
                                'medianMinutes', round((percentile_cont(0.5) within group (order by extract(epoch from x.ended_at - x.started_at) / 60))::numeric),
                                'p80Minutes', round((percentile_cont(0.8) within group (order by extract(epoch from x.ended_at - x.started_at) / 60))::numeric)) end
                                from public.ba_demos x where x.service_code = c.code and x.status = 'COMPLETED' and x.started_at is not null and x.ended_at is not null
                                 and x.started_at > now() - interval '90 days'))
                 order by c.sort_order, c.name)
                 from public.crm_services c left join public.demo_product_settings d on d.service_code = c.code where c.is_active), '[]'::jsonb))
    from public.demo_settings s where s.id);
end $function$;

CREATE OR REPLACE FUNCTION public.demo_settings_save(p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.demo_is_ceo_or_md() then raise exception 'FORBIDDEN: Only the CEO or the MD changes the demo settings.' using errcode = '42501'; end if;
  if p_data ? 'headlineMetric' and private.my_role() <> 'SUPER_ADMIN' then raise exception 'FORBIDDEN: Only the MD chooses the headline metric.' using errcode = '42501'; end if;
  begin
    update public.demo_settings set
      headline_metric = coalesce(p_data ->> 'headlineMetric', headline_metric),
      overrun_warning_minutes = coalesce((p_data ->> 'overrunWarningMinutes')::int, overrun_warning_minutes),
      search_horizon_days = coalesce((p_data ->> 'searchHorizonDays')::int, search_horizon_days),
      min_notice_minutes = coalesce((p_data ->> 'minNoticeMinutes')::int, min_notice_minutes),
      slot_grid_minutes = coalesce((p_data ->> 'slotGridMinutes')::int, slot_grid_minutes),
      sale_window_days = coalesce((p_data ->> 'saleWindowDays')::int, sale_window_days),
      default_start = coalesce((p_data #>> '{defaultHours,start}')::time, default_start),
      default_end = coalesce((p_data #>> '{defaultHours,end}')::time, default_end),
      default_weekdays = coalesce((select array_agg(distinct w::smallint order by w::smallint) from jsonb_array_elements_text(p_data #> '{defaultHours,weekdays}') w), default_weekdays),
      updated_by = private.my_id(), updated_at = now()
     where id;
  exception when check_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'VALIDATION_ERROR: A setting is out of range.' using errcode = 'P0001';
  end;
  perform private.write_audit('DEMO_SETTINGS_SAVED', 'demo_settings', null, null, null, p_data);
  return public.demo_config() || jsonb_build_object('saleWindowDays', (select sale_window_days from public.demo_settings where id));
end $function$;


-- ---------------------------------------------------------------------------
-- 3. A demo held before its booked time gives that time back
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.mtg_mirror(p_source text, p_source_id uuid, p_kind text, p_title text, p_description text, p_host uuid, p_created_by uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_mode text, p_location text, p_link text, p_status text, p_guest_email text, p_guest_name text, p_guest_phone text, p_staff_guest uuid DEFAULT NULL::uuid, p_customer uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.meetings;
  v_title text := left(coalesce(nullif(btrim(p_title), ''), private.mtg_kind_label(p_kind)), 200);
  v_link text := case when p_link ~* '^https://[^\s]+$' and length(p_link) <= 500 then p_link end;
  v_mode text := case when v_link is not null then 'ONLINE_LINK' else p_mode end;
  v_email text := case when lower(btrim(p_guest_email)) ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then lower(btrim(p_guest_email)) end;
  v_prev public.meetings;
begin
  if p_host is null or p_start is null then
    return;
  end if;
  if length(btrim(v_title)) < 2 then
    v_title := private.mtg_kind_label(p_kind);
  end if;
  select * into v_prev from public.meetings where source_type = p_source and source_id = p_source_id;
  insert into public.meetings (kind, title, description, host_id, created_by, starts_at, ends_at, timezone, mode, location, meet_link,
                               status, booked_via, source_type, source_id, customer_id)
  values (p_kind, v_title, left(p_description, 4000), p_host, p_created_by, p_start, greatest(p_end, p_start + interval '15 minutes'),
          coalesce((select timezone from public.meeting_host_settings where host_id = p_host), 'Asia/Kolkata'),
          v_mode, left(p_location, 500), v_link, p_status, 'SYSTEM', p_source, p_source_id, p_customer)
  on conflict (source_type, source_id) where source_type is not null do update set
    kind = excluded.kind, title = excluded.title, description = excluded.description, host_id = excluded.host_id,
    starts_at = excluded.starts_at, ends_at = excluded.ends_at, mode = excluded.mode, location = excluded.location,
    meet_link = coalesce(excluded.meet_link, case when excluded.mode = 'GOOGLE_MEET' then public.meetings.meet_link end),
    status = excluded.status, customer_id = coalesce(excluded.customer_id, public.meetings.customer_id),
    version = public.meetings.version + case when (public.meetings.starts_at, public.meetings.ends_at, public.meetings.status, public.meetings.title, public.meetings.host_id)
                                                   is distinct from (excluded.starts_at, excluded.ends_at, excluded.status, excluded.title, excluded.host_id) then 1 else 0 end
  returning * into m;
  if v_email is not null then
    insert into public.meeting_attendees (meeting_id, email, name, phone, role)
    values (m.id, v_email, left(p_guest_name, 200), left(p_guest_phone, 40), 'EXTERNAL') on conflict do nothing;
  end if;
  if p_staff_guest is not null and p_staff_guest <> p_host then
    insert into public.meeting_attendees (meeting_id, profile_id, role) values (m.id, p_staff_guest, 'REQUIRED') on conflict do nothing;
  end if;
  if v_prev.id is null then
    insert into public.meeting_events (meeting_id, actor_id, kind, data) values (m.id, auth.uid(), 'MIRRORED', jsonb_build_object('source', p_source));
  elsif (v_prev.starts_at, v_prev.status) is distinct from (m.starts_at, m.status) then
    insert into public.meeting_events (meeting_id, actor_id, kind, data)
    values (m.id, auth.uid(), case when m.status = 'CANCELLED' then 'CANCELLED' when m.status = 'COMPLETED' then 'UPDATED' when m.starts_at <> v_prev.starts_at then 'RESCHEDULED' else 'UPDATED' end,
            jsonb_build_object('source', p_source, 'from', v_prev.starts_at, 'to', m.starts_at));
  end if;
end $function$;

CREATE OR REPLACE FUNCTION private.mtg_mirror_ba_demo(new ba_demos)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c record;
  v_prev public.meetings;
  m public.meetings;
  v_kind text;
  -- held before its booked time: the meeting in the calendar stands where it took place, so the booked time is free there too
  v_early boolean := new.status = 'COMPLETED' and new.held_at is not null and new.ended_at is not null and new.ended_at < new.starts_at;
begin
  select coalesce(nullif(btrim(cu.email), ''), ba.profile ->> 'email') as email, coalesce(cu.name, cu.company) as name, cu.phone, cu.id as customer_id
    into c from public.ba_contacts ba left join public.customers cu on cu.id = ba.lead_id where ba.id = new.contact_id;
  select * into v_prev from public.meetings where source_type = 'ba_demo' and source_id = new.id;
  perform private.mtg_mirror('ba_demo', new.id, 'DEMO', new.title, new.description, new.assigned_to, new.created_by,
    case when v_early then new.held_at else new.starts_at end, case when v_early then least(greatest(new.ended_at, new.held_at), new.held_at + interval '12 hours') else new.ends_at end,
    case new.mode when 'IN_PERSON' then 'IN_PERSON' else 'GOOGLE_MEET' end, new.location, new.meeting_link,
    case new.status when 'CANCELLED' then 'CANCELLED' when 'COMPLETED' then 'COMPLETED' else 'SCHEDULED' end,
    c.email, c.name, c.phone, null, c.customer_id);
  -- (20270430000100) the client's e-mail for this change (one per kind and meeting version: a repeat adds nothing)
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
end $function$;
/* A meeting with the client whose record is closed (the Business Associate left, or did not come back) at least half an hour before the demo's
   booked time: the demo is completed as of that meeting. (Closer to it, both may only have been early: End Demo decides, as always.) Only when the client was seen in the meeting; a demo held at its booked time is ended by the Business Associate as
   before. Returns what it did: 'COMPLETED', 'EXTENDED' (they came back to the same meeting) or null. */
create or replace function private.demo_complete_early(p_session uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  s public.meet_sessions;
  d public.ba_demos;
begin
  select * into s from public.meet_sessions where id = p_session;
  if s.id is null or s.finalised_at is null or s.meeting_status <> 'COMPLETED' or s.joined_at is null or s.client_joined_at is null or s.ended_at is null then return null; end if;
  select * into d from public.ba_demos where id = s.demo_id for update;
  if d.id is null or d.assigned_to is distinct from s.ba_id or d.starts_at is distinct from s.scheduled_start or s.ended_at > d.starts_at - interval '30 minutes' then return null; end if;
  if d.status = 'COMPLETED' then
    if s.ended_at > d.ended_at and exists (select 1 from public.ba_demo_events e where e.demo_id = d.id and e.kind = 'COMPLETED' and e.data ->> 'by' = 'MEETING_RECORD') then
      update public.ba_demos set ended_at = s.ended_at, updated_at = now() where id = d.id;
      return 'EXTENDED';
    end if;
    return null;
  end if;
  if d.status not in ('SCHEDULED', 'RESCHEDULED') then return null; end if;
  update public.ba_demos set started_at = coalesce(started_at, s.joined_at), ended_at = greatest(s.ended_at, coalesce(started_at, s.joined_at)), status = 'COMPLETED', no_show = null, updated_at = now()
   where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'COMPLETED', s.ba_id, jsonb_build_object('by', 'MEETING_RECORD', 'session', s.id, 'heldAt', d.held_at, 'bookedFor', d.starts_at));
  perform private.ba_event(d.contact_id, 'DEMO', format('Demo "%s" held on %s, before its booked time (%s). The booked time is free again.', d.title,
    to_char(d.held_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
  perform private.ba_advance(d.contact_id, 'SCOPE_PENDING', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING', 'DEMO_SCHEDULED']);
  insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, data, priority)
  values (d.assigned_to, 'BA_DEMO_HELD_EARLY', 'Demo completed before its booked time',
    format('%s: the meeting is recorded as completed and %s is free again. If the decision maker attended, tick it on the Demos page. If the client still wants a demo, book a new time.',
           coalesce((select coalesce(l.company, l.name) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id), d.title),
           to_char(d.starts_at at time zone private.ba_tz(d.assigned_to), 'DD Mon, HH12:MI AM')), 'ba_demo', d.id, '{}'::jsonb, 'normal');
  return 'COMPLETED';
end $$;

CREATE OR REPLACE FUNCTION private.meet_session_finish(p_session uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- the meeting is over: a demo held before its booked time is completed and that time is free, whatever became of the transcript
  if v_final then perform private.demo_complete_early(s.id); end if;
  return jsonb_build_object('sessionId', s.id, 'meetingStatus', s.meeting_status, 'transcriptStatus', s.transcript_status, 'summaryStatus', s.summary_status, 'summaryId', s.summary_id, 'connectedSeconds', s.connected_seconds);
end $function$;


-- ---------------------------------------------------------------------------
-- 4. Google events deleted by their organiser
-- ---------------------------------------------------------------------------
/* One row per connected calendar that holds demos: when it was last compared with Google, and the notification channel Google keeps for it. */
create table if not exists public.demo_calendar_checks (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  checked_at timestamptz,
  /* the last comparison Google answered */ ok_at timestamptz,
  error text check (length(error) <= 300),
  /* Google said something changed */ changed_at timestamptz,
  channel_id uuid unique,
  channel_resource text check (length(channel_resource) <= 300),
  channel_expires_at timestamptz,
  channel_retry_at timestamptz,
  channel_error text check (length(channel_error) <= 300),
  updated_at timestamptz not null default now()
);
alter table public.demo_calendar_checks enable row level security;
revoke all on public.demo_calendar_checks from public, anon, authenticated;
create index if not exists meetings_demo_event_idx on public.meetings (starts_at) where source_type = 'ba_demo' and google_event_id is not null and status = 'SCHEDULED';

/* The calendars to compare with Google now, with the events that should be in them. p_people: only these, when their last comparison is older than
   p_max_age seconds (before free times are offered). Taking one marks it, so two runs never compare the same calendar at once. */
create or replace function public.demo_calendar_due(p_limit integer default 10, p_people uuid[] default null, p_max_age integer default 240)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_people uuid[];
begin
  if p_people is null then
    -- an event that could not be removed or freed is tried again for a month, a few times a day
    update public.meetings m set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now()
     where m.source_type = 'ba_demo' and m.status in ('CANCELLED', 'COMPLETED') and m.google_event_id is not null and m.google_sync_status = 'FAILED'
       and m.google_sync_attempts >= 6 and m.google_sync_after < now() - interval '4 hours' and m.updated_at > now() - interval '30 days';
  end if;
  insert into public.demo_calendar_checks (profile_id)
  select distinct coalesce(m.google_owner_id, m.host_id) from public.meetings m
   where m.source_type = 'ba_demo' and m.google_event_id is not null and m.status = 'SCHEDULED' and m.starts_at > now() - interval '12 hours' and m.ends_at > now()
     and (p_people is null or m.host_id = any (p_people))
  on conflict do nothing;
  with due as (
    select k.profile_id from public.demo_calendar_checks k
     where (k.checked_at is null or k.checked_at < now() - make_interval(secs => greatest(10, p_max_age)) or k.changed_at > k.checked_at)
       and (p_people is null or k.profile_id = any (p_people)
            or exists (select 1 from public.meetings m where m.source_type = 'ba_demo' and m.google_event_id is not null and m.status = 'SCHEDULED' and m.ends_at > now()
                         and m.host_id = any (p_people) and m.google_owner_id = k.profile_id))
       and private.mtg_connected(k.profile_id)
     order by (k.changed_at > k.checked_at) desc nulls last, k.checked_at nulls first
     limit greatest(1, least(coalesce(p_limit, 10), 30)) for update skip locked),
  taken as (update public.demo_calendar_checks k set checked_at = now(), updated_at = now() from due where k.profile_id = due.profile_id returning k.profile_id)
  select array_agg(profile_id) into v_people from taken;
  return coalesce((select jsonb_agg(jsonb_build_object('profileId', x.id, 'events',
      coalesce((select jsonb_agg(jsonb_build_object('meetingId', m.id, 'eventId', m.google_event_id, 'calendarId', coalesce(m.google_calendar_id, 'primary'), 'startsAt', m.starts_at, 'endsAt', m.ends_at) order by m.starts_at)
                  from public.meetings m where m.source_type = 'ba_demo' and m.google_event_id is not null and m.status = 'SCHEDULED' and m.starts_at > now() - interval '12 hours' and m.ends_at > now()
                   and coalesce(m.google_owner_id, m.host_id) = x.id), '[]'::jsonb)))
    from unnest(v_people) x(id)), '[]'::jsonb);
end $$;

/* Google confirmed that this event is gone. p_proof: 'CANCELLED' (Google still knows it, as cancelled) or 'MISSING' (Google does not know it: only
   proof when the calendar is the same one it was written to). A demo that is still to come is cancelled, which frees its slot; every other state is
   left exactly as it is. Answers: RELEASED; KEPT (not pending any more, or being held); RECREATE (moved in the CRM after the last sync: the new time
   needs a new event); UNCONFIRMED; STALE (not this demo's event any more). */
create or replace function public.demo_event_deleted(p_meeting uuid, p_event text, p_owner uuid, p_proof text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  m public.meetings;
  d public.ba_demos;
begin
  if p_proof is null or p_proof not in ('CANCELLED', 'MISSING') then raise exception 'VALIDATION_ERROR: Say how Google answered.' using errcode = 'P0001'; end if;
  select x.source_id into d.id from public.meetings x where x.id = p_meeting and x.source_type = 'ba_demo';
  if d.id is null then return 'STALE'; end if;
  -- the demo first, then its meeting: the order every other change of a demo takes them in
  select * into d from public.ba_demos where id = d.id for update;
  select * into m from public.meetings where id = p_meeting for update;
  if d.id is null or m.google_event_id is distinct from p_event or coalesce(m.google_owner_id, m.host_id) is distinct from p_owner then return 'STALE'; end if;
  if p_proof = 'MISSING' and not exists (select 1 from public.google_calendar_connections g where g.profile_id = p_owner and g.status = 'CONNECTED' and g.connected_at <= m.google_synced_at) then
    return 'UNCONFIRMED';
  end if;
  if d.status not in ('SCHEDULED', 'RESCHEDULED') or d.ends_at <= now()
     or (d.started_at is not null and d.ended_at is null)
     or exists (select 1 from public.meet_sessions s where s.demo_id = d.id and s.joined_at is not null and s.finalised_at is null and s.scheduled_start = d.starts_at) then
    return 'KEPT';
  end if;
  if exists (select 1 from public.meeting_events e where e.meeting_id = m.id and e.kind = 'RESCHEDULED' and e.created_at > m.google_synced_at) then return 'RECREATE'; end if;
  -- nothing is left at Google to remove
  update public.meetings set google_event_id = null, google_calendar_id = null, google_owner_id = null where id = m.id;
  update public.ba_demos set status = 'CANCELLED', updated_at = now() where id = d.id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'CANCELLED', p_owner, jsonb_build_object('by', 'GOOGLE_CALENDAR', 'event', p_event, 'bookedFor', d.starts_at));
  perform private.ba_event(d.contact_id, 'DEMO', format('Demo "%s" cancelled: its event was deleted in Google Calendar. %s is free again.', d.title,
    to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
  if not exists (select 1 from public.ba_demos x where x.contact_id = d.contact_id and x.status in ('SCHEDULED', 'RESCHEDULED')) then
    perform private.ba_advance(d.contact_id, 'IN_PROGRESS', array['DEMO_SCHEDULED']);
  end if;
  insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, data, priority)
  values (d.assigned_to, 'BA_DEMO_CALENDAR_DELETED', 'Demo cancelled from Google Calendar',
    format('%s, %s: the event was deleted in Google Calendar, so the demo is cancelled and the time is free. If that was a mistake, book it again.', d.title,
           to_char(d.starts_at at time zone private.ba_tz(d.assigned_to), 'DD Mon, HH12:MI AM')), 'ba_demo', d.id, '{}'::jsonb, 'urgent');
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (p_owner, 'DEMO_CANCELLED_IN_GOOGLE', 'ba_demo', d.id, jsonb_build_object('meeting', m.id, 'event', p_event, 'proof', p_proof, 'startsAt', d.starts_at));
  return 'RELEASED';
end $$;

create or replace function private.uuid_or_null(p text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

/* Events in this calendar that carry one of our demos' marks but are not that demo's event any more: a second copy, or one left by a demo that was
   cancelled. The server checks each one again at Google before it removes it. */
create or replace function public.demo_calendar_strays(p_owner uuid, p_events jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('meetingId', m.id, 'eventId', e ->> 'eventId')), '[]'::jsonb)
    from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) e
    join public.meetings m on m.id = private.uuid_or_null(e ->> 'meetingId') and m.source_type = 'ba_demo'
   where m.google_sync_status not in ('PENDING', 'FAILED') and m.updated_at < now() - interval '2 minutes'
     and (case when m.status = 'SCHEDULED' then m.google_event_id is not null and m.google_event_id <> e ->> 'eventId'
               when m.status = 'CANCELLED' then true
               when m.status = 'COMPLETED' then m.google_event_id is distinct from e ->> 'eventId' else false end)
$$;

/* How a comparison ended. An error changes nothing about any demo: it is only written down. */
create or replace function public.demo_calendar_checked(p_profile uuid, p_error text default null)
returns void language sql security definer set search_path = '' as $$
  update public.demo_calendar_checks set ok_at = case when p_error is null then now() else ok_at end, error = left(p_error, 300), updated_at = now() where profile_id = p_profile
$$;

/* Google's notification channels: who needs one (none, or it ends within a day), what Google answered, and which calendar a notification is about. */
create or replace function public.demo_calendar_channels_due(p_limit integer default 3)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  with due as (
    select k.profile_id from public.demo_calendar_checks k
     where coalesce(k.channel_expires_at, '-infinity') < now() + interval '1 day' and coalesce(k.channel_retry_at, '-infinity') < now()
       and k.checked_at > now() - interval '1 day' and private.mtg_connected(k.profile_id)
     order by k.channel_expires_at nulls first limit greatest(1, least(coalesce(p_limit, 3), 20)) for update skip locked),
  taken as (update public.demo_calendar_checks k set channel_retry_at = now() + interval '1 hour' from due where k.profile_id = due.profile_id returning k.profile_id)
  select coalesce(jsonb_agg(profile_id), '[]'::jsonb) into v from taken;
  return v;
end $$;
create or replace function public.demo_calendar_channel_saved(p_profile uuid, p_channel uuid, p_resource text, p_expires timestamptz, p_error text default null)
returns void language sql security definer set search_path = '' as $$
  update public.demo_calendar_checks set
      channel_id = case when p_error is null then p_channel else channel_id end, channel_resource = case when p_error is null then left(p_resource, 300) else channel_resource end,
      channel_expires_at = case when p_error is null then p_expires else channel_expires_at end,
      channel_error = left(p_error, 300), channel_retry_at = case when p_error is null then null else now() + interval '12 hours' end, updated_at = now()
   where profile_id = p_profile
$$;
create or replace function public.demo_calendar_changed(p_channel uuid)
returns uuid language sql security definer set search_path = '' as $$
  update public.demo_calendar_checks set changed_at = clock_timestamp(), updated_at = now() where channel_id = p_channel returning profile_id
$$;

-- ---------------------------------------------------------------------------
-- 5. What was left behind before this migration (run by hand; see docs/APPOINTO_SLOTS.md)
-- ---------------------------------------------------------------------------
/* Lists (p_apply = false) or corrects (true) demos whose booked time is still taken although the meeting is over or cancelled. Nothing is deleted, no
   transcript, summary or diagnostic is touched, and a second run finds nothing more. p_client: only clients whose name or business contains it. */
create or replace function public.demo_reservations_reconcile(p_apply boolean default false, p_client text default null)
returns table (problem text, client text, business_associate text, booked_for text, held_on text, demo_status text, correction text)
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_q text := nullif(btrim(coalesce(p_client, '')), '');
  v_ist constant text := 'Asia/Kolkata';
  v_fmt constant text := 'DD Mon YYYY HH12:MI AM';
begin
  for r in
    with x as (
      select d.*, m.id as m_id, m.status as m_status, m.starts_at as m_start, m.google_event_id as m_event, m.google_sync_status as m_sync,
             coalesce(l.company, l.name) as who, p.full_name as ba,
             (select s.id from public.meet_sessions s where s.demo_id = d.id and s.ba_id = d.assigned_to and s.scheduled_start = d.starts_at and s.finalised_at is not null
                 and s.meeting_status = 'COMPLETED' and s.client_joined_at is not null and s.joined_at is not null and s.ended_at <= d.starts_at - interval '30 minutes') as s_id
        from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id join public.profiles p on p.id = d.assigned_to
        left join public.meetings m on m.source_type = 'ba_demo' and m.source_id = d.id
       where v_q is null or l.name ilike '%' || v_q || '%' or l.company ilike '%' || v_q || '%')
    select x.*, case
        when x.status in ('SCHEDULED', 'RESCHEDULED') and x.s_id is not null then 'HELD_EARLY_STILL_BOOKED'
        when x.status = 'COMPLETED' and x.ended_at < x.starts_at and x.m_start = x.starts_at then 'COMPLETED_EARLY_STILL_IN_CALENDAR'
        when x.status = 'COMPLETED' and x.m_status = 'SCHEDULED' then 'COMPLETED_STILL_OCCUPIED'
        when x.status = 'CANCELLED' and x.m_status <> 'CANCELLED' then 'CANCELLED_STILL_OCCUPIED'
        when x.status = 'CANCELLED' and x.m_event is not null and x.ends_at > now() and x.m_sync not in ('PENDING', 'NOT_CONNECTED') then 'CANCELLED_STILL_IN_CALENDAR'
        when x.status in ('SCHEDULED', 'RESCHEDULED') and x.ends_at > now() and x.m_id is not null and x.m_start <> x.starts_at then 'MOVED_STILL_AT_OLD_TIME'
        when x.status in ('SCHEDULED', 'RESCHEDULED') and x.ends_at > now() and exists (select 1 from public.ba_demos y where y.contact_id = x.contact_id and y.id <> x.id
               and y.status in ('SCHEDULED', 'RESCHEDULED') and y.ends_at > now()) then 'SECOND_BOOKING' end as what
      from x order by x.starts_at, x.id
  loop
    continue when r.what is null;
    problem := r.what; client := r.who; business_associate := r.ba;
    booked_for := to_char(r.starts_at at time zone v_ist, v_fmt); demo_status := r.status;
    correction := case r.what
      when 'HELD_EARLY_STILL_BOOKED' then 'completed as of the meeting; booked time freed'
      when 'COMPLETED_EARLY_STILL_IN_CALENDAR' then 'calendar entry moved to when it was held; booked time freed'
      when 'COMPLETED_STILL_OCCUPIED' then 'booked time freed'
      when 'CANCELLED_STILL_OCCUPIED' then 'booked time freed'
      when 'CANCELLED_STILL_IN_CALENDAR' then 'Google event removed at the next sync'
      when 'MOVED_STILL_AT_OLD_TIME' then 'old time freed; calendar follows the new time'
      else 'none: two demos are coming up for this client; cancel the one that is not wanted' end;
    if p_apply then
      if r.what = 'HELD_EARLY_STILL_BOOKED' then
        perform private.demo_complete_early(r.s_id);
      elsif r.what = 'CANCELLED_STILL_IN_CALENDAR' then
        update public.meetings set google_sync_status = 'PENDING', google_sync_attempts = 0, google_sync_after = now() where id = r.m_id;
      elsif r.what <> 'SECOND_BOOKING' then
        -- saving the demo again brings its calendar entry in line with it
        update public.ba_demos set updated_at = now() where id = r.id;
      end if;
      if r.what <> 'SECOND_BOOKING' then
        insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
        values (null, 'DEMO_RESERVATION_RECONCILED', 'ba_demo', r.id, jsonb_build_object('problem', r.what, 'bookedFor', r.starts_at, 'statusBefore', r.status));
      end if;
    end if;
    select to_char(d.held_at at time zone v_ist, v_fmt), d.status into held_on, demo_status from public.ba_demos d where d.id = r.id;
    held_on := coalesce(held_on, (select to_char(s.joined_at at time zone v_ist, v_fmt) from public.meet_sessions s where s.id = r.s_id));
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Lists, counts and reports: a completed demo on the day it took place (definitions unchanged but for the date)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.ba_demo_live(p_people uuid[], p_from date, p_to date, p_client text DEFAULT NULL::text)
 RETURNS TABLE(demo_id uuid, ba_id uuid, demo_day date, held_at timestamp with time zone, was_held boolean, was_missed boolean, held_seconds integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as (
    select d.id, d.assigned_to, d.contact_id, d.starts_at, (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date as d_day,
           coalesce(n.actual_start, d.held_at, d.started_at, d.starts_at) as d_at,
           -- Google's time in the meeting; without it, Start to End as tapped in Appointo
           coalesce(n.duration_seconds, case when d.ended_at > d.started_at and d.ended_at - d.started_at < interval '8 hours'
                                             then extract(epoch from d.ended_at - d.started_at)::integer end) as secs
      from public.ba_demos d
      join public.ba_contacts c on c.id = d.contact_id
      join public.customers l on l.id = c.lead_id
      left join public.demo_meeting_notes n on n.demo_id = d.id
     where d.assigned_to = any (p_people)
       and coalesce(d.held_at, d.starts_at) >= p_from::timestamp at time zone 'Asia/Kolkata' and coalesce(d.held_at, d.starts_at) < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
       and (p_client is null or l.name ilike p_client or l.company ilike p_client)
       -- it took place: recorded as Completed, or Google's record shows the meeting (and nobody recorded that the client did not come)
       and (d.status = 'COMPLETED' or (d.status <> 'CANCELLED' and d.no_show is distinct from 'CLIENT' and n.actual_end is not null))
  ), u as (
    -- the same client booked twice for the same moment is one meeting: the one with a known length, else the first
    select x.*, row_number() over (partition by x.contact_id, x.starts_at order by x.secs is null, x.id) as copy from x)
  select u.id, u.assigned_to, u.d_day, u.d_at, true, false, u.secs from u where u.copy = 1
$function$;

CREATE OR REPLACE FUNCTION private.ba_demo_rows(p_ba uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg((private.demo_notes_row(d) - 'documentUrl') || jsonb_build_object('noShow', d.no_show) order by coalesce(d.held_at, d.starts_at), d.id), '[]'::jsonb)
    from (select x.* from public.ba_demos x where x.assigned_to = p_ba
             and coalesce(x.held_at, x.starts_at) >= p_from::timestamp at time zone 'Asia/Kolkata' and coalesce(x.held_at, x.starts_at) < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
           order by coalesce(x.held_at, x.starts_at), x.id limit 300) d
$function$;

CREATE OR REPLACE FUNCTION private.ba_demo_summary(p_ba uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('demosScheduled', x.total, 'demosConducted', x.done, 'durationSeconds', x.secs, 'demosMissed', x.missed,
      'proposalsSent', f.v -> 'proposalsSent', 'amountProposed', f.v -> 'amountProposed', 'amountReceived', f.v -> 'amountReceived', 'followUps', f.v -> 'followUps')
    from (select count(*) as total, count(*) filter (where d.status = 'COMPLETED') as done,
                 coalesce(sum(n.duration_seconds) filter (where d.status = 'COMPLETED'), 0) as secs,
                 count(*) filter (where d.status = 'CANCELLED' or (d.no_show is not null and d.status <> 'COMPLETED')) as missed
            from public.ba_demos d left join public.demo_meeting_notes n on n.demo_id = d.id
           where d.assigned_to = p_ba
             and coalesce(d.held_at, d.starts_at) >= p_from::timestamp at time zone 'Asia/Kolkata' and coalesce(d.held_at, d.starts_at) < (p_to + 1)::timestamp at time zone 'Asia/Kolkata') x,
         (select private.perf_employee(p_ba, 'BUSINESS_ASSOCIATE', p_from, p_to) as v) f
$function$;

CREATE OR REPLACE FUNCTION private.perf_employee(p_profile uuid, p_designation text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_croc jsonb;
  v_scheduled integer;
  v_attempted integer;
  v_given integer;
  v_leads integer;
  v_followups integer;
  v_props integer;
  v_proposed numeric;
  v_received numeric;
  v_visits integer;
  v_shops integer;
  v_demos integer;
  v_set uuid[];
begin
  if p_designation = 'TELECALLER' then
    v_croc := private.perf_croc(p_profile, p_from, p_to);
    select count(*) filter (where d.status <> 'CANCELLED'),
           count(*) filter (where d.status = 'COMPLETED' or d.no_show = 'CLIENT')
      into v_scheduled, v_attempted
      from (select distinct r.id from private.croc_demo_rows(p_profile) r where r.starts_at >= v_start and r.starts_at < v_end) x
      join public.ba_demos d on d.id = x.id;
    return jsonb_build_object(
      'calls', case when (v_croc ->> 'available')::boolean then v_croc -> 'calls' end,
      'callSeconds', case when (v_croc ->> 'available')::boolean then v_croc -> 'callSeconds' end,
      'hotLeads', case when (v_croc ->> 'available')::boolean then v_croc -> 'hotLeads' end,
      'demosScheduled', v_scheduled, 'demosAttempted', v_attempted);
  elsif p_designation = 'BUSINESS_ASSOCIATE' then
    v_croc := private.perf_croc(p_profile, p_from, p_to);
    select count(distinct c.lead_id) into v_leads from public.ba_contacts c where c.assigned_to = p_profile and c.assigned_at >= v_start and c.assigned_at < v_end;
    select count(distinct d.id) into v_given from public.ba_demos d where d.assigned_to = p_profile and d.status = 'COMPLETED' and coalesce(d.held_at, d.starts_at) >= v_start and coalesce(d.held_at, d.starts_at) < v_end;
    select count(distinct (e.contact_id, (e.created_at at time zone 'Asia/Kolkata')::date)) into v_followups
      from public.ba_contact_events e where e.actor_id = p_profile and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end;
    select count(*), coalesce(sum(x.total), 0) into v_props, v_proposed from private.perf_proposals(v_start, v_end) x where x.sent_by = p_profile;
    select coalesce(sum(y.amount), 0) into v_received
      from (select distinct pay.id, pay.amount from public.customer_payments pay
              join public.ba_contacts c on c.lead_id = pay.customer_id and c.assigned_to = p_profile
             where pay.status = 'VERIFIED' and pay.verified_at >= v_start and pay.verified_at < v_end) y;
    return jsonb_build_object(
      'connectedCalls', case when (v_croc ->> 'available')::boolean then v_croc -> 'connected' end,
      'leads', v_leads,
      'callSeconds', case when (v_croc ->> 'available')::boolean then v_croc -> 'callSeconds' end,
      'demosGiven', v_given, 'proposalsSent', v_props, 'followUps', v_followups, 'amountProposed', v_proposed, 'amountReceived', v_received);
  else
    v_set := coalesce((select array_agg(s.lead_id) from private.perf_se_leads(array[p_profile]) s), '{}');
    select count(distinct (v.lead_id, v.visit_date)) into v_visits
      from public.lead_visits v where v.employee_id = p_profile and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED') and v.visit_date between p_from and p_to;
    select count(distinct l) into v_shops from (
      select v.lead_id as l from public.lead_visits v where v.employee_id = p_profile and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED') and v.visit_date between p_from and p_to
      union all
      select c.lead_id from public.field_lead_captures c where c.created_by = p_profile and c.created_at >= v_start and c.created_at < v_end) z;
    select count(distinct d.id) into v_demos
      from public.ba_contacts c join public.ba_demos d on d.contact_id = c.id
     where c.lead_id = any(v_set) and d.status <> 'CANCELLED' and coalesce(d.held_at, d.starts_at) >= v_start and coalesce(d.held_at, d.starts_at) < v_end;
    select count(*), coalesce(sum(x.total), 0) into v_props, v_proposed from private.perf_proposals(v_start, v_end) x where x.lead_id = any(v_set);
    select coalesce(sum(y.amount), 0) into v_received
      from (select distinct pay.id, pay.amount from public.customer_payments pay
             where pay.customer_id = any(v_set) and pay.status = 'VERIFIED' and pay.verified_at >= v_start and pay.verified_at < v_end) y;
    return jsonb_build_object('uniqueVisits', v_visits, 'demos', v_demos, 'shopsCovered', v_shops, 'proposalsSent', v_props,
                              'amountProposed', v_proposed, 'amountReceived', v_received);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION private.croc_demo_rows(p_profile uuid)
 RETURNS TABLE(id uuid, starts_at timestamp with time zone, status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- the demos the person gives (a Business Associate)
  select d.id, coalesce(d.held_at, d.starts_at), d.status from public.ba_demos d where d.assigned_to = p_profile
  union
  -- a Telecaller's own leads (the owner is the Telecaller)
  select d.id, coalesce(d.held_at, d.starts_at), d.status
    from public.profiles me
    join public.customers l on l.owner_id = me.id
    join public.ba_contacts c on c.lead_id = l.id
    join public.ba_demos d on d.contact_id = c.id
   where me.id = p_profile and me.sales_sub_role = 'TELECALLER'
  union
  -- the hand-overs that recorded the Telecaller, when the lead's owner is not a Telecaller (otherwise that owner is the lead's Telecaller)
  select d.id, coalesce(d.held_at, d.starts_at), d.status
    from public.profiles me
    join public.ba_contacts c on c.telecaller_id = me.id
    join public.customers l on l.id = c.lead_id
    join public.ba_demos d on d.contact_id = c.id
   where me.id = p_profile and me.sales_sub_role = 'TELECALLER'
     and not exists (select 1 from public.profiles o where o.id = l.owner_id and o.sales_sub_role = 'TELECALLER')
$function$;

CREATE OR REPLACE FUNCTION private.demo_perf_row(p_profile uuid, p_role text, p_week date, p_window integer, p_headline text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from timestamptz := p_week::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_week + 7)::timestamp at time zone 'Asia/Kolkata';
  v_booked integer;
  v_due integer;
  v_held integer;
  v_completed integer;
  v_client_ns integer;
  v_ba_ns integer;
  v_sales integer;
  v_long integer := 0;
  v_handbacks integer := 0;
  v_calls integer;
  v_show numeric;
  v_sale_rate numeric;
  v_head numeric;
  p public.profiles;
  l public.staff_locale;
begin
  select * into p from public.profiles where id = p_profile;
  select * into l from public.staff_locale where profile_id = p_profile;
  if p_role = 'TELECALLER' then
    select count(*) into v_booked from public.ba_demos d where d.booked_by = p_profile and d.created_at >= v_from and d.created_at < v_to;
    select count(*) filter (where coalesce(d.held_at, d.starts_at) < now()),
           count(*) filter (where d.started_at is not null),
           count(*) filter (where d.status = 'COMPLETED' and d.authorised_person_attended),
           count(*) filter (where d.no_show = 'CLIENT'),
           count(*) filter (where d.no_show = 'BA' and d.started_at is null),
           count(*) filter (where private.demo_led_to_sale(d, p_window))
      into v_due, v_held, v_completed, v_client_ns, v_ba_ns, v_sales
      from public.ba_demos d where d.booked_by = p_profile and coalesce(d.held_at, d.starts_at) >= v_from and coalesce(d.held_at, d.starts_at) < v_to;
    select w.actual_calls into v_calls from public.telecaller_weekly_performance w where w.profile_id = p_profile and w.week_start = p_week;
  else
    v_booked := null;
    select count(*) filter (where coalesce(d.held_at, d.starts_at) < now()),
           count(*) filter (where d.started_at is not null),
           count(*) filter (where d.status = 'COMPLETED' and d.authorised_person_attended),
           count(*) filter (where d.no_show = 'CLIENT'),
           count(*) filter (where d.no_show = 'BA' and d.started_at is null),
           count(*) filter (where private.demo_led_to_sale(d, p_window))
      into v_due, v_held, v_completed, v_client_ns, v_ba_ns, v_sales
      from public.ba_demos d where d.assigned_to = p_profile and coalesce(d.held_at, d.starts_at) >= v_from and coalesce(d.held_at, d.starts_at) < v_to;
    select count(*) filter (where e.kind = 'RUNNING_LONG') into v_long
      from public.ba_demo_events e join public.ba_demos d on d.id = e.demo_id where d.assigned_to = p_profile and e.at >= v_from and e.at < v_to;
    select count(*) into v_handbacks from public.ba_demo_events e
     where e.kind = 'HANDED_BACK' and e.data ->> 'from' = p_profile::text and e.at >= v_from and e.at < v_to;
  end if;
  -- a client who did not come is not the BA's / telecaller's show; a BA who did not start is not the client's
  v_show := case when v_held + v_client_ns > 0 then round(100.0 * v_held / (v_held + v_client_ns), 1) end;
  v_sale_rate := case when v_completed > 0 then round(100.0 * v_sales / v_completed, 1) end;
  v_head := case p_headline
    when 'DEMOS_COMPLETED' then v_completed
    when 'DEMOS_BOOKED' then coalesce(v_booked, v_due)
    when 'SHOW_RATE' then v_show
    when 'DEMO_TO_SALE' then v_sale_rate end;
  return jsonb_build_object('profileId', p.id, 'name', p.full_name,
    'department', (select dd.name from public.departments dd where dd.id = p.department_id), 'departmentId', p.department_id,
    'language', l.language_codes[1], 'country', l.country,
    'peerGroup', coalesce(upper(l.language_codes[1]), '—') || ' · ' || coalesce(l.country, '—'),
    'booked', v_booked, 'due', v_due, 'held', v_held, 'completed', v_completed, 'clientNoShows', v_client_ns, 'baNoShows', v_ba_ns,
    'showRate', v_show, 'sales', v_sales, 'demoToSale', v_sale_rate, 'calls', v_calls, 'runningLong', case when p_role = 'BA' then v_long end,
    'handBacks', case when p_role = 'BA' then v_handbacks end,
    'headline', v_head,
    -- nothing to count (no demo due and none booked): not evaluated, never a low performer
    'evaluated', coalesce(v_booked, 0) + v_due > 0 and v_head is not null);
end $function$;

CREATE OR REPLACE FUNCTION private.demo_led_to_sale(d ba_demos, p_window integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.status = 'COMPLETED' and exists (
    select 1 from public.ba_contacts c join public.customers l on l.id = c.lead_id
     where c.id = d.contact_id and l.customer_since is not null
       and l.customer_since >= (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date and l.customer_since <= (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date + p_window)
$function$;

CREATE OR REPLACE FUNCTION public.perf_demo_meetings(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_department uuid DEFAULT NULL::uuid, p_designation text DEFAULT NULL::text, p_profile uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  w record;
  v_people uuid[];
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);
  select coalesce(array_agg(r.profile_id), '{}') into v_people from private.perf_roster(p_department, p_designation, p_profile) r where r.designation = 'BUSINESS_ASSOCIATE';
  return (
    with x as (select d.id, d.starts_at, count(*) over () as n from public.ba_demos d left join public.demo_meeting_notes m on m.demo_id = d.id
                where d.assigned_to = any (v_people) and coalesce(d.held_at, d.starts_at) >= w.o_start and coalesce(d.held_at, d.starts_at) < w.o_end and d.status <> 'CANCELLED'
                  and (d.status = 'COMPLETED' or m.actual_end is not null or m.edited is not null)
                order by coalesce(d.held_at, d.starts_at) desc, d.id limit 300)
    select jsonb_build_object('total', coalesce(max(x.n), 0),
      'items', coalesce(jsonb_agg(private.demo_notes_row(d) - 'documentUrl' - 'discussion' order by coalesce(d.held_at, d.starts_at) desc, d.id), '[]'::jsonb))
      from x join public.ba_demos d on d.id = x.id);
end $function$;

CREATE OR REPLACE FUNCTION public.demo_notes_for_report(p_report uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
begin
  select * into r from public.work_reports where id = p_report;
  if r.id is null or (r.status = 'DRAFT' and r.author_id is distinct from auth.uid()) or not private.can_view_report(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  return coalesce((select jsonb_agg(private.demo_notes_row(d) - 'documentUrl' order by coalesce(d.held_at, d.starts_at)) from public.ba_demos d
    left join public.demo_meeting_notes n on n.demo_id = d.id
   where d.assigned_to = r.author_id and d.status <> 'CANCELLED' and (d.status = 'COMPLETED' or n.actual_end is not null or n.edited is not null)
     and coalesce(d.held_at, d.starts_at) >= r.period_start::timestamp at time zone 'Asia/Kolkata' and coalesce(d.held_at, d.starts_at) < (r.period_end + 1)::timestamp at time zone 'Asia/Kolkata'), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.demo_notes_daily_draft(p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'demos', coalesce((select jsonb_agg(private.demo_notes_row(d) order by coalesce(d.held_at, d.starts_at)) from public.ba_demos d
                          where d.assigned_to = me and d.status = 'COMPLETED' and coalesce(d.held_at, d.starts_at) >= v_start and coalesce(d.held_at, d.starts_at) < v_end), '[]'::jsonb),
      -- Google shows the meeting took place, but its outcome is not recorded: the Business Associate decides it, nothing is assumed
      'outcomeToRecord', coalesce((select jsonb_agg(coalesce(l.company, l.name) order by coalesce(d.held_at, d.starts_at)) from public.ba_demos d
                          join public.demo_meeting_notes n on n.demo_id = d.id join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                          where d.assigned_to = me and d.status in ('SCHEDULED', 'RESCHEDULED') and n.actual_end is not null
                            and coalesce(d.held_at, d.starts_at) >= v_start and coalesce(d.held_at, d.starts_at) < v_end), '[]'::jsonb),
      'quotationsPrepared', coalesce((select jsonb_agg(client order by first_at) from qn where first_at >= v_start and first_at < v_end), '[]'::jsonb),
      'quotationsSent', coalesce((select jsonb_agg(client order by sent_at) from qn where sent_at >= v_start and sent_at < v_end), '[]'::jsonb),
      'followUpsDone', coalesce((select jsonb_agg(distinct coalesce(l.company, l.name)) from public.ba_contact_events e
                          join public.ba_contacts c on c.id = e.contact_id join public.customers l on l.id = c.lead_id
                          where e.actor_id = me and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end), '[]'::jsonb),
      'quotationsToPrepare', coalesce((select jsonb_agg(distinct coalesce(l.company, l.name)) from public.ba_demos d
                          join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                          where d.assigned_to = me and d.status = 'COMPLETED' and coalesce(d.held_at, d.starts_at) >= v_end - interval '30 days' and coalesce(d.held_at, d.starts_at) < v_end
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
end $function$;

CREATE OR REPLACE FUNCTION public.demo_notes_list(p_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      select d.id, coalesce(d.held_at, d.starts_at) as starts_at from public.ba_demos d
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
end $function$;

CREATE OR REPLACE FUNCTION public.ba_assigned_calls(p_from date, p_to date, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := private.my_id();
  v_from timestamptz;
  v_to timestamptz;
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
begin
  perform private.require_business_associate();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'VALIDATION_ERROR: Choose a period of up to a year.' using errcode = 'P0001'; end if;
  v_from := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  return (
    with links as (
      select c.id as contact_id, l.name, l.company, k.connection_id, k.external_lead_id
        from public.ba_contacts c join public.customers l on l.id = c.lead_id
        join public.crocodial_crm_lead_links k on k.customer_id = l.id
       where c.assigned_to = me),
    calls as (
      select x.*, lk.contact_id, lk.name, lk.company, private.croc_person_at(x.connection_id, x.called_by_ext, x.call_at) as person
        from links lk join public.crocodial_ext_calls x on x.connection_id = lk.connection_id and x.lead_ext = lk.external_lead_id
       where x.call_at >= v_from and x.call_at < v_to)
    select jsonb_build_object(
      'from', p_from, 'to', p_to, 'linkedClients', (select count(distinct contact_id) from links),
      'totals', (select jsonb_build_object('total', count(*), 'connected', count(*) filter (where connected is true), 'missed', count(*) filter (where call_type = 'missed'),
                                            'talkSeconds', coalesce(sum(duration_seconds) filter (where connected is true), 0),
                                            'mine', count(*) filter (where person = me), 'others', count(*) filter (where person is distinct from me)) from calls),
      'followupsDue', (select count(*) from links lk join public.crocodial_ext_followups f on f.connection_id = lk.connection_id and f.lead_ext = lk.external_lead_id
                        where not coalesce(f.done, false) and f.scheduled_at < v_to),
      'demos', (select jsonb_build_object(
                  'scheduled', count(*) filter (where d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now()),
                  'completed', count(*) filter (where d.status = 'COMPLETED' and coalesce(d.held_at, d.starts_at) >= v_from and coalesce(d.held_at, d.starts_at) < v_to),
                  'pending', count(*) filter (where d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at <= now()))
                  from public.ba_demos d where d.assigned_to = me),
      'total', (select count(*) from calls), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(jsonb_build_object('at', x.call_at, 'type', x.call_type, 'connected', x.connected, 'seconds', x.duration_seconds,
                                  'contactId', x.contact_id, 'client', coalesce(x.company, x.name),
                                  'by', coalesce((select p.full_name from public.profiles p where p.id = x.person), 'Not attributed'), 'byMe', x.person = me) order by x.call_at desc)
                           from (select * from calls order by call_at desc, external_id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb)));
end $function$;

CREATE OR REPLACE FUNCTION public.ba_dashboard_metrics()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me uuid := private.my_id();
  v_today date := private.hr_today();
begin
  perform private.require_business_associate();
  return jsonb_build_object('today', v_today,
    'totalAssignedLeads', (select count(*) from public.ba_contacts c where c.assigned_to = v_me),
    'hotLeads', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me and l.lead_temperature = 'HOT'),
    'mediocreLeads', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me and l.lead_temperature = 'WARM'),
    'coldLeads', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me and l.lead_temperature = 'COLD'),
    'pendingDemos', (select count(*) from public.ba_contacts c where c.assigned_to = v_me and c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED')),
    'upcomingDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now()),
    'todaysDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED')
                      and (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date = v_today),
    'completedDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status = 'COMPLETED'),
    'cancelledDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status = 'CANCELLED'),
    'pendingFollowUps', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id
                          where c.assigned_to = v_me and private.ba_follow_up_due(c, l, v_today)));
end $function$;

CREATE OR REPLACE FUNCTION public.ba_demos_list(p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_status text DEFAULT NULL::text, p_contact uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_business_associate();
  if p_status is not null and p_status not in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED') then raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(private.ba_demo_row(d) order by coalesce(d.held_at, d.starts_at))
    from public.ba_demos d
   where d.assigned_to = private.my_id() and (p_contact is null or d.contact_id = p_contact) and (p_status is null or d.status = p_status)
     and coalesce(d.held_at, d.starts_at) >= coalesce(p_from, now() - interval '1 month') and coalesce(d.held_at, d.starts_at) < coalesce(p_to, now() + interval '3 months')), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION private.ba_board_ok(d ba_demos, c ba_contacts, l customers, o jsonb, p_filter text, p_today date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case p_filter
    when 'ALL' then true
    when 'TELECALLER' then o ->> 'kind' = 'TELECALLER'
    when 'FIELD_VISIT' then o ->> 'kind' = 'FIELD_VISIT'
    when 'TODAY' then (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date = p_today and d.status <> 'CANCELLED'
    when 'UPCOMING' then d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now()
    when 'COMPLETED' then d.status = 'COMPLETED'
    when 'PENDING' then d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at <= now()
    when 'RESCHEDULED' then d.status = 'RESCHEDULED' or coalesce(d.reschedule_count, 0) > 0
    when 'CANCELLED' then d.status = 'CANCELLED'
    when 'CONVERTED' then l.lifecycle_stage in ('POTENTIAL', 'ONBOARDING', 'CUSTOMER') or c.stage in ('CONVERSION_SUBMITTED', 'COMPLETED')
    when 'HOT' then l.lead_temperature = 'HOT'
    when 'WARM' then l.lead_temperature = 'WARM'
    when 'COLD' then l.lead_temperature = 'COLD'
    else false end
$function$;

CREATE OR REPLACE FUNCTION public.ba_demo_board(p_filter text DEFAULT 'ALL'::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := private.my_id();
  v_filter text := upper(coalesce(p_filter, 'ALL'));
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 50));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform private.require_business_associate();
  if v_filter not in ('ALL', 'TELECALLER', 'FIELD_VISIT', 'TODAY', 'UPCOMING', 'COMPLETED', 'PENDING', 'RESCHEDULED', 'CANCELLED', 'CONVERTED', 'HOT', 'WARM', 'COLD') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = 'P0001';
  end if;
  if v_q is not null and length(v_q) > 100 then raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = 'P0001'; end if;
  return (
    with mine as (
      select d, c, l, private.lead_origin(l.id, c) as o
        from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
       where d.assigned_to = me
         and (v_q is null or l.name ilike '%' || v_q || '%' or l.company ilike '%' || v_q || '%' or l.phone ilike '%' || v_q || '%')),
    picked as (select * from mine m where private.ba_board_ok(m.d, m.c, m.l, m.o, v_filter, v_today))
    select jsonb_build_object(
      'filter', v_filter, 'page', v_page, 'pageSize', v_size, 'total', (select count(*) from picked),
      'cards', (select jsonb_build_object(
          'total', count(*),
          'today', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'TODAY', v_today)),
          'upcoming', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'UPCOMING', v_today)),
          'completed', count(*) filter (where (m.d).status = 'COMPLETED'),
          'pending', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'PENDING', v_today)),
          'rescheduled', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'RESCHEDULED', v_today)),
          'cancelled', count(*) filter (where (m.d).status = 'CANCELLED'),
          'converted', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'CONVERTED', v_today)),
          'telecaller', count(*) filter (where m.o ->> 'kind' = 'TELECALLER'),
          'fieldVisit', count(*) filter (where m.o ->> 'kind' = 'FIELD_VISIT'),
          'hot', count(*) filter (where (m.l).lead_temperature = 'HOT'),
          'warm', count(*) filter (where (m.l).lead_temperature = 'WARM'),
          'cold', count(*) filter (where (m.l).lead_temperature = 'COLD')) from mine m),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', (p.d).id, 'contactId', (p.c).id, 'leadId', (p.l).id, 'startsAt', (p.d).starts_at, 'endsAt', (p.d).ends_at, 'status', (p.d).status,
          'lifecycle', private.demo_lifecycle(p.d, p.c, p.l), 'demoStatus', (p.c).demo_status,
          'mode', (p.d).mode, 'location', (p.d).location, 'language', (p.d).language, 'service', (select s.name from public.crm_services s where s.code = (p.d).service_code),
          'meetingLink', coalesce((p.d).meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = (p.d).id)),
          'rescheduleCount', coalesce((p.d).reschedule_count, 0), 'heldAt', (p.d).held_at, 'startedAt', (p.d).started_at, 'endedAt', (p.d).ended_at, 'feedback', (p.d).feedback,
          'client', jsonb_build_object('name', (p.l).name, 'company', (p.l).company, 'phone', (p.l).phone, 'category', (p.l).business_category,
                                       'temperature', (p.l).lead_temperature, 'callStatus', (p.l).call_status, 'nextFollowUpAt', (p.l).next_follow_up_at,
                                       'stage', (p.l).lifecycle_stage, 'language', (p.l).language),
          'requirements', coalesce((p.c).requirements, (select v.requirements from public.lead_visits v where v.lead_id = (p.l).id and v.requirements is not null order by v.created_at desc limit 1)),
          'origin', p.o,
          'fieldVisit', (select jsonb_build_object('count', count(*), 'lastAt', max(coalesce(v.completed_at, v.created_at)),
                                 'lastOutcome', (array_agg(v.outcome order by coalesce(v.completed_at, v.created_at) desc))[1],
                                 'lastNotes', (array_agg(v.notes order by coalesce(v.completed_at, v.created_at) desc))[1])
                           from public.lead_visits v where v.lead_id = (p.l).id and v.status <> 'CANCELLED' having count(*) > 0),
          'crocodial', (select jsonb_build_object('calls', count(x.external_id), 'connected', count(x.external_id) filter (where x.connected is true),
                                 'talkSeconds', coalesce(sum(x.duration_seconds) filter (where x.connected is true), 0), 'lastCallAt', max(x.call_at),
                                 'externalStatus', max(e.status))
                          from public.crocodial_crm_lead_links k
                          left join public.crocodial_ext_leads e on e.connection_id = k.connection_id and e.external_id = k.external_lead_id
                          left join public.crocodial_ext_calls x on x.connection_id = k.connection_id and x.lead_ext = k.external_lead_id
                         where k.customer_id = (p.l).id having count(k.id) > 0),
          'allocationReason', (select a.reason from public.demo_allocations a where a.demo_id = (p.d).id))
          order by case when (p.d).status in ('SCHEDULED', 'RESCHEDULED') and (p.d).ends_at > now() then 0 else 1 end,
                   case when (p.d).status in ('SCHEDULED', 'RESCHEDULED') and (p.d).ends_at > now() then (p.d).starts_at end asc,
                   coalesce((p.d).held_at, (p.d).starts_at) desc)
        from (select * from picked q
               order by case when (q.d).status in ('SCHEDULED', 'RESCHEDULED') and (q.d).ends_at > now() then 0 else 1 end,
                        case when (q.d).status in ('SCHEDULED', 'RESCHEDULED') and (q.d).ends_at > now() then (q.d).starts_at end asc,
                        coalesce((q.d).held_at, (q.d).starts_at) desc, (q.d).id
               limit v_size offset (v_page - 1) * v_size) p), '[]'::jsonb)));
end $function$;

CREATE OR REPLACE FUNCTION public.demo_day(p_day date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tz text := coalesce((select l.timezone from public.staff_locale l where l.profile_id = private.my_id()),
                        (select h.timezone from public.meeting_host_settings h where h.host_id = private.my_id()), 'Asia/Kolkata');
  v_day date := coalesce(p_day, (now() at time zone v_tz)::date);
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return jsonb_build_object('day', v_day, 'timezone', v_tz,
    'items', coalesce((select jsonb_agg(private.demo_day_row(d) order by coalesce(d.held_at, d.starts_at)) from public.ba_demos d
                        where d.assigned_to = private.my_id() and (coalesce(d.held_at, d.starts_at) at time zone v_tz)::date = v_day and d.status <> 'CANCELLED'), '[]'::jsonb),
    -- (20270622000100) the coming days, the next 50; a demo of another day that is running comes first. Only beside today's list
    'upcoming', case when p_day is null then coalesce((select jsonb_agg(private.demo_day_row(u.d) order by u.running desc, (u.d).starts_at) from (
        select d, d.started_at is not null as running from public.ba_demos d
         where d.assigned_to = private.my_id() and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ended_at is null
           and (d.starts_at at time zone v_tz)::date <> v_day
           and (d.starts_at > now() or d.started_at is not null)
         order by (d.started_at is not null) desc, d.starts_at limit 50) u), '[]'::jsonb) else '[]'::jsonb end);
end $function$;

CREATE OR REPLACE FUNCTION private.tc_appointo_day(c ba_contacts)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (coalesce((select coalesce(d.held_at, d.starts_at) from public.ba_demos d where d.contact_id = c.id and d.status <> 'CANCELLED' order by coalesce(d.held_at, d.starts_at) desc limit 1),
                   c.demo_status_changed_at, c.updated_at) at time zone 'Asia/Kolkata')::date
$function$;

CREATE OR REPLACE FUNCTION private.demo_rank_facts(p_ba uuid, p_lead uuid, p_language text, p_start timestamp with time zone)
 RETURNS TABLE(lang_rank integer, worked_with_client boolean, category_demos integer, week_load integer, upcoming integer, day_load integer, last_demo timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    coalesce((select min(case e ->> 'level' when 'NATIVE' then 0 when 'FLUENT' then 1 when 'WORKING' then 2 else 3 end)
                from public.staff_locale l cross join lateral jsonb_array_elements(l.languages) e
               where l.profile_id = p_ba and p_language is not null and lower(e ->> 'code') = lower(p_language)), case when p_language is null then 0 else 3 end),
    exists (select 1 from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.lead_id = p_lead and d.assigned_to = p_ba),
    (select count(*)::int from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers x on x.id = c.lead_id
      where d.assigned_to = p_ba and d.status = 'COMPLETED' and d.starts_at > now() - interval '365 days'
        and x.business_category is not null
        and lower(x.business_category) = lower((select l.business_category from public.customers l where l.id = p_lead))),
    (select count(*)::int from public.ba_demos d where d.assigned_to = p_ba and d.status <> 'CANCELLED'
        and coalesce(d.held_at, d.starts_at) >= date_trunc('week', p_start) and coalesce(d.held_at, d.starts_at) < date_trunc('week', p_start) + interval '7 days'),
    (select count(*)::int from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at >= now()),
    (select count(*)::int from public.ba_demos d where d.assigned_to = p_ba and d.status <> 'CANCELLED'
        and (coalesce(d.held_at, d.starts_at) at time zone private.ba_tz(p_ba))::date = (p_start at time zone private.ba_tz(p_ba))::date),
    (select max(coalesce(d.held_at, d.starts_at)) from public.ba_demos d where d.assigned_to = p_ba and d.status <> 'CANCELLED')
$function$;

CREATE OR REPLACE FUNCTION private.demo_rematch_pick(d ba_demos)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.ba_id from private.demo_candidates_open(coalesce(d.service_code, ''), d.language) c
   where c.ba_id <> d.assigned_to
     and exists (select 1 from public.profiles p join public.ba_contacts k on k.id = d.contact_id where p.id = c.ba_id and p.department_id = k.department_id)
     and private.demo_ba_free(c.ba_id, d.starts_at, d.ends_at + make_interval(mins => coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15)), '[]'::jsonb, d.id)
   order by (select count(*) from public.ba_demos x where x.assigned_to = c.ba_id and x.status <> 'CANCELLED'
               and coalesce(x.held_at, x.starts_at) >= date_trunc('week', d.starts_at) and coalesce(x.held_at, x.starts_at) < date_trunc('week', d.starts_at) + interval '7 days'),
            (select max(coalesce(x.held_at, x.starts_at)) from public.ba_demos x where x.assigned_to = c.ba_id and x.status <> 'CANCELLED') nulls first, c.ba_id
   limit 1
$function$;

CREATE OR REPLACE FUNCTION public.sales_role_person(p_role text, p_profile uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  per record;
  p record;
  st record;
  v_on boolean;
  v_records jsonb;
  v_daily jsonb;
  v_calls jsonb := '[]'::jsonb;
begin
  perform private.require_sales_head();
  if p_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE') then
    raise exception 'VALIDATION_ERROR: Choose TELECALLER or BUSINESS_ASSOCIATE.' using errcode = '22023';
  end if;
  select * into p from private.sales_role_people(p_role) x where x.id = p_profile;
  if p.id is null then
    raise exception 'NOT_FOUND: This person is not in your Sales teams.' using errcode = 'P0002';
  end if;
  select * into per from private.sales_role_period(p_from, p_to);
  select * into st from private.croc_person_state(p.id);
  v_on := st.o_enabled and st.o_available;

  -- the Crocodial call log of the period (the same calls the figures count), newest first; numbers masked as everywhere else
  if v_on then
    select coalesce(jsonb_agg(z order by (z ->> 'callAt') desc), '[]'::jsonb) into v_calls from (
      select jsonb_build_object('id', c.external_id, 'callAt', c.call_at, 'type', c.call_type, 'connected', c.connected, 'durationSeconds', c.duration_seconds,
                                'contactName', coalesce(nullif(btrim(c.contact_name), ''), l.name), 'phone', private.croc_mask(c.phone_number),
                                'leadStatus', l.status) as z
        from private.croc_person_calls(p.id, per.o_start, per.o_end) c
        left join public.crocodial_ext_leads l on l.connection_id = c.connection_id and l.external_id = c.lead_ext
       order by c.call_at desc limit 500) q;
  end if;

  if p_role = 'TELECALLER' then
    select coalesce(jsonb_agg(jsonb_build_object('day', (d at time zone 'Asia/Kolkata')::date,
             'calls', case when v_on then (select count(*) from private.croc_person_calls(p.id, d, d + interval '1 day') c where c.call_type = 'outgoing') end,
             'connected', case when v_on then (select count(*) from private.croc_person_calls(p.id, d, d + interval '1 day') c where c.call_type = 'outgoing' and c.connected) end,
             'leads', (select count(*) from public.customers x where (x.owner_id = p.id or x.created_by = p.id) and x.created_at >= d and x.created_at < d + interval '1 day'),
             'converted', (select count(*) from public.ba_contacts b where b.telecaller_id = p.id and b.created_at >= d and b.created_at < d + interval '1 day'))
             order by d), '[]'::jsonb) into v_daily
      from generate_series(per.o_start, per.o_end - interval '1 day', interval '1 day') d;
    select jsonb_build_object(
      'calls', v_calls,
      'leads', coalesce((select jsonb_agg(z order by (z ->> 'createdAt') desc) from (
          select jsonb_build_object('id', x.id, 'name', x.name, 'company', x.company, 'stage', x.lifecycle_stage, 'leadStatus', x.lead_status,
                                    'convertedTo', (select pb.full_name from public.ba_contacts b join public.profiles pb on pb.id = b.assigned_to where b.lead_id = x.id),
                                    'createdAt', x.created_at) as z
            from public.customers x
           where (x.owner_id = p.id or x.created_by = p.id) and x.created_at >= per.o_start and x.created_at < per.o_end
           order by x.created_at desc limit 500) q), '[]'::jsonb)
    ) into v_records;
  else
    select coalesce(jsonb_agg(jsonb_build_object('day', (d at time zone 'Asia/Kolkata')::date,
             'assigned', (select count(*) from public.ba_contacts b where b.assigned_to = p.id and b.assigned_at >= d and b.assigned_at < d + interval '1 day'),
             'demos', (select count(*) from public.ba_demos m where m.assigned_to = p.id and m.status <> 'CANCELLED' and coalesce(m.held_at, m.starts_at) >= d and coalesce(m.held_at, m.starts_at) < d + interval '1 day'),
             'demosCompleted', (select count(*) from public.ba_demos m where m.assigned_to = p.id and m.status = 'COMPLETED' and coalesce(m.held_at, m.starts_at) >= d and coalesce(m.held_at, m.starts_at) < d + interval '1 day'),
             'deals', (select count(*) from public.customers x where (x.id in (select b.lead_id from public.ba_contacts b where b.assigned_to = p.id) or x.owner_id = p.id)
                         and x.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and x.stage_changed_at >= d and x.stage_changed_at < d + interval '1 day'))
             order by d), '[]'::jsonb) into v_daily
      from generate_series(per.o_start, per.o_end - interval '1 day', interval '1 day') d;
    select jsonb_build_object(
      'calls', v_calls,
      'contacts', coalesce((select jsonb_agg(z order by (z ->> 'assignedAt') desc) from (
          select jsonb_build_object('id', b.id, 'name', x.name, 'company', x.company, 'stage', b.stage, 'assignedAt', b.assigned_at,
                                    'telecaller', (select t.full_name from public.profiles t where t.id = b.telecaller_id)) as z
            from public.ba_contacts b join public.customers x on x.id = b.lead_id
           where b.assigned_to = p.id and b.assigned_at >= per.o_start and b.assigned_at < per.o_end order by b.assigned_at desc limit 500) q), '[]'::jsonb),
      'demos', coalesce((select jsonb_agg(z order by (z ->> 'startsAt') desc) from (
          select jsonb_build_object('id', m.id, 'title', m.title, 'client', x.name, 'startsAt', coalesce(m.held_at, m.starts_at), 'mode', m.mode, 'status', m.status) as z
            from public.ba_demos m join public.ba_contacts b on b.id = m.contact_id join public.customers x on x.id = b.lead_id
           where m.assigned_to = p.id and coalesce(m.held_at, m.starts_at) >= per.o_start and coalesce(m.held_at, m.starts_at) < per.o_end order by coalesce(m.held_at, m.starts_at) desc limit 500) q), '[]'::jsonb),
      'quotations', coalesce((select jsonb_agg(z order by (z ->> 'finalizedAt') desc) from (
          select distinct on (q.quotation_no)
                 jsonb_build_object('id', q.id, 'number', q.quotation_no, 'revision', q.revision, 'client', x.name, 'total', q.total, 'finalizedAt', q.finalized_at) as z
            from public.ba_quotations q join public.ba_contacts b on b.id = q.contact_id join public.customers x on x.id = b.lead_id
           where b.assigned_to = p.id and q.status = 'FINAL' and q.finalized_at >= per.o_start and q.finalized_at < per.o_end
           order by q.quotation_no, q.revision desc limit 500) q2), '[]'::jsonb),
      'deals', coalesce((select jsonb_agg(z order by (z ->> 'closedAt') desc) from (
          select jsonb_build_object('id', x.id, 'name', x.name, 'company', x.company, 'stage', x.lifecycle_stage,
                                    'dealAmount', coalesce(x.deal_amount, x.agreed_amount), 'closedAt', x.stage_changed_at) as z
            from public.customers x
           where (x.id in (select b.lead_id from public.ba_contacts b where b.assigned_to = p.id) or x.owner_id = p.id)
             and x.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and x.stage_changed_at >= per.o_start and x.stage_changed_at < per.o_end
           order by x.stage_changed_at desc limit 500) q), '[]'::jsonb)
    ) into v_records;
  end if;

  return jsonb_build_object(
    'role', p_role, 'from', per.o_from, 'to', per.o_to,
    'person', jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email, 'phone', p.phone, 'employeeCode', p.employee_code, 'status', p.status,
                                 'teamId', p.team_id, 'teamName', p.team_name, 'teamLeadId', p.lead_id, 'teamLeadName', p.lead_name, 'joinedAt', p.joined_at),
    'metrics', private.sales_role_metrics(p_role, p.id, per.o_start, per.o_end),
    'crocodial', jsonb_build_object('state', case when not st.o_enabled then 'OFF' when not st.o_available then 'NOT_SYNCED' else 'ON' end,
                                    'lastSyncAt', st.o_last_ok, 'stale', st.o_enabled and st.o_stale),
    'daily', v_daily,
    'records', v_records);
end $function$;

CREATE OR REPLACE FUNCTION public.income_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  v_today date := private.office_today();
  v_month date := date_trunc('month', private.office_today())::date;
  v_start date;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  v_start := private.incentive_start_date(me.id);
  return (
    with mine as (select * from public.earnings where profile_id = me.id and status = 'EARNED')
    select jsonb_build_object(
      'startsOn', v_start,
      'eligible', v_today >= v_start,
      'today', coalesce((select sum(amount) from mine where (earned_at at time zone 'Asia/Kolkata')::date = v_today), 0),
      'month', coalesce((select sum(amount) from mine where (earned_at at time zone 'Asia/Kolkata')::date >= v_month), 0),
      'total', coalesce((select sum(amount) from mine), 0),
      -- earned minus what was paid out (phase 2: 20270123000100); available also takes off the open request
      'balance', coalesce((select sum(amount) from mine), 0) - private.payout_withdrawn(me.id),
      'withdrawn', private.payout_withdrawn(me.id),
      'available', private.payout_available(me.id),
      'withdrawOpensOn', private.payout_opens_on(me.id),
      'withdrawOpen', coalesce(private.payout_opens_on(me.id) <= v_today, false),
      'startAfterDays', (select start_after_days from public.incentive_settings where id),
      'openRequest', (select private.payout_request_json(r, true) from public.payout_requests r
                       where r.profile_id = me.id and r.status in ('REQUESTED', 'PROCESSING') limit 1),
      'targets', coalesce((
        select jsonb_agg(jsonb_build_object('ruleId', r.id, 'name', r.name, 'serviceName', s.name, 'targetUnits', r.target_units,
                 'unitsDone', coalesce((select round(sum(f), 2) from (select max(e.fraction) as f from mine e where e.rule_id = r.id group by e.event_ref) u), 0))
                 order by r.created_at)
          from public.incentive_rules r left join public.crm_services s on s.code = r.service_code
         where r.event_type = 'SALE_PAID' and r.target_units is not null and private.incentive_rule_active(r, now())
           and private.incentive_amount(r.id, me.id) > 0), '[]'::jsonb),
      'activity', jsonb_build_object(
        'businessThisMonth', coalesce((select sum(p.amount) from public.customer_payments p join public.customers c on c.id = p.customer_id
                                        where c.owner_id = me.id and p.status = 'VERIFIED' and (p.paid_at at time zone 'Asia/Kolkata')::date >= v_month), 0),
        'demosCompletedThisMonth', (select count(*) from public.ba_demos d join public.ba_contacts bc on bc.id = d.contact_id
                                     where d.status = 'COMPLETED' and (d.assigned_to = me.id or bc.telecaller_id = me.id)
                                       and (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date >= v_month),
        'visitsCompletedThisMonth', (select count(*) from public.lead_visits v
                                      where v.employee_id = me.id and v.status = 'COMPLETED' and (v.completed_at at time zone 'Asia/Kolkata')::date >= v_month)))
  );
end $function$;

CREATE OR REPLACE FUNCTION private.ba_demo_row(d ba_demos)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'description', d.description, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'heldAt', d.held_at, 'endedAt', d.ended_at,
    'mode', d.mode, 'location', d.location, 'meetingLink', d.meeting_link, 'assignedTo', d.assigned_to, 'assignee', (select p.full_name from public.profiles p where p.id = d.assigned_to),
    'internalNotes', d.internal_notes, 'status', d.status, 'rescheduleCount', d.reschedule_count, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes,
    'authorisedPersonAttended', d.authorised_person_attended,
    'client', (select l.name from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id),
    'company', (select l.company from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = d.contact_id))
$function$;

CREATE OR REPLACE FUNCTION private.demo_row(d ba_demos)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status,
    'serviceCode', d.service_code, 'service', (select c.name from public.crm_services c where c.code = d.service_code),
    'language', d.language, 'clientTimezone', d.client_timezone,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'interpreter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.interpreter_id),
    'bookedBy', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.booked_by),
    'client', (select jsonb_build_object('id', cu.id, 'name', cu.name, 'company', cu.company) from public.ba_contacts c join public.customers cu on cu.id = c.lead_id where c.id = d.contact_id),
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id)),
    'heldAt', d.held_at, 'startedAt', d.started_at, 'endedAt', d.ended_at, 'noShow', d.no_show, 'createdAt', d.created_at)
$function$;

CREATE OR REPLACE FUNCTION private.ba_rep_demo_json(p_contact uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when d.id is null then null else jsonb_build_object(
    'id', d.id, 'title', d.title, 'status', d.status, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'heldAt', d.held_at, 'mode', d.mode, 'location', d.location,
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1)),
    'rescheduleCount', d.reschedule_count, 'noShow', d.no_show, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes, 'updatedAt', d.updated_at,
    -- what a booked demo (the demo pipeline) also knows: the product, the client's language and local time, and whether the caller interprets
    'service', (select c.name from public.crm_services c where c.code = d.service_code), 'language', d.language,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'youInterpret', d.interpreter_id is not null and d.interpreter_id = private.my_id(),
    'presenter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to)) end
  from (select (private.ba_rep_demo(p_contact)).*) d
$function$;

CREATE OR REPLACE FUNCTION private.meet_activity(p_ba uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(demo_id uuid, session_id uuid, summary_id uuid, client text, business text, scheduled_start timestamp with time zone, scheduled_end timestamp with time zone, joined_at timestamp with time zone, ended_at timestamp with time zone, seconds integer, language text, meeting_status text, transcript_status text, summary_status text, review_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with own as (
    select d.id as demo, d.starts_at, d.ends_at, d.status, d.started_at, d.ended_at, d.no_show, coalesce(d.language, l.language) as lang, l.name, l.company, s as s
      from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
      left join public.meet_sessions s on s.demo_id = d.id and s.ba_id = p_ba and s.scheduled_start = d.starts_at
     where d.assigned_to = p_ba and d.mode = 'ONLINE' and coalesce(s.joined_at, d.held_at, d.starts_at) >= p_from and coalesce(s.joined_at, d.held_at, d.starts_at) < p_to
    union all
    -- meetings held at an earlier time of a moved demo, or before it went to somebody else
    select d.id, s.scheduled_start, s.scheduled_end, 'MOVED', null, null, null, s.preferred_language, s.client_name, s.business_name, s
      from public.meet_sessions s join public.ba_demos d on d.id = s.demo_id
     where s.ba_id = p_ba and s.joined_at >= p_from and s.joined_at < p_to and (d.assigned_to <> p_ba or d.starts_at <> s.scheduled_start)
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
$function$;

CREATE OR REPLACE FUNCTION public.meet_activity_list(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'scheduledToday', (select count(*) from public.ba_demos d where d.assigned_to = me and d.mode = 'ONLINE' and d.status <> 'CANCELLED' and (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date = v_today),
        'completed', (select count(*) from f where meeting_status = 'COMPLETED'), 'missed', (select count(*) from f where meeting_status = 'MISSED'), 'measured', (select count(*) from f where meeting_status = 'COMPLETED' and seconds is not null),
        'totalSeconds', (select coalesce(sum(seconds), 0) from f where meeting_status = 'COMPLETED'), 'averageSeconds', (select round(avg(seconds)) from f where meeting_status = 'COMPLETED' and seconds is not null),
        'pendingSummaries', (select count(*) from f where meeting_status = 'COMPLETED' and session_id is not null and summary_status in ('PENDING', 'GENERATING', 'FAILED'))),
      'items', coalesce((select jsonb_agg(jsonb_build_object('demoId', x.demo_id, 'sessionId', x.session_id, 'summaryId', x.summary_id, 'clientName', x.client, 'businessName', x.business, 'scheduledStart', x.scheduled_start,
          'scheduledEnd', x.scheduled_end, 'joinedAt', x.joined_at, 'endedAt', x.ended_at, 'seconds', x.seconds, 'language', x.language, 'meetingStatus', x.meeting_status, 'transcriptStatus', x.transcript_status,
          'summaryStatus', x.summary_status, 'method', (select e.method from public.meet_session_engine e where e.session_id = x.session_id)) order by coalesce(x.joined_at, x.scheduled_start) desc, x.demo_id) from (select * from f order by coalesce(f.joined_at, f.scheduled_start) desc, f.demo_id offset (v_page - 1) * v_size limit v_size) x), '[]'::jsonb)));
end $function$;


-- the demos that are completed already (their calendar entries stay as they are: step 5 corrects those)
do $$ begin
  alter table public.ba_demos disable trigger ba_demos_meeting_mirror;
  update public.ba_demos set held_at = now() where status = 'COMPLETED' and held_at is null;
  alter table public.ba_demos enable trigger ba_demos_meeting_mirror;
end $$;

-- ---------------------------------------------------------------------------
-- Grants: the server only (service role); nothing for the browser
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array['public.demo_calendar_due(integer, uuid[], integer)', 'public.demo_event_deleted(uuid, text, uuid, text)', 'public.demo_calendar_strays(uuid, jsonb)',
    'public.demo_calendar_checked(uuid, text)', 'public.demo_calendar_channels_due(integer)', 'public.demo_calendar_channel_saved(uuid, uuid, text, timestamptz, text)',
    'public.demo_calendar_changed(uuid)', 'public.demo_reservations_reconcile(boolean, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['private.demo_chosen_ba(uuid)', 'private.demo_complete_early(uuid)', 'private.uuid_or_null(text)', 'private.tg_ba_demos_held_at()', 'private.tg_demo_held_at_later()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

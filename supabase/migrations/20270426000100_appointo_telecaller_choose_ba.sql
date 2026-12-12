-- =============================================================================
-- Appointo: the Telecaller (or any booker) chooses the Business Associate, and a Demo Ready that finds no Business Associate is told
-- (December 2026).
--
-- Why: a lead marked "Demo Ready" in Crocodial is handed to a Business Associate of the Telecaller's department
-- (private.ba_pick_for, 20270411000200). When the department has no eligible Business Associate (for example the BA has no department yet)
-- the step closed the change as NO_BA and nobody was told: the lead did not reach any BA dashboard and the Telecaller did not know why.
--
--  1. public.demo_ba_options: the Business Associates who could present this lead's demo (the same pool as the allocation: active Business
--     Associates of the LEAD's department with the product, speakers first), ranked like the hybrid allocation, so the booking dialog can
--     offer a "Business Associate" choice. When the pool is empty it says why (no BA in the department, or none with the product).
--  2. public.demo_slots_for_ba / public.demo_book_for_ba: only the chosen Business Associate's free times, and the booking goes to them
--     after the same checks inside their lock (eligible, free with the buffer). public.demo_slots / public.demo_book keep their argument
--     lists and answers (the hybrid allocation picks); both now call the same core, so the rules cannot drift apart.
--     The department is never taken from the browser: the pool is always the lead's department.
--  3. A Crocodial Demo Ready closed as NO_BA (not a preview) notifies the lead's owner once, with what to do.
--
-- Builds on 20270419000100 (demo_slots), 20270423000100 (demo_book) and 20270413000100 / 20270422000100 (the Demo Ready step).
-- Safe to run twice. No new table; deletes nothing. Code deployed before this migration keeps working (it sends p_ba only when a Business
-- Associate was chosen; the screen falls back to the automatic choice when the options list is missing).
-- =============================================================================

do $$
declare v_missing text[] := '{}';
begin
  if to_regprocedure('public.demo_book(uuid,text,text,text,timestamptz,text,jsonb,text,boolean)') is null then
    v_missing := v_missing || '20270423000100_appointo_hybrid_allocation.sql'::text;
  end if;
  if to_regclass('public.crocodial_status_transitions') is null then v_missing := v_missing || '20270413000100_crocodial_demo_ready_handover.sql'::text; end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Appointo choose-BA (20270426000100) needs these migrations to be run first (in this order): %', array_to_string(v_missing, ', ');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Who could present this lead's demo
-- ---------------------------------------------------------------------------
create or replace function public.demo_ba_options(p_lead uuid, p_service text, p_language text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid;
  v_items jsonb;
  v_reason text;
begin
  perform private.demo_require_booker(p_lead);
  if not exists (select 1 from public.crm_services where code = p_service and is_active) then raise exception 'VALIDATION_ERROR: Choose the product to demo.' using errcode = 'P0001'; end if;
  if p_language is not null and lower(p_language) !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the client''s language.' using errcode = 'P0001'; end if;
  select l.department_id into v_dept from public.customers l where l.id = p_lead;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ba_id, 'name', x.full_name, 'speaks', x.speaks, 'preferred', x.preferred,
                                               'weekLoad', x.week_load, 'upcoming', x.upcoming)
                            order by x.preferred desc, x.lang_rank, x.worked_with_client desc, x.category_demos desc, x.week_load, x.upcoming, x.last_demo nulls first, x.ba_id), '[]'::jsonb)
    into v_items
    from (select c.ba_id, c.speaks, p.full_name, f.*,
                 (c.ba_id is not distinct from private.demo_preferred_ba(p_lead, p_service, lower(p_language))) as preferred
            from private.demo_candidates(p_lead, p_service, lower(p_language)) c
            join public.profiles p on p.id = c.ba_id
           cross join lateral private.demo_rank_facts(c.ba_id, p_lead, lower(p_language), now()) f) x;
  if jsonb_array_length(v_items) = 0 then
    v_reason := case
      when v_dept is null then 'This lead has no department, so no Business Associate can be matched. Ask your Department Head.'
      when not exists (select 1 from public.profiles p where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and p.department_id = v_dept)
        then 'Your department has no active Business Associate. Ask your Department Head or the admin to add the Business Associate to this department.'
      else 'No Business Associate of your department demos this product yet. Ask your Department Head to set the products of the Business Associates.' end;
  end if;
  return jsonb_build_object('items', v_items, 'reason', v_reason);
end $$;
revoke all on function public.demo_ba_options(uuid, text, text) from public, anon;
grant execute on function public.demo_ba_options(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The free times and the booking with a chosen Business Associate (changed where marked "choose-ba:")
-- ---------------------------------------------------------------------------
-- The body of public.demo_slots (20270419000100) with an optional p_ba (choose-ba).
create or replace function private.demo_slots_core(p_lead uuid, p_service text, p_language text, p_client_tz text, p_from date default null, p_to date default null,
                                             p_busy jsonb default '{}'::jsonb, p_limit integer default 10,
                                             p_ba uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 30);
  v_any boolean;
begin
  perform private.demo_require_booker(p_lead);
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
end $$;
revoke all on function private.demo_slots_core(uuid, text, text, text, date, date, jsonb, integer, uuid) from public, anon, authenticated;

-- The public functions: demo_slots keeps its argument list (re-running an earlier migration that redefines it cannot leave two versions
-- with the same name), demo_slots_for_ba is the chosen-BA search.
create or replace function public.demo_slots(p_lead uuid, p_service text, p_language text, p_client_tz text, p_from date default null, p_to date default null,
                                             p_busy jsonb default '{}'::jsonb, p_limit integer default 10)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.demo_slots_core(p_lead, p_service, p_language, p_client_tz, p_from, p_to, p_busy, p_limit, null)
$$;
revoke all on function public.demo_slots(uuid, text, text, text, date, date, jsonb, integer) from public, anon;
grant execute on function public.demo_slots(uuid, text, text, text, date, date, jsonb, integer) to authenticated;
create or replace function public.demo_slots_for_ba(p_lead uuid, p_service text, p_language text, p_client_tz text, p_ba uuid, p_from date default null, p_to date default null,
                                                    p_busy jsonb default '{}'::jsonb, p_limit integer default 10)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.demo_slots_core(p_lead, p_service, p_language, p_client_tz, p_from, p_to, p_busy, p_limit, p_ba)
$$;
revoke all on function public.demo_slots_for_ba(uuid, text, text, text, uuid, date, date, jsonb, integer) from public, anon;
grant execute on function public.demo_slots_for_ba(uuid, text, text, text, uuid, date, date, jsonb, integer) to authenticated;

-- The body of public.demo_book (20270423000100) with an optional p_ba (choose-ba).
create or replace function private.demo_book_core(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                            p_busy jsonb default '{}'::jsonb, p_note text default null, p_interpreter_confirmed boolean default false,
                                            p_ba uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
end $$;
revoke all on function private.demo_book_core(uuid, text, text, text, timestamptz, text, jsonb, text, boolean, uuid) from public, anon, authenticated;

-- The public functions: demo_book keeps its argument list (see demo_slots above); demo_book_for_ba books with the chosen Business Associate.
create or replace function public.demo_book(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                            p_busy jsonb default '{}'::jsonb, p_note text default null, p_interpreter_confirmed boolean default false)
returns jsonb language sql security definer set search_path = '' as $$
  select private.demo_book_core(p_lead, p_service, p_language, p_client_tz, p_start, p_key, p_busy, p_note, p_interpreter_confirmed, null)
$$;
revoke all on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean) from public, anon;
grant execute on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean) to authenticated;
create or replace function public.demo_book_for_ba(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text, p_ba uuid,
                                                   p_busy jsonb default '{}'::jsonb, p_note text default null, p_interpreter_confirmed boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_ba is null then raise exception 'VALIDATION_ERROR: Choose the Business Associate.' using errcode = 'P0001'; end if;
  return private.demo_book_core(p_lead, p_service, p_language, p_client_tz, p_start, p_key, p_busy, p_note, p_interpreter_confirmed, p_ba);
end $$;
revoke all on function public.demo_book_for_ba(uuid, text, text, text, timestamptz, text, uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.demo_book_for_ba(uuid, text, text, text, timestamptz, text, uuid, jsonb, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. A Demo Ready that found no Business Associate is not silent any more
-- ---------------------------------------------------------------------------
create or replace function private.croc_demo_ready_no_ba_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  l public.customers;
begin
  if new.customer_id is null or coalesce(new.detail, '') like 'Preview:%' then return new; end if;
  select * into l from public.customers where id = new.customer_id;
  if l.owner_id is null then return new; end if;
  perform private.notify(l.owner_id, 'CROCODIAL_DEMO_READY_NO_BA', 'Demo Ready: no Business Associate to give it to',
    format('%s was marked Demo Ready in Crocodial, but your department has no Business Associate who can take it. Ask your Department Head to add one, then book the demo from Appointo.',
           coalesce(l.company, l.name)),
    'customer', l.id, jsonb_build_object('transition', new.id), 'urgent');
  return new;
end $$;
revoke all on function private.croc_demo_ready_no_ba_notify() from public, anon, authenticated;

drop trigger if exists tg_croc_demo_ready_no_ba_notify on public.crocodial_status_transitions;
create trigger tg_croc_demo_ready_no_ba_notify
  after update of outcome on public.crocodial_status_transitions
  for each row when (new.outcome = 'NO_BA' and old.outcome is distinct from 'NO_BA')
  execute function private.croc_demo_ready_no_ba_notify();

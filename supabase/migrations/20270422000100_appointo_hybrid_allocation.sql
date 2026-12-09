-- =============================================================================
-- Appointo V1: the hybrid allocation and the booking safeguards (December 2026).
-- Design: docs/superpowers/specs/2026-12-08-appointo-design.md; plan: docs/superpowers/plans/2026-12-08-appointo-implementation.md.
-- Builds on the demo pipeline (20270316000100 .. 20270318000100), the Telecaller / BA sync (20270327000100), the hand-over rules
-- (20270411000200) and the allocation and availability module (20270419000100). Nothing there is duplicated: the latest definitions are
-- copied and changed where marked "appointo:".
--
--  1. Four roles stay separate: the lead owner (customers.owner_id), the client's Business Associate (ba_contacts.assigned_to, the
--     relationship), the BA who presents a demo (ba_demos.assigned_to) and who booked it (ba_demos.booked_by). Booking, re-matching and
--     presenting never move the relationship or the owner.
--  2. Every presenter is an active Business Associate of the lead's department with the product, free for the demo and its buffer. The
--     client's own BA used to be returned without those checks (a Sales Executive still holding an old hand-over could be "matched").
--  3. A returning client (a completed demo) is given their own Business Associate when they are eligible, free and speak the language;
--     otherwise the best free eligible BA presents. A first demo is not pinned to the BA the lead was handed to.
--  4. Every writer checks the same availability: the booking, the re-match (with the buffer), the BA's own demo form and a hand-over
--     reassignment (which moves only the demos the old holder presents, and only onto a free, qualified BA).
--  5. An existing demo's own product buffer is kept free after it; an idempotency key belongs to its lead; an interpreter is recorded only
--     when the booker confirms they interpret.
--  6. The presenter reads the client they present (contact, call history, research), read only, while the demo is live and 14 days after.
--  7. The booker and the person who added the lead see who presents; a Crocodial call, remark or follow-up import wakes the client's
--     Business Associate's open pages (ba_contacts is on Realtime).
--
-- Safe to run twice. No new table; deletes nothing. Code deployed before this migration keeps working (it does not send the new
-- argument of demo_book unless an interpreter is confirmed, and the new response fields are optional).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data: one more demo event kind (a reassignment that left a demo with its presenter)
-- ---------------------------------------------------------------------------
-- Prerequisites: stop here, before anything changes, if a migration this one builds on has not been run on this database.
do $$
declare v_missing text[] := '{}';
begin
  if to_regclass('public.crocodial_crm_lead_links') is null then v_missing := v_missing || '20270304000100_crocodial_crm_lead_links.sql'::text; end if;
  if to_regclass('public.office_holidays') is null then v_missing := v_missing || '20270312000100_employee_review_cycles.sql'::text; end if;
  if to_regclass('public.demo_product_settings') is null then v_missing := v_missing || '20270316000100_demo_pipeline_booking.sql'::text; end if;
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'demo_rematch_pick') then v_missing := v_missing || '20270317000100_demo_pipeline_runtime.sql'::text; end if;
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'ba_sync_lead') then v_missing := v_missing || '20270327000100_telecaller_ba_sync.sql'::text; end if;
  if to_regclass('public.ba_research_jobs') is null then v_missing := v_missing || '20270403000300_ba_research_jobs.sql'::text; end if;
  if to_regclass('public.ba_research_pitch') is null then v_missing := v_missing || '20270403000500_ba_research_pitch.sql'::text; end if;
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'ba_handover_eligible') then v_missing := v_missing || '20270411000200_ba_handover_business_associates_only.sql'::text; end if;
  if to_regclass('public.field_lead_captures') is null then v_missing := v_missing || '20270412000100_field_lead_quick_capture_and_ceo_assign.sql'::text; end if;
  if to_regprocedure('private.demo_rank_facts(uuid,uuid,text,timestamptz)') is null then v_missing := v_missing || '20270419000100_demo_allocation_and_ba_availability.sql'::text; end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Appointo (20270422000100) needs these migrations to be run first (in this order): %', array_to_string(v_missing, ', ');
  end if;
end $$;

alter table public.ba_demo_events drop constraint if exists ba_demo_events_kind_check;
alter table public.ba_demo_events add constraint ba_demo_events_kind_check
  check (kind in ('BOOKED', 'REMINDED', 'STARTED', 'ENDED', 'RUNNING_LONG', 'HANDED_BACK', 'REMATCHED', 'LATE_NOTICE', 'RESCHEDULED', 'CANCELLED',
                  'COMPLETED', 'NO_SHOW', 'REASSIGN_KEPT'));

-- ---------------------------------------------------------------------------
-- 2. Who may present, who is preferred
-- ---------------------------------------------------------------------------
-- appointo: the mandatory rules for a presenter in one place (active Business Associate of the department with the product).
create or replace function private.demo_ba_eligible(p_ba uuid, p_dept uuid, p_service text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p join public.ba_product_skills s on s.ba_id = p.id and s.active and s.service_code = p_service
     where p.id = p_ba and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and p.department_id = p_dept)
$$;
revoke all on function private.demo_ba_eligible(uuid, uuid, text) from public, anon, authenticated;

-- appointo: the client's own Business Associate when the client is returning (a completed demo), they are eligible and they speak the
-- language (or nobody eligible does). Null otherwise: a first demo is not pinned to the BA the lead was handed to.
create or replace function private.demo_preferred_ba(p_lead uuid, p_service text, p_language text)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.assigned_to from public.ba_contacts c join public.customers l on l.id = c.lead_id
   where c.lead_id = p_lead
     and exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status = 'COMPLETED')
     and private.demo_ba_eligible(c.assigned_to, l.department_id, p_service)
     and (p_language is null
          or exists (select 1 from public.staff_locale x where x.profile_id = c.assigned_to and lower(p_language) = any(x.language_codes))
          or not exists (select 1 from public.profiles p join public.ba_product_skills s on s.ba_id = p.id and s.active and s.service_code = p_service
                           join public.staff_locale x on x.profile_id = p.id
                          where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and p.department_id = l.department_id
                            and lower(p_language) = any(x.language_codes)))
$$;
revoke all on function private.demo_preferred_ba(uuid, text, text) from public, anon, authenticated;

-- appointo: always the eligible pool of the lead's department (the shortcut "a lead that has a BA keeps them", which skipped the role,
-- department and product checks, is gone; the client's own BA is preferred in private.demo_pick instead). Otherwise as 20270419000100.
create or replace function private.demo_candidates(p_lead uuid, p_service text, p_language text)
returns table (ba_id uuid, speaks boolean) language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid := (select l.department_id from public.customers l where l.id = p_lead);
begin
  return query
    with skilled as (
      select p.id from public.profiles p join public.ba_product_skills s on s.ba_id = p.id and s.active and s.service_code = p_service
       where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and p.department_id = v_dept),
    speakers as (
      select k.id from skilled k join public.staff_locale l on l.profile_id = k.id where p_language is not null and lower(p_language) = any(l.language_codes))
    select k.id, true from skilled k where p_language is null or exists (select 1 from speakers)
       and (p_language is null or k.id in (select id from speakers))
    union all
    select k.id, false from skilled k where p_language is not null and not exists (select 1 from speakers);
end $$;
revoke all on function private.demo_candidates(uuid, text, text) from public, anon, authenticated;

-- appointo: an existing demo keeps its own product buffer free after it (it was only ba_capacity.min_gap_minutes, 0 by default, so a demo
-- could start the minute another ended). A demo without a product (the BA's own form) has no buffer. Otherwise as 20270419000100.
create or replace function private.demo_ba_free(p_ba uuid, p_start timestamptz, p_end timestamptz, p_busy jsonb default '[]'::jsonb, p_except uuid default null)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := private.ba_tz(p_ba);
  v_day date := (p_start at time zone v_tz)::date;
  v_gap integer := coalesce((select c.min_gap_minutes from public.ba_capacity c where c.ba_id = p_ba), 0);
  v_max integer := coalesce((select c.max_demos_per_day from public.ba_capacity c where c.ba_id = p_ba), 6);
begin
  if not private.ba_hours_ok(p_ba, p_start, p_end) then return false; end if;
  if exists (select 1 from public.office_holidays h where h.day = v_day) then return false; end if;
  if exists (select 1 from public.leave_requests r where r.employee_id = p_ba and r.status = 'APPROVED' and v_day between r.start_date and r.end_date) then return false; end if;
  if exists (select 1 from public.meetings m where m.host_id = p_ba and m.status in ('REQUESTED', 'PROPOSED', 'SCHEDULED')
               and (p_except is null or m.source_id is distinct from p_except)
               and tstzrange(m.starts_at - make_interval(mins => v_gap), m.ends_at + make_interval(mins => v_gap)) && tstzrange(p_start, p_end)) then return false; end if;
  if exists (select 1 from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED') and d.id is distinct from p_except
               and tstzrange(d.starts_at - make_interval(mins => v_gap),
                             d.ends_at + make_interval(mins => greatest(v_gap, case when d.service_code is null then 0
                               else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end)))
                   && tstzrange(p_start, p_end)) then return false; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_busy, '[]'::jsonb)) b
              where tstzrange((b ->> 'start')::timestamptz, (b ->> 'end')::timestamptz) && tstzrange(p_start, p_end)) then return false; end if;
  if (select count(*) from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED') and d.id is distinct from p_except
        and (d.starts_at at time zone v_tz)::date = v_day) >= v_max then return false; end if;
  return true;
end $$;
revoke all on function private.demo_ba_free(uuid, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- appointo: the returning client's own Business Associate first, then the ranking of 20270419000100.
create or replace function private.demo_pick(p_lead uuid, p_service text, p_language text, p_start timestamptz, p_end timestamptz, p_busy jsonb, p_except_ba uuid default null)
returns table (ba_id uuid, speaks boolean) language sql stable security definer set search_path = '' as $$
  select c.ba_id, c.speaks from private.demo_candidates(p_lead, p_service, p_language) c
   cross join lateral private.demo_rank_facts(c.ba_id, p_lead, p_language, p_start) f
   where c.ba_id is distinct from p_except_ba
     and private.demo_ba_free(c.ba_id, p_start, p_end, coalesce(p_busy -> c.ba_id::text, '[]'::jsonb))
   order by (c.ba_id is not distinct from private.demo_preferred_ba(p_lead, p_service, p_language)) desc,
            f.lang_rank, f.worked_with_client desc, f.category_demos desc, f.week_load, f.upcoming, f.day_load, f.last_demo nulls first, c.ba_id
   limit 1
$$;
revoke all on function private.demo_pick(uuid, text, text, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- appointo: each candidate also says whether they were preferred (the client's own BA of a returning client); ordered as demo_pick.
create or replace function private.demo_allocation_candidates(p_lead uuid, p_service text, p_language text, p_start timestamptz, p_end timestamptz, p_busy jsonb, p_chosen uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('baId', x.ba_id, 'name', x.full_name, 'speaks', x.speaks, 'preferred', x.preferred,
            'free', x.free, 'languageRank', x.lang_rank, 'workedWithClient', x.worked_with_client, 'categoryDemos', x.category_demos,
            'weekLoad', x.week_load, 'upcoming', x.upcoming, 'dayLoad', x.day_load, 'lastDemo', x.last_demo, 'chosen', x.ba_id = p_chosen)
          order by x.free desc, x.preferred desc, x.lang_rank, x.worked_with_client desc, x.category_demos desc, x.week_load, x.upcoming, x.day_load, x.last_demo nulls first, x.ba_id), '[]'::jsonb)
    from (select c.ba_id, c.speaks, p.full_name, f.*,
                 (c.ba_id is not distinct from private.demo_preferred_ba(p_lead, p_service, p_language)) as preferred,
                 (c.ba_id = p_chosen or private.demo_ba_free(c.ba_id, p_start, p_end, coalesce(p_busy -> c.ba_id::text, '[]'::jsonb))) as free
            from private.demo_candidates(p_lead, p_service, p_language) c
            join public.profiles p on p.id = c.ba_id
           cross join lateral private.demo_rank_facts(c.ba_id, p_lead, p_language, p_start) f) x
$$;
revoke all on function private.demo_allocation_candidates(uuid, text, text, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- appointo: p_fixed now means "the returning client's own BA was chosen"; when another BA presents for the client's BA the reason says
-- the client's BA keeps the client. Otherwise as 20270419000100.
create or replace function private.demo_allocation_record(d public.ba_demos, p_lead uuid, p_language text, p_cands jsonb, p_fixed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_ba public.profiles;
  f jsonb := (select e from jsonb_array_elements(p_cands) e where (e ->> 'chosen')::boolean limit 1);
  v_parts text[] := '{}';
  v_rank integer;
  v_rel uuid := (select c.assigned_to from public.ba_contacts c where c.id = d.contact_id);
  v_lang text := (select l.name from (values ('en','English'),('hi','Hindi'),('mr','Marathi'),('gu','Gujarati'),('ta','Tamil'),('te','Telugu'),('kn','Kannada'),
                    ('ml','Malayalam'),('bn','Bengali'),('pa','Punjabi'),('ur','Urdu'),('ar','Arabic'),('fr','French'),('es','Spanish'),('de','German')) l(code, name)
                  where l.code = lower(p_language));
begin
  select * into v_ba from public.profiles where id = d.assigned_to;
  v_rank := coalesce((f ->> 'languageRank')::int, 3);
  if p_fixed then v_parts := v_parts || 'returning client: their own Business Associate'::text; end if;
  if v_rel is not null and v_rel <> d.assigned_to then
    v_parts := v_parts || format('presents for %s, who keeps the client', coalesce((select full_name from public.profiles where id = v_rel), 'the client''s Business Associate'));
  end if;
  v_parts := v_parts || 'same department as the lead, has the product'::text || 'free at that time (working hours, no block, leave, meeting or other demo)'::text;
  if p_language is not null then
    v_parts := v_parts || case v_rank when 0 then format('speaks %s (native)', coalesce(v_lang, p_language)) when 1 then format('speaks %s (fluent)', coalesce(v_lang, p_language))
                                      when 2 then format('speaks %s (working)', coalesce(v_lang, p_language)) else format('no Business Associate speaks %s: the booker interprets', coalesce(v_lang, p_language)) end;
  end if;
  if coalesce((f ->> 'workedWithClient')::boolean, false) and not p_fixed then v_parts := v_parts || 'has given this client a demo before'::text; end if;
  if coalesce((f ->> 'categoryDemos')::int, 0) > 0 then v_parts := v_parts || format('%s completed demo(s) in this business category', f ->> 'categoryDemos'); end if;
  v_parts := v_parts || format('%s demo(s) that week, %s upcoming before this one', coalesce(f ->> 'weekLoad', '0'), coalesce(f ->> 'upcoming', '0'));
  if jsonb_array_length(p_cands) > 1 then
    v_parts := v_parts || format('%s of %s eligible Business Associates were free', (select count(*) from jsonb_array_elements(p_cands) e where (e ->> 'free')::boolean), jsonb_array_length(p_cands));
  end if;
  insert into public.demo_allocations (demo_id, lead_id, ba_id, booked_by, booked_from, reason, candidates)
  values (d.id, p_lead, d.assigned_to, private.my_id(), coalesce(private.demo_booker_kind(private.my_id()), 'OTHER'),
          left(format('%s was chosen: %s.', v_ba.full_name, array_to_string(v_parts, '; ')), 1000), p_cands)
  on conflict (demo_id) do nothing;
end $$;
revoke all on function private.demo_allocation_record(public.ba_demos, uuid, text, jsonb, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The booking
-- ---------------------------------------------------------------------------
-- appointo: one new argument, p_interpreter_confirmed (the booker confirms they interpret when no Business Associate speaks the client's
-- language; without it such a slot is refused). The old 8-argument function is replaced (calls by name without the new argument still
-- resolve). Changed: the key belongs to its lead; the returning client's BA first (private.demo_pick); the client's BA, when someone else
-- presents, is told. Otherwise as 20270419000100.
drop function if exists public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text);
create or replace function public.demo_book(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                            p_busy jsonb default '{}'::jsonb, p_note text default null, p_interpreter_confirmed boolean default false)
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
  loop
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
                                                            'bookedFrom', private.demo_booker_kind(private.my_id()), 'relationshipBa', c.assigned_to, 'preferred', v_fixed));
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
  perform private.write_audit('DEMO_BOOKED', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'ba', v_ba, 'interpreter', not v_speaks,
    'bookedFrom', private.demo_booker_kind(private.my_id()), 'relationshipBa', c.assigned_to));
  return private.demo_row(d);
end $$;
revoke all on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean) from public, anon;
grant execute on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text, boolean) to authenticated;

-- appointo: the new BA is checked again inside its lock with the demo's buffer (it was checked without it). Otherwise as 20270317000100.
create or replace function private.demo_rematch(p_id uuid, p_kind text, p_actor uuid, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  v_new uuid;
  v_old uuid;
  m public.meetings;
begin
  select * into d from public.ba_demos where id = p_id for update;
  if d.id is null or d.status not in ('SCHEDULED', 'RESCHEDULED') or d.started_at is not null then return null; end if;
  v_old := d.assigned_to;
  v_new := private.demo_rematch_pick(d);
  if v_new is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_new::text));
  perform private.mtg_lock_host(v_new);
  -- checked again inside the new BA's lock
  if not private.demo_ba_free(v_new, d.starts_at, d.ends_at + make_interval(mins => case when d.service_code is null then 0
       else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end), '[]'::jsonb, d.id) then
    return null;
  end if;
  update public.ba_demos set assigned_to = v_new, handed_back_from = v_old, rematch_count = rematch_count + 1, updated_at = now() where id = d.id returning * into d;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data) values (d.id, p_kind, p_actor, jsonb_build_object('from', v_old, 'to', v_new, 'reason', p_reason));
  -- the client: the new BA's name, the same time and link
  select * into m from public.meetings where source_type = 'ba_demo' and source_id = d.id;
  if m.id is not null then perform private.mtg_mail_externals(m, 'HOST_CHANGED'); end if;
  perform private.notify(v_new, 'BA_DEMO_REASSIGNED', 'A demo was given to you',
    format('%s at %s (%s).', d.title, to_char(d.starts_at at time zone coalesce((select timezone from public.staff_locale where profile_id = v_new), 'Asia/Kolkata'), 'DD Mon HH12:MI AM'),
           case p_kind when 'HANDED_BACK' then 'handed back by its Business Associate' else 'its Business Associate''s previous demo is running long' end), 'ba_demo', d.id);
  perform private.notify(v_old, 'BA_DEMO_REASSIGNED', 'Your next demo was handed over', format('%s now goes to %s.', d.title, (select full_name from public.profiles where id = v_new)), 'ba_demo', d.id);
  if d.booked_by is not null then
    perform private.notify(d.booked_by, 'BA_DEMO_REASSIGNED', 'Demo moved to another Business Associate',
      format('%s: same time, now with %s.', d.title, (select full_name from public.profiles where id = v_new)), 'ba_demo', d.id);
  end if;
  perform private.write_audit('DEMO_' || p_kind, 'ba_demo', d.id, (select department_id from public.profiles where id = v_new), null, jsonb_build_object('from', v_old, 'to', v_new));
  return v_new;
end $$;
revoke all on function private.demo_rematch(uuid, text, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The Business Associate's own demo form (legacy writer)
-- ---------------------------------------------------------------------------
-- appointo: a new or moved demo is checked like a booking (working hours, blocks, leave, holidays, CRM meetings, other demos and their
-- buffers, the daily limit: private.demo_ba_free) inside the presenter's and the meeting host's locks; the presenter is the demo's own BA
-- (an alternate's demo is not checked against the client's BA); a holder who may not give demos (a Sales Executive still holding an old
-- hand-over) cannot create one. Otherwise as 20261119000100.
create or replace function public.ba_demo_save(p_id uuid, p_contact uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
      perform private.ba_event(c.id, 'DEMO', format('Demo "%s" rescheduled from %s to %s.', d.title, to_char(v_old_start at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')));
    end if;
  end if;
  return private.ba_demo_row(d);
end $$;
revoke all on function public.ba_demo_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.ba_demo_save(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Reassigning a hand-over (Super Admin, Department Head, Team Lead)
-- ---------------------------------------------------------------------------
-- appointo: only the upcoming demos the old holder presents move, and only when the new holder may give that demo (the product) and is
-- free (checked inside their locks). A demo that cannot move stays with its presenter: an event REASSIGN_KEPT records it and the result
-- counts it (demosMoved, demosKept) so the manager can move or cancel it. A demo another BA presents is not touched. Otherwise as
-- 20270411000200.
create or replace function public.ba_contact_reassign(p_contact uuid, p_assignee uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  a public.profiles;
  v_old text;
  v_role text := private.my_role();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  d public.ba_demos;
  v_moved integer := 0;
  v_kept integer := 0;
  v_ok boolean;
begin
  if v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: Only the Super Admin, the Department Head or the Team Lead can reassign a contact.' using errcode = '42501';
  end if;
  if length(coalesce(v_reason, '')) > 500 then raise exception 'VALIDATION_ERROR: The reason is too long (500 characters at most).' using errcode = 'P0001'; end if;
  select * into c from public.ba_contacts where id = p_contact for update;
  if c.id is null
     or (v_role = 'DEPARTMENT_HEAD' and c.department_id is distinct from private.my_department_id())
     or (v_role = 'TEAM_HEAD' and (c.team_id is null or c.team_id is distinct from private.my_team_id())) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into a from public.profiles where id = p_assignee;
  if a.id is null or not private.ba_handover_eligible(a.id) or a.department_id is distinct from c.department_id
     or (v_role = 'TEAM_HEAD' and a.team_id is distinct from private.my_team_id()) then
    raise exception 'VALIDATION_ERROR: Choose an active Business Associate of the department%.', case when v_role = 'TEAM_HEAD' then ' and your team' else '' end using errcode = 'P0001';
  end if;
  select full_name into v_old from public.profiles where id = c.assigned_to;
  if a.id = c.assigned_to then return jsonb_build_object('contactId', c.id, 'assignedTo', a.id, 'demosMoved', 0, 'demosKept', 0); end if;
  update public.ba_contacts set assigned_to = a.id, team_id = a.team_id, updated_at = now() where id = c.id;
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || a.id::text));
  perform private.mtg_lock_host(a.id);
  for d in select * from public.ba_demos x where x.contact_id = c.id and x.assigned_to = c.assigned_to and x.status in ('SCHEDULED', 'RESCHEDULED') and x.starts_at > now()
            order by x.starts_at for update loop
    v_ok := (d.service_code is null or private.demo_ba_eligible(a.id, c.department_id, d.service_code))
            and private.demo_ba_free(a.id, d.starts_at, d.ends_at + make_interval(mins => case when d.service_code is null then 0
                  else coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15) end), '[]'::jsonb, d.id);
    if v_ok then
      update public.ba_demos set assigned_to = a.id, updated_at = now() where id = d.id;
      v_moved := v_moved + 1;
    else
      insert into public.ba_demo_events (demo_id, kind, actor_id, data)
      values (d.id, 'REASSIGN_KEPT', private.my_id(), jsonb_build_object('presenter', d.assigned_to, 'newHolder', a.id,
              'reason', case when d.service_code is not null and not private.demo_ba_eligible(a.id, c.department_id, d.service_code) then 'NOT_QUALIFIED' else 'NOT_FREE' end));
      v_kept := v_kept + 1;
    end if;
  end loop;
  perform private.ba_event(c.id, 'REASSIGNED', format('Reassigned from %s to %s.%s%s', coalesce(v_old, 'a former colleague'), a.full_name, coalesce(' Reason: ' || v_reason, ''),
    case when v_kept > 0 then format(' %s upcoming demo(s) stay with %s: %s is not free or does not give that product.', v_kept, coalesce(v_old, 'their presenter'), a.full_name) else '' end));
  perform private.notify(a.id, 'BA_CONTACT_ASSIGNED', 'A contact was assigned to you', 'Open Assigned Leads to see it.', 'ba_contact', c.id);
  perform private.write_audit('BA_CONTACT_REASSIGNED', 'ba_contact', c.id, c.department_id, a.team_id,
    jsonb_build_object('from', c.assigned_to, 'to', a.id, 'reason', v_reason, 'demosMoved', v_moved, 'demosKept', v_kept));
  return jsonb_build_object('contactId', c.id, 'assignedTo', a.id, 'demosMoved', v_moved, 'demosKept', v_kept);
end $$;
revoke all on function public.ba_contact_reassign(uuid, uuid, text) from public, anon;
grant execute on function public.ba_contact_reassign(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The presenter's read access (only the client they present, read only, while the demo is live and 14 days after)
-- ---------------------------------------------------------------------------
create or replace function private.demo_presenter_of(p_contact uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_id() is not null and exists (
    select 1 from public.ba_demos d where d.contact_id = p_contact and d.assigned_to = private.my_id()
       and (d.status in ('SCHEDULED', 'RESCHEDULED')
            -- 14 days after a demo they gave, for the follow-up; a cancelled demo gives nothing, and a reassignment of the client after the
            -- demo ends it (a former Business Associate of the client keeps no access through the demos they gave as its holder)
            or (d.status <> 'CANCELLED' and d.starts_at > now() - interval '14 days' and d.starts_at <= now()
                and not exists (select 1 from public.ba_contact_events e where e.contact_id = p_contact and e.kind = 'REASSIGNED' and e.created_at > d.starts_at))))
$$;
revoke all on function private.demo_presenter_of(uuid) from public, anon, authenticated;

-- appointo: the presenter of the client's demo also opens it (presenterOnly: true), without quotations and scope documents. Otherwise as
-- 20261119000100.
create or replace function public.ba_contact_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  v_presenter boolean := false;
begin
  perform private.require_business_associate();
  select * into c from public.ba_contacts where id = p_id and assigned_to = private.my_id();
  if c.id is null and private.demo_presenter_of(p_id) then
    select * into c from public.ba_contacts where id = p_id;
    v_presenter := true;
  end if;
  if c.id is null then raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001'; end if;
  select * into l from public.customers where id = c.lead_id;
  return private.ba_contact_json(c) || jsonb_build_object(
    'address', l.address, 'notes', l.notes, 'leadTemperature', l.lead_temperature, 'callStatus', l.call_status, 'handoverNote', c.handover_note,
    'services', coalesce((select jsonb_agg(jsonb_build_object('code', s.service_code, 'name', cs.name) order by cs.sort_order) from public.customer_services s join public.crm_services cs on cs.code = s.service_code where s.customer_id = l.id), '[]'::jsonb),
    'requirements', c.requirements, 'profile', c.profile,
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'note', e.note, 'at', e.created_at, 'by', (select p.full_name from public.profiles p where p.id = e.actor_id)) order by e.created_at desc)
                          from (select * from public.ba_contact_events where contact_id = c.id order by created_at desc limit 60) e), '[]'::jsonb),
    'quotations', case when v_presenter then '[]'::jsonb else coalesce((select jsonb_agg(private.ba_quotation_row(q) order by q.created_at desc) from public.ba_quotations q where q.contact_id = c.id), '[]'::jsonb) end,
    'demos', coalesce((select jsonb_agg(private.ba_demo_row(d) order by d.starts_at desc) from public.ba_demos d where d.contact_id = c.id), '[]'::jsonb),
    'scopes', case when v_presenter then '[]'::jsonb else coalesce((select jsonb_agg(private.ba_scope_row(s) order by s.version desc) from public.ba_scope_docs s where s.contact_id = c.id), '[]'::jsonb) end)
    || case when v_presenter then jsonb_build_object('presenterOnly', true, 'quotation', null, 'scope', null) else '{}'::jsonb end;
end $$;
revoke all on function public.ba_contact_get(uuid) from public, anon;
grant execute on function public.ba_contact_get(uuid) to authenticated;

-- appointo: the presenter also reads the client's Crocodial history. Otherwise as 20270419000100.
create or replace function public.ba_contact_crocodial(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  k public.crocodial_crm_lead_links;
begin
  perform private.require_business_associate();
  select * into c from public.ba_contacts where id = p_contact and (assigned_to = private.my_id() or private.demo_presenter_of(id));
  if c.id is null then raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001'; end if;
  select * into k from public.crocodial_crm_lead_links where customer_id = c.lead_id order by updated_at desc limit 1;
  if k.id is null then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object('linked', true, 'externalLeadId', k.external_lead_id,
    'externalStatus', (select e.status from public.crocodial_ext_leads e where e.connection_id = k.connection_id and e.external_id = k.external_lead_id),
    'lastSyncAt', (select min(s.last_ok_at) from public.crocodial_sync_state s where s.connection_id = k.connection_id),
    'calls', (select jsonb_build_object('total', count(*), 'connected', count(*) filter (where connected is true), 'missed', count(*) filter (where call_type = 'missed'),
                                         'talkSeconds', coalesce(sum(duration_seconds) filter (where connected is true), 0), 'lastCallAt', max(call_at))
                from public.crocodial_ext_calls where connection_id = k.connection_id and lead_ext = k.external_lead_id),
    'callHistory', coalesce((select jsonb_agg(jsonb_build_object('at', x.call_at, 'type', x.call_type, 'connected', x.connected, 'seconds', x.duration_seconds,
                                    'by', coalesce((select p.full_name from public.profiles p where p.id = private.croc_person_at(k.connection_id, x.called_by_ext, x.call_at)), 'Not attributed'),
                                    'byMe', private.croc_person_at(k.connection_id, x.called_by_ext, x.call_at) = private.my_id()) order by x.call_at desc)
                               from (select * from public.crocodial_ext_calls where connection_id = k.connection_id and lead_ext = k.external_lead_id order by call_at desc limit 30) x), '[]'::jsonb),
    'remarks', coalesce((select jsonb_agg(jsonb_build_object('at', x.external_created_at, 'text', x.remark,
                                'by', coalesce((select p.full_name from public.profiles p where p.id = private.croc_person_at(k.connection_id, x.written_by_ext, x.external_created_at)), 'Not attributed')) order by x.external_created_at desc)
                           from (select * from public.crocodial_ext_remarks where connection_id = k.connection_id and lead_ext = k.external_lead_id order by external_created_at desc limit 10) x), '[]'::jsonb),
    'followups', coalesce((select jsonb_agg(jsonb_build_object('scheduledAt', x.scheduled_at, 'done', x.done, 'note', x.note) order by x.scheduled_at desc)
                             from (select * from public.crocodial_ext_followups where connection_id = k.connection_id and lead_ext = k.external_lead_id order by scheduled_at desc limit 10) x), '[]'::jsonb));
end $$;
revoke all on function public.ba_contact_crocodial(uuid) from public, anon;
grant execute on function public.ba_contact_crocodial(uuid) to authenticated;

-- appointo: the presenter also reads the client's business research (latest, status, pitch). Otherwise as 20270225000100 / 20270403000300 /
-- 20270403000500. Starting, retrying or saving research stays with the client's own Business Associate.
create or replace function public.ba_research_latest(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  r public.ba_client_research;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not (private.ba_can_read(c.assigned_to, c.department_id, c.team_id) or private.demo_presenter_of(c.id)) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into r from public.ba_client_research where contact_id = c.id order by created_at desc limit 1;
  if r.id is null then return null; end if;
  return private.ba_research_json(r, true);
end $$;
revoke all on function public.ba_research_latest(uuid) from public, anon;
grant execute on function public.ba_research_latest(uuid) to authenticated;

create or replace function public.ba_research_status(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  j public.ba_research_jobs;
  r public.ba_research_reports;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not (private.ba_can_read(c.assigned_to, c.department_id, c.team_id) or private.demo_presenter_of(c.id)) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into j from public.ba_research_jobs where contact_id = c.id order by created_at desc, id limit 1;
  select * into r from public.ba_research_reports where contact_id = c.id order by created_at desc, id limit 1;
  return jsonb_build_object('job', case when j.id is null then null else private.ba_research_job_json(j) end,
                            'report', case when r.id is null then null else private.ba_research_report_json(r) end);
end $$;
revoke all on function public.ba_research_status(uuid) from public, anon;
grant execute on function public.ba_research_status(uuid) to authenticated;

create or replace function public.ba_research_pitch_get(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  p public.ba_research_pitch;
begin
  select * into c from public.ba_contacts where id = p_contact;
  if c.id is null or not (private.ba_can_read(c.assigned_to, c.department_id, c.team_id) or private.demo_presenter_of(c.id)) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into p from public.ba_research_pitch where contact_id = c.id;
  return case when p.contact_id is null then null else private.ba_research_pitch_json(p) end;
end $$;
revoke all on function public.ba_research_pitch_get(uuid) from public, anon;
grant execute on function public.ba_research_pitch_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Who presents, for the booker and the person who added the lead
-- ---------------------------------------------------------------------------
-- appointo: + presenter (the demo's own BA; may differ from the client's BA). Otherwise as 20270327000100.
create or replace function private.ba_rep_demo_json(p_contact uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when d.id is null then null else jsonb_build_object(
    'id', d.id, 'title', d.title, 'status', d.status, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'mode', d.mode, 'location', d.location,
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1)),
    'rescheduleCount', d.reschedule_count, 'noShow', d.no_show, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes, 'updatedAt', d.updated_at,
    -- what a booked demo (the demo pipeline) also knows: the product, the client's language and local time, and whether the caller interprets
    'service', (select c.name from public.crm_services c where c.code = d.service_code), 'language', d.language,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'youInterpret', d.interpreter_id is not null and d.interpreter_id = private.my_id(),
    'presenter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to)) end
  from (select (private.ba_rep_demo(p_contact)).*) d
$$;
revoke all on function private.ba_rep_demo_json(uuid) from public, anon, authenticated;

-- appointo: the demo carries its presenter and its meeting link; status DEMO lists only the leads with a demo (a Sales Executive's My
-- appointments). Otherwise as 20270419000100.
create or replace function public.field_lead_my_added(p_status text default 'ALL', p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
begin
  if p_status is null or p_status not in ('PENDING', 'ASSIGNED', 'ALL', 'DEMO') then raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001'; end if;
  return (
    with mine as (
      select r.lead_id, r.status, r.assigned_to, r.assigned_at, r.created_at from public.field_visit_lead_routes r
       where r.created_by = me and (p_status = 'ALL' or r.status = p_status
             -- DEMO: the leads with a demo (My appointments); one index probe per lead of the creator, who adds tens, not thousands
             or (p_status = 'DEMO' and exists (select 1 from public.ba_contacts k join public.ba_demos d on d.contact_id = k.id where k.lead_id = r.lead_id))))
    select jsonb_build_object(
      'total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'leadId', c.id, 'name', c.name, 'company', c.company, 'phone', c.phone, 'status', m.status, 'createdAt', m.created_at,
          'assignedTo', (select p.full_name from public.profiles p where p.id = m.assigned_to), 'assignedAt', m.assigned_at,
          'stage', c.lifecycle_stage, 'hasPhoto', cap.lead_id is not null, 'location', cap.location_status,
          'temperature', c.lead_temperature, 'demoStatus', k.demo_status,
          'businessAssociate', (select p.full_name from public.profiles p where p.id = k.assigned_to),
          'demo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status, 'lifecycle', private.demo_lifecycle(d, k, c),
                                             'presenter', (select p.full_name from public.profiles p where p.id = d.assigned_to),
                                             'meetingLink', case when d.status in ('SCHEDULED', 'RESCHEDULED') then coalesce(d.meeting_link,
                                               (select mt.meet_link from public.meetings mt where mt.source_type = 'ba_demo' and mt.source_id = d.id)) end)
                     from public.ba_demos d where d.contact_id = k.id
                    order by (d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now()) desc, d.starts_at desc limit 1)) order by m.created_at desc, c.id)
        from (select * from mine order by created_at desc, lead_id limit v_size offset (v_page - 1) * v_size) m
        join public.customers c on c.id = m.lead_id
        left join public.ba_contacts k on k.lead_id = c.id
        left join public.field_lead_captures cap on cap.lead_id = c.id), '[]'::jsonb)));
end $$;
revoke all on function public.field_lead_my_added(text, integer, integer) from public, anon;
grant execute on function public.field_lead_my_added(text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Crocodial call-only imports wake the client's Business Associate's pages
-- ---------------------------------------------------------------------------
-- A call, remark or follow-up stored by the sync (public.croc_sync_store, service role) changes no Realtime table, so the BA's call panels
-- (they listen to ba_contacts) stayed stale until focus. One statement-level trigger per table and event bumps ba_contacts.updated_at of
-- the linked clients that have a hand-over: one set-based update per sync batch, nothing per row, no data broadcast (Realtime delivers the
-- row only to whoever may read it).
create or replace function private.tg_croc_activity_touch_ba()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.ba_contacts c set updated_at = now()
   where c.lead_id in (select k.customer_id from public.crocodial_crm_lead_links k
                         join (select distinct n.connection_id, n.lead_ext from changed n where n.lead_ext is not null) x
                           on x.connection_id = k.connection_id and x.lead_ext = k.external_lead_id
                        where k.customer_id is not null);
  return null;
end $$;
revoke all on function private.tg_croc_activity_touch_ba() from public, anon, authenticated;
drop trigger if exists crocodial_ext_calls_touch_ba_ins on public.crocodial_ext_calls;
create trigger crocodial_ext_calls_touch_ba_ins after insert on public.crocodial_ext_calls
  referencing new table as changed for each statement execute function private.tg_croc_activity_touch_ba();
drop trigger if exists crocodial_ext_calls_touch_ba_upd on public.crocodial_ext_calls;
create trigger crocodial_ext_calls_touch_ba_upd after update on public.crocodial_ext_calls
  referencing new table as changed for each statement execute function private.tg_croc_activity_touch_ba();
drop trigger if exists crocodial_ext_remarks_touch_ba_ins on public.crocodial_ext_remarks;
create trigger crocodial_ext_remarks_touch_ba_ins after insert on public.crocodial_ext_remarks
  referencing new table as changed for each statement execute function private.tg_croc_activity_touch_ba();
drop trigger if exists crocodial_ext_remarks_touch_ba_upd on public.crocodial_ext_remarks;
create trigger crocodial_ext_remarks_touch_ba_upd after update on public.crocodial_ext_remarks
  referencing new table as changed for each statement execute function private.tg_croc_activity_touch_ba();
drop trigger if exists crocodial_ext_followups_touch_ba_ins on public.crocodial_ext_followups;
create trigger crocodial_ext_followups_touch_ba_ins after insert on public.crocodial_ext_followups
  referencing new table as changed for each statement execute function private.tg_croc_activity_touch_ba();
drop trigger if exists crocodial_ext_followups_touch_ba_upd on public.crocodial_ext_followups;
create trigger crocodial_ext_followups_touch_ba_upd after update on public.crocodial_ext_followups
  referencing new table as changed for each statement execute function private.tg_croc_activity_touch_ba();

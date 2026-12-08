-- =============================================================================
-- Telecaller / Sales Executive / Business Associate: one demo pipeline (December 2026).
-- Design and rules: docs/DEMO_ALLOCATION_AND_AVAILABILITY.md. Builds on the demo pipeline (20270316000100 .. 20270318000100) and the
-- Telecaller / BA sync (20270327000100); nothing there is duplicated.
--
--  1. My Availability: a Business Associate's own blocked times, breaks, meetings and date-specific hours (ba_availability_blocks). The
--     weekly working hours stay in public.meeting_availability (the Meetings working hours the demo search already reads).
--  2. The matcher reads them (private.ba_hours_ok, used by private.demo_ba_free), only Business Associates of the lead's department are
--     candidates, and the free candidates are ranked by language level, earlier work with the client, experience in the client's
--     business category, then workload and round robin (private.demo_rank_facts).
--  3. Every booking records who was chosen and why (demo_allocations, append-only).
--  4. A Sales Executive books demos for the field-visit leads they added; a Business Associate for the clients assigned to them.
--  5. The Business Associate's demo board (source, lead status, Crocodial and field-visit context), the call history of their assigned
--     customers, the lead's demo for the person who added a field lead, and duplicate-lead checks by phone number.
--  6. A change of a lead's status, call status or follow-up date wakes the assigned Business Associate's open pages (Realtime on
--     ba_contacts) whoever made it; a demo outcome is told to the Sales Executive who booked it.
--
-- Safe to run twice. Adds two tables, one trigger on customers, one on ba_demos; redefines demo functions (latest definitions copied from
-- 20270316000100 / 20270317000100 and changed where marked "changed"). Deletes nothing. Code deployed before this migration keeps working:
-- the screens that need the new functions say "not available yet".
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
-- A Business Associate's own changes to their working hours. Either one-off (starts_at / ends_at, within one local day) or weekly
-- (weekday / start_time / end_time in their time zone, optionally between valid_from and valid_until). AVAILABLE is one-off only: the
-- hours of that date replace the weekly hours for that date.
create table if not exists public.ba_availability_blocks (
  id uuid primary key default gen_random_uuid(),
  ba_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('AVAILABLE', 'BLOCKED', 'BREAK', 'MEETING')),
  starts_at timestamptz,
  ends_at timestamptz,
  weekday smallint check (weekday between 0 and 6),
  start_time time,
  end_time time,
  valid_from date,
  valid_until date,
  note text check (note is null or length(note) <= 300),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ba_availability_blocks_shape check (
    (starts_at is not null and ends_at is not null and ends_at > starts_at and ends_at - starts_at <= interval '24 hours'
       and weekday is null and start_time is null and end_time is null and valid_from is null and valid_until is null)
    or (starts_at is null and ends_at is null and weekday is not null and start_time is not null and end_time is not null and end_time > start_time
       and kind <> 'AVAILABLE' and (valid_from is null or valid_until is null or valid_until >= valid_from)))
);
create index if not exists ba_availability_blocks_once_idx on public.ba_availability_blocks (ba_id, starts_at) where starts_at is not null;
create index if not exists ba_availability_blocks_weekly_idx on public.ba_availability_blocks (ba_id, weekday) where weekday is not null;
alter table public.ba_availability_blocks enable row level security;
revoke all on public.ba_availability_blocks from public, anon, authenticated;

-- Why each demo went to its Business Associate (append-only).
create table if not exists public.demo_allocations (
  id bigint generated always as identity primary key,
  demo_id uuid not null references public.ba_demos (id) on delete cascade,
  lead_id uuid references public.customers (id) on delete set null,
  ba_id uuid references public.profiles (id) on delete set null,
  booked_by uuid references public.profiles (id) on delete set null,
  booked_from text not null check (booked_from in ('TELECALLER', 'SALES_EXECUTIVE', 'BUSINESS_ASSOCIATE', 'OTHER')),
  reason text not null check (length(reason) <= 1000),
  candidates jsonb not null default '[]'::jsonb check (jsonb_typeof(candidates) = 'array'),
  created_at timestamptz not null default now()
);
create unique index if not exists demo_allocations_demo_idx on public.demo_allocations (demo_id);
create index if not exists demo_allocations_ba_idx on public.demo_allocations (ba_id, created_at desc);
alter table public.demo_allocations enable row level security;
revoke all on public.demo_allocations from public, anon, authenticated;

create or replace function private.tg_demo_allocations_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'CONFLICT: The allocation history cannot be changed.' using errcode = 'P0001';
end $$;
drop trigger if exists demo_allocations_append_only on public.demo_allocations;
create trigger demo_allocations_append_only before update on public.demo_allocations for each row execute function private.tg_demo_allocations_append_only();

-- ---------------------------------------------------------------------------
-- 2. Availability as the matcher sees it
-- ---------------------------------------------------------------------------
create or replace function private.ba_tz(p_ba uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select l.timezone from public.staff_locale l where l.profile_id = p_ba),
                  (select h.timezone from public.meeting_host_settings h where h.host_id = p_ba), 'Asia/Kolkata')
$$;
revoke all on function private.ba_tz(uuid) from public, anon, authenticated;

-- Is [p_start, p_end) inside the Business Associate's working time? Date-specific hours (AVAILABLE) replace the weekly hours of that
-- date; otherwise the weekly hours (meeting_availability; Mon-Sat 10:00-18:00 when none are set). Then no blocked time, break or meeting
-- the BA entered may overlap. Leave, holidays, demos and CRM meetings are checked by private.demo_ba_free.
create or replace function private.ba_hours_ok(p_ba uuid, p_start timestamptz, p_end timestamptz)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := private.ba_tz(p_ba);
  v_ls timestamp := p_start at time zone v_tz;
  v_le timestamp := p_end at time zone v_tz;
  v_day date := (p_start at time zone v_tz)::date;
  v_day_start timestamptz := v_day::timestamp at time zone v_tz;
  v_day_end timestamptz := (v_day + 1)::timestamp at time zone v_tz;
begin
  if v_le > v_day::timestamp + interval '1 day' then return false; end if;
  if exists (select 1 from public.ba_availability_blocks b where b.ba_id = p_ba and b.kind = 'AVAILABLE'
               and b.starts_at >= v_day_start and b.starts_at < v_day_end) then
    if not exists (select 1 from public.ba_availability_blocks b where b.ba_id = p_ba and b.kind = 'AVAILABLE'
                     and b.starts_at >= v_day_start and b.starts_at < v_day_end and b.starts_at <= p_start and b.ends_at >= p_end) then
      return false;
    end if;
  elsif exists (select 1 from public.meeting_availability a where a.host_id = p_ba) then
    if not exists (select 1 from public.meeting_availability a where a.host_id = p_ba and a.weekday = extract(dow from v_day)::int
                     and v_day::timestamp + a.start_time <= v_ls and v_day::timestamp + a.end_time >= v_le) then return false; end if;
  elsif extract(dow from v_day) = 0 or v_ls < v_day::timestamp + interval '10 hours' or v_le > v_day::timestamp + interval '18 hours' then
    return false;
  end if;
  if exists (select 1 from public.ba_availability_blocks b where b.ba_id = p_ba and b.kind <> 'AVAILABLE' and b.starts_at is not null
               and b.starts_at < p_end and b.ends_at > p_start) then return false; end if;
  if exists (select 1 from public.ba_availability_blocks b where b.ba_id = p_ba and b.weekday = extract(dow from v_day)::int
               and (b.valid_from is null or v_day >= b.valid_from) and (b.valid_until is null or v_day <= b.valid_until)
               and v_day::timestamp + b.start_time < v_le and v_day::timestamp + b.end_time > v_ls) then return false; end if;
  return true;
end $$;
revoke all on function private.ba_hours_ok(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- changed: the working-hours part is private.ba_hours_ok (date-specific hours and the BA's own blocks); the rest as 20270316000100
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
               and tstzrange(d.starts_at - make_interval(mins => v_gap), d.ends_at + make_interval(mins => v_gap)) && tstzrange(p_start, p_end)) then return false; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_busy, '[]'::jsonb)) b
              where tstzrange((b ->> 'start')::timestamptz, (b ->> 'end')::timestamptz) && tstzrange(p_start, p_end)) then return false; end if;
  if (select count(*) from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED') and d.id is distinct from p_except
        and (d.starts_at at time zone v_tz)::date = v_day) >= v_max then return false; end if;
  return true;
end $$;
revoke all on function private.demo_ba_free(uuid, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Matching: candidates, ranking, the reason
-- ---------------------------------------------------------------------------
-- changed: only Business Associates of the lead's department (mandatory). A lead that already has an active Business Associate keeps them.
create or replace function private.demo_candidates(p_lead uuid, p_service text, p_language text)
returns table (ba_id uuid, speaks boolean) language plpgsql stable security definer set search_path = '' as $$
declare
  v_fixed uuid;
  v_dept uuid := (select l.department_id from public.customers l where l.id = p_lead);
begin
  select c.assigned_to into v_fixed from public.ba_contacts c join public.profiles p on p.id = c.assigned_to and p.status = 'ACTIVE' where c.lead_id = p_lead;
  if v_fixed is not null then
    return query select v_fixed, (p_language is null or exists (select 1 from public.staff_locale l where l.profile_id = v_fixed and lower(p_language) = any(l.language_codes)));
    return;
  end if;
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

-- The facts a free candidate is ranked by (lower is better, in this order): language level, earlier work with this client, experience in
-- the client's business category (completed demos, 12 months), demos this week, upcoming demos, demos that day, and the longest since
-- the last demo (round robin).
create or replace function private.demo_rank_facts(p_ba uuid, p_lead uuid, p_language text, p_start timestamptz)
returns table (lang_rank integer, worked_with_client boolean, category_demos integer, week_load integer, upcoming integer, day_load integer, last_demo timestamptz)
language sql stable security definer set search_path = '' as $$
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
        and d.starts_at >= date_trunc('week', p_start) and d.starts_at < date_trunc('week', p_start) + interval '7 days'),
    (select count(*)::int from public.ba_demos d where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at >= now()),
    (select count(*)::int from public.ba_demos d where d.assigned_to = p_ba and d.status <> 'CANCELLED'
        and (d.starts_at at time zone private.ba_tz(p_ba))::date = (p_start at time zone private.ba_tz(p_ba))::date),
    (select max(d.starts_at) from public.ba_demos d where d.assigned_to = p_ba and d.status <> 'CANCELLED')
$$;
revoke all on function private.demo_rank_facts(uuid, uuid, text, timestamptz) from public, anon, authenticated;

-- changed: ranked by private.demo_rank_facts (was: week load, day load, last demo)
create or replace function private.demo_pick(p_lead uuid, p_service text, p_language text, p_start timestamptz, p_end timestamptz, p_busy jsonb, p_except_ba uuid default null)
returns table (ba_id uuid, speaks boolean) language sql stable security definer set search_path = '' as $$
  select c.ba_id, c.speaks from private.demo_candidates(p_lead, p_service, p_language) c
   cross join lateral private.demo_rank_facts(c.ba_id, p_lead, p_language, p_start) f
   where c.ba_id is distinct from p_except_ba
     and private.demo_ba_free(c.ba_id, p_start, p_end, coalesce(p_busy -> c.ba_id::text, '[]'::jsonb))
   order by f.lang_rank, f.worked_with_client desc, f.category_demos desc, f.week_load, f.upcoming, f.day_load, f.last_demo nulls first, c.ba_id
   limit 1
$$;
revoke all on function private.demo_pick(uuid, text, text, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- changed: a hand-back / re-match stays within the demo's department (the department of the client's contact)
create or replace function private.demo_rematch_pick(d public.ba_demos)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.ba_id from private.demo_candidates_open(coalesce(d.service_code, ''), d.language) c
   where c.ba_id <> d.assigned_to
     and exists (select 1 from public.profiles p join public.ba_contacts k on k.id = d.contact_id where p.id = c.ba_id and p.department_id = k.department_id)
     and private.demo_ba_free(c.ba_id, d.starts_at, d.ends_at + make_interval(mins => coalesce((select x.buffer_minutes from public.demo_product_settings x where x.service_code = d.service_code), 15)), '[]'::jsonb, d.id)
   order by (select count(*) from public.ba_demos x where x.assigned_to = c.ba_id and x.status <> 'CANCELLED'
               and x.starts_at >= date_trunc('week', d.starts_at) and x.starts_at < date_trunc('week', d.starts_at) + interval '7 days'),
            (select max(x.starts_at) from public.ba_demos x where x.assigned_to = c.ba_id and x.status <> 'CANCELLED') nulls first, c.ba_id
   limit 1
$$;
revoke all on function private.demo_rematch_pick(public.ba_demos) from public, anon, authenticated;

-- Who booked: the role the booking came from.
create or replace function private.demo_booker_kind(p_profile uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when p.sales_sub_role = 'TELECALLER' then 'TELECALLER'
    when p.sales_sub_role = 'BUSINESS_ASSOCIATE' then 'BUSINESS_ASSOCIATE'
    when p.role = 'TEAM_MEMBER' and p.sales_sub_role is null then 'SALES_EXECUTIVE'
    else 'OTHER' end
  from public.profiles p where p.id = p_profile
$$;
revoke all on function private.demo_booker_kind(uuid) from public, anon, authenticated;

-- Every candidate for a booking with the facts it was ranked by, taken just before the booking (the booking itself changes them).
-- p_chosen: the Business Associate the booking is about to use (free by definition: it was checked inside its lock).
create or replace function private.demo_allocation_candidates(p_lead uuid, p_service text, p_language text, p_start timestamptz, p_end timestamptz, p_busy jsonb, p_chosen uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('baId', x.ba_id, 'name', x.full_name, 'speaks', x.speaks,
            'free', x.free, 'languageRank', x.lang_rank, 'workedWithClient', x.worked_with_client, 'categoryDemos', x.category_demos,
            'weekLoad', x.week_load, 'upcoming', x.upcoming, 'dayLoad', x.day_load, 'lastDemo', x.last_demo, 'chosen', x.ba_id = p_chosen)
          order by x.free desc, x.lang_rank, x.worked_with_client desc, x.category_demos desc, x.week_load, x.upcoming, x.day_load, x.last_demo nulls first, x.ba_id), '[]'::jsonb)
    from (select c.ba_id, c.speaks, p.full_name, f.*,
                 (c.ba_id = p_chosen or private.demo_ba_free(c.ba_id, p_start, p_end, coalesce(p_busy -> c.ba_id::text, '[]'::jsonb))) as free
            from private.demo_candidates(p_lead, p_service, p_language) c
            join public.profiles p on p.id = c.ba_id
           cross join lateral private.demo_rank_facts(c.ba_id, p_lead, p_language, p_start) f) x
$$;
revoke all on function private.demo_allocation_candidates(uuid, text, text, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- Record why the demo went to its Business Associate (p_cands from private.demo_allocation_candidates; p_fixed: the client already had them).
create or replace function private.demo_allocation_record(d public.ba_demos, p_lead uuid, p_language text, p_cands jsonb, p_fixed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_ba public.profiles;
  f jsonb := (select e from jsonb_array_elements(p_cands) e where (e ->> 'chosen')::boolean limit 1);
  v_parts text[] := '{}';
  v_rank integer;
  v_lang text := (select l.name from (values ('en','English'),('hi','Hindi'),('mr','Marathi'),('gu','Gujarati'),('ta','Tamil'),('te','Telugu'),('kn','Kannada'),
                    ('ml','Malayalam'),('bn','Bengali'),('pa','Punjabi'),('ur','Urdu'),('ar','Arabic'),('fr','French'),('es','Spanish'),('de','German')) l(code, name)
                  where l.code = lower(p_language));
begin
  select * into v_ba from public.profiles where id = d.assigned_to;
  v_rank := coalesce((f ->> 'languageRank')::int, 3);
  if p_fixed then v_parts := v_parts || 'already the Business Associate of this client'::text; end if;
  v_parts := v_parts || 'same department as the lead'::text || 'free at that time (working hours, no block, leave, meeting or other demo)'::text;
  if p_language is not null then
    v_parts := v_parts || case v_rank when 0 then format('speaks %s (native)', coalesce(v_lang, p_language)) when 1 then format('speaks %s (fluent)', coalesce(v_lang, p_language))
                                      when 2 then format('speaks %s (working)', coalesce(v_lang, p_language)) else format('no Business Associate speaks %s: an interpreter is needed', coalesce(v_lang, p_language)) end;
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
-- 4. Who may book: a Telecaller working on the lead; a Sales Executive or Business Associate for a field-visit lead they added; a
--    Business Associate for a client assigned to them; the MD. changed (was: Telecallers and the MD only).
-- ---------------------------------------------------------------------------
create or replace function private.demo_require_booker(p_lead uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_role() = 'SUPER_ADMIN' then
    if not exists (select 1 from public.customers where id = p_lead) then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
    return;
  end if;
  if private.is_telecaller() then
    if not private.can_access_customer(p_lead) then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
    return;
  end if;
  if private.is_field_visit_employee(private.my_id()) then
    if private.can_access_customer(p_lead)
       or exists (select 1 from public.field_visit_lead_routes r where r.lead_id = p_lead and r.created_by = private.my_id())
       or exists (select 1 from public.ba_contacts c where c.lead_id = p_lead and c.assigned_to = private.my_id()) then
      return;
    end if;
    raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001';
  end if;
  raise exception 'FORBIDDEN: Telecallers, Sales Executives and Business Associates book demos from their leads.' using errcode = '42501';
end $$;
revoke all on function private.demo_require_booker(uuid) from public, anon, authenticated;

-- changed: the reason when nobody can give the demo names the department rule; otherwise as 20270316000100
create or replace function public.demo_slots(p_lead uuid, p_service text, p_language text, p_client_tz text, p_from date default null, p_to date default null,
                                             p_busy jsonb default '{}'::jsonb, p_limit integer default 10)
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
  v_start := greatest(now() + make_interval(mins => s.min_notice_minutes),
                      case when p_from is null then now() else (p_from::timestamp at time zone p_client_tz) end);
  v_until := least(now() + make_interval(days => s.search_horizon_days),
                   case when p_to is null then 'infinity'::timestamptz else ((p_to + 1)::timestamp at time zone p_client_tz) end);
  v_t := to_timestamp(ceil(extract(epoch from v_start) / (s.slot_grid_minutes * 60)) * (s.slot_grid_minutes * 60));
  while v_t + make_interval(mins => v_dur) <= v_until and v_n < v_limit loop
    select * into v_pick from private.demo_pick(p_lead, p_service, p_language, v_t, v_t + make_interval(mins => v_dur + v_buf), p_busy);
    if v_pick.ba_id is not null then
      v_out := v_out || jsonb_build_object('start', v_t, 'end', v_t + make_interval(mins => v_dur),
        'localStart', to_char(v_t at time zone p_client_tz, 'YYYY-MM-DD"T"HH24:MI'), 'localLabel', to_char(v_t at time zone p_client_tz, 'Dy DD Mon, HH12:MI AM'),
        'needsInterpreter', not v_pick.speaks);
      v_n := v_n + 1;
    end if;
    v_t := v_t + make_interval(mins => s.slot_grid_minutes);
  end loop;
  return jsonb_build_object('slots', v_out, 'durationMinutes', v_dur, 'clientTimezone', p_client_tz,
    'reason', case when v_n = 0 then 'No Business Associate is free in this period. Try other dates: the next free times are shown when you search without dates.' end);
end $$;
revoke all on function public.demo_slots(uuid, text, text, text, date, date, jsonb, integer) from public, anon;
grant execute on function public.demo_slots(uuid, text, text, text, date, date, jsonb, integer) to authenticated;

-- changed: the allocation is recorded (demo_allocations); a Sales Executive or Business Associate may book (private.demo_require_booker);
-- the BA's notification names who booked; otherwise as 20270316000100.
create or replace function public.demo_book(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                            p_busy jsonb default '{}'::jsonb, p_note text default null)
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
begin
  perform private.demo_require_booker(p_lead);
  if p_key is null or length(p_key) < 8 or length(p_key) > 100 then raise exception 'VALIDATION_ERROR: The booking is missing its key.' using errcode = 'P0001'; end if;
  select * into d from public.ba_demos where idempotency_key = p_key;
  if d.id is not null then
    if d.booked_by is distinct from private.my_id() then raise exception 'CONFLICT: This booking key was used already.' using errcode = 'P0001'; end if;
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
  select * into v_ba_row from public.profiles where id = v_ba;
  select * into c from public.ba_contacts where lead_id = l.id for update;
  -- what the choice was made from, before this booking changes the figures
  v_fixed := c.id is not null;
  v_cands := private.demo_allocation_candidates(p_lead, p_service, lower(p_language), p_start, v_end + make_interval(mins => v_buf), p_busy, v_ba);
  if c.id is null then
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
          p_service, lower(p_language), p_client_tz, private.my_id(), 'PIPELINE', case when not v_speaks and private.is_telecaller() then private.my_id() end, p_key)
  returning * into d;
  update public.meetings set timezone = p_client_tz where source_type = 'ba_demo' and source_id = d.id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'BOOKED', private.my_id(), jsonb_build_object('ba', v_ba, 'language', lower(p_language), 'clientTimezone', p_client_tz, 'interpreter', not v_speaks, 'tried', to_jsonb(v_tried),
                                                            'bookedFrom', private.demo_booker_kind(private.my_id())));
  perform private.demo_allocation_record(d, l.id, lower(p_language), v_cands, v_fixed);
  perform private.ba_event(c.id, 'DEMO', format('Demo booked by %s for %s (client time %s).', v_me_name, to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'),
    to_char(d.starts_at at time zone p_client_tz, 'DD Mon YYYY HH12:MI AM')));
  perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  if v_ba <> private.my_id() then
    perform private.notify(v_ba, 'BA_DEMO_BOOKED', 'New demo assigned',
      format('%s: %s at %s, booked by %s%s.', coalesce(l.company, l.name), (select name from public.crm_services where code = p_service),
             to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM'), v_me_name,
             case when not v_speaks then ' (an interpreter is needed)' else '' end), 'ba_demo', d.id);
  end if;
  perform private.write_audit('DEMO_BOOKED', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'ba', v_ba, 'interpreter', not v_speaks,
    'bookedFrom', private.demo_booker_kind(private.my_id())));
  return private.demo_row(d);
end $$;
revoke all on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text) from public, anon;
grant execute on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text) to authenticated;

-- Why a demo went to its Business Associate. The BA, whoever booked it, the lead's Telecaller, the Sales Executive who added the field
-- lead and the managers of the BA see the reason; only the managers and the MD see the other candidates' names.
create or replace function public.demo_allocation_get(p_demo uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  a public.demo_allocations;
  d public.ba_demos;
  c public.ba_contacts;
  v_manager boolean;
begin
  select * into d from public.ba_demos where id = p_demo;
  if d.id is null then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001'; end if;
  select * into c from public.ba_contacts where id = d.contact_id;
  v_manager := private.demo_can_manage(d.assigned_to);
  if not (v_manager or d.assigned_to = private.my_id() or d.booked_by = private.my_id()
          or private.ba_contact_telecaller(c) = private.my_id()
          or exists (select 1 from public.field_visit_lead_routes r where r.lead_id = c.lead_id and r.created_by = private.my_id())) then
    raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001';
  end if;
  select * into a from public.demo_allocations where demo_id = d.id;
  if a.id is null then
    return jsonb_build_object('demoId', d.id, 'recorded', false, 'businessAssociate', (select p.full_name from public.profiles p where p.id = d.assigned_to),
      'reason', 'This demo was booked before the allocation history was kept, or scheduled by the Business Associate.');
  end if;
  return jsonb_build_object('demoId', d.id, 'recorded', true, 'at', a.created_at, 'bookedFrom', a.booked_from,
    'bookedBy', (select p.full_name from public.profiles p where p.id = a.booked_by),
    'businessAssociate', (select p.full_name from public.profiles p where p.id = a.ba_id), 'reason', a.reason,
    'candidateCount', jsonb_array_length(a.candidates),
    'candidates', case when v_manager then a.candidates else null end);
end $$;
revoke all on function public.demo_allocation_get(uuid) from public, anon;
grant execute on function public.demo_allocation_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. My Availability (the Business Associate's own; their managers read it)
-- ---------------------------------------------------------------------------
create or replace function private.ba_block_json(b public.ba_availability_blocks)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'kind', b.kind, 'recurring', b.weekday is not null, 'startsAt', b.starts_at, 'endsAt', b.ends_at,
    'weekday', b.weekday, 'startTime', to_char(b.start_time, 'HH24:MI'), 'endTime', to_char(b.end_time, 'HH24:MI'),
    'validFrom', b.valid_from, 'validUntil', b.valid_until, 'note', b.note, 'updatedAt', b.updated_at)
$$;
revoke all on function private.ba_block_json(public.ba_availability_blocks) from public, anon, authenticated;

-- The demos of a Business Associate, still to come, that their current availability no longer allows (ids).
create or replace function private.ba_demos_outside_hours(p_ba uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(d.id order by d.starts_at), '{}') from public.ba_demos d
   where d.assigned_to = p_ba and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now()
     and not private.ba_hours_ok(p_ba, d.starts_at, d.ends_at)
$$;
revoke all on function private.ba_demos_outside_hours(uuid) from public, anon, authenticated;

-- After a change: refuse when a booked demo that was inside the BA's availability before is outside it now (a booked slot is never
-- blocked or removed; the BA reschedules the demo first). p_before: the demos already outside before the change (left alone).
create or replace function private.ba_availability_after_change(p_ba uuid, p_before uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_new uuid[];
  v_first public.ba_demos;
begin
  select coalesce(array_agg(x), '{}') into v_new from unnest(private.ba_demos_outside_hours(p_ba)) x where not (x = any(p_before));
  if cardinality(v_new) > 0 then
    select * into v_first from public.ba_demos where id = v_new[1];
    raise exception 'CONFLICT: % booked demo(s) fall in this time (first: % on %). Booked slots cannot be blocked or removed: reschedule or cancel the demo first.',
      cardinality(v_new), coalesce((select coalesce(l.company, l.name) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.id = v_first.contact_id), 'a client'),
      to_char(v_first.starts_at at time zone private.ba_tz(p_ba), 'DD Mon YYYY HH12:MI AM') using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.ba_availability_after_change(uuid, uuid[]) from public, anon, authenticated;

-- The Telecallers and Sales Executives waiting on this Business Associate (a client of theirs needs a demo time) hear once a day that the
-- BA's availability changed.
create or replace function private.ba_availability_changed(p_ba uuid, p_what text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_name text := (select full_name from public.profiles where id = p_ba);
  r record;
begin
  for r in
    select distinct x.person from (
      select private.ba_contact_telecaller(c) as person from public.ba_contacts c
       where c.assigned_to = p_ba and c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'FOLLOW_UP_REQUIRED')
      union
      select r2.created_by from public.ba_contacts c join public.field_visit_lead_routes r2 on r2.lead_id = c.lead_id
       where c.assigned_to = p_ba and c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'FOLLOW_UP_REQUIRED')) x
     where x.person is not null and x.person <> p_ba
  loop
    perform private.notify_once(r.person, 'BA_AVAILABILITY_CHANGED', 'Business Associate availability changed',
      format('%s changed their demo availability (%s). New demo times may be free for your clients.', v_name, p_what),
      'profile', p_ba, format('ba-avail:%s:%s:%s', p_ba, r.person, to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')), '{}'::jsonb, 'normal');
  end loop;
end $$;
revoke all on function private.ba_availability_changed(uuid, text) from public, anon, authenticated;

-- Everything the availability calendar shows for [p_from, p_to] (at most 62 days): weekly hours, the BA's blocks, booked demos, CRM
-- meetings, approved leave and holidays. p_ba: a manager reading one of their Business Associates (read only).
create or replace function public.ba_availability_get(p_from date, p_to date, p_ba uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
    'weekly', coalesce((select jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time)
                          from public.meeting_availability a where a.host_id = v_ba), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(private.ba_block_json(b) order by b.weekday nulls first, b.starts_at, b.start_time)
                          from public.ba_availability_blocks b where b.ba_id = v_ba
                           and ((b.starts_at is not null and b.starts_at < v_to and b.ends_at > v_from)
                                or (b.weekday is not null and (b.valid_until is null or b.valid_until >= p_from) and (b.valid_from is null or b.valid_from <= p_to)))), '[]'::jsonb),
    'demos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status, 'title', d.title,
                                'client', coalesce(l.company, l.name), 'contactId', d.contact_id) order by d.starts_at)
                         from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
                        where d.assigned_to = v_ba and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED') and d.starts_at < v_to and d.ends_at > v_from), '[]'::jsonb),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'startsAt', m.starts_at, 'endsAt', m.ends_at, 'title', m.title) order by m.starts_at)
                            from public.meetings m where m.host_id = v_ba and m.status in ('REQUESTED', 'PROPOSED', 'SCHEDULED')
                             and m.source_type is distinct from 'ba_demo' and m.starts_at < v_to and m.ends_at > v_from), '[]'::jsonb),
    'leave', coalesce((select jsonb_agg(jsonb_build_object('start', r.start_date, 'end', r.end_date) order by r.start_date)
                         from public.leave_requests r where r.employee_id = v_ba and r.status = 'APPROVED' and r.end_date >= p_from and r.start_date <= p_to), '[]'::jsonb),
    'holidays', coalesce((select jsonb_agg(h.day order by h.day) from public.office_holidays h where h.day between p_from and p_to), '[]'::jsonb),
    'demoMinutes', coalesce((select jsonb_agg(distinct coalesce(x.duration_minutes, 45)) from public.ba_product_skills s left join public.demo_product_settings x on x.service_code = s.service_code
                              where s.ba_id = v_ba and s.active), '[]'::jsonb));
end $$;
revoke all on function public.ba_availability_get(date, date, uuid) from public, anon;
grant execute on function public.ba_availability_get(date, date, uuid) to authenticated;

-- The BA's weekly working hours: [{weekday 0-6 (Sunday 0), start 'HH:MM', end 'HH:MM'}]; an empty list means the default hours
-- (Mon-Sat 10:00-18:00). These are the Meetings working hours too (one set of hours per person).
create or replace function public.ba_availability_weekly_save(p_hours jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_before uuid[];
begin
  perform private.require_business_associate();
  if p_hours is null or jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) > 28 then
    raise exception 'VALIDATION_ERROR: Send the working hours as a list (at most 28 periods).' using errcode = 'P0001';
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
end $$;
revoke all on function public.ba_availability_weekly_save(jsonb) from public, anon;
grant execute on function public.ba_availability_weekly_save(jsonb) to authenticated;

-- Add (p_id null) or change one of the BA's own blocks. p_data: { kind, recurring, startsAt, endsAt } or
-- { kind, recurring: true, weekday, startTime, endTime, validFrom?, validUntil? }, note.
create or replace function public.ba_availability_block_save(p_id uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  if v_kind not in ('AVAILABLE', 'BLOCKED', 'BREAK', 'MEETING') then raise exception 'VALIDATION_ERROR: Choose what this time is: available, blocked, break or meeting.' using errcode = 'P0001'; end if;
  if v_note is not null and length(v_note) > 300 then raise exception 'VALIDATION_ERROR: Keep the note under 300 characters.' using errcode = 'P0001'; end if;
  begin
    if v_recurring then
      if v_kind = 'AVAILABLE' then raise exception 'VALIDATION_ERROR: Weekly available time is set in the working hours; add extra hours for a particular date.' using errcode = 'P0001'; end if;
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
end $$;
revoke all on function public.ba_availability_block_save(uuid, jsonb) from public, anon;
grant execute on function public.ba_availability_block_save(uuid, jsonb) to authenticated;

create or replace function public.ba_availability_block_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  b public.ba_availability_blocks;
  v_before uuid[];
begin
  perform private.require_business_associate();
  perform pg_advisory_xact_lock(hashtext('ba_demo:' || me::text));
  select * into b from public.ba_availability_blocks where id = p_id and ba_id = me for update;
  if b.id is null then raise exception 'NOT_FOUND: Availability entry not found.' using errcode = 'P0001'; end if;
  v_before := private.ba_demos_outside_hours(me);
  delete from public.ba_availability_blocks where id = b.id;
  -- removing a date's extra hours must not leave a booked demo outside the hours
  perform private.ba_availability_after_change(me, v_before);
  perform private.write_audit('BA_AVAILABILITY_BLOCK_REMOVED', 'ba_availability_block', b.id, (select department_id from public.profiles where id = me),
    (select team_id from public.profiles where id = me), private.ba_block_json(b));
  perform private.ba_availability_changed(me, 'removed ' || lower(b.kind));
  return jsonb_build_object('id', b.id, 'removed', true);
end $$;
revoke all on function public.ba_availability_block_delete(uuid) from public, anon;
grant execute on function public.ba_availability_block_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The Business Associate's demo board
-- ---------------------------------------------------------------------------
-- Where a lead came from: a Sales Executive's field visit, a Telecaller (Crocodial), or another source (the lead's own source).
create or replace function private.lead_origin(p_lead uuid, c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when r.lead_id is not null or lower(coalesce(l.lead_source, '')) = 'field visit' then
      jsonb_build_object('kind', 'FIELD_VISIT', 'label', 'Sales Executive – Field Visit',
        'by', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = coalesce(r.created_by, l.created_by)))
    when c.telecaller_id is not null or o.sales_sub_role = 'TELECALLER'
         or exists (select 1 from public.crocodial_crm_lead_links k where k.customer_id = l.id) then
      jsonb_build_object('kind', 'TELECALLER', 'label', 'Telecaller – Crocodial',
        'by', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = coalesce(private.ba_contact_telecaller(c), l.owner_id)))
    else jsonb_build_object('kind', 'OTHER', 'label', coalesce(l.lead_source, 'Other'),
        'by', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = coalesce(l.created_by, l.owner_id)))
  end
  from public.customers l
  left join public.field_visit_lead_routes r on r.lead_id = l.id
  left join public.profiles o on o.id = l.owner_id
  where l.id = p_lead
$$;
revoke all on function private.lead_origin(uuid, public.ba_contacts) from public, anon, authenticated;

-- The demo as the lifecycle names it (one word for the three dashboards). Stored values are unchanged.
create or replace function private.demo_lifecycle(d public.ba_demos, c public.ba_contacts, l public.customers)
returns text language sql stable set search_path = '' as $$
  select case
    when l.lifecycle_stage in ('POTENTIAL', 'ONBOARDING', 'CUSTOMER') or c.stage in ('CONVERSION_SUBMITTED', 'COMPLETED') then 'CONVERTED'
    when c.stage = 'LOST' or l.lifecycle_stage = 'LOST' or l.call_status = 'NOT_INTERESTED' then 'NOT_INTERESTED'
    when d.status = 'CANCELLED' then 'CANCELLED'
    when d.no_show = 'CLIENT' then 'CUSTOMER_DID_NOT_ATTEND'
    when d.status = 'COMPLETED' and c.demo_status = 'FOLLOW_UP_REQUIRED' then 'FOLLOW_UP_REQUIRED'
    when d.status = 'COMPLETED' then 'COMPLETED'
    when d.started_at is not null and d.ended_at is null then 'IN_PROGRESS'
    when d.status = 'RESCHEDULED' then 'RESCHEDULED'
    else 'SCHEDULED' end
$$;
revoke all on function private.demo_lifecycle(public.ba_demos, public.ba_contacts, public.customers) from public, anon, authenticated;

create or replace function private.ba_board_ok(d public.ba_demos, c public.ba_contacts, l public.customers, o jsonb, p_filter text, p_today date)
returns boolean language sql stable set search_path = '' as $$
  select case p_filter
    when 'ALL' then true
    when 'TELECALLER' then o ->> 'kind' = 'TELECALLER'
    when 'FIELD_VISIT' then o ->> 'kind' = 'FIELD_VISIT'
    when 'TODAY' then (d.starts_at at time zone 'Asia/Kolkata')::date = p_today and d.status <> 'CANCELLED'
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
$$;
revoke all on function private.ba_board_ok(public.ba_demos, public.ba_contacts, public.customers, jsonb, text, date) from public, anon, authenticated;

-- p_filter: ALL, TELECALLER, FIELD_VISIT, TODAY, UPCOMING, COMPLETED, PENDING (time passed, no outcome), RESCHEDULED, CANCELLED, CONVERTED,
-- HOT, WARM (Mediocre), COLD. The cards and the table count the same rows.
create or replace function public.ba_demo_board(p_filter text default 'ALL', p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
          'rescheduleCount', coalesce((p.d).reschedule_count, 0), 'startedAt', (p.d).started_at, 'endedAt', (p.d).ended_at, 'feedback', (p.d).feedback,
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
                   (p.d).starts_at desc)
        from (select * from picked q
               order by case when (q.d).status in ('SCHEDULED', 'RESCHEDULED') and (q.d).ends_at > now() then 0 else 1 end,
                        case when (q.d).status in ('SCHEDULED', 'RESCHEDULED') and (q.d).ends_at > now() then (q.d).starts_at end asc,
                        (q.d).starts_at desc, (q.d).id
               limit v_size offset (v_page - 1) * v_size) p), '[]'::jsonb)));
end $$;
revoke all on function public.ba_demo_board(text, text, integer, integer) from public, anon;
grant execute on function public.ba_demo_board(text, text, integer, integer) to authenticated;

-- The Crocodial history of one client assigned to the Business Associate (every caller's calls, remarks and follow-ups on that lead).
create or replace function public.ba_contact_crocodial(p_contact uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  k public.crocodial_crm_lead_links;
begin
  perform private.require_business_associate();
  select * into c from public.ba_contacts where id = p_contact and assigned_to = private.my_id();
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

-- Crocodial calls on every client assigned to the Business Associate in [p_from, p_to] (India dates), with who made each call, apart from
-- the BA's own calls (croc_activity / My calls). Totals cover the whole period; the list is paged. No phone numbers.
create or replace function public.ba_assigned_calls(p_from date, p_to date, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
                  'completed', count(*) filter (where d.status = 'COMPLETED' and d.starts_at >= v_from and d.starts_at < v_to),
                  'pending', count(*) filter (where d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at <= now()))
                  from public.ba_demos d where d.assigned_to = me),
      'total', (select count(*) from calls), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(jsonb_build_object('at', x.call_at, 'type', x.call_type, 'connected', x.connected, 'seconds', x.duration_seconds,
                                  'contactId', x.contact_id, 'client', coalesce(x.company, x.name),
                                  'by', coalesce((select p.full_name from public.profiles p where p.id = x.person), 'Not attributed'), 'byMe', x.person = me) order by x.call_at desc)
                           from (select * from calls order by call_at desc, external_id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb)));
end $$;
revoke all on function public.ba_assigned_calls(date, date, integer, integer) from public, anon;
grant execute on function public.ba_assigned_calls(date, date, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. The person who added a field lead follows its demo; duplicate leads by phone number
-- ---------------------------------------------------------------------------
-- The demo of a lead, for whoever may book it (private.demo_require_booker): its current or latest demo, the Business Associate, why.
create or replace function public.lead_demo_status(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  d public.ba_demos;
begin
  perform private.demo_require_booker(p_lead);
  select * into l from public.customers where id = p_lead;
  select * into c from public.ba_contacts where lead_id = p_lead;
  if c.id is null then
    return jsonb_build_object('leadId', l.id, 'temperature', l.lead_temperature, 'demoStatus', null, 'businessAssociate', null, 'demo', null);
  end if;
  select * into d from public.ba_demos where contact_id = c.id order by (status in ('SCHEDULED', 'RESCHEDULED') and ends_at > now()) desc, starts_at desc limit 1;
  return jsonb_build_object('leadId', l.id, 'temperature', l.lead_temperature, 'demoStatus', c.demo_status, 'stage', c.stage,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.assigned_to),
    'demo', case when d.id is not null then private.demo_row(d) || jsonb_build_object('lifecycle', private.demo_lifecycle(d, c, l),
              'allocationReason', (select a.reason from public.demo_allocations a where a.demo_id = d.id)) end);
end $$;
revoke all on function public.lead_demo_status(uuid) from public, anon;
grant execute on function public.lead_demo_status(uuid) to authenticated;

-- An open lead (Lead or Potential) of the department with the same phone number (last 10 digits, as Crocodial matching).
create or replace function private.lead_duplicate_of(p_department uuid, p_phone text, p_except uuid default null)
returns public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where c.department_id = p_department and private.croc_phone_key(c.phone) = private.croc_phone_key(p_phone)
     and private.croc_phone_key(p_phone) is not null and length(private.croc_phone_key(p_phone)) >= 8
     and c.lifecycle_stage in ('LEAD', 'POTENTIAL') and c.id is distinct from p_except
   order by c.created_at limit 1
$$;
revoke all on function private.lead_duplicate_of(uuid, text, uuid) from public, anon, authenticated;

create or replace function private.lead_duplicate_refuse(p_department uuid, p_phone text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  x public.customers := private.lead_duplicate_of(p_department, p_phone);
begin
  if x.id is not null then
    raise exception 'CONFLICT: This number is already a lead (%). %', coalesce(x.company, x.name),
      case when private.can_access_customer(x.id) then 'Open that lead and update it instead of adding a new one.'
           when x.owner_id is null then 'It is waiting for the Department Head to assign it; ask them to give it to you.'
           else format('It is with %s. Ask your Department Head if it should move to you.', (select p.full_name from public.profiles p where p.id = x.owner_id)) end
      using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.lead_duplicate_refuse(uuid, text) from public, anon, authenticated;

-- For the Add Lead forms: is there already an open lead with this number in my department? (Who has it; whether I may open it.)
create or replace function public.lead_duplicate_check(p_phone text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  x public.customers;
begin
  select * into me from public.profiles where id = private.my_id() and status = 'ACTIVE';
  if me.id is null or me.department_id is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  if p_phone is null or length(p_phone) > 40 then raise exception 'VALIDATION_ERROR: Enter the phone number.' using errcode = 'P0001'; end if;
  x := private.lead_duplicate_of(me.department_id, p_phone);
  if x.id is null then return jsonb_build_object('duplicate', false); end if;
  return jsonb_build_object('duplicate', true, 'leadId', case when private.can_access_customer(x.id) then x.id end,
    'name', x.name, 'company', x.company, 'canOpen', private.can_access_customer(x.id), 'stage', x.lifecycle_stage,
    'source', x.lead_source, 'owner', (select p.full_name from public.profiles p where p.id = x.owner_id),
    'hasBusinessAssociate', exists (select 1 from public.ba_contacts c where c.lead_id = x.id));
end $$;
revoke all on function public.lead_duplicate_check(text) from public, anon;
grant execute on function public.lead_duplicate_check(text) to authenticated;

-- changed: a new lead whose number is already an open lead of the department is refused (update that lead instead); otherwise as
-- 20270327000100.
create or replace function public.telecaller_lead_save(p_id uuid, p_fields jsonb, p_services text[], p_temperature text, p_call_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_old text;
  c public.customers;
begin
  perform private.require_telecaller();
  if p_temperature is null or p_temperature not in ('HOT', 'WARM', 'COLD') then raise exception 'VALIDATION_ERROR: Choose the lead temperature: Hot, Warm or Cold.' using errcode = 'P0001'; end if;
  if p_call_status is null or p_call_status not in ('PENDING', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP_REQUIRED', 'NOT_INTERESTED', 'COMPLETED') then raise exception 'VALIDATION_ERROR: Choose the call status.' using errcode = 'P0001'; end if;
  if p_id is null then
    perform private.lead_duplicate_refuse((select department_id from public.profiles where id = private.my_id()), p_fields ->> 'phone');
    v_id := public.create_lead(p_fields || jsonb_build_object('ownerId', private.my_id()), p_services);
  else
    select lead_temperature into v_old from public.customers where id = p_id and owner_id = private.my_id() and lifecycle_stage = 'LEAD';
    if not found then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
    perform public.update_lead(p_id, p_fields - 'ownerId', p_services);
  end if;
  update public.customers set lead_temperature = p_temperature, call_status = p_call_status where id = v_id returning * into c;
  if p_id is not null then
    insert into public.customer_activities (customer_id, type, note) values (v_id, 'LEAD_UPDATED', format('Temperature %s, call status %s', initcap(p_temperature), initcap(replace(lower(p_call_status), '_', ' '))));
  end if;
  perform private.ba_sync_lead(v_id, v_old, false);
  return private.telecaller_lead_json(c);
end $$;
revoke all on function public.telecaller_lead_save(uuid, jsonb, text[], text, text) from public, anon;
grant execute on function public.telecaller_lead_save(uuid, jsonb, text[], text, text) to authenticated;

-- changed: a new quick field lead whose number is already an open lead of the department is refused (a retry of the same request still
-- returns the lead it made); otherwise as 20270412000100.
create or replace function public.field_lead_quick_create(p_fields jsonb, p_services text[], p_request uuid, p_photo uuid, p_location jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_fields ->> 'name', ''));
  v_company text := btrim(coalesce(p_fields ->> 'company', ''));
  v_phone text := btrim(coalesce(p_fields ->> 'phone', ''));
  v_status text := p_location ->> 'status';
begin
  perform private.require_field_lead_staff();
  if p_request is null then raise exception 'VALIDATION_ERROR: A request id is needed.' using errcode = 'P0001'; end if;
  if v_name = '' then raise exception 'VALIDATION_ERROR: Enter the customer''s name.' using errcode = 'P0001'; end if;
  if v_company = '' then raise exception 'VALIDATION_ERROR: Enter the business name.' using errcode = 'P0001'; end if;
  if v_phone = '' then raise exception 'VALIDATION_ERROR: Enter the mobile number.' using errcode = 'P0001'; end if;
  if p_photo is null then raise exception 'VALIDATION_ERROR: Add a photo of the visiting card or the shop banner.' using errcode = 'P0001'; end if;
  if p_location is null or v_status is null or v_status not in ('CAPTURED', 'UNAVAILABLE') then
    raise exception 'VALIDATION_ERROR: The location (or why it is not available) is needed.' using errcode = 'P0001';
  end if;
  if v_status = 'CAPTURED' and (p_location ->> 'latitude' is null or p_location ->> 'longitude' is null
     or (p_location ->> 'latitude')::numeric not between -90 and 90 or (p_location ->> 'longitude')::numeric not between -180 and 180) then
    raise exception 'VALIDATION_ERROR: The location is not valid.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(auth.uid()::text, '') || ':' || p_request::text, 0));
  v_id := private.lead_request_find(p_request);
  if v_id is not null then return jsonb_build_object('id', v_id, 'existing', true); end if;
  perform private.lead_duplicate_refuse((select department_id from public.profiles where id = private.my_id()), v_phone);
  insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone, whatsapp, email, city, address, business_category, lead_source, notes)
  values (null, 'LEAD', 'NEW', v_name, v_company, v_phone, nullif(btrim(p_fields ->> 'whatsapp'), ''), nullif(btrim(p_fields ->> 'email'), ''),
          nullif(btrim(p_fields ->> 'city'), ''), nullif(btrim(p_fields ->> 'address'), ''), nullif(btrim(p_fields ->> 'businessCategory'), ''), 'Field visit',
          nullif(btrim(p_fields ->> 'notes'), ''))
  returning id into v_id;
  if coalesce(array_length(p_services, 1), 0) > 0 then perform private.set_customer_services(v_id, p_services); end if;
  insert into public.customer_activities (customer_id, type, note) values (v_id, 'LEAD_CREATED', 'Lead added from a field visit (quick capture)');
  perform private.sync_lead_note(v_id, p_fields ->> 'notes');
  perform private.field_lead_capture_record(v_id, p_photo, p_location);
  perform private.lead_request_record(p_request, v_id);
  return jsonb_build_object('id', v_id, 'existing', false);
end $$;
revoke all on function public.field_lead_quick_create(jsonb, text[], uuid, uuid, jsonb) from public, anon;
grant execute on function public.field_lead_quick_create(jsonb, text[], uuid, uuid, jsonb) to authenticated;
grant execute on function private.lead_duplicate_refuse(uuid, text) to authenticated;   -- called from the security-invoker function above

-- changed: each lead also carries its temperature, the hand-over's demo status, the Business Associate and the next / latest demo, so the
-- person who added it follows the demo; otherwise as 20270412000100.
create or replace function public.field_lead_my_added(p_status text default 'ALL', p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
begin
  if p_status is null or p_status not in ('PENDING', 'ASSIGNED', 'ALL') then raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001'; end if;
  return (
    with mine as (
      select r.lead_id, r.status, r.assigned_to, r.assigned_at, r.created_at from public.field_visit_lead_routes r
       where r.created_by = me and (p_status = 'ALL' or r.status = p_status))
    select jsonb_build_object(
      'total', (select count(*) from mine), 'page', v_page, 'pageSize', v_size,
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'leadId', c.id, 'name', c.name, 'company', c.company, 'phone', c.phone, 'status', m.status, 'createdAt', m.created_at,
          'assignedTo', (select p.full_name from public.profiles p where p.id = m.assigned_to), 'assignedAt', m.assigned_at,
          'stage', c.lifecycle_stage, 'hasPhoto', cap.lead_id is not null, 'location', cap.location_status,
          'temperature', c.lead_temperature, 'demoStatus', k.demo_status,
          'businessAssociate', (select p.full_name from public.profiles p where p.id = k.assigned_to),
          'demo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status, 'lifecycle', private.demo_lifecycle(d, k, c))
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
-- 8. Live updates and notifications
-- ---------------------------------------------------------------------------
-- A real change of a lead's status (Hot / Mediocre / Cold), call status, lead status or follow-up date, by anyone: the assigned Business
-- Associate's open pages reload (ba_contacts is on Realtime) and the client's timeline says what changed. Saving without a change does
-- nothing; filters on a screen never write.
create or replace function private.tg_customer_ba_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_parts text[] := '{}';
  c public.ba_contacts;
begin
  select * into c from public.ba_contacts where lead_id = new.id;
  if c.id is null then return null; end if;
  if old.lead_temperature is distinct from new.lead_temperature then
    v_parts := v_parts || format('lead status %s → %s', coalesce(private.ba_qualification_label(old.lead_temperature), 'not set'), coalesce(private.ba_qualification_label(new.lead_temperature), 'not set'));
  end if;
  if old.call_status is distinct from new.call_status then
    v_parts := v_parts || format('call status %s', coalesce(initcap(replace(lower(new.call_status), '_', ' ')), 'cleared'));
  end if;
  if old.next_follow_up_at is distinct from new.next_follow_up_at then
    v_parts := v_parts || format('follow-up %s', coalesce(to_char(new.next_follow_up_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), 'cleared'));
  end if;
  update public.ba_contacts set updated_at = now() where id = c.id;
  if cardinality(v_parts) > 0 then
    insert into public.ba_contact_events (contact_id, kind, note, actor_id)
    values (c.id, 'NOTE', left(format('Lead updated by %s: %s.', coalesce((select full_name from public.profiles where id = private.my_id()), 'the system'), array_to_string(v_parts, ', ')), 2000), private.my_id());
  end if;
  return null;
end $$;
revoke all on function private.tg_customer_ba_touch() from public, anon, authenticated;
drop trigger if exists customers_ba_touch on public.customers;
create trigger customers_ba_touch after update of lead_temperature, call_status, lead_status, next_follow_up_at on public.customers
  for each row when (old.lead_temperature is distinct from new.lead_temperature or old.call_status is distinct from new.call_status
                     or old.lead_status is distinct from new.lead_status or old.next_follow_up_at is distinct from new.next_follow_up_at)
  execute function private.tg_customer_ba_touch();

-- A demo booked by a Sales Executive (or for a field lead they added): they hear when it is rescheduled, completed or cancelled, as the
-- Telecaller already does (20270327000100), without telling the Telecaller twice.
create or replace function private.tg_ba_demo_tell_source()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  v_what text;
  v_tc uuid;
  r record;
begin
  if new.status is not distinct from old.status and new.starts_at is not distinct from old.starts_at and new.no_show is not distinct from old.no_show then return null; end if;
  select * into c from public.ba_contacts where id = new.contact_id;
  select * into l from public.customers where id = c.lead_id;
  v_tc := private.ba_contact_telecaller(c);
  v_what := case when new.no_show = 'CLIENT' and old.no_show is distinct from 'CLIENT' then 'the client did not attend'
                 when new.status = 'CANCELLED' then 'cancelled'
                 when new.status = 'COMPLETED' then 'completed'
                 when new.starts_at is distinct from old.starts_at then format('rescheduled to %s', to_char(new.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'))
                 else null end;
  if v_what is null then return null; end if;
  for r in
    select distinct x.person from (
      select new.booked_by as person
      union select f.created_by from public.field_visit_lead_routes f where f.lead_id = c.lead_id) x
     where x.person is not null and x.person <> new.assigned_to and x.person is distinct from v_tc
  loop
    perform private.notify_once(r.person, case when new.status = 'COMPLETED' then 'DEMO_COMPLETED' when new.status = 'CANCELLED' then 'DEMO_CANCELLED' else 'DEMO_UPDATED' end,
      format('Demo %s', v_what), format('%s: the demo with %s was %s.', coalesce(l.company, l.name), (select p.full_name from public.profiles p where p.id = new.assigned_to), v_what),
      'customer', l.id, format('demo-src:%s:%s:%s:%s', new.id, r.person, new.status, ((extract(epoch from coalesce(new.updated_at, now())) * 1000)::bigint)::text), '{}'::jsonb, 'normal');
  end loop;
  return null;
end $$;
revoke all on function private.tg_ba_demo_tell_source() from public, anon, authenticated;
drop trigger if exists ba_demos_tell_source on public.ba_demos;
create trigger ba_demos_tell_source after update on public.ba_demos for each row execute function private.tg_ba_demo_tell_source();

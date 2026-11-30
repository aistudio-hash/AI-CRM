-- Global client demo pipeline, phase 4: performance and the language gap report (docs/superpowers/specs/2026-11-29-global-demo-pipeline-design.md).
--   * telecallers per week: the MD's headline metric (default: demos completed successfully, i.e. completed with the authorised person
--     present), ranked within a peer group of the same language and country; alongside, demos booked, show rate, demo -> sale and calls;
--   * Business Associates per week: completed, show rate, running long, hand-backs, BA no-shows, demo -> sale;
--   * the language gap report: per client language and country, demos that needed an interpreter, searches that found nobody speaking the
--     language, leads in that language still waiting for a demo; against the period before.
-- A week is PRELIMINARY until it is over, then FINAL. Someone with nothing to count is "not evaluated", never a low performer.
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
-- demo -> sale: a sale on the lead within this many days of a completed demo
alter table public.demo_settings add column if not exists sale_window_days integer not null default 30;
do $$ begin
  alter table public.demo_settings add constraint demo_settings_sale_window_check check (sale_window_days between 1 and 180);
exception when duplicate_object then null; end $$;

-- A search for demo times in a language nobody speaks (the server records it when a telecaller asks for times): the hiring signal.
create table if not exists public.demo_language_requests (
  id bigint generated always as identity primary key,
  lead_id uuid references public.customers (id) on delete set null,
  telecaller_id uuid references public.profiles (id) on delete set null,
  language text not null check (language ~ '^[a-z]{2}$'),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  service_code text,
  at timestamptz not null default now()
);
create index if not exists demo_language_requests_at_idx on public.demo_language_requests (at, language);
alter table public.demo_language_requests enable row level security;
revoke all on public.demo_language_requests from public, anon, authenticated;

-- Record a search when no Business Associate with the product speaks the language (once per lead, language and day).
create or replace function public.demo_language_request_log(p_lead uuid, p_service text, p_language text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_lang text := lower(nullif(btrim(coalesce(p_language, '')), ''));
begin
  if v_lang is null or v_lang !~ '^[a-z]{2}$' or private.my_id() is null or not private.can_access_customer(p_lead) then return false; end if;
  if exists (select 1 from private.demo_candidates_open(p_service, v_lang) c where c.speaks) then return false; end if;
  if exists (select 1 from public.demo_language_requests r where r.lead_id = p_lead and r.language = v_lang and r.at > now() - interval '1 day') then return false; end if;
  insert into public.demo_language_requests (lead_id, telecaller_id, language, country, service_code)
  values (p_lead, private.my_id(), v_lang, (select country from public.customers where id = p_lead), p_service);
  return true;
end $$;
revoke all on function public.demo_language_request_log(uuid, text, text) from public, anon;
grant execute on function public.demo_language_request_log(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who sees whose performance
-- ---------------------------------------------------------------------------
-- The MD, HR, the CEO of the person's department, their Department Head, their Team Lead; and the person themselves.
create or replace function private.demo_perf_visible(p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_profile = private.my_id()
      or private.my_role() = 'SUPER_ADMIN'
      or private.is_hr_staff()
      or exists (select 1 from public.profiles p where p.id = p_profile and (
            (private.my_role() = 'DEPARTMENT_HEAD' and p.department_id = private.my_department_id())
         or exists (select 1 from public.department_operations_owner o where o.department_id = p.department_id and o.operations_head_id = private.my_id())
         or (private.my_role() = 'TEAM_HEAD' and private.lead_sees(p.team_id, p.id))))
$$;
revoke all on function private.demo_perf_visible(uuid) from public, anon, authenticated;

create or replace function private.demo_perf_can_see_all()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_role() = 'SUPER_ADMIN' or private.is_hr_staff() or exists (select 1 from public.profiles p where p.id = private.my_id() and p.is_operations_head)
$$;
revoke all on function private.demo_perf_can_see_all() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The figures of one person and one week
-- ---------------------------------------------------------------------------
-- A sale after a completed demo: the lead became a customer within the window (customer_since).
create or replace function private.demo_led_to_sale(d public.ba_demos, p_window integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select d.status = 'COMPLETED' and exists (
    select 1 from public.ba_contacts c join public.customers l on l.id = c.lead_id
     where c.id = d.contact_id and l.customer_since is not null
       and l.customer_since >= (d.starts_at at time zone 'Asia/Kolkata')::date and l.customer_since <= (d.starts_at at time zone 'Asia/Kolkata')::date + p_window)
$$;
revoke all on function private.demo_led_to_sale(public.ba_demos, integer) from public, anon, authenticated;

-- p_role: TELECALLER (demos they booked) or BA (demos they gave). The week: Monday p_week .. Sunday, India time.
create or replace function private.demo_perf_row(p_profile uuid, p_role text, p_week date, p_window integer, p_headline text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
    select count(*) filter (where d.starts_at < now()),
           count(*) filter (where d.started_at is not null),
           count(*) filter (where d.status = 'COMPLETED' and d.authorised_person_attended),
           count(*) filter (where d.no_show = 'CLIENT'),
           count(*) filter (where d.no_show = 'BA' and d.started_at is null),
           count(*) filter (where private.demo_led_to_sale(d, p_window))
      into v_due, v_held, v_completed, v_client_ns, v_ba_ns, v_sales
      from public.ba_demos d where d.booked_by = p_profile and d.starts_at >= v_from and d.starts_at < v_to;
    select w.actual_calls into v_calls from public.telecaller_weekly_performance w where w.profile_id = p_profile and w.week_start = p_week;
  else
    v_booked := null;
    select count(*) filter (where d.starts_at < now()),
           count(*) filter (where d.started_at is not null),
           count(*) filter (where d.status = 'COMPLETED' and d.authorised_person_attended),
           count(*) filter (where d.no_show = 'CLIENT'),
           count(*) filter (where d.no_show = 'BA' and d.started_at is null),
           count(*) filter (where private.demo_led_to_sale(d, p_window))
      into v_due, v_held, v_completed, v_client_ns, v_ba_ns, v_sales
      from public.ba_demos d where d.assigned_to = p_profile and d.starts_at >= v_from and d.starts_at < v_to;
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
end $$;
revoke all on function private.demo_perf_row(uuid, text, date, integer, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The performance list (paged): everyone the caller may see, ranked within their peer group by the headline metric
-- ---------------------------------------------------------------------------
create or replace function public.demo_performance(p_role text, p_week date default null, p_department uuid default null, p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.demo_settings;
  v_week date := date_trunc('week', coalesce(p_week, (now() at time zone 'Asia/Kolkata')::date))::date;
  v_rows jsonb;
  v_total integer;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  if p_role not in ('TELECALLER', 'BA') then raise exception 'VALIDATION_ERROR: Choose telecallers or Business Associates.' using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  with people as (
    select p.id from public.profiles p
     where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'
       and p.sales_sub_role = case p_role when 'TELECALLER' then 'TELECALLER' else 'BUSINESS_ASSOCIATE' end
       and (p_department is null or p.department_id = p_department)
       and private.demo_perf_visible(p.id)),
  rows as (select private.demo_perf_row(x.id, p_role, v_week, s.sale_window_days, s.headline_metric) r from people x),
  ranked as (
    select r || jsonb_build_object(
             'peerRank', case when (r ->> 'evaluated')::boolean then rank() over (partition by r ->> 'peerGroup', (r ->> 'evaluated')::boolean order by (r ->> 'headline')::numeric desc nulls last) end,
             'peerSize', count(*) filter (where (r ->> 'evaluated')::boolean) over (partition by r ->> 'peerGroup')) r
      from rows)
  select count(*), coalesce(jsonb_agg(r order by r ->> 'peerGroup', (r ->> 'evaluated')::boolean desc, (r ->> 'headline')::numeric desc nulls last, r ->> 'name')
                            filter (where true), '[]'::jsonb)
    into v_total, v_rows from ranked;
  return jsonb_build_object('role', p_role, 'weekStart', v_week, 'weekEnd', v_week + 6,
    'status', case when (now() at time zone 'Asia/Kolkata')::date > v_week + 6 then 'FINAL' else 'PRELIMINARY' end,
    'headlineMetric', s.headline_metric, 'saleWindowDays', s.sale_window_days, 'total', v_total,
    'rows', coalesce((select jsonb_agg(e) from (select e from jsonb_array_elements(v_rows) e offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) x), '[]'::jsonb));
end $$;
revoke all on function public.demo_performance(text, date, uuid, integer, integer) from public, anon;
grant execute on function public.demo_performance(text, date, uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The language gap report (the MD, HR, a CEO): per client language and country
-- ---------------------------------------------------------------------------
create or replace function public.demo_language_gap(p_from date default null, p_to date default null, p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
  v_from date := coalesce(p_from, v_to - 27);
  v_len integer;
  f timestamptz;
  t timestamptz;
  pf timestamptz;
  v_rows jsonb;
  v_total integer;
begin
  if not private.demo_perf_can_see_all() then raise exception 'FORBIDDEN: The language gap report is for the MD, the CEO and HR.' using errcode = '42501'; end if;
  if v_from > v_to or v_to - v_from > 366 then raise exception 'VALIDATION_ERROR: Choose a period of up to a year.' using errcode = 'P0001'; end if;
  v_len := v_to - v_from + 1;
  f := v_from::timestamp at time zone 'Asia/Kolkata';
  t := (v_to + 1)::timestamp at time zone 'Asia/Kolkata';
  pf := (v_from - v_len)::timestamp at time zone 'Asia/Kolkata';
  with keys as (
    select d.language, cu.country from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers cu on cu.id = c.lead_id
     where d.interpreter_id is not null and d.language is not null and d.created_at >= pf and d.created_at < t
    union select r.language, r.country from public.demo_language_requests r where r.at >= pf and r.at < t
    union select l.language, l.country from public.customers l where l.language is not null and l.lifecycle_stage = 'LEAD'),
  g as (
    select k.language, k.country,
      (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers cu on cu.id = c.lead_id
        where d.interpreter_id is not null and d.language = k.language and cu.country is not distinct from k.country and d.created_at >= f and d.created_at < t) as interpreted,
      (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers cu on cu.id = c.lead_id
        where d.interpreter_id is not null and d.language = k.language and cu.country is not distinct from k.country and d.created_at >= pf and d.created_at < f) as interpreted_before,
      (select count(*) from public.demo_language_requests r where r.language = k.language and r.country is not distinct from k.country and r.at >= f and r.at < t) as unmet,
      (select count(*) from public.demo_language_requests r where r.language = k.language and r.country is not distinct from k.country and r.at >= pf and r.at < f) as unmet_before,
      (select count(*) from public.customers l where l.language = k.language and l.country is not distinct from k.country and l.lifecycle_stage = 'LEAD'
          and not exists (select 1 from public.ba_contacts c join public.ba_demos d on d.contact_id = c.id where c.lead_id = l.id and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED'))) as waiting,
      (select count(*) from public.staff_locale sl join public.profiles p on p.id = sl.profile_id
        where p.status = 'ACTIVE' and p.sales_sub_role = 'BUSINESS_ASSOCIATE' and k.language = any(sl.language_codes)) as speakers
      from (select distinct language, country from keys) k),
  scored as (select g.*, g.interpreted + g.unmet + g.waiting as need from g where g.interpreted + g.unmet + g.waiting + g.interpreted_before + g.unmet_before > 0)
  select count(*), coalesce(jsonb_agg(jsonb_build_object('language', language, 'country', country, 'interpretedDemos', interpreted, 'interpretedBefore', interpreted_before,
           'unmetRequests', unmet, 'unmetBefore', unmet_before, 'leadsWaiting', waiting, 'baSpeakers', speakers, 'need', need)
           order by need desc, language, country), '[]'::jsonb)
    into v_total, v_rows from scored;
  return jsonb_build_object('from', v_from, 'to', v_to, 'previousFrom', v_from - v_len, 'previousTo', v_from - 1, 'total', v_total,
    'rows', coalesce((select jsonb_agg(e) from (select e from jsonb_array_elements(v_rows) e offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 1000)) x), '[]'::jsonb));
end $$;
revoke all on function public.demo_language_gap(date, date, integer, integer) from public, anon;
grant execute on function public.demo_language_gap(date, date, integer, integer) to authenticated;

-- the sale window is one of the demo settings (CEO / MD)
create or replace function public.demo_settings_save(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
      updated_by = private.my_id(), updated_at = now()
     where id;
  exception when check_violation or invalid_text_representation then
    raise exception 'VALIDATION_ERROR: A setting is out of range.' using errcode = 'P0001';
  end;
  perform private.write_audit('DEMO_SETTINGS_SAVED', 'demo_settings', null, null, null, p_data);
  return public.demo_config() || jsonb_build_object('saleWindowDays', (select sale_window_days from public.demo_settings where id));
end $$;
revoke all on function public.demo_settings_save(jsonb) from public, anon;
grant execute on function public.demo_settings_save(jsonb) to authenticated;

-- Global client demo pipeline, phases 1 and 2 (docs/superpowers/specs/2026-11-29-global-demo-pipeline-design.md):
--   1. language, country and time zone of people and clients; the products a Business Associate demos and how many demos a day;
--      the length of each product's demo; the pipeline's settings (the MD's headline metric); a currency on earnings.
--   2. the system matches the Business Associate: demo_slots offers the earliest free times across every suitable BA, in the client's
--      time; demo_book books one (per-BA lock, re-checked inside it; idempotent on the browser's key). The demo is the existing ba_demos
--      row, so the meeting mirror, the reminders, the client's invitation and the DEMO_COMPLETED incentive keep working unchanged.
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
-- People: languages ([{code: ISO 639-1, level: NATIVE|FLUENT|WORKING}]), country (ISO 3166-1 alpha-2), time zone (IANA). A side table keeps
-- profiles lean. language_codes is kept by the trigger below for the indexed search.
create table if not exists public.staff_locale (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  languages jsonb not null default '[]'::jsonb check (jsonb_typeof(languages) = 'array' and jsonb_array_length(languages) <= 20),
  language_codes text[] not null default '{}',
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  timezone text check (timezone is null or length(timezone) between 3 and 64),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists staff_locale_codes_idx on public.staff_locale using gin (language_codes);
alter table public.staff_locale enable row level security;
revoke all on public.staff_locale from public, anon, authenticated;

create or replace function private.tg_staff_locale_codes()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.language_codes := coalesce(array(select distinct lower(e ->> 'code') from jsonb_array_elements(new.languages) e where e ->> 'code' is not null order by 1), '{}');
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists staff_locale_codes on public.staff_locale;
create trigger staff_locale_codes before insert or update on public.staff_locale for each row execute function private.tg_staff_locale_codes();

-- Clients: the language they want the demo in, their country and time zone.
alter table public.customers add column if not exists language text;
alter table public.customers add column if not exists country text;
alter table public.customers add column if not exists timezone text;
do $$ begin
  alter table public.customers add constraint customers_language_check check (language is null or language ~ '^[a-z]{2}$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.customers add constraint customers_country_check check (country is null or country ~ '^[A-Z]{2}$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.customers add constraint customers_timezone_check check (timezone is null or length(timezone) between 3 and 64);
exception when duplicate_object then null; end $$;

-- Which products a Business Associate can demo, and how many demos a day.
create table if not exists public.ba_product_skills (
  ba_id uuid not null references public.profiles (id) on delete cascade,
  service_code text not null references public.crm_services (code) on delete cascade,
  active boolean not null default true,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (ba_id, service_code)
);
create index if not exists ba_product_skills_service_idx on public.ba_product_skills (service_code) where active;
alter table public.ba_product_skills enable row level security;
revoke all on public.ba_product_skills from public, anon, authenticated;

create table if not exists public.ba_capacity (
  ba_id uuid primary key references public.profiles (id) on delete cascade,
  max_demos_per_day integer not null default 6 check (max_demos_per_day between 1 and 30),
  min_gap_minutes integer not null default 0 check (min_gap_minutes between 0 and 120),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.ba_capacity enable row level security;
revoke all on public.ba_capacity from public, anon, authenticated;

-- How long a product's demo takes (set by the CEO / MD); the buffer is kept free after it.
create table if not exists public.demo_product_settings (
  service_code text primary key references public.crm_services (code) on delete cascade,
  duration_minutes integer not null default 45 check (duration_minutes between 15 and 240),
  buffer_minutes integer not null default 15 check (buffer_minutes between 0 and 120),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.demo_product_settings enable row level security;
revoke all on public.demo_product_settings from public, anon, authenticated;

-- The pipeline's settings (one row). headline_metric: what telecaller performance ranks by (the MD's choice).
create table if not exists public.demo_settings (
  id boolean primary key default true check (id),
  headline_metric text not null default 'DEMOS_COMPLETED' check (headline_metric in ('DEMOS_COMPLETED', 'SHOW_RATE', 'DEMO_TO_SALE', 'DEMOS_BOOKED')),
  overrun_warning_minutes integer not null default 10 check (overrun_warning_minutes between 0 and 60),
  search_horizon_days integer not null default 14 check (search_horizon_days between 1 and 60),
  min_notice_minutes integer not null default 30 check (min_notice_minutes between 0 and 1440),
  slot_grid_minutes integer not null default 15 check (slot_grid_minutes in (5, 10, 15, 20, 30, 60)),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.demo_settings (id) values (true) on conflict do nothing;
alter table public.demo_settings enable row level security;
revoke all on public.demo_settings from public, anon, authenticated;

-- The demo: the existing ba_demos row, with what the pipeline knows about it.
alter table public.ba_demos add column if not exists service_code text references public.crm_services (code) on delete set null;
alter table public.ba_demos add column if not exists language text;
alter table public.ba_demos add column if not exists client_timezone text;
alter table public.ba_demos add column if not exists booked_by uuid references public.profiles (id) on delete set null;
alter table public.ba_demos add column if not exists booked_via text;
alter table public.ba_demos add column if not exists interpreter_id uuid references public.profiles (id) on delete set null;
alter table public.ba_demos add column if not exists started_at timestamptz;
alter table public.ba_demos add column if not exists ended_at timestamptz;
alter table public.ba_demos add column if not exists handed_back_from uuid references public.profiles (id) on delete set null;
alter table public.ba_demos add column if not exists rematch_count integer not null default 0;
alter table public.ba_demos add column if not exists late_notice_sent_at timestamptz;
alter table public.ba_demos add column if not exists no_show text;
alter table public.ba_demos add column if not exists idempotency_key text;
do $$ begin
  alter table public.ba_demos add constraint ba_demos_booked_via_check check (booked_via is null or booked_via in ('PIPELINE', 'BA'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.ba_demos add constraint ba_demos_no_show_check check (no_show is null or no_show in ('CLIENT', 'BA'));
exception when duplicate_object then null; end $$;
create unique index if not exists ba_demos_idempotency_idx on public.ba_demos (idempotency_key) where idempotency_key is not null;
create index if not exists ba_demos_booked_by_idx on public.ba_demos (booked_by, starts_at desc) where booked_by is not null;

-- Every step of a demo, append-only.
create table if not exists public.ba_demo_events (
  id bigint generated always as identity primary key,
  demo_id uuid not null references public.ba_demos (id) on delete cascade,
  kind text not null check (kind in ('BOOKED', 'REMINDED', 'STARTED', 'ENDED', 'RUNNING_LONG', 'HANDED_BACK', 'REMATCHED', 'LATE_NOTICE', 'RESCHEDULED',
                                     'CANCELLED', 'COMPLETED', 'NO_SHOW')),
  actor_id uuid references public.profiles (id) on delete set null,
  at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);
create index if not exists ba_demo_events_demo_idx on public.ba_demo_events (demo_id, at);
alter table public.ba_demo_events enable row level security;
revoke all on public.ba_demo_events from public, anon, authenticated;
create or replace function private.tg_ba_demo_events_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'CONFLICT: Demo events cannot be changed.' using errcode = 'P0001';
end $$;
drop trigger if exists ba_demo_events_append_only on public.ba_demo_events;
create trigger ba_demo_events_append_only before update or delete on public.ba_demo_events for each row execute function private.tg_ba_demo_events_append_only();

-- Earnings in a currency (owner decision: payouts stay in rupees for now; the column keeps the door open).
alter table public.earnings add column if not exists currency text not null default 'INR';
do $$ begin
  alter table public.earnings add constraint earnings_currency_check check (currency ~ '^[A-Z]{3}$');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 2. Who manages what
-- ---------------------------------------------------------------------------
create or replace function private.demo_valid_timezone(p_tz text)
returns boolean language sql stable set search_path = '' as $$
  select p_tz is not null and exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz)
$$;

-- The MD; the CEO owning the person's department; the person's Department Head.
create or replace function private.demo_can_manage(p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_role() = 'SUPER_ADMIN'
      or exists (select 1 from public.profiles p where p.id = p_profile and p.department_id is not null
                   and ((private.my_role() = 'DEPARTMENT_HEAD' and p.department_id = private.my_department_id())
                        or exists (select 1 from public.department_operations_owner o where o.department_id = p.department_id and o.operations_head_id = private.my_id())))
$$;
revoke all on function private.demo_can_manage(uuid) from public, anon, authenticated;

-- The CEO or the MD (product demo lengths are company-wide).
create or replace function private.demo_is_ceo_or_md()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.my_role() = 'SUPER_ADMIN' or exists (select 1 from public.profiles p where p.id = private.my_id() and p.is_operations_head and p.status = 'ACTIVE')
$$;
revoke all on function private.demo_is_ceo_or_md() from public, anon, authenticated;

create or replace function private.staff_locale_json(p_profile uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('profileId', p.id, 'name', p.full_name,
    'languages', coalesce(l.languages, '[]'::jsonb), 'country', l.country,
    'timezone', coalesce(l.timezone, (select h.timezone from public.meeting_host_settings h where h.host_id = p.id), 'Asia/Kolkata'),
    'isBusinessAssociate', p.sales_sub_role = 'BUSINESS_ASSOCIATE',
    'skills', coalesce((select jsonb_agg(s.service_code order by s.service_code) from public.ba_product_skills s where s.ba_id = p.id and s.active), '[]'::jsonb),
    'maxDemosPerDay', coalesce((select c.max_demos_per_day from public.ba_capacity c where c.ba_id = p.id), 6),
    'minGapMinutes', coalesce((select c.min_gap_minutes from public.ba_capacity c where c.ba_id = p.id), 0))
  from public.profiles p left join public.staff_locale l on l.profile_id = p.id where p.id = p_profile
$$;
revoke all on function private.staff_locale_json(uuid) from public, anon, authenticated;

create or replace function public.staff_locale_get(p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(p_profile, private.my_id());
begin
  if v_id <> private.my_id() and not private.demo_can_manage(v_id) then raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001'; end if;
  return private.staff_locale_json(v_id);
end $$;
revoke all on function public.staff_locale_get(uuid) from public, anon;
grant execute on function public.staff_locale_get(uuid) to authenticated;

-- A person's own languages / country / time zone, or a head's for their people. p_data: { languages, country, timezone }.
create or replace function public.staff_locale_set(p_profile uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(p_profile, private.my_id());
  v_langs jsonb := coalesce(p_data -> 'languages', '[]'::jsonb);
  v_tz text := nullif(btrim(coalesce(p_data ->> 'timezone', '')), '');
  v_country text := upper(nullif(btrim(coalesce(p_data ->> 'country', '')), ''));
begin
  if v_id <> private.my_id() and not private.demo_can_manage(v_id) then raise exception 'FORBIDDEN: You cannot change this person''s languages.' using errcode = '42501'; end if;
  if jsonb_typeof(v_langs) <> 'array' or jsonb_array_length(v_langs) > 20
     or exists (select 1 from jsonb_array_elements(v_langs) e
                 where coalesce(e ->> 'code', '') !~ '^[a-z]{2}$' or coalesce(e ->> 'level', '') not in ('NATIVE', 'FLUENT', 'WORKING')) then
    raise exception 'VALIDATION_ERROR: Choose each language and how well it is spoken (native, fluent or working).' using errcode = 'P0001';
  end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the country.' using errcode = 'P0001'; end if;
  if v_tz is not null and not private.demo_valid_timezone(v_tz) then raise exception 'VALIDATION_ERROR: Choose a valid time zone.' using errcode = 'P0001'; end if;
  insert into public.staff_locale (profile_id, languages, country, timezone, updated_by)
  values (v_id, v_langs, v_country, v_tz, private.my_id())
  on conflict (profile_id) do update set languages = excluded.languages, country = excluded.country, timezone = excluded.timezone, updated_by = excluded.updated_by;
  -- the person's meeting time zone follows (one time zone per person)
  if v_tz is not null then
    insert into public.meeting_host_settings (host_id, timezone) values (v_id, v_tz)
    on conflict (host_id) do update set timezone = excluded.timezone, updated_at = now();
  end if;
  return private.staff_locale_json(v_id);
end $$;
revoke all on function public.staff_locale_set(uuid, jsonb) from public, anon;
grant execute on function public.staff_locale_set(uuid, jsonb) to authenticated;

-- A Business Associate's products and daily capacity (their Department Head, the CEO, the MD).
create or replace function public.ba_demo_profile_set(p_ba uuid, p_skills text[], p_max_per_day integer default null, p_min_gap integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.demo_can_manage(p_ba) then raise exception 'FORBIDDEN: Only the Department Head, the CEO or the MD sets what a Business Associate demos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_ba and sales_sub_role = 'BUSINESS_ASSOCIATE') then
    raise exception 'VALIDATION_ERROR: This person is not a Business Associate.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(coalesce(p_skills, '{}')) s where not exists (select 1 from public.crm_services c where c.code = s and c.is_active)) then
    raise exception 'VALIDATION_ERROR: Unknown product.' using errcode = 'P0001';
  end if;
  update public.ba_product_skills set active = false, updated_by = private.my_id(), updated_at = now()
   where ba_id = p_ba and active and not (service_code = any(coalesce(p_skills, '{}')));
  insert into public.ba_product_skills (ba_id, service_code, active, updated_by)
  select p_ba, s, true, private.my_id() from unnest(coalesce(p_skills, '{}')) s
  on conflict (ba_id, service_code) do update set active = true, updated_by = excluded.updated_by, updated_at = now();
  if p_max_per_day is not null or p_min_gap is not null then
    if p_max_per_day is not null and (p_max_per_day < 1 or p_max_per_day > 30) then raise exception 'VALIDATION_ERROR: A day holds 1 to 30 demos.' using errcode = 'P0001'; end if;
    if p_min_gap is not null and (p_min_gap < 0 or p_min_gap > 120) then raise exception 'VALIDATION_ERROR: The gap is 0 to 120 minutes.' using errcode = 'P0001'; end if;
    insert into public.ba_capacity (ba_id, max_demos_per_day, min_gap_minutes, updated_by) values (p_ba, coalesce(p_max_per_day, 6), coalesce(p_min_gap, 0), private.my_id())
    on conflict (ba_id) do update set max_demos_per_day = coalesce(p_max_per_day, public.ba_capacity.max_demos_per_day),
      min_gap_minutes = coalesce(p_min_gap, public.ba_capacity.min_gap_minutes), updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform private.write_audit('BA_DEMO_PROFILE_SET', 'profile', p_ba, (select department_id from public.profiles where id = p_ba), null,
    jsonb_build_object('skills', to_jsonb(p_skills), 'maxPerDay', p_max_per_day, 'minGap', p_min_gap));
  return private.staff_locale_json(p_ba);
end $$;
revoke all on function public.ba_demo_profile_set(uuid, text[], integer, integer) from public, anon;
grant execute on function public.ba_demo_profile_set(uuid, text[], integer, integer) to authenticated;

-- The Business Associates a head manages (paged), with languages, products and capacity.
create or replace function public.ba_demo_profiles(p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_total integer;
  v_items jsonb;
begin
  if not (private.my_role() in ('SUPER_ADMIN', 'DEPARTMENT_HEAD')) then raise exception 'FORBIDDEN: Only a head sees this.' using errcode = '42501'; end if;
  select count(*) into v_total from public.profiles p where p.sales_sub_role = 'BUSINESS_ASSOCIATE' and p.status = 'ACTIVE' and private.demo_can_manage(p.id);
  select coalesce(jsonb_agg(private.staff_locale_json(x.id) order by x.full_name), '[]'::jsonb) into v_items
    from (select p.id, p.full_name from public.profiles p where p.sales_sub_role = 'BUSINESS_ASSOCIATE' and p.status = 'ACTIVE' and private.demo_can_manage(p.id)
           order by p.full_name offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) x;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.ba_demo_profiles(integer, integer) from public, anon;
grant execute on function public.ba_demo_profiles(integer, integer) to authenticated;

-- Product demo lengths and the pipeline settings.
create or replace function public.demo_config()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'headlineMetric', s.headline_metric, 'overrunWarningMinutes', s.overrun_warning_minutes, 'searchHorizonDays', s.search_horizon_days,
    'minNoticeMinutes', s.min_notice_minutes, 'slotGridMinutes', s.slot_grid_minutes,
    'canEditProducts', private.demo_is_ceo_or_md(), 'canEditHeadline', private.my_role() = 'SUPER_ADMIN',
    'products', coalesce((select jsonb_agg(jsonb_build_object('serviceCode', c.code, 'name', c.name,
                   'durationMinutes', coalesce(d.duration_minutes, 45), 'bufferMinutes', coalesce(d.buffer_minutes, 15), 'configured', d.service_code is not null) order by c.sort_order, c.name)
                 from public.crm_services c left join public.demo_product_settings d on d.service_code = c.code where c.is_active), '[]'::jsonb))
    from public.demo_settings s where s.id);
end $$;
revoke all on function public.demo_config() from public, anon;
grant execute on function public.demo_config() to authenticated;

create or replace function public.demo_product_setting_save(p_service text, p_duration integer, p_buffer integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.demo_is_ceo_or_md() then raise exception 'FORBIDDEN: Only the CEO or the MD sets how long a demo takes.' using errcode = '42501'; end if;
  if not exists (select 1 from public.crm_services where code = p_service and is_active) then raise exception 'VALIDATION_ERROR: Unknown product.' using errcode = 'P0001'; end if;
  if p_duration is null or p_duration < 15 or p_duration > 240 then raise exception 'VALIDATION_ERROR: A demo takes 15 to 240 minutes.' using errcode = 'P0001'; end if;
  if p_buffer is null or p_buffer < 0 or p_buffer > 120 then raise exception 'VALIDATION_ERROR: The buffer is 0 to 120 minutes.' using errcode = 'P0001'; end if;
  insert into public.demo_product_settings (service_code, duration_minutes, buffer_minutes, updated_by) values (p_service, p_duration, p_buffer, private.my_id())
  on conflict (service_code) do update set duration_minutes = excluded.duration_minutes, buffer_minutes = excluded.buffer_minutes, updated_by = excluded.updated_by, updated_at = now();
  perform private.write_audit('DEMO_PRODUCT_SETTING_SAVED', 'service', null, null, null, jsonb_build_object('service', p_service, 'duration', p_duration, 'buffer', p_buffer));
  return public.demo_config();
end $$;
revoke all on function public.demo_product_setting_save(text, integer, integer) from public, anon;
grant execute on function public.demo_product_setting_save(text, integer, integer) to authenticated;

-- p_data: headlineMetric (MD only), overrunWarningMinutes, searchHorizonDays, minNoticeMinutes, slotGridMinutes (CEO or MD).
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
      updated_by = private.my_id(), updated_at = now()
     where id;
  exception when check_violation or invalid_text_representation then
    raise exception 'VALIDATION_ERROR: A setting is out of range.' using errcode = 'P0001';
  end;
  perform private.write_audit('DEMO_SETTINGS_SAVED', 'demo_settings', null, null, null, p_data);
  return public.demo_config();
end $$;
revoke all on function public.demo_settings_save(jsonb) from public, anon;
grant execute on function public.demo_settings_save(jsonb) to authenticated;

-- A client's language, country and time zone (whoever may work on the lead).
create or replace function public.customer_locale_set(p_customer uuid, p_language text, p_country text, p_timezone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_lang text := lower(nullif(btrim(coalesce(p_language, '')), ''));
  v_country text := upper(nullif(btrim(coalesce(p_country, '')), ''));
  v_tz text := nullif(btrim(coalesce(p_timezone, '')), '');
begin
  if not private.can_access_customer(p_customer) then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
  if v_lang is not null and v_lang !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the language.' using errcode = 'P0001'; end if;
  if v_country is not null and v_country !~ '^[A-Z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the country.' using errcode = 'P0001'; end if;
  if v_tz is not null and not private.demo_valid_timezone(v_tz) then raise exception 'VALIDATION_ERROR: Choose a valid time zone.' using errcode = 'P0001'; end if;
  update public.customers set language = v_lang, country = v_country, timezone = v_tz, updated_at = now() where id = p_customer;
  return jsonb_build_object('customerId', p_customer, 'language', v_lang, 'country', v_country, 'timezone', v_tz);
end $$;
revoke all on function public.customer_locale_set(uuid, text, text, text) from public, anon;
grant execute on function public.customer_locale_set(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Matching and booking
-- ---------------------------------------------------------------------------
-- The Business Associates who could give this demo: active, the product among their skills, and (when any speaks it) the client's language.
-- When none speaks the language, every BA with the skill, and the demo needs an interpreter (the telecaller). A lead that already has a
-- Business Associate keeps them (one BA per client).
create or replace function private.demo_candidates(p_lead uuid, p_service text, p_language text)
returns table (ba_id uuid, speaks boolean) language plpgsql stable security definer set search_path = '' as $$
declare
  v_fixed uuid;
begin
  select c.assigned_to into v_fixed from public.ba_contacts c join public.profiles p on p.id = c.assigned_to and p.status = 'ACTIVE' where c.lead_id = p_lead;
  if v_fixed is not null then
    return query select v_fixed, (p_language is null or exists (select 1 from public.staff_locale l where l.profile_id = v_fixed and lower(p_language) = any(l.language_codes)));
    return;
  end if;
  return query
    with skilled as (
      select p.id from public.profiles p join public.ba_product_skills s on s.ba_id = p.id and s.active and s.service_code = p_service
       where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE'),
    speakers as (
      select k.id from skilled k join public.staff_locale l on l.profile_id = k.id where p_language is not null and lower(p_language) = any(l.language_codes))
    select k.id, true from skilled k where p_language is null or exists (select 1 from speakers)
       and (p_language is null or k.id in (select id from speakers))
    union all
    select k.id, false from skilled k where p_language is not null and not exists (select 1 from speakers);
end $$;
revoke all on function private.demo_candidates(uuid, text, text) from public, anon, authenticated;

-- Is this Business Associate free for [p_start, p_end) (the buffer included by the caller)? Working hours in their time zone (Mon-Sat
-- 10:00-18:00 when they set none), approved leave, office holidays, their meetings (demos are mirrored there), Google busy (p_busy:
-- [{start, end}]), and their daily limit.
create or replace function private.demo_ba_free(p_ba uuid, p_start timestamptz, p_end timestamptz, p_busy jsonb default '[]'::jsonb, p_except uuid default null)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := coalesce((select l.timezone from public.staff_locale l where l.profile_id = p_ba), (select h.timezone from public.meeting_host_settings h where h.host_id = p_ba), 'Asia/Kolkata');
  v_ls timestamp := p_start at time zone v_tz;
  v_le timestamp := p_end at time zone v_tz;
  v_day date := (p_start at time zone v_tz)::date;
  v_gap integer := coalesce((select c.min_gap_minutes from public.ba_capacity c where c.ba_id = p_ba), 0);
  v_max integer := coalesce((select c.max_demos_per_day from public.ba_capacity c where c.ba_id = p_ba), 6);
begin
  -- within one local day; times as minutes from the local midnight (an end at midnight is 24:00, not 00:00)
  if v_le > v_day::timestamp + interval '1 day' then return false; end if;
  if exists (select 1 from public.meeting_availability a where a.host_id = p_ba) then
    if not exists (select 1 from public.meeting_availability a where a.host_id = p_ba and a.weekday = extract(dow from v_day)::int
                     and v_day::timestamp + a.start_time <= v_ls and v_day::timestamp + a.end_time >= v_le) then return false; end if;
  elsif extract(dow from v_day) = 0 or v_ls < v_day::timestamp + interval '10 hours' or v_le > v_day::timestamp + interval '18 hours' then
    return false;
  end if;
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

-- Of the BAs free at a time, the least loaded: fewest demos this week, then today, then the longest since their last demo.
create or replace function private.demo_pick(p_lead uuid, p_service text, p_language text, p_start timestamptz, p_end timestamptz, p_busy jsonb, p_except_ba uuid default null)
returns table (ba_id uuid, speaks boolean) language sql stable security definer set search_path = '' as $$
  select c.ba_id, c.speaks from private.demo_candidates(p_lead, p_service, p_language) c
   where c.ba_id is distinct from p_except_ba
     and private.demo_ba_free(c.ba_id, p_start, p_end, coalesce(p_busy -> c.ba_id::text, '[]'::jsonb))
   order by (select count(*) from public.ba_demos d where d.assigned_to = c.ba_id and d.status <> 'CANCELLED'
               and d.starts_at >= date_trunc('week', p_start) and d.starts_at < date_trunc('week', p_start) + interval '7 days'),
            (select count(*) from public.ba_demos d where d.assigned_to = c.ba_id and d.status <> 'CANCELLED' and d.starts_at::date = p_start::date),
            (select max(d.starts_at) from public.ba_demos d where d.assigned_to = c.ba_id and d.status <> 'CANCELLED') nulls first,
            c.ba_id
   limit 1
$$;
revoke all on function private.demo_pick(uuid, text, text, timestamptz, timestamptz, jsonb, uuid) from public, anon, authenticated;

-- Who may book a demo for this lead: a Telecaller working on it (the MD too, for testing and support).
create or replace function private.demo_require_booker(p_lead uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_telecaller() or private.my_role() = 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Telecallers book demos from their leads.' using errcode = '42501';
  end if;
  if not private.can_access_customer(p_lead) then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
end $$;
revoke all on function private.demo_require_booker(uuid) from public, anon, authenticated;

-- The BAs the server should ask Google about (their ids only; names are not shown to the telecaller).
create or replace function public.demo_candidate_ids(p_lead uuid, p_service text, p_language text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.demo_require_booker(p_lead);
  return coalesce((select jsonb_agg(ba_id) from private.demo_candidates(p_lead, p_service, p_language)), '[]'::jsonb);
end $$;
revoke all on function public.demo_candidate_ids(uuid, text, text) from public, anon;
grant execute on function public.demo_candidate_ids(uuid, text, text) to authenticated;

-- The earliest free demo times for this lead, product and language, in the client's time zone. p_from / p_to: the client's preferred dates
-- (default: from now to the search horizon). p_busy: Google busy per BA ({"<ba id>": [{start, end}]}), fetched by the server.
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
      'reason', 'No Business Associate demos this product yet. Ask your Department Head to set the products of the Business Associates.');
  end if;
  v_start := greatest(now() + make_interval(mins => s.min_notice_minutes),
                      case when p_from is null then now() else (p_from::timestamp at time zone p_client_tz) end);
  v_until := least(now() + make_interval(days => s.search_horizon_days),
                   case when p_to is null then 'infinity'::timestamptz else ((p_to + 1)::timestamp at time zone p_client_tz) end);
  -- the slot grid, from the next grid line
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
    'reason', case when v_n = 0 then 'No free time in this period. Try other dates.' end);
end $$;
revoke all on function public.demo_slots(uuid, text, text, text, date, date, jsonb, integer) from public, anon;
grant execute on function public.demo_slots(uuid, text, text, text, date, date, jsonb, integer) to authenticated;

create or replace function private.demo_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status,
    'serviceCode', d.service_code, 'service', (select c.name from public.crm_services c where c.code = d.service_code),
    'language', d.language, 'clientTimezone', d.client_timezone,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'interpreter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.interpreter_id),
    'bookedBy', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.booked_by),
    'client', (select jsonb_build_object('id', cu.id, 'name', cu.name, 'company', cu.company) from public.ba_contacts c join public.customers cu on cu.id = c.lead_id where c.id = d.contact_id),
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id)),
    'startedAt', d.started_at, 'endedAt', d.ended_at, 'noShow', d.no_show, 'createdAt', d.created_at)
$$;
revoke all on function private.demo_row(public.ba_demos) from public, anon, authenticated;

-- Book the demo at p_start. Inside the chosen BA's lock the time is checked again; when it was just taken the next free BA at that time is
-- tried, and when none is left the answer is CONFLICT (the screen fetches fresh times). One booking per p_key (a double tap books once).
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
  -- try the least-loaded free BA; inside its lock check again (another telecaller may have just taken it), else the next one
  loop
    select * into v_pick from private.demo_pick(p_lead, p_service, p_language, p_start, v_end + make_interval(mins => v_buf), p_busy)
     where ba_id <> all(v_tried) limit 1;
    if v_pick.ba_id is null then
      -- demo_pick returns one row: retry while excluding the ones tried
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
  -- the client's contact with the BA (one per lead)
  select * into c from public.ba_contacts where lead_id = l.id for update;
  if c.id is null then
    begin
      insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note)
      values (l.id, v_ba_row.department_id, v_ba_row.team_id, case when private.is_telecaller() then private.my_id() end, v_ba, private.my_id(), v_note)
      returning * into c;
    exception when unique_violation then
      raise exception 'CONFLICT: This lead was just handed over. Try again.' using errcode = 'P0001';
    end;
    perform private.ba_event(c.id, 'ASSIGNED', format('Demo booked by %s; matched to %s.', (select full_name from public.profiles where id = private.my_id()), v_ba_row.full_name));
  end if;
  -- the client's language and time zone are remembered on the lead
  update public.customers set language = coalesce(lower(p_language), language), timezone = p_client_tz, updated_at = now() where id = l.id;
  insert into public.ba_demos (contact_id, title, description, starts_at, ends_at, mode, location, assigned_to, internal_notes, created_by,
                               service_code, language, client_timezone, booked_by, booked_via, interpreter_id, idempotency_key)
  values (c.id, left(format('Demo: %s for %s', (select name from public.crm_services where code = p_service), coalesce(l.company, l.name)), 200), v_note,
          p_start, v_end, 'ONLINE', 'Google Meet', v_ba, null, private.my_id(),
          p_service, lower(p_language), p_client_tz, private.my_id(), 'PIPELINE', case when not v_speaks and private.is_telecaller() then private.my_id() end, p_key)
  returning * into d;
  -- the client's invitation and reminders show the client's time (the meeting mirror keeps this on later updates)
  update public.meetings set timezone = p_client_tz where source_type = 'ba_demo' and source_id = d.id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'BOOKED', private.my_id(), jsonb_build_object('ba', v_ba, 'language', lower(p_language), 'clientTimezone', p_client_tz, 'interpreter', not v_speaks, 'tried', to_jsonb(v_tried)));
  perform private.ba_event(c.id, 'DEMO', format('Demo booked for %s (client time %s).', to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'),
    to_char(d.starts_at at time zone p_client_tz, 'DD Mon YYYY HH12:MI AM')));
  perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  perform private.notify(v_ba, 'BA_DEMO_BOOKED', 'New demo booked',
    format('%s: %s at %s%s.', coalesce(l.company, l.name), (select name from public.crm_services where code = p_service),
           to_char(d.starts_at at time zone coalesce((select timezone from public.staff_locale where profile_id = v_ba), 'Asia/Kolkata'), 'DD Mon HH12:MI AM'),
           case when not v_speaks then ' (the telecaller joins as interpreter)' else '' end), 'ba_demo', d.id);
  perform private.write_audit('DEMO_BOOKED', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'ba', v_ba, 'interpreter', not v_speaks));
  return private.demo_row(d);
end $$;
revoke all on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text) from public, anon;
grant execute on function public.demo_book(uuid, text, text, text, timestamptz, text, jsonb, text) to authenticated;

-- The telecaller's booked demos (paged, newest first): the MD sees every booking.
create or replace function public.demo_bookings_mine(p_offset integer default 0, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_total integer;
  v_items jsonb;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  select count(*) into v_total from public.ba_demos d where d.booked_by = private.my_id() or (private.my_role() = 'SUPER_ADMIN' and d.booked_via = 'PIPELINE');
  select coalesce(jsonb_agg(private.demo_row(x) order by x.starts_at desc), '[]'::jsonb) into v_items
    from (select * from public.ba_demos d where d.booked_by = private.my_id() or (private.my_role() = 'SUPER_ADMIN' and d.booked_via = 'PIPELINE')
           order by d.starts_at desc offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 10), 1), 100)) x;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.demo_bookings_mine(integer, integer) from public, anon;
grant execute on function public.demo_bookings_mine(integer, integer) to authenticated;

-- What the Book demo form starts from: the lead's language / country / time zone and the products.
create or replace function public.demo_booking_context(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  l public.customers;
begin
  perform private.demo_require_booker(p_lead);
  select * into l from public.customers where id = p_lead;
  return jsonb_build_object('lead', jsonb_build_object('id', l.id, 'name', l.name, 'company', l.company, 'phone', l.phone, 'language', l.language, 'country', l.country, 'timezone', l.timezone),
    'services', coalesce((select jsonb_agg(s.service_code) from public.customer_services s where s.customer_id = l.id), '[]'::jsonb),
    'products', (public.demo_config() -> 'products'),
    'existingBa', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.ba_contacts c join public.profiles p on p.id = c.assigned_to where c.lead_id = l.id),
    'upcoming', coalesce((select jsonb_agg(private.demo_row(d) order by d.starts_at) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id
                           where c.lead_id = l.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.starts_at > now()), '[]'::jsonb));
end $$;
revoke all on function public.demo_booking_context(uuid) from public, anon;
grant execute on function public.demo_booking_context(uuid) to authenticated;

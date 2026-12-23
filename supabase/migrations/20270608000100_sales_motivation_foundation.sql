-- =============================================================================
-- Sales Motivation, stage 1: the foundation (docs/SALES_MOTIVATION_ARCHITECTURE.md, docs/SALES_MOTIVATION.md)
--
--  DATABASE ONLY. Nothing here reads a call, a demo or a lead, no trigger and no cron is added, and no screen uses it yet: until the later stages
--  are built the motivation system is switched off (sales_motivation_settings.enabled = false) and does nothing. Nothing existing is changed.
--
--  * Five tables (RLS on, no grant to any user role: every access is a security definer function):
--      sales_motivation_settings  one row: on/off, quiet hours, daily cap, cooldown, push/email switches, "successful call" length
--      sales_motivation_targets   per Sales role and metric: daily and monthly value, with history (a change closes the old row).
--                                  The Telecaller's CALL target is NOT stored here: it stays in telecaller_targets (one truth)
--      sales_motivation_rules     the points rules (the suggested values are seeded; the Super Admin changes them, never the employee)
--      sales_motivation_points    the points LEDGER: append-only, one row per award or reversal, unique dedupe_key, never edited
--      sales_motivation_events    every notice-worthy event, unique dedupe_key; sent ones point to their notifications row, suppressed ones say why
--  * Eligibility (private.sm_role_of): an ACTIVE Team Member of a SALES team who is a Telecaller, a Business Associate, a Business Partner or a Sales
--    Executive (no Sales role). Everyone else (Support, Technical, Accounts, HR, Team Leads, Department Heads, Influencer, Visit Sales...) is never
--    awarded points and never sent a notice.
--  * private.sm_award / sm_reverse / sm_emit are the only writers. They validate on the server, are idempotent (dedupe keys) and are callable by
--    no user role. sm_emit writes the notifications row itself: private.notify skips a notice whose recipient is the signed-in user, and a
--    motivation notice is about the person's own action, so using it would send nothing.
--  * Motivation points are NOT salary, wallet or incentives: nothing here touches incentive_* or any payment table.
--
-- Safe to run twice. Run after 20270606000100 (any order with it works; it does not depend on it). Nothing is deleted.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.sales_motivation_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  quiet_start time not null default '21:00',
  quiet_end time not null default '09:00',
  daily_cap integer not null default 4 check (daily_cap between 1 and 20),
  cooldown_minutes integer not null default 60 check (cooldown_minutes between 0 and 1440),
  push_enabled boolean not null default true,
  email_enabled boolean not null default false check (not email_enabled),   -- no email until the owner approves a template and a sender
  successful_call_seconds integer not null default 60 check (successful_call_seconds between 5 and 3600),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.sales_motivation_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.sales_motivation_targets (
  id uuid primary key default gen_random_uuid(),
  sales_role text not null check (sales_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER')),
  metric text not null check (metric in ('CALLS', 'CONNECTED_CALLS', 'LEADS_GENERATED', 'DEMOS_COMPLETED', 'CUSTOMER_MEETINGS', 'FOLLOW_UPS',
                                         'QUOTATIONS', 'CONVERSIONS', 'REVENUE')),
  daily_value numeric(14, 2) check (daily_value is null or daily_value > 0),
  monthly_value numeric(14, 2) check (monthly_value is null or monthly_value > 0),
  effective_from date not null,
  effective_to date,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  ended_by uuid references public.profiles (id) on delete set null,
  check (daily_value is not null or monthly_value is not null),
  check (effective_to is null or effective_to >= effective_from),
  -- the Telecaller's call target lives in telecaller_targets (calls, leave-adjusted, with history): never a second number
  check (not (sales_role = 'TELECALLER' and metric = 'CALLS'))
);
create unique index if not exists sales_motivation_targets_open_key on public.sales_motivation_targets (sales_role, metric) where effective_to is null;

create table if not exists public.sales_motivation_rules (
  code text primary key check (code ~ '^[A-Z][A-Z0-9_]{2,47}$'),
  name text not null check (length(btrim(name)) between 2 and 120),
  kind text not null check (kind in ('DAILY_CALL_TARGET', 'EXTRA_CALLS', 'DEMO_COMPLETED', 'DEMOS_IN_DAY', 'ALL_FOLLOW_UPS', 'QUALIFIED_LEAD', 'CONVERSION')),
  sales_roles text[] not null check (cardinality(sales_roles) between 1 and 4
                                     and sales_roles <@ array['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER']::text[]),
  threshold integer not null default 1 check (threshold between 0 and 1000),    -- e.g. 5 extra calls, 5 demos in a day
  points integer not null check (points between 0 and 1000),
  max_awards_per_day integer not null default 1 check (max_awards_per_day between 1 and 100),
  active boolean not null default true,
  description text check (description is null or length(description) <= 500),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
-- the suggested values of the specification; an existing row (maybe edited by the Super Admin) is never overwritten
insert into public.sales_motivation_rules (code, name, kind, sales_roles, threshold, points, max_awards_per_day, description) values
  ('DAILY_CALL_TARGET', 'Complete the daily call target', 'DAILY_CALL_TARGET', array['TELECALLER'], 0, 20, 1, 'The day''s outgoing calls reach the Telecaller''s daily call target.'),
  ('EXTRA_CALLS_5', 'Complete 5 additional calls', 'EXTRA_CALLS', array['TELECALLER'], 5, 5, 20, 'Each block of 5 calls beyond the daily target.'),
  ('DEMO_COMPLETED', 'Complete a demo', 'DEMO_COMPLETED', array['BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'], 1, 5, 50, 'A demo that really took place (completed, not a no-show, not cancelled).'),
  ('DEMOS_5_IN_DAY', 'Complete 5 demos in a day', 'DEMOS_IN_DAY', array['BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'], 5, 25, 1, 'Five valid demos on one day.'),
  ('ALL_FOLLOW_UPS', 'Complete all assigned follow-ups', 'ALL_FOLLOW_UPS', array['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'], 0, 10, 1, 'Every follow-up planned for the day is done.'),
  ('QUALIFIED_LEAD', 'Generate a qualified lead', 'QUALIFIED_LEAD', array['TELECALLER', 'BUSINESS_PARTNER'], 1, 5, 50, 'A lead the person generated that reached the qualified status.'),
  ('CONVERSION', 'Successful customer conversion', 'CONVERSION', array['TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER'], 1, 30, 20, 'A lead the person brought in became a customer (the Won rule of the pipeline).')
on conflict (code) do nothing;

create table if not exists public.sales_motivation_points (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  rule_code text not null references public.sales_motivation_rules (code) on delete restrict,
  day date not null,                                   -- the India calendar day the activity belongs to
  points integer not null check (points <> 0 and points between -1000 and 1000),
  reason text check (reason is null or length(reason) <= 300),
  source_type text check (source_type is null or source_type ~ '^[a-z_]{1,40}$'),
  source_ref text check (source_ref is null or length(source_ref) <= 120),
  dedupe_key text not null unique check (length(dedupe_key) between 3 and 200),
  reverses_id uuid unique references public.sales_motivation_points (id) on delete restrict,   -- a row is reversed at most once
  created_at timestamptz not null default now(),
  check (reverses_id is null or points < 0)
);
create index if not exists sales_motivation_points_profile_day_idx on public.sales_motivation_points (profile_id, day);
create index if not exists sales_motivation_points_profile_created_idx on public.sales_motivation_points (profile_id, created_at desc);

create table if not exists public.sales_motivation_events (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind ~ '^[A-Z][A-Z0-9_]{1,47}$'),
  category text not null check (category in ('ACHIEVEMENT', 'TARGET', 'REMINDER')),
  metric text check (metric is null or metric ~ '^[A-Z][A-Z0-9_]{1,47}$'),
  day date not null,
  points integer not null default 0 check (points between -1000 and 1000),
  dedupe_key text not null unique check (length(dedupe_key) between 3 and 200),
  occurred_at timestamptz not null default now(),     -- when it happened (the clock the cooldown and the quiet hours use); created_at is when it was recorded
  status text not null default 'SENT' check (status in ('SENT', 'SUPPRESSED')),
  suppressed_reason text check (suppressed_reason is null or suppressed_reason in ('QUIET_HOURS', 'DAILY_CAP', 'COOLDOWN')),
  notification_id uuid references public.notifications (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((status = 'SUPPRESSED') = (suppressed_reason is not null))
);
alter table public.sales_motivation_events add column if not exists occurred_at timestamptz not null default now();
create index if not exists sales_motivation_events_profile_created_idx on public.sales_motivation_events (profile_id, created_at desc);
create index if not exists sales_motivation_events_profile_day_idx on public.sales_motivation_events (profile_id, day, status);

-- the ledger is append-only: a mistake is a reversal row, never an edit (a deleted profile still removes its rows by cascade)
create or replace function private.tg_sm_points_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'FORBIDDEN: Motivation points are never edited. Add a reversal instead.' using errcode = '42501';
end $$;
revoke all on function private.tg_sm_points_append_only() from public, anon, authenticated;
drop trigger if exists sales_motivation_points_append_only on public.sales_motivation_points;
create trigger sales_motivation_points_append_only before update on public.sales_motivation_points
  for each row execute function private.tg_sm_points_append_only();

alter table public.sales_motivation_settings enable row level security;
alter table public.sales_motivation_targets enable row level security;
alter table public.sales_motivation_rules enable row level security;
alter table public.sales_motivation_points enable row level security;
alter table public.sales_motivation_events enable row level security;
revoke all on public.sales_motivation_settings, public.sales_motivation_targets, public.sales_motivation_rules,
  public.sales_motivation_points, public.sales_motivation_events from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Eligibility, the India day, the settings (private: no user role can call them)
-- ---------------------------------------------------------------------------
-- The Sales role of an eligible person, else null. A Sales Executive is a Sales Team Member with no Sales role (docs/SALES_ROLES.md).
create or replace function private.sm_role_of(p uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when x.sales_sub_role is null then 'SALES_EXECUTIVE'          -- (a simple "case ... when null" never matches)
              when x.sales_sub_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'BUSINESS_PARTNER') then x.sales_sub_role
         end                                                         -- Influencer and Visit Sales: null, they are not part of this system
    from public.profiles x
    join public.teams t on t.id = x.team_id and t.department_id = x.department_id
   where x.id = p and x.status = 'ACTIVE' and x.role = 'TEAM_MEMBER' and t.division = 'SALES'
$$;
revoke all on function private.sm_role_of(uuid) from public, anon, authenticated;

create or replace function private.sm_day(p_at timestamptz)
returns date language sql immutable set search_path = '' as $$ select (p_at at time zone 'Asia/Kolkata')::date $$;
revoke all on function private.sm_day(timestamptz) from public, anon, authenticated;

create or replace function private.sm_settings()
returns public.sales_motivation_settings language sql stable security definer set search_path = '' as $$
  select s.* from public.sales_motivation_settings s where s.id
$$;
revoke all on function private.sm_settings() from public, anon, authenticated;

-- is the India clock at p_at inside the quiet hours (which may span midnight)?
create or replace function private.sm_is_quiet(p_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when s.quiet_start = s.quiet_end then false
              when s.quiet_start < s.quiet_end then (p_at at time zone 'Asia/Kolkata')::time >= s.quiet_start and (p_at at time zone 'Asia/Kolkata')::time < s.quiet_end
              else (p_at at time zone 'Asia/Kolkata')::time >= s.quiet_start or (p_at at time zone 'Asia/Kolkata')::time < s.quiet_end end
    from private.sm_settings() s
$$;
revoke all on function private.sm_is_quiet(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The writers (the only way a point or an event is created)
-- ---------------------------------------------------------------------------
-- Award the points of a rule once. Returns the ledger row id, or null when nothing was awarded (system off, not eligible, rule off or not for the
-- person's role, the day's limit of the rule reached, or the same activity already awarded: the dedupe key).
create or replace function private.sm_award(p_profile uuid, p_rule text, p_day date, p_source_type text, p_source_ref text, p_dedupe text, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.sm_role_of(p_profile);
  r public.sales_motivation_rules;
  v_id uuid;
begin
  if v_role is null or not (select enabled from private.sm_settings()) then return null; end if;
  select * into r from public.sales_motivation_rules where code = p_rule and active and v_role = any (sales_roles) and points > 0;
  if not found or p_day is null or p_dedupe is null then return null; end if;
  -- awards of this rule that are still standing today (a reversed one frees its place)
  if (select count(*) from public.sales_motivation_points x
       where x.profile_id = p_profile and x.rule_code = r.code and x.day = p_day and x.points > 0
         and not exists (select 1 from public.sales_motivation_points z where z.reverses_id = x.id)) >= r.max_awards_per_day then
    return null;
  end if;
  insert into public.sales_motivation_points (profile_id, rule_code, day, points, reason, source_type, source_ref, dedupe_key)
  values (p_profile, r.code, p_day, r.points, left(coalesce(p_reason, r.name), 300), p_source_type, left(p_source_ref, 120), p_dedupe)
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.sm_award(uuid, text, date, text, text, text, text) from public, anon, authenticated;

-- Take an award back when the activity it came from stops being valid (a demo reopened or cancelled, a payment reversed). Once per award.
create or replace function private.sm_reverse(p_dedupe text, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.sales_motivation_points;
  v_id uuid;
begin
  select * into o from public.sales_motivation_points where dedupe_key = p_dedupe and points > 0;
  if not found then return null; end if;
  insert into public.sales_motivation_points (profile_id, rule_code, day, points, reason, source_type, source_ref, dedupe_key, reverses_id)
  values (o.profile_id, o.rule_code, o.day, -o.points, left(coalesce(p_reason, 'Reversed: the activity is no longer valid'), 300), o.source_type, o.source_ref,
          'REV:' || o.dedupe_key, o.id)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.sm_reverse(text, text) from public, anon, authenticated;

-- Record an event and, unless a limit holds it back, write the person's notice. Returns the notice id, or null when nothing was sent.
--  * not written at all: the system is off, the person is not eligible, or the same event (dedupe key) was already recorded
--  * suppressed (recorded, with the reason): reminders and targets in the quiet hours; anything but an achievement beyond the day's cap;
--    a target or reminder of the same kind and metric again within the cooldown. An achievement that earned points is never held back by the cap.
create or replace function private.sm_emit(p_profile uuid, p_kind text, p_category text, p_metric text, p_day date, p_dedupe text,
                                           p_title text, p_body text, p_points integer default 0, p_link text default null, p_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s public.sales_motivation_settings := private.sm_settings();
  v_role text := private.sm_role_of(p_profile);
  v_event uuid;
  v_why text;
  v_note uuid;
begin
  if v_role is null or not s.enabled or p_dedupe is null then return null; end if;
  if p_category not in ('ACHIEVEMENT', 'TARGET', 'REMINDER') then
    raise exception 'VALIDATION_ERROR: Unknown notice category.' using errcode = 'P0001';
  end if;
  insert into public.sales_motivation_events (profile_id, kind, category, metric, day, points, dedupe_key, occurred_at)
  values (p_profile, p_kind, p_category, p_metric, p_day, coalesce(p_points, 0), p_dedupe, p_at)
  on conflict (dedupe_key) do nothing
  returning id into v_event;
  if v_event is null then return null; end if;      -- the same event again: nothing is sent twice

  v_why := case
    when p_category <> 'ACHIEVEMENT' and private.sm_is_quiet(p_at) then 'QUIET_HOURS'
    when not (p_category = 'ACHIEVEMENT' and coalesce(p_points, 0) > 0)
         and (select count(*) from public.sales_motivation_events e
               where e.profile_id = p_profile and e.status = 'SENT' and e.day = p_day and e.id <> v_event) >= s.daily_cap then 'DAILY_CAP'
    when p_category <> 'ACHIEVEMENT' and s.cooldown_minutes > 0 and exists (
           select 1 from public.sales_motivation_events e
            where e.profile_id = p_profile and e.status = 'SENT' and e.kind = p_kind and e.metric is not distinct from p_metric and e.id <> v_event
              and e.occurred_at > p_at - make_interval(mins => s.cooldown_minutes) and e.occurred_at <= p_at) then 'COOLDOWN'
  end;
  if v_why is not null then
    update public.sales_motivation_events set status = 'SUPPRESSED', suppressed_reason = v_why where id = v_event;
    return null;
  end if;

  -- a direct insert: private.notify would drop this notice when the person is the signed-in user (their own demo, their own call)
  insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, actor_id, data)
  values (p_profile, 'SM_' || p_kind, left(p_title, 200), left(coalesce(p_body, ''), 2000), 'sales_motivation', v_event, null,
          jsonb_strip_nulls(jsonb_build_object('category', p_category, 'metric', p_metric, 'points', coalesce(p_points, 0), 'day', p_day,
                                               'link', p_link, 'quiet', private.sm_is_quiet(p_at))))
  returning id into v_note;
  update public.sales_motivation_events set notification_id = v_note where id = v_event;
  return v_note;
end $$;
revoke all on function private.sm_emit(uuid, text, text, text, date, text, text, text, integer, text, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The Super Admin's functions (public, but each one refuses anyone who is not the Managing Director)
-- ---------------------------------------------------------------------------
create or replace function private.sm_require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_super_admin() then
    raise exception 'FORBIDDEN: Only the Managing Director can change the Sales Motivation settings.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.sm_require_admin() from public, anon, authenticated;

create or replace function private.sm_settings_json(s public.sales_motivation_settings)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('enabled', s.enabled, 'quietStart', to_char(s.quiet_start, 'HH24:MI'), 'quietEnd', to_char(s.quiet_end, 'HH24:MI'),
    'dailyCap', s.daily_cap, 'cooldownMinutes', s.cooldown_minutes, 'pushEnabled', s.push_enabled, 'emailEnabled', s.email_enabled,
    'successfulCallSeconds', s.successful_call_seconds, 'updatedAt', s.updated_at)
$$;
revoke all on function private.sm_settings_json(public.sales_motivation_settings) from public, anon, authenticated;

create or replace function public.sales_motivation_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sm_require_admin();
  return private.sm_settings_json(private.sm_settings());
end $$;
revoke all on function public.sales_motivation_settings_get() from public, anon;
grant execute on function public.sales_motivation_settings_get() to authenticated;

create or replace function public.sales_motivation_settings_set(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k text;
  s public.sales_motivation_settings;
begin
  perform private.sm_require_admin();
  if p is null or jsonb_typeof(p) <> 'object' or p = '{}'::jsonb then
    raise exception 'VALIDATION_ERROR: Send the settings to change.' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('enabled', 'quietStart', 'quietEnd', 'dailyCap', 'cooldownMinutes', 'pushEnabled', 'emailEnabled', 'successfulCallSeconds') then
      raise exception 'VALIDATION_ERROR: Unknown setting "%".', left(k, 40) using errcode = 'P0001';
    end if;
  end loop;
  if p ? 'emailEnabled' and p->>'emailEnabled' is distinct from 'false' then
    raise exception 'VALIDATION_ERROR: Email notifications are not available yet.' using errcode = 'P0001';
  end if;
  begin
    update public.sales_motivation_settings set
      enabled = coalesce((p->>'enabled')::boolean, enabled),
      quiet_start = coalesce((p->>'quietStart')::time, quiet_start),
      quiet_end = coalesce((p->>'quietEnd')::time, quiet_end),
      daily_cap = coalesce((p->>'dailyCap')::integer, daily_cap),
      cooldown_minutes = coalesce((p->>'cooldownMinutes')::integer, cooldown_minutes),
      push_enabled = coalesce((p->>'pushEnabled')::boolean, push_enabled),
      successful_call_seconds = coalesce((p->>'successfulCallSeconds')::integer, successful_call_seconds),
      updated_by = auth.uid(), updated_at = now()
    where id returning * into s;
  exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or check_violation or numeric_value_out_of_range then
    raise exception 'VALIDATION_ERROR: A setting has a value that is not allowed (the daily limit is 1 to 20, the cooldown 0 to 1440 minutes, the call length 5 to 3600 seconds, times like 21:00).'
      using errcode = 'P0001';
  end;
  perform private.write_audit('SM_SETTINGS_UPDATED', 'sales_motivation', null, null, null, p);
  return private.sm_settings_json(s);
end $$;
revoke all on function public.sales_motivation_settings_set(jsonb) from public, anon;
grant execute on function public.sales_motivation_settings_set(jsonb) to authenticated;

create or replace function private.sm_target_json(t public.sales_motivation_targets)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'salesRole', t.sales_role, 'metric', t.metric, 'dailyValue', t.daily_value, 'monthlyValue', t.monthly_value,
    'effectiveFrom', t.effective_from, 'effectiveTo', t.effective_to)
$$;
revoke all on function private.sm_target_json(public.sales_motivation_targets) from public, anon, authenticated;

-- the targets (the open ones, and with p_history the closed ones too), newest first
create or replace function public.sales_motivation_targets_list(p_history boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sm_require_admin();
  return coalesce((select jsonb_agg(private.sm_target_json(t) order by t.sales_role, t.metric, t.effective_from desc)
                     from public.sales_motivation_targets t where p_history or t.effective_to is null), '[]'::jsonb);
end $$;
revoke all on function public.sales_motivation_targets_list(boolean) from public, anon;
grant execute on function public.sales_motivation_targets_list(boolean) to authenticated;

-- Set the target of a role and metric from today (India). A change closes the open row the day before; a change on the day the open row began
-- edits that row (no empty history row).
create or replace function public.sales_motivation_target_set(p_role text, p_metric text, p_daily numeric, p_monthly numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  o public.sales_motivation_targets;
  t public.sales_motivation_targets;
begin
  perform private.sm_require_admin();
  if p_role = 'TELECALLER' and p_metric = 'CALLS' then
    raise exception 'VALIDATION_ERROR: The Telecaller call target is set in the Telecaller targets, not here.' using errcode = 'P0001';
  end if;
  if p_daily is null and p_monthly is null then
    raise exception 'VALIDATION_ERROR: Enter a daily target, a monthly target, or both.' using errcode = 'P0001';
  end if;
  select * into o from public.sales_motivation_targets where sales_role = p_role and metric = p_metric and effective_to is null for update;
  begin
    if found and o.effective_from >= v_today then
      update public.sales_motivation_targets set daily_value = p_daily, monthly_value = p_monthly, created_by = auth.uid() where id = o.id returning * into t;
    else
      if found then
        update public.sales_motivation_targets set effective_to = v_today - 1, ended_by = auth.uid() where id = o.id;
      end if;
      insert into public.sales_motivation_targets (sales_role, metric, daily_value, monthly_value, effective_from, created_by)
      values (p_role, p_metric, p_daily, p_monthly, v_today, auth.uid()) returning * into t;
    end if;
  exception when check_violation or numeric_value_out_of_range then
    raise exception 'VALIDATION_ERROR: Choose a Sales role and a metric from the lists and enter targets above zero.' using errcode = 'P0001';
  end;
  perform private.write_audit('SM_TARGET_SET', 'sales_motivation', t.id, null, null,
    jsonb_build_object('salesRole', p_role, 'metric', p_metric, 'daily', p_daily, 'monthly', p_monthly));
  return private.sm_target_json(t);
end $$;
revoke all on function public.sales_motivation_target_set(text, text, numeric, numeric) from public, anon;
grant execute on function public.sales_motivation_target_set(text, text, numeric, numeric) to authenticated;

-- Stop a target (no target means no progress notice, never a made-up number)
create or replace function public.sales_motivation_target_end(p_role text, p_metric text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  o public.sales_motivation_targets;
begin
  perform private.sm_require_admin();
  select * into o from public.sales_motivation_targets where sales_role = p_role and metric = p_metric and effective_to is null for update;
  if not found then
    raise exception 'NOT_FOUND: There is no target for that role and metric.' using errcode = 'P0002';
  end if;
  update public.sales_motivation_targets set effective_to = greatest(o.effective_from, v_today - 1), ended_by = auth.uid() where id = o.id;
  perform private.write_audit('SM_TARGET_ENDED', 'sales_motivation', o.id, null, null, jsonb_build_object('salesRole', p_role, 'metric', p_metric));
end $$;
revoke all on function public.sales_motivation_target_end(text, text) from public, anon;
grant execute on function public.sales_motivation_target_end(text, text) to authenticated;

create or replace function private.sm_rule_json(r public.sales_motivation_rules)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('code', r.code, 'name', r.name, 'kind', r.kind, 'salesRoles', to_jsonb(r.sales_roles), 'threshold', r.threshold,
    'points', r.points, 'maxAwardsPerDay', r.max_awards_per_day, 'active', r.active, 'description', r.description, 'updatedAt', r.updated_at)
$$;
revoke all on function private.sm_rule_json(public.sales_motivation_rules) from public, anon, authenticated;

create or replace function public.sales_motivation_rules_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sm_require_admin();
  return coalesce((select jsonb_agg(private.sm_rule_json(r) order by r.code) from public.sales_motivation_rules r), '[]'::jsonb);
end $$;
revoke all on function public.sales_motivation_rules_list() from public, anon;
grant execute on function public.sales_motivation_rules_list() to authenticated;

-- Change a rule's points, threshold, limit, roles, name or on/off. The kinds are fixed (the engine knows how to measure them): a rule is not created here.
-- Points already in the ledger keep the value they were awarded with.
create or replace function public.sales_motivation_rule_set(p_code text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k text;
  r public.sales_motivation_rules;
begin
  perform private.sm_require_admin();
  if p is null or jsonb_typeof(p) <> 'object' or p = '{}'::jsonb then
    raise exception 'VALIDATION_ERROR: Send the changes to make.' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('name', 'points', 'threshold', 'maxAwardsPerDay', 'active', 'salesRoles', 'description') then
      raise exception 'VALIDATION_ERROR: Unknown rule field "%".', left(k, 40) using errcode = 'P0001';
    end if;
  end loop;
  if not exists (select 1 from public.sales_motivation_rules where code = p_code) then
    raise exception 'NOT_FOUND: That points rule does not exist.' using errcode = 'P0002';
  end if;
  -- an empty or non-list "salesRoles" must be refused, not ignored (aggregating no rows gives null, which would keep the old roles)
  if p ? 'salesRoles' and (jsonb_typeof(p->'salesRoles') <> 'array' or jsonb_array_length(p->'salesRoles') = 0) then
    raise exception 'VALIDATION_ERROR: A rule needs at least one Sales role.' using errcode = 'P0001';
  end if;
  begin
    update public.sales_motivation_rules set
      name = coalesce(p->>'name', name),
      points = coalesce((p->>'points')::integer, points),
      threshold = coalesce((p->>'threshold')::integer, threshold),
      max_awards_per_day = coalesce((p->>'maxAwardsPerDay')::integer, max_awards_per_day),
      active = coalesce((p->>'active')::boolean, active),
      sales_roles = coalesce((select array_agg(x) from jsonb_array_elements_text(p->'salesRoles') x), sales_roles),
      description = case when p ? 'description' then p->>'description' else description end,
      updated_by = auth.uid(), updated_at = now()
    where code = p_code returning * into r;
  exception when invalid_text_representation or check_violation or numeric_value_out_of_range or invalid_parameter_value or datatype_mismatch then
    raise exception 'VALIDATION_ERROR: A value is not allowed (points 0 to 1000, threshold 0 to 1000, 1 to 100 awards a day, roles from the Sales roles list).'
      using errcode = 'P0001';
  end;
  perform private.write_audit('SM_RULE_SET', 'sales_motivation', null, null, null, jsonb_build_object('code', p_code) || p);
  return private.sm_rule_json(r);
end $$;
revoke all on function public.sales_motivation_rule_set(text, jsonb) from public, anon;
grant execute on function public.sales_motivation_rule_set(text, jsonb) to authenticated;

notify pgrst, 'reload schema';

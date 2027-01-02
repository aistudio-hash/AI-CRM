-- =============================================================================
-- Salary management, attendance-based payroll and the employee's Salary Wallet (docs/SALARY_PAYROLL.md).
-- Run after 20270721000100. Safe to run twice; additive: no existing table, column or record is changed or deleted. Of the existing functions only the three
-- Wallet reads are touched, and only their marking (section 8).
--
-- One calculation (private.payroll_days), used by every screen, built on the existing day engine (private.att_day_rows):
--   per-day salary = monthly salary / calendar days of the month (28 to 31); full day 1, half day 0.5, unpaid leave / absence 0;
--   weekly offs and holidays are paid; late arrival never costs anything; an approved sandwich day costs a day.
-- Open months are always computed from today's attendance, leave and salary rates (nothing to reconcile, nothing counted twice). Finalising a month stores a
-- locked copy of the figures and of every day; later changes go through an adjustment approved by a second person.
--
-- SWITCHED OFF until the company approves it: payroll_settings.enabled and .sandwich_enabled are false. Until then Accounts can enter salaries and everybody
-- concerned can check the preview, but nothing can be finalised or paid, no employee sees a deduction, and no sandwich day is deducted.
-- Only the Super Admin switches them on (payroll_settings_set).
-- Salary is never part of what can be withdrawn: the incentive wallet, its balance and its ledger are untouched. No money is moved by the CRM.
--
-- Who: Accounts and the Super Admin see and set salaries; HR verifies attendance and never receives an amount; an employee sees only their own (behind the
-- Wallet PIN); Team Leads, Department Heads and Operations Heads have no access. Every table below has no policy and no grant: only these functions reach it.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.payroll_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  start_month date check (start_month is null or start_month = date_trunc('month', start_month)::date),
  sandwich_enabled boolean not null default false,
  -- a full day ends at 19:00; a Punch Out from full_day_out on still counts as full. The morning half ends at 15:00; up to morning_half_out it is that half.
  -- A Punch Out between the two is neither: HR decides. (The company rules give no early-leaving rule, so nothing is deducted for it automatically.)
  full_day_out time not null default '18:30' check (full_day_out between '17:00' and '19:00'),
  morning_half_out time not null default '15:30' check (morning_half_out between '15:00' and '17:00'),
  approval_note text check (approval_note is null or length(approval_note) <= 1000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (not enabled or start_month is not null)
);
insert into public.payroll_settings (id) values (true) on conflict (id) do nothing;

-- every salary ever set, by effective date. A correction of the same date voids the earlier row, so history stays.
create table if not exists public.salary_rates (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete restrict,
  monthly_salary numeric(12, 2) not null check (monthly_salary > 0 and monthly_salary <= 99999999),
  effective_from date not null,
  reason text check (reason is null or length(reason) <= 500),
  request_id uuid not null unique,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null
);
create unique index if not exists salary_rates_one_per_day on public.salary_rates (profile_id, effective_from) where voided_at is null;
create index if not exists salary_rates_person_idx on public.salary_rates (profile_id, effective_from desc);

create table if not exists public.payroll_employment_ends (
  profile_id uuid primary key references public.profiles (id) on delete restrict,
  last_working_day date not null,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  set_by uuid references public.profiles (id) on delete set null,
  set_at timestamptz not null default now()
);

-- "office closed today" (attendance_settings.reminders_paused_on) holds one date only, so yesterday's closure would read as an absence: keep each one
create table if not exists public.payroll_office_closures (day date primary key, created_at timestamptz not null default now());

-- HR's decision on one day. The punches it was made on are kept: if they change afterwards, the decision no longer applies and HR is asked again.
create table if not exists public.payroll_day_reviews (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete restrict,
  day date not null,
  classification text not null check (classification in ('FULL_DAY', 'HALF_DAY', 'UNPAID_ABSENCE', 'STATUTORY_LEAVE')),
  reason text not null check (length(btrim(reason)) between 5 and 500),
  punch_in_at timestamptz,
  punch_out_at timestamptz,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz not null default now(),
  replaced_at timestamptz
);
create unique index if not exists payroll_day_reviews_current on public.payroll_day_reviews (profile_id, day) where replaced_at is null;

create table if not exists public.payroll_sandwich_reviews (
  profile_id uuid not null references public.profiles (id) on delete restrict,
  day date not null,
  approved boolean not null,
  reason text not null check (length(btrim(reason)) between 5 and 500),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz not null default now(),
  primary key (profile_id, day)
);

-- HR's "attendance verified" for a person's month: a fingerprint of the days as they were verified
create table if not exists public.payroll_verifications (
  profile_id uuid not null references public.profiles (id) on delete restrict,
  month date not null,
  fingerprint text not null,
  verified_by uuid references public.profiles (id) on delete set null,
  verified_at timestamptz not null default now(),
  primary key (profile_id, month)
);

create table if not exists public.payroll_records (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  department_id uuid references public.departments (id) on delete set null,
  attendance_salary numeric(12, 2) not null check (attendance_salary >= 0),
  figures jsonb not null,
  finalised_by uuid references public.profiles (id) on delete set null,
  finalised_at timestamptz not null default now(),
  unique (profile_id, month)
);
create index if not exists payroll_records_month_idx on public.payroll_records (month);

-- the daily salary ledger of a finalised month (an open month's days are computed)
create table if not exists public.salary_daily_ledger (
  profile_id uuid not null references public.profiles (id) on delete restrict,
  day date not null,
  payroll_id uuid not null references public.payroll_records (id) on delete restrict,
  entry jsonb not null,
  primary key (profile_id, day)
);
create index if not exists salary_daily_ledger_payroll_idx on public.salary_daily_ledger (payroll_id);

-- statutory and other authorised amounts: entered by one Accounts person, approved by another
create table if not exists public.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  category text not null check (category in ('STATUTORY', 'ALLOWANCE', 'RECOVERY', 'CORRECTION', 'OTHER')),
  amount numeric(12, 2) not null check (amount <> 0 and abs(amount) <= 99999999),
  description text not null check (length(btrim(description)) between 5 and 300),
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  request_id uuid not null unique,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500)
);
create index if not exists payroll_adjustments_person_idx on public.payroll_adjustments (month, profile_id);

create table if not exists public.payroll_payments (
  id uuid primary key default gen_random_uuid(),
  payroll_id uuid not null references public.payroll_records (id) on delete restrict,
  amount numeric(12, 2) not null check (amount >= 0),
  paid_on date not null,
  method text not null check (method in ('BANK_TRANSFER', 'UPI', 'CHEQUE', 'CASH', 'OTHER')),
  reference text check (reference is null or length(reference) <= 120),
  note text check (note is null or length(note) <= 500),
  recorded_by uuid references public.profiles (id) on delete set null,
  recorded_at timestamptz not null default now(),
  voided_by uuid references public.profiles (id) on delete set null,
  voided_at timestamptz,
  void_reason text check (void_reason is null or length(void_reason) <= 500)
);
create unique index if not exists payroll_payments_one on public.payroll_payments (payroll_id) where voided_at is null;

do $$
declare t text;
begin
  foreach t in array array['payroll_settings', 'salary_rates', 'payroll_employment_ends', 'payroll_office_closures', 'payroll_day_reviews', 'payroll_sandwich_reviews',
                           'payroll_verifications', 'payroll_records', 'salary_daily_ledger', 'payroll_adjustments', 'payroll_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- finalised figures, their days and salary history are never edited or removed, by anybody
create or replace function private.tg_payroll_locked()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'FORBIDDEN: Finalised payroll is locked. Use a payroll adjustment.' using errcode = '42501';
end $$;
create or replace function private.tg_salary_rates_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.voided_at is null and (to_jsonb(new) - 'voided_at' - 'voided_by' - 'created_by') = (to_jsonb(old) - 'voided_at' - 'voided_by' - 'created_by') then return new; end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'voided_by' - 'created_by') = (to_jsonb(old) - 'voided_by' - 'created_by') then return new; end if;  -- a deleted account (on delete set null)
  raise exception 'FORBIDDEN: Salary history is never changed. Enter a new salary instead.' using errcode = '42501';
end $$;
create or replace function private.tg_payroll_record_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'finalised_by' - 'department_id') = (to_jsonb(old) - 'finalised_by' - 'department_id') then return new; end if;
  raise exception 'FORBIDDEN: Finalised payroll is locked. Use a payroll adjustment.' using errcode = '42501';
end $$;
create or replace function private.tg_payroll_office_closure()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reminders_paused_on is not null then
    insert into public.payroll_office_closures (day) values (new.reminders_paused_on) on conflict (day) do nothing;
  elsif old.reminders_paused_on = private.office_today() then
    delete from public.payroll_office_closures where day = old.reminders_paused_on;   -- opened again the same day
  end if;
  return new;
end $$;
revoke all on function private.tg_payroll_locked(), private.tg_salary_rates_guard(), private.tg_payroll_record_guard(), private.tg_payroll_office_closure() from public, anon, authenticated;
drop trigger if exists salary_rates_guard on public.salary_rates;
create trigger salary_rates_guard before update or delete on public.salary_rates for each row execute function private.tg_salary_rates_guard();
drop trigger if exists payroll_records_guard on public.payroll_records;
create trigger payroll_records_guard before update or delete on public.payroll_records for each row execute function private.tg_payroll_record_guard();
drop trigger if exists salary_daily_ledger_guard on public.salary_daily_ledger;
create trigger salary_daily_ledger_guard before update or delete on public.salary_daily_ledger for each row execute function private.tg_payroll_locked();
drop trigger if exists attendance_settings_closure on public.attendance_settings;
create trigger attendance_settings_closure after update of reminders_paused_on on public.attendance_settings for each row execute function private.tg_payroll_office_closure();
insert into public.payroll_office_closures (day) select reminders_paused_on from public.attendance_settings where reminders_paused_on is not null on conflict (day) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Who the caller is
-- ---------------------------------------------------------------------------
create or replace function private.payroll_require_accounts()
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_accounts_staff() then
    raise exception 'FORBIDDEN: Only Accounts and the Super Admin can see or change salaries.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;
-- HR for this person: HR staff, never for themselves
create or replace function private.payroll_require_hr(p_profile uuid default null)
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_hr_staff() then
    raise exception 'FORBIDDEN: Only HR can verify attendance for payroll.' using errcode = '42501';
  end if;
  if p_profile is not null then
    if p_profile = auth.uid() then raise exception 'FORBIDDEN: Nobody verifies their own attendance. Ask another HR member or the Super Admin.' using errcode = '42501'; end if;
    if not exists (select 1 from public.profiles p where p.id = p_profile and p.role <> 'SUPER_ADMIN') then
      raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002';
    end if;
  end if;
  return auth.uid();
end $$;
create or replace function private.payroll_month(p date)
returns date language sql stable set search_path = '' as $$
  select date_trunc('month', coalesce(p, (now() at time zone 'Asia/Kolkata')::date))::date
$$;
create or replace function private.payroll_month_end(p date)
returns date language sql immutable set search_path = '' as $$ select (date_trunc('month', p) + interval '1 month' - interval '1 day')::date $$;
-- a change to a person's month and its finalisation never cross
create or replace function private.payroll_lock(p_profile uuid)
returns void language sql set search_path = '' as $$ select pg_advisory_xact_lock(hashtextextended('payroll:' || p_profile::text, 0)) $$;
create or replace function private.payroll_require_open(p_profile uuid, p_day date)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.payroll_records r where r.profile_id = p_profile and r.month = date_trunc('month', p_day)::date) then
    raise exception 'CONFLICT: % is finalised for this employee. Accounts records a payroll adjustment instead.', to_char(p_day, 'FMMonth YYYY') using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The calculation
-- ---------------------------------------------------------------------------
-- (jit = off: PostgreSQL's just-in-time compiler spent 3 s compiling what then runs in 12 ms)
-- One row per person and day. units: 1 / 0.5 / 0 of the day's salary; null = not decided yet (a future or running day, or HR has to verify it: "issue").
create or replace function private.payroll_day_class(p_from date, p_to date, p_profiles uuid[])
returns table (profile_id uuid, day date, status text, units numeric, is_off boolean, late boolean, issue text, punch_in_at timestamptz, punch_out_at timestamptz,
               leave_paid numeric, holiday text, note text, reviewed boolean)
language sql stable security definer set search_path = '' set jit = off as $$
  with cfg as (select private.office_today() as today, s.full_day_out, s.morning_half_out from public.payroll_settings s where s.id),
  a as (
    select r.*, e.last_working_day,
           (not r.scheduled or x.day is not null) as off_day, x.day is not null as closed,
           date_trunc('minute', r.punch_in_at at time zone 'Asia/Kolkata')::time as t_in,
           case when (r.punch_out_at at time zone 'Asia/Kolkata')::date > r.day then time '23:59' else date_trunc('minute', r.punch_out_at at time zone 'Asia/Kolkata')::time end as t_out
      from private.att_day_rows(p_from, p_to, p_profiles) r
      left join public.payroll_employment_ends e on e.profile_id = r.profile_id
      left join public.payroll_office_closures x on x.day = r.day
  ),
  b as (
    select a.*, c.*, l.full_paid, l.full_unpaid, l.morning, l.afternoon, coalesce(l.half_paid, 0) as half_paid, l.half_unpaid,
           v.classification, v.reason as v_reason,
           exists (select 1 from public.attendance_correction_requests q where q.profile_id = a.profile_id and q.attendance_date = a.day and q.status = 'PENDING') as corr_waiting,
           exists (select 1 from public.leave_requests q where q.employee_id = a.profile_id and a.day between q.start_date and q.end_date
                     and (q.status like 'PENDING%' or q.status = 'REVISION_REQUIRED')) as leave_waiting
      from a cross join cfg c
      left join lateral (
        select bool_or(q.leave_type = 'FULL_DAY' and q.paid) as full_paid, bool_or(q.leave_type = 'FULL_DAY' and not q.paid) as full_unpaid,
               bool_or(q.half_day_shift = 'MORNING') as morning, bool_or(q.half_day_shift = 'AFTERNOON') as afternoon,
               sum(0.5) filter (where q.leave_type = 'HALF_DAY' and q.paid) as half_paid, bool_or(q.leave_type = 'HALF_DAY' and not q.paid) as half_unpaid
          from public.leave_requests q where q.employee_id = a.profile_id and q.status = 'APPROVED' and a.day between q.start_date and q.end_date) l on true
      left join public.payroll_day_reviews v on v.profile_id = a.profile_id and v.day = a.day and v.replaced_at is null
            and v.punch_in_at is not distinct from a.punch_in_at and v.punch_out_at is not distinct from a.punch_out_at
  ),
  k as (
    select b.*, case
      when b.status = 'NOT_JOINED' then 'NOT_JOINED'
      when b.day > b.last_working_day then 'NOT_EMPLOYED'
      when b.off_day then case when b.holiday is not null or b.closed then 'HOLIDAY' else 'WEEKLY_OFF' end
      when b.day > b.today then 'UPCOMING'
      when b.classification is not null then case b.classification when 'UNPAID_ABSENCE' then 'ABSENT' else b.classification end
      when b.punch_in_at is null then case
        when b.full_paid then 'PAID_LEAVE' when b.full_unpaid then 'UNPAID_LEAVE'
        when b.day = b.today then 'NOT_STARTED'
        when b.half_paid > 0 then 'HALF_PAID_LEAVE' else 'ABSENT' end
      when b.punch_out_at is null then case when b.day = b.today then 'IN_PROGRESS' else 'MISSING_PUNCH_OUT' end
      when b.full_paid or b.full_unpaid then 'LEAVE_BUT_PUNCHED_IN'
      when b.t_in > time '15:00' then 'PUNCH_IN_AFTER_3PM'
      when b.morning or b.t_in >= time '13:00' then case when b.t_out >= b.full_day_out then 'HALF_DAY' else 'LEFT_EARLY' end
      when b.afternoon then case when b.t_out >= time '15:00' then 'HALF_DAY' else 'LEFT_EARLY' end
      when b.t_out >= b.full_day_out then case when private.attendance_late_minutes(b.punch_in_at) > 0 then 'LATE' else 'FULL_DAY' end
      when b.t_out between time '15:00' and b.morning_half_out then 'HALF_DAY'
      else 'LEFT_EARLY' end as s
    from b
  )
  select k.profile_id, k.day, case when k.s in ('MISSING_PUNCH_OUT', 'LEAVE_BUT_PUNCHED_IN', 'PUNCH_IN_AFTER_3PM', 'LEFT_EARLY') then 'HR_VERIFICATION' else k.s end,
         case when k.day > k.today then null
              else case k.s when 'NOT_JOINED' then 0 when 'NOT_EMPLOYED' then 0 when 'HOLIDAY' then 1 when 'WEEKLY_OFF' then 1 when 'FULL_DAY' then 1 when 'LATE' then 1
                     when 'STATUTORY_LEAVE' then 1 when 'PAID_LEAVE' then 1 when 'UNPAID_LEAVE' then 0 when 'ABSENT' then 0
                     when 'HALF_PAID_LEAVE' then least(k.half_paid, 1)
                     when 'HALF_DAY' then least(0.5 + case when k.classification is null then k.half_paid else 0 end, 1) end end,
         k.off_day and k.s in ('HOLIDAY', 'WEEKLY_OFF'),
         (not k.off_day and not coalesce(k.morning, false) and k.t_in < time '13:00' and private.attendance_late_minutes(k.punch_in_at) > 0
            and k.s not in ('NOT_JOINED', 'NOT_EMPLOYED', 'ABSENT', 'STATUTORY_LEAVE')),
         case when k.day > k.today or k.off_day or k.s in ('NOT_JOINED', 'NOT_EMPLOYED') then null
              when k.s in ('MISSING_PUNCH_OUT', 'LEAVE_BUT_PUNCHED_IN', 'PUNCH_IN_AFTER_3PM', 'LEFT_EARLY') then k.s
              when k.corr_waiting then 'CORRECTION_WAITING'
              when k.leave_waiting and k.classification is null and k.s not in ('FULL_DAY', 'LATE', 'NOT_STARTED', 'IN_PROGRESS') then 'LEAVE_WAITING' end,
         k.punch_in_at, k.punch_out_at,
         case when k.s in ('PAID_LEAVE') then 1 when k.s in ('HALF_PAID_LEAVE', 'HALF_DAY') and k.classification is null then k.half_paid else 0 end,
         k.holiday, k.v_reason, k.classification is not null and k.s not in ('NOT_JOINED', 'NOT_EMPLOYED', 'HOLIDAY', 'WEEKLY_OFF')
    from k
$$;

-- The days with the salary of each day and the sandwich days. Days around the range are read too, so a holiday run across two months is seen whole.
-- sandwich: CANDIDATE (HR decides), WAITING (the day on one side is not decided yet), APPROVED, REJECTED. Only APPROVED, with the policy on, costs the day.
create or replace function private.payroll_days(p_from date, p_to date, p_profiles uuid[])
returns table (profile_id uuid, day date, status text, units numeric, is_off boolean, late boolean, issue text, punch_in_at timestamptz, punch_out_at timestamptz,
               leave_paid numeric, holiday text, note text, reviewed boolean, sandwich text, monthly numeric, day_rate numeric)
language sql stable security definer set search_path = '' set jit = off as $$
  with c as (
    select x.*, count(*) filter (where not x.is_off) over (partition by x.profile_id order by x.day) as grp
      from private.payroll_day_class(p_from - 15, p_to + 15, p_profiles) x
  ),
  w as materialized (select c.profile_id, c.grp, c.status, c.units, c.issue from c where not c.is_off),
  s as (
    select c.*, case when not c.is_off then null
                     when l.units = 0 and l.status in ('ABSENT', 'UNPAID_LEAVE') and r.units = 0 and r.status in ('ABSENT', 'UNPAID_LEAVE') then
                       coalesce((select case when v.approved then 'APPROVED' else 'REJECTED' end from public.payroll_sandwich_reviews v where v.profile_id = c.profile_id and v.day = c.day), 'CANDIDATE')
                     when (l.units is null or (l.units = 0 and l.status in ('ABSENT', 'UNPAID_LEAVE')))
                          and (r.units is null or (r.units = 0 and r.status in ('ABSENT', 'UNPAID_LEAVE')))
                          and (l.status is not null and (l.units is not null or r.units is not null)) then 'WAITING' end as sw
      from c
      left join w l on l.profile_id = c.profile_id and l.grp = c.grp
      left join w r on r.profile_id = c.profile_id and r.grp = c.grp + 1
     where c.day between p_from and p_to
  ),
  m as (
    select s.*, (select t.monthly_salary from public.salary_rates t where t.profile_id = s.profile_id and t.voided_at is null and t.effective_from <= s.day order by t.effective_from desc limit 1) as pay,
           (s.sw = 'APPROVED' and s.units is not null and (select g.sandwich_enabled from public.payroll_settings g where g.id)) as cut
      from s
  )
  select m.profile_id, m.day, case when m.cut then 'SANDWICH_LEAVE' else m.status end, case when m.cut then 0 else m.units end, m.is_off, m.late, m.issue,
         m.punch_in_at, m.punch_out_at, m.leave_paid, m.holiday, m.note, m.reviewed, m.sw, m.pay,
         case when m.status in ('NOT_JOINED', 'NOT_EMPLOYED') then 0 else m.pay / extract(day from private.payroll_month_end(m.day)) end
    from m
$$;

-- One row per person for a month. Exact day salaries are summed and rounded once, so a month without deductions is exactly the monthly salary.
create or replace function private.payroll_month_rows(p_month date, p_profiles uuid[])
returns table (profile_id uuid, figures jsonb, fingerprint text, blockers text[], attendance_salary numeric)
language sql stable security definer set search_path = '' set jit = off as $$
  with g as (select s.*, private.office_today() as today, private.payroll_month_end(p_month) as last from public.payroll_settings s where s.id),
  d as materialized (select * from private.payroll_days(p_month, private.payroll_month_end(p_month), p_profiles)),
  t as (
    select d.profile_id,
           round(coalesce(sum(d.day_rate), 0), 2) as eligible,
           round(coalesce(sum(d.day_rate * (1 - d.units)) filter (where d.units is not null and d.status not in ('NOT_JOINED', 'NOT_EMPLOYED')), 0), 2) as deducted,
           round(coalesce(sum(d.day_rate) filter (where d.status = 'SANDWICH_LEAVE'), 0), 2) as sandwich_ded,
           round(coalesce(sum(d.day_rate * (1 - d.units)) filter (where d.status = 'HALF_DAY'), 0), 2) as half_ded,
           round(coalesce(sum(d.day_rate * d.units), 0), 2) as earned,
           round(coalesce(sum(d.day_rate) filter (where d.units is null and d.status = 'HR_VERIFICATION'), 0), 2) as pending_amount,
           count(*) filter (where d.units is null) as open_days,
           count(*) filter (where d.status in ('FULL_DAY', 'LATE')) as full_days,
           count(*) filter (where d.status = 'HALF_DAY') as half_days,
           count(*) filter (where d.late) as late,
           count(*) filter (where d.status = 'WEEKLY_OFF' and d.units = 1) as paid_offs,
           count(*) filter (where d.status = 'HOLIDAY' and d.units = 1) as paid_holidays,
           coalesce(sum(d.leave_paid) filter (where d.units is not null), 0) as paid_leave,
           count(*) filter (where d.status = 'STATUTORY_LEAVE') as statutory_leave,
           coalesce(sum(1 - d.units) filter (where d.status in ('UNPAID_LEAVE', 'ABSENT', 'HALF_PAID_LEAVE')), 0) as unpaid,
           count(*) filter (where d.status = 'SANDWICH_LEAVE') as sandwich_days,
           count(*) filter (where d.sandwich = 'CANDIDATE' and d.units is not null) as sandwich_open,
           count(*) filter (where d.sandwich = 'WAITING') as sandwich_waiting,
           count(*) filter (where d.issue is not null) as issues,
           count(*) filter (where d.monthly is null and d.status not in ('NOT_JOINED', 'NOT_EMPLOYED')) as no_salary_days,
           count(*) filter (where d.status not in ('NOT_JOINED', 'NOT_EMPLOYED')) as employed_days,
           (array_agg(d.monthly order by d.day desc) filter (where d.monthly is not null))[1] as monthly,
           count(distinct d.monthly) as rates,
           md5(string_agg(d.day::text || d.status || coalesce(d.units::text, '-') || coalesce(d.issue, '') || coalesce(d.sandwich, ''), ',' order by d.day)) as print
      from d group by d.profile_id
  ),
  x as (
    select t.*, g.last, g.today, g.sandwich_enabled,
           (p.status <> 'ACTIVE' and not exists (select 1 from public.payroll_employment_ends e where e.profile_id = p.id)) as end_missing,
           -- a finished month: the same figure as the statement (salary less deductions), to the paisa
           case when t.open_days = 0 then greatest(t.eligible - t.deducted, 0) else t.earned end as earned_now
      from t cross join g join public.profiles p on p.id = t.profile_id
  )
  select x.profile_id,
         jsonb_build_object('monthlySalary', x.monthly, 'salaryRevised', x.rates > 1, 'calendarDays', extract(day from x.last)::int,
           'perDay', round(x.monthly / extract(day from x.last), 2), 'halfDay', round(x.monthly / extract(day from x.last) / 2, 2),
           'eligibleSalary', x.eligible, 'attendanceSalary', greatest(x.eligible - x.deducted, 0), 'earnedToDate', x.earned_now, 'pendingAmount', x.pending_amount,
           'fullDays', x.full_days, 'halfDays', x.half_days, 'lateArrivals', x.late, 'paidWeeklyOffs', x.paid_offs, 'paidHolidays', x.paid_holidays,
           'paidLeaveDays', x.paid_leave, 'statutoryLeaveDays', x.statutory_leave, 'unpaidDays', x.unpaid, 'sandwichDays', x.sandwich_days,
           'sandwichCandidates', x.sandwich_open, 'pendingVerification', x.issues, 'employedDays', x.employed_days,
           'deductions', jsonb_build_object('total', x.deducted, 'halfDay', x.half_ded, 'sandwich', x.sandwich_ded, 'unpaid', x.deducted - x.half_ded - x.sandwich_ded, 'late', 0)),
         x.print,
         array_remove(array[
           case when x.no_salary_days > 0 then 'SALARY_NOT_SET' end,
           case when x.end_missing then 'LAST_DAY_MISSING' end,
           case when x.issues > 0 then 'ATTENDANCE_PENDING' end,
           case when x.sandwich_enabled and x.sandwich_open > 0 then 'SANDWICH_PENDING' end,
           case when x.sandwich_enabled and x.sandwich_waiting > 0 then 'SANDWICH_WAITING' end,
           case when x.last >= x.today then 'MONTH_RUNNING' end], null),
         greatest(x.eligible - x.deducted, 0)
    from x
$$;

-- everybody a month concerns: active people, and those who left in it or after it
create or replace function private.payroll_people(p_month date, p_department uuid, p_search text)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id), '{}') from public.profiles p left join public.payroll_employment_ends e on e.profile_id = p.id
   where p.role <> 'SUPER_ADMIN' and p.status not in ('REJECTED', 'PENDING')
     and (e.last_working_day >= p_month or (e.profile_id is null and (p.status = 'ACTIVE' or (p.status_changed_at at time zone 'Asia/Kolkata')::date >= p_month)))
     and coalesce((select d.joining_date from public.employee_personal_details d where d.profile_id = p.id), p_month) <= private.payroll_month_end(p_month)
     and (p_department is null or private.base_department(p.department_id) = private.base_department(p_department))
     and (nullif(btrim(coalesce(p_search, '')), '') is null or position(lower(btrim(p_search)) in lower(p.full_name || ' ' || p.email)) > 0)
$$;

create or replace function private.payroll_person_json(p_profile uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('profileId', p.id, 'name', p.full_name, 'active', p.status = 'ACTIVE',
    'employeeCode', coalesce(h.id, 'EMP-' || upper(left(p.id::text, 8))), 'departmentId', private.base_department(p.department_id),
    'department', (select d.name from public.departments d where d.id = private.base_department(p.department_id)),
    'designation', private.hr_designation(p.id, h.id), 'joiningDate', coalesce(x.joining_date, private.hr_safe_date(h.joining_date)),
    'lastWorkingDay', (select e.last_working_day from public.payroll_employment_ends e where e.profile_id = p.id),
    'employment', private.employment_status_of(p.id))
    from public.profiles p left join public.employee_personal_details x on x.profile_id = p.id
    left join lateral (select y.* from public.hr_employees y where y.profile_id = p.id order by y.created_at limit 1) h on true
   where p.id = p_profile
$$;

-- one day for a screen; the amounts only for those who may see them
create or replace function private.payroll_day_json(d record, p_money boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return (
  select jsonb_build_object('date', d.day, 'status', d.status, 'units', d.units, 'late', d.late, 'issue', d.issue, 'punchIn', d.punch_in_at, 'punchOut', d.punch_out_at,
           'holiday', d.holiday, 'note', d.note, 'reviewed', d.reviewed, 'sandwich', d.sandwich, 'paidLeave', d.leave_paid)
      || case when p_money then jsonb_build_object('daySalary', round(d.day_rate, 2), 'earned', round(d.day_rate * d.units, 2), 'deduction', round(d.day_rate * (1 - d.units), 2)) else '{}'::jsonb end);
end $$;
-- finalised days come from the locked ledger, the others are computed
create or replace function private.payroll_days_json(p_profile uuid, p_from date, p_to date, p_money boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d record;
  v_out jsonb := '[]'::jsonb;
  v_locked jsonb;
begin
  select coalesce(jsonb_object_agg(l.day::text, l.entry), '{}'::jsonb) into v_locked from public.salary_daily_ledger l where l.profile_id = p_profile and l.day between p_from and p_to;
  for d in select * from private.payroll_days(p_from, p_to, array[p_profile]) x order by x.day loop
    v_out := v_out || jsonb_build_array(case when v_locked ? d.day::text and p_money then v_locked -> d.day::text
      when v_locked ? d.day::text then (v_locked -> d.day::text) - 'daySalary' - 'earned' - 'deduction' else private.payroll_day_json(d, p_money) end);
  end loop;
  return v_out;
end $$;

create or replace function private.payroll_adjusted(p_profile uuid, p_month date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(a.amount), 0) from public.payroll_adjustments a where a.profile_id = p_profile and a.month = p_month and a.status = 'APPROVED'
$$;
-- the month of one person as Accounts and the employee read it: the locked figures once finalised
create or replace function private.payroll_statement(p_profile uuid, p_month date, r record)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return (
  select coalesce(f.figures, r.figures)
    || jsonb_build_object('month', p_month, 'finalised', f.id is not null, 'finalisedAt', f.finalised_at, 'payrollId', f.id,
         'adjustments', private.payroll_adjusted(p_profile, p_month),
         'payable', coalesce(f.attendance_salary, r.attendance_salary) + private.payroll_adjusted(p_profile, p_month),
         'verified', v.fingerprint is not null and (f.id is not null or v.fingerprint = r.fingerprint), 'verificationOutdated', f.id is null and v.fingerprint is not null and v.fingerprint <> r.fingerprint,
         'blockers', case when f.id is not null then '[]'::jsonb else to_jsonb(r.blockers
            || case when v.fingerprint is distinct from r.fingerprint then array['HR_NOT_VERIFIED'] else '{}'::text[] end
            || case when exists (select 1 from public.payroll_adjustments a where a.profile_id = p_profile and a.month = p_month and a.status = 'PENDING') then array['ADJUSTMENT_PENDING'] else '{}'::text[] end) end,
         -- attendance corrected after the lock: Accounts sees the difference and records an adjustment
         'changedAfterFinal', case when f.id is not null and r.attendance_salary <> f.attendance_salary then r.attendance_salary - f.attendance_salary end,
         'payment', (select jsonb_build_object('amount', y.amount, 'paidOn', y.paid_on, 'method', y.method, 'reference', y.reference) from public.payroll_payments y where y.payroll_id = f.id and y.voided_at is null))
    from (select 1) one
    left join public.payroll_records f on f.profile_id = p_profile and f.month = p_month
    left join public.payroll_verifications v on v.profile_id = p_profile and v.month = p_month);
end $$;

create or replace function private.payroll_settings_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled', s.enabled, 'startMonth', s.start_month, 'sandwichEnabled', s.sandwich_enabled, 'fullDayOut', to_char(s.full_day_out, 'HH24:MI'),
           'morningHalfOut', to_char(s.morning_half_out, 'HH24:MI'), 'approvalNote', s.approval_note, 'canChange', private.is_super_admin(),
           'paidLeaveExpires', private.paid_leave_expires())
    from public.payroll_settings s where s.id
$$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'payroll\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Settings
-- ---------------------------------------------------------------------------
create or replace function public.payroll_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (private.is_accounts_staff() or private.is_hr_staff()) then raise exception 'FORBIDDEN: Payroll settings are for Accounts, HR and the Super Admin.' using errcode = '42501'; end if;
  return private.payroll_settings_json();
end $$;

create or replace function public.payroll_settings_set(p_enabled boolean, p_start_month date, p_sandwich boolean, p_full_day_out time, p_morning_half_out time, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.payroll_settings;
  a public.payroll_settings;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_start date := date_trunc('month', p_start_month)::date;
begin
  if not private.is_super_admin() then raise exception 'FORBIDDEN: Only the Super Admin switches payroll on or changes its rules.' using errcode = '42501'; end if;
  if p_enabled is null or p_sandwich is null or p_full_day_out is null or p_morning_half_out is null then raise exception 'VALIDATION_ERROR: Fill in every setting.' using errcode = 'P0001'; end if;
  if p_enabled and v_start is null then raise exception 'VALIDATION_ERROR: Choose the first payroll month.' using errcode = 'P0001'; end if;
  if p_full_day_out not between time '17:00' and time '19:00' or p_morning_half_out not between time '15:00' and time '17:00' or p_morning_half_out >= p_full_day_out then
    raise exception 'VALIDATION_ERROR: The full day ends between 17:00 and 19:00, the morning half between 15:00 and 17:00.' using errcode = 'P0001';
  end if;
  select * into b from public.payroll_settings where id for update;
  if ((p_enabled and not b.enabled) or (p_sandwich and not b.sandwich_enabled)) and (v_note is null or length(v_note) < 10) then
    raise exception 'VALIDATION_ERROR: Write who approved the policy and its legal check before switching it on.' using errcode = 'P0001';
  end if;
  update public.payroll_settings set enabled = p_enabled, start_month = v_start, sandwich_enabled = p_sandwich, full_day_out = p_full_day_out, morning_half_out = p_morning_half_out,
         approval_note = coalesce(v_note, approval_note), updated_by = auth.uid(), updated_at = now() where id returning * into a;
  perform private.write_audit('PAYROLL_SETTINGS_SET', 'settings', null, null, null, jsonb_build_object('before', to_jsonb(b) - 'id', 'after', to_jsonb(a) - 'id'));
  return private.payroll_settings_json();
end $$;

-- ---------------------------------------------------------------------------
-- 5. Accounts: salaries
-- ---------------------------------------------------------------------------
create or replace function public.payroll_salary_list(p_search text default null, p_department uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.office_today();
  v_days int := extract(day from private.payroll_month_end(private.office_today()));
begin
  perform private.payroll_require_accounts();
  return jsonb_build_object('settings', private.payroll_settings_json(), 'calendarDays', v_days,
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d where d.facet_of is null), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(private.payroll_person_json(u.id) || jsonb_build_object(
               'monthlySalary', s.monthly_salary, 'effectiveFrom', s.effective_from, 'perDay', round(s.monthly_salary / v_days, 2), 'halfDay', round(s.monthly_salary / v_days / 2, 2),
               'next', (select jsonb_build_object('monthlySalary', n.monthly_salary, 'effectiveFrom', n.effective_from) from public.salary_rates n
                         where n.profile_id = u.id and n.voided_at is null and n.effective_from > v_today order by n.effective_from limit 1),
               -- what HR's record says, as a hint while the salary is not entered (free text there; it is never used in a calculation)
               'hrRecordText', case when s.id is null then (select nullif(btrim(h.monthly_salary), '') from public.hr_employees h where h.profile_id = u.id limit 1) end,
               'self', u.id = auth.uid()) order by (s.id is not null), p.full_name)
        from unnest(private.payroll_people(private.payroll_month(null), p_department, p_search)) u(id)
        join public.profiles p on p.id = u.id
        left join lateral (select t.* from public.salary_rates t where t.profile_id = u.id and t.voided_at is null and t.effective_from <= v_today order by t.effective_from desc limit 1) s on true), '[]'::jsonb));
end $$;

create or replace function public.payroll_salary_history(p_profile uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.payroll_require_accounts();
  if not exists (select 1 from public.profiles p where p.id = p_profile and p.role <> 'SUPER_ADMIN') then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'monthlySalary', x.monthly_salary, 'effectiveFrom', x.effective_from, 'reason', x.reason, 'at', x.created_at,
                     'by', (select p.full_name from public.profiles p where p.id = x.created_by), 'replaced', x.voided_at is not null,
                     'change', case when x.voided_at is null then x.monthly_salary - x.before end) order by x.effective_from desc, x.created_at desc)
                     from (select t.*, case when t.voided_at is null then (select o.monthly_salary from public.salary_rates o
                                         where o.profile_id = t.profile_id and o.voided_at is null and o.effective_from < t.effective_from order by o.effective_from desc limit 1) end as before
                             from public.salary_rates t where t.profile_id = p_profile) x), '[]'::jsonb);
end $$;

create or replace function public.payroll_salary_set(p_profile uuid, p_amount numeric, p_effective date, p_reason text, p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_accounts();
  p public.profiles;
  v_before numeric;
begin
  select * into p from public.profiles where id = p_profile and role <> 'SUPER_ADMIN' and status not in ('REJECTED', 'PENDING');
  if p.id is null then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002'; end if;
  if p.id = me then raise exception 'FORBIDDEN: Nobody sets their own salary. Ask another Accounts member or the Super Admin.' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 99999999 or p_amount <> round(p_amount, 2) then raise exception 'VALIDATION_ERROR: Enter the monthly salary in rupees (at most 2 decimals).' using errcode = 'P0001'; end if;
  if p_effective is null or p_effective < date '2000-01-01' or p_effective > private.office_today() + 366 then raise exception 'VALIDATION_ERROR: Choose the date the salary starts.' using errcode = 'P0001'; end if;
  if p_request is null then raise exception 'VALIDATION_ERROR: The request id is missing.' using errcode = 'P0001'; end if;
  if length(coalesce(p_reason, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the reason under 500 characters.' using errcode = 'P0001'; end if;
  perform private.payroll_lock(p.id);
  if exists (select 1 from public.salary_rates where request_id = p_request) then return public.payroll_salary_history(p.id); end if;  -- the same form sent twice
  if exists (select 1 from public.payroll_records r where r.profile_id = p.id and private.payroll_month_end(r.month) >= p_effective) then
    raise exception 'CONFLICT: Payroll is already finalised for a month on or after that date. Choose a later date, and use a payroll adjustment for the difference.' using errcode = 'P0001';
  end if;
  select t.monthly_salary into v_before from public.salary_rates t where t.profile_id = p.id and t.voided_at is null and t.effective_from <= p_effective order by t.effective_from desc limit 1;
  update public.salary_rates set voided_at = now(), voided_by = me where profile_id = p.id and effective_from = p_effective and voided_at is null;
  insert into public.salary_rates (profile_id, monthly_salary, effective_from, reason, request_id, created_by)
  values (p.id, p_amount, p_effective, nullif(btrim(coalesce(p_reason, '')), ''), p_request, me);
  -- the audit log is read by more people than salaries are: it says that the salary changed, the amounts are in the salary history
  perform private.write_audit('SALARY_SET', 'profile', p.id, p.department_id, p.team_id, jsonb_build_object('effectiveFrom', p_effective, 'revision', v_before is not null));
  return public.payroll_salary_history(p.id);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Accounts: the month
-- ---------------------------------------------------------------------------
create or replace function public.payroll_report(p_month date default null, p_department uuid default null, p_search text default null, p_export text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_month date := private.payroll_month(p_month);
  v_rows jsonb;
begin
  perform private.payroll_require_accounts();
  select coalesce(jsonb_agg(private.payroll_person_json(r.profile_id) || private.payroll_statement(r.profile_id, v_month, r) order by p.full_name), '[]'::jsonb) into v_rows
    from private.payroll_month_rows(v_month, private.payroll_people(v_month, p_department, p_search)) r join public.profiles p on p.id = r.profile_id;
  if p_export is not null then
    perform private.write_audit('PAYROLL_EXPORTED', 'payroll', null, p_department, null, jsonb_build_object('month', v_month, 'format', left(p_export, 10), 'rows', jsonb_array_length(v_rows)));
  end if;
  return jsonb_build_object('month', v_month, 'settings', private.payroll_settings_json(), 'items', v_rows,
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d where d.facet_of is null), '[]'::jsonb));
end $$;

create or replace function public.payroll_employee_month(p_profile uuid, p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := private.payroll_month(p_month);
  r record;
begin
  perform private.payroll_require_accounts();
  select * into r from private.payroll_month_rows(v_month, array(select p.id from public.profiles p where p.id = p_profile and p.role <> 'SUPER_ADMIN'));
  if r.profile_id is null then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002'; end if;
  return private.payroll_person_json(p_profile) || private.payroll_statement(p_profile, v_month, r) || jsonb_build_object(
    'days', private.payroll_days_json(p_profile, v_month, private.payroll_month_end(v_month), true),
    'adjustmentItems', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'category', a.category, 'amount', a.amount, 'description', a.description, 'status', a.status, 'at', a.created_at,
        'by', (select q.full_name from public.profiles q where q.id = a.created_by), 'decidedBy', (select q.full_name from public.profiles q where q.id = a.decided_by), 'note', a.decision_note,
        'canDecide', a.status = 'PENDING' and a.created_by is distinct from auth.uid() and a.profile_id <> auth.uid()) order by a.created_at)
      from public.payroll_adjustments a where a.profile_id = p_profile and a.month = v_month), '[]'::jsonb));
end $$;

-- Finalise: every chosen person who is ready; the others are returned with what they wait for. A second click changes nothing.
create or replace function public.payroll_finalise(p_month date, p_profiles uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_accounts();
  v_month date := private.payroll_month(p_month);
  s public.payroll_settings;
  v_id uuid;
  v_person uuid;
  r record;
  j jsonb;
  v_done integer := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  select * into s from public.payroll_settings where id for share;
  if not s.enabled then raise exception 'CONFLICT: Payroll is not switched on yet. The Super Admin switches it on once the policy is approved.' using errcode = 'P0001'; end if;
  if p_month is null or v_month < s.start_month then raise exception 'VALIDATION_ERROR: Payroll starts with %.', to_char(s.start_month, 'FMMonth YYYY') using errcode = 'P0001'; end if;
  if coalesce(cardinality(p_profiles), 0) = 0 or cardinality(p_profiles) > 1000 then raise exception 'VALIDATION_ERROR: Choose the employees to finalise.' using errcode = 'P0001'; end if;
  for v_person in select distinct x from unnest(p_profiles) x join public.profiles p on p.id = x and p.role <> 'SUPER_ADMIN' order by x loop
    perform private.payroll_lock(v_person);
  end loop;
  for r in select m.*, p.full_name, p.department_id from private.payroll_month_rows(v_month, array(select p.id from public.profiles p where p.id = any (p_profiles) and p.role <> 'SUPER_ADMIN')) m
             join public.profiles p on p.id = m.profile_id order by m.profile_id loop
    j := private.payroll_statement(r.profile_id, v_month, r);
    if (j ->> 'finalised')::boolean then continue; end if;
    if jsonb_array_length(j -> 'blockers') > 0 or (j ->> 'payable')::numeric < 0 then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('profileId', r.profile_id, 'name', r.full_name,
        'blockers', case when (j ->> 'payable')::numeric < 0 then (j -> 'blockers') || '["NEGATIVE_PAYABLE"]'::jsonb else j -> 'blockers' end));
      continue;
    end if;
    insert into public.payroll_records (profile_id, month, department_id, attendance_salary, figures, finalised_by)
    values (r.profile_id, v_month, private.base_department(r.department_id), r.attendance_salary, r.figures, me) returning id into v_id;
    insert into public.salary_daily_ledger (profile_id, day, payroll_id, entry)
    select r.profile_id, d.day, v_id, private.payroll_day_json(d, true) from private.payroll_days(v_month, private.payroll_month_end(v_month), array[r.profile_id]) d;
    perform private.wallet_notify(r.profile_id, 'WALLET_SALARY_FINALISED', 'Your salary statement is ready', format('The statement for %s is in your Salary Wallet.', to_char(v_month, 'FMMonth YYYY')),
      'wallet', v_id, 'SALARY_FINALISED:' || v_id);
    v_done := v_done + 1;
  end loop;
  if v_done > 0 then
    perform private.write_audit('PAYROLL_FINALISED', 'payroll', null, null, null, jsonb_build_object('month', v_month, 'employees', v_done));
  end if;
  return jsonb_build_object('month', v_month, 'finalised', v_done, 'skipped', v_skipped);
end $$;

create or replace function public.payroll_adjustment_create(p_profile uuid, p_month date, p_category text, p_amount numeric, p_description text, p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_accounts();
  v_month date := private.payroll_month(p_month);
begin
  if p_profile = me then raise exception 'FORBIDDEN: Nobody adjusts their own salary.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile and p.role <> 'SUPER_ADMIN') then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002'; end if;
  if p_month is null or p_category is null or p_category not in ('STATUTORY', 'ALLOWANCE', 'RECOVERY', 'CORRECTION', 'OTHER') then raise exception 'VALIDATION_ERROR: Choose the month and the kind of adjustment.' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount = 0 or p_amount <> round(p_amount, 2) or abs(p_amount) > 99999999 then raise exception 'VALIDATION_ERROR: Enter the amount (minus for a deduction, at most 2 decimals).' using errcode = 'P0001'; end if;
  if p_description is null or length(btrim(p_description)) not between 5 and 300 then raise exception 'VALIDATION_ERROR: Say what the adjustment is for (5 to 300 characters).' using errcode = 'P0001'; end if;
  if p_request is null then raise exception 'VALIDATION_ERROR: The request id is missing.' using errcode = 'P0001'; end if;
  perform private.payroll_lock(p_profile);
  if not exists (select 1 from public.payroll_adjustments where request_id = p_request) then
    if exists (select 1 from public.payroll_records r join public.payroll_payments y on y.payroll_id = r.id and y.voided_at is null where r.profile_id = p_profile and r.month = v_month) then
      raise exception 'CONFLICT: That month is already paid. Put the adjustment in the next month.' using errcode = 'P0001';
    end if;
    insert into public.payroll_adjustments (profile_id, month, category, amount, description, request_id, created_by)
    values (p_profile, v_month, p_category, p_amount, btrim(p_description), p_request, me);
    perform private.write_audit('PAYROLL_ADJUSTMENT_CREATED', 'profile', p_profile, null, null, jsonb_build_object('month', v_month, 'category', p_category));
  end if;
  return public.payroll_employee_month(p_profile, v_month);
end $$;

create or replace function public.payroll_adjustment_decide(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_accounts();
  a public.payroll_adjustments;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  f public.payroll_records;
begin
  select * into a from public.payroll_adjustments where id = p_id;
  if a.id is null then raise exception 'NOT_FOUND: Adjustment not found.' using errcode = 'P0002'; end if;
  perform private.payroll_lock(a.profile_id);
  select * into a from public.payroll_adjustments where id = p_id for update;
  if a.created_by = me or a.profile_id = me then raise exception 'FORBIDDEN: A different Accounts person approves the adjustment.' using errcode = '42501'; end if;
  if a.status <> 'PENDING' then raise exception 'CONFLICT: This adjustment was already %.', lower(a.status) using errcode = 'P0001'; end if;
  if p_approve is null or (not p_approve and (v_note is null or length(v_note) < 3)) then raise exception 'VALIDATION_ERROR: Give the reason for rejecting.' using errcode = 'P0001'; end if;
  if length(v_note) > 500 then raise exception 'VALIDATION_ERROR: Keep the note under 500 characters.' using errcode = 'P0001'; end if;
  if p_approve then
    select * into f from public.payroll_records where profile_id = a.profile_id and month = a.month;
    if exists (select 1 from public.payroll_payments y where y.payroll_id = f.id and y.voided_at is null) then
      raise exception 'CONFLICT: That month is already paid. Reject this and put it in the next month.' using errcode = 'P0001';
    end if;
    if f.id is not null and f.attendance_salary + private.payroll_adjusted(a.profile_id, a.month) + a.amount < 0 then
      raise exception 'CONFLICT: This would make the payable salary negative.' using errcode = 'P0001';
    end if;
  end if;
  update public.payroll_adjustments set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_by = me, decided_at = now(), decision_note = v_note where id = a.id;
  perform private.write_audit(case when p_approve then 'PAYROLL_ADJUSTMENT_APPROVED' else 'PAYROLL_ADJUSTMENT_REJECTED' end, 'profile', a.profile_id, null, null, jsonb_build_object('month', a.month, 'category', a.category));
  return public.payroll_employee_month(a.profile_id, a.month);
end $$;

-- "Paid" is a record of a payment made outside the CRM: nothing here moves money
create or replace function public.payroll_payment_record(p_payroll uuid, p_paid_on date, p_method text, p_reference text, p_note text, p_expected numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_accounts();
  f public.payroll_records;
  v_amount numeric;
  v_id uuid;
begin
  if not (select enabled from public.payroll_settings where id) then raise exception 'CONFLICT: Payroll is not switched on.' using errcode = 'P0001'; end if;
  select * into f from public.payroll_records where id = p_payroll;
  if f.id is null then raise exception 'NOT_FOUND: Finalised payroll not found.' using errcode = 'P0002'; end if;
  if f.profile_id = me then raise exception 'FORBIDDEN: Nobody records their own salary payment.' using errcode = '42501'; end if;
  if p_paid_on is null or p_paid_on > private.office_today() or p_paid_on < f.month then raise exception 'VALIDATION_ERROR: Enter the payment date (not in the future).' using errcode = 'P0001'; end if;
  if p_method is null or p_method not in ('BANK_TRANSFER', 'UPI', 'CHEQUE', 'CASH', 'OTHER') then raise exception 'VALIDATION_ERROR: Choose how it was paid.' using errcode = 'P0001'; end if;
  if length(coalesce(p_reference, '')) > 120 or length(coalesce(p_note, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the reference under 120 and the note under 500 characters.' using errcode = 'P0001'; end if;
  perform private.payroll_lock(f.profile_id);
  if exists (select 1 from public.payroll_payments y where y.payroll_id = f.id and y.voided_at is null) then raise exception 'CONFLICT: This salary is already recorded as paid.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.payroll_adjustments a where a.profile_id = f.profile_id and a.month = f.month and a.status = 'PENDING') then
    raise exception 'CONFLICT: An adjustment is waiting for approval. Decide it first.' using errcode = 'P0001';
  end if;
  v_amount := f.attendance_salary + private.payroll_adjusted(f.profile_id, f.month);
  if p_expected is distinct from v_amount then raise exception 'CONFLICT: The payable amount changed. Reload and check it.' using errcode = 'P0001'; end if;
  insert into public.payroll_payments (payroll_id, amount, paid_on, method, reference, note, recorded_by)
  values (f.id, v_amount, p_paid_on, p_method, nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), me) returning id into v_id;
  perform private.write_audit('SALARY_PAYMENT_RECORDED', 'profile', f.profile_id, f.department_id, null, jsonb_build_object('month', f.month, 'method', p_method));
  perform private.wallet_notify(f.profile_id, 'WALLET_SALARY_PAID', 'Your salary was paid', format('Accounts recorded your salary for %s as paid.', to_char(f.month, 'FMMonth YYYY')), 'wallet', f.id, 'SALARY_PAID:' || v_id);
  return public.payroll_employee_month(f.profile_id, f.month);
end $$;

create or replace function public.payroll_payment_void(p_payroll uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_accounts();
  f public.payroll_records;
begin
  if not private.is_accounts_manager() then raise exception 'FORBIDDEN: The Accounts Head, a Team Lead or the Super Admin corrects a recorded payment.' using errcode = '42501'; end if;
  select * into f from public.payroll_records where id = p_payroll;
  if f.id is null then raise exception 'NOT_FOUND: Finalised payroll not found.' using errcode = 'P0002'; end if;
  if f.profile_id = me then raise exception 'FORBIDDEN: Nobody changes their own salary payment.' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 500 then raise exception 'VALIDATION_ERROR: Give the reason.' using errcode = 'P0001'; end if;
  perform private.payroll_lock(f.profile_id);
  update public.payroll_payments set voided_at = now(), voided_by = me, void_reason = btrim(p_reason) where payroll_id = f.id and voided_at is null;
  if not found then raise exception 'CONFLICT: No payment is recorded.' using errcode = 'P0001'; end if;
  perform private.write_audit('SALARY_PAYMENT_VOIDED', 'profile', f.profile_id, f.department_id, null, jsonb_build_object('month', f.month, 'reason', btrim(p_reason)));
  return public.payroll_employee_month(f.profile_id, f.month);
end $$;

-- The Super Admin's history: the last months' finalised payroll (the chosen month itself is payroll_report)
create or replace function public.payroll_history(p_months integer default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_super_admin() then raise exception 'FORBIDDEN: The payroll overview is for the Super Admin.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.month desc) from (
    select r.month, count(*) as employees, sum(r.attendance_salary + private.payroll_adjusted(r.profile_id, r.month)) as payable,
           coalesce(sum((select y.amount from public.payroll_payments y where y.payroll_id = r.id and y.voided_at is null)), 0) as paid,
           sum((r.figures #>> '{deductions,total}')::numeric) as deductions
      from public.payroll_records r group by r.month order by r.month desc limit least(36, greatest(1, coalesce(p_months, 12)))) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- 7. HR: verification (never an amount)
-- ---------------------------------------------------------------------------
create or replace function private.payroll_hr_json(r record, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return (
  select private.payroll_person_json(r.profile_id)
    || (r.figures - array['monthlySalary', 'salaryRevised', 'perDay', 'halfDay', 'eligibleSalary', 'attendanceSalary', 'earnedToDate', 'pendingAmount', 'deductions'])
    || jsonb_build_object('finalised', f.id is not null, 'verified', v.fingerprint is not null and (f.id is not null or v.fingerprint = r.fingerprint),
         'verificationOutdated', f.id is null and v.fingerprint is not null and v.fingerprint <> r.fingerprint, 'verifiedAt', v.verified_at,
         'verifiedBy', (select q.full_name from public.profiles q where q.id = v.verified_by), 'self', r.profile_id = auth.uid(),
         'blockers', case when f.id is not null then '[]'::jsonb else to_jsonb(array_remove(r.blockers, 'SALARY_NOT_SET')) end,
         'paidLeave', (select jsonb_build_object('available', b -> 'available', 'used', b -> 'usedThisMonth', 'credited', b -> 'creditedThisMonth') from (select private.paid_leave_balance_json(r.profile_id) as b) z))
    from (select 1) one left join public.payroll_records f on f.profile_id = r.profile_id and f.month = p_month
    left join public.payroll_verifications v on v.profile_id = r.profile_id and v.month = p_month);
end $$;
revoke all on function private.payroll_hr_json(record, date) from public, anon, authenticated;

create or replace function public.payroll_hr_month(p_month date default null, p_department uuid default null, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := private.payroll_month(p_month);
begin
  perform private.payroll_require_hr();
  return jsonb_build_object('month', v_month, 'settings', private.payroll_settings_json(),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d where d.facet_of is null), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(private.payroll_hr_json(r, v_month) order by p.full_name)
      from private.payroll_month_rows(v_month, private.payroll_people(v_month, p_department, p_search)) r join public.profiles p on p.id = r.profile_id), '[]'::jsonb));
end $$;

create or replace function public.payroll_hr_employee(p_profile uuid, p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := private.payroll_month(p_month);
  r record;
begin
  perform private.payroll_require_hr();
  select * into r from private.payroll_month_rows(v_month, array(select p.id from public.profiles p where p.id = p_profile and p.role <> 'SUPER_ADMIN'));
  if r.profile_id is null then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002'; end if;
  return private.payroll_hr_json(r, v_month) || jsonb_build_object('month', v_month, 'sandwichEnabled', (select sandwich_enabled from public.payroll_settings where id),
    'days', private.payroll_days_json(p_profile, v_month, private.payroll_month_end(v_month), false));
end $$;

create or replace function public.payroll_day_review(p_profile uuid, p_day date, p_classification text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_hr(p_profile);
  d record;
begin
  if p_day is null or p_day > private.office_today() then raise exception 'VALIDATION_ERROR: Choose a day up to today.' using errcode = 'P0001'; end if;
  if p_classification is null or p_classification not in ('FULL_DAY', 'HALF_DAY', 'UNPAID_ABSENCE', 'STATUTORY_LEAVE') then raise exception 'VALIDATION_ERROR: Choose how the day counts.' using errcode = 'P0001'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 500 then raise exception 'VALIDATION_ERROR: Give the reason (5 to 500 characters).' using errcode = 'P0001'; end if;
  perform private.payroll_lock(p_profile);
  perform private.payroll_require_open(p_profile, p_day);
  select * into d from private.payroll_day_class(p_day, p_day, array[p_profile]);
  if d.is_off or d.status in ('NOT_JOINED', 'NOT_EMPLOYED') then raise exception 'CONFLICT: That is not a working day of this employee.' using errcode = 'P0001'; end if;
  if d.status = 'IN_PROGRESS' or (p_day = private.office_today() and d.punch_in_at is null) then raise exception 'CONFLICT: The day is still running.' using errcode = 'P0001'; end if;
  -- an approved paid leave was taken off the balance: HR gives it back there first, so the day is never counted twice
  if d.leave_paid > 0 then raise exception 'CONFLICT: The day is approved paid leave.' using errcode = 'P0001'; end if;
  update public.payroll_day_reviews set replaced_at = now() where profile_id = p_profile and day = p_day and replaced_at is null;
  insert into public.payroll_day_reviews (profile_id, day, classification, reason, punch_in_at, punch_out_at, reviewed_by)
  values (p_profile, p_day, p_classification, btrim(p_reason), d.punch_in_at, d.punch_out_at, me);
  perform private.write_audit('PAYROLL_DAY_REVIEWED', 'profile', p_profile, null, null, jsonb_build_object('day', p_day, 'before', d.status, 'classification', p_classification, 'reason', btrim(p_reason)));
  return public.payroll_hr_employee(p_profile, p_day);
end $$;

-- HR corrects the punches themselves (the employee's own request keeps its flow in Attendance > Corrections). The old punches stay in attendance_events.
create or replace function public.payroll_attendance_correct(p_profile uuid, p_day date, p_in time, p_out time, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_hr(p_profile);
  v_in timestamptz := (p_day + p_in) at time zone 'Asia/Kolkata';
  v_out timestamptz := (p_day + p_out) at time zone 'Asia/Kolkata';
  o public.attendance_records;
begin
  if p_day is null or p_day > private.office_today() or p_in is null then raise exception 'VALIDATION_ERROR: Enter the day and the Punch In.' using errcode = 'P0001'; end if;
  if p_out is null and p_day < private.office_today() then raise exception 'VALIDATION_ERROR: Enter the Punch Out.' using errcode = 'P0001'; end if;
  if p_out <= p_in then raise exception 'VALIDATION_ERROR: The Punch Out is after the Punch In.' using errcode = 'P0001'; end if;
  if v_in > now() or v_out > now() then raise exception 'VALIDATION_ERROR: The corrected time cannot be in the future.' using errcode = 'P0001'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 400 then raise exception 'VALIDATION_ERROR: Give the reason (5 to 400 characters).' using errcode = 'P0001'; end if;
  perform private.payroll_lock(p_profile);
  perform private.payroll_require_open(p_profile, p_day);
  perform pg_advisory_xact_lock(hashtext('attendance:' || p_profile::text));
  if exists (select 1 from public.attendance_correction_requests q where q.profile_id = p_profile and q.attendance_date = p_day and q.status = 'PENDING') then
    raise exception 'CONFLICT: The employee asked for a correction of this day. Decide it under Attendance first.' using errcode = 'P0001';
  end if;
  select * into o from public.attendance_records where profile_id = p_profile and attendance_date = p_day for update;
  if o.punch_in_at is distinct from v_in then
    insert into public.attendance_events (profile_id, attendance_date, kind, occurred_at, location_status, recorded_by, note)
    values (p_profile, p_day, 'PUNCH_IN', v_in, 'UNAVAILABLE', me, 'HR payroll correction: ' || btrim(p_reason));
  end if;
  if v_out is not null and o.punch_out_at is distinct from v_out then
    insert into public.attendance_events (profile_id, attendance_date, kind, occurred_at, location_status, recorded_by, note)
    values (p_profile, p_day, 'PUNCH_OUT', v_out, 'UNAVAILABLE', me, 'HR payroll correction: ' || btrim(p_reason));
  end if;
  insert into public.attendance_records (profile_id, attendance_date, punch_in_at, punch_out_at) values (p_profile, p_day, v_in, v_out)
  on conflict (profile_id, attendance_date) do update set punch_in_at = excluded.punch_in_at, punch_out_at = coalesce(excluded.punch_out_at, public.attendance_records.punch_out_at), updated_at = now();
  if v_out is not null then
    update public.attendance_lunches set ended_at = greatest(started_at, v_out), ended_by = 'HR' where profile_id = p_profile and attendance_date = p_day and ended_at is null;
  end if;
  perform private.write_audit('ATTENDANCE_CORRECTED_FOR_PAYROLL', 'profile', p_profile, null, null,
    jsonb_build_object('day', p_day, 'before', jsonb_build_object('in', o.punch_in_at, 'out', o.punch_out_at), 'after', jsonb_build_object('in', v_in, 'out', v_out), 'reason', btrim(p_reason)));
  perform private.notify(p_profile, 'ATTENDANCE_CORRECTION_DECIDED', 'HR corrected your attendance', to_char(p_day, 'DD Mon YYYY') || ': ' || btrim(p_reason), 'profile', p_profile);
  return public.payroll_hr_employee(p_profile, p_day);
end $$;

-- one decision for the whole run of off days between the two unpaid days
create or replace function public.payroll_sandwich_decide(p_profile uuid, p_day date, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_hr(p_profile);
  d record;
  v_from date;
  v_to date;
  x record;
begin
  if p_day is null or p_approve is null then raise exception 'VALIDATION_ERROR: Choose the day and the decision.' using errcode = 'P0001'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 500 then raise exception 'VALIDATION_ERROR: Give the reason (5 to 500 characters).' using errcode = 'P0001'; end if;
  if p_approve and not (select sandwich_enabled from public.payroll_settings where id) then
    raise exception 'CONFLICT: The sandwich policy is not switched on. The Super Admin switches it on after the legal check.' using errcode = 'P0001';
  end if;
  perform private.payroll_lock(p_profile);
  select * into d from private.payroll_days(p_day, p_day, array[p_profile]);
  if d.sandwich is null or d.sandwich = 'WAITING' then raise exception 'CONFLICT: There is no unpaid leave on both sides of that day.' using errcode = 'P0001'; end if;
  v_from := p_day; v_to := p_day;
  for x in select c.day, c.is_off from private.payroll_day_class(p_day - 15, p_day + 15, array[p_profile]) c order by c.day desc loop
    continue when x.day > p_day; exit when not x.is_off; v_from := x.day;
  end loop;
  for x in select c.day, c.is_off from private.payroll_day_class(p_day - 15, p_day + 15, array[p_profile]) c order by c.day loop
    continue when x.day < p_day; exit when not x.is_off; v_to := x.day;
  end loop;
  perform private.payroll_require_open(p_profile, v_from);
  perform private.payroll_require_open(p_profile, v_to);
  insert into public.payroll_sandwich_reviews (profile_id, day, approved, reason, decided_by)
  select p_profile, g::date, p_approve, btrim(p_reason), me from generate_series(v_from, v_to, interval '1 day') g
  on conflict (profile_id, day) do update set approved = excluded.approved, reason = excluded.reason, decided_by = excluded.decided_by, decided_at = now();
  perform private.write_audit('SANDWICH_LEAVE_DECIDED', 'profile', p_profile, null, null, jsonb_build_object('from', v_from, 'to', v_to, 'approved', p_approve, 'reason', btrim(p_reason)));
  return public.payroll_hr_employee(p_profile, p_day);
end $$;

create or replace function public.payroll_last_day_set(p_profile uuid, p_day date, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_hr(p_profile);
  v_old date;
begin
  if p_reason is null or length(btrim(p_reason)) not between 3 and 500 then raise exception 'VALIDATION_ERROR: Give the reason.' using errcode = 'P0001'; end if;
  perform private.payroll_lock(p_profile);
  select last_working_day into v_old from public.payroll_employment_ends where profile_id = p_profile;
  if exists (select 1 from public.payroll_records r where r.profile_id = p_profile and private.payroll_month_end(r.month) >= least(coalesce(p_day, v_old), coalesce(v_old, p_day))) then
    raise exception 'CONFLICT: Payroll is already finalised for that month. Accounts records an adjustment instead.' using errcode = 'P0001';
  end if;
  if p_day is null then delete from public.payroll_employment_ends where profile_id = p_profile;
  else
    insert into public.payroll_employment_ends (profile_id, last_working_day, reason, set_by) values (p_profile, p_day, btrim(p_reason), me)
    on conflict (profile_id) do update set last_working_day = excluded.last_working_day, reason = excluded.reason, set_by = excluded.set_by, set_at = now();
  end if;
  perform private.write_audit('LAST_WORKING_DAY_SET', 'profile', p_profile, null, null, jsonb_build_object('before', v_old, 'after', p_day, 'reason', btrim(p_reason)));
  return public.payroll_hr_employee(p_profile, null);
end $$;

create or replace function public.payroll_attendance_verify(p_month date, p_profiles uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.payroll_require_hr();
  v_month date := private.payroll_month(p_month);
  r record;
  v_block text[];
  v_done integer := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if coalesce(cardinality(p_profiles), 0) = 0 or cardinality(p_profiles) > 1000 then raise exception 'VALIDATION_ERROR: Choose the employees.' using errcode = 'P0001'; end if;
  for r in select m.*, p.full_name from private.payroll_month_rows(v_month, array(select p.id from public.profiles p where p.id = any (p_profiles) and p.role <> 'SUPER_ADMIN')) m
             join public.profiles p on p.id = m.profile_id order by m.profile_id loop
    continue when exists (select 1 from public.payroll_records f where f.profile_id = r.profile_id and f.month = v_month);
    v_block := array_remove(r.blockers, 'SALARY_NOT_SET') || case when r.profile_id = me then array['OWN_ATTENDANCE'] else '{}'::text[] end;
    if cardinality(v_block) > 0 then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('profileId', r.profile_id, 'name', r.full_name, 'blockers', to_jsonb(v_block)));
      continue;
    end if;
    insert into public.payroll_verifications (profile_id, month, fingerprint, verified_by) values (r.profile_id, v_month, r.fingerprint, me)
    on conflict (profile_id, month) do update set fingerprint = excluded.fingerprint, verified_by = excluded.verified_by, verified_at = now();
    v_done := v_done + 1;
  end loop;
  if v_done > 0 then perform private.write_audit('PAYROLL_ATTENDANCE_VERIFIED', 'payroll', null, null, null, jsonb_build_object('month', v_month, 'employees', v_done)); end if;
  return jsonb_build_object('month', v_month, 'verified', v_done, 'skipped', v_skipped);
end $$;

-- ---------------------------------------------------------------------------
-- 8. The employee's Salary Wallet: no employee id anywhere, and behind the Wallet PIN
-- ---------------------------------------------------------------------------
-- The Wallet around it could not open: these three were marked stable, PostgREST runs a stable function in a read-only transaction, and private.wallet_me()
-- renews the unlock ("cannot execute UPDATE in a read-only transaction"). Only the marking changes, not what they do.
alter function public.wallet_summary() volatile;
alter function public.wallet_transactions(date, date, text, integer, integer) volatile;
alter function public.wallet_monthly(integer) volatile;

create or replace function public.my_salary_wallet(p_month date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.wallet_me();
  s public.payroll_settings;
  v_month date := private.payroll_month(p_month);
  r record;
begin
  select * into s from public.payroll_settings where id;
  if me.role = 'SUPER_ADMIN' or not s.enabled then return jsonb_build_object('active', false); end if;
  v_month := greatest(v_month, s.start_month);
  if s.start_month > private.office_today() then return jsonb_build_object('active', false); end if;
  if v_month > private.payroll_month(null) then raise exception 'VALIDATION_ERROR: Choose a month up to this one.' using errcode = 'P0001'; end if;
  select * into r from private.payroll_month_rows(v_month, array[me.id]);
  return jsonb_build_object('active', true, 'startMonth', s.start_month, 'person', private.payroll_person_json(me.id),
    'statement', private.payroll_statement(me.id, v_month, r) - 'changedAfterFinal' - 'blockers' - 'verificationOutdated',
    'days', private.payroll_days_json(me.id, v_month, private.payroll_month_end(v_month), true),
    'adjustmentItems', coalesce((select jsonb_agg(jsonb_build_object('category', a.category, 'amount', a.amount, 'description', a.description) order by a.created_at)
                          from public.payroll_adjustments a where a.profile_id = me.id and a.month = v_month and a.status = 'APPROVED'), '[]'::jsonb),
    'paidLeave', private.paid_leave_balance_json(me.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('month', f.month, 'payable', f.attendance_salary + private.payroll_adjusted(f.profile_id, f.month),
                  'paidOn', (select y.paid_on from public.payroll_payments y where y.payroll_id = f.id and y.voided_at is null)) order by f.month desc)
                from public.payroll_records f where f.profile_id = me.id), '[]'::jsonb));
end $$;

create or replace function public.my_salary_days(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.wallet_me();
  s public.payroll_settings;
begin
  select * into s from public.payroll_settings where id;
  if me.role = 'SUPER_ADMIN' or not s.enabled then return '[]'::jsonb; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 184 then raise exception 'VALIDATION_ERROR: Choose a range of at most six months.' using errcode = 'P0001'; end if;
  if greatest(p_from, s.start_month) > p_to then return '[]'::jsonb; end if;
  return private.payroll_days_json(me.id, greatest(p_from, s.start_month), least(p_to, private.payroll_month_end(private.office_today())), true);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'payroll\_%' or p.proname in ('my_salary_wallet', 'my_salary_days')) loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

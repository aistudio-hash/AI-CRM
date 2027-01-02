-- =============================================================================
-- Additional paid leave by the calendar month (docs/SALARY_PAYROLL.md "Monthly paid leave").
-- Run after 20270719000100. Safe to run twice; nothing is deleted and no existing ledger entry is changed.
--
-- The approved company rule: a confirmed employee has 2 additional paid leaves each calendar month, given in full at once (also in the month of the
-- confirmation), and what is not used expires at the month's end. Until now unused days carried forward (20261231000200).
--
-- This is a SWITCH, off by default (paid_leave_settings.expire_at_month_end, set by paid_leave_expiry_set): while it is off, paid leave works exactly as before.
-- When it is on, from the month chosen (never an earlier one):
--  * a person is eligible from the LATER of HR's approved confirmation date and six months after joining; no record of HR confirming = not eligible;
--  * the month's credit is given on the 1st (or the moment HR's confirmation is approved), whatever credit_day and partial_month_rule say;
--  * a leave counts in the month it is TAKEN (not the month it is approved); a paid request stays inside one calendar month;
--  * a past month's unused days are written off with a MONTHLY_EXPIRY entry. Days a waiting request still needs are kept until it is decided;
--  * balances from before that month, and opening balances, are the PROTECTED pool: they never expire here (statutory or earlier entitlements).
-- Going back: paid_leave_expiry_set(false, null). Entries already written stay.
-- =============================================================================

alter table public.paid_leave_settings add column if not exists expire_at_month_end boolean not null default false;
alter table public.paid_leave_settings add column if not exists expiry_from_month date;
alter table public.paid_leave_ledger add column if not exists pool text;
alter table public.leave_requests add column if not exists paid_pool text;
do $$ begin
  alter table public.paid_leave_ledger drop constraint if exists paid_leave_ledger_pool_check;
  alter table public.paid_leave_ledger add constraint paid_leave_ledger_pool_check check (pool is null or pool in ('COMPANY', 'PROTECTED'));
  alter table public.leave_requests drop constraint if exists leave_requests_paid_pool_check;
  alter table public.leave_requests add constraint leave_requests_paid_pool_check check (paid_pool is null or paid_pool in ('COMPANY', 'PROTECTED'));
  alter table public.paid_leave_ledger drop constraint if exists paid_leave_ledger_entry_type_check;
  alter table public.paid_leave_ledger add constraint paid_leave_ledger_entry_type_check
    check (entry_type in ('MONTHLY_CREDIT', 'LEAVE_DEBIT', 'LEAVE_REVERSAL', 'OPENING_BALANCE', 'CORRECTION', 'MONTHLY_EXPIRY'));
  alter table public.paid_leave_ledger drop constraint if exists paid_leave_ledger_check;
  alter table public.paid_leave_ledger add constraint paid_leave_ledger_check
    check ((entry_type = 'MONTHLY_CREDIT' and days > 0) or (entry_type in ('LEAVE_DEBIT', 'MONTHLY_EXPIRY') and days < 0) or (entry_type = 'LEAVE_REVERSAL' and days > 0)
           or entry_type in ('OPENING_BALANCE', 'CORRECTION'));
end $$;

-- ---------------------------------------------------------------------------
-- The two pools
-- ---------------------------------------------------------------------------
create or replace function private.paid_leave_expires()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled and s.expire_at_month_end and s.expiry_from_month is not null from public.paid_leave_settings s where s.id), false)
$$;
create or replace function private.paid_leave_pool(l public.paid_leave_ledger)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(l.pool, case when l.entry_type = 'OPENING_BALANCE' or l.entry_month < (select s.expiry_from_month from public.paid_leave_settings s where s.id)
                               then 'PROTECTED' else 'COMPANY' end)
$$;
-- days of paid requests still waiting, of one month of the company pool (p_month) or of the protected pool (p_month null)
create or replace function private.paid_leave_waiting(p_profile uuid, p_month date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(private.leave_request_days(r)), 0) from public.leave_requests r
   where r.employee_id = p_profile and r.paid and (r.status like 'PENDING%' or r.status = 'REVISION_REQUIRED')
     and case when p_month is null then r.paid_pool = 'PROTECTED'
              else r.paid_pool is distinct from 'PROTECTED' and date_trunc('month', r.start_date)::date = p_month end
$$;
create or replace function private.paid_leave_pool_sum(p_profile uuid, p_month date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.days), 0) from public.paid_leave_ledger l
   where l.profile_id = p_profile
     and case when p_month is null then private.paid_leave_pool(l) = 'PROTECTED' else private.paid_leave_pool(l) = 'COMPANY' and l.entry_month = p_month end
$$;
revoke all on function private.paid_leave_expires(), private.paid_leave_pool(public.paid_leave_ledger), private.paid_leave_waiting(uuid, date),
  private.paid_leave_pool_sum(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Eligibility, credit and expiry
-- ---------------------------------------------------------------------------
-- the day additional paid leave starts: HR's approved effective date, never before six months of service
create or replace function private.paid_leave_eligible_from(p_profile uuid)
returns date language sql stable security definer set search_path = '' as $$
  select greatest(pc.effective_date, (pc.joining_date + interval '6 months')::date) from public.hr_probation_cycles pc
   where pc.profile_id = p_profile and pc.cycle_type = 'PROBATION' and pc.status = 'APPROVED' and pc.effective_date is not null
   order by pc.approved_at desc nulls last, pc.updated_at desc limit 1
$$;
revoke all on function private.paid_leave_eligible_from(uuid) from public, anon, authenticated;

create or replace function private.paid_leave_first_month(p_profile uuid)
returns date language sql stable security definer set search_path = '' as $$
  with s as (select * from public.paid_leave_settings where id),
       c as (select pc.effective_date from public.hr_probation_cycles pc
              where pc.profile_id = p_profile and pc.status = 'APPROVED' and pc.effective_date is not null
              order by pc.approved_at desc nulls last, pc.updated_at desc limit 1)
  select greatest(
           case when private.paid_leave_expires() then date_trunc('month', private.paid_leave_eligible_from(p_profile))::date
                when s.partial_month_rule = 'EFFECTIVE_MONTH' or c.effective_date = date_trunc('month', c.effective_date)::date
                then date_trunc('month', c.effective_date)::date
                else (date_trunc('month', c.effective_date) + interval '1 month')::date end,
           coalesce(s.accrual_start_month, '-infinity'::date))
    from s, c
   where s.enabled and s.accrual_start_month is not null
     and (not private.paid_leave_expires() or private.paid_leave_eligible_from(p_profile) is not null)
     and exists (select 1 from public.profiles p where p.id = p_profile and p.status = 'ACTIVE')
$$;

-- writes off what is left of the finished months. Under the same lock as a request, and it only ever writes the remainder, so a second run adds nothing.
create or replace function private.paid_leave_expire(p_profile uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m date;
  v_left numeric;
  v_n integer := 0;
begin
  if not private.paid_leave_expires() then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('paid_leave:' || p_profile::text, 0));
  for m in select distinct l.entry_month from public.paid_leave_ledger l
            where l.profile_id = p_profile and l.entry_month < private.ist_month()
              and l.entry_month >= (select s.expiry_from_month from public.paid_leave_settings s where s.id) loop
    v_left := private.paid_leave_pool_sum(p_profile, m) - private.paid_leave_waiting(p_profile, m);
    if v_left > 0 then
      insert into public.paid_leave_ledger (profile_id, entry_type, days, entry_month, note, pool)
      values (p_profile, 'MONTHLY_EXPIRY', -v_left, m, 'Unused paid leave of the month expired (no carry forward)', 'COMPANY');
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;
revoke all on function private.paid_leave_expire(uuid) from public, anon, authenticated;

create or replace function private.paid_leave_accrue(p_profile uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.paid_leave_settings;
  v_first date := private.paid_leave_first_month(p_profile);
  v_today date := private.hr_today();
  v_expires boolean := private.paid_leave_expires();
  v_last date;
  v_n integer := 0;
begin
  if v_first is not null then
    select * into s from public.paid_leave_settings where id;
    v_last := date_trunc('month', v_today)::date;
    if not v_expires and extract(day from v_today) < s.credit_day then v_last := (v_last - interval '1 month')::date; end if;
    if v_last >= v_first then
      insert into public.paid_leave_ledger (profile_id, entry_type, days, entry_month, note)
      select p_profile, 'MONTHLY_CREDIT', s.monthly_days, m::date, 'Monthly paid leave'
        from generate_series(v_first, v_last, interval '1 month') m
      on conflict (profile_id, entry_month) where entry_type = 'MONTHLY_CREDIT' do nothing;
      get diagnostics v_n = row_count;
    end if;
  end if;
  if v_expires then perform private.paid_leave_expire(p_profile); end if;
  return v_n;
end $$;

create or replace function private.paid_leave_accrue_all()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_total integer := 0;
begin
  if not coalesce((select enabled from public.paid_leave_settings where id), false) then return 0; end if;
  for r in select distinct pc.profile_id from public.hr_probation_cycles pc join public.profiles p on p.id = pc.profile_id
            where pc.status = 'APPROVED' and p.status = 'ACTIVE' loop
    v_total := v_total + private.paid_leave_accrue(r.profile_id);
  end loop;
  return v_total;
end $$;

-- HR's confirmation approved: the month's leaves are there at once (nothing waits for the nightly run)
create or replace function private.tg_confirmation_paid_leave()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.profile_id is not null and new.status = 'APPROVED' and (tg_op = 'INSERT' or old.status is distinct from new.status or old.effective_date is distinct from new.effective_date)
     and private.paid_leave_expires() then
    perform private.paid_leave_accrue(new.profile_id);
  end if;
  return new;
end $$;
revoke all on function private.tg_confirmation_paid_leave() from public, anon, authenticated;
drop trigger if exists hr_probation_cycles_paid_leave on public.hr_probation_cycles;
create trigger hr_probation_cycles_paid_leave after insert or update of status, effective_date on public.hr_probation_cycles
  for each row execute function private.tg_confirmation_paid_leave();

-- ---------------------------------------------------------------------------
-- The balance, the request and the deduction
-- ---------------------------------------------------------------------------
-- what a person may still use of one month: that month's entries (a later month counts its coming credit) without the days waiting for approval
create or replace function private.paid_leave_month_available(p_profile uuid, p_month date)
returns numeric language sql stable security definer set search_path = '' as $$
  select private.paid_leave_pool_sum(p_profile, p_month) - private.paid_leave_waiting(p_profile, p_month)
       + case when p_month > private.ist_month() and p_month >= private.paid_leave_first_month(p_profile)
              then (select s.monthly_days from public.paid_leave_settings s where s.id) else 0 end
$$;
revoke all on function private.paid_leave_month_available(uuid, date) from public, anon, authenticated;

create or replace function private.paid_leave_balance_json(p_profile uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with x as (select private.paid_leave_expires() as on, private.ist_month() as month),
       l as (select g.*, case when x.on then private.paid_leave_pool(g) end as the_pool from public.paid_leave_ledger g, x where g.profile_id = p_profile),
       pend as (select coalesce(sum(private.leave_request_days(r)), 0) as days, count(*) as n
                  from public.leave_requests r
                 where r.employee_id = p_profile and r.paid
                   and r.status in ('PENDING_TEAM_LEAD', 'PENDING_DEPARTMENT_HEAD', 'PENDING_OPERATIONS_HEAD', 'PENDING_HR', 'PENDING_SUPER_ADMIN', 'REVISION_REQUIRED')),
       allpend as (select count(*) as n from public.leave_requests r
                    where r.employee_id = p_profile and (r.status like 'PENDING%' or r.status = 'REVISION_REQUIRED')),
       -- monthly mode: this month's company pool, the protected pool, and what of each is reserved now
       mm as (select private.paid_leave_pool_sum(p_profile, x.month) as month_left, private.paid_leave_pool_sum(p_profile, null) as kept,
                     private.paid_leave_waiting(p_profile, x.month) + private.paid_leave_waiting(p_profile, null) as reserved from x where x.on)
  select jsonb_build_object(
    'employment', private.employment_status_of(p_profile),
    'policy', (select jsonb_build_object('enabled', s.enabled, 'monthlyDays', s.monthly_days, 'creditDay', s.credit_day,
                                         'partialMonthRule', s.partial_month_rule, 'accrualStartMonth', s.accrual_start_month,
                                         'expireAtMonthEnd', s.expire_at_month_end, 'expiryFromMonth', s.expiry_from_month)
                 from public.paid_leave_settings s where s.id),
    'eligibleFrom', case when x.on then private.paid_leave_eligible_from(p_profile) else private.paid_leave_first_month(p_profile) end,
    'month', x.month,
    'carriedForward', case when x.on then (select kept from mm) else coalesce((select sum(days) from l where l.entry_month < x.month), 0) end,
    'creditedThisMonth', coalesce((select sum(days) from l where l.entry_month = x.month and l.entry_type = 'MONTHLY_CREDIT'), 0),
    'usedThisMonth', coalesce((select -sum(days) from l where l.entry_month = x.month and l.entry_type in ('LEAVE_DEBIT', 'LEAVE_REVERSAL')), 0),
    'adjustedThisMonth', coalesce((select sum(days) from l where l.entry_month = x.month and l.entry_type in ('CORRECTION', 'OPENING_BALANCE')), 0),
    'expiredTotal', coalesce((select -sum(days) from l where l.entry_type = 'MONTHLY_EXPIRY'), 0),
    'totalCredited', coalesce((select sum(days) from l where entry_type in ('MONTHLY_CREDIT', 'OPENING_BALANCE')), 0),
    'totalUsed', coalesce((select -sum(days) from l where entry_type in ('LEAVE_DEBIT', 'LEAVE_REVERSAL')), 0),
    'balance', case when x.on then (select month_left + kept from mm) else coalesce((select sum(days) from l), 0) end,
    'pendingPaidDays', case when x.on then (select reserved from mm) else (select days from pend) end,
    'pendingPaidRequests', (select n from pend),
    'pendingRequests', (select n from allpend),
    'available', case when x.on then (select month_left + kept - reserved from mm) else coalesce((select sum(days) from l), 0) - (select days from pend) end)
    from x
$$;

create or replace function public.submit_paid_leave_request(p_leave_type text, p_start date, p_end date, p_half_day_shift text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_row jsonb;
  r public.leave_requests;
  b jsonb;
  v_days numeric;
  v_expires boolean := private.paid_leave_expires();
  v_month date := date_trunc('month', p_start)::date;
  v_from date;
  v_left numeric;
  v_kept numeric;
  v_pool text;
begin
  if me is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('paid_leave:' || me::text, 0));
  if private.paid_leave_first_month(me) is null and not exists (select 1 from public.paid_leave_ledger where profile_id = me) then
    raise exception 'VALIDATION_ERROR: Paid leave starts after your confirmation as a full-time employee. You can apply for unpaid leave.' using errcode = 'P0001';
  end if;
  perform private.paid_leave_accrue(me);
  if v_expires and date_trunc('month', coalesce(p_end, p_start))::date <> v_month then
    raise exception 'VALIDATION_ERROR: Paid leave is counted month by month. Make one request for each month.' using errcode = 'P0001';
  end if;
  v_row := public.submit_leave_request(p_leave_type, p_start, p_end, p_half_day_shift, p_reason);
  select * into r from public.leave_requests where id = (v_row ->> 'id')::uuid for update;
  v_days := private.leave_request_days(r);
  b := private.paid_leave_balance_json(me);   -- the new request is not paid yet, so it is not in the pending sum
  if v_expires then
    v_from := private.paid_leave_eligible_from(me);
    v_left := case when p_start >= v_from then private.paid_leave_month_available(me, v_month) else 0 end;
    v_kept := private.paid_leave_pool_sum(me, null) - private.paid_leave_waiting(me, null);
    v_pool := case when v_days <= v_left then 'COMPANY' when v_days <= v_kept then 'PROTECTED' end;
    if v_pool is null then
      raise exception 'VALIDATION_ERROR: You have % paid leave day(s) available for %. Choose fewer days or apply for unpaid leave.',
        greatest(v_left, v_kept, 0), to_char(v_month, 'FMMonth YYYY') using errcode = 'P0001';
    end if;
  elsif v_days > (b ->> 'available')::numeric then
    raise exception 'VALIDATION_ERROR: You have % paid leave day(s) available (% waiting for approval). Choose fewer days or apply for unpaid leave.',
      (b ->> 'available'), (b ->> 'pendingPaidDays') using errcode = 'P0001';
  end if;
  update public.leave_requests set paid = true, paid_pool = v_pool where id = r.id returning * into r;
  perform private.write_audit('PAID_LEAVE_REQUESTED', 'leave_request', r.id, r.department_id, null, jsonb_build_object('days', v_days, 'availableBefore', b ->> 'available'));
  return private.leave_row(r);
end $$;

create or replace function private.tg_leave_requests_paid_ledger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_days numeric := private.leave_request_days(new);
  v_expires boolean := private.paid_leave_expires();
begin
  if tg_op = 'UPDATE' and old.paid and not new.paid and exists (select 1 from public.paid_leave_ledger where leave_request_id = old.id) then
    raise exception 'CONFLICT: A paid leave that was deducted cannot be turned into unpaid leave.' using errcode = 'P0001';
  end if;
  if not new.paid then return new; end if;
  if new.status = 'APPROVED' and (tg_op = 'INSERT' or old.status is distinct from 'APPROVED') then
    insert into public.paid_leave_ledger (profile_id, entry_type, days, entry_month, leave_request_id, note, created_by, pool)
    values (new.employee_id, 'LEAVE_DEBIT', -v_days, case when v_expires then date_trunc('month', new.start_date)::date else private.ist_month() end, new.id,
            format('Paid leave %s to %s', to_char(new.start_date, 'DD Mon YYYY'), to_char(new.end_date, 'DD Mon YYYY')), private.my_id(),
            case when v_expires then new.paid_pool end)
    on conflict (leave_request_id) where entry_type = 'LEAVE_DEBIT' do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'APPROVED' and new.status <> 'APPROVED'
        and exists (select 1 from public.paid_leave_ledger where leave_request_id = new.id and entry_type = 'LEAVE_DEBIT') then
    -- no workflow takes an approved leave back today; if one is added it must give the days back through an HR correction (audited),
    -- so a deducted request never silently changes state
    raise exception 'CONFLICT: This paid leave is approved and deducted. HR gives the days back with a correction.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- The switch (the people who set the paid leave policy). It never reaches back: only the current or a later month can be the first to expire.
-- ---------------------------------------------------------------------------
create or replace function public.paid_leave_expiry_set(p_on boolean, p_from_month date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.paid_leave_settings;
  a public.paid_leave_settings;
  v_from date := date_trunc('month', p_from_month)::date;
begin
  if not private.is_hr_leadership() then raise exception 'FORBIDDEN: Only HR leadership or the Super Admin sets the paid leave policy.' using errcode = '42501'; end if;
  if p_on is null then raise exception 'VALIDATION_ERROR: Choose on or off.' using errcode = 'P0001'; end if;
  select * into b from public.paid_leave_settings where id for update;
  if p_on and not (b.expire_at_month_end and b.expiry_from_month is not distinct from v_from) then
    if v_from is null then raise exception 'VALIDATION_ERROR: Choose the first month whose unused leave expires.' using errcode = 'P0001'; end if;
    if v_from < private.ist_month() then raise exception 'VALIDATION_ERROR: Choose this month or a later one: earlier balances are kept.' using errcode = 'P0001'; end if;
    if b.expire_at_month_end and b.expiry_from_month <= private.ist_month() then
      raise exception 'CONFLICT: Monthly expiry already started. It can be switched off, not moved.' using errcode = 'P0001';
    end if;
  end if;
  update public.paid_leave_settings set expire_at_month_end = p_on, expiry_from_month = case when p_on then v_from else expiry_from_month end,
         updated_by = private.my_id(), updated_at = now() where id returning * into a;
  perform private.write_audit('PAID_LEAVE_POLICY_SET', 'settings', null, null, null, jsonb_build_object('before', to_jsonb(b) - 'id', 'after', to_jsonb(a) - 'id'));
  return jsonb_build_object('enabled', a.enabled, 'monthlyDays', a.monthly_days, 'creditDay', a.credit_day, 'partialMonthRule', a.partial_month_rule,
    'accrualStartMonth', a.accrual_start_month, 'expireAtMonthEnd', a.expire_at_month_end, 'expiryFromMonth', a.expiry_from_month);
end $$;
revoke all on function public.paid_leave_expiry_set(boolean, date) from public, anon;
grant execute on function public.paid_leave_expiry_set(boolean, date) to authenticated;

notify pgrst, 'reload schema';

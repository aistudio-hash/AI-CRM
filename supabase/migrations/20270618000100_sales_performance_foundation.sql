-- =============================================================================
-- Sales performance evaluation, stage 1: the foundation (docs/SALES_PERFORMANCE_PLAN.md, docs/SALES_PERFORMANCE.md)
--
--  Needs 20270617000100_sales_demo_targets.sql. Safe to run twice. Nothing is deleted, no payment, invoice, incentive or lead is changed. Nothing a
--  user can see changes: this starts the recording the later stages calculate from.
--
--  1. TARGETS. sales_motivation_targets gets an optional weekly value, an optional department and two metrics (leads contacted, leads pitched). A
--     department's number wins over the role's, period by period. Every existing row and the existing settings screen keep their meaning, and the
--     motivation messages read the same number as the score will.
--  2. POLICY. sales_performance_policies: the weights of the six categories (together 100), the rating limits, the least part of the 100 points that must
--     apply for a rating. With dates, so a past period keeps the policy of its time.
--  3. PAYMENT CREDIT. sales_performance_credits: one row when Accounts verifies a payment of a sale, one negative row when it is reversed, on the day it is
--     reversed. The row holds the closer AND the lead's Telecaller, each with their role, department and team of that day: one row per payment, so a team
--     total can never count a sale twice. The closer is the person of private.business_ledger() (who submitted the sale to Accounts).
--  4. LEAD OWNERS. lead_owner_history: who a Sales lead was assigned to, and when.
--  The triggers never block the payment or the lead: a failure is written to the audit log (SP_ERROR) and private.sp_credits_sync() repairs it.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Targets
-- ---------------------------------------------------------------------------
alter table public.sales_motivation_targets add column if not exists weekly_value numeric(14, 2);
alter table public.sales_motivation_targets add column if not exists department_id uuid references public.departments (id) on delete cascade;
do $$
declare r record;
begin
  -- the two checks that listed the metrics and asked for a daily or a monthly value (their names were given by PostgreSQL)
  for r in select c.conname from pg_constraint c
            where c.conrelid = 'public.sales_motivation_targets'::regclass and c.contype = 'c'
              and (pg_get_constraintdef(c.oid) like '%CUSTOMER_MEETINGS%'
                or (pg_get_constraintdef(c.oid) like '%daily_value IS NOT NULL%' and pg_get_constraintdef(c.oid) like '%monthly_value IS NOT NULL%')) loop
    execute format('alter table public.sales_motivation_targets drop constraint %I', r.conname);
  end loop;
end $$;
alter table public.sales_motivation_targets drop constraint if exists sales_motivation_targets_weekly_check;
alter table public.sales_motivation_targets add constraint sales_motivation_targets_metric_check check (metric in ('CALLS', 'CONNECTED_CALLS', 'LEADS_GENERATED',
  'DEMOS_COMPLETED', 'CUSTOMER_MEETINGS', 'FOLLOW_UPS', 'QUOTATIONS', 'CONVERSIONS', 'REVENUE', 'LEADS_CONTACTED', 'LEADS_PITCHED'));
alter table public.sales_motivation_targets add constraint sales_motivation_targets_some_value check (daily_value is not null or weekly_value is not null or monthly_value is not null);
alter table public.sales_motivation_targets add constraint sales_motivation_targets_weekly_check check (weekly_value is null or weekly_value > 0);
-- one open target per role, metric and department (the same name as before: the first migration's "create ... if not exists" must not bring the old one back)
drop index if exists public.sales_motivation_targets_open_key;
create unique index if not exists sales_motivation_targets_open_key on public.sales_motivation_targets
  (sales_role, metric, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid)) where effective_to is null;
create index if not exists sales_motivation_targets_department_idx on public.sales_motivation_targets (department_id) where department_id is not null;

-- the number for the whole role: as before, a department's row is never read here
create or replace function private.sm_target(p_role text, p_metric text, p_day date, p_monthly boolean)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when p_monthly then t.monthly_value else t.daily_value end
    from public.sales_motivation_targets t
   where t.sales_role = p_role and t.metric = p_metric and t.department_id is null
     and t.effective_from <= p_day and (t.effective_to is null or t.effective_to >= p_day)
   order by t.effective_from desc limit 1
$$;
revoke all on function private.sm_target(text, text, date, boolean) from public, anon, authenticated;

-- one person's daily, weekly or monthly number: their department's, else the role's
create or replace function private.sp_target(p uuid, p_role text, p_metric text, p_day date, p_period text)
returns numeric language sql stable security definer set search_path = '' as $$
  select v from (
    select case p_period when 'DAY' then t.daily_value when 'WEEK' then t.weekly_value when 'MONTH' then t.monthly_value end as v,
           t.department_id is not null as own, t.effective_from
      from public.sales_motivation_targets t
     where t.sales_role = p_role and t.metric = p_metric and t.effective_from <= p_day and (t.effective_to is null or t.effective_to >= p_day)
       and (t.department_id is null or t.department_id = (select private.base_department(x.department_id) from public.profiles x where x.id = p))) y
   where v is not null order by own desc, effective_from desc limit 1
$$;
revoke all on function private.sp_target(uuid, text, text, date, text) from public, anon, authenticated;

-- The motivation messages and the score use one number: the four functions of the motivation system that read a role's target now ask for the person's.
-- (their latest text, 20270609000100 / 20270614000100 / 20270617000100; only the target lookup differs)
CREATE OR REPLACE FUNCTION private.sm_progress(p uuid, p_at timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.sm_role_of(p);
  v_day date := private.sm_day(p_at);
  v_from date := date_trunc('month', private.sm_day(p_at))::date;
  v_out jsonb := '[]'::jsonb;
  c record;
  f record;
  w record;
  v_target numeric;
begin
  if v_role is null then return v_out; end if;
  select * into w from private.sm_month_wins(p, v_from);
  if v_role = 'TELECALLER' then
    select * into c from private.sm_calls(p, v_day);
    v_target := (private.tc_target_for(p, v_day)).daily_calls;
    v_out := v_out || private.sm_item('CALLS', 'Calls made', 'TODAY', c.outgoing, v_target);
    v_out := v_out || private.sm_item('CONNECTED_CALLS', 'Successful calls', 'TODAY', c.successful, private.sp_target(p, v_role, 'CONNECTED_CALLS', v_day, 'DAY'));
    select * into f from private.sm_croc_follow_ups(p, v_day);
    v_out := v_out || private.sm_item('FOLLOW_UPS', 'Follow-ups done', 'TODAY', f.done, nullif(f.planned, 0));
    v_out := v_out || private.sm_item('LEADS_GENERATED', 'Qualified leads', 'TODAY',
      (select count(*) from public.ba_contacts b where b.telecaller_id = p and private.sm_day(b.created_at) = v_day), private.sp_target(p, v_role, 'LEADS_GENERATED', v_day, 'DAY'));
    v_out := v_out || private.sm_item('CONVERSIONS', 'Customers won', 'MONTH', w.wins, private.sp_target(p, v_role, 'CONVERSIONS', v_day, 'MONTH'));
  elsif v_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    v_out := v_out || private.sm_item('DEMOS_COMPLETED', 'Demos completed', 'TODAY', private.sm_demos(p, v_day), private.sm_demo_target_for(p, v_role, v_day));
    select * into f from private.sm_pitch_follow_ups(p, v_day);
    v_out := v_out || private.sm_item('FOLLOW_UPS', 'Follow-ups done', 'TODAY', f.done, nullif(f.planned, 0));
    v_out := v_out || private.sm_item('CONVERSIONS', 'Customers won', 'MONTH', w.wins, private.sp_target(p, v_role, 'CONVERSIONS', v_day, 'MONTH'));
    v_out := v_out || private.sm_item('REVENUE', 'Revenue won', 'MONTH', w.revenue, private.sp_target(p, v_role, 'REVENUE', v_day, 'MONTH'));
  end if;
  return v_out;
end $function$
;
revoke all on function private.sm_progress(uuid, timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.sm_summary_text(p uuid, p_role text, p_label text, p_from date, p_to date, p_points bigint, p_calls bigint, p_demos bigint, p_wins bigint, p_monthly boolean, p_closing text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pct integer;
  v_text text;
  w record;
  v_target numeric;
begin
  if coalesce(p_points, 0) = 0 and coalesce(p_calls, 0) = 0 and coalesce(p_demos, 0) = 0 and coalesce(p_wins, 0) = 0 then return null; end if;
  v_pct := private.sm_range_percent(p, p_role, p_from, p_to, case p_role when 'TELECALLER' then p_calls when 'BUSINESS_PARTNER' then null else p_demos end);
  v_text := p_label || ': ' ||
    case when p_role = 'TELECALLER' then 'you made ' || private.sm_count_text(p_calls, 'call')
         when p_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then 'you completed ' || private.sm_count_text(p_demos, 'demo')
         else 'you were active' end
    || case when p_wins > 0 then ', won ' || private.sm_count_text(p_wins, 'customer') else '' end
    || ' and earned ' || p_points || ' motivation points.';
  if v_pct is not null then
    v_text := v_text || ' That is ' || v_pct || '% of your ' || case when p_role = 'TELECALLER' then 'call' else 'demo' end || ' target.';
  end if;
  if p_monthly and p_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    v_target := private.sp_target(p, p_role, 'REVENUE', p_to, 'MONTH');
    if v_target is not null then
      select * into w from private.sm_month_wins(p, p_from);
      v_text := v_text || ' Revenue won: ' || floor(coalesce(w.revenue, 0))::bigint || ' (' || floor(coalesce(w.revenue, 0) * 100 / v_target)::integer || '% of your monthly target).';
    end if;
  end if;
  return v_text || ' ' || p_closing;
end $function$
;
revoke all on function private.sm_summary_text(uuid, text, text, date, date, bigint, bigint, bigint, bigint, boolean, text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.sm_demo_target_for(p uuid, p_role text, p_day date)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(case when p_role = 'BUSINESS_ASSOCIATE' then (private.sm_demo_target_row(p, p_day)).daily_demos::numeric end,
                  private.sp_target(p, p_role, 'DEMOS_COMPLETED', p_day, 'DAY'))
$function$
;
revoke all on function private.sm_demo_target_for(uuid, text, date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.sm_revenue_check(p uuid, p_at timestamp with time zone DEFAULT now())
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.sm_role_of(p);
  v_day date := private.sm_day(p_at);
  v_from date := date_trunc('month', private.sm_day(p_at))::date;
  v_target numeric;
  v_sum numeric;
  v_pct integer;
  v_key text := to_char(v_from, 'YYYYMM');
begin
  if v_role is null or not (select s.enabled from private.sm_settings() s) then return; end if;
  v_target := private.sp_target(p, v_role, 'REVENUE', v_day, 'MONTH');
  if v_target is null then return; end if;
  select coalesce(sum(c.deal_amount), 0) into v_sum from public.customers c
   where c.owner_id = p and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
     and c.stage_changed_at >= (v_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((v_from + interval '1 month')::timestamp at time zone 'Asia/Kolkata');
  v_pct := floor(v_sum * 100 / v_target)::integer;
  if v_pct >= 100 then
    perform private.sm_emit(p, 'MONTH_REVENUE_DONE', 'ACHIEVEMENT', 'REVENUE', v_day, 'RV100:' || p || ':' || v_key, 'Monthly sales target achieved',
      'Congratulations! You achieved your monthly sales target.', 0, null, p_at);
  elsif v_pct >= 80 then
    perform private.sm_emit(p, 'MONTH_REVENUE_80', 'TARGET', 'REVENUE', v_day, 'RV80:' || p || ':' || v_key, 'Close to your monthly target',
      'You have reached ' || v_pct || '% of your monthly sales target. Keep pushing!', 0, null, p_at);
  elsif v_pct >= 50 then
    perform private.sm_emit(p, 'MONTH_REVENUE_50', 'TARGET', 'REVENUE', v_day, 'RV50:' || p || ':' || v_key, 'Halfway to your monthly target',
      'You have reached ' || v_pct || '% of your monthly sales target. Keep going!', 0, null, p_at);
  end if;
end $function$
;
revoke all on function private.sm_revenue_check(uuid, timestamptz) from public, anon, authenticated;

-- the "new target" message: a department's number goes to that department only, the role's number to those without their own or their department's number
create or replace function private.tg_sm_role_target_set()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := greatest(new.effective_from, private.sm_day(now()));
  r record;
begin
  if new.sales_role <> 'BUSINESS_ASSOCIATE' or new.metric <> 'DEMOS_COMPLETED' or new.daily_value is null or new.effective_to is not null then return null; end if;
  if tg_op = 'UPDATE' and old.daily_value is not distinct from new.daily_value then return null; end if;
  if not coalesce((select s.enabled from private.sm_settings() s), false) then return null; end if;
  begin
    for r in select p.id from public.profiles p
              where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and p.sales_sub_role = 'BUSINESS_ASSOCIATE'
                and case when new.department_id is not null then private.base_department(p.department_id) = new.department_id
                         else not exists (select 1 from public.sales_motivation_targets t
                                           where t.sales_role = new.sales_role and t.metric = new.metric and t.effective_to is null and t.daily_value is not null
                                             and t.department_id = private.base_department(p.department_id)) end
              limit 1000 loop
      if (private.sm_demo_target_row(r.id, v_day)).id is null then
        perform private.sm_announce_target(r.id, 'DEMOS_COMPLETED', ceil(new.daily_value)::integer,
          ceil(private.sm_demo_target_for(r.id, 'BUSINESS_ASSOCIATE', new.effective_from - 1))::integer, new.id, new.effective_from);
      end if;
    end loop;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SM_ERROR', 'sales_motivation', new.id, jsonb_build_object('job', 'TARGET_SET', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sm_role_target_set() from public, anon, authenticated;

-- The functions of the existing "Targets" settings keep working on the role's own numbers: they neither show nor change a department's row, and a change of the
-- daily or monthly number keeps the weekly one.
create or replace function public.sales_motivation_targets_list(p_history boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sm_require_admin();
  return coalesce((select jsonb_agg(private.sm_target_json(t) order by t.sales_role, t.metric, t.effective_from desc)
                     from public.sales_motivation_targets t
                    where t.department_id is null and (t.daily_value is not null or t.monthly_value is not null)
                      and t.metric not in ('LEADS_CONTACTED', 'LEADS_PITCHED') and (p_history or t.effective_to is null)), '[]'::jsonb);
end $$;
revoke all on function public.sales_motivation_targets_list(boolean) from public, anon;
grant execute on function public.sales_motivation_targets_list(boolean) to authenticated;

create or replace function private.sp_target_write(p_role text, p_metric text, p_department uuid, p_daily numeric, p_weekly numeric, p_monthly numeric)
returns public.sales_motivation_targets language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  o public.sales_motivation_targets;
  t public.sales_motivation_targets;
begin
  perform pg_advisory_xact_lock(hashtext('sp_target:' || p_role || ':' || p_metric || ':' || coalesce(p_department::text, '')));   -- two changes at once: one after the other
  select * into o from public.sales_motivation_targets x
   where x.sales_role = p_role and x.metric = p_metric and x.department_id is not distinct from p_department and x.effective_to is null for update;
  if found and o.effective_from >= v_today then
    update public.sales_motivation_targets set daily_value = p_daily, weekly_value = p_weekly, monthly_value = p_monthly, created_by = auth.uid()
     where id = o.id returning * into t;
  else
    if found then
      update public.sales_motivation_targets set effective_to = v_today - 1, ended_by = auth.uid() where id = o.id;
    end if;
    insert into public.sales_motivation_targets (sales_role, metric, department_id, daily_value, weekly_value, monthly_value, effective_from, created_by)
    values (p_role, p_metric, p_department, p_daily, p_weekly, p_monthly, v_today, auth.uid()) returning * into t;
  end if;
  return t;
end $$;
revoke all on function private.sp_target_write(text, text, uuid, numeric, numeric, numeric) from public, anon, authenticated;

create or replace function public.sales_motivation_target_set(p_role text, p_metric text, p_daily numeric, p_monthly numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.sales_motivation_targets;
begin
  perform private.sm_require_admin();
  if p_role = 'TELECALLER' and p_metric = 'CALLS' then
    raise exception 'VALIDATION_ERROR: The Telecaller call target is set in the Telecaller targets, not here.' using errcode = 'P0001';
  end if;
  if p_daily is null and p_monthly is null then
    raise exception 'VALIDATION_ERROR: Enter a daily target, a monthly target, or both.' using errcode = 'P0001';
  end if;
  begin
    t := private.sp_target_write(p_role, p_metric, null, p_daily,
      (select x.weekly_value from public.sales_motivation_targets x where x.sales_role = p_role and x.metric = p_metric and x.department_id is null and x.effective_to is null),
      p_monthly);
  exception when check_violation or not_null_violation or numeric_value_out_of_range then
    raise exception 'VALIDATION_ERROR: Choose a Sales role and a metric from the lists and enter targets above zero.' using errcode = 'P0001';
  end;
  perform private.write_audit('SM_TARGET_SET', 'sales_motivation', t.id, null, null,
    jsonb_build_object('salesRole', p_role, 'metric', p_metric, 'daily', p_daily, 'monthly', p_monthly));
  return private.sm_target_json(t);
end $$;
revoke all on function public.sales_motivation_target_set(text, text, numeric, numeric) from public, anon;
grant execute on function public.sales_motivation_target_set(text, text, numeric, numeric) to authenticated;

create or replace function public.sales_motivation_target_end(p_role text, p_metric text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  o public.sales_motivation_targets;
begin
  perform private.sm_require_admin();
  select * into o from public.sales_motivation_targets where sales_role = p_role and metric = p_metric and department_id is null and effective_to is null for update;
  if not found then
    raise exception 'NOT_FOUND: There is no target for that role and metric.' using errcode = 'P0002';
  end if;
  update public.sales_motivation_targets set effective_to = greatest(o.effective_from, v_today - 1), ended_by = auth.uid() where id = o.id;
  perform private.write_audit('SM_TARGET_ENDED', 'sales_motivation', o.id, null, null, jsonb_build_object('salesRole', p_role, 'metric', p_metric));
end $$;
revoke all on function public.sales_motivation_target_end(text, text) from public, anon;
grant execute on function public.sales_motivation_target_end(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Weights and rating limits
-- ---------------------------------------------------------------------------
create table if not exists public.sales_performance_policies (
  id uuid primary key default gen_random_uuid(),
  w_lead_contact numeric(5, 2) not null default 15 check (w_lead_contact between 0 and 100),
  w_follow_ups numeric(5, 2) not null default 10 check (w_follow_ups between 0 and 100),
  w_demos numeric(5, 2) not null default 15 check (w_demos between 0 and 100),
  w_pitches numeric(5, 2) not null default 10 check (w_pitches between 0 and 100),        -- products pitched and quotations sent
  w_conversions numeric(5, 2) not null default 25 check (w_conversions between 0 and 100),
  w_revenue numeric(5, 2) not null default 25 check (w_revenue between 0 and 100),
  r_outstanding numeric(5, 2) not null default 90,
  r_excellent numeric(5, 2) not null default 75,
  r_good numeric(5, 2) not null default 60,
  r_needs_improvement numeric(5, 2) not null default 40,                                  -- below it: "Requires Attention"
  min_coverage numeric(5, 2) not null default 50 check (min_coverage between 1 and 100),  -- fewer points than this apply: "Not enough data"
  effective_from date not null,
  effective_to date,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint sales_performance_policies_weights check (w_lead_contact + w_follow_ups + w_demos + w_pitches + w_conversions + w_revenue = 100),
  constraint sales_performance_policies_ratings check (r_outstanding <= 100 and r_outstanding > r_excellent and r_excellent > r_good and r_good > r_needs_improvement
                                                       and r_needs_improvement > 0),
  constraint sales_performance_policies_dates check (effective_to is null or effective_to >= effective_from)
);
create unique index if not exists sales_performance_policies_open_key on public.sales_performance_policies ((true)) where effective_to is null;
-- the first policy covers every earlier day
insert into public.sales_performance_policies (effective_from) select date '2000-01-01' where not exists (select 1 from public.sales_performance_policies);
alter table public.sales_performance_policies enable row level security;
revoke all on public.sales_performance_policies from public, anon, authenticated;

create or replace function private.sp_policy(p_day date)
returns public.sales_performance_policies language sql stable security definer set search_path = '' as $$
  select t.* from public.sales_performance_policies t
   where t.effective_from <= p_day and (t.effective_to is null or t.effective_to >= p_day) order by t.effective_from desc limit 1
$$;
revoke all on function private.sp_policy(date) from public, anon, authenticated;

create or replace function private.sp_policy_json(t public.sales_performance_policies)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id,
    'weights', jsonb_build_object('leadContact', t.w_lead_contact, 'followUps', t.w_follow_ups, 'demos', t.w_demos, 'pitches', t.w_pitches,
                                  'conversions', t.w_conversions, 'revenue', t.w_revenue),
    'ratings', jsonb_build_object('outstanding', t.r_outstanding, 'excellent', t.r_excellent, 'good', t.r_good, 'needsImprovement', t.r_needs_improvement),
    'minCoverage', t.min_coverage, 'effectiveFrom', t.effective_from, 'effectiveTo', t.effective_to,
    'setBy', (select p.full_name from public.profiles p where p.id = t.created_by))
$$;
revoke all on function private.sp_policy_json(public.sales_performance_policies) from public, anon, authenticated;

create or replace function private.sp_require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(private.is_super_admin(), false) then
    raise exception 'FORBIDDEN: Only the Managing Director can see or change the Sales performance settings.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.sp_require_admin() from public, anon, authenticated;

create or replace function private.sp_target_json(t public.sales_motivation_targets)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'salesRole', t.sales_role, 'metric', t.metric, 'departmentId', t.department_id,
    'departmentName', (select d.name from public.departments d where d.id = t.department_id),
    'daily', t.daily_value, 'weekly', t.weekly_value, 'monthly', t.monthly_value, 'effectiveFrom', t.effective_from, 'effectiveTo', t.effective_to,
    'setBy', (select p.full_name from public.profiles p where p.id = t.created_by))
$$;
revoke all on function private.sp_target_json(public.sales_motivation_targets) from public, anon, authenticated;

-- Everything the settings show: the policy in force, the earlier ones, and the targets (role and department)
create or replace function public.sales_performance_settings_get(p_history boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.sp_require_admin();
  return jsonb_build_object(
    'policy', private.sp_policy_json(private.sp_policy(private.sm_day(now()))),
    'policyHistory', case when p_history then coalesce((select jsonb_agg(private.sp_policy_json(t) order by t.effective_from desc)
      from (select * from public.sales_performance_policies x where x.effective_to is not null order by x.effective_from desc limit 100) t), '[]'::jsonb) else '[]'::jsonb end,
    'targets', coalesce((select jsonb_agg(private.sp_target_json(t) order by t.sales_role, t.metric, t.department_id nulls first, t.effective_from desc)
      from (select * from public.sales_motivation_targets x where p_history or x.effective_to is null order by x.effective_from desc limit 500) t), '[]'::jsonb),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d
      where d.facet_of is null and exists (select 1 from public.teams t where t.division = 'SALES' and private.base_department(t.department_id) = d.id)), '[]'::jsonb));
end $$;
revoke all on function public.sales_performance_settings_get(boolean) from public, anon;
grant execute on function public.sales_performance_settings_get(boolean) to authenticated;

-- One number of a settings object: absent keeps the current value, anything that is not a number is refused
create or replace function private.sp_number(p jsonb, p_key text, p_now numeric)
returns numeric language plpgsql immutable set search_path = '' as $$
begin
  if p is null or not p ? p_key then return p_now; end if;
  if jsonb_typeof(p -> p_key) <> 'number' or abs((p ->> p_key)::numeric) > 1000 or (p ->> p_key)::numeric <> round((p ->> p_key)::numeric, 2) then
    raise exception 'VALIDATION_ERROR: Enter a number for "%", with at most two decimals.', p_key using errcode = 'P0001';
  end if;
  return (p ->> p_key)::numeric;
end $$;
revoke all on function private.sp_number(jsonb, text, numeric) from public, anon, authenticated;

-- p: { weights?: {leadContact, followUps, demos, pitches, conversions, revenue}, ratings?: {outstanding, excellent, good, needsImprovement}, minCoverage? }
-- From today. The policy of earlier days stays as it was.
create or replace function public.sales_performance_policy_set(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  o public.sales_performance_policies;
  n public.sales_performance_policies;
  w jsonb := p -> 'weights';
  r jsonb := p -> 'ratings';
begin
  perform private.sp_require_admin();
  if p is null or jsonb_typeof(p) <> 'object' or p = '{}'::jsonb or exists (select 1 from jsonb_object_keys(p) k where k not in ('weights', 'ratings', 'minCoverage')) then
    raise exception 'VALIDATION_ERROR: Send the weights, the rating limits or the least coverage.' using errcode = 'P0001';
  end if;
  if (w is not null and jsonb_typeof(w) <> 'object') or (r is not null and jsonb_typeof(r) <> 'object') then
    raise exception 'VALIDATION_ERROR: The weights and the rating limits are lists of numbers.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_object_keys(coalesce(w, '{}'::jsonb)) k where k not in ('leadContact', 'followUps', 'demos', 'pitches', 'conversions', 'revenue'))
     or exists (select 1 from jsonb_object_keys(coalesce(r, '{}'::jsonb)) k where k not in ('outstanding', 'excellent', 'good', 'needsImprovement')) then
    raise exception 'VALIDATION_ERROR: There is a weight or a rating limit the system does not know.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('sales_performance_policy'));
  select * into o from public.sales_performance_policies where effective_to is null for update;
  n := o;
  n.w_lead_contact := private.sp_number(w, 'leadContact', o.w_lead_contact);
  n.w_follow_ups := private.sp_number(w, 'followUps', o.w_follow_ups);
  n.w_demos := private.sp_number(w, 'demos', o.w_demos);
  n.w_pitches := private.sp_number(w, 'pitches', o.w_pitches);
  n.w_conversions := private.sp_number(w, 'conversions', o.w_conversions);
  n.w_revenue := private.sp_number(w, 'revenue', o.w_revenue);
  n.r_outstanding := private.sp_number(r, 'outstanding', o.r_outstanding);
  n.r_excellent := private.sp_number(r, 'excellent', o.r_excellent);
  n.r_good := private.sp_number(r, 'good', o.r_good);
  n.r_needs_improvement := private.sp_number(r, 'needsImprovement', o.r_needs_improvement);
  n.min_coverage := private.sp_number(p, 'minCoverage', o.min_coverage);
  if least(n.w_lead_contact, n.w_follow_ups, n.w_demos, n.w_pitches, n.w_conversions, n.w_revenue) < 0 then
    raise exception 'VALIDATION_ERROR: A weight cannot be below zero.' using errcode = 'P0001';
  end if;
  if n.w_lead_contact + n.w_follow_ups + n.w_demos + n.w_pitches + n.w_conversions + n.w_revenue <> 100 then
    raise exception 'VALIDATION_ERROR: The six weights must add up to 100 (now %).', trim_scale(n.w_lead_contact + n.w_follow_ups + n.w_demos + n.w_pitches + n.w_conversions + n.w_revenue)
      using errcode = 'P0001';
  end if;
  if not (n.r_outstanding <= 100 and n.r_outstanding > n.r_excellent and n.r_excellent > n.r_good and n.r_good > n.r_needs_improvement and n.r_needs_improvement > 0) then
    raise exception 'VALIDATION_ERROR: Each rating limit must be lower than the one above it, between 0 and 100.' using errcode = 'P0001';
  end if;
  if n.min_coverage < 1 or n.min_coverage > 100 then
    raise exception 'VALIDATION_ERROR: The least coverage is between 1 and 100 points.' using errcode = 'P0001';
  end if;
  if (n.w_lead_contact, n.w_follow_ups, n.w_demos, n.w_pitches, n.w_conversions, n.w_revenue, n.r_outstanding, n.r_excellent, n.r_good, n.r_needs_improvement, n.min_coverage)
     = (o.w_lead_contact, o.w_follow_ups, o.w_demos, o.w_pitches, o.w_conversions, o.w_revenue, o.r_outstanding, o.r_excellent, o.r_good, o.r_needs_improvement, o.min_coverage) then
    return public.sales_performance_settings_get();   -- nothing changed: no empty history row
  end if;
  if o.effective_from >= v_today then
    n.created_by := auth.uid(); n.created_at := now();
    delete from public.sales_performance_policies where id = o.id;   -- a second change on the same day replaces the first (the audit log keeps both)
  else
    update public.sales_performance_policies set effective_to = v_today - 1 where id = o.id;
    n.id := gen_random_uuid(); n.effective_from := v_today; n.effective_to := null; n.created_by := auth.uid(); n.created_at := now();
  end if;
  insert into public.sales_performance_policies select n.*;
  perform private.write_audit('SP_POLICY_SET', 'sales_performance', n.id, null, null,
    jsonb_build_object('from', private.sp_policy_json(o) - 'setBy', 'to', private.sp_policy_json(n) - 'setBy'));
  return public.sales_performance_settings_get();
end $$;
revoke all on function public.sales_performance_policy_set(jsonb) from public, anon;
grant execute on function public.sales_performance_policy_set(jsonb) to authenticated;

-- p: { salesRole, metric, departmentId (empty: the whole role), daily, weekly, monthly }. From today; an empty number means no target for that period.
create or replace function public.sales_performance_target_set(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := p ->> 'salesRole';
  v_metric text := p ->> 'metric';
  v_key text := nullif(p ->> 'departmentId', '');
  v_dept uuid;
  v_n numeric[] := '{}';
  k text;
  v numeric;
  o public.sales_motivation_targets;
  t public.sales_motivation_targets;
begin
  perform private.sp_require_admin();
  if p is null or jsonb_typeof(p) <> 'object' or exists (select 1 from jsonb_object_keys(p) x where x not in ('salesRole', 'metric', 'departmentId', 'daily', 'weekly', 'monthly')) then
    raise exception 'VALIDATION_ERROR: Send the role, the metric, the department and the daily, weekly and monthly targets.' using errcode = 'P0001';
  end if;
  if v_role is null or v_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER') then
    raise exception 'VALIDATION_ERROR: Choose a Sales role from the list.' using errcode = 'P0001';
  end if;
  if v_metric is null or v_metric not in ('CALLS', 'CONNECTED_CALLS', 'LEADS_GENERATED', 'DEMOS_COMPLETED', 'CUSTOMER_MEETINGS', 'FOLLOW_UPS', 'QUOTATIONS', 'CONVERSIONS',
                                          'REVENUE', 'LEADS_CONTACTED', 'LEADS_PITCHED') then
    raise exception 'VALIDATION_ERROR: Choose what the target counts from the list.' using errcode = 'P0001';
  end if;
  if v_role = 'TELECALLER' and v_metric = 'CALLS' then
    raise exception 'VALIDATION_ERROR: The Telecaller call target is set in the Telecaller targets, not here.' using errcode = 'P0001';
  end if;
  if v_key is not null then
    if v_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_dept := private.base_department(v_key::uuid); end if;
    if v_dept is null or not exists (select 1 from public.teams x where x.division = 'SALES' and private.base_department(x.department_id) = v_dept) then
      raise exception 'VALIDATION_ERROR: Choose a department that has a Sales team.' using errcode = 'P0001';
    end if;
  end if;
  foreach k in array array['daily', 'weekly', 'monthly'] loop
    v := null;
    if p ? k and jsonb_typeof(p -> k) <> 'null' then
      if jsonb_typeof(p -> k) <> 'number' then raise exception 'VALIDATION_ERROR: Enter the % target as a number.', k using errcode = 'P0001'; end if;
      v := (p ->> k)::numeric;
      if v <= 0 or v <> trunc(v) or v > (case when v_metric = 'REVENUE' then 999999999 else 100000 end) then
        raise exception 'VALIDATION_ERROR: The % target is a whole number above zero.', k using errcode = 'P0001';
      end if;
    end if;
    v_n := v_n || v;
  end loop;
  if v_n[1] is null and v_n[2] is null and v_n[3] is null then
    raise exception 'VALIDATION_ERROR: Enter a daily, a weekly or a monthly target.' using errcode = 'P0001';
  end if;
  select * into o from public.sales_motivation_targets x
   where x.sales_role = v_role and x.metric = v_metric and x.department_id is not distinct from v_dept and x.effective_to is null;
  if o.id is not null and (o.daily_value, o.weekly_value, o.monthly_value) is not distinct from (v_n[1], v_n[2], v_n[3]) then
    return public.sales_performance_settings_get();   -- nothing changed: no empty history row
  end if;
  t := private.sp_target_write(v_role, v_metric, v_dept, v_n[1], v_n[2], v_n[3]);
  perform private.write_audit('SP_TARGET_SET', 'sales_performance', t.id, v_dept, null,
    jsonb_build_object('salesRole', v_role, 'metric', v_metric, 'daily', v_n[1], 'weekly', v_n[2], 'monthly', v_n[3],
                       'before', case when o.id is not null then jsonb_build_object('daily', o.daily_value, 'weekly', o.weekly_value, 'monthly', o.monthly_value) end));
  return public.sales_performance_settings_get();
end $$;
revoke all on function public.sales_performance_target_set(jsonb) from public, anon;
grant execute on function public.sales_performance_target_set(jsonb) to authenticated;

-- Stop a target. One that began today never counted for a day that is over: it is removed (the audit log keeps it).
create or replace function public.sales_performance_target_end(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  o public.sales_motivation_targets;
begin
  perform private.sp_require_admin();
  select * into o from public.sales_motivation_targets where id = p_id for update;
  if o.id is null then raise exception 'NOT_FOUND: Target not found.' using errcode = 'P0001'; end if;
  if o.effective_to is not null then raise exception 'CONFLICT: This target has already ended.' using errcode = 'P0001'; end if;
  if o.effective_from >= v_today then
    delete from public.sales_motivation_targets where id = o.id;
  else
    update public.sales_motivation_targets set effective_to = v_today - 1, ended_by = auth.uid() where id = o.id;
  end if;
  perform private.write_audit('SP_TARGET_ENDED', 'sales_performance', o.id, o.department_id, null,
    jsonb_build_object('salesRole', o.sales_role, 'metric', o.metric, 'daily', o.daily_value, 'weekly', o.weekly_value, 'monthly', o.monthly_value));
  return public.sales_performance_settings_get();
end $$;
revoke all on function public.sales_performance_target_end(uuid) from public, anon;
grant execute on function public.sales_performance_target_end(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Payment credit
-- ---------------------------------------------------------------------------
create table if not exists public.sales_performance_credits (
  id bigint generated always as identity primary key,
  payment_source text not null check (payment_source in ('CUSTOMER_PAYMENT', 'INVOICE_PAYMENT')),
  payment_id uuid not null,
  kind text not null check (kind in ('VERIFIED', 'REVERSED')),
  seq smallint not null default 1 check (seq > 0),
  customer_id uuid not null references public.customers (id) on delete cascade,
  amount numeric(14, 2) not null,                       -- negative for a reversal: a sum is the net money
  division text not null check (division in ('SALES', 'SUPPORT')),
  department_id uuid references public.departments (id) on delete set null,
  day date not null,                                    -- the India day Accounts verified (or reversed) it
  occurred_at timestamptz not null,
  closer_id uuid references public.profiles (id) on delete set null,
  closer_role text,
  closer_department_id uuid references public.departments (id) on delete set null,
  closer_team_id uuid references public.teams (id) on delete set null,
  telecaller_id uuid references public.profiles (id) on delete set null,
  telecaller_department_id uuid references public.departments (id) on delete set null,
  telecaller_team_id uuid references public.teams (id) on delete set null,
  origin text not null default 'LIVE' check (origin in ('LIVE', 'BACKFILL')),   -- BACKFILL: written later, with the person's team of that later moment
  created_at timestamptz not null default now(),
  constraint sales_performance_credits_sign check ((kind = 'VERIFIED' and amount > 0) or (kind = 'REVERSED' and amount < 0)),
  constraint sales_performance_credits_once unique (payment_source, payment_id, kind, seq)
);
create index if not exists sales_performance_credits_closer_idx on public.sales_performance_credits (closer_id, day) where closer_id is not null;
create index if not exists sales_performance_credits_telecaller_idx on public.sales_performance_credits (telecaller_id, day) where telecaller_id is not null;
create index if not exists sales_performance_credits_department_idx on public.sales_performance_credits (department_id, day);
create index if not exists sales_performance_credits_customer_idx on public.sales_performance_credits (customer_id, day);
alter table public.sales_performance_credits enable row level security;
revoke all on public.sales_performance_credits from public, anon, authenticated;

-- A credit is never edited. What may change: a reference becomes empty because the person, team or department was deleted, and a closer nobody had named yet is filled in.
create or replace function private.tg_sp_credits_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_people text[] := array['closer_id', 'closer_role', 'closer_department_id', 'closer_team_id'];
  v_refs text[] := array['department_id', 'closer_id', 'closer_department_id', 'closer_team_id', 'telecaller_id', 'telecaller_department_id', 'telecaller_team_id'];
begin
  if old.closer_id is null and new.closer_id is not null and to_jsonb(new) - v_people = to_jsonb(old) - v_people then return new; end if;
  if to_jsonb(new) - v_refs = to_jsonb(old) - v_refs
     and not exists (select 1 from unnest(v_refs) k where to_jsonb(new) ->> k is not null and to_jsonb(new) ->> k is distinct from to_jsonb(old) ->> k) then return new; end if;
  raise exception 'FORBIDDEN: A payment credit is never edited. A reversal is a new row.' using errcode = '42501';
end $$;
revoke all on function private.tg_sp_credits_guard() from public, anon, authenticated;
drop trigger if exists sales_performance_credits_guard on public.sales_performance_credits;
create trigger sales_performance_credits_guard before update on public.sales_performance_credits for each row execute function private.tg_sp_credits_guard();

-- What a payment of a SALE is worth to whom: the rules of private.business_ledger() for one payment (the test compares the two). No row for an add-on, a renewal
-- or any other money that is not the sale itself.
create or replace function private.sp_payment_facts(p_source text, p_id uuid)
returns table (customer_id uuid, amount numeric, division text, department_id uuid, closer_id uuid, telecaller_id uuid, verified_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.customer_id, p.amount, coalesce(a.division, 'SALES'), coalesce(a.department_id, private.revenue_department(c.department_id, 'SALES')),
         coalesce(pr.requested_by, case when p.source = 'SALES' then p.recorded_by end, fr.requested_by),
         (select b.telecaller_id from public.ba_contacts b where b.lead_id = p.customer_id), coalesce(p.verified_at, p.recorded_at)
    from public.customer_payments p
    join public.customers c on c.id = p.customer_id
    left join public.revenue_attributions a on a.order_key = 'SALE:' || p.customer_id::text
    left join public.payment_requests pr on pr.id = p.request_id
    left join lateral (select x.requested_by from public.payment_requests x where x.customer_id = p.customer_id and x.status <> 'RETURNED' order by x.requested_at limit 1) fr on true
   where p_source = 'CUSTOMER_PAYMENT' and p.id = p_id
  union all
  select ip.customer_id, ip.amount, coalesce(a.division, 'SALES'), coalesce(a.department_id, private.revenue_department(c.department_id, 'SALES')), fr.requested_by,
         (select b.telecaller_id from public.ba_contacts b where b.lead_id = ip.customer_id), ip.recorded_at
    from public.invoice_payments ip
    join public.generated_invoices g on g.invoice_id = ip.invoice_id and g.purpose = 'SERVICES'
    join public.customers c on c.id = ip.customer_id
    left join public.revenue_attributions a on a.order_key = 'INV:' || ip.invoice_id::text
    left join lateral (select x.requested_by from public.payment_requests x where x.customer_id = ip.customer_id and x.status <> 'RETURNED' order by x.requested_at limit 1) fr on true
   where p_source = 'INVOICE_PAYMENT' and ip.id = p_id
$$;
revoke all on function private.sp_payment_facts(text, uuid) from public, anon, authenticated;

-- Write the credit of a payment, or take it back. Doing it twice changes nothing: a payment is credited while its rows add up to zero, and reversed while they do not.
create or replace function private.sp_credit(p_source text, p_id uuid, p_kind text, p_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  f record;
  o public.sales_performance_credits;
  v_verified integer;
  v_reversed integer;
begin
  select count(*) filter (where x.kind = 'VERIFIED'), count(*) filter (where x.kind = 'REVERSED') into v_verified, v_reversed
    from public.sales_performance_credits x where x.payment_source = p_source and x.payment_id = p_id;
  if p_kind = 'REVERSED' then
    if v_verified <= v_reversed then return false; end if;
    -- the same people, department and amount as the credit it takes back, whoever owns the lead now
    select * into o from public.sales_performance_credits x where x.payment_source = p_source and x.payment_id = p_id and x.kind = 'VERIFIED' order by x.seq desc limit 1;
    insert into public.sales_performance_credits (payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role,
                                                  closer_department_id, closer_team_id, telecaller_id, telecaller_department_id, telecaller_team_id, origin)
    values (p_source, p_id, 'REVERSED', o.seq, o.customer_id, -o.amount, o.division, o.department_id, private.sm_day(p_at), p_at, o.closer_id, o.closer_role,
            o.closer_department_id, o.closer_team_id, o.telecaller_id, o.telecaller_department_id, o.telecaller_team_id, 'LIVE')
    on conflict on constraint sales_performance_credits_once do nothing;
    return found;
  end if;
  if v_verified > v_reversed then return false; end if;
  select * into f from private.sp_payment_facts(p_source, p_id);
  if f.customer_id is null then return false; end if;
  insert into public.sales_performance_credits (payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role,
                                                closer_department_id, closer_team_id, telecaller_id, telecaller_department_id, telecaller_team_id, origin)
  select p_source, p_id, 'VERIFIED', v_verified + 1, f.customer_id, f.amount, f.division, f.department_id, private.sm_day(p_at), p_at, c.id, private.sm_role_of(c.id),
         c.department_id, c.team_id, t.id, t.department_id, t.team_id, 'LIVE'
    from (select 1) one left join public.profiles c on c.id = f.closer_id left join public.profiles t on t.id = f.telecaller_id
  on conflict on constraint sales_performance_credits_once do nothing;
  return found;
end $$;
revoke all on function private.sp_credit(text, uuid, text, timestamptz) from public, anon, authenticated;

create or replace function private.tg_sp_payment_credit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_source text := case tg_table_name when 'customer_payments' then 'CUSTOMER_PAYMENT' else 'INVOICE_PAYMENT' end;
begin
  begin
    if tg_op = 'DELETE' then   -- a payment that is gone (with its customer, or a wrong entry removed by hand) was never earned
      delete from public.sales_performance_credits x where x.payment_source = v_source and x.payment_id = old.id;
    elsif new.status = 'VERIFIED' and (tg_op = 'INSERT' or old.status is distinct from 'VERIFIED') then
      perform private.sp_credit(v_source, new.id, 'VERIFIED', now());
    elsif tg_op = 'UPDATE' and old.status = 'VERIFIED' and new.status <> 'VERIFIED' then
      perform private.sp_credit(v_source, new.id, 'REVERSED', now());
    end if;
  exception when others then   -- the money of the company comes first: a payment is never refused because of a report
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SP_ERROR', 'sales_performance', case when tg_op = 'DELETE' then old.id else new.id end, jsonb_build_object('job', 'CREDIT', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sp_payment_credit() from public, anon, authenticated;
-- (triggers of one event run in the order of their names: these come after customer_payments_attribution and invoice_payments_attribution, which decide the department)
drop trigger if exists sp_payment_credit on public.customer_payments;
create trigger sp_payment_credit after insert or delete or update of status on public.customer_payments for each row execute function private.tg_sp_payment_credit();
drop trigger if exists sp_payment_credit on public.invoice_payments;
create trigger sp_payment_credit after insert or delete or update of status on public.invoice_payments for each row execute function private.tg_sp_payment_credit();

-- A payment Accounts recorded before anybody submitted the sale has no closer; the first request names them, as in the business ledger
create or replace function private.tg_sp_request_closer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    update public.sales_performance_credits x set closer_id = p.id, closer_role = private.sm_role_of(p.id), closer_department_id = p.department_id, closer_team_id = p.team_id
      from public.profiles p where p.id = new.requested_by and x.customer_id = new.customer_id and x.closer_id is null;
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SP_ERROR', 'sales_performance', new.id, jsonb_build_object('job', 'CLOSER', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sp_request_closer() from public, anon, authenticated;
drop trigger if exists sp_request_closer on public.payment_requests;
create trigger sp_request_closer after insert on public.payment_requests for each row execute function private.tg_sp_request_closer();

-- Fill in what is missing: the payments from before this migration, and any the trigger failed on. A credit whose payment no longer exists goes; nothing else that is
-- there is touched. Two statements for all the
-- payments, not private.sp_credit() for each (20,000 payments: 47 seconds one by one); the rules are the same and the test compares the two.
create or replace function private.sp_credits_sync()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer;
  m integer;
begin
  delete from public.sales_performance_credits x
   where (x.payment_source = 'CUSTOMER_PAYMENT' and not exists (select 1 from public.customer_payments p where p.id = x.payment_id))
      or (x.payment_source = 'INVOICE_PAYMENT' and not exists (select 1 from public.invoice_payments p where p.id = x.payment_id));

  with done as (
    select x.payment_source, x.payment_id, count(*) filter (where x.kind = 'VERIFIED') as v, count(*) filter (where x.kind = 'REVERSED') as r
      from public.sales_performance_credits x group by 1, 2),
  missing as materialized (
    select y.src, y.id, coalesce(d.v, 0) + 1 as seq
      from (select 'CUSTOMER_PAYMENT'::text as src, p.id, p.status from public.customer_payments p where p.status = 'VERIFIED' or (p.status = 'REVERSED' and p.verified_at is not null)
            union all select 'INVOICE_PAYMENT', ip.id, ip.status from public.invoice_payments ip) y
      left join done d on d.payment_source = y.src and d.payment_id = y.id
     where case when y.status = 'VERIFIED' then coalesce(d.v, 0) <= coalesce(d.r, 0) else d.v is null end)
  insert into public.sales_performance_credits (payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role,
                                                closer_department_id, closer_team_id, telecaller_id, telecaller_department_id, telecaller_team_id, origin)
  select k.src, k.id, 'VERIFIED', k.seq, f.customer_id, f.amount, f.division, f.department_id, private.sm_day(f.verified_at), f.verified_at, c.id, private.sm_role_of(c.id),
         c.department_id, c.team_id, t.id, t.department_id, t.team_id, 'BACKFILL'
    from missing k cross join lateral private.sp_payment_facts(k.src, k.id) f
    left join public.profiles c on c.id = f.closer_id left join public.profiles t on t.id = f.telecaller_id
   order by f.verified_at
  on conflict on constraint sales_performance_credits_once do nothing;
  get diagnostics n = row_count;

  -- the day of a reversal is in the audit log
  insert into public.sales_performance_credits (payment_source, payment_id, kind, seq, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role,
                                                closer_department_id, closer_team_id, telecaller_id, telecaller_department_id, telecaller_team_id, origin)
  select o.payment_source, o.payment_id, 'REVERSED', o.seq, o.customer_id, -o.amount, o.division, o.department_id, private.sm_day(y.at), y.at, o.closer_id, o.closer_role,
         o.closer_department_id, o.closer_team_id, o.telecaller_id, o.telecaller_department_id, o.telecaller_team_id, 'BACKFILL'
    from (select 'CUSTOMER_PAYMENT'::text as src, p.id, coalesce((select max(a.created_at) from public.audit_logs a where a.entity_type = 'customer' and a.entity_id = p.customer_id
                   and a.action = 'PAYMENT_REVERSED' and a.metadata ->> 'payment_id' = p.id::text), p.updated_at) as at
            from public.customer_payments p where p.status = 'REVERSED'
          union all select 'INVOICE_PAYMENT', ip.id, now() from public.invoice_payments ip where ip.status = 'REVERSED') y
    join public.sales_performance_credits o on o.payment_source = y.src and o.payment_id = y.id and o.kind = 'VERIFIED'
   where not exists (select 1 from public.sales_performance_credits z where z.payment_source = o.payment_source and z.payment_id = o.payment_id and z.kind = 'REVERSED' and z.seq = o.seq)
   order by y.at
  on conflict on constraint sales_performance_credits_once do nothing;
  get diagnostics m = row_count;
  return n + m;
end $$;
revoke all on function private.sp_credits_sync() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lead owners
-- ---------------------------------------------------------------------------
create table if not exists public.lead_owner_history (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  owner_id uuid references public.profiles (id) on delete set null,
  previous_owner_id uuid references public.profiles (id) on delete set null,
  owner_role text,                                      -- their Sales role that day (empty: a Team Lead or somebody else)
  department_id uuid references public.departments (id) on delete set null,
  team_id uuid references public.teams (id) on delete set null,
  assigned_by uuid references public.profiles (id) on delete set null,
  assigned_at timestamptz not null default now(),
  origin text not null default 'LIVE' check (origin in ('LIVE', 'AUDIT', 'ASSUMED')),   -- AUDIT: from the audit log; ASSUMED: no record, today's owner since the lead was made
  created_at timestamptz not null default now()
);
create index if not exists lead_owner_history_owner_idx on public.lead_owner_history (owner_id, assigned_at);
create index if not exists lead_owner_history_customer_idx on public.lead_owner_history (customer_id, assigned_at);
alter table public.lead_owner_history enable row level security;
revoke all on public.lead_owner_history from public, anon, authenticated;

-- New leads: once per statement, so an upload of thousands of leads costs one insert. Only a lead of a Sales team is an assignment (not an imported customer).
create or replace function private.tg_sp_leads_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into public.lead_owner_history (customer_id, owner_id, owner_role, department_id, team_id, assigned_by, assigned_at)
    select n.id, n.owner_id, o.role, n.department_id, n.team_id, (select p.id from public.profiles p where p.id = auth.uid()), now()
      from new_rows n
      join public.teams t on t.id = n.team_id and t.division = 'SALES'
      left join (select x.owner_id, private.sm_role_of(x.owner_id) as role from (select distinct owner_id from new_rows) x) o on o.owner_id = n.owner_id
     where n.lifecycle_stage in ('LEAD', 'POTENTIAL') and n.owner_id is not null;
  exception when others then
    insert into public.audit_logs (action, entity_type, metadata) values ('SP_ERROR', 'sales_performance', jsonb_build_object('job', 'LEADS', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sp_leads_created() from public, anon, authenticated;
drop trigger if exists sp_leads_created on public.customers;
create trigger sp_leads_created after insert on public.customers referencing new table as new_rows for each statement execute function private.tg_sp_leads_created();

create or replace function private.tg_sp_lead_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.lifecycle_stage not in ('LEAD', 'POTENTIAL') or not exists (select 1 from public.teams t where t.id = new.team_id and t.division = 'SALES') then return null; end if;
  begin
    insert into public.lead_owner_history (customer_id, owner_id, previous_owner_id, owner_role, department_id, team_id, assigned_by, assigned_at)
    values (new.id, new.owner_id, old.owner_id, private.sm_role_of(new.owner_id), new.department_id, new.team_id, (select p.id from public.profiles p where p.id = auth.uid()), now());
  exception when others then
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SP_ERROR', 'sales_performance', new.id, jsonb_build_object('job', 'LEAD_OWNER', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sp_lead_owner() from public, anon, authenticated;
drop trigger if exists sp_lead_owner on public.customers;
create trigger sp_lead_owner after update of owner_id on public.customers for each row
  when (old.owner_id is distinct from new.owner_id and new.owner_id is not null) execute function private.tg_sp_lead_owner();

-- ---------------------------------------------------------------------------
-- 5. What is already in the CRM. Leads without any history only, so a second run adds nothing.
-- ---------------------------------------------------------------------------
create or replace function private.sp_lead_owners_backfill()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with leads as materialized (
    select c.id, c.owner_id, c.department_id, c.team_id, c.created_at, c.created_by from public.customers c
     where coalesce(c.acquisition_division, 'SALES') = 'SALES' and c.owner_id is not null
       and not exists (select 1 from public.lead_owner_history h where h.customer_id = c.id)
       -- made as a customer (an import), never a lead
       and not (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and c.stage_changed_at <= c.created_at + interval '1 minute')),
  moves as materialized (
    select a.entity_id as customer_id, a.created_at, a.actor_id, a.department_id, a.team_id,
           a.metadata #>> '{changes,owner_id,from}' as was, a.metadata #>> '{changes,owner_id,to}' as now_is
      from public.audit_logs a join leads l on l.id = a.entity_id
     where a.action = 'CUSTOMER_REASSIGNED' and a.entity_type = 'customer'),
  steps as (
    select l.id as customer_id, coalesce(f.was, l.owner_id::text) as owner, null::text as prev, l.department_id, l.team_id, l.created_by as actor, l.created_at as at,
           case when f.customer_id is null then 'ASSUMED' else 'AUDIT' end as origin
      from leads l left join (select distinct on (m.customer_id) m.* from moves m order by m.customer_id, m.created_at) f on f.customer_id = l.id
    union all
    select m.customer_id, m.now_is, m.was, m.department_id, m.team_id, m.actor_id, m.created_at, 'AUDIT' from moves m where m.now_is is not null),
  people as materialized (select p.id, p.id::text as key, private.sm_role_of(p.id) as role from public.profiles p)
  insert into public.lead_owner_history (customer_id, owner_id, previous_owner_id, owner_role, department_id, team_id, assigned_by, assigned_at, origin)
  select s.customer_id, o.id, w.id, o.role, s.department_id, s.team_id, b.id, s.at, s.origin
    from steps s left join people o on o.key = s.owner left join people w on w.key = s.prev left join people b on b.id = s.actor
   order by s.at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.sp_lead_owners_backfill() from public, anon, authenticated;

select private.sp_credits_sync() as payments_credited, private.sp_lead_owners_backfill() as lead_owners_recorded;

notify pgrst, 'reload schema';

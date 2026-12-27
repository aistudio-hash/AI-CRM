-- =============================================================================
-- Sales performance evaluation, stage 4: stored reports, history and corrections (docs/SALES_PERFORMANCE.md; plan: docs/SALES_PERFORMANCE_PLAN.md §3.5)
--
-- Needs 20270619000100_sales_performance_score.sql first. Safe to run twice. Nothing a user can see changes yet.
--
--  1. sales_performance_reports: one report per person and day, week (Monday to Sunday) or month that is over, with the figures, targets, weights, rating limits, role,
--     department and team of that time. Never edited and never deleted: a correction is a new version. sales_performance_runs: which periods are done.
--  2. public.sales_performance_reports_run(now, limit), service_role only, called by the 5-minute run: from 6:00 in the morning (India) it stores what is over, a limited
--     number of people at a time, and catches up when it did not run. The first reports are of the day this migration is run.
--  3. A sale that Accounts moves between Sales and Support (set_order_attribution) moves its credit at once, so what is calculated from now on is right. A report that
--     is already stored stays as it is.
--  4. sales_performance_get and sales_performance_list answer a stored period from its reports; anything else is calculated as before.
--     New: sales_performance_history (a person's stored reports), sales_performance_report_get (one report with its versions).
--  5. sales_performance_report_correct: the Managing Director has a report calculated again, with a reason. Nobody can type in a figure or a score.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.sales_performance_reports (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('DAY', 'WEEK', 'MONTH')),
  from_day date not null,
  to_day date not null,
  version smallint not null default 1 check (version > 0),
  sales_role text not null,
  department_id uuid references public.departments (id) on delete set null,
  department_name text,                                 -- as it was called then
  team_id uuid references public.teams (id) on delete set null,
  team_name text,
  figures jsonb not null,
  categories jsonb not null,                            -- each category with its targets, weight and points
  policy jsonb not null,                                -- the weights and rating limits it was made with
  activity_points numeric not null,
  activity_max numeric not null,
  result_points numeric not null,
  result_max numeric not null,
  coverage numeric not null,
  score numeric,
  rating text not null,
  reason text,                                          -- of a correction
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,                            -- a newer version exists
  constraint sales_performance_reports_days check (to_day >= from_day),
  constraint sales_performance_reports_reason check ((version = 1) = (reason is null)),
  constraint sales_performance_reports_version unique (profile_id, kind, from_day, version)
);
create unique index if not exists sales_performance_reports_current_key on public.sales_performance_reports (profile_id, kind, from_day) where superseded_at is null;
create index if not exists sales_performance_reports_period_idx on public.sales_performance_reports (kind, from_day) where superseded_at is null;
alter table public.sales_performance_reports enable row level security;
revoke all on public.sales_performance_reports from public, anon, authenticated;

-- What may change on a stored report: it gets a newer version (once), and a reference becomes empty because the department, team or person was deleted
create or replace function private.tg_sp_reports_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_refs text[] := array['department_id', 'team_id', 'created_by'];
begin
  if old.superseded_at is null and new.superseded_at is not null and to_jsonb(new) - 'superseded_at' = to_jsonb(old) - 'superseded_at' then return new; end if;
  if to_jsonb(new) - v_refs = to_jsonb(old) - v_refs
     and not exists (select 1 from unnest(v_refs) k where to_jsonb(new) ->> k is not null and to_jsonb(new) ->> k is distinct from to_jsonb(old) ->> k) then return new; end if;
  raise exception 'FORBIDDEN: A stored report is never edited. A correction is a new version.' using errcode = '42501';
end $$;
revoke all on function private.tg_sp_reports_guard() from public, anon, authenticated;
drop trigger if exists sales_performance_reports_guard on public.sales_performance_reports;
create trigger sales_performance_reports_guard before update on public.sales_performance_reports for each row execute function private.tg_sp_reports_guard();

create table if not exists public.sales_performance_runs (
  kind text not null check (kind in ('START', 'DAY', 'WEEK', 'MONTH')),      -- START: one row, the day the recording of reports began
  from_day date not null,
  to_day date not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  people integer not null default 0,
  skipped boolean not null default false,               -- a Sunday or holiday: no daily report
  failed uuid[] not null default '{}',                  -- people whose report could not be calculated (the reason is in the audit log, SP_ERROR)
  primary key (kind, from_day)
);
create unique index if not exists sales_performance_runs_start_key on public.sales_performance_runs ((true)) where kind = 'START';
alter table public.sales_performance_runs enable row level security;
revoke all on public.sales_performance_runs from public, anon, authenticated;
insert into public.sales_performance_runs (kind, from_day, to_day, finished_at) select 'START', private.sm_day(now()), private.sm_day(now()), now()
 where not exists (select 1 from public.sales_performance_runs where kind = 'START');

-- ---------------------------------------------------------------------------
-- 2. Storing the periods that are over
-- ---------------------------------------------------------------------------
create or replace function private.sp_report_store(p_people uuid[], p_kind text, p_from date, p_to date)
returns integer language plpgsql security definer set search_path = '' set jit = off as $$
declare
  n integer;
begin
  insert into public.sales_performance_reports (profile_id, kind, from_day, to_day, sales_role, department_id, department_name, team_id, team_name, figures, categories, policy,
                                                activity_points, activity_max, result_points, result_max, coverage, score, rating)
  select e.profile_id, p_kind, p_from, p_to, e.sales_role, x.department_id, d.name, x.team_id, t.name, e.figures, e.categories, private.sp_policy_json(private.sp_policy(p_to)) - 'setBy',
         e.activity_points, e.activity_max, e.result_points, e.result_max, e.coverage, e.score, e.rating
    from private.sp_evaluate(p_people, p_kind, p_from, p_to) e join public.profiles x on x.id = e.profile_id
    left join public.departments d on d.id = x.department_id left join public.teams t on t.id = x.team_id
   where e.sales_role is not null
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.sp_report_store(uuid[], text, date, date) from public, anon, authenticated;

-- p_seconds: no new period is started after that time, so that catching up after a stop never keeps the 5-minute run waiting
create or replace function public.sales_performance_reports_run(p_now timestamptz default now(), p_limit integer default 40, p_seconds integer default 2)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := least(private.sm_day(p_now), private.sm_day(now()));
  v_left integer := least(greatest(coalesce(p_limit, 40), 1), 200);
  v_start date;
  v_ids uuid[];
  v_id uuid;
  v_ask integer;
  v_stored integer := 0;
  v_periods integer := 0;
  v_failed integer := 0;
  v_more boolean := false;
  v_until timestamptz := clock_timestamp() + make_interval(secs => least(greatest(coalesce(p_seconds, 2), 1), 300));
  w record;
begin
  -- not before 6:00: calls and follow-ups of the evening are still being synchronised, and Accounts and the teams finish the day
  if (p_now at time zone 'Asia/Kolkata')::time < time '06:00' then return jsonb_build_object('stored', 0, 'periods', 0, 'failed', 0, 'more', false, 'skipped', 'TOO_EARLY'); end if;
  if not pg_try_advisory_xact_lock(hashtext('sales_performance_reports_run')) then
    return jsonb_build_object('stored', 0, 'periods', 0, 'failed', 0, 'more', false, 'skipped', 'BUSY');
  end if;
  select r.from_day into v_start from public.sales_performance_runs r where r.kind = 'START';
  if v_start is null then return jsonb_build_object('stored', 0, 'periods', 0, 'failed', 0, 'more', false, 'skipped', 'NOT_STARTED'); end if;

  -- every period that ended since the start and is not done, the oldest first
  for w in
    select q.kind, q.from_day, q.to_day from (
      select 'DAY'::text as kind, d::date as from_day, d::date as to_day, 1 as rank from generate_series(v_start::timestamp, (v_today - 1)::timestamp, interval '1 day') d
      union all
      select 'WEEK', d::date, d::date + 6, 2 from generate_series(date_trunc('week', v_start::timestamp), (v_today - 7)::timestamp, interval '7 days') d
      union all
      select 'MONTH', d::date, (d + interval '1 month')::date - 1, 3 from generate_series(date_trunc('month', v_start::timestamp), (v_today - 1)::timestamp, interval '1 month') d
       where (d + interval '1 month')::date <= v_today) q
     where not exists (select 1 from public.sales_performance_runs r where r.kind = q.kind and r.from_day = q.from_day and r.finished_at is not null)
     order by q.to_day, q.rank
  loop
    if v_left <= 0 or clock_timestamp() > v_until then v_more := true; exit; end if;
    insert into public.sales_performance_runs (kind, from_day, to_day) values (w.kind, w.from_day, w.to_day) on conflict do nothing;
    if w.kind = 'DAY' and not private.office_working_day(w.from_day) then
      update public.sales_performance_runs r set finished_at = now(), skipped = true where r.kind = w.kind and r.from_day = w.from_day;
      continue;
    end if;
    v_ask := v_left;
    select coalesce(array_agg(c.id), '{}') into v_ids from (
      select p.id from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES'
       where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and private.sm_day(coalesce(p.approved_at, p.created_at)) <= w.to_day and private.sm_role_of(p.id) is not null
         and not exists (select 1 from public.sales_performance_reports r where r.profile_id = p.id and r.kind = w.kind and r.from_day = w.from_day)
         and not exists (select 1 from public.sales_performance_runs r where r.kind = w.kind and r.from_day = w.from_day and p.id = any (r.failed))
       order by p.id limit v_ask) c;
    if cardinality(v_ids) > 0 then
      begin
        v_stored := v_stored + private.sp_report_store(v_ids, w.kind, w.from_day, w.to_day);
      exception when others then      -- one by one, so that one person's data does not keep everybody else's report away
        foreach v_id in array v_ids loop
          begin
            v_stored := v_stored + private.sp_report_store(array[v_id], w.kind, w.from_day, w.to_day);
          exception when others then
            v_failed := v_failed + 1;
            update public.sales_performance_runs r set failed = r.failed || v_id where r.kind = w.kind and r.from_day = w.from_day;
            insert into public.audit_logs (action, entity_type, entity_id, metadata)
            values ('SP_ERROR', 'sales_performance', v_id, jsonb_build_object('job', 'REPORT', 'kind', w.kind, 'from', w.from_day, 'error', left(sqlerrm, 300)));
          end;
        end loop;
      end;
      v_left := v_left - cardinality(v_ids);
    end if;
    if cardinality(v_ids) < v_ask then
      v_periods := v_periods + 1;
      update public.sales_performance_runs r set finished_at = now(),
             people = (select count(*) from public.sales_performance_reports q where q.kind = w.kind and q.from_day = w.from_day and q.version = 1)
       where r.kind = w.kind and r.from_day = w.from_day;
    end if;
  end loop;
  return jsonb_build_object('stored', v_stored, 'periods', v_periods, 'failed', v_failed, 'more', v_more or v_left <= 0);
end $$;
revoke all on function public.sales_performance_reports_run(timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.sales_performance_reports_run(timestamptz, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 3. A sale that moves between Sales and Support
-- ---------------------------------------------------------------------------
-- (as in 20270618000100, and: the division and department of a credit follow the attribution of its order, and nothing else)
create or replace function private.tg_sp_credits_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_people text[] := array['closer_id', 'closer_role', 'closer_department_id', 'closer_team_id'];
  v_refs text[] := array['department_id', 'closer_id', 'closer_department_id', 'closer_team_id', 'telecaller_id', 'telecaller_department_id', 'telecaller_team_id'];
  v_order text[] := array['division', 'department_id'];
begin
  if old.closer_id is null and new.closer_id is not null and to_jsonb(new) - v_people = to_jsonb(old) - v_people then return new; end if;
  if to_jsonb(new) - v_refs = to_jsonb(old) - v_refs
     and not exists (select 1 from unnest(v_refs) k where to_jsonb(new) ->> k is not null and to_jsonb(new) ->> k is distinct from to_jsonb(old) ->> k) then return new; end if;
  if to_jsonb(new) - v_order = to_jsonb(old) - v_order
     and exists (select 1 from private.sp_payment_facts(new.payment_source, new.payment_id) f where f.division = new.division and f.department_id is not distinct from new.department_id) then return new; end if;
  raise exception 'FORBIDDEN: A payment credit is never edited. A reversal is a new row.' using errcode = '42501';
end $$;
revoke all on function private.tg_sp_credits_guard() from public, anon, authenticated;

create or replace function private.tg_sp_attribution_credit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.order_key = 'SALE:' || new.customer_id::text then
      update public.sales_performance_credits x set division = new.division, department_id = new.department_id
       where x.customer_id = new.customer_id and x.payment_source = 'CUSTOMER_PAYMENT' and (x.division, x.department_id) is distinct from (new.division, new.department_id);
    elsif new.order_key like 'INV:%' then
      update public.sales_performance_credits x set division = new.division, department_id = new.department_id
       where x.customer_id = new.customer_id and x.payment_source = 'INVOICE_PAYMENT' and (x.division, x.department_id) is distinct from (new.division, new.department_id)
         and exists (select 1 from public.invoice_payments p where p.id = x.payment_id and 'INV:' || p.invoice_id::text = new.order_key);
    end if;
  exception when others then      -- the attribution comes first: it is never refused because of a report
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    values ('SP_ERROR', 'sales_performance', new.customer_id, jsonb_build_object('job', 'ATTRIBUTION', 'error', left(sqlerrm, 300)));
  end;
  return null;
end $$;
revoke all on function private.tg_sp_attribution_credit() from public, anon, authenticated;
drop trigger if exists sp_attribution_credit on public.revenue_attributions;
create trigger sp_attribution_credit after insert or update of division, department_id on public.revenue_attributions for each row execute function private.tg_sp_attribution_credit();

-- the sales that were moved between stage 1 and now
update public.sales_performance_credits x set division = f.division, department_id = f.department_id
  from (select y.id, z.division, z.department_id from public.sales_performance_credits y
          join public.revenue_attributions a on a.customer_id = y.customer_id and a.source = 'MANUAL' cross join lateral private.sp_payment_facts(y.payment_source, y.payment_id) z) f
 where f.id = x.id and (x.division, x.department_id) is distinct from (f.division, f.department_id);

-- ---------------------------------------------------------------------------
-- 4. Reading
-- ---------------------------------------------------------------------------
create or replace function private.sp_report_json(r public.sales_performance_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('evaluated', true, 'period', private.sp_period_json(r.kind, r.from_day, r.to_day), 'generatedAt', r.created_at,
      'report', jsonb_build_object('id', r.id, 'version', r.version, 'current', r.superseded_at is null, 'createdAt', r.created_at,
        'correction', case when r.version > 1 then jsonb_build_object('reason', r.reason, 'at', r.created_at, 'by', (select p.full_name from public.profiles p where p.id = r.created_by)) end),
      'employee', jsonb_build_object('id', r.profile_id, 'name', (select p.full_name from public.profiles p where p.id = r.profile_id), 'salesRole', r.sales_role, 'departmentId', r.department_id,
        'departmentName', r.department_name, 'teamId', r.team_id, 'teamName', r.team_name),
      'categories', r.categories, 'figures', r.figures, 'policy', r.policy)
    || private.sp_score_json(r.score, r.rating, r.coverage, r.activity_points, r.activity_max, r.result_points, r.result_max)
$$;
revoke all on function private.sp_report_json(public.sales_performance_reports) from public, anon, authenticated;

-- (as in 20270619000100, and: a stored report is answered as it was stored; whoever may see the department a report was made in may see it, also after the person moved)
create or replace function public.sales_performance_get(p_profile uuid default null, p_kind text default 'MONTH', p_day date default null, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_id uuid := coalesce(p_profile, auth.uid());
  x public.profiles;
  w record;
  e record;
  b record;
  r public.sales_performance_reports;
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into x from public.profiles p where p.id = v_id;
  select * into w from private.sp_period(p_kind, p_day, p_from, p_to);
  select * into r from public.sales_performance_reports q where q.profile_id = v_id and q.kind = w.o_kind and q.from_day = w.o_from and q.superseded_at is null;
  if x.id is null or not coalesce(x.id = auth.uid() or private.perf_visible(x.id, x.department_id) or (r.id is not null and private.perf_visible(x.id, r.department_id)), false) then
    raise exception 'NOT_FOUND: You cannot see this person''s Sales performance.' using errcode = 'P0002';      -- one answer for both: it does not tell who exists
  end if;
  select * into e from private.sp_evaluate(case when r.id is null and private.sm_role_of(x.id) is not null then array[x.id] else '{}'::uuid[] end, w.o_kind, w.o_from, w.o_to);
  if r.id is null and private.sm_role_of(x.id) is null then
    return jsonb_build_object('evaluated', false, 'period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'employee', jsonb_build_object('id', x.id, 'name', x.full_name));
  end if;
  select q.figures, q.score, q.rating, q.coverage, q.activity_points, q.activity_max, q.result_points, q.result_max into b
    from public.sales_performance_reports q where q.profile_id = x.id and q.kind = w.o_kind and q.from_day = w.o_prev_from and q.superseded_at is null;
  if not found then
    select v.figures, v.score, v.rating, v.coverage, v.activity_points, v.activity_max, v.result_points, v.result_max into b from private.sp_evaluate(array[x.id], w.o_kind, w.o_prev_from, w.o_prev_to) v;
  end if;
  return case when r.id is not null then private.sp_report_json(r) else
      jsonb_build_object('evaluated', true, 'period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'generatedAt', now(), 'report', null,
        'employee', jsonb_build_object('id', x.id, 'name', x.full_name, 'salesRole', e.sales_role, 'departmentId', x.department_id,
          'departmentName', (select d.name from public.departments d where d.id = x.department_id), 'teamId', x.team_id, 'teamName', (select t.name from public.teams t where t.id = x.team_id)),
        'categories', e.categories, 'figures', e.figures, 'policy', private.sp_policy_json(private.sp_policy(least(w.o_to, private.sm_day(now())))) - 'setBy')
      || private.sp_score_json(e.score, e.rating, e.coverage, e.activity_points, e.activity_max, e.result_points, e.result_max) end
    || jsonb_build_object('previous', jsonb_build_object('from', w.o_prev_from, 'to', w.o_prev_to, 'figures', b.figures)
                  || private.sp_score_json(b.score, b.rating, b.coverage, b.activity_points, b.activity_max, b.result_points, b.result_max),
      'change', (select case when z.now is not null and b.score is not null then jsonb_build_object('points', z.now - b.score, 'percent', case when b.score > 0 then round((z.now - b.score) * 100 / b.score, 1) end) end
                   from (select case when r.id is not null then r.score else e.score end as now) z));
end $$;
revoke all on function public.sales_performance_get(uuid, text, date, date, date) from public, anon;
grant execute on function public.sales_performance_get(uuid, text, date, date, date) to authenticated;

-- (as in 20270619000100, and: a period whose reports are stored is answered from them, with the department, team and role of that time)
-- The people the caller may see, with their scores: a Team Lead their own people, a Department Head their department, a CEO the departments they manage, HR and the
-- Managing Director everybody. Anybody else sees themselves.
create or replace function public.sales_performance_list(p_kind text default 'MONTH', p_day date default null, p_from date default null, p_to date default null, p_department uuid default null,
  p_team uuid default null, p_role text default null, p_sort text default 'SCORE', p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  w record;
  v_sort text := upper(coalesce(p_sort, 'SCORE'));
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_ids uuid[] := '{}';
  v_reports uuid[] := '{}';
  v_run public.sales_performance_runs;
  v_deps uuid[] := '{}';
  v_teams uuid[] := '{}';
  v_whose uuid[];
  v_cut date;
  v_places boolean := private.my_role() not in ('TEAM_HEAD', 'TEAM_MEMBER') and p_role is null;      -- totals by department or team, not by person
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if p_role is not null and p_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER') then
    raise exception 'VALIDATION_ERROR: Choose a Sales role from the list.' using errcode = 'P0001';
  end if;
  if v_sort not in ('SCORE', 'LOWEST', 'NAME', 'CONVERSIONS', 'REVENUE') then raise exception 'VALIDATION_ERROR: Choose how to sort the list.' using errcode = 'P0001'; end if;
  select * into w from private.sp_period(p_kind, p_day, p_from, p_to);
  v_cut := least(w.o_to, private.sm_day(now()));
  select * into v_run from public.sales_performance_runs q where q.kind = w.o_kind and q.from_day = w.o_from and q.finished_at is not null and not q.skipped;
  if v_run.kind is not null then
    -- (a Team Lead: their people of today, as everywhere; the others: who was in the department then)
    select coalesce(array_agg(q.id), '{}'), coalesce(array_agg(q.profile_id), '{}') into v_reports, v_ids
      from public.sales_performance_reports q join public.profiles p on p.id = q.profile_id
     where q.kind = w.o_kind and q.from_day = w.o_from and q.superseded_at is null and (p_department is null or private.base_department(q.department_id) = private.base_department(p_department))
       and (p_team is null or q.team_id = p_team) and (p_role is null or q.sales_role = p_role)
       and private.perf_visible(q.profile_id, case when private.my_role() = 'TEAM_HEAD' then p.department_id else q.department_id end);
  else
    select coalesce(array_agg(p.id), '{}') into v_ids from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES'
     where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and (p_department is null or private.base_department(p.department_id) = private.base_department(p_department))
       and (p_team is null or p.team_id = p_team) and private.sm_role_of(p.id) is not null and (p_role is null or private.sm_role_of(p.id) = p_role)
       and private.perf_visible(p.id, p.department_id);
  end if;
  -- whose sales the totals hold: everything the department (or team) sold in those days, also by people who have left it since. A Team Lead, and a list of one role: the
  -- people of the list only
  if v_places then
    if p_team is not null then
      select coalesce(array_agg(t.id), '{}') into v_teams from public.teams t where t.id = p_team and t.division = 'SALES' and private.perf_visible(null::uuid, t.department_id)
         and (p_department is null or private.base_department(t.department_id) = private.base_department(p_department));
    else
      select coalesce(array_agg(d.id), '{}') into v_deps from public.departments d where d.facet_of is null and (p_department is null or d.id = private.base_department(p_department))
         and private.perf_visible(null::uuid, d.id);
    end if;
  end if;

  v_whose := v_ids || case when private.my_role() = 'TEAM_HEAD' and p_team is null and p_role is null then array[auth.uid()] else '{}'::uuid[] end;     -- a Team Lead's own sales too

  return (
    with ev as materialized (
      select e.*, p.full_name, p.department_id, p.team_id, d.name as department_name, t.name as team_name, null::jsonb as report
        from private.sp_evaluate(case when v_run.kind is null then v_ids else '{}'::uuid[] end, w.o_kind, w.o_from, w.o_to) e join public.profiles p on p.id = e.profile_id
        left join public.departments d on d.id = p.department_id left join public.teams t on t.id = p.team_id
      union all
      select q.profile_id, q.sales_role, q.figures, q.categories, q.activity_points, q.activity_max, q.result_points, q.result_max, q.coverage, q.score, q.rating,
             p.full_name, q.department_id, q.team_id, q.department_name, q.team_name, jsonb_build_object('id', q.id, 'version', q.version, 'correctedAt', case when q.version > 1 then q.created_at end)
        from public.sales_performance_reports q join public.profiles p on p.id = q.profile_id where q.id = any (v_reports)),
    sales as materialized (select s.* from private.sp_sales(w.o_from, v_cut) s),
    ranked as (
      select e.*, row_number() over (order by
          case when v_sort = 'NAME' then lower(e.full_name) end, case when v_sort in ('SCORE', 'LOWEST') and e.rating = 'NOT_ENOUGH_DATA' then 1 else 0 end,
          case when v_sort = 'SCORE' then e.score end desc nulls last, case when v_sort = 'LOWEST' then e.score end nulls last,
          case when v_sort = 'CONVERSIONS' then (e.figures ->> 'conversions')::numeric when v_sort = 'REVENUE' then (e.figures ->> 'verifiedRevenue')::numeric end desc nulls last,
          lower(e.full_name), e.profile_id) as rn
        from ev e)
    select jsonb_build_object('period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'generatedAt', coalesce(v_run.finished_at, now()), 'stored', v_run.kind is not null,
        'failed', (select count(*) from public.profiles p where p.id = any (v_run.failed) and private.perf_visible(p.id, p.department_id)), 'page', v_page, 'pageSize', v_size, 'total', (select count(*) from ev),
      'items', coalesce((select jsonb_agg(jsonb_build_object('employee', jsonb_build_object('id', r.profile_id, 'name', r.full_name, 'salesRole', r.sales_role, 'departmentId', r.department_id,
            'departmentName', r.department_name, 'teamId', r.team_id, 'teamName', r.team_name), 'categories', r.categories, 'figures', r.figures, 'report', r.report)
          || private.sp_score_json(r.score, r.rating, r.coverage, r.activity_points, r.activity_max, r.result_points, r.result_max) order by r.rn)
          from ranked r where r.rn > (v_page - 1) * v_size and r.rn <= v_page * v_size), '[]'::jsonb),
      'totals', (select private.sp_sales_json(sum(s.step), sum(s.amount) filter (where s.amount > 0), sum(s.amount) filter (where s.amount < 0)) from sales s
                  where case when v_places then s.teams && v_teams or s.departments && v_deps else s.people && v_whose end)
        || (select jsonb_build_object('people', count(*), 'rated', count(*) filter (where e.rating <> 'NOT_ENOUGH_DATA'),
                   'averageScore', round(avg(e.score) filter (where e.rating <> 'NOT_ENOUGH_DATA'), 1)) from ev e)
        || jsonb_build_object('ratings', coalesce((select jsonb_object_agg(q.rating, q.n) from (select e.rating, count(*) as n from ev e group by e.rating) q), '{}'::jsonb)),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('teamId', q.team_id, 'teamName', q.team_name, 'departmentId', q.department_id, 'departmentName', q.department_name, 'people', q.n,
            'averageScore', q.avg)
          || (select private.sp_sales_json(sum(s.step), sum(s.amount) filter (where s.amount > 0), sum(s.amount) filter (where s.amount < 0)) from sales s
               where case when v_places then q.team_id = any (s.teams) else s.people && q.ids end)
          order by q.department_name, q.team_name)
          from (select e.team_id, e.team_name, e.department_id, e.department_name, count(*) as n, round(avg(e.score) filter (where e.rating <> 'NOT_ENOUGH_DATA'), 1) as avg, array_agg(e.profile_id) as ids
                  from ev e group by 1, 2, 3, 4) q), '[]'::jsonb)));
end $$;
revoke all on function public.sales_performance_list(text, date, date, date, uuid, uuid, text, text, integer, integer) from public, anon;
grant execute on function public.sales_performance_list(text, date, date, date, uuid, uuid, text, text, integer, integer) to authenticated;

-- A person's stored reports, the newest first: of themselves (p_profile empty), or of somebody the caller may see
create or replace function public.sales_performance_history(p_profile uuid default null, p_kind text default 'MONTH', p_page integer default 1, p_page_size integer default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := coalesce(p_profile, auth.uid());
  v_kind text := upper(coalesce(p_kind, 'MONTH'));
  v_size integer := least(greatest(coalesce(p_page_size, 12), 1), 100);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_deps uuid[];
  x public.profiles;
  v_all boolean;
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if v_kind not in ('DAY', 'WEEK', 'MONTH') then raise exception 'VALIDATION_ERROR: Choose days, weeks or months.' using errcode = 'P0001'; end if;
  select * into x from public.profiles p where p.id = v_id;
  v_all := x.id is not null and coalesce(x.id = auth.uid() or private.perf_visible(x.id, x.department_id), false);
  if not v_all then      -- somebody who has left the caller's department: the reports that were made in it
    select array_agg(d.id) into v_deps from (select distinct r.department_id as id from public.sales_performance_reports r where r.profile_id = v_id) d where private.perf_visible(v_id, d.id);
    if v_deps is null then raise exception 'NOT_FOUND: You cannot see this person''s Sales performance.' using errcode = 'P0002'; end if;
  end if;
  return (
    with mine as materialized (
      select r.* from public.sales_performance_reports r where r.profile_id = v_id and r.kind = v_kind and r.superseded_at is null and (v_all or r.department_id = any (v_deps))),
    paged as (select m.* from mine m order by m.from_day desc limit v_size offset (v_page - 1) * v_size)
    select jsonb_build_object('employee', jsonb_build_object('id', x.id, 'name', x.full_name), 'kind', v_kind, 'page', v_page, 'pageSize', v_size, 'total', (select count(*) from mine),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'from', g.from_day, 'to', g.to_day, 'version', g.version, 'correctedAt', case when g.version > 1 then g.created_at end,
            'salesRole', g.sales_role, 'departmentName', g.department_name, 'teamName', g.team_name, 'conversions', g.figures -> 'conversions', 'verifiedRevenue', g.figures -> 'verifiedRevenue')
          || private.sp_score_json(g.score, g.rating, g.coverage, g.activity_points, g.activity_max, g.result_points, g.result_max) order by g.from_day desc) from paged g), '[]'::jsonb)));
end $$;
revoke all on function public.sales_performance_history(uuid, text, integer, integer) from public, anon;
grant execute on function public.sales_performance_history(uuid, text, integer, integer) to authenticated;

-- One stored report, an old version too, with the list of its versions
create or replace function public.sales_performance_report_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.sales_performance_reports;
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into r from public.sales_performance_reports q where q.id = p_id;
  if r.id is null or not coalesce(r.profile_id = auth.uid() or private.perf_visible(r.profile_id, r.department_id)
                                  or private.perf_visible(r.profile_id, (select p.department_id from public.profiles p where p.id = r.profile_id)), false) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0002';
  end if;
  return private.sp_report_json(r) || jsonb_build_object('versions', (
    select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'current', v.superseded_at is null, 'score', v.score, 'rating', v.rating, 'createdAt', v.created_at, 'reason', v.reason,
             'by', (select p.full_name from public.profiles p where p.id = v.created_by)) order by v.version desc)
      from public.sales_performance_reports v where v.profile_id = r.profile_id and v.kind = r.kind and v.from_day = r.from_day));
end $$;
revoke all on function public.sales_performance_report_get(uuid) from public, anon;
grant execute on function public.sales_performance_report_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Correction
-- ---------------------------------------------------------------------------
-- The report is calculated again from what the CRM knows now (a leave approved late, a demo closed late, a sale moved to Support), with the targets, weights and limits that
-- were in force in the period. p_preview: what it would become; nothing is written.
create or replace function public.sales_performance_report_correct(p_id uuid, p_reason text default null, p_preview boolean default false)
returns jsonb language plpgsql security definer set search_path = '' set jit = off as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  o public.sales_performance_reports;
  n public.sales_performance_reports;
  x public.profiles;
  e record;
  v_changed boolean;
begin
  if auth.uid() is null or not coalesce(private.is_super_admin(), false) then
    raise exception 'FORBIDDEN: Only the Managing Director can correct a Sales performance report.' using errcode = '42501';
  end if;
  select * into o from public.sales_performance_reports r where r.id = p_id for update;
  if o.id is null then raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0002'; end if;
  if o.superseded_at is not null then raise exception 'CONFLICT: This report has already been corrected. Open the newest version.' using errcode = 'P0001'; end if;
  if not coalesce(p_preview, false) and (length(v_reason) < 5 or length(v_reason) > 500) then
    raise exception 'VALIDATION_ERROR: Say why the report is corrected (5 to 500 characters).' using errcode = 'P0001';
  end if;
  -- the calculation reads the person's role, department and team as they are now: after a move the targets would be the wrong ones
  select * into x from public.profiles p where p.id = o.profile_id;
  if private.sm_role_of(o.profile_id) is distinct from o.sales_role or x.department_id is distinct from o.department_id or x.team_id is distinct from o.team_id then
    raise exception 'CONFLICT: This person has changed role, department or team since, or has left. The report stays as it is.' using errcode = 'P0001';
  end if;
  select * into e from private.sp_evaluate(array[o.profile_id], o.kind, o.from_day, o.to_day);
  n := o;
  n.figures := e.figures; n.categories := e.categories; n.policy := private.sp_policy_json(private.sp_policy(o.to_day)) - 'setBy';
  n.activity_points := e.activity_points; n.activity_max := e.activity_max; n.result_points := e.result_points; n.result_max := e.result_max;
  n.coverage := e.coverage; n.score := e.score; n.rating := e.rating;
  v_changed := (n.figures, n.categories, n.policy, n.score, n.rating) is distinct from (o.figures, o.categories, o.policy, o.score, o.rating);
  if coalesce(p_preview, false) then
    return jsonb_build_object('changed', v_changed, 'before', private.sp_report_json(o), 'after', private.sp_report_json(n) - 'report' - 'generatedAt');
  end if;
  if not v_changed then raise exception 'CONFLICT: Calculated again, this report is the same. There is nothing to correct.' using errcode = 'P0001'; end if;
  update public.sales_performance_reports set superseded_at = now() where id = o.id;
  n.id := gen_random_uuid(); n.version := o.version + 1; n.reason := v_reason; n.created_by := auth.uid(); n.created_at := now();
  insert into public.sales_performance_reports select n.*;
  perform private.write_audit('SP_REPORT_CORRECTED', 'sales_performance', n.id, o.department_id, o.team_id,
    jsonb_build_object('employee', o.profile_id, 'kind', o.kind, 'from', o.from_day, 'version', n.version, 'reason', v_reason,
                       'before', jsonb_build_object('score', o.score, 'rating', o.rating), 'after', jsonb_build_object('score', n.score, 'rating', n.rating)));
  return public.sales_performance_report_get(n.id);
end $$;
revoke all on function public.sales_performance_report_correct(uuid, text, boolean) from public, anon;
grant execute on function public.sales_performance_report_correct(uuid, text, boolean) to authenticated;

notify pgrst, 'reload schema';

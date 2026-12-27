-- =============================================================================
-- Sales performance evaluation, stage 6: what the managers' screen reads (docs/SALES_PERFORMANCE.md, docs/SALES_PERFORMANCE_PLAN.md)
--
-- Run after 20270629000100_sales_performance_reports.sql. Safe to run twice. Read functions only: no table, no stored figure and no score changes.
--
-- 1. sales_performance_overview takes the place of sales_performance_list, which nothing in the application calls yet, and also answers: who is below a target, departments
--    and Sales roles side by side, how many people reach the target of each part of the score, and which departments and teams the caller can choose from.
--    (A new name, not one more parameter: running an older migration again would otherwise leave two forms of one function, and every call of it would fail as ambiguous.)
-- 2. sales_performance_targets: the targets, weights and rating limits in force today, to read, for the people who manage somebody. Only the Managing Director changes them.
--
-- Who sees whom does not change (private.perf_visible).
-- =============================================================================
do $$
begin
  if to_regprocedure('public.sales_performance_report_correct(uuid, text, boolean)') is null then
    raise exception 'PREREQUISITE_MISSING: run supabase/migrations/20270629000100_sales_performance_reports.sql first. Nothing was changed.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. The list
-- ---------------------------------------------------------------------------
-- The parts of the score whose target is not reached (until today, in a period that is not over). A part that does not apply is not in it.
create or replace function private.sp_below(p_categories jsonb)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(c ->> 'key' order by n), '{}') from jsonb_array_elements(p_categories) with ordinality x(c, n)
   where (c ->> 'applicable')::boolean
     and exists (select 1 from jsonb_array_elements(c -> 'items') i where (i ->> 'target')::numeric > 0 and coalesce((i ->> 'actual')::numeric, 0) < (i ->> 'target')::numeric)
$$;
revoke all on function private.sp_below(jsonb) from public, anon, authenticated;

-- HR reads like the Managing Director or like the head of their department, whatever their own place in the HR team is
create or replace function private.sp_scope()
returns text language sql stable security definer set search_path = '' as $$
  select case when private.is_hr_leadership() then 'COMPANY' when private.department_hr_scope() is not null or private.my_role() = 'DEPARTMENT_HEAD' then 'DEPARTMENT'
              when private.my_role() = 'TEAM_HEAD' then 'TEAM' else 'SELF' end
$$;
revoke all on function private.sp_scope() from public, anon, authenticated;

-- (sales_performance_list of 20270629000100, and: p_show, below, departments, roles, targets, options, scope; and HR has the totals of a department whatever their own role)
drop function if exists public.sales_performance_list(text, date, date, date, uuid, uuid, text, text, integer, integer);
create or replace function public.sales_performance_overview(p_kind text default 'MONTH', p_day date default null, p_from date default null, p_to date default null, p_department uuid default null,
  p_team uuid default null, p_role text default null, p_sort text default 'SCORE', p_page integer default 1, p_page_size integer default 25, p_show text default 'ALL')
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  w record;
  v_sort text := upper(coalesce(p_sort, 'SCORE'));
  v_show text := upper(coalesce(p_show, 'ALL'));
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_scope text;
  v_ids uuid[] := '{}';
  v_reports uuid[] := '{}';
  v_run public.sales_performance_runs;
  v_deps uuid[] := '{}';
  v_teams uuid[] := '{}';
  v_whose uuid[];
  v_cut date;
  v_places boolean;      -- totals by department or team, not by person
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if p_role is not null and p_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER') then
    raise exception 'VALIDATION_ERROR: Choose a Sales role from the list.' using errcode = 'P0001';
  end if;
  if v_sort not in ('SCORE', 'LOWEST', 'NAME', 'CONVERSIONS', 'REVENUE') then raise exception 'VALIDATION_ERROR: Choose how to sort the list.' using errcode = 'P0001'; end if;
  if v_show not in ('ALL', 'BELOW_TARGET', 'OUTSTANDING', 'EXCELLENT', 'GOOD', 'NEEDS_IMPROVEMENT', 'REQUIRES_ATTENTION', 'NOT_ENOUGH_DATA') then
    raise exception 'VALIDATION_ERROR: Choose whom to show.' using errcode = 'P0001';
  end if;
  select * into w from private.sp_period(p_kind, p_day, p_from, p_to);
  v_scope := private.sp_scope();
  v_places := v_scope in ('COMPANY', 'DEPARTMENT') and p_role is null;
  v_cut := least(w.o_to, private.sm_day(now()));
  select * into v_run from public.sales_performance_runs q where q.kind = w.o_kind and q.from_day = w.o_from and q.finished_at is not null and not q.skipped;
  if v_run.kind is not null then
    -- (a Team Lead: their people of today, as everywhere; the others: who was in the department then)
    select coalesce(array_agg(q.id), '{}'), coalesce(array_agg(q.profile_id), '{}') into v_reports, v_ids
      from public.sales_performance_reports q join public.profiles p on p.id = q.profile_id
     where q.kind = w.o_kind and q.from_day = w.o_from and q.superseded_at is null and (p_department is null or private.base_department(q.department_id) = private.base_department(p_department))
       and (p_team is null or q.team_id = p_team) and (p_role is null or q.sales_role = p_role)
       and private.perf_visible(q.profile_id, case when v_scope = 'TEAM' then p.department_id else q.department_id end);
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

  v_whose := v_ids || case when v_scope = 'TEAM' and p_team is null and p_role is null then array[auth.uid()] else '{}'::uuid[] end;     -- a Team Lead's own sales too

  return (
    with ev as materialized (
      select x.*, coalesce(b.id, a.id) as base_id, coalesce(case when b.id is null then x.department_name end, b.name, a.name) as base_name, private.sp_below(x.categories) as below from (
        select e.*, p.full_name, p.department_id, p.team_id, d.name as department_name, t.name as team_name, null::jsonb as report
          from private.sp_evaluate(case when v_run.kind is null then v_ids else '{}'::uuid[] end, w.o_kind, w.o_from, w.o_to) e join public.profiles p on p.id = e.profile_id
          left join public.departments d on d.id = p.department_id left join public.teams t on t.id = p.team_id
        union all
        select q.profile_id, q.sales_role, q.figures, q.categories, q.activity_points, q.activity_max, q.result_points, q.result_max, q.coverage, q.score, q.rating,
               p.full_name, q.department_id, q.team_id, q.department_name, q.team_name, jsonb_build_object('id', q.id, 'version', q.version, 'correctedAt', case when q.version > 1 then q.created_at end)
          from public.sales_performance_reports q join public.profiles p on p.id = q.profile_id where q.id = any (v_reports)) x
        left join public.departments a on a.id = x.department_id left join public.departments b on b.id = a.facet_of),
    sales as materialized (select s.* from private.sp_sales(w.o_from, v_cut) s),
    -- one line for everybody, for each department, team and role
    grp as materialized (
      select g.grain, g.id, g.role, min(g.name) as name, min(g.department_id::text)::uuid as department_id, min(g.department_name) as department_name, array_agg(g.profile_id) as ids,
             jsonb_build_object('people', count(*), 'rated', count(*) filter (where g.rating <> 'NOT_ENOUGH_DATA'), 'averageScore', round(avg(g.score) filter (where g.rating <> 'NOT_ENOUGH_DATA'), 1),
               'belowTarget', count(*) filter (where g.below <> '{}')) as numbers
        from (select 'ALL' as grain, null::uuid as id, null::text as role, null::text as name, null::uuid as department_id, null::text as department_name, e.profile_id, e.rating, e.score, e.below from ev e
              union all select 'DEPARTMENT', e.base_id, null, e.base_name, null, null, e.profile_id, e.rating, e.score, e.below from ev e
              union all select 'TEAM', e.team_id, null, e.team_name, e.department_id, e.department_name, e.profile_id, e.rating, e.score, e.below from ev e
              union all select 'ROLE', null, e.sales_role, null, null, null, e.profile_id, e.rating, e.score, e.below from ev e) g
       group by g.grain, g.id, g.role),
    -- of the people a part of the score applies to: how many reach its target
    part as materialized (
      select g.grain, g.id, g.role, c ->> 'key' as key, count(*) as n, count(*) filter (where not (c ->> 'key') = any (e.below)) as met
        from grp g join ev e on e.profile_id = any (g.ids) and (g.grain <> 'TEAM' or e.team_id is not distinct from g.id) cross join lateral jsonb_array_elements(e.categories) c
       where (c ->> 'applicable')::boolean group by 1, 2, 3, 4),
    lines as materialized (
      select g.*, g.numbers || jsonb_build_object('targets', coalesce((select jsonb_object_agg(p.key, jsonb_build_object('met', p.met, 'of', p.n)) from part p
                                where p.grain = g.grain and p.id is not distinct from g.id and p.role is not distinct from g.role), '{}'::jsonb))
             || case when g.grain = 'ALL' then '{}'::jsonb else
                (select private.sp_sales_json(sum(s.step), sum(s.amount) filter (where s.amount > 0), sum(s.amount) filter (where s.amount < 0)) from sales s
                  where case when v_places and g.grain = 'TEAM' then g.id = any (s.teams) when v_places and g.grain = 'DEPARTMENT' and p_team is null then g.id = any (s.departments) else s.people && g.ids end) end as j
        from grp g),
    ranked as (
      select e.*, count(*) over () as n, row_number() over (order by
          case when v_sort = 'NAME' then lower(e.full_name) end, case when v_sort in ('SCORE', 'LOWEST') and e.rating = 'NOT_ENOUGH_DATA' then 1 else 0 end,
          case when v_sort = 'SCORE' then e.score end desc nulls last, case when v_sort = 'LOWEST' then e.score end nulls last,
          case when v_sort = 'CONVERSIONS' then (e.figures ->> 'conversions')::numeric when v_sort = 'REVENUE' then (e.figures ->> 'verifiedRevenue')::numeric end desc nulls last,
          lower(e.full_name), e.profile_id) as rn
        from ev e where v_show = 'ALL' or e.rating = v_show or (v_show = 'BELOW_TARGET' and e.below <> '{}'))
    select jsonb_build_object('period', private.sp_period_json(w.o_kind, w.o_from, w.o_to), 'generatedAt', coalesce(v_run.finished_at, now()), 'stored', v_run.kind is not null,
        'failed', (select count(*) from public.profiles p where p.id = any (v_run.failed) and private.perf_visible(p.id, p.department_id)), 'page', v_page, 'pageSize', v_size,
        'total', coalesce((select max(r.n) from ranked r), 0), 'scope', v_scope, 'canCorrect', coalesce(private.is_super_admin(), false),
      'items', coalesce((select jsonb_agg(jsonb_build_object('employee', jsonb_build_object('id', r.profile_id, 'name', r.full_name, 'salesRole', r.sales_role, 'departmentId', r.department_id,
            'departmentName', r.department_name, 'teamId', r.team_id, 'teamName', r.team_name), 'categories', r.categories, 'figures', r.figures, 'report', r.report, 'below', to_jsonb(r.below))
          || private.sp_score_json(r.score, r.rating, r.coverage, r.activity_points, r.activity_max, r.result_points, r.result_max) order by r.rn)
          from ranked r where r.rn > (v_page - 1) * v_size and r.rn <= v_page * v_size), '[]'::jsonb),
      'totals', (select private.sp_sales_json(sum(s.step), sum(s.amount) filter (where s.amount > 0), sum(s.amount) filter (where s.amount < 0)) from sales s
                  where case when v_places then s.teams && v_teams or s.departments && v_deps else s.people && v_whose end)
        || coalesce((select l.j from lines l where l.grain = 'ALL'), '{"people": 0, "rated": 0, "averageScore": null, "belowTarget": 0, "targets": {}}'::jsonb)
        || jsonb_build_object('ratings', coalesce((select jsonb_object_agg(q.rating, q.n) from (select e.rating, count(*) as n from ev e group by e.rating) q), '{}'::jsonb)),
      'departments', coalesce((select jsonb_agg(jsonb_build_object('departmentId', l.id, 'departmentName', l.name) || l.j order by l.name) from lines l where l.grain = 'DEPARTMENT'), '[]'::jsonb),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('teamId', l.id, 'teamName', l.name, 'departmentId', l.department_id, 'departmentName', l.department_name) || l.j
                                          order by l.department_name, l.name) from lines l where l.grain = 'TEAM'), '[]'::jsonb),
      'roles', coalesce((select jsonb_agg(jsonb_build_object('salesRole', l.role) || l.j order by l.role) from lines l where l.grain = 'ROLE'), '[]'::jsonb),
      -- what there is to choose from, whatever is chosen now
      'options', case when v_scope not in ('COMPANY', 'DEPARTMENT') then '{"departments": [], "teams": []}'::jsonb else (
        with o as materialized (select t.id, t.name, coalesce(d.facet_of, d.id) as dep from public.teams t join public.departments d on d.id = t.department_id
                                 where t.division = 'SALES' and private.perf_visible(null::uuid, t.department_id))
        select jsonb_build_object(
          'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d where d.id in (select o.dep from o)), '[]'::jsonb),
          'teams', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'departmentId', o.dep) order by o.name) from o), '[]'::jsonb))) end));
end $$;
revoke all on function public.sales_performance_overview(text, date, date, date, uuid, uuid, text, text, integer, integer, text) from public, anon;
grant execute on function public.sales_performance_overview(text, date, date, date, uuid, uuid, text, text, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The targets in force, to read
-- ---------------------------------------------------------------------------
create or replace function public.sales_performance_targets()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_deps uuid[];
begin
  if auth.uid() is null or private.my_role() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  -- the Sales departments the caller manages or reads as HR; a Team Lead: the one of their team
  select array_agg(distinct private.base_department(t.department_id)) into v_deps from public.teams t
   where t.division = 'SALES' and case when private.sp_scope() = 'TEAM' then t.id = (select p.team_id from public.profiles p where p.id = auth.uid())
                                       when private.sp_scope() = 'SELF' then false else private.perf_visible(null::uuid, t.department_id) end;
  if v_deps is null then raise exception 'FORBIDDEN: The Sales targets are shown to the managers of a Sales team, to HR and to the Managing Director.' using errcode = '42501'; end if;
  return jsonb_build_object('policy', private.sp_policy_json(private.sp_policy(v_today)) - 'setBy' - 'id', 'canEdit', coalesce(private.is_super_admin(), false),
    'departments', (select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d where d.id = any (v_deps)),
    'targets', coalesce((select jsonb_agg(jsonb_build_object('salesRole', t.sales_role, 'metric', t.metric, 'departmentId', t.department_id, 'departmentName', d.name,
          'daily', t.daily_value, 'weekly', t.weekly_value, 'monthly', t.monthly_value, 'effectiveFrom', t.effective_from) order by t.sales_role, t.metric, d.name nulls first)
        from public.sales_motivation_targets t left join public.departments d on d.id = t.department_id
       where t.effective_from <= v_today and (t.effective_to is null or t.effective_to >= v_today) and (t.department_id is null or t.department_id = any (v_deps))), '[]'::jsonb));
end $$;
revoke all on function public.sales_performance_targets() from public, anon;
grant execute on function public.sales_performance_targets() to authenticated;

notify pgrst, 'reload schema';

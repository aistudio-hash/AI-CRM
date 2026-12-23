-- =============================================================================
-- Sales Motivation, stage 4: the settings dashboard and the leaderboard (docs/SALES_MOTIVATION.md)
--
--  READ ONLY. What the Managing Director, a Department Head and a Team Lead see about the Sales employees of the four roles: the leaderboard, the
--  department-wise and top-performer overview, the achievements by day, an employee's points history and the delivery status of the notices.
--  The Super Admin's settings, targets and rules need no new function: stage 1 already has them (the screen calls those).
--
--  SCOPE (decided in the database, never by the screen): the Managing Director sees every Sales employee; a Department Head the employees of the
--  departments whose Sales function they cover (private.scope_covers); a Team Lead the members who report to them (private.scope_people). Nobody
--  else may call these functions. An employee outside the caller's scope is "not found", not "forbidden", so the answer does not confirm who exists.
--  Only the name, role, department and the numbers are returned: no e-mail, phone, salary, address or any other personal detail.
--
--  The numbers come from the same sources as the employee's own screen (stage 3): calls from the Crocodial call log (the person on the call at that time),
--  demos from ba_demos (completed, the authorised person attended, not a no-show), customers won from customers.stage_changed_at, points from the ledger.
--  Nothing is written. Needs stages 1 to 3. Safe to run twice. Nothing is deleted.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who the caller may see (private)
-- ---------------------------------------------------------------------------
-- The eligible Sales employees in the caller's scope, optionally one department and one Sales role. Refuses everybody who is not a Super Admin, a Department Head
-- or a Team Lead.
create or replace function private.sm_scope_people(p_department uuid default null, p_role text default null)
returns table (id uuid, full_name text, sales_role text, department_id uuid, department_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role public.app_role := private.my_role();
begin
  if auth.uid() is null or v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: Only the Managing Director, Department Heads and Team Leads can see the Sales Motivation leaderboard.' using errcode = '42501';
  end if;
  return query
    select x.id, x.full_name, r.sales_role, x.department_id, d.name
      from private.scope_people(p_department) x
      join public.departments d on d.id = x.department_id
      cross join lateral (select private.sm_role_of(x.id) as sales_role) r
     where r.sales_role is not null
       and (p_department is null or x.department_id = p_department)
       and (p_role is null or r.sales_role = p_role)
       -- a Department Head only sees the departments whose SALES function they cover (a Support-only head sees no Sales employee)
       and (v_role <> 'DEPARTMENT_HEAD' or private.scope_covers(auth.uid(), x.department_id, 'SALES'));
end $$;
revoke all on function private.sm_scope_people(uuid, text) from public, anon, authenticated;

-- the period of a screen as two India days (never in the future: a day that has not happened has no numbers)
create or replace function private.sm_period(p_period text, p_from date, p_to date, out d_from date, out d_to date, out d_period text)
language plpgsql stable set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
begin
  d_period := upper(coalesce(nullif(btrim(p_period), ''), 'TODAY'));
  if d_period = 'TODAY' then d_from := v_today; d_to := v_today;
  elsif d_period = 'WEEK' then d_from := date_trunc('week', v_today::timestamp)::date; d_to := v_today;            -- Monday to today
  elsif d_period = 'MONTH' then d_from := date_trunc('month', v_today::timestamp)::date; d_to := v_today;
  elsif d_period = 'CUSTOM' then
    if p_from is null or p_to is null then raise exception 'VALIDATION_ERROR: Choose the first and the last day.' using errcode = 'P0001'; end if;
    if p_to < p_from then raise exception 'VALIDATION_ERROR: The last day is before the first day.' using errcode = 'P0001'; end if;
    if p_to - p_from > 92 then raise exception 'VALIDATION_ERROR: Choose at most 93 days.' using errcode = 'P0001'; end if;
    if p_from > v_today then raise exception 'VALIDATION_ERROR: Choose days up to today.' using errcode = 'P0001'; end if;
    d_from := p_from; d_to := least(p_to, v_today);
  else
    raise exception 'VALIDATION_ERROR: Choose Today, This week, This month or a custom range.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.sm_period(text, date, date) from public, anon, authenticated;

create or replace function private.sm_check_filters(p_role text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_role is not null and p_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE', 'BUSINESS_PARTNER') then
    raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate, Sales Executive or Business Partner.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.sm_check_filters(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. One row per employee in scope: points, calls, demos, customers won over a period (private)
-- ---------------------------------------------------------------------------
create or replace function private.sm_board_rows(p_from date, p_to date, p_department uuid, p_role text)
returns table (id uuid, full_name text, sales_role text, department_id uuid, department_name text, points bigint, calls bigint, demos bigint, conversions bigint)
language sql stable security definer set search_path = '' as $$
  with people as materialized (select * from private.sm_scope_people(p_department, p_role)),
  pts as (
    select l.profile_id, sum(l.points) as points
      from public.sales_motivation_points l
     where l.profile_id in (select id from people) and l.day between p_from and p_to
     group by l.profile_id),
  -- the person on the call at that time (the latest mapping that was in force), as private.croc_person_at, for the whole range at once
  calls as (
    select x.profile_id, count(*) as calls
      from (select distinct on (c.connection_id, c.external_id) m.profile_id
              from (select distinct m0.connection_id, m0.external_employee_id from public.crocodial_employee_mappings m0
                     where m0.profile_id in (select id from people) and m0.status in ('APPROVED', 'REVOKED')) k
              join public.crocodial_ext_calls c on c.connection_id = k.connection_id and c.called_by_ext = k.external_employee_id
              join public.crocodial_employee_mappings m on m.connection_id = c.connection_id and m.external_employee_id = c.called_by_ext
                   and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null and m.effective_from <= c.call_at
                   and (m.ended_at is null or m.ended_at > c.call_at)
             where c.call_type = 'outgoing' and c.missing_since is null
               and c.call_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.call_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
             order by c.connection_id, c.external_id, m.effective_from desc) x
     where x.profile_id in (select id from people)
     group by x.profile_id),
  dm as (
    select d.assigned_to as profile_id, count(*) as demos
      from public.ba_demos d
     where d.assigned_to in (select id from people) and d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null
       and d.starts_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and d.starts_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
     group by d.assigned_to),
  -- customers won: a lead Sales acquired that became onboarding or a customer in the period, credited to the owner and to the Telecaller it came from
  won as (
    select w.profile_id, count(distinct w.customer_id) as wins
      from (select c.owner_id as profile_id, c.id as customer_id
              from public.customers c
             where c.owner_id in (select id from people)
               and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
               and c.stage_changed_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
            union
            select b.telecaller_id, c.id
              from public.ba_contacts b join public.customers c on c.id = b.lead_id
             where b.telecaller_id in (select id from people)
               and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(c.acquisition_division, 'SALES') = 'SALES'
               and c.stage_changed_at >= (p_from::timestamp at time zone 'Asia/Kolkata') and c.stage_changed_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')) w
     group by w.profile_id)
  select p.id, p.full_name, p.sales_role, p.department_id, p.department_name,
         coalesce(pts.points, 0), coalesce(calls.calls, 0), coalesce(dm.demos, 0), coalesce(won.wins, 0)
    from people p
    left join pts on pts.profile_id = p.id
    left join calls on calls.profile_id = p.id
    left join dm on dm.profile_id = p.id
    left join won on won.profile_id = p.id
$$;
revoke all on function private.sm_board_rows(date, date, uuid, text) from public, anon, authenticated;

-- the target of a role for a period (the sum of the daily targets of the days up to today) against what was done; null when no target applies.
--   Telecaller: calls against the existing call target (telecaller_targets); Business Associate and Sales Executive: demos against the demo target;
--   Business Partner: not evaluated.
create or replace function private.sm_range_percent(p uuid, p_role text, p_from date, p_to date, p_actual numeric)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare
  v_target numeric;
begin
  if p_role = 'TELECALLER' then
    select sum((private.tc_target_for(p, d::date)).daily_calls) into v_target from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d;
  elsif p_role in ('BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    select sum(private.sm_target(p_role, 'DEMOS_COMPLETED', d::date, false)) into v_target from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d;
  end if;
  if v_target is null or v_target <= 0 then return null; end if;
  return floor(coalesce(p_actual, 0) * 100 / v_target)::integer;
end $$;
revoke all on function private.sm_range_percent(uuid, text, date, date, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The leaderboard
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_leaderboard(p_period text default 'TODAY', p_from date default null, p_to date default null,
  p_department uuid default null, p_role text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := nullif(upper(btrim(coalesce(p_role, ''))), '');
  pr record;
  v_total integer;
  v_items jsonb;
begin
  if p_page is null or p_page < 1 or p_page > 10000 then raise exception 'VALIDATION_ERROR: Choose a page from 1.' using errcode = 'P0001'; end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 50 then raise exception 'VALIDATION_ERROR: Choose 1 to 50 rows a page.' using errcode = 'P0001'; end if;
  perform private.sm_check_filters(v_role);
  select * into pr from private.sm_period(p_period, p_from, p_to);

  with rows as (select * from private.sm_board_rows(pr.d_from, pr.d_to, p_department, v_role)),
  ranked as (
    select r.*, rank() over (order by r.points desc) as rnk,
           row_number() over (order by r.points desc, r.calls + r.demos + r.conversions desc, r.full_name, r.id) as pos
      from rows r),
  page as (select * from ranked where pos > (p_page - 1) * p_page_size and pos <= p_page * p_page_size)
  select (select count(*) from ranked),
         coalesce(jsonb_agg(jsonb_build_object(
           'rank', g.rnk, 'profileId', g.id, 'name', g.full_name, 'role', g.sales_role, 'departmentId', g.department_id, 'department', g.department_name,
           'points', g.points, 'calls', g.calls, 'demos', g.demos, 'conversions', g.conversions,
           'targetPercent', private.sm_range_percent(g.id, g.sales_role, pr.d_from, pr.d_to,
                              case g.sales_role when 'TELECALLER' then g.calls when 'BUSINESS_PARTNER' then null else g.demos end)) order by g.pos), '[]'::jsonb)
    into v_total, v_items
    from page g;

  return jsonb_build_object('period', pr.d_period, 'from', pr.d_from, 'to', pr.d_to, 'total', v_total, 'page', p_page, 'pageSize', p_page_size,
    'scope', case private.my_role() when 'SUPER_ADMIN' then 'COMPANY' when 'DEPARTMENT_HEAD' then 'DEPARTMENT' else 'TEAM' end, 'items', v_items);
end $$;
revoke all on function public.sales_motivation_leaderboard(text, date, date, uuid, text, integer, integer) from public, anon;
grant execute on function public.sales_motivation_leaderboard(text, date, date, uuid, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The overview: totals, department-wise performance, top performers, achievements by day
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_overview(p_period text default 'MONTH', p_from date default null, p_to date default null,
  p_department uuid default null, p_role text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := nullif(upper(btrim(coalesce(p_role, ''))), '');
  pr record;
  v_today date := private.sm_day(now());
  v_week date := date_trunc('week', private.sm_day(now())::timestamp)::date;
  v_month date := date_trunc('month', private.sm_day(now())::timestamp)::date;
  v_out jsonb;
begin
  perform private.sm_check_filters(v_role);
  select * into pr from private.sm_period(p_period, p_from, p_to);
  with rows as materialized (select * from private.sm_board_rows(pr.d_from, pr.d_to, p_department, v_role)),
  ids as (select r.id from rows r),
  ev as (
    select e.profile_id, e.day, e.status, e.category, n.read_at
      from public.sales_motivation_events e left join public.notifications n on n.id = e.notification_id
     where e.profile_id in (select id from ids) and e.day >= least(pr.d_from, v_month, v_week, v_today - 13) and e.day <= v_today),
  days as (select d::date as day from generate_series(greatest(pr.d_from, v_today - 13)::timestamp, least(pr.d_to, v_today)::timestamp, interval '1 day') d)
  select jsonb_build_object(
    'period', pr.d_period, 'from', pr.d_from, 'to', pr.d_to,
    'scope', case private.my_role() when 'SUPER_ADMIN' then 'COMPANY' when 'DEPARTMENT_HEAD' then 'DEPARTMENT' else 'TEAM' end,
    'totals', (select jsonb_build_object('employees', count(*), 'points', coalesce(sum(r.points), 0), 'calls', coalesce(sum(r.calls), 0),
                 'demos', coalesce(sum(r.demos), 0), 'conversions', coalesce(sum(r.conversions), 0),
                 'withPoints', count(*) filter (where r.points > 0)) from rows r),
    'notices', (select jsonb_build_object(
                 'sent', count(*) filter (where e.status = 'SENT' and e.day between pr.d_from and pr.d_to),
                 'suppressed', count(*) filter (where e.status = 'SUPPRESSED' and e.day between pr.d_from and pr.d_to),
                 'unread', count(*) filter (where e.status = 'SENT' and e.read_at is null and e.day between pr.d_from and pr.d_to)) from ev e),
    'achievements', (select jsonb_build_object(
                 'today', count(*) filter (where e.category = 'ACHIEVEMENT' and e.status = 'SENT' and e.day = v_today),
                 'week', count(*) filter (where e.category = 'ACHIEVEMENT' and e.status = 'SENT' and e.day >= v_week),
                 'month', count(*) filter (where e.category = 'ACHIEVEMENT' and e.status = 'SENT' and e.day >= v_month)) from ev e),
    'achievementsByDay', coalesce((select jsonb_agg(jsonb_build_object('day', d.day,
                 'achievements', (select count(*) from ev e where e.day = d.day and e.category = 'ACHIEVEMENT' and e.status = 'SENT')) order by d.day) from days d), '[]'::jsonb),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('departmentId', x.department_id, 'department', x.department_name, 'employees', x.employees,
                 'points', x.points, 'calls', x.calls, 'demos', x.demos, 'conversions', x.conversions) order by x.points desc, x.department_name)
                 from (select r.department_id, r.department_name, count(*) as employees, sum(r.points) as points, sum(r.calls) as calls,
                              sum(r.demos) as demos, sum(r.conversions) as conversions from rows r group by r.department_id, r.department_name) x), '[]'::jsonb),
    'byRole', coalesce((select jsonb_agg(jsonb_build_object('role', x.sales_role, 'employees', x.employees, 'points', x.points) order by x.sales_role)
                 from (select r.sales_role, count(*) as employees, sum(r.points) as points from rows r group by r.sales_role) x), '[]'::jsonb),
    'topPerformers', coalesce((select jsonb_agg(jsonb_build_object('profileId', x.id, 'name', x.full_name, 'role', x.sales_role, 'department', x.department_name,
                 'points', x.points) order by x.points desc, x.full_name)
                 from (select * from rows r where r.points > 0 order by r.points desc, r.full_name, r.id limit 5) x), '[]'::jsonb))
    into v_out;
  return v_out;
end $$;
revoke all on function public.sales_motivation_overview(text, date, date, uuid, text) from public, anon;
grant execute on function public.sales_motivation_overview(text, date, date, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. An employee's points history (in the caller's scope only)
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_person_points(p_profile uuid, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w record;
  v_total integer;
  v_items jsonb;
begin
  if p_page is null or p_page < 1 or p_page > 10000 then raise exception 'VALIDATION_ERROR: Choose a page from 1.' using errcode = 'P0001'; end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 50 then raise exception 'VALIDATION_ERROR: Choose 1 to 50 rows a page.' using errcode = 'P0001'; end if;
  select * into w from private.sm_scope_people(null, null) s where s.id = p_profile;
  if not found then raise exception 'NOT_FOUND: That employee is not in your scope.' using errcode = 'P0002'; end if;
  select count(*) into v_total from public.sales_motivation_points l where l.profile_id = p_profile;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'day', x.day, 'points', x.points, 'ruleCode', x.rule_code, 'ruleName', x.rule_name, 'reason', x.reason,
           'reversal', x.reverses_id is not null, 'createdAt', x.created_at) order by x.created_at desc, x.id), '[]'::jsonb)
    into v_items
    from (select l.id, l.day, l.points, l.rule_code, r.name as rule_name, l.reason, l.reverses_id, l.created_at
            from public.sales_motivation_points l join public.sales_motivation_rules r on r.code = l.rule_code
           where l.profile_id = p_profile order by l.created_at desc, l.id limit p_page_size offset (p_page - 1) * p_page_size) x;
  return jsonb_build_object('profileId', p_profile, 'name', w.full_name, 'role', w.sales_role, 'department', w.department_name,
    'total', v_total, 'page', p_page, 'pageSize', p_page_size,
    'sum', (select coalesce(sum(l.points), 0) from public.sales_motivation_points l where l.profile_id = p_profile), 'items', v_items);
end $$;
revoke all on function public.sales_motivation_person_points(uuid, integer, integer) from public, anon;
grant execute on function public.sales_motivation_person_points(uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The delivery status of the notices (in scope): sent, held back (and why), read or not
-- ---------------------------------------------------------------------------
create or replace function public.sales_motivation_deliveries(p_from date default null, p_to date default null, p_status text default 'ALL',
  p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.sm_day(now());
  v_from date := coalesce(p_from, v_today - 6);
  v_to date := coalesce(p_to, v_today);
  v_status text := upper(coalesce(nullif(btrim(p_status), ''), 'ALL'));
  v_total integer;
  v_items jsonb;
begin
  if v_status not in ('ALL', 'SENT', 'SUPPRESSED', 'UNREAD') then raise exception 'VALIDATION_ERROR: Choose All, Sent, Held back or Unread.' using errcode = 'P0001'; end if;
  if v_to < v_from or v_to - v_from > 92 then raise exception 'VALIDATION_ERROR: Choose a range of at most 93 days.' using errcode = 'P0001'; end if;
  if p_page is null or p_page < 1 or p_page > 10000 then raise exception 'VALIDATION_ERROR: Choose a page from 1.' using errcode = 'P0001'; end if;
  if p_page_size is null or p_page_size < 1 or p_page_size > 50 then raise exception 'VALIDATION_ERROR: Choose 1 to 50 rows a page.' using errcode = 'P0001'; end if;
  perform 1 from private.sm_scope_people(null, null) limit 1;                         -- the scope check (refuses everybody but the three viewing roles)

  with people as materialized (select s.id, s.full_name, s.sales_role from private.sm_scope_people(null, null) s),
  rows as (
    select e.id, e.profile_id, p.full_name, p.sales_role, e.kind, e.category, e.day, e.points, e.status, e.suppressed_reason, e.occurred_at,
           n.title, n.read_at
      from public.sales_motivation_events e
      join people p on p.id = e.profile_id
      left join public.notifications n on n.id = e.notification_id
     where e.day between v_from and v_to
       and case v_status when 'SENT' then e.status = 'SENT' when 'SUPPRESSED' then e.status = 'SUPPRESSED'
                         when 'UNREAD' then e.status = 'SENT' and n.read_at is null else true end)
  select (select count(*) from rows),
         coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'profileId', x.profile_id, 'name', x.full_name, 'role', x.sales_role, 'kind', x.kind, 'category', x.category,
           'title', x.title, 'day', x.day, 'points', x.points, 'status', x.status, 'reason', x.suppressed_reason, 'occurredAt', x.occurred_at, 'readAt', x.read_at)
           order by x.occurred_at desc, x.id), '[]'::jsonb)
    into v_total, v_items
    from (select * from rows order by occurred_at desc, id limit p_page_size offset (p_page - 1) * p_page_size) x;
  return jsonb_build_object('from', v_from, 'to', v_to, 'status', v_status, 'total', v_total, 'page', p_page, 'pageSize', p_page_size, 'items', v_items);
end $$;
revoke all on function public.sales_motivation_deliveries(date, date, text, integer, integer) from public, anon;
grant execute on function public.sales_motivation_deliveries(date, date, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';

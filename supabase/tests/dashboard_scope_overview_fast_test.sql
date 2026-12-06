-- =============================================================================
-- Architecture optimisation, part 4 (migration 20270408000200): the scope overview and its four scope functions answer exactly as before.
-- The previous bodies (scope functions from 20261225000100, the overview from 20261110000100) are kept below as test.old_* and compared
-- with the new ones for the Super Admin (everything, and the four largest departments) and the busiest Department Heads and Team Leads
-- the suites have created by now: the same customers, tickets, tasks and people in scope, and the same overview. In the overview, lists whose order is only
-- partly defined in both versions (people with the same name, activities at the same instant) are compared as sets.
-- Runs at the end of the suite on purpose: the more people, teams, direct-lead relations and records exist, the stronger the comparison.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Dashboards: the faster scope overview answers exactly as before'
reset role;
\i supabase/migrations/20270408000200_dashboard_scope_overview_set_based.sql
\i supabase/migrations/20270408000200_dashboard_scope_overview_set_based.sql

create or replace function test.old_scope_customers(p_department uuid)
returns setof public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where case private.my_role()
           when 'SUPER_ADMIN' then (p_department is null or c.department_id = p_department)
           when 'DEPARTMENT_HEAD' then c.department_id = private.my_department_id()
           when 'TEAM_HEAD' then private.lead_sees(c.team_id, c.owner_id)
           else false end
$$;

create or replace function test.old_scope_tickets(p_department uuid)
returns setof public.support_tickets language sql stable security definer set search_path = '' as $$
  select t.* from public.support_tickets t
   where t.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED')
     and case private.my_role()
           when 'SUPER_ADMIN' then (p_department is null or t.department_id = p_department)
           when 'DEPARTMENT_HEAD' then t.department_id = private.my_department_id()
           when 'TEAM_HEAD' then private.lead_sees(t.team_id, t.assignee_id)
           else false end
$$;

create or replace function test.old_scope_tasks(p_department uuid)
returns setof public.work_tasks language sql stable security definer set search_path = '' as $$
  select w.* from public.work_tasks w
   where w.parent_id is null
     and case private.my_role()
           when 'SUPER_ADMIN' then (p_department is null or w.department_id = p_department)
           when 'DEPARTMENT_HEAD' then w.department_id = private.my_department_id()
           when 'TEAM_HEAD' then private.lead_sees(w.team_id, w.assignee_id)
           else false end
$$;

create or replace function test.old_scope_people(p_department uuid)
returns setof public.profiles language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and p.team_id is not null
     and case private.my_role()
           when 'SUPER_ADMIN' then (p_department is null or p.department_id = p_department)
           when 'DEPARTMENT_HEAD' then p.department_id = private.my_department_id()
           when 'TEAM_HEAD' then p.team_id = private.my_team_id() and (p.id = private.my_id() or private.direct_lead_of(p.id) = private.my_id())
           else false end
$$;

create or replace function test.old_dashboard_scope_overview(p_department uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role public.app_role := private.my_role();
  v_dept uuid;
  v_team uuid;
  v_customers jsonb;
  v_pipeline jsonb;
  v_money jsonb;
  v_onboarding jsonb;
  v_tickets jsonb;
  v_tasks jsonb;
  v_members jsonb;
  v_teams jsonb;
  v_recent jsonb;
begin
  if v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: This overview is for Team Leads, Department Heads and the Super Admin.' using errcode = '42501';
  end if;
  v_dept := case v_role when 'SUPER_ADMIN' then p_department else private.my_department_id() end;
  v_team := case v_role when 'TEAM_HEAD' then private.my_team_id() end;

  select jsonb_build_object(
           'total', count(*),
           'leads', count(*) filter (where lifecycle_stage = 'LEAD'),
           'potential', count(*) filter (where lifecycle_stage = 'POTENTIAL'),
           'onboarding', count(*) filter (where lifecycle_stage = 'ONBOARDING'),
           'customers', count(*) filter (where lifecycle_stage = 'CUSTOMER'),
           'lost', count(*) filter (where lifecycle_stage = 'LOST'))
    into v_customers from test.old_scope_customers(p_department) c;

  select jsonb_build_object(
           'followUpsOverdue', count(*) filter (where lifecycle_stage in ('LEAD', 'POTENTIAL') and next_follow_up_at < now()),
           'followUpsToday', count(*) filter (where lifecycle_stage in ('LEAD', 'POTENTIAL') and next_follow_up_at >= now()
                                                and (next_follow_up_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date),
           'leadsWithoutFollowUp', count(*) filter (where lifecycle_stage = 'LEAD' and next_follow_up_at is null),
           'newLeadsThisWeek', count(*) filter (where lifecycle_stage = 'LEAD' and created_at >= now() - interval '7 days'),
           'wonThisMonth', count(*) filter (where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and stage_changed_at >= date_trunc('month', now())))
    into v_pipeline from test.old_scope_customers(p_department) c;

  select jsonb_build_object(
           'pendingConfirmations', (select count(*) from public.payment_requests r join test.old_scope_customers(p_department) c on c.id = r.customer_id where r.status = 'PENDING'),
           'unverifiedPayments', (select count(*) from public.customer_payments p join test.old_scope_customers(p_department) c on c.id = p.customer_id where p.status = 'PENDING'),
           'outstandingBalance', coalesce(sum(greatest(deal_amount - amount_verified, 0))
                                   filter (where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(deal_amount, 0) > 0), 0),
           'customersWithBalance', count(*) filter (where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(deal_amount, 0) > 0 and amount_verified < deal_amount),
           'verifiedReceived', coalesce(sum(amount_verified), 0))
    into v_money from test.old_scope_customers(p_department) c;

  select jsonb_build_object(
           'inProgress', count(*),
           'waitingForDepartmentHead', count(*) filter (where o.handover_stage = 'DEPARTMENT_HEAD'),
           'waitingForTeamLead', count(*) filter (where o.handover_stage = 'TEAM_LEAD'),
           'withTeamMember', count(*) filter (where o.handover_stage = 'TEAM_MEMBER'),
           'itemsTotal', coalesce(sum(o.items_total), 0),
           'itemsVerified', coalesce(sum(o.items_verified), 0),
           'stalled', count(*) filter (where c.stage_changed_at < now() - interval '14 days'))
    into v_onboarding
    from test.old_scope_customers(p_department) c join public.customer_onboarding o on o.customer_id = c.id
   where c.lifecycle_stage = 'ONBOARDING';

  select jsonb_build_object(
           'open', count(*),
           'escalated', count(*) filter (where status = 'ESCALATED'),
           'unassigned', count(*) filter (where assignee_id is null),
           'pastSla', count(*) filter (where sla_due_at is not null and sla_due_at < now()))
    into v_tickets from test.old_scope_tickets(p_department) t;

  select jsonb_build_object(
           'open', count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED')),
           'overdue', count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED') and due_date < current_date),
           'blocked', count(*) filter (where status = 'BLOCKED'),
           'completedThisWeek', count(*) filter (where status = 'COMPLETED' and completed_at >= now() - interval '7 days'))
    into v_tasks from test.old_scope_tasks(p_department) w;

  -- Each person once: customers they own, follow-ups, open tasks and when they last logged something.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.full_name, 'role', p.role, 'team', t.name, 'teamId', p.team_id,
           'leads', coalesce(c.leads, 0), 'potential', coalesce(c.potential, 0), 'onboarding', coalesce(c.onboarding, 0),
           'customers', coalesce(c.customers, 0), 'records', coalesce(c.records, 0),
           'followUpsOverdue', coalesce(c.overdue, 0),
           'openTasks', coalesce(w.open_n, 0), 'overdueTasks', coalesce(w.overdue_n, 0),
           'lastActivityAt', a.last_at) order by t.name, p.role desc, p.full_name), '[]'::jsonb)
    into v_members
    from test.old_scope_people(p_department) p
    join public.teams t on t.id = p.team_id
    left join (select owner_id,
                      count(*) records,
                      count(*) filter (where lifecycle_stage = 'LEAD') leads,
                      count(*) filter (where lifecycle_stage = 'POTENTIAL') potential,
                      count(*) filter (where lifecycle_stage = 'ONBOARDING') onboarding,
                      count(*) filter (where lifecycle_stage = 'CUSTOMER') customers,
                      count(*) filter (where lifecycle_stage in ('LEAD', 'POTENTIAL') and next_follow_up_at < now()) overdue
                 from test.old_scope_customers(p_department) where lifecycle_stage <> 'LOST' group by owner_id) c on c.owner_id = p.id
    left join (select assignee_id, count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED')) open_n,
                      count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED') and due_date < current_date) overdue_n
                 from test.old_scope_tasks(p_department) group by assignee_id) w on w.assignee_id = p.id
    left join (select actor_id, max(occurred_at) last_at from public.customer_activities
                where customer_id in (select id from test.old_scope_customers(p_department)) group by actor_id) a on a.actor_id = p.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'name', t.name, 'division', t.division,
           'members', coalesce(m.n, 0), 'records', coalesce(c.records, 0), 'leads', coalesce(c.leads, 0),
           'onboarding', coalesce(c.onboarding, 0), 'customers', coalesce(c.customers, 0)) order by t.name), '[]'::jsonb)
    into v_teams
    from public.teams t
    left join (select team_id, count(*) n from test.old_scope_people(p_department) group by team_id) m on m.team_id = t.id
    left join (select team_id, count(*) records, count(*) filter (where lifecycle_stage = 'LEAD') leads,
                      count(*) filter (where lifecycle_stage = 'ONBOARDING') onboarding, count(*) filter (where lifecycle_stage = 'CUSTOMER') customers
                 from test.old_scope_customers(p_department) where lifecycle_stage <> 'LOST' group by team_id) c on c.team_id = t.id
   where (v_dept is null or t.department_id = v_dept) and (v_team is null or t.id = v_team);

  select coalesce(jsonb_agg(x order by (x ->> 'at') desc), '[]'::jsonb) into v_recent from (
    select jsonb_build_object('at', a.occurred_at, 'type', a.type, 'note', left(coalesce(a.note, ''), 160),
             'customerId', c.id, 'customer', coalesce(c.company, c.name), 'actor', p.full_name) as x
      from public.customer_activities a
      join test.old_scope_customers(p_department) c on c.id = a.customer_id
      left join public.profiles p on p.id = a.actor_id
     order by a.occurred_at desc limit 10) r;

  return jsonb_build_object(
    'generatedAt', now(),
    'scope', jsonb_build_object('role', v_role, 'departmentId', v_dept, 'teamId', v_team),
    'customers', v_customers, 'pipeline', v_pipeline, 'money', v_money, 'onboarding', v_onboarding,
    'tickets', v_tickets, 'tasks', v_tasks, 'members', v_members, 'teams', v_teams, 'recentActivity', v_recent);
end 
$$;

-- the overview without its timestamp, with the partly ordered lists made comparable
create or replace function test.overview_comparable(p jsonb) returns jsonb language sql immutable as $$
  select (p - 'generatedAt' - 'members' - 'teams' - 'recentActivity')
      || jsonb_build_object(
           'members', (select coalesce(jsonb_agg(m order by m ->> 'id'), '[]'::jsonb) from jsonb_array_elements(p -> 'members') m),
           'teams', (select coalesce(jsonb_agg(t order by t ->> 'id'), '[]'::jsonb) from jsonb_array_elements(p -> 'teams') t),
           'recentTimes', (select coalesce(jsonb_agg(a ->> 'at' order by a ->> 'at'), '[]'::jsonb) from jsonb_array_elements(p -> 'recentActivity') a))
$$;

create temp table scope_cmp (who text, role text, department uuid, same_customers boolean, same_tickets boolean, same_tasks boolean, same_people boolean,
                             same_overview boolean, customers int, people int, o jsonb, n jsonb);
do $$
declare
  u record;
  d uuid;
begin
  -- the Super Admin, and the five Department Heads and five Team Leads who own or lead the most customers (the suites create
  -- hundreds of people; comparing every one of them took many minutes without finding anything the busiest ones do not show)
  for u in select name, role from (
             select tu.name, p.role::text as role,
                    row_number() over (partition by p.role order by (select count(*) from public.customers c
                                                                       where c.department_id = p.department_id and (p.role <> 'TEAM_HEAD' or c.team_id = p.team_id)) desc, tu.name) as rn
               from test.users tu join public.profiles p on p.id = tu.id
              where p.status = 'ACTIVE' and p.role in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD')) x
            where (role = 'SUPER_ADMIN' and rn = 1) or (role <> 'SUPER_ADMIN' and rn <= 5) order by role, name loop
    perform test.login(u.name);
    -- the Super Admin: everything, and each department that has customers; the others: their own scope (the argument is ignored for them)
    for d in select null::uuid union all
             select x.department_id from (select c.department_id from public.customers c where c.department_id is not null
                                           group by c.department_id order by count(*) desc, c.department_id limit 4) x where u.role = 'SUPER_ADMIN' loop
      insert into scope_cmp
      select u.name, u.role, d,
             (select coalesce(array_agg(id order by id), '{}') from test.old_scope_customers(d)) = (select coalesce(array_agg(id order by id), '{}') from private.scope_customers(d)),
             (select coalesce(array_agg(id order by id), '{}') from test.old_scope_tickets(d)) = (select coalesce(array_agg(id order by id), '{}') from private.scope_tickets(d)),
             (select coalesce(array_agg(id order by id), '{}') from test.old_scope_tasks(d)) = (select coalesce(array_agg(id order by id), '{}') from private.scope_tasks(d)),
             (select coalesce(array_agg(id order by id), '{}') from test.old_scope_people(d)) = (select coalesce(array_agg(id order by id), '{}') from private.scope_people(d)),
             test.overview_comparable(o.o) = test.overview_comparable(o.n),
             (select count(*) from private.scope_customers(d)), (select count(*) from private.scope_people(d)), o.o, o.n
        from (select test.old_dashboard_scope_overview(d) as o, public.dashboard_scope_overview(d) as n) o;
    end loop;
  end loop;
end $$;
reset role;

select test.check((select count(distinct who) filter (where role = 'SUPER_ADMIN') >= 1 and count(distinct who) filter (where role = 'DEPARTMENT_HEAD') >= 3
                      and count(distinct who) filter (where role = 'TEAM_HEAD') >= 3 from scope_cmp),
  'compared for the Super Admin, several Department Heads and several Team Leads (' || (select count(*) from scope_cmp) || ' comparisons)');
select test.check((select bool_and(same_customers) from scope_cmp), 'the same customers are in everybody''s scope'
  || coalesce(' (differs for: ' || (select string_agg(who, ', ') from scope_cmp where not same_customers) || ')', ''));
select test.check((select bool_and(same_tickets) and bool_and(same_tasks) and bool_and(same_people) from scope_cmp), 'and the same tickets, tasks and people');
select test.check((select bool_and(same_overview) from scope_cmp), 'the overview is the same for every one of them'
  || coalesce(' (differs for: ' || (select string_agg(who, ', ') from scope_cmp where not same_overview) || ')', ''));
select test.check((select bool_and(jsonb_array_length(o -> 'recentActivity') = jsonb_array_length(n -> 'recentActivity')) from scope_cmp), 'with as many recent activities');
-- the comparison must be about something: scopes of different sizes, a Team Lead who sees some people but not the whole department
select test.check((select count(*) filter (where customers > 0) >= 5 and count(distinct customers) >= 4 from scope_cmp), 'the scopes compared hold customers, in different numbers');
select test.check((select count(*) filter (where role = 'TEAM_HEAD' and people > 0) >= 2 from scope_cmp), 'Team Leads with people of their own are among them');
select test.check((select max(customers) filter (where role = 'TEAM_HEAD') < max(customers) filter (where role = 'SUPER_ADMIN') from scope_cmp),
  'a Team Lead''s scope is still smaller than the Super Admin''s');

\echo '   who may ask, and how it is asked'
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select public.dashboard_scope_overview()$$, 'a Team Member is still refused', 'FORBIDDEN');
reset role;
select test.check(not has_function_privilege('anon', 'public.dashboard_scope_overview(uuid)', 'execute')
                  and not has_function_privilege('authenticated', 'private.scope_customers(uuid)', 'execute')
                  and not has_function_privilege('authenticated', 'private.my_direct_people()', 'execute'),
  'signed-out visitors cannot call the overview; the scope functions stay internal');
select test.check((select (length(prosrc) - length(replace(prosrc, 'private.scope_customers(', ''))) / length('private.scope_customers(') = 1
                     from pg_proc where oid = 'public.dashboard_scope_overview(uuid)'::regprocedure), 'the overview decides the customer scope once');
select test.check((select bool_and(prosrc not like '%case private.my_role()%' and prosrc not like '%then private.lead_sees(%') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'private' and p.proname in ('scope_customers', 'scope_tickets', 'scope_tasks', 'scope_people')),
  'no scope function asks for the role, or the team rule, once per row');

drop function test.old_dashboard_scope_overview(uuid);
drop function test.old_scope_customers(uuid);
drop function test.old_scope_tickets(uuid);
drop function test.old_scope_tasks(uuid);
drop function test.old_scope_people(uuid);
drop function test.overview_comparable(jsonb);
drop table scope_cmp;
\echo '=== DASHBOARD SCOPE OVERVIEW FAST TESTS PASSED ==='

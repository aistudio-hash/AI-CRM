-- =============================================================================
-- Architecture optimisation, part 4 (docs/architecture/ARCHITECTURE_AUDIT.md: DB-10): the scope overview of the Team Lead, Department Head and
-- Super Admin landing screens (dashboard_scope_overview, GET /dashboard/scope-overview) no longer slows down with the number of customers.
--
-- Found by the local load test with 100,000 customers: the overview ran for more than two minutes for a Department Head and a Team Lead
-- (a signed-in request is cancelled after 8 seconds), and while it ran it held the API's database connections, so every other screen
-- queued behind it. Two causes:
--   1. private.scope_customers / scope_tickets / scope_tasks / scope_people asked "what is my role", "which is my department" and "is this
--      person in my team" ONCE PER ROW: for a Department Head one pass over 100,000 customers took 92 seconds, for a Team Lead 18 seconds.
--   2. the overview called scope_customers ten times, and each call copied every customer row of the scope.
--
-- Now:
--   1. the four scope functions ask the per-person questions once per call (a scalar sub-select the database evaluates once), and the
--      Team Lead's "my direct people" is worked out per person of the company, not per customer. The rule is the same, written out in place:
--        lead_sees(team, person)  =  team is my team  and  led_by(me, person)
--        led_by(me, person)       =  person is empty  or  person is me  or  (I am signed in and person's direct Team Lead is me)
--   2. the overview asks scope_customers once for the ids of the scope and uses those ids for its ten parts.
--
-- NOTHING about who is in whose scope, or any figure of the overview, changes: supabase/tests/dashboard_scope_overview_fast_test.sql keeps
-- the previous four scope functions and the previous overview as test.old_* and compares them with the new ones for the Super Admin (all
-- departments and one), Department Heads and Team Leads.
--
-- Safe to run twice; pasteable in the SQL editor. No data is touched. To go back: re-run the four scope functions from 20261225000100 and
-- dashboard_scope_overview from 20261110000100.
-- =============================================================================

-- my direct people, as led_by decides it, for a set-based test: every profile whose direct Team Lead is the signed-in person
create or replace function private.my_direct_people()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where private.direct_lead_of(p.id) = (select private.my_id())
$$;
revoke all on function private.my_direct_people() from public, anon, authenticated;

create or replace function private.scope_customers(p_department uuid)
returns setof public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where case (select private.my_role())
           when 'SUPER_ADMIN' then (p_department is null or c.department_id = p_department)
           when 'DEPARTMENT_HEAD' then c.department_id = (select private.my_department_id())
           -- private.lead_sees(c.team_id, c.owner_id), written out so that nothing is asked per customer
           when 'TEAM_HEAD' then c.team_id is not null and c.team_id = (select private.my_team_id())
                                 and (c.owner_id is null or c.owner_id = (select private.my_id()) or c.owner_id in (select private.my_direct_people()))
           else false end
$$;
revoke all on function private.scope_customers(uuid) from public, anon, authenticated;

create or replace function private.scope_tickets(p_department uuid)
returns setof public.support_tickets language sql stable security definer set search_path = '' as $$
  select t.* from public.support_tickets t
   where t.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED')
     and case (select private.my_role())
           when 'SUPER_ADMIN' then (p_department is null or t.department_id = p_department)
           when 'DEPARTMENT_HEAD' then t.department_id = (select private.my_department_id())
           when 'TEAM_HEAD' then t.team_id is not null and t.team_id = (select private.my_team_id())
                                 and (t.assignee_id is null or t.assignee_id = (select private.my_id()) or t.assignee_id in (select private.my_direct_people()))
           else false end
$$;
revoke all on function private.scope_tickets(uuid) from public, anon, authenticated;

create or replace function private.scope_tasks(p_department uuid)
returns setof public.work_tasks language sql stable security definer set search_path = '' as $$
  select w.* from public.work_tasks w
   where w.parent_id is null
     and case (select private.my_role())
           when 'SUPER_ADMIN' then (p_department is null or w.department_id = p_department)
           when 'DEPARTMENT_HEAD' then w.department_id = (select private.my_department_id())
           when 'TEAM_HEAD' then w.team_id is not null and w.team_id = (select private.my_team_id())
                                 and (w.assignee_id is null or w.assignee_id = (select private.my_id()) or w.assignee_id in (select private.my_direct_people()))
           else false end
$$;
revoke all on function private.scope_tasks(uuid) from public, anon, authenticated;

create or replace function private.scope_people(p_department uuid)
returns setof public.profiles language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p
   where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and p.team_id is not null
     and case (select private.my_role())
           when 'SUPER_ADMIN' then (p_department is null or p.department_id = p_department)
           when 'DEPARTMENT_HEAD' then p.department_id = (select private.my_department_id())
           when 'TEAM_HEAD' then p.team_id = (select private.my_team_id()) and (p.id = (select private.my_id()) or private.direct_lead_of(p.id) = (select private.my_id()))
           else false end
$$;
revoke all on function private.scope_people(uuid) from public, anon, authenticated;

create or replace function public.dashboard_scope_overview(p_department uuid default null)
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
  -- the ids of the customers in the caller's scope, decided ONCE by private.scope_customers and used by every part below
  v_scope uuid[];
begin
  if v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: This overview is for Team Leads, Department Heads and the Super Admin.' using errcode = '42501';
  end if;
  v_dept := case v_role when 'SUPER_ADMIN' then p_department else private.my_department_id() end;
  v_team := case v_role when 'TEAM_HEAD' then private.my_team_id() end;
  v_scope := array(select sc.id from private.scope_customers(p_department) sc);

  select jsonb_build_object(
           'total', count(*),
           'leads', count(*) filter (where lifecycle_stage = 'LEAD'),
           'potential', count(*) filter (where lifecycle_stage = 'POTENTIAL'),
           'onboarding', count(*) filter (where lifecycle_stage = 'ONBOARDING'),
           'customers', count(*) filter (where lifecycle_stage = 'CUSTOMER'),
           'lost', count(*) filter (where lifecycle_stage = 'LOST'))
    into v_customers from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c;

  select jsonb_build_object(
           'followUpsOverdue', count(*) filter (where lifecycle_stage in ('LEAD', 'POTENTIAL') and next_follow_up_at < now()),
           'followUpsToday', count(*) filter (where lifecycle_stage in ('LEAD', 'POTENTIAL') and next_follow_up_at >= now()
                                                and (next_follow_up_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date),
           'leadsWithoutFollowUp', count(*) filter (where lifecycle_stage = 'LEAD' and next_follow_up_at is null),
           'newLeadsThisWeek', count(*) filter (where lifecycle_stage = 'LEAD' and created_at >= now() - interval '7 days'),
           'wonThisMonth', count(*) filter (where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and stage_changed_at >= date_trunc('month', now())))
    into v_pipeline from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c;

  select jsonb_build_object(
           'pendingConfirmations', (select count(*) from public.payment_requests r join (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c on c.id = r.customer_id where r.status = 'PENDING'),
           'unverifiedPayments', (select count(*) from public.customer_payments p join (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c on c.id = p.customer_id where p.status = 'PENDING'),
           'outstandingBalance', coalesce(sum(greatest(deal_amount - amount_verified, 0))
                                   filter (where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(deal_amount, 0) > 0), 0),
           'customersWithBalance', count(*) filter (where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(deal_amount, 0) > 0 and amount_verified < deal_amount),
           'verifiedReceived', coalesce(sum(amount_verified), 0))
    into v_money from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c;

  select jsonb_build_object(
           'inProgress', count(*),
           'waitingForDepartmentHead', count(*) filter (where o.handover_stage = 'DEPARTMENT_HEAD'),
           'waitingForTeamLead', count(*) filter (where o.handover_stage = 'TEAM_LEAD'),
           'withTeamMember', count(*) filter (where o.handover_stage = 'TEAM_MEMBER'),
           'itemsTotal', coalesce(sum(o.items_total), 0),
           'itemsVerified', coalesce(sum(o.items_verified), 0),
           'stalled', count(*) filter (where c.stage_changed_at < now() - interval '14 days'))
    into v_onboarding
    from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c join public.customer_onboarding o on o.customer_id = c.id
   where c.lifecycle_stage = 'ONBOARDING';

  select jsonb_build_object(
           'open', count(*),
           'escalated', count(*) filter (where status = 'ESCALATED'),
           'unassigned', count(*) filter (where assignee_id is null),
           'pastSla', count(*) filter (where sla_due_at is not null and sla_due_at < now()))
    into v_tickets from private.scope_tickets(p_department) t;

  select jsonb_build_object(
           'open', count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED')),
           'overdue', count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED') and due_date < current_date),
           'blocked', count(*) filter (where status = 'BLOCKED'),
           'completedThisWeek', count(*) filter (where status = 'COMPLETED' and completed_at >= now() - interval '7 days'))
    into v_tasks from private.scope_tasks(p_department) w;

  -- Each person once: customers they own, follow-ups, open tasks and when they last logged something.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.full_name, 'role', p.role, 'team', t.name, 'teamId', p.team_id,
           'leads', coalesce(c.leads, 0), 'potential', coalesce(c.potential, 0), 'onboarding', coalesce(c.onboarding, 0),
           'customers', coalesce(c.customers, 0), 'records', coalesce(c.records, 0),
           'followUpsOverdue', coalesce(c.overdue, 0),
           'openTasks', coalesce(w.open_n, 0), 'overdueTasks', coalesce(w.overdue_n, 0),
           'lastActivityAt', a.last_at) order by t.name, p.role desc, p.full_name), '[]'::jsonb)
    into v_members
    from private.scope_people(p_department) p
    join public.teams t on t.id = p.team_id
    left join (select owner_id,
                      count(*) records,
                      count(*) filter (where lifecycle_stage = 'LEAD') leads,
                      count(*) filter (where lifecycle_stage = 'POTENTIAL') potential,
                      count(*) filter (where lifecycle_stage = 'ONBOARDING') onboarding,
                      count(*) filter (where lifecycle_stage = 'CUSTOMER') customers,
                      count(*) filter (where lifecycle_stage in ('LEAD', 'POTENTIAL') and next_follow_up_at < now()) overdue
                 from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) sc0 where lifecycle_stage <> 'LOST' group by owner_id) c on c.owner_id = p.id
    left join (select assignee_id, count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED')) open_n,
                      count(*) filter (where status in ('ASSIGNED', 'IN_PROGRESS', 'BLOCKED') and due_date < current_date) overdue_n
                 from private.scope_tasks(p_department) group by assignee_id) w on w.assignee_id = p.id
    left join (select actor_id, max(occurred_at) last_at from public.customer_activities
                where customer_id in (select id from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) sc0) group by actor_id) a on a.actor_id = p.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'name', t.name, 'division', t.division,
           'members', coalesce(m.n, 0), 'records', coalesce(c.records, 0), 'leads', coalesce(c.leads, 0),
           'onboarding', coalesce(c.onboarding, 0), 'customers', coalesce(c.customers, 0)) order by t.name), '[]'::jsonb)
    into v_teams
    from public.teams t
    left join (select team_id, count(*) n from private.scope_people(p_department) group by team_id) m on m.team_id = t.id
    left join (select team_id, count(*) records, count(*) filter (where lifecycle_stage = 'LEAD') leads,
                      count(*) filter (where lifecycle_stage = 'ONBOARDING') onboarding, count(*) filter (where lifecycle_stage = 'CUSTOMER') customers
                 from (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) sc0 where lifecycle_stage <> 'LOST' group by team_id) c on c.team_id = t.id
   where (v_dept is null or t.department_id = v_dept) and (v_team is null or t.id = v_team);

  select coalesce(jsonb_agg(x order by (x ->> 'at') desc), '[]'::jsonb) into v_recent from (
    select jsonb_build_object('at', a.occurred_at, 'type', a.type, 'note', left(coalesce(a.note, ''), 160),
             'customerId', c.id, 'customer', coalesce(c.company, c.name), 'actor', p.full_name) as x
      from public.customer_activities a
      join (select sc.* from public.customers sc where sc.id in (select u.id from unnest(v_scope) u(id))) c on c.id = a.customer_id
      left join public.profiles p on p.id = a.actor_id
     order by a.occurred_at desc limit 10) r;

  return jsonb_build_object(
    'generatedAt', now(),
    'scope', jsonb_build_object('role', v_role, 'departmentId', v_dept, 'teamId', v_team),
    'customers', v_customers, 'pipeline', v_pipeline, 'money', v_money, 'onboarding', v_onboarding,
    'tickets', v_tickets, 'tasks', v_tasks, 'members', v_members, 'teams', v_teams, 'recentActivity', v_recent);
end 
$$;
revoke all on function public.dashboard_scope_overview(uuid) from public, anon;
grant execute on function public.dashboard_scope_overview(uuid) to authenticated, service_role;

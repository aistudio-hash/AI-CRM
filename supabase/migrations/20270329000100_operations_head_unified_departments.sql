-- =============================================================================
-- An Operations Head (e.g. a Sales CEO) supervises International and Reseller as WHOLE departments.
-- Run after 20270327000100_telecaller_ba_sync.sql. Safe to run twice. Nothing is deleted, no department is created, renamed or moved,
-- no person, lead, customer, ticket, task, report or attendance record is changed, and no row of operations_head_departments is touched.
--
-- Root cause: private.scopes_of() gives an Operations Head the function of the person (profiles.head_division: SALES / SUPPORT / NULL)
-- for every assigned department. International and Reseller are unified departments (departments.unified_sales_support): their one team
-- has the division GENERAL and does Sales AND Support. A scope narrowed to SALES matches no GENERAL team (team_in_division), no GENERAL
-- person (scope_covers) and hides Support, so a Sales Operations Head who had been given the two departments saw none of their
-- attendance, people, tasks, reports, customers or tickets. The Department Head of a unified department already has no side
-- (tg_profiles_unified_head forces head_division to NULL); the Operations Head above them now gets the same rule: in a unified department
-- the scope is the whole department, whatever the person's function. Every other department keeps the function exactly as before, and an
-- Operations Head still sees only the departments assigned in operations_head_departments (no Super Admin permission is granted).
-- =============================================================================

create or replace function private.scopes_of(p_profile uuid)
returns table (department_id uuid, division text)
language sql stable security definer set search_path = '' as $$
  select distinct coalesce(d.facet_of, d.id), coalesce(d.facet_division, r.division)
    from (select p.department_id, p.head_division as division
            from public.profiles p
           where p.id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.department_id is not null
             and not (p.is_operations_head and exists (select 1 from public.operations_head_departments o
                                                         where o.profile_id = p.id and private.base_department(o.department_id) = private.base_department(p.department_id)))
          union
          select a.department_id, a.division
            from public.department_access a
            join public.profiles p on p.id = a.profile_id
           where a.profile_id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD'
          union
          -- an Operations Head's assigned departments: the row's function, else the person's; a unified Sales + Support department is always whole
          select o.department_id,
                 case when od.unified_sales_support then null else coalesce(o.division, p.head_division) end
            from public.operations_head_departments o
            join public.profiles p on p.id = o.profile_id
            join public.departments od on od.id = o.department_id
           where o.profile_id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.is_operations_head) r
    join public.departments d on d.id = r.department_id
   where d.facet_division is null or r.division is null or r.division = d.facet_division
$$;
revoke all on function private.scopes_of(uuid) from public, anon;
grant execute on function private.scopes_of(uuid) to authenticated, service_role;

-- =============================================================================
-- The supervision view of the unified departments (International, Reseller): one read-only function behind one page of the supervisor's own
-- dashboard. Departments are never named in the code: the ones the caller supervises AND that carry departments.unified_sales_support
-- (a department added later with the flag, and every employee added to it, appear by themselves).
--   * Super Admin: every unified department. Department Head / Operations Head: the unified departments in private.scopes_of(caller)
--     (an Operations Head: the assigned ones; a Department Head: their own). Team Leads, Team Members, clients and anyone else: FORBIDDEN.
--   * A department id outside that list is answered as NOT_FOUND (nothing is revealed about it).
--   * It only reads, from the same tables the other pages use (attendance_team_rows, work_tasks, task_daily_reports, work_report_packages,
--     customers, support_tickets, meetings). Nothing is approved, assigned or bypassed here: reports are shown with the status the existing
--     Team Lead / Department Head / Operations Head workflow gave them.
-- Definitions (the page says them too): Employees = active people placed in the department (no Super Admin); present / absent / late = today's
-- attendance (late = punch in after 10:30, the company rule); tasks = created in the date range; pending = not completed; overdue = pending and
-- past its due date; daily reports = task daily reports dated in the range; Sales activities = leads created in the range + appointments and
-- demos scheduled in it; Support activities = tickets raised in the range.
-- =============================================================================
create or replace function public.unified_supervision(
  p_section text default 'OVERVIEW', p_department uuid default null, p_team uuid default null, p_person uuid default null,
  p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_role text;
  v_super boolean;
  v_section text := upper(btrim(coalesce(p_section, 'OVERVIEW')));
  v_today date := private.office_today();
  v_to date := coalesce(p_to, private.office_today());
  v_from date;
  v_allowed uuid[];
  v_dep uuid[];
  v_out jsonb;
  v_limit constant integer := 300;
begin
  select p.role, p.role = 'SUPER_ADMIN' into v_role, v_super from public.profiles p where p.id = me and p.status = 'ACTIVE';
  if v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD') then
    raise exception 'FORBIDDEN: This page is for the supervisors of International and Reseller.' using errcode = '42501';
  end if;
  v_from := coalesce(p_from, v_to - 29);
  if v_from > v_to or v_to - v_from > 366 then
    raise exception 'VALIDATION_ERROR: Choose a date range of at most one year, starting before it ends.' using errcode = 'P0001';
  end if;
  if v_section not in ('OVERVIEW', 'TEAM', 'SALES', 'SUPPORT', 'TASKS', 'REPORTS', 'PERFORMANCE', 'MEETINGS') then
    raise exception 'VALIDATION_ERROR: Unknown section.' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(d.id order by d.name), '{}') into v_allowed
    from public.departments d
   where d.unified_sales_support and (v_super or d.id in (select s.department_id from private.scopes_of(me) s));
  if coalesce(array_length(v_allowed, 1), 0) = 0 then
    raise exception 'FORBIDDEN: No International or Reseller department is assigned to you.' using errcode = '42501';
  end if;
  if p_department is not null and not (p_department = any (v_allowed)) then
    raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0002';
  end if;
  v_dep := case when p_department is null then v_allowed else array[p_department] end;
  if p_team is not null and not exists (select 1 from public.teams t where t.id = p_team and t.department_id = any (v_dep)) then
    raise exception 'NOT_FOUND: Team not found.' using errcode = 'P0002';
  end if;
  if p_person is not null and not exists (select 1 from public.profiles x where x.id = p_person and x.department_id = any (v_dep) and x.status = 'ACTIVE') then
    raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002';
  end if;

  v_out := jsonb_build_object('section', v_section, 'from', v_from, 'to', v_to, 'today', v_today,
    'departments', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'slug', d.slug) order by d.name), '[]'::jsonb)
                      from public.departments d where d.id = any (v_allowed)),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'departmentId', t.department_id) order by t.name), '[]'::jsonb)
                from public.teams t where t.department_id = any (v_allowed)),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'departmentId', x.department_id, 'teamId', x.team_id) order by x.full_name), '[]'::jsonb)
                 from public.profiles x where x.status = 'ACTIVE' and x.role <> 'SUPER_ADMIN' and x.department_id = any (v_allowed)));

  if v_section = 'OVERVIEW' then
    return v_out || jsonb_build_object('rows', (
      with att as (select r.* from private.attendance_team_rows(v_today) r where r.department_id = any (v_dep)
                      and (p_team is null or r.team_id = p_team) and (p_person is null or r.profile_id = p_person)),
           emp as (select p.id, p.department_id from public.profiles p
                    where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and p.department_id = any (v_dep)
                      and (p_team is null or p.team_id = p_team) and (p_person is null or p.id = p_person)),
           tk as (select w.department_id, count(*) total, count(*) filter (where w.status = 'COMPLETED') completed,
                         count(*) filter (where w.status <> 'COMPLETED') pending,
                         count(*) filter (where w.status <> 'COMPLETED' and w.due_date < v_today) overdue
                    from public.work_tasks w
                   where w.department_id = any (v_dep) and w.created_at::date between v_from and v_to
                     and (p_team is null or w.team_id = p_team) and (p_person is null or w.assignee_id = p_person)
                   group by w.department_id),
           dr as (select r.department_id, count(*) submitted, count(*) filter (where r.status = 'PENDING') pending
                    from public.task_daily_reports r
                   where r.department_id = any (v_dep) and r.report_date between v_from and v_to
                     and (p_team is null or r.team_id = p_team) and (p_person is null or r.author_id = p_person)
                   group by r.department_id),
           sl as (select c.department_id, count(*) n from public.customers c
                   where c.department_id = any (v_dep) and c.lifecycle_stage <> 'CUSTOMER' and c.created_at::date between v_from and v_to
                     and (p_team is null or c.team_id = p_team) and (p_person is null or c.owner_id = p_person)
                   group by c.department_id),
           mt as (select x.department_id, count(*) n from public.meetings m join public.profiles x on x.id = m.host_id
                   where x.department_id = any (v_dep) and m.kind in ('APPOINTMENT', 'DEMO') and m.status not in ('DECLINED', 'CANCELLED')
                     and (m.starts_at at time zone 'Asia/Kolkata')::date between v_from and v_to
                     and (p_team is null or x.team_id = p_team) and (p_person is null or x.id = p_person)
                   group by x.department_id),
           sp as (select t.department_id, count(*) n, count(*) filter (where t.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED')) open_n,
                         count(*) filter (where t.status in ('RESOLVED', 'CLOSED')) done_n
                    from public.support_tickets t
                   where t.department_id = any (v_dep) and t.created_at::date between v_from and v_to
                     and (p_team is null or t.team_id = p_team) and (p_person is null or t.assignee_id = p_person)
                   group by t.department_id)
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', d.id, 'name', d.name,
               'employees', (select count(*) from emp where emp.department_id = d.id),
               'present', (select count(*) from att where att.department_id = d.id and att.punch_in_at is not null),
               'absent', (select count(*) from att where att.department_id = d.id and att.status = 'ABSENT'),
               'late', (select count(*) from att where att.department_id = d.id and att.late),
               'tasksAssigned', coalesce(tk.total, 0), 'tasksCompleted', coalesce(tk.completed, 0), 'tasksPending', coalesce(tk.pending, 0), 'tasksOverdue', coalesce(tk.overdue, 0),
               'reportsSubmitted', coalesce(dr.submitted, 0), 'reportsPending', coalesce(dr.pending, 0),
               'salesActivities', coalesce(sl.n, 0) + coalesce(mt.n, 0), 'supportActivities', coalesce(sp.n, 0),
               'leads', coalesce(sl.n, 0), 'appointments', coalesce(mt.n, 0),
               'ticketsOpen', coalesce(sp.open_n, 0), 'ticketsResolved', coalesce(sp.done_n, 0)) order by d.name), '[]'::jsonb)
        from public.departments d
        left join tk on tk.department_id = d.id left join dr on dr.department_id = d.id left join sl on sl.department_id = d.id
        left join mt on mt.department_id = d.id left join sp on sp.department_id = d.id
       where d.id = any (v_dep)));
  end if;

  if v_section = 'TEAM' then
    return v_out || jsonb_build_object('rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.full_name, 'email', p.email, 'role', p.role, 'designation', coalesce(nullif(p.position, ''), initcap(replace(lower(p.role::text), '_', ' '))),
               'departmentId', p.department_id, 'department', d.name, 'teamId', p.team_id, 'team', t.name,
               'teamLead', (select l.full_name from public.profiles l where l.id = p.manager_id)) order by d.name,
               case p.role when 'DEPARTMENT_HEAD' then 0 when 'TEAM_HEAD' then 1 else 2 end, p.full_name), '[]'::jsonb)
        from public.profiles p join public.departments d on d.id = p.department_id left join public.teams t on t.id = p.team_id
       where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and p.department_id = any (v_dep)
         and (p_team is null or p.team_id = p_team) and (p_person is null or p.id = p_person)));
  end if;

  if v_section = 'SALES' then
    return v_out || jsonb_build_object(
      'stages', (select coalesce(jsonb_object_agg(s.stage, s.n), '{}'::jsonb)
                   from (select c.lifecycle_stage stage, count(*) n from public.customers c
                          where c.department_id = any (v_dep) and c.lifecycle_stage <> 'CUSTOMER' and (p_team is null or c.team_id = p_team) and (p_person is null or c.owner_id = p_person)
                          group by c.lifecycle_stage) s),
      'rows', (select coalesce(jsonb_agg(x.j order by x.updated_at desc), '[]'::jsonb)
                 from (select c.updated_at, jsonb_build_object('id', c.id, 'name', c.name, 'stage', c.lifecycle_stage, 'status', c.lead_status,
                              'owner', o.full_name, 'department', d.name, 'team', t.name, 'nextFollowUpAt', c.next_follow_up_at, 'createdAt', c.created_at, 'updatedAt', c.updated_at) j
                         from public.customers c join public.profiles o on o.id = c.owner_id join public.departments d on d.id = c.department_id left join public.teams t on t.id = c.team_id
                        where c.department_id = any (v_dep) and c.lifecycle_stage <> 'CUSTOMER' and (p_team is null or c.team_id = p_team) and (p_person is null or c.owner_id = p_person)
                        order by c.updated_at desc limit v_limit) x),
      'appointments', (select coalesce(jsonb_agg(y.j order by y.starts_at), '[]'::jsonb)
                         from (select m.starts_at, jsonb_build_object('id', m.id, 'title', m.title, 'kind', m.kind, 'status', m.status, 'startsAt', m.starts_at, 'host', x.full_name, 'department', d.name) j
                                 from public.meetings m join public.profiles x on x.id = m.host_id join public.departments d on d.id = x.department_id
                                where x.department_id = any (v_dep) and m.kind in ('APPOINTMENT', 'DEMO') and m.status not in ('DECLINED', 'CANCELLED')
                                  and (m.starts_at at time zone 'Asia/Kolkata')::date between v_from and v_to and (p_team is null or x.team_id = p_team) and (p_person is null or x.id = p_person)
                                order by m.starts_at limit v_limit) y));
  end if;

  if v_section = 'SUPPORT' then
    return v_out || jsonb_build_object(
      'customers', (select count(*) from public.customers c where c.department_id = any (v_dep) and c.lifecycle_stage = 'CUSTOMER'
                       and (p_team is null or c.team_id = p_team) and (p_person is null or c.owner_id = p_person)),
      'statuses', (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb)
                     from (select t.status, count(*) n from public.support_tickets t
                            where t.department_id = any (v_dep) and (p_team is null or t.team_id = p_team) and (p_person is null or t.assignee_id = p_person)
                            group by t.status) s),
      'rows', (select coalesce(jsonb_agg(x.j order by x.updated_at desc), '[]'::jsonb)
                 from (select t.updated_at, jsonb_build_object('id', t.id, 'ticketNo', t.ticket_no, 'subject', t.subject, 'status', t.status, 'priority', t.priority,
                              'customer', c.name, 'assignee', a.full_name, 'department', d.name, 'team', tm.name, 'createdAt', t.created_at, 'resolvedAt', t.resolved_at) j
                         from public.support_tickets t join public.customers c on c.id = t.customer_id join public.departments d on d.id = t.department_id
                         left join public.profiles a on a.id = t.assignee_id left join public.teams tm on tm.id = t.team_id
                        where t.department_id = any (v_dep) and (p_team is null or t.team_id = p_team) and (p_person is null or t.assignee_id = p_person)
                        order by t.updated_at desc limit v_limit) x));
  end if;

  if v_section = 'TASKS' then
    return v_out || jsonb_build_object('rows', (
      select coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb)
        from (select w.created_at, jsonb_build_object('id', w.id, 'title', w.title, 'status', w.status, 'progress', w.progress, 'priority', w.priority, 'dueDate', w.due_date,
                     'overdue', w.status <> 'COMPLETED' and w.due_date < v_today, 'assignee', a.full_name, 'assignedBy', b.full_name, 'department', d.name, 'team', t.name,
                     'createdAt', w.created_at, 'completedAt', w.completed_at) j
                from public.work_tasks w join public.profiles a on a.id = w.assignee_id left join public.profiles b on b.id = w.assigned_by
                join public.departments d on d.id = w.department_id left join public.teams t on t.id = w.team_id
               where w.department_id = any (v_dep) and w.created_at::date between v_from and v_to
                 and (p_team is null or w.team_id = p_team) and (p_person is null or w.assignee_id = p_person)
               order by w.created_at desc limit v_limit) x));
  end if;

  if v_section = 'REPORTS' then
    return v_out || jsonb_build_object(
      'daily', (select coalesce(jsonb_agg(x.j order by x.report_date desc, x.submitted_at desc), '[]'::jsonb)
                  from (select r.report_date, r.submitted_at, jsonb_build_object('id', r.id, 'date', r.report_date, 'author', a.full_name, 'authorRole', a.role, 'department', d.name,
                               'team', t.name, 'task', w.title, 'status', r.status, 'reviewedBy', r.reviewed_by_name, 'reviewedAt', r.reviewed_at, 'submittedAt', r.submitted_at) j
                          from public.task_daily_reports r join public.profiles a on a.id = r.author_id join public.work_tasks w on w.id = r.task_id
                          join public.departments d on d.id = r.department_id left join public.teams t on t.id = r.team_id
                         where r.department_id = any (v_dep) and r.report_date between v_from and v_to and (p_team is null or r.team_id = p_team) and (p_person is null or r.author_id = p_person)
                         order by r.report_date desc, r.submitted_at desc limit v_limit) x),
      -- weekly packages: only the ones already submitted up the existing chain (Department Head -> Operations Head), never a draft
      'weekly', (select coalesce(jsonb_agg(x.j order by x.period_end desc), '[]'::jsonb)
                   from (select k.period_end, jsonb_build_object('id', k.id, 'title', k.title, 'department', d.name, 'periodStart', k.period_start, 'periodEnd', k.period_end,
                                'status', k.status, 'submittedBy', k.submitted_by_name, 'submittedAt', k.submitted_at, 'reviewedBy', k.oh_reviewer_name, 'reviewedAt', k.oh_reviewed_at) j
                           from public.work_report_packages k join public.departments d on d.id = k.department_id
                          where k.department_id = any (v_dep) and k.period_type = 'WEEKLY' and k.status not in ('DRAFT', 'COMPILING')
                            and k.period_end >= v_from and k.period_start <= v_to
                          order by k.period_end desc limit 100) x));
  end if;

  if v_section = 'PERFORMANCE' then
    return v_out || jsonb_build_object('rows', (
      select coalesce(jsonb_agg(x.j order by x.dep, case x.role when 'DEPARTMENT_HEAD' then 0 when 'TEAM_HEAD' then 1 else 2 end, x.nm), '[]'::jsonb)
        from (select d.name dep, p.role, p.full_name nm, jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role, 'departmentId', p.department_id, 'department', d.name,
                     'teamId', p.team_id, 'team', t.name,
                     'tasksAssigned', (select count(*) from public.work_tasks w where w.assignee_id = p.id and w.created_at::date between v_from and v_to),
                     'tasksCompleted', (select count(*) from public.work_tasks w where w.assignee_id = p.id and w.created_at::date between v_from and v_to and w.status = 'COMPLETED'),
                     'tasksPending', (select count(*) from public.work_tasks w where w.assignee_id = p.id and w.created_at::date between v_from and v_to and w.status <> 'COMPLETED'),
                     'tasksOverdue', (select count(*) from public.work_tasks w where w.assignee_id = p.id and w.created_at::date between v_from and v_to and w.status <> 'COMPLETED' and w.due_date < v_today),
                     'reportsSubmitted', (select count(*) from public.task_daily_reports r where r.author_id = p.id and r.report_date between v_from and v_to),
                     'reportsApproved', (select count(*) from public.task_daily_reports r where r.author_id = p.id and r.report_date between v_from and v_to and r.status = 'APPROVED'),
                     'daysPresent', (select count(*) from public.attendance_records a where a.profile_id = p.id and a.attendance_date between v_from and v_to and a.punch_in_at is not null),
                     'daysLate', (select count(*) from public.attendance_records a where a.profile_id = p.id and a.attendance_date between v_from and v_to and a.punch_in_at is not null
                                    and private.attendance_late_minutes(a.punch_in_at) > 0)) j
                from public.profiles p join public.departments d on d.id = p.department_id left join public.teams t on t.id = p.team_id
               where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and p.department_id = any (v_dep)
                 and (p_team is null or p.team_id = p_team) and (p_person is null or p.id = p_person)) x));
  end if;

  -- MEETINGS: the business meetings hosted by the people of these departments (never interviews, HR or CEO meetings; a request waiting for the supervisor is in the Meeting Request page)
  return v_out || jsonb_build_object('rows', (
    select coalesce(jsonb_agg(x.j order by x.starts_at desc), '[]'::jsonb)
      from (select m.starts_at, jsonb_build_object('id', m.id, 'reference', m.reference, 'title', m.title, 'kind', m.kind, 'status', m.status, 'startsAt', m.starts_at,
                   'host', h.full_name, 'department', d.name) j
              from public.meetings m join public.profiles h on h.id = m.host_id join public.departments d on d.id = h.department_id
             where h.department_id = any (v_dep) and m.kind in ('APPOINTMENT', 'DEMO', 'MEETING') and (m.starts_at at time zone 'Asia/Kolkata')::date between v_from and v_to
               and (p_team is null or h.team_id = p_team) and (p_person is null or h.id = p_person)
             order by m.starts_at desc limit v_limit) x));
end $$;
revoke all on function public.unified_supervision(text, uuid, uuid, uuid, date, date) from public, anon;
grant execute on function public.unified_supervision(text, uuid, uuid, uuid, date, date) to authenticated;

notify pgrst, 'reload schema';

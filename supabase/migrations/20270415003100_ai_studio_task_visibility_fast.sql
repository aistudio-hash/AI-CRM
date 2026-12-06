-- AI Studio at scale (AS-14, plan §27): who may see a task, worked out once per call instead of once per row. SAME ANSWERS.
--
-- Measured (docs/architecture/PERFORMANCE_BASELINE.md §3.7, scripts/perf/seed-ai-studio.sql: 50,000 tasks, 500,000 history rows): the Team
-- Lead's team task list took 15 s, the overview 7 s, global search 2 to 8 s and the project list 1 to 2 s. The cause was the same in each:
-- private.ai_studio_can_see_task(t) in a `where` over every task row, and each call reads the caller's profile again
-- (private.ai_studio_role()) and, for a Team Lead, the assignee's profile (private.direct_lead_of). DATABASE_GUIDE.md §5.
--
-- Measured on a fresh scratch database (every migration in order, then that seed), best of three, milliseconds, before -> after:
--   Team tasks, page 1: Team Lead 15,187 -> 40, Managing Director 4,052 -> 89.   Overview: Team Lead 6,827 -> 71.
--   Projects: Team Member 1,266 -> 72, Team Lead 938 -> 80, Managing Director 2,225 -> 81.   My Tasks, page 1: 288 -> 18 (member).
--   Global search "invoice": Team Member 5,065 -> 111, Team Lead 8,274 -> 163, Managing Director 2,021 -> 75.
-- The old and new bodies gave identical answers there for two members, two Team Leads and the Managing Director (55 calls).
--
-- Now private.ai_studio_task_scope() answers once per call: the caller's role, for a Team Lead the members they directly lead and the
-- projects whose backlog they see, and each function compares columns with that. The rule is private.ai_studio_can_see_task's
-- (20270414001200), unchanged; that function stays for the places that check one task.
--  - The members a Team Lead directly leads: private.direct_lead_of(m) can only be the caller when m.manager_id is the caller or empty
--    (with a manager it answers that manager or nothing), so only those members are asked.
--  - The backlog projects: private.ai_studio_backlog_lead's own test (on the project, or its lead), for every project once.
-- Redefined, each a copy of its latest definition with only the lines marked 20270415003100 changed:
--   public.ai_studio_tasks_page (20270415002300), private.search_ai_studio (20270221000100), public.ai_studio_overview (20270415002300),
--   public.ai_studio_projects_list (20270415002300).
-- The old bodies are kept in supabase/tests/ai_studio_task_visibility_fast_test.sql and compared for every AI Studio person.
-- Safe to run twice. No data is changed. Rollback: run the four definitions named above again, then drop private.ai_studio_task_scope().

create or replace function private.ai_studio_task_scope()
returns table (role text, team uuid[], backlog uuid[]) language sql stable security definer set search_path = '' as $$
  with c as (select private.ai_studio_role() as r, auth.uid() as me)
  select c.r,
         case when c.r = 'LEAD' then coalesce((select array_agg(m.id) from public.profiles m
                                                where m.role = 'TEAM_MEMBER' and m.team_id is not null and (m.manager_id = c.me or m.manager_id is null)
                                                  and private.direct_lead_of(m.id) = c.me), '{}') end,
         case when c.r = 'LEAD' then coalesce((select array_agg(pr.id) from public.ai_studio_projects pr
                                                where pr.lead_id = c.me or private.ai_studio_on_project(pr.id, c.me)), '{}') end
    from c
$$;
revoke all on function private.ai_studio_task_scope() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ai_studio_tasks_page(p_scope text DEFAULT 'mine'::text, p_project uuid DEFAULT NULL::uuid, p_status text DEFAULT NULL::text, p_assignee uuid DEFAULT NULL::uuid, p_page integer DEFAULT 1, p_page_size integer DEFAULT 25, p_kind text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_today date := private.ai_studio_today();
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_total bigint;
  v_items jsonb;
  v_vis_role text;     -- 20270415003100: private.ai_studio_can_see_task's rule, worked out once
  v_vis_team uuid[];
  v_vis_backlog uuid[];
begin
  select s.role, s.team, s.backlog into v_vis_role, v_vis_team, v_vis_backlog from private.ai_studio_task_scope() s;   -- 20270415003100
  if p_scope not in ('mine', 'ongoing', 'team') then raise exception 'VALIDATION_ERROR: Unknown task list.' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'OPEN', 'OVERDUE') then raise exception 'VALIDATION_ERROR: Unknown task status.' using errcode = 'P0001'; end if;
  if p_kind is not null and p_kind not in ('STANDARD', 'CROSS_TEAM') then raise exception 'VALIDATION_ERROR: Unknown assignment type.' using errcode = 'P0001'; end if;
  if p_scope = 'team' and v_role = 'MEMBER' then raise exception 'FORBIDDEN: Team tasks are for Team Leads and the Department Head.' using errcode = '42501'; end if;
  select count(*) into v_total from public.ai_studio_tasks t
   where coalesce(v_vis_role in ('ADMIN', 'HEAD') or (v_vis_role = 'LEAD' and (t.assignee_id = v_me or t.assigned_by = v_me or t.assignee_id = any(v_vis_team) or (t.assignee_id is null and t.project_id = any(v_vis_backlog)))) or (v_vis_role = 'MEMBER' and t.assignee_id = v_me), false)
             and (p_scope = 'team' or t.assignee_id = v_me)
             and (p_scope <> 'ongoing' or t.status in ('IN_PROGRESS', 'ON_HOLD'))
             and (p_project is null or t.project_id = p_project)
             and ((p_status is null and t.status <> 'CANCELLED') or t.status = p_status or (p_status = 'OPEN' and t.status not in ('COMPLETED', 'CANCELLED'))
                  or (p_status = 'OVERDUE' and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today))
             and (p_assignee is null or t.assignee_id = p_assignee)
             and (p_kind is null or t.assignment_type = p_kind);
  select coalesce(jsonb_agg(private.ai_studio_task_row(x) || jsonb_build_object('canDelete', private.ai_studio_delete_problem(x) is null)
                            order by (x.status in ('COMPLETED', 'CANCELLED')), x.due_date nulls last, x.created_at desc), '[]'::jsonb) into v_items
    from (select t.* from public.ai_studio_tasks t
           where coalesce(v_vis_role in ('ADMIN', 'HEAD') or (v_vis_role = 'LEAD' and (t.assignee_id = v_me or t.assigned_by = v_me or t.assignee_id = any(v_vis_team) or (t.assignee_id is null and t.project_id = any(v_vis_backlog)))) or (v_vis_role = 'MEMBER' and t.assignee_id = v_me), false)
             and (p_scope = 'team' or t.assignee_id = v_me)
             and (p_scope <> 'ongoing' or t.status in ('IN_PROGRESS', 'ON_HOLD'))
             and (p_project is null or t.project_id = p_project)
             and ((p_status is null and t.status <> 'CANCELLED') or t.status = p_status or (p_status = 'OPEN' and t.status not in ('COMPLETED', 'CANCELLED'))
                  or (p_status = 'OVERDUE' and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today))
             and (p_assignee is null or t.assignee_id = p_assignee)
             and (p_kind is null or t.assignment_type = p_kind)
           order by (t.status in ('COMPLETED', 'CANCELLED')), t.due_date nulls last, t.created_at desc
           limit v_size offset (v_page - 1) * v_size) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $function$;

create or replace function private.search_ai_studio(p_q text, p_tokens text[], p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_role();
  v_me uuid := auth.uid();
  v_tasks jsonb;
  v_projects jsonb;
  v_reports jsonb;
  v_vis_role text;     -- 20270415003100: private.ai_studio_can_see_task's rule, worked out once
  v_vis_team uuid[];
  v_vis_backlog uuid[];
begin
  if v_me is null or v_role is null then
    return jsonb_build_object('tasks', '[]'::jsonb, 'projects', '[]'::jsonb, 'reports', '[]'::jsonb);
  end if;
  select s.role, s.team, s.backlog into v_vis_role, v_vis_team, v_vis_backlog from private.ai_studio_task_scope() s;   -- 20270415003100
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title') filter (where (x ->> 'score')::int > 0), '[]'::jsonb) into v_tasks
    from (select jsonb_build_object('type', 'ai_studio_task', 'id', t.id, 'title', t.title,
                   'subtitle', concat_ws(' · ', pr.name, a.full_name, case when t.assignment_type = 'CROSS_TEAM' then 'Cross-team' end),
                   'meta', initcap(lower(replace(t.status, '_', ' '))),
                   'score', private.search_score(t.title, concat_ws(' ', t.title, pr.name, a.full_name, case when t.assignment_type = 'CROSS_TEAM' then 'cross team cross-team' end), p_q, p_tokens)) as x
            from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id join public.profiles a on a.id = t.assignee_id
           where (lower(t.title) like '%' || p_tokens[1] || '%' or lower(pr.name) like '%' || p_tokens[1] || '%' or lower(a.full_name) like '%' || p_tokens[1] || '%'
                  or (p_tokens[1] like 'cross%' and t.assignment_type = 'CROSS_TEAM'))
             and coalesce(v_vis_role in ('ADMIN', 'HEAD') or (v_vis_role = 'LEAD' and (t.assignee_id = v_me or t.assigned_by = v_me or t.assignee_id = any(v_vis_team) or (t.assignee_id is null and t.project_id = any(v_vis_backlog)))) or (v_vis_role = 'MEMBER' and t.assignee_id = v_me), false)
           order by t.created_at desc limit 200) s;
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title') filter (where (x ->> 'score')::int > 0), '[]'::jsonb) into v_projects
    from (select jsonb_build_object('type', 'ai_studio_project', 'id', pr.id, 'title', pr.name, 'subtitle', 'AI Studio project',
                   'meta', initcap(lower(pr.status)), 'score', private.search_score(pr.name, concat_ws(' ', pr.name, pr.description), p_q, p_tokens)) as x
            from public.ai_studio_projects pr
           where (lower(pr.name) like '%' || p_tokens[1] || '%' or lower(coalesce(pr.description, '')) like '%' || p_tokens[1] || '%')
             and (v_role in ('ADMIN', 'HEAD') or private.ai_studio_on_project(pr.id, v_me)
                  or exists (select 1 from public.ai_studio_tasks t where t.project_id = pr.id and t.assignee_id = v_me))
           limit 100) s;
  -- daily reports: by author, date, project, or a task they cover (20270219000100_ai_studio_consolidated_reports: ai_studio_report_tasks; an older
  -- report names its own project)
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title') filter (where (x ->> 'score')::int > 0), '[]'::jsonb) into v_reports
    from (select jsonb_build_object('type', 'ai_studio_report', 'id', r.id, 'title', format('Daily report · %s · %s', r.author_name, to_char(r.report_date, 'DD Mon YYYY')),
                   'subtitle', coalesce(pr.name, (select string_agg(distinct p2.name, ', ') from public.ai_studio_report_tasks rt join public.ai_studio_tasks t2 on t2.id = rt.task_id
                                                     join public.ai_studio_projects p2 on p2.id = t2.project_id where rt.report_id = r.id)),
                   'meta', initcap(lower(replace(r.status, '_', ' '))),
                   'score', private.search_score(r.author_name, concat_ws(' ', 'daily report', r.author_name, pr.name, to_char(r.report_date, 'DD Mon YYYY YYYY-MM-DD'),
                                                 (select string_agg(t2.title || ' ' || p2.name, ' ') from public.ai_studio_report_tasks rt join public.ai_studio_tasks t2 on t2.id = rt.task_id
                                                     join public.ai_studio_projects p2 on p2.id = t2.project_id where rt.report_id = r.id)), p_q, p_tokens)) as x
            from public.ai_studio_daily_reports r left join public.ai_studio_projects pr on pr.id = r.project_id
           where (lower(r.author_name) like '%' || p_tokens[1] || '%' or to_char(r.report_date, 'DD Mon YYYY YYYY-MM-DD') ilike '%' || p_tokens[1] || '%'
                  or lower(coalesce(pr.name, '')) like '%' || p_tokens[1] || '%' or (p_tokens[1] in ('daily', 'report', 'reports'))
                  or exists (select 1 from public.ai_studio_report_tasks rt join public.ai_studio_tasks t2 on t2.id = rt.task_id join public.ai_studio_projects p2 on p2.id = t2.project_id
                              where rt.report_id = r.id and (lower(t2.title) like '%' || p_tokens[1] || '%' or lower(p2.name) like '%' || p_tokens[1] || '%')))
             and private.ai_studio_can_see_report(r)
           order by r.report_date desc limit 200) s;
  return jsonb_build_object('tasks', (select coalesce(jsonb_agg(v), '[]'::jsonb) from (select v from jsonb_array_elements(v_tasks) with ordinality a(v, n) where n <= p_limit) z),
                            'projects', (select coalesce(jsonb_agg(v), '[]'::jsonb) from (select v from jsonb_array_elements(v_projects) with ordinality a(v, n) where n <= p_limit) z),
                            'reports', (select coalesce(jsonb_agg(v), '[]'::jsonb) from (select v from jsonb_array_elements(v_reports) with ordinality a(v, n) where n <= p_limit) z));
end $$;

CREATE OR REPLACE FUNCTION public.ai_studio_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_dept uuid := private.ai_studio_department();
  v_today date := private.ai_studio_today();
  v_out jsonb := jsonb_build_object('role', v_role, 'today', v_today);
  v_vis_role text;     -- 20270415003100: private.ai_studio_can_see_task's rule, worked out once
  v_vis_team uuid[];
  v_vis_backlog uuid[];
begin
  select s.role, s.team, s.backlog into v_vis_role, v_vis_team, v_vis_backlog from private.ai_studio_task_scope() s;   -- 20270415003100
  -- my own work (a Team Lead and a Team Member)
  if v_role in ('LEAD', 'MEMBER') then
    v_out := v_out || jsonb_build_object(
      'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'status', pr.status,
                       'tasks', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.assignee_id = v_me and t.status <> 'CANCELLED'),
                       'completed', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.assignee_id = v_me and t.status = 'COMPLETED')) order by pr.name)
                    from public.ai_studio_project_members m join public.ai_studio_projects pr on pr.id = m.project_id where m.profile_id = v_me), '[]'::jsonb),
      'myTasks', (select jsonb_build_object('total', count(*), 'assigned', count(*), 'ongoing', count(*) filter (where t.status = 'IN_PROGRESS'),
                          'completed', count(*) filter (where t.status = 'COMPLETED'), 'pending', count(*) filter (where t.status in ('ASSIGNED', 'ON_HOLD')),
                          'overdue', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today))
                    from public.ai_studio_tasks t where t.assignee_id = v_me and t.status <> 'CANCELLED'),
      'upcoming', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.due_date, x.created_at)
                              from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date is not null
                                       and t.due_date <= v_today + 14 order by t.due_date, t.created_at limit 8) x), '[]'::jsonb),
      'recent', coalesce((select jsonb_agg(jsonb_build_object('kind', y.kind, 'text', y.text, 'at', y.at, 'entityType', y.entity_type, 'entityId', y.entity_id) order by y.at desc)
                            from (select * from (
                                    select 'TASK' as kind, format('%s · %s · %s%% (%s)', t.title, initcap(replace(lower(u.status), '_', ' ')), u.progress, coalesce(u.author_name, 'Someone')) as text, u.created_at as at, 'ai_studio_task' as entity_type, t.id as entity_id
                                      from public.ai_studio_task_updates u join public.ai_studio_tasks t on t.id = u.task_id where t.assignee_id = v_me
                                    union all
                                    select 'REPORT', format('Daily report %s · %s (%s)', to_char(r.report_date, 'DD Mon'), lower(replace(e.to_status, '_', ' ')), coalesce(e.actor_name, 'Someone')), e.created_at, 'ai_studio_report', r.id
                                      from public.ai_studio_report_events e join public.ai_studio_daily_reports r on r.id = e.report_id where r.author_id = v_me
                                  ) z order by z.at desc limit 10) y), '[]'::jsonb),
      'dailyReport', jsonb_build_object(
        'todayStatus', (select r.status from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = v_today order by r.updated_at desc limit 1),
        'todayCount', (select count(*) from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = v_today and r.status <> 'DRAFT'),
        'returned', (select count(*) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH')),
        'pendingApproval', (select count(*) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status in ('PENDING_TL_APPROVAL', 'PENDING_DH_APPROVAL')),
        'approved', (select count(*) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status = 'APPROVED')));
  end if;

  -- a Team Lead also sees their team
  if v_role = 'LEAD' then
    v_out := v_out || jsonb_build_object('team', jsonb_build_object(
      'members', (select count(*) from public.profiles p where p.department_id = v_dept and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and private.direct_lead_of(p.id) = v_me),
      'tasks', (select jsonb_build_object('total', count(*), 'ongoing', count(*) filter (where t.status = 'IN_PROGRESS'), 'completed', count(*) filter (where t.status = 'COMPLETED'),
                         'pending', count(*) filter (where t.status in ('ASSIGNED', 'ON_HOLD')), 'overdue', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today))
                  from public.ai_studio_tasks t where t.assignee_id <> v_me and t.status <> 'CANCELLED' and coalesce(v_vis_role in ('ADMIN', 'HEAD') or (v_vis_role = 'LEAD' and (t.assignee_id = v_me or t.assigned_by = v_me or t.assignee_id = any(v_vis_team) or (t.assignee_id is null and t.project_id = any(v_vis_backlog)))) or (v_vis_role = 'MEMBER' and t.assignee_id = v_me), false)),
      'reportsToReview', (select count(*) from public.ai_studio_daily_reports r where r.status = 'PENDING_TL_APPROVAL' and private.ai_studio_report_lead(r) = v_me),
      'reportsToday', (select count(*) from public.ai_studio_daily_reports r where r.report_date = v_today and r.status <> 'DRAFT' and r.author_role = 'MEMBER' and private.ai_studio_report_lead(r) = v_me)));
  end if;

  -- the Department Head and the Super Admin see the whole department
  if v_role in ('ADMIN', 'HEAD') then
    v_out := v_out || jsonb_build_object('department', jsonb_build_object(
      'employees', (select count(*) from public.profiles p where p.department_id = v_dept and p.status = 'ACTIVE'),
      'leads', (select count(*) from public.profiles p where p.department_id = v_dept and p.status = 'ACTIVE' and p.role = 'TEAM_HEAD'),
      'members', (select count(*) from public.profiles p where p.department_id = v_dept and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'),
      'unassignedMembers', (select count(*) from public.profiles p where p.department_id = v_dept and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and private.direct_lead_of(p.id) is null),
      'activeProjects', (select count(*) from public.ai_studio_projects where status = 'ACTIVE'),
      'tasks', (select jsonb_build_object('assigned', count(*), 'ongoing', count(*) filter (where status = 'IN_PROGRESS'), 'completed', count(*) filter (where status = 'COMPLETED'),
                         'pending', count(*) filter (where status in ('ASSIGNED', 'ON_HOLD')), 'overdue', count(*) filter (where status not in ('COMPLETED', 'CANCELLED') and due_date < v_today))
                  from public.ai_studio_tasks where status <> 'CANCELLED'),
      'reportsAwaitingHead', (select count(*) from public.ai_studio_daily_reports where status = 'PENDING_DH_APPROVAL'),
      'reportsAwaitingLead', (select count(*) from public.ai_studio_daily_reports where status = 'PENDING_TL_APPROVAL'),
      'reportsApproved', (select count(*) from public.ai_studio_daily_reports where status = 'APPROVED'),
      'reportsToday', (select count(*) from public.ai_studio_daily_reports where report_date = v_today and status <> 'DRAFT'),
      'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'status', pr.status,
                       'total', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.status <> 'CANCELLED'),
                       'completed', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.status = 'COMPLETED'),
                       'ongoing', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.status = 'IN_PROGRESS'),
                       'progress', (select coalesce(round(avg(t.progress)), 0) from public.ai_studio_tasks t where t.project_id = pr.id and t.status <> 'CANCELLED'),
                       'leads', coalesce((select jsonb_agg(l.full_name order by l.full_name) from public.ai_studio_project_members m join public.profiles l on l.id = m.profile_id
                                           where m.project_id = pr.id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE'), '[]'::jsonb)) order by (pr.status = 'ARCHIVED'), pr.name)
                              from public.ai_studio_projects pr), '[]'::jsonb)));
  end if;
  return v_out;
end $function$;

CREATE OR REPLACE FUNCTION public.ai_studio_projects_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_vis_role text;     -- 20270415003100: private.ai_studio_can_see_task's rule, worked out once
  v_vis_team uuid[];
  v_vis_backlog uuid[];
begin
  select s.role, s.team, s.backlog into v_vis_role, v_vis_team, v_vis_backlog from private.ai_studio_task_scope() s;   -- 20270415003100
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', pr.id, 'name', pr.name, 'description', pr.description, 'status', pr.status, 'createdAt', pr.created_at, 'deadlineAt', pr.deadline_at,
      'mine', exists (select 1 from public.ai_studio_project_members m where m.project_id = pr.id and m.profile_id = v_me),
      'viaTask', not exists (select 1 from public.ai_studio_project_members m where m.project_id = pr.id and m.profile_id = v_me)
                 and exists (select 1 from public.ai_studio_tasks t where t.project_id = pr.id and t.assignee_id = v_me),
      'leads', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.full_name) order by l.full_name)
                           from public.ai_studio_project_members m join public.profiles l on l.id = m.profile_id
                          where m.project_id = pr.id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE'
                            and (v_role in ('ADMIN', 'HEAD') or l.id = v_me or v_role = 'MEMBER' and l.id = private.direct_lead_of(v_me))), '[]'::jsonb),
      'memberCount', (select count(*) from public.ai_studio_project_members m join public.profiles x on x.id = m.profile_id
                       where m.project_id = pr.id and x.role = 'TEAM_MEMBER' and x.status = 'ACTIVE'
                         and (v_role in ('ADMIN', 'HEAD') or v_role = 'LEAD' and private.direct_lead_of(x.id) = v_me or v_role = 'MEMBER' and x.id = v_me)),
      'tasks', (select jsonb_build_object('total', count(*), 'assigned', count(*) filter (where t.status = 'ASSIGNED'),
                         'ongoing', count(*) filter (where t.status = 'IN_PROGRESS'), 'onHold', count(*) filter (where t.status = 'ON_HOLD'),
                         'completed', count(*) filter (where t.status = 'COMPLETED'),
                         'progress', coalesce(round(avg(t.progress)), 0))
                  from public.ai_studio_tasks t where t.project_id = pr.id and t.status <> 'CANCELLED' and coalesce(v_vis_role in ('ADMIN', 'HEAD') or (v_vis_role = 'LEAD' and (t.assignee_id = v_me or t.assigned_by = v_me or t.assignee_id = any(v_vis_team) or (t.assignee_id is null and t.project_id = any(v_vis_backlog)))) or (v_vis_role = 'MEMBER' and t.assignee_id = v_me), false)),
      -- 20270414000200
      'code', pr.code, 'businessObjective', pr.business_objective, 'startDate', pr.start_date, 'priority', pr.priority,
      'repositoryLinks', pr.repository_links,
      'owner', (select jsonb_build_object('id', o.id, 'name', o.full_name) from public.profiles o where o.id = pr.owner_id),
      'lead', (select jsonb_build_object('id', l.id, 'name', l.full_name) from public.profiles l where l.id = pr.lead_id),
      'codeLocked', exists (select 1 from public.ai_studio_tasks t where t.project_id = pr.id and t.task_key is not null)
    ) order by (pr.status = 'ARCHIVED'), pr.name)
    from public.ai_studio_projects pr
   where v_role in ('ADMIN', 'HEAD')
      or exists (select 1 from public.ai_studio_project_members m where m.project_id = pr.id and m.profile_id = v_me)
      or exists (select 1 from public.ai_studio_tasks t where t.project_id = pr.id and t.assignee_id = v_me)), '[]'::jsonb);
end $function$;

revoke all on function public.ai_studio_tasks_page(text, uuid, text, uuid, integer, integer, text) from public, anon;
grant execute on function public.ai_studio_tasks_page(text, uuid, text, uuid, integer, integer, text) to authenticated;
revoke all on function private.search_ai_studio(text, text[], integer) from public, anon;
grant execute on function private.search_ai_studio(text, text[], integer) to authenticated;
revoke all on function public.ai_studio_overview() from public, anon;
grant execute on function public.ai_studio_overview() to authenticated;
revoke all on function public.ai_studio_projects_list() from public, anon;
grant execute on function public.ai_studio_projects_list() to authenticated;

notify pgrst, 'reload schema';

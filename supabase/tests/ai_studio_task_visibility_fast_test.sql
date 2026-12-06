-- =============================================================================
-- AI Studio at scale (AS-14, migration 20270415003100): who may see a task is worked out once per call, and the answers are exactly as before.
-- The previous bodies of public.ai_studio_tasks_page, private.search_ai_studio, public.ai_studio_overview and public.ai_studio_projects_list
-- are kept below as test.old_*; they ask private.ai_studio_can_see_task row by row, so the comparison also fails if that rule later changes
-- in a way the new functions do not follow (DATABASE_GUIDE.md §6).
-- Compared for every AI Studio person in the database (this test's and the ones the suites left), the Super Admin and someone of another
-- department: the rule itself on every task, then every task list (each scope, status, project and assignment type), the overview, the
-- project list and the search. Own people, projects and tasks cover each branch of the rule: a Team Lead's own, given and team tasks; a
-- member with no Team Lead; the backlog (given by the Department Head) of a project the Team Lead is on, leads, or neither; a cross-team task; cancelled, done and overdue.
-- Own rows are removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio AS-14: task visibility worked out once per call, the same answers'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415003100_ai_studio_task_visibility_fast.sql
\i supabase/migrations/20270415003100_ai_studio_task_visibility_fast.sql

-- the previous body of public.ai_studio_tasks_page, unchanged but for its name
CREATE OR REPLACE FUNCTION test.old_ai_studio_tasks_page(p_scope text DEFAULT 'mine'::text, p_project uuid DEFAULT NULL::uuid, p_status text DEFAULT NULL::text, p_assignee uuid DEFAULT NULL::uuid, p_page integer DEFAULT 1, p_page_size integer DEFAULT 25, p_kind text DEFAULT NULL::text)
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
begin
  if p_scope not in ('mine', 'ongoing', 'team') then raise exception 'VALIDATION_ERROR: Unknown task list.' using errcode = 'P0001'; end if;
  if p_status is not null and p_status not in ('ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED', 'OPEN', 'OVERDUE') then raise exception 'VALIDATION_ERROR: Unknown task status.' using errcode = 'P0001'; end if;
  if p_kind is not null and p_kind not in ('STANDARD', 'CROSS_TEAM') then raise exception 'VALIDATION_ERROR: Unknown assignment type.' using errcode = 'P0001'; end if;
  if p_scope = 'team' and v_role = 'MEMBER' then raise exception 'FORBIDDEN: Team tasks are for Team Leads and the Department Head.' using errcode = '42501'; end if;
  select count(*) into v_total from public.ai_studio_tasks t
   where private.ai_studio_can_see_task(t)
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
           where private.ai_studio_can_see_task(t)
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
grant execute on function test.old_ai_studio_tasks_page(text, uuid, text, uuid, integer, integer, text) to authenticated;

-- the previous body of private.search_ai_studio, unchanged but for its name
create or replace function test.old_search_ai_studio(p_q text, p_tokens text[], p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_role();
  v_me uuid := auth.uid();
  v_tasks jsonb;
  v_projects jsonb;
  v_reports jsonb;
begin
  if v_me is null or v_role is null then
    return jsonb_build_object('tasks', '[]'::jsonb, 'projects', '[]'::jsonb, 'reports', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title') filter (where (x ->> 'score')::int > 0), '[]'::jsonb) into v_tasks
    from (select jsonb_build_object('type', 'ai_studio_task', 'id', t.id, 'title', t.title,
                   'subtitle', concat_ws(' · ', pr.name, a.full_name, case when t.assignment_type = 'CROSS_TEAM' then 'Cross-team' end),
                   'meta', initcap(lower(replace(t.status, '_', ' '))),
                   'score', private.search_score(t.title, concat_ws(' ', t.title, pr.name, a.full_name, case when t.assignment_type = 'CROSS_TEAM' then 'cross team cross-team' end), p_q, p_tokens)) as x
            from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id join public.profiles a on a.id = t.assignee_id
           where (lower(t.title) like '%' || p_tokens[1] || '%' or lower(pr.name) like '%' || p_tokens[1] || '%' or lower(a.full_name) like '%' || p_tokens[1] || '%'
                  or (p_tokens[1] like 'cross%' and t.assignment_type = 'CROSS_TEAM'))
             and private.ai_studio_can_see_task(t)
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
grant execute on function test.old_search_ai_studio(text, text[], integer) to authenticated;

-- the previous body of public.ai_studio_overview, unchanged but for its name
CREATE OR REPLACE FUNCTION test.old_ai_studio_overview()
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
begin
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
                  from public.ai_studio_tasks t where t.assignee_id <> v_me and t.status <> 'CANCELLED' and private.ai_studio_can_see_task(t)),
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
grant execute on function test.old_ai_studio_overview() to authenticated;

-- the previous body of public.ai_studio_projects_list, unchanged but for its name
CREATE OR REPLACE FUNCTION test.old_ai_studio_projects_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
begin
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
                  from public.ai_studio_tasks t where t.project_id = pr.id and t.status <> 'CANCELLED' and private.ai_studio_can_see_task(t)),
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
grant execute on function test.old_ai_studio_projects_list() to authenticated;

create or replace function test.vl_login(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false) $$;
-- a call's answer, or its refusal as text (a Team Member's team list is refused by both)
create or replace function test.vl_try(p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  execute p_sql into v; return coalesce(v, 'null'::jsonb);
exception when others then return jsonb_build_object('error', sqlerrm);
end $$;
-- the new rule, as the migration's functions write it, for one task
create or replace function test.vl_new_sees(t public.ai_studio_tasks) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := auth.uid(); v_vis_role text; v_vis_team uuid[]; v_vis_backlog uuid[];
begin
  select s.role, s.team, s.backlog into v_vis_role, v_vis_team, v_vis_backlog from private.ai_studio_task_scope() s;
  return coalesce(v_vis_role in ('ADMIN', 'HEAD') or (v_vis_role = 'LEAD' and (t.assignee_id = v_me or t.assigned_by = v_me or t.assignee_id = any(v_vis_team)
                  or (t.assignee_id is null and t.project_id = any(v_vis_backlog)))) or (v_vis_role = 'MEMBER' and t.assignee_id = v_me), false);
end $$;
create or replace function test.vl_rule_differs() returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.ai_studio_tasks t where private.ai_studio_can_see_task(t) is distinct from test.vl_new_sees(t) $$;
create or replace function test.vl_seen() returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.ai_studio_tasks t where private.ai_studio_can_see_task(t) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_tasks where title like 'VL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'VL %');
delete from ai_studio_projects where name like 'VL %';
delete from auth.users where email like 'vl.%@example.com';
delete from test.users where name like 'vl\_%';
select set_config('ai_studio.task_cancel', '', false);

create or replace function test.vlmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'vl.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'VL ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_role = 'DEPARTMENT_HEAD' then private.ai_studio_department() end,
      'provisioned_team_id', case when p_role <> 'DEPARTMENT_HEAD' then test.team('ai-studio', 'AI Studio Team') end)) $$;
-- the department's head: a department has only one, so an earlier test's head (the full suite leaves ai_studio_test's) is used when there is one
insert into test.users (name, id)
select 'vl_head', p.id from profiles p
 where p.role = 'DEPARTMENT_HEAD' and p.department_id = private.ai_studio_department() order by p.created_at limit 1;
select test.vlmk('vl_head', 'DEPARTMENT_HEAD') where not exists (select 1 from test.users where name = 'vl_head');
select test.vlmk('vl_lead1', 'TEAM_HEAD'), test.vlmk('vl_lead2', 'TEAM_HEAD'),
       test.vlmk('vl_m1', 'TEAM_MEMBER'), test.vlmk('vl_m2', 'TEAM_MEMBER'), test.vlmk('vl_m3', 'TEAM_MEMBER');
update profiles set manager_id = test.id('vl_lead1') where id = test.id('vl_m1');
update profiles set manager_id = test.id('vl_lead2') where id = test.id('vl_m2');
update profiles set manager_id = null where id = test.id('vl_m3');          -- a member with no Team Lead
-- (private.direct_lead_of's last branch, a member of another department led by the only Team Lead of their team, cannot name an AI Studio
-- Team Lead: a profile's team is in its own department (profiles_team_in_department), so that member's team has no AI Studio Team Lead.
-- The scope still asks direct_lead_of for members without a manager, so it stays exact if that constraint ever changes.)
-- A: lead1 is on it; B: lead2 leads it without being on it; C: nobody of the test's
insert into ai_studio_projects (name, code, lead_id) values ('VL Alpha', 'VLA', null), ('VL Beta', 'VLB', test.id('vl_lead2')), ('VL Gamma', 'VLC', null);
insert into ai_studio_project_members (project_id, profile_id)
select p.id, test.id(x.who) from (values ('VL Alpha', 'vl_lead1'), ('VL Alpha', 'vl_m1'), ('VL Alpha', 'vl_m2'), ('VL Beta', 'vl_m2'), ('VL Beta', 'vl_m3'), ('VL Gamma', 'vl_m3')) x(proj, who)
  join ai_studio_projects p on p.name = x.proj;
insert into ai_studio_tasks (project_id, title, priority, assigned_by, assignee_id, status, progress, due_date, created_at, dev_stage, assignment_type, cancelled_at, cancel_reason)
select p.id, 'VL ' || x.title || ' ' || x.word, 'MEDIUM', test.id(x.giver), case when x.who is null then null else test.id(x.who) end, x.status, x.progress,
       current_date + x.due, now() - (x.n || ' minutes')::interval,
       case when x.who is null then 'BACKLOG' when x.status = 'COMPLETED' then 'DONE' when x.status = 'CANCELLED' then 'CANCELLED'
            when x.status = 'ASSIGNED' then 'ASSIGNED' else 'IN_DEVELOPMENT' end, x.kind,
       case when x.status = 'CANCELLED' then now() end, case when x.status = 'CANCELLED' then 'VL: not needed' end
  from (values (1, 'VL Alpha', 'lead1 own', 'vl_lead1', 'vl_lead1', 'IN_PROGRESS', 30, 3, 'STANDARD', 'quokka'),
               (2, 'VL Alpha', 'm1 from lead1', 'vl_lead1', 'vl_m1', 'ASSIGNED', 0, 5, 'STANDARD', 'quokka'),
               (3, 'VL Alpha', 'm1 overdue', 'vl_lead1', 'vl_m1', 'IN_PROGRESS', 50, -2, 'STANDARD', 'wombat'),
               (4, 'VL Alpha', 'm2 from lead1', 'vl_lead1', 'vl_m2', 'ON_HOLD', 20, 1, 'STANDARD', 'wombat'),
               (5, 'VL Beta', 'm2 from lead2', 'vl_lead2', 'vl_m2', 'IN_PROGRESS', 60, 4, 'STANDARD', 'quokka'),
               (6, 'VL Beta', 'm3 from lead2', 'vl_lead2', 'vl_m3', 'COMPLETED', 100, -5, 'STANDARD', 'wombat'),
               (7, 'VL Gamma', 'm3 from head', 'vl_head', 'vl_m3', 'IN_PROGRESS', 10, 2, 'STANDARD', 'quokka'),
               (8, 'VL Alpha', 'idea alpha', 'vl_head', null, 'ASSIGNED', 0, 9, 'STANDARD', 'quokka'),
               (9, 'VL Beta', 'idea beta', 'vl_head', null, 'ASSIGNED', 0, 9, 'STANDARD', 'wombat'),
               (10, 'VL Gamma', 'idea gamma', 'vl_head', null, 'ASSIGNED', 0, 9, 'STANDARD', 'quokka'),
               (11, 'VL Alpha', 'm1 cancelled', 'vl_lead1', 'vl_m1', 'CANCELLED', 0, 1, 'STANDARD', 'quokka'),
               (12, 'VL Alpha', 'cross team', 'vl_lead1', 'tm_a', 'IN_PROGRESS', 10, 6, 'CROSS_TEAM', 'quokka'),
               (13, 'VL Beta', 'm1 from lead2', 'vl_lead2', 'vl_m1', 'ASSIGNED', 0, 7, 'STANDARD', 'wombat'),
               (14, 'VL Gamma', 'm2 from head', 'vl_head', 'vl_m2', 'COMPLETED', 100, -1, 'STANDARD', 'quokka'))
       x(n, proj, title, giver, who, status, progress, due, kind, word)
  join ai_studio_projects p on p.name = x.proj;

-- everyone compared: AI Studio's active people (this test's and the suites'), the Super Admin, a member of Sales
create temporary table vl_people as
select p.id, coalesce(u.name, p.full_name) who, private.ai_studio_role(p.id) as r
  from profiles p left join test.users u on u.id = p.id
 where p.status = 'ACTIVE' and (private.ai_studio_role(p.id) is not null or p.id = test.id('tm_a'));
create temporary table vl_out (who text, what text, same boolean, old jsonb, new jsonb);
grant all on vl_people, vl_out to authenticated;
select test.check((select count(*) from vl_people where r = 'LEAD') >= 2 and (select count(*) from vl_people where r = 'MEMBER') >= 3
                  and (select count(*) from vl_people where r = 'HEAD') >= 1 and (select count(*) from vl_people where r = 'ADMIN') >= 1
                  and (select count(*) from vl_people where r is null) = 1, 'people of every role, and one of another department');

do $$
declare p record; c record; v_old jsonb; v_new jsonb;
  v_a uuid := (select id from public.ai_studio_projects where name = 'VL Alpha');
  v_b uuid := (select id from public.ai_studio_projects where name = 'VL Beta');
begin
  for p in select * from vl_people order by who loop
    perform test.vl_login(p.id);
    set local role authenticated;
    insert into vl_out values (p.who, 'the rule on every task', test.vl_rule_differs() = 0, to_jsonb(test.vl_seen()), null);
    for c in
      select format('tasks %s %s %s %s', sc, coalesce(st, '-'), coalesce(pj, '-'), coalesce(k, '-')) what,
             format('select %%s(%L, %s, %s, null, 1, 100, %s)', sc, coalesce(quote_literal(pj_id::text) || '::uuid', 'null'), coalesce(quote_literal(st), 'null'),
                    coalesce(quote_literal(k), 'null')) tpl
        from unnest(array['mine', 'ongoing', 'team']) sc
       cross join unnest(array[null, 'OPEN', 'OVERDUE', 'COMPLETED', 'CANCELLED', 'ON_HOLD']) st
       cross join (values (null::text, null::uuid), ('Alpha', v_a), ('Beta', v_b)) pj(pj, pj_id)
       cross join unnest(array[null, 'CROSS_TEAM']) k
      union all select 'overview', 'select to_jsonb(%s())' from (values (1)) o
      union all select 'projects', 'select to_jsonb(%s())' from (values (1)) o
      union all select 'search ' || q, format('select %%s(%L, %L::text[], 50)', q, '{' || q || '}') from unnest(array['vl', 'quokka', 'wombat', 'cross', 'idea']) q
    loop
      v_old := test.vl_try(format(c.tpl, case when c.what like 'tasks%' then 'test.old_ai_studio_tasks_page' when c.what = 'overview' then 'test.old_ai_studio_overview'
                                               when c.what = 'projects' then 'test.old_ai_studio_projects_list' else 'test.old_search_ai_studio' end));
      v_new := test.vl_try(format(c.tpl, case when c.what like 'tasks%' then 'public.ai_studio_tasks_page' when c.what = 'overview' then 'public.ai_studio_overview'
                                               when c.what = 'projects' then 'public.ai_studio_projects_list' else 'private.search_ai_studio' end));
      insert into vl_out values (p.who, c.what, v_old = v_new, v_old, v_new);
    end loop;
    reset role;
  end loop;
end $$;
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   the same answers'
select test.check((select count(*) from vl_out where not same) = 0,
                  format('every call answers as before (%s calls for %s people; first difference: %s)', (select count(*) from vl_out), (select count(*) from vl_people),
                         coalesce((select who || ' / ' || what from vl_out where not same order by who, what limit 1), 'none')));
\echo '   about real rows'
select test.check((select count(distinct old) from vl_out where what = 'the rule on every task') >= 4, 'different people see different numbers of tasks');
select test.check((select (old ->> 'total')::int from vl_out where who = 'vl_lead1' and what = 'tasks team - - -') >= 5
                  and (select (old ->> 'total')::int from vl_out where who = 'vl_lead1' and what = 'tasks mine - - -') = 1,
                  'a Team Lead''s team list holds their own, given, team and backlog tasks; their own list one');
select test.check((select old -> 'items' @> '[{"title": "VL idea alpha quokka"}]' and not old -> 'items' @> '[{"title": "VL idea gamma quokka"}]'
                     from vl_out where who = 'vl_lead1' and what = 'tasks team - - -'), 'the backlog of the Team Lead''s project, not of another');
select test.check((select old -> 'items' @> '[{"title": "VL idea beta wombat"}]' from vl_out where who = 'vl_lead2' and what = 'tasks team - - -'),
                  'the backlog of a project the Team Lead leads without being on it');
select test.check((select old -> 'items' @> '[{"title": "VL m1 from lead2 wombat"}]' from vl_out where who = 'vl_lead1' and what = 'tasks team - - -')
                  and not (select old -> 'items' @> '[{"title": "VL m3 from head quokka"}]' from vl_out where who = 'vl_lead1' and what = 'tasks team - - -'),
                  'another Team Lead''s task for one''s own member, not a member without a Team Lead');
select test.check((select old ? 'error' from vl_out where who = 'vl_m1' and what = 'tasks team - - -')
                  and (select old ? 'error' from vl_out where who = 'tm_a' and what = 'overview'), 'the refusals are compared too');
select test.check((select jsonb_array_length(old -> 'tasks') from vl_out where who = 'vl_lead1' and what = 'search quokka') >= 2
                  and (select jsonb_array_length(old -> 'tasks') from vl_out where who = 'vl_m3' and what = 'search quokka') = 1, 'the search finds tasks, each their own');
select test.check((select count(*) from vl_out where what like 'tasks %' and (old ->> 'total')::int > 0) >= 100, 'many task lists that are not empty');

\echo '   access'
select test.check(not has_function_privilege('authenticated', 'private.ai_studio_task_scope()', 'execute')
                  and not has_function_privilege('anon', 'public.ai_studio_tasks_page(text, uuid, text, uuid, integer, integer, text)', 'execute')
                  and has_function_privilege('authenticated', 'public.ai_studio_projects_list()', 'execute'), 'the grants are as before; the scope is the functions'' own');

\echo '   cleanup'
select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_tasks where title like 'VL %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'VL %');
delete from ai_studio_projects where name like 'VL %';
delete from auth.users where email like 'vl.%@example.com';
delete from test.users where name like 'vl\_%';
select set_config('ai_studio.task_cancel', '', false);
drop function test.vlmk(text, text);
drop function test.vl_rule_differs();
drop function test.vl_seen();
drop function test.vl_new_sees(public.ai_studio_tasks);
drop function test.vl_try(text);
drop function test.vl_login(uuid);
\echo '   AI Studio AS-14: task visibility checks passed'

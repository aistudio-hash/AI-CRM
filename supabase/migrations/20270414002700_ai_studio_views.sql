-- AI Studio developer management, Phase 9b: the project view and the person view of the Managing Director's command centre
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §24; the owner's decision D8: tickets as counts only).
--
-- Two read functions for the Managing Director (and a Department Head of AI Studio), each loaded when the view is opened:
--   * public.ai_studio_project_view(project): the project (status, owner, lead, dates, objective, documentation and repository links),
--     its people, its open tasks by stage, the overdue and the blocked ones (the first 10 of each, with the full counts), the tasks
--     waiting on an unfinished task, its milestones, its last releases, and its tickets as COUNTS (open, urgent: D8, no title or reference).
--   * public.ai_studio_person_view(person): an AI Studio person (their role, Team Lead, projects), their open tasks by stage, overdue, on
--     hold, blocked, the first 10 open ones; the last 30 days: tasks completed, code reviews and QA decisions made, blockers raised,
--     ticket progress updates written (a COUNT, D8), daily reports by status; reviews and completions waiting for them; their capacity
--     for the next two weeks (the rule of 20270414001100); their approved performance records (the reviewers' page shows the rest).
--   Attendance is not repeated here: the workspace's Attendance page keeps its own rules.
-- Cancelled tasks (20270414002300) are counted apart and listed nowhere. Nothing is written.
--
-- Added: the two functions. Safe to run twice ("create or replace"). No data is changed or deleted. Rollback: drop the two functions.

create or replace function public.ai_studio_project_view(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_today date := private.ai_studio_today();
  pr public.ai_studio_projects;
begin
  if v_role not in ('ADMIN', 'HEAD') then
    raise exception 'FORBIDDEN: The project view of the command centre is for the Managing Director.' using errcode = '42501';
  end if;
  select * into pr from public.ai_studio_projects x where x.id = p_project;
  if pr.id is null then
    raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'project', jsonb_build_object('id', pr.id, 'name', pr.name, 'code', pr.code, 'status', pr.status, 'priority', pr.priority,
                                  'description', pr.description, 'businessObjective', pr.business_objective, 'startDate', pr.start_date,
                                  'deadlineAt', pr.deadline_at, 'repositoryLinks', pr.repository_links,
                                  'owner', (select o.full_name from public.profiles o where o.id = pr.owner_id),
                                  'lead', (select l.full_name from public.profiles l where l.id = pr.lead_id)),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role) order by p.role = 'TEAM_MEMBER', p.full_name)
                          from public.ai_studio_project_members m join public.profiles p on p.id = m.profile_id
                         where m.project_id = pr.id and p.status = 'ACTIVE'), '[]'::jsonb),
    'tasks', (select jsonb_build_object(
                'open', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'),
                'completed', count(*) filter (where t.status = 'COMPLETED'),
                'cancelled', count(*) filter (where t.status = 'CANCELLED' or t.dev_stage = 'CANCELLED'),
                'overdue', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED' and t.due_date < v_today),
                'blocked', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'
                                              and exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null)),
                'waitingOnOthers', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'
                                              and exists (select 1 from public.ai_studio_task_links k join public.ai_studio_tasks d on d.id = k.to_task
                                                           where k.from_task = t.id and k.kind = 'DEPENDS_ON' and d.status <> 'COMPLETED')),
                'byStage', coalesce((select jsonb_object_agg(s.dev_stage, s.n) from (
                             select x.dev_stage, count(*) as n from public.ai_studio_tasks x
                              where x.project_id = pr.id and x.status not in ('COMPLETED', 'CANCELLED') and x.dev_stage is distinct from 'CANCELLED'
                              group by 1) s), '{}'::jsonb))
                from public.ai_studio_tasks t where t.project_id = pr.id),
    'overdue', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'taskKey', x.task_key, 'title', x.title, 'priority', x.priority, 'devStage', x.dev_stage,
                                                             'dueDate', x.due_date, 'assignee', x.assignee) order by x.due_date, x.id)
                           from (select t.id, t.task_key, t.title, t.priority, t.dev_stage, t.due_date, a.full_name as assignee
                                   from public.ai_studio_tasks t left join public.profiles a on a.id = t.assignee_id
                                  where t.project_id = pr.id and t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'
                                    and t.due_date < v_today
                                  order by t.due_date, t.id limit 10) x), '[]'::jsonb),
    'blocked', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'taskKey', x.task_key, 'title', x.title, 'devStage', x.dev_stage,
                                                             'since', x.since, 'category', x.category, 'assignee', x.assignee) order by x.since, x.id)
                           from (select t.id, t.task_key, t.title, t.dev_stage, b.since, b.category, a.full_name as assignee
                                   from public.ai_studio_tasks t
                                   join (select y.task_id, min(y.raised_at) as since, (array_agg(y.category order by y.raised_at, y.id))[1] as category
                                           from public.ai_studio_task_blockers y where y.resolved_at is null group by y.task_id) b on b.task_id = t.id
                                   left join public.profiles a on a.id = t.assignee_id
                                  where t.project_id = pr.id and t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'
                                  order by b.since, t.id limit 10) x), '[]'::jsonb),
    'milestones', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'targetDate', m.target_date, 'status', m.status,
                                                                'late', m.status = 'OPEN' and m.target_date < v_today) order by m.position, m.target_date nulls last, m.id)
                              from public.ai_studio_milestones m where m.project_id = pr.id and m.status <> 'CANCELLED'), '[]'::jsonb),
    'releases', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'environment', r.environment, 'status', r.status,
                                                              'plannedDate', r.planned_date, 'deployedAt', r.deployed_at) order by r.created_at desc, r.id)
                            from (select * from public.ai_studio_releases x where x.project_id = pr.id order by x.created_at desc, x.id limit 5) r), '[]'::jsonb),
    -- D8: numbers only
    'tickets', (select jsonb_build_object('open', count(distinct b.id) filter (where private.dev_bug_open(b.status)),
                                          'urgent', count(distinct b.id) filter (where private.dev_bug_open(b.status) and b.priority = 'URGENT'))
                  from public.dev_bug_task_links l join public.ai_studio_tasks t on t.id = l.task_id join public.dev_bugs b on b.id = l.bug_id
                 where t.project_id = pr.id));
end $$;
revoke all on function public.ai_studio_project_view(uuid) from public, anon;
grant execute on function public.ai_studio_project_view(uuid) to authenticated;

create or replace function public.ai_studio_person_view(p_person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_today date := private.ai_studio_today();
  v_since timestamptz := now() - interval '30 days';
  v_hours numeric;
  p public.profiles;
begin
  if v_role not in ('ADMIN', 'HEAD') then
    raise exception 'FORBIDDEN: The person view of the command centre is for the Managing Director.' using errcode = '42501';
  end if;
  select * into p from public.profiles x where x.id = p_person;
  -- someone outside AI Studio: "not found" (nobody learns about another department here)
  if p.id is null or p.department_id is distinct from private.ai_studio_department() or p.status not in ('ACTIVE', 'SUSPENDED') then
    raise exception 'NOT_FOUND: Person not found in AI Studio.' using errcode = 'P0001';
  end if;
  select s.hours_per_day into v_hours from public.ai_studio_workload_settings s where s.id;
  return jsonb_build_object(
    'person', jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role, 'position', p."position", 'status', p.status,
                                 'lead', case when p.role = 'TEAM_MEMBER' then (select l.full_name from public.profiles l where l.id = private.direct_lead_of(p.id)) end),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'status', pr.status) order by pr.name)
                            from public.ai_studio_project_members m join public.ai_studio_projects pr on pr.id = m.project_id where m.profile_id = p.id), '[]'::jsonb),
    'tasks', (select jsonb_build_object(
                'open', count(*),
                'overdue', count(*) filter (where t.due_date < v_today),
                'onHold', count(*) filter (where t.status = 'ON_HOLD'),
                'blocked', count(*) filter (where exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null)),
                'byStage', coalesce((select jsonb_object_agg(s.dev_stage, s.n) from (
                             select x.dev_stage, count(*) as n from public.ai_studio_tasks x
                              where x.assignee_id = p.id and x.status not in ('COMPLETED', 'CANCELLED') and x.dev_stage is distinct from 'CANCELLED'
                              group by 1) s), '{}'::jsonb))
                from public.ai_studio_tasks t
               where t.assignee_id = p.id and t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'),
    'openTasks', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'taskKey', x.task_key, 'title', x.title, 'priority', x.priority, 'devStage', x.dev_stage,
                                                               'dueDate', x.due_date, 'project', x.project, 'overdue', x.due_date < v_today)
                                            order by x.due_date nulls last, x.id)
                             from (select t.id, t.task_key, t.title, t.priority, t.dev_stage, t.due_date, pr.name as project
                                     from public.ai_studio_tasks t left join public.ai_studio_projects pr on pr.id = t.project_id
                                    where t.assignee_id = p.id and t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'
                                    order by t.due_date nulls last, t.id limit 10) x), '[]'::jsonb),
    'last30Days', jsonb_build_object(
      'completed', (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status = 'COMPLETED' and t.completed_at >= v_since),
      'codeReviews', (select count(*) from public.ai_studio_task_reviews r where r.reviewer_id = p.id and r.kind = 'CODE' and r.decision <> 'PENDING' and r.decided_at >= v_since),
      'qaDecisions', (select count(*) from public.ai_studio_task_reviews r where r.reviewer_id = p.id and r.kind = 'QA' and r.decision <> 'PENDING' and r.decided_at >= v_since),
      'blockersRaised', (select count(*) from public.ai_studio_task_blockers b where b.raised_by = p.id and b.raised_at >= v_since),
      -- D8: a count of their ticket progress updates, nothing about the tickets
      'ticketUpdates', (select count(*) from public.dev_bug_events e where e.actor_id = p.id and e.kind = 'PROGRESS' and e.created_at >= v_since),
      'dailyReports', (select jsonb_build_object('submitted', count(*) filter (where r.status <> 'DRAFT'), 'approved', count(*) filter (where r.status = 'APPROVED'),
                                                 'returned', count(*) filter (where r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH')),
                                                 'pending', count(*) filter (where r.status in ('PENDING_TL_APPROVAL', 'PENDING_DH_APPROVAL')))
                         from public.ai_studio_daily_reports r where r.author_id = p.id and r.report_date >= v_today - 29),
      'weeklyReports', case when p.role = 'TEAM_HEAD' then (select count(*) from public.ai_studio_weekly_reports w where w.lead_id = p.id and w.week_start >= v_today - 29 and w.status <> 'DRAFT') end),
    'waitingForThem', jsonb_build_object(
      'codeReviews', (select count(*) from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
                       where r.kind = 'CODE' and r.decision = 'PENDING' and r.superseded_at is null and t.dev_stage = 'CODE_REVIEW'
                         and (r.reviewer_id = p.id or (r.reviewer_id is null and exists (select 1 from public.ai_studio_task_people tp
                                                                                           where tp.task_id = t.id and tp.profile_id = p.id and tp.role = 'REVIEWER')))),
      'reportsToReview', case when p.role = 'TEAM_HEAD' then (select count(*) from public.ai_studio_daily_reports r
                                                                where r.status = 'PENDING_TL_APPROVAL' and r.lead_id = p.id) end),
    'capacity', private.ai_studio_capacity_person(p.id, v_today, v_today + 13, coalesce(v_hours, 7)) - 'nextDeadlines',
    'performance', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'periodStart', x.period_start, 'periodEnd', x.period_end, 'score', x.score, 'rating', x.rating)
                                              order by x.period_start desc)
                               from (select * from public.performance_records r where r.subject_id = p.id and r.status = 'APPROVED'
                                      order by r.period_start desc limit 6) x), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_person_view(uuid) from public, anon;
grant execute on function public.ai_studio_person_view(uuid) to authenticated;

notify pgrst, 'reload schema';

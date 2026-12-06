-- AI Studio developer management, Phase 9a: the Managing Director's Engineering Command Centre (docs/architecture/
-- AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §24; the owner's decision D8: "the Managing Director sees counts only" of tickets).
--
-- Two read functions, for the Managing Director (and a Department Head of AI Studio, who sees the same department):
--   * public.ai_studio_command_centre(): the department in numbers: active projects, open tasks by stage, overdue, blocked, on hold;
--     tickets as COUNTS ONLY (open, urgent, untriaged, past the reply target, escalated: private.dev_bug_sla_summary, no title or
--     reference, D8); what waits for a decision (code reviews, completion approvals, Production releases, daily reports for the final
--     approval); this week (done, due, milestones) and the last six weeks' completed tasks; and the size of every attention list.
--   * public.ai_studio_attention(kind, offset, limit): one attention list, a page at a time. Every count above is the size of the same
--     list (both read private.ai_studio_attention_items with the same kind: a count can never disagree with its list).
-- The lists: OVERDUE_HIGH (open High / Urgent tasks past their due date), BLOCKED (open tasks with a blocker raised more than 2 working
-- days ago and not resolved), REVIEW_WAITING (a code review or a completion approval waiting more than 1 working day), QA_WAITING (a task
-- in Testing for more than 1 working day), RELEASE_APPROVAL (Production releases still Planned: waiting for their approval, D5),
-- REPORT_RETURNED (daily reports returned and not sent again), OVER_CAPACITY (people whose estimated work due in the next two weeks is
-- more than their working hours, the rule of 20270414001100). Working days: private.office_working_day (the office calendar).
-- Cancelled tasks (20270414002300) are in none of them. Nothing is written; no ticket is read beyond the counts.
--
-- Added: private.ai_studio_working_cutoff, private.ai_studio_attention_items, the two public functions, two partial indexes.
-- Safe to run twice ("create or replace", "if not exists"). No data is changed or deleted.
-- Rollback: drop the four functions and the two indexes.

create index if not exists ai_studio_task_blockers_open_since_idx on public.ai_studio_task_blockers (raised_at) where resolved_at is null;
create index if not exists ai_studio_task_reviews_pending_idx on public.ai_studio_task_reviews (submitted_at)
  where decision = 'PENDING' and superseded_at is null;

-- the moment that is p_days working days before now (the same time of day): a wait older than this is longer than p_days working days
create or replace function private.ai_studio_working_cutoff(p_days integer)
returns timestamptz language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.ai_studio_today();
  d date := v_today;
  n integer := 0;
begin
  while n < greatest(coalesce(p_days, 0), 0) and v_today - d < 60 loop
    d := d - 1;
    if private.office_working_day(d) then n := n + 1; end if;
  end loop;
  return now() - make_interval(days => v_today - d);
end $$;
revoke all on function private.ai_studio_working_cutoff(integer) from public, anon, authenticated;

-- one attention list: (sort key, tie-break, item). The caller (an ADMIN or HEAD function) has checked the role.
create or replace function private.ai_studio_attention_items(p_kind text)
returns table (sort_key numeric, tie uuid, item jsonb) language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.ai_studio_today();
  v_block_cut timestamptz;
  v_wait_cut timestamptz;
  v_hours numeric;
begin
  if p_kind = 'OVERDUE_HIGH' then
    return query
      select (t.due_date - v_today)::numeric * 10 + case t.priority when 'URGENT' then 0 else 1 end, t.id,
             jsonb_build_object('kind', p_kind, 'entity', 'task', 'id', t.id, 'taskKey', t.task_key, 'title', t.title, 'priority', t.priority,
                                'devStage', t.dev_stage, 'dueDate', t.due_date, 'overdueDays', v_today - t.due_date,
                                'project', pr.name, 'assignee', a.full_name)
        from public.ai_studio_tasks t
        left join public.ai_studio_projects pr on pr.id = t.project_id
        left join public.profiles a on a.id = t.assignee_id
       where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'
         and t.priority in ('HIGH', 'URGENT') and t.due_date < v_today;
  elsif p_kind = 'BLOCKED' then
    v_block_cut := private.ai_studio_working_cutoff(2);
    return query
      select extract(epoch from b.since)::numeric, t.id,
             jsonb_build_object('kind', p_kind, 'entity', 'task', 'id', t.id, 'taskKey', t.task_key, 'title', t.title, 'priority', t.priority,
                                'devStage', t.dev_stage, 'dueDate', t.due_date, 'since', b.since, 'category', b.category, 'blockers', b.n,
                                'project', pr.name, 'assignee', a.full_name)
        from (select x.task_id, min(x.raised_at) as since, count(*) as n,
                     (array_agg(x.category order by x.raised_at, x.id))[1] as category
                from public.ai_studio_task_blockers x
               where x.resolved_at is null and x.raised_at < v_block_cut
               group by x.task_id) b
        join public.ai_studio_tasks t on t.id = b.task_id
        left join public.ai_studio_projects pr on pr.id = t.project_id
        left join public.profiles a on a.id = t.assignee_id
       where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED';
  elsif p_kind = 'REVIEW_WAITING' then
    v_wait_cut := private.ai_studio_working_cutoff(1);
    return query
      select extract(epoch from r.submitted_at)::numeric, r.id,
             jsonb_build_object('kind', p_kind, 'entity', 'task', 'id', t.id, 'taskKey', t.task_key, 'title', t.title, 'priority', t.priority,
                                'devStage', t.dev_stage, 'dueDate', t.due_date, 'since', r.submitted_at, 'reviewKind', r.kind, 'round', r.round,
                                'project', pr.name, 'assignee', a.full_name)
        from public.ai_studio_task_reviews r
        join public.ai_studio_tasks t on t.id = r.task_id
        left join public.ai_studio_projects pr on pr.id = t.project_id
        left join public.profiles a on a.id = t.assignee_id
       where r.decision = 'PENDING' and r.superseded_at is null and r.submitted_at < v_wait_cut
         and (r.kind = 'COMPLETION' or (r.kind = 'CODE' and t.dev_stage = 'CODE_REVIEW'))
         and t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED';
  elsif p_kind = 'QA_WAITING' then
    v_wait_cut := private.ai_studio_working_cutoff(1);
    return query
      select extract(epoch from coalesce(t.stage_changed_at, t.updated_at))::numeric, t.id,
             jsonb_build_object('kind', p_kind, 'entity', 'task', 'id', t.id, 'taskKey', t.task_key, 'title', t.title, 'priority', t.priority,
                                'devStage', t.dev_stage, 'dueDate', t.due_date, 'since', coalesce(t.stage_changed_at, t.updated_at),
                                'project', pr.name, 'assignee', a.full_name)
        from public.ai_studio_tasks t
        left join public.ai_studio_projects pr on pr.id = t.project_id
        left join public.profiles a on a.id = t.assignee_id
       where t.dev_stage = 'TESTING' and t.status not in ('COMPLETED', 'CANCELLED')
         and coalesce(t.stage_changed_at, t.updated_at) < v_wait_cut;
  elsif p_kind = 'RELEASE_APPROVAL' then
    return query
      select extract(epoch from coalesce(r.planned_date::timestamptz, r.created_at))::numeric, r.id,
             jsonb_build_object('kind', p_kind, 'entity', 'release', 'id', r.id, 'projectId', r.project_id, 'project', pr.name,
                                'version', r.version, 'environment', r.environment, 'plannedDate', r.planned_date, 'since', r.created_at,
                                'responsible', p.full_name)
        from public.ai_studio_releases r
        join public.ai_studio_projects pr on pr.id = r.project_id
        left join public.profiles p on p.id = r.responsible_id
       where r.environment = 'PRODUCTION' and r.status = 'PLANNED';
  elsif p_kind = 'REPORT_RETURNED' then
    return query
      select (r.report_date - v_today)::numeric, r.id,
             jsonb_build_object('kind', p_kind, 'entity', 'report', 'id', r.id, 'reportDate', r.report_date, 'status', r.status,
                                'since', r.updated_at, 'author', p.full_name)
        from public.ai_studio_daily_reports r
        left join public.profiles p on p.id = r.author_id
       where r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH');
  elsif p_kind = 'OVER_CAPACITY' then
    select s.hours_per_day into v_hours from public.ai_studio_workload_settings s where s.id;
    v_hours := coalesce(v_hours, 7);
    return query
      select -(c.x ->> 'effortHours')::numeric + (c.x ->> 'capacityHours')::numeric, c.id,
             jsonb_build_object('kind', p_kind, 'entity', 'person', 'id', c.id, 'name', c.full_name, 'role', c.role,
                                'from', v_today, 'to', v_today + 13,
                                'effortHours', (c.x ->> 'effortHours')::numeric, 'capacityHours', (c.x ->> 'capacityHours')::numeric,
                                'dueInWindow', (c.x ->> 'dueInWindow')::integer, 'leaveDays', (c.x ->> 'leaveDays')::numeric)
        from (select q.id, q.full_name, q.role::text as role, private.ai_studio_capacity_person(q.id, v_today, v_today + 13, v_hours) as x
                from public.profiles q
               where q.status = 'ACTIVE' and q.department_id = private.ai_studio_department() and q.role in ('TEAM_HEAD', 'TEAM_MEMBER')
                 -- only people with open dated work can be over (no capacity sum for everybody else)
                 and exists (select 1 from public.ai_studio_tasks t where t.assignee_id = q.id and t.status not in ('COMPLETED', 'CANCELLED')
                                and t.dev_stage is distinct from 'CANCELLED' and t.due_date is not null and t.due_date <= v_today + 13)) c
       where c.x ->> 'load' = 'OVER';
  end if;
  -- any other kind: no rows (the public function refuses it first)
end $$;
revoke all on function private.ai_studio_attention_items(text) from public, anon, authenticated;

create or replace function public.ai_studio_command_centre()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_today date := private.ai_studio_today();
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_kinds constant text[] := array['OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY'];
begin
  if v_role not in ('ADMIN', 'HEAD') then
    raise exception 'FORBIDDEN: The command centre is for the Managing Director.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'today', v_today,
    'weekStart', v_week,
    'projects', (select jsonb_build_object('active', count(*) filter (where p.status = 'ACTIVE'), 'onHold', count(*) filter (where p.status = 'ON_HOLD'))
                   from public.ai_studio_projects p),
    'tasks', (select jsonb_build_object(
                'open', count(*),
                'byStage', coalesce((select jsonb_object_agg(s.dev_stage, s.n) from (
                             select x.dev_stage, count(*) as n from public.ai_studio_tasks x
                              where x.status not in ('COMPLETED', 'CANCELLED') and x.dev_stage is distinct from 'CANCELLED' group by 1) s), '{}'::jsonb),
                'overdue', count(*) filter (where t.due_date < v_today),
                'onHold', count(*) filter (where t.status = 'ON_HOLD'),
                'unassigned', count(*) filter (where t.assignee_id is null),
                'blocked', count(*) filter (where exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null)))
                from public.ai_studio_tasks t
               where t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'),
    -- D8: numbers only
    'tickets', private.dev_bug_sla_summary(),
    'approvals', jsonb_build_object(
      'codeReviews', (select count(*) from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
                       where r.kind = 'CODE' and r.decision = 'PENDING' and r.superseded_at is null and t.dev_stage = 'CODE_REVIEW'),
      'completions', (select count(*) from public.ai_studio_task_reviews r join public.ai_studio_tasks t on t.id = r.task_id
                       where r.kind = 'COMPLETION' and r.decision = 'PENDING' and r.superseded_at is null
                         and t.status not in ('COMPLETED', 'CANCELLED') and t.dev_stage is distinct from 'CANCELLED'),
      'productionReleases', (select count(*) from public.ai_studio_releases r where r.environment = 'PRODUCTION' and r.status = 'PLANNED'),
      'reportsAwaitingFinal', (select count(*) from public.ai_studio_daily_reports r where r.status = 'PENDING_DH_APPROVAL')),
    'week', jsonb_build_object(
      'done', (select count(*) from public.ai_studio_tasks t
                where t.status = 'COMPLETED' and (t.completed_at at time zone 'Asia/Kolkata')::date between v_week and v_week + 6),
      'due', (select count(*) from public.ai_studio_tasks t
               where t.due_date between v_week and v_week + 6 and t.status <> 'CANCELLED' and t.dev_stage is distinct from 'CANCELLED'),
      'dueDone', (select count(*) from public.ai_studio_tasks t
                   where t.due_date between v_week and v_week + 6 and t.status = 'COMPLETED'),
      'milestonesDue', (select count(*) from public.ai_studio_milestones m where m.target_date between v_week and v_week + 6 and m.status <> 'CANCELLED'),
      'milestonesDone', (select count(*) from public.ai_studio_milestones m where m.target_date between v_week and v_week + 6 and m.status = 'DONE'),
      -- completed tasks in each of the last six weeks, the oldest first (this week last)
      'trend', (select jsonb_agg(jsonb_build_object('weekStart', w.ws, 'done',
                         (select count(*) from public.ai_studio_tasks t
                           where t.status = 'COMPLETED' and (t.completed_at at time zone 'Asia/Kolkata')::date between w.ws and w.ws + 6)) order by w.ws)
                  from (select (v_week - 7 * g)::date as ws from generate_series(0, 5) g) w)),
    'attention', (select jsonb_agg(jsonb_build_object('kind', k.kind, 'count', (select count(*) from private.ai_studio_attention_items(k.kind))) order by k.ord)
                    from unnest(v_kinds) with ordinality as k (kind, ord)));
end $$;
revoke all on function public.ai_studio_command_centre() from public, anon;
grant execute on function public.ai_studio_command_centre() to authenticated;

create or replace function public.ai_studio_attention(p_kind text, p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_kind text := upper(btrim(coalesce(p_kind, '')));
  v_offset integer := coalesce(p_offset, 0);
  v_limit integer := coalesce(p_limit, 20);
  v_total integer;
  v_items jsonb;
begin
  if v_role not in ('ADMIN', 'HEAD') then
    raise exception 'FORBIDDEN: The command centre is for the Managing Director.' using errcode = '42501';
  end if;
  if v_kind not in ('OVERDUE_HIGH', 'BLOCKED', 'REVIEW_WAITING', 'QA_WAITING', 'RELEASE_APPROVAL', 'REPORT_RETURNED', 'OVER_CAPACITY') then
    raise exception 'VALIDATION_ERROR: Choose one of the attention lists.' using errcode = 'P0001';
  end if;
  if v_offset < 0 or v_offset > 10000 or v_limit < 1 or v_limit > 50 then
    raise exception 'VALIDATION_ERROR: Ask for 1 to 50 items from position 0 to 10000.' using errcode = 'P0001';
  end if;
  with a as (select * from private.ai_studio_attention_items(v_kind))
  select (select count(*) from a),
         coalesce((select jsonb_agg(p.item order by p.sort_key, p.tie)
                     from (select * from a order by a.sort_key, a.tie offset v_offset limit v_limit) p), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('kind', v_kind, 'total', v_total, 'offset', v_offset, 'items', v_items,
                            'nextOffset', case when v_offset + v_limit < v_total then v_offset + v_limit end);
end $$;
revoke all on function public.ai_studio_attention(text, integer, integer) from public, anon;
grant execute on function public.ai_studio_attention(text, integer, integer) to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- AI Studio: the project board (Phase 4b of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §11.1)
--
--  * ai_studio_board(project, filters): one call returns a project's tasks in seven columns over the task's stage (dev_stage):
--    Backlog · Assigned · In development (with Planning) · Code review · Testing · Release (Ready for release and Deployed) ·
--    Done (the last 14 days). Cancelled tasks are not on the board.
--  * Each column carries its exact count and at most `limits[column]` cards (default 50, at most 500), newest change first; the screen
--    asks again with a larger limit for "Show more".
--  * Filters: sprint (a sprint of this project, or NONE for the tasks in no sprint), assignee, task type, priority, blocked only, overdue only.
--  * Who reads the board: whoever sees the project (as the plan, 20270414000900). Cards are the tasks the caller may open (the task window's
--    rule); the others are counted ("hidden"), never named. The people offered as a filter are the assignees of the cards.
--  * A card carries the moves the caller may make now (`nextStages`, the rule of the task window). The board moves a card with the
--    existing ai_studio_task_move (version check, request key, history, audit, notification): nothing about moving changes here.
-- Read-only: no table, no column, no change to any existing function. The code works before this migration runs (the function is missing:
-- the board says it is not switched on) and the migration with the old code. Safe to run twice.
--
-- Rollback: drop function if exists public.ai_studio_board(uuid, jsonb), private.ai_studio_board_card(public.ai_studio_tasks);
-- =============================================================================

-- one card: what the board shows, and where the caller may move it now
create or replace function private.ai_studio_board_card(t public.ai_studio_tasks)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'taskKey', t.task_key, 'title', t.title, 'devStage', t.dev_stage, 'status', t.status, 'priority', t.priority,
    'taskType', t.task_type, 'progress', t.progress, 'dueDate', t.due_date, 'estimateHours', t.estimate_hours, 'version', t.version,
    'stageChangedAt', t.stage_changed_at, 'reopenCount', t.reopen_count,
    'assigneeId', t.assignee_id, 'assigneeName', (select p.full_name from public.profiles p where p.id = t.assignee_id),
    'sprintName', (select s.name from public.ai_studio_sprints s where s.id = t.sprint_id),
    'overdue', t.status <> 'COMPLETED' and t.due_date is not null and t.due_date < private.ai_studio_today(),
    'onHold', t.status = 'ON_HOLD',
    'blocked', exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null),
    -- the moves are the task window's: only for the people who may move it (a helper on the task reads the card, moves nothing)
    'nextStages', case when private.ai_studio_can_see_task(t) then private.ai_studio_next_stages(t) else '[]'::jsonb end)
$$;
revoke all on function private.ai_studio_board_card(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_board_card(public.ai_studio_tasks) to authenticated;

create or replace function public.ai_studio_board(p_project uuid, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pr public.ai_studio_projects;
  v_p jsonb := coalesce(p, '{}'::jsonb);
  v_sprint text := nullif(btrim(coalesce(v_p->>'sprint', '')), '');
  v_assignee text := nullif(btrim(coalesce(v_p->>'assignee', '')), '');
  v_type text := nullif(btrim(coalesce(v_p->>'type', '')), '');
  v_priority text := nullif(btrim(coalesce(v_p->>'priority', '')), '');
  v_blocked boolean := coalesce(v_p->>'blocked', 'false') = 'true';
  v_overdue boolean := coalesce(v_p->>'overdue', 'false') = 'true';
  v_limits jsonb := coalesce(v_p->'limits', '{}'::jsonb);
  v_uuid text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_today date := private.ai_studio_today();
  v_key text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if jsonb_typeof(v_p) <> 'object' or jsonb_typeof(v_limits) <> 'object' then
    raise exception 'VALIDATION_ERROR: The board filters are malformed.' using errcode = 'P0001';
  end if;
  select * into pr from public.ai_studio_projects where id = p_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  if v_sprint is not null and v_sprint <> 'NONE' then
    if v_sprint !~ v_uuid or not exists (select 1 from public.ai_studio_sprints s where s.id = v_sprint::uuid and s.project_id = pr.id) then
      raise exception 'VALIDATION_ERROR: Choose a sprint of this project.' using errcode = 'P0001';
    end if;
  end if;
  if v_assignee is not null and v_assignee !~ v_uuid then raise exception 'VALIDATION_ERROR: Choose a person from the list.' using errcode = 'P0001'; end if;
  if v_priority is not null and v_priority not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT') then
    raise exception 'VALIDATION_ERROR: Choose a priority from the list.' using errcode = 'P0001';
  end if;
  if v_type is not null and v_type !~ '^[A-Z_]{2,40}$' then raise exception 'VALIDATION_ERROR: Choose a task type from the list.' using errcode = 'P0001'; end if;
  for v_key in select jsonb_object_keys(v_limits) loop
    if v_key not in ('BACKLOG', 'ASSIGNED', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'RELEASE', 'DONE')
       or jsonb_typeof(v_limits->v_key) <> 'number' or (v_limits->>v_key)::numeric not between 1 and 500
       or (v_limits->>v_key)::numeric <> trunc((v_limits->>v_key)::numeric) then
      raise exception 'VALIDATION_ERROR: A column shows 1 to 500 cards.' using errcode = 'P0001';
    end if;
  end loop;

  return (
    with cols(col, label, pos) as (
      values ('BACKLOG', 'Backlog', 1), ('ASSIGNED', 'Assigned', 2), ('IN_DEVELOPMENT', 'In development', 3), ('CODE_REVIEW', 'Code review', 4),
             ('TESTING', 'Testing', 5), ('RELEASE', 'Release', 6), ('DONE', 'Done (14 days)', 7)
    ),
    -- the project's tasks on the board (the stage index keeps this to one project); whether the caller may open each is asked once
    base as (
      select x.id, x.assignee_id, x.task_type, x.priority, x.status, x.due_date, x.sprint_id, x.stage_changed_at, x.created_at,
             case when x.dev_stage in ('PLANNING', 'IN_DEVELOPMENT') then 'IN_DEVELOPMENT'
                  when x.dev_stage in ('READY_FOR_RELEASE', 'DEPLOYED') then 'RELEASE'
                  else x.dev_stage end col,
             private.ai_studio_on_task(x) opens
        from public.ai_studio_tasks x
       where x.project_id = pr.id
         and x.dev_stage in ('BACKLOG', 'ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DEPLOYED', 'DONE')
         and (x.dev_stage <> 'DONE'
              or coalesce(x.completed_at, x.stage_changed_at, x.created_at) >= ((v_today - 14)::timestamp at time zone 'Asia/Kolkata'))
    ),
    picked as (
      select b.* from base b
       where (v_sprint is null or (v_sprint = 'NONE' and b.sprint_id is null) or (v_sprint <> 'NONE' and b.sprint_id = v_sprint::uuid))
         and (v_assignee is null or b.assignee_id = v_assignee::uuid)
         and (v_type is null or b.task_type = v_type)
         and (v_priority is null or b.priority = v_priority)
         and (not v_overdue or (b.status <> 'COMPLETED' and b.due_date is not null and b.due_date < v_today))
         and (not v_blocked or (b.status <> 'COMPLETED'
                                and exists (select 1 from public.ai_studio_task_blockers k where k.task_id = b.id and k.resolved_at is null)))
    )
    select jsonb_build_object(
      'projectId', pr.id, 'projectName', pr.name, 'projectStatus', pr.status,
      'columns', (select jsonb_agg(jsonb_build_object(
                    'key', c.col, 'label', c.label,
                    'count', (select count(*) from picked s where s.col = c.col and s.opens),
                    'limit', coalesce((v_limits->>c.col)::integer, 50),
                    'cards', coalesce((select jsonb_agg(private.ai_studio_board_card(t) order by o.n)
                                         from (select s.id, row_number() over (order by s.stage_changed_at desc nulls last, s.created_at desc, s.id) n
                                                 from picked s where s.col = c.col and s.opens
                                                order by s.stage_changed_at desc nulls last, s.created_at desc, s.id
                                                limit coalesce((v_limits->>c.col)::integer, 50)) o
                                         join public.ai_studio_tasks t on t.id = o.id), '[]'::jsonb))
                    order by c.pos) from cols c),
      'hidden', (select count(*) from picked s where not s.opens),
      'people', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.full_name) order by q.full_name)
                            from public.profiles q where q.id in (select b.assignee_id from base b where b.opens)), '[]'::jsonb),
      'sprints', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status)
                                            order by case s.status when 'ACTIVE' then 0 when 'PLANNED' then 1 else 2 end, s.start_date desc)
                             from public.ai_studio_sprints s
                            where s.project_id = pr.id
                              and (s.status <> 'CLOSED' or s.id = any (select z.id from public.ai_studio_sprints z where z.project_id = pr.id and z.status = 'CLOSED'
                                                                                          order by z.closed_at desc nulls last limit 5)
                                   or s.id::text = v_sprint)), '[]'::jsonb),
      'filters', jsonb_build_object('sprint', v_sprint, 'assignee', v_assignee, 'type', v_type, 'priority', v_priority,
                                    'blocked', v_blocked, 'overdue', v_overdue))
  );
end $$;
revoke all on function public.ai_studio_board(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_board(uuid, jsonb) to authenticated;

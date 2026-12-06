-- =============================================================================
-- AI Studio developer management, Phase 2d: dependencies between tasks and subtasks
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §10.1, §10.2).
-- Run after 20270414000400_ai_studio_task_work.sql. Safe to run twice; no temporary tables; nothing is deleted. One new table and one new
-- nullable column, so the app deployed before this runs keeps working, and this runs under the older app.
--
-- Links     ai_studio_task_links (from_task, to_task, kind): DEPENDS_ON ("from" waits for "to"; "blocks" is the same link read the other
--           way), RELATES_TO, DUPLICATE_OF. One per pair and kind, never to itself; a dependency that would close a cycle is refused (one lock
--           for every new dependency, so two at the same moment cannot close one together). Made and removed by the people who may edit both
--           tasks, or by the assignee of the waiting task if they can open the other one. When a task is completed, the assignees of the open
--           tasks that wait for it are told once.
-- Subtasks  ai_studio_tasks.parent_task_id: one level deep, in the parent's project. A subtask is a task like any other (its own ID, owner,
--           stage, people) made with ai_studio_subtask_create, which keeps every rule of giving a task (ai_studio_task_create). An existing
--           task can be put under a parent, or taken out, by the people who may edit both. Deleting a parent keeps its subtasks (they lose
--           their parent).
-- The window shows only the linked tasks and subtasks the caller may open; the others are counted, never named.
--
-- Rollback (only if no link or subtask was made yet):
--   drop function if exists public.ai_studio_task_link(uuid, text, text), public.ai_studio_task_unlink(uuid),
--     public.ai_studio_subtask_create(uuid, jsonb), public.ai_studio_task_set_parent(uuid, uuid), private.ai_studio_task_brief(public.ai_studio_tasks);
--   drop trigger if exists ai_studio_tasks_dependency_done on public.ai_studio_tasks; drop function if exists private.tg_ai_studio_dependency_done();
--   then run again private.ai_studio_task_row and public.ai_studio_task_get from 20270414000400. The table and the column can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Links and the parent
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_task_links (
  id uuid primary key default gen_random_uuid(),
  from_task uuid not null references public.ai_studio_tasks (id) on delete cascade,
  to_task uuid not null references public.ai_studio_tasks (id) on delete cascade,
  kind text not null check (kind in ('DEPENDS_ON', 'RELATES_TO', 'DUPLICATE_OF')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint ai_studio_task_links_not_self check (from_task <> to_task),
  constraint ai_studio_task_links_once unique (from_task, to_task, kind)
);
create index if not exists ai_studio_task_links_to_idx on public.ai_studio_task_links (to_task, kind);
alter table public.ai_studio_task_links enable row level security;
revoke all on public.ai_studio_task_links from public, anon, authenticated;

alter table public.ai_studio_tasks add column if not exists parent_task_id uuid references public.ai_studio_tasks (id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_tasks_parent_not_self') then
    alter table public.ai_studio_tasks add constraint ai_studio_tasks_parent_not_self check (parent_task_id is null or parent_task_id <> id);
  end if;
end $$;
create index if not exists ai_studio_tasks_parent_idx on public.ai_studio_tasks (parent_task_id) where parent_task_id is not null;

-- ---------------------------------------------------------------------------
-- 2. A linked task or a subtask as the window shows it
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_task_brief(t public.ai_studio_tasks)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'taskKey', t.task_key, 'title', t.title, 'status', t.status, 'devStage', t.dev_stage, 'progress', t.progress,
                            'dueDate', t.due_date, 'assigneeName', (select full_name from public.profiles where id = t.assignee_id),
                            'projectName', (select name from public.ai_studio_projects where id = t.project_id))
$$;
revoke all on function private.ai_studio_task_brief(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_brief(public.ai_studio_tasks) to authenticated;

-- a task by its ID (CRM-0142) or its id, if the caller may open it
create or replace function private.ai_studio_task_by_ref(p_ref text)
returns public.ai_studio_tasks language plpgsql stable security definer set search_path = '' as $$
declare
  v_ref text := upper(btrim(coalesce(p_ref, '')));
  t public.ai_studio_tasks;
begin
  if v_ref ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then
    select * into t from public.ai_studio_tasks where id = v_ref::uuid;
  elsif v_ref ~ '^[A-Z][A-Z0-9]{1,9}-[0-9]{1,9}$' then
    select * into t from public.ai_studio_tasks where task_key = v_ref;
  end if;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task % not found.', coalesce(nullif(btrim(p_ref), ''), '') using errcode = 'P0001'; end if;
  return t;
end $$;
revoke all on function private.ai_studio_task_by_ref(text) from public, anon;
grant execute on function private.ai_studio_task_by_ref(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Linking two tasks (§10.1)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_link(p_task uuid, p_other text, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  a public.ai_studio_tasks;
  b public.ai_studio_tasks;
  l public.ai_studio_task_links;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p_kind is null or p_kind not in ('DEPENDS_ON', 'RELATES_TO', 'DUPLICATE_OF') then
    raise exception 'VALIDATION_ERROR: Choose how the tasks are linked.' using errcode = 'P0001';
  end if;
  select * into a from public.ai_studio_tasks where id = p_task;
  if a.id is null or not private.ai_studio_on_task(a) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  b := private.ai_studio_task_by_ref(p_other);
  if b.id = a.id then raise exception 'VALIDATION_ERROR: A task cannot be linked to itself.' using errcode = 'P0001'; end if;
  -- the people who may edit both, or the assignee of the waiting task (who can open the other one: checked above)
  if not ((private.ai_studio_can_edit_task(a) and private.ai_studio_can_edit_task(b)) or (a.assignee_id = v_me and a.status <> 'COMPLETED')) then
    raise exception 'FORBIDDEN: Only the assignee of this task or the Team Lead who may change both tasks can link them.' using errcode = '42501';
  end if;
  if p_kind = 'DEPENDS_ON' then
    -- one new dependency at a time: two made at the same moment cannot close a cycle together
    perform pg_advisory_xact_lock(hashtextextended('ai_studio_task_links:DEPENDS_ON', 0));
    if exists (
      with recursive reach(id) as (
        select b.id
        union
        select l2.to_task from public.ai_studio_task_links l2 join reach r on l2.from_task = r.id where l2.kind = 'DEPENDS_ON'
      ) select 1 from reach where id = a.id) then
      raise exception 'VALIDATION_ERROR: % already waits for this task (directly or through others): the dependency would go in a circle.',
        coalesce(b.task_key, b.title) using errcode = 'P0001';
    end if;
  end if;
  insert into public.ai_studio_task_links (from_task, to_task, kind, created_by) values (a.id, b.id, p_kind, v_me)
  on conflict on constraint ai_studio_task_links_once do nothing
  returning * into l;
  if l.id is null then
    select * into l from public.ai_studio_task_links x where x.from_task = a.id and x.to_task = b.id and x.kind = p_kind;
    return jsonb_build_object('id', l.id, 'kind', l.kind, 'task', private.ai_studio_task_brief(b), 'duplicate', true);
  end if;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (a.id, v_me, v_name, 'EDITED', a.status, a.progress, null,
          jsonb_build_object('link', jsonb_build_object('action', 'ADDED', 'kind', p_kind, 'taskKey', b.task_key, 'title', b.title)));
  perform private.write_audit('AI_STUDIO_TASK_LINKED', 'ai_studio_task', a.id, private.ai_studio_department(), null,
    jsonb_build_object('to', b.id, 'kind', p_kind));
  if p_kind = 'DEPENDS_ON' and b.assignee_id is distinct from a.assignee_id then
    perform private.notify(b.assignee_id, 'AI_STUDIO_TASK_DEPENDENCY', format('A task waits for yours: %s', b.title),
      format('%s waits for it (%s).', coalesce(a.task_key, a.title), v_name), 'ai_studio_task', b.id);
  end if;
  return jsonb_build_object('id', l.id, 'kind', l.kind, 'task', private.ai_studio_task_brief(b), 'duplicate', false);
end $$;
revoke all on function public.ai_studio_task_link(uuid, text, text) from public, anon;
grant execute on function public.ai_studio_task_link(uuid, text, text) to authenticated;

create or replace function public.ai_studio_task_unlink(p_link uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  l public.ai_studio_task_links;
  a public.ai_studio_tasks;
  b public.ai_studio_tasks;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into l from public.ai_studio_task_links where id = p_link for update;
  select * into a from public.ai_studio_tasks where id = l.from_task;
  select * into b from public.ai_studio_tasks where id = l.to_task;
  if l.id is null or not (private.ai_studio_on_task(a) or private.ai_studio_on_task(b)) then
    raise exception 'NOT_FOUND: Link not found.' using errcode = 'P0001';
  end if;
  if not ((private.ai_studio_can_edit_task(a) and private.ai_studio_can_edit_task(b)) or (a.assignee_id = v_me and a.status <> 'COMPLETED')
          or (l.created_by = v_me and a.status <> 'COMPLETED')) then
    raise exception 'FORBIDDEN: Only the assignee of the waiting task, the person who made the link or the Team Lead who may change both tasks can remove it.' using errcode = '42501';
  end if;
  delete from public.ai_studio_task_links where id = l.id;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (a.id, v_me, v_name, 'EDITED', a.status, a.progress, null,
          jsonb_build_object('link', jsonb_build_object('action', 'REMOVED', 'kind', l.kind, 'taskKey', b.task_key, 'title', b.title)));
  perform private.write_audit('AI_STUDIO_TASK_UNLINKED', 'ai_studio_task', a.id, private.ai_studio_department(), null,
    jsonb_build_object('to', b.id, 'kind', l.kind));
  return jsonb_build_object('removed', true);
end $$;
revoke all on function public.ai_studio_task_unlink(uuid) from public, anon;
grant execute on function public.ai_studio_task_unlink(uuid) to authenticated;

-- when a task is completed, the assignees of the open tasks that wait for it are told (once per pair, even if it is reopened and completed again)
create or replace function private.tg_ai_studio_dependency_done()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED' then
    perform private.notify(d.assignee_id, 'AI_STUDIO_TASK_DEPENDENCY_DONE', format('Ready: %s', d.title),
      format('%s, which it waits for, is completed.', coalesce(new.task_key, new.title)), 'ai_studio_task', d.id,
      jsonb_build_object('doneTaskId', new.id))
      from public.ai_studio_task_links l
      join public.ai_studio_tasks d on d.id = l.from_task
     where l.to_task = new.id and l.kind = 'DEPENDS_ON' and d.status <> 'COMPLETED'
       and not exists (select 1 from public.notifications n
                        where n.recipient_id = d.assignee_id and n.type = 'AI_STUDIO_TASK_DEPENDENCY_DONE' and n.entity_id = d.id
                          and n.data ->> 'doneTaskId' = new.id::text);
  end if;
  return null;
end $$;
revoke all on function private.tg_ai_studio_dependency_done() from public, anon, authenticated;
drop trigger if exists ai_studio_tasks_dependency_done on public.ai_studio_tasks;
-- not "update of status": a stage move sets the status in the stage trigger (20270414000300), not in the statement's column list
create trigger ai_studio_tasks_dependency_done after update on public.ai_studio_tasks
  for each row when (new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED') execute function private.tg_ai_studio_dependency_done();

-- ---------------------------------------------------------------------------
-- 4. Subtasks (§10.2)
-- ---------------------------------------------------------------------------
-- p: the fields of ai_studio_task_create, without projectId (the parent's)
create or replace function public.ai_studio_subtask_create(p_parent uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  par public.ai_studio_tasks;
  v_row jsonb;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Describe the subtask.' using errcode = 'P0001'; end if;
  select * into par from public.ai_studio_tasks where id = p_parent for update;
  if par.id is null or not private.ai_studio_on_task(par) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if par.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task gets no new subtask.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_edit_task(par) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can add subtasks to it.' using errcode = '42501';
  end if;
  if par.parent_task_id is not null then raise exception 'VALIDATION_ERROR: A subtask cannot have subtasks of its own.' using errcode = 'P0001'; end if;
  if (select count(*) from public.ai_studio_tasks x where x.parent_task_id = par.id) >= 50 then
    raise exception 'VALIDATION_ERROR: A task has at most 50 subtasks.' using errcode = 'P0001';
  end if;
  -- every rule of giving a task, the request key included (a repeated click returns the subtask already made)
  v_row := public.ai_studio_task_create(p || jsonb_build_object('projectId', par.project_id));
  if coalesce((v_row ->> 'duplicate')::boolean, false) then return v_row || jsonb_build_object('parentTaskId', par.id); end if;
  update public.ai_studio_tasks set parent_task_id = par.id where id = (v_row ->> 'id')::uuid;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (par.id, v_me, v_name, 'EDITED', par.status, par.progress, null,
          jsonb_build_object('subtask', jsonb_build_object('action', 'ADDED', 'taskKey', v_row ->> 'taskKey', 'title', v_row ->> 'title')));
  return v_row || jsonb_build_object('parentTaskId', par.id);
end $$;
revoke all on function public.ai_studio_subtask_create(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_subtask_create(uuid, jsonb) to authenticated;

-- put an existing task under a parent (or take it out: p_parent null), by the people who may edit both
create or replace function public.ai_studio_task_set_parent(p_task uuid, p_parent uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  par public.ai_studio_tasks;
  old_par public.ai_studio_tasks;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_edit_task(t) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can move it.' using errcode = '42501';
  end if;
  if p_parent is not distinct from t.parent_task_id then return private.ai_studio_task_row(t) || jsonb_build_object('parentTaskId', t.parent_task_id); end if;
  if p_parent is not null then
    select * into par from public.ai_studio_tasks where id = p_parent for update;
    if par.id is null or not private.ai_studio_on_task(par) then raise exception 'NOT_FOUND: Parent task not found.' using errcode = 'P0001'; end if;
    if par.id = t.id then raise exception 'VALIDATION_ERROR: A task cannot be its own subtask.' using errcode = 'P0001'; end if;
    if not private.ai_studio_can_edit_task(par) then
      raise exception 'FORBIDDEN: You can put a task only under a task you may change.' using errcode = '42501';
    end if;
    if par.project_id <> t.project_id then raise exception 'VALIDATION_ERROR: A subtask is in the same project as its parent.' using errcode = 'P0001'; end if;
    if par.parent_task_id is not null then raise exception 'VALIDATION_ERROR: A subtask cannot have subtasks of its own.' using errcode = 'P0001'; end if;
    if exists (select 1 from public.ai_studio_tasks x where x.parent_task_id = t.id) then
      raise exception 'VALIDATION_ERROR: This task has subtasks: it cannot become a subtask.' using errcode = 'P0001';
    end if;
    if (select count(*) from public.ai_studio_tasks x where x.parent_task_id = par.id) >= 50 then
      raise exception 'VALIDATION_ERROR: A task has at most 50 subtasks.' using errcode = 'P0001';
    end if;
  end if;
  select * into old_par from public.ai_studio_tasks where id = t.parent_task_id;
  update public.ai_studio_tasks set parent_task_id = p_parent where id = t.id returning * into t;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_name, 'EDITED', t.status, t.progress, null,
          jsonb_build_object('parent', jsonb_build_object('from', old_par.task_key, 'to', par.task_key, 'fromTitle', old_par.title, 'toTitle', par.title)));
  perform private.write_audit('AI_STUDIO_TASK_PARENT_CHANGED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('from', old_par.id, 'to', par.id));
  return private.ai_studio_task_row(t) || jsonb_build_object('parentTaskId', t.parent_task_id);
end $$;
revoke all on function public.ai_studio_task_set_parent(uuid, uuid) from public, anon;
grant execute on function public.ai_studio_task_set_parent(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The row and the window
-- ---------------------------------------------------------------------------
-- 20270414000400's row + the parent (a column: no query)
create or replace function private.ai_studio_task_row(t public.ai_studio_tasks)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'projectId', t.project_id, 'projectName', pr.name, 'title', t.title, 'description', t.description,
    'priority', t.priority, 'status', t.status, 'progress', t.progress, 'dueDate', t.due_date,
    'assignedAt', t.created_at, 'startedAt', t.started_at, 'completedAt', t.completed_at,
    'assigneeId', t.assignee_id, 'assigneeName', a.full_name, 'assignedById', t.assigned_by, 'assignedByName', b.full_name,
    'lastUpdateNote', t.last_update_note, 'lastUpdateAt', t.last_update_at, 'completionNote', t.completion_note,
    'attachments', t.attachments,
    'overdue', (t.status <> 'COMPLETED' and t.due_date is not null and t.due_date < private.ai_studio_today()),
    'assignmentType', t.assignment_type,
    'ownerTeam', case when coalesce(t.owner_lead_id, case when b.role = 'TEAM_HEAD' then b.id end) is not null
                      then private.ai_studio_team_label(coalesce(t.owner_lead_id, case when b.role = 'TEAM_HEAD' then b.id end)) end,
    'assigneeTeam', case when a.role = 'TEAM_MEMBER' then private.ai_studio_team_label(private.direct_lead_of(a.id)) end,
    'assigneeTeamAtAssignment', case when t.assignee_lead_id is not null then private.ai_studio_team_label(t.assignee_lead_id) end,
    'taskKey', t.task_key, 'taskType', t.task_type, 'complexity', t.complexity, 'estimateHours', t.estimate_hours, 'version', t.version,
    'devStage', t.dev_stage, 'stageChangedAt', t.stage_changed_at, 'reopenCount', t.reopen_count,
    'blocked', exists (select 1 from public.ai_studio_task_blockers x where x.task_id = t.id and x.resolved_at is null),
    -- 20270414000500
    'parentTaskId', t.parent_task_id)
    from public.ai_studio_projects pr
    join public.profiles a on a.id = t.assignee_id
    left join public.profiles b on b.id = t.assigned_by
   where pr.id = t.project_id
$$;
revoke all on function private.ai_studio_task_row(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_row(public.ai_studio_tasks) to authenticated, service_role;

-- 20270414000400's window + the parent, the subtasks and the links (only those the caller may open; the others counted)
create or replace function public.ai_studio_task_get(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
  v_sees boolean;
  v_subs jsonb;
  v_links jsonb;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  v_sees := private.ai_studio_can_see_task(t);
  select jsonb_build_object(
           'items', coalesce(jsonb_agg(private.ai_studio_task_brief(s) order by s.created_at) filter (where private.ai_studio_on_task(s)), '[]'::jsonb),
           'total', count(*), 'done', count(*) filter (where s.status = 'COMPLETED'),
           'hidden', count(*) filter (where not private.ai_studio_on_task(s)))
    into v_subs
    from public.ai_studio_tasks s where s.parent_task_id = t.id;
  select jsonb_build_object(
           'items', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'direction', x.direction, 'task', private.ai_studio_task_brief(o))
                                       order by x.kind, x.created_at) filter (where private.ai_studio_on_task(o)), '[]'::jsonb),
           'hidden', count(*) filter (where not private.ai_studio_on_task(o)),
           'waitingOpen', count(*) filter (where x.kind = 'DEPENDS_ON' and x.direction = 'OUT' and o.status <> 'COMPLETED'))
    into v_links
    from (select l.id, l.kind, 'OUT' direction, l.to_task other, l.created_at from public.ai_studio_task_links l where l.from_task = t.id
          union all
          select l.id, l.kind, 'IN', l.from_task, l.created_at from public.ai_studio_task_links l where l.to_task = t.id) x
    join public.ai_studio_tasks o on o.id = x.other;
  return private.ai_studio_task_row(t) || jsonb_build_object(
    'canUpdate', t.assignee_id = auth.uid() and t.status <> 'COMPLETED',
    'canEdit', private.ai_studio_can_edit_task(t),
    'canDelete', v_sees and private.ai_studio_delete_problem(t) is null,
    'reportCount', (select count(distinct x.report_id) from public.ai_studio_report_tasks x where x.task_id = t.id),
    'businessObjective', t.business_objective, 'acceptanceCriteria', coalesce(t.acceptance_criteria, '[]'::jsonb), 'tech', coalesce(t.tech, '{}'::jsonb),
    'startDate', t.start_date, 'originalDueDate', t.original_due_date,
    'nextStages', private.ai_studio_next_stages(t),
    'stagePath', case when t.task_type is not null then to_jsonb(private.ai_studio_stage_path(t.task_type)) end,
    'canReassign', private.ai_studio_can_edit_task(t),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'status', u.status, 'progress', u.progress, 'note', u.note,
                                                               'authorName', u.author_name, 'createdAt', u.created_at, 'details', u.details,
                                                               'stageFrom', u.stage_from, 'stageTo', u.stage_to) order by u.seq desc)
                           from public.ai_studio_task_updates u where u.task_id = t.id), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('profileId', x.profile_id, 'name', pp.full_name, 'role', x.role, 'addedAt', x.added_at)
                                         order by case x.role when 'REVIEWER' then 1 when 'QA' then 2 else 3 end, pp.full_name)
                          from public.ai_studio_task_people x join public.profiles pp on pp.id = x.profile_id where x.task_id = t.id), '[]'::jsonb),
    'myTaskRoles', to_jsonb(private.ai_studio_task_roles(t)),
    'checklist', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'text', c.text, 'done', c.done, 'doneAt', c.done_at,
                                                                 'doneByName', (select full_name from public.profiles where id = c.done_by))
                                            order by c.position, c.created_at)
                             from public.ai_studio_task_checklist c where c.task_id = t.id), '[]'::jsonb),
    'blockers', coalesce((select jsonb_agg(private.ai_studio_blocker_json(x) order by (x.resolved_at is null) desc, x.raised_at desc)
                            from public.ai_studio_task_blockers x where x.task_id = t.id), '[]'::jsonb),
    'canManagePeople', private.ai_studio_can_edit_task(t),
    'canKeepChecklist', t.status <> 'COMPLETED' and (t.assignee_id = auth.uid() or private.ai_studio_can_edit_task(t)),
    'canWorkOn', private.ai_studio_can_work_on(t),
    'helperOnly', not v_sees,
    -- 20270414000500
    'parent', (select case when private.ai_studio_on_task(par) then private.ai_studio_task_brief(par) else jsonb_build_object('hidden', true) end
                 from public.ai_studio_tasks par where par.id = t.parent_task_id),
    'subtasks', v_subs,
    'links', v_links,
    'canLink', (t.assignee_id = auth.uid() and t.status <> 'COMPLETED') or private.ai_studio_can_edit_task(t),
    'canAddSubtask', t.parent_task_id is null and private.ai_studio_can_edit_task(t));
end $$;
revoke all on function public.ai_studio_task_get(uuid) from public, anon;
grant execute on function public.ai_studio_task_get(uuid) to authenticated;

notify pgrst, 'reload schema';

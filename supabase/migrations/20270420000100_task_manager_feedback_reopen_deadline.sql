-- =============================================================================
-- Team tasks: what the person who gave a task can do about it (comment, feedback, request changes, reopen, move the deadline),
-- and a fuller task details answer (management level, start date, those notes).
-- =============================================================================
-- Extends the existing Task module (work_tasks, work_task_updates, work_update_requests, work_task_details of 20270117000100). Nothing is replaced:
-- who may assign to whom, who may read a task, the employee's work update history and every existing function behave as before.
--
--  1. public.work_task_notes: an append-only record of what the giver of a task said or did (comment, feedback, changes requested, reopened,
--     deadline moved). Nobody reads or writes it directly; a signed-in user cannot edit or delete a row.
--  2. private.work_task_delegator(task): the signed-in, active person who GAVE this task (assigned_by) to somebody else. Only they may use the
--     functions below. A manager higher up the chain keeps today's read access and the existing "request an update"; nothing more.
--  3. work_task_add_note / work_task_reopen / work_task_set_due: the three actions. Each locks the task, checks the caller inside the database,
--     writes the note and an audit row, and tells the assignee.
--  4. work_task_details(): the existing answer plus managementLevel (CEO / Department Head / Team Lead / Team Member), startedAt (the first work
--     update), the notes and canDirect (what the caller may do as the giver of the task). The notes are visible to the same people who see the
--     employee's updates and requests (the assignee, whoever may ask for an update, the Super Admin).
-- Safe to run twice. No existing task, update, request or note is changed or deleted.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The notes
-- ---------------------------------------------------------------------------
create table if not exists public.work_task_notes (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.work_tasks (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  author_name text,
  kind text not null check (kind in ('COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED', 'REOPENED', 'DEADLINE_CHANGED')),
  body text not null check (length(btrim(body)) between 1 and 2000),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists work_task_notes_task_idx on public.work_task_notes (task_id, id);
alter table public.work_task_notes enable row level security;
revoke all on public.work_task_notes from public, anon, authenticated;

-- the history is append-only; a task being deleted still removes its notes (cascade), and the service role keeps maintenance access
create or replace function private.tg_work_task_notes_protect()
returns trigger language plpgsql set search_path = '' as $$
begin
  if pg_trigger_depth() > 1 or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'CONFLICT: A task note cannot be changed or deleted.' using errcode = 'P0001';
end $$;
revoke all on function private.tg_work_task_notes_protect() from public, anon, authenticated;
drop trigger if exists work_task_notes_protect on public.work_task_notes;
create trigger work_task_notes_protect before update or delete on public.work_task_notes
  for each row execute function private.tg_work_task_notes_protect();

-- ---------------------------------------------------------------------------
-- 2. Who may act: the person who gave the task
-- ---------------------------------------------------------------------------
create or replace function private.work_task_delegator(p_task uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.work_tasks t
      join public.profiles me on me.id = auth.uid() and me.status = 'ACTIVE'
      join public.profiles a on a.id = t.assignee_id and a.status = 'ACTIVE'
     where t.id = p_task and t.assigned_by = me.id and t.assignee_id <> me.id)
$$;
revoke all on function private.work_task_delegator(uuid) from public, anon, authenticated;

-- how a person's place in the hierarchy is shown
create or replace function private.task_person_level(p_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when a.role = 'DEPARTMENT_HEAD' and a.is_operations_head then 'CEO'
              when a.role = 'DEPARTMENT_HEAD' then 'Department Head'
              when a.role = 'TEAM_HEAD' then 'Team Lead'
              when a.role = 'TEAM_MEMBER' then 'Team Member'
              when a.role = 'SUPER_ADMIN' then 'Super Admin'
              else a.role::text end
    from public.profiles a where a.id = p_id
$$;
revoke all on function private.task_person_level(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The actions
-- ---------------------------------------------------------------------------
-- (a) Comment, feedback or changes requested.
create or replace function public.work_task_add_note(p_task uuid, p_kind text, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  t public.work_tasks;
  v_body text := btrim(coalesce(p_body, ''));
  n public.work_task_notes;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in to continue.' using errcode = '42501';
  end if;
  select * into t from public.work_tasks where id = p_task for update;
  if t.id is null or not private.can_view_work_task(t.id) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0002';
  end if;
  if not private.work_task_delegator(t.id) then
    raise exception 'FORBIDDEN: Only the person who gave this task can comment on it or ask for changes.' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED') then
    raise exception 'VALIDATION_ERROR: Choose comment, feedback or changes requested.' using errcode = '22023';
  end if;
  if length(v_body) < 5 or length(v_body) > 2000 then
    raise exception 'VALIDATION_ERROR: Write between 5 and 2000 characters.' using errcode = '22023';
  end if;
  if p_kind = 'CHANGES_REQUESTED' and t.status = 'COMPLETED' then
    raise exception 'CONFLICT: This task is completed. Reopen it to ask for changes.' using errcode = 'P0001';
  end if;
  -- a double click or a retry does not post it twice
  select * into n from public.work_task_notes x
   where x.task_id = t.id and x.author_id = me.id and x.kind = p_kind and x.body = v_body and x.created_at > now() - interval '2 minutes'
   order by x.id desc limit 1;
  if n.id is null then
    insert into public.work_task_notes (task_id, author_id, author_name, kind, body)
    values (t.id, me.id, me.full_name, p_kind, v_body) returning * into n;
    perform private.write_audit('TASK_NOTE_ADDED', 'work_task', t.id, t.department_id, t.team_id, jsonb_build_object('kind', p_kind, 'noteId', n.id));
    perform private.notify(t.assignee_id,
      case p_kind when 'CHANGES_REQUESTED' then 'TASK_CHANGES_REQUESTED' else 'TASK_FEEDBACK' end,
      left(me.full_name, 40) || case p_kind when 'CHANGES_REQUESTED' then ' asked for changes: ' when 'FEEDBACK' then ' sent feedback on: ' else ' commented on: ' end || left(t.title, 120),
      left(v_body, 300), 'work_task', t.id, jsonb_build_object('taskId', t.id, 'noteId', n.id),
      case when p_kind = 'CHANGES_REQUESTED' then 'urgent' else 'normal' end);
  end if;
  return jsonb_build_object('id', n.id, 'taskId', t.id, 'kind', n.kind, 'at', n.created_at);
end $$;

-- (b) Reopen a completed task: it goes back to In progress, at the progress the employee last reported before completing (never an invented number).
create or replace function public.work_task_reopen(p_task uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  t public.work_tasks;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_progress integer;
  n public.work_task_notes;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in to continue.' using errcode = '42501';
  end if;
  select * into t from public.work_tasks where id = p_task for update;
  if t.id is null or not private.can_view_work_task(t.id) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0002';
  end if;
  if not private.work_task_delegator(t.id) then
    raise exception 'FORBIDDEN: Only the person who gave this task can reopen it.' using errcode = '42501';
  end if;
  if t.status <> 'COMPLETED' then
    raise exception 'CONFLICT: Only a completed task can be reopened.' using errcode = 'P0001';
  end if;
  if length(v_reason) < 10 or length(v_reason) > 2000 then
    raise exception 'VALIDATION_ERROR: Say what needs to be done again (10 to 2000 characters).' using errcode = '22023';
  end if;
  select least(99, coalesce((select u.progress from public.work_task_updates u where u.task_id = t.id and u.status <> 'COMPLETED'
                              order by u.created_at desc, u.id desc limit 1), 0)) into v_progress;
  update public.work_tasks set status = 'IN_PROGRESS', progress = v_progress, completed_at = null where id = t.id;
  insert into public.work_task_notes (task_id, author_id, author_name, kind, body, data)
  values (t.id, me.id, me.full_name, 'REOPENED', v_reason, jsonb_build_object('progress', v_progress, 'previousCompletedAt', t.completed_at)) returning * into n;
  perform private.write_audit('TASK_REOPENED', 'work_task', t.id, t.department_id, t.team_id, jsonb_build_object('noteId', n.id, 'progress', v_progress));
  perform private.notify(t.assignee_id, 'TASK_REOPENED', left(me.full_name, 40) || ' reopened: ' || left(t.title, 120), left(v_reason, 300),
                         'work_task', t.id, jsonb_build_object('taskId', t.id, 'noteId', n.id), 'urgent');
  return jsonb_build_object('id', n.id, 'taskId', t.id, 'status', 'IN_PROGRESS', 'progress', v_progress);
end $$;

-- (c) Move the deadline (a task that is not completed; from today to two years ahead).
create or replace function public.work_task_set_due(p_task uuid, p_due date, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  t public.work_tasks;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  n public.work_task_notes;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in to continue.' using errcode = '42501';
  end if;
  select * into t from public.work_tasks where id = p_task for update;
  if t.id is null or not private.can_view_work_task(t.id) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0002';
  end if;
  if not private.work_task_delegator(t.id) then
    raise exception 'FORBIDDEN: Only the person who gave this task can change its deadline.' using errcode = '42501';
  end if;
  if t.status = 'COMPLETED' then
    raise exception 'CONFLICT: This task is completed. Reopen it to change the deadline.' using errcode = 'P0001';
  end if;
  if p_due is null or p_due < private.hr_today() or p_due > private.hr_today() + 730 then
    raise exception 'VALIDATION_ERROR: Choose a deadline from today to two years ahead.' using errcode = '22023';
  end if;
  if t.due_date is not distinct from p_due then
    raise exception 'CONFLICT: That is already the deadline.' using errcode = 'P0001';
  end if;
  if v_reason is not null and length(v_reason) > 2000 then
    raise exception 'VALIDATION_ERROR: The reason can have at most 2000 characters.' using errcode = '22023';
  end if;
  update public.work_tasks set due_date = p_due where id = t.id;
  insert into public.work_task_notes (task_id, author_id, author_name, kind, body, data)
  values (t.id, me.id, me.full_name, 'DEADLINE_CHANGED',
          coalesce(v_reason, format('Deadline changed to %s.', to_char(p_due, 'DD Mon YYYY'))),
          jsonb_build_object('from', t.due_date, 'to', p_due)) returning * into n;
  perform private.write_audit('TASK_DEADLINE_CHANGED', 'work_task', t.id, t.department_id, t.team_id,
    jsonb_build_object('from', t.due_date, 'to', p_due, 'noteId', n.id));
  -- the assignee is told by the existing due-date trigger on work_tasks (20270202000200): not repeated here
  return jsonb_build_object('id', n.id, 'taskId', t.id, 'dueDate', p_due);
end $$;

-- ---------------------------------------------------------------------------
-- 4. The task, in full (20270117000100 + management level, start date, notes, what the giver may do)
-- ---------------------------------------------------------------------------
create or replace function public.work_task_details(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.work_update_me();
  t public.work_tasks;
  v_requests jsonb := '[]'::jsonb;
  v_notes jsonb := '[]'::jsonb;
  r public.work_update_requests;
  v_see boolean;
begin
  select * into t from public.work_tasks where id = p_task;
  -- exactly the people who may read the task today (the Task module's own rule); everyone else gets "not found"
  if t.id is null or not private.can_view_work_task(t.id) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0002';
  end if;
  v_see := private.work_update_can_see(t.id);
  if v_see then
    select coalesce(jsonb_agg(jsonb_build_object('id', nt.id, 'kind', nt.kind, 'body', nt.body, 'at', nt.created_at, 'authorId', nt.author_id, 'authorName', nt.author_name, 'data', nt.data)
                              order by nt.id desc), '[]'::jsonb)
      into v_notes from (select * from public.work_task_notes x where x.task_id = t.id order by x.id desc limit 100) nt;
    for r in select * from public.work_update_requests x where x.task_id = t.id order by x.created_at desc loop
      v_requests := v_requests || jsonb_build_array(private.work_update_json(r));
    end loop;
  end if;
  return jsonb_build_object(
    'task', jsonb_build_object(
      'id', t.id, 'parentId', t.parent_id, 'title', t.title, 'description', t.description, 'priority', t.priority, 'status', t.status, 'progress', t.progress,
      'dueDate', t.due_date, 'createdAt', t.created_at, 'completedAt', t.completed_at, 'lastUpdateAt', t.last_update_at, 'lastUpdateNote', t.last_update_note,
      'startedAt', (select min(u0.created_at) from public.work_task_updates u0 where u0.task_id = t.id),
      -- assignment_note, handling and customer_id come from older migrations (20261224000300, 20261230000300, 20261223000100); read them through to_jsonb so
      -- this works on a database that has not run those yet (they then show as empty)
      'assignmentNote', to_jsonb(t) ->> 'assignment_note', 'handling', to_jsonb(t) ->> 'handling',
      'overdue', t.due_date is not null and t.status <> 'COMPLETED' and t.due_date < private.hr_today(), 'blocked', t.status = 'BLOCKED',
      'assignee', (select jsonb_build_object('id', a.id, 'name', a.full_name, 'role', a.role, 'designation', private.employee_snapshot(a.id) ->> 'designation', 'managementLevel', private.task_person_level(a.id),
                          'team', (select tm.name from public.teams tm where tm.id = a.team_id), 'department', (select d.name from public.departments d where d.id = a.department_id))
                     from public.profiles a where a.id = t.assignee_id),
      'assignedBy', (select jsonb_build_object('id', b.id, 'name', b.full_name, 'designation', private.employee_snapshot(b.id) ->> 'designation', 'managementLevel', private.task_person_level(b.id))
                       from public.profiles b where b.id = t.assigned_by),
      'customer', (select jsonb_build_object('id', c.id, 'name', c.name, 'code', c.customer_code) from public.customers c where c.id = nullif(to_jsonb(t) ->> 'customer_id', '')::uuid)),
    'updates', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', u.id, 'at', u.created_at, 'authorId', u.author_id, 'authorName', (select full_name from public.profiles where id = u.author_id),
                  'status', u.status, 'progress', u.progress, 'workCompleted', u.work_completed, 'remainingWork', u.remaining_work, 'blockers', u.blockers,
                  'nextSteps', u.next_steps, 'expectedCompletion', u.expected_completion, 'note', u.note, 'requestId', u.request_id) order by u.created_at desc, u.id desc)
                  from (select * from public.work_task_updates x where x.task_id = t.id order by x.created_at desc, x.id desc limit 200) u), '[]'::jsonb),
    'requests', v_requests,
    'notes', v_notes,
    'canDirect', private.work_task_delegator(t.id),
    'canUpdate', t.assignee_id = me.id and t.status <> 'COMPLETED',
    'canRequest', t.status <> 'COMPLETED' and private.work_update_is_manager(t.id)
                  and not exists (select 1 from public.work_update_requests x where x.task_id = t.id and x.status = 'PENDING'),
    'canManage', private.work_update_is_manager(t.id),
    'timeline', (select coalesce(jsonb_agg(e order by (e ->> 'at')::timestamptz, e ->> 'seq'), '[]'::jsonb) from (
        select jsonb_build_object('kind', 'TASK_CREATED', 'at', t.created_at, 'seq', '0a', 'actorName', (select full_name from public.profiles where id = t.assigned_by), 'note', null, 'data', '{}'::jsonb) as e
        union all
        select jsonb_build_object('kind', 'TASK_ASSIGNED', 'at', t.created_at, 'seq', '0b', 'actorName', (select full_name from public.profiles where id = t.assigned_by), 'note', null,
                 'data', jsonb_build_object('assignee', (select full_name from public.profiles where id = t.assignee_id)))
        union all
        select jsonb_build_object('kind', 'PROGRESS_UPDATE', 'at', u.created_at, 'seq', '1' || lpad(extract(epoch from u.created_at)::bigint::text, 12, '0') || u.id::text,
                 'actorName', (select full_name from public.profiles where id = u.author_id), 'note', coalesce(u.work_completed, u.blockers, u.note),
                 'data', jsonb_build_object('status', u.status, 'progress', u.progress, 'requestId', u.request_id,
                   'statusChangedFrom', (select p2.status from public.work_task_updates p2 where p2.task_id = u.task_id and (p2.created_at, p2.id) < (u.created_at, u.id)
                                          order by p2.created_at desc, p2.id desc limit 1)))
          from public.work_task_updates u where u.task_id = t.id
        union all
        select jsonb_build_object('kind', 'WORK_UPDATE_' || x.kind, 'at', x.created_at, 'seq', '2' || lpad(x.id::text, 12, '0'), 'actorName', x.actor_name, 'note', x.note,
                 'data', x.data || jsonb_build_object('requestId', x.request_id))
          from public.work_update_events x where v_see and x.task_id = t.id
        union all
        select jsonb_build_object('kind', 'MANAGER_NOTE', 'at', nt.created_at, 'seq', '3' || lpad(nt.id::text, 12, '0'), 'actorName', nt.author_name, 'note', nt.body,
                 'data', nt.data || jsonb_build_object('noteKind', nt.kind))
          from public.work_task_notes nt where v_see and nt.task_id = t.id) s));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array['public.work_task_add_note(uuid, text, text)', 'public.work_task_reopen(uuid, text)', 'public.work_task_set_due(uuid, date, text)', 'public.work_task_details(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

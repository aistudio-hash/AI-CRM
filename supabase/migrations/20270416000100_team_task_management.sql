-- =============================================================================
-- Team Tasks: what the person who delegated a task can do with it (comments, feedback, change requests, reopen, a new deadline).
--
-- Adds to the Task module (work_tasks, work_task_updates, work_task_details; 20261008000600, 20270117000100). Nothing is replaced or removed:
-- the hierarchy, who may see a task, the statuses and every existing function are unchanged. The code works before this is run (the management
-- panel simply does not appear); this migration is safe to run twice.
--
--  * work_task_activity       append-only: COMMENT, FEEDBACK, CHANGES_REQUESTED, REOPENED, DUE_DATE_CHANGED (who, when, what, before / after)
--  * private.work_task_can_direct(task)   who may act: the person who gave the task or one of its ancestors, or the assignee of an ancestor
--                                         (a Team Lead who passed it on). A Department Head or Team Lead only; never the assignee; the Super Admin reads only.
--  * work_task_management(task)           what the caller may do + the activity + the daily-report approval status of this task
--  * work_task_add_note / work_task_reopen / work_task_set_due_date    the actions; the database checks the caller every time
-- =============================================================================

create table if not exists public.work_task_activity (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.work_tasks (id) on delete cascade,
  kind text not null check (kind in ('COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED', 'REOPENED', 'DUE_DATE_CHANGED')),
  actor_id uuid references public.profiles (id) on delete set null,
  actor_name text,
  note text check (note is null or length(note) <= 2000),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists work_task_activity_task_idx on public.work_task_activity (task_id, id);

-- nobody reads or writes this table directly; the functions below (and the server's service role) do
alter table public.work_task_activity enable row level security;
revoke all on public.work_task_activity from public, anon, authenticated;
grant all on public.work_task_activity to service_role;

-- the history never changes (a cascade from a deleted task is the only way a row leaves)
create or replace function private.tg_work_task_activity_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if pg_trigger_depth() > 1 or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'CONFLICT: The task activity cannot be changed or deleted.' using errcode = 'P0001';
end $$;
revoke all on function private.tg_work_task_activity_append_only() from public, anon, authenticated;
drop trigger if exists work_task_activity_append_only on public.work_task_activity;
create trigger work_task_activity_append_only before update or delete on public.work_task_activity
  for each row execute function private.tg_work_task_activity_append_only();

-- ---------------------------------------------------------------------------
-- Who may direct a task (stricter than who may read it)
-- ---------------------------------------------------------------------------
create or replace function private.work_task_can_direct(p_task uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.work_tasks t
      join public.profiles me on me.id = auth.uid() and me.status = 'ACTIVE' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD')
     where t.id = p_task and t.assignee_id <> me.id
       and exists (select 1 from private.task_chain(t.id) c
                    where c.assigned_by = me.id or (c.depth > 0 and c.assignee_id = me.id)))
$$;
revoke all on function private.work_task_can_direct(uuid) from public, anon, authenticated;

-- raises unless the signed-in person may read the task and direct it; call it after locking the task row
create or replace function private.work_task_require_direct(p_task uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.work_tasks x where x.id = p_task) or not private.can_view_work_task(p_task) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0002';
  end if;
  if not private.work_task_can_direct(p_task) then
    raise exception 'FORBIDDEN: Only the person who gave this task, or someone above them, can do this.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.work_task_require_direct(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Read: what the caller may do, the activity, and the approval status of this task's daily reports
-- ---------------------------------------------------------------------------
create or replace function public.work_task_management(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.work_tasks;
  v_direct boolean;
begin
  select * into t from public.work_tasks where id = p_task;
  -- the people who may already read the task's requests and updates: its assignee, whoever may ask about it, the Super Admin (read only)
  if t.id is null or not private.can_view_work_task(t.id) or not private.work_update_can_see(t.id) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0002';
  end if;
  v_direct := private.work_task_can_direct(t.id);
  return jsonb_build_object(
    'canDirect', v_direct,
    'canComment', v_direct,
    'canRequestChanges', v_direct and t.status <> 'COMPLETED',
    'canReopen', v_direct and t.status in ('COMPLETED', 'NOT_COMPLETED'),
    'canChangeDueDate', v_direct and t.status <> 'COMPLETED',
    'activity', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'at', a.created_at, 'actorId', a.actor_id, 'actorName', a.actor_name,
                                                             'note', a.note, 'data', a.data) order by a.id)
                            from public.work_task_activity a where a.task_id = t.id), '[]'::jsonb),
    -- the existing approval step: a Team Member's daily report on this task is approved or returned by their Team Lead
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'reportDate', r.report_date, 'progress', r.progress, 'status', r.status,
                                                             'reviewedByName', r.reviewed_by_name, 'reviewedAt', r.reviewed_at, 'reviewRemarks', r.review_remarks)
                                          order by r.report_date desc)
                          from (select x.* from public.task_daily_reports x
                                 where x.task_id = t.id and private.tdr_can_view(x.author_id, x.department_id, x.team_id)
                                 order by x.report_date desc limit 30) r), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- Actions
-- ---------------------------------------------------------------------------
-- A comment, feedback, or a request for changes, addressed to the task's assignee (who is told).
create or replace function public.work_task_add_note(p_task uuid, p_kind text, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.work_tasks;
  v_name text;
  v_note text := nullif(btrim(coalesce(p_body, '')), '');
  v_id bigint;
  v_type text;
  v_label text;
begin
  select * into t from public.work_tasks where id = p_task for update;
  perform private.work_task_require_direct(p_task);
  if p_kind is null or p_kind not in ('COMMENT', 'FEEDBACK', 'CHANGES_REQUESTED') then
    raise exception 'VALIDATION_ERROR: Choose comment, feedback or request changes.' using errcode = 'P0001';
  end if;
  if v_note is null or length(v_note) < 3 then
    raise exception 'VALIDATION_ERROR: Write at least 3 characters.' using errcode = 'P0001';
  end if;
  if length(v_note) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep it under 2000 characters.' using errcode = 'P0001';
  end if;
  if p_kind = 'CHANGES_REQUESTED' and t.status = 'COMPLETED' then
    raise exception 'CONFLICT: This task is completed. Reopen it to ask for changes.' using errcode = 'P0001';
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();

  -- a double click or a retry is not a second entry
  select a.id into v_id from public.work_task_activity a
   where a.task_id = t.id and a.kind = p_kind and a.actor_id = auth.uid() and a.note = v_note and a.created_at > now() - interval '2 minutes'
   order by a.id desc limit 1;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'kind', p_kind, 'duplicate', true);
  end if;

  insert into public.work_task_activity (task_id, kind, actor_id, actor_name, note) values (t.id, p_kind, auth.uid(), v_name, v_note) returning id into v_id;
  -- a touch, so a task list or panel that is open for the assignee or the manager reloads (the activity table itself is not read directly)
  update public.work_tasks set updated_at = now() where id = t.id;
  perform private.write_audit('TASK_' || p_kind, 'work_task', t.id, t.department_id, t.team_id, jsonb_build_object('activityId', v_id));

  v_type := case p_kind when 'FEEDBACK' then 'TASK_FEEDBACK' when 'CHANGES_REQUESTED' then 'TASK_CHANGES_REQUESTED' else 'TASK_COMMENT' end;
  v_label := case p_kind when 'FEEDBACK' then ' sent feedback: ' when 'CHANGES_REQUESTED' then ' asked for changes: ' else ' commented on: ' end;
  perform private.notify_once(t.assignee_id, v_type, left(v_name, 40) || v_label || left(t.title, 100), left(v_note, 300), 'work_task', t.id,
    jsonb_build_object('taskId', t.id, 'activityId', v_id), case when p_kind = 'CHANGES_REQUESTED' then 'urgent' else 'normal' end);
  return jsonb_build_object('id', v_id, 'kind', p_kind, 'duplicate', false);
end $$;

-- Reopen a finished task: back to In progress. Progress becomes the given value (0 to 99) or, when none is given, what it was (at most 99), because
-- only a Completed task is at 100%. The employee's own update history is untouched; the reopening is an activity entry with before and after.
create or replace function public.work_task_reopen(p_task uuid, p_reason text, p_progress integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.work_tasks;
  v_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_from_status text;
  v_from_progress integer;
  v_to integer;
begin
  select * into t from public.work_tasks where id = p_task for update;
  perform private.work_task_require_direct(p_task);
  if t.status not in ('COMPLETED', 'NOT_COMPLETED') then
    raise exception 'CONFLICT: Only a finished task can be reopened.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 5 then
    raise exception 'VALIDATION_ERROR: Say why the task is reopened (at least 5 characters).' using errcode = 'P0001';
  end if;
  if length(v_reason) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 2000 characters.' using errcode = 'P0001';
  end if;
  if p_progress is not null and (p_progress < 0 or p_progress > 99) then
    raise exception 'VALIDATION_ERROR: Progress of a reopened task is 0 to 99%%.' using errcode = 'P0001';
  end if;
  v_from_status := t.status;
  v_from_progress := t.progress;
  v_to := coalesce(p_progress, least(t.progress, 99));
  select full_name into v_name from public.profiles where id = auth.uid();

  update public.work_tasks set status = 'IN_PROGRESS', progress = v_to, completed_at = null where id = t.id;
  insert into public.work_task_activity (task_id, kind, actor_id, actor_name, note, data)
  values (t.id, 'REOPENED', auth.uid(), v_name, v_reason,
          jsonb_build_object('fromStatus', v_from_status, 'fromProgress', v_from_progress, 'toStatus', 'IN_PROGRESS', 'toProgress', v_to));
  perform private.write_audit('TASK_REOPENED', 'work_task', t.id, t.department_id, t.team_id,
    jsonb_build_object('fromStatus', v_from_status, 'fromProgress', v_from_progress, 'toProgress', v_to, 'reason', left(v_reason, 200)));
  perform private.notify_once(t.assignee_id, 'TASK_REOPENED', left(v_name, 40) || ' reopened: ' || left(t.title, 100), left(v_reason, 300), 'work_task', t.id,
    jsonb_build_object('taskId', t.id), 'urgent');
  return jsonb_build_object('taskId', t.id, 'status', 'IN_PROGRESS', 'progress', v_to);
end $$;

-- A new due date (today or later) on a task that is not completed.
create or replace function public.work_task_set_due_date(p_task uuid, p_due date, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.work_tasks;
  v_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_old date;
begin
  select * into t from public.work_tasks where id = p_task for update;
  perform private.work_task_require_direct(p_task);
  if t.status = 'COMPLETED' then
    raise exception 'CONFLICT: This task is completed. Reopen it to change its due date.' using errcode = 'P0001';
  end if;
  if p_due is null then
    raise exception 'VALIDATION_ERROR: Choose the new due date.' using errcode = 'P0001';
  end if;
  if p_due < private.hr_today() then
    raise exception 'VALIDATION_ERROR: Choose today or a later date.' using errcode = 'P0001';
  end if;
  if p_due is not distinct from t.due_date then
    raise exception 'VALIDATION_ERROR: That is already the due date.' using errcode = 'P0001';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 500 characters.' using errcode = 'P0001';
  end if;
  v_old := t.due_date;
  select full_name into v_name from public.profiles where id = auth.uid();

  update public.work_tasks set due_date = p_due where id = t.id;
  insert into public.work_task_activity (task_id, kind, actor_id, actor_name, note, data)
  values (t.id, 'DUE_DATE_CHANGED', auth.uid(), v_name, v_reason, jsonb_build_object('from', v_old, 'to', p_due));
  perform private.write_audit('TASK_DUE_DATE_CHANGED', 'work_task', t.id, t.department_id, t.team_id, jsonb_build_object('from', v_old, 'to', p_due));
  perform private.notify_once(t.assignee_id, 'TASK_DUE_DATE_CHANGED', left(v_name, 40) || ' changed the due date: ' || left(t.title, 100),
    format('Now due %s%s', to_char(p_due, 'DD Mon YYYY'), case when v_reason is null then '' else ' · ' || left(v_reason, 200) end), 'work_task', t.id,
    jsonb_build_object('taskId', t.id));
  return jsonb_build_object('taskId', t.id, 'dueDate', p_due);
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.work_task_management(uuid)', 'public.work_task_add_note(uuid, text, text)',
                           'public.work_task_reopen(uuid, text, integer)', 'public.work_task_set_due_date(uuid, date, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

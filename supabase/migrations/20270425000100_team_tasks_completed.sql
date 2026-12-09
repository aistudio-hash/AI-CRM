-- =============================================================================
-- Team Tasks: Active and Completed tasks are separate lists.
--
--   * work_tasks_completed(p_filters)  the Completed list: the completed tasks the signed-in person may already read, searched, filtered, sorted
--                                      and paged in the database, with the final progress and the latest completion remarks.
--   * operations_tasks_active()        the CEO's "Tasks you assigned" without the completed ones (operations_tasks() is left as it is).
--   * work_task_reopen                 (20270416000100) the same, and the activity entry now also keeps when the task was completed before it
--                                      was reopened, so the completion history survives a reopen.
--   * an index for the Completed list.
--
-- Nothing is deleted or changed in the data; no existing function changes its answer except work_task_reopen's activity entry, which gains one
-- field. Safe to run twice. The code works before this is run: the Completed tab then says it is not available yet and the Active lists hide the
-- completed tasks they already hold.
-- =============================================================================

-- A completed task is found by when it was completed; only completed rows are in this index.
create index if not exists work_tasks_completed_at_idx on public.work_tasks (completed_at desc) where status = 'COMPLETED';

-- -----------------------------------------------------------------------------
-- The Completed list. Who may read a task is the row policy of work_tasks (20261230000300), written out here because this function reads as its
-- owner: the person who has the task or gave it, the Super Admin, a Department Head for their department (and function), a Team Lead for their
-- team, and everyone above a task in its chain. p_filters (all optional):
--   search      text up to 100 characters: part of the task title or of the employee's name
--   department  uuid                      priority  LOW | MEDIUM | HIGH | URGENT
--   from, to    dates (India time) the task was completed on or after / on or before
--   sort        LATEST (default) | OLDEST page (1..)   pageSize (1..100, default 15)
-- -----------------------------------------------------------------------------
create or replace function public.work_tasks_completed(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_search text := lower(nullif(btrim(coalesce(f ->> 'search', '')), ''));
  v_dept uuid;
  v_priority text := nullif(btrim(coalesce(f ->> 'priority', '')), '');
  v_from date;
  v_to date;
  v_sort text := upper(coalesce(nullif(btrim(coalesce(f ->> 'sort', '')), ''), 'LATEST'));
  v_page integer;
  v_size integer;
  v_from_ts timestamptz;
  v_to_ts timestamptz;
  v_total integer;
  v_rows jsonb;
  v_departments jsonb;
begin
  if me is null then
    raise exception 'FORBIDDEN: Sign in to see completed tasks.' using errcode = '42501';
  end if;
  if jsonb_typeof(f) <> 'object' then
    raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = '22023';
  end if;
  begin
    v_dept := nullif(btrim(coalesce(f ->> 'department', '')), '')::uuid;
    -- only YYYY-MM-DD: PostgreSQL would also take 'yesterday', 'today', 'epoch' or 'infinity' as a date
    if btrim(coalesce(f ->> 'from', '')) !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' or btrim(coalesce(f ->> 'to', '')) !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' then
      raise exception 'not a date';
    end if;
    v_from := nullif(btrim(coalesce(f ->> 'from', '')), '')::date;
    v_to := nullif(btrim(coalesce(f ->> 'to', '')), '')::date;
    v_page := coalesce(nullif(btrim(coalesce(f ->> 'page', '')), '')::integer, 1);
    v_size := coalesce(nullif(btrim(coalesce(f ->> 'pageSize', '')), '')::integer, 15);
  exception when others then
    raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = '22023';
  end;
  if v_search is not null and length(v_search) > 100 then
    raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = '22023';
  end if;
  if v_priority is not null and v_priority not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT') then
    raise exception 'VALIDATION_ERROR: Choose Low, Medium, High or Urgent.' using errcode = '22023';
  end if;
  if v_sort not in ('LATEST', 'OLDEST') then
    raise exception 'VALIDATION_ERROR: Sort by latest or oldest completed.' using errcode = '22023';
  end if;
  if v_page < 1 or v_page > 10000 or v_size < 1 or v_size > 100 then
    raise exception 'VALIDATION_ERROR: Choose a page from 1 and 1 to 100 tasks a page.' using errcode = '22023';
  end if;
  if v_from is not null and v_to is not null and v_from > v_to then
    raise exception 'VALIDATION_ERROR: The first date is after the last date.' using errcode = '22023';
  end if;
  v_from_ts := case when v_from is null then null else v_from::timestamp at time zone 'Asia/Kolkata' end;
  v_to_ts := case when v_to is null then null else (v_to + 1)::timestamp at time zone 'Asia/Kolkata' end;

  -- the completed tasks this person may read (the row policy of work_tasks), then the filters, then one page
  with readable as (
    select t.*
      from public.work_tasks t
     where t.status = 'COMPLETED'
       and (t.assignee_id = me or t.assigned_by = me
            or private.my_role() = 'SUPER_ADMIN'
            or (private.my_role() = 'DEPARTMENT_HEAD' and t.department_id = private.my_department_id() and private.sales_scope_team(t.team_id)
                and (t.division is null or coalesce(private.scope_division_in(me, t.department_id), t.division) = t.division))
            or (private.my_role() = 'TEAM_HEAD' and private.lead_sees(t.team_id, t.assignee_id))
            or (t.parent_id is not null and private.task_in_my_chain(t.id)))
  ), picked as (
    select r.*, a.full_name as assignee_name
      from readable r
      left join public.profiles a on a.id = r.assignee_id
     where (v_dept is null or r.department_id = v_dept)
       and (v_priority is null or r.priority = v_priority)
       and (v_from_ts is null or r.completed_at >= v_from_ts)
       and (v_to_ts is null or r.completed_at < v_to_ts)
       and (v_search is null or position(v_search in lower(r.title)) > 0 or position(v_search in lower(coalesce(a.full_name, ''))) > 0)
  ), paged as (
    select * from picked
     order by case when v_sort = 'LATEST' then completed_at end desc nulls last, case when v_sort = 'OLDEST' then completed_at end asc nulls last, id
     limit v_size offset (v_page - 1) * v_size
  )
  select (select count(*) from picked),
         coalesce((select jsonb_agg(jsonb_build_object(
             'id', p.id, 'parentId', p.parent_id, 'title', p.title, 'priority', p.priority, 'status', p.status, 'progress', p.progress,
             'assigneeId', p.assignee_id, 'assigneeName', p.assignee_name,
             'assignedById', p.assigned_by, 'assignedByName', b.full_name,
             'departmentId', p.department_id, 'department', d.name, 'team', tm.name,
             'dueDate', p.due_date, 'completedAt', p.completed_at,
             'completedLate', p.due_date is not null and (p.completed_at at time zone 'Asia/Kolkata')::date > p.due_date,
             'latestRemark', (select left(coalesce(u.work_completed, u.note), 500) from public.work_task_updates u
                               where u.task_id = p.id and u.status = 'COMPLETED' order by u.created_at desc, u.id desc limit 1),
             'reopenCount', (select count(*) from public.work_task_activity x where x.task_id = p.id and x.kind = 'REOPENED'))
           order by case when v_sort = 'LATEST' then p.completed_at end desc nulls last, case when v_sort = 'OLDEST' then p.completed_at end asc nulls last, p.id)
           from paged p
           left join public.profiles b on b.id = p.assigned_by
           left join public.departments d on d.id = p.department_id
           left join public.teams tm on tm.id = p.team_id), '[]'::jsonb),
         -- the departments of every completed task this person may read, for the department filter (not narrowed by the other filters)
         coalesce((select jsonb_agg(jsonb_build_object('id', dd.id, 'name', dd.name) order by dd.name)
                     from public.departments dd
                    where dd.id in (select r.department_id from readable r)), '[]'::jsonb)
    into v_total, v_rows, v_departments;

  return jsonb_build_object('total', v_total, 'page', v_page, 'pageSize', v_size, 'rows', v_rows, 'departments', v_departments);
end $$;
revoke all on function public.work_tasks_completed(jsonb) from public, anon;
grant execute on function public.work_tasks_completed(jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- The CEO's "Tasks you assigned", without the completed ones: the same chain per task as operations_tasks() (20261230000300), and the limit of
-- 200 now counts only the active ones.
-- -----------------------------------------------------------------------------
create or replace function public.operations_tasks_active()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = private.my_id() and status = 'ACTIVE';
  if me.id is null or me.role <> 'DEPARTMENT_HEAD' or not me.is_operations_head then
    raise exception 'FORBIDDEN: Only an Operations Head opens these tasks.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(private.task_node(t.id, 0) order by t.created_at desc)
                     from (select * from public.work_tasks x
                            where x.assigned_by = me.id and x.parent_id is null and x.status <> 'COMPLETED'
                            order by x.created_at desc limit 200) t), '[]'::jsonb);
end $$;
revoke all on function public.operations_tasks_active() from public, anon;
grant execute on function public.operations_tasks_active() to authenticated;

-- -----------------------------------------------------------------------------
-- Reopen a finished task (20270416000100), now keeping when it was completed before: the employee's own update history is untouched (it already
-- holds the final Completed update); the activity entry says what the task was and when it was completed.
-- -----------------------------------------------------------------------------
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
          jsonb_build_object('fromStatus', v_from_status, 'fromProgress', v_from_progress, 'fromCompletedAt', t.completed_at,
                             'toStatus', 'IN_PROGRESS', 'toProgress', v_to));
  perform private.write_audit('TASK_REOPENED', 'work_task', t.id, t.department_id, t.team_id,
    jsonb_build_object('fromStatus', v_from_status, 'fromProgress', v_from_progress, 'fromCompletedAt', t.completed_at, 'toProgress', v_to, 'reason', left(v_reason, 200)));
  -- No notice here: the trigger on work_tasks (private.tg_work_tasks_notify_changes) already tells the assignee and the person who gave the task. The reason is in the activity.
  return jsonb_build_object('taskId', t.id, 'status', 'IN_PROGRESS', 'progress', v_to);
end $$;
revoke all on function public.work_task_reopen(uuid, text, integer) from public, anon;
grant execute on function public.work_task_reopen(uuid, text, integer) to authenticated;

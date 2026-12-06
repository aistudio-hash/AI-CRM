-- =============================================================================
-- AI Studio: the backlog without an assignee (Phase 4d of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §9.2; owner's decision D13 (a))
--
--  * ai_studio_tasks.assignee_id may be empty, and only while the task is in Backlog (a check constraint, and a trigger that says so in words).
--    Everything stays in ai_studio_tasks: no second task system (plan §8).
--  * Adding to the backlog (ai_studio_backlog_add): the Managing Director, the Department Head, and a Team Lead on the project (or its lead).
--    The same fields as a task (private.ai_studio_task_fields), the same request key against double clicks. Nobody is told: nobody has it yet.
--  * Seeing, changing and assigning an item nobody has: the Managing Director, the Department Head, the Team Leads on its project and the
--    project's lead (private.ai_studio_can_see_task / ai_studio_can_edit_task, extended for an empty assignee only: every assigned task
--    keeps exactly the answer it had; supabase/tests/ai_studio_backlog_test.sql compares the old and new bodies). A Team Member does not see
--    the backlog's unassigned items.
--  * Assigning (ai_studio_backlog_assign) takes it out of Backlog to Assigned with the rules of ai_studio_task_assign, unchanged (who may
--    give whom a task, cross-team, on the project), the same history, audit and notices.
--  * ai_studio_task_reassign (20270412000400) refuses an item nobody has: it is given from the backlog instead (else it would stay in Backlog).
--  * private.ai_studio_task_row reads an empty assignee (a left join): every list built on it shows the item as "Not assigned". Readers
--    that join the assignee themselves (global search, performance, weekly statistics) leave it out: it is nobody's work yet.
--  * The board (20270413000200) says who may add to the backlog, and its person filter can ask for "not assigned".
-- No data is changed or deleted. The code works before this migration runs (the API answers that the backlog is not switched on) and the
-- migration with the old code (the old code never makes a task without an assignee). Safe to run twice.
--
-- Rollback (only while no task is without an assignee): drop function if exists public.ai_studio_backlog_add(jsonb),
--   public.ai_studio_backlog_assign(uuid, uuid, integer); drop trigger if exists ai_studio_tasks_backlog_assignee on public.ai_studio_tasks;
--   alter table public.ai_studio_tasks drop constraint if exists ai_studio_tasks_assignee_backlog, alter column assignee_id set not null;
--   then run the earlier definitions of the helpers again (20270105000100, 20270221000100, 20270412000400, 20270412000600, 20270413000200).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. An empty assignee, only in Backlog
-- ---------------------------------------------------------------------------
alter table public.ai_studio_tasks alter column assignee_id drop not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_tasks_assignee_backlog' and conrelid = 'public.ai_studio_tasks'::regclass) then
    alter table public.ai_studio_tasks add constraint ai_studio_tasks_assignee_backlog check (assignee_id is not null or dev_stage = 'BACKLOG');
  end if;
end $$;
create index if not exists ai_studio_tasks_unassigned_idx on public.ai_studio_tasks (project_id) where assignee_id is null;

-- the constraint's refusal in words (a move, an edit or a script that would leave a task without an assignee outside Backlog)
create or replace function private.tg_ai_studio_task_backlog_assignee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is null and old.assignee_id is not null then
    raise exception 'VALIDATION_ERROR: A task cannot be left without an assignee. Reassign it instead.' using errcode = 'P0001';
  end if;
  if new.assignee_id is null and new.dev_stage is distinct from 'BACKLOG' then
    raise exception 'VALIDATION_ERROR: Assign the task before it leaves the backlog.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_task_backlog_assignee() from public, anon, authenticated;
drop trigger if exists ai_studio_tasks_backlog_assignee on public.ai_studio_tasks;
create trigger ai_studio_tasks_backlog_assignee before update of assignee_id, dev_stage, status on public.ai_studio_tasks
  for each row execute function private.tg_ai_studio_task_backlog_assignee();

-- ---------------------------------------------------------------------------
-- 2. Who sees and changes an item nobody has (every assigned task: the answer it had)
-- ---------------------------------------------------------------------------
-- a Team Lead on the project, or its lead (the people who give its tasks)
create or replace function private.ai_studio_backlog_lead(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.ai_studio_role() = 'LEAD'
     and (private.ai_studio_on_project(p_project, auth.uid())
          or exists (select 1 from public.ai_studio_projects pr where pr.id = p_project and pr.lead_id = auth.uid()))
$$;
revoke all on function private.ai_studio_backlog_lead(uuid) from public, anon, authenticated;

-- 20270105000100 + an item nobody has: the Team Leads on its project
create or replace function private.ai_studio_can_see_task(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  -- coalesce: a comparison with "no lead" is null, and "not null" must never let a caller through
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id = auth.uid() or t.assigned_by = auth.uid() or private.direct_lead_of(t.assignee_id) = auth.uid()
                     or (t.assignee_id is null and private.ai_studio_backlog_lead(t.project_id))
    when 'MEMBER' then t.assignee_id = auth.uid()
    else false
  end, false)
$$;
revoke all on function private.ai_studio_can_see_task(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_can_see_task(public.ai_studio_tasks) to authenticated, service_role;

-- 20270221000100 + an item nobody has (`<>` would be null there, and the Team Lead who added it could not change it)
create or replace function private.ai_studio_can_edit_task(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(t.status <> 'COMPLETED' and case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id is distinct from auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid())
                          or (t.assignee_id is null and private.ai_studio_backlog_lead(t.project_id)))
    else false end, false)
$$;
revoke all on function private.ai_studio_can_edit_task(public.ai_studio_tasks) from public, anon, authenticated;

-- 20270412000400, the same change of `<>` (an item nobody has has no moves: private.ai_studio_next_stages gives none in Backlog)
create or replace function private.ai_studio_is_approver(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id is distinct from auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid()))
    else false end, false)
$$;
revoke all on function private.ai_studio_is_approver(public.ai_studio_tasks) from public, anon, authenticated;

-- 20270412000600's row, the assignee read with a left join (an item nobody has: assigneeId and assigneeName null)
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
    'parentTaskId', t.parent_task_id)
    from public.ai_studio_projects pr
    left join public.profiles a on a.id = t.assignee_id
    left join public.profiles b on b.id = t.assigned_by
   where pr.id = t.project_id
$$;
revoke all on function private.ai_studio_task_row(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_row(public.ai_studio_tasks) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Adding to the backlog, and assigning from it
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_backlog_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
  v_req text := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_desc text := nullif(btrim(coalesce(p ->> 'description', '')), '');
  v_priority text := coalesce(nullif(btrim(coalesce(p ->> 'priority', '')), ''), 'MEDIUM');
  v_project uuid;
  v_due date;
  v_f jsonb;
  v_by text;
  pr public.ai_studio_projects;
  t public.ai_studio_tasks;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'VALIDATION_ERROR: The backlog item is malformed.' using errcode = 'P0001'; end if;
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001';
  end if;
  begin
    v_project := nullif(p ->> 'projectId', '')::uuid;
    v_due := nullif(p ->> 'dueDate', '')::date;
  exception when others then
    raise exception 'VALIDATION_ERROR: Choose the project, and enter the deadline as a date.' using errcode = 'P0001';
  end;
  select * into pr from public.ai_studio_projects where id = v_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  if v_role = 'LEAD' and not private.ai_studio_backlog_lead(pr.id) then
    raise exception 'FORBIDDEN: Only a Team Lead on "%" adds to its backlog.', pr.name using errcode = '42501';
  end if;
  if pr.status <> 'ACTIVE' then raise exception 'VALIDATION_ERROR: "%" is not active, so nothing can be added to it.', pr.name using errcode = 'P0001'; end if;
  if length(v_title) < 1 or length(v_title) > 200 then raise exception 'VALIDATION_ERROR: Enter the task title (up to 200 characters).' using errcode = 'P0001'; end if;
  if v_desc is not null and length(v_desc) > 4000 then raise exception 'VALIDATION_ERROR: The description can have at most 4000 characters.' using errcode = 'P0001'; end if;
  if v_priority not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT') then raise exception 'VALIDATION_ERROR: Unknown priority.' using errcode = 'P0001'; end if;
  if v_due is not null and v_due < private.ai_studio_today() then raise exception 'VALIDATION_ERROR: The deadline cannot be in the past.' using errcode = 'P0001'; end if;
  v_f := private.ai_studio_task_fields(p);
  if v_req is not null then
    -- two clicks (or a retry after a lost answer) with the same key wait for each other here; the second returns the first item
    perform pg_advisory_xact_lock(hashtextextended('ai_studio_task_create:' || v_me::text || ':' || v_req, 0));
    select * into t from public.ai_studio_tasks where assigned_by = v_me and client_request_id = v_req;
    if t.id is not null then return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', true); end if;
  end if;

  insert into public.ai_studio_tasks (project_id, title, description, priority, assigned_by, assignee_id, due_date, attachments,
                                      assignment_type, owner_lead_id, dev_stage, status, client_request_id,
                                      task_type, complexity, estimate_hours, business_objective, acceptance_criteria, tech, start_date)
  values (pr.id, v_title, v_desc, v_priority, v_me, null, v_due,
          coalesce(private.ai_studio_links(case when jsonb_typeof(p -> 'attachments') = 'array' then p -> 'attachments'
                                                when jsonb_typeof(p -> 'links') = 'array' then p -> 'links' end), '[]'::jsonb),
          'STANDARD', case when v_role = 'LEAD' then v_me end, 'BACKLOG', 'ASSIGNED', v_req,
          v_f ->> 'taskType', v_f ->> 'complexity', (v_f ->> 'estimateHours')::numeric, v_f ->> 'businessObjective',
          nullif(v_f -> 'acceptanceCriteria', 'null'::jsonb), nullif(v_f -> 'tech', 'null'::jsonb), (v_f ->> 'startDate')::date)
  returning * into t;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_by, 'EDITED', t.status, 0, 'Added to the backlog, not assigned yet.',
          jsonb_build_object('backlog', true, 'priority', t.priority, 'dueDate', t.due_date));
  perform private.write_audit('AI_STUDIO_BACKLOG_ITEM_ADDED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('project', pr.id, 'title', v_title, 'taskType', t.task_type));
  return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_backlog_add(jsonb) from public, anon;
grant execute on function public.ai_studio_backlog_add(jsonb) to authenticated;

-- an item nobody has, to a person: the rules of ai_studio_task_assign (20270221000100), unchanged; Backlog → Assigned
create or replace function public.ai_studio_backlog_assign(p_task uuid, p_assignee uuid, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  a public.profiles;
  pr public.ai_studio_projects;
  v_lead uuid;
  v_cross boolean;
  v_by text;
begin
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_can_see_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if t.assignee_id is not null then
    raise exception 'CONFLICT: This task is already assigned. Load the latest version, and reassign it if needed.' using errcode = 'P0001';
  end if;
  if not private.ai_studio_can_edit_task(t) then
    raise exception 'FORBIDDEN: Only a Team Lead on the project, the Department Head or the Managing Director assigns from the backlog.' using errcode = '42501';
  end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  select * into pr from public.ai_studio_projects where id = t.project_id;
  if pr.status <> 'ACTIVE' then raise exception 'VALIDATION_ERROR: "%" is not active, so no task can be given in it.', pr.name using errcode = 'P0001'; end if;
  select * into a from public.profiles where id = p_assignee;
  if a.id is null or a.status <> 'ACTIVE' or a.department_id is distinct from private.ai_studio_department() or a.role not in ('TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose an active Team Lead or Team Member of AI Studio.' using errcode = 'P0001';
  end if;
  v_lead := case when a.role = 'TEAM_MEMBER' then private.direct_lead_of(a.id) end;
  v_cross := v_role = 'LEAD' and a.role = 'TEAM_MEMBER' and v_lead is distinct from v_me;
  if v_role = 'LEAD' then
    if a.role <> 'TEAM_MEMBER' then raise exception 'FORBIDDEN: A Team Lead gives tasks to Team Members.' using errcode = '42501'; end if;
    if v_cross and not private.ai_studio_on_project(t.project_id, v_me) then
      raise exception 'FORBIDDEN: You can give another team''s member a task only on a project you are on.' using errcode = '42501';
    end if;
  end if;
  if not v_cross and not private.ai_studio_on_project(t.project_id, a.id) then
    raise exception 'VALIDATION_ERROR: % is not on "%". Add them to the project first.', a.full_name, pr.name using errcode = 'P0001';
  end if;

  update public.ai_studio_tasks
     set assignee_id = a.id, dev_stage = 'ASSIGNED', assignment_type = case when v_cross then 'CROSS_TEAM' else 'STANDARD' end,
         assignee_lead_id = v_lead, assignee_team_id = a.team_id,
         -- the Team Lead who gives it owns it from now on (an item the Managing Director added keeps none)
         owner_lead_id = case when v_role = 'LEAD' then v_me else t.owner_lead_id end, last_update_at = now()
   where id = t.id returning * into t;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details, stage_from, stage_to)
  values (t.id, v_me, v_by, 'ASSIGNED', t.status, t.progress,
          case when v_cross then format('Cross-team task from %s for a member of %s.', private.ai_studio_team_label(v_me), private.ai_studio_team_label(v_lead))
               else 'Assigned from the backlog.' end,
          jsonb_build_object('assignmentType', t.assignment_type, 'assignee', a.full_name, 'assigneeTeam', private.ai_studio_team_label(v_lead),
                             'priority', t.priority, 'dueDate', t.due_date, 'fromBacklog', true),
          'BACKLOG', 'ASSIGNED');
  perform private.write_audit(case when v_cross then 'AI_STUDIO_TASK_ASSIGNED_CROSS_TEAM' else 'AI_STUDIO_TASK_ASSIGNED' end, 'ai_studio_task', t.id, a.department_id, a.team_id,
    jsonb_build_object('assignee', a.id, 'project', t.project_id, 'title', t.title, 'assignmentType', t.assignment_type, 'assigneeLead', v_lead, 'fromBacklog', true));
  -- the notices of ai_studio_task_assign
  if v_cross then
    perform private.notify(a.id, 'AI_STUDIO_TASK_ASSIGNED_CROSS_TEAM', 'New Cross-Team Task Assigned',
      format('You have been assigned "%s" under the "%s" project by %s. Deadline: %s · Priority: %s', t.title, pr.name, v_by,
             coalesce(to_char(t.due_date, 'DD Mon YYYY'), 'not set'), initcap(lower(t.priority))), 'ai_studio_task', t.id);
    if v_lead is not null then
      perform private.notify(v_lead, 'AI_STUDIO_CROSS_TEAM_ASSIGNMENT', 'Cross-Team Assignment — Team Member',
        format('%s from your team has been assigned a task by %s from %s. Project: %s · Task: %s · Deadline: %s. Please consider this assignment while planning your team''s workload.',
               a.full_name, v_by, private.ai_studio_team_label(v_me), pr.name, t.title, coalesce(to_char(t.due_date, 'DD Mon YYYY'), 'not set')), 'ai_studio_task', t.id);
    end if;
  else
    perform private.notify(a.id, 'AI_STUDIO_TASK_ASSIGNED', format('New task: %s', t.title),
      format('%s · assigned by %s%s', pr.name, v_by, case when t.due_date is null then '' else format(' · due %s', to_char(t.due_date, 'DD Mon')) end), 'ai_studio_task', t.id);
    if v_lead is not null and v_lead is distinct from v_me then
      perform private.notify(v_lead, 'AI_STUDIO_TASK_ASSIGNED_TEAM', format('%s got a task: %s', a.full_name, t.title), format('%s · assigned by %s', pr.name, v_by), 'ai_studio_task', t.id);
    end if;
  end if;
  return private.ai_studio_task_row(t);
end $$;
revoke all on function public.ai_studio_backlog_assign(uuid, uuid, integer) from public, anon;
grant execute on function public.ai_studio_backlog_assign(uuid, uuid, integer) to authenticated;

-- 20270412000400's reassign, unchanged but for an item nobody has (it would stay in Backlog with an assignee, and be told as a reassignment)
create or replace function public.ai_studio_task_reassign(p_task uuid, p_assignee uuid, p_reason text, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  t public.ai_studio_tasks;
  a public.profiles;
  v_old uuid;
  v_old_name text;
  v_lead uuid;
  v_cross boolean;
  v_by text;
  v_project text;
begin
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_can_see_task(t) or (v_role = 'LEAD' and t.assignee_id = v_me) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001';
  end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot be reassigned.' using errcode = 'P0001'; end if;
  -- 20270413000400: an item nobody has is given from the backlog (ai_studio_backlog_assign: it leaves Backlog, the person is told of a new task)
  if t.assignee_id is null then
    raise exception 'CONFLICT: Nobody has this task yet. Give it from the backlog.' using errcode = 'P0001';
  end if;
  if not private.ai_studio_can_edit_task(t) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can reassign it.' using errcode = '42501';
  end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: Say why the task is reassigned (3 to 500 characters).' using errcode = 'P0001';
  end if;
  if p_assignee = t.assignee_id then raise exception 'VALIDATION_ERROR: The task is already assigned to this person.' using errcode = 'P0001'; end if;
  -- the rules of ai_studio_task_assign (20270221000100), unchanged
  select * into a from public.profiles where id = p_assignee;
  if a.id is null or a.status <> 'ACTIVE' or a.department_id is distinct from private.ai_studio_department() or a.role not in ('TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose an active Team Lead or Team Member of AI Studio.' using errcode = 'P0001';
  end if;
  v_lead := case when a.role = 'TEAM_MEMBER' then private.direct_lead_of(a.id) end;
  v_cross := v_role = 'LEAD' and a.role = 'TEAM_MEMBER' and v_lead is distinct from v_me;
  if v_role = 'LEAD' then
    if a.role <> 'TEAM_MEMBER' then raise exception 'FORBIDDEN: A Team Lead gives tasks to Team Members.' using errcode = '42501'; end if;
    if v_cross and not private.ai_studio_on_project(t.project_id, v_me) then
      raise exception 'FORBIDDEN: You can give another team''s member a task only on a project you are on.' using errcode = '42501';
    end if;
  end if;
  select name into v_project from public.ai_studio_projects where id = t.project_id;
  if not v_cross and not private.ai_studio_on_project(t.project_id, a.id) then
    raise exception 'VALIDATION_ERROR: % is not on "%". Add them to the project first.', a.full_name, v_project using errcode = 'P0001';
  end if;
  v_old := t.assignee_id;
  select full_name into v_old_name from public.profiles where id = v_old;
  update public.ai_studio_tasks
     set assignee_id = a.id, assignment_type = case when v_cross then 'CROSS_TEAM' else 'STANDARD' end, assignee_lead_id = v_lead, assignee_team_id = a.team_id,
         last_update_at = now()
   where id = t.id returning * into t;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_by, 'REASSIGNED', t.status, t.progress, v_reason,
          jsonb_build_object('from', v_old_name, 'to', a.full_name, 'fromId', v_old, 'toId', a.id, 'assignmentType', t.assignment_type));
  perform private.write_audit('AI_STUDIO_TASK_REASSIGNED', 'ai_studio_task', t.id, a.department_id, a.team_id,
    jsonb_build_object('from', v_old, 'to', a.id, 'assignmentType', t.assignment_type));
  perform private.notify(a.id, 'AI_STUDIO_TASK_ASSIGNED', format('New task: %s', t.title),
    format('%s · reassigned to you by %s%s', v_project, v_by, case when t.due_date is null then '' else format(' · due %s', to_char(t.due_date, 'DD Mon')) end),
    'ai_studio_task', t.id);
  perform private.notify(v_old, 'AI_STUDIO_TASK_REASSIGNED', format('Task reassigned: %s', t.title),
    format('%s gave it to %s. Reason: %s', v_by, a.full_name, v_reason), 'ai_studio_task', t.id);
  if v_lead is not null and v_lead is distinct from v_me then
    perform private.notify(v_lead, case when v_cross then 'AI_STUDIO_CROSS_TEAM_ASSIGNMENT' else 'AI_STUDIO_TASK_ASSIGNED_TEAM' end,
      format('%s got a task: %s', a.full_name, t.title), format('%s · reassigned by %s', v_project, v_by), 'ai_studio_task', t.id);
  end if;
  return private.ai_studio_task_row(t);
end $$;
revoke all on function public.ai_studio_task_reassign(uuid, uuid, text, integer) from public, anon;
grant execute on function public.ai_studio_task_reassign(uuid, uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The board (20270413000200): an item nobody has on its card, who may add to the backlog, "not assigned" as a person filter
-- ---------------------------------------------------------------------------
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
    'nextStages', case when private.ai_studio_can_see_task(t) then private.ai_studio_next_stages(t) else '[]'::jsonb end,
    -- 20270413000400: an item nobody has is assigned, not moved
    'canAssign', t.assignee_id is null and private.ai_studio_can_edit_task(t))
$$;
revoke all on function private.ai_studio_board_card(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_board_card(public.ai_studio_tasks) to authenticated;

create or replace function public.ai_studio_board(p_project uuid, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pr public.ai_studio_projects;
  v_role text;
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
  v_role := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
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
  if v_assignee is not null and v_assignee <> 'NONE' and v_assignee !~ v_uuid then raise exception 'VALIDATION_ERROR: Choose a person from the list.' using errcode = 'P0001'; end if;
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
         and (v_assignee is null or (v_assignee = 'NONE' and b.assignee_id is null) or (v_assignee <> 'NONE' and b.assignee_id = v_assignee::uuid))
         and (v_type is null or b.task_type = v_type)
         and (v_priority is null or b.priority = v_priority)
         and (not v_overdue or (b.status <> 'COMPLETED' and b.due_date is not null and b.due_date < v_today))
         and (not v_blocked or (b.status <> 'COMPLETED'
                                and exists (select 1 from public.ai_studio_task_blockers k where k.task_id = b.id and k.resolved_at is null)))
    )
    select jsonb_build_object(
      'projectId', pr.id, 'projectName', pr.name, 'projectStatus', pr.status,
      -- 20270413000400: who may add to this project's backlog (ai_studio_backlog_add checks it again)
      'canAddBacklog', pr.status = 'ACTIVE' and (v_role in ('ADMIN', 'HEAD') or private.ai_studio_backlog_lead(pr.id)),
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
      'unassigned', (select count(*) from base b where b.opens and b.assignee_id is null),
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

notify pgrst, 'reload schema';

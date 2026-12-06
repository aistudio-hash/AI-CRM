-- AI Studio developer management, Phase 8a: cancelled tasks (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §9.1, §9.2; the owner's
-- decision D14: "Add Cancelled": a task that will not be done is cancelled with a reason instead of being deleted, so its history stays).
--
-- A task gets the status CANCELLED (and the stage CANCELLED, which Phase 2b reserved). Who cancels: the people who may change the task (the
-- person who gave it, the assignee's Team Lead, the Department Head, the Managing Director), never the assignee alone; a reason is required.
-- Not cancelled: a completed task (reopen it first), a task with open subtasks, a task in a release that is not deployed yet. The same people
-- restore it to the stage it had. Delete stays, for a task created by mistake.
--
-- A cancelled task is kept as it is: it is not open, overdue, due or waited for, and it is left out of every count (home, overview, people,
-- projects, deadlines, workload, capacity, the weekly figures, AI Studio's performance), of the default task lists (a "Cancelled" filter shows
-- them) and of a ticket's linked work. Nothing can be changed on it until it is restored: the database refuses every change of the task and of
-- what hangs off it (history, checklist, people, blockers, links, reviews, tests, evidence, release items), whichever function makes it.
-- A daily report may still name it on a date before it was cancelled. Reports, history and approved records already written are not changed.
--
-- Added: columns ai_studio_tasks.cancelled_at, cancelled_by, cancel_reason; private.ai_studio_can_cancel_task,
--   private.ai_studio_task_cancel_view, private.tg_ai_studio_task_cancelled_guard, private.tg_ai_studio_task_part_cancelled_guard (and their
--   triggers); public.ai_studio_task_cancel, public.ai_studio_task_restore.
-- Changed constraints: ai_studio_tasks_status_check and ai_studio_task_updates_status_check allow CANCELLED; ai_studio_tasks_assignee_backlog
--   allows a cancelled backlog item without an assignee.
-- Redefined (each a copy of its latest definition with only the marked conditions changed; listed below with the reason): the stage trigger,
--   the backlog trigger and 27 readers.
--
-- The code works before this migration is run (no task is cancelled; the screens offer no cancel). Safe to run twice: columns "if not exists",
-- constraints dropped "if exists" and added again, functions "create or replace", triggers dropped "if exists" and created again. No data is
-- changed or deleted.
--
-- Rollback (only while no task is cancelled): drop the two public functions, the two guard triggers and their functions, the two helpers; run
-- the redefined functions again from their migrations (each is named in its comment); put the three constraints back as they were. The three
-- columns may stay.

alter table public.ai_studio_tasks add column if not exists cancelled_at timestamptz;
alter table public.ai_studio_tasks add column if not exists cancelled_by uuid references public.profiles(id) on delete set null;
alter table public.ai_studio_tasks add column if not exists cancel_reason text;

alter table public.ai_studio_tasks drop constraint if exists ai_studio_tasks_status_check;
alter table public.ai_studio_tasks add constraint ai_studio_tasks_status_check check (status in ('ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED'));
alter table public.ai_studio_task_updates drop constraint if exists ai_studio_task_updates_status_check;
alter table public.ai_studio_task_updates add constraint ai_studio_task_updates_status_check check (status in ('ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED'));
alter table public.ai_studio_tasks drop constraint if exists ai_studio_tasks_assignee_backlog;
alter table public.ai_studio_tasks add constraint ai_studio_tasks_assignee_backlog check (assignee_id is not null or dev_stage in ('BACKLOG', 'CANCELLED'));
alter table public.ai_studio_tasks drop constraint if exists ai_studio_tasks_cancel_shape;
alter table public.ai_studio_tasks add constraint ai_studio_tasks_cancel_shape
  check ((status = 'CANCELLED') = (dev_stage = 'CANCELLED') and (status <> 'CANCELLED' or (cancelled_at is not null and cancel_reason is not null))
         and (cancel_reason is null or length(cancel_reason) <= 1000));

-- private.tg_ai_studio_task_stage (20270414000300): the stage CANCELLED gives the status CANCELLED (was: kept the status)
create or replace function private.tg_ai_studio_task_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_needs_approval boolean;
begin
  if new.dev_stage is distinct from old.dev_stage then
    -- a stage move (ai_studio_task_move): the status follows; working on it again takes it off hold
    new.stage_changed_at := now();
    new.status := case when new.dev_stage in ('BACKLOG', 'ASSIGNED') then 'ASSIGNED'
                       when new.dev_stage = 'DONE' then 'COMPLETED'
                       when new.dev_stage = 'CANCELLED' then 'CANCELLED'   -- 20270414002300
                       else 'IN_PROGRESS' end;
  elsif new.status is distinct from old.status then
    -- the earlier progress form (ai_studio_task_update): a typed task that needs an approver cannot be completed this way
    if new.status = 'COMPLETED' and new.task_type is not null then
      select r.needs_approval into v_needs_approval from public.ai_studio_task_type_rules r where r.task_type = new.task_type;
      if coalesce(v_needs_approval, true) then
        raise exception 'VALIDATION_ERROR: This task is completed by its approver (the Team Lead who gave it or the Department Head). Move it to its last stage and tell them.'
          using errcode = 'P0001';
      end if;
    end if;
    new.dev_stage := case when new.status = 'COMPLETED' then 'DONE'
                          when new.status = 'CANCELLED' then 'CANCELLED'   -- 20270414002300
                          when new.status = 'ASSIGNED' then case when old.dev_stage in ('BACKLOG', 'ASSIGNED') then old.dev_stage else 'ASSIGNED' end
                          when old.dev_stage in ('BACKLOG', 'ASSIGNED', 'DONE') then 'IN_DEVELOPMENT'
                          else old.dev_stage end;
    if new.dev_stage is distinct from old.dev_stage then new.stage_changed_at := now(); end if;
  end if;
  return new;
end $$;

-- private.tg_ai_studio_task_backlog_assignee (20270414001200): a cancelled backlog item keeps no assignee
create or replace function private.tg_ai_studio_task_backlog_assignee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is null and old.assignee_id is not null then
    raise exception 'VALIDATION_ERROR: A task cannot be left without an assignee. Reassign it instead.' using errcode = 'P0001';
  end if;
  if new.assignee_id is null and new.dev_stage not in ('BACKLOG', 'CANCELLED') then   -- 20270414002300: CANCELLED
    raise exception 'VALIDATION_ERROR: Assign the task before it leaves the backlog.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- who may cancel and restore a task: the people who may change it (ai_studio_can_edit_task), whatever its status
create or replace function private.ai_studio_can_cancel_task(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id is distinct from auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid())
                          or (t.assignee_id is null and private.ai_studio_backlog_lead(t.project_id)))
    else false end, false)
$$;
revoke all on function private.ai_studio_can_cancel_task(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_can_cancel_task(public.ai_studio_tasks) to authenticated;

-- the task window of a cancelled task: nothing is offered but restoring, and the cancellation is shown; an open task offers cancelling
create or replace function private.ai_studio_task_cancel_view(t public.ai_studio_tasks, j jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when t.status = 'CANCELLED' then
           (select jsonb_object_agg(e.key, case when e.key like 'can%' and jsonb_typeof(e.value) = 'boolean' then 'false'::jsonb else e.value end)
              from jsonb_each(j) e)
           || jsonb_build_object('nextStages', '[]'::jsonb, 'canCancel', false, 'canRestore', private.ai_studio_can_cancel_task(t),
                                 'cancelled', jsonb_build_object('at', t.cancelled_at, 'reason', t.cancel_reason,
                                                                 'byName', (select p.full_name from public.profiles p where p.id = t.cancelled_by)))
         else j || jsonb_build_object('canCancel', t.status <> 'COMPLETED' and private.ai_studio_can_cancel_task(t), 'canRestore', false, 'cancelled', null) end
$$;
revoke all on function private.ai_studio_task_cancel_view(public.ai_studio_tasks, jsonb) from public, anon;
grant execute on function private.ai_studio_task_cancel_view(public.ai_studio_tasks, jsonb) to authenticated;

-- A cancelled task does not change until it is restored, whichever function tries (cancelling and restoring say so for their own writes).
-- Only what describes the task and its work is held; its key (a project code change) and what a deleted sprint, milestone or parent clears are not.
create or replace function private.tg_ai_studio_task_cancelled_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'CANCELLED' and coalesce(current_setting('ai_studio.task_cancel', true), '') <> 'on'
     and (new.status, new.dev_stage, new.progress, new.assignee_id, new.title, new.description, new.due_date, new.priority, new.completed_at,
          new.last_update_at, new.task_type, new.acceptance_criteria, new.tech)
         is distinct from
         (old.status, old.dev_stage, old.progress, old.assignee_id, old.title, old.description, old.due_date, old.priority, old.completed_at,
          old.last_update_at, old.task_type, old.acceptance_criteria, old.tech) then
    raise exception 'CONFLICT: This task was cancelled. Restore it before changing it.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_task_cancelled_guard() from public, anon;
drop trigger if exists ai_studio_tasks_cancelled_guard on public.ai_studio_tasks;
create trigger ai_studio_tasks_cancelled_guard before update on public.ai_studio_tasks
  for each row execute function private.tg_ai_studio_task_cancelled_guard();

-- what hangs off a cancelled task does not change either (a deleted task's rows go with it: its row is gone, so nothing is refused)
create or replace function private.tg_ai_studio_task_part_cancelled_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb;
  v_ids uuid[];
begin
  if coalesce(current_setting('ai_studio.task_cancel', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- the task (or, for a link, both tasks) the row belongs to; read as json because the tables name the column differently
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_ids := array_remove(array[(v_row ->> 'task_id')::uuid, (v_row ->> 'from_task')::uuid, (v_row ->> 'to_task')::uuid], null);
  if exists (select 1 from public.ai_studio_tasks t where t.id = any (v_ids) and t.status = 'CANCELLED') then
    raise exception 'CONFLICT: This task was cancelled. Restore it before changing it.' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function private.tg_ai_studio_task_part_cancelled_guard() from public, anon;
do $$
declare
  v text;
begin
  foreach v in array array['ai_studio_task_updates', 'ai_studio_task_checklist', 'ai_studio_task_people', 'ai_studio_task_blockers',
                           'ai_studio_task_reviews', 'ai_studio_test_cases', 'ai_studio_test_runs', 'ai_studio_test_evidence_files'] loop
    execute format('drop trigger if exists %I on public.%I', v || '_cancelled_guard', v);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function private.tg_ai_studio_task_part_cancelled_guard()',
                   v || '_cancelled_guard', v);
  end loop;
  -- links, a ticket's link and a release item: nothing new is attached to a cancelled task (removing stays possible)
  foreach v in array array['ai_studio_task_links', 'dev_bug_task_links', 'ai_studio_release_items'] loop
    execute format('drop trigger if exists %I on public.%I', v || '_cancelled_guard', v);
    execute format('create trigger %I before insert on public.%I for each row execute function private.tg_ai_studio_task_part_cancelled_guard()',
                   v || '_cancelled_guard', v);
  end loop;
end $$;

-- Cancel a task: a reason; not a completed task, a task with open subtasks or a task in a release that is not deployed yet.
create or replace function public.ai_studio_task_cancel(p_task uuid, p_reason text, p_expected_version integer default null, p_client_request_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_req text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  t public.ai_studio_tasks;
  v_from_stage text;
  v_from_status text;
  v_name text;
  v_open integer;
  v_release text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if v_reason is null or length(v_reason) < 3 then raise exception 'VALIDATION_ERROR: Say why the task is cancelled (at least 3 characters).' using errcode = 'P0001'; end if;
  if length(v_reason) > 1000 then raise exception 'VALIDATION_ERROR: The reason can have at most 1000 characters.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  -- the same request again (a double click, a retry after a lost answer): it was cancelled once
  if v_req is not null and exists (select 1 from public.ai_studio_task_updates u where u.task_id = t.id and u.author_id = v_me and u.client_request_id = v_req) then
    return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', true);
  end if;
  if not private.ai_studio_can_cancel_task(t) then
    raise exception 'FORBIDDEN: Only the person who gave the task, the assignee''s Team Lead, the Department Head or the Managing Director can cancel it.' using errcode = '42501';
  end if;
  if t.status = 'CANCELLED' then raise exception 'CONFLICT: This task is already cancelled.' using errcode = 'P0001'; end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task is not cancelled. Reopen it first if it must change.' using errcode = 'P0001'; end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  select count(*) into v_open from public.ai_studio_tasks s where s.parent_task_id = t.id and s.status not in ('COMPLETED', 'CANCELLED');
  if v_open > 0 then
    raise exception 'CONFLICT: This task has % open subtask%. Complete or cancel them first.', v_open, case when v_open = 1 then '' else 's' end using errcode = 'P0001';
  end if;
  select r.version into v_release from public.ai_studio_release_items i join public.ai_studio_releases r on r.id = i.release_id
   where i.task_id = t.id and i.removed_at is null and r.status in ('PLANNED', 'APPROVED', 'DEPLOYING', 'FAILED') limit 1;
  if v_release is not null then
    raise exception 'CONFLICT: This task is in release %, which is not deployed. Take it out of the release first.', v_release using errcode = 'P0001';
  end if;
  v_from_stage := t.dev_stage;
  v_from_status := t.status;
  select full_name into v_name from public.profiles where id = v_me;
  perform set_config('ai_studio.task_cancel', 'on', true);
  update public.ai_studio_tasks
     set dev_stage = 'CANCELLED', cancelled_at = now(), cancelled_by = v_me, cancel_reason = v_reason
   where id = t.id returning * into t;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, client_request_id, details)
  values (t.id, v_me, v_name, 'CANCELLED', t.status, t.progress, v_reason, v_from_stage, 'CANCELLED', v_req,
          jsonb_build_object('action', 'CANCELLED', 'from', v_from_stage, 'fromStatus', v_from_status));
  perform set_config('ai_studio.task_cancel', '', true);
  perform private.write_audit('AI_STUDIO_TASK_CANCELLED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('before', jsonb_build_object('stage', v_from_stage, 'status', v_from_status), 'after', jsonb_build_object('stage', 'CANCELLED'), 'reason', v_reason));
  -- who is told: the assignee and the person who gave it (not the canceller), and the assignees of tasks that wait for it
  perform private.notify(x.id, 'AI_STUDIO_TASK_CANCELLED', format('Cancelled: %s', t.title), format('%s cancelled it: %s', v_name, v_reason), 'ai_studio_task', t.id)
     from (select t.assignee_id id union select t.assigned_by) x
    where x.id is not null and x.id <> v_me;
  perform private.notify(d.assignee_id, 'AI_STUDIO_TASK_CANCELLED', format('Cancelled: %s', coalesce(t.task_key, t.title)),
           format('%s, which %s waits for, was cancelled: %s', coalesce(t.task_key, t.title), coalesce(d.task_key, d.title), v_reason), 'ai_studio_task', d.id)
     from public.ai_studio_task_links l join public.ai_studio_tasks d on d.id = l.from_task
    where l.to_task = t.id and l.kind = 'DEPENDS_ON' and d.status not in ('COMPLETED', 'CANCELLED')
      and d.assignee_id is not null and d.assignee_id <> v_me and d.assignee_id is distinct from t.assignee_id;
  return private.ai_studio_task_row(t);
end $$;
revoke all on function public.ai_studio_task_cancel(uuid, text, integer, text) from public, anon;
grant execute on function public.ai_studio_task_cancel(uuid, text, integer, text) to authenticated;

-- Restore a cancelled task to the stage (and, for a task on hold, the status) it had; the same people as cancel.
create or replace function public.ai_studio_task_restore(p_task uuid, p_note text default null, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  t public.ai_studio_tasks;
  v_last public.ai_studio_task_updates;
  v_stage text;
  v_status text;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if v_note is not null and length(v_note) > 1000 then raise exception 'VALIDATION_ERROR: The note can have at most 1000 characters.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_cancel_task(t) then
    raise exception 'FORBIDDEN: Only the person who gave the task, the assignee''s Team Lead, the Department Head or the Managing Director can restore it.' using errcode = '42501';
  end if;
  if t.status <> 'CANCELLED' then raise exception 'CONFLICT: This task is not cancelled.' using errcode = 'P0001'; end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  -- the stage it had when it was cancelled (the latest cancellation)
  select * into v_last from public.ai_studio_task_updates u
   where u.task_id = t.id and u.kind = 'CANCELLED' and coalesce(u.details ->> 'action', 'CANCELLED') = 'CANCELLED' order by u.seq desc limit 1;
  v_stage := coalesce(nullif(v_last.stage_from, 'CANCELLED'), case when t.assignee_id is null then 'BACKLOG' else 'ASSIGNED' end);
  if v_stage = 'DONE' then v_stage := 'ASSIGNED'; end if;
  if v_stage = 'BACKLOG' and t.assignee_id is not null then v_stage := 'ASSIGNED'; end if;
  v_status := v_last.details ->> 'fromStatus';
  select full_name into v_name from public.profiles where id = v_me;
  perform set_config('ai_studio.task_cancel', 'on', true);
  update public.ai_studio_tasks set dev_stage = v_stage, cancelled_at = null, cancelled_by = null, cancel_reason = null,
         last_update_note = coalesce(v_note, last_update_note), last_update_at = now()
   where id = t.id returning * into t;
  -- a task that was on hold is on hold again (the stage trigger gives the status that follows the stage)
  if v_status = 'ON_HOLD' and t.status = 'IN_PROGRESS' then
    update public.ai_studio_tasks set status = 'ON_HOLD' where id = t.id returning * into t;
  end if;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, details)
  values (t.id, v_me, v_name, 'CANCELLED', t.status, t.progress, coalesce(v_note, 'Restored.'), 'CANCELLED', t.dev_stage,
          jsonb_build_object('action', 'RESTORED', 'to', t.dev_stage));
  perform set_config('ai_studio.task_cancel', '', true);
  perform private.write_audit('AI_STUDIO_TASK_RESTORED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('before', jsonb_build_object('stage', 'CANCELLED'), 'after', jsonb_build_object('stage', t.dev_stage, 'status', t.status)));
  perform private.notify(x.id, 'AI_STUDIO_TASK_RESTORED', format('Restored: %s', t.title), format('%s restored it.', v_name), 'ai_studio_task', t.id)
     from (select t.assignee_id id union select t.assigned_by) x
    where x.id is not null and x.id <> v_me;
  return private.ai_studio_task_row(t);
end $$;
revoke all on function public.ai_studio_task_restore(uuid, text, integer) from public, anon;
grant execute on function public.ai_studio_task_restore(uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------------
-- The readers. Each is a copy of its latest definition in which "status <> 'COMPLETED'" (open) became "status not in ('COMPLETED',
-- 'CANCELLED')" and the counts named in its comment leave out cancelled tasks. Nothing else in them changed.
-- ---------------------------------------------------------------------------------------------------------------------------------------

-- private.ai_studio_can_edit_task(public.ai_studio_tasks): a cancelled task is not edited (it is restored first)
CREATE OR REPLACE FUNCTION private.ai_studio_can_edit_task(t ai_studio_tasks)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(t.status not in ('COMPLETED', 'CANCELLED') and case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id is distinct from auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid())
                          or (t.assignee_id is null and private.ai_studio_backlog_lead(t.project_id)))
    else false end, false)
$function$;

-- private.ai_studio_can_work_on(public.ai_studio_tasks): nor worked on
CREATE OR REPLACE FUNCTION private.ai_studio_can_work_on(t ai_studio_tasks)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(t.status not in ('COMPLETED', 'CANCELLED') and (
           t.assignee_id = auth.uid()
           or private.ai_studio_can_edit_task(t)
           or (private.ai_studio_role() in ('LEAD', 'MEMBER')
               and exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid()))), false)
$function$;

-- private.ai_studio_task_row(public.ai_studio_tasks): a cancelled task is not overdue
CREATE OR REPLACE FUNCTION private.ai_studio_task_row(t ai_studio_tasks)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', t.id, 'projectId', t.project_id, 'projectName', pr.name, 'title', t.title, 'description', t.description,
    'priority', t.priority, 'status', t.status, 'progress', t.progress, 'dueDate', t.due_date,
    'assignedAt', t.created_at, 'startedAt', t.started_at, 'completedAt', t.completed_at,
    'assigneeId', t.assignee_id, 'assigneeName', a.full_name, 'assignedById', t.assigned_by, 'assignedByName', b.full_name,
    'lastUpdateNote', t.last_update_note, 'lastUpdateAt', t.last_update_at, 'completionNote', t.completion_note,
    'attachments', t.attachments,
    'overdue', (t.status not in ('COMPLETED', 'CANCELLED') and t.due_date is not null and t.due_date < private.ai_studio_today()),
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
$function$;

-- private.ai_studio_eligible_task(public.ai_studio_tasks,uuid,date): a daily report may still name a task cancelled on or after its date
CREATE OR REPLACE FUNCTION private.ai_studio_eligible_task(t ai_studio_tasks, p_author uuid, p_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select t.assignee_id = p_author
     and (t.created_at at time zone 'Asia/Kolkata')::date <= p_date
     and (t.status not in ('COMPLETED', 'CANCELLED')
          or (t.status = 'COMPLETED' and (t.completed_at is null or (t.completed_at at time zone 'Asia/Kolkata')::date >= p_date))
          or (t.status = 'CANCELLED' and (t.cancelled_at is null or (t.cancelled_at at time zone 'Asia/Kolkata')::date >= p_date)))
$function$;

-- public.ai_studio_task_get(uuid): cancelled: no action is offered but restoring; its cancellation is shown; a cancelled subtask or prerequisite does not count
CREATE OR REPLACE FUNCTION public.ai_studio_task_get(p_task uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           'total', count(*) filter (where s.status <> 'CANCELLED'), 'done', count(*) filter (where s.status = 'COMPLETED'),
           'hidden', count(*) filter (where not private.ai_studio_on_task(s)))
    into v_subs
    from public.ai_studio_tasks s where s.parent_task_id = t.id;
  select jsonb_build_object(
           'items', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'direction', x.direction, 'task', private.ai_studio_task_brief(o))
                                       order by x.kind, x.created_at) filter (where private.ai_studio_on_task(o)), '[]'::jsonb),
           'hidden', count(*) filter (where not private.ai_studio_on_task(o)),
           'waitingOpen', count(*) filter (where x.kind = 'DEPENDS_ON' and x.direction = 'OUT' and o.status not in ('COMPLETED', 'CANCELLED')))
    into v_links
    from (select l.id, l.kind, 'OUT' direction, l.to_task other, l.created_at from public.ai_studio_task_links l where l.from_task = t.id
          union all
          select l.id, l.kind, 'IN', l.from_task, l.created_at from public.ai_studio_task_links l where l.to_task = t.id) x
    join public.ai_studio_tasks o on o.id = x.other;
  return private.ai_studio_task_cancel_view(t, private.ai_studio_task_row(t) || jsonb_build_object(
    'canUpdate', t.assignee_id = auth.uid() and t.status not in ('COMPLETED', 'CANCELLED'),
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
    'canKeepChecklist', t.status not in ('COMPLETED', 'CANCELLED') and (t.assignee_id = auth.uid() or private.ai_studio_can_edit_task(t)),
    'canWorkOn', private.ai_studio_can_work_on(t),
    'helperOnly', not v_sees,
    -- 20270414000500
    'parent', (select case when private.ai_studio_on_task(par) then private.ai_studio_task_brief(par) else jsonb_build_object('hidden', true) end
                 from public.ai_studio_tasks par where par.id = t.parent_task_id),
    'subtasks', v_subs,
    'links', v_links,
    'canLink', (t.assignee_id = auth.uid() and t.status not in ('COMPLETED', 'CANCELLED')) or private.ai_studio_can_edit_task(t),
    'canAddSubtask', t.parent_task_id is null and private.ai_studio_can_edit_task(t)));
end $function$;

-- public.ai_studio_tasks_page(text,uuid,text,uuid,integer,integer,text): cancelled tasks are left out of the lists unless asked for, and are never open or overdue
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

-- public.ai_studio_tasks_helping(): a cancelled task is listed after the open ones
CREATE OR REPLACE FUNCTION public.ai_studio_tasks_helping()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  return coalesce((
    with mine as (
      select x.task_id, jsonb_agg(x.role order by x.role) roles from public.ai_studio_task_people x where x.profile_id = auth.uid() group by x.task_id
    ), top as (
      select t, m.roles, row_number() over (order by (t.status in ('COMPLETED', 'CANCELLED')), t.due_date nulls last, t.created_at desc) n
        from mine m join public.ai_studio_tasks t on t.id = m.task_id
    )
    select jsonb_agg(private.ai_studio_task_row(top.t) || jsonb_build_object('myTaskRoles', top.roles) order by top.n) from top where top.n <= 100
  ), '[]'::jsonb);
end $function$;

-- public.ai_studio_task_link(uuid,text,text): the assignee of a cancelled task links nothing
CREATE OR REPLACE FUNCTION public.ai_studio_task_link(p_task uuid, p_other text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not ((private.ai_studio_can_edit_task(a) and private.ai_studio_can_edit_task(b)) or (a.assignee_id = v_me and a.status not in ('COMPLETED', 'CANCELLED'))) then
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
end $function$;

-- public.ai_studio_task_unlink(uuid): nor unlinks
CREATE OR REPLACE FUNCTION public.ai_studio_task_unlink(p_link uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not ((private.ai_studio_can_edit_task(a) and private.ai_studio_can_edit_task(b)) or (a.assignee_id = v_me and a.status not in ('COMPLETED', 'CANCELLED'))
          or (l.created_by = v_me and a.status not in ('COMPLETED', 'CANCELLED'))) then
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
end $function$;

-- public.ai_studio_blocker_resolve(uuid,text): a cancelled task is not open
CREATE OR REPLACE FUNCTION public.ai_studio_blocker_resolve(p_blocker uuid, p_resolution text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me uuid := auth.uid();
  v_res text := nullif(btrim(coalesce(p_resolution, '')), '');
  b public.ai_studio_task_blockers;
  t public.ai_studio_tasks;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into b from public.ai_studio_task_blockers where id = p_blocker for update;
  select * into t from public.ai_studio_tasks where id = b.task_id;
  if b.id is null or t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Blocker not found.' using errcode = 'P0001'; end if;
  if b.resolved_at is not null then
    -- already resolved (a double click, someone else at the same moment): the blocker as it is
    return private.ai_studio_blocker_json(b) || jsonb_build_object('duplicate', true);
  end if;
  -- the person who raised it, the assignee, the people who may edit the task (a completed task's open blocker can still be closed)
  if not (b.raised_by = v_me or t.assignee_id = v_me or (t.status not in ('COMPLETED', 'CANCELLED') and private.ai_studio_can_edit_task(t))
          or (t.status = 'COMPLETED' and private.ai_studio_role() in ('ADMIN', 'HEAD'))) then
    raise exception 'FORBIDDEN: The person who raised the blocker, the assignee or the Team Lead who gave the task resolve it.' using errcode = '42501';
  end if;
  if v_res is not null and length(v_res) > 1000 then raise exception 'VALIDATION_ERROR: The resolution can have at most 1000 characters.' using errcode = 'P0001'; end if;
  update public.ai_studio_task_blockers set resolved_at = now(), resolved_by = v_me, resolution = v_res where id = b.id returning * into b;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_name, 'BLOCKER', t.status, t.progress, v_res, jsonb_build_object('action', 'RESOLVED', 'blockerId', b.id, 'category', b.category));
  perform private.write_audit('AI_STUDIO_TASK_BLOCKER_RESOLVED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('blockerId', b.id, 'category', b.category, 'openFor', extract(epoch from (b.resolved_at - b.raised_at))::bigint));
  perform private.notify(r.id, 'AI_STUDIO_TASK_BLOCKER', format('Unblocked: %s', t.title),
    coalesce(format('%s: %s', v_name, left(v_res, 200)), format('%s resolved the blocker.', v_name)), 'ai_studio_task', t.id)
     from (select distinct x as id from unnest(array[t.assignee_id, b.raised_by]) x where x is not null) r;
  return private.ai_studio_blocker_json(b) || jsonb_build_object('duplicate', false);
end $function$;

-- public.ai_studio_report_context(): a cancelled task is not offered
CREATE OR REPLACE FUNCTION public.ai_studio_report_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_lead uuid := case when private.ai_studio_role() = 'MEMBER' then private.direct_lead_of(auth.uid()) end;
begin
  return jsonb_build_object(
    'role', v_role,
    'today', private.ai_studio_today(),
    'reviewer', case when v_lead is not null then (select l.full_name from public.profiles l where l.id = v_lead)
                     else (select string_agg(h.full_name, ', ' order by h.full_name) from public.profiles h where h.id in (select private.ai_studio_head_ids())) end,
    'hasReviewer', v_lead is not null or exists (select 1 from private.ai_studio_head_ids()),
    -- 'TEAM_LEAD': Team Member -> Team Lead -> Department Head; 'DIRECT': straight to the Department Head (a Team Lead's own report, or a Team Member with no Team Lead yet)
    'route', case when v_lead is not null then 'TEAM_LEAD' else 'DIRECT' end,
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name) order by pr.name)
                            from public.ai_studio_project_members m join public.ai_studio_projects pr on pr.id = m.project_id
                           where m.profile_id = v_me and pr.status <> 'ARCHIVED'), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'projectId', t.project_id, 'title', t.title, 'status', t.status) order by t.due_date nulls last, t.created_at desc)
                         from public.ai_studio_tasks t
                        where t.assignee_id = v_me and (t.status not in ('COMPLETED', 'CANCELLED') or t.completed_at > now() - interval '14 days')), '[]'::jsonb));
end $function$;

-- public.ai_studio_project_assign(uuid,uuid,boolean): a cancelled task does not keep someone on a project
CREATE OR REPLACE FUNCTION public.ai_studio_project_assign(p_project uuid, p_profile uuid, p_assign boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
  pr public.ai_studio_projects;
  t public.profiles;
  v_lead uuid;
begin
  select * into pr from public.ai_studio_projects where id = p_project;
  if pr.id is null then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  select * into t from public.profiles where id = p_profile;
  if t.id is null or t.status <> 'ACTIVE' or t.department_id is distinct from private.ai_studio_department() or t.role not in ('TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose an active Team Lead or Team Member of AI Studio.' using errcode = 'P0001';
  end if;
  if t.role = 'TEAM_HEAD' and v_role = 'LEAD' then
    raise exception 'FORBIDDEN: Only the Department Head can put a Team Lead on a project.' using errcode = '42501';
  end if;
  -- a Team Lead gives their own members only the projects they work on themselves
  if v_role = 'LEAD' and p_assign and not private.ai_studio_on_project(p_project, v_me) then
    raise exception 'FORBIDDEN: You can only give your Team Members the projects you are on.' using errcode = '42501';
  end if;
  if t.role = 'TEAM_MEMBER' then
    v_lead := private.direct_lead_of(t.id);
    if v_role = 'LEAD' and v_lead is distinct from v_me then
      raise exception 'FORBIDDEN: You can only assign your own Team Members.' using errcode = '42501';
    end if;
    -- the project and the Team Lead are independent: a Team Member can be on a project with no Team Lead (or one who is not on it)
  end if;
  if p_assign then
    if pr.status = 'ARCHIVED' then
      raise exception 'VALIDATION_ERROR: "%" is archived.', pr.name using errcode = 'P0001';
    end if;
    insert into public.ai_studio_project_members (project_id, profile_id, assigned_by) values (p_project, p_profile, v_me) on conflict do nothing;
    if found then
      perform private.write_audit('AI_STUDIO_PROJECT_ASSIGNED', 'ai_studio_project', p_project, t.department_id, t.team_id, jsonb_build_object('profile', t.id));
      perform private.notify(t.id, 'AI_STUDIO_PROJECT_ASSIGNED', format('You were added to %s', pr.name), 'Open Projects to see its tasks.', 'ai_studio_project', p_project);
    end if;
  else
    if exists (select 1 from public.ai_studio_tasks k where k.project_id = p_project and k.assignee_id = t.id and k.status not in ('COMPLETED', 'CANCELLED')) then
      raise exception 'CONFLICT: % still has open tasks in "%". Complete or move them first.', t.full_name, pr.name using errcode = 'P0001';
    end if;
    delete from public.ai_studio_project_members where project_id = p_project and profile_id = p_profile;
    if found then
      perform private.write_audit('AI_STUDIO_PROJECT_UNASSIGNED', 'ai_studio_project', p_project, t.department_id, t.team_id, jsonb_build_object('profile', t.id));
    end if;
  end if;
  return jsonb_build_object('projectId', p_project, 'profileId', p_profile, 'assigned', p_assign);
end $function$;

-- public.ai_studio_home(): cancelled tasks are not due, overdue or open
CREATE OR REPLACE FUNCTION public.ai_studio_home()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_dept uuid := private.ai_studio_department();
  v_today date := private.ai_studio_today();
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_next public.ai_studio_tasks;
  v_team uuid[];
  v_out jsonb;
begin
  -- the next task, by the rule above (the person's own open tasks only; the assignee index serves it)
  select t.* into v_next
    from public.ai_studio_tasks t
   where t.assignee_id = v_me and t.status in ('ASSIGNED', 'IN_PROGRESS')
   order by (t.due_date is not null and t.due_date < v_today) desc,
            (t.due_date = v_today) desc nulls last,
            case t.priority when 'URGENT' then 0 when 'HIGH' then 1 when 'MEDIUM' then 2 else 3 end,
            (t.status = 'IN_PROGRESS') desc,
            t.progress desc,
            t.due_date nulls last,
            t.created_at
   limit 1;

  v_out := jsonb_build_object(
    'role', v_role,
    'today', v_today,
    'nextUp', case when v_next.id is null then null else private.ai_studio_task_row(v_next) || jsonb_build_object('reason',
      case
        when v_next.due_date < v_today then
          case when v_today - v_next.due_date = 1 then 'Overdue by 1 day' else format('Overdue by %s days', v_today - v_next.due_date) end
        when v_next.due_date = v_today then 'Due today'
        when v_next.priority in ('URGENT', 'HIGH') then initcap(v_next.priority) || ' priority'
        when v_next.status = 'IN_PROGRESS' then format('In progress, %s%% done', v_next.progress)
        when v_next.due_date is not null then 'Due on ' || to_char(v_next.due_date, 'FMDD Mon')
        else 'Next in your list' end) end,
    'counts', (select jsonb_build_object(
                 'dueToday', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date = v_today),
                 'overdue', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today),
                 'onHold', count(*) filter (where t.status = 'ON_HOLD'),
                 'inProgress', count(*) filter (where t.status = 'IN_PROGRESS'),
                 'notStarted', count(*) filter (where t.status = 'ASSIGNED'),
                 'completedThisWeek', count(*) filter (where t.status = 'COMPLETED' and (t.completed_at at time zone 'Asia/Kolkata')::date >= v_week))
                 from public.ai_studio_tasks t where t.assignee_id = v_me),
    'lists', jsonb_build_object(
      'overdue', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.due_date, x.created_at)
                             from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today
                                    order by t.due_date, t.created_at limit 5) x), '[]'::jsonb),
      'dueToday', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.created_at)
                              from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date = v_today
                                     order by t.created_at limit 5) x), '[]'::jsonb),
      'onHold', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.updated_at desc)
                            from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status = 'ON_HOLD'
                                   order by t.updated_at desc limit 5) x), '[]'::jsonb)),
    'dailyReport', jsonb_build_object(
      'todayStatus', (select r.status from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = v_today order by r.updated_at desc limit 1),
      'returned', (select count(*) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH')),
      'lastSubmittedDate', (select max(r.report_date) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status <> 'DRAFT')),
    'tickets', (select jsonb_build_object('open', count(*) filter (where private.dev_bug_open(b.status)), 'needsMyAnswer', count(*) filter (where b.status = 'NEEDS_INFO'))
                  from public.dev_bugs b where b.reporter_id = v_me));

  if v_role = 'LEAD' then
    -- the Team Lead's own Team Members first (a few AI Studio profiles), then their tasks through the assignee index: no per-task function call
    select coalesce(array_agg(p.id), '{}') into v_team from public.profiles p
     where p.department_id = v_dept and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and private.direct_lead_of(p.id) = v_me;
    v_out := v_out || jsonb_build_object('team', jsonb_build_object(
      'members', cardinality(v_team),
      'overdue', (select count(*) from public.ai_studio_tasks t where t.assignee_id = any (v_team) and t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < v_today),
      'onHold', (select count(*) from public.ai_studio_tasks t where t.assignee_id = any (v_team) and t.status = 'ON_HOLD'),
      'reportsToReview', (select count(*) from public.ai_studio_daily_reports r where r.status = 'PENDING_TL_APPROVAL' and private.ai_studio_report_lead(r) = v_me),
      'lastWeekStart', v_week - 7,
      'lastWeekStatus', (select w.status from public.ai_studio_weekly_reports w where w.lead_id = v_me and w.week_start = v_week - 7)));
  end if;
  return v_out;
end $function$;

-- public.ai_studio_overview(): cancelled tasks are left out of every count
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

-- public.ai_studio_projects_list(): cancelled tasks are left out of a project's counts
CREATE OR REPLACE FUNCTION public.ai_studio_projects_list()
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

-- public.ai_studio_people(): nor of a person's open tasks
CREATE OR REPLACE FUNCTION public.ai_studio_people()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
begin
  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by (x."role" = 'DEPARTMENT_HEAD') desc, (x."role" = 'TEAM_HEAD') desc, x."fullName")
      from (
        select p.id, p.full_name as "fullName", p.email, p.created_at as "createdAt",
               (select e.joining_date from public.employee_personal_details e where e.profile_id = p.id) as "joiningDate", p.role::text as "role", p."position", p.status::text as "status",
               case when p.role = 'TEAM_MEMBER' then private.direct_lead_of(p.id) end as "leadId",
               (select l.full_name from public.profiles l where l.id = case when p.role = 'TEAM_MEMBER' then private.direct_lead_of(p.id) end) as "leadName",
               coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name) order by pr.name)
                           from public.ai_studio_project_members m join public.ai_studio_projects pr on pr.id = m.project_id where m.profile_id = p.id), '[]'::jsonb) as "projects",
               (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status not in ('COMPLETED', 'CANCELLED')) as "openTasks",
               (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status = 'COMPLETED') as "completedTasks"
          from public.profiles p
         where p.department_id = private.ai_studio_department() and p.status in ('ACTIVE', 'SUSPENDED')
           and (v_role in ('ADMIN', 'HEAD') or p.id = v_me or (p.role = 'TEAM_MEMBER' and private.direct_lead_of(p.id) = v_me))
      ) x), '[]'::jsonb);
end $function$;

-- public.ai_studio_deadlines(): nor of a project's open tasks
CREATE OR REPLACE FUNCTION public.ai_studio_deadlines()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
begin
  return jsonb_build_object(
    'serverNow', now(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'projectId', pr.id, 'name', pr.name, 'status', pr.status, 'deadlineAt', pr.deadline_at,
               'mine', exists (select 1 from public.ai_studio_project_members m where m.project_id = pr.id and m.profile_id = v_me),
               'openTasks', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.status not in ('COMPLETED', 'CANCELLED') and private.ai_studio_can_see_task(t)),
               'myOpenTasks', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.assignee_id = v_me and t.status not in ('COMPLETED', 'CANCELLED')))
             order by pr.deadline_at, pr.name)
        from public.ai_studio_projects pr
       where pr.deadline_at is not null and pr.status in ('ACTIVE', 'ON_HOLD')
         and (v_role in ('ADMIN', 'HEAD')
              or exists (select 1 from public.ai_studio_project_members m where m.project_id = pr.id and m.profile_id = v_me))), '[]'::jsonb));
end $function$;

-- public.ai_studio_capacity(jsonb): nor of the people with open work
CREATE OR REPLACE FUNCTION public.ai_studio_capacity(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_p jsonb := coalesce(p, '{}'::jsonb);
  v_today date := private.ai_studio_today();
  v_from date;
  v_to date;
  v_hours numeric;
begin
  if jsonb_typeof(v_p) <> 'object' then raise exception 'VALIDATION_ERROR: The window is malformed.' using errcode = 'P0001'; end if;
  begin
    v_from := coalesce(nullif(v_p->>'from', '')::date, v_today);
    v_to := coalesce(nullif(v_p->>'to', '')::date, v_from + 13);
  exception when others then
    raise exception 'VALIDATION_ERROR: Give the window as two dates (YYYY-MM-DD).' using errcode = 'P0001';
  end;
  if v_to < v_from then raise exception 'VALIDATION_ERROR: The window ends on or after its start.' using errcode = 'P0001'; end if;
  if v_to - v_from > 62 then raise exception 'VALIDATION_ERROR: The window is at most 9 weeks.' using errcode = 'P0001'; end if;
  select s.hours_per_day into v_hours from public.ai_studio_workload_settings s where s.id;
  v_hours := coalesce(v_hours, 7);

  return jsonb_build_object(
    'from', v_from, 'to', v_to, 'hoursPerDay', v_hours, 'canEditSettings', v_role = 'ADMIN',
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.full_name, 'role', q.role, 'self', q.id = v_me,
                                          'team', case when q.role = 'TEAM_MEMBER' then private.ai_studio_team_label(private.direct_lead_of(q.id)) end)
                       || private.ai_studio_capacity_person(q.id, v_from, v_to, v_hours)
                       order by q.id <> v_me, q.role = 'TEAM_MEMBER', q.full_name)
        from public.profiles q
       where q.status = 'ACTIVE'
         and (q.id = v_me
              or (v_role in ('ADMIN', 'HEAD') and q.department_id = private.ai_studio_department() and q.role in ('TEAM_HEAD', 'TEAM_MEMBER'))
              -- a Team Lead's members (private.direct_lead_of for AI Studio, written out: no function call per profile)
              or (v_role = 'LEAD' and q.role = 'TEAM_MEMBER' and q.department_id = private.ai_studio_department() and q.manager_id = v_me
                  and q.team_id is not null and q.team_id is not distinct from (select l.team_id from public.profiles l where l.id = v_me and l.role = 'TEAM_HEAD')))
         -- the Managing Director and the Department Head are not developers: listed only when they have open tasks of their own
         and (q.role in ('TEAM_HEAD', 'TEAM_MEMBER')
              or exists (select 1 from public.ai_studio_tasks t where t.assignee_id = q.id and t.status not in ('COMPLETED', 'CANCELLED')))), '[]'::jsonb));
end $function$;

-- private.ai_studio_workload(uuid): nor of a person's workload
CREATE OR REPLACE FUNCTION private.ai_studio_workload(p_profile uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'active', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED')),
    'highPriority', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.priority in ('HIGH', 'URGENT')),
    'dueToday', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date = private.ai_studio_today()),
    'overdue', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date < private.ai_studio_today()),
    'crossTeam', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.assignment_type = 'CROSS_TEAM'))
    from public.ai_studio_tasks t where t.assignee_id = p_profile
$function$;

-- private.ai_studio_weekly_stats(uuid,date): nor of the weekly figures (an approved weekly report keeps its own)
CREATE OR REPLACE FUNCTION private.ai_studio_weekly_stats(p_lead uuid, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tz constant text := 'Asia/Kolkata';
  v_end date := p_start + 6;
  v_members jsonb;
  v_projects jsonb;
begin
  with team as (
    select m.id, m.full_name from public.profiles m
     where m.status = 'ACTIVE' and m.role = 'TEAM_MEMBER' and private.direct_lead_of(m.id) = p_lead
  ), people as (select id, full_name, false as is_lead from team union all select l.id, l.full_name, true from public.profiles l where l.id = p_lead)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.full_name, 'isLead', p.is_lead,
           'reportsSubmitted', (select count(*) from public.ai_studio_daily_reports r where r.author_id = p.id and r.status <> 'DRAFT' and r.report_date between p_start and v_end),
           'reportsApproved', (select count(*) from public.ai_studio_daily_reports r where r.author_id = p.id and r.report_date between p_start and v_end
                                 and private.perf2_ai_report_state(r) = 'APPROVED'),
           'tasksCompleted', (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status = 'COMPLETED'
                                and (t.completed_at at time zone v_tz)::date between p_start and v_end),
           'tasksPending', (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status not in ('COMPLETED', 'CANCELLED')
                              and (t.created_at at time zone v_tz)::date <= v_end),
           'tasksOverdue', (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status not in ('COMPLETED', 'CANCELLED')
                              and t.due_date is not null and t.due_date <= v_end and t.due_date < private.ai_studio_today()))
         order by p.is_lead desc, p.full_name), '[]'::jsonb)
    into v_members from people p;

  select coalesce(jsonb_agg(jsonb_build_object('id', x.project_id, 'name', x.name, 'tasksCompleted', x.done, 'tasksPending', x.open, 'people', x.people) order by x.name), '[]'::jsonb)
    into v_projects
    from (select t.project_id, pr.name,
                 count(*) filter (where t.status = 'COMPLETED' and (t.completed_at at time zone v_tz)::date between p_start and v_end) as done,
                 count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and (t.created_at at time zone v_tz)::date <= v_end) as open,
                 count(distinct t.assignee_id) as people
            from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id
           where (t.assignee_id = p_lead or private.direct_lead_of(t.assignee_id) = p_lead)
             and ((t.status = 'COMPLETED' and (t.completed_at at time zone v_tz)::date between p_start and v_end)
                  or (t.status not in ('COMPLETED', 'CANCELLED') and (t.created_at at time zone v_tz)::date <= v_end))
           group by t.project_id, pr.name) x;

  return jsonb_build_object(
    'weekStart', p_start, 'weekEnd', v_end, 'team', private.ai_studio_team_label(p_lead), 'members', v_members, 'projects', v_projects,
    'totals', jsonb_build_object(
      'members', (select count(*) from jsonb_array_elements(v_members) m where not (m ->> 'isLead')::boolean),
      'reportsSubmitted', (select coalesce(sum((m ->> 'reportsSubmitted')::int), 0) from jsonb_array_elements(v_members) m),
      'reportsApproved', (select coalesce(sum((m ->> 'reportsApproved')::int), 0) from jsonb_array_elements(v_members) m),
      'tasksCompleted', (select coalesce(sum((m ->> 'tasksCompleted')::int), 0) from jsonb_array_elements(v_members) m),
      'tasksPending', (select coalesce(sum((m ->> 'tasksPending')::int), 0) from jsonb_array_elements(v_members) m),
      'projects', jsonb_array_length(v_projects)));
end $function$;

-- private.perf2_member_ai(uuid,date,date,date): a cancelled task is not counted
CREATE OR REPLACE FUNCTION private.perf2_member_ai(p_member uuid, p_start date, p_end date, p_today date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tz constant text := 'Asia/Kolkata';
  k record;
  g record;
  v_expected integer;
  v_parts jsonb;
  v_consistency numeric;
  v_approval numeric;
  v_progress numeric;
  c record;
begin
  select count(*)::int as total,
         count(*) filter (where t.status = 'COMPLETED')::int as completed,
         count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and not (t.due_date is not null and t.due_date < p_today))::int as pending,
         count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date is not null and t.due_date < p_today)::int as overdue,
         count(*) filter (where t.status = 'COMPLETED' and t.completed_at is not null and t.due_date is not null and (t.completed_at at time zone v_tz)::date <= t.due_date)::int as on_time,
         count(*) filter (where t.status = 'COMPLETED' and t.completed_at is not null and t.due_date is not null and (t.completed_at at time zone v_tz)::date > t.due_date)::int as late,
         avg(case when t.status = 'COMPLETED' then 100 else t.progress end) as avg_progress,
         count(*) filter (where t.assignment_type = 'CROSS_TEAM')::int as cross_team,
         count(distinct t.project_id)::int as projects
    into k
    from public.ai_studio_tasks t
   where t.assignee_id = p_member and t.status <> 'CANCELLED' and coalesce(t.due_date, (t.created_at at time zone v_tz)::date) between p_start and p_end;

  select count(*)::int as submitted, count(*) filter (where s = 'APPROVED')::int as approved,
         count(*) filter (where s = 'RETURNED')::int as returned, count(*) filter (where s = 'PENDING')::int as pending,
         count(distinct d) filter (where s = 'APPROVED')::int as approved_days
    into g
    from (select private.perf2_ai_report_state(r) as s, r.report_date as d from public.ai_studio_daily_reports r
           where r.author_id = p_member and r.status <> 'DRAFT' and r.report_date between p_start and p_end) x;

  -- the person's submitted daily reports in the period that name a blocker
  select count(*) filter (where nullif(btrim(coalesce(r.blockers, '')), '') is not null)::int as blockers
    into c from public.ai_studio_daily_reports r
   where r.author_id = p_member and r.status <> 'DRAFT' and r.report_date between p_start and p_end;

  -- the working days (not Sunday, not after today) on which the person had an AI Studio task open
  select count(*)::int into v_expected
    from generate_series(p_start::timestamp, least(p_end, p_today)::timestamp, interval '1 day') d(day)
   where extract(dow from d.day) <> 0 and exists (
     select 1 from public.ai_studio_tasks t where t.assignee_id = p_member and (t.created_at at time zone v_tz)::date <= d.day::date
        and (t.status not in ('COMPLETED', 'CANCELLED') or (t.completed_at at time zone v_tz)::date >= d.day::date));
  v_consistency := case when v_expected > 0 then least(100, private.perf2_pct(g.approved_days, v_expected)) end;
  v_approval := private.perf2_pct(g.approved, g.approved + g.returned);
  v_progress := case when k.total > 0 then round(k.avg_progress, 1) end;

  v_parts := jsonb_build_array(
    jsonb_build_object('key', 'completion', 'label', 'Task completion', 'weight', 35, 'value', private.perf2_pct(k.completed, k.total)),
    jsonb_build_object('key', 'progress', 'label', 'Task progress', 'weight', 15, 'value', v_progress),
    jsonb_build_object('key', 'onTime', 'label', 'On-time completion', 'weight', 20, 'value', private.perf2_pct(k.on_time, k.on_time + k.late)),
    jsonb_build_object('key', 'reportApproval', 'label', 'Daily reports approved', 'weight', 15, 'value', v_approval),
    jsonb_build_object('key', 'consistency', 'label', 'Reporting consistency', 'weight', 15, 'value', v_consistency));
  return jsonb_build_object(
    'tasks', jsonb_build_object('total', k.total, 'completed', k.completed, 'pending', k.pending, 'overdue', k.overdue, 'onTime', k.on_time, 'late', k.late, 'crossTeam', k.cross_team),
    'contribution', jsonb_build_object('projects', k.projects, 'crossTeamTasks', k.cross_team, 'blockers', c.blockers),
    'completionPct', private.perf2_pct(k.completed, k.total), 'onTimePct', private.perf2_pct(k.on_time, k.on_time + k.late), 'progressPct', v_progress,
    'reports', jsonb_build_object('submitted', g.submitted, 'approved', g.approved, 'returned', g.returned, 'pending', g.pending,
        'approvalPct', v_approval, 'expectedDays', v_expected, 'approvedDays', g.approved_days, 'consistencyPct', v_consistency),
    'parts', v_parts, 'score', private.perf2_score(v_parts));
end $function$;

-- private.perf2_lead_ai(uuid,date,date,date,jsonb): nor for a Team Lead
CREATE OR REPLACE FUNCTION private.perf2_lead_ai(p_lead uuid, p_start date, p_end date, p_today date, p_members jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tz constant text := 'Asia/Kolkata';
  own record;
  mg record;
  rv record;
  tm record;
  v_parts jsonb;
begin
  select count(*)::int as total, count(*) filter (where t.status = 'COMPLETED')::int as completed,
         count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date is not null and t.due_date < p_today)::int as overdue
    into own from public.ai_studio_tasks t
   where t.assignee_id = p_lead and t.status <> 'CANCELLED' and coalesce(t.due_date, (t.created_at at time zone v_tz)::date) between p_start and p_end;

  select count(*)::int as assigned, count(*) filter (where t.assignment_type = 'CROSS_TEAM')::int as cross_team into mg from public.ai_studio_tasks t
   where t.assigned_by = p_lead and t.assignee_id <> p_lead and t.status <> 'CANCELLED' and (t.created_at at time zone v_tz)::date between p_start and p_end;

  -- the reports of the members this lead reviews (the report's Team Lead)
  select count(*)::int as submitted, count(*) filter (where s = 'APPROVED')::int as approved, count(*) filter (where s = 'RETURNED')::int as returned,
         count(*) filter (where s = 'PENDING')::int as pending,
         count(*) filter (where s = 'PENDING' and submitted_at < now() - interval '1 day')::int as waiting,
         round(avg(extract(epoch from tl_reviewed_at - submitted_at) / 3600) filter (where tl_reviewed_at is not null)::numeric, 1) as avg_hours
    into rv
    from (select private.perf2_ai_report_state(r) as s, r.submitted_at, r.tl_reviewed_at from public.ai_studio_daily_reports r
           where r.author_role = 'MEMBER' and r.status <> 'DRAFT' and r.report_date between p_start and p_end and private.ai_studio_report_lead(r) = p_lead) x;

  select coalesce(sum((m ->> 'total')::int), 0)::int as total, coalesce(sum((m ->> 'completed')::int), 0)::int as completed,
         coalesce(sum((m ->> 'pending')::int), 0)::int as pending, coalesce(sum((m ->> 'overdue')::int), 0)::int as overdue,
         coalesce(sum((m ->> 'onTime')::int), 0)::int as on_time, coalesce(sum((m ->> 'late')::int), 0)::int as late,
         count(*)::int as members, round(avg((m ->> 'progress')::numeric) filter (where m ->> 'progress' is not null), 1) as progress
    into tm from (select (x -> 'tasks') || jsonb_build_object('progress', x -> 'progressPct') as m from jsonb_array_elements(p_members) x) q;

  v_parts := jsonb_build_array(
    jsonb_build_object('key', 'ownCompletion', 'label', 'Own task completion', 'weight', 20, 'value', private.perf2_pct(own.completed, own.total)),
    jsonb_build_object('key', 'teamCompletion', 'label', 'Team task completion', 'weight', 25, 'value', private.perf2_pct(tm.completed, tm.total)),
    jsonb_build_object('key', 'teamOnTime', 'label', 'Team on-time completion', 'weight', 15, 'value', private.perf2_pct(tm.on_time, tm.on_time + tm.late)),
    jsonb_build_object('key', 'reviews', 'label', 'Daily reports reviewed', 'weight', 25, 'value', private.perf2_pct(rv.approved + rv.returned, rv.approved + rv.returned + rv.waiting)));
  return jsonb_build_object(
    'own', jsonb_build_object('total', own.total, 'completed', own.completed, 'overdue', own.overdue, 'completionPct', private.perf2_pct(own.completed, own.total)),
    'team', jsonb_build_object('members', tm.members, 'total', tm.total, 'completed', tm.completed, 'pending', tm.pending, 'overdue', tm.overdue,
        'onTime', tm.on_time, 'late', tm.late, 'completionPct', private.perf2_pct(tm.completed, tm.total),
        'onTimePct', private.perf2_pct(tm.on_time, tm.on_time + tm.late), 'progressPct', tm.progress),
    'reports', jsonb_build_object('submitted', rv.submitted, 'approved', rv.approved, 'returned', rv.returned, 'pending', rv.pending, 'waitingOverOneDay', rv.waiting,
        'reviewedPct', private.perf2_pct(rv.approved + rv.returned, rv.submitted), 'avgReviewHours', rv.avg_hours),
    'management', jsonb_build_object('tasksAssignedToTeam', mg.assigned, 'crossTeamGiven', mg.cross_team, 'tasksReceived', own.total, 'handedDown', 0, 'handledOrDelegated', own.total, 'delegationPct', null),
    'parts', v_parts, 'score', private.perf2_score(v_parts));
end $function$;

-- public.performance_overview(date,date,uuid): AI Studio's summary leaves out cancelled tasks (the other departments are unchanged)
CREATE OR REPLACE FUNCTION public.performance_overview(p_start date, p_end date, p_department uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  v_today date := private.perf2_today();
  v_dept uuid;
  v_dept_name text;
  lead public.profiles;
  m public.profiles;
  v_people jsonb;
  v_members jsonb;
  v_member_metrics jsonb;
  v_leads jsonb := '[]'::jsonb;
  v_unled jsonb := '[]'::jsonb;
  v_summary jsonb;
  v_lead_json jsonb;
  v_me jsonb;
  v_ai boolean;
begin
  select * into me from public.profiles where id = private.my_id();
  if me.id is null or me.role not in ('TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Performance is not available for your role.' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 366 then
    raise exception 'VALIDATION_ERROR: Choose a period of at most one year.' using errcode = 'P0001';
  end if;

  if me.role = 'TEAM_MEMBER' then
    -- every department (20270213000100): performance is the Team Lead's; the member reports on their tasks and sees nothing of their performance
    if private.perf2_strict(me.department_id) then
      raise exception 'FORBIDDEN: Performance Management is for Team Leads and Department Heads. Submit your daily reports on your assigned tasks; your Team Lead reviews them.' using errcode = '42501';
    end if;
    return jsonb_build_object('role', 'TEAM_MEMBER', 'periodStart', p_start, 'periodEnd', p_end, 'today', v_today,
                              'me', private.perf2_person(me, p_start, p_end, v_today));
  end if;

  if me.role = 'TEAM_HEAD' then
    v_members := '[]'::jsonb; v_member_metrics := '[]'::jsonb;
    for m in select * from private.perf2_members_of(me.id) order by full_name loop
      v_people := private.perf2_person(m, p_start, p_end, v_today);
      v_members := v_members || jsonb_build_array(v_people);
      v_member_metrics := v_member_metrics || jsonb_build_array(v_people -> 'metrics');
    end loop;
    v_me := private.perf2_person(me, p_start, p_end, v_today, v_member_metrics);
    return jsonb_build_object('role', 'TEAM_HEAD', 'periodStart', p_start, 'periodEnd', p_end, 'today', v_today, 'me', v_me, 'members', v_members,
      -- AI Studio: its own daily reports waiting at the Team Lead's step
      'pendingReports', case when private.perf2_is_ai_studio(me.department_id)
                             then (select count(*) from public.ai_studio_daily_reports r where r.status in ('SUBMITTED', 'PENDING_TL_APPROVAL') and private.ai_studio_report_lead(r) = me.id)
                             else (select count(*) from public.task_daily_reports r where r.status = 'PENDING' and private.direct_lead_of(r.author_id) = me.id) end,
      'source', case when private.perf2_is_ai_studio(me.department_id) then 'AI_STUDIO' else 'TASKS' end,
      'pendingRecords', (select count(*) from jsonb_array_elements(v_members) x where x #>> '{record,status}' = 'PENDING'),
      -- every department: the Team Lead evaluates their members
      'leadDecidesMembers', true);
  end if;

  -- Department Head (own department) or Super Admin (the department asked for)
  if me.role = 'SUPER_ADMIN' then
    if p_department is null then
      raise exception 'VALIDATION_ERROR: Choose a department.' using errcode = 'P0001';
    end if;
    v_dept := p_department;
  else
    v_dept := me.department_id;
  end if;
  select name into v_dept_name from public.departments where id = v_dept;
  if v_dept_name is null then
    raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0001';
  end if;

  for lead in select * from public.profiles l where l.department_id = v_dept and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE'
                 and (me.role = 'SUPER_ADMIN' or private.head_covers(me.id, l.department_id, l.team_id)) order by l.full_name loop
    v_members := '[]'::jsonb; v_member_metrics := '[]'::jsonb;
    for m in select * from private.perf2_members_of(lead.id) order by full_name loop
      v_people := private.perf2_person(m, p_start, p_end, v_today);
      v_members := v_members || jsonb_build_array(v_people);
      v_member_metrics := v_member_metrics || jsonb_build_array(v_people -> 'metrics');
    end loop;
    v_lead_json := private.perf2_person(lead, p_start, p_end, v_today, v_member_metrics);
    v_leads := v_leads || jsonb_build_array(v_lead_json || jsonb_build_object('members', v_members));
  end loop;
  -- members nobody leads (a Department Head covers them directly)
  for m in select * from public.profiles x where x.department_id = v_dept and x.role = 'TEAM_MEMBER' and x.status = 'ACTIVE' and private.direct_lead_of(x.id) is null
              and (me.role = 'SUPER_ADMIN' or private.head_covers(me.id, x.department_id, x.team_id)) order by x.full_name loop
    v_unled := v_unled || jsonb_build_array(private.perf2_person(m, p_start, p_end, v_today));
  end loop;

  v_ai := private.perf2_is_ai_studio(v_dept);
  -- the department, every task counted once (a task a Team Lead split is counted through the parts); AI Studio: its own tasks
  if v_ai then
    select jsonb_build_object(
        'total', count(*), 'completed', count(*) filter (where t.status = 'COMPLETED'),
        'pending', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and not (t.due_date is not null and t.due_date < v_today)),
        'overdue', count(*) filter (where t.status not in ('COMPLETED', 'CANCELLED') and t.due_date is not null and t.due_date < v_today),
        'completionPct', private.perf2_pct(count(*) filter (where t.status = 'COMPLETED'), count(*)))
      into v_summary
      from public.ai_studio_tasks t join public.profiles a on a.id = t.assignee_id and a.department_id = v_dept
     where t.status <> 'CANCELLED' and coalesce(t.due_date, (t.created_at at time zone 'Asia/Kolkata')::date) between p_start and p_end;
  else
  select jsonb_build_object(
      'total', count(*), 'completed', count(*) filter (where t.status = 'COMPLETED'),
      'pending', count(*) filter (where t.status <> 'COMPLETED' and not (t.due_date is not null and t.due_date < v_today)),
      'overdue', count(*) filter (where t.status <> 'COMPLETED' and t.due_date is not null and t.due_date < v_today),
      'completionPct', private.perf2_pct(count(*) filter (where t.status = 'COMPLETED'), count(*)))
    into v_summary
    from public.work_tasks t
   where t.department_id = v_dept and not exists (select 1 from public.work_tasks c where c.parent_id = t.id)
     and coalesce(t.due_date, (t.created_at at time zone 'Asia/Kolkata')::date) between p_start and p_end
     and (me.role = 'SUPER_ADMIN' or private.head_covers(me.id, t.department_id, t.team_id));
  end if;

  return jsonb_build_object('role', me.role, 'periodStart', p_start, 'periodEnd', p_end, 'today', v_today,
    'department', jsonb_build_object('id', v_dept, 'name', v_dept_name),
    'tasks', v_summary,
    'reports', case when v_ai then
                 (select jsonb_build_object('submitted', count(*), 'approved', count(*) filter (where private.perf2_ai_report_state(r) = 'APPROVED'),
                    'returned', count(*) filter (where private.perf2_ai_report_state(r) = 'RETURNED'), 'pending', count(*) filter (where private.perf2_ai_report_state(r) = 'PENDING'),
                    'approvedPct', private.perf2_pct(count(*) filter (where private.perf2_ai_report_state(r) = 'APPROVED'), count(*)))
                   from public.ai_studio_daily_reports r join public.profiles a on a.id = r.author_id and a.department_id = v_dept
                  where r.status <> 'DRAFT' and r.report_date between p_start and p_end)
               else
                 (select jsonb_build_object('submitted', count(*), 'approved', count(*) filter (where r.status = 'APPROVED'),
                    'returned', count(*) filter (where r.status = 'RETURNED'), 'pending', count(*) filter (where r.status = 'PENDING'),
                    'approvedPct', private.perf2_pct(count(*) filter (where r.status = 'APPROVED'), count(*)))
                   from public.task_daily_reports r where r.department_id = v_dept and r.report_date between p_start and p_end
                    and private.tdr_can_view(r.author_id, r.department_id, r.team_id)) end,
    'source', case when v_ai then 'AI_STUDIO' else 'TASKS' end,
    'leads', v_leads, 'unassignedMembers', v_unled,
    'pendingRecords', (select count(*) from jsonb_array_elements(v_leads) x where x #>> '{record,status}' = 'PENDING'),
    -- members WITHOUT a Team Lead: they wait for one (International / Reseller) or the Department Head decides them (every other department)
    'leadDecidesMembers', private.dept_is_unified(v_dept));
end $function$;

-- public.performance_member_work(uuid,date,date): AI Studio's task list leaves out cancelled tasks (the other departments are unchanged)
CREATE OR REPLACE FUNCTION public.performance_member_work(p_subject uuid, p_start date, p_end date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.profiles;
  v_today date := private.perf2_today();
begin
  if private.my_id() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 366 then
    raise exception 'VALIDATION_ERROR: Choose a period of at most one year.' using errcode = 'P0001';
  end if;
  select * into s from public.profiles where id = p_subject;
  -- the person themselves is refused too (a member has no performance; a Team Lead reads their own in the overview)
  if s.id is null or s.id = auth.uid() or s.role not in ('TEAM_MEMBER', 'TEAM_HEAD')
     or not private.perf2_can_view(s.id, s.role::text, s.department_id, s.team_id) then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  -- AI Studio: its own tasks and daily reports (the report's state as performance counts it: Pending / Approved / Returned)
  if private.perf2_is_ai_studio(s.department_id) then
    return jsonb_build_object('id', s.id, 'name', s.full_name, 'role', s.role, 'periodStart', p_start, 'periodEnd', p_end, 'source', 'AI_STUDIO',
      'tasks', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', t.id, 'title', t.title, 'status', t.status, 'priority', t.priority, 'dueDate', t.due_date, 'progress', t.progress,
                 'assignedAt', t.created_at, 'completedAt', t.completed_at, 'project', (select p.name from public.ai_studio_projects p where p.id = t.project_id),
                 'overdue', t.status not in ('COMPLETED', 'CANCELLED') and t.due_date is not null and t.due_date < v_today,
                 'onTime', case when t.status = 'COMPLETED' and t.completed_at is not null and t.due_date is not null
                                then (t.completed_at at time zone 'Asia/Kolkata')::date <= t.due_date end,
                 'assignmentType', t.assignment_type,
                 -- the reports that cover the task: an older one-task report (task_id) or a consolidated one that picked it (ai_studio_report_tasks)
                 'reports', (select count(*) from public.ai_studio_daily_reports x where x.status <> 'DRAFT' and x.report_date between p_start and p_end
                               and (x.task_id = t.id or exists (select 1 from public.ai_studio_report_tasks rt where rt.report_id = x.id and rt.task_id = t.id))),
                 'pendingReports', (select count(*) from public.ai_studio_daily_reports x where x.status <> 'DRAFT' and x.report_date between p_start and p_end
                                      and (x.task_id = t.id or exists (select 1 from public.ai_studio_report_tasks rt where rt.report_id = x.id and rt.task_id = t.id))
                                      and private.perf2_ai_report_state(x) = 'PENDING'),
                 'lastReport', (select jsonb_build_object('id', x.id, 'reportDate', x.report_date, 'progress', t.progress, 'status', private.perf2_ai_report_state(x))
                                  from public.ai_studio_daily_reports x where x.status <> 'DRAFT'
                                   and (x.task_id = t.id or exists (select 1 from public.ai_studio_report_tasks rt where rt.report_id = x.id and rt.task_id = t.id))
                                 order by x.report_date desc, x.updated_at desc limit 1))
               order by (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
          from (select w.* from public.ai_studio_tasks w
                 where w.assignee_id = s.id and w.status <> 'CANCELLED' and coalesce(w.due_date, (w.created_at at time zone 'Asia/Kolkata')::date) between p_start and p_end
                 order by w.due_date nulls last, w.created_at desc limit 300) t), '[]'::jsonb));
  end if;
  return jsonb_build_object('id', s.id, 'name', s.full_name, 'role', s.role, 'periodStart', p_start, 'periodEnd', p_end, 'source', 'TASKS',
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'title', t.title, 'status', t.status, 'priority', t.priority, 'dueDate', t.due_date, 'progress', t.progress,
               'assignedAt', t.created_at, 'completedAt', t.completed_at,
               'overdue', t.status <> 'COMPLETED' and t.due_date is not null and t.due_date < v_today,
               'onTime', case when t.status = 'COMPLETED' and t.completed_at is not null and t.due_date is not null
                              then (t.completed_at at time zone 'Asia/Kolkata')::date <= t.due_date end,
               'reports', (select count(*) from public.task_daily_reports x where x.task_id = t.id and x.report_date between p_start and p_end),
               'pendingReports', (select count(*) from public.task_daily_reports x where x.task_id = t.id and x.status = 'PENDING' and x.report_date between p_start and p_end),
               'lastReport', (select jsonb_build_object('id', x.id, 'reportDate', x.report_date, 'progress', x.progress, 'status', x.status)
                                from public.task_daily_reports x where x.task_id = t.id order by x.report_date desc, x.submitted_at desc limit 1))
             order by (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
        from (select w.* from public.work_tasks w
               where w.assignee_id = s.id and coalesce(w.due_date, (w.created_at at time zone 'Asia/Kolkata')::date) between p_start and p_end
               order by w.due_date nulls last, w.created_at desc limit 300) t), '[]'::jsonb));
end $function$;

-- private.tg_ai_studio_dependency_done(): a cancelled task is not told its prerequisite is done
CREATE OR REPLACE FUNCTION private.tg_ai_studio_dependency_done()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED' then
    perform private.notify(d.assignee_id, 'AI_STUDIO_TASK_DEPENDENCY_DONE', format('Ready: %s', d.title),
      format('%s, which it waits for, is completed.', coalesce(new.task_key, new.title)), 'ai_studio_task', d.id,
      jsonb_build_object('doneTaskId', new.id))
      from public.ai_studio_task_links l
      join public.ai_studio_tasks d on d.id = l.from_task
     where l.to_task = new.id and l.kind = 'DEPENDS_ON' and d.status not in ('COMPLETED', 'CANCELLED')
       and not exists (select 1 from public.notifications n
                        where n.recipient_id = d.assignee_id and n.type = 'AI_STUDIO_TASK_DEPENDENCY_DONE' and n.entity_id = d.id
                          and n.data ->> 'doneTaskId' = new.id::text);
  end if;
  return null;
end $function$;

-- private.tg_ai_studio_tickets_done(): a cancelled task does not keep a ticket waiting
CREATE OR REPLACE FUNCTION private.tg_ai_studio_tickets_done()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  b public.dev_bugs;
  d record;
begin
  for b in select x.* from public.dev_bugs x join public.dev_bug_task_links l on l.bug_id = x.id
            where l.task_id = new.id and private.dev_bug_open(x.status)
              and not exists (select 1 from public.dev_bug_task_links l2 join public.ai_studio_tasks t2 on t2.id = l2.task_id
                               where l2.bug_id = x.id and t2.status not in ('COMPLETED', 'CANCELLED')) loop
    perform private.dev_bug_event(b.id, 'TASKS_DONE', 'DEV', null, jsonb_build_object('lastTaskKey', new.task_key));
    for d in select distinct r.id from (
               select b.assigned_to id
               union select l.linked_by from public.dev_bug_task_links l where l.bug_id = b.id
               union select t.profile_id from public.dev_team_members t where t.is_lead) r
              where r.id is not null and private.is_developer(r.id) loop
      perform private.notify_once(d.id, 'DEV_BUG_TASKS_DONE', 'All linked work is done: ' || b.reference,
        'Every task linked to ' || b.reference || ' is completed. Resolve the ticket?', 'dev_bug', b.id, jsonb_build_object('bugId', b.id), 'normal');
    end loop;
  end loop;
  return null;
end $function$;

-- private.dev_bug_work(uuid): a ticket's work leaves out cancelled tasks
CREATE OR REPLACE FUNCTION private.dev_bug_work(p_bug uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when count(*) = 0 then 'NONE' when bool_and(t.status = 'COMPLETED') then 'DONE' else 'SCHEDULED' end
    from public.dev_bug_task_links l join public.ai_studio_tasks t on t.id = l.task_id where l.bug_id = p_bug and t.status <> 'CANCELLED'
$function$;

notify pgrst, 'reload schema';

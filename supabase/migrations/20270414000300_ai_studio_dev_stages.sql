-- =============================================================================
-- AI Studio developer management, Phase 2b: the development stage beside the status, the rules per task type, moving a task through its
-- stages, and reassigning it (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §8.6, §9.1 to §9.4; owner's decisions D2, D3).
-- Run after 20270414000200_ai_studio_task_fields.sql. Safe to run twice; no temporary tables; nothing is deleted. Every new column has a
-- default, so the app deployed before this runs keeps working, and this runs under the older app.
--
-- Stage     ai_studio_tasks.dev_stage: ASSIGNED, PLANNING, IN_DEVELOPMENT, CODE_REVIEW, TESTING, READY_FOR_RELEASE, DEPLOYED, DONE
--           (BACKLOG and CANCELLED are reserved for later phases: nothing sets them yet). The existing status is kept and follows the stage, in
--           one trigger, both ways: a stage move sets the status (ASSIGNED / IN_PROGRESS / COMPLETED), and the earlier progress form
--           (ai_studio_task_update, unchanged) moves the stage (In progress -> In development, Completed -> Done). So every reader of the status
--           (reports, performance, Home, overview, weekly figures, HR) keeps its answer.
-- Rules     ai_studio_task_type_rules: per type, whether code review, QA and release are needed and whether an approver completes the task
--           (D3's table; the Managing Director changes it, audited). A task without a type ("legacy") keeps today's rule: its assignee completes
--           it with the progress form. A typed task that needs approval can no longer be completed by its assignee (the progress form says so).
-- Move      ai_studio_task_move: the assignee moves their task to Planning / In development and hands it on to the next stage its type needs;
--           the approver (the Team Lead who gave it or the assignee's Team Lead, the Department Head, the Managing Director: the people who may
--           edit the task) moves it on from review, testing and release, sends it back with a reason, completes it, and reopens it with a
--           reason. Until the review, QA and release records of phases 5 and 6 exist, those decisions are the approver's.
--           Row lock, version check, request key (a repeated click is answered once), history, audit, notifications.
-- Reassign  ai_studio_task_reassign: the same people, with a reason; the same rules as giving a task (ai_studio_task_assign); the history
--           keeps who did what.
--
-- Rollback (only if no stage was used yet):
--   drop function if exists public.ai_studio_task_move(uuid, text, text, integer, text), public.ai_studio_task_reassign(uuid, uuid, text, integer),
--     public.ai_studio_type_rules(), public.ai_studio_type_rule_save(text, jsonb), private.ai_studio_next_stages(public.ai_studio_tasks),
--     private.ai_studio_stage_path(text), private.ai_studio_is_approver(public.ai_studio_tasks);
--   drop trigger if exists ai_studio_tasks_stage on public.ai_studio_tasks;
--   then run again private.ai_studio_task_row and public.ai_studio_task_get from 20270414000200. The new columns and the table can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The rules per task type (D3)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_task_type_rules (
  task_type text primary key check (task_type in ('FEATURE', 'BUG_FIX', 'IMPROVEMENT', 'UI_UX', 'RESEARCH', 'TESTING', 'SECURITY', 'INFRASTRUCTURE',
                                                  'REFACTORING', 'DOCUMENTATION', 'MAINTENANCE', 'TECH_DEBT')),
  needs_review boolean not null,
  needs_qa boolean not null,
  needs_release boolean not null,
  needs_approval boolean not null default true,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.ai_studio_task_type_rules enable row level security;
revoke all on public.ai_studio_task_type_rules from public, anon, authenticated;
-- the plan's table (§9.4); "optional" is stored as not needed. A rule the Managing Director has changed is kept.
insert into public.ai_studio_task_type_rules (task_type, needs_review, needs_qa, needs_release, needs_approval)
select * from (values
  ('FEATURE', true, true, true, true), ('BUG_FIX', true, true, true, true), ('IMPROVEMENT', true, true, true, true), ('UI_UX', true, true, true, true),
  ('SECURITY', true, true, true, true), ('REFACTORING', true, true, true, true), ('TECH_DEBT', true, true, true, true),
  ('INFRASTRUCTURE', true, true, true, true), ('MAINTENANCE', true, false, true, true), ('TESTING', false, true, false, true),
  ('DOCUMENTATION', false, false, false, true), ('RESEARCH', false, false, false, true)) v(t, r, q, rel, a)
on conflict (task_type) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Columns
-- ---------------------------------------------------------------------------
alter table public.ai_studio_tasks add column if not exists dev_stage text not null default 'ASSIGNED';
alter table public.ai_studio_tasks add column if not exists stage_changed_at timestamptz;
alter table public.ai_studio_tasks add column if not exists reopen_count integer not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_tasks_dev_stage_check') then
    alter table public.ai_studio_tasks add constraint ai_studio_tasks_dev_stage_check check (
      dev_stage in ('BACKLOG', 'ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DEPLOYED', 'DONE', 'CANCELLED')
      and reopen_count >= 0);
  end if;
end $$;
create index if not exists ai_studio_tasks_stage_idx on public.ai_studio_tasks (project_id, dev_stage);

alter table public.ai_studio_task_updates add column if not exists stage_from text;
alter table public.ai_studio_task_updates add column if not exists stage_to text;
alter table public.ai_studio_task_updates add column if not exists client_request_id text;
-- the history kinds of the plan (§9.5), so later phases do not change this check again
alter table public.ai_studio_task_updates drop constraint if exists ai_studio_task_updates_kind_check;
alter table public.ai_studio_task_updates add constraint ai_studio_task_updates_kind_check check (kind in (
  'ASSIGNED', 'PROGRESS', 'EDITED', 'STAGE', 'REVIEW', 'TEST', 'QA', 'BLOCKER', 'HANDOVER', 'REOPENED', 'REASSIGNED', 'CANCELLED', 'CONTRIBUTION'));
create unique index if not exists ai_studio_task_updates_request_uidx on public.ai_studio_task_updates (task_id, author_id, client_request_id)
  where client_request_id is not null;

-- ---------------------------------------------------------------------------
-- 3. The stage and the status follow each other
-- ---------------------------------------------------------------------------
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
                       when new.dev_stage = 'CANCELLED' then new.status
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
                          when new.status = 'ASSIGNED' then case when old.dev_stage in ('BACKLOG', 'ASSIGNED') then old.dev_stage else 'ASSIGNED' end
                          when old.dev_stage in ('BACKLOG', 'ASSIGNED', 'DONE') then 'IN_DEVELOPMENT'
                          else old.dev_stage end;
    if new.dev_stage is distinct from old.dev_stage then new.stage_changed_at := now(); end if;
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_task_stage() from public, anon, authenticated;
drop trigger if exists ai_studio_tasks_stage on public.ai_studio_tasks;
create trigger ai_studio_tasks_stage before update of status, dev_stage on public.ai_studio_tasks
  for each row execute function private.tg_ai_studio_task_stage();

-- the existing tasks: the stage their status means (only rows still on the column's default, so a second run changes nothing)
update public.ai_studio_tasks set dev_stage = case status when 'COMPLETED' then 'DONE' else 'IN_DEVELOPMENT' end
 where dev_stage = 'ASSIGNED' and status in ('IN_PROGRESS', 'ON_HOLD', 'COMPLETED');

-- ---------------------------------------------------------------------------
-- 4. Who approves, which stages a type goes through, where a task may go next
-- ---------------------------------------------------------------------------
-- the people who may edit the task (private.ai_studio_can_edit_task), also once it is completed (to reopen it)
create or replace function private.ai_studio_is_approver(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then t.assignee_id <> auth.uid()
                     and (t.assigned_by = auth.uid() or (t.assignment_type = 'STANDARD' and private.direct_lead_of(t.assignee_id) = auth.uid()))
    else false end, false)
$$;
revoke all on function private.ai_studio_is_approver(public.ai_studio_tasks) from public, anon, authenticated;

-- the stages of a type, in order (a type that needs no review, QA or release skips those)
create or replace function private.ai_studio_stage_path(p_type text)
returns text[] language sql stable security definer set search_path = '' as $$
  select array['ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT']
         || case when coalesce(r.needs_review, false) then array['CODE_REVIEW'] else array[]::text[] end
         || case when coalesce(r.needs_qa, false) then array['TESTING'] else array[]::text[] end
         || case when coalesce(r.needs_release, false) then array['READY_FOR_RELEASE', 'DEPLOYED'] else array[]::text[] end
         || array['DONE']
    from (select 1) one left join public.ai_studio_task_type_rules r on r.task_type = p_type
$$;
revoke all on function private.ai_studio_stage_path(text) from public, anon, authenticated;

-- where the caller may move this task now: [{ stage, back, needsNote }]. Nothing for a task without a type (the earlier progress form).
create or replace function private.ai_studio_next_stages(t public.ai_studio_tasks)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_path text[];
  v_i integer;
  v_next text;
  v_owner boolean := t.assignee_id = auth.uid();
  v_approver boolean := private.ai_studio_is_approver(t);
  v_needs_approval boolean;
  v_out jsonb := '[]'::jsonb;
begin
  if t.task_type is null or t.dev_stage in ('BACKLOG', 'CANCELLED') then return v_out; end if;
  v_path := private.ai_studio_stage_path(t.task_type);
  select coalesce(r.needs_approval, true) into v_needs_approval from (select 1) one left join public.ai_studio_task_type_rules r on r.task_type = t.task_type;
  if t.dev_stage = 'DONE' then
    if v_approver then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true, 'reopen', true)); end if;
    return v_out;
  end if;
  v_i := array_position(v_path, t.dev_stage);
  if v_i is null then v_i := 3; end if;   -- a stage the type no longer needs (its rule changed): carry on from development
  v_next := v_path[v_i + 1];
  if t.dev_stage = 'ASSIGNED' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'PLANNING', 'back', false, 'needsNote', false),
                                               jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'PLANNING' then
    if v_owner then v_out := jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', false, 'needsNote', false)); end if;
  elsif t.dev_stage = 'IN_DEVELOPMENT' then
    -- the assignee hands it on; when the next stage is Done, the approver completes it (or the assignee, for a type that needs no approver)
    if v_next = 'DONE' then
      if v_approver or (v_owner and not v_needs_approval) then v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false)); end if;
    elsif v_owner then
      v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    end if;
  elsif v_approver then
    -- review, testing, release: the approver moves it on, or sends it back to development with a reason
    v_out := jsonb_build_array(jsonb_build_object('stage', v_next, 'back', false, 'needsNote', false));
    if t.dev_stage in ('CODE_REVIEW', 'TESTING') then
      v_out := v_out || jsonb_build_array(jsonb_build_object('stage', 'IN_DEVELOPMENT', 'back', true, 'needsNote', true));
    end if;
  elsif v_owner and v_next = 'DONE' and not v_needs_approval then
    v_out := jsonb_build_array(jsonb_build_object('stage', 'DONE', 'back', false, 'needsNote', false));
  end if;
  return v_out;
end $$;
revoke all on function private.ai_studio_next_stages(public.ai_studio_tasks) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. What a task row and the task window show
-- ---------------------------------------------------------------------------
-- 20270414000200's row + the stage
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
    -- 20270414000300
    'devStage', t.dev_stage, 'stageChangedAt', t.stage_changed_at, 'reopenCount', t.reopen_count)
    from public.ai_studio_projects pr
    join public.profiles a on a.id = t.assignee_id
    left join public.profiles b on b.id = t.assigned_by
   where pr.id = t.project_id
$$;
revoke all on function private.ai_studio_task_row(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_row(public.ai_studio_tasks) to authenticated, service_role;

-- 20270414000200's task window + where it may go next, its type's stages, and the stage of each history entry
create or replace function public.ai_studio_task_get(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_can_see_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return private.ai_studio_task_row(t) || jsonb_build_object(
    'canUpdate', t.assignee_id = auth.uid() and t.status <> 'COMPLETED',
    'canEdit', private.ai_studio_can_edit_task(t),
    'canDelete', private.ai_studio_delete_problem(t) is null,
    'reportCount', (select count(distinct x.report_id) from public.ai_studio_report_tasks x where x.task_id = t.id),
    'businessObjective', t.business_objective, 'acceptanceCriteria', coalesce(t.acceptance_criteria, '[]'::jsonb), 'tech', coalesce(t.tech, '{}'::jsonb),
    'startDate', t.start_date, 'originalDueDate', t.original_due_date,
    -- 20270414000300
    'nextStages', private.ai_studio_next_stages(t),
    'stagePath', case when t.task_type is not null then to_jsonb(private.ai_studio_stage_path(t.task_type)) end,
    'canReassign', private.ai_studio_can_edit_task(t),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'status', u.status, 'progress', u.progress, 'note', u.note,
                                                               'authorName', u.author_name, 'createdAt', u.created_at, 'details', u.details,
                                                               'stageFrom', u.stage_from, 'stageTo', u.stage_to) order by u.seq desc)
                           from public.ai_studio_task_updates u where u.task_id = t.id), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_task_get(uuid) from public, anon;
grant execute on function public.ai_studio_task_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The rules: read (everyone in AI Studio) and change (the Managing Director, audited)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_type_rules()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  return coalesce((select jsonb_agg(jsonb_build_object('taskType', r.task_type, 'needsReview', r.needs_review, 'needsQa', r.needs_qa,
                                                       'needsRelease', r.needs_release, 'needsApproval', r.needs_approval,
                                                       'stages', to_jsonb(private.ai_studio_stage_path(r.task_type)),
                                                       'updatedAt', r.updated_at, 'updatedByName', p.full_name) order by r.task_type)
                     from public.ai_studio_task_type_rules r left join public.profiles p on p.id = r.updated_by), '[]'::jsonb);
end $$;
revoke all on function public.ai_studio_type_rules() from public, anon;
grant execute on function public.ai_studio_type_rules() to authenticated;

-- p: { needsReview, needsQa, needsRelease, needsApproval }; a key that is absent stays as it is. Tasks already past a stage keep their stage.
create or replace function public.ai_studio_type_rule_save(p_type text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_studio_task_type_rules;
  o public.ai_studio_task_type_rules;
  k text;
begin
  perform private.ai_studio_require(array['ADMIN']);
  for k in select * from jsonb_object_keys(coalesce(p, '{}'::jsonb)) loop
    if k not in ('needsReview', 'needsQa', 'needsRelease', 'needsApproval') or jsonb_typeof(p -> k) <> 'boolean' then
      raise exception 'VALIDATION_ERROR: Send needsReview, needsQa, needsRelease or needsApproval as true or false.' using errcode = 'P0001';
    end if;
  end loop;
  select * into o from public.ai_studio_task_type_rules where task_type = p_type for update;
  if o.task_type is null then raise exception 'NOT_FOUND: Unknown task type.' using errcode = 'P0001'; end if;
  update public.ai_studio_task_type_rules
     set needs_review = coalesce((p ->> 'needsReview')::boolean, needs_review), needs_qa = coalesce((p ->> 'needsQa')::boolean, needs_qa),
         needs_release = coalesce((p ->> 'needsRelease')::boolean, needs_release), needs_approval = coalesce((p ->> 'needsApproval')::boolean, needs_approval),
         updated_by = auth.uid(), updated_at = now()
   where task_type = p_type returning * into r;
  if (o.needs_review, o.needs_qa, o.needs_release, o.needs_approval) is distinct from (r.needs_review, r.needs_qa, r.needs_release, r.needs_approval) then
    perform private.write_audit('AI_STUDIO_TYPE_RULE_CHANGED', 'ai_studio_task_type_rule', null, private.ai_studio_department(), null,
      jsonb_build_object('taskType', p_type,
                         'from', jsonb_build_object('needsReview', o.needs_review, 'needsQa', o.needs_qa, 'needsRelease', o.needs_release, 'needsApproval', o.needs_approval),
                         'to', jsonb_build_object('needsReview', r.needs_review, 'needsQa', r.needs_qa, 'needsRelease', r.needs_release, 'needsApproval', r.needs_approval)));
  end if;
  return jsonb_build_object('taskType', r.task_type, 'needsReview', r.needs_review, 'needsQa', r.needs_qa, 'needsRelease', r.needs_release,
                            'needsApproval', r.needs_approval, 'stages', to_jsonb(private.ai_studio_stage_path(r.task_type)));
end $$;
revoke all on function public.ai_studio_type_rule_save(text, jsonb) from public, anon;
grant execute on function public.ai_studio_type_rule_save(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Moving a task to its next stage (or back, or reopening it)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_move(p_task uuid, p_stage text, p_note text default null, p_expected_version integer default null,
                                                      p_client_request_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_req text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  t public.ai_studio_tasks;
  v_from text;
  v_option jsonb;
  v_reopen boolean;
  v_name text;
  v_lead uuid;
  v_label text;
  v_path text[];
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'VALIDATION_ERROR: The note can have at most 2000 characters.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_can_see_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  -- the same request again (a double click, a retry after a lost answer): the move was made once
  if v_req is not null and exists (select 1 from public.ai_studio_task_updates u where u.task_id = t.id and u.author_id = v_me and u.client_request_id = v_req) then
    return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', true);
  end if;
  if t.task_type is null then
    raise exception 'VALIDATION_ERROR: Give this task a type first (Edit details): a task without a type is updated with Update progress, as before.' using errcode = 'P0001';
  end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  select x into v_option from jsonb_array_elements(private.ai_studio_next_stages(t)) x where x ->> 'stage' = p_stage limit 1;
  if v_option is null then
    if p_stage is null or p_stage not in ('ASSIGNED', 'PLANNING', 'IN_DEVELOPMENT', 'CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DEPLOYED', 'DONE') then
      raise exception 'VALIDATION_ERROR: Unknown stage.' using errcode = 'P0001';
    end if;
    if t.assignee_id <> v_me and not private.ai_studio_is_approver(t) then
      raise exception 'FORBIDDEN: Only the assignee or the task''s approver can move this task.' using errcode = '42501';
    end if;
    raise exception 'VALIDATION_ERROR: This task cannot move from % to % (or not by you).', initcap(replace(lower(t.dev_stage), '_', ' ')), initcap(replace(lower(p_stage), '_', ' '))
      using errcode = 'P0001';
  end if;
  if (v_option ->> 'needsNote')::boolean and (v_note is null or length(v_note) < 3) then
    raise exception 'VALIDATION_ERROR: Say why (at least 3 characters).' using errcode = 'P0001';
  end if;
  v_from := t.dev_stage;
  v_reopen := coalesce((v_option ->> 'reopen')::boolean, false);
  update public.ai_studio_tasks
     set dev_stage = p_stage,
         started_at = case when p_stage not in ('ASSIGNED', 'BACKLOG') then coalesce(started_at, now()) else started_at end,
         progress = case when p_stage = 'DONE' then 100 when v_reopen then least(progress, 99) else progress end,
         completed_at = case when p_stage = 'DONE' then now() when v_reopen then null else completed_at end,
         completion_note = case when p_stage = 'DONE' then coalesce(v_note, completion_note) else completion_note end,
         reopen_count = reopen_count + case when v_reopen then 1 else 0 end,
         last_update_note = coalesce(v_note, last_update_note), last_update_at = now()
   where id = t.id returning * into t;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, stage_from, stage_to, client_request_id, details)
  values (t.id, v_me, v_name, case when v_reopen then 'REOPENED' else 'STAGE' end, t.status, t.progress, v_note, v_from, p_stage, v_req,
          jsonb_build_object('from', v_from, 'to', p_stage));
  perform private.write_audit(case when v_reopen then 'AI_STUDIO_TASK_REOPENED' else 'AI_STUDIO_TASK_STAGE_CHANGED' end, 'ai_studio_task', t.id,
    private.ai_studio_department(), null, jsonb_build_object('from', v_from, 'to', p_stage, 'note', v_note is not null));
  v_label := initcap(replace(lower(p_stage), '_', ' '));
  v_path := private.ai_studio_stage_path(t.task_type);
  if v_me <> t.assignee_id then
    -- the approver moved it: the assignee hears about it
    perform private.notify(t.assignee_id, case when v_reopen then 'AI_STUDIO_TASK_REOPENED' else 'AI_STUDIO_TASK_STAGE' end,
      case when v_reopen then format('Reopened: %s', t.title) when (v_option ->> 'back')::boolean then format('Sent back to development: %s', t.title)
           else format('%s: %s', v_label, t.title) end,
      coalesce(v_note, format('%s moved it to %s.', v_name, v_label)), 'ai_studio_task', t.id);
  elsif p_stage in ('CODE_REVIEW', 'TESTING', 'READY_FOR_RELEASE', 'DONE')
        or v_path[array_position(v_path, p_stage) + 1] = 'DONE' then
    -- the assignee handed it on: the person who gave it (and the assignee's own Team Lead) are told it waits for them
    perform private.notify(t.assigned_by, 'AI_STUDIO_TASK_STAGE', format('%s: %s', v_label, t.title),
      format('%s moved it to %s.', v_name, v_label), 'ai_studio_task', t.id);
    v_lead := private.direct_lead_of(t.assignee_id);
    if v_lead is not null and v_lead is distinct from t.assigned_by then
      perform private.notify(v_lead, 'AI_STUDIO_TASK_STAGE', format('%s: %s', v_label, t.title), format('%s moved it to %s.', v_name, v_label), 'ai_studio_task', t.id);
    end if;
  end if;
  return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_task_move(uuid, text, text, integer, text) from public, anon;
grant execute on function public.ai_studio_task_move(uuid, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Reassigning a task (§8.6): the people who may edit it, with a reason, under the rules of giving a task (20270221000100)
-- ---------------------------------------------------------------------------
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

notify pgrst, 'reload schema';

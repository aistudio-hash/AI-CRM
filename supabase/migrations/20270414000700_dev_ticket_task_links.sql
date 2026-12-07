-- =============================================================================
-- AI Studio developer management, Phase 3b: tickets and the tasks that do the work
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §13; the owner's decisions D8, D10).
-- Run after 20270414000600_dev_ticket_triage.sql. Safe to run twice; no temporary tables; no ticket, task, event or file is deleted or changed.
--
--   * dev_bug_task_links: one ticket, many tasks; one task, many tickets (primary key (bug_id, task_id): no link twice).
--   * A developer links a ticket to a task they may open in AI Studio (by its ID, CRM-0142, or its id), or creates the task from the ticket:
--     ai_studio_task_create decides, with every rule of giving a task (only those who may give AI Studio tasks), and the link is made in the
--     same transaction. The task's text is what the developer sends (the screen starts it from the ticket; nothing is copied by the database).
--   * The reporter reads only "Work scheduled" and, once every linked task is completed, "the fix is done, waiting for confirmation"
--     (`work`: NONE, SCHEDULED, DONE). Never a task's ID, title, person or stage.
--   * When the last open linked task is completed, the ticket's developers (its primary contact, whoever linked a task, and the lead) are told
--     "All linked work is done: resolve the ticket?" once. Nobody's ticket is resolved automatically.
--   * A task's window lists its tickets to developers only (GET /ai-studio/tasks/:id/tickets answers null to anyone else): the Managing
--     Director, who opens every task, reads no ticket (D8).
-- Before this migration is run the code works as before: the ticket screens show no linked work, the task window no tickets.
--
-- Rollback: drop trigger ai_studio_tasks_tickets_done on public.ai_studio_tasks; drop function private.tg_ai_studio_tickets_done(),
-- public.bug_link_task, public.bug_unlink_task, public.bug_create_task, public.ai_studio_task_tickets, private.dev_bug_work; run again
-- 20270414000600's dev_bug_details_json and dev_bug_row. The table may stay (nothing else reads it).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The links
-- ---------------------------------------------------------------------------
create table if not exists public.dev_bug_task_links (
  bug_id uuid not null references public.dev_bugs (id) on delete cascade,
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  linked_by uuid references public.profiles (id) on delete set null,
  linked_at timestamptz not null default now(),
  note text check (note is null or length(note) <= 500),
  primary key (bug_id, task_id)
);
-- a task's tickets (the window, the completion trigger)
create index if not exists dev_bug_task_links_task_idx on public.dev_bug_task_links (task_id);
alter table public.dev_bug_task_links enable row level security;
revoke all on table public.dev_bug_task_links from public, anon, authenticated;

-- the history's kinds: widened only (a later migration's wider list is never narrowed when this one is run again)
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.dev_bug_events'::regclass and conname = 'dev_bug_events_kind_check'
                  and pg_get_constraintdef(oid) like '%TASKS_DONE%') then
    alter table public.dev_bug_events drop constraint if exists dev_bug_events_kind_check;
    alter table public.dev_bug_events add constraint dev_bug_events_kind_check
      check (kind in ('SUBMITTED', 'ASSIGNED', 'STATUS', 'COMMENT', 'MESSAGE', 'PROGRESS', 'TRIAGED', 'TASK_LINKED', 'TASK_UNLINKED', 'TASKS_DONE'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. What the ticket shows of its tasks
-- ---------------------------------------------------------------------------
-- NONE: no task yet; SCHEDULED: at least one is not completed; DONE: every linked task is completed
create or replace function private.dev_bug_work(p_bug uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when count(*) = 0 then 'NONE' when bool_and(t.status = 'COMPLETED') then 'DONE' else 'SCHEDULED' end
    from public.dev_bug_task_links l join public.ai_studio_tasks t on t.id = l.task_id where l.bug_id = p_bug
$$;
revoke all on function private.dev_bug_work(uuid) from public, anon, authenticated;

-- 20270414000600's details, with the work: the team reads each linked task (its title only if they may open it), the reporter the state only
create or replace function private.dev_bug_details_json(b public.dev_bugs, p_dev boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'projectId', b.project_id, 'projectName', (select p.name from public.ai_studio_projects p where p.id = b.project_id),
    'module', b.module, 'affectedUrl', b.affected_url, 'expectedBehaviour', b.expected_behaviour, 'actualBehaviour', b.actual_behaviour,
    'businessImpact', b.business_impact, 'device', b.device, 'browser', b.browser, 'os', b.os, 'environment', b.environment, 'extraNotes', b.extra_notes,
    'reopenCount', b.reopen_count,
    'duplicateOf', (select jsonb_build_object('id', case when p_dev then o.id end, 'reference', o.reference, 'status', o.status)
                      from public.dev_bugs o where o.id = b.duplicate_of),
    'triagedAt', case when p_dev then b.triaged_at end,
    'triagedByName', case when p_dev then (select full_name from public.profiles where id = b.triaged_by) end,
    'duplicates', case when p_dev then coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'reference', d.reference, 'title', d.title) order by d.created_at)
                                                   from public.dev_bugs d where d.duplicate_of = b.id), '[]'::jsonb) else '[]'::jsonb end,
    -- 20270414000700
    'work', private.dev_bug_work(b.id),
    'tasks', case when p_dev then coalesce((
               select jsonb_agg(jsonb_build_object(
                        'taskId', t.id, 'taskKey', t.task_key, 'status', t.status, 'devStage', t.dev_stage, 'progress', t.progress,
                        'canOpen', private.ai_studio_on_task(t),
                        'title', case when private.ai_studio_on_task(t) then t.title end,
                        'assigneeName', case when private.ai_studio_on_task(t) then (select full_name from public.profiles where id = t.assignee_id) end,
                        'projectName', (select name from public.ai_studio_projects where id = t.project_id),
                        'linkedByName', (select full_name from public.profiles where id = l.linked_by), 'linkedAt', l.linked_at, 'note', l.note,
                        'canUnlink', l.linked_by = auth.uid() or private.is_bug_lead(auth.uid()) or private.ai_studio_can_edit_task(t))
                      order by l.linked_at)
                 from public.dev_bug_task_links l join public.ai_studio_tasks t on t.id = l.task_id where l.bug_id = b.id), '[]'::jsonb) end,
    'canLinkTask', case when p_dev then b.status not in ('CLOSED', 'REJECTED', 'DUPLICATE') end,
    -- giving a task is AI Studio's rule (ai_studio_task_create checks it again)
    'canCreateTask', case when p_dev then b.status not in ('CLOSED', 'REJECTED', 'DUPLICATE')
                                          and coalesce(private.ai_studio_role(auth.uid()), '') in ('ADMIN', 'HEAD', 'LEAD') end)
$$;
revoke all on function private.dev_bug_details_json(public.dev_bugs, boolean) from public, anon, authenticated;

-- 20270414000600's row, with the state of the work (no task details: the reporter's list uses this row too)
create or replace function private.dev_bug_row(b public.dev_bugs)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'reference', b.reference, 'title', b.title, 'status', b.status, 'progress', b.progress, 'reporterName', b.reporter_name,
    'department', b.department_name, 'designation', b.designation, 'assigneeId', b.assigned_to,
    'assigneeName', (select full_name from public.profiles where id = b.assigned_to), 'assignmentStatus', b.assignment_status,
    'assignedByName', (select full_name from public.profiles where id = b.assigned_by), 'assignedAt', b.assigned_at,
    'category', b.category, 'priority', b.priority, 'source', b.source,
    'sourceIssueReference', (select i.issue_reference from public.employee_issues i where i.id = b.source_issue_id),
    'affectedDepartment', b.affected_department_name, 'affectedEmployee', b.affected_employee_name,
    'attachmentCount', (select count(*) from public.employee_issue_attachments a
                         where a.status = 'READY' and (a.bug_id = b.id or (b.source_issue_id is not null and a.issue_id = b.source_issue_id))),
    'lastMessage', (select jsonb_build_object('from', e.data ->> 'from', 'note', left(e.note, 300), 'by', (select full_name from public.profiles where id = e.actor_id), 'at', e.created_at)
                      from public.dev_bug_events e where e.bug_id = b.id and e.kind = 'MESSAGE' order by e.id desc limit 1),
    'contributors', (select coalesce(jsonb_agg(c ->> 'name'), '[]'::jsonb) from jsonb_array_elements(private.dev_bug_contributors(b.id)) c),
    'lastUpdateAt', b.last_update_at, 'lastUpdateBy', (select full_name from public.profiles where id = b.last_update_by),
    'createdAt', b.created_at, 'updatedAt', b.updated_at, 'resolvedAt', b.resolved_at,
    -- 20270414000600
    'projectName', (select p.name from public.ai_studio_projects p where p.id = b.project_id), 'businessImpact', b.business_impact,
    'environment', b.environment, 'triaged', b.triaged_at is not null, 'reopenCount', b.reopen_count,
    'duplicateOfReference', (select o.reference from public.dev_bugs o where o.id = b.duplicate_of),
    -- 20270414000700 (an index lookup per row of the page shown)
    'work', private.dev_bug_work(b.id))
$$;
revoke all on function private.dev_bug_row(public.dev_bugs) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Linking (a developer; the task must be one they may open)
-- ---------------------------------------------------------------------------
-- the ticket a developer works on, locked; refused when it takes no more work
create or replace function private.dev_bug_for_work(p_bug uuid)
returns public.dev_bugs language plpgsql security definer set search_path = '' as $$
declare
  b public.dev_bugs;
begin
  select * into b from public.dev_bugs where id = p_bug for update;
  if b.id is null or not private.bug_team_visible(b.assigned_to) then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  if b.status = 'DUPLICATE' then
    raise exception 'CONFLICT: This ticket is a duplicate: link the work to the original ticket.' using errcode = 'P0001';
  end if;
  if b.status in ('CLOSED', 'REJECTED') then
    raise exception 'CONFLICT: This ticket is %: reopen it first.', private.dev_bug_status_label(b.status) using errcode = 'P0001';
  end if;
  return b;
end $$;
revoke all on function private.dev_bug_for_work(uuid) from public, anon, authenticated;

-- the link itself (the caller checked who may make it); false when it already existed
create or replace function private.dev_bug_add_task_link(b public.dev_bugs, t public.ai_studio_tasks, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_first boolean := not exists (select 1 from public.dev_bug_task_links where bug_id = b.id);
begin
  if exists (select 1 from public.dev_bug_task_links where bug_id = b.id and task_id = t.id) then
    return false;
  end if;
  if (select count(*) from public.dev_bug_task_links where bug_id = b.id) >= 20 then
    raise exception 'VALIDATION_ERROR: A ticket can be linked to at most 20 tasks.' using errcode = '22023';
  end if;
  insert into public.dev_bug_task_links (bug_id, task_id, linked_by, note) values (b.id, t.id, auth.uid(), p_note)
    on conflict (bug_id, task_id) do nothing;
  update public.dev_bugs set version = version + 1, updated_at = now() where id = b.id;
  perform private.dev_bug_event(b.id, 'TASK_LINKED', 'DEV', p_note, jsonb_build_object('taskId', t.id, 'taskKey', t.task_key));
  perform private.write_audit('DEV_BUG_TASK_LINKED', 'dev_bug', b.id, null, null, jsonb_build_object('reference', b.reference, 'taskKey', t.task_key));
  if v_first then
    perform private.notify(b.reporter_id, 'DEV_BUG_STATUS', 'Work on your issue ' || b.reference || ' is scheduled',
      'The Developer Team has planned the work on it. You will be told when it is resolved.', 'dev_bug', b.id,
      jsonb_build_object('bugId', b.id, 'work', 'SCHEDULED'), 'normal');
  end if;
  return true;
end $$;
revoke all on function private.dev_bug_add_task_link(public.dev_bugs, public.ai_studio_tasks, text) from public, anon, authenticated;

create or replace function public.bug_link_task(p_bug uuid, p_task text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  t public.ai_studio_tasks;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_new boolean;
begin
  if length(coalesce(v_note, '')) > 500 then
    raise exception 'VALIDATION_ERROR: The note can have at most 500 characters.' using errcode = '22023';
  end if;
  b := private.dev_bug_for_work(p_bug);
  -- a task the developer may open in AI Studio (NOT_FOUND otherwise, as if it did not exist)
  t := private.ai_studio_task_by_ref(p_task);
  v_new := private.dev_bug_add_task_link(b, t, v_note);
  select * into b from public.dev_bugs where id = b.id;
  return private.dev_bug_json(b, true) || jsonb_build_object('changed', v_new);
end $$;
revoke all on function public.bug_link_task(uuid, text, text) from public, anon;
grant execute on function public.bug_link_task(uuid, text, text) to authenticated;

-- the task from the ticket: AI Studio's own rules of giving a task (and its request key: a repeated click links the same task once)
create or replace function public.bug_create_task(p_bug uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  t public.ai_studio_tasks;
  v_row jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION_ERROR: Describe the task.' using errcode = '22023';
  end if;
  b := private.dev_bug_for_work(p_bug);
  v_row := public.ai_studio_task_create(p);
  select * into t from public.ai_studio_tasks where id = (v_row ->> 'id')::uuid;
  perform private.dev_bug_add_task_link(b, t, 'Created from the ticket');
  select * into b from public.dev_bugs where id = b.id;
  return private.dev_bug_json(b, true) || jsonb_build_object('createdTask', private.ai_studio_task_brief(t), 'duplicate', coalesce((v_row ->> 'duplicate')::boolean, false));
end $$;
revoke all on function public.bug_create_task(uuid, jsonb) from public, anon;
grant execute on function public.bug_create_task(uuid, jsonb) to authenticated;

-- removing a link: whoever made it, the lead, or whoever may edit the task
create or replace function public.bug_unlink_task(p_bug uuid, p_task uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  l public.dev_bug_task_links;
  t public.ai_studio_tasks;
begin
  select * into b from public.dev_bugs where id = p_bug for update;
  if b.id is null or not private.bug_team_visible(b.assigned_to) then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  select * into l from public.dev_bug_task_links where bug_id = b.id and task_id = p_task;
  if l.bug_id is null then
    return private.dev_bug_json(b, true) || jsonb_build_object('changed', false);
  end if;
  select * into t from public.ai_studio_tasks where id = l.task_id;
  if not (l.linked_by = me.id or private.is_bug_lead(me.id) or private.ai_studio_can_edit_task(t)) then
    raise exception 'FORBIDDEN: Only the person who linked the task, the Team Lead of the Developers team or the task''s Team Lead removes the link.' using errcode = '42501';
  end if;
  delete from public.dev_bug_task_links where bug_id = b.id and task_id = l.task_id;
  update public.dev_bugs set version = version + 1, updated_at = now() where id = b.id returning * into b;
  perform private.dev_bug_event(b.id, 'TASK_UNLINKED', 'DEV', null, jsonb_build_object('taskId', t.id, 'taskKey', t.task_key));
  perform private.write_audit('DEV_BUG_TASK_UNLINKED', 'dev_bug', b.id, null, null, jsonb_build_object('reference', b.reference, 'taskKey', t.task_key));
  return private.dev_bug_json(b, true) || jsonb_build_object('changed', true);
end $$;
revoke all on function public.bug_unlink_task(uuid, uuid) from public, anon;
grant execute on function public.bug_unlink_task(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The last linked task is completed: the ticket's developers are asked to resolve it (never resolved automatically)
-- ---------------------------------------------------------------------------
create or replace function private.tg_ai_studio_tickets_done()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  b public.dev_bugs;
  d record;
begin
  for b in select x.* from public.dev_bugs x join public.dev_bug_task_links l on l.bug_id = x.id
            where l.task_id = new.id and private.dev_bug_open(x.status)
              and not exists (select 1 from public.dev_bug_task_links l2 join public.ai_studio_tasks t2 on t2.id = l2.task_id
                               where l2.bug_id = x.id and t2.status <> 'COMPLETED') loop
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
end $$;
revoke all on function private.tg_ai_studio_tickets_done() from public, anon, authenticated;

drop trigger if exists ai_studio_tasks_tickets_done on public.ai_studio_tasks;
-- not "update of status": a stage move sets the status in the stage trigger (20270414000300), not in the statement's column list
create trigger ai_studio_tasks_tickets_done after update on public.ai_studio_tasks
  for each row when (new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED') execute function private.tg_ai_studio_tickets_done();

-- ---------------------------------------------------------------------------
-- 5. A task's tickets, for developers only (null for anyone else: the Managing Director reads no ticket, D8)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_tickets(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.is_developer(auth.uid()) then
    return null;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'title', b.title, 'status', b.status, 'priority', b.priority,
                                                       'category', b.category, 'department', b.department_name, 'createdAt', b.created_at,
                                                       'linkedAt', l.linked_at) order by b.created_at)
                     from public.dev_bug_task_links l join public.dev_bugs b on b.id = l.bug_id where l.task_id = t.id), '[]'::jsonb);
end $$;
revoke all on function public.ai_studio_task_tickets(uuid) from public, anon;
grant execute on function public.ai_studio_task_tickets(uuid) to authenticated;

notify pgrst, 'reload schema';

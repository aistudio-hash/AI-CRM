-- =============================================================================
-- AI Studio: milestones and sprints (Phase 4a of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §14)
--
--  * ai_studio_milestones: a project's checkpoints (title, target date, the person responsible, what "done" means, the milestone it waits
--    for in the same project, never in a circle). Marking one done needs every task in it completed or cancelled, and the milestone it
--    waits for done; otherwise a written reason, audited as an override.
--  * ai_studio_sprints: a project's time boxes of at most 8 weeks, Planned -> Active -> Closed, one Active sprint per project. Closing a
--    sprint freezes its numbers (tasks, done, carried over, hours committed and done, capacity) and moves each unfinished task to the next
--    planned sprint or out of any sprint, remembering the sprint it was carried over from. Sprints across projects are left for later.
--  * Tasks get milestone_id, sprint_id and carried_over_from. Every change of a task's plan writes the task's history ("EDITED") and
--    the audit log.
--  * Who plans (adds and changes milestones and sprints, puts tasks in them): the Managing Director, the Department Head and the
--    project's lead (ai_studio_projects.lead_id). Who reads a project's plan: whoever sees the project in the project list (the
--    Managing Director, the Department Head, its members, whoever has a task in it) and its lead. Tasks are listed only when the
--    caller may open them; the others are counted, never named.
--  * Progress: the average progress of the tasks that are not cancelled (as the project list counts it), and, when at least 70% of
--    them carry an estimate, the same weighted by the estimated hours.
-- The code works before this migration runs (the functions are missing: nothing new is shown) and the migration with the old code.
-- Safe to run twice.
--
-- Rollback (only if no plan is relied on yet):
--   drop function if exists public.ai_studio_plan(uuid), public.ai_studio_milestone_save(jsonb), public.ai_studio_milestone_set_status(uuid, text, integer, text),
--     public.ai_studio_sprint_save(jsonb), public.ai_studio_sprint_start(uuid, integer), public.ai_studio_sprint_close(uuid, integer, uuid, text),
--     public.ai_studio_task_plan(uuid), public.ai_studio_task_plan_set(uuid, jsonb), private.ai_studio_plan_stats(uuid, uuid),
--     private.ai_studio_can_plan(uuid), private.ai_studio_sees_project(uuid), private.ai_studio_milestone_json(public.ai_studio_milestones),
--     private.ai_studio_sprint_json(public.ai_studio_sprints);
--   alter table public.ai_studio_tasks drop column if exists carried_over_from, drop column if exists sprint_id, drop column if exists milestone_id;
--   drop table if exists public.ai_studio_sprints, public.ai_studio_milestones;
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.ai_studio_projects (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  description text check (description is null or length(description) <= 4000),
  target_date date,
  responsible_id uuid references public.profiles (id) on delete set null,
  criteria text check (criteria is null or length(criteria) <= 4000),
  depends_on uuid references public.ai_studio_milestones (id) on delete set null,
  position integer not null default 0 check (position between 0 and 10000),
  status text not null default 'OPEN' check (status in ('OPEN', 'DONE', 'CANCELLED')),
  done_by uuid references public.profiles (id) on delete set null,
  done_at timestamptz,
  override_reason text check (override_reason is null or length(override_reason) <= 1000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  check (depends_on is null or depends_on <> id)
);
create index if not exists ai_studio_milestones_project_idx on public.ai_studio_milestones (project_id, position);
alter table public.ai_studio_milestones enable row level security;
revoke all on public.ai_studio_milestones from public, anon, authenticated;

create table if not exists public.ai_studio_sprints (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.ai_studio_projects (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  goal text check (goal is null or length(goal) <= 2000),
  start_date date not null,
  end_date date not null,
  status text not null default 'PLANNED' check (status in ('PLANNED', 'ACTIVE', 'CLOSED')),
  capacity_hours numeric(8, 1) check (capacity_hours is null or capacity_hours between 0 and 20000),
  retro_notes text check (retro_notes is null or length(retro_notes) <= 4000),
  summary jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  started_by uuid references public.profiles (id) on delete set null,
  started_at timestamptz,
  closed_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz,
  version integer not null default 1,
  -- at most 8 weeks
  check (end_date >= start_date and end_date - start_date <= 55)
);
create index if not exists ai_studio_sprints_project_idx on public.ai_studio_sprints (project_id, start_date desc);
create unique index if not exists ai_studio_sprints_one_active on public.ai_studio_sprints (project_id) where status = 'ACTIVE';
alter table public.ai_studio_sprints enable row level security;
revoke all on public.ai_studio_sprints from public, anon, authenticated;

alter table public.ai_studio_tasks add column if not exists milestone_id uuid references public.ai_studio_milestones (id) on delete set null;
alter table public.ai_studio_tasks add column if not exists sprint_id uuid references public.ai_studio_sprints (id) on delete set null;
alter table public.ai_studio_tasks add column if not exists carried_over_from uuid references public.ai_studio_sprints (id) on delete set null;
create index if not exists ai_studio_tasks_milestone_idx on public.ai_studio_tasks (milestone_id) where milestone_id is not null;
create index if not exists ai_studio_tasks_sprint_idx on public.ai_studio_tasks (sprint_id) where sprint_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Who reads and who plans
-- ---------------------------------------------------------------------------
-- the projects ai_studio_projects_list shows the caller, and the project's lead
create or replace function private.ai_studio_sees_project(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD'), false)
      or exists (select 1 from public.ai_studio_project_members m where m.project_id = p_project and m.profile_id = auth.uid())
      or exists (select 1 from public.ai_studio_tasks t where t.project_id = p_project and t.assignee_id = auth.uid())
      or exists (select 1 from public.ai_studio_projects pr where pr.id = p_project and pr.lead_id = auth.uid())
$$;
revoke all on function private.ai_studio_sees_project(uuid) from public, anon;
grant execute on function private.ai_studio_sees_project(uuid) to authenticated;

-- the Managing Director, the Department Head and the project's lead (a Team Lead) plan; coalesce: "no role" never lets anyone through
create or replace function private.ai_studio_can_plan(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case private.ai_studio_role()
    when 'ADMIN' then true
    when 'HEAD' then true
    when 'LEAD' then exists (select 1 from public.ai_studio_projects pr where pr.id = p_project and pr.lead_id = auth.uid())
    else false end, false)
$$;
revoke all on function private.ai_studio_can_plan(uuid) from public, anon;
grant execute on function private.ai_studio_can_plan(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The numbers of a milestone or a sprint (only its tasks: the indexes above, a handful of rows)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_plan_stats(p_milestone uuid, p_sprint uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with t as (
    select x.*, x.dev_stage is not distinct from 'CANCELLED' cancelled, private.ai_studio_on_task(x) opens
      from public.ai_studio_tasks x
     where (p_milestone is not null and x.milestone_id = p_milestone) or (p_sprint is not null and x.sprint_id = p_sprint)
  ), n as (
    select count(*) filter (where not cancelled) live,
           count(*) filter (where not cancelled and estimate_hours is not null) estimated
      from t
  )
  select jsonb_build_object(
    'total', n.live,
    'done', (select count(*) from t where not cancelled and status = 'COMPLETED'),
    'cancelled', (select count(*) from t where cancelled),
    'overdue', (select count(*) from t where not cancelled and status <> 'COMPLETED' and due_date is not null and due_date < private.ai_studio_today()),
    'blocked', (select count(*) from t where not cancelled and status <> 'COMPLETED'
                  and exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null)),
    'hidden', (select count(*) from t where not opens),
    'progress', coalesce((select round(avg(progress)) from t where not cancelled), 0),
    'estimatedShare', case when n.live = 0 then null else round(100.0 * n.estimated / n.live) end,
    'hoursProgress', case when n.live > 0 and n.estimated * 10 >= n.live * 7
                          then (select round(sum(estimate_hours * progress) / nullif(sum(estimate_hours), 0)) from t where not cancelled and estimate_hours is not null) end,
    'estimateHours', (select coalesce(sum(estimate_hours), 0) from t where not cancelled),
    'doneHours', (select coalesce(sum(estimate_hours), 0) from t where not cancelled and status = 'COMPLETED'),
    'items', coalesce((select jsonb_agg(private.ai_studio_task_brief(x) || jsonb_build_object('cancelled', t.cancelled)
                                        order by t.cancelled, t.status = 'COMPLETED', t.due_date nulls last, t.created_at)
                         from t join public.ai_studio_tasks x on x.id = t.id where t.opens), '[]'::jsonb))
    from n
$$;
revoke all on function private.ai_studio_plan_stats(uuid, uuid) from public, anon;
grant execute on function private.ai_studio_plan_stats(uuid, uuid) to authenticated;

create or replace function private.ai_studio_milestone_json(m public.ai_studio_milestones)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'projectId', m.project_id, 'title', m.title, 'description', m.description, 'targetDate', m.target_date,
    'responsible', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = m.responsible_id),
    'criteria', m.criteria, 'dependsOnId', m.depends_on,
    'dependsOnTitle', (select d.title from public.ai_studio_milestones d where d.id = m.depends_on),
    'dependsOnStatus', (select d.status from public.ai_studio_milestones d where d.id = m.depends_on),
    'position', m.position, 'status', m.status, 'doneAt', m.done_at,
    'doneByName', (select full_name from public.profiles where id = m.done_by),
    'overrideReason', m.override_reason, 'version', m.version,
    'late', m.status = 'OPEN' and m.target_date is not null and m.target_date < private.ai_studio_today(),
    'tasks', private.ai_studio_plan_stats(m.id, null))
$$;
revoke all on function private.ai_studio_milestone_json(public.ai_studio_milestones) from public, anon;
grant execute on function private.ai_studio_milestone_json(public.ai_studio_milestones) to authenticated;

create or replace function private.ai_studio_sprint_json(s public.ai_studio_sprints)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'projectId', s.project_id, 'name', s.name, 'goal', s.goal, 'startDate', s.start_date, 'endDate', s.end_date,
    'status', s.status, 'capacityHours', s.capacity_hours, 'retroNotes', s.retro_notes, 'summary', s.summary,
    'startedAt', s.started_at, 'closedAt', s.closed_at, 'closedByName', (select full_name from public.profiles where id = s.closed_by),
    'version', s.version,
    'daysLeft', case when s.status = 'ACTIVE' then greatest(s.end_date - private.ai_studio_today(), 0) end,
    'pastEnd', s.status = 'ACTIVE' and s.end_date < private.ai_studio_today(),
    'carriedIn', (select count(*) from public.ai_studio_tasks x where x.sprint_id = s.id and x.carried_over_from is not null),
    'tasks', private.ai_studio_plan_stats(null, s.id))
$$;
revoke all on function private.ai_studio_sprint_json(public.ai_studio_sprints) from public, anon;
grant execute on function private.ai_studio_sprint_json(public.ai_studio_sprints) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. A project's plan
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_plan(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pr public.ai_studio_projects;
  v_plan boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into pr from public.ai_studio_projects where id = p_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  v_plan := private.ai_studio_can_plan(pr.id) and pr.status <> 'ARCHIVED';
  return jsonb_build_object(
    'projectId', pr.id, 'projectName', pr.name, 'projectStatus', pr.status,
    'lead', (select jsonb_build_object('id', l.id, 'name', l.full_name) from public.profiles l where l.id = pr.lead_id),
    'canPlan', v_plan,
    'milestones', coalesce((select jsonb_agg(private.ai_studio_milestone_json(m) order by m.status = 'CANCELLED', m.position, m.target_date nulls last, m.created_at)
                              from public.ai_studio_milestones m where m.project_id = pr.id), '[]'::jsonb),
    'sprints', coalesce((select jsonb_agg(private.ai_studio_sprint_json(s)
                                          order by case s.status when 'ACTIVE' then 0 when 'PLANNED' then 1 else 2 end,
                                                   case when s.status = 'CLOSED' then null else s.start_date end, s.start_date desc)
                           from public.ai_studio_sprints s where s.project_id = pr.id), '[]'::jsonb),
    'unplanned', (select count(*) from public.ai_studio_tasks t
                   where t.project_id = pr.id and t.sprint_id is null and t.status <> 'COMPLETED' and t.dev_stage is distinct from 'CANCELLED'),
    -- the people a planner may make responsible for a milestone: active people of AI Studio, and the Managing Director
    'people', case when v_plan then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role) order by p.full_name)
                                                from public.profiles p
                                               where p.status = 'ACTIVE' and (p.department_id = private.ai_studio_department() or p.role = 'SUPER_ADMIN')), '[]'::jsonb)
                   else '[]'::jsonb end);
end $$;
revoke all on function public.ai_studio_plan(uuid) from public, anon;
grant execute on function public.ai_studio_plan(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Milestones
-- ---------------------------------------------------------------------------
-- p: { projectId (new), id + version (a change), title, description, targetDate, responsibleId, criteria, dependsOnId, position }
create or replace function public.ai_studio_milestone_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_project uuid;
  pr public.ai_studio_projects;
  m public.ai_studio_milestones;
  o public.ai_studio_milestones;
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_desc text := nullif(btrim(coalesce(p ->> 'description', '')), '');
  v_criteria text := nullif(btrim(coalesce(p ->> 'criteria', '')), '');
  v_target date;
  v_resp uuid;
  v_dep uuid;
  v_pos integer;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
    v_project := nullif(p ->> 'projectId', '')::uuid;
    v_resp := nullif(p ->> 'responsibleId', '')::uuid;
    v_dep := nullif(p ->> 'dependsOnId', '')::uuid;
  exception when others then raise exception 'VALIDATION_ERROR: An id is malformed.' using errcode = 'P0001'; end;
  begin v_target := nullif(p ->> 'targetDate', '')::date; exception when others then
    raise exception 'VALIDATION_ERROR: Enter the target date as a date.' using errcode = 'P0001'; end;
  begin v_pos := coalesce(nullif(p ->> 'position', '')::integer, 0); exception when others then
    raise exception 'VALIDATION_ERROR: The position is a whole number.' using errcode = 'P0001'; end;
  if v_id is not null then
    select * into o from public.ai_studio_milestones where id = v_id for update;
    if o.id is null or not private.ai_studio_sees_project(o.project_id) then raise exception 'NOT_FOUND: Milestone not found.' using errcode = 'P0001'; end if;
    v_project := o.project_id;
  end if;
  select * into pr from public.ai_studio_projects where id = v_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(pr.id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead plan its milestones.' using errcode = '42501';
  end if;
  if pr.status = 'ARCHIVED' then raise exception 'CONFLICT: This project is archived.' using errcode = 'P0001'; end if;
  if v_id is not null and (p ->> 'version') is distinct from o.version::text then
    raise exception 'CONFLICT: Someone changed this milestone meanwhile. Reload it and try again.' using errcode = 'P0001';
  end if;
  if length(v_title) not between 1 and 200 then raise exception 'VALIDATION_ERROR: Give the milestone a title of at most 200 characters.' using errcode = 'P0001'; end if;
  if length(coalesce(v_desc, '')) > 4000 or length(coalesce(v_criteria, '')) > 4000 then
    raise exception 'VALIDATION_ERROR: The description and the completion criteria have at most 4000 characters each.' using errcode = 'P0001';
  end if;
  if v_pos not between 0 and 10000 then raise exception 'VALIDATION_ERROR: The position is between 0 and 10000.' using errcode = 'P0001'; end if;
  if v_resp is not null and v_resp is distinct from o.responsible_id and not exists (
       select 1 from public.profiles x where x.id = v_resp and x.status = 'ACTIVE' and (x.department_id = private.ai_studio_department() or x.role = 'SUPER_ADMIN')) then
    raise exception 'VALIDATION_ERROR: The person responsible must be an active person of AI Studio, or the Managing Director.' using errcode = 'P0001';
  end if;
  if v_dep is not null then
    if not exists (select 1 from public.ai_studio_milestones d where d.id = v_dep and d.project_id = pr.id) then
      raise exception 'VALIDATION_ERROR: A milestone can wait only for another milestone of the same project.' using errcode = 'P0001';
    end if;
    if v_dep = v_id or exists (
         with recursive c (id) as (select v_dep union select d.depends_on from public.ai_studio_milestones d join c on d.id = c.id where d.depends_on is not null)
         select 1 from c where c.id = v_id) then
      raise exception 'VALIDATION_ERROR: These milestones would wait for each other in a circle.' using errcode = 'P0001';
    end if;
  end if;
  if v_id is null then
    if (select count(*) from public.ai_studio_milestones x where x.project_id = pr.id) >= 100 then
      raise exception 'VALIDATION_ERROR: A project has at most 100 milestones.' using errcode = 'P0001';
    end if;
    insert into public.ai_studio_milestones (project_id, title, description, target_date, responsible_id, criteria, depends_on, position, created_by)
    values (pr.id, v_title, v_desc, v_target, v_resp, v_criteria, v_dep, v_pos, v_me) returning * into m;
  else
    update public.ai_studio_milestones
       set title = v_title, description = v_desc, target_date = v_target, responsible_id = v_resp, criteria = v_criteria, depends_on = v_dep,
           position = v_pos, updated_at = now(), version = version + 1
     where id = o.id returning * into m;
  end if;
  perform private.write_audit(case when v_id is null then 'AI_STUDIO_MILESTONE_CREATED' else 'AI_STUDIO_MILESTONE_CHANGED' end,
    'ai_studio_milestone', m.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', pr.id,
      'before', case when v_id is not null then jsonb_build_object('title', o.title, 'targetDate', o.target_date, 'responsibleId', o.responsible_id, 'dependsOn', o.depends_on) end,
      'after', jsonb_build_object('title', m.title, 'targetDate', m.target_date, 'responsibleId', m.responsible_id, 'dependsOn', m.depends_on)));
  -- the person newly made responsible is told (not when they did it themselves)
  if m.responsible_id is not null and m.responsible_id is distinct from o.responsible_id and m.responsible_id <> v_me then
    perform private.notify(m.responsible_id, 'AI_STUDIO_MILESTONE', format('Milestone for you: %s', m.title),
      format('You are responsible for the milestone "%s" of %s%s.', m.title, pr.name,
             case when m.target_date is not null then ', due ' || to_char(m.target_date, 'DD Mon YYYY') else '' end),
      'ai_studio_milestone', m.id, jsonb_build_object('projectId', pr.id), 'normal');
  end if;
  return private.ai_studio_milestone_json(m);
end $$;
revoke all on function public.ai_studio_milestone_save(jsonb) from public, anon;
grant execute on function public.ai_studio_milestone_save(jsonb) to authenticated;

-- OPEN / DONE / CANCELLED. DONE with tasks still open (or a milestone it waits for not done) needs a reason: an override, audited.
create or replace function public.ai_studio_milestone_set_status(p_id uuid, p_status text, p_version integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  m public.ai_studio_milestones;
  v_open integer;
  v_dep_open boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_from text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  select * into m from public.ai_studio_milestones where id = p_id for update;
  if m.id is null or not private.ai_studio_sees_project(m.project_id) then raise exception 'NOT_FOUND: Milestone not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(m.project_id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead plan its milestones.' using errcode = '42501';
  end if;
  if p_status not in ('OPEN', 'DONE', 'CANCELLED') then raise exception 'VALIDATION_ERROR: Unknown milestone status.' using errcode = 'P0001'; end if;
  if p_version is distinct from m.version then
    raise exception 'CONFLICT: Someone changed this milestone meanwhile. Reload it and try again.' using errcode = 'P0001';
  end if;
  if p_status = m.status then return private.ai_studio_milestone_json(m); end if;
  if length(coalesce(v_reason, '')) > 1000 then raise exception 'VALIDATION_ERROR: The reason has at most 1000 characters.' using errcode = 'P0001'; end if;
  v_from := m.status;
  if p_status = 'DONE' then
    select count(*) into v_open from public.ai_studio_tasks t
     where t.milestone_id = m.id and t.status <> 'COMPLETED' and t.dev_stage is distinct from 'CANCELLED';
    v_dep_open := exists (select 1 from public.ai_studio_milestones d where d.id = m.depends_on and d.status = 'OPEN');
    if (v_open > 0 or v_dep_open) and length(coalesce(v_reason, '')) < 10 then
      raise exception 'VALIDATION_ERROR: %', case when v_open > 0
        then format('%s task%s of this milestone %s not finished. Finish or cancel them, or write why it is done anyway (at least 10 characters).',
                    v_open, case when v_open = 1 then '' else 's' end, case when v_open = 1 then 'is' else 'are' end)
        else 'The milestone this one waits for is not done. Write why this one is done anyway (at least 10 characters).' end using errcode = 'P0001';
    end if;
    update public.ai_studio_milestones
       set status = 'DONE', done_by = v_me, done_at = now(), override_reason = case when v_open > 0 or v_dep_open then v_reason end,
           updated_at = now(), version = version + 1
     where id = m.id returning * into m;
    perform private.write_audit(case when m.override_reason is not null then 'AI_STUDIO_MILESTONE_DONE_OVERRIDE' else 'AI_STUDIO_MILESTONE_DONE' end,
      'ai_studio_milestone', m.id, private.ai_studio_department(), null,
      jsonb_build_object('projectId', m.project_id, 'from', v_from, 'openTasks', v_open, 'waitsForOpen', v_dep_open, 'reason', m.override_reason));
  else
    update public.ai_studio_milestones
       set status = p_status, done_by = null, done_at = null, override_reason = null, updated_at = now(), version = version + 1
     where id = m.id returning * into m;
    perform private.write_audit(case p_status when 'OPEN' then 'AI_STUDIO_MILESTONE_REOPENED' else 'AI_STUDIO_MILESTONE_CANCELLED' end,
      'ai_studio_milestone', m.id, private.ai_studio_department(), null,
      jsonb_build_object('projectId', m.project_id, 'from', v_from, 'reason', v_reason));
  end if;
  return private.ai_studio_milestone_json(m);
end $$;
revoke all on function public.ai_studio_milestone_set_status(uuid, text, integer, text) from public, anon;
grant execute on function public.ai_studio_milestone_set_status(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Sprints
-- ---------------------------------------------------------------------------
-- p: { projectId (new), id + version (a change), name, goal, startDate, endDate, capacityHours, retroNotes }
-- A closed sprint keeps its dates and numbers: only its retrospective notes change.
create or replace function public.ai_studio_sprint_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_project uuid;
  pr public.ai_studio_projects;
  s public.ai_studio_sprints;
  o public.ai_studio_sprints;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_goal text := nullif(btrim(coalesce(p ->> 'goal', '')), '');
  v_retro text := nullif(btrim(coalesce(p ->> 'retroNotes', '')), '');
  v_start date;
  v_end date;
  v_cap numeric;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
    v_project := nullif(p ->> 'projectId', '')::uuid;
  exception when others then raise exception 'VALIDATION_ERROR: An id is malformed.' using errcode = 'P0001'; end;
  begin
    v_start := nullif(p ->> 'startDate', '')::date;
    v_end := nullif(p ->> 'endDate', '')::date;
  exception when others then raise exception 'VALIDATION_ERROR: Enter the start and end as dates.' using errcode = 'P0001'; end;
  begin v_cap := nullif(p ->> 'capacityHours', '')::numeric; exception when others then
    raise exception 'VALIDATION_ERROR: The capacity is a number of hours.' using errcode = 'P0001'; end;
  if v_id is not null then
    select * into o from public.ai_studio_sprints where id = v_id for update;
    if o.id is null or not private.ai_studio_sees_project(o.project_id) then raise exception 'NOT_FOUND: Sprint not found.' using errcode = 'P0001'; end if;
    v_project := o.project_id;
  end if;
  select * into pr from public.ai_studio_projects where id = v_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(pr.id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead plan its sprints.' using errcode = '42501';
  end if;
  if pr.status = 'ARCHIVED' then raise exception 'CONFLICT: This project is archived.' using errcode = 'P0001'; end if;
  if v_id is not null and (p ->> 'version') is distinct from o.version::text then
    raise exception 'CONFLICT: Someone changed this sprint meanwhile. Reload it and try again.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_retro, '')) > 4000 then raise exception 'VALIDATION_ERROR: The retrospective notes have at most 4000 characters.' using errcode = 'P0001'; end if;
  if o.status = 'CLOSED' then
    update public.ai_studio_sprints set retro_notes = v_retro, version = version + 1 where id = o.id returning * into s;
    perform private.write_audit('AI_STUDIO_SPRINT_CHANGED', 'ai_studio_sprint', s.id, private.ai_studio_department(), null,
      jsonb_build_object('projectId', pr.id, 'retroNotes', true));
    return private.ai_studio_sprint_json(s);
  end if;
  if length(v_name) not between 1 and 120 then raise exception 'VALIDATION_ERROR: Give the sprint a name of at most 120 characters.' using errcode = 'P0001'; end if;
  if length(coalesce(v_goal, '')) > 2000 then raise exception 'VALIDATION_ERROR: The goal has at most 2000 characters.' using errcode = 'P0001'; end if;
  if v_start is null or v_end is null then raise exception 'VALIDATION_ERROR: A sprint has a start and an end date.' using errcode = 'P0001'; end if;
  if v_end < v_start then raise exception 'VALIDATION_ERROR: The sprint ends on or after its start.' using errcode = 'P0001'; end if;
  if v_end - v_start > 55 then raise exception 'VALIDATION_ERROR: A sprint lasts at most 8 weeks.' using errcode = 'P0001'; end if;
  if v_cap is not null and (v_cap < 0 or v_cap > 20000) then raise exception 'VALIDATION_ERROR: The capacity is between 0 and 20000 hours.' using errcode = 'P0001'; end if;
  if v_id is null then
    if (select count(*) from public.ai_studio_sprints x where x.project_id = pr.id and x.status = 'PLANNED') >= 20 then
      raise exception 'VALIDATION_ERROR: A project has at most 20 planned sprints.' using errcode = 'P0001';
    end if;
    insert into public.ai_studio_sprints (project_id, name, goal, start_date, end_date, capacity_hours, retro_notes, created_by)
    values (pr.id, v_name, v_goal, v_start, v_end, round(v_cap, 1), v_retro, v_me) returning * into s;
  else
    update public.ai_studio_sprints
       set name = v_name, goal = v_goal, start_date = v_start, end_date = v_end, capacity_hours = round(v_cap, 1), retro_notes = v_retro, version = version + 1
     where id = o.id returning * into s;
  end if;
  perform private.write_audit(case when v_id is null then 'AI_STUDIO_SPRINT_CREATED' else 'AI_STUDIO_SPRINT_CHANGED' end,
    'ai_studio_sprint', s.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', pr.id,
      'before', case when v_id is not null then jsonb_build_object('name', o.name, 'startDate', o.start_date, 'endDate', o.end_date, 'capacityHours', o.capacity_hours) end,
      'after', jsonb_build_object('name', s.name, 'startDate', s.start_date, 'endDate', s.end_date, 'capacityHours', s.capacity_hours)));
  return private.ai_studio_sprint_json(s);
end $$;
revoke all on function public.ai_studio_sprint_save(jsonb) from public, anon;
grant execute on function public.ai_studio_sprint_save(jsonb) to authenticated;

create or replace function public.ai_studio_sprint_start(p_id uuid, p_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.ai_studio_sprints;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  select * into s from public.ai_studio_sprints where id = p_id for update;
  if s.id is null or not private.ai_studio_sees_project(s.project_id) then raise exception 'NOT_FOUND: Sprint not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(s.project_id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead plan its sprints.' using errcode = '42501';
  end if;
  if p_version is distinct from s.version then raise exception 'CONFLICT: Someone changed this sprint meanwhile. Reload it and try again.' using errcode = 'P0001'; end if;
  if s.status <> 'PLANNED' then raise exception 'CONFLICT: Only a planned sprint can start.' using errcode = 'P0001'; end if;
  -- one running sprint per project (the unique index says so too, for two people starting two sprints at the same moment)
  if exists (select 1 from public.ai_studio_sprints x where x.project_id = s.project_id and x.status = 'ACTIVE') then
    raise exception 'CONFLICT: Another sprint of this project is running. Close it first.' using errcode = 'P0001';
  end if;
  update public.ai_studio_sprints set status = 'ACTIVE', started_at = now(), started_by = auth.uid(), version = version + 1 where id = s.id returning * into s;
  perform private.write_audit('AI_STUDIO_SPRINT_STARTED', 'ai_studio_sprint', s.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', s.project_id, 'tasks', (select count(*) from public.ai_studio_tasks t where t.sprint_id = s.id)));
  return private.ai_studio_sprint_json(s);
exception when unique_violation then
  raise exception 'CONFLICT: Another sprint of this project is running. Close it first.' using errcode = 'P0001';
end $$;
revoke all on function public.ai_studio_sprint_start(uuid, integer) from public, anon;
grant execute on function public.ai_studio_sprint_start(uuid, integer) to authenticated;

-- Closes the running sprint: its numbers are frozen, the unfinished tasks move to p_next (a planned sprint of the same project) or out of
-- any sprint (p_next null); each moved task remembers the sprint it came from and gets a history entry.
create or replace function public.ai_studio_sprint_close(p_id uuid, p_version integer, p_next uuid, p_retro text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  s public.ai_studio_sprints;
  nx public.ai_studio_sprints;
  v_stats jsonb;
  v_carried integer;
  v_name text;
  v_retro text := nullif(btrim(coalesce(p_retro, '')), '');
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  select * into s from public.ai_studio_sprints where id = p_id for update;
  if s.id is null or not private.ai_studio_sees_project(s.project_id) then raise exception 'NOT_FOUND: Sprint not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(s.project_id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead plan its sprints.' using errcode = '42501';
  end if;
  if p_version is distinct from s.version then raise exception 'CONFLICT: Someone changed this sprint meanwhile. Reload it and try again.' using errcode = 'P0001'; end if;
  if s.status <> 'ACTIVE' then raise exception 'CONFLICT: Only a running sprint can be closed.' using errcode = 'P0001'; end if;
  if length(coalesce(v_retro, '')) > 4000 then raise exception 'VALIDATION_ERROR: The retrospective notes have at most 4000 characters.' using errcode = 'P0001'; end if;
  if p_next is not null then
    select * into nx from public.ai_studio_sprints where id = p_next for update;
    if nx.id is null or nx.project_id <> s.project_id or nx.status <> 'PLANNED' then
      raise exception 'VALIDATION_ERROR: Unfinished tasks move to a planned sprint of the same project.' using errcode = 'P0001';
    end if;
  end if;
  -- frozen before anything moves: what the sprint held when it ended
  select jsonb_build_object(
           'total', count(*) filter (where t.dev_stage is distinct from 'CANCELLED'),
           'done', count(*) filter (where t.dev_stage is distinct from 'CANCELLED' and t.status = 'COMPLETED'),
           'cancelled', count(*) filter (where t.dev_stage = 'CANCELLED'),
           'carried', count(*) filter (where t.dev_stage is distinct from 'CANCELLED' and t.status <> 'COMPLETED'),
           'carriedIn', count(*) filter (where t.carried_over_from is not null),
           'blocked', count(*) filter (where t.dev_stage is distinct from 'CANCELLED' and t.status <> 'COMPLETED'
                                         and exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null)),
           'committedHours', coalesce(sum(t.estimate_hours) filter (where t.dev_stage is distinct from 'CANCELLED'), 0),
           'doneHours', coalesce(sum(t.estimate_hours) filter (where t.dev_stage is distinct from 'CANCELLED' and t.status = 'COMPLETED'), 0),
           'capacityHours', s.capacity_hours,
           'progress', coalesce(round(avg(t.progress) filter (where t.dev_stage is distinct from 'CANCELLED')), 0),
           'movedTo', case when nx.id is not null then jsonb_build_object('id', nx.id, 'name', nx.name) end,
           'closedOn', private.ai_studio_today())
    into v_stats
    from public.ai_studio_tasks t where t.sprint_id = s.id;
  select full_name into v_name from public.profiles where id = v_me;
  with moved as (
    update public.ai_studio_tasks t set sprint_id = nx.id, carried_over_from = s.id
     where t.sprint_id = s.id and t.status <> 'COMPLETED' and t.dev_stage is distinct from 'CANCELLED'
    returning t.id, t.status, t.progress
  ), hist as (
    insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
    select mv.id, v_me, v_name, 'EDITED', mv.status, mv.progress, null,
           jsonb_build_object('sprint', jsonb_build_object('from', s.name, 'to', nx.name, 'carried', true))
      from moved mv
    returning 1
  )
  select count(*) into v_carried from hist;
  update public.ai_studio_sprints
     set status = 'CLOSED', closed_at = now(), closed_by = v_me, summary = v_stats, retro_notes = coalesce(v_retro, retro_notes), version = version + 1
   where id = s.id returning * into s;
  perform private.write_audit('AI_STUDIO_SPRINT_CLOSED', 'ai_studio_sprint', s.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', s.project_id, 'summary', v_stats, 'carried', v_carried, 'movedTo', nx.id));
  return private.ai_studio_sprint_json(s);
end $$;
revoke all on function public.ai_studio_sprint_close(uuid, integer, uuid, text) from public, anon;
grant execute on function public.ai_studio_sprint_close(uuid, integer, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. A task's place in the plan
-- ---------------------------------------------------------------------------
-- for the task window: where the task is, and (for a planner) the open milestones and the sprints not closed that it can go to
create or replace function public.ai_studio_task_plan(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
  v_plan boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  v_plan := private.ai_studio_can_plan(t.project_id)
            and exists (select 1 from public.ai_studio_projects pr where pr.id = t.project_id and pr.status <> 'ARCHIVED');
  return jsonb_build_object(
    'taskId', t.id,
    'milestone', (select jsonb_build_object('id', m.id, 'title', m.title, 'status', m.status, 'targetDate', m.target_date)
                    from public.ai_studio_milestones m where m.id = t.milestone_id),
    'sprint', (select jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'startDate', s.start_date, 'endDate', s.end_date)
                 from public.ai_studio_sprints s where s.id = t.sprint_id),
    'carriedOverFrom', (select s.name from public.ai_studio_sprints s where s.id = t.carried_over_from),
    'canPlan', v_plan,
    'milestones', case when v_plan then coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'targetDate', m.target_date)
                                                                    order by m.position, m.target_date nulls last, m.created_at)
                                                    from public.ai_studio_milestones m where m.project_id = t.project_id and m.status = 'OPEN'), '[]'::jsonb)
                       else '[]'::jsonb end,
    'sprints', case when v_plan then coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'startDate', s.start_date, 'endDate', s.end_date)
                                                                 order by s.status = 'PLANNED', s.start_date)
                                                 from public.ai_studio_sprints s where s.project_id = t.project_id and s.status <> 'CLOSED'), '[]'::jsonb)
                    else '[]'::jsonb end);
end $$;
revoke all on function public.ai_studio_task_plan(uuid) from public, anon;
grant execute on function public.ai_studio_task_plan(uuid) to authenticated;

-- p: { milestoneId?, sprintId? } (a key present changes it; null or '' takes the task out). The same plan again changes nothing.
create or replace function public.ai_studio_task_plan_set(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  v_ms uuid;
  v_sp uuid;
  m_old public.ai_studio_milestones;
  m_new public.ai_studio_milestones;
  s_old public.ai_studio_sprints;
  s_new public.ai_studio_sprints;
  v_details jsonb := '{}'::jsonb;
  v_name text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(t.project_id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead put tasks in milestones and sprints.' using errcode = '42501';
  end if;
  if exists (select 1 from public.ai_studio_projects pr where pr.id = t.project_id and pr.status = 'ARCHIVED') then
    raise exception 'CONFLICT: This project is archived.' using errcode = 'P0001';
  end if;
  begin
    v_ms := case when p ? 'milestoneId' then nullif(p ->> 'milestoneId', '')::uuid else t.milestone_id end;
    v_sp := case when p ? 'sprintId' then nullif(p ->> 'sprintId', '')::uuid else t.sprint_id end;
  exception when others then raise exception 'VALIDATION_ERROR: An id is malformed.' using errcode = 'P0001'; end;
  if v_ms is distinct from t.milestone_id then
    select * into m_old from public.ai_studio_milestones where id = t.milestone_id;
    if v_ms is not null then
      select * into m_new from public.ai_studio_milestones where id = v_ms;
      if m_new.id is null or m_new.project_id <> t.project_id then
        raise exception 'VALIDATION_ERROR: Choose a milestone of the task''s project.' using errcode = 'P0001';
      end if;
      if m_new.status <> 'OPEN' then raise exception 'CONFLICT: That milestone is %: reopen it first.', lower(m_new.status) using errcode = 'P0001'; end if;
    end if;
    v_details := v_details || jsonb_build_object('milestone', jsonb_build_object('from', m_old.title, 'to', m_new.title));
  end if;
  if v_sp is distinct from t.sprint_id then
    select * into s_old from public.ai_studio_sprints where id = t.sprint_id;
    if v_sp is not null then
      select * into s_new from public.ai_studio_sprints where id = v_sp;
      if s_new.id is null or s_new.project_id <> t.project_id then
        raise exception 'VALIDATION_ERROR: Choose a sprint of the task''s project.' using errcode = 'P0001';
      end if;
      if s_new.status = 'CLOSED' then raise exception 'CONFLICT: That sprint is closed.' using errcode = 'P0001'; end if;
    end if;
    v_details := v_details || jsonb_build_object('sprint', jsonb_build_object('from', s_old.name, 'to', s_new.name));
  end if;
  if v_details = '{}'::jsonb then return public.ai_studio_task_plan(t.id); end if;
  update public.ai_studio_tasks set milestone_id = v_ms, sprint_id = v_sp where id = t.id returning * into t;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_name, 'EDITED', t.status, t.progress, null, v_details);
  perform private.write_audit('AI_STUDIO_TASK_PLANNED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', t.project_id, 'milestoneFrom', m_old.id, 'milestoneTo', v_ms, 'sprintFrom', s_old.id, 'sprintTo', v_sp));
  return public.ai_studio_task_plan(t.id);
end $$;
revoke all on function public.ai_studio_task_plan_set(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_task_plan_set(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

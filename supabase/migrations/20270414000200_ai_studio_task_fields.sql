-- =============================================================================
-- AI Studio developer management, Phase 2a: project codes, task IDs (CRM-0142), task types and the structured task fields
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §7.1, §8.2, §8.3, §8.4; audit finding AS-06).
-- Run after 20270414000100_ai_studio_home.sql. Safe to run twice; no temporary tables; nothing is deleted; every new column is nullable or has
-- a default, so the app deployed before this runs keeps working, and this runs under the older app.
--
-- Projects  + code (2-10 capitals / digits, unique, can change only while none of the project's tasks has an ID), business objective, owner,
--             lead, start date, priority, repository links (up to 5 labelled http(s) links), next_task_number.
--             Codes are set here only for the three projects whose names match exactly (AI CRM -> CRM, AIQR -> AIQR, AI Website -> AIW), and only
--             when no project uses that code yet; the Managing Director sets the others (owner's decision).
-- Tasks     + task_key / task_number (given on insert by a trigger from the project's counter; the row lock on the project serialises
--             concurrent inserts; stable for life), task_type, complexity, estimate_hours, business_objective, acceptance_criteria (a list),
--             tech (the optional technical sections), start_date, original_due_date, version (bumped by every update: optimistic
--             concurrency), client_request_id (unique per giver: a double click or a retry returns the first task, AS-06).
--             When a project first gets a code, its existing tasks get IDs in creation order.
-- Functions ai_studio_task_create (the assign form with the new fields, idempotent; the existing ai_studio_task_assign keeps every rule),
--           ai_studio_task_details_save (edit the new fields, with the version), ai_studio_project_details_save, ai_studio_task_resolve
--           (an ID or a uuid -> the task the caller may see); task rows, task details and the project list carry the new fields.
--
-- Rollback (only if no task ID is relied on yet):
--   drop function if exists public.ai_studio_task_create(jsonb), public.ai_studio_task_details_save(uuid, jsonb, integer),
--     public.ai_studio_project_details_save(uuid, jsonb), public.ai_studio_task_resolve(text), private.ai_studio_task_fields(jsonb),
--     private.ai_studio_url_ok(text), private.ai_studio_key_of(text, integer);
--   drop trigger if exists ai_studio_tasks_key on public.ai_studio_tasks; drop trigger if exists ai_studio_tasks_version on public.ai_studio_tasks;
--   drop trigger if exists ai_studio_projects_code on public.ai_studio_projects;
--   then run again private.ai_studio_task_row, public.ai_studio_task_get and public.ai_studio_projects_list from 20270221000100.
--   The new columns can stay (nothing older reads them).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.ai_studio_projects add column if not exists code text;
alter table public.ai_studio_projects add column if not exists business_objective text;
alter table public.ai_studio_projects add column if not exists owner_id uuid references public.profiles (id) on delete set null;
alter table public.ai_studio_projects add column if not exists lead_id uuid references public.profiles (id) on delete set null;
alter table public.ai_studio_projects add column if not exists start_date date;
alter table public.ai_studio_projects add column if not exists priority text;
alter table public.ai_studio_projects add column if not exists repository_links jsonb not null default '[]'::jsonb;
alter table public.ai_studio_projects add column if not exists next_task_number integer not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_projects_code_format') then
    alter table public.ai_studio_projects add constraint ai_studio_projects_code_format check (code is null or code ~ '^[A-Z][A-Z0-9]{1,9}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_projects_details_shape') then
    alter table public.ai_studio_projects add constraint ai_studio_projects_details_shape check (
      (business_objective is null or length(business_objective) <= 2000)
      and (priority is null or priority in ('LOW', 'MEDIUM', 'HIGH', 'URGENT'))
      and jsonb_typeof(repository_links) = 'array' and jsonb_array_length(repository_links) <= 5
      and next_task_number >= 0);
  end if;
end $$;
create unique index if not exists ai_studio_projects_code_uidx on public.ai_studio_projects (code) where code is not null;

alter table public.ai_studio_tasks add column if not exists task_key text;
alter table public.ai_studio_tasks add column if not exists task_number integer;
alter table public.ai_studio_tasks add column if not exists task_type text;
alter table public.ai_studio_tasks add column if not exists complexity text;
alter table public.ai_studio_tasks add column if not exists estimate_hours numeric(6, 1);
alter table public.ai_studio_tasks add column if not exists business_objective text;
alter table public.ai_studio_tasks add column if not exists acceptance_criteria jsonb;
alter table public.ai_studio_tasks add column if not exists tech jsonb;
alter table public.ai_studio_tasks add column if not exists start_date date;
alter table public.ai_studio_tasks add column if not exists original_due_date date;
alter table public.ai_studio_tasks add column if not exists version integer not null default 1;
alter table public.ai_studio_tasks add column if not exists client_request_id text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_tasks_fields_shape') then
    alter table public.ai_studio_tasks add constraint ai_studio_tasks_fields_shape check (
      (task_type is null or task_type in ('FEATURE', 'BUG_FIX', 'IMPROVEMENT', 'UI_UX', 'RESEARCH', 'TESTING', 'SECURITY', 'INFRASTRUCTURE',
                                          'REFACTORING', 'DOCUMENTATION', 'MAINTENANCE', 'TECH_DEBT'))
      and (complexity is null or complexity in ('SMALL', 'MEDIUM', 'LARGE', 'COMPLEX'))
      and (estimate_hours is null or estimate_hours between 0.5 and 999)
      and (business_objective is null or length(business_objective) <= 2000)
      and (acceptance_criteria is null or (jsonb_typeof(acceptance_criteria) = 'array' and jsonb_array_length(acceptance_criteria) <= 20))
      and (tech is null or (jsonb_typeof(tech) = 'object' and octet_length(tech::text) <= 40000))
      and (client_request_id is null or client_request_id ~ '^[A-Za-z0-9_-]{8,80}$')
      and version >= 1);
  end if;
end $$;
create unique index if not exists ai_studio_tasks_key_uidx on public.ai_studio_tasks (task_key) where task_key is not null;
create unique index if not exists ai_studio_tasks_request_uidx on public.ai_studio_tasks (assigned_by, client_request_id) where client_request_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Task IDs: the project's counter, on insert; existing tasks when a project first gets a code; the version on every update
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_key_of(p_code text, p_number integer)
returns text language sql immutable set search_path = '' as $$
  select p_code || '-' || case when p_number < 10000 then lpad(p_number::text, 4, '0') else p_number::text end
$$;
revoke all on function private.ai_studio_key_of(text, integer) from public, anon, authenticated;

create or replace function private.tg_ai_studio_task_key()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_n integer;
begin
  if new.task_key is not null then return new; end if;
  -- the row lock taken by this update serialises two tasks created at the same moment for the same project
  update public.ai_studio_projects set next_task_number = next_task_number + 1
   where id = new.project_id and code is not null
   returning code, next_task_number into v_code, v_n;
  if v_code is not null then
    new.task_number := v_n;
    new.task_key := private.ai_studio_key_of(v_code, v_n);
  end if;
  new.original_due_date := coalesce(new.original_due_date, new.due_date);
  return new;
end $$;
revoke all on function private.tg_ai_studio_task_key() from public, anon, authenticated;
drop trigger if exists ai_studio_tasks_key on public.ai_studio_tasks;
create trigger ai_studio_tasks_key before insert on public.ai_studio_tasks for each row execute function private.tg_ai_studio_task_key();

create or replace function private.tg_ai_studio_task_version()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- every change of a task counts as a new version (a screen that loaded an older one is told, instead of overwriting)
  if new.version = old.version then new.version := old.version + 1; end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_task_version() from public, anon, authenticated;
drop trigger if exists ai_studio_tasks_version on public.ai_studio_tasks;
create trigger ai_studio_tasks_version before update on public.ai_studio_tasks for each row execute function private.tg_ai_studio_task_version();

-- a project's code: set once, while none of its tasks has an ID; when set, the existing tasks get IDs in creation order
create or replace function private.tg_ai_studio_project_code()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_n integer;
begin
  if new.code is not distinct from old.code then return new; end if;
  if exists (select 1 from public.ai_studio_tasks t where t.project_id = new.id and t.task_key is not null) then
    raise exception 'CONFLICT: The project code cannot change: its tasks already have IDs (%-...).', old.code using errcode = 'P0001';
  end if;
  if new.code is null then new.next_task_number := 0; return new; end if;
  with ordered as (
    select t.id, row_number() over (order by t.created_at, t.id)::int as n from public.ai_studio_tasks t where t.project_id = new.id)
  update public.ai_studio_tasks t set task_number = o.n, task_key = private.ai_studio_key_of(new.code, o.n)
    from ordered o where o.id = t.id;
  get diagnostics v_n = row_count;
  new.next_task_number := v_n;
  return new;
end $$;
revoke all on function private.tg_ai_studio_project_code() from public, anon, authenticated;
drop trigger if exists ai_studio_projects_code on public.ai_studio_projects;
create trigger ai_studio_projects_code before update of code on public.ai_studio_projects for each row execute function private.tg_ai_studio_project_code();

-- codes for the three existing projects whose names match exactly (no other project is touched; a code already in use is not taken again)
update public.ai_studio_projects p set code = v.code
  from (values ('AI CRM', 'CRM'), ('AIQR', 'AIQR'), ('AI Website', 'AIW')) v(name, code)
 where p.name = v.name and p.code is null
   and not exists (select 1 from public.ai_studio_projects x where x.code = v.code);

-- ---------------------------------------------------------------------------
-- 3. The new task fields: one checker for create and edit (the browser's values are checked again here)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_url_ok(p text)
returns boolean language sql immutable set search_path = '' as $$
  select p is not null and length(p) <= 500 and p ~* '^https?://[^\s<>"]+$'
$$;
revoke all on function private.ai_studio_url_ok(text) from public, anon, authenticated;

-- p: { taskType, complexity, estimateHours, businessObjective, acceptanceCriteria: [text], tech: {...}, startDate }
-- Returns the normalised values; refuses anything malformed with a message for the person.
create or replace function private.ai_studio_task_fields(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_type text := nullif(btrim(coalesce(p ->> 'taskType', '')), '');
  v_cx text := nullif(btrim(coalesce(p ->> 'complexity', '')), '');
  v_est numeric;
  v_obj text := nullif(btrim(coalesce(p ->> 'businessObjective', '')), '');
  v_ac jsonb := '[]'::jsonb;
  v_tech jsonb := '{}'::jsonb;
  v_item jsonb;
  v_text text;
  v_key text;
  v_start date;
begin
  if v_type is not null and v_type not in ('FEATURE', 'BUG_FIX', 'IMPROVEMENT', 'UI_UX', 'RESEARCH', 'TESTING', 'SECURITY', 'INFRASTRUCTURE',
                                           'REFACTORING', 'DOCUMENTATION', 'MAINTENANCE', 'TECH_DEBT') then
    raise exception 'VALIDATION_ERROR: Choose a task type from the list.' using errcode = 'P0001';
  end if;
  if v_cx is not null and v_cx not in ('SMALL', 'MEDIUM', 'LARGE', 'COMPLEX') then
    raise exception 'VALIDATION_ERROR: Choose the complexity: Small, Medium, Large or Complex.' using errcode = 'P0001';
  end if;
  if nullif(p ->> 'estimateHours', '') is not null then
    begin v_est := round((p ->> 'estimateHours')::numeric, 1); exception when others then
      raise exception 'VALIDATION_ERROR: Enter the estimate in hours (for example 6 or 2.5).' using errcode = 'P0001'; end;
    if v_est < 0.5 or v_est > 999 then raise exception 'VALIDATION_ERROR: The estimate must be between 0.5 and 999 hours.' using errcode = 'P0001'; end if;
  end if;
  if v_obj is not null and length(v_obj) > 2000 then raise exception 'VALIDATION_ERROR: The business objective can have at most 2000 characters.' using errcode = 'P0001'; end if;
  if p ? 'acceptanceCriteria' and jsonb_typeof(p -> 'acceptanceCriteria') = 'array' then
    if jsonb_array_length(p -> 'acceptanceCriteria') > 20 then raise exception 'VALIDATION_ERROR: Up to 20 acceptance criteria.' using errcode = 'P0001'; end if;
    for v_item in select * from jsonb_array_elements(p -> 'acceptanceCriteria') loop
      v_text := nullif(btrim(case jsonb_typeof(v_item) when 'string' then v_item #>> '{}' when 'object' then v_item ->> 'text' end), '');
      continue when v_text is null;
      if length(v_text) > 300 then raise exception 'VALIDATION_ERROR: Each acceptance criterion can have at most 300 characters.' using errcode = 'P0001'; end if;
      v_ac := v_ac || jsonb_build_array(jsonb_build_object('text', v_text));
    end loop;
  elsif p ? 'acceptanceCriteria' and jsonb_typeof(p -> 'acceptanceCriteria') <> 'null' then
    raise exception 'VALIDATION_ERROR: The acceptance criteria are a list.' using errcode = 'P0001';
  end if;
  if p ? 'tech' and jsonb_typeof(p -> 'tech') = 'object' then
    for v_key in select * from jsonb_object_keys(p -> 'tech') loop
      if v_key in ('existingBehaviour', 'expectedBehaviour', 'technicalRequirements', 'references', 'implementationNotes') then
        v_text := nullif(btrim(coalesce(p -> 'tech' ->> v_key, '')), '');
        if v_text is not null then
          if length(v_text) > 4000 then raise exception 'VALIDATION_ERROR: Each technical section can have at most 4000 characters.' using errcode = 'P0001'; end if;
          v_tech := v_tech || jsonb_build_object(v_key, v_text);
        end if;
      elsif v_key in ('repositoryUrl') then
        v_text := nullif(btrim(coalesce(p -> 'tech' ->> v_key, '')), '');
        if v_text is not null then
          if not private.ai_studio_url_ok(v_text) then raise exception 'VALIDATION_ERROR: The repository link must start with http:// or https://.' using errcode = 'P0001'; end if;
          v_tech := v_tech || jsonb_build_object(v_key, v_text);
        end if;
      elsif v_key = 'branch' then
        v_text := nullif(btrim(coalesce(p -> 'tech' ->> v_key, '')), '');
        if v_text is not null then
          if length(v_text) > 200 or v_text !~ '^[A-Za-z0-9._/-]+$' then raise exception 'VALIDATION_ERROR: Enter the branch name only (letters, digits, . _ / -).' using errcode = 'P0001'; end if;
          v_tech := v_tech || jsonb_build_object(v_key, v_text);
        end if;
      elsif v_key in ('pullRequestLinks', 'documentationLinks') then
        if jsonb_typeof(p -> 'tech' -> v_key) = 'array' and jsonb_array_length(p -> 'tech' -> v_key) > 0 then
          if jsonb_array_length(p -> 'tech' -> v_key) > 5 then raise exception 'VALIDATION_ERROR: Up to 5 links in each list.' using errcode = 'P0001'; end if;
          if exists (select 1 from jsonb_array_elements_text(p -> 'tech' -> v_key) x where not private.ai_studio_url_ok(btrim(x))) then
            raise exception 'VALIDATION_ERROR: Every link must start with http:// or https://.' using errcode = 'P0001';
          end if;
          v_tech := v_tech || jsonb_build_object(v_key, (select jsonb_agg(btrim(x)) from jsonb_array_elements_text(p -> 'tech' -> v_key) x));
        end if;
      else
        raise exception 'VALIDATION_ERROR: Unknown technical section "%".', v_key using errcode = 'P0001';
      end if;
    end loop;
  end if;
  if nullif(p ->> 'startDate', '') is not null then
    begin v_start := (p ->> 'startDate')::date; exception when others then
      raise exception 'VALIDATION_ERROR: Enter the start date as a date.' using errcode = 'P0001'; end;
  end if;
  return jsonb_build_object('taskType', v_type, 'complexity', v_cx, 'estimateHours', v_est, 'businessObjective', v_obj,
    'acceptanceCriteria', case when jsonb_array_length(v_ac) > 0 then v_ac end, 'tech', case when v_tech <> '{}'::jsonb then v_tech end,
    'startDate', v_start);
end $$;
revoke all on function private.ai_studio_task_fields(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. What a task row, the task window and the project list show
-- ---------------------------------------------------------------------------
-- 20270221000100's row + the ID, type, complexity, estimate and version (small fields: the lists show them)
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
    -- 20270414000200
    'taskKey', t.task_key, 'taskType', t.task_type, 'complexity', t.complexity, 'estimateHours', t.estimate_hours, 'version', t.version)
    from public.ai_studio_projects pr
    join public.profiles a on a.id = t.assignee_id
    left join public.profiles b on b.id = t.assigned_by
   where pr.id = t.project_id
$$;
revoke all on function private.ai_studio_task_row(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_row(public.ai_studio_tasks) to authenticated, service_role;

-- 20270221000100's task window + the structured fields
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
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'status', u.status, 'progress', u.progress, 'note', u.note,
                                                               'authorName', u.author_name, 'createdAt', u.created_at, 'details', u.details) order by u.seq desc)
                           from public.ai_studio_task_updates u where u.task_id = t.id), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_task_get(uuid) from public, anon;
grant execute on function public.ai_studio_task_get(uuid) to authenticated;

-- 20270221000100's project list + the code and the new details
create or replace function public.ai_studio_projects_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
                  from public.ai_studio_tasks t where t.project_id = pr.id and private.ai_studio_can_see_task(t)),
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
end $$;
revoke all on function public.ai_studio_projects_list() from public, anon;
grant execute on function public.ai_studio_projects_list() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Creating a task with the new fields, once (AS-06)
-- ---------------------------------------------------------------------------
-- p: { projectId, assigneeId, title, description, priority, dueDate, links, clientRequestId, ...the fields of ai_studio_task_fields }
-- Every rule of the earlier form (who may give whom a task, cross-team, notifications, audit) is ai_studio_task_assign's, called here unchanged.
create or replace function public.ai_studio_task_create(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
  v_req text := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  v_f jsonb;
  v_due date;
  v_row jsonb;
  t public.ai_studio_tasks;
begin
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then
    raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001';
  end if;
  v_f := private.ai_studio_task_fields(p);
  if v_req is not null then
    -- two clicks (or a retry after a lost answer) with the same key wait for each other here; the second returns the first task
    perform pg_advisory_xact_lock(hashtextextended('ai_studio_task_create:' || v_me::text || ':' || v_req, 0));
    select * into t from public.ai_studio_tasks where assigned_by = v_me and client_request_id = v_req;
    if t.id is not null then return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', true); end if;
  end if;
  begin v_due := nullif(p ->> 'dueDate', '')::date; exception when others then
    raise exception 'VALIDATION_ERROR: Enter the deadline as a date.' using errcode = 'P0001'; end;
  v_row := public.ai_studio_task_assign(nullif(p ->> 'projectId', '')::uuid, nullif(p ->> 'assigneeId', '')::uuid, p ->> 'title', p ->> 'description',
                                        p ->> 'priority', v_due,
                                        -- the form sends its links as attachments (the API's name); links is accepted too
                                        case when jsonb_typeof(p -> 'attachments') = 'array' then p -> 'attachments'
                                             when jsonb_typeof(p -> 'links') = 'array' then p -> 'links' end);
  update public.ai_studio_tasks set client_request_id = v_req, task_type = v_f ->> 'taskType', complexity = v_f ->> 'complexity',
         estimate_hours = (v_f ->> 'estimateHours')::numeric, business_objective = v_f ->> 'businessObjective',
         acceptance_criteria = nullif(v_f -> 'acceptanceCriteria', 'null'::jsonb), tech = nullif(v_f -> 'tech', 'null'::jsonb),
         start_date = (v_f ->> 'startDate')::date
   where id = (v_row ->> 'id')::uuid
   returning * into t;
  return private.ai_studio_task_row(t) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_task_create(jsonb) from public, anon;
grant execute on function public.ai_studio_task_create(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Editing the new fields (p carries the whole set: an absent field is cleared; the same people who may edit the task: private.ai_studio_can_edit_task), with the version the screen loaded
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_details_save(p_task uuid, p jsonb, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  v_me uuid := auth.uid();
  v_f jsonb := private.ai_studio_task_fields(p);
  t public.ai_studio_tasks;
  v_changes jsonb := '{}'::jsonb;
  v_by text;
  k text;
  v_old jsonb;
begin
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_can_see_task(t) or (v_role = 'LEAD' and t.assignee_id = v_me) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001';
  end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot be changed.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_edit_task(t) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can change it.' using errcode = '42501';
  end if;
  if p_expected_version is not null and p_expected_version <> t.version then
    raise exception 'CONFLICT: Someone changed this task while you were editing it. Load the latest version and try again.' using errcode = 'P0001';
  end if;
  v_old := jsonb_build_object('taskType', t.task_type, 'complexity', t.complexity, 'estimateHours', t.estimate_hours, 'businessObjective', t.business_objective,
                              'acceptanceCriteria', t.acceptance_criteria, 'tech', t.tech, 'startDate', t.start_date);
  for k in select * from jsonb_object_keys(v_f) loop
    if (v_old -> k) is distinct from (v_f -> k) and not ((v_old -> k) = 'null'::jsonb and (v_f -> k) = 'null'::jsonb) then
      -- the long texts are not copied into the history: only that they changed
      v_changes := v_changes || jsonb_build_object(k, case when k in ('taskType', 'complexity', 'estimateHours', 'startDate')
                                                           then jsonb_build_object('from', v_old -> k, 'to', v_f -> k) else '"changed"'::jsonb end);
    end if;
  end loop;
  if v_changes = '{}'::jsonb then return private.ai_studio_task_row(t); end if;
  update public.ai_studio_tasks set task_type = v_f ->> 'taskType', complexity = v_f ->> 'complexity', estimate_hours = (v_f ->> 'estimateHours')::numeric,
         business_objective = v_f ->> 'businessObjective', acceptance_criteria = nullif(v_f -> 'acceptanceCriteria', 'null'::jsonb),
         tech = nullif(v_f -> 'tech', 'null'::jsonb), start_date = (v_f ->> 'startDate')::date
   where id = t.id returning * into t;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_by, 'EDITED', t.status, t.progress, 'Task details changed.', v_changes);
  perform private.write_audit('AI_STUDIO_TASK_DETAILS_EDITED', 'ai_studio_task', t.id, private.ai_studio_department(), null, jsonb_build_object('changes', v_changes));
  return private.ai_studio_task_row(t);
end $$;
revoke all on function public.ai_studio_task_details_save(uuid, jsonb, integer) from public, anon;
grant execute on function public.ai_studio_task_details_save(uuid, jsonb, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. A task by its ID (CRM-0142) or its uuid: the one the caller may see, else NOT_FOUND (the same answer for "not there" and "not yours")
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_resolve(p_ref text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_ref text := upper(btrim(coalesce(p_ref, '')));
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if v_ref ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then
    select * into t from public.ai_studio_tasks where id = v_ref::uuid;
  elsif v_ref ~ '^[A-Z][A-Z0-9]{1,9}-[0-9]{1,9}$' then
    select * into t from public.ai_studio_tasks where task_key = v_ref;
  end if;
  if t.id is null or not private.ai_studio_can_see_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return t.id;
end $$;
revoke all on function public.ai_studio_task_resolve(text) from public, anon;
grant execute on function public.ai_studio_task_resolve(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The project's new details (the Managing Director / a Department Head, as for the project itself)
-- ---------------------------------------------------------------------------
-- p: { code, businessObjective, ownerId, leadId, startDate, priority, repositoryLinks: [{ label, url }] }; a key that is absent is left as it is
create or replace function public.ai_studio_project_details_save(p_project uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_dept uuid := private.ai_studio_department();
  pr public.ai_studio_projects;
  o public.ai_studio_projects;
  v_code text;
  v_obj text;
  v_owner uuid;
  v_lead uuid;
  v_start date;
  v_priority text;
  v_links jsonb;
  v_changes jsonb := '{}'::jsonb;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD']);
  select * into pr from public.ai_studio_projects where id = p_project for update;
  if pr.id is null then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  o := pr;
  v_code := case when p ? 'code' then nullif(upper(btrim(coalesce(p ->> 'code', ''))), '') else pr.code end;
  if v_code is not null and v_code !~ '^[A-Z][A-Z0-9]{1,9}$' then
    raise exception 'VALIDATION_ERROR: The project code is 2 to 10 capital letters or digits, starting with a letter (for example CRM).' using errcode = 'P0001';
  end if;
  if v_code is not null and v_code is distinct from pr.code and exists (select 1 from public.ai_studio_projects x where x.code = v_code and x.id <> pr.id) then
    raise exception 'CONFLICT: The code % is used by another project.', v_code using errcode = 'P0001';
  end if;
  v_obj := case when p ? 'businessObjective' then nullif(btrim(coalesce(p ->> 'businessObjective', '')), '') else pr.business_objective end;
  if v_obj is not null and length(v_obj) > 2000 then raise exception 'VALIDATION_ERROR: The business objective can have at most 2000 characters.' using errcode = 'P0001'; end if;
  v_owner := case when p ? 'ownerId' then nullif(p ->> 'ownerId', '')::uuid else pr.owner_id end;
  if v_owner is not null and v_owner is distinct from pr.owner_id and not exists (
       select 1 from public.profiles x where x.id = v_owner and x.status = 'ACTIVE' and (x.department_id = v_dept or x.role = 'SUPER_ADMIN')) then
    raise exception 'VALIDATION_ERROR: The owner must be an active person of AI Studio, or the Managing Director.' using errcode = 'P0001';
  end if;
  v_lead := case when p ? 'leadId' then nullif(p ->> 'leadId', '')::uuid else pr.lead_id end;
  if v_lead is not null and v_lead is distinct from pr.lead_id and not exists (
       select 1 from public.profiles x where x.id = v_lead and x.status = 'ACTIVE' and x.department_id = v_dept and x.role = 'TEAM_HEAD') then
    raise exception 'VALIDATION_ERROR: The project lead must be an active AI Studio Team Lead.' using errcode = 'P0001';
  end if;
  begin v_start := case when p ? 'startDate' then nullif(p ->> 'startDate', '')::date else pr.start_date end; exception when others then
    raise exception 'VALIDATION_ERROR: Enter the start date as a date.' using errcode = 'P0001'; end;
  v_priority := case when p ? 'priority' then nullif(btrim(coalesce(p ->> 'priority', '')), '') else pr.priority end;
  if v_priority is not null and v_priority not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT') then raise exception 'VALIDATION_ERROR: Unknown priority.' using errcode = 'P0001'; end if;
  if p ? 'repositoryLinks' then
    if jsonb_typeof(p -> 'repositoryLinks') <> 'array' or jsonb_array_length(p -> 'repositoryLinks') > 5 then
      raise exception 'VALIDATION_ERROR: Up to 5 repository links.' using errcode = 'P0001';
    end if;
    if exists (select 1 from jsonb_array_elements(p -> 'repositoryLinks') x
                where jsonb_typeof(x) <> 'object' or not private.ai_studio_url_ok(btrim(coalesce(x ->> 'url', '')))
                   or length(btrim(coalesce(x ->> 'label', ''))) > 60) then
      raise exception 'VALIDATION_ERROR: Each repository link needs an http(s) address and a label of up to 60 characters.' using errcode = 'P0001';
    end if;
    v_links := coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(nullif(btrim(x ->> 'label'), ''), 'Repository'), 'url', btrim(x ->> 'url')))
                           from jsonb_array_elements(p -> 'repositoryLinks') x), '[]'::jsonb);
  else
    v_links := pr.repository_links;
  end if;
  begin
    update public.ai_studio_projects set code = v_code, business_objective = v_obj, owner_id = v_owner, lead_id = v_lead, start_date = v_start,
           priority = v_priority, repository_links = v_links
     where id = pr.id returning * into pr;
  exception when unique_violation then
    raise exception 'CONFLICT: The code % is used by another project.', v_code using errcode = 'P0001';
  end;
  if o.code is distinct from pr.code then v_changes := v_changes || jsonb_build_object('code', jsonb_build_object('from', o.code, 'to', pr.code)); end if;
  if o.business_objective is distinct from pr.business_objective then v_changes := v_changes || jsonb_build_object('businessObjective', 'changed'); end if;
  if o.owner_id is distinct from pr.owner_id then v_changes := v_changes || jsonb_build_object('owner', jsonb_build_object('from', o.owner_id, 'to', pr.owner_id)); end if;
  if o.lead_id is distinct from pr.lead_id then v_changes := v_changes || jsonb_build_object('lead', jsonb_build_object('from', o.lead_id, 'to', pr.lead_id)); end if;
  if o.start_date is distinct from pr.start_date then v_changes := v_changes || jsonb_build_object('startDate', jsonb_build_object('from', o.start_date, 'to', pr.start_date)); end if;
  if o.priority is distinct from pr.priority then v_changes := v_changes || jsonb_build_object('priority', jsonb_build_object('from', o.priority, 'to', pr.priority)); end if;
  if o.repository_links is distinct from pr.repository_links then v_changes := v_changes || jsonb_build_object('repositoryLinks', 'changed'); end if;
  if v_changes <> '{}'::jsonb then
    perform private.write_audit('AI_STUDIO_PROJECT_DETAILS_UPDATED', 'ai_studio_project', pr.id, v_dept, null, jsonb_build_object('changes', v_changes));
  end if;
  return jsonb_build_object('id', pr.id, 'code', pr.code, 'nextTaskNumber', pr.next_task_number,
                            'tasksWithIds', (select count(*) from public.ai_studio_tasks t where t.project_id = pr.id and t.task_key is not null));
end $$;
revoke all on function public.ai_studio_project_details_save(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_project_details_save(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

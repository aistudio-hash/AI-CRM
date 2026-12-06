-- =============================================================================
-- AI Studio developer management, Phase 2c: the people on a task (contributors, a code reviewer, a QA reviewer), a checklist, blockers and
-- notes from the people on a task (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §8.5, §9.5, §10.2, §10.3; owner's decision D4).
-- Run after 20270412000400_ai_studio_dev_stages.sql. Safe to run twice; no temporary tables; nothing is deleted. New tables only, and the task
-- window and its row gain keys, so the app deployed before this runs keeps working, and this runs under the older app.
--
-- People     ai_studio_task_people (task, person, role CONTRIBUTOR / REVIEWER / QA). Added and removed by the people who may edit the task,
--            under the rules of giving a task (a Team Lead adds only people they could give the task to). Nobody is a reviewer or QA of their
--            own task, and the QA reviewer is not a contributor (D4). A person on a task sees it (the task window, its address, "Tasks I
--            help on"); the task lists, reports and counts are unchanged (they still read ai_studio_can_see_task).
-- Checklist  ai_studio_task_checklist: small steps without an owner. The assignee and the people who may edit add and remove items; they
--            and the people on the task tick them. A full checklist moves nothing (§10.2).
-- Blockers   ai_studio_task_blockers: a category, what blocks, who or which team it needs, the next action; raised and resolved with a
--            history entry, an audit row and notifications. A task with an open blocker is shown as blocked. A repeated raise (a double
--            click) returns the open blocker already raised.
-- Notes      ai_studio_task_note: the people on a task (and the assignee and the people who may edit) add a note to the history
--            (CONTRIBUTION), once per request key. Only the assignee changes the progress, as before.
--
-- Rollback (only if nothing was recorded yet):
--   drop function if exists public.ai_studio_task_people_add(uuid, uuid, text), public.ai_studio_task_people_remove(uuid, uuid, text),
--     public.ai_studio_checklist_add(uuid, text), public.ai_studio_checklist_set(uuid, boolean), public.ai_studio_checklist_remove(uuid),
--     public.ai_studio_blocker_raise(uuid, jsonb), public.ai_studio_blocker_resolve(uuid, text), public.ai_studio_task_note(uuid, text, text),
--     public.ai_studio_tasks_helping(), private.ai_studio_task_roles(public.ai_studio_tasks), private.ai_studio_on_task(public.ai_studio_tasks),
--     private.ai_studio_can_work_on(public.ai_studio_tasks);
--   then run again private.ai_studio_task_row, public.ai_studio_task_get from 20270412000400 and public.ai_studio_task_resolve from
--   20270412000300. The tables can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables (RLS on, no grants: read and written only through the functions below)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_task_people (
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('CONTRIBUTOR', 'REVIEWER', 'QA')),
  added_by uuid references public.profiles (id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (task_id, profile_id, role)
);
create index if not exists ai_studio_task_people_profile_idx on public.ai_studio_task_people (profile_id);
alter table public.ai_studio_task_people enable row level security;
revoke all on public.ai_studio_task_people from public, anon, authenticated;

create table if not exists public.ai_studio_task_checklist (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  position integer not null default 0,
  text text not null check (length(btrim(text)) between 1 and 300),
  done boolean not null default false,
  done_by uuid references public.profiles (id) on delete set null,
  done_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_studio_task_checklist_task_idx on public.ai_studio_task_checklist (task_id, position);
alter table public.ai_studio_task_checklist enable row level security;
revoke all on public.ai_studio_task_checklist from public, anon, authenticated;

create table if not exists public.ai_studio_task_blockers (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  category text not null check (category in ('MISSING_REQUIREMENTS', 'WAITING_APPROVAL', 'EXTERNAL_API', 'INFRASTRUCTURE', 'TEST_ENV_UNAVAILABLE',
                                             'DEPENDENCY', 'ACCESS', 'AI_TOOL_LIMIT', 'OTHER')),
  description text not null check (length(btrim(description)) between 3 and 2000),
  needs_from uuid references public.profiles (id) on delete set null,
  needs_team text check (needs_team is null or length(needs_team) <= 100),
  expected_next_action text check (expected_next_action is null or length(expected_next_action) <= 500),
  raised_by uuid references public.profiles (id) on delete set null,
  raised_at timestamptz not null default now(),
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  resolution text check (resolution is null or length(resolution) <= 1000)
);
create index if not exists ai_studio_task_blockers_task_idx on public.ai_studio_task_blockers (task_id, raised_at desc);
create index if not exists ai_studio_task_blockers_open_idx on public.ai_studio_task_blockers (task_id) where resolved_at is null;
-- the same blocker raised twice while it is open (a double click, a retry) is one blocker
create unique index if not exists ai_studio_task_blockers_open_once on public.ai_studio_task_blockers (task_id, category, md5(lower(btrim(description))))
  where resolved_at is null;
alter table public.ai_studio_task_blockers enable row level security;
revoke all on public.ai_studio_task_blockers from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who is on a task, who sees it, who works on it
-- ---------------------------------------------------------------------------
-- the caller's roles on the task (none: an empty array)
create or replace function private.ai_studio_task_roles(t public.ai_studio_tasks)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.role order by p.role), '{}'::text[]) from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid()
$$;
revoke all on function private.ai_studio_task_roles(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_roles(public.ai_studio_tasks) to authenticated;

-- the task window: the people who see the task today, and the people on it. Not used by the lists (they keep ai_studio_can_see_task).
create or replace function private.ai_studio_on_task(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_can_see_task(t)
                  or (private.ai_studio_role() in ('LEAD', 'MEMBER')
                      and exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid())), false)
$$;
revoke all on function private.ai_studio_on_task(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_on_task(public.ai_studio_tasks) to authenticated;

-- ticking the checklist, raising a blocker, adding a note: the assignee, the people on the task, the people who may edit it; not once completed
create or replace function private.ai_studio_can_work_on(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(t.status <> 'COMPLETED' and (
           t.assignee_id = auth.uid()
           or private.ai_studio_can_edit_task(t)
           or (private.ai_studio_role() in ('LEAD', 'MEMBER')
               and exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid()))), false)
$$;
revoke all on function private.ai_studio_can_work_on(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_can_work_on(public.ai_studio_tasks) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Adding and removing people (§8.5)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_people_add(p_task uuid, p_profile uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  a public.profiles;
  v_lead uuid;
  v_cross boolean;
  v_project text;
  v_by text;
  v_label text;
begin
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001';
  end if;
  if v_role = 'MEMBER' or (v_role = 'LEAD' and t.assignee_id = v_me) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can add people to it.' using errcode = '42501';
  end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_edit_task(t) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can add people to it.' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('CONTRIBUTOR', 'REVIEWER', 'QA') then
    raise exception 'VALIDATION_ERROR: Choose contributor, code reviewer or QA reviewer.' using errcode = 'P0001';
  end if;
  if p_profile = t.assignee_id then
    raise exception 'VALIDATION_ERROR: The assignee is already on the task (and cannot review or test their own work).' using errcode = 'P0001';
  end if;
  if p_role = 'QA' and exists (select 1 from public.ai_studio_task_people x where x.task_id = t.id and x.profile_id = p_profile and x.role = 'CONTRIBUTOR') then
    raise exception 'VALIDATION_ERROR: A contributor to the task cannot be its QA reviewer.' using errcode = 'P0001';
  end if;
  if p_role = 'CONTRIBUTOR' and exists (select 1 from public.ai_studio_task_people x where x.task_id = t.id and x.profile_id = p_profile and x.role = 'QA') then
    raise exception 'VALIDATION_ERROR: The QA reviewer of the task cannot also contribute to it.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.ai_studio_task_people x where x.task_id = t.id and x.profile_id = p_profile and x.role = p_role) then
    -- already there (a repeated click): nothing changes
    return jsonb_build_object('added', false);
  end if;
  if (select count(*) from public.ai_studio_task_people x where x.task_id = t.id) >= 12 then
    raise exception 'VALIDATION_ERROR: A task can have at most 12 people besides its assignee.' using errcode = 'P0001';
  end if;
  -- the rules of giving a task (ai_studio_task_assign, 20270221000100), as for reassigning (20270412000400)
  select * into a from public.profiles where id = p_profile;
  if a.id is null or a.status <> 'ACTIVE' or a.department_id is distinct from private.ai_studio_department() or a.role not in ('TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose an active Team Lead or Team Member of AI Studio.' using errcode = 'P0001';
  end if;
  v_lead := case when a.role = 'TEAM_MEMBER' then private.direct_lead_of(a.id) end;
  v_cross := v_role = 'LEAD' and a.role = 'TEAM_MEMBER' and v_lead is distinct from v_me;
  if v_role = 'LEAD' then
    if a.role <> 'TEAM_MEMBER' then raise exception 'FORBIDDEN: A Team Lead adds Team Members (the Department Head adds a Team Lead).' using errcode = '42501'; end if;
    if v_cross and not private.ai_studio_on_project(t.project_id, v_me) then
      raise exception 'FORBIDDEN: You can add another team''s member only on a project you are on.' using errcode = '42501';
    end if;
  end if;
  select name into v_project from public.ai_studio_projects where id = t.project_id;
  if not v_cross and not private.ai_studio_on_project(t.project_id, a.id) then
    raise exception 'VALIDATION_ERROR: % is not on "%". Add them to the project first.', a.full_name, v_project using errcode = 'P0001';
  end if;
  insert into public.ai_studio_task_people (task_id, profile_id, role, added_by) values (t.id, a.id, p_role, v_me) on conflict do nothing;
  v_label := case p_role when 'CONTRIBUTOR' then 'contributor' when 'REVIEWER' then 'code reviewer' else 'QA reviewer' end;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_by, 'EDITED', t.status, t.progress, null,
          jsonb_build_object('person', jsonb_build_object('action', 'ADDED', 'name', a.full_name, 'role', p_role)));
  perform private.write_audit('AI_STUDIO_TASK_PERSON_ADDED', 'ai_studio_task', t.id, a.department_id, a.team_id,
    jsonb_build_object('profileId', a.id, 'role', p_role));
  perform private.notify(a.id, 'AI_STUDIO_TASK_PEOPLE', format('You are the %s of a task: %s', v_label, t.title),
    format('%s · added by %s', v_project, v_by), 'ai_studio_task', t.id);
  return jsonb_build_object('added', true, 'profileId', a.id, 'name', a.full_name, 'role', p_role);
end $$;
revoke all on function public.ai_studio_task_people_add(uuid, uuid, text) from public, anon;
grant execute on function public.ai_studio_task_people_add(uuid, uuid, text) to authenticated;

create or replace function public.ai_studio_task_people_remove(p_task uuid, p_profile uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  v_name text;
  v_by text;
  v_n integer;
begin
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then
    raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001';
  end if;
  if v_role = 'MEMBER' or (v_role = 'LEAD' and t.assignee_id = v_me) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can remove people from it.' using errcode = '42501';
  end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_edit_task(t) then
    raise exception 'FORBIDDEN: Only the Team Lead who gave this task (or the Department Head) can remove people from it.' using errcode = '42501';
  end if;
  delete from public.ai_studio_task_people x where x.task_id = t.id and x.profile_id = p_profile and x.role = p_role;
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('removed', false); end if;
  select full_name into v_name from public.profiles where id = p_profile;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_by, 'EDITED', t.status, t.progress, null,
          jsonb_build_object('person', jsonb_build_object('action', 'REMOVED', 'name', v_name, 'role', p_role)));
  perform private.write_audit('AI_STUDIO_TASK_PERSON_REMOVED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('profileId', p_profile, 'role', p_role));
  return jsonb_build_object('removed', true);
end $$;
revoke all on function public.ai_studio_task_people_remove(uuid, uuid, text) from public, anon;
grant execute on function public.ai_studio_task_people_remove(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The checklist (§10.2)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_checklist_add(p_task uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
  t public.ai_studio_tasks;
  c public.ai_studio_task_checklist;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if not (t.assignee_id = auth.uid() or private.ai_studio_can_edit_task(t)) then
    raise exception 'FORBIDDEN: The assignee and the Team Lead who gave the task keep its checklist.' using errcode = '42501';
  end if;
  if v_text is null or length(v_text) > 300 then raise exception 'VALIDATION_ERROR: Write the step (1 to 300 characters).' using errcode = 'P0001'; end if;
  if (select count(*) from public.ai_studio_task_checklist x where x.task_id = t.id) >= 50 then
    raise exception 'VALIDATION_ERROR: A checklist has at most 50 steps.' using errcode = 'P0001';
  end if;
  insert into public.ai_studio_task_checklist (task_id, position, text, created_by)
  values (t.id, coalesce((select max(x.position) + 1 from public.ai_studio_task_checklist x where x.task_id = t.id), 0), v_text, auth.uid())
  returning * into c;
  return jsonb_build_object('id', c.id, 'text', c.text, 'done', c.done, 'position', c.position);
end $$;
revoke all on function public.ai_studio_checklist_add(uuid, text) from public, anon;
grant execute on function public.ai_studio_checklist_add(uuid, text) to authenticated;

create or replace function public.ai_studio_checklist_set(p_item uuid, p_done boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ai_studio_task_checklist;
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p_done is null then raise exception 'VALIDATION_ERROR: Say whether the step is done.' using errcode = 'P0001'; end if;
  select * into c from public.ai_studio_task_checklist where id = p_item;
  select * into t from public.ai_studio_tasks where id = c.task_id;
  if c.id is null or t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Checklist step not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_work_on(t) then
    if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
    raise exception 'FORBIDDEN: Only the people working on this task tick its checklist.' using errcode = '42501';
  end if;
  update public.ai_studio_task_checklist
     set done = p_done,
         done_by = case when p_done then case when done then done_by else auth.uid() end end,
         done_at = case when p_done then case when done then done_at else now() end end
   where id = c.id returning * into c;
  return jsonb_build_object('id', c.id, 'text', c.text, 'done', c.done, 'doneAt', c.done_at,
                            'doneByName', (select full_name from public.profiles where id = c.done_by));
end $$;
revoke all on function public.ai_studio_checklist_set(uuid, boolean) from public, anon;
grant execute on function public.ai_studio_checklist_set(uuid, boolean) to authenticated;

create or replace function public.ai_studio_checklist_remove(p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ai_studio_task_checklist;
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into c from public.ai_studio_task_checklist where id = p_item;
  select * into t from public.ai_studio_tasks where id = c.task_id;
  if c.id is null or t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Checklist step not found.' using errcode = 'P0001'; end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if not (t.assignee_id = auth.uid() or private.ai_studio_can_edit_task(t)) then
    raise exception 'FORBIDDEN: The assignee and the Team Lead who gave the task keep its checklist.' using errcode = '42501';
  end if;
  delete from public.ai_studio_task_checklist where id = c.id;
  return jsonb_build_object('removed', true);
end $$;
revoke all on function public.ai_studio_checklist_remove(uuid) from public, anon;
grant execute on function public.ai_studio_checklist_remove(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Blockers (§10.3)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_blocker_json(b public.ai_studio_task_blockers)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'category', b.category, 'description', b.description,
    'needsFromId', b.needs_from, 'needsFromName', (select full_name from public.profiles where id = b.needs_from), 'needsTeam', b.needs_team,
    'expectedNextAction', b.expected_next_action, 'raisedById', b.raised_by, 'raisedByName', (select full_name from public.profiles where id = b.raised_by),
    'raisedAt', b.raised_at, 'resolvedAt', b.resolved_at, 'resolvedByName', (select full_name from public.profiles where id = b.resolved_by),
    'resolution', b.resolution)
$$;
revoke all on function private.ai_studio_blocker_json(public.ai_studio_task_blockers) from public, anon;
grant execute on function private.ai_studio_blocker_json(public.ai_studio_task_blockers) to authenticated;

-- p: { category, description, needsFromId, needsTeam, expectedNextAction }
create or replace function public.ai_studio_blocker_raise(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_cat text := upper(btrim(coalesce(p ->> 'category', '')));
  v_desc text := nullif(btrim(coalesce(p ->> 'description', '')), '');
  v_team text := nullif(btrim(coalesce(p ->> 'needsTeam', '')), '');
  v_next text := nullif(btrim(coalesce(p ->> 'expectedNextAction', '')), '');
  v_from uuid;
  t public.ai_studio_tasks;
  b public.ai_studio_task_blockers;
  v_name text;
  v_lead uuid;
  v_body text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Describe the blocker.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_work_on(t) then raise exception 'FORBIDDEN: Only the people working on this task raise its blockers.' using errcode = '42501'; end if;
  if v_cat not in ('MISSING_REQUIREMENTS', 'WAITING_APPROVAL', 'EXTERNAL_API', 'INFRASTRUCTURE', 'TEST_ENV_UNAVAILABLE', 'DEPENDENCY', 'ACCESS', 'AI_TOOL_LIMIT', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose what kind of blocker it is.' using errcode = 'P0001';
  end if;
  if v_desc is null or length(v_desc) < 3 or length(v_desc) > 2000 then
    raise exception 'VALIDATION_ERROR: Describe what blocks the task (3 to 2000 characters).' using errcode = 'P0001';
  end if;
  if v_team is not null and length(v_team) > 100 then raise exception 'VALIDATION_ERROR: The team name can have at most 100 characters.' using errcode = 'P0001'; end if;
  if v_next is not null and length(v_next) > 500 then raise exception 'VALIDATION_ERROR: The next action can have at most 500 characters.' using errcode = 'P0001'; end if;
  if nullif(p ->> 'needsFromId', '') is not null then
    if (p ->> 'needsFromId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'VALIDATION_ERROR: Choose the person the task waits for.' using errcode = 'P0001';
    end if;
    select x.id into v_from from public.profiles x
     where x.id = (p ->> 'needsFromId')::uuid and x.status = 'ACTIVE'
       and (x.department_id = private.ai_studio_department() or x.role = 'SUPER_ADMIN');
    if v_from is null then raise exception 'VALIDATION_ERROR: The person the task waits for must be an active member of AI Studio.' using errcode = 'P0001'; end if;
  end if;
  if (select count(*) from public.ai_studio_task_blockers x where x.task_id = t.id and x.resolved_at is null) >= 10 then
    raise exception 'VALIDATION_ERROR: A task has at most 10 open blockers. Resolve one first.' using errcode = 'P0001';
  end if;
  insert into public.ai_studio_task_blockers (task_id, category, description, needs_from, needs_team, expected_next_action, raised_by)
  values (t.id, v_cat, v_desc, v_from, v_team, v_next, v_me)
  on conflict (task_id, category, md5(lower(btrim(description)))) where resolved_at is null do nothing
  returning * into b;
  if b.id is null then
    -- the same open blocker (a double click, a retry): the one already raised
    select * into b from public.ai_studio_task_blockers x
     where x.task_id = t.id and x.category = v_cat and md5(lower(btrim(x.description))) = md5(lower(btrim(v_desc))) and x.resolved_at is null;
    return private.ai_studio_blocker_json(b) || jsonb_build_object('duplicate', true);
  end if;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
  values (t.id, v_me, v_name, 'BLOCKER', t.status, t.progress, v_desc, jsonb_build_object('action', 'RAISED', 'blockerId', b.id, 'category', v_cat));
  perform private.write_audit('AI_STUDIO_TASK_BLOCKER_RAISED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('blockerId', b.id, 'category', v_cat));
  v_body := format('%s: %s', v_name, left(v_desc, 200));
  -- the assignee, the person who gave the task, the assignee's Team Lead and the person it waits for (each once; never the caller)
  perform private.notify(r.id, 'AI_STUDIO_TASK_BLOCKER', format('Blocked: %s', t.title), v_body, 'ai_studio_task', t.id)
     from (select distinct x as id from unnest(array[t.assignee_id, t.assigned_by, private.direct_lead_of(t.assignee_id), v_from]) x where x is not null) r;
  return private.ai_studio_blocker_json(b) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_blocker_raise(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_blocker_raise(uuid, jsonb) to authenticated;

create or replace function public.ai_studio_blocker_resolve(p_blocker uuid, p_resolution text)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  if not (b.raised_by = v_me or t.assignee_id = v_me or (t.status <> 'COMPLETED' and private.ai_studio_can_edit_task(t))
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
end $$;
revoke all on function public.ai_studio_blocker_resolve(uuid, text) from public, anon;
grant execute on function public.ai_studio_blocker_resolve(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. A note from the people on a task (§9.5): the history, once per request key; the progress stays the assignee's
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_note(p_task uuid, p_note text, p_client_request_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_req text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  t public.ai_studio_tasks;
  v_name text;
  v_id uuid;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if v_req is not null then
    select u.id into v_id from public.ai_studio_task_updates u where u.task_id = t.id and u.author_id = v_me and u.client_request_id = v_req;
    if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_work_on(t) then raise exception 'FORBIDDEN: Only the people working on this task add notes to it.' using errcode = '42501'; end if;
  if v_note is null or length(v_note) < 3 or length(v_note) > 2000 then
    raise exception 'VALIDATION_ERROR: Write the note (3 to 2000 characters).' using errcode = 'P0001';
  end if;
  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, client_request_id, details)
  values (t.id, v_me, v_name, 'CONTRIBUTION', t.status, t.progress, v_note, v_req,
          jsonb_build_object('roles', to_jsonb(private.ai_studio_task_roles(t))))
  returning id into v_id;
  perform private.notify(t.assignee_id, 'AI_STUDIO_TASK_NOTE', format('Note on %s', t.title), format('%s: %s', v_name, left(v_note, 200)), 'ai_studio_task', t.id);
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;
revoke all on function public.ai_studio_task_note(uuid, text, text) from public, anon;
grant execute on function public.ai_studio_task_note(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. What a task row and the task window show; a task by its ID; the tasks the caller helps on
-- ---------------------------------------------------------------------------
-- 20270412000400's row + whether it has an open blocker (one index probe per row of a page)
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
    -- 20270412000500
    'blocked', exists (select 1 from public.ai_studio_task_blockers x where x.task_id = t.id and x.resolved_at is null))
    from public.ai_studio_projects pr
    join public.profiles a on a.id = t.assignee_id
    left join public.profiles b on b.id = t.assigned_by
   where pr.id = t.project_id
$$;
revoke all on function private.ai_studio_task_row(public.ai_studio_tasks) from public, anon;
grant execute on function private.ai_studio_task_row(public.ai_studio_tasks) to authenticated, service_role;

-- 20270412000400's task window, open to the people on the task, + the people, the checklist, the blockers and what the caller may do
create or replace function public.ai_studio_task_get(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
  v_sees boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  v_sees := private.ai_studio_can_see_task(t);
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
    -- 20270412000500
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
    -- on the task without seeing it otherwise: the task's daily reports and the lists are not theirs
    'helperOnly', not v_sees);
end $$;
revoke all on function public.ai_studio_task_get(uuid) from public, anon;
grant execute on function public.ai_studio_task_get(uuid) to authenticated;

-- 20270412000300's task by its ID, for the people on the task too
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
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return t.id;
end $$;
revoke all on function public.ai_studio_task_resolve(text) from public, anon;
grant execute on function public.ai_studio_task_resolve(text) to authenticated;

-- the tasks the caller is a contributor, code reviewer or QA reviewer of (open first, at most 100)
create or replace function public.ai_studio_tasks_helping()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  return coalesce((
    with mine as (
      select x.task_id, jsonb_agg(x.role order by x.role) roles from public.ai_studio_task_people x where x.profile_id = auth.uid() group by x.task_id
    ), top as (
      select t, m.roles, row_number() over (order by (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc) n
        from mine m join public.ai_studio_tasks t on t.id = m.task_id
    )
    select jsonb_agg(private.ai_studio_task_row(top.t) || jsonb_build_object('myTaskRoles', top.roles) order by top.n) from top where top.n <= 100
  ), '[]'::jsonb);
end $$;
revoke all on function public.ai_studio_tasks_helping() from public, anon;
grant execute on function public.ai_studio_tasks_helping() to authenticated;

notify pgrst, 'reload schema';

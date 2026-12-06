-- =============================================================================
-- AI Studio developer management, Phase 6a: release records (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §17; owner's decision
-- D5: the project's Team Lead approves every release, Production included; the Managing Director, as AI Studio's administrator, may too).
--
--  * ai_studio_releases: one release of a project: its version (unique in the project), the environment (Development, Testing, Staging,
--    Production), notes, the planned date, the person responsible, the known limitations, the rollback reference, and where it stands:
--    Planned → Approved → Deploying → Deployed → Verified, or Failed (tried again, or rolled back) and Rolled back. Who approved it, when it
--    was deployed and verified, and by whom, are kept on the row.
--  * ai_studio_release_items: the tasks of the release (same project, a type that is released, Ready for release or Deployed, in no other
--    open release of the same environment). Removing a task keeps the row (removed by, when). An approved release that changes goes back to
--    Planned: the approval was for what it held.
--  * ai_studio_release_events (append-only): created, changed, task added or removed, approved, approval withdrawn, deployment attempted,
--    succeeded, failed, verification pending, verified, rolled back. Who, when, the note.
--  Everything is typed in by people and labelled so on the screen: nothing calls Cloudflare, GitHub or any deployment system.
--  This phase does NOT move tasks and does not change the definition of done: recording a deployment changes no task. Phase 6b links the
--  release to the task stages (deployed moves the tasks, verified joins the definition of done).
--
-- Who reads: whoever sees the project (the plan's rule, 20270414000900). The tasks of a release are named only to a reader who may open them;
--   the others are counted. Who creates and changes a release: the Managing Director, the Department Head, the project's lead
--   (private.ai_studio_can_plan); the person responsible also records its tasks and its deployment. Who approves: the project's lead or the
--   Managing Director (D5).
-- New tables and functions only; no existing function is changed. The code works before this runs (the screen says releases are not switched
-- on) and this runs under the older code (nothing reads the new tables). Safe to run twice. Nothing is deleted.
--
-- Rollback (only if nothing was recorded yet):
--   drop function if exists public.ai_studio_releases(uuid), public.ai_studio_release_save(jsonb), public.ai_studio_release_item_add(uuid, uuid, integer),
--     public.ai_studio_release_item_remove(uuid, uuid, integer), public.ai_studio_release_record(uuid, jsonb),
--     private.ai_studio_release_json(public.ai_studio_releases), private.ai_studio_release_can_record(public.ai_studio_releases),
--     private.ai_studio_release_can_approve(uuid), private.ai_studio_release_event(public.ai_studio_releases, text, text, text, uuid, text, text);
--   the tables can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables (RLS on, no grants: read and written only through the functions below)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_releases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.ai_studio_projects (id) on delete cascade,
  version text not null check (length(btrim(version)) between 1 and 60),
  environment text not null check (environment in ('DEVELOPMENT', 'TESTING', 'STAGING', 'PRODUCTION')),
  status text not null default 'PLANNED'
    check (status in ('PLANNED', 'APPROVED', 'DEPLOYING', 'DEPLOYED', 'FAILED', 'ROLLED_BACK', 'VERIFIED')),
  notes text check (notes is null or length(notes) <= 4000),
  planned_date date,
  responsible_id uuid references public.profiles (id) on delete set null,
  known_limitations text check (known_limitations is null or length(known_limitations) <= 2000),
  rollback_reference text check (rollback_reference is null or length(rollback_reference) <= 500),
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  deployed_at timestamptz,
  deployed_by uuid references public.profiles (id) on delete set null,
  verified_at timestamptz,
  verified_by uuid references public.profiles (id) on delete set null,
  row_version integer not null default 1 check (row_version >= 1),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  client_request_id text check (client_request_id is null or length(client_request_id) between 8 and 100)
);
create unique index if not exists ai_studio_releases_version_uidx on public.ai_studio_releases (project_id, lower(btrim(version)));
create index if not exists ai_studio_releases_project_idx on public.ai_studio_releases (project_id, created_at desc);
create unique index if not exists ai_studio_releases_request_uidx on public.ai_studio_releases (project_id, created_by, client_request_id)
  where client_request_id is not null;
alter table public.ai_studio_releases enable row level security;
revoke all on public.ai_studio_releases from public, anon, authenticated;

create table if not exists public.ai_studio_release_items (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.ai_studio_releases (id) on delete cascade,
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  added_at timestamptz not null default now(),
  removed_by uuid references public.profiles (id) on delete set null,
  removed_at timestamptz
);
create unique index if not exists ai_studio_release_items_live_uidx on public.ai_studio_release_items (release_id, task_id) where removed_at is null;
create index if not exists ai_studio_release_items_task_idx on public.ai_studio_release_items (task_id) where removed_at is null;
alter table public.ai_studio_release_items enable row level security;
revoke all on public.ai_studio_release_items from public, anon, authenticated;

create table if not exists public.ai_studio_release_events (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.ai_studio_releases (id) on delete cascade,
  kind text not null check (kind in ('CREATED', 'EDITED', 'ITEM_ADDED', 'ITEM_REMOVED', 'APPROVED', 'APPROVAL_WITHDRAWN', 'ATTEMPTED',
                                      'SUCCEEDED', 'FAILED', 'VERIFICATION_PENDING', 'VERIFIED', 'ROLLED_BACK')),
  status_from text,
  status_to text,
  task_id uuid references public.ai_studio_tasks (id) on delete set null,
  note text check (note is null or length(note) <= 2000),
  actor_id uuid references public.profiles (id) on delete set null,
  client_request_id text,
  created_at timestamptz not null default now()
);
create index if not exists ai_studio_release_events_release_idx on public.ai_studio_release_events (release_id, created_at desc);
create unique index if not exists ai_studio_release_events_request_uidx on public.ai_studio_release_events (release_id, actor_id, client_request_id)
  where client_request_id is not null;
alter table public.ai_studio_release_events enable row level security;
revoke all on public.ai_studio_release_events from public, anon, authenticated;

-- the record of what happened is never changed or deleted by anyone signed in (a deleted project still removes it: 20270209000100's trigger)
drop trigger if exists ai_studio_release_events_append_only on public.ai_studio_release_events;
create trigger ai_studio_release_events_append_only before update or delete on public.ai_studio_release_events
  for each row execute function private.tg_append_only();

-- ---------------------------------------------------------------------------
-- 2. Who records and who approves
-- ---------------------------------------------------------------------------
-- the planners of the project (the Managing Director, the Department Head, the project's lead) and the person responsible for the release
create or replace function private.ai_studio_release_can_record(r public.ai_studio_releases)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_can_plan(r.project_id), false)
      or (r.responsible_id = auth.uid() and private.ai_studio_role() is not null)
$$;
revoke all on function private.ai_studio_release_can_record(public.ai_studio_releases) from public, anon, authenticated;

-- D5: the project's lead, or the Managing Director (AI Studio's administrator); coalesce: "no role" never lets anyone through
create or replace function private.ai_studio_release_can_approve(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_role() = 'ADMIN', false)
      or (private.ai_studio_role() is not null
          and exists (select 1 from public.ai_studio_projects pr where pr.id = p_project and pr.lead_id = auth.uid()))
$$;
revoke all on function private.ai_studio_release_can_approve(uuid) from public, anon, authenticated;

-- one line of the release's history (the request key makes a retry write it once)
create or replace function private.ai_studio_release_event(r public.ai_studio_releases, p_kind text, p_from text, p_to text, p_task uuid, p_note text,
  p_request text default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.ai_studio_release_events (release_id, kind, status_from, status_to, task_id, note, actor_id, client_request_id)
  values (r.id, p_kind, p_from, p_to, p_task, p_note, auth.uid(), p_request)
  on conflict do nothing
$$;
revoke all on function private.ai_studio_release_event(public.ai_studio_releases, text, text, text, uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. A release as the screen reads it (its tasks named only to a reader who may open them)
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_release_json(r public.ai_studio_releases)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_record boolean := private.ai_studio_release_can_record(r);
  v_approve boolean := private.ai_studio_release_can_approve(r.project_id);
  v_items jsonb;
  v_hidden integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('taskId', t.id, 'taskKey', t.task_key, 'title', t.title, 'devStage', t.dev_stage,
           'addedAt', i.added_at, 'addedByName', ab.full_name) order by i.added_at) filter (where private.ai_studio_on_task(t)), '[]'::jsonb),
         count(*) filter (where not private.ai_studio_on_task(t))::integer
    into v_items, v_hidden
    from public.ai_studio_release_items i
    join public.ai_studio_tasks t on t.id = i.task_id
    left join public.profiles ab on ab.id = i.added_by
   where i.release_id = r.id and i.removed_at is null;
  return jsonb_build_object(
    'id', r.id, 'projectId', r.project_id, 'version', r.version, 'environment', r.environment, 'status', r.status,
    'notes', r.notes, 'plannedDate', r.planned_date, 'knownLimitations', r.known_limitations, 'rollbackReference', r.rollback_reference,
    'responsible', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = r.responsible_id),
    'approvedByName', (select full_name from public.profiles where id = r.approved_by), 'approvedAt', r.approved_at,
    'deployedByName', (select full_name from public.profiles where id = r.deployed_by), 'deployedAt', r.deployed_at,
    'verifiedByName', (select full_name from public.profiles where id = r.verified_by), 'verifiedAt', r.verified_at,
    'createdByName', (select full_name from public.profiles where id = r.created_by), 'createdAt', r.created_at,
    'rowVersion', r.row_version,
    'items', v_items, 'hiddenItems', v_hidden,
    'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'statusFrom', e.status_from, 'statusTo', e.status_to, 'note', e.note,
                 'taskKey', case when et.id is not null and private.ai_studio_on_task(et) then et.task_key end,
                 'actorName', a.full_name, 'at', e.created_at) order by e.created_at desc)
                 from (select * from public.ai_studio_release_events x where x.release_id = r.id order by x.created_at desc limit 50) e
                 left join public.ai_studio_tasks et on et.id = e.task_id
                 left join public.profiles a on a.id = e.actor_id), '[]'::jsonb),
    'canEdit', v_record and r.status in ('PLANNED', 'APPROVED') and private.ai_studio_can_plan(r.project_id),
    'canChangeItems', v_record and r.status in ('PLANNED', 'APPROVED'),
    'canApprove', v_approve and r.status = 'PLANNED',
    'canRecord', v_record);
end $$;
revoke all on function private.ai_studio_release_json(public.ai_studio_releases) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The releases of a project, and the tasks that could be added
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_releases(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pr public.ai_studio_projects;
  v_plan boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into pr from public.ai_studio_projects where id = p_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  v_plan := private.ai_studio_can_plan(pr.id);
  return jsonb_build_object(
    'projectId', pr.id, 'projectName', pr.name,
    'canCreate', v_plan and pr.status <> 'ARCHIVED',
    'releases', coalesce((select jsonb_agg(private.ai_studio_release_json(r) order by r.created_at desc)
                            from (select * from public.ai_studio_releases x where x.project_id = pr.id order by x.created_at desc limit 50) r), '[]'::jsonb),
    -- the tasks a recorder could add: the project's released types, ready for release or deployed, that the reader may open
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('taskId', t.id, 'taskKey', t.task_key, 'title', t.title, 'devStage', t.dev_stage)
                                             order by t.task_key)
                              from public.ai_studio_tasks t
                              join public.ai_studio_task_type_rules ru on ru.task_type = t.task_type and ru.needs_release
                             where t.project_id = pr.id and t.dev_stage in ('READY_FOR_RELEASE', 'DEPLOYED') and private.ai_studio_on_task(t)), '[]'::jsonb),
    'people', case when v_plan then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                                                from public.profiles p
                                               where p.status = 'ACTIVE' and private.ai_studio_role(p.id) in ('HEAD', 'LEAD', 'MEMBER')
                                                 and (p.id = pr.lead_id or exists (select 1 from public.ai_studio_project_members m
                                                                                    where m.project_id = pr.id and m.profile_id = p.id))), '[]'::jsonb)
                   else '[]'::jsonb end);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Creating and changing a release (its details; the tasks and the stages have their own functions)
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_release_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_project uuid;
  v_resp uuid;
  v_planned date;
  v_expected integer;
  pr public.ai_studio_projects;
  o public.ai_studio_releases;
  r public.ai_studio_releases;
  v_version text := btrim(coalesce(p ->> 'version', ''));
  v_env text := upper(btrim(coalesce(p ->> 'environment', '')));
  v_notes text := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_limits text := nullif(btrim(coalesce(p ->> 'knownLimitations', '')), '');
  v_rollback text := nullif(btrim(coalesce(p ->> 'rollbackReference', '')), '');
  v_request text := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  v_withdrawn boolean := false;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD']);
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
    v_project := nullif(p ->> 'projectId', '')::uuid;
    v_resp := nullif(p ->> 'responsibleId', '')::uuid;
  exception when others then raise exception 'VALIDATION_ERROR: An id is malformed.' using errcode = 'P0001'; end;
  begin v_planned := nullif(p ->> 'plannedDate', '')::date; exception when others then
    raise exception 'VALIDATION_ERROR: Enter the planned date as a date.' using errcode = 'P0001'; end;
  begin v_expected := nullif(p ->> 'expectedVersion', '')::integer; exception when others then
    raise exception 'VALIDATION_ERROR: The version number of the release is a whole number.' using errcode = 'P0001'; end;
  if v_id is not null then
    select * into o from public.ai_studio_releases where id = v_id for update;
    if o.id is null or not private.ai_studio_sees_project(o.project_id) then raise exception 'NOT_FOUND: Release not found.' using errcode = 'P0001'; end if;
    v_project := o.project_id;
  end if;
  select * into pr from public.ai_studio_projects where id = v_project;
  if pr.id is null or not private.ai_studio_sees_project(pr.id) then raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan(pr.id) then
    raise exception 'FORBIDDEN: Only the Managing Director, the Department Head or the project''s lead create and change its releases.' using errcode = '42501';
  end if;
  if v_id is null and pr.status = 'ARCHIVED' then raise exception 'CONFLICT: This project is archived.' using errcode = 'P0001'; end if;
  if length(v_version) not between 1 and 60 then raise exception 'VALIDATION_ERROR: Enter the release version (up to 60 characters).' using errcode = 'P0001'; end if;
  if v_env not in ('DEVELOPMENT', 'TESTING', 'STAGING', 'PRODUCTION') then
    raise exception 'VALIDATION_ERROR: Choose the environment: Development, Testing, Staging or Production.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_notes, '')) > 4000 then raise exception 'VALIDATION_ERROR: The notes are at most 4000 characters.' using errcode = 'P0001'; end if;
  if length(coalesce(v_limits, '')) > 2000 then raise exception 'VALIDATION_ERROR: The known limitations are at most 2000 characters.' using errcode = 'P0001'; end if;
  if length(coalesce(v_rollback, '')) > 500 then raise exception 'VALIDATION_ERROR: The rollback reference is at most 500 characters.' using errcode = 'P0001'; end if;
  if v_planned is not null and (v_planned < current_date - 365 or v_planned > current_date + 730) then
    raise exception 'VALIDATION_ERROR: The planned date is within a year back and two years ahead.' using errcode = 'P0001';
  end if;
  if v_request is not null and length(v_request) not between 8 and 100 then
    raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001';
  end if;
  -- the person responsible works on the project
  if v_resp is not null and not (coalesce(private.ai_studio_role(v_resp) in ('HEAD', 'LEAD', 'MEMBER'), false)
        and (v_resp = pr.lead_id or exists (select 1 from public.ai_studio_project_members m where m.project_id = pr.id and m.profile_id = v_resp))) then
    raise exception 'VALIDATION_ERROR: Choose an active person on the project as responsible.' using errcode = 'P0001';
  end if;

  if v_id is null then
    -- the same request again (a double click, a retry): the release already made
    if v_request is not null then
      select * into r from public.ai_studio_releases x where x.project_id = pr.id and x.created_by = v_me and x.client_request_id = v_request;
      if r.id is not null then return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', true); end if;
    end if;
    if exists (select 1 from public.ai_studio_releases x where x.project_id = pr.id and lower(btrim(x.version)) = lower(v_version)) then
      raise exception 'CONFLICT: This project already has a release %.', v_version using errcode = 'P0001';
    end if;
    insert into public.ai_studio_releases (project_id, version, environment, notes, planned_date, responsible_id, known_limitations,
                                           rollback_reference, created_by, client_request_id)
    values (pr.id, v_version, v_env, v_notes, v_planned, coalesce(v_resp, v_me), v_limits, v_rollback, v_me, v_request)
    returning * into r;
    perform private.ai_studio_release_event(r, 'CREATED', null, 'PLANNED', null, null);
    if r.responsible_id is not null and r.responsible_id is distinct from v_me then
      perform private.notify(r.responsible_id, 'AI_STUDIO_RELEASE_RESPONSIBLE', format('Release %s: %s', r.version, pr.name),
        format('You are responsible for release %s (%s).', r.version, initcap(r.environment)), 'ai_studio_release', r.id);
    end if;
    perform private.write_audit('AI_STUDIO_RELEASE_CREATED', 'ai_studio_release', r.id, private.ai_studio_department(), null,
      jsonb_build_object('projectId', pr.id, 'version', r.version, 'environment', r.environment));
    return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', false);
  end if;

  if v_expected is not null and v_expected <> o.row_version then
    raise exception 'CONFLICT: Someone changed this release. Reload it and try again.' using errcode = 'P0001';
  end if;
  if o.status not in ('PLANNED', 'APPROVED') then
    raise exception 'CONFLICT: A release is changed only before it is deployed.' using errcode = 'P0001';
  end if;
  if lower(v_version) <> lower(btrim(o.version))
     and exists (select 1 from public.ai_studio_releases x where x.project_id = pr.id and x.id <> o.id and lower(btrim(x.version)) = lower(v_version)) then
    raise exception 'CONFLICT: This project already has a release %.', v_version using errcode = 'P0001';
  end if;
  -- an approved release that changes goes back to Planned: the approval was for what it said
  v_withdrawn := o.status = 'APPROVED' and (v_version is distinct from o.version or v_env is distinct from o.environment
                   or v_notes is distinct from o.notes or v_planned is distinct from o.planned_date or coalesce(v_resp, o.responsible_id) is distinct from o.responsible_id
                   or v_limits is distinct from o.known_limitations or v_rollback is distinct from o.rollback_reference);
  update public.ai_studio_releases x
     set version = v_version, environment = v_env, notes = v_notes, planned_date = v_planned, responsible_id = coalesce(v_resp, o.responsible_id),
         known_limitations = v_limits, rollback_reference = v_rollback,
         status = case when v_withdrawn then 'PLANNED' else o.status end,
         approved_by = case when v_withdrawn then null else o.approved_by end,
         approved_at = case when v_withdrawn then null else o.approved_at end,
         row_version = o.row_version + 1, updated_at = now()
   where x.id = o.id
  returning * into r;
  perform private.ai_studio_release_event(r, 'EDITED', o.status, r.status, null, null);
  if v_withdrawn then perform private.ai_studio_release_event(r, 'APPROVAL_WITHDRAWN', 'APPROVED', 'PLANNED', null, 'The release changed after its approval.'); end if;
  if r.responsible_id is not null and r.responsible_id is distinct from o.responsible_id and r.responsible_id is distinct from v_me then
    perform private.notify(r.responsible_id, 'AI_STUDIO_RELEASE_RESPONSIBLE', format('Release %s: %s', r.version, pr.name),
      format('You are responsible for release %s (%s).', r.version, initcap(r.environment)), 'ai_studio_release', r.id);
  end if;
  perform private.write_audit('AI_STUDIO_RELEASE_CHANGED', 'ai_studio_release', r.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', pr.id, 'version', r.version, 'environment', r.environment, 'approvalWithdrawn', v_withdrawn));
  return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', false);
end $$;

-- ---------------------------------------------------------------------------
-- 6. The tasks of a release
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_release_item_add(p_release uuid, p_task uuid, p_expected integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_studio_releases;
  t public.ai_studio_tasks;
  v_other text;
  v_from text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into r from public.ai_studio_releases where id = p_release for update;
  if r.id is null or not private.ai_studio_sees_project(r.project_id) then raise exception 'NOT_FOUND: Release not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_release_can_record(r) then
    raise exception 'FORBIDDEN: Only the person responsible for the release or the project''s planners change its tasks.' using errcode = '42501';
  end if;
  if p_expected is not null and p_expected <> r.row_version then
    raise exception 'CONFLICT: Someone changed this release. Reload it and try again.' using errcode = 'P0001';
  end if;
  if r.status not in ('PLANNED', 'APPROVED') then raise exception 'CONFLICT: Tasks are added to a release only before it is deployed.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if t.project_id is distinct from r.project_id then raise exception 'VALIDATION_ERROR: The task belongs to another project.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.ai_studio_release_items i where i.release_id = r.id and i.task_id = t.id and i.removed_at is null) then
    return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', true);
  end if;
  if not exists (select 1 from public.ai_studio_task_type_rules ru where ru.task_type = t.task_type and ru.needs_release) then
    raise exception 'VALIDATION_ERROR: This task''s type is not released.' using errcode = 'P0001';
  end if;
  if t.dev_stage not in ('READY_FOR_RELEASE', 'DEPLOYED') then
    raise exception 'VALIDATION_ERROR: Only a task that is ready for release (or already deployed) goes in a release.' using errcode = 'P0001';
  end if;
  -- one open release of an environment at a time for a task
  select x.version into v_other
    from public.ai_studio_release_items i join public.ai_studio_releases x on x.id = i.release_id
   where i.task_id = t.id and i.removed_at is null and x.id <> r.id and x.environment = r.environment
     and x.status in ('PLANNED', 'APPROVED', 'DEPLOYING', 'FAILED')
   limit 1;
  if v_other is not null then
    raise exception 'CONFLICT: This task is already in release % of the same environment.', v_other using errcode = 'P0001';
  end if;
  if (select count(*) from public.ai_studio_release_items i where i.release_id = r.id and i.removed_at is null) >= 100 then
    raise exception 'VALIDATION_ERROR: A release holds at most 100 tasks.' using errcode = 'P0001';
  end if;
  insert into public.ai_studio_release_items (release_id, task_id, added_by) values (r.id, t.id, auth.uid());
  v_from := r.status;
  update public.ai_studio_releases x
     set row_version = r.row_version + 1, updated_at = now(),
         status = 'PLANNED', approved_by = case when r.status = 'APPROVED' then null else r.approved_by end,
         approved_at = case when r.status = 'APPROVED' then null else r.approved_at end
   where x.id = r.id returning * into r;
  perform private.ai_studio_release_event(r, 'ITEM_ADDED', v_from, r.status, t.id, null);
  if v_from = 'APPROVED' then perform private.ai_studio_release_event(r, 'APPROVAL_WITHDRAWN', 'APPROVED', 'PLANNED', null, 'A task was added after the approval.'); end if;
  perform private.write_audit('AI_STUDIO_RELEASE_ITEM_ADDED', 'ai_studio_release', r.id, private.ai_studio_department(), null,
    jsonb_build_object('taskId', t.id, 'approvalWithdrawn', v_from = 'APPROVED'));
  return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', false);
end $$;

create or replace function public.ai_studio_release_item_remove(p_release uuid, p_task uuid, p_expected integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.ai_studio_releases;
  v_item uuid;
  v_from text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into r from public.ai_studio_releases where id = p_release for update;
  if r.id is null or not private.ai_studio_sees_project(r.project_id) then raise exception 'NOT_FOUND: Release not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_release_can_record(r) then
    raise exception 'FORBIDDEN: Only the person responsible for the release or the project''s planners change its tasks.' using errcode = '42501';
  end if;
  if p_expected is not null and p_expected <> r.row_version then
    raise exception 'CONFLICT: Someone changed this release. Reload it and try again.' using errcode = 'P0001';
  end if;
  if r.status not in ('PLANNED', 'APPROVED') then raise exception 'CONFLICT: Tasks are removed from a release only before it is deployed.' using errcode = 'P0001'; end if;
  select i.id into v_item from public.ai_studio_release_items i where i.release_id = r.id and i.task_id = p_task and i.removed_at is null;
  if v_item is null then raise exception 'NOT_FOUND: The task is not in this release.' using errcode = 'P0001'; end if;
  update public.ai_studio_release_items set removed_at = now(), removed_by = auth.uid() where id = v_item;
  v_from := r.status;
  update public.ai_studio_releases x
     set row_version = r.row_version + 1, updated_at = now(), status = 'PLANNED',
         approved_by = case when r.status = 'APPROVED' then null else r.approved_by end,
         approved_at = case when r.status = 'APPROVED' then null else r.approved_at end
   where x.id = r.id returning * into r;
  perform private.ai_studio_release_event(r, 'ITEM_REMOVED', v_from, r.status, p_task, null);
  if v_from = 'APPROVED' then perform private.ai_studio_release_event(r, 'APPROVAL_WITHDRAWN', 'APPROVED', 'PLANNED', null, 'A task was removed after the approval.'); end if;
  perform private.write_audit('AI_STUDIO_RELEASE_ITEM_REMOVED', 'ai_studio_release', r.id, private.ai_studio_department(), null,
    jsonb_build_object('taskId', p_task, 'approvalWithdrawn', v_from = 'APPROVED'));
  return private.ai_studio_release_json(r);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Where the release stands: approved, attempted, succeeded, failed, verification pending, verified, rolled back
--    { event, note?, deployedAt?, rollbackReference?, expectedVersion?, clientRequestId? }
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_release_record(p_release uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  r public.ai_studio_releases;
  pr public.ai_studio_projects;
  v_event text := upper(btrim(coalesce(p ->> 'event', '')));
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_rollback text := nullif(btrim(coalesce(p ->> 'rollbackReference', '')), '');
  v_request text := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  v_expected integer;
  v_at timestamptz;
  v_to text;
  v_from text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  begin v_expected := nullif(p ->> 'expectedVersion', '')::integer; exception when others then
    raise exception 'VALIDATION_ERROR: The version number of the release is a whole number.' using errcode = 'P0001'; end;
  begin v_at := nullif(p ->> 'deployedAt', '')::timestamptz; exception when others then
    raise exception 'VALIDATION_ERROR: Enter when it was deployed as a date and time.' using errcode = 'P0001'; end;
  select * into r from public.ai_studio_releases where id = p_release for update;
  if r.id is null or not private.ai_studio_sees_project(r.project_id) then raise exception 'NOT_FOUND: Release not found.' using errcode = 'P0001'; end if;
  select * into pr from public.ai_studio_projects where id = r.project_id;
  if v_event not in ('APPROVED', 'ATTEMPTED', 'SUCCEEDED', 'FAILED', 'VERIFICATION_PENDING', 'VERIFIED', 'ROLLED_BACK') then
    raise exception 'VALIDATION_ERROR: Choose what happened: approved, attempted, succeeded, failed, verification pending, verified or rolled back.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 2000 then raise exception 'VALIDATION_ERROR: The note is at most 2000 characters.' using errcode = 'P0001'; end if;
  if length(coalesce(v_rollback, '')) > 500 then raise exception 'VALIDATION_ERROR: The rollback reference is at most 500 characters.' using errcode = 'P0001'; end if;
  if v_request is not null and length(v_request) not between 8 and 100 then
    raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001';
  end if;
  -- the same request again: what it recorded
  if v_request is not null and exists (select 1 from public.ai_studio_release_events e where e.release_id = r.id and e.actor_id = v_me and e.client_request_id = v_request) then
    return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', true);
  end if;
  if v_event = 'APPROVED' then
    if not private.ai_studio_release_can_approve(r.project_id) then
      raise exception 'FORBIDDEN: The project''s lead or the Managing Director approves a release.' using errcode = '42501';
    end if;
  elsif not private.ai_studio_release_can_record(r) then
    raise exception 'FORBIDDEN: Only the person responsible for the release or the project''s planners record its deployment.' using errcode = '42501';
  end if;
  if v_expected is not null and v_expected <> r.row_version then
    raise exception 'CONFLICT: Someone changed this release. Reload it and try again.' using errcode = 'P0001';
  end if;
  v_from := r.status;
  v_to := case v_event
    when 'APPROVED' then case when r.status = 'PLANNED' then 'APPROVED' end
    when 'ATTEMPTED' then case when r.status in ('APPROVED', 'FAILED') then 'DEPLOYING' end
    when 'SUCCEEDED' then case when r.status = 'DEPLOYING' then 'DEPLOYED' end
    when 'FAILED' then case when r.status = 'DEPLOYING' then 'FAILED' end
    when 'VERIFICATION_PENDING' then case when r.status = 'DEPLOYED' then 'DEPLOYED' end
    when 'VERIFIED' then case when r.status = 'DEPLOYED' then 'VERIFIED' end
    when 'ROLLED_BACK' then case when r.status in ('DEPLOYING', 'DEPLOYED', 'FAILED', 'VERIFIED') then 'ROLLED_BACK' end
  end;
  if v_to is null then
    raise exception 'CONFLICT: %', case v_event
      when 'APPROVED' then 'Only a planned release is approved.'
      when 'ATTEMPTED' then 'A deployment is attempted once the release is approved (or after a failed attempt).'
      when 'SUCCEEDED' then 'Record the attempt first: only a release being deployed succeeds.'
      when 'FAILED' then 'Record the attempt first: only a release being deployed fails.'
      when 'VERIFICATION_PENDING' then 'Only a deployed release waits for verification.'
      when 'VERIFIED' then 'Only a deployed release is verified.'
      else 'Only a release that was deployed, or tried, is rolled back.' end using errcode = 'P0001';
  end if;
  if v_event = 'APPROVED' and not exists (select 1 from public.ai_studio_release_items i where i.release_id = r.id and i.removed_at is null) then
    raise exception 'VALIDATION_ERROR: Add the release''s tasks before approving it.' using errcode = 'P0001';
  end if;
  if v_event in ('FAILED', 'ROLLED_BACK') and length(coalesce(v_note, '')) < 5 then
    raise exception 'VALIDATION_ERROR: Say what happened (at least 5 characters).' using errcode = 'P0001';
  end if;
  if v_event = 'SUCCEEDED' and v_at is not null and (v_at > now() + interval '5 minutes' or v_at < now() - interval '30 days') then
    raise exception 'VALIDATION_ERROR: When it was deployed is in the last 30 days, not in the future.' using errcode = 'P0001';
  end if;
  update public.ai_studio_releases x
     set status = v_to, row_version = r.row_version + 1, updated_at = now(),
         approved_by = case when v_event = 'APPROVED' then v_me else x.approved_by end,
         approved_at = case when v_event = 'APPROVED' then now() else x.approved_at end,
         deployed_by = case when v_event = 'SUCCEEDED' then v_me else x.deployed_by end,
         deployed_at = case when v_event = 'SUCCEEDED' then coalesce(v_at, now()) else x.deployed_at end,
         verified_by = case when v_event = 'VERIFIED' then v_me else x.verified_by end,
         verified_at = case when v_event = 'VERIFIED' then now() else x.verified_at end,
         rollback_reference = case when v_event = 'ROLLED_BACK' and v_rollback is not null then v_rollback else x.rollback_reference end
   where x.id = r.id returning * into r;
  perform private.ai_studio_release_event(r, v_event, v_from, v_to, null, v_note, v_request);
  -- who hears: the person responsible when someone else approves; the project's lead when it fails or is rolled back
  if v_event = 'APPROVED' and r.responsible_id is not null and r.responsible_id is distinct from v_me then
    perform private.notify(r.responsible_id, 'AI_STUDIO_RELEASE_APPROVED', format('Approved: release %s', r.version),
      format('Release %s of %s (%s) was approved.', r.version, pr.name, initcap(r.environment)), 'ai_studio_release', r.id);
  elsif v_event in ('FAILED', 'ROLLED_BACK') and pr.lead_id is not null and pr.lead_id is distinct from v_me then
    perform private.notify(pr.lead_id, 'AI_STUDIO_RELEASE_PROBLEM',
      format('%s: release %s', case v_event when 'FAILED' then 'Failed' else 'Rolled back' end, r.version),
      format('Release %s of %s (%s): %s', r.version, pr.name, initcap(r.environment), v_note), 'ai_studio_release', r.id);
  end if;
  perform private.write_audit('AI_STUDIO_RELEASE_RECORDED', 'ai_studio_release', r.id, private.ai_studio_department(), null,
    jsonb_build_object('projectId', r.project_id, 'event', v_event, 'from', v_from, 'to', v_to));
  return private.ai_studio_release_json(r) || jsonb_build_object('duplicate', false);
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.ai_studio_releases(uuid)', 'public.ai_studio_release_save(jsonb)',
    'public.ai_studio_release_item_add(uuid, uuid, integer)', 'public.ai_studio_release_item_remove(uuid, uuid, integer)',
    'public.ai_studio_release_record(uuid, jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- AI Studio developer management, Phase 3a: the ticket's details, triage and duplicates
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §12.1 to §12.3; the owner's decisions D8, D9, D10, D11).
-- Run after 20270412000600_ai_studio_task_links.sql. Safe to run twice; no temporary tables; no ticket, event or file is deleted or changed
-- (existing tickets keep every value; the new columns are empty for them).
--
-- "Raise an Issue to Developer Team" (dev_bugs, BUG-YYYY-NNNNN, D11) stays the one ticket system:
--   * optional details on the reporter's form: the application (an AI Studio project), the module, the page, what was expected and what happened,
--     the effect on the reporter's work, device / browser / system (filled in by the browser, editable) and the environment;
--   * five more categories (Security, Infrastructure, UI / UX, Technical help, Integration). Security is seen by the whole developer team, like
--     any other ticket (D9). HR's escalation keeps its own list (issue_hr_escalate is not changed);
--   * triage by the developer team's lead (D10): confirm the category, priority, application, module and impact (once or again), on the
--     version the screen loaded; who and when are kept; the team sees it in the history, the reporter does not;
--   * a Duplicate status: the lead marks a ticket a duplicate of another one; the reporter reads "Duplicate of BUG-2026-00031" and that
--     ticket's status (nothing else of it);
--   * reopening a Closed, Rejected or Duplicate ticket is the lead's (D10); every reopening is counted (reopen_count), the reporter's
--     follow-up on a resolved ticket included (which already reopens it).
--   The Managing Director (Super Admin) keeps no access to tickets (D8): every function here starts with private.require_developer() or
--   private.require_employee(), and is_bug_lead / is_developer exclude the Super Admin.
-- Before this migration is run the code works as before: the form hides the new details (GET /bugs/projects answers null), the screens show
-- no triage or duplicate actions.
--
-- Rollback: run again the earlier bodies of bug_report (20270128000200), dev_bug_json, dev_bug_row, bug_dev_list, bug_dev_add_update,
-- bug_dev_reply, bug_my_follow_up (20270312000400), bug_my_list (20270411000100), dev_bug_status_label and dev_bug_open (20270312000400);
-- then drop function public.bug_triage, public.bug_mark_duplicate, public.bug_projects. The new columns may stay (nothing else reads them);
-- put the status and category checks back only once no ticket is a duplicate or in a new category.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns, categories, the Duplicate status, the triage entry
-- ---------------------------------------------------------------------------
alter table public.dev_bugs add column if not exists project_id uuid references public.ai_studio_projects (id) on delete set null;
alter table public.dev_bugs add column if not exists module text;
alter table public.dev_bugs add column if not exists affected_url text;
alter table public.dev_bugs add column if not exists expected_behaviour text;
alter table public.dev_bugs add column if not exists actual_behaviour text;
alter table public.dev_bugs add column if not exists business_impact text;
alter table public.dev_bugs add column if not exists device text;
alter table public.dev_bugs add column if not exists browser text;
alter table public.dev_bugs add column if not exists os text;
alter table public.dev_bugs add column if not exists environment text;
alter table public.dev_bugs add column if not exists extra_notes text;
alter table public.dev_bugs add column if not exists duplicate_of uuid references public.dev_bugs (id) on delete set null;
alter table public.dev_bugs add column if not exists reopen_count integer not null default 0;
alter table public.dev_bugs add column if not exists triaged_by uuid references public.profiles (id) on delete set null;
alter table public.dev_bugs add column if not exists triaged_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'dev_bugs_ticket_fields_check') then
    alter table public.dev_bugs add constraint dev_bugs_ticket_fields_check check (
      (module is null or length(module) <= 120) and (affected_url is null or length(affected_url) <= 500)
      and (expected_behaviour is null or length(expected_behaviour) <= 3000) and (actual_behaviour is null or length(actual_behaviour) <= 3000)
      and (business_impact is null or business_impact in ('BLOCKS_WORK', 'SLOWS_WORK', 'MINOR', 'COSMETIC'))
      and (device is null or length(device) <= 120) and (browser is null or length(browser) <= 120) and (os is null or length(os) <= 120)
      and (environment is null or environment in ('PRODUCTION', 'TESTING', 'OTHER')) and (extra_notes is null or length(extra_notes) <= 3000)
      and (duplicate_of is null or duplicate_of <> id) and reopen_count >= 0);
  end if;
end $$;
create index if not exists dev_bugs_duplicate_of_idx on public.dev_bugs (duplicate_of) where duplicate_of is not null;
create index if not exists dev_bugs_project_idx on public.dev_bugs (project_id) where project_id is not null;
-- the Triage queue: new tickets nobody has triaged yet, oldest first
create index if not exists dev_bugs_untriaged_idx on public.dev_bugs (created_at) where triaged_at is null;

-- Each list is replaced only while it lacks this migration's newest value: a later migration may widen it again (Phase 3b adds event
-- kinds), and running this file a second time must never narrow it back (it would fail on the rows the later values allow).
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.dev_bugs'::regclass and conname = 'dev_bugs_category_check'
                  and pg_get_constraintdef(oid) like '%INTEGRATION%') then
    alter table public.dev_bugs drop constraint if exists dev_bugs_category_check;
    alter table public.dev_bugs add constraint dev_bugs_category_check
      check (category in ('BUG', 'FEATURE_REQUEST', 'ACCESS_LOGIN', 'DATA_ISSUE', 'PERFORMANCE', 'OTHER',
                          'SECURITY', 'INFRASTRUCTURE', 'UI_UX', 'TECH_ASSISTANCE', 'INTEGRATION'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.dev_bugs'::regclass and conname = 'dev_bugs_status_check'
                  and pg_get_constraintdef(oid) like '%DUPLICATE%') then
    alter table public.dev_bugs drop constraint if exists dev_bugs_status_check;
    alter table public.dev_bugs add constraint dev_bugs_status_check
      check (status in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED', 'DUPLICATE'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.dev_bug_events'::regclass and conname = 'dev_bug_events_kind_check'
                  and pg_get_constraintdef(oid) like '%TRIAGED%') then
    alter table public.dev_bug_events drop constraint if exists dev_bug_events_kind_check;
    alter table public.dev_bug_events add constraint dev_bug_events_kind_check
      check (kind in ('SUBMITTED', 'ASSIGNED', 'STATUS', 'COMMENT', 'MESSAGE', 'PROGRESS', 'TRIAGED'));
  end if;
end $$;

create or replace function private.dev_bug_status_label(p text)
returns text language sql immutable set search_path = '' as $$
  select case p when 'PENDING' then 'pending' when 'UNDER_REVIEW' then 'under review' when 'IN_PROGRESS' then 'in progress' when 'TESTING' then 'in testing'
                when 'NEEDS_INFO' then 'waiting for information' when 'RESOLVED' then 'resolved' when 'REJECTED' then 'rejected'
                when 'CLOSED' then 'closed' when 'DUPLICATE' then 'a duplicate' else lower(coalesce(p, '')) end
$$;
-- a duplicate is finished (its original is worked on): not open
create or replace function private.dev_bug_open(p text)
returns boolean language sql immutable set search_path = '' as $$
  select p in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO')
$$;

-- the categories the reporter's form and triage may set (HR's escalation keeps the first six)
create or replace function private.dev_ticket_category_ok(p text)
returns boolean language sql immutable set search_path = '' as $$
  select p in ('BUG', 'FEATURE_REQUEST', 'ACCESS_LOGIN', 'DATA_ISSUE', 'PERFORMANCE', 'OTHER', 'SECURITY', 'INFRASTRUCTURE', 'UI_UX', 'TECH_ASSISTANCE', 'INTEGRATION')
$$;

-- a ticket by its reference (BUG-2026-00031) or id, for a developer
create or replace function private.dev_bug_by_ref(p_ref text)
returns public.dev_bugs language plpgsql stable security definer set search_path = '' as $$
declare
  v text := upper(btrim(coalesce(p_ref, '')));
  b public.dev_bugs;
begin
  if private.try_uuid(v) is not null then
    select * into b from public.dev_bugs where id = private.try_uuid(v);
  else
    select * into b from public.dev_bugs where reference = v;
  end if;
  if b.id is null then
    raise exception 'NOT_FOUND: Ticket % not found.', v using errcode = 'P0002';
  end if;
  return b;
end $$;
revoke all on function private.dev_bug_by_ref(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. JSON: the details for the team; for the reporter the details they wrote and the duplicate's original (reference and status only)
-- ---------------------------------------------------------------------------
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
                                                   from public.dev_bugs d where d.duplicate_of = b.id), '[]'::jsonb) else '[]'::jsonb end)
$$;
revoke all on function private.dev_bug_details_json(public.dev_bugs, boolean) from public, anon, authenticated;

-- 20270312000400's body, with the details
create or replace function private.dev_bug_json(b public.dev_bugs, p_dev boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', b.id, 'reference', b.reference, 'title', b.title, 'description', b.description, 'steps', b.steps, 'status', b.status,
    'progress', b.progress, 'version', b.version,
    'category', b.category, 'priority', b.priority, 'source', b.source,
    'sourceIssueId', b.source_issue_id, 'sourceIssueReference', (select i.issue_reference from public.employee_issues i where i.id = b.source_issue_id),
    'affectedDepartmentId', b.affected_department_id, 'affectedDepartment', b.affected_department_name,
    'affectedEmployeeId', b.affected_employee_id, 'affectedEmployee', b.affected_employee_name,
    'reporterId', b.reporter_id, 'reporterName', b.reporter_name, 'department', b.department_name, 'designation', b.designation,
    'assigneeId', b.assigned_to, 'assigneeName', (select full_name from public.profiles where id = b.assigned_to),
    'assignmentStatus', b.assignment_status, 'assignedById', b.assigned_by, 'assignedByName', (select full_name from public.profiles where id = b.assigned_by),
    'assignedAt', b.assigned_at,
    'resolutionNote', b.resolution_note, 'resolvedAt', b.resolved_at, 'createdAt', b.created_at, 'updatedAt', b.updated_at,
    'attachments', private.dev_bug_files(b),
    'contributors', case when p_dev then private.dev_bug_contributors(b.id) else '[]'::jsonb end,
    'latestUpdate', case when p_dev then (select jsonb_build_object('by', (select full_name from public.profiles where id = e.actor_id), 'at', e.created_at,
                          'work', left(e.note, 300), 'statusTo', e.data ->> 'statusTo', 'progressTo', (e.data ->> 'progressTo')::integer)
                          from public.dev_bug_events e where e.bug_id = b.id and e.kind = 'PROGRESS' order by e.id desc limit 1) end,
    'assignments', case when p_dev then coalesce((select jsonb_agg(jsonb_build_object('to', (select full_name from public.profiles where id = x.assigned_to),
                    'by', (select full_name from public.profiles where id = x.assigned_by), 'at', x.assigned_at) order by x.id)
                    from public.dev_bug_assignments x where x.bug_id = b.id), '[]'::jsonb) else '[]'::jsonb end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'internal', e.visibility = 'DEV', 'note', e.note, 'data', e.data - 'clientRequestId',
                    'by', (select full_name from public.profiles where id = e.actor_id), 'byId', e.actor_id, 'at', e.created_at) order by e.id)
                    from public.dev_bug_events e where e.bug_id = b.id and (p_dev or e.visibility = 'ALL')), '[]'::jsonb))
    || private.dev_bug_details_json(b, p_dev)
$$;

-- 20270312000400's row, with what the lists show of the triage (bug_my_list removes the team's names, as before)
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
    -- 20270412000700
    'projectName', (select p.name from public.ai_studio_projects p where p.id = b.project_id), 'businessImpact', b.business_impact,
    'environment', b.environment, 'triaged', b.triaged_at is not null, 'reopenCount', b.reopen_count,
    'duplicateOfReference', (select o.reference from public.dev_bugs o where o.id = b.duplicate_of))
$$;

-- ---------------------------------------------------------------------------
-- 3. The applications a ticket may be about (the AI Studio projects that are not archived): names and codes only, for anyone who reports
-- ---------------------------------------------------------------------------
create or replace function public.bug_projects()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_employee();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'code', p.code) order by p.name)
                     from public.ai_studio_projects p where p.status in ('ACTIVE', 'ON_HOLD', 'COMPLETED')), '[]'::jsonb);
end $$;
revoke all on function public.bug_projects() from public, anon;
grant execute on function public.bug_projects() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The reporter's form: 20270128000200's bug_report, with the categories of this phase and the optional details
-- ---------------------------------------------------------------------------
create or replace function private.dev_ticket_text(p jsonb, p_key text, p_max integer, p_label text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := nullif(btrim(coalesce(p ->> p_key, '')), '');
begin
  if length(coalesce(v, '')) > p_max then
    raise exception 'VALIDATION_ERROR: % can have at most % characters.', p_label, p_max using errcode = '22023';
  end if;
  return v;
end $$;
revoke all on function private.dev_ticket_text(jsonb, text, integer, text) from public, anon, authenticated;

create or replace function public.bug_report(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_employee();
  snap jsonb := private.employee_snapshot(me.id);
  v_key text := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_desc text := btrim(coalesce(p ->> 'description', ''));
  v_steps text := nullif(btrim(coalesce(p ->> 'steps', '')), '');
  v_cat text := coalesce(nullif(p ->> 'category', ''), 'BUG');
  v_pri text := coalesce(nullif(p ->> 'priority', ''), 'MEDIUM');
  v_dept uuid;
  v_dept_name text;
  v_emp uuid;
  v_emp_name text;
  v_ids uuid[];
  v_n integer;
  v_project uuid;
  v_module text := private.dev_ticket_text(p, 'module', 120, 'The module');
  v_url text := private.dev_ticket_text(p, 'affectedUrl', 500, 'The page address');
  v_expected text := private.dev_ticket_text(p, 'expectedBehaviour', 3000, 'What you expected');
  v_actual text := private.dev_ticket_text(p, 'actualBehaviour', 3000, 'What happened');
  v_impact text := nullif(btrim(coalesce(p ->> 'businessImpact', '')), '');
  v_device text := private.dev_ticket_text(p, 'device', 120, 'The device');
  v_browser text := private.dev_ticket_text(p, 'browser', 120, 'The browser');
  v_os text := private.dev_ticket_text(p, 'os', 120, 'The operating system');
  v_env text := nullif(btrim(coalesce(p ->> 'environment', '')), '');
  v_extra text := private.dev_ticket_text(p, 'extraNotes', 3000, 'The extra notes');
  b public.dev_bugs;
  d record;
begin
  if v_key is null or length(v_key) not between 8 and 80 then
    raise exception 'VALIDATION_ERROR: Invalid request id.' using errcode = '22023';
  end if;
  -- the same form sent twice: the first issue, nothing new
  select * into b from public.dev_bugs where reporter_id = me.id and client_request_id = v_key;
  if b.id is not null then
    return private.dev_bug_json(b, false) || jsonb_build_object('duplicate', true);
  end if;
  if length(v_title) not between 3 and 200 then
    raise exception 'VALIDATION_ERROR: Give the issue a title (3-200 characters).' using errcode = '22023';
  end if;
  if length(v_desc) not between 10 and 5000 then
    raise exception 'VALIDATION_ERROR: Describe the issue (10-5000 characters).' using errcode = '22023';
  end if;
  if length(coalesce(v_steps, '')) > 5000 then
    raise exception 'VALIDATION_ERROR: The steps to reproduce can have at most 5000 characters.' using errcode = '22023';
  end if;
  if not private.dev_ticket_category_ok(v_cat) then
    raise exception 'VALIDATION_ERROR: Choose a category.' using errcode = '22023';
  end if;
  if v_pri not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT') then
    raise exception 'VALIDATION_ERROR: Choose a priority.' using errcode = '22023';
  end if;
  if v_impact is not null and v_impact not in ('BLOCKS_WORK', 'SLOWS_WORK', 'MINOR', 'COSMETIC') then
    raise exception 'VALIDATION_ERROR: Choose how it affects your work.' using errcode = '22023';
  end if;
  if v_env is not null and v_env not in ('PRODUCTION', 'TESTING', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose where it happened (the live CRM, the testing site or elsewhere).' using errcode = '22023';
  end if;
  if nullif(p ->> 'projectId', '') is not null then
    select id into v_project from public.ai_studio_projects where id = private.try_uuid(p ->> 'projectId') and status in ('ACTIVE', 'ON_HOLD', 'COMPLETED');
    if v_project is null then
      raise exception 'VALIDATION_ERROR: Choose the application from the list.' using errcode = '22023';
    end if;
  end if;
  if nullif(p ->> 'affectedDepartmentId', '') is not null then
    select id, name into v_dept, v_dept_name from public.departments where id = private.try_uuid(p ->> 'affectedDepartmentId');
    if v_dept is null then
      raise exception 'VALIDATION_ERROR: Choose the affected department from the list.' using errcode = '22023';
    end if;
  end if;
  if nullif(p ->> 'affectedEmployeeId', '') is not null then
    select id, full_name into v_emp, v_emp_name from public.profiles where id = private.try_uuid(p ->> 'affectedEmployeeId') and status = 'ACTIVE';
    if v_emp is null then
      raise exception 'VALIDATION_ERROR: Choose the affected employee from the list.' using errcode = '22023';
    end if;
  end if;
  select coalesce(array_agg(private.try_uuid(x)), '{}'::uuid[]) into v_ids from jsonb_array_elements_text(coalesce(p -> 'attachmentIds', '[]'::jsonb)) x;
  if array_position(v_ids, null) is not null then
    raise exception 'VALIDATION_ERROR: One of the files is not available any more. Please attach it again.' using errcode = '22023';
  end if;
  if coalesce(array_length(v_ids, 1), 0) > 5 then
    raise exception 'VALIDATION_ERROR: You can attach up to 5 files.' using errcode = '22023';
  end if;
  if (select count(*) from public.dev_bugs where reporter_id = me.id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'VALIDATION_ERROR: You have reported 20 issues today. Please try again tomorrow.' using errcode = '22023';
  end if;
  if coalesce(array_length(v_ids, 1), 0) > 0 then
    select count(distinct a.id) into v_n from public.employee_issue_attachments a
     where a.id = any (v_ids) and a.uploader_id = me.id and a.status = 'READY' and a.issue_id is null and a.bug_id is null;
    if v_n <> (select count(distinct x) from unnest(v_ids) x) then
      raise exception 'VALIDATION_ERROR: One of the files is not available any more. Please attach it again.' using errcode = '22023';
    end if;
  end if;

  insert into public.dev_bugs (reference, reporter_id, reporter_name, department_name, designation, title, description, steps, client_request_id,
                               category, priority, affected_department_id, affected_department_name, affected_employee_id, affected_employee_name, source,
                               project_id, module, affected_url, expected_behaviour, actual_behaviour, business_impact, device, browser, os, environment, extra_notes)
  values ('BUG-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.dev_bug_reference_seq')::text, 5, '0'),
          me.id, coalesce(snap ->> 'name', me.full_name), snap ->> 'department', snap ->> 'designation', v_title, v_desc, v_steps, v_key,
          v_cat, v_pri, v_dept, v_dept_name, v_emp, v_emp_name, case when private.is_hr_staff() then 'HR_REPORT' else 'EMPLOYEE' end,
          v_project, v_module, v_url, v_expected, v_actual, v_impact, v_device, v_browser, v_os, v_env, v_extra)
  on conflict (reporter_id, client_request_id) do nothing
  returning * into b;
  if b.id is null then
    select * into b from public.dev_bugs where reporter_id = me.id and client_request_id = v_key;
    return private.dev_bug_json(b, false) || jsonb_build_object('duplicate', true);
  end if;
  if coalesce(array_length(v_ids, 1), 0) > 0 then
    update public.employee_issue_attachments set bug_id = b.id where id = any (v_ids);
  end if;
  perform private.dev_bug_event(b.id, 'SUBMITTED', 'ALL', null, jsonb_build_object('attachments', coalesce(array_length(v_ids, 1), 0), 'source', b.source));
  for d in select t.profile_id from public.dev_team_members t where private.is_developer(t.profile_id) and t.profile_id <> me.id loop
    perform private.notify_once(d.profile_id, 'DEV_BUG_REPORTED', 'New issue ' || b.reference || ': ' || left(b.title, 80),
      'Reported by ' || b.reporter_name || coalesce(' · ' || b.department_name, '') || ' · ' || initcap(lower(b.priority)) || ' priority.',
      'dev_bug', b.id, jsonb_build_object('bugId', b.id), case when b.priority = 'URGENT' then 'urgent' else 'normal' end);
  end loop;
  perform private.write_audit('DEV_BUG_REPORTED', 'dev_bug', b.id, me.department_id, me.team_id,
    jsonb_build_object('reference', b.reference, 'source', b.source, 'category', b.category, 'priority', b.priority, 'project', b.project_id));
  return private.dev_bug_json(b, false) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.bug_report(jsonb) from public, anon;
grant execute on function public.bug_report(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The lists: the Duplicate status, and the Triage queue (UNTRIAGED: new or under review, nobody triaged it yet)
-- ---------------------------------------------------------------------------
create or replace function public.bug_dev_list(p_status text default null, p_assignee text default null, p_search text default null,
  p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  v_lead boolean := private.is_bug_lead(me.id);
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
  v_who uuid := private.try_uuid(p_assignee);
begin
  if p_status is not null and p_status not in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED', 'DUPLICATE',
                                               'OPEN', 'DONE', 'UNTRIAGED') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = '22023';
  end if;
  return (
    with f as (
      select b.* from public.dev_bugs b
       where (p_status is null or case p_status when 'OPEN' then private.dev_bug_open(b.status) when 'DONE' then not private.dev_bug_open(b.status)
                                                when 'UNTRIAGED' then b.triaged_at is null and b.status in ('PENDING', 'UNDER_REVIEW')
                                                else b.status = p_status end)
         and (p_assignee is null or case when p_assignee = 'ME' then b.assigned_to = me.id when p_assignee = 'UNASSIGNED' then b.assigned_to is null
                                         when p_assignee = 'CONTRIBUTED' then exists (select 1 from jsonb_array_elements(private.dev_bug_contributors(b.id)) c where (c ->> 'id')::uuid = me.id)
                                         else b.assigned_to = v_who end)
         and (v_term is null or b.title ilike '%' || private.like_escape(v_term) || '%' or b.reference ilike '%' || private.like_escape(v_term) || '%'
              or b.reporter_name ilike '%' || private.like_escape(v_term) || '%' or b.affected_employee_name ilike '%' || private.like_escape(v_term) || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from f),
      'isLead', v_lead,
      'counts', (select jsonb_build_object('PENDING', count(*) filter (where status = 'PENDING'), 'UNDER_REVIEW', count(*) filter (where status = 'UNDER_REVIEW'),
                   'IN_PROGRESS', count(*) filter (where status = 'IN_PROGRESS'), 'TESTING', count(*) filter (where status = 'TESTING'),
                   'NEEDS_INFO', count(*) filter (where status = 'NEEDS_INFO'),
                   'RESOLVED', count(*) filter (where status = 'RESOLVED'), 'REJECTED', count(*) filter (where status = 'REJECTED'),
                   'CLOSED', count(*) filter (where status = 'CLOSED'), 'DUPLICATE', count(*) filter (where status = 'DUPLICATE'),
                   'OPEN', count(*) filter (where private.dev_bug_open(status)),
                   'MINE', count(*) filter (where assigned_to = me.id and private.dev_bug_open(status)),
                   'UNASSIGNED', count(*) filter (where assigned_to is null and private.dev_bug_open(status)),
                   'UNTRIAGED', count(*) filter (where triaged_at is null and status in ('PENDING', 'UNDER_REVIEW'))) from public.dev_bugs),
      'byDeveloper', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name,
                         'open', (select count(*) from public.dev_bugs b where b.assigned_to = p.id and private.dev_bug_open(b.status)),
                         'closed', (select count(*) from public.dev_bugs b where b.assigned_to = p.id and not private.dev_bug_open(b.status)),
                         'updates', (select count(*) from public.dev_bug_events e where e.actor_id = p.id and e.kind = 'PROGRESS')) order by p.full_name)
                         from public.dev_team_members t join public.profiles p on p.id = t.profile_id where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'), '[]'::jsonb),
      -- the Triage queue is oldest first (the longest wait on top); every other list newest first, as before
      'items', coalesce((select jsonb_agg(private.dev_bug_row(x) order by case when p_status = 'UNTRIAGED' then x.created_at end asc, x.created_at desc)
                           from (select * from f order by case when p_status = 'UNTRIAGED' then created_at end asc, created_at desc
                                  offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 50), 1), 100)) x), '[]'::jsonb))
  );
end $$;
revoke all on function public.bug_dev_list(text, text, text, integer, integer) from public, anon;
grant execute on function public.bug_dev_list(text, text, text, integer, integer) to authenticated;

create or replace function public.bug_my_list(p_status text default null, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_employee();
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if p_status is not null and p_status not in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED', 'DUPLICATE', 'OPEN', 'DONE') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = '22023';
  end if;
  -- the team's names and the triage stay internal (as in bug_my_detail)
  return coalesce((select jsonb_agg((private.dev_bug_row(b) - 'contributors' - 'lastUpdateBy' - 'triaged') || jsonb_build_object('resolutionNote', b.resolution_note)
                                    order by b.created_at desc)
                     from (select * from public.dev_bugs x
                            where x.reporter_id = me.id
                              and (p_status is null or case p_status when 'OPEN' then private.dev_bug_open(x.status) when 'DONE' then not private.dev_bug_open(x.status)
                                                                      else x.status = p_status end)
                              and (v_term is null or x.title ilike '%' || private.like_escape(v_term) || '%' or x.reference ilike '%' || private.like_escape(v_term) || '%')
                            order by x.created_at desc limit 200) b), '[]'::jsonb);
end $$;
revoke all on function public.bug_my_list(text, text) from public, anon;
grant execute on function public.bug_my_list(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Triage (the lead, D10): category, priority, application, module, impact; on the version the screen loaded
-- ---------------------------------------------------------------------------
create or replace function public.bug_triage(p_id uuid, p jsonb, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  v_cat text := nullif(btrim(coalesce(p ->> 'category', '')), '');
  v_pri text := nullif(btrim(coalesce(p ->> 'priority', '')), '');
  v_impact text := nullif(btrim(coalesce(p ->> 'businessImpact', '')), '');
  v_module text := private.dev_ticket_text(p, 'module', 120, 'The module');
  v_project uuid;
  v_changes jsonb := '{}'::jsonb;
begin
  if not private.is_bug_lead(me.id) then
    raise exception 'FORBIDDEN: Only the Team Lead of the Developers team triages tickets.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'VALIDATION_ERROR: Send the triage.' using errcode = '22023';
  end if;
  if v_cat is null or not private.dev_ticket_category_ok(v_cat) then
    raise exception 'VALIDATION_ERROR: Choose a category.' using errcode = '22023';
  end if;
  if v_pri is null or v_pri not in ('LOW', 'MEDIUM', 'HIGH', 'URGENT') then
    raise exception 'VALIDATION_ERROR: Choose a priority.' using errcode = '22023';
  end if;
  if v_impact is not null and v_impact not in ('BLOCKS_WORK', 'SLOWS_WORK', 'MINOR', 'COSMETIC') then
    raise exception 'VALIDATION_ERROR: Choose how it affects the reporter''s work.' using errcode = '22023';
  end if;
  if nullif(p ->> 'projectId', '') is not null then
    select id into v_project from public.ai_studio_projects where id = private.try_uuid(p ->> 'projectId');
    if v_project is null then
      raise exception 'VALIDATION_ERROR: Choose the application from the list.' using errcode = '22023';
    end if;
  end if;
  select * into b from public.dev_bugs where id = p_id for update;
  if b.id is null then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  if p_expected_version is not null and p_expected_version <> b.version then
    raise exception 'CONFLICT: Somebody changed this ticket while you were triaging it. Reload it, then triage it again.' using errcode = 'P0001';
  end if;
  if b.category is distinct from v_cat then v_changes := v_changes || jsonb_build_object('category', jsonb_build_object('from', b.category, 'to', v_cat)); end if;
  if b.priority is distinct from v_pri then v_changes := v_changes || jsonb_build_object('priority', jsonb_build_object('from', b.priority, 'to', v_pri)); end if;
  if b.project_id is distinct from v_project then
    v_changes := v_changes || jsonb_build_object('project', jsonb_build_object('from', (select name from public.ai_studio_projects where id = b.project_id),
                                                                              'to', (select name from public.ai_studio_projects where id = v_project)));
  end if;
  if b.module is distinct from v_module then v_changes := v_changes || jsonb_build_object('module', jsonb_build_object('from', b.module, 'to', v_module)); end if;
  if b.business_impact is distinct from v_impact then v_changes := v_changes || jsonb_build_object('businessImpact', jsonb_build_object('from', b.business_impact, 'to', v_impact)); end if;
  -- triaged already and nothing changes (a double click): as it is
  if b.triaged_at is not null and v_changes = '{}'::jsonb then
    return private.dev_bug_json(b, true) || jsonb_build_object('changed', false);
  end if;
  update public.dev_bugs
     set category = v_cat, priority = v_pri, project_id = v_project, module = v_module, business_impact = v_impact,
         triaged_by = me.id, triaged_at = now(), version = version + 1, updated_at = now()
   where id = b.id returning * into b;
  perform private.dev_bug_event(b.id, 'TRIAGED', 'DEV', nullif(btrim(coalesce(p ->> 'note', '')), ''), jsonb_build_object('changes', v_changes));
  perform private.write_audit('DEV_BUG_TRIAGED', 'dev_bug', b.id, null, null, jsonb_build_object('reference', b.reference, 'changes', v_changes));
  return private.dev_bug_json(b, true) || jsonb_build_object('changed', true);
end $$;
revoke all on function public.bug_triage(uuid, jsonb, integer) from public, anon;
grant execute on function public.bug_triage(uuid, jsonb, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Duplicate of another ticket (the lead): the reporter reads the original's reference and status
-- ---------------------------------------------------------------------------
create or replace function public.bug_mark_duplicate(p_id uuid, p_original text, p_note text default null, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  o public.dev_bugs;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_was text;
  v_text text;
begin
  if not private.is_bug_lead(me.id) then
    raise exception 'FORBIDDEN: Only the Team Lead of the Developers team marks a ticket as a duplicate.' using errcode = '42501';
  end if;
  if length(coalesce(v_note, '')) > 1000 then
    raise exception 'VALIDATION_ERROR: The note can have at most 1000 characters.' using errcode = '22023';
  end if;
  o := private.dev_bug_by_ref(p_original);
  -- a duplicate's own original is the one to point to
  if o.status = 'DUPLICATE' and o.duplicate_of is not null then
    select * into o from public.dev_bugs where id = o.duplicate_of;
  end if;
  select * into b from public.dev_bugs where id = p_id for update;
  if b.id is null then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  if o.id = b.id then
    raise exception 'VALIDATION_ERROR: A ticket cannot be a duplicate of itself.' using errcode = '22023';
  end if;
  if b.status = 'DUPLICATE' and b.duplicate_of = o.id then
    return private.dev_bug_json(b, true) || jsonb_build_object('changed', false);
  end if;
  if b.status = 'CLOSED' then
    raise exception 'CONFLICT: This ticket is closed.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.dev_bugs d where d.duplicate_of = b.id) then
    raise exception 'VALIDATION_ERROR: Other tickets are duplicates of this one: mark the other ticket as the duplicate instead.' using errcode = '22023';
  end if;
  if p_expected_version is not null and p_expected_version <> b.version then
    raise exception 'CONFLICT: Somebody changed this ticket while you were looking at it. Reload it, then try again.' using errcode = 'P0001';
  end if;
  v_was := b.status;
  v_text := 'Duplicate of ' || o.reference || '.' || coalesce(' ' || v_note, '');
  update public.dev_bugs
     set status = 'DUPLICATE', duplicate_of = o.id, resolution_note = v_text, resolved_at = now(),
         triaged_by = coalesce(triaged_by, me.id), triaged_at = coalesce(triaged_at, now()),
         version = version + 1, updated_at = now(), last_update_at = now(), last_update_by = me.id
   where id = b.id returning * into b;
  perform private.dev_bug_event(b.id, 'STATUS', 'ALL', v_text, jsonb_build_object('from', v_was, 'to', 'DUPLICATE', 'duplicateOf', o.reference));
  perform private.notify(b.reporter_id, 'DEV_BUG_STATUS', 'Your issue ' || b.reference || ' is a duplicate of ' || o.reference,
    'The Developer Team works on it as ' || o.reference || '. You can follow that ticket''s status on yours.', 'dev_bug', b.id,
    jsonb_build_object('bugId', b.id, 'status', 'DUPLICATE'), 'normal');
  perform private.issue_dev_update(b, 'Developer Team: this is a duplicate of ' || o.reference || ', which they are working on.');
  perform private.write_audit('DEV_BUG_DUPLICATE', 'dev_bug', b.id, null, null, jsonb_build_object('reference', b.reference, 'original', o.reference, 'from', v_was));
  return private.dev_bug_json(b, true) || jsonb_build_object('changed', true);
end $$;
revoke all on function public.bug_mark_duplicate(uuid, text, text, integer) from public, anon;
grant execute on function public.bug_mark_duplicate(uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Reopening: a Closed, Rejected or Duplicate ticket is reopened by the lead only; every reopening is counted.
--    20270312000400's bug_dev_add_update with that rule (bug_dev_set_status calls it, so the quick status change follows it too).
-- ---------------------------------------------------------------------------
create or replace function public.bug_dev_add_update(p_id uuid, p_work text, p_status text default null, p_progress integer default null,
  p_notes text default null, p_expected_version integer default null, p_client_request_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  v_work text := btrim(coalesce(p_work, ''));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_key text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  v_was text;
  v_to text;
  v_prog_was integer;
  v_prog integer;
  v_text text;
  v_changed boolean;
  v_reopen boolean;
  d record;
begin
  if length(v_work) < 3 or length(v_work) > 3000 then
    raise exception 'VALIDATION_ERROR: Write what you worked on (3 to 3000 characters).' using errcode = '22023';
  end if;
  if length(coalesce(v_notes, '')) > 3000 then
    raise exception 'VALIDATION_ERROR: The notes can have at most 3000 characters.' using errcode = '22023';
  end if;
  -- DUPLICATE is set by bug_mark_duplicate only (it needs the original)
  if p_status is not null and p_status not in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO', 'RESOLVED', 'REJECTED', 'CLOSED') then
    raise exception 'VALIDATION_ERROR: Choose Pending, Under Review, In Progress, Testing, Pending Information, Resolved, Rejected or Closed.' using errcode = '22023';
  end if;
  if p_progress is not null and p_progress not between 0 and 100 then
    raise exception 'VALIDATION_ERROR: The progress is a percentage from 0 to 100.' using errcode = '22023';
  end if;
  if v_key is not null and length(v_key) not between 8 and 80 then
    raise exception 'VALIDATION_ERROR: Invalid request id.' using errcode = '22023';
  end if;
  select * into b from public.dev_bugs where id = p_id for update;
  if b.id is null or not private.bug_team_visible(b.assigned_to) then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  -- the same form sent twice (a double click, a retry): the first update, nothing new
  if v_key is not null and exists (select 1 from public.dev_bug_events e where e.bug_id = b.id and e.actor_id = me.id and e.kind = 'PROGRESS' and e.data ->> 'clientRequestId' = v_key) then
    return private.dev_bug_json(b, true) || jsonb_build_object('duplicate', true);
  end if;
  v_was := b.status;
  v_to := coalesce(p_status, b.status);
  -- a Closed, Rejected or Duplicate ticket is left as it is unless the lead reopens it (D10); a Duplicate is not changed by a progress note
  if v_was in ('CLOSED', 'REJECTED', 'DUPLICATE') and v_to is distinct from v_was and not private.is_bug_lead(me.id) then
    raise exception 'FORBIDDEN: Only the Team Lead of the Developers team reopens a % ticket.', private.dev_bug_status_label(v_was) using errcode = '42501';
  end if;
  v_reopen := v_was in ('CLOSED', 'REJECTED', 'DUPLICATE', 'RESOLVED') and private.dev_bug_open(v_to);
  v_prog_was := b.progress;
  v_prog := coalesce(p_progress, case when v_to in ('RESOLVED', 'CLOSED') then 100 else b.progress end);
  if v_to = 'RESOLVED' and v_prog <> 100 then
    raise exception 'VALIDATION_ERROR: A resolved bug is 100%% done.' using errcode = '22023';
  end if;
  v_changed := v_to is distinct from v_was or v_prog is distinct from v_prog_was;
  -- somebody else changed the status or the progress since this screen was loaded: do not overwrite it
  if v_changed and p_expected_version is not null and p_expected_version <> b.version then
    raise exception 'CONFLICT: Another developer updated this bug while you were writing. Reload to read their update, then save yours again.' using errcode = 'P0001';
  end if;
  -- the text the reporter reads when a bug is resolved or rejected: the notes, else what was worked on
  v_text := coalesce(v_notes, v_work);
  if v_to in ('RESOLVED', 'REJECTED') and v_to is distinct from v_was and length(v_text) < 5 then
    raise exception 'VALIDATION_ERROR: %', case v_to when 'RESOLVED' then 'Write the resolution note (at least 5 characters). The employee will read it.'
                                                  else 'Write why it is rejected (at least 5 characters). The employee will read it.' end using errcode = '22023';
  end if;

  update public.dev_bugs
     set status = v_to, progress = v_prog,
         resolution_note = case when v_to in ('RESOLVED', 'REJECTED') and v_to is distinct from v_was then v_text
                                when v_to = 'CLOSED' and v_to is distinct from v_was then coalesce(v_notes, resolution_note) else resolution_note end,
         resolved_at = case when v_to in ('RESOLVED', 'REJECTED') then coalesce(case when v_to = v_was then resolved_at end, now())
                            when v_to in ('CLOSED', 'DUPLICATE') then coalesce(resolved_at, now()) else null end,
         -- a duplicate that is reopened (or closed by the lead) is its own ticket again
         duplicate_of = case when v_was = 'DUPLICATE' and v_to <> 'DUPLICATE' then null else duplicate_of end,
         reopen_count = reopen_count + case when v_reopen then 1 else 0 end,
         version = version + 1, last_update_at = now(), last_update_by = me.id
   where id = b.id returning * into b;

  perform private.dev_bug_event(b.id, 'PROGRESS', 'DEV', v_work,
    jsonb_build_object('notes', v_notes, 'statusFrom', v_was, 'statusTo', v_to, 'progressFrom', v_prog_was, 'progressTo', v_prog)
    || case when v_key is not null then jsonb_build_object('clientRequestId', v_key) else '{}'::jsonb end);
  if v_to is distinct from v_was then
    perform private.dev_bug_event(b.id, 'STATUS', 'ALL', case when v_to in ('RESOLVED', 'REJECTED', 'CLOSED') then v_text end,
      jsonb_build_object('from', v_was, 'to', v_to) || case when v_reopen then jsonb_build_object('reopened', true) else '{}'::jsonb end);
    perform private.notify(b.reporter_id, 'DEV_BUG_STATUS', 'Your issue ' || b.reference || ' is ' || private.dev_bug_status_label(v_to),
      coalesce(left(case when v_to in ('RESOLVED', 'REJECTED', 'CLOSED') then v_text end, 200), left(b.title, 120)), 'dev_bug', b.id,
      jsonb_build_object('bugId', b.id, 'status', v_to), 'normal');
    perform private.issue_dev_update(b, 'Developer Team: ' || private.dev_bug_status_label(v_to) || '.' ||
      case when v_to in ('RESOLVED', 'REJECTED', 'CLOSED') and b.resolution_note is not null then ' ' || b.resolution_note else '' end);
  end if;
  for d in select t.profile_id from public.dev_team_members t where private.is_developer(t.profile_id) and t.profile_id <> me.id loop
    perform private.notify(d.profile_id, 'DEV_BUG_PROGRESS', 'Bug ' || b.reference || ': update by ' || me.full_name,
      left(v_work, 140) || ' (' || private.dev_bug_status_label(v_to) || ', ' || v_prog || '%)', 'dev_bug', b.id, jsonb_build_object('bugId', b.id, 'status', v_to), 'normal');
  end loop;
  perform private.write_audit('DEV_BUG_PROGRESS_UPDATED', 'dev_bug', b.id, null, null,
    jsonb_build_object('reference', b.reference, 'statusFrom', v_was, 'statusTo', v_to, 'progressFrom', v_prog_was, 'progressTo', v_prog)
    || case when v_reopen then jsonb_build_object('reopened', true) else '{}'::jsonb end);
  return private.dev_bug_json(b, true) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.bug_dev_add_update(uuid, text, text, integer, text, integer, text) from public, anon;
grant execute on function public.bug_dev_add_update(uuid, text, text, integer, text, integer, text) to authenticated;

-- a reply that asks for information would reopen a rejected or duplicate ticket: that is the lead's (20270312000400's body otherwise)
create or replace function public.bug_dev_reply(p_id uuid, p_message text, p_request_info boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
  v_msg text := btrim(coalesce(p_message, ''));
  v_was text;
begin
  if length(v_msg) < 2 or length(v_msg) > 3000 then
    raise exception 'VALIDATION_ERROR: Write the reply (up to 3000 characters). The reporter reads it.' using errcode = '22023';
  end if;
  select * into b from public.dev_bugs where id = p_id for update;
  if b.id is null or not private.bug_team_visible(b.assigned_to) then
    raise exception 'NOT_FOUND: Bug not found.' using errcode = 'P0002';
  end if;
  if b.status = 'CLOSED' then
    raise exception 'CONFLICT: This issue is closed.' using errcode = 'P0001';
  end if;
  if coalesce(p_request_info, false) and b.status in ('REJECTED', 'DUPLICATE') and not private.is_bug_lead(me.id) then
    raise exception 'FORBIDDEN: This ticket is %: only the Team Lead of the Developers team reopens it. You can still reply without asking for information.',
      private.dev_bug_status_label(b.status) using errcode = '42501';
  end if;
  v_was := b.status;
  update public.dev_bugs set status = case when coalesce(p_request_info, false) then 'NEEDS_INFO' else status end, updated_at = now(),
         duplicate_of = case when coalesce(p_request_info, false) then null else duplicate_of end,
         reopen_count = reopen_count + case when coalesce(p_request_info, false) and status in ('REJECTED', 'DUPLICATE', 'RESOLVED') then 1 else 0 end,
         resolved_at = case when coalesce(p_request_info, false) then null else resolved_at end,
         version = case when coalesce(p_request_info, false) and status <> 'NEEDS_INFO' then version + 1 else version end
   where id = b.id returning * into b;
  perform private.dev_bug_event(b.id, 'MESSAGE', 'ALL', v_msg, jsonb_build_object('from', 'DEVELOPER', 'requestInfo', coalesce(p_request_info, false)));
  if v_was is distinct from b.status then
    perform private.dev_bug_event(b.id, 'STATUS', 'ALL', null, jsonb_build_object('from', v_was, 'to', b.status)
      || case when v_was in ('REJECTED', 'DUPLICATE', 'RESOLVED') then jsonb_build_object('reopened', true) else '{}'::jsonb end);
    perform private.issue_dev_update(b, 'The Developer Team needs more information; HR will contact you if needed.');
  end if;
  perform private.notify(b.reporter_id, 'DEV_BUG_MESSAGE',
    case when coalesce(p_request_info, false) then 'The developers need information on ' else 'Developer reply on ' end || b.reference,
    me.full_name || ': ' || left(v_msg, 160), 'dev_bug', b.id, jsonb_build_object('bugId', b.id, 'status', b.status), 'normal');
  perform private.write_audit('DEV_BUG_REPLIED', 'dev_bug', b.id, null, null, jsonb_build_object('reference', b.reference, 'requestInfo', coalesce(p_request_info, false)));
  return private.dev_bug_json(b, true);
end $$;
revoke all on function public.bug_dev_reply(uuid, text, boolean) from public, anon;
grant execute on function public.bug_dev_reply(uuid, text, boolean) to authenticated;

-- the reporter's follow-up on a resolved ticket reopens it, as before: now counted (20270312000400's body otherwise)
create or replace function public.bug_my_follow_up(p_id uuid, p_message text, p_attachments uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_employee();
  b public.dev_bugs;
  v_msg text := btrim(coalesce(p_message, ''));
  v_ids uuid[] := coalesce(p_attachments, '{}'::uuid[]);
  v_n integer;
  v_was text;
  v_to text;
  d record;
begin
  select * into b from public.dev_bugs where id = p_id and reporter_id = me.id for update;
  if b.id is null then
    raise exception 'NOT_FOUND: Issue not found.' using errcode = 'P0002';
  end if;
  if b.status = 'CLOSED' then
    raise exception 'CONFLICT: This issue is closed. Please report a new one.' using errcode = 'P0001';
  end if;
  if length(v_msg) < 2 or length(v_msg) > 3000 then
    raise exception 'VALIDATION_ERROR: Write your message (up to 3000 characters).' using errcode = '22023';
  end if;
  if coalesce(array_length(v_ids, 1), 0) > 5 then
    raise exception 'VALIDATION_ERROR: You can attach up to 5 files.' using errcode = '22023';
  end if;
  if coalesce(array_length(v_ids, 1), 0) > 0 then
    select count(distinct a.id) into v_n from public.employee_issue_attachments a
     where a.id = any (v_ids) and a.uploader_id = me.id and a.status = 'READY' and a.issue_id is null and a.bug_id is null;
    if v_n <> (select count(distinct x) from unnest(v_ids) x) then
      raise exception 'VALIDATION_ERROR: One of the files is not available any more. Please attach it again.' using errcode = '22023';
    end if;
    update public.employee_issue_attachments set bug_id = b.id where id = any (v_ids);
  end if;
  v_was := b.status;
  v_to := case when b.status in ('NEEDS_INFO', 'RESOLVED')
               then case when exists (select 1 from public.dev_bug_events e where e.bug_id = b.id and e.kind = 'PROGRESS') or b.assigned_to is not null then 'IN_PROGRESS' else 'PENDING' end
               else b.status end;
  update public.dev_bugs set status = v_to, resolved_at = case when private.dev_bug_open(v_to) then null else resolved_at end, updated_at = now(),
         reopen_count = reopen_count + case when v_was = 'RESOLVED' and private.dev_bug_open(v_to) then 1 else 0 end,
         version = case when v_to is distinct from v_was then version + 1 else version end
   where id = b.id returning * into b;
  perform private.dev_bug_event(b.id, 'MESSAGE', 'ALL', v_msg, jsonb_build_object('from', 'REPORTER', 'attachments', coalesce(array_length(v_ids, 1), 0)));
  if v_was is distinct from v_to then
    perform private.dev_bug_event(b.id, 'STATUS', 'ALL', null, jsonb_build_object('from', v_was, 'to', v_to, 'byReporter', true)
      || case when v_was = 'RESOLVED' then jsonb_build_object('reopened', true) else '{}'::jsonb end);
  end if;
  for d in select t.profile_id from public.dev_team_members t where private.is_developer(t.profile_id) loop
    perform private.notify_once(d.profile_id, 'DEV_BUG_FOLLOW_UP', 'Follow-up on ' || b.reference, b.reporter_name || ': ' || left(v_msg, 160),
      'dev_bug', b.id, jsonb_build_object('bugId', b.id), 'normal');
  end loop;
  perform private.write_audit('DEV_BUG_FOLLOW_UP', 'dev_bug', b.id, me.department_id, me.team_id, jsonb_build_object('reference', b.reference, 'status', v_to));
  return private.dev_bug_json(b, false);
end $$;
revoke all on function public.bug_my_follow_up(uuid, text, uuid[]) from public, anon;
grant execute on function public.bug_my_follow_up(uuid, text, uuid[]) to authenticated;

notify pgrst, 'reload schema';

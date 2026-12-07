-- =============================================================================
-- Daily Reports: repair a database that missed one or more of the Daily Reports migrations (safe to run twice; nothing is deleted).
--
-- Symptom: Operations Head (and Department Head / Team Lead) -> Daily Reports -> Department Reports shows
--   "This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations."
-- Cause: the screens (merged to main with PR #391) call public.daily_reports_hierarchy, public.daily_report_view and the Previous Reports
--   functions, created by 20270401000100_daily_report_direct_visibility.sql and 20270326000100_daily_report_previous_reports.sql. A database
--   that has not run them answers PGRST202 ("Could not find the function public.daily_reports_hierarchy(...) in the schema cache"), which the
--   API maps to the message above (server/http/errors.ts). 20270401000100 also stops on purpose when an earlier report migration is missing.
-- This file brings every Daily Reports object to the definition on main in one run, whatever subset of the report migrations was run before:
--   * report tables (work_reports, work_report_events, work_report_packages, work_report_package_events, work_report_signals,
--     daily_report_revisions, report_settings): created when missing; missing columns, constraints, indexes, triggers, RLS policies and
--     grants added. Existing rows are kept; the one-time backfills of 20261217000100 / 20261221000100 run only when their columns are new here.
--   * report functions (99): the latest definition (create or replace); out-of-date overloads of the same names are dropped.
--   * helpers of other modules (30): created only if missing, never replaced.
--   * tables and columns of other modules that the reports read: checked first; if one is missing nothing is changed and the error names the
--     migration file to run first.
-- Visibility rules (unchanged, enforced in the database): a submitted daily report is visible at once, without any approval, to the author's
--   Team Lead, the Department Head(s) of the department and the Operations Head(s) of that department; an Operations Head sees only the
--   departments assigned to them; AI Studio keeps its own reports and hierarchy. RLS stays on; nothing is granted to anon.
-- Generated from the migrations on main by scripts/generate_daily_reports_repair.py (do not edit by hand: regenerate).
-- =============================================================================

begin;
-- only warnings and the repair's own notices are shown (not one "already exists, skipping" line per column)
set local client_min_messages = warning;

-- 0. Preflight: other modules' tables and columns the reports read. Nothing is changed if one is missing.
do $$
declare
  v_missing text[] := '{}';
  v_row record;
begin
  for v_row in
    select * from (values
      ('table', 'ai_studio_hr_viewers', null::text, '20270302000100_ai_studio_hr_performance.sql'),
      ('table', 'ai_studio_projects', null::text, '20270105000100_ai_studio.sql'),
      ('table', 'ai_studio_report_events', null::text, '20270105000100_ai_studio.sql'),
      ('table', 'ai_studio_report_tasks', null::text, '20270219000100_ai_studio_consolidated_reports.sql'),
      ('table', 'ai_studio_tasks', null::text, '20270105000100_ai_studio.sql'),
      ('table', 'audit_logs', null::text, '20261006000100_core_schema.sql'),
      ('table', 'department_access', null::text, '20261123000100_department_scopes.sql'),
      ('table', 'department_function_owner', null::text, '20261224000100_department_function_scopes.sql'),
      ('table', 'department_operations_owner', null::text, '20261211000100_employee_approval_hierarchy.sql'),
      ('table', 'departments', null::text, '20261006000100_core_schema.sql'),
      ('table', 'leave_requests', null::text, '20261027000100_hr_attendance_leave_workflow.sql'),
      ('table', 'notifications', null::text, '20261006000100_core_schema.sql'),
      ('table', 'operations_head_departments', null::text, '20261218000100_operations_head_creation.sql'),
      ('table', 'profiles', null::text, '20261006000100_core_schema.sql'),
      ('table', 'teams', null::text, '20261006000100_core_schema.sql'),
      ('table', 'work_tasks', null::text, '20261008000600_work_tasks.sql'),
      ('table', 'ai_studio_daily_reports', null::text, '20270105000100_ai_studio.sql'),
      ('column', 'ai_studio_daily_reports', 'work_description', '20270302000100_ai_studio_hr_performance.sql'),
      ('column', 'ai_studio_daily_reports', 'hr_sent_at', '20270302000100_ai_studio_hr_performance.sql'),
      ('column', 'ai_studio_daily_reports', 'hr_sent_revision', '20270302000100_ai_studio_hr_performance.sql'),
      ('column', 'ai_studio_projects', 'lead_id', '20270414000200_ai_studio_task_fields.sql'),
      ('column', 'ai_studio_projects', 'start_date', '20270414000200_ai_studio_task_fields.sql'),
      ('column', 'ai_studio_projects', 'priority', '20270414000200_ai_studio_task_fields.sql'),
      ('column', 'ai_studio_report_tasks', 'role', '20270415002000_ai_studio_report_helping.sql'),
      ('column', 'ai_studio_tasks', 'start_date', '20270414000200_ai_studio_task_fields.sql'),
      ('column', 'departments', 'facet_of', '20261124000100_wabatalk_support_department.sql'),
      ('column', 'departments', 'facet_division', '20261124000100_wabatalk_support_department.sql'),
      ('column', 'departments', 'unified_sales_support', '20270127000100_international_reseller_departments.sql'),
      ('column', 'operations_head_departments', 'division', '20261224000100_department_function_scopes.sql'),
      ('column', 'profiles', 'head_division', '20261120000100_department_head_division.sql'),
      ('column', 'profiles', 'is_operations_head', '20261205000100_operations_head.sql'),
      ('column', 'profiles', 'hr_sub_role', '20261222000100_hr_recruiter_role.sql'),
      ('column', 'profiles', 'manager_id', '20261223000100_team_lead_ownership.sql'),
      ('column', 'work_tasks', 'division', '20261230000300_task_hierarchy.sql')
    ) as x(kind, tbl, col, file)
  loop
    if (v_row.kind = 'table' and to_regclass('public.' || v_row.tbl) is null)
       or (v_row.kind = 'column' and to_regclass('public.' || v_row.tbl) is not null
           and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = v_row.tbl and column_name = v_row.col)) then
      v_missing := array_append(v_missing, v_row.file || ' (' || v_row.tbl || coalesce('.' || v_row.col, '') || ')');
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    raise exception 'Daily Reports repair stopped before changing anything: run these migrations first, in order, then run this file again: %',
      (select string_agg(m, ', ' order by m) from (select distinct unnest(v_missing) as m) d);
  end if;
end $$;

-- 1. Report tables and columns (latest form). The one-time backfills of earlier migrations run only when their columns are added here.
do $$
declare
  v_had_tl_status boolean := exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_reports' and column_name = 'tl_status');
  v_had_report_settings boolean := to_regclass('public.report_settings') is not null;
begin
  create table if not exists public.work_reports (
    id uuid default gen_random_uuid() not null,
    kind text not null,
    author_id uuid,
    author_name text not null,
    author_designation text,
    department_id uuid not null,
    team_id uuid,
    title text not null,
    report_date date not null,
    period_type text default 'DAILY'::text not null,
    period_start date not null,
    period_end date not null,
    content jsonb default '{}'::jsonb not null,
    status text default 'DRAFT'::text not null,
    revision integer default 1 not null,
    submitted_at timestamp with time zone,
    reviewed_by uuid,
    reviewed_by_name text,
    reviewed_at timestamp with time zone,
    review_comment text,
    created_at timestamp with time zone default now() not null,
    updated_at timestamp with time zone default now() not null,
    team_lead_id uuid,
    team_lead_name text,
    tl_status text,
    tl_reviewer_id uuid,
    tl_reviewer_name text,
    tl_reviewed_at timestamp with time zone,
    tl_comment text,
    dh_status text,
    dh_reviewer_id uuid,
    dh_reviewer_name text,
    dh_reviewed_at timestamp with time zone,
    dh_comment text,
    decision_stage text,
    first_submitted_at timestamp with time zone,
    last_edited_at timestamp with time zone,
    edit_count integer default 0 not null,
    constraint work_reports_pkey PRIMARY KEY (id)
  );
  alter table public.work_reports add column if not exists id uuid default gen_random_uuid() not null;
  alter table public.work_reports add column if not exists kind text;
  alter table public.work_reports add column if not exists author_id uuid;
  alter table public.work_reports add column if not exists author_name text;
  alter table public.work_reports add column if not exists author_designation text;
  alter table public.work_reports add column if not exists department_id uuid;
  alter table public.work_reports add column if not exists team_id uuid;
  alter table public.work_reports add column if not exists title text;
  alter table public.work_reports add column if not exists report_date date;
  alter table public.work_reports add column if not exists period_type text default 'DAILY'::text not null;
  alter table public.work_reports add column if not exists period_start date;
  alter table public.work_reports add column if not exists period_end date;
  alter table public.work_reports add column if not exists content jsonb default '{}'::jsonb not null;
  alter table public.work_reports add column if not exists status text default 'DRAFT'::text not null;
  alter table public.work_reports add column if not exists revision integer default 1 not null;
  alter table public.work_reports add column if not exists submitted_at timestamp with time zone;
  alter table public.work_reports add column if not exists reviewed_by uuid;
  alter table public.work_reports add column if not exists reviewed_by_name text;
  alter table public.work_reports add column if not exists reviewed_at timestamp with time zone;
  alter table public.work_reports add column if not exists review_comment text;
  alter table public.work_reports add column if not exists created_at timestamp with time zone default now() not null;
  alter table public.work_reports add column if not exists updated_at timestamp with time zone default now() not null;
  alter table public.work_reports add column if not exists team_lead_id uuid;
  alter table public.work_reports add column if not exists team_lead_name text;
  alter table public.work_reports add column if not exists tl_status text;
  alter table public.work_reports add column if not exists tl_reviewer_id uuid;
  alter table public.work_reports add column if not exists tl_reviewer_name text;
  alter table public.work_reports add column if not exists tl_reviewed_at timestamp with time zone;
  alter table public.work_reports add column if not exists tl_comment text;
  alter table public.work_reports add column if not exists dh_status text;
  alter table public.work_reports add column if not exists dh_reviewer_id uuid;
  alter table public.work_reports add column if not exists dh_reviewer_name text;
  alter table public.work_reports add column if not exists dh_reviewed_at timestamp with time zone;
  alter table public.work_reports add column if not exists dh_comment text;
  alter table public.work_reports add column if not exists decision_stage text;
  alter table public.work_reports add column if not exists first_submitted_at timestamp with time zone;
  alter table public.work_reports add column if not exists last_edited_at timestamp with time zone;
  alter table public.work_reports add column if not exists edit_count integer default 0 not null;
  create table if not exists public.work_report_events (
    id bigint generated always as identity not null,
    report_id uuid not null,
    actor_id uuid,
    actor_name text not null,
    action text not null,
    from_status text,
    to_status text,
    comment text,
    revision integer default 1 not null,
    created_at timestamp with time zone default now() not null,
    stage text,
    content jsonb,
    constraint work_report_events_pkey PRIMARY KEY (id)
  );
  alter table public.work_report_events add column if not exists id bigint generated always as identity not null;
  alter table public.work_report_events add column if not exists report_id uuid;
  alter table public.work_report_events add column if not exists actor_id uuid;
  alter table public.work_report_events add column if not exists actor_name text;
  alter table public.work_report_events add column if not exists action text;
  alter table public.work_report_events add column if not exists from_status text;
  alter table public.work_report_events add column if not exists to_status text;
  alter table public.work_report_events add column if not exists comment text;
  alter table public.work_report_events add column if not exists revision integer default 1 not null;
  alter table public.work_report_events add column if not exists created_at timestamp with time zone default now() not null;
  alter table public.work_report_events add column if not exists stage text;
  alter table public.work_report_events add column if not exists content jsonb;
  create table if not exists public.work_report_packages (
    id uuid default gen_random_uuid() not null,
    department_id uuid not null,
    period_type text default 'WEEKLY'::text not null,
    period_start date not null,
    period_end date not null,
    note text,
    submitted_by uuid,
    submitted_by_name text,
    submitted_at timestamp with time zone default now() not null,
    updated_at timestamp with time zone default now() not null,
    title text,
    assigned_overview text,
    completed_overview text,
    status text default 'PENDING_OPERATIONS_HEAD'::text not null,
    revision integer default 1 not null,
    stats jsonb,
    oh_reviewer_id uuid,
    oh_reviewer_name text,
    oh_reviewed_at timestamp with time zone,
    oh_comment text,
    sent_to_hr_at timestamp with time zone,
    hr_completed_at timestamp with time zone,
    division text,
    pending_overview text,
    achievements text,
    challenges text,
    daily_edit_flagged_at timestamp with time zone,
    daily_edit_note text,
    constraint work_report_packages_pkey PRIMARY KEY (id)
  );
  alter table public.work_report_packages add column if not exists id uuid default gen_random_uuid() not null;
  alter table public.work_report_packages add column if not exists department_id uuid;
  alter table public.work_report_packages add column if not exists period_type text default 'WEEKLY'::text not null;
  alter table public.work_report_packages add column if not exists period_start date;
  alter table public.work_report_packages add column if not exists period_end date;
  alter table public.work_report_packages add column if not exists note text;
  alter table public.work_report_packages add column if not exists submitted_by uuid;
  alter table public.work_report_packages add column if not exists submitted_by_name text;
  alter table public.work_report_packages add column if not exists submitted_at timestamp with time zone default now() not null;
  alter table public.work_report_packages add column if not exists updated_at timestamp with time zone default now() not null;
  alter table public.work_report_packages add column if not exists title text;
  alter table public.work_report_packages add column if not exists assigned_overview text;
  alter table public.work_report_packages add column if not exists completed_overview text;
  alter table public.work_report_packages add column if not exists status text default 'PENDING_OPERATIONS_HEAD'::text not null;
  alter table public.work_report_packages add column if not exists revision integer default 1 not null;
  alter table public.work_report_packages add column if not exists stats jsonb;
  alter table public.work_report_packages add column if not exists oh_reviewer_id uuid;
  alter table public.work_report_packages add column if not exists oh_reviewer_name text;
  alter table public.work_report_packages add column if not exists oh_reviewed_at timestamp with time zone;
  alter table public.work_report_packages add column if not exists oh_comment text;
  alter table public.work_report_packages add column if not exists sent_to_hr_at timestamp with time zone;
  alter table public.work_report_packages add column if not exists hr_completed_at timestamp with time zone;
  alter table public.work_report_packages add column if not exists division text;
  alter table public.work_report_packages add column if not exists pending_overview text;
  alter table public.work_report_packages add column if not exists achievements text;
  alter table public.work_report_packages add column if not exists challenges text;
  alter table public.work_report_packages add column if not exists daily_edit_flagged_at timestamp with time zone;
  alter table public.work_report_packages add column if not exists daily_edit_note text;
  create table if not exists public.work_report_package_events (
    id bigint generated always as identity not null,
    package_id uuid not null,
    actor_id uuid,
    actor_name text not null,
    action text not null,
    from_status text,
    to_status text,
    comment text,
    revision integer default 1 not null,
    created_at timestamp with time zone default now() not null,
    constraint work_report_package_events_pkey PRIMARY KEY (id)
  );
  alter table public.work_report_package_events add column if not exists id bigint generated always as identity not null;
  alter table public.work_report_package_events add column if not exists package_id uuid;
  alter table public.work_report_package_events add column if not exists actor_id uuid;
  alter table public.work_report_package_events add column if not exists actor_name text;
  alter table public.work_report_package_events add column if not exists action text;
  alter table public.work_report_package_events add column if not exists from_status text;
  alter table public.work_report_package_events add column if not exists to_status text;
  alter table public.work_report_package_events add column if not exists comment text;
  alter table public.work_report_package_events add column if not exists revision integer default 1 not null;
  alter table public.work_report_package_events add column if not exists created_at timestamp with time zone default now() not null;
  create table if not exists public.work_report_signals (
    id bigint generated always as identity not null,
    recipient_id uuid not null,
    report_id uuid,
    event text not null,
    created_at timestamp with time zone default now() not null,
    constraint work_report_signals_pkey PRIMARY KEY (id)
  );
  alter table public.work_report_signals add column if not exists id bigint generated always as identity not null;
  alter table public.work_report_signals add column if not exists recipient_id uuid;
  alter table public.work_report_signals add column if not exists report_id uuid;
  alter table public.work_report_signals add column if not exists event text;
  alter table public.work_report_signals add column if not exists created_at timestamp with time zone default now() not null;
  create table if not exists public.daily_report_revisions (
    id bigint generated always as identity not null,
    source text not null,
    report_id uuid not null,
    revision integer not null,
    snapshot jsonb not null,
    status_at_edit text not null,
    edited_by uuid,
    edited_by_name text,
    created_at timestamp with time zone default now() not null,
    constraint daily_report_revisions_pkey PRIMARY KEY (id)
  );
  alter table public.daily_report_revisions add column if not exists id bigint generated always as identity not null;
  alter table public.daily_report_revisions add column if not exists source text;
  alter table public.daily_report_revisions add column if not exists report_id uuid;
  alter table public.daily_report_revisions add column if not exists revision integer;
  alter table public.daily_report_revisions add column if not exists snapshot jsonb;
  alter table public.daily_report_revisions add column if not exists status_at_edit text;
  alter table public.daily_report_revisions add column if not exists edited_by uuid;
  alter table public.daily_report_revisions add column if not exists edited_by_name text;
  alter table public.daily_report_revisions add column if not exists created_at timestamp with time zone default now() not null;
  create table if not exists public.report_settings (
    id boolean default true not null,
    working_days integer[] default ARRAY[1, 2, 3, 4, 5, 6] not null,
    updated_at timestamp with time zone default now() not null,
    rating_scale jsonb default '[{"label": "Needs improvement", "value": 1}, {"label": "Below expectations", "value": 2}, {"label": "Meets expectations", "value": 3}, {"label": "Exceeds expectations", "value": 4}, {"label": "Outstanding", "value": 5}]'::jsonb not null,
    score_weights jsonb default '{"onTime": 10, "hrRating": 25, "compliance": 20, "taskCompletion": 35, "approvalQuality": 10}'::jsonb not null,
    min_tasks integer default 3 not null,
    min_expected_reports integer default 3 not null,
    updated_by uuid,
    constraint report_settings_pkey PRIMARY KEY (id)
  );
  alter table public.report_settings add column if not exists id boolean default true not null;
  alter table public.report_settings add column if not exists working_days integer[] default ARRAY[1, 2, 3, 4, 5, 6] not null;
  alter table public.report_settings add column if not exists updated_at timestamp with time zone default now() not null;
  alter table public.report_settings add column if not exists rating_scale jsonb default '[{"label": "Needs improvement", "value": 1}, {"label": "Below expectations", "value": 2}, {"label": "Meets expectations", "value": 3}, {"label": "Exceeds expectations", "value": 4}, {"label": "Outstanding", "value": 5}]'::jsonb not null;
  alter table public.report_settings add column if not exists score_weights jsonb default '{"onTime": 10, "hrRating": 25, "compliance": 20, "taskCompletion": 35, "approvalQuality": 10}'::jsonb not null;
  alter table public.report_settings add column if not exists min_tasks integer default 3 not null;
  alter table public.report_settings add column if not exists min_expected_reports integer default 3 not null;
  alter table public.report_settings add column if not exists updated_by uuid;
  alter table public.ai_studio_daily_reports add column if not exists first_submitted_at timestamp with time zone;
  alter table public.ai_studio_daily_reports add column if not exists last_edited_at timestamp with time zone;
  alter table public.ai_studio_daily_reports add column if not exists edit_count integer default 0 not null;
  -- 20261217000100: Team Member reports written before the two-level review keep the Team Lead's decision as the first-stage decision.
  if not v_had_tl_status then
    update public.work_reports r set
      tl_status = case r.status when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' when 'REVISION_REQUIRED' then 'REVISION_REQUIRED' else 'PENDING' end,
      tl_reviewer_id = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by end,
      tl_reviewer_name = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by_name end,
      tl_reviewed_at = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_at end,
      tl_comment = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.review_comment end,
      team_lead_id = coalesce(r.team_lead_id, r.reviewed_by),
      team_lead_name = coalesce(r.team_lead_name, r.reviewed_by_name),
      decision_stage = case when r.status in ('REJECTED', 'REVISION_REQUIRED') then 'TEAM_LEAD' end,
      dh_status = case when r.status = 'APPROVED' then 'PENDING' end,
      status = case when r.status = 'APPROVED' then 'PENDING_DEPARTMENT_HEAD' else r.status end
     where r.kind = 'MEMBER' and r.status <> 'DRAFT' and r.tl_status is null;
  end if;
  -- 20261221000100: a Team Lead's single-stage decision becomes its Department Head decision.
  if not v_had_report_settings then
    update public.work_reports r set
      dh_status = case r.status when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' when 'REVISION_REQUIRED' then 'REVISION_REQUIRED' else 'PENDING' end,
      dh_reviewer_id = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by end,
      dh_reviewer_name = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by_name end,
      dh_reviewed_at = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_at end,
      dh_comment = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.review_comment end
     where r.kind = 'TEAM_LEAD' and r.status <> 'DRAFT' and r.dh_status is null;
  end if;
end $$;
insert into public.report_settings (id) values (true) on conflict (id) do nothing;

-- 2. Constraints: added when missing, replaced when different. Added NOT VALID, then validated; a row that breaks one only gives a notice.
do $$
declare
  v record;
  v_path text := current_setting('search_path');
begin
  -- compare and add with fully qualified names, as they were generated
  perform set_config('search_path', '', true);
  for v in select * from (values
    ('work_reports', 'work_reports_author_id_fkey', 'f', 'FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_reports', 'work_reports_content_check', 'c', 'CHECK ((jsonb_typeof(content) = ''object''::text))'),
    ('work_reports', 'work_reports_decision_stage_check', 'c', 'CHECK ((decision_stage = ANY (ARRAY[''TEAM_LEAD''::text, ''DEPARTMENT_HEAD''::text])))'),
    ('work_reports', 'work_reports_department_id_fkey', 'f', 'FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE RESTRICT'),
    ('work_reports', 'work_reports_dh_comment_check', 'c', 'CHECK ((length(dh_comment) <= 2000))'),
    ('work_reports', 'work_reports_dh_reviewer_id_fkey', 'f', 'FOREIGN KEY (dh_reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_reports', 'work_reports_dh_status_check', 'c', 'CHECK ((dh_status = ANY (ARRAY[''PENDING''::text, ''APPROVED''::text, ''REJECTED''::text, ''REVISION_REQUIRED''::text])))'),
    ('work_reports', 'work_reports_kind_check', 'c', 'CHECK ((kind = ANY (ARRAY[''MEMBER''::text, ''TEAM_LEAD''::text, ''DEPARTMENT_HEAD''::text])))'),
    ('work_reports', 'work_reports_period_check', 'c', 'CHECK (((period_end >= period_start) AND ((period_end - period_start) <= 366)))'),
    ('work_reports', 'work_reports_period_type_check', 'c', 'CHECK ((period_type = ANY (ARRAY[''DAILY''::text, ''WEEKLY''::text, ''MONTHLY''::text, ''CUSTOM''::text])))'),
    ('work_reports', 'work_reports_review_comment_check', 'c', 'CHECK ((length(review_comment) <= 2000))'),
    ('work_reports', 'work_reports_reviewed_by_fkey', 'f', 'FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_reports', 'work_reports_revision_check', 'c', 'CHECK ((revision >= 1))'),
    ('work_reports', 'work_reports_status_check', 'c', 'CHECK ((status = ANY (ARRAY[''DRAFT''::text, ''SUBMITTED''::text, ''UNDER_REVIEW''::text, ''PENDING_DEPARTMENT_HEAD''::text, ''APPROVED''::text, ''REJECTED''::text, ''REVISION_REQUIRED''::text])))'),
    ('work_reports', 'work_reports_team_id_fkey', 'f', 'FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE SET NULL'),
    ('work_reports', 'work_reports_team_lead_id_fkey', 'f', 'FOREIGN KEY (team_lead_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_reports', 'work_reports_title_check', 'c', 'CHECK (((length(btrim(title)) >= 3) AND (length(btrim(title)) <= 200)))'),
    ('work_reports', 'work_reports_tl_comment_check', 'c', 'CHECK ((length(tl_comment) <= 2000))'),
    ('work_reports', 'work_reports_tl_reviewer_id_fkey', 'f', 'FOREIGN KEY (tl_reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_reports', 'work_reports_tl_status_check', 'c', 'CHECK ((tl_status = ANY (ARRAY[''PENDING''::text, ''APPROVED''::text, ''REJECTED''::text, ''REVISION_REQUIRED''::text])))'),
    ('work_report_events', 'work_report_events_action_check', 'c', 'CHECK ((action = ANY (ARRAY[''CREATED''::text, ''SUBMITTED''::text, ''RESUBMITTED''::text, ''OPENED''::text, ''APPROVED''::text, ''REJECTED''::text, ''REVISION_REQUESTED''::text, ''REROUTED''::text])))'),
    ('work_report_events', 'work_report_events_actor_id_fkey', 'f', 'FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_report_events', 'work_report_events_comment_check', 'c', 'CHECK ((length(comment) <= 2000))'),
    ('work_report_events', 'work_report_events_report_id_fkey', 'f', 'FOREIGN KEY (report_id) REFERENCES public.work_reports(id) ON DELETE CASCADE'),
    ('work_report_events', 'work_report_events_stage_check', 'c', 'CHECK ((stage = ANY (ARRAY[''TEAM_LEAD''::text, ''DEPARTMENT_HEAD''::text])))'),
    ('work_report_packages', 'work_report_packages_assigned_overview_check', 'c', 'CHECK ((length(assigned_overview) <= 2000))'),
    ('work_report_packages', 'work_report_packages_completed_overview_check', 'c', 'CHECK ((length(completed_overview) <= 2000))'),
    ('work_report_packages', 'work_report_packages_daily_edit_note_check', 'c', 'CHECK (((daily_edit_note IS NULL) OR (length(daily_edit_note) <= 1000)))'),
    ('work_report_packages', 'work_report_packages_department_id_fkey', 'f', 'FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE CASCADE'),
    ('work_report_packages', 'work_report_packages_division_check', 'c', 'CHECK ((division = ANY (ARRAY[''SALES''::text, ''SUPPORT''::text])))'),
    ('work_report_packages', 'work_report_packages_note_check', 'c', 'CHECK ((length(note) <= 4000))'),
    ('work_report_packages', 'work_report_packages_oh_comment_check', 'c', 'CHECK ((length(oh_comment) <= 2000))'),
    ('work_report_packages', 'work_report_packages_oh_reviewer_id_fkey', 'f', 'FOREIGN KEY (oh_reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_report_packages', 'work_report_packages_period_check', 'c', 'CHECK (((period_end >= period_start) AND ((period_end - period_start) <= 366)))'),
    ('work_report_packages', 'work_report_packages_period_type_check', 'c', 'CHECK ((period_type = ANY (ARRAY[''DAILY''::text, ''WEEKLY''::text, ''MONTHLY''::text, ''CUSTOM''::text])))'),
    ('work_report_packages', 'work_report_packages_revision_check', 'c', 'CHECK ((revision >= 1))'),
    ('work_report_packages', 'work_report_packages_status_check', 'c', 'CHECK ((status = ANY (ARRAY[''DRAFT''::text, ''COMPILING''::text, ''PENDING_OPERATIONS_HEAD''::text, ''REVISION_REQUIRED''::text, ''APPROVED_BY_OPERATIONS_HEAD''::text, ''SENT_TO_HR''::text, ''HR_REVIEW_IN_PROGRESS''::text, ''HR_REVIEW_COMPLETED''::text, ''SUBMITTED_TO_SUPERADMIN''::text])))'),
    ('work_report_packages', 'work_report_packages_submitted_by_fkey', 'f', 'FOREIGN KEY (submitted_by) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_report_packages', 'work_report_packages_title_check', 'c', 'CHECK ((length(title) <= 200))'),
    ('work_report_package_events', 'work_report_package_events_action_check', 'c', 'CHECK ((action = ANY (ARRAY[''COMPILED''::text, ''SAVED''::text, ''SUBMITTED''::text, ''RESUBMITTED''::text, ''APPROVED''::text, ''REVISION_REQUESTED''::text, ''HR_STARTED''::text, ''HR_COMPLETED''::text, ''SUBMITTED_TO_SUPERADMIN''::text, ''SENT_TO_HR_DIRECT''::text])))'),
    ('work_report_package_events', 'work_report_package_events_actor_id_fkey', 'f', 'FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('work_report_package_events', 'work_report_package_events_comment_check', 'c', 'CHECK ((length(comment) <= 2000))'),
    ('work_report_package_events', 'work_report_package_events_package_id_fkey', 'f', 'FOREIGN KEY (package_id) REFERENCES public.work_report_packages(id) ON DELETE CASCADE'),
    ('work_report_signals', 'work_report_signals_recipient_id_fkey', 'f', 'FOREIGN KEY (recipient_id) REFERENCES public.profiles(id) ON DELETE CASCADE'),
    ('daily_report_revisions', 'daily_report_revisions_edited_by_fkey', 'f', 'FOREIGN KEY (edited_by) REFERENCES public.profiles(id) ON DELETE SET NULL'),
    ('daily_report_revisions', 'daily_report_revisions_source_check', 'c', 'CHECK ((source = ANY (ARRAY[''WORK_REPORT''::text, ''AI_STUDIO''::text])))'),
    ('daily_report_revisions', 'daily_report_revisions_source_report_id_revision_key', 'u', 'UNIQUE (source, report_id, revision)'),
    ('report_settings', 'report_settings_id_check', 'c', 'CHECK (id)'),
    ('report_settings', 'report_settings_min_expected_reports_check', 'c', 'CHECK (((min_expected_reports >= 1) AND (min_expected_reports <= 100)))'),
    ('report_settings', 'report_settings_min_tasks_check', 'c', 'CHECK (((min_tasks >= 1) AND (min_tasks <= 100)))'),
    ('report_settings', 'report_settings_updated_by_fkey', 'f', 'FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL')
  ) as c(tbl, name, typ, def)
  loop
    if exists (select 1 from pg_constraint k where k.conrelid = ('public.' || v.tbl)::regclass and k.conname = v.name and pg_get_constraintdef(k.oid) = v.def) then
      continue;
    end if;
    execute format('alter table public.%I drop constraint if exists %I', v.tbl, v.name);
    if v.typ = 'u' then
      begin
        execute format('alter table public.%I add constraint %I %s', v.tbl, v.name, v.def);
      exception when unique_violation then
        raise warning 'Daily Reports repair: % on % not added: existing rows repeat the same values (nothing was changed).', v.name, v.tbl;
      end;
    else
      execute format('alter table public.%I add constraint %I %s not valid', v.tbl, v.name, v.def);
      begin
        execute format('alter table public.%I validate constraint %I', v.tbl, v.name);
      exception when check_violation or foreign_key_violation then
        raise warning 'Daily Reports repair: % on % applies to new rows only: some existing rows do not meet it (they were kept as they are).', v.name, v.tbl;
      end;
    end if;
  end loop;
  perform set_config('search_path', v_path, true);
end $$;

-- 3. Indexes
CREATE INDEX IF NOT EXISTS ai_studio_daily_reports_author_date_idx ON public.ai_studio_daily_reports USING btree (author_id, report_date DESC);
CREATE INDEX IF NOT EXISTS work_report_events_report_idx ON public.work_report_events USING btree (report_id, id);
CREATE INDEX IF NOT EXISTS work_report_package_events_idx ON public.work_report_package_events USING btree (package_id, id);
do $$ begin
  execute 'CREATE UNIQUE INDEX IF NOT EXISTS work_report_packages_scope_uidx ON public.work_report_packages USING btree (department_id, COALESCE(division, ''''::text), period_start, period_end)';
exception when unique_violation then
  raise warning 'Daily Reports repair: index work_report_packages_scope_uidx not added: existing rows repeat the same values (nothing was changed).';
end $$;
CREATE INDEX IF NOT EXISTS work_report_packages_status_idx ON public.work_report_packages USING btree (status, period_end DESC);
CREATE INDEX IF NOT EXISTS work_report_signals_created_idx ON public.work_report_signals USING btree (created_at);
CREATE INDEX IF NOT EXISTS work_report_signals_recipient_idx ON public.work_report_signals USING btree (recipient_id, id DESC);
CREATE INDEX IF NOT EXISTS work_reports_author_date_idx ON public.work_reports USING btree (author_id, report_date);
CREATE INDEX IF NOT EXISTS work_reports_author_idx ON public.work_reports USING btree (author_id, period_end DESC);
CREATE INDEX IF NOT EXISTS work_reports_author_report_date_idx ON public.work_reports USING btree (author_id, report_date) WHERE (status <> 'DRAFT'::text);
CREATE INDEX IF NOT EXISTS work_reports_department_date_idx ON public.work_reports USING btree (department_id, report_date) WHERE (status <> 'DRAFT'::text);
CREATE INDEX IF NOT EXISTS work_reports_department_idx ON public.work_reports USING btree (department_id, kind, status, period_end DESC);
CREATE INDEX IF NOT EXISTS work_reports_member_stage_idx ON public.work_reports USING btree (department_id, status, period_end DESC) WHERE (kind = 'MEMBER'::text);
CREATE INDEX IF NOT EXISTS work_reports_team_idx ON public.work_reports USING btree (team_id, kind, status, period_end DESC);

-- 4. Functions. Out-of-date overloads and versions whose arguments or result changed are dropped first, so create or replace succeeds.
do $$
declare
  v record;
  v_path text := current_setting('search_path');
begin
  perform set_config('search_path', '', true);  -- compare with schema-qualified type names, as generated
  for v in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      join (values
        ('private', 'ai_report_final', 'private.ai_report_final(public.ai_studio_daily_reports)', 'r public.ai_studio_daily_reports', 'text'),
        ('private', 'ai_report_first_submitted', 'private.ai_report_first_submitted(public.ai_studio_daily_reports)', 'r public.ai_studio_daily_reports', 'timestamp with time zone'),
        ('private', 'ai_report_prev_row', 'private.ai_report_prev_row(public.ai_studio_daily_reports)', 'r public.ai_studio_daily_reports', 'jsonb'),
        ('private', 'ai_report_stages', 'private.ai_report_stages(public.ai_studio_daily_reports)', 'r public.ai_studio_daily_reports', 'jsonb'),
        ('private', 'ai_report_tasks', 'private.ai_report_tasks(public.ai_studio_daily_reports)', 'r public.ai_studio_daily_reports', 'jsonb'),
        ('private', 'can_view_report', 'private.can_view_report(public.work_reports)', 'r public.work_reports', 'boolean'),
        ('private', 'clean_task_report', 'private.clean_task_report(jsonb,jsonb)', 'p_content jsonb, p_old jsonb DEFAULT NULL::jsonb', 'jsonb'),
        ('private', 'daily_report_line', 'private.daily_report_line(public.work_reports)', 'r public.work_reports', 'jsonb'),
        ('private', 'daily_report_people', 'private.daily_report_people()', '', 'TABLE(person_id uuid, level text, department_id uuid, team_id uuid, lead_id uuid)'),
        ('private', 'flag_weekly_for_edit', 'private.flag_weekly_for_edit(public.work_reports)', 'r public.work_reports', 'boolean'),
        ('private', 'function_label', 'private.function_label(text)', 'p_division text', 'text'),
        ('private', 'head_covers', 'private.head_covers(uuid,uuid,uuid)', 'p_head uuid, p_department uuid, p_team uuid', 'boolean'),
        ('private', 'head_report_reviewer_ids', 'private.head_report_reviewer_ids(uuid,text)', 'p_department uuid, p_division text', 'SETOF uuid'),
        ('private', 'is_report_reviewer', 'private.is_report_reviewer(public.work_reports)', 'r public.work_reports', 'boolean'),
        ('private', 'like_pattern', 'private.like_pattern(text)', 'p text', 'text'),
        ('private', 'member_report_counts_for_lead', 'private.member_report_counts_for_lead(uuid,uuid,date,date)', 'p_lead uuid, p_author uuid, p_from date, p_to date', 'jsonb'),
        ('private', 'my_weekly_scope', 'private.my_weekly_scope(text)', 'p_division text', 'TABLE(department_id uuid, division text)'),
        ('private', 'package_event', 'private.package_event(uuid,text,text,text,text,integer)', 'p_package uuid, p_action text, p_from text, p_to text, p_comment text, p_revision integer', 'void'),
        ('private', 'package_hr_visible', 'private.package_hr_visible(text)', 'p_status text', 'boolean'),
        ('private', 'package_json', 'private.package_json(public.work_report_packages)', 'p public.work_report_packages', 'jsonb'),
        ('private', 'prev_check_filters', 'private.prev_check_filters(date,date,text,text,integer,integer)', 'p_from date, p_to date, p_status text, p_search text, p_page integer, p_page_size integer', 'void'),
        ('private', 'prev_clean_fields', 'private.prev_clean_fields(text,text,text)', 'p_completed text, p_pending text, p_note text', 'text[]'),
        ('private', 'prev_decision', 'private.prev_decision(text)', 'p text', 'text'),
        ('private', 'prev_stage', 'private.prev_stage(text,text,text,timestamp with time zone,text,text)', 'p_key text, p_status text, p_by text DEFAULT NULL::text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_comment text DEFAULT NULL::text, p_note text DEFAULT NULL::text', 'jsonb'),
        ('private', 'prev_status_matches', 'private.prev_status_matches(text,text)', 'p_final text, p_filter text', 'boolean'),
        ('private', 'prev_status_words', 'private.prev_status_words(text)', 'p_status text', 'text'),
        ('private', 'report_audience', 'private.report_audience(public.work_reports)', 'r public.work_reports', 'SETOF uuid'),
        ('private', 'report_date_taken', 'private.report_date_taken(uuid,date,uuid)', 'p_author uuid, p_date date, p_except uuid', 'boolean'),
        ('private', 'report_division', 'private.report_division(public.work_reports)', 'r public.work_reports', 'text'),
        ('private', 'report_event', 'private.report_event(uuid,text,text,text,text,integer)', 'p_report uuid, p_action text, p_from text, p_to text, p_comment text, p_revision integer', 'void'),
        ('private', 'report_event_stage', 'private.report_event_stage(uuid,text,text,text,text,integer,text)', 'p_report uuid, p_action text, p_from text, p_to text, p_comment text, p_revision integer, p_stage text', 'void'),
        ('private', 'report_expected_days', 'private.report_expected_days(uuid,date,date)', 'p_person uuid, p_from date, p_to date', 'integer'),
        ('private', 'report_heads_of', 'private.report_heads_of(uuid,uuid)', 'p_department uuid, p_team uuid', 'SETOF uuid'),
        ('private', 'report_json', 'private.report_json(public.work_reports,boolean)', 'r public.work_reports, p_content boolean DEFAULT false', 'jsonb'),
        ('private', 'report_kind_of', 'private.report_kind_of(text)', 'p_level text', 'text'),
        ('private', 'report_lead_of', 'private.report_lead_of(public.work_reports)', 'r public.work_reports', 'uuid'),
        ('private', 'report_level', 'private.report_level()', '', 'text'),
        ('private', 'report_member_without_lead', 'private.report_member_without_lead(public.work_reports)', 'r public.work_reports', 'boolean'),
        ('private', 'report_oh_ids', 'private.report_oh_ids(public.work_reports)', 'r public.work_reports', 'SETOF uuid'),
        ('private', 'report_people', 'private.report_people(uuid,uuid)', 'p_department uuid, p_head uuid', 'TABLE(id uuid, kind text, team_id uuid, full_name text, designation text)'),
        ('private', 'report_released_to_hr', 'private.report_released_to_hr(uuid,date)', 'p_department uuid, p_day date', 'boolean'),
        ('private', 'report_review_stage', 'private.report_review_stage(public.work_reports)', 'r public.work_reports', 'text'),
        ('private', 'report_reviewer_ids', 'private.report_reviewer_ids(text,uuid,uuid)', 'p_kind text, p_department uuid, p_team uuid', 'SETOF uuid'),
        ('private', 'report_reviewers_of', 'private.report_reviewers_of(public.work_reports)', 'r public.work_reports', 'SETOF uuid'),
        ('private', 'report_scope_departments', 'private.report_scope_departments()', '', 'SETOF uuid'),
        ('private', 'report_scope_stats', 'private.report_scope_stats(uuid,uuid,date,date)', 'p_department uuid, p_head uuid, p_from date, p_to date', 'jsonb'),
        ('private', 'report_scope_stats', 'private.report_scope_stats(uuid,uuid,date,date,text)', 'p_department uuid, p_head uuid, p_from date, p_to date, p_division text', 'jsonb'),
        ('private', 'report_weekly_package', 'private.report_weekly_package(public.work_reports)', 'r public.work_reports', 'public.work_report_packages'),
        ('private', 'report_word_limits', 'private.report_word_limits(text,text,text)', 'p_completed text, p_pending text, p_note text', 'void'),
        ('private', 'report_word_max', 'private.report_word_max(text,text,text)', 'p_completed text, p_pending text, p_note text', 'void'),
        ('private', 'sole_team_lead', 'private.sole_team_lead(uuid)', 'p_team uuid', 'uuid'),
        ('private', 'super_admin_ids', 'private.super_admin_ids()', '', 'SETOF uuid'),
        ('private', 'team_lead_box', 'private.team_lead_box(public.profiles,date,date)', 'p_lead public.profiles, p_from date, p_to date', 'jsonb'),
        ('private', 'team_lead_box', 'private.team_lead_box(public.profiles,date,date,boolean)', 'p_lead public.profiles, p_from date, p_to date, p_all boolean', 'jsonb'),
        ('private', 'tg_package_clear_daily_flag', 'private.tg_package_clear_daily_flag()', '', 'trigger'),
        ('private', 'tg_report_first_submitted', 'private.tg_report_first_submitted()', '', 'trigger'),
        ('private', 'tg_reports_not_ai_studio', 'private.tg_reports_not_ai_studio()', '', 'trigger'),
        ('private', 'tg_work_report_package_signal', 'private.tg_work_report_package_signal()', '', 'trigger'),
        ('private', 'tg_work_report_signal', 'private.tg_work_report_signal()', '', 'trigger'),
        ('private', 'week_check', 'private.week_check(date)', 'p_week_start date', 'void'),
        ('private', 'weekly_package', 'private.weekly_package(uuid,text,date,date)', 'p_department uuid, p_division text, p_from date, p_to date', 'public.work_report_packages'),
        ('private', 'weekly_reviewer_ids', 'private.weekly_reviewer_ids(uuid,text)', 'p_department uuid, p_division text', 'SETOF uuid'),
        ('private', 'weekly_routing_issue', 'private.weekly_routing_issue(uuid,text)', 'p_department uuid, p_division text', 'text'),
        ('private', 'weekly_scope_heads', 'private.weekly_scope_heads(uuid,text)', 'p_department uuid, p_division text', 'SETOF uuid'),
        ('private', 'weekly_scope_options', 'private.weekly_scope_options(uuid,text)', 'p_department uuid, p_division text', 'TABLE(division text)'),
        ('private', 'weekly_scopes', 'private.weekly_scopes()', '', 'TABLE(department_id uuid, division text)'),
        ('private', 'work_report_final', 'private.work_report_final(public.work_reports)', 'r public.work_reports', 'text'),
        ('private', 'work_report_first_submitted', 'private.work_report_first_submitted(public.work_reports)', 'r public.work_reports', 'timestamp with time zone'),
        ('private', 'work_report_prev_row', 'private.work_report_prev_row(public.work_reports)', 'r public.work_reports', 'jsonb'),
        ('private', 'work_report_stages', 'private.work_report_stages(public.work_reports,boolean)', 'r public.work_reports, p_weekly boolean DEFAULT true', 'jsonb'),
        ('public', 'ai_studio_report_edit_resubmit', 'public.ai_studio_report_edit_resubmit(uuid,text,text,text,integer)', 'p_id uuid, p_work_completed text, p_pending_work text, p_remarks text, p_expected_revision integer DEFAULT NULL::integer', 'jsonb'),
        ('public', 'ai_studio_report_previous_get', 'public.ai_studio_report_previous_get(uuid)', 'p_id uuid', 'jsonb'),
        ('public', 'ai_studio_reports_previous', 'public.ai_studio_reports_previous(date,date,text,text,integer,integer)', 'p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10', 'jsonb'),
        ('public', 'daily_report_view', 'public.daily_report_view(uuid)', 'p_id uuid', 'jsonb'),
        ('public', 'daily_reports_hierarchy', 'public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text)', 'p_from date, p_to date, p_department uuid DEFAULT NULL::uuid, p_team uuid DEFAULT NULL::uuid, p_designation text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text', 'jsonb'),
        ('public', 'operations_people_daily', 'public.operations_people_daily(uuid,date,date)', 'p_department uuid, p_from date, p_to date', 'jsonb'),
        ('public', 'weekly_report_routing_review', 'public.weekly_report_routing_review()', '', 'jsonb'),
        ('public', 'work_report_delete_draft', 'public.work_report_delete_draft(uuid)', 'p_id uuid', 'void'),
        ('public', 'work_report_edit_resubmit', 'public.work_report_edit_resubmit(uuid,text,text,text,integer)', 'p_id uuid, p_work_completed text, p_pending_work text, p_remarks text, p_expected_revision integer DEFAULT NULL::integer', 'jsonb'),
        ('public', 'work_report_get', 'public.work_report_get(uuid)', 'p_id uuid', 'jsonb'),
        ('public', 'work_report_package_submit', 'public.work_report_package_submit(date,date,text,text)', 'p_from date, p_to date, p_period_type text, p_note text DEFAULT NULL::text', 'jsonb'),
        ('public', 'work_report_previous_get', 'public.work_report_previous_get(uuid)', 'p_id uuid', 'jsonb'),
        ('public', 'work_report_review', 'public.work_report_review(uuid,text,text)', 'p_id uuid, p_decision text, p_comment text DEFAULT NULL::text', 'jsonb'),
        ('public', 'work_report_save', 'public.work_report_save(uuid,text,date,text,date,date,jsonb)', 'p_id uuid, p_title text, p_report_date date, p_period_type text, p_period_start date, p_period_end date, p_content jsonb', 'jsonb'),
        ('public', 'work_report_submit', 'public.work_report_submit(uuid)', 'p_id uuid', 'jsonb'),
        ('public', 'work_report_weekly_review', 'public.work_report_weekly_review(uuid,text,text)', 'p_package uuid, p_decision text, p_comment text DEFAULT NULL::text', 'jsonb'),
        ('public', 'work_report_weekly_save', 'public.work_report_weekly_save(date,text,text,text,text,boolean)', 'p_week_start date, p_title text, p_assigned_overview text, p_completed_overview text, p_remarks text, p_submit boolean DEFAULT false', 'jsonb'),
        ('public', 'work_report_weekly_save', 'public.work_report_weekly_save(date,text,text,text,text,boolean,text)', 'p_week_start date, p_title text, p_assigned_overview text, p_completed_overview text, p_remarks text, p_submit boolean, p_division text', 'jsonb'),
        ('public', 'work_report_weekly_save', 'public.work_report_weekly_save(date,text,text,text,text,boolean,text,text,text,text)', 'p_week_start date, p_title text, p_assigned_overview text, p_completed_overview text, p_remarks text, p_submit boolean, p_division text, p_pending_overview text, p_achievements text, p_challenges text', 'jsonb'),
        ('public', 'work_reports_context', 'public.work_reports_context()', '', 'jsonb'),
        ('public', 'work_reports_daily_summary', 'public.work_reports_daily_summary(date,uuid)', 'p_date date DEFAULT NULL::date, p_department uuid DEFAULT NULL::uuid', 'jsonb'),
        ('public', 'work_reports_department', 'public.work_reports_department(date,date)', 'p_from date, p_to date', 'jsonb'),
        ('public', 'work_reports_inbox', 'public.work_reports_inbox(text,date,date,uuid)', 'p_status text DEFAULT NULL::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_author uuid DEFAULT NULL::uuid', 'jsonb'),
        ('public', 'work_reports_member_approvals', 'public.work_reports_member_approvals(text,date,date)', 'p_status text DEFAULT NULL::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date', 'jsonb'),
        ('public', 'work_reports_mine', 'public.work_reports_mine(text)', 'p_status text DEFAULT NULL::text', 'jsonb'),
        ('public', 'work_reports_my_tasks', 'public.work_reports_my_tasks()', '', 'jsonb'),
        ('public', 'work_reports_operations', 'public.work_reports_operations(date,date)', 'p_from date, p_to date', 'jsonb'),
        ('public', 'work_reports_operations_department', 'public.work_reports_operations_department(uuid,date,date)', 'p_department uuid, p_from date, p_to date', 'jsonb'),
        ('public', 'work_reports_previous', 'public.work_reports_previous(date,date,text,text,integer,integer)', 'p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10', 'jsonb'),
        ('public', 'work_reports_team_box', 'public.work_reports_team_box(date,date)', 'p_from date, p_to date', 'jsonb'),
        ('public', 'work_reports_weekly', 'public.work_reports_weekly(date)', 'p_week_start date', 'jsonb'),
        ('public', 'work_reports_weekly', 'public.work_reports_weekly(date,text)', 'p_week_start date, p_division text', 'jsonb'),
        ('public', 'work_reports_weekly_board', 'public.work_reports_weekly_board(date)', 'p_week_start date', 'jsonb'),
        ('public', 'work_reports_weekly_pending', 'public.work_reports_weekly_pending()', '', 'jsonb')
      ) as w(ns, name, sig, args, result) on w.ns = n.nspname and w.name = p.proname
     where p.prokind = 'f'
     group by p.oid
    having not bool_or(p.oid::regprocedure::text = w.sig and pg_get_function_arguments(p.oid) = w.args and pg_get_function_result(p.oid) = w.result)
  loop
    execute format('drop function %s', v.sig);
  end loop;
  perform set_config('search_path', v_path, true);
end $$;
-- the bodies are checked when they run (as pg_dump does): some overloads call each other
set local check_function_bodies = off;

-- private.request_header(text): another module's helper (latest: 20261123000100_department_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.request_header(text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.request_header(p_name text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return nullif(btrim(current_setting('request.headers', true)::json ->> lower(p_name)), '');
exception when others then
  return null;
end $function$;
revoke all on function private.request_header(text) from public, anon, authenticated;
grant execute on function private.request_header(text) to authenticated;
grant execute on function private.request_header(text) to service_role;
$fn$;
  end if;
end $$;

-- private.requested_scope(): another module's helper (latest: 20261124000100_wabatalk_support_department.sql); created only if missing
do $$ begin
  if to_regprocedure('private.requested_scope()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.requested_scope()
 RETURNS TABLE(department_id uuid, division text, is_facet boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(d.facet_of, d.id), coalesce(d.facet_division, upper(private.request_header('x-active-division'))), d.facet_of is not null
    from public.departments d
   where d.id::text = lower(private.request_header('x-active-department'))
$function$;
revoke all on function private.requested_scope() from public, anon, authenticated;
grant execute on function private.requested_scope() to authenticated;
grant execute on function private.requested_scope() to service_role;
$fn$;
  end if;
end $$;

-- private.base_department(uuid): another module's helper (latest: 20261205000100_operations_head.sql); created only if missing
do $$ begin
  if to_regprocedure('private.base_department(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.base_department(p_department uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(d.facet_of, d.id) from public.departments d where d.id = p_department
$function$;
revoke all on function private.base_department(uuid) from public, anon, authenticated;
grant execute on function private.base_department(uuid) to authenticated;
grant execute on function private.base_department(uuid) to service_role;
$fn$;
  end if;
end $$;

-- private.scopes_of(uuid): another module's helper (latest: 20270331000100_unified_departments_whole_in_every_scope.sql); created only if missing
do $$ begin
  if to_regprocedure('private.scopes_of(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.scopes_of(p_profile uuid)
 RETURNS TABLE(department_id uuid, division text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct coalesce(d.facet_of, d.id),
         -- International / Reseller (unified Sales + Support): always the whole department, whichever source gave it
         case when b.unified_sales_support then null else coalesce(d.facet_division, r.division) end
    from (select p.department_id, p.head_division as division
            from public.profiles p
           where p.id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.department_id is not null
             and not (p.is_operations_head and exists (select 1 from public.operations_head_departments o
                                                         where o.profile_id = p.id and private.base_department(o.department_id) = private.base_department(p.department_id)))
          union
          select a.department_id, a.division
            from public.department_access a
            join public.profiles p on p.id = a.profile_id
           where a.profile_id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD'
          union
          -- an Operations Head's assigned departments: the row's function, else the person's
          select o.department_id, coalesce(o.division, p.head_division)
            from public.operations_head_departments o
            join public.profiles p on p.id = o.profile_id
           where o.profile_id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.is_operations_head) r
    join public.departments d on d.id = r.department_id
    join public.departments b on b.id = coalesce(d.facet_of, d.id)
   where b.unified_sales_support or d.facet_division is null or r.division is null or r.division = d.facet_division
$function$;
revoke all on function private.scopes_of(uuid) from public, anon, authenticated;
grant execute on function private.scopes_of(uuid) to authenticated;
grant execute on function private.scopes_of(uuid) to service_role;
$fn$;
  end if;
end $$;

-- private.my_scopes(): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.my_scopes()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.my_scopes()
 RETURNS TABLE(department_id uuid, division text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.department_id, s.division from private.scopes_of(auth.uid()) s
$function$;
revoke all on function private.my_scopes() from public, anon, authenticated;
grant execute on function private.my_scopes() to authenticated;
grant execute on function private.my_scopes() to service_role;
$fn$;
  end if;
end $$;

-- private.active_department_id(): another module's helper (latest: 20261124000100_wabatalk_support_department.sql); created only if missing
do $$ begin
  if to_regprocedure('private.active_department_id()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.active_department_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select s.department_id from private.my_scopes() s join private.requested_scope() r on r.department_id = s.department_id
      where not r.is_facet or s.division is null or s.division = r.division limit 1),
    (select p.department_id from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE'))
$function$;
revoke all on function private.active_department_id() from public, anon, authenticated;
grant execute on function private.active_department_id() to authenticated;
grant execute on function private.active_department_id() to service_role;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.ai_report_final(r public.ai_studio_daily_reports)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when r.status = 'APPROVED' then 'APPROVED'
    when r.status = 'REJECTED_BY_TL' then 'REJECTED'
    when r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH') then 'RETURNED'
    when r.status = 'DRAFT' then 'DRAFT'
    when r.revision > 1 then 'RESUBMITTED'
    else 'PENDING' end
$function$;
revoke all on function private.ai_report_final(public.ai_studio_daily_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.ai_report_first_submitted(r public.ai_studio_daily_reports)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(r.first_submitted_at,
                  (select min(e.created_at) from public.ai_studio_report_events e where e.report_id = r.id and e.action in ('SUBMITTED', 'RESUBMITTED')),
                  r.submitted_at)
$function$;
revoke all on function private.ai_report_first_submitted(public.ai_studio_daily_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.prev_stage(p_key text, p_status text, p_by text DEFAULT NULL::text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_comment text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('key', p_key, 'status', p_status, 'by', p_by, 'at', p_at, 'comment', p_comment, 'note', p_note)
$function$;
revoke all on function private.prev_stage(text,text,text,timestamp with time zone,text,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.ai_report_stages(r public.ai_studio_daily_reports)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tl_name text := (select p.full_name from public.profiles p where p.id = coalesce(r.tl_reviewed_by, r.lead_id));
  v_dh_name text := (select p.full_name from public.profiles p where p.id = r.dh_reviewed_by);
  v_tl_step boolean := r.author_role = 'MEMBER' and (r.lead_id is not null or r.tl_reviewed_at is not null or r.status in ('PENDING_TL_APPROVAL', 'RETURNED_BY_TL', 'REJECTED_BY_TL'));
  v_dh_step boolean := not v_tl_step or r.status in ('PENDING_DH_APPROVAL', 'RETURNED_BY_DH') or r.dh_reviewed_at is not null;
  v_tl jsonb;
  v_dh jsonb;
  v_hr jsonb;
  v_st text;
begin
  if v_tl_step then
    v_st := case r.status
      when 'PENDING_TL_APPROVAL' then case when r.revision > 1 then 'RESUBMITTED' else 'PENDING' end
      when 'RETURNED_BY_TL' then 'RETURNED' when 'REJECTED_BY_TL' then 'REJECTED'
      when 'SUBMITTED' then 'PENDING'
      else case when r.tl_reviewed_at is not null then 'APPROVED' else 'PENDING' end end;
    v_tl := private.prev_stage('TEAM_LEAD', v_st, v_tl_name, case when v_st in ('APPROVED', 'RETURNED', 'REJECTED') then r.tl_reviewed_at end, r.tl_comment);
  else
    v_tl := private.prev_stage('TEAM_LEAD', 'NOT_APPLICABLE', null, null, null,
      case when r.author_role = 'LEAD' then 'A Team Lead''s own report goes to the Department Head' else 'No Team Lead assigned: sent to the Department Head' end);
  end if;
  if v_dh_step then
    v_st := case r.status
      when 'PENDING_DH_APPROVAL' then case when r.revision > 1 then 'RESUBMITTED' else 'PENDING' end
      when 'RETURNED_BY_DH' then 'RETURNED'
      when 'APPROVED' then 'APPROVED'
      when 'PENDING_TL_APPROVAL' then 'AWAITING_PREVIOUS'
      else 'NOT_APPLICABLE' end;
    v_dh := private.prev_stage('DEPARTMENT_HEAD', v_st, v_dh_name, case when v_st in ('APPROVED', 'RETURNED') then r.dh_reviewed_at end, r.dh_comment);
  else
    v_dh := private.prev_stage('DEPARTMENT_HEAD', 'NOT_APPLICABLE', null, null, null, 'The Team Lead''s approval is final');
  end if;
  -- HR (AI Studio Performance): the current version reached HR, or is on its way
  v_hr := case
    when r.hr_sent_at is not null and r.hr_sent_revision = r.revision then private.prev_stage('HR', 'FORWARDED', null, r.hr_sent_at, null, 'Sent to HR (AI Studio Performance)')
    when r.status in ('REJECTED_BY_TL', 'DRAFT') then private.prev_stage('HR', 'NOT_APPLICABLE')
    else private.prev_stage('HR', 'AWAITING_PREVIOUS', null, null, null,
      case when r.hr_sent_at is not null then format('Version %s reached HR on %s; this version goes to HR once approved', r.hr_sent_revision, to_char(r.hr_sent_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'))
           else 'Sent to HR once approved' end) end;
  return jsonb_build_array(v_tl, v_dh, v_hr);
end $function$;
revoke all on function private.ai_report_stages(public.ai_studio_daily_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.ai_report_tasks(r public.ai_studio_daily_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when r.project_id is null then
    coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'project', pr.name) order by rt.position)
                from public.ai_studio_report_tasks rt join public.ai_studio_tasks t on t.id = rt.task_id
                left join public.ai_studio_projects pr on pr.id = t.project_id
               where rt.report_id = r.id), '[]'::jsonb)
  else
    jsonb_build_array(jsonb_build_object('id', r.task_id, 'project', (select pr.name from public.ai_studio_projects pr where pr.id = r.project_id),
      'title', coalesce((select t.title from public.ai_studio_tasks t where t.id = r.task_id), 'No specific task')))
  end
$function$;
revoke all on function private.ai_report_tasks(public.ai_studio_daily_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.ai_report_prev_row(r public.ai_studio_daily_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', r.id, 'source', 'AI_STUDIO', 'kind', r.author_role, 'title', null, 'reportDate', r.report_date,
    'tasks', private.ai_report_tasks(r),
    'workCompletedPreview', left(coalesce(r.work_completed, r.work_description, ''), 200),
    'submittedAt', r.submitted_at, 'firstSubmittedAt', private.ai_report_first_submitted(r),
    'lastEditedAt', r.last_edited_at, 'updatedAt', r.updated_at, 'revision', r.revision, 'editCount', r.edit_count,
    'status', r.status, 'finalStatus', private.ai_report_final(r), 'stages', private.ai_report_stages(r),
    'canEdit', r.status <> 'DRAFT' and r.author_id = auth.uid())
$function$;
revoke all on function private.ai_report_prev_row(public.ai_studio_daily_reports) from public, anon, authenticated;

-- private.ai_studio_department(): another module's helper (latest: 20270108000100_ai_studio_dashboard_routing.sql); created only if missing
do $$ begin
  if to_regprocedure('private.ai_studio_department()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.ai_studio_department()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select id from public.departments where slug = 'ai-studio'),
    (select id from public.departments where lower(btrim(name)) = 'ai studio' order by created_at limit 1))
$function$;
revoke all on function private.ai_studio_department() from public, anon, authenticated;
grant execute on function private.ai_studio_department() to authenticated;
grant execute on function private.ai_studio_department() to service_role;
$fn$;
  end if;
end $$;

-- private.ai_studio_head_ids(): another module's helper (latest: 20270106000100_ai_studio_superadmin_head.sql); created only if missing
do $$ begin
  if to_regprocedure('private.ai_studio_head_ids()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.ai_studio_head_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id from public.profiles p
   where p.status = 'ACTIVE'
     and (p.role = 'SUPER_ADMIN' or (p.department_id = private.ai_studio_department() and p.role = 'DEPARTMENT_HEAD'))
$function$;
revoke all on function private.ai_studio_head_ids() from public, anon, authenticated;
grant execute on function private.ai_studio_head_ids() to authenticated;
grant execute on function private.ai_studio_head_ids() to service_role;
$fn$;
  end if;
end $$;

-- private.is_hr_staff_profile(uuid): another module's helper (latest: 20270205000200_team_attendance_corrections.sql); created only if missing
do $$ begin
  if to_regprocedure('private.is_hr_staff_profile(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.is_hr_staff_profile(p_profile uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.profiles p left join public.departments d on d.id = p.department_id
                  where p.id = p_profile and p.status = 'ACTIVE'
                    and (p.role = 'SUPER_ADMIN' or (d.slug = 'hr' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')))
$function$;
revoke all on function private.is_hr_staff_profile(uuid) from public, anon, authenticated;
$fn$;
  end if;
end $$;

-- private.ai_studio_hr_viewer_ids(): another module's helper (latest: 20270302000100_ai_studio_hr_performance.sql); created only if missing
do $$ begin
  if to_regprocedure('private.ai_studio_hr_viewer_ids()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.ai_studio_hr_viewer_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select v.profile_id from public.ai_studio_hr_viewers v where private.is_hr_staff_profile(v.profile_id)
     and exists (select 1 from public.profiles p where p.id = v.profile_id and p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN')
$function$;
revoke all on function private.ai_studio_hr_viewer_ids() from public, anon, authenticated;
$fn$;
  end if;
end $$;

-- private.ai_studio_role(uuid): another module's helper (latest: 20270105000100_ai_studio.sql); created only if missing
do $$ begin
  if to_regprocedure('private.ai_studio_role(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.ai_studio_role(p_profile uuid DEFAULT auth.uid())
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p.role = 'SUPER_ADMIN' then 'ADMIN'
    when p.department_id is distinct from private.ai_studio_department() then null
    when p.role = 'DEPARTMENT_HEAD' then 'HEAD'
    when p.role = 'TEAM_HEAD' then 'LEAD'
    when p.role = 'TEAM_MEMBER' then 'MEMBER'
  end
  from public.profiles p where p.id = p_profile and p.status = 'ACTIVE'
$function$;
revoke all on function private.ai_studio_role(uuid) from public, anon, authenticated;
grant execute on function private.ai_studio_role(uuid) to authenticated;
grant execute on function private.ai_studio_role(uuid) to service_role;
$fn$;
  end if;
end $$;

-- private.scope_division_in(uuid,uuid): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.scope_division_in(uuid,uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.scope_division_in(p_profile uuid, p_department uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when bool_or(s.division is null) or count(distinct s.division) > 1 then null else min(s.division) end
    from private.scopes_of(p_profile) s
   where s.department_id = private.base_department(p_department)
$function$;
revoke all on function private.scope_division_in(uuid,uuid) from public, anon, authenticated;
grant execute on function private.scope_division_in(uuid,uuid) to authenticated;
grant execute on function private.scope_division_in(uuid,uuid) to service_role;
$fn$;
  end if;
end $$;

-- private.assigner_department(uuid): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.assigner_department(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.assigner_department(p_department uuid DEFAULT NULL::uuid)
 RETURNS TABLE(department_id uuid, head_division text, is_admin boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if me.role = 'SUPER_ADMIN' then
    if p_department is null then
      raise exception 'VALIDATION_ERROR: Choose the department.' using errcode = 'P0001';
    end if;
    return query select private.base_department(p_department), null::text, true;
  elsif me.role = 'DEPARTMENT_HEAD' then
    -- no department named: the department the head is working in right now (the switcher in the header), which is the home one by default
    if p_department is null and not me.is_operations_head then
      p_department := private.active_department_id();
    end if;
    if p_department is null or private.base_department(p_department) = private.base_department(me.department_id) then
      if me.is_operations_head or p_department is null or private.base_department(p_department) = private.base_department(me.department_id) then
        return query select private.base_department(me.department_id),
          case when me.is_operations_head then me.head_division else private.scope_division_in(me.id, me.department_id) end, false;
        return;
      end if;
    end if;
    if me.is_operations_head or not exists (select 1 from private.scopes_of(me.id) s where s.department_id = private.base_department(p_department)) then
      raise exception 'FORBIDDEN: You can only manage your own department.' using errcode = '42501';
    end if;
    return query select private.base_department(p_department), private.scope_division_in(me.id, p_department), false;
  else
    raise exception 'FORBIDDEN: Only a Department Head can do this.' using errcode = '42501';
  end if;
end $function$;
revoke all on function private.assigner_department(uuid) from public, anon, authenticated;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.head_covers(p_head uuid, p_department uuid, p_team uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.profiles h
     where h.id = p_head and h.status = 'ACTIVE' and h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head
       and exists (select 1 from private.scopes_of(h.id) s
                    where s.department_id = p_department
                      and (s.division is null or p_team is null
                           or coalesce((select t.division::text from public.teams t where t.id = p_team), 'GENERAL') in ('GENERAL', s.division))))
$function$;
revoke all on function private.head_covers(uuid,uuid,uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_division(r public.work_reports)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when r.kind = 'DEPARTMENT_HEAD' then private.scope_division_in(r.author_id, r.department_id)
              else (select nullif(t.division::text, 'GENERAL') from public.teams t where t.id = r.team_id) end
$function$;
revoke all on function private.report_division(public.work_reports) from public, anon, authenticated;

-- private.owner_of_department(uuid): another module's helper (latest: 20261211000100_employee_approval_hierarchy.sql); created only if missing
do $$ begin
  if to_regprocedure('private.owner_of_department(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.owner_of_department(p_department uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.operations_head_id
    from public.department_operations_owner o
    join public.profiles p on p.id = o.operations_head_id
   where o.department_id in (p_department, private.base_department(p_department))
     and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.is_operations_head
     and exists (select 1 from private.scopes_of(p.id) s where s.department_id = private.base_department(p_department))
   order by (o.department_id = p_department) desc
   limit 1
$function$;
revoke all on function private.owner_of_department(uuid) from public, anon, authenticated;
$fn$;
  end if;
end $$;

-- private.scope_covers(uuid,uuid,text): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.scope_covers(uuid,uuid,text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.scope_covers(p_profile uuid, p_department uuid, p_division text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from private.scopes_of(p_profile) s
                  where s.department_id = private.base_department(p_department)
                    and (s.division is null or (p_division is not null and p_division <> 'GENERAL' and s.division = p_division)))
$function$;
revoke all on function private.scope_covers(uuid,uuid,text) from public, anon, authenticated;
grant execute on function private.scope_covers(uuid,uuid,text) to authenticated;
grant execute on function private.scope_covers(uuid,uuid,text) to service_role;
$fn$;
  end if;
end $$;

-- private.operations_owner_for(uuid,text): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.operations_owner_for(uuid,text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.operations_owner_for(p_department uuid, p_division text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.id from (
    -- the Operations Head named for this function of the department
    select p.id, 1 as rank
      from public.department_function_owner o join public.profiles p on p.id = o.operations_head_id
     where o.department_id = private.base_department(p_department) and p_division in ('SALES', 'SUPPORT') and o.division = p_division
       and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.is_operations_head
       and private.scope_covers(p.id, p_department, p_division)
    union all
    -- else the department-level owner, only when their scope covers this function (a Support Operations Head never approves a Sales head)
    select o.id, 2 from (select private.owner_of_department(p_department) as id) o
     where o.id is not null and private.scope_covers(o.id, p_department, p_division)) x
   order by x.rank limit 1
$function$;
revoke all on function private.operations_owner_for(uuid,text) from public, anon, authenticated;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.weekly_reviewer_ids(p_department uuid, p_division text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.o from (select private.operations_owner_for(private.base_department(p_department), nullif(p_division, 'GENERAL')) as o) x
   where x.o is not null
$function$;
revoke all on function private.weekly_reviewer_ids(uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.head_report_reviewer_ids(p_department uuid, p_division text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x from private.weekly_reviewer_ids(p_department, p_division) x
  union
  select y from (values ('SALES'), ('SUPPORT')) v (dv)
         cross join lateral private.weekly_reviewer_ids(p_department, v.dv) y
   where p_division is null and not exists (select 1 from private.weekly_reviewer_ids(p_department, null))
$function$;
revoke all on function private.head_report_reviewer_ids(uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_oh_ids(r public.work_reports)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x from private.head_report_reviewer_ids(r.department_id, private.report_division(r)) x
$function$;
revoke all on function private.report_oh_ids(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.package_hr_visible(p_status text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_status in ('SENT_TO_HR', 'HR_REVIEW_IN_PROGRESS', 'HR_REVIEW_COMPLETED', 'SUBMITTED_TO_SUPERADMIN')
$function$;
revoke all on function private.package_hr_visible(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_released_to_hr(p_department uuid, p_day date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.work_report_packages k
                  where k.department_id = p_department and p_day between k.period_start and k.period_end and private.package_hr_visible(k.status))
$function$;
revoke all on function private.report_released_to_hr(uuid,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_level()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p.role = 'SUPER_ADMIN' then 'SUPER_ADMIN'
    when p.role = 'DEPARTMENT_HEAD' and p.is_operations_head then 'OPERATIONS_HEAD'
    when p.role = 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD'
    when p.role = 'TEAM_HEAD' then 'TEAM_LEAD'
    when p.role = 'TEAM_MEMBER' then 'MEMBER' end
  from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE'
$function$;
revoke all on function private.report_level() from public, anon, authenticated;
grant execute on function private.report_level() to authenticated;

CREATE OR REPLACE FUNCTION private.sole_team_lead(p_team uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when count(*) = 1 then (array_agg(p.id))[1] end
    from public.profiles p where p.team_id = p_team and p.role = 'TEAM_HEAD' and p.status = 'ACTIVE'
$function$;
revoke all on function private.sole_team_lead(uuid) from public, anon, authenticated;

-- private.direct_lead_of(uuid): another module's helper (latest: 20270107000100_ai_studio_members_without_team_lead.sql); created only if missing
do $$ begin
  if to_regprocedure('private.direct_lead_of(uuid)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.direct_lead_of(p_member uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when m.manager_id is not null
              then (select l.id from public.profiles l where l.id = m.manager_id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and l.team_id is not distinct from m.team_id)
              when m.department_id is not distinct from private.ai_studio_department() then null
              else private.sole_team_lead(m.team_id) end
    from public.profiles m where m.id = p_member and m.role = 'TEAM_MEMBER' and m.team_id is not null
$function$;
revoke all on function private.direct_lead_of(uuid) from public, anon, authenticated;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.report_lead_of(r public.work_reports)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
           (select l.id from public.profiles l where l.id = r.team_lead_id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and l.team_id is not distinct from r.team_id),
           private.direct_lead_of(r.author_id))
$function$;
revoke all on function private.report_lead_of(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_reviewer_ids(p_kind text, p_department uuid, p_team uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id from public.profiles p
   where p.status = 'ACTIVE' and (
        (p_kind = 'MEMBER' and p.role = 'TEAM_HEAD' and p.team_id is not null and p.team_id = p_team)
     or (p_kind = 'TEAM_LEAD' and private.head_covers(p.id, p_department, p_team)))
  union
  select x from private.head_report_reviewer_ids(p_department, null) x where p_kind = 'DEPARTMENT_HEAD'
$function$;
revoke all on function private.report_reviewer_ids(text,uuid,uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_reviewers_of(r public.work_reports)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x from private.report_oh_ids(r) x where r.kind = 'DEPARTMENT_HEAD'
  union
  select y from private.report_reviewer_ids(r.kind, r.department_id, r.team_id) y where r.kind <> 'DEPARTMENT_HEAD'
$function$;
revoke all on function private.report_reviewers_of(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_member_without_lead(r public.work_reports)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.kind = 'MEMBER' and r.team_lead_id is null and r.tl_status is null
$function$;

CREATE OR REPLACE FUNCTION private.is_report_reviewer(r public.work_reports)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.author_id is distinct from auth.uid()
     and case when r.kind = 'MEMBER' then
           private.report_lead_of(r) is not distinct from auth.uid()
           -- (20270401000100) or a member with no Team Lead: the Department Head reviews it directly
           or ((r.tl_status = 'APPROVED' or private.report_member_without_lead(r)) and private.head_covers(auth.uid(), r.department_id, r.team_id))
         else
           private.report_level() = 'SUPER_ADMIN'
           or exists (select 1 from private.report_reviewers_of(r) x where x = auth.uid())
         end
$function$;
revoke all on function private.is_report_reviewer(public.work_reports) from public, anon, authenticated;

-- private.is_hr_reviewer(): another module's helper (latest: 20261222000100_hr_recruiter_role.sql); created only if missing
do $$ begin
  if to_regprocedure('private.is_hr_reviewer()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.is_hr_reviewer()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                  where p.id = auth.uid() and p.status = 'ACTIVE' and d.slug = 'hr' and p.role <> 'SUPER_ADMIN' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')
$function$;
revoke all on function private.is_hr_reviewer() from public, anon, authenticated;
grant execute on function private.is_hr_reviewer() to authenticated;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.can_view_report(r public.work_reports)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.author_id = auth.uid()
      or private.report_level() = 'SUPER_ADMIN'
      or (r.status <> 'DRAFT' and (
            private.is_report_reviewer(r)
         or (r.kind in ('MEMBER', 'TEAM_LEAD') and private.head_covers(auth.uid(), r.department_id, r.team_id))
         or (private.report_level() = 'OPERATIONS_HEAD' and (auth.uid() in (select private.report_oh_ids(r))
                                                         or (private.owner_of_department(r.department_id) = auth.uid()
                                                             and private.scope_covers(auth.uid(), r.department_id, private.report_division(r)))))
         or (private.is_hr_reviewer() and private.report_released_to_hr(r.department_id, r.report_date))))
$function$;
revoke all on function private.can_view_report(public.work_reports) from public, anon, authenticated;

-- private.word_count(text): another module's helper (latest: 20270302000100_ai_studio_hr_performance.sql); created only if missing
do $$ begin
  if to_regprocedure('private.word_count(text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.word_count(p text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select count(*)::int from regexp_split_to_table(btrim(coalesce(p, '')), '\s+') w where w ~ '[[:alnum:]]'
$function$;
revoke all on function private.word_count(text) from public, anon, authenticated;
grant execute on function private.word_count(text) to authenticated;
grant execute on function private.word_count(text) to service_role;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.report_word_max(p_completed text, p_pending text, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  n integer;
begin
  n := private.word_count(p_completed);
  if n > 150 then raise exception 'VALIDATION_ERROR: Work Completed can have at most 150 words (now %).', n using errcode = 'P0001'; end if;
  n := private.word_count(p_pending);
  if n > 100 then raise exception 'VALIDATION_ERROR: Work Pending can have at most 100 words (now %).', n using errcode = 'P0001'; end if;  -- (20270401000100) 100 words
  n := private.word_count(p_note);
  if n > 50 then raise exception 'VALIDATION_ERROR: The Additional Note can have at most 50 words (now %).', n using errcode = 'P0001'; end if;
end $function$;
revoke all on function private.report_word_max(text,text,text) from public, anon, authenticated;
grant execute on function private.report_word_max(text,text,text) to authenticated;
grant execute on function private.report_word_max(text,text,text) to service_role;

CREATE OR REPLACE FUNCTION private.clean_task_report(p_content jsonb, p_old jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_assigned uuid[] := '{}';
  v_completed uuid[] := '{}';
  v_item jsonb;
  v_id uuid;
  v_key text;
  v_a jsonb;
  v_c jsonb;
  v_bad text;
  v_remarks text;
  v_work text;
  v_pending text;
  v_out jsonb := '{}'::jsonb;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    p_content := '{}'::jsonb;
  end if;
  foreach v_key in array array['assignedTasks', 'completedTasks'] loop
    if jsonb_typeof(p_content -> v_key) = 'array' then
      for v_item in select * from jsonb_array_elements(p_content -> v_key) loop
        begin
          v_id := case when jsonb_typeof(v_item) = 'object' then (v_item ->> 'id')::uuid else (v_item #>> '{}')::uuid end;
        exception when others then
          raise exception 'VALIDATION_ERROR: Choose the tasks from your task list.' using errcode = 'P0001';
        end;
        if v_key = 'assignedTasks' then
          if not (v_id = any(v_assigned)) then v_assigned := v_assigned || v_id; end if;
        else
          if not (v_id = any(v_completed)) then v_completed := v_completed || v_id; end if;
        end if;
      end loop;
    elsif p_content -> v_key is not null and jsonb_typeof(p_content -> v_key) <> 'null' then
      raise exception 'VALIDATION_ERROR: Choose the tasks from your task list.' using errcode = 'P0001';
    end if;
  end loop;
  if coalesce(array_length(v_assigned, 1), 0) > 100 or coalesce(array_length(v_completed, 1), 0) > 100 then
    raise exception 'VALIDATION_ERROR: Choose at most 100 tasks.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_assigned) t (id) where not exists (select 1 from public.work_tasks w where w.id = t.id and w.assignee_id = auth.uid())) then
    raise exception 'VALIDATION_ERROR: You can only report on tasks that were assigned to you.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_completed) c (id) where not (c.id = any(v_assigned))) then
    raise exception 'VALIDATION_ERROR: A completed task must be one of your assigned tasks.' using errcode = 'P0001';
  end if;
  select w.title into v_bad from public.work_tasks w where w.id = any(v_completed) and w.status <> 'COMPLETED' order by w.title limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_ERROR: "%" is not marked completed in your tasks yet. Update the task first.', left(v_bad, 80) using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title, 'status', w.status, 'priority', w.priority, 'dueDate', w.due_date) order by w.created_at, w.id), '[]'::jsonb)
    into v_a from public.work_tasks w where w.id = any(v_assigned);
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title, 'status', w.status, 'completedAt', w.completed_at) order by w.created_at, w.id), '[]'::jsonb)
    into v_c from public.work_tasks w where w.id = any(v_completed);
  v_remarks := nullif(btrim(coalesce(p_content ->> 'remarks', '')), '');
  -- (20270319000100) the note is limited to 50 words (private.report_word_max below), and like the other fields to 4000 characters
  if v_remarks is not null and length(v_remarks) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep each field under 4000 characters.' using errcode = 'P0001';
  end if;
  -- (20270312000100) the daily report's three fields: Work Completed, Work Pending, Additional Note (remarks), each within its word limit on every save
  -- (Work Completed's minimum is checked on submission, so a draft may be short)
  v_work := nullif(btrim(coalesce(p_content ->> 'workCompleted', '')), '');
  v_pending := nullif(btrim(coalesce(p_content ->> 'pendingWork', '')), '');
  if length(coalesce(v_work, '')) > 4000 or length(coalesce(v_pending, '')) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep each field under 4000 characters.' using errcode = 'P0001';
  end if;
  perform private.report_word_max(v_work, v_pending, v_remarks);
  -- the sections of an older long-form report stay as they were
  if p_old is not null and jsonb_typeof(p_old) = 'object' then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_out from jsonb_each(p_old) e (k, v)
     where k not in ('assignedTasks', 'completedTasks', 'remarks', 'workCompleted', 'pendingWork');  -- (20270312000100) the form sends these two now
  end if;
  v_out := v_out || jsonb_build_object('assignedTasks', v_a, 'completedTasks', v_c);
  if v_remarks is not null then
    v_out := v_out || jsonb_build_object('remarks', v_remarks);
  end if;
  if v_work is not null then v_out := v_out || jsonb_build_object('workCompleted', v_work); end if;      -- (20270312000100)
  if v_pending is not null then v_out := v_out || jsonb_build_object('pendingWork', v_pending); end if;
  return v_out;
end $function$;
revoke all on function private.clean_task_report(jsonb,jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.daily_report_line(r public.work_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', r.id, 'reportDate', r.report_date, 'title', r.title, 'status', r.status,
    'submittedAt', r.submitted_at, 'firstSubmittedAt', coalesce(r.first_submitted_at, r.submitted_at), 'lastEditedAt', r.last_edited_at,
    'reviewed', r.reviewed_at is not null, 'reviewedBy', r.reviewed_by_name,
    'taskCount', case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then jsonb_array_length(r.content -> 'assignedTasks') else 0 end,
    'preview', left(coalesce(r.content ->> 'workCompleted', ''), 200))
$function$;
revoke all on function private.daily_report_line(public.work_reports) from public, anon, authenticated;

-- private.team_in_division(uuid,text): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.team_in_division(uuid,text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.team_in_division(p_team uuid, p_division text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_team is null or p_division is null
         or exists (select 1 from public.teams t where t.id = p_team and t.division::text = p_division)
$function$;
revoke all on function private.team_in_division(uuid,text) from public, anon, authenticated;
grant execute on function private.team_in_division(uuid,text) to authenticated;
grant execute on function private.team_in_division(uuid,text) to service_role;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.report_scope_departments()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.id from public.departments d where d.facet_of is null and private.report_level() = 'SUPER_ADMIN'
  union
  select d.id from public.departments d
   where d.facet_of is null and private.report_level() = 'OPERATIONS_HEAD'
     and (private.owner_of_department(d.id) = auth.uid()
          or exists (select 1 from (values (null::text), ('SALES'), ('SUPPORT')) v (dv)
                      where auth.uid() in (select private.weekly_reviewer_ids(d.id, v.dv))))
$function$;
revoke all on function private.report_scope_departments() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.daily_report_people()
 RETURNS TABLE(person_id uuid, level text, department_id uuid, team_id uuid, lead_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_level text := private.report_level();
  v_me uuid := auth.uid();
  v_ai uuid := private.ai_studio_department();
begin
  if v_level = 'TEAM_LEAD' then
    return query
      select p.id, 'MEMBER'::text, private.base_department(p.department_id), p.team_id, v_me
        from public.profiles p
       where p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and p.id <> v_me and private.direct_lead_of(p.id) = v_me
         and private.base_department(p.department_id) is distinct from v_ai;
  elsif v_level = 'DEPARTMENT_HEAD' then
    return query
      select p.id, case p.role when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end, private.base_department(p.department_id), p.team_id,
             case when p.role = 'TEAM_MEMBER' then private.direct_lead_of(p.id) end
        from public.profiles p
       where p.role in ('TEAM_HEAD', 'TEAM_MEMBER') and p.status = 'ACTIVE' and p.id <> v_me
         and private.base_department(p.department_id) in (select s.department_id from private.scopes_of(v_me) s)
         and private.base_department(p.department_id) is distinct from v_ai
         and private.head_covers(v_me, private.base_department(p.department_id), p.team_id);
  elsif v_level in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    return query
      with d as (
        select x.id, case when v_level = 'SUPER_ADMIN' then null else private.scope_division_in(v_me, x.id) end as dv
          from public.departments x
         where x.id in (select private.report_scope_departments()) and x.id is distinct from v_ai)
      select p.id, case p.role when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end,
             d.id, case when p.role = 'DEPARTMENT_HEAD' then null else p.team_id end,
             case when p.role = 'TEAM_MEMBER' then private.direct_lead_of(p.id) end
        from public.profiles p
        join d on d.id = private.base_department(p.department_id)
       where p.status = 'ACTIVE' and p.id <> v_me
         and ((p.role = 'DEPARTMENT_HEAD' and not p.is_operations_head and (d.dv is null or p.head_division is null or p.head_division = d.dv))
           or (p.role in ('TEAM_HEAD', 'TEAM_MEMBER') and private.team_in_division(p.team_id, d.dv)));
  end if;
end $function$;
revoke all on function private.daily_report_people() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.weekly_scope_heads(p_department uuid, p_division text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select h.id from public.profiles h
   where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE'
     and exists (select 1 from private.scopes_of(h.id) s
                  where s.department_id = private.base_department(p_department)
                    and (s.division is not distinct from p_division or (s.division is null and p_division is not null)))
  union
  select h.id from public.profiles h
   where p_division is null and h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE'
     and private.base_department(h.department_id) = private.base_department(p_department)
$function$;
revoke all on function private.weekly_scope_heads(uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.function_label(p_division text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_division when 'SALES' then 'Sales' when 'SUPPORT' then 'Support' else 'Whole department' end
$function$;
revoke all on function private.function_label(text) from public, anon, authenticated;

-- private.scrub_audit_metadata(jsonb): another module's helper (latest: 20261106000100_security_hardening.sql); created only if missing
do $$ begin
  if to_regprocedure('private.scrub_audit_metadata(jsonb)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.scrub_audit_metadata(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case jsonb_typeof(p)
    when 'object' then coalesce((
      select jsonb_object_agg(e.key, private.scrub_audit_metadata(e.value))
        from jsonb_each(p) e
       where e.key !~* '(password|passwd|pwd|secret|token|authorization|apikey|api_key|cookie|credential)'), '{}'::jsonb)
    when 'array' then coalesce((select jsonb_agg(private.scrub_audit_metadata(v)) from jsonb_array_elements(p) v), '[]'::jsonb)
    else p
  end
$function$;
revoke all on function private.scrub_audit_metadata(jsonb) from public, anon, authenticated;
grant execute on function private.scrub_audit_metadata(jsonb) to authenticated;
grant execute on function private.scrub_audit_metadata(jsonb) to service_role;
$fn$;
  end if;
end $$;

-- private.write_audit(text,text,uuid,uuid,uuid,jsonb): another module's helper (latest: 20261106000100_security_hardening.sql); created only if missing
do $$ begin
  if to_regprocedure('private.write_audit(text,text,uuid,uuid,uuid,jsonb)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.write_audit(p_action text, p_entity_type text, p_entity_id uuid, p_department_id uuid, p_team_id uuid, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, department_id, team_id, metadata)
  values ((select id from public.profiles where id = auth.uid()), p_action, p_entity_type, p_entity_id,
          p_department_id, p_team_id, private.scrub_audit_metadata(coalesce(p_metadata, '{}'::jsonb)))
$function$;
revoke all on function private.write_audit(text,text,uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function private.write_audit(text,text,uuid,uuid,uuid,jsonb) to service_role;
$fn$;
  end if;
end $$;

-- private.hr_reviewer_ids(): another module's helper (latest: 20261222000100_hr_recruiter_role.sql); created only if missing
do $$ begin
  if to_regprocedure('private.hr_reviewer_ids()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.hr_reviewer_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id from public.profiles p join public.departments d on d.id = p.department_id
   where p.status = 'ACTIVE' and d.slug = 'hr' and p.role <> 'SUPER_ADMIN' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER'
$function$;
revoke all on function private.hr_reviewer_ids() from public, anon, authenticated;
$fn$;
  end if;
end $$;

-- private.notify(uuid,text,text,text,text,uuid,jsonb,text): another module's helper (latest: 20261006000200_authorization_helpers.sql); created only if missing
do $$ begin
  if to_regprocedure('private.notify(uuid,text,text,text,text,uuid,jsonb,text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.notify(p_recipient uuid, p_type text, p_title text, p_body text, p_entity_type text DEFAULT NULL::text, p_entity_id uuid DEFAULT NULL::uuid, p_data jsonb DEFAULT '{}'::jsonb, p_priority text DEFAULT 'normal'::text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, actor_id, data, priority)
  select p_recipient, p_type, p_title, coalesce(p_body, ''), p_entity_type, p_entity_id,
         (select id from public.profiles where id = auth.uid()), coalesce(p_data, '{}'::jsonb), p_priority
  where p_recipient is not null and p_recipient is distinct from auth.uid()
$function$;
revoke all on function private.notify(uuid,text,text,text,text,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function private.notify(uuid,text,text,text,text,uuid,jsonb,text) to service_role;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.package_event(p_package uuid, p_action text, p_from text, p_to text, p_comment text, p_revision integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.work_report_package_events (package_id, actor_id, actor_name, action, from_status, to_status, comment, revision)
  select p_package, p.id, p.full_name, p_action, p_from, p_to, p_comment, p_revision from public.profiles p where p.id = auth.uid()
$function$;
revoke all on function private.package_event(uuid,text,text,text,text,integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.flag_weekly_for_edit(r public.work_reports)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k public.work_report_packages;
  v_note text := left(format('%s edited the daily report of %s after it was submitted. Review the week again and resubmit the weekly report.',
                             r.author_name, to_char(r.report_date, 'DD Mon YYYY')), 1000);
  v_to uuid;
  v_dept text;
  v_flagged boolean := false;
begin
  for k in select x.* from public.work_report_packages x
            where x.department_id = r.department_id and r.report_date between x.period_start and x.period_end
              and (x.division is null or x.division = private.report_division(r))
              and x.status not in ('DRAFT', 'COMPILING', 'REVISION_REQUIRED')
            for update loop
    v_flagged := true;
    select d.name || coalesce(' ' || private.function_label(k.division), '') into v_dept from public.departments d where d.id = k.department_id;
    if k.status in ('PENDING_OPERATIONS_HEAD', 'APPROVED_BY_OPERATIONS_HEAD', 'SENT_TO_HR') then
      -- not reviewed by HR yet: back to the Department Head, who resubmits it to the Operations Head (or straight to HR where there is none)
      update public.work_report_packages set status = 'REVISION_REQUIRED', daily_edit_flagged_at = now(), daily_edit_note = v_note, updated_at = now() where id = k.id;
      perform private.package_event(k.id, 'REVISION_REQUESTED', k.status, 'REVISION_REQUIRED', v_note, k.revision);
    else
      -- HR has started (or finished) its review: the status stays, the week is flagged and HR is told
      update public.work_report_packages set daily_edit_flagged_at = now(), daily_edit_note = v_note, updated_at = now() where id = k.id;
      for v_to in select * from private.hr_reviewer_ids() loop
        perform private.notify(v_to, 'REPORT_WEEKLY_DAILY_EDITED', format('A daily report of a reviewed week was edited: %s', v_dept), v_note, 'work_report_package', k.id);
      end loop;
    end if;
    for v_to in select x from private.weekly_scope_heads(k.department_id, k.division) x union select y from private.weekly_reviewer_ids(k.department_id, k.division) y loop
      perform private.notify(v_to, 'REPORT_WEEKLY_DAILY_EDITED', format('Weekly report needs revision: %s', v_dept),
        format('%s to %s: %s', to_char(k.period_start, 'DD Mon'), to_char(k.period_end, 'DD Mon YYYY'), v_note), 'work_report_package', k.id);
    end loop;
    perform private.write_audit('WORK_REPORT_PACKAGE_DAILY_EDITED', 'department', k.department_id, k.department_id, null,
      jsonb_build_object('package', k.id, 'from', k.period_start, 'to', k.period_end, 'status', k.status, 'report', r.id));
  end loop;
  return v_flagged;
end $function$;
revoke all on function private.flag_weekly_for_edit(public.work_reports) from public, anon, authenticated;

-- private.my_role(): another module's helper (latest: 20261006000200_authorization_helpers.sql); created only if missing
do $$ begin
  if to_regprocedure('private.my_role()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.my_role()
 RETURNS public.app_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.role from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE'
$function$;
revoke all on function private.my_role() from public, anon, authenticated;
grant execute on function private.my_role() to authenticated;
grant execute on function private.my_role() to service_role;
$fn$;
  end if;
end $$;

-- private.is_super_admin(): another module's helper (latest: 20261006000200_authorization_helpers.sql); created only if missing
do $$ begin
  if to_regprocedure('private.is_super_admin()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(private.my_role() = 'SUPER_ADMIN', false)
$function$;
revoke all on function private.is_super_admin() from public, anon, authenticated;
grant execute on function private.is_super_admin() to authenticated;
grant execute on function private.is_super_admin() to service_role;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.like_pattern(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when nullif(btrim(coalesce(p, '')), '') is null then null
              else '%' || replace(replace(replace(btrim(p), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$function$;
revoke all on function private.like_pattern(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.member_report_counts_for_lead(p_lead uuid, p_author uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'submitted', count(*) filter (where r.status <> 'DRAFT'),
    'pendingTl', count(*) filter (where r.status in ('SUBMITTED', 'UNDER_REVIEW')),
    'pendingDh', count(*) filter (where r.status = 'PENDING_DEPARTMENT_HEAD'),
    'pending', count(*) filter (where r.status in ('SUBMITTED', 'UNDER_REVIEW', 'PENDING_DEPARTMENT_HEAD')),
    'approved', count(*) filter (where r.status = 'APPROVED'),
    'revision', count(*) filter (where r.status = 'REVISION_REQUIRED'),
    'rejected', count(*) filter (where r.status = 'REJECTED'))
  from public.work_reports r
 where r.kind = 'MEMBER' and private.report_lead_of(r) = p_lead and (p_author is null or r.author_id = p_author) and r.period_end >= p_from and r.period_start <= p_to
$function$;
revoke all on function private.member_report_counts_for_lead(uuid,uuid,date,date) from public, anon, authenticated;

-- private.my_team_id(): another module's helper (latest: 20261006000200_authorization_helpers.sql); created only if missing
do $$ begin
  if to_regprocedure('private.my_team_id()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.my_team_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.team_id from public.profiles p where p.id = auth.uid() and p.status = 'ACTIVE'
$function$;
revoke all on function private.my_team_id() from public, anon, authenticated;
grant execute on function private.my_team_id() to authenticated;
grant execute on function private.my_team_id() to service_role;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.weekly_scope_options(p_department uuid, p_division text)
 RETURNS TABLE(division text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_division where p_division is not null
  union all
  select null::text
   where p_division is null
     and (exists (select 1 from private.weekly_reviewer_ids(p_department, null))
          or not exists (select 1 from (values ('SALES'), ('SUPPORT')) v (dv) cross join lateral private.weekly_reviewer_ids(p_department, v.dv) y))
  union all
  select v.dv from (values ('SALES'), ('SUPPORT')) v (dv)
   where p_division is null
     and not exists (select 1 from private.weekly_reviewer_ids(p_department, null))
     and exists (select 1 from (values ('SALES'), ('SUPPORT')) w (dv) cross join lateral private.weekly_reviewer_ids(p_department, w.dv) y)
     and exists (select 1 from public.teams t where t.department_id = private.base_department(p_department) and t.division::text = v.dv)
$function$;
revoke all on function private.weekly_scope_options(uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.my_weekly_scope(p_division text)
 RETURNS TABLE(department_id uuid, division text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dept uuid;
  v_div text;
  v_want text := nullif(upper(btrim(coalesce(p_division, ''))), '');
begin
  select a.department_id, a.head_division into v_dept, v_div from private.assigner_department(null) a;
  if v_want is not null and v_want not in ('SALES', 'SUPPORT', 'ALL') then
    raise exception 'VALIDATION_ERROR: Choose Sales, Support or the whole department.' using errcode = 'P0001';
  end if;
  if v_div is not null then
    if v_want is not null and v_want <> v_div then
      raise exception 'FORBIDDEN: You prepare the weekly report of the % function only.', initcap(v_div) using errcode = '42501';
    end if;
    return query select v_dept, v_div;
    return;
  end if;
  if v_want is null then
    return query select v_dept, o.division from private.weekly_scope_options(v_dept, null) o
                 order by case when o.division is null then 0 when o.division = 'SALES' then 1 else 2 end limit 1;
    return;
  end if;
  if not exists (select 1 from private.weekly_scope_options(v_dept, null) o where o.division is not distinct from nullif(v_want, 'ALL')) then
    raise exception 'VALIDATION_ERROR: This department''s weekly report is not sent for that function.' using errcode = 'P0001';
  end if;
  return query select v_dept, nullif(v_want, 'ALL');
end $function$;
revoke all on function private.my_weekly_scope(text) from public, anon, authenticated;

-- private.office_today(): another module's helper (latest: 20261022000100_dashboard_v2_leads_onboarding.sql); created only if missing
do $$ begin
  if to_regprocedure('private.office_today()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.office_today()
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (now() at time zone 'Asia/Kolkata')::date
$function$;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.package_json(p public.work_report_packages)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when p.id is null then jsonb_build_object('status', 'NOT_SUBMITTED')
    else jsonb_build_object('id', p.id, 'status', p.status, 'title', p.title, 'assignedOverview', p.assigned_overview, 'completedOverview', p.completed_overview,
      'pendingOverview', p.pending_overview, 'achievements', p.achievements, 'challenges', p.challenges,
      'note', p.note, 'revision', p.revision, 'submittedBy', p.submitted_by_name, 'submittedAt', p.submitted_at, 'periodType', p.period_type,
      'periodStart', p.period_start, 'periodEnd', p.period_end, 'stats', p.stats, 'function', coalesce(p.division, 'ALL'),
      'ohReviewer', p.oh_reviewer_name, 'ohReviewedAt', p.oh_reviewed_at, 'ohComment', p.oh_comment,
      'sentToHrAt', p.sent_to_hr_at, 'hrCompletedAt', p.hr_completed_at,
      'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'actor', e.actor_name, 'action', e.action, 'fromStatus', e.from_status,
                            'toStatus', e.to_status, 'comment', e.comment, 'revision', e.revision) order by e.id)
                           from public.work_report_package_events e where e.package_id = p.id), '[]'::jsonb)) end
$function$;
revoke all on function private.package_json(public.work_report_packages) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.prev_check_filters(p_from date, p_to date, p_status text, p_search text, p_page integer, p_page_size integer)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'VALIDATION_ERROR: The start date is after the end date.' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'RESUBMITTED') then
    raise exception 'VALIDATION_ERROR: Choose a valid approval status.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_search, '')) > 100 then
    raise exception 'VALIDATION_ERROR: Keep the search under 100 characters.' using errcode = 'P0001';
  end if;
  if coalesce(p_page, 1) < 1 or coalesce(p_page_size, 10) not between 1 and 50 then
    raise exception 'VALIDATION_ERROR: Choose a valid page.' using errcode = 'P0001';
  end if;
end $function$;
revoke all on function private.prev_check_filters(date,date,text,text,integer,integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_word_limits(p_completed text, p_pending text, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  n integer;
begin
  perform private.report_word_max(p_completed, p_pending, p_note);
  -- (20270312000100) Work Completed is required
  n := private.word_count(p_completed);
  if n < 10 then raise exception 'VALIDATION_ERROR: Write at least 10 words in Work Completed (now %).', n using errcode = 'P0001'; end if;
end $function$;
revoke all on function private.report_word_limits(text,text,text) from public, anon, authenticated;
grant execute on function private.report_word_limits(text,text,text) to authenticated;
grant execute on function private.report_word_limits(text,text,text) to service_role;

CREATE OR REPLACE FUNCTION private.prev_clean_fields(p_completed text, p_pending text, p_note text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v text[] := array[nullif(btrim(coalesce(p_completed, '')), ''), nullif(btrim(coalesce(p_pending, '')), ''), nullif(btrim(coalesce(p_note, '')), '')];
begin
  if greatest(length(coalesce(v[1], '')), length(coalesce(v[2], '')), length(coalesce(v[3], ''))) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep each field under 4000 characters.' using errcode = 'P0001';
  end if;
  perform private.report_word_limits(v[1], v[2], v[3]);
  return v;
end $function$;
revoke all on function private.prev_clean_fields(text,text,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.prev_decision(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' when 'REVISION_REQUIRED' then 'RETURNED' when 'PENDING' then 'PENDING' end
$function$;
revoke all on function private.prev_decision(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.prev_status_matches(p_final text, p_filter text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_filter is null or p_final = p_filter or (p_filter = 'PENDING' and p_final = 'RESUBMITTED')
$function$;
revoke all on function private.prev_status_matches(text,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.prev_status_words(p_status text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_status
    when 'APPROVED' then 'it was approved' when 'PENDING_DEPARTMENT_HEAD' then 'the Team Lead approved it'
    when 'REJECTED' then 'it was rejected' when 'REJECTED_BY_TL' then 'it was rejected'
    when 'REVISION_REQUIRED' then 'it was returned for correction' when 'RETURNED_BY_TL' then 'it was returned for correction'
    when 'RETURNED_BY_DH' then 'it was returned for correction' when 'PENDING_DH_APPROVAL' then 'it was waiting for the Department Head'
    else 'it was submitted' end
$function$;
revoke all on function private.prev_status_words(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_audience(r public.work_reports)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.author_id where r.author_id is not null
  union
  select private.report_lead_of(r) where r.kind = 'MEMBER' and private.report_lead_of(r) is not null
  union
  select p.id from public.profiles p where r.kind in ('MEMBER', 'TEAM_LEAD') and p.role = 'DEPARTMENT_HEAD' and private.head_covers(p.id, r.department_id, r.team_id)
  union
  select x from private.report_oh_ids(r) x
$function$;
revoke all on function private.report_audience(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_date_taken(p_author uuid, p_date date, p_except uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.work_reports r
                  where r.author_id = p_author and r.report_date = p_date and r.id is distinct from p_except and r.status not in ('REJECTED'))
$function$;
revoke all on function private.report_date_taken(uuid,date,uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_event(p_report uuid, p_action text, p_from text, p_to text, p_comment text, p_revision integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.work_report_events (report_id, actor_id, actor_name, action, from_status, to_status, comment, revision)
  select p_report, p.id, p.full_name, p_action, p_from, p_to, p_comment, p_revision
    from public.profiles p where p.id = auth.uid()
$function$;
revoke all on function private.report_event(uuid,text,text,text,text,integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_event_stage(p_report uuid, p_action text, p_from text, p_to text, p_comment text, p_revision integer, p_stage text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.work_report_events (report_id, actor_id, actor_name, action, from_status, to_status, comment, revision, stage)
  select p_report, p.id, p.full_name, p_action, p_from, p_to, p_comment, p_revision, p_stage
    from public.profiles p where p.id = auth.uid()
$function$;
revoke all on function private.report_event_stage(uuid,text,text,text,text,integer,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_expected_days(p_person uuid, p_from date, p_to date)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer
    from generate_series(
           greatest(p_from, coalesce((select coalesce(pr.approved_at, pr.created_at)::date from public.profiles pr where pr.id = p_person), p_from)),
           least(p_to, private.office_today()), interval '1 day') g (d)
   where exists (select 1 from public.report_settings s where s.working_days @> array[extract(isodow from g.d)::integer])
     and not exists (select 1 from public.leave_requests l
                      where l.employee_id = p_person and l.status = 'APPROVED' and l.leave_type = 'FULL_DAY' and g.d::date between l.start_date and l.end_date)
$function$;
revoke all on function private.report_expected_days(uuid,date,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_heads_of(p_department uuid, p_team uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id from public.profiles p
   where p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' and not p.is_operations_head
     and private.head_covers(p.id, private.base_department(p_department), p_team)
$function$;

-- private.report_in_division(public.work_reports,text): another module's helper (latest: 20261224000100_department_function_scopes.sql); created only if missing
do $$ begin
  if to_regprocedure('private.report_in_division(public.work_reports,text)') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.report_in_division(r public.work_reports, p_division text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_division is null
      or (r.kind = 'DEPARTMENT_HEAD' and coalesce((select a.head_division from public.profiles a where a.id = r.author_id), p_division) = p_division)
      or (r.kind <> 'DEPARTMENT_HEAD' and private.team_in_division(r.team_id, p_division))
$function$;
revoke all on function private.report_in_division(public.work_reports,text) from public, anon, authenticated;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.report_json(r public.work_reports, p_content boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', r.id, 'kind', r.kind, 'authorId', r.author_id, 'author', r.author_name, 'designation', r.author_designation,
    'departmentId', r.department_id, 'department', (select d.name from public.departments d where d.id = r.department_id),
    'teamId', r.team_id, 'team', (select t.name from public.teams t where t.id = r.team_id),
    'title', r.title, 'reportDate', r.report_date, 'periodType', r.period_type, 'periodStart', r.period_start, 'periodEnd', r.period_end,
    'status', r.status, 'revision', r.revision, 'submittedAt', r.submitted_at,
    'reviewedBy', r.reviewed_by_name, 'reviewedAt', r.reviewed_at, 'reviewComment', r.review_comment,
    'createdAt', r.created_at, 'updatedAt', r.updated_at,
    'assignedCount', case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then jsonb_array_length(r.content -> 'assignedTasks') else 0 end,
    'completedCount', case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then jsonb_array_length(r.content -> 'completedTasks') else 0 end,
    'remarks', left(coalesce(r.content ->> 'remarks', ''), 500),
    'excerpt', case
      when jsonb_typeof(r.content -> 'assignedTasks') = 'array'
        then format('%s of %s assigned tasks completed', case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then jsonb_array_length(r.content -> 'completedTasks') else 0 end,
                    jsonb_array_length(r.content -> 'assignedTasks'))
      else left(coalesce(r.content ->> 'workCompleted', r.content ->> 'departmentOverview', ''), 180) end,
    'teamLead', r.team_lead_name,
    'tlStatus', r.tl_status, 'tlReviewer', r.tl_reviewer_name, 'tlReviewedAt', r.tl_reviewed_at, 'tlComment', r.tl_comment,
    'dhStatus', r.dh_status, 'dhReviewer', r.dh_reviewer_name, 'dhReviewedAt', r.dh_reviewed_at, 'dhComment', r.dh_comment,
    'decisionStage', r.decision_stage)
    || case when p_content then jsonb_build_object('content', r.content) else '{}'::jsonb end
$function$;
revoke all on function private.report_json(public.work_reports,boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_kind_of(p_level text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_level when 'MEMBER' then 'MEMBER' when 'TEAM_LEAD' then 'TEAM_LEAD' when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' end
$function$;
revoke all on function private.report_kind_of(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_people(p_department uuid, p_head uuid)
 RETURNS TABLE(id uuid, kind text, team_id uuid, full_name text, designation text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id, case p.role when 'TEAM_MEMBER' then 'MEMBER' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'DEPARTMENT_HEAD' end,
         p.team_id, p.full_name, nullif(p."position", '')
    from public.profiles p
   where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD') and not p.is_operations_head
     and private.base_department(p.department_id) = p_department
     and (p_head is null
          or p.id = p_head
          or (p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and private.head_covers(p_head, p_department, p.team_id)))
$function$;
revoke all on function private.report_people(uuid,uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_review_stage(r public.work_reports)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when r.author_id is not distinct from auth.uid() then null
    when r.kind = 'MEMBER' then
      case
        when r.status in ('SUBMITTED', 'UNDER_REVIEW')
             and private.report_lead_of(r) is not distinct from auth.uid() then 'TEAM_LEAD'
        when r.status = 'PENDING_DEPARTMENT_HEAD' and (r.tl_status = 'APPROVED' or private.report_member_without_lead(r))  -- (20270401000100)
             and private.head_covers(auth.uid(), r.department_id, r.team_id) then 'DEPARTMENT_HEAD'
      end
    when r.status in ('SUBMITTED', 'UNDER_REVIEW') and private.is_report_reviewer(r) then 'REVIEWER'
  end
$function$;
revoke all on function private.report_review_stage(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_scope_stats(p_department uuid, p_head uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_totals jsonb;
  v_teams jsonb;
  v_missing jsonb;
begin
  with ppl as (select * from private.report_people(p_department, p_head)),
  rep as (
    select r.* from public.work_reports r join ppl on ppl.id = r.author_id
     where r.status <> 'DRAFT' and r.report_date between p_from and p_to
  ),
  per as (
    select ppl.id, ppl.kind, ppl.team_id, ppl.full_name, ppl.designation,
           private.report_expected_days(ppl.id, p_from, p_to) as expected,
           (select count(*) from rep x where x.author_id = ppl.id) as submitted,
           (select count(*) from rep x where x.author_id = ppl.id and x.status = 'APPROVED') as approved,
           (select count(*) from rep x where x.author_id = ppl.id and x.kind = 'MEMBER' and x.status in ('SUBMITTED', 'UNDER_REVIEW')) as pending_tl,
           (select count(*) from rep x where x.author_id = ppl.id
               and ((x.kind = 'MEMBER' and x.status = 'PENDING_DEPARTMENT_HEAD') or (x.kind = 'TEAM_LEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')))) as pending_dh,
           (select count(*) from rep x where x.author_id = ppl.id and x.kind = 'DEPARTMENT_HEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')) as pending_oh,
           (select count(*) from rep x where x.author_id = ppl.id and x.status = 'REVISION_REQUIRED') as revision,
           (select count(*) from rep x where x.author_id = ppl.id and x.status = 'REJECTED') as rejected,
           (select count(distinct t ->> 'id') from rep x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.content -> 'assignedTasks') = 'array' then x.content -> 'assignedTasks' else '[]'::jsonb end) t
             where x.author_id = ppl.id and t ->> 'id' is not null) as assigned,
           (select count(distinct t ->> 'id') from rep x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.content -> 'completedTasks') = 'array' then x.content -> 'completedTasks' else '[]'::jsonb end) t
             where x.author_id = ppl.id and t ->> 'id' is not null) as completed
      from ppl
  )
  select
    (select jsonb_build_object(
        'members', count(*) filter (where kind = 'MEMBER'), 'teamLeads', count(*) filter (where kind = 'TEAM_LEAD'), 'departmentHeads', count(*) filter (where kind = 'DEPARTMENT_HEAD'),
        'expected', coalesce(sum(expected), 0), 'submitted', coalesce(sum(submitted), 0),
        'pendingTl', coalesce(sum(pending_tl), 0), 'pendingDh', coalesce(sum(pending_dh), 0), 'pendingOh', coalesce(sum(pending_oh), 0),
        'approved', coalesce(sum(approved), 0), 'revision', coalesce(sum(revision), 0), 'rejected', coalesce(sum(rejected), 0),
        'assignedTasks', coalesce(sum(assigned), 0), 'completedTasks', coalesce(sum(completed), 0),
        'completionRate', case when coalesce(sum(assigned), 0) > 0 then round(100.0 * sum(completed) / sum(assigned), 1) end,
        'compliance', case when coalesce(sum(expected), 0) > 0 then least(100, round(100.0 * sum(submitted) / sum(expected), 1)) end)
       from per),
    (select coalesce(jsonb_agg(t order by t ->> 'team'), '[]'::jsonb) from (
       select jsonb_build_object(
         'teamId', tm.id, 'team', tm.name,
         'lead', (select string_agg(pp.full_name, ', ' order by pp.full_name) from per pp where pp.team_id = tm.id and pp.kind = 'TEAM_LEAD'),
         'members', count(*) filter (where per.kind = 'MEMBER'),
         'expected', coalesce(sum(per.expected), 0), 'submitted', coalesce(sum(per.submitted), 0), 'approved', coalesce(sum(per.approved), 0),
         'pendingTl', coalesce(sum(per.pending_tl), 0), 'pendingDh', coalesce(sum(per.pending_dh), 0),
         'assignedTasks', coalesce(sum(per.assigned), 0), 'completedTasks', coalesce(sum(per.completed), 0),
         'completionRate', case when coalesce(sum(per.assigned), 0) > 0 then round(100.0 * sum(per.completed) / sum(per.assigned), 1) end,
         'compliance', case when coalesce(sum(per.expected), 0) > 0 then least(100, round(100.0 * sum(per.submitted) / sum(per.expected), 1)) end) as t
        from per join public.teams tm on tm.id = per.team_id
       group by tm.id, tm.name) q),
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'designation', designation, 'kind', kind, 'expected', expected) order by full_name), '[]'::jsonb)
       from (select * from per where expected > 0 and submitted = 0 order by full_name limit 200) m)
    into v_totals, v_teams, v_missing;
  return v_totals || jsonb_build_object('teams', v_teams, 'missing', v_missing);
end $function$;
revoke all on function private.report_scope_stats(uuid,uuid,date,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_scope_stats(p_department uuid, p_head uuid, p_from date, p_to date, p_division text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_totals jsonb;
  v_teams jsonb;
  v_missing jsonb;
begin
  with ppl as (select x.* from private.report_people(p_department, p_head) x
              where p_division is null
                 or (x.kind = 'DEPARTMENT_HEAD' and exists (select 1 from public.profiles a where a.id = x.id and a.head_division = p_division))
                 or (x.kind <> 'DEPARTMENT_HEAD' and x.team_id is not null and private.team_in_division(x.team_id, p_division))),
  rep as (
    select r.* from public.work_reports r join ppl on ppl.id = r.author_id
     where r.status <> 'DRAFT' and r.report_date between p_from and p_to
  ),
  per as (
    select ppl.id, ppl.kind, ppl.team_id, ppl.full_name, ppl.designation,
           private.report_expected_days(ppl.id, p_from, p_to) as expected,
           (select count(*) from rep x where x.author_id = ppl.id) as submitted,
           (select count(*) from rep x where x.author_id = ppl.id and x.status = 'APPROVED') as approved,
           (select count(*) from rep x where x.author_id = ppl.id and x.kind = 'MEMBER' and x.status in ('SUBMITTED', 'UNDER_REVIEW')) as pending_tl,
           (select count(*) from rep x where x.author_id = ppl.id
               and ((x.kind = 'MEMBER' and x.status = 'PENDING_DEPARTMENT_HEAD') or (x.kind = 'TEAM_LEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')))) as pending_dh,
           (select count(*) from rep x where x.author_id = ppl.id and x.kind = 'DEPARTMENT_HEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')) as pending_oh,
           (select count(*) from rep x where x.author_id = ppl.id and x.status = 'REVISION_REQUIRED') as revision,
           (select count(*) from rep x where x.author_id = ppl.id and x.status = 'REJECTED') as rejected,
           (select count(distinct t ->> 'id') from rep x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.content -> 'assignedTasks') = 'array' then x.content -> 'assignedTasks' else '[]'::jsonb end) t
             where x.author_id = ppl.id and t ->> 'id' is not null) as assigned,
           (select count(distinct t ->> 'id') from rep x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.content -> 'completedTasks') = 'array' then x.content -> 'completedTasks' else '[]'::jsonb end) t
             where x.author_id = ppl.id and t ->> 'id' is not null) as completed
      from ppl
  )
  select
    (select jsonb_build_object(
        'members', count(*) filter (where kind = 'MEMBER'), 'teamLeads', count(*) filter (where kind = 'TEAM_LEAD'), 'departmentHeads', count(*) filter (where kind = 'DEPARTMENT_HEAD'),
        'expected', coalesce(sum(expected), 0), 'submitted', coalesce(sum(submitted), 0),
        'pendingTl', coalesce(sum(pending_tl), 0), 'pendingDh', coalesce(sum(pending_dh), 0), 'pendingOh', coalesce(sum(pending_oh), 0),
        'approved', coalesce(sum(approved), 0), 'revision', coalesce(sum(revision), 0), 'rejected', coalesce(sum(rejected), 0),
        'assignedTasks', coalesce(sum(assigned), 0), 'completedTasks', coalesce(sum(completed), 0),
        'completionRate', case when coalesce(sum(assigned), 0) > 0 then round(100.0 * sum(completed) / sum(assigned), 1) end,
        'compliance', case when coalesce(sum(expected), 0) > 0 then least(100, round(100.0 * sum(submitted) / sum(expected), 1)) end)
       from per),
    (select coalesce(jsonb_agg(t order by t ->> 'team'), '[]'::jsonb) from (
       select jsonb_build_object(
         'teamId', tm.id, 'team', tm.name,
         'lead', (select string_agg(pp.full_name, ', ' order by pp.full_name) from per pp where pp.team_id = tm.id and pp.kind = 'TEAM_LEAD'),
         'members', count(*) filter (where per.kind = 'MEMBER'),
         'expected', coalesce(sum(per.expected), 0), 'submitted', coalesce(sum(per.submitted), 0), 'approved', coalesce(sum(per.approved), 0),
         'pendingTl', coalesce(sum(per.pending_tl), 0), 'pendingDh', coalesce(sum(per.pending_dh), 0),
         'assignedTasks', coalesce(sum(per.assigned), 0), 'completedTasks', coalesce(sum(per.completed), 0),
         'completionRate', case when coalesce(sum(per.assigned), 0) > 0 then round(100.0 * sum(per.completed) / sum(per.assigned), 1) end,
         'compliance', case when coalesce(sum(per.expected), 0) > 0 then least(100, round(100.0 * sum(per.submitted) / sum(per.expected), 1)) end) as t
        from per join public.teams tm on tm.id = per.team_id
       group by tm.id, tm.name) q),
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name, 'designation', designation, 'kind', kind, 'expected', expected) order by full_name), '[]'::jsonb)
       from (select * from per where expected > 0 and submitted = 0 order by full_name limit 200) m)
    into v_totals, v_teams, v_missing;
  return v_totals || jsonb_build_object('teams', v_teams, 'missing', v_missing);
end $function$;
revoke all on function private.report_scope_stats(uuid,uuid,date,date,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.report_weekly_package(r public.work_reports)
 RETURNS public.work_report_packages
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select k.* from public.work_report_packages k
   where k.department_id = r.department_id and r.report_date between k.period_start and k.period_end
     and (k.division is null or k.division = private.report_division(r))
   order by (k.division is null), k.period_end - k.period_start
   limit 1
$function$;
revoke all on function private.report_weekly_package(public.work_reports) from public, anon, authenticated;

-- private.require_super_admin(): another module's helper (latest: 20261211000100_employee_approval_hierarchy.sql); created only if missing
do $$ begin
  if to_regprocedure('private.require_super_admin()') is null then
    execute $fn$CREATE OR REPLACE FUNCTION private.require_super_admin()
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_super_admin() then
    raise exception 'FORBIDDEN: Only the Super Admin can do this.' using errcode = '42501';
  end if;
end $function$;
revoke all on function private.require_super_admin() from public, anon, authenticated;
$fn$;
  end if;
end $$;

CREATE OR REPLACE FUNCTION private.super_admin_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.id from public.profiles p where p.role = 'SUPER_ADMIN' and p.status = 'ACTIVE'
$function$;
revoke all on function private.super_admin_ids() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.team_lead_box(p_lead public.profiles, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.team_lead_box(p_lead, p_from, p_to, true)
$function$;
revoke all on function private.team_lead_box(public.profiles,date,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.team_lead_box(p_lead public.profiles, p_from date, p_to date, p_all boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'leadId', p_lead.id, 'lead', p_lead.full_name, 'teamId', p_lead.team_id, 'team', (select t.name from public.teams t where t.id = p_lead.team_id),
    'totalMembers', (select count(*) from public.profiles m where m.role = 'TEAM_MEMBER' and m.status = 'ACTIVE' and private.direct_lead_of(m.id) = p_lead.id),
    'counts', private.member_report_counts_for_lead(p_lead.id, null, p_from, p_to),
    'leadReports', coalesce((select jsonb_agg(private.report_json(r, true) order by r.period_end desc, r.submitted_at desc)
                               from public.work_reports r where r.kind = 'TEAM_LEAD' and r.author_id = p_lead.id and r.status <> 'DRAFT'
                                and r.period_end >= p_from and r.period_start <= p_to), '[]'::jsonb),
    'memberReports', coalesce((select jsonb_agg(private.report_json(r, true) order by r.author_name, r.period_end desc)
                                 from public.work_reports r where r.kind = 'MEMBER' and private.report_lead_of(r) is not distinct from p_lead.id and r.status <> 'DRAFT'
                                  and (p_all or r.tl_status = 'APPROVED')
                                  and r.period_end >= p_from and r.period_start <= p_to), '[]'::jsonb),
    'leadReportStatus', (select r.status from public.work_reports r where r.kind = 'TEAM_LEAD' and r.author_id = p_lead.id and r.status <> 'DRAFT'
                           and r.period_end >= p_from and r.period_start <= p_to order by r.submitted_at desc limit 1),
    'lastSubmittedAt', (select max(r.submitted_at) from public.work_reports r
                         where r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to
                           and ((r.kind = 'TEAM_LEAD' and r.author_id = p_lead.id) or (r.kind = 'MEMBER' and private.report_lead_of(r) is not distinct from p_lead.id))))
$function$;
revoke all on function private.team_lead_box(public.profiles,date,date,boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tg_package_clear_daily_flag()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.status = 'REVISION_REQUIRED' and new.status <> 'REVISION_REQUIRED' and new.daily_edit_flagged_at is not null then
    new.daily_edit_flagged_at := null;
    new.daily_edit_note := null;
  end if;
  return new;
end $function$;
revoke all on function private.tg_package_clear_daily_flag() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tg_report_first_submitted()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.status <> 'DRAFT' and new.first_submitted_at is null and new.submitted_at is not null then
    new.first_submitted_at := new.submitted_at;
  end if;
  return new;
end $function$;
revoke all on function private.tg_report_first_submitted() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tg_reports_not_ai_studio()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.ai_studio_department() is null or private.base_department(new.department_id) is distinct from private.ai_studio_department() then
    return new;
  end if;
  if tg_op = 'INSERT' or (old.status in ('DRAFT', 'COMPILING', 'REVISION_REQUIRED') and new.status not in ('DRAFT', 'COMPILING', 'REVISION_REQUIRED')) then
    raise exception 'FORBIDDEN: AI Studio reports are written in AI Studio (daily: Team Member -> Team Lead -> HR; weekly: Team Lead -> Super Admin).' using errcode = '42501';
  end if;
  return new;
end $function$;
revoke all on function private.tg_reports_not_ai_studio() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tg_work_report_package_signal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.work_report_signals (recipient_id, report_id, event)
  select distinct u, null::uuid, 'PACKAGE'
    from (select x as u from private.weekly_reviewer_ids(new.department_id, new.division) x
          union
          select h from private.weekly_scope_heads(new.department_id, new.division) h
          union
          select h from private.hr_reviewer_ids() h where private.package_hr_visible(new.status)
          union
          select s from private.super_admin_ids() s where new.status in ('HR_REVIEW_COMPLETED', 'SUBMITTED_TO_SUPERADMIN')) s;
  return new;
end $function$;
revoke all on function private.tg_work_report_package_signal() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tg_work_report_signal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'DRAFT' then
    return new;
  end if;
  -- opening a submitted report ("under review") is not news to anyone else
  if tg_op = 'UPDATE' and old.status = new.status then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'SUBMITTED' and new.status = 'UNDER_REVIEW' then
    return new;
  end if;
  insert into public.work_report_signals (recipient_id, report_id, event)
  select u, new.id, case when tg_op = 'INSERT' then 'SUBMITTED' else new.status end from private.report_audience(new) u;
  -- the signals only matter for a moment; keep the table small
  delete from public.work_report_signals where created_at < now() - interval '2 days';
  return new;
end $function$;
revoke all on function private.tg_work_report_signal() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.week_check(p_week_start date)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception 'VALIDATION_ERROR: Choose a week (it starts on a Monday).' using errcode = 'P0001';
  end if;
end $function$;
revoke all on function private.week_check(date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.weekly_package(p_department uuid, p_division text, p_from date, p_to date)
 RETURNS public.work_report_packages
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select k from public.work_report_packages k
   where k.department_id = private.base_department(p_department) and k.period_start = p_from and k.period_end = p_to
     and (k.division is not distinct from p_division or k.division is null)
   order by (k.division is not distinct from p_division) desc
   limit 1
$function$;
revoke all on function private.weekly_package(uuid,text,date,date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.weekly_routing_issue(p_department uuid, p_division text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when exists (select 1 from private.weekly_reviewer_ids(p_department, p_division)) then null
    else format('No active Operations Head is assigned to %s%s, so this weekly report goes directly to HR. Once the Super Admin assigns one, later weeks go through them.',
                (select d.name from public.departments d where d.id = private.base_department(p_department)),
                case when p_division is null then ' (whole department)' else ' ' || private.function_label(p_division) end) end
$function$;
revoke all on function private.weekly_routing_issue(uuid,text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.weekly_scopes()
 RETURNS TABLE(department_id uuid, division text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct s.department_id, o.division
    from public.profiles h
    cross join lateral private.scopes_of(h.id) s
    cross join lateral private.weekly_scope_options(s.department_id, s.division) o
   where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE'
     and s.department_id is distinct from private.ai_studio_department()   -- (20270308000100)
$function$;
revoke all on function private.weekly_scopes() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.work_report_final(r public.work_reports)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    when r.status = 'APPROVED' then 'APPROVED'
    when r.status = 'REJECTED' then 'REJECTED'
    when r.status = 'REVISION_REQUIRED' then 'RETURNED'
    when r.status = 'DRAFT' then 'DRAFT'
    when r.revision > 1 then 'RESUBMITTED'
    else 'PENDING' end
$function$;
revoke all on function private.work_report_final(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.work_report_first_submitted(r public.work_reports)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(r.first_submitted_at,
                  (select min(e.created_at) from public.work_report_events e where e.report_id = r.id and e.action in ('SUBMITTED', 'RESUBMITTED')),
                  r.submitted_at)
$function$;
revoke all on function private.work_report_first_submitted(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.work_report_stages(r public.work_reports, p_weekly boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k public.work_report_packages;
  v_tl jsonb;
  v_dh jsonb;
  v_oh jsonb;
  v_pending boolean := r.status in ('SUBMITTED', 'UNDER_REVIEW');
  v_tl_status text;
  v_week text;
begin
  -- Team Lead
  if r.kind = 'MEMBER' then
    v_tl_status := coalesce(private.prev_decision(r.tl_status),
                            case when v_pending then 'PENDING' when r.status in ('PENDING_DEPARTMENT_HEAD', 'APPROVED') then 'APPROVED'
                                 else private.prev_decision(r.status) end);
    if v_tl_status = 'PENDING' and r.revision > 1 then v_tl_status := 'RESUBMITTED'; end if;
    v_tl := private.prev_stage('TEAM_LEAD', v_tl_status,
      case when v_tl_status in ('PENDING', 'RESUBMITTED') then r.team_lead_name else coalesce(r.tl_reviewer_name, r.team_lead_name) end,
      r.tl_reviewed_at, r.tl_comment);
  else
    v_tl := private.prev_stage('TEAM_LEAD', 'NOT_APPLICABLE');
  end if;

  if p_weekly and r.status <> 'DRAFT' then
    k := private.report_weekly_package(r);
    v_week := case
      when k.id is null or k.status in ('DRAFT', 'COMPILING') then 'Weekly report not submitted yet'
      when k.status = 'REVISION_REQUIRED' then 'Weekly report sent back for revision'
      when k.status = 'PENDING_OPERATIONS_HEAD' then format('Weekly report submitted by %s on %s', coalesce(k.submitted_by_name, 'the Department Head'), to_char(k.submitted_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'))
      else format('Weekly report submitted by %s', coalesce(k.submitted_by_name, 'the Department Head')) end
      || case when k.daily_edit_flagged_at is not null then ' (flagged: a daily report of this week was edited)' else '' end;
  end if;

  -- Department Head: the daily approval of a member's / Team Lead's report; the weekly report as a note
  if r.kind = 'MEMBER' then
    v_dh := case
      when r.dh_status is null and r.status in ('APPROVED') then private.prev_stage('DEPARTMENT_HEAD', 'APPROVED', r.dh_reviewer_name, r.dh_reviewed_at, r.dh_comment, v_week)
      when r.dh_status is null or (r.dh_status = 'PENDING' and v_tl_status not in ('APPROVED')) then
        private.prev_stage('DEPARTMENT_HEAD', case when r.status in ('REJECTED', 'REVISION_REQUIRED') then 'NOT_APPLICABLE' else 'AWAITING_PREVIOUS' end, null, null, null, v_week)
      else private.prev_stage('DEPARTMENT_HEAD', private.prev_decision(r.dh_status), r.dh_reviewer_name, r.dh_reviewed_at, r.dh_comment, v_week) end;
  elsif r.kind = 'TEAM_LEAD' then
    v_dh := private.prev_stage('DEPARTMENT_HEAD',
      case when coalesce(private.prev_decision(r.dh_status), case when v_pending then 'PENDING' else private.prev_decision(r.status) end) = 'PENDING' and r.revision > 1 then 'RESUBMITTED'
           else coalesce(private.prev_decision(r.dh_status), case when v_pending then 'PENDING' else private.prev_decision(r.status) end) end,
      coalesce(r.dh_reviewer_name, r.reviewed_by_name), coalesce(r.dh_reviewed_at, r.reviewed_at), coalesce(r.dh_comment, r.review_comment), v_week);
  else
    v_dh := private.prev_stage('DEPARTMENT_HEAD', 'NOT_APPLICABLE', null, null, null, v_week);
  end if;

  -- Operations Head
  if r.kind = 'DEPARTMENT_HEAD' then
    -- a Department Head's own daily report is reviewed by the Operations Head
    v_oh := private.prev_stage('OPERATIONS_HEAD',
      case when v_pending and r.revision > 1 then 'RESUBMITTED' when v_pending then 'PENDING' else coalesce(private.prev_decision(r.status), 'PENDING') end,
      r.reviewed_by_name, r.reviewed_at, r.review_comment);
  elsif not p_weekly or r.status = 'DRAFT' then
    v_oh := private.prev_stage('OPERATIONS_HEAD', 'AWAITING_PREVIOUS');
  elsif k.id is null or k.status in ('DRAFT', 'COMPILING') then
    v_oh := private.prev_stage('OPERATIONS_HEAD', 'AWAITING_PREVIOUS', null, null, null, 'Reviewed weekly, once the Department Head submits the weekly report');
  elsif k.status = 'PENDING_OPERATIONS_HEAD' then
    v_oh := private.prev_stage('OPERATIONS_HEAD', 'PENDING', null, null, null, 'Weekly review');
  elsif k.status = 'REVISION_REQUIRED' then
    v_oh := private.prev_stage('OPERATIONS_HEAD', 'RETURNED', k.oh_reviewer_name, k.oh_reviewed_at, coalesce(k.daily_edit_note, k.oh_comment), 'Weekly review');
  elsif k.oh_reviewer_id is null then
    v_oh := private.prev_stage('OPERATIONS_HEAD', 'NOT_APPLICABLE', null, k.sent_to_hr_at, null, 'No Operations Head: the weekly report went straight to HR');
  else
    v_oh := private.prev_stage('OPERATIONS_HEAD', 'APPROVED', k.oh_reviewer_name, k.oh_reviewed_at, k.oh_comment,
      'Weekly review' || case when k.daily_edit_flagged_at is not null then ' (flagged: a daily report of this week was edited after it)' else '' end);
  end if;
  return jsonb_build_array(v_tl, v_dh, v_oh);
end $function$;
revoke all on function private.work_report_stages(public.work_reports,boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.work_report_prev_row(r public.work_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', r.id, 'source', 'WORK_REPORT', 'kind', r.kind, 'title', r.title, 'reportDate', r.report_date,
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t ->> 'id', 'title', t ->> 'title', 'project', null))
                         from jsonb_array_elements(case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then r.content -> 'assignedTasks' else '[]'::jsonb end) t), '[]'::jsonb),
    'workCompletedPreview', left(coalesce(r.content ->> 'workCompleted', r.content ->> 'remarks', ''), 200),
    'submittedAt', r.submitted_at, 'firstSubmittedAt', private.work_report_first_submitted(r),
    'lastEditedAt', r.last_edited_at, 'updatedAt', r.updated_at, 'revision', r.revision, 'editCount', r.edit_count,
    'status', r.status, 'finalStatus', private.work_report_final(r), 'stages', private.work_report_stages(r, true),
    'canEdit', r.status <> 'DRAFT' and r.author_id = auth.uid())
$function$;
revoke all on function private.work_report_prev_row(public.work_reports) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ai_studio_report_previous_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.ai_studio_daily_reports;
  a public.profiles;
begin
  select * into r from public.ai_studio_daily_reports where id = p_id;
  if r.id is null or r.author_id is distinct from auth.uid() or r.status = 'DRAFT' then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  select * into a from public.profiles where id = r.author_id;
  return private.ai_report_prev_row(r) || jsonb_build_object(
    'employeeName', r.author_name, 'designation', nullif(a."position", ''),
    'department', (select d.name from public.departments d where d.id = a.department_id),
    'team', (select t.name from public.teams t where t.id = a.team_id),
    'workCompleted', r.work_completed, 'pendingWork', r.pending_work, 'remarks', r.remarks,
    'completedTasks', '[]'::jsonb,
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'stage', e.stage, 'by', e.actor_name, 'at', e.created_at, 'comment', e.comment,
                                                             'revision', e.revision, 'fromStatus', e.from_status, 'toStatus', e.to_status) order by e.seq)
                           from public.ai_studio_report_events e where e.report_id = r.id), '[]'::jsonb),
    'revisions', coalesce((select jsonb_agg(jsonb_build_object(
                             'revision', v.revision, 'editedAt', v.created_at, 'editedBy', v.edited_by_name, 'statusAtEdit', v.status_at_edit,
                             'submittedAt', v.snapshot ->> 'submitted_at',
                             'workCompleted', v.snapshot ->> 'work_completed', 'pendingWork', v.snapshot ->> 'pending_work', 'remarks', v.snapshot ->> 'remarks',
                             'finalStatus', private.ai_report_final(jsonb_populate_record(null::public.ai_studio_daily_reports, v.snapshot)),
                             'stages', private.ai_report_stages(jsonb_populate_record(null::public.ai_studio_daily_reports, v.snapshot))) order by v.revision desc)
                             from public.daily_report_revisions v where v.source = 'AI_STUDIO' and v.report_id = r.id), '[]'::jsonb));
end $function$;
revoke all on function public.ai_studio_report_previous_get(uuid) from public, anon, authenticated;
grant execute on function public.ai_studio_report_previous_get(uuid) to authenticated;
grant execute on function public.ai_studio_report_previous_get(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.ai_studio_report_edit_resubmit(p_id uuid, p_work_completed text, p_pending_work text, p_remarks text, p_expected_revision integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.ai_studio_daily_reports;
  me public.profiles;
  v text[];
  v_from text;
  v_old_revision integer;
  v_was_sent boolean;
  v_lead uuid;
  v_changes jsonb := '{}'::jsonb;
  v_note text;
  v_body text;
  x uuid;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501'; end if;
  select * into r from public.ai_studio_daily_reports where id = p_id for update;
  if r.id is null or r.author_id <> me.id then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  if r.status = 'DRAFT' then
    raise exception 'CONFLICT: This report is still a draft. Open it from the Daily Report form and submit it.' using errcode = 'P0001';
  end if;
  if p_expected_revision is not null and p_expected_revision <> r.revision then
    raise exception 'CONFLICT: This report changed while you were editing it (it is now version %). Close it, open it again and make your change.', r.revision using errcode = 'P0001';
  end if;
  v := private.prev_clean_fields(p_work_completed, p_pending_work, p_remarks);
  if (v[1], v[2], v[3]) is not distinct from (nullif(btrim(coalesce(r.work_completed, '')), ''), nullif(btrim(coalesce(r.pending_work, '')), ''), nullif(btrim(coalesce(r.remarks, '')), '')) then
    raise exception 'VALIDATION_ERROR: Nothing was changed. Edit the report before you resubmit it.' using errcode = 'P0001';
  end if;
  if v[1] is distinct from r.work_completed then v_changes := v_changes || jsonb_build_object('workCompleted', jsonb_build_object('from', r.work_completed, 'to', v[1])); end if;
  if v[2] is distinct from r.pending_work then v_changes := v_changes || jsonb_build_object('pendingWork', jsonb_build_object('from', r.pending_work, 'to', v[2])); end if;
  if v[3] is distinct from r.remarks then v_changes := v_changes || jsonb_build_object('remarks', jsonb_build_object('from', r.remarks, 'to', v[3])); end if;

  insert into public.daily_report_revisions (source, report_id, revision, snapshot, status_at_edit, edited_by, edited_by_name)
  values ('AI_STUDIO', r.id, r.revision, to_jsonb(r), r.status, me.id, me.full_name)
  on conflict (source, report_id, revision) do nothing;

  v_from := r.status;
  v_old_revision := r.revision;
  v_was_sent := r.hr_sent_at is not null;
  -- the route of a submission (ai_studio_daily_report_save): a Team Member's report goes to their Team Lead, otherwise to the Department Head
  if r.author_role = 'MEMBER' then v_lead := private.direct_lead_of(me.id); end if;
  update public.ai_studio_daily_reports
     set work_completed = v[1], pending_work = v[2], remarks = v[3],
         status = case when v_lead is not null then 'PENDING_TL_APPROVAL' else 'PENDING_DH_APPROVAL' end,
         lead_id = v_lead, lead_name = (select l.full_name from public.profiles l where l.id = v_lead),
         revision = revision + 1, last_edited_at = now(), edit_count = edit_count + 1,
         tl_reviewed_by = null, tl_reviewed_at = null, tl_comment = null, dh_reviewed_by = null, dh_reviewed_at = null, dh_comment = null,
         submitted_at = now(), approved_at = null
   where id = r.id returning * into r;
  v_note := format('Edited after %s. Version %s is kept in the revision history; this version needs approval again.', private.prev_status_words(v_from), v_old_revision);
  insert into public.ai_studio_report_events (report_id, actor_id, actor_name, actor_role, action, stage, from_status, to_status, comment, revision, changes)
  values (r.id, me.id, me.full_name, private.ai_studio_role(me.id), 'RESUBMITTED', null, v_from, r.status, v_note, r.revision, v_changes);
  perform private.write_audit('AI_STUDIO_REPORT_EDITED_RESUBMITTED', 'ai_studio_report', r.id, me.department_id, me.team_id,
    jsonb_build_object('from', v_from, 'previousRevision', v_old_revision, 'revision', r.revision, 'fields', (select jsonb_agg(k) from jsonb_object_keys(v_changes) k)));
  v_body := format('%s · edited after %s; waiting for your approval again', to_char(r.report_date, 'DD Mon YYYY'), private.prev_status_words(v_from));
  if v_lead is not null then
    perform private.notify(v_lead, 'AI_STUDIO_REPORT_EDITED', format('Edited daily report to approve again: %s', me.full_name), v_body, 'ai_studio_report', r.id);
  else
    perform private.notify(h, 'AI_STUDIO_REPORT_EDITED', format('Edited daily report to approve again: %s', me.full_name), v_body, 'ai_studio_report', r.id)
      from private.ai_studio_head_ids() h;
  end if;
  -- HR already had an earlier version of a Team Member's report: it is told the new one comes after the Team Lead's approval
  if v_was_sent and r.author_role = 'MEMBER' then
    for x in select private.ai_studio_hr_viewer_ids() loop
      perform private.notify(x, 'AI_STUDIO_REPORT_EDITED_HR', format('AI Studio daily report edited: %s', me.full_name),
        format('%s · version %s was edited; the new version reaches HR after the Team Lead approves it.', to_char(r.report_date, 'DD Mon YYYY'), v_old_revision),
        'ai_studio_report', r.id);
    end loop;
  end if;
  return public.ai_studio_report_previous_get(r.id);
end $function$;
revoke all on function public.ai_studio_report_edit_resubmit(uuid,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.ai_studio_report_edit_resubmit(uuid,text,text,text,integer) to authenticated;
grant execute on function public.ai_studio_report_edit_resubmit(uuid,text,text,text,integer) to service_role;

CREATE OR REPLACE FUNCTION public.ai_studio_reports_previous(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me uuid := auth.uid();
  v_q text := private.like_pattern(p_search);
  v_total integer;
  v_items jsonb;
  v_page integer := coalesce(p_page, 1);
  v_size integer := coalesce(p_page_size, 10);
begin
  if v_me is null then raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501'; end if;
  perform private.prev_check_filters(p_from, p_to, p_status, p_search, p_page, p_page_size);
  with mine as (
    select r.* from public.ai_studio_daily_reports r
     where r.author_id = v_me and r.status <> 'DRAFT'
       and (p_from is null or r.report_date >= p_from) and (p_to is null or r.report_date <= p_to)
       and private.prev_status_matches(private.ai_report_final(r), p_status)
       and (v_q is null or coalesce(r.work_completed, '') ilike v_q or coalesce(r.pending_work, '') ilike v_q or coalesce(r.remarks, '') ilike v_q
            or exists (select 1 from public.ai_studio_report_tasks rt join public.ai_studio_tasks t on t.id = rt.task_id
                        left join public.ai_studio_projects pr on pr.id = t.project_id
                        where rt.report_id = r.id and (t.title ilike v_q or pr.name ilike v_q))
            or exists (select 1 from public.ai_studio_projects pr where pr.id = r.project_id and pr.name ilike v_q))
  ), paged as (
    select * from mine order by report_date desc, coalesce(submitted_at, created_at) desc, id
     limit v_size offset (v_page - 1) * v_size
  )
  select (select count(*) from mine),
         coalesce((select jsonb_agg(private.ai_report_prev_row(pg::public.ai_studio_daily_reports) order by pg.report_date desc, coalesce(pg.submitted_at, pg.created_at) desc, pg.id) from paged pg), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size, 'source', 'AI_STUDIO');
end $function$;
revoke all on function public.ai_studio_reports_previous(date,date,text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.ai_studio_reports_previous(date,date,text,text,integer,integer) to authenticated;
grant execute on function public.ai_studio_reports_previous(date,date,text,text,integer,integer) to service_role;

CREATE OR REPLACE FUNCTION public.daily_report_view(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
  a public.profiles;
  v_ids uuid[];
begin
  select * into r from public.work_reports where id = p_id;
  if r.id is null or (r.status = 'DRAFT' and r.author_id is distinct from auth.uid()) or not private.can_view_report(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  select * into a from public.profiles where id = r.author_id;
  select coalesce(array_agg(distinct x.id), '{}') into v_ids
    from (select (e ->> 'id')::uuid as id from jsonb_array_elements(case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then r.content -> 'assignedTasks' else '[]'::jsonb end) e
          union select (e ->> 'id')::uuid from jsonb_array_elements(case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then r.content -> 'completedTasks' else '[]'::jsonb end) e) x
   where x.id is not null;
  return private.report_json(r, true) || jsonb_build_object(
    'employee', jsonb_build_object(
      'id', r.author_id, 'name', r.author_name, 'designation', coalesce(r.author_designation, nullif(a."position", '')),
      'level', r.kind,
      'department', (select d.name from public.departments d where d.id = r.department_id),
      'team', (select t.name from public.teams t where t.id = r.team_id),
      'reportingAuthority', (select string_agg(p.full_name, ', ' order by p.full_name) from public.profiles p where p.id in (
          select private.report_lead_of(r) where r.kind = 'MEMBER'
          union select h from private.report_heads_of(r.department_id, r.team_id) h where r.kind = 'TEAM_LEAD' or (r.kind = 'MEMBER' and private.report_lead_of(r) is null)
          union select o from private.report_oh_ids(r) o where r.kind = 'DEPARTMENT_HEAD'))),
    'visibleTo', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
                   where p.id in (select u from private.report_audience(r) u where u is distinct from r.author_id)),
    'firstSubmittedAt', coalesce(r.first_submitted_at, r.submitted_at), 'lastEditedAt', r.last_edited_at, 'editCount', r.edit_count,
    'reviewed', r.reviewed_at is not null,
    'canReview', private.report_review_stage(r) is not null,
    -- the tasks the report links, with their live status (the report keeps its own snapshot in content)
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title, 'status', w.status, 'priority', w.priority,
                                 'progress', w.progress, 'dueDate', w.due_date, 'completedAt', w.completed_at,
                                 'completedInReport', exists (select 1 from jsonb_array_elements(case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then r.content -> 'completedTasks' else '[]'::jsonb end) c
                                                              where c ->> 'id' = w.id::text)) order by w.created_at, w.id), '[]'::jsonb)
                from public.work_tasks w where w.id = any(v_ids)),
    'previous', (select coalesce(jsonb_agg(private.daily_report_line(x) order by x.report_date desc), '[]'::jsonb)
                   from (select * from public.work_reports y
                          where y.author_id = r.author_id and y.id <> r.id and y.status <> 'DRAFT' and private.can_view_report(y)
                          order by y.report_date desc limit 15) x));
end $function$;
revoke all on function public.daily_report_view(uuid) from public, anon, authenticated;
grant execute on function public.daily_report_view(uuid) to authenticated;
grant execute on function public.daily_report_view(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.daily_reports_hierarchy(p_from date, p_to date, p_department uuid DEFAULT NULL::uuid, p_team uuid DEFAULT NULL::uuid, p_designation text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_level text := private.report_level();
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_designation text := nullif(btrim(coalesce(p_designation, '')), '');
  v_out jsonb;
begin
  if v_level is null or v_level not in ('TEAM_LEAD', 'DEPARTMENT_HEAD', 'OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Team Leads, Department Heads and Operations Heads can follow their team''s daily reports.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'VALIDATION_ERROR: Choose a valid date range (at most 93 days).' using errcode = 'P0001';
  end if;
  if p_status is not null and p_status not in ('SUBMITTED', 'PENDING') then
    raise exception 'VALIDATION_ERROR: Choose Submitted or Pending.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_search, '')) > 100 or length(coalesce(v_designation, '')) > 100 then
    raise exception 'VALIDATION_ERROR: Keep the search under 100 characters.' using errcode = 'P0001';
  end if;

  with ppl as (select * from private.daily_report_people()),
  pp as (
    select x.person_id, x.level, x.department_id, x.team_id, x.lead_id,
           p.full_name as name, nullif(p."position", '') as designation, d.name as department, t.name as team, l.full_name as lead_name,
           private.report_expected_days(x.person_id, p_from, p_to) as expected
      from ppl x
      join public.profiles p on p.id = x.person_id
      join public.departments d on d.id = x.department_id
      left join public.teams t on t.id = x.team_id
      left join public.profiles l on l.id = x.lead_id
     where (p_department is null or x.department_id = p_department)
       and (p_team is null or x.team_id = p_team)
       and (v_designation is null or p."position" ilike v_designation)
       and (v_search is null or p.full_name ilike '%' || replace(replace(v_search, '%', '\%'), '_', '\_') || '%')),
  st as (
    select pp.*, s.submitted, s.reports
      from pp
      cross join lateral (
        select count(distinct r.report_date)::int as submitted,
               coalesce(jsonb_agg(private.daily_report_line(r) order by r.report_date desc, r.submitted_at desc), '[]'::jsonb) as reports
          from public.work_reports r
         where r.author_id = pp.person_id and r.status <> 'DRAFT' and r.report_date between p_from and p_to
           -- the same row check as opening the report: never more than the caller may read
           and private.can_view_report(r)) s),
  f as (
    select st.*, greatest(st.expected - st.submitted, 0) as pending from st
     where p_status is null
        or (p_status = 'SUBMITTED' and st.submitted > 0)
        or (p_status = 'PENDING' and st.expected > st.submitted)),
  pj as (
    select f.*, jsonb_build_object(
      'id', f.person_id, 'name', f.name, 'designation', f.designation, 'level', f.level,
      'departmentId', f.department_id, 'department', f.department, 'teamId', f.team_id, 'team', f.team,
      'reportingTo', case when f.level = 'MEMBER' then coalesce(f.lead_name, 'Department Head') end,
      'expected', f.expected, 'submitted', f.submitted, 'pending', f.pending,
      'status', case when f.submitted > 0 and f.pending = 0 then 'SUBMITTED' when f.submitted > 0 then 'PARTIAL' else 'PENDING' end,
      'reports', f.reports) as j
      from f)
  select jsonb_build_object(
    'level', v_level, 'periodStart', p_from, 'periodEnd', p_to, 'today', private.office_today(),
    'summary', (select jsonb_build_object(
        'departmentHeads', count(*) filter (where level = 'DEPARTMENT_HEAD'),
        'teamLeads', count(*) filter (where level = 'TEAM_LEAD'),
        'teamMembers', count(*) filter (where level = 'MEMBER'),
        'expected', coalesce(sum(expected), 0), 'submitted', coalesce(sum(submitted), 0), 'pending', coalesce(sum(pending), 0),
        'percent', case when coalesce(sum(expected), 0) = 0 then null else least(100, round(100.0 * (sum(expected) - sum(pending)) / sum(expected)))::int end)
      from pj),
    'options', jsonb_build_object(
      'departments', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name) order by z.name), '[]'::jsonb)
                        from (select distinct d.id, d.name from private.daily_report_people() x join public.departments d on d.id = x.department_id) z),
      'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'departmentId', z.department_id) order by z.name), '[]'::jsonb)
                  from (select distinct t.id, t.name, x.department_id from private.daily_report_people() x join public.teams t on t.id = x.team_id) z),
      'designations', (select coalesce(jsonb_agg(z.v order by z.v), '[]'::jsonb)
                         from (select distinct nullif(p."position", '') as v from private.daily_report_people() x
                                 join public.profiles p on p.id = x.person_id where nullif(p."position", '') is not null) z)),
    'departments', coalesce((
      select jsonb_agg(dep order by dep ->> 'name') from (
        select jsonb_build_object(
          'id', dd.department_id, 'name', dd.department,
          'summary', jsonb_build_object(
            'departmentHeads', count(*) filter (where level = 'DEPARTMENT_HEAD'),
            'teamLeads', count(*) filter (where level = 'TEAM_LEAD'),
            'teamMembers', count(*) filter (where level = 'MEMBER'),
            'expected', sum(expected), 'submitted', sum(submitted), 'pending', sum(pending),
            'percent', case when sum(expected) = 0 then null else least(100, round(100.0 * (sum(expected) - sum(pending)) / sum(expected)))::int end),
          'departmentHeads', coalesce(jsonb_agg(j order by name) filter (where level = 'DEPARTMENT_HEAD'), '[]'::jsonb),
          'teamLeads', coalesce(jsonb_agg(j order by name) filter (where level = 'TEAM_LEAD'), '[]'::jsonb),
          'teams', coalesce((
            select jsonb_agg(g.tj order by g.tn) from (
              select coalesce(tm.team, 'Team') as tn, jsonb_build_object(
                       'id', tm.team_id, 'name', coalesce(tm.team, 'Team'),
                       'leads', coalesce(jsonb_agg(tm.j order by tm.name) filter (where tm.level = 'TEAM_LEAD'), '[]'::jsonb),
                       'members', coalesce(jsonb_agg(tm.j order by tm.name) filter (where tm.level = 'MEMBER'), '[]'::jsonb),
                       'summary', jsonb_build_object(
                         'teamMembers', count(*) filter (where tm.level = 'MEMBER'),
                         'expected', coalesce(sum(tm.expected) filter (where tm.level = 'MEMBER'), 0),
                         'submitted', coalesce(sum(tm.submitted) filter (where tm.level = 'MEMBER'), 0),
                         'pending', coalesce(sum(tm.pending) filter (where tm.level = 'MEMBER'), 0))) as tj
                from (select * from pj z where z.department_id = dd.department_id and z.team_id is not null and z.level in ('TEAM_LEAD', 'MEMBER')) tm
               group by tm.team_id, tm.team) g), '[]'::jsonb),
          -- members with no team or no Team Lead: they report to the Department Head directly
          'directMembers', coalesce(jsonb_agg(j order by name) filter (where level = 'MEMBER' and (team_id is null or lead_id is null)), '[]'::jsonb)
        ) as dep
          from pj dd
         group by dd.department_id, dd.department) q), '[]'::jsonb)) into v_out;
  return v_out;
end $function$;
revoke all on function public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text) to authenticated;
grant execute on function public.daily_reports_hierarchy(date,date,uuid,uuid,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.operations_people_daily(p_department uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dept uuid := private.base_department(p_department);
  v_div text;
  v_sa boolean := private.report_level() = 'SUPER_ADMIN';
begin
  if private.report_level() not in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Operations Heads can open the company reports.' using errcode = '42501';
  end if;
  if v_dept is null or v_dept not in (select private.report_scope_departments()) then
    raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'VALIDATION_ERROR: Choose a period of up to three months.' using errcode = 'P0001';
  end if;
  v_div := case when v_sa then null else private.scope_division_in(auth.uid(), v_dept) end;
  return jsonb_build_object('departmentId', v_dept, 'department', (select d.name from public.departments d where d.id = v_dept),
    'function', coalesce(v_div, 'ALL'), 'from', p_from, 'to', p_to,
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.full_name, 'kind', p.kind,
          'teamId', p.team_id, 'team', (select t.name from public.teams t where t.id = p.team_id),
          'teamLead', case when p.kind = 'MEMBER' then (select l.full_name from public.profiles l where l.id = private.direct_lead_of(p.id)) end,
          'teamLeadId', case when p.kind = 'MEMBER' then private.direct_lead_of(p.id) end,
          'tasks', (select jsonb_build_object(
                      'assigned', count(*),
                      'completed', count(*) filter (where w.status = 'COMPLETED'),
                      'pending', count(*) filter (where w.status <> 'COMPLETED'),
                      'overdue', count(*) filter (where w.status <> 'COMPLETED' and w.due_date < private.office_today()))
                      from public.work_tasks w
                     where w.assignee_id = p.id
                       and (w.created_at::date between p_from and p_to or w.due_date between p_from and p_to
                            or (w.status <> 'COMPLETED' and w.created_at::date <= p_to))),
          'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'date', r.report_date, 'title', r.title, 'status', r.status,
                                   'teamLeadStatus', r.tl_status, 'departmentHeadStatus', r.dh_status, 'submittedAt', r.submitted_at) order by r.report_date desc)
                                 from public.work_reports r
                                where r.author_id = p.id and r.status <> 'DRAFT' and r.report_date between p_from and p_to), '[]'::jsonb))
        order by case p.kind when 'DEPARTMENT_HEAD' then 0 when 'TEAM_LEAD' then 1 else 2 end, p.full_name)
        from private.report_people(v_dept, null) p
       where v_div is null
          or (p.kind = 'DEPARTMENT_HEAD' and exists (select 1 from public.profiles a where a.id = p.id and (a.head_division is null or a.head_division = v_div)))
          or (p.kind <> 'DEPARTMENT_HEAD' and p.team_id is not null and private.team_in_division(p.team_id, v_div))), '[]'::jsonb));
end $function$;
revoke all on function public.operations_people_daily(uuid,date,date) from public, anon, authenticated;
grant execute on function public.operations_people_daily(uuid,date,date) to authenticated;
grant execute on function public.operations_people_daily(uuid,date,date) to service_role;

CREATE OR REPLACE FUNCTION public.weekly_report_routing_review()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_super_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'departmentId', d.id, 'department', d.name, 'function', coalesce(sc.division, 'ALL'),
        'departmentHeads', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.full_name) order by h.full_name), '[]'::jsonb)
                              from public.profiles h where h.id in (select private.weekly_scope_heads(d.id, sc.division))),
        'operationsHead', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p
                            where p.id = (select x from private.weekly_reviewer_ids(d.id, sc.division) x limit 1)),
        'issue', case
          when exists (select 1 from private.weekly_reviewer_ids(d.id, sc.division)) then
            case when sc.division is not null
                      and exists (select 1 from public.department_function_owner o where o.department_id = d.id and o.division = sc.division)
                      and private.owner_of_department(d.id) is not null
                      and private.owner_of_department(d.id) <> (select x from private.weekly_reviewer_ids(d.id, sc.division) x limit 1)
                      and private.scope_covers(private.owner_of_department(d.id), d.id, sc.division)
                 then 'CONFLICT' end
          when exists (select 1 from public.department_function_owner o join public.profiles p on p.id = o.operations_head_id
                        where o.department_id = d.id and o.division is not distinct from sc.division and p.status <> 'ACTIVE')
            or exists (select 1 from public.department_operations_owner o join public.profiles p on p.id = o.operations_head_id
                        where private.base_department(o.department_id) = d.id and p.status <> 'ACTIVE')
            then 'INACTIVE'
          else 'MISSING' end,
        'detail', case
          when exists (select 1 from private.weekly_reviewer_ids(d.id, sc.division)) then
            case when sc.division is not null
                      and exists (select 1 from public.department_function_owner o where o.department_id = d.id and o.division = sc.division)
                      and private.owner_of_department(d.id) is not null
                      and private.owner_of_department(d.id) <> (select x from private.weekly_reviewer_ids(d.id, sc.division) x limit 1)
                      and private.scope_covers(private.owner_of_department(d.id), d.id, sc.division)
                 then 'The department-level Operations Head also covers this function; the one named for the function decides.' end
          else private.weekly_routing_issue(d.id, sc.division) end)
      order by d.name, sc.division nulls first)
      from (select distinct x.department_id, x.division from private.weekly_scopes() x) sc
      join public.departments d on d.id = sc.department_id), '[]'::jsonb);
end $function$;
revoke all on function public.weekly_report_routing_review() from public, anon, authenticated;
grant execute on function public.weekly_report_routing_review() to authenticated;
grant execute on function public.weekly_report_routing_review() to service_role;

CREATE OR REPLACE FUNCTION public.work_report_delete_draft(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  delete from public.work_reports where id = p_id and author_id = auth.uid() and status = 'DRAFT';
  if not found then
    raise exception 'NOT_FOUND: Draft not found.' using errcode = 'P0001';
  end if;
end $function$;
revoke all on function public.work_report_delete_draft(uuid) from public, anon, authenticated;
grant execute on function public.work_report_delete_draft(uuid) to authenticated;
grant execute on function public.work_report_delete_draft(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_previous_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
  a public.profiles;
begin
  select * into r from public.work_reports where id = p_id;
  -- another person's report is "not found" (approvers use their own review screens)
  if r.id is null or r.author_id is distinct from auth.uid() or r.status = 'DRAFT' then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  select * into a from public.profiles where id = r.author_id;
  return private.work_report_prev_row(r) || jsonb_build_object(
    'employeeName', r.author_name, 'designation', coalesce(r.author_designation, nullif(a."position", '')),
    'department', (select d.name from public.departments d where d.id = r.department_id),
    'team', (select t.name from public.teams t where t.id = r.team_id),
    'workCompleted', r.content ->> 'workCompleted', 'pendingWork', r.content ->> 'pendingWork', 'remarks', r.content ->> 'remarks',
    'completedTasks', coalesce((select jsonb_agg(t ->> 'title') from jsonb_array_elements(case when jsonb_typeof(r.content -> 'completedTasks') = 'array' then r.content -> 'completedTasks' else '[]'::jsonb end) t), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'stage', e.stage, 'by', e.actor_name, 'at', e.created_at, 'comment', e.comment,
                                                             'revision', e.revision, 'fromStatus', e.from_status, 'toStatus', e.to_status) order by e.id)
                           from public.work_report_events e where e.report_id = r.id and e.action <> 'OPENED'), '[]'::jsonb),
    'revisions', coalesce((select jsonb_agg(jsonb_build_object(
                             'revision', v.revision, 'editedAt', v.created_at, 'editedBy', v.edited_by_name, 'statusAtEdit', v.status_at_edit,
                             'submittedAt', v.snapshot ->> 'submitted_at',
                             'workCompleted', v.snapshot #>> '{content,workCompleted}', 'pendingWork', v.snapshot #>> '{content,pendingWork}', 'remarks', v.snapshot #>> '{content,remarks}',
                             'finalStatus', private.work_report_final(jsonb_populate_record(null::public.work_reports, v.snapshot)),
                             'stages', private.work_report_stages(jsonb_populate_record(null::public.work_reports, v.snapshot), false)) order by v.revision desc)
                             from public.daily_report_revisions v where v.source = 'WORK_REPORT' and v.report_id = r.id), '[]'::jsonb));
end $function$;
revoke all on function public.work_report_previous_get(uuid) from public, anon, authenticated;
grant execute on function public.work_report_previous_get(uuid) to authenticated;
grant execute on function public.work_report_previous_get(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_edit_resubmit(p_id uuid, p_work_completed text, p_pending_work text, p_remarks text, p_expected_revision integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
  me public.profiles;
  v text[];
  v_from text;
  v_old_revision integer;
  v_lead uuid;
  v_lead_name text;
  v_n integer := 0;
  v_content jsonb;
  v_to uuid;
  v_note text;
  v_weekly boolean;
  v_prev_tl uuid;
  v_prev_dh uuid;
  v_no_lead boolean := false;  -- (20270401000100)
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null then raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501'; end if;
  select * into r from public.work_reports where id = p_id for update;
  -- only the author edits a report; anybody else's is "not found"
  if r.id is null or r.author_id <> me.id then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  if r.status = 'DRAFT' then
    raise exception 'CONFLICT: This report is still a draft. Open it from the Daily Report form and submit it.' using errcode = 'P0001';
  end if;
  if p_expected_revision is not null and p_expected_revision <> r.revision then
    raise exception 'CONFLICT: This report changed while you were editing it (it is now version %). Close it, open it again and make your change.', r.revision using errcode = 'P0001';
  end if;
  v := private.prev_clean_fields(p_work_completed, p_pending_work, p_remarks);
  if (v[1], v[2], v[3]) is not distinct from (nullif(btrim(coalesce(r.content ->> 'workCompleted', '')), ''),
                                               nullif(btrim(coalesce(r.content ->> 'pendingWork', '')), ''),
                                               nullif(btrim(coalesce(r.content ->> 'remarks', '')), '')) then
    raise exception 'VALIDATION_ERROR: Nothing was changed. Edit the report before you resubmit it.' using errcode = 'P0001';
  end if;
  -- a rejected report does not hold its date: another report may have been written for that day since
  if r.status = 'REJECTED' and private.report_date_taken(r.author_id, r.report_date, r.id) then
    raise exception 'CONFLICT: You already have another report for %. Edit that report instead.', to_char(r.report_date, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  -- the reviewer must exist now, as on a first submission (work_report_submit)
  if r.kind = 'MEMBER' then
    v_lead := private.direct_lead_of(r.author_id);
    v_n := case when v_lead is null then 0 else 1 end;
    select p.full_name into v_lead_name from public.profiles p where p.id = v_lead;
    -- (20270401000100) a member with no Team Lead reports to the Department Head(s), as in work_report_submit
    if v_lead is null then
      select count(*) into v_n from private.report_heads_of(r.department_id, r.team_id);
      v_no_lead := v_n > 0;
    end if;
  else
    select count(*) into v_n from private.report_reviewers_of(r);
  end if;
  if v_n = 0 then
    raise exception 'CONFLICT: %', case r.kind
      when 'MEMBER' then 'No Team Lead or Department Head is set for you yet. Ask HR or your Department Head to assign one, then resubmit.'
      when 'TEAM_LEAD' then 'No Department Head is set for your department yet. Ask the Super Admin or HR.'
      else 'No active Operations Head is assigned to your department and function yet. Ask the Super Admin to assign one under Operations Heads.' end using errcode = 'P0001';
  end if;

  -- the version as it stands, with its approvals, is kept
  insert into public.daily_report_revisions (source, report_id, revision, snapshot, status_at_edit, edited_by, edited_by_name)
  values ('WORK_REPORT', r.id, r.revision, to_jsonb(r), r.status, me.id, me.full_name)
  on conflict (source, report_id, revision) do nothing;

  v_from := r.status;
  v_old_revision := r.revision;
  v_prev_tl := case when r.tl_status = 'APPROVED' then r.tl_reviewer_id end;
  v_prev_dh := case when r.dh_status = 'APPROVED' or (r.kind = 'TEAM_LEAD' and r.status = 'APPROVED') then coalesce(r.dh_reviewer_id, r.reviewed_by) end;
  -- only the three fields change; the tasks, the title and the report date stay as submitted
  v_content := (coalesce(r.content, '{}'::jsonb) - 'workCompleted' - 'pendingWork' - 'remarks')
               || jsonb_strip_nulls(jsonb_build_object('workCompleted', v[1], 'pendingWork', v[2], 'remarks', v[3]));
  update public.work_reports
     set status = case when v_no_lead then 'PENDING_DEPARTMENT_HEAD' else 'SUBMITTED' end,  -- (20270401000100)
         submitted_at = now(), updated_at = now(), content = v_content,
         revision = revision + 1, last_edited_at = now(), edit_count = edit_count + 1,
         reviewed_by = null, reviewed_by_name = null, reviewed_at = null, review_comment = null,
         team_lead_id = case when kind = 'MEMBER' then v_lead else team_lead_id end,
         team_lead_name = case when kind = 'MEMBER' then v_lead_name else team_lead_name end,
         tl_status = case when kind = 'MEMBER' and not v_no_lead then 'PENDING' end, tl_reviewer_id = null, tl_reviewer_name = null, tl_reviewed_at = null, tl_comment = null,
         dh_status = case when kind = 'TEAM_LEAD' or v_no_lead then 'PENDING' end, dh_reviewer_id = null, dh_reviewer_name = null, dh_reviewed_at = null, dh_comment = null,
         decision_stage = null
   where id = r.id returning * into r;
  v_note := format('Edited after %s. Version %s is kept in the revision history; this version needs approval again.', private.prev_status_words(v_from), v_old_revision);
  perform private.report_event_stage(r.id, 'RESUBMITTED', v_from, r.status, v_note, r.revision, null);
  update public.work_report_events set content = v_content where id = (select max(e.id) from public.work_report_events e where e.report_id = r.id);
  -- the screens of everyone concerned refresh (the status may not have changed: a waiting report edited again)
  insert into public.work_report_signals (recipient_id, report_id, event) select u, r.id, 'EDITED' from private.report_audience(r) u;

  for v_to in select q.x from (select v_lead as x where r.kind = 'MEMBER' and v_lead is not null
                               union select h from private.report_heads_of(r.department_id, r.team_id) h where v_no_lead  -- (20270401000100)
                               union select y from private.report_reviewers_of(r) y where r.kind <> 'MEMBER') q loop
    perform private.notify(v_to, 'REPORT_EDITED_RESUBMITTED', format('Edited report to approve again: %s', r.author_name),
      format('"%s" (%s) was edited after %s and is waiting for your approval again.', r.title, to_char(r.report_date, 'DD Mon YYYY'), private.prev_status_words(v_from)),
      'work_report', r.id);
  end loop;
  -- an earlier approver who is not asked again is told their approval no longer applies
  for v_to in select distinct x from unnest(array[v_prev_tl, v_prev_dh]) x where x is not null and x is distinct from v_lead
               and not exists (select 1 from private.report_reviewers_of(r) y where y = x and r.kind <> 'MEMBER') loop
    perform private.notify(v_to, 'REPORT_EDITED_APPROVAL_RESET', format('Approved report edited: %s', r.author_name),
      format('"%s" (%s) was edited after your approval. It goes through the approval steps again.', r.title, to_char(r.report_date, 'DD Mon YYYY')),
      'work_report', r.id);
  end loop;
  -- (20270401000100) the rest of the hierarchy sees the updated report at once (no approval needed) and is told, once each
  for v_to in select u from private.report_audience(r) u
               where u is distinct from r.author_id and u is distinct from v_lead
                 and not (v_no_lead and u in (select private.report_heads_of(r.department_id, r.team_id)))
                 and not (r.kind <> 'MEMBER' and u in (select private.report_reviewers_of(r)))
                 and u is distinct from v_prev_tl and u is distinct from v_prev_dh loop
    perform private.notify(v_to, 'DAILY_REPORT_UPDATED', format('Daily report updated: %s', r.author_name),
      format('%s updated the daily report for %s. The updated report is visible to you now.', r.author_name, to_char(r.report_date, 'DD Mon YYYY')),
      'work_report', r.id);
  end loop;
  v_weekly := private.flag_weekly_for_edit(r);
  perform private.write_audit('WORK_REPORT_EDITED_RESUBMITTED', 'work_report', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'from', v_from, 'previousRevision', v_old_revision, 'revision', r.revision, 'weeklyFlagged', v_weekly));
  return public.work_report_previous_get(r.id);
end $function$;
revoke all on function public.work_report_edit_resubmit(uuid,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.work_report_edit_resubmit(uuid,text,text,text,integer) to authenticated;
grant execute on function public.work_report_edit_resubmit(uuid,text,text,text,integer) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
  v_stage text;
begin
  select * into r from public.work_reports where id = p_id;
  if r.id is null or not private.can_view_report(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  v_stage := private.report_review_stage(r);
  -- the first stage reviewer opening a submitted report marks it "under review" (once)
  if v_stage in ('TEAM_LEAD', 'REVIEWER') and r.status = 'SUBMITTED' then
    update public.work_reports set status = 'UNDER_REVIEW', updated_at = now() where id = r.id returning * into r;
    perform private.report_event_stage(r.id, 'OPENED', 'SUBMITTED', 'UNDER_REVIEW', null, r.revision, case when v_stage = 'TEAM_LEAD' then 'TEAM_LEAD' end);
  end if;
  return private.report_json(r, true) || jsonb_build_object(
    'canEdit', r.author_id = auth.uid() and r.status in ('DRAFT', 'REVISION_REQUIRED'),
    'canReview', v_stage is not null,
    'reviewStage', case when v_stage in ('TEAM_LEAD', 'DEPARTMENT_HEAD') then v_stage end,
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'actor', e.actor_name, 'action', e.action, 'fromStatus', e.from_status,
                          'toStatus', e.to_status, 'comment', e.comment, 'revision', e.revision, 'stage', e.stage) order by e.id)
                         from public.work_report_events e where e.report_id = r.id), '[]'::jsonb));
end $function$;
revoke all on function public.work_report_get(uuid) from public, anon, authenticated;
grant execute on function public.work_report_get(uuid) to authenticated;
grant execute on function public.work_report_get(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_weekly_save(p_week_start date, p_title text, p_assigned_overview text, p_completed_overview text, p_remarks text, p_submit boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.work_report_weekly_save(p_week_start, p_title, p_assigned_overview, p_completed_overview, p_remarks, coalesce(p_submit, false), null::text)
$function$;
revoke all on function public.work_report_weekly_save(date,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.work_report_weekly_save(date,text,text,text,text,boolean) to authenticated;
grant execute on function public.work_report_weekly_save(date,text,text,text,text,boolean) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_weekly_save(p_week_start date, p_title text, p_assigned_overview text, p_completed_overview text, p_remarks text, p_submit boolean, p_division text)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.work_report_weekly_save(p_week_start, p_title, p_assigned_overview, p_completed_overview, p_remarks, p_submit, p_division,
                                        null::text, null::text, null::text)
$function$;
revoke all on function public.work_report_weekly_save(date,text,text,text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.work_report_weekly_save(date,text,text,text,text,boolean,text) to authenticated;
grant execute on function public.work_report_weekly_save(date,text,text,text,text,boolean,text) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_weekly_save(p_week_start date, p_title text, p_assigned_overview text, p_completed_overview text, p_remarks text, p_submit boolean, p_division text, p_pending_overview text, p_achievements text, p_challenges text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  v_dept uuid;
  v_div text;
  pk public.work_report_packages;
  v_to date := p_week_start + 6;
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_status text;
  v_from text;
  v_action text;
  v_oh uuid;
  v_stats jsonb;
  v_empty boolean;
  v_direct boolean;
begin
  if private.report_level() <> 'DEPARTMENT_HEAD' then
    raise exception 'FORBIDDEN: Only a Department Head prepares the weekly department report.' using errcode = '42501';
  end if;
  perform private.week_check(p_week_start);
  if p_week_start > private.office_today() then
    raise exception 'VALIDATION_ERROR: The week has not started yet.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_title, '')) > 200 then
    raise exception 'VALIDATION_ERROR: Keep the title under 200 characters.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_assigned_overview, '')) > 2000 or length(coalesce(p_completed_overview, '')) > 2000 or length(coalesce(p_remarks, '')) > 2000
     or length(coalesce(p_pending_overview, '')) > 2000 or length(coalesce(p_achievements, '')) > 2000 or length(coalesce(p_challenges, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep each summary under 2000 characters.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = auth.uid();
  select s.department_id, s.division into v_dept, v_div from private.my_weekly_scope(p_division) s;
  -- (20270308000100) AI Studio is not in the Department Head -> Operations Head cycle: its Team Leads report to the Super Admin
  if v_dept is not distinct from private.ai_studio_department() then
    raise exception 'FORBIDDEN: AI Studio weekly reports are written by its Team Leads for the Super Admin, not sent to an Operations Head.' using errcode = '42501';
  end if;
  v_empty := v_title is null and nullif(btrim(coalesce(p_assigned_overview, '')), '') is null and nullif(btrim(coalesce(p_completed_overview, '')), '') is null
             and nullif(btrim(coalesce(p_remarks, '')), '') is null and nullif(btrim(coalesce(p_pending_overview, '')), '') is null
             and nullif(btrim(coalesce(p_achievements, '')), '') is null and nullif(btrim(coalesce(p_challenges, '')), '') is null;
  if p_submit then
    if v_title is null or length(v_title) < 3 then
      raise exception 'VALIDATION_ERROR: Enter the weekly report title before submitting.' using errcode = 'P0001';
    end if;
  end if;
  -- nobody to approve it (no Operations Head for this department and function, or the assigned one is not active): it goes straight to HR
  v_direct := p_submit and not exists (select 1 from private.weekly_reviewer_ids(v_dept, v_div));
  v_stats := private.report_scope_stats(v_dept, null, p_week_start, v_to, v_div);

  select * into pk from public.work_report_packages
   where id = (private.weekly_package(v_dept, v_div, p_week_start, v_to)).id for update;
  -- a week still waiting for an Operations Head who is no longer there can be sent to HR instead of staying stuck
  if pk.id is not null and pk.status not in ('DRAFT', 'COMPILING', 'REVISION_REQUIRED') and not (v_direct and pk.status = 'PENDING_OPERATIONS_HEAD') then
    raise exception 'CONFLICT: This week was already submitted.' using errcode = 'P0001';
  end if;
  v_from := pk.status;
  v_status := case when v_direct then 'SENT_TO_HR' when p_submit then 'PENDING_OPERATIONS_HEAD' when v_empty and (pk.id is null or pk.status = 'COMPILING') then 'COMPILING'
                   when pk.status = 'REVISION_REQUIRED' then 'REVISION_REQUIRED' else 'DRAFT' end;
  if pk.id is null then
    insert into public.work_report_packages (department_id, division, period_type, period_start, period_end, title, assigned_overview, completed_overview, note,
                                             pending_overview, achievements, challenges,
                                             status, stats, submitted_by, submitted_by_name, submitted_at, sent_to_hr_at)
    values (v_dept, v_div, 'WEEKLY', p_week_start, v_to, v_title, nullif(btrim(p_assigned_overview), ''), nullif(btrim(p_completed_overview), ''), nullif(btrim(p_remarks), ''),
            nullif(btrim(p_pending_overview), ''), nullif(btrim(p_achievements), ''), nullif(btrim(p_challenges), ''),
            v_status, v_stats, me.id, me.full_name, now(), case when v_direct then now() end)
    returning * into pk;
    perform private.package_event(pk.id, case when v_status = 'COMPILING' then 'COMPILED' when v_direct then 'SENT_TO_HR_DIRECT' when p_submit then 'SUBMITTED' else 'SAVED' end, null, v_status, null, pk.revision);
  else
    update public.work_report_packages
       set title = v_title, assigned_overview = nullif(btrim(p_assigned_overview), ''), completed_overview = nullif(btrim(p_completed_overview), ''),
           note = nullif(btrim(p_remarks), ''), status = v_status,
           pending_overview = nullif(btrim(p_pending_overview), ''), achievements = nullif(btrim(p_achievements), ''), challenges = nullif(btrim(p_challenges), ''), stats = v_stats, submitted_by = me.id, submitted_by_name = me.full_name,
           -- an unsubmitted week made before this migration (whole department) becomes the head's function week
           division = coalesce(division, v_div),
           revision = case when p_submit and v_from = 'REVISION_REQUIRED' then revision + 1 else revision end,
           submitted_at = case when p_submit then now() else submitted_at end,
           sent_to_hr_at = case when v_direct then now() else sent_to_hr_at end,
           oh_reviewer_id = case when p_submit then null else oh_reviewer_id end, oh_reviewer_name = case when p_submit then null else oh_reviewer_name end,
           oh_reviewed_at = case when p_submit then null else oh_reviewed_at end, oh_comment = case when p_submit then null else oh_comment end,
           updated_at = now()
     where id = pk.id returning * into pk;
    perform private.package_event(pk.id, case when v_direct then 'SENT_TO_HR_DIRECT' when p_submit and v_from = 'REVISION_REQUIRED' then 'RESUBMITTED' when p_submit then 'SUBMITTED' when v_status = 'COMPILING' then 'COMPILED' else 'SAVED' end,
                                  v_from, v_status, null, pk.revision);
  end if;
  if p_submit then
    v_action := case when v_from = 'REVISION_REQUIRED' then 'resubmitted' else 'submitted' end;
    if v_direct then
      for v_oh in select * from private.hr_reviewer_ids() loop
        perform private.notify(v_oh, 'REPORT_WEEKLY_SENT_TO_HR',
          format('Weekly report ready for performance review: %s%s', (select d.name from public.departments d where d.id = v_dept), coalesce(' ' || private.function_label(pk.division), '')),
          format('%s sent the weekly report for %s to %s directly to HR (no Operations Head is assigned). Review each Team Lead and Team Member.', me.full_name, to_char(p_week_start, 'DD Mon'), to_char(v_to, 'DD Mon YYYY')),
          'work_report_package', pk.id);
      end loop;
    end if;
    for v_oh in select * from private.weekly_reviewer_ids(v_dept, pk.division) loop
      perform private.notify(v_oh, 'REPORT_PACKAGE_SUBMITTED',
        format('Weekly department report: %s%s', (select d.name from public.departments d where d.id = v_dept), coalesce(' ' || private.function_label(pk.division), '')),
        format('%s %s the weekly report for %s to %s and it is waiting for your approval.', me.full_name, v_action, to_char(p_week_start, 'DD Mon'), to_char(v_to, 'DD Mon YYYY')),
        'work_report_package', pk.id);
    end loop;
    perform private.write_audit('WORK_REPORT_PACKAGE_' || upper(v_action), 'department', v_dept, v_dept, null,
      jsonb_build_object('from', p_week_start, 'to', v_to, 'revision', pk.revision, 'function', pk.division, 'sentDirectlyToHr', v_direct));
  end if;
  return private.package_json(pk);
end $function$;
revoke all on function public.work_report_weekly_save(date,text,text,text,text,boolean,text,text,text,text) from public, anon, authenticated;
grant execute on function public.work_report_weekly_save(date,text,text,text,text,boolean,text,text,text,text) to authenticated;
grant execute on function public.work_report_weekly_save(date,text,text,text,text,boolean,text,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_package_submit(p_from date, p_to date, p_period_type text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- who may send it is decided before anything about the request is looked at
  if private.report_level() <> 'DEPARTMENT_HEAD' then
    raise exception 'FORBIDDEN: Only a Department Head forwards the department package.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <> p_from + 6 or extract(isodow from p_from) <> 1 then
    raise exception 'VALIDATION_ERROR: The department report is weekly: choose a week from Monday to Sunday.' using errcode = 'P0001';
  end if;
  return public.work_report_weekly_save(p_from, 'Weekly department report ' || to_char(p_from, 'DD Mon YYYY'), null, null, p_note, true);
end $function$;
revoke all on function public.work_report_package_submit(date,date,text,text) from public, anon, authenticated;
grant execute on function public.work_report_package_submit(date,date,text,text) to authenticated;
grant execute on function public.work_report_package_submit(date,date,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_review(p_id uuid, p_decision text, p_comment text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
  me public.profiles;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_from text;
  v_status text;
  v_action text;
  v_stage text;
  v_to uuid;
begin
  if p_decision not in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Choose approve, reject or request a revision.' using errcode = 'P0001';
  end if;
  if p_decision <> 'APPROVED' and (v_comment is null or length(v_comment) < 3) then
    raise exception 'VALIDATION_ERROR: Write a comment so the author knows what to do.' using errcode = 'P0001';
  end if;
  select * into r from public.work_reports where id = p_id for update;
  if r.id is null or not private.can_view_report(r) or not private.is_report_reviewer(r) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  -- the stage is decided by the report's own state and the caller's place in the chain, never by the request
  v_stage := private.report_review_stage(r);
  if v_stage is null then
    raise exception 'CONFLICT: This report is not waiting for a decision.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = auth.uid();
  v_from := r.status;
  v_status := case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then 'PENDING_DEPARTMENT_HEAD' else p_decision end;
  v_action := case p_decision when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' else 'REVISION_REQUESTED' end;

  if v_stage = 'TEAM_LEAD' then
    update public.work_reports
       set status = v_status, tl_status = p_decision, tl_reviewer_id = me.id, tl_reviewer_name = me.full_name, tl_reviewed_at = now(), tl_comment = left(v_comment, 2000),
           dh_status = case when p_decision = 'APPROVED' then 'PENDING' end, decision_stage = 'TEAM_LEAD',
           team_lead_id = me.id, team_lead_name = me.full_name,
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  elsif v_stage = 'DEPARTMENT_HEAD' then
    update public.work_reports
       set status = v_status, dh_status = p_decision, dh_reviewer_id = me.id, dh_reviewer_name = me.full_name, dh_reviewed_at = now(), dh_comment = left(v_comment, 2000),
           decision_stage = 'DEPARTMENT_HEAD',
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  elsif r.kind = 'TEAM_LEAD' then
    -- the Department Head's own approval of a Team Lead's individual report
    update public.work_reports
       set status = v_status, dh_status = p_decision, dh_reviewer_id = me.id, dh_reviewer_name = me.full_name, dh_reviewed_at = now(), dh_comment = left(v_comment, 2000),
           reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  else
    update public.work_reports
       set status = v_status, reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now(), review_comment = left(v_comment, 2000), updated_at = now()
     where id = p_id returning * into r;
  end if;
  perform private.report_event_stage(r.id, v_action, v_from, v_status, left(v_comment, 2000), r.revision, case when v_stage in ('TEAM_LEAD', 'DEPARTMENT_HEAD') then v_stage end);

  -- the author
  perform private.notify(r.author_id,
    case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then 'REPORT_TL_APPROVED'
         else case p_decision when 'APPROVED' then 'REPORT_APPROVED' when 'REJECTED' then 'REPORT_REJECTED' else 'REPORT_REVISION_REQUIRED' end end,
    case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then 'Approved by your Team Lead'
         when v_stage = 'DEPARTMENT_HEAD' and p_decision = 'APPROVED' then 'Report fully approved'
         else case p_decision when 'APPROVED' then 'Report approved' when 'REJECTED' then 'Report rejected' else 'Revision requested on your report' end end,
    case when v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED'
           then format('"%s" was approved by %s and is now waiting for the Department Head.', r.title, me.full_name)
         else format('"%s" was %s by %s.%s', r.title, case p_decision when 'APPROVED' then 'approved' when 'REJECTED' then 'rejected' else 'sent back for a revision' end,
                     me.full_name, coalesce(' ' || left(v_comment, 300), '')) end,
    'work_report', r.id);
  -- stage 1 approved: the Department Head(s) of the department now have it to approve
  if v_stage = 'TEAM_LEAD' and p_decision = 'APPROVED' then
    for v_to in select p.id from public.profiles p where p.role = 'DEPARTMENT_HEAD' and private.head_covers(p.id, r.department_id, r.team_id) loop
      perform private.notify(v_to, 'REPORT_PENDING_DEPARTMENT_HEAD', format('Team member report to approve: %s', r.author_name),
        format('"%s" was approved by Team Lead %s and is waiting for your approval.', r.title, me.full_name), 'work_report', r.id);
    end loop;
  end if;
  -- stage 2 decided: the Team Lead is told too
  if v_stage = 'DEPARTMENT_HEAD' and r.team_lead_id is not null then
    perform private.notify(r.team_lead_id,
      case p_decision when 'APPROVED' then 'REPORT_APPROVED' when 'REJECTED' then 'REPORT_REJECTED' else 'REPORT_REVISION_REQUIRED' end,
      case p_decision when 'APPROVED' then 'Team member report fully approved' when 'REJECTED' then 'Team member report rejected' else 'Team member report sent back' end,
      format('"%s" by %s was %s by %s.%s', r.title, r.author_name, case p_decision when 'APPROVED' then 'fully approved' when 'REJECTED' then 'rejected' else 'sent back for a revision' end,
             me.full_name, coalesce(' ' || left(v_comment, 300), '')),
      'work_report', r.id);
  end if;
  perform private.write_audit('WORK_REPORT_' || v_action, 'work_report', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'revision', r.revision, 'stage', v_stage, 'comment', left(v_comment, 300)));
  return private.report_json(r, true);
end $function$;
revoke all on function public.work_report_review(uuid,text,text) from public, anon, authenticated;
grant execute on function public.work_report_review(uuid,text,text) to authenticated;
grant execute on function public.work_report_review(uuid,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_save(p_id uuid, p_title text, p_report_date date, p_period_type text, p_period_start date, p_period_end date, p_content jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.profiles;
  r public.work_reports;
  v_kind text := private.report_kind_of(private.report_level());
  v_title text := btrim(coalesce(p_title, ''));
  v_content jsonb;
  v_today date := private.office_today();
  v_status_label text;
begin
  if v_kind is null then
    raise exception 'FORBIDDEN: Reports are written by team members, team leads and department heads.' using errcode = '42501';
  end if;
  select * into a from public.profiles where id = auth.uid();
  if length(v_title) < 3 or length(v_title) > 200 then
    raise exception 'VALIDATION_ERROR: Enter a report title (3 to 200 characters).' using errcode = 'P0001';
  end if;
  if p_report_date is null then
    raise exception 'VALIDATION_ERROR: Choose the report date.' using errcode = 'P0001';
  end if;
  -- a daily report: the report date (today by default; up to 60 days back, never a future day)
  if p_report_date > v_today + 1 then
    raise exception 'VALIDATION_ERROR: The report date cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_report_date < v_today - 60 then
    raise exception 'VALIDATION_ERROR: Choose a report date within the last 60 days.' using errcode = 'P0001';
  end if;

  if p_id is null then
    -- (20270319000100) one report per person and day, even with two saves at the same moment (a double click, a retried request)
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('work_report:' || a.id::text || ':' || p_report_date::text, 0));
    select * into r from public.work_reports
     where author_id = a.id and report_date = p_report_date and status <> 'REJECTED'
     order by created_at desc limit 1 for update;
    if r.id is not null then
      if r.status = 'DRAFT' then
        -- (20270319000100) the author's own draft for that date (saved earlier, or left by a submission that was refused): continue it
        p_id := r.id;
      elsif r.status = 'REVISION_REQUIRED' then
        raise exception 'CONFLICT: Your report for % was sent back for revision. Open it from My Reports, correct it and resubmit it.',
          to_char(p_report_date, 'DD Mon YYYY') using errcode = 'P0001';
      else
        v_status_label := case r.status when 'APPROVED' then 'it is approved' when 'SUBMITTED' then 'it is waiting for approval'
                                        else 'it was already submitted' end;
        raise exception 'CONFLICT: You already submitted your report for % (%). Open it from My Reports.',
          to_char(p_report_date, 'DD Mon YYYY'), v_status_label using errcode = 'P0001';
      end if;
    end if;
  end if;

  if p_id is null then
    v_content := private.clean_task_report(p_content, null);
    insert into public.work_reports (kind, author_id, author_name, author_designation, department_id, team_id, title, report_date,
                                     period_type, period_start, period_end, content)
    values (v_kind, a.id, a.full_name, nullif(a."position", ''), private.base_department(a.department_id),
            case when v_kind = 'DEPARTMENT_HEAD' then null else a.team_id end,
            v_title, p_report_date, 'DAILY', p_report_date, p_report_date, v_content)
    returning * into r;
    perform private.report_event(r.id, 'CREATED', null, 'DRAFT', null, r.revision);
  else
    select * into r from public.work_reports where id = p_id and author_id = auth.uid() for update;
    if r.id is null then
      raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
    end if;
    if r.status not in ('DRAFT', 'REVISION_REQUIRED') then
      raise exception 'CONFLICT: This report was already submitted and cannot be edited.' using errcode = 'P0001';
    end if;
    if p_report_date <> r.report_date then
      -- (20270319000100) moving a report to another date takes the same lock as a new report on that date
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('work_report:' || a.id::text || ':' || p_report_date::text, 0));
      if private.report_date_taken(a.id, p_report_date, r.id) then
        raise exception 'CONFLICT: You already have a report for this date. Open it from My Reports.' using errcode = 'P0001';
      end if;
    end if;
    v_content := private.clean_task_report(p_content, r.content);
    update public.work_reports
       set title = v_title, report_date = p_report_date, period_type = 'DAILY',
           period_start = p_report_date, period_end = p_report_date, content = v_content, updated_at = now()
     where id = p_id returning * into r;
  end if;
  return private.report_json(r, true);
end $function$;
revoke all on function public.work_report_save(uuid,text,date,text,date,date,jsonb) from public, anon, authenticated;
grant execute on function public.work_report_save(uuid,text,date,text,date,date,jsonb) to authenticated;
grant execute on function public.work_report_save(uuid,text,date,text,date,date,jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_submit(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r public.work_reports;
  v_from text;
  v_action text;
  v_reviewer uuid;
  v_n int := 0;
  v_lead uuid;
  v_lead_name text;
  v_content jsonb;
  v_no_lead boolean := false;
begin
  if private.report_kind_of(private.report_level()) is null then
    raise exception 'FORBIDDEN: Reports are written by team members, team leads and department heads.' using errcode = '42501';
  end if;
  select * into r from public.work_reports where id = p_id and author_id = auth.uid() for update;
  if r.id is null then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  if r.status not in ('DRAFT', 'REVISION_REQUIRED') then
    raise exception 'CONFLICT: This report was already submitted.' using errcode = 'P0001';
  end if;
  -- the task records are checked again now: a task reopened since the draft was saved cannot be sent as completed.
  -- (20270401000100) Assigned tasks are optional: a report with no task is submitted and shown like any other.
  v_content := private.clean_task_report(r.content, r.content);
  perform private.report_word_limits(v_content ->> 'workCompleted', v_content ->> 'pendingWork', v_content ->> 'remarks');
  if private.report_date_taken(r.author_id, r.report_date, r.id) then
    raise exception 'CONFLICT: You already have a report for this date.' using errcode = 'P0001';
  end if;
  if r.kind = 'MEMBER' then
    v_lead := private.direct_lead_of(r.author_id);
    v_n := case when v_lead is null then 0 else 1 end;
    -- (20270401000100) a member with no Team Lead reports straight to the Department Head(s) of the department
    if v_lead is null then
      select count(*) into v_n from private.report_heads_of(r.department_id, r.team_id);
      v_no_lead := v_n > 0;
    end if;
  else
    select count(*) into v_n from private.report_reviewers_of(r);
  end if;
  if v_n = 0 then
    raise exception 'CONFLICT: %', case r.kind
      when 'MEMBER' then 'No Team Lead or Department Head is set for you yet. Ask HR or your Department Head to assign one, then submit again.'
      when 'TEAM_LEAD' then 'No Department Head is set for your department yet. Ask the Super Admin or HR.'
      else 'No active Operations Head is assigned to your department and function yet. Ask the Super Admin to assign one under Operations Heads.' end using errcode = 'P0001';
  end if;
  if r.kind = 'MEMBER' and v_lead is not null then
    select p.full_name into v_lead_name from public.profiles p where p.id = v_lead;
  end if;
  v_from := r.status;
  v_action := case when v_from = 'REVISION_REQUIRED' then 'RESUBMITTED' else 'SUBMITTED' end;
  update public.work_reports
     set status = case when v_no_lead then 'PENDING_DEPARTMENT_HEAD' else 'SUBMITTED' end,  -- (20270401000100)
         submitted_at = now(), updated_at = now(), content = v_content,
         revision = case when v_from = 'REVISION_REQUIRED' then revision + 1 else revision end,
         reviewed_by = null, reviewed_by_name = null, reviewed_at = null, review_comment = null,
         team_lead_id = case when kind = 'MEMBER' then v_lead else team_lead_id end,
         team_lead_name = case when kind = 'MEMBER' then v_lead_name else team_lead_name end,
         tl_status = case when kind = 'MEMBER' and not v_no_lead then 'PENDING' end, tl_reviewer_id = null, tl_reviewer_name = null, tl_reviewed_at = null, tl_comment = null,
         dh_status = case when kind = 'TEAM_LEAD' or v_no_lead then 'PENDING' end, dh_reviewer_id = null, dh_reviewer_name = null, dh_reviewed_at = null, dh_comment = null,
         decision_stage = null
   where id = p_id returning * into r;
  perform private.report_event_stage(r.id, v_action, v_from, r.status, null, r.revision, null);
  update public.work_report_events set content = v_content
   where id = (select max(e.id) from public.work_report_events e where e.report_id = r.id);
  -- the reviewer: asked to review (optional; it never decides who can see the report)
  for v_reviewer in
    select q.x from (select v_lead as x where r.kind = 'MEMBER' and v_lead is not null
                     union select y from private.report_heads_of(r.department_id, r.team_id) y where v_no_lead
                     union select y from private.report_reviewers_of(r) y where r.kind <> 'MEMBER') q loop
    perform private.notify(v_reviewer, case when v_action = 'RESUBMITTED' then 'REPORT_RESUBMITTED' else 'REPORT_SUBMITTED' end,
      format('%s: %s', case when v_action = 'RESUBMITTED' then 'Daily report resubmitted' else 'New daily report' end, r.author_name),
      format('"%s" (%s) was submitted and is visible to you now.', r.title, to_char(r.report_date, 'DD Mon YYYY')),
      'work_report', r.id);
  end loop;
  -- (20270401000100) every other higher authority of the hierarchy (Department Head(s), Operations Head) sees it at once and is told, once each
  for v_reviewer in
    select u from private.report_audience(r) u
     where u is distinct from r.author_id
       and u is distinct from v_lead
       and not (v_no_lead and u in (select private.report_heads_of(r.department_id, r.team_id)))
       and not (r.kind <> 'MEMBER' and u in (select private.report_reviewers_of(r))) loop
    perform private.notify(v_reviewer, 'DAILY_REPORT_SUBMITTED',
      format('Daily report %s: %s', case when v_action = 'RESUBMITTED' then 'resubmitted' else 'submitted' end, r.author_name),
      format('%s%s submitted the daily report for %s. It is visible to you now; no approval is needed.', r.author_name,
             coalesce(' (' || r.author_designation || ')', ''), to_char(r.report_date, 'DD Mon YYYY')),
      'work_report', r.id);
  end loop;
  perform private.write_audit('WORK_REPORT_' || v_action, 'work_report', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'revision', r.revision, 'withoutTeamLead', v_no_lead));
  return private.report_json(r, true);
end $function$;
revoke all on function public.work_report_submit(uuid) from public, anon, authenticated;
grant execute on function public.work_report_submit(uuid) to authenticated;
grant execute on function public.work_report_submit(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.work_report_weekly_review(p_package uuid, p_decision text, p_comment text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  pk public.work_report_packages;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_to uuid;
  v_dept_name text;
begin
  if private.report_level() <> 'OPERATIONS_HEAD' then
    raise exception 'FORBIDDEN: Only the Operations Head decides on the weekly department report.' using errcode = '42501';
  end if;
  if p_decision not in ('APPROVED', 'REVISION_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Choose approve or request a revision.' using errcode = 'P0001';
  end if;
  if p_decision = 'REVISION_REQUIRED' and (v_comment is null or length(v_comment) < 3) then
    raise exception 'VALIDATION_ERROR: Write a comment so the Department Head knows what to correct.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_comment, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the comment under 2000 characters.' using errcode = 'P0001';
  end if;
  select * into pk from public.work_report_packages where id = p_package for update;
  -- another function's or department's week is "not found" (it is not this Operations Head's to see)
  if pk.id is null or auth.uid() not in (select private.weekly_reviewer_ids(pk.department_id, pk.division)) then
    raise exception 'NOT_FOUND: Weekly report not found.' using errcode = 'P0001';
  end if;
  if pk.status <> 'PENDING_OPERATIONS_HEAD' then
    raise exception 'CONFLICT: This weekly report is not waiting for a decision.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = auth.uid();
  select d.name || coalesce(' ' || private.function_label(pk.division), '') into v_dept_name from public.departments d where d.id = pk.department_id;
  if p_decision = 'APPROVED' then
    -- approved: the statistics are taken again now, so HR reviews what the Operations Head approved
    update public.work_report_packages
       set status = 'SENT_TO_HR', oh_reviewer_id = me.id, oh_reviewer_name = me.full_name, oh_reviewed_at = now(), oh_comment = v_comment,
           sent_to_hr_at = now(), stats = private.report_scope_stats(pk.department_id, null, pk.period_start, pk.period_end, pk.division), updated_at = now()
     where id = pk.id returning * into pk;
    perform private.package_event(pk.id, 'APPROVED', 'PENDING_OPERATIONS_HEAD', 'SENT_TO_HR', v_comment, pk.revision);
    for v_to in select * from private.hr_reviewer_ids() loop
      perform private.notify(v_to, 'REPORT_WEEKLY_SENT_TO_HR', format('Weekly report ready for performance review: %s', v_dept_name),
        format('The Operations Head approved the weekly report for %s to %s. Review each Team Lead and Team Member.', to_char(pk.period_start, 'DD Mon'), to_char(pk.period_end, 'DD Mon YYYY')),
        'work_report_package', pk.id);
    end loop;
  else
    update public.work_report_packages
       set status = 'REVISION_REQUIRED', oh_reviewer_id = me.id, oh_reviewer_name = me.full_name, oh_reviewed_at = now(), oh_comment = v_comment, updated_at = now()
     where id = pk.id returning * into pk;
    perform private.package_event(pk.id, 'REVISION_REQUESTED', 'PENDING_OPERATIONS_HEAD', 'REVISION_REQUIRED', v_comment, pk.revision);
  end if;
  -- the Department Head(s) who prepare this week
  for v_to in select * from private.weekly_scope_heads(pk.department_id, pk.division) loop
    perform private.notify(v_to, case p_decision when 'APPROVED' then 'REPORT_WEEKLY_APPROVED' else 'REPORT_WEEKLY_REVISION' end,
      case p_decision when 'APPROVED' then 'Weekly department report approved' else 'Revision requested on the weekly report' end,
      format('The Operations Head %s the weekly report for %s to %s.%s', case p_decision when 'APPROVED' then 'approved' else 'sent back' end,
             to_char(pk.period_start, 'DD Mon'), to_char(pk.period_end, 'DD Mon YYYY'), coalesce(' ' || left(v_comment, 300), '')),
      'work_report_package', pk.id);
  end loop;
  perform private.write_audit('WORK_REPORT_PACKAGE_' || p_decision, 'department', pk.department_id, pk.department_id, null,
    jsonb_build_object('from', pk.period_start, 'to', pk.period_end, 'revision', pk.revision, 'function', pk.division, 'comment', left(v_comment, 300)));
  return private.package_json(pk);
end $function$;
revoke all on function public.work_report_weekly_review(uuid,text,text) from public, anon, authenticated;
grant execute on function public.work_report_weekly_review(uuid,text,text) to authenticated;
grant execute on function public.work_report_weekly_review(uuid,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_context()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_level text := private.report_level();
  v_kind text := private.report_kind_of(private.report_level());
  me public.profiles;
  v_pending int := 0;
  v_member_pending int := 0;
  v_revision int := 0;
  v_weekly int := 0;
  v_to jsonb := '[]'::jsonb;
  v_visible jsonb := '[]'::jsonb;
  v_dept uuid;
begin
  if v_level is null then
    raise exception 'FORBIDDEN: Reports are not available for this account.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  v_dept := private.base_department(me.department_id);
  if v_kind is not null then
    select count(*) into v_revision from public.work_reports x where x.author_id = me.id and x.status = 'REVISION_REQUIRED';
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb) into v_to
      from public.profiles p
     where (v_kind = 'MEMBER' and p.id = private.direct_lead_of(me.id))
        -- (20270401000100) a member with no Team Lead: the Department Head(s), to whom work_report_submit sends the report
        or (v_kind = 'MEMBER' and private.direct_lead_of(me.id) is null and p.id in (select private.report_heads_of(v_dept, me.team_id)))
        or p.id in (select private.report_reviewer_ids(v_kind, v_dept, me.team_id) where v_kind not in ('DEPARTMENT_HEAD', 'MEMBER'))
        or p.id in (select private.head_report_reviewer_ids(a.department_id, a.head_division) from private.assigner_department(null) a where v_kind = 'DEPARTMENT_HEAD');
    -- (20270401000100) everyone a submitted report becomes visible to at once: Team Lead, Department Head(s), Operations Head
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', v.role) order by v.ord, p.full_name), '[]'::jsonb) into v_visible
      from (select private.direct_lead_of(me.id) as id, 'TEAM_LEAD' as role, 1 as ord where v_kind = 'MEMBER'
            union select h, 'DEPARTMENT_HEAD', 2 from private.report_heads_of(v_dept, me.team_id) h where v_kind in ('MEMBER', 'TEAM_LEAD')
            union select o, 'OPERATIONS_HEAD', 3 from private.head_report_reviewer_ids(v_dept,
                    case when v_kind = 'DEPARTMENT_HEAD' then private.scope_division_in(me.id, v_dept)
                         else (select nullif(t.division::text, 'GENERAL') from public.teams t where t.id = me.team_id) end) o
             where v_kind is not null) v
      join public.profiles p on p.id = v.id and p.id <> me.id;
  end if;
  if v_level = 'TEAM_LEAD' then
    select count(*) into v_pending from public.work_reports x where x.kind = 'MEMBER' and x.team_id = me.team_id and x.status in ('SUBMITTED', 'UNDER_REVIEW');
  elsif v_level = 'DEPARTMENT_HEAD' then
    select count(*) into v_pending from public.work_reports x where x.kind = 'TEAM_LEAD' and x.department_id = v_dept
       and x.status in ('SUBMITTED', 'UNDER_REVIEW') and private.head_covers(me.id, x.department_id, x.team_id);
    select count(*) into v_member_pending from public.work_reports x where x.kind = 'MEMBER' and x.department_id = v_dept
       and x.status = 'PENDING_DEPARTMENT_HEAD' and (x.tl_status = 'APPROVED' or private.report_member_without_lead(x))
       and private.head_covers(me.id, x.department_id, x.team_id);
    select count(*) into v_weekly from public.work_report_packages k where k.status = 'REVISION_REQUIRED' and me.id in (select private.weekly_scope_heads(k.department_id, k.division));
  elsif v_level in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    select count(*) into v_pending from public.work_reports x where x.kind = 'DEPARTMENT_HEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')
       and (v_level = 'SUPER_ADMIN' or me.id in (select private.report_oh_ids(x)));
    select count(*) into v_weekly from public.work_report_packages k where k.status = 'PENDING_OPERATIONS_HEAD'
       and (v_level = 'SUPER_ADMIN' or me.id in (select private.weekly_reviewer_ids(k.department_id, k.division)));
  end if;
  return jsonb_build_object('level', v_level, 'canWrite', v_kind is not null, 'reportsTo', v_to, 'visibleTo', v_visible,
    'pendingReview', v_pending + v_member_pending, 'pendingLeadReports', v_pending, 'pendingMemberApprovals', v_member_pending,
    'weeklyPending', v_weekly, 'needsRevision', v_revision, 'badge', v_pending + v_member_pending + v_revision + v_weekly,
    'team', (select t.name from public.teams t where t.id = me.team_id), 'name', me.full_name);
end $function$;
revoke all on function public.work_reports_context() from public, anon, authenticated;
grant execute on function public.work_reports_context() to authenticated;
grant execute on function public.work_reports_context() to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_daily_summary(p_date date DEFAULT NULL::date, p_department uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_level text := private.report_level();
  v_day date := coalesce(p_date, private.office_today());
  v_dept uuid;
  v_head uuid;
  v_stats jsonb;
begin
  if v_level not in ('DEPARTMENT_HEAD', 'OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: The daily department summary is for Department Heads.' using errcode = '42501';
  end if;
  if v_day > private.office_today() + 1 or v_day < private.office_today() - 400 then
    raise exception 'VALIDATION_ERROR: Choose a valid date.' using errcode = 'P0001';
  end if;
  if v_level = 'DEPARTMENT_HEAD' then
    select private.base_department(p.department_id) into v_dept from public.profiles p where p.id = auth.uid();
    if p_department is not null and p_department <> v_dept then
      raise exception 'FORBIDDEN: You can only open your own department.' using errcode = '42501';
    end if;
    v_head := auth.uid();
  else
    v_dept := p_department;
    if v_dept is null or v_dept not in (select private.report_scope_departments()) then
      raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0001';
    end if;
  end if;
  v_stats := private.report_scope_stats(v_dept, v_head, v_day, v_day);
  return jsonb_build_object('date', v_day, 'departmentId', v_dept, 'department', (select d.name from public.departments d where d.id = v_dept))
         || v_stats;
end $function$;
revoke all on function public.work_reports_daily_summary(date,uuid) from public, anon, authenticated;
grant execute on function public.work_reports_daily_summary(date,uuid) to authenticated;
grant execute on function public.work_reports_daily_summary(date,uuid) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_department(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  v_dept uuid;
  v_boxes jsonb;
  pk public.work_report_packages;
begin
  if private.report_level() <> 'DEPARTMENT_HEAD' then
    raise exception 'FORBIDDEN: This is the Department Head''s department report box.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'VALIDATION_ERROR: Choose a valid reporting period.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = auth.uid();
  v_dept := private.base_department(me.department_id);
  select coalesce(jsonb_agg(private.team_lead_box(l, p_from, p_to) order by l.full_name), '[]'::jsonb) into v_boxes
    from public.profiles l
   where l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and private.base_department(l.department_id) = v_dept and private.head_covers(me.id, v_dept, l.team_id);
  select * into pk from public.work_report_packages where department_id = v_dept and period_start = p_from and period_end = p_to;
  return jsonb_build_object(
    'departmentId', v_dept, 'department', (select d.name from public.departments d where d.id = v_dept), 'departmentHead', me.full_name,
    'periodStart', p_from, 'periodEnd', p_to, 'teams', v_boxes, 'package', private.package_json(pk),
    'myReports', coalesce((select jsonb_agg(private.report_json(r) order by r.period_end desc)
                             from public.work_reports r where r.author_id = me.id and r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to), '[]'::jsonb));
end $function$;
revoke all on function public.work_reports_department(date,date) from public, anon, authenticated;
grant execute on function public.work_reports_department(date,date) to authenticated;
grant execute on function public.work_reports_department(date,date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_inbox(p_status text DEFAULT NULL::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_author uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_level text := private.report_level();
  v_team uuid := private.my_team_id();
  v_dept uuid := (select private.base_department(p.department_id) from public.profiles p where p.id = auth.uid());
  v_items jsonb;
  v_counts jsonb;
begin
  if v_level not in ('TEAM_LEAD', 'DEPARTMENT_HEAD', 'OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only people who review reports can open this list.' using errcode = '42501';
  end if;
  with inbox as (
    select r.* from public.work_reports r
     where r.status <> 'DRAFT'
       and (p_from is null or r.period_end >= p_from) and (p_to is null or r.period_start <= p_to)
       and (p_author is null or r.author_id = p_author)
       and (   (v_level = 'TEAM_LEAD' and r.kind = 'MEMBER' and private.report_lead_of(r) is not distinct from auth.uid())
            or (v_level = 'DEPARTMENT_HEAD' and r.kind = 'TEAM_LEAD' and r.department_id = v_dept and private.head_covers(auth.uid(), r.department_id, r.team_id))
            or (v_level = 'OPERATIONS_HEAD' and r.kind = 'DEPARTMENT_HEAD' and r.department_id in (select private.report_scope_departments()))
            or (v_level = 'SUPER_ADMIN' and r.kind <> 'MEMBER'))
  )
  select
    (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (select i.status, count(*) n from inbox i group by i.status) s),
    (select coalesce(jsonb_agg(private.report_json(x) order by (x.status in ('SUBMITTED', 'UNDER_REVIEW')) desc, x.submitted_at desc), '[]'::jsonb)
       from (select i.* from inbox i
              where p_status is null or i.status = p_status or (p_status = 'PENDING' and i.status in ('SUBMITTED', 'UNDER_REVIEW'))
              order by i.submitted_at desc limit 300) x)
    into v_counts, v_items;
  return jsonb_build_object('items', v_items, 'counts', v_counts);
end $function$;
revoke all on function public.work_reports_inbox(text,date,date,uuid) from public, anon, authenticated;
grant execute on function public.work_reports_inbox(text,date,date,uuid) to authenticated;
grant execute on function public.work_reports_inbox(text,date,date,uuid) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_member_approvals(p_status text DEFAULT NULL::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dept uuid;
  v_items jsonb;
  v_counts jsonb;
begin
  if private.report_level() <> 'DEPARTMENT_HEAD' then
    raise exception 'FORBIDDEN: Only a Department Head approves Team Member reports at this stage.' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('PENDING', 'APPROVED', 'REJECTED', 'REVISION_REQUIRED', 'ALL') then
    raise exception 'VALIDATION_ERROR: Choose a valid status.' using errcode = 'P0001';
  end if;
  select private.base_department(p.department_id) into v_dept from public.profiles p where p.id = auth.uid();
  with scope as (
    select r.* from public.work_reports r
     where r.kind = 'MEMBER' and r.tl_status = 'APPROVED' and r.status <> 'DRAFT' and r.department_id = v_dept
       and private.head_covers(auth.uid(), r.department_id, r.team_id)
       and (p_from is null or r.period_end >= p_from) and (p_to is null or r.period_start <= p_to)
  )
  select
    (select coalesce(jsonb_object_agg(s.status, s.n), '{}'::jsonb) from (select i.status, count(*) n from scope i group by i.status) s),
    (select coalesce(jsonb_agg(private.report_json(x, true) order by (x.status = 'PENDING_DEPARTMENT_HEAD') desc, x.tl_reviewed_at desc nulls last, x.id), '[]'::jsonb)
       from (select i.* from scope i
              where p_status is null or p_status = 'ALL' or i.status = p_status or (p_status = 'PENDING' and i.status = 'PENDING_DEPARTMENT_HEAD')
              order by i.tl_reviewed_at desc nulls last limit 300) x)
    into v_counts, v_items;
  return jsonb_build_object('items', v_items, 'counts', v_counts);
end $function$;
revoke all on function public.work_reports_member_approvals(text,date,date) from public, anon, authenticated;
grant execute on function public.work_reports_member_approvals(text,date,date) to authenticated;
grant execute on function public.work_reports_member_approvals(text,date,date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_mine(p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(private.report_json(r) order by r.updated_at desc), '[]'::jsonb)
    from (select * from public.work_reports where author_id = auth.uid() and (p_status is null or status = p_status) order by updated_at desc limit 300) r
$function$;
revoke all on function public.work_reports_mine(text) from public, anon, authenticated;
grant execute on function public.work_reports_mine(text) to authenticated;
grant execute on function public.work_reports_mine(text) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_my_tasks()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.report_kind_of(private.report_level()) is null then
    raise exception 'FORBIDDEN: Task lists for reports are for team members, team leads and department heads.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'priority', t.priority, 'dueDate', t.due_date,
                                        'progress', t.progress, 'completedAt', t.completed_at, 'assignedAt', t.created_at)
                     order by (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
      from (select * from public.work_tasks w
             where w.assignee_id = auth.uid() and (w.status <> 'COMPLETED' or w.completed_at >= now() - interval '60 days')
             order by w.created_at desc limit 200) t), '[]'::jsonb);
end $function$;
revoke all on function public.work_reports_my_tasks() from public, anon, authenticated;
grant execute on function public.work_reports_my_tasks() to authenticated;
grant execute on function public.work_reports_my_tasks() to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_operations(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rows jsonb;
  v_me uuid := auth.uid();
begin
  if private.report_level() not in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Operations Heads can open the company reports.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'VALIDATION_ERROR: Choose a valid reporting period.' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(row_obj order by row_obj ->> 'name'), '[]'::jsonb) into v_rows from (
    select jsonb_build_object(
      'id', d.id, 'name', d.name, 'slug', d.slug, 'function', s.dv,
      'departmentHeads', (select coalesce(jsonb_agg(h.full_name order by h.full_name), '[]'::jsonb) from public.profiles h
                           where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE' and private.base_department(h.department_id) = d.id
                             and (s.dv is null or h.head_division is null or h.head_division = s.dv)),
      'teamLeads', (select count(*) from public.profiles p where p.role = 'TEAM_HEAD' and p.status = 'ACTIVE' and private.base_department(p.department_id) = d.id and private.team_in_division(p.team_id, s.dv)),
      'teamMembers', (select count(*) from public.profiles p where p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and private.base_department(p.department_id) = d.id and private.team_in_division(p.team_id, s.dv)),
      'counts', jsonb_build_object(
        'submitted', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to),
        'memberApproved', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'MEMBER' and r.status = 'APPROVED' and r.period_end >= p_from and r.period_start <= p_to),
        'memberPending', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'MEMBER' and r.status in ('SUBMITTED', 'UNDER_REVIEW', 'PENDING_DEPARTMENT_HEAD') and r.period_end >= p_from and r.period_start <= p_to),
        'memberPendingTl', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'MEMBER' and r.status in ('SUBMITTED', 'UNDER_REVIEW') and r.period_end >= p_from and r.period_start <= p_to),
        'memberPendingDh', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'MEMBER' and r.status = 'PENDING_DEPARTMENT_HEAD' and r.period_end >= p_from and r.period_start <= p_to),
        'memberRevision', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'MEMBER' and r.status = 'REVISION_REQUIRED' and r.period_end >= p_from and r.period_start <= p_to),
        'memberRejected', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'MEMBER' and r.status = 'REJECTED' and r.period_end >= p_from and r.period_start <= p_to),
        'teamLeadReports', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'TEAM_LEAD' and r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to),
        'headReports', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'DEPARTMENT_HEAD' and r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to),
        'headPending', (select count(*) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'DEPARTMENT_HEAD' and r.status in ('SUBMITTED', 'UNDER_REVIEW') and r.period_end >= p_from and r.period_start <= p_to)),
      'headReportStatus', (select r.status from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.kind = 'DEPARTMENT_HEAD' and r.status <> 'DRAFT'
                              and r.period_end >= p_from and r.period_start <= p_to order by r.submitted_at desc limit 1),
      'lastSubmittedAt', (select max(r.submitted_at) from public.work_reports r where r.department_id = d.id and private.report_in_division(r, s.dv) and r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to),
      'package', private.package_json(private.weekly_package(d.id, s.dv, p_from, p_to))
    ) as row_obj
    from public.departments d
    cross join lateral (select case when private.report_level() = 'SUPER_ADMIN' then null else private.scope_division_in(v_me, d.id) end as dv) s
   where d.id in (select private.report_scope_departments())
  ) q;
  return jsonb_build_object('periodStart', p_from, 'periodEnd', p_to, 'departments', v_rows);
end $function$;
revoke all on function public.work_reports_operations(date,date) from public, anon, authenticated;
grant execute on function public.work_reports_operations(date,date) to authenticated;
grant execute on function public.work_reports_operations(date,date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_operations_department(p_department uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pk public.work_report_packages;
  v_released boolean;
  v_heads jsonb;
  v_leads jsonb;
  v_div text;
begin
  if private.report_level() not in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Operations Heads can open the company reports.' using errcode = '42501';
  end if;
  if p_department not in (select private.report_scope_departments()) then
    raise exception 'NOT_FOUND: Department not found.' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'VALIDATION_ERROR: Choose a valid reporting period.' using errcode = 'P0001';
  end if;
  v_div := case when private.report_level() = 'SUPER_ADMIN' then null else private.scope_division_in(auth.uid(), p_department) end;
  pk := private.weekly_package(p_department, v_div, p_from, p_to);
  -- the Super Admin always reads; the Operations Head once the Department Head submitted the week
  v_released := (pk.id is not null and pk.status not in ('DRAFT', 'COMPILING')) or private.report_level() = 'SUPER_ADMIN';
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.full_name, 'designation', nullif(h."position", ''),
      'reports', case when v_released then coalesce((select jsonb_agg(private.report_json(r, true) order by r.report_date desc, r.submitted_at desc)
                         from public.work_reports r where r.kind = 'DEPARTMENT_HEAD' and r.author_id = h.id and r.status <> 'DRAFT'
                          and r.report_date between p_from and p_to), '[]'::jsonb) else '[]'::jsonb end) order by h.full_name), '[]'::jsonb) into v_heads
    from public.profiles h
   where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE' and private.base_department(h.department_id) = p_department
     and (v_div is null or h.head_division is null or h.head_division = v_div);
  select coalesce(jsonb_agg(
      case when v_released then private.team_lead_box(l, p_from, p_to, true)
           else private.team_lead_box(l, p_from, p_to, true) || jsonb_build_object('leadReports', '[]'::jsonb, 'memberReports', '[]'::jsonb) end order by l.full_name), '[]'::jsonb) into v_leads
    from public.profiles l
   where l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and private.base_department(l.department_id) = p_department and private.team_in_division(l.team_id, v_div);
  return jsonb_build_object(
    'departmentId', p_department, 'department', (select d.name from public.departments d where d.id = p_department),
    'function', v_div, 'periodStart', p_from, 'periodEnd', p_to, 'package', private.package_json(pk), 'released', v_released,
    'stats', private.report_scope_stats(p_department, null, p_from, p_to, v_div),
    'packages', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'periodType', x.period_type, 'periodStart', x.period_start, 'periodEnd', x.period_end,
                                                              'submittedAt', x.submitted_at, 'status', x.status) order by x.period_end desc, x.submitted_at desc)
                           from (select * from public.work_report_packages k where k.department_id = p_department and k.status not in ('DRAFT', 'COMPILING')
                                    and (v_div is null or k.division is null or k.division = v_div)
                                  order by k.period_end desc, k.submitted_at desc limit 10) x), '[]'::jsonb),
    'departmentHeads', v_heads, 'teamLeads', v_leads);
end $function$;
revoke all on function public.work_reports_operations_department(uuid,date,date) from public, anon, authenticated;
grant execute on function public.work_reports_operations_department(uuid,date,date) to authenticated;
grant execute on function public.work_reports_operations_department(uuid,date,date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_previous(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_me uuid := auth.uid();
  v_q text := private.like_pattern(p_search);
  v_total integer;
  v_items jsonb;
  v_page integer := coalesce(p_page, 1);
  v_size integer := coalesce(p_page_size, 10);
begin
  if v_me is null then raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501'; end if;
  perform private.prev_check_filters(p_from, p_to, p_status, p_search, p_page, p_page_size);
  with mine as (
    select r.* from public.work_reports r
     where r.author_id = v_me and r.status <> 'DRAFT'
       and (p_from is null or r.report_date >= p_from) and (p_to is null or r.report_date <= p_to)
       and private.prev_status_matches(private.work_report_final(r), p_status)
       and (v_q is null or r.title ilike v_q or coalesce(r.content ->> 'workCompleted', '') ilike v_q
            or coalesce(r.content ->> 'pendingWork', '') ilike v_q or coalesce(r.content ->> 'remarks', '') ilike v_q
            or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then r.content -> 'assignedTasks' else '[]'::jsonb end) t
                        where t ->> 'title' ilike v_q))
  ), paged as (
    select * from mine order by report_date desc, coalesce(submitted_at, created_at) desc, id
     limit v_size offset (v_page - 1) * v_size
  )
  select (select count(*) from mine),
         coalesce((select jsonb_agg(private.work_report_prev_row(pg::public.work_reports) order by pg.report_date desc, coalesce(pg.submitted_at, pg.created_at) desc, pg.id) from paged pg), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size, 'source', 'WORK_REPORT');
end $function$;
revoke all on function public.work_reports_previous(date,date,text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.work_reports_previous(date,date,text,text,integer,integer) to authenticated;
grant execute on function public.work_reports_previous(date,date,text,text,integer,integer) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_team_box(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  v_members jsonb;
begin
  if private.report_level() <> 'TEAM_LEAD' then
    raise exception 'FORBIDDEN: This is the Team Lead''s team report box.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  select coalesce(jsonb_agg(m order by m ->> 'name'), '[]'::jsonb) into v_members from (
    select jsonb_build_object('id', p.id, 'name', p.full_name, 'designation', nullif(p."position", ''),
      'counts', private.member_report_counts_for_lead(me.id, p.id, p_from, p_to),
      'reports', coalesce((select jsonb_agg(private.report_json(r) order by r.period_end desc, r.submitted_at desc)
                             from public.work_reports r where r.author_id = p.id and r.kind = 'MEMBER' and private.report_lead_of(r) is not distinct from me.id and r.status <> 'DRAFT'
                              and r.period_end >= p_from and r.period_start <= p_to), '[]'::jsonb)) as m
      from public.profiles p where p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and private.direct_lead_of(p.id) = me.id
  ) q;
  return jsonb_build_object(
    'teamId', me.team_id, 'team', (select t.name from public.teams t where t.id = me.team_id), 'teamLead', me.full_name,
    'periodStart', p_from, 'periodEnd', p_to,
    'totalMembers', jsonb_array_length(v_members), 'counts', private.member_report_counts_for_lead(me.id, null, p_from, p_to), 'members', v_members,
    'myReports', coalesce((select jsonb_agg(private.report_json(r) order by r.period_end desc)
                            from public.work_reports r where r.author_id = auth.uid() and r.status <> 'DRAFT' and r.period_end >= p_from and r.period_start <= p_to), '[]'::jsonb));
end $function$;
revoke all on function public.work_reports_team_box(date,date) from public, anon, authenticated;
grant execute on function public.work_reports_team_box(date,date) to authenticated;
grant execute on function public.work_reports_team_box(date,date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_weekly(p_week_start date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.work_reports_weekly(p_week_start, null::text)
$function$;
revoke all on function public.work_reports_weekly(date) from public, anon, authenticated;
grant execute on function public.work_reports_weekly(date) to authenticated;
grant execute on function public.work_reports_weekly(date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_weekly(p_week_start date, p_division text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me public.profiles;
  v_dept uuid;
  v_div text;
  v_head_div text;
  pk public.work_report_packages;
  v_to date := p_week_start + 6;
  v_days jsonb;
begin
  if private.report_level() <> 'DEPARTMENT_HEAD' then
    raise exception 'FORBIDDEN: Only a Department Head prepares the weekly department report.' using errcode = '42501';
  end if;
  perform private.week_check(p_week_start);
  select * into me from public.profiles where id = auth.uid();
  select s.department_id, s.division into v_dept, v_div from private.my_weekly_scope(p_division) s;
  select a.head_division into v_head_div from private.assigner_department(null) a;
  pk := private.weekly_package(v_dept, v_div, p_week_start, v_to);
  select coalesce(jsonb_agg(jsonb_build_object('date', d.d, 'workingDay', d.working,
           'stats', case when d.d <= private.office_today() then private.report_scope_stats(v_dept, null, d.d, d.d, v_div) end) order by d.d), '[]'::jsonb) into v_days
    from (select g::date as d, exists (select 1 from public.report_settings s where s.working_days @> array[extract(isodow from g)::integer]) as working
            from generate_series(p_week_start, v_to, interval '1 day') g) d;
  return jsonb_build_object(
    'departmentId', v_dept, 'department', (select d.name from public.departments d where d.id = v_dept), 'departmentHead', me.full_name,
    'function', coalesce(v_div, 'ALL'),
    -- the weekly reports this head sends for the department (a head of both functions in a department with separate Operations Heads: two)
    'functions', (select coalesce(jsonb_agg(coalesce(o.division, 'ALL') order by case when o.division is null then 0 when o.division = 'SALES' then 1 else 2 end), '[]'::jsonb)
                    from private.weekly_scope_options(v_dept, v_head_div) o),
    'reviewers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb)
                    from public.profiles p where p.id in (select private.weekly_reviewer_ids(v_dept, v_div))),
    'routingIssue', private.weekly_routing_issue(v_dept, v_div),
    'weekStart', p_week_start, 'weekEnd', v_to,
    'package', private.package_json(pk),
    'stats', private.report_scope_stats(v_dept, null, p_week_start, v_to, v_div),
    'days', v_days,
    'canEdit', pk.id is null or pk.status in ('DRAFT', 'COMPILING', 'REVISION_REQUIRED'),
    'weeks', coalesce((select jsonb_agg(jsonb_build_object('weekStart', k.period_start, 'status', k.status) order by k.period_start desc)
                         from (select * from public.work_report_packages x where x.department_id = v_dept
                                 and (x.division is not distinct from v_div or x.division is null) order by x.period_start desc limit 12) k), '[]'::jsonb));
end $function$;
revoke all on function public.work_reports_weekly(date,text) from public, anon, authenticated;
grant execute on function public.work_reports_weekly(date,text) to authenticated;
grant execute on function public.work_reports_weekly(date,text) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_weekly_board(p_week_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_to date := p_week_start + 6;
  v_sa boolean := private.report_level() = 'SUPER_ADMIN';
  v_rows jsonb;
begin
  if private.report_level() not in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Operations Heads can open the weekly department reports.' using errcode = '42501';
  end if;
  perform private.week_check(p_week_start);
  select coalesce(jsonb_agg(row_obj order by row_obj ->> 'name', row_obj ->> 'function'), '[]'::jsonb) into v_rows from (
    select jsonb_build_object(
      'id', d.id, 'name', d.name, 'slug', d.slug, 'function', coalesce(sc.division, 'ALL'),
      'key', d.id::text || ':' || coalesce(sc.division, 'ALL'),
      'departmentHeads', (select coalesce(jsonb_agg(h.full_name order by h.full_name), '[]'::jsonb) from public.profiles h
                           where h.id in (select private.weekly_scope_heads(d.id, sc.division))),
      'reviewers', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p
                     where p.id in (select private.weekly_reviewer_ids(d.id, sc.division))),
      'routingIssue', case when v_sa then private.weekly_routing_issue(d.id, sc.division) end,
      'stats', private.report_scope_stats(d.id, null, p_week_start, v_to, sc.division),
      'package', private.package_json(private.weekly_package(d.id, sc.division, p_week_start, v_to))) as row_obj
      from (select distinct x.department_id, x.division from private.weekly_scopes() x
            union
            -- a week already sent for a scope no head holds any more stays visible
            select k.department_id, k.division from public.work_report_packages k where k.period_start = p_week_start and k.period_end = v_to) sc
      join public.departments d on d.id = sc.department_id
     where v_sa or auth.uid() in (select private.weekly_reviewer_ids(d.id, sc.division))
  ) q;
  return jsonb_build_object('weekStart', p_week_start, 'weekEnd', v_to, 'departments', v_rows,
    'pendingApprovals', (select count(*) from public.work_report_packages k where k.status = 'PENDING_OPERATIONS_HEAD'
                          and (v_sa or auth.uid() in (select private.weekly_reviewer_ids(k.department_id, k.division)))));
end $function$;
revoke all on function public.work_reports_weekly_board(date) from public, anon, authenticated;
grant execute on function public.work_reports_weekly_board(date) to authenticated;
grant execute on function public.work_reports_weekly_board(date) to service_role;

CREATE OR REPLACE FUNCTION public.work_reports_weekly_pending()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sa boolean := private.report_level() = 'SUPER_ADMIN';
begin
  if private.report_level() not in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Operations Heads can open the weekly department reports.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('departmentId', d.id, 'department', d.name, 'function', coalesce(k.division, 'ALL'), 'package', private.package_json(k))
                     order by k.period_end desc, d.name, k.division)
      from public.work_report_packages k join public.departments d on d.id = k.department_id
     where k.status = 'PENDING_OPERATIONS_HEAD'
       and (v_sa or auth.uid() in (select private.weekly_reviewer_ids(k.department_id, k.division)))), '[]'::jsonb);
end $function$;
revoke all on function public.work_reports_weekly_pending() from public, anon, authenticated;
grant execute on function public.work_reports_weekly_pending() to authenticated;
grant execute on function public.work_reports_weekly_pending() to service_role;

set local check_function_bodies = on;

-- 5. Triggers
drop trigger if exists ai_studio_daily_reports_first_submitted on public.ai_studio_daily_reports;
CREATE TRIGGER ai_studio_daily_reports_first_submitted BEFORE INSERT OR UPDATE OF status, submitted_at ON public.ai_studio_daily_reports FOR EACH ROW EXECUTE FUNCTION private.tg_report_first_submitted();
drop trigger if exists work_report_packages_clear_daily_flag on public.work_report_packages;
CREATE TRIGGER work_report_packages_clear_daily_flag BEFORE UPDATE OF status ON public.work_report_packages FOR EACH ROW EXECUTE FUNCTION private.tg_package_clear_daily_flag();
drop trigger if exists work_report_packages_not_ai_studio on public.work_report_packages;
CREATE TRIGGER work_report_packages_not_ai_studio BEFORE INSERT OR UPDATE OF status ON public.work_report_packages FOR EACH ROW EXECUTE FUNCTION private.tg_reports_not_ai_studio();
drop trigger if exists work_report_packages_signal on public.work_report_packages;
CREATE TRIGGER work_report_packages_signal AFTER INSERT OR UPDATE ON public.work_report_packages FOR EACH ROW EXECUTE FUNCTION private.tg_work_report_package_signal();
drop trigger if exists work_reports_first_submitted on public.work_reports;
CREATE TRIGGER work_reports_first_submitted BEFORE INSERT OR UPDATE OF status, submitted_at ON public.work_reports FOR EACH ROW EXECUTE FUNCTION private.tg_report_first_submitted();
drop trigger if exists work_reports_not_ai_studio on public.work_reports;
CREATE TRIGGER work_reports_not_ai_studio BEFORE INSERT OR UPDATE OF status ON public.work_reports FOR EACH ROW EXECUTE FUNCTION private.tg_reports_not_ai_studio();
drop trigger if exists work_reports_signal on public.work_reports;
CREATE TRIGGER work_reports_signal AFTER INSERT OR UPDATE OF status ON public.work_reports FOR EACH ROW EXECUTE FUNCTION private.tg_work_report_signal();

-- 6. Row level security (always on), policies and grants: as on main. Nothing is granted to anon.
alter table public.work_reports enable row level security;
revoke all on public.work_reports from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.work_reports to service_role;
alter table public.work_report_events enable row level security;
revoke all on public.work_report_events from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.work_report_events to service_role;
grant select, update, usage on sequence public.work_report_events_id_seq to authenticated;
grant select, update, usage on sequence public.work_report_events_id_seq to service_role;
alter table public.work_report_packages enable row level security;
revoke all on public.work_report_packages from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.work_report_packages to service_role;
alter table public.work_report_package_events enable row level security;
revoke all on public.work_report_package_events from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.work_report_package_events to service_role;
grant select, update, usage on sequence public.work_report_package_events_id_seq to authenticated;
grant select, update, usage on sequence public.work_report_package_events_id_seq to service_role;
alter table public.work_report_signals enable row level security;
drop policy if exists work_report_signals_select on public.work_report_signals;
create policy work_report_signals_select on public.work_report_signals as permissive for select to authenticated using ((recipient_id = ( SELECT private.my_id() AS my_id)));
revoke all on public.work_report_signals from public, anon, authenticated;
grant select on public.work_report_signals to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.work_report_signals to service_role;
grant select, update, usage on sequence public.work_report_signals_id_seq to authenticated;
grant select, update, usage on sequence public.work_report_signals_id_seq to service_role;
alter table public.daily_report_revisions enable row level security;
revoke all on public.daily_report_revisions from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.daily_report_revisions to service_role;
grant select, update, usage on sequence public.daily_report_revisions_id_seq to authenticated;
grant select, update, usage on sequence public.daily_report_revisions_id_seq to service_role;
alter table public.report_settings enable row level security;
revoke all on public.report_settings from public, anon, authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.report_settings to service_role;

commit;

-- 7. Make the API see the new functions at once (PostgREST schema cache).
notify pgrst, 'reload schema';

-- =============================================================================
-- Daily Report: Previous Reports (docs/DAILY_REPORT_PREVIOUS_REPORTS.md). Run after 20270325000100.
-- Safe to run twice; no temp tables; nothing is deleted; no column changes meaning; the existing submit / approve functions are not changed.
--
-- Every employee can list, preview, edit and resubmit their own submitted daily reports, whatever their approval status:
--   * the work reports of every department except AI Studio (public.work_reports: Team Member -> Team Lead -> Department Head, and the weekly
--     Department Head -> Operations Head report), and
--   * AI Studio's daily reports (public.ai_studio_daily_reports: Team Member -> Team Lead -> HR; a Team Lead's own report -> the Department Head).
--
-- 1. public.daily_report_revisions: the report exactly as it was (content and every approval) before each edit. One logical report stays one row
--    in its own table; the earlier versions are kept here, never overwritten.
-- 2. first_submitted_at / last_edited_at / edit_count on both report tables (nullable / default 0; filled by a trigger on every submission).
-- 3. Read functions for the author only: work_reports_previous, work_report_previous_get, ai_studio_reports_previous, ai_studio_report_previous_get.
--    They return the status at each reporting level, from the report's own records (and, for the weekly levels, from work_report_packages).
-- 4. Edit and resubmit, the author only: work_report_edit_resubmit, ai_studio_report_edit_resubmit.
--    The edited text needs approval again: the approvals of the current version are cleared (the earlier ones stay in the history and in the
--    revisions), the report goes back to the first reviewer (the Team Lead, as on a first submission), the reviewer is notified, and the report
--    date never changes. An edit that changes nothing is refused.
-- 5. A weekly department report that already covers the edited day is sent back to the Department Head for revision (and so goes through the
--    Operations Head again), or, once HR has started its review, flagged and HR is told.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Revisions
-- ---------------------------------------------------------------------------
create table if not exists public.daily_report_revisions (
  id bigint generated always as identity primary key,
  source text not null check (source in ('WORK_REPORT', 'AI_STUDIO')),
  report_id uuid not null,
  revision integer not null,
  snapshot jsonb not null,
  status_at_edit text not null,
  edited_by uuid references public.profiles (id) on delete set null,
  edited_by_name text,
  created_at timestamptz not null default now(),
  unique (source, report_id, revision)
);
create index if not exists daily_report_revisions_report_idx on public.daily_report_revisions (source, report_id, revision);
alter table public.daily_report_revisions enable row level security;
revoke all on public.daily_report_revisions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Columns and the "first submitted" trigger
-- ---------------------------------------------------------------------------
alter table public.work_reports add column if not exists first_submitted_at timestamptz;
alter table public.work_reports add column if not exists last_edited_at timestamptz;
alter table public.work_reports add column if not exists edit_count integer not null default 0;
alter table public.ai_studio_daily_reports add column if not exists first_submitted_at timestamptz;
alter table public.ai_studio_daily_reports add column if not exists last_edited_at timestamptz;
alter table public.ai_studio_daily_reports add column if not exists edit_count integer not null default 0;
alter table public.work_report_packages add column if not exists daily_edit_flagged_at timestamptz;
alter table public.work_report_packages add column if not exists daily_edit_note text check (daily_edit_note is null or length(daily_edit_note) <= 1000);

create index if not exists work_reports_author_date_idx on public.work_reports (author_id, report_date desc);
create index if not exists ai_studio_daily_reports_author_date_idx on public.ai_studio_daily_reports (author_id, report_date desc);

-- The first time a report leaves the draft state is kept (existing rows: read from their history, see private.*_first_submitted)
create or replace function private.tg_report_first_submitted()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status <> 'DRAFT' and new.first_submitted_at is null and new.submitted_at is not null then
    new.first_submitted_at := new.submitted_at;
  end if;
  return new;
end $$;
revoke all on function private.tg_report_first_submitted() from public, anon, authenticated;
drop trigger if exists work_reports_first_submitted on public.work_reports;
create trigger work_reports_first_submitted before insert or update of status, submitted_at on public.work_reports
  for each row execute function private.tg_report_first_submitted();
drop trigger if exists ai_studio_daily_reports_first_submitted on public.ai_studio_daily_reports;
create trigger ai_studio_daily_reports_first_submitted before insert or update of status, submitted_at on public.ai_studio_daily_reports
  for each row execute function private.tg_report_first_submitted();

-- A weekly report the Department Head resubmits after an edit no longer carries the flag (the history keeps the step)
create or replace function private.tg_package_clear_daily_flag()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'REVISION_REQUIRED' and new.status <> 'REVISION_REQUIRED' and new.daily_edit_flagged_at is not null then
    new.daily_edit_flagged_at := null;
    new.daily_edit_note := null;
  end if;
  return new;
end $$;
revoke all on function private.tg_package_clear_daily_flag() from public, anon, authenticated;
drop trigger if exists work_report_packages_clear_daily_flag on public.work_report_packages;
create trigger work_report_packages_clear_daily_flag before update of status on public.work_report_packages
  for each row execute function private.tg_package_clear_daily_flag();

-- ---------------------------------------------------------------------------
-- 3. The status at each level (read from the records)
-- ---------------------------------------------------------------------------
-- Stage statuses: PENDING, RESUBMITTED, APPROVED, REJECTED, RETURNED, FORWARDED (sent to HR), AWAITING_PREVIOUS, NOT_APPLICABLE.
create or replace function private.prev_stage(p_key text, p_status text, p_by text default null, p_at timestamptz default null, p_comment text default null, p_note text default null)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('key', p_key, 'status', p_status, 'by', p_by, 'at', p_at, 'comment', p_comment, 'note', p_note)
$$;
revoke all on function private.prev_stage(text, text, text, timestamptz, text, text) from public, anon, authenticated;

create or replace function private.prev_decision(p text)
returns text language sql immutable set search_path = '' as $$
  select case p when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' when 'REVISION_REQUIRED' then 'RETURNED' when 'PENDING' then 'PENDING' end
$$;
revoke all on function private.prev_decision(text) from public, anon, authenticated;

-- The weekly department report that covers this daily report (its function's, or the whole department's)
create or replace function private.report_weekly_package(r public.work_reports)
returns public.work_report_packages language sql stable security definer set search_path = '' as $$
  select k.* from public.work_report_packages k
   where k.department_id = r.department_id and r.report_date between k.period_start and k.period_end
     and (k.division is null or k.division = private.report_division(r))
   order by (k.division is null), k.period_end - k.period_start
   limit 1
$$;
revoke all on function private.report_weekly_package(public.work_reports) from public, anon, authenticated;

create or replace function private.work_report_final(r public.work_reports)
returns text language sql stable set search_path = '' as $$
  select case
    when r.status = 'APPROVED' then 'APPROVED'
    when r.status = 'REJECTED' then 'REJECTED'
    when r.status = 'REVISION_REQUIRED' then 'RETURNED'
    when r.status = 'DRAFT' then 'DRAFT'
    when r.revision > 1 then 'RESUBMITTED'
    else 'PENDING' end
$$;
revoke all on function private.work_report_final(public.work_reports) from public, anon, authenticated;

-- Team Lead (daily), Department Head (daily approval of a member's / Team Lead's report, and the weekly report), Operations Head (weekly; daily
-- for a Department Head's own report). p_weekly false: a stored earlier version (its weekly state of that time is not known).
create or replace function private.work_report_stages(r public.work_reports, p_weekly boolean default true)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function private.work_report_stages(public.work_reports, boolean) from public, anon, authenticated;

create or replace function private.work_report_first_submitted(r public.work_reports)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select coalesce(r.first_submitted_at,
                  (select min(e.created_at) from public.work_report_events e where e.report_id = r.id and e.action in ('SUBMITTED', 'RESUBMITTED')),
                  r.submitted_at)
$$;
revoke all on function private.work_report_first_submitted(public.work_reports) from public, anon, authenticated;

-- One row of the Previous Reports table
create or replace function private.work_report_prev_row(r public.work_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'source', 'WORK_REPORT', 'kind', r.kind, 'title', r.title, 'reportDate', r.report_date,
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t ->> 'id', 'title', t ->> 'title', 'project', null))
                         from jsonb_array_elements(case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then r.content -> 'assignedTasks' else '[]'::jsonb end) t), '[]'::jsonb),
    'workCompletedPreview', left(coalesce(r.content ->> 'workCompleted', r.content ->> 'remarks', ''), 200),
    'submittedAt', r.submitted_at, 'firstSubmittedAt', private.work_report_first_submitted(r),
    'lastEditedAt', r.last_edited_at, 'updatedAt', r.updated_at, 'revision', r.revision, 'editCount', r.edit_count,
    'status', r.status, 'finalStatus', private.work_report_final(r), 'stages', private.work_report_stages(r, true),
    'canEdit', r.status <> 'DRAFT' and r.author_id = auth.uid())
$$;
revoke all on function private.work_report_prev_row(public.work_reports) from public, anon, authenticated;

-- The same for AI Studio. Team Member: Team Lead -> HR (the Team Lead's approval is final); Team Lead (or a member without a Team Lead): the Department Head.
create or replace function private.ai_report_final(r public.ai_studio_daily_reports)
returns text language sql stable set search_path = '' as $$
  select case
    when r.status = 'APPROVED' then 'APPROVED'
    when r.status = 'REJECTED_BY_TL' then 'REJECTED'
    when r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH') then 'RETURNED'
    when r.status = 'DRAFT' then 'DRAFT'
    when r.revision > 1 then 'RESUBMITTED'
    else 'PENDING' end
$$;
revoke all on function private.ai_report_final(public.ai_studio_daily_reports) from public, anon, authenticated;

create or replace function private.ai_report_stages(r public.ai_studio_daily_reports)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function private.ai_report_stages(public.ai_studio_daily_reports) from public, anon, authenticated;

create or replace function private.ai_report_first_submitted(r public.ai_studio_daily_reports)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select coalesce(r.first_submitted_at,
                  (select min(e.created_at) from public.ai_studio_report_events e where e.report_id = r.id and e.action in ('SUBMITTED', 'RESUBMITTED')),
                  r.submitted_at)
$$;
revoke all on function private.ai_report_first_submitted(public.ai_studio_daily_reports) from public, anon, authenticated;

create or replace function private.ai_report_tasks(r public.ai_studio_daily_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when r.project_id is null then
    coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'project', pr.name) order by rt.position)
                from public.ai_studio_report_tasks rt join public.ai_studio_tasks t on t.id = rt.task_id
                left join public.ai_studio_projects pr on pr.id = t.project_id
               where rt.report_id = r.id), '[]'::jsonb)
  else
    jsonb_build_array(jsonb_build_object('id', r.task_id, 'project', (select pr.name from public.ai_studio_projects pr where pr.id = r.project_id),
      'title', coalesce((select t.title from public.ai_studio_tasks t where t.id = r.task_id), 'No specific task')))
  end
$$;
revoke all on function private.ai_report_tasks(public.ai_studio_daily_reports) from public, anon, authenticated;

create or replace function private.ai_report_prev_row(r public.ai_studio_daily_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'source', 'AI_STUDIO', 'kind', r.author_role, 'title', null, 'reportDate', r.report_date,
    'tasks', private.ai_report_tasks(r),
    'workCompletedPreview', left(coalesce(r.work_completed, r.work_description, ''), 200),
    'submittedAt', r.submitted_at, 'firstSubmittedAt', private.ai_report_first_submitted(r),
    'lastEditedAt', r.last_edited_at, 'updatedAt', r.updated_at, 'revision', r.revision, 'editCount', r.edit_count,
    'status', r.status, 'finalStatus', private.ai_report_final(r), 'stages', private.ai_report_stages(r),
    'canEdit', r.status <> 'DRAFT' and r.author_id = auth.uid())
$$;
revoke all on function private.ai_report_prev_row(public.ai_studio_daily_reports) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lists and previews (the author only)
-- ---------------------------------------------------------------------------
create or replace function private.prev_check_filters(p_from date, p_to date, p_status text, p_search text, p_page integer, p_page_size integer)
returns void language plpgsql immutable set search_path = '' as $$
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
end $$;
revoke all on function private.prev_check_filters(date, date, text, text, integer, integer) from public, anon, authenticated;

-- 'PENDING' covers everything still waiting (resubmitted reports too); the other statuses match exactly
create or replace function private.prev_status_matches(p_final text, p_filter text)
returns boolean language sql immutable set search_path = '' as $$
  select p_filter is null or p_final = p_filter or (p_filter = 'PENDING' and p_final = 'RESUBMITTED')
$$;
revoke all on function private.prev_status_matches(text, text) from public, anon, authenticated;

create or replace function private.like_pattern(p text)
returns text language sql immutable set search_path = '' as $$
  select case when nullif(btrim(coalesce(p, '')), '') is null then null
              else '%' || replace(replace(replace(btrim(p), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;
revoke all on function private.like_pattern(text) from public, anon, authenticated;

create or replace function public.work_reports_previous(
  p_from date default null, p_to date default null, p_status text default null, p_search text default null,
  p_page integer default 1, p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.work_reports_previous(date, date, text, text, integer, integer) from public, anon;
grant execute on function public.work_reports_previous(date, date, text, text, integer, integer) to authenticated;

create or replace function public.work_report_previous_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.work_report_previous_get(uuid) from public, anon;
grant execute on function public.work_report_previous_get(uuid) to authenticated;

create or replace function public.ai_studio_reports_previous(
  p_from date default null, p_to date default null, p_status text default null, p_search text default null,
  p_page integer default 1, p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.ai_studio_reports_previous(date, date, text, text, integer, integer) from public, anon;
grant execute on function public.ai_studio_reports_previous(date, date, text, text, integer, integer) to authenticated;

create or replace function public.ai_studio_report_previous_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.ai_studio_report_previous_get(uuid) from public, anon;
grant execute on function public.ai_studio_report_previous_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Edit and resubmit
-- ---------------------------------------------------------------------------
-- The three fields as the edit form sends them: trimmed, each under 4000 characters, Work Completed 10 to 150 words, Work Pending and the note
-- within their maximums (private.report_word_limits, the rule of every daily report).
create or replace function private.prev_clean_fields(p_completed text, p_pending text, p_note text)
returns text[] language plpgsql immutable set search_path = '' as $$
declare
  v text[] := array[nullif(btrim(coalesce(p_completed, '')), ''), nullif(btrim(coalesce(p_pending, '')), ''), nullif(btrim(coalesce(p_note, '')), '')];
begin
  if greatest(length(coalesce(v[1], '')), length(coalesce(v[2], '')), length(coalesce(v[3], ''))) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep each field under 4000 characters.' using errcode = 'P0001';
  end if;
  perform private.report_word_limits(v[1], v[2], v[3]);
  return v;
end $$;
revoke all on function private.prev_clean_fields(text, text, text) from public, anon, authenticated;

create or replace function private.prev_status_words(p_status text)
returns text language sql immutable set search_path = '' as $$
  select case p_status
    when 'APPROVED' then 'it was approved' when 'PENDING_DEPARTMENT_HEAD' then 'the Team Lead approved it'
    when 'REJECTED' then 'it was rejected' when 'REJECTED_BY_TL' then 'it was rejected'
    when 'REVISION_REQUIRED' then 'it was returned for correction' when 'RETURNED_BY_TL' then 'it was returned for correction'
    when 'RETURNED_BY_DH' then 'it was returned for correction' when 'PENDING_DH_APPROVAL' then 'it was waiting for the Department Head'
    else 'it was submitted' end
$$;
revoke all on function private.prev_status_words(text) from public, anon, authenticated;

-- The weekly department report that already covers an edited day goes through its approval again
create or replace function private.flag_weekly_for_edit(r public.work_reports)
returns boolean language plpgsql security definer set search_path = '' as $$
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
end $$;
revoke all on function private.flag_weekly_for_edit(public.work_reports) from public, anon, authenticated;

create or replace function public.work_report_edit_resubmit(
  p_id uuid, p_work_completed text, p_pending_work text, p_remarks text, p_expected_revision integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  else
    select count(*) into v_n from private.report_reviewers_of(r);
  end if;
  if v_n = 0 then
    raise exception 'CONFLICT: %', case r.kind
      when 'MEMBER' then 'You are not assigned to a Team Lead yet. Ask your Department Head to assign you, then resubmit.'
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
     set status = 'SUBMITTED', submitted_at = now(), updated_at = now(), content = v_content,
         revision = revision + 1, last_edited_at = now(), edit_count = edit_count + 1,
         reviewed_by = null, reviewed_by_name = null, reviewed_at = null, review_comment = null,
         team_lead_id = case when kind = 'MEMBER' then v_lead else team_lead_id end,
         team_lead_name = case when kind = 'MEMBER' then v_lead_name else team_lead_name end,
         tl_status = case when kind = 'MEMBER' then 'PENDING' end, tl_reviewer_id = null, tl_reviewer_name = null, tl_reviewed_at = null, tl_comment = null,
         dh_status = case when kind = 'TEAM_LEAD' then 'PENDING' end, dh_reviewer_id = null, dh_reviewer_name = null, dh_reviewed_at = null, dh_comment = null,
         decision_stage = null
   where id = r.id returning * into r;
  v_note := format('Edited after %s. Version %s is kept in the revision history; this version needs approval again.', private.prev_status_words(v_from), v_old_revision);
  perform private.report_event_stage(r.id, 'RESUBMITTED', v_from, 'SUBMITTED', v_note, r.revision, null);
  update public.work_report_events set content = v_content where id = (select max(e.id) from public.work_report_events e where e.report_id = r.id);
  -- the screens of everyone concerned refresh (the status may not have changed: a waiting report edited again)
  insert into public.work_report_signals (recipient_id, report_id, event) select u, r.id, 'EDITED' from private.report_audience(r) u;

  for v_to in select q.x from (select v_lead as x where r.kind = 'MEMBER' union all select y from private.report_reviewers_of(r) y where r.kind <> 'MEMBER') q loop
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
  v_weekly := private.flag_weekly_for_edit(r);
  perform private.write_audit('WORK_REPORT_EDITED_RESUBMITTED', 'work_report', r.id, r.department_id, r.team_id,
    jsonb_build_object('kind', r.kind, 'from', v_from, 'previousRevision', v_old_revision, 'revision', r.revision, 'weeklyFlagged', v_weekly));
  return public.work_report_previous_get(r.id);
end $$;
revoke all on function public.work_report_edit_resubmit(uuid, text, text, text, integer) from public, anon;
grant execute on function public.work_report_edit_resubmit(uuid, text, text, text, integer) to authenticated;

create or replace function public.ai_studio_report_edit_resubmit(
  p_id uuid, p_work_completed text, p_pending_work text, p_remarks text, p_expected_revision integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
end $$;
revoke all on function public.ai_studio_report_edit_resubmit(uuid, text, text, text, integer) from public, anon;
grant execute on function public.ai_studio_report_edit_resubmit(uuid, text, text, text, integer) to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- Daily reports: direct, approval-independent visibility through the whole reporting hierarchy (safe to run twice; nothing is deleted).
--
-- Before: a submitted daily report reached the next level only through approvals.
--   * The Department Head saw a Team Member's report only once the Team Lead had approved it (Department Reports box, Pending Approvals).
--   * The Operations Head's Department Reports listed the Department Heads; the Team Leads' and Team Members' reports opened only once the
--     Department Head had sent the weekly report (work_report_packages), and members' reports only when approved.
--   * A Team Member with no Team Lead could not submit at all ("You are not assigned to a Team Lead yet").
--   * Submitting notified only the next reviewer.
-- Now:
--   1. public.daily_reports_hierarchy: one read of the caller's whole authorised hierarchy for a date range, built from the actual
--      employee -> team -> department -> Operations Head relationships (private.daily_report_people), with every submitted report the
--      moment it is submitted, whatever its review status, with or without assigned tasks. Expected / submitted / pending counts per person,
--      team and department. Filters: department, team, designation, employee name, submitted / pending.
--        Team Lead: the Team Members who report to them.
--        Department Head: every Team Lead and Team Member of the departments (and function) they head, and members with no Team Lead.
--        Operations Head: every assigned department: its Department Head(s), Team Leads and Team Members (not only the Department Heads).
--        Super Admin: every department.
--      AI Studio keeps its own daily reports and HR forwarding (docs/AI_STUDIO_DAILY_REPORTS.md) and is not listed here.
--   2. public.daily_report_view: one report in full (the three fields untruncated, the employee, department, team, reporting authority, the
--      linked tasks with their live status, the review status as information, the employee's previous reports). Opening it changes nothing.
--   3. work_report_submit: every higher authority (Team Lead, Department Head(s), Operations Head) gets an in-app notification on submission,
--      once each (private.report_audience); a Team Member with no Team Lead submits to the Department Head instead of being refused.
--   4. work_reports_context: the form names everyone the report becomes visible to (visibleTo), and a member with no Team Lead their
--      Department Head(s).
--   5. Work Pending: at most 100 words again (private.report_word_max), as specified for every daily report.
-- Reviews (Team Lead / Department Head approval) are kept as information and for the weekly cycle; they never decide visibility.
-- =============================================================================

-- 0. Preflight: this migration builds on earlier ones. If one has not been run on this database, stop here with its file name (changing nothing)
--    instead of failing half-way with "missing FROM-clause entry for table r" (a column of work_reports that does not exist yet).
do $$
declare
  v_missing text[] := '{}';
  v_col record;
begin
  for v_col in
    select * from (values
      ('reviewed_by_name', '20261213000100_work_reports.sql'),
      ('tl_status', '20261217000100_reports_two_level_approval.sql'),
      ('dh_status', '20261217000100_reports_two_level_approval.sql'),
      ('tl_reviewer_id', '20261217000100_reports_two_level_approval.sql'),
      ('dh_reviewer_id', '20261217000100_reports_two_level_approval.sql'),
      ('first_submitted_at', '20270326000100_daily_report_previous_reports.sql'),
      ('last_edited_at', '20270326000100_daily_report_previous_reports.sql'),
      ('edit_count', '20270326000100_daily_report_previous_reports.sql')
    ) as c(col, file)
  loop
    if not exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = 'work_reports' and column_name = v_col.col) then
      v_missing := array_append(v_missing, v_col.file);
    end if;
  end loop;
  if to_regclass('public.daily_report_revisions') is null then
    v_missing := array_append(v_missing, '20270326000100_daily_report_previous_reports.sql');
  end if;
  if to_regprocedure('private.report_oh_ids(uuid)') is null and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                                                            where n.nspname = 'private' and p.proname = 'report_oh_ids') then
    v_missing := array_append(v_missing, '20261230000200_weekly_report_operations_routing.sql');
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'report_word_max') then
    v_missing := array_append(v_missing, '20270312000100_daily_report_form.sql');
  end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Run these earlier migrations first, in order, then run this one again: %',
      (select string_agg(f, ', ' order by f) from (select distinct unnest(v_missing) as f) d);
  end if;
end $$;

-- 5. the three fields: Work Completed 150 words, Work Pending 100 words, Additional Note 50 words
create or replace function private.report_word_max(p_completed text, p_pending text, p_note text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  n integer;
begin
  n := private.word_count(p_completed);
  if n > 150 then raise exception 'VALIDATION_ERROR: Work Completed can have at most 150 words (now %).', n using errcode = 'P0001'; end if;
  n := private.word_count(p_pending);
  if n > 100 then raise exception 'VALIDATION_ERROR: Work Pending can have at most 100 words (now %).', n using errcode = 'P0001'; end if;  -- (20270401000100) 100 words
  n := private.word_count(p_note);
  if n > 50 then raise exception 'VALIDATION_ERROR: The Additional Note can have at most 50 words (now %).', n using errcode = 'P0001'; end if;
end $$;

-- 3. a Team Member with no Team Lead reports to the Department Head: their report waits for the Department Head's (optional) review
create or replace function private.report_member_without_lead(r public.work_reports)
returns boolean language sql stable security definer set search_path = '' as $$
  select r.kind = 'MEMBER' and r.team_lead_id is null and r.tl_status is null
$$;

create or replace function private.is_report_reviewer(r public.work_reports)
returns boolean language sql stable security definer set search_path = '' as $$
  select r.author_id is distinct from auth.uid()
     and case when r.kind = 'MEMBER' then
           private.report_lead_of(r) is not distinct from auth.uid()
           -- (20270401000100) or a member with no Team Lead: the Department Head reviews it directly
           or ((r.tl_status = 'APPROVED' or private.report_member_without_lead(r)) and private.head_covers(auth.uid(), r.department_id, r.team_id))
         else
           private.report_level() = 'SUPER_ADMIN'
           or exists (select 1 from private.report_reviewers_of(r) x where x = auth.uid())
         end
$$;

create or replace function private.report_review_stage(r public.work_reports)
returns text language sql stable security definer set search_path = '' as $$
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
$$;

-- the Department Heads who cover a person's department (and team's function)
create or replace function private.report_heads_of(p_department uuid, p_team uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
   where p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' and not p.is_operations_head
     and private.head_covers(p.id, private.base_department(p_department), p_team)
$$;

-- Copy of the 20270312000100 version; changes marked (20270401000100).
create or replace function public.work_report_submit(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
end $$;
revoke all on function public.work_report_submit(uuid) from public, anon;
grant execute on function public.work_report_submit(uuid) to authenticated;

-- 4. Copy of the 20270319000100 version; changes marked (20270401000100).
create or replace function public.work_reports_context()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.work_reports_context() from public, anon;
grant execute on function public.work_reports_context() to authenticated;

-- 1. The people whose daily reports the caller may follow, from the actual relationships (never from the browser).
--    level: DEPARTMENT_HEAD / TEAM_LEAD / MEMBER; lead_id: a member's Team Lead (null: reports to the Department Head).
create or replace function private.daily_report_people()
returns table (person_id uuid, level text, department_id uuid, team_id uuid, lead_id uuid)
language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function private.daily_report_people() from public, anon;

-- one submitted report, as a line of a person's card
create or replace function private.daily_report_line(r public.work_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'reportDate', r.report_date, 'title', r.title, 'status', r.status,
    'submittedAt', r.submitted_at, 'firstSubmittedAt', coalesce(r.first_submitted_at, r.submitted_at), 'lastEditedAt', r.last_edited_at,
    'reviewed', r.reviewed_at is not null, 'reviewedBy', r.reviewed_by_name,
    'taskCount', case when jsonb_typeof(r.content -> 'assignedTasks') = 'array' then jsonb_array_length(r.content -> 'assignedTasks') else 0 end,
    'preview', left(coalesce(r.content ->> 'workCompleted', ''), 200))
$$;
revoke all on function private.daily_report_line(public.work_reports) from public, anon;

create or replace function public.daily_reports_hierarchy(
  p_from date, p_to date, p_department uuid default null, p_team uuid default null,
  p_designation text default null, p_search text default null, p_status text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.daily_reports_hierarchy(date, date, uuid, uuid, text, text, text) from public, anon;
grant execute on function public.daily_reports_hierarchy(date, date, uuid, uuid, text, text, text) to authenticated;

-- 2. One daily report in full, for its author and every higher authority of its hierarchy. Reading it changes nothing (no "under review").
create or replace function public.daily_report_view(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
end $$;
revoke all on function public.daily_report_view(uuid) from public, anon;
grant execute on function public.daily_report_view(uuid) to authenticated;

-- Previous Reports' edit and resubmit: copy of the 20270326000100 version; changes marked (20270401000100).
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
end $$;

revoke all on function public.work_report_edit_resubmit(uuid, text, text, text, integer) from public, anon;
grant execute on function public.work_report_edit_resubmit(uuid, text, text, text, integer) to authenticated;

-- the people list and the counts filter by author and date
create index if not exists work_reports_author_report_date_idx on public.work_reports (author_id, report_date) where status <> 'DRAFT';

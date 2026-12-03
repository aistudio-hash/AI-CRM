-- =============================================================================
-- Amuwa Design Studio: weekly reports for the Department Head, forwarded to HR and / or the Super Admin
-- (docs/DESIGN_STUDIO_WEEKLY_REPORTS.md). Run after 20270327000100_telecaller_ba_sync.sql (independent of it: the order only keeps the timestamps increasing).
-- Safe to run twice; no temp tables; nothing is deleted; no existing function, table or workflow is changed.
--
--  * The weekly report is NOT typed again: it is built from the daily work reports (public.work_reports) of the department's Team Leads and Team
--    Members for the chosen week (or range, up to 31 days): every day's Work Completed / Work Pending / Additional Note, the assigned and completed
--    tasks, the submission and the approval of each day, and the days on which a report was expected but is missing (never counted as work).
--  * Only the Department Head of Amuwa Design Studio (slug designstudio) reads the live weekly view and forwards it. Nobody's name is in the code:
--    the department and the role decide.
--  * Forwarding saves the report as it is at that moment (public.dsw_forwards.content, a snapshot) with the sender, the week, the type (individual,
--    team, department) and the time, and one row per recipient (public.dsw_forward_targets: HR, the Super Admin). A double click or a retry
--    (same request id) makes nothing twice, and a report already sent unchanged to the same recipient is not sent again.
--  * HR: the HR members named for it (public.dsw_hr_recipients; the migration names Payal Chinchghare by her name among the active HR members, only when
--    exactly one matches; the Super Admin edits the list). The Super Admin: every active Super Admin.
--  * Recipients read the saved report in their own dashboards, add remarks and mark it reviewed; the sender is told. Every step is audited.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.dsw_hr_recipients (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.dsw_hr_recipients enable row level security;
revoke all on public.dsw_hr_recipients from public, anon, authenticated;

create table if not exists public.dsw_forwards (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments (id) on delete cascade,
  report_type text not null check (report_type in ('INDIVIDUAL', 'TEAM', 'DEPARTMENT')),
  subject_profile_id uuid references public.profiles (id) on delete set null,
  subject_team_id uuid references public.teams (id) on delete set null,
  subject_name text not null,
  period_start date not null,
  period_end date not null,
  content jsonb not null,
  content_hash text not null,
  version integer not null default 1,
  sent_by uuid references public.profiles (id) on delete set null,
  sent_by_name text not null,
  sent_at timestamptz not null default now(),
  request_id uuid not null unique,
  constraint dsw_forwards_period_check check (period_end >= period_start and period_end - period_start <= 31),
  constraint dsw_forwards_subject_check check (
    (report_type = 'INDIVIDUAL' and subject_profile_id is not null) or (report_type = 'TEAM') or (report_type = 'DEPARTMENT'))
);
create index if not exists dsw_forwards_period_idx on public.dsw_forwards (department_id, period_start desc, period_end);
create index if not exists dsw_forwards_key_idx on public.dsw_forwards (department_id, report_type, period_start, period_end, sent_at desc);
alter table public.dsw_forwards enable row level security;
revoke all on public.dsw_forwards from public, anon, authenticated;

create table if not exists public.dsw_forward_targets (
  id uuid primary key default gen_random_uuid(),
  forward_id uuid not null references public.dsw_forwards (id) on delete cascade,
  target text not null check (target in ('HR', 'SUPER_ADMIN')),
  review_status text not null default 'PENDING' check (review_status in ('PENDING', 'REVIEWED')),
  remarks text check (remarks is null or length(remarks) <= 2000),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_by_name text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (forward_id, target)
);
create index if not exists dsw_forward_targets_target_idx on public.dsw_forward_targets (target, review_status, created_at desc);
alter table public.dsw_forward_targets enable row level security;
revoke all on public.dsw_forward_targets from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who is who
-- ---------------------------------------------------------------------------
create or replace function private.dsw_department()
returns uuid language sql stable security definer set search_path = '' as $$
  select d.id from public.departments d where d.slug = 'designstudio'
$$;
revoke all on function private.dsw_department() from public, anon, authenticated;

-- the caller is an active Department Head of Amuwa Design Studio (not an Operations Head who only oversees it)
create or replace function private.dsw_is_head()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' and not coalesce(p.is_operations_head, false)
                          and private.base_department(p.department_id) = private.dsw_department()
                     from public.profiles p where p.id = auth.uid()), false)
$$;
revoke all on function private.dsw_is_head() from public, anon, authenticated;

create or replace function private.dsw_hr_recipient_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select r.profile_id from public.dsw_hr_recipients r
    join public.profiles p on p.id = r.profile_id
    join public.departments d on d.id = p.department_id
   where p.status = 'ACTIVE' and d.slug = 'hr' and p.role <> 'SUPER_ADMIN' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER'
$$;
revoke all on function private.dsw_hr_recipient_ids() from public, anon, authenticated;

create or replace function private.dsw_is_hr_recipient()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.uid() in (select private.dsw_hr_recipient_ids()), false)
$$;
revoke all on function private.dsw_is_hr_recipient() from public, anon, authenticated;

-- Payal Chinchghare (HR), found by her name among the active HR members; only when exactly one matches, so nobody else is ever added by mistake
do $$
declare
  v_ids uuid[];
begin
  select array_agg(p.id) into v_ids
    from public.profiles p join public.departments d on d.id = p.department_id
   where d.slug = 'hr' and p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
     and lower(regexp_replace(btrim(coalesce(p.full_name, '')), '\s+', ' ', 'g')) = 'payal chinchghare';
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    insert into public.dsw_hr_recipients (profile_id) values (v_ids[1]) on conflict (profile_id) do nothing;
  else
    raise notice 'Design Studio weekly reports: % active HR member(s) named Payal Chinchghare; nobody was added. The Super Admin names the HR recipient.',
      coalesce(array_length(v_ids, 1), 0);
  end if;
end $$;

-- What the caller may open (the screens show their entries from this; the database checks again in every function)
create or replace function public.dsw_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('head', private.dsw_is_head(), 'hr', private.dsw_is_hr_recipient(), 'superAdmin', private.is_super_admin(),
                            'department', (select d.name from public.departments d where d.id = private.dsw_department()))
$$;
revoke all on function public.dsw_access() from public, anon;
grant execute on function public.dsw_access() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The weekly report, built from the daily reports
-- ---------------------------------------------------------------------------
-- The days on which this person was expected to report (the rule of private.report_expected_days: working days from the day the account
-- started up to today, without an approved full-day leave)
create or replace function private.dsw_expected_dates(p_person uuid, p_from date, p_to date)
returns setof date language sql stable security definer set search_path = '' as $$
  select g.d::date
    from generate_series(
           greatest(p_from, coalesce((select coalesce(pr.approved_at, pr.created_at)::date from public.profiles pr where pr.id = p_person), p_from)),
           least(p_to, private.office_today()), interval '1 day') g (d)
   where exists (select 1 from public.report_settings s where s.working_days @> array[extract(isodow from g.d)::integer])
     and not exists (select 1 from public.leave_requests l
                      where l.employee_id = p_person and l.status = 'APPROVED' and l.leave_type = 'FULL_DAY' and g.d::date between l.start_date and l.end_date)
$$;
revoke all on function private.dsw_expected_dates(uuid, date, date) from public, anon, authenticated;

-- The approval of one daily report at the Team Lead's level (a Team Lead's own report: the Department Head's, shown in its own column)
create or replace function private.dsw_day_approval(r public.work_reports)
returns text language sql immutable set search_path = '' as $$
  select case
    when r.kind = 'MEMBER' then case
      when r.tl_status = 'APPROVED' or r.status in ('PENDING_DEPARTMENT_HEAD', 'APPROVED') then 'APPROVED'
      when r.status = 'REJECTED' then 'REJECTED'
      when r.status = 'REVISION_REQUIRED' then 'RETURNED'
      else 'PENDING' end
    else case
      when r.status = 'APPROVED' or r.dh_status = 'APPROVED' then 'APPROVED'
      when r.status = 'REJECTED' then 'REJECTED'
      when r.status = 'REVISION_REQUIRED' then 'RETURNED'
      else 'PENDING' end
  end
$$;
revoke all on function private.dsw_day_approval(public.work_reports) from public, anon, authenticated;

-- The week of the department (p_team / p_person narrow it to one team / one person). Read only; called by the functions below after their checks.
create or replace function private.dsw_build(p_from date, p_to date, p_team uuid default null, p_person uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid := private.dsw_department();
  v_people jsonb;
  v_teams jsonb;
  v_summary jsonb;
begin
  with ppl as (
    -- the active Team Leads and Team Members, and anyone who left but reported in the period (their reports stay part of the week)
    select p.id, p.full_name, nullif(p."position", '') as designation, p.role::text as role, p.status::text as status, p.team_id
      from public.profiles p
     where private.base_department(p.department_id) = v_dept and p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and not coalesce(p.is_operations_head, false)
       and (p.status = 'ACTIVE'
            or exists (select 1 from public.work_reports w where w.author_id = p.id and w.status <> 'DRAFT' and w.report_date between p_from and p_to))
       and (p_team is null or p.team_id = p_team) and (p_person is null or p.id = p_person)
  ), rep as (
    select w.* from public.work_reports w join ppl on ppl.id = w.author_id
     where w.status <> 'DRAFT' and w.report_date between p_from and p_to and w.kind in ('MEMBER', 'TEAM_LEAD')
  ), per as (
    select ppl.*,
           (select t.name from public.teams t where t.id = ppl.team_id) as team,
           case when ppl.role = 'TEAM_MEMBER' then private.direct_lead_of(ppl.id) end as lead_id,
           (select array_agg(d order by d) from private.dsw_expected_dates(ppl.id, p_from, p_to) d) as expected,
           (select coalesce(jsonb_agg(jsonb_build_object(
               'reportId', x.id, 'date', x.report_date, 'status', x.status, 'approval', private.dsw_day_approval(x),
               'tlStatus', x.tl_status, 'dhStatus', x.dh_status, 'reviewer', coalesce(x.tl_reviewer_name, x.dh_reviewer_name, x.reviewed_by_name),
               'reviewComment', coalesce(x.tl_comment, x.dh_comment, x.review_comment), 'submittedAt', x.submitted_at,
               'workCompleted', x.content ->> 'workCompleted', 'pendingWork', x.content ->> 'pendingWork', 'remarks', x.content ->> 'remarks',
               'assignedTasks', coalesce((select jsonb_agg(t ->> 'title') from jsonb_array_elements(case when jsonb_typeof(x.content -> 'assignedTasks') = 'array' then x.content -> 'assignedTasks' else '[]'::jsonb end) t), '[]'::jsonb),
               'completedTasks', coalesce((select jsonb_agg(t ->> 'title') from jsonb_array_elements(case when jsonb_typeof(x.content -> 'completedTasks') = 'array' then x.content -> 'completedTasks' else '[]'::jsonb end) t), '[]'::jsonb)
             ) order by x.report_date, x.submitted_at), '[]'::jsonb) from rep x where x.author_id = ppl.id) as days,
           (select array_agg(distinct x.report_date) from rep x where x.author_id = ppl.id) as reported,
           (select count(*) filter (where private.dsw_day_approval(x) = 'APPROVED') from rep x where x.author_id = ppl.id) as n_approved,
           (select count(*) filter (where private.dsw_day_approval(x) = 'PENDING') from rep x where x.author_id = ppl.id) as n_pending,
           (select count(*) filter (where private.dsw_day_approval(x) = 'RETURNED') from rep x where x.author_id = ppl.id) as n_returned,
           (select count(*) filter (where private.dsw_day_approval(x) = 'REJECTED') from rep x where x.author_id = ppl.id) as n_rejected,
           (select count(*) from rep x where x.author_id = ppl.id) as n_reports,
           (select coalesce(jsonb_agg(distinct t ->> 'title') filter (where t ->> 'title' is not null), '[]'::jsonb)
              from rep x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.content -> 'assignedTasks') = 'array' then x.content -> 'assignedTasks' else '[]'::jsonb end) t
             where x.author_id = ppl.id) as assigned,
           (select coalesce(jsonb_agg(distinct t ->> 'title') filter (where t ->> 'title' is not null), '[]'::jsonb)
              from rep x cross join lateral jsonb_array_elements(case when jsonb_typeof(x.content -> 'completedTasks') = 'array' then x.content -> 'completedTasks' else '[]'::jsonb end) t
             where x.author_id = ppl.id) as completed
      from ppl
  ), person as (
    select per.*,
           coalesce(array_length(expected, 1), 0) as n_expected,
           (select count(*) from unnest(coalesce(expected, '{}'::date[])) e where not (e = any(coalesce(reported, '{}'::date[])))) as n_missing,
           (select coalesce(jsonb_agg(e order by e), '[]'::jsonb) from unnest(coalesce(expected, '{}'::date[])) e where not (e = any(coalesce(reported, '{}'::date[])))) as missing_dates
      from per
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.full_name, 'designation', p.designation, 'kind', case when p.role = 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end,
           'active', p.status = 'ACTIVE', 'teamId', p.team_id, 'team', coalesce(p.team, 'No team'),
           'leadId', p.lead_id, 'lead', (select l.full_name from public.profiles l where l.id = p.lead_id),
           'expectedDays', p.n_expected, 'submittedDays', p.n_reports, 'missingDays', p.n_missing, 'missingDates', p.missing_dates,
           'approved', p.n_approved, 'pendingApproval', p.n_pending, 'returned', p.n_returned, 'rejected', p.n_rejected,
           'submission', case when p.n_reports = 0 and p.n_expected = 0 then 'NOT_EXPECTED' when p.n_reports = 0 then 'MISSING'
                              when p.n_missing > 0 then 'PARTIAL' else 'SUBMITTED' end,
           -- the Team Lead's approval of the person's reports (a Team Lead's own reports: the Department Head's, as the reviewer of that kind)
           'approval', case when p.n_reports = 0 then 'NOT_SUBMITTED' when p.n_pending > 0 then 'PENDING' when p.n_returned > 0 then 'RETURNED'
                            when p.n_rejected > 0 and p.n_approved = 0 then 'REJECTED' when p.n_rejected > 0 then 'MIXED' else 'APPROVED' end,
           'approvalLevel', case when p.role = 'TEAM_HEAD' then 'DEPARTMENT_HEAD' else 'TEAM_LEAD' end,
           'assignedTasks', p.assigned, 'completedTasks', p.completed, 'days', p.days
         ) order by coalesce(p.team, 'zzz'), (p.role = 'TEAM_MEMBER'), p.full_name), '[]'::jsonb)
    into v_people from person p;

  select coalesce(jsonb_agg(jsonb_build_object(
           'teamId', t.team_id, 'team', t.team,
           'leads', (select coalesce(jsonb_agg(x ->> 'name' order by x ->> 'name'), '[]'::jsonb) from jsonb_array_elements(v_people) x
                      where x ->> 'kind' = 'TEAM_LEAD' and (x ->> 'teamId') is not distinct from (t.team_id::text)),
           'people', (select count(*) from jsonb_array_elements(v_people) x where (x ->> 'teamId') is not distinct from (t.team_id::text)),
           'submitted', (select coalesce(sum((x ->> 'submittedDays')::int), 0) from jsonb_array_elements(v_people) x where (x ->> 'teamId') is not distinct from (t.team_id::text)),
           'missing', (select coalesce(sum((x ->> 'missingDays')::int), 0) from jsonb_array_elements(v_people) x where (x ->> 'teamId') is not distinct from (t.team_id::text)),
           'approved', (select coalesce(sum((x ->> 'approved')::int), 0) from jsonb_array_elements(v_people) x where (x ->> 'teamId') is not distinct from (t.team_id::text))
         ) order by t.team), '[]'::jsonb)
    into v_teams
    from (select distinct (x ->> 'teamId')::uuid as team_id, x ->> 'team' as team from jsonb_array_elements(v_people) x) t;

  select jsonb_build_object(
           'employees', jsonb_array_length(v_people),
           'teamLeads', (select count(*) from jsonb_array_elements(v_people) x where x ->> 'kind' = 'TEAM_LEAD'),
           'members', (select count(*) from jsonb_array_elements(v_people) x where x ->> 'kind' = 'MEMBER'),
           'expected', (select coalesce(sum((x ->> 'expectedDays')::int), 0) from jsonb_array_elements(v_people) x),
           'submitted', (select coalesce(sum((x ->> 'submittedDays')::int), 0) from jsonb_array_elements(v_people) x),
           'missing', (select coalesce(sum((x ->> 'missingDays')::int), 0) from jsonb_array_elements(v_people) x),
           'pending', (select coalesce(sum((x ->> 'pendingApproval')::int), 0) from jsonb_array_elements(v_people) x),
           'approved', (select coalesce(sum((x ->> 'approved')::int), 0) from jsonb_array_elements(v_people) x),
           'returned', (select coalesce(sum((x ->> 'returned')::int + (x ->> 'rejected')::int), 0) from jsonb_array_elements(v_people) x),
           'assignedTasks', (select coalesce(sum(jsonb_array_length(x -> 'assignedTasks')), 0) from jsonb_array_elements(v_people) x),
           'completedTasks', (select coalesce(sum(jsonb_array_length(x -> 'completedTasks')), 0) from jsonb_array_elements(v_people) x),
           'peopleWithoutReport', (select count(*) from jsonb_array_elements(v_people) x where x ->> 'submission' = 'MISSING'))
    into v_summary;

  return jsonb_build_object(
    'department', (select d.name from public.departments d where d.id = v_dept),
    'departmentHeads', (select coalesce(jsonb_agg(h.full_name order by h.full_name), '[]'::jsonb) from public.profiles h
                         where h.role = 'DEPARTMENT_HEAD' and h.status = 'ACTIVE' and not coalesce(h.is_operations_head, false)
                           and private.base_department(h.department_id) = v_dept),
    'periodStart', p_from, 'periodEnd', p_to, 'generatedAt', now(),
    'summary', v_summary, 'teams', v_teams, 'people', v_people);
end $$;
revoke all on function private.dsw_build(date, date, uuid, uuid) from public, anon, authenticated;

create or replace function private.dsw_check_period(p_from date, p_to date)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_from is null or p_to is null then
    raise exception 'VALIDATION_ERROR: Choose the reporting week.' using errcode = 'P0001';
  end if;
  if p_from > p_to then
    raise exception 'VALIDATION_ERROR: The start date is after the end date.' using errcode = 'P0001';
  end if;
  if p_to - p_from > 30 then
    raise exception 'VALIDATION_ERROR: Choose at most 31 days.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.dsw_check_period(date, date) from public, anon, authenticated;

create or replace function private.dsw_require_head()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.dsw_is_head() then
    raise exception 'FORBIDDEN: Weekly reports of Amuwa Design Studio are open to its Department Head.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.dsw_require_head() from public, anon, authenticated;

-- The forwards of the department for a period, as the Department Head's screen shows them (one row per report sent, with each recipient)
create or replace function private.dsw_forward_rows(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'reportType', f.report_type, 'subjectProfileId', f.subject_profile_id, 'subjectTeamId', f.subject_team_id, 'subjectName', f.subject_name,
           'periodStart', f.period_start, 'periodEnd', f.period_end, 'version', f.version, 'sentBy', f.sent_by_name, 'sentAt', f.sent_at,
           'targets', (select coalesce(jsonb_agg(jsonb_build_object('target', t.target, 'reviewStatus', t.review_status, 'remarks', t.remarks,
                                                                    'reviewedBy', t.reviewed_by_name, 'reviewedAt', t.reviewed_at) order by t.target), '[]'::jsonb)
                         from public.dsw_forward_targets t where t.forward_id = f.id)
         ) order by f.sent_at desc), '[]'::jsonb)
    from public.dsw_forwards f
   where f.department_id = private.dsw_department() and f.period_start = p_from and f.period_end = p_to
$$;
revoke all on function private.dsw_forward_rows(date, date) from public, anon, authenticated;

-- The Department Head's live weekly view: the week built from the daily reports, and what was already forwarded for it
create or replace function public.dsw_weekly(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.dsw_require_head();
  perform private.dsw_check_period(p_from, p_to);
  return private.dsw_build(p_from, p_to) || jsonb_build_object('forwards', private.dsw_forward_rows(p_from, p_to),
    'hrRecipients', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb) from public.profiles p where p.id in (select private.dsw_hr_recipient_ids())));
end $$;
revoke all on function public.dsw_weekly(date, date) from public, anon;
grant execute on function public.dsw_weekly(date, date) to authenticated;

-- One report (individual / team / department) of a period, as it would be forwarded or downloaded: the Department Head only
create or replace function public.dsw_report(p_type text, p_subject uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform private.dsw_require_head();
  perform private.dsw_check_period(p_from, p_to);
  if p_type not in ('INDIVIDUAL', 'TEAM', 'DEPARTMENT') then
    raise exception 'VALIDATION_ERROR: Choose an individual, team or department report.' using errcode = 'P0001';
  end if;
  if p_type = 'INDIVIDUAL' and p_subject is null then
    raise exception 'VALIDATION_ERROR: Choose the employee.' using errcode = 'P0001';
  end if;
  if p_type = 'TEAM' and p_subject is not null
     and not exists (select 1 from public.teams t where t.id = p_subject and private.base_department(t.department_id) = private.dsw_department()) then
    raise exception 'NOT_FOUND: Team not found.' using errcode = 'P0001';
  end if;
  v := private.dsw_build(p_from, p_to, case when p_type = 'TEAM' then p_subject end, case when p_type = 'INDIVIDUAL' then p_subject end);
  -- another department's employee (or nobody of this department) is "not found": a head never reads outside their department
  if p_type = 'INDIVIDUAL' and jsonb_array_length(v -> 'people') = 0 then
    raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001';
  end if;
  return v || jsonb_build_object('reportType', p_type,
    'subjectName', case p_type when 'INDIVIDUAL' then v #>> '{people,0,name}'
                               when 'TEAM' then coalesce((select t.name from public.teams t where t.id = p_subject), 'No team')
                               else v ->> 'department' end);
end $$;
revoke all on function public.dsw_report(text, uuid, date, date) from public, anon;
grant execute on function public.dsw_report(text, uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Forwarding to HR and / or the Super Admin
-- ---------------------------------------------------------------------------
create or replace function public.dsw_forward(p_type text, p_subject uuid, p_from date, p_to date, p_targets text[], p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  v_dept uuid := private.dsw_department();
  v_content jsonb;
  v_hash text;
  v_targets text[];
  v_send text[] := '{}';
  v_skipped jsonb := '[]'::jsonb;
  v_last record;
  f public.dsw_forwards;
  v_version integer;
  v_target text;
  v_to uuid;
  v_label text;
begin
  perform private.dsw_require_head();
  select * into me from public.profiles where id = auth.uid();
  if p_request_id is null then
    raise exception 'VALIDATION_ERROR: The request has no id. Reload the page and try again.' using errcode = 'P0001';
  end if;
  -- a retried request (double click, network retry) returns what the first one did, and sends nothing again
  select * into f from public.dsw_forwards where request_id = p_request_id;
  if f.id is not null then
    if f.sent_by is distinct from me.id then raise exception 'CONFLICT: Reload the page and try again.' using errcode = 'P0001'; end if;
    return jsonb_build_object('forward', private.dsw_forward_json(f, false), 'skipped', '[]'::jsonb, 'repeated', true);
  end if;
  select coalesce(array_agg(distinct t order by t), '{}') into v_targets from unnest(coalesce(p_targets, '{}'::text[])) t;
  if cardinality(v_targets) = 0 or not (v_targets <@ array['HR', 'SUPER_ADMIN']) then
    raise exception 'VALIDATION_ERROR: Choose HR, the Super Admin, or both.' using errcode = 'P0001';
  end if;
  if 'HR' = any(v_targets) and not exists (select 1 from private.dsw_hr_recipient_ids()) then
    raise exception 'CONFLICT: No HR member is named to receive the weekly reports yet. Ask the Super Admin to name one.' using errcode = 'P0001';
  end if;
  -- the report as it is now (the checks of the type, the subject and the period are those of dsw_report)
  v_content := public.dsw_report(p_type, p_subject, p_from, p_to);
  v_hash := md5((v_content - 'generatedAt')::text);
  -- one at a time per report: two clicks on two buttons cannot both pass the duplicate check
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'dsw:' || p_type || ':' || coalesce(p_subject::text, '-') || ':' || p_from::text || ':' || p_to::text, 0));
  foreach v_target in array v_targets loop
    select f2.sent_at, f2.content_hash into v_last
      from public.dsw_forwards f2 join public.dsw_forward_targets t on t.forward_id = f2.id and t.target = v_target
     where f2.department_id = v_dept and f2.report_type = p_type and f2.subject_profile_id is not distinct from case when p_type = 'INDIVIDUAL' then p_subject end
       and f2.subject_team_id is not distinct from case when p_type = 'TEAM' then p_subject end
       and f2.period_start = p_from and f2.period_end = p_to
     order by f2.sent_at desc limit 1;
    if v_last.content_hash = v_hash then
      v_skipped := v_skipped || jsonb_build_object('target', v_target, 'sentAt', v_last.sent_at);
    else
      v_send := v_send || v_target;
    end if;
    v_last := null;
  end loop;
  if cardinality(v_send) = 0 then
    raise exception 'CONFLICT: This report was already sent to % and nothing has changed since.',
      (select string_agg(case x ->> 'target' when 'HR' then 'HR' else 'the Super Admin' end || ' on ' || to_char((x ->> 'sentAt')::timestamptz at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI'), ' and ')
         from jsonb_array_elements(v_skipped) x) using errcode = 'P0001';
  end if;
  select coalesce(max(f2.version), 0) + 1 into v_version from public.dsw_forwards f2
   where f2.department_id = v_dept and f2.report_type = p_type and f2.subject_profile_id is not distinct from case when p_type = 'INDIVIDUAL' then p_subject end
     and f2.subject_team_id is not distinct from case when p_type = 'TEAM' then p_subject end and f2.period_start = p_from and f2.period_end = p_to;
  insert into public.dsw_forwards (department_id, report_type, subject_profile_id, subject_team_id, subject_name, period_start, period_end,
                                   content, content_hash, version, sent_by, sent_by_name, request_id)
  values (v_dept, p_type, case when p_type = 'INDIVIDUAL' then p_subject end, case when p_type = 'TEAM' then p_subject end,
          coalesce(v_content ->> 'subjectName', '-'), p_from, p_to, v_content, v_hash, v_version, me.id, me.full_name, p_request_id)
  returning * into f;
  insert into public.dsw_forward_targets (forward_id, target) select f.id, t from unnest(v_send) t;
  v_label := format('%s weekly report%s · %s to %s', case p_type when 'INDIVIDUAL' then 'Individual' when 'TEAM' then 'Team' else 'Department' end,
                    case when p_type = 'DEPARTMENT' then '' else ': ' || f.subject_name end, to_char(p_from, 'DD Mon'), to_char(p_to, 'DD Mon YYYY'));
  if 'HR' = any(v_send) then
    for v_to in select private.dsw_hr_recipient_ids() loop
      perform private.notify(v_to, 'DSW_WEEKLY_REPORT_RECEIVED', format('Weekly report from %s: %s', me.full_name, v_content ->> 'department'), v_label, 'dsw_forward', f.id);
    end loop;
  end if;
  if 'SUPER_ADMIN' = any(v_send) then
    for v_to in select p.id from public.profiles p where p.role = 'SUPER_ADMIN' and p.status = 'ACTIVE' loop
      perform private.notify(v_to, 'DSW_WEEKLY_REPORT_RECEIVED', format('Weekly report from %s: %s', me.full_name, v_content ->> 'department'), v_label, 'dsw_forward', f.id);
    end loop;
  end if;
  perform private.write_audit('DSW_WEEKLY_REPORT_FORWARDED', 'dsw_forward', f.id, v_dept, null,
    jsonb_build_object('type', p_type, 'subject', p_subject, 'from', p_from, 'to', p_to, 'targets', to_jsonb(v_send), 'version', v_version));
  return jsonb_build_object('forward', private.dsw_forward_json(f, false), 'skipped', v_skipped, 'repeated', false);
end $$;

-- A forwarded report as its readers see it (p_content: with the saved report)
create or replace function private.dsw_forward_json(f public.dsw_forwards, p_content boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', f.id, 'department', (select d.name from public.departments d where d.id = f.department_id), 'reportType', f.report_type,
    'subjectProfileId', f.subject_profile_id, 'subjectTeamId', f.subject_team_id, 'subjectName', f.subject_name,
    'periodStart', f.period_start, 'periodEnd', f.period_end, 'version', f.version, 'sentBy', f.sent_by_name, 'sentAt', f.sent_at,
    'summary', f.content -> 'summary',
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('target', t.target, 'reviewStatus', t.review_status, 'remarks', t.remarks,
                                                             'reviewedBy', t.reviewed_by_name, 'reviewedAt', t.reviewed_at, 'receivedAt', t.created_at) order by t.target), '[]'::jsonb)
                  from public.dsw_forward_targets t
                 where t.forward_id = f.id
                   -- each recipient sees their own row; the sender (the Department Head) sees every recipient
                   and (private.dsw_is_head() or (t.target = 'HR' and private.dsw_is_hr_recipient()) or (t.target = 'SUPER_ADMIN' and private.is_super_admin())))
  ) || case when p_content then jsonb_build_object('content', f.content) else '{}'::jsonb end
$$;
revoke all on function private.dsw_forward_json(public.dsw_forwards, boolean) from public, anon, authenticated;

-- dsw_forward is created before dsw_forward_json exists on a first run; plpgsql resolves the call when it runs, so the order is fine
revoke all on function public.dsw_forward(text, uuid, date, date, text[], uuid) from public, anon;
grant execute on function public.dsw_forward(text, uuid, date, date, text[], uuid) to authenticated;

-- Which recipient rows the caller may read
create or replace function private.dsw_can_read_forward(f public.dsw_forwards)
returns boolean language sql stable security definer set search_path = '' as $$
  select (private.dsw_is_head() and f.department_id = private.dsw_department())
      or (private.dsw_is_hr_recipient() and exists (select 1 from public.dsw_forward_targets t where t.forward_id = f.id and t.target = 'HR'))
      or (private.is_super_admin() and exists (select 1 from public.dsw_forward_targets t where t.forward_id = f.id and t.target = 'SUPER_ADMIN'))
$$;
revoke all on function private.dsw_can_read_forward(public.dsw_forwards) from public, anon, authenticated;

-- The forwarded reports the caller may read: the Department Head their department's (every recipient); HR the ones sent to HR; the Super Admin
-- the ones sent to the Super Admin. Filters: period overlap, type, review status (of the caller's own recipient row), sender's department.
create or replace function public.dsw_forwards_list(
  p_from date default null, p_to date default null, p_type text default null, p_review_status text default null,
  p_department uuid default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_head boolean := private.dsw_is_head();
  v_hr boolean := private.dsw_is_hr_recipient();
  v_sa boolean := private.is_super_admin();
  v_total integer;
  v_items jsonb;
begin
  if not (v_head or v_hr or v_sa) then
    raise exception 'FORBIDDEN: Forwarded weekly reports are open to the Department Head who sends them, the HR members named for them and the Super Admin.' using errcode = '42501';
  end if;
  if p_type is not null and p_type not in ('INDIVIDUAL', 'TEAM', 'DEPARTMENT') then
    raise exception 'VALIDATION_ERROR: Choose a valid report type.' using errcode = 'P0001';
  end if;
  if p_review_status is not null and p_review_status not in ('PENDING', 'REVIEWED') then
    raise exception 'VALIDATION_ERROR: Choose a valid review status.' using errcode = 'P0001';
  end if;
  if coalesce(p_page, 1) < 1 or coalesce(p_page_size, 20) not between 1 and 100 then
    raise exception 'VALIDATION_ERROR: Choose a valid page.' using errcode = 'P0001';
  end if;
  with mine as (
    select f.* from public.dsw_forwards f
     where ((v_head and f.department_id = private.dsw_department())
         or (v_hr and exists (select 1 from public.dsw_forward_targets t where t.forward_id = f.id and t.target = 'HR'
                               and (p_review_status is null or t.review_status = p_review_status)))
         or (v_sa and exists (select 1 from public.dsw_forward_targets t where t.forward_id = f.id and t.target = 'SUPER_ADMIN'
                               and (p_review_status is null or t.review_status = p_review_status))))
       and (p_from is null or f.period_end >= p_from) and (p_to is null or f.period_start <= p_to)
       and (p_type is null or f.report_type = p_type) and (p_department is null or f.department_id = p_department)
       -- the head filters on any recipient's review status
       and (p_review_status is null or not v_head or exists (select 1 from public.dsw_forward_targets t where t.forward_id = f.id and t.review_status = p_review_status))
  )
  select (select count(*) from mine),
         coalesce((select jsonb_agg(private.dsw_forward_json(x, false) order by x.sent_at desc)
                     from (select * from mine order by sent_at desc limit coalesce(p_page_size, 20) offset (coalesce(p_page, 1) - 1) * coalesce(p_page_size, 20)) x), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', coalesce(p_page, 1), 'pageSize', coalesce(p_page_size, 20),
    'departments', (select coalesce(jsonb_agg(distinct jsonb_build_object('id', d.id, 'name', d.name)), '[]'::jsonb)
                      from public.departments d where d.id = private.dsw_department()));
end $$;
revoke all on function public.dsw_forwards_list(date, date, text, text, uuid, integer, integer) from public, anon;
grant execute on function public.dsw_forwards_list(date, date, text, text, uuid, integer, integer) to authenticated;

create or replace function public.dsw_forward_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f public.dsw_forwards;
begin
  select * into f from public.dsw_forwards where id = p_id;
  if f.id is null or not private.dsw_can_read_forward(f) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  return private.dsw_forward_json(f, true);
end $$;
revoke all on function public.dsw_forward_get(uuid) from public, anon;
grant execute on function public.dsw_forward_get(uuid) to authenticated;

-- A recipient's remarks and review: HR on the HR row, the Super Admin on theirs (the caller's row is decided here, never by the request)
create or replace function public.dsw_forward_review(p_id uuid, p_remarks text, p_reviewed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  f public.dsw_forwards;
  t public.dsw_forward_targets;
  v_target text;
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
begin
  select * into me from public.profiles where id = auth.uid();
  v_target := case when private.is_super_admin() then 'SUPER_ADMIN' when private.dsw_is_hr_recipient() then 'HR' end;
  select * into f from public.dsw_forwards where id = p_id;
  if v_target is null or f.id is null then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  select * into t from public.dsw_forward_targets where forward_id = f.id and target = v_target for update;
  if t.id is null then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_remarks, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the remarks under 2000 characters.' using errcode = 'P0001';
  end if;
  if v_remarks is null and not coalesce(p_reviewed, false) then
    raise exception 'VALIDATION_ERROR: Write a remark or mark the report reviewed.' using errcode = 'P0001';
  end if;
  update public.dsw_forward_targets
     set remarks = coalesce(v_remarks, remarks),
         review_status = case when p_reviewed then 'REVIEWED' else review_status end,
         reviewed_by = me.id, reviewed_by_name = me.full_name, reviewed_at = now()
   where id = t.id returning * into t;
  perform private.notify(f.sent_by, 'DSW_WEEKLY_REPORT_REVIEWED',
    format('%s %s your weekly report', case v_target when 'HR' then 'HR' else 'The Super Admin' end, case when p_reviewed then 'reviewed' else 'commented on' end),
    format('%s · %s to %s%s', f.subject_name, to_char(f.period_start, 'DD Mon'), to_char(f.period_end, 'DD Mon YYYY'), coalesce(': ' || left(v_remarks, 300), '')),
    'dsw_forward', f.id);
  perform private.write_audit(case when p_reviewed then 'DSW_WEEKLY_REPORT_REVIEWED' else 'DSW_WEEKLY_REPORT_REMARKS' end, 'dsw_forward', f.id, f.department_id, null,
    jsonb_build_object('target', v_target, 'remarks', left(v_remarks, 300)));
  return private.dsw_forward_json(f, true);
end $$;
revoke all on function public.dsw_forward_review(uuid, text, boolean) from public, anon;
grant execute on function public.dsw_forward_review(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The HR recipients (the Super Admin names them)
-- ---------------------------------------------------------------------------
create or replace function public.dsw_hr_recipients_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_super_admin();
  return jsonb_build_object(
    'recipients', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', p.full_name, 'email', p.email, 'active', p.status = 'ACTIVE') order by p.full_name)
                              from public.dsw_hr_recipients r join public.profiles p on p.id = r.profile_id), '[]'::jsonb),
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', p.full_name, 'email', p.email) order by p.full_name)
                              from public.profiles p join public.departments d on d.id = p.department_id
                             where d.slug = 'hr' and p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER'
                               and not exists (select 1 from public.dsw_hr_recipients r where r.profile_id = p.id)), '[]'::jsonb));
end $$;
revoke all on function public.dsw_hr_recipients_list() from public, anon;
grant execute on function public.dsw_hr_recipients_list() to authenticated;

create or replace function public.dsw_hr_recipient_set(p_profile uuid, p_allowed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_super_admin();
  if p_allowed then
    if not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                    where p.id = p_profile and p.status = 'ACTIVE' and d.slug = 'hr' and p.role <> 'SUPER_ADMIN' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER') then
      raise exception 'VALIDATION_ERROR: Choose an active HR member (not an HR Recruiter).' using errcode = 'P0001';
    end if;
    insert into public.dsw_hr_recipients (profile_id, added_by) values (p_profile, auth.uid()) on conflict (profile_id) do nothing;
  else
    delete from public.dsw_hr_recipients where profile_id = p_profile;
  end if;
  perform private.write_audit(case when p_allowed then 'DSW_HR_RECIPIENT_ADDED' else 'DSW_HR_RECIPIENT_REMOVED' end, 'profile', p_profile, null, null, '{}'::jsonb);
  return public.dsw_hr_recipients_list();
end $$;
revoke all on function public.dsw_hr_recipient_set(uuid, boolean) from public, anon;
grant execute on function public.dsw_hr_recipient_set(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';

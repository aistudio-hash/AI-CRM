-- =============================================================================
-- International and Reseller are WHOLE departments in every scope a head can hold: Attendance -> Team attendance for the Sales CEO.
-- Run after 20270330000100_sales_ceo_unified_attendance_scope.sql (this file also works on its own: it restates the two functions it needs).
-- Safe to run twice. Nothing is deleted, no department is created, renamed or merged, and no person, assignment, attendance record or
-- report is changed. Only two functions are replaced.
--
-- Why 20270329000100 + 20270330000100 were not enough:
--   private.scopes_of() builds a head's scope from THREE sources: (1) the department the head is placed in (profiles.department_id with
--   profiles.head_division), (2) older grants (department_access, with a function), (3) an Operations Head's assigned departments
--   (operations_head_departments). 20270329000100 made a unified department (departments.unified_sales_support: International, Reseller)
--   whole ONLY in source 3. A Sales CEO whose home department is International ("Sales CEO · International" in the dashboard header) and
--   whose International row is not in operations_head_departments, or who holds International / Reseller through a department_access grant
--   with the function SALES, still got (International, SALES). A unified department has one team of division GENERAL and its head has no
--   side, so a SALES scope there covers NOBODY (private.scope_covers ignores GENERAL): the department showed no employees, no counts and,
--   before 20270330000100, was not even offered in the Team attendance department dropdown.
--
-- The rule now: in a unified Sales + Support department, any scope the person legitimately holds (home, grant or assignment) is the whole
-- department. Every other department keeps its function exactly as before. Nobody gets a department they did not already have: the set of
-- departments returned by scopes_of() is unchanged, only the Sales-only narrowing of the two unified departments is dropped (it matched
-- nobody anyway).
--
-- attendance_team_overview() is restated unchanged from 20270330000100 (every department of the caller's own scope is offered in the
-- dropdown and listed in Availability by department), so running this one file fixes Team attendance on a database that missed it.
-- =============================================================================

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'departments' and column_name = 'unified_sales_support')
     or to_regclass('public.operations_head_departments') is null then
    raise exception 'PREREQUISITE_MISSING: run the earlier migrations first (20261218000100_operations_head_creation.sql and 20270127000100_international_reseller_departments.sql add what this file needs), then run this file again. Nothing was changed.';
  end if;
end $$;

create or replace function private.scopes_of(p_profile uuid)
returns table (department_id uuid, division text)
language sql stable security definer set search_path = '' as $$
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
$$;
revoke all on function private.scopes_of(uuid) from public, anon;
grant execute on function private.scopes_of(uuid) to authenticated, service_role;

-- Team attendance (restated unchanged from 20270330000100): who is listed is private.attendance_team_visible (private.scope_covers on the
-- scope above); the dropdown and Availability by department also offer every department of the caller's own scope.
create or replace function public.attendance_team_overview(p_date date default null, p_department uuid default null, p_team uuid default null,
  p_status text default null, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_today date := private.office_today();
  v_date date := coalesce(p_date, v_today);
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_result jsonb;
begin
  if me is null or not exists (select 1 from public.profiles v where v.id = me and v.status = 'ACTIVE'
       and (v.role in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') or private.is_hr_staff_profile(v.id))) then
    raise exception 'FORBIDDEN: Team attendance is for managers and HR.' using errcode = '42501';
  end if;
  if v_date > v_today or v_date < v_today - 730 then
    raise exception 'VALIDATION_ERROR: Choose a date up to today (at most two years back).' using errcode = 'P0001';
  end if;
  if v_status is not null and v_status not in ('SHIFT_NOT_STARTED', 'PRESENT', 'LATE', 'NOT_PUNCHED_IN', 'ABSENT', 'APPROVED_LEAVE', 'HALF_DAY',
       'ON_BREAK', 'SHIFT_COMPLETED', 'WEEKLY_OFF', 'HOLIDAY', 'UNAVAILABLE', 'LATE_ARRIVALS', 'PUNCHED_IN') then
    raise exception 'VALIDATION_ERROR: Unknown attendance status.' using errcode = 'P0001';
  end if;
  if v_search is not null and length(v_search) > 100 then
    raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = 'P0001';
  end if;
  with mine as (
    select r.* from private.attendance_team_rows(v_date) r where private.attendance_team_visible(me, r.profile_id)
  ),
  -- the departments the caller supervises: a Department Head / Operations Head gets private.scopes_of (real department ids and names, the
  -- same scope that decides who is listed). Empty for HR, the Super Admin and Team Leads, who are offered the departments of the people they see.
  supervised as (
    select distinct d.id as department_id, d.name as department
      from private.scopes_of(me) s join public.departments d on d.id = s.department_id
  ),
  scoped as (
    select * from mine
     where (p_department is null or department_id = private.base_department(p_department))
       and (p_team is null or team_id = p_team)
  ),
  shown as (
    select * from scoped
     where (v_search is null or full_name ilike '%' || v_search || '%' or coalesce(designation, '') ilike '%' || v_search || '%')
       and (v_status is null
            or status = v_status
            or (v_status = 'UNAVAILABLE' and status in ('ABSENT', 'NOT_PUNCHED_IN', 'APPROVED_LEAVE'))
            or (v_status = 'LATE_ARRIVALS' and late)
            or (v_status = 'PUNCHED_IN' and punch_in_at is not null))
  ),
  counts as (
    select count(*) filter (where status not in ('WEEKLY_OFF', 'HOLIDAY')) as scheduled,
           count(*) filter (where punch_in_at is not null) as present,
           count(*) filter (where status = 'ABSENT') as absent,
           count(*) filter (where status = 'NOT_PUNCHED_IN') as not_punched_in,
           count(*) filter (where status = 'SHIFT_NOT_STARTED') as not_started,
           count(*) filter (where late) as late,
           count(*) filter (where status = 'APPROVED_LEAVE') as on_leave,
           count(*) filter (where status = 'HALF_DAY') as half_day,
           count(*) filter (where status = 'ON_BREAK') as on_break,
           count(*) filter (where status = 'SHIFT_COMPLETED') as completed,
           count(*) filter (where status in ('WEEKLY_OFF', 'HOLIDAY')) as off_today,
           count(*) as total
      from scoped
  )
  select jsonb_build_object(
    'date', v_date, 'today', v_today, 'serverTime', now(), 'timeZone', 'Asia/Kolkata',
    'workingDay', private.office_working_day(v_date),
    -- the company-wide late rule (private.attendance_late_minutes), for the screen's explanation; never a per-department setting
    'graceMinutes', private.attendance_late_grace_minutes(),
    'reportingTime', to_char(private.attendance_reporting_time(), 'HH24:MI'),
    'lateAfter', to_char(private.attendance_late_after(), 'HH24:MI'),
    'absentAfterMinutes', (select coalesce(s.absent_after_minutes, 60) from public.attendance_settings s where s.id),
    'totals', (select jsonb_build_object('total', total, 'scheduled', scheduled, 'present', present, 'absent', absent,
                 'notPunchedIn', not_punched_in, 'shiftNotStarted', not_started, 'late', late, 'onLeave', on_leave, 'halfDay', half_day,
                 'onBreak', on_break, 'shiftCompleted', completed, 'offToday', off_today) from counts),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', g.department_id, 'name', coalesce(g.department, 'No department'),
                     'total', g.n, 'available', g.available, 'present', g.present, 'unavailable', g.unavailable, 'late', g.late)
                     order by coalesce(g.department, '~'))
                   from (select department_id, department, count(*) n,
                                count(*) filter (where status in ('PRESENT', 'LATE', 'HALF_DAY')) available,
                                count(*) filter (where punch_in_at is not null) present,
                                count(*) filter (where status in ('ABSENT', 'NOT_PUNCHED_IN', 'APPROVED_LEAVE')) unavailable,
                                count(*) filter (where late) late
                           from scoped group by department_id, department
                         union all
                         -- a supervised department with no matching employee is still listed (0 of 0), unless a team narrows the view
                         select v.department_id, v.department, 0, 0, 0, 0, 0
                           from supervised v
                          where p_team is null and (p_department is null or v.department_id = private.base_department(p_department))
                            and not exists (select 1 from scoped x where x.department_id = v.department_id)) g), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(distinct jsonb_build_object('id', team_id, 'name', team, 'departmentId', department_id))
                         from mine where team_id is not null), '[]'::jsonb),
    'departmentOptions', coalesce((select jsonb_agg(distinct jsonb_build_object('id', o.department_id, 'name', o.department))
                         from (select department_id, department from mine where department_id is not null
                               union select department_id, department from supervised) o), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
               'profileId', profile_id, 'name', full_name, 'avatarUrl', avatar_url, 'designation', designation, 'role', role,
               'departmentId', department_id, 'department', department, 'teamId', team_id, 'team', team, 'teamLead', team_lead,
               'status', status, 'late', late, 'lateMinutes', late_minutes, 'punchInAt', punch_in_at, 'punchOutAt', punch_out_at,
               'dayStart', to_char(day_start, 'HH24:MI'), 'dayEnd', to_char(day_end, 'HH24:MI'), 'leave', leave, 'onBreak', on_break,
               'workedMinutes', worked_minutes, 'earlyOutReason', early_out_reason, 'correctionPending', correction_pending,
               'available', status in ('PRESENT', 'LATE', 'HALF_DAY'))
             order by case status when 'ABSENT' then 0 when 'NOT_PUNCHED_IN' then 1 when 'APPROVED_LEAVE' then 2 when 'LATE' then 3 else 4 end,
                      full_name)
             from (select * from shown limit 1000) x), '[]'::jsonb),
    'shown', (select count(*) from shown))
    into v_result;
  return v_result;
end $$;
revoke all on function public.attendance_team_overview(date, uuid, uuid, text, text) from public, anon;
grant execute on function public.attendance_team_overview(date, uuid, uuid, text, text) to authenticated;

notify pgrst, 'reload schema';

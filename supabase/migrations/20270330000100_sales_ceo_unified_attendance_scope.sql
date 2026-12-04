-- =============================================================================
-- Sales CEO (Operations Head, function Sales) over International and Reseller: Attendance shows both departments.
-- Run after 20270329000100_operations_head_unified_departments.sql. Safe to run twice. Nothing is deleted, no department is created,
-- renamed or merged, and no person, assignment, attendance record or report is changed.
--
-- Root cause of "International and Reseller are missing from Attendance -> Team attendance -> Department":
--   * Attendance (team list, summary cards, availability by department, corrections, lunch breaks) is scoped by private.scopes_of(),
--     the same scope as every other module. Before 20270329000100 an Operations Head got the person's function (SALES) for every assigned
--     department; International and Reseller have one team of division GENERAL, so a SALES scope matched nobody there and the two departments
--     disappeared from every list (the dropdown is built from the people found). 20270329000100 fixes this but works only once it has been
--     run in the Supabase SQL editor; until then the live CRM keeps the old rule.
--   * The dropdown and "Availability by department" were built only from the people found, so a department in scope with no visible
--     employee (or a filter with no match) was never offered.
-- This migration:
--   1. restates private.scopes_of() with the unified-department rule of 20270329000100 (identical definition), so running this file alone
--      also fixes the Attendance scope;
--   2. makes attendance_team_overview() offer every department of the caller's own scope (private.scopes_of, real department ids and
--      names) in departmentOptions, and lists a supervised department with no matching employee in "Availability by department" with zero
--      counts. Who is listed is unchanged (private.attendance_team_visible); nothing outside the caller's scope is offered or counted.
-- =============================================================================

create or replace function private.scopes_of(p_profile uuid)
returns table (department_id uuid, division text)
language sql stable security definer set search_path = '' as $$
  select distinct coalesce(d.facet_of, d.id), coalesce(d.facet_division, r.division)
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
          -- an Operations Head's assigned departments: the row's function, else the person's; a unified Sales + Support department is always whole
          select o.department_id,
                 case when od.unified_sales_support then null else coalesce(o.division, p.head_division) end
            from public.operations_head_departments o
            join public.profiles p on p.id = o.profile_id
            join public.departments od on od.id = o.department_id
           where o.profile_id = p_profile and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.is_operations_head) r
    join public.departments d on d.id = r.department_id
   where d.facet_division is null or r.division is null or r.division = d.facet_division
$$;
revoke all on function private.scopes_of(uuid) from public, anon;
grant execute on function private.scopes_of(uuid) to authenticated, service_role;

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

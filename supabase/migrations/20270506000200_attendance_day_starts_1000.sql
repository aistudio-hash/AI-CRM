-- =============================================================================
-- "Day starts" is 10:00 for every employee (docs/ATTENDANCE_MANAGEMENT.md "Day starts").
-- Run after 20270505000300_ba_contact_follow_up_date.sql. Safe to run twice; no table row is changed, added or removed.
--
-- Before: "Day starts" (Today's Attendance Overview, Team attendance, the attendance statement's shift start and shift filter) was each
-- person's own Punch In reminder time, else the company reminder time, so it differed between employees.
-- Now it is the company reporting time, private.attendance_reporting_time() = 10:00 (20270212000100), for everyone, in every department.
-- It also decides "Shift not started" / "Not punched in" / "Absent" for today, which therefore follow 10:00 for everyone.
--
-- Not changed: the reminders (a personal Punch In reminder time still reminds at that time), the shift end (Punch Out reminder time),
-- attendance records and punch history, the Late marking (after 10:30) and the Late Arrival notification (10:30 or later).
--
-- Each function below is its latest definition with only the day start replaced (five lines):
--   private.attendance_team_rows, private.attendance_overview_json: day_start
--   private.att_day_rows: t_in (the statement's shift start)
--   private.att_statement_people, public.attendance_statement_options: the shift filter and its choices
-- =============================================================================

-- the reporting time (unchanged from 20270212000100; repeated so this file does not depend on it having been run)
create or replace function private.attendance_reporting_time()
returns time language sql immutable set search_path = '' as $$ select time '10:00' $$;
revoke all on function private.attendance_reporting_time() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.attendance_team_rows(p_date date, p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(profile_id uuid, full_name text, avatar_url text, designation text, role text, department_id uuid, department text, team_id uuid, team text, team_lead text, status text, late boolean, late_minutes integer, punch_in_at timestamp with time zone, punch_out_at timestamp with time zone, day_start time without time zone, day_end time without time zone, leave text, on_break boolean, worked_minutes integer, early_out_reason text, correction_pending boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cfg as (
    select coalesce(s.absent_after_minutes, 60) as absent_after,
           private.office_working_day(p_date) as working, (s.reminders_paused_on is not distinct from p_date) as paused,
           private.office_today() as today, (p_now at time zone 'Asia/Kolkata')::time as now_t
      from (select 1) x left join public.attendance_settings s on s.id
  ),
  staff as (
    select p.id, p.full_name, p.avatar_url, p.role::text as role, p.team_id,
           coalesce(nullif(p.position, ''), (select pd.designation from public.employee_personal_details pd where pd.profile_id = p.id)) as designation,
           private.base_department(p.department_id) as dept,
           a.punch_in_at, a.punch_out_at,
           private.attendance_reporting_time() as day_start,
           (select t.punch_out from private.reminder_times(p.id) t) as day_end,
           (select case when bool_or(l.leave_type = 'FULL_DAY') then 'FULL_DAY' when bool_or(l.half_day_shift = 'MORNING') then 'MORNING'
                        when bool_or(l.half_day_shift = 'AFTERNOON') then 'AFTERNOON' end
              from public.leave_requests l where l.employee_id = p.id and l.status = 'APPROVED' and p_date between l.start_date and l.end_date) as leave,
           exists (select 1 from public.attendance_lunches l where l.profile_id = p.id and l.attendance_date = p_date and l.ended_at is null) as on_break,
           (select e.note from public.attendance_events e where e.profile_id = p.id and e.attendance_date = p_date and e.kind = 'PUNCH_OUT'
             order by e.occurred_at desc, e.id desc limit 1) as out_note,
           exists (select 1 from public.attendance_correction_requests r where r.profile_id = p.id and r.attendance_date = p_date and r.status = 'PENDING') as pending
      from public.profiles p
      left join public.attendance_records a on a.profile_id = p.id and a.attendance_date = p_date
     where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
  )
  select s.id, s.full_name, s.avatar_url, s.designation, s.role, s.dept,
         (select d.name from public.departments d where d.id = s.dept), s.team_id, (select t.name from public.teams t where t.id = s.team_id),
         (select l.full_name from public.profiles l where l.id = coalesce(private.direct_lead_of(s.id), private.sole_team_lead(s.team_id)) and l.id <> s.id),
         case
           when s.punch_in_at is not null then
             case when s.punch_out_at is not null then 'SHIFT_COMPLETED'
                  when s.on_break and p_date = c.today then 'ON_BREAK'
                  when s.leave in ('MORNING', 'AFTERNOON') then 'HALF_DAY'
                  when private.attendance_late_minutes(s.punch_in_at) > 0 then 'LATE'
                  else 'PRESENT' end
           when s.leave in ('FULL_DAY', 'MORNING') then 'APPROVED_LEAVE'
           when not c.working then case when c.paused then 'HOLIDAY' else 'WEEKLY_OFF' end
           when p_date < c.today then 'ABSENT'
           when p_date > c.today then 'SHIFT_NOT_STARTED'
           when c.now_t < s.day_start then 'SHIFT_NOT_STARTED'
           when c.now_t < s.day_start + make_interval(mins => c.absent_after) then 'NOT_PUNCHED_IN'
           else 'ABSENT' end,
         private.attendance_late_minutes(s.punch_in_at) > 0,
         private.attendance_late_minutes(s.punch_in_at),
         s.punch_in_at, s.punch_out_at, s.day_start, s.day_end, s.leave, s.on_break and p_date = c.today,
         case when s.punch_in_at is null then null
              when s.punch_out_at is null and p_date < c.today then null
              else floor(extract(epoch from (coalesce(s.punch_out_at, p_now) - s.punch_in_at)) / 60)::integer end,
         case when s.out_note like 'Early Punch Out: %' then substr(s.out_note, 18) end,
         s.pending
    from staff s cross join cfg c
$function$
;

CREATE OR REPLACE FUNCTION private.attendance_overview_json(p_date date, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cfg as (
    select coalesce((select absent_after_minutes from public.attendance_settings where id), 60) as absent_after,
           private.office_working_day(p_date) as working,
           private.office_today() as today,
           (p_now at time zone 'Asia/Kolkata')::time as now_t
  ),
  staff as (
    select p.id, p.full_name, private.base_department(p.department_id) as dept,
           coalesce(nullif(p.position, ''), (select pd.designation from public.employee_personal_details pd where pd.profile_id = p.id)) as designation,
           a.punch_in_at, private.attendance_reporting_time() as day_start,
           exists (select 1 from public.leave_requests l where l.employee_id = p.id and l.status = 'APPROVED' and p_date between l.start_date and l.end_date
                     and l.leave_type = 'FULL_DAY') as leave_full,
           exists (select 1 from public.leave_requests l where l.employee_id = p.id and l.status = 'APPROVED' and p_date between l.start_date and l.end_date
                     and l.half_day_shift = 'MORNING') as leave_morning,
           exists (select 1 from public.leave_requests l where l.employee_id = p.id and l.status = 'APPROVED' and p_date between l.start_date and l.end_date
                     and l.half_day_shift = 'AFTERNOON') as leave_afternoon
      from public.profiles p
      left join public.attendance_records a on a.profile_id = p.id and a.attendance_date = p_date
     where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
  ),
  rows as (
    select s.*, (select d.name from public.departments d where d.id = s.dept) as dept_name,
           case
             when s.punch_in_at is not null then 'PRESENT'
             when s.leave_full or s.leave_morning then 'ON_LEAVE'
             when not c.working then 'NOT_MARKED'
             when p_date < c.today then 'ABSENT'
             when p_date = c.today and c.now_t >= (s.day_start + make_interval(mins => c.absent_after)) then 'ABSENT'
             else 'NOT_MARKED' end as category,
           private.attendance_late_minutes(s.punch_in_at) as late_minutes
      from staff s cross join cfg c
  )
  select jsonb_build_object(
    'date', p_date, 'today', (select today from cfg), 'workingDay', (select working from cfg), 'timeZone', 'Asia/Kolkata',
    'absentAfterMinutes', (select absent_after from cfg), 'generatedAt', p_now,
    'reportingTime', to_char(private.attendance_reporting_time(), 'HH24:MI'), 'lateAfter', to_char(private.attendance_late_after(), 'HH24:MI'),
    'graceMinutes', private.attendance_late_grace_minutes(),
    'totals', (select jsonb_build_object('total', count(*), 'present', count(*) filter (where category = 'PRESENT'),
                 'absent', count(*) filter (where category = 'ABSENT'), 'onLeave', count(*) filter (where category = 'ON_LEAVE'),
                 'notMarked', count(*) filter (where category = 'NOT_MARKED'), 'late', count(*) filter (where late_minutes > 0)) from rows),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', dept, 'name', coalesce(dept_name, 'No department'), 'total', n, 'present', present,
                     'absent', absent, 'onLeave', on_leave, 'notMarked', not_marked, 'late', late) order by coalesce(dept_name, '~'))
                   from (select dept, dept_name, count(*) n, count(*) filter (where category = 'PRESENT') present, count(*) filter (where category = 'ABSENT') absent,
                                count(*) filter (where category = 'ON_LEAVE') on_leave, count(*) filter (where category = 'NOT_MARKED') not_marked,
                                count(*) filter (where late_minutes > 0) late
                           from rows group by dept, dept_name) g), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('profileId', id, 'name', full_name, 'designation', designation, 'departmentId', dept,
                 'department', dept_name, 'category', category, 'late', coalesce(late_minutes, 0) > 0, 'lateMinutes', coalesce(late_minutes, 0),
                 'punchInAt', punch_in_at, 'dayStart', to_char(day_start, 'HH24:MI'),
                 'leave', case when leave_full then 'FULL_DAY' when leave_morning then 'MORNING' when leave_afternoon then 'AFTERNOON' end)
               order by case category when 'ABSENT' then 0 when 'NOT_MARKED' then 1 when 'ON_LEAVE' then 2 else 3 end, full_name) from rows), '[]'::jsonb))
$function$
;

CREATE OR REPLACE FUNCTION private.att_day_rows(p_from date, p_to date, p_profiles uuid[])
 RETURNS TABLE(profile_id uuid, day date, status text, scheduled boolean, punch_in_at timestamp with time zone, punch_out_at timestamp with time zone, day_start time without time zone, day_end time without time zone, lunch_start timestamp with time zone, lunch_end timestamp with time zone, break_count integer, break_minutes integer, gross_minutes integer, net_minutes integer, late_minutes integer, early_minutes integer, leave text, holiday text, correction text, incomplete boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with cfg as (select private.office_today() as today, (select s.reminders_paused_on from public.attendance_settings s where s.id) as paused),
  people as (
    select p.id, coalesce(x.joining_date, private.hr_safe_date((select h.joining_date from public.hr_employees h where h.profile_id = p.id limit 1))) as joined,
           private.attendance_reporting_time() as t_in, t.punch_out as t_out
      from public.profiles p
      left join public.employee_personal_details x on x.profile_id = p.id
      left join lateral private.reminder_times(p.id) t on true
     where p.id = any (p_profiles)
  ),
  days as (
    select pe.*, d::date as day, private.office_working_day(d::date) as working,
           (select h.name from public.office_holidays h where h.day = d::date) as holiday_name
      from people pe cross join generate_series(p_from, p_to, interval '1 day') d
  ),
  base as (
    select dy.*, a.punch_in_at, a.punch_out_at,
           (select case when bool_or(l.leave_type = 'FULL_DAY') then 'FULL_DAY' when bool_or(l.half_day_shift = 'MORNING') then 'MORNING'
                        when bool_or(l.half_day_shift = 'AFTERNOON') then 'AFTERNOON' end
              from public.leave_requests l where l.employee_id = dy.id and l.status = 'APPROVED' and dy.day between l.start_date and l.end_date) as leave,
           (select min(l.started_at) from public.attendance_lunches l where l.profile_id = dy.id and l.attendance_date = dy.day) as l_start,
           (select max(l.ended_at) from public.attendance_lunches l where l.profile_id = dy.id and l.attendance_date = dy.day) as l_end,
           (select count(*)::int from public.attendance_lunches l where l.profile_id = dy.id and l.attendance_date = dy.day) as l_count,
           (select coalesce(sum(extract(epoch from (upper(r) - lower(r)))), 0)
              from unnest((select range_agg(tstzrange(greatest(l.started_at, a.punch_in_at), least(coalesce(l.ended_at, a.punch_out_at), a.punch_out_at)))
                             from public.attendance_lunches l
                            where l.profile_id = dy.id and l.attendance_date = dy.day and a.punch_in_at is not null and a.punch_out_at is not null
                              and least(coalesce(l.ended_at, a.punch_out_at), a.punch_out_at) > greatest(l.started_at, a.punch_in_at))) r) as break_secs,
           (select r.status from public.attendance_correction_requests r where r.profile_id = dy.id and r.attendance_date = dy.day
             order by r.created_at desc limit 1) as corr
      from days dy
      left join public.attendance_records a on a.profile_id = dy.id and a.attendance_date = dy.day
  )
  select b.id, b.day,
         case
           when b.joined is not null and b.day < b.joined then 'NOT_JOINED'
           when b.punch_in_at is not null then
             case when b.punch_out_at is null and b.day < c.today then 'MISSING_PUNCH_OUT'
                  when b.punch_out_at is null then 'IN_PROGRESS'
                  when b.leave in ('MORNING', 'AFTERNOON') then 'HALF_DAY'
                  when private.attendance_late_minutes(b.punch_in_at) > 0 then 'LATE'
                  else 'PRESENT' end
           when b.day > c.today then case when b.holiday_name is not null or b.day = c.paused then 'HOLIDAY' when not b.working then 'WEEKLY_OFF' else 'UPCOMING' end
           when b.leave in ('FULL_DAY', 'MORNING') then 'APPROVED_LEAVE'
           when b.holiday_name is not null or b.day = c.paused then 'HOLIDAY'
           when not b.working then 'WEEKLY_OFF'
           when b.day = c.today then 'NOT_STARTED'
           else 'ABSENT' end,
         (b.working and (b.joined is null or b.day >= b.joined)),
         b.punch_in_at, b.punch_out_at, b.t_in, b.t_out,
         b.l_start, b.l_end, b.l_count,
         case when b.punch_out_at is null then null else floor(b.break_secs / 60)::int end,
         case when b.punch_in_at is null or b.punch_out_at is null then null else floor(extract(epoch from (b.punch_out_at - b.punch_in_at)) / 60)::int end,
         case when b.punch_in_at is null or b.punch_out_at is null then null
              else greatest(0, floor((extract(epoch from (b.punch_out_at - b.punch_in_at)) - b.break_secs) / 60))::int end,
         case when b.punch_in_at is null then 0 else private.attendance_late_minutes(b.punch_in_at) end,
         case when b.punch_out_at is null or b.t_out is null then 0
              else greatest(0, floor(extract(epoch from ((b.day + b.t_out) - (b.punch_out_at at time zone 'Asia/Kolkata'))) / 60))::int end,
         b.leave, coalesce(b.holiday_name, case when b.day = c.paused then 'Office closed' end), b.corr,
         (b.punch_in_at is not null and b.punch_out_at is null and b.day < c.today)
    from base b cross join cfg c
$function$
;

CREATE OR REPLACE FUNCTION private.att_statement_people(f jsonb)
 RETURNS TABLE(profile_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_scope uuid := private.att_statement_scope();
  v_depts uuid[] := private.att_uuid_list(f -> 'departmentIds');
  v_teams uuid[] := private.att_uuid_list(f -> 'teamIds');
  v_people uuid[] := private.att_uuid_list(f -> 'profileIds');
  v_status text := coalesce(nullif(f ->> 'employeeStatus', ''), 'ACTIVE');
  v_desig text := nullif(btrim(coalesce(f ->> 'designation', '')), '');
  v_type text := nullif(f ->> 'employmentType', '');
  v_shift text := nullif(f ->> 'shift', '');
begin
  if v_status not in ('ACTIVE', 'INACTIVE', 'ALL') then raise exception 'VALIDATION_ERROR: Unknown employee status.' using errcode = 'P0001'; end if;
  return query
  select p.id from public.profiles p
   where p.role <> 'SUPER_ADMIN' and p.status <> 'REJECTED'
     and (v_scope is null or private.base_department(p.department_id) = v_scope)
     and (cardinality(v_depts) = 0 or private.base_department(p.department_id) = any (select private.base_department(x) from unnest(v_depts) x))
     and (cardinality(v_teams) = 0 or p.team_id = any (v_teams))
     and (cardinality(v_people) = 0 or p.id = any (v_people))
     and (cardinality(v_people) > 0 or v_status = 'ALL' or (v_status = 'ACTIVE') = (p.status = 'ACTIVE'))
     and (v_desig is null or coalesce(nullif(p.position, ''), (select d.designation from public.employee_personal_details d where d.profile_id = p.id), '') ilike v_desig)
     and (v_type is null or coalesce((select h.status from public.hr_employees h where h.profile_id = p.id order by h.created_at limit 1), 'Full-Time') = v_type)
     and (v_shift is null or to_char(private.attendance_reporting_time(), 'HH24:MI') = v_shift);
end $function$
;

CREATE OR REPLACE FUNCTION public.attendance_statement_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_scope uuid := private.att_statement_scope();
begin
  return jsonb_build_object(
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d
                              where d.facet_of is null and (v_scope is null or d.id = v_scope)
                                and exists (select 1 from public.profiles p where private.base_department(p.department_id) = d.id and p.role <> 'SUPER_ADMIN')), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'departmentId', private.base_department(t.department_id)) order by t.name)
                         from public.teams t where v_scope is null or private.base_department(t.department_id) = v_scope), '[]'::jsonb),
    'employees', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'departmentId', private.base_department(p.department_id), 'teamId', p.team_id,
                              'active', p.status = 'ACTIVE', 'designation', coalesce(nullif(p.position, ''), pd.designation)) order by p.full_name)
                             from public.profiles p left join public.employee_personal_details pd on pd.profile_id = p.id
                            where p.role <> 'SUPER_ADMIN' and p.status <> 'REJECTED' and (v_scope is null or private.base_department(p.department_id) = v_scope)), '[]'::jsonb),
    'designations', coalesce((select jsonb_agg(distinct x) from (select coalesce(nullif(p.position, ''), pd.designation) x from public.profiles p
                               left join public.employee_personal_details pd on pd.profile_id = p.id
                              where p.role <> 'SUPER_ADMIN' and (v_scope is null or private.base_department(p.department_id) = v_scope)) y where x is not null), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(distinct to_char(private.attendance_reporting_time(), 'HH24:MI')) from public.profiles p, lateral private.reminder_times(p.id) t
                          where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and (v_scope is null or private.base_department(p.department_id) = v_scope)), '[]'::jsonb),
    'organization', 'Amuwa Corporation', 'timeZone', 'Asia/Kolkata', 'canExport', true);
end $function$
;


revoke all on function private.attendance_team_rows(date, timestamptz), private.attendance_overview_json(date, timestamptz),
  private.att_day_rows(date, date, uuid[]), private.att_statement_people(jsonb) from public, anon, authenticated;
revoke all on function public.attendance_statement_options() from public, anon;
grant execute on function public.attendance_statement_options() to authenticated;

notify pgrst, 'reload schema';

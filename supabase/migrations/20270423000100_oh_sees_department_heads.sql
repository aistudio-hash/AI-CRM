-- =============================================================================
-- An Operations Head (CEO) sees the Department Heads of their own departments and functions.
-- docs/OPERATIONS_HEAD.md, section "Operations Head sees Department Heads (20270423000100)". Safe to run twice. Nothing is deleted, nothing is
-- granted, no person, scope or record is changed: only functions are replaced.
--
-- Root causes (found by running every Operations Head surface as a Sales, a Support and a Sales + Support Operations Head):
--
-- 1. A Department Head WITHOUT a fixed side (profiles.head_division is NULL: "Department Head of both Sales and Support", the Whatsbox shape)
--    was invisible to an Operations Head whose function is only Sales or only Support, in Team attendance (and the "Today" card), Lunch breaks and
--    Attendance corrections. Those three decide with private.scope_covers(viewer, department, private.mms_division_of(person)) and
--    mms_division_of(Department Head) = head_division = NULL, and scope_covers is false for a NULL division when the scope is one function.
--    (Team Leads and Members are never affected: their division is the team's.) The Operations dashboard, "Department Head activity", the Assign
--    page (operations_task_targets), the daily-report hierarchy and the reports already used "head_division is null or = the function"; these
--    surfaces were the odd ones out. New private.oh_supervises_head() states that one rule and the three surfaces use it for Operations Heads.
-- 2. Department attendance (head_attendance_list) and the people the database lets a head read (profiles row-level security,
--    private.can_view_profile), which feed the people lists of tasks, Members and access, search and so on, decided Department Heads by the
--    HEAD'S ACTIVE side only: a Sales Operations Head did not get a Department Head with no side, and a Support Operations Head did get the SALES
--    Department Head of the same department (a leak between functions, not a hiding). For an Operations Head the same rule as in 1 now applies
--    to a Department Head target; for a Department Head, Team Lead and Team Member nothing changes.
--
-- Not changed on purpose: a Department Head's own visibility (they keep exactly what they could see), Operations Heads seeing other Operations
-- Heads (the new rule never adds one), the Super Admin, HR, write powers (a correction is still decided by the same people, only the set of
-- Department Heads an Operations Head may decide for grows by the side-less ones), and every other function.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. The one rule: is this Department Head one of the Operations Head's own (department AND function)?
--    The Operations Head's scopes (private.scopes_of: whole departments, or one function of them, facet departments resolved to their base)
--    against the head's PLACEMENT (home department, head_division). A head with no side works in both functions of the department.
-- ---------------------------------------------------------------------------
create or replace function private.oh_supervises_head(p_viewer uuid, p_head uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles v, public.profiles h
     where v.id = p_viewer and v.status = 'ACTIVE' and v.role = 'DEPARTMENT_HEAD' and v.is_operations_head
       and h.id = p_head and h.status = 'ACTIVE' and h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.department_id is not null
       and exists (select 1 from private.scopes_of(v.id) s
                    where s.department_id = private.base_department(h.department_id)
                      and (s.division is null or h.head_division is null or s.division = h.head_division)))
$$;
revoke all on function private.oh_supervises_head(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Team attendance (and the dashboard card), Lunch breaks and Attendance corrections
-- ---------------------------------------------------------------------------
-- (restated from 20270205000200 with one added alternative)
create or replace function private.attendance_team_visible(p_viewer uuid, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles v, public.profiles p
     where v.id = p_viewer and v.status = 'ACTIVE' and p.id = p_profile and p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
       and (v.role = 'SUPER_ADMIN'
            or private.is_hr_staff_profile(v.id)
            or (v.role = 'DEPARTMENT_HEAD' and p.department_id is not null
                and private.scope_covers(v.id, p.department_id, private.mms_division_of(p.id)))
            -- an Operations Head also sees the Department Heads of their departments and functions that have no fixed side
            or (v.role = 'DEPARTMENT_HEAD' and v.is_operations_head and private.oh_supervises_head(v.id, p.id))
            or (v.role = 'TEAM_HEAD' and v.team_id is not null and p.team_id = v.team_id)))
$$;

-- (restated from 20270205000200 with one added alternative: who may decide a correction is not widened beyond the people the Operations Head sees)
create or replace function private.attendance_can_approve(p_approver uuid, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_approver is distinct from p_profile and exists (
    select 1 from public.profiles v, public.profiles p
     where v.id = p_approver and v.status = 'ACTIVE' and p.id = p_profile
       and (v.role = 'SUPER_ADMIN' or private.is_hr_staff_profile(v.id)
            or (v.role = 'DEPARTMENT_HEAD' and p.role <> 'SUPER_ADMIN' and p.department_id is not null
                and not (p.role = 'DEPARTMENT_HEAD' and not v.is_operations_head)
                and private.scope_covers(v.id, p.department_id, private.mms_division_of(p.id)))
            or (v.role = 'DEPARTMENT_HEAD' and v.is_operations_head and private.oh_supervises_head(v.id, p.id))))
$$;

-- (restated from 20261230000400: the same people plus the side-less Department Heads of an Operations Head's own departments; each row now
--  also says the person's role so the screen can name it)
create or replace function public.attendance_lunch_overview(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  v_all boolean := private.is_hr_staff();
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if not v_all and (me.id is null or me.role <> 'DEPARTMENT_HEAD' or not me.is_operations_head) then
    raise exception 'FORBIDDEN: Not allowed.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'VALIDATION_ERROR: Choose a period of up to three months.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('allowanceMinutes', private.lunch_allowance(), 'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
        'profileId', p.id, 'name', p.full_name, 'role', p.role, 'department', (select d.name from public.departments d where d.id = private.base_department(p.department_id)),
        'date', x.attendance_date,
        'firstStart', x.first_start, 'lastEnd', x.last_end,
        'minutes', private.lunch_minutes(p.id, x.attendance_date),
        'exceededMinutes', greatest(private.lunch_minutes(p.id, x.attendance_date) - private.lunch_allowance(), 0),
        'flagged', private.lunch_minutes(p.id, x.attendance_date) > private.lunch_allowance())
        order by x.attendance_date desc, p.full_name)
      from (select l.profile_id, l.attendance_date, min(l.started_at) as first_start, max(l.ended_at) as last_end
              from public.attendance_lunches l where l.attendance_date between p_from and p_to group by 1, 2) x
      join public.profiles p on p.id = x.profile_id
     where v_all
        or (p.id <> me.id and (exists (
              select 1 from private.scopes_of(me.id) s
               where s.department_id = private.base_department(p.department_id)
                 and (s.division is null
                      or (p.role = 'DEPARTMENT_HEAD' and p.head_division = s.division)
                      or (p.role <> 'DEPARTMENT_HEAD' and p.team_id is not null and private.team_in_division(p.team_id, s.division))))
              or (p.role = 'DEPARTMENT_HEAD' and private.oh_supervises_head(me.id, p.id))))), '[]'::jsonb));
end $$;
revoke all on function public.attendance_lunch_overview(date, date) from public, anon;
grant execute on function public.attendance_lunch_overview(date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Department attendance page (head_attendance_list) and the people a head may read (profiles row-level security)
-- ---------------------------------------------------------------------------
-- The rule for ONE Department Head seen by an Operations Head: only the Operations Head's active function (a Department Head with no side counts
-- for both). NULL = not applicable (the viewer is not an Operations Head, or the person is not a plain Department Head), so every caller
-- keeps its own, unchanged rule for everybody else. (private.active_head_division() is the function of the department the head has open;
-- NULL = both.)
create or replace function private.oh_dh_rule(p_head uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when h.id is not null and me.id is not null and not h.is_operations_head
              then private.active_head_division() is null or h.head_division is null or h.head_division = private.active_head_division() end
    from (select 1) x
    left join public.profiles me on me.id = auth.uid() and me.role = 'DEPARTMENT_HEAD' and me.is_operations_head
    left join public.profiles h on h.id = p_head and h.role = 'DEPARTMENT_HEAD'
$$;
revoke all on function private.oh_dh_rule(uuid) from public, anon, authenticated;

-- (restated from 20261225000100; only the Department Head clause of the head branch: an Operations Head follows private.oh_dh_rule, everybody else the old rule)
create or replace function private.can_view_profile(p_id uuid, p_role public.app_role, p_department_id uuid, p_team_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_id = auth.uid() then true
    when private.my_role() = 'SUPER_ADMIN' then true
    when private.my_role() = 'DEPARTMENT_HEAD' then p_department_id = private.my_department_id() and private.sales_scope_team(p_team_id)
      -- the Support-side head of the same department is not part of the Sales head's people; an Operations Head sees the heads of their function
      and (p_role <> 'DEPARTMENT_HEAD'
           or coalesce(private.oh_dh_rule(p_id), not private.is_sales_head() or exists (select 1 from public.profiles h where h.id = p_id and h.head_division = 'SALES')))
    -- the team's leads and the department's heads, and of the team's members only the lead's own (a Team Lead) or the colleagues under the
    -- same Team Lead (a Team Member): not another Team Lead's people, although they share the team
    when private.my_role() = 'TEAM_HEAD' then
      (p_team_id = private.my_team_id() and (p_role <> 'TEAM_MEMBER' or private.led_by(auth.uid(), p_id)))
      or (p_role = 'DEPARTMENT_HEAD' and p_department_id = private.my_department_id())
    when private.my_role() = 'TEAM_MEMBER' then
      (p_team_id = private.my_team_id() and (p_role <> 'TEAM_MEMBER' or private.direct_lead_of(p_id) = private.direct_lead_of(auth.uid())))
      or (p_role = 'DEPARTMENT_HEAD' and p_department_id = private.my_department_id())
    else false
  end
$$;

-- (restated from 20270125000100; one added condition: an Operations Head is listed the Department Heads of their open function only)
create or replace function private.head_attendance_rows(p_dept uuid, p_date date)
returns table (profile_id uuid, name text, role text, designation text, team text, punch_in_at timestamptz, punch_out_at timestamptz,
               leave_id uuid, leave_type text, half_day_shift text, status text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.role::text,
         coalesce(nullif(p.position, ''), private.employee_snapshot(p.id) ->> 'designation'),
         (select t.name from public.teams t where t.id = p.team_id),
         a.punch_in_at, a.punch_out_at, l.id, l.leave_type, l.half_day_shift,
         case when a.punch_in_at is not null then 'PRESENT' when l.id is not null then 'ON_LEAVE' else 'ABSENT' end
    from public.profiles p
    left join public.attendance_records a on a.profile_id = p.id and a.attendance_date = p_date
    left join lateral (select x.id, x.leave_type, x.half_day_shift from public.leave_requests x
                        where x.employee_id = p.id and x.status = 'APPROVED' and p_date between x.start_date and x.end_date
                        order by x.created_at desc limit 1) l on true
   where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
     and private.base_department(p.department_id) = private.base_department(p_dept)
     and private.sales_scope_team(p.team_id)
     and (p.role <> 'DEPARTMENT_HEAD' or coalesce(private.oh_dh_rule(p.id), true))
$$;

notify pgrst, 'reload schema';

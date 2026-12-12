-- Task Reports > View Report: one employee's submitted daily reports, in full, for the person who manages them.
--
-- NEW function only. No table, column, policy, trigger or existing function is created, changed or dropped, and nothing is deleted; the daily
-- report workflow (work_report_save / work_report_submit / work_report_edit_resubmit) and the task completion figures are untouched.
-- Safe to run twice (create or replace + revoke / grant). Paste it as one script in the Supabase SQL editor.
--
-- Who may read what (the database decides; the browser sends only the employee's id and a date range):
--   Superadmin ........ every employee's reports (AI Studio keeps its own report table and its own screens)
--   Operations Head ... the employees of the departments (and the sales / support side) they are in charge of
--   Department Head ... the Team Leads and Team Members of the departments they head (their division and team scope as well)
--   Team Lead ......... their own Team Members
--   Anybody else (Team Member, HR as such, client, anonymous) .... FORBIDDEN
-- It is exactly the set of people the Daily Reports hierarchy screen already lists for that role (private.daily_report_people()), and every
-- report is checked again with the row rule the existing screens use to open one report (private.can_view_report()). A person can also read
-- their own reports. Drafts are never returned.
--
-- The content is the live row of work_reports: a report that its author edited and resubmitted (work_report_edit_resubmit) is the same row with the
-- new text, so the latest saved content is what is shown. A report written without an assigned task is a work_reports row like any other, and is
-- returned too (nothing here joins the task tables).

create or replace function public.employee_daily_reports(
  p_employee uuid,
  p_from date default null,
  p_to date default null,
  p_limit integer default 30,
  p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_level text := private.report_level();
  v_limit integer := coalesce(p_limit, 30);
  v_offset integer := coalesce(p_offset, 0);
  v_emp public.profiles;
  v_dept text;
  v_team text;
  v_rows jsonb;
  v_n integer;
begin
  if v_level is null or v_level not in ('TEAM_LEAD', 'DEPARTMENT_HEAD', 'OPERATIONS_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only Team Leads, Department Heads, Operations Heads and the Superadmin can read their team''s daily reports.' using errcode = '42501';
  end if;
  if p_employee is null then
    raise exception 'VALIDATION_ERROR: Choose the employee.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'VALIDATION_ERROR: The period must end on or after its start.' using errcode = 'P0001';
  end if;
  if v_limit < 1 or v_limit > 100 or v_offset < 0 then
    raise exception 'VALIDATION_ERROR: Choose a page size from 1 to 100.' using errcode = 'P0001';
  end if;

  -- the person must be in the caller's own reporting line (or be the caller); the same message for "not found" and "not yours", so ids cannot be probed
  if p_employee is distinct from auth.uid()
     and not exists (select 1 from private.daily_report_people() x where x.person_id = p_employee) then
    raise exception 'FORBIDDEN: You can open daily reports only for the people who report to you.' using errcode = '42501';
  end if;

  select * into v_emp from public.profiles where id = p_employee;
  if v_emp.id is null then
    raise exception 'FORBIDDEN: You can open daily reports only for the people who report to you.' using errcode = '42501';
  end if;
  select d.name into v_dept from public.departments d where d.id = private.base_department(v_emp.department_id);
  select t.name into v_team from public.teams t where t.id = v_emp.team_id;

  -- latest report first; one more row than asked for tells the screen whether there is a next page without counting them all
  with page as (
    select r.*
      from public.work_reports r
     where r.author_id = p_employee
       and r.status <> 'DRAFT'
       and (p_from is null or r.report_date >= p_from)
       and (p_to is null or r.report_date <= p_to)
       -- the same row check as opening the report: never more than the caller may read
       and private.can_view_report(r)
     order by r.report_date desc, coalesce(r.submitted_at, r.updated_at) desc, r.id desc
     offset v_offset limit v_limit + 1)
  select count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'reportDate', g.report_date, 'title', g.title, 'status', g.status, 'revision', g.revision,
           'workCompleted', nullif(btrim(coalesce(g.content ->> 'workCompleted', '')), ''),
           'workPending', nullif(btrim(coalesce(g.content ->> 'pendingWork', '')), ''),
           'additionalNote', nullif(btrim(coalesce(g.content ->> 'remarks', '')), ''),
           'submittedAt', coalesce(g.first_submitted_at, g.submitted_at),
           'lastEditedAt', g.last_edited_at, 'editCount', g.edit_count,
           'assignedTaskCount', case when jsonb_typeof(g.content -> 'assignedTasks') = 'array' then jsonb_array_length(g.content -> 'assignedTasks') else 0 end)
           order by g.report_date desc, coalesce(g.submitted_at, g.updated_at) desc, g.id desc) filter (where g.rn <= v_limit), '[]'::jsonb)
    into v_n, v_rows
    from (select p.*, row_number() over (order by p.report_date desc, coalesce(p.submitted_at, p.updated_at) desc, p.id desc) as rn from page p) g;

  return jsonb_build_object(
    'employee', jsonb_build_object(
      'id', v_emp.id, 'name', v_emp.full_name, 'designation', nullif(v_emp."position", ''),
      'department', v_dept, 'team', v_team,
      'level', case v_emp.role when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end),
    'from', p_from, 'to', p_to, 'offset', v_offset, 'limit', v_limit,
    'hasMore', v_n > v_limit,
    'reports', v_rows);
end $$;
revoke all on function public.employee_daily_reports(uuid, date, date, integer, integer) from public, anon;
grant execute on function public.employee_daily_reports(uuid, date, date, integer, integer) to authenticated;

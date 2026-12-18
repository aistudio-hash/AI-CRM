-- =============================================================================
-- HR > Daily Reports: a Department dropdown (and the list of departments for it).
-- Run after 20270509000100. Safe to run twice; nothing is deleted; no table or column changes.
--
-- public.hr_daily_reports (20270509000100) gets one more argument, p_department (a department of that side, or null for all of them), and answers
-- with the departments of the side HR may pick ('departments'). The old seven-argument function is dropped first: PostgREST cannot
-- choose between two functions of the same name that differ only by a defaulted argument. The old code (which does not send p_department) and the new
-- code both work with the new function. Everything else (HR scope, drafts never returned, Department Head side) is as before.
-- =============================================================================
drop function if exists public.hr_daily_reports(text, date, date, text, uuid, integer, integer);

create or replace function public.hr_daily_reports(
  p_division text,
  p_from date default null,
  p_to date default null,
  p_designation text default null,
  p_employee uuid default null,
  p_limit integer default 25,
  p_offset integer default 0,
  p_department uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date := coalesce(p_from, v_today - 29);
  v_to date := coalesce(p_to, v_today);
  v_limit integer := coalesce(p_limit, 25);
  v_offset integer := coalesce(p_offset, 0);
  v_central boolean;
  v_scope uuid;
  v_rows jsonb;
  v_people jsonb;
  v_depts jsonb;
  v_n integer;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not private.croc_hr_can_read() then
    raise exception 'FORBIDDEN: Only HR can open the Sales and Support daily reports here.' using errcode = '42501';
  end if;
  if p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  if p_designation is not null and p_designation not in ('DEPARTMENT_HEAD', 'TEAM_LEAD', 'MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose Department Head, Team Lead or Team Member.' using errcode = 'P0001';
  end if;
  if v_to < v_from or v_to - v_from > 366 then
    raise exception 'VALIDATION_ERROR: Choose a period of at most one year, ending on or after its start.' using errcode = 'P0001';
  end if;
  if v_limit < 1 or v_limit > 100 or v_offset < 0 then
    raise exception 'VALIDATION_ERROR: Choose a page size from 1 to 100.' using errcode = 'P0001';
  end if;
  -- central HR reads every department; a Department HR only their own
  v_central := (select private.is_hr_leadership());
  v_scope := case when v_central then null else private.base_department((select private.department_hr_scope())) end;

  -- the people of this side HR may read (for the Employee Name filter)
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', q.full_name, 'designation', q.kind, 'departmentName', q.dept) order by q.full_name), '[]'::jsonb)
    into v_people
    from (
      select p.id, p.full_name, d.name as dept, d.id as dept_id,
             case p.role when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end as kind
        from public.profiles p
        left join public.teams t on t.id = p.team_id
        left join public.departments d on d.id = private.base_department(coalesce(t.department_id, p.department_id))
       where p.status = 'ACTIVE' and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')
         and (v_central or private.base_department(coalesce(t.department_id, p.department_id)) = v_scope)
         and (p_department is null or private.base_department(coalesce(t.department_id, p.department_id)) = private.base_department(p_department))
         and (p_designation is null or p_designation = case p.role when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end)
         and case when p.role = 'DEPARTMENT_HEAD'
                  then coalesce(
                         case when exists (select 1 from public.department_access da where da.profile_id = p.id and da.division::text in ('SALES', 'SUPPORT'))
                              then exists (select 1 from public.department_access da where da.profile_id = p.id and da.division::text = p_division) end,
                         case when p.head_division::text in ('SALES', 'SUPPORT') then p.head_division::text = p_division end,
                         true)
                  else t.division::text = p_division end
    ) q;

  -- the departments of this side HR may pick (not narrowed by the department or the designation chosen)
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name), '[]'::jsonb)
    into v_depts
    from (
      select distinct d.id, d.name
        from public.profiles p
        left join public.teams t on t.id = p.team_id
        join public.departments d on d.id = private.base_department(coalesce(t.department_id, p.department_id))
       where p.status = 'ACTIVE' and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')
         and (v_central or d.id = v_scope)
         and case when p.role = 'DEPARTMENT_HEAD'
                  then coalesce(
                         case when exists (select 1 from public.department_access da where da.profile_id = p.id and da.division::text in ('SALES', 'SUPPORT'))
                              then exists (select 1 from public.department_access da where da.profile_id = p.id and da.division::text = p_division) end,
                         case when p.head_division::text in ('SALES', 'SUPPORT') then p.head_division::text = p_division end,
                         true)
                  else t.division::text = p_division end
    ) x;

  with base as (
    select r.*, t.name as team_name, d.name as dept_name, pr."position" as position_label,
           case when r.kind = 'DEPARTMENT_HEAD'
                then coalesce(nullif(array(select distinct da.division::text from public.department_access da where da.profile_id = r.author_id and da.division::text in ('SALES', 'SUPPORT')), '{}'::text[]),
                              case when pr.head_division::text in ('SALES', 'SUPPORT') then array[pr.head_division::text] end,
                              array['SALES', 'SUPPORT'])
                else array[t.division::text] end as divs
      from public.work_reports r
      left join public.teams t on t.id = r.team_id
      left join public.profiles pr on pr.id = r.author_id
      left join public.departments d on d.id = private.base_department(r.department_id)
     where r.status <> 'DRAFT' and r.period_type = 'DAILY'
       and r.report_date between v_from and v_to
       and (v_central or private.base_department(r.department_id) = v_scope)
       and (p_department is null or private.base_department(r.department_id) = private.base_department(p_department))
       and (p_designation is null or r.kind = p_designation)
       and (p_employee is null or r.author_id = p_employee)
  ), page as (
    -- one more row than asked for tells the screen whether there is a next page without counting them all
    select b.*, row_number() over (order by b.report_date desc, coalesce(b.submitted_at, b.updated_at) desc, b.id desc) as rn
      from (select * from base x where p_division = any (x.divs)
             order by x.report_date desc, coalesce(x.submitted_at, x.updated_at) desc, x.id desc
            offset v_offset limit v_limit + 1) b)
  select count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'employeeId', g.author_id, 'employeeName', g.author_name,
           'designation', coalesce(nullif(btrim(g.position_label), ''), case g.kind when 'DEPARTMENT_HEAD' then 'Department Head' when 'TEAM_LEAD' then 'Team Lead' else 'Team Member' end),
           'level', g.kind, 'departmentName', g.dept_name, 'teamName', g.team_name,
           'reportDate', g.report_date, 'status', g.status, 'submittedAt', g.submitted_at,
           'workCompleted', nullif(btrim(coalesce(g.content ->> 'workCompleted', '')), ''),
           'workPending', nullif(btrim(coalesce(g.content ->> 'pendingWork', '')), ''),
           'additionalNote', nullif(btrim(coalesce(g.content ->> 'remarks', '')), ''))
           order by g.rn) filter (where g.rn <= v_limit), '[]'::jsonb)
    into v_n, v_rows
    from page g;

  return jsonb_build_object('division', p_division, 'from', v_from, 'to', v_to, 'offset', v_offset, 'limit', v_limit, 'hasMore', v_n > v_limit,
                            'departments', v_depts, 'people', v_people, 'reports', v_rows);
end $$;
revoke all on function public.hr_daily_reports(text, date, date, text, uuid, integer, integer, uuid) from public, anon;
grant execute on function public.hr_daily_reports(text, date, date, text, uuid, integer, integer, uuid) to authenticated;

notify pgrst, 'reload schema';

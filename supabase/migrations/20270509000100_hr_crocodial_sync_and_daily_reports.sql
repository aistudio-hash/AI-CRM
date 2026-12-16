-- =============================================================================
-- (1) Crocodial Activity > "Sync All Employee Data" for HR, and (2) HR > Daily Reports (Sales / Support).
-- Run after 20270507000100. Safe to run twice; no temporary tables; nothing is deleted; no table or column changes meaning.
--
-- 1. HR can ask for the same read the employees' "Sync My Data" and the heads' "Sync Department Data" make: a new refresh scope 'HR' covers every
--    connected employee HR may read (central HR: all departments, Sales and Support; a Department HR: their own department), through the
--    existing croc_refresh_request. One account-level read per Crocodial connection serves everybody (as for the other scopes: a read already
--    running is joined, one completed in the last 2 minutes is not repeated); the existing sync code and mapping rules do the writing, so no record
--    is duplicated and only APPROVED employee mappings are read. croc_hr_sync_status adds the per-employee result of a request.
--    croc_refresh_people / croc_refresh_request below are copies of 20270204000100 changed where marked (20270509000100).
-- 2. hr_daily_reports: HR reads the submitted daily reports of the Sales or Support people (Department Heads, Team Leads, Team Members) from
--    work_reports (the table the existing daily report screens use), with employee, designation and date filters. Read-only; drafts are never
--    returned; no approval is needed (a submitted report is visible as soon as it is submitted).
-- =============================================================================

alter table public.crocodial_refresh_requests drop constraint if exists crocodial_refresh_requests_scope_check;
alter table public.crocodial_refresh_requests add constraint crocodial_refresh_requests_scope_check check (scope in ('SELF', 'TEAM', 'DEPARTMENT', 'ALL', 'HR'));

-- copy of 20270204000100's private.croc_refresh_people, changed where marked
create or replace function private.croc_refresh_people(p_scope text, p_department uuid default null)
returns table (profile_id uuid, connection_id uuid, department_id uuid)
language sql stable security definer set search_path = '' as $$
  select distinct m.profile_id, m.connection_id, m.department_id
    from public.crocodial_employee_mappings m
    join public.profiles p on p.id = m.profile_id and p.status = 'ACTIVE'
    join public.crocodial_connections c on c.id = m.connection_id and c.enabled
    join public.crocodial_department_links l on l.connection_id = m.connection_id and l.department_id = m.department_id and l.division = m.division and l.enabled
    join public.crocodial_rollout ro on ro.department_id = m.department_id and ro.division = m.division and ro.allowed
   where private.croc_caller_active()
     and m.status = 'APPROVED' and m.ended_at is null and m.effective_from is not null and m.effective_from <= now()
     -- (20270509000100) HR's own scope reads whom HR may see (central HR: everyone; a Department HR: their own department); the other scopes as before
     and case when p_scope = 'HR' then private.croc_hr_can_read() and private.croc_report_visible(m.profile_id, m.department_id, m.division)
              else private.croc_can_view(m.profile_id, m.department_id, m.division) end
     and case p_scope
           when 'SELF' then m.profile_id = auth.uid()
           when 'TEAM' then private.my_role() = 'TEAM_HEAD' and m.profile_id <> auth.uid()
           when 'DEPARTMENT' then private.my_role() in ('DEPARTMENT_HEAD', 'SUPER_ADMIN') and p_department is not null and m.department_id = p_department
           when 'ALL' then private.my_role() in ('DEPARTMENT_HEAD', 'SUPER_ADMIN')
           when 'HR' then m.profile_id <> auth.uid()
           else false end
$$;

-- copy of 20270204000100's public.croc_refresh_request, changed where marked
create or replace function public.croc_refresh_request(p_scope text, p_department uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_last public.crocodial_refresh_requests;
  r public.crocodial_refresh_requests;
  v_conns uuid[];
  v_people integer;
  v_kick uuid[] := '{}';
  v_joined boolean := false;
  c public.crocodial_connections;
  f record;
  v_outcome text;
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not private.croc_caller_active() then
    raise exception 'FORBIDDEN: Your account is not active.' using errcode = '42501';
  end if;
  if p_scope is null or p_scope not in ('SELF', 'TEAM', 'DEPARTMENT', 'ALL', 'HR') then
    raise exception 'VALIDATION_ERROR: Unknown refresh scope.' using errcode = '22023';
  end if;
  if p_scope = 'HR' and not private.croc_hr_can_read() then
    raise exception 'FORBIDDEN: Only HR can synchronise every employee''s Crocodial data.' using errcode = '42501';
  end if;
  if p_scope = 'DEPARTMENT' and p_department is null then
    raise exception 'VALIDATION_ERROR: Choose a department.' using errcode = '22023';
  end if;
  if p_scope <> 'DEPARTMENT' then
    p_department := null;
  end if;

  select array_agg(distinct x.connection_id), count(distinct x.profile_id) into v_conns, v_people
    from private.croc_refresh_people(p_scope, p_department) x;
  if coalesce(v_people, 0) = 0 then
    raise exception '%', case p_scope
      when 'SELF' then 'NOT_FOUND: Your Crocodial account is not connected to Amuwa CRM. Contact your administrator.'
      when 'TEAM' then 'NOT_FOUND: None of your team members is connected to Crocodial.'
      when 'HR' then 'NOT_FOUND: No employee is connected to Crocodial yet. The Super Admin approves each employee''s Crocodial account in Crocodial Integration.'
      else 'NOT_FOUND: Nobody you oversee here is connected to Crocodial.' end using errcode = 'P0002';
  end if;

  -- the same request again within 30 seconds: the earlier one is returned (a double click never queues twice)
  select * into v_last from public.crocodial_refresh_requests
   where requested_by = v_me and scope = p_scope and department_id is not distinct from p_department and requested_at > now() - interval '30 seconds'
   order by requested_at desc limit 1;
  if v_last.id is not null then
    return private.croc_refresh_json(v_last) || jsonb_build_object('repeated', true, 'kick', '[]'::jsonb);
  end if;

  -- one read per connection for everybody: join a read that is running or was asked for in the last minute; skip one completed in the
  -- last 2 minutes; otherwise ask for one (the row lock makes simultaneous clicks queue once)
  for c in select * from public.crocodial_connections where id = any(v_conns) order by id for update loop
    select * into f from private.croc_connection_freshness(c.id);
    if f.o_running or c.refresh_requested_at > now() - interval '1 minute' or c.last_manual_sync_at > now() - interval '1 minute' then
      v_joined := true;
    elsif f.o_last_ok > now() - interval '2 minutes' and not f.o_in_progress then
      null;
    else
      update public.crocodial_connections set refresh_requested_at = now() where id = c.id;
      v_kick := v_kick || c.id;
    end if;
  end loop;
  v_outcome := case when cardinality(v_kick) > 0 then 'QUEUED' when v_joined then 'JOINED' else 'UP_TO_DATE' end;

  insert into public.crocodial_refresh_requests (requested_by, scope, department_id, connection_ids, people, outcome)
  values (v_me, p_scope, p_department, v_conns, v_people, v_outcome) returning * into r;
  perform private.write_audit('CROCODIAL_REFRESH_REQUESTED', 'crocodial_refresh_request', r.id, p_department, null,
    jsonb_build_object('scope', p_scope, 'people', v_people, 'connections', cardinality(v_conns), 'outcome', v_outcome));
  return private.croc_refresh_json(r) || jsonb_build_object('repeated', false, 'kick', to_jsonb(v_kick));
end $$;

revoke all on function public.croc_refresh_request(text, uuid) from public, anon;
grant execute on function public.croc_refresh_request(text, uuid) to authenticated;

-- the per-employee result of one request (the connection's state for each connected employee HR may read); for the person who asked (or the Super Admin)
create or replace function public.croc_hr_sync_status(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.crocodial_refresh_requests;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  select * into r from public.crocodial_refresh_requests where id = p_id and scope = 'HR';
  if r.id is null or not (r.requested_by = auth.uid() or private.my_role() = 'SUPER_ADMIN') then
    raise exception 'NOT_FOUND: Synchronisation request not found.' using errcode = 'P0002';
  end if;
  return private.croc_refresh_json(r) || jsonb_build_object('employees', coalesce((
    select jsonb_agg(jsonb_build_object(
             'profileId', x.profile_id, 'name', p.full_name, 'departmentName', d.name,
             'state', case when r.outcome = 'UP_TO_DATE' then 'UP_TO_DATE'
                           when f.o_last_ok is null and not f.o_running then 'NOT_SYNCED'
                           else private.croc_refresh_connection_state(x.connection_id, r.requested_at) end,
             'lastSyncAt', f.o_last_ok) order by d.name, p.full_name)
      from private.croc_refresh_people('HR') x
      join public.profiles p on p.id = x.profile_id
      left join public.departments d on d.id = x.department_id
      cross join lateral private.croc_connection_freshness(x.connection_id) f), '[]'::jsonb));
end $$;
revoke all on function public.croc_hr_sync_status(uuid) from public, anon;
grant execute on function public.croc_hr_sync_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. HR > Daily Reports: the submitted daily reports of one side (Sales or Support)
-- ---------------------------------------------------------------------------
-- A Department Head's side: the sides in department_access, else head_division, else (not specified) both. A Team Lead's and a Team Member's: their team's.
create or replace function public.hr_daily_reports(
  p_division text,
  p_from date default null,
  p_to date default null,
  p_designation text default null,
  p_employee uuid default null,
  p_limit integer default 25,
  p_offset integer default 0)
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
      select p.id, p.full_name, d.name as dept,
             case p.role when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end as kind
        from public.profiles p
        left join public.teams t on t.id = p.team_id
        left join public.departments d on d.id = private.base_department(coalesce(t.department_id, p.department_id))
       where p.status = 'ACTIVE' and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')
         and (v_central or private.base_department(coalesce(t.department_id, p.department_id)) = v_scope)
         and (p_designation is null or p_designation = case p.role when 'DEPARTMENT_HEAD' then 'DEPARTMENT_HEAD' when 'TEAM_HEAD' then 'TEAM_LEAD' else 'MEMBER' end)
         and case when p.role = 'DEPARTMENT_HEAD'
                  then coalesce(
                         case when exists (select 1 from public.department_access da where da.profile_id = p.id and da.division::text in ('SALES', 'SUPPORT'))
                              then exists (select 1 from public.department_access da where da.profile_id = p.id and da.division::text = p_division) end,
                         case when p.head_division::text in ('SALES', 'SUPPORT') then p.head_division::text = p_division end,
                         true)
                  else t.division::text = p_division end
    ) q;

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
                            'people', v_people, 'reports', v_rows);
end $$;
revoke all on function public.hr_daily_reports(text, date, date, text, uuid, integer, integer) from public, anon;
grant execute on function public.hr_daily_reports(text, date, date, text, uuid, integer, integer) to authenticated;

notify pgrst, 'reload schema';

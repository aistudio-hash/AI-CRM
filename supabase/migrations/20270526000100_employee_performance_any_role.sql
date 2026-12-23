-- =============================================================================
-- Employee Performance: every employee in the filter, and a reporting job role HR may choose for one employee.
--
-- 20270507000100 lists only people whose designation is known (Telecaller, Business Associate, Sales Executive) and who have a team and a
-- department. HR asked for the Employee Name list to hold everyone they may see, whatever their designation, and for the report to be shown
-- for a job role HR chooses when an employee's designation is missing or is not the one to report on. The choice is for that report only:
-- nothing is written, the employee's designation stays as it is.
--
-- Adds (read-only, nothing else changes; perf_report and perf_options stay as they are, so the code works before and after this is run):
--   private.perf_people(department, profile)  every ACTIVE person the caller may see (perf_visible: the same rule as the reports), with the
--                                              designation the CRM records for them, or null. Only HR and the Super Admin get the people
--                                              without a designation, team or department; every other role gets exactly perf_roster's people
--                                              (perf_visible lets a Sales Department Head see their whole department, Support included, and
--                                              perf_roster's designation rule is what kept those out)
--   public.perf_options_all()                 the filter choices: departments and every such person
--   public.perf_report_as(..., p_as)          perf_report, except that one chosen employee is reported as p_as (or their own designation);
--                                              without an employee it is exactly perf_report (the same roster, the same figures)
--
-- Safe to run twice. Run it after 20270507000100, then `notify pgrst, 'reload schema';` (included below).
-- =============================================================================

create or replace function private.perf_people(p_department uuid, p_profile uuid)
returns table (profile_id uuid, full_name text, designation text, department_id uuid, department_name text, team_name text)
language sql stable security definer set search_path = '' as $$
  with everyone as (select coalesce(private.croc_hr_can_read(), false) or private.my_role() = 'SUPER_ADMIN' as ok)
  select r.profile_id, r.full_name, r.designation, r.department_id, r.department_name, r.team_name
    from (
      select p.id as profile_id, p.full_name, private.perf_designation(p.role::text, p.sales_sub_role::text, t.division::text) as designation,
             p.department_id, d.name as department_name, t.name as team_name, t.id as team_id
        from public.profiles p
        left join public.teams t on t.id = p.team_id
        left join public.departments d on d.id = p.department_id
       where p.status = 'ACTIVE'
         and (p_department is null or p.department_id = p_department)
         and (p_profile is null or p.id = p_profile)) r, everyone
   where (everyone.ok or (r.designation is not null and r.team_id is not null and r.department_id is not null))
     and private.perf_visible(r.profile_id, r.department_id)
$$;
revoke all on function private.perf_people(uuid, uuid) from public, anon, authenticated;

create or replace function public.perf_options_all()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  return (
    with r as (select * from private.perf_people(null, null))
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name) order by department_name)
                                 from (select distinct department_id, department_name from r where department_id is not null) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'departmentId', department_id,
                                                                 'departmentName', department_name, 'designation', designation) order by full_name) from r), '[]'::jsonb))
  );
end $$;
revoke all on function public.perf_options_all() from public, anon;
grant execute on function public.perf_options_all() to authenticated;

-- The report body below is perf_report's (20270507000100) with two differences: the roster of one chosen employee comes from perf_people with the
-- reporting job role applied, and a person without a department is kept (departmentName 'No department', left out of the department figures).
-- Keep the two in step if perf_report's figures change.
create or replace function public.perf_report_as(p_from date default null, p_to date default null, p_department uuid default null,
                                                 p_designation text default null, p_profile uuid default null, p_as text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  w record;
  r record;
  v_people jsonb := '[]'::jsonb;
  v_ids jsonb := '{}'::jsonb;
  v_missing boolean := false;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if (p_designation is not null and p_designation not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'))
     or (p_as is not null and p_as not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE')) then
    raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate or Sales Executive.' using errcode = '22023';
  end if;
  if p_as is not null and p_profile is null then
    raise exception 'VALIDATION_ERROR: Choose the employee to report as this job role.' using errcode = '22023';
  end if;
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);

  for r in
    select x.profile_id, x.full_name, x.designation, x.assigned, x.department_id, x.department_name, x.team_name
      from (select pp.profile_id, pp.full_name, coalesce(p_as, pp.designation) as designation, pp.designation as assigned,
                   pp.department_id, coalesce(pp.department_name, 'No department') as department_name, pp.team_name
              from private.perf_people(p_department, p_profile) pp
             where p_profile is not null
            union all
            select ro.profile_id, ro.full_name, ro.designation, ro.designation, ro.department_id, ro.department_name, ro.team_name
              from private.perf_roster(p_department, p_designation, null) ro
             where p_profile is null) x
  loop
    if r.designation is null then
      v_missing := true;  -- the chosen employee has no designation and no job role was chosen: say so, report nothing
      continue;
    end if;
    if p_profile is not null and p_designation is not null and r.designation <> p_designation then
      continue;
    end if;
    v_people := v_people || jsonb_build_object('profileId', r.profile_id, 'name', r.full_name, 'designation', r.designation, 'assignedDesignation', r.assigned,
      'departmentId', r.department_id, 'departmentName', r.department_name, 'teamName', r.team_name,
      'metrics', private.perf_employee(r.profile_id, r.designation, w.o_from, w.o_to));
    if r.department_id is not null then
      v_ids := jsonb_set(v_ids, array[r.department_id::text], coalesce(v_ids -> r.department_id::text, '[]'::jsonb) || to_jsonb(r.profile_id::text), true);
    end if;
  end loop;

  return (
    with ppl as (select x, x ->> 'departmentId' as did, x ->> 'departmentName' as dkey, x ->> 'designation' as des from jsonb_array_elements(v_people) x),
    tot as (
      select dkey, des, k, case when count(v) = 0 then null else sum(v) end as t, count(*) filter (where v is null) as missing
        from (select dkey, des, k, (x -> 'metrics' ->> k)::numeric as v from ppl, jsonb_object_keys(x -> 'metrics') k) q group by dkey, des, k),
    sec as (select dkey, des, max(did) as did, count(*) as n from ppl group by dkey, des)
    select jsonb_build_object(
      'from', w.o_from, 'to', w.o_to, 'timezone', 'Asia/Kolkata', 'generatedAt', now(),
      'filters', jsonb_build_object('departmentId', p_department, 'designation', p_designation, 'profileId', p_profile, 'reportAs', p_as),
      'caller', jsonb_build_object('id', me.id, 'name', me.full_name),
      'hasData', exists (select 1 from sec),
      'missingRole', v_missing,
      'sections', coalesce((select jsonb_agg(jsonb_build_object(
          'departmentId', did, 'departmentName', dkey, 'designation', des, 'employeeCount', n,
          'employees', (select jsonb_agg(p2.x order by p2.x ->> 'name') from ppl p2 where p2.dkey = sec.dkey and p2.des = sec.des),
          'totals', (select jsonb_object_agg(t.k, t.t) from tot t where t.dkey = sec.dkey and t.des = sec.des),
          'unavailable', (select jsonb_object_agg(t.k, t.missing) from tot t where t.dkey = sec.dkey and t.des = sec.des)
        ) order by dkey, case des when 'TELECALLER' then 1 when 'BUSINESS_ASSOCIATE' then 2 else 3 end) from sec), '[]'::jsonb),
      'departments', coalesce((select jsonb_agg(jsonb_build_object('departmentId', d.did, 'departmentName', d.dname,
          'once', private.perf_department_once(array(select jsonb_array_elements_text(v_ids -> d.did)::uuid), w.o_from, w.o_to)) order by d.dname)
        from (select did, max(dkey) as dname from sec where did is not null group by did) d), '[]'::jsonb))
  );
end $$;
revoke all on function public.perf_report_as(date, date, uuid, text, uuid, text) from public, anon;
grant execute on function public.perf_report_as(date, date, uuid, text, uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- Sales JOB ROLE, kept apart from the organisational hierarchy.
--
-- Two different things were being mixed on the reporting screens:
--   * the HIERARCHY role (profiles.role): Department Head, Team Lead (TEAM_HEAD), Team Member. It decides management and permissions.
--   * the OPERATIONAL job role: Telecaller, Business Associate, Sales Executive. It decides which performance figures a Sales person is reported on.
-- Until now the job role lived only in profiles.sales_sub_role, which exists only for Team Members of a Sales team (the profiles trigger clears it for
-- everyone else), so a Team Lead (for example Sushant) could not be a Sales Executive without being turned into a Team Member.
--
-- This migration:
--   1. adds profiles.job_role (nullable; TELECALLER / BUSINESS_ASSOCIATE / SALES_EXECUTIVE). It changes no permission, dashboard or hierarchy role;
--   2. adds private.job_role_of(): the effective job role. A Team Member of a Sales team keeps being derived from sales_sub_role exactly as before
--      (that column still drives the Telecaller / Business Associate dashboards and routing, so it stays the source for them and can never disagree
--      with the report); anyone else in a Sales team (a Team Lead, a Department Head) uses profiles.job_role; Support people have none;
--   3. makes HR > Employee Performance (private.perf_roster, private.perf_people) read that effective job role: the same three roles, the same filters;
--   4. makes HR > Crocodial Activity read it: private.croc_report_roster / croc_report_core / croc_hr_activity gain a job-role filter (p_job_role)
--      and every person of the report gains "jobRole". The Designation filter (hierarchy) is unchanged and is still used for Support;
--   5. replaces private.apply_sales_team_job_roles() (20270601000100, which refused Team Leads) with private.apply_sales_job_roles(): a guarded,
--      two-step (preview, then apply) update of one Sales department. It changes NO data when this migration is run.
--
-- Nothing is deleted. Old code keeps working before this is run (the screens send the job-role filter only when one is chosen); the job-role dropdown
-- needs this migration. Safe to run twice. Run after 20270601000100_sales_team_job_roles.sql. Not callable by the app.
-- =============================================================================

alter table public.profiles add column if not exists job_role text;
alter table public.profiles drop constraint if exists profiles_job_role_check;
alter table public.profiles add constraint profiles_job_role_check
  check (job_role is null or job_role in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE'));
comment on column public.profiles.job_role is 'Operational Sales job role for reports (TELECALLER, BUSINESS_ASSOCIATE, SALES_EXECUTIVE). Separate from the hierarchy role (profiles.role). For a Team Member of a Sales team the report derives it from sales_sub_role; this column is the source for a Team Lead or Department Head.';

-- the effective job role: null for anyone who is not in a Sales team, or a Team Member who holds Influencer / Visit Sales / Business Partner
create or replace function private.job_role_of(p_role text, p_sub text, p_team_division text, p_job_role text)
returns text language sql immutable set search_path = '' as $$
  select case when p_team_division is distinct from 'SALES' then null
              when p_role = 'TEAM_MEMBER' then private.perf_designation(p_role, p_sub, p_team_division)
              else p_job_role end
$$;
revoke all on function private.job_role_of(text, text, text, text) from public, anon, authenticated;

-- ---- the Crocodial roster, the report builder and HR's report (latest definitions of 20270503000100, plus the job role) ----
drop function if exists private.croc_report_roster(uuid, text, text, uuid);
create or replace function private.croc_report_roster(p_department uuid, p_division text, p_designation text, p_profile uuid, p_job_role text default null)
returns table (profile_id uuid, full_name text, role text, is_oh boolean, sales_sub_role text, job_role text, team_id uuid, team_name text,
               department_id uuid, department_name text, division text, tz text)
language sql stable security definer set search_path = '' as $$
  select b.profile_id, b.full_name, b.role, b.is_oh, b.sales_sub_role, b.job_role, b.team_id, b.team_name, b.department_id, b.department_name, b.division, b.tz
    from (
      select distinct on (p.id) p.id as profile_id, p.full_name, p.role::text as role, coalesce(p.is_operations_head, false) as is_oh,
             p.sales_sub_role::text as sales_sub_role,
             private.job_role_of(p.role::text, p.sales_sub_role::text, t.division::text, p.job_role) as job_role, p.team_id, t.name as team_name, m.department_id, d.name as department_name, m.division,
             coalesce(c.timezone, 'Asia/Kolkata') as tz
        from public.crocodial_employee_mappings m
        join public.profiles p on p.id = m.profile_id and p.status = 'ACTIVE'
        join public.crocodial_connections c on c.id = m.connection_id and c.enabled
        join public.crocodial_department_links l on l.connection_id = m.connection_id and l.department_id = m.department_id and l.division = m.division and l.enabled
        join public.crocodial_rollout ro on ro.department_id = m.department_id and ro.division = m.division and ro.allowed
        left join public.teams t on t.id = p.team_id
        left join public.departments d on d.id = m.department_id
       where m.status = 'APPROVED' and m.ended_at is null and p.id <> auth.uid()
       order by p.id, m.approved_at desc
    ) b
   where (p_department is null or b.department_id = p_department)
     and (p_division is null or b.division = p_division)
     and (p_designation is null or b.role = p_designation)
     and (p_job_role is null or b.job_role = p_job_role)
     and (p_profile is null or b.profile_id = p_profile)
     and private.croc_report_visible(b.profile_id, b.department_id, b.division)
$$;
revoke all on function private.croc_report_roster(uuid, text, text, uuid, text) from public, anon, authenticated;

drop function if exists private.croc_report_core(date, date, uuid, text, text, uuid, jsonb);
create or replace function private.croc_report_core(p_from date, p_to date, p_department uuid, p_division text, p_designation text, p_profile uuid, p_caller jsonb, p_job_role text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  w record;
  pw record;
  st record;
  r record;
  v_c jsonb;
  v_f jsonb;
  v_avail boolean;
  v_people jsonb := '[]'::jsonb;
  v_numbers jsonb := '{}'::jsonb;
  v_sk text;
  v_keys jsonb;
  v_last timestamptz;
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_division is not null and p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  if p_designation is not null and p_designation not in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose Department Head, Team Lead or Team Member.' using errcode = '22023';
  end if;
  if p_job_role is not null and p_job_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'SALES_EXECUTIVE') then
    raise exception 'VALIDATION_ERROR: Choose Telecaller, Business Associate or Sales Executive.' using errcode = '22023';
  end if;
  -- the reporting period, in India's calendar (the days the screens send are India days)
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);

  for r in select * from private.croc_report_roster(p_department, p_division, p_designation, p_profile, p_job_role) loop
    -- connected (an approved mapping, switched on), synced, stale and the account's time zone: as public.croc_activity reads them
    select * into st from private.croc_person_state(r.profile_id);
    v_avail := coalesce(st.o_enabled and st.o_available, false);
    v_sk := r.department_id::text || ':' || r.division;
    v_c := null;
    v_f := null;
    v_last := null;
    if v_avail then
      -- the person's days in their own account's time zone, both ends included (private.croc_window)
      select * into pw from private.croc_window(st.o_tz, w.o_from, w.o_to);
      v_c := private.croc_call_summary(r.profile_id, pw.o_start, pw.o_end);
      v_f := private.croc_report_followups(r.profile_id, pw.o_start, pw.o_end);
      -- the phone numbers this person called, once each, for the section's unique count
      -- and the time of the person's latest call of any kind in the period (the "activity date" HR sees), in the same pass
      select coalesce(jsonb_agg(distinct k) filter (where k is not null), '[]'::jsonb), max(at) into v_keys, v_last
        from (select case when x.call_type = 'outgoing' then private.croc_number_key(x.phone_number) end as k, x.call_at as at
                from private.croc_person_calls(r.profile_id, pw.o_start, pw.o_end) x) q;
      v_numbers := jsonb_set(v_numbers, array[v_sk], coalesce(v_numbers -> v_sk, '[]'::jsonb) || v_keys, true);
    end if;
    v_people := v_people || jsonb_build_object(
      'profileId', r.profile_id, 'name', r.full_name, 'role', r.role, 'designation', private.croc_report_designation(r.role, r.is_oh),
      'roleDetail', private.croc_report_role_detail(r.sales_sub_role), 'jobRole', r.job_role, 'teamName', r.team_name, 'timezone', coalesce(st.o_tz, r.tz),
      'departmentId', r.department_id, 'departmentName', r.department_name, 'division', r.division,
      'available', v_avail, 'stale', coalesce(st.o_stale, true), 'lastSyncAt', st.o_last_ok, 'lastActivityAt', v_last,
      'calls', case when v_avail then jsonb_build_object(
          'made', (v_c ->> 'made')::int, 'connected', (v_c ->> 'connected')::int, 'notConnected', (v_c ->> 'notConnected')::int,
          -- an outgoing call whose "connected" Crocodial left empty is in neither column: shown, so made = connected + not connected + unknown
          'unknownStatus', (v_c ->> 'made')::int - (v_c ->> 'connected')::int - (v_c ->> 'notConnected')::int,
          'connectRate', v_c -> 'connectRate', 'talkSeconds', (v_c ->> 'talkSeconds')::int, 'uniqueNumbers', (v_c ->> 'uniqueNumbers')::int,
          'incoming', (v_c ->> 'incoming')::int, 'missed', (v_c ->> 'missed')::int) end,
      'followups', case when v_avail then jsonb_build_object(
          'scheduled', (v_f ->> 'scheduled')::int, 'completed', (v_f ->> 'completed')::int,
          'pending', greatest((v_f ->> 'scheduled')::int - (v_f ->> 'completed')::int, 0),
          'overdue', (v_f ->> 'overdue')::int, 'completionRate', v_f -> 'completionRate') end);
  end loop;

  return (
    with ppl as (
      select x, x ->> 'departmentId' as did, x ->> 'division' as dv, (x ->> 'available')::boolean as ok,
             case x ->> 'role' when 'DEPARTMENT_HEAD' then 1 when 'TEAM_HEAD' then 2 else 3 end as rnk
        from jsonb_array_elements(v_people) x),
    sec as (
      select did, dv, max(x ->> 'departmentName') as dname, count(*) as n, count(*) filter (where not ok) as unavailable,
             coalesce(bool_or((x ->> 'stale')::boolean), false) as any_stale,
             min((x ->> 'lastSyncAt')::timestamptz) filter (where ok) as last_sync,
             count(distinct x ->> 'timezone') > 1 as tz_mixed, min(x ->> 'timezone') as tz,
             coalesce(sum((x -> 'calls' ->> 'made')::int) filter (where ok), 0) as made,
             coalesce(sum((x -> 'calls' ->> 'connected')::int) filter (where ok), 0) as connected,
             coalesce(sum((x -> 'calls' ->> 'notConnected')::int) filter (where ok), 0) as not_connected,
             coalesce(sum((x -> 'calls' ->> 'unknownStatus')::int) filter (where ok), 0) as unknown_status,
             coalesce(sum((x -> 'calls' ->> 'talkSeconds')::int) filter (where ok), 0) as talk,
             coalesce(sum((x -> 'calls' ->> 'incoming')::int) filter (where ok), 0) as incoming,
             coalesce(sum((x -> 'calls' ->> 'missed')::int) filter (where ok), 0) as missed,
             coalesce(sum((x -> 'followups' ->> 'scheduled')::int) filter (where ok), 0) as f_scheduled,
             coalesce(sum((x -> 'followups' ->> 'completed')::int) filter (where ok), 0) as f_completed,
             coalesce(sum((x -> 'followups' ->> 'pending')::int) filter (where ok), 0) as f_pending,
             coalesce(sum((x -> 'followups' ->> 'overdue')::int) filter (where ok), 0) as f_overdue,
             (select count(distinct k) from jsonb_array_elements_text(coalesce(v_numbers -> (did || ':' || dv), '[]'::jsonb)) k) as unique_numbers,
             -- the figures behind the section, without anything that moves with the clock: the same hash = the same report
             md5(string_agg(concat_ws('|', x ->> 'profileId', x ->> 'available', x -> 'calls' ->> 'made', x -> 'calls' ->> 'connected', x -> 'calls' ->> 'notConnected',
                                      x -> 'calls' ->> 'talkSeconds', x -> 'calls' ->> 'uniqueNumbers', x -> 'followups' ->> 'scheduled', x -> 'followups' ->> 'completed'),
                            ';' order by x ->> 'profileId')) as hash
        from ppl group by did, dv),
    sec2 as (
      select sec.*, private.croc_report_key(did::uuid, dv, w.o_from, w.o_to, p_designation, p_profile, hash) as dkey from sec)
    select jsonb_build_object(
      'from', w.o_from, 'to', w.o_to, 'timezone', 'Asia/Kolkata', 'generatedAt', now(),
      'filters', jsonb_build_object('departmentId', p_department, 'division', p_division, 'designation', p_designation, 'jobRole', p_job_role, 'profileId', p_profile),
      'caller', p_caller,
      'hasData', exists (select 1 from sec2),
      'sections', coalesce((select jsonb_agg(jsonb_build_object(
          'departmentId', did, 'departmentName', dname, 'division', dv,
          'connectedEmployees', n, 'unavailable', unavailable, 'anyStale', any_stale, 'lastSyncAt', last_sync, 'timezone', tz, 'timezoneMixed', tz_mixed,
          'dataHash', hash,
          'totals', jsonb_build_object(
            'made', made, 'connected', connected, 'notConnected', not_connected, 'unknownStatus', unknown_status,
            'connectRate', case when made > 0 then round(100.0 * connected / made, 1) end,
            'talkSeconds', talk, 'uniqueNumbers', unique_numbers, 'incoming', incoming, 'missed', missed,
            'followupsScheduled', f_scheduled, 'followupsCompleted', f_completed, 'followupsPending', f_pending, 'followupsOverdue', f_overdue),
          'people', (select jsonb_agg(p2.x order by p2.rnk, p2.x ->> 'name') from ppl p2 where p2.did = sec2.did and p2.dv = sec2.dv),
          'alreadySent', (select jsonb_build_object('id', a.id, 'sentAt', a.submitted_at) from public.croc_activity_reports a
                           where a.submitted_by = v_me and a.dedupe_key = sec2.dkey)
        ) order by dname, dv) from sec2), '[]'::jsonb)
    )
  );
end $$;
revoke all on function private.croc_report_core(date, date, uuid, text, text, uuid, jsonb, text) from public, anon, authenticated;

drop function if exists public.croc_hr_activity(date, date, uuid, text, text, uuid);
create or replace function public.croc_hr_activity(p_from date default null, p_to date default null, p_department uuid default null, p_division text default null,
                                                   p_designation text default null, p_profile uuid default null, p_job_role text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not private.croc_hr_can_read() then
    raise exception 'FORBIDDEN: You cannot open Crocodial activity.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  return private.croc_report_core(p_from, p_to, p_department, p_division, p_designation, p_profile,
    jsonb_build_object('id', me.id, 'name', me.full_name, 'designation', 'HR', 'designationName', 'HR'), p_job_role);
end $$;
revoke all on function public.croc_hr_activity(date, date, uuid, text, text, uuid, text) from public, anon;
grant execute on function public.croc_hr_activity(date, date, uuid, text, text, uuid, text) to authenticated;

-- ---- Employee Performance: the same job role (latest definitions of 20270507000100 / 20270526000100) ----
create or replace function private.perf_roster(p_department uuid, p_designation text, p_profile uuid)
returns table (profile_id uuid, full_name text, designation text, department_id uuid, department_name text, team_name text)
language sql stable security definer set search_path = '' as $$
  select r.profile_id, r.full_name, r.designation, r.department_id, r.department_name, r.team_name
    from (
      select p.id as profile_id, p.full_name, private.job_role_of(p.role::text, p.sales_sub_role::text, t.division::text, p.job_role) as designation,
             p.department_id, d.name as department_name, t.name as team_name
        from public.profiles p
        join public.teams t on t.id = p.team_id
        join public.departments d on d.id = p.department_id
       where p.status = 'ACTIVE') r
   where r.designation is not null
     and (p_department is null or r.department_id = p_department)
     and (p_designation is null or r.designation = p_designation)
     and (p_profile is null or r.profile_id = p_profile)
     and private.perf_visible(r.profile_id, r.department_id)
$$;

create or replace function private.perf_people(p_department uuid, p_profile uuid)
returns table (profile_id uuid, full_name text, designation text, department_id uuid, department_name text, team_name text)
language sql stable security definer set search_path = '' as $$
  with everyone as (select coalesce(private.croc_hr_can_read(), false) or private.my_role() = 'SUPER_ADMIN' as ok)
  select r.profile_id, r.full_name, r.designation, r.department_id, r.department_name, r.team_name
    from (
      select p.id as profile_id, p.full_name, private.job_role_of(p.role::text, p.sales_sub_role::text, t.division::text, p.job_role) as designation,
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

-- ---- the guarded update of one Sales department's job roles ----
-- Step 1, the preview (changes nothing):   select private.apply_sales_job_roles('<telecaller email>', '<sales executive email>');
-- Step 2, the apply, with the department id AND the change count the preview showed:
--     select private.apply_sales_job_roles('<telecaller email>', '<sales executive email>', '<department id>', <changes>);
-- Rules (docs/SALES_TEAM_JOB_ROLES.md):
--   * both named people must exist, be ACTIVE, be a Team Member or Team Lead of a SALES team, and be in the SAME department (else nothing changes);
--   * the first becomes Telecaller, the second Sales Executive; every OTHER active Team Member of that department's Sales teams becomes
--     Business Associate (a member holding Influencer, Visit Sales or Business Partner is skipped and listed);
--   * a Team Lead or Department Head is never made a Team Member, never demoted, and keeps every permission: only profiles.job_role is written for
--     them. Other Team Leads are listed ("notChanged") and are given Business Associate only if their email is passed in the optional list;
--   * Team Members also get the matching sales_sub_role (what the dashboards and routing read), written exactly as 20270601000100 did;
--   * the apply refuses unless the department id is the one the preview named and the change count equals what would change now;
--   * a row already holding its target is untouched (running it twice changes nothing and writes no audit); every change writes an audit record.
drop function if exists private.apply_sales_team_job_roles(text, text, uuid);
create or replace function private.apply_sales_job_roles(p_telecaller_email text, p_executive_email text, p_confirm_department uuid default null,
                                                         p_expected_changes integer default null, p_also_business_associate_emails text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_tc public.profiles;
  v_se public.profiles;
  v_x public.profiles;
  v_dept uuid;
  v_dept_name text;
  v_email text;
  v_extra uuid[] := '{}';
  v_plan jsonb := '[]'::jsonb;
  v_people jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_leads jsonb := '[]'::jsonb;
  v_changes integer := 0;
  v_done integer := 0;
  r record;
  v_job text;
  v_sub text;
  v_change boolean;
begin
  select * into v_tc from public.profiles where email = lower(trim(p_telecaller_email));
  select * into v_se from public.profiles where email = lower(trim(p_executive_email));
  if v_tc.id is null then raise exception 'NOT_FOUND: No profile has the Telecaller email given. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_se.id is null then raise exception 'NOT_FOUND: No profile has the Sales Executive email given. Nothing was changed.' using errcode = 'P0001'; end if;
  if v_tc.id = v_se.id then raise exception 'VALIDATION_ERROR: The two emails are the same person. Nothing was changed.' using errcode = 'P0001'; end if;
  foreach v_x in array array[v_tc, v_se] loop
    if v_x.status <> 'ACTIVE' then raise exception 'VALIDATION_ERROR: % is not ACTIVE. Nothing was changed.', v_x.full_name using errcode = 'P0001'; end if;
    if v_x.role not in ('TEAM_MEMBER', 'TEAM_HEAD') then
      raise exception 'VALIDATION_ERROR: % is not a Team Member or Team Lead. Nothing was changed.', v_x.full_name using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.teams t where t.id = v_x.team_id and t.division = 'SALES') then
      raise exception 'VALIDATION_ERROR: % is not in a Sales team. Nothing was changed.', v_x.full_name using errcode = 'P0001';
    end if;
  end loop;
  v_dept := private.base_department(v_tc.department_id);
  if v_dept is null or v_dept is distinct from private.base_department(v_se.department_id) then
    raise exception 'VALIDATION_ERROR: The two people are not in the same department, so the department to update is not certain. Nothing was changed.' using errcode = 'P0001';
  end if;
  select name into v_dept_name from public.departments where id = v_dept;

  -- the Team Leads (or others) the owner chose to make Business Associates as well
  foreach v_email in array coalesce(p_also_business_associate_emails, '{}') loop
    select * into v_x from public.profiles where email = lower(trim(v_email));
    if v_x.id is null then raise exception 'NOT_FOUND: No profile has the email %. Nothing was changed.', v_email using errcode = 'P0001'; end if;
    if v_x.id in (v_tc.id, v_se.id) then raise exception 'VALIDATION_ERROR: % is already named above. Nothing was changed.', v_email using errcode = 'P0001'; end if;
    if v_x.status <> 'ACTIVE' or v_x.role not in ('TEAM_MEMBER', 'TEAM_HEAD')
       or private.base_department(v_x.department_id) is distinct from v_dept
       or not exists (select 1 from public.teams t where t.id = v_x.team_id and t.division = 'SALES') then
      raise exception 'VALIDATION_ERROR: % is not an active Team Member or Team Lead of a Sales team in this department. Nothing was changed.', v_email using errcode = 'P0001';
    end if;
    v_extra := v_extra || v_x.id;
  end loop;

  -- the plan: who gets which job role
  for r in
    select p.id, p.full_name, p.email, p.role::text as role, p.sales_sub_role, p.job_role, p.department_id, p.team_id, t.name as team_name, t.division::text as division,
           case when p.id = v_tc.id then 1 when p.id = v_se.id then 2 when p.id = any (v_extra) then 4
                when p.role = 'TEAM_MEMBER' then 3 else 0 end as ord
      from public.profiles p
      join public.teams t on t.id = p.team_id and t.division = 'SALES'
     where p.status = 'ACTIVE' and private.base_department(p.department_id) = v_dept
       and p.role in ('TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD')
     order by p.full_name, p.id
  loop
    if r.ord = 0 then
      v_leads := v_leads || jsonb_build_object('name', r.full_name, 'email', r.email, 'hierarchyRole', r.role, 'team', r.team_name,
                                               'jobRole', private.job_role_of(r.role, r.sales_sub_role, r.division, r.job_role));
      continue;
    end if;
    if r.ord = 3 and r.sales_sub_role is not null and r.sales_sub_role not in ('TELECALLER', 'BUSINESS_ASSOCIATE') then
      v_skipped := v_skipped || jsonb_build_object('name', r.full_name, 'email', r.email, 'holds', r.sales_sub_role);
      continue;
    end if;
    v_job := case r.ord when 1 then 'TELECALLER' when 2 then 'SALES_EXECUTIVE' else 'BUSINESS_ASSOCIATE' end;
    v_sub := case r.ord when 1 then 'TELECALLER' when 2 then null else 'BUSINESS_ASSOCIATE' end;
    -- a Team Member's job role is derived from sales_sub_role (kept in step); a Team Lead's lives in job_role only
    v_change := r.job_role is distinct from v_job or (r.role = 'TEAM_MEMBER' and r.sales_sub_role is distinct from v_sub);
    if v_change then v_changes := v_changes + 1; end if;
    v_plan := v_plan || jsonb_build_object('id', r.id, 'job', v_job, 'sub', v_sub, 'member', r.role = 'TEAM_MEMBER', 'change', v_change,
                                           'dept', r.department_id, 'team', r.team_id, 'was', r.job_role, 'wasSub', r.sales_sub_role);
    v_people := v_people || jsonb_build_object('name', r.full_name, 'email', r.email, 'hierarchyRole', r.role, 'team', r.team_name,
                                               'was', coalesce(private.job_role_of(r.role, r.sales_sub_role, r.division, r.job_role), 'NONE'),
                                               'becomes', v_job, 'changes', v_change);
  end loop;

  if p_confirm_department is not null then
    if p_confirm_department <> v_dept then
      raise exception 'VALIDATION_ERROR: The department confirmed is not the department these two people are in. Run the preview again. Nothing was changed.' using errcode = 'P0001';
    end if;
    if p_expected_changes is distinct from v_changes then
      raise exception 'VALIDATION_ERROR: The preview showed % change(s) but % would be made now. Run the preview again. Nothing was changed.', p_expected_changes, v_changes using errcode = 'P0001';
    end if;
    for r in select x ->> 'id' as id, x ->> 'job' as job, x ->> 'sub' as sub, (x ->> 'member')::boolean as member, (x ->> 'dept')::uuid as dept, (x ->> 'team')::uuid as team,
                    x ->> 'was' as was, x ->> 'wasSub' as was_sub
               from jsonb_array_elements(v_plan) x where (x ->> 'change')::boolean
    loop
      -- Team Leads and Department Heads: only job_role is written (never role, status, manager, team or sales_sub_role)
      update public.profiles set job_role = r.job, sales_sub_role = case when r.member then r.sub else sales_sub_role end where id = r.id::uuid;
      perform private.write_audit('SALES_SUB_ROLE_SET', 'profile', r.id::uuid, r.dept, r.team,
        jsonb_build_object('jobRole', r.job, 'previousJobRole', r.was, 'salesSubRole', case when r.member then r.sub end, 'previousSalesSubRole', r.was_sub,
                           'via', 'migration 20270602000100'));
      v_done := v_done + 1;
    end loop;
  end if;

  return jsonb_build_object('applied', p_confirm_department is not null, 'changes', v_changes, 'changed', v_done,
    'department', jsonb_build_object('id', v_dept, 'name', v_dept_name),
    'telecaller', v_tc.email, 'salesExecutive', v_se.email,
    'people', v_people, 'skipped', v_skipped, 'notChanged', v_leads);
end $$;
revoke all on function private.apply_sales_job_roles(text, text, uuid, integer, text[]) from public, anon, authenticated;
grant execute on function private.apply_sales_job_roles(text, text, uuid, integer, text[]) to service_role;

notify pgrst, 'reload schema';

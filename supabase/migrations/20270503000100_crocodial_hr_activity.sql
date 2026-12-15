-- =============================================================================
-- Crocodial Activity: direct access for HR (no more "Send to HR").
--
-- HR reads the Crocodial activity of the people in its scope straight from the synchronised data: every department (central HR, the Super Admin) or one
-- department (a Department HR), Sales and Support apart, for any period of up to 93 days, and opens or downloads one employee's call log. Nothing is
-- sent or saved for it. The heads keep their own report (unchanged answers); the reports already sent stay readable as an archive.
--
--   private.croc_report_core(...)        the report builder (moved here unchanged from public.croc_report_build, plus each person's latest activity time)
--   public.croc_report_build(...)        the heads' report: the same checks, the same answer as before, now through the core
--   public.croc_hr_activity(...)         the same report for HR, within HR's scope
--   public.croc_hr_options()             the departments HR may pick
--   public.croc_hr_employee_activity()   one employee: the figures of the report and the call log / follow-ups of the period (phone numbers masked as on every screen)
--
-- Who: private.is_hr_leadership() (Super Admin; every active HR member who is not a Recruiter): every department; a Department HR
-- (private.department_hr_scope()): their own department. Everyone else is refused / "not found". Read-only. Safe to run twice; works with the old code.
-- =============================================================================

-- who may be listed: what the heads see (private.croc_can_view), and HR within its scope
create or replace function private.croc_report_visible(p_profile uuid, p_department uuid, p_division text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.croc_can_view(p_profile, p_department, p_division)
      or (select private.is_hr_leadership())
      or ((select private.department_hr_scope()) is not null
          and private.base_department((select private.department_hr_scope())) = private.base_department(p_department))
$$;
revoke all on function private.croc_report_visible(uuid, uuid, text) from public, anon, authenticated;

-- the roster (as in 20270502000100) with the HR visibility
create or replace function private.croc_report_roster(p_department uuid, p_division text, p_designation text, p_profile uuid)
returns table (profile_id uuid, full_name text, role text, is_oh boolean, sales_sub_role text, team_id uuid, team_name text,
               department_id uuid, department_name text, division text, tz text)
language sql stable security definer set search_path = '' as $$
  select b.profile_id, b.full_name, b.role, b.is_oh, b.sales_sub_role, b.team_id, b.team_name, b.department_id, b.department_name, b.division, b.tz
    from (
      select distinct on (p.id) p.id as profile_id, p.full_name, p.role::text as role, coalesce(p.is_operations_head, false) as is_oh,
             p.sales_sub_role::text as sales_sub_role, p.team_id, t.name as team_name, m.department_id, d.name as department_name, m.division,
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
     and (p_profile is null or b.profile_id = p_profile)
     and private.croc_report_visible(b.profile_id, b.department_id, b.division)
$$;

-- the report builder: moved here from public.croc_report_build; the caller's description is now passed in
create or replace function private.croc_report_core(p_from date, p_to date, p_department uuid, p_division text, p_designation text, p_profile uuid, p_caller jsonb)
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
  -- the reporting period, in India's calendar (the days the screens send are India days)
  select * into w from private.croc_window('Asia/Kolkata', p_from, p_to);

  for r in select * from private.croc_report_roster(p_department, p_division, p_designation, p_profile) loop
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
      'roleDetail', private.croc_report_role_detail(r.sales_sub_role), 'teamName', r.team_name, 'timezone', coalesce(st.o_tz, r.tz),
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
      'filters', jsonb_build_object('departmentId', p_department, 'division', p_division, 'designation', p_designation, 'profileId', p_profile),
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

revoke all on function private.croc_report_core(date, date, uuid, text, text, uuid, jsonb) from public, anon, authenticated;

-- the heads' report: as before (same checks, same answer)
create or replace function public.croc_report_build(p_from date default null, p_to date default null, p_department uuid default null, p_division text default null,
                                                    p_designation text default null, p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or not private.croc_report_is_head() then
    raise exception 'FORBIDDEN: Only Operations Heads and Department Heads can prepare Crocodial activity reports.' using errcode = '42501';
  end if;
  return private.croc_report_core(p_from, p_to, p_department, p_division, p_designation, p_profile,
    jsonb_build_object('id', me.id, 'name', me.full_name, 'designation', case when me.is_operations_head then 'OH' else 'DH' end,
                       'designationName', private.croc_report_designation(me.role::text, me.is_operations_head)));
end $$;

-- whether the caller reads Crocodial activity as HR
create or replace function private.croc_hr_can_read()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and coalesce((select private.is_hr_leadership()) or (select private.department_hr_scope()) is not null, false)
$$;
revoke all on function private.croc_hr_can_read() from public, anon, authenticated;

-- HR's report: the same builder, the people HR may see
create or replace function public.croc_hr_activity(p_from date default null, p_to date default null, p_department uuid default null, p_division text default null,
                                                   p_designation text default null, p_profile uuid default null)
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
    jsonb_build_object('id', me.id, 'name', me.full_name, 'designation', 'HR', 'designationName', 'HR'));
end $$;

-- the departments (and sides) HR may pick: those with connected employees in its scope
create or replace function public.croc_hr_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not private.croc_hr_can_read() then
    raise exception 'FORBIDDEN: You cannot open Crocodial activity.' using errcode = '42501';
  end if;
  return (
    with r as (select * from private.croc_report_roster(null, null, null, null))
    select jsonb_build_object('departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name, 'divisions', divs) order by department_name)
      from (select department_id, max(department_name) as department_name, jsonb_agg(distinct division order by division) as divs from r group by department_id) g), '[]'::jsonb))
  );
end $$;

-- One employee for HR: the person's row of the report (the same figures) and the period's calls and follow-ups, newest first.
-- p_limit: calls per page (at most 5000, for the PDF); the totals are exact.
create or replace function public.croc_hr_employee_activity(p_profile uuid, p_from date default null, p_to date default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  v_rep jsonb;
  v_person jsonb;
  st record;
  pw record;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 5000);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_calls jsonb := '[]'::jsonb;
  v_total bigint := 0;
  v_fups jsonb := '[]'::jsonb;
  v_ftotal bigint := 0;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not private.croc_hr_can_read() then
    raise exception 'FORBIDDEN: You cannot open Crocodial activity.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  v_rep := private.croc_report_core(p_from, p_to, null, null, null, p_profile,
    jsonb_build_object('id', me.id, 'name', me.full_name, 'designation', 'HR', 'designationName', 'HR'));
  select p into v_person from jsonb_array_elements(v_rep -> 'sections') s, jsonb_array_elements(s -> 'people') p limit 1;
  -- someone outside HR's scope, or not connected: "not found", the same answer as for nobody
  if v_person is null then
    raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0002';
  end if;
  if (v_person ->> 'available')::boolean then
    select * into st from private.croc_person_state(p_profile);
    select * into pw from private.croc_window(st.o_tz, (v_rep ->> 'from')::date, (v_rep ->> 'to')::date);
    select count(*) into v_total from private.croc_person_calls(p_profile, pw.o_start, pw.o_end);
    select coalesce(jsonb_agg(z order by (z ->> 'callAt') desc), '[]'::jsonb) into v_calls from (
      select jsonb_build_object('callAt', c.call_at, 'type', c.call_type, 'connected', c.connected, 'durationSeconds', c.duration_seconds,
             'contactName', coalesce(nullif(btrim(c.contact_name), ''), l.name), 'phone', private.croc_mask(c.phone_number), 'leadStatus', l.status) as z
        from private.croc_person_calls(p_profile, pw.o_start, pw.o_end) c
        left join public.crocodial_ext_leads l on l.connection_id = c.connection_id and l.external_id = c.lead_ext
       order by c.call_at desc, c.external_id desc offset v_offset limit v_limit) q;
    -- the follow-ups the person created, scheduled in the period (the rule of private.croc_report_followups)
    with maps as (
      select m.connection_id, m.external_employee_id as ext, m.effective_from as f, coalesce(m.ended_at, 'infinity'::timestamptz) as t
        from public.crocodial_employee_mappings m
       where m.profile_id = p_profile and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null),
    fups as (
      select x.* from public.crocodial_ext_followups x join maps on maps.connection_id = x.connection_id and maps.ext = x.created_by_ext
       where x.missing_since is null and coalesce(x.external_created_at, x.scheduled_at) >= maps.f and coalesce(x.external_created_at, x.scheduled_at) < maps.t
         and x.scheduled_at >= pw.o_start and x.scheduled_at < pw.o_end)
    select (select count(*) from fups),
           coalesce((select jsonb_agg(jsonb_build_object('scheduledAt', f.scheduled_at, 'done', coalesce(f.done, false), 'note', left(f.note, 200), 'leadName', l.name,
                                                         'overdue', not coalesce(f.done, false) and f.scheduled_at < now()) order by f.scheduled_at desc)
                       from (select * from fups order by scheduled_at desc limit 500) f
                       left join public.crocodial_ext_leads l on l.connection_id = f.connection_id and l.external_id = f.lead_ext), '[]'::jsonb)
      into v_ftotal, v_fups;
  end if;
  return jsonb_build_object('person', v_person, 'from', v_rep -> 'from', 'to', v_rep -> 'to', 'timezone', v_rep -> 'timezone', 'generatedAt', v_rep -> 'generatedAt', 'caller', v_rep -> 'caller',
    'calls', jsonb_build_object('total', v_total, 'offset', v_offset, 'limit', v_limit, 'items', v_calls),
    'followups', jsonb_build_object('total', v_ftotal, 'items', v_fups));
end $$;

revoke all on function public.croc_report_build(date, date, uuid, text, text, uuid) from public, anon;
revoke all on function public.croc_hr_activity(date, date, uuid, text, text, uuid) from public, anon;
revoke all on function public.croc_hr_options() from public, anon;
revoke all on function public.croc_hr_employee_activity(uuid, date, date, integer, integer) from public, anon;
grant execute on function public.croc_report_build(date, date, uuid, text, text, uuid) to authenticated;
grant execute on function public.croc_hr_activity(date, date, uuid, text, text, uuid) to authenticated;
grant execute on function public.croc_hr_options() to authenticated;
grant execute on function public.croc_hr_employee_activity(uuid, date, date, integer, integer) to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- Attendance: employee work arrangements (phase 3 of docs/architecture/ATTENDANCE_GEOFENCE_AND_REMOTE_WORK_PLAN.md)
--
-- Records WHERE each employee is meant to work, WITHOUT changing any punch:
--  * public.employee_attendance_policies: one row per version. Arrangement OFFICE (one office), MULTI_OFFICE (several offices), HYBRID
--    (office on some weekdays, home on others), REMOTE (work from home) or FIELD (Field Sales; a home office, and optionally a standing
--    field Punch Out). A change is a NEW version from a date: the version before it is closed the day before, and a version that had not
--    started yet is marked superseded. Nothing is deleted, so the history stays readable.
--  * public.employee_allowed_offices (the extra offices of MULTI_OFFICE / HYBRID) and public.employee_hybrid_days (the remote weekdays).
--  * public.attendance_policy_batches: one row per bulk assignment, so a retried batch is not applied twice.
--  * private.attendance_policy_for(profile, day): the server-side answer "which mode applies to this person on this day", for phase 4. An
--    employee with no arrangement, or whose offices are not confirmed and switched on, is UNCONFIGURED: exactly today's behaviour.
--  * Per-employee enforcement is always SHADOW and remote location verification is always off (owner, plan §24 Q9 and Q11): the columns
--    exist for later phases and cannot be set here.
--
-- Who: company HR staff (HR department, not recruiters; not a Department HR) and the Super Admin read and set arrangements
-- (private.is_hr_staff; owner, plan §24 Q4). Nobody sets their own. Nobody is mapped automatically. Tables: RLS on, no grants.
-- Punch In / Punch Out are unchanged: nothing reads these tables yet. Additive and safe to run twice. Needs 20270411000100 (offices).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.employee_attendance_policies (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  version integer not null check (version >= 1),
  arrangement text not null check (arrangement in ('OFFICE', 'MULTI_OFFICE', 'HYBRID', 'REMOTE', 'FIELD')),
  primary_office_id uuid references public.office_locations (id) on delete restrict,
  enforcement text not null default 'SHADOW' check (enforcement in ('SHADOW', 'ENFORCE')),
  remote_location_verification boolean not null default false,
  field_punch_out_allowed boolean not null default false,
  effective_from date not null,
  effective_to date,
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  request_id uuid,
  batch_id uuid,
  superseded_at timestamptz,
  superseded_by uuid references public.employee_attendance_policies (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint employee_attendance_policies_version_key unique (profile_id, version),
  constraint employee_attendance_policies_request_key unique (profile_id, request_id),
  constraint employee_attendance_policies_dates_check check (effective_to is null or effective_to >= effective_from),
  constraint employee_attendance_policies_office_check check (
    case arrangement when 'REMOTE' then primary_office_id is null
                     when 'FIELD' then true
                     else primary_office_id is not null end),
  constraint employee_attendance_policies_field_check check (not field_punch_out_allowed or arrangement = 'FIELD')
);
create index if not exists employee_attendance_policies_profile_idx
  on public.employee_attendance_policies (profile_id, effective_from desc) where superseded_at is null;
alter table public.employee_attendance_policies enable row level security;
revoke all on public.employee_attendance_policies from public, anon, authenticated;

create table if not exists public.employee_allowed_offices (
  policy_id uuid not null references public.employee_attendance_policies (id) on delete cascade,
  office_id uuid not null references public.office_locations (id) on delete restrict,
  primary key (policy_id, office_id)
);
alter table public.employee_allowed_offices enable row level security;
revoke all on public.employee_allowed_offices from public, anon, authenticated;

create table if not exists public.employee_hybrid_days (
  policy_id uuid not null references public.employee_attendance_policies (id) on delete cascade,
  iso_dow smallint not null check (iso_dow between 1 and 7),
  mode text not null default 'REMOTE' check (mode in ('OFFICE', 'REMOTE')),
  primary key (policy_id, iso_dow)
);
alter table public.employee_hybrid_days enable row level security;
revoke all on public.employee_hybrid_days from public, anon, authenticated;

create table if not exists public.attendance_policy_batches (
  id uuid primary key,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  arrangement text not null,
  effective_from date not null,
  reason text not null,
  profile_ids uuid[] not null,
  result jsonb not null
);
alter table public.attendance_policy_batches enable row level security;
revoke all on public.attendance_policy_batches from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- who may see and set work arrangements: company HR staff (not recruiters, not a Department HR) and the Super Admin
create or replace function private.require_policy_admin() returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_hr_staff() then
    raise exception 'FORBIDDEN: Only company HR and the Managing Director can see or set work arrangements.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;
revoke all on function private.require_policy_admin() from public, anon, authenticated;

-- an office as a policy shows it, with whether it can be used for checks yet (pin confirmed and switched on)
create or replace function private.policy_office_json(p_office uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name, 'ready', o.pin_status = 'VERIFIED' and o.active)
    from public.office_locations o where o.id = p_office
$$;
revoke all on function private.policy_office_json(uuid) from public, anon, authenticated;

create or replace function private.policy_json(p public.employee_attendance_policies) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'version', p.version, 'arrangement', p.arrangement,
    'primaryOffice', case when p.primary_office_id is null then null else private.policy_office_json(p.primary_office_id) end,
    'extraOffices', coalesce((select jsonb_agg(private.policy_office_json(a.office_id) order by o.code)
                                from public.employee_allowed_offices a join public.office_locations o on o.id = a.office_id
                               where a.policy_id = p.id), '[]'::jsonb),
    'remoteDays', coalesce((select jsonb_agg(h.iso_dow order by h.iso_dow) from public.employee_hybrid_days h
                             where h.policy_id = p.id and h.mode = 'REMOTE'), '[]'::jsonb),
    'fieldPunchOutAllowed', p.field_punch_out_allowed, 'enforcement', p.enforcement,
    'remoteLocationVerification', p.remote_location_verification,
    'effectiveFrom', p.effective_from, 'effectiveTo', p.effective_to, 'reason', p.reason,
    'setBy', case when p.created_by is null then null else jsonb_build_object('id', p.created_by,
               'name', (select x.full_name from public.profiles x where x.id = p.created_by)) end,
    'setAt', p.created_at, 'supersededAt', p.superseded_at, 'batchId', p.batch_id)
$$;
revoke all on function private.policy_json(public.employee_attendance_policies) from public, anon, authenticated;

-- what a version says, without who / when: two versions with the same shape are the same arrangement
create or replace function private.policy_shape(p_policy uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('arrangement', p.arrangement, 'primaryOffice', p.primary_office_id,
    'extraOffices', coalesce((select jsonb_agg(a.office_id order by a.office_id) from public.employee_allowed_offices a where a.policy_id = p.id), '[]'::jsonb),
    'remoteDays', coalesce((select jsonb_agg(h.iso_dow order by h.iso_dow) from public.employee_hybrid_days h
                             where h.policy_id = p.id and h.mode = 'REMOTE'), '[]'::jsonb),
    'fieldPunchOutAllowed', p.field_punch_out_allowed)
    from public.employee_attendance_policies p where p.id = p_policy
$$;
revoke all on function private.policy_shape(uuid) from public, anon, authenticated;

-- the version in force for a person on a day (null when none)
create or replace function private.policy_on(p_profile uuid, p_day date) returns uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.employee_attendance_policies p
   where p.profile_id = p_profile and p.superseded_at is null and p.effective_from <= p_day
     and (p.effective_to is null or p.effective_to >= p_day)
   order by p.effective_from desc, p.version desc limit 1
$$;
revoke all on function private.policy_on(uuid, date) from public, anon, authenticated;

-- checks a requested arrangement and returns it in its stored shape; raises VALIDATION_ERROR with a message HR can act on
create or replace function private.policy_validate(p_arrangement text, p_primary uuid, p_extra uuid[], p_remote_days integer[],
  p_field_punch_out boolean, p_from date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_arr text := upper(btrim(coalesce(p_arrangement, '')));
  v_extra uuid[] := coalesce((select array_agg(distinct x order by x) from unnest(coalesce(p_extra, '{}'::uuid[])) x where x is not null), '{}'::uuid[]);
  v_days integer[] := coalesce((select array_agg(distinct d order by d) from unnest(coalesce(p_remote_days, '{}'::integer[])) d where d is not null), '{}'::integer[]);
  v_office uuid;
begin
  if v_arr not in ('OFFICE', 'MULTI_OFFICE', 'HYBRID', 'REMOTE', 'FIELD') then
    raise exception 'VALIDATION_ERROR: Choose a work arrangement: office, several offices, hybrid, work from home or field.' using errcode = 'P0001';
  end if;
  if v_arr in ('OFFICE', 'MULTI_OFFICE', 'HYBRID') and p_primary is null then
    raise exception 'VALIDATION_ERROR: Choose the main office.' using errcode = 'P0001';
  end if;
  if v_arr = 'REMOTE' and (p_primary is not null or cardinality(v_extra) > 0) then
    raise exception 'VALIDATION_ERROR: Work from home has no office.' using errcode = 'P0001';
  end if;
  if v_arr in ('OFFICE', 'REMOTE', 'FIELD') and cardinality(v_extra) > 0 then
    raise exception 'VALIDATION_ERROR: Only "several offices" and hybrid can have extra offices.' using errcode = 'P0001';
  end if;
  if p_primary is not null and p_primary = any (v_extra) then
    raise exception 'VALIDATION_ERROR: The main office is already included; choose other offices as extra offices.' using errcode = 'P0001';
  end if;
  if v_arr = 'MULTI_OFFICE' and cardinality(v_extra) = 0 then
    raise exception 'VALIDATION_ERROR: Choose at least one extra office, or use "one office".' using errcode = 'P0001';
  end if;
  if cardinality(v_extra) > 10 then
    raise exception 'VALIDATION_ERROR: Choose at most 10 extra offices.' using errcode = 'P0001';
  end if;
  if v_arr = 'HYBRID' then
    if cardinality(v_days) = 0 or exists (select 1 from unnest(v_days) d where d not between 1 and 7) then
      raise exception 'VALIDATION_ERROR: Choose the weekdays worked from home.' using errcode = 'P0001';
    end if;
    if cardinality(v_days) = 7 then
      raise exception 'VALIDATION_ERROR: Every day from home is "work from home", not hybrid.' using errcode = 'P0001';
    end if;
  elsif cardinality(v_days) > 0 then
    raise exception 'VALIDATION_ERROR: Only hybrid has weekdays from home.' using errcode = 'P0001';
  end if;
  if coalesce(p_field_punch_out, false) and v_arr <> 'FIELD' then
    raise exception 'VALIDATION_ERROR: Only field staff can be allowed to punch out away from the office.' using errcode = 'P0001';
  end if;
  -- every office must exist, be a company office (not a temporary business location) and still be in use on the start date
  foreach v_office in array (case when p_primary is null then v_extra else array_prepend(p_primary, v_extra) end) loop
    if not exists (select 1 from public.office_locations o where o.id = v_office and o.kind = 'OFFICE'
                     and (o.effective_to is null or o.effective_to >= p_from)) then
      raise exception 'VALIDATION_ERROR: Choose an office from the list.' using errcode = 'P0001';
    end if;
  end loop;
  return jsonb_build_object('arrangement', v_arr, 'primaryOffice', p_primary, 'extraOffices', to_jsonb(v_extra),
    'remoteDays', to_jsonb(v_days), 'fieldPunchOutAllowed', coalesce(p_field_punch_out, false));
end $$;
revoke all on function private.policy_validate(text, uuid, uuid[], integer[], boolean, date) from public, anon, authenticated;

-- the person an arrangement is for: an active employee (not the Super Admin, who records no attendance), and not the caller
create or replace function private.policy_target(p_profile uuid) returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare
  v public.profiles;
begin
  select * into v from public.profiles p where p.id = p_profile and p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN';
  if not found then
    raise exception 'NOT_FOUND: That employee was not found or is not active.' using errcode = 'P0002';
  end if;
  if v.id = auth.uid() then
    raise exception 'FORBIDDEN: Another HR member must set your own work arrangement.' using errcode = '42501';
  end if;
  return v;
end $$;
revoke all on function private.policy_target(uuid) from public, anon, authenticated;

create or replace function private.policy_check_from(p_from date) returns date language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.office_today();
begin
  if p_from is null or p_from < v_today or p_from > v_today + 366 then
    raise exception 'VALIDATION_ERROR: Choose a start date from today up to a year ahead (past days cannot be changed).' using errcode = 'P0001';
  end if;
  return p_from;
end $$;
revoke all on function private.policy_check_from(date) from public, anon, authenticated;

-- applies one arrangement (already validated: p_shape from private.policy_validate) to one person from p_from, under a per-person lock.
-- Returns {outcome: CREATED | UNCHANGED, policy}. UNCHANGED when the same arrangement is already in force from that day with nothing
-- different scheduled after it.
create or replace function private.policy_apply(p_profile uuid, p_shape jsonb, p_from date, p_reason text, p_request uuid, p_batch uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_target public.profiles;
  v_existing public.employee_attendance_policies;
  v_current uuid;
  v_before jsonb;
  v_new public.employee_attendance_policies;
  v_version integer;
begin
  v_target := private.policy_target(p_profile);
  perform pg_advisory_xact_lock(hashtextextended('attendance_policy:' || p_profile::text, 0));
  if p_request is not null then
    select * into v_existing from public.employee_attendance_policies p where p.profile_id = p_profile and p.request_id = p_request;
    if found then
      return jsonb_build_object('outcome', 'CREATED', 'policy', private.policy_json(v_existing), 'repeated', true);
    end if;
  end if;
  v_current := private.policy_on(p_profile, p_from);
  v_before := case when v_current is null then null else private.policy_shape(v_current) end;
  if v_before = p_shape and not exists (
       select 1 from public.employee_attendance_policies p
        where p.profile_id = p_profile and p.superseded_at is null and p.effective_from > p_from) then
    select * into v_existing from public.employee_attendance_policies p where p.id = v_current;
    if v_existing.effective_to is null then
      return jsonb_build_object('outcome', 'UNCHANGED', 'policy', private.policy_json(v_existing));
    end if;
  end if;

  select coalesce(max(p.version), 0) + 1 into v_version from public.employee_attendance_policies p where p.profile_id = p_profile;
  insert into public.employee_attendance_policies (profile_id, version, arrangement, primary_office_id, field_punch_out_allowed,
      effective_from, reason, request_id, batch_id, created_by)
    values (p_profile, v_version, p_shape ->> 'arrangement', (p_shape ->> 'primaryOffice')::uuid,
      (p_shape ->> 'fieldPunchOutAllowed')::boolean, p_from, btrim(p_reason), p_request, p_batch, v_uid)
    returning * into v_new;
  insert into public.employee_allowed_offices (policy_id, office_id)
    select v_new.id, x::uuid from jsonb_array_elements_text(p_shape -> 'extraOffices') x;
  insert into public.employee_hybrid_days (policy_id, iso_dow, mode)
    select v_new.id, d::smallint, 'REMOTE' from jsonb_array_elements_text(p_shape -> 'remoteDays') d;
  -- versions that had not started by p_from give way to this one; the one in force is closed the day before
  update public.employee_attendance_policies p set superseded_at = now(), superseded_by = v_new.id
   where p.profile_id = p_profile and p.id <> v_new.id and p.superseded_at is null and p.effective_from >= p_from;
  update public.employee_attendance_policies p set effective_to = p_from - 1
   where p.profile_id = p_profile and p.id <> v_new.id and p.superseded_at is null and p.effective_from < p_from
     and (p.effective_to is null or p.effective_to >= p_from);

  perform private.write_audit('ATTENDANCE_POLICY_SET', 'attendance_policy', v_new.id, v_target.department_id, v_target.team_id,
    jsonb_build_object('profile', p_profile, 'version', v_version, 'from', p_from, 'before', v_before, 'after', p_shape,
      'reason', btrim(p_reason), 'batch', p_batch));
  return jsonb_build_object('outcome', 'CREATED', 'policy', private.policy_json(v_new));
end $$;
revoke all on function private.policy_apply(uuid, jsonb, date, text, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Which mode applies to a person on a day (server only; used by the punch check in phase 4)
-- ---------------------------------------------------------------------------
-- Field duty, travel and temporary work from home (date-range authorisations) are added in later phases, before this answer.
create or replace function private.attendance_policy_for(p_profile uuid, p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.employee_attendance_policies;
  v_mode text;
  v_offices jsonb;
begin
  select * into v from public.employee_attendance_policies p where p.id = private.policy_on(p_profile, p_day);
  if not found then
    return jsonb_build_object('mode', 'UNCONFIGURED', 'reason', 'NO_ARRANGEMENT');
  end if;
  v_mode := case
    when v.arrangement = 'REMOTE' then 'REMOTE'
    when v.arrangement = 'HYBRID' and exists (select 1 from public.employee_hybrid_days h where h.policy_id = v.id
                                               and h.iso_dow = extract(isodow from p_day)::integer and h.mode = 'REMOTE') then 'REMOTE'
    -- field staff without an authorisation for the day follow the office rule at their home office (no automatic exemption)
    else 'OFFICE' end;
  if v_mode = 'OFFICE' then
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'latitude', o.latitude, 'longitude', o.longitude,
                                                 'radiusM', o.radius_m, 'maxUncertaintyM', o.max_uncertainty_m) order by o.code), '[]'::jsonb)
      into v_offices
      from public.office_locations o
     where (o.id = v.primary_office_id or o.id in (select a.office_id from public.employee_allowed_offices a where a.policy_id = v.id))
       and o.pin_status = 'VERIFIED' and o.active and o.latitude is not null and o.longitude is not null
       and (o.effective_from is null or o.effective_from <= p_day) and (o.effective_to is null or o.effective_to >= p_day);
    if jsonb_array_length(v_offices) = 0 then
      return jsonb_build_object('mode', 'UNCONFIGURED', 'reason', 'NO_READY_OFFICE', 'policyId', v.id, 'policyVersion', v.version,
        'arrangement', v.arrangement);
    end if;
  end if;
  return jsonb_build_object('mode', v_mode, 'arrangement', v.arrangement, 'policyId', v.id, 'policyVersion', v.version,
    'enforcement', v.enforcement, 'remoteLocationVerification', v.remote_location_verification,
    'fieldPunchOutAllowed', v.field_punch_out_allowed, 'offices', coalesce(v_offices, '[]'::jsonb));
end $$;
revoke all on function private.attendance_policy_for(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Reading
-- ---------------------------------------------------------------------------
-- Every active employee with the arrangement in force today and the next one scheduled; filters and paging in the database.
-- p_filter: ALL, UNCONFIGURED, CONFIGURED or an arrangement.
create or replace function public.attendance_policies_list(p_filter text default 'ALL', p_department uuid default null,
  p_search text default null, p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.office_today();
  v_filter text := upper(btrim(coalesce(p_filter, 'ALL')));
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  perform private.require_policy_admin();
  if v_filter not in ('ALL', 'UNCONFIGURED', 'CONFIGURED', 'OFFICE', 'MULTI_OFFICE', 'HYBRID', 'REMOTE', 'FIELD') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = 'P0001';
  end if;
  if v_search is not null and char_length(v_search) > 100 then
    raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = 'P0001';
  end if;
  with people as (
    select p.id, p.full_name, private.base_department(p.department_id) as dept,
           coalesce(nullif(p.position, ''), pd.designation) as designation,
           cur.id as cur_id, cur.arrangement as cur_arr,
           (select n.id from public.employee_attendance_policies n
             where n.profile_id = p.id and n.superseded_at is null and n.effective_from > v_today
             order by n.effective_from limit 1) as next_id
      from public.profiles p
      left join public.employee_personal_details pd on pd.profile_id = p.id
      left join lateral (select c.id, c.arrangement from public.employee_attendance_policies c
                          where c.profile_id = p.id and c.superseded_at is null and c.effective_from <= v_today
                            and (c.effective_to is null or c.effective_to >= v_today)
                          order by c.effective_from desc, c.version desc limit 1) cur on true
     where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
  ), scoped as (
    select x.*, d.name as dept_name, d.slug as dept_slug from people x left join public.departments d on d.id = x.dept
     where (p_department is null or x.dept = private.base_department(p_department))
       and (v_search is null or x.full_name ilike '%' || replace(replace(v_search, '%', '\%'), '_', '\_') || '%'
            or coalesce(x.designation, '') ilike '%' || replace(replace(v_search, '%', '\%'), '_', '\_') || '%')
  ), filtered as (
    select s.* from scoped s
     where v_filter = 'ALL' or (v_filter = 'UNCONFIGURED' and s.cur_id is null) or (v_filter = 'CONFIGURED' and s.cur_id is not null)
        or s.cur_arr = v_filter
  )
  select jsonb_build_object(
    'today', v_today, 'me', auth.uid(),
    'counts', (select jsonb_build_object('total', count(*), 'configured', count(*) filter (where s.cur_id is not null),
                                         'unconfigured', count(*) filter (where s.cur_id is null)) from scoped s),
    'total', (select count(*) from filtered),
    'rows', coalesce((select jsonb_agg(r.row order by r.name, r.id) from (
        select f.full_name as name, f.id, jsonb_build_object(
          'profileId', f.id, 'name', f.full_name, 'designation', f.designation,
          'department', case when f.dept is null then null else jsonb_build_object('id', f.dept, 'name', f.dept_name, 'slug', f.dept_slug) end,
          'current', (select private.policy_json(c) from public.employee_attendance_policies c where c.id = f.cur_id),
          'next', (select private.policy_json(n) from public.employee_attendance_policies n where n.id = f.next_id)) as row
          from filtered f order by f.full_name, f.id limit v_limit offset v_offset) r), '[]'::jsonb),
    'offices', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name,
                                          'ready', o.pin_status = 'VERIFIED' and o.active) order by o.code)
                           from public.office_locations o where o.kind = 'OFFICE' and (o.effective_to is null or o.effective_to >= v_today)), '[]'::jsonb),
    'departments', coalesce((select jsonb_agg(distinct jsonb_build_object('id', d.id, 'name', d.name, 'slug', d.slug))
                               from people x join public.departments d on d.id = x.dept), '[]'::jsonb))
    into v_result;
  return v_result;
end $$;
revoke all on function public.attendance_policies_list(text, uuid, text, integer, integer) from public, anon;
grant execute on function public.attendance_policies_list(text, uuid, text, integer, integer) to authenticated;

-- every version for one person, newest first, superseded ones included
create or replace function public.attendance_policy_history(p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_policy_admin();
  if not exists (select 1 from public.profiles p where p.id = p_profile and p.role <> 'SUPER_ADMIN') then
    raise exception 'NOT_FOUND: That employee was not found.' using errcode = 'P0002';
  end if;
  return coalesce((select jsonb_agg(private.policy_json(p) order by p.version desc)
                     from public.employee_attendance_policies p where p.profile_id = p_profile), '[]'::jsonb);
end $$;
revoke all on function public.attendance_policy_history(uuid) from public, anon;
grant execute on function public.attendance_policy_history(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Writing
-- ---------------------------------------------------------------------------
-- one person, from a date (today or later). A retry with the same request id returns the version it created.
create or replace function public.attendance_policy_set(p_profile uuid, p_arrangement text, p_primary_office uuid,
  p_extra_offices uuid[], p_remote_days integer[], p_field_punch_out_allowed boolean, p_effective_from date, p_reason text,
  p_request uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_shape jsonb;
begin
  perform private.require_policy_admin();
  perform private.policy_check_from(p_effective_from);
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'VALIDATION_ERROR: Give a reason (5 to 500 characters).' using errcode = 'P0001';
  end if;
  v_shape := private.policy_validate(p_arrangement, p_primary_office, p_extra_offices, p_remote_days, p_field_punch_out_allowed, p_effective_from);
  return private.policy_apply(p_profile, v_shape, p_effective_from, p_reason, p_request, null);
end $$;
revoke all on function public.attendance_policy_set(uuid, text, uuid, uuid[], integer[], boolean, date, text, uuid) from public, anon;
grant execute on function public.attendance_policy_set(uuid, text, uuid, uuid[], integer[], boolean, date, text, uuid) to authenticated;

-- remove a person's arrangement from a date: they are "not configured" again (today's behaviour). Nothing is deleted.
create or replace function public.attendance_policy_clear(p_profile uuid, p_effective_from date, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_target public.profiles;
  v_current uuid;
  v_closed integer;
  v_superseded integer;
begin
  perform private.require_policy_admin();
  perform private.policy_check_from(p_effective_from);
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'VALIDATION_ERROR: Give a reason (5 to 500 characters).' using errcode = 'P0001';
  end if;
  v_target := private.policy_target(p_profile);
  perform pg_advisory_xact_lock(hashtextextended('attendance_policy:' || p_profile::text, 0));
  v_current := private.policy_on(p_profile, p_effective_from);
  update public.employee_attendance_policies p set superseded_at = now()
   where p.profile_id = p_profile and p.superseded_at is null and p.effective_from >= p_effective_from;
  get diagnostics v_superseded = row_count;
  update public.employee_attendance_policies p set effective_to = p_effective_from - 1
   where p.profile_id = p_profile and p.superseded_at is null and p.effective_from < p_effective_from
     and (p.effective_to is null or p.effective_to >= p_effective_from);
  get diagnostics v_closed = row_count;
  if v_closed + v_superseded = 0 then
    return jsonb_build_object('outcome', 'UNCHANGED');
  end if;
  perform private.write_audit('ATTENDANCE_POLICY_CLEARED', 'attendance_policy', v_current, v_target.department_id, v_target.team_id,
    jsonb_build_object('profile', p_profile, 'from', p_effective_from, 'before', case when v_current is null then null else private.policy_shape(v_current) end,
      'reason', btrim(p_reason)));
  return jsonb_build_object('outcome', 'CLEARED');
end $$;
revoke all on function public.attendance_policy_clear(uuid, date, text) from public, anon;
grant execute on function public.attendance_policy_clear(uuid, date, text) to authenticated;

-- the same arrangement for up to 500 people. p_dry_run: checks everyone and returns what would change, writing nothing.
-- Otherwise all or nothing (any error refuses the whole batch), and a retry with the same batch id returns the first result.
create or replace function public.attendance_policies_bulk_set(p_profiles uuid[], p_arrangement text, p_primary_office uuid,
  p_extra_offices uuid[], p_remote_days integer[], p_field_punch_out_allowed boolean, p_effective_from date, p_reason text,
  p_batch uuid, p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_policy_admin();
  v_ids uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_profiles, '{}'::uuid[])) x where x is not null), '{}'::uuid[]);
  v_shape jsonb;
  v_id uuid;
  v_rows jsonb := '[]'::jsonb;
  v_res jsonb;
  v_name text;
  v_cur uuid;
  v_problem text;
  v_done public.attendance_policy_batches;
begin
  if p_batch is null then
    raise exception 'VALIDATION_ERROR: The batch id is missing.' using errcode = 'P0001';
  end if;
  if not coalesce(p_dry_run, true) then
    select * into v_done from public.attendance_policy_batches b where b.id = p_batch;
    if found then
      if v_done.created_by is distinct from v_uid then
        raise exception 'CONFLICT: That batch id is already used.' using errcode = 'P0001';
      end if;
      return v_done.result || jsonb_build_object('repeated', true);
    end if;
  end if;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 500 then
    raise exception 'VALIDATION_ERROR: Choose 1 to 500 employees.' using errcode = 'P0001';
  end if;
  perform private.policy_check_from(p_effective_from);
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'VALIDATION_ERROR: Give a reason (5 to 500 characters).' using errcode = 'P0001';
  end if;
  v_shape := private.policy_validate(p_arrangement, p_primary_office, p_extra_offices, p_remote_days, p_field_punch_out_allowed, p_effective_from);

  if coalesce(p_dry_run, true) then
    foreach v_id in array v_ids loop
      select p.full_name into v_name from public.profiles p where p.id = v_id;
      v_problem := case
        when not exists (select 1 from public.profiles p where p.id = v_id and p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN') then 'Not found or not active.'
        when v_id = v_uid then 'Another HR member must set your own work arrangement.' end;
      v_cur := private.policy_on(v_id, p_effective_from);
      v_rows := v_rows || jsonb_build_object('profileId', v_id, 'name', v_name, 'problem', v_problem,
        'before', case when v_cur is null then null else (select private.policy_json(c) from public.employee_attendance_policies c where c.id = v_cur) end,
        'change', case when v_problem is not null then 'REFUSED'
                       when v_cur is not null and private.policy_shape(v_cur) = v_shape
                            and not exists (select 1 from public.employee_attendance_policies n where n.profile_id = v_id and n.superseded_at is null
                                              and n.effective_from > p_effective_from)
                            and (select c.effective_to is null from public.employee_attendance_policies c where c.id = v_cur) then 'UNCHANGED'
                       else 'NEW' end);
    end loop;
    return jsonb_build_object('dryRun', true, 'rows', v_rows,
      'new', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'change' = 'NEW'),
      'unchanged', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'change' = 'UNCHANGED'),
      'refused', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'change' = 'REFUSED'));
  end if;

  -- all or nothing: the first refusal raises and nothing of the batch stays
  foreach v_id in array (select array_agg(x order by x) from unnest(v_ids) x) loop
    v_res := private.policy_apply(v_id, v_shape, p_effective_from, p_reason, p_batch, p_batch);
    v_rows := v_rows || jsonb_build_object('profileId', v_id, 'outcome', v_res ->> 'outcome', 'policyId', v_res #>> '{policy,id}');
  end loop;
  v_res := jsonb_build_object('dryRun', false, 'batchId', p_batch, 'rows', v_rows,
    'created', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'outcome' = 'CREATED'),
    'unchanged', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'outcome' = 'UNCHANGED'));
  insert into public.attendance_policy_batches (id, created_by, arrangement, effective_from, reason, profile_ids, result)
    values (p_batch, v_uid, v_shape ->> 'arrangement', p_effective_from, btrim(p_reason), v_ids, v_res);
  perform private.write_audit('ATTENDANCE_POLICY_BULK_SET', 'attendance_policy_batch', p_batch, null, null,
    jsonb_build_object('people', cardinality(v_ids), 'arrangement', v_shape, 'from', p_effective_from, 'reason', btrim(p_reason),
      'created', v_res -> 'created', 'unchanged', v_res -> 'unchanged'));
  return v_res;
end $$;
revoke all on function public.attendance_policies_bulk_set(uuid[], text, uuid, uuid[], integer[], boolean, date, text, uuid, boolean) from public, anon;
grant execute on function public.attendance_policies_bulk_set(uuid[], text, uuid, uuid[], integer[], boolean, date, text, uuid, boolean) to authenticated;

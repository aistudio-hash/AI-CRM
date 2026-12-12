-- =============================================================================
-- Crocodial activity reports: an Operations Head / Department Head exports a PDF of the Crocodial activity of the people under them and
-- sends it to HR; HR reads the reports in its own dashboard ("Crocodial Activity").
--
-- Read-only towards Crocodial: nothing here reads from or writes to Crocodial. Every figure comes from the copy the sync already keeps, through the
-- same helpers the dashboards use (private.croc_person_state, croc_window, croc_call_summary, croc_person_calls, croc_number_key; the follow-up figures are
-- those of public.croc_activity), so the screen, the PDF and the saved copy show the same numbers for the same filters and the same data. The report
-- leaves out what a report never shows (the per-day chart, the recent calls, the lead counts), which is most of croc_activity's cost.
--
--   public.croc_report_access()       what the caller may open (submit reports / read the HR inbox)
--   public.croc_report_options()      the departments, divisions and employees the caller may report on (for the filters)
--   public.croc_report_build(...)     THE report: one section per (department, division), each with its own totals and employees. Sales and
--                                     Support are never added together. The screen, the PDF and the saved copy all come from this function.
--   public.croc_report_submit(...)    saves the PDF's record (the file is stored by the server), refuses a duplicate, tells HR, audits
--   public.croc_reports_list(...)     submitted reports: the submitter's own history, or HR's inbox, filtered / searched / paged
--   public.croc_report_filters()      the choices of the HR filters
--   public.croc_report_get(id, action) one report with where its file is stored; the open / download is audited
--
-- Who: Operations Head and Department Head (stored role DEPARTMENT_HEAD) prepare and send, only for the people private.croc_can_view lets them
-- see (their own departments and sides). HR reads: every active HR member who is not a Recruiter (as private.is_hr_leadership), the Super
-- Admin, and a Department HR only for their own department. Nobody else, and nobody by id.
--
-- Safe to run twice. The code works before this migration is run (the screens say the feature is not switched on yet).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The table: one row per submitted report (one department, one side, one period); never deleted
-- ---------------------------------------------------------------------------
create table if not exists public.croc_activity_reports (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments (id) on delete cascade,
  division text not null check (division in ('SALES', 'SUPPORT')),
  period_start date not null,
  period_end date not null,
  period_preset text check (period_preset is null or length(period_preset) <= 40),
  designation_filter text check (designation_filter is null or designation_filter in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')),
  employee_filter uuid references public.profiles (id) on delete set null,
  employee_filter_name text,
  -- the section exactly as it was drawn (the people and the totals): what HR was sent, whatever happens to the data later
  content jsonb not null,
  summary jsonb not null,
  data_hash text not null,
  dedupe_key text not null,
  last_sync_at timestamptz,
  file_name text not null check (length(file_name) between 1 and 200),
  storage_provider text not null default 'SUPABASE' check (storage_provider in ('SUPABASE', 'R2')),
  storage_bucket text not null,
  storage_path text not null,
  storage_ref text,
  storage_etag text,
  file_size bigint not null check (file_size > 0),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  submitted_by uuid references public.profiles (id) on delete set null,
  submitted_by_name text not null,
  submitted_designation text not null check (submitted_designation in ('OH', 'DH')),
  submitted_at timestamptz not null default now(),
  request_id uuid not null unique,
  constraint croc_activity_reports_period_check check (period_end >= period_start and period_end - period_start <= 92)
);
-- the same report (same filters, same figures) is never sent twice by the same person
create unique index if not exists croc_activity_reports_dedupe_idx on public.croc_activity_reports (submitted_by, dedupe_key);
create index if not exists croc_activity_reports_inbox_idx on public.croc_activity_reports (submitted_at desc);
create index if not exists croc_activity_reports_dept_idx on public.croc_activity_reports (department_id, division, submitted_at desc);
create index if not exists croc_activity_reports_by_idx on public.croc_activity_reports (submitted_by, submitted_at desc);
alter table public.croc_activity_reports enable row level security;
-- no policy and no grant: the rows are reached only through the security definer functions below
revoke all on public.croc_activity_reports from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who is who
-- ---------------------------------------------------------------------------
-- the caller is an active Operations Head or Department Head (not the head of HR, who reads these reports and never sends them)
create or replace function private.croc_report_is_head()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.my_role() = 'DEPARTMENT_HEAD'
                  and not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id where p.id = auth.uid() and d.slug = 'hr'), false)
$$;

-- ... and covers at least one department side where Crocodial is switched on (what shows the Export / Send buttons)
create or replace function private.croc_report_can_prepare()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.croc_report_is_head()
     and exists (select 1 from private.scopes_of(auth.uid()) s
                   join public.crocodial_rollout ro on ro.department_id = s.department_id and ro.allowed and (s.division is null or ro.division = s.division))
$$;

-- the people the caller may report on: the latest approved, switched-on Crocodial mapping of each person the caller may see
-- (private.croc_can_view: the departments and sides of their scope), then the filters. The caller is not listed (as in croc_team_activity).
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
     and private.croc_can_view(b.profile_id, b.department_id, b.division)
$$;

create or replace function private.croc_report_designation(p_role text, p_is_oh boolean)
returns text language sql immutable set search_path = '' as $$
  select case p_role when 'DEPARTMENT_HEAD' then case when p_is_oh then 'Operations Head' else 'Department Head' end
                     when 'TEAM_HEAD' then 'Team Lead' when 'TEAM_MEMBER' then 'Team Member' else initcap(replace(lower(p_role), '_', ' ')) end
$$;

create or replace function private.croc_report_role_detail(p_sub_role text)
returns text language sql immutable set search_path = '' as $$
  select case p_sub_role when 'TELECALLER' then 'Telecaller' when 'BUSINESS_ASSOCIATE' then 'Business Associate' when 'INFLUENCER' then 'Influencer'
                         when 'VISIT_SALES' then 'Visit Sales' when 'BUSINESS_PARTNER' then 'Business Partner' end
$$;

-- the same report, the same figures: one key (used to refuse a second identical submission)
create or replace function private.croc_report_key(p_department uuid, p_division text, p_from date, p_to date, p_designation text, p_profile uuid, p_hash text)
returns text language sql stable set search_path = '' as $$
  select md5(concat_ws('|', p_department::text, p_division, p_from::text, p_to::text, coalesce(p_designation, '-'), coalesce(p_profile::text, '-'), p_hash))
$$;

-- HR members who read every department's reports: the Super Admin and every active HR member who is not a Recruiter (20270427000100)
-- A Department HR reads only the reports of their own department.
create or replace function private.croc_report_hr_recipient_ids(p_department uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.id
    from public.profiles p
    left join public.departments d on d.id = p.department_id
   where p.status = 'ACTIVE'
     and ((d.slug = 'hr' and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') and not coalesce(p.is_operations_head, false)
           and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')
          or (p.role = 'TEAM_MEMBER' and p.hr_sub_role = 'HR_DEPARTMENT' and d.slug not in ('hr', 'accounts')
              and private.base_department(p.department_id) = private.base_department(p_department)))
$$;

-- whether the caller may open this report (one report; the lists apply the same rule set-based)
create or replace function private.croc_report_can_read(p_submitted_by uuid, p_department uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    (p_submitted_by = auth.uid() and private.croc_report_is_head())
    or private.is_hr_leadership()
    or (private.department_hr_scope() is not null and private.base_department(private.department_hr_scope()) = private.base_department(p_department))
  )
$$;

revoke all on function private.croc_report_is_head() from public, anon, authenticated;
revoke all on function private.croc_report_can_prepare() from public, anon, authenticated;
revoke all on function private.croc_report_roster(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function private.croc_report_designation(text, boolean) from public, anon, authenticated;
revoke all on function private.croc_report_role_detail(text) from public, anon, authenticated;
revoke all on function private.croc_report_key(uuid, text, date, date, text, uuid, text) from public, anon, authenticated;
revoke all on function private.croc_report_hr_recipient_ids(uuid) from public, anon, authenticated;
revoke all on function private.croc_report_can_read(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. What the caller may open
-- ---------------------------------------------------------------------------
create or replace function public.croc_report_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'submit', private.croc_report_can_prepare(),
    'read', coalesce(private.is_hr_leadership() or private.department_hr_scope() is not null, false),
    'scope', case when private.is_hr_leadership() then 'ALL' when private.department_hr_scope() is not null then 'DEPARTMENT' end)
$$;

-- ---------------------------------------------------------------------------
-- 4. The choices of the filters (no activity is read)
-- ---------------------------------------------------------------------------
create or replace function public.croc_report_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if not private.croc_report_is_head() then
    return jsonb_build_object('departments', '[]'::jsonb, 'employees', '[]'::jsonb);
  end if;
  return (
    with r as (select * from private.croc_report_roster(null, null, null, null))
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name, 'divisions', divs) order by department_name)
                                 from (select department_id, max(department_name) as department_name,
                                              jsonb_agg(distinct division order by division) as divs from r group by department_id) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'designation', private.croc_report_designation(role, is_oh),
                                                                    'role', role, 'departmentId', department_id, 'division', division) order by full_name)
                               from r), '[]'::jsonb))
  );
end $$;

-- The follow-up figures of one person for the period, exactly as public.croc_activity computes them (20270117000200): the follow-ups the person created
-- under an approved mapping in effect when it was created; scheduled / completed by the scheduled date inside the period; overdue = not done and past
-- its date now (not windowed). crocodial_activity_reports_test.sql compares them with croc_team_activity person by person.
create or replace function private.croc_report_followups(p_profile uuid, p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with maps as (
    select m.connection_id, m.external_employee_id as ext, m.effective_from as f, coalesce(m.ended_at, 'infinity'::timestamptz) as t
      from public.crocodial_employee_mappings m
     where m.profile_id = p_profile and m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
  ),
  fups as (
    select x.* from public.crocodial_ext_followups x join maps on maps.connection_id = x.connection_id and maps.ext = x.created_by_ext
     where x.missing_since is null and coalesce(x.external_created_at, x.scheduled_at) >= maps.f and coalesce(x.external_created_at, x.scheduled_at) < maps.t
  )
  select jsonb_build_object(
    'scheduled', count(*) filter (where scheduled_at >= p_start and scheduled_at < p_end),
    'completed', count(*) filter (where scheduled_at >= p_start and scheduled_at < p_end and done),
    'completionRate', case when count(*) filter (where scheduled_at >= p_start and scheduled_at < p_end) > 0
                           then round(100.0 * count(*) filter (where scheduled_at >= p_start and scheduled_at < p_end and done)
                                      / count(*) filter (where scheduled_at >= p_start and scheduled_at < p_end), 1) end,
    'overdue', count(*) filter (where not coalesce(done, false) and scheduled_at < now()))
  from fups
$$;
revoke all on function private.croc_report_followups(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. THE report
-- ---------------------------------------------------------------------------
-- One section per (department, division). A person is in exactly one section (the department and side of their approved mapping), so nothing is
-- counted twice and Sales never mixes with Support. Per person the figures are those of public.croc_activity (the same call the dashboard makes).
-- (The per-person calls come from private.croc_call_summary, which public.croc_activity itself uses.)
-- Section totals follow public.croc_team_activity: only people whose Crocodial data has been read are added up; the others are listed as "not
-- available", never as zero. uniqueNumbers counts each phone number once across the section's people.
create or replace function public.croc_report_build(p_from date default null, p_to date default null, p_department uuid default null, p_division text default null,
                                                    p_designation text default null, p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  me public.profiles;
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
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = v_me and status = 'ACTIVE';
  if me.id is null or not private.croc_report_is_head() then
    raise exception 'FORBIDDEN: Only Operations Heads and Department Heads can prepare Crocodial activity reports.' using errcode = '42501';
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
    if v_avail then
      -- the person's days in their own account's time zone, both ends included (private.croc_window)
      select * into pw from private.croc_window(st.o_tz, w.o_from, w.o_to);
      v_c := private.croc_call_summary(r.profile_id, pw.o_start, pw.o_end);
      v_f := private.croc_report_followups(r.profile_id, pw.o_start, pw.o_end);
      -- the phone numbers this person called, once each, for the section's unique count
      select coalesce(jsonb_agg(k), '[]'::jsonb) into v_keys
        from (select distinct private.croc_number_key(x.phone_number) as k
                from private.croc_person_calls(r.profile_id, pw.o_start, pw.o_end) x
               where x.call_type = 'outgoing' and private.croc_number_key(x.phone_number) is not null) q;
      v_numbers := jsonb_set(v_numbers, array[v_sk], coalesce(v_numbers -> v_sk, '[]'::jsonb) || v_keys, true);
    end if;
    v_people := v_people || jsonb_build_object(
      'profileId', r.profile_id, 'name', r.full_name, 'role', r.role, 'designation', private.croc_report_designation(r.role, r.is_oh),
      'roleDetail', private.croc_report_role_detail(r.sales_sub_role), 'teamName', r.team_name, 'timezone', coalesce(st.o_tz, r.tz),
      'departmentId', r.department_id, 'departmentName', r.department_name, 'division', r.division,
      'available', v_avail, 'stale', coalesce(st.o_stale, true), 'lastSyncAt', st.o_last_ok,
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
      'caller', jsonb_build_object('id', me.id, 'name', me.full_name, 'designation', case when me.is_operations_head then 'OH' else 'DH' end,
                                   'designationName', private.croc_report_designation(me.role::text, me.is_operations_head)),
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

-- ---------------------------------------------------------------------------
-- 6. A report as the lists show it (never the saved content)
-- ---------------------------------------------------------------------------
create or replace function private.croc_report_json(r public.croc_activity_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'departmentId', r.department_id, 'department', (select d.name from public.departments d where d.id = r.department_id), 'division', r.division,
    'periodStart', r.period_start, 'periodEnd', r.period_end, 'periodPreset', r.period_preset,
    'designationFilter', r.designation_filter, 'employeeFilterId', r.employee_filter, 'employeeFilterName', r.employee_filter_name,
    'submittedById', r.submitted_by, 'submittedBy', r.submitted_by_name, 'submittedDesignation', r.submitted_designation, 'submittedAt', r.submitted_at,
    'lastSyncAt', r.last_sync_at, 'fileName', r.file_name, 'fileSize', r.file_size, 'summary', r.summary)
$$;
revoke all on function private.croc_report_json(public.croc_activity_reports) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Submit: record the stored PDF, refuse a duplicate, tell HR
-- ---------------------------------------------------------------------------
-- The server prepares the report with croc_report_build (as the caller), draws and stores the PDF, then calls this with the section's hash.
-- This function builds the report AGAIN, in its own transaction, and refuses unless the figures are still the ones the PDF was drawn from: what is
-- saved is always what the database says, never what the browser or the server claims.
create or replace function public.croc_report_submit(p_from date, p_to date, p_department uuid, p_division text, p_designation text, p_profile uuid,
                                                     p_preset text, p_request_id uuid, p_data_hash text, p_file jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  v_b jsonb;
  s jsonb;
  v_key text;
  v_prev timestamptz;
  v_sha text := p_file ->> 'sha256';
  v_size bigint;
  v_oh boolean;
  rep public.croc_activity_reports;
  v_to uuid;
  v_dept text;
  v_emp text;
  v_sent integer := 0;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or not private.croc_report_is_head() then
    raise exception 'FORBIDDEN: Only Operations Heads and Department Heads can send Crocodial activity reports to HR.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'VALIDATION_ERROR: The request has no id. Reload the page and try again.' using errcode = '22023';
  end if;
  if p_department is null or p_division is null or p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: A report covers one department and one side (Sales or Support).' using errcode = '22023';
  end if;
  -- a retried request (a double click, a network retry) returns what the first one did and sends nothing again
  select * into rep from public.croc_activity_reports where request_id = p_request_id;
  if rep.id is not null then
    if rep.submitted_by is distinct from me.id then
      raise exception 'CONFLICT: Reload the page and try again.' using errcode = 'P0001';
    end if;
    return jsonb_build_object('report', private.croc_report_json(rep), 'repeated', true);
  end if;
  v_size := nullif(p_file ->> 'size', '')::bigint;
  if p_file is null or p_file ->> 'bucket' is distinct from 'hr-documents' or (p_file ->> 'path') is null or (p_file ->> 'path') not like 'crocodial-reports/%'
     or v_size is null or v_size <= 0 or v_sha is null or v_sha !~ '^[0-9a-f]{64}$' or coalesce(p_file ->> 'fileName', '') = '' then
    raise exception 'VALIDATION_ERROR: The report file was not stored. Please try again.' using errcode = '22023';
  end if;
  if p_data_hash is null or length(p_data_hash) <> 32 then
    raise exception 'VALIDATION_ERROR: The report has no figures to send.' using errcode = '22023';
  end if;

  v_b := public.croc_report_build(p_from, p_to, p_department, p_division, p_designation, p_profile);
  select x into s from jsonb_array_elements(v_b -> 'sections') x where x ->> 'departmentId' = p_department::text and x ->> 'division' = p_division;
  if s is null then
    raise exception 'VALIDATION_ERROR: There is no Crocodial activity to report for this selection.' using errcode = '22023';
  end if;
  if (s ->> 'connectedEmployees')::int = (s ->> 'unavailable')::int then
    raise exception 'VALIDATION_ERROR: Crocodial data has not been read yet for these employees, so there is nothing to report. Sync the data first.' using errcode = '22023';
  end if;
  if s ->> 'dataHash' is distinct from p_data_hash then
    raise exception 'CONFLICT: The Crocodial figures changed while the report was being prepared. Please send it again.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.croc_report_hr_recipient_ids(p_department)) then
    raise exception 'CONFLICT: No HR member is set up to receive this report yet. Ask the Managing Director.' using errcode = 'P0001';
  end if;

  v_key := private.croc_report_key(p_department, p_division, (v_b ->> 'from')::date, (v_b ->> 'to')::date, p_designation, p_profile, p_data_hash);
  -- one at a time per report: two clicks on two tabs cannot both pass the duplicate check
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('croc_report:' || me.id::text || ':' || v_key, 0));
  select a.submitted_at into v_prev from public.croc_activity_reports a where a.submitted_by = me.id and a.dedupe_key = v_key;
  if v_prev is not null then
    raise exception 'CONFLICT: This report was already sent to HR on % and nothing has changed since.',
      to_char(v_prev at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') using errcode = 'P0001';
  end if;

  v_oh := coalesce(me.is_operations_head, false);
  select p.full_name into v_emp from public.profiles p where p.id = p_profile;
  begin
    insert into public.croc_activity_reports (department_id, division, period_start, period_end, period_preset, designation_filter, employee_filter, employee_filter_name,
        content, summary, data_hash, dedupe_key, last_sync_at, file_name, storage_provider, storage_bucket, storage_path, storage_ref, storage_etag, file_size, file_sha256,
        submitted_by, submitted_by_name, submitted_designation, request_id)
    values (p_department, p_division, (v_b ->> 'from')::date, (v_b ->> 'to')::date, nullif(left(btrim(coalesce(p_preset, '')), 40), ''), p_designation, p_profile, v_emp,
        s - 'alreadySent', jsonb_build_object('totals', s -> 'totals', 'employees', s -> 'connectedEmployees', 'unavailable', s -> 'unavailable'), p_data_hash, v_key,
        (s ->> 'lastSyncAt')::timestamptz, left(p_file ->> 'fileName', 200), coalesce(nullif(p_file ->> 'provider', ''), 'SUPABASE'), 'hr-documents', p_file ->> 'path',
        p_file ->> 'reference', p_file ->> 'etag', v_size, v_sha, me.id, me.full_name, case when v_oh then 'OH' else 'DH' end, p_request_id)
    returning * into rep;
  exception when unique_violation then
    raise exception 'CONFLICT: This report was already sent to HR and nothing has changed since.' using errcode = 'P0001';
  end;

  select d.name into v_dept from public.departments d where d.id = p_department;
  for v_to in select private.croc_report_hr_recipient_ids(p_department) loop
    perform private.notify(v_to, 'CROC_ACTIVITY_REPORT_RECEIVED',
      format('Crocodial activity report from %s: %s %s', me.full_name, v_dept, initcap(lower(p_division))),
      format('%s to %s', to_char(rep.period_start, 'DD Mon YYYY'), to_char(rep.period_end, 'DD Mon YYYY')),
      'croc_activity_report', rep.id);
    v_sent := v_sent + 1;
  end loop;
  perform private.write_audit('CROC_ACTIVITY_REPORT_SUBMITTED', 'croc_activity_report', rep.id, p_department, null,
    jsonb_build_object('division', p_division, 'from', rep.period_start, 'to', rep.period_end, 'designation', p_designation, 'employee', p_profile,
                       'notified', v_sent, 'size', v_size));
  return jsonb_build_object('report', private.croc_report_json(rep), 'repeated', false, 'notified', v_sent);
end $$;

-- ---------------------------------------------------------------------------
-- 8. The lists: the submitter's own history, or HR's inbox (same rule, set-based)
-- ---------------------------------------------------------------------------
create or replace function public.croc_reports_list(p_department uuid default null, p_division text default null, p_submitted_by uuid default null,
                                                    p_from date default null, p_to date default null, p_q text default null, p_mine boolean default false,
                                                    p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_all boolean;
  v_head boolean;
  v_dept uuid;
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_division is not null and p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'VALIDATION_ERROR: The start date is after the end date.' using errcode = '22023';
  end if;
  v_all := coalesce(private.is_hr_leadership(), false) and not coalesce(p_mine, false);
  v_head := private.croc_report_is_head();
  v_dept := case when coalesce(p_mine, false) then null else private.base_department(private.department_hr_scope()) end;
  if not (v_all or v_head or v_dept is not null) then
    raise exception 'FORBIDDEN: You cannot open Crocodial activity reports.' using errcode = '42501';
  end if;
  if v_q is not null then
    v_q := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return (
    with f as (
      select r.id, r.submitted_at
        from public.croc_activity_reports r
        join public.departments d on d.id = r.department_id
       where (v_all
              or (v_head and r.submitted_by = v_me)
              or (v_dept is not null and coalesce(d.facet_of, d.id) = v_dept))
         and (not coalesce(p_mine, false) or r.submitted_by = v_me)
         and (p_department is null or r.department_id = p_department)
         and (p_division is null or r.division = p_division)
         and (p_submitted_by is null or r.submitted_by = p_submitted_by)
         -- the reporting period overlaps the one asked for
         and (p_from is null or r.period_end >= p_from)
         and (p_to is null or r.period_start <= p_to)
         and (v_q is null or lower(concat_ws(' ', d.name, r.division, r.submitted_by_name, r.submitted_designation, r.employee_filter_name,
                                             to_char(r.period_start, 'DD Mon YYYY'), to_char(r.period_end, 'DD Mon YYYY'), r.period_preset, r.file_name)) like v_q escape '\')),
    pg as (select id from f order by submitted_at desc, id offset (v_page - 1) * v_size limit v_size)
    select jsonb_build_object('total', (select count(*) from f), 'page', v_page, 'pageSize', v_size,
                              'items', coalesce((select jsonb_agg(private.croc_report_json(r) order by r.submitted_at desc, r.id)
                                                   from public.croc_activity_reports r join pg on pg.id = r.id), '[]'::jsonb))
  );
end $$;

-- the choices of HR's filters: only departments and submitters that have a report the caller may open
create or replace function public.croc_report_filters()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_all boolean;
  v_dept uuid;
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  v_all := coalesce(private.is_hr_leadership(), false);
  v_dept := private.base_department(private.department_hr_scope());
  if not (v_all or v_dept is not null) then
    raise exception 'FORBIDDEN: You cannot open Crocodial activity reports.' using errcode = '42501';
  end if;
  return (
    with f as (
      select r.department_id, d.name as dname, r.submitted_by, r.submitted_by_name
        from public.croc_activity_reports r join public.departments d on d.id = r.department_id
       where v_all or coalesce(d.facet_of, d.id) = v_dept)
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', dname) order by dname) from (select distinct department_id, dname from f) g), '[]'::jsonb),
      'submitters', coalesce((select jsonb_agg(jsonb_build_object('id', submitted_by, 'name', submitted_by_name) order by submitted_by_name)
                                from (select distinct submitted_by, submitted_by_name from f where submitted_by is not null) g), '[]'::jsonb))
  );
end $$;

-- ---------------------------------------------------------------------------
-- 9. One report, with where its file is stored (the server reads the file only after this answered); opening and downloading are audited
-- ---------------------------------------------------------------------------
create or replace function public.croc_report_get(p_id uuid, p_action text default 'VIEW')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.croc_activity_reports;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('VIEW', 'DOWNLOAD') then
    raise exception 'VALIDATION_ERROR: Choose view or download.' using errcode = '22023';
  end if;
  select * into r from public.croc_activity_reports where id = p_id;
  -- a report the caller may not open is "not found", the same answer as one that does not exist
  if r.id is null or not private.croc_report_can_read(r.submitted_by, r.department_id) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0002';
  end if;
  perform private.write_audit('CROC_ACTIVITY_REPORT_' || p_action, 'croc_activity_report', r.id, r.department_id, null,
    jsonb_build_object('division', r.division, 'from', r.period_start, 'to', r.period_end));
  return private.croc_report_json(r) || jsonb_build_object('storage', jsonb_build_object(
    'provider', r.storage_provider, 'bucket', r.storage_bucket, 'path', r.storage_path, 'sha256', r.file_sha256, 'size', r.file_size));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Grants
-- ---------------------------------------------------------------------------
revoke all on function public.croc_report_access() from public, anon;
revoke all on function public.croc_report_options() from public, anon;
revoke all on function public.croc_report_build(date, date, uuid, text, text, uuid) from public, anon;
revoke all on function public.croc_report_submit(date, date, uuid, text, text, uuid, text, uuid, text, jsonb) from public, anon;
revoke all on function public.croc_reports_list(uuid, text, uuid, date, date, text, boolean, integer, integer) from public, anon;
revoke all on function public.croc_report_filters() from public, anon;
revoke all on function public.croc_report_get(uuid, text) from public, anon;
grant execute on function public.croc_report_access() to authenticated;
grant execute on function public.croc_report_options() to authenticated;
grant execute on function public.croc_report_build(date, date, uuid, text, text, uuid) to authenticated;
grant execute on function public.croc_report_submit(date, date, uuid, text, text, uuid, text, uuid, text, jsonb) to authenticated;
grant execute on function public.croc_reports_list(uuid, text, uuid, date, date, text, boolean, integer, integer) to authenticated;
grant execute on function public.croc_report_filters() to authenticated;
grant execute on function public.croc_report_get(uuid, text) to authenticated;

notify pgrst, 'reload schema';

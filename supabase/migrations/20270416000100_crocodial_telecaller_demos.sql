-- =============================================================================
-- Crocodial › Demos (CRM): a Telecaller is credited with the demos of the leads they handed over (owner's request, 7 December 2026).
--
-- Before: private.croc_demo_summary counted only the demos ASSIGNED to the person (ba_demos.assigned_to), i.e. the Business Associate who
-- gives the demo. The connected Crocodial employees are mostly Telecallers, so "Demos (CRM)" on the Crocodial pages read 0 / 0 for them even
-- when their leads had demos.
-- Now a person's demos are (private.croc_demo_rows):
--   * the demos they give (assigned_to), as before; and
--   * for a Telecaller, the demos of the leads they handed over: the lead's owner when the owner is a Telecaller, otherwise the Telecaller
--     recorded on the hand-over (ba_contacts.telecaller_id): the same rule as private.ba_contact_telecaller (20270327000100), which the
--     Telecaller's My Demos already uses.
-- A demo is still one record however often it is rescheduled; the figures (scheduled, completed, cancelled, upcoming) are unchanged.
-- croc_team_activity (copied from 20270117000200, only the two demo totals changed) counts each demo ONCE in the team totals, so a demo whose
-- Telecaller and Business Associate are both listed is not counted twice.
-- Read-only: no table, row or permission changes. Safe to run twice.
-- =============================================================================

-- every demo credited to a person (no period: the callers filter by start time)
create or replace function private.croc_demo_rows(p_profile uuid)
returns table (id uuid, starts_at timestamptz, status text) language sql stable security definer set search_path = '' as $$
  -- the demos the person gives (a Business Associate)
  select d.id, d.starts_at, d.status from public.ba_demos d where d.assigned_to = p_profile
  union
  -- a Telecaller's own leads (the owner is the Telecaller)
  select d.id, d.starts_at, d.status
    from public.profiles me
    join public.customers l on l.owner_id = me.id
    join public.ba_contacts c on c.lead_id = l.id
    join public.ba_demos d on d.contact_id = c.id
   where me.id = p_profile and me.sales_sub_role = 'TELECALLER'
  union
  -- the hand-overs that recorded the Telecaller, when the lead's owner is not a Telecaller (otherwise that owner is the lead's Telecaller)
  select d.id, d.starts_at, d.status
    from public.profiles me
    join public.ba_contacts c on c.telecaller_id = me.id
    join public.customers l on l.id = c.lead_id
    join public.ba_demos d on d.contact_id = c.id
   where me.id = p_profile and me.sales_sub_role = 'TELECALLER'
     and not exists (select 1 from public.profiles o where o.id = l.owner_id and o.sales_sub_role = 'TELECALLER')
$$;

-- the CRM demo figures of a person (same shape and meaning as 20270117000200; now from croc_demo_rows)
create or replace function private.croc_demo_summary(p_profile uuid, p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'scheduled', count(*) filter (where d.starts_at >= p_start and d.starts_at < p_end and d.status <> 'CANCELLED'),
    'completed', count(*) filter (where d.starts_at >= p_start and d.starts_at < p_end and d.status = 'COMPLETED'),
    'cancelled', count(*) filter (where d.starts_at >= p_start and d.starts_at < p_end and d.status = 'CANCELLED'),
    'upcoming', count(*) filter (where d.starts_at >= now() and d.status in ('SCHEDULED', 'RESCHEDULED')))
  from private.croc_demo_rows(p_profile) d
$$;

-- ---------------------------------------------------------------------------
-- croc_team_activity: as 20270117000200; demosScheduled / demosCompleted in the totals now count each demo once across the people
-- ---------------------------------------------------------------------------
create or replace function public.croc_team_activity(p_from date default null, p_to date default null, p_department uuid default null, p_team uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_people jsonb := '[]'::jsonb;
  v_a jsonb;
  r record;
  w record;
  v_stage text;
  v_leads text[] := '{}';
  v_numbers text[] := '{}';
  v_demos_scheduled uuid[] := '{}';
  v_demos_completed uuid[] := '{}';
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  for r in
    select distinct on (p.id) p.id, p.full_name, p.role, p.sales_sub_role, p.team_id, t.name as team_name, m.department_id, d.name as department_name, l.stage,
           coalesce(c.timezone, 'Asia/Kolkata') as tz
      from public.crocodial_employee_mappings m
      join public.profiles p on p.id = m.profile_id and p.status = 'ACTIVE'
      join public.crocodial_connections c on c.id = m.connection_id and c.enabled
      join public.crocodial_department_links l on l.connection_id = m.connection_id and l.department_id = m.department_id and l.division = m.division and l.enabled
      join public.crocodial_rollout ro on ro.department_id = m.department_id and ro.division = m.division and ro.allowed
      left join public.teams t on t.id = p.team_id
      left join public.departments d on d.id = m.department_id
     where m.status = 'APPROVED' and m.ended_at is null
       and (p_department is null or m.department_id = p_department)
       and (p_team is null or p.team_id = p_team)
       and p.id <> v_me
       and private.croc_can_view(p.id, m.department_id, m.division)
     order by p.id, m.approved_at desc
  loop
    v_a := public.croc_activity(r.id, p_from, p_to);
    v_stage := coalesce(v_stage, r.stage);
    select * into w from private.croc_window(r.tz, p_from, p_to);
    if coalesce((v_a ->> 'available')::boolean, false) then
      select v_leads || coalesce(array_agg(distinct x.connection_id::text || ':' || x.lead_ext) filter (where x.lead_ext is not null), '{}'),
             v_numbers || coalesce(array_agg(distinct private.croc_number_key(x.phone_number)) filter (where private.croc_number_key(x.phone_number) is not null), '{}')
        into v_leads, v_numbers
        from private.croc_person_calls(r.id, w.o_start, w.o_end) x where x.call_type = 'outgoing';
    end if;
    -- (this migration) the person's demos in the period, by id, so the totals count a demo once
    select v_demos_scheduled || coalesce(array_agg(x.id) filter (where x.status <> 'CANCELLED'), '{}'),
           v_demos_completed || coalesce(array_agg(x.id) filter (where x.status = 'COMPLETED'), '{}')
      into v_demos_scheduled, v_demos_completed
      from private.croc_demo_rows(r.id) x where x.starts_at >= w.o_start and x.starts_at < w.o_end;
    v_people := v_people || jsonb_build_object(
      'profileId', r.id, 'name', r.full_name, 'role', r.role, 'salesSubRole', r.sales_sub_role, 'teamId', r.team_id, 'teamName', r.team_name,
      'departmentId', r.department_id, 'departmentName', r.department_name,
      'available', coalesce((v_a ->> 'available')::boolean, false), 'stale', coalesce((v_a ->> 'stale')::boolean, true), 'lastSyncAt', v_a -> 'lastSyncAt',
      'from', v_a -> 'from', 'to', v_a -> 'to',
      'calls', v_a -> 'calls', 'followups', v_a -> 'followups', 'demos', v_a -> 'demos', 'daily', v_a -> 'daily');
  end loop;

  return (
    with ppl as (select x from jsonb_array_elements(v_people) x),
    ok as (select x from ppl where (x ->> 'available')::boolean),
    days as (select (d ->> 'day') as day, sum((d ->> 'made')::int) as made, sum((d ->> 'connected')::int) as connected
               from ok, jsonb_array_elements(coalesce(x -> 'daily', '[]'::jsonb)) d group by 1)
    select jsonb_build_object(
      'connectedEmployees', (select count(*) from ppl),
      'label', 'Crocodial Pilot — ' || (select count(*) from ppl) || ' connected employee' || case when (select count(*) from ppl) = 1 then '' else 's' end,
      'stage', coalesce(v_stage, 'PILOT'),
      'from', (select x -> 'from' from ppl limit 1), 'to', (select x -> 'to' from ppl limit 1),
      'oldestSyncAt', (select min((x ->> 'lastSyncAt')::timestamptz) from ok),
      'anyStale', exists (select 1 from ppl where (x ->> 'stale')::boolean),
      'unavailable', (select count(*) from ppl where not (x ->> 'available')::boolean),
      'people', coalesce((select jsonb_agg(x - 'daily' order by x ->> 'name') from ppl), '[]'::jsonb),
      'totals', jsonb_build_object(
        'made', (select coalesce(sum((x -> 'calls' ->> 'made')::int), 0) from ok),
        'connected', (select coalesce(sum((x -> 'calls' ->> 'connected')::int), 0) from ok),
        'notConnected', (select coalesce(sum((x -> 'calls' ->> 'notConnected')::int), 0) from ok),
        'connectRate', (select case when sum((x -> 'calls' ->> 'made')::int) > 0
                               then round(100.0 * sum((x -> 'calls' ->> 'connected')::int) / sum((x -> 'calls' ->> 'made')::int), 1) end from ok),
        'talkSeconds', (select coalesce(sum((x -> 'calls' ->> 'talkSeconds')::int), 0) from ok),
        'uniqueLeads', (select count(distinct k) from unnest(v_leads) k),
        'uniqueNumbers', (select count(distinct k) from unnest(v_numbers) k),
        'followupsScheduled', (select coalesce(sum((x -> 'followups' ->> 'scheduled')::int), 0) from ok),
        'followupsCompleted', (select coalesce(sum((x -> 'followups' ->> 'completed')::int), 0) from ok),
        'followupsOverdue', (select coalesce(sum((x -> 'followups' ->> 'overdue')::int), 0) from ok),
        'demosScheduled', (select count(distinct k) from unnest(v_demos_scheduled) k),
        'demosCompleted', (select count(distinct k) from unnest(v_demos_completed) k)),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('teamId', tid, 'teamName', tname, 'people', n, 'made', made, 'connected', conn) order by tname)
                  from (select x ->> 'teamId' as tid, x ->> 'teamName' as tname, count(*) as n,
                               sum((x -> 'calls' ->> 'made')::int) as made, sum((x -> 'calls' ->> 'connected')::int) as conn
                          from ppl group by 1, 2) g), '[]'::jsonb),
      'daily', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'made', made, 'connected', connected) order by day) from days), '[]'::jsonb),
      'note', 'Totals cover only the connected employees listed here, not the whole department.'
    )
  );
end $$;

revoke all on function private.croc_demo_rows(uuid) from public, anon, authenticated;
revoke all on function private.croc_demo_summary(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.croc_team_activity(date, date, uuid, uuid) from public, anon;
grant execute on function public.croc_team_activity(date, date, uuid, uuid) to authenticated, service_role;

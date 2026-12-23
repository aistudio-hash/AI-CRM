-- =============================================================================
-- Business Associate demo reports without any submission (docs/DEMO_MEETING_NOTES.md, "Business Associate Demo Reports").
--
-- Why: the Daily Demo Report (20270611000100) reached HR only after the Business Associate sent it, and stayed as it was sent. The demos (Appointo)
-- and their notes (Gemini, 20270608000100) are already in the CRM, so the report is now read from them each time it is opened: new notes and the Business
-- Associate's corrections are in it at once, and nobody has to send anything.
--
--  * public.ba_demo_report(from, to)   REPLACED, same arguments: the caller's own report, always as the records are now. The old keys are still answered
--                                       (canSend is false, submittedAt null), so the old screen keeps working and simply offers nothing to send.
--  * public.ba_demo_reports(...)        NEW: the same for every Business Associate the caller may see, with department, associate and client filters. Who that
--                                       is, is Employee Performance's own rule (private.perf_roster): HR, a Department HR's own department, the Super Admin, the
--                                       heads and Team Leads for their people, a Business Associate for themselves. Nobody else gets a row.
--
-- One demo is one row (unique ba_demos id). The same client booked twice at the same moment counts once, and a booking that was cancelled because the client was
-- booked again on that day is left out.
-- Conducted: recorded as Completed, or Google's own record shows that the meeting took place (then a missing outcome, or the automatic "Business Associate did not
-- start" mark, does not hide it). The demo's own status is NOT changed: completing a demo stays the Business Associate's decision and pays incentives.
-- Every day is a day in India (Asia/Kolkata). The other figures are private.perf_employee's, as in Employee Performance.
--
-- Read-only functions: no table, trigger or data is added, changed or deleted. The copies stored with submitted daily reports (ba_demo_reports the table) stay.
-- Safe to run twice. Run after 20270611000100_ba_daily_demo_reports.sql.
-- =============================================================================
do $$ begin
  if to_regprocedure('private.ba_demo_rows(uuid, date, date)') is null then
    raise exception 'Run 20270611000100_ba_daily_demo_reports.sql first, then this file again.';
  end if;
end $$;

-- the demos of these people in the period, each once
create or replace function private.ba_demo_live(p_people uuid[], p_from date, p_to date, p_client text default null)
returns table (demo_id uuid, ba_id uuid, demo_day date, held_at timestamptz, was_held boolean, was_missed boolean, held_seconds integer)
language sql stable security definer set search_path = '' as $$
  with x as (
    select d.id, d.assigned_to, d.contact_id, d.starts_at, d.status, d.no_show, (d.starts_at at time zone 'Asia/Kolkata')::date as d_day,
           coalesce(n.actual_start, d.started_at, d.starts_at) as d_at,
           d.status = 'COMPLETED' or (d.status <> 'CANCELLED' and d.no_show is distinct from 'CLIENT' and n.actual_end is not null) as held,
           -- Google's time in the meeting; without it, Start to End as tapped in Appointo
           coalesce(n.duration_seconds, case when d.ended_at > d.started_at and d.ended_at - d.started_at < interval '8 hours'
                                             then extract(epoch from d.ended_at - d.started_at)::integer end) as secs
      from public.ba_demos d
      join public.ba_contacts c on c.id = d.contact_id
      join public.customers l on l.id = c.lead_id
      left join public.demo_meeting_notes n on n.demo_id = d.id
     where d.assigned_to = any (p_people)
       and d.starts_at >= p_from::timestamp at time zone 'Asia/Kolkata' and d.starts_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
       and (p_client is null or l.name ilike p_client or l.company ilike p_client)
  ), u as (
    select x.*, row_number() over (partition by x.contact_id, x.starts_at order by x.held desc, x.status = 'CANCELLED', x.id) as copy,
           bool_or(x.status <> 'CANCELLED') over (partition by x.contact_id, x.d_day) as booked_again
      from x)
  select u.id, u.assigned_to, u.d_day, u.d_at, u.held, not u.held and (u.status = 'CANCELLED' or u.no_show is not null), case when u.held then u.secs end
    from u where u.copy = 1 and not (u.status = 'CANCELLED' and u.no_show is null and u.booked_again)
$$;
revoke all on function private.ba_demo_live(uuid[], date, date, text) from public, anon, authenticated;

-- one demo as the reports show it. The Google document's link is only for the person whose own Google account holds it
create or replace function private.ba_demo_live_row(p_demo uuid, p_day date, p_at timestamptz, p_held boolean, p_seconds integer, p_own boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select (case when p_own then private.demo_notes_row(d) else private.demo_notes_row(d) - 'documentUrl' end)
         || jsonb_build_object('noShow', d.no_show, 'day', p_day, 'heldAt', p_at, 'conducted', p_held, 'durationSeconds', p_seconds)
    from public.ba_demos d where d.id = p_demo
$$;
revoke all on function private.ba_demo_live_row(uuid, date, timestamptz, boolean, integer, boolean) from public, anon, authenticated;

-- a person's figures of the period: calls, leads, proposals, follow-ups and money as in Employee Performance (null = not available, never 0)
create or replace function private.ba_demo_perf(p_ba uuid, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.perf_employee(p_ba, 'BUSINESS_ASSOCIATE', p_from, p_to) - 'demosGiven'
$$;
revoke all on function private.ba_demo_perf(uuid, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The caller's own report
-- ---------------------------------------------------------------------------
create or replace function public.ba_demo_report(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_from date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date);
  v_to date := coalesce(p_to, v_from);
begin
  perform private.require_business_associate();
  if v_to < v_from then raise exception 'VALIDATION_ERROR: The end date is before the start date.' using errcode = 'P0001'; end if;
  if v_to - v_from > 92 then raise exception 'VALIDATION_ERROR: Choose a period of at most 93 days.' using errcode = 'P0001'; end if;
  return (
    with x as materialized (select * from private.ba_demo_live(array[me], v_from, v_to)),
         p as (select * from x order by x.demo_day desc, x.held_at, x.demo_id limit 300)
    select jsonb_build_object('reportId', null, 'from', v_from, 'to', v_to, 'status', null, 'submittedAt', null, 'reviewComment', null, 'asSent', false, 'canSend', false,
      'generatedAt', now(), 'google', private.demo_notes_google(me),
      'associate', (select jsonb_build_object('id', pr.id, 'name', pr.full_name) from public.profiles pr where pr.id = me),
      'summary', (select jsonb_build_object('demosScheduled', count(*), 'demosConducted', count(*) filter (where x.was_held),
                         'durationSeconds', coalesce(sum(x.held_seconds), 0), 'demosMissed', count(*) filter (where x.was_missed)) from x) || private.ba_demo_perf(me, v_from, v_to),
      'demos', coalesce((select jsonb_agg(private.ba_demo_live_row(p.demo_id, p.demo_day, p.held_at, p.was_held, p.held_seconds, true) order by p.demo_day desc, p.held_at, p.demo_id) from p), '[]'::jsonb)));
end $$;
revoke all on function public.ba_demo_report(date, date) from public, anon;
grant execute on function public.ba_demo_report(date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- HR (and whoever Employee Performance lets see these people): every Business Associate, whether or not a daily report was submitted
-- ---------------------------------------------------------------------------
-- With a client filter only the demo figures are given: calls, leads and money belong to the person, not to that client.
create or replace function public.ba_demo_reports(p_from date, p_to date, p_department uuid default null, p_associate uuid default null, p_client text default null,
                                                  p_limit integer default 50, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 300));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_q text := nullif(btrim(coalesce(p_client, '')), '');
  v_people jsonb;
begin
  if me is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'VALIDATION_ERROR: The end date is before the start date.' using errcode = 'P0001'; end if;
  if p_to - p_from > 92 then raise exception 'VALIDATION_ERROR: Choose a period of at most 93 days.' using errcode = 'P0001'; end if;
  if v_q is not null then v_q := '%' || replace(replace(replace(left(v_q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', r.profile_id, 'name', r.full_name, 'departmentId', r.department_id, 'departmentName', r.department_name,
                                               'teamId', p.team_id, 'teamName', r.team_name) order by r.full_name, r.profile_id), '[]'::jsonb)
    into v_people
    from private.perf_roster(p_department, 'BUSINESS_ASSOCIATE', p_associate) r join public.profiles p on p.id = r.profile_id;

  return (
    with who as (select v, (v ->> 'id')::uuid as id, ord from jsonb_array_elements(v_people) with ordinality z(v, ord)),
    x as materialized (select * from private.ba_demo_live(array(select w.id from who w), p_from, p_to, v_q)),
    fig as materialized (
      select w.v, w.id, w.ord,
             jsonb_build_object('demosScheduled', count(x.demo_id), 'demosConducted', count(x.demo_id) filter (where x.was_held),
                                'durationSeconds', coalesce(sum(x.held_seconds), 0), 'demosMissed', count(x.demo_id) filter (where x.was_missed)) as f
        from who w left join x on x.ba_id = w.id group by w.v, w.id, w.ord),
    -- (materialized: each person's figures are worked out once)
    al as materialized (select g.*, case when v_q is null and v_offset = 0 then g.f || private.ba_demo_perf(g.id, p_from, p_to) else g.f end as s from fig g),
    tot as (select k, case when count(n) = 0 then null else sum(n) end as t, count(*) filter (where n is null) as missing
              from (select k, (al.s ->> k)::numeric as n from al, jsonb_object_keys(al.s) k) q group by k),
    p as (select * from x order by x.demo_day desc, x.held_at, x.demo_id limit v_limit offset v_offset)
    select jsonb_build_object('from', p_from, 'to', p_to, 'generatedAt', now(), 'caller', (select pr.full_name from public.profiles pr where pr.id = me),
      'clientOnly', v_q is not null, 'total', (select count(*) from x), 'offset', v_offset, 'limit', v_limit,
      'totals', coalesce((select jsonb_object_agg(k, t) from tot), '{}'::jsonb),
      'withoutCalls', coalesce((select missing from tot where k = 'connectedCalls'), 0),
      'associates', coalesce((select jsonb_agg(al.v || jsonb_build_object('summary', al.s) order by al.ord) from al
                               where v_q is null or (al.f ->> 'demosScheduled')::integer > 0), '[]'::jsonb),
      'items', coalesce((select jsonb_agg(private.ba_demo_live_row(p.demo_id, p.demo_day, p.held_at, p.was_held, p.held_seconds, p.ba_id = me) order by p.demo_day desc, p.held_at, p.demo_id) from p), '[]'::jsonb)));
end $$;
revoke all on function public.ba_demo_reports(date, date, uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.ba_demo_reports(date, date, uuid, uuid, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';

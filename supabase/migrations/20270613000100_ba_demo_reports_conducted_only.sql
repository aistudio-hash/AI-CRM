-- =============================================================================
-- Business Associate demo reports: only demos that took place (docs/DEMO_MEETING_NOTES.md, "Business Associate demo reports").
--
-- Missed, cancelled, upcoming and not yet held demos made the reports long. They are no longer listed or counted there; they stay in Appointo and its history exactly
-- as they are. A demo took place when it is recorded as Completed or when Google's own record shows the meeting (20270612000100, unchanged).
--
--  * private.ba_demo_live   the same function, answering only with demos that took place. Everything built on it follows: the Business Associate's report, HR's page,
--                            its totals and pages, and every PDF.
--  * private.ba_demo_perf   the reports show two totals now (demos conducted, meeting duration), so calls, leads, proposals and money are no longer worked out for each
--                            person. Employee Performance has them and is not touched (private.perf_employee is unchanged).
--
-- Read-only functions; no table, trigger or data is changed or deleted. Safe to run twice. Run after 20270612000100_ba_demo_reports_automatic.sql.
-- =============================================================================
do $$ begin
  if to_regprocedure('private.ba_demo_live(uuid[], date, date, text)') is null then
    raise exception 'Run 20270612000100_ba_demo_reports_automatic.sql first, then this file again.';
  end if;
end $$;

create or replace function private.ba_demo_live(p_people uuid[], p_from date, p_to date, p_client text default null)
returns table (demo_id uuid, ba_id uuid, demo_day date, held_at timestamptz, was_held boolean, was_missed boolean, held_seconds integer)
language sql stable security definer set search_path = '' as $$
  with x as (
    select d.id, d.assigned_to, d.contact_id, d.starts_at, (d.starts_at at time zone 'Asia/Kolkata')::date as d_day,
           coalesce(n.actual_start, d.started_at, d.starts_at) as d_at,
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
       -- it took place: recorded as Completed, or Google's record shows the meeting (and nobody recorded that the client did not come)
       and (d.status = 'COMPLETED' or (d.status <> 'CANCELLED' and d.no_show is distinct from 'CLIENT' and n.actual_end is not null))
  ), u as (
    -- the same client booked twice for the same moment is one meeting: the one with a known length, else the first
    select x.*, row_number() over (partition by x.contact_id, x.starts_at order by x.secs is null, x.id) as copy from x)
  select u.id, u.assigned_to, u.d_day, u.d_at, true, false, u.secs from u where u.copy = 1
$$;
revoke all on function private.ba_demo_live(uuid[], date, date, text) from public, anon, authenticated;

create or replace function private.ba_demo_perf(p_ba uuid, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$ select '{}'::jsonb $$;
revoke all on function private.ba_demo_perf(uuid, date, date) from public, anon, authenticated;

notify pgrst, 'reload schema';

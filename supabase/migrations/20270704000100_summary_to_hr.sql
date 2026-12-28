-- Every AI meeting summary of a demo is in HR's and the Business Associate's demo report at once (docs/DEMO_MEETING_NOTES.md). Run after 20270702000100.
-- A demo whose Business Associate did not press End Demo stayed out of the report although its summary was written. The demo's own status is not
-- changed (completing it pays incentives); cancelled demos and those the client missed stay out. No row is changed. Safe to run twice.
CREATE OR REPLACE FUNCTION private.ba_demo_live(p_people uuid[], p_from date, p_to date, p_client text DEFAULT NULL::text)
 RETURNS TABLE(demo_id uuid, ba_id uuid, demo_day date, held_at timestamp with time zone, was_held boolean, was_missed boolean, held_seconds integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with x as (
    select d.id, d.assigned_to, d.contact_id, d.starts_at, (coalesce(d.held_at, d.starts_at) at time zone 'Asia/Kolkata')::date as d_day,
           coalesce(n.actual_start, d.held_at, m.joined_at, d.started_at, d.starts_at) as d_at,
           -- the measured time in the meeting (Meeting Assistant, else Google); without it, Start to End as tapped in Appointo
           coalesce(d.held_seconds, n.duration_seconds, m.connected_seconds, case when d.ended_at > d.started_at and d.ended_at - d.started_at < interval '8 hours'
                                             then extract(epoch from d.ended_at - d.started_at)::integer end) as secs
      from public.ba_demos d
      join public.ba_contacts c on c.id = d.contact_id
      join public.customers l on l.id = c.lead_id
      left join public.demo_meeting_notes n on n.demo_id = d.id
      left join lateral (select x.joined_at, x.connected_seconds from public.meet_sessions x
                          where x.demo_id = d.id and x.ba_id = d.assigned_to and x.scheduled_start = d.starts_at and x.meeting_status = 'COMPLETED' and x.finalised_at is not null) m on true
     where d.assigned_to = any (p_people)
       and coalesce(d.held_at, d.starts_at) >= p_from::timestamp at time zone 'Asia/Kolkata' and coalesce(d.held_at, d.starts_at) < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
       and (p_client is null or l.name ilike p_client or l.company ilike p_client)
       -- it took place: recorded as Completed, or Google's record shows the meeting (and nobody recorded that the client did not come)
       and (d.status = 'COMPLETED' or (d.status <> 'CANCELLED' and d.no_show is distinct from 'CLIENT' and (n.actual_end is not null
            -- (20270704000100) or the CRM has a summary of it: HR reads it also when nobody pressed End Demo
            or exists (select 1 from public.transcript_summaries t where t.demo_id = d.id and t.ba_id = d.assigned_to and coalesce(t.edited_summary, t.generated_summary) is not null
                         -- of the meeting at its present time: a demo moved to a coming date has not taken place yet
                         and (m.joined_at is not null or (t.source = 'MANUAL' and d.starts_at <= now()))))))
  ), u as (
    -- the same client booked twice for the same moment is one meeting: the one with a known length, else the first
    select x.*, row_number() over (partition by x.contact_id, x.starts_at order by x.secs is null, x.id) as copy from x)
  select u.id, u.assigned_to, u.d_day, u.d_at, true, false, u.secs from u where u.copy = 1
$function$;

notify pgrst, 'reload schema';

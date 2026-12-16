-- =============================================================================
-- One rule for a Business Associate's due follow-ups (owner, 15 Dec 2026): the Home card "Pending Follow-ups" said 1 while
-- My clients › Follow-up required listed none. The card counted the contact's follow-up date or else the lead's own (the Telecaller's),
-- plus a demo marked Follow-up required; the list read only the contact's date. Both now use private.ba_follow_up_due:
--   a lead still at the LEAD stage, not Completed or Lost, with the demo marked Follow-up required or a follow-up date (the contact's,
--   else the lead's) on or before today.
-- Only these two definitions change; the rest of ba_filter_ok (20270403000600) and ba_dashboard_metrics (20270327000100) is copied as is.
-- Safe to run twice; pasteable as one script in the SQL editor. Rollback: re-run those two functions from their migrations, then
--   drop function if exists private.ba_follow_up_due(public.ba_contacts, public.customers, date);
-- =============================================================================

create or replace function private.ba_follow_up_due(c public.ba_contacts, l public.customers, p_today date)
returns boolean language sql stable set search_path = '' as $$
  select l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
     and (c.demo_status = 'FOLLOW_UP_REQUIRED' or coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date) <= p_today)
$$;
revoke all on function private.ba_follow_up_due(public.ba_contacts, public.customers, date) from public, anon, authenticated;

create or replace function private.ba_filter_ok(c public.ba_contacts, l public.customers, p_filter text, p_today date)
returns boolean language sql stable security definer set search_path = '' as $$
  select case coalesce(p_filter, 'ALL')
    when 'ALL' then true
    when 'HOT' then l.lead_temperature = 'HOT'
    when 'MEDIOCRE' then l.lead_temperature = 'WARM'
    when 'COLD' then l.lead_temperature = 'COLD'
    when 'NEW' then c.stage = 'NEW'
    when 'CONTACT_PENDING' then c.last_contacted_at is null and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
    when 'RESEARCH_PENDING' then private.ba_researched_at(c.id) is null
    when 'RESEARCH_DONE' then private.ba_researched_at(c.id) is not null
    when 'DEMO_SCHEDULED' then exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now())
    when 'FOLLOW_UP' then private.ba_follow_up_due(c, l, p_today)
    when 'CONVERTED' then l.lifecycle_stage is distinct from 'LEAD'
    else false end
$$;
revoke all on function private.ba_filter_ok(public.ba_contacts, public.customers, text, date) from public, anon, authenticated;

create or replace function public.ba_dashboard_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.my_id();
  v_today date := private.hr_today();
begin
  perform private.require_business_associate();
  return jsonb_build_object('today', v_today,
    'totalAssignedLeads', (select count(*) from public.ba_contacts c where c.assigned_to = v_me),
    'hotLeads', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me and l.lead_temperature = 'HOT'),
    'mediocreLeads', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me and l.lead_temperature = 'WARM'),
    'coldLeads', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me and l.lead_temperature = 'COLD'),
    'pendingDemos', (select count(*) from public.ba_contacts c where c.assigned_to = v_me and c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED')),
    'upcomingDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now()),
    'todaysDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status in ('SCHEDULED', 'RESCHEDULED', 'COMPLETED')
                      and (d.starts_at at time zone 'Asia/Kolkata')::date = v_today),
    'completedDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status = 'COMPLETED'),
    'cancelledDemos', (select count(*) from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id where c.assigned_to = v_me and d.status = 'CANCELLED'),
    'pendingFollowUps', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id
                          where c.assigned_to = v_me and private.ba_follow_up_due(c, l, v_today)));
end $$;

-- Business Associate: "research done" counts the research worker's reports too, not only the older web suggestions.
-- Before this, a client whose research had finished in the worker (ba_research_reports) still showed "Research: Pending" in the Lead Pipeline,
-- was counted under "Research pending" and stayed on Home's "No business research yet" list. The client row also falls back to the lead's own
-- category and city when the BA has not filled the profile. Only these three functions change, each copied from 20270403000100_ba_sales_pipeline.sql
-- with the one change; safe to run twice.

create or replace function private.ba_researched_at(p_contact uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select greatest((select max(r.created_at) from public.ba_client_research r where r.contact_id = p_contact),
                  (select max(r.created_at) from public.ba_research_reports r where r.contact_id = p_contact))
$$;
revoke all on function private.ba_researched_at(uuid) from public, anon, authenticated;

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
    when 'FOLLOW_UP' then c.next_follow_up <= p_today and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
    when 'CONVERTED' then l.lifecycle_stage is distinct from 'LEAD'
    else false end
$$;
revoke all on function private.ba_filter_ok(public.ba_contacts, public.customers, text, date) from public, anon, authenticated;

-- The row of a contact: the earlier fields, plus temperature, category, location, last contact, research and whether it converted.
create or replace function private.ba_contact_json(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', c.lead_id, 'name', l.name, 'company', l.company, 'phone', l.phone, 'email', l.email, 'leadSource', l.lead_source,
    'telecaller', (select p.full_name from public.profiles p where p.id = c.telecaller_id), 'telecallerId', c.telecaller_id,
    'assignedAt', c.assigned_at, 'businessAssociate', (select p.full_name from public.profiles p where p.id = c.assigned_to), 'assignedTo', c.assigned_to,
    'stage', c.stage, 'stageChangedAt', c.stage_changed_at, 'nextFollowUp', c.next_follow_up,
    'leadTemperature', l.lead_temperature,
    'category', coalesce(nullif(btrim(c.profile ->> 'industry'), ''), nullif(btrim(l.business_category), '')),
    'location', coalesce(nullif(btrim(c.profile ->> 'location'), ''), l.address, nullif(btrim(l.city), '')),
    'lastContactedAt', c.last_contacted_at,
    'researchedAt', private.ba_researched_at(c.id),
    'converted', l.lifecycle_stage is distinct from 'LEAD',
    'quotation', (select jsonb_build_object('id', q.id, 'number', q.quotation_no, 'revision', q.revision, 'status', q.status, 'total', q.total)
                    from public.ba_quotations q where q.contact_id = c.id order by q.created_at desc, q.id limit 1),
    'nextDemo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status)
                   from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now() order by d.starts_at limit 1),
    'lastDemo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'status', d.status)
                   from public.ba_demos d where d.contact_id = c.id order by d.starts_at desc limit 1),
    'scope', (select jsonb_build_object('id', s.id, 'version', s.version, 'status', s.status)
                from public.ba_scope_docs s where s.contact_id = c.id order by s.version desc limit 1))
    from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.ba_contact_json(public.ba_contacts) from public, anon, authenticated;

create or replace function public.ba_home()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.my_id();
  v_today date := private.hr_today();
  v_assigned bigint;
  v_converted bigint;
begin
  perform private.require_business_associate();
  select count(*), count(*) filter (where l.lifecycle_stage is distinct from 'LEAD') into v_assigned, v_converted
    from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me;
  return jsonb_build_object(
    'today', v_today,
    'assignedContacts', v_assigned,
    'newContacts', (select count(*) from public.ba_contacts c where c.assigned_to = v_me and c.stage = 'NEW'),
    'leadsInProgress', (select count(*) from public.customers c where c.owner_id = v_me and c.lifecycle_stage = 'LEAD' and coalesce(c.call_status, 'PENDING') not in ('COMPLETED', 'NOT_INTERESTED')),
    'quotationsDrafted', (select count(*) from public.ba_quotations q join public.ba_contacts c on c.id = q.contact_id where c.assigned_to = v_me and q.status = 'DRAFT'),
    'quotationsAwaitingReview', (select count(*) from public.ba_quotations q join public.ba_contacts c on c.id = q.contact_id where c.assigned_to = v_me and q.status = 'DRAFT' and q.ai_generated and q.reviewed_at is null),
    'upcomingDemos', (select count(*) from public.ba_demos d where d.assigned_to = v_me and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now()),
    'scopeDocumentsGenerated', (select count(*) from public.ba_scope_docs s join public.ba_contacts c on c.id = s.contact_id where c.assigned_to = v_me),
    'followUpsDue', (select count(*) from public.ba_contacts c where c.assigned_to = v_me and c.stage not in ('COMPLETED', 'LOST') and c.next_follow_up <= v_today)
                  + (select count(*) from public.customers c where c.owner_id = v_me and c.lifecycle_stage = 'LEAD' and (c.next_follow_up_at at time zone 'Asia/Kolkata')::date <= v_today and coalesce(c.call_status, 'PENDING') not in ('COMPLETED', 'NOT_INTERESTED')),
    -- the Assigned Leads filters, counted by the same rule as the list
    'filterCounts', (select jsonb_build_object(
        'HOT', count(*) filter (where private.ba_filter_ok(c, l, 'HOT', v_today)),
        'MEDIOCRE', count(*) filter (where private.ba_filter_ok(c, l, 'MEDIOCRE', v_today)),
        'COLD', count(*) filter (where private.ba_filter_ok(c, l, 'COLD', v_today)),
        'CONTACT_PENDING', count(*) filter (where private.ba_filter_ok(c, l, 'CONTACT_PENDING', v_today)),
        'RESEARCH_PENDING', count(*) filter (where private.ba_filter_ok(c, l, 'RESEARCH_PENDING', v_today)),
        'RESEARCH_DONE', count(*) filter (where private.ba_filter_ok(c, l, 'RESEARCH_DONE', v_today)),
        'FOLLOW_UP', count(*) filter (where private.ba_filter_ok(c, l, 'FOLLOW_UP', v_today)),
        'CONVERTED', count(*) filter (where private.ba_filter_ok(c, l, 'CONVERTED', v_today)))
      from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me),
    'todaysDemos', (select count(*) from public.ba_demos d where d.assigned_to = v_me and d.status in ('SCHEDULED', 'RESCHEDULED') and (d.starts_at at time zone 'Asia/Kolkata')::date = v_today),
    'completedDemos', (select count(*) from public.ba_demos d where d.assigned_to = v_me and d.status = 'COMPLETED'),
    'quotationsSent', (select count(*) from public.ba_quotations q join public.ba_contacts c on c.id = q.contact_id where c.assigned_to = v_me and q.status in ('SENT', 'ACCEPTED')),
    'convertedContacts', v_converted,
    -- converted / assigned, in per cent with one decimal; null when nothing is assigned (never a made-up 0 %)
    'conversionRate', case when v_assigned > 0 then round(v_converted * 100.0 / v_assigned, 1) end,
    'stageCounts', coalesce((select jsonb_object_agg(s.stage, s.n) from (select stage, count(*) n from public.ba_contacts where assigned_to = v_me group by stage) s), '{}'::jsonb),
    'upcoming', coalesce((select jsonb_agg(private.ba_demo_row(d) order by d.starts_at) from (select * from public.ba_demos where assigned_to = v_me and status in ('SCHEDULED', 'RESCHEDULED') and ends_at >= now() order by starts_at limit 5) d), '[]'::jsonb),
    -- needs attention: one row per contact (its most urgent reason), most urgent first
    'priority', coalesce((select jsonb_agg(jsonb_build_object('contactId', p.contact_id, 'client', p.client, 'company', p.company, 'temperature', p.temperature, 'reason', p.reason, 'kind', p.kind) order by p.rank, p.at)
        from (select y.* from (select distinct on (x.contact_id) x.* from (
                select c.id contact_id, l.name client, l.company, l.lead_temperature temperature, 1 rank, 'DEMO_SOON' kind, d.starts_at at,
                       format('Demo %s', case when (d.starts_at at time zone 'Asia/Kolkata')::date = v_today then 'today' else 'tomorrow' end) reason
                  from public.ba_contacts c join public.customers l on l.id = c.lead_id
                  join public.ba_demos d on d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now() and (d.starts_at at time zone 'Asia/Kolkata')::date <= v_today + 1
                 where c.assigned_to = v_me
                union all
                select c.id, l.name, l.company, l.lead_temperature, 2, 'HOT_UNCONTACTED', c.assigned_at, 'Hot lead not contacted yet'
                  from public.ba_contacts c join public.customers l on l.id = c.lead_id
                 where c.assigned_to = v_me and l.lead_temperature = 'HOT' and c.last_contacted_at is null and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
                union all
                select c.id, l.name, l.company, l.lead_temperature, 3, 'FOLLOW_UP_OVERDUE', c.next_follow_up::timestamptz,
                       case when c.next_follow_up < v_today then format('Follow-up overdue since %s', to_char(c.next_follow_up, 'DD Mon')) else 'Follow-up due today' end
                  from public.ba_contacts c join public.customers l on l.id = c.lead_id
                 where c.assigned_to = v_me and c.next_follow_up <= v_today and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
                union all
                select c.id, l.name, l.company, l.lead_temperature, 4, 'AWAITING_QUOTATION', c.stage_changed_at, 'Demo done, no quotation sent yet'
                  from public.ba_contacts c join public.customers l on l.id = c.lead_id
                 where c.assigned_to = v_me and l.lifecycle_stage = 'LEAD' and c.stage in ('DEMO_COMPLETED', 'SCOPE_PENDING', 'NEGOTIATION')
                   and not exists (select 1 from public.ba_quotations q where q.contact_id = c.id and q.status in ('FINAL', 'SENT', 'ACCEPTED'))
                union all
                select c.id, l.name, l.company, l.lead_temperature, 5, 'UNCONTACTED', c.assigned_at, 'Not contacted yet'
                  from public.ba_contacts c join public.customers l on l.id = c.lead_id
                 where c.assigned_to = v_me and coalesce(l.lead_temperature, '') <> 'HOT' and c.last_contacted_at is null and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
                union all
                select c.id, l.name, l.company, l.lead_temperature, 6, 'NO_RESEARCH', c.assigned_at, 'No business research yet'
                  from public.ba_contacts c join public.customers l on l.id = c.lead_id
                 where c.assigned_to = v_me and l.lead_temperature in ('HOT', 'WARM') and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
                   and private.ba_researched_at(c.id) is null
              ) x order by x.contact_id, x.rank, x.at) y
              order by y.rank, y.at limit 10) p), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('contactId', e.contact_id, 'client', e.client, 'kind', e.kind, 'note', e.note, 'at', e.created_at) order by e.created_at desc)
                          from (select ev.*, l.name as client from public.ba_contact_events ev join public.ba_contacts c on c.id = ev.contact_id join public.customers l on l.id = c.lead_id
                                 where c.assigned_to = v_me order by ev.created_at desc limit 8) e), '[]'::jsonb));
end $$;
revoke all on function public.ba_home() from public, anon;
grant execute on function public.ba_home() to authenticated;

-- Business Associate sales pipeline (docs/superpowers/specs/2026-12-02-ba-sales-intelligence-design.md, PR 1).
--  * more pipeline stages on ba_contacts (old values keep their meaning) and a guard against impossible changes;
--  * the date the BA last contacted the client, and "Log contact";
--  * the Assigned Leads filters (temperature, contact, research, demo, follow-up, converted) with their counts;
--  * more numbers and a "needs attention" list on the BA Home;
--  * a Team Lead may reassign within their team, and every reassignment may carry a reason.
--  * the Telecaller's My Demos also shows the demos the BA scheduled for their handed-over leads, and the Telecaller is told of changes.
-- Additive and safe to run twice. Changes no existing data.

-- ---------------------------------------------------------------------------
-- 1. Columns and constraints
-- ---------------------------------------------------------------------------
alter table public.ba_contacts add column if not exists last_contacted_at timestamptz;

alter table public.ba_contacts drop constraint if exists ba_contacts_stage_check;
alter table public.ba_contacts add constraint ba_contacts_stage_check check (stage in (
  'NEW', 'IN_PROGRESS', 'QUOTATION_PENDING', 'DEMO_SCHEDULED', 'SCOPE_PENDING', 'COMPLETED',
  'CONTACTED', 'DEMO_PROPOSED', 'DEMO_COMPLETED', 'FOLLOW_UP_PENDING', 'QUOTATION_SENT', 'NEGOTIATION', 'CONVERSION_SUBMITTED', 'LOST'));

alter table public.ba_contact_events drop constraint if exists ba_contact_events_kind_check;
alter table public.ba_contact_events add constraint ba_contact_events_kind_check check (kind in (
  'ASSIGNED', 'REASSIGNED', 'NOTE', 'STAGE', 'REQUIREMENTS', 'QUOTATION', 'DEMO', 'SCOPE', 'CONTACT'));

create index if not exists ba_contacts_follow_up_idx on public.ba_contacts (assigned_to, next_follow_up) where next_follow_up is not null;

-- ---------------------------------------------------------------------------
-- 2. Stage helpers
-- ---------------------------------------------------------------------------
-- The automatic moves (a quotation draft, a booked or completed demo) name the stages they move from. The new working stages
-- (Contacted, Demo proposed, Follow-up pending) count as In progress there, so booking a demo for a contacted client still moves it.
create or replace function private.ba_advance(p_contact uuid, p_to text, p_from text[] default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  v_from text[] := p_from;
begin
  select * into c from public.ba_contacts where id = p_contact for update;
  if c.id is null or c.stage = p_to then return false; end if;
  if v_from is not null and 'IN_PROGRESS' = any (v_from) then
    v_from := v_from || array['CONTACTED', 'DEMO_PROPOSED', 'FOLLOW_UP_PENDING'];
  end if;
  if v_from is null then
    if c.stage in ('COMPLETED', 'LOST') then return false; end if;
  elsif not (c.stage = any (v_from)) then
    return false;
  end if;
  update public.ba_contacts set stage = p_to, stage_changed_at = now(), updated_at = now() where id = c.id;
  perform private.ba_event(c.id, 'STAGE', format('Stage changed to %s', initcap(replace(lower(p_to), '_', ' '))));
  return true;
end $$;
revoke all on function private.ba_advance(uuid, text, text[]) from public, anon, authenticated;

-- Why a stage cannot be set by hand (null: it can). Stages that state a fact need the fact.
create or replace function private.ba_stage_refusal(c public.ba_contacts, p_to text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  l public.customers;
begin
  select * into l from public.customers where id = c.lead_id;
  if l.lifecycle_stage is distinct from 'LEAD' then return 'This client has already been converted; its stage can no longer change.'; end if;
  if p_to = 'DEMO_SCHEDULED' and not exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at >= now()) then
    return 'Schedule the demo first; the stage then moves by itself.';
  end if;
  if p_to = 'DEMO_COMPLETED' and not exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status = 'COMPLETED') then
    return 'Mark the demo completed first.';
  end if;
  if p_to = 'QUOTATION_SENT' and not exists (select 1 from public.ba_quotations q where q.contact_id = c.id and q.status in ('FINAL', 'SENT', 'ACCEPTED')) then
    return 'Finalise a quotation before marking it sent.';
  end if;
  if p_to = 'CONVERSION_SUBMITTED' and l.payment_workflow is distinct from 'PENDING_PAYMENT_CONFIRMATION' then
    return 'Send the lead to Accounts first (Leads -> Send to Accounts).';
  end if;
  return null;
end $$;
revoke all on function private.ba_stage_refusal(public.ba_contacts, text) from public, anon, authenticated;

-- One filter of the Assigned Leads page. Used for the rows and for the counts, so a count is always the number of rows the filter shows.
create or replace function private.ba_filter_ok(c public.ba_contacts, l public.customers, p_filter text, p_today date)
returns boolean language sql stable security definer set search_path = '' as $$
  select case coalesce(p_filter, 'ALL')
    when 'ALL' then true
    when 'HOT' then l.lead_temperature = 'HOT'
    when 'MEDIOCRE' then l.lead_temperature = 'WARM'
    when 'COLD' then l.lead_temperature = 'COLD'
    when 'NEW' then c.stage = 'NEW'
    when 'CONTACT_PENDING' then c.last_contacted_at is null and l.lifecycle_stage = 'LEAD' and c.stage not in ('COMPLETED', 'LOST')
    when 'RESEARCH_PENDING' then not exists (select 1 from public.ba_client_research r where r.contact_id = c.id)
    when 'RESEARCH_DONE' then exists (select 1 from public.ba_client_research r where r.contact_id = c.id)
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
    'telecallerFollowUpAt', l.next_follow_up_at,
    'category', nullif(btrim(c.profile ->> 'industry'), ''),
    'location', coalesce(nullif(btrim(c.profile ->> 'location'), ''), l.address),
    'lastContactedAt', c.last_contacted_at,
    'researchedAt', (select max(r.created_at) from public.ba_client_research r where r.contact_id = c.id),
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

-- ---------------------------------------------------------------------------
-- 3. Assigned Leads list (adds p_filter; the earlier four arguments work as before)
-- ---------------------------------------------------------------------------
drop function if exists public.ba_contacts_list(text, text, integer, integer);
create or replace function public.ba_contacts_list(p_search text default null, p_stage text default null, p_page integer default 1, p_page_size integer default 20, p_filter text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.my_id();
  v_today date := private.hr_today();
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_filter text := coalesce(nullif(p_filter, ''), 'ALL');
  v_total bigint;
  v_counts jsonb;
  v_filters jsonb;
begin
  perform private.require_business_associate();
  if p_stage is not null and p_stage not in ('NEW', 'IN_PROGRESS', 'QUOTATION_PENDING', 'DEMO_SCHEDULED', 'SCOPE_PENDING', 'COMPLETED',
      'CONTACTED', 'DEMO_PROPOSED', 'DEMO_COMPLETED', 'FOLLOW_UP_PENDING', 'QUOTATION_SENT', 'NEGOTIATION', 'CONVERSION_SUBMITTED', 'LOST') then
    raise exception 'VALIDATION_ERROR: Unknown stage.' using errcode = 'P0001';
  end if;
  if v_filter not in ('ALL', 'HOT', 'MEDIOCRE', 'COLD', 'NEW', 'CONTACT_PENDING', 'RESEARCH_PENDING', 'RESEARCH_DONE', 'DEMO_SCHEDULED', 'FOLLOW_UP', 'CONVERTED') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = 'P0001';
  end if;
  select count(*) into v_total from public.ba_contacts c join public.customers l on l.id = c.lead_id
   where c.assigned_to = v_me and (p_stage is null or c.stage = p_stage) and private.ba_filter_ok(c, l, v_filter, v_today)
     and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.email, '') || ' ' || coalesce(l.lead_source, ''))) > 0);
  select coalesce(jsonb_object_agg(s.stage, s.n), '{}'::jsonb) into v_counts
    from (select stage, count(*) n from public.ba_contacts where assigned_to = v_me group by stage) s;
  select jsonb_build_object(
      'ALL', count(*),
      'HOT', count(*) filter (where private.ba_filter_ok(c, l, 'HOT', v_today)),
      'MEDIOCRE', count(*) filter (where private.ba_filter_ok(c, l, 'MEDIOCRE', v_today)),
      'COLD', count(*) filter (where private.ba_filter_ok(c, l, 'COLD', v_today)),
      'NEW', count(*) filter (where private.ba_filter_ok(c, l, 'NEW', v_today)),
      'CONTACT_PENDING', count(*) filter (where private.ba_filter_ok(c, l, 'CONTACT_PENDING', v_today)),
      'RESEARCH_PENDING', count(*) filter (where private.ba_filter_ok(c, l, 'RESEARCH_PENDING', v_today)),
      'RESEARCH_DONE', count(*) filter (where private.ba_filter_ok(c, l, 'RESEARCH_DONE', v_today)),
      'DEMO_SCHEDULED', count(*) filter (where private.ba_filter_ok(c, l, 'DEMO_SCHEDULED', v_today)),
      'FOLLOW_UP', count(*) filter (where private.ba_filter_ok(c, l, 'FOLLOW_UP', v_today)),
      'CONVERTED', count(*) filter (where private.ba_filter_ok(c, l, 'CONVERTED', v_today)))
    into v_filters
    from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.assigned_to = v_me;
  return jsonb_build_object('total', v_total, 'page', v_page, 'pageSize', v_size, 'counts', v_counts, 'filterCounts', v_filters,
    'items', coalesce((select jsonb_agg(private.ba_contact_json(x) order by x.assigned_at desc, x.id)
      from (select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id
             where c.assigned_to = v_me and (p_stage is null or c.stage = p_stage) and private.ba_filter_ok(c, l, v_filter, v_today)
               and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.email, '') || ' ' || coalesce(l.lead_source, ''))) > 0)
             order by c.assigned_at desc, c.id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb));
end $$;
revoke all on function public.ba_contacts_list(text, text, integer, integer, text) from public, anon;
grant execute on function public.ba_contacts_list(text, text, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Changing a contact: the new stages, with the guard
-- ---------------------------------------------------------------------------
create or replace function public.ba_contact_update(p_id uuid, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  v_stage text;
  v_follow date;
  v_refusal text;
begin
  c := private.ba_my_contact(p_id);
  if jsonb_typeof(p_fields) <> 'object' then raise exception 'VALIDATION_ERROR: Nothing to update.' using errcode = 'P0001'; end if;
  if p_fields ? 'requirements' and length(coalesce(p_fields ->> 'requirements', '')) > 5000 then raise exception 'VALIDATION_ERROR: The requirements are too long (5,000 characters at most).' using errcode = 'P0001'; end if;
  if p_fields ? 'profile' and (jsonb_typeof(p_fields -> 'profile') <> 'object' or pg_column_size(p_fields -> 'profile') > 40000) then raise exception 'VALIDATION_ERROR: The business profile is not valid.' using errcode = 'P0001'; end if;
  if p_fields ? 'stage' then
    v_stage := p_fields ->> 'stage';
    if v_stage is null or v_stage not in ('NEW', 'IN_PROGRESS', 'QUOTATION_PENDING', 'DEMO_SCHEDULED', 'SCOPE_PENDING', 'COMPLETED',
        'CONTACTED', 'DEMO_PROPOSED', 'DEMO_COMPLETED', 'FOLLOW_UP_PENDING', 'QUOTATION_SENT', 'NEGOTIATION', 'CONVERSION_SUBMITTED', 'LOST') then
      raise exception 'VALIDATION_ERROR: Unknown stage.' using errcode = 'P0001';
    end if;
    if v_stage <> c.stage then
      v_refusal := private.ba_stage_refusal(c, v_stage);
      if v_refusal is not null then raise exception 'VALIDATION_ERROR: %', v_refusal using errcode = 'P0001'; end if;
    end if;
  end if;
  if p_fields ? 'nextFollowUp' then
    v_follow := nullif(p_fields ->> 'nextFollowUp', '')::date;
    if v_follow is not null and (v_follow < private.hr_today() - 1 or v_follow > private.hr_today() + 730) then raise exception 'VALIDATION_ERROR: Enter a valid follow-up date.' using errcode = 'P0001'; end if;
  end if;
  update public.ba_contacts set
    requirements = case when p_fields ? 'requirements' then nullif(btrim(p_fields ->> 'requirements'), '') else requirements end,
    profile = case when p_fields ? 'profile' then p_fields -> 'profile' else profile end,
    next_follow_up = case when p_fields ? 'nextFollowUp' then v_follow else next_follow_up end,
    updated_at = now()
  where id = c.id returning * into c;
  if p_fields ? 'requirements' then perform private.ba_event(c.id, 'REQUIREMENTS', 'Requirements updated.'); end if;
  -- the first piece of work moves a new contact to In progress; an explicit stage is the Business Associate's choice
  if v_stage is not null then
    update public.ba_contacts set stage = v_stage, stage_changed_at = now() where id = c.id and stage <> v_stage;
    if found then perform private.ba_event(c.id, 'STAGE', format('Stage set to %s.', initcap(replace(lower(v_stage), '_', ' ')))); end if;
  else
    perform private.ba_advance(c.id, 'IN_PROGRESS', array['NEW']);
  end if;
  return public.ba_contact_get(c.id);
end $$;
revoke all on function public.ba_contact_update(uuid, jsonb) from public, anon;
grant execute on function public.ba_contact_update(uuid, jsonb) to authenticated;

-- "Log contact": the BA reached the client (call, WhatsApp, e-mail, meeting). Sets the last-contacted date and moves a new contact on.
create or replace function public.ba_contact_log(p_id uuid, p_channel text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
begin
  c := private.ba_my_contact(p_id);
  if p_channel is null or p_channel not in ('CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose how you contacted the client.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'VALIDATION_ERROR: The note is too long (2,000 characters at most).' using errcode = 'P0001'; end if;
  update public.ba_contacts set last_contacted_at = now(), updated_at = now() where id = c.id;
  perform private.ba_event(c.id, 'CONTACT', format('Contacted by %s.%s', initcap(replace(lower(p_channel), '_', ' ')), coalesce(' ' || nullif(btrim(p_note), ''), '')));
  perform private.ba_advance(c.id, 'CONTACTED', array['NEW', 'IN_PROGRESS']);
  return public.ba_contact_get(c.id);
end $$;
revoke all on function public.ba_contact_log(uuid, text, text) from public, anon;
grant execute on function public.ba_contact_log(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Reassignment: the Team Lead within their team, and an optional reason
-- ---------------------------------------------------------------------------
drop function if exists public.ba_contact_reassign(uuid, uuid);
create or replace function public.ba_contact_reassign(p_contact uuid, p_assignee uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  a public.profiles;
  v_old text;
  v_role text := private.my_role();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: Only the Super Admin, the Department Head or the Team Lead can reassign a contact.' using errcode = '42501';
  end if;
  if length(coalesce(v_reason, '')) > 500 then raise exception 'VALIDATION_ERROR: The reason is too long (500 characters at most).' using errcode = 'P0001'; end if;
  select * into c from public.ba_contacts where id = p_contact for update;
  if c.id is null
     or (v_role = 'DEPARTMENT_HEAD' and c.department_id is distinct from private.my_department_id())
     or (v_role = 'TEAM_HEAD' and (c.team_id is null or c.team_id is distinct from private.my_team_id())) then
    raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001';
  end if;
  select * into a from public.profiles where id = p_assignee;
  if a.id is null or not private.ba_eligible(a.id) or a.department_id is distinct from c.department_id
     or (v_role = 'TEAM_HEAD' and a.team_id is distinct from private.my_team_id()) then
    raise exception 'VALIDATION_ERROR: Choose an active Business Associate of the department%.', case when v_role = 'TEAM_HEAD' then ' and your team' else '' end using errcode = 'P0001';
  end if;
  select full_name into v_old from public.profiles where id = c.assigned_to;
  if a.id = c.assigned_to then return jsonb_build_object('contactId', c.id, 'assignedTo', a.id); end if;
  update public.ba_contacts set assigned_to = a.id, team_id = a.team_id, updated_at = now() where id = c.id;
  update public.ba_demos set assigned_to = a.id, updated_at = now() where contact_id = c.id and status in ('SCHEDULED', 'RESCHEDULED') and starts_at > now();
  perform private.ba_event(c.id, 'REASSIGNED', format('Reassigned from %s to %s.%s', coalesce(v_old, 'a former colleague'), a.full_name, coalesce(' Reason: ' || v_reason, '')));
  perform private.notify(a.id, 'BA_CONTACT_ASSIGNED', 'A contact was assigned to you', 'Open Assigned Leads to see it.', 'ba_contact', c.id);
  perform private.write_audit('BA_CONTACT_REASSIGNED', 'ba_contact', c.id, c.department_id, a.team_id, jsonb_build_object('from', c.assigned_to, 'to', a.id, 'reason', v_reason));
  return jsonb_build_object('contactId', c.id, 'assignedTo', a.id);
end $$;
revoke all on function public.ba_contact_reassign(uuid, uuid, text) from public, anon;
grant execute on function public.ba_contact_reassign(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Home: the earlier numbers plus the sales numbers and the "needs attention" list
-- ---------------------------------------------------------------------------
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
                   and not exists (select 1 from public.ba_client_research r where r.contact_id = c.id)
              ) x order by x.contact_id, x.rank, x.at) y
              order by y.rank, y.at limit 10) p), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('contactId', e.contact_id, 'client', e.client, 'kind', e.kind, 'note', e.note, 'at', e.created_at) order by e.created_at desc)
                          from (select ev.*, l.name as client from public.ba_contact_events ev join public.ba_contacts c on c.id = ev.contact_id join public.customers l on l.id = c.lead_id
                                 where c.assigned_to = v_me order by ev.created_at desc limit 8) e), '[]'::jsonb));
end $$;
revoke all on function public.ba_home() from public, anon;
grant execute on function public.ba_home() to authenticated;

-- ---------------------------------------------------------------------------
-- 7. The Telecaller's My Demos and the Business Associate's demos stay in step. Both read the same ba_demos row; these close the gaps:
--    * My Demos also lists the demos of the leads the Telecaller handed over (a demo the BA scheduled, booked_via 'BA'), not only the
--      ones the Telecaller booked;
--    * each demo carries the lead's Hot / Mediocre / Cold, the BA's follow-up date and how often it moved;
--    * the Telecaller is told when the BA schedules, moves, completes or cancels a demo of their lead.
-- ---------------------------------------------------------------------------
create or replace function private.demo_row(d public.ba_demos)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'contactId', d.contact_id, 'title', d.title, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status,
    'serviceCode', d.service_code, 'service', (select c.name from public.crm_services c where c.code = d.service_code),
    'language', d.language, 'clientTimezone', d.client_timezone,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.assigned_to),
    'interpreter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.interpreter_id),
    'bookedBy', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = d.booked_by),
    'client', (select jsonb_build_object('id', cu.id, 'name', cu.name, 'company', cu.company) from public.ba_contacts c join public.customers cu on cu.id = c.lead_id where c.id = d.contact_id),
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id)),
    'startedAt', d.started_at, 'endedAt', d.ended_at, 'noShow', d.no_show, 'createdAt', d.created_at,
    'bookedVia', d.booked_via, 'rescheduleCount', d.reschedule_count,
    'temperature', (select cu.lead_temperature from public.ba_contacts c join public.customers cu on cu.id = c.lead_id where c.id = d.contact_id),
    'followUp', (select c.next_follow_up from public.ba_contacts c where c.id = d.contact_id))
$$;
revoke all on function private.demo_row(public.ba_demos) from public, anon, authenticated;

-- My Demos: the demos the caller booked, and the demos of the leads the caller handed over (whoever scheduled them). The MD sees every booking.
create or replace function public.demo_bookings_mine(p_offset integer default 0, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.my_id();
  v_all boolean := private.my_role() = 'SUPER_ADMIN';
  v_total integer;
  v_items jsonb;
begin
  if v_me is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  select count(*) into v_total from public.ba_demos d
   where d.booked_by = v_me or (v_all and d.booked_via = 'PIPELINE')
      or exists (select 1 from public.ba_contacts c where c.id = d.contact_id and c.telecaller_id = v_me);
  select coalesce(jsonb_agg(private.demo_row(x) order by x.starts_at desc), '[]'::jsonb) into v_items
    from (select * from public.ba_demos d
           where d.booked_by = v_me or (v_all and d.booked_via = 'PIPELINE')
              or exists (select 1 from public.ba_contacts c where c.id = d.contact_id and c.telecaller_id = v_me)
           order by d.starts_at desc offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 10), 1), 100)) x;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.demo_bookings_mine(integer, integer) from public, anon;
grant execute on function public.demo_bookings_mine(integer, integer) to authenticated;
create index if not exists ba_contacts_telecaller_idx on public.ba_contacts (telecaller_id) where telecaller_id is not null;

-- The Telecaller hears about a demo of their lead that someone else scheduled, moved, completed or cancelled (not about their own changes).
create or replace function private.tg_ba_demo_tell_telecaller()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_tc uuid;
  v_title text;
begin
  select c.telecaller_id into v_tc from public.ba_contacts c where c.id = new.contact_id;
  if v_tc is null or v_tc is not distinct from private.my_id() then return null; end if;
  if tg_op = 'INSERT' then v_title := 'Demo scheduled for your lead';
  elsif new.status is distinct from old.status and new.status in ('COMPLETED', 'CANCELLED') then v_title := format('Demo %s', lower(new.status));
  elsif new.starts_at is distinct from old.starts_at then v_title := 'Demo rescheduled';
  else return null;
  end if;
  perform private.notify(v_tc, 'BA_DEMO_UPDATED', v_title,
    format('%s: %s.', new.title, to_char(new.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')), 'ba_demo', new.id);
  return null;
end $$;
revoke all on function private.tg_ba_demo_tell_telecaller() from public, anon, authenticated;
drop trigger if exists ba_demos_tell_telecaller on public.ba_demos;
create trigger ba_demos_tell_telecaller after insert or update of status, starts_at on public.ba_demos
  for each row execute function private.tg_ba_demo_tell_telecaller();

notify pgrst, 'reload schema';

-- =============================================================================
-- Appointo: Sales Executive → Appointo → Business Associate (December 2026).
--
-- The Sales Executive's leads reach the Business Associate through the same Appointo as the Telecaller's: the same customers row, the one
-- ba_contacts row per lead, the same booking (demo_book / private.demo_book_core: hybrid allocation, department, product, language,
-- availability, workload, locks, idempotency) and the same demo statuses. Nothing new is copied and no second engine is added.
--
--  1. "Send to Appointo" (public.se_lead_send_to_appointo): a Sales Executive's own lead becomes Demo Ready (ba_contacts.demo_status =
--     DEMO_REQUIRED), handed to a Business Associate of the SAME department exactly as a Telecaller's "Demo required" is (private.ba_pick_for:
--     no fixed Sales Executive–BA pair; the least busy Business Associate of the department). The presenter of the demo is still chosen by the
--     hybrid allocation when the demo is booked. The owner and the lead source are not touched. Pressing twice changes nothing.
--  2. Who asked for the demo is kept on the hand-over (ba_contacts.demo_requested_by / _at / demo_request_source), stamped by a trigger
--     whenever a lead becomes Demo Ready, whoever's path set it (Telecaller, Crocodial, Sales Executive). A reassignment does not change it.
--  3. Reads: private.demo_request_json (request source, requester, designation, department, lead generation source, original lead creator,
--     booked by, dates, presenter, Appointo status) on the Business Associate's lists (ba_lead_row, ba_demo_board) with a source filter (the _by_source functions);
--     the three Appointo statuses (Demo Ready / Demo Scheduled / Demo Done, private.appointo_status) as a filter, separate from the source;
--     the Sales Executive's Appointo list (public.se_appointo_list) and the status of their leads for My Leads (public.se_appointo_status).
--  4. Notifications: the Business Associate's "new demo" notice names the booker and their role ("by X — Sales Executive"); the Sales
--     Executive who asked for the demo (or owns the lead) hears when it is scheduled, rescheduled, completed or cancelled (entity se_lead).
--
-- Additive: three nullable columns, one index, one trigger; functions replaced keep their answers apart from the added fields.
-- ba_assigned_leads and ba_demo_board keep their argument lists; the filters are in ba_assigned_leads_by_source and ba_demo_board_by_source
-- (one core each, as demo_slots / demo_slots_for_ba), which the API calls only when a filter is chosen, so the screens work before this
-- migration is run and re-running an older migration cannot create an ambiguous second version. Deletes nothing. Safe to run twice.
-- Needs 20270327000100, 20270411000200, 20270419000100, 20270423000100, 20270426000100 and 20270502000200 (its private.profile_instagram;
-- this migration's ba_lead_row replaces that one and keeps its city, address, website and Instagram keys).
-- =============================================================================

do $$
begin
  if to_regprocedure('private.demo_book_core(uuid, text, text, text, timestamptz, text, jsonb, text, boolean, uuid)') is null
     or to_regprocedure('private.ba_handover_eligible(uuid)') is null
     or to_regprocedure('private.lead_origin(uuid, public.ba_contacts)') is null
     or to_regprocedure('private.demo_presenter_of(uuid)') is null
     or to_regprocedure('private.profile_instagram(jsonb)') is null then
    raise exception 'This migration (20270502000400) needs these migrations to be run first: 20270327000100_telecaller_ba_sync.sql, 20270411000200_ba_handover_business_associates_only.sql, 20270419000100_demo_allocation_and_ba_availability.sql, 20270423000100_appointo_hybrid_allocation.sql, 20270426000100_appointo_telecaller_choose_ba.sql, 20270502000200_demo_business_details.sql.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Who asked for the demo
-- ---------------------------------------------------------------------------
alter table public.ba_contacts add column if not exists demo_requested_by uuid references public.profiles (id) on delete set null;
alter table public.ba_contacts add column if not exists demo_requested_at timestamptz;
alter table public.ba_contacts add column if not exists demo_request_source text;
alter table public.ba_contacts drop constraint if exists ba_contacts_demo_request_source_check;
alter table public.ba_contacts add constraint ba_contacts_demo_request_source_check
  check (demo_request_source is null or demo_request_source in ('TELECALLER', 'SALES_EXECUTIVE', 'BUSINESS_ASSOCIATE', 'OTHER'));
create index if not exists ba_contacts_demo_requested_by_idx on public.ba_contacts (demo_requested_by) where demo_requested_by is not null;

-- A lead that becomes Demo Ready records who asked: the signed-in person, or (the Crocodial sync, which has no user) the lead's owner.
-- The role is recorded at that moment, so a later change of role or a reassignment does not rewrite where the request came from.
create or replace function private.tg_ba_contacts_demo_request_stamp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_who uuid;
begin
  if new.demo_status is distinct from 'DEMO_REQUIRED' then return new; end if;
  if tg_op = 'UPDATE' and old.demo_status is not distinct from 'DEMO_REQUIRED' then return new; end if;
  v_who := (select p.id from public.profiles p where p.id = auth.uid());
  if v_who is null then v_who := (select l.owner_id from public.customers l where l.id = new.lead_id); end if;
  new.demo_requested_by := v_who;
  new.demo_requested_at := now();
  new.demo_request_source := coalesce(private.demo_booker_kind(v_who), 'OTHER');
  return new;
end $$;
revoke all on function private.tg_ba_contacts_demo_request_stamp() from public, anon, authenticated;
drop trigger if exists ba_contacts_demo_request_stamp on public.ba_contacts;
create trigger ba_contacts_demo_request_stamp before insert or update of demo_status on public.ba_contacts
  for each row execute function private.tg_ba_contacts_demo_request_stamp();

-- The person who asked, for a hand-over made before this migration or booked straight away (no Demo Ready step): the Telecaller who handed
-- it over, else who booked its first demo, else who assigned it.
create or replace function private.demo_requester(c public.ba_contacts)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(c.demo_requested_by, c.telecaller_id,
                  (select d.booked_by from public.ba_demos d where d.contact_id = c.id and d.booked_by is not null order by d.created_at, d.id limit 1),
                  c.assigned_by)
$$;
revoke all on function private.demo_requester(public.ba_contacts) from public, anon, authenticated;

-- TELECALLER, SALES_EXECUTIVE, BUSINESS_ASSOCIATE or OTHER
create or replace function private.demo_request_source(c public.ba_contacts)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(c.demo_request_source, case when c.telecaller_id is not null and c.demo_requested_by is null then 'TELECALLER' end,
                  private.demo_booker_kind(private.demo_requester(c)), 'OTHER')
$$;
revoke all on function private.demo_request_source(public.ba_contacts) from public, anon, authenticated;

-- The three Appointo statuses the dashboards share. The stored demo statuses are unchanged: Demo Ready = sent, no appointment yet (Demo
-- required, pending, proposed); Demo Scheduled = an appointment with a Business Associate (scheduled, confirmed, rescheduled, or one coming
-- up); Demo Done = completed (also completed with a follow-up). Cancelled, no-show and a follow-up without a demo are OTHER: they keep
-- their own status and show under "All".
create or replace function private.appointo_status(c public.ba_contacts)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when c.demo_status is null and not exists (select 1 from public.ba_demos d where d.contact_id = c.id) then null
    when exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now()) then 'DEMO_SCHEDULED'
    when c.demo_status in ('DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED') then 'DEMO_SCHEDULED'
    when c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED') then 'DEMO_READY'
    when c.demo_status = 'DEMO_COMPLETED' then 'DEMO_DONE'
    when c.demo_status = 'FOLLOW_UP_REQUIRED' and exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status = 'COMPLETED') then 'DEMO_DONE'
    else 'OTHER' end
$$;
revoke all on function private.appointo_status(public.ba_contacts) from public, anon, authenticated;

-- Where the lead itself came from (never the request): Field Visit, Crocodial, else the source recorded on the lead (a Sales Pipeline lead).
create or replace function private.lead_generation(l public.customers)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'channel', case when exists (select 1 from public.field_visit_lead_routes r where r.lead_id = l.id) or lower(coalesce(l.lead_source, '')) = 'field visit' then 'Field Visit'
                    when exists (select 1 from public.crocodial_crm_lead_links k where k.customer_id = l.id) or lower(coalesce(l.lead_source, '')) = 'crocodial' then 'Crocodial'
                    else 'Sales Pipeline' end,
    'recorded', nullif(btrim(l.lead_source), ''))
$$;
revoke all on function private.lead_generation(public.customers) from public, anon, authenticated;

-- Everything a Business Associate (and the requester) is shown about where a demo request came from.
create or replace function private.demo_request_json(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  with l as (select * from public.customers where id = c.lead_id),
       who as (select p.* from public.profiles p where p.id = private.demo_requester(c)),
       d as (select x.* from (select (private.ba_rep_demo(c.id)).*) x where x.id is not null),
       first_demo as (select x.* from public.ba_demos x where x.contact_id = c.id order by x.created_at, x.id limit 1),
       src as (select private.demo_request_source(c) as k)
  select jsonb_build_object(
    'source', (select k from src),
    'sourceLabel', (select case k when 'TELECALLER' then 'Telecaller' when 'SALES_EXECUTIVE' then 'Sales Executive' when 'BUSINESS_ASSOCIATE' then 'Business Associate' else 'Other' end from src),
    'requestedBy', (select jsonb_build_object('id', w.id, 'name', w.full_name) from who w),
    'designation', (select coalesce(nullif(btrim(w.position), ''),
                      case w.sales_sub_role when 'TELECALLER' then 'Telecaller' when 'BUSINESS_ASSOCIATE' then 'Business Associate'
                        else case when w.role = 'TEAM_MEMBER' and w.sales_sub_role is null then 'Sales Executive'
                                  when w.role = 'TEAM_HEAD' then 'Team Lead' when w.role = 'DEPARTMENT_HEAD' then 'Department Head'
                                  when w.role = 'SUPER_ADMIN' then 'Managing Director' else initcap(replace(lower(coalesce(w.sales_sub_role, w.role::text)), '_', ' ')) end end)
                    from who w),
    'department', (select jsonb_build_object('id', dp.id, 'name', dp.name) from who w join public.departments dp on dp.id = w.department_id),
    'requestedAt', coalesce(c.demo_requested_at, (select f.created_at from first_demo f), c.demo_status_changed_at, c.assigned_at),
    'leadGeneration', (select private.lead_generation(x) from l x),
    'leadCreator', (select jsonb_build_object('id', p.id, 'name', p.full_name) from l x
                      join public.profiles p on p.id = coalesce((select r.created_by from public.field_visit_lead_routes r where r.lead_id = x.id), x.created_by, x.owner_id)),
    'bookedBy', (select jsonb_build_object('id', p.id, 'name', p.full_name) from d join public.profiles p on p.id = d.booked_by),
    'bookedAt', (select d.created_at from d),
    'scheduledAt', (select d.starts_at from d where d.status <> 'CANCELLED'),
    'presenter', (select jsonb_build_object('id', p.id, 'name', p.full_name) from d join public.profiles p on p.id = d.assigned_to),
    'appointoStatus', private.appointo_status(c))
$$;
revoke all on function private.demo_request_json(public.ba_contacts) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Send to Appointo (the Sales Executive)
-- ---------------------------------------------------------------------------
-- A Sales Executive: an active Sales Team Member with no Sales role (docs/SALES_ROLES.md).
create or replace function private.is_sales_executive(p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_field_visit_employee(p_profile) and private.demo_booker_kind(p_profile) = 'SALES_EXECUTIVE'
$$;
revoke all on function private.is_sales_executive(uuid) from public, anon, authenticated;

-- The Appointo state of one of the Sales Executive's leads (My Leads, lead details, the answer to Send to Appointo).
create or replace function private.se_appointo_row(l public.customers)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'leadId', l.id, 'contactId', c.id, 'demoStatus', c.demo_status,
    'appointoStatus', case when c.id is null then null else private.appointo_status(c) end,
    -- can be sent: still a lead, and no request or appointment open (none yet, or the last one was cancelled or missed)
    'canSend', l.lifecycle_stage = 'LEAD' and (c.id is null or (private.ba_demo_status_open(c.demo_status) and private.appointo_status(c) is distinct from 'DEMO_DONE'
                 and not exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now()))),
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.assigned_to),
    'requestedAt', c.demo_requested_at,
    'demo', (select jsonb_build_object('id', d.id, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'status', d.status, 'lifecycle', private.demo_lifecycle(d, c, l),
                                       'presenter', (select p.full_name from public.profiles p where p.id = d.assigned_to),
                                       'meetingLink', case when d.status in ('SCHEDULED', 'RESCHEDULED') then coalesce(d.meeting_link,
                                         (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1)) end)
               from (select (private.ba_rep_demo(c.id)).*) d where d.id is not null))
  from (select 1) one left join public.ba_contacts c on c.lead_id = l.id
$$;
revoke all on function private.se_appointo_row(public.customers) from public, anon, authenticated;

create or replace function public.se_lead_send_to_appointo(p_lead uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  l public.customers;
  c public.ba_contacts;
  a public.profiles;
  v_ba uuid;
  v_new boolean := false;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into me from public.profiles where id = private.my_id();
  if me.id is null or not private.is_sales_executive(me.id) then
    raise exception 'FORBIDDEN: Only Sales Executives send their leads to Appointo.' using errcode = '42501';
  end if;
  if length(coalesce(v_note, '')) > 1000 then raise exception 'VALIDATION_ERROR: The note is too long (1,000 characters at most).' using errcode = 'P0001'; end if;
  -- the Sales Executive's own lead, locked: a double click or two tabs wait here and then see the first request
  select * into l from public.customers where id = p_lead and owner_id = me.id for update;
  if l.id is null then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
  if l.lifecycle_stage::text <> 'LEAD' then raise exception 'CONFLICT: This client is already past the lead stage.' using errcode = 'P0001'; end if;
  -- the Business Associate is of the Sales Executive's department, so the lead must be of it too
  if l.department_id is distinct from me.department_id then
    raise exception 'FORBIDDEN: This lead belongs to another department. Only a Business Associate of the lead''s department can take its demo.' using errcode = '42501';
  end if;

  select * into c from public.ba_contacts where lead_id = l.id for update;
  if c.id is not null and not (private.ba_demo_status_open(c.demo_status) and private.appointo_status(c) is distinct from 'DEMO_DONE'
                               and not exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now())) then
    -- already in Appointo (Demo Ready, scheduled or done): nothing changes, the same answer comes back
    return private.se_appointo_row(l) || jsonb_build_object('alreadySent', true);
  end if;

  if c.id is null then
    -- the same pick as a Telecaller's "Demo required" without a link (private.ba_pick_for's fallback, 20270411000200): the department's
    -- least busy person who may receive a hand-over (a Business Associate), never the Sales Executive themselves. No fixed pair.
    select p.id into v_ba from public.profiles p
     where private.ba_handover_eligible(p.id) and p.department_id = me.department_id and p.id <> me.id
     order by (p.sales_sub_role is distinct from 'BUSINESS_ASSOCIATE'), (select count(*) from public.ba_contacts x where x.assigned_to = p.id and x.stage <> 'COMPLETED'), p.created_at, p.id
     limit 1;
    if v_ba is null then
      raise exception 'VALIDATION_ERROR: Your department has no Business Associate yet. Ask your Department Head to add one.' using errcode = 'P0001';
    end if;
    select * into a from public.profiles where id = v_ba;
    insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note, demo_status, demo_status_changed_at)
    values (l.id, a.department_id, a.team_id, null, a.id, me.id, v_note, 'DEMO_REQUIRED', now())
    on conflict (lead_id) do nothing
    returning * into c;
    if c.id is null then
      raise exception 'CONFLICT: This lead was just handed over. Try again.' using errcode = 'P0001';
    end if;
    v_new := true;
    perform private.ba_event(c.id, 'ASSIGNED', format('Sent to Appointo by %s (Sales Executive); with %s.', me.full_name, a.full_name));
    perform private.write_audit('BA_CONTACT_CREATED', 'ba_contact', c.id, c.department_id, c.team_id,
      jsonb_build_object('lead', l.id, 'assignedTo', a.id, 'requestedBy', me.id, 'source', 'SALES_EXECUTIVE'));
  else
    -- a new demo for a lead whose last request or demo is over (cancelled, missed): the client keeps their Business Associate
    update public.ba_contacts set demo_status = 'DEMO_REQUIRED', demo_status_changed_at = now(), updated_at = now(),
           handover_note = coalesce(v_note, handover_note)
     where id = c.id returning * into c;
  end if;
  perform private.ba_event(c.id, 'DEMO', format('%s (Sales Executive) asked for a demo.%s', me.full_name, coalesce(' ' || v_note, '')));
  perform private.write_audit('APPOINTO_SENT', 'customer', l.id, l.department_id, l.team_id,
    jsonb_build_object('contact', c.id, 'businessAssociate', c.assigned_to, 'source', 'SALES_EXECUTIVE', 'newContact', v_new));
  perform private.notify_once(c.assigned_to, 'BA_DEMO_REQUIRED', 'Demo required',
    format('New demo request for %s from %s — Sales Executive. Schedule it in Appointo.', coalesce(l.company, l.name), me.full_name),
    'ba_contact', c.id, format('ba-lead:%s:demo:%s', c.id, ((extract(epoch from c.demo_status_changed_at) * 1000)::bigint)::text),
    jsonb_build_object('leadId', l.id, 'qualification', l.lead_temperature, 'demoRequired', true, 'source', 'SALES_EXECUTIVE'));
  return private.se_appointo_row(l) || jsonb_build_object('alreadySent', false);
end $$;
revoke all on function public.se_lead_send_to_appointo(uuid, text) from public, anon;
grant execute on function public.se_lead_send_to_appointo(uuid, text) to authenticated;

-- My Leads: the Appointo state of the caller's own leads among p_leads (at most 100). Anyone who is not a Sales Executive gets
-- enabled = false and no rows, so the button is simply not shown; other people's leads are left out.
create or replace function public.se_appointo_status(p_leads uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
begin
  if me is null or not private.is_sales_executive(me) then return jsonb_build_object('enabled', false, 'items', '[]'::jsonb); end if;
  if coalesce(cardinality(p_leads), 0) > 100 then raise exception 'VALIDATION_ERROR: Ask for at most 100 leads.' using errcode = 'P0001'; end if;
  return jsonb_build_object('enabled', true, 'items', coalesce((select jsonb_agg(private.se_appointo_row(l))
    from public.customers l where l.id = any(coalesce(p_leads, '{}'::uuid[])) and l.owner_id = me), '[]'::jsonb));
end $$;
revoke all on function public.se_appointo_status(uuid[]) from public, anon;
grant execute on function public.se_appointo_status(uuid[]) to authenticated;

-- The Sales Executive's Appointo: the demo requests of the leads they own, asked for, added in the field or booked, with the three
-- statuses (p_status DEMO_READY, DEMO_SCHEDULED, DEMO_DONE; null = all) and their counts. Reading only; the Business Associate's own
-- fields (stage, requirements, profile) are not shown.
create or replace function public.se_appointo_list(p_status text default null, p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
begin
  if me is null or not private.is_sales_executive(me) then
    raise exception 'FORBIDDEN: This is the Sales Executive''s Appointo.' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('DEMO_READY', 'DEMO_SCHEDULED', 'DEMO_DONE') then
    raise exception 'VALIDATION_ERROR: Unknown Appointo status.' using errcode = 'P0001';
  end if;
  if length(v_q) > 100 then raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = 'P0001'; end if;
  return (
    with ids as (
      select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.owner_id = me
      union select c.id from public.ba_contacts c where c.demo_requested_by = me
      union select c.id from public.ba_contacts c join public.field_visit_lead_routes r on r.lead_id = c.lead_id where r.created_by = me
      union select d.contact_id from public.ba_demos d where d.booked_by = me),
    mine as (
      select c, private.appointo_status(c) as st, l.owner_id as lead_owner, l.lifecycle_stage::text as lead_stage
        from public.ba_contacts c join ids on ids.id = c.id join public.customers l on l.id = c.lead_id
       where (c.demo_status is not null or exists (select 1 from public.ba_demos d where d.contact_id = c.id))
         and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || l.id::text)) > 0)),
    hit as (select * from mine where p_status is null or st = p_status)
    select jsonb_build_object('total', (select count(*) from hit), 'page', v_page, 'pageSize', v_size,
      'counts', (select jsonb_build_object('all', count(*), 'demoReady', count(*) filter (where st = 'DEMO_READY'),
                                           'demoScheduled', count(*) filter (where st = 'DEMO_SCHEDULED'), 'demoDone', count(*) filter (where st = 'DEMO_DONE')) from mine),
      'items', coalesce((select jsonb_agg(private.tc_demo_row(x.c) || jsonb_build_object(
          'appointoStatus', x.st, 'request', private.demo_request_json(x.c),
          -- the lead's owner books the demo of a Demo Ready lead (the booking itself checks again)
          'canSchedule', x.lead_owner = me and x.lead_stage = 'LEAD' and x.st = 'DEMO_READY')
          order by (x.c).updated_at desc, (x.c).id)
        from (select * from hit h order by (h.c).updated_at desc, (h.c).id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb)));
end $$;
revoke all on function public.se_appointo_list(text, text, integer, integer) from public, anon;
grant execute on function public.se_appointo_list(text, text, integer, integer) to authenticated;


-- ---------------------------------------------------------------------------
-- 3. The Business Associate sees where each demo request came from
-- ---------------------------------------------------------------------------
-- changed: adds request and appointoStatus (appointo-se); otherwise as 20270327000100
create or replace function private.ba_lead_row(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', l.id, 'clientName', l.name, 'businessName', l.company, 'phone', l.phone, 'email', l.email,
    'location', nullif(concat_ws(', ', nullif(btrim(l.address), ''), nullif(btrim(l.city), '')), ''), 'businessCategory', l.business_category,
    -- city, address, website and Instagram: kept from 20270502000200_demo_business_details (this body replaces that one, so it carries them)
    'city', nullif(btrim(l.city), ''), 'address', nullif(btrim(l.address), ''),
    'website', nullif(btrim(c.profile ->> 'website'), ''), 'instagram', private.profile_instagram(c.profile),
    'requirements', c.requirements, 'callRemarks', l.notes, 'handoverNote', c.handover_note,
    'interestedServices', coalesce((select jsonb_agg(cs.name order by cs.name) from public.customer_services s join public.crm_services cs on cs.code = s.service_code where s.customer_id = l.id), '[]'::jsonb),
    'leadTemperature', l.lead_temperature, 'callStatus', l.call_status, 'stage', c.stage,
    'demoRequired', c.demo_status is not null, 'demoStatus', c.demo_status, 'demoStatusChangedAt', c.demo_status_changed_at,
    'demo', private.ba_rep_demo_json(c.id),
    'followUpDate', coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date),
    'sourceTelecaller', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.telecaller_id),
    'assignedBa', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.assigned_to),
    'assignedAt', c.assigned_at,
    -- appointo-se: where the demo request came from, and the shared Appointo status
    'request', private.demo_request_json(c), 'appointoStatus', private.appointo_status(c),
    'lastUpdated', greatest(l.updated_at, c.updated_at, (select max(d.updated_at) from public.ba_demos d where d.contact_id = c.id)))
  from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.ba_lead_row(public.ba_contacts) from public, anon, authenticated;

-- changed: now the core of ba_assigned_leads and ba_assigned_leads_by_source: p_source (TELECALLER / SALES_EXECUTIVE) and p_appointo (DEMO_READY / DEMO_SCHEDULED / DEMO_DONE) filters, independent of each
-- other and of the demo status; the counts for both (appointo-se). Otherwise as 20270327000100.
create or replace function private.ba_assigned_leads_core(p_search text default null, p_temperature text default null, p_demo_status text default null,
                                                    p_demo_only boolean default false, p_page integer default 1, p_page_size integer default 20,
                                                    p_source text default null, p_appointo text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_me uuid := private.my_id();
  v_total bigint;
begin
  perform private.require_business_associate();
  if p_temperature is not null and p_temperature not in ('HOT', 'WARM', 'COLD') then raise exception 'VALIDATION_ERROR: Unknown lead qualification.' using errcode = 'P0001'; end if;
  if p_demo_status is not null and p_demo_status not in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED', 'DEMO_CANCELLED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Unknown demo status.' using errcode = 'P0001';
  end if;
  if p_source is not null and p_source not in ('TELECALLER', 'SALES_EXECUTIVE') then raise exception 'VALIDATION_ERROR: Unknown demo request source.' using errcode = 'P0001'; end if;
  if p_appointo is not null and p_appointo not in ('DEMO_READY', 'DEMO_SCHEDULED', 'DEMO_DONE') then raise exception 'VALIDATION_ERROR: Unknown Appointo status.' using errcode = 'P0001'; end if;
  select count(*) into v_total from public.ba_contacts c join public.customers l on l.id = c.lead_id
   where c.assigned_to = v_me and (p_temperature is null or l.lead_temperature = p_temperature) and (p_demo_status is null or c.demo_status = p_demo_status)
     and (not coalesce(p_demo_only, false) or c.demo_status is not null)
     and (p_source is null or private.demo_request_source(c) = p_source) and (p_appointo is null or private.appointo_status(c) = p_appointo)
     and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.email, ''))) > 0);
  return jsonb_build_object('total', v_total, 'page', v_page, 'pageSize', v_size,
    -- appointo-se: the three Appointo statuses and the two request sources over all the caller's demo leads (the filters' counts)
    'appointoCounts', coalesce((select jsonb_object_agg(s.st, s.n) from (select private.appointo_status(c) st, count(*) n from public.ba_contacts c
                                 where c.assigned_to = v_me and c.demo_status is not null group by 1) s where s.st is not null), '{}'::jsonb),
    'sourceCounts', coalesce((select jsonb_object_agg(s.k, s.n) from (select private.demo_request_source(c) k, count(*) n from public.ba_contacts c
                               where c.assigned_to = v_me and c.demo_status is not null group by 1) s), '{}'::jsonb),
    'demoStatusCounts', coalesce((select jsonb_object_agg(s.demo_status, s.n) from (select demo_status, count(*) n from public.ba_contacts where assigned_to = v_me and demo_status is not null group by demo_status) s), '{}'::jsonb),
    'items', coalesce((select jsonb_agg(private.ba_lead_row(x) order by x.updated_at desc, x.id)
      from (select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id
             where c.assigned_to = v_me and (p_temperature is null or l.lead_temperature = p_temperature) and (p_demo_status is null or c.demo_status = p_demo_status)
               and (not coalesce(p_demo_only, false) or c.demo_status is not null)
               and (p_source is null or private.demo_request_source(c) = p_source) and (p_appointo is null or private.appointo_status(c) = p_appointo)
               and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.email, ''))) > 0)
             order by c.updated_at desc, c.id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb));
end $$;
revoke all on function private.ba_assigned_leads_core(text, text, text, boolean, integer, integer, text, text) from public, anon, authenticated;

-- the public functions: ba_assigned_leads keeps its argument list (re-running 20270327000100 cannot create a second, ambiguous version);
-- ba_assigned_leads_by_source adds the two filters
create or replace function public.ba_assigned_leads(p_search text default null, p_temperature text default null, p_demo_status text default null,
                                                    p_demo_only boolean default false, p_page integer default 1, p_page_size integer default 20)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ba_assigned_leads_core(p_search, p_temperature, p_demo_status, p_demo_only, p_page, p_page_size, null, null)
$$;
revoke all on function public.ba_assigned_leads(text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.ba_assigned_leads(text, text, text, boolean, integer, integer) to authenticated;
create or replace function public.ba_assigned_leads_by_source(p_search text default null, p_temperature text default null, p_demo_status text default null,
                                                              p_demo_only boolean default false, p_page integer default 1, p_page_size integer default 20,
                                                              p_source text default null, p_appointo text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ba_assigned_leads_core(p_search, p_temperature, p_demo_status, p_demo_only, p_page, p_page_size, p_source, p_appointo)
$$;
revoke all on function public.ba_assigned_leads_by_source(text, text, text, boolean, integer, integer, text, text) from public, anon;
grant execute on function public.ba_assigned_leads_by_source(text, text, text, boolean, integer, integer, text, text) to authenticated;

-- changed: now the core of ba_demo_board and ba_demo_board_by_source: p_source (ALL / TELECALLER / SALES_EXECUTIVE) and each item's request (appointo-se); otherwise as 20270419000100
create or replace function private.ba_demo_board_core(p_filter text default 'ALL', p_search text default null, p_page integer default 1, p_page_size integer default 20,
                                             p_source text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_filter text := upper(coalesce(p_filter, 'ALL'));
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 50));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform private.require_business_associate();
  if v_filter not in ('ALL', 'TELECALLER', 'FIELD_VISIT', 'TODAY', 'UPCOMING', 'COMPLETED', 'PENDING', 'RESCHEDULED', 'CANCELLED', 'CONVERTED', 'HOT', 'WARM', 'COLD') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = 'P0001';
  end if;
  if p_source is not null and upper(p_source) not in ('ALL', 'TELECALLER', 'SALES_EXECUTIVE') then raise exception 'VALIDATION_ERROR: Unknown demo request source.' using errcode = 'P0001'; end if;
  if v_q is not null and length(v_q) > 100 then raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = 'P0001'; end if;
  return (
    with mine as (
      select d, c, l, private.lead_origin(l.id, c) as o
        from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id join public.customers l on l.id = c.lead_id
       where d.assigned_to = me
         -- appointo-se: the request source filter, separate from the status cards
         and (p_source is null or upper(p_source) = 'ALL' or private.demo_request_source(c) = upper(p_source))
         and (v_q is null or l.name ilike '%' || v_q || '%' or l.company ilike '%' || v_q || '%' or l.phone ilike '%' || v_q || '%')),
    picked as (select * from mine m where private.ba_board_ok(m.d, m.c, m.l, m.o, v_filter, v_today))
    select jsonb_build_object(
      'filter', v_filter, 'page', v_page, 'pageSize', v_size, 'total', (select count(*) from picked),
      'cards', (select jsonb_build_object(
          'total', count(*),
          'today', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'TODAY', v_today)),
          'upcoming', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'UPCOMING', v_today)),
          'completed', count(*) filter (where (m.d).status = 'COMPLETED'),
          'pending', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'PENDING', v_today)),
          'rescheduled', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'RESCHEDULED', v_today)),
          'cancelled', count(*) filter (where (m.d).status = 'CANCELLED'),
          'converted', count(*) filter (where private.ba_board_ok(m.d, m.c, m.l, m.o, 'CONVERTED', v_today)),
          'telecaller', count(*) filter (where m.o ->> 'kind' = 'TELECALLER'),
          'fieldVisit', count(*) filter (where m.o ->> 'kind' = 'FIELD_VISIT'),
          'hot', count(*) filter (where (m.l).lead_temperature = 'HOT'),
          'warm', count(*) filter (where (m.l).lead_temperature = 'WARM'),
          'cold', count(*) filter (where (m.l).lead_temperature = 'COLD')) from mine m),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', (p.d).id, 'contactId', (p.c).id, 'leadId', (p.l).id, 'startsAt', (p.d).starts_at, 'endsAt', (p.d).ends_at, 'status', (p.d).status,
          'lifecycle', private.demo_lifecycle(p.d, p.c, p.l), 'demoStatus', (p.c).demo_status,
          'mode', (p.d).mode, 'location', (p.d).location, 'language', (p.d).language, 'service', (select s.name from public.crm_services s where s.code = (p.d).service_code),
          'meetingLink', coalesce((p.d).meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = (p.d).id)),
          'rescheduleCount', coalesce((p.d).reschedule_count, 0), 'startedAt', (p.d).started_at, 'endedAt', (p.d).ended_at, 'feedback', (p.d).feedback,
          'client', jsonb_build_object('name', (p.l).name, 'company', (p.l).company, 'phone', (p.l).phone, 'category', (p.l).business_category,
                                       'temperature', (p.l).lead_temperature, 'callStatus', (p.l).call_status, 'nextFollowUpAt', (p.l).next_follow_up_at,
                                       'stage', (p.l).lifecycle_stage, 'language', (p.l).language),
          'requirements', coalesce((p.c).requirements, (select v.requirements from public.lead_visits v where v.lead_id = (p.l).id and v.requirements is not null order by v.created_at desc limit 1)),
          'origin', p.o,
          'fieldVisit', (select jsonb_build_object('count', count(*), 'lastAt', max(coalesce(v.completed_at, v.created_at)),
                                 'lastOutcome', (array_agg(v.outcome order by coalesce(v.completed_at, v.created_at) desc))[1],
                                 'lastNotes', (array_agg(v.notes order by coalesce(v.completed_at, v.created_at) desc))[1])
                           from public.lead_visits v where v.lead_id = (p.l).id and v.status <> 'CANCELLED' having count(*) > 0),
          'crocodial', (select jsonb_build_object('calls', count(x.external_id), 'connected', count(x.external_id) filter (where x.connected is true),
                                 'talkSeconds', coalesce(sum(x.duration_seconds) filter (where x.connected is true), 0), 'lastCallAt', max(x.call_at),
                                 'externalStatus', max(e.status))
                          from public.crocodial_crm_lead_links k
                          left join public.crocodial_ext_leads e on e.connection_id = k.connection_id and e.external_id = k.external_lead_id
                          left join public.crocodial_ext_calls x on x.connection_id = k.connection_id and x.lead_ext = k.external_lead_id
                         where k.customer_id = (p.l).id having count(k.id) > 0),
          'allocationReason', (select a.reason from public.demo_allocations a where a.demo_id = (p.d).id),
          'request', private.demo_request_json(p.c))
          order by case when (p.d).status in ('SCHEDULED', 'RESCHEDULED') and (p.d).ends_at > now() then 0 else 1 end,
                   case when (p.d).status in ('SCHEDULED', 'RESCHEDULED') and (p.d).ends_at > now() then (p.d).starts_at end asc,
                   (p.d).starts_at desc)
        from (select * from picked q
               order by case when (q.d).status in ('SCHEDULED', 'RESCHEDULED') and (q.d).ends_at > now() then 0 else 1 end,
                        case when (q.d).status in ('SCHEDULED', 'RESCHEDULED') and (q.d).ends_at > now() then (q.d).starts_at end asc,
                        (q.d).starts_at desc, (q.d).id
               limit v_size offset (v_page - 1) * v_size) p), '[]'::jsonb)));
end $$;
revoke all on function private.ba_demo_board_core(text, text, integer, integer, text) from public, anon, authenticated;

-- the public functions: ba_demo_board keeps its argument list (re-running 20270419000100 cannot create a second, ambiguous version);
-- ba_demo_board_by_source adds the source filter
create or replace function public.ba_demo_board(p_filter text default 'ALL', p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ba_demo_board_core(p_filter, p_search, p_page, p_page_size, null)
$$;
revoke all on function public.ba_demo_board(text, text, integer, integer) from public, anon;
grant execute on function public.ba_demo_board(text, text, integer, integer) to authenticated;
create or replace function public.ba_demo_board_by_source(p_filter text default 'ALL', p_search text default null, p_page integer default 1, p_page_size integer default 20,
                                                          p_source text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ba_demo_board_core(p_filter, p_search, p_page, p_page_size, p_source)
$$;
revoke all on function public.ba_demo_board_by_source(text, text, integer, integer, text) from public, anon;
grant execute on function public.ba_demo_board_by_source(text, text, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Notifications
-- ---------------------------------------------------------------------------
-- changed: the Business Associate's notice names the booker's role (appointo-se); otherwise as 20270426000100
create or replace function private.demo_book_core(p_lead uuid, p_service text, p_language text, p_client_tz text, p_start timestamptz, p_key text,
                                            p_busy jsonb default '{}'::jsonb, p_note text default null, p_interpreter_confirmed boolean default false,
                                            p_ba uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.demo_settings;
  l public.customers;
  c public.ba_contacts;
  d public.ba_demos;
  v_dur integer;
  v_buf integer;
  v_end timestamptz;
  v_ba uuid;
  v_speaks boolean;
  v_tried uuid[] := '{}';
  v_pick record;
  v_ba_row public.profiles;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_me_name text := (select full_name from public.profiles where id = private.my_id());
  v_cands jsonb;
  v_fixed boolean;
  v_preferred uuid;
begin
  perform private.demo_require_booker(p_lead);
  if p_key is null or length(p_key) < 8 or length(p_key) > 100 then raise exception 'VALIDATION_ERROR: The booking is missing its key.' using errcode = 'P0001'; end if;
  select * into d from public.ba_demos where idempotency_key = p_key;
  if d.id is not null then
    -- appointo: a repeated key is the same request only from the same booker for the same lead
    if d.booked_by is distinct from private.my_id()
       or not exists (select 1 from public.ba_contacts k where k.id = d.contact_id and k.lead_id = p_lead) then
      raise exception 'CONFLICT: This booking key was used already.' using errcode = 'P0001';
    end if;
    return private.demo_row(d) || jsonb_build_object('repeated', true);
  end if;
  if v_note is not null and length(v_note) > 1000 then raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.crm_services where code = p_service and is_active) then raise exception 'VALIDATION_ERROR: Choose the product to demo.' using errcode = 'P0001'; end if;
  if p_language is not null and lower(p_language) !~ '^[a-z]{2}$' then raise exception 'VALIDATION_ERROR: Choose the client''s language.' using errcode = 'P0001'; end if;
  if not private.demo_valid_timezone(p_client_tz) then raise exception 'VALIDATION_ERROR: Choose the client''s time zone.' using errcode = 'P0001'; end if;
  select * into s from public.demo_settings where id;
  if p_start is null or p_start < now() + make_interval(mins => greatest(s.min_notice_minutes - 5, 0)) or p_start > now() + make_interval(days => s.search_horizon_days) then
    raise exception 'VALIDATION_ERROR: Choose one of the times offered.' using errcode = 'P0001';
  end if;
  select coalesce(x.duration_minutes, 45), coalesce(x.buffer_minutes, 15) into v_dur, v_buf
    from (select 1) one left join public.demo_product_settings x on x.service_code = p_service;
  v_end := p_start + make_interval(mins => v_dur);
  select * into l from public.customers where id = p_lead for update;           -- one booking at a time per lead
  -- a second booking for the same lead while one is still coming up is refused (a double submit with a new key, two people at once)
  if exists (select 1 from public.ba_demos x join public.ba_contacts k on k.id = x.contact_id
              where k.lead_id = l.id and x.status in ('SCHEDULED', 'RESCHEDULED') and x.ends_at > now()) then
    raise exception 'CONFLICT: This lead already has a demo coming up. Reschedule that demo instead of booking another.' using errcode = 'P0001';
  end if;
  -- appointo: nobody speaks the language: the booker must confirm they interpret (never assumed)
  if p_language is not null and not coalesce(p_interpreter_confirmed, false)
     and exists (select 1 from private.demo_candidates(p_lead, p_service, lower(p_language)))
     and not exists (select 1 from private.demo_candidates(p_lead, p_service, lower(p_language)) x where x.speaks) then
    raise exception 'VALIDATION_ERROR: No Business Associate speaks the client''s language. Confirm that you will interpret, or choose another language.' using errcode = 'P0001';
  end if;
  v_preferred := private.demo_preferred_ba(p_lead, p_service, lower(p_language));
  -- choose-ba: the booker chose the Business Associate. They must be one the allocation could pick (active BA of the lead's department with
  -- the product, and a speaker when anyone speaks the language) and free with the buffer, checked inside their lock. No silent fallback to
  -- somebody else: the booker asked for this person.
  if p_ba is not null then
    select c2.ba_id, c2.speaks into v_pick from private.demo_candidates(p_lead, p_service, p_language) c2 where c2.ba_id = p_ba;
    if v_pick.ba_id is null then
      raise exception 'VALIDATION_ERROR: That Business Associate cannot give this demo: choose a Business Associate of the lead''s department who demos this product.' using errcode = 'P0001';
    end if;
    perform pg_advisory_xact_lock(hashtext('ba_demo:' || p_ba::text));
    perform private.mtg_lock_host(p_ba);
    if not private.demo_ba_free(p_ba, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> p_ba::text, '[]'::jsonb)) then
      raise exception 'CONFLICT: That Business Associate is not free at that time any more. Choose another time.' using errcode = 'P0001';
    end if;
    v_ba := p_ba;
    v_speaks := v_pick.speaks;
  end if;
  while v_ba is null loop
    select * into v_pick from private.demo_pick(p_lead, p_service, p_language, p_start, v_end + make_interval(mins => v_buf), p_busy)
     where ba_id <> all(v_tried) limit 1;
    if v_pick.ba_id is null then
      select c2.ba_id, c2.speaks into v_pick from private.demo_candidates(p_lead, p_service, p_language) c2
       where c2.ba_id <> all(v_tried) and private.demo_ba_free(c2.ba_id, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> c2.ba_id::text, '[]'::jsonb))
       limit 1;
      if v_pick.ba_id is null then
        raise exception 'CONFLICT: That time was just taken. Choose another time.' using errcode = 'P0001';
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtext('ba_demo:' || v_pick.ba_id::text));
    perform private.mtg_lock_host(v_pick.ba_id);
    if private.demo_ba_free(v_pick.ba_id, p_start, v_end + make_interval(mins => v_buf), coalesce(p_busy -> v_pick.ba_id::text, '[]'::jsonb)) then
      v_ba := v_pick.ba_id;
      v_speaks := v_pick.speaks;
      exit;
    end if;
    v_tried := v_tried || v_pick.ba_id;
  end loop;
  -- appointo: a guard: when someone speaks the language only speakers are candidates (a busy speaker makes the time taken), so a presenter who
  -- does not speak it means nobody does; the booker interprets only if they confirmed, whatever changes in the candidate rules later
  if p_language is not null and not v_speaks and not coalesce(p_interpreter_confirmed, false) then
    raise exception 'VALIDATION_ERROR: No Business Associate who speaks the client''s language is free at that time. Confirm that you will interpret, or choose another time.' using errcode = 'P0001';
  end if;
  select * into v_ba_row from public.profiles where id = v_ba;
  select * into c from public.ba_contacts where lead_id = l.id for update;
  -- what the choice was made from, before this booking changes the figures
  v_fixed := v_preferred is not null and v_preferred = v_ba;
  v_cands := private.demo_allocation_candidates(p_lead, p_service, lower(p_language), p_start, v_end + make_interval(mins => v_buf), p_busy, v_ba);
  if c.id is null then
    -- a new lead: the presenter becomes the client's Business Associate (the existing hand-over rules)
    begin
      insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note)
      values (l.id, v_ba_row.department_id, v_ba_row.team_id, case when private.is_telecaller() then private.my_id() end, v_ba, private.my_id(), v_note)
      returning * into c;
    exception when unique_violation then
      raise exception 'CONFLICT: This lead was just handed over. Try again.' using errcode = 'P0001';
    end;
    perform private.ba_event(c.id, 'ASSIGNED', format('Demo booked by %s; matched to %s.', v_me_name, v_ba_row.full_name));
  end if;
  update public.customers set language = coalesce(lower(p_language), language), timezone = p_client_tz, updated_at = now() where id = l.id;
  insert into public.ba_demos (contact_id, title, description, starts_at, ends_at, mode, location, assigned_to, internal_notes, created_by,
                               service_code, language, client_timezone, booked_by, booked_via, interpreter_id, idempotency_key)
  values (c.id, left(format('Demo: %s for %s', (select name from public.crm_services where code = p_service), coalesce(l.company, l.name)), 200), v_note,
          p_start, v_end, 'ONLINE', 'Google Meet', v_ba, null, private.my_id(),
          p_service, lower(p_language), p_client_tz, private.my_id(), 'PIPELINE', case when not v_speaks then private.my_id() end, p_key)
  returning * into d;
  update public.meetings set timezone = p_client_tz where source_type = 'ba_demo' and source_id = d.id;
  insert into public.ba_demo_events (demo_id, kind, actor_id, data)
  values (d.id, 'BOOKED', private.my_id(), jsonb_build_object('ba', v_ba, 'language', lower(p_language), 'clientTimezone', p_client_tz, 'interpreter', not v_speaks, 'tried', to_jsonb(v_tried),
                                                            'bookedFrom', private.demo_booker_kind(private.my_id()), 'relationshipBa', c.assigned_to, 'preferred', v_fixed,
                                                            'chosenByBooker', p_ba is not null));
  perform private.demo_allocation_record(d, l.id, lower(p_language), v_cands, v_fixed);
  perform private.ba_event(c.id, 'DEMO', format('Demo booked by %s for %s (client time %s)%s.', v_me_name, to_char(d.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'),
    to_char(d.starts_at at time zone p_client_tz, 'DD Mon YYYY HH12:MI AM'), case when c.assigned_to <> v_ba then format(', presented by %s', v_ba_row.full_name) else '' end));
  perform private.ba_advance(c.id, 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']);
  if v_ba <> private.my_id() then
    -- appointo-se: the notice names who scheduled it and from which side (Telecaller / Sales Executive), and where to look
    perform private.notify(v_ba, 'BA_DEMO_BOOKED', 'New demo assigned',
      format('New demo scheduled for %s by %s — %s: %s at %s%s. Please review the appointment and customer requirements in Appointo.', coalesce(l.company, l.name), v_me_name,
             case private.demo_booker_kind(private.my_id()) when 'TELECALLER' then 'Telecaller' when 'SALES_EXECUTIVE' then 'Sales Executive'
                  when 'BUSINESS_ASSOCIATE' then 'Business Associate' else 'Management' end,
             (select name from public.crm_services where code = p_service),
             to_char(d.starts_at at time zone private.ba_tz(v_ba), 'DD Mon HH12:MI AM'),
             case when not v_speaks then ' (the booker interprets)' else '' end), 'ba_demo', d.id);
  end if;
  -- appointo: the client's own Business Associate hears who presents their client's demo (they keep the client and the follow-up)
  if c.assigned_to <> v_ba and c.assigned_to <> private.my_id() then
    perform private.notify(c.assigned_to, 'BA_DEMO_PRESENTED_BY_OTHER', 'A colleague presents your client''s demo',
      format('%s: %s presents the demo at %s. The client stays yours.', coalesce(l.company, l.name), v_ba_row.full_name,
             to_char(d.starts_at at time zone private.ba_tz(c.assigned_to), 'DD Mon HH12:MI AM')), 'ba_contact', c.id);
  end if;
  perform private.write_audit('DEMO_BOOKED', 'ba_demo', d.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'ba', v_ba, 'interpreter', not v_speaks, 'chosenByBooker', p_ba is not null,
    'bookedFrom', private.demo_booker_kind(private.my_id()), 'relationshipBa', c.assigned_to));
  return private.demo_row(d);
end $$;
revoke all on function private.demo_book_core(uuid, text, text, text, timestamptz, text, jsonb, text, boolean, uuid) from public, anon, authenticated;

-- changed: also on a new demo, and also the Sales Executive who asked for it or owns the lead (entity se_lead: their Appointo); the
-- Telecaller is still told by private.tg_ba_demos_status_sync, never twice (appointo-se). Otherwise as 20270419000100.
create or replace function private.tg_ba_demo_tell_source()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  v_what text;
  v_tc uuid;
  r record;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.starts_at is not distinct from old.starts_at and new.no_show is not distinct from old.no_show then return null; end if;
  select * into c from public.ba_contacts where id = new.contact_id;
  select * into l from public.customers where id = c.lead_id;
  v_tc := private.ba_contact_telecaller(c);
  if tg_op = 'INSERT' then
    v_what := format('scheduled for %s', to_char(new.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'));
  else
    v_what := case when new.no_show = 'CLIENT' and old.no_show is distinct from 'CLIENT' then 'the client did not attend'
                   when new.status = 'CANCELLED' then 'cancelled'
                   when new.status = 'COMPLETED' then 'completed'
                   when new.starts_at is distinct from old.starts_at then format('rescheduled to %s', to_char(new.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'))
                   else null end;
  end if;
  if v_what is null then return null; end if;
  for r in
    select x.person, private.is_sales_executive(x.person) as se from (
      -- as before (on a change): who booked it and who added the field lead
      select new.booked_by as person where tg_op = 'UPDATE'
      union select f.created_by from public.field_visit_lead_routes f where f.lead_id = c.lead_id and tg_op = 'UPDATE'
      -- appointo-se: the Sales Executive who sent the lead to Appointo, and the Sales Executive who owns it
      union select c.demo_requested_by where private.is_sales_executive(c.demo_requested_by)
      union select l.owner_id where private.is_sales_executive(l.owner_id)) x
     where x.person is not null and x.person <> new.assigned_to and x.person is distinct from v_tc
       -- nobody hears about the booking they made themselves
       and not (tg_op = 'INSERT' and x.person is not distinct from new.booked_by)
  loop
    perform private.notify_once(r.person,
      case when tg_op = 'INSERT' then 'DEMO_SCHEDULED' when new.status = 'COMPLETED' then 'DEMO_COMPLETED' when new.status = 'CANCELLED' then 'DEMO_CANCELLED' else 'DEMO_UPDATED' end,
      format('Demo %s', v_what), format('%s: the demo with %s was %s.', coalesce(l.company, l.name), (select p.full_name from public.profiles p where p.id = new.assigned_to), v_what),
      case when r.se then 'se_lead' else 'customer' end, l.id,
      format('demo-src:%s:%s:%s:%s', new.id, r.person, new.status, ((extract(epoch from coalesce(new.updated_at, now())) * 1000)::bigint)::text), '{}'::jsonb, 'normal');
  end loop;
  return null;
end $$;
revoke all on function private.tg_ba_demo_tell_source() from public, anon, authenticated;
drop trigger if exists ba_demos_tell_source on public.ba_demos;
create trigger ba_demos_tell_source after insert or update on public.ba_demos for each row execute function private.tg_ba_demo_tell_source();

-- =============================================================================
-- Appointo, the Telecaller's workspace: one list of the Telecaller's demo leads with the Crocodial side next to the demo side
-- (December 2026).
--
-- Nothing in the workflow changes (owner's decisions, 10 Dec 2026): a Crocodial "Demo ready" still hands the lead to a Business Associate of
-- the department as Demo required; the Telecaller assigns the presenter and the time with the booking (public.demo_book_for_ba); Crocodial
-- stays read-only; a demo is completed with the existing outcome form. This migration only reads:
--
--  1. public.telecaller_appointo_list: the Telecaller's demo leads (the same ba_contacts rows as public.telecaller_demos_list, which is kept)
--     with the lead's department, the linked Crocodial status, when it became Demo Ready, the latest Crocodial remark, the assignment status
--     (PENDING_ASSIGNMENT until a demo is booked, ASSIGNED after) and filters for the demo status, the assignment, the Business Associate and a
--     date range (the demo's date when booked, otherwise the Demo Ready date; India time).
--  2. public.telecaller_appointo_metrics: Demo Ready, Pending assignment, Assigned, Scheduled, Completed and Cancelled, counted from the same rows.
--  3. public.croc_leads (Crocodial > My leads): each Crocodial lead also carries its CRM lead and demo, so a status set in Crocodial and the
--     demo set in Appointo are seen side by side. The call status and the demo status stay separate fields.
--
-- Only the Telecaller's own leads (private.ba_contact_telecaller); no new table; deletes nothing. Safe to run twice. Before it is run the
-- screens use the existing list (the new columns stay empty).
-- =============================================================================

do $$
begin
  if to_regprocedure('public.telecaller_demos_list(text,text,integer,integer)') is null or to_regclass('public.crocodial_crm_lead_links') is null then
    raise exception 'This migration (20270426000300) needs 20270327000100_telecaller_ba_sync.sql and 20270304000100_crocodial_crm_lead_links.sql to be run first.';
  end if;
end $$;

-- the latest link of a CRM lead to a Crocodial lead (a lead can be linked from one account at a time in practice; the newest wins)
create or replace function private.tc_croc_facts(p_lead uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'status', e.status, 'connectionId', k.connection_id, 'externalLeadId', k.external_lead_id,
    'lastRemark', (select r.remark from public.crocodial_ext_remarks r where r.connection_id = k.connection_id and r.lead_ext = k.external_lead_id
                    and r.missing_since is null and nullif(btrim(r.remark), '') is not null
                    order by coalesce(r.external_created_at, r.first_seen_at) desc limit 1),
    'demoReadyAt', (select max(t.observed_at) from public.crocodial_status_transitions t
                     where t.customer_id = p_lead and t.outcome not in ('SWITCHED_OFF', 'PREVIEW')))
    from public.crocodial_crm_lead_links k
    left join public.crocodial_ext_leads e on e.connection_id = k.connection_id and e.external_id = k.external_lead_id
   where k.customer_id = p_lead and k.status in ('LINKED', 'PROTECTED')
   order by k.updated_at desc limit 1
$$;
revoke all on function private.tc_croc_facts(uuid) from public, anon, authenticated;

-- ASSIGNED once a Business Associate presents a booked demo (one coming up, or the demo status says it was booked or held); until then
-- the lead waits for the Telecaller's assignment (PENDING_ASSIGNMENT). A new Demo Ready after an earlier demo waits again.
create or replace function private.tc_assignment(c public.ba_contacts)
returns text language sql stable security definer set search_path = '' as $$
  select case when c.demo_status in ('DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED')
                or exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now())
              then 'ASSIGNED' else 'PENDING_ASSIGNMENT' end
$$;
revoke all on function private.tc_assignment(public.ba_contacts) from public, anon, authenticated;

create or replace function private.tc_appointo_row(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.tc_demo_row(c) || jsonb_build_object(
    'department', (select jsonb_build_object('id', d.id, 'name', d.name) from public.customers l join public.departments d on d.id = l.department_id where l.id = c.lead_id),
    'crocodial', private.tc_croc_facts(c.lead_id),
    'demoReadyAt', coalesce((private.tc_croc_facts(c.lead_id) ->> 'demoReadyAt')::timestamptz,
                            (select max(e.created_at) from public.ba_contact_events e where e.contact_id = c.id and e.kind = 'DEMO' and e.note like '%asked for a demo%'),
                            c.demo_status_changed_at),
    'assignmentStatus', private.tc_assignment(c),
    'handoverNote', c.handover_note)
$$;
revoke all on function private.tc_appointo_row(public.ba_contacts) from public, anon, authenticated;

-- the date a row is filtered on: the demo's date when one is booked, otherwise when the demo status last changed (India time)
create or replace function private.tc_appointo_day(c public.ba_contacts)
returns date language sql stable security definer set search_path = '' as $$
  select (coalesce((select d.starts_at from public.ba_demos d where d.contact_id = c.id and d.status <> 'CANCELLED' order by d.starts_at desc limit 1),
                   c.demo_status_changed_at, c.updated_at) at time zone 'Asia/Kolkata')::date
$$;
revoke all on function private.tc_appointo_day(public.ba_contacts) from public, anon, authenticated;

create or replace function public.telecaller_appointo_list(p_status text default null, p_search text default null, p_assignment text default null,
                                                           p_ba uuid default null, p_from date default null, p_to date default null,
                                                           p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_me uuid := private.my_id();
  v_total bigint;
  v_items jsonb;
begin
  perform private.require_telecaller();
  if p_status is not null and p_status not in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED', 'DEMO_CANCELLED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Unknown demo status.' using errcode = 'P0001';
  end if;
  if p_assignment is not null and p_assignment not in ('PENDING_ASSIGNMENT', 'ASSIGNED') then
    raise exception 'VALIDATION_ERROR: Unknown assignment status.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'VALIDATION_ERROR: The end date is before the start date.' using errcode = 'P0001';
  end if;
  if length(v_q) > 100 then raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = 'P0001'; end if;
  with hit as (
    select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id
     where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me
       and (p_status is null or c.demo_status = p_status)
       and (p_ba is null or c.assigned_to = p_ba or exists (select 1 from public.ba_demos d where d.contact_id = c.id and d.assigned_to = p_ba and d.status <> 'CANCELLED'))
       and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || l.id::text)) > 0)
       and (p_assignment is null or private.tc_assignment(c) = p_assignment)
       and (p_from is null or private.tc_appointo_day(c) >= p_from)
       and (p_to is null or private.tc_appointo_day(c) <= p_to)
  )
  select (select count(*) from hit),
         coalesce((select jsonb_agg(private.tc_appointo_row(x) order by x.updated_at desc, x.id)
                     from (select * from hit order by updated_at desc, id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'page', v_page, 'pageSize', v_size, 'items', v_items,
    -- the Business Associates of this Telecaller's demo leads, for the filter (the client's BA and every presenter)
    'businessAssociates', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
       from public.profiles p where p.id in (
         select c.assigned_to from public.ba_contacts c where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me
         union select d.assigned_to from public.ba_demos d join public.ba_contacts c on c.id = d.contact_id
                where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me)), '[]'::jsonb));
end $$;
revoke all on function public.telecaller_appointo_list(text, text, text, uuid, date, date, integer, integer) from public, anon;
grant execute on function public.telecaller_appointo_list(text, text, text, uuid, date, date, integer, integer) to authenticated;

create or replace function public.telecaller_appointo_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.my_id();
begin
  perform private.require_telecaller();
  return (
    with mine as (select c.*, private.tc_assignment(c) as asg from public.ba_contacts c where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me)
    select jsonb_build_object(
      'demoReady', (select count(*) from mine where demo_status = 'DEMO_REQUIRED'),
      'pendingAssignment', (select count(*) from mine where asg = 'PENDING_ASSIGNMENT'),
      'assigned', (select count(*) from mine where asg = 'ASSIGNED'),
      'scheduled', (select count(*) from mine m where exists (select 1 from public.ba_demos d where d.contact_id = m.id and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now())),
      'completed', (select count(*) from mine where demo_status = 'DEMO_COMPLETED'),
      'cancelled', (select count(*) from mine where demo_status = 'DEMO_CANCELLED')));
end $$;
revoke all on function public.telecaller_appointo_metrics() from public, anon;
grant execute on function public.telecaller_appointo_metrics() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Crocodial > My leads shows the CRM lead and its demo
-- ---------------------------------------------------------------------------
-- changed: each lead also carries its CRM lead and demo (appointo-workspace); otherwise as 20270116000400.
create or replace function public.croc_leads(p_profile uuid default null, p_search text default null, p_filter text default 'ALL',
                                             p_page int default 1, p_page_size int default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_p uuid := coalesce(p_profile, auth.uid());
  m public.crocodial_employee_mappings;
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_filter text := upper(coalesce(p_filter, 'ALL'));
  v_size int := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_page int := greatest(coalesce(p_page, 1), 1);
begin
  if v_me is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if v_filter not in ('ALL', 'NEVER_CALLED', 'FOLLOW_UP_DUE') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = '22023';
  end if;
  if v_q is not null and length(v_q) > 100 then
    raise exception 'VALIDATION_ERROR: Search for at most 100 characters.' using errcode = '22023';
  end if;
  -- the person's mapping in effect now (connection, department link and rollout switched on)
  select x.* into m
    from public.crocodial_employee_mappings x
   where x.profile_id = v_p and x.status = 'APPROVED' and private.croc_mapping_live(x)
   order by x.approved_at desc limit 1;
  if m.id is null then
    if v_p <> v_me and not private.croc_is_admin() then
      raise exception 'NOT_FOUND: Not found.' using errcode = 'P0002';
    end if;
    return jsonb_build_object('enabled', false, 'reason', 'NOT_ENABLED');
  end if;
  if not private.croc_can_view(v_p, m.department_id, m.division) then
    raise exception 'NOT_FOUND: Not found.' using errcode = 'P0002';
  end if;

  return (
    with mine as (
      select l.* from public.crocodial_ext_leads l
       where l.connection_id = m.connection_id and l.assigned_to_ext = m.external_employee_id and l.missing_since is null
    ),
    hit as (
      select * from mine
       where (v_filter = 'ALL' or (v_filter = 'NEVER_CALLED' and not coalesce(called, false))
              or (v_filter = 'FOLLOW_UP_DUE' and next_followup_at < now()))
         and (v_q is null or name ilike '%' || v_q || '%' or company ilike '%' || v_q || '%' or city ilike '%' || v_q || '%'
              or status ilike '%' || v_q || '%'
              or (length(regexp_replace(v_q, '\D', '', 'g')) >= 4 and regexp_replace(coalesce(phone_number, ''), '\D', '', 'g') like '%' || regexp_replace(v_q, '\D', '', 'g') || '%'))
    ),
    -- follow-ups that are due first, then the next follow-ups, then the most recently worked
    ord as (
      select hit.*, row_number() over (order by (next_followup_at < now()) desc nulls last, next_followup_at nulls last,
                                                coalesce(last_interaction_at, external_created_at) desc nulls last, external_id desc) as rn
        from hit
    )
    select jsonb_build_object(
      'enabled', true,
      'person', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = v_p),
      'counts', (select jsonb_build_object('all', count(*), 'neverCalled', count(*) filter (where not coalesce(called, false)),
                                           'followUpDue', count(*) filter (where next_followup_at < now())) from mine),
      'total', (select count(*) from hit),
      'page', v_page, 'pageSize', v_size,
      'lastSyncAt', (select min(s.last_ok_at) from public.crocodial_sync_state s where s.connection_id = m.connection_id and s.resource = 'leads'),
      'items', coalesce((select jsonb_agg(z order by rn) from (
          select h.rn, jsonb_build_object('id', h.external_id, 'name', h.name, 'company', h.company, 'city', h.city, 'status', h.status, 'source', h.source,
                   'phone', case when length(regexp_replace(coalesce(h.phone_number, ''), '\D', '', 'g')) >= 4
                                 then 'XXXXXX' || right(regexp_replace(h.phone_number, '\D', '', 'g'), 4) end,
                   'called', h.called, 'dialerOutcome', h.dialer_outcome, 'remarkCount', h.remark_count,
                   'nextFollowupAt', h.next_followup_at, 'followUpDue', h.next_followup_at < now(), 'lastInteractionAt', h.last_interaction_at,
                   'createdAt', h.external_created_at,
                   -- appointo-workspace: the CRM lead this Crocodial lead is linked to, and its demo (same rows as Appointo)
                   'crm', (select jsonb_build_object('leadId', case when k.status in ('LINKED', 'PROTECTED') then k.customer_id end, 'linkStatus', k.status, 'demoStatus', bc.demo_status,
                                                     'businessAssociate', (select p.full_name from public.profiles p where p.id = bc.assigned_to),
                                                     'demoStartsAt', (select d.starts_at from public.ba_demos d where d.contact_id = bc.id and d.status <> 'CANCELLED'
                                                                       order by (d.status in ('SCHEDULED', 'RESCHEDULED')) desc, d.starts_at desc limit 1))
                             -- only a LINKED / PROTECTED link names the CRM lead: OWNER_CONFLICT and the others may point at someone else's lead
                             from public.crocodial_crm_lead_links k
                             left join public.ba_contacts bc on bc.lead_id = k.customer_id and k.status in ('LINKED', 'PROTECTED')
                            where k.connection_id = h.connection_id and k.external_lead_id = h.external_id limit 1),
                   'calls', (select count(*) from public.crocodial_ext_calls c where c.connection_id = h.connection_id and c.lead_ext = h.external_id
                                                                              and c.missing_since is null and c.called_by_ext = m.external_employee_id)) as z
            from ord h
           where h.rn > (v_page - 1) * v_size and h.rn <= v_page * v_size) q), '[]'::jsonb)
    )
  );
end $$;

revoke all on function public.croc_leads(uuid, text, text, int, int) from public, anon;
grant execute on function public.croc_leads(uuid, text, text, int, int) to authenticated, service_role;

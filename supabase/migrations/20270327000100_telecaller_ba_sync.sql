-- =============================================================================
-- Telecaller <-> Business Associate synchronisation (design: docs/superpowers/specs/2026-12-02-telecaller-ba-sync-design.md).
-- Additive, backward compatible and safe to run again. Paste the whole file into the Supabase SQL editor.
--
--   * telecaller_ba_links: which Business Associate receives a Telecaller's leads (set by the Super Admin / Department Head). No ids in code.
--   * telecaller_lead_save (same signature) now hands a linked Telecaller's lead to that Business Associate: the SAME customers row, one
--     ba_contacts row per lead (lead_id is unique, so a Cold -> Hot change never duplicates), and notifies the BA once.
--   * ba_contacts.demo_status: the lead's demo workflow status (Demo Required ... Follow-up Required). A trigger on ba_demos keeps it equal to
--     the one real demo row; nothing is copied into a second demo record.
--   * Reads for both dashboards (ba_assigned_leads, ba_dashboard_metrics, telecaller_demos_list, telecaller_demo_metrics) come from those rows.
--   * Notifications go to the Telecaller when the BA schedules / reschedules / completes / cancels (one per event: notify_once dedupe keys).
--   * ba_contacts and ba_demos are published to Supabase Realtime (RLS-filtered like every other table).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who receives a Telecaller's leads
-- ---------------------------------------------------------------------------
create table if not exists public.telecaller_ba_links (
  telecaller_id uuid primary key references public.profiles (id) on delete cascade,
  ba_id uuid not null references public.profiles (id) on delete cascade,
  department_id uuid not null references public.departments (id) on delete cascade,
  set_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (telecaller_id <> ba_id)
);
create index if not exists telecaller_ba_links_ba_idx on public.telecaller_ba_links (ba_id);
alter table public.telecaller_ba_links enable row level security;
revoke all on public.telecaller_ba_links from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The demo workflow status of a lead
-- ---------------------------------------------------------------------------
alter table public.ba_contacts add column if not exists demo_status text;
alter table public.ba_contacts add column if not exists demo_status_changed_at timestamptz;
alter table public.ba_contacts drop constraint if exists ba_contacts_demo_status_check;
alter table public.ba_contacts add constraint ba_contacts_demo_status_check check (demo_status is null or demo_status in
  ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED', 'DEMO_CANCELLED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED'));
create index if not exists ba_contacts_demo_status_idx on public.ba_contacts (assigned_to, demo_status) where demo_status is not null;

-- A lead can be asked for a (new) demo when it has none, or the last one is over.
create or replace function private.ba_demo_status_open(p_status text)
returns boolean language sql immutable set search_path = '' as $$
  select p_status is null or p_status in ('DEMO_COMPLETED', 'DEMO_CANCELLED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED')
$$;
revoke all on function private.ba_demo_status_open(text) from public, anon, authenticated;

-- The word the screens and messages use for a qualification (the stored value stays HOT / WARM / COLD).
create or replace function private.ba_qualification_label(p_temp text)
returns text language sql immutable set search_path = '' as $$
  select case p_temp when 'HOT' then 'Hot' when 'WARM' then 'Mediocre' when 'COLD' then 'Cold' else null end
$$;
revoke all on function private.ba_qualification_label(text) from public, anon, authenticated;

-- The demo that stands for a lead: its next live demo, else its latest one.
create or replace function private.ba_rep_demo(p_contact uuid)
returns public.ba_demos language sql stable security definer set search_path = '' as $$
  select d.* from public.ba_demos d where d.contact_id = p_contact
   order by (d.status in ('SCHEDULED', 'RESCHEDULED')) desc,
            case when d.status in ('SCHEDULED', 'RESCHEDULED') then d.starts_at end asc nulls last,
            d.starts_at desc
   limit 1
$$;
revoke all on function private.ba_rep_demo(uuid) from public, anon, authenticated;

-- The lead's workflow status that a demo's own status stands for.
create or replace function private.ba_demo_workflow_of(p_status text, p_no_show text)
returns text language sql immutable set search_path = '' as $$
  select case when p_status is null then null when p_status = 'SCHEDULED' then 'DEMO_SCHEDULED' when p_status = 'RESCHEDULED' then 'DEMO_RESCHEDULED' when p_status = 'COMPLETED' then 'DEMO_COMPLETED'
              when p_status = 'CANCELLED' and p_no_show = 'CLIENT' then 'CLIENT_NO_SHOW' else 'DEMO_CANCELLED' end
$$;
revoke all on function private.ba_demo_workflow_of(text, text) from public, anon, authenticated;

-- The Telecaller a lead's demo news is for: the lead's current owner when that is a Telecaller (a reassigned lead follows its owner), else the Telecaller who handed it over.
create or replace function private.ba_contact_telecaller(c public.ba_contacts)
returns uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
   where p.sales_sub_role = 'TELECALLER'
     and p.id = coalesce((select l.owner_id from public.customers l join public.profiles o on o.id = l.owner_id and o.sales_sub_role = 'TELECALLER' where l.id = c.lead_id), c.telecaller_id)
$$;
revoke all on function private.ba_contact_telecaller(public.ba_contacts) from public, anon, authenticated;

create or replace function private.ba_rep_demo_json(p_contact uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when d.id is null then null else jsonb_build_object(
    'id', d.id, 'title', d.title, 'status', d.status, 'startsAt', d.starts_at, 'endsAt', d.ends_at, 'mode', d.mode, 'location', d.location,
    'meetingLink', coalesce(d.meeting_link, (select m.meet_link from public.meetings m where m.source_type = 'ba_demo' and m.source_id = d.id limit 1)),
    'rescheduleCount', d.reschedule_count, 'noShow', d.no_show, 'feedback', d.feedback, 'followUpNotes', d.follow_up_notes, 'updatedAt', d.updated_at,
    -- what a booked demo (the demo pipeline) also knows: the product, the client's language and local time, and whether the caller interprets
    'service', (select c.name from public.crm_services c where c.code = d.service_code), 'language', d.language,
    'clientLocalStart', case when d.client_timezone is not null then to_char(d.starts_at at time zone d.client_timezone, 'Dy DD Mon YYYY, HH12:MI AM') end,
    'youInterpret', d.interpreter_id is not null and d.interpreter_id = private.my_id()) end
  from (select (private.ba_rep_demo(p_contact)).*) d
$$;
revoke all on function private.ba_rep_demo_json(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The link (Super Admin / Department Head)
-- ---------------------------------------------------------------------------
create or replace function public.telecaller_ba_link_set(p_telecaller uuid, p_ba uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  b public.profiles;
begin
  if private.my_role() not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD') then
    raise exception 'FORBIDDEN: Only the Super Admin or the Department Head can link a Telecaller to a Business Associate.' using errcode = '42501';
  end if;
  select * into t from public.profiles where id = p_telecaller;
  if t.id is null or t.sales_sub_role is distinct from 'TELECALLER' or t.status <> 'ACTIVE' or t.role <> 'TEAM_MEMBER' then
    raise exception 'VALIDATION_ERROR: Choose an active Telecaller.' using errcode = 'P0001';
  end if;
  if private.my_role() = 'DEPARTMENT_HEAD' and t.department_id is distinct from private.my_department_id() then
    raise exception 'NOT_FOUND: Telecaller not found.' using errcode = 'P0001';
  end if;
  if p_ba is null then
    delete from public.telecaller_ba_links where telecaller_id = t.id;
    perform private.write_audit('TELECALLER_BA_UNLINKED', 'profile', t.id, t.department_id, t.team_id, '{}'::jsonb);
    return jsonb_build_object('telecallerId', t.id, 'baId', null);
  end if;
  select * into b from public.profiles where id = p_ba;
  if b.id is null or not private.ba_eligible(b.id) or b.department_id is distinct from t.department_id then
    raise exception 'VALIDATION_ERROR: Choose an active Business Associate of the same department.' using errcode = 'P0001';
  end if;
  insert into public.telecaller_ba_links (telecaller_id, ba_id, department_id, set_by)
  values (t.id, b.id, t.department_id, private.my_id())
  on conflict (telecaller_id) do update set ba_id = excluded.ba_id, department_id = excluded.department_id, set_by = excluded.set_by, updated_at = now();
  perform private.write_audit('TELECALLER_BA_LINKED', 'profile', t.id, t.department_id, t.team_id, jsonb_build_object('businessAssociate', b.id));
  return jsonb_build_object('telecallerId', t.id, 'baId', b.id, 'baName', b.full_name);
end $$;

-- Heads and the Super Admin read every link of their scope; a Telecaller or Business Associate sees only their own.
create or replace function public.telecaller_ba_links_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.my_role() in ('SUPER_ADMIN', 'DEPARTMENT_HEAD') or private.is_telecaller() or private.is_business_associate()) then
    raise exception 'FORBIDDEN: You cannot see these links.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('telecallerId', l.telecaller_id, 'telecaller', t.full_name, 'baId', l.ba_id, 'businessAssociate', b.full_name,
                     'departmentId', l.department_id, 'updatedAt', l.updated_at) order by t.full_name)
    from public.telecaller_ba_links l join public.profiles t on t.id = l.telecaller_id join public.profiles b on b.id = l.ba_id
   where private.my_role() = 'SUPER_ADMIN'
      or (private.my_role() = 'DEPARTMENT_HEAD' and l.department_id = private.my_department_id())
      or l.telecaller_id = private.my_id() or l.ba_id = private.my_id()), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Hand a Telecaller's lead to a Business Associate (one contact per lead) and tell them once
-- ---------------------------------------------------------------------------
-- The linked Business Associate; with p_fallback (an explicit "demo required") the department's least-busy one, as Convert does.
create or replace function private.ba_pick_for(p_telecaller uuid, p_fallback boolean)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
  v_ba uuid;
begin
  select * into t from public.profiles where id = p_telecaller;
  if t.id is null then return null; end if;
  select l.ba_id into v_ba from public.telecaller_ba_links l join public.profiles b on b.id = l.ba_id
   where l.telecaller_id = t.id and b.department_id = t.department_id and private.ba_eligible(b.id);
  if v_ba is not null or not p_fallback then return v_ba; end if;
  select p.id into v_ba from public.profiles p
   where private.ba_eligible(p.id) and p.department_id = t.department_id
   order by (p.sales_sub_role is distinct from 'BUSINESS_ASSOCIATE'), (select count(*) from public.ba_contacts x where x.assigned_to = p.id and x.stage <> 'COMPLETED'), p.created_at
   limit 1;
  return v_ba;
end $$;
revoke all on function private.ba_pick_for(uuid, boolean) from public, anon, authenticated;

-- Called after a Telecaller saved a lead. Returns the contact id (null when the Telecaller has no Business Associate and none was asked for).
create or replace function private.ba_sync_lead(p_lead uuid, p_old_temp text, p_demo_required boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  l public.customers;
  me public.profiles;
  a public.profiles;
  c public.ba_contacts;
  v_ba uuid;
  v_new boolean := false;
  v_stamp text;
  v_qual text;
  v_demo boolean := false;
begin
  select * into l from public.customers where id = p_lead;
  if l.id is null then return null; end if;
  select * into me from public.profiles where id = l.owner_id;
  if me.id is null or me.sales_sub_role is distinct from 'TELECALLER' then return null; end if;
  v_stamp := ((extract(epoch from l.updated_at) * 1000)::bigint)::text;
  v_qual := coalesce(private.ba_qualification_label(l.lead_temperature), 'New');
  select * into c from public.ba_contacts where lead_id = l.id for update;
  if c.id is null then
    v_ba := private.ba_pick_for(me.id, coalesce(p_demo_required, false));
    if v_ba is null then return null; end if;
    select * into a from public.profiles where id = v_ba;
    insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
    values (l.id, a.department_id, a.team_id, me.id, a.id, me.id)
    on conflict (lead_id) do nothing
    returning * into c;
    if c.id is null then select * into c from public.ba_contacts where lead_id = l.id for update; else v_new := true; end if;
    if v_new then
      perform private.ba_event(c.id, 'ASSIGNED', format('Assigned to %s automatically from %s''s lead.', a.full_name, me.full_name));
      perform private.write_audit('BA_CONTACT_CREATED', 'ba_contact', c.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'assignedTo', a.id, 'telecaller', me.id, 'auto', true));
    end if;
  end if;
  -- a Telecaller who asks for a demo: the lead's demo status becomes Demo Required (when it has none, or the last demo is over)
  if coalesce(p_demo_required, false) and private.ba_demo_status_open(c.demo_status) then
    update public.ba_contacts set demo_status = 'DEMO_REQUIRED', demo_status_changed_at = now() where id = c.id returning * into c;
    perform private.ba_event(c.id, 'DEMO', format('%s asked for a demo.', me.full_name));
    v_demo := true;
  end if;
  -- the Business Associate reloads on this row (ba_contacts is on Realtime); the lead itself is read from the same customers row
  update public.ba_contacts set updated_at = now() where id = c.id;
  if v_new or v_demo then
    perform private.notify_once(c.assigned_to, case when v_demo then 'BA_DEMO_REQUIRED' else 'BA_NEW_LEAD' end,
      case when v_demo then 'Demo required' else format('New %s lead', v_qual) end,
      format('New %s Lead received from %s.%s', v_qual, me.full_name, case when v_demo then ' Demo coordination required.' else '' end),
      'ba_contact', c.id, format('ba-lead:%s:%s:%s', c.id, case when v_new then 'new' else 'demo' end, case when v_new then '' else ((extract(epoch from c.demo_status_changed_at) * 1000)::bigint)::text end),
      jsonb_build_object('leadId', l.id, 'qualification', l.lead_temperature, 'demoRequired', v_demo));
  elsif p_old_temp is distinct from l.lead_temperature then
    perform private.notify_once(c.assigned_to, 'BA_LEAD_QUALIFICATION', 'Lead qualification changed',
      format('%s is now a %s lead (was %s). From %s.', l.name, v_qual, coalesce(private.ba_qualification_label(p_old_temp), 'not set'), me.full_name),
      'ba_contact', c.id, format('ba-lead-q:%s:%s', c.id, v_stamp), jsonb_build_object('leadId', l.id, 'qualification', l.lead_temperature));
  end if;
  return c.id;
end $$;
revoke all on function private.ba_sync_lead(uuid, text, boolean) from public, anon, authenticated;

-- The Telecaller's save (same signature as before) now also hands the lead over when the Telecaller has a Business Associate.
create or replace function public.telecaller_lead_save(p_id uuid, p_fields jsonb, p_services text[], p_temperature text, p_call_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_old text;
  c public.customers;
begin
  perform private.require_telecaller();
  if p_temperature is null or p_temperature not in ('HOT', 'WARM', 'COLD') then raise exception 'VALIDATION_ERROR: Choose the lead temperature: Hot, Warm or Cold.' using errcode = 'P0001'; end if;
  if p_call_status is null or p_call_status not in ('PENDING', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP_REQUIRED', 'NOT_INTERESTED', 'COMPLETED') then raise exception 'VALIDATION_ERROR: Choose the call status.' using errcode = 'P0001'; end if;
  if p_id is null then
    v_id := public.create_lead(p_fields || jsonb_build_object('ownerId', private.my_id()), p_services);
  else
    select lead_temperature into v_old from public.customers where id = p_id and owner_id = private.my_id() and lifecycle_stage = 'LEAD';
    if not found then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
    perform public.update_lead(p_id, p_fields - 'ownerId', p_services);
  end if;
  update public.customers set lead_temperature = p_temperature, call_status = p_call_status where id = v_id returning * into c;
  if p_id is not null then
    insert into public.customer_activities (customer_id, type, note) values (v_id, 'LEAD_UPDATED', format('Temperature %s, call status %s', initcap(p_temperature), initcap(replace(lower(p_call_status), '_', ' '))));
  end if;
  perform private.ba_sync_lead(v_id, v_old, false);
  return private.telecaller_lead_json(c);
end $$;

-- ---------------------------------------------------------------------------
-- 5. The Telecaller asks for a demo (or withdraws the request before the Business Associate acted)
-- ---------------------------------------------------------------------------
create or replace function private.tc_demo_row(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', l.id, 'clientName', l.name, 'businessName', l.company, 'phone', l.phone, 'email', l.email,
    'leadTemperature', l.lead_temperature, 'demoStatus', c.demo_status, 'demoStatusChangedAt', c.demo_status_changed_at,
    'businessAssociate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.assigned_to),
    'demo', private.ba_rep_demo_json(c.id),
    'followUpDate', coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date),
    'lastUpdated', greatest(l.updated_at, c.updated_at, (select max(d.updated_at) from public.ba_demos d where d.contact_id = c.id)))
  from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.tc_demo_row(public.ba_contacts) from public, anon, authenticated;

create or replace function public.telecaller_lead_demo_required(p_lead uuid, p_required boolean default true, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.customers;
  c public.ba_contacts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform private.require_telecaller();
  select * into l from public.customers where id = p_lead and owner_id = private.my_id() and lifecycle_stage = 'LEAD' for update;
  if l.id is null then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
  if length(coalesce(v_note, '')) > 1000 then raise exception 'VALIDATION_ERROR: The note is too long (1,000 characters at most).' using errcode = 'P0001'; end if;
  if coalesce(p_required, true) then
    perform private.ba_sync_lead(l.id, l.lead_temperature, true);
    select * into c from public.ba_contacts where lead_id = l.id;
    if c.id is null then
      raise exception 'VALIDATION_ERROR: Your department has no Business Associate yet. Ask your Department Head to add one.' using errcode = 'P0001';
    end if;
    if v_note is not null then perform private.ba_event(c.id, 'NOTE', 'Demo requirement: ' || v_note); end if;
  else
    select * into c from public.ba_contacts where lead_id = l.id for update;
    if c.id is null or c.demo_status is distinct from 'DEMO_REQUIRED' then
      raise exception 'CONFLICT: The Business Associate has already started on this demo, so the request cannot be withdrawn.' using errcode = 'P0001';
    end if;
    -- back to what the lead's last real demo says (a lead that had a completed demo shows Completed again), or nothing
    update public.ba_contacts set demo_status = (select private.ba_demo_workflow_of(r.status, r.no_show) from (select (private.ba_rep_demo(c.id)).*) r where r.id is not null),
           demo_status_changed_at = now(), updated_at = now() where id = c.id returning * into c;
    perform private.ba_event(c.id, 'DEMO', 'The demo request was withdrawn by the Telecaller.');
  end if;
  return private.tc_demo_row(c);
end $$;

-- ---------------------------------------------------------------------------
-- 6. The Business Associate's demo workflow actions
-- ---------------------------------------------------------------------------
create or replace function public.ba_demo_status_set(p_contact uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  d public.ba_demos;
  v_live boolean;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_tc uuid;
begin
  perform private.require_business_associate();
  c := private.ba_my_contact(p_contact);
  if p_status is null or p_status not in ('DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_CONFIRMED', 'FOLLOW_UP_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Choose Pending, Proposed, Confirmed or Follow-up Required. Scheduling, completing and cancelling a demo set the other statuses.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 1000 then raise exception 'VALIDATION_ERROR: The note is too long (1,000 characters at most).' using errcode = 'P0001'; end if;
  d := private.ba_rep_demo(c.id);
  v_live := d.id is not null and d.status in ('SCHEDULED', 'RESCHEDULED');
  if p_status = 'DEMO_CONFIRMED' and not v_live then raise exception 'CONFLICT: Schedule the demo first, then confirm it.' using errcode = 'P0001'; end if;
  if p_status in ('DEMO_PENDING', 'DEMO_PROPOSED', 'FOLLOW_UP_REQUIRED') and v_live then
    raise exception 'CONFLICT: This lead has a scheduled demo. Reschedule or cancel it instead.' using errcode = 'P0001';
  end if;
  update public.ba_contacts set demo_status = p_status, demo_status_changed_at = now(), updated_at = now() where id = c.id returning * into c;
  perform private.ba_event(c.id, 'DEMO', format('Demo status: %s.%s', initcap(replace(lower(p_status), '_', ' ')), coalesce(' ' || v_note, '')));
  select * into l from public.customers where id = c.lead_id;
  v_tc := private.ba_contact_telecaller(c);
  if v_tc is not null then
    perform private.notify_once(v_tc, 'TC_DEMO_STATUS', 'Demo update',
      format('%s: demo status is now %s.%s', l.name, initcap(replace(lower(p_status), '_', ' ')), coalesce(' ' || v_note, '')),
      'tc_lead', l.id, format('tc-demo-status:%s:%s:%s', c.id, p_status, (extract(epoch from c.demo_status_changed_at) * 1000)::bigint), jsonb_build_object('contactId', c.id));
  end if;
  return private.tc_demo_row(c);
end $$;

create or replace function public.ba_demo_summary_add(p_demo uuid, p_summary text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.ba_demos;
  c public.ba_contacts;
  v_text text := nullif(btrim(coalesce(p_summary, '')), '');
begin
  perform private.require_business_associate();
  if v_text is null then raise exception 'VALIDATION_ERROR: Write the demo summary.' using errcode = 'P0001'; end if;
  if length(v_text) > 2000 then raise exception 'VALIDATION_ERROR: The summary is too long (2,000 characters at most).' using errcode = 'P0001'; end if;
  select * into d from public.ba_demos where id = p_demo for update;
  if d.id is null then raise exception 'NOT_FOUND: Demo not found.' using errcode = 'P0001'; end if;
  -- the Business Associate who owns the contact, or the one the demo was handed to
  select * into c from public.ba_contacts where id = d.contact_id;
  if c.id is null or not (d.assigned_to = private.my_id() or c.assigned_to = private.my_id()) then raise exception 'NOT_FOUND: Contact not found.' using errcode = 'P0001'; end if;
  if d.status = 'CANCELLED' and d.no_show is null then raise exception 'CONFLICT: A cancelled demo has no summary.' using errcode = 'P0001'; end if;
  if length(coalesce(d.feedback, '')) + length(v_text) + 20 > 3000 then raise exception 'VALIDATION_ERROR: The demo notes are full (3,000 characters).' using errcode = 'P0001'; end if;
  update public.ba_demos set feedback = btrim(coalesce(feedback || E'\n', '') || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon') || ': ' || v_text), updated_at = now() where id = d.id returning * into d;
  update public.ba_contacts set updated_at = now() where id = c.id;
  perform private.ba_event(c.id, 'DEMO', format('Demo summary added to "%s".', d.title));
  return private.ba_demo_row(d);
end $$;

-- "Contact client": the Business Associate records that they called / e-mailed / messaged the client.
create or replace function public.ba_contact_touch(p_contact uuid, p_channel text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform private.require_business_associate();
  c := private.ba_my_contact(p_contact);
  if p_channel is null or p_channel not in ('CALL', 'EMAIL', 'WHATSAPP') then raise exception 'VALIDATION_ERROR: Choose how you contacted the client.' using errcode = 'P0001'; end if;
  if length(coalesce(v_note, '')) > 1000 then raise exception 'VALIDATION_ERROR: The note is too long (1,000 characters at most).' using errcode = 'P0001'; end if;
  perform private.ba_event(c.id, 'NOTE', format('Contacted the client by %s.%s', lower(p_channel), coalesce(' ' || v_note, '')));
  perform private.ba_advance(c.id, 'IN_PROGRESS', array['NEW']);
  update public.ba_contacts set updated_at = now() where id = c.id;
  return jsonb_build_object('contactId', c.id, 'channel', p_channel);
end $$;

-- ---------------------------------------------------------------------------
-- 7. ba_demos -> the lead's demo status, and the Telecaller's notifications
-- ---------------------------------------------------------------------------
create or replace function private.tg_ba_demos_status_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c public.ba_contacts;
  l public.customers;
  r public.ba_demos;
  v_status text;
  v_tc uuid;
  v_type text;
  v_title text;
  v_when text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.starts_at is not distinct from old.starts_at and new.no_show is not distinct from old.no_show then
    return new;
  end if;
  select * into c from public.ba_contacts where id = new.contact_id for update;
  if c.id is null then return new; end if;
  r := private.ba_rep_demo(c.id);
  v_status := private.ba_demo_workflow_of(r.status, r.no_show);
  -- a change that is not a new state (e.g. the runtime marks a Business Associate no-show) keeps what the Business Associate set (Confirmed) and writes nothing
  if v_status is distinct from c.demo_status
     and not (c.demo_status = 'DEMO_CONFIRMED' and v_status = 'DEMO_SCHEDULED' and tg_op = 'UPDATE' and new.status is not distinct from old.status and new.starts_at is not distinct from old.starts_at) then
    update public.ba_contacts set demo_status = v_status, demo_status_changed_at = now(), updated_at = now() where id = c.id;
  end if;

  -- the Telecaller who generated the lead hears about it, once per event
  select * into l from public.customers where id = c.lead_id;
  v_tc := private.ba_contact_telecaller(c);
  if v_tc is null then return new; end if;
  v_when := to_char(new.starts_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM');
  if tg_op = 'INSERT' then v_type := 'TC_DEMO_SCHEDULED'; v_title := 'Demo scheduled';
  elsif new.status = 'RESCHEDULED' and (new.starts_at is distinct from old.starts_at or old.status is distinct from 'RESCHEDULED') then v_type := 'TC_DEMO_RESCHEDULED'; v_title := 'Demo rescheduled';
  elsif new.status = 'COMPLETED' and old.status is distinct from 'COMPLETED' then v_type := 'TC_DEMO_COMPLETED'; v_title := 'Demo completed';
  elsif new.status = 'CANCELLED' and old.status is distinct from 'CANCELLED' then
    -- a client no-show of a demo this Telecaller booked is already announced by the demo runtime
    if new.no_show is not null and new.booked_by is not distinct from v_tc then return new; end if;
    v_type := case when new.no_show = 'CLIENT' then 'TC_DEMO_NO_SHOW' else 'TC_DEMO_CANCELLED' end;
    v_title := case when new.no_show = 'CLIENT' then 'Client did not join the demo' else 'Demo cancelled' end;
  else return new; end if;
  perform private.notify_once(v_tc, v_type, v_title,
    format('%s: %s%s.', l.name, lower(v_title), case when v_type in ('TC_DEMO_SCHEDULED', 'TC_DEMO_RESCHEDULED') then ' for ' || v_when else '' end),
    'tc_lead', l.id, format('tc-demo:%s:%s:%s:%s', new.id, new.status, new.reschedule_count, coalesce(new.no_show, '')),
    jsonb_build_object('demoId', new.id, 'contactId', c.id));
  return new;
end $$;
revoke all on function private.tg_ba_demos_status_sync() from public, anon, authenticated;
drop trigger if exists ba_demos_status_sync on public.ba_demos;
create trigger ba_demos_status_sync after insert or update of status, starts_at, no_show on public.ba_demos
  for each row execute function private.tg_ba_demos_status_sync();

-- Leads that already have a demo get their status (once; later changes come from the trigger).
update public.ba_contacts c set demo_status = s.st
  from (select x.id, private.ba_demo_workflow_of(r.status, r.no_show) st
          from public.ba_contacts x cross join lateral (select (private.ba_rep_demo(x.id)).*) r where r.id is not null) s
 where c.id = s.id and c.demo_status is null;

-- ---------------------------------------------------------------------------
-- 8. Reads: the Business Associate's Assigned Leads / Demo Management and metrics
-- ---------------------------------------------------------------------------
create or replace function private.ba_lead_row(c public.ba_contacts)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'leadId', l.id, 'clientName', l.name, 'businessName', l.company, 'phone', l.phone, 'email', l.email,
    'location', nullif(concat_ws(', ', nullif(btrim(l.address), ''), nullif(btrim(l.city), '')), ''), 'businessCategory', l.business_category,
    'requirements', c.requirements, 'callRemarks', l.notes, 'handoverNote', c.handover_note,
    'interestedServices', coalesce((select jsonb_agg(cs.name order by cs.name) from public.customer_services s join public.crm_services cs on cs.code = s.service_code where s.customer_id = l.id), '[]'::jsonb),
    'leadTemperature', l.lead_temperature, 'callStatus', l.call_status, 'stage', c.stage,
    'demoRequired', c.demo_status is not null, 'demoStatus', c.demo_status, 'demoStatusChangedAt', c.demo_status_changed_at,
    'demo', private.ba_rep_demo_json(c.id),
    'followUpDate', coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date),
    'sourceTelecaller', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.telecaller_id),
    'assignedBa', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.assigned_to),
    'assignedAt', c.assigned_at,
    'lastUpdated', greatest(l.updated_at, c.updated_at, (select max(d.updated_at) from public.ba_demos d where d.contact_id = c.id)))
  from public.customers l where l.id = c.lead_id
$$;
revoke all on function private.ba_lead_row(public.ba_contacts) from public, anon, authenticated;

create or replace function public.ba_assigned_leads(p_search text default null, p_temperature text default null, p_demo_status text default null,
                                                    p_demo_only boolean default false, p_page integer default 1, p_page_size integer default 20)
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
  select count(*) into v_total from public.ba_contacts c join public.customers l on l.id = c.lead_id
   where c.assigned_to = v_me and (p_temperature is null or l.lead_temperature = p_temperature) and (p_demo_status is null or c.demo_status = p_demo_status)
     and (not coalesce(p_demo_only, false) or c.demo_status is not null)
     and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.email, ''))) > 0);
  return jsonb_build_object('total', v_total, 'page', v_page, 'pageSize', v_size,
    'demoStatusCounts', coalesce((select jsonb_object_agg(s.demo_status, s.n) from (select demo_status, count(*) n from public.ba_contacts where assigned_to = v_me and demo_status is not null group by demo_status) s), '{}'::jsonb),
    'items', coalesce((select jsonb_agg(private.ba_lead_row(x) order by x.updated_at desc, x.id)
      from (select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id
             where c.assigned_to = v_me and (p_temperature is null or l.lead_temperature = p_temperature) and (p_demo_status is null or c.demo_status = p_demo_status)
               and (not coalesce(p_demo_only, false) or c.demo_status is not null)
               and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.email, ''))) > 0)
             order by c.updated_at desc, c.id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb));
end $$;

-- The overview cards. They count the same rows the two tables list.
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
                          where c.assigned_to = v_me and c.stage <> 'COMPLETED'
                            and (c.demo_status = 'FOLLOW_UP_REQUIRED' or coalesce(c.next_follow_up, (l.next_follow_up_at at time zone 'Asia/Kolkata')::date) <= v_today)));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Reads: the Telecaller's My Demos and cards
-- ---------------------------------------------------------------------------
create or replace function public.telecaller_demos_list(p_status text default null, p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_size integer := greatest(1, least(coalesce(p_page_size, 20), 100));
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_me uuid := private.my_id();
  v_total bigint;
begin
  perform private.require_telecaller();
  if p_status is not null and p_status not in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED', 'DEMO_CANCELLED', 'CLIENT_NO_SHOW', 'FOLLOW_UP_REQUIRED') then
    raise exception 'VALIDATION_ERROR: Unknown demo status.' using errcode = 'P0001';
  end if;
  select count(*) into v_total from public.ba_contacts c join public.customers l on l.id = c.lead_id
   where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me and (p_status is null or c.demo_status = p_status)
     and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, ''))) > 0);
  return jsonb_build_object('total', v_total, 'page', v_page, 'pageSize', v_size,
    'items', coalesce((select jsonb_agg(private.tc_demo_row(x) order by x.updated_at desc, x.id)
      from (select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id
             where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me and (p_status is null or c.demo_status = p_status)
               and (v_q = '' or position(v_q in lower(l.name || ' ' || coalesce(l.company, '') || ' ' || coalesce(l.phone, ''))) > 0)
             order by c.updated_at desc, c.id limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb));
end $$;

create or replace function public.telecaller_demo_metrics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := private.my_id();
begin
  perform private.require_telecaller();
  return jsonb_build_object(
    'totalLeads', (select count(*) from public.customers c where c.owner_id = v_me and c.lifecycle_stage = 'LEAD'),
    'myDemos', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.demo_status is not null and private.ba_contact_telecaller(c) = v_me),
    'demosRequired', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED') and private.ba_contact_telecaller(c) = v_me),
    'demosScheduled', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.demo_status in ('DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED') and private.ba_contact_telecaller(c) = v_me),
    'demosCompleted', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.demo_status = 'DEMO_COMPLETED' and private.ba_contact_telecaller(c) = v_me),
    'demosCancelled', (select count(*) from public.ba_contacts c join public.customers l on l.id = c.lead_id where c.demo_status in ('DEMO_CANCELLED', 'CLIENT_NO_SHOW') and private.ba_contact_telecaller(c) = v_me));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Grants, Realtime
-- ---------------------------------------------------------------------------
do $$ declare f text; begin
  foreach f in array array[
    'telecaller_ba_link_set(uuid, uuid)', 'telecaller_ba_links_list()', 'telecaller_lead_save(uuid, jsonb, text[], text, text)', 'telecaller_lead_demo_required(uuid, boolean, text)',
    'ba_demo_status_set(uuid, text, text)', 'ba_demo_summary_add(uuid, text)', 'ba_contact_touch(uuid, text, text)',
    'ba_assigned_leads(text, text, text, boolean, integer, integer)', 'ba_dashboard_metrics()', 'telecaller_demos_list(text, text, integer, integer)', 'telecaller_demo_metrics()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Live updates for the Business Associate's pages (RLS: a Business Associate receives only their own contacts and demos).
do $$
begin
  begin
    alter publication supabase_realtime add table public.ba_contacts;
  exception when duplicate_object or undefined_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.ba_demos;
  exception when duplicate_object or undefined_object then null;
  end;
end $$;

notify pgrst, 'reload schema';

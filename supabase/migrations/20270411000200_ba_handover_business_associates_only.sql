-- =============================================================================
-- Hand-overs go to Business Associates only.
--
-- The owner's decision of 6 December 2026: only Business Associates give demos; Sales Executives (a Sales Team Member with no Sales
-- role) do not. Migration 20261127000100 had made them eligible for Telecaller hand-overs. From now on:
--  * private.ba_handover_eligible(profile): an active Team Member who is a Business Associate, or a member with no Sales role of a
--    unified (International / Reseller) team (unchanged for those departments).
--  * The functions that CHOOSE or OFFER the person a hand-over goes to use it: private.ba_pick_for, public.telecaller_ba_link_set,
--    public.ba_assignees, public.telecaller_lead_convert, public.ba_contact_reassign. Each is its latest definition copied unchanged
--    apart from that (and ba_assignees, which also answers a Team Lead with their own team's Business Associates, the people
--    ba_contact_reassign already lets a Team Lead choose).
--  * private.ba_eligible and private.is_business_associate are NOT changed: a Sales Executive keeps working the hand-overs they already
--    hold (contacts, notes, quotations, scope documents, demos) until a manager moves them.
--  * public.ba_contacts_held_by_sales_executives(): the open hand-overs held by Sales Executives, for the Super Admin, the Department
--    Head (their department) and the Team Lead (their team), so they can be reassigned.
-- Nothing is deleted or changed in the data. An existing Telecaller link to a Sales Executive simply stops being used (the pick falls
-- back as it does for any link that is not eligible). Design: docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.5.
-- Additive / idempotent. Run the whole file at once.
-- =============================================================================

create or replace function private.ba_handover_eligible(p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p left join public.teams t on t.id = p.team_id
     where p.id = p_profile and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'
       and (p.sales_sub_role = 'BUSINESS_ASSOCIATE' or (p.sales_sub_role is null and private.team_unified(t.id))))
$$;
revoke all on function private.ba_handover_eligible(uuid) from public, anon;
grant execute on function private.ba_handover_eligible(uuid) to authenticated, service_role;

-- 1. The automatic pick (Telecaller link, else with a fallback the department's least-busy Business Associate)
create or replace function private.ba_pick_for(p_telecaller uuid, p_fallback boolean)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
  v_ba uuid;
begin
  select * into t from public.profiles where id = p_telecaller;
  if t.id is null then return null; end if;
  select l.ba_id into v_ba from public.telecaller_ba_links l join public.profiles b on b.id = l.ba_id
   where l.telecaller_id = t.id and b.department_id = t.department_id and private.ba_handover_eligible(b.id);
  if v_ba is not null or not p_fallback then return v_ba; end if;
  select p.id into v_ba from public.profiles p
   where private.ba_handover_eligible(p.id) and p.department_id = t.department_id
   order by (p.sales_sub_role is distinct from 'BUSINESS_ASSOCIATE'), (select count(*) from public.ba_contacts x where x.assigned_to = p.id and x.stage <> 'COMPLETED'), p.created_at
   limit 1;
  return v_ba;
end $$;
revoke all on function private.ba_pick_for(uuid, boolean) from public, anon, authenticated;

-- 2. Linking a Telecaller to the Business Associate who receives their hand-overs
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
  if b.id is null or not private.ba_handover_eligible(b.id) or b.department_id is distinct from t.department_id then
    raise exception 'VALIDATION_ERROR: Choose an active Business Associate of the same department.' using errcode = 'P0001';
  end if;
  insert into public.telecaller_ba_links (telecaller_id, ba_id, department_id, set_by)
  values (t.id, b.id, t.department_id, private.my_id())
  on conflict (telecaller_id) do update set ba_id = excluded.ba_id, department_id = excluded.department_id, set_by = excluded.set_by, updated_at = now();
  perform private.write_audit('TELECALLER_BA_LINKED', 'profile', t.id, t.department_id, t.team_id, jsonb_build_object('businessAssociate', b.id));
  return jsonb_build_object('telecallerId', t.id, 'baId', b.id, 'baName', b.full_name);
end $$;
revoke all on function public.telecaller_ba_link_set(uuid, uuid) from public, anon;
grant execute on function public.telecaller_ba_link_set(uuid, uuid) to authenticated;

-- 3. The people a hand-over may be given to
create or replace function public.ba_assignees()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid;
begin
  if not (private.is_telecaller() or private.my_role() in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD')) then
    raise exception 'FORBIDDEN: You cannot see the Business Associates.' using errcode = '42501';
  end if;
  v_dept := case when private.my_role() = 'SUPER_ADMIN' then null else private.my_department_id() end;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'departmentId', p.department_id,
      'openContacts', (select count(*) from public.ba_contacts c where c.assigned_to = p.id and c.stage <> 'COMPLETED')) order by p.full_name)
    from public.profiles p where private.ba_handover_eligible(p.id) and (v_dept is null or p.department_id = v_dept)
                             -- a Team Lead reassigns only within their team (ba_contact_reassign's rule), so they are offered only their team
                             and (private.my_role() <> 'TEAM_HEAD' or p.team_id = private.my_team_id())), '[]'::jsonb);
end $$;
revoke all on function public.ba_assignees() from public, anon;
grant execute on function public.ba_assignees() to authenticated;

-- 4. The Telecaller's Convert
create or replace function public.telecaller_lead_convert(p_lead uuid, p_assignee uuid default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  l public.customers;
  a public.profiles;
  c public.ba_contacts;
  v_existing uuid;
begin
  perform private.require_telecaller();
  select * into me from public.profiles where id = private.my_id();
  select * into l from public.customers where id = p_lead and owner_id = me.id and lifecycle_stage = 'LEAD' for update;
  if l.id is null then raise exception 'NOT_FOUND: Lead not found.' using errcode = 'P0001'; end if;
  select id into v_existing from public.ba_contacts where lead_id = l.id;
  if v_existing is not null then raise exception 'CONFLICT: This lead has already been converted to a contact.' using errcode = 'P0001'; end if;
  if l.call_status is distinct from 'INTERESTED' then
    raise exception 'VALIDATION_ERROR: Only a qualified lead can be converted. Set its call status to Interested first.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'VALIDATION_ERROR: The hand-over note is too long (1,000 characters at most).' using errcode = 'P0001'; end if;
  if p_assignee is not null then
    select * into a from public.profiles where id = p_assignee;
    if a.id is null or not private.ba_handover_eligible(a.id) or a.department_id is distinct from me.department_id then
      raise exception 'VALIDATION_ERROR: Choose an active Business Associate of your department.' using errcode = 'P0001';
    end if;
  else
    select p.* into a from public.profiles p
     where private.ba_handover_eligible(p.id) and p.department_id = me.department_id
     order by (p.sales_sub_role is distinct from 'BUSINESS_ASSOCIATE'), (select count(*) from public.ba_contacts x where x.assigned_to = p.id and x.stage <> 'COMPLETED'), p.created_at
     limit 1;
    if a.id is null then raise exception 'VALIDATION_ERROR: Your department has no Business Associate yet. Ask your Department Head to add one.' using errcode = 'P0001'; end if;
  end if;
  begin
    insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, handover_note)
    values (l.id, a.department_id, a.team_id, me.id, a.id, me.id, nullif(btrim(coalesce(p_note, '')), ''))
    returning * into c;
  exception when unique_violation then
    raise exception 'CONFLICT: This lead has already been converted to a contact.' using errcode = 'P0001';
  end;
  perform private.ba_event(c.id, 'ASSIGNED', format('Converted by %s and assigned to %s.%s', me.full_name, a.full_name, coalesce(' Note: ' || c.handover_note, '')));
  insert into public.customer_activities (customer_id, type, note) values (l.id, 'LEAD_UPDATED', format('Converted to a contact for %s', a.full_name));
  perform private.notify(a.id, 'BA_CONTACT_ASSIGNED', format('New contact: %s', l.name), format('%s handed over %s%s.', me.full_name, l.name, coalesce(' (' || l.company || ')', '')), 'ba_contact', c.id);
  perform private.write_audit('BA_CONTACT_CREATED', 'ba_contact', c.id, c.department_id, c.team_id, jsonb_build_object('lead', l.id, 'assignedTo', a.id, 'telecaller', me.id));
  return jsonb_build_object('contactId', c.id, 'assignedTo', a.id, 'assigneeName', a.full_name);
end $$;
revoke all on function public.telecaller_lead_convert(uuid, uuid, text) from public, anon;
grant execute on function public.telecaller_lead_convert(uuid, uuid, text) to authenticated;

-- 5. Reassigning a hand-over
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
  if a.id is null or not private.ba_handover_eligible(a.id) or a.department_id is distinct from c.department_id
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

-- 6. Hand-overs still held by Sales Executives
-- The open hand-overs (any stage but COMPLETED) held by a Sales Executive, for the people who may reassign them: the same caller and
-- scope rule as public.ba_contact_reassign (Super Admin: all; Department Head: their department; Team Lead: their team).
create or replace function public.ba_contacts_held_by_sales_executives()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.my_role();
  v_dept uuid;
  v_team uuid;
begin
  if v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD', 'TEAM_HEAD') then
    raise exception 'FORBIDDEN: Only the Super Admin, the Department Head or the Team Lead can see this.' using errcode = '42501';
  end if;
  v_dept := case when v_role = 'DEPARTMENT_HEAD' then private.my_department_id() end;
  v_team := case when v_role = 'TEAM_HEAD' then private.my_team_id() end;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'contactId', x.id, 'leadId', x.lead_id, 'leadName', x.lead_name, 'company', x.company,
             'holderId', x.holder_id, 'holderName', x.holder_name, 'stage', x.stage, 'demoStatus', x.demo_status,
             'nextDemoAt', x.next_demo_at, 'assignedAt', x.assigned_at) order by x.assigned_at)
      from (
        select c.id, c.lead_id, l.name as lead_name, l.company, p.id as holder_id, p.full_name as holder_name, c.stage, c.demo_status,
               c.assigned_at, d.next_demo_at
          from public.ba_contacts c
          join public.profiles p on p.id = c.assigned_to and p.role = 'TEAM_MEMBER' and p.sales_sub_role is null
          join public.teams t on t.id = p.team_id and t.division = 'SALES'
          join public.customers l on l.id = c.lead_id
          left join lateral (select min(bd.starts_at) as next_demo_at from public.ba_demos bd
                              where bd.contact_id = c.id and bd.status in ('SCHEDULED', 'RESCHEDULED') and bd.starts_at > now()) d on true
         where c.stage <> 'COMPLETED'
           and (v_dept is null or c.department_id = v_dept)
           and (v_team is null or c.team_id = v_team)
         order by c.assigned_at
         limit 200) x), '[]'::jsonb);
end $$;
revoke all on function public.ba_contacts_held_by_sales_executives() from public, anon;
grant execute on function public.ba_contacts_held_by_sales_executives() to authenticated;

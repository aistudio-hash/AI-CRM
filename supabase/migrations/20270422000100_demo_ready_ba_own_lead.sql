-- =============================================================================
-- Demo Ready → a Business Associate's OWN lead goes on their Demos board (owner's request, 8 December 2026).
--
-- Before (20270413000100): a Crocodial lead moving into a Demo Ready status was acted on only when its CRM lead was a Telecaller's; a lead
-- owned by a Business Associate (assigned to the BA's own Crocodial user) was closed as NOT_TELECALLER and nothing happened.
-- Now, when the hand-over is On, such a lead is put on that Business Associate's Demos board with the demo status Demo required, and they
-- are notified, as for a hand-over. Nothing is handed to anyone else. Outcome OWN_LEAD (new), audited as CROCODIAL_DEMO_READY_OWN_LEAD.
--   * The owner must be an ACTIVE Business Associate (sales_sub_role BUSINESS_ASSOCIATE). Anyone else (a Sales Executive, a Team Lead, ...)
--     is still closed as NOT_TELECALLER, with a clearer reason.
--   * The lead gets a ba_contacts row assigned to its owner when it has none (no Telecaller); a lead that already has one keeps it, and its
--     Business Associate is the one asked.
--   * Demo required is set only when the lead has no open demo (private.ba_demo_status_open), as for a Telecaller's request.
--   * Preview says what would happen and changes nothing; a change seen in Preview is never acted on later (unchanged).
-- croc_demo_ready_process is copied from 20270413000100; only the parts marked "20270422000100" changed.
-- Safe to run twice. No data deleted; old code keeps working (an unknown outcome is shown by its code until the new screens deploy).
-- =============================================================================

-- 1. The new outcome
alter table public.crocodial_status_transitions drop constraint if exists crocodial_status_transitions_outcome_check;
alter table public.crocodial_status_transitions add constraint crocodial_status_transitions_outcome_check
  check (outcome in ('PENDING', 'PREVIEW', 'HANDED_OVER', 'OWN_LEAD', 'NO_BA', 'NOT_TELECALLER', 'NOT_A_LEAD', 'NO_CRM_LEAD', 'SWITCHED_OFF', 'FAILED'));

-- 2. A Business Associate's own lead: on their Demos board, Demo required. Returns {contact, ba, newContact, marked}, or null when the
--    lead is not a lead of an active Business Associate.
create or replace function private.ba_own_lead_demo_required(p_lead uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.customers;
  o public.profiles;
  c public.ba_contacts;
  v_new boolean := false;
  v_demo boolean := false;
begin
  select * into l from public.customers where id = p_lead and lifecycle_stage = 'LEAD';
  if l.id is null then return null; end if;
  select * into o from public.profiles where id = l.owner_id;
  if o.id is null or o.status <> 'ACTIVE' or o.sales_sub_role is distinct from 'BUSINESS_ASSOCIATE' then return null; end if;
  select * into c from public.ba_contacts where lead_id = l.id for update;
  if c.id is null then
    insert into public.ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
    values (l.id, o.department_id, o.team_id, null, o.id, o.id)
    on conflict (lead_id) do nothing
    returning * into c;
    if c.id is null then select * into c from public.ba_contacts where lead_id = l.id for update; else v_new := true; end if;
    if v_new then
      perform private.ba_event(c.id, 'ASSIGNED', format('%s''s own lead, added to their demos from Crocodial (Demo Ready).', o.full_name));
      perform private.write_audit('BA_CONTACT_CREATED', 'ba_contact', c.id, c.department_id, c.team_id,
        jsonb_build_object('lead', l.id, 'assignedTo', o.id, 'ownLead', true, 'auto', true));
    end if;
  end if;
  if private.ba_demo_status_open(c.demo_status) then
    update public.ba_contacts set demo_status = 'DEMO_REQUIRED', demo_status_changed_at = now() where id = c.id returning * into c;
    perform private.ba_event(c.id, 'DEMO', 'Marked Demo Ready in Crocodial: a demo is required.');
    v_demo := true;
  end if;
  -- the Business Associate's open pages reload on this row (ba_contacts is on Realtime)
  update public.ba_contacts set updated_at = now() where id = c.id;
  if v_demo then
    perform private.notify_once(c.assigned_to, 'BA_DEMO_REQUIRED', 'Demo required',
      format('%s was marked Demo Ready in Crocodial. Schedule the demo.', l.name),
      'ba_contact', c.id, format('ba-lead:%s:demo:%s', c.id, ((extract(epoch from c.demo_status_changed_at) * 1000)::bigint)::text),
      jsonb_build_object('leadId', l.id, 'qualification', l.lead_temperature, 'demoRequired', true, 'ownLead', true));
  end if;
  return jsonb_build_object('contact', c.id, 'ba', c.assigned_to, 'newContact', v_new, 'marked', v_demo);
end $$;
revoke all on function private.ba_own_lead_demo_required(uuid) from public, anon, authenticated;

-- 3. The processing (copied from 20270413000100; changed where marked 20270422000100)
create or replace function public.croc_demo_ready_process(p_connection uuid, p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
  t public.crocodial_status_transitions;
  k public.crocodial_crm_lead_links;
  l public.customers;
  o public.profiles;
  v_mode text;
  v_ba uuid;
  v_contact uuid;
  v_existing uuid;
  n_done integer := 0;
  n_handed integer := 0;
  n_preview integer := 0;
  n_waiting integer := 0;
  n_failed integer := 0;
  n_own integer := 0;        -- (20270422000100) a Business Associate's own leads put on their Demos board
  v_own jsonb;
begin
  select * into s from public.crocodial_demo_ready_settings where connection_id = p_connection;
  for t in
    select * from public.crocodial_status_transitions
     where connection_id = p_connection and outcome = 'PENDING' and next_attempt_at <= now()
     order by id limit greatest(1, least(coalesce(p_limit, 100), 500))
     for update skip locked
  loop
    begin
      -- the setting now, and the mode the change was seen in: a change seen in Preview is never acted on
      v_mode := case when s.connection_id is null or s.mode = 'OFF' then 'OFF' when t.mode = 'PREVIEW' or s.mode = 'PREVIEW' then 'PREVIEW' else 'ON' end;
      if v_mode = 'OFF' then
        perform private.croc_demo_ready_close(t.id, 'SWITCHED_OFF', 'The automation was switched off before this change was acted on.');
        n_done := n_done + 1;
        continue;
      end if;
      select * into k from public.crocodial_crm_lead_links
       where connection_id = p_connection and external_lead_id = t.external_lead_id and status = 'LINKED' and customer_id is not null;
      if k.id is null then
        if t.observed_at < now() - interval '3 days' then
          perform private.croc_demo_ready_close(t.id, 'NO_CRM_LEAD', 'No CRM lead was linked to this Crocodial lead within 3 days (is lead import on for its department?).');
          n_done := n_done + 1;
        else
          update public.crocodial_status_transitions set attempts = attempts + 1, next_attempt_at = now() + interval '15 minutes' where id = t.id;
          n_waiting := n_waiting + 1;
        end if;
        continue;
      end if;
      select * into l from public.customers where id = k.customer_id;
      if l.id is null or l.lifecycle_stage <> 'LEAD' then
        perform private.croc_demo_ready_close(t.id, 'NOT_A_LEAD', 'The CRM record is past the lead stage.', k.customer_id);
        n_done := n_done + 1;
        continue;
      end if;
      select * into o from public.profiles where id = l.owner_id;
      -- (20270422000100, changed) a Business Associate's own lead: nothing to hand over; it goes on their own Demos board, Demo required
      if o.id is not null and o.status = 'ACTIVE' and o.sales_sub_role = 'BUSINESS_ASSOCIATE' then
        select id, assigned_to into v_existing, v_ba from public.ba_contacts where lead_id = l.id;
        v_ba := coalesce(v_ba, o.id);
        if v_mode = 'PREVIEW' then
          perform private.croc_demo_ready_close(t.id, 'PREVIEW',
            format('Preview: %s''s own lead: would mark Demo required on %s Demos board.', o.full_name,
                   case when v_ba = o.id then 'their' else (select full_name from public.profiles where id = v_ba) || '''s' end), l.id, v_existing, v_ba);
          n_preview := n_preview + 1;
        else
          v_own := private.ba_own_lead_demo_required(l.id);
          perform private.croc_demo_ready_close(t.id, 'OWN_LEAD',
            format('%s''s own lead: %s on %s Demos board.', o.full_name,
                   case when (v_own ->> 'marked')::boolean then 'Demo required' else 'already has an open demo' end,
                   case when (v_own ->> 'ba')::uuid = o.id then 'their' else (select full_name from public.profiles where id = (v_own ->> 'ba')::uuid) || '''s' end),
            l.id, (v_own ->> 'contact')::uuid, (v_own ->> 'ba')::uuid);
          perform private.write_audit('CROCODIAL_DEMO_READY_OWN_LEAD', 'customer', l.id, o.department_id, o.team_id,
            jsonb_build_object('connection', p_connection, 'externalLead', t.external_lead_id, 'status', t.to_status, 'contact', v_own ->> 'contact',
                               'businessAssociate', v_own ->> 'ba', 'newContact', (v_own ->> 'newContact')::boolean, 'marked', (v_own ->> 'marked')::boolean, 'auto', true));
          n_own := n_own + 1;
        end if;
        n_done := n_done + 1;
        continue;
      end if;
      if o.id is null or o.sales_sub_role is distinct from 'TELECALLER' then
        perform private.croc_demo_ready_close(t.id, 'NOT_TELECALLER', 'The CRM lead is owned by neither a Telecaller nor a Business Associate, so it is not acted on automatically.', l.id);
        n_done := n_done + 1;
        continue;
      end if;
      select id, assigned_to into v_existing, v_ba from public.ba_contacts where lead_id = l.id;
      if v_mode = 'PREVIEW' then
        v_ba := coalesce(v_ba, private.ba_pick_for(o.id, true));
        if v_ba is null then
          perform private.croc_demo_ready_close(t.id, 'NO_BA', 'Preview: the department has no Business Associate to give it to.', l.id);
        else
          perform private.croc_demo_ready_close(t.id, 'PREVIEW',
            format('Preview: would %s %s and mark Demo required.', case when v_existing is null then 'hand it to' else 'ask' end,
                   (select full_name from public.profiles where id = v_ba)), l.id, v_existing, v_ba);
          n_preview := n_preview + 1;
        end if;
        n_done := n_done + 1;
        continue;
      end if;
      v_contact := private.ba_sync_lead(l.id, l.lead_temperature, true);
      if v_contact is null then
        perform private.croc_demo_ready_close(t.id, 'NO_BA', 'The department has no Business Associate to give it to.', l.id);
      else
        select assigned_to into v_ba from public.ba_contacts where id = v_contact;
        perform private.croc_demo_ready_close(t.id, 'HANDED_OVER',
          format('%s %s; Demo required.', case when v_existing is null then 'Handed to' else 'Already with' end, (select full_name from public.profiles where id = v_ba)),
          l.id, v_contact, v_ba);
        perform private.write_audit('CROCODIAL_DEMO_READY_HANDOVER', 'customer', l.id, o.department_id, o.team_id,
          jsonb_build_object('connection', p_connection, 'externalLead', t.external_lead_id, 'status', t.to_status, 'contact', v_contact,
                             'businessAssociate', v_ba, 'telecaller', o.id, 'newHandover', v_existing is null, 'auto', true));
        n_handed := n_handed + 1;
      end if;
      n_done := n_done + 1;
    exception when others then
      update public.crocodial_status_transitions
         set outcome = 'FAILED', detail = left('Failed: ' || sqlerrm, 300), processed_at = now(), attempts = attempts + 1 where id = t.id;
      n_failed := n_failed + 1;
    end;
  end loop;
  return jsonb_build_object('processed', n_done, 'handedOver', n_handed, 'ownLead', n_own, 'preview', n_preview, 'waiting', n_waiting, 'failed', n_failed,
                            'mode', coalesce(s.mode, 'OFF'));
end $$;
revoke all on function public.croc_demo_ready_process(uuid, integer) from public, anon, authenticated;
grant execute on function public.croc_demo_ready_process(uuid, integer) to service_role;

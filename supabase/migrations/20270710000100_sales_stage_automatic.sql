-- =============================================================================
-- Sales pipeline: the sales stage follows what happens to the lead (demo, quotation, negotiation).
--
--   a demo is booked                               -> DEMO SCHEDULED
--   a demo is completed                            -> DEMO COMPLETED
--   a quotation is sent (or its web proposal)      -> QUOTATION SENT
--   the client asks for another price or a change  -> NEGOTIATION
--   the booked demo is cancelled / client no-show, and no other demo is coming up: DEMO SCHEDULED is given up again (see 2)
--
-- WHY: until now only lead_stage_set wrote the stage, so Sales had to repeat by hand what the CRM already knew. A completed demo even read as Negotiation:
-- the CRM marks such a lead Ready to buy (20270505000100), and Ready to buy without a chosen stage reads as Negotiation.
--
-- RULES (one function, private.sales_stage_auto):
--   * forward only. A lead that is further on, or that Sales moved further by hand, is never moved back by a demo or a quotation.
--   * only a LEAD or a POTENTIAL customer. A lost lead is reopened by a person, who says why. WON still follows Accounts only.
--   * nothing while the lead is with Accounts for payment confirmation (the same rule as lead_stage_set).
--   * the lead's status moves exactly as it does when Sales picks the stage by hand: these stages need Interested or Ready to buy.
--   * it never stops a booking, a completed demo, a quotation or the client's answer: if the lead cannot be updated, the reason goes to the audit log.
--
-- The change is recorded where every stage change is: lead_stage_history (source AUTO, now with a note that says what moved it), the lead's activities and
-- the audit log. No lead is changed by running this file: it works from the next event on. No table, column, policy or grant is changed.
-- One existing function is replaced: private.tg_customers_stage_history (20270529000100), which now also keeps the note of an automatic change.
--
-- Run after 20270529000100, 20270607000200 and (where the older version was run) 20270709000300. Safe to run twice.
-- Rollback: drop trigger ba_demos_sales_stage_ins, ba_demos_sales_stage_upd on public.ba_demos; drop trigger ba_quotations_sales_stage on public.ba_quotations;
--           drop trigger quotation_negotiations_sales_stage_ins, quotation_negotiations_sales_stage_upd on public.quotation_negotiations.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The history keeps what moved the lead (the rest of the function is unchanged)
-- ---------------------------------------------------------------------------
create or replace function private.tg_customers_stage_history()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_from text;
  v_to text;
  v_role_old text;
  v_role_new text;
  v_source text := coalesce(nullif(current_setting('crm.stage_source', true), ''), 'AUTO');
begin
  if tg_op = 'INSERT' then
    -- a customer that starts as a customer or in onboarding (an import) was never a lead: nothing to record
    if new.lifecycle_stage not in ('LEAD', 'POTENTIAL', 'LOST') then return null; end if;
    select p.role::text into v_role_new from public.profiles p where p.id = new.owner_id;
    v_to := private.sales_stage_of(new.lifecycle_stage, new.lead_status, new.sales_stage, v_role_new);
    insert into public.lead_stage_history (customer_id, from_stage, to_stage, changed_by, source)
    values (new.id, null, v_to, auth.uid(), 'AUTO');
    return null;
  end if;
  if old.lifecycle_stage not in ('LEAD', 'POTENTIAL', 'LOST') and new.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') then
    return null; -- a customer that was never a lead
  end if;
  select p.role::text into v_role_old from public.profiles p where p.id = old.owner_id;
  v_role_new := v_role_old;
  if new.owner_id is distinct from old.owner_id then
    select p.role::text into v_role_new from public.profiles p where p.id = new.owner_id;
  end if;
  v_from := private.sales_stage_of(old.lifecycle_stage, old.lead_status, old.sales_stage, v_role_old);
  v_to := private.sales_stage_of(new.lifecycle_stage, new.lead_status, new.sales_stage, v_role_new);
  if v_from is distinct from v_to then
    insert into public.lead_stage_history (customer_id, from_stage, to_stage, changed_by, reason_code, note, source)
    values (new.id, v_from, v_to, auth.uid(),
            case when v_source = 'SALES' then nullif(current_setting('crm.stage_reason_code', true), '') end,
            nullif(current_setting(case when v_source = 'SALES' then 'crm.stage_note' else 'crm.stage_auto_note' end, true), ''),
            v_source);
  end if;
  return null;
end $$;
revoke all on function private.tg_customers_stage_history() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The one place that moves a lead by itself
--    p_stage = the stage the event stands for; null = the demo that was coming up is off. Then DEMO SCHEDULED is no longer true: the lead reads as Demo
--    completed if it had one before, else as its status says (Interested; Negotiation for Ready to buy and for a potential customer).
-- ---------------------------------------------------------------------------
create or replace function private.sales_stage_auto(p_lead uuid, p_stage text, p_why text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order constant text[] := array['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION'];
  c public.customers;
  v_role text;
  v_current text;
  v_new text := p_stage;
  v_status text;
  v_to text;
begin
  if p_lead is null then return; end if;
  select * into c from public.customers where id = p_lead for update;
  if c.id is null or c.lifecycle_stage not in ('LEAD', 'POTENTIAL') or c.payment_workflow is not distinct from 'PENDING_PAYMENT_CONFIRMATION' then return; end if;
  select p.role::text into v_role from public.profiles p where p.id = c.owner_id;
  v_current := private.sales_stage_of(c.lifecycle_stage, c.lead_status, c.sales_stage, v_role);
  v_status := c.lead_status;
  if p_stage is null then
    if v_current <> 'DEMO_SCHEDULED'
       or exists (select 1 from public.ba_demos d join public.ba_contacts k on k.id = d.contact_id where k.lead_id = c.id and d.status in ('SCHEDULED', 'RESCHEDULED')) then
      return;
    end if;
    if exists (select 1 from public.ba_demos d join public.ba_contacts k on k.id = d.contact_id where k.lead_id = c.id and d.status = 'COMPLETED') then
      v_new := 'DEMO_COMPLETED';
    end if;
  else
    if array_position(v_order, p_stage) <= array_position(v_order, v_current) then return; end if;
    if c.lifecycle_stage = 'LEAD' and c.lead_status not in ('INTERESTED', 'READY_TO_BUY') then v_status := 'INTERESTED'; end if;
  end if;
  v_to := private.sales_stage_of(c.lifecycle_stage, v_status, v_new, v_role);

  perform set_config('crm.stage_auto_note', coalesce(p_why, ''), true);
  update public.customers set sales_stage = v_new, lead_status = v_status where id = c.id;
  perform set_config('crm.stage_auto_note', '', true);
  -- not an edit by a person: the Crocodial sync, which leaves alone what somebody edited in the CRM, still applies its next change (as private.lead_progress does)
  update public.crocodial_crm_lead_links k set last_applied_at = (select x.updated_at from public.customers x where x.id = c.id)
   where k.customer_id = c.id and k.last_applied_at is not null and c.updated_at <= k.last_applied_at + interval '2 seconds';
  if v_to is distinct from v_current then
    perform private.log_customer_activity(c.id, 'STAGE_CHANGED',
      format('Stage: %s to %s · %s', initcap(replace(lower(v_current), '_', ' ')), initcap(replace(lower(v_to), '_', ' ')), p_why));
    perform private.write_audit('LEAD_STAGE_CHANGED', 'customer', c.id, c.department_id, c.team_id,
      jsonb_build_object('from', v_current, 'to', v_to, 'automatic', true, 'why', p_why));
  end if;
exception when others then
  -- the demo, the quotation or the client's answer is saved whatever happens here
  insert into public.audit_logs (action, entity_type, entity_id, metadata)
  values ('LEAD_STAGE_AUTO_FAILED', 'customer', p_lead, jsonb_build_object('stage', p_stage, 'error', left(sqlerrm, 300)));
end $$;
revoke all on function private.sales_stage_auto(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The events
-- ---------------------------------------------------------------------------
-- The demo triggers must run before ba_demos_status_sync, which marks the lead of a completed demo Ready to buy (read as Negotiation when no stage is chosen,
-- and forward only would then keep it there). PostgreSQL runs triggers of the same kind in the order of their names: "sales_stage" comes before "status_sync".
create or replace function private.tg_ba_demos_sales_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_lead uuid;
begin
  select k.lead_id into v_lead from public.ba_contacts k where k.id = new.contact_id;
  if new.status in ('SCHEDULED', 'RESCHEDULED') then
    perform private.sales_stage_auto(v_lead, 'DEMO_SCHEDULED', 'Demo booked');
  elsif new.status = 'COMPLETED' then
    perform private.sales_stage_auto(v_lead, 'DEMO_COMPLETED', 'Demo completed');
  elsif tg_op = 'UPDATE' then
    perform private.sales_stage_auto(v_lead, null, case when new.no_show = 'CLIENT' then 'The client did not join the demo' else 'Demo cancelled' end);
  end if;
  return null;
end $$;
revoke all on function private.tg_ba_demos_sales_stage() from public, anon, authenticated;

drop trigger if exists ba_demos_sales_stage_ins on public.ba_demos;
create trigger ba_demos_sales_stage_ins after insert on public.ba_demos
  for each row execute function private.tg_ba_demos_sales_stage();
drop trigger if exists ba_demos_sales_stage_upd on public.ba_demos;
create trigger ba_demos_sales_stage_upd after update of status on public.ba_demos
  for each row when (old.status is distinct from new.status) execute function private.tg_ba_demos_sales_stage();

create or replace function private.tg_quotations_sales_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.sales_stage_auto(
    coalesce(new.customer_id, (select k.lead_id from public.ba_contacts k where k.id = new.contact_id)),
    'QUOTATION_SENT', format('Quotation %s sent', new.quotation_no));
  return null;
end $$;
revoke all on function private.tg_quotations_sales_stage() from public, anon, authenticated;

drop trigger if exists ba_quotations_sales_stage on public.ba_quotations;
create trigger ba_quotations_sales_stage after update of status on public.ba_quotations
  for each row when (new.status = 'SENT' and old.status is distinct from 'SENT') execute function private.tg_quotations_sales_stage();

create or replace function private.tg_negotiations_sales_stage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.sales_stage_auto(
    (select coalesce(p.customer_id, k.lead_id) from public.quotation_proposals p left join public.ba_contacts k on k.id = p.contact_id where p.id = new.proposal_id),
    'NEGOTIATION', format('The client asked for a change to quotation %s', new.quotation_no));
  return null;
end $$;
revoke all on function private.tg_negotiations_sales_stage() from public, anon, authenticated;

drop trigger if exists quotation_negotiations_sales_stage_ins on public.quotation_negotiations;
create trigger quotation_negotiations_sales_stage_ins after insert on public.quotation_negotiations
  for each row when (new.status = 'NEW_REQUEST') execute function private.tg_negotiations_sales_stage();
drop trigger if exists quotation_negotiations_sales_stage_upd on public.quotation_negotiations;
create trigger quotation_negotiations_sales_stage_upd after update of status on public.quotation_negotiations
  for each row when (new.status = 'NEW_REQUEST' and old.status is distinct from 'NEW_REQUEST') execute function private.tg_negotiations_sales_stage();

notify pgrst, 'reload schema';

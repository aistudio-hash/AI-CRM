-- =============================================================================
-- A lead's call status and lead status follow what actually happened (owner, 15 Dec 2026). Until now only a person editing the lead set
-- them, so every Crocodial lead stayed "Pending" / "New" after calls and demos.
--
-- Rules (values only move forward; Not Interested, Follow-up Required, Completed and Hot / Mediocre / Cold stay for people to set):
--  * a connected Crocodial call on a linked lead: call status Pending -> Contacted, lead status New -> Contacted
--  * a demo asked for or booked (the contact's demo status Demo Required ... Rescheduled): call status -> Interested, lead status -> Interested
--  * a demo completed (demo status Demo Done): call status -> Interested, lead status -> Ready to buy (the lifecycle is not changed)
-- Writing lead_status lets customers_lead_tag_sync (20270305000100) give the lead the seed tag of that stage, so the tag follows too.
-- Only leads still at the LEAD stage change. An update that fails (for example a lead whose owner left the team) is skipped, so a Crocodial
-- sync or a demo booking never fails because of it. Lead automations are suppressed for these writes (app.suppress_lead_automations).
-- So that this system write does not count as "edited in the CRM after the last Crocodial status" (croc_reconcile_one skips Crocodial
-- statuses then), the lead's Crocodial link is marked applied when no real CRM edit was pending.
-- A one-time correction applies the same rules to existing leads, without a timeline note on each Business Associate contact.
-- Additive and safe to run twice; pasteable as one script in the SQL editor. Nothing is deleted.
--
-- Rollback:
--   drop trigger if exists crocodial_ext_calls_lead_progress_ins on public.crocodial_ext_calls;
--   drop trigger if exists crocodial_ext_calls_lead_progress_upd on public.crocodial_ext_calls;
--   drop trigger if exists ba_contacts_lead_progress on public.ba_contacts;
--   drop function if exists private.tg_croc_call_lead_progress(); drop function if exists private.tg_ba_contact_lead_progress();
--   drop function if exists private.lead_progress(uuid, text, text);
--   and re-run private.tg_customer_ba_touch() of 20270419000100 (the backfill switch below is harmless if left).
-- =============================================================================

create or replace function private.lead_progress(p_customer uuid, p_call text, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.customers;
  v_calls constant text[] := array['PENDING', 'CONTACTED', 'INTERESTED'];
  v_stages constant text[] := array['NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY'];
  v_call text;
  v_status text;
  v_suppress text := coalesce(current_setting('app.suppress_lead_automations', true), '');
begin
  select * into c from public.customers where id = p_customer;
  if c.id is null or c.lifecycle_stage <> 'LEAD' then return; end if;
  v_call := c.call_status;
  if p_call is not null and coalesce(c.call_status, 'PENDING') = any (v_calls)
     and array_position(v_calls, p_call) > array_position(v_calls, coalesce(c.call_status, 'PENDING')) then
    v_call := p_call;
  end if;
  v_status := c.lead_status;
  if p_status is not null and array_position(v_stages, p_status) > coalesce(array_position(v_stages, c.lead_status), 0) then
    v_status := p_status;
  end if;
  if v_call is not distinct from c.call_status and v_status is not distinct from c.lead_status then return; end if;
  perform set_config('app.suppress_lead_automations', 'on', true);
  begin
    update public.customers set call_status = v_call, lead_status = v_status where id = c.id;
    update public.crocodial_crm_lead_links k set last_applied_at = (select x.updated_at from public.customers x where x.id = c.id)
     where k.customer_id = c.id and k.last_applied_at is not null and c.updated_at <= k.last_applied_at + interval '2 seconds';
  exception when others then
    null; -- never block a call sync or a demo booking over a lead that cannot be updated
  end;
  perform set_config('app.suppress_lead_automations', v_suppress, true);
end $$;
revoke all on function private.lead_progress(uuid, text, text) from public, anon, authenticated;

-- a connected Crocodial call on a linked lead
create or replace function private.tg_croc_call_lead_progress()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select k.customer_id from public.crocodial_crm_lead_links k
            where k.connection_id = new.connection_id and k.external_lead_id = new.lead_ext and k.status = 'LINKED' and k.customer_id is not null loop
    perform private.lead_progress(r.customer_id, 'CONTACTED', 'CONTACTED');
  end loop;
  return null;
end $$;
revoke all on function private.tg_croc_call_lead_progress() from public, anon, authenticated;
drop trigger if exists crocodial_ext_calls_lead_progress_ins on public.crocodial_ext_calls;
create trigger crocodial_ext_calls_lead_progress_ins after insert on public.crocodial_ext_calls
  for each row when (new.connected and new.lead_ext is not null) execute function private.tg_croc_call_lead_progress();
drop trigger if exists crocodial_ext_calls_lead_progress_upd on public.crocodial_ext_calls;
create trigger crocodial_ext_calls_lead_progress_upd after update of connected, lead_ext on public.crocodial_ext_calls
  for each row when (new.connected and new.lead_ext is not null and (old.connected is distinct from new.connected or old.lead_ext is distinct from new.lead_ext))
  execute function private.tg_croc_call_lead_progress();

-- the contact's demo status (kept equal to its demos by the ba_demos trigger of 20270327000100)
create or replace function private.tg_ba_contact_lead_progress()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.demo_status = 'DEMO_COMPLETED' then
    perform private.lead_progress(new.lead_id, 'INTERESTED', 'READY_TO_BUY');
  elsif new.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED') then
    perform private.lead_progress(new.lead_id, 'INTERESTED', 'INTERESTED');
  end if;
  return null;
end $$;
revoke all on function private.tg_ba_contact_lead_progress() from public, anon, authenticated;
drop trigger if exists ba_contacts_lead_progress on public.ba_contacts;
create trigger ba_contacts_lead_progress after insert or update of demo_status on public.ba_contacts
  for each row when (new.demo_status is not null) execute function private.tg_ba_contact_lead_progress();

-- 20270419000100's timeline note on the Business Associate contact, unchanged except: no note during the one-time correction below
create or replace function private.tg_customer_ba_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_parts text[] := '{}';
  c public.ba_contacts;
begin
  select * into c from public.ba_contacts where lead_id = new.id;
  if c.id is null then return null; end if;
  if coalesce(current_setting('app.lead_progress_backfill', true), '') = 'on' then return null; end if;
  if old.lead_temperature is distinct from new.lead_temperature then
    v_parts := v_parts || format('lead status %s → %s', coalesce(private.ba_qualification_label(old.lead_temperature), 'not set'), coalesce(private.ba_qualification_label(new.lead_temperature), 'not set'));
  end if;
  if old.call_status is distinct from new.call_status then
    v_parts := v_parts || format('call status %s', coalesce(initcap(replace(lower(new.call_status), '_', ' ')), 'cleared'));
  end if;
  if old.next_follow_up_at is distinct from new.next_follow_up_at then
    v_parts := v_parts || format('follow-up %s', coalesce(to_char(new.next_follow_up_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM'), 'cleared'));
  end if;
  update public.ba_contacts set updated_at = now() where id = c.id;
  if cardinality(v_parts) > 0 then
    insert into public.ba_contact_events (contact_id, kind, note, actor_id)
    values (c.id, 'NOTE', left(format('Lead updated by %s: %s.', coalesce((select full_name from public.profiles where id = private.my_id()), 'the system'), array_to_string(v_parts, ', ')), 2000), private.my_id());
  end if;
  return null;
end $$;
revoke all on function private.tg_customer_ba_touch() from public, anon, authenticated;

-- one-time correction of existing leads (same rules; running it again changes nothing)
do $$
declare
  r record;
begin
  perform set_config('app.lead_progress_backfill', 'on', true);
  for r in select distinct k.customer_id from public.crocodial_ext_calls x
             join public.crocodial_crm_lead_links k on k.connection_id = x.connection_id and k.external_lead_id = x.lead_ext
            where x.connected and k.status = 'LINKED' and k.customer_id is not null loop
    perform private.lead_progress(r.customer_id, 'CONTACTED', 'CONTACTED');
  end loop;
  for r in select c.lead_id, c.demo_status from public.ba_contacts c
            where c.demo_status in ('DEMO_REQUIRED', 'DEMO_PENDING', 'DEMO_PROPOSED', 'DEMO_SCHEDULED', 'DEMO_CONFIRMED', 'DEMO_RESCHEDULED', 'DEMO_COMPLETED') loop
    perform private.lead_progress(r.lead_id, 'INTERESTED', case when r.demo_status = 'DEMO_COMPLETED' then 'READY_TO_BUY' else 'INTERESTED' end);
  end loop;
  perform set_config('app.lead_progress_backfill', '', true);
end $$;

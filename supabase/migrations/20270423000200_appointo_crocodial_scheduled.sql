-- =============================================================================
-- Appointo V1: a Crocodial "Scheduled" disposition books the demo automatically
-- (docs/superpowers/specs/2026-12-08-appointo-design.md §"Crocodial Scheduled disposition"; plan T12).
--
-- Extends the Crocodial Demo Ready hand-over of 20270413000100; no new integration, table of appointments or booking API:
--  * crocodial_demo_ready_settings.schedule_statuses: the Crocodial statuses (dispositions) that mean "Scheduled". They follow the account's
--    existing Off / Preview / On switch. A status cannot mean both Demo Ready and Scheduled.
--  * crocodial_status_transitions.kind: DEMO_READY (as before) or SCHEDULED, recorded by the same trigger, under the same rules (only a real
--    change into the status; the backlog only when Crocodial changed it after the switch-on).
--  * croc_schedule_prepare (service role, run by the sync after the reconciliation and the Demo Ready step): reads the details Crocodial
--    holds (the time of the lead's open follow-up, else its next follow-up; the product from its products field, else the CRM lead's only
--    product; the language and time zone of the CRM lead). Missing details: PENDING_SCHEDULING_DETAILS (outcome PENDING_DETAILS) and the
--    Telecaller is told what is missing. A time is never invented.
--  * croc_schedule_book (service role; the server passes the candidates' Google busy times): books through the existing public.demo_book
--    AS the Telecaller who owns the lead (the hybrid allocation, eligibility, language, workload, buffers and department rules all apply),
--    with the idempotency key croc-sched-<transition>: a repeated sync or a retry never books twice. A time that is not free: no booking;
--    SLOT_UNAVAILABLE with the next free times. Nobody speaks the language: PENDING_DETAILS (the Telecaller confirms they interpret).
--  * croc_schedule_requests_mine: the Telecaller's open requests (pending details, time not free), to complete in Appointo.
--  * The disposition itself reaches the CRM lead as before: the status mapping onto lead tags in croc_reconcile (20270306000100).
--
-- Crocodial sends no webhooks (docs/CROCODIAL_INTEGRATION.md): this runs on the periodic sync, never instantly. Safe to run twice;
-- additive; nothing is deleted. With no Scheduled statuses set, nothing changes.
-- Runs after 20270422000100_demo_ready_ba_own_lead.sql (checked below): croc_demo_ready_process here keeps that migration's OWN_LEAD step
-- and the outcome check keeps OWN_LEAD. Do not run 20270422000100 again after this one: it would drop the Scheduled filter and outcomes.
-- Rollback: re-run tg_croc_demo_ready_seen and croc_demo_ready_get of 20270413000100 and croc_demo_ready_process of 20270422000100; drop
-- the functions created here; the new columns can stay.
-- =============================================================================

-- Prerequisites: stop here, before anything changes, if a migration this one builds on has not been run on this database.
do $$
declare v_missing text[] := '{}';
begin
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'croc_require_manager') then v_missing := v_missing || '20270307000100_crocodial_ceo_connections.sql'::text; end if;
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'croc_demo_ready_close') then v_missing := v_missing || '20270413000100_crocodial_demo_ready_handover.sql'::text; end if;
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'ba_own_lead_demo_required') then v_missing := v_missing || '20270422000100_demo_ready_ba_own_lead.sql'::text; end if;
  if not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace where s.nspname = 'private' and p.proname = 'demo_presenter_of') then v_missing := v_missing || '20270423000100_appointo_hybrid_allocation.sql'::text; end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Appointo Crocodial Scheduled (20270423000200) needs these migrations to be run first (in this order): %', array_to_string(v_missing, ', ');
  end if;
end $$;

alter table public.crocodial_demo_ready_settings add column if not exists schedule_statuses text[] not null default '{}';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'crocodial_demo_ready_settings_schedule_statuses_check') then
    alter table public.crocodial_demo_ready_settings add constraint crocodial_demo_ready_settings_schedule_statuses_check check (cardinality(schedule_statuses) <= 20);
  end if;
end $$;

alter table public.crocodial_status_transitions add column if not exists kind text not null default 'DEMO_READY';
alter table public.crocodial_status_transitions add column if not exists details jsonb;
alter table public.crocodial_status_transitions add column if not exists alternatives jsonb;
alter table public.crocodial_status_transitions add column if not exists demo_id uuid references public.ba_demos (id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'crocodial_status_transitions_kind_check') then
    alter table public.crocodial_status_transitions add constraint crocodial_status_transitions_kind_check check (kind in ('DEMO_READY', 'SCHEDULED'));
  end if;
end $$;
alter table public.crocodial_status_transitions drop constraint if exists crocodial_status_transitions_outcome_check;
alter table public.crocodial_status_transitions add constraint crocodial_status_transitions_outcome_check
  check (outcome in ('PENDING', 'PREVIEW', 'HANDED_OVER', 'OWN_LEAD', 'NO_BA', 'NOT_TELECALLER', 'NOT_A_LEAD', 'NO_CRM_LEAD', 'SWITCHED_OFF', 'FAILED',
                     'BOOKED', 'PENDING_DETAILS', 'SLOT_UNAVAILABLE', 'ALREADY_BOOKED'));
-- the work queue of the Scheduled step, and a Telecaller's open requests
create index if not exists crocodial_status_transitions_sched_waiting on public.crocodial_status_transitions (connection_id, next_attempt_at)
  where kind = 'SCHEDULED' and outcome in ('PENDING', 'PENDING_DETAILS');
create index if not exists crocodial_status_transitions_sched_open on public.crocodial_status_transitions (customer_id, id desc)
  where kind = 'SCHEDULED' and outcome in ('PENDING_DETAILS', 'SLOT_UNAVAILABLE');

-- ---------------------------------------------------------------------------
-- 1. Recording: the trigger of 20270413000100 also records changes into a Scheduled status (kind SCHEDULED). Otherwise as 20270413000100.
-- ---------------------------------------------------------------------------
create or replace function private.tg_croc_demo_ready_seen()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
  v_st text;
  v_kind text;
  v_set text[];
begin
  if new.status is null or btrim(new.status) = '' then return null; end if;
  select * into s from public.crocodial_demo_ready_settings where connection_id = new.connection_id;
  if s.connection_id is null or s.mode = 'OFF' then return null; end if;
  v_st := lower(btrim(new.status));
  if v_st = any (coalesce(s.schedule_statuses, '{}')) then v_kind := 'SCHEDULED'; v_set := s.schedule_statuses;
  elsif v_st = any (s.statuses) then v_kind := 'DEMO_READY'; v_set := s.statuses;
  else return null;
  end if;
  if tg_op = 'UPDATE' then
    -- a letter-case change, or a move between two statuses of the same kind, is not a new change
    if old.status is not null and lower(btrim(old.status)) = any (v_set) then return null; end if;
  elsif new.external_updated_at is null or s.activated_at is null or new.external_updated_at < s.activated_at then
    return null;
  end if;
  insert into public.crocodial_status_transitions (connection_id, external_lead_id, from_status, to_status, mode, kind)
  values (new.connection_id, new.external_id, case when tg_op = 'UPDATE' then left(old.status, 200) end, left(new.status, 200), s.mode, v_kind);
  return null;
end $$;
revoke all on function private.tg_croc_demo_ready_seen() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The Demo Ready step acts only on DEMO_READY changes (the Scheduled ones are the booking step's). Otherwise as 20270422000100
--    (a Business Associate's own lead, OWN_LEAD), which this copies: only the line marked 20270423000200 differs.
-- ---------------------------------------------------------------------------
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
     where connection_id = p_connection and outcome = 'PENDING' and next_attempt_at <= now() and kind = 'DEMO_READY'  -- (20270423000200) the Scheduled ones are the booking step's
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

-- ---------------------------------------------------------------------------
-- 3. What Crocodial and the CRM hold for the appointment. Never invents a value: a missing one is listed in "missing".
-- ---------------------------------------------------------------------------
create or replace function private.croc_schedule_details(p_connection uuid, p_ext bigint, p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  e public.crocodial_ext_leads;
  l public.customers;
  v_start timestamptz;
  v_from text;
  v_tokens text[];
  v_codes text[];
  v_svc text;
  v_lang text;
  v_tz text;
  v_missing text[] := '{}';
begin
  select * into e from public.crocodial_ext_leads where connection_id = p_connection and external_id = p_ext;
  select * into l from public.customers where id = p_lead;
  -- the time: the lead's open follow-up still ahead (the latest one written), else Crocodial's next follow-up of the lead
  select f.scheduled_at into v_start from public.crocodial_ext_followups f
   where f.connection_id = p_connection and f.lead_ext = p_ext and coalesce(f.done, false) = false and f.missing_since is null and f.scheduled_at > now()
   order by f.external_created_at desc nulls last, f.scheduled_at limit 1;
  v_from := case when v_start is not null then 'FOLLOW_UP' end;
  if v_start is null and e.next_followup_at > now() then v_start := e.next_followup_at; v_from := 'NEXT_FOLLOW_UP'; end if;
  if v_start is null then v_missing := v_missing || 'TIME'::text; end if;
  -- the product: Crocodial's products field (or a "product" custom field), matched to one active CRM product by code or name
  v_tokens := array(select lower(btrim(x)) from unnest(regexp_split_to_array(coalesce(e.products, '') || ',' || coalesce(e.custom_fields ->> 'product', ''), '\s*[,;/|]\s*')) x
                     where btrim(x) <> '');
  v_codes := array(select distinct s.code from public.crm_services s where s.is_active and (lower(s.code) = any (v_tokens) or lower(s.name) = any (v_tokens)));
  if cardinality(v_codes) = 1 then v_svc := v_codes[1];
  elsif cardinality(v_codes) = 0 then
    -- else the CRM lead's own product, when it has exactly one
    v_codes := array(select s.service_code from public.customer_services s join public.crm_services c on c.code = s.service_code and c.is_active where s.customer_id = p_lead);
    if cardinality(v_codes) = 1 then v_svc := v_codes[1]; end if;
  end if;
  if v_svc is null then v_missing := v_missing || 'PRODUCT'::text; end if;
  -- the language and time zone: the CRM lead's (set when a demo was booked or by the Telecaller), else a "language" custom field
  v_lang := coalesce(l.language, case when lower(btrim(e.custom_fields ->> 'language')) ~ '^[a-z]{2}$' then lower(btrim(e.custom_fields ->> 'language')) end);
  v_tz := coalesce(l.timezone, (select c.timezone from public.crocodial_connections c where c.id = p_connection), 'Asia/Kolkata');
  return jsonb_build_object('startsAt', v_start, 'timeFrom', v_from, 'serviceCode', v_svc, 'products', left(e.products, 200), 'language', v_lang,
                            'timezone', v_tz, 'missing', to_jsonb(v_missing));
end $$;
revoke all on function private.croc_schedule_details(uuid, bigint, uuid) from public, anon, authenticated;

create or replace function private.croc_schedule_missing_text(p_missing jsonb)
returns text language sql immutable set search_path = '' as $$
  select string_agg(case m.v when 'TIME' then 'the appointment date and time (set the follow-up in Crocodial or book it in Appointo)'
                           when 'PRODUCT' then 'the product to demo' when 'INTERPRETER' then 'who interprets (nobody speaks the client''s language)'
                           else lower(m.v) end, '; ')
    from jsonb_array_elements_text(coalesce(p_missing, '[]'::jsonb)) as m(v)
$$;
revoke all on function private.croc_schedule_missing_text(jsonb) from public, anon, authenticated;

-- the lead's demo that is still coming up, if any
create or replace function private.croc_schedule_upcoming(p_lead uuid)
returns public.ba_demos language sql stable security definer set search_path = '' as $$
  select d.* from public.ba_demos d join public.ba_contacts k on k.id = d.contact_id
   where k.lead_id = p_lead and d.status in ('SCHEDULED', 'RESCHEDULED') and d.ends_at > now() order by d.starts_at limit 1
$$;
revoke all on function private.croc_schedule_upcoming(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Prepare (service role): settle what can be settled without the calendars, return the requests ready to book with their candidates
-- ---------------------------------------------------------------------------
create or replace function public.croc_schedule_prepare(p_connection uuid, p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
  t public.crocodial_status_transitions;
  k public.crocodial_crm_lead_links;
  l public.customers;
  o public.profiles;
  up public.ba_demos;
  v_mode text;
  v_det jsonb;
  v_dur integer;
  v_buf integer;
  v_ready jsonb := '[]'::jsonb;
  n_done integer := 0;
  n_waiting integer := 0;
  n_details integer := 0;
  n_preview integer := 0;
  n_failed integer := 0;
begin
  select * into s from public.crocodial_demo_ready_settings where connection_id = p_connection;
  for t in
    select * from public.crocodial_status_transitions
     where connection_id = p_connection and kind = 'SCHEDULED' and outcome in ('PENDING', 'PENDING_DETAILS') and next_attempt_at <= now()
     order by id limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update skip locked
  loop
    begin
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
      if o.id is null or o.status <> 'ACTIVE' or o.sales_sub_role is distinct from 'TELECALLER' then
        perform private.croc_demo_ready_close(t.id, 'NOT_TELECALLER', 'The CRM lead is not owned by an active Telecaller, so the demo is not booked automatically.', l.id);
        n_done := n_done + 1;
        continue;
      end if;
      -- one demo at a time per lead: one already coming up (booked by hand, or by an earlier change) is the appointment
      up := private.croc_schedule_upcoming(l.id);
      if up.id is not null then
        update public.crocodial_status_transitions
           set outcome = 'ALREADY_BOOKED', detail = 'The lead already has a demo coming up; nothing more was booked.', customer_id = l.id,
               contact_id = up.contact_id, business_associate = up.assigned_to, demo_id = up.id, processed_at = now(), attempts = attempts + 1
         where id = t.id;
        n_done := n_done + 1;
        continue;
      end if;
      v_det := private.croc_schedule_details(p_connection, t.external_lead_id, l.id);
      if v_mode = 'PREVIEW' then
        update public.crocodial_status_transitions
           set outcome = 'PREVIEW', details = v_det, customer_id = l.id, processed_at = now(), attempts = attempts + 1,
               detail = left(case when jsonb_array_length(v_det -> 'missing') > 0
                                  then 'Preview: would wait for ' || private.croc_schedule_missing_text(v_det -> 'missing') || '.'
                                  else format('Preview: would book %s at %s.', (select name from public.crm_services where code = v_det ->> 'serviceCode'),
                                              to_char((v_det ->> 'startsAt')::timestamptz at time zone (v_det ->> 'timezone'), 'DD Mon YYYY HH12:MI AM')) end, 300)
         where id = t.id;
        n_preview := n_preview + 1;
        n_done := n_done + 1;
        continue;
      end if;
      if jsonb_array_length(v_det -> 'missing') > 0 then
        -- the Telecaller is told once; the request is looked at again on later syncs (Crocodial may get the follow-up) for 7 days
        if t.outcome = 'PENDING' then
          perform private.notify(o.id, 'DEMO_SCHEDULING_DETAILS', 'A Scheduled lead needs its appointment details',
            left(format('%s: %s. Open Appointo > My appointments to complete the booking.', coalesce(l.company, l.name), private.croc_schedule_missing_text(v_det -> 'missing')), 500),
            'tc_lead', l.id);
        end if;
        update public.crocodial_status_transitions
           set outcome = 'PENDING_DETAILS', details = v_det, customer_id = l.id, attempts = attempts + 1, processed_at = now(),
               detail = left('Pending scheduling details: ' || private.croc_schedule_missing_text(v_det -> 'missing') || '.', 300),
               next_attempt_at = case when t.observed_at < now() - interval '7 days' then 'infinity'::timestamptz else now() + interval '15 minutes' end
         where id = t.id;
        n_details := n_details + 1;
        continue;
      end if;
      select coalesce(x.duration_minutes, 45), coalesce(x.buffer_minutes, 15) into v_dur, v_buf
        from (select 1) one left join public.demo_product_settings x on x.service_code = v_det ->> 'serviceCode';
      update public.crocodial_status_transitions set details = v_det, customer_id = l.id where id = t.id;
      v_ready := v_ready || jsonb_build_object('id', t.id, 'leadId', l.id, 'startsAt', v_det ->> 'startsAt',
        'endsAt', (v_det ->> 'startsAt')::timestamptz + make_interval(mins => v_dur + v_buf),
        'candidates', coalesce((select jsonb_agg(c.ba_id) from private.demo_candidates(l.id, v_det ->> 'serviceCode', v_det ->> 'language') c), '[]'::jsonb));
    exception when others then
      update public.crocodial_status_transitions
         set outcome = 'FAILED', detail = left('Failed: ' || sqlerrm, 300), processed_at = now(), attempts = attempts + 1 where id = t.id;
      n_failed := n_failed + 1;
    end;
  end loop;
  return jsonb_build_object('ready', v_ready, 'processed', n_done, 'waiting', n_waiting, 'pendingDetails', n_details, 'preview', n_preview,
                            'failed', n_failed, 'mode', coalesce(s.mode, 'OFF'));
end $$;
revoke all on function public.croc_schedule_prepare(uuid, integer) from public, anon, authenticated;
grant execute on function public.croc_schedule_prepare(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Book (service role): through public.demo_book, as the Telecaller who owns the lead
-- ---------------------------------------------------------------------------
-- p_busy: the candidates' Google busy times ({ "<ba id>": [{start, end}] }), read by the server; a calendar that cannot be read is busy.
create or replace function public.croc_schedule_book(p_id bigint, p_busy jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
  t public.crocodial_status_transitions;
  k public.crocodial_crm_lead_links;
  l public.customers;
  o public.profiles;
  up public.ba_demos;
  d public.ba_demos;
  v_det jsonb;
  v_res jsonb;
  v_err text;
  v_alt jsonb;
  v_start timestamptz;
  v_prev_claims text := current_setting('request.jwt.claims', true);
  v_prev_sub text := current_setting('request.jwt.claim.sub', true);
begin
  select * into t from public.crocodial_status_transitions where id = p_id for update;
  if t.id is null or t.kind <> 'SCHEDULED' then raise exception 'NOT_FOUND: Request not found.' using errcode = 'P0001'; end if;
  -- settled already (a retry, a second sync): its result, never a second booking
  if t.outcome not in ('PENDING', 'PENDING_DETAILS') then
    return jsonb_build_object('id', t.id, 'outcome', t.outcome, 'demoId', t.demo_id, 'repeated', true);
  end if;
  select * into s from public.crocodial_demo_ready_settings where connection_id = t.connection_id;
  if s.connection_id is null or s.mode <> 'ON' or t.mode <> 'ON' then
    return jsonb_build_object('id', t.id, 'outcome', t.outcome, 'skipped', 'The automation is not On.');
  end if;
  select * into k from public.crocodial_crm_lead_links
   where connection_id = t.connection_id and external_lead_id = t.external_lead_id and status = 'LINKED' and customer_id is not null;
  select * into l from public.customers where id = k.customer_id;
  select * into o from public.profiles where id = l.owner_id;
  if l.id is null or l.lifecycle_stage <> 'LEAD' or o.id is null or o.sales_sub_role is distinct from 'TELECALLER' or o.status <> 'ACTIVE' then
    return jsonb_build_object('id', t.id, 'outcome', t.outcome, 'skipped', 'Prepare it again first.');
  end if;
  up := private.croc_schedule_upcoming(l.id);
  if up.id is not null then
    update public.crocodial_status_transitions
       set outcome = 'ALREADY_BOOKED', detail = 'The lead already has a demo coming up; nothing more was booked.', customer_id = l.id,
           contact_id = up.contact_id, business_associate = up.assigned_to, demo_id = up.id, processed_at = now(), attempts = attempts + 1
     where id = t.id;
    return jsonb_build_object('id', t.id, 'outcome', 'ALREADY_BOOKED', 'demoId', up.id);
  end if;
  v_det := private.croc_schedule_details(t.connection_id, t.external_lead_id, l.id);
  if jsonb_array_length(v_det -> 'missing') > 0 then
    return jsonb_build_object('id', t.id, 'outcome', t.outcome, 'skipped', 'Details are missing.');
  end if;
  v_start := (v_det ->> 'startsAt')::timestamptz;
  begin
    -- the booking is the Telecaller's: demo_book's own checks of the booker, the lead and every allocation rule apply. The claims are
    -- local to this block: an error rolls them back with it.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', o.id, 'role', 'authenticated')::text, true);
    if nullif(v_prev_sub, '') is not null then perform set_config('request.jwt.claim.sub', o.id::text, true); end if;
    v_res := public.demo_book(l.id, v_det ->> 'serviceCode', v_det ->> 'language', v_det ->> 'timezone', v_start, 'croc-sched-' || t.id::text, coalesce(p_busy, '{}'::jsonb),
                              left(format('Booked automatically from Crocodial (status %s).', t.to_status), 1000), false);
    perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
    if nullif(v_prev_sub, '') is not null then perform set_config('request.jwt.claim.sub', v_prev_sub, true); end if;
  exception when others then
    v_err := sqlerrm;
  end;
  if v_err is null then
    select * into d from public.ba_demos where id = (v_res ->> 'id')::uuid;
    update public.crocodial_status_transitions
       set outcome = 'BOOKED', details = v_det, customer_id = l.id, contact_id = d.contact_id, business_associate = d.assigned_to, demo_id = d.id,
           processed_at = now(), attempts = attempts + 1,
           detail = left(format('Booked with %s for %s.', (select full_name from public.profiles where id = d.assigned_to),
                                to_char(d.starts_at at time zone (v_det ->> 'timezone'), 'DD Mon YYYY HH12:MI AM')), 300)
     where id = t.id;
    -- where it came from: this request (demo_id), the audit entry below and the demo's note (demo events are append-only)
    perform private.notify(o.id, 'DEMO_AUTO_BOOKED', 'Demo booked from Crocodial',
      left(format('%s: %s at %s (client time), presented by %s. Nothing more to do in the CRM.', coalesce(l.company, l.name),
                  (select name from public.crm_services where code = d.service_code), to_char(d.starts_at at time zone (v_det ->> 'timezone'), 'DD Mon HH12:MI AM'),
                  (select full_name from public.profiles where id = d.assigned_to)), 500),
      'tc_lead', l.id);
    perform private.write_audit('CROCODIAL_SCHEDULED_BOOKED', 'ba_demo', d.id, o.department_id, o.team_id,
      jsonb_build_object('connection', t.connection_id, 'externalLead', t.external_lead_id, 'status', t.to_status, 'lead', l.id, 'telecaller', o.id,
                         'businessAssociate', d.assigned_to, 'startsAt', d.starts_at, 'transition', t.id, 'auto', true));
    return jsonb_build_object('id', t.id, 'outcome', 'BOOKED', 'demoId', d.id, 'businessAssociate', d.assigned_to, 'repeated', coalesce((v_res ->> 'repeated')::boolean, false));
  end if;
  if v_err ~ 'speaks the client' then
    perform private.notify(o.id, 'DEMO_SCHEDULING_DETAILS', 'A Scheduled lead needs you to interpret',
      left(format('%s: no Business Associate speaks the client''s language. Open Appointo > My appointments and book it, confirming that you will interpret.', coalesce(l.company, l.name)), 500),
      'tc_lead', l.id);
    update public.crocodial_status_transitions
       set outcome = 'PENDING_DETAILS', details = v_det || jsonb_build_object('missing', jsonb_build_array('INTERPRETER')), customer_id = l.id,
           processed_at = now(), attempts = attempts + 1, next_attempt_at = 'infinity',
           detail = 'Pending scheduling details: who interprets (nobody speaks the client''s language).'
     where id = t.id;
    return jsonb_build_object('id', t.id, 'outcome', 'PENDING_DETAILS', 'missing', jsonb_build_array('INTERPRETER'));
  end if;
  if v_err ~ '(just taken|times offered|not available)' then
    -- the time asked for is not free (or too soon / too far): nothing is booked; the next free times around it, as the Telecaller would see them
    begin
      perform set_config('request.jwt.claims', jsonb_build_object('sub', o.id, 'role', 'authenticated')::text, true);
      if nullif(v_prev_sub, '') is not null then perform set_config('request.jwt.claim.sub', o.id::text, true); end if;
      v_alt := coalesce(public.demo_slots(l.id, v_det ->> 'serviceCode', v_det ->> 'language', v_det ->> 'timezone',
                                          greatest((v_start at time zone (v_det ->> 'timezone'))::date, (now() at time zone (v_det ->> 'timezone'))::date),
                                          greatest((v_start at time zone (v_det ->> 'timezone'))::date, (now() at time zone (v_det ->> 'timezone'))::date) + 3,
                                          coalesce(p_busy, '{}'::jsonb), 3) -> 'slots', '[]'::jsonb);
      perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
      if nullif(v_prev_sub, '') is not null then perform set_config('request.jwt.claim.sub', v_prev_sub, true); end if;
    exception when others then
      v_alt := '[]'::jsonb;
    end;
    perform private.notify(o.id, 'DEMO_SCHEDULING_DETAILS', 'The time the client asked for is not free',
      left(format('%s: no eligible Business Associate is free at %s. Nothing was booked. Open Appointo > My appointments to choose %s.', coalesce(l.company, l.name),
                  to_char(v_start at time zone (v_det ->> 'timezone'), 'DD Mon HH12:MI AM'),
                  case when jsonb_array_length(v_alt) > 0 then 'one of the free times offered' else 'another time with the client' end), 500),
      'tc_lead', l.id);
    update public.crocodial_status_transitions
       set outcome = 'SLOT_UNAVAILABLE', details = v_det, alternatives = v_alt, customer_id = l.id, processed_at = now(), attempts = attempts + 1,
           detail = left(format('The time asked for is not free: %s other free time(s) offered.', jsonb_array_length(v_alt)), 300)
     where id = t.id;
    return jsonb_build_object('id', t.id, 'outcome', 'SLOT_UNAVAILABLE', 'alternatives', v_alt);
  end if;
  if v_err ~ 'already has a demo coming up' then
    up := private.croc_schedule_upcoming(l.id);
    update public.crocodial_status_transitions
       set outcome = 'ALREADY_BOOKED', detail = 'The lead already has a demo coming up; nothing more was booked.', customer_id = l.id,
           contact_id = up.contact_id, business_associate = up.assigned_to, demo_id = up.id, processed_at = now(), attempts = attempts + 1
     where id = t.id;
    return jsonb_build_object('id', t.id, 'outcome', 'ALREADY_BOOKED', 'demoId', up.id);
  end if;
  update public.crocodial_status_transitions
     set outcome = 'FAILED', details = v_det, customer_id = l.id, detail = left('Failed: ' || v_err, 300), processed_at = now(), attempts = attempts + 1
   where id = t.id;
  return jsonb_build_object('id', t.id, 'outcome', 'FAILED', 'error', left(v_err, 300));
end $$;
revoke all on function public.croc_schedule_book(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.croc_schedule_book(bigint, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 6. The Telecaller's open requests (their own leads only), to complete in Appointo
-- ---------------------------------------------------------------------------
create or replace function public.croc_schedule_requests_mine()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
begin
  if me is null then raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'leadId', l.id, 'leadName', l.name, 'company', l.company, 'status', t.to_status, 'outcome', t.outcome, 'observedAt', t.observed_at,
      'missing', coalesce(t.details -> 'missing', '[]'::jsonb), 'detail', t.detail, 'requestedAt', t.details ->> 'startsAt',
      'serviceCode', t.details ->> 'serviceCode', 'language', t.details ->> 'language', 'timezone', t.details ->> 'timezone',
      'alternatives', coalesce(t.alternatives, '[]'::jsonb)) order by t.id desc)
    from (select distinct on (x.customer_id) x.* from public.crocodial_status_transitions x
           join public.customers c on c.id = x.customer_id and c.owner_id = me
          where x.kind = 'SCHEDULED' and x.outcome in ('PENDING_DETAILS', 'SLOT_UNAVAILABLE') and x.observed_at > now() - interval '30 days'
          order by x.customer_id, x.id desc) t
    join public.customers l on l.id = t.customer_id
   where l.lifecycle_stage = 'LEAD' and (private.croc_schedule_upcoming(l.id)).id is null), '[]'::jsonb);
end $$;
revoke all on function public.croc_schedule_requests_mine() from public, anon;
grant execute on function public.croc_schedule_requests_mine() to authenticated;

-- ---------------------------------------------------------------------------
-- 7. The account's managers: which statuses mean Scheduled (the same people and audit as Demo Ready); the monitor shows them
-- ---------------------------------------------------------------------------
create or replace function public.croc_demo_ready_schedule_set(p_connection uuid, p_statuses text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  old public.crocodial_demo_ready_settings;
  v_statuses text[];
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Crocodial account not found.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(coalesce(p_statuses, '{}')) x where length(btrim(x)) > 120) then
    raise exception 'VALIDATION_ERROR: A status can be at most 120 characters.' using errcode = 'P0001';
  end if;
  v_statuses := array(select distinct lower(btrim(x)) from unnest(coalesce(p_statuses, '{}')) x where btrim(x) <> '' order by 1);
  if cardinality(v_statuses) > 20 then raise exception 'VALIDATION_ERROR: Choose at most 20 statuses.' using errcode = 'P0001'; end if;
  select * into old from public.crocodial_demo_ready_settings where connection_id = p_connection for update;
  if exists (select 1 from unnest(v_statuses) x where x = any (coalesce(old.statuses, '{}'))) then
    raise exception 'VALIDATION_ERROR: A status cannot mean both Demo Ready and Scheduled.' using errcode = 'P0001';
  end if;
  insert into public.crocodial_demo_ready_settings as x (connection_id, mode, statuses, schedule_statuses, updated_by, updated_at)
  values (p_connection, 'OFF', '{}', v_statuses, private.my_id(), now())
  on conflict (connection_id) do update set schedule_statuses = excluded.schedule_statuses, updated_by = excluded.updated_by, updated_at = now();
  perform private.write_audit('CROCODIAL_SCHEDULED_STATUSES_SET', 'crocodial_connection', p_connection, null, null,
    jsonb_build_object('statuses', to_jsonb(v_statuses), 'before', coalesce(to_jsonb(old.schedule_statuses), '[]'::jsonb)));
  return public.croc_demo_ready_get(p_connection);
end $$;
revoke all on function public.croc_demo_ready_schedule_set(uuid, text[]) from public, anon;
grant execute on function public.croc_demo_ready_schedule_set(uuid, text[]) to authenticated;

-- the monitor also shows the Scheduled statuses and each change's kind. Otherwise as 20270413000100.
create or replace function public.croc_demo_ready_get(p_connection uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Crocodial account not found.' using errcode = 'P0001';
  end if;
  select * into s from public.crocodial_demo_ready_settings where connection_id = p_connection;
  return jsonb_build_object(
    'connectionId', p_connection,
    'mode', coalesce(s.mode, 'OFF'),
    'statuses', coalesce(to_jsonb(s.statuses), '[]'::jsonb),
    'scheduleStatuses', coalesce(to_jsonb(s.schedule_statuses), '[]'::jsonb),
    'activatedAt', s.activated_at,
    'updatedAt', s.updated_at,
    'updatedBy', (select full_name from public.profiles where id = s.updated_by),
    'counts', coalesce((select jsonb_object_agg(x.outcome, x.n) from (
        select outcome, count(*) n from public.crocodial_status_transitions
         where connection_id = p_connection and observed_at > now() - interval '30 days' group by outcome) x), '{}'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'kind', t.kind, 'externalLeadId', t.external_lead_id, 'fromStatus', t.from_status, 'toStatus', t.to_status, 'observedAt', t.observed_at,
        'mode', t.mode, 'outcome', t.outcome, 'detail', t.detail, 'processedAt', t.processed_at, 'leadId', t.customer_id,
        'leadName', coalesce(c.name, e.name),
        'businessAssociate', case when b.id is null then null else jsonb_build_object('id', b.id, 'name', b.full_name) end) order by t.id desc)
      from (select * from public.crocodial_status_transitions where connection_id = p_connection order by id desc limit 50) t
      left join public.customers c on c.id = t.customer_id
      left join public.crocodial_ext_leads e on e.connection_id = t.connection_id and e.external_id = t.external_lead_id
      left join public.profiles b on b.id = t.business_associate), '[]'::jsonb),
    'statusesSeen', coalesce((select jsonb_agg(x.st order by x.st) from (
        select distinct lower(btrim(status)) st from public.crocodial_ext_leads
         where connection_id = p_connection and status is not null and btrim(status) <> '' and length(btrim(status)) <= 120 limit 100) x), '[]'::jsonb));
end $$;
revoke all on function public.croc_demo_ready_get(uuid) from public, anon;
grant execute on function public.croc_demo_ready_get(uuid) to authenticated;

-- =============================================================================
-- Crocodial "Demo Ready" -> Business Associate hand-over, built switched off (project 3 of the dashboard simplification;
-- design docs/superpowers/specs/2026-12-06-crocodial-demo-ready-handover-design.md).
--
--  * crocodial_demo_ready_settings: per Crocodial account, Off (default) / Preview / On, the statuses that mean Demo Ready, the switch-on time.
--  * crocodial_status_transitions: one row per change INTO a Demo Ready status, recorded by a trigger on crocodial_ext_leads (only when the
--    status really changed; a lead first seen already in Demo Ready counts only when Crocodial changed it after the switch-on time).
--  * croc_demo_ready_process (service role, called by the sync after the reconciliation): Preview records what would happen; On hands the
--    Telecaller's lead to a Business Associate with the existing core private.ba_sync_lead (one hand-over per lead, Demo required).
--  * croc_demo_ready_get / croc_demo_ready_set: the account's managers (the MD, a CEO running every department of it), audited.
--
-- Safe to run twice. Nothing is deleted or changed in existing tables; with no settings row an account is Off and nothing happens.
-- =============================================================================

create table if not exists public.crocodial_demo_ready_settings (
  connection_id uuid primary key references public.crocodial_connections (id) on delete cascade,
  mode text not null default 'OFF' check (mode in ('OFF', 'PREVIEW', 'ON')),
  statuses text[] not null default '{}' check (cardinality(statuses) <= 20),
  activated_at timestamptz,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.crocodial_demo_ready_settings enable row level security;
revoke all on public.crocodial_demo_ready_settings from public, anon, authenticated;

create table if not exists public.crocodial_status_transitions (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.crocodial_connections (id) on delete cascade,
  external_lead_id bigint not null,
  from_status text,
  to_status text not null,
  observed_at timestamptz not null default now(),
  mode text not null check (mode in ('PREVIEW', 'ON')),
  outcome text not null default 'PENDING'
    check (outcome in ('PENDING', 'PREVIEW', 'HANDED_OVER', 'NO_BA', 'NOT_TELECALLER', 'NOT_A_LEAD', 'NO_CRM_LEAD', 'SWITCHED_OFF', 'FAILED')),
  customer_id uuid references public.customers (id) on delete set null,
  contact_id uuid references public.ba_contacts (id) on delete set null,
  business_associate uuid references public.profiles (id) on delete set null,
  detail text check (detail is null or length(detail) <= 300),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists crocodial_status_transitions_waiting on public.crocodial_status_transitions (connection_id, next_attempt_at) where outcome = 'PENDING';
create index if not exists crocodial_status_transitions_recent on public.crocodial_status_transitions (connection_id, id desc);
alter table public.crocodial_status_transitions enable row level security;
revoke all on public.crocodial_status_transitions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Recording a change into Demo Ready (the sync writes crocodial_ext_leads; one primary-key lookup per changed status)
-- ---------------------------------------------------------------------------
create or replace function private.tg_croc_demo_ready_seen()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s public.crocodial_demo_ready_settings;
begin
  if new.status is null or btrim(new.status) = '' then return null; end if;
  select * into s from public.crocodial_demo_ready_settings where connection_id = new.connection_id;
  if s.connection_id is null or s.mode = 'OFF' or not (lower(btrim(new.status)) = any (s.statuses)) then return null; end if;
  if tg_op = 'UPDATE' then
    -- a letter-case change, or a move from one Demo Ready status to another, is not a new change
    if old.status is not null and lower(btrim(old.status)) = any (s.statuses) then return null; end if;
  elsif new.external_updated_at is null or s.activated_at is null or new.external_updated_at < s.activated_at then
    -- first seen already in Demo Ready: the backlog, unless Crocodial changed it after the switch-on
    return null;
  end if;
  insert into public.crocodial_status_transitions (connection_id, external_lead_id, from_status, to_status, mode)
  values (new.connection_id, new.external_id, case when tg_op = 'UPDATE' then left(old.status, 200) end, left(new.status, 200), s.mode);
  return null;
end $$;
revoke all on function private.tg_croc_demo_ready_seen() from public, anon, authenticated;

drop trigger if exists crocodial_ext_leads_demo_ready_ins on public.crocodial_ext_leads;
create trigger crocodial_ext_leads_demo_ready_ins after insert on public.crocodial_ext_leads
  for each row execute function private.tg_croc_demo_ready_seen();
drop trigger if exists crocodial_ext_leads_demo_ready_upd on public.crocodial_ext_leads;
create trigger crocodial_ext_leads_demo_ready_upd after update of status on public.crocodial_ext_leads
  for each row when (old.status is distinct from new.status) execute function private.tg_croc_demo_ready_seen();

-- ---------------------------------------------------------------------------
-- 2. Acting on the recorded changes (service role only: the sync calls it after the reconciliation)
-- ---------------------------------------------------------------------------
create or replace function private.croc_demo_ready_close(p_id bigint, p_outcome text, p_detail text, p_customer uuid default null, p_contact uuid default null, p_ba uuid default null)
returns void language sql security definer set search_path = '' as $$
  update public.crocodial_status_transitions
     set outcome = p_outcome, detail = left(p_detail, 300), customer_id = coalesce(p_customer, customer_id), contact_id = p_contact,
         business_associate = p_ba, processed_at = now(), attempts = attempts + 1
   where id = p_id
$$;
revoke all on function private.croc_demo_ready_close(bigint, text, text, uuid, uuid, uuid) from public, anon, authenticated;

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
      if o.id is null or o.sales_sub_role is distinct from 'TELECALLER' then
        perform private.croc_demo_ready_close(t.id, 'NOT_TELECALLER', 'The CRM lead is not owned by a Telecaller, so it is not handed over automatically.', l.id);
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
  return jsonb_build_object('processed', n_done, 'handedOver', n_handed, 'preview', n_preview, 'waiting', n_waiting, 'failed', n_failed,
                            'mode', coalesce(s.mode, 'OFF'));
end $$;
revoke all on function public.croc_demo_ready_process(uuid, integer) from public, anon, authenticated;
grant execute on function public.croc_demo_ready_process(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 3. The account's managers: read the setting and the monitor, change the setting
-- ---------------------------------------------------------------------------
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
    'activatedAt', s.activated_at,
    'updatedAt', s.updated_at,
    'updatedBy', (select full_name from public.profiles where id = s.updated_by),
    'counts', coalesce((select jsonb_object_agg(x.outcome, x.n) from (
        select outcome, count(*) n from public.crocodial_status_transitions
         where connection_id = p_connection and observed_at > now() - interval '30 days' group by outcome) x), '{}'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'externalLeadId', t.external_lead_id, 'fromStatus', t.from_status, 'toStatus', t.to_status, 'observedAt', t.observed_at,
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

create or replace function public.croc_demo_ready_set(p_connection uuid, p_mode text, p_statuses text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  old public.crocodial_demo_ready_settings;
  v_statuses text[];
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Crocodial account not found.' using errcode = 'P0001';
  end if;
  if p_mode is null or p_mode not in ('OFF', 'PREVIEW', 'ON') then
    raise exception 'VALIDATION_ERROR: Choose Off, Preview or On.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(coalesce(p_statuses, '{}')) x where length(btrim(x)) > 120) then
    raise exception 'VALIDATION_ERROR: A status can be at most 120 characters.' using errcode = 'P0001';
  end if;
  v_statuses := array(select distinct lower(btrim(x)) from unnest(coalesce(p_statuses, '{}')) x where btrim(x) <> '' order by 1);
  if cardinality(v_statuses) > 20 then
    raise exception 'VALIDATION_ERROR: Choose at most 20 statuses.' using errcode = 'P0001';
  end if;
  if p_mode <> 'OFF' and cardinality(v_statuses) = 0 then
    raise exception 'VALIDATION_ERROR: Choose at least one Crocodial status that means Demo Ready.' using errcode = 'P0001';
  end if;
  select * into old from public.crocodial_demo_ready_settings where connection_id = p_connection for update;
  insert into public.crocodial_demo_ready_settings as x (connection_id, mode, statuses, activated_at, updated_by, updated_at)
  values (p_connection, p_mode, v_statuses, case when p_mode <> 'OFF' then now() end, private.my_id(), now())
  on conflict (connection_id) do update
    set mode = excluded.mode, statuses = excluded.statuses, updated_by = excluded.updated_by, updated_at = now(),
        -- only changes seen after the switch count: a new switch-on time whenever it is switched to Preview or On
        activated_at = case when excluded.mode <> 'OFF' and x.mode is distinct from excluded.mode then now() else x.activated_at end;
  perform private.write_audit('CROCODIAL_DEMO_READY_SET', 'crocodial_connection', p_connection, null, null,
    jsonb_build_object('mode', p_mode, 'statuses', to_jsonb(v_statuses), 'before', jsonb_build_object('mode', coalesce(old.mode, 'OFF'), 'statuses', coalesce(to_jsonb(old.statuses), '[]'::jsonb))));
  return public.croc_demo_ready_get(p_connection);
end $$;
revoke all on function public.croc_demo_ready_set(uuid, text, text[]) from public, anon;
grant execute on function public.croc_demo_ready_set(uuid, text, text[]) to authenticated;

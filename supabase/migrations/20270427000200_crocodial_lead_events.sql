-- =============================================================================
-- Crocodial: "Lead edited" events start the read of that account's leads at once (instead of waiting for the hourly sync).
-- Run after 20270426000400_croc_lead_demo_required.sql (and every earlier Crocodial migration). Safe to run twice.
--
-- Crocodial's "Post Data" page (Calllog AI CRM -> Post Data -> Leads -> Lead edited) sends a request to a URL we give it whenever someone
-- changes a lead in the dialer app (its status, name, deal value...). The CRM does NOT trust what that request says: it only takes it as
-- "this account changed something" and reads the account's changed leads through the same read-only Datalake API, with the same rules, as
-- the scheduled sync (croc_sync_begin / croc_sync_store / croc_reconcile). A forged or repeated request can therefore change nothing; at most
-- it asks for a read that the coalescing below keeps to one at a time.
--
-- 1. crocodial_webhooks: one link per Admin account. The link carries a random key that only the server sees once (to show it to the person
--    creating it); the database keeps its SHA-256 and the last 4 characters. A new link replaces the old one; "Turn off" removes it.
-- 2. Who manages it: whoever manages the connection (private.croc_require_manager: the Managing Director, or a CEO who runs every department
--    linked to it). Creating and removing are audited.
-- 3. croc_webhook_receive (server only): records the event and says whether to read now. Events are coalesced: a read is started at most
--    every 20 seconds per account and never while one of its lead reads is running; an event that was not followed by a read stays
--    "pending" and croc_webhook_take hands it to the next read (after the current one, or the 5-minute scheduled check).
-- =============================================================================

create table if not exists public.crocodial_webhooks (
  connection_id uuid primary key references public.crocodial_connections (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_last4 text not null check (length(token_last4) = 4),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  pending_since timestamptz,          -- the latest event, until a read of the account's leads that started after it was completed
  last_kicked_at timestamptz,         -- the last time an event (or the scheduled check) started a read
  last_received_at timestamptz,
  received_count bigint not null default 0 check (received_count >= 0),
  last_event text check (last_event is null or length(last_event) <= 60),
  last_lead_ext bigint
);
alter table public.crocodial_webhooks enable row level security;
revoke all on public.crocodial_webhooks from public, anon, authenticated;

-- a read of the account's leads that started after p_since and was read to the end
create or replace function private.croc_leads_read_since(p_connection uuid, p_since timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crocodial_sync_state s
                  where s.connection_id = p_connection and s.resource = 'leads' and s.next_page is null and s.running_since is null
                    and s.run_started_at > p_since and s.last_ok_at >= s.run_started_at)
$$;
revoke all on function private.croc_leads_read_since(uuid, timestamptz) from public, anon, authenticated;

-- a lead read of the account is running now (its 10-minute lease)
create or replace function private.croc_leads_running(p_connection uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crocodial_sync_state s
                  where s.connection_id = p_connection and s.resource = 'leads' and s.running_since > now() - interval '10 minutes')
$$;
revoke all on function private.croc_leads_running(uuid) from public, anon, authenticated;

create or replace function private.croc_webhook_json(p_connection uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('connectionId', p_connection, 'active', w.connection_id is not null, 'last4', w.token_last4, 'createdAt', w.created_at,
           'lastReceivedAt', w.last_received_at, 'receivedCount', coalesce(w.received_count, 0), 'lastEvent', w.last_event,
           'pending', w.pending_since is not null and not private.croc_leads_read_since(p_connection, w.pending_since),
           'syncable', private.croc_connection_syncable(p_connection))
    from (select p_connection as id) x left join public.crocodial_webhooks w on w.connection_id = x.id
$$;
revoke all on function private.croc_webhook_json(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The manager's functions (signed in)
-- ---------------------------------------------------------------------------
create or replace function public.croc_webhook_status(p_connection uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  return private.croc_webhook_json(p_connection);
end $$;
revoke all on function public.croc_webhook_status(uuid) from public, anon;
grant execute on function public.croc_webhook_status(uuid) to authenticated;

-- a new link (replaces the old one at once: the old URL stops working). The server made the key and sends only its hash and last 4.
create or replace function public.croc_webhook_set(p_connection uuid, p_token_hash text, p_last4 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.crocodial_connections;
  v_replaced boolean;
begin
  perform private.croc_require_manager(p_connection);
  select * into c from public.crocodial_connections where id = p_connection for update;
  if c.id is null then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_last4 is null or p_last4 !~ '^[A-Za-z0-9_-]{4}$' then
    raise exception 'VALIDATION_ERROR: The link could not be created.' using errcode = '22023';
  end if;
  if c.md_disabled_at is not null and not coalesce(private.is_super_admin(), false) then
    raise exception 'CONFLICT: Switched off by the Managing Director. Ask the Managing Director to switch it back on.' using errcode = 'P0001';
  end if;
  v_replaced := exists (select 1 from public.crocodial_webhooks where connection_id = p_connection);
  insert into public.crocodial_webhooks (connection_id, token_hash, token_last4, created_by, created_at)
  values (p_connection, p_token_hash, p_last4, auth.uid(), now())
  on conflict (connection_id) do update set token_hash = excluded.token_hash, token_last4 = excluded.token_last4, created_by = excluded.created_by,
    created_at = now(), pending_since = null, last_kicked_at = null, last_received_at = null, received_count = 0, last_event = null, last_lead_ext = null;
  perform private.write_audit('CROCODIAL_WEBHOOK_SET', 'crocodial_connection', p_connection, null, null,
    jsonb_build_object('last4', p_last4, 'replaced', v_replaced));
  return private.croc_webhook_json(p_connection);
end $$;
revoke all on function public.croc_webhook_set(uuid, text, text) from public, anon;
grant execute on function public.croc_webhook_set(uuid, text, text) to authenticated;

create or replace function public.croc_webhook_clear(p_connection uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w public.crocodial_webhooks;
begin
  perform private.croc_require_manager(p_connection);
  if not exists (select 1 from public.crocodial_connections where id = p_connection) then
    raise exception 'NOT_FOUND: Connection not found.' using errcode = 'P0002';
  end if;
  delete from public.crocodial_webhooks where connection_id = p_connection returning * into w;
  if w.connection_id is not null then
    perform private.write_audit('CROCODIAL_WEBHOOK_REMOVED', 'crocodial_connection', p_connection, null, null,
      jsonb_build_object('last4', w.token_last4, 'received', w.received_count));
  end if;
  return private.croc_webhook_json(p_connection);
end $$;
revoke all on function public.croc_webhook_clear(uuid) from public, anon;
grant execute on function public.croc_webhook_clear(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The server's functions (service role)
-- ---------------------------------------------------------------------------
-- An event arrived with a key whose hash is p_token_hash. Unknown key: matched false (nothing is recorded). Otherwise it is recorded and
-- the answer says whether the server should read the account now (kick); the event and the lead id are only shown to the manager.
create or replace function public.croc_webhook_receive(p_token_hash text, p_event text default null, p_lead bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w public.crocodial_webhooks;
  v_kick boolean := false;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('matched', false);
  end if;
  select * into w from public.crocodial_webhooks where token_hash = p_token_hash for update;
  if w.connection_id is null then
    return jsonb_build_object('matched', false);
  end if;
  -- the LATEST event: a read that starts after it covers it and every earlier one (an event that arrives while a read is running is
  -- therefore never lost: that read started before it, so another read follows)
  w.pending_since := now();
  if private.croc_connection_syncable(w.connection_id) and not private.croc_leads_running(w.connection_id)
     and (w.last_kicked_at is null or w.last_kicked_at < now() - interval '20 seconds') then
    v_kick := true;
    w.last_kicked_at := now();
  end if;
  update public.crocodial_webhooks set pending_since = w.pending_since, last_kicked_at = w.last_kicked_at, last_received_at = now(),
         received_count = received_count + 1, last_event = left(nullif(btrim(p_event), ''), 60), last_lead_ext = case when p_lead > 0 then p_lead end
   where connection_id = w.connection_id;
  return jsonb_build_object('matched', true, 'connectionId', w.connection_id, 'kick', v_kick);
end $$;
revoke all on function public.croc_webhook_receive(text, text, bigint) from public, anon, authenticated;
grant execute on function public.croc_webhook_receive(text, text, bigint) to service_role;

-- The accounts with an event still waiting for a read that can start now (one account, or all of them for the scheduled check). Those it
-- returns are marked as started; an event whose read has happened since is cleared; an account that may not be synced is left alone (its
-- events are recorded, and read once it is switched on again).
create or replace function public.croc_webhook_take(p_connection uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w public.crocodial_webhooks;
  v_ids uuid[] := '{}';
begin
  for w in select * from public.crocodial_webhooks
            where pending_since is not null and (p_connection is null or connection_id = p_connection)
            order by pending_since for update skip locked loop
    if private.croc_leads_read_since(w.connection_id, w.pending_since) then
      update public.crocodial_webhooks set pending_since = null where connection_id = w.connection_id;
    elsif private.croc_connection_syncable(w.connection_id) and not private.croc_leads_running(w.connection_id)
          and (p_connection is not null or w.last_kicked_at is null or w.last_kicked_at < now() - interval '20 seconds') then
      update public.crocodial_webhooks set last_kicked_at = now() where connection_id = w.connection_id;
      v_ids := v_ids || w.connection_id;
    end if;
  end loop;
  return to_jsonb(v_ids);
end $$;
revoke all on function public.croc_webhook_take(uuid) from public, anon, authenticated;
grant execute on function public.croc_webhook_take(uuid) to service_role;

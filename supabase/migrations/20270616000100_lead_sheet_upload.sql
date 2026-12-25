-- =============================================================================
-- Upload Leads from Google Sheets (docs/LEAD_SHEET_UPLOAD.md).
--
-- WHY: employees kept their leads in a Google Sheet and had to download it as Excel and upload it again. Now a Sales employee who may upload
-- leads connects their sheet once: the CRM gives them an Apps Script with a secret key, and "Amuwa CRM > Upload All New Leads" in the sheet
-- sends the new rows. The CRM saves them with the SAME function as the Excel upload (public.lead_upload_rows -> public.create_lead), AS the
-- person who connected the sheet, so every rule (who may own the lead, duplicates, services, audit, notifications) is the one that already exists.
-- The Excel / CSV upload is unchanged and stays as the fallback.
--
-- WHAT THIS ADDS (additive; no existing row, table or function is changed except one check constraint widened, see 1):
--   * lead_sheet_connections: one ACTIVE connection per person (the key is kept only as a SHA-256 hash, plus its last 4 characters).
--   * lead_sheet_rows: one row per sheet row ever uploaded (the stable import key the script wrote into the sheet) = the idempotency record:
--     a row that was CREATED is never created again, an upload repeated by a double click, a retry or "upload everything again" returns
--     the same CRM Lead ID.
--   * lead_sheet_runs: every request (who, when, counts) = the sheet upload history and audit trail (with lead_upload_batches, one per request).
--   * lead_sheet_connection_create / _get / _revoke: the person's own connection (authenticated; the same people as the Excel upload).
--   * lead_sheet_apply(key_hash, ...): SERVICE ROLE ONLY. Acts as the connection's owner for this transaction only, then uploads the rows.
--     Authorization is the key's owner: "Assigned Employee E-mail" is only a request to give the lead to someone, allowed by the existing
--     rule private.can_assign_customer_owner; nothing a spreadsheet says is trusted as permission.
-- Run after 20270615000100_job_role_choice.sql. Safe to run twice. Rollback (data is kept by default; run only if the feature is removed):
--   drop function if exists public.lead_sheet_check(text); drop function if exists public.lead_sheet_apply(text, uuid, text, text, jsonb); drop function if exists private.lead_sheet_act_as(text, boolean);
--   drop function if exists public.lead_sheet_connection_create(text, text), public.lead_sheet_connection_get(), public.lead_sheet_connection_revoke();
--   drop table if exists public.lead_sheet_runs, public.lead_sheet_rows, public.lead_sheet_connections;
-- =============================================================================

-- 1. The upload history knows a third kind of source (the sheet's requests are recorded as batches like a file's chunks).
alter table public.lead_upload_batches drop constraint if exists lead_upload_batches_file_type_check;
alter table public.lead_upload_batches add constraint lead_upload_batches_file_type_check check (file_type in ('XLSX', 'CSV', 'SHEET'));

-- 2. Tables
create table if not exists public.lead_sheet_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint text not null check (length(key_hint) between 2 and 8),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'REVOKED')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null,
  last_upload_at timestamptz,
  upload_count integer not null default 0
);
create unique index if not exists lead_sheet_connections_one_active on public.lead_sheet_connections (owner_id) where status = 'ACTIVE';
alter table public.lead_sheet_connections enable row level security;
revoke all on table public.lead_sheet_connections from public, anon, authenticated;

create table if not exists public.lead_sheet_rows (
  connection_id uuid not null references public.lead_sheet_connections (id) on delete cascade,
  import_key text not null check (length(import_key) between 8 and 64),
  outcome text not null check (outcome in ('CREATED', 'DUPLICATE', 'INVALID', 'FAILED')),
  customer_id uuid references public.customers (id) on delete set null,
  message text check (length(message) <= 500),
  batch_id uuid references public.lead_upload_batches (id) on delete set null,
  sheet_row integer,
  updated_at timestamptz not null default now(),
  primary key (connection_id, import_key)
);
alter table public.lead_sheet_rows enable row level security;
revoke all on table public.lead_sheet_rows from public, anon, authenticated;

create table if not exists public.lead_sheet_runs (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.lead_sheet_connections (id) on delete cascade,
  owner_id uuid references public.profiles (id) on delete set null,
  upload_id uuid not null,
  sheet_name text,
  started_at timestamptz not null default now(),
  rows_received integer not null default 0,
  created integer not null default 0,
  already integer not null default 0,
  duplicates integer not null default 0,
  failed integer not null default 0,
  outcome text not null check (outcome in ('OK', 'PARTIAL', 'FAILED', 'EMPTY'))
);
create index if not exists lead_sheet_runs_conn_idx on public.lead_sheet_runs (connection_id, started_at desc);
alter table public.lead_sheet_runs enable row level security;
revoke all on table public.lead_sheet_runs from public, anon, authenticated;

-- 3. The person's own connection
create or replace function private.lead_sheet_connection_json(c public.lead_sheet_connections)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when c.id is null then null else jsonb_build_object(
    'id', c.id, 'keyHint', c.key_hint, 'status', c.status, 'createdAt', c.created_at, 'lastUploadAt', c.last_upload_at, 'uploadCount', c.upload_count,
    'totals', (select jsonb_build_object('uploaded', coalesce(sum(r.created + r.duplicates + r.failed), 0), 'successful', coalesce(sum(r.created), 0),
                                         'failed', coalesce(sum(r.failed), 0), 'duplicates', coalesce(sum(r.duplicates), 0))
                 from public.lead_sheet_runs r where r.connection_id = c.id),
    'history', coalesce((select jsonb_agg(h order by h ->> 'at' desc) from (
        select jsonb_build_object('uploadId', r.upload_id, 'at', min(r.started_at), 'sheet', max(r.sheet_name), 'rows', sum(r.rows_received),
                                  'created', sum(r.created), 'already', sum(r.already), 'duplicates', sum(r.duplicates), 'failed', sum(r.failed),
                                  'outcome', case when sum(r.failed) + sum(r.duplicates) = 0 then 'OK' when sum(r.created) + sum(r.already) > 0 then 'PARTIAL' else 'FAILED' end) h
          from public.lead_sheet_runs r where r.connection_id = c.id group by r.upload_id order by min(r.started_at) desc limit 15) x), '[]'::jsonb)) end
$$;
revoke all on function private.lead_sheet_connection_json(public.lead_sheet_connections) from public, anon, authenticated;

create or replace function public.lead_sheet_connection_create(p_key_hash text, p_key_hint text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  c public.lead_sheet_connections;
begin
  if not coalesce(private.can_upload_leads(), false) then
    raise exception 'FORBIDDEN: Only Sales employees can upload leads.' using errcode = '42501';
  end if;
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' or length(coalesce(p_key_hint, '')) not between 2 and 8 then
    raise exception 'VALIDATION_ERROR: The key could not be made. Try again.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = private.my_id();
  update public.lead_sheet_connections set status = 'REVOKED', revoked_at = now(), revoked_by = me.id where owner_id = me.id and status = 'ACTIVE';
  insert into public.lead_sheet_connections (owner_id, key_hash, key_hint) values (me.id, p_key_hash, p_key_hint) returning * into c;
  perform private.write_audit('LEAD_SHEET_CONNECTED', 'lead_sheet_connection', c.id, private.lead_department_of(me.id), me.team_id, jsonb_build_object('keyHint', c.key_hint));
  return private.lead_sheet_connection_json(c);
end $$;
revoke all on function public.lead_sheet_connection_create(text, text) from public, anon;
grant execute on function public.lead_sheet_connection_create(text, text) to authenticated;

create or replace function public.lead_sheet_connection_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.lead_sheet_connections;
begin
  if not coalesce(private.can_upload_leads(), false) then
    raise exception 'FORBIDDEN: Only Sales employees can upload leads.' using errcode = '42501';
  end if;
  select * into c from public.lead_sheet_connections where owner_id = private.my_id() and status = 'ACTIVE';
  return private.lead_sheet_connection_json(c);
end $$;
revoke all on function public.lead_sheet_connection_get() from public, anon;
grant execute on function public.lead_sheet_connection_get() to authenticated;

create or replace function public.lead_sheet_connection_revoke()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.lead_sheet_connections;
begin
  if private.my_id() is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  update public.lead_sheet_connections set status = 'REVOKED', revoked_at = now(), revoked_by = private.my_id()
   where owner_id = private.my_id() and status = 'ACTIVE' returning * into c;
  if c.id is not null then
    perform private.write_audit('LEAD_SHEET_DISCONNECTED', 'lead_sheet_connection', c.id, null, null, jsonb_build_object('keyHint', c.key_hint));
  end if;
  return jsonb_build_object('revoked', c.id is not null);
end $$;
revoke all on function public.lead_sheet_connection_revoke() from public, anon;
grant execute on function public.lead_sheet_connection_revoke() to authenticated;

-- 4. Acting as the person who connected the sheet, for THIS transaction only (set_config(..., true)).
create or replace function private.lead_sheet_act_as(p_key_hash text)
returns public.lead_sheet_connections language plpgsql security definer set search_path = '' as $$
declare
  c public.lead_sheet_connections;
  p public.profiles;
begin
  begin
    select * into c from public.lead_sheet_connections where key_hash = p_key_hash and status = 'ACTIVE' for update nowait;
  exception when lock_not_available then
    raise exception 'CONFLICT: Another upload from this sheet is still running. Wait a moment, then try again.' using errcode = 'P0001';
  end;
  if c.id is null then
    raise exception 'FORBIDDEN: This key is not valid any more (it was replaced or disconnected). Copy the new script from the CRM: Upload Leads > Google Sheets.' using errcode = '42501';
  end if;
  select * into p from public.profiles where id = c.owner_id;
  if p.id is null or p.status <> 'ACTIVE' then
    raise exception 'FORBIDDEN: % who connected this sheet can no longer sign in to the CRM. Someone else must connect it again.', coalesce(p.full_name, 'The person') using errcode = '42501';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p.id, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
  if not coalesce(private.can_upload_leads(), false) then
    raise exception 'FORBIDDEN: % can no longer upload leads, so this sheet cannot upload. Connect it again from an account that can.', p.full_name using errcode = '42501';
  end if;
  return c;
end $$;
revoke all on function private.lead_sheet_act_as(text) from public, anon, authenticated;

-- 5. The upload itself (service role only). p_rows: [{ row (the sheet row number), importKey, ...the prepared lead values of lead_upload_rows }].
-- Returns { results: [{ row, importKey, outcome: CREATED | ALREADY | DUPLICATE | INVALID | FAILED, leadId, message }], summary }.
create or replace function public.lead_sheet_apply(p_key_hash text, p_upload uuid, p_sheet text, p_hash text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  conn public.lead_sheet_connections;
  b public.lead_upload_batches;
  v_me public.profiles;
  r jsonb;
  x jsonb;
  v_prior public.lead_sheet_rows;
  v_key text;
  v_todo jsonb := '[]'::jsonb;
  v_results jsonb := '[]'::jsonb;
  v_res jsonb;
  v_created integer := 0;
  v_already integer := 0;
  v_dups integer := 0;
  v_failed integer := 0;
  v_out text;
  v_lead uuid;
  v_msg text;
begin
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'FORBIDDEN: This key is not valid.' using errcode = '42501';
  end if;
  if p_upload is null or coalesce(p_hash, '') !~ '^[0-9a-f]{16,128}$' then
    raise exception 'VALIDATION_ERROR: The upload could not be identified.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'VALIDATION_ERROR: Send 1 to 100 rows at a time.' using errcode = 'P0001';
  end if;
  conn := private.lead_sheet_act_as(p_key_hash);

  -- rows already created by an earlier upload (same import key) are not created again: the same CRM Lead ID is returned
  for r in select * from jsonb_array_elements(p_rows) loop
    v_key := r ->> 'importKey';
    select * into v_prior from public.lead_sheet_rows where connection_id = conn.id and import_key = v_key;
    if v_prior.import_key is not null and v_prior.outcome = 'CREATED' then
      v_results := v_results || jsonb_build_object('row', r -> 'row', 'importKey', v_key, 'outcome', 'ALREADY', 'leadId', v_prior.customer_id,
                                                   'message', 'Already uploaded earlier. Nothing was created again.');
      v_already := v_already + 1;
    else
      v_todo := v_todo || r;
    end if;
  end loop;

  if jsonb_array_length(v_todo) > 0 then
    select * into v_me from public.profiles where id = conn.owner_id;
    insert into public.lead_upload_batches (uploaded_by, department_id, team_id, client_request_id, file_name, file_type, content_hash, total_rows)
    values (v_me.id, private.lead_department_of(v_me.id), coalesce(v_me.team_id, private.lead_team_of(v_me.id)), gen_random_uuid(),
            left('Google Sheet: ' || coalesce(nullif(btrim(p_sheet), ''), 'Leads'), 200), 'SHEET', p_hash, jsonb_array_length(v_todo))
    returning * into b;
    -- the Excel upload's own function: the same checks, duplicates, owner rule and Add Lead function
    v_res := public.lead_upload_rows(b.id, v_todo);
    perform public.lead_upload_finish(b.id);
    for x in select * from jsonb_array_elements(coalesce(v_res -> 'results', '[]'::jsonb)) loop
      select t ->> 'importKey' into v_key from jsonb_array_elements(v_todo) t where (t ->> 'row')::int = (x ->> 'row')::int limit 1;
      v_out := x ->> 'outcome';
      v_lead := nullif(x ->> 'leadId', '')::uuid;
      v_msg := left(x ->> 'message', 500);
      insert into public.lead_sheet_rows (connection_id, import_key, outcome, customer_id, message, batch_id, sheet_row)
      values (conn.id, v_key, v_out, v_lead, v_msg, b.id, (x ->> 'row')::int)
      on conflict (connection_id, import_key) do update
        set outcome = excluded.outcome, customer_id = excluded.customer_id, message = excluded.message, batch_id = excluded.batch_id,
            sheet_row = excluded.sheet_row, updated_at = now()
        where public.lead_sheet_rows.outcome <> 'CREATED';
      v_results := v_results || jsonb_build_object('row', x -> 'row', 'importKey', v_key, 'outcome', v_out, 'leadId', v_lead, 'message', v_msg);
      if v_out = 'CREATED' then v_created := v_created + 1;
      elsif v_out = 'DUPLICATE' then v_dups := v_dups + 1;
      else v_failed := v_failed + 1; end if;
    end loop;
  end if;

  insert into public.lead_sheet_runs (connection_id, owner_id, upload_id, sheet_name, rows_received, created, already, duplicates, failed, outcome)
  values (conn.id, conn.owner_id, p_upload, left(nullif(btrim(p_sheet), ''), 120), jsonb_array_length(p_rows), v_created, v_already, v_dups, v_failed,
          case when v_dups + v_failed = 0 then 'OK' when v_created + v_already > 0 then 'PARTIAL' else 'FAILED' end);
  update public.lead_sheet_connections set last_upload_at = now(), upload_count = upload_count + 1 where id = conn.id;
  return jsonb_build_object('results', v_results,
    'summary', jsonb_build_object('created', v_created, 'already', v_already, 'duplicates', v_dups, 'failed', v_failed));
end $$;
revoke all on function public.lead_sheet_apply(text, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.lead_sheet_apply(text, uuid, text, text, jsonb) to service_role;

-- 6. "Connect to Amuwa CRM" / "Check Upload History" in the sheet: is the key valid, who is it, what was uploaded (service role only; reads, changes nothing).
create or replace function public.lead_sheet_check(p_key_hash text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.lead_sheet_connections;
  p public.profiles;
begin
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'FORBIDDEN: This key is not valid.' using errcode = '42501';
  end if;
  select * into c from public.lead_sheet_connections where key_hash = p_key_hash and status = 'ACTIVE';
  if c.id is null then
    raise exception 'FORBIDDEN: This key is not valid any more (it was replaced or disconnected). Copy the new script from the CRM: Upload Leads > Google Sheets.' using errcode = '42501';
  end if;
  select * into p from public.profiles where id = c.owner_id;
  if p.id is null or p.status <> 'ACTIVE' then
    raise exception 'FORBIDDEN: The person who connected this sheet can no longer sign in to the CRM. Someone else must connect it again.' using errcode = '42501';
  end if;
  return private.lead_sheet_connection_json(c) || jsonb_build_object('connectedAs', p.full_name);
end $$;
revoke all on function public.lead_sheet_check(text) from public, anon, authenticated;
grant execute on function public.lead_sheet_check(text) to service_role;

notify pgrst, 'reload schema';

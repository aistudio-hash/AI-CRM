-- =============================================================================
-- Upload Leads from Google Sheets with a personal connection (docs/PERSONAL_LEAD_SHEET.md).
--
-- WHY: Upload Leads took only an Excel or CSV file, and the Google Sheet upload that exists (20270527000100) works with one key per DEPARTMENT,
-- handed out by the Managing Director. Now every employee who may upload leads connects their own sheet: "Amuwa CRM > Upload All New Leads" sends
-- the new rows, and the CRM saves them AS that person, so the rules that already exist decide everything: who may own the lead
-- (private.can_assign_customer_owner), duplicates and services (private.lead_upload_evaluate), the Add Lead function (public.create_lead), the
-- ownership triggers, the import history (lead_upload_batches / lead_upload_rows), the summary notifications and the audit (lead_upload_finish).
-- The Excel / CSV upload and the department keys are unchanged.
--
-- WHAT THIS ADDS (additive: no existing row or function is changed; one check on lead_upload_batches is widened):
--   * personal_sheet_connections: one ACTIVE connection per person. The key is stored only as a SHA-256 hash, plus its last 4 characters.
--   * personal_sheet_rows: what became of each sheet row, by the stable import key the script writes into the row. A row that created a lead never
--     creates a second one: the same row again returns the same CRM Lead ID.
--   * personal_sheet_connection_create / personal_sheet_status / personal_sheet_connection_revoke: the person's own connection.
--   * personal_sheet_apply / personal_sheet_check: SERVICE ROLE ONLY; they act as the owner of the key for this one transaction.
-- Nothing a spreadsheet says is trusted as permission: an employee e-mail is only a request that the existing owner rule allows or refuses.
--
-- THIS REPLACES 20270709000100_personal_lead_sheet.sql, which does not need to be run. That file stops with "column c.last_used_at does not exist" on a
-- database that has run 20270616000100_lead_sheet_upload.sql (an older version of this feature, on staging only): its tables have the same names,
-- lead_sheet_connections and lead_sheet_rows, and other columns. Everything here has names of its own (personal_sheet_*): whatever either of
-- those files left in a database is neither used nor changed. (A key made in between stops working: the person clicks "Get my key" once.)
-- The older version also took 'GOOGLE_SHEET' out of the allowed file types; part 1 puts it back.
--
-- Run after 20270527000100_sales_leads_bulk_upload.sql. Safe to run twice. Rollback (leads and the import history stay):
--   drop function if exists public.personal_sheet_apply(text, uuid, text, jsonb, boolean, boolean), public.personal_sheet_check(text),
--     public.personal_sheet_connection_create(text, text), public.personal_sheet_status(), public.personal_sheet_connection_revoke(),
--     private.personal_sheet_act_as(text, boolean), private.personal_sheet_evaluate(jsonb, uuid), private.personal_sheet_summary(uuid);
--   drop table if exists public.personal_sheet_rows, public.personal_sheet_connections;
-- =============================================================================

-- 1. Tables. The import history accepts every kind of source either version writes ('SHEET' is the older one's), in one statement.
alter table public.lead_upload_batches
  drop constraint if exists lead_upload_batches_file_type_check,
  add constraint lead_upload_batches_file_type_check check (file_type in ('XLSX', 'CSV', 'GOOGLE_SHEET', 'SHEET'));

create table if not exists public.personal_sheet_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  -- the department that was open when the sheet was connected (a Department Head may answer for several)
  department_id uuid references public.departments (id) on delete set null,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint text not null check (length(key_hint) between 2 and 8),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'REVOKED')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null
);
create unique index if not exists personal_sheet_connections_one_active on public.personal_sheet_connections (owner_id) where status = 'ACTIVE';
alter table public.personal_sheet_connections enable row level security;
revoke all on table public.personal_sheet_connections from public, anon, authenticated;

create table if not exists public.personal_sheet_rows (
  -- by person, not by key: a new key (or a second sheet) does not make an uploaded row new again
  owner_id uuid not null references public.profiles (id) on delete cascade,
  import_key text not null check (import_key ~ '^[A-Za-z0-9_-]{8,64}$'),
  phone text,
  outcome text not null check (outcome in ('CREATED', 'DUPLICATE', 'INVALID', 'FAILED')),
  customer_id uuid references public.customers (id) on delete set null,
  message text check (length(message) <= 500),
  batch_id uuid references public.lead_upload_batches (id) on delete set null,
  sheet_row integer,
  -- the values a lead has no column for yet (alternate phone, website, state, country); they are also lines in the lead's notes
  details jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner_id, import_key)
);
create index if not exists personal_sheet_rows_customer_idx on public.personal_sheet_rows (customer_id) where customer_id is not null;
create index if not exists personal_sheet_rows_batch_idx on public.personal_sheet_rows (batch_id) where batch_id is not null;
alter table public.personal_sheet_rows enable row level security;
revoke all on table public.personal_sheet_rows from public, anon, authenticated;

-- 2. The person's own connection, totals and history (their sheet uploads only: not a file, not a department key)
create or replace function private.personal_sheet_summary(p_owner uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with b as (
    select * from public.lead_upload_batches x where x.uploaded_by = p_owner and x.source = 'GOOGLE_SHEETS' and x.integration_id is null
  )
  select jsonb_build_object(
    'connection', (select jsonb_build_object('keyHint', c.key_hint, 'createdAt', c.created_at, 'lastUsedAt', c.last_used_at,
                                             'departmentName', (select d.name from public.departments d where d.id = c.department_id))
                     from public.personal_sheet_connections c where c.owner_id = p_owner and c.status = 'ACTIVE'),
    'lastSuccessAt', (select max(coalesce(b.completed_at, b.created_at)) from b where b.created_count > 0),
    'totals', (select jsonb_build_object('rows', coalesce(sum(b.total_rows), 0), 'created', coalesce(sum(b.created_count), 0),
                                         'duplicates', coalesce(sum(b.duplicate_count), 0), 'failed', coalesce(sum(b.invalid_count + b.failed_count), 0)) from b),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'at', h.created_at, 'sheet', regexp_replace(h.file_name, '^Google Sheet: ', ''),
                                  'rows', h.total_rows, 'created', h.created_count, 'duplicates', h.duplicate_count, 'failed', h.invalid_count + h.failed_count,
                                  'status', case when h.status = 'PROCESSING' and h.created_at > now() - interval '15 minutes' then 'RUNNING'
                                                 when h.status <> 'COMPLETED' then 'STOPPED' when h.created_count = h.total_rows then 'OK'
                                                 when h.created_count > 0 then 'PARTIAL' else 'NONE' end) order by h.created_at desc)
                           from (select * from b order by b.created_at desc limit 15) h), '[]'::jsonb))
$$;
revoke all on function private.personal_sheet_summary(uuid) from public, anon, authenticated;

create or replace function public.personal_sheet_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_lead_uploader();
  return private.personal_sheet_summary(private.my_id());
end $$;
revoke all on function public.personal_sheet_status() from public, anon;
grant execute on function public.personal_sheet_status() to authenticated;

-- A new connection, or a new key (the old one stops working at once). The API makes the key and sends only its hash.
create or replace function public.personal_sheet_connection_create(p_key_hash text, p_key_hint text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  c public.personal_sheet_connections;
begin
  perform private.require_lead_uploader();
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' or length(coalesce(p_key_hint, '')) not between 2 and 8 then
    raise exception 'VALIDATION_ERROR: The key could not be made. Try again.' using errcode = 'P0001';
  end if;
  -- the row lock makes a double click wait: the second one replaces the first key instead of failing on the unique index
  select * into me from public.profiles where id = private.my_id() for update;
  update public.personal_sheet_connections set status = 'REVOKED', revoked_at = now(), revoked_by = me.id where owner_id = me.id and status = 'ACTIVE';
  insert into public.personal_sheet_connections (owner_id, department_id, key_hash, key_hint)
  values (me.id, private.scoped_department(me.id, me.department_id), p_key_hash, p_key_hint) returning * into c;
  perform private.write_audit('LEAD_SHEET_CONNECTED', 'personal_sheet_connection', c.id, c.department_id, me.team_id, jsonb_build_object('keyHint', c.key_hint));
  return private.personal_sheet_summary(me.id);
end $$;
revoke all on function public.personal_sheet_connection_create(text, text) from public, anon;
grant execute on function public.personal_sheet_connection_create(text, text) to authenticated;

-- Disconnecting is allowed to anyone signed in, about their own key only (also after they stopped being a Sales employee).
create or replace function public.personal_sheet_connection_revoke()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.personal_sheet_connections;
begin
  if private.my_id() is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  update public.personal_sheet_connections set status = 'REVOKED', revoked_at = now(), revoked_by = private.my_id()
   where owner_id = private.my_id() and status = 'ACTIVE' returning * into c;
  if c.id is not null then
    perform private.write_audit('LEAD_SHEET_DISCONNECTED', 'personal_sheet_connection', c.id, c.department_id, null, jsonb_build_object('keyHint', c.key_hint));
  end if;
  return jsonb_build_object('revoked', c.id is not null);
end $$;
revoke all on function public.personal_sheet_connection_revoke() from public, anon;
grant execute on function public.personal_sheet_connection_revoke() to authenticated;

-- 3. Acting as the person who connected the sheet, for THIS transaction only (set_config(..., true)), as the customer sheet sync does.
create or replace function private.personal_sheet_act_as(p_key_hash text, p_lock boolean)
returns public.personal_sheet_connections language plpgsql security definer set search_path = '' as $$
declare
  c public.personal_sheet_connections;
  p public.profiles;
begin
  if coalesce(p_key_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'FORBIDDEN: This key is not valid.' using errcode = '42501';
  end if;
  if p_lock then
    begin
      select * into c from public.personal_sheet_connections where key_hash = p_key_hash and status = 'ACTIVE' for update nowait;
    exception when lock_not_available then
      raise exception 'CONFLICT: Another upload with this key is still running. Wait a moment, then try again.' using errcode = 'P0001';
    end;
  else
    select * into c from public.personal_sheet_connections where key_hash = p_key_hash and status = 'ACTIVE';
  end if;
  if c.id is null then
    raise exception 'FORBIDDEN: This key is not valid any more (it was replaced or disconnected). Get a new key in the CRM: Upload Leads.' using errcode = '42501';
  end if;
  select * into p from public.profiles where id = c.owner_id;
  if p.id is null or p.status <> 'ACTIVE' then
    raise exception 'FORBIDDEN: The person this key belongs to can no longer sign in to the CRM.' using errcode = '42501';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p.id, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', case when c.department_id is null then '{}' else jsonb_build_object('x-active-department', c.department_id)::text end, true);
  if not coalesce(private.can_upload_leads(), false) then
    raise exception 'FORBIDDEN: % can no longer upload leads.', p.full_name using errcode = '42501';
  end if;
  return c;
end $$;
revoke all on function private.personal_sheet_act_as(text, boolean) from public, anon, authenticated;

-- 4. The checks of Upload Leads, and two of the sheet's own: a Department or a Team Lead written in the sheet must be the one the lead really
--    gets. They are never used to decide anything, so a wrong one is an error to correct, not an instruction.
create or replace function private.personal_sheet_evaluate(p_rows jsonb, p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  e jsonb;
  r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_by jsonb;
  v_owner public.profiles;
  v_dept public.departments;
  v_ref text;
  v_lead text;
  v_problem text;
begin
  select coalesce(jsonb_object_agg(x ->> 'row', x), '{}'::jsonb) into v_by from jsonb_array_elements(p_rows) x;
  for e in select * from jsonb_array_elements(private.lead_upload_evaluate(p_rows, p_batch)) loop
    if e ->> 'outcome' = 'NEW' then
      r := v_by -> (e ->> 'row');
      v_problem := null;
      v_ref := lower(regexp_replace(btrim(coalesce(r ->> 'department', '')), '\s+', ' ', 'g'));
      v_lead := lower(btrim(coalesce(r ->> 'teamLead', '')));
      if v_ref <> '' or v_lead <> '' then
        if v_owner.id is distinct from (e ->> 'ownerId')::uuid then
          select * into v_owner from public.profiles where id = (e ->> 'ownerId')::uuid;
          select * into v_dept from public.departments where id = private.lead_department_of(v_owner.id);
        end if;
        -- "Whatsbox", "whatsbox", "Whatsbox Sales" and plain "Sales" all mean the Sales side of the owner's department
        if v_ref not in ('', 'sales', 'sales department') and regexp_replace(v_ref, '( sales| department| sales department)$', '') not in (lower(btrim(v_dept.name)), lower(v_dept.slug)) then
          v_problem := format('Department: this lead goes to %s, the department of the person who gets it. Write %s or leave it empty.', v_dept.name, v_dept.name);
        elsif v_lead <> '' and not exists (
                select 1 from public.profiles l
                 where lower(l.email) = v_lead and l.status = 'ACTIVE' and l.role = 'TEAM_HEAD' and v_owner.team_id is not null and l.team_id = v_owner.team_id) then
          v_problem := format('Assigned Team Lead Email: this is not the Team Lead of %s. Leave it empty: the CRM uses the employee''s own Team Lead.', v_owner.full_name);
        end if;
      end if;
      if v_problem is not null then e := jsonb_build_object('row', e -> 'row', 'outcome', 'INVALID', 'message', left(v_problem, 500)); end if;
    end if;
    v_out := v_out || e;
  end loop;
  return v_out;
end $$;
revoke all on function private.personal_sheet_evaluate(jsonb, uuid) from public, anon, authenticated;

-- 5. The upload (service role only). p_rows (1 to 200), each: { row (the sheet's row number), importKey, name, company, phone, email, city, address,
--    businessCategory, leadSource, notes, services: [name or code], assignee (e-mail), department, teamLead (e-mail), details, problem, raw }.
--    p_upload names one click in the sheet: its requests share one line of the import history and one summary notification, sent when p_last is true
--    (or at the person's next upload, if this one was cut short). p_dry = true is the preview: it saves nothing.
--    Returns { results: [{ row, importKey, outcome: CREATED | ALREADY | DUPLICATE | INVALID | FAILED (READY in a preview), leadId, leadCode, ownerName, message }], summary }.
create or replace function public.personal_sheet_apply(p_key_hash text, p_upload uuid, p_sheet text, p_rows jsonb, p_last boolean default false, p_dry boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  conn public.personal_sheet_connections;
  me public.profiles;
  b public.lead_upload_batches;
  v_old record;
  r jsonb;
  e jsonb;
  v_prior public.personal_sheet_rows;
  v_todo jsonb := '[]'::jsonb;
  v_by jsonb := '{}'::jsonb;
  v_results jsonb := '[]'::jsonb;
  v_codes text[];
  v_out text;
  v_msg text;
  v_id uuid;
  v_c public.customers;
  v_owner public.profiles;
begin
  if p_upload is null then
    raise exception 'VALIDATION_ERROR: The upload could not be identified.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 200 then
    raise exception 'VALIDATION_ERROR: Send 1 to 200 rows at a time.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x where coalesce(x ->> 'row', '') !~ '^[1-9][0-9]{0,5}$' or coalesce(x ->> 'importKey', '') !~ '^[A-Za-z0-9_-]{8,64}$')
     or (select count(distinct x ->> 'row') <> count(*) or count(distinct x ->> 'importKey') <> count(*) from jsonb_array_elements(p_rows) x) then
    raise exception 'VALIDATION_ERROR: Every row needs its own row number and import key.' using errcode = 'P0001';
  end if;

  conn := private.personal_sheet_act_as(p_key_hash, not p_dry);
  select * into me from public.profiles where id = conn.owner_id;
  if not p_dry then
    -- an earlier upload that was cut short (closed laptop, Google's 6 minute limit): close it, so its summary goes out
    for v_old in select x.id from public.lead_upload_batches x
                  where x.uploaded_by = me.id and x.source = 'GOOGLE_SHEETS' and x.integration_id is null and x.status = 'PROCESSING' and x.client_request_id <> p_upload loop
      perform public.lead_upload_finish(v_old.id);
    end loop;
    select * into b from public.lead_upload_batches where uploaded_by = me.id and client_request_id = p_upload;
  end if;

  -- what is already known about these rows
  for r in select * from jsonb_array_elements(p_rows) loop
    v_prior := null;
    select * into v_prior from public.personal_sheet_rows where owner_id = me.id and import_key = r ->> 'importKey';
    if v_prior.import_key is not null and b.id is not null and v_prior.batch_id = b.id then
      -- the same request again (the answer was lost on the way): the first answer, nothing is done twice
      v_results := v_results || jsonb_build_object('row', r -> 'row', 'importKey', v_prior.import_key, 'outcome', v_prior.outcome, 'leadId', v_prior.customer_id, 'message', v_prior.message);
    elsif v_prior.outcome = 'CREATED' and v_prior.phone is not distinct from right(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), 10) then
      v_results := v_results || jsonb_build_object('row', r -> 'row', 'importKey', v_prior.import_key, 'outcome', 'ALREADY', 'leadId', v_prior.customer_id,
        'message', case when v_prior.customer_id is null then 'Uploaded earlier; the lead was deleted in the CRM since. It is not added again.' else 'Uploaded earlier. Nothing was added again.' end);
    else
      -- new, or not saved last time, or a copy of an uploaded row with another phone number (the copy carries the key along)
      v_todo := v_todo || r;
      v_by := v_by || jsonb_build_object(r ->> 'row', r);
    end if;
  end loop;

  if jsonb_array_length(v_todo) > 0 then
    -- the sheet has no service column that must be filled (as for the department keys, 20270527000100)
    perform set_config('crm.lead_bulk_services_optional', 'on', true);
    if p_dry then
      for e in select * from jsonb_array_elements(private.personal_sheet_evaluate(v_todo, null)) loop
        v_results := v_results || jsonb_build_object('row', e -> 'row', 'importKey', v_by -> (e ->> 'row') -> 'importKey',
          'outcome', case e ->> 'outcome' when 'NEW' then 'READY' else e ->> 'outcome' end, 'ownerName', e -> 'ownerName', 'message', e -> 'message');
      end loop;
    else
      if b.id is not null and b.status <> 'PROCESSING' then
        raise exception 'CONFLICT: This upload is already finished. Click Upload again to start a new one.' using errcode = 'P0001';
      end if;
      if b.id is null then
        insert into public.lead_upload_batches (uploaded_by, department_id, team_id, client_request_id, file_name, file_type, content_hash, total_rows, source)
        values (me.id, private.lead_department_of(me.id), coalesce(me.team_id, private.lead_team_of(me.id)), p_upload,
                left('Google Sheet: ' || coalesce(nullif(btrim(p_sheet), ''), 'Leads'), 200), 'GOOGLE_SHEET',
                encode(sha256(convert_to(p_upload::text, 'UTF8')), 'hex'), jsonb_array_length(v_todo), 'GOOGLE_SHEETS')
        returning * into b;
      elsif b.total_rows + jsonb_array_length(v_todo) > 5000 then
        raise exception 'VALIDATION_ERROR: One upload can have at most 5,000 leads. Click Upload again for the rest.' using errcode = 'P0001';
      end if;
      -- one import at a time per department (the same lock as Upload Leads), so two uploads cannot both add the same person
      perform pg_advisory_xact_lock(hashtext('lead_upload_dept:' || coalesce(b.department_id::text, '')));
      perform set_config('crm.lead_upload_batch', b.id::text, true);
      for e in select * from jsonb_array_elements(private.personal_sheet_evaluate(v_todo, b.id)) loop
        r := v_by -> (e ->> 'row');
        v_id := null;
        v_c := null;
        v_out := e ->> 'outcome';
        v_msg := left(e ->> 'message', 500);
        if v_out = 'NEW' then
          begin
            v_codes := array(select jsonb_array_elements_text(e -> 'services'));
            if coalesce(array_length(v_codes, 1), 0) > 0 then
              -- the Add Lead function itself; the ownership trigger re-checks that this person may give the lead to this owner
              v_id := public.create_lead((e -> 'fields') || jsonb_build_object('ownerId', e ->> 'ownerId', 'leadStatus', 'NEW'), v_codes);
            else
              insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone, email, city, address, business_category, lead_source, notes)
              values ((e ->> 'ownerId')::uuid, 'LEAD', 'NEW', e -> 'fields' ->> 'name', e -> 'fields' ->> 'company', e -> 'fields' ->> 'phone', e -> 'fields' ->> 'email',
                      e -> 'fields' ->> 'city', e -> 'fields' ->> 'address', e -> 'fields' ->> 'businessCategory', e -> 'fields' ->> 'leadSource', e -> 'fields' ->> 'notes')
              returning id into v_id;
              insert into public.customer_activities (customer_id, type, note)
              values (v_id, 'LEAD_CREATED', 'Lead added' || coalesce(' from ' || nullif(e -> 'fields' ->> 'leadSource', ''), ''));
              perform private.sync_lead_note(v_id, e -> 'fields' ->> 'notes');
            end if;
            insert into public.customer_activities (customer_id, type, note)
            values (v_id, 'LEAD_UPLOADED', left('Uploaded from Google Sheets by ' || me.full_name || ' (row ' || (e ->> 'row') || ' of ' || coalesce(nullif(btrim(p_sheet), ''), 'Leads') || ')', 5000));
            v_out := 'CREATED';
          exception when others then
            -- this row's lead (and anything it started) is rolled back; the reason is kept, without database details
            v_msg := left(case when sqlstate in ('P0001', '42501') then regexp_replace(sqlerrm, '^[A-Z_]+:\s*', '')
                               when sqlstate = '23505' then 'A customer or lead with this mobile number or e-mail already exists in the CRM.'
                               else 'This row could not be saved. Check its values and upload it again.' end, 500);
            v_out := 'FAILED';
            v_id := null;
          end;
        end if;
        if v_id is not null then
          select * into v_c from public.customers where id = v_id;
          select * into v_owner from public.profiles where id = v_c.owner_id;
        end if;
        -- a row number can come twice in one upload only if the sheet was re-ordered meanwhile: the later answer is kept
        insert into public.lead_upload_rows (batch_id, row_number, outcome, message, customer_id, data, detail)
        values (b.id, (e ->> 'row')::int, v_out, v_msg, v_id, case when v_id is null then r -> 'raw' end,
                case when v_id is not null then jsonb_build_object('assignment', jsonb_build_object('owner_id', v_c.owner_id, 'owner_name', v_owner.full_name,
                       'department_id', v_c.department_id, 'team_id', v_c.team_id, 'team_lead_id', private.sa_team_lead(v_owner.id, v_owner.role),
                       'created_via', 'GOOGLE_SHEETS', 'uploaded_by', me.id, 'assigned_at', now()))
                     when e ->> 'duplicateOf' is not null then jsonb_build_object('duplicateOf', e ->> 'duplicateOf') end)
        on conflict (batch_id, row_number) do update
          set outcome = excluded.outcome, message = excluded.message, customer_id = excluded.customer_id, data = excluded.data, detail = excluded.detail;
        insert into public.personal_sheet_rows (owner_id, import_key, phone, outcome, customer_id, message, batch_id, sheet_row, details)
        values (me.id, r ->> 'importKey', nullif(right(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), 10), ''), v_out, v_id, v_msg, b.id, (e ->> 'row')::int,
                nullif(r -> 'details', '{}'::jsonb))
        on conflict (owner_id, import_key) do update
          set phone = excluded.phone, outcome = excluded.outcome, customer_id = excluded.customer_id, message = excluded.message, batch_id = excluded.batch_id,
              sheet_row = excluded.sheet_row, details = excluded.details, updated_at = now();
        v_results := v_results || jsonb_build_object('row', e -> 'row', 'importKey', r -> 'importKey', 'outcome', v_out, 'leadId', v_id,
          'ownerName', case when v_id is not null then v_owner.full_name end, 'message', v_msg);
      end loop;
      perform set_config('crm.lead_upload_batch', '', true);
      update public.lead_upload_batches x set total_rows = n.total, created_count = n.created, duplicate_count = n.dup, invalid_count = n.inv, failed_count = n.bad
        from (select count(*) total, count(*) filter (where outcome = 'CREATED') created, count(*) filter (where outcome = 'DUPLICATE') dup,
                     count(*) filter (where outcome = 'INVALID') inv, count(*) filter (where outcome = 'FAILED') bad
                from public.lead_upload_rows where batch_id = b.id) n
       where x.id = b.id returning x.* into b;
    end if;
    perform set_config('crm.lead_bulk_services_optional', '', true);
  end if;

  if not p_dry then
    -- the existing finish: COMPLETED, one summary to each employee who was given leads and to each Team Lead, and the audit entry
    if p_last and b.id is not null and b.status = 'PROCESSING' then perform public.lead_upload_finish(b.id); end if;
    update public.personal_sheet_connections set last_used_at = now() where id = conn.id;
  end if;

  -- the CRM Lead ID people know (CUS-01234) beside each lead
  select coalesce(jsonb_agg(case when c.id is null then x else x || jsonb_build_object('leadCode', c.customer_code) end order by (x ->> 'row')::int), '[]'::jsonb) into v_results
    from jsonb_array_elements(v_results) x left join public.customers c on c.id = (x ->> 'leadId')::uuid;
  return jsonb_build_object('results', v_results, 'summary', (
    select jsonb_build_object('created', count(*) filter (where x ->> 'outcome' = 'CREATED'), 'ready', count(*) filter (where x ->> 'outcome' = 'READY'),
                              'already', count(*) filter (where x ->> 'outcome' = 'ALREADY'), 'duplicates', count(*) filter (where x ->> 'outcome' = 'DUPLICATE'),
                              'failed', count(*) filter (where x ->> 'outcome' in ('INVALID', 'FAILED')))
      from jsonb_array_elements(v_results) x));
end $$;
revoke all on function public.personal_sheet_apply(text, uuid, text, jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.personal_sheet_apply(text, uuid, text, jsonb, boolean, boolean) to service_role;

-- 6. "Connect to Amuwa CRM" and "Check Upload History" in the sheet (service role only; reads, saves nothing)
create or replace function public.personal_sheet_check(p_key_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c public.personal_sheet_connections := private.personal_sheet_act_as(p_key_hash, false);
begin
  return private.personal_sheet_summary(c.owner_id) || jsonb_build_object('connectedAs', (select full_name from public.profiles where id = c.owner_id));
end $$;
revoke all on function public.personal_sheet_check(text) from public, anon, authenticated;
grant execute on function public.personal_sheet_check(text) to service_role;

notify pgrst, 'reload schema';

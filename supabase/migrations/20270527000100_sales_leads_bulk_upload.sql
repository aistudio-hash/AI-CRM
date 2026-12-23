-- =============================================================================
-- Sales leads: bulk upload from a Google Sheet through the Sales Automation API (phase 1 of "Sales pipeline, lead assignment, service selection
-- and Google Sheets integration").
--
-- NOT a second lead system: a sheet row becomes a lead exactly as an Upload Leads row does (docs/LEAD_UPLOAD.md): the same checks
-- (private.lead_upload_evaluate), the same duplicate rule, the same function (public.create_lead), the same ownership triggers and the same
-- batch tables (lead_upload_batches / lead_upload_rows = the import history). What is new:
--   * the caller is an integration key (sak_...), not a signed-in person. A key may write ONLY if the Managing Director switched "lead upload" on
--     for it (default off, so every existing read-only key stays read-only);
--   * the database acts, for this one transaction, as the Sales Department Head of the row's department (the way the customer sheet sync acts as
--     the person who connected the sheet). So every existing rule applies unchanged: the owner must be an active employee of a Sales team of that
--     department, a lead of another department is refused, the ownership triggers re-check, revenue attribution is fixed at insert;
--   * a row with no Assigned Employee stays with that Department Head (the same as a Department Head's own Add Lead: "Myself");
--   * a row may have no service (the sheet template has no service column); the Add Lead form still requires one;
--   * a retry of the same batch_id returns the first answer and creates nothing (a different content under the same batch_id is refused).
-- Additive and safe to run twice. The code works before this migration (the endpoint answers 503 until it is run).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The capability, and what the import history records
-- ---------------------------------------------------------------------------
alter table public.sales_automation_integrations add column if not exists allow_lead_upload boolean not null default false;

alter table public.lead_upload_batches add column if not exists integration_id uuid references public.sales_automation_integrations (id) on delete set null;
alter table public.lead_upload_batches add column if not exists source text check (source is null or length(source) <= 40);
alter table public.lead_upload_batches add column if not exists request_key text check (request_key is null or request_key ~ '^[A-Za-z0-9_-]{8,64}$');
alter table public.lead_upload_batches drop constraint if exists lead_upload_batches_file_type_check;
alter table public.lead_upload_batches add constraint lead_upload_batches_file_type_check check (file_type in ('XLSX', 'CSV', 'GOOGLE_SHEET'));
-- one import per (integration, batch_id, department): a retry finds it
create unique index if not exists lead_upload_batches_integration_request_key
  on public.lead_upload_batches (integration_id, request_key, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where integration_id is not null;
create index if not exists lead_upload_batches_integration_idx on public.lead_upload_batches (integration_id, created_at desc) where integration_id is not null;
-- who got the lead, under which Team Lead, Department Head and CEO, and who made it, at the time of the import
alter table public.lead_upload_rows add column if not exists detail jsonb;

-- ---------------------------------------------------------------------------
-- 2. The checks of Upload Leads, with two backward-compatible changes (the rest is the definition of 20270104000100, unchanged):
--    a service is optional while crm.lead_bulk_services_optional = 'on' (set only by the bulk function below), and the WhatsApp number and
--    the business address are carried into the fields. A row that has neither behaves exactly as before.
-- ---------------------------------------------------------------------------
create or replace function private.lead_upload_evaluate(p_rows jsonb, p_batch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me public.profiles;
  v_my_dept uuid;
  r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_pending jsonb := '[]'::jsonb;
  v_services jsonb;
  v_codes text[];
  v_bad text;
  s text;
  v_code text;
  v_assignee text;
  v_owner public.profiles;
  v_owner_cache jsonb := '{}'::jsonb;
  v_problem text;
  v_phone text;
  v_email text;
  v_dept uuid;
  v_name text;
  v_known_phone jsonb;
  v_known_email jsonb;
  v_seen_phone text[] := '{}';
  v_seen_email text[] := '{}';
  v_dup uuid;
  v_dup_row public.customers;
  e jsonb;
begin
  select * into v_me from public.profiles where id = private.my_id();
  v_my_dept := private.my_department_id();
  -- the service catalogue once: name or code (any case) -> code
  select coalesce(jsonb_object_agg(k, code), '{}'::jsonb) into v_services
    from (select lower(code) k, code from public.crm_services where is_active
          union select lower(btrim(name)), code from public.crm_services where is_active) x;

  -- pass 1: each row on its own (required values, services, owner)
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_problem := nullif(btrim(coalesce(r ->> 'problem', '')), '');
    v_codes := '{}';
    v_owner := null;
    v_dept := null;
    v_phone := right(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), 10);
    v_email := lower(nullif(btrim(coalesce(r ->> 'email', '')), ''));
    if v_problem is null then
      if length(btrim(coalesce(r ->> 'name', ''))) = 0 then v_problem := 'Customer name is required.';
      elsif length(btrim(coalesce(r ->> 'company', ''))) = 0 then v_problem := 'Business name is required.';
      elsif v_phone !~ '^[6-9][0-9]{9}$' then v_problem := 'Enter a 10-digit mobile number (with or without +91).';
      elsif v_email is not null and (v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(v_email) > 254) then v_problem := 'Enter a valid e-mail address.';
      end if;
    end if;
    if v_problem is null then
      v_bad := null;
      for s in select btrim(x) from jsonb_array_elements_text(coalesce(r -> 'services', '[]'::jsonb)) x where btrim(x) <> '' loop
        v_code := v_services ->> lower(s);
        if v_code is null then v_bad := s; exit; end if;
        if not v_code = any (v_codes) then v_codes := v_codes || v_code; end if;
      end loop;
      if v_bad is not null then v_problem := format('Unknown service "%s". Use a service name from the Add Lead form.', left(v_bad, 80));
      elsif coalesce(array_length(v_codes, 1), 0) = 0 and coalesce(current_setting('crm.lead_bulk_services_optional', true), '') <> 'on' then v_problem := 'Select at least one service.';
      end if;
    end if;
    if v_problem is null then
      v_assignee := lower(nullif(btrim(coalesce(r ->> 'assignee', '')), ''));
      if v_assignee is null or v_assignee = lower(coalesce(v_me.email, '')) then
        v_owner := v_me;
      elsif v_owner_cache ? v_assignee then
        if v_owner_cache ->> v_assignee like 'ERR:%' then v_problem := substr(v_owner_cache ->> v_assignee, 5);
        else select * into v_owner from public.profiles where id = (v_owner_cache ->> v_assignee)::uuid; end if;
      else
        -- an employee of the caller's own department, by e-mail or by full name (a name shared by two people must be given as an e-mail)
        select * into v_owner from public.profiles p
         where p.status = 'ACTIVE' and p.department_id = v_my_dept and (lower(p.email) = v_assignee or lower(btrim(p.full_name)) = v_assignee)
         order by (lower(p.email) = v_assignee) desc limit 1;
        if v_owner.id is null then
          v_problem := 'Assigned Employee: no active employee of your department has this name or e-mail.';
        elsif lower(v_owner.email) <> v_assignee
              and (select count(*) from public.profiles p where p.status = 'ACTIVE' and p.department_id = v_my_dept and lower(btrim(p.full_name)) = v_assignee) > 1 then
          v_problem := 'Assigned Employee: more than one employee has this name. Use their e-mail address.';
        elsif not private.can_assign_customer_owner(v_owner.id)
              or not exists (select 1 from public.teams t where t.id = coalesce(v_owner.team_id, private.lead_team_of(v_owner.id)) and t.division = 'SALES') then
          v_problem := 'Assigned Employee: you cannot assign leads to this employee. Leave it empty to keep the lead yourself.';
        end if;
        v_owner_cache := v_owner_cache || jsonb_build_object(v_assignee, case when v_problem is null then v_owner.id::text else 'ERR:' || v_problem end);
        if v_problem is not null then v_owner := null; end if;
      end if;
    end if;
    if v_problem is null and v_owner.id is not null then
      v_dept := private.lead_department_of(v_owner.id);
      if v_dept is null then v_problem := 'The lead owner does not belong to a Sales team.'; end if;
    end if;
    v_pending := v_pending || jsonb_build_object('row', (r ->> 'row')::int, 'problem', v_problem, 'ownerId', v_owner.id, 'ownerName', v_owner.full_name,
      'dept', v_dept, 'phone', v_phone, 'email', v_email, 'services', to_jsonb(v_codes),
      'fields', jsonb_build_object('name', btrim(coalesce(r ->> 'name', '')), 'company', btrim(coalesce(r ->> 'company', '')),
        'phone', nullif(btrim(coalesce(r ->> 'phone', '')), ''), 'email', v_email,
        'whatsapp', nullif(btrim(coalesce(r ->> 'whatsapp', '')), ''), 'address', nullif(btrim(coalesce(r ->> 'address', '')), ''),
        'city', nullif(btrim(coalesce(r ->> 'city', '')), ''), 'businessCategory', nullif(btrim(coalesce(r ->> 'businessCategory', '')), ''),
        'leadSource', coalesce(nullif(btrim(coalesce(r ->> 'leadSource', '')), ''), 'Other'), 'nextFollowUpAt', nullif(r ->> 'nextFollowUpAt', ''),
        'notes', nullif(btrim(coalesce(r ->> 'notes', '')), '')));
  end loop;

  -- what the CRM already has, in one query per kind (not one per row): the existing duplicate rule, same department
  select coalesce(jsonb_object_agg(c.department_id::text || ':' || right(regexp_replace(c.phone, '\D', '', 'g'), 10), c.id), '{}'::jsonb) into v_known_phone
    from public.customers c
   where c.department_id in (select (x ->> 'dept')::uuid from jsonb_array_elements(v_pending) x where x ->> 'dept' is not null)
     and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 10) in (select x ->> 'phone' from jsonb_array_elements(v_pending) x where x ->> 'problem' is null);
  select coalesce(jsonb_object_agg(c.department_id::text || ':' || c.email, c.id), '{}'::jsonb) into v_known_email
    from public.customers c
   where c.department_id in (select (x ->> 'dept')::uuid from jsonb_array_elements(v_pending) x where x ->> 'dept' is not null)
     and c.email in (select x ->> 'email' from jsonb_array_elements(v_pending) x where x ->> 'problem' is null and x ->> 'email' is not null);

  -- pass 2: duplicates (in the file, then in the CRM)
  for e in select * from jsonb_array_elements(v_pending) loop
    if e ->> 'problem' is not null then
      v_out := v_out || jsonb_build_object('row', e -> 'row', 'outcome', 'INVALID', 'message', e ->> 'problem');
      continue;
    end if;
    if (e ->> 'phone') = any (v_seen_phone) or (e ->> 'email' is not null and (e ->> 'email') = any (v_seen_email)) then
      v_out := v_out || jsonb_build_object('row', e -> 'row', 'outcome', 'DUPLICATE', 'message', 'This mobile number or e-mail appears earlier in this file.');
      continue;
    end if;
    v_seen_phone := v_seen_phone || (e ->> 'phone');
    if e ->> 'email' is not null then v_seen_email := v_seen_email || (e ->> 'email'); end if;
    v_dup := coalesce((v_known_phone ->> ((e ->> 'dept') || ':' || (e ->> 'phone')))::uuid, (v_known_email ->> ((e ->> 'dept') || ':' || coalesce(e ->> 'email', '')))::uuid);
    if v_dup is not null then
      select * into v_dup_row from public.customers where id = v_dup;
      v_out := v_out || jsonb_build_object('row', e -> 'row', 'outcome', 'DUPLICATE', 'duplicateOf', case when private.can_view_customer(v_dup) then v_dup end,
        'message', case
          when p_batch is not null and v_dup_row.lead_upload_batch_id = p_batch then 'This mobile number or e-mail appears earlier in this file.'
          when private.can_view_customer(v_dup) then format('Already in the CRM: %s (%s). The existing record was not changed.', v_dup_row.name,
            case v_dup_row.lifecycle_stage when 'LEAD' then 'lead' when 'POTENTIAL' then 'potential customer' when 'ONBOARDING' then 'in onboarding' when 'LOST' then 'closed lead' else 'customer' end)
          else 'A customer or lead with this mobile number or e-mail already exists in the CRM. The existing record was not changed.' end);
      continue;
    end if;
    v_out := v_out || jsonb_build_object('row', e -> 'row', 'outcome', 'NEW', 'ownerId', e -> 'ownerId', 'ownerName', e -> 'ownerName',
      'services', e -> 'services', 'fields', e -> 'fields');
  end loop;
  return v_out;
end $$;
revoke all on function private.lead_upload_evaluate(jsonb, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Acting as the Sales Department Head of a department, for this transaction only (set_config(..., true))
-- ---------------------------------------------------------------------------
create or replace function private.sa_bulk_actor(p_department uuid)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_head uuid := private.transfer_head_for(p_department, 'SALES');
begin
  if v_head is null then
    raise exception 'CONFLICT: This department has no active Sales Department Head, so leads cannot be imported into it yet.' using errcode = 'P0001';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_head, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', jsonb_build_object('x-active-department', p_department)::text, true);
  if not private.can_upload_leads() then
    raise exception 'CONFLICT: The Sales Department Head of this department cannot upload leads.' using errcode = 'P0001';
  end if;
  return v_head;
end $$;
revoke all on function private.sa_bulk_actor(uuid) from public, anon, authenticated;

-- the rows of an import as the API returns them
create or replace function private.sa_bulk_results(p_batch uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'row', r.row_number, 'status', r.outcome, 'message', r.message,
      'lead_id', r.customer_id, 'lead_code', c.customer_code,
      'duplicate_of', r.detail ->> 'duplicateOf', 'assignment', r.detail -> 'assignment') order by r.row_number), '[]'::jsonb)
    from public.lead_upload_rows r left join public.customers c on c.id = r.customer_id
   where r.batch_id = p_batch
$$;
revoke all on function private.sa_bulk_results(uuid) from public, anon, authenticated;

create or replace function private.sa_bulk_import_json(b public.lead_upload_batches)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('import_id', b.id, 'batch_id', b.request_key, 'department_id', b.department_id,
    'department_name', (select d.name from public.departments d where d.id = b.department_id), 'source', b.source, 'file_name', b.file_name, 'status', b.status,
    'total', b.total_rows, 'created', b.created_count, 'duplicates', b.duplicate_count, 'invalid', b.invalid_count, 'failed', b.failed_count,
    'created_at', b.created_at, 'completed_at', b.completed_at)
$$;
revoke all on function private.sa_bulk_import_json(public.lead_upload_batches) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The bulk upload (service role only). p_rows (1 to 500), each:
--   { row, name, company, phone, whatsapp, email, city, address, businessCategory, leadSource, assignee (e-mail or full name), department
--     (slug, name or id), website, notes, services: [name or code], problem (what the API already found wrong) }
-- p_dry_run = true: the preview. Saves nothing; answers READY / DUPLICATE / INVALID for each row.
-- Returns { dry_run, replayed, batch_id, summary, imports: [...], results: [{row, status, lead_id, lead_code, message, duplicate_of, assignment}] }.
-- ---------------------------------------------------------------------------
create or replace function public.sales_automation_leads_bulk(p_key_hash text, p_batch_id text, p_file_name text, p_rows jsonb,
                                                              p_dry_run boolean default false, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_scope uuid[];
  v_tagged jsonb := '[]'::jsonb;
  v_results jsonb := '[]'::jsonb;
  v_imports jsonb := '[]'::jsonb;
  v_replayed boolean := false;
  r jsonb;
  g record;
  b public.lead_upload_batches;
  v_ref text;
  v_dept uuid;
  v_problem text;
  v_actor uuid;
  v_actor_problem text;
  v_eval jsonb;
  e jsonb;
  v_raw jsonb;
  v_id uuid;
  v_msg text;
  v_codes text[];
  v_hash text;
  v_seen int[] := '{}';
  v_row int;
  v_c public.customers;
  v_owner public.profiles;
  v_detail jsonb;
  v_notes text;
  v_file text := left(coalesce(nullif(btrim(p_file_name), ''), 'Google Sheet'), 200);
  v_key uuid;
  v_summary jsonb;
begin
  v := private.sa_require(p_key_hash);
  if not v.allow_lead_upload then
    raise exception 'FORBIDDEN: This integration key may not upload leads. The Managing Director can switch lead upload on for it.' using errcode = '42501';
  end if;
  if coalesce(p_batch_id, '') !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'VALIDATION_ERROR: batch_id must be 8 to 64 letters, digits, "-" or "_".' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'VALIDATION_ERROR: Send between 1 and 500 rows in one request.' using errcode = 'P0001';
  end if;
  v_scope := private.sa_scope(v.id);

  -- each row: its number, its department (inside this key's list), its notes (the website goes into them)
  for r in select * from jsonb_array_elements(p_rows) loop
    begin v_row := (r ->> 'row')::int; exception when others then v_row := null; end;
    if v_row is null or v_row < 1 or v_row > 1000000 or v_row = any (v_seen) then
      raise exception 'VALIDATION_ERROR: Every row needs its own row number (1 to 1000000).' using errcode = 'P0001';
    end if;
    v_seen := v_seen || v_row;
    v_problem := nullif(btrim(coalesce(r ->> 'problem', '')), '');
    v_ref := lower(nullif(btrim(coalesce(r ->> 'department', '')), ''));
    v_dept := null;
    if v_ref is null then
      if coalesce(array_length(v_scope, 1), 0) = 1 then v_dept := v_scope[1];
      elsif v_problem is null then v_problem := 'Department is required: this integration key covers more than one department.';
      end if;
    else
      select d.id into v_dept from public.departments d
       where d.id = any (v_scope) and (lower(d.slug) = v_ref or lower(btrim(d.name)) = v_ref or d.id::text = v_ref) limit 1;
      -- the same answer for "unknown" and "not yours": nothing is revealed about departments outside the key's list
      if v_dept is null and v_problem is null then v_problem := 'Department: this integration key may not upload leads into this department.'; end if;
    end if;
    v_notes := nullif(btrim(coalesce(r ->> 'notes', '')), '');
    if nullif(btrim(coalesce(r ->> 'website', '')), '') is not null then
      v_notes := coalesce(v_notes || E'\n', '') || 'Website: ' || btrim(r ->> 'website');
    end if;
    -- mobile and WhatsApp numbers are stored as 10 digits (+91 / 0 allowed), as Upload Leads stores them; the mobile is checked again by the evaluation
    v_tagged := v_tagged || ((r - 'department') || jsonb_build_object('dept', v_dept, 'notes', left(v_notes, 5000), 'problem', v_problem,
      'phone', case when length(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g')) between 10 and 13 then right(regexp_replace(r ->> 'phone', '\D', '', 'g'), 10) else r ->> 'phone' end,
      'whatsapp', case when length(regexp_replace(coalesce(r ->> 'whatsapp', ''), '\D', '', 'g')) between 10 and 13 then right(regexp_replace(r ->> 'whatsapp', '\D', '', 'g'), 10) else r ->> 'whatsapp' end,
      'rawDepartment', nullif(btrim(coalesce(r ->> 'department', '')), ''), 'rawNotes', nullif(btrim(coalesce(r ->> 'notes', '')), '')));
  end loop;

  for g in
    select x ->> 'dept' as dept, jsonb_agg(x order by (x ->> 'row')::int) as rows, count(*) as n
      from jsonb_array_elements(v_tagged) x group by 1 order by 1 nulls last
  loop
    v_hash := encode(sha256(convert_to(g.rows::text, 'UTF8')), 'hex');
    v_key := md5(v.id::text || ':' || p_batch_id || ':' || coalesce(g.dept, 'none'))::uuid;
    b := null;

    if not p_dry_run then
      -- one import at a time per department (the same lock as Upload Leads), so a retry waits for the first request and then finds it
      perform pg_advisory_xact_lock(hashtext('lead_upload_dept:' || coalesce(g.dept, 'none:' || v.id::text)));
      select * into b from public.lead_upload_batches
       where integration_id = v.id and request_key = p_batch_id and department_id is not distinct from g.dept::uuid;
      if b.id is not null then
        if b.content_hash <> v_hash then
          raise exception 'CONFLICT: This batch_id was already used with different rows. Use a new batch_id for new rows.' using errcode = 'P0001';
        end if;
        v_replayed := true;
        v_imports := v_imports || private.sa_bulk_import_json(b);
        v_results := v_results || private.sa_bulk_results(b.id);
        continue;
      end if;
    end if;

    -- rows with no usable department: refused (kept in the import history without a department)
    if g.dept is null then
      if p_dry_run then
        for e in select * from jsonb_array_elements(g.rows) loop
          v_results := v_results || jsonb_build_object('row', (e ->> 'row')::int, 'status', 'INVALID', 'message', e ->> 'problem');
        end loop;
      else
        insert into public.lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, status, invalid_count,
                                                completed_at, integration_id, source, request_key)
        values (null, null, v_key, v_file, 'GOOGLE_SHEET', v_hash, g.n, 'COMPLETED', g.n, now(), v.id, 'GOOGLE_SHEETS', p_batch_id) returning * into b;
        for e in select * from jsonb_array_elements(g.rows) loop
          insert into public.lead_upload_rows (batch_id, row_number, outcome, message, data)
          values (b.id, (e ->> 'row')::int, 'INVALID', left(e ->> 'problem', 500), e - 'dept' - 'problem');
        end loop;
        v_imports := v_imports || private.sa_bulk_import_json(b);
        v_results := v_results || private.sa_bulk_results(b.id);
      end if;
      continue;
    end if;

    -- a department: act as its Sales Department Head. No head = every row of this department is refused with the reason (nothing is saved).
    v_actor := null;
    v_actor_problem := null;
    begin
      v_actor := private.sa_bulk_actor(g.dept::uuid);
    exception when sqlstate 'P0001' then
      v_actor_problem := regexp_replace(sqlerrm, '^[A-Z_]+:\s*', '');
    end;
    if v_actor is null then
      for e in select * from jsonb_array_elements(g.rows) loop
        v_results := v_results || jsonb_build_object('row', (e ->> 'row')::int, 'status', 'INVALID', 'message', v_actor_problem);
      end loop;
      continue;
    end if;
    perform set_config('crm.lead_bulk_services_optional', 'on', true);

    if p_dry_run then
      v_eval := private.lead_upload_evaluate(g.rows, null);
      perform set_config('crm.lead_bulk_services_optional', '', true);
      for e in select * from jsonb_array_elements(v_eval) loop
        v_results := v_results || jsonb_build_object('row', (e ->> 'row')::int, 'status', case e ->> 'outcome' when 'NEW' then 'READY' else e ->> 'outcome' end,
          'message', e ->> 'message', 'owner_name', e ->> 'ownerName', 'duplicate_of', e ->> 'duplicateOf');
      end loop;
      continue;
    end if;

    insert into public.lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, integration_id, source, request_key)
    values (v_actor, g.dept::uuid, v_key, v_file, 'GOOGLE_SHEET', v_hash, g.n, v.id, 'GOOGLE_SHEETS', p_batch_id) returning * into b;

    v_eval := private.lead_upload_evaluate(g.rows, b.id);
    perform set_config('crm.lead_upload_batch', b.id::text, true);
    for e in select * from jsonb_array_elements(v_eval) loop
      select x - 'dept' into v_raw from jsonb_array_elements(g.rows) x where (x ->> 'row')::int = (e ->> 'row')::int limit 1;
      if e ->> 'outcome' = 'NEW' then
        begin
          v_codes := array(select jsonb_array_elements_text(e -> 'services'));
          if coalesce(array_length(v_codes, 1), 0) > 0 then
            -- the Add Lead function itself; the ownership trigger re-checks that the Department Head may give the lead to this owner
            v_id := public.create_lead((e -> 'fields') || jsonb_build_object('ownerId', e ->> 'ownerId', 'leadStatus', 'NEW'), v_codes);
          else
            insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone, whatsapp, email, city, address, business_category, lead_source, notes)
            values ((e ->> 'ownerId')::uuid, 'LEAD', 'NEW', e -> 'fields' ->> 'name', e -> 'fields' ->> 'company', e -> 'fields' ->> 'phone', e -> 'fields' ->> 'whatsapp',
                    e -> 'fields' ->> 'email', e -> 'fields' ->> 'city', e -> 'fields' ->> 'address', e -> 'fields' ->> 'businessCategory', e -> 'fields' ->> 'leadSource',
                    e -> 'fields' ->> 'notes')
            returning id into v_id;
            insert into public.customer_activities (customer_id, type, note)
            values (v_id, 'LEAD_CREATED', 'Lead added' || coalesce(' from ' || nullif(e -> 'fields' ->> 'leadSource', ''), ''));
            perform private.sync_lead_note(v_id, e -> 'fields' ->> 'notes');
          end if;
          insert into public.customer_activities (customer_id, type, note)
          values (v_id, 'LEAD_UPLOADED', left('Imported from Google Sheets (' || v.name || ', batch ' || p_batch_id || ')', 5000));
          select * into v_c from public.customers where id = v_id;
          select * into v_owner from public.profiles where id = v_c.owner_id;
          v_detail := jsonb_build_object('assignment', jsonb_build_object(
            'owner_id', v_c.owner_id, 'owner_name', v_owner.full_name, 'department_id', v_c.department_id, 'team_id', v_c.team_id,
            'team_lead_id', private.sa_team_lead(v_owner.id, v_owner.role), 'department_head_id', v_actor,
            'ceo_id', private.transfer_ceo_for(v_c.department_id, 'SALES'), 'created_via', 'GOOGLE_SHEETS',
            'integration_id', v.id, 'integration_name', v.name, 'assigned_at', now()));
          insert into public.lead_upload_rows (batch_id, row_number, outcome, customer_id, detail) values (b.id, (e ->> 'row')::int, 'CREATED', v_id, v_detail);
        exception when others then
          -- this row's lead (and anything it started) is rolled back; the reason is kept, without database details
          v_msg := case when sqlstate in ('P0001', '42501') then regexp_replace(sqlerrm, '^[A-Z_]+:\s*', '')
                        when sqlstate = '23505' then 'A customer or lead with this mobile number or e-mail already exists in the CRM.'
                        else 'This row could not be saved. Check its values and upload it again.' end;
          insert into public.lead_upload_rows (batch_id, row_number, outcome, message, data) values (b.id, (e ->> 'row')::int, 'FAILED', left(v_msg, 500), v_raw);
        end;
      else
        insert into public.lead_upload_rows (batch_id, row_number, outcome, message, data, detail)
        values (b.id, (e ->> 'row')::int, e ->> 'outcome', left(e ->> 'message', 500), v_raw,
                case when e ->> 'duplicateOf' is not null then jsonb_build_object('duplicateOf', e ->> 'duplicateOf') end);
      end if;
    end loop;
    perform set_config('crm.lead_upload_batch', '', true);
    perform set_config('crm.lead_bulk_services_optional', '', true);

    update public.lead_upload_batches set
      created_count = (select count(*) from public.lead_upload_rows x where x.batch_id = b.id and x.outcome = 'CREATED'),
      duplicate_count = (select count(*) from public.lead_upload_rows x where x.batch_id = b.id and x.outcome = 'DUPLICATE'),
      invalid_count = (select count(*) from public.lead_upload_rows x where x.batch_id = b.id and x.outcome = 'INVALID'),
      failed_count = (select count(*) from public.lead_upload_rows x where x.batch_id = b.id and x.outcome = 'FAILED')
    where id = b.id;
    -- the existing finish: COMPLETED, one summary notification to each employee given leads and to each Team Lead, and the audit entry
    perform public.lead_upload_finish(b.id);
    select * into b from public.lead_upload_batches where id = b.id;
    v_imports := v_imports || private.sa_bulk_import_json(b);
    v_results := v_results || private.sa_bulk_results(b.id);
  end loop;

  select jsonb_build_object('rows', count(*),
      'created', count(*) filter (where x ->> 'status' = 'CREATED'), 'ready', count(*) filter (where x ->> 'status' = 'READY'),
      'duplicates', count(*) filter (where x ->> 'status' = 'DUPLICATE'), 'invalid', count(*) filter (where x ->> 'status' = 'INVALID'),
      'failed', count(*) filter (where x ->> 'status' = 'FAILED'))
    into v_summary from jsonb_array_elements(v_results) x;
  insert into public.sales_automation_audit (integration_id, action, endpoint, rows_returned, detail, request_id, ip)
  values (v.id, case when p_dry_run then 'LEADS_VALIDATED' else 'LEADS_UPLOADED' end, 'leads/bulk', jsonb_array_length(p_rows),
          jsonb_build_object('batch_id', p_batch_id, 'replayed', v_replayed, 'summary', v_summary), left(p_meta ->> 'request_id', 80), left(p_meta ->> 'ip', 64));
  return jsonb_build_object('dry_run', p_dry_run, 'replayed', v_replayed, 'batch_id', p_batch_id, 'summary', v_summary, 'imports', v_imports,
    'results', (select coalesce(jsonb_agg(x order by (x ->> 'row')::int), '[]'::jsonb) from jsonb_array_elements(v_results) x));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Import history of one integration (never another integration's, never a manual upload)
-- ---------------------------------------------------------------------------
create or replace function public.sales_automation_lead_imports(p_key_hash text, p_filters jsonb default '{}'::jsonb, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  v_limit int := least(greatest(coalesce(nullif(p_filters ->> 'limit', '')::int, 20), 1), 100);
  v_page int := greatest(coalesce(nullif(p_filters ->> 'page', '')::int, 1), 1);
  v_total bigint;
  v_items jsonb;
begin
  v := private.sa_require(p_key_hash);
  if not v.allow_lead_upload then raise exception 'FORBIDDEN: This integration key may not upload leads.' using errcode = '42501'; end if;
  select count(*) into v_total from public.lead_upload_batches b where b.integration_id = v.id;
  select coalesce(jsonb_agg(private.sa_bulk_import_json(b) order by b.created_at desc, b.id), '[]'::jsonb) into v_items
    from (select * from public.lead_upload_batches x where x.integration_id = v.id order by x.created_at desc, x.id limit v_limit offset (v_page - 1) * v_limit) b;
  perform private.sa_log(v.id, 'READ', 'leads/bulk (history)', jsonb_array_length(v_items), p_filters, p_meta);
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'limit', v_limit, 'has_more', v_total > v_page::bigint * v_limit);
end $$;

-- one import: its numbers and every row with its result (the values of the rows that were not created are kept, to fix and send again)
create or replace function public.sales_automation_lead_import(p_key_hash text, p_import uuid, p_meta jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v public.sales_automation_integrations;
  b public.lead_upload_batches;
begin
  v := private.sa_require(p_key_hash);
  if not v.allow_lead_upload then raise exception 'FORBIDDEN: This integration key may not upload leads.' using errcode = '42501'; end if;
  select * into b from public.lead_upload_batches where id = p_import and integration_id = v.id;
  if b.id is null then raise exception 'NOT_FOUND: Import not found.' using errcode = 'P0001'; end if;
  perform private.sa_log(v.id, 'READ', 'leads/bulk (import)', b.total_rows, '{}'::jsonb, p_meta);
  return private.sa_bulk_import_json(b) || jsonb_build_object('rows', coalesce((
    select jsonb_agg(jsonb_build_object('row', r.row_number, 'status', r.outcome, 'message', r.message, 'lead_id', r.customer_id, 'lead_code', c.customer_code,
                                        'duplicate_of', r.detail ->> 'duplicateOf', 'assignment', r.detail -> 'assignment',
                                        'data', case when r.outcome <> 'CREATED' then coalesce(r.data, '{}'::jsonb) end) order by r.row_number)
      from public.lead_upload_rows r left join public.customers c on c.id = r.customer_id where r.batch_id = b.id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- 6. The Managing Director switches lead upload on or off for a key
-- ---------------------------------------------------------------------------
create or replace function private.sa_describe(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'name', i.name, 'status', i.status, 'key_hint', i.key_hint, 'rate_limit_per_minute', i.rate_limit_per_minute,
    'share_employee_email', i.share_employee_email, 'allow_lead_upload', i.allow_lead_upload, 'expires_at', i.expires_at, 'created_at', i.created_at, 'updated_at', i.updated_at,
    'key_rotated_at', i.key_rotated_at, 'last_used_at', i.last_used_at,
    'departments', coalesce((select jsonb_agg(jsonb_build_object('department_id', d.id, 'department_name', d.name) order by d.name)
                               from public.sales_automation_integration_departments x join public.departments d on d.id = x.department_id
                              where x.integration_id = i.id), '[]'::jsonb))
    from public.sales_automation_integrations i where i.id = p_id
$$;
revoke all on function private.sa_describe(uuid) from public, anon, authenticated;

create or replace function public.sales_automation_integration_set_lead_upload(p_id uuid, p_allow boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.sa_require_md();
  if p_allow is null then raise exception 'VALIDATION_ERROR: allow must be true or false.'; end if;
  update public.sales_automation_integrations set allow_lead_upload = p_allow, updated_at = now() where id = p_id;
  if not found then raise exception 'NOT_FOUND: Integration not found.'; end if;
  insert into public.sales_automation_audit (integration_id, actor_id, action, detail)
  values (p_id, auth.uid(), case when p_allow then 'LEAD_UPLOAD_ENABLED' else 'LEAD_UPLOAD_DISABLED' end, '{}'::jsonb);
  return private.sa_describe(p_id);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.sales_automation_leads_bulk(text, text, text, jsonb, boolean, jsonb), public.sales_automation_lead_imports(text, jsonb, jsonb),
  public.sales_automation_lead_import(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.sales_automation_leads_bulk(text, text, text, jsonb, boolean, jsonb), public.sales_automation_lead_imports(text, jsonb, jsonb),
  public.sales_automation_lead_import(text, uuid, jsonb) to service_role;
revoke all on function public.sales_automation_integration_set_lead_upload(uuid, boolean) from public, anon;
grant execute on function public.sales_automation_integration_set_lead_upload(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';

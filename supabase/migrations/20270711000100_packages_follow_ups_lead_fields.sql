-- =============================================================================
-- Sales pipeline, stage 4: packages and prices, follow-ups, and three more fields on a lead.
-- docs/LEAD_FOLLOW_UPS.md, docs/QUOTATION_CART_AND_PROPOSALS.md ("Packages and prices"), docs/PERSONAL_LEAD_SHEET.md
--
--   1. public.customers: alternate_phone, website, state (nullable). create_lead, update_lead and the personal Google Sheet upload fill them.
--   2. public.lead_follow_ups: the follow-ups of a lead, each with a date and time, a purpose, notes, a status and what happened.
--      public.customers.next_follow_up_at stays THE follow-up date every list, dashboard, reminder and report reads: it is always the earliest follow-up
--      that is still planned. A date written anywhere else (the lead form, a contact, a pitch, a field visit, a Telecaller) becomes a follow-up too, by trigger.
--   3. public.catalog_packages gets a form: catalog_package_save (add / edit), and a history of every price change (public.catalog_package_changes).
--      public.service_packages (the packages offered on Product Pitch, the board filter and the package report) is filled from the same list, by trigger,
--      for every package that has a CRM service. One list to keep, not two.
--
-- Not changed: who may see or work on a lead (private.can_view_customer / can_access_customer), who may manage prices (private.can_manage_catalog),
-- how a price or a quotation is worked out, any stored price, any lead's follow-up date.
--
-- Run after 20270709000300. Safe to run twice. The code works before it is run (the screens keep what they had), and the old code works after it.
-- Rollback: drop trigger customers_follow_up_ins, customers_follow_up_upd on public.customers;
--           drop trigger catalog_packages_changes, catalog_packages_service_package on public.catalog_packages. The tables and columns can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Alternate phone, website and state
-- ---------------------------------------------------------------------------
alter table public.customers add column if not exists alternate_phone text;
alter table public.customers add column if not exists website text;
alter table public.customers add column if not exists state text;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.customers'::regclass and conname = 'customers_more_details_check') then
    -- (not valid, then validated: the table is not locked for writing while it is read)
    alter table public.customers add constraint customers_more_details_check check (
      (alternate_phone is null or alternate_phone ~ '^[0-9+()/.\s-]{5,25}$') and (website is null or length(website) <= 300) and (state is null or length(state) <= 100)) not valid;
  end if;
end $$;
alter table public.customers validate constraint customers_more_details_check;
-- the same column grants as the other details of a lead; the row policies decide whose lead it is
grant select (alternate_phone, website, state), insert (alternate_phone, website, state), update (alternate_phone, website, state) on public.customers to authenticated;

-- (latest bodies: 20261228000100 and 20261022000100; only the three fields are new)
CREATE OR REPLACE FUNCTION public.create_lead(p_fields jsonb, p_services text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if coalesce(array_length(p_services, 1), 0) = 0 then
    raise exception 'VALIDATION_ERROR: Select at least one service.' using errcode = 'P0001';
  end if;
  insert into public.customers (
    owner_id, lifecycle_stage, lead_status, name, company, phone, whatsapp, email, city, address,
    business_category, lead_source, next_follow_up_at, expected_budget, notes, alternate_phone, website, state)
  values (
    (p_fields ->> 'ownerId')::uuid, 'LEAD', coalesce(p_fields ->> 'leadStatus', 'NEW'),
    p_fields ->> 'name', p_fields ->> 'company', p_fields ->> 'phone', p_fields ->> 'whatsapp',
    p_fields ->> 'email', p_fields ->> 'city', nullif(btrim(p_fields ->> 'address'), ''), p_fields ->> 'businessCategory', p_fields ->> 'leadSource',
    (p_fields ->> 'nextFollowUpAt')::timestamptz, (p_fields ->> 'expectedBudget')::numeric, p_fields ->> 'notes',
    nullif(btrim(p_fields ->> 'alternatePhone'), ''), nullif(btrim(p_fields ->> 'website'), ''), nullif(btrim(p_fields ->> 'state'), ''))
  returning id into v_id;
  perform private.set_customer_services(v_id, p_services);
  insert into public.customer_activities (customer_id, type, note)
  values (v_id, 'LEAD_CREATED', 'Lead added' || coalesce(' from ' || nullif(p_fields ->> 'leadSource', ''), ''));
  perform private.sync_lead_note(v_id, p_fields ->> 'notes');
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.update_lead(p_id uuid, p_fields jsonb, p_services text[] DEFAULT NULL::text[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_old public.customers;
  v_new public.customers;
begin
  select * into v_old from public.customers where id = p_id;
  if v_old.id is null then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  if v_old.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  if p_services is not null and coalesce(array_length(p_services, 1), 0) = 0 then
    raise exception 'VALIDATION_ERROR: Select at least one service.' using errcode = 'P0001';
  end if;

  update public.customers set
    name = case when p_fields ? 'name' then p_fields ->> 'name' else name end,
    company = case when p_fields ? 'company' then p_fields ->> 'company' else company end,
    phone = case when p_fields ? 'phone' then p_fields ->> 'phone' else phone end,
    whatsapp = case when p_fields ? 'whatsapp' then p_fields ->> 'whatsapp' else whatsapp end,
    email = case when p_fields ? 'email' then p_fields ->> 'email' else email end,
    city = case when p_fields ? 'city' then p_fields ->> 'city' else city end,
    address = case when p_fields ? 'address' then nullif(btrim(p_fields ->> 'address'), '') else address end,
    business_category = case when p_fields ? 'businessCategory' then p_fields ->> 'businessCategory' else business_category end,
    lead_source = case when p_fields ? 'leadSource' then p_fields ->> 'leadSource' else lead_source end,
    lead_status = case when p_fields ? 'leadStatus' then p_fields ->> 'leadStatus' else lead_status end,
    next_follow_up_at = case when p_fields ? 'nextFollowUpAt' then (p_fields ->> 'nextFollowUpAt')::timestamptz else next_follow_up_at end,
    expected_budget = case when p_fields ? 'expectedBudget' then (p_fields ->> 'expectedBudget')::numeric else expected_budget end,
    notes = case when p_fields ? 'notes' then p_fields ->> 'notes' else notes end,
    alternate_phone = case when p_fields ? 'alternatePhone' then nullif(btrim(p_fields ->> 'alternatePhone'), '') else alternate_phone end,
    website = case when p_fields ? 'website' then nullif(btrim(p_fields ->> 'website'), '') else website end,
    state = case when p_fields ? 'state' then nullif(btrim(p_fields ->> 'state'), '') else state end
  where id = p_id
  returning * into v_new;
  if v_new.id is null then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;

  perform private.set_customer_services(p_id, p_services);
  if p_fields ? 'notes' then
    perform private.sync_lead_note(p_id, p_fields ->> 'notes');
  end if;
  if v_new.lead_status is distinct from v_old.lead_status then
    insert into public.customer_activities (customer_id, type, note)
    values (p_id, 'STATUS_' || v_new.lead_status, coalesce(nullif(p_fields ->> 'activityNote', ''),
            'Status changed to ' || initcap(replace(v_new.lead_status, '_', ' '))));
  end if;
end $function$;

-- the personal Google Sheet upload (latest body 20270709000200; only the three fields are new). The values also stay in the lead's notes, as before.
CREATE OR REPLACE FUNCTION public.personal_sheet_apply(p_key_hash text, p_upload uuid, p_sheet text, p_rows jsonb, p_last boolean DEFAULT false, p_dry boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
              v_id := public.create_lead((e -> 'fields') || jsonb_build_object('ownerId', e ->> 'ownerId', 'leadStatus', 'NEW',
                'alternatePhone', r -> 'details' ->> 'altPhone', 'website', r -> 'details' ->> 'website', 'state', r -> 'details' ->> 'state'), v_codes);
            else
              insert into public.customers (owner_id, lifecycle_stage, lead_status, name, company, phone, email, city, address, business_category, lead_source, notes, alternate_phone, website, state)
              values ((e ->> 'ownerId')::uuid, 'LEAD', 'NEW', e -> 'fields' ->> 'name', e -> 'fields' ->> 'company', e -> 'fields' ->> 'phone', e -> 'fields' ->> 'email',
                      e -> 'fields' ->> 'city', e -> 'fields' ->> 'address', e -> 'fields' ->> 'businessCategory', e -> 'fields' ->> 'leadSource', e -> 'fields' ->> 'notes',
                      nullif(btrim(r -> 'details' ->> 'altPhone'), ''), nullif(btrim(r -> 'details' ->> 'website'), ''), nullif(btrim(r -> 'details' ->> 'state'), ''))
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
end $function$;
revoke all on function public.personal_sheet_apply(text, uuid, text, jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.personal_sheet_apply(text, uuid, text, jsonb, boolean, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Follow-ups
-- ---------------------------------------------------------------------------
create table if not exists public.lead_follow_ups (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  due_at timestamptz not null,
  purpose text not null default 'GENERAL'
    check (purpose in ('GENERAL', 'CALL_BACK', 'SEND_DETAILS', 'DEMO', 'MEETING', 'QUOTATION', 'PRICE', 'PAYMENT', 'DOCUMENTS')),
  notes text check (notes is null or length(notes) <= 2000),
  -- PLANNED (overdue is a planned one whose time has passed), DONE the customer was reached, NO_ANSWER they were not, CANCELLED not needed any more
  status text not null default 'PLANNED' check (status in ('PLANNED', 'DONE', 'NO_ANSWER', 'CANCELLED')),
  outcome text check (outcome is null or length(outcome) <= 2000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  closed_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((status = 'PLANNED') = (closed_at is null))
);
create index if not exists lead_follow_ups_customer_idx on public.lead_follow_ups (customer_id, due_at desc);
-- one planned follow-up per lead and time: a double click or a retry cannot plan it twice
create unique index if not exists lead_follow_ups_planned_key on public.lead_follow_ups (customer_id, due_at) where status = 'PLANNED';
create index if not exists lead_follow_ups_closed_idx on public.lead_follow_ups (closed_at desc) where status <> 'PLANNED';
alter table public.lead_follow_ups enable row level security;
revoke all on public.lead_follow_ups from public, anon, authenticated;

create or replace function private.follow_up_purpose_label(p text)
returns text language sql immutable set search_path = '' as $$
  select case p when 'CALL_BACK' then 'Call back' when 'SEND_DETAILS' then 'Send details' when 'DEMO' then 'Demo' when 'MEETING' then 'Meeting or visit'
    when 'QUOTATION' then 'Quotation' when 'PRICE' then 'Price discussion' when 'PAYMENT' then 'Payment' when 'DOCUMENTS' then 'Collect documents' else 'General follow-up' end
$$;
revoke all on function private.follow_up_purpose_label(text) from public, anon, authenticated;

create or replace function private.follow_up_when(p timestamptz)
returns text language sql stable set search_path = '' as $$ select to_char(p at time zone 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM') $$;
revoke all on function private.follow_up_when(timestamptz) from public, anon, authenticated;

-- the lead's follow-up date = its earliest planned follow-up
create or replace function private.lead_follow_up_sync(p_customer uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('crm.follow_up_sync', 'on', true);
  update public.customers c set next_follow_up_at = n.due_at
    from (select min(f.due_at) as due_at from public.lead_follow_ups f where f.customer_id = p_customer and f.status = 'PLANNED') n
   where c.id = p_customer and c.next_follow_up_at is distinct from n.due_at;
  perform set_config('crm.follow_up_sync', '', true);
end $$;
revoke all on function private.lead_follow_up_sync(uuid) from public, anon, authenticated;

-- A follow-up date written on the lead itself (the lead form, a contact, a pitch, a field visit, a Telecaller, an import): keep the list in step.
--   a new date      the follow-up that was planned for the old date moves to it. When it came with a contact or a pitch and the old one was due by today,
--                   that contact WAS the follow-up: the old one is closed with what was said, and the next one is planned.
--   no date         the follow-up of the old date is cancelled.
create or replace function private.tg_customer_follow_up()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_was timestamptz;
  v_old public.lead_follow_ups;
  v_note text;
  v_said text;
  v_status text;
begin
  if coalesce(current_setting('crm.follow_up_sync', true), '') = 'on' or new.lifecycle_stage not in ('LEAD', 'POTENTIAL') then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.lifecycle_stage in ('LEAD', 'POTENTIAL') then v_was := old.next_follow_up_at; end if;
  if v_was is not null then
    select * into v_old from public.lead_follow_ups where customer_id = new.id and status = 'PLANNED' and due_at = v_was for update;
  end if;

  if new.next_follow_up_at is null then
    update public.lead_follow_ups set status = 'CANCELLED', closed_at = now(), closed_by = private.my_id(), updated_at = now() where id = v_old.id;
  elsif not exists (select 1 from public.lead_follow_ups where customer_id = new.id and status = 'PLANNED' and due_at = new.next_follow_up_at) then
    if tg_op = 'UPDATE' then
      -- the contact or the pitch this date came with: saved a moment ago, in this same transaction
      select x.note, x.said, x.status into v_note, v_said, v_status from (
        select i.next_action as note, i.summary as said, case when i.outcome in ('NO_ANSWER', 'BUSY', 'NOT_REACHABLE', 'WRONG_NUMBER') then 'NO_ANSWER' else 'DONE' end as status
          from public.lead_interactions i where i.customer_id = new.id and i.next_action_at = new.next_follow_up_at and i.occurred_at >= now()
        union all
        select h.next_action, coalesce(h.customer_response, h.next_action), 'DONE'
          from public.lead_pitch_history h where h.customer_id = new.id and h.follow_up_at = new.next_follow_up_at and h.created_at >= now()) x limit 1;
    end if;
    if v_old.id is not null and v_status is not null and (v_old.due_at at time zone 'Asia/Kolkata')::date <= (now() at time zone 'Asia/Kolkata')::date then
      update public.lead_follow_ups set status = v_status, outcome = left(v_said, 2000), closed_at = now(), closed_by = private.my_id(), updated_at = now() where id = v_old.id;
      v_old := null;
    end if;
    if v_old.id is not null then
      update public.lead_follow_ups set due_at = new.next_follow_up_at, notes = coalesce(v_note, notes), updated_at = now() where id = v_old.id;
    else
      insert into public.lead_follow_ups (customer_id, due_at, notes, created_by) values (new.id, new.next_follow_up_at, v_note, private.my_id());
    end if;
  end if;
  perform private.lead_follow_up_sync(new.id);   -- another follow-up may be planned earlier
  return null;
end $$;
revoke all on function private.tg_customer_follow_up() from public, anon, authenticated;
drop trigger if exists customers_follow_up_ins on public.customers;
create trigger customers_follow_up_ins after insert on public.customers for each row
  when (new.next_follow_up_at is not null) execute function private.tg_customer_follow_up();
drop trigger if exists customers_follow_up_upd on public.customers;
create trigger customers_follow_up_upd after update of next_follow_up_at, lifecycle_stage on public.customers for each row
  when (old.next_follow_up_at is distinct from new.next_follow_up_at or (old.lifecycle_stage is distinct from new.lifecycle_stage and new.lifecycle_stage in ('LEAD', 'POTENTIAL')))
  execute function private.tg_customer_follow_up();

-- the follow-up dates that open leads already have become follow-ups (no lead is changed)
insert into public.lead_follow_ups (customer_id, due_at)
select c.id, c.next_follow_up_at from public.customers c
 where c.next_follow_up_at is not null and c.lifecycle_stage in ('LEAD', 'POTENTIAL')
   and not exists (select 1 from public.lead_follow_ups f where f.customer_id = c.id and f.status = 'PLANNED')
on conflict do nothing;

create or replace function private.follow_up_due(p text, p_what text)
returns timestamptz language plpgsql stable set search_path = '' as $$
declare v timestamptz;
begin
  begin
    -- a written date and time WITH its time zone: the server's own zone must never decide what "10:00" means
    if coalesce(p, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}:?[0-9]{2})$' then raise exception 'bad date'; end if;
    v := p::timestamptz;
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter the date and time of the %.', p_what using errcode = 'P0001';
  end;
  if v < now() - interval '5 minutes' or v > now() + interval '366 days' then
    raise exception 'VALIDATION_ERROR: Choose a date and time for the % from now to a year ahead.', p_what using errcode = 'P0001';
  end if;
  return v;
end $$;
revoke all on function private.follow_up_due(text, text) from public, anon, authenticated;

-- the lead, locked, when the caller may work on it and it can still have follow-ups
create or replace function private.follow_up_lead(p_customer uuid)
returns public.customers language plpgsql security definer set search_path = '' as $$
declare c public.customers := private.lock_accessible_customer(p_customer);
begin
  if c.lifecycle_stage not in ('LEAD', 'POTENTIAL') then
    raise exception 'CONFLICT: Follow-ups are planned while the lead is a lead or a potential customer.' using errcode = 'P0001';
  end if;
  if c.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  return c;
end $$;
revoke all on function private.follow_up_lead(uuid) from public, anon, authenticated;

create or replace function private.follow_up_add(p_customer uuid, p_due timestamptz, p_purpose text, p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_purpose is null or p_purpose not in ('GENERAL', 'CALL_BACK', 'SEND_DETAILS', 'DEMO', 'MEETING', 'QUOTATION', 'PRICE', 'PAYMENT', 'DOCUMENTS') then
    raise exception 'VALIDATION_ERROR: Choose the purpose of the follow-up.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'VALIDATION_ERROR: Keep the notes within 2000 characters.' using errcode = 'P0001'; end if;
  if (select count(*) from public.lead_follow_ups where customer_id = p_customer and status = 'PLANNED') >= 20 then
    raise exception 'VALIDATION_ERROR: This lead already has 20 planned follow-ups. Close some of them first.' using errcode = 'P0001';
  end if;
  insert into public.lead_follow_ups (customer_id, due_at, purpose, notes, created_by) values (p_customer, p_due, p_purpose, p_notes, private.my_id())
  on conflict do nothing returning id into v_id;
  if v_id is null then raise exception 'CONFLICT: This lead already has a follow-up planned for that time.' using errcode = 'P0001'; end if;
  perform private.log_customer_activity(p_customer, 'FOLLOW_UP_PLANNED',
    left('Follow-up planned for ' || private.follow_up_when(p_due) || ' · ' || private.follow_up_purpose_label(p_purpose) || coalesce(': ' || p_notes, ''), 300));
  return v_id;
end $$;
revoke all on function private.follow_up_add(uuid, timestamptz, text, text) from public, anon, authenticated;

-- Plan a follow-up (p_id null) or change a planned one: { dueAt, purpose, notes }.
create or replace function public.lead_follow_up_save(p_lead uuid, p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers := private.follow_up_lead(p_lead);
  f public.lead_follow_ups;
  v_due timestamptz;
  v_purpose text;
  v_notes text;
  v_id uuid;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the follow-up.' using errcode = 'P0001'; end if;
  if p_id is null then
    v_id := private.follow_up_add(p_lead, private.follow_up_due(p ->> 'dueAt', 'follow-up'), p ->> 'purpose', nullif(btrim(coalesce(p ->> 'notes', '')), ''));
  else
    select * into f from public.lead_follow_ups where id = p_id and customer_id = p_lead for update;
    if f.id is null then raise exception 'NOT_FOUND: Follow-up not found.' using errcode = 'P0001'; end if;
    if f.status <> 'PLANNED' then raise exception 'CONFLICT: This follow-up is already closed.' using errcode = 'P0001'; end if;
    v_due := f.due_at;
    -- an overdue one may keep its time while its notes are corrected
    if p ? 'dueAt' then
      begin v_due := (p ->> 'dueAt')::timestamptz; exception when others then v_due := null; end;
      if v_due is distinct from f.due_at then v_due := private.follow_up_due(p ->> 'dueAt', 'follow-up'); end if;
    end if;
    v_purpose := case when p ? 'purpose' then p ->> 'purpose' else f.purpose end;
    v_notes := case when p ? 'notes' then nullif(btrim(coalesce(p ->> 'notes', '')), '') else f.notes end;
    if v_purpose is null or v_purpose not in ('GENERAL', 'CALL_BACK', 'SEND_DETAILS', 'DEMO', 'MEETING', 'QUOTATION', 'PRICE', 'PAYMENT', 'DOCUMENTS') then
      raise exception 'VALIDATION_ERROR: Choose the purpose of the follow-up.' using errcode = 'P0001';
    end if;
    if length(coalesce(v_notes, '')) > 2000 then raise exception 'VALIDATION_ERROR: Keep the notes within 2000 characters.' using errcode = 'P0001'; end if;
    if exists (select 1 from public.lead_follow_ups where customer_id = p_lead and status = 'PLANNED' and due_at = v_due and id <> p_id) then
      raise exception 'CONFLICT: This lead already has a follow-up planned for that time.' using errcode = 'P0001';
    end if;
    v_id := p_id;
    if (v_due, v_purpose, v_notes) is distinct from (f.due_at, f.purpose, f.notes) then
      update public.lead_follow_ups set due_at = v_due, purpose = v_purpose, notes = v_notes, updated_at = now() where id = p_id;
      if v_due is distinct from f.due_at then
        perform private.log_customer_activity(p_lead, 'FOLLOW_UP_MOVED', 'Follow-up moved from ' || private.follow_up_when(f.due_at) || ' to ' || private.follow_up_when(v_due));
      end if;
    end if;
  end if;
  perform private.lead_follow_up_sync(p_lead);
  perform private.write_audit(case when p_id is null then 'FOLLOW_UP_PLANNED' else 'FOLLOW_UP_CHANGED' end, 'customer', p_lead, c.department_id, c.team_id,
    (select jsonb_build_object('follow_up_id', x.id, 'due_at', x.due_at, 'purpose', x.purpose, 'was_due_at', f.due_at) from public.lead_follow_ups x where x.id = v_id));
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.lead_follow_up_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.lead_follow_up_save(uuid, uuid, jsonb) to authenticated;

-- The follow-up was made: { channel, outcome, summary, next?: { dueAt, purpose, notes } }. What was said goes into the contact history through the one function
-- that writes it (it checks the channel, the outcome and the note, and moves a New lead to Contacted); the next follow-up is planned in the same step.
create or replace function public.lead_follow_up_close(p_lead uuid, p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers := private.follow_up_lead(p_lead);
  f public.lead_follow_ups;
  n jsonb := p -> 'next';
  v_due timestamptz;
  v_status text;
begin
  select * into f from public.lead_follow_ups where id = p_id and customer_id = p_lead for update;
  if f.id is null then raise exception 'NOT_FOUND: Follow-up not found.' using errcode = 'P0001'; end if;
  if f.status <> 'PLANNED' then raise exception 'CONFLICT: This follow-up is already closed.' using errcode = 'P0001'; end if;
  if jsonb_typeof(n) = 'object' then v_due := private.follow_up_due(n ->> 'dueAt', 'next follow-up'); end if;
  v_status := case when upper(btrim(coalesce(p ->> 'outcome', ''))) in ('NO_ANSWER', 'BUSY', 'NOT_REACHABLE', 'WRONG_NUMBER') then 'NO_ANSWER' else 'DONE' end;
  update public.lead_follow_ups set status = v_status, outcome = left(btrim(p ->> 'summary'), 2000), closed_at = now(), closed_by = private.my_id(), updated_at = now() where id = p_id;
  if v_due is not null then
    perform private.follow_up_add(p_lead, v_due, n ->> 'purpose', nullif(btrim(coalesce(n ->> 'notes', '')), ''));
  end if;
  perform private.lead_follow_up_sync(p_lead);
  perform public.lead_interaction_add(p_lead, jsonb_build_object('channel', p ->> 'channel', 'outcome', p ->> 'outcome', 'summary', p ->> 'summary',
    'nextAction', case when v_due is not null then left(private.follow_up_purpose_label(n ->> 'purpose') || coalesce(': ' || nullif(btrim(n ->> 'notes'), ''), ''), 500) end,
    'nextActionAt', case when v_due is not null then to_char(v_due at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end));
  perform private.write_audit('FOLLOW_UP_CLOSED', 'customer', p_lead, c.department_id, c.team_id, jsonb_build_object('follow_up_id', p_id, 'status', v_status, 'due_at', f.due_at, 'next', v_due));
  return jsonb_build_object('id', p_id, 'status', v_status);
end $$;
revoke all on function public.lead_follow_up_close(uuid, uuid, jsonb) from public, anon;
grant execute on function public.lead_follow_up_close(uuid, uuid, jsonb) to authenticated;

-- Not needed any more. A second click changes nothing.
create or replace function public.lead_follow_up_cancel(p_lead uuid, p_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers := private.follow_up_lead(p_lead);
  f public.lead_follow_ups;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if length(coalesce(v_reason, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the reason within 500 characters.' using errcode = 'P0001'; end if;
  select * into f from public.lead_follow_ups where id = p_id and customer_id = p_lead for update;
  if f.id is null then raise exception 'NOT_FOUND: Follow-up not found.' using errcode = 'P0001'; end if;
  if f.status = 'CANCELLED' then return jsonb_build_object('id', p_id, 'status', 'CANCELLED'); end if;
  if f.status <> 'PLANNED' then raise exception 'CONFLICT: This follow-up is already closed.' using errcode = 'P0001'; end if;
  update public.lead_follow_ups set status = 'CANCELLED', outcome = v_reason, closed_at = now(), closed_by = private.my_id(), updated_at = now() where id = p_id;
  perform private.lead_follow_up_sync(p_lead);
  perform private.log_customer_activity(p_lead, 'FOLLOW_UP_CANCELLED', left('Follow-up of ' || private.follow_up_when(f.due_at) || ' cancelled' || coalesce(': ' || v_reason, ''), 600));
  perform private.write_audit('FOLLOW_UP_CLOSED', 'customer', p_lead, c.department_id, c.team_id, jsonb_build_object('follow_up_id', p_id, 'status', 'CANCELLED', 'due_at', f.due_at));
  return jsonb_build_object('id', p_id, 'status', 'CANCELLED');
end $$;
revoke all on function public.lead_follow_up_cancel(uuid, uuid, text) from public, anon;
grant execute on function public.lead_follow_up_cancel(uuid, uuid, text) to authenticated;

-- The follow-ups of one lead: the planned ones first (earliest first), then the closed ones (latest first).
create or replace function public.lead_follow_ups_get(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.customers;
begin
  if not private.can_view_customer(p_lead) then raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001'; end if;
  select * into c from public.customers where id = p_lead;
  return jsonb_build_object(
    'canEdit', c.lifecycle_stage in ('LEAD', 'POTENTIAL') and c.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' and private.can_access_customer(p_lead),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'dueAt', f.due_at, 'purpose', f.purpose, 'notes', f.notes, 'status', f.status, 'outcome', f.outcome,
                                          'by', b.full_name, 'closedBy', x.full_name, 'closedAt', f.closed_at)
                       order by f.status <> 'PLANNED', case when f.status = 'PLANNED' then f.due_at end, f.closed_at desc)
        from (select * from public.lead_follow_ups where customer_id = p_lead order by status <> 'PLANNED', closed_at desc limit 100) f
        left join public.profiles b on b.id = f.created_by left join public.profiles x on x.id = f.closed_by), '[]'::jsonb));
end $$;
revoke all on function public.lead_follow_ups_get(uuid) from public, anon;
grant execute on function public.lead_follow_ups_get(uuid) to authenticated;

-- "My follow-ups": what the caller has to do, over the leads they may work on. view: OVERDUE (before today), TODAY, UPCOMING, CLOSED (the last 90 days).
create or replace function private.follow_up_rows(p jsonb, p_open boolean)
returns table (id uuid, customer_id uuid, due_at timestamptz, purpose text, notes text, status text, outcome text, closed_at timestamptz, closed_by uuid,
               name text, company text, phone text, lifecycle_stage text, owner_id uuid)
language sql stable security definer set search_path = '' as $$
  with me as (
    select (select private.my_role()) as role, (select private.my_department_id()) as dept, (select private.my_team_id()) as team, (select private.my_id()) as id)
  select f.id, f.customer_id, f.due_at, f.purpose, f.notes, f.status, f.outcome, f.closed_at, f.closed_by, c.name, c.company, c.phone, c.lifecycle_stage, c.owner_id
    from public.lead_follow_ups f join public.customers c on c.id = f.customer_id cross join me
   where (case when p_open then f.status = 'PLANNED' and c.lifecycle_stage in ('LEAD', 'POTENTIAL') else f.status <> 'PLANNED' and f.closed_at > now() - interval '90 days' end)
     -- the same rule as private.can_access_customer(c.id), on the row
     and (me.role = 'SUPER_ADMIN'
       or (me.role = 'DEPARTMENT_HEAD' and c.department_id = me.dept)
       or (me.role = 'TEAM_HEAD' and c.team_id = me.team and (c.owner_id is null or c.owner_id = me.id or c.owner_id in (select private.led_owner_ids())))
       or (me.role = 'TEAM_MEMBER' and c.owner_id = me.id))
     and (nullif(p ->> 'departmentId', '') is null or c.department_id = (p ->> 'departmentId')::uuid)
     and (nullif(p ->> 'purpose', '') is null or f.purpose = p ->> 'purpose')
$$;
revoke all on function private.follow_up_rows(jsonb, boolean) from public, anon, authenticated;

create or replace function public.lead_follow_ups_list(p jsonb default '{}'::jsonb, p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb := coalesce(p, '{}'::jsonb);
  v_view text;
  v_owner uuid;
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_today timestamptz := ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
  v_tomorrow timestamptz := v_today + interval '1 day';
  v_total bigint;
  v_items jsonb;
  v_counts jsonb;
  v_owners jsonb;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in to see the follow-ups.' using errcode = '42501'; end if;
  if jsonb_typeof(v) <> 'object' then raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = 'P0001'; end if;
  v_view := coalesce(nullif(v ->> 'view', ''), 'TODAY');
  if v_view not in ('OVERDUE', 'TODAY', 'UPCOMING', 'CLOSED') then raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = 'P0001'; end if;
  v_owner := nullif(v ->> 'ownerId', '')::uuid;

  -- the planned ones once: the three counts, and whose they are (for the employee filter of a manager)
  with r as materialized (select x.owner_id, x.due_at from private.follow_up_rows(v, true) x)
  select jsonb_build_object('overdue', count(*) filter (where r.due_at < v_today), 'today', count(*) filter (where r.due_at >= v_today and r.due_at < v_tomorrow),
                            'upcoming', count(*) filter (where r.due_at >= v_tomorrow)) into v_counts
    from r where v_owner is null or r.owner_id = v_owner;
  select coalesce(jsonb_agg(jsonb_build_object('id', o.owner_id, 'fullName', pr.full_name, 'open', o.n) order by pr.full_name), '[]'::jsonb) into v_owners
    from (select x.owner_id, count(*) as n from private.follow_up_rows(v, true) x where x.owner_id is not null group by x.owner_id) o join public.profiles pr on pr.id = o.owner_id;

  with r as materialized (
    select x.* from private.follow_up_rows(v, v_view <> 'CLOSED') x
     where (v_owner is null or x.owner_id = v_owner)
       and case v_view when 'OVERDUE' then x.due_at < v_today when 'TODAY' then x.due_at >= v_today and x.due_at < v_tomorrow when 'UPCOMING' then x.due_at >= v_tomorrow else true end),
  one_page as (select r.* from r order by case when v_view = 'CLOSED' then r.closed_at end desc nulls last, r.due_at, r.id limit v_size offset (v_page - 1) * v_size)
  select (select count(*) from r), coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'leadId', g.customer_id, 'leadName', g.name, 'company', g.company, 'phone', g.phone,
           'lifecycleStage', g.lifecycle_stage, 'owner', case when o.id is not null then jsonb_build_object('id', o.id, 'fullName', o.full_name) end,
           'dueAt', g.due_at, 'purpose', g.purpose, 'notes', g.notes, 'status', g.status, 'outcome', g.outcome, 'closedAt', g.closed_at, 'closedBy', k.full_name)
           order by case when v_view = 'CLOSED' then g.closed_at end desc nulls last, g.due_at, g.id), '[]'::jsonb)
    into v_total, v_items
    from one_page g left join public.profiles o on o.id = g.owner_id left join public.profiles k on k.id = g.closed_by;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size, 'counts', v_counts, 'owners', v_owners);
end $$;
revoke all on function public.lead_follow_ups_list(jsonb, integer, integer) from public, anon;
grant execute on function public.lead_follow_ups_list(jsonb, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Packages and prices
-- ---------------------------------------------------------------------------
-- every change of what a package costs or whether it is sold: who, when, before, after and why. Written by trigger, so the workbook import is in it too.
create table if not exists public.catalog_package_changes (
  id bigint generated always as identity primary key,
  package_id text not null references public.catalog_packages (package_id) on delete cascade,
  before jsonb,
  after jsonb not null,
  reason text check (reason is null or length(reason) <= 500),
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists catalog_package_changes_package_idx on public.catalog_package_changes (package_id, id desc);
alter table public.catalog_package_changes enable row level security;
revoke all on public.catalog_package_changes from public, anon, authenticated;

create or replace function private.tg_catalog_package_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_after jsonb := jsonb_build_object('price', new.price, 'gstRate', new.gst_rate, 'maxDiscountPct', new.max_discount_pct, 'isActive', new.is_active);
  v_before jsonb;
begin
  if tg_op = 'UPDATE' then
    v_before := jsonb_build_object('price', old.price, 'gstRate', old.gst_rate, 'maxDiscountPct', old.max_discount_pct, 'isActive', old.is_active);
    if v_before = v_after then return null; end if;
  end if;
  insert into public.catalog_package_changes (package_id, before, after, reason, changed_by)
  values (new.package_id, v_before, v_after, nullif(current_setting('crm.catalog_reason', true), ''), private.my_id());
  return null;
end $$;
revoke all on function private.tg_catalog_package_changes() from public, anon, authenticated;
drop trigger if exists catalog_packages_changes on public.catalog_packages;
create trigger catalog_packages_changes after insert or update on public.catalog_packages for each row execute function private.tg_catalog_package_changes();

-- the copy of a catalogue package that Product Pitch, the board's package filter and the package report use
alter table public.service_packages add column if not exists catalog_package_id text references public.catalog_packages (package_id) on delete cascade;
create unique index if not exists service_packages_catalog_key on public.service_packages (catalog_package_id) where catalog_package_id is not null;

create or replace function private.catalog_plan_text(k public.catalog_packages)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(btrim(k.plan_label), ''), case k.plan when 'MONTHLY' then 'Monthly' when 'SEMI_ANNUAL' then 'Semi-annual' when 'ANNUAL' then 'Annual' when 'ONE_TIME' then 'One-time'
    when 'PER_TEMPLATE' then 'Per template' when 'QUANTITY' then 'Per unit' else 'Recharge' end)
$$;
revoke all on function private.catalog_plan_text(public.catalog_packages) from public, anon, authenticated;

create or replace function private.catalog_service_package_sync(k public.catalog_packages)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_offered boolean := k.service_code is not null and k.purchasable and k.plan <> 'RECHARGE' and exists (select 1 from public.crm_services s where s.code = k.service_code);
  v_name text;
  v_freq text := case k.plan when 'MONTHLY' then 'MONTHLY' when 'SEMI_ANNUAL' then 'HALF_YEARLY' when 'ANNUAL' then 'YEARLY' when 'ONE_TIME' then 'ONE_TIME' end;
begin
  if not v_offered then
    -- kept, because leads may already name it; it is only no longer offered
    update public.service_packages set is_active = false, updated_at = now() where catalog_package_id = k.package_id and is_active;
    return;
  end if;
  v_name := left(btrim(k.service_name) || ' - ' || private.catalog_plan_text(k), 120);
  if exists (select 1 from public.service_packages x where x.service_code = k.service_code and lower(btrim(x.name)) = lower(btrim(v_name)) and x.catalog_package_id is distinct from k.package_id) then
    v_name := left(v_name, 118 - length(k.package_id) - 1) || ' (' || k.package_id || ')';   -- two packages with one name: the package ID tells them apart
  end if;
  insert into public.service_packages (service_code, name, description, default_price, billing_frequency, is_active, sort_order, created_by, catalog_package_id)
  values (k.service_code, v_name, k.description, round(k.price), v_freq, k.is_active, k.sort_order, private.my_id(), k.package_id)
  on conflict (catalog_package_id) where catalog_package_id is not null do update
    set service_code = excluded.service_code, name = excluded.name, description = excluded.description, default_price = excluded.default_price,
        billing_frequency = excluded.billing_frequency, is_active = excluded.is_active, sort_order = excluded.sort_order, updated_at = now()
  where (service_packages.service_code, service_packages.name, service_packages.description, service_packages.default_price, service_packages.billing_frequency, service_packages.is_active, service_packages.sort_order)
     is distinct from (excluded.service_code, excluded.name, excluded.description, excluded.default_price, excluded.billing_frequency, excluded.is_active, excluded.sort_order);
end $$;
revoke all on function private.catalog_service_package_sync(public.catalog_packages) from public, anon, authenticated;

create or replace function private.tg_catalog_service_package()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.catalog_service_package_sync(new);
  return null;
end $$;
revoke all on function private.tg_catalog_service_package() from public, anon, authenticated;
drop trigger if exists catalog_packages_service_package on public.catalog_packages;
create trigger catalog_packages_service_package after insert or update on public.catalog_packages for each row execute function private.tg_catalog_service_package();
do $$
declare k public.catalog_packages;
begin
  for k in select * from public.catalog_packages where service_code is not null order by sort_order, package_id loop
    perform private.catalog_service_package_sync(k);
  end loop;
end $$;

-- Add a package (p_package null) or change one. Same people as the import and the price confirmation: private.can_manage_catalog.
-- p: { packageId?, category, serviceName, serviceCode, plan, planLabel, unitLabel, description, price, gstRate, maxDiscountPct, isActive, reason, sameService? }
-- sameService: give the CRM service to the other packages with the same service name too (a service usually has several plans).
create or replace function public.catalog_package_save(p_package text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k public.catalog_packages;
  n public.catalog_packages;
  v_others integer := 0;
  v_reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
begin
  if not private.can_manage_catalog() then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can manage packages and prices.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the package details.' using errcode = 'P0001'; end if;
  if p_package is not null then
    select * into k from public.catalog_packages where package_id = p_package for update;
    if k.package_id is null then raise exception 'NOT_FOUND: Package not found.' using errcode = 'P0001'; end if;
    if not k.purchasable then raise exception 'VALIDATION_ERROR: % is a pricing policy, not a package that can be sold.', k.package_id using errcode = 'P0001'; end if;
    n := k;
  else
    n.package_id := coalesce(nullif(btrim(coalesce(p ->> 'packageId', '')), ''), 'PKG-' || upper(substr(md5(gen_random_uuid()::text), 1, 8)));
    if n.package_id !~ '^[A-Za-z0-9][A-Za-z0-9._/ -]{0,59}$' then raise exception 'VALIDATION_ERROR: The package ID can have letters, digits, spaces and . _ / -' using errcode = 'P0001'; end if;
    if exists (select 1 from public.catalog_packages where lower(package_id) = lower(n.package_id)) then
      raise exception 'CONFLICT: There is already a package with the ID %.', n.package_id using errcode = 'P0001';
    end if;
    n.sort_order := coalesce((select max(sort_order) from public.catalog_packages), 0) + 1;
    n.purchasable := true;
  end if;
  begin
    if p ? 'price' then n.price := round(nullif(p ->> 'price', '')::numeric, 2); end if;
    if p ? 'gstRate' then n.gst_rate := round(nullif(p ->> 'gstRate', '')::numeric, 2); end if;
    if p ? 'maxDiscountPct' then n.max_discount_pct := round(nullif(p ->> 'maxDiscountPct', '')::numeric, 2); end if;
    if p ? 'isActive' then n.is_active := (p ->> 'isActive')::boolean; end if;
  exception when others then
    raise exception 'VALIDATION_ERROR: The price, the GST and the discount limit must be numbers.' using errcode = 'P0001';
  end;
  n.gst_rate := coalesce(n.gst_rate, 18);
  n.is_active := coalesce(n.is_active, true);
  if p ? 'serviceName' then n.service_name := btrim(coalesce(p ->> 'serviceName', '')); end if;
  if p ? 'serviceCode' then n.service_code := nullif(btrim(coalesce(p ->> 'serviceCode', '')), ''); end if;
  if p ? 'category' then n.category := p ->> 'category'; end if;
  if p ? 'plan' then
    -- another plan: the old plan's wording does not fit it any more
    if n.plan is distinct from p ->> 'plan' and not p ? 'planLabel' then n.plan_label := null; end if;
    n.plan := p ->> 'plan';
  end if;
  if p ? 'planLabel' then n.plan_label := nullif(btrim(coalesce(p ->> 'planLabel', '')), ''); end if;
  if p ? 'unitLabel' then n.unit_label := nullif(btrim(coalesce(p ->> 'unitLabel', '')), ''); end if;
  if p ? 'description' then n.description := nullif(btrim(coalesce(p ->> 'description', '')), ''); end if;

  if length(coalesce(n.service_name, '')) not between 2 and 200 then raise exception 'VALIDATION_ERROR: Give the package a name of 2 to 200 characters.' using errcode = 'P0001'; end if;
  -- (a category that packages already have is accepted too: a later price list may bring its own)
  if n.category is null or (n.category not in ('AUTOMATION', 'CHANNEL', 'RECHARGE', 'ADDON') and not exists (select 1 from public.catalog_packages x where x.category = n.category)) then raise exception 'VALIDATION_ERROR: Choose the category.' using errcode = 'P0001'; end if;
  if n.plan is null or n.plan not in ('MONTHLY', 'SEMI_ANNUAL', 'ANNUAL', 'ONE_TIME', 'PER_TEMPLATE', 'QUANTITY', 'RECHARGE') then
    raise exception 'VALIDATION_ERROR: Choose how the package is billed.' using errcode = 'P0001';
  end if;
  -- a recharge has a rate and a tier that only the workbook carries
  if (n.category = 'RECHARGE' or n.plan = 'RECHARGE') and (k.package_id is null or k.category is distinct from n.category or k.plan is distinct from n.plan) then
    raise exception 'VALIDATION_ERROR: Recharge packages are added with the pricing workbook.' using errcode = 'P0001';
  end if;
  if n.service_code is not null and n.service_code is distinct from k.service_code and not exists (select 1 from public.crm_services s where s.code = n.service_code and s.is_active) then
    raise exception 'VALIDATION_ERROR: Choose a service from the list.' using errcode = 'P0001';
  end if;
  if n.price is not null and (n.price < 0 or n.price > 1000000000) then raise exception 'VALIDATION_ERROR: Enter the price.' using errcode = 'P0001'; end if;
  if n.gst_rate < 0 or n.gst_rate > 100 then raise exception 'VALIDATION_ERROR: Enter the GST rate (0 to 100).' using errcode = 'P0001'; end if;
  if n.max_discount_pct is not null and (n.max_discount_pct < 0 or n.max_discount_pct > 100) then raise exception 'VALIDATION_ERROR: The discount limit must be 0 to 100 %%.' using errcode = 'P0001'; end if;
  if length(coalesce(n.plan_label, '')) > 120 or length(coalesce(n.unit_label, '')) > 60 or length(coalesce(n.description, '')) > 1000 or length(coalesce(v_reason, '')) > 500 then
    raise exception 'VALIDATION_ERROR: One of the texts is too long.' using errcode = 'P0001';
  end if;
  if n.price is distinct from k.price then
    n.price_confirmed_by := private.my_id();
    n.price_confirmed_at := now();
  end if;

  perform set_config('crm.catalog_reason', coalesce(v_reason, ''), true);
  if k.package_id is null then
    insert into public.catalog_packages (package_id, category, service_name, service_code, plan, plan_label, unit_label, description, price, gst_rate, max_discount_pct,
      purchasable, sort_order, is_active, price_confirmed_by, price_confirmed_at)
    values (n.package_id, n.category, n.service_name, n.service_code, n.plan, n.plan_label, n.unit_label, n.description, n.price, n.gst_rate, n.max_discount_pct,
      true, n.sort_order, n.is_active, n.price_confirmed_by, n.price_confirmed_at)
    returning * into n;
  else
    update public.catalog_packages set category = n.category, service_name = n.service_name, service_code = n.service_code, plan = n.plan, plan_label = n.plan_label,
      unit_label = n.unit_label, description = n.description, price = n.price, gst_rate = n.gst_rate, max_discount_pct = n.max_discount_pct, is_active = n.is_active,
      price_confirmed_by = n.price_confirmed_by, price_confirmed_at = n.price_confirmed_at, updated_at = now()
     where package_id = k.package_id returning * into n;
  end if;
  perform set_config('crm.catalog_reason', '', true);
  if (p ->> 'sameService')::boolean and n.service_code is not null then
    update public.catalog_packages set service_code = n.service_code, updated_at = now()
     where lower(btrim(service_name)) = lower(btrim(n.service_name)) and purchasable and package_id <> n.package_id and service_code is distinct from n.service_code;
    get diagnostics v_others = row_count;
  end if;
  perform private.write_audit(case when k.package_id is null then 'CATALOG_PACKAGE_ADDED' else 'CATALOG_PACKAGE_CHANGED' end, 'catalog_packages', null, private.my_department_id(), null,
    jsonb_build_object('package', n.package_id, 'before', case when k.package_id is not null then private.catalog_json(k) end, 'after', private.catalog_json(n), 'reason', v_reason, 'sameService', v_others));
  return private.catalog_json(n) || jsonb_build_object('othersLinked', v_others);
end $$;
revoke all on function public.catalog_package_save(text, jsonb) from public, anon;
grant execute on function public.catalog_package_save(text, jsonb) to authenticated;

create or replace function public.catalog_package_history(p_package text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_manage_catalog() then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can see the price history.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.catalog_packages where package_id = p_package) then raise exception 'NOT_FOUND: Package not found.' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('at', h.changed_at, 'by', b.full_name, 'before', h.before, 'after', h.after, 'reason', h.reason) order by h.id desc)
                     from (select * from public.catalog_package_changes where package_id = p_package order by id desc limit 50) h
                     left join public.profiles b on b.id = h.changed_by), '[]'::jsonb);
end $$;
revoke all on function public.catalog_package_history(text) from public, anon;
grant execute on function public.catalog_package_history(text) to authenticated;

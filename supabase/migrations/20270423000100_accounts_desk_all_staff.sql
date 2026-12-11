-- =============================================================================
-- Accounts desk, round 4: the tools for every Accounts staff member; editable department income; Received From / Paid To on Other.
--
-- Why: rounds 1-3 (20270323000100, 20270421000100, 20270422000100) showed Customers, GST, manual income and the Other "+" only to the
-- accountants listed by hand in public.accounts_desk_members. The list is empty after those migrations, so on the live CRM every Accounts
-- employee kept the old menu and nothing said why. The owner decided (2026-12-09) that every ACTIVE Accounts staff member has the tools.
--
--   1. private.is_accounts_desk(): an ACTIVE profile of the Accounts department with the staff role TEAM_HEAD or TEAM_MEMBER, or a profile
--      already on accounts_desk_members (nobody loses access). Still refused: the Accounts Department Head, the Super Admin's own login, every
--      other department and clients. Every desk function already calls private.require_accounts_desk(), so all of them follow.
--   2. Manual department income gets an income title, an income category, the existing CRM customer (optional) and a supporting document,
--      and it can be EDITED: public.accounts_manual_income_save (add or edit, one function). An edit locks the row, checks the same rules as
--      an addition (department and side, amount, date, payment mode, the references already counted elsewhere, the same receipt twice), and
--      writes MANUAL_INCOME_EDITED with the values before and after. Totals read the row itself, so they move by the difference only.
--   3. Other: "Received From" (income: the existing client_name column) and "Paid To" (expense: new department_expenses.paid_to).
--      public.accounts_other_save gains p_party; the 11-argument version stays and keeps the stored party.
--
-- Nothing is deleted. No existing figure changes. Safe to run twice. Needs 20270422000100 first.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who has the desk: every active Accounts staff member
-- ---------------------------------------------------------------------------
create or replace function private.is_accounts_desk()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
      join public.departments d on d.id = p.department_id
     where p.id = auth.uid() and p.status = 'ACTIVE' and d.slug = 'accounts'
       and (p.role in ('TEAM_HEAD', 'TEAM_MEMBER')
            or exists (select 1 from public.accounts_desk_members m where m.profile_id = p.id)))
$$;
revoke all on function private.is_accounts_desk() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Manual department income: category, customer, editable
-- ---------------------------------------------------------------------------
alter table public.manual_income_entries add column if not exists category text;
alter table public.manual_income_entries add column if not exists customer_id uuid references public.customers (id) on delete set null;
do $$ begin
  alter table public.manual_income_entries add constraint manual_income_entries_category_check
    check (category is null or char_length(btrim(category)) between 2 and 80);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.manual_income_entries add constraint manual_income_entries_title_check
    check (title is null or char_length(btrim(title)) between 2 and 120);
exception when duplicate_object then null; end $$;
create index if not exists manual_income_entries_customer_idx on public.manual_income_entries (customer_id) where customer_id is not null;

alter table public.department_expenses add column if not exists paid_to text;
do $$ begin
  alter table public.department_expenses add constraint department_expenses_paid_to_check
    check (paid_to is null or char_length(btrim(paid_to)) between 2 and 200);
exception when duplicate_object then null; end $$;

-- the 20270421000100 fields plus title, category, customer, document and the edit stamp
create or replace function private.manual_income_json(m public.manual_income_entries)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'departmentId', m.department_id, 'department', coalesce((select d.name from public.departments d where d.id = m.department_id), 'Other'),
    'otherName', m.other_name, 'isOther', m.department_id is null, 'date', m.income_date, 'amount', m.amount, 'source', m.source,
    'description', m.description, 'reference', m.reference, 'status', m.status, 'voidReason', m.void_reason,
    'division', m.division, 'clientName', m.client_name, 'paymentMethod', m.payment_method,
    'title', m.title, 'category', m.category, 'customerId', m.customer_id,
    'customerName', (select c.name from public.customers c where c.id = m.customer_id),
    'document', (select jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type) from public.finance_documents f where f.id = m.document_id and f.status = 'READY'),
    'createdBy', (select p.full_name from public.profiles p where p.id = m.created_by), 'createdAt', m.created_at,
    'updatedBy', (select p.full_name from public.profiles p where p.id = m.updated_by), 'updatedAt', m.updated_at, 'editCount', m.edit_count)
$$;
revoke all on function private.manual_income_json(public.manual_income_entries) from public, anon, authenticated;

/*
 * Add (p_id null) or edit (p_id) one manual income entry of a department or of Other.
 * Add: the existing rules of accounts_manual_income_record (request id = one entry on a retry, the side, the references, the same receipt
 * twice), then the title, category, customer and document. Edit: the row is locked and the same rules are checked against every other entry.
 * The customer is an existing CRM customer (none is created); without a typed client name the customer's name is used.
 */
create or replace function public.accounts_manual_income_save(
  p_id uuid, p_request uuid, p_department uuid, p_other_name text, p_division text, p_title text, p_customer uuid, p_client_name text,
  p_date date, p_amount numeric, p_category text, p_method text, p_description text, p_reference text, p_document uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_cat text := nullif(btrim(coalesce(p_category, '')), '');
  v_client text := nullif(btrim(coalesce(p_client_name, '')), '');
  v_method text := nullif(upper(btrim(coalesce(p_method, ''))), '');
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_other text := nullif(btrim(coalesce(p_other_name, '')), '');
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_sides text[];
  v_hit text;
  m public.manual_income_entries;
  v_before jsonb;
  v_after jsonb;
begin
  perform private.require_accounts_desk();
  if v_title is null or char_length(v_title) not between 2 and 120 then
    raise exception 'VALIDATION_ERROR: Enter the income title (2 to 120 characters).' using errcode = 'P0001';
  end if;
  if v_cat is null or char_length(v_cat) not between 2 and 80 then
    raise exception 'VALIDATION_ERROR: Choose the income category.' using errcode = 'P0001';
  end if;
  if p_customer is not null then
    if not exists (select 1 from public.customers c where c.id = p_customer) then
      raise exception 'VALIDATION_ERROR: The customer was not found. Choose the customer again.' using errcode = 'P0001';
    end if;
    if v_client is null then v_client := (select left(c.name, 200) from public.customers c where c.id = p_customer); end if;
  end if;
  if p_document is not null and not exists (select 1 from public.finance_documents f where f.id = p_document and f.status = 'READY'
       and (f.uploader_id = private.my_id() or exists (select 1 from public.manual_income_entries x where x.id = p_id and x.document_id = f.id))) then
    raise exception 'VALIDATION_ERROR: The supporting document was not found. Upload it again.' using errcode = 'P0001';
  end if;

  if p_id is null then
    if p_request is null then raise exception 'VALIDATION_ERROR: The request is missing its reference.' using errcode = 'P0001'; end if;
    select * into m from public.manual_income_entries where request_id = p_request;
    if m.id is not null then return private.manual_income_json(m) || jsonb_build_object('replayed', true); end if;
    -- every rule of an addition is the 20270421000100 function's (client, method, side, the references, the same receipt twice)
    perform public.accounts_manual_income_record(p_request, p_department, v_other, p_date, p_amount, v_method, v_client, v_div, v_desc, v_ref);
    update public.manual_income_entries set title = v_title, category = v_cat, customer_id = p_customer, document_id = p_document
     where request_id = p_request returning * into m;
    perform private.write_audit('MANUAL_INCOME_DETAILS', 'manual_income', m.id, m.department_id, null,
      jsonb_build_object('after', private.manual_income_json(m) - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount' - 'status' - 'voidReason'));
    return private.manual_income_json(m) || jsonb_build_object('replayed', false);
  end if;

  -- edit
  select * into m from public.manual_income_entries where id = p_id for update;
  if m.id is null then raise exception 'NOT_FOUND: Income entry not found.' using errcode = 'P0001'; end if;
  if m.status <> 'ACTIVE' then raise exception 'CONFLICT: This entry was removed and cannot be edited.' using errcode = 'P0001'; end if;
  if v_client is null or char_length(v_client) not between 2 and 200 then
    raise exception 'VALIDATION_ERROR: Enter the customer or payer name (2 to 200 characters).' using errcode = 'P0001';
  end if;
  if v_method is null or v_method not in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose the payment mode.' using errcode = 'P0001';
  end if;
  if p_department is null then
    if v_other is null or char_length(v_other) not between 2 and 80 then
      raise exception 'VALIDATION_ERROR: Type the Other income category name (2 to 80 characters).' using errcode = 'P0001';
    end if;
    if v_div is not null then raise exception 'VALIDATION_ERROR: Other has no Sales or Support side.' using errcode = 'P0001'; end if;
  else
    v_other := null;
    v_sides := private.desk_department_sides(p_department);
    if v_sides is null or not exists (select 1 from public.departments d where d.id = p_department and d.generates_revenue) then
      raise exception 'VALIDATION_ERROR: Choose the department from the list.' using errcode = 'P0001';
    end if;
    if v_div is null and cardinality(v_sides) = 1 then v_div := v_sides[1]; end if;
    if v_div is null then raise exception 'VALIDATION_ERROR: Choose Sales or Support for this department.' using errcode = 'P0001'; end if;
    if not (v_div = any (v_sides)) then
      raise exception 'VALIDATION_ERROR: This department has no % side.', initcap(v_div) using errcode = 'P0001';
    end if;
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 10000000000 then
    raise exception 'VALIDATION_ERROR: Enter an amount above zero in rupees, with at most 2 decimal places.' using errcode = 'P0001';
  end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date or p_date < date '2000-01-01' then
    raise exception 'VALIDATION_ERROR: Enter the payment date (today or earlier).' using errcode = 'P0001';
  end if;
  if v_desc is not null and char_length(v_desc) > 500 then
    raise exception 'VALIDATION_ERROR: The description can be at most 500 characters.' using errcode = 'P0001';
  end if;
  if v_ref is not null and char_length(v_ref) > 120 then
    raise exception 'VALIDATION_ERROR: The transaction reference can be at most 120 characters.' using errcode = 'P0001';
  end if;
  -- a changed reference must not stand for money already counted (another manual entry, a payment, an invoice)
  if v_ref is not null and lower(v_ref) is distinct from lower(btrim(coalesce(m.reference, ''))) then
    v_hit := private.income_reference_conflict(v_ref, m.id);
    if v_hit is not null then
      raise exception 'CONFLICT: This reference number is already recorded as % and is counted in income.', v_hit using errcode = 'P0001';
    end if;
  end if;
  if v_ref is null and exists (
       select 1 from public.manual_income_entries x
        where x.id <> m.id and x.status = 'ACTIVE' and x.department_id is not distinct from p_department
          and (p_department is not null or lower(btrim(x.other_name)) = lower(coalesce(v_other, '')))
          and x.division is not distinct from v_div and lower(btrim(coalesce(x.client_name, ''))) = lower(v_client)
          and x.income_date = p_date and x.amount = p_amount) then
    raise exception 'CONFLICT: The same income (customer, date and amount) has already been entered. Add the transaction reference if this is a different payment.' using errcode = 'P0001';
  end if;

  v_before := private.manual_income_json(m);
  update public.manual_income_entries
     set department_id = p_department, other_name = v_other, division = v_div, title = v_title, category = v_cat, customer_id = p_customer,
         client_name = v_client, source = left(v_client, 80), amount = p_amount, income_date = p_date, payment_method = v_method,
         description = v_desc, reference = v_ref, document_id = p_document,
         updated_by = private.my_id(), updated_at = now(), edit_count = edit_count + 1
   where id = m.id returning * into m;
  v_after := private.manual_income_json(m);
  perform private.write_audit('MANUAL_INCOME_EDITED', 'manual_income', m.id, m.department_id, null,
    jsonb_build_object('before', v_before - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount' - 'status' - 'voidReason',
                       'after', v_after - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount' - 'status' - 'voidReason'));
  return v_after || jsonb_build_object('replayed', false);
end $$;
revoke all on function public.accounts_manual_income_save(uuid, uuid, uuid, text, text, text, uuid, text, date, numeric, text, text, text, text, uuid) from public, anon;
grant execute on function public.accounts_manual_income_save(uuid, uuid, uuid, text, text, text, uuid, text, date, numeric, text, text, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Other: Received From (income) / Paid To (expense)
-- ---------------------------------------------------------------------------
create or replace function private.other_income_json(m public.manual_income_entries)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind', 'INCOME', 'id', m.id, 'title', coalesce(m.title, m.client_name, m.source), 'category', m.other_name, 'amount', m.amount, 'date', m.income_date,
    'paymentMethod', m.payment_method, 'description', m.description, 'reference', m.reference, 'party', m.client_name,
    'document', (select jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type) from public.finance_documents f where f.id = m.document_id and f.status = 'READY'),
    'createdBy', (select p.full_name from public.profiles p where p.id = m.created_by), 'createdAt', m.created_at,
    'updatedBy', (select p.full_name from public.profiles p where p.id = m.updated_by), 'updatedAt', m.updated_at, 'editCount', m.edit_count)
$$;
revoke all on function private.other_income_json(public.manual_income_entries) from public, anon, authenticated;

create or replace function private.other_expense_json(e public.department_expenses)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind', 'EXPENSE', 'id', e.id, 'title', e.description, 'category', e.category, 'amount', e.amount, 'date', e.expense_date,
    'paymentMethod', e.payment_method, 'description', e.notes, 'reference', e.reference, 'status', e.payment_status, 'party', e.paid_to,
    'document', (select jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type) from public.finance_documents f where f.id = e.document_id and f.status = 'READY'),
    'createdBy', (select p.full_name from public.profiles p where p.id = e.created_by), 'createdAt', e.created_at,
    'updatedBy', (select p.full_name from public.profiles p where p.id = e.updated_by), 'updatedAt', case when e.edit_count > 0 then e.updated_at end,
    'editCount', e.edit_count)
$$;
revoke all on function private.other_expense_json(public.department_expenses) from public, anon, authenticated;

/*
 * accounts_other_save with the party (Received From / Paid To). The 20270422000100 function does the add or the edit (its rules and its
 * audit); then, in the same transaction and under the same row lock, the party is stored, and a changed party gets its own audit line with
 * the value before and after.
 */
create or replace function public.accounts_other_save(
  p_kind text, p_id uuid, p_request uuid, p_title text, p_date date, p_amount numeric, p_category text, p_method text,
  p_description text, p_reference text, p_document uuid, p_party text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := upper(btrim(coalesce(p_kind, '')));
  v_party text := nullif(btrim(coalesce(p_party, '')), '');
  r jsonb;
begin
  perform private.require_accounts_desk();
  if v_party is not null and char_length(v_party) not between 2 and 200 then
    raise exception 'VALIDATION_ERROR: % can be 2 to 200 characters.', case when v_kind = 'EXPENSE' then 'Paid to' else 'Received from' end using errcode = 'P0001';
  end if;
  if p_id is not null then
    -- edit: lock the row and record the party change; the 11-argument function writes the audit with before / after
    if v_kind = 'INCOME' then
      perform 1 from public.manual_income_entries where id = p_id and department_id is null for update;
      if found then
        r := public.accounts_other_save(p_kind, p_id, p_request, p_title, p_date, p_amount, p_category, p_method, p_description, p_reference, p_document);
        if (select client_name from public.manual_income_entries where id = p_id) is distinct from v_party then
          update public.manual_income_entries set client_name = v_party where id = p_id;
          perform private.write_audit('OTHER_INCOME_EDITED', 'manual_income', p_id, null, null,
            jsonb_build_object('before', jsonb_build_object('party', r -> 'party'), 'after', jsonb_build_object('party', v_party)));
        end if;
        return (select private.other_income_json(m) from public.manual_income_entries m where m.id = p_id) || jsonb_build_object('replayed', false);
      end if;
    elsif v_kind = 'EXPENSE' then
      perform 1 from public.department_expenses where id = p_id and is_other for update;
      if found then
        r := public.accounts_other_save(p_kind, p_id, p_request, p_title, p_date, p_amount, p_category, p_method, p_description, p_reference, p_document);
        if (select paid_to from public.department_expenses where id = p_id) is distinct from v_party then
          update public.department_expenses set paid_to = v_party where id = p_id;
          perform private.write_audit('OTHER_EXPENSE_EDITED', 'expense', p_id, null, null,
            jsonb_build_object('before', jsonb_build_object('party', r -> 'party'), 'after', jsonb_build_object('party', v_party)));
        end if;
        return (select private.other_expense_json(e) from public.department_expenses e where e.id = p_id) || jsonb_build_object('replayed', false);
      end if;
    end if;
    -- not found / wrong kind: the original function gives the right error
    return public.accounts_other_save(p_kind, p_id, p_request, p_title, p_date, p_amount, p_category, p_method, p_description, p_reference, p_document);
  end if;
  r := public.accounts_other_save(p_kind, null, p_request, p_title, p_date, p_amount, p_category, p_method, p_description, p_reference, p_document);
  if coalesce((r ->> 'replayed')::boolean, false) then return r; end if;
  if v_kind = 'INCOME' then
    update public.manual_income_entries set client_name = v_party where id = (r ->> 'id')::uuid;
    return (select private.other_income_json(m) from public.manual_income_entries m where m.id = (r ->> 'id')::uuid) || jsonb_build_object('replayed', false);
  end if;
  update public.department_expenses set paid_to = v_party where id = (r ->> 'id')::uuid;
  return (select private.other_expense_json(e) from public.department_expenses e where e.id = (r ->> 'id')::uuid) || jsonb_build_object('replayed', false);
end $$;
revoke all on function public.accounts_other_save(text, uuid, uuid, text, date, numeric, text, text, text, text, uuid, text) from public, anon;
grant execute on function public.accounts_other_save(text, uuid, uuid, text, date, numeric, text, text, text, text, uuid, text) to authenticated;

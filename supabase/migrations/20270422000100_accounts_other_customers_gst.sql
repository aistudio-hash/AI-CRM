-- =============================================================================
-- Accounts desk, round 3: Other transactions you can add AND edit (with a title, payment mode, reference and an optional supporting document,
-- every change audited with before / after), the Customers ledger (every customer with invoiced / paid / outstanding and payment status, by
-- department and Sales / Support), and the GST register (customer-wise GST with GST received and outstanding, Sales / Support filter).
--
-- Reuses: manual_income_entries (Other income: department_id is null) and department_expenses (Other expense: is_other, no allocation) of
-- 20270323000100 / 20270421000100, so the shared figures (accounts_finance_summary, _by_department, _trend, the Super Admin overview) recalculate
-- from the same rows; the invoice payment rule of private.desk_invoice_rows (= private.invoice_payment_summary). No second ledger, no copy.
-- Only the authorised accountant (private.require_accounts_desk) adds, edits, uploads or reads these. Safe to run twice. Nothing is deleted.
-- Needs 20270323000100_accounts_desk.sql and 20270421000100_accounts_desk_round2.sql first.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Supporting documents (private bucket; signed single-use upload, short-lived signed view link; the same steps as the payment proofs)
-- ---------------------------------------------------------------------------
create table if not exists public.finance_documents (
  id uuid primary key default gen_random_uuid(),
  uploader_id uuid not null references public.profiles (id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 5242880),
  status text not null default 'PENDING' check (status in ('PENDING', 'READY', 'FAILED')),
  storage_bucket text not null default 'finance-documents',
  storage_path text not null,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  created_at timestamptz not null default now()
);
create index if not exists finance_documents_pending_idx on public.finance_documents (uploader_id, created_at) where status = 'PENDING';
alter table public.finance_documents enable row level security;
revoke all on public.finance_documents from public, anon, authenticated;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('finance-documents', 'finance-documents', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

create or replace function public.finance_document_begin_upload(p_file_name text, p_mime text, p_size bigint)
returns public.finance_documents language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  r public.finance_documents;
begin
  perform private.require_accounts_desk();
  if length(v_name) < 1 or length(v_name) > 200 then
    raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001';
  end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf') then
    raise exception 'VALIDATION_ERROR: The supporting document must be an image (PNG, JPEG or WebP) or a PDF.' using errcode = 'P0001';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then
    raise exception 'VALIDATION_ERROR: Files can be at most 5 MB.' using errcode = 'P0001';
  end if;
  update public.finance_documents set status = 'FAILED' where uploader_id = private.my_id() and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.finance_documents f where f.uploader_id = private.my_id() and f.status = 'PENDING' and f.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'VALIDATION_ERROR: Too many uploads in progress. Wait a moment and try again.' using errcode = 'P0001';
  end if;
  insert into public.finance_documents (id, uploader_id, file_name, mime_type, size_bytes, storage_path)
  values (v_id, private.my_id(), v_name, p_mime, p_size, format('other/%s/%s', v_id, private.chat_clean_name(v_name)))
  returning * into r;
  return r;
end $$;
revoke all on function public.finance_document_begin_upload(text, text, bigint) from public, anon;
grant execute on function public.finance_document_begin_upload(text, text, bigint) to authenticated;

create or replace function public.finance_document_pending_upload(p_file uuid)
returns public.finance_documents language plpgsql stable security definer set search_path = '' as $$
declare r public.finance_documents;
begin
  perform private.require_accounts_desk();
  select * into r from public.finance_documents f where f.id = p_file and f.status = 'PENDING' and f.uploader_id = private.my_id();
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  return r;
end $$;
revoke all on function public.finance_document_pending_upload(uuid) from public, anon;
grant execute on function public.finance_document_pending_upload(uuid) to authenticated;

create or replace function public.finance_document_complete_upload(p_file uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.finance_documents;
begin
  r := public.finance_document_pending_upload(p_file);
  if p_size is null or p_size < 1 or p_size > 5242880 then
    raise exception 'VALIDATION_ERROR: Files can be at most 5 MB.' using errcode = 'P0001';
  end if;
  update public.finance_documents set status = 'READY', size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
  perform private.write_audit('FINANCE_DOCUMENT_ADDED', 'finance_document', r.id, null, null, jsonb_build_object('name', r.file_name, 'size', r.size_bytes));
  return jsonb_build_object('id', r.id, 'name', r.file_name, 'mime', r.mime_type, 'size', r.size_bytes);
end $$;
revoke all on function public.finance_document_complete_upload(uuid, bigint, text) from public, anon;
grant execute on function public.finance_document_complete_upload(uuid, bigint, text) to authenticated;

create or replace function public.finance_document_abort_upload(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_accounts_desk();
  update public.finance_documents f set status = 'FAILED' where f.id = p_file and f.status = 'PENDING' and f.uploader_id = private.my_id();
end $$;
revoke all on function public.finance_document_abort_upload(uuid) from public, anon;
grant execute on function public.finance_document_abort_upload(uuid) to authenticated;

-- one ready document, for a short-lived link (the desk only; every opening is audited)
create or replace function public.finance_document_download(p_file uuid)
returns public.finance_documents language plpgsql security definer set search_path = '' as $$
declare f public.finance_documents;
begin
  perform private.require_accounts_desk();
  select * into f from public.finance_documents x where x.id = p_file and x.status = 'READY';
  if f.id is null then raise exception 'NOT_FOUND: File not found.' using errcode = 'P0001'; end if;
  perform private.write_audit('FINANCE_DOCUMENT_VIEWED', 'finance_document', f.id, null, null, '{}'::jsonb);
  return f;
end $$;
revoke all on function public.finance_document_download(uuid) from public, anon;
grant execute on function public.finance_document_download(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Other transactions: the new fields (nullable; older rows keep working) and one audited add / edit
-- ---------------------------------------------------------------------------
alter table public.manual_income_entries add column if not exists title text;
alter table public.manual_income_entries add column if not exists document_id uuid references public.finance_documents (id) on delete set null;
alter table public.manual_income_entries add column if not exists updated_by uuid references public.profiles (id) on delete set null;
alter table public.manual_income_entries add column if not exists updated_at timestamptz;
alter table public.manual_income_entries add column if not exists edit_count integer not null default 0;
do $$ begin
  alter table public.manual_income_entries add constraint manual_income_entries_title_check check (title is null or char_length(btrim(title)) between 2 and 120);
exception when duplicate_object then null; end $$;

alter table public.department_expenses add column if not exists payment_method text;
alter table public.department_expenses add column if not exists reference text;
alter table public.department_expenses add column if not exists document_id uuid references public.finance_documents (id) on delete set null;
alter table public.department_expenses add column if not exists updated_by uuid references public.profiles (id) on delete set null;
alter table public.department_expenses add column if not exists edit_count integer not null default 0;
do $$ begin
  alter table public.department_expenses add constraint department_expenses_method_check
    check (payment_method is null or payment_method in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.department_expenses add constraint department_expenses_reference_check check (reference is null or char_length(reference) between 1 and 120);
exception when duplicate_object then null; end $$;

-- the money a reference already stands for (so manual income never counts a payment twice); p_self: the entry being edited
create or replace function private.income_reference_conflict(p_ref text, p_self uuid default null)
returns text language sql stable security definer set search_path = '' as $$
  select case
           when exists (select 1 from public.manual_income_entries x where x.status = 'ACTIVE' and x.id is distinct from p_self and lower(btrim(x.reference)) = lower(btrim(p_ref)))
             then 'income entered manually'
           when exists (select 1 from public.customer_payments x where x.status <> 'REJECTED' and lower(btrim(x.reference)) = lower(btrim(p_ref))) then 'a customer payment'
           when exists (select 1 from public.addon_payments x where x.status <> 'REJECTED' and lower(btrim(x.reference)) = lower(btrim(p_ref))) then 'an add-on payment'
           when exists (select 1 from public.invoice_payments x where x.status = 'VERIFIED' and lower(btrim(x.reference)) = lower(btrim(p_ref))) then 'an invoice payment'
           when exists (select 1 from public.generated_invoices g where g.cancelled_at is null
                           and (lower(g.invoice_number) = lower(btrim(p_ref)) or lower(btrim(coalesce(g.payment_reference, ''))) = lower(btrim(p_ref)))) then 'an invoice'
         end
$$;
revoke all on function private.income_reference_conflict(text, uuid) from public, anon, authenticated;

create or replace function private.other_income_json(m public.manual_income_entries)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind', 'INCOME', 'id', m.id, 'title', coalesce(m.title, m.client_name, m.source), 'category', m.other_name, 'amount', m.amount, 'date', m.income_date,
    'paymentMethod', m.payment_method, 'description', m.description, 'reference', m.reference,
    'document', (select jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type) from public.finance_documents f where f.id = m.document_id and f.status = 'READY'),
    'createdBy', (select p.full_name from public.profiles p where p.id = m.created_by), 'createdAt', m.created_at,
    'updatedBy', (select p.full_name from public.profiles p where p.id = m.updated_by), 'updatedAt', m.updated_at, 'editCount', m.edit_count)
$$;
revoke all on function private.other_income_json(public.manual_income_entries) from public, anon, authenticated;

create or replace function private.other_expense_json(e public.department_expenses)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind', 'EXPENSE', 'id', e.id, 'title', e.description, 'category', e.category, 'amount', e.amount, 'date', e.expense_date,
    'paymentMethod', e.payment_method, 'description', e.notes, 'reference', e.reference, 'status', e.payment_status,
    'document', (select jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type) from public.finance_documents f where f.id = e.document_id and f.status = 'READY'),
    'createdBy', (select p.full_name from public.profiles p where p.id = e.created_by), 'createdAt', e.created_at,
    'updatedBy', (select p.full_name from public.profiles p where p.id = e.updated_by), 'updatedAt', case when e.edit_count > 0 then e.updated_at end,
    'editCount', e.edit_count)
$$;
revoke all on function private.other_expense_json(public.department_expenses) from public, anon, authenticated;

/*
 * Add (p_id null) or edit (p_id) one Other income or expense. Income: title, category (the Other name), amount, date, payment mode,
 * description, reference, document. Expense: the same, the title as the expense's description and the description as its notes.
 * A new one goes through the functions that already add Other income / expenses (request id = one entry on a retry, the reference checks,
 * the audit); an edit locks the row, checks the same rules and writes the before and after to the audit log.
 */
create or replace function public.accounts_other_save(
  p_kind text, p_id uuid, p_request uuid, p_title text, p_date date, p_amount numeric, p_category text, p_method text,
  p_description text, p_reference text, p_document uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_kind text := upper(btrim(coalesce(p_kind, '')));
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_cat text := nullif(btrim(coalesce(p_category, '')), '');
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_hit text;
  v_id uuid;
  v_new boolean := p_id is null;
  m public.manual_income_entries;
  e public.department_expenses;
  v_before jsonb;
  v_after jsonb;
begin
  perform private.require_accounts_desk();
  if v_kind not in ('INCOME', 'EXPENSE') then
    raise exception 'VALIDATION_ERROR: Choose Income or Expense.' using errcode = 'P0001';
  end if;
  if v_title is null or char_length(v_title) not between 2 and 120 then
    raise exception 'VALIDATION_ERROR: Enter the transaction title (2 to 120 characters).' using errcode = 'P0001';
  end if;
  if v_cat is null or char_length(v_cat) not between 2 and 80 then
    raise exception 'VALIDATION_ERROR: Enter the category (2 to 80 characters).' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 10000000000 then
    raise exception 'VALIDATION_ERROR: Enter an amount above zero in rupees, with at most 2 decimal places.' using errcode = 'P0001';
  end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date or p_date < date '2000-01-01' then
    raise exception 'VALIDATION_ERROR: Enter the date (today or earlier).' using errcode = 'P0001';
  end if;
  if p_method is null or p_method not in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose the payment mode.' using errcode = 'P0001';
  end if;
  if v_desc is not null and char_length(v_desc) > 500 then
    raise exception 'VALIDATION_ERROR: The description can be at most 500 characters.' using errcode = 'P0001';
  end if;
  if v_ref is not null and char_length(v_ref) > 120 then
    raise exception 'VALIDATION_ERROR: The reference number can be at most 120 characters.' using errcode = 'P0001';
  end if;
  if p_document is not null and not exists (select 1 from public.finance_documents f where f.id = p_document and f.status = 'READY'
       and (f.uploader_id = private.my_id()
            or exists (select 1 from public.manual_income_entries x where x.id = p_id and x.document_id = f.id)
            or exists (select 1 from public.department_expenses x where x.id = p_id and x.document_id = f.id))) then
    raise exception 'VALIDATION_ERROR: The supporting document was not found. Upload it again.' using errcode = 'P0001';
  end if;

  if v_kind = 'INCOME' then
    if v_new then
      if p_request is null then raise exception 'VALIDATION_ERROR: The request is missing its reference.' using errcode = 'P0001'; end if;
      select * into m from public.manual_income_entries where request_id = p_request;
      if m.id is not null then return private.other_income_json(m) || jsonb_build_object('replayed', true); end if;
      v_id := (public.accounts_manual_income_add(p_request, null, v_cat, p_date, p_amount, left(v_title, 80), v_desc, v_ref) ->> 'id')::uuid;
      update public.manual_income_entries set title = v_title, payment_method = p_method, document_id = p_document where id = v_id returning * into m;
      return private.other_income_json(m) || jsonb_build_object('replayed', false);
    end if;
    select * into m from public.manual_income_entries where id = p_id for update;
    if m.id is null or m.department_id is not null then raise exception 'NOT_FOUND: Other income entry not found.' using errcode = 'P0001'; end if;
    if m.status <> 'ACTIVE' then raise exception 'CONFLICT: This entry was removed and cannot be edited.' using errcode = 'P0001'; end if;
    if v_ref is not null and lower(v_ref) is distinct from lower(btrim(coalesce(m.reference, ''))) then
      v_hit := private.income_reference_conflict(v_ref, m.id);
      if v_hit is not null then
        raise exception 'CONFLICT: This reference number is already recorded as % and is counted in income.', v_hit using errcode = 'P0001';
      end if;
    end if;
    v_before := private.other_income_json(m);
    update public.manual_income_entries
       set title = v_title, other_name = v_cat, amount = p_amount, income_date = p_date, payment_method = p_method, description = v_desc,
           reference = v_ref, document_id = p_document, source = left(v_title, 80), updated_by = private.my_id(), updated_at = now(), edit_count = edit_count + 1
     where id = m.id returning * into m;
    v_after := private.other_income_json(m);
    perform private.write_audit('OTHER_INCOME_EDITED', 'manual_income', m.id, null, null,
      jsonb_build_object('before', v_before - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount',
                         'after', v_after - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount'));
    return v_after || jsonb_build_object('replayed', false);
  end if;

  -- EXPENSE
  if v_new then
    if p_request is null then raise exception 'VALIDATION_ERROR: The request is missing its reference.' using errcode = 'P0001'; end if;
    select * into e from public.department_expenses where request_id = p_request;
    if e.id is not null then return private.other_expense_json(e) || jsonb_build_object('replayed', true); end if;
    v_id := (public.accounts_desk_record_expense(p_request, p_date, v_title, v_cat, p_amount, 'PAID', v_desc, '[]'::jsonb, null, true) ->> 'id')::uuid;
    update public.department_expenses set payment_method = p_method, reference = v_ref, document_id = p_document where id = v_id returning * into e;
    return private.other_expense_json(e) || jsonb_build_object('replayed', false);
  end if;
  select * into e from public.department_expenses where id = p_id for update;
  if e.id is null or not e.is_other or exists (select 1 from public.expense_allocations a where a.expense_id = e.id) then
    raise exception 'NOT_FOUND: Other expense not found.' using errcode = 'P0001';
  end if;
  v_before := private.other_expense_json(e);
  update public.department_expenses
     set description = v_title, category = v_cat, amount = p_amount, expense_date = p_date, payment_method = p_method, notes = v_desc,
         reference = v_ref, document_id = p_document, updated_by = private.my_id(), updated_at = now(), edit_count = edit_count + 1
   where id = e.id returning * into e;
  v_after := private.other_expense_json(e);
  perform private.write_audit('OTHER_EXPENSE_EDITED', 'expense', e.id, null, null,
    jsonb_build_object('before', v_before - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount',
                       'after', v_after - 'createdBy' - 'createdAt' - 'updatedBy' - 'updatedAt' - 'editCount'));
  return v_after || jsonb_build_object('replayed', false);
end $$;
revoke all on function public.accounts_other_save(text, uuid, uuid, text, date, numeric, text, text, text, text, uuid) from public, anon;
grant execute on function public.accounts_other_save(text, uuid, uuid, text, date, numeric, text, text, text, text, uuid) to authenticated;

/*
 * Every Other transaction (active income booked to Other, expenses booked to Other), newest first, with the totals of the selection and of all
 * time. p_kind: INCOME / EXPENSE / null. The totals are the same rows the shared figures read (private.manual_income_active, private.other_expenses).
 */
create or replace function public.accounts_other_transactions(p_kind text default null, p_search text default null, p_from date default null, p_to date default null,
  p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_kind text := nullif(upper(btrim(coalesce(p_kind, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v jsonb;
begin
  perform private.require_accounts_desk();
  if v_kind is not null and v_kind not in ('INCOME', 'EXPENSE') then
    raise exception 'VALIDATION_ERROR: Choose Income or Expense.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'VALIDATION_ERROR: The end date must be on or after the start date.' using errcode = 'P0001';
  end if;
  with tx as (
    select 'INCOME' kind, m.id, m.income_date d, m.created_at, m.amount, private.other_income_json(m) j,
           lower(concat_ws(' ', m.title, m.client_name, m.source, m.other_name, m.description, m.reference)) s
      from public.manual_income_entries m where m.department_id is null and m.status = 'ACTIVE'
    union all
    select 'EXPENSE', e.id, e.expense_date, e.created_at, e.amount, private.other_expense_json(e),
           lower(concat_ws(' ', e.description, e.category, e.notes, e.reference))
      from public.department_expenses e
     where e.is_other and not exists (select 1 from public.expense_allocations a where a.expense_id = e.id)
  ), sel as (
    select * from tx where (v_kind is null or kind = v_kind) and (p_from is null or d >= p_from) and (p_to is null or d <= p_to)
       and (v_term is null or s like '%' || v_term || '%')
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(x.j order by x.d desc, x.created_at desc)
                         from (select * from sel order by d desc, created_at desc limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb),
    'total', (select count(*) from sel),
    'selection', (select jsonb_build_object('income', coalesce(sum(amount) filter (where kind = 'INCOME'), 0), 'expenses', coalesce(sum(amount) filter (where kind = 'EXPENSE'), 0),
                                            'net', coalesce(sum(amount) filter (where kind = 'INCOME'), 0) - coalesce(sum(amount) filter (where kind = 'EXPENSE'), 0)) from sel),
    'totals', (select jsonb_build_object('income', coalesce(sum(amount) filter (where kind = 'INCOME'), 0), 'expenses', coalesce(sum(amount) filter (where kind = 'EXPENSE'), 0),
                                         'net', coalesce(sum(amount) filter (where kind = 'INCOME'), 0) - coalesce(sum(amount) filter (where kind = 'EXPENSE'), 0),
                                         'incomeCount', count(*) filter (where kind = 'INCOME'), 'expenseCount', count(*) filter (where kind = 'EXPENSE')) from tx),
    'page', v_page, 'pageSize', v_size) into v;
  return v;
end $$;
revoke all on function public.accounts_other_transactions(text, text, date, date, integer, integer) from public, anon;
grant execute on function public.accounts_other_transactions(text, text, date, date, integer, integer) to authenticated;

-- the audit history of one Other transaction (added, edited with before / after, removed), newest first
create or replace function public.accounts_other_history(p_kind text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_type text := case upper(coalesce(p_kind, '')) when 'INCOME' then 'manual_income' when 'EXPENSE' then 'expense' end;
begin
  perform private.require_accounts_desk();
  if v_type is null then raise exception 'VALIDATION_ERROR: Choose Income or Expense.' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'at', a.created_at, 'by', (select p.full_name from public.profiles p where p.id = a.actor_id),
                                                      'before', a.metadata -> 'before', 'after', a.metadata -> 'after') order by a.created_at desc, a.id desc)
                     from public.audit_logs a where a.entity_type = v_type and a.entity_id = p_id), '[]'::jsonb);
end $$;
revoke all on function public.accounts_other_history(text, uuid) from public, anon;
grant execute on function public.accounts_other_history(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Invoice rows: the body of 20270421000100 unchanged, plus each invoice's side (Sales / Support): the order's revenue attribution, else the
--    invoice's purpose (agreed services = Sales, add-ons and the rest = Support), as the income reports decide it.
--    The return type grows by one column, so the function is dropped and created again (its callers are plpgsql and read it by name).
-- ---------------------------------------------------------------------------
drop function if exists private.desk_invoice_rows(uuid);
create or replace function private.desk_invoice_rows(p_customer uuid default null)
returns table (invoice_id uuid, customer_id uuid, invoice_number text, invoice_date date, customer_name text, business_name text, gstin text,
               department_id uuid, taxable numeric, cgst numeric, sgst numeric, igst numeric, total_gst numeric, total numeric,
               paid numeric, balance numeric, pending numeric, pay_status text, tax_treatment text, paid_on date, cancelled boolean, purpose text,
               payment_ledger text, division text)
language sql stable security definer set search_path = '' as $$
  with inv as (
    select g.*, mi.addon_request_id as m_addon, c.department_id as c_dept, c.name as c_name, c.company as c_company
      from public.generated_invoices g
      join public.customers c on c.id = g.customer_id
      left join public.member_invoices mi on mi.id = g.invoice_id
     where p_customer is null or g.customer_id = p_customer
  ),
  cust as (  -- verified / pending money of the customers whose agreed services are invoiced
    select p.customer_id, coalesce(sum(p.amount) filter (where p.status = 'VERIFIED'), 0) verified, coalesce(sum(p.amount) filter (where p.status = 'PENDING'), 0) pending
      from public.customer_payments p where p.customer_id in (select customer_id from inv where payment_ledger = 'CUSTOMER') group by p.customer_id
  ),
  prior as (  -- what the earlier agreed-services invoices of the same customer take first (every one, as invoice_payment_summary does)
    select o.invoice_id, coalesce(sum(o.total_amount) over (partition by o.customer_id order by o.issued_at, o.invoice_id rows between unbounded preceding and 1 preceding), 0) before
      from public.generated_invoices o where o.payment_ledger = 'CUSTOMER' and o.customer_id in (select customer_id from inv where payment_ledger = 'CUSTOMER')
  ),
  addon as (
    select ap.request_id, coalesce(sum(ap.amount) filter (where ap.status = 'VERIFIED'), 0) verified, coalesce(sum(ap.amount) filter (where ap.status = 'PENDING'), 0) pending
      from public.addon_payments ap where ap.request_id in (select m_addon from inv where m_addon is not null) group by ap.request_id
  ),
  own as (
    select ip.invoice_id, coalesce(sum(ip.amount), 0) verified, max(ip.paid_on) last_on
      from public.invoice_payments ip where ip.status = 'VERIFIED' and ip.invoice_id in (select invoice_id from inv) group by ip.invoice_id
  ),
  calc as (
    select i.*,
           case when i.payment_ledger = 'CUSTOMER' then least(greatest(coalesce(cu.verified, 0) - coalesce(pr.before, 0), 0), i.total_amount)
                when i.lifecycle = 'PAID' then i.total_amount
                when i.payment_ledger = 'ADDON' then least(coalesce(ad.verified, 0), i.total_amount)
                else least(coalesce(ow.verified, 0), i.total_amount) end as paid_amt,
           case when i.payment_ledger = 'CUSTOMER' then coalesce(cu.pending, 0) when i.payment_ledger = 'ADDON' then coalesce(ad.pending, 0) else 0 end as pending_amt,
           ow.last_on,
           case when i.payment_ledger = 'CUSTOMER' then 'SALE:' || i.customer_id::text
                when i.payment_ledger = 'ADDON' and i.m_addon is not null then 'ADDON:' || i.m_addon::text
                else 'INV:' || i.invoice_id::text end as order_key,
           case when i.purpose = 'SERVICES' then 'SALES' else 'SUPPORT' end as default_division
      from inv i
      left join cust cu on cu.customer_id = i.customer_id
      left join prior pr on pr.invoice_id = i.invoice_id
      left join addon ad on ad.request_id = i.m_addon
      left join own ow on ow.invoice_id = i.invoice_id
  )
  select c.invoice_id, c.customer_id, c.invoice_number, c.invoice_date, coalesce(nullif(btrim(c.customer_name), ''), c.c_name),
         coalesce(nullif(c.business_name, ''), c.c_company), c.customer_gstin,
         coalesce(ra.department_id, private.revenue_department(c.c_dept, c.default_division)),
         c.subtotal, c.cgst_amount, c.sgst_amount, c.igst_amount, c.total_gst, c.total_amount,
         c.paid_amt, c.total_amount - c.paid_amt, c.pending_amt,
         case when c.paid_amt >= c.total_amount then 'PAID' when c.paid_amt > 0 then 'PARTIAL' else 'UNPAID' end,
         c.tax_treatment, coalesce(c.payment_paid_on, c.last_on), c.cancelled_at is not null, c.purpose, c.payment_ledger,
         coalesce(ra.division, c.default_division)
    from calc c
    left join public.revenue_attributions ra on ra.order_key = c.order_key
$$;
revoke all on function private.desk_invoice_rows(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. GST register: customer-wise GST of every non-cancelled invoice, with the invoice's payment status from the payment records.
--    GST received = the invoice's GST in proportion to what the customer has paid of it (total GST x paid / invoice amount); outstanding GST is
--    the rest. This is the customer's invoice payment, NOT a GST return or a remittance to the government.
--    p_status PAID / PARTIAL / UNPAID; p_division SALES / SUPPORT; the summary and counts cover every filter except the status.
--    A new name (not a new overload of accounts_gst_invoices), so the deployed code and the database never disagree about which one runs.
-- ---------------------------------------------------------------------------
create or replace function public.accounts_gst_register(
  p_status text default null, p_search text default null, p_department uuid default null, p_division text default null,
  p_from date default null, p_to date default null, p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v jsonb;
begin
  perform private.require_accounts_desk();
  if v_status is not null and v_status not in ('PAID', 'PARTIAL', 'UNPAID') then
    raise exception 'VALIDATION_ERROR: Unknown payment status.' using errcode = 'P0001';
  end if;
  if v_div is not null and v_div not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'VALIDATION_ERROR: The end date must be on or after the start date.' using errcode = 'P0001';
  end if;
  with base as (
    select r.*, case when r.total > 0 then round(r.total_gst * least(r.paid, r.total) / r.total, 2) else 0 end as gst_paid
      from private.desk_invoice_rows() r
     where not r.cancelled
       and (p_department is null or r.department_id = p_department)
       and (v_div is null or r.division = v_div)
       and (p_from is null or r.invoice_date >= p_from) and (p_to is null or r.invoice_date <= p_to)
       and (v_term is null or lower(r.invoice_number) like '%' || v_term || '%' or lower(coalesce(r.customer_name, '')) like '%' || v_term || '%'
            or lower(coalesce(r.business_name, '')) like '%' || v_term || '%' or lower(coalesce(r.gstin, '')) like '%' || v_term || '%')
  ), shown as (select * from base where v_status is null or pay_status = v_status)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
               'invoiceId', s.invoice_id, 'customerId', s.customer_id, 'invoiceNumber', s.invoice_number, 'invoiceDate', s.invoice_date,
               'customerName', s.customer_name, 'businessName', s.business_name, 'gstin', s.gstin,
               'departmentId', s.department_id, 'department', (select d.name from public.departments d where d.id = s.department_id), 'division', s.division,
               'taxable', s.taxable, 'cgst', s.cgst, 'sgst', s.sgst, 'igst', s.igst, 'totalGst', s.total_gst, 'total', s.total,
               'amountPaid', s.paid, 'balance', s.balance, 'pending', s.pending, 'gstPaid', s.gst_paid, 'gstOutstanding', s.total_gst - s.gst_paid,
               'status', s.pay_status, 'taxTreatment', s.tax_treatment, 'paidOn', s.paid_on) order by s.invoice_date desc, s.invoice_number desc)
                         from (select * from shown order by invoice_date desc, invoice_number desc limit v_size offset (v_page - 1) * v_size) s), '[]'::jsonb),
    'total', (select count(*) from shown),
    'counts', jsonb_build_object('ALL', (select count(*) from base), 'PAID', (select count(*) from base where pay_status = 'PAID'),
                                 'PARTIAL', (select count(*) from base where pay_status = 'PARTIAL'), 'UNPAID', (select count(*) from base where pay_status = 'UNPAID')),
    'summary', (select jsonb_build_object('taxable', coalesce(sum(taxable), 0), 'gst', coalesce(sum(total_gst), 0), 'cgst', coalesce(sum(cgst), 0),
                                          'sgst', coalesce(sum(sgst), 0), 'igst', coalesce(sum(igst), 0), 'invoiced', coalesce(sum(total), 0),
                                          'paid', coalesce(sum(paid), 0), 'unpaid', coalesce(sum(balance), 0),
                                          'gstReceived', coalesce(sum(gst_paid), 0), 'gstOutstanding', coalesce(sum(total_gst - gst_paid), 0),
                                          'invoiceCount', count(*)) from base),
    'page', v_page, 'pageSize', v_size) into v;
  return v;
end $$;
revoke all on function public.accounts_gst_register(text, text, uuid, text, date, date, integer, integer) from public, anon;
grant execute on function public.accounts_gst_register(text, text, uuid, text, date, date, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Customers ledger: every CRM customer that has bought or been invoiced (the same customers the desk has listed), with what was invoiced,
--    paid and is outstanding (the invoice payment rule above), the payment status, the department and Sales / Support (from its invoices,
--    else its orders: a first sale is Sales, an add-on, renewal or monthly plan is Support). One row per customer record: nothing is copied.
--    p_status PAID / PARTIAL / UNPAID / NO_INVOICE; the date range applies to the invoice dates (the totals are for the invoices in it).
-- ---------------------------------------------------------------------------
create or replace function public.accounts_customer_ledger(
  p_search text default null, p_department uuid default null, p_division text default null, p_status text default null,
  p_from date default null, p_to date default null, p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_dated boolean := p_from is not null or p_to is not null;
  v jsonb;
begin
  perform private.require_accounts_desk();
  if v_status is not null and v_status not in ('PAID', 'PARTIAL', 'UNPAID', 'NO_INVOICE') then
    raise exception 'VALIDATION_ERROR: Unknown payment status.' using errcode = 'P0001';
  end if;
  if v_div is not null and v_div not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'VALIDATION_ERROR: The end date must be on or after the start date.' using errcode = 'P0001';
  end if;
  with inv as (
    select r.customer_id, count(*) n, sum(r.total) invoiced, sum(r.paid) paid, sum(r.balance) balance, max(r.invoice_date) last_inv,
           bool_or(r.division = 'SALES') has_sales, bool_or(r.division = 'SUPPORT') has_support
      from private.desk_invoice_rows() r
     where not r.cancelled and (p_from is null or r.invoice_date >= p_from) and (p_to is null or r.invoice_date <= p_to)
     group by r.customer_id
  ), ords as (
    select o.customer_id, count(*) n, max(o.billed_at) last_at, bool_or(o.order_type = 'INITIAL_SALE') has_sales, bool_or(o.order_type <> 'INITIAL_SALE') has_support
      from private.desk_customer_orders() o group by o.customer_id
  ), base as (
    select c.id, c.name, c.company, c.phone, c.email, c.customer_code, c.department_id,
           coalesce(i.n, 0) invoice_count, coalesce(i.invoiced, 0) invoiced, coalesce(i.paid, 0) paid, coalesce(i.balance, 0) balance,
           coalesce(i.has_sales, o.has_sales, false) has_sales, coalesce(i.has_support, o.has_support, false) has_support,
           greatest(i.last_inv::timestamptz, o.last_at) last_at,
           case when coalesce(i.n, 0) = 0 then 'NO_INVOICE' when coalesce(i.balance, 0) <= 0 then 'PAID' when coalesce(i.paid, 0) > 0 then 'PARTIAL' else 'UNPAID' end status
      from public.customers c
      left join inv i on i.customer_id = c.id
      left join ords o on o.customer_id = c.id
     where (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') or o.n is not null or i.n is not null)
       and (not v_dated or i.n is not null)
       and (p_department is null or c.department_id = p_department)
       and (v_term is null or lower(c.name) like '%' || v_term || '%' or lower(coalesce(c.company, '')) like '%' || v_term || '%'
            or lower(coalesce(c.email, '')) like '%' || v_term || '%' or coalesce(c.phone, '') like '%' || v_term || '%'
            or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
  ), sel as (
    select * from base
     where (v_div is null or (v_div = 'SALES' and has_sales) or (v_div = 'SUPPORT' and has_support))
       and (v_status is null or status = v_status)
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
               'customerId', b.id, 'name', b.name, 'company', b.company, 'phone', b.phone, 'email', b.email, 'customerCode', b.customer_code,
               'departmentId', b.department_id, 'department', (select d.name from public.departments d where d.id = b.department_id),
               'businessType', case when b.has_sales and b.has_support then 'BOTH' when b.has_sales then 'SALES' when b.has_support then 'SUPPORT' end,
               'invoiceCount', b.invoice_count, 'invoiced', b.invoiced, 'paid', b.paid, 'outstanding', b.balance, 'status', b.status, 'lastActivityAt', b.last_at)
               order by b.last_at desc nulls last, lower(b.name))
                         from (select * from sel order by last_at desc nulls last, lower(name) limit v_size offset (v_page - 1) * v_size) b), '[]'::jsonb),
    'total', (select count(*) from sel),
    'summary', (select jsonb_build_object('customers', count(*), 'invoiced', coalesce(sum(invoiced), 0), 'paid', coalesce(sum(paid), 0),
                                          'outstanding', coalesce(sum(balance), 0)) from sel),
    'page', v_page, 'pageSize', v_size) into v;
  return v;
end $$;
revoke all on function public.accounts_customer_ledger(text, uuid, text, text, date, date, integer, integer) from public, anon;
grant execute on function public.accounts_customer_ledger(text, uuid, text, text, date, date, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Customer history (the body of 20270421000100) plus each invoice's side, GSTIN and tax treatment, the payment receipts and the adjustments
-- ---------------------------------------------------------------------------
create or replace function public.accounts_desk_customer_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
  v_orders jsonb; v_invoices jsonb; v_services jsonb; v_tx jsonb; v_summary jsonb; v_receipts jsonb; v_adjust jsonb;
begin
  perform private.require_accounts_desk();
  select * into c from public.customers where id = p_customer;
  if c.id is null then raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'orderKey', o.order_key, 'type', o.order_type, 'date', o.billed_at, 'billed', o.billed,
           'department', (select d.name from public.departments d where d.id = o.department_id),
           'collected', coalesce(l.collected, 0), 'pending', coalesce(l.pending, 0),
           'outstanding', greatest(o.billed - coalesce(l.collected, 0), 0),
           'paymentStatus', case when coalesce(l.collected, 0) >= o.billed and o.billed > 0 then 'PAID' when coalesce(l.collected, 0) > 0 then 'PARTIAL'
                                 when coalesce(l.pending, 0) > 0 then 'AWAITING_VERIFICATION' else 'UNPAID' end,
           'services', l.services) order by o.billed_at desc), '[]'::jsonb)
    into v_orders
    from private.desk_customer_orders() o
    left join (select x.order_key, sum(x.amount) filter (where x.status = 'COLLECTED') collected, sum(x.amount) filter (where x.status = 'PENDING') pending,
                      string_agg(distinct x.service, ', ') services
                 from private.business_ledger() x where x.customer_id = p_customer group by x.order_key) l on l.order_key = o.order_key
   where o.customer_id = p_customer;

  select coalesce(jsonb_agg(jsonb_build_object(
           'invoiceId', r.invoice_id, 'invoiceNumber', r.invoice_number, 'invoiceDate', r.invoice_date, 'amount', r.total,
           'taxable', r.taxable, 'gst', r.total_gst, 'cgst', r.cgst, 'sgst', r.sgst, 'igst', r.igst, 'cancelled', r.cancelled,
           'department', (select d.name from public.departments d where d.id = r.department_id), 'division', r.division, 'gstin', r.gstin,
           'taxTreatment', r.tax_treatment,
           'amountPaid', case when r.cancelled then 0 else r.paid end, 'outstanding', case when r.cancelled then 0 else r.balance end,
           'paymentStatus', case when r.cancelled then 'CANCELLED' else r.pay_status end,
           'paidOn', r.paid_on, 'gstStatus', gx.gst_status, 'gstRemaining', gx.gst_remaining,
           'items', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(s.name, i.particulars), 'particulars', i.particulars, 'serviceCode', i.service_code,
                                                                  'amount', i.total_amount, 'gst', i.gst_amount) order by i.position)
                                from public.generated_invoice_items i left join public.crm_services s on s.code = i.service_code
                               where i.invoice_id = r.invoice_id), '[]'::jsonb))
         order by r.invoice_date desc, r.invoice_number desc), '[]'::jsonb)
    into v_invoices
    from private.desk_invoice_rows(p_customer) r
    left join (select x.invoice_id, x.gst_status, x.gst_remaining from private.desk_gst_invoices() x where x.customer_id = p_customer) gx on gx.invoice_id = r.invoice_id;

  -- the summary: purchases from the orders (paid = verified payments, outstanding = billed - paid per order), invoiced from the invoices
  select jsonb_build_object('purchases', count(*), 'billed', coalesce(sum(o.billed), 0), 'paid', coalesce(sum(coalesce(l.collected, 0)), 0),
                            'outstanding', coalesce(sum(greatest(o.billed - coalesce(l.collected, 0), 0)), 0),
                            'invoiced', (select coalesce(sum(r.total), 0) from private.desk_invoice_rows(p_customer) r where not r.cancelled),
                            'invoiceCount', (select count(*) from private.desk_invoice_rows(p_customer) r where not r.cancelled))
    into v_summary
    from private.desk_customer_orders() o
    left join (select x.order_key, sum(x.amount) filter (where x.status = 'COLLECTED') collected
                 from private.business_ledger() x where x.customer_id = p_customer group by x.order_key) l on l.order_key = o.order_key
   where o.customer_id = p_customer;

  -- every payment of this customer (verified, pending, refunded), newest first
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', x.tx_key, 'date', x.occurred_at, 'type', x.tx_type, 'amount', x.amount, 'status', x.status, 'method', x.method,
           'reference', x.reference, 'service', x.service, 'department', (select d.name from public.departments d where d.id = x.department_id))
         order by x.occurred_at desc), '[]'::jsonb)
    into v_tx
    from private.business_ledger() x where x.customer_id = p_customer;

  select coalesce(jsonb_agg(jsonb_build_object(
           'serviceCode', cs.service_code, 'name', coalesce(s.name, cs.service_code), 'plan', cs.plan_name, 'price', cs.price, 'billingCycle', cs.billing_cycle,
           'status', cs.service_status, 'startedOn', coalesce(cs.started_on, cs.activated_at::date, cs.created_at::date), 'renewsOn', cs.renews_on,
           'current', coalesce(cs.service_status, 'LIVE') not in ('EXPIRED', 'CANCELLED'))
         order by coalesce(cs.service_status, 'LIVE') in ('EXPIRED', 'CANCELLED'), cs.created_at desc), '[]'::jsonb)
    into v_services
    from public.customer_services cs left join public.crm_services s on s.code = cs.service_code
   where cs.customer_id = p_customer;

  -- payment receipts: the payment proofs stored for this customer (opened through the existing short-lived proof link)
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type, 'uploadedAt', f.created_at, 'source', f.source,
                                               'paymentId', f.payment_id) order by f.created_at desc), '[]'::jsonb)
    into v_receipts
    from public.payment_proof_files f where f.customer_id = p_customer and f.status = 'READY';

  -- adjustments: payments refunded / reversed or rejected, and cancelled invoices (the CRM records no discount field on invoices or payments)
  select coalesce(jsonb_agg(a.j order by a.at desc), '[]'::jsonb) into v_adjust from (
    select x.occurred_at at, jsonb_build_object('kind', case x.status when 'REFUNDED' then 'PAYMENT_REVERSED' else 'PAYMENT_REJECTED' end, 'date', x.occurred_at,
             'amount', x.amount, 'reference', x.reference, 'method', x.method, 'note', x.service) j
      from private.business_ledger() x where x.customer_id = p_customer and x.status in ('REFUNDED', 'REJECTED')
    union all
    select g.cancelled_at, jsonb_build_object('kind', 'INVOICE_CANCELLED', 'date', g.cancelled_at, 'amount', g.total_amount, 'reference', g.invoice_number,
             'method', null, 'note', null)
      from public.generated_invoices g where g.customer_id = p_customer and g.cancelled_at is not null) a;

  return jsonb_build_object(
    'customer', jsonb_build_object('customerId', c.id, 'name', c.name, 'company', c.company, 'phone', c.phone, 'email', c.email,
                                   'customerCode', c.customer_code, 'customerSince', c.customer_since, 'stage', c.lifecycle_stage),
    'orders', v_orders, 'invoices', v_invoices, 'services', v_services, 'transactions', v_tx, 'summary', v_summary,
    'receipts', v_receipts, 'adjustments', v_adjust, 'discountsRecorded', false,
    'hasHistory', jsonb_array_length(v_orders) > 0 or jsonb_array_length(v_invoices) > 0);
end $$;
revoke all on function public.accounts_desk_customer_history(uuid) from public, anon;
grant execute on function public.accounts_desk_customer_history(uuid) to authenticated;

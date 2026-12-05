-- =============================================================================
-- Payment proof (screenshot / PDF) of a customer's payment: SALES-004 and SALES-011.
--
-- Sales uploads the proof of what the customer paid BEFORE sending the customer to Accounts (the next migration makes it mandatory);
-- Accounts can see it there, and can attach its own proof to the customer or to one recorded payment after the sale was confirmed.
-- One store for both: the same file is never uploaded twice, and nothing is copied between a "Sales" and an "Accounts" table.
--
-- The files are PRIVATE (no public address): the browser uploads straight to storage with a signed, single-use link the API issues AFTER the
-- database allowed it; the API checks the stored object's size and real content type; a file is opened through a link that works for
-- 2 minutes, issued only when the database says the caller may see the customer. The same steps as the visit photos and the recharge screenshots.
-- Safe to run twice. Nothing is deleted.
-- =============================================================================

create table if not exists public.payment_proof_files (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  -- set when Sales sends the customer to Accounts: the request this proof belongs to
  request_id uuid references public.payment_requests (id) on delete set null,
  -- set when Accounts attaches the proof to one recorded payment
  payment_id uuid references public.customer_payments (id) on delete set null,
  uploader_id uuid not null references public.profiles (id) on delete cascade,
  source text not null check (source in ('SALES', 'ACCOUNTS')),
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 5242880),
  status text not null default 'PENDING' check (status in ('PENDING', 'READY', 'FAILED')),
  storage_bucket text not null default 'payment-proof-files',
  storage_path text not null,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  created_at timestamptz not null default now()
);
create index if not exists payment_proof_files_customer_idx on public.payment_proof_files (customer_id, status);
create index if not exists payment_proof_files_pending_idx on public.payment_proof_files (uploader_id, created_at) where status = 'PENDING';
create index if not exists payment_proof_files_request_idx on public.payment_proof_files (request_id) where request_id is not null;
alter table public.payment_proof_files enable row level security;
revoke all on public.payment_proof_files from public, anon, authenticated;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('payment-proof-files', 'payment-proof-files', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

-- Who may use the proofs of a customer: whoever may work on the customer in Sales (the owner, the Team Lead, the Department Head, the Super Admin)
-- and Accounts staff once the customer has reached Accounts. Decided here, never from a request.
create or replace function private.proof_can_use(p_customer uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_customer(p_customer) or private.accounts_can_view(p_customer)
$$;
revoke all on function private.proof_can_use(uuid) from public, anon, authenticated;

create or replace function public.payment_proof_begin_upload(p_customer uuid, p_file_name text, p_mime text, p_size bigint, p_payment uuid default null)
returns public.payment_proof_files language plpgsql security definer set search_path = '' as $$
declare
  v public.customers;
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  v_accounts boolean := private.is_accounts_staff();
  r public.payment_proof_files;
begin
  if not private.proof_can_use(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into v from public.customers where id = p_customer;
  if length(v_name) < 1 or length(v_name) > 200 then
    raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001';
  end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf') then
    raise exception 'VALIDATION_ERROR: The payment proof must be an image (PNG, JPEG or WebP) or a PDF.' using errcode = 'P0001';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then
    raise exception 'VALIDATION_ERROR: Files can be at most 5 MB.' using errcode = 'P0001';
  end if;
  if not v_accounts then
    -- Sales adds its proof while it still owns the sale; once the customer is with Accounts, Accounts holds the record
    if v.lifecycle_stage not in ('LEAD', 'POTENTIAL') or v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
      raise exception 'CONFLICT: The payment proof can be added before the customer is sent to Accounts (or after Accounts returns it).' using errcode = 'P0001';
    end if;
    if p_payment is not null then
      raise exception 'FORBIDDEN: Only Accounts attaches a proof to a recorded payment.' using errcode = '42501';
    end if;
  elsif p_payment is not null and not exists (select 1 from public.customer_payments p where p.id = p_payment and p.customer_id = p_customer) then
    raise exception 'NOT_FOUND: Payment not found.' using errcode = 'P0001';
  end if;
  update public.payment_proof_files set status = 'FAILED' where uploader_id = private.my_id() and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.payment_proof_files f where f.uploader_id = private.my_id() and f.status = 'PENDING' and f.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'VALIDATION_ERROR: Too many uploads in progress. Wait a moment and try again.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.payment_proof_files f where f.customer_id = p_customer and f.status in ('READY', 'PENDING')) >= 30 then
    raise exception 'VALIDATION_ERROR: This customer already has the most payment proofs that can be kept (30).' using errcode = 'P0001';
  end if;
  insert into public.payment_proof_files (id, customer_id, payment_id, uploader_id, source, file_name, mime_type, size_bytes, storage_path)
  values (v_id, p_customer, p_payment, private.my_id(), case when v_accounts then 'ACCOUNTS' else 'SALES' end, v_name, p_mime, p_size,
          format('%s/%s/%s', p_customer, v_id, private.chat_clean_name(v_name)))
  returning * into r;
  return r;
end $$;

create or replace function private.proof_own_pending(p_file uuid)
returns public.payment_proof_files language plpgsql stable security definer set search_path = '' as $$
declare
  r public.payment_proof_files;
begin
  select * into r from public.payment_proof_files f where f.id = p_file and f.status = 'PENDING' and f.uploader_id = private.my_id();
  if r.id is null or not private.proof_can_use(r.customer_id) then
    raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001';
  end if;
  return r;
end $$;
revoke all on function private.proof_own_pending(uuid) from public, anon, authenticated;

create or replace function public.payment_proof_pending_upload(p_file uuid)
returns public.payment_proof_files language sql stable security definer set search_path = '' as $$
  select * from private.proof_own_pending(p_file)
$$;

create or replace function public.payment_proof_complete_upload(p_file uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.payment_proof_files;
  v public.customers;
begin
  r := private.proof_own_pending(p_file);
  if p_size is null or p_size < 1 or p_size > 5242880 then
    raise exception 'VALIDATION_ERROR: Files can be at most 5 MB.' using errcode = 'P0001';
  end if;
  update public.payment_proof_files set status = 'READY', size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
  select * into v from public.customers where id = r.customer_id;
  perform private.log_customer_activity(r.customer_id, 'PAYMENT_PROOF_ADDED',
    format('Payment proof added by %s: %s', case when r.source = 'ACCOUNTS' then 'Accounts' else 'Sales' end, r.file_name));
  perform private.write_audit('PAYMENT_PROOF_ADDED', 'customer', r.customer_id, v.department_id, v.team_id,
    jsonb_build_object('file_id', r.id, 'source', r.source, 'payment_id', r.payment_id));
  return jsonb_build_object('id', r.id, 'name', r.file_name, 'mime', r.mime_type, 'size', r.size_bytes);
end $$;

create or replace function public.payment_proof_abort_upload(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.payment_proof_files f set status = 'FAILED' where f.id = p_file and f.status = 'PENDING' and f.uploader_id = private.my_id();
end $$;

-- the proofs of one customer: who added each, when, and which request / payment it belongs to
create or replace function public.payment_proofs_list(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.proof_can_use(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.file_name, 'mime', f.mime_type, 'size', f.size_bytes, 'source', f.source,
      'uploadedBy', (select p.full_name from public.profiles p where p.id = f.uploader_id), 'uploadedAt', f.created_at,
      'requestId', f.request_id, 'paymentId', f.payment_id, 'attached', f.request_id is not null)
      order by f.created_at desc, f.id)
    from public.payment_proof_files f where f.customer_id = p_customer and f.status = 'READY'), '[]'::jsonb);
end $$;

-- one proof: whoever may use the customer (checked again every time and written to the audit log)
create or replace function public.payment_proof_download(p_file uuid)
returns public.payment_proof_files language plpgsql security definer set search_path = '' as $$
declare
  f public.payment_proof_files;
  v public.customers;
begin
  select * into f from public.payment_proof_files x where x.id = p_file and x.status = 'READY';
  if f.id is null or not private.proof_can_use(f.customer_id) then
    raise exception 'NOT_FOUND: File not found.' using errcode = 'P0001';
  end if;
  select * into v from public.customers where id = f.customer_id;
  perform private.write_audit('PAYMENT_PROOF_VIEWED', 'customer', f.customer_id, v.department_id, v.team_id, jsonb_build_object('file_id', f.id));
  return f;
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.payment_proof_begin_upload(uuid, text, text, bigint, uuid)', 'public.payment_proof_pending_upload(uuid)',
    'public.payment_proof_complete_upload(uuid, bigint, text)', 'public.payment_proof_abort_upload(uuid)', 'public.payment_proofs_list(uuid)',
    'public.payment_proof_download(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

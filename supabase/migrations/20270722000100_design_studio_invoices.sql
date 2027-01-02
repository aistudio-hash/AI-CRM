-- =============================================================================
-- Amuwa Design Studio: "Upload Invoice" - document storage for the department's invoices (docs/DESIGN_STUDIO_INVOICES.md)
--
-- The Department Head of Amuwa Design Studio (by role and department: private.dsw_is_head, never by e-mail) and the Super Admin upload, open and
-- delete invoice files. Nobody else can list or open one. This only stores documents: Accounts' invoices, payments and GST records are not read or
-- changed here.
--
-- Files are PRIVATE: the browser uploads straight to storage (Cloudflare R2, or the bucket design-studio-invoices) with a signed, single-use link the
-- API issues AFTER the database allowed it; the API checks the stored file's size and real content; a file opens through a link that works for 2
-- minutes. The same steps as HR's reports (20270719000100). A deleted invoice's file is removed from storage; its row stays as the record of who
-- deleted it and when.
-- Run after 20270721000200. Safe to run twice. Nothing is deleted.
-- =============================================================================

create table if not exists public.design_studio_invoices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 150),
  invoice_number text check (length(invoice_number) <= 60),
  client_name text check (length(client_name) <= 150),
  invoice_date date,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  -- PENDING: being uploaded; STORED: listed; FAILED: the upload did not finish; DELETED: the file is gone
  status text not null default 'PENDING' check (status in ('PENDING', 'STORED', 'FAILED', 'DELETED')),
  storage_bucket text not null,
  storage_path text not null,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  uploaded_by uuid references public.profiles (id) on delete set null,
  uploader_name text not null,
  created_at timestamptz not null default now(),
  uploaded_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id) on delete set null
);
create index if not exists design_studio_invoices_list_idx on public.design_studio_invoices (uploaded_at desc, id) where status = 'STORED';
create index if not exists design_studio_invoices_pending_idx on public.design_studio_invoices (uploaded_by, created_at) where status = 'PENDING';
alter table public.design_studio_invoices enable row level security;
revoke all on public.design_studio_invoices from public, anon, authenticated;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('design-studio-invoices', 'design-studio-invoices', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

create or replace function private.ds_invoice_require()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (private.dsw_is_head() or coalesce(private.is_super_admin(), false)) then
    raise exception 'FORBIDDEN: Only the Department Head of Amuwa Design Studio and the Super Admin can open these invoices.' using errcode = '42501';
  end if;
end $$;
create or replace function private.ds_invoice_row(r public.design_studio_invoices)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'title', r.title, 'invoiceNumber', r.invoice_number, 'clientName', r.client_name, 'invoiceDate', r.invoice_date,
    'fileName', r.file_name, 'mimeType', r.mime_type, 'sizeBytes', r.size_bytes, 'uploadedAt', r.uploaded_at, 'uploaderName', r.uploader_name)
$$;
revoke all on function private.ds_invoice_require(), private.ds_invoice_row(public.design_studio_invoices) from public, anon, authenticated;

-- the stored path never holds the file's own name (spaces and signs in a name break signed links); file_name keeps it for the download
create or replace function public.ds_invoice_begin_upload(p_title text, p_number text, p_client text, p_date date, p_file_name text, p_mime text, p_size bigint)
returns public.design_studio_invoices language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  r public.design_studio_invoices;
begin
  perform private.ds_invoice_require();
  if length(btrim(coalesce(p_title, ''))) not between 1 and 150 then raise exception 'VALIDATION_ERROR: Enter the invoice title (up to 150 characters).' using errcode = 'P0001'; end if;
  if length(btrim(coalesce(p_number, ''))) > 60 then raise exception 'VALIDATION_ERROR: The invoice number can have at most 60 characters.' using errcode = 'P0001'; end if;
  if length(btrim(coalesce(p_client, ''))) > 150 then raise exception 'VALIDATION_ERROR: The client name can have at most 150 characters.' using errcode = 'P0001'; end if;
  if length(v_name) not between 1 and 200 then raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001'; end if;
  if p_mime is null or p_mime not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'VALIDATION_ERROR: Upload a PDF, JPG or PNG file.' using errcode = 'P0001'; end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then raise exception 'VALIDATION_ERROR: The file can be at most 10 MB.' using errcode = 'P0001'; end if;
  update public.design_studio_invoices set status = 'FAILED' where uploaded_by = v_me and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.design_studio_invoices x where x.uploaded_by = v_me and x.status = 'PENDING' and x.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'VALIDATION_ERROR: Too many uploads in progress. Wait a moment and try again.' using errcode = 'P0001';
  end if;
  insert into public.design_studio_invoices (id, title, invoice_number, client_name, invoice_date, file_name, mime_type, size_bytes, storage_bucket, storage_path, uploaded_by, uploader_name)
  values (v_id, btrim(p_title), nullif(btrim(coalesce(p_number, '')), ''), nullif(btrim(coalesce(p_client, '')), ''), p_date, v_name, p_mime, p_size,
          'design-studio-invoices', format('%s/invoice.%s', v_id, case p_mime when 'application/pdf' then 'pdf' when 'image/png' then 'png' else 'jpg' end), v_me, (select p.full_name from public.profiles p where p.id = v_me))
  returning * into r;
  return r;
end $$;

create or replace function public.ds_invoice_pending_upload(p_id uuid)
returns public.design_studio_invoices language plpgsql stable security definer set search_path = '' as $$
declare r public.design_studio_invoices;
begin
  perform private.ds_invoice_require();
  select * into r from public.design_studio_invoices x where x.id = p_id and x.uploaded_by = auth.uid() and x.status = 'PENDING';
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  return r;
end $$;

-- the API calls this after it looked at the stored file; completing twice (a lost answer) changes nothing
create or replace function public.ds_invoice_complete_upload(p_id uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.design_studio_invoices;
begin
  perform private.ds_invoice_require();
  select * into r from public.design_studio_invoices x where x.id = p_id and x.uploaded_by = auth.uid() and x.status in ('PENDING', 'STORED') for update;
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  if r.status = 'STORED' then return private.ds_invoice_row(r); end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then raise exception 'VALIDATION_ERROR: The file can be at most 10 MB.' using errcode = 'P0001'; end if;
  update public.design_studio_invoices set status = 'STORED', uploaded_at = now(), size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
  perform private.write_audit('DESIGN_INVOICE_UPLOADED', 'design_studio_invoice', r.id, private.dsw_department(), null, jsonb_build_object('title', r.title, 'fileName', r.file_name));
  return private.ds_invoice_row(r);
end $$;

create or replace function public.ds_invoice_abort_upload(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.ds_invoice_require();
  update public.design_studio_invoices x set status = 'FAILED' where x.id = p_id and x.status = 'PENDING' and x.uploaded_by = auth.uid();
end $$;

create or replace function public.ds_invoices_list(p_search text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text := lower(btrim(coalesce(p_search, '')));
begin
  perform private.ds_invoice_require();
  return (
    with f as (select * from public.design_studio_invoices x where x.status = 'STORED'
                and (v_q = '' or position(v_q in lower(concat_ws(' ', x.title, x.invoice_number, x.client_name, x.file_name))) > 0))
    select jsonb_build_object('total', (select count(*) from f),
      'rows', coalesce((select jsonb_agg(private.ds_invoice_row(r::public.design_studio_invoices) order by r.uploaded_at desc, r.id)
                          from (select * from f order by f.uploaded_at desc, f.id limit greatest(1, least(coalesce(p_limit, 20), 100)) offset greatest(0, coalesce(p_offset, 0))) r), '[]'::jsonb)));
end $$;

-- one invoice to view, download or delete
create or replace function public.ds_invoice_open(p_id uuid)
returns public.design_studio_invoices language plpgsql stable security definer set search_path = '' as $$
declare r public.design_studio_invoices;
begin
  perform private.ds_invoice_require();
  select * into r from public.design_studio_invoices x where x.id = p_id and x.status = 'STORED';
  if r.id is null then raise exception 'NOT_FOUND: Invoice not found. It may have been deleted.' using errcode = 'P0001'; end if;
  return r;
end $$;

-- the API calls this after the file is gone from storage
create or replace function public.ds_invoice_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.design_studio_invoices;
begin
  perform private.ds_invoice_require();
  update public.design_studio_invoices set status = 'DELETED', deleted_at = now(), deleted_by = auth.uid() where id = p_id and status = 'STORED' returning * into r;
  if r.id is null then raise exception 'NOT_FOUND: Invoice not found. It may have been deleted.' using errcode = 'P0001'; end if;
  perform private.write_audit('DESIGN_INVOICE_DELETED', 'design_studio_invoice', r.id, private.dsw_department(), null, jsonb_build_object('title', r.title, 'fileName', r.file_name));
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ds\_invoice%' loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';

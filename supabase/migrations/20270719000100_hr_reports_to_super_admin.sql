-- =============================================================================
-- HR sends a report to the Super Admin (Managing Director): "Submit Reports to Super Admin" / "HR Reviews of AI Studio"
--
-- A named HR member (hr_report_senders; only Simran Kumari is added) sends an Excel, CSV or PDF file, or the link of a Google Sheet, with a title
-- and a note. It reaches every active Super Admin: a notification, and the page "HR Reviews of AI Studio" in their menu. The sender sees what they
-- sent and whether it was opened. Nobody else can list or open a report: not other HR members, not AI Studio.
--
-- Files are PRIVATE (bucket hr-md-reports): the browser uploads straight to storage with a signed, single-use link the API issues AFTER the
-- database allowed it; the API checks the stored file's size and real content; a file opens through a link that works for 2 minutes. The same
-- steps as the AI Studio evidence files (20270414001500). A sent report is never changed or deleted.
-- Another sender: insert into public.hr_report_senders (profile_id) values ('<their id>');
-- Safe to run twice. Nothing is deleted.
-- =============================================================================

create table if not exists public.hr_report_senders (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.hr_report_senders enable row level security;
revoke all on public.hr_report_senders from public, anon, authenticated;

-- found by her name among the active HR members, only when exactly one matches (as in 20270506000100), so nobody else is added by mistake
do $$
declare
  v_ids uuid[];
begin
  select array_agg(p.id) into v_ids
    from public.profiles p
   where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and private.is_hr_staff_profile(p.id)
     and lower(regexp_replace(btrim(coalesce(p.full_name, '')), '\s+', ' ', 'g')) = 'simran kumari';
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    insert into public.hr_report_senders (profile_id) values (v_ids[1]) on conflict (profile_id) do nothing;
  else
    raise notice 'HR reports to the Super Admin: % active HR member(s) named Simran Kumari; nobody was added.', coalesce(array_length(v_ids, 1), 0);
  end if;
end $$;

create table if not exists public.hr_md_reports (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid references public.profiles (id) on delete set null,
  sender_name text not null,
  title text not null check (length(title) between 3 and 150),
  note text check (length(note) <= 2000),
  kind text not null check (kind in ('FILE', 'LINK')),
  link_url text check (length(link_url) <= 1000),
  file_name text check (length(file_name) between 1 and 200),
  mime_type text check (mime_type in ('application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv')),
  size_bytes bigint check (size_bytes > 0 and size_bytes <= 10485760),
  -- PENDING: the file is being uploaded; SENT: the Super Admin has it; FAILED: the upload did not finish
  status text not null default 'PENDING' check (status in ('PENDING', 'SENT', 'FAILED')),
  storage_bucket text,
  storage_path text,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  seen_at timestamptz,
  seen_by uuid references public.profiles (id) on delete set null,
  check ((kind = 'LINK' and link_url is not null) or (kind = 'FILE' and file_name is not null and mime_type is not null and storage_path is not null))
);
create index if not exists hr_md_reports_sent_idx on public.hr_md_reports (sent_at desc) where status = 'SENT';
create index if not exists hr_md_reports_sender_idx on public.hr_md_reports (sender_id, created_at desc);
alter table public.hr_md_reports enable row level security;
revoke all on public.hr_md_reports from public, anon, authenticated;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('hr-md-reports', 'hr-md-reports', false, 10485760, array['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Who
-- ---------------------------------------------------------------------------
create or replace function private.hr_md_report_can_send()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.uid() is not null and not private.is_super_admin()
    and exists (select 1 from public.hr_report_senders s join public.profiles p on p.id = s.profile_id
                 where s.profile_id = auth.uid() and p.status = 'ACTIVE' and private.is_hr_staff_profile(p.id)), false)
$$;
revoke all on function private.hr_md_report_can_send() from public, anon, authenticated;

create or replace function private.hr_md_report_require_sender()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.hr_md_report_can_send() then
    raise exception 'FORBIDDEN: Only the HR member named for it can send reports to the Super Admin.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.hr_md_report_require_sender() from public, anon, authenticated;

create or replace function public.hr_md_report_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('canSend', private.hr_md_report_can_send(), 'canRead', coalesce(private.is_super_admin(), false))
$$;

create or replace function private.hr_md_report_row(r public.hr_md_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'title', r.title, 'note', r.note, 'kind', r.kind, 'fileName', r.file_name, 'mimeType', r.mime_type,
    'sizeBytes', r.size_bytes, 'senderName', r.sender_name, 'sentAt', r.sent_at, 'seenAt', r.seen_at)
$$;
revoke all on function private.hr_md_report_row(public.hr_md_reports) from public, anon, authenticated;

create or replace function private.hr_md_report_check_text(p_title text, p_note text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if length(btrim(coalesce(p_title, ''))) not between 3 and 150 then
    raise exception 'VALIDATION_ERROR: Give the report a title (3 to 150 characters).' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p_note, ''))) > 2000 then
    raise exception 'VALIDATION_ERROR: The note can have at most 2,000 characters.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.hr_md_report_check_text(text, text) from public, anon, authenticated;

-- the report is with the Super Admin: tell every active one, and keep it in the audit log
create or replace function private.hr_md_report_sent(r public.hr_md_reports)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in select x from private.super_admin_ids() x loop
    perform private.notify_once(v_id, 'HR_REPORT_TO_MD', 'HR report: ' || r.title, r.sender_name || ' sent you a report.', 'hr_md_report', r.id);
  end loop;
  perform private.write_audit('HR_REPORT_SENT_TO_MD', 'hr_md_report', r.id, null, null, jsonb_build_object('title', r.title, 'kind', r.kind, 'fileName', r.file_name));
end $$;
revoke all on function private.hr_md_report_sent(public.hr_md_reports) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------
create or replace function public.hr_md_report_begin_upload(p_title text, p_note text, p_file_name text, p_mime text, p_size bigint)
returns public.hr_md_reports language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  r public.hr_md_reports;
begin
  perform private.hr_md_report_require_sender();
  perform private.hr_md_report_check_text(p_title, p_note);
  if length(v_name) < 1 or length(v_name) > 200 then
    raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001';
  end if;
  if p_mime is null or p_mime not in ('application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv') then
    raise exception 'VALIDATION_ERROR: Upload an Excel file (.xlsx, .xls), a CSV or a PDF.' using errcode = 'P0001';
  end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then
    raise exception 'VALIDATION_ERROR: The file can be at most 10 MB.' using errcode = 'P0001';
  end if;
  update public.hr_md_reports set status = 'FAILED' where sender_id = v_me and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.hr_md_reports x where x.sender_id = v_me and x.status = 'PENDING' and x.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'VALIDATION_ERROR: Too many uploads in progress. Wait a moment and try again.' using errcode = 'P0001';
  end if;
  insert into public.hr_md_reports (id, sender_id, sender_name, title, note, kind, file_name, mime_type, size_bytes, storage_bucket, storage_path)
  values (v_id, v_me, (select p.full_name from public.profiles p where p.id = v_me), btrim(p_title), nullif(btrim(coalesce(p_note, '')), ''), 'FILE', v_name, p_mime, p_size,
          'hr-md-reports', format('%s/%s/%s', v_me, v_id, private.chat_clean_name(v_name)))
  returning * into r;
  return r;
end $$;

create or replace function public.hr_md_report_pending_upload(p_id uuid)
returns public.hr_md_reports language plpgsql stable security definer set search_path = '' as $$
declare
  r public.hr_md_reports;
begin
  perform private.hr_md_report_require_sender();
  select * into r from public.hr_md_reports x where x.id = p_id and x.sender_id = auth.uid() and x.kind = 'FILE' and x.status = 'PENDING';
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  return r;
end $$;

-- the API calls this after it looked at the stored file: now the report is sent
create or replace function public.hr_md_report_complete_upload(p_id uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.hr_md_reports;
begin
  perform private.hr_md_report_require_sender();
  select * into r from public.hr_md_reports x where x.id = p_id and x.sender_id = auth.uid() and x.kind = 'FILE' and x.status in ('PENDING', 'SENT') for update;
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  if r.status = 'SENT' then return private.hr_md_report_row(r); end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then
    raise exception 'VALIDATION_ERROR: The file can be at most 10 MB.' using errcode = 'P0001';
  end if;
  update public.hr_md_reports set status = 'SENT', sent_at = now(), size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
  perform private.hr_md_report_sent(r);
  return private.hr_md_report_row(r);
end $$;

create or replace function public.hr_md_report_abort_upload(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.hr_md_reports x set status = 'FAILED' where x.id = p_id and x.status = 'PENDING' and x.sender_id = auth.uid();
end $$;

create or replace function public.hr_md_report_send_link(p_title text, p_note text, p_url text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_url text := btrim(coalesce(p_url, ''));
  r public.hr_md_reports;
begin
  perform private.hr_md_report_require_sender();
  perform private.hr_md_report_check_text(p_title, p_note);
  if length(v_url) > 1000 or v_url !~ '^https://(docs|drive)\.google\.com/[^[:space:]<>"]+$' then
    raise exception 'VALIDATION_ERROR: Paste the link of the Google Sheet. It starts with https://docs.google.com/ or https://drive.google.com/.' using errcode = 'P0001';
  end if;
  -- a double press, or a retry after a lost answer: the same report, sent once
  perform pg_advisory_xact_lock(hashtextextended('hr_md_report:' || v_me::text, 0));
  select * into r from public.hr_md_reports x
   where x.sender_id = v_me and x.kind = 'LINK' and x.status = 'SENT' and x.link_url = v_url and x.title = btrim(p_title) and x.sent_at > now() - interval '2 minutes'
   order by x.sent_at desc limit 1;
  if r.id is not null then return private.hr_md_report_row(r); end if;
  insert into public.hr_md_reports (sender_id, sender_name, title, note, kind, link_url, status, sent_at)
  values (v_me, (select p.full_name from public.profiles p where p.id = v_me), btrim(p_title), nullif(btrim(coalesce(p_note, '')), ''), 'LINK', v_url, 'SENT', now())
  returning * into r;
  perform private.hr_md_report_sent(r);
  return private.hr_md_report_row(r);
end $$;

-- ---------------------------------------------------------------------------
-- Reading: the Super Admin reads every report, a sender their own
-- ---------------------------------------------------------------------------
create or replace function public.hr_md_reports_list(p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_all boolean := coalesce(private.is_super_admin(), false);
  v_me uuid := auth.uid();
begin
  if not v_all then perform private.hr_md_report_require_sender(); end if;
  return jsonb_build_object(
    'total', (select count(*) from public.hr_md_reports r where r.status = 'SENT' and (v_all or r.sender_id = v_me)),
    'unseen', (select count(*) from public.hr_md_reports r where r.status = 'SENT' and r.seen_at is null and (v_all or r.sender_id = v_me)),
    'rows', coalesce((select jsonb_agg(private.hr_md_report_row(r) order by r.sent_at desc, r.id)
                        from (select * from public.hr_md_reports x where x.status = 'SENT' and (v_all or x.sender_id = v_me)
                               order by x.sent_at desc, x.id limit greatest(1, least(coalesce(p_limit, 20), 100)) offset greatest(0, coalesce(p_offset, 0))) r), '[]'::jsonb));
end $$;

-- one report to open; the first time a Super Admin opens it, it is marked as seen
create or replace function public.hr_md_report_open(p_id uuid)
returns public.hr_md_reports language plpgsql security definer set search_path = '' as $$
declare
  v_all boolean := coalesce(private.is_super_admin(), false);
  r public.hr_md_reports;
begin
  if not v_all then perform private.hr_md_report_require_sender(); end if;
  select * into r from public.hr_md_reports x where x.id = p_id and x.status = 'SENT' and (v_all or x.sender_id = auth.uid());
  if r.id is null then raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001'; end if;
  if v_all and r.seen_at is null then
    update public.hr_md_reports set seen_at = now(), seen_by = auth.uid() where id = r.id and seen_at is null;
    select * into r from public.hr_md_reports x where x.id = p_id;
  end if;
  return r;
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.hr_md_report_access()', 'public.hr_md_report_begin_upload(text, text, text, text, bigint)', 'public.hr_md_report_pending_upload(uuid)',
    'public.hr_md_report_complete_upload(uuid, bigint, text)', 'public.hr_md_report_abort_upload(uuid)', 'public.hr_md_report_send_link(text, text, text)',
    'public.hr_md_reports_list(integer, integer)', 'public.hr_md_report_open(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- HR's reports to the Super Admin: edit a sent report
--
-- The sender edits their own sent report: the title, the note, the Google Sheet link, or a new file in place of the old one. It stays the SAME
-- report (same id, same submission date), so the Super Admin never sees a duplicate and always opens the latest version.
--   * updated_at: when it was last edited (null = never). An edit makes the report unseen again and tells the Super Admins.
--   * A new file is uploaded beside the old one as a PENDING row with replaces_id. Only after the API checked the stored file do the two rows
--     change places in one transaction; if the upload fails, the sent report is untouched.
--   * The earlier version is kept privately with status REPLACED. It is not listed and cannot be opened in the CRM. No file is deleted.
-- Who may send and read is unchanged (20270719000100). Safe to run twice. Nothing is deleted. Run 20270719000100 first.
-- =============================================================================

alter table public.hr_md_reports add column if not exists updated_at timestamptz;
alter table public.hr_md_reports add column if not exists replaces_id uuid references public.hr_md_reports (id);
alter table public.hr_md_reports drop constraint if exists hr_md_reports_status_check;
alter table public.hr_md_reports add constraint hr_md_reports_status_check check (status in ('PENDING', 'SENT', 'FAILED', 'REPLACED'));
create index if not exists hr_md_reports_replaces_idx on public.hr_md_reports (replaces_id) where replaces_id is not null;

-- as in 20270719000100, with updatedAt, and the link for its own sender (to fill the edit form)
create or replace function private.hr_md_report_row(r public.hr_md_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'title', r.title, 'note', r.note, 'kind', r.kind, 'fileName', r.file_name, 'mimeType', r.mime_type,
    'sizeBytes', r.size_bytes, 'senderName', r.sender_name, 'sentAt', r.sent_at, 'seenAt', r.seen_at, 'updatedAt', r.updated_at,
    'url', case when r.sender_id = auth.uid() then r.link_url end)
$$;
revoke all on function private.hr_md_report_row(public.hr_md_reports) from public, anon, authenticated;

-- the edited report is with the Super Admin: tell every active one, and keep before / after in the audit log
create or replace function private.hr_md_report_edited(p_before public.hr_md_reports, p_after public.hr_md_reports)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  for v_id in select x from private.super_admin_ids() x loop
    perform private.notify_once(v_id, 'HR_REPORT_TO_MD', 'HR report updated: ' || p_after.title, p_after.sender_name || ' updated a report.', 'hr_md_report', p_after.id);
  end loop;
  perform private.write_audit('HR_REPORT_TO_MD_EDITED', 'hr_md_report', p_after.id, null, null, jsonb_build_object(
    'before', jsonb_build_object('title', p_before.title, 'note', p_before.note, 'fileName', p_before.file_name, 'url', p_before.link_url, 'path', p_before.storage_path),
    'after', jsonb_build_object('title', p_after.title, 'note', p_after.note, 'fileName', p_after.file_name, 'url', p_after.link_url, 'path', p_after.storage_path)));
end $$;
revoke all on function private.hr_md_report_edited(public.hr_md_reports, public.hr_md_reports) from public, anon, authenticated;

-- the caller's own sent report, locked for the edit
create or replace function private.hr_md_report_own_sent(p_id uuid)
returns public.hr_md_reports language plpgsql security definer set search_path = '' as $$
declare
  r public.hr_md_reports;
begin
  perform private.hr_md_report_require_sender();
  select * into r from public.hr_md_reports x where x.id = p_id and x.sender_id = auth.uid() and x.status = 'SENT' for update;
  if r.id is null then raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001'; end if;
  return r;
end $$;
revoke all on function private.hr_md_report_own_sent(uuid) from public, anon, authenticated;

-- title, note and (for a Google Sheet) the link; p_url null keeps the link
create or replace function public.hr_md_report_update(p_id uuid, p_title text, p_note text, p_url text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old public.hr_md_reports;
  v_new public.hr_md_reports;
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  v_old := private.hr_md_report_own_sent(p_id);
  perform private.hr_md_report_check_text(p_title, p_note);
  if v_url is not null and v_old.kind <> 'LINK' then
    raise exception 'VALIDATION_ERROR: This report is a file. Choose a new file instead of a link.' using errcode = 'P0001';
  end if;
  if v_url is not null and (length(v_url) > 1000 or v_url !~ '^https://(docs|drive)\.google\.com/[^[:space:]<>"]+$') then
    raise exception 'VALIDATION_ERROR: Paste the link of the Google Sheet. It starts with https://docs.google.com/ or https://drive.google.com/.' using errcode = 'P0001';
  end if;
  -- nothing changed (or the same save sent twice): no new "updated" and no second notification
  if v_old.title = btrim(p_title) and v_old.note is not distinct from nullif(btrim(coalesce(p_note, '')), '') and (v_url is null or v_url = v_old.link_url) then
    return private.hr_md_report_row(v_old);
  end if;
  update public.hr_md_reports set title = btrim(p_title), note = nullif(btrim(coalesce(p_note, '')), ''), link_url = coalesce(v_url, link_url),
    updated_at = now(), seen_at = null, seen_by = null where id = v_old.id returning * into v_new;
  perform private.hr_md_report_edited(v_old, v_new);
  return private.hr_md_report_row(v_new);
end $$;

-- books the upload of the new file; the sent report does not change before the upload is complete
create or replace function public.hr_md_report_begin_replace(p_id uuid, p_title text, p_note text, p_file_name text, p_mime text, p_size bigint)
returns public.hr_md_reports language plpgsql security definer set search_path = '' as $$
declare
  v_old public.hr_md_reports;
  r public.hr_md_reports;
begin
  v_old := private.hr_md_report_own_sent(p_id);
  if v_old.kind <> 'FILE' then
    raise exception 'VALIDATION_ERROR: This report is a Google Sheet. Change its link instead of uploading a file.' using errcode = 'P0001';
  end if;
  r := public.hr_md_report_begin_upload(p_title, p_note, p_file_name, p_mime, p_size);
  update public.hr_md_reports set replaces_id = v_old.id where id = r.id returning * into r;
  return r;
end $$;

-- as in 20270719000100 for a new report; an upload with replaces_id becomes the file of that report instead
create or replace function public.hr_md_report_complete_upload(p_id uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.hr_md_reports;
  v_old public.hr_md_reports;
  v_new public.hr_md_reports;
begin
  perform private.hr_md_report_require_sender();
  select * into r from public.hr_md_reports x where x.id = p_id and x.sender_id = auth.uid() and x.kind = 'FILE'
     and (x.status in ('PENDING', 'SENT') or (x.status = 'REPLACED' and x.replaces_id is not null)) for update;
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  if r.status = 'SENT' then return private.hr_md_report_row(r); end if;
  -- the answer of a finished replacement was lost and it is completed again
  if r.status = 'REPLACED' then return private.hr_md_report_row(private.hr_md_report_own_sent(r.replaces_id)); end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then
    raise exception 'VALIDATION_ERROR: The file can be at most 10 MB.' using errcode = 'P0001';
  end if;
  if r.replaces_id is null then
    update public.hr_md_reports set status = 'SENT', sent_at = now(), size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
    perform private.hr_md_report_sent(r);
    return private.hr_md_report_row(r);
  end if;
  v_old := private.hr_md_report_own_sent(r.replaces_id);
  update public.hr_md_reports set title = r.title, note = r.note, file_name = r.file_name, mime_type = r.mime_type, size_bytes = p_size, storage_bucket = r.storage_bucket,
    storage_path = r.storage_path, storage_provider = r.storage_provider, storage_ref = r.storage_ref, storage_etag = coalesce(p_etag, r.storage_etag),
    updated_at = now(), seen_at = null, seen_by = null where id = v_old.id returning * into v_new;
  -- the upload's row keeps the earlier version
  update public.hr_md_reports set status = 'REPLACED', title = v_old.title, note = v_old.note, file_name = v_old.file_name, mime_type = v_old.mime_type, size_bytes = v_old.size_bytes,
    storage_bucket = v_old.storage_bucket, storage_path = v_old.storage_path, storage_provider = v_old.storage_provider, storage_ref = v_old.storage_ref,
    storage_etag = v_old.storage_etag, sent_at = coalesce(v_old.updated_at, v_old.sent_at), seen_at = v_old.seen_at, seen_by = v_old.seen_by where id = r.id;
  perform private.hr_md_report_edited(v_old, v_new);
  return private.hr_md_report_row(v_new);
end $$;

-- as in 20270719000100; the last sent or edited report is first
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
    'rows', coalesce((select jsonb_agg(private.hr_md_report_row(r) order by coalesce(r.updated_at, r.sent_at) desc, r.id)
                        from (select * from public.hr_md_reports x where x.status = 'SENT' and (v_all or x.sender_id = v_me)
                               order by coalesce(x.updated_at, x.sent_at) desc, x.id limit greatest(1, least(coalesce(p_limit, 20), 100)) offset greatest(0, coalesce(p_offset, 0))) r), '[]'::jsonb));
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.hr_md_report_update(uuid, text, text, text)', 'public.hr_md_report_begin_replace(uuid, text, text, text, text, bigint)',
    'public.hr_md_report_complete_upload(uuid, bigint, text)', 'public.hr_md_reports_list(integer, integer)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

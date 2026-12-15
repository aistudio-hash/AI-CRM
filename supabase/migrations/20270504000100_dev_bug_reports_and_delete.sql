-- =============================================================================
-- Developers > Bugs: a simple bug table, "Delete bug", and the bug report the developers send to HR (HR > Bugs).
-- Run after 20270502000100_crocodial_activity_reports.sql. Additive and safe to run twice. Redefines no existing function.
--
--   public.bug_board()                 every active bug with the columns the Bugs table shows (developers only), the counts, and a hash of the data
--   public.bug_dev_delete(id)          deletes one bug: the Team Lead (any bug) or the developer who reported it (their own). Audited with a copy.
--   public.dev_bug_reports             one row per report sent to HR: the report as it was drawn (a copy, with no link to the bugs) and its stored PDF
--   public.bug_report_access()         what the caller may open: send (a developer) / read (HR leadership and the Super Admin)
--   public.bug_report_submit(...)      records the stored PDF, refuses a duplicate, tells HR, audits
--   public.bug_reports_list(...)       the reports received (HR) or sent (the developer's own history)
--   public.bug_report_get(id, action)  one report with where its file is stored; opening and downloading are audited
--
-- A report keeps its own copy of the bugs and its own PDF, so deleting or changing a bug later never changes a report already sent.
-- HR has read-only access: there is no function that changes or deletes a report.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The reports sent to HR
-- ---------------------------------------------------------------------------
create table if not exists public.dev_bug_reports (
  id uuid primary key default gen_random_uuid(),
  report_name text not null check (length(report_name) between 1 and 200),
  total_bugs integer not null check (total_bugs >= 0),
  pending_bugs integer not null check (pending_bugs >= 0),
  in_progress_bugs integer not null check (in_progress_bugs >= 0),
  resolved_bugs integer not null check (resolved_bugs >= 0),
  -- the bugs exactly as they were drawn: what HR was sent, whatever happens to the bugs later
  content jsonb not null,
  data_hash text not null check (length(data_hash) = 32),
  storage_provider text not null default 'SUPABASE' check (storage_provider in ('SUPABASE', 'R2')),
  storage_bucket text not null,
  storage_path text not null,
  storage_ref text,
  storage_etag text,
  file_size bigint not null check (file_size > 0),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  sent_by uuid references public.profiles (id) on delete set null,
  sent_by_name text not null,
  sent_at timestamptz not null default now(),
  request_id uuid not null unique
);
create index if not exists dev_bug_reports_sent_idx on public.dev_bug_reports (sent_at desc);
alter table public.dev_bug_reports enable row level security;
-- no policy and no grant: the rows are reached only through the security definer functions below
revoke all on public.dev_bug_reports from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who is who
-- ---------------------------------------------------------------------------
-- HR members who receive the reports: the Super Admin and every active HR member who is not a Recruiter (the same people private.is_hr_leadership allows)
create or replace function private.bug_report_hr_recipient_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p left join public.departments d on d.id = p.department_id
   where p.status = 'ACTIVE'
     and (p.role = 'SUPER_ADMIN'
          or (d.slug = 'hr' and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') and not coalesce(p.is_operations_head, false)
              and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER'))
$$;
revoke all on function private.bug_report_hr_recipient_ids() from public, anon, authenticated;

create or replace function public.bug_report_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('send', coalesce(private.is_developer(auth.uid()), false), 'read', coalesce(private.is_hr_leadership(), false))
$$;

-- ---------------------------------------------------------------------------
-- 3. The bugs as the table and the report show them
-- ---------------------------------------------------------------------------
-- Assigned To: the primary contact when the Team Lead named one, otherwise the developers who worked on the bug
create or replace function private.bug_board_item(b public.dev_bugs, p_lead boolean, p_me uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', b.id, 'reference', b.reference, 'title', b.title, 'description', b.description, 'reporterName', b.reporter_name,
    'assigneeId', b.assigned_to,
    'assignedTo', coalesce((select p.full_name from public.profiles p where p.id = b.assigned_to),
                           nullif((select string_agg(c ->> 'name', ', ' order by c ->> 'name') from jsonb_array_elements(private.dev_bug_contributors(b.id)) c), '')),
    'priority', b.priority, 'status', b.status, 'createdAt', b.created_at, 'updatedAt', b.updated_at,
    'canDelete', (p_lead or b.reporter_id = p_me))
$$;
revoke all on function private.bug_board_item(public.dev_bugs, boolean, uuid) from public, anon, authenticated;

create or replace function public.bug_board()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  v_lead boolean := private.is_bug_lead(me.id);
  v_items jsonb;
begin
  select coalesce(jsonb_agg(private.bug_board_item(b, v_lead, me.id) order by b.created_at desc, b.id), '[]'::jsonb) into v_items from public.dev_bugs b;
  return jsonb_build_object(
    'isLead', v_lead,
    'items', v_items,
    'counts', jsonb_build_object(
      'total', jsonb_array_length(v_items),
      'pending', (select count(*) from jsonb_array_elements(v_items) x where x ->> 'status' in ('PENDING', 'UNDER_REVIEW', 'NEEDS_INFO')),
      'inProgress', (select count(*) from jsonb_array_elements(v_items) x where x ->> 'status' in ('IN_PROGRESS', 'TESTING')),
      'resolved', (select count(*) from jsonb_array_elements(v_items) x where x ->> 'status' in ('RESOLVED', 'CLOSED'))),
    -- the same bugs in the same state give the same hash: it detects a report that was already sent, and a change between drawing and saving
    'dataHash', md5(v_items::text),
    'generatedAt', now(),
    'generatedBy', jsonb_build_object('id', me.id, 'name', me.full_name));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Delete a bug (the Team Lead: any bug; a developer: a bug they reported themselves)
-- ---------------------------------------------------------------------------
-- The bug, its history, its files' records, its task links and its reply timers go with it (they belong to it). A report already sent keeps its own copy.
create or replace function public.bug_dev_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  b public.dev_bugs;
begin
  select * into b from public.dev_bugs where id = p_id for update;
  if b.id is null then
    raise exception 'NOT_FOUND: Bug not found. It may already have been deleted.' using errcode = 'P0002';
  end if;
  if not (private.is_bug_lead(me.id) or b.reporter_id = me.id) then
    raise exception 'FORBIDDEN: Only the Team Lead, or the developer who reported the bug, can delete it.' using errcode = '42501';
  end if;
  perform private.write_audit('DEV_BUG_DELETED', 'dev_bug', b.id, null, null,
    jsonb_build_object('reference', b.reference, 'title', b.title, 'status', b.status, 'priority', b.priority, 'reporter', b.reporter_name, 'createdAt', b.created_at));
  delete from public.dev_bugs where id = b.id;
  return jsonb_build_object('id', b.id, 'reference', b.reference, 'deleted', true);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Send to HR: record the stored PDF, refuse a duplicate, tell HR
-- ---------------------------------------------------------------------------
create or replace function private.bug_report_json(r public.dev_bug_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'reportName', r.report_name, 'sentById', r.sent_by, 'sentBy', r.sent_by_name, 'sentAt', r.sent_at,
    'totalBugs', r.total_bugs, 'pendingBugs', r.pending_bugs, 'inProgressBugs', r.in_progress_bugs, 'resolvedBugs', r.resolved_bugs,
    'fileName', r.report_name, 'fileSize', r.file_size)
$$;
revoke all on function private.bug_report_json(public.dev_bug_reports) from public, anon, authenticated;

-- The server reads bug_board() as the caller, draws and stores the PDF, then calls this with the board's hash. This function reads the board AGAIN and
-- refuses unless it is still what the PDF was drawn from: what is saved is always what the database says.
create or replace function public.bug_report_submit(p_request_id uuid, p_data_hash text, p_file jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_developer();
  v_board jsonb;
  v_sha text := p_file ->> 'sha256';
  v_size bigint := nullif(p_file ->> 'size', '')::bigint;
  v_prev text;
  v_to uuid;
  v_sent integer := 0;
  rep public.dev_bug_reports;
begin
  if p_request_id is null then
    raise exception 'VALIDATION_ERROR: The request has no id. Reload the page and try again.' using errcode = '22023';
  end if;
  -- a retried request (a double click, a network retry) returns what the first one did and sends nothing again
  select * into rep from public.dev_bug_reports where request_id = p_request_id;
  if rep.id is not null then
    if rep.sent_by is distinct from me.id then
      raise exception 'CONFLICT: Reload the page and try again.' using errcode = 'P0001';
    end if;
    return jsonb_build_object('report', private.bug_report_json(rep), 'repeated', true);
  end if;
  if p_file is null or p_file ->> 'bucket' is distinct from 'hr-documents' or (p_file ->> 'path') is null or (p_file ->> 'path') not like 'bug-reports/%'
     or v_size is null or v_size <= 0 or v_sha is null or v_sha !~ '^[0-9a-f]{64}$' or coalesce(p_file ->> 'fileName', '') = '' then
    raise exception 'VALIDATION_ERROR: The report file was not stored. Please try again.' using errcode = '22023';
  end if;
  -- one at a time: two clicks on two tabs cannot both pass the duplicate check
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bug_report', 0));
  v_board := public.bug_board();
  if (v_board -> 'counts' ->> 'total')::int = 0 then
    raise exception 'VALIDATION_ERROR: There are no bugs to report.' using errcode = '22023';
  end if;
  if v_board ->> 'dataHash' is distinct from p_data_hash then
    raise exception 'CONFLICT: The bugs changed while the report was being prepared. Please send it again.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.bug_report_hr_recipient_ids()) then
    raise exception 'CONFLICT: No HR member is set up to receive this report yet. Ask the Managing Director.' using errcode = 'P0001';
  end if;
  -- the same bugs in the same state as the last report: HR already has it
  select r.data_hash into v_prev from public.dev_bug_reports r order by r.sent_at desc limit 1;
  if v_prev is not distinct from p_data_hash then
    raise exception 'CONFLICT: This report was already sent to HR and nothing has changed since.' using errcode = 'P0001';
  end if;

  insert into public.dev_bug_reports (report_name, total_bugs, pending_bugs, in_progress_bugs, resolved_bugs, content, data_hash,
      storage_provider, storage_bucket, storage_path, storage_ref, storage_etag, file_size, file_sha256, sent_by, sent_by_name, request_id)
  values (left(p_file ->> 'fileName', 200), (v_board -> 'counts' ->> 'total')::int, (v_board -> 'counts' ->> 'pending')::int, (v_board -> 'counts' ->> 'inProgress')::int,
      (v_board -> 'counts' ->> 'resolved')::int, jsonb_build_object('counts', v_board -> 'counts', 'items', v_board -> 'items', 'generatedAt', v_board -> 'generatedAt'),
      p_data_hash, coalesce(nullif(p_file ->> 'provider', ''), 'SUPABASE'), 'hr-documents', p_file ->> 'path', p_file ->> 'reference', p_file ->> 'etag',
      v_size, v_sha, me.id, me.full_name, p_request_id)
  returning * into rep;

  for v_to in select private.bug_report_hr_recipient_ids() loop
    perform private.notify(v_to, 'DEV_BUG_REPORT_RECEIVED', format('Bug report from %s', me.full_name),
      format('%s bugs: %s pending, %s in progress, %s resolved', rep.total_bugs, rep.pending_bugs, rep.in_progress_bugs, rep.resolved_bugs), 'dev_bug_report', rep.id);
    v_sent := v_sent + 1;
  end loop;
  perform private.write_audit('DEV_BUG_REPORT_SENT', 'dev_bug_report', rep.id, null, null, jsonb_build_object('total', rep.total_bugs, 'notified', v_sent, 'size', v_size));
  return jsonb_build_object('report', private.bug_report_json(rep), 'repeated', false, 'notified', v_sent);
end $$;

-- ---------------------------------------------------------------------------
-- 6. The list (HR: every report; a developer: the ones they sent) and one report
-- ---------------------------------------------------------------------------
create or replace function public.bug_reports_list(p_q text default null, p_from date default null, p_to date default null,
                                                   p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_all boolean := coalesce(private.is_hr_leadership(), false);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
begin
  if v_me is null or not (v_all or private.is_developer(v_me)) then
    raise exception 'FORBIDDEN: You cannot open the bug reports.' using errcode = '42501';
  end if;
  if v_q is not null then
    v_q := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return (
    with f as (
      select r.id, r.sent_at from public.dev_bug_reports r
       where (v_all or r.sent_by = v_me)
         and (p_from is null or (r.sent_at at time zone 'Asia/Kolkata')::date >= p_from)
         and (p_to is null or (r.sent_at at time zone 'Asia/Kolkata')::date <= p_to)
         and (v_q is null or lower(concat_ws(' ', r.report_name, r.sent_by_name, to_char(r.sent_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'))) like v_q escape '\')),
    pg as (select id from f order by sent_at desc, id offset (v_page - 1) * v_size limit v_size)
    select jsonb_build_object('total', (select count(*) from f), 'page', v_page, 'pageSize', v_size,
                              'items', coalesce((select jsonb_agg(private.bug_report_json(r) order by r.sent_at desc, r.id) from public.dev_bug_reports r join pg on pg.id = r.id), '[]'::jsonb))
  );
end $$;

-- the server reads the file only after this answered; a report the caller may not open is "not found", like one that does not exist
create or replace function public.bug_report_get(p_id uuid, p_action text default 'VIEW')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.dev_bug_reports;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('VIEW', 'DOWNLOAD') then
    raise exception 'VALIDATION_ERROR: Choose view or download.' using errcode = '22023';
  end if;
  select * into r from public.dev_bug_reports where id = p_id;
  if r.id is null or not (coalesce(private.is_hr_leadership(), false) or (r.sent_by = auth.uid() and private.is_developer(auth.uid()))) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0002';
  end if;
  perform private.write_audit('DEV_BUG_REPORT_' || p_action, 'dev_bug_report', r.id, null, null, jsonb_build_object('total', r.total_bugs));
  return private.bug_report_json(r) || jsonb_build_object('storage', jsonb_build_object(
    'provider', r.storage_provider, 'bucket', r.storage_bucket, 'path', r.storage_path, 'sha256', r.file_sha256, 'size', r.file_size));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
revoke all on function public.bug_report_access() from public, anon;
revoke all on function public.bug_board() from public, anon;
revoke all on function public.bug_dev_delete(uuid) from public, anon;
revoke all on function public.bug_report_submit(uuid, text, jsonb) from public, anon;
revoke all on function public.bug_reports_list(text, date, date, integer, integer) from public, anon;
revoke all on function public.bug_report_get(uuid, text) from public, anon;
grant execute on function public.bug_report_access() to authenticated;
grant execute on function public.bug_board() to authenticated;
grant execute on function public.bug_dev_delete(uuid) to authenticated;
grant execute on function public.bug_report_submit(uuid, text, jsonb) to authenticated;
grant execute on function public.bug_reports_list(text, date, date, integer, integer) to authenticated;
grant execute on function public.bug_report_get(uuid, text) to authenticated;

notify pgrst, 'reload schema';

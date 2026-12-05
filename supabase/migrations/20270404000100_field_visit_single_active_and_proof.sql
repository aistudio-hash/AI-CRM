-- SALES-009 (one active visit at a time) and SALES-006 (a visit needs a photo and a location before it can be completed).
--
-- SALES-009. field_visit_start only looked at the one visit being started, so two visits of the same person could be started together (two tabs,
-- two devices, two quick requests). Now: (a) one employee has at most ONE visit IN_PROGRESS, enforced by a partial unique index; (b) the function
-- also takes a per-employee lock and checks, so the answer is a clear CONFLICT message even when the index could not be created (see below) and
-- two parallel requests are handled one after the other. A completed, follow-up or cancelled visit never blocks the next one; a visit that is merely
-- SCHEDULED does not either. Starting the visit that is already in progress again (double click, refresh) still returns it.
--
-- SALES-006. The existing location mechanism is kept: the device position taken when the visit starts (gps_captured / checkin_*), which the tracking
-- trail also builds on. It is not replaced. What is new: field_visit_complete refuses to close a visit unless (1) its location was captured and
-- (2) at least one photo of the visit is stored. A visit without them simply stays IN_PROGRESS (a draft). New: field_visit_record_location (add the
-- location to a visit that was started without it) and a photo upload (table lead_visit_photos, private bucket, same signed-upload steps as the
-- other files). Visits already completed are NOT touched; only completing from now on needs the proof.
-- A location added LATER is kept in its own columns (proof_*), never in gps_captured / checkin_*: gps_captured keeps meaning "the device position at
-- check-in", which is what the Sales incentive for a completed visit (private.lead_visits_incentives) pays on. So adding a location late lets the visit be
-- completed but changes no incentive.
--
-- NOT CHANGED. Scheduling, cancelling, assignments, tracking, incentives, the visit list functions. Nothing is deleted or rewritten.
-- Safe to run twice. To roll back: re-create field_visit_start / field_visit_complete / lead_visit_json from 20261203000100 / 20261228000100 and
-- drop the index lead_visits_one_in_progress.

-- ---------------------------------------------------------------------------
-- 1. One visit in progress per employee (the index is created only when no person has two already, so this never fails on existing data)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.lead_visits where status = 'IN_PROGRESS' group by employee_id having count(*) > 1) then
    raise notice 'SALES-009: some employees already have more than one visit in progress, so the unique index was not created. field_visit_start still refuses a second one; complete or cancel the extra visits and run this script again to add the index.';
  else
    create unique index if not exists lead_visits_one_in_progress on public.lead_visits (employee_id) where status = 'IN_PROGRESS';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The photo of a visit
-- ---------------------------------------------------------------------------
-- a location added after the check-in (the visit was started without one); gps_captured / checkin_* are never written by it
alter table public.lead_visits add column if not exists proof_lat numeric(9, 6) check (proof_lat is null or proof_lat between -90 and 90);
alter table public.lead_visits add column if not exists proof_lng numeric(9, 6) check (proof_lng is null or proof_lng between -180 and 180);
alter table public.lead_visits add column if not exists proof_accuracy_m integer check (proof_accuracy_m is null or proof_accuracy_m between 0 and 1000000);
alter table public.lead_visits add column if not exists proof_at timestamptz;

create table if not exists public.lead_visit_photos (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.lead_visits (id) on delete cascade,
  uploader_id uuid not null references public.profiles (id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 5242880),
  status text not null default 'PENDING' check (status in ('PENDING', 'READY', 'FAILED')),
  storage_bucket text not null default 'field-visit-photos',
  storage_path text not null,
  storage_provider text check (storage_provider in ('SUPABASE', 'R2')),
  storage_ref text,
  storage_etag text,
  created_at timestamptz not null default now()
);
create index if not exists lead_visit_photos_visit_idx on public.lead_visit_photos (visit_id, status);
create index if not exists lead_visit_photos_uploader_idx on public.lead_visit_photos (uploader_id, created_at) where status = 'PENDING';
alter table public.lead_visit_photos enable row level security;
revoke all on public.lead_visit_photos from public, anon, authenticated;

-- Private bucket: nobody reaches it from the browser; the API signs short-lived links after the database allowed them.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('field-visit-photos', 'field-visit-photos', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The visit as the API returns it, now with its photos (older screens ignore the new keys)
-- ---------------------------------------------------------------------------
create or replace function private.lead_visit_json(v public.lead_visits)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', v.id, 'leadId', v.lead_id, 'leadName', c.name, 'company', c.company, 'phone', c.phone,
    'visitDate', v.visit_date, 'plannedTime', to_char(v.planned_time, 'HH24:MI'), 'address', v.address, 'purpose', v.purpose,
    'status', v.status, 'notes', v.notes, 'outcome', v.outcome, 'requirements', v.requirements, 'nextSteps', v.next_steps,
    'nextFollowUp', v.next_follow_up, 'cancelReason', v.cancel_reason, 'startedAt', v.started_at, 'completedAt', v.completed_at,
    'gpsCaptured', v.gps_captured, 'checkinLat', v.checkin_lat, 'checkinLng', v.checkin_lng, 'checkinAccuracyM', v.checkin_accuracy_m,
    'checkinAt', v.checkin_at, 'locationNote', v.location_note,
    'locationAddedAt', v.proof_at, 'locationAddedLat', v.proof_lat, 'locationAddedLng', v.proof_lng,
    'assignedBy', (select p.full_name from public.profiles p where p.id = v.assigned_by), 'assignmentId', v.assignment_id,
    'employee', jsonb_build_object('id', e.id, 'fullName', e.full_name), 'taskId', v.task_id,
    'trackingStatus', v.tracking_status, 'trackingStartedAt', v.tracking_started_at, 'trackingStoppedAt', v.tracking_stopped_at,
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'size', f.size_bytes, 'createdAt', f.created_at) order by f.created_at)
                          from public.lead_visit_photos f where f.visit_id = v.id and f.status = 'READY'), '[]'::jsonb),
    'createdAt', v.created_at, 'updatedAt', v.updated_at)
  from public.customers c, public.profiles e
 where c.id = v.lead_id and e.id = v.employee_id
$$;
revoke all on function private.lead_visit_json(public.lead_visits) from public, anon;
grant execute on function private.lead_visit_json(public.lead_visits) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Start: one visit in progress at a time
-- ---------------------------------------------------------------------------
create or replace function public.field_visit_start(p_id uuid, p_lat numeric default null, p_lng numeric default null, p_accuracy integer default null, p_location_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.lead_visits;
  o record;
  v_gps boolean := p_lat is not null and p_lng is not null and p_lat between -90 and 90 and p_lng between -180 and 180;
begin
  perform private.require_field_visit_user();
  select * into v from public.lead_visits where id = p_id and employee_id = private.my_id() for update;
  if v.id is null then raise exception 'NOT_FOUND: Visit not found.' using errcode = 'P0001'; end if;
  if v.status = 'IN_PROGRESS' then return private.lead_visit_json(v); end if; -- a double click
  if v.status <> 'SCHEDULED' then raise exception 'CONFLICT: Only a scheduled visit can be started.' using errcode = 'P0001'; end if;
  if (p_lat is not null or p_lng is not null) and not v_gps then raise exception 'VALIDATION_ERROR: The location is not valid.' using errcode = 'P0001'; end if;
  -- two requests of the same person wait for each other here, so the second one sees the first one's visit
  perform pg_advisory_xact_lock(hashtextextended('field_visit_start:' || private.my_id()::text, 0));
  select x.id, c.name into o
    from public.lead_visits x join public.customers c on c.id = x.lead_id
   where x.employee_id = private.my_id() and x.status = 'IN_PROGRESS' and x.id <> v.id
   limit 1;
  if o.id is not null then
    raise exception 'CONFLICT: You already have a visit in progress (%). Complete or cancel it before starting another.', o.name using errcode = 'P0001';
  end if;
  update public.lead_visits
     set status = 'IN_PROGRESS', started_at = now(), gps_captured = v_gps,
         checkin_lat = case when v_gps then round(p_lat, 6) end, checkin_lng = case when v_gps then round(p_lng, 6) end,
         checkin_accuracy_m = case when v_gps then greatest(0, p_accuracy) end, checkin_at = case when v_gps then now() end,
         location_note = case when v_gps then null else left(nullif(btrim(coalesce(p_location_note, '')), ''), 200) end
   where id = v.id returning * into v;
  return private.lead_visit_json(v);
end $$;
revoke all on function public.field_visit_start(uuid, numeric, numeric, integer, text) from public, anon;
grant execute on function public.field_visit_start(uuid, numeric, numeric, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Location added later: for a visit that was started without the device position
-- ---------------------------------------------------------------------------
create or replace function public.field_visit_record_location(p_id uuid, p_lat numeric, p_lng numeric, p_accuracy integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.lead_visits;
  c public.customers;
begin
  perform private.require_field_visit_user();
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'VALIDATION_ERROR: The location is not valid.' using errcode = 'P0001';
  end if;
  select * into v from public.lead_visits where id = p_id and employee_id = private.my_id() for update;
  if v.id is null then raise exception 'NOT_FOUND: Visit not found.' using errcode = 'P0001'; end if;
  if v.status <> 'IN_PROGRESS' then raise exception 'CONFLICT: The location can be added only while the visit is in progress.' using errcode = 'P0001'; end if;
  if v.gps_captured or v.proof_at is not null then return private.lead_visit_json(v); end if; -- already there (a double click): the first position is never overwritten
  update public.lead_visits
     set proof_lat = round(p_lat, 6), proof_lng = round(p_lng, 6), proof_accuracy_m = greatest(0, coalesce(p_accuracy, 0)), proof_at = now()
   where id = v.id returning * into v;
  select * into c from public.customers where id = v.lead_id;
  perform private.write_audit('FIELD_VISIT_LOCATION_ADDED', 'customer', c.id, c.department_id, c.team_id, jsonb_build_object('visit', v.id));
  return private.lead_visit_json(v);
end $$;
revoke all on function public.field_visit_record_location(uuid, numeric, numeric, integer) from public, anon;
grant execute on function public.field_visit_record_location(uuid, numeric, numeric, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Complete: the proof is checked here, whatever the screen did
-- ---------------------------------------------------------------------------
create or replace function public.field_visit_complete(
  p_id uuid, p_status text, p_outcome text, p_notes text default null, p_requirements text default null, p_next_steps text default null, p_follow_up date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v public.lead_visits;
  c public.customers;
  v_outcome text := nullif(btrim(coalesce(p_outcome, '')), '');
  v_photo boolean;
  v_located boolean;
begin
  perform private.require_field_visit_user();
  select * into v from public.lead_visits where id = p_id and employee_id = private.my_id() for update;
  if v.id is null then raise exception 'NOT_FOUND: Visit not found.' using errcode = 'P0001'; end if;
  if v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED') then return private.lead_visit_json(v); end if; -- a double click
  if v.status not in ('SCHEDULED', 'IN_PROGRESS') then raise exception 'CONFLICT: This visit is already closed.' using errcode = 'P0001'; end if;
  if p_status is null or p_status not in ('COMPLETED', 'FOLLOW_UP_REQUIRED') then raise exception 'VALIDATION_ERROR: Choose Completed or Follow-up Required.' using errcode = 'P0001'; end if;
  if v_outcome is null then raise exception 'VALIDATION_ERROR: Enter the outcome of the visit.' using errcode = 'P0001'; end if;
  if p_status = 'FOLLOW_UP_REQUIRED' and p_follow_up is null then raise exception 'VALIDATION_ERROR: Enter the next follow-up date.' using errcode = 'P0001'; end if;
  if p_follow_up is not null and p_follow_up < private.ist_today() then raise exception 'VALIDATION_ERROR: The follow-up date cannot be in the past.' using errcode = 'P0001'; end if;
  if length(v_outcome) > 2000 or length(coalesce(p_notes, '')) > 2000 or length(coalesce(p_requirements, '')) > 2000 or length(coalesce(p_next_steps, '')) > 1000 then
    raise exception 'VALIDATION_ERROR: A text is too long.' using errcode = 'P0001';
  end if;
  -- SALES-006: no completion without the location of the visit and a stored photo of it; the visit stays in progress until both are there
  v_photo := exists (select 1 from public.lead_visit_photos f where f.visit_id = v.id and f.status = 'READY');
  v_located := v.gps_captured or v.proof_at is not null;
  if v.status <> 'IN_PROGRESS' then
    raise exception 'VALIDATION_ERROR: Start the visit, then add your location and a photo of the visit, before recording the outcome.' using errcode = 'P0001';
  elsif not v_located and not v_photo then
    raise exception 'VALIDATION_ERROR: Add your location and a photo of the visit before recording the outcome.' using errcode = 'P0001';
  elsif not v_located then
    raise exception 'VALIDATION_ERROR: Add your location before recording the outcome.' using errcode = 'P0001';
  elsif not v_photo then
    raise exception 'VALIDATION_ERROR: Upload a photo of the visit before recording the outcome.' using errcode = 'P0001';
  end if;
  update public.lead_visits
     set status = p_status, completed_at = now(), outcome = v_outcome, notes = coalesce(nullif(btrim(coalesce(p_notes, '')), ''), notes),
         requirements = nullif(btrim(coalesce(p_requirements, '')), ''), next_steps = nullif(btrim(coalesce(p_next_steps, '')), ''), next_follow_up = p_follow_up
   where id = v.id returning * into v;
  -- the lead's own next follow-up follows the visit (only for a lead the employee owns: an assigned lead keeps its owner's plan)
  select * into c from public.customers where id = v.lead_id;
  if p_follow_up is not null and c.owner_id = private.my_id() and c.lifecycle_stage = 'LEAD' then
    update public.customers set next_follow_up_at = (p_follow_up::timestamp at time zone 'Asia/Kolkata') where id = c.id;
  end if;
  perform private.write_audit('FIELD_VISIT_' || p_status, 'customer', c.id, c.department_id, c.team_id, jsonb_build_object('visit', v.id, 'followUp', p_follow_up, 'gps', v.gps_captured));
  return private.lead_visit_json(v);
end $$;
revoke all on function public.field_visit_complete(uuid, text, text, text, text, text, date) from public, anon;
grant execute on function public.field_visit_complete(uuid, text, text, text, text, text, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Photo upload and view (same steps as the other private files: book, upload with a signed link, confirm; the API signs after these allowed it)
-- ---------------------------------------------------------------------------
create or replace function public.field_visit_photo_begin(p_visit uuid, p_file_name text, p_mime text, p_size bigint)
returns public.lead_visit_photos language plpgsql security definer set search_path = '' as $$
declare
  v public.lead_visits;
  v_id uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_file_name, ''));
  r public.lead_visit_photos;
begin
  perform private.require_field_visit_user();
  select * into v from public.lead_visits where id = p_visit and employee_id = private.my_id() for update;
  if v.id is null then raise exception 'NOT_FOUND: Visit not found.' using errcode = 'P0001'; end if;
  if v.status <> 'IN_PROGRESS' then raise exception 'CONFLICT: A photo can be added only while the visit is in progress.' using errcode = 'P0001'; end if;
  if length(v_name) < 1 or length(v_name) > 200 then raise exception 'VALIDATION_ERROR: The file needs a name (up to 200 characters).' using errcode = 'P0001'; end if;
  if p_mime is null or p_mime not in ('image/png', 'image/jpeg', 'image/webp') then
    raise exception 'VALIDATION_ERROR: The visit photo must be a PNG, JPEG or WebP image.' using errcode = 'P0001';
  end if;
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'VALIDATION_ERROR: Photos can be at most 5 MB.' using errcode = 'P0001'; end if;
  update public.lead_visit_photos set status = 'FAILED' where uploader_id = private.my_id() and status = 'PENDING' and created_at < now() - interval '1 day';
  if (select count(*) from public.lead_visit_photos f where f.visit_id = v.id and f.status in ('READY', 'PENDING')) >= 5 then
    raise exception 'VALIDATION_ERROR: A visit can have at most 5 photos.' using errcode = 'P0001';
  end if;
  insert into public.lead_visit_photos (id, visit_id, uploader_id, file_name, mime_type, size_bytes, storage_path)
  values (v_id, v.id, private.my_id(), v_name, p_mime, p_size, format('%s/%s/%s', v.id, v_id, private.chat_clean_name(v_name)))
  returning * into r;
  return r;
end $$;

create or replace function private.field_visit_photo_own_pending(p_file uuid)
returns public.lead_visit_photos language plpgsql stable security definer set search_path = '' as $$
declare
  r public.lead_visit_photos;
begin
  select * into r from public.lead_visit_photos f where f.id = p_file and f.status = 'PENDING' and f.uploader_id = private.my_id();
  if r.id is null then raise exception 'NOT_FOUND: Upload not found.' using errcode = 'P0001'; end if;
  perform private.require_field_visit_user();
  return r;
end $$;

create or replace function public.field_visit_photo_pending(p_photo uuid)
returns public.lead_visit_photos language sql stable security definer set search_path = '' as $$
  select * from private.field_visit_photo_own_pending(p_photo)
$$;

create or replace function public.field_visit_photo_complete(p_photo uuid, p_size bigint, p_etag text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.lead_visit_photos;
begin
  r := private.field_visit_photo_own_pending(p_photo);
  if p_size is null or p_size < 1 or p_size > 5242880 then raise exception 'VALIDATION_ERROR: Photos can be at most 5 MB.' using errcode = 'P0001'; end if;
  update public.lead_visit_photos set status = 'READY', size_bytes = p_size, storage_etag = coalesce(p_etag, storage_etag) where id = r.id returning * into r;
  return jsonb_build_object('id', r.id, 'name', r.file_name, 'size', r.size_bytes, 'createdAt', r.created_at);
end $$;

create or replace function public.field_visit_photo_abort(p_photo uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.lead_visit_photos f set status = 'FAILED' where f.id = p_photo and f.status = 'PENDING' and f.uploader_id = private.my_id();
end $$;

-- one photo: the employee of the visit, and the people who may see that employee's work (checked again every time, and written to the audit log)
create or replace function public.field_visit_photo_download(p_photo uuid)
returns public.lead_visit_photos language plpgsql security definer set search_path = '' as $$
declare
  f public.lead_visit_photos;
  v public.lead_visits;
  c public.customers;
begin
  select * into f from public.lead_visit_photos x where x.id = p_photo and x.status = 'READY';
  select * into v from public.lead_visits where id = f.visit_id;
  if f.id is null or v.id is null then raise exception 'NOT_FOUND: Photo not found.' using errcode = 'P0001'; end if;
  if v.employee_id = private.my_id() then
    perform private.require_field_visit_user();
  elsif not private.can_view_owner(v.employee_id) then
    raise exception 'NOT_FOUND: Photo not found.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = v.lead_id;
  perform private.write_audit('FIELD_VISIT_PHOTO_VIEWED', 'customer', c.id, c.department_id, c.team_id, jsonb_build_object('visit', v.id, 'photo', f.id));
  return f;
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['private.field_visit_photo_own_pending(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.field_visit_photo_begin(uuid, text, text, bigint)', 'public.field_visit_photo_pending(uuid)',
    'public.field_visit_photo_complete(uuid, bigint, text)', 'public.field_visit_photo_abort(uuid)', 'public.field_visit_photo_download(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

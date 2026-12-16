-- =============================================================================
-- Attendance corrections: only "Lunch Break Exceeded (2-3 hours or more)", with a mandatory screenshot, routed to the Developers Team Lead and HR
--
-- Change to the existing correction module (20270205000200); nothing is deleted, the old requests stay as they were:
--   1. A new kind LUNCH_EXCEEDED. public.attendance_correction_request accepts ONLY that kind from now on (the old kinds stay readable and
--      decidable; they can no longer be requested). The reason (5 to 1000 characters) stays mandatory.
--   2. A screenshot (JPG or PNG, 4 MB at most) is mandatory. It is checked here (the real file type from its first bytes, not the name) and kept in
--      attendance_correction_proofs (no direct access; opened only through attendance_correction_proof by the employee and the people who decide).
--   3. The employee's recorded lunch time of that day is kept with the request (original.lunchMinutes) and must be at least 2 hours.
--   4. Routing: every such request goes to the Developers Team Lead (dev_team_members.is_lead, private.is_bug_lead) AND to the HR staff:
--      one row, so both dashboards show the same request and the same status; the first decision wins, the second gets "already decided".
--      Both are notified on submission. (The Managing Director can still decide; the Department Head / CEO chain does not receive these.)
--   Approving records the decision only: no punch or lunch record is changed (the lunch break functions are untouched).
-- Safe to run twice. The old app (before this runs) simply keeps its old form; the new app needs this.
-- =============================================================================

-- 1. kind and time constraints (the old kinds stay valid for the history)
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.attendance_correction_requests'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%RESUME_DAY%' loop
    execute format('alter table public.attendance_correction_requests drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.attendance_correction_requests add constraint attendance_correction_kind_ck
  check (kind in ('RESUME_DAY', 'SET_PUNCH_OUT', 'SET_PUNCH_IN', 'LUNCH_EXCEEDED'));
alter table public.attendance_correction_requests add constraint attendance_correction_time_ck
  check (kind in ('RESUME_DAY', 'LUNCH_EXCEEDED') or requested_time is not null);

-- 2. the screenshots, one per request
create table if not exists public.attendance_correction_proofs (
  correction_id uuid primary key references public.attendance_correction_requests (id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200),
  mime text not null check (mime in ('image/jpeg', 'image/png')),
  bytes bytea not null check (octet_length(bytes) between 1 and 4194304),
  created_at timestamptz not null default now()
);
alter table public.attendance_correction_proofs enable row level security;
revoke all on table public.attendance_correction_proofs from public, anon, authenticated;

-- 3. who decides: a lunch request goes to the Developers Team Lead and HR (and the Managing Director); the others keep the old chain. Never oneself.
create or replace function private.attendance_correction_can_decide(p_viewer uuid, r public.attendance_correction_requests)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when r.kind = 'LUNCH_EXCEEDED' then
    p_viewer is distinct from r.profile_id and exists (
      select 1 from public.profiles v where v.id = p_viewer and v.status = 'ACTIVE'
         and (v.role = 'SUPER_ADMIN' or private.is_hr_staff_profile(v.id) or private.is_bug_lead(v.id)))
  else private.attendance_can_approve(p_viewer, r.profile_id) end
$$;
revoke all on function private.attendance_correction_can_decide(uuid, public.attendance_correction_requests) from public, anon, authenticated;

-- the lunch time recorded for the day, in minutes (a lunch still open counts up to now)
create or replace function private.attendance_lunch_minutes(p_profile uuid, p_date date)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce(round(extract(epoch from sum(coalesce(l.ended_at, now()) - l.started_at)) / 60)::integer, 0)
    from public.attendance_lunches l where l.profile_id = p_profile and l.attendance_date = p_date
$$;
revoke all on function private.attendance_lunch_minutes(uuid, date) from public, anon, authenticated;

create or replace function private.attendance_correction_json(r public.attendance_correction_requests, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'profileId', r.profile_id, 'employee', (select p.full_name from public.profiles p where p.id = r.profile_id),
    'department', (select d.name from public.departments d join public.profiles p on d.id = private.base_department(p.department_id) where p.id = r.profile_id),
    'date', r.attendance_date, 'kind', r.kind, 'requestedTime', to_char(r.requested_time, 'HH24:MI'), 'reason', r.reason, 'details', r.details,
    'status', r.status, 'original', r.original, 'applied', r.applied,
    'decidedBy', (select p.full_name from public.profiles p where p.id = r.decided_by), 'decidedAt', r.decided_at, 'decisionNote', r.decision_note,
    'createdAt', r.created_at,
    'lunchMinutes', (r.original ->> 'lunchMinutes')::integer,
    'proofName', (select x.file_name from public.attendance_correction_proofs x where x.correction_id = r.id),
    'canDecide', r.status = 'PENDING' and private.attendance_correction_can_decide(p_viewer, r),
    'canCancel', r.status = 'PENDING' and r.profile_id = p_viewer)
$$;
revoke all on function private.attendance_correction_json(public.attendance_correction_requests, uuid) from public, anon, authenticated;

-- 4. the request: only LUNCH_EXCEEDED, with the screenshot
drop function if exists public.attendance_correction_request(date, text, time, text, text, uuid);
create or replace function public.attendance_correction_request(p_date date, p_kind text, p_time time, p_reason text, p_details text, p_request uuid,
  p_proof_name text default null, p_proof text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.attendance_me();
  v_today date := private.office_today();
  v_window integer := coalesce((select s.correction_window_days from public.attendance_settings s where s.id), 30);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_b64 text := regexp_replace(coalesce(p_proof, ''), '\s', '', 'g');
  v_bytes bytea;
  v_mime text;
  v_name text := left(coalesce(nullif(btrim(regexp_replace(coalesce(p_proof_name, ''), '[/\\]', '_', 'g')), ''), 'screenshot'), 200);
  v_lunch integer;
  r public.attendance_correction_requests;
  v uuid;
begin
  if p_request is null then
    raise exception 'VALIDATION_ERROR: The request id is missing. Reload the page and try again.' using errcode = 'P0001';
  end if;
  -- a retry or a second click returns the first request
  select * into r from public.attendance_correction_requests where profile_id = me.id and client_request_id = p_request;
  if r.id is not null then
    return private.attendance_correction_json(r, me.id);
  end if;
  if p_kind is distinct from 'LUNCH_EXCEEDED' then
    raise exception 'VALIDATION_ERROR: Only "Lunch Break Exceeded (2-3 hours or more)" can be requested here.' using errcode = 'P0001';
  end if;
  if p_date is null or p_date > v_today or p_date < v_today - v_window then
    raise exception 'VALIDATION_ERROR: Choose a day up to today (at most % days back).', v_window using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 5 or length(v_reason) > 1000 then
    raise exception 'VALIDATION_ERROR: Explain what happened (5 to 1000 characters).' using errcode = 'P0001';
  end if;
  if v_b64 = '' then
    raise exception 'VALIDATION_ERROR: Attach a screenshot (JPG or PNG) as proof.' using errcode = 'P0001';
  end if;
  if length(v_b64) > 5700000 then
    raise exception 'VALIDATION_ERROR: The screenshot is too large (4 MB at most).' using errcode = 'P0001';
  end if;
  begin
    v_bytes := decode(v_b64, 'base64');
  exception when others then
    raise exception 'VALIDATION_ERROR: The screenshot could not be read. Attach a JPG or PNG file.' using errcode = 'P0001';
  end;
  if octet_length(v_bytes) > 4194304 then
    raise exception 'VALIDATION_ERROR: The screenshot is too large (4 MB at most).' using errcode = 'P0001';
  end if;
  v_mime := case when substring(v_bytes from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg'
                 when substring(v_bytes from 1 for 8) = '\x89504e470d0a1a0a'::bytea then 'image/png' end;
  if v_mime is null then
    raise exception 'VALIDATION_ERROR: The screenshot must be a JPG, JPEG or PNG image.' using errcode = 'P0001';
  end if;
  v_lunch := private.attendance_lunch_minutes(me.id, p_date);
  if v_lunch < 120 then
    raise exception 'VALIDATION_ERROR: Your recorded lunch break that day is % minutes. This request is only for a lunch break of 2 hours or more.', v_lunch using errcode = 'P0001';
  end if;
  if exists (select 1 from public.attendance_correction_requests x where x.profile_id = me.id and x.attendance_date = p_date and x.status = 'PENDING') then
    raise exception 'CONFLICT: A correction for that day is already waiting for a decision.' using errcode = 'P0001';
  end if;
  insert into public.attendance_correction_requests (profile_id, attendance_date, kind, requested_time, reason, details, original, client_request_id)
  values (me.id, p_date, 'LUNCH_EXCEEDED', null, v_reason, null,
          private.attendance_record_snapshot(me.id, p_date) || jsonb_build_object('lunchMinutes', v_lunch), p_request)
  returning * into r;
  insert into public.attendance_correction_proofs (correction_id, file_name, mime, bytes) values (r.id, v_name, v_mime, v_bytes);
  perform private.write_audit('ATTENDANCE_CORRECTION_REQUESTED', 'attendance_correction', r.id, me.department_id, me.team_id,
    jsonb_build_object('date', p_date, 'kind', 'LUNCH_EXCEEDED', 'lunchMinutes', v_lunch));
  -- the two recipients: the Developers Team Lead and every HR staff member
  for v in select p.id from public.profiles p
            where p.status = 'ACTIVE' and p.id <> me.id and (private.is_bug_lead(p.id) or private.is_hr_staff_profile(p.id)) loop
    perform private.notify_once(v, 'ATTENDANCE_CORRECTION_REQUESTED', 'Lunch break correction: ' || me.full_name,
      me.full_name || ' asks to correct the lunch break of ' || to_char(p_date, 'DD Mon YYYY') || ' (' || v_lunch || ' min): ' || left(v_reason, 200),
      'attendance_correction', r.id, jsonb_build_object('correctionId', r.id), 'normal');
  end loop;
  return private.attendance_correction_json(r, me.id);
end $$;

-- the screenshot, for the employee and the people who may decide the request
create or replace function public.attendance_correction_proof(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.attendance_actor();
  r public.attendance_correction_requests;
  x public.attendance_correction_proofs;
begin
  select * into r from public.attendance_correction_requests where id = p_id;
  if r.id is null or not (r.profile_id = me.id or private.attendance_correction_can_decide(me.id, r)) then
    raise exception 'NOT_FOUND: Correction request not found.' using errcode = 'P0002';
  end if;
  select * into x from public.attendance_correction_proofs where correction_id = r.id;
  if x.correction_id is null then
    raise exception 'NOT_FOUND: This request has no screenshot.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('name', x.file_name, 'mime', x.mime, 'data', replace(encode(x.bytes, 'base64'), E'\n', ''));
end $$;

-- the list and the decision: the same as before, with the new rule of who decides (a lunch request: Team Lead and HR, one shared status)
-- p_scope MINE: my own requests; DECIDE: the requests I may decide (pending first)
create or replace function public.attendance_corrections(p_scope text default 'MINE', p_status text default null, p_limit integer default 50,
  p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := private.attendance_actor();
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
begin
  if p_scope not in ('MINE', 'DECIDE') then
    raise exception 'VALIDATION_ERROR: Unknown list.' using errcode = 'P0001';
  end if;
  if v_status is not null and v_status not in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(private.attendance_correction_json(r, me.id) order by (r.status = 'PENDING') desc, r.created_at desc)
      from (select * from public.attendance_correction_requests x
             where (case when p_scope = 'MINE' then x.profile_id = me.id else private.attendance_correction_can_decide(me.id, x) end)
               and (v_status is null or x.status = v_status)
             order by (x.status = 'PENDING') desc, x.created_at desc
             limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb),
    'pending', (select count(*) from public.attendance_correction_requests x where x.status = 'PENDING'
                  and (case when p_scope = 'MINE' then x.profile_id = me.id else private.attendance_correction_can_decide(me.id, x) end)));
end $$;

create or replace function public.attendance_correction_decide(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.attendance_actor();
  r public.attendance_correction_requests;
  rec public.attendance_records;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_at timestamptz;
  v_applied jsonb;
begin
  select * into r from public.attendance_correction_requests where id = p_id for update;
  if r.id is null or not (r.profile_id = me.id or private.attendance_correction_can_decide(me.id, r)) then
    raise exception 'NOT_FOUND: Correction request not found.' using errcode = 'P0002';
  end if;
  if not private.attendance_correction_can_decide(me.id, r) then
    raise exception 'FORBIDDEN: You cannot decide your own attendance correction.' using errcode = '42501';
  end if;
  if r.status <> 'PENDING' then
    raise exception 'CONFLICT: This request was already %.', lower(r.status) using errcode = 'P0001';
  end if;
  if p_approve is null then
    raise exception 'VALIDATION_ERROR: Approve or reject.' using errcode = 'P0001';
  end if;
  if not p_approve and (v_note is null or length(v_note) < 3) then
    raise exception 'VALIDATION_ERROR: Give the reason for rejecting.' using errcode = 'P0001';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001';
  end if;
  if p_approve then
    perform pg_advisory_xact_lock(hashtext('attendance:' || r.profile_id::text));
    select * into rec from public.attendance_records where profile_id = r.profile_id and attendance_date = r.attendance_date for update;
    v_at := case when r.requested_time is not null then (r.attendance_date + r.requested_time) at time zone 'Asia/Kolkata' end;
    if r.kind = 'RESUME_DAY' then
      if rec.punch_out_at is null then
        raise exception 'CONFLICT: The day is already open (no Punch Out to set aside).' using errcode = 'P0001';
      end if;
      -- the Punch Out events stay as they were (history); the day is open again and the next Punch Out is the effective one
      update public.attendance_records set punch_out_at = null, updated_at = now() where id = rec.id;
    elsif r.kind = 'SET_PUNCH_OUT' then
      if rec.punch_in_at is null or v_at <= rec.punch_in_at then
        raise exception 'CONFLICT: The day has no Punch In before that time any more.' using errcode = 'P0001';
      end if;
      insert into public.attendance_events (profile_id, attendance_date, kind, occurred_at, location_status, recorded_by, note)
      values (r.profile_id, r.attendance_date, 'PUNCH_OUT', v_at, 'UNAVAILABLE', me.id, left('Correction approved: ' || r.reason, 500));
      update public.attendance_records set punch_out_at = v_at, updated_at = now() where id = rec.id;
      update public.attendance_lunches set ended_at = v_at, ended_by = 'PUNCH_OUT'
       where profile_id = r.profile_id and attendance_date = r.attendance_date and ended_at is null and started_at < v_at;
    elsif r.kind = 'SET_PUNCH_IN' then
      if rec.punch_in_at is not null
         or exists (select 1 from public.attendance_events e where e.profile_id = r.profile_id and e.attendance_date = r.attendance_date and e.kind = 'PUNCH_IN') then
        raise exception 'CONFLICT: That day already has a Punch In.' using errcode = 'P0001';
      end if;
      insert into public.attendance_events (profile_id, attendance_date, kind, occurred_at, location_status, recorded_by, note)
      values (r.profile_id, r.attendance_date, 'PUNCH_IN', v_at, 'UNAVAILABLE', me.id, left('Correction approved: ' || r.reason, 500));
      insert into public.attendance_records (profile_id, attendance_date, punch_in_at)
      values (r.profile_id, r.attendance_date, v_at)
      on conflict (profile_id, attendance_date) do update set punch_in_at = excluded.punch_in_at, updated_at = now();
    end if;
    v_applied := private.attendance_record_snapshot(r.profile_id, r.attendance_date);
  end if;
  update public.attendance_correction_requests
     set status = case when p_approve then 'APPROVED' else 'REJECTED' end, applied = v_applied, decided_by = me.id, decided_at = now(),
         decision_note = v_note, updated_at = now()
   where id = r.id returning * into r;
  perform private.write_audit(case when p_approve then 'ATTENDANCE_CORRECTION_APPROVED' else 'ATTENDANCE_CORRECTION_REJECTED' end,
    'attendance_correction', r.id, me.department_id, me.team_id,
    jsonb_build_object('employee', r.profile_id, 'date', r.attendance_date, 'kind', r.kind, 'original', r.original, 'applied', v_applied, 'note', v_note));
  perform private.notify(r.profile_id, 'ATTENDANCE_CORRECTION_DECIDED',
    case when p_approve then 'Attendance correction approved' else 'Attendance correction rejected' end,
    to_char(r.attendance_date, 'DD Mon YYYY') || case when p_approve then ': corrected.' else ': ' || v_note end,
    'attendance_correction', r.id, jsonb_build_object('correctionId', r.id), 'normal');
  return private.attendance_correction_json(r, me.id);
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['public.attendance_correction_request(date, text, time, text, text, uuid, text, text)', 'public.attendance_correction_proof(uuid)',
    'public.attendance_corrections(text, text, integer, integer)', 'public.attendance_correction_decide(uuid, boolean, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

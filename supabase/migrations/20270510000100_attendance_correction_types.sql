-- =============================================================================
-- Attendance corrections: all the correction types are back, "Lunch Break Exceeded" is one of them; HR and the Developers Team Lead decide
--
-- 20270508000100 let attendance_correction_request accept only LUNCH_EXCEEDED. This migration restores the whole list and adds the lunch and
-- Resume Work ones. Nothing is deleted: every earlier request, proof and attendance record stays as it was.
--
--   Missed Punch In               SET_PUNCH_IN            (as before)        needs: the time; the day has no Punch In
--   Incorrect Punch In Time       INCORRECT_PUNCH_IN      (new)              needs: the time; the day has a Punch In
--   Missed Punch Out              MISSED_PUNCH_OUT        (new)              needs: the time; a Punch In and no Punch Out
--   Incorrect Punch Out Time      SET_PUNCH_OUT           (as before)        needs: the time; a Punch In
--   Missed Lunch Break            MISSED_LUNCH_BREAK      (new)              needs: lunch start and resume time (the lunch was never started)
--   Missed Resume Work            MISSED_RESUME_WORK      (new)              needs: the time; a lunch that was never ended
--   Incorrect Lunch Break Time    INCORRECT_LUNCH_BREAK_TIME (new)           needs: the time; a recorded lunch (the day's last one)
--   Incorrect Resume Work Time    INCORRECT_RESUME_WORK_TIME (new)           needs: the time; a recorded, ended lunch (the day's last one)
--   Lunch Break Exceeded (2-3 h)  LUNCH_EXCEEDED          (20270508000100)   decision only: no record is changed
--   Other Attendance Correction   OTHER                   (new)              decision only: no record is changed
--   Punched out by mistake        RESUME_DAY              (as before, kept)  today's Punch Out is set aside
--
-- Every request needs a reason (5 to 1000 characters) and a screenshot (JPG or PNG, 4 MB at most, the real file type is read from the file).
-- Who decides: HR staff (the HR department, not recruiters; the Super Admin is not one) and the Developers Team Lead (private.is_bug_lead: the lead flag on dev_team_members, i.e. the person's own account id, not the
-- display name), always both, always the same single row and status: the first decision wins, the second gets "already decided". Nobody decides
-- their own request, an approver included. The Super Admin and the Department Head / CEO chain no longer decide (they decided the three old kinds).
-- Approving applies the change in one transaction under a row lock; the approver may correct the time while approving (p_time / p_end_time).
-- The audit entry keeps the approver, the time, the original record (punches and lunch) and the corrected one.
-- Safe to run twice. The old app (before this runs) keeps working for the types it had; the new app needs this.
-- =============================================================================

-- 1. kinds, and the times each one needs
alter table public.attendance_correction_requests add column if not exists requested_end_time time;
alter table public.attendance_correction_requests drop constraint if exists attendance_correction_kind_ck;
alter table public.attendance_correction_requests add constraint attendance_correction_kind_ck
  check (kind in ('RESUME_DAY', 'SET_PUNCH_OUT', 'SET_PUNCH_IN', 'LUNCH_EXCEEDED', 'INCORRECT_PUNCH_IN', 'MISSED_PUNCH_OUT', 'MISSED_LUNCH_BREAK',
                  'MISSED_RESUME_WORK', 'INCORRECT_LUNCH_BREAK_TIME', 'INCORRECT_RESUME_WORK_TIME', 'OTHER'));
alter table public.attendance_correction_requests drop constraint if exists attendance_correction_time_ck;
alter table public.attendance_correction_requests add constraint attendance_correction_time_ck
  check (kind in ('RESUME_DAY', 'LUNCH_EXCEEDED', 'OTHER') or requested_time is not null);

-- 2. who decides: HR staff and the Developers Team Lead, never the requester
create or replace function private.attendance_correction_can_decide(p_viewer uuid, r public.attendance_correction_requests)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_viewer is distinct from r.profile_id and exists (
    select 1 from public.profiles v where v.id = p_viewer and v.status = 'ACTIVE' and v.role <> 'SUPER_ADMIN' and (private.is_hr_staff_profile(v.id) or private.is_bug_lead(v.id)))
$$;
revoke all on function private.attendance_correction_can_decide(uuid, public.attendance_correction_requests) from public, anon, authenticated;

-- 3. the recorded times of a day, as kept with a request: the punches and the day's last lunch
create or replace function private.attendance_correction_original(p_profile uuid, p_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.attendance_record_snapshot(p_profile, p_date) || coalesce((
    select jsonb_build_object('lunchStartAt', l.started_at, 'lunchEndAt', l.ended_at, 'lunchEndedBy', l.ended_by)
      from public.attendance_lunches l where l.profile_id = p_profile and l.attendance_date = p_date order by l.started_at desc limit 1), '{}'::jsonb)
    || jsonb_build_object('lunchMinutes', private.attendance_lunch_minutes(p_profile, p_date))
$$;
revoke all on function private.attendance_correction_original(uuid, date) from public, anon, authenticated;

-- what the form shows as "existing recorded time" for the chosen day (the caller's own record only)
create or replace function public.attendance_correction_context(p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles := private.attendance_me();
begin
  return private.attendance_correction_original(me.id, p_date);
end $$;

create or replace function private.attendance_correction_json(r public.attendance_correction_requests, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'profileId', r.profile_id, 'employee', (select p.full_name from public.profiles p where p.id = r.profile_id),
    'department', (select d.name from public.departments d join public.profiles p on d.id = private.base_department(p.department_id) where p.id = r.profile_id),
    'date', r.attendance_date, 'kind', r.kind, 'requestedTime', to_char(r.requested_time, 'HH24:MI'), 'requestedEndTime', to_char(r.requested_end_time, 'HH24:MI'),
    'reason', r.reason, 'details', r.details,
    'status', r.status, 'original', r.original, 'applied', r.applied,
    'decidedBy', (select p.full_name from public.profiles p where p.id = r.decided_by), 'decidedAt', r.decided_at, 'decisionNote', r.decision_note,
    'createdAt', r.created_at,
    'lunchMinutes', (r.original ->> 'lunchMinutes')::integer,
    'proofName', (select x.file_name from public.attendance_correction_proofs x where x.correction_id = r.id),
    'canDecide', r.status = 'PENDING' and private.attendance_correction_can_decide(p_viewer, r),
    'canCancel', r.status = 'PENDING' and r.profile_id = p_viewer)
$$;
revoke all on function private.attendance_correction_json(public.attendance_correction_requests, uuid) from public, anon, authenticated;

-- 4. the request
drop function if exists public.attendance_correction_request(date, text, time, text, text, uuid, text, text);
create or replace function public.attendance_correction_request(p_date date, p_kind text, p_time time, p_reason text, p_details text, p_request uuid,
  p_proof_name text default null, p_proof text default null, p_end_time time default null)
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
  v_timed boolean := p_kind in ('SET_PUNCH_IN', 'INCORRECT_PUNCH_IN', 'MISSED_PUNCH_OUT', 'SET_PUNCH_OUT', 'MISSED_LUNCH_BREAK', 'MISSED_RESUME_WORK',
                                'INCORRECT_LUNCH_BREAK_TIME', 'INCORRECT_RESUME_WORK_TIME');
  v_at timestamptz;
  v_end timestamptz;
  v_lunch integer;
  rec public.attendance_records;
  l public.attendance_lunches;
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
  if p_kind is null or p_kind not in ('RESUME_DAY', 'SET_PUNCH_OUT', 'SET_PUNCH_IN', 'LUNCH_EXCEEDED', 'INCORRECT_PUNCH_IN', 'MISSED_PUNCH_OUT',
       'MISSED_LUNCH_BREAK', 'MISSED_RESUME_WORK', 'INCORRECT_LUNCH_BREAK_TIME', 'INCORRECT_RESUME_WORK_TIME', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose what should be corrected.' using errcode = 'P0001';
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
  if v_timed then
    if p_time is null then
      raise exception 'VALIDATION_ERROR: Give the correct time.' using errcode = 'P0001';
    end if;
    v_at := (p_date + p_time) at time zone 'Asia/Kolkata';
    if v_at > now() then
      raise exception 'VALIDATION_ERROR: The corrected time cannot be in the future.' using errcode = 'P0001';
    end if;
  end if;
  select * into rec from public.attendance_records where profile_id = me.id and attendance_date = p_date;
  select * into l from public.attendance_lunches x where x.profile_id = me.id and x.attendance_date = p_date order by x.started_at desc limit 1;
  case p_kind
    when 'RESUME_DAY' then
      if p_date <> v_today or rec.punch_out_at is null then
        raise exception 'CONFLICT: Only today''s Punch Out can be set aside so you can keep working.' using errcode = 'P0001';
      end if;
    when 'SET_PUNCH_IN' then
      if rec.punch_in_at is not null
         or exists (select 1 from public.attendance_events e where e.profile_id = me.id and e.attendance_date = p_date and e.kind = 'PUNCH_IN') then
        raise exception 'CONFLICT: That day already has a Punch In. Choose "Incorrect Punch In Time" instead.' using errcode = 'P0001';
      end if;
    when 'INCORRECT_PUNCH_IN' then
      if rec.punch_in_at is null then
        raise exception 'CONFLICT: There is no Punch In on that day. Choose "Missed Punch In" instead.' using errcode = 'P0001';
      end if;
      if rec.punch_out_at is not null and v_at >= rec.punch_out_at then
        raise exception 'VALIDATION_ERROR: The Punch In must be before the Punch Out.' using errcode = 'P0001';
      end if;
    when 'MISSED_PUNCH_OUT' then
      if rec.punch_in_at is null then
        raise exception 'CONFLICT: There is no Punch In on that day; ask for the Punch In first.' using errcode = 'P0001';
      end if;
      if rec.punch_out_at is not null then
        raise exception 'CONFLICT: That day already has a Punch Out. Choose "Incorrect Punch Out Time" instead.' using errcode = 'P0001';
      end if;
      if v_at <= rec.punch_in_at then
        raise exception 'VALIDATION_ERROR: The Punch Out must be after the Punch In.' using errcode = 'P0001';
      end if;
    when 'SET_PUNCH_OUT' then
      if rec.punch_in_at is null then
        raise exception 'CONFLICT: There is no Punch In on that day; ask for the Punch In first.' using errcode = 'P0001';
      end if;
      if v_at <= rec.punch_in_at then
        raise exception 'VALIDATION_ERROR: The Punch Out must be after the Punch In.' using errcode = 'P0001';
      end if;
    when 'MISSED_LUNCH_BREAK' then
      if p_end_time is null then
        raise exception 'VALIDATION_ERROR: Give the time you resumed work.' using errcode = 'P0001';
      end if;
      v_end := (p_date + p_end_time) at time zone 'Asia/Kolkata';
      if v_end <= v_at or v_end > now() then
        raise exception 'VALIDATION_ERROR: The lunch must end after it starts, and not in the future.' using errcode = 'P0001';
      end if;
      if exists (select 1 from public.attendance_lunches x where x.profile_id = me.id and x.attendance_date = p_date
                  and x.started_at < v_end and coalesce(x.ended_at, now()) > v_at) then
        raise exception 'CONFLICT: A lunch break is already recorded at that time. Choose "Incorrect Lunch Break Time" instead.' using errcode = 'P0001';
      end if;
    when 'MISSED_RESUME_WORK' then
      if l.id is null or not (l.ended_at is null or l.ended_by = 'PUNCH_OUT') then
        raise exception 'CONFLICT: There is no lunch break without a Resume Work on that day.' using errcode = 'P0001';
      end if;
      if v_at <= l.started_at then
        raise exception 'VALIDATION_ERROR: Resume Work must be after the lunch break started.' using errcode = 'P0001';
      end if;
    when 'INCORRECT_LUNCH_BREAK_TIME' then
      if l.id is null then
        raise exception 'CONFLICT: There is no lunch break on that day. Choose "Missed Lunch Break" instead.' using errcode = 'P0001';
      end if;
      if v_at >= coalesce(l.ended_at, now()) then
        raise exception 'VALIDATION_ERROR: The lunch must start before it ends.' using errcode = 'P0001';
      end if;
    when 'INCORRECT_RESUME_WORK_TIME' then
      if l.id is null or l.ended_at is null then
        raise exception 'CONFLICT: There is no finished lunch break on that day. Choose "Missed Resume Work" instead.' using errcode = 'P0001';
      end if;
      if v_at <= l.started_at then
        raise exception 'VALIDATION_ERROR: Resume Work must be after the lunch break started.' using errcode = 'P0001';
      end if;
    when 'LUNCH_EXCEEDED' then
      v_lunch := private.attendance_lunch_minutes(me.id, p_date);
      if v_lunch < 120 then
        raise exception 'VALIDATION_ERROR: Your recorded lunch break that day is % minutes. This request is only for a lunch break of 2 hours or more.', v_lunch using errcode = 'P0001';
      end if;
    else null;
  end case;
  if exists (select 1 from public.attendance_correction_requests x where x.profile_id = me.id and x.attendance_date = p_date and x.status = 'PENDING') then
    raise exception 'CONFLICT: A correction for that day is already waiting for a decision.' using errcode = 'P0001';
  end if;
  insert into public.attendance_correction_requests (profile_id, attendance_date, kind, requested_time, requested_end_time, reason, details, original, client_request_id)
  values (me.id, p_date, p_kind, case when v_timed then p_time end, case when p_kind = 'MISSED_LUNCH_BREAK' then p_end_time end, v_reason, null,
          private.attendance_correction_original(me.id, p_date), p_request)
  returning * into r;
  insert into public.attendance_correction_proofs (correction_id, file_name, mime, bytes) values (r.id, v_name, v_mime, v_bytes);
  perform private.write_audit('ATTENDANCE_CORRECTION_REQUESTED', 'attendance_correction', r.id, me.department_id, me.team_id,
    jsonb_build_object('date', p_date, 'kind', p_kind, 'time', p_time, 'endTime', p_end_time, 'original', r.original));
  -- the two recipients: the Developers Team Lead and every HR staff member (at the same time; either can decide)
  for v in select p.id from public.profiles p
            where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and p.id <> me.id and (private.is_bug_lead(p.id) or private.is_hr_staff_profile(p.id)) loop
    perform private.notify_once(v, 'ATTENDANCE_CORRECTION_REQUESTED', 'Attendance correction: ' || me.full_name,
      me.full_name || ' asks for a correction (' || lower(replace(p_kind, '_', ' ')) || ') of ' || to_char(p_date, 'DD Mon YYYY') || ': ' || left(v_reason, 200),
      'attendance_correction', r.id, jsonb_build_object('correctionId', r.id), 'normal');
  end loop;
  return private.attendance_correction_json(r, me.id);
end $$;

-- 5. the decision: approving applies the change once (row lock, one decision), the approver may correct the time
drop function if exists public.attendance_correction_decide(uuid, boolean, text);
create or replace function public.attendance_correction_decide(p_id uuid, p_approve boolean, p_note text default null, p_time time default null,
  p_end_time time default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.attendance_actor();
  r public.attendance_correction_requests;
  rec public.attendance_records;
  l public.attendance_lunches;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_time time;
  v_end_time time;
  v_at timestamptz;
  v_end timestamptz;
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
    select * into l from public.attendance_lunches x where x.profile_id = r.profile_id and x.attendance_date = r.attendance_date order by x.started_at desc limit 1 for update;
    -- the approver may correct the time (the requested one is the default)
    v_time := case when r.requested_time is not null then coalesce(p_time, r.requested_time) end;
    v_end_time := case when r.kind = 'MISSED_LUNCH_BREAK' then coalesce(p_end_time, r.requested_end_time) end;
    v_at := case when v_time is not null then (r.attendance_date + v_time) at time zone 'Asia/Kolkata' end;
    v_end := case when v_end_time is not null then (r.attendance_date + v_end_time) at time zone 'Asia/Kolkata' end;
    if v_at > now() or v_end > now() then
      raise exception 'VALIDATION_ERROR: The corrected time cannot be in the future.' using errcode = 'P0001';
    end if;
    if r.kind = 'RESUME_DAY' then
      if rec.punch_out_at is null then
        raise exception 'CONFLICT: The day is already open (no Punch Out to set aside).' using errcode = 'P0001';
      end if;
      -- the Punch Out events stay as they were (history); the day is open again and the next Punch Out is the effective one
      update public.attendance_records set punch_out_at = null, updated_at = now() where id = rec.id;
    elsif r.kind in ('SET_PUNCH_OUT', 'MISSED_PUNCH_OUT') then
      if rec.punch_in_at is null or v_at <= rec.punch_in_at then
        raise exception 'CONFLICT: The day has no Punch In before that time any more.' using errcode = 'P0001';
      end if;
      if r.kind = 'MISSED_PUNCH_OUT' and rec.punch_out_at is not null then
        raise exception 'CONFLICT: That day already has a Punch Out.' using errcode = 'P0001';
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
    elsif r.kind = 'INCORRECT_PUNCH_IN' then
      if rec.punch_in_at is null or (rec.punch_out_at is not null and v_at >= rec.punch_out_at) then
        raise exception 'CONFLICT: The day has no Punch In, or the time is not before the Punch Out.' using errcode = 'P0001';
      end if;
      insert into public.attendance_events (profile_id, attendance_date, kind, occurred_at, location_status, recorded_by, note)
      values (r.profile_id, r.attendance_date, 'PUNCH_IN', v_at, 'UNAVAILABLE', me.id, left('Correction approved: ' || r.reason, 500));
      update public.attendance_records set punch_in_at = v_at, updated_at = now() where id = rec.id;
    elsif r.kind = 'MISSED_LUNCH_BREAK' then
      if v_end <= v_at or exists (select 1 from public.attendance_lunches x where x.profile_id = r.profile_id and x.attendance_date = r.attendance_date
                                   and x.started_at < v_end and coalesce(x.ended_at, now()) > v_at) then
        raise exception 'CONFLICT: A lunch break is already recorded at that time.' using errcode = 'P0001';
      end if;
      insert into public.attendance_lunches (profile_id, attendance_date, started_at, ended_at, ended_by) values (r.profile_id, r.attendance_date, v_at, v_end, 'HR');
    elsif r.kind = 'MISSED_RESUME_WORK' then
      if l.id is null or not (l.ended_at is null or l.ended_by = 'PUNCH_OUT') or v_at <= l.started_at then
        raise exception 'CONFLICT: There is no lunch break waiting for a Resume Work before that time.' using errcode = 'P0001';
      end if;
      update public.attendance_lunches set ended_at = v_at, ended_by = 'HR' where id = l.id;
    elsif r.kind = 'INCORRECT_LUNCH_BREAK_TIME' then
      if l.id is null or v_at >= coalesce(l.ended_at, now()) then
        raise exception 'CONFLICT: There is no lunch break that can start at that time.' using errcode = 'P0001';
      end if;
      update public.attendance_lunches set started_at = v_at where id = l.id;
    elsif r.kind = 'INCORRECT_RESUME_WORK_TIME' then
      if l.id is null or l.ended_at is null or v_at <= l.started_at then
        raise exception 'CONFLICT: There is no finished lunch break that can end at that time.' using errcode = 'P0001';
      end if;
      update public.attendance_lunches set ended_at = v_at, ended_by = 'HR' where id = l.id;
    end if;
    -- LUNCH_EXCEEDED and OTHER: the decision is recorded, no record is changed
    v_applied := private.attendance_correction_original(r.profile_id, r.attendance_date)
                 || jsonb_build_object('approvedTime', to_char(v_time, 'HH24:MI'), 'approvedEndTime', to_char(v_end_time, 'HH24:MI'));
  end if;
  update public.attendance_correction_requests
     set status = case when p_approve then 'APPROVED' else 'REJECTED' end, applied = v_applied, decided_by = me.id, decided_at = now(),
         decision_note = v_note, updated_at = now()
   where id = r.id returning * into r;
  perform private.write_audit(case when p_approve then 'ATTENDANCE_CORRECTION_APPROVED' else 'ATTENDANCE_CORRECTION_REJECTED' end,
    'attendance_correction', r.id, me.department_id, me.team_id,
    jsonb_build_object('employee', r.profile_id, 'date', r.attendance_date, 'kind', r.kind, 'original', r.original, 'applied', v_applied,
                       'requestedTime', to_char(r.requested_time, 'HH24:MI'), 'approver', me.full_name, 'note', v_note));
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
  foreach f in array array['public.attendance_correction_request(date, text, time, text, text, uuid, text, text, time)', 'public.attendance_correction_context(date)',
    'public.attendance_correction_decide(uuid, boolean, text, time, time)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

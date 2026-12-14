-- Test helper: the correction request as it was before 20270505000100 (any kind, no screenshot). The public function now accepts only
-- "Lunch Break Exceeded"; the older kinds stay decidable history, so the tests that decide them create their requests here.
create or replace function test.legacy_correction_request(p_date date, p_kind text, p_time time, p_reason text, p_details text, p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.attendance_me();
  v_today date := private.office_today();
  v_window integer := coalesce((select s.correction_window_days from public.attendance_settings s where s.id), 30);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  rec public.attendance_records;
  r public.attendance_correction_requests;
  v uuid;
begin
  if p_request is null then
    raise exception 'VALIDATION_ERROR: The request id is missing. Reload the page and try again.' using errcode = 'P0001';
  end if;
  select * into r from public.attendance_correction_requests where profile_id = me.id and client_request_id = p_request;
  if r.id is not null then
    return private.attendance_correction_json(r, me.id);
  end if;
  if p_date is null or p_date > v_today or p_date < v_today - v_window then
    raise exception 'VALIDATION_ERROR: Choose a day up to today (at most % days back).', v_window using errcode = 'P0001';
  end if;
  if p_kind not in ('RESUME_DAY', 'SET_PUNCH_OUT', 'SET_PUNCH_IN') then
    raise exception 'VALIDATION_ERROR: Choose what should be corrected.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 5 or length(v_reason) > 1000 then
    raise exception 'VALIDATION_ERROR: Explain the correction (5 to 1000 characters).' using errcode = 'P0001';
  end if;
  if v_details is not null and length(v_details) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the details under 2000 characters.' using errcode = 'P0001';
  end if;
  if p_kind <> 'RESUME_DAY' and p_time is null then
    raise exception 'VALIDATION_ERROR: Give the correct time.' using errcode = 'P0001';
  end if;
  select * into rec from public.attendance_records where profile_id = me.id and attendance_date = p_date;
  if p_kind = 'RESUME_DAY' and (p_date <> v_today or rec.punch_out_at is null) then
    raise exception 'CONFLICT: Only today''s Punch Out can be set aside so you can keep working.' using errcode = 'P0001';
  end if;
  if p_kind = 'SET_PUNCH_OUT' and rec.punch_in_at is null then
    raise exception 'CONFLICT: There is no Punch In on that day; ask for the Punch In first.' using errcode = 'P0001';
  end if;
  if p_kind = 'SET_PUNCH_OUT' and (p_date + p_time) at time zone 'Asia/Kolkata' <= rec.punch_in_at then
    raise exception 'VALIDATION_ERROR: The Punch Out must be after the Punch In.' using errcode = 'P0001';
  end if;
  if p_kind <> 'RESUME_DAY' and (p_date + p_time) at time zone 'Asia/Kolkata' > now() then
    raise exception 'VALIDATION_ERROR: The corrected time cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_kind = 'SET_PUNCH_IN' and (rec.punch_in_at is not null
       or exists (select 1 from public.attendance_events e where e.profile_id = me.id and e.attendance_date = p_date and e.kind = 'PUNCH_IN')) then
    raise exception 'CONFLICT: That day already has a Punch In.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.attendance_correction_requests x where x.profile_id = me.id and x.attendance_date = p_date and x.status = 'PENDING') then
    raise exception 'CONFLICT: A correction for that day is already waiting for a decision.' using errcode = 'P0001';
  end if;
  insert into public.attendance_correction_requests (profile_id, attendance_date, kind, requested_time, reason, details, original, client_request_id)
  values (me.id, p_date, p_kind, case when p_kind <> 'RESUME_DAY' then p_time end, v_reason, v_details,
          private.attendance_record_snapshot(me.id, p_date), p_request)
  returning * into r;
  perform private.write_audit('ATTENDANCE_CORRECTION_REQUESTED', 'attendance_correction', r.id, me.department_id, me.team_id,
    jsonb_build_object('date', p_date, 'kind', p_kind, 'time', p_time));
  -- the approvers: HR staff, and the Operations Head / Department Head in charge (never the Super Admin's whole company by default)
  for v in select p.id from public.profiles p
            where p.status = 'ACTIVE' and p.id <> me.id and p.role <> 'SUPER_ADMIN'
              and private.attendance_can_approve(p.id, me.id) loop
    perform private.notify_once(v, 'ATTENDANCE_CORRECTION_REQUESTED', 'Attendance correction: ' || me.full_name,
      me.full_name || ' asks to correct ' || to_char(p_date, 'DD Mon YYYY') || ': ' || left(v_reason, 200), 'attendance_correction', r.id,
      jsonb_build_object('correctionId', r.id), 'normal');
  end loop;
  return private.attendance_correction_json(r, me.id);
end $$;
grant execute on function test.legacy_correction_request(date, text, time, text, text, uuid) to authenticated;

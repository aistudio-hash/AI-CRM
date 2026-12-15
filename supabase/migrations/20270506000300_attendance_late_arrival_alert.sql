-- =============================================================================
-- Late Arrival notification (docs/ATTENDANCE_MANAGEMENT.md "Late Arrival notification").
-- Run after 20270506000200_attendance_day_starts_1000.sql. Additive and safe to run twice; no attendance row is changed or deleted.
--
-- When an employee's first Punch In of the day is at 10:30 India time or later (to the minute: 10:29:59 is 10:29, no alert; 10:30:00 is
-- an alert), the CRM bell of these people gets ONE "Late arrival" notification:
--   * the employee's Operations Head (CEO): the same person the leave chain uses (private.leave_operations_head);
--   * the employee's Department Head(s): the same people the leave chain's Department Head step uses (head_covers the employee's
--     department and team; never an Operations Head);
--   * HR: the HR department's staff, not recruiters (as private.notify_hr); the Super Admin when there is nobody in HR.
-- It carries the employee's name and ID, department, branch (the Sales or Support side of the department, else the team), the date, the
-- check-in time, the delay counted from the 10:00 reporting time, and the status "Late Arrival".
--
-- What does not change: the reporting time (10:00), the Late marking of the attendance screens (still "Late only after 10:30", counted from
-- 10:30: private.attendance_late_minutes, 20270212000100), the reminders, the punches themselves. The alert is a separate rule.
--
-- Every way a Punch In is recorded is covered, because the trigger is on attendance_records: the employee's own Punch In, HR recording one,
-- and the biometric device. Only today's first Punch In counts (a correction of an earlier day, or of a Punch In time, sends nothing).
-- One alert per employee and day: public.attendance_late_alerts has one row per (employee, date), written in the same transaction as the
-- notifications, so a retry, a second tab or a second Punch In sends nothing more. A failure of the alert never blocks the Punch In.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The rule: an alert at 10:30 or later, the delay counted from 10:00
-- ---------------------------------------------------------------------------
create or replace function private.attendance_late_alert_after()
returns time language sql immutable set search_path = '' as $$ select time '10:30' $$;

-- Minutes from the 10:00 reporting time when the Punch In (India time, to the minute) is at or after 10:30; null when no alert is due.
create or replace function private.attendance_late_alert_delay(p_punch_in_at timestamptz)
returns integer language sql stable set search_path = '' as $$
  select case when p_punch_in_at is not null
               and date_trunc('minute', p_punch_in_at at time zone 'Asia/Kolkata')::time >= private.attendance_late_alert_after()
              then floor(extract(epoch from (date_trunc('minute', p_punch_in_at at time zone 'Asia/Kolkata')::time
                                            - private.attendance_reporting_time())) / 60)::integer end
$$;
revoke all on function private.attendance_late_alert_after(), private.attendance_late_alert_delay(timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who is told: the existing mappings of the leave chain and of HR
-- ---------------------------------------------------------------------------
create or replace function private.attendance_late_alert_recipients(p_employee uuid)
returns table (recipient_id uuid, recipient_role text) language plpgsql stable security definer set search_path = '' as $$
declare
  e public.profiles;
begin
  select * into e from public.profiles where id = p_employee;
  if e.id is null then
    return;
  end if;
  return query
  with r as (
    select o.id, 'OPERATIONS_HEAD'::text as kind, 1 as ord
      from public.profiles o
     where o.id = private.leave_operations_head(e.id, e.department_id) and o.status = 'ACTIVE'
    union all
    select h.id, 'DEPARTMENT_HEAD', 2 from public.profiles h
     where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE' and h.id <> e.id
       and private.head_covers(h.id, private.base_department(e.department_id), e.team_id)
    union all
    select p.id, 'HR', 3 from public.profiles p join public.departments d on d.id = p.department_id
     where d.slug = 'hr' and p.status = 'ACTIVE' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and p.id <> e.id
    union all
    -- as private.notify_hr: nobody in HR, the Super Admin is told instead
    select s.id, 'HR', 3 from public.profiles s
     where s.role = 'SUPER_ADMIN' and s.status = 'ACTIVE' and s.id <> e.id
       and not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                        where d.slug = 'hr' and p.status = 'ACTIVE' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and p.id <> e.id)
  )
  -- one notification per person, under their first role (an HR Department Head is told once)
  select distinct on (r.id) r.id, r.kind from r where r.id <> e.id order by r.id, r.ord;
end $$;
revoke all on function private.attendance_late_alert_recipients(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. One alert per employee and day
-- ---------------------------------------------------------------------------
create table if not exists public.attendance_late_alerts (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  attendance_date date not null,
  punch_in_at timestamptz not null,
  delay_minutes integer not null check (delay_minutes >= 0),
  recipients integer not null default 0,
  created_at timestamptz not null default now(),
  unique (profile_id, attendance_date)
);
alter table public.attendance_late_alerts enable row level security;
revoke all on public.attendance_late_alerts from anon, authenticated;

create or replace function private.tg_attendance_late_alert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  e public.profiles;
  v_delay integer;
  v_alert bigint;
  v_name text;
  v_code text;
  v_dept text;
  v_branch text;
  v_time text;
  v_delay_text text;
  v_body text;
  v_n integer := 0;
  r record;
begin
  -- only the first Punch In of today (not a correction of it, not an earlier day)
  if new.punch_in_at is null or (tg_op = 'UPDATE' and old.punch_in_at is not null)
     or new.attendance_date <> private.office_today()
     or (new.punch_in_at at time zone 'Asia/Kolkata')::date <> new.attendance_date then
    return new;
  end if;
  v_delay := private.attendance_late_alert_delay(new.punch_in_at);
  if v_delay is null then
    return new;
  end if;
  begin
    select * into e from public.profiles where id = new.profile_id;
    if e.id is null or e.role = 'SUPER_ADMIN' then
      return new;
    end if;
    insert into public.attendance_late_alerts (profile_id, attendance_date, punch_in_at, delay_minutes)
    values (new.profile_id, new.attendance_date, new.punch_in_at, v_delay)
    on conflict (profile_id, attendance_date) do nothing
    returning id into v_alert;
    if v_alert is null then
      return new;   -- already told today
    end if;
    v_name := coalesce(nullif(btrim(e.full_name), ''), e.email, 'An employee');
    v_code := private.employee_code_of(e.id);
    v_dept := coalesce((select d.name from public.departments d where d.id = e.department_id), 'No department');
    v_branch := coalesce(initcap(lower(private.leave_employee_division(e.id))),
                         (select t.name from public.teams t where t.id = e.team_id), 'Not set');
    v_time := to_char(new.punch_in_at at time zone 'Asia/Kolkata', 'FMHH12:MI AM');
    v_delay_text := case when v_delay >= 60
                         then (v_delay / 60) || case when v_delay / 60 = 1 then ' hour' else ' hours' end
                              || case when v_delay % 60 = 0 then '' else ' ' || (v_delay % 60) || ' min' end
                         else v_delay || ' min' end;
    v_body := format('%s (%s) · %s · Branch: %s · %s · Checked in at %s · %s late (reporting time 10:00 AM) · Status: Late Arrival',
                     v_name, v_code, v_dept, v_branch, to_char(new.attendance_date, 'DD Mon YYYY'), v_time, v_delay_text);
    for r in select * from private.attendance_late_alert_recipients(e.id) loop
      perform private.notify_once(r.recipient_id, 'ATTENDANCE_LATE_ARRIVAL', 'Late arrival: ' || v_name, v_body, 'attendance_late', new.id,
        jsonb_build_object('status', 'LATE_ARRIVAL', 'employeeId', e.id, 'employeeCode', v_code, 'employeeName', v_name,
                           'department', v_dept, 'branch', v_branch, 'date', new.attendance_date, 'checkInAt', new.punch_in_at,
                           'checkInTime', v_time, 'delayMinutes', v_delay, 'reportingTime', '10:00', 'recipientRole', r.recipient_role,
                           'destination', '/?open=attendance&view=team'));
      v_n := v_n + 1;
    end loop;
    update public.attendance_late_alerts set recipients = v_n where id = v_alert;
  exception when others then
    -- the notification is an extra: whatever goes wrong here, the Punch In itself is kept
    raise warning 'attendance late alert skipped for %: %', new.profile_id, sqlerrm;
  end;
  return new;
end $$;
revoke all on function private.tg_attendance_late_alert() from public, anon, authenticated;

drop trigger if exists attendance_records_late_alert on public.attendance_records;
create trigger attendance_records_late_alert after insert or update of punch_in_at on public.attendance_records
  for each row execute function private.tg_attendance_late_alert();

notify pgrst, 'reload schema';

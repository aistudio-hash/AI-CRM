-- =============================================================================
-- HR is reminded the day before a birthday or a work anniversary
--
-- The birthday and anniversary greetings to the employee exist since 20261107000100. New: every HR recipient (private.hr_notify_recipients():
-- the active members of the HR department, plus the addresses in crm_settings "hr.notify_emails") gets one e-mail at 09:00 India time on the
-- day before. The same queue, sender, retries and history (hr_email_events) are used.
--
--   1. Two e-mail kinds: BIRTHDAY_REMINDER_HR, ANNIVERSARY_REMINDER_HR.
--   2. private.hr_schedule_day_before(date): queues them, once per employee, year and HR recipient (unique event key). Nobody is reminded of
--      their own day. The payload has the name and the day, never the date of birth or the age.
--   3. public.hr_schedule_emails(date): the latest body (20270312000100) plus that one call. Probation, confirmation and internship are unchanged.
--   4. public.hr_email_claim(...): the latest body (20261107000100), plus: a reminder whose day has come is dropped, nothing about somebody who has
--      left is sent, and greetings go first when many e-mails are due at 09:00.
--
-- Safe to run twice. Before it is run the new code sends exactly what it sent before. With the old code after it is run, the greetings and all
-- other e-mails still go out; only the two new kinds fail there (no template), so deploy the code first.
-- =============================================================================

alter table public.hr_email_events drop constraint if exists hr_email_events_kind_check;
alter table public.hr_email_events add constraint hr_email_events_kind_check
  check (kind in ('BIRTHDAY', 'ANNIVERSARY', 'PROBATION_REMINDER_EMPLOYEE', 'PROBATION_REMINDER_HR', 'PROBATION_OVERDUE_HR',
                  'CONFIRMATION_EMPLOYEE', 'CONFIRMATION_HR', 'REVIEW_FIRST', 'REVIEW_SECOND', 'PERFORMANCE_REVIEW_MEETING',
                  'INTERNSHIP_ASSIGNED', 'INTERNSHIP_DUE_SOON', 'INTERNSHIP_OVERDUE', 'INTERNSHIP_EXTENDED', 'INTERNSHIP_COMPLETED',
                  'PROBATION_EXTENDED_EMPLOYEE', 'BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR'));

create or replace function private.hr_schedule_day_before(p_today date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_occ date := p_today + 1;
  v_year integer := extract(year from p_today + 1)::int;
  v_years integer;
  v_n integer := 0;
  e record;
  r record;
begin
  for e in select * from private.hr_mail_employees() m where m.is_active loop
    if e.date_of_birth is not null and e.date_of_birth <= p_today and private.hr_occasion_date(e.date_of_birth, v_year) = v_occ then
      for r in select * from private.hr_notify_recipients() n where n.email is distinct from e.email loop
        if private.hr_enqueue('BIRTHDAY_REMINDER_HR:' || e.employee_key || ':' || v_year || ':' || r.email, 'BIRTHDAY_REMINDER_HR', e.employee_key,
             e.profile_id, null, r.email, r.name, jsonb_build_object('employeeName', e.full_name, 'occasionDate', v_occ),
             v_occ, private.hr_nine_am(p_today)) then
          v_n := v_n + 1;
        end if;
      end loop;
    end if;
    v_years := v_year - extract(year from e.joining_date)::int;
    if v_years >= 1 and private.hr_occasion_date(e.joining_date, v_year) = v_occ then
      for r in select * from private.hr_notify_recipients() n where n.email is distinct from e.email loop
        if private.hr_enqueue('ANNIVERSARY_REMINDER_HR:' || e.employee_key || ':' || v_years || ':' || r.email, 'ANNIVERSARY_REMINDER_HR', e.employee_key,
             e.profile_id, null, r.email, r.name, jsonb_build_object('employeeName', e.full_name, 'occasionDate', v_occ, 'years', v_years),
             v_occ, private.hr_nine_am(p_today)) then
          v_n := v_n + 1;
        end if;
      end loop;
    end if;
  end loop;
  return v_n;
end $$;
revoke all on function private.hr_schedule_day_before(date) from public, anon, authenticated;

create or replace function public.hr_schedule_emails(p_today date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_today, private.hr_today());
  e record;
  c record;
  r record;
  d integer;
  v_occ date;
  v_n integer;
  v_birthdays integer := 0;
  v_anniversaries integer := 0;
  v_cycles integer := 0;
  v_reminders integer := 0;
  v_overdue integer := 0;
  v_new boolean;
  v_rv jsonb;
  v_sfx text;
  v_day_before integer := 0;
begin
  -- 3a. Birthdays and work anniversaries: today, and the two days before (a run that was missed still sends, late but once).
  for e in select * from private.hr_mail_employees() m where m.is_active loop
    for d in 0..2 loop
      v_occ := v_today - d;
      if e.date_of_birth is not null and e.date_of_birth <= v_occ
         and private.hr_occasion_date(e.date_of_birth, extract(year from v_occ)::int) = v_occ then
        v_new := private.hr_enqueue('BIRTHDAY:' || e.employee_key || ':' || extract(year from v_occ)::int, 'BIRTHDAY', e.employee_key, e.profile_id, null,
                  e.email, e.full_name, jsonb_build_object('employeeName', e.full_name), v_occ, private.hr_nine_am(v_occ));
        if v_new then v_birthdays := v_birthdays + 1; end if;
      end if;
      if e.joining_date is not null and extract(year from v_occ) > extract(year from e.joining_date)
         and private.hr_occasion_date(e.joining_date, extract(year from v_occ)::int) = v_occ then
        v_new := private.hr_enqueue('ANNIVERSARY:' || e.employee_key || ':' || (extract(year from v_occ)::int - extract(year from e.joining_date)::int),
                  'ANNIVERSARY', e.employee_key, e.profile_id, null, e.email, e.full_name,
                  jsonb_build_object('employeeName', e.full_name, 'years', extract(year from v_occ)::int - extract(year from e.joining_date)::int),
                  v_occ, private.hr_nine_am(v_occ));
        if v_new then v_anniversaries := v_anniversaries + 1; end if;
      end if;
    end loop;
  end loop;

  -- 3a-2. HR is told the day before (20270713000100).
  v_day_before := private.hr_schedule_day_before(v_today);

  -- 3b. Close the cycles nobody needs any more (not decided yet only) ...
  update public.hr_probation_cycles pc
     set status = 'DISMISSED', decision_note = 'Closed automatically: the employee is no longer active.', updated_at = now()
   where pc.status in ('PENDING', 'ON_HOLD')
     and not exists (select 1 from private.hr_mail_employees() m where m.employee_key = pc.employee_key and m.is_active);
  update public.hr_probation_cycles pc
     set status = 'DISMISSED', decision_note = 'Closed automatically: the joining date was changed.', updated_at = now()
   where pc.status = 'PENDING' and pc.converted_from is null and pc.review_round = 1
     and exists (select 1 from private.hr_mail_employees() m where m.employee_key = pc.employee_key and m.joining_date is distinct from pc.joining_date);
  update public.hr_email_events ev
     set status = 'SKIPPED', last_error = 'The review was closed.', updated_at = now()
   where ev.kind in ('REVIEW_FIRST', 'REVIEW_SECOND', 'PROBATION_REMINDER_EMPLOYEE', 'PROBATION_OVERDUE_HR') and ev.status in ('PENDING', 'RETRY', 'DRY_RUN')
     and exists (select 1 from public.hr_probation_cycles pc where pc.id = ev.cycle_id and pc.status = 'DISMISSED');

  -- ... and open the new ones.
  v_cycles := private.rv_open_cycles(v_today);

  -- 3c. The employee's own 7-day reminder (probation only) and HR's weekly overdue reminder.
  for c in select * from public.hr_probation_cycles pc where pc.status = 'PENDING' loop
    v_sfx := case when c.review_round > 1 then ':R' || c.review_round else '' end;
    if c.cycle_type = 'PROBATION' and v_today >= c.probation_end - 7 and v_today <= c.probation_end then
      v_new := private.hr_enqueue('PROBATION_REMINDER_EMPLOYEE:' || c.id || v_sfx, 'PROBATION_REMINDER_EMPLOYEE', c.employee_key, c.profile_id, c.id,
                c.employee_email, c.employee_name,
                jsonb_build_object('employeeName', c.employee_name, 'probationEndDate', c.probation_end, 'daysLeft', c.probation_end - v_today),
                greatest(c.probation_end - 7, v_today), private.hr_nine_am(greatest(c.probation_end - 7, v_today)));
      if v_new then v_reminders := v_reminders + 1; end if;
    elsif v_today > c.probation_end then
      -- still not decided after the date: HR is reminded weekly (at most 8 times); nobody is confirmed
      v_n := least(7, (v_today - c.probation_end - 1) / 7);
      for r in select * from private.hr_notify_recipients() n where n.email is distinct from c.employee_email loop
        v_new := private.hr_enqueue('PROBATION_OVERDUE_HR:' || c.id || v_sfx || ':' || v_n || ':' || r.email, 'PROBATION_OVERDUE_HR', c.employee_key, c.profile_id, c.id,
                  r.email, r.name,
                  jsonb_build_object('employeeName', c.employee_name, 'employeeCode', c.employee_code, 'department', coalesce(c.department_name, ''),
                                     'joiningDate', c.joining_date, 'probationEndDate', c.probation_end, 'daysOverdue', v_today - c.probation_end,
                                     'cycleType', c.cycle_type),
                  v_today, private.hr_nine_am(v_today));
        if v_new then v_overdue := v_overdue + 1; end if;
      end loop;
    end if;
  end loop;

  -- 3d. The confirmation / internship reviews (T-10, T-4) to HR, the Department Head and the CEO.
  v_rv := private.rv_reminders(v_today);
  v_reminders := v_reminders + coalesce((v_rv ->> 'reviewReminders')::int, 0);

  insert into public.hr_automation_state (key, value, updated_at)
  values ('last_schedule', jsonb_build_object('ranAt', now(), 'day', v_today, 'birthdays', v_birthdays, 'anniversaries', v_anniversaries,
                                              'cyclesOpened', v_cycles, 'reminders', v_reminders, 'overdueReminders', v_overdue,
                                              'reviewsStarted', v_rv -> 'reviewsStarted', 'dayBeforeReminders', v_day_before), now())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object('day', v_today, 'birthdays', v_birthdays, 'anniversaries', v_anniversaries, 'cyclesOpened', v_cycles,
                            'reminders', v_reminders, 'overdueReminders', v_overdue, 'reviewsStarted', v_rv -> 'reviewsStarted', 'dayBeforeReminders', v_day_before);
end $$;
revoke all on function public.hr_schedule_emails(date) from public, anon, authenticated;
grant execute on function public.hr_schedule_emails(date) to service_role;

create or replace function public.hr_email_claim(p_limit integer default 10, p_mode text default 'live', p_lease_seconds integer default 600, p_only_recipients text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_today date := private.hr_today();
begin
  -- a greeting that is days late is not sent
  update public.hr_email_events
     set status = 'SKIPPED', last_error = 'Too late to send: the day has passed.', locked_until = null, updated_at = now()
   where kind in ('BIRTHDAY', 'ANNIVERSARY') and status in ('PENDING', 'RETRY', 'DRY_RUN', 'SENDING')
     and (status <> 'SENDING' or locked_until < now()) and event_date < v_today - 2;
  -- "tomorrow is ..." is only true on the day before: once the day has come the reminder is dropped (20270713000100)
  update public.hr_email_events
     set status = 'SKIPPED', last_error = 'Too late to send: the day has come.', locked_until = null, updated_at = now()
   where kind in ('BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR') and status in ('PENDING', 'RETRY', 'DRY_RUN', 'SENDING')
     and (status <> 'SENDING' or locked_until < now()) and event_date <= v_today;
  -- somebody who left or was deactivated after the e-mail was queued gets no greeting, and HR no reminder (the list of active people is read once)
  update public.hr_email_events
     set status = 'SKIPPED', last_error = 'The employee is no longer active.', locked_until = null, updated_at = now()
   where kind in ('BIRTHDAY', 'ANNIVERSARY', 'BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR') and status in ('PENDING', 'RETRY', 'DRY_RUN')
     and employee_key <> all (array(select m.employee_key from private.hr_mail_employees() m where m.is_active));
  -- reminders about a confirmation that has been decided are pointless
  update public.hr_email_events ev
     set status = 'SKIPPED', last_error = 'The confirmation has already been decided.', locked_until = null, updated_at = now()
   where ev.kind in ('PROBATION_REMINDER_EMPLOYEE', 'PROBATION_REMINDER_HR', 'PROBATION_OVERDUE_HR') and ev.status in ('PENDING', 'RETRY', 'DRY_RUN')
     and exists (select 1 from public.hr_probation_cycles pc where pc.id = ev.cycle_id and pc.status <> 'PENDING');

  select coalesce(array_agg(id), '{}') into v_ids from (
    select ev.id from public.hr_email_events ev
     where ev.send_after <= now()
       and (p_only_recipients is null or lower(ev.recipient_email) = any (p_only_recipients))
       and ((ev.status in ('PENDING', 'RETRY') and ev.next_attempt_at <= now())
         or (p_mode = 'live' and ev.status = 'DRY_RUN')
         or (ev.status = 'SENDING' and ev.locked_until < now()))
     -- a run sends at most 30: greetings and their reminders go before a long list of other 09:00 reminders
     order by ev.send_after, (ev.kind in ('BIRTHDAY', 'ANNIVERSARY', 'BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR')) desc
     limit greatest(1, least(coalesce(p_limit, 10), 50))
     for update skip locked) x;

  update public.hr_email_events
     set status = 'SENDING', attempts = case when status = 'DRY_RUN' then 1 else attempts + 1 end, last_attempt_at = now(), updated_at = now(),
         locked_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 600), 1800)))
   where id = any (v_ids);

  return coalesce((
    select jsonb_agg(jsonb_build_object('id', ev.id, 'kind', ev.kind, 'attempts', ev.attempts, 'to', ev.recipient_email,
                                        'toName', ev.recipient_name, 'payload', ev.payload, 'eventDate', ev.event_date) order by ev.send_after)
      from public.hr_email_events ev where ev.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.hr_email_claim(integer, text, integer, text[]) from public, anon, authenticated;
grant execute on function public.hr_email_claim(integer, text, integer, text[]) to service_role;

notify pgrst, 'reload schema';

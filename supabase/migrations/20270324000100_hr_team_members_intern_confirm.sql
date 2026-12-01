-- =============================================================================
-- HR: Team Members (Intern / Employee), the Internship Reviews e-mail status, the Confirm column and a retry for failed internship e-mails
-- (docs/HR_INTERN_MANAGEMENT.md, section "Team Members and Confirm"). Run after 20270320000100. Safe to run twice; no temp tables; nothing is
-- deleted; no column changes meaning.
--
-- Builds on intern management (20270320000100) and reuses it entirely: the same people (private.hr_mail_employees), the same Intern / Employee
-- switch (hr_intern_set_type), the same internship record (hr_probation_cycles, cycle_type INTERNSHIP), the same completion
-- (hr_internship_complete -> private.rv_internship_outcome), the same e-mail queue (hr_email_events) and the same access rule
-- (private.is_intern_manager: the HR members named for intern management). Adds:
--  1. public.hr_team_members_list: every active team member with department, designation, joining date, e-mail and member type (Intern / Employee).
--  2. On the internship: who confirmed the completion and when (completion_confirmed_at / _by) and how many days overdue it was then.
--  3. The list rows gain the intern's e-mail status (Sent / Pending / Failed / Prepared), the last sent time, who completed it and when, and
--     whether Confirm is allowed (the completion date has been reached).
--  4. public.hr_internship_confirm: Confirm = the existing completion, only once the completion date is reached; the overdue days are kept.
--  5. public.hr_internship_email_retry: a failed internship e-mail of that intern is queued again (the same rows: no duplicates).
--  6. The due-soon e-mail is also planned on the completion day itself (once per completion date, as before).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data
-- ---------------------------------------------------------------------------
alter table public.hr_probation_cycles
  add column if not exists completion_confirmed_at timestamptz,
  add column if not exists completion_confirmed_by uuid references public.profiles (id) on delete set null,
  add column if not exists overdue_days_at_completion integer;

-- the internship log learns two actions (the list of 20270320000100, plus these)
alter table public.hr_internship_log drop constraint if exists hr_internship_log_action_check;
alter table public.hr_internship_log add constraint hr_internship_log_action_check
  check (action in ('MARKED_INTERN', 'MARKED_EMPLOYEE', 'DATES_SET', 'EXTENDED', 'REVIEWED', 'COMPLETED', 'CONFIRMED', 'EMAIL_RETRIED'));

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- The e-mail status of an internship, from the e-mails to the intern (not HR's copies; skipped ones ignored):
-- FAILED while one has failed (HR can send it again), else the latest one: SENT, PENDING (queued / sending / retrying) or PREPARED (sending is off).
create or replace function private.in_email_state(p_cycle uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with ev as (
    select e.* from public.hr_email_events e
     where p_cycle is not null and e.cycle_id = p_cycle and e.kind like 'INTERNSHIP\_%' and e.status <> 'SKIPPED'
       and coalesce(e.payload ->> 'recipientRole', 'INTERN') = 'INTERN'),
  last as (select * from ev order by ev.created_at desc, ev.id desc limit 1)
  select jsonb_build_object(
    'emailStatus', case when not exists (select 1 from ev) then 'NONE'
                        when exists (select 1 from ev where ev.status = 'FAILED') then 'FAILED'
                        when (select l.status from last l) = 'SENT' then 'SENT'
                        when (select l.status from last l) = 'DRY_RUN' then 'PREPARED'
                        else 'PENDING' end,
    'emailKind', (select l.kind from last l),
    'emailSentAt', (select max(ev.sent_at) from ev),
    'emailFailed', (select count(*) from ev where ev.status = 'FAILED'))
$$;
revoke all on function private.in_email_state(uuid) from public, anon, authenticated;

-- Who completed the internship and when: the Confirm stamp, else the completion in the log (Mark Completed), else the review decision.
create or replace function private.in_completion(c public.hr_probation_cycles)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('confirmedAt', x.at, 'confirmedBy', (select p.full_name from public.profiles p where p.id = x.by),
                               'overdueDaysAtCompletion', coalesce(c.overdue_days_at_completion, 0))
       from (select c.completion_confirmed_at as at, c.completion_confirmed_by as by, 0 as pref where c.completion_confirmed_at is not null
             union all
             (select l.created_at, l.actor_id, 1 from public.hr_internship_log l
               where l.cycle_id = c.id and l.action = 'COMPLETED' order by l.created_at desc, l.id desc limit 1)
             union all
             (select d.created_at, d.decided_by, 2 from public.hr_review_decisions d
               where d.cycle_id = c.id and d.decision <> 'EXTEND' order by d.created_at desc, d.id desc limit 1)
             order by 3 limit 1) x
      where c.status in ('COMPLETED', 'CONVERTED', 'NOT_CONTINUED')),
    jsonb_build_object('confirmedAt', null, 'confirmedBy', null, 'overdueDaysAtCompletion', null))
$$;
revoke all on function private.in_completion(public.hr_probation_cycles) from public, anon, authenticated;

-- one list row: the definition of 20270320000100, plus the e-mail status, the completion stamp and whether Confirm is allowed
create or replace function private.in_rows(p_today date)
returns table (employee_key text, row_json jsonb, internship_status text, review_status text, department_id uuid, joining date, due date, name text)
language sql stable security definer set search_path = '' as $$
  with emp as (select * from private.hr_mail_employees()),
       cyc as (select distinct on (c.employee_key) c.* from public.hr_probation_cycles c where c.cycle_type = 'INTERNSHIP'
                order by c.employee_key, c.created_at desc, c.id),
       k as (select e.employee_key from emp e where e.is_active and e.hr_status = 'Intern' union select c.employee_key from cyc c)
  select k.employee_key,
         jsonb_build_object(
           'employeeKey', k.employee_key, 'cycleId', c.id, 'profileId', coalesce(m.profile_id, c.profile_id),
           'name', coalesce(m.full_name, c.employee_name), 'email', coalesce(nullif(m.email, ''), c.employee_email),
           'departmentId', coalesce(m.department_id, c.department_id), 'department', coalesce(m.department_name, c.department_name),
           'designation', coalesce(nullif(p."position", ''), nullif(h.designation, ''), c.designation),
           'employmentType', case when coalesce(m.is_active, false) and m.hr_status = 'Intern' then 'INTERN' else 'EMPLOYEE' end,
           'hrStatus', coalesce(m.hr_status, 'Full-Time'), 'active', coalesce(m.is_active, false),
           'joiningDate', coalesce(c.joining_date, m.joining_date), 'dueDate', c.probation_end, 'originalDueDate', c.original_end,
           'durationDays', case when c.id is not null then c.probation_end - c.joining_date end,
           'datesConfirmed', c.dates_set_at is not null, 'dueDateManual', coalesce(c.due_date_manual, false),
           'internshipStatus', private.in_status(c.status, c.joining_date, c.probation_end, p_today),
           'reviewStatus', coalesce(c.intern_review_status, 'PENDING'), 'reviewNotes', c.intern_review_notes,
           'cycleStatus', c.status, 'round', c.review_round, 'completedOn', c.completed_on, 'withdrawnAt', c.withdrawn_at,
           'daysLeft', case when c.status in ('PENDING', 'ON_HOLD') and c.probation_end >= p_today then c.probation_end - p_today end,
           'daysOverdue', case when c.status in ('PENDING', 'ON_HOLD') and c.probation_end < p_today then p_today - c.probation_end end,
           'canConfirm', coalesce(c.status in ('PENDING', 'ON_HOLD') and c.dates_set_at is not null and c.probation_end <= p_today
                                  and coalesce(m.is_active, false) and m.hr_status = 'Intern', false))
           || private.in_email_state(c.id)
           || private.in_completion(c),
         private.in_status(c.status, c.joining_date, c.probation_end, p_today),
         coalesce(c.intern_review_status, 'PENDING'),
         coalesce(m.department_id, c.department_id),
         coalesce(c.joining_date, m.joining_date),
         c.probation_end,
         coalesce(m.full_name, c.employee_name)
    from k
    left join emp m on m.employee_key = k.employee_key
    left join cyc c on c.employee_key = k.employee_key
    left join public.profiles p on p.id = coalesce(m.profile_id, c.profile_id)
    left join public.hr_employees h on h.id = coalesce(m.hr_record_id, c.hr_record_id)
$$;
revoke all on function private.in_rows(date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Team Members: every active team member and their member type
-- ---------------------------------------------------------------------------
-- Filters (all optional): q (name or e-mail), departmentId, memberType (INTERN | EMPLOYEE), page (1..), pageSize (1..200, default 50).
create or replace function public.hr_team_members_list(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_dept uuid := case when f ->> 'departmentId' ~ '^[0-9a-f-]{36}$' then (f ->> 'departmentId')::uuid end;
  v_type text := case when f ->> 'memberType' in ('INTERN', 'EMPLOYEE') then f ->> 'memberType' end;
  v_q text := lower(nullif(btrim(coalesce(f ->> 'q', '')), ''));
  v_size integer := greatest(1, least(200, coalesce(case when f ->> 'pageSize' ~ '^\d{1,4}$' then (f ->> 'pageSize')::int end, 50)));
  v_page integer := greatest(1, coalesce(case when f ->> 'page' ~ '^\d{1,6}$' then (f ->> 'page')::int end, 1));
  v_today date := private.hr_today();
  v_out jsonb;
begin
  perform private.require_intern_manager();
  with m as (
    select e.employee_key, e.profile_id, e.full_name, nullif(e.email, '') as email, e.department_id, e.department_name, e.joining_date,
           coalesce(nullif(p."position", ''), nullif(h.designation, '')) as designation,
           case when e.hr_status = 'Intern' then 'INTERN' else 'EMPLOYEE' end as member_type,
           r.internship_status, r.due, e.profile_id = auth.uid() as is_self
      from private.hr_mail_employees() e
      left join public.profiles p on p.id = e.profile_id
      left join public.hr_employees h on h.id = e.hr_record_id
      left join private.in_rows(v_today) r on r.employee_key = e.employee_key and e.hr_status = 'Intern'
     where e.is_active),
  scoped as (
    select * from m
     where (v_dept is null or m.department_id = v_dept)
       and (v_q is null or lower(coalesce(m.full_name, '')) like '%' || v_q || '%' or lower(coalesce(m.email, '')) like '%' || v_q || '%')),
  filtered as (select * from scoped where v_type is null or scoped.member_type = v_type)
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('employeeKey', x.employee_key, 'profileId', x.profile_id, 'name', x.full_name, 'email', x.email,
                                          'departmentId', x.department_id, 'department', x.department_name, 'designation', x.designation,
                                          'joiningDate', x.joining_date, 'memberType', x.member_type,
                                          'internshipStatus', x.internship_status, 'completionDate', x.due, 'isSelf', coalesce(x.is_self, false))
                       order by x.full_name, x.employee_key)
        from (select * from filtered order by filtered.full_name, filtered.employee_key limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb),
    'total', (select count(*) from filtered),
    'counts', jsonb_build_object('INTERN', (select count(*) from scoped where scoped.member_type = 'INTERN'),
                                 'EMPLOYEE', (select count(*) from scoped where scoped.member_type = 'EMPLOYEE')),
    'page', v_page, 'pageSize', v_size,
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;
revoke all on function public.hr_team_members_list(jsonb) from public, anon;
grant execute on function public.hr_team_members_list(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Confirm: the internship is completed, once its completion date is reached
-- ---------------------------------------------------------------------------
-- The completion itself is the existing hr_internship_complete (status COMPLETED, reminders stop, the completion e-mail). This adds the rule that
-- the completion date must be reached (an earlier end stays the existing Mark Completed) and stamps who confirmed, when, and the days overdue.
-- The joining date, the completion date and the e-mail history are not changed.
create or replace function public.hr_internship_confirm(p_employee_key text, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_key text := btrim(coalesce(p_employee_key, ''));
  v_today date := private.hr_today();
  v_overdue integer;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  perform private.require_intern_manager();
  c := private.in_latest(v_key);
  if c.id is null then
    raise exception 'NOT_FOUND: Internship not found.' using errcode = 'P0001';
  end if;
  -- the row lock makes a double click (or two HR members at once) confirm once; the second sees it completed
  select * into c from public.hr_probation_cycles where id = c.id for update;
  if c.status in ('COMPLETED', 'CONVERTED', 'NOT_CONTINUED') then
    raise exception 'CONFLICT: This internship is already completed.' using errcode = 'P0001';
  end if;
  if c.status not in ('PENDING', 'ON_HOLD') then
    raise exception 'CONFLICT: There is no active internship to confirm.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.hr_mail_employees() m where m.employee_key = c.employee_key and m.is_active and m.hr_status = 'Intern') then
    raise exception 'CONFLICT: % is not an intern.', c.employee_name using errcode = 'P0001';
  end if;
  if c.dates_set_at is null then
    raise exception 'CONFLICT: Confirm the internship dates before confirming its completion.' using errcode = 'P0001';
  end if;
  if c.probation_end > v_today then
    raise exception 'CONFLICT: The internship completes on %. It can be confirmed from that day (use Complete early to end it sooner).',
      to_char(c.probation_end, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  v_overdue := v_today - c.probation_end;

  perform public.hr_internship_complete(v_key, coalesce(v_notes, 'Internship completion confirmed by HR.'));
  update public.hr_probation_cycles
     set completion_confirmed_at = now(), completion_confirmed_by = auth.uid(), overdue_days_at_completion = v_overdue, updated_at = now()
   where id = c.id returning * into c;
  perform private.in_log(c.id, c.employee_key, 'CONFIRMED', jsonb_build_object('joiningDate', c.joining_date, 'completionDate', c.probation_end,
                                                                               'completedOn', c.completed_on, 'daysOverdue', v_overdue, 'notes', v_notes));
  perform private.write_audit('INTERNSHIP_CONFIRMED', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'completionDate', c.probation_end, 'daysOverdue', v_overdue));
  return private.in_row(c.employee_key);
end $$;
revoke all on function public.hr_internship_confirm(text, text) from public, anon;
grant execute on function public.hr_internship_confirm(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Send a failed internship e-mail again (the same queued rows, so nothing is duplicated)
-- ---------------------------------------------------------------------------
create or replace function public.hr_internship_email_retry(p_employee_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_n integer;
begin
  perform private.require_intern_manager();
  c := private.in_latest(btrim(coalesce(p_employee_key, '')));
  if c.id is null then
    raise exception 'NOT_FOUND: Internship not found.' using errcode = 'P0001';
  end if;
  update public.hr_email_events
     set status = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = null, locked_until = null, updated_at = now()
   where cycle_id = c.id and kind like 'INTERNSHIP\_%' and status = 'FAILED';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'CONFLICT: There is no failed e-mail to send again.' using errcode = 'P0001';
  end if;
  perform private.in_log(c.id, c.employee_key, 'EMAIL_RETRIED', jsonb_build_object('emails', v_n));
  return private.in_row(c.employee_key);
end $$;
revoke all on function public.hr_internship_email_retry(text) from public, anon;
grant execute on function public.hr_internship_email_retry(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The planner: the definition of 20270320000100, with the due-soon e-mail also on the completion day itself
-- ---------------------------------------------------------------------------
create or replace function public.hr_internship_schedule_emails(p_today date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_today, private.hr_today());
  c public.hr_probation_cycles;
  v_due_soon integer := 0;
  v_overdue integer := 0;
  v_skipped integer;
begin
  -- queued ones that no longer apply: the internship ended, or its due date changed
  update public.hr_email_events ev
     set status = 'SKIPPED', last_error = 'Superseded: the internship ended or its due date changed.', locked_until = null, updated_at = now()
    from public.hr_probation_cycles pc
   where pc.id = ev.cycle_id and ev.kind in ('INTERNSHIP_DUE_SOON', 'INTERNSHIP_OVERDUE') and ev.status in ('PENDING', 'RETRY', 'DRY_RUN')
     and (pc.status not in ('PENDING', 'ON_HOLD') or ev.payload ->> 'probationEndDate' is distinct from pc.probation_end::text);
  get diagnostics v_skipped = row_count;

  for c in select * from public.hr_probation_cycles pc
            where pc.cycle_type = 'INTERNSHIP' and pc.status in ('PENDING', 'ON_HOLD') and pc.dates_set_at is not null and pc.withdrawn_at is null
              and exists (select 1 from private.hr_mail_employees() m where m.employee_key = pc.employee_key and m.is_active) loop
    if v_today >= c.probation_end - 7 and v_today <= c.probation_end and c.joining_date <= v_today then
      v_due_soon := v_due_soon + private.in_mail(c, 'INTERNSHIP_DUE_SOON', c.probation_end::text, false, jsonb_build_object('daysLeft', c.probation_end - v_today));
    elsif v_today > c.probation_end then
      v_overdue := v_overdue + private.in_mail(c, 'INTERNSHIP_OVERDUE', c.probation_end::text, false, jsonb_build_object('daysOverdue', v_today - c.probation_end));
    end if;
  end loop;
  return jsonb_build_object('day', v_today, 'dueSoon', v_due_soon, 'overdue', v_overdue, 'skipped', v_skipped);
end $$;
revoke all on function public.hr_internship_schedule_emails(date) from public, anon, authenticated;
grant execute on function public.hr_internship_schedule_emails(date) to service_role;

notify pgrst, 'reload schema';

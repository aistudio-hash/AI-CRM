-- =============================================================================
-- HR: Intern Management for the named HR members only (docs/HR_INTERN_MANAGEMENT.md). Run after 20270319000100. Safe to run twice; no temp tables;
-- nothing is deleted; no column changes meaning.
--
-- Reuses what exists:
--  * the employment type is the HR record's status (public.hr_employees.status: 'Intern' or an employee status), read through
--    private.hr_mail_employees(); no second employee record is made (an HR record is added only for an account that has none, as the Staff screen does);
--  * an internship is the existing review cycle (public.hr_probation_cycles, cycle_type INTERNSHIP, 20270312000500): the same record the
--    Internship Reviews page, the Department Head / CEO evaluations and the reminders already use. Extensions go through private.rv_extend (the
--    history stays in hr_review_extensions), completion through private.rv_internship_outcome;
--  * e-mails go through the existing queue (public.hr_email_events: one row per unique key, retries, dry-run / test mode) and the existing
--    dispatcher and provider (Resend), never from the browser.
-- Adds:
--  1. public.hr_intern_managers: the HR members who may manage internships (the migration names Payal Chinchghare; the Super Admin edits the list).
--     Every new function checks private.is_intern_manager(); everybody else (other HR members included) is refused.
--  2. On the internship cycle: whether HR confirmed the dates (dates_set_at / _by), whether the due date was set by hand (due_date_manual), HR's
--     review status and notes, when the person was changed back to Employee (withdrawn_at), and pre_intern_end (an untouched confirmation cycle
--     of the same start date that became the internship, so changing back restores it). public.hr_internship_log keeps every action.
--  3. Five e-mail kinds to the intern (and, for the dates / extension / completion, to the HR recipients of private.hr_notify_recipients()):
--     INTERNSHIP_ASSIGNED, INTERNSHIP_DUE_SOON (7 days before), INTERNSHIP_OVERDUE (once per due date), INTERNSHIP_EXTENDED, INTERNSHIP_COMPLETED.
--     HR's own due / overdue reminders stay the existing T-10 / T-4 review reminders and the weekly overdue reminder, so HR gets no second copy.
--     public.hr_internship_schedule_emails (the server's scheduler calls it after hr_schedule_emails) plans the due-soon and overdue e-mails;
--     the keys contain the due date, so an extension plans new ones and the obsolete queued ones are skipped.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who may manage internships
-- ---------------------------------------------------------------------------
create table if not exists public.hr_intern_managers (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  added_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.hr_intern_managers enable row level security;
revoke all on public.hr_intern_managers from public, anon, authenticated;

-- an active HR member (not an HR Recruiter) on the list; the Super Admin is not on it unless added (she manages the list)
create or replace function private.is_intern_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.hr_intern_managers m
      join public.profiles p on p.id = m.profile_id
      join public.departments d on d.id = p.department_id
     where m.profile_id = auth.uid() and p.status = 'ACTIVE' and d.slug = 'hr' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')
$$;
revoke all on function private.is_intern_manager() from public, anon, authenticated;

create or replace function private.require_intern_manager()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_intern_manager() then
    raise exception 'FORBIDDEN: Intern management is available only to the HR members named for it.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_intern_manager() from public, anon, authenticated;

-- Payal Chinchghare (HR), found by her name among the active HR members; only when exactly one matches, so nobody else is ever added by mistake
do $$
declare
  v_ids uuid[];
begin
  select array_agg(p.id) into v_ids
    from public.profiles p join public.departments d on d.id = p.department_id
   where d.slug = 'hr' and p.status = 'ACTIVE'
     and lower(regexp_replace(btrim(coalesce(p.full_name, '')), '\s+', ' ', 'g')) = 'payal chinchghare';
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    insert into public.hr_intern_managers (profile_id) values (v_ids[1]) on conflict (profile_id) do nothing;
  else
    raise notice 'Intern management: % active HR member(s) named Payal Chinchghare; nobody was added. The Super Admin adds her with hr_intern_manager_set.',
      coalesce(array_length(v_ids, 1), 0);
  end if;
end $$;

create or replace function public.hr_intern_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('allowed', private.is_intern_manager())
$$;
revoke all on function public.hr_intern_access() from public, anon;
grant execute on function public.hr_intern_access() to authenticated;

-- the Super Admin: who is on the list, and add / remove an HR member
create or replace function public.hr_intern_managers_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_super_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('profileId', p.id, 'name', p.full_name, 'email', p.email, 'active', p.status = 'ACTIVE',
                                                       'addedAt', m.created_at) order by p.full_name)
                     from public.hr_intern_managers m join public.profiles p on p.id = m.profile_id), '[]'::jsonb);
end $$;
revoke all on function public.hr_intern_managers_list() from public, anon;
grant execute on function public.hr_intern_managers_list() to authenticated;

create or replace function public.hr_intern_manager_set(p_profile uuid, p_allowed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_super_admin();
  if p_allowed then
    if not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                    where p.id = p_profile and p.status = 'ACTIVE' and d.slug = 'hr' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER') then
      raise exception 'VALIDATION_ERROR: Choose an active HR member (not an HR Recruiter).' using errcode = 'P0001';
    end if;
    insert into public.hr_intern_managers (profile_id, added_by) values (p_profile, auth.uid()) on conflict (profile_id) do nothing;
  else
    delete from public.hr_intern_managers where profile_id = p_profile;
  end if;
  perform private.write_audit(case when p_allowed then 'INTERN_MANAGER_ADDED' else 'INTERN_MANAGER_REMOVED' end, 'profile', p_profile, null, null, '{}'::jsonb);
  return public.hr_intern_managers_list();
end $$;
revoke all on function public.hr_intern_manager_set(uuid, boolean) from public, anon;
grant execute on function public.hr_intern_manager_set(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The internship record: new columns on the existing cycle, and the action log
-- ---------------------------------------------------------------------------
alter table public.hr_probation_cycles
  add column if not exists dates_set_at timestamptz,
  add column if not exists dates_set_by uuid references public.profiles (id) on delete set null,
  add column if not exists due_date_manual boolean not null default false,
  add column if not exists intern_review_status text not null default 'PENDING',
  add column if not exists intern_review_notes text,
  add column if not exists withdrawn_at timestamptz,
  add column if not exists pre_intern_end date;
alter table public.hr_probation_cycles drop constraint if exists hr_probation_cycles_intern_review_status_check;
alter table public.hr_probation_cycles add constraint hr_probation_cycles_intern_review_status_check
  check (intern_review_status in ('PENDING', 'REVIEWED', 'COMPLETED'));
alter table public.hr_probation_cycles drop constraint if exists hr_probation_cycles_intern_review_notes_check;
alter table public.hr_probation_cycles add constraint hr_probation_cycles_intern_review_notes_check
  check (intern_review_notes is null or length(intern_review_notes) <= 4000);

create table if not exists public.hr_internship_log (
  id bigint generated always as identity primary key,
  cycle_id uuid references public.hr_probation_cycles (id) on delete set null,
  employee_key text not null,
  action text not null check (action in ('MARKED_INTERN', 'MARKED_EMPLOYEE', 'DATES_SET', 'EXTENDED', 'REVIEWED', 'COMPLETED')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192),
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists hr_internship_log_cycle_idx on public.hr_internship_log (cycle_id, created_at);
create index if not exists hr_internship_log_employee_idx on public.hr_internship_log (employee_key, created_at);
alter table public.hr_internship_log enable row level security;
revoke all on public.hr_internship_log from public, anon, authenticated;

-- the e-mail queue learns the five internship kinds (the list of 20270312000100 / 20270312000300, plus these)
alter table public.hr_email_events drop constraint if exists hr_email_events_kind_check;
alter table public.hr_email_events add constraint hr_email_events_kind_check
  check (kind in ('BIRTHDAY', 'ANNIVERSARY', 'PROBATION_REMINDER_EMPLOYEE', 'PROBATION_REMINDER_HR', 'PROBATION_OVERDUE_HR',
                  'CONFIRMATION_EMPLOYEE', 'CONFIRMATION_HR', 'REVIEW_FIRST', 'REVIEW_SECOND', 'PERFORMANCE_REVIEW_MEETING',
                  'INTERNSHIP_ASSIGNED', 'INTERNSHIP_DUE_SOON', 'INTERNSHIP_OVERDUE', 'INTERNSHIP_EXTENDED', 'INTERNSHIP_COMPLETED'));
create index if not exists hr_email_events_cycle_idx on public.hr_email_events (cycle_id, created_at) where cycle_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
-- The internship status from the dates (India calendar) and the cycle's own status
create or replace function private.in_status(p_cycle_status text, p_joining date, p_due date, p_today date)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_cycle_status is null then 'NOT_SET'
    when p_cycle_status in ('COMPLETED', 'CONVERTED', 'NOT_CONTINUED') then 'COMPLETED'
    when p_cycle_status = 'DISMISSED' then 'WITHDRAWN'
    when p_joining > p_today then 'UPCOMING'
    when p_today < p_due then 'ONGOING'
    when p_today = p_due then 'DUE'
    else 'OVERDUE' end
$$;
revoke all on function private.in_status(text, date, date, date) from public, anon, authenticated;

-- the latest internship cycle of a person
create or replace function private.in_latest(p_key text)
returns public.hr_probation_cycles language sql stable security definer set search_path = '' as $$
  select c.* from public.hr_probation_cycles c where c.employee_key = p_key and c.cycle_type = 'INTERNSHIP'
   order by c.created_at desc, c.id limit 1
$$;
revoke all on function private.in_latest(text) from public, anon, authenticated;

-- one list row (the person and their latest internship): what the screens show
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
           'daysOverdue', case when c.status in ('PENDING', 'ON_HOLD') and c.probation_end < p_today then p_today - c.probation_end end),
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

create or replace function private.in_row(p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select r.row_json from private.in_rows(private.hr_today()) r where r.employee_key = p_key
$$;
revoke all on function private.in_row(text) from public, anon, authenticated;

create or replace function private.in_log(p_cycle uuid, p_key text, p_action text, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.hr_internship_log (cycle_id, employee_key, action, details, actor_id) values (p_cycle, p_key, p_action, coalesce(p_details, '{}'::jsonb), auth.uid())
$$;
revoke all on function private.in_log(uuid, text, text, jsonb) from public, anon, authenticated;

-- Queue one internship e-mail: to the intern, and to the HR recipients when p_hr. The key holds the occasion (p_occasion: the dates), so the
-- same occasion is never queued twice, whoever presses what and however often the page is opened.
create or replace function private.in_mail(c public.hr_probation_cycles, p_kind text, p_occasion text, p_hr boolean, p_extra jsonb default '{}'::jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_contact public.profiles;
  v_payload jsonb;
  v_n integer := 0;
  v_today date := private.hr_today();
begin
  -- the HR contact: the person acting now, else the HR member who set the dates
  select * into v_contact from public.profiles where id = coalesce(auth.uid(), c.dates_set_by);
  v_payload := jsonb_build_object('employeeName', c.employee_name, 'employeeCode', c.employee_code, 'department', coalesce(c.department_name, ''),
                                  'joiningDate', c.joining_date, 'probationEndDate', c.probation_end, 'cycleType', 'INTERNSHIP',
                                  'durationDays', c.probation_end - c.joining_date,
                                  'hrName', coalesce(v_contact.full_name, 'HR Team'), 'hrEmail', coalesce(v_contact.email, ''))
               || coalesce(p_extra, '{}'::jsonb);
  if private.hr_enqueue(p_kind || ':' || c.id || ':' || p_occasion || ':INTERN', p_kind, c.employee_key, c.profile_id, c.id, c.employee_email, c.employee_name,
                        v_payload || jsonb_build_object('recipientRole', 'INTERN'), v_today, now()) then
    v_n := v_n + 1;
  end if;
  if p_hr then
    for r in select * from private.hr_notify_recipients() n where n.email is distinct from lower(btrim(coalesce(c.employee_email, ''))) loop
      if private.hr_enqueue(p_kind || ':' || c.id || ':' || p_occasion || ':' || r.email, p_kind, c.employee_key, c.profile_id, c.id, r.email, r.name,
                            v_payload || jsonb_build_object('recipientRole', 'HR', 'recipientName', r.name), v_today, now()) then
        v_n := v_n + 1;
      end if;
    end loop;
  end if;
  return v_n;
end $$;
revoke all on function private.in_mail(public.hr_probation_cycles, text, text, boolean, jsonb) from public, anon, authenticated;

-- queued reminders of a cycle that no longer apply (dates changed, completed, changed to Employee)
create or replace function private.in_skip_reminders(p_cycle uuid, p_reason text)
returns void language sql security definer set search_path = '' as $$
  update public.hr_email_events
     set status = 'SKIPPED', last_error = left(p_reason, 500), locked_until = null, updated_at = now()
   where cycle_id = p_cycle and status in ('PENDING', 'RETRY', 'DRY_RUN')
     and kind in ('REVIEW_FIRST', 'REVIEW_SECOND', 'PROBATION_OVERDUE_HR', 'INTERNSHIP_DUE_SOON', 'INTERNSHIP_OVERDUE')
$$;
revoke all on function private.in_skip_reminders(uuid, text) from public, anon, authenticated;

-- The person's joining date where the HR records keep it (the Add-Member details, else the HR record), so every HR screen shows the same date
-- and the daily planner never closes the internship as "joining date changed".
create or replace function private.in_save_joining(p_key text, p_date date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m record;
begin
  select * into m from private.hr_mail_employees() e where e.employee_key = p_key;
  if m.profile_id is not null then
    insert into public.employee_personal_details (profile_id, joining_date) values (m.profile_id, p_date)
    on conflict (profile_id) do update set joining_date = excluded.joining_date, updated_at = now();
  end if;
  if m.hr_record_id is not null then
    update public.hr_employees set joining_date = to_char(p_date, 'YYYY-MM-DD'), updated_at = now() where id = m.hr_record_id;
  end if;
end $$;
revoke all on function private.in_save_joining(text, date) from public, anon, authenticated;

-- An untouched confirmation cycle (round 1, pending, no report submitted, nothing decided) of the same start date can become the internship
create or replace function private.in_convertible(x public.hr_probation_cycles)
returns boolean language sql stable security definer set search_path = '' as $$
  select x.cycle_type = 'PROBATION' and x.status = 'PENDING' and x.review_round = 1
     and not exists (select 1 from public.hr_review_evaluations e where e.cycle_id = x.id and e.status = 'SUBMITTED')
     and not exists (select 1 from public.hr_review_decisions d where d.cycle_id = x.id)
$$;
revoke all on function private.in_convertible(public.hr_probation_cycles) from public, anon, authenticated;

-- Open (or reuse) the internship cycle of an intern from p_joining to p_due. Returns the cycle. Refuses a start date another review already uses.
create or replace function private.in_open(p_key text, p_joining date, p_due date)
returns public.hr_probation_cycles language plpgsql security definer set search_path = '' as $$
declare
  m record;
  x public.hr_probation_cycles;
  v_months integer := greatest(1, least(24, ((extract(year from age(p_due, p_joining)) * 12 + extract(month from age(p_due, p_joining)))::int)));
begin
  select * into m from private.hr_mail_employees() e where e.employee_key = p_key;
  select * into x from public.hr_probation_cycles where employee_key = p_key and joining_date = p_joining for update;
  if x.id is not null then
    if x.cycle_type = 'INTERNSHIP' and x.status = 'DISMISSED' then
      update public.hr_probation_cycles
         set status = 'PENDING', withdrawn_at = null, decision_note = null, probation_end = p_due, original_end = p_due, period_months = v_months,
             employment_type = 'Intern', updated_at = now()
       where id = x.id returning * into x;
      return x;
    elsif private.in_convertible(x) then
      update public.hr_probation_cycles
         set cycle_type = 'INTERNSHIP', pre_intern_end = x.probation_end, probation_end = p_due, original_end = p_due, period_months = v_months,
             employment_type = 'Intern', updated_at = now()
       where id = x.id returning * into x;
      return x;
    elsif x.cycle_type = 'INTERNSHIP' and x.status in ('PENDING', 'ON_HOLD') then
      return x;
    end if;
    raise exception 'CONFLICT: A review of this person already starts on % (%). Choose another internship joining date.',
      to_char(p_joining, 'DD Mon YYYY'), lower(replace(x.status, '_', ' ')) using errcode = 'P0001';
  end if;
  insert into public.hr_probation_cycles (employee_key, profile_id, hr_record_id, employee_name, employee_email, employee_code, department_id,
                                          department_name, joining_date, probation_end, original_end, period_months, cycle_type, employment_type, designation)
  values (m.employee_key, m.profile_id, m.hr_record_id, m.full_name, m.email, m.employee_code, m.department_id, m.department_name,
          p_joining, p_due, p_due, v_months, 'INTERNSHIP', 'Intern',
          (select nullif(p."position", '') from public.profiles p where p.id = m.profile_id))
  returning * into x;
  return x;
end $$;
revoke all on function private.in_open(text, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Intern / Employee
-- ---------------------------------------------------------------------------
-- p_type INTERN | EMPLOYEE. Only the HR record's status changes (and the internship cycle); the account, login, department, team, reporting line
-- and permissions are not touched.
create or replace function public.hr_intern_set_type(p_employee_key text, p_type text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m record;
  h public.hr_employees;
  c public.hr_probation_cycles;
  v_rec text;
  v_slug text;
  v_prev text;
  v_back text;
  v_months integer;
begin
  perform private.require_intern_manager();
  if p_type not in ('INTERN', 'EMPLOYEE') then
    raise exception 'VALIDATION_ERROR: Choose Intern or Employee.' using errcode = 'P0001';
  end if;
  select * into m from private.hr_mail_employees() e where e.employee_key = btrim(coalesce(p_employee_key, ''));
  if m.employee_key is null then
    raise exception 'NOT_FOUND: Team member not found.' using errcode = 'P0001';
  end if;
  if not m.is_active then
    raise exception 'CONFLICT: % is not an active team member, so the employment type cannot change.', m.full_name using errcode = 'P0001';
  end if;
  if m.profile_id = auth.uid() then
    raise exception 'FORBIDDEN: You cannot change your own employment type.' using errcode = '42501';
  end if;

  -- the HR record that holds the type: the existing one; an account without one gets it now (the same id the Staff screen uses)
  v_rec := m.hr_record_id;
  if v_rec is null then
    select d.slug into v_slug from public.departments d where d.id = m.department_id;
    v_rec := 'EMP-' || upper(left(m.profile_id::text, 8));
    insert into public.hr_employees (id, name, email, designation, department_id, status, joining_date, profile_id)
    select v_rec, m.full_name, nullif(m.email, ''), nullif(p."position", ''), v_slug, 'Full-Time', to_char(m.joining_date, 'YYYY-MM-DD'), m.profile_id
      from public.profiles p where p.id = m.profile_id
    on conflict (id) do update set profile_id = coalesce(public.hr_employees.profile_id, excluded.profile_id), updated_at = now();
  end if;
  select * into h from public.hr_employees where id = v_rec for update;
  v_prev := coalesce(h.status, 'Full-Time');
  if v_prev = 'Left' then
    raise exception 'CONFLICT: % has left the company.', m.full_name using errcode = 'P0001';
  end if;
  c := private.in_latest(m.employee_key);

  if p_type = 'INTERN' then
    if v_prev <> 'Intern' then
      update public.hr_employees
         set status = 'Intern', data = coalesce(data, '{}'::jsonb) || jsonb_build_object('statusBeforeIntern', v_prev), updated_at = now()
       where id = v_rec;
    end if;
    -- the internship record: reopen the one this person had, else open one from the recorded joining date (3 months by default; HR confirms the dates)
    if c.id is not null and c.status = 'DISMISSED' and c.withdrawn_at is not null then
      update public.hr_probation_cycles set status = 'PENDING', withdrawn_at = null, decision_note = null, employment_type = 'Intern', updated_at = now()
       where id = c.id returning * into c;
    elsif (c.id is null or c.status not in ('PENDING', 'ON_HOLD')) and m.joining_date is not null then
      v_months := private.rv_internship_months(v_rec);
      begin
        c := private.in_open(m.employee_key, m.joining_date, (m.joining_date + make_interval(months => v_months))::date);
      exception when sqlstate 'P0001' then
        c := null;   -- another review uses that start date: HR sets the internship dates
      end;
    end if;
    perform private.in_log(c.id, m.employee_key, 'MARKED_INTERN', jsonb_build_object('from', v_prev));
  else
    if v_prev = 'Intern' then
      v_back := case when h.data ->> 'statusBeforeIntern' in ('Full-Time', 'Training / Probation') then h.data ->> 'statusBeforeIntern' else 'Full-Time' end;
      update public.hr_employees set status = v_back, data = coalesce(data, '{}'::jsonb) - 'statusBeforeIntern', updated_at = now() where id = v_rec;
      if c.id is not null and c.status in ('PENDING', 'ON_HOLD') then
        perform private.in_skip_reminders(c.id, 'Changed to Employee by HR.');
        if c.pre_intern_end is not null and c.dates_set_at is null
           and not exists (select 1 from public.hr_review_decisions d where d.cycle_id = c.id) then
          -- it was the person's confirmation cycle: it is a confirmation cycle again, with its own dates
          update public.hr_probation_cycles
             set cycle_type = 'PROBATION', probation_end = pre_intern_end, original_end = pre_intern_end, period_months = 6, pre_intern_end = null,
                 employment_type = v_back, updated_at = now()
           where id = c.id returning * into c;
        else
          -- the internship stays on record (dates, notes, history); it is no longer active
          update public.hr_probation_cycles
             set status = 'DISMISSED', withdrawn_at = now(), decision_note = 'Changed to Employee by HR.', updated_at = now()
           where id = c.id returning * into c;
        end if;
      end if;
      perform private.in_log(c.id, m.employee_key, 'MARKED_EMPLOYEE', jsonb_build_object('to', v_back));
    end if;
  end if;
  perform private.write_audit('INTERN_TYPE_SET', 'hr_employee', null, m.department_id, null,
    jsonb_build_object('employeeKey', m.employee_key, 'employee', m.full_name, 'from', v_prev, 'type', p_type));
  return jsonb_build_object('employeeKey', m.employee_key, 'employmentType', p_type,
                            'hrStatus', (select x.status from public.hr_employees x where x.id = v_rec), 'internship', private.in_row(m.employee_key));
end $$;
revoke all on function public.hr_intern_set_type(text, text) from public, anon;
grant execute on function public.hr_intern_set_type(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. The list, one internship, the dates, an extension, the review, completion
-- ---------------------------------------------------------------------------
-- Filters (all optional): departmentId, internshipStatus (NOT_SET | UPCOMING | ONGOING | DUE | OVERDUE | COMPLETED | WITHDRAWN), reviewStatus
-- (PENDING | REVIEWED | COMPLETED), joiningFrom / joiningTo, dueFrom / dueTo, q (name). People changed back to Employee (WITHDRAWN) are left out
-- unless asked for.
create or replace function public.hr_internships_list(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_dept uuid := case when f ->> 'departmentId' ~ '^[0-9a-f-]{36}$' then (f ->> 'departmentId')::uuid end;
  v_is text := nullif(f ->> 'internshipStatus', '');
  v_rs text := nullif(f ->> 'reviewStatus', '');
  v_q text := lower(nullif(btrim(coalesce(f ->> 'q', '')), ''));
  v_jf date := case when f ->> 'joiningFrom' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'joiningFrom')::date end;
  v_jt date := case when f ->> 'joiningTo' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'joiningTo')::date end;
  v_df date := case when f ->> 'dueFrom' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'dueFrom')::date end;
  v_dt date := case when f ->> 'dueTo' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'dueTo')::date end;
  v_today date := private.hr_today();
begin
  perform private.require_intern_manager();
  return jsonb_build_object(
    'today', v_today,
    'rows', coalesce((
      select jsonb_agg(r.row_json order by case r.internship_status when 'OVERDUE' then 0 when 'DUE' then 1 when 'NOT_SET' then 2 when 'ONGOING' then 3
                                                                   when 'UPCOMING' then 4 when 'COMPLETED' then 5 else 6 end, r.due nulls last, r.name)
        from private.in_rows(v_today) r
       where (v_dept is null or r.department_id = v_dept)
         and (v_is is null or r.internship_status = v_is) and (v_is is not null or r.internship_status <> 'WITHDRAWN')
         and (v_rs is null or r.review_status = v_rs)
         and (v_q is null or lower(r.name) like '%' || v_q || '%')
         and (v_jf is null or r.joining >= v_jf) and (v_jt is null or r.joining <= v_jt)
         and (v_df is null or r.due >= v_df) and (v_dt is null or r.due <= v_dt)), '[]'::jsonb),
    'counts', (select coalesce(jsonb_object_agg(s.internship_status, s.n), '{}'::jsonb)
                 from (select r.internship_status, count(*) n from private.in_rows(v_today) r
                        where v_dept is null or r.department_id = v_dept group by 1) s),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d), '[]'::jsonb));
end $$;
revoke all on function public.hr_internships_list(jsonb) from public, anon;
grant execute on function public.hr_internships_list(jsonb) to authenticated;

create or replace function public.hr_internship_detail(p_employee_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_row jsonb;
  c public.hr_probation_cycles;
begin
  perform private.require_intern_manager();
  v_row := private.in_row(btrim(coalesce(p_employee_key, '')));
  if v_row is null then
    raise exception 'NOT_FOUND: Internship not found.' using errcode = 'P0001';
  end if;
  c := private.in_latest(p_employee_key);
  return v_row || jsonb_build_object(
    'suggestedDueDate', case when (v_row ->> 'joiningDate') is not null
                             then ((v_row ->> 'joiningDate')::date + make_interval(months => private.rv_internship_months(c.hr_record_id)))::date end,
    'defaultMonths', private.rv_internship_months(c.hr_record_id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'details', l.details, 'at', l.created_at,
                                                             'by', (select p.full_name from public.profiles p where p.id = l.actor_id)) order by l.created_at desc, l.id desc)
                           from public.hr_internship_log l where l.employee_key = p_employee_key), '[]'::jsonb),
    'extensions', coalesce((select jsonb_agg(jsonb_build_object('oldDueDate', x.old_end, 'newDueDate', x.new_end, 'reason', x.reason, 'at', x.created_at,
                                                                'by', (select p.full_name from public.profiles p where p.id = x.decided_by)) order by x.created_at desc)
                              from public.hr_review_extensions x where x.cycle_id = c.id), '[]'::jsonb),
    'emails', coalesce((select jsonb_agg(jsonb_build_object('kind', ev.kind, 'to', ev.recipient_email, 'status', ev.status, 'queuedAt', ev.created_at,
                                                            'sentAt', ev.sent_at, 'error', ev.last_error) order by ev.created_at desc)
                          from public.hr_email_events ev where ev.cycle_id = c.id and ev.kind like 'INTERNSHIP_%'), '[]'::jsonb));
end $$;
revoke all on function public.hr_internship_detail(text) from public, anon;
grant execute on function public.hr_internship_detail(text) to authenticated;

-- Set (or correct) the internship dates. p_due null: the default length (3 months, or the person's own), unless HR set the due date by hand before.
-- A later due date for an internship that has started is an extension (history kept, reminders recalculated); use hr_internship_extend to give a reason.
create or replace function public.hr_internship_set_dates(p_employee_key text, p_joining date, p_due date default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m record;
  c public.hr_probation_cycles;
  v_today date := private.hr_today();
  v_default date;
  v_due date;
  v_manual boolean;
  v_extend boolean := false;
  v_old_join date;
  v_old_due date;
  v_months integer;
begin
  perform private.require_intern_manager();
  select * into m from private.hr_mail_employees() e where e.employee_key = btrim(coalesce(p_employee_key, ''));
  if m.employee_key is null then
    raise exception 'NOT_FOUND: Team member not found.' using errcode = 'P0001';
  end if;
  if not (coalesce(m.is_active, false) and coalesce(m.hr_status, '') = 'Intern') then
    raise exception 'CONFLICT: % is not an intern. Choose Intern first.', m.full_name using errcode = 'P0001';
  end if;
  if p_joining is null then
    raise exception 'VALIDATION_ERROR: Choose the internship joining date.' using errcode = 'P0001';
  end if;
  if p_joining < v_today - 730 or p_joining > v_today + 365 then
    raise exception 'VALIDATION_ERROR: The joining date must be within the last two years or the next year.' using errcode = 'P0001';
  end if;
  v_months := private.rv_internship_months(m.hr_record_id);
  v_default := (p_joining + make_interval(months => v_months))::date;
  c := private.in_latest(m.employee_key);
  if c.id is not null and c.status not in ('PENDING', 'ON_HOLD') then
    c := null;   -- a finished internship stays as it is; these dates are a new one
  end if;
  v_due := coalesce(p_due, case when c.id is not null and c.due_date_manual and c.probation_end >= p_joining then c.probation_end end, v_default);
  if v_due < p_joining then
    raise exception 'VALIDATION_ERROR: The due date cannot be earlier than the joining date.' using errcode = 'P0001';
  end if;
  if v_due > p_joining + interval '24 months' then
    raise exception 'VALIDATION_ERROR: The due date must be within two years of the joining date.' using errcode = 'P0001';
  end if;
  v_manual := v_due <> v_default;

  if c.id is null then
    c := private.in_open(m.employee_key, p_joining, v_due);
  else
    v_old_join := c.joining_date;
    v_old_due := c.probation_end;
    select * into c from public.hr_probation_cycles where id = c.id for update;
    if p_joining <> c.joining_date and exists (select 1 from public.hr_probation_cycles x where x.employee_key = c.employee_key and x.joining_date = p_joining and x.id <> c.id) then
      raise exception 'CONFLICT: A review of this person already starts on %. Choose another joining date.', to_char(p_joining, 'DD Mon YYYY') using errcode = 'P0001';
    end if;
    -- an internship under way whose due date moves later: an extension (same record, next round, the old date kept in the history)
    v_extend := c.dates_set_at is not null and c.joining_date <= v_today and p_joining = c.joining_date and v_due > c.probation_end;
    if v_extend then
      perform private.in_skip_reminders(c.id, 'Superseded: the internship was extended.');
      c := private.rv_extend(c.id, v_due, coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Internship due date extended by HR.'), null);
    else
      if v_due <> c.probation_end or p_joining <> c.joining_date then
        perform private.in_skip_reminders(c.id, 'Superseded: the internship dates changed.');
      end if;
      update public.hr_probation_cycles
         set joining_date = p_joining, probation_end = v_due, original_end = case when review_round = 1 then v_due else original_end end,
             period_months = greatest(1, least(24, ((extract(year from age(v_due, p_joining)) * 12 + extract(month from age(v_due, p_joining)))::int))),
             updated_at = now()
       where id = c.id returning * into c;
    end if;
  end if;
  update public.hr_probation_cycles set dates_set_at = now(), dates_set_by = auth.uid(), due_date_manual = v_manual, updated_at = now()
   where id = c.id returning * into c;
  perform private.in_save_joining(m.employee_key, p_joining);

  if v_extend then
    insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, exceptional, decided_by)
    values (c.id, c.review_round - 1, 'EXTEND', left(coalesce(p_reason, 'Internship due date extended by HR.'), 4000),
            jsonb_build_object('newDate', v_due, 'source', 'intern_management'), false, auth.uid());
    perform private.in_log(c.id, m.employee_key, 'EXTENDED', jsonb_build_object('oldDueDate', v_old_due, 'newDueDate', v_due, 'reason', p_reason));
    perform private.in_mail(c, 'INTERNSHIP_EXTENDED', v_due::text, true, jsonb_build_object('previousDueDate', v_old_due, 'reason', left(coalesce(p_reason, ''), 500)));
  else
    perform private.in_log(c.id, m.employee_key, 'DATES_SET', jsonb_build_object('joiningDate', p_joining, 'dueDate', v_due, 'manualDueDate', v_manual,
                                                                                  'previousJoiningDate', v_old_join, 'previousDueDate', v_old_due));
    perform private.in_mail(c, 'INTERNSHIP_ASSIGNED', p_joining::text || ':' || v_due::text, true);
  end if;
  perform private.write_audit(case when v_extend then 'INTERNSHIP_EXTENDED' else 'INTERNSHIP_DATES_SET' end, 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'joiningDate', p_joining, 'dueDate', v_due));
  return private.in_row(m.employee_key);
end $$;
revoke all on function public.hr_internship_set_dates(text, date, date, text) from public, anon;
grant execute on function public.hr_internship_set_dates(text, date, date, text) to authenticated;

create or replace function public.hr_internship_extend(p_employee_key text, p_new_due date, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_old date;
begin
  perform private.require_intern_manager();
  c := private.in_latest(btrim(coalesce(p_employee_key, '')));
  if c.id is null or c.status not in ('PENDING', 'ON_HOLD') then
    raise exception 'CONFLICT: There is no active internship to extend.' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'VALIDATION_ERROR: Say why the internship is extended.' using errcode = 'P0001';
  end if;
  if c.dates_set_at is null then
    raise exception 'CONFLICT: Set the internship dates first.' using errcode = 'P0001';
  end if;
  v_old := c.probation_end;
  perform private.in_skip_reminders(c.id, 'Superseded: the internship was extended.');
  c := private.rv_extend(c.id, p_new_due, p_reason, null);   -- refuses a date that is not later (within 12 months)
  update public.hr_probation_cycles set due_date_manual = true, updated_at = now() where id = c.id returning * into c;
  insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, exceptional, decided_by)
  values (c.id, c.review_round - 1, 'EXTEND', left(btrim(p_reason), 4000), jsonb_build_object('newDate', p_new_due, 'source', 'intern_management'), false, auth.uid());
  perform private.in_log(c.id, c.employee_key, 'EXTENDED', jsonb_build_object('oldDueDate', v_old, 'newDueDate', p_new_due, 'reason', left(btrim(p_reason), 1000)));
  perform private.in_mail(c, 'INTERNSHIP_EXTENDED', p_new_due::text, true, jsonb_build_object('previousDueDate', v_old, 'reason', left(btrim(p_reason), 500)));
  perform private.write_audit('INTERNSHIP_EXTENDED', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'oldDueDate', v_old, 'newDueDate', p_new_due));
  return private.in_row(c.employee_key);
end $$;
revoke all on function public.hr_internship_extend(text, date, text) from public, anon;
grant execute on function public.hr_internship_extend(text, date, text) to authenticated;

-- HR's review: the status (Pending / Reviewed) and the notes; every save is kept in the history
create or replace function public.hr_internship_review(p_employee_key text, p_status text, p_notes text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  perform private.require_intern_manager();
  if p_status not in ('PENDING', 'REVIEWED') then
    raise exception 'VALIDATION_ERROR: Choose Pending or Reviewed.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_notes, '')) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep the review notes under 4000 characters.' using errcode = 'P0001';
  end if;
  c := private.in_latest(btrim(coalesce(p_employee_key, '')));
  if c.id is null or c.status = 'DISMISSED' then
    raise exception 'CONFLICT: There is no internship to review. Set the internship dates first.' using errcode = 'P0001';
  end if;
  update public.hr_probation_cycles
     set intern_review_status = case when intern_review_status = 'COMPLETED' then 'COMPLETED' else p_status end,
         intern_review_notes = v_notes, updated_at = now()
   where id = c.id returning * into c;
  perform private.in_log(c.id, c.employee_key, 'REVIEWED', jsonb_build_object('reviewStatus', c.intern_review_status, 'notes', v_notes));
  return private.in_row(c.employee_key);
end $$;
revoke all on function public.hr_internship_review(text, text, text) from public, anon;
grant execute on function public.hr_internship_review(text, text, text) to authenticated;

-- Mark the internship completed: the existing COMPLETE outcome (the account and the person's records are not changed); reminders stop
create or replace function public.hr_internship_complete(p_employee_key text, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  perform private.require_intern_manager();
  if length(coalesce(v_notes, '')) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep the review notes under 4000 characters.' using errcode = 'P0001';
  end if;
  c := private.in_latest(btrim(coalesce(p_employee_key, '')));
  if c.id is null or c.status in ('DISMISSED') then
    raise exception 'CONFLICT: There is no active internship. Set the internship dates first.' using errcode = 'P0001';
  end if;
  if c.status in ('COMPLETED', 'CONVERTED', 'NOT_CONTINUED') then
    raise exception 'CONFLICT: This internship is already completed.' using errcode = 'P0001';
  end if;
  if c.dates_set_at is null then
    raise exception 'CONFLICT: Confirm the internship dates before completing it.' using errcode = 'P0001';
  end if;
  if c.joining_date > private.hr_today() then
    raise exception 'CONFLICT: The internship has not started yet.' using errcode = 'P0001';
  end if;
  select * into c from public.hr_probation_cycles where id = c.id for update;
  c := private.rv_internship_outcome(c.id, 'COMPLETE', '{}'::jsonb, coalesce(v_notes, 'Marked completed by HR.'), false);
  insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, exceptional, decided_by)
  values (c.id, c.review_round, 'COMPLETE', coalesce(v_notes, 'Marked completed by HR.'), jsonb_build_object('source', 'intern_management'), false, auth.uid());
  update public.hr_probation_cycles
     set intern_review_status = 'COMPLETED', intern_review_notes = coalesce(v_notes, intern_review_notes), updated_at = now()
   where id = c.id returning * into c;
  perform private.in_skip_reminders(c.id, 'The internship was completed.');
  perform private.in_log(c.id, c.employee_key, 'COMPLETED', jsonb_build_object('completedOn', c.completed_on, 'notes', v_notes));
  perform private.in_mail(c, 'INTERNSHIP_COMPLETED', c.completed_on::text, true);
  return private.in_row(c.employee_key);
end $$;
revoke all on function public.hr_internship_complete(text, text) from public, anon;
grant execute on function public.hr_internship_complete(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The scheduler: due soon (7 days before) and overdue, to the intern, once per due date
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
    if v_today >= c.probation_end - 7 and v_today < c.probation_end and c.joining_date <= v_today then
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

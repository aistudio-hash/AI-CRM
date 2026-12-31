-- =============================================================================
-- Employee Confirmations: everybody is on the page
--
-- 1. Missing names. A confirmation record is opened only for people who joined less than about seven months ago (private.rv_open_cycles), so every
--    longer-serving employee, and anybody without a joining date, was not on the page at all. public.hr_reviews_list now also returns them as
--    "withoutRecord", with the reason. No record is created for them, so nobody gets a reminder about a probation that ended long ago.
-- 2. HR's own row. private.rv_can_view hides a person's own review, so an HR member was missing from their own list while the Super Admin saw them.
--    The list now has the row, marked "self". rv_can_view is unchanged: opening, confirming and extending one's own confirmation stay refused.
-- 3. A decided confirmation no longer leaves the list after 180 days.
-- 4. A record the CRM closed by itself (account deactivated, joining date changed) opens again at the next daily check when the reason is gone.
--
-- Latest definitions before this: rv_open_cycles 20270312000500, hr_reviews_list 20270420000100. Safe to run twice; no table changes, nothing deleted.
-- The new screen works before this is run (it then shows what it showed before), and the old screen after it (it ignores the new fields).
-- =============================================================================

create or replace function private.rv_open_cycles(p_today date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e record;
  v_end date;
  v_months integer;
  v_rows integer;
  v_n integer := 0;
begin
  -- (20270716000100) a record the CRM closed by itself is open again when its reason is gone: the account was reactivated, or the joining date is back
  -- to what it was. The insert below never touches a closed record, so the person stayed "Closed" for good. What a person closed stays closed.
  update public.hr_probation_cycles pc
     set status = 'PENDING', decision_note = null, updated_at = now()
   where pc.status = 'DISMISSED' and pc.approved_by is null and pc.withdrawn_at is null
     and pc.decision_note in ('Closed automatically: the employee is no longer active.', 'Closed automatically: the joining date was changed.')
     and pc.probation_end >= p_today - 30
     and exists (select 1 from private.hr_mail_employees() m
                  where m.employee_key = pc.employee_key and m.is_active and m.joining_date = pc.joining_date
                    and (coalesce(m.hr_status, '') = 'Intern') = (pc.cycle_type = 'INTERNSHIP'))
     and not exists (select 1 from public.hr_probation_cycles o where o.employee_key = pc.employee_key and o.id <> pc.id and o.status not in ('DISMISSED'));
  get diagnostics v_n = row_count;

  for e in select * from private.hr_mail_employees() m
            where m.is_active and m.joining_date is not null and m.joining_date <= p_today and coalesce(m.hr_status, '') <> 'Intern' loop
    v_end := (e.joining_date + interval '6 months')::date;
    if coalesce(e.hr_status, '') = 'Training / Probation' or v_end >= p_today - 30 then
      insert into public.hr_probation_cycles (employee_key, profile_id, hr_record_id, employee_name, employee_email, employee_code,
                                              department_id, department_name, joining_date, probation_end, original_end, period_months, cycle_type,
                                              employment_type)
      values (e.employee_key, e.profile_id, e.hr_record_id, e.full_name, e.email, e.employee_code, e.department_id, e.department_name,
              e.joining_date, v_end, v_end, 6, 'PROBATION', coalesce(e.hr_status, 'Full-Time'))
      on conflict (employee_key, joining_date) do update
         set employee_name = excluded.employee_name, employee_email = excluded.employee_email, employee_code = excluded.employee_code,
             department_id = excluded.department_id, department_name = excluded.department_name, hr_record_id = excluded.hr_record_id, updated_at = now()
       where public.hr_probation_cycles.status = 'PENDING'
         and (public.hr_probation_cycles.employee_name, public.hr_probation_cycles.employee_email, public.hr_probation_cycles.employee_code,
              public.hr_probation_cycles.department_name) is distinct from (excluded.employee_name, excluded.employee_email, excluded.employee_code, excluded.department_name);
      get diagnostics v_rows = row_count;
      v_n := v_n + v_rows;
    end if;
  end loop;

  -- the interns: one internship cycle from the joining date (an intern's internship is always current, so no recency limit)
  for e in select * from private.hr_mail_employees() m
            where m.is_active and m.joining_date is not null and m.joining_date <= p_today and m.hr_status = 'Intern' loop
    v_months := private.rv_internship_months(e.hr_record_id);
    v_end := (e.joining_date + make_interval(months => v_months))::date;
    insert into public.hr_probation_cycles (employee_key, profile_id, hr_record_id, employee_name, employee_email, employee_code,
                                            department_id, department_name, joining_date, probation_end, original_end, period_months, cycle_type,
                                            employment_type)
    values (e.employee_key, e.profile_id, e.hr_record_id, e.full_name, e.email, e.employee_code, e.department_id, e.department_name,
            e.joining_date, v_end, v_end, v_months, 'INTERNSHIP', 'Intern')
    on conflict (employee_key, joining_date) do update
       set employee_name = excluded.employee_name, employee_email = excluded.employee_email, employee_code = excluded.employee_code,
           department_id = excluded.department_id, department_name = excluded.department_name, hr_record_id = excluded.hr_record_id, updated_at = now()
     where public.hr_probation_cycles.status = 'PENDING'
       and (public.hr_probation_cycles.employee_name, public.hr_probation_cycles.employee_email, public.hr_probation_cycles.employee_code,
            public.hr_probation_cycles.department_name) is distinct from (excluded.employee_name, excluded.employee_email, excluded.employee_code, excluded.department_name);
    get diagnostics v_rows = row_count;
    v_n := v_n + v_rows;
  end loop;
  return v_n;
end $$;
revoke all on function private.rv_open_cycles(date) from public, anon, authenticated;

create or replace function public.hr_reviews_list(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_today date := private.hr_today();
  v_type text := nullif(f ->> 'type', '');
  v_dept uuid := case when f ->> 'departmentId' ~* '^[0-9a-f-]{36}$' then (f ->> 'departmentId')::uuid end;
  v_q text := nullif(btrim(coalesce(f ->> 'employee', '')), '');
  v_from date := case when f ->> 'from' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'from')::date end;
  v_to date := case when f ->> 'to' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'to')::date end;
  v_status text := nullif(f ->> 'status', '');
  v_pending text := nullif(f ->> 'pendingRole', '');
  v_window text := nullif(f ->> 'window', '');
  v_rows jsonb;
  v_cards jsonb;
  v_hr boolean := private.is_hr_staff();
  v_scope uuid := private.department_hr_scope();
  v_without jsonb := '[]'::jsonb;
  v_without_n integer := 0;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if v_type is not null and v_type not in ('PROBATION', 'INTERNSHIP') then raise exception 'VALIDATION_ERROR: Unknown review type.' using errcode = 'P0001'; end if;
  with visible as (
    select c.*, private.rv_overall(c) as overall, private.rv_report_status(c, 'DH') as dh_s, private.rv_report_status(c, 'CEO') as ceo_s,
           exists (select 1 from public.hr_review_extensions x where x.cycle_id = c.id) as was_extended
      from public.hr_probation_cycles c
     where (private.rv_can_view(c)
            -- (20270716000100) HR sees their own confirmation in the list as well: the row only. Opening, confirming and extending it stay refused.
            or (c.cycle_type = 'PROBATION' and c.profile_id = auth.uid() and (v_hr or (v_scope is not null and c.department_id = v_scope))))
       and (c.status in ('PENDING', 'ON_HOLD', 'CONFIRMING') or c.updated_at > now() - interval '180 days'
            -- a decided confirmation stays in the list (it disappeared after 180 days)
            or (c.cycle_type = 'PROBATION' and c.status in ('APPROVED', 'NOT_CONFIRMED')))
  ),
  filtered as (
    select * from visible v
     where (v_type is null or v.cycle_type = v_type)
       and (v_dept is null or v.department_id = v_dept)
       and (v_q is null or v.employee_name ilike '%' || v_q || '%' or v.employee_code ilike '%' || v_q || '%')
       and (v_from is null or v.probation_end >= v_from) and (v_to is null or v.probation_end <= v_to)
       and (v_status is null or v.overall = v_status)
       and (v_pending is null
         or (v_pending in ('DH', 'CEO') and v.cycle_type = 'INTERNSHIP' and v.status = 'PENDING' and v.review_started_at is not null
             and (case v_pending when 'DH' then v.dh_s else v.ceo_s end) <> 'SUBMITTED')
         or (v_pending = 'HR' and v.overall in ('AWAITING_HR_DECISION', 'OVERDUE', 'ON_HOLD')))
       and (v_window is null
         or (v_window = 'UPCOMING' and v.status = 'PENDING' and v.probation_end >= v_today)
         or (v_window = 'DUE_10' and v.status = 'PENDING' and v.probation_end between v_today and v_today + 10)
         or (v_window = 'DUE_4' and v.status = 'PENDING' and v.probation_end between v_today and v_today + 4)
         or (v_window = 'OVERDUE' and v.overall = 'OVERDUE')
         or (v_window = 'PENDING_DECISION' and v.overall in ('AWAITING_HR_DECISION', 'OVERDUE', 'ON_HOLD'))
         or (v_window = 'EXTENDED' and v.was_extended)
         or (v_window = 'CONFIRMED' and v.status in ('APPROVED', 'CONFIRMING', 'COMPLETED', 'CONVERTED'))
         or (v_window = 'COMPLETED' and v.status not in ('PENDING', 'ON_HOLD')))
  )
  select
    (select coalesce(jsonb_agg(private.rv_row(pc) || case when pc.profile_id = auth.uid() then jsonb_build_object('self', true, 'decision', null, 'configIssue', null) else '{}'::jsonb end order by (pc.status in ('PENDING', 'ON_HOLD')) desc, pc.probation_end), '[]'::jsonb)
       from (select id from filtered order by (status in ('PENDING', 'ON_HOLD')) desc, probation_end limit 500) x
       join public.hr_probation_cycles pc on pc.id = x.id),
    (select jsonb_build_object(
      'upcoming', count(*) filter (where v.status = 'PENDING' and v.probation_end >= v_today and v.cycle_type = 'PROBATION'),
      'due10', count(*) filter (where v.status = 'PENDING' and v.probation_end between v_today and v_today + 10 and v.cycle_type = 'PROBATION'),
      'due4', count(*) filter (where v.status = 'PENDING' and v.probation_end between v_today and v_today + 4 and v.cycle_type = 'PROBATION'),
      'pendingDh', count(*) filter (where v.cycle_type = 'INTERNSHIP' and v.status = 'PENDING' and v.review_started_at is not null and v.dh_s <> 'SUBMITTED'),
      'pendingCeo', count(*) filter (where v.cycle_type = 'INTERNSHIP' and v.status = 'PENDING' and v.review_started_at is not null and v.ceo_s <> 'SUBMITTED'),
      'pendingHr', count(*) filter (where v.overall in ('AWAITING_HR_DECISION', 'OVERDUE', 'ON_HOLD')),
      'overdue', count(*) filter (where v.overall = 'OVERDUE'),
      'confirmed', count(*) filter (where v.status in ('APPROVED', 'CONFIRMING') and v.cycle_type = 'PROBATION'),
      'extended', count(*) filter (where v.was_extended),
      'internshipsUpcoming', count(*) filter (where v.status = 'PENDING' and v.probation_end >= v_today and v.cycle_type = 'INTERNSHIP'),
      'configIssues', count(*) filter (where v.status = 'PENDING' and v.config_issue is not null))
       from visible v)
    into v_rows, v_cards;

  -- (20270716000100) active employees without a confirmation record, for HR and the department's own HR: they were simply missing from the page.
  -- Shown, not opened: a record for somebody who finished probation long ago would be "overdue" and send reminders every week.
  if (v_hr or v_scope is not null) and v_type is distinct from 'INTERNSHIP' then
    with e as (
      select m.*, (m.joining_date + interval '6 months')::date as six_months
        from private.hr_mail_employees() m
       where m.is_active and coalesce(m.hr_status, '') <> 'Intern' and (v_hr or m.department_id = v_scope)
         and not exists (select 1 from public.hr_probation_cycles c
                          where (c.employee_key = m.employee_key or c.profile_id = m.profile_id) and c.cycle_type = 'PROBATION'
                            and (c.status <> 'DISMISSED' or c.updated_at > now() - interval '180 days'))
    ), shown as (
      select * from e
       where v_pending is null and v_window is null and (v_status is null or v_status = 'NO_RECORD')
         and (v_dept is null or e.department_id = v_dept)
         and (v_q is null or e.full_name ilike '%' || v_q || '%' or e.employee_code ilike '%' || v_q || '%')
         and (v_from is null or e.six_months >= v_from) and (v_to is null or e.six_months <= v_to)
       order by e.full_name limit 500
    )
    select (select count(*) from e),
           coalesce((select jsonb_agg(jsonb_build_object('employeeKey', x.employee_key, 'profileId', x.profile_id, 'employeeName', x.full_name,
                       'employeeCode', x.employee_code, 'departmentId', x.department_id, 'department', x.department_name,
                       'designation', private.hr_designation(x.profile_id, x.hr_record_id), 'employmentType', x.hr_status,
                       'joiningDate', x.joining_date, 'sixMonths', x.six_months, 'self', x.profile_id is not null and x.profile_id = auth.uid(),
                       'reason', case when x.joining_date is null then 'NO_JOINING_DATE' when x.six_months < v_today - 30 then 'JOINED_EARLIER' else 'NOT_OPENED_YET' end)
                       order by x.full_name) from shown x), '[]'::jsonb)
      into v_without_n, v_without;
  end if;

  return jsonb_build_object('today', v_today, 'cards', v_cards || jsonb_build_object('withoutRecord', v_without_n), 'rows', v_rows, 'withoutRecord', v_without,
    'canManage', private.is_hr_staff() or private.department_hr_scope() is not null,
    'canConfirm', private.is_hr_staff() or private.department_hr_scope() is not null
                  or exists (select 1 from public.profiles me join public.departments d on d.id = me.department_id
                              where me.id = auth.uid() and me.status = 'ACTIVE' and d.slug = 'hr' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD')),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
                               from public.departments d where d.id in (select distinct department_id from public.hr_probation_cycles c where private.rv_can_view(c))
                                 or (v_type is distinct from 'INTERNSHIP' and (d.id = v_scope or (v_hr and d.id in (select m.department_id from private.hr_mail_employees() m where m.is_active))))), '[]'::jsonb));
end $$;
revoke all on function public.hr_reviews_list(jsonb) from public, anon;
grant execute on function public.hr_reviews_list(jsonb) to authenticated;

notify pgrst, 'reload schema';

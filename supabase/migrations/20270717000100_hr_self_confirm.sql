-- =============================================================================
-- A named HR member may confirm themselves (asked for by the CRM team lead for Payal Chinchghare, 31 Dec 2026)
--
-- Until now nobody could confirm their own probation. That stays the rule. public.hr_self_confirmers names the exceptions; only Payal is added.
--   * private.rv_can_confirm_self(c): the signed-in person is on that list, is active HR (not a Recruiter), it is their own PROBATION record, it is
--     due within 10 days or overdue, and nobody put it on hold or decided it otherwise.
--   * It is used by Confirm only. Opening one's own review, extending it, holding it and every other decision stay refused.
--   * The record says "Self-confirmed.", the audit log has selfConfirmed = true, and the usual e-mail tells the other HR members who approved it.
-- To take it back: delete from public.hr_self_confirmers;
--
-- Latest definitions before this: rv_can_confirm and hr_review_confirm 20270420000100, hr_reviews_list 20270716000100 (run that one first).
-- Safe to run twice. The screens work before and after it.
-- =============================================================================

create table if not exists public.hr_self_confirmers (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.hr_self_confirmers enable row level security;
revoke all on public.hr_self_confirmers from public, anon, authenticated;

-- found by her name among the active HR members, only when exactly one matches (as in 20270320000100), so nobody else is added by mistake
do $$
declare
  v_ids uuid[];
begin
  select array_agg(p.id) into v_ids
    from public.profiles p join public.departments d on d.id = p.department_id
   where d.slug = 'hr' and p.status = 'ACTIVE'
     and lower(regexp_replace(btrim(coalesce(p.full_name, '')), '\s+', ' ', 'g')) = 'payal chinchghare';
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    insert into public.hr_self_confirmers (profile_id) values (v_ids[1]) on conflict (profile_id) do nothing;
  else
    raise notice 'Self-confirmation: % active HR member(s) named Payal Chinchghare; nobody was added.', coalesce(array_length(v_ids, 1), 0);
  end if;
end $$;

create or replace function private.rv_can_confirm_self(c public.hr_probation_cycles)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(c.cycle_type = 'PROBATION' and c.profile_id = auth.uid() and c.status in ('PENDING', 'CONFIRMING', 'APPROVED')
    and c.probation_end <= private.hr_today() + 10
    and exists (select 1 from public.hr_self_confirmers s where s.profile_id = auth.uid())
    and private.is_hr_staff(), false)
$$;
revoke all on function private.rv_can_confirm_self(public.hr_probation_cycles) from public, anon, authenticated;

-- May the signed-in user press Confirm on this probation cycle? HR confirms; nobody confirms themselves, except the people named above.
create or replace function private.rv_can_confirm(c public.hr_probation_cycles)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    private.rv_can_decide(c)
    or (c.cycle_type = 'PROBATION' and c.profile_id is distinct from auth.uid() and private.is_hr_staff())
    or private.rv_can_confirm_self(c),
    false)
$$;
revoke all on function private.rv_can_confirm(public.hr_probation_cycles) from public, anon, authenticated;

-- one's own row in the list: no internal decision or reviewer notes
create or replace function private.rv_own_row(c public.hr_probation_cycles)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.rv_row(c) || jsonb_build_object('self', true, 'decision', null, 'configIssue', null, 'canSelfConfirm', private.rv_can_confirm_self(c))
$$;
revoke all on function private.rv_own_row(public.hr_probation_cycles) from public, anon, authenticated;

create or replace function public.hr_review_confirm(p_cycle uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_today date := private.hr_today();
  v_before text;
  v_late integer;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_self boolean;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  v_self := coalesce(private.rv_can_confirm_self(c), false);
  if c.id is null or not (private.rv_can_view(c) or v_self) then raise exception 'NOT_FOUND: Confirmation not found.' using errcode = 'P0001'; end if;
  if not private.rv_can_confirm(c) then
    raise exception 'FORBIDDEN: Only HR (the HR team, the department''s HR) or the Super Admin can confirm an employee, and nobody can confirm themselves.' using errcode = '42501';
  end if;
  if c.cycle_type <> 'PROBATION' then
    raise exception 'CONFLICT: An internship is completed in the internship review, not confirmed here.' using errcode = 'P0001';
  end if;
  if c.status in ('CONFIRMING', 'APPROVED') then
    if v_self then return private.rv_own_row(c) || jsonb_build_object('duplicate', true); end if;
    return public.hr_review_detail(c.id) || jsonb_build_object('duplicate', true);
  end if;
  if c.status not in ('PENDING', 'ON_HOLD') then
    raise exception 'CONFLICT: This confirmation was already decided (%). It cannot be confirmed here.', lower(replace(c.status, '_', ' ')) using errcode = 'P0001';
  end if;

  v_before := private.rv_overall(c);
  v_late := greatest(0, v_today - c.probation_end);
  if c.status = 'ON_HOLD' then
    update public.hr_probation_cycles set status = 'PENDING', hold_next_review = null, hold_owner = null where id = c.id;
  end if;

  -- the existing path: CONFIRMING, the confirmation e-mails queued, APPROVED once sent (paid leave follows APPROVED as before)
  perform set_config('app.hr_review_decide', 'on', true);
  perform public.hr_confirm_probation(c.id, c.probation_end, v_note);
  perform set_config('app.hr_review_decide', '', true);

  insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, decided_by)
  values (c.id, c.review_round, 'CONFIRM', coalesce(v_note, case when v_self then 'Self-confirmed.' else 'Confirmed by HR.' end),
          jsonb_build_object('source', 'HR_CONFIRM', 'previousStatus', v_before, 'wasOverdue', v_late > 0, 'daysOverdue', v_late,
                             'dueDate', c.probation_end, 'effectiveDate', c.probation_end, 'selfConfirmed', v_self), auth.uid());
  update public.hr_probation_cycles
     set decision = 'CONFIRM', decision_reason = coalesce(v_note, case when v_self then 'Self-confirmed.' else 'Confirmed by HR.' end), decided_by = auth.uid(), decided_at = now(),
         decision_exceptional = false, review_started_at = coalesce(review_started_at, now()), updated_at = now()
   where id = c.id returning * into c;

  perform private.rv_tell(c, case when v_self then 'Confirmed by themselves: ' else 'Employee confirmed by HR: ' end || c.employee_name,
    'Confirmation due ' || to_char(c.probation_end, 'DD Mon YYYY') ||
    case when v_late > 0 then ' (confirmed ' || v_late || ' day' || case when v_late = 1 then '' else 's' end || ' after the due date)' else '' end || '.');
  -- (EMPLOYEE_CONFIRMED stays the audit of the moment the confirmation e-mail is sent and the cycle becomes APPROVED)
  perform private.write_audit('EMPLOYEE_CONFIRMED_BY_HR', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'before', v_before, 'after', c.status, 'dueDate', c.probation_end,
                       'wasOverdue', v_late > 0, 'daysOverdue', v_late, 'selfConfirmed', v_self));
  if v_self then return private.rv_own_row(c); end if;
  return public.hr_review_detail(c.id);
end $$;
revoke all on function public.hr_review_confirm(uuid, text) from public, anon;
grant execute on function public.hr_review_confirm(uuid, text) to authenticated;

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
    (select coalesce(jsonb_agg(case when pc.profile_id = auth.uid() then private.rv_own_row(pc) else private.rv_row(pc) end order by (pc.status in ('PENDING', 'ON_HOLD')) desc, pc.probation_end), '[]'::jsonb)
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

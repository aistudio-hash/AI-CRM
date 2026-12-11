-- =============================================================================
-- Employee Confirmations: every HR team member can press Confirm (P0: the Confirm column showed a dash for HR members who are not the HR head).
-- Additive and safe to run twice (create or replace function only; nothing is deleted, no column or table changes). Run after 20270419000100.
--
-- Root cause. 20270321000100 made HR the only approval stage but defined "HR" as the HR Department Head / Team Head, the department's own HR
-- (Department HR) and the Super Admin. An HR Assistant (stored as a TEAM_MEMBER of the HR department and shown as "Team Member", for example Payal
-- Chinchghare) can SEE every confirmation (private.rv_can_view -> private.is_hr_staff) but three gates refused her Confirm:
--   1. public.hr_reviews_list returned canConfirm = false, so the screen drew a dash in the Confirm column (the button is shown only when the database says so);
--   2. public.hr_review_confirm required private.rv_can_decide(c);
--   3. public.hr_confirm_probation (called by 2) required private.can_confirm_probation(c.id) AND private.rv_can_decide(c).
--
-- Change. One new helper, private.rv_can_confirm(c), used by those three places only:
--   * everyone private.rv_can_decide already allows (Super Admin, HR Department Head / Team Head, the department's own HR), plus
--   * every active member of the HR department who is not an HR Recruiter (private.is_hr_staff()), for PROBATION cycles only;
--   * never the employee themselves; never an ordinary Team Member of another department, a Department Head, a CEO or a Team Lead.
-- Unchanged on purpose: private.rv_can_decide (so the final decisions Extend / Not confirm / Hold, and every internship decision, stay with the HR
-- heads and the Super Admin), private.can_confirm_probation (close, retry the e-mail, correct the confirmation date), the e-mail queue, paid leave,
-- the confirmation flow itself (CONFIRMING -> e-mail -> APPROVED) and who and when it records (approved_by / approved_at, hr_review_decisions, audit).
--
-- Works with the old code before this runs: the button simply stays hidden for those members until it is run.
-- =============================================================================

-- May the signed-in user press Confirm on this probation cycle? HR confirms; nobody confirms themselves.
create or replace function private.rv_can_confirm(c public.hr_probation_cycles)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    private.rv_can_decide(c)
    or (c.cycle_type = 'PROBATION' and c.profile_id is distinct from auth.uid() and private.is_hr_staff()),
    false)
$$;
revoke all on function private.rv_can_confirm(public.hr_probation_cycles) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The existing confirmation path, with the one guard changed (latest definition: 20270321000100, section 6)
-- ---------------------------------------------------------------------------
create or replace function public.hr_confirm_probation(p_cycle uuid, p_effective date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  me public.profiles;
  v_eff date;
  v_send timestamptz;
  v_direct boolean;
  r record;
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.id is null then raise exception 'NOT_FOUND: Confirmation not found.' using errcode = 'P0001'; end if;
  -- HR only (private.rv_can_confirm): the HR team (Department Head / Team Head / Assistants), Department HR or the Super Admin. The employee's own
  -- Department Head, who still sees and may close the record (can_confirm_probation), does not confirm. (Before 20270420000100 this also asked for
  -- can_confirm_probation, which left every HR member who is not the HR head without Confirm; rv_can_confirm already includes everyone it allowed.)
  if not private.rv_can_confirm(c) then
    raise exception 'FORBIDDEN: Only HR (the HR team, the department''s HR) or the Super Admin can confirm an employee, and nobody can confirm themselves.' using errcode = '42501';
  end if;
  if c.cycle_type <> 'PROBATION' then raise exception 'CONFLICT: An internship is completed in the internship review, not confirmed here.' using errcode = 'P0001'; end if;
  -- pressed directly on a started review: HR's confirmation is the decision, recorded below (no Department Head / CEO report is waited for)
  v_direct := c.review_started_at is not null and coalesce(current_setting('app.hr_review_decide', true), '') <> 'on';
  if c.status = 'CONFIRMING' then
    raise exception 'CONFLICT: This confirmation is already in progress. Retry the confirmation e-mail instead.' using errcode = 'P0001';
  end if;
  if c.status <> 'PENDING' then raise exception 'CONFLICT: This confirmation was already decided.' using errcode = 'P0001'; end if;
  v_eff := coalesce(p_effective, c.probation_end);
  if v_eff < c.joining_date or v_eff > private.hr_today() + 366 then
    raise exception 'VALIDATION_ERROR: Enter a valid confirmation effective date.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.hr_mail_employees() m where m.employee_key = c.employee_key and m.is_active) then
    raise exception 'VALIDATION_ERROR: This employee is no longer active, so they cannot be confirmed. Close the confirmation instead.' using errcode = 'P0001';
  end if;
  select * into me from public.profiles where id = auth.uid();

  update public.hr_probation_cycles
     set status = 'CONFIRMING', effective_date = v_eff, approved_by = auth.uid(), approved_at = now(),
         decision_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''), updated_at = now()
   where id = c.id returning * into c;

  v_send := greatest(now(), private.hr_nine_am(c.probation_end));
  perform private.hr_enqueue('CONFIRMATION_EMPLOYEE:' || c.id, 'CONFIRMATION_EMPLOYEE', c.employee_key, c.profile_id, c.id, c.employee_email, c.employee_name,
    jsonb_build_object('employeeName', c.employee_name, 'confirmationEffectiveDate', v_eff), private.hr_today(), v_send);
  for r in select * from private.hr_notify_recipients() n where n.email is distinct from c.employee_email loop
    perform private.hr_enqueue('CONFIRMATION_HR:' || c.id || ':' || r.email, 'CONFIRMATION_HR', c.employee_key, c.profile_id, c.id, r.email, r.name,
      jsonb_build_object('employeeName', c.employee_name, 'employeeCode', c.employee_code, 'department', coalesce(c.department_name, ''),
                         'joiningDate', c.joining_date, 'probationEndDate', c.probation_end, 'confirmationEffectiveDate', v_eff,
                         'approvalStatus', 'Approved', 'approvedBy', me.full_name),
      private.hr_today(), v_send);
  end loop;

  if v_direct then
    -- Confirm pressed on a started review: recorded as the review's decision too
    insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, decided_by)
    values (c.id, c.review_round, 'CONFIRM', nullif(left(btrim(coalesce(p_note, '')), 4000), ''), jsonb_build_object('effectiveDate', v_eff), auth.uid());
    update public.hr_probation_cycles set decision = 'CONFIRM', decision_reason = nullif(left(btrim(coalesce(p_note, '')), 4000), ''),
           decided_by = auth.uid(), decided_at = now() where id = c.id returning * into c;
  end if;
  perform private.write_audit('EMPLOYEE_CONFIRMATION_STARTED', 'hr_probation', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'effectiveDate', v_eff));
  return private.hr_cycle_json(c);
end $$;
revoke all on function public.hr_confirm_probation(uuid, date, text) from public, anon;
grant execute on function public.hr_confirm_probation(uuid, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- HR's Confirm button (latest definition: 20270321000100, section 7), with the one guard changed
-- ---------------------------------------------------------------------------
create or replace function public.hr_review_confirm(p_cycle uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_today date := private.hr_today();
  v_before text;
  v_late integer;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.id is null or not private.rv_can_view(c) then raise exception 'NOT_FOUND: Confirmation not found.' using errcode = 'P0001'; end if;
  if not private.rv_can_confirm(c) then
    raise exception 'FORBIDDEN: Only HR (the HR team, the department''s HR) or the Super Admin can confirm an employee, and nobody can confirm themselves.' using errcode = '42501';
  end if;
  if c.cycle_type <> 'PROBATION' then
    raise exception 'CONFLICT: An internship is completed in the internship review, not confirmed here.' using errcode = 'P0001';
  end if;
  if c.status in ('CONFIRMING', 'APPROVED') then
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
  values (c.id, c.review_round, 'CONFIRM', coalesce(v_note, 'Confirmed by HR.'),
          jsonb_build_object('source', 'HR_CONFIRM', 'previousStatus', v_before, 'wasOverdue', v_late > 0, 'daysOverdue', v_late,
                             'dueDate', c.probation_end, 'effectiveDate', c.probation_end), auth.uid());
  update public.hr_probation_cycles
     set decision = 'CONFIRM', decision_reason = coalesce(v_note, 'Confirmed by HR.'), decided_by = auth.uid(), decided_at = now(),
         decision_exceptional = false, review_started_at = coalesce(review_started_at, now()), updated_at = now()
   where id = c.id returning * into c;

  perform private.rv_tell(c, 'Employee confirmed by HR: ' || c.employee_name,
    'Confirmation due ' || to_char(c.probation_end, 'DD Mon YYYY') ||
    case when v_late > 0 then ' (confirmed ' || v_late || ' day' || case when v_late = 1 then '' else 's' end || ' after the due date)' else '' end || '.');
  -- (EMPLOYEE_CONFIRMED stays the audit of the moment the confirmation e-mail is sent and the cycle becomes APPROVED)
  perform private.write_audit('EMPLOYEE_CONFIRMED_BY_HR', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'before', v_before, 'after', c.status, 'dueDate', c.probation_end,
                       'wasOverdue', v_late > 0, 'daysOverdue', v_late));
  return public.hr_review_detail(c.id);
end $$;
revoke all on function public.hr_review_confirm(uuid, text) from public, anon;
grant execute on function public.hr_review_confirm(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The list: canConfirm is now true for every HR team member (latest definition: 20270321000100, section 3)
-- ---------------------------------------------------------------------------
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
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  if v_type is not null and v_type not in ('PROBATION', 'INTERNSHIP') then raise exception 'VALIDATION_ERROR: Unknown review type.' using errcode = 'P0001'; end if;
  with visible as (
    select c.*, private.rv_overall(c) as overall, private.rv_report_status(c, 'DH') as dh_s, private.rv_report_status(c, 'CEO') as ceo_s,
           exists (select 1 from public.hr_review_extensions x where x.cycle_id = c.id) as was_extended
      from public.hr_probation_cycles c
     where private.rv_can_view(c)
       and (c.status in ('PENDING', 'ON_HOLD', 'CONFIRMING') or c.updated_at > now() - interval '180 days')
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
    (select coalesce(jsonb_agg(private.rv_row(pc) order by (pc.status in ('PENDING', 'ON_HOLD')) desc, pc.probation_end), '[]'::jsonb)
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

  return jsonb_build_object('today', v_today, 'cards', v_cards, 'rows', v_rows,
    'canManage', private.is_hr_staff() or private.department_hr_scope() is not null,
    'canConfirm', private.is_hr_staff() or private.department_hr_scope() is not null
                  or exists (select 1 from public.profiles me join public.departments d on d.id = me.department_id
                              where me.id = auth.uid() and me.status = 'ACTIVE' and d.slug = 'hr' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD')),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
                               from public.departments d where d.id in (select distinct department_id from public.hr_probation_cycles c where private.rv_can_view(c))), '[]'::jsonb));
end $$;
revoke all on function public.hr_reviews_list(jsonb) from public, anon;
grant execute on function public.hr_reviews_list(jsonb) to authenticated;

notify pgrst, 'reload schema';

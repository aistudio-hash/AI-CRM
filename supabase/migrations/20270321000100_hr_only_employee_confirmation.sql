-- Employee Confirmations: HR is the only approval stage, and HR confirms with one Confirm button (docs/hr-dashboard-upgrade.md, "HR-only
-- confirmation"). Additive and safe to run twice (only create or replace function and an idempotent update). Run after 20270320000100.
--
-- What changes, for PROBATION cycles only (internship reviews keep their Department Head / CEO / HR reports unchanged):
--   * no Department Head or CEO report is requested, reminded, written or required: rv_assign stops assigning them (no "reviewer missing"),
--     rv_remind writes to HR only, hr_review_my_queue no longer lists them, hr_review_save / hr_review_reassign refuse the DH / CEO roles,
--     and neither hr_review_decide nor hr_confirm_probation waits for those reports any more;
--   * only HR confirms (the HR Department Head / Team Head, Department HR, the Super Admin: private.rv_can_decide): hr_confirm_probation no longer
--     lets the employee's own (non-HR) Department Head confirm (they still see and may close the record, as before);
--   * new hr_review_confirm(cycle, note): HR's Confirm button. It confirms the EXISTING cycle (Pending, Overdue, In review or On hold) through the
--     existing CONFIRMING -> e-mail -> APPROVED path, so paid leave and the confirmation e-mails behave as before. The joining date and due date
--     are never changed; who and when are stored (approved_by / approved_at, hr_review_decisions with wasOverdue / daysOverdue, the audit log).
--     A second press changes nothing (duplicate: true).
--   * the HR report status reads CONFIRMED once HR confirmed; a started, undecided probation cycle reads "Awaiting HR decision".
-- Earlier Department Head / CEO reports and assignments stay in the database untouched (history).

-- ---------------------------------------------------------------------------
-- 1. The review: a probation cycle gets the HR reviewer only (no Department Head / CEO, so no "reviewer missing"); internships are unchanged
-- ---------------------------------------------------------------------------
create or replace function private.rv_assign(p_cycle uuid)
returns public.hr_probation_cycles language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  e public.profiles;
  v_dh uuid;
  v_ceo uuid;
  v_hr uuid;
  v_issue text[] := '{}';
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  select * into e from public.profiles where id = c.profile_id;
  if c.cycle_type = 'INTERNSHIP' and (c.dh_reviewer_id is null or not exists (select 1 from public.profiles p where p.id = c.dh_reviewer_id and p.status = 'ACTIVE')) then
    select h.id into v_dh from public.profiles h
     where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE' and h.id is distinct from c.profile_id
       and c.department_id is not null and private.head_covers(h.id, private.base_department(c.department_id), e.team_id)
     order by (private.base_department(h.department_id) = private.base_department(c.department_id)) desc, h.created_at limit 1;
    if v_dh is not null or c.dh_reviewer_id is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'DH', c.dh_reviewer_id, v_dh, 'Assigned automatically from the department hierarchy.');
    end if;
    c.dh_reviewer_id := v_dh;
  end if;
  if c.cycle_type = 'INTERNSHIP' and (c.ceo_reviewer_id is null or not exists (select 1 from public.profiles p where p.id = c.ceo_reviewer_id and p.status = 'ACTIVE')) then
    -- the CEO accountable for the department and function; else the first CEO whose scope covers them
    v_ceo := case when c.department_id is null then null
                  else coalesce(private.operations_owner_for(c.department_id, private.leave_employee_division(c.profile_id)),
                                (select o.id from public.profiles o
                                  where o.role = 'DEPARTMENT_HEAD' and o.is_operations_head and o.status = 'ACTIVE' and o.id is distinct from c.profile_id
                                    and private.scope_covers(o.id, c.department_id, private.leave_employee_division(c.profile_id))
                                  order by o.created_at limit 1)) end;
    if v_ceo is not distinct from c.profile_id then v_ceo := null; end if;
    if v_ceo is not null or c.ceo_reviewer_id is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'CEO', c.ceo_reviewer_id, v_ceo, 'Assigned automatically from the department hierarchy.');
    end if;
    c.ceo_reviewer_id := v_ceo;
  end if;
  if c.hr_reviewer_id is null then
    select p.id into v_hr from public.profiles p join public.departments d on d.id = p.department_id
     where d.slug = 'hr' and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.id is distinct from c.profile_id order by p.created_at limit 1;
    if v_hr is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'HR', null, v_hr, 'Assigned automatically (HR Department Head).');
    end if;
    c.hr_reviewer_id := v_hr;
  end if;
  if c.cycle_type = 'INTERNSHIP' and c.dh_reviewer_id is null then v_issue := array_append(v_issue, 'NO_DEPARTMENT_HEAD'); end if;
  if c.cycle_type = 'INTERNSHIP' and c.ceo_reviewer_id is null then v_issue := array_append(v_issue, 'NO_CEO'); end if;
  update public.hr_probation_cycles
     set dh_reviewer_id = c.dh_reviewer_id, ceo_reviewer_id = c.ceo_reviewer_id, hr_reviewer_id = c.hr_reviewer_id,
         config_issue = nullif(array_to_string(v_issue, ','), ''),
         review_started_at = coalesce(review_started_at, now()),
         designation = coalesce(private.hr_designation(c.profile_id, c.hr_record_id), designation),
         employment_type = coalesce((select h.status from public.hr_employees h where h.id = c.hr_record_id), employment_type),
         updated_at = now()
   where id = c.id returning * into c;
  return c;
end $$;
revoke all on function private.rv_assign(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
create or replace function private.rv_report_status(c public.hr_probation_cycles, p_role text)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when c.status in ('DISMISSED') then 'CANCELLED'
    -- HR's approval is the confirmation itself
    when p_role = 'HR' and c.cycle_type = 'PROBATION' and c.status in ('CONFIRMING', 'APPROVED') then 'CONFIRMED'
    when e.status = 'SUBMITTED' then 'SUBMITTED'
    when c.status not in ('PENDING', 'ON_HOLD') then coalesce(e.status, 'NOT_SUBMITTED')
    when c.probation_end < private.hr_today() then 'OVERDUE'
    else coalesce(e.status, 'NOT_STARTED') end
    from (select 1) x left join public.hr_review_evaluations e on e.cycle_id = c.id and e.round = c.review_round and e.reviewer_role = p_role
$$;
revoke all on function private.rv_report_status(public.hr_probation_cycles, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
create or replace function private.rv_overall(c public.hr_probation_cycles)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when c.status = 'PENDING' and c.probation_end < private.hr_today() then 'OVERDUE'
    when c.status = 'PENDING' and c.review_started_at is null then 'UPCOMING'
    -- probation: HR is the only stage, so a started review waits for HR alone
    when c.status = 'PENDING' and c.cycle_type = 'PROBATION' then 'AWAITING_HR_DECISION'
    when c.status = 'PENDING' and private.rv_report_status(c, 'DH') = 'SUBMITTED' and private.rv_report_status(c, 'CEO') = 'SUBMITTED' then 'AWAITING_HR_DECISION'
    when c.status = 'PENDING' then 'IN_REVIEW'
    else c.status end
$$;
revoke all on function private.rv_overall(public.hr_probation_cycles) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
create or replace function private.rv_row(c public.hr_probation_cycles)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'cycleType', c.cycle_type, 'profileId', c.profile_id, 'employeeName', c.employee_name, 'employeeCode', c.employee_code,
    'departmentId', c.department_id, 'department', c.department_name,
    'designation', coalesce(c.designation, private.hr_designation(c.profile_id, c.hr_record_id)),
    'employmentType', coalesce(c.employment_type, (select h.status from public.hr_employees h where h.id = c.hr_record_id)),
    'joiningDate', c.joining_date, 'periodMonths', c.period_months, 'originalEnd', c.original_end, 'dueDate', c.probation_end,
    'daysLeft', c.probation_end - private.hr_today(), 'round', c.review_round, 'status', c.status, 'overall', private.rv_overall(c),
    'reviewStarted', c.review_started_at is not null, 'configIssue', c.config_issue,
    'dh', jsonb_build_object('reviewer', private.rv_person(c.dh_reviewer_id), 'status', private.rv_report_status(c, 'DH')),
    'ceo', jsonb_build_object('reviewer', private.rv_person(c.ceo_reviewer_id), 'status', private.rv_report_status(c, 'CEO')),
    'hr', jsonb_build_object('reviewer', private.rv_person(c.hr_reviewer_id), 'status', private.rv_report_status(c, 'HR')),
    'decision', c.decision, 'decidedAt', c.decided_at, 'holdNextReview', c.hold_next_review,
    'extensionCount', (select count(*) from public.hr_review_extensions x where x.cycle_id = c.id),
    -- when and by whom HR confirmed, and how late that was (the due date itself is never moved)
    'confirmedAt', case when c.status in ('CONFIRMING', 'APPROVED') then c.approved_at end,
    'confirmedBy', case when c.status in ('CONFIRMING', 'APPROVED') then private.rv_person(c.approved_by) end,
    'confirmedDaysLate', case when c.status in ('CONFIRMING', 'APPROVED') and c.approved_at is not null
                              then greatest(0, (c.approved_at at time zone 'Asia/Kolkata')::date - c.probation_end) end)
$$;
revoke all on function private.rv_row(public.hr_probation_cycles) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Reminders: a probation reminder goes to HR only (the Department Head and the CEO are no longer asked for a report); internships unchanged
-- ---------------------------------------------------------------------------
create or replace function private.rv_remind(c public.hr_probation_cycles, p_stage text, p_today date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_left integer := c.probation_end - p_today;
  v_kind text := case p_stage when 'FIRST' then 'REVIEW_FIRST' else 'REVIEW_SECOND' end;
  v_base jsonb;
  r record;
  v_n integer := 0;
  v_new boolean;
  v_title text;
  v_body text;
  v_intern boolean := c.cycle_type = 'INTERNSHIP';
begin
  v_base := jsonb_build_object(
    'cycleType', c.cycle_type, 'stage', p_stage, 'employeeName', c.employee_name, 'employeeCode', c.employee_code,
    'department', coalesce(c.department_name, ''), 'designation', coalesce(c.designation, private.hr_designation(c.profile_id, c.hr_record_id), 'Not recorded'),
    'employmentType', coalesce(c.employment_type, case when v_intern then 'Intern' else 'Full-Time' end),
    'joiningDate', c.joining_date, 'periodMonths', c.period_months, 'probationEndDate', c.probation_end, 'daysLeft', v_left,
    'round', c.review_round, 'configIssue', c.config_issue, 'reportingManager', private.hr_reporting_manager(c.profile_id),
    'dhStatus', private.rv_report_status(c, 'DH'), 'ceoStatus', private.rv_report_status(c, 'CEO'), 'hrStatus', private.rv_report_status(c, 'HR'),
    'reviewPath', '/?review=' || c.id);
  -- the recipients: HR (the HR copy addresses); for an internship also the assigned Department Head and CEO
  for r in
    select 'HR'::text as role, n.email, n.name, (select p.id from public.profiles p where lower(p.email) = n.email and p.status = 'ACTIVE' limit 1) as pid
      from private.hr_notify_recipients() n where n.email is distinct from c.employee_email
       -- an HR person who is also this cycle's Department Head / CEO reviewer gets the reviewer's copy only
       and not (v_intern and exists (select 1 from public.profiles x where x.id in (c.dh_reviewer_id, c.ceo_reviewer_id) and x.status = 'ACTIVE' and lower(x.email) = n.email))
    union all
    select 'DH', lower(p.email), p.full_name, p.id from public.profiles p where v_intern and p.id = c.dh_reviewer_id and p.status = 'ACTIVE'
    union all
    select 'CEO', lower(p.email), p.full_name, p.id from public.profiles p where v_intern and p.id = c.ceo_reviewer_id and p.status = 'ACTIVE'
  loop
    if r.email is not null then
      v_new := private.hr_enqueue(v_kind || ':' || c.id || ':' || c.review_round || ':' || r.role || ':' || r.email, v_kind, c.employee_key, c.profile_id, c.id,
                r.email, r.name, v_base || jsonb_build_object('recipientRole', r.role, 'recipientName', r.name,
                  'ownStatus', case r.role when 'HR' then private.rv_report_status(c, 'HR') else private.rv_report_status(c, r.role) end),
                p_today, greatest(now(), private.rv_send_time(p_today)));
      if v_new then v_n := v_n + 1; end if;
    end if;
    if r.pid is not null and r.pid is distinct from c.profile_id then
      insert into public.hr_review_notice_log (cycle_id, round, stage, recipient_id) values (c.id, c.review_round, p_stage, r.pid) on conflict do nothing;
      if found then
        v_title := case when v_intern then 'Internship review: ' else 'Confirmation review: ' end || c.employee_name || ' — ' ||
                   case when v_left = 0 then 'due today' else v_left || ' day' || case when v_left = 1 then '' else 's' end || ' remaining' end;
        v_body := case
          when r.role = 'HR' and not v_intern then 'Please confirm the employee in Employee Confirmations before ' || to_char(c.probation_end, 'DD Mon YYYY') || '.'
          when r.role = 'HR' then 'The review has started. Department Head: ' || lower(replace(private.rv_report_status(c, 'DH'), '_', ' ')) ||
                                  ', CEO: ' || lower(replace(private.rv_report_status(c, 'CEO'), '_', ' ')) || '.'
          when private.rv_report_status(c, r.role) = 'SUBMITTED' then 'Your evaluation has been submitted. Thank you.'
          else 'Please submit your evaluation before ' || to_char(c.probation_end, 'DD Mon YYYY') || '.' end;
        perform private.notify(r.pid, 'EMPLOYEE_REVIEW_REMINDER', v_title, v_body, 'hr_review', c.id,
          jsonb_build_object('cycleId', c.id, 'stage', p_stage, 'daysLeft', v_left, 'role', r.role), case when v_left <= 4 then 'urgent' else 'normal' end);
      end if;
      -- a missing reviewer is a configuration problem HR must see (once per problem)
      if r.role = 'HR' and c.config_issue is not null then
        insert into public.hr_review_notice_log (cycle_id, round, stage, recipient_id) values (c.id, c.review_round, 'ISSUE:' || c.config_issue, r.pid) on conflict do nothing;
        if found then
          perform private.notify(r.pid, 'EMPLOYEE_REVIEW_CONFIG', 'Reviewer missing: ' || c.employee_name,
            'Reviewer missing (' || replace(replace(c.config_issue, 'NO_DEPARTMENT_HEAD', 'no Department Head'), 'NO_CEO', 'no CEO') || '). Assign one in the review.',
            'hr_review', c.id, jsonb_build_object('cycleId', c.id, 'issue', c.config_issue), 'urgent');
        end if;
      end if;
    end if;
  end loop;
  return v_n;
end $$;
revoke all on function private.rv_remind(public.hr_probation_cycles, text, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The list: "pending Department Head / CEO report" counts and filters cover internships only; canConfirm tells the screen to show Confirm
--    (the database checks every press again)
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
    'canConfirm', private.is_super_admin() or private.department_hr_scope() is not null
                  or exists (select 1 from public.profiles me join public.departments d on d.id = me.department_id
                              where me.id = auth.uid() and me.status = 'ACTIVE' and d.slug = 'hr' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD')),
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name)
                               from public.departments d where d.id in (select distinct department_id from public.hr_probation_cycles c where private.rv_can_view(c))), '[]'::jsonb));
end $$;
revoke all on function public.hr_reviews_list(jsonb) from public, anon;
grant execute on function public.hr_reviews_list(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The Department Head's / CEO's own queue: internship reviews only (a probation confirmation asks nothing of them now)
-- ---------------------------------------------------------------------------
create or replace function public.hr_review_my_queue()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.hr_today();
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  return jsonb_build_object('today', v_today, 'rows', coalesce((
    select jsonb_agg(private.rv_row(c) || jsonb_build_object(
             'myRole', case when c.dh_reviewer_id = auth.uid() then 'DH' else 'CEO' end,
             'myStatus', private.rv_report_status(c, case when c.dh_reviewer_id = auth.uid() then 'DH' else 'CEO' end),
             'attendance', private.att_summary(c.profile_id, c.joining_date, least(v_today, c.probation_end)))
           order by (c.status = 'PENDING') desc, c.probation_end)
      from public.hr_probation_cycles c
     where auth.uid() in (c.dh_reviewer_id, c.ceo_reviewer_id) and c.profile_id is distinct from auth.uid() and c.cycle_type = 'INTERNSHIP'
       and (c.status in ('PENDING', 'ON_HOLD') or c.updated_at > now() - interval '120 days')), '[]'::jsonb));
end $$;
revoke all on function public.hr_review_my_queue() from public, anon;
grant execute on function public.hr_review_my_queue() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Writing: a probation cycle takes HR's own notes only; Department Head / CEO reports and reviewers belong to internships
-- ---------------------------------------------------------------------------
create or replace function public.hr_review_save(p_cycle uuid, p_role text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  e public.hr_review_evaluations;
  v_submit boolean := coalesce((p ->> 'submit')::boolean, false);
  v_rec text := nullif(p ->> 'recommendation', '');
  v_ratings jsonb := coalesce(p -> 'ratings', '{}'::jsonb);
  v_answers jsonb := coalesce(p -> 'answers', '{}'::jsonb);
  k text;
  v jsonb;
  v_reason text;
  r record;
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.id is null or not private.rv_can_view(c) then raise exception 'NOT_FOUND: Review not found.' using errcode = 'P0001'; end if;
  if p_role not in ('DH', 'CEO', 'HR') then raise exception 'VALIDATION_ERROR: Unknown reviewer.' using errcode = 'P0001'; end if;
  if p_role in ('DH', 'CEO') and c.cycle_type = 'PROBATION' then
    raise exception 'CONFLICT: Employee confirmations are approved by HR only. No Department Head or CEO report is needed.' using errcode = 'P0001';
  end if;
  if (p_role = 'DH' and auth.uid() is distinct from c.dh_reviewer_id) or (p_role = 'CEO' and auth.uid() is distinct from c.ceo_reviewer_id)
     or (p_role = 'HR' and not private.rv_is_hr_for(c)) then
    raise exception 'FORBIDDEN: Only the assigned reviewer can write this evaluation.' using errcode = '42501';
  end if;
  if c.status not in ('PENDING', 'ON_HOLD') then raise exception 'CONFLICT: This review is already decided.' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_ratings) <> 'object' or jsonb_typeof(v_answers) <> 'object' then
    raise exception 'VALIDATION_ERROR: The evaluation could not be read.' using errcode = 'P0001';
  end if;
  for k, v in select * from jsonb_each(v_ratings) loop
    if length(k) > 60 or not (v = 'null'::jsonb or (jsonb_typeof(v) = 'number' and (v #>> '{}')::numeric in (1, 2, 3, 4, 5))) then
      raise exception 'VALIDATION_ERROR: Ratings are 1 to 5, or not applicable.' using errcode = 'P0001';
    end if;
  end loop;
  for k, v in select * from jsonb_each(v_answers) loop
    if length(k) > 60 or (jsonb_typeof(v) = 'string' and length(v #>> '{}') > 4000) then
      raise exception 'VALIDATION_ERROR: An answer is too long (4000 characters at most).' using errcode = 'P0001';
    end if;
  end loop;
  if v_rec is not null and v_rec not in ('CONFIRM', 'EXTEND', 'NOT_CONFIRM', 'DISCUSS', 'COMPLETE', 'CONVERT', 'NOT_CONTINUE') then
    raise exception 'VALIDATION_ERROR: Choose a recommendation.' using errcode = 'P0001';
  end if;
  if v_rec in ('CONFIRM', 'NOT_CONFIRM') and c.cycle_type = 'INTERNSHIP' or v_rec in ('COMPLETE', 'CONVERT', 'NOT_CONTINUE') and c.cycle_type = 'PROBATION' then
    raise exception 'VALIDATION_ERROR: That recommendation does not apply to this review.' using errcode = 'P0001';
  end if;

  select * into e from public.hr_review_evaluations where cycle_id = c.id and round = c.review_round and reviewer_role = p_role for update;
  if e.status = 'SUBMITTED' then
    raise exception 'CONFLICT: This evaluation was submitted. HR can return it for revision if it needs to change.' using errcode = 'P0001';
  end if;

  if v_submit and p_role <> 'HR' then
    if v_rec is null then raise exception 'VALIDATION_ERROR: Choose an overall recommendation before submitting.' using errcode = 'P0001'; end if;
    if not exists (select 1 from jsonb_each(v_ratings) x where x.value <> 'null'::jsonb) then
      raise exception 'VALIDATION_ERROR: Rate at least one criterion before submitting.' using errcode = 'P0001';
    end if;
    v_reason := btrim(coalesce(v_answers ->> 'recommendationReason', ''));
    if v_rec in ('NOT_CONFIRM', 'NOT_CONTINUE') and length(v_reason) < 30 then
      raise exception 'VALIDATION_ERROR: Explain in detail why confirmation is not recommended (30 characters at least).' using errcode = 'P0001';
    end if;
    if v_rec = 'EXTEND' and (length(v_reason) < 15 or coalesce(v_answers ->> 'extensionMonths', '') !~ '^[1-6]$'
                             or length(btrim(coalesce(v_answers ->> 'improvementExpectations', ''))) < 10) then
      raise exception 'VALIDATION_ERROR: For an extension give the duration (1 to 6 months), the reason and the improvement expected.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.hr_review_evaluations as x (cycle_id, round, reviewer_role, reviewer_id, status, ratings, answers, recommendation, submitted_at, version)
  values (c.id, c.review_round, p_role, auth.uid(), case when v_submit then 'SUBMITTED' else 'DRAFT' end, v_ratings, v_answers, v_rec,
          case when v_submit then now() end, case when v_submit then 1 else 0 end)
  on conflict (cycle_id, round, reviewer_role) do update
     set reviewer_id = auth.uid(), ratings = excluded.ratings, answers = excluded.answers, recommendation = excluded.recommendation,
         status = case when v_submit then 'SUBMITTED' when x.status = 'RETURNED' then 'RETURNED' else 'DRAFT' end,
         submitted_at = case when v_submit then now() else x.submitted_at end,
         version = x.version + case when v_submit then 1 else 0 end, updated_at = now()
  returning * into e;

  if v_submit then
    insert into public.hr_review_evaluation_versions (evaluation_id, version, snapshot, submitted_by)
    values (e.id, e.version, jsonb_build_object('ratings', e.ratings, 'answers', e.answers, 'recommendation', e.recommendation), auth.uid());
    perform private.write_audit('EMPLOYEE_REVIEW_SUBMITTED', 'hr_review', c.id, c.department_id, null,
      jsonb_build_object('employee', c.employee_name, 'role', p_role, 'round', c.review_round, 'version', e.version));
    if p_role <> 'HR' then
      -- HR is told (the report itself stays in the CRM; the notification carries no review content)
      for r in select distinct x as pid from unnest(array[c.hr_reviewer_id] || array(
                 select p.id from public.profiles p join public.departments d on d.id = p.department_id
                  where d.slug = 'hr' and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD')) x where x is not null loop
        perform private.notify_once(r.pid, 'EMPLOYEE_REVIEW_SUBMITTED',
          case p_role when 'DH' then 'Department Head' else 'CEO' end || ' evaluation submitted: ' || c.employee_name,
          'Open the review to read it.', 'hr_review', c.id, jsonb_build_object('cycleId', c.id, 'role', p_role));
      end loop;
    end if;
  end if;
  return public.hr_review_detail(c.id);
end $$;
revoke all on function public.hr_review_save(uuid, text, jsonb) from public, anon;
grant execute on function public.hr_review_save(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
create or replace function public.hr_review_reassign(p_cycle uuid, p_role text, p_profile uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  t public.profiles;
  v_old uuid;
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.id is null or not private.rv_can_view(c) then raise exception 'NOT_FOUND: Review not found.' using errcode = 'P0001'; end if;
  if not private.rv_is_hr_for(c) then raise exception 'FORBIDDEN: Only HR can reassign a reviewer.' using errcode = '42501'; end if;
  if c.status not in ('PENDING', 'ON_HOLD') then raise exception 'CONFLICT: This review is already decided.' using errcode = 'P0001'; end if;
  if p_role not in ('DH', 'CEO', 'HR') then raise exception 'VALIDATION_ERROR: Unknown reviewer.' using errcode = 'P0001'; end if;
  if p_role in ('DH', 'CEO') and c.cycle_type = 'PROBATION' then
    raise exception 'CONFLICT: Employee confirmations are approved by HR only. No Department Head or CEO reviewer is assigned.' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'VALIDATION_ERROR: Say why the reviewer changes.' using errcode = 'P0001'; end if;
  select * into t from public.profiles where id = p_profile;
  if t.id is null or t.status <> 'ACTIVE' or t.id = c.profile_id or t.role = 'SUPER_ADMIN' and p_role <> 'CEO' then
    raise exception 'VALIDATION_ERROR: Choose an active reviewer (not the employee).' using errcode = 'P0001';
  end if;
  if p_role in ('DH', 'CEO') and t.role <> 'DEPARTMENT_HEAD' and t.role <> 'SUPER_ADMIN' then
    raise exception 'VALIDATION_ERROR: The reviewer must be a Department Head or CEO.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.hr_review_evaluations e where e.cycle_id = c.id and e.round = c.review_round and e.reviewer_role = p_role and e.status = 'SUBMITTED') then
    raise exception 'CONFLICT: This reviewer already submitted. Return the evaluation first if it must be redone.' using errcode = 'P0001';
  end if;
  v_old := case p_role when 'DH' then c.dh_reviewer_id when 'CEO' then c.ceo_reviewer_id else c.hr_reviewer_id end;
  update public.hr_probation_cycles
     set dh_reviewer_id = case when p_role = 'DH' then t.id else dh_reviewer_id end,
         ceo_reviewer_id = case when p_role = 'CEO' then t.id else ceo_reviewer_id end,
         hr_reviewer_id = case when p_role = 'HR' then t.id else hr_reviewer_id end, updated_at = now()
   where id = c.id returning * into c;
  update public.hr_probation_cycles
     set config_issue = nullif(array_to_string(array_remove(array_remove(array[case when dh_reviewer_id is null then 'NO_DEPARTMENT_HEAD' end,
                                                                         case when ceo_reviewer_id is null then 'NO_CEO' end], null), null), ','), '')
   where id = c.id and cycle_type = 'INTERNSHIP' returning * into c;
  select * into c from public.hr_probation_cycles where id = p_cycle;
  -- an unsubmitted draft of the previous reviewer is handed over (kept, with its author)
  insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason, changed_by)
  values (c.id, c.review_round, p_role, v_old, t.id, left(btrim(p_reason), 500), auth.uid());
  perform private.notify_once(t.id, 'EMPLOYEE_REVIEW_ASSIGNED', case when c.cycle_type = 'INTERNSHIP' then 'Internship review' else 'Confirmation review' end ||
    ' assigned to you: ' || c.employee_name, 'Please submit your evaluation before ' || to_char(c.probation_end, 'DD Mon YYYY') || '.',
    'hr_review', c.id, jsonb_build_object('cycleId', c.id, 'role', p_role), 'urgent');
  perform private.write_audit('EMPLOYEE_REVIEW_REASSIGNED', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'role', p_role, 'from', v_old, 'to', t.id));
  return public.hr_review_detail(c.id);
end $$;
revoke all on function public.hr_review_reassign(uuid, text, uuid, text) from public, anon;
grant execute on function public.hr_review_reassign(uuid, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The decision: confirming no longer waits for Department Head / CEO reports (HR only). Internship decisions still need both reports.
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
  -- HR only: the HR Department Head / Team Head, Department HR or the Super Admin (private.rv_can_decide). The employee's own Department Head,
  -- who still sees and may close the record (can_confirm_probation), no longer confirms.
  if not (private.can_confirm_probation(c.id) and private.rv_can_decide(c)) then
    raise exception 'FORBIDDEN: Only the HR lead, the department''s HR or the Super Admin can confirm an employee, and nobody can confirm themselves.' using errcode = '42501';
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
create or replace function public.hr_review_decide(p_cycle uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_dec text := upper(coalesce(p ->> 'decision', ''));
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_missing boolean;
  v_exc boolean := coalesce((p ->> 'exceptional')::boolean, false);
  v_new date;
  v_next date;
  v_eff date;
  v_hr jsonb := p -> 'hrEvaluation';
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.id is null or not private.rv_can_view(c) then raise exception 'NOT_FOUND: Review not found.' using errcode = 'P0001'; end if;
  if not private.rv_can_decide(c) then
    raise exception 'FORBIDDEN: Only the HR Department Head / Team Head, the department''s HR or the Super Admin record the final decision.' using errcode = '42501';
  end if;
  if c.status not in ('PENDING', 'ON_HOLD') then raise exception 'CONFLICT: This review is already decided.' using errcode = 'P0001'; end if;
  if c.cycle_type = 'PROBATION' and v_dec not in ('CONFIRM', 'EXTEND', 'NOT_CONFIRM', 'HOLD')
     or c.cycle_type = 'INTERNSHIP' and v_dec not in ('COMPLETE', 'CONVERT', 'EXTEND', 'NOT_CONTINUE', 'HOLD') then
    raise exception 'VALIDATION_ERROR: Choose a decision.' using errcode = 'P0001';
  end if;
  if length(v_reason) < 10 then raise exception 'VALIDATION_ERROR: Give the reasons for the decision (10 characters at least).' using errcode = 'P0001'; end if;
  if v_dec in ('NOT_CONFIRM', 'NOT_CONTINUE') and length(v_reason) < 30 then
    raise exception 'VALIDATION_ERROR: A decision not to confirm needs a detailed reason (30 characters at least).' using errcode = 'P0001';
  end if;
  if not exists (select 1 from private.hr_mail_employees() m where m.employee_key = c.employee_key and m.is_active) and v_dec not in ('HOLD') then
    raise exception 'VALIDATION_ERROR: This employee is no longer active. Close the review instead.' using errcode = 'P0001';
  end if;

  -- both management reports first (Hold needs none); otherwise an exceptional decision with a reason, by the HR Department Head / Super Admin
  -- (a probation confirmation is HR's decision alone: no management report is needed)
  v_missing := c.cycle_type = 'INTERNSHIP' and (private.rv_report_status(c, 'DH') <> 'SUBMITTED' or private.rv_report_status(c, 'CEO') <> 'SUBMITTED');
  if v_dec <> 'HOLD' and v_missing then
    if not v_exc then
      raise exception 'CONFLICT: The Department Head and CEO reports are both needed before the final decision.' using errcode = 'P0001';
    end if;
    if not private.rv_can_decide_exception() then
      raise exception 'FORBIDDEN: Only the HR Department Head or the Super Admin can decide with a management report missing.' using errcode = '42501';
    end if;
    if length(v_reason) < 30 then
      raise exception 'VALIDATION_ERROR: Document why the decision is taken without both reports (30 characters at least).' using errcode = 'P0001';
    end if;
  else
    v_exc := false;
  end if;

  -- HR's own evaluation of this round is saved with the decision (submitted)
  if v_hr is not null and jsonb_typeof(v_hr) = 'object' then
    perform set_config('app.hr_review_decide', 'on', true);
    insert into public.hr_review_evaluations as x (cycle_id, round, reviewer_role, reviewer_id, status, ratings, answers, recommendation, submitted_at, version)
    values (c.id, c.review_round, 'HR', auth.uid(), 'SUBMITTED', coalesce(v_hr -> 'ratings', '{}'::jsonb), coalesce(v_hr -> 'answers', '{}'::jsonb),
            v_dec, now(), 1)
    on conflict (cycle_id, round, reviewer_role) do update
       set reviewer_id = auth.uid(), status = 'SUBMITTED', ratings = excluded.ratings, answers = excluded.answers, recommendation = excluded.recommendation,
           submitted_at = now(), version = x.version + 1, updated_at = now();
    insert into public.hr_review_evaluation_versions (evaluation_id, version, snapshot, submitted_by)
    select e.id, e.version, jsonb_build_object('ratings', e.ratings, 'answers', e.answers, 'recommendation', e.recommendation), auth.uid()
      from public.hr_review_evaluations e where e.cycle_id = c.id and e.round = c.review_round and e.reviewer_role = 'HR'
    on conflict do nothing;
  end if;

  insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, exceptional, decided_by)
  values (c.id, c.review_round, v_dec, left(v_reason, 4000), p - 'hrEvaluation' - 'reason' - 'decision', v_exc, auth.uid());

  if v_dec = 'CONFIRM' then
    v_eff := case when p ->> 'effectiveDate' ~ '^\d{4}-\d{2}-\d{2}$' then (p ->> 'effectiveDate')::date else c.probation_end end;
    update public.hr_probation_cycles set status = 'PENDING', review_started_at = coalesce(review_started_at, now()) where id = c.id;
    perform set_config('app.hr_review_decide', 'on', true);
    perform public.hr_confirm_probation(c.id, v_eff, left(v_reason, 500));
    perform set_config('app.hr_review_decide', '', true);
    update public.hr_probation_cycles
       set decision = 'CONFIRM', decision_reason = left(v_reason, 4000), decided_by = auth.uid(), decided_at = now(), decision_exceptional = v_exc
     where id = c.id returning * into c;
    perform private.rv_tell(c, 'Employee confirmation approved: ' || c.employee_name,
      'Effective ' || to_char(v_eff, 'DD Mon YYYY') || '. The confirmation e-mail is sent once the probation period is over.');
  elsif v_dec = 'EXTEND' then
    v_new := case when p ->> 'newDate' ~ '^\d{4}-\d{2}-\d{2}$' then (p ->> 'newDate')::date
                  when coalesce(p ->> 'extensionMonths', '') ~ '^([1-9]|1[0-2])$' then (c.probation_end + make_interval(months => (p ->> 'extensionMonths')::int))::date end;
    if v_new is null then raise exception 'VALIDATION_ERROR: Give the extension (months) or the revised date.' using errcode = 'P0001'; end if;
    if length(btrim(coalesce(p ->> 'expectations', ''))) < 10 then
      raise exception 'VALIDATION_ERROR: Record the improvement expected during the extension.' using errcode = 'P0001';
    end if;
    c := private.rv_extend(c.id, v_new, v_reason, p ->> 'expectations');
    update public.hr_probation_cycles set decision = 'EXTEND', decision_reason = left(v_reason, 4000), decided_by = auth.uid(), decided_at = now(),
           decision_exceptional = v_exc where id = c.id returning * into c;
    perform private.rv_tell(c, case when c.cycle_type = 'INTERNSHIP' then 'Internship extended: ' else 'Probation extended: ' end || c.employee_name,
      'New review date ' || to_char(c.probation_end, 'DD Mon YYYY') || '. A new evaluation will be requested before it.');
  elsif v_dec in ('NOT_CONFIRM', 'NOT_CONTINUE') then
    update public.hr_probation_cycles
       set status = case v_dec when 'NOT_CONFIRM' then 'NOT_CONFIRMED' else 'NOT_CONTINUED' end, decision = v_dec, decision_reason = left(v_reason, 4000),
           decided_by = auth.uid(), decided_at = now(), decision_exceptional = v_exc, updated_at = now()
     where id = c.id returning * into c;
    -- the employee's account and HR record are NOT changed here: any exit follows the existing offboarding process
    perform private.rv_tell(c, case when v_dec = 'NOT_CONFIRM' then 'Not confirmed: ' else 'Internship not continued: ' end || c.employee_name,
      'Recorded by HR. Any exit follows the employee offboarding process; nothing was changed on the account.');
  elsif v_dec = 'HOLD' then
    v_next := case when p ->> 'nextReviewDate' ~ '^\d{4}-\d{2}-\d{2}$' then (p ->> 'nextReviewDate')::date end;
    if v_next is null or v_next <= private.hr_today() or v_next > private.hr_today() + 180 then
      raise exception 'VALIDATION_ERROR: Choose the next review date (within 180 days).' using errcode = 'P0001';
    end if;
    update public.hr_probation_cycles
       set status = 'ON_HOLD', decision = 'HOLD', decision_reason = left(v_reason, 4000), decided_by = auth.uid(), decided_at = now(),
           hold_next_review = v_next,
           hold_owner = coalesce(case when p ->> 'ownerId' ~* '^[0-9a-f-]{36}$' then (p ->> 'ownerId')::uuid end, auth.uid()), updated_at = now()
     where id = c.id returning * into c;
  else
    -- COMPLETE / CONVERT: the internship outcomes (20270312000500, Phase 4)
    c := private.rv_internship_outcome(c.id, v_dec, p, v_reason, v_exc);
  end if;

  perform private.write_audit('EMPLOYEE_REVIEW_DECIDED', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'decision', v_dec, 'round', c.review_round, 'exceptional', v_exc));
  return public.hr_review_detail(c.id);
end $$;
revoke all on function public.hr_review_decide(uuid, jsonb) from public, anon;
grant execute on function public.hr_review_decide(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. HR's Confirm button (Employee Confirmations). One press confirms the existing cycle; nothing else is created.
--    Pending, Overdue, In review and On hold cycles can be confirmed. The due date and joining date stay as they are; the overdue history is kept
--    (decision details wasOverdue / daysOverdue, and confirmedDaysLate on the row). A second press (double click, retry) changes nothing.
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
  if not private.rv_can_decide(c) then
    raise exception 'FORBIDDEN: Only the HR lead, the department''s HR or the Super Admin can confirm an employee, and nobody can confirm themselves.' using errcode = '42501';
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
-- 8. Open probation cycles no longer wait for a Department Head / CEO: drop the "reviewer missing" flag they carried (internships keep theirs)
-- ---------------------------------------------------------------------------
update public.hr_probation_cycles set config_issue = null
 where cycle_type = 'PROBATION' and status in ('PENDING', 'ON_HOLD') and config_issue is not null;

notify pgrst, 'reload schema';

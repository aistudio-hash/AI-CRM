-- =============================================================================
-- Internship Reviews: HR only (Operations Heads / CEOs, Department Heads, Team Leads, Team Members and every other non-HR role: no access).
-- Run after 20270402000100_crocodial_account_filters.sql. Safe to run twice (create or replace function and one idempotent update).
-- Nothing is deleted: every internship cycle, evaluation, assignment, extension, e-mail and log row stays as it is (history).
--
-- Before: an internship review cycle (hr_probation_cycles.cycle_type = 'INTERNSHIP') was assigned to the intern's Department Head and CEO, who saw it
-- in "Internship Reviews" on their own dashboard, got its reminders and e-mails, could open it (also any Department Head / CEO covering the
-- intern's department), and HR's final decision waited for their two reports. Employee confirmations (PROBATION) were already HR-only (20270321000100).
-- Now, for INTERNSHIP cycles only (confirmations are unchanged):
--   * private.rv_can_view: HR only (private.rv_is_hr_for: HR staff, the department's own HR, never the intern). Every review function checks it
--     first, so hr_review_detail / hr_review_save / hr_review_return / hr_review_start / hr_review_decide / hr_reviews_list refuse or hide an
--     internship from anyone else (NOT_FOUND, nothing revealed), whatever URL or API request is used;
--   * hr_review_my_queue (the head's "Internship Reviews" page) lists nothing a caller may not open;
--   * private.rv_assign assigns no Department Head / CEO reviewer (only the HR reviewer); no "reviewer missing" issue is raised for them;
--   * private.rv_remind sends the T-10 / T-4 reminders (e-mail through the existing queue and Resend, in-app) to HR only;
--   * hr_review_reassign refuses the Department Head / CEO roles; hr_review_decide no longer waits for their reports;
--   * hr_reviews_list: the "pending Department Head / CEO report" cards and filters are always empty.
-- The intern management functions (hr/internships/*, 20270320000100: dates, default 3-month due date, manual due date, Confirm, Resend Mail,
-- overdue) were already limited to the HR intern managers (private.is_intern_manager) and are not changed.
-- =============================================================================

-- 1. Who may open a cycle: an internship, HR only; a confirmation, as before (HR, its reviewers, the covering Department Heads / CEOs)
create or replace function private.rv_can_view(c public.hr_probation_cycles)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when c.cycle_type = 'INTERNSHIP' then private.rv_is_hr_for(c) else coalesce(c.profile_id is distinct from auth.uid() and (
    private.rv_is_hr_for(c)
    or auth.uid() in (c.dh_reviewer_id, c.ceo_reviewer_id)
    or exists (select 1 from public.hr_review_evaluations e where e.cycle_id = c.id and e.reviewer_id = auth.uid())
    or exists (select 1 from public.profiles me
                where me.id = auth.uid() and me.status = 'ACTIVE' and me.role = 'DEPARTMENT_HEAD' and c.department_id is not null
                  and ((me.is_operations_head and private.scope_covers(me.id, c.department_id,
                          (select private.leave_employee_division(c.profile_id))))
                    or (not me.is_operations_head and private.head_covers(me.id, private.base_department(c.department_id),
                          (select p.team_id from public.profiles p where p.id = c.profile_id)))))), false) end
$$;
revoke all on function private.rv_can_view(public.hr_probation_cycles) from public, anon, authenticated;

-- 2. The reviewers: HR only, for every cycle (an internship no longer gets a Department Head / CEO reviewer)
create or replace function private.rv_assign(p_cycle uuid)
returns public.hr_probation_cycles language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_hr uuid;
  v_issue text[] := '{}';
begin
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.hr_reviewer_id is null then
    select p.id into v_hr from public.profiles p join public.departments d on d.id = p.department_id
     where d.slug = 'hr' and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.id is distinct from c.profile_id order by p.created_at limit 1;
    if v_hr is not null then
      insert into public.hr_review_assignments (cycle_id, round, reviewer_role, from_id, to_id, reason)
      values (c.id, c.review_round, 'HR', null, v_hr, 'Assigned automatically (HR Department Head).');
    end if;
    c.hr_reviewer_id := v_hr;
  end if;
  update public.hr_probation_cycles
     set hr_reviewer_id = c.hr_reviewer_id,
         config_issue = nullif(array_to_string(v_issue, ','), ''),
         review_started_at = coalesce(review_started_at, now()),
         designation = coalesce(private.hr_designation(c.profile_id, c.hr_record_id), designation),
         employment_type = coalesce((select h.status from public.hr_employees h where h.id = c.hr_record_id), employment_type),
         updated_at = now()
   where id = c.id returning * into c;
  return c;
end $$;
revoke all on function private.rv_assign(uuid) from public, anon, authenticated;

-- 3. Reminders: HR only (an internship's Department Head / CEO are no longer written to)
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
  -- the recipients: HR only (the HR copy addresses), for confirmations and internships
  for r in
    select 'HR'::text as role, n.email, n.name, (select p.id from public.profiles p where lower(p.email) = n.email and p.status = 'ACTIVE' limit 1) as pid
      from private.hr_notify_recipients() n where n.email is distinct from c.employee_email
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
          when r.role = 'HR' then 'The internship review is due on ' || to_char(c.probation_end, 'DD Mon YYYY') || '. Open it in Internship Reviews.'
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

-- 4. HR's list: no "pending Department Head / CEO report" any more (the counts and the filter are empty)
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
      'pendingDh', 0,
      'pendingCeo', 0,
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

-- 5. The Department Head's / CEO's own queue: only what the caller may open (an internship: nothing for a non-HR person)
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
     where auth.uid() in (c.dh_reviewer_id, c.ceo_reviewer_id) and c.profile_id is distinct from auth.uid() and c.cycle_type = 'INTERNSHIP' and private.rv_can_view(c)
       and (c.status in ('PENDING', 'ON_HOLD') or c.updated_at > now() - interval '120 days')), '[]'::jsonb));
end $$;
revoke all on function public.hr_review_my_queue() from public, anon;
grant execute on function public.hr_review_my_queue() to authenticated;

-- 6. Reassigning: a Department Head / CEO reviewer is refused for every cycle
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
  if p_role in ('DH', 'CEO') then
    raise exception 'CONFLICT: Confirmations and internship reviews are handled by HR only. No Department Head or CEO reviewer is assigned.' using errcode = 'P0001';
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

-- 7. HR's final decision: no Department Head / CEO report is waited for (an internship is HR's decision alone, like a confirmation)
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
  v_missing := false;   -- 20270416000100: internship reviews are HR-only, like confirmations: no management report is waited for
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

-- 8. Open internship cycles no longer report a missing Department Head / CEO reviewer (the reviewer ids stay as history)
update public.hr_probation_cycles set config_issue = null
 where cycle_type = 'INTERNSHIP' and status in ('PENDING', 'ON_HOLD') and config_issue is not null;

notify pgrst, 'reload schema';

-- =============================================================================
-- HR: Extend probation (Employee Confirmations > Extend)
--
-- Problem: HR could only Confirm an employee whose probation was running out. There was no one-click way to extend it by 15 / 30 / 60 / 90 days
-- or to a chosen date (the Department-Head decision "Extend" needed a full review form and was not offered to HR staff on the confirmation list).
--
-- Change:
--   1. public.hr_review_extend(cycle, days, new date, reason, expected end): extends ONE probation cycle. It reuses the existing extension engine
--      (private.rv_extend): the due date moves, the review round goes up, the original date and every report stay, the old reminders are dropped,
--      a row is written to hr_review_extensions (the history: old date, new date, reason, who, when) and to hr_review_decisions, an audit entry
--      EMPLOYEE_PROBATION_EXTENDED is written, the HR people are told in the app, and ONE e-mail is queued for the employee with the revised date.
--      Who may extend: exactly who may press Confirm (private.rv_can_confirm, 20270420000100); never one's own probation; never an internship.
--      The cycle stays PENDING, so the employee stays eligible for confirmation; overdue is worked out from the new date (private.rv_overall).
--   2. The e-mail queue learns the kind PROBATION_EXTENDED_EMPLOYEE, and the per-cycle sender (used right after the click) sends it.
--
-- Safe to run twice. The code works before this is run (the Extend button is simply refused by the API until then) and this works with the old code.
-- =============================================================================

alter table public.hr_email_events drop constraint if exists hr_email_events_kind_check;
alter table public.hr_email_events add constraint hr_email_events_kind_check
  check (kind in ('BIRTHDAY', 'ANNIVERSARY', 'PROBATION_REMINDER_EMPLOYEE', 'PROBATION_REMINDER_HR', 'PROBATION_OVERDUE_HR',
                  'CONFIRMATION_EMPLOYEE', 'CONFIRMATION_HR', 'REVIEW_FIRST', 'REVIEW_SECOND', 'PERFORMANCE_REVIEW_MEETING',
                  'INTERNSHIP_ASSIGNED', 'INTERNSHIP_DUE_SOON', 'INTERNSHIP_OVERDUE', 'INTERNSHIP_EXTENDED', 'INTERNSHIP_COMPLETED',
                  'PROBATION_EXTENDED_EMPLOYEE'));

-- The immediate sender of one cycle (the click) now also picks up the extension e-mail. Same body as 20270223000100, one more kind.
create or replace function public.hr_email_claim_cycle(p_cycle uuid, p_mode text default 'live', p_lease_seconds integer default 600, p_only_recipients text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_ids from (
    select ev.id from public.hr_email_events ev
     where ev.cycle_id = p_cycle and ev.kind in ('CONFIRMATION_EMPLOYEE', 'CONFIRMATION_HR', 'PROBATION_EXTENDED_EMPLOYEE')
       and ev.send_after <= now()
       and (p_only_recipients is null or lower(ev.recipient_email) = any (p_only_recipients))
       and ((ev.status in ('PENDING', 'RETRY') and ev.next_attempt_at <= now())
         or (p_mode = 'live' and ev.status = 'DRY_RUN')
         or (ev.status = 'SENDING' and ev.locked_until < now()))
     order by (ev.kind in ('CONFIRMATION_EMPLOYEE', 'PROBATION_EXTENDED_EMPLOYEE')) desc, ev.send_after
     limit 20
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
revoke all on function public.hr_email_claim_cycle(uuid, text, integer, text[]) from public, anon, authenticated;
grant execute on function public.hr_email_claim_cycle(uuid, text, integer, text[]) to service_role;

-- ---------------------------------------------------------------------------
-- Extend a probation cycle. Give p_days (1 to 365) OR p_new_date (after the current end, at most 12 months later).
-- p_expected_end is the end date the screen showed: if it moved meanwhile (someone else extended or confirmed), nothing is changed.
-- The same person pressing twice (double click, retry) gets the first result back with duplicate = true, and nothing more is written or sent.
-- ---------------------------------------------------------------------------
create or replace function public.hr_review_extend(p_cycle uuid, p_days integer default null, p_new_date date default null,
                                                   p_reason text default null, p_expected_end date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hr_probation_cycles;
  v_today date := private.hr_today();
  v_old date;
  v_new date;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_before text;
  v_wasoverdue boolean;
  v_email text;
  v_contact public.profiles;
  v_round integer;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select * into c from public.hr_probation_cycles where id = p_cycle for update;
  if c.id is null or not private.rv_can_view(c) then raise exception 'NOT_FOUND: Confirmation not found.' using errcode = 'P0001'; end if;
  if c.cycle_type <> 'PROBATION' then
    raise exception 'CONFLICT: An internship is extended in the internship review, not here.' using errcode = 'P0001';
  end if;
  if not private.rv_can_confirm(c) then
    raise exception 'FORBIDDEN: Only HR can extend a probation period, and nobody can extend their own.' using errcode = '42501';
  end if;

  -- the same extension pressed twice by the same person: return it again, change nothing
  if p_expected_end is not null and exists (
       select 1 from public.hr_review_extensions x
        where x.cycle_id = c.id and x.old_end = p_expected_end and x.new_end = c.probation_end and x.decided_by = auth.uid()
          and x.created_at > now() - interval '5 minutes') then
    return public.hr_review_detail(c.id) || jsonb_build_object('duplicate', true);
  end if;

  if c.status in ('CONFIRMING', 'APPROVED') then
    raise exception 'CONFLICT: This employee is already confirmed, so the probation can no longer be extended.' using errcode = 'P0001';
  end if;
  if c.status not in ('PENDING', 'ON_HOLD') then
    raise exception 'CONFLICT: This confirmation was already decided (%). It cannot be extended.', lower(replace(c.status, '_', ' ')) using errcode = 'P0001';
  end if;
  if p_expected_end is not null and p_expected_end is distinct from c.probation_end then
    raise exception 'CONFLICT: The probation end date changed to % since you opened this. Reload the page and try again.', to_char(c.probation_end, 'DD Mon YYYY') using errcode = 'P0001';
  end if;

  v_old := c.probation_end;
  if (p_days is null) = (p_new_date is null) then
    raise exception 'VALIDATION_ERROR: Choose an extension (15, 30, 60 or 90 days) or a revised end date.' using errcode = 'P0001';
  end if;
  if p_days is not null and (p_days < 1 or p_days > 365) then
    raise exception 'VALIDATION_ERROR: The extension must be between 1 and 365 days.' using errcode = 'P0001';
  end if;
  v_new := coalesce(p_new_date, v_old + p_days);
  if v_new <= v_old or v_new > (v_old + interval '12 months')::date then
    raise exception 'VALIDATION_ERROR: The revised end date must be after % and within 12 months of it.', to_char(v_old, 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  if length(v_reason) < 5 then
    raise exception 'VALIDATION_ERROR: Give the reason for the extension (5 characters at least).' using errcode = 'P0001';
  end if;

  v_before := private.rv_overall(c);
  v_wasoverdue := v_old < v_today;
  v_round := c.review_round;

  insert into public.hr_review_decisions (cycle_id, round, decision, reason, details, decided_by)
  values (c.id, v_round, 'EXTEND', left(v_reason, 4000),
          jsonb_build_object('source', 'HR_EXTEND', 'previousStatus', v_before, 'wasOverdue', v_wasoverdue, 'oldEnd', v_old, 'newEnd', v_new,
                             'days', v_new - v_old), auth.uid());

  -- the existing engine: next round, new date, history row (old date, new date, reason, who, when), old reminders dropped
  c := private.rv_extend(c.id, v_new, left(v_reason, 4000), null);
  update public.hr_probation_cycles
     set decision = 'EXTEND', decision_reason = left(v_reason, 4000), decided_by = auth.uid(), decided_at = now(), decision_exceptional = false
   where id = c.id returning * into c;

  -- one e-mail to the employee with the revised date (the key holds the round, so it is never queued twice for the same extension)
  select m.email into v_email from private.hr_mail_employees() m where m.employee_key = c.employee_key limit 1;
  v_email := coalesce(nullif(lower(btrim(coalesce(v_email, ''))), ''), nullif(lower(btrim(coalesce(c.employee_email, ''))), ''));
  select * into v_contact from public.profiles where id = auth.uid();
  perform private.hr_enqueue('PROBATION_EXTENDED_EMPLOYEE:' || c.id || ':' || v_round, 'PROBATION_EXTENDED_EMPLOYEE', c.employee_key, c.profile_id, c.id,
    v_email, c.employee_name,
    jsonb_build_object('employeeName', c.employee_name, 'employeeCode', c.employee_code, 'department', coalesce(c.department_name, ''),
                       'joiningDate', c.joining_date, 'probationEndDate', v_new, 'previousDueDate', v_old, 'extensionDays', v_new - v_old,
                       'cycleType', 'PROBATION', 'hrName', coalesce(v_contact.full_name, 'HR Team'), 'hrEmail', coalesce(v_contact.email, '')),
    v_today, now());

  perform private.rv_tell(c, 'Probation extended: ' || c.employee_name,
    'New confirmation date ' || to_char(v_new, 'DD Mon YYYY') || ' (was ' || to_char(v_old, 'DD Mon YYYY') || '). The employee remains eligible for confirmation.');
  perform private.write_audit('EMPLOYEE_PROBATION_EXTENDED', 'hr_review', c.id, c.department_id, null,
    jsonb_build_object('employee', c.employee_name, 'oldEnd', v_old, 'newEnd', v_new, 'days', v_new - v_old, 'round', c.review_round,
                       'before', v_before, 'wasOverdue', v_wasoverdue, 'reason', left(v_reason, 500)));
  return public.hr_review_detail(c.id) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.hr_review_extend(uuid, integer, date, text, date) from public, anon;
grant execute on function public.hr_review_extend(uuid, integer, date, text, date) to authenticated;

notify pgrst, 'reload schema';

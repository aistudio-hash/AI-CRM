-- =============================================================================
-- Stop the expense e-mails to Department Heads (the owner's decision, 2026-12-10).
--
-- Since 20261209000400_expense_allocations.sql, every manual expense allocated to a department queued an EXPENSE_ADDED e-mail to that
-- department's Department Head(s) (trigger expense_allocations_mail -> private.tg_expense_allocation_mail -> private.finance_mail_queue).
-- The owner does not want any message to the head when an expense is added. (There never was a WhatsApp for expenses.)
--
--  1. The trigger is dropped: adding or editing an expense, by any screen, queues nothing.
--  2. Expense e-mails still waiting are cancelled, so the sender never sends them later: QUEUED rows, and SENDING rows whose lease has expired
--     (the sender would pick those up again). A row being sent at this very moment is left to finish: cancelling it could make the log say
--     CANCELLED for an e-mail that went out.
--  3. No old expense e-mail can go out later: Accounts' "Send again" refuses one (accounts_finance_mail_retry) and the log no longer offers
--     it (accounts_finance_mail_list: canRetry), and the sender never picks one up (finance_mail_claim), even one put back in the queue or one
--     whose send was in progress during this migration and came back for a retry. These three are copies of their definitions in
--     20261209000300_finance_department_mail.sql (the latest), each with only the expense guard added.
--  4. Nothing else changes: the payment e-mails (PAYMENT_RECORDED / PAYMENT_VERIFIED), private.finance_mail_queue, the sender and the
--     Accounts e-mail log (old expense rows stay as they were). private.tg_expense_allocation_mail() is left in place, unused.
--
-- Nothing is deleted. Safe to run twice. Run after 20270427000200_crocodial_lead_events.sql.
-- =============================================================================

drop trigger if exists expense_allocations_mail on public.expense_allocations;

update public.finance_mail_events
   set status = 'CANCELLED', detail = 'Expense e-mails to Department Heads were switched off.', locked_until = null, updated_at = now()
 where kind = 'EXPENSE_ADDED'
   and (status = 'QUEUED' or (status = 'SENDING' and (locked_until is null or locked_until < now())));

-- the sender: never claims an expense e-mail
create or replace function public.finance_mail_claim(p_limit integer default 10, p_mode text default 'live', p_lease_seconds integer default 600, p_only_recipients text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_ids from (
    select e.id from public.finance_mail_events e
     where ((e.status = 'QUEUED' and e.next_attempt_at <= now()) or (e.status = 'SENDING' and e.locked_until < now()))
       and e.kind <> 'EXPENSE_ADDED'   -- 20270428000100: expense e-mails are never sent any more
       and (p_only_recipients is null or lower(e.recipient_email) = any (p_only_recipients))
     order by e.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 10), 50))
     for update skip locked) x;
  update public.finance_mail_events
     set status = 'SENDING', attempts = attempts + 1, locked_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 600), 1800))), updated_at = now()
   where id = any (v_ids);
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'attempts', e.attempts, 'to', e.recipient_email, 'toName', e.recipient_name,
                     'payload', e.payload) order by e.next_attempt_at)
                     from public.finance_mail_events e where e.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.finance_mail_claim(integer, text, integer, text[]) from public, anon, authenticated;
grant execute on function public.finance_mail_claim(integer, text, integer, text[]) to service_role;

-- Accounts' e-mail log: no "Send again" for an expense e-mail
create or replace function public.accounts_finance_mail_list(p_status text default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_accounts_staff();
  if p_status is not null and p_status not in ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'NO_RECIPIENT', 'CANCELLED') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from public.finance_mail_events group by status) x),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'status', e.status, 'detail', e.detail, 'attempts', e.attempts, 'department', d.name, 'departmentId', e.department_id,
        'recipient', e.recipient_name, 'to', e.recipient_email, 'sentAt', e.sent_at, 'createdAt', e.created_at,
        'customer', e.payload ->> 'customer', 'amount', case when e.kind = 'EXPENSE_ADDED' then e.payload -> 'allocated' else e.payload -> 'amount' end,
        'canRetry', e.status in ('FAILED', 'SKIPPED', 'NO_RECIPIENT') and e.kind <> 'EXPENSE_ADDED') order by e.created_at desc)
        from (select * from public.finance_mail_events x where p_status is null or x.status = p_status order by x.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) e
        join public.departments d on d.id = e.department_id), '[]'::jsonb));
end $$;
revoke all on function public.accounts_finance_mail_list(text, integer) from public, anon;
grant execute on function public.accounts_finance_mail_list(text, integer) to authenticated;

-- "Send again": refused for an expense e-mail
create or replace function public.accounts_finance_mail_retry(p_event uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.finance_mail_events;
  n integer;
begin
  perform private.require_accounts_staff();
  select * into e from public.finance_mail_events where id = p_event for update;
  if e.id is null then
    raise exception 'NOT_FOUND: E-mail not found.' using errcode = 'P0001';
  end if;
  if e.kind = 'EXPENSE_ADDED' then
    raise exception 'CONFLICT: Expense e-mails to Department Heads were switched off. This one stays in the log but cannot be sent again.' using errcode = 'P0001';
  end if;
  if e.status = 'NO_RECIPIENT' then
    -- look for a Department Head again; this row is closed once there is one
    n := private.finance_mail_queue(e.kind, e.department_id, e.customer_id, e.event_token || '#retry', e.payload, e.payload ->> 'division');
    if n = 0 then
      raise exception 'CONFLICT: The department still has no active Department Head with a valid e-mail address.' using errcode = 'P0001';
    end if;
    update public.finance_mail_events set status = 'CANCELLED', detail = 'A Department Head was found; the e-mail was queued again.', updated_at = now() where id = e.id;
    return jsonb_build_object('queued', n);
  elsif e.status in ('FAILED', 'SKIPPED') then
    update public.finance_mail_events set status = 'QUEUED', attempts = 0, next_attempt_at = now(), locked_until = null, detail = null, updated_at = now() where id = e.id;
    return jsonb_build_object('queued', 1);
  end if;
  raise exception 'CONFLICT: Only a failed, unsent or recipient-less e-mail can be sent again.' using errcode = 'P0001';
end $$;
revoke all on function public.accounts_finance_mail_retry(uuid) from public, anon;
grant execute on function public.accounts_finance_mail_retry(uuid) to authenticated;

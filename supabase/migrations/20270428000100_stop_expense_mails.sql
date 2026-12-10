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
--  3. Nothing else changes: the payment e-mails (PAYMENT_RECORDED / PAYMENT_VERIFIED), private.finance_mail_queue, the sender and the
--     Accounts e-mail log (old expense rows stay as they were). private.tg_expense_allocation_mail() is left in place, unused.
--
-- Nothing is deleted. Safe to run twice. Run after 20270427000200_crocodial_lead_events.sql.
-- =============================================================================

drop trigger if exists expense_allocations_mail on public.expense_allocations;

update public.finance_mail_events
   set status = 'CANCELLED', detail = 'Expense e-mails to Department Heads were switched off.', locked_until = null, updated_at = now()
 where kind = 'EXPENSE_ADDED'
   and (status = 'QUEUED' or (status = 'SENDING' and (locked_until is null or locked_until < now())));

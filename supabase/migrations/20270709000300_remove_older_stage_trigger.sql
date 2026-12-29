-- =============================================================================
-- Sales stages: remove the trigger of the older version, on a database that ran both.
--
-- WHY: 20270529000100_sales_stage_history.sql (on main) records every change of stage with its own triggers. An older version of the same feature,
-- 20270617000100_lead_sales_stage.sql (staging only, never on main), was also run on some databases. Its trigger customers_sales_stage writes to a
-- column "reason" that main's lead_stage_history does not have, so every save that changes a lead's status or stage, or turns it into a
-- potential client or a customer, stops with: column "reason" of relation "lead_stage_history" does not exist.
--
-- WHAT THIS DOES (no row is changed or deleted; nothing happens on a database that never ran the older version, except the wider check):
--   * drops that one trigger. main's triggers (customers_stage_history_ins / _upd) stay and keep the history.
--   * the older version also replaced the allowed values of customers.sales_stage: main's 'NEW_LEAD' was refused. Both lists are allowed now, because
--     the older trigger has written its own values ('NEW', 'WON', 'LOST') on leads added since. private.sales_stage_of ignores those and works the
--     stage out from the lead's status, so the screens show the right stage without changing any lead.
-- Its functions and columns (set_lead_sales_stage, lead_sales_stage_get, sales_stage_at, loss_reason) are left alone: main does not use them.
--
-- Run after 20270529000100_sales_stage_history.sql. Safe to run twice. Rollback: none needed (the older trigger cannot work beside main's table).
-- =============================================================================
drop trigger if exists customers_sales_stage on public.customers;

alter table public.customers
  drop constraint if exists customers_sales_stage_check,
  add constraint customers_sales_stage_check check (sales_stage is null or sales_stage in
    ('NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION',
     'NEW', 'WON', 'LOST'));

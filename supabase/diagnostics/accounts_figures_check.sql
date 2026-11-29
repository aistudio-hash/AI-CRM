-- Accounts figures check.  READ-ONLY: one SELECT, changes nothing. Paste the whole file into the Supabase SQL editor and press Run.
-- Shows the real numbers that BOTH the Super Admin Overview and Super Admin > Departments > Accounts Department are built from
-- (verified payments, recorded expenses, customers, requests waiting for Accounts), straight from the tables.
-- Compare the "value" column with what each screen shows. They must match. No customer names, phone numbers or e-mails are shown.
-- "This month" follows the database's own date (current_date), exactly like the Overview.

with m as (select date_trunc('month', current_date)::date as month_start),
inc as (select p.amount, p.paid_at::date as paid_on, p.department_id from private.verified_income_attributed() p),
exps as (select e.id, e.amount, e.expense_date, e.payment_status from public.department_expenses e)
select * from (
  select 1 as sort, 'Company' as section, 'Customers and leads (all except lost)' as figure,
         (select count(*) from public.customers where lifecycle_stage <> 'LOST')::numeric as value
  union all
  select 2, 'Company', 'Income this month (verified payments)', (select coalesce(sum(amount), 0) from inc, m where paid_on >= m.month_start)
  union all
  select 3, 'Company', 'Expenses this month (recorded)', (select coalesce(sum(amount), 0) from exps, m where expense_date >= m.month_start)
  union all
  select 4, 'Company', 'Net this month (income minus expenses)',
         (select coalesce(sum(amount), 0) from inc, m where paid_on >= m.month_start) - (select coalesce(sum(amount), 0) from exps, m where expense_date >= m.month_start)
  union all
  select 5, 'Company', 'Awaiting confirmation (requests Accounts has not answered)', (select count(*) from public.payment_requests where status = 'PENDING')::numeric
  union all
  select 6, 'Company', 'Total gross income (all verified payments)', (select coalesce(sum(amount), 0) from inc)
  union all
  select 7, 'Company', 'Total expenses (all recorded)', (select coalesce(sum(amount), 0) from exps)
  union all
  select 8, 'Company', 'Total net earnings (income minus expenses)', (select coalesce(sum(amount), 0) from inc) - (select coalesce(sum(amount), 0) from exps)
  union all
  select 9, 'Company', 'Payments waiting for verification (NOT income)', (select count(*) from public.customer_payments where status = 'PENDING')::numeric
  union all
  -- every department that earns revenue: its own verified income, and the part of each expense allocated to it
  select 100 + row_number() over (order by d.name), 'Department: ' || d.name, 'Income (all time, verified payments)',
         coalesce((select sum(i.amount) from inc i where i.department_id = d.id), 0)
  from public.departments d where d.generates_revenue
  union all
  select 200 + row_number() over (order by d.name), 'Department: ' || d.name, 'Expenses allocated to it (all time)',
         coalesce((select sum(a.amount) from public.expense_allocations a where a.department_id = d.id), 0)
  from public.departments d where d.generates_revenue
) t
order by sort;

-- =============================================================================
-- Accounts desk, round 2 (migration 20270421000100): manual income with client / method / side, Other for income and expenses, one set of
-- figures for Accounts, the desk and the Super Admin, the GST dashboard from the invoice and payment records, the customer history summary.
-- Re-uses the users of rls_test.sql (sa, acc_m, acc_m2, dh_acc, dh_wab) and the invoices of the earlier suites. Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts desk round 2: manual income fields, Other, shared figures, GST dashboard, customer history'

begin;
reset role;
-- 20270422000100 gave private.desk_invoice_rows one more column: the round-2 file can only re-create it once it is dropped (then round 3 again)
drop function if exists private.desk_invoice_rows(uuid);
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
insert into accounts_desk_members (profile_id) values (test.id('acc_m')) on conflict (profile_id) do nothing;
select test.dept('wabastore') as wab, test.dept('wabatalk') as wbt \gset

set role authenticated;

-- ---------------------------------------------------------------------------
\echo '--- refusals'
-- ---------------------------------------------------------------------------
do $$
declare
  u text;
  q text;
begin
  foreach u in array array['acc_m2', 'dh_acc', 'dh_wab', 'sa'] loop
    perform test.login(u);
    foreach q in array array[
      'select accounts_manual_income_record(gen_random_uuid(), test.dept(''wabastore''), null, current_date, 10, ''UPI'', ''Client'', ''SALES'', null, null)',
      'select accounts_desk_record_expense(gen_random_uuid(), current_date, ''x'', ''x'', 10, ''PAID'', null, ''[]''::jsonb, null, true)',
      'select accounts_desk_edit_expense(gen_random_uuid(), current_date, ''x'', ''x'', 10, ''PAID'', null, ''[]''::jsonb, null, true)',
      'select accounts_desk_expenses(null, null, null, 1, 20, true)',
      'select accounts_gst_invoices()', 'select accounts_desk_customer_history(gen_random_uuid())'] loop
      begin
        execute q;
        raise exception 'TEST FAILED: % ran %', u, q;
      exception when others then
        if sqlerrm like 'TEST FAILED%' then raise; end if;
        if sqlerrm not like 'FORBIDDEN%' then raise exception 'TEST FAILED: % got % for %', u, sqlerrm, q; end if;
      end;
    end loop;
  end loop;
  raise notice 'ok - another Accounts member, the Accounts head, a Department Head and the Super Admin login are refused by the new desk functions';
end $$;
select test.login('dh_wab');
select test.must_fail($$select accounts_finance_by_department()$$, 'a Department Head cannot read the Accounts department figures (Other included)', 'FORBIDDEN');

-- ---------------------------------------------------------------------------
\echo '--- manual income: client, method, side'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
create temp table r2_before as select accounts_finance_summary() s, accounts_finance_by_department() d;
grant all on r2_before to authenticated;

select test.must_fail($$select accounts_manual_income_record(gen_random_uuid(), test.dept('wabastore'), null, current_date, 10, 'UPI', '', 'SALES', null, null)$$, 'the client name is required', 'client name');
select test.must_fail($$select accounts_manual_income_record(gen_random_uuid(), test.dept('wabastore'), null, current_date, 10, 'BITCOIN', 'Asha Rao', 'SALES', null, null)$$, 'an unknown payment method is refused', 'payment method');
select test.must_fail($$select accounts_manual_income_record(gen_random_uuid(), test.dept('wabastore'), null, current_date, 10, 'UPI', 'Asha Rao', null, null, null)$$, 'a department with Sales and Support needs the side', 'Sales or Support');
select test.must_fail($$select accounts_manual_income_record(gen_random_uuid(), test.dept('wabatalk'), null, current_date, 10, 'UPI', 'Asha Rao', 'SALES', null, null)$$, 'Wabatalk has no Sales side', 'no Sales side');
select test.must_fail($$select accounts_manual_income_record(gen_random_uuid(), null, 'Consulting', current_date, 10, 'UPI', 'Asha Rao', 'SALES', null, null)$$, 'Other has no side', 'no Sales or Support');
select test.must_fail($$select accounts_manual_income_record(gen_random_uuid(), test.dept('wabastore'), null, current_date, -1, 'UPI', 'Asha Rao', 'SALES', null, null)$$, 'the original rules still apply (a negative amount)', 'VALIDATION_ERROR');

select accounts_manual_income_record('00000000-0000-4000-8000-0000000a0001', :'wab', null, current_date, 1500, 'BANK_TRANSFER', 'Asha Rao', 'SALES', 'Stall at the fair', 'R2-REF-1');
select test.check((accounts_manual_income_record('00000000-0000-4000-8000-0000000a0001', :'wab', null, current_date, 1500, 'BANK_TRANSFER', 'Asha Rao', 'SALES', 'Stall at the fair', 'R2-REF-1') ->> 'replayed')::boolean,
  'a double click returns the saved entry');
select accounts_manual_income_record('00000000-0000-4000-8000-0000000a0002', :'wab', null, current_date, 400, 'CASH', 'Bina Shah', 'SUPPORT', null, null);
select test.must_fail(format($$select accounts_manual_income_record(gen_random_uuid(), %L, null, current_date, 400, 'CASH', ' bina shah ', 'SUPPORT', null, null)$$, :'wab'),
  'the same income typed twice without a reference is refused', 'CONFLICT');
select test.must_fail(format($$select accounts_manual_income_record(gen_random_uuid(), %L, null, current_date, 99, 'UPI', 'Someone', 'SALES', null, 'r2-ref-1')$$, :'wab'),
  'a reference already entered is refused', 'CONFLICT');
select accounts_manual_income_record('00000000-0000-4000-8000-0000000a0003', :'wbt', null, current_date, 250, 'UPI', 'Talk client', null, null, null);
select test.check((select i ->> 'division' = 'SUPPORT' from jsonb_array_elements(accounts_manual_income_list(:'wbt') -> 'items') i where i ->> 'clientName' = 'Talk client'),
  'a department with one side (Wabatalk) takes it');
select accounts_manual_income_record('00000000-0000-4000-8000-0000000a0004', null, 'Consulting', current_date, 600, 'CHEQUE', 'Gupta & Co', null, null, null);
select test.check((select i ->> 'clientName' = 'Asha Rao' and i ->> 'paymentMethod' = 'BANK_TRANSFER' and i ->> 'division' = 'SALES' and i ->> 'reference' = 'R2-REF-1'
                     from jsonb_array_elements(accounts_manual_income_list(:'wab') -> 'items') i where (i ->> 'amount')::numeric = 1500),
  'the entry keeps the client, the method, the side and the reference (stored, so it survives a reload)');

-- ---------------------------------------------------------------------------
\echo '--- Other expenses'
-- ---------------------------------------------------------------------------
select test.must_fail($$select accounts_desk_record_expense(gen_random_uuid(), current_date, 'Mixed', 'Misc', 10, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', test.dept('wabastore'), 'amount', 10)), null, true)$$, 'an Other expense cannot also have a department', 'no department');
select test.must_fail($$select accounts_desk_record_expense(gen_random_uuid(), current_date, 'Mixed', 'Misc', 10, 'PAID', null, '[]'::jsonb, 'SALES', true)$$, 'nor a side', 'no department');
select accounts_desk_record_expense('00000000-0000-4000-8000-0000000b0001', current_date, 'Event hall', 'Events', 350, 'PAID', null, '[]'::jsonb, null, true);
select accounts_desk_record_expense('00000000-0000-4000-8000-0000000b0001', current_date, 'Event hall', 'Events', 350, 'PAID', null, '[]'::jsonb, null, true);   -- a retry
select accounts_desk_record_expense('00000000-0000-4000-8000-0000000b0002', current_date, 'Wab sales ads', 'Ads', 120, 'PENDING', null,
  jsonb_build_array(jsonb_build_object('departmentId', :'wab', 'amount', 120)), 'SALES', false);
select test.admin_check($q$select count(*) = 1 and bool_and(is_other) from department_expenses where description = 'Event hall'$q$, 'a retried Other expense is one expense, booked to Other');
select test.check((accounts_desk_expenses(null, null, null, 1, 100, true) ->> 'total')::int = 1 and (accounts_desk_expenses(null, null, null, 1, 100, true) ->> 'sum')::numeric = 350,
  'the Other filter lists exactly the Other expenses');
select test.check((accounts_desk_expense_categories() -> 'other' ->> 'total')::numeric = 350, 'the expense totals have an Other line');
select test.check(exists (select 1 from jsonb_array_elements(accounts_desk_expenses(:'wab', 'SALES', 'wab sales', 1, 100) -> 'items') i where i ->> 'description' = 'Wab sales ads'),
  'a department expense with its side is under Wabastore (Sales)');
-- edit: Other -> a department and back
reset role;
select id as hall from department_expenses where description = 'Event hall' \gset
set role authenticated;
select test.login('acc_m');
select accounts_desk_edit_expense(:'hall', current_date, 'Event hall', 'Events', 350, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', :'wab', 'amount', 350)), 'SUPPORT', false);
select test.admin_check($q$select not is_other and division = 'SUPPORT' from department_expenses where description = 'Event hall'$q$, 'an Other expense can be moved to a department and side');
select accounts_desk_edit_expense(:'hall', current_date, 'Event hall', 'Events', 350, 'PAID', null, '[]'::jsonb, null, true);
select test.admin_check($q$select is_other and division is null and not exists (select 1 from expense_allocations a where a.expense_id = e.id) from department_expenses e where description = 'Event hall'$q$,
  'and back to Other (no allocation, no side)');
select test.admin_check($q$select count(*) >= 2 from audit_logs where action = 'EXPENSE_OTHER_SET'$q$, 'booking to / from Other is audited');
select test.check((select bool_and((i ->> 'isOther')::boolean) and count(*) = 1 from jsonb_array_elements(accounts_expenses_list('Event hall') -> 'items') i),
  'the shared expense list marks an Other expense as Other');
select test.check((select not bool_or(coalesce((i ->> 'isOther')::boolean, false)) from jsonb_array_elements(accounts_expenses_list(null, :'wab') -> 'items') i),
  'and a department expense is not Other');

-- ---------------------------------------------------------------------------
\echo '--- one set of figures'
-- ---------------------------------------------------------------------------
select test.check((select (accounts_finance_summary() ->> 'income')::numeric - (s ->> 'income')::numeric = 1500 + 400 + 250 + 600 from r2_before),
  'the shared company income grows by exactly the manual income');
select test.check((select (accounts_finance_summary() ->> 'expenses')::numeric - (s ->> 'expenses')::numeric = 350 + 120 from r2_before),
  'the company expenses grow by each expense once (Other included)');
select test.check((select (accounts_finance_summary() ->> 'net')::numeric = (accounts_finance_summary() ->> 'income')::numeric - (accounts_finance_summary() ->> 'expenses')::numeric),
  'net = income - expenses');
select test.check(accounts_desk_finance_summary() = accounts_finance_summary(), 'the desk reads the very same summary');
select test.check((select (o ->> 'income')::numeric = 600 and (o ->> 'expenses')::numeric = 350 and (o ->> 'net')::numeric = 250 and (o ->> 'isOther')::boolean
                     from (select accounts_finance_by_department() -> -1 o) x), 'Other: income, expenses and net');
select test.check((select (n ->> 'income')::numeric - (o ->> 'income')::numeric = 1900 and (n ->> 'manualSales')::numeric - (o ->> 'manualSales')::numeric = 1500
                          and (n ->> 'manualSupport')::numeric - (o ->> 'manualSupport')::numeric = 400
                     from jsonb_array_elements(accounts_finance_by_department()) n, r2_before b, jsonb_array_elements(b.d) o
                    where n ->> 'departmentId' = :'wab' and o ->> 'departmentId' = :'wab'),
  'Wabastore''s income grows by its manual income, Sales and Support apart');
select test.check((select (accounts_finance_summary(:'wab') ->> 'income')::numeric = (e ->> 'income')::numeric
                     from jsonb_array_elements(accounts_finance_by_department()) e where e ->> 'departmentId' = :'wab'), 'a department''s summary equals its box');
select test.check((select sum((e ->> 'manualIncome')::numeric) = (accounts_finance_summary() ->> 'manualIncome')::numeric
                          and sum((e ->> 'income')::numeric) <= (accounts_finance_summary() ->> 'income')::numeric
                     from jsonb_array_elements(accounts_finance_by_department()) e),
  'the boxes (Other included) carry every manual entry exactly once and never add up to more than the company income');
select test.check((select (accounts_desk_department_income() ->> 'total')::numeric = sum((e ->> 'income')::numeric) from jsonb_array_elements(accounts_finance_by_department()) e),
  'the desk''s department-wise total is the same rows');

reset role;
create or replace function test.r2_views() returns jsonb language sql as $$
  select jsonb_build_object('overview', dashboard_company_overview(), 'summary', accounts_finance_summary(), 'departments', accounts_finance_by_department(),
                            'sao', dashboard_overview_departments(null, null, null))
$$;
grant execute on function test.r2_views() to authenticated;
set role authenticated;
select test.login('sa');
create temp table r2v as select test.r2_views() j;
grant all on r2v to authenticated;
select test.check((select (j -> 'overview' -> 'money' ->> 'incomeTotal')::numeric = (j -> 'summary' ->> 'income')::numeric from r2v),
  'Super Admin Overview: total income equals Accounts'' (manual income and Other included)');
select test.check((select (j -> 'overview' -> 'money' ->> 'expensesTotal')::numeric = (j -> 'summary' ->> 'expenses')::numeric from r2v), '... and total expenses');
select test.check((select bool_and((y ->> 'income')::numeric = (x ->> 'income')::numeric)
                     from r2v, jsonb_array_elements(j -> 'departments') x join jsonb_array_elements(j -> 'overview' -> 'departments') y on y ->> 'id' = x ->> 'departmentId'),
  '... and every department''s income');
select test.check((select bool_and((p ->> 'departmentIncome')::numeric = (x ->> 'income')::numeric)
                     from r2v, jsonb_array_elements(j -> 'departments') x join jsonb_array_elements(j -> 'sao' -> 'performance') p on p ->> 'departmentId' = x ->> 'departmentId'),
  'Super Admin Overview departments: each department''s income equals Accounts''');
select test.check((select ((j -> 'overview' -> 'trend') -> -1 ->> 'manualIncome')::numeric >= 2750 from r2v), 'the monthly trend carries the manual income');
select test.login('acc_m');
select test.must_fail($$select dashboard_company_overview()$$, 'an accountant cannot call the Super Admin company dashboard', 'FORBIDDEN');
select test.must_fail($$select private.dashboard_company_overview_base()$$, 'nor its base function', 'permission denied');

-- ---------------------------------------------------------------------------
\echo '--- GST dashboard'
-- ---------------------------------------------------------------------------
-- the status of every invoice equals private.invoice_payment_summary's (the rule the invoice screens use)
reset role;
select test.check(not exists (
  select 1 from private.desk_invoice_rows() r
   where not r.cancelled
     and (private.invoice_payment_summary(r.invoice_id) ->> 'confirmed')::numeric <> r.paid),
  'the paid amount of every invoice equals private.invoice_payment_summary (set-based, same answer)');
select test.check((select count(*) from private.desk_invoice_rows() where not cancelled) = (select count(*) from generated_invoices where cancelled_at is null),
  'one row per non-cancelled invoice: nothing duplicated or missed');
set role authenticated;
select test.login('acc_m');
create temp table g as select accounts_gst_invoices(null, null, null, null, null, 1, 100) l;
grant all on g to authenticated;
select test.check((select (l -> 'counts' ->> 'ALL')::int = (l -> 'counts' ->> 'PAID')::int + (l -> 'counts' ->> 'PARTIAL')::int + (l -> 'counts' ->> 'UNPAID')::int from g),
  'Paid + Partially paid + Unpaid = all invoices');
select test.check((select bool_and((i ->> 'totalGst')::numeric = (i ->> 'cgst')::numeric + (i ->> 'sgst')::numeric + (i ->> 'igst')::numeric
                                   and (i ->> 'total')::numeric = (i ->> 'taxable')::numeric + (i ->> 'totalGst')::numeric
                                   and (i ->> 'amountPaid')::numeric + (i ->> 'balance')::numeric = (i ->> 'total')::numeric) from g, jsonb_array_elements(l -> 'items') i),
  'each row: GST = CGST + SGST + IGST as stored, total = taxable + GST, paid + unpaid = total');
select test.check((select (l -> 'summary' ->> 'invoiced')::numeric = (l -> 'summary' ->> 'paid')::numeric + (l -> 'summary' ->> 'unpaid')::numeric from g), 'the cards: paid + unpaid = invoiced');
select test.check(coalesce((select bool_and(i ->> 'status' = 'PAID') from jsonb_array_elements(accounts_gst_invoices('PAID', null, null, null, null, 1, 100) -> 'items') i), true)
                  and coalesce((select bool_and(i ->> 'status' = 'UNPAID') from jsonb_array_elements(accounts_gst_invoices('UNPAID', null, null, null, null, 1, 100) -> 'items') i), true),
  'the Paid and Unpaid filters');
select test.check(coalesce((select bool_and(i ->> 'departmentId' = :'wab') from jsonb_array_elements(accounts_gst_invoices(null, null, :'wab', null, null, 1, 100) -> 'items') i), true),
  'the department filter');
select test.check((accounts_gst_invoices(null, null, null, current_date + 1, current_date + 2, 1, 100) ->> 'total')::int = 0, 'the date filter');
select test.must_fail($$select accounts_gst_invoices('PENDING')$$, 'an unknown status is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_gst_invoices(null, null, null, current_date, current_date - 1)$$, 'a reversed date range is refused', 'VALIDATION_ERROR');

-- a payment recorded on an invoice shows at once (no copy to keep in step)
reset role;
select g.invoice_id as pinv, g.customer_id as pcust, g.total_amount as ptotal from generated_invoices g
 where g.payment_ledger = 'INVOICE' and g.lifecycle = 'ISSUED' and g.cancelled_at is null
   and not exists (select 1 from invoice_payments p where p.invoice_id = g.invoice_id and p.status = 'VERIFIED') limit 1 \gset
\if :{?pinv}
insert into invoice_payments (invoice_id, customer_id, request_id, payment_type, amount, method, reference, paid_on, status)
values (:'pinv', :'pcust', gen_random_uuid(), 'PART', round(:ptotal / 2, 2), 'UPI', 'R2-GST-PART', current_date, 'VERIFIED');
set role authenticated;
select test.login('acc_m');
select test.check((select i ->> 'status' = 'PARTIAL' and (i ->> 'amountPaid')::numeric = round(:ptotal / 2, 2)
                     from jsonb_array_elements(accounts_gst_invoices(null, null, null, null, null, 1, 100) -> 'items') i where i ->> 'invoiceId' = :'pinv'),
  'a part payment recorded on the invoice makes it Partially paid at once');
reset role;
\else
\echo '   (no unpaid invoice-ledger invoice in this database: the part-payment step is skipped)'
\endif

-- ---------------------------------------------------------------------------
\echo '--- customer history'
-- ---------------------------------------------------------------------------
reset role;
select customer_id as hcust from generated_invoices where cancelled_at is null limit 1 \gset
set role authenticated;
select test.login('acc_m');
select test.check((select (h -> 'summary' ->> 'invoiced')::numeric >= 0 and h ? 'transactions' and jsonb_typeof(h -> 'transactions') = 'array'
                          and (h -> 'summary' ->> 'outstanding')::numeric = (select coalesce(sum((o ->> 'outstanding')::numeric), 0) from jsonb_array_elements(h -> 'orders') o)
                          and (h -> 'summary' ->> 'paid')::numeric = (select coalesce(sum((o ->> 'collected')::numeric), 0) from jsonb_array_elements(h -> 'orders') o)
                     from (select accounts_desk_customer_history(:'hcust') h) x),
  'the history summary: paid and outstanding are the sums of the orders; the transactions are listed');
select test.check((select bool_and((i ->> 'amountPaid')::numeric + (i ->> 'outstanding')::numeric = (i ->> 'amount')::numeric or (i ->> 'cancelled')::boolean)
                     from jsonb_array_elements(accounts_desk_customer_history(:'hcust') -> 'invoices') i),
  'each invoice: paid + outstanding = its amount');

rollback;
\echo '=== ACCOUNTS DESK ROUND 2 TESTS PASSED ==='

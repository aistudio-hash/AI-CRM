-- =============================================================================
-- The Accounts desk (migration 20270323000100): manual income, expense sides, GST tracking and customer history. Since 20270423000100 every
-- ACTIVE Accounts staff member (Team Head / Team Member) has the desk, as well as anyone on accounts_desk_members; the Accounts head, other
-- departments and the Super Admin's own login are refused by the database.
-- Re-uses the users of rls_test.sql (sa, acc_m, acc_m2, dh_acc, dh_wab) and the invoices made by the earlier suites. Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts desk: manual income, Sales / Support expenses, GST tracking, customer history'

begin;
reset role;
-- an earlier suite (finance_notifications_test.sql) re-applies 20261209000400, which puts back the older shared finance functions:
-- re-apply the latest definitions inside this transaction (ENGINEERING_LEARNINGS L-30)
-- 20270422000100 gave private.desk_invoice_rows one more column: the round-2 file can only re-create it once it is dropped (then round 3 again)
drop function if exists private.desk_invoice_rows(uuid);
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
-- ids used below (read as the owner)
select test.dept('wabastore') as wab, test.dept('wabatalk') as wbt, test.dept('accounts') as accd \gset
select invoice_id as inv_open, total_gst as inv_open_gst, customer_id as inv_cust from generated_invoices
 where lifecycle = 'ISSUED' and cancelled_at is null and total_gst > 1 order by invoice_number limit 1 \gset
select invoice_id as inv_paid from generated_invoices where lifecycle = 'PAID' and cancelled_at is null and total_gst > 0 order by invoice_number limit 1 \gset
select reference as pay_ref from customer_payments where status <> 'REJECTED' and reference is not null order by recorded_at limit 1 \gset
select c.id as bare_cust from customers c
 where not exists (select 1 from private.desk_customer_orders() o where o.customer_id = c.id)
   and not exists (select 1 from generated_invoices g where g.customer_id = c.id) limit 1 \gset
select test.check(:'inv_open' is not null and :'inv_paid' is not null, 'the earlier suites left an issued and a paid GST invoice to work with');
select test.check(not exists (select 1 from gst_payment_records where invoice_id = :'inv_open'), 'no GST payment is recorded for the issued invoice yet');

set role authenticated;

-- ---------------------------------------------------------------------------
\echo '--- who has the desk'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
select test.check(accounts_desk_me() = true, 'an Accounts staff member has the desk without being on the list (20270423000100)');
select test.check(accounts_manual_income_list() is not null, 'and the database lets her use the desk functions');
select test.must_fail($$select accounts_desk_set_member(test.id('acc_m'), true)$$, 'an accountant cannot change the desk list', 'FORBIDDEN');

select test.login('sa');
select test.must_fail($$select accounts_desk_set_member(test.id('dh_wab'), true)$$, 'the desk is only for an active Accounts profile', 'VALIDATION_ERROR');
select accounts_desk_set_member(test.id('acc_m'), true);
select accounts_desk_set_member(test.id('acc_m'), true);   -- twice is fine
select test.check(accounts_desk_me() = false, 'the Super Admin''s own login does not get the desk');
select test.must_fail($$select accounts_gst_list()$$, 'nor its data', 'FORBIDDEN');
select test.admin_check($q$select count(*) = 1 from accounts_desk_members where profile_id = test.id('acc_m')$q$, 'one desk member');
select test.admin_check($q$select count(*) >= 1 from audit_logs where action = 'ACCOUNTS_DESK_GRANTED' and entity_id = test.id('acc_m')$q$, 'the grant is audited');

select test.login('acc_m');
select test.check(accounts_desk_me() = true, 'the accountant on the list has the desk');
select test.login('acc_m2');
select test.check(accounts_desk_me() = true, 'another Accounts staff member, not on the list, has the desk too');

-- every desk function refuses another Accounts member, the Accounts head and another department
do $$
declare
  u text;
  q text;
begin
  foreach u in array array['dh_acc', 'dh_wab'] loop
    perform test.login(u);
    if accounts_desk_me() then raise exception 'TEST FAILED: % sees the desk', u; end if;
    foreach q in array array[
      'select accounts_manual_income_add(gen_random_uuid(), test.dept(''wabastore''), null, current_date, 10, ''Cash'', null, null)',
      'select accounts_manual_income_list()', 'select accounts_manual_income_void(gen_random_uuid(), ''wrong entry'')',
      'select accounts_desk_finance_summary()', 'select accounts_desk_finance_trend(12)', 'select accounts_desk_department_income()',
      'select accounts_desk_expense_categories()', 'select accounts_desk_expenses()', 'select accounts_desk_set_expense_side(gen_random_uuid(), ''SALES'')',
      'select accounts_desk_add_expense(gen_random_uuid(), current_date, ''x'', ''x'', 10, ''PAID'', null, ''[]''::jsonb, null)',
      'select accounts_gst_list()', 'select accounts_gst_history(gen_random_uuid())',
      'select accounts_gst_record_payment(gen_random_uuid(), gen_random_uuid(), 1, current_date, null, null)', 'select accounts_gst_void_payment(gen_random_uuid(), ''wrong entry'')',
      'select accounts_desk_customers()', 'select accounts_desk_customer_history(gen_random_uuid())'] loop
      begin
        execute q;
        raise exception 'TEST FAILED: % ran %', u, q;
      exception when others then
        if sqlerrm like 'TEST FAILED%' then raise; end if;
        if sqlerrm not like 'FORBIDDEN%' then raise exception 'TEST FAILED: % got % for %', u, sqlerrm, q; end if;
      end;
    end loop;
  end loop;
  raise notice 'ok - the Accounts head and a Department Head are refused by all 16 desk functions';
end $$;

-- ---------------------------------------------------------------------------
\echo '--- manual income'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
create temp table desk_before as select accounts_finance_summary() as shared, accounts_desk_finance_summary() as desk, accounts_desk_department_income() as dept;
grant all on desk_before to authenticated;
-- since 20270421000100 the shared figures carry the manual income themselves: the desk, other accountants and the Super Admin read one total
select test.check((select desk = shared and (shared ->> 'income')::numeric = (shared ->> 'verifiedIncome')::numeric + (shared ->> 'manualIncome')::numeric from desk_before),
  'the desk total is the shared total: verified income plus manual income');

select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date, -5, 'Cash', null, null)$$, 'a negative amount is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date, 0, 'Cash', null, null)$$, 'a zero amount is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date, 10.555, 'Cash', null, null)$$, 'three decimals are refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), null, null, current_date, 10, 'Cash', null, null)$$, 'the department is mandatory', 'Choose the department');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), 'Consulting', current_date, 10, 'Cash', null, null)$$, 'a department and Other together are refused', 'not both');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('accounts'), null, current_date, 10, 'Cash', null, null)$$, 'a department that earns no revenue is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date + 3, 10, 'Cash', null, null)$$, 'a future date is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date, 10, '', null, null)$$, 'the source is required', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), null, 'X', current_date, 10, 'Cash', null, null)$$, 'Other needs a real name', 'VALIDATION_ERROR');

select accounts_manual_income_add('00000000-0000-4000-8000-00000000d001', test.dept('wabastore'), null, current_date, 1000, 'Bank transfer', 'Event stall', 'DESK-REF-1');
select test.check((accounts_manual_income_add('00000000-0000-4000-8000-00000000d001', test.dept('wabastore'), null, current_date, 1000, 'Bank transfer', 'Event stall', 'DESK-REF-1') ->> 'replayed')::boolean,
  'the same request again (a double click) returns the saved entry');
select accounts_manual_income_add('00000000-0000-4000-8000-00000000d002', null, 'Consulting', current_date - 1, 500, 'UPI', null, null);
select accounts_manual_income_add('00000000-0000-4000-8000-00000000d003', null, ' consulting ', current_date - 2, 250.50, 'Cash', null, null);
select test.admin_check($q$select count(*) = 3 from manual_income_entries$q$, 'three entries, no duplicate from the repeated request');
select test.must_fail($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date, 5, 'Cash', null, 'desk-ref-1')$$,
  'the same reference cannot be entered twice', 'CONFLICT');
select test.must_fail(format($$select accounts_manual_income_add(gen_random_uuid(), test.dept('wabastore'), null, current_date, 5, 'Cash', null, %L)$$, :'pay_ref'),
  'a reference that is already a customer payment is refused (it is already income)', 'already recorded as a customer payment');

select test.check((select (accounts_desk_finance_summary() ->> 'income')::numeric = (desk ->> 'income')::numeric + 1750.50 from desk_before), 'the manual income is added to the desk''s total income');
select test.check((select (accounts_desk_finance_summary() ->> 'net')::numeric = (desk ->> 'net')::numeric + 1750.50 from desk_before), 'and to its net');
select test.check((select (accounts_finance_summary() ->> 'income')::numeric = (shared ->> 'income')::numeric + 1750.50 and accounts_finance_summary() = accounts_desk_finance_summary() from desk_before),
  'the shared Accounts summary (other accountants, Super Admin) includes the manual income too, counted once');
select test.check((select (r ->> 'manualIncome')::numeric = 1000 and (r ->> 'income')::numeric = (r ->> 'verifiedIncome')::numeric + 1000
                     from jsonb_array_elements(accounts_desk_department_income() -> 'rows') r where r ->> 'departmentId' = test.dept('wabastore')::text),
  'Wabastore''s department income includes its manual income');
select test.check((select (r ->> 'income')::numeric = 750.50 and jsonb_array_length(r -> 'categories') = 1 and (r ->> 'isOther')::boolean
                     from jsonb_array_elements(accounts_desk_department_income() -> 'rows') r where r ->> 'name' = 'Other'),
  'Other is its own category; "Consulting" and " consulting " are one name');
select test.check((select (r ->> 'name') = 'Other' from jsonb_array_elements(accounts_desk_department_income() -> 'rows') with ordinality x(r, n) order by n desc limit 1),
  'Other comes last');
select test.check((select (d ->> 'total')::numeric = (select sum((r ->> 'income')::numeric) from jsonb_array_elements(d -> 'rows') r) from (select accounts_desk_department_income() d) x),
  'the department-wise total is the sum of the rows, Other included');
select test.check((select (dept ->> 'total')::numeric + 1750.50 = (accounts_desk_department_income() ->> 'total')::numeric from desk_before), 'and grows by exactly the manual income');
select test.check((accounts_manual_income_list('OTHER') ->> 'total')::int = 2 and (accounts_manual_income_list(test.dept('wabastore')::text) ->> 'sum')::numeric = 1000, 'the list filters by department and Other');
select test.check(((accounts_desk_finance_trend(12) -> 'months') -> -1 ->> 'manualIncome')::numeric >= 1000, 'the monthly trend carries the manual income');

select test.must_fail($$select accounts_manual_income_void((select (i ->> 'id')::uuid from jsonb_array_elements(accounts_manual_income_list('OTHER') -> 'items') i limit 1), '')$$, 'removing an entry needs a reason', 'VALIDATION_ERROR');
select accounts_manual_income_void((select (i ->> 'id')::uuid from jsonb_array_elements(accounts_manual_income_list(test.dept('wabastore')::text) -> 'items') i limit 1), 'Entered twice by mistake');
select test.check((select (accounts_desk_finance_summary() ->> 'income')::numeric = (desk ->> 'income')::numeric + 750.50 from desk_before), 'a removed entry leaves the totals');
select test.check((accounts_manual_income_list(test.dept('wabastore')::text, null, null, null, true) ->> 'total')::int = 1, 'and stays in the history');
select test.admin_check($q$select count(*) = 1 from audit_logs where action = 'MANUAL_INCOME_VOIDED'$q$, 'the removal is audited');

-- ---------------------------------------------------------------------------
\echo '--- expenses: Sales and Support apart'
-- ---------------------------------------------------------------------------
create temp table desk_exp_before as select accounts_desk_expense_categories() as c;
grant all on desk_exp_before to authenticated;
select accounts_desk_add_expense('00000000-0000-4000-8000-00000000e001', current_date, 'Sales ads', 'Marketing', 300, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', test.dept('wabastore'), 'amount', 300)), 'SALES');
select accounts_desk_add_expense('00000000-0000-4000-8000-00000000e002', current_date, 'Support tools', 'Software', 200, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', test.dept('wabastore'), 'amount', 200)), 'SUPPORT');
select accounts_desk_add_expense('00000000-0000-4000-8000-00000000e002', current_date, 'Support tools', 'Software', 200, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', test.dept('wabastore'), 'amount', 200)), 'SUPPORT');   -- a retry
select test.admin_check($q$select count(*) = 1 from department_expenses where description = 'Support tools'$q$, 'a retried add is one expense');
select test.check((select (n ->> 'sales')::numeric - (o ->> 'sales')::numeric = 300 and (n ->> 'support')::numeric - (o ->> 'support')::numeric = 200
                          and (n ->> 'total')::numeric - (o ->> 'total')::numeric = 500
                     from jsonb_array_elements(accounts_desk_expense_categories() -> 'departments') n, desk_exp_before b, jsonb_array_elements(b.c -> 'departments') o
                    where n ->> 'departmentId' = test.dept('wabastore')::text and o ->> 'departmentId' = n ->> 'departmentId'),
  'Wabastore (Sales) and Wabastore (Support) have separate totals; the department total holds both once');
select test.check((select (accounts_desk_expense_categories() ->> 'companyTotal')::numeric = (c ->> 'companyTotal')::numeric + 500 from desk_exp_before), 'the company total counts each expense once');
select test.check((select bool_and(i ->> 'division' = 'SALES') and count(*) >= 1 from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'SALES', null, 1, 100) -> 'items') i),
  'the Wabastore (Sales) filter shows only Sales expenses');
select test.check(not exists (select 1 from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'SUPPORT', null, 1, 100) -> 'items') i where i ->> 'description' = 'Sales ads'),
  'and Wabastore (Support) never shows a Sales expense');
select test.check((accounts_desk_expenses(test.dept('wabastore'), 'SUPPORT', 'support tools', 1, 100) ->> 'sum')::numeric = 200, 'the Support total is its own');
select test.check((select count(*) = (select count(*) from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), null, null, 1, 100) -> 'items'))
                     from (select 1 from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'SALES', null, 1, 100) -> 'items')
                           union all select 1 from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'SUPPORT', null, 1, 100) -> 'items')
                           union all select 1 from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'UNSET', null, 1, 100) -> 'items')) x),
  'Sales + Support + side not set = every expense of the department, none twice');

-- an expense recorded before sides existed (or with the ordinary form) is "side not set" until a side is chosen
select test.login('acc_m2');
select accounts_add_expense_split('00000000-0000-4000-8000-00000000e003', current_date, 'Old style expense', 'Rent', 100, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', test.dept('wabastore'), 'amount', 100)));
select test.login('acc_m');
select test.check(exists (select 1 from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'UNSET', null, 1, 100) -> 'items') i where i ->> 'description' = 'Old style expense'),
  'an expense added the ordinary way is listed as side not set');
select accounts_desk_set_expense_side((select id from (select (i ->> 'id')::uuid id from jsonb_array_elements(accounts_desk_expenses(test.dept('wabastore'), 'UNSET', 'old style', 1, 100) -> 'items') i) x), 'SUPPORT');
select test.check((accounts_desk_expenses(test.dept('wabastore'), 'SUPPORT', 'old style', 1, 100) ->> 'total')::int = 1, 'and moves to Support once its side is set');
select test.admin_check($q$select count(*) = 1 from audit_logs a join department_expenses e on e.id = a.entity_id
                            where a.action = 'EXPENSE_SIDE_SET' and e.description = 'Old style expense' and a.metadata ->> 'division' = 'SUPPORT'$q$, 'setting a side is audited');
select test.must_fail($$select accounts_desk_add_expense(gen_random_uuid(), current_date, 'Talk sales', 'Ads', 50, 'PAID', null,
  jsonb_build_array(jsonb_build_object('departmentId', test.dept('wabatalk'), 'amount', 50)), 'SALES')$$, 'Wabatalk (D Talk''s Support side) has no Sales side', 'has no Sales side');
select test.admin_check($q$select not exists (select 1 from department_expenses where description = 'Talk sales')$q$, 'and the refused expense is not saved (one transaction)');
select test.must_fail($$select accounts_desk_add_expense(gen_random_uuid(), current_date, 'Office tea', 'Pantry', 50, 'PAID', null, '[]'::jsonb, 'SALES')$$,
  'a company-wide expense has no side', 'company-wide');
select test.must_fail($$select accounts_desk_expenses(null, 'BOTH')$$, 'an unknown side is refused', 'VALIDATION_ERROR');

-- ---------------------------------------------------------------------------
\echo '--- GST'
-- ---------------------------------------------------------------------------
select test.check((select i ->> 'status' = 'PENDING' and (i ->> 'gstPaid')::numeric = 0
                     from jsonb_array_elements(accounts_gst_list(null, null, null, null, null, 1, 100) -> 'items') i where i ->> 'invoiceId' = :'inv_open'),
  'an issued invoice with no GST payment is Pending (generating it does not mark GST paid)');
select test.check((select i ->> 'status' = 'PAID' and (i ->> 'paidByInvoice')::boolean and (i ->> 'gstRemaining')::numeric = 0
                     from jsonb_array_elements(accounts_gst_list(null, null, null, null, null, 1, 100) -> 'items') i where i ->> 'invoiceId' = :'inv_paid'),
  'an invoice whose payment is confirmed has its GST paid');
select test.must_fail(format($$select accounts_gst_record_payment(gen_random_uuid(), %L, 1, current_date, null, null)$$, :'inv_paid'), 'no second GST payment on a paid invoice', 'CONFLICT');

select accounts_gst_record_payment('00000000-0000-4000-8000-00000000f001', :'inv_open', round(:inv_open_gst / 2, 2), current_date, 'GST-UTR-1', 'first half');
select accounts_gst_record_payment('00000000-0000-4000-8000-00000000f001', :'inv_open', round(:inv_open_gst / 2, 2), current_date, 'GST-UTR-1', 'first half');   -- a retry
select test.admin_check(format($q$select count(*) = 1 from gst_payment_records where invoice_id = %L$q$, :'inv_open'), 'a retried GST payment is recorded once');
select test.check((select i ->> 'status' = 'PARTIAL' and (i ->> 'gstRemaining')::numeric = :inv_open_gst - round(:inv_open_gst / 2, 2) and i ->> 'lastReference' = 'GST-UTR-1'
                     from jsonb_array_elements(accounts_gst_list('PARTIAL', null, null, null, null, 1, 100) -> 'items') i where i ->> 'invoiceId' = :'inv_open'),
  'a part payment makes it Partially Paid with the right remaining GST and the reference');
select test.must_fail(format($$select accounts_gst_record_payment(gen_random_uuid(), %L, %s, current_date, null, null)$$, :'inv_open', :inv_open_gst),
  'more than the remaining GST is refused', 'still due');
select test.must_fail(format($$select accounts_gst_record_payment(gen_random_uuid(), %L, 1, current_date + 5, null, null)$$, :'inv_open'), 'a future payment date is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_gst_record_payment(gen_random_uuid(), gen_random_uuid(), 1, current_date, null, null)$$, 'an unknown invoice is refused', 'NOT_FOUND');
select accounts_gst_record_payment(gen_random_uuid(), :'inv_open', :inv_open_gst - round(:inv_open_gst / 2, 2), current_date, 'GST-UTR-2', null);
select test.check((select i ->> 'status' = 'PAID' and (i ->> 'gstRemaining')::numeric = 0
                     from jsonb_array_elements(accounts_gst_list(null, null, null, null, null, 1, 100) -> 'items') i where i ->> 'invoiceId' = :'inv_open'),
  'the rest of the GST makes it Paid');
select test.check(jsonb_array_length(accounts_gst_history(:'inv_open') -> 'payments') = 2, 'the history lists both payments');
select accounts_gst_void_payment((select (p ->> 'id')::uuid from jsonb_array_elements(accounts_gst_history(:'inv_open') -> 'payments') p where p ->> 'reference' = 'GST-UTR-2'), 'Bounced cheque');
select test.check((accounts_gst_history(:'inv_open') -> 'invoice' ->> 'status') = 'PARTIAL', 'a removed payment returns it to Partially Paid');
select test.check(jsonb_array_length(accounts_gst_history(:'inv_open') -> 'payments') = 2, 'and stays in the history');
select test.check((select (l ->> 'gstRemaining')::numeric = (select sum((i ->> 'gstRemaining')::numeric) from jsonb_array_elements(l -> 'items') i)
                     from (select accounts_gst_list(null, null, null, null, null, 1, 100) l) x), 'the remaining total is the sum of the invoices');
select test.admin_check($q$select count(*) = (select count(*) from generated_invoices where cancelled_at is null and total_gst > 0) from private.desk_gst_invoices()$q$,
  'one GST row per non-cancelled GST invoice: nothing is duplicated');

-- ---------------------------------------------------------------------------
\echo '--- customers and purchase history'
-- ---------------------------------------------------------------------------
select test.check((accounts_desk_customers() ->> 'total')::int > 0, 'the customer list has the existing customers');
-- (compared with the table as the owner; the history itself is called as the accountant)
select test.admin_check(format($q$select (h ->> 'hasHistory')::boolean
                          and jsonb_array_length(h -> 'invoices') = (select count(*) from generated_invoices g where g.customer_id = %L)
                     from (select accounts_desk_customer_history(%L) h) x$q$, :'inv_cust', :'inv_cust'), 'View History lists exactly this customer''s invoices');
select test.admin_check(format($q$select not exists (select 1 from jsonb_array_elements(accounts_desk_customer_history(%L) -> 'invoices') i
                               where (i ->> 'invoiceId')::uuid not in (select invoice_id from generated_invoices where customer_id = %L))$q$, :'inv_cust', :'inv_cust'),
  'and none of another customer');
select test.check(exists (select 1 from jsonb_array_elements(accounts_desk_customer_history(:'inv_cust') -> 'invoices') i where i ->> 'invoiceId' = :'inv_open' and i ->> 'gstStatus' = 'PARTIAL'),
  'the history shows the invoice''s GST status');
select test.check((accounts_desk_customer_history(:'bare_cust') ->> 'hasHistory')::boolean = false, 'a customer without purchases has no history (the screen shows the empty message)');
select test.must_fail($$select accounts_desk_customer_history(gen_random_uuid())$$, 'an unknown customer is refused', 'NOT_FOUND');
select test.check((select bool_and((c ->> 'purchaseCount')::int > 0) from jsonb_array_elements(accounts_desk_customers(null, 'WITH_PURCHASES', 1, 100) -> 'items') c), 'the "with purchases" filter');

-- ---------------------------------------------------------------------------
\echo '--- losing the desk'
-- ---------------------------------------------------------------------------
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('acc_m');
set role authenticated;
select test.login('acc_m');
select test.check(accounts_desk_me() = false, 'a suspended accountant loses the desk at once');
reset role;
update profiles set status = 'ACTIVE' where id = test.id('acc_m');
set role authenticated;
select test.login('sa');
select accounts_desk_set_member(test.id('acc_m'), false);
select test.login('acc_m');
select test.check(accounts_desk_department_income() is not null, 'taken off the list, an Accounts staff member keeps the desk through her role');

-- the read-only production check (supabase/diagnostics/accounts_desk_check.sql) reads this database correctly
reset role;
\set chk `sed -e 's/<accountant login e-mail>/acc.m@amuwa.com/' -e '/^ *--/d' -e 's/; *$//' supabase/diagnostics/accounts_desk_check.sql`
create temp view desk_chk as :chk;
select test.check((select count(*) = 9 and count(*) filter (where result = 'OK') = 4 from desk_chk)
                  and (select result = '24' from desk_chk where check_item like 'migration 20270323000100: functions%')
                  and (select result = '2 / 9' from desk_chk where check_item like 'migration 20270421000100%')
                  and (select result = '4 / 10' from desk_chk where check_item like 'migration 20270422000100%')
                  and (select result = '3 / 1' from desk_chk where check_item like 'migration 20270423000100%')
                  and (select result = 'OK' from desk_chk where check_item like 'The accountant has the Accounts tools%'),
  'the production check: every round complete, an active Accounts staff member has the tools (even off the list)');
\set chk2 `sed -e 's/<accountant login e-mail>/dh.acc@amuwa.com/' -e '/^ *--/d' -e 's/; *$//' supabase/diagnostics/accounts_desk_check.sql`
create temp view desk_chk2 as :chk2;
select test.check((select result like 'NO - only Accounts Team Heads%' from desk_chk2 where check_item like 'The accountant has the Accounts tools%'),
  'and it says the Accounts Department Head does not have them');

rollback;

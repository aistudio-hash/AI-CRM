-- =============================================================================
-- Accounts desk, round 4 (migration 20270423000100): every active Accounts staff member has the desk (Customers, GST, manual income, Other);
-- manual department income has a title, category, customer and document and can be edited (audited, totals once); Other records
-- Received From / Paid To. Re-uses the users of rls_test.sql (sa, acc_m, acc_m2, dh_acc, dh_wab) and the data of the earlier suites.
-- Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts desk round 4: every Accounts staff member, editable department income, Received From / Paid To'

begin;
reset role;
-- an earlier suite re-applies older finance functions (finance_notifications_test.sql): bring rounds 2, 3 and 4 back (each safe to run twice)
drop function if exists private.desk_invoice_rows(uuid);
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
\i supabase/migrations/20270423000100_accounts_desk_all_staff.sql
\i supabase/migrations/20270423000100_accounts_desk_all_staff.sql
-- nobody is on the hand-kept list: access comes from the role alone
delete from accounts_desk_members;
select test.dept('wabastore') as wab, test.dept('wabatalk') as wbt \gset
select id as cust, name as cust_name from customers order by created_at limit 1 \gset
select reference as pay_ref from customer_payments where status <> 'REJECTED' and reference is not null order by recorded_at limit 1 \gset
select test.check(:'cust' is not null and :'pay_ref' is not null, 'the earlier suites left a customer and a customer payment reference');

-- the Accounts figures (as an accountant); the Super Admin's company overview with the same figures (as the Super Admin)
create or replace function test.r4_views() returns jsonb language sql as $$
  select jsonb_build_object('summary', accounts_finance_summary(), 'departments', accounts_finance_by_department())
$$;
create or replace function test.r4_sa_views() returns jsonb language sql as $$
  select jsonb_build_object('overview', dashboard_company_overview(), 'summary', accounts_finance_summary(), 'departments', accounts_finance_by_department())
$$;
grant execute on function test.r4_views() to authenticated;
grant execute on function test.r4_sa_views() to authenticated;

set role authenticated;

-- ---------------------------------------------------------------------------
\echo '--- who has the desk'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
select test.check(accounts_desk_me(), 'an Accounts Team Member has the desk without being on any list');
select test.login('acc_m2');
select test.check(accounts_desk_me(), 'so does every other Accounts staff member');
select test.check((accounts_desk_department_income() ->> 'total') is not null and accounts_customer_ledger() is not null and accounts_gst_register() is not null,
  'and the database lets them read Department Income, Customers and GST');
do $$
declare
  u text;
  q text;
begin
  foreach u in array array['dh_acc', 'dh_wab', 'sa'] loop
    perform test.login(u);
    if accounts_desk_me() then raise exception 'TEST FAILED: % has the desk', u; end if;
    foreach q in array array[
      'select accounts_manual_income_save(null, gen_random_uuid(), test.dept(''wabastore''), null, ''SALES'', ''Title'', null, ''Client'', current_date, 10, ''Service fee'', ''UPI'', null, null, null)',
      'select accounts_manual_income_save(gen_random_uuid(), null, test.dept(''wabastore''), null, ''SALES'', ''Title'', null, ''Client'', current_date, 10, ''Service fee'', ''UPI'', null, null, null)',
      'select accounts_other_save(''INCOME'', null, gen_random_uuid(), ''Interest'', current_date, 10, ''Bank'', ''UPI'', null, null, null, ''Bank'')',
      'select accounts_customer_ledger()', 'select accounts_gst_register()', 'select accounts_desk_department_income()'] loop
      begin
        execute q;
        raise exception 'TEST FAILED: % ran %', u, q;
      exception when others then
        if sqlerrm like 'TEST FAILED%' then raise; end if;
        if sqlerrm not like 'FORBIDDEN%' then raise exception 'TEST FAILED: % got % for %', u, sqlerrm, q; end if;
      end;
    end loop;
  end loop;
  raise notice 'ok - the Accounts Department Head, another department''s head and the Super Admin login are refused';
end $$;
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('acc_m2');
set role authenticated;
select test.login('acc_m2');
select test.check(not accounts_desk_me(), 'a suspended Accounts member loses the desk at once');
select test.must_fail($$select accounts_desk_department_income()$$, 'and its data', 'FORBIDDEN');
reset role;
update profiles set status = 'ACTIVE' where id = test.id('acc_m2');
set role authenticated;

-- ---------------------------------------------------------------------------
\echo '--- add department income'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
create temp table r4_before as select test.r4_views() j;
grant all on r4_before to authenticated;

select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, 'SALES', ' ', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, null, null)$$, :'wab'),
  'the income title is required', 'income title');
select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, 'SALES', 'Setup fee', null, 'Client A', current_date, 10, '', 'UPI', null, null, null)$$, :'wab'),
  'the income category is required', 'income category');
select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, 'SALES', 'Setup fee', gen_random_uuid(), null, current_date, 10, 'Service fee', 'UPI', null, null, null)$$, :'wab'),
  'an unknown customer is refused (no customer is created)', 'customer was not found');
select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, null, 'Setup fee', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, null, null)$$, :'wab'),
  'a department with Sales and Support needs the side', 'Sales or Support');
select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, 'SALES', 'Setup fee', null, 'Client A', current_date, 0, 'Service fee', 'UPI', null, null, null)$$, :'wab'),
  'zero is refused', 'amount');
select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, 'SALES', 'Setup fee', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, %L, null)$$, :'wab', :'pay_ref'),
  'a reference already counted as a customer payment is refused (no double counting)', 'CONFLICT');
select test.must_fail(format($$select accounts_manual_income_save(null, gen_random_uuid(), %L, null, 'SALES', 'Setup fee', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, null, gen_random_uuid())$$, :'wab'),
  'a document that was not uploaded is refused', 'supporting document');

-- with an existing customer and no typed name: the customer's name is the payer
select accounts_manual_income_save(null, '00000000-0000-4000-8000-0000000d0001', :'wab', null, 'SALES', 'Website setup fee', :'cust', null, current_date, 2500,
  'Service fee', 'BANK_TRANSFER', 'Paid by bank', 'R4-DEPT-1', null);
select test.check((accounts_manual_income_save(null, '00000000-0000-4000-8000-0000000d0001', :'wab', null, 'SALES', 'Website setup fee', :'cust', null, current_date, 2500,
  'Service fee', 'BANK_TRANSFER', 'Paid by bank', 'R4-DEPT-1', null) ->> 'replayed')::boolean, 'a double click returns the saved entry (one entry)');
-- Wabatalk has one side: it is taken
select accounts_manual_income_save(null, '00000000-0000-4000-8000-0000000d0002', :'wbt', null, null, 'Annual support', null, 'Walk-in payer', current_date, 700,
  'Subscription', 'CASH', null, null, null);
reset role;
select test.check((select count(*) = 1 from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000d0001' and department_id = :'wab' and division = 'SALES'
                     and title = 'Website setup fee' and category = 'Service fee' and customer_id = :'cust' and client_name = :'cust_name' and payment_method = 'BANK_TRANSFER'
                     and reference = 'R4-DEPT-1' and status = 'ACTIVE'),
  'stored once: department, side, title, category, the existing customer (and its name as the payer), mode and reference');
select test.check((select division = 'SUPPORT' and customer_id is null and client_name = 'Walk-in payer' from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000d0002'),
  'a one-sided department takes its side; a payer without a CRM customer is kept as typed');
select test.check((select count(*) = 1 from audit_logs a join manual_income_entries m on m.id = a.entity_id
                    where m.request_id = '00000000-0000-4000-8000-0000000d0001' and a.action = 'MANUAL_INCOME_ADDED'), 'the addition is audited');
select id as dinc from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000d0001' \gset
select id as dinc2 from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000d0002' \gset
set role authenticated;
select test.login('acc_m');
select test.check((select (x.n -> 'summary' ->> 'income')::numeric - (b.j -> 'summary' ->> 'income')::numeric = 3200 from (select test.r4_views() n) x, r4_before b),
  'company income grows by both entries once');
select test.check((select (n ->> 'income')::numeric - (o ->> 'income')::numeric = 2500
                     from jsonb_array_elements((select test.r4_views() -> 'departments')) n, jsonb_array_elements((select j -> 'departments' from r4_before)) o
                    where n ->> 'departmentId' = :'wab' and o ->> 'departmentId' = :'wab'),
  'the department''s card grows by its own entry');
select test.check((select x ->> 'title' = 'Website setup fee' and x ->> 'category' = 'Service fee' and x ->> 'customerId' = :'cust' and x ->> 'customerName' = :'cust_name'
                     from jsonb_array_elements(accounts_manual_income_list(:'wab', null, null, null, false, 1, 100) -> 'items') x where x ->> 'id' = :'dinc'),
  'the list shows the title, category and customer');

-- ---------------------------------------------------------------------------
\echo '--- edit department income (another Accounts staff member)'
-- ---------------------------------------------------------------------------
select test.login('acc_m2');
select accounts_manual_income_save(:'dinc', null, :'wab', null, 'SUPPORT', 'Website setup fee (corrected)', :'cust', null, current_date - 1, 3000,
  'Service fee', 'UPI', 'Corrected amount', 'R4-DEPT-1', null);
select test.check((select (x.n -> 'summary' ->> 'income')::numeric - (b.j -> 'summary' ->> 'income')::numeric = 3700 from (select test.r4_views() n) x, r4_before b),
  'an edit replaces the amount: income grows by the new amount only (3000 + 700)');
select test.check((select x ->> 'division' = 'SUPPORT' and (x ->> 'amount')::numeric = 3000 and (x ->> 'editCount')::int = 1 and x ->> 'updatedBy' is not null
                     from jsonb_array_elements(accounts_manual_income_list(:'wab', null, null, null, false, 1, 100) -> 'items') x where x ->> 'id' = :'dinc'),
  'the list shows the edited values, how often and by whom');
select test.check((select h -> 0 ->> 'action' = 'MANUAL_INCOME_EDITED' and (h -> 0 -> 'before' ->> 'amount')::numeric = 2500 and (h -> 0 -> 'after' ->> 'amount')::numeric = 3000
                          and h -> 0 -> 'before' ->> 'division' = 'SALES' and h -> 0 -> 'after' ->> 'division' = 'SUPPORT' and h -> 0 ->> 'by' is not null and h -> 0 ->> 'at' is not null
                     from (select accounts_other_history('INCOME', :'dinc') h) x),
  'the audit history: previous value, new value, edited by and when');
select test.must_fail(format($$select accounts_manual_income_save(%L, null, %L, null, 'SALES', 'Setup', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, %L, null)$$, :'dinc', :'wab', :'pay_ref'),
  'an edit cannot take a reference already counted as a customer payment', 'CONFLICT');
select test.must_fail(format($$select accounts_manual_income_save(%L, null, %L, null, null, 'Annual support', null, 'Walk-in payer', current_date, 700, 'Subscription', 'CASH', null, null, null)$$, :'dinc', :'wbt'),
  'an edit cannot make a second copy of another entry (same payer, date and amount, no reference)', 'CONFLICT');
select test.must_fail(format($$select accounts_manual_income_save(%L, null, %L, null, 'SALES', 'Setup', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, null, null)$$, :'dinc2', :'wbt'),
  'a side the department does not have is refused on edit', 'no Sales side');
select test.must_fail(format($$select accounts_manual_income_save(gen_random_uuid(), null, %L, null, 'SALES', 'Setup', null, 'Client A', current_date, 10, 'Service fee', 'UPI', null, null, null)$$, :'wab'),
  'an unknown entry', 'NOT_FOUND');
select accounts_manual_income_void(:'dinc2', 'entered twice');
select test.must_fail(format($$select accounts_manual_income_save(%L, null, %L, null, null, 'Annual support', null, 'Walk-in payer', current_date, 800, 'Subscription', 'CASH', null, null, null)$$, :'dinc2', :'wbt'),
  'a removed entry cannot be edited', 'CONFLICT');
select test.check((select (x.n -> 'summary' ->> 'income')::numeric - (b.j -> 'summary' ->> 'income')::numeric = 3000 from (select test.r4_views() n) x, r4_before b),
  'a removed entry leaves the totals');

-- the Super Admin reads the same figures
select test.login('sa');
select test.check((select (j -> 'overview' -> 'money' ->> 'incomeTotal')::numeric = (j -> 'summary' ->> 'income')::numeric from (select test.r4_sa_views() j) x),
  'Super Admin: total income equals Accounts'' after the add, the edit and the removal');
select test.check((select bool_and((y ->> 'income')::numeric = (x ->> 'income')::numeric)
                     from (select test.r4_sa_views() j) v, jsonb_array_elements(j -> 'departments') x join jsonb_array_elements(j -> 'overview' -> 'departments') y on y ->> 'id' = x ->> 'departmentId'),
  '... and every department''s income');

-- ---------------------------------------------------------------------------
\echo '--- Other: Received From / Paid To'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Interest', current_date, 10, 'Bank', 'UPI', null, null, null, 'x')$$,
  'Received from is 2 to 200 characters', 'Received from');
select test.check((accounts_other_save('INCOME', null, '00000000-0000-4000-8000-0000000d0003', 'FD interest', current_date, 450, 'Interest', 'BANK_TRANSFER', null, 'R4-OTH-1', null, 'State Bank')
                   ->> 'party') = 'State Bank', 'Other income stores Received From');
select test.check((accounts_other_save('INCOME', null, '00000000-0000-4000-8000-0000000d0003', 'FD interest', current_date, 450, 'Interest', 'BANK_TRANSFER', null, 'R4-OTH-1', null, 'State Bank')
                   ->> 'replayed')::boolean, 'a retry returns the saved entry');
select (accounts_other_save('EXPENSE', null, '00000000-0000-4000-8000-0000000d0004', 'Printer ink', current_date, 300, 'Stationery', 'CASH', null, null, null, 'Ink World') ->> 'id') as oexp \gset
select test.check((select x ->> 'party' = 'Ink World' from jsonb_array_elements(accounts_other_transactions('EXPENSE') -> 'items') x where x ->> 'id' = :'oexp'),
  'Other expense stores Paid To and View Details lists it');
select accounts_other_save('EXPENSE', :'oexp', gen_random_uuid(), 'Printer ink', current_date, 350, 'Stationery', 'CASH', null, null, null, 'Ink World Traders');
select test.check((select x ->> 'party' = 'Ink World Traders' and (x ->> 'amount')::numeric = 350 from jsonb_array_elements(accounts_other_transactions('EXPENSE') -> 'items') x where x ->> 'id' = :'oexp'),
  'an edit changes the amount and Paid To');
select test.check((select exists (select 1 from jsonb_array_elements(h) e where e -> 'before' ->> 'party' = 'Ink World' and e -> 'after' ->> 'party' = 'Ink World Traders')
                          and exists (select 1 from jsonb_array_elements(h) e where (e -> 'before' ->> 'amount')::numeric = 300 and (e -> 'after' ->> 'amount')::numeric = 350)
                     from (select accounts_other_history('EXPENSE', :'oexp') h) x),
  'the history has the amount and Paid To before and after');
-- the 20270422000100 call (no party) still works and keeps the stored party
select accounts_other_save('EXPENSE', :'oexp', gen_random_uuid(), 'Printer ink', current_date, 360, 'Stationery', 'CASH', null, null, null);
select test.check((select x ->> 'party' = 'Ink World Traders' and (x ->> 'amount')::numeric = 360 from jsonb_array_elements(accounts_other_transactions('EXPENSE') -> 'items') x where x ->> 'id' = :'oexp'),
  'the older call without the party still edits and keeps Paid To');

\echo '=== ACCOUNTS DESK ROUND 4 TESTS PASSED ==='
rollback;

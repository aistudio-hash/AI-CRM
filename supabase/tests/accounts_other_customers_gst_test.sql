-- =============================================================================
-- Accounts desk, round 3 (migration 20270422000100): Other transactions added and edited by the accountant (with the audit history and a
-- supporting document), the totals they feed (Accounts, the desk, the Super Admin: once, never twice), the GST register with the customer's
-- GST received / outstanding and Sales / Support, the Customers ledger and the wider customer history.
-- Re-uses the users of rls_test.sql (sa, acc_m, acc_m2, dh_acc, dh_wab) and the invoices of the earlier suites. Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts desk round 3: Other transactions, GST register, Customers ledger'

begin;
reset role;
-- an earlier suite re-applies older finance functions (finance_notifications_test.sql): bring rounds 2 and 3 back, twice (safe to run twice)
-- 20270422000100 gave private.desk_invoice_rows one more column: the round-2 file can only re-create it once it is dropped (then round 3 again)
drop function if exists private.desk_invoice_rows(uuid);
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
insert into accounts_desk_members (profile_id) values (test.id('acc_m')) on conflict (profile_id) do nothing;
select test.dept('wabastore') as wab \gset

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
      'select accounts_other_save(''INCOME'', null, gen_random_uuid(), ''Interest'', current_date, 10, ''Bank'', ''UPI'', null, null, null)',
      'select accounts_other_save(''EXPENSE'', gen_random_uuid(), gen_random_uuid(), ''Rent'', current_date, 10, ''Rent'', ''UPI'', null, null, null)',
      'select accounts_other_transactions()', 'select accounts_other_history(''INCOME'', gen_random_uuid())',
      'select finance_document_begin_upload(''bill.pdf'', ''application/pdf'', 100)', 'select finance_document_download(gen_random_uuid())',
      'select finance_document_complete_upload(gen_random_uuid(), 100)', 'select finance_document_abort_upload(gen_random_uuid())',
      'select accounts_gst_register()', 'select accounts_customer_ledger()', 'select accounts_desk_customer_history(gen_random_uuid())'] loop
      begin
        execute q;
        raise exception 'TEST FAILED: % ran %', u, q;
      exception when others then
        if sqlerrm like 'TEST FAILED%' then raise; end if;
        if sqlerrm not like 'FORBIDDEN%' then raise exception 'TEST FAILED: % got % for %', u, sqlerrm, q; end if;
      end;
    end loop;
  end loop;
  raise notice 'ok - another Accounts member, the Accounts head, a Department Head and the Super Admin login are refused by every new function';
end $$;
select test.login('acc_m');
select test.must_fail($$select count(*) from finance_documents$$, 'no one reads the documents table directly (only through the checked functions)', 'permission denied');
select test.must_fail($$select private.other_income_json(null::manual_income_entries)$$, 'the private helpers cannot be called', 'permission denied');

-- ---------------------------------------------------------------------------
\echo '--- add Other income and expenses'
-- ---------------------------------------------------------------------------
select test.login('acc_m');
create temp table r3_before as select accounts_finance_summary() s, accounts_finance_by_department() -> -1 o, accounts_other_transactions() t;
grant all on r3_before to authenticated;

select test.must_fail($$select accounts_other_save('TRANSFER', null, gen_random_uuid(), 'Interest', current_date, 10, 'Bank', 'UPI', null, null, null)$$, 'the type is Income or Expense', 'Income or Expense');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), ' ', current_date, 10, 'Bank', 'UPI', null, null, null)$$, 'the title is required', 'title');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Interest', current_date, 0, 'Bank', 'UPI', null, null, null)$$, 'zero is refused', 'amount above zero');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Interest', current_date, 10.005, 'Bank', 'UPI', null, null, null)$$, 'three decimals are refused', 'amount above zero');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Interest', current_date + 3, 10, 'Bank', 'UPI', null, null, null)$$, 'a future date is refused', 'today or earlier');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Interest', current_date, 10, 'x', 'UPI', null, null, null)$$, 'the category is required', 'category');
select test.must_fail($$select accounts_other_save('EXPENSE', null, gen_random_uuid(), 'Rent', current_date, 10, 'Rent', 'BITCOIN', null, null, null)$$, 'an unknown payment mode is refused', 'payment mode');
select test.must_fail($$select accounts_other_save('INCOME', null, null, 'Interest', current_date, 10, 'Bank', 'UPI', null, null, null)$$, 'a new entry needs its request id', 'request');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Interest', current_date, 10, 'Bank', 'UPI', null, null, gen_random_uuid())$$,
  'a document that was not uploaded is refused', 'supporting document');

select accounts_other_save('INCOME', null, '00000000-0000-4000-8000-0000000c0001', 'Bank interest', current_date, 1200, 'Interest', 'BANK_TRANSFER', 'Quarterly interest', 'R3-INT-1', null);
select test.check((accounts_other_save('INCOME', null, '00000000-0000-4000-8000-0000000c0001', 'Bank interest', current_date, 1200, 'Interest', 'BANK_TRANSFER', 'Quarterly interest', 'R3-INT-1', null)
                   ->> 'replayed')::boolean, 'a double click returns the saved entry (one entry)');
select accounts_other_save('EXPENSE', null, '00000000-0000-4000-8000-0000000c0002', 'Office rent', current_date, 800, 'Rent', 'CASH', 'December', 'R3-RENT-1', null);
select accounts_other_save('EXPENSE', null, '00000000-0000-4000-8000-0000000c0002', 'Office rent', current_date, 800, 'Rent', 'CASH', 'December', 'R3-RENT-1', null);
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Same money', current_date, 5, 'Interest', 'UPI', null, 'r3-int-1', null)$$,
  'income with a reference already counted is refused', 'CONFLICT');
reset role;
select test.check((select count(*) = 1 from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000c0001' and department_id is null and title = 'Bank interest'
                     and other_name = 'Interest' and payment_method = 'BANK_TRANSFER' and reference = 'R3-INT-1' and status = 'ACTIVE'),
  'the income is one manual-income entry booked to Other, with its title, category, mode and reference');
select test.check((select count(*) = 1 from department_expenses e where request_id = '00000000-0000-4000-8000-0000000c0002' and is_other and payment_method = 'CASH'
                     and reference = 'R3-RENT-1' and notes = 'December' and description = 'Office rent' and category = 'Rent'
                     and not exists (select 1 from expense_allocations a where a.expense_id = e.id)),
  'the expense is one expense booked to Other (no department), with its mode, reference and description');
select id as oinc from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000c0001' \gset
select id as oexp from department_expenses where request_id = '00000000-0000-4000-8000-0000000c0002' \gset
set role authenticated;
select test.login('acc_m');

-- ---------------------------------------------------------------------------
\echo '--- the totals: once, everywhere'
-- ---------------------------------------------------------------------------
select test.check((select (accounts_finance_summary() ->> 'income')::numeric - (s ->> 'income')::numeric = 1200 from r3_before), 'company income grows by the Other income once');
select test.check((select (accounts_finance_summary() ->> 'expenses')::numeric - (s ->> 'expenses')::numeric = 800 from r3_before), 'company expenses grow by the Other expense once');
select test.check((select (n ->> 'income')::numeric - (o ->> 'income')::numeric = 1200 and (n ->> 'expenses')::numeric - (o ->> 'expenses')::numeric = 800
                     from (select accounts_finance_by_department() -> -1 n) x, r3_before), 'the Other card grows by both');
select test.check((select (t -> 'totals' ->> 'income')::numeric = (o ->> 'income')::numeric and (t -> 'totals' ->> 'expenses')::numeric = (o ->> 'expenses')::numeric
                     from (select accounts_other_transactions() t, accounts_finance_by_department() -> -1 o) x),
  'View Details'' totals are the Other card''s figures');
select test.check(accounts_desk_finance_summary() = accounts_finance_summary(), 'the desk reads the same summary');

-- ---------------------------------------------------------------------------
\echo '--- edit, with the history'
-- ---------------------------------------------------------------------------
select accounts_other_save('INCOME', :'oinc', gen_random_uuid(), 'Bank interest Q3', current_date - 1, 1500, 'Interest', 'UPI', 'Corrected', 'R3-INT-1', null);
select test.check((select (accounts_finance_summary() ->> 'income')::numeric - (s ->> 'income')::numeric = 1500 from r3_before),
  'an edit replaces the amount: income grows by the new amount, not both');
select test.check((select (n ->> 'income')::numeric - (o ->> 'income')::numeric = 1500 from (select accounts_finance_by_department() -> -1 n) x, r3_before), 'and the Other card the same');
select test.check((select x ->> 'title' = 'Bank interest Q3' and (x ->> 'amount')::numeric = 1500 and x ->> 'paymentMethod' = 'UPI' and (x ->> 'editCount')::int = 1 and x ->> 'updatedBy' is not null
                     from jsonb_array_elements(accounts_other_transactions('INCOME') -> 'items') x where x ->> 'id' = :'oinc'),
  'the list shows the edited values, how often and by whom');
select test.check((select h -> 0 ->> 'action' = 'OTHER_INCOME_EDITED' and (h -> 0 -> 'before' ->> 'amount')::numeric = 1200 and (h -> 0 -> 'after' ->> 'amount')::numeric = 1500
                          and h -> 0 -> 'before' ->> 'title' = 'Bank interest' and h -> 0 ->> 'by' is not null
                          and exists (select 1 from jsonb_array_elements(h) e where e ->> 'action' = 'MANUAL_INCOME_ADDED')
                     from (select accounts_other_history('INCOME', :'oinc') h) x),
  'the history: who edited, the values before and after, and when it was added');
select accounts_other_save('EXPENSE', :'oexp', gen_random_uuid(), 'Office rent', current_date, 900, 'Premises', 'BANK_TRANSFER', 'December', 'R3-RENT-1', null);
select test.check((select (accounts_finance_summary() ->> 'expenses')::numeric - (s ->> 'expenses')::numeric = 900 from r3_before), 'an expense edit replaces its amount in the company expenses');
select test.check((select h -> 0 ->> 'action' = 'OTHER_EXPENSE_EDITED' and h -> 0 -> 'before' ->> 'category' = 'Rent' and h -> 0 -> 'after' ->> 'category' = 'Premises'
                     from (select accounts_other_history('EXPENSE', :'oexp') h) x), 'the expense history has the before and after');
select test.must_fail(format($$select accounts_other_save('INCOME', %L, gen_random_uuid(), 'x y', current_date, 1, 'Interest', 'UPI', null, null, null)$$, :'oexp'),
  'an expense cannot be edited as income', 'NOT_FOUND');
select test.must_fail($$select accounts_other_save('INCOME', gen_random_uuid(), gen_random_uuid(), 'x y', current_date, 1, 'Interest', 'UPI', null, null, null)$$, 'an unknown entry', 'NOT_FOUND');
-- a department's income and a department's expense are not Other: they are not edited here
select accounts_manual_income_record('00000000-0000-4000-8000-0000000c0003', :'wab', null, current_date, 300, 'UPI', 'Dept client', 'SALES', null, 'R3-DEPT-1');
reset role;
select id as dinc from manual_income_entries where request_id = '00000000-0000-4000-8000-0000000c0003' \gset
select e.id as dexp from department_expenses e where exists (select 1 from expense_allocations a where a.expense_id = e.id) limit 1 \gset
set role authenticated;
select test.login('acc_m');
select test.must_fail(format($$select accounts_other_save('INCOME', %L, gen_random_uuid(), 'x y', current_date, 1, 'Interest', 'UPI', null, null, null)$$, :'dinc'),
  'a department''s income is not edited as Other', 'NOT_FOUND');
select test.must_fail(format($$select accounts_other_save('EXPENSE', %L, gen_random_uuid(), 'x y', current_date, 1, 'Rent', 'UPI', null, null, null)$$, :'dexp'),
  'a department''s expense is not edited as Other', 'NOT_FOUND');
select test.must_fail(format($$select accounts_other_save('INCOME', %L, gen_random_uuid(), 'Bank interest Q3', current_date, 1500, 'Interest', 'UPI', null, 'r3-dept-1', null)$$, :'oinc'),
  'an edit cannot take a reference already counted', 'CONFLICT');
-- a removed entry cannot be edited, and it leaves the totals
select accounts_manual_income_void(:'oinc', 'Entered twice by mistake');
select test.must_fail(format($$select accounts_other_save('INCOME', %L, gen_random_uuid(), 'x y', current_date, 1, 'Interest', 'UPI', null, null, null)$$, :'oinc'),
  'a removed entry cannot be edited', 'CONFLICT');
select test.check((select (accounts_finance_summary() ->> 'income')::numeric - (s ->> 'income')::numeric = 300 from r3_before)
                  and not exists (select 1 from jsonb_array_elements(accounts_other_transactions() -> 'items') x where x ->> 'id' = :'oinc'),
  'a removed entry leaves the totals and the list (only the department income is left)');

-- the Super Admin reads the same figures after the add, the edits and the removal
reset role;
create or replace function test.r3_views() returns jsonb language sql as $$
  select jsonb_build_object('overview', dashboard_company_overview(), 'summary', accounts_finance_summary(), 'other', accounts_finance_by_department() -> -1)
$$;
grant execute on function test.r3_views() to authenticated;
set role authenticated;
select test.login('sa');
select test.check((select (j -> 'overview' -> 'money' ->> 'incomeTotal')::numeric = (j -> 'summary' ->> 'income')::numeric
                          and (j -> 'overview' -> 'money' ->> 'expensesTotal')::numeric = (j -> 'summary' ->> 'expenses')::numeric from (select test.r3_views() j) x),
  'Super Admin: total income and expenses equal Accounts'' after the Other add, edits and removal');
select test.login('acc_m');

-- ---------------------------------------------------------------------------
\echo '--- the list'
-- ---------------------------------------------------------------------------
select test.check((accounts_other_transactions('EXPENSE', 'premises') ->> 'total')::int = 1, 'the search and type filter');
select test.check((select bool_and(x ->> 'kind' = 'EXPENSE') from jsonb_array_elements(accounts_other_transactions('EXPENSE', null, null, null, 1, 100) -> 'items') x), 'Expense lists only expenses');
select test.check((accounts_other_transactions(null, null, current_date + 1, current_date + 2) ->> 'total')::int = 0, 'the date filter');
select test.must_fail($$select accounts_other_transactions(null, null, current_date, current_date - 1)$$, 'a reversed range is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_other_history('TRANSFER', gen_random_uuid())$$, 'the history needs Income or Expense', 'VALIDATION_ERROR');

-- ---------------------------------------------------------------------------
\echo '--- supporting documents'
-- ---------------------------------------------------------------------------
select test.must_fail($$select finance_document_begin_upload('page.html', 'text/html', 100)$$, 'only images and PDFs', 'VALIDATION_ERROR');
select test.must_fail($$select finance_document_begin_upload('big.pdf', 'application/pdf', 5242881)$$, 'at most 5 MB', 'VALIDATION_ERROR');
select (finance_document_begin_upload('../../rent bill.pdf', 'application/pdf', 1000)).id as doc \gset
reset role;
select test.check((select status = 'PENDING' and storage_bucket = 'finance-documents' and storage_path like 'other/' || id || '/%' and storage_path not like '%..%' and uploader_id = test.id('acc_m')
                     from finance_documents where id = :'doc'), 'the upload is booked PENDING under its own folder (no path from the file name)');
set role authenticated;
select test.login('acc_m');
select test.must_fail(format($$select accounts_other_save('EXPENSE', %L, gen_random_uuid(), 'Office rent', current_date, 900, 'Premises', 'CASH', null, null, %L)$$, :'oexp', :'doc'),
  'a document still uploading cannot be attached', 'supporting document');
select test.must_fail(format($$select finance_document_download(%L)$$, :'doc'), 'nor opened', 'NOT_FOUND');
select finance_document_complete_upload(:'doc', 1000, 'etag-1');
select accounts_other_save('EXPENSE', :'oexp', gen_random_uuid(), 'Office rent', current_date, 900, 'Premises', 'CASH', null, null, :'doc');
select test.check((select x -> 'document' ->> 'id' = :'doc' from jsonb_array_elements(accounts_other_transactions('EXPENSE') -> 'items') x where x ->> 'id' = :'oexp'),
  'the uploaded document is attached and listed');
select test.check((finance_document_download(:'doc')).id = :'doc'::uuid, 'the accountant opens it');
reset role;
select test.check((select count(*) >= 1 from audit_logs where action = 'FINANCE_DOCUMENT_VIEWED' and entity_id = :'doc'::uuid)
                  and (select count(*) = 1 from audit_logs where action = 'FINANCE_DOCUMENT_ADDED' and entity_id = :'doc'::uuid), 'adding and opening a document are audited');
-- someone else's upload cannot be attached
insert into finance_documents (id, uploader_id, file_name, mime_type, size_bytes, status, storage_path)
values ('00000000-0000-4000-8000-0000000c00d1', test.id('acc_m2'), 'x.pdf', 'application/pdf', 10, 'READY', 'other/00000000-0000-4000-8000-0000000c00d1/x.pdf');
set role authenticated;
select test.login('acc_m');
select test.must_fail($$select accounts_other_save('INCOME', null, gen_random_uuid(), 'Someone else', current_date, 5, 'Interest', 'UPI', null, null, '00000000-0000-4000-8000-0000000c00d1')$$,
  'a document uploaded by someone else cannot be attached', 'supporting document');

-- ---------------------------------------------------------------------------
\echo '--- GST register'
-- ---------------------------------------------------------------------------
create temp table gr as select accounts_gst_register(null, null, null, null, null, null, 1, 100) l, accounts_gst_invoices(null, null, null, null, null, 1, 100) o;
grant all on gr to authenticated;
select test.check((select (l -> 'counts') = (o -> 'counts') and (l ->> 'total')::int = (o ->> 'total')::int from gr), 'the register has the same invoices as the GST dashboard');
select test.check((select (l -> 'summary' ->> 'taxable')::numeric = (o -> 'summary' ->> 'taxable')::numeric and (l -> 'summary' ->> 'gst')::numeric = (o -> 'summary' ->> 'gst')::numeric
                          and (l -> 'summary' ->> 'paid')::numeric = (o -> 'summary' ->> 'paid')::numeric and (l -> 'summary' ->> 'invoiceCount')::int = (o -> 'counts' ->> 'ALL')::int from gr),
  'and the same taxable, GST and paid totals');
select test.check((select bool_and((i ->> 'gstPaid')::numeric + (i ->> 'gstOutstanding')::numeric = (i ->> 'totalGst')::numeric
                                   and (i ->> 'gstPaid')::numeric between 0 and (i ->> 'totalGst')::numeric
                                   and (i ->> 'status' <> 'PAID' or (i ->> 'gstOutstanding')::numeric = 0)
                                   and (i ->> 'status' <> 'UNPAID' or (i ->> 'gstPaid')::numeric = 0)) from gr, jsonb_array_elements(l -> 'items') i),
  'each row: GST received + outstanding GST = its GST; paid has none outstanding, unpaid none received');
select test.check((select (l -> 'summary' ->> 'gstReceived')::numeric + (l -> 'summary' ->> 'gstOutstanding')::numeric = (l -> 'summary' ->> 'gst')::numeric from gr),
  'the cards: GST received + outstanding = total GST');
select test.check((select coalesce(bool_and(i ->> 'division' = 'SALES'), true) from jsonb_array_elements(accounts_gst_register(null, null, null, 'SALES', null, null, 1, 100) -> 'items') i)
                  and (select coalesce(bool_and(i ->> 'division' = 'SUPPORT'), true) from jsonb_array_elements(accounts_gst_register(null, null, null, 'support', null, null, 1, 100) -> 'items') i)
                  and (accounts_gst_register(null, null, null, 'SALES') ->> 'total')::int + (accounts_gst_register(null, null, null, 'SUPPORT') ->> 'total')::int
                      <= (accounts_gst_register() ->> 'total')::int,
  'the Sales / Support filter');
select test.check(coalesce((select bool_and(i ->> 'status' = 'PARTIAL') from jsonb_array_elements(accounts_gst_register('PARTIAL', null, null, null, null, null, 1, 100) -> 'items') i), true)
                  and coalesce((select bool_and(i ->> 'departmentId' = :'wab') from jsonb_array_elements(accounts_gst_register(null, null, :'wab', null, null, null, 1, 100) -> 'items') i), true),
  'the status and department filters');
select test.check((accounts_gst_register(null, null, null, null, '2026-04-01', '2027-03-31') ->> 'total')::int
                  = (select count(*) from gr, jsonb_array_elements(l -> 'items') i where (i ->> 'invoiceDate')::date between '2026-04-01' and '2027-03-31'),
  'a financial year holds exactly the invoices dated in it');
select test.must_fail($$select accounts_gst_register(null, null, null, 'BOTH')$$, 'an unknown side is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_gst_register('PENDING')$$, 'an unknown status is refused', 'VALIDATION_ERROR');
select test.must_fail($$select accounts_gst_register(null, null, null, null, current_date, current_date - 1)$$, 'a reversed range is refused', 'VALIDATION_ERROR');

-- ---------------------------------------------------------------------------
\echo '--- Customers ledger'
-- ---------------------------------------------------------------------------
create temp table cl as select accounts_customer_ledger(null, null, null, null, null, null, 1, 100) l;
grant all on cl to authenticated;
select test.check((select count(distinct i ->> 'customerId') = jsonb_array_length(l -> 'items') from cl, jsonb_array_elements(l -> 'items') i group by l), 'one row per customer: no duplicate profiles');
select test.check((select (c.l -> 'summary' ->> 'invoiced')::numeric = (g.l -> 'summary' ->> 'invoiced')::numeric and (c.l -> 'summary' ->> 'paid')::numeric = (g.l -> 'summary' ->> 'paid')::numeric
                     from cl c, gr g), 'every invoice is counted once under its customer (the ledger''s totals are the GST register''s)');
select test.check((select bool_and((i ->> 'paid')::numeric + (i ->> 'outstanding')::numeric = (i ->> 'invoiced')::numeric
                                   and case i ->> 'status' when 'PAID' then (i ->> 'outstanding')::numeric = 0 and (i ->> 'invoiceCount')::int > 0
                                                           when 'UNPAID' then (i ->> 'paid')::numeric = 0 and (i ->> 'outstanding')::numeric > 0
                                                           when 'PARTIAL' then (i ->> 'paid')::numeric > 0 and (i ->> 'outstanding')::numeric > 0
                                                           else (i ->> 'invoiceCount')::int = 0 end) from cl, jsonb_array_elements(l -> 'items') i),
  'each customer: paid + outstanding = invoiced, and the status follows from them');
select test.check(coalesce((select bool_and(i ->> 'status' = 'UNPAID') from jsonb_array_elements(accounts_customer_ledger(null, null, null, 'UNPAID', null, null, 1, 100) -> 'items') i), true)
                  and coalesce((select bool_and(i ->> 'departmentId' = :'wab') from jsonb_array_elements(accounts_customer_ledger(null, :'wab', null, null, null, null, 1, 100) -> 'items') i), true)
                  and coalesce((select bool_and(i ->> 'businessType' in ('SALES', 'BOTH')) from jsonb_array_elements(accounts_customer_ledger(null, null, 'SALES', null, null, null, 1, 100) -> 'items') i), true),
  'the status, department and Sales / Support filters');
select test.check((accounts_customer_ledger(null, null, null, null, current_date + 1, current_date + 2) ->> 'total')::int = 0, 'a date range keeps the customers invoiced in it');
select test.must_fail($$select accounts_customer_ledger(null, null, null, 'OVERDUE')$$, 'an unknown status is refused', 'VALIDATION_ERROR');

-- ---------------------------------------------------------------------------
\echo '--- customer history'
-- ---------------------------------------------------------------------------
reset role;
select customer_id as hcust from generated_invoices where cancelled_at is null limit 1 \gset
set role authenticated;
select test.login('acc_m');
select test.check((select jsonb_typeof(h -> 'receipts') = 'array' and jsonb_typeof(h -> 'adjustments') = 'array' and (h ->> 'discountsRecorded')::boolean = false
                          and (select bool_and(i ? 'division' and i ? 'gstin' and i ? 'taxTreatment') from jsonb_array_elements(h -> 'invoices') i)
                     from (select accounts_desk_customer_history(:'hcust') h) x),
  'the history adds the receipts, the adjustments and each invoice''s side, GSTIN and tax treatment (and says discounts are not recorded)');
select test.check((select (i ->> 'invoiced')::numeric = (h -> 'summary' ->> 'invoiced')::numeric
                     from (select accounts_desk_customer_history(:'hcust') h) x, cl, jsonb_array_elements(cl.l -> 'items') i where i ->> 'customerId' = :'hcust'),
  'the ledger and the history agree on what the customer was invoiced');

rollback;
\echo '=== ACCOUNTS DESK ROUND 3 TESTS PASSED ==='

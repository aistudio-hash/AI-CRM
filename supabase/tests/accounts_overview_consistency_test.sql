-- =============================================================================
-- Accounts figures are the same wherever they are shown. The Super Admin Overview reads dashboard_company_overview();
-- the Accounts Department (Super Admin -> Departments -> Accounts, and the Accounts team's own dashboard) reads
-- accounts_finance_summary / _by_department / _trend and accounts_payment_counts. Runs after dashboards_test.sql on the
-- same database and re-uses its users (sa, acc_m, dh_acc, dh_wab). Every change is rolled back: the database is left as it was.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts Department and Super Admin Overview show the same figures'

reset role;

-- Both screens' figures, read as the Super Admin (the only role that may call the company overview).
create or replace function test.acct_views() returns jsonb language sql as $$
  select jsonb_build_object(
    'overview', dashboard_company_overview(),
    'summary', accounts_finance_summary(),
    'departments', accounts_finance_by_department(),
    'trend', accounts_finance_trend(12),
    'counts', accounts_payment_counts())
$$;

-- '' when every figure the two screens have in common agrees; otherwise what differs.
create or replace function test.acct_diff(j jsonb) returns text language plpgsql as $$
declare
  o jsonb := j -> 'overview'; s jsonb := j -> 'summary'; t jsonb := j -> 'trend' -> 'months'; r text := '';
  last_m jsonb := (j -> 'trend' -> 'months') -> -1; d record;
begin
  if (o -> 'money' ->> 'incomeTotal')::numeric <> (s ->> 'income')::numeric then r := r || ' incomeTotal;'; end if;
  if (o -> 'money' ->> 'expensesTotal')::numeric <> (s ->> 'expenses')::numeric then r := r || ' expensesTotal;'; end if;
  if (o -> 'money' ->> 'expensesPending')::numeric <> (s ->> 'expensesPending')::numeric then r := r || ' expensesPending;'; end if;
  if (s ->> 'net')::numeric <> (s ->> 'income')::numeric - (s ->> 'expenses')::numeric then r := r || ' net;'; end if;
  if (o -> 'money' ->> 'incomeThisMonth')::numeric <> (last_m ->> 'income')::numeric then r := r || ' incomeThisMonth;'; end if;
  if (o -> 'money' ->> 'expensesThisMonth')::numeric <> (last_m ->> 'expenses')::numeric then r := r || ' expensesThisMonth;'; end if;
  if o -> 'trend' is distinct from t then r := r || ' trend;'; end if;
  if (o -> 'money' ->> 'pendingConfirmations')::bigint <> (j -> 'counts' ->> 'requestsPending')::bigint then r := r || ' pendingConfirmations;'; end if;
  -- every revenue department: the same earnings and expenses on both screens
  for d in select x ->> 'departmentId' as id, (x ->> 'income')::numeric as income, (x ->> 'expenses')::numeric as expenses
             from jsonb_array_elements(j -> 'departments') x where x ->> 'departmentId' is not null loop  -- Other (20270420000100) is in the company totals
    if not exists (select 1 from jsonb_array_elements(o -> 'departments') y
                    where y ->> 'id' = d.id and (y ->> 'income')::numeric = d.income and (y ->> 'expenses')::numeric = d.expenses) then
      r := r || ' department ' || d.id || ';';
    end if;
  end loop;
  return r;
end $$;
grant execute on function test.acct_views(), test.acct_diff(jsonb) to authenticated;

set role authenticated;
select test.login('sa');

-- 1. The seeded records
create temp table acct_base as select test.acct_views() as j;
grant all on acct_base to authenticated;
select test.check((select test.acct_diff(j) = '' from acct_base), 'the Overview and the Accounts Department agree on the seeded records: ' || (select test.acct_diff(j) from acct_base));
select test.check((select (j -> 'summary' ->> 'incomeCount')::int > 0 and (j -> 'summary' ->> 'expenseCount')::int > 0 from acct_base), 'the seed has income and expenses, so the comparison is not of two zeros');
select test.admin_check($q$select (j -> 'summary' ->> 'income')::numeric = (select coalesce(sum(amount), 0) from private.verified_income()) from acct_base$q$,
  'income is verified payments only (a pending or reversed payment is not income)');
select test.admin_check($q$select (j -> 'summary' ->> 'expenses')::numeric = (select coalesce(sum(amount), 0) from department_expenses) from acct_base$q$,
  'expenses are the recorded expenses, each counted once');

-- 2. A new expense moves both screens by the same amount
begin;
select test.login('acc_m');
select accounts_add_expense(current_date, 'Consistency test expense', null, 'Office', 1234, 'PAID', null);
select test.login('sa');
create temp table acct_exp as select test.acct_views() as j;
select test.check((select test.acct_diff(j) = '' from acct_exp), 'after adding an expense both screens still agree: ' || (select test.acct_diff(j) from acct_exp));
select test.check((select (e.j -> 'overview' -> 'money' ->> 'expensesTotal')::numeric - (b.j -> 'overview' -> 'money' ->> 'expensesTotal')::numeric = 1234
                          and (e.j -> 'summary' ->> 'expenses')::numeric - (b.j -> 'summary' ->> 'expenses')::numeric = 1234
                          and (e.j -> 'overview' -> 'money' ->> 'expensesThisMonth')::numeric - (b.j -> 'overview' -> 'money' ->> 'expensesThisMonth')::numeric = 1234
                          and (e.j -> 'summary' ->> 'net')::numeric - (b.j -> 'summary' ->> 'net')::numeric = -1234
                     from acct_exp e, acct_base b), 'the new expense raises expenses by its amount on the Overview and in Accounts, and lowers net by it');
rollback;

-- 3. Verifying a payment moves both screens by the same amount
begin;
reset role;
create temp table acct_pending as select id from customer_payments where status = 'PENDING' order by amount limit 1;
-- a UPI / bank payment can be verified only with its reference number (the business rule stays; the seeded record just needs one)
update customer_payments set reference = coalesce(reference, 'TXN-CONSISTENCY-1') where id = (select id from acct_pending);
grant all on acct_pending to authenticated;
set role authenticated;
select test.login('acc_m');
select accounts_verify_payment((select id from acct_pending), null);
select test.login('sa');
create temp table acct_pay as select test.acct_views() as j;
select test.check((select test.acct_diff(j) = '' from acct_pay), 'after verifying a payment both screens still agree: ' || (select test.acct_diff(j) from acct_pay));
select test.check((select (p.j -> 'summary' ->> 'income')::numeric > (b.j -> 'summary' ->> 'income')::numeric
                          and (p.j -> 'summary' ->> 'income')::numeric - (b.j -> 'summary' ->> 'income')::numeric
                            = (p.j -> 'overview' -> 'money' ->> 'incomeTotal')::numeric - (b.j -> 'overview' -> 'money' ->> 'incomeTotal')::numeric
                     from acct_pay p, acct_base b), 'a verified payment becomes income, by the same amount, on both screens');
rollback;

-- 4. Nothing recorded: zeros, not invented figures
begin;
reset role;
set local session_replication_role = replica;
delete from customer_payments;
delete from addon_payments;
delete from invoice_payments;
delete from department_expenses;
set local session_replication_role = origin;
set role authenticated;
select test.login('sa');
create temp table acct_empty as select test.acct_views() as j;
select test.check((select test.acct_diff(j) = '' from acct_empty), 'with no records both screens agree: ' || (select test.acct_diff(j) from acct_empty));
select test.check((select (j -> 'summary' ->> 'income')::numeric = 0 and (j -> 'summary' ->> 'expenses')::numeric = 0 and (j -> 'summary' ->> 'net')::numeric = 0
                          and (j -> 'summary' ->> 'incomeCount')::int = 0 and (j -> 'summary' ->> 'expenseCount')::int = 0 from acct_empty), 'with no records Accounts shows 0 income, 0 expenses and 0 net');
select test.check((select not exists (select 1 from jsonb_array_elements(j -> 'departments') d where (d ->> 'income')::numeric <> 0 or (d ->> 'expenses')::numeric <> 0) from acct_empty), 'with no records every department shows 0');
rollback;

-- 5. Who may read the figures (unchanged: Accounts staff and the Super Admin; nobody else)
reset role;
set role authenticated;
select test.login('sa');
select test.check((select (accounts_finance_summary() ->> 'income') is not null), 'the Super Admin can read the Accounts figures');
select test.login('acc_m');
select test.check((select (accounts_finance_summary() ->> 'income') is not null), 'Accounts staff can read them');
select test.login('dh_wab');
select test.must_fail($$select accounts_finance_summary()$$, 'another department''s head cannot read the Accounts summary', 'Accounts department');
select test.must_fail($$select accounts_finance_by_department()$$, 'nor the department figures', 'Accounts department');
select test.must_fail($$select accounts_finance_trend(12)$$, 'nor the trend', 'Accounts department');
reset role;

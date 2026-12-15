-- =============================================================================
-- Accounts: income / expenses / net by department and Sales / Support (migration 20270506000100). Re-uses the users of rls_test.sql
-- (acc_m, dh_wab). Everything is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Accounts: department and division summary'

begin;
reset role;
-- an earlier suite re-applies older finance functions: bring rounds 2, 3 and 4 back (each safe to run twice)
drop function if exists private.desk_invoice_rows(uuid);
\i supabase/migrations/20270421000100_accounts_desk_round2.sql
\i supabase/migrations/20270422000100_accounts_other_customers_gst.sql
\i supabase/migrations/20270423000100_accounts_desk_all_staff.sql
\i supabase/migrations/20270506000100_accounts_division_summary.sql
\i supabase/migrations/20270506000100_accounts_division_summary.sql
select test.dept('whatsbox') as wb, test.dept('wabastore') as ws, test.dept('wabatalk') as wt \gset

-- known figures: Whatsbox Sales 1000 + Support 500 manual income; Wabastore income with no division (must be flagged, not guessed);
-- a Whatsbox Sales expense 200 and a Whatsbox expense with no side 70; an expense dated outside the filter below
insert into manual_income_entries (department_id, division, income_date, amount, source) values
  (:'wb', 'SALES', date '2031-05-10', 1000, 'test'), (:'wb', 'SUPPORT', date '2031-05-11', 500, 'test'), (:'ws', null, date '2031-05-12', 300, 'test'),
  (:'wb', 'SALES', date '2030-01-01', 7, 'test');
with e as (insert into department_expenses (expense_date, description, category, amount, division) values
  (date '2031-05-13', 'sales ads', 'Marketing', 200, 'SALES'), (date '2031-05-14', 'no side', 'Misc', 70, null), (date '2030-01-02', 'old', 'Misc', 9, 'SALES') returning id, amount)
insert into expense_allocations (expense_id, department_id, amount) select id, :'wb', amount from e;

select test.login('acc_m');
create or replace function test.row(p_dept uuid, p_div text) returns jsonb language sql as $$
  select x from jsonb_array_elements(accounts_division_summary(null, null, date '2031-05-01', date '2031-05-31') -> 'rows') x
   where (x ->> 'departmentId')::uuid = p_dept and x ->> 'division' = p_div
$$;
select test.check((test.row(:'wb', 'SALES') ->> 'income')::numeric = 1000 and (test.row(:'wb', 'SALES') ->> 'expense')::numeric = 200 and (test.row(:'wb', 'SALES') ->> 'net')::numeric = 800,
  'Whatsbox Sales: income 1000, expense 200, net 800 (dated records outside the range are left out)');
select test.check((test.row(:'wb', 'SUPPORT') ->> 'income')::numeric = 500 and (test.row(:'wb', 'SUPPORT') ->> 'expense')::numeric = 0, 'Whatsbox Support: income 500, expense 0');
select test.check((test.row(:'wb', 'UNCLASSIFIED') ->> 'expense')::numeric = 70, 'a Whatsbox expense with no side is flagged as not classified, not guessed');
select test.check((test.row(:'ws', 'UNCLASSIFIED') ->> 'income')::numeric = 300, 'Wabastore income with no division is flagged as not classified');
select test.check(test.row(:'ws', 'SALES') is not null and test.row(:'ws', 'SUPPORT') is not null, 'Wabastore has a Sales row and a Support row even when empty');
select test.check(test.row(:'wt', 'SALES') is null and test.row(:'wt', 'SUPPORT') is not null, 'a Support-only department (Wabatalk) has no Sales row');

-- no double counting: department totals (Sales + Support + not classified) equal the department's figures on the Department Income card
select test.check(not exists (
  select 1 from jsonb_array_elements(accounts_finance_by_department()) d
   where not coalesce((d ->> 'isOther')::boolean, false)
     and ((d ->> 'income')::numeric <> coalesce((select sum((x ->> 'income')::numeric) from jsonb_array_elements(accounts_division_summary() -> 'rows') x where x ->> 'departmentId' = d ->> 'departmentId'), 0)
       or (d ->> 'expenses')::numeric <> coalesce((select sum((x ->> 'expense')::numeric) from jsonb_array_elements(accounts_division_summary() -> 'rows') x where x ->> 'departmentId' = d ->> 'departmentId'), 0))),
  'Sales + Support + not classified equals the Department Income card for every department (no double counting)');

-- filters
select test.check(jsonb_array_length(accounts_division_summary(:'wb', 'SUPPORT') -> 'rows') = 1, 'the department and division filters narrow the list');
select test.check(jsonb_array_length(accounts_division_summary(:'wb', 'UNCLASSIFIED') -> 'rows') = 1, 'the not-classified filter lists only unclassified records');
do $$ begin
  begin perform accounts_division_summary(null, 'BOTH'); raise exception 'TEST FAILED: a wrong division was accepted';
  exception when others then if sqlerrm not like 'VALIDATION_ERROR%' then raise; end if; end;
  begin perform accounts_division_summary(null, null, date '2031-06-01', date '2031-05-01'); raise exception 'TEST FAILED: a backwards range was accepted';
  exception when others then if sqlerrm not like 'VALIDATION_ERROR%' then raise; end if; end;
end $$;

-- somebody outside Accounts is refused
select test.login('dh_wab');
do $$ begin
  begin perform accounts_division_summary(); raise exception 'TEST FAILED: a Sales head read the Accounts summary';
  exception when others then if sqlerrm like 'TEST FAILED%' then raise; end if; end;
end $$;

\echo '=== ACCOUNTS DIVISION SUMMARY TESTS PASSED ==='
rollback;

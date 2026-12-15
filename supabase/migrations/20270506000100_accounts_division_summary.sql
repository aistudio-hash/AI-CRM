-- =============================================================================
-- Accounts: income, expenses and net for every revenue department split into Sales and Support.
--
-- public.accounts_division_summary(p_department, p_division, p_from, p_to) reads the figures the Accounts dashboard already uses and only
-- groups them, so nothing can be counted twice and nothing changes:
--   income    verified customer payments (private.business_ledger, status COLLECTED; the division stored with the order's attribution)
--             + active manual income (manual_income_entries.division)
--   expenses  department expense allocations (department_expenses.division; the amount allocated to the department)
-- A row exists for each side the department has (private.desk_department_sides: Sales and Support, or the one side of a single-side
-- department). A record whose division is not set is NOT guessed: it is returned as division UNCLASSIFIED so Accounts can classify it.
-- Expenses and income booked to Other (no department) are not in this list (they stay on the Other card).
-- Read-only; any Accounts staff member (private.require_accounts_staff). Safe to run twice. Nothing is deleted or changed.
-- =============================================================================
create or replace function public.accounts_division_summary(
  p_department uuid default null, p_division text default null, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_rows jsonb;
begin
  perform private.require_accounts_staff();
  if v_div is not null and v_div not in ('SALES', 'SUPPORT', 'UNCLASSIFIED') then
    raise exception 'VALIDATION_ERROR: Choose Sales, Support or Not classified.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'VALIDATION_ERROR: The start date is after the end date.' using errcode = 'P0001';
  end if;
  with inc as (
    select l.department_id, coalesce(l.division, 'UNCLASSIFIED') as division, l.amount
      from private.business_ledger() l
     where l.status = 'COLLECTED' and l.department_id is not null
       and (p_from is null or (l.occurred_at at time zone 'Asia/Kolkata')::date >= p_from)
       and (p_to is null or (l.occurred_at at time zone 'Asia/Kolkata')::date <= p_to)
    union all
    select m.department_id, coalesce(m.division, 'UNCLASSIFIED'), m.amount
      from private.manual_income_active(p_from, p_to) m where m.department_id is not null
  ), exp as (
    select a.department_id, coalesce(e.division, 'UNCLASSIFIED') as division, a.amount
      from public.expense_allocations a join public.department_expenses e on e.id = a.expense_id
     where (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
  ), keys as (
    select d.id as department_id, s as division from public.departments d, unnest(private.desk_department_sides(d.id)) s where d.generates_revenue
    union select i.department_id, i.division from inc i
    union select x.department_id, x.division from exp x
  ), rolled as (
    select d.id, d.name, d.slug, k.division,
           coalesce((select sum(i.amount) from inc i where i.department_id = k.department_id and i.division = k.division), 0) as income,
           (select count(*) from inc i where i.department_id = k.department_id and i.division = k.division) as income_n,
           coalesce((select sum(x.amount) from exp x where x.department_id = k.department_id and x.division = k.division), 0) as expense,
           (select count(*) from exp x where x.department_id = k.department_id and x.division = k.division) as expense_n
      from keys k join public.departments d on d.id = k.department_id
     where d.generates_revenue and (p_department is null or d.id = p_department) and (v_div is null or k.division = v_div)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'departmentId', r.id, 'department', r.name, 'slug', r.slug, 'division', r.division,
           'income', r.income, 'incomeCount', r.income_n, 'expense', r.expense, 'expenseCount', r.expense_n, 'net', r.income - r.expense)
         order by r.name, case r.division when 'SALES' then 1 when 'SUPPORT' then 2 else 3 end), '[]'::jsonb)
    into v_rows from rolled r
   where r.division <> 'UNCLASSIFIED' or r.income_n > 0 or r.expense_n > 0;
  return jsonb_build_object('rows', v_rows);
end $$;
revoke all on function public.accounts_division_summary(uuid, text, date, date) from public, anon;
grant execute on function public.accounts_division_summary(uuid, text, date, date) to authenticated;

-- The customer's address for the Customer history dialog (the history function itself is unchanged). Accounts desk only.
create or replace function public.accounts_customer_address(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_accounts_desk();
  return coalesce((select jsonb_build_object('address', nullif(btrim(c.address), ''), 'city', nullif(btrim(c.city), '')) from public.customers c where c.id = p_customer),
                  jsonb_build_object('address', null, 'city', null));
end $$;
revoke all on function public.accounts_customer_address(uuid) from public, anon;
grant execute on function public.accounts_customer_address(uuid) to authenticated;

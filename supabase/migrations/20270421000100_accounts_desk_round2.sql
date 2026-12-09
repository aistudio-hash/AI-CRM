-- =============================================================================
-- Accounts desk, round 2 (Manasi Chaulkar's Account Dashboard; docs/ACCOUNTS_DESK.md "Round 2").
--
--   1. Manual income carries the client name, the payment method and the Sales / Support side; an identical entry is refused.
--   2. "Other": a financial classification (no department row, no staff): manual income already had it; expenses get it too
--      (department_expenses.is_other). Its income, expenses and net are reported next to the departments.
--   3. ONE set of figures: the shared Accounts functions (accounts_finance_summary / _by_department / _trend), the Super Admin Overview
--      (dashboard_overview_departments, dashboard_company_overview) and the desk now all include the active manual income and the Other row.
--      The desk functions stop adding manual income themselves (it would be counted twice).
--   4. GST dashboard: every non-cancelled invoice with its CGST / SGST / IGST as stored on the invoice and its payment status computed from
--      the existing payment records (the rule of private.invoice_payment_summary, set-based). Nothing is copied.
--   5. Customer history: amount paid, outstanding and status per invoice, the department, the transactions and the summary.
--
-- Nothing is deleted; no existing figure changes except that manual income (entered only on the desk) is now counted everywhere.
-- Safe to run twice. Needs 20270323000100_accounts_desk.sql first.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Manual income: client, payment method, side
-- ---------------------------------------------------------------------------
alter table public.manual_income_entries
  add column if not exists division text constraint manual_income_entries_division_check check (division is null or division in ('SALES', 'SUPPORT')),
  add column if not exists client_name text constraint manual_income_entries_client_check check (client_name is null or char_length(btrim(client_name)) between 2 and 200),
  add column if not exists payment_method text constraint manual_income_entries_method_check
    check (payment_method is null or payment_method in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER'));

create or replace function private.manual_income_json(m public.manual_income_entries)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'departmentId', m.department_id, 'department', coalesce((select d.name from public.departments d where d.id = m.department_id), 'Other'),
    'otherName', m.other_name, 'isOther', m.department_id is null, 'date', m.income_date, 'amount', m.amount, 'source', m.source,
    'description', m.description, 'reference', m.reference, 'status', m.status, 'voidReason', m.void_reason,
    'division', m.division, 'clientName', m.client_name, 'paymentMethod', m.payment_method,
    'createdBy', (select p.full_name from public.profiles p where p.id = m.created_by), 'createdAt', m.created_at)
$$;
revoke all on function private.manual_income_json(public.manual_income_entries) from public, anon, authenticated;

-- Add manual income with client, method and side. A department with one side (Wabatalk: Support) takes it; Other has none.
create or replace function public.accounts_manual_income_record(
  p_request uuid, p_department uuid, p_other_name text, p_date date, p_amount numeric, p_payment_method text, p_client_name text,
  p_division text, p_description text, p_reference text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_client text := nullif(btrim(coalesce(p_client_name, '')), '');
  v_method text := nullif(upper(btrim(coalesce(p_payment_method, ''))), '');
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_other text := nullif(btrim(coalesce(p_other_name, '')), '');
  v_sides text[];
  m public.manual_income_entries;
  r jsonb;
begin
  perform private.require_accounts_desk();
  if p_request is null then
    raise exception 'VALIDATION_ERROR: The request is missing its reference.' using errcode = 'P0001';
  end if;
  select * into m from public.manual_income_entries where request_id = p_request;
  if m.id is not null then
    return private.manual_income_json(m) || jsonb_build_object('replayed', true);
  end if;
  if v_client is null or char_length(v_client) not between 2 and 200 then
    raise exception 'VALIDATION_ERROR: Enter the client name (2 to 200 characters).' using errcode = 'P0001';
  end if;
  if v_method is null or v_method not in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose the payment method.' using errcode = 'P0001';
  end if;
  if v_div is not null and v_div not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  if p_department is null then
    if v_div is not null then
      raise exception 'VALIDATION_ERROR: Other has no Sales or Support side.' using errcode = 'P0001';
    end if;
  else
    v_sides := private.desk_department_sides(p_department);
    if v_sides is null then
      raise exception 'VALIDATION_ERROR: Choose the department from the list.' using errcode = 'P0001';
    end if;
    -- a department with one side takes it; with two the accountant chooses
    if v_div is null and cardinality(v_sides) = 1 then v_div := v_sides[1]; end if;
    if v_div is null then
      raise exception 'VALIDATION_ERROR: Choose Sales or Support for this department.' using errcode = 'P0001';
    end if;
    if not (v_div = any (v_sides)) then
      raise exception 'VALIDATION_ERROR: This department has no % side.', initcap(v_div) using errcode = 'P0001';
    end if;
  end if;
  -- the same receipt typed twice without a reference: same target, side, client, date and amount
  if nullif(btrim(coalesce(p_reference, '')), '') is null and exists (
       select 1 from public.manual_income_entries x
        where x.status = 'ACTIVE' and x.department_id is not distinct from p_department
          and (p_department is not null or lower(btrim(x.other_name)) = lower(coalesce(v_other, '')))
          and x.division is not distinct from v_div and lower(btrim(coalesce(x.client_name, ''))) = lower(v_client)
          and x.income_date = p_date and x.amount = p_amount) then
    raise exception 'CONFLICT: The same income (client, date and amount) has already been entered. Add the transaction reference if this is a different payment.' using errcode = 'P0001';
  end if;
  -- every other rule (department or Other, amount, date, references already counted elsewhere) is the original function's
  r := public.accounts_manual_income_add(p_request, p_department, p_other_name, p_date, p_amount, left(v_client, 80), p_description, p_reference);
  update public.manual_income_entries set division = v_div, client_name = v_client, payment_method = v_method
   where id = (r ->> 'id')::uuid
   returning * into m;
  return private.manual_income_json(m) || jsonb_build_object('replayed', false);
end $$;
revoke all on function public.accounts_manual_income_record(uuid, uuid, text, date, numeric, text, text, text, text, text) from public, anon;
grant execute on function public.accounts_manual_income_record(uuid, uuid, text, date, numeric, text, text, text, text, text) to authenticated;

-- The active manual income, the one place every total reads it from.
create or replace function private.manual_income_active(p_from date default null, p_to date default null)
returns table (department_id uuid, division text, amount numeric, income_date date, other_name text)
language sql stable security definer set search_path = '' as $$
  select m.department_id, m.division, m.amount, m.income_date, m.other_name from public.manual_income_entries m
   where m.status = 'ACTIVE' and (p_from is null or m.income_date >= p_from) and (p_to is null or m.income_date <= p_to)
$$;
revoke all on function private.manual_income_active(date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Other expenses: an expense booked to Other has no department allocation (department_expenses.is_other)
-- ---------------------------------------------------------------------------
alter table public.department_expenses add column if not exists is_other boolean not null default false;
create index if not exists department_expenses_other_idx on public.department_expenses (expense_date) where is_other;

-- An Other expense is one with is_other and no allocation (an allocation added later by another screen makes it a department's again).
create or replace function private.other_expenses(p_from date default null, p_to date default null)
returns table (id uuid, amount numeric, payment_status text, expense_date date)
language sql stable security definer set search_path = '' as $$
  select e.id, e.amount, e.payment_status, e.expense_date from public.department_expenses e
   where e.is_other and not exists (select 1 from public.expense_allocations a where a.expense_id = e.id)
     and (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
$$;
revoke all on function private.other_expenses(date, date) from public, anon, authenticated;

create or replace function private.desk_set_expense_other(p_id uuid, p_other boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.department_expenses;
begin
  select * into e from public.department_expenses where id = p_id for update;
  if e.id is null then raise exception 'NOT_FOUND: Expense not found.' using errcode = 'P0001'; end if;
  if coalesce(p_other, false) and exists (select 1 from public.expense_allocations a where a.expense_id = p_id) then
    raise exception 'VALIDATION_ERROR: An expense for Other cannot also be allocated to a department.' using errcode = 'P0001';
  end if;
  if e.is_other = coalesce(p_other, false) then return; end if;
  update public.department_expenses set is_other = coalesce(p_other, false), division = case when coalesce(p_other, false) then null else division end where id = p_id;
  perform private.write_audit('EXPENSE_OTHER_SET', 'expense', p_id, null, null, jsonb_build_object('other', coalesce(p_other, false), 'was', e.is_other));
end $$;
revoke all on function private.desk_set_expense_other(uuid, boolean) from public, anon, authenticated;

create or replace function public.accounts_desk_record_expense(p_request uuid, p_date date, p_description text, p_category text, p_amount numeric, p_status text,
  p_notes text, p_allocations jsonb, p_division text, p_other boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.require_accounts_desk();
  if coalesce(p_other, false) then
    if jsonb_array_length(coalesce(p_allocations, '[]'::jsonb)) > 0 or nullif(btrim(coalesce(p_division, '')), '') is not null then
      raise exception 'VALIDATION_ERROR: An expense for Other has no department and no Sales or Support side.' using errcode = 'P0001';
    end if;
    r := public.accounts_add_expense_split(p_request, p_date, p_description, p_category, p_amount, p_status, p_notes, '[]'::jsonb);
    if not coalesce((r ->> 'replayed')::boolean, false) then
      perform private.desk_set_expense_other((r ->> 'id')::uuid, true);
    end if;
    return r;
  end if;
  return public.accounts_desk_add_expense(p_request, p_date, p_description, p_category, p_amount, p_status, p_notes, p_allocations, p_division);
end $$;
revoke all on function public.accounts_desk_record_expense(uuid, date, text, text, numeric, text, text, jsonb, text, boolean) from public, anon;
grant execute on function public.accounts_desk_record_expense(uuid, date, text, text, numeric, text, text, jsonb, text, boolean) to authenticated;

create or replace function public.accounts_desk_edit_expense(p_id uuid, p_date date, p_description text, p_category text, p_amount numeric, p_status text,
  p_notes text, p_allocations jsonb, p_division text, p_other boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_accounts_desk();
  if coalesce(p_other, false) then
    if jsonb_array_length(coalesce(p_allocations, '[]'::jsonb)) > 0 or nullif(btrim(coalesce(p_division, '')), '') is not null then
      raise exception 'VALIDATION_ERROR: An expense for Other has no department and no Sales or Support side.' using errcode = 'P0001';
    end if;
    perform public.accounts_update_expense_split(p_id, p_date, p_description, p_category, p_amount, p_status, p_notes, '[]'::jsonb);
    perform public.accounts_desk_set_expense_side(p_id, null);
    perform private.desk_set_expense_other(p_id, true);
  else
    perform private.desk_set_expense_other(p_id, false);
    perform public.accounts_desk_update_expense(p_id, p_date, p_description, p_category, p_amount, p_status, p_notes, p_allocations, p_division);
  end if;
end $$;
revoke all on function public.accounts_desk_edit_expense(uuid, date, text, text, numeric, text, text, jsonb, text, boolean) from public, anon;
grant execute on function public.accounts_desk_edit_expense(uuid, date, text, text, numeric, text, text, jsonb, text, boolean) to authenticated;

-- The filter options and totals, now with Other (company-wide no longer counts Other expenses).
create or replace function public.accounts_desk_expense_categories()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require_accounts_desk();
  select coalesce(jsonb_agg(jsonb_build_object(
           'departmentId', d.id, 'name', d.name, 'sides', to_jsonb(private.desk_department_sides(d.id)),
           'sales', coalesce(x.sales, 0), 'salesCount', coalesce(x.sales_n, 0),
           'support', coalesce(x.support, 0), 'supportCount', coalesce(x.support_n, 0),
           'unset', coalesce(x.unset, 0), 'unsetCount', coalesce(x.unset_n, 0),
           'total', coalesce(x.total, 0)) order by d.name), '[]'::jsonb)
    into v
    from public.departments d
    left join (select a.department_id,
                      sum(a.amount) filter (where e.division = 'SALES') sales, count(*) filter (where e.division = 'SALES') sales_n,
                      sum(a.amount) filter (where e.division = 'SUPPORT') support, count(*) filter (where e.division = 'SUPPORT') support_n,
                      sum(a.amount) filter (where e.division is null) unset, count(*) filter (where e.division is null) unset_n,
                      sum(a.amount) total
                 from public.expense_allocations a join public.department_expenses e on e.id = a.expense_id
                group by a.department_id) x on x.department_id = d.id
   where d.generates_revenue;
  return jsonb_build_object('departments', v,
    'other', (select jsonb_build_object('total', coalesce(sum(o.amount), 0), 'count', count(*)) from private.other_expenses() o),
    'companyTotal', (select coalesce(sum(amount), 0) from public.department_expenses),
    'companyWide', (select coalesce(sum(e.amount), 0) from public.department_expenses e
                     where not e.is_other and not exists (select 1 from public.expense_allocations a where a.expense_id = e.id)));
end $$;
revoke all on function public.accounts_desk_expense_categories() from public, anon;
grant execute on function public.accounts_desk_expense_categories() to authenticated;

-- The list gets an "Other" filter. The old five-argument version is replaced (a call without p_other means the same as before).
drop function if exists public.accounts_desk_expenses(uuid, text, text, integer, integer);
create or replace function public.accounts_desk_expenses(
  p_department uuid default null, p_division text default null, p_search text default null, p_page integer default 1, p_page_size integer default 20,
  p_other boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_other boolean := coalesce(p_other, false);
  v_total bigint; v_sum numeric; v_items jsonb;
begin
  perform private.require_accounts_desk();
  if v_div is not null and v_div not in ('SALES', 'SUPPORT', 'UNSET') then
    raise exception 'VALIDATION_ERROR: Unknown side.' using errcode = 'P0001';
  end if;
  if p_department is not null and not exists (select 1 from public.departments d where d.id = p_department) then
    raise exception 'VALIDATION_ERROR: Unknown department.' using errcode = 'P0001';
  end if;
  with base as (
    select e.*, case when p_department is null then e.amount else (select a.amount from public.expense_allocations a where a.expense_id = e.id and a.department_id = p_department) end as part
      from public.department_expenses e
     where (p_department is null or exists (select 1 from public.expense_allocations a where a.expense_id = e.id and a.department_id = p_department))
       and (not v_other or (e.is_other and not exists (select 1 from public.expense_allocations a where a.expense_id = e.id)))
       and (v_div is null or (v_div = 'UNSET' and e.division is null) or e.division = v_div)
       and (v_term is null or lower(e.description) like '%' || v_term || '%' or lower(e.category) like '%' || v_term || '%')
  )
  select (select count(*) from base), (select coalesce(sum(part), 0) from base),
         coalesce((select jsonb_agg(j order by dt desc, ca desc) from (
           select b.expense_date dt, b.created_at ca, jsonb_build_object(
             'id', b.id, 'date', b.expense_date, 'description', b.description, 'category', b.category, 'amount', b.amount, 'part', b.part,
             'status', b.payment_status, 'division', b.division, 'isOther', b.is_other,
             'departments', coalesce((select jsonb_agg(jsonb_build_object('departmentId', a.department_id, 'department', d.name, 'amount', a.amount,
                                                                          'sides', to_jsonb(private.desk_department_sides(d.id))) order by d.name)
                                        from public.expense_allocations a join public.departments d on d.id = a.department_id where a.expense_id = b.id), '[]'::jsonb)) j
             from base b order by b.expense_date desc, b.created_at desc limit v_size offset (v_page - 1) * v_size) pg), '[]'::jsonb)
    into v_total, v_sum, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'sum', v_sum, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.accounts_desk_expenses(uuid, text, text, integer, integer, boolean) from public, anon;
grant execute on function public.accounts_desk_expenses(uuid, text, text, integer, integer, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. One set of figures for Accounts, the desk and the Super Admin
-- ---------------------------------------------------------------------------
create or replace function public.accounts_finance_summary(p_department uuid default null, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_income numeric; v_income_n bigint;
  v_manual numeric; v_manual_n bigint; v_other_in numeric;
  v_exp numeric; v_exp_paid numeric; v_exp_pending numeric; v_exp_n bigint; v_other_out numeric;
begin
  perform private.require_accounts_staff();
  select coalesce(sum(p.amount), 0), count(*) into v_income, v_income_n
    from private.verified_income_attributed() p join public.customers c on c.id = p.customer_id
   where (p_department is null or p.department_id = p_department)
     and (p_from is null or p.paid_at::date >= p_from) and (p_to is null or p.paid_at::date <= p_to);
  -- manual income (desk): one department's own, or all of it (Other included) for the company
  select coalesce(sum(m.amount), 0), count(*), coalesce(sum(m.amount) filter (where m.department_id is null), 0)
    into v_manual, v_manual_n, v_other_in
    from private.manual_income_active(p_from, p_to) m where p_department is null or m.department_id = p_department;
  -- company-wide: every expense ONCE at its full amount (Other included). One department: only the part allocated to it.
  select coalesce(sum(x.amt), 0), coalesce(sum(x.amt) filter (where x.payment_status = 'PAID'), 0),
         coalesce(sum(x.amt) filter (where x.payment_status = 'PENDING'), 0), count(*)
    into v_exp, v_exp_paid, v_exp_pending, v_exp_n
    from (select e.payment_status, case when p_department is null then e.amount else (select a.amount from public.expense_allocations a where a.expense_id = e.id and a.department_id = p_department) end amt
            from public.department_expenses e
           where (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
             and (p_department is null or exists (select 1 from public.expense_allocations a where a.expense_id = e.id and a.department_id = p_department))) x;
  select case when p_department is null then coalesce(sum(o.amount), 0) else 0 end into v_other_out from private.other_expenses(p_from, p_to) o;
  return jsonb_build_object('income', v_income + v_manual, 'incomeCount', v_income_n + v_manual_n,
    'verifiedIncome', v_income, 'verifiedCount', v_income_n, 'manualIncome', v_manual, 'manualCount', v_manual_n,
    'otherIncome', v_other_in, 'otherExpenses', v_other_out,
    'expenses', v_exp, 'expensesPaid', v_exp_paid, 'expensesPending', v_exp_pending, 'expenseCount', v_exp_n, 'net', v_income + v_manual - v_exp);
end $$;
revoke all on function public.accounts_finance_summary(uuid, date, date) from public, anon;
grant execute on function public.accounts_finance_summary(uuid, date, date) to authenticated;

-- One row per revenue department, then Other (departmentId null, isOther true).
create or replace function public.accounts_finance_by_department()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_other jsonb;
begin
  perform private.require_accounts_staff();
  select coalesce(jsonb_agg(jsonb_build_object(
           'departmentId', d.id, 'name', d.name, 'slug', d.slug, 'isOther', false,
           'income', coalesce(i.amount, 0) + coalesce(m.amount, 0), 'incomeCount', coalesce(i.n, 0) + coalesce(m.n, 0),
           'verifiedIncome', coalesce(i.amount, 0), 'verifiedCount', coalesce(i.n, 0),
           'manualIncome', coalesce(m.amount, 0), 'manualCount', coalesce(m.n, 0),
           'manualSales', coalesce(m.sales, 0), 'manualSupport', coalesce(m.support, 0),
           'expenses', coalesce(x.amount, 0), 'expenseCount', coalesce(x.n, 0),
           'expensesPending', coalesce(x.pending, 0),
           'net', coalesce(i.amount, 0) + coalesce(m.amount, 0) - coalesce(x.amount, 0))
         order by d.name), '[]'::jsonb)
    into v
    from public.departments d
    left join (select p.department_id, sum(p.amount) amount, count(*) n
                 from private.verified_income_attributed() p
                group by p.department_id) i on i.department_id = d.id
    left join (select mi.department_id, sum(mi.amount) amount, count(*) n,
                      sum(mi.amount) filter (where mi.division = 'SALES') sales, sum(mi.amount) filter (where mi.division = 'SUPPORT') support
                 from private.manual_income_active() mi where mi.department_id is not null
                group by mi.department_id) m on m.department_id = d.id
    left join (select a.department_id, sum(a.amount) amount, count(*) n,
                      sum(a.amount) filter (where e.payment_status = 'PENDING') pending
                 from public.expense_allocations a join public.department_expenses e on e.id = a.expense_id
                group by a.department_id) x on x.department_id = d.id
   where d.generates_revenue;
  select jsonb_build_object('departmentId', null, 'name', 'Other', 'slug', 'other', 'isOther', true,
           'income', mi.amount, 'incomeCount', mi.n, 'verifiedIncome', 0, 'verifiedCount', 0, 'manualIncome', mi.amount, 'manualCount', mi.n,
           'manualSales', 0, 'manualSupport', 0,
           'expenses', ox.amount, 'expenseCount', ox.n, 'expensesPending', ox.pending, 'net', mi.amount - ox.amount,
           'categories', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'amount', c.amount, 'count', c.n) order by c.amount desc)
                                     from (select min(btrim(a.other_name)) as name, sum(a.amount) amount, count(*) n from private.manual_income_active() a
                                            where a.department_id is null group by lower(btrim(a.other_name))) c), '[]'::jsonb))
    into v_other
    from (select coalesce(sum(a.amount), 0) amount, count(*) n from private.manual_income_active() a where a.department_id is null) mi,
         (select coalesce(sum(o.amount), 0) amount, count(*) n, coalesce(sum(o.amount) filter (where o.payment_status = 'PENDING'), 0) pending
            from private.other_expenses() o) ox;
  return v || jsonb_build_array(v_other);
end $$;
revoke all on function public.accounts_finance_by_department() from public, anon;
grant execute on function public.accounts_finance_by_department() to authenticated;

create or replace function public.accounts_finance_trend(p_months integer default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_n integer := least(greatest(coalesce(p_months, 12), 1), 36);
  v_start date := (date_trunc('month', current_date) - ((v_n - 1) || ' months')::interval)::date;
  v_months jsonb; v_categories jsonb;
begin
  perform private.require_accounts_staff();
  select coalesce(jsonb_agg(jsonb_build_object('month', m.month, 'income', coalesce(i.amount, 0) + coalesce(mi.amount, 0), 'expenses', coalesce(x.amount, 0),
                                                'manualIncome', coalesce(mi.amount, 0),
                                                'net', coalesce(i.amount, 0) + coalesce(mi.amount, 0) - coalesce(x.amount, 0)) order by m.month), '[]'::jsonb)
    into v_months
    from generate_series(v_start::timestamp, date_trunc('month', current_date)::timestamp, interval '1 month') as m(month)
    left join (select date_trunc('month', paid_at)::date as month, sum(amount) as amount from private.verified_income() group by 1) i on i.month = m.month::date
    left join (select date_trunc('month', income_date)::date as month, sum(amount) as amount from private.manual_income_active() group by 1) mi on mi.month = m.month::date
    left join (select date_trunc('month', expense_date)::date as month, sum(amount) as amount from public.department_expenses group by 1) x on x.month = m.month::date;
  select coalesce(jsonb_agg(jsonb_build_object('category', category, 'amount', amount) order by amount desc), '[]'::jsonb) into v_categories
    from (select category, sum(amount) as amount from public.department_expenses group by category order by sum(amount) desc limit 8) t;
  return jsonb_build_object('months', v_months, 'expenseCategories', v_categories,
    'firstRecordAt', (select least((select min(paid_at) from private.verified_income()), (select min(expense_date)::timestamptz from public.department_expenses),
                                   (select min(income_date)::timestamptz from private.manual_income_active()))));
end $$;
revoke all on function public.accounts_finance_trend(integer) from public, anon;
grant execute on function public.accounts_finance_trend(integer) to authenticated;

-- The desk reads the shared figures as they are (they include manual income now; adding it again would count it twice).
create or replace function public.accounts_desk_finance_summary(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_accounts_desk();
  return public.accounts_finance_summary(null, p_from, p_to);
end $$;
revoke all on function public.accounts_desk_finance_summary(date, date) from public, anon;
grant execute on function public.accounts_desk_finance_summary(date, date) to authenticated;

create or replace function public.accounts_desk_finance_trend(p_months integer default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_accounts_desk();
  return public.accounts_finance_trend(p_months);
end $$;
revoke all on function public.accounts_desk_finance_trend(integer) from public, anon;
grant execute on function public.accounts_desk_finance_trend(integer) to authenticated;

create or replace function public.accounts_desk_department_income()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  perform private.require_accounts_desk();
  v_rows := public.accounts_finance_by_department();
  return jsonb_build_object('rows', v_rows, 'total', (select coalesce(sum((r ->> 'income')::numeric), 0) from jsonb_array_elements(v_rows) r));
end $$;
revoke all on function public.accounts_desk_department_income() from public, anon;
grant execute on function public.accounts_desk_department_income() to authenticated;

-- Super Admin Overview, departments: the same income as Accounts (manual income included), per department and period.
create or replace function public.dashboard_overview_departments(p_from date default null, p_to date default null, p_attendance_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_day date := coalesce(p_attendance_date, private.office_today());
  v_from date := coalesce(p_from, date_trunc('month', private.office_today())::date);
  v_to date := coalesce(p_to, private.office_today());
  v_attendance jsonb;
  v_performance jsonb;
begin
  if not private.is_super_admin() then
    raise exception 'FORBIDDEN: Only the Super Admin can see the company overview.' using errcode = '42501';
  end if;
  if v_to < v_from or v_to - v_from > 3700 then
    raise exception 'VALIDATION_ERROR: Choose a period that ends on or after its start.' using errcode = 'P0001';
  end if;
  if v_day > private.office_today() or v_day < private.office_today() - 730 then
    raise exception 'VALIDATION_ERROR: Choose an attendance date up to today (at most two years back).' using errcode = 'P0001';
  end if;

  with staff as (
    select p.id, p.full_name, nullif(btrim(p.position), '') as position,
           private.base_department(p.department_id) as department_id,
           private.attendance_status(p.id, v_day) <> 'NOT_PUNCHED_IN' as present,
           (select l.leave_type from public.leave_requests l
             where l.employee_id = p.id and l.status = 'APPROVED' and v_day between l.start_date and l.end_date
             order by (l.leave_type = 'FULL_DAY') desc limit 1) as leave_type
      from public.profiles p
     where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
       and (p.created_at at time zone 'Asia/Kolkata')::date <= v_day
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'departmentId', d.id, 'name', coalesce(d.name, 'No department'), 'slug', d.slug,
           'staff', x.staff, 'present', x.present, 'absentCount', x.absent_n,
           'absent', x.absent) order by d.name nulls last), '[]'::jsonb)
    into v_attendance
    from (select s.department_id,
                 count(*) as staff,
                 count(*) filter (where s.present) as present,
                 count(*) filter (where not s.present) as absent_n,
                 coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name, 'position', s.position,
                                    'onLeave', s.leave_type is not null, 'leaveType', s.leave_type)
                                    order by s.full_name) filter (where not s.present), '[]'::jsonb) as absent
            from staff s group by s.department_id) x
    left join public.departments d on d.id = x.department_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'departmentId', d.id, 'name', d.name, 'slug', d.slug,
           'departmentIncome', coalesce(ia.amount, 0) + coalesce(ma.amount, 0), 'departmentIncomeCount', coalesce(ia.n, 0) + coalesce(ma.n, 0),
           'income', coalesce(ip.amount, 0) + coalesce(mp.amount, 0), 'incomeCount', coalesce(ip.n, 0) + coalesce(mp.n, 0),
           'expenses', coalesce(ex.amount, 0), 'expenseCount', coalesce(ex.n, 0),
           'onboarded', coalesce(ob.n, 0),
           'recharges', coalesce(rc.n, 0), 'rechargeAmount', coalesce(rc.amount, 0))
         order by d.name), '[]'::jsonb)
    into v_performance
    from public.departments d
    left join (select v.department_id, sum(v.amount) amount, count(*) n
                 from private.verified_income_attributed() v group by v.department_id) ia on ia.department_id = d.id
    left join (select m.department_id, sum(m.amount) amount, count(*) n
                 from private.manual_income_active() m group by m.department_id) ma on ma.department_id = d.id
    left join (select v.department_id, sum(v.amount) amount, count(*) n
                 from private.verified_income_attributed() v join public.customers c on c.id = v.customer_id
                where v.paid_at::date between v_from and v_to
                group by v.department_id) ip on ip.department_id = d.id
    left join (select m.department_id, sum(m.amount) amount, count(*) n
                 from private.manual_income_active(v_from, v_to) m group by m.department_id) mp on mp.department_id = d.id
    left join (select a.department_id, sum(a.amount) amount, count(*) n
                 from public.expense_allocations a join public.department_expenses e on e.id = a.expense_id
                where e.expense_date between v_from and v_to
                group by a.department_id) ex on ex.department_id = d.id
    left join (select c.department_id, count(distinct c.id) n
                 from public.customer_onboarding o join public.customers c on c.id = o.customer_id
                where o.onboarding_completed_at is not null
                  and (o.onboarding_completed_at at time zone 'Asia/Kolkata')::date between v_from and v_to
                group by c.department_id) ob on ob.department_id = d.id
    left join (select l.department_id, count(*) n, sum(l.amount) amount
                 from private.business_ledger() l
                where l.tx_type in ('SUBSCRIPTION', 'RENEWAL') and l.status = 'COLLECTED'
                  and (l.occurred_at at time zone 'Asia/Kolkata')::date between v_from and v_to
                group by l.department_id) rc on rc.department_id = d.id
   where d.generates_revenue;

  return jsonb_build_object(
    'attendanceDate', v_day,
    'attendance', v_attendance,
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'performance', v_performance,
    'generatedAt', now());
end $$;
revoke all on function public.dashboard_overview_departments(date, date, date) from public, anon;
grant execute on function public.dashboard_overview_departments(date, date, date) to authenticated;

-- Super Admin company dashboard: the existing function is kept as it is (moved to private on the first run) and its income figures get
-- the manual income added, so its money and its departments equal Accounts'. A later migration that redefines
-- public.dashboard_company_overview in full must add the manual income itself (private.manual_income_active()).
do $$
begin
  if to_regprocedure('private.dashboard_company_overview_base()') is null then
    alter function public.dashboard_company_overview() rename to dashboard_company_overview_base;
    alter function public.dashboard_company_overview_base() set schema private;
  end if;
end $$;
revoke all on function private.dashboard_company_overview_base() from public, anon, authenticated;

create or replace function public.dashboard_company_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_month date := date_trunc('month', current_date)::date;
  v_prev date := (date_trunc('month', current_date) - interval '1 month')::date;
  t record;
  v_depts jsonb;
begin
  v := private.dashboard_company_overview_base();  -- checks the Super Admin itself
  select coalesce(sum(m.amount) filter (where m.income_date >= v_month), 0) this_month,
         coalesce(sum(m.amount) filter (where m.income_date >= v_prev and m.income_date < v_month), 0) last_month,
         coalesce(sum(m.amount), 0) total
    into t from private.manual_income_active() m;
  select coalesce(jsonb_agg(case when x.m is null then e
                                 else e || jsonb_build_object('income', (e ->> 'income')::numeric + x.total,
                                                              'incomeThisMonth', (e ->> 'incomeThisMonth')::numeric + x.this_month) end
                            order by ord), '[]'::jsonb)
    into v_depts
    from jsonb_array_elements(coalesce(v -> 'departments', '[]'::jsonb)) with ordinality as a(e, ord)
    left join (select m.department_id::text as m, sum(m.amount) total, coalesce(sum(m.amount) filter (where m.income_date >= v_month), 0) this_month
                 from private.manual_income_active() m where m.department_id is not null group by m.department_id) x on x.m = e ->> 'id';
  return v || jsonb_build_object(
    'money', (v -> 'money') || jsonb_build_object(
      'incomeThisMonth', (v -> 'money' ->> 'incomeThisMonth')::numeric + t.this_month,
      'incomeLastMonth', (v -> 'money' ->> 'incomeLastMonth')::numeric + t.last_month,
      'incomeTotal', (v -> 'money' ->> 'incomeTotal')::numeric + t.total,
      'manualIncomeTotal', t.total),
    'departments', v_depts);
end $$;
revoke all on function public.dashboard_company_overview() from public, anon;
grant execute on function public.dashboard_company_overview() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Invoices with their payment status and department (one pass, no function per row)
--   Payment status follows private.invoice_payment_summary exactly:
--     CUSTOMER ledger: the customer's verified payments pay its agreed-services invoices in the order they were issued;
--     ADDON ledger: the add-on request's verified payments; INVOICE ledger: the invoice's own verified payments;
--     an ADDON / INVOICE invoice whose payment is confirmed (lifecycle PAID) is paid in full.
--   Department: the order's revenue attribution, as in every income report.
-- ---------------------------------------------------------------------------
create or replace function private.desk_invoice_rows(p_customer uuid default null)
returns table (invoice_id uuid, customer_id uuid, invoice_number text, invoice_date date, customer_name text, business_name text, gstin text,
               department_id uuid, taxable numeric, cgst numeric, sgst numeric, igst numeric, total_gst numeric, total numeric,
               paid numeric, balance numeric, pending numeric, pay_status text, tax_treatment text, paid_on date, cancelled boolean, purpose text,
               payment_ledger text)
language sql stable security definer set search_path = '' as $$
  with inv as (
    select g.*, mi.addon_request_id as m_addon, c.department_id as c_dept, c.name as c_name, c.company as c_company
      from public.generated_invoices g
      join public.customers c on c.id = g.customer_id
      left join public.member_invoices mi on mi.id = g.invoice_id
     where p_customer is null or g.customer_id = p_customer
  ),
  cust as (  -- verified / pending money of the customers whose agreed services are invoiced
    select p.customer_id, coalesce(sum(p.amount) filter (where p.status = 'VERIFIED'), 0) verified, coalesce(sum(p.amount) filter (where p.status = 'PENDING'), 0) pending
      from public.customer_payments p where p.customer_id in (select customer_id from inv where payment_ledger = 'CUSTOMER') group by p.customer_id
  ),
  prior as (  -- what the earlier agreed-services invoices of the same customer take first (every one, as invoice_payment_summary does)
    select o.invoice_id, coalesce(sum(o.total_amount) over (partition by o.customer_id order by o.issued_at, o.invoice_id rows between unbounded preceding and 1 preceding), 0) before
      from public.generated_invoices o where o.payment_ledger = 'CUSTOMER' and o.customer_id in (select customer_id from inv where payment_ledger = 'CUSTOMER')
  ),
  addon as (
    select ap.request_id, coalesce(sum(ap.amount) filter (where ap.status = 'VERIFIED'), 0) verified, coalesce(sum(ap.amount) filter (where ap.status = 'PENDING'), 0) pending
      from public.addon_payments ap where ap.request_id in (select m_addon from inv where m_addon is not null) group by ap.request_id
  ),
  own as (
    select ip.invoice_id, coalesce(sum(ip.amount), 0) verified, max(ip.paid_on) last_on
      from public.invoice_payments ip where ip.status = 'VERIFIED' and ip.invoice_id in (select invoice_id from inv) group by ip.invoice_id
  ),
  calc as (
    select i.*,
           case when i.payment_ledger = 'CUSTOMER' then least(greatest(coalesce(cu.verified, 0) - coalesce(pr.before, 0), 0), i.total_amount)
                when i.lifecycle = 'PAID' then i.total_amount
                when i.payment_ledger = 'ADDON' then least(coalesce(ad.verified, 0), i.total_amount)
                else least(coalesce(ow.verified, 0), i.total_amount) end as paid_amt,
           case when i.payment_ledger = 'CUSTOMER' then coalesce(cu.pending, 0) when i.payment_ledger = 'ADDON' then coalesce(ad.pending, 0) else 0 end as pending_amt,
           ow.last_on,
           case when i.payment_ledger = 'CUSTOMER' then 'SALE:' || i.customer_id::text
                when i.payment_ledger = 'ADDON' and i.m_addon is not null then 'ADDON:' || i.m_addon::text
                else 'INV:' || i.invoice_id::text end as order_key,
           case when i.purpose = 'SERVICES' then 'SALES' else 'SUPPORT' end as default_division
      from inv i
      left join cust cu on cu.customer_id = i.customer_id
      left join prior pr on pr.invoice_id = i.invoice_id
      left join addon ad on ad.request_id = i.m_addon
      left join own ow on ow.invoice_id = i.invoice_id
  )
  select c.invoice_id, c.customer_id, c.invoice_number, c.invoice_date, coalesce(nullif(btrim(c.customer_name), ''), c.c_name),
         coalesce(nullif(c.business_name, ''), c.c_company), c.customer_gstin,
         coalesce(ra.department_id, private.revenue_department(c.c_dept, c.default_division)),
         c.subtotal, c.cgst_amount, c.sgst_amount, c.igst_amount, c.total_gst, c.total_amount,
         c.paid_amt, c.total_amount - c.paid_amt, c.pending_amt,
         case when c.paid_amt >= c.total_amount then 'PAID' when c.paid_amt > 0 then 'PARTIAL' else 'UNPAID' end,
         c.tax_treatment, coalesce(c.payment_paid_on, c.last_on), c.cancelled_at is not null, c.purpose, c.payment_ledger
    from calc c
    left join public.revenue_attributions ra on ra.order_key = c.order_key
$$;
revoke all on function private.desk_invoice_rows(uuid) from public, anon, authenticated;

-- The GST dashboard: every non-cancelled invoice. p_status: PAID / PARTIAL / UNPAID / null. The summary covers every filter except the status.
create or replace function public.accounts_gst_invoices(
  p_status text default null, p_search text default null, p_department uuid default null, p_from date default null, p_to date default null,
  p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v jsonb;
begin
  perform private.require_accounts_desk();
  if v_status is not null and v_status not in ('PAID', 'PARTIAL', 'UNPAID') then
    raise exception 'VALIDATION_ERROR: Unknown payment status.' using errcode = 'P0001';
  end if;
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'VALIDATION_ERROR: The end date must be on or after the start date.' using errcode = 'P0001';
  end if;
  with base as (
    select r.* from private.desk_invoice_rows() r
     where not r.cancelled
       and (p_department is null or r.department_id = p_department)
       and (p_from is null or r.invoice_date >= p_from) and (p_to is null or r.invoice_date <= p_to)
       and (v_term is null or lower(r.invoice_number) like '%' || v_term || '%' or lower(coalesce(r.customer_name, '')) like '%' || v_term || '%'
            or lower(coalesce(r.business_name, '')) like '%' || v_term || '%' or lower(coalesce(r.gstin, '')) like '%' || v_term || '%')
  ), shown as (select * from base where v_status is null or pay_status = v_status)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
               'invoiceId', s.invoice_id, 'customerId', s.customer_id, 'invoiceNumber', s.invoice_number, 'invoiceDate', s.invoice_date,
               'customerName', s.customer_name, 'businessName', s.business_name, 'gstin', s.gstin,
               'departmentId', s.department_id, 'department', (select d.name from public.departments d where d.id = s.department_id),
               'taxable', s.taxable, 'cgst', s.cgst, 'sgst', s.sgst, 'igst', s.igst, 'totalGst', s.total_gst, 'total', s.total,
               'amountPaid', s.paid, 'balance', s.balance, 'pending', s.pending, 'status', s.pay_status, 'taxTreatment', s.tax_treatment,
               'paidOn', s.paid_on) order by s.invoice_date desc, s.invoice_number desc)
                         from (select * from shown order by invoice_date desc, invoice_number desc limit v_size offset (v_page - 1) * v_size) s), '[]'::jsonb),
    'total', (select count(*) from shown),
    'counts', jsonb_build_object('ALL', (select count(*) from base), 'PAID', (select count(*) from base where pay_status = 'PAID'),
                                 'PARTIAL', (select count(*) from base where pay_status = 'PARTIAL'), 'UNPAID', (select count(*) from base where pay_status = 'UNPAID')),
    'summary', (select jsonb_build_object('taxable', coalesce(sum(taxable), 0), 'gst', coalesce(sum(total_gst), 0), 'cgst', coalesce(sum(cgst), 0),
                                          'sgst', coalesce(sum(sgst), 0), 'igst', coalesce(sum(igst), 0), 'invoiced', coalesce(sum(total), 0),
                                          'paid', coalesce(sum(paid), 0), 'unpaid', coalesce(sum(balance), 0)) from base),
    'page', v_page, 'pageSize', v_size) into v;
  return v;
end $$;
revoke all on function public.accounts_gst_invoices(text, text, uuid, date, date, integer, integer) from public, anon;
grant execute on function public.accounts_gst_invoices(text, text, uuid, date, date, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Customer history: invoices with paid / outstanding / status / department, the transactions, the summary
-- ---------------------------------------------------------------------------
create or replace function public.accounts_desk_customer_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
  v_orders jsonb; v_invoices jsonb; v_services jsonb; v_tx jsonb; v_summary jsonb;
begin
  perform private.require_accounts_desk();
  select * into c from public.customers where id = p_customer;
  if c.id is null then raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'orderKey', o.order_key, 'type', o.order_type, 'date', o.billed_at, 'billed', o.billed,
           'department', (select d.name from public.departments d where d.id = o.department_id),
           'collected', coalesce(l.collected, 0), 'pending', coalesce(l.pending, 0),
           'outstanding', greatest(o.billed - coalesce(l.collected, 0), 0),
           'paymentStatus', case when coalesce(l.collected, 0) >= o.billed and o.billed > 0 then 'PAID' when coalesce(l.collected, 0) > 0 then 'PARTIAL'
                                 when coalesce(l.pending, 0) > 0 then 'AWAITING_VERIFICATION' else 'UNPAID' end,
           'services', l.services) order by o.billed_at desc), '[]'::jsonb)
    into v_orders
    from private.desk_customer_orders() o
    left join (select x.order_key, sum(x.amount) filter (where x.status = 'COLLECTED') collected, sum(x.amount) filter (where x.status = 'PENDING') pending,
                      string_agg(distinct x.service, ', ') services
                 from private.business_ledger() x where x.customer_id = p_customer group by x.order_key) l on l.order_key = o.order_key
   where o.customer_id = p_customer;

  select coalesce(jsonb_agg(jsonb_build_object(
           'invoiceId', r.invoice_id, 'invoiceNumber', r.invoice_number, 'invoiceDate', r.invoice_date, 'amount', r.total,
           'taxable', r.taxable, 'gst', r.total_gst, 'cgst', r.cgst, 'sgst', r.sgst, 'igst', r.igst, 'cancelled', r.cancelled,
           'department', (select d.name from public.departments d where d.id = r.department_id),
           'amountPaid', case when r.cancelled then 0 else r.paid end, 'outstanding', case when r.cancelled then 0 else r.balance end,
           'paymentStatus', case when r.cancelled then 'CANCELLED' else r.pay_status end,
           'paidOn', r.paid_on, 'gstStatus', gx.gst_status, 'gstRemaining', gx.gst_remaining,
           'items', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(s.name, i.particulars), 'particulars', i.particulars, 'serviceCode', i.service_code,
                                                                  'amount', i.total_amount, 'gst', i.gst_amount) order by i.position)
                                from public.generated_invoice_items i left join public.crm_services s on s.code = i.service_code
                               where i.invoice_id = r.invoice_id), '[]'::jsonb))
         order by r.invoice_date desc, r.invoice_number desc), '[]'::jsonb)
    into v_invoices
    from private.desk_invoice_rows(p_customer) r
    left join (select x.invoice_id, x.gst_status, x.gst_remaining from private.desk_gst_invoices() x where x.customer_id = p_customer) gx on gx.invoice_id = r.invoice_id;

  -- the summary: purchases from the orders (paid = verified payments, outstanding = billed - paid per order), invoiced from the invoices
  select jsonb_build_object('purchases', count(*), 'billed', coalesce(sum(o.billed), 0), 'paid', coalesce(sum(coalesce(l.collected, 0)), 0),
                            'outstanding', coalesce(sum(greatest(o.billed - coalesce(l.collected, 0), 0)), 0),
                            'invoiced', (select coalesce(sum(r.total), 0) from private.desk_invoice_rows(p_customer) r where not r.cancelled),
                            'invoiceCount', (select count(*) from private.desk_invoice_rows(p_customer) r where not r.cancelled))
    into v_summary
    from private.desk_customer_orders() o
    left join (select x.order_key, sum(x.amount) filter (where x.status = 'COLLECTED') collected
                 from private.business_ledger() x where x.customer_id = p_customer group by x.order_key) l on l.order_key = o.order_key
   where o.customer_id = p_customer;

  -- every payment of this customer (verified, pending, refunded), newest first
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', x.tx_key, 'date', x.occurred_at, 'type', x.tx_type, 'amount', x.amount, 'status', x.status, 'method', x.method,
           'reference', x.reference, 'service', x.service, 'department', (select d.name from public.departments d where d.id = x.department_id))
         order by x.occurred_at desc), '[]'::jsonb)
    into v_tx
    from private.business_ledger() x where x.customer_id = p_customer;

  select coalesce(jsonb_agg(jsonb_build_object(
           'serviceCode', cs.service_code, 'name', coalesce(s.name, cs.service_code), 'plan', cs.plan_name, 'price', cs.price, 'billingCycle', cs.billing_cycle,
           'status', cs.service_status, 'startedOn', coalesce(cs.started_on, cs.activated_at::date, cs.created_at::date), 'renewsOn', cs.renews_on,
           'current', coalesce(cs.service_status, 'LIVE') not in ('EXPIRED', 'CANCELLED'))
         order by coalesce(cs.service_status, 'LIVE') in ('EXPIRED', 'CANCELLED'), cs.created_at desc), '[]'::jsonb)
    into v_services
    from public.customer_services cs left join public.crm_services s on s.code = cs.service_code
   where cs.customer_id = p_customer;

  return jsonb_build_object(
    'customer', jsonb_build_object('customerId', c.id, 'name', c.name, 'company', c.company, 'phone', c.phone, 'email', c.email,
                                   'customerCode', c.customer_code, 'customerSince', c.customer_since, 'stage', c.lifecycle_stage),
    'orders', v_orders, 'invoices', v_invoices, 'services', v_services, 'transactions', v_tx, 'summary', v_summary,
    'hasHistory', jsonb_array_length(v_orders) > 0 or jsonb_array_length(v_invoices) > 0);
end $$;
revoke all on function public.accounts_desk_customer_history(uuid) from public, anon;
grant execute on function public.accounts_desk_customer_history(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The shared expense list says which expenses are booked to Other (unchanged otherwise: the body of 20261209000400 plus isOther)
-- ---------------------------------------------------------------------------
create or replace function public.accounts_expenses_list(p_search text DEFAULT NULL::text, p_department uuid DEFAULT NULL::uuid, p_company_wide boolean DEFAULT false, p_category text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_term text := nullif(lower(trim(coalesce(p_search, ''))), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_total bigint; v_sum numeric; v_pending numeric; v_items jsonb; v_categories jsonb;
begin
  perform private.require_accounts_staff();
  if p_status is not null and p_status not in ('PAID', 'PENDING') then
    raise exception 'VALIDATION_ERROR: Unknown status.' using errcode = 'P0001';
  end if;
  select count(*), coalesce(sum(coalesce((select xa.amount from public.expense_allocations xa where xa.expense_id = e.id and xa.department_id = p_department), e.amount)), 0),
         coalesce(sum(coalesce((select xa.amount from public.expense_allocations xa where xa.expense_id = e.id and xa.department_id = p_department), e.amount)) filter (where e.payment_status = 'PENDING'), 0)
    into v_total, v_sum, v_pending
    from public.department_expenses e
   where (p_department is null or exists (select 1 from public.expense_allocations xa where xa.expense_id = e.id and xa.department_id = p_department)) and (not coalesce(p_company_wide, false) or not exists (select 1 from public.expense_allocations xa where xa.expense_id = e.id))
     and (p_category is null or lower(e.category) = lower(p_category)) and (p_status is null or e.payment_status = p_status)
     and (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
     and (v_term is null or lower(e.description) like '%' || v_term || '%' or lower(e.category) like '%' || v_term || '%' or lower(coalesce(e.notes, '')) like '%' || v_term || '%');
  select coalesce(jsonb_agg(j order by expense_date desc, created_at desc), '[]'::jsonb) into v_items from (
    select e.expense_date, e.created_at, jsonb_build_object(
      'id', e.id, 'date', e.expense_date, 'description', e.description, 'departmentId', e.department_id, 'department', coalesce(d.name, (select string_agg(xd.name, ', ' order by xd.name) from public.expense_allocations xa join public.departments xd on xd.id = xa.department_id where xa.expense_id = e.id)),
      'allocations', coalesce((select jsonb_agg(jsonb_build_object('departmentId', xa.department_id, 'department', xd.name, 'amount', xa.amount) order by xd.name)
                                 from public.expense_allocations xa join public.departments xd on xd.id = xa.department_id where xa.expense_id = e.id), '[]'::jsonb),
      'allocatedToFilter', case when p_department is null then null else (select xa.amount from public.expense_allocations xa where xa.expense_id = e.id and xa.department_id = p_department) end,
      'category', e.category, 'amount', e.amount, 'status', e.payment_status, 'notes', e.notes, 'source', e.source,
      'createdBy', (select full_name from public.profiles where id = e.created_by),
      'canChange', private.can_change_expense(e.created_by),
      'isOther', coalesce(e.is_other, false) and not exists (select 1 from public.expense_allocations xa where xa.expense_id = e.id)) as j
      from public.department_expenses e left join public.departments d on d.id = e.department_id
     where (p_department is null or exists (select 1 from public.expense_allocations xa where xa.expense_id = e.id and xa.department_id = p_department)) and (not coalesce(p_company_wide, false) or not exists (select 1 from public.expense_allocations xa where xa.expense_id = e.id))
       and (p_category is null or lower(e.category) = lower(p_category)) and (p_status is null or e.payment_status = p_status)
       and (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
       and (v_term is null or lower(e.description) like '%' || v_term || '%' or lower(e.category) like '%' || v_term || '%' or lower(coalesce(e.notes, '')) like '%' || v_term || '%')
     order by e.expense_date desc, e.created_at desc
     limit v_size offset (v_page - 1) * v_size) page;
  select coalesce(jsonb_agg(c order by c), '[]'::jsonb) into v_categories from (select distinct category as c from public.department_expenses) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'sum', v_sum, 'pending', v_pending, 'categories', v_categories,
                            'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.accounts_expenses_list(text, uuid, boolean, text, text, date, date, integer, integer) from public, anon;
grant execute on function public.accounts_expenses_list(text, uuid, boolean, text, text, date, date, integer, integer) to authenticated;

-- =============================================================================
-- Accounts desk: extra finance tools for ONE named accountant's Account Dashboard (requested for Manasi Chaulkar).
--
--   1. Manual income per department (or "Other" with a typed name), included in that accountant's totals.
--   2. The finance e-mail address (shown by the API, not stored here).
--   3. Expenses split into Sales / Support per department (department_expenses.division).
--   4. GST tracking per invoice: Paid / Partially Paid / Pending from recorded payments, with a history.
--   5. Customers and their purchase history, by customer id.
--
-- Who may use it
--   public.accounts_desk_members lists the accountants who have these tools. Nobody is in it after this migration: the owner adds the
--   accountant once, by her login e-mail (see docs/ACCOUNTS_DESK.md), or the Super Admin calls accounts_desk_set_member(). A member must be an
--   ACTIVE profile of the Accounts department; a member who leaves Accounts or is suspended loses the tools automatically. Every function below
--   checks private.require_accounts_desk(), so another Accounts employee, a Department Head, a client or the Super Admin's own login gets
--   FORBIDDEN from the database, whatever the screen shows. No existing permission or function is changed.
--
-- Nothing existing is changed or deleted: the shared finance functions (accounts_finance_summary / _by_department / _trend, the Super Admin
-- overview) are NOT redefined, so other users' figures stay exactly as they were; the desk reads them and adds its manual income on top.
-- Safe to run twice.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Who has the desk
-- ---------------------------------------------------------------------------
create table if not exists public.accounts_desk_members (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now()
);
alter table public.accounts_desk_members enable row level security;
revoke all on public.accounts_desk_members from public, anon, authenticated;

create or replace function private.is_accounts_desk()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.accounts_desk_members m
      join public.profiles p on p.id = m.profile_id
      join public.departments d on d.id = p.department_id
     where m.profile_id = auth.uid() and p.status = 'ACTIVE' and d.slug = 'accounts')
$$;
revoke all on function private.is_accounts_desk() from public, anon, authenticated;

create or replace function private.require_accounts_desk()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_accounts_desk() then
    raise exception 'FORBIDDEN: This section is only available on the authorised accountant''s dashboard.' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_accounts_desk() from public, anon, authenticated;

-- the screen asks once whether to show the desk sections (true / false, never an error)
create or replace function public.accounts_desk_me()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_accounts_desk()
$$;
revoke all on function public.accounts_desk_me() from public, anon;
grant execute on function public.accounts_desk_me() to authenticated;

-- Super Admin: give / take the desk (only to an active Accounts profile). Audited.
create or replace function public.accounts_desk_set_member(p_profile uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_super_admin() then
    raise exception 'FORBIDDEN: Only the Super Admin can change who has the Accounts desk.' using errcode = '42501';
  end if;
  if p_profile is null then
    raise exception 'VALIDATION_ERROR: Choose the accountant.' using errcode = 'P0001';
  end if;
  if coalesce(p_enabled, false) then
    if not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                    where p.id = p_profile and p.status = 'ACTIVE' and d.slug = 'accounts') then
      raise exception 'VALIDATION_ERROR: Only an active member of the Accounts department can have the Accounts desk.' using errcode = 'P0001';
    end if;
    insert into public.accounts_desk_members (profile_id, granted_by) values (p_profile, (select private.my_id()))
    on conflict (profile_id) do nothing;
  else
    delete from public.accounts_desk_members where profile_id = p_profile;
  end if;
  perform private.write_audit(case when coalesce(p_enabled, false) then 'ACCOUNTS_DESK_GRANTED' else 'ACCOUNTS_DESK_REVOKED' end,
    'profile', p_profile, null, null, '{}'::jsonb);
end $$;
revoke all on function public.accounts_desk_set_member(uuid, boolean) from public, anon;
grant execute on function public.accounts_desk_set_member(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Manual income
-- ---------------------------------------------------------------------------
create table if not exists public.manual_income_entries (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique,
  department_id uuid references public.departments (id) on delete restrict,
  other_name text check (other_name is null or char_length(btrim(other_name)) between 2 and 80),
  income_date date not null,
  amount numeric(14, 2) not null check (amount > 0 and amount <= 10000000000),
  source text not null check (char_length(btrim(source)) between 2 and 80),
  description text check (description is null or char_length(description) <= 500),
  reference text check (reference is null or char_length(reference) between 1 and 120),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'VOID')),
  void_reason text check (void_reason is null or char_length(void_reason) <= 500),
  voided_by uuid references public.profiles (id) on delete set null,
  voided_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  -- exactly one of: a department, or "Other" with its name
  constraint manual_income_target check ((department_id is null) <> (other_name is null))
);
create index if not exists manual_income_entries_department_idx on public.manual_income_entries (department_id) where status = 'ACTIVE';
create index if not exists manual_income_entries_date_idx on public.manual_income_entries (income_date) where status = 'ACTIVE';
-- one reference is one receipt: the same reference cannot be entered twice
create unique index if not exists manual_income_entries_reference_key on public.manual_income_entries (lower(btrim(reference)))
  where status = 'ACTIVE' and reference is not null;
alter table public.manual_income_entries enable row level security;
revoke all on public.manual_income_entries from public, anon, authenticated;

create or replace function private.manual_income_json(m public.manual_income_entries)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'departmentId', m.department_id, 'department', coalesce((select d.name from public.departments d where d.id = m.department_id), 'Other'),
    'otherName', m.other_name, 'isOther', m.department_id is null, 'date', m.income_date, 'amount', m.amount, 'source', m.source,
    'description', m.description, 'reference', m.reference, 'status', m.status, 'voidReason', m.void_reason,
    'createdBy', (select p.full_name from public.profiles p where p.id = m.created_by), 'createdAt', m.created_at)
$$;
revoke all on function private.manual_income_json(public.manual_income_entries) from public, anon, authenticated;

create or replace function public.accounts_manual_income_add(
  p_request uuid, p_department uuid, p_other_name text, p_date date, p_amount numeric, p_source text, p_description text, p_reference text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_other text := nullif(btrim(coalesce(p_other_name, '')), '');
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_hit text;
  m public.manual_income_entries;
begin
  perform private.require_accounts_desk();
  if p_request is null then
    raise exception 'VALIDATION_ERROR: The request is missing its reference.' using errcode = 'P0001';
  end if;
  -- a double click or a retry returns the entry already saved
  select * into m from public.manual_income_entries where request_id = p_request;
  if m.id is not null then
    return private.manual_income_json(m) || jsonb_build_object('replayed', true);
  end if;
  if p_department is null and v_other is null then
    raise exception 'VALIDATION_ERROR: Choose the department, or choose Other and type its name.' using errcode = 'P0001';
  end if;
  if p_department is not null and v_other is not null then
    raise exception 'VALIDATION_ERROR: Choose either a department or Other, not both.' using errcode = 'P0001';
  end if;
  if p_department is not null and not exists (select 1 from public.departments d where d.id = p_department and d.generates_revenue) then
    raise exception 'VALIDATION_ERROR: Choose the department from the list.' using errcode = 'P0001';
  end if;
  if v_other is not null and char_length(v_other) not between 2 and 80 then
    raise exception 'VALIDATION_ERROR: Type the department or income category name (2 to 80 characters).' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'VALIDATION_ERROR: Enter an income amount above zero.' using errcode = 'P0001';
  end if;
  if p_amount <> round(p_amount, 2) or p_amount > 10000000000 then
    raise exception 'VALIDATION_ERROR: Enter the amount in rupees with at most 2 decimal places.' using errcode = 'P0001';
  end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date or p_date < date '2000-01-01' then
    raise exception 'VALIDATION_ERROR: Enter the income date (today or earlier).' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_source, ''))) not between 2 and 80 then
    raise exception 'VALIDATION_ERROR: Enter the income source (2 to 80 characters).' using errcode = 'P0001';
  end if;
  if v_desc is not null and char_length(v_desc) > 500 then
    raise exception 'VALIDATION_ERROR: The description can be at most 500 characters.' using errcode = 'P0001';
  end if;
  if v_ref is not null then
    if char_length(v_ref) > 120 then
      raise exception 'VALIDATION_ERROR: The transaction / reference number can be at most 120 characters.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.manual_income_entries x where x.status = 'ACTIVE' and lower(btrim(x.reference)) = lower(v_ref)) then
      raise exception 'CONFLICT: Income with this transaction / reference number has already been entered manually.' using errcode = 'P0001';
    end if;
    -- money that is already in income through a payment or an invoice must not be counted a second time
    select case
             when exists (select 1 from public.customer_payments x where x.status <> 'REJECTED' and lower(btrim(x.reference)) = lower(v_ref)) then 'a customer payment'
             when exists (select 1 from public.addon_payments x where x.status <> 'REJECTED' and lower(btrim(x.reference)) = lower(v_ref)) then 'an add-on payment'
             when exists (select 1 from public.invoice_payments x where x.status = 'VERIFIED' and lower(btrim(x.reference)) = lower(v_ref)) then 'an invoice payment'
             when exists (select 1 from public.generated_invoices g where g.cancelled_at is null
                             and (lower(g.invoice_number) = lower(v_ref) or lower(btrim(coalesce(g.payment_reference, ''))) = lower(v_ref))) then 'an invoice'
           end into v_hit;
    if v_hit is not null then
      raise exception 'CONFLICT: This transaction / reference number is already recorded as % and is counted in income. It cannot be entered again manually.', v_hit using errcode = 'P0001';
    end if;
  end if;
  insert into public.manual_income_entries (request_id, department_id, other_name, income_date, amount, source, description, reference, created_by)
  values (p_request, p_department, v_other, p_date, p_amount, btrim(p_source), v_desc, v_ref, (select private.my_id()))
  returning * into m;
  perform private.write_audit('MANUAL_INCOME_ADDED', 'manual_income', m.id, p_department, null,
    jsonb_build_object('amount', p_amount, 'other', v_other, 'date', p_date, 'source', btrim(p_source)));
  return private.manual_income_json(m) || jsonb_build_object('replayed', false);
end $$;
revoke all on function public.accounts_manual_income_add(uuid, uuid, text, date, numeric, text, text, text) from public, anon;
grant execute on function public.accounts_manual_income_add(uuid, uuid, text, date, numeric, text, text, text) to authenticated;

-- A wrong entry is voided (kept, with the reason), never deleted.
create or replace function public.accounts_manual_income_void(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.manual_income_entries;
begin
  perform private.require_accounts_desk();
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'VALIDATION_ERROR: Give the reason for removing this entry (3 to 500 characters).' using errcode = 'P0001';
  end if;
  select * into m from public.manual_income_entries where id = p_id for update;
  if m.id is null then raise exception 'NOT_FOUND: Income entry not found.' using errcode = 'P0001'; end if;
  if m.status = 'VOID' then return; end if;
  update public.manual_income_entries set status = 'VOID', void_reason = btrim(p_reason), voided_by = (select private.my_id()), voided_at = now()
   where id = p_id;
  perform private.write_audit('MANUAL_INCOME_VOIDED', 'manual_income', p_id, m.department_id, null,
    jsonb_build_object('amount', m.amount, 'reason', btrim(p_reason)));
end $$;
revoke all on function public.accounts_manual_income_void(uuid, text) from public, anon;
grant execute on function public.accounts_manual_income_void(uuid, text) to authenticated;

-- p_target: null = all, 'OTHER' = only Other, otherwise a department id
create or replace function public.accounts_manual_income_list(
  p_target text default null, p_search text default null, p_from date default null, p_to date default null,
  p_include_void boolean default false, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_dept uuid;
  v_other boolean := upper(coalesce(p_target, '')) = 'OTHER';
  v_total bigint; v_sum numeric; v_items jsonb;
begin
  perform private.require_accounts_desk();
  if p_target is not null and not v_other then
    begin
      v_dept := p_target::uuid;
    exception when others then
      raise exception 'VALIDATION_ERROR: Unknown department.' using errcode = 'P0001';
    end;
  end if;
  select count(*), coalesce(sum(m.amount) filter (where m.status = 'ACTIVE'), 0) into v_total, v_sum
    from public.manual_income_entries m
   where (coalesce(p_include_void, false) or m.status = 'ACTIVE')
     and (not v_other or m.department_id is null) and (v_dept is null or m.department_id = v_dept)
     and (p_from is null or m.income_date >= p_from) and (p_to is null or m.income_date <= p_to)
     and (v_term is null or lower(m.source) like '%' || v_term || '%' or lower(coalesce(m.description, '')) like '%' || v_term || '%'
          or lower(coalesce(m.reference, '')) like '%' || v_term || '%' or lower(coalesce(m.other_name, '')) like '%' || v_term || '%');
  select coalesce(jsonb_agg(private.manual_income_json(x) order by x.income_date desc, x.created_at desc), '[]'::jsonb) into v_items from (
    select m.* from public.manual_income_entries m
     where (coalesce(p_include_void, false) or m.status = 'ACTIVE')
       and (not v_other or m.department_id is null) and (v_dept is null or m.department_id = v_dept)
       and (p_from is null or m.income_date >= p_from) and (p_to is null or m.income_date <= p_to)
       and (v_term is null or lower(m.source) like '%' || v_term || '%' or lower(coalesce(m.description, '')) like '%' || v_term || '%'
            or lower(coalesce(m.reference, '')) like '%' || v_term || '%' or lower(coalesce(m.other_name, '')) like '%' || v_term || '%')
     order by m.income_date desc, m.created_at desc
     limit v_size offset (v_page - 1) * v_size) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'sum', v_sum, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.accounts_manual_income_list(text, text, date, date, boolean, integer, integer) from public, anon;
grant execute on function public.accounts_manual_income_list(text, text, date, date, boolean, integer, integer) to authenticated;

-- The desk's totals: the shared Accounts summary (verified payments, expenses) plus the active manual income. Manual income is a separate
-- record from every payment and invoice (the add function refuses a reference that is already one of them), so nothing is counted twice.
create or replace function public.accounts_desk_finance_summary(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s jsonb;
  v_manual numeric; v_manual_n bigint;
begin
  perform private.require_accounts_desk();
  s := public.accounts_finance_summary(null, p_from, p_to);
  select coalesce(sum(m.amount), 0), count(*) into v_manual, v_manual_n
    from public.manual_income_entries m
   where m.status = 'ACTIVE' and (p_from is null or m.income_date >= p_from) and (p_to is null or m.income_date <= p_to);
  return s || jsonb_build_object(
    'verifiedIncome', (s ->> 'income')::numeric, 'manualIncome', v_manual, 'manualCount', v_manual_n,
    'income', (s ->> 'income')::numeric + v_manual, 'net', (s ->> 'income')::numeric + v_manual - (s ->> 'expenses')::numeric);
end $$;
revoke all on function public.accounts_desk_finance_summary(date, date) from public, anon;
grant execute on function public.accounts_desk_finance_summary(date, date) to authenticated;

create or replace function public.accounts_desk_finance_trend(p_months integer default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t jsonb;
  v_months jsonb;
begin
  perform private.require_accounts_desk();
  t := public.accounts_finance_trend(p_months);
  select coalesce(jsonb_agg(x.m || jsonb_build_object('income', (x.m ->> 'income')::numeric + coalesce(mi.amount, 0),
                                                      'net', (x.m ->> 'net')::numeric + coalesce(mi.amount, 0),
                                                      'manualIncome', coalesce(mi.amount, 0)) order by x.ord), '[]'::jsonb)
    into v_months
    from jsonb_array_elements(t -> 'months') with ordinality as x(m, ord)
    left join (select date_trunc('month', income_date)::date as month, sum(amount) as amount
                 from public.manual_income_entries where status = 'ACTIVE' group by 1) mi on mi.month = (x.m ->> 'month')::date;
  return t || jsonb_build_object('months', v_months);
end $$;
revoke all on function public.accounts_desk_finance_trend(integer) from public, anon;
grant execute on function public.accounts_desk_finance_trend(integer) to authenticated;

-- Department-wise income: each revenue department (verified payments, as on Department Income, + manual) and, last, Other.
create or replace function public.accounts_desk_department_income()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rows jsonb;
  v_other jsonb;
  v_total numeric;
begin
  perform private.require_accounts_desk();
  select coalesce(jsonb_agg(jsonb_build_object(
           'departmentId', d ->> 'departmentId', 'name', d ->> 'name', 'isOther', false,
           'verifiedIncome', (d ->> 'income')::numeric, 'verifiedCount', (d ->> 'incomeCount')::int,
           'manualIncome', coalesce(mi.amount, 0), 'manualCount', coalesce(mi.n, 0),
           'income', (d ->> 'income')::numeric + coalesce(mi.amount, 0), 'expenses', (d ->> 'expenses')::numeric)
         order by d ->> 'name'), '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(public.accounts_finance_by_department()) d
    left join (select department_id, sum(amount) amount, count(*) n from public.manual_income_entries
                where status = 'ACTIVE' and department_id is not null group by department_id) mi on mi.department_id::text = d ->> 'departmentId';
  select jsonb_build_object(
           'departmentId', null, 'name', 'Other', 'isOther', true, 'verifiedIncome', 0, 'verifiedCount', 0,
           'manualIncome', coalesce(sum(amount), 0), 'manualCount', count(*), 'income', coalesce(sum(amount), 0), 'expenses', 0,
           'categories', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'amount', c.amount, 'count', c.n) order by c.amount desc)
                                     from (select min(btrim(other_name)) as name, sum(amount) amount, count(*) n from public.manual_income_entries
                                            where status = 'ACTIVE' and department_id is null group by lower(btrim(other_name))) c), '[]'::jsonb))
    into v_other
    from public.manual_income_entries where status = 'ACTIVE' and department_id is null;
  select coalesce(sum((r ->> 'income')::numeric), 0) + (v_other ->> 'income')::numeric into v_total from jsonb_array_elements(v_rows) r;
  return jsonb_build_object('rows', v_rows || jsonb_build_array(v_other), 'total', v_total);
end $$;
revoke all on function public.accounts_desk_department_income() from public, anon;
grant execute on function public.accounts_desk_department_income() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Expenses: Sales / Support
--   department_expenses.division: SALES, SUPPORT, or NULL (not set: every expense recorded before this change). The side applies to the
--   expense's department allocations. A department's Sales + Support + not-set parts add up to its allocated total, and the company total
--   still counts every expense once.
-- ---------------------------------------------------------------------------
alter table public.department_expenses add column if not exists division text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'department_expenses_division_check' and conrelid = 'public.department_expenses'::regclass) then
    alter table public.department_expenses add constraint department_expenses_division_check check (division is null or division in ('SALES', 'SUPPORT'));
  end if;
end $$;
create index if not exists department_expenses_division_idx on public.department_expenses (division);

-- the sides a department can have: a Support-side department (Wabatalk = D Talk Support) only its own side
create or replace function private.desk_department_sides(p_department uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select case when d.facet_division in ('SALES', 'SUPPORT') then array[d.facet_division] else array['SALES', 'SUPPORT'] end
    from public.departments d where d.id = p_department
$$;
revoke all on function private.desk_department_sides(uuid) from public, anon, authenticated;

create or replace function private.desk_check_expense_side(p_expense uuid, p_division text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_bad text;
begin
  if p_division is null then return; end if;
  if p_division not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  select d.name into v_bad from public.expense_allocations a join public.departments d on d.id = a.department_id
   where a.expense_id = p_expense and not (p_division = any (private.desk_department_sides(d.id))) limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_ERROR: % has no % side.', v_bad, initcap(p_division) using errcode = 'P0001';
  end if;
end $$;
revoke all on function private.desk_check_expense_side(uuid, text) from public, anon, authenticated;

-- The filter options and totals: one line per department and side, plus the expenses whose side is not set yet.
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
    'companyTotal', (select coalesce(sum(amount), 0) from public.department_expenses),
    'companyWide', (select coalesce(sum(e.amount), 0) from public.department_expenses e where not exists (select 1 from public.expense_allocations a where a.expense_id = e.id)));
end $$;
revoke all on function public.accounts_desk_expense_categories() from public, anon;
grant execute on function public.accounts_desk_expense_categories() to authenticated;

-- p_division: SALES / SUPPORT / UNSET (side not set) / null (all)
create or replace function public.accounts_desk_expenses(
  p_department uuid default null, p_division text default null, p_search text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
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
       and (v_div is null or (v_div = 'UNSET' and e.division is null) or e.division = v_div)
       and (v_term is null or lower(e.description) like '%' || v_term || '%' or lower(e.category) like '%' || v_term || '%')
  )
  select (select count(*) from base), (select coalesce(sum(part), 0) from base),
         coalesce((select jsonb_agg(j order by dt desc, ca desc) from (
           select b.expense_date dt, b.created_at ca, jsonb_build_object(
             'id', b.id, 'date', b.expense_date, 'description', b.description, 'category', b.category, 'amount', b.amount, 'part', b.part,
             'status', b.payment_status, 'division', b.division,
             'departments', coalesce((select jsonb_agg(jsonb_build_object('departmentId', a.department_id, 'department', d.name, 'amount', a.amount,
                                                                          'sides', to_jsonb(private.desk_department_sides(d.id))) order by d.name)
                                        from public.expense_allocations a join public.departments d on d.id = a.department_id where a.expense_id = b.id), '[]'::jsonb)) j
             from base b order by b.expense_date desc, b.created_at desc limit v_size offset (v_page - 1) * v_size) pg), '[]'::jsonb)
    into v_total, v_sum, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'sum', v_sum, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.accounts_desk_expenses(uuid, text, text, integer, integer) from public, anon;
grant execute on function public.accounts_desk_expenses(uuid, text, text, integer, integer) to authenticated;

-- Set (or clear) the side of an existing expense. The amount and departments are not touched. Audited.
create or replace function public.accounts_desk_set_expense_side(p_id uuid, p_division text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.department_expenses;
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
begin
  perform private.require_accounts_desk();
  select * into e from public.department_expenses where id = p_id for update;
  if e.id is null then raise exception 'NOT_FOUND: Expense not found.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.expense_allocations a where a.expense_id = p_id) and v_div is not null then
    raise exception 'VALIDATION_ERROR: A company-wide expense has no department, so it has no Sales or Support side.' using errcode = 'P0001';
  end if;
  perform private.desk_check_expense_side(p_id, v_div);
  if e.division is not distinct from v_div then return; end if;
  update public.department_expenses set division = v_div where id = p_id;
  perform private.write_audit('EXPENSE_SIDE_SET', 'expense', p_id, e.department_id, null, jsonb_build_object('division', v_div, 'was', e.division));
end $$;
revoke all on function public.accounts_desk_set_expense_side(uuid, text) from public, anon;
grant execute on function public.accounts_desk_set_expense_side(uuid, text) to authenticated;

-- Add / update an expense with its side in ONE transaction (the existing split functions do the work and keep all their rules).
create or replace function public.accounts_desk_add_expense(p_request uuid, p_date date, p_description text, p_category text, p_amount numeric, p_status text, p_notes text, p_allocations jsonb, p_division text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_div text := nullif(upper(btrim(coalesce(p_division, ''))), '');
begin
  perform private.require_accounts_desk();
  r := public.accounts_add_expense_split(p_request, p_date, p_description, p_category, p_amount, p_status, p_notes, coalesce(p_allocations, '[]'::jsonb));
  if not coalesce((r ->> 'replayed')::boolean, false) and v_div is not null then
    perform public.accounts_desk_set_expense_side((r ->> 'id')::uuid, v_div);
  end if;
  return r;
end $$;
revoke all on function public.accounts_desk_add_expense(uuid, date, text, text, numeric, text, text, jsonb, text) from public, anon;
grant execute on function public.accounts_desk_add_expense(uuid, date, text, text, numeric, text, text, jsonb, text) to authenticated;

create or replace function public.accounts_desk_update_expense(p_id uuid, p_date date, p_description text, p_category text, p_amount numeric, p_status text, p_notes text, p_allocations jsonb, p_division text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_accounts_desk();
  perform public.accounts_update_expense_split(p_id, p_date, p_description, p_category, p_amount, p_status, p_notes, coalesce(p_allocations, '[]'::jsonb));
  perform public.accounts_desk_set_expense_side(p_id, p_division);
end $$;
revoke all on function public.accounts_desk_update_expense(uuid, date, text, text, numeric, text, text, jsonb, text) from public, anon;
grant execute on function public.accounts_desk_update_expense(uuid, date, text, text, numeric, text, text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. GST tracking per invoice
--   The invoices are the existing generated_invoices (not cancelled, GST above zero); nothing is copied.
--   GST paid:
--     * invoice whose payment is confirmed (lifecycle PAID): the invoice total, GST included, was received -> the GST is paid, with the
--       invoice's own payment date and reference;
--     * otherwise: the GST payments Accounts records here (gst_payment_records), never more than the invoice's GST.
--   Generating an invoice never marks GST as paid.
-- ---------------------------------------------------------------------------
create table if not exists public.gst_payment_records (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique,
  invoice_id uuid not null references public.generated_invoices (invoice_id) on delete restrict,
  customer_id uuid not null references public.customers (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  paid_on date not null,
  reference text check (reference is null or char_length(reference) between 1 and 120),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'VOID')),
  void_reason text check (void_reason is null or char_length(void_reason) <= 500),
  voided_by uuid references public.profiles (id) on delete set null,
  voided_at timestamptz,
  recorded_by uuid references public.profiles (id) on delete set null,
  recorded_at timestamptz not null default now()
);
create index if not exists gst_payment_records_invoice_idx on public.gst_payment_records (invoice_id) where status = 'ACTIVE';
create index if not exists gst_payment_records_customer_idx on public.gst_payment_records (customer_id);
alter table public.gst_payment_records enable row level security;
revoke all on public.gst_payment_records from public, anon, authenticated;

-- One row per GST invoice with what is paid and what remains.
create or replace function private.desk_gst_invoices()
returns table (invoice_id uuid, customer_id uuid, invoice_number text, invoice_date date, customer_name text, business_name text,
               invoice_amount numeric, gst_amount numeric, gst_paid numeric, gst_remaining numeric, gst_status text,
               last_paid_on date, last_reference text, paid_by_invoice boolean)
language sql stable security definer set search_path = '' as $$
  select g.invoice_id, g.customer_id, g.invoice_number, g.invoice_date, coalesce(c.name, g.customer_name), coalesce(nullif(g.business_name, ''), c.company),
         g.total_amount, g.total_gst, p.paid, greatest(g.total_gst - p.paid, 0),
         case when p.paid >= g.total_gst then 'PAID' when p.paid > 0 then 'PARTIAL' else 'PENDING' end,
         case when g.lifecycle = 'PAID' then coalesce(g.payment_paid_on, g.payment_confirmed_at::date) else r.last_on end,
         case when g.lifecycle = 'PAID' then g.payment_reference else r.last_ref end,
         g.lifecycle = 'PAID'
    from public.generated_invoices g
    join public.customers c on c.id = g.customer_id
    left join lateral (select coalesce(sum(x.amount), 0) amt, max(x.paid_on) last_on,
                              (select y.reference from public.gst_payment_records y where y.invoice_id = g.invoice_id and y.status = 'ACTIVE'
                                order by y.paid_on desc, y.recorded_at desc limit 1) last_ref
                         from public.gst_payment_records x where x.invoice_id = g.invoice_id and x.status = 'ACTIVE') r on true
    cross join lateral (select case when g.lifecycle = 'PAID' then g.total_gst else least(r.amt, g.total_gst) end as paid) p
   where g.cancelled_at is null and coalesce(g.total_gst, 0) > 0
$$;
revoke all on function private.desk_gst_invoices() from public, anon, authenticated;

create or replace function public.accounts_gst_list(
  p_status text default null, p_search text default null, p_from date default null, p_to date default null, p_customer uuid default null,
  p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v jsonb;
begin
  perform private.require_accounts_desk();
  if v_status is not null and v_status not in ('PAID', 'PARTIAL', 'PENDING') then
    raise exception 'VALIDATION_ERROR: Unknown GST status.' using errcode = 'P0001';
  end if;
  with base as (
    select * from private.desk_gst_invoices() g
     where (p_from is null or g.invoice_date >= p_from) and (p_to is null or g.invoice_date <= p_to)
       and (p_customer is null or g.customer_id = p_customer)
       and (v_term is null or lower(g.invoice_number) like '%' || v_term || '%' or lower(coalesce(g.customer_name, '')) like '%' || v_term || '%'
            or lower(coalesce(g.business_name, '')) like '%' || v_term || '%')
  ), shown as (select * from base where v_status is null or gst_status = v_status)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
               'invoiceId', s.invoice_id, 'customerId', s.customer_id, 'invoiceNumber', s.invoice_number, 'invoiceDate', s.invoice_date,
               'customerName', s.customer_name, 'businessName', s.business_name, 'invoiceAmount', s.invoice_amount, 'gstAmount', s.gst_amount,
               'gstPaid', s.gst_paid, 'gstRemaining', s.gst_remaining, 'status', s.gst_status, 'lastPaidOn', s.last_paid_on,
               'lastReference', s.last_reference, 'paidByInvoice', s.paid_by_invoice) order by s.invoice_date desc, s.invoice_number desc)
                         from (select * from shown order by invoice_date desc, invoice_number desc limit v_size offset (v_page - 1) * v_size) s), '[]'::jsonb),
    'total', (select count(*) from shown),
    'counts', jsonb_build_object('PAID', (select count(*) from base where gst_status = 'PAID'), 'PARTIAL', (select count(*) from base where gst_status = 'PARTIAL'),
                                 'PENDING', (select count(*) from base where gst_status = 'PENDING')),
    'gstTotal', (select coalesce(sum(gst_amount), 0) from base), 'gstPaid', (select coalesce(sum(gst_paid), 0) from base),
    'gstRemaining', (select coalesce(sum(gst_remaining), 0) from base),
    'page', v_page, 'pageSize', v_size) into v;
  return v;
end $$;
revoke all on function public.accounts_gst_list(text, text, date, date, uuid, integer, integer) from public, anon;
grant execute on function public.accounts_gst_list(text, text, date, date, uuid, integer, integer) to authenticated;

create or replace function public.accounts_gst_history(p_invoice uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  g record;
  v_rows jsonb;
begin
  perform private.require_accounts_desk();
  select * into g from private.desk_gst_invoices() x where x.invoice_id = p_invoice;
  if g.invoice_id is null then
    raise exception 'NOT_FOUND: GST invoice not found (it may be cancelled or carry no GST).' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'paidOn', r.paid_on, 'reference', r.reference, 'note', r.note,
                                               'status', r.status, 'voidReason', r.void_reason, 'source', 'GST_PAYMENT',
                                               'recordedBy', (select p.full_name from public.profiles p where p.id = r.recorded_by), 'recordedAt', r.recorded_at)
                            order by r.paid_on desc, r.recorded_at desc), '[]'::jsonb)
    into v_rows from public.gst_payment_records r where r.invoice_id = p_invoice;
  if g.paid_by_invoice then
    v_rows := jsonb_build_array(jsonb_build_object('id', null, 'amount', g.gst_amount, 'paidOn', g.last_paid_on, 'reference', g.last_reference,
                'note', 'Invoice payment confirmed (GST included)', 'status', 'ACTIVE', 'source', 'INVOICE_PAYMENT')) || v_rows;
  end if;
  return jsonb_build_object('invoice', jsonb_build_object(
      'invoiceId', g.invoice_id, 'customerId', g.customer_id, 'invoiceNumber', g.invoice_number, 'invoiceDate', g.invoice_date,
      'customerName', g.customer_name, 'businessName', g.business_name, 'invoiceAmount', g.invoice_amount, 'gstAmount', g.gst_amount,
      'gstPaid', g.gst_paid, 'gstRemaining', g.gst_remaining, 'status', g.gst_status, 'lastPaidOn', g.last_paid_on,
      'lastReference', g.last_reference, 'paidByInvoice', g.paid_by_invoice),
    'payments', v_rows);
end $$;
revoke all on function public.accounts_gst_history(uuid) from public, anon;
grant execute on function public.accounts_gst_history(uuid) to authenticated;

create or replace function public.accounts_gst_record_payment(p_request uuid, p_invoice uuid, p_amount numeric, p_paid_on date, p_reference text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g public.generated_invoices;
  v_paid numeric;
  v_id uuid;
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform private.require_accounts_desk();
  if p_request is null then
    raise exception 'VALIDATION_ERROR: The request is missing its reference.' using errcode = 'P0001';
  end if;
  select id into v_id from public.gst_payment_records where request_id = p_request;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'replayed', true);
  end if;
  -- the invoice row is locked so two payments recorded at the same moment cannot both pass the "remaining" check
  select * into g from public.generated_invoices where invoice_id = p_invoice for update;
  if g.invoice_id is null or g.cancelled_at is not null or coalesce(g.total_gst, 0) <= 0 then
    raise exception 'NOT_FOUND: GST invoice not found (it may be cancelled or carry no GST).' using errcode = 'P0001';
  end if;
  if g.lifecycle = 'PAID' then
    raise exception 'CONFLICT: The payment of this invoice is already confirmed, so its GST is already paid.' using errcode = 'P0001';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'VALIDATION_ERROR: Enter the GST amount received, above zero, with at most 2 decimal places.' using errcode = 'P0001';
  end if;
  if p_paid_on is null or p_paid_on > (now() at time zone 'Asia/Kolkata')::date or p_paid_on < date '2000-01-01' then
    raise exception 'VALIDATION_ERROR: Enter the payment date (today or earlier).' using errcode = 'P0001';
  end if;
  if v_ref is not null and char_length(v_ref) > 120 then
    raise exception 'VALIDATION_ERROR: The payment reference can be at most 120 characters.' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'VALIDATION_ERROR: The note can be at most 500 characters.' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.gst_payment_records where invoice_id = p_invoice and status = 'ACTIVE';
  if v_paid + p_amount > g.total_gst then
    raise exception 'VALIDATION_ERROR: The GST still due on this invoice is %. Enter that amount or less.', g.total_gst - v_paid using errcode = 'P0001';
  end if;
  insert into public.gst_payment_records (request_id, invoice_id, customer_id, amount, paid_on, reference, note, recorded_by)
  values (p_request, p_invoice, g.customer_id, p_amount, p_paid_on, v_ref, v_note, (select private.my_id()))
  returning id into v_id;
  perform private.write_audit('GST_PAYMENT_RECORDED', 'invoice', p_invoice, null, null,
    jsonb_build_object('amount', p_amount, 'paid_on', p_paid_on, 'gst', g.total_gst, 'paid_before', v_paid));
  return jsonb_build_object('id', v_id, 'replayed', false);
end $$;
revoke all on function public.accounts_gst_record_payment(uuid, uuid, numeric, date, text, text) from public, anon;
grant execute on function public.accounts_gst_record_payment(uuid, uuid, numeric, date, text, text) to authenticated;

create or replace function public.accounts_gst_void_payment(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.gst_payment_records;
begin
  perform private.require_accounts_desk();
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'VALIDATION_ERROR: Give the reason for removing this GST payment (3 to 500 characters).' using errcode = 'P0001';
  end if;
  select * into r from public.gst_payment_records where id = p_id for update;
  if r.id is null then raise exception 'NOT_FOUND: GST payment not found.' using errcode = 'P0001'; end if;
  if r.status = 'VOID' then return; end if;
  update public.gst_payment_records set status = 'VOID', void_reason = btrim(p_reason), voided_by = (select private.my_id()), voided_at = now() where id = p_id;
  perform private.write_audit('GST_PAYMENT_VOIDED', 'invoice', r.invoice_id, null, null, jsonb_build_object('amount', r.amount, 'reason', btrim(p_reason)));
end $$;
revoke all on function public.accounts_gst_void_payment(uuid, text) from public, anon;
grant execute on function public.accounts_gst_void_payment(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Customers and their purchase history (by customer id)
--   Purchases are the orders the Business Reports already use (private.business_orders(): agreed services, invoice orders, approved add-ons,
--   tagged renewal / add-on invoices) plus the monthly plans activated as paid; payments come from private.business_ledger(), each on its order.
-- ---------------------------------------------------------------------------
create or replace function private.desk_customer_orders()
returns table (order_key text, customer_id uuid, order_type text, department_id uuid, billed numeric, billed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.order_key, o.customer_id, o.order_type, o.department_id, o.billed, o.billed_at from private.business_orders() o
  union all
  select 'PLAN:' || cp.id::text, cp.customer_id, 'SUBSCRIPTION', private.revenue_department(c.department_id, 'SUPPORT'), cp.price_at_start,
         cp.started_at::timestamp at time zone 'Asia/Kolkata'
    from public.customer_plans cp join public.customers c on c.id = cp.customer_id
   where cp.payment_status = 'PAID' and cp.price_at_start > 0
$$;
revoke all on function private.desk_customer_orders() from public, anon, authenticated;

create or replace function public.accounts_desk_customers(p_search text default null, p_filter text default null, p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_term text := nullif(left(lower(btrim(coalesce(p_search, ''))), 100), '');
  v_filter text := nullif(upper(btrim(coalesce(p_filter, ''))), '');
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v jsonb;
begin
  perform private.require_accounts_desk();
  if v_filter is not null and v_filter not in ('WITH_PURCHASES', 'NO_PURCHASES') then
    raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = 'P0001';
  end if;
  with ords as (select customer_id, count(*) n, sum(billed) billed, max(billed_at) last_at from private.desk_customer_orders() group by customer_id),
  base as (
    select c.id, c.name, c.company, c.phone, c.email, c.customer_code, c.lifecycle_stage, coalesce(o.n, 0) n, coalesce(o.billed, 0) billed, o.last_at,
           (select d.name from public.departments d where d.id = c.department_id) department
      from public.customers c left join ords o on o.customer_id = c.id
     where (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') or o.n is not null)
       and (v_filter is null or (v_filter = 'WITH_PURCHASES' and o.n is not null) or (v_filter = 'NO_PURCHASES' and o.n is null))
       and (v_term is null or lower(c.name) like '%' || v_term || '%' or lower(coalesce(c.company, '')) like '%' || v_term || '%'
            or lower(coalesce(c.email, '')) like '%' || v_term || '%' or coalesce(c.phone, '') like '%' || v_term || '%'
            or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('customerId', b.id, 'name', b.name, 'company', b.company, 'phone', b.phone, 'email', b.email,
               'customerCode', b.customer_code, 'department', b.department, 'stage', b.lifecycle_stage, 'purchaseCount', b.n, 'purchaseTotal', b.billed,
               'lastPurchaseAt', b.last_at) order by b.last_at desc nulls last, lower(b.name))
                         from (select * from base order by last_at desc nulls last, lower(name) limit v_size offset (v_page - 1) * v_size) b), '[]'::jsonb),
    'total', (select count(*) from base), 'page', v_page, 'pageSize', v_size) into v;
  return v;
end $$;
revoke all on function public.accounts_desk_customers(text, text, integer, integer) from public, anon;
grant execute on function public.accounts_desk_customers(text, text, integer, integer) to authenticated;

create or replace function public.accounts_desk_customer_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
  v_orders jsonb; v_invoices jsonb; v_services jsonb;
begin
  perform private.require_accounts_desk();
  select * into c from public.customers where id = p_customer;
  if c.id is null then raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001'; end if;

  -- every order of THIS customer, with what was collected / is pending on it
  select coalesce(jsonb_agg(jsonb_build_object(
           'orderKey', o.order_key, 'type', o.order_type, 'date', o.billed_at, 'billed', o.billed,
           'department', (select d.name from public.departments d where d.id = o.department_id),
           'collected', coalesce(l.collected, 0), 'pending', coalesce(l.pending, 0),
           'paymentStatus', case when coalesce(l.collected, 0) >= o.billed and o.billed > 0 then 'PAID' when coalesce(l.collected, 0) > 0 then 'PARTIAL'
                                 when coalesce(l.pending, 0) > 0 then 'AWAITING_VERIFICATION' else 'UNPAID' end,
           'services', l.services) order by o.billed_at desc), '[]'::jsonb)
    into v_orders
    from private.desk_customer_orders() o
    -- the ledger is read once for this customer, then grouped by order
    left join (select x.order_key, sum(x.amount) filter (where x.status = 'COLLECTED') collected, sum(x.amount) filter (where x.status = 'PENDING') pending,
                      string_agg(distinct x.service, ', ') services
                 from private.business_ledger() x where x.customer_id = p_customer group by x.order_key) l on l.order_key = o.order_key
   where o.customer_id = p_customer;

  -- the customer's invoices, with their lines (service / product) and GST status
  select coalesce(jsonb_agg(jsonb_build_object(
           'invoiceId', g.invoice_id, 'invoiceNumber', g.invoice_number, 'invoiceDate', g.invoice_date, 'amount', g.total_amount,
           'taxable', g.subtotal, 'gst', g.total_gst, 'cancelled', g.cancelled_at is not null,
           'paymentStatus', case when g.cancelled_at is not null then 'CANCELLED' when g.lifecycle = 'PAID' then 'PAID' else 'ISSUED' end,
           'paidOn', g.payment_paid_on,
           'gstStatus', gx.gst_status, 'gstRemaining', gx.gst_remaining,
           'items', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(s.name, i.particulars), 'particulars', i.particulars, 'serviceCode', i.service_code,
                                                                  'amount', i.total_amount, 'gst', i.gst_amount) order by i.position)
                                from public.generated_invoice_items i left join public.crm_services s on s.code = i.service_code
                               where i.invoice_id = g.invoice_id), '[]'::jsonb))
         order by g.invoice_date desc, g.invoice_number desc), '[]'::jsonb)
    into v_invoices
    from public.generated_invoices g
    left join (select x.invoice_id, x.gst_status, x.gst_remaining from private.desk_gst_invoices() x where x.customer_id = p_customer) gx on gx.invoice_id = g.invoice_id
   where g.customer_id = p_customer;

  -- the services: current (live / being set up / paused) and previous (expired / cancelled)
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
    'orders', v_orders, 'invoices', v_invoices, 'services', v_services,
    'hasHistory', jsonb_array_length(v_orders) > 0 or jsonb_array_length(v_invoices) > 0);
end $$;
revoke all on function public.accounts_desk_customer_history(uuid) from public, anon;
grant execute on function public.accounts_desk_customer_history(uuid) to authenticated;

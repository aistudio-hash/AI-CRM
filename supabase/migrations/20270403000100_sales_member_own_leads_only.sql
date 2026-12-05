-- SALES-002: a Sales Team Member sees only their own leads (and their own counts).
--
-- ROOT CAUSE. Migration 20261129000200 let a Sales Team Member WITHOUT a Sales role use the lead filters that were built for Telecallers and Business
-- Associates. Those filters include "Department Leads" (and "All Leads", "To Accounts", "Returned by Accounts" for other owners): the read-only leads of
-- every OTHER owner in the department's Sales teams, including Team Leads' and Heads' leads, with their counts. A plain Sales Team Member therefore saw
-- leads and lead counts that belong to colleagues, Team Leads and Department Heads.
--
-- WHAT CHANGES. Only the "other owners" part of private.lead_scope_ids(): it now needs private.lead_scope_department_view(), which is true only for an
-- active Telecaller or Business Associate (the roles whose documented read-only Department Leads view is unchanged). A Sales Team Member without a Sales
-- role keeps the same screens, but All Leads = My Leads, and Department Leads is empty. Every other function that uses lead_scope_ids (Field Visit lists,
-- lead_scope_list, lead_scope_counts) follows automatically. lead_scope_counts() also says whether the caller has the department view ('departmentView'),
-- so the screen can hide the empty Department Leads tab (an older screen that does not know the key simply shows the tab).
--
-- NOT CHANGED. Customers row policies, Team Lead / Department Head / CEO / MD scope, the Telecaller / Business Associate views, lead claiming, any data.
-- Nothing is deleted or rewritten. To roll back: re-create private.lead_scope_ids() and public.lead_scope_counts() from 20270127000100 / 20261129000100.
-- Safe to run twice.

create or replace function private.lead_scope_department_view()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = private.my_id() and p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER'
       and p.sales_sub_role in ('TELECALLER', 'BUSINESS_ASSOCIATE'))
$$;
revoke all on function private.lead_scope_department_view() from public, anon;
grant execute on function private.lead_scope_department_view() to authenticated, service_role;

create or replace function private.lead_scope_ids(p_scope text)
returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id
    from public.customers c
   where c.lifecycle_stage = 'LEAD'
     and private.lead_scope_allowed()
     and (
          (p_scope in ('ALL', 'MINE', 'TO_ACCOUNTS', 'RETURNED') and c.owner_id = private.my_id())
       or (p_scope in ('ALL', 'DEPARTMENT', 'TO_ACCOUNTS', 'RETURNED')
           and private.lead_scope_department_view()
           and c.owner_id <> private.my_id()
           and c.department_id = private.my_department_id()
           and exists (select 1 from public.teams t where t.id = c.team_id and t.department_id = c.department_id and (t.division = 'SALES' or private.team_unified(t.id))))
     )
     and (p_scope <> 'TO_ACCOUNTS' or c.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION')
     and (p_scope <> 'RETURNED' or c.payment_workflow = 'RETURNED_FROM_ACCOUNTS')
$$;
revoke all on function private.lead_scope_ids(text) from public, anon;
grant execute on function private.lead_scope_ids(text) to authenticated, service_role;

create or replace function public.lead_scope_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.lead_scope_allowed() then raise exception 'FORBIDDEN: These lead filters are for Telecallers and Business Associates.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'all', (select count(*) from private.lead_scope_ids('ALL')),
    'mine', (select count(*) from private.lead_scope_ids('MINE')),
    'department', (select count(*) from private.lead_scope_ids('DEPARTMENT')),
    'toAccounts', (select count(*) from private.lead_scope_ids('TO_ACCOUNTS')),
    'returned', (select count(*) from private.lead_scope_ids('RETURNED')),
    'departmentView', private.lead_scope_department_view());
end $$;
revoke all on function public.lead_scope_counts() from public, anon;
grant execute on function public.lead_scope_counts() to authenticated;

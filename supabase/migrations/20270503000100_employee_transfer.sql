-- =============================================================================
-- Employee transfer between departments (Super Admin): a checked, audited, transactional move of one person to another department,
-- also under another CEO, with a history that nobody can edit.
--
-- WHAT EXISTED: staff_change_placement (Managing Director / CEO) changes role, team and Team Lead, but it MOVES the customers the person owns with them
-- (the customer's department and team always mirror its owner), it records no reason, no effective date and no CEO, and it has no preview.
-- WHAT THIS ADDS (additive; nothing is deleted, no customer, ticket, invoice or payment row is touched):
--   * employee_transfers      the history: who, from where (CEO, department, role, team, Team Lead), to where, why, when it takes effect, who did it,
--                             PENDING / COMPLETED / CANCELLED / REJECTED. Nobody can update or delete a row except the functions below, and a finished row
--                             can never change.
--   * employee_transfer_preview     read-only: the whole check (hierarchy, CEO, leadership, impact) and the summary the Super Admin confirms.
--   * employee_transfer_create      Super Admin only, explicit confirmation required. Effective today: applied at once. A later date: saved PENDING.
--   * employee_transfer_cancel      cancels a PENDING transfer.
--   * employee_transfer_apply_due   applies the PENDING transfers whose date has come (service role, the daily job). A transfer that no longer passes
--                                   the check is REJECTED with the reason, never forced.
--   * employee_transfer_employees / _destinations / _impact / _history   the lists the screen reads.
-- THE RULE FOR WORK ALREADY HELD (decision of the owner): a person who still owns customers, looks after customers (member, lead, verifier) or has an
-- open ticket CANNOT be transferred: the customer's department and team follow its owner, so moving the person would silently move the customers'
-- department (and break the Support Relationship Manager link). The impact summary says what is attached; that work is reassigned first, on purpose,
-- by a separate step. Nothing here changes a customer, a ticket, onboarding, Sales attribution, revenue attribution, an invoice or a payment.
-- LEADERSHIP: a Department Head leaves only when another Department Head covers the same side; a Team Lead leaves only when another Team Lead of the
-- team takes their Team Members (the successor is named). Otherwise the transfer is refused and says what to do first.
-- ACCESS: the person's own account stays; the extra department grants (department_access) for the department they leave are removed, and the profile's
-- department, team, Team Lead and role are set in one transaction through staff_change_placement, so every placement rule of that screen still applies.
-- A CEO (Operations Head) is not moved here (as in staff_change_placement): remove the CEO role first.
-- Run after 20270502000300_demo_business_name.sql. Safe to run twice.
-- =============================================================================

do $$
begin
  if to_regprocedure('public.staff_change_placement(uuid, text, uuid, uuid, uuid, uuid, text, text)') is null
     or to_regprocedure('private.offboarding_scan(uuid)') is null
     or to_regprocedure('private.operations_owner_for(uuid, text)') is null
     or to_regprocedure('public.set_head_division(uuid, text)') is null then
    raise exception 'This migration (20270503000100) needs these migrations to be run first: 20270415003200_staff_placement_change.sql, 20261223000400_employee_offboarding.sql, 20261224000100_department_function_scopes.sql, 20261120000100_department_head_division.sql.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. The history
-- ---------------------------------------------------------------------------
create table if not exists public.employee_transfers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete set null,
  employee_name text not null,
  employee_email text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'COMPLETED', 'CANCELLED', 'REJECTED')),
  from_ceo_id uuid references public.profiles (id) on delete set null,
  from_department_id uuid references public.departments (id) on delete set null,
  from_role text,
  from_team_id uuid references public.teams (id) on delete set null,
  from_lead_id uuid references public.profiles (id) on delete set null,
  from_head_division text,
  from_sales_sub_role text,
  to_ceo_id uuid references public.profiles (id) on delete set null,
  to_department_id uuid references public.departments (id) on delete set null,
  to_role text not null check (to_role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')),
  to_team_id uuid references public.teams (id) on delete set null,
  to_lead_id uuid references public.profiles (id) on delete set null,
  to_head_division text check (to_head_division is null or to_head_division in ('SALES', 'SUPPORT')),
  to_sales_sub_role text,
  successor_id uuid references public.profiles (id) on delete set null,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  remarks text check (length(remarks) <= 1000),
  effective_date date not null,
  initiated_by uuid references public.profiles (id) on delete set null,
  initiated_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,   -- who completed, cancelled or rejected it
  decided_at timestamptz,                                                -- COMPLETED: the actual transfer timestamp
  status_reason text check (length(status_reason) <= 500),
  snapshot jsonb not null default '{}'::jsonb                            -- the names at that moment (a rename or a delete later does not change the history)
);
create index if not exists employee_transfers_profile_idx on public.employee_transfers (profile_id, initiated_at desc);
create index if not exists employee_transfers_status_idx on public.employee_transfers (status, effective_date);
-- one scheduled transfer per person
create unique index if not exists employee_transfers_one_pending_key on public.employee_transfers (profile_id) where status = 'PENDING';

alter table public.employee_transfers enable row level security;
revoke all on public.employee_transfers from public, anon, authenticated;
drop policy if exists employee_transfers_select on public.employee_transfers;
create policy employee_transfers_select on public.employee_transfers for select to authenticated using (private.is_super_admin());
grant select on public.employee_transfers to authenticated;

-- Nobody edits or deletes history. Only the functions below (they raise a flag for their own transaction) may add a row or close a PENDING one.
create or replace function private.tg_employee_transfers_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'FORBIDDEN: Transfer history cannot be deleted.' using errcode = '42501';
  end if;
  if current_setting('app.employee_transfer_write', true) is distinct from 'on' then
    raise exception 'FORBIDDEN: Transfer history is written only by the transfer functions.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'PENDING' then
      raise exception 'FORBIDDEN: A finished transfer cannot be changed.' using errcode = '42501';
    end if;
    if new.profile_id is distinct from old.profile_id or new.reason is distinct from old.reason or new.effective_date is distinct from old.effective_date
       or new.to_department_id is distinct from old.to_department_id or new.to_role is distinct from old.to_role
       or new.initiated_by is distinct from old.initiated_by or new.initiated_at is distinct from old.initiated_at then
      raise exception 'FORBIDDEN: Only the outcome of a transfer can be recorded.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists employee_transfers_guard on public.employee_transfers;
create trigger employee_transfers_guard before insert or update or delete on public.employee_transfers
  for each row execute function private.tg_employee_transfers_guard();

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
create or replace function private.employee_transfer_admin()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid;
begin
  select id into v from public.profiles where id = auth.uid() and role = 'SUPER_ADMIN' and status = 'ACTIVE';
  if v is null then
    raise exception 'FORBIDDEN: Only the Managing Director (Super Admin) can transfer employees between departments.' using errcode = '42501';
  end if;
  return v;
end $$;
revoke all on function private.employee_transfer_admin() from public, anon, authenticated;

-- the CEO (Operations Head) of a department for a function (SALES / SUPPORT); with no function, the department-level owner. Null = none.
create or replace function private.transfer_ceo_for(p_department uuid, p_division text)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when p_department is null then null
              when p_division in ('SALES', 'SUPPORT') then private.operations_owner_for(p_department, p_division)
              else private.owner_of_department(p_department) end
$$;
revoke all on function private.transfer_ceo_for(uuid, text) from public, anon, authenticated;

-- the Department Head that looks after a department's function (a head with no side covers both), the one with a named side first
create or replace function private.transfer_head_for(p_department uuid, p_division text)
returns uuid language sql stable security definer set search_path = '' as $$
  select h.id from public.profiles h
   where h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE'
     and private.base_department(h.department_id) = private.base_department(p_department)
     and (p_division is null or h.head_division is null or h.head_division = p_division)
   order by (h.head_division is not null) desc, h.created_at
   limit 1
$$;
revoke all on function private.transfer_head_for(uuid, text) from public, anon, authenticated;

create or replace function private.transfer_who(p_profile uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p.id is null then null else jsonb_build_object('id', p.id, 'name', p.full_name) end from (select 1) x left join public.profiles p on p.id = p_profile
$$;
revoke all on function private.transfer_who(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The check (no writes): the summary the Super Admin confirms, the work attached to the person, and everything that blocks the move
-- ---------------------------------------------------------------------------
create or replace function private.employee_transfer_plan(
  p_profile uuid, p_role text, p_department uuid, p_team uuid, p_lead uuid, p_ceo uuid, p_successor uuid,
  p_sales_sub_role text, p_head_division text, p_effective date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
  ot public.teams;
  nt public.teams;
  v_role text := upper(btrim(coalesce(p_role, '')));
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_eff date := coalesce(p_effective, (now() at time zone 'Asia/Kolkata')::date);
  v_errors text[] := '{}';
  v_warnings text[] := '{}';
  v_blockers jsonb := '[]'::jsonb;
  v_dest uuid;
  v_dest_team uuid;
  v_from_div text;
  v_to_div text;
  v_sales text := nullif(upper(btrim(coalesce(p_sales_sub_role, ''))), '');
  v_head_div text := nullif(upper(btrim(coalesce(p_head_division, ''))), '');
  v_cur_side text;
  v_scan jsonb;
  v_tickets integer := 0;
  v_n integer;
  v_other_leads integer;
  v_members integer;
  v_team_people integer;
  v_to_lead uuid;
  v_lead_row public.profiles;
  v_succ public.profiles;
  v_from_ceo uuid;
  v_to_ceo uuid;
  v_dest_name text;
begin
  select * into t from public.profiles where id = p_profile;
  if t.id is null then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001'; end if;
  if t.role = 'SUPER_ADMIN' then
    raise exception 'FORBIDDEN: The Managing Director account cannot be transferred.' using errcode = '42501';
  end if;
  select * into ot from public.teams where id = t.team_id;
  v_from_div := case when ot.division::text in ('SALES', 'SUPPORT') then ot.division::text when t.role = 'DEPARTMENT_HEAD' then t.head_division else null end;

  if t.is_operations_head then v_errors := array_append(v_errors, 'This person is a CEO. The Managing Director removes the CEO role first; a CEO is not moved here.'::text); end if;
  if t.status <> 'ACTIVE' then v_errors := array_append(v_errors, 'Only an active employee can be transferred. Restore their access first.'::text); end if;
  if t.department_id is null then v_errors := array_append(v_errors, 'This person has no department yet.'::text); end if;

  -- the date
  if v_eff < v_today then v_errors := array_append(v_errors, 'The effective date cannot be in the past.'::text); end if;
  if v_eff > v_today + 180 then v_errors := array_append(v_errors, 'The effective date is too far ahead (at most 180 days).'::text); end if;
  if exists (select 1 from public.employee_transfers x where x.profile_id = t.id and x.status = 'PENDING') then
    v_errors := array_append(v_errors, 'This person already has a pending transfer. Cancel it first.'::text);
  end if;

  -- the destination: role, department, team
  if v_role not in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') then
    v_errors := array_append(v_errors, 'Choose Department Head, Team Lead or Team Member.'::text);
  elsif v_role = 'DEPARTMENT_HEAD' then
    v_dest := p_department;
    if p_team is not null then v_errors := array_append(v_errors, 'A Department Head belongs to no team: leave the team empty.'::text); end if;
    if p_lead is not null then v_errors := array_append(v_errors, 'A Department Head has no Team Lead.'::text); end if;
    if v_head_div is not null and v_head_div not in ('SALES', 'SUPPORT') then v_errors := array_append(v_errors, 'The side of a Department Head is Sales or Support.'::text); v_head_div := null; end if;
    if v_dest is null or not exists (select 1 from public.departments d where d.id = v_dest) then v_errors := array_append(v_errors, 'Choose the destination department.'::text); v_dest := null; end if;
  else
    if p_team is null then
      v_errors := array_append(v_errors, 'Choose the destination team.'::text);
    else
      select * into nt from public.teams where id = p_team;
      if nt.id is null or nt.is_pool then
        v_errors := array_append(v_errors, 'Choose a team of the destination department.'::text);
        nt := null;
      else
        v_dest := nt.department_id; v_dest_team := nt.id;
        if p_department is not null and private.base_department(p_department) is distinct from private.base_department(nt.department_id) then
          v_errors := array_append(v_errors, 'That team is in another department.'::text);
        end if;
      end if;
    end if;
    if v_head_div is not null then v_errors := array_append(v_errors, 'Only a Department Head has a Sales or Support side.'::text); end if;
  end if;
  if v_dest is not null and private.base_department(v_dest) is not distinct from private.base_department(t.department_id) then
    v_errors := array_append(v_errors, 'The destination is the same department. Use Change placement to move someone inside a department.'::text);
  end if;
  select d.name into v_dest_name from public.departments d where d.id = v_dest;

  v_to_div := case when nt.division::text in ('SALES', 'SUPPORT') then nt.division::text when v_role = 'DEPARTMENT_HEAD' then v_head_div else null end;

  -- the CEO relationship: the chosen CEO must be the one the destination department really has for that function
  v_from_ceo := private.transfer_ceo_for(t.department_id, v_from_div);
  v_to_ceo := case when v_dest is null then null else private.transfer_ceo_for(v_dest, v_to_div) end;
  if v_dest is not null and p_ceo is distinct from v_to_ceo then
    if v_to_ceo is null then
      v_errors := v_errors || format('%s has no CEO for this function: leave the CEO empty.', v_dest_name);
    else
      v_errors := v_errors || format('%s is not under the selected CEO. Its CEO is %s.', v_dest_name, (select full_name from public.profiles where id = v_to_ceo));
    end if;
  end if;

  -- the Team Lead the person reports to (a Team Member)
  v_to_lead := null;
  if v_role = 'TEAM_MEMBER' and nt.id is not null then
    select count(*) into v_n from public.profiles x where x.role = 'TEAM_HEAD' and x.status = 'ACTIVE' and x.team_id = nt.id;
    if p_lead is not null then
      select * into v_lead_row from public.profiles where id = p_lead;
      if v_lead_row.id is null or v_lead_row.role <> 'TEAM_HEAD' or v_lead_row.status <> 'ACTIVE' or v_lead_row.team_id is distinct from nt.id then
        v_errors := array_append(v_errors, 'Choose an active Team Lead of the destination team.'::text);
      else
        v_to_lead := v_lead_row.id;
      end if;
    elsif v_n = 1 then
      select x.id into v_to_lead from public.profiles x where x.role = 'TEAM_HEAD' and x.status = 'ACTIVE' and x.team_id = nt.id;
    elsif v_n > 1 then
      v_errors := array_append(v_errors, 'The destination team has several Team Leads: choose the one this person reports to.'::text);
    else
      v_warnings := array_append(v_warnings, 'The destination team has no Team Lead yet: the person will show as awaiting a Team Lead.'::text);
    end if;
  elsif p_lead is not null and v_role <> 'TEAM_MEMBER' then
    v_errors := array_append(v_errors, 'Only a Team Member reports to a Team Lead.'::text);
  end if;

  -- the Sales role (a Team Member of a Sales team only)
  if v_sales is not null and (v_role <> 'TEAM_MEMBER' or nt.division is distinct from 'SALES') then
    v_errors := array_append(v_errors, 'A Sales role can only be given to a Team Member of a Sales team.'::text);
  elsif v_role = 'TEAM_MEMBER' and nt.division = 'SALES' and v_sales is null and t.sales_sub_role is null then
    v_warnings := array_append(v_warnings, 'No Sales role is set (Telecaller, Business Associate, ...). Set it after the transfer.'::text);
  end if;

  -- a Department Head arriving: the one-head-per-side rule, as it will be when the placement is saved and when the side is set
  if v_role = 'DEPARTMENT_HEAD' and v_dest is not null then
    v_cur_side := case when t.role = 'DEPARTMENT_HEAD' then t.head_division else null end;
    if (private.department_head_of(v_dest, t.id, v_cur_side)).id is not null then
      v_errors := v_errors || format('%s already has a Department Head for %s. Use the same side as today only if it is free, or free it first.', v_dest_name, coalesce(initcap(v_cur_side), 'both functions'));
    elsif v_head_div is distinct from v_cur_side and (private.department_head_of(v_dest, t.id, v_head_div)).id is not null then
      v_errors := v_errors || format('%s already has a Department Head for %s.', v_dest_name, coalesce(initcap(v_head_div), 'both functions'));
    end if;
    if v_head_div is null then v_warnings := array_append(v_warnings, 'No side chosen: the Department Head will cover both Sales and Support.'::text); end if;
  end if;

  -- leadership that stays behind: never leave a department or a team without its manager
  if t.role = 'DEPARTMENT_HEAD' then
    if not exists (select 1 from public.profiles h where h.id <> t.id and h.role = 'DEPARTMENT_HEAD' and not h.is_operations_head and h.status = 'ACTIVE'
                      and private.base_department(h.department_id) = private.base_department(t.department_id)
                      and (h.head_division is null or t.head_division is null or h.head_division = t.head_division)) then
      v_errors := v_errors || format('%s would be left without a Department Head%s. Appoint another Department Head there first.',
        (select d.name from public.departments d where d.id = t.department_id), case when t.head_division is null then '' else ' for ' || initcap(t.head_division) end);
    end if;
  elsif t.role = 'TEAM_HEAD' and t.team_id is not null then
    select count(*) into v_other_leads from public.profiles x where x.role = 'TEAM_HEAD' and x.status = 'ACTIVE' and x.team_id = t.team_id and x.id <> t.id;
    select count(*) into v_members from public.profiles x where x.role = 'TEAM_MEMBER' and x.status = 'ACTIVE' and x.manager_id = t.id;
    select count(*) into v_team_people from public.profiles x where x.role = 'TEAM_MEMBER' and x.status = 'ACTIVE' and x.team_id = t.team_id;
    if v_other_leads = 0 and v_team_people > 0 then
      v_errors := v_errors || format('%s would be left without a Team Lead for its %s Team Member(s). Appoint another Team Lead there first.', ot.name, v_team_people);
    elsif v_members > 0 then
      if p_successor is null then
        v_errors := v_errors || format('Choose the Team Lead who takes over %s Team Member(s) of %s.', v_members, ot.name);
      else
        select * into v_succ from public.profiles where id = p_successor;
        if v_succ.id is null or v_succ.id = t.id or v_succ.role <> 'TEAM_HEAD' or v_succ.status <> 'ACTIVE' or v_succ.team_id is distinct from t.team_id then
          v_errors := v_errors || format('Choose another active Team Lead of %s for the Team Members.', ot.name);
        end if;
      end if;
    end if;
  elsif p_successor is not null then
    v_errors := array_append(v_errors, 'A successor Team Lead is only needed when a Team Lead leaves.'::text);
  end if;

  -- the work the person holds: customers and tickets block the move (nothing is moved for them), the rest is shown
  v_scan := private.offboarding_scan(t.id);
  select count(*) into v_tickets from public.support_tickets k where k.assignee_id = t.id and k.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED');
  if jsonb_array_length(v_scan -> 'customersOwned') > 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('kind', 'CUSTOMERS_OWNED', 'count', jsonb_array_length(v_scan -> 'customersOwned'),
      'message', 'Owns customers. A customer follows its owner, so reassign them first (their department and revenue attribution must not change silently).'));
  end if;
  if jsonb_array_length(v_scan -> 'customersAsMember') > 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('kind', 'CUSTOMERS_SUPPORT_MEMBER', 'count', jsonb_array_length(v_scan -> 'customersAsMember'),
      'message', 'Is the Support Team Member of customers in onboarding or live. Reassign them first.'));
  end if;
  if jsonb_array_length(v_scan -> 'customersAsLead') > 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('kind', 'CUSTOMERS_SUPPORT_LEAD', 'count', jsonb_array_length(v_scan -> 'customersAsLead'),
      'message', 'Is the Support Team Lead of customers in onboarding or live. Reassign them first.'));
  end if;
  if jsonb_array_length(v_scan -> 'customersAsVerifier') > 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('kind', 'CUSTOMERS_VERIFIER', 'count', jsonb_array_length(v_scan -> 'customersAsVerifier'),
      'message', 'Is the Meta verifier of unfinished onboardings. Reassign them first.'));
  end if;
  if v_tickets > 0 then
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('kind', 'OPEN_TICKETS', 'count', v_tickets, 'message', 'Has open tickets assigned. Reassign them first.'));
  end if;

  return jsonb_build_object(
    'ok', cardinality(v_errors) = 0 and jsonb_array_length(v_blockers) = 0,
    'errors', to_jsonb(v_errors), 'warnings', to_jsonb(v_warnings), 'blockers', v_blockers,
    'impact', jsonb_build_object('customersOwned', jsonb_array_length(v_scan -> 'customersOwned'), 'customersAsMember', jsonb_array_length(v_scan -> 'customersAsMember'),
      'customersAsLead', jsonb_array_length(v_scan -> 'customersAsLead'), 'customersAsVerifier', jsonb_array_length(v_scan -> 'customersAsVerifier'),
      'openTickets', v_tickets, 'openTasks', jsonb_array_length(v_scan -> 'openTasks'), 'directReports', jsonb_array_length(v_scan -> 'directReports'),
      'reportsToReview', v_scan -> 'reportsToReview', 'conversations', v_scan -> 'conversations'),
    'effectiveDate', v_eff, 'applyNow', v_eff <= v_today,
    'employee', jsonb_build_object('id', t.id, 'name', t.full_name, 'email', t.email, 'status', t.status),
    'from', jsonb_build_object('ceo', private.transfer_who(v_from_ceo), 'departmentId', t.department_id,
      'department', (select d.name from public.departments d where d.id = t.department_id), 'role', t.role, 'teamId', t.team_id, 'team', ot.name,
      'division', v_from_div, 'departmentHead', private.transfer_who(private.transfer_head_for(t.department_id, v_from_div)),
      'teamLead', private.transfer_who(private.direct_lead_of(t.id)), 'salesRole', t.sales_sub_role),
    'to', jsonb_build_object('ceo', private.transfer_who(v_to_ceo), 'departmentId', v_dest, 'department', v_dest_name, 'role', nullif(v_role, ''),
      'teamId', v_dest_team, 'team', nt.name, 'division', v_to_div, 'headDivision', v_head_div,
      'departmentHead', private.transfer_who(case when v_dest is null then null else private.transfer_head_for(v_dest, v_to_div) end),
      'teamLead', private.transfer_who(v_to_lead), 'salesRole', coalesce(v_sales, case when v_role = 'TEAM_MEMBER' and nt.division = 'SALES' then t.sales_sub_role end)));
end $$;
revoke all on function private.employee_transfer_plan(uuid, text, uuid, uuid, uuid, uuid, uuid, text, text, date) from public, anon, authenticated;

create or replace function public.employee_transfer_preview(
  p_profile uuid, p_role text, p_department uuid default null, p_team uuid default null, p_lead uuid default null, p_ceo uuid default null,
  p_successor uuid default null, p_sales_sub_role text default null, p_head_division text default null, p_effective date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.employee_transfer_admin();
  return private.employee_transfer_plan(p_profile, p_role, p_department, p_team, p_lead, p_ceo, p_successor, p_sales_sub_role, p_head_division, p_effective);
end $$;
revoke all on function public.employee_transfer_preview(uuid, text, uuid, uuid, uuid, uuid, uuid, text, text, date) from public, anon;
grant execute on function public.employee_transfer_preview(uuid, text, uuid, uuid, uuid, uuid, uuid, text, text, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The move: ONE transaction. Re-checks everything with the person's row locked, then writes the placement, the access, the history, the audit
--    entry and the notifications. Any failure rolls the whole thing back.
-- ---------------------------------------------------------------------------
create or replace function private.employee_transfer_execute(p_transfer uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.employee_transfers;
  t public.profiles;
  v_plan jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_revoked jsonb;
  v_msg text;
  v_from_head uuid;
  v_to_head uuid;
  v_lead uuid;
  v_new public.profiles;
  v_snapshot jsonb;
begin
  perform set_config('app.employee_transfer_write', 'on', true);
  select * into r from public.employee_transfers where id = p_transfer for update;
  if r.id is null or r.status <> 'PENDING' then
    raise exception 'CONFLICT: This transfer is not pending.' using errcode = 'P0001';
  end if;
  -- the person's row is locked for the whole move: two transfers of the same person run one after the other, the second sees the new placement
  select * into t from public.profiles where id = r.profile_id for update;
  if t.id is null then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001'; end if;

  -- the check, with the plan as saved (the date is checked on its own: a due transfer is applied today)
  v_plan := private.employee_transfer_plan(t.id, r.to_role, r.to_department_id, r.to_team_id, r.to_lead_id, r.to_ceo_id, r.successor_id,
                                           r.to_sales_sub_role, r.to_head_division, v_today);
  -- the PENDING row of this very transfer is not "another pending transfer"
  v_msg := array_to_string(array(select e from jsonb_array_elements_text(v_plan -> 'errors') e where e not like 'This person already has a pending transfer%'), ' ');
  if v_msg <> '' then raise exception 'CONFLICT: %', v_msg using errcode = 'P0001'; end if;
  if jsonb_array_length(v_plan -> 'blockers') > 0 then
    raise exception 'CONFLICT: %', array_to_string(array(select b ->> 'message' from jsonb_array_elements(v_plan -> 'blockers') b), ' ') using errcode = 'P0001';
  end if;

  -- 1. access to the department they leave: the extra grants for that department go (nothing else of the account changes)
  with gone as (
    delete from public.department_access a
     where a.profile_id = t.id and private.base_department(a.department_id) = private.base_department(t.department_id)
    returning a.department_id, a.division)
  select coalesce(jsonb_agg(jsonb_build_object('departmentId', g.department_id, 'division', g.division)), '[]'::jsonb) into v_revoked from gone g;

  -- 2. the placement itself, through the same checked function the Change placement screen uses (role, department, team, Team Lead, successor,
  --    team history, pending reports, notification to the person and to the new Team Lead). No customer is passed or moved: none is attached.
  perform public.staff_change_placement(t.id, r.to_role, r.to_department_id, r.to_team_id, r.to_lead_id, r.successor_id,
    case when r.to_role = 'TEAM_MEMBER' then coalesce(r.to_sales_sub_role, t.sales_sub_role) end,
    left('Transfer: ' || r.reason, 500));
  if r.to_role = 'DEPARTMENT_HEAD' and r.to_head_division is distinct from (select p.head_division from public.profiles p where p.id = t.id) then
    perform public.set_head_division(t.id, r.to_head_division);
  end if;

  select * into v_new from public.profiles where id = t.id;
  v_lead := private.direct_lead_of(t.id);
  v_from_head := private.transfer_head_for(t.department_id, case when (select x.division::text from public.teams x where x.id = t.team_id) in ('SALES', 'SUPPORT')
                                                                  then (select x.division::text from public.teams x where x.id = t.team_id) else t.head_division end);
  v_to_head := private.transfer_head_for(v_new.department_id, case when (select x.division::text from public.teams x where x.id = v_new.team_id) in ('SALES', 'SUPPORT')
                                                                    then (select x.division::text from public.teams x where x.id = v_new.team_id) else v_new.head_division end);

  -- 3. the history row: the names as they are now
  v_snapshot := jsonb_build_object(
    'from', v_plan -> 'from', 'to', v_plan -> 'to', 'accessRevoked', v_revoked,
    'impact', v_plan -> 'impact', 'warnings', v_plan -> 'warnings',
    'initiatedBy', private.transfer_who(r.initiated_by));
  update public.employee_transfers
     set status = 'COMPLETED', decided_by = coalesce(auth.uid(), r.initiated_by), decided_at = now(), snapshot = v_snapshot,
         to_lead_id = coalesce(v_lead, r.to_lead_id)
   where id = r.id;

  -- 4. the audit log
  perform private.write_audit('EMPLOYEE_TRANSFERRED', 'profile', t.id, v_new.department_id, v_new.team_id, jsonb_build_object(
    'transferId', r.id, 'from', v_plan -> 'from', 'to', v_plan -> 'to', 'reason', r.reason, 'effectiveDate', r.effective_date,
    'accessRevoked', v_revoked, 'initiatedBy', r.initiated_by));

  -- 5. the people who need to know (the placement already tells the new Team Lead of a Team Member, and a change of role announces itself)
  perform private.notify(t.id, 'EMPLOYEE_TRANSFERRED', 'You have been transferred',
    format('You now work in %s%s.', (select d.name from public.departments d where d.id = v_new.department_id),
           coalesce(' (' || (select x.name from public.teams x where x.id = v_new.team_id) || ')', '')), 'profile', t.id);
  if v_from_head is not null and v_from_head <> t.id then
    perform private.notify(v_from_head, 'EMPLOYEE_TRANSFERRED', format('%s left your department', t.full_name),
      format('%s was transferred to %s.', t.full_name, (select d.name from public.departments d where d.id = v_new.department_id)), 'profile', t.id);
  end if;
  if v_to_head is not null and v_to_head <> t.id and v_to_head is distinct from v_from_head then
    perform private.notify(v_to_head, 'EMPLOYEE_TRANSFERRED', format('%s joined your department', t.full_name),
      format('%s was transferred from %s.', t.full_name, (select d.name from public.departments d where d.id = t.department_id)), 'profile', t.id);
  end if;
  return jsonb_build_object('id', r.id, 'status', 'COMPLETED', 'profileId', t.id, 'departmentId', v_new.department_id, 'teamId', v_new.team_id, 'role', v_new.role);
end $$;
revoke all on function private.employee_transfer_execute(uuid) from public, anon, authenticated;

create or replace function public.employee_transfer_create(
  p_profile uuid, p_role text, p_department uuid default null, p_team uuid default null, p_lead uuid default null, p_ceo uuid default null,
  p_successor uuid default null, p_sales_sub_role text default null, p_head_division text default null, p_effective date default null,
  p_reason text default null, p_remarks text default null, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
  t public.profiles;
  v_plan jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_remarks text := left(nullif(btrim(coalesce(p_remarks, '')), ''), 1000);
  v_eff date := coalesce(p_effective, (now() at time zone 'Asia/Kolkata')::date);
  v_id uuid;
  v_to_dept uuid;
  v_to_team uuid;
  v_msg text;
begin
  me := private.employee_transfer_admin();
  if p_confirm is not true then
    raise exception 'VALIDATION_ERROR: Confirm the transfer after checking the summary.' using errcode = 'P0001';
  end if;
  if length(v_reason) < 3 then
    raise exception 'VALIDATION_ERROR: Give the reason for the transfer.' using errcode = 'P0001';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_ERROR: The reason is too long (500 characters).' using errcode = 'P0001';
  end if;
  perform set_config('app.employee_transfer_write', 'on', true);
  -- serialise by person: a second transfer waits here and then sees the first one's result
  select * into t from public.profiles where id = p_profile for update;
  if t.id is null then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001'; end if;

  v_plan := private.employee_transfer_plan(p_profile, p_role, p_department, p_team, p_lead, p_ceo, p_successor, p_sales_sub_role, p_head_division, v_eff);
  if jsonb_array_length(v_plan -> 'errors') > 0 then
    v_msg := array_to_string(array(select e from jsonb_array_elements_text(v_plan -> 'errors') e), ' ');
    raise exception 'VALIDATION_ERROR: %', v_msg using errcode = 'P0001';
  end if;
  if jsonb_array_length(v_plan -> 'blockers') > 0 then
    v_msg := array_to_string(array(select b ->> 'message' from jsonb_array_elements(v_plan -> 'blockers') b), ' ');
    raise exception 'CONFLICT: This employee cannot be transferred yet. %', v_msg using errcode = 'P0001';
  end if;

  v_to_dept := (v_plan -> 'to' ->> 'departmentId')::uuid;
  v_to_team := (v_plan -> 'to' ->> 'teamId')::uuid;
  insert into public.employee_transfers (
    profile_id, employee_name, employee_email, status,
    from_ceo_id, from_department_id, from_role, from_team_id, from_lead_id, from_head_division, from_sales_sub_role,
    to_ceo_id, to_department_id, to_role, to_team_id, to_lead_id, to_head_division, to_sales_sub_role, successor_id,
    reason, remarks, effective_date, initiated_by, snapshot)
  values (
    t.id, t.full_name, t.email, 'PENDING',
    (v_plan -> 'from' -> 'ceo' ->> 'id')::uuid, t.department_id, t.role::text, t.team_id, private.direct_lead_of(t.id), t.head_division, t.sales_sub_role,
    (v_plan -> 'to' -> 'ceo' ->> 'id')::uuid, v_to_dept, upper(btrim(p_role)), v_to_team, (v_plan -> 'to' -> 'teamLead' ->> 'id')::uuid,
    nullif(upper(btrim(coalesce(p_head_division, ''))), ''), nullif(upper(btrim(coalesce(p_sales_sub_role, ''))), ''), p_successor,
    v_reason, v_remarks, v_eff, me, jsonb_build_object('from', v_plan -> 'from', 'to', v_plan -> 'to', 'impact', v_plan -> 'impact'))
  returning id into v_id;

  if v_eff <= (now() at time zone 'Asia/Kolkata')::date then
    return private.employee_transfer_execute(v_id);
  end if;
  perform private.write_audit('EMPLOYEE_TRANSFER_SCHEDULED', 'profile', t.id, t.department_id, t.team_id,
    jsonb_build_object('transferId', v_id, 'effectiveDate', v_eff, 'to', v_plan -> 'to', 'reason', v_reason));
  return jsonb_build_object('id', v_id, 'status', 'PENDING', 'profileId', t.id, 'effectiveDate', v_eff);
end $$;
revoke all on function public.employee_transfer_create(uuid, text, uuid, uuid, uuid, uuid, uuid, text, text, date, text, text, boolean) from public, anon;
grant execute on function public.employee_transfer_create(uuid, text, uuid, uuid, uuid, uuid, uuid, text, text, date, text, text, boolean) to authenticated;

create or replace function public.employee_transfer_cancel(p_transfer uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
  r public.employee_transfers;
begin
  me := private.employee_transfer_admin();
  perform set_config('app.employee_transfer_write', 'on', true);
  select * into r from public.employee_transfers where id = p_transfer for update;
  if r.id is null then raise exception 'NOT_FOUND: Transfer not found.' using errcode = 'P0001'; end if;
  if r.status <> 'PENDING' then raise exception 'CONFLICT: Only a pending transfer can be cancelled.' using errcode = 'P0001'; end if;
  update public.employee_transfers set status = 'CANCELLED', decided_by = me, decided_at = now(), status_reason = left(nullif(btrim(coalesce(p_note, '')), ''), 500) where id = r.id;
  perform private.write_audit('EMPLOYEE_TRANSFER_CANCELLED', 'profile', r.profile_id, r.from_department_id, r.from_team_id, jsonb_build_object('transferId', r.id));
  return jsonb_build_object('id', r.id, 'status', 'CANCELLED');
end $$;
revoke all on function public.employee_transfer_cancel(uuid, text) from public, anon;
grant execute on function public.employee_transfer_cancel(uuid, text) to authenticated;

-- the daily job: the transfers whose date has come. They run as the Super Admin who scheduled them (still active and still Super Admin), each in
-- its own sub-transaction: one that no longer passes the check is REJECTED with the reason and the others go on.
create or replace function public.employee_transfer_apply_due()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_done integer := 0;
  v_rejected integer := 0;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('app.employee_transfer_write', 'on', true);
  for r in select id, initiated_by, profile_id, from_department_id, from_team_id from public.employee_transfers
            where status = 'PENDING' and effective_date <= v_today order by effective_date, initiated_at loop
    begin
      if not exists (select 1 from public.profiles p where p.id = r.initiated_by and p.role = 'SUPER_ADMIN' and p.status = 'ACTIVE') then
        raise exception 'FORBIDDEN: The Super Admin who scheduled this transfer is no longer active.';
      end if;
      perform set_config('request.jwt.claims', json_build_object('sub', r.initiated_by, 'role', 'authenticated')::text, true);
      perform private.employee_transfer_execute(r.id);
      v_done := v_done + 1;
    exception when others then
      perform set_config('app.employee_transfer_write', 'on', true);
      update public.employee_transfers set status = 'REJECTED', decided_at = now(), status_reason = left(regexp_replace(sqlerrm, '^[A-Z_]+: ', ''), 500) where id = r.id;
      v_rejected := v_rejected + 1;
      -- the audit entry is written as the Super Admin who scheduled it; they are told as the service (a person is never notified of their own action)
      perform set_config('request.jwt.claims', json_build_object('sub', r.initiated_by, 'role', 'authenticated')::text, true);
      perform private.write_audit('EMPLOYEE_TRANSFER_REJECTED', 'profile', r.profile_id, r.from_department_id, r.from_team_id,
        jsonb_build_object('transferId', r.id, 'reason', left(regexp_replace(sqlerrm, '^[A-Z_]+: ', ''), 500)));
      perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
      if r.initiated_by is not null then
        perform private.notify(r.initiated_by, 'EMPLOYEE_TRANSFER_REJECTED', 'A scheduled transfer could not be applied',
          left(regexp_replace(sqlerrm, '^[A-Z_]+: ', ''), 300), 'profile', r.profile_id);
      end if;
    end;
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  end loop;
  return jsonb_build_object('completed', v_done, 'rejected', v_rejected);
end $$;
revoke all on function public.employee_transfer_apply_due() from public, anon, authenticated;
grant execute on function public.employee_transfer_apply_due() to service_role;

-- ---------------------------------------------------------------------------
-- 5. What the screen reads (Super Admin only)
-- ---------------------------------------------------------------------------
-- the work attached to a person, for the impact summary
create or replace function public.employee_transfer_impact(p_profile uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
  v_scan jsonb;
  v_tickets integer;
begin
  perform private.employee_transfer_admin();
  select * into t from public.profiles where id = p_profile;
  if t.id is null or t.role = 'SUPER_ADMIN' then raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001'; end if;
  v_scan := private.offboarding_scan(t.id);
  select count(*) into v_tickets from public.support_tickets k where k.assignee_id = t.id and k.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED');
  return jsonb_build_object('employee', jsonb_build_object('id', t.id, 'name', t.full_name, 'role', t.role, 'status', t.status),
    'customersOwned', jsonb_array_length(v_scan -> 'customersOwned'), 'customersAsMember', jsonb_array_length(v_scan -> 'customersAsMember'),
    'customersAsLead', jsonb_array_length(v_scan -> 'customersAsLead'), 'customersAsVerifier', jsonb_array_length(v_scan -> 'customersAsVerifier'),
    'openTickets', v_tickets, 'openTasks', jsonb_array_length(v_scan -> 'openTasks'), 'directReports', jsonb_array_length(v_scan -> 'directReports'),
    'reportsToReview', v_scan -> 'reportsToReview', 'conversations', v_scan -> 'conversations',
    'blocksTransfer', jsonb_array_length(v_scan -> 'customersOwned') + jsonb_array_length(v_scan -> 'customersAsMember') + jsonb_array_length(v_scan -> 'customersAsLead')
                      + jsonb_array_length(v_scan -> 'customersAsVerifier') + v_tickets > 0);
end $$;
revoke all on function public.employee_transfer_impact(uuid) from public, anon;
grant execute on function public.employee_transfer_impact(uuid) to authenticated;

-- every department with its CEO per function, its teams and their Team Leads: what the transfer form filters by CEO
create or replace function public.employee_transfer_destinations()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.employee_transfer_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name,
      'ceoSales', private.transfer_who(private.transfer_ceo_for(d.id, 'SALES')),
      'ceoSupport', private.transfer_who(private.transfer_ceo_for(d.id, 'SUPPORT')),
      'ceo', private.transfer_who(private.transfer_ceo_for(d.id, null)),
      'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'division', t.division,
                  'ceo', private.transfer_who(private.transfer_ceo_for(d.id, case when t.division::text in ('SALES', 'SUPPORT') then t.division::text end)),
                  'leads', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.full_name) order by l.full_name), '[]'::jsonb)
                              from public.profiles l where l.role = 'TEAM_HEAD' and l.status = 'ACTIVE' and l.team_id = t.id)) order by t.name), '[]'::jsonb)
                  from public.teams t where t.department_id = d.id and not t.is_pool)
    ) order by d.name), '[]'::jsonb) into v
  from public.departments d where d.facet_of is null;
  return jsonb_build_object('departments', v);
end $$;
revoke all on function public.employee_transfer_destinations() from public, anon;
grant execute on function public.employee_transfer_destinations() to authenticated;

create or replace function public.employee_transfer_employees(
  p_search text default null, p_ceo uuid default null, p_department uuid default null, p_role text default null, p_team uuid default null,
  p_status text default null, p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_total integer;
  v_items jsonb;
begin
  perform private.employee_transfer_admin();
  -- the CEO of every department and function is looked up once per department (dmap), not once per person
  with dmap as (
    select d.id as dept, x.div, private.transfer_ceo_for(d.id, case when x.div = 'ANY' then null else x.div end) as ceo
      from public.departments d cross join (values ('SALES'), ('SUPPORT'), ('ANY')) x(div)),
  matched as (
    select p.id, row_number() over (order by p.full_name, p.id) as ord
      from public.profiles p
      left join public.teams t on t.id = p.team_id
      left join dmap m on m.dept = p.department_id
           and m.div = coalesce(case when t.division::text in ('SALES', 'SUPPORT') then t.division::text when p.role = 'DEPARTMENT_HEAD' then p.head_division end, 'ANY')
     where p.role <> 'SUPER_ADMIN' and p.department_id is not null
       and (p_department is null or private.base_department(p.department_id) = private.base_department(p_department))
       and (p_role is null or p.role::text = upper(p_role))
       and (p_team is null or p.team_id = p_team)
       and (p_status is null or p.status::text = upper(p_status))
       and (p_ceo is null or m.ceo = p_ceo)
       and (v_q is null or p.full_name ilike '%' || v_q || '%' or p.email ilike '%' || v_q || '%' or left(p.id::text, 8) ilike v_q || '%'))
  select (select count(*) from matched),
         coalesce((select jsonb_agg(jsonb_build_object(
            'id', p.id, 'employeeId', upper(left(p.id::text, 8)), 'name', p.full_name, 'email', p.email, 'role', p.role, 'status', p.status,
            'isCeo', p.is_operations_head, 'departmentId', p.department_id, 'department', d.name, 'teamId', p.team_id, 'team', t.name,
            'division', case when t.division::text in ('SALES', 'SUPPORT') then t.division::text when p.role = 'DEPARTMENT_HEAD' then p.head_division end,
            'ceo', private.transfer_who(m.ceo),
            'departmentHead', private.transfer_who(private.transfer_head_for(p.department_id,
                  case when t.division::text in ('SALES', 'SUPPORT') then t.division::text when p.role = 'DEPARTMENT_HEAD' then p.head_division end)),
            'teamLead', private.transfer_who(private.direct_lead_of(p.id)),
            'canTransfer', p.status = 'ACTIVE' and not p.is_operations_head,
            'pendingTransfer', exists (select 1 from public.employee_transfers x where x.profile_id = p.id and x.status = 'PENDING')) order by r.ord)
           from matched r
           join public.profiles p on p.id = r.id
           join public.departments d on d.id = p.department_id
           left join public.teams t on t.id = p.team_id
           left join dmap m on m.dept = p.department_id
                and m.div = coalesce(case when t.division::text in ('SALES', 'SUPPORT') then t.division::text when p.role = 'DEPARTMENT_HEAD' then p.head_division end, 'ANY')
          where r.ord > (v_page - 1) * v_size and r.ord <= v_page * v_size), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.employee_transfer_employees(text, uuid, uuid, text, uuid, text, integer, integer) from public, anon;
grant execute on function public.employee_transfer_employees(text, uuid, uuid, text, uuid, text, integer, integer) to authenticated;

create or replace function public.employee_transfer_history(
  p_profile uuid default null, p_search text default null, p_ceo uuid default null, p_department uuid default null, p_status text default null,
  p_page integer default 1, p_page_size integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_total integer;
  v_items jsonb;
begin
  perform private.employee_transfer_admin();
  select count(*) into v_total from public.employee_transfers x
   where (p_profile is null or x.profile_id = p_profile)
     and (p_status is null or x.status = upper(p_status))
     and (p_ceo is null or x.from_ceo_id = p_ceo or x.to_ceo_id = p_ceo)
     and (p_department is null or x.from_department_id = p_department or x.to_department_id = p_department)
     and (v_q is null or x.employee_name ilike '%' || v_q || '%' or x.employee_email ilike '%' || v_q || '%' or x.reason ilike '%' || v_q || '%');
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'profileId', x.profile_id, 'employeeName', x.employee_name, 'employeeEmail', x.employee_email, 'status', x.status,
      'fromCeo', x.snapshot -> 'from' -> 'ceo', 'toCeo', x.snapshot -> 'to' -> 'ceo',
      'fromDepartment', coalesce(x.snapshot -> 'from' ->> 'department', (select d.name from public.departments d where d.id = x.from_department_id)),
      'toDepartment', coalesce(x.snapshot -> 'to' ->> 'department', (select d.name from public.departments d where d.id = x.to_department_id)),
      'fromRole', x.from_role, 'toRole', x.to_role,
      'fromTeam', x.snapshot -> 'from' ->> 'team', 'toTeam', x.snapshot -> 'to' ->> 'team',
      'fromTeamLead', x.snapshot -> 'from' -> 'teamLead', 'toTeamLead', x.snapshot -> 'to' -> 'teamLead',
      'reason', x.reason, 'remarks', x.remarks, 'effectiveDate', x.effective_date,
      'initiatedBy', private.transfer_who(x.initiated_by), 'initiatedAt', x.initiated_at,
      'decidedBy', private.transfer_who(x.decided_by), 'decidedAt', x.decided_at, 'statusReason', x.status_reason,
      'accessRevoked', x.snapshot -> 'accessRevoked') order by x.initiated_at desc), '[]'::jsonb) into v_items
  from (select * from public.employee_transfers y
         where (p_profile is null or y.profile_id = p_profile)
           and (p_status is null or y.status = upper(p_status))
           and (p_ceo is null or y.from_ceo_id = p_ceo or y.to_ceo_id = p_ceo)
           and (p_department is null or y.from_department_id = p_department or y.to_department_id = p_department)
           and (v_q is null or y.employee_name ilike '%' || v_q || '%' or y.employee_email ilike '%' || v_q || '%' or y.reason ilike '%' || v_q || '%')
         order by y.initiated_at desc offset (v_page - 1) * v_size limit v_size) x;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.employee_transfer_history(uuid, text, uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.employee_transfer_history(uuid, text, uuid, uuid, text, integer, integer) to authenticated;

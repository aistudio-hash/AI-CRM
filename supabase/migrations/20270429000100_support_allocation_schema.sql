-- =============================================================================
-- Support allocation, step 1 of 4: the Sales-to-Support mapping, the optional shared workforce and the per-customer assignment (no behaviour change)
-- =============================================================================
-- WHY: today a customer has ONE department_id / team_id (it mirrors the Sales owner's placement, private.tg_customers_before_write) and every Support step
--   (the consultant notice, the Department Head hand-over, passing to a Team Lead, assigning a Team Member, the Support desk, tickets, chat) compares that
--   one department with the signed-in person's own department. There is nowhere to say "the customers of Sales department X are served by Support department Y"
--   (which may belong to another CEO), and nothing records which Support department / team / person a customer was given.
--
-- TWO INDEPENDENT RELATIONSHIPS (the second is new; the first is untouched):
--   A. Organisational ownership: which Operations Head (CEO) covers a department, who heads it, who reports to whom. Unchanged
--      (operations_head_departments, department_function_owner, department_access, profiles.manager_id).
--   B. Sales-to-Support SERVICE mapping: which Support department serves a Sales department's NEW customers. Added here. A mapping never changes ownership,
--      reporting, a facet or an existing customer.
--
-- WHAT THIS MIGRATION ADDS (additive only; no table is read by any existing function, so nothing changes for anybody):
--   1. department_support_mapping        append-only versions: Sales department -> Support department (or "no mapping") from a date. The row in force at a
--                                         time is the one with the latest effective_from not after that time. Only a change that has not started yet can be cancelled.
--   2. support_department_teams          OPTIONAL shared workforce: an existing Support team linked to a Support department (a team may serve several).
--   3. customer_support_assignments      one CURRENT row per customer: the Sales snapshot next to the Support department, team, lead and member (RM).
--   4. customer_support_assignment_history  append-only history of every change of that row.
--   5. set_support_mapping(...) and set_support_department_team(...): Super Admin only, audited. The mapping is entered by hand in the Super Admin dashboard.
--
-- WHAT IT DOES NOT DO: no seed row, no backfill, no routing, no policy, no existing function reads these tables, no change to departments
--   (facet_of, facet_division and departments_facet_unique are untouched), customers, tickets, onboarding, teams, profiles or revenue.
-- A Sales department with no mapping keeps today's behaviour (served by its own department), so production is correct before anything is mapped.
-- Access: row level security is on and nobody (anon, authenticated) holds a table grant; the two functions check the caller.
-- Safe to run twice. Needs 20270127000100_international_reseller_departments.sql (private.team_unified).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Sales department -> Support department, versioned (append-only)
-- ---------------------------------------------------------------------------
create table if not exists public.department_support_mapping (
  id uuid primary key default gen_random_uuid(),
  sales_department_id uuid not null references public.departments (id) on delete restrict,
  -- NULL = "no mapping from this date": the Sales department is served by its own department again
  support_department_id uuid references public.departments (id) on delete restrict,
  version integer not null check (version >= 1),
  -- compared with customer_onboarding.accounts_confirmed_at: confirmed before this = the earlier row, on or after = this one
  effective_from timestamptz not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (sales_department_id, version),
  unique (sales_department_id, effective_from)
);
-- the lookup the routing will use: the latest row of one Sales department not after a time (an index range scan, no per-row function)
create index if not exists department_support_mapping_lookup_idx on public.department_support_mapping (sales_department_id, effective_from desc);
create index if not exists department_support_mapping_support_idx on public.department_support_mapping (support_department_id) where support_department_id is not null;

-- history: no edit; a row can be removed only while it has not started (a cancelled future change), never once it could have been used
create or replace function private.tg_support_mapping_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'VALIDATION_ERROR: A Sales-to-Support mapping cannot be edited. Add a new one instead.' using errcode = 'P0001';
  end if;
  if old.effective_from <= now() then
    raise exception 'VALIDATION_ERROR: A mapping that has started is history and cannot be removed.' using errcode = 'P0001';
  end if;
  return old;
end $$;
revoke all on function private.tg_support_mapping_guard() from public, anon, authenticated;
drop trigger if exists department_support_mapping_guard on public.department_support_mapping;
create trigger department_support_mapping_guard before update or delete on public.department_support_mapping
  for each row execute function private.tg_support_mapping_guard();

-- ---------------------------------------------------------------------------
-- 2. Optional shared workforce: an existing Support team linked to a Support department
-- ---------------------------------------------------------------------------
create table if not exists public.support_department_teams (
  id uuid primary key default gen_random_uuid(),
  support_department_id uuid not null references public.departments (id) on delete restrict,
  team_id uuid not null references public.teams (id) on delete restrict,
  linked_at timestamptz not null default now(),
  linked_by uuid references public.profiles (id) on delete set null,
  unlinked_at timestamptz
);
create unique index if not exists support_department_teams_current_key on public.support_department_teams (support_department_id, team_id) where unlinked_at is null;
create index if not exists support_department_teams_team_idx on public.support_department_teams (team_id) where unlinked_at is null;

-- Support teams only (division SUPPORT, or a unified Sales & Support department's team); a link is closed, never edited or deleted
create or replace function private.tg_support_department_teams_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'VALIDATION_ERROR: A workforce link is history and cannot be deleted. Unlink it instead.' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.teams t where t.id = new.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))) then
      raise exception 'VALIDATION_ERROR: Choose a Support team.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if (new.id, new.support_department_id, new.team_id, new.linked_at, new.linked_by) is distinct from (old.id, old.support_department_id, old.team_id, old.linked_at, old.linked_by)
     or old.unlinked_at is not null then
    raise exception 'VALIDATION_ERROR: A workforce link cannot be edited. Unlink it and link again.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_support_department_teams_guard() from public, anon, authenticated;
drop trigger if exists support_department_teams_guard on public.support_department_teams;
create trigger support_department_teams_guard before insert or update or delete on public.support_department_teams
  for each row execute function private.tg_support_department_teams_guard();

-- ---------------------------------------------------------------------------
-- 3. The current Support assignment of a customer (separate from the Sales ownership on customers)
-- ---------------------------------------------------------------------------
create table if not exists public.customer_support_assignments (
  customer_id uuid primary key references public.customers (id) on delete cascade,
  -- the Sales side as it was when the Support side was assigned (a record, never read back into customers)
  sales_owner_id uuid references public.profiles (id) on delete set null,
  sales_department_id uuid references public.departments (id) on delete set null,
  sales_team_id uuid references public.teams (id) on delete set null,
  -- the Support side
  support_department_id uuid references public.departments (id) on delete set null,
  support_team_id uuid references public.teams (id) on delete set null,
  support_lead_id uuid references public.profiles (id) on delete set null,
  support_member_id uuid references public.profiles (id) on delete set null,     -- the Relationship Manager
  -- how it was decided: the mapping row in force, or NULL for an assignment recorded from what already existed / served by its own department
  mapping_id uuid references public.department_support_mapping (id) on delete restrict,
  assignment_type text not null check (assignment_type in ('BACKFILL', 'ROUTED', 'MANUAL')),
  confirmed_at timestamptz,                      -- the Accounts confirmation (customer_onboarding.accounts_confirmed_at) the routing used
  assigned_at timestamptz not null default now(),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ENDED')),
  updated_at timestamptz not null default now()
);
create index if not exists csa_support_team_idx on public.customer_support_assignments (support_team_id, status);
create index if not exists csa_support_member_idx on public.customer_support_assignments (support_member_id) where support_member_id is not null;
create index if not exists csa_support_lead_idx on public.customer_support_assignments (support_lead_id) where support_lead_id is not null;
create index if not exists csa_support_department_idx on public.customer_support_assignments (support_department_id, status);
create index if not exists csa_sales_department_idx on public.customer_support_assignments (sales_department_id);
drop trigger if exists customer_support_assignments_set_updated_at on public.customer_support_assignments;
create trigger customer_support_assignments_set_updated_at before update on public.customer_support_assignments
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. Every change of a customer's Support assignment (append-only)
-- ---------------------------------------------------------------------------
create table if not exists public.customer_support_assignment_history (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  previous_department_id uuid references public.departments (id) on delete set null,
  new_department_id uuid references public.departments (id) on delete set null,
  previous_team_id uuid references public.teams (id) on delete set null,
  new_team_id uuid references public.teams (id) on delete set null,
  previous_lead_id uuid references public.profiles (id) on delete set null,
  new_lead_id uuid references public.profiles (id) on delete set null,
  previous_member_id uuid references public.profiles (id) on delete set null,
  new_member_id uuid references public.profiles (id) on delete set null,
  mapping_id uuid references public.department_support_mapping (id) on delete restrict,
  source text not null check (source in ('BACKFILL', 'ROUTED', 'HANDOVER', 'MANUAL')),
  reason text check (reason is null or char_length(reason) <= 1000),
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists csa_history_customer_idx on public.customer_support_assignment_history (customer_id, changed_at desc);

create or replace function private.tg_support_assignment_history_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'VALIDATION_ERROR: The Support assignment history cannot be edited.' using errcode = 'P0001';
end $$;
revoke all on function private.tg_support_assignment_history_guard() from public, anon, authenticated;
drop trigger if exists csa_history_guard on public.customer_support_assignment_history;
create trigger csa_history_guard before update on public.customer_support_assignment_history
  for each row execute function private.tg_support_assignment_history_guard();

-- ---------------------------------------------------------------------------
-- 5. Access: RLS on, no table grant for anybody
-- ---------------------------------------------------------------------------
alter table public.department_support_mapping enable row level security;
alter table public.support_department_teams enable row level security;
alter table public.customer_support_assignments enable row level security;
alter table public.customer_support_assignment_history enable row level security;
revoke all on table public.department_support_mapping, public.support_department_teams,
  public.customer_support_assignments, public.customer_support_assignment_history from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Super Admin: map a Sales department to a Support department (entered by hand in the dashboard)
-- ---------------------------------------------------------------------------
-- p_support NULL = "no mapping from then on". p_from NULL = now. A date in the past is refused: a mapping only ever affects customers whose payment Accounts
-- confirms from then on, never an existing customer. A change that has not started yet is replaced by a new one. Writes no customer, team or person.
create or replace function public.set_support_mapping(p_sales uuid, p_support uuid, p_reason text, p_from timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_from timestamptz := coalesce(p_from, now());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_latest public.department_support_mapping;
  v_new public.department_support_mapping;
  v_cancelled integer := 0;
begin
  perform private.require_super_admin();
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'VALIDATION_ERROR: Give a reason (3 to 1000 characters).' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.departments d where d.id = p_sales) then
    raise exception 'NOT_FOUND: Sales department not found.' using errcode = 'P0001';
  end if;
  if p_support is not null and not exists (select 1 from public.departments d where d.id = p_support) then
    raise exception 'NOT_FOUND: Support department not found.' using errcode = 'P0001';
  end if;
  if v_from < now() - interval '1 minute' then
    raise exception 'VALIDATION_ERROR: The start date cannot be in the past. A mapping only applies to customers confirmed from then on.' using errcode = 'P0001';
  end if;
  -- one change at a time per Sales department (another department is never blocked)
  perform pg_advisory_xact_lock(hashtextextended('support_mapping:' || p_sales::text, 0));

  -- a change that has not started yet is replaced
  with gone as (delete from public.department_support_mapping where sales_department_id = p_sales and effective_from > now() returning 1)
  select count(*) into v_cancelled from gone;

  select * into v_latest from public.department_support_mapping where sales_department_id = p_sales order by effective_from desc limit 1;
  if v_latest.id is not null and v_latest.support_department_id is not distinct from p_support then
    return jsonb_build_object('unchanged', true, 'mapping_id', v_latest.id, 'sales_department_id', p_sales, 'support_department_id', p_support, 'cancelled_pending', v_cancelled);
  end if;
  if v_latest.id is null and p_support is null then
    return jsonb_build_object('unchanged', true, 'mapping_id', null, 'sales_department_id', p_sales, 'support_department_id', null, 'cancelled_pending', v_cancelled);
  end if;
  if v_latest.id is not null and v_from <= v_latest.effective_from then
    raise exception 'VALIDATION_ERROR: The start must be later than the current mapping''s start.' using errcode = 'P0001';
  end if;

  insert into public.department_support_mapping (sales_department_id, support_department_id, version, effective_from, reason, created_by)
  values (p_sales, p_support, coalesce(v_latest.version, 0) + 1, v_from, v_reason, auth.uid())
  returning * into v_new;

  perform private.write_audit('SUPPORT_MAPPING_SET', 'department', p_sales, p_sales, null,
    jsonb_build_object('mapping_id', v_new.id, 'version', v_new.version, 'support_department_id', p_support,
                       'previous_support_department_id', v_latest.support_department_id, 'effective_from', v_from, 'reason', v_reason, 'cancelled_pending', v_cancelled));
  return jsonb_build_object('unchanged', false, 'mapping_id', v_new.id, 'version', v_new.version, 'sales_department_id', p_sales,
                            'support_department_id', p_support, 'effective_from', v_from, 'cancelled_pending', v_cancelled);
end $$;
revoke all on function public.set_support_mapping(uuid, uuid, text, timestamptz) from public, anon;
grant execute on function public.set_support_mapping(uuid, uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Super Admin: link or unlink an existing Support team to a Support department (the optional shared workforce)
-- ---------------------------------------------------------------------------
-- Nobody changes department, team, manager or account: only a link row is written.
create or replace function public.set_support_department_team(p_support uuid, p_team uuid, p_linked boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_row public.support_department_teams;
begin
  perform private.require_super_admin();
  if p_linked is null then
    raise exception 'VALIDATION_ERROR: Say whether to link or unlink.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.departments d where d.id = p_support) then
    raise exception 'NOT_FOUND: Support department not found.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.teams t where t.id = p_team) then
    raise exception 'NOT_FOUND: Team not found.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support_dept_team:' || p_support::text || ':' || p_team::text, 0));
  select * into v_row from public.support_department_teams where support_department_id = p_support and team_id = p_team and unlinked_at is null;
  if p_linked then
    if v_row.id is not null then
      return jsonb_build_object('unchanged', true, 'linked', true, 'support_department_id', p_support, 'team_id', p_team);
    end if;
    insert into public.support_department_teams (support_department_id, team_id, linked_by) values (p_support, p_team, auth.uid()) returning * into v_row;
  else
    if v_row.id is null then
      return jsonb_build_object('unchanged', true, 'linked', false, 'support_department_id', p_support, 'team_id', p_team);
    end if;
    update public.support_department_teams set unlinked_at = now() where id = v_row.id;
  end if;
  perform private.write_audit(case when p_linked then 'SUPPORT_TEAM_LINKED' else 'SUPPORT_TEAM_UNLINKED' end, 'department', p_support, p_support, p_team,
    jsonb_build_object('team_id', p_team));
  return jsonb_build_object('unchanged', false, 'linked', p_linked, 'support_department_id', p_support, 'team_id', p_team);
end $$;
revoke all on function public.set_support_department_team(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_support_department_team(uuid, uuid, boolean) to authenticated;

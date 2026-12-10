-- =============================================================================
-- Support allocation, step 1 of 4: the tables (schema only, no behaviour change)
-- =============================================================================
-- WHY: today a customer has ONE department_id / team_id (it mirrors the Sales owner's placement, private.tg_customers_before_write) and every Support
--   step (the consultant notice, the Department Head hand-over, passing to a Team Lead, assigning a Team Member, the Support desk, tickets, chat)
--   compares that one department with the signed-in person's own department. A business unit therefore cannot choose "Common Support" or "Dedicated
--   Support" for its NEW customers, and nothing records which Support team a customer was given. The agreed model (Option 1): existing customers stay
--   where they are; only customers whose payment Accounts confirms ON OR AFTER a unit's effective date follow the unit's current Support setting.
--
-- WHAT THIS MIGRATION ADDS (additive only; nothing reads these tables yet, so nothing changes for anybody):
--   1. support_unit_config          one row per business unit (the Sales department) per VERSION: mode COMMON or DEDICATED, effective_from, active flag, a reason.
--                                   A change is a new version; the previous one is closed with superseded_at. Rows are never edited or deleted (the history).
--   2. support_unit_config_teams    the EXISTING Support teams a version uses: the Common Support group (COMMON) or the dedicated team(s) (DEDICATED).
--                                   A team is referenced by id, so a Dedicated team may sit in any department; no new "Central Support" department.
--   3. customer_support_assignments one CURRENT row per customer: the Sales snapshot (owner, department, team) next to the Support team, lead and member (RM).
--                                   The columns of customers are not reused: Sales ownership stays exactly where it is.
--   4. customer_support_assignment_history  append-only: previous and new team / lead / member, who, when, why, from where.
--
-- WHAT IT DOES NOT DO: no backfill, no routing, no policy, no function that reads these tables, no change to departments (departments.facet_of,
--   facet_division and departments_facet_unique are untouched), customers, tickets, onboarding or revenue. Those are the next steps, each its own migration.
-- Access: row level security is on and nobody (anon, authenticated) gets a table grant; the next steps add SECURITY DEFINER functions.
-- Safe to run twice. Needs 20270127000100_international_reseller_departments.sql (private.team_unified).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Per business unit, per version: which Support model its new customers get
-- ---------------------------------------------------------------------------
create table if not exists public.support_unit_config (
  id uuid primary key default gen_random_uuid(),
  unit_department_id uuid not null references public.departments (id) on delete restrict,
  version integer not null check (version >= 1),
  mode text not null check (mode in ('COMMON', 'DEDICATED')),
  -- compared with customer_onboarding.accounts_confirmed_at: confirmed before this = the earlier setting, on or after = this one
  effective_from timestamptz not null,
  is_active boolean not null default true,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  unique (unit_department_id, version)
);
-- one current version per unit: a change to one unit can never reach another unit's rows
create unique index if not exists support_unit_config_current_key on public.support_unit_config (unit_department_id) where superseded_at is null;
create index if not exists support_unit_config_effective_idx on public.support_unit_config (unit_department_id, effective_from desc);

-- ---------------------------------------------------------------------------
-- 2. The existing Support teams a version uses
-- ---------------------------------------------------------------------------
create table if not exists public.support_unit_config_teams (
  config_id uuid not null references public.support_unit_config (id) on delete restrict,
  team_id uuid not null references public.teams (id) on delete restrict,
  added_at timestamptz not null default now(),
  primary key (config_id, team_id)
);
create index if not exists support_unit_config_teams_team_idx on public.support_unit_config_teams (team_id);

-- a configuration is history: only closing a version (superseded_at) is allowed, nothing else is edited and nothing is deleted
create or replace function private.tg_support_unit_config_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'VALIDATION_ERROR: A Support configuration is history and cannot be deleted. Add a new version instead.' using errcode = 'P0001';
  end if;
  if (new.id, new.unit_department_id, new.version, new.mode, new.effective_from, new.is_active, new.reason, new.created_by, new.created_at)
     is distinct from (old.id, old.unit_department_id, old.version, old.mode, old.effective_from, old.is_active, old.reason, old.created_by, old.created_at) then
    raise exception 'VALIDATION_ERROR: A Support configuration cannot be edited. Add a new version instead.' using errcode = 'P0001';
  end if;
  if old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at then
    raise exception 'VALIDATION_ERROR: This Support configuration is already closed.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_support_unit_config_guard() from public, anon, authenticated;
drop trigger if exists support_unit_config_guard on public.support_unit_config;
create trigger support_unit_config_guard before update or delete on public.support_unit_config
  for each row execute function private.tg_support_unit_config_guard();

-- the teams of a version: Support teams only (division SUPPORT, or a unified Sales & Support department), fixed once added
create or replace function private.tg_support_unit_config_teams_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    raise exception 'VALIDATION_ERROR: The teams of a Support configuration cannot be changed. Add a new version instead.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.teams t where t.id = new.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))) then
    raise exception 'VALIDATION_ERROR: Choose a Support team.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_support_unit_config_teams_guard() from public, anon, authenticated;
drop trigger if exists support_unit_config_teams_guard on public.support_unit_config_teams;
create trigger support_unit_config_teams_guard before insert or update or delete on public.support_unit_config_teams
  for each row execute function private.tg_support_unit_config_teams_guard();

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
  support_team_id uuid references public.teams (id) on delete set null,
  support_department_id uuid references public.departments (id) on delete set null,
  support_lead_id uuid references public.profiles (id) on delete set null,
  support_member_id uuid references public.profiles (id) on delete set null,     -- the Relationship Manager
  -- how it was decided: the mode and version in force, or NULL for an assignment recorded from what already existed
  support_mode text check (support_mode in ('COMMON', 'DEDICATED')),
  config_id uuid references public.support_unit_config (id) on delete restrict,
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
  previous_team_id uuid references public.teams (id) on delete set null,
  new_team_id uuid references public.teams (id) on delete set null,
  previous_department_id uuid references public.departments (id) on delete set null,
  new_department_id uuid references public.departments (id) on delete set null,
  previous_lead_id uuid references public.profiles (id) on delete set null,
  new_lead_id uuid references public.profiles (id) on delete set null,
  previous_member_id uuid references public.profiles (id) on delete set null,
  new_member_id uuid references public.profiles (id) on delete set null,
  config_id uuid references public.support_unit_config (id) on delete restrict,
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
-- 5. Access: RLS on, no table grant for anybody (the next steps add SECURITY DEFINER functions that check the caller)
-- ---------------------------------------------------------------------------
alter table public.support_unit_config enable row level security;
alter table public.support_unit_config_teams enable row level security;
alter table public.customer_support_assignments enable row level security;
alter table public.customer_support_assignment_history enable row level security;
revoke all on table public.support_unit_config, public.support_unit_config_teams,
  public.customer_support_assignments, public.customer_support_assignment_history from public, anon, authenticated;

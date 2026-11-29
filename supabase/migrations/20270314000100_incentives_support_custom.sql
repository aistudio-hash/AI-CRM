-- =============================================================================
-- Support incentives and MD-defined (custom) incentives (design docs/superpowers/specs/2026-11-29-incentives-support-and-custom-design.md).
-- Run after 20270313000100_invoice_series_set_next.sql. Safe to run twice; pasteable as one script in the Supabase SQL editor.
-- Nothing is dropped or deleted: Sales incentives keep working exactly as before.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema: which side a rule belongs to, custom (MD-defined) rules, claims
-- ---------------------------------------------------------------------------
-- A rule belongs to Sales (the existing rules) or Support. Support rules are custom only: the MD names what is rewarded.
alter table public.incentive_rules add column if not exists department_function text not null default 'SALES';
alter table public.incentive_rules add column if not exists description text;
alter table public.incentive_rules drop constraint if exists incentive_rules_function_check;
alter table public.incentive_rules add constraint incentive_rules_function_check check (department_function in ('SALES', 'SUPPORT'));
alter table public.incentive_rules drop constraint if exists incentive_rules_description_check;
alter table public.incentive_rules add constraint incentive_rules_description_check check (description is null or length(description) <= 2000);
-- 'CUSTOM': an incentive the MD defines, earned by a claim the CEO approves
alter table public.incentive_rules drop constraint if exists incentive_rules_event_type_check;
alter table public.incentive_rules add constraint incentive_rules_event_type_check check (event_type in ('SALE_PAID', 'DEMO_COMPLETED', 'VISIT_COMPLETED', 'CUSTOM'));
alter table public.earnings drop constraint if exists earnings_event_type_check;
alter table public.earnings add constraint earnings_event_type_check check (event_type in ('SALE_PAID', 'DEMO_COMPLETED', 'VISIT_COMPLETED', 'CUSTOM'));
-- The shape of each kind (replaces incentive_rules_sale_check, which had no room for custom rules):
--   a sales rule has a product and a CEO; a demo / visit rule has no product-and-CEO pair (it goes straight to the people chosen);
--   a custom rule goes to a CEO (the cascade), with or without a product; a Support rule is custom.
alter table public.incentive_rules drop constraint if exists incentive_rules_sale_check;
alter table public.incentive_rules drop constraint if exists incentive_rules_kind_check;
alter table public.incentive_rules add constraint incentive_rules_kind_check check (
  (event_type <> 'SALE_PAID' or (service_code is not null and scope_type = 'OPERATIONS_HEAD'))
  and (event_type not in ('DEMO_COMPLETED', 'VISIT_COMPLETED') or not (service_code is not null and scope_type = 'OPERATIONS_HEAD'))
  and (event_type <> 'CUSTOM' or scope_type = 'OPERATIONS_HEAD')
  and (department_function <> 'SUPPORT' or event_type = 'CUSTOM'));

-- A claim: the employee says they did what a custom rule rewards; the CEO of their department decides.
create table if not exists public.incentive_claims (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.incentive_rules (id) on delete restrict,
  claimant_id uuid not null references public.profiles (id) on delete cascade,
  note text not null check (length(btrim(note)) between 1 and 2000),
  evidence_file_id uuid,
  occurred_on date not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'REVOKED')),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- the same claim twice (a double click, a resubmission) is refused while the first is open or approved
create unique index if not exists incentive_claims_dup_idx on public.incentive_claims (rule_id, claimant_id, occurred_on, md5(btrim(note)))
  where status in ('PENDING', 'APPROVED');
create index if not exists incentive_claims_status_idx on public.incentive_claims (status, created_at desc);
create index if not exists incentive_claims_claimant_idx on public.incentive_claims (claimant_id, created_at desc);
alter table public.incentive_claims enable row level security;
revoke all on public.incentive_claims from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The chain per side: Sales uses the department's Sales head, Support its Support head
-- ---------------------------------------------------------------------------
create or replace function private.incentive_function_head(p_department uuid, p_function text)
returns uuid language sql stable security definer set search_path = '' as $$
  select case when p_function = 'SUPPORT' then (private.department_head_of(p_department, null, 'SUPPORT')).id
              else private.incentive_sales_head(p_department) end
$$;
revoke all on function private.incentive_function_head(uuid, text) from public, anon, authenticated;

-- The person and everyone above them on one side, nearest first: Team Member -> Team Lead -> Department Head -> Operations Head.
-- Missing levels are left out (nobody is invented). Same rules as private.incentive_chain (20270119000100), with the side's head.
create or replace function private.incentive_chain_for(p_profile uuid, p_function text)
returns table (ord integer, level text, profile_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.profiles;
  v_tl uuid;
  v_dh uuid;
  v_oh uuid;
begin
  select * into p from public.profiles where id = p_profile;
  if p.id is null then return; end if;
  select operations_head_id into v_oh from public.department_operations_owner where department_id = p.department_id;
  if p.is_operations_head then
    ord := 4; level := 'OPERATIONS_HEAD'; profile_id := p.id; return next; return;
  end if;
  if p.role = 'DEPARTMENT_HEAD' then
    v_dh := p.id;
  else
    v_dh := private.incentive_function_head(p.department_id, p_function);
    if v_dh is not null and v_dh = v_oh then v_dh := null; end if;
  end if;
  if p.role = 'TEAM_MEMBER' then
    ord := 1; level := 'TEAM_MEMBER'; profile_id := p.id; return next;
    select id into v_tl from public.profiles
     where team_id = p.team_id and role = 'TEAM_HEAD' and status = 'ACTIVE' order by created_at, id limit 1;
  elsif p.role = 'TEAM_HEAD' then
    v_tl := p.id;
  end if;
  if v_tl is not null then ord := 2; level := 'TEAM_HEAD'; profile_id := v_tl; return next; end if;
  if v_dh is not null then ord := 3; level := 'DEPARTMENT_HEAD'; profile_id := v_dh; return next; end if;
  if v_oh is not null then ord := 4; level := 'OPERATIONS_HEAD'; profile_id := v_oh; return next; end if;
end $$;
revoke all on function private.incentive_chain_for(uuid, text) from public, anon, authenticated;

-- The Sales chain, as every existing caller (sales payments, allocations, the Income page) reads it.
create or replace function private.incentive_chain(p_profile uuid)
returns table (ord integer, level text, profile_id uuid)
language sql stable security definer set search_path = '' as $$
  select c.ord, c.level, c.profile_id from private.incentive_chain_for(p_profile, 'SALES') c
$$;
revoke all on function private.incentive_chain(uuid) from public, anon, authenticated;

-- The people one level below someone on one side (who they pass amounts down to). Same rules as private.incentive_reports, with the
-- side's head and the side's teams.
create or replace function private.incentive_reports_for(p_profile uuid, p_function text)
returns table (profile_id uuid, full_name text, level text)
language sql stable security definer set search_path = '' as $$
  with me as (select * from public.profiles where id = p_profile),
  led as (
    select me.department_id as department_id from me
     where me.role = 'DEPARTMENT_HEAD' and not me.is_operations_head
       -- Sales keeps its rule (any head who is not the Operations Head); Support needs the department's Support head
       and (p_function = 'SALES' or private.incentive_function_head(me.department_id, p_function) = me.id)
    union
    select o.department_id from me join public.department_operations_owner o on o.operations_head_id = me.id
     where me.is_operations_head
       and (private.incentive_function_head(o.department_id, p_function) is null or private.incentive_function_head(o.department_id, p_function) = me.id)
  ),
  side_teams as (select t.id, t.department_id from public.teams t join led on led.department_id = t.department_id where t.division::text = p_function)
  select h.id, h.full_name, 'DEPARTMENT_HEAD'
    from me join public.department_operations_owner o on o.operations_head_id = me.id
    join public.profiles h on h.id = private.incentive_function_head(o.department_id, p_function)
   where me.is_operations_head and h.id <> me.id
  union
  select p.id, p.full_name, 'TEAM_HEAD'
    from side_teams st join public.profiles p on p.team_id = st.id and p.role = 'TEAM_HEAD' and p.status = 'ACTIVE'
  union
  select p.id, p.full_name, 'TEAM_MEMBER'
    from side_teams st join public.profiles p on p.team_id = st.id and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE'
   where not exists (select 1 from public.profiles l where l.team_id = st.id and l.role = 'TEAM_HEAD' and l.status = 'ACTIVE')
  union
  select p.id, p.full_name, 'TEAM_MEMBER'
    from me join public.profiles p on p.team_id = me.team_id and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE'
    left join public.teams t on t.id = me.team_id
   where me.role = 'TEAM_HEAD' and (p_function = 'SALES' or t.division::text = p_function)
$$;
revoke all on function private.incentive_reports_for(uuid, text) from public, anon, authenticated;

create or replace function private.incentive_reports(p_profile uuid)
returns table (profile_id uuid, full_name text, level text)
language sql stable security definer set search_path = '' as $$
  select r.profile_id, r.full_name, r.level from private.incentive_reports_for(p_profile, 'SALES') r
$$;
revoke all on function private.incentive_reports(uuid) from public, anon, authenticated;

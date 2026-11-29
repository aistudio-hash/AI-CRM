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
  -- Support: only the department's Support head and the members / leads of a Support team are on that side (Sales keeps its rules)
  if p_function = 'SUPPORT' and (
       (p.role = 'DEPARTMENT_HEAD' and private.incentive_function_head(p.department_id, 'SUPPORT') is distinct from p.id)
       or (p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and not exists (select 1 from public.teams t where t.id = p.team_id and t.division::text = 'SUPPORT'))) then
    return;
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


-- ---------------------------------------------------------------------------
-- 3. Rules and the pass-down: Support and custom rules (redefinitions of 20270119000100 / 20270121000100 with the side and CUSTOM)
-- ---------------------------------------------------------------------------
create or replace function private.incentive_rule_json(r public.incentive_rules)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'name', r.name, 'eventType', r.event_type, 'serviceCode', r.service_code,
    'serviceName', (select s.name from public.crm_services s where s.code = r.service_code), 'amount', r.amount, 'targetUnits', r.target_units,
    'scopeType', r.scope_type, 'scopeValue', r.scope_value, 'monthlyCap', r.monthly_cap, 'activeFrom', r.active_from, 'activeTo', r.active_to,
    'endedAt', r.ended_at, 'active', private.incentive_rule_active(r, now()),
    'departmentFunction', r.department_function, 'description', r.description)
$$;
revoke all on function private.incentive_rule_json(public.incentive_rules) from public, anon, authenticated;

create or replace function public.incentive_rule_create(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_incentive_admin();
  v_event text := p ->> 'eventType';
  v_scope text := p ->> 'scopeType';
  v_value text := nullif(btrim(p ->> 'scopeValue'), '');
  v_service text := nullif(btrim(p ->> 'serviceCode'), '');
  v_amount numeric;
  v_id uuid;
  v_old public.incentive_rules;
  v_function text := coalesce(nullif(btrim(p ->> 'departmentFunction'), ''), 'SALES');
  v_description text := nullif(btrim(p ->> 'description'), '');
begin
  begin
    v_amount := round((p ->> 'amount')::numeric, 2);
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter the amount in rupees.' using errcode = 'P0001';
  end;
  if coalesce(length(btrim(p ->> 'name')), 0) not between 1 and 120 then
    raise exception 'VALIDATION_ERROR: Give the rule a name.' using errcode = 'P0001';
  end if;
  if v_event is null or v_event not in ('SALE_PAID', 'DEMO_COMPLETED', 'VISIT_COMPLETED', 'CUSTOM') then
    raise exception 'VALIDATION_ERROR: Choose what the incentive is for.' using errcode = 'P0001';
  end if;
  if v_function not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  if v_function = 'SUPPORT' and v_event <> 'CUSTOM' then
    raise exception 'VALIDATION_ERROR: Support incentives are custom: name what is rewarded.' using errcode = 'P0001';
  end if;
  if v_description is not null and length(v_description) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the description under 2000 characters.' using errcode = 'P0001';
  end if;
  if v_amount is null or v_amount <= 0 or v_amount > 10000000 then
    raise exception 'VALIDATION_ERROR: Enter an amount above zero.' using errcode = 'P0001';
  end if;
  if v_event = 'SALE_PAID' then
    if v_service is null or not exists (select 1 from public.crm_services where code = v_service) or v_scope is distinct from 'OPERATIONS_HEAD'
       or v_value is null or not exists (select 1 from public.profiles where id::text = v_value and is_operations_head and status = 'ACTIVE') then
      raise exception 'VALIDATION_ERROR: A sales incentive needs a product and the Operations Head it is given to.' using errcode = 'P0001';
    end if;
  elsif v_event = 'CUSTOM' then
    -- a custom (MD-defined) rule goes to a CEO, who passes amounts down (the cascade); a product is optional
    if v_scope is distinct from 'OPERATIONS_HEAD' or v_value is null
       or not exists (select 1 from public.profiles where id::text = v_value and is_operations_head and status = 'ACTIVE')
       or (v_service is not null and not exists (select 1 from public.crm_services where code = v_service)) then
      raise exception 'VALIDATION_ERROR: A custom incentive needs the CEO it is given to (and, if it is about a product, a valid product).' using errcode = 'P0001';
    end if;
  else
    if v_scope is null or v_scope not in ('LEVEL', 'SUB_ROLE', 'DEPARTMENT', 'TEAM', 'PERSON') or v_value is null
       or (v_scope = 'LEVEL' and v_value not in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER'))
       or (v_scope = 'SUB_ROLE' and v_value not in ('TELECALLER', 'BUSINESS_ASSOCIATE', 'INFLUENCER', 'VISIT_SALES', 'BUSINESS_PARTNER'))
       or (v_scope = 'DEPARTMENT' and not exists (select 1 from public.departments where id::text = v_value))
       or (v_scope = 'TEAM' and not exists (select 1 from public.teams where id::text = v_value))
       or (v_scope = 'PERSON' and not exists (select 1 from public.profiles where id::text = v_value)) then
      raise exception 'VALIDATION_ERROR: Choose who the incentive is for.' using errcode = 'P0001';
    end if;
    v_service := null;
  end if;
  if v_event in ('SALE_PAID', 'CUSTOM') and nullif(p ->> 'replacesRuleId', '') is not null then
    select * into v_old from public.incentive_rules where id::text = p ->> 'replacesRuleId';
    if v_old.id is null or v_old.event_type <> v_event or v_old.department_function <> v_function or v_old.scope_value <> v_value
       or v_old.service_code is distinct from v_service or not private.incentive_rule_active(v_old, now()) then
      raise exception 'VALIDATION_ERROR: The rule to replace must be the rule in force for this Operations Head and product.' using errcode = 'P0001';
    end if;
    update public.incentive_rules set ended_at = now() where id = v_old.id;
  end if;
  if v_event = 'SALE_PAID' then
    if exists (select 1 from public.incentive_rules x where x.event_type = 'SALE_PAID' and x.scope_value = v_value and x.service_code = v_service
                and x.ended_at is null and (x.active_to is null or x.active_to >= private.office_today())) then
      raise exception 'CONFLICT: A sales incentive for this product is already in force for this Operations Head. Replace it instead of adding a second one.' using errcode = 'P0001';
    end if;
  end if;
  insert into public.incentive_rules (name, event_type, service_code, amount, target_units, scope_type, scope_value, monthly_cap, active_from, created_by,
                                     department_function, description)
  values (btrim(p ->> 'name'), v_event, v_service, v_amount, nullif(p ->> 'targetUnits', '')::integer, v_scope, v_value,
          nullif(p ->> 'monthlyCap', '')::numeric, coalesce(nullif(p ->> 'activeFrom', '')::date, private.office_today()), me.id,
          v_function, v_description)
  returning id into v_id;
  if v_old.id is not null then
    insert into public.incentive_allocations (rule_id, recipient_id, amount, set_by, set_at)
    select v_id, a.recipient_id, least(a.amount, v_amount), a.set_by, now() from public.incentive_allocations a where a.rule_id = v_old.id;
  end if;
  perform private.write_audit('INCENTIVE_RULE_CREATED', 'incentive_rule', v_id, null, null,
    jsonb_build_object('name', btrim(p ->> 'name'), 'eventType', v_event, 'departmentFunction', v_function, 'amount', v_amount, 'scopeType', v_scope, 'scopeValue', v_value,
                       'replacesRuleId', v_old.id));
  return v_id;
end $$;
revoke all on function public.incentive_rule_create(jsonb) from public, anon;
grant execute on function public.incentive_rule_create(jsonb) to authenticated;

create or replace function public.incentive_rule_update(p_rule uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_incentive_admin();
  r public.incentive_rules;
  before jsonb;
  v_new uuid;
  v_replace boolean;
  v_spec jsonb;
  v_amount numeric;
  v_target integer;
  v_cap numeric;
  v_service text;
  v_scope text;
  v_value text;
begin
  -- only these can change; anything else (what it rewards, when it starts) is ignored
  p := coalesce(p, '{}'::jsonb) - array(select k from jsonb_object_keys(coalesce(p, '{}'::jsonb)) k
         where k not in ('name', 'description', 'amount', 'targetUnits', 'monthlyCap', 'serviceCode', 'scopeType', 'scopeValue'));
  select * into r from public.incentive_rules where id = p_rule for update;
  if r.id is null then
    raise exception 'NOT_FOUND: This rule does not exist.' using errcode = 'P0001';
  end if;
  if not private.incentive_rule_current(r) then
    raise exception 'CONFLICT: This rule has ended; create a new one instead.' using errcode = 'P0001';
  end if;
  before := private.incentive_rule_json(r);
  begin
    v_amount := case when p ? 'amount' then round((p ->> 'amount')::numeric, 2) else r.amount end;
    v_target := case when p ? 'targetUnits' then nullif(btrim(p ->> 'targetUnits'), '')::integer else r.target_units end;
    v_cap := case when p ? 'monthlyCap' then round(nullif(btrim(p ->> 'monthlyCap'), '')::numeric, 2) else r.monthly_cap end;
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter the amount and the cap in rupees and the target as a whole number.' using errcode = 'P0001';
  end;
  if v_amount is null or v_amount <= 0 or v_amount > 10000000 then
    raise exception 'VALIDATION_ERROR: Enter an amount above zero.' using errcode = 'P0001';
  end if;
  if (v_target is not null and v_target <= 0) or (v_cap is not null and v_cap <= 0) then
    raise exception 'VALIDATION_ERROR: The target and the monthly cap must be above zero.' using errcode = 'P0001';
  end if;
  if p ? 'description' and length(coalesce(p ->> 'description', '')) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the description under 2000 characters.' using errcode = 'P0001';
  end if;
  if p ? 'name' and coalesce(length(btrim(p ->> 'name')), 0) not between 1 and 120 then
    raise exception 'VALIDATION_ERROR: Give the rule a name.' using errcode = 'P0001';
  end if;
  v_service := case when p ? 'serviceCode' then nullif(btrim(p ->> 'serviceCode'), '') else r.service_code end;
  v_scope := case when p ? 'scopeType' then nullif(btrim(p ->> 'scopeType'), '') else r.scope_type end;
  v_value := case when p ? 'scopeValue' then nullif(btrim(p ->> 'scopeValue'), '') else r.scope_value end;
  if r.event_type not in ('SALE_PAID', 'CUSTOM') then v_service := null; end if;
  v_replace := v_amount is distinct from r.amount or v_service is distinct from r.service_code
            or v_scope is distinct from r.scope_type or v_value is distinct from r.scope_value;
  if not v_replace then
    begin
      update public.incentive_rules
         set name = case when p ? 'name' then btrim(p ->> 'name') else name end, target_units = v_target, monthly_cap = v_cap,
             description = case when p ? 'description' then nullif(btrim(p ->> 'description'), '') else description end
       where id = r.id returning * into r;
    exception when check_violation or numeric_value_out_of_range then
      raise exception 'VALIDATION_ERROR: Enter the target as a whole number above zero and the cap as an amount above zero.' using errcode = 'P0001';
    end;
    perform private.write_audit('INCENTIVE_RULE_UPDATED', 'incentive_rule', r.id, null, null,
      jsonb_build_object('before', before, 'changes', p, 'replaced', false));
    return private.incentive_rule_json(r);
  end if;
  -- a new amount / product / audience: the old version ends now and a new one starts (earnings already recorded stay as they were)
  v_spec := jsonb_build_object('name', case when p ? 'name' then btrim(p ->> 'name') else r.name end, 'eventType', r.event_type,
              'serviceCode', v_service, 'amount', v_amount, 'targetUnits', v_target, 'scopeType', v_scope, 'scopeValue', v_value, 'monthlyCap', v_cap,
              'departmentFunction', r.department_function,
              'description', case when p ? 'description' then nullif(btrim(p ->> 'description'), '') else r.description end);
  begin
    if r.event_type in ('SALE_PAID', 'CUSTOM') and v_value is not distinct from r.scope_value and v_service is not distinct from r.service_code then
      -- same Operations Head and product: the amounts already passed down carry over (capped at the new amount)
      v_new := public.incentive_rule_create(v_spec || jsonb_build_object('replacesRuleId', r.id));
    else
      -- a different product or Operations Head (amounts are passed down again), or an event reward
      update public.incentive_rules set ended_at = now() where id = r.id;
      v_new := public.incentive_rule_create(v_spec);
    end if;
  exception when invalid_text_representation or check_violation or numeric_value_out_of_range then
    raise exception 'VALIDATION_ERROR: Check the amount, the target and the monthly cap.' using errcode = 'P0001';
  end;
  -- the same product for the same Operations Head (sales), or any event reward: the new version shares the old one's limits
  if r.event_type not in ('SALE_PAID', 'CUSTOM') or (v_value is not distinct from r.scope_value and v_service is not distinct from r.service_code) then
    update public.incentive_rules set replaces_rule_id = r.id where id = v_new;
  end if;
  perform private.write_audit('INCENTIVE_RULE_UPDATED', 'incentive_rule', r.id, null, null,
    jsonb_build_object('before', before, 'changes', p, 'replaced', true, 'newRuleId', v_new));
  return (select private.incentive_rule_json(x) from public.incentive_rules x where x.id = v_new);
end $$;
revoke all on function public.incentive_rule_update(uuid, jsonb) from public, anon;
grant execute on function public.incentive_rule_update(uuid, jsonb) to authenticated;

create or replace function public.incentive_allocation_set(p_rule uuid, p_recipient uuid, p_amount numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  r public.incentive_rules;
  v_parent uuid;
  v_top uuid;
  v_mine numeric;
  v_amount numeric := round(p_amount, 2);
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  select * into r from public.incentive_rules where id = p_rule;
  if r.id is null or r.event_type not in ('SALE_PAID', 'CUSTOM') then
    raise exception 'NOT_FOUND: This incentive does not exist.' using errcode = 'P0001';
  end if;
  if not private.incentive_rule_active(r, now()) then
    raise exception 'CONFLICT: This incentive has ended; amounts can no longer be changed.' using errcode = 'P0001';
  end if;
  -- the recipient's next level up, and the top of their chain (must be the rule's Operations Head)
  select c.profile_id into v_parent from private.incentive_chain_for(p_recipient, r.department_function) c where c.ord > coalesce(
    (select c2.ord from private.incentive_chain_for(p_recipient, r.department_function) c2 where c2.profile_id = p_recipient), 0) order by c.ord limit 1;
  select c.profile_id into v_top from private.incentive_chain_for(p_recipient, r.department_function) c order by c.ord desc limit 1;
  if v_top is null or v_top::text <> r.scope_value or p_recipient::text = r.scope_value
     or (v_parent is distinct from me.id and me.role <> 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: You can only set the amount for the people directly below you.' using errcode = '42501';
  end if;
  v_mine := private.incentive_amount(p_rule, coalesce(v_parent, me.id));
  if v_amount is null or v_amount < 0 or v_amount > v_mine then
    raise exception 'VALIDATION_ERROR: The amount must be between 0 and %, what you get per unit (it cannot be more than you get).', v_mine using errcode = 'P0001';
  end if;
  insert into public.incentive_allocations (rule_id, recipient_id, amount, set_by, set_at) values (p_rule, p_recipient, v_amount, me.id, now())
  on conflict (rule_id, recipient_id) do update set amount = excluded.amount, set_by = excluded.set_by, set_at = now();
  perform private.write_audit('INCENTIVE_ALLOCATION_SET', 'incentive_rule', p_rule, me.department_id, me.team_id,
    jsonb_build_object('recipientId', p_recipient, 'amount', v_amount));
  return jsonb_build_object('ok', true, 'ruleId', p_rule, 'recipientId', p_recipient, 'amount', v_amount);
end $$;
revoke all on function public.incentive_allocation_set(uuid, uuid, numeric) from public, anon;
grant execute on function public.incentive_allocation_set(uuid, uuid, numeric) to authenticated;

-- The setup for one side (Sales or Support). A separate name, not an overload of incentive_setup(): two functions of the same name with a
-- defaulted argument make a call without arguments ambiguous.
create or replace function public.incentive_setup_for(p_function text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  v_admin boolean;
  v_rules jsonb;
  v_fn text := coalesce(nullif(btrim(p_function), ''), 'SALES');
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  v_admin := me.role = 'SUPER_ADMIN';
  if v_fn not in ('SALES', 'SUPPORT') then
    raise exception 'VALIDATION_ERROR: Choose Sales or Support.' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(x.j order by x.active desc, x.created_at desc), '[]'::jsonb) into v_rules from (
    select r.created_at, private.incentive_rule_active(r, now()) as active, private.incentive_rule_json(r) || jsonb_build_object(
      'myAmount', private.incentive_amount(r.id, me.id),
      -- each person directly below, what they currently get, and what the caller keeps on their sales
      'given', case when r.event_type in ('SALE_PAID', 'CUSTOM') then coalesce((
        select jsonb_agg(jsonb_build_object('recipientId', t.profile_id, 'name', t.full_name, 'level', t.level,
                 'amount', coalesce(a.amount, 0),
                 'kept', private.incentive_amount(r.id, me.id) - coalesce(a.amount, 0)) order by t.full_name)
          from private.incentive_reports_for(me.id, v_fn) t
          left join public.incentive_allocations a on a.rule_id = r.id and a.recipient_id = t.profile_id), '[]'::jsonb) else '[]'::jsonb end,
      'kept', private.incentive_amount(r.id, me.id) - coalesce((
        select max(a.amount) from private.incentive_reports_for(me.id, v_fn) t join public.incentive_allocations a on a.rule_id = r.id and a.recipient_id = t.profile_id), 0),
      'current', private.incentive_rule_current(r),
      'earnedCount', case when v_admin then (select count(*) from public.earnings e where e.rule_id = r.id) end) as j
      from public.incentive_rules r
     where r.department_function = v_fn
       and (v_admin or (r.event_type in ('SALE_PAID', 'CUSTOM') and private.incentive_rule_active(r, now()) and private.incentive_amount(r.id, me.id) > 0))) x;
  return jsonb_build_object(
    'rules', v_rules,
    'reports', coalesce((select jsonb_agg(jsonb_build_object('profileId', t.profile_id, 'name', t.full_name, 'level', t.level) order by t.full_name)
                           from private.incentive_reports_for(me.id, v_fn) t), '[]'::jsonb),
    'split', (select jsonb_build_object('departmentId', me.department_id, 'telecallerPct', coalesce(s.telecaller_pct, 50))
                from (select 1) one left join public.incentive_splits s on s.department_id = me.department_id),
    'canSplit', v_admin or (me.role = 'DEPARTMENT_HEAD' and private.incentive_sales_head(me.department_id) = me.id),
    'isAdmin', v_admin,
    'function', v_fn,
    -- the CEO (Operations Head) decides the custom claims of their departments; the Super Admin decides any
    'canDecideClaims', v_admin or coalesce(me.is_operations_head, false),
    'startAfterDays', (select start_after_days from public.incentive_settings where id),
    -- what the Super Admin's rule form chooses from
    'options', case when v_admin then jsonb_build_object(
      'services', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.sort_order) from public.crm_services s where s.is_active), '[]'::jsonb),
      'operationsHeads', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                                     from public.profiles p where p.is_operations_head and p.status = 'ACTIVE'), '[]'::jsonb),
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name) from public.departments d), '[]'::jsonb),
      'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'departmentId', t.department_id) order by t.name)
                           from public.teams t where t.division::text = v_fn), '[]'::jsonb),
      -- Sales staff and the heads (a Department Head often has no team); the server accepts any person
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name)
                          from public.profiles p left join public.teams t on t.id = p.team_id
                         where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN'
                           and (t.division::text = v_fn or p.role = 'DEPARTMENT_HEAD' or p.is_operations_head)), '[]'::jsonb)) end);
end $$;
revoke all on function public.incentive_setup_for(text) from public, anon;
grant execute on function public.incentive_setup_for(text) to authenticated;

-- The Sales setup, as the Sales screens call it today.
create or replace function public.incentive_setup()
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.incentive_setup_for('SALES')
$$;
revoke all on function public.incentive_setup() from public, anon;
grant execute on function public.incentive_setup() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Claims: the employee claims a custom incentive, the CEO of their department decides, each level is credited its share
-- ---------------------------------------------------------------------------
-- The person at the top of someone's chain on a side (their department's CEO, when it has one).
create or replace function private.incentive_top(p_profile uuid, p_function text)
returns uuid language sql stable security definer set search_path = '' as $$
  select c.profile_id from private.incentive_chain_for(p_profile, p_function) c order by c.ord desc limit 1
$$;
revoke all on function private.incentive_top(uuid, text) from public, anon, authenticated;

-- May this person decide this claim? The Super Admin any; an Operations Head the claims of people in the departments they own. Never
-- one's own claim (an Operations Head's own claim goes to the Super Admin).
create or replace function private.incentive_can_decide(me public.profiles, c public.incentive_claims)
returns boolean language sql stable security definer set search_path = '' as $$
  select me.id is not null and me.id <> c.claimant_id and (
    me.role = 'SUPER_ADMIN'
    or (me.is_operations_head and exists (
          select 1 from public.profiles p join public.department_operations_owner o on o.department_id = p.department_id
           where p.id = c.claimant_id and o.operations_head_id = me.id)))
$$;
revoke all on function private.incentive_can_decide(public.profiles, public.incentive_claims) from public, anon, authenticated;

create or replace function private.incentive_claim_json(c public.incentive_claims, p_viewer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'note', c.note, 'occurredOn', c.occurred_on, 'evidenceFileId', c.evidence_file_id, 'status', c.status,
    'createdAt', c.created_at, 'decidedAt', c.decided_at, 'decisionNote', c.decision_note,
    'decidedBy', (select p.full_name from public.profiles p where p.id = c.decided_by),
    'rule', (select jsonb_build_object('id', r.id, 'name', r.name, 'description', r.description, 'departmentFunction', r.department_function)
               from public.incentive_rules r where r.id = c.rule_id),
    'claimant', (select jsonb_build_object('id', p.id, 'name', p.full_name, 'department', d.name)
                   from public.profiles p left join public.departments d on d.id = p.department_id where p.id = c.claimant_id),
    -- what the viewer was credited for this claim (their share), or what the claimant would get when it is still waiting
    'amount', case when c.status = 'APPROVED'
                   then (select sum(e.amount) from public.earnings e where e.event_ref = 'CLAIM:' || c.id and e.profile_id = p_viewer and e.status = 'EARNED')
                   when c.status = 'PENDING' then private.incentive_amount(c.rule_id, c.claimant_id) end)
$$;
revoke all on function private.incentive_claim_json(public.incentive_claims, uuid) from public, anon, authenticated;

-- An approved claim pays like a sale of one unit: the claimant gets what reached them (within the rule's monthly cap), each level above
-- what it holds minus what it passed down. Idempotent: earnings are unique per person, rule, event and role.
create or replace function private.earn_claim(c public.incentive_claims)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.incentive_rules;
  v_ref text := 'CLAIM:' || c.id;
  v_below numeric := 0;
  v_first boolean := true;
  v_amt numeric;
  v_part numeric;
  v_used numeric;
  ch record;
begin
  select * into r from public.incentive_rules where id = c.rule_id;
  if r.id is null then return; end if;
  for ch in select * from private.incentive_chain_for(c.claimant_id, r.department_function) order by ord loop
    v_amt := private.incentive_amount(r.id, ch.profile_id);
    if v_first then
      v_part := v_amt;
      if r.monthly_cap is not null then
        -- the cap is shared by every version of the rule, per office month (as for demo and visit rewards)
        select coalesce(sum(amount), 0) into v_used from public.earnings
         where profile_id = ch.profile_id and rule_id in (select l.id from private.incentive_lineage(r.id) l) and status = 'EARNED' and event_ref <> v_ref
           and date_trunc('month', earned_at at time zone 'Asia/Kolkata') = date_trunc('month', now() at time zone 'Asia/Kolkata');
        v_part := least(v_part, greatest(r.monthly_cap - v_used, 0));
      end if;
      perform private.earn(ch.profile_id, r.id, 'CUSTOM', v_ref, 'CLOSER', null, r.service_code, 1, v_part, c.occurred_on);
      v_first := false;
    else
      perform private.earn(ch.profile_id, r.id, 'CUSTOM', v_ref, case ch.level when 'TEAM_HEAD' then 'TEAM_LEAD' else ch.level end,
                           null, r.service_code, 1, greatest(v_amt - v_below, 0), c.occurred_on);
    end if;
    v_below := greatest(v_amt, v_below);
  end loop;
end $$;
revoke all on function private.earn_claim(public.incentive_claims) from public, anon, authenticated;

-- The custom incentives the caller can claim: in force, reaching them through their chain, with something for them.
create or replace function public.incentive_claimable_rules()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('ruleId', r.id, 'name', r.name, 'description', r.description, 'departmentFunction', r.department_function,
                                        'myAmount', private.incentive_amount(r.id, me.id)) order by r.name)
      from public.incentive_rules r
     where r.event_type = 'CUSTOM' and private.incentive_rule_active(r, now())
       and private.incentive_top(me.id, r.department_function)::text = r.scope_value
       and private.incentive_amount(r.id, me.id) > 0), '[]'::jsonb);
end $$;
revoke all on function public.incentive_claimable_rules() from public, anon;
grant execute on function public.incentive_claimable_rules() to authenticated;

-- p: ruleId, note, occurredOn (a date, not in the future, within the rule's period), evidenceFileId (optional).
create or replace function public.incentive_claim_submit(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  r public.incentive_rules;
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_on date;
  v_top uuid;
  c public.incentive_claims;
  v_admin uuid;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  select * into r from public.incentive_rules where id::text = p ->> 'ruleId' and event_type = 'CUSTOM';
  if r.id is null then
    raise exception 'NOT_FOUND: This incentive does not exist.' using errcode = 'P0001';
  end if;
  if not private.incentive_rule_active(r, now()) then
    raise exception 'VALIDATION_ERROR: This incentive has ended.' using errcode = 'P0001';
  end if;
  v_top := private.incentive_top(me.id, r.department_function);
  if v_top is null or v_top::text <> r.scope_value or private.incentive_amount(r.id, me.id) <= 0 then
    raise exception 'FORBIDDEN: This incentive is not for you.' using errcode = '42501';
  end if;
  if length(v_note) < 1 or length(v_note) > 2000 then
    raise exception 'VALIDATION_ERROR: Describe what you did (up to 2000 characters).' using errcode = 'P0001';
  end if;
  begin
    v_on := coalesce(nullif(p ->> 'occurredOn', '')::date, private.office_today());
  exception when others then
    raise exception 'VALIDATION_ERROR: Enter the date it happened.' using errcode = 'P0001';
  end;
  if v_on > private.office_today() or v_on < r.active_from then
    raise exception 'VALIDATION_ERROR: The date must be today or earlier, and not before the incentive started (%).', r.active_from using errcode = 'P0001';
  end if;
  if not private.incentive_eligible(me.id, v_on) then
    raise exception 'VALIDATION_ERROR: Incentives start after your first days in the company.' using errcode = 'P0001';
  end if;
  begin
    insert into public.incentive_claims (rule_id, claimant_id, note, evidence_file_id, occurred_on)
    values (r.id, me.id, v_note, nullif(p ->> 'evidenceFileId', '')::uuid, v_on) returning * into c;
  exception when unique_violation then
    raise exception 'CONFLICT: You already claimed this.' using errcode = 'P0001';
  end;
  perform private.write_audit('INCENTIVE_CLAIM_SUBMITTED', 'incentive_claim', c.id, me.department_id, me.team_id,
    jsonb_build_object('ruleId', r.id, 'occurredOn', v_on));
  -- the decider: the CEO of the claimant's department; an Operations Head's own claim goes to the Super Admin(s)
  if v_top <> me.id then
    perform private.notify(v_top, 'INCENTIVE_CLAIM_SUBMITTED', 'Incentive claim to decide',
      me.full_name || ' claims "' || r.name || '".', 'incentive_claim', c.id, jsonb_build_object('claimId', c.id));
  else
    for v_admin in select id from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE' loop
      perform private.notify(v_admin, 'INCENTIVE_CLAIM_SUBMITTED', 'Incentive claim to decide',
        me.full_name || ' claims "' || r.name || '".', 'incentive_claim', c.id, jsonb_build_object('claimId', c.id));
    end loop;
  end if;
  return private.incentive_claim_json(c, me.id);
end $$;
revoke all on function public.incentive_claim_submit(jsonb) from public, anon;
grant execute on function public.incentive_claim_submit(jsonb) to authenticated;

create or replace function public.incentive_claim_withdraw(p_claim uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  c public.incentive_claims;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  select * into c from public.incentive_claims where id = p_claim for update;
  if me.id is null or c.id is null or c.claimant_id <> me.id then
    raise exception 'NOT_FOUND: This claim does not exist.' using errcode = 'P0001';
  end if;
  if c.status <> 'PENDING' then
    raise exception 'CONFLICT: Only a waiting claim can be withdrawn.' using errcode = 'P0001';
  end if;
  update public.incentive_claims set status = 'WITHDRAWN', updated_at = now() where id = c.id returning * into c;
  perform private.write_audit('INCENTIVE_CLAIM_WITHDRAWN', 'incentive_claim', c.id, me.department_id, me.team_id, '{}'::jsonb);
  return private.incentive_claim_json(c, me.id);
end $$;
revoke all on function public.incentive_claim_withdraw(uuid) from public, anon;
grant execute on function public.incentive_claim_withdraw(uuid) to authenticated;

create or replace function public.incentive_claims_mine(p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null then
    raise exception 'FORBIDDEN: Sign in with an active account.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(private.incentive_claim_json(c, me.id) order by c.created_at desc)
                     from (select * from public.incentive_claims where claimant_id = me.id order by created_at desc
                            limit least(greatest(coalesce(p_limit, 200), 1), 500)) c), '[]'::jsonb);
end $$;
revoke all on function public.incentive_claims_mine(integer) from public, anon;
grant execute on function public.incentive_claims_mine(integer) to authenticated;

-- p_status: 'PENDING' (waiting), 'DECIDED' (approved, rejected or revoked) or 'ALL'. Paged in the database.
create or replace function public.incentive_claims_to_decide(p_status text default 'PENDING', p_offset integer default 0, p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  v_total integer;
  v_items jsonb;
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  if me.id is null or not (me.role = 'SUPER_ADMIN' or me.is_operations_head) then
    raise exception 'FORBIDDEN: Only a CEO or the MD decides incentive claims.' using errcode = '42501';
  end if;
  with mine as (
    select c.* from public.incentive_claims c
     where private.incentive_can_decide(me, c)
       and case coalesce(p_status, 'PENDING') when 'PENDING' then c.status = 'PENDING'
                                              when 'DECIDED' then c.status in ('APPROVED', 'REJECTED', 'REVOKED')
                                              else c.status <> 'WITHDRAWN' end)
  select (select count(*) from mine),
         coalesce((select jsonb_agg(private.incentive_claim_json(x, me.id) order by x.created_at desc)
                     from (select * from mine order by created_at desc offset greatest(coalesce(p_offset, 0), 0)
                            limit least(greatest(coalesce(p_limit, 10), 1), 100)) x), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.incentive_claims_to_decide(text, integer, integer) from public, anon;
grant execute on function public.incentive_claims_to_decide(text, integer, integer) to authenticated;

create or replace function public.incentive_claim_decide(p_claim uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles;
  c public.incentive_claims;
  r public.incentive_rules;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into me from public.profiles where id = auth.uid() and status = 'ACTIVE';
  -- the row lock makes two deciders at the same moment wait for each other: the second sees the decision and is refused
  select * into c from public.incentive_claims where id = p_claim for update;
  if me.id is null or c.id is null then
    raise exception 'NOT_FOUND: This claim does not exist.' using errcode = 'P0001';
  end if;
  if not private.incentive_can_decide(me, c) then
    raise exception 'FORBIDDEN: Only the CEO of the employee''s department (or the MD) decides this claim, and never their own.' using errcode = '42501';
  end if;
  if c.status <> 'PENDING' then
    raise exception 'CONFLICT: This claim was already decided.' using errcode = 'P0001';
  end if;
  if p_approve is null then
    raise exception 'VALIDATION_ERROR: Approve or reject the claim.' using errcode = 'P0001';
  end if;
  if not p_approve and v_note is null then
    raise exception 'VALIDATION_ERROR: Add a note for the employee.' using errcode = 'P0001';
  end if;
  if v_note is not null and length(v_note) > 2000 then
    raise exception 'VALIDATION_ERROR: Keep the note under 2000 characters.' using errcode = 'P0001';
  end if;
  update public.incentive_claims
     set status = case when p_approve then 'APPROVED' else 'REJECTED' end, decided_by = me.id, decided_at = now(), decision_note = v_note, updated_at = now()
   where id = c.id returning * into c;
  if p_approve then
    perform private.earn_claim(c);
  end if;
  select * into r from public.incentive_rules where id = c.rule_id;
  perform private.write_audit(case when p_approve then 'INCENTIVE_CLAIM_APPROVED' else 'INCENTIVE_CLAIM_REJECTED' end, 'incentive_claim', c.id,
    me.department_id, me.team_id, jsonb_build_object('ruleId', c.rule_id, 'claimantId', c.claimant_id, 'note', v_note));
  perform private.notify(c.claimant_id, 'INCENTIVE_CLAIM_DECIDED', case when p_approve then 'Incentive claim approved' else 'Incentive claim rejected' end,
    '"' || r.name || '"' || case when p_approve then ' was approved; it is in your wallet.' else ' was rejected: ' || v_note end,
    'incentive_claim', c.id, jsonb_build_object('claimId', c.id, 'approved', p_approve));
  return private.incentive_claim_json(c, me.id);
end $$;
revoke all on function public.incentive_claim_decide(uuid, boolean, text) from public, anon;
grant execute on function public.incentive_claim_decide(uuid, boolean, text) to authenticated;

-- The MD undoes an approval given by mistake: every share is reversed (the wallet shows the reversal).
create or replace function public.incentive_claim_revoke(p_claim uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := private.require_incentive_admin();
  c public.incentive_claims;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into c from public.incentive_claims where id = p_claim for update;
  if c.id is null then
    raise exception 'NOT_FOUND: This claim does not exist.' using errcode = 'P0001';
  end if;
  if c.status <> 'APPROVED' then
    raise exception 'CONFLICT: Only an approved claim can be revoked.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) > 2000 then
    raise exception 'VALIDATION_ERROR: Give the reason (up to 2000 characters).' using errcode = 'P0001';
  end if;
  update public.incentive_claims set status = 'REVOKED', decision_note = v_reason, updated_at = now() where id = c.id returning * into c;
  perform private.reverse_event('CLAIM:' || c.id);
  perform private.write_audit('INCENTIVE_CLAIM_REVOKED', 'incentive_claim', c.id, null, null, jsonb_build_object('reason', v_reason));
  perform private.notify(c.claimant_id, 'INCENTIVE_CLAIM_DECIDED', 'Incentive claim revoked', 'An approved claim was revoked: ' || v_reason,
    'incentive_claim', c.id, jsonb_build_object('claimId', c.id, 'approved', false));
  return private.incentive_claim_json(c, me.id);
end $$;
revoke all on function public.incentive_claim_revoke(uuid, text) from public, anon;
grant execute on function public.incentive_claim_revoke(uuid, text) to authenticated;

-- =============================================================================
-- Sales pipeline, Phase 3: the 11 sales stages, the stage history, lost reasons.
--
--   NEW LEAD, ASSIGNED, CONTACTED, PITCH IN PROGRESS, INTERESTED, DEMO SCHEDULED, DEMO COMPLETED, QUOTATION SENT, NEGOTIATION, WON, LOST
--
-- The stage is a VIEW over what the CRM already stores, plus one nullable column, so no dashboard, count or workflow changes:
--   * WON   = the lead passed Accounts (lifecycle ONBOARDING or CUSTOMER). It is never set by hand: it follows the existing send to Accounts.
--   * LOST  = lifecycle LOST (the value existed; nothing in the app set it before). Setting it needs a reason from lead_lost_reasons.
--   * POTENTIAL (a deal amount and due date were given) reads as DEMO SCHEDULED .. NEGOTIATION: the stored stage if it is one of those, else NEGOTIATION
--     (what the home dashboard already calls a potential customer).
--   * LEAD  reads as the stored stage when it agrees with lead_status, else it is derived from lead_status:
--             NEW (owned by an employee) = ASSIGNED, NEW (owned by a head, nobody assigned yet) = NEW LEAD, CONTACTED, INTERESTED.
--     NEW LEAD / ASSIGNED agree with NEW; CONTACTED / PITCH IN PROGRESS with CONTACTED; INTERESTED and the four later stages with INTERESTED.
--   A change of stage never moves a lead to Potential (that needs a deal amount and a due date: the existing "Move to Potential").
--
-- lead_stage_history is append only and written by ONE trigger, so every way a stage can change is recorded: Sales changing it, a status edit on
-- the lead form, an assignment, the move to Potential, the send to Accounts (WON), a back-out. The trigger writes nothing for customers that were
-- never leads (imports start as CUSTOMER). No existing function is edited.
--
-- Read and written only through lead_stage / lead_stage_set (as the signed-in person; the lead must be one the caller may work on, else NOT_FOUND).
-- Additive and safe to run twice. The code works before it is run (the section shows "database update needed").
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns and tables
-- ---------------------------------------------------------------------------
alter table public.customers add column if not exists sales_stage text;
alter table public.customers drop constraint if exists customers_sales_stage_check;
alter table public.customers add constraint customers_sales_stage_check check (sales_stage is null or sales_stage in
  ('NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION'));

create table if not exists public.lead_lost_reasons (
  code text primary key check (code ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  label text not null check (length(btrim(label)) between 2 and 80),
  sort_order integer not null default 0,
  is_active boolean not null default true
);
insert into public.lead_lost_reasons (code, label, sort_order) values
  ('NOT_INTERESTED', 'Not interested', 10),
  ('PRICE_TOO_HIGH', 'Price is too high', 20),
  ('BUDGET_ISSUE', 'No budget', 30),
  ('USING_COMPETITOR', 'Using a competitor', 40),
  ('NOT_NOW', 'Not now, maybe later', 50),
  ('NO_RESPONSE', 'No response', 60),
  ('WRONG_CONTACT', 'Wrong or invalid contact', 70),
  ('OTHER', 'Other (say why)', 99)
on conflict (code) do nothing;

create table if not exists public.lead_stage_history (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  from_stage text check (from_stage is null or from_stage in ('NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST')),
  to_stage text not null check (to_stage in ('NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST')),
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now(),
  reason_code text references public.lead_lost_reasons (code) on delete restrict,
  note text check (note is null or length(note) <= 1000),
  source text not null default 'AUTO' check (source in ('SALES', 'AUTO')),
  check (from_stage is distinct from to_stage)
);
create index if not exists lead_stage_history_customer_idx on public.lead_stage_history (customer_id, changed_at desc, id);
create index if not exists lead_stage_history_lost_idx on public.lead_stage_history (reason_code, changed_at) where to_stage = 'LOST';

alter table public.lead_lost_reasons enable row level security;
alter table public.lead_stage_history enable row level security;
revoke all on public.lead_lost_reasons, public.lead_stage_history from anon, authenticated;
grant select on public.lead_lost_reasons to authenticated;
drop policy if exists lead_lost_reasons_select on public.lead_lost_reasons;
create policy lead_lost_reasons_select on public.lead_lost_reasons for select to authenticated using ((select private.my_id()) is not null);

-- ---------------------------------------------------------------------------
-- 2. The stage of a lead (one definition, used by the trigger and the readers; Phase 4 filters with it too)
-- ---------------------------------------------------------------------------
create or replace function private.sales_stage_of(p_lifecycle text, p_status text, p_stored text, p_owner_role text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_lifecycle in ('ONBOARDING', 'CUSTOMER') then 'WON'
    when p_lifecycle = 'LOST' then 'LOST'
    when p_lifecycle = 'POTENTIAL' then
      case when p_stored in ('DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION') then p_stored else 'NEGOTIATION' end
    when p_stored is not null and (
         (p_stored in ('NEW_LEAD', 'ASSIGNED') and p_status = 'NEW')
      or (p_stored in ('CONTACTED', 'PITCH_IN_PROGRESS') and p_status = 'CONTACTED')
      or (p_stored = 'INTERESTED' and p_status = 'INTERESTED')
      or (p_stored in ('DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION') and p_status in ('INTERESTED', 'READY_TO_BUY'))
    ) then p_stored
    when p_status = 'CONTACTED' then 'CONTACTED'
    when p_status = 'INTERESTED' then 'INTERESTED'
    when p_status = 'READY_TO_BUY' then 'NEGOTIATION'
    else case when p_owner_role = 'TEAM_MEMBER' then 'ASSIGNED' else 'NEW_LEAD' end
  end
$$;
revoke all on function private.sales_stage_of(text, text, text, text) from public, anon;
grant execute on function private.sales_stage_of(text, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The history: one trigger records every change of stage, whoever made it
-- ---------------------------------------------------------------------------
create or replace function private.tg_customers_stage_history()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_from text;
  v_to text;
  v_role_old text;
  v_role_new text;
  v_source text := coalesce(nullif(current_setting('crm.stage_source', true), ''), 'AUTO');
begin
  if tg_op = 'INSERT' then
    -- a customer that starts as a customer or in onboarding (an import) was never a lead: nothing to record
    if new.lifecycle_stage not in ('LEAD', 'POTENTIAL', 'LOST') then return null; end if;
    select p.role::text into v_role_new from public.profiles p where p.id = new.owner_id;
    v_to := private.sales_stage_of(new.lifecycle_stage, new.lead_status, new.sales_stage, v_role_new);
    insert into public.lead_stage_history (customer_id, from_stage, to_stage, changed_by, source)
    values (new.id, null, v_to, auth.uid(), 'AUTO');
    return null;
  end if;
  if old.lifecycle_stage not in ('LEAD', 'POTENTIAL', 'LOST') and new.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') then
    return null; -- a customer that was never a lead
  end if;
  select p.role::text into v_role_old from public.profiles p where p.id = old.owner_id;
  v_role_new := v_role_old;
  if new.owner_id is distinct from old.owner_id then
    select p.role::text into v_role_new from public.profiles p where p.id = new.owner_id;
  end if;
  v_from := private.sales_stage_of(old.lifecycle_stage, old.lead_status, old.sales_stage, v_role_old);
  v_to := private.sales_stage_of(new.lifecycle_stage, new.lead_status, new.sales_stage, v_role_new);
  if v_from is distinct from v_to then
    insert into public.lead_stage_history (customer_id, from_stage, to_stage, changed_by, reason_code, note, source)
    values (new.id, v_from, v_to, auth.uid(),
            case when v_source = 'SALES' then nullif(current_setting('crm.stage_reason_code', true), '') end,
            case when v_source = 'SALES' then nullif(current_setting('crm.stage_note', true), '') end,
            v_source);
  end if;
  return null;
end $$;
revoke all on function private.tg_customers_stage_history() from public, anon, authenticated;

drop trigger if exists customers_stage_history_ins on public.customers;
create trigger customers_stage_history_ins after insert on public.customers
  for each row execute function private.tg_customers_stage_history();
drop trigger if exists customers_stage_history_upd on public.customers;
create trigger customers_stage_history_upd after update of lifecycle_stage, lead_status, sales_stage, owner_id on public.customers
  for each row when (old.lifecycle_stage is distinct from new.lifecycle_stage or old.lead_status is distinct from new.lead_status
                     or old.sales_stage is distinct from new.sales_stage or old.owner_id is distinct from new.owner_id)
  execute function private.tg_customers_stage_history();

-- ---------------------------------------------------------------------------
-- 4. Reading: the stage, where it may go next, the lost reasons, the history
-- ---------------------------------------------------------------------------
create or replace function private.sales_stage_next(p_lifecycle text, p_stage text)
returns text[] language sql immutable set search_path = '' as $$
  select case
    when p_lifecycle = 'LEAD' then array['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'LOST']
    when p_lifecycle = 'POTENTIAL' then array['DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'LOST']
    when p_lifecycle = 'LOST' then array['NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION']
    else array[]::text[]
  end
$$;
revoke all on function private.sales_stage_next(text, text) from public, anon;
grant execute on function private.sales_stage_next(text, text) to authenticated;

create or replace function public.lead_stage(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
  v_role text;
  v_stage text;
begin
  if not private.can_access_customer(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = p_customer;
  select p.role::text into v_role from public.profiles p where p.id = c.owner_id;
  v_stage := private.sales_stage_of(c.lifecycle_stage, c.lead_status, c.sales_stage, v_role);
  return jsonb_build_object(
    'stage', v_stage,
    'lifecycleStage', c.lifecycle_stage,
    -- a lead with Accounts for payment confirmation cannot change stage until Accounts answers
    'canChange', c.payment_workflow is distinct from 'PENDING_PAYMENT_CONFIRMATION' and c.lifecycle_stage in ('LEAD', 'POTENTIAL', 'LOST'),
    'next', to_jsonb(array_remove(private.sales_stage_next(c.lifecycle_stage, v_stage), v_stage)),
    'lostReasons', coalesce((select jsonb_agg(jsonb_build_object('code', r.code, 'label', r.label) order by r.sort_order, r.label)
                               from public.lead_lost_reasons r where r.is_active), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(x.j order by x.changed_at desc, x.id desc)
      from (
        select h.changed_at, h.id, jsonb_build_object(
          'id', h.id, 'fromStage', h.from_stage, 'toStage', h.to_stage, 'changedAt', h.changed_at, 'source', h.source,
          'reasonCode', h.reason_code, 'reasonLabel', r.label, 'note', h.note,
          'author', case when a.id is null then null else jsonb_build_object('id', a.id, 'fullName', a.full_name) end) as j
        from public.lead_stage_history h
        left join public.lead_lost_reasons r on r.code = h.reason_code
        left join public.profiles a on a.id = h.changed_by
        where h.customer_id = p_customer
        order by h.changed_at desc, h.id desc
        limit 200
      ) x), '[]'::jsonb));
end $$;
revoke all on function public.lead_stage(uuid) from public, anon;
grant execute on function public.lead_stage(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Changing the stage (Sales)
-- ---------------------------------------------------------------------------
create or replace function public.lead_stage_set(p_customer uuid, p_stage text, p_reason_code text default null, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v public.customers := private.lock_accessible_customer(p_customer);
  v_role text;
  v_current text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_code text := nullif(btrim(coalesce(p_reason_code, '')), '');
  v_status text;
begin
  if p_stage is null or p_stage not in ('NEW_LEAD', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST') then
    raise exception 'VALIDATION_ERROR: Choose a stage from the list.' using errcode = 'P0001';
  end if;
  if p_stage = 'WON' then
    raise exception 'VALIDATION_ERROR: Won follows Accounts. Move the lead to Potential and send it to Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage not in ('LEAD', 'POTENTIAL', 'LOST') then
    raise exception 'CONFLICT: This customer has already been converted. Its stage follows Accounts and Support.' using errcode = 'P0001';
  end if;
  if v.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  select p.role::text into v_role from public.profiles p where p.id = v.owner_id;
  v_current := private.sales_stage_of(v.lifecycle_stage, v.lead_status, v.sales_stage, v_role);
  if p_stage = v_current then
    raise exception 'VALIDATION_ERROR: The lead is already in this stage.' using errcode = 'P0001';
  end if;
  if not (p_stage = any (private.sales_stage_next(v.lifecycle_stage, v_current))) then
    raise exception 'CONFLICT: A % cannot move to this stage from here.', lower(v.lifecycle_stage) using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 1000 then
    raise exception 'VALIDATION_ERROR: Keep the note under 1000 characters.' using errcode = 'P0001';
  end if;

  if p_stage = 'LOST' then
    if v_code is null or not exists (select 1 from public.lead_lost_reasons r where r.code = v_code and r.is_active) then
      raise exception 'VALIDATION_ERROR: Choose why the lead was lost.' using errcode = 'P0001';
    end if;
    if v_code = 'OTHER' and v_note is null then
      raise exception 'VALIDATION_ERROR: Say why the lead was lost.' using errcode = 'P0001';
    end if;
    if v.amount_received > 0 then
      raise exception 'CONFLICT: Money has been recorded for this lead. Accounts must handle it before it can be marked lost.' using errcode = 'P0001';
    end if;
  else
    v_code := null;
    if v.lifecycle_stage = 'LOST' and v_note is null then
      raise exception 'VALIDATION_ERROR: Say why the lead is being reopened.' using errcode = 'P0001';
    end if;
  end if;

  perform set_config('crm.stage_source', 'SALES', true);
  perform set_config('crm.stage_reason_code', coalesce(v_code, ''), true);
  perform set_config('crm.stage_note', coalesce(v_note, ''), true);
  if p_stage = 'LOST' then
    update public.customers set lifecycle_stage = 'LOST' where id = p_customer;
  else
    -- the stage and the status the lead form already shows move together (the status can only change while the customer is a lead)
    v_status := case
      when v.lifecycle_stage = 'POTENTIAL' then v.lead_status
      when p_stage in ('NEW_LEAD', 'ASSIGNED') then 'NEW'
      when p_stage in ('CONTACTED', 'PITCH_IN_PROGRESS') then 'CONTACTED'
      when v.lead_status = 'READY_TO_BUY' then 'READY_TO_BUY'
      else 'INTERESTED' end;
    update public.customers
       set sales_stage = p_stage,
           lifecycle_stage = case when v.lifecycle_stage = 'LOST' then 'LEAD' else v.lifecycle_stage end,
           lead_status = v_status
     where id = p_customer;
  end if;
  perform set_config('crm.stage_source', '', true);
  perform set_config('crm.stage_reason_code', '', true);
  perform set_config('crm.stage_note', '', true);

  perform private.log_customer_activity(p_customer, 'STAGE_CHANGED',
    format('Stage: %s to %s%s', initcap(replace(lower(v_current), '_', ' ')), initcap(replace(lower(p_stage), '_', ' ')),
           case when v_note is null then '' else ' · ' || left(v_note, 150) end));
  perform private.write_audit('LEAD_STAGE_CHANGED', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('from', v_current, 'to', p_stage, 'reason', v_code));
  return p_stage;
end $$;
revoke all on function public.lead_stage_set(uuid, text, text, text) from public, anon;
grant execute on function public.lead_stage_set(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- Support allocation, step 2 of 4: routing at the Accounts confirmation (it records the Support department; nobody is moved)
-- =============================================================================
-- WHY: step 1 (20270429000100) added the Sales-to-Support mapping and the per-customer assignment, but nothing used them. The agreed rule: when Accounts confirms
--   a customer's payment, the customer's Sales department's mapping IN FORCE AT THE ACTUAL CONFIRMATION TIME (customer_onboarding.accounts_confirmed_at) says which
--   Support department serves it. A customer confirmed before a mapping started keeps what it had; nothing is ever moved or re-routed.
--
-- WHAT THIS MIGRATION DOES (the only behaviour changes, each tested):
--   1. private.route_customer_support(customer): idempotent and safe to call twice; keeps an existing assignment; otherwise reads the latest mapping row of the
--      customer's Sales department that started on or before the confirmation time and records the customer's Support DEPARTMENT in customer_support_assignments
--      next to a snapshot of the Sales side, with one history row and one audit entry. It chooses no team, lead or member: the Support Department Head does,
--      by hand, as today. A Sales department with no mapping (or an "unmapped" row) is served by its own department, exactly as before.
--   2. public.confirm_accounts_payment: the latest body (20261011000200) with ONE added call, to the function above, just before it forwards the customer.
--   3. private.forward_to_consultant: the latest body (20261227000100) with two changes: (a) the Support Team Leads and Technical Consultants who are told are those of
--      the ASSIGNED Support department (the customer's own department when it has no assignment, as before); (b) when nobody of that department qualifies (today the
--      notice goes to nobody), the Support Department Head(s) are told, else the Support Operations Head, else the Super Admins. The Meta Verifier route and its
--      cross-department rule are unchanged.
--
-- WHAT IT DOES NOT DO: customers.department_id / team_id / owner_id are not written; no team, lead, member, ticket, onboarding stage, revenue or facet changes;
--   the hand-over functions, the Support desk and the policies are NOT changed (step 3). So do not map a Sales department to ANOTHER Support department on a live
--   database until step 3 is deployed: the customer would be recorded and announced there, but its people could not yet act on it.
-- Needs 20270429000100_support_allocation_schema.sql. Safe to run twice.
-- =============================================================================

do $$ begin
  if to_regclass('public.department_support_mapping') is null or to_regclass('public.customer_support_assignments') is null then
    raise exception 'Run 20270429000100_support_allocation_schema.sql first (the Support allocation tables do not exist yet).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. The routing function (called inside the Accounts confirmation, with the customer row already locked by the caller)
-- ---------------------------------------------------------------------------
create or replace function private.route_customer_support(p_customer uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v public.customers;
  o public.customer_onboarding;
  m public.department_support_mapping;
  v_existing uuid;
  v_support uuid;
  v_owner uuid;
  v_reason text;
  v_done integer;
begin
  -- already routed (a second call, a retry): keep it, change nothing
  select a.support_department_id into v_existing from public.customer_support_assignments a where a.customer_id = p_customer;
  if found then return v_existing; end if;

  select * into v from public.customers where id = p_customer;
  select * into o from public.customer_onboarding where customer_id = p_customer;
  -- routing happens only at the Accounts confirmation, with its real timestamp
  if v.id is null or o.customer_id is null or o.accounts_confirmed_at is null then return null; end if;

  select * into m from public.department_support_mapping d
   where d.sales_department_id = v.department_id and d.effective_from <= o.accounts_confirmed_at
   order by d.effective_from desc limit 1;
  v_support := coalesce(m.support_department_id, v.department_id);

  -- the seller: whoever acquired the customer, else the owner when the owner sits in a Sales team (a legacy customer owned by Support has no Sales owner on record)
  v_owner := coalesce(v.acquired_by,
                      (select p.id from public.profiles p join public.teams t on t.id = p.team_id where p.id = v.owner_id and t.division = 'SALES'));
  v_reason := case when m.support_department_id is not null and m.support_department_id <> v.department_id
                   then 'Served by another Support department (mapping version ' || m.version || ')'
                   when m.id is not null and m.support_department_id is null then 'Mapping removed: served by its own department (mapping version ' || m.version || ')'
                   when m.support_department_id = v.department_id then 'Mapped to its own department (mapping version ' || m.version || ')'
                   else 'No mapping: served by its own department' end;

  insert into public.customer_support_assignments
    (customer_id, sales_owner_id, sales_department_id, sales_team_id, support_department_id, mapping_id, assignment_type, confirmed_at)
  values (p_customer, v_owner, v.department_id, v.team_id, v_support, m.id, 'ROUTED', o.accounts_confirmed_at)
  on conflict (customer_id) do nothing;
  get diagnostics v_done = row_count;
  if v_done = 0 then
    select a.support_department_id into v_support from public.customer_support_assignments a where a.customer_id = p_customer;
    return v_support;
  end if;

  insert into public.customer_support_assignment_history (customer_id, new_department_id, mapping_id, source, reason, changed_by)
  values (p_customer, v_support, m.id, 'ROUTED', v_reason, (select private.my_id()));
  perform private.write_audit('SUPPORT_ROUTED', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('sales_department_id', v.department_id, 'support_department_id', v_support, 'mapping_id', m.id, 'mapping_version', m.version,
                       'confirmed_at', o.accounts_confirmed_at, 'reason', v_reason));
  return v_support;
end $$;
revoke all on function private.route_customer_support(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. confirm_accounts_payment: the latest body (20261011000200) plus ONE call to the routing, just before the customer is forwarded
-- ---------------------------------------------------------------------------
create or replace function public.confirm_accounts_payment(p_customer uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.customers;
  o public.customer_onboarding;
  v_note text := left(nullif(trim(coalesce(p_note, '')), ''), 1000);
begin
  if not private.is_accounts_staff() then
    raise exception 'FORBIDDEN: Only the Accounts department can confirm payments.' using errcode = '42501';
  end if;
  select * into v from public.customers where id = p_customer for update;
  select * into o from public.customer_onboarding where customer_id = p_customer for update;
  if v.id is null or o.customer_id is null or o.sent_to_accounts_at is null then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  if o.accounts_confirmed_at is not null then
    raise exception 'CONFLICT: This customer is already confirmed.' using errcode = 'P0001';
  end if;
  if v.lifecycle_stage <> 'ONBOARDING' then
    raise exception 'CONFLICT: This customer is not in onboarding.' using errcode = 'P0001';
  end if;

  update public.customer_payments
     set status = 'VERIFIED', verified_by = (select private.my_id()), verified_at = now()
   where customer_id = p_customer and status = 'PENDING';
  update public.customer_onboarding
     set accounts_confirmed_at = now(), accounts_confirmed_by = (select private.my_id()), accounts_note = v_note
   where customer_id = p_customer;
  perform private.sync_payment_totals(p_customer);
  update public.customers set accounts_owner_id = coalesce(accounts_owner_id, (select private.my_id()))
   where id = p_customer and amount_verified > 0 and amount_verified < coalesce(deal_amount, 0);
  perform private.log_customer_activity(p_customer, 'ACCOUNTS_CONFIRMED',
    format('Amount confirmed by Accounts (deal ₹%s, received ₹%s)', v.deal_amount, v.amount_received) || coalesce(' · ' || v_note, ''));
  perform private.write_audit('ACCOUNTS_CONFIRMED', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('deal_amount', v.deal_amount, 'amount_received', v.amount_received, 'note', v_note));
  perform private.notify(v.owner_id, 'ACCOUNTS_CONFIRMED', format('Confirmed by Accounts: %s', coalesce(v.company, v.name)),
    'Accounts confirmed the amount. The customer went to the Technical Consultant.', 'customer', p_customer);

  -- Support allocation: record which Support department serves this customer (the mapping in force at this confirmation)
  perform private.route_customer_support(p_customer);
  perform private.forward_to_consultant(p_customer, v, false);
end $$;
revoke all on function public.confirm_accounts_payment(uuid, text) from public, anon;
grant execute on function public.confirm_accounts_payment(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. forward_to_consultant: the latest body (20261227000100), told people are those of the ASSIGNED Support department; a fallback when nobody qualifies
-- ---------------------------------------------------------------------------
create or replace function private.forward_to_consultant(p_id uuid, v public.customers, v_again boolean)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v_recipient uuid;
  v_meta boolean := private.onboarding_route(p_id) = 'META';
  -- the Support department that serves this customer: its assignment, else its own department (as before)
  v_support uuid := coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = p_id), v.department_id);
  v_told integer := 0;
  v_title text := format(case when v_again then 'Re-verify: %s' else 'New customer to verify: %s' end, coalesce(v.company, v.name));
  v_body text := case when v_again then 'Sales fixed the items you sent back.' else 'Accounts confirmed the amount. The customer''s details and documents are ready for verification.' end;
begin
  if v_meta and not exists (select 1 from public.profiles p
                             where p.status = 'ACTIVE' and p.is_meta_verifier and private.verifier_covers(p.id, v.department_id)) then
    raise exception 'CONFLICT: No active Meta Verifier verifies for this department yet. Ask the Super Admin or the Operations Head to add this department to a Meta Verifier.' using errcode = 'P0001';
  end if;
  update public.customer_onboarding
     set stage = 'SETUP', forwarded_to_support_at = now(), forwarded_by = (select private.my_id()),
         returned_at = null, returned_by = null, return_note = null
   where customer_id = p_id;
  perform private.log_customer_activity(p_id, 'FORWARDED_TO_SUPPORT',
    case when v_again then 'Fixed and sent again to the ' else 'Sent to the ' end || case when v_meta then 'Meta Verifier' else 'Technical Consultant' end || case when v_again then '' else ' for verification' end);
  perform private.write_audit('ONBOARDING_FORWARDED', 'customer', p_id, v.department_id, v.team_id,
    jsonb_build_object('resubmitted', coalesce(v_again, false), 'route', case when v_meta then 'META' else 'TECHNICAL' end));

  for v_recipient in
    -- the Support department's Team Leads and (other route) Technical Consultants
    select p.id from public.profiles p join public.teams t on t.id = p.team_id
    where p.status = 'ACTIVE' and t.division = 'SUPPORT' and p.department_id = v_support
      and ((not v_meta and p.is_technical_consultant) or p.role = 'TEAM_HEAD')
    union
    -- every Meta Verifier who verifies for the customer's department, wherever they are placed
    select p.id from public.profiles p
    where v_meta and p.status = 'ACTIVE' and p.is_meta_verifier and private.verifier_covers(p.id, v.department_id)
  loop
    v_told := v_told + 1;
    perform private.notify(v_recipient, 'ONBOARDING_FORWARDED', v_title, v_body, 'customer', p_id);
  end loop;

  -- nobody qualifies (no Team Lead or Technical Consultant yet): the Support Department Head, else the Support Operations Head, else the Super Admins
  if v_told = 0 then
    for v_recipient in
      select r.profile_id from private.handover_head_recipients(v_support) r
      union
      select q.id from (select private.operations_owner_for(v_support, 'SUPPORT') as id) q
       where q.id is not null and not exists (select 1 from private.handover_head_recipients(v_support))
    loop
      v_told := v_told + 1;
      perform private.notify(v_recipient, 'ONBOARDING_FORWARDED', v_title, v_body, 'customer', p_id);
    end loop;
  end if;
  if v_told = 0 then
    for v_recipient in select s from private.super_admin_ids() s loop
      perform private.notify(v_recipient, 'ONBOARDING_FORWARDED', v_title, v_body, 'customer', p_id);
    end loop;
  end if;
end $function$;
revoke all on function private.forward_to_consultant(uuid, public.customers, boolean) from public, anon, authenticated;

-- =============================================================================
-- Fixture helpers for the payment workflow (migration 20270406000200).
-- Sales can no longer start onboarding by itself, and a lead is sent to Accounts only when it is Ready to buy and a payment proof exists. Many suites
-- only need a customer in that state, so these helpers do the preparation (as the database owner) and then call the REAL function as the signed-in person.
-- The checks of the new rules themselves are in payment_workflow_test.sql, which calls the real functions directly.
-- =============================================================================

-- what Sales has to do before the button works: mark the lead Ready to buy and upload a proof; then the real send
create function test.send_accounts(p_customer uuid, p_amount numeric, p_note text default null, p_basis text default 'INCLUSIVE')
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  update public.customers set lead_status = 'READY_TO_BUY' where id = p_customer and lifecycle_stage = 'LEAD' and lead_status <> 'READY_TO_BUY';
  insert into public.payment_proof_files (customer_id, uploader_id, source, file_name, mime_type, size_bytes, status, storage_path, storage_provider)
  select p_customer, private.my_id(), 'SALES', 'proof.png', 'image/png', 1000, 'READY', 'test/' || gen_random_uuid(), 'SUPABASE'
   where private.my_id() is not null and exists (select 1 from public.customers c where c.id = p_customer)
     and not exists (select 1 from public.payment_proof_files f where f.customer_id = p_customer and f.status = 'READY' and f.request_id is null and f.source = 'SALES');
  return public.send_lead_to_accounts(p_customer, p_amount, p_note, p_basis);
end $$;

-- the old "Confirm & start onboarding" (removed from the product): only for fixtures that need a customer already in onboarding
CREATE OR REPLACE FUNCTION test.start_onboarding(p_id uuid, p_amount_received numeric, p_payment_method text, p_target_handover date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers := private.lock_accessible_customer(p_id);
  v_received numeric;
begin
  if v.lifecycle_stage <> 'POTENTIAL' then
    raise exception 'CONFLICT: Only potential customers can start onboarding.' using errcode = 'P0001';
  end if;
  if p_payment_method is null or p_payment_method not in ('UPI', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Select how the customer paid.' using errcode = 'P0001';
  end if;
  if coalesce(p_amount_received, 0) <> trunc(coalesce(p_amount_received, 0)) then
    raise exception 'VALIDATION_ERROR: Enter the amount received in whole rupees (no paise).' using errcode = 'P0001';
  end if;
  v_received := v.amount_received + coalesce(p_amount_received, 0);
  if v_received <= 0 then
    raise exception 'VALIDATION_ERROR: Record the payment received before starting onboarding.' using errcode = 'P0001';
  end if;
  if v_received > v.deal_amount then
    raise exception 'VALIDATION_ERROR: Amount received cannot exceed the deal amount (₹%).', v.deal_amount using errcode = 'P0001';
  end if;

  if coalesce(p_amount_received, 0) > 0 then
    insert into public.customer_payments (customer_id, payment_type, amount, method, status, source, recorded_by)
    values (p_id, case when v_received >= v.deal_amount then 'FULL' else 'PART' end, p_amount_received, p_payment_method,
            'PENDING', 'SALES', (select private.my_id()));
  end if;
  update public.customers set lifecycle_stage = 'ONBOARDING' where id = p_id;
  insert into public.customer_onboarding (customer_id, stage, payment_method, started_by, target_handover_date)
  values (p_id, 'COLLECT_REQUIREMENTS', p_payment_method, (select private.my_id()), p_target_handover)
  on conflict (customer_id) do update
    set stage = 'COLLECT_REQUIREMENTS', payment_method = excluded.payment_method,
        started_at = now(), started_by = excluded.started_by, target_handover_date = excluded.target_handover_date;
  perform private.sync_payment_totals(p_id);
  perform private.refresh_onboarding_progress(p_id);

  perform private.log_customer_activity(p_id, 'PAYMENT_CONFIRMED',
    format('Payment ₹%s recorded (%s)', v_received, replace(p_payment_method, '_', ' ')));
  perform private.log_customer_activity(p_id, 'MOVED_TO_ONBOARDING', 'Moved from Potential to Onboarding');
  perform private.write_audit('CUSTOMER_STAGE_CHANGED', 'customer', p_id, v.department_id, v.team_id,
    jsonb_build_object('from', 'POTENTIAL', 'to', 'ONBOARDING', 'amount_received', v_received, 'method', p_payment_method));
end $function$;

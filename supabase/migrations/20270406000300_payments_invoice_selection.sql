-- =============================================================================
-- Create an invoice from the payments that were recorded (SALES-011).
--
-- "Generate invoice" on one verified payment stays. "Create Invoice" now works from the recorded payments too: Accounts selects one or SEVERAL verified
-- payments of the customer that have no invoice yet, and ONE invoice is made for all of them (a customer who pays in parts but wants a single invoice).
-- Nothing is invoiced that was not received: only verified payments can be selected, and the existing cap (all invoices together may not be worth more
-- than the verified money) still applies. One payment is still on at most one invoice (payment_invoices keeps its key on the payment); an invoice
-- may now cover several payments. Cancelling that invoice frees all of its payments. Safe to run twice. Nothing is deleted.
-- =============================================================================

alter table public.payment_invoices drop constraint if exists payment_invoices_invoice_id_key;
create index if not exists payment_invoices_invoice_idx on public.payment_invoices (invoice_id);

CREATE OR REPLACE FUNCTION private.issue_payments_invoice(p_payments uuid[], p_customer jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pay public.customer_payments;
  v_ids uuid[];
  v_n integer;
  v_sum numeric;
  v_ptype text;
  v_method text;
  v_ref text;
  v_paid_at timestamptz;
  v_invoiced integer;
  v_invoices integer;
  c public.customers;
  inv public.member_invoices;
  existing uuid;
  pre jsonb;
  bill jsonb;
  v_rate numeric;
  v_base numeric;
  v_date date;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_part text;
  v_payload jsonb;
  v_res jsonb;
  v_paid_on date;
  v_what text;
  ser public.part_payment_invoice_series;
  v_type text;
  v_forced text;
begin
  perform private.require_accounts_staff();
  select array_agg(distinct x) into v_ids from unnest(coalesce(p_payments, '{}'::uuid[])) x where x is not null;
  v_n := coalesce(cardinality(v_ids), 0);
  if v_n < 1 then
    raise exception 'VALIDATION_ERROR: Select the payment (or payments) this invoice is for.' using errcode = 'P0001';
  end if;
  if v_n > 20 then
    raise exception 'VALIDATION_ERROR: Select at most 20 payments for one invoice.' using errcode = 'P0001';
  end if;
  select * into pay from public.customer_payments where id = v_ids[1];
  if pay.id is null or not private.accounts_can_invoice(pay.customer_id) then
    raise exception 'NOT_FOUND: Payment not found.' using errcode = 'P0001';
  end if;
  -- one customer at a time (the same lock the invoice function takes), then a repeated request finds the invoice that was made
  select * into c from public.customers where id = pay.customer_id for update;
  if (select count(*) from public.customer_payments p where p.id = any (v_ids) and p.customer_id = c.id) <> v_n then
    raise exception 'VALIDATION_ERROR: Choose payments of one customer.' using errcode = 'P0001';
  end if;
  select count(*), count(distinct pi.invoice_id) into v_invoiced, v_invoices from public.payment_invoices pi where pi.payment_id = any (v_ids);
  if v_invoiced > 0 then
    -- the same selection asked again returns the invoice that was made; a selection that is partly invoiced is refused
    select pi.invoice_id into existing from public.payment_invoices pi where pi.payment_id = any (v_ids) limit 1;
    if v_n = 1 or (v_invoiced = v_n and v_invoices = 1 and (select count(*) from public.payment_invoices pi where pi.invoice_id = existing) = v_n) then
      select * into inv from public.member_invoices where id = existing;
      return private.invoice_json(inv) || jsonb_build_object('replayed', true);
    end if;
    raise exception 'CONFLICT: Some of the selected payments already have an invoice. Select only payments without an invoice.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.customer_payments p where p.id = any (v_ids) and p.status <> 'VERIFIED') then
    raise exception 'CONFLICT: Verify the payment first. The paid invoice is made for a verified payment.' using errcode = 'P0001';
  end if;
  select sum(p.amount), max(p.paid_at), case when bool_or(p.payment_type = 'PART') then 'PART' else 'FULL' end,
         (array_agg(p.method order by p.paid_at desc, p.recorded_at desc))[1],
         left(nullif(string_agg(distinct nullif(btrim(coalesce(p.reference, '')), ''), ', '), ''), 120)
    into v_sum, v_paid_at, v_ptype, v_method, v_ref
    from public.customer_payments p where p.id = any (v_ids);
  -- what the invoice is made from is the selection as a whole: its money, its latest date, its method and references
  pay.amount := v_sum; pay.paid_at := v_paid_at; pay.payment_type := v_ptype; pay.method := v_method; pay.reference := v_ref;
  if coalesce(c.deal_amount, 0) <= 0 then
    raise exception 'CONFLICT: This customer has no agreed amount, so no invoice can be made for the payment.' using errcode = 'P0001';
  end if;

  -- the order's GST rate (an agreement that excludes GST has it chosen once by Accounts; an older one that includes GST used 18%)
  if c.agreed_amount is not null and c.agreed_tax_basis = 'EXCLUSIVE' then
    v_rate := c.order_gst_rate;
    if v_rate is null then
      raise exception 'VALIDATION_ERROR: Choose the GST rate for this order first (on the Payment confirmation page). The invoice uses it.' using errcode = 'P0001';
    end if;
  else
    v_rate := 18;
  end if;
  -- the invoice is worth the money received, or as near below it as paise rounding allows
  v_base := private.invoice_base_for_total(pay.amount, v_rate);
  if v_base is null or v_base <= 0 then
    raise exception 'VALIDATION_ERROR: This payment is too small to invoice.' using errcode = 'P0001';
  end if;

  -- the customer's billing details, as the invoice form would fill them in, plus what Accounts typed with this click
  pre := public.accounts_invoice_prefill(c.id, 'SERVICES');
  bill := private.payment_invoice_billing(c.id, pre, p_customer);
  if jsonb_array_length(bill -> 'missing') > 0 then
    select string_agg(x, ' and ') into v_what from jsonb_array_elements_text(bill -> 'missing') x;
    raise exception 'VALIDATION_ERROR: The invoice needs the customer''s billing % (not on the customer record yet). Enter it and make the invoice again.', v_what
      using errcode = 'P0001';
  end if;
  select string_agg(distinct l ->> 'particulars', ', ') into v_part from jsonb_array_elements(coalesce(pre -> 'lines', '[]'::jsonb)) l;
  v_part := coalesce(nullif(btrim(v_part), ''), 'Services');
  if v_n > 1 then
    v_part := left(v_part, 440) || format(' - %s payments', v_n);
  elsif pay.payment_type = 'PART' then
    v_part := left(v_part, 470) || ' - part payment';
  else
    v_part := left(v_part, 500);
  end if;
  v_date := least(greatest((pay.paid_at at time zone 'Asia/Kolkata')::date, date '2017-07-01'), v_today);
  v_payload := jsonb_build_object(
    'customerId', c.id, 'purpose', 'SERVICES', 'invoiceDate', v_date::text,
    'orderNumber', pre ->> 'orderNumber', 'terms', pre ->> 'terms',
    'taxTreatment', bill ->> 'taxTreatment',
    'customer', bill -> 'customer',
    'lines', jsonb_build_array(jsonb_build_object('particulars', v_part, 'hsnSac', '998313', 'quantity', '1 Nos', 'serviceCode', null,
                                                  'baseAmount', v_base, 'taxRate', v_rate)));

  -- Part payments of one order share one invoice number with a running suffix: GST/26-27/014-1, GST/26-27/014-2 ... The first PART payment
  -- invoiced from now on takes a fresh number of the series as the order's base; every later payment invoice of that order (part or the final
  -- full one) takes the base with the next suffix. A single full payment keeps an ordinary number. Each document still has its own number.
  ser := null;
  select * into ser from public.part_payment_invoice_series where customer_id = c.id for update;
  if ser.customer_id is null and pay.payment_type = 'PART' then
    v_type := case when v_rate > 0 then 'GST' else 'NON_GST' end;
    insert into public.part_payment_invoice_series (customer_id, base_number, invoice_type, last_suffix, created_by)
    values (c.id, private.take_invoice_number(v_type, v_date), v_type, 0, (select private.my_id()))
    returning * into ser;
  end if;
  v_forced := null;
  if ser.customer_id is not null then
    update public.part_payment_invoice_series set last_suffix = last_suffix + 1, updated_at = now() where customer_id = c.id returning * into ser;
    v_forced := ser.base_number || '-' || ser.last_suffix;
    -- a GST invoice number may have at most 16 characters (Rule 46); a non-GST one up to 20
    if length(v_forced) > (array[16, 20])[(ser.invoice_type <> 'GST')::int + 1] then
      raise exception 'CONFLICT: The invoice number % would be longer than allowed. Ask the administrator.', v_forced using errcode = 'P0001';
    end if;
  end if;

  -- the invoice function does the checks and the saving; the flag tells the cap to measure it against the money received
  perform set_config('amuwa.payment_invoice', 'on', true);
  perform set_config('amuwa.forced_invoice_number', coalesce(v_forced, ''), true);
  begin
    -- a new request each time: a payment whose invoice was cancelled is invoiced again (the payment_invoices row is what makes a repeated click idempotent)
    v_res := public.accounts_issue_invoice(gen_random_uuid(), v_payload);
  exception when others then
    perform set_config('amuwa.payment_invoice', 'off', true);
    perform set_config('amuwa.forced_invoice_number', '', true);
    raise;
  end;
  perform set_config('amuwa.payment_invoice', 'off', true);
  perform set_config('amuwa.forced_invoice_number', '', true);
  select * into inv from public.member_invoices where id = (v_res ->> 'id')::uuid;
  insert into public.payment_invoices (payment_id, invoice_id, customer_id, created_by) select x, inv.id, c.id, (select private.my_id()) from unnest(v_ids) x;

  -- paid by that payment: the paid stage (PDF, e-mail, WhatsApp) follows
  v_paid_on := (pay.paid_at at time zone 'Asia/Kolkata')::date;
  update public.member_invoices set status = 'Paid', paid_at = coalesce(paid_at, now()), status_source = 'MANUAL' where id = inv.id returning * into inv;
  update public.generated_invoices
     set payment_method = pay.method, payment_reference = pay.reference,
         payment_note = case when v_n > 1 then format('Paid invoice for %s payments received up to %s', v_n, to_char(v_paid_on, 'DD Mon YYYY')) else 'Paid invoice for the payment received on ' || to_char(v_paid_on, 'DD Mon YYYY') end,
         payment_paid_on = v_date, paid_order_confirmed = c.amount_verified
   where invoice_id = inv.id;
  perform private.log_customer_activity(c.id, 'INVOICE_PAYMENT_CONFIRMED', format('Paid invoice %s made for %s of %s', inv.invoice_number, case when v_n > 1 then v_n || ' payments' else 'the payment' end, private.rupees(pay.amount)));
  perform private.write_audit('INVOICE_PAYMENT_CONFIRMED', 'invoice', inv.id, c.department_id, c.team_id,
    jsonb_build_object('customer_id', c.id, 'number', inv.invoice_number, 'total', inv.amount, 'payment_id', v_ids[1], 'payment_ids', to_jsonb(v_ids), 'method', pay.method, 'ledger', 'CUSTOMER'));
  perform private.notify(c.owner_id, 'INVOICE_PAID', format('Paid invoice: %s', coalesce(c.company, c.name)),
    format('Accounts made the paid invoice %s (%s) for %s of %s.', inv.invoice_number, private.rupees(inv.amount), case when v_n > 1 then v_n || ' payments' else 'a payment' end, private.rupees(pay.amount)), 'customer', c.id);
  select * into inv from public.member_invoices where id = inv.id;
  return private.invoice_json(inv) || jsonb_build_object('replayed', false);
end $function$;
revoke all on function private.issue_payments_invoice(uuid[], jsonb) from public, anon, authenticated;


-- the old single-payment entry point is the same function with one payment (same messages, same numbering)
CREATE OR REPLACE FUNCTION public.accounts_issue_payment_invoice_billed(p_payment uuid, p_customer jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.issue_payments_invoice(array[p_payment], p_customer)
$function$;

CREATE OR REPLACE FUNCTION public.accounts_issue_payments_invoice(p_payments uuid[], p_customer jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.issue_payments_invoice(p_payments, p_customer)
$function$;
revoke all on function public.accounts_issue_payments_invoice(uuid[], jsonb) from public, anon;
grant execute on function public.accounts_issue_payments_invoice(uuid[], jsonb) to authenticated;
revoke all on function public.accounts_issue_payment_invoice_billed(uuid, jsonb) from public, anon;
grant execute on function public.accounts_issue_payment_invoice_billed(uuid, jsonb) to authenticated;

-- cancelling an invoice that covers several payments frees all of them (it used to read one payment)
CREATE OR REPLACE FUNCTION public.accounts_cancel_invoice(p_invoice uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g public.generated_invoices;
  inv public.member_invoices;
  c public.customers;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 500);
  v_payments uuid[];
begin
  perform private.require_accounts_staff();
  select * into g from public.generated_invoices where invoice_id = p_invoice;
  if g.invoice_id is null or not private.accounts_can_invoice(g.customer_id) then
    raise exception 'NOT_FOUND: Invoice not found.' using errcode = 'P0001';
  end if;
  if not private.is_accounts_manager() then
    raise exception 'FORBIDDEN: Only an Accounts team lead or head can cancel an invoice.' using errcode = '42501';
  end if;
  -- one customer at a time, as every invoice and payment action
  select * into c from public.customers where id = g.customer_id for update;
  select * into g from public.generated_invoices where invoice_id = p_invoice for update;
  select * into inv from public.member_invoices where id = p_invoice;
  if g.cancelled_at is not null then
    return private.invoice_json(inv) || jsonb_build_object('replayed', true);
  end if;
  if g.payment_ledger is distinct from 'CUSTOMER' then
    raise exception 'CONFLICT: Only an invoice of the agreed services can be cancelled here.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 5 then
    raise exception 'VALIDATION_ERROR: Give the reason for cancelling this invoice (at least 5 characters).' using errcode = 'P0001';
  end if;

  update public.generated_invoices set payment_ledger = 'CANCELLED', cancelled_at = now(), cancelled_by = (select private.my_id()), cancel_reason = v_reason
   where invoice_id = g.invoice_id;
  update public.member_invoices set status = 'Cancelled', status_source = 'MANUAL' where id = g.invoice_id returning * into inv;
  -- the payment it was made for is free to be invoiced again
  -- (an invoice may cover several payments: every one of them is freed)
  with gone as (delete from public.payment_invoices where invoice_id = g.invoice_id returning payment_id)
  select array_agg(payment_id) into v_payments from gone;
  -- a message not sent yet is not sent
  update public.invoice_whatsapp_dispatches set status = 'SKIPPED', detail = 'The invoice was cancelled.', locked_until = null, updated_at = now()
   where invoice_id = g.invoice_id and status in ('PENDING', 'RETRY');
  -- the order's total follows what is still invoiced
  perform private.sync_order_payable(c.id);
  perform private.sync_payment_totals(c.id);
  perform private.log_customer_activity(c.id, 'INVOICE_CANCELLED', format('Invoice %s (%s) cancelled: %s', g.invoice_number, private.rupees(g.total_amount), v_reason));
  perform private.write_audit('INVOICE_CANCELLED', 'invoice', g.invoice_id, c.department_id, c.team_id,
    jsonb_build_object('customer_id', c.id, 'number', g.invoice_number, 'total', g.total_amount, 'payment_id', v_payments[1], 'payment_ids', to_jsonb(v_payments), 'reason', v_reason));
  return private.invoice_json(inv) || jsonb_build_object('replayed', false);
end $function$;

notify pgrst, 'reload schema';

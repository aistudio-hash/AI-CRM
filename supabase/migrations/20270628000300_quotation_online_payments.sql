-- =============================================================================
-- Online payment of an accepted quotation (Razorpay Payment Gateway). docs/QUOTATION_PAYMENTS.md
--
-- The client accepts on /proposal/<token> and pays there. This migration keeps ONE row per payment attempt of an accepted answer, decides the
-- amount (never the browser), and, once the server has seen the captured payment at Razorpay, books it with the EXISTING Accounts functions:
--   accounts_set_order_gst, accounts_record_payment (verified), issue_payments_invoice (the paid invoice, its number and its series),
--   accounts_confirm_and_return (customer onboarding). A customer who already has an order gets an ADDITIONAL invoice and its payment.
-- So income, incentives, invoice files, e-mail, WhatsApp and onboarding are the ones that exist: there is no second ledger.
--
-- Nothing is offered to clients until (1) the server has Razorpay keys and (2) somebody chose the Accounts member automatic payments are
-- booked under (quotation_payment_settings). Not connected to RazorpayX payouts (20270125000100). Additive; safe to run twice.
-- =============================================================================

create table if not exists public.quotation_payment_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  actor_id uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.quotation_payment_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.quotation_payments (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.quotation_proposals (id) on delete restrict,
  response_id uuid not null references public.quotation_proposal_responses (id) on delete restrict,
  quotation_id uuid not null references public.ba_quotations (id) on delete restrict,
  quotation_no text not null,
  version integer not null,
  customer_id uuid not null references public.customers (id) on delete restrict,
  owner_id uuid references public.profiles (id) on delete set null,
  mode text not null check (mode in ('TEST', 'LIVE')),
  amount numeric(14, 0) not null check (amount > 0),            -- whole rupees: what Razorpay is asked to collect
  payable numeric(14, 2) not null,                              -- the accepted total before rounding to whole rupees
  gst_rate numeric(5, 2) not null,
  taxable numeric(14, 2) not null,
  lines jsonb not null,                                         -- the invoice's lines (name, quantity, amount before GST after discounts)
  billing jsonb not null default '{}'::jsonb,                   -- what the client typed because the CRM did not have it
  status text not null default 'OPEN' check (status in ('OPEN', 'PAID', 'SUPERSEDED')),
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  method text,
  paid_at timestamptz,
  last_state text check (last_state in ('PENDING', 'FAILED', 'CANCELLED')),   -- the last attempt that did not (yet) succeed
  last_error text check (length(last_error) <= 300),
  checked_at timestamptz,
  book_status text check (book_status in ('PENDING', 'DONE', 'FAILED', 'DUPLICATE')),
  book_error text check (length(book_error) <= 500),
  book_attempts integer not null default 0,
  customer_payment_id uuid references public.customer_payments (id) on delete set null,
  invoice_id uuid references public.member_invoices (id) on delete set null,
  onboarding text check (length(onboarding) <= 500),
  deliver_attempts integer not null default 0,
  delivered_try_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists quotation_payments_one_open on public.quotation_payments (proposal_id) where status = 'OPEN';
create index if not exists quotation_payments_proposal_idx on public.quotation_payments (proposal_id, created_at desc);
create index if not exists quotation_payments_status_idx on public.quotation_payments (status, updated_at desc);
create index if not exists quotation_payments_customer_idx on public.quotation_payments (customer_id);
create index if not exists quotation_payments_invoice_idx on public.quotation_payments (invoice_id);

-- the history: every signed event and every answer of Razorpay, each once
create table if not exists public.quotation_payment_events (
  id bigint generated always as identity primary key,
  payment_row uuid not null references public.quotation_payments (id) on delete cascade,
  event_key text not null unique check (length(event_key) <= 200),
  kind text not null check (kind in ('ORDER_CREATED', 'CAPTURED', 'PENDING', 'FAILED', 'CANCELLED', 'MISMATCH', 'DUPLICATE', 'BOOKED', 'BOOK_FAILED')),
  source text not null check (source in ('SERVER', 'CHECKOUT', 'WEBHOOK', 'CHECK')),
  razorpay_payment_id text,
  amount_paise bigint,
  detail text check (length(detail) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists quotation_payment_events_row_idx on public.quotation_payment_events (payment_row, id);

alter table public.quotation_payment_settings enable row level security;
alter table public.quotation_payments enable row level security;
alter table public.quotation_payment_events enable row level security;
revoke all on public.quotation_payment_settings, public.quotation_payments, public.quotation_payment_events from public, anon, authenticated;

-- the quotation's "Paid": its status stays Accepted (reports read it), paid_at says it was paid online and verified
alter table public.ba_quotations add column if not exists paid_at timestamptz;

-- ---------------------------------------------------------------------------------------------------------------- existing functions, one line changed in each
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
    -- an online quotation payment (20270628000300) brings the quotation's own lines, already worth this payment; the flag is set inside that function only
    'lines', coalesce(nullif(current_setting('amuwa.payment_invoice_lines', true), '')::jsonb,
                      jsonb_build_array(jsonb_build_object('particulars', v_part, 'hsnSac', '998313', 'quantity', '1 Nos', 'serviceCode', null,
                                                  'baseAmount', v_base, 'taxRate', v_rate))));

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
end $function$
;

CREATE OR REPLACE FUNCTION public.proposal_public_view(p_token text, p_count boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_offer jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  -- an accepted proposal stays open after its deadline: the client comes back to pay or for the invoice (20270628000300)
  if p.expires_at < now() and not (p.response = 'ACCEPTED' and p.response_version = p.version) then
    -- only the name and the Business Associate, so the client knows whom to ask for a new one
    return jsonb_build_object('expired', true, 'expiresAt', p.expires_at, 'business', v.snapshot -> 'business', 'theme', v.snapshot -> 'theme', 'associate', v.snapshot -> 'associate');
  end if;
  if coalesce(p_count, true) then
    update public.quotation_proposals set view_count = view_count + 1, last_viewed_at = now() where id = p.id;
  end if;
  -- the offers' package and service codes are internal: the client answers with each offer's key
  -- the client's first visit starts the automatic offer (once per proposal; never after the Business Associate decided)
  if coalesce(p_count, true) then p := private.proposal_auto_offer(p); end if;
  v_offer := private.proposal_offer_live(p);
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'
             || jsonb_build_object('offerEligible', v_offer is not null and coalesce(private.proposal_item_cap(o ->> 'packageId', o ->> 'serviceCode', 0) >= (v_offer ->> 'pct')::numeric, false))), '[]'::jsonb)
             from jsonb_array_elements(private.proposal_client_offers(p, v)) o))
    -- the Business Associate's offer while it lasts (null after its deadline), and which quotation lines it applies to, in the page's order
    || jsonb_build_object('offer', case when v_offer is not null then v_offer || jsonb_build_object('lines', (select coalesce(jsonb_agg(
             coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= (v_offer ->> 'pct')::numeric, false) order by (i ->> 'position')::int), '[]'::jsonb)
             from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = v.quotation_id)) end)
    -- the agreed price of this version (a counteroffer or an accepted request, 20270607000200) without its internal codes, and the conversation
    || jsonb_build_object('negotiated', case when v.snapshot ? 'negotiated' then (v.snapshot -> 'negotiated') || jsonb_build_object('addons',
         (select coalesce(jsonb_agg(a - 'packageId' - 'serviceCode'), '[]'::jsonb) from jsonb_array_elements(v.snapshot -> 'negotiated' -> 'addons') a)) end,
         'negotiation', private.negotiation_public(p.id))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $function$
;

CREATE OR REPLACE FUNCTION private.ba_quotation_row(q ba_quotations)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', q.id, 'contactId', q.contact_id, 'number', q.quotation_no, 'revision', q.revision, 'status', q.status, 'total', q.total,
    'aiGenerated', q.ai_generated, 'reviewed', q.reviewed_at is not null, 'createdAt', q.created_at, 'updatedAt', q.updated_at, 'finalizedAt', q.finalized_at,
    'validUntil', q.valid_until, 'paidAt', q.paid_at, 'hasPdf', q.pdf_path is not null and q.status = 'FINAL', 'createdBy', (select p.full_name from public.profiles p where p.id = q.created_by))
$function$
;

CREATE OR REPLACE FUNCTION private.proposal_json(p quotation_proposals)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', p.id, 'quotationNo', p.quotation_no, 'quotationId', p.quotation_id, 'publishedQuotationId', p.published_quotation_id,
    'customerId', p.customer_id, 'contactId', p.contact_id, 'token', p.token, 'version', p.version,
    'insights', p.insights, 'insightsApproved', p.insights_approved_at is not null, 'insightsApprovedAt', p.insights_approved_at,
    'theme', p.theme, 'themeSource', p.theme_source,
    'lifecycle', case when p.version = 0 then 'DRAFT' else 'PUBLISHED' end,
    'publishedAt', p.published_at, 'firstPublishedAt', p.first_published_at, 'expiresAt', p.expires_at, 'expired', p.expires_at is not null and p.expires_at < now(),
    'sentAt', p.sent_at, 'viewCount', p.view_count, 'lastViewedAt', p.last_viewed_at,
    'response', p.response, 'responseVersion', p.response_version, 'responseNote', p.response_note, 'responseAt', p.response_at,
    'state', case when p.version = 0 then 'DRAFT'
                  when p.expires_at < now() and p.response <> 'ACCEPTED' then 'EXPIRED'
                  when p.response = 'ACCEPTED' then 'ACCEPTED'
                  when p.response = 'CHANGES_REQUESTED' then 'CHANGES_REQUESTED'
                  when p.view_count > 0 then 'VIEWED'
                  -- the latest WhatsApp message of the link failed for good (after its retries) and the client has not opened it
                  when (select w.status from public.proposal_whatsapp_dispatches w where w.proposal_id = p.id order by w.created_at desc limit 1) = 'FAILED' then 'DELIVERY_FAILED'
                  when p.sent_at is not null then 'SENT'
                  else 'PUBLISHED' end,
    'client', (select jsonb_build_object('name', l.name, 'company', l.company, 'city', l.city, 'businessCategory', l.business_category) from public.customers l where l.id = p.customer_id),
    'total', (select q.total from public.ba_quotations q where q.id = coalesce(p.published_quotation_id, p.quotation_id)),
    'whatsapp', (select jsonb_build_object('status', w.status, 'detail', w.detail, 'attempts', w.attempts, 'recipient', w.recipient_masked, 'version', w.version, 'updatedAt', w.updated_at)
                   from public.proposal_whatsapp_dispatches w where w.proposal_id = p.id order by w.created_at desc limit 1),
    'paidAt', (select min(x.paid_at) from public.quotation_payments x where x.proposal_id = p.id and x.status = 'PAID'),
    'isMine', p.owner_id = private.my_id(),
    'updatedAt', p.updated_at)
$function$
;

-- ---------------------------------------------------------------------------------------------------------------- who books, and what to charge
-- The Accounts member automatic payments are booked under, or null when none is chosen or they cannot act any more.
create or replace function private.qpay_actor() returns uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.quotation_payment_settings s join public.profiles p on p.id = s.actor_id join public.departments d on d.id = p.department_id
   where s.id and s.enabled and p.status = 'ACTIVE' and d.slug = 'accounts'
$$;
revoke all on function private.qpay_actor() from public, anon, authenticated;

create or replace function private.qpay_event(p_row uuid, p_key text, p_kind text, p_source text, p_payment text, p_paise bigint, p_detail text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into public.quotation_payment_events (payment_row, event_key, kind, source, razorpay_payment_id, amount_paise, detail)
  values (p_row, left(p_key, 200), p_kind, p_source, left(p_payment, 60), p_paise, left(p_detail, 500)) on conflict (event_key) do nothing;
  return found;
end $$;
revoke all on function private.qpay_event(uuid, text, text, text, text, bigint, text) from public, anon, authenticated;

-- The money of an accepted answer: the total the database worked out when the client accepted (offer, negotiated price, added services, GST), in
-- whole rupees as every CRM payment is, and the invoice's lines, whose sum with GST is exactly that amount or a paisa below it.
create or replace function private.qpay_figures(r public.quotation_proposal_responses)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q public.ba_quotations;
  v public.quotation_proposal_versions;
  v_neg jsonb;
  v_payable numeric;
  v_amount numeric;
  v_rate numeric;
  v_rates integer;
  v_raw jsonb;
  v_sum numeric;
  v_base numeric;
  v_lines jsonb := '[]'::jsonb;
  v_left numeric;
  v_part numeric;
  v_note text;
  e jsonb;
  i integer := 0;
  n integer;
begin
  select * into q from public.ba_quotations where id = r.quotation_id;
  select * into v from public.quotation_proposal_versions where proposal_id = r.proposal_id and version = r.version;
  v_neg := v.snapshot -> 'negotiated';
  v_payable := coalesce(r.payable_total, (v_neg ->> 'total')::numeric, q.total);
  v_amount := round(v_payable);
  if v_amount < 1 then raise exception 'CONFLICT: There is nothing to pay for this quotation.' using errcode = 'P0001'; end if;
  -- the services: the quotation's lines after their own discount and the offer they took, and the ones the client added
  select jsonb_agg(x.l order by x.ord) into v_raw from (
    select (it ->> 'position')::int as ord, jsonb_build_object('name', it ->> 'name', 'plan', nullif(it ->> 'planLabel', ''), 'qty', (it ->> 'quantity')::numeric,
             'code', it ->> 'serviceCode', 'net', (it ->> 'taxable')::numeric
               * case when r.offer_pct is not null and private.proposal_item_cap(it ->> 'packageId', it ->> 'serviceCode', (it ->> 'discountPct')::numeric) >= r.offer_pct then 1 - r.offer_pct / 100 else 1 end,
             'rate', case when q.gst_applicable then coalesce((it ->> 'gstRate')::numeric, 18) else 0 end) as l
      from jsonb_array_elements(q.items) it
    union all
    select 1000 + a.n::int, jsonb_build_object('name', a.a ->> 'service', 'plan', nullif(a.a ->> 'plan', ''), 'qty', 1, 'code', a.a ->> 'serviceCode',
             'net', (a.a ->> 'price')::numeric
               * case when r.offer_pct is not null and private.proposal_item_cap(a.a ->> 'packageId', a.a ->> 'serviceCode', 0) >= r.offer_pct then 1 - r.offer_pct / 100 else 1 end,
             -- an added service carries its GST amount: the listed rate it came from
             'rate', case when q.gst_applicable then (select g.rate from public.order_gst_rates g
                       order by abs(round((a.a ->> 'price')::numeric * g.rate / 100, 2) - coalesce((a.a ->> 'gst')::numeric, 0)), g.rate desc limit 1) else 0 end)
      from jsonb_array_elements(coalesce(r.addons, '[]'::jsonb)) with ordinality a(a, n)) x
   where (x.l ->> 'net')::numeric > 0;
  if v_raw is null then raise exception 'CONFLICT: This quotation has no priced service.' using errcode = 'P0001'; end if;
  select count(distinct l ->> 'rate'), max((l ->> 'rate')::numeric), sum((l ->> 'net')::numeric) into v_rates, v_rate, v_sum from jsonb_array_elements(v_raw) l;
  if v_rates > 1 then
    raise exception 'CONFLICT: The services of this quotation have different GST rates. An order has one rate, so Accounts has to invoice this one by hand.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.order_gst_rates g where g.rate = v_rate and g.is_active) then
    raise exception 'CONFLICT: GST of % %% is not one of the order rates.', trim_scale(v_rate) using errcode = 'P0001';
  end if;
  v_base := private.invoice_base_for_total(v_amount, v_rate);
  v_note := case when v_neg is not null then ' - negotiated price' when coalesce(r.offer_discount, 0) > 0 then format(' - price after the %s%% offer', trim_scale(r.offer_pct)) else '' end;
  n := jsonb_array_length(v_raw);
  v_left := v_base;
  for e in select * from jsonb_array_elements(v_raw) loop
    i := i + 1;
    v_part := case when i = n then v_left else least(round(v_base * (e ->> 'net')::numeric / v_sum, 2), v_left - 0.01 * (n - i)) end;
    v_part := greatest(v_part, 0.01);
    v_left := v_left - v_part;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'particulars', left((e ->> 'name') || coalesce(' (' || (e ->> 'plan') || ')', '') || v_note, 500), 'hsnSac', '998313',
      'quantity', trim_scale((e ->> 'qty')::numeric)::text || ' Nos', 'serviceCode', (select s.code from public.crm_services s where s.code = e ->> 'code'),
      'baseAmount', v_part, 'taxRate', v_rate));
  end loop;
  -- GST is rounded line by line: take paise off the largest line until the invoice is not above the money received
  while (private.invoice_calc(v_lines, 'INTRA_STATE') ->> 'total')::numeric > v_amount loop
    select jsonb_agg(case when x.ord = big.ord then x.l || jsonb_build_object('baseAmount', (x.l ->> 'baseAmount')::numeric - 0.01) else x.l end order by x.ord) into v_lines
      from jsonb_array_elements(v_lines) with ordinality x(l, ord),
           (select b.ord from jsonb_array_elements(v_lines) with ordinality b(l, ord) order by (b.l ->> 'baseAmount')::numeric desc, b.ord limit 1) big;
  end loop;
  return jsonb_build_object('amount', v_amount, 'payable', v_payable, 'gstRate', v_rate, 'lines', v_lines,
    'taxable', (select sum((l ->> 'baseAmount')::numeric) from jsonb_array_elements(v_lines) l));
end $$;
revoke all on function private.qpay_figures(public.quotation_proposal_responses) from public, anon, authenticated;

-- What the invoice still needs and the CRM does not have: address, state, e-mail (never the stored values: a link can be forwarded).
create or replace function private.qpay_needs(p_customer uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
  prev public.generated_invoices;
  v_address text;
  v_gstin text;
begin
  select * into c from public.customers where id = p_customer;
  select * into prev from public.generated_invoices g where g.customer_id = p_customer and g.cancelled_at is null order by g.issued_at desc limit 1;
  v_address := coalesce((select nullif(btrim(e.value), '') from public.customer_onboarding_entries e
                          where e.customer_id = c.id and e.item_code = 'BUSINESS_ADDRESS' and e.status in ('SAVED', 'VERIFIED')), nullif(btrim(c.address), ''), prev.business_address);
  v_gstin := prev.customer_gstin;
  return to_jsonb(array_remove(array[
    case when v_address is null then 'address' end,
    case when private.infer_state_code(v_address) is null and prev.customer_state_code is null then 'state' end,
    case when c.email is null then 'email' end,
    case when v_gstin is null then 'gstin' end], null));   -- gstin is asked but optional
end $$;
revoke all on function private.qpay_needs(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------- booking a verified payment
-- Books a captured payment with the existing Accounts functions, as the Accounts member p_actor. All or nothing: any error undoes everything, and
-- the caller keeps the payment and the reason. Called only by the functions below (after the row is locked), and once more as a rehearsal
-- before a client is asked to pay.
create or replace function private.qpay_book(p public.quotation_payments, p_ref text, p_method text, p_paid_at timestamptz, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
  c public.customers;
  b jsonb := coalesce(p.billing, '{}'::jsonb);
  v_bill jsonb;
  v_pre jsonb;
  v_inv jsonb;
  v_pay uuid;
  v_onboarding text;
  v_taxable numeric := p.taxable;
  v_company text;
begin
  if p_actor is null then raise exception 'CONFLICT: Choose the Accounts member online payments are booked under (Accounts > Online Payments).' using errcode = 'P0001'; end if;
  select * into c from public.customers where id = p.customer_id for update;
  if c.id is null then raise exception 'NOT_FOUND: The customer of this quotation no longer exists.' using errcode = 'P0001'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_actor, 'role', 'authenticated')::text, true);
  if nullif(v_sub, '') is not null then perform set_config('request.jwt.claim.sub', p_actor::text, true); end if;

  -- what the client typed fills what is empty; it never replaces what the CRM has
  update public.customers set address = coalesce(nullif(btrim(address), ''), nullif(b ->> 'address', '')), email = coalesce(email, lower(nullif(b ->> 'email', '')))
   where id = c.id and ((nullif(btrim(address), '') is null and nullif(b ->> 'address', '') is not null) or (email is null and nullif(b ->> 'email', '') is not null));
  v_bill := jsonb_strip_nulls(jsonb_build_object('address', nullif(b ->> 'address', ''), 'stateCode', nullif(b ->> 'stateCode', ''), 'gstin', nullif(b ->> 'gstin', '')));

  if c.lifecycle_stage in ('LEAD', 'POTENTIAL', 'LOST') and c.amount_received = 0
     and not exists (select 1 from public.generated_invoices g where g.customer_id = c.id and g.payment_ledger = 'CUSTOMER') then
    -- a new sale: the same steps as Send to Accounts, Record payment, Generate invoice, Confirm payment and return
    if c.lifecycle_stage = 'LOST' then update public.customers set lifecycle_stage = 'LEAD' where id = c.id; end if;
    if exists (select 1 from public.payment_requests r where r.customer_id = c.id and r.status = 'PENDING') then
      update public.payment_requests set agreed_amount = v_taxable where customer_id = c.id and status = 'PENDING';
    else
      insert into public.payment_requests (customer_id, agreed_amount, sales_note, requested_by)
      values (c.id, v_taxable, format('Quotation %s was accepted and paid online by the client.', p.quotation_no), p.owner_id);
    end if;
    update public.customers set payment_workflow = 'PENDING_PAYMENT_CONFIRMATION', deal_amount = v_taxable, agreed_amount = v_taxable, agreed_tax_basis = 'EXCLUSIVE',
           lead_status = case when lifecycle_stage = 'LEAD' then 'READY_TO_BUY' else lead_status end
     where id = c.id;
    insert into public.customer_services (customer_id, service_code)
    select distinct c.id, s.code from public.crm_services s
     where s.is_active and (s.code in (select l ->> 'serviceCode' from jsonb_array_elements(p.lines) l)
        or s.code in (select m.research_code from public.research_service_map m, jsonb_array_elements(p.lines) l where (l ->> 'particulars') like m.catalog_service || '%'))
    on conflict do nothing;
    perform public.accounts_set_order_gst(c.id, p.gst_rate);
    perform private.sync_order_payable(c.id);
    v_pay := public.accounts_record_payment(c.id, 'FULL', p.amount, p_method, p_ref, p_paid_at, format('Paid online with Razorpay for quotation %s; verified automatically.', p.quotation_no), true);
    perform set_config('amuwa.payment_invoice_lines', p.lines::text, true);
    v_inv := private.issue_payments_invoice(array[v_pay], v_bill);
    perform set_config('amuwa.payment_invoice_lines', '', true);
    begin
      perform public.accounts_confirm_and_return(c.id, format('Paid online (quotation %s).', p.quotation_no));
      v_onboarding := 'STARTED';
    exception when others then
      -- an existing rule keeps the customer with Accounts (for example: the client's login comes first). The payment and the invoice stand.
      v_onboarding := left(regexp_replace(sqlerrm, '^[A-Z_]+:\s*', ''), 500);
    end;
  else
    -- the customer already has an order: this sale is an additional invoice with its own payment, as Accounts makes it
    v_pre := public.accounts_invoice_prefill(c.id, 'ADDITIONAL');
    v_bill := private.payment_invoice_billing(c.id, v_pre, v_bill);
    if jsonb_array_length(v_bill -> 'missing') > 0 then
      raise exception 'VALIDATION_ERROR: The invoice needs the customer''s billing address and state.' using errcode = 'P0001';
    end if;
    v_inv := public.accounts_issue_invoice(p.id, jsonb_build_object('customerId', c.id, 'purpose', 'ADDITIONAL',
      'invoiceDate', least((p_paid_at at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)::text,
      'orderNumber', p.quotation_no, 'terms', v_pre ->> 'terms', 'taxTreatment', v_bill ->> 'taxTreatment', 'customer', v_bill -> 'customer', 'lines', p.lines));
    perform public.accounts_confirm_invoice_payment((v_inv ->> 'id')::uuid, p_method, p_ref, format('Paid online with Razorpay for quotation %s; verified automatically.', p.quotation_no),
      null, null, p.id);
    v_onboarding := 'NOT_NEEDED';
  end if;

  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if nullif(v_sub, '') is not null then perform set_config('request.jwt.claim.sub', v_sub, true); end if;
  return jsonb_build_object('customerPaymentId', v_pay, 'invoiceId', v_inv ->> 'id', 'invoiceNumber', v_inv ->> 'number', 'onboarding', v_onboarding);
end $$;
revoke all on function private.qpay_book(public.quotation_payments, text, text, timestamptz, uuid) from public, anon, authenticated;

-- Razorpay's method in the CRM's words.
create or replace function private.qpay_method(p text) returns text language sql immutable set search_path = '' as $$
  select case lower(coalesce(p, '')) when 'upi' then 'UPI' when 'card' then 'CARD' when 'emi' then 'CARD' when 'netbanking' then 'BANK_TRANSFER' else 'OTHER' end
$$;
revoke all on function private.qpay_method(text) from public, anon, authenticated;

-- Books a paid row that is not booked yet; keeps the reason when it cannot be. The row must be locked by the caller.
create or replace function private.qpay_settle(p_id uuid, p_actor uuid) returns public.quotation_payments
language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_payments;
  r jsonb;
  v_name text;
  v_err text;
begin
  select * into p from public.quotation_payments where id = p_id for update;
  if p.status <> 'PAID' or p.book_status not in ('PENDING', 'FAILED') then return p; end if;
  select coalesce(nullif(btrim(c.company), ''), c.name) into v_name from public.customers c where c.id = p.customer_id;
  begin
    r := private.qpay_book(p, p.razorpay_payment_id, private.qpay_method(p.method), p.paid_at, p_actor);
    update public.quotation_payments set book_status = 'DONE', book_error = null, book_attempts = book_attempts + 1, updated_at = now(),
           customer_payment_id = (r ->> 'customerPaymentId')::uuid, invoice_id = (r ->> 'invoiceId')::uuid, onboarding = r ->> 'onboarding'
     where id = p.id returning * into p;
    perform private.qpay_event(p.id, 'BOOKED:' || p.id, 'BOOKED', 'SERVER', p.razorpay_payment_id, (p.amount * 100)::bigint, 'Invoice ' || (r ->> 'invoiceNumber'));
  exception when others then
    v_err := left(regexp_replace(sqlerrm, '^[A-Z_]+:\s*', ''), 500);
    update public.quotation_payments set book_status = 'FAILED', book_error = v_err, book_attempts = book_attempts + 1, updated_at = now() where id = p.id returning * into p;
    perform private.qpay_event(p.id, 'BOOK_FAILED:' || p.id || ':' || p.book_attempts, 'BOOK_FAILED', 'SERVER', p.razorpay_payment_id, (p.amount * 100)::bigint, v_err);
    if p.book_attempts = 1 then
      perform private.notify_accounts('QUOTATION_PAYMENT_ATTENTION', 'Online payment needs you: ' || v_name,
        format('%s was paid online for quotation %s and is safe, but the invoice could not be made: %s Open Online Payments.', private.rupees(p.amount), p.quotation_no, v_err), p.customer_id);
    end if;
  end;
  return p;
end $$;
revoke all on function private.qpay_settle(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------- the client's page (service role only)
-- What the proposal page shows about payment. Never a stored address or e-mail: only which of them is missing.
create or replace function public.quotation_payment_state(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  pr public.quotation_proposals;
  r public.quotation_proposal_responses;
  p public.quotation_payments;
  f jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into pr from public.quotation_proposals where token = p_token;
  if pr.id is null or pr.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_payments where proposal_id = pr.id and status = 'PAID' order by paid_at limit 1;
  if p.id is not null then
    return jsonb_build_object('state', 'PAID', 'amount', p.amount, 'reference', p.razorpay_payment_id, 'method', private.qpay_method(p.method), 'paidAt', p.paid_at, 'test', p.mode = 'TEST',
      'invoiceNumber', (select g.invoice_number from public.generated_invoices g where g.invoice_id = p.invoice_id),
      'invoiceReady', exists (select 1 from public.generated_invoices g where g.invoice_id = p.invoice_id and g.paid_pdf_status = 'STORED'));
  end if;
  if pr.response <> 'ACCEPTED' or pr.response_version is distinct from pr.version then return jsonb_build_object('state', 'NOT_ACCEPTED'); end if;
  if private.qpay_actor() is null or pr.customer_id is null then return jsonb_build_object('state', 'UNAVAILABLE'); end if;
  select * into r from public.quotation_proposal_responses where proposal_id = pr.id and version = pr.version and kind = 'ACCEPTED' order by created_at desc limit 1;
  begin f := private.qpay_figures(r); exception when others then return jsonb_build_object('state', 'UNAVAILABLE'); end;
  select * into p from public.quotation_payments where proposal_id = pr.id and status = 'OPEN';
  return jsonb_build_object('state', 'READY', 'amount', f -> 'amount', 'payable', f -> 'payable', 'needs', private.qpay_needs(pr.customer_id), 'last', p.last_state,
    -- a booking problem is for Accounts; the client sees only what the bank said about a failed attempt
    'lastError', case when p.last_state = 'FAILED' then p.last_error end);
end $$;

-- The client presses Pay Now: the amount is worked out here, the whole booking is rehearsed (and undone) so nobody pays for something that cannot
-- be invoiced, and the one open payment of this proposal is returned. The server then creates the Razorpay order for it, once.
create or replace function public.quotation_payment_start(p_token text, p_version integer, p_billing jsonb, p_mode text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pr public.quotation_proposals;
  r public.quotation_proposal_responses;
  p public.quotation_payments;
  q public.ba_quotations;
  f jsonb;
  b jsonb;
  v_needs jsonb;
  v_gstin text := nullif(upper(regexp_replace(coalesce(p_billing ->> 'gstin', ''), '\s+', '', 'g')), '');
  v_state text;
  v_email text := lower(nullif(btrim(coalesce(p_billing ->> 'email', '')), ''));
  v_address text := nullif(btrim(regexp_replace(coalesce(p_billing ->> 'address', ''), '\s+', ' ', 'g')), '');
  v_actor uuid := private.qpay_actor();
  v_err text;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into pr from public.quotation_proposals where token = p_token for update;
  if pr.id is null or pr.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.quotation_payments where proposal_id = pr.id and status = 'PAID') then raise exception 'CONFLICT: This quotation is already paid.' using errcode = 'P0001'; end if;
  if p_version is distinct from pr.version then raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version.' using errcode = 'P0001'; end if;
  if pr.response <> 'ACCEPTED' or pr.response_version is distinct from pr.version then raise exception 'CONFLICT: Accept the offer first.' using errcode = 'P0001'; end if;
  if v_actor is null or pr.customer_id is null or p_mode not in ('TEST', 'LIVE') then raise exception 'CONFLICT: Online payment is not available for this quotation yet.' using errcode = 'P0001'; end if;
  select * into r from public.quotation_proposal_responses where proposal_id = pr.id and version = pr.version and kind = 'ACCEPTED' order by created_at desc limit 1;
  select * into q from public.ba_quotations where id = r.quotation_id;
  f := private.qpay_figures(r);

  -- the invoice's missing details, checked before any money moves
  v_needs := private.qpay_needs(pr.customer_id);
  if v_needs ? 'address' and (v_address is null or length(v_address) < 8 or length(v_address) > 500) then raise exception 'VALIDATION_ERROR: Enter your business address for the invoice.' using errcode = 'P0001'; end if;
  if v_needs ? 'email' and (v_email is null or length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'VALIDATION_ERROR: Enter the e-mail address for your invoice.' using errcode = 'P0001'; end if;
  v_state := nullif(btrim(coalesce(p_billing ->> 'stateCode', '')), '');
  if v_needs ? 'state' and not exists (select 1 from public.gst_states s where s.code = v_state) then raise exception 'VALIDATION_ERROR: Choose your state for the invoice.' using errcode = 'P0001'; end if;
  if v_gstin is not null and not private.valid_gstin(v_gstin) then raise exception 'VALIDATION_ERROR: The GSTIN is not valid. Check it, or leave it empty.' using errcode = 'P0001'; end if;
  if v_gstin is not null and v_needs ? 'state' and left(v_gstin, 2) <> v_state then raise exception 'VALIDATION_ERROR: The GSTIN belongs to another state than the one you chose.' using errcode = 'P0001'; end if;
  b := jsonb_strip_nulls(jsonb_build_object('address', case when v_needs ? 'address' then v_address end, 'email', case when v_needs ? 'email' then v_email end,
         'stateCode', case when v_needs ? 'state' then v_state end, 'gstin', case when v_needs ? 'gstin' then v_gstin end));

  select * into p from public.quotation_payments where proposal_id = pr.id and status = 'OPEN' for update;
  if p.id is not null and (p.response_id <> r.id or p.amount <> (f ->> 'amount')::numeric or p.mode <> p_mode) then
    update public.quotation_payments set status = 'SUPERSEDED', updated_at = now() where id = p.id;
    p := null;
  end if;
  if p.id is null then
    insert into public.quotation_payments (proposal_id, response_id, quotation_id, quotation_no, version, customer_id, owner_id, mode, amount, payable, gst_rate, taxable, lines, billing)
    values (pr.id, r.id, q.id, q.quotation_no, pr.version, pr.customer_id, pr.owner_id, p_mode, (f ->> 'amount')::numeric, (f ->> 'payable')::numeric, (f ->> 'gstRate')::numeric,
            (f ->> 'taxable')::numeric, f -> 'lines', b) returning * into p;
  else
    update public.quotation_payments set billing = billing || b, lines = f -> 'lines', taxable = (f ->> 'taxable')::numeric, updated_at = now() where id = p.id returning * into p;
  end if;

  -- the rehearsal: everything the booking does, undone again
  begin
    perform private.qpay_book(p, 'rehearsal', 'OTHER', now(), v_actor);
    raise exception 'rehearsal' using errcode = 'QPOK1';
  exception when sqlstate 'QPOK1' then null;
            when others then v_err := left(regexp_replace(sqlerrm, '^[A-Z_]+:\s*', ''), 400);
  end;
  if v_err is not null then
    return jsonb_build_object('blocked', true, 'reason', v_err, 'paymentId', p.id);
  end if;
  return jsonb_build_object('blocked', false, 'paymentId', p.id, 'orderId', p.razorpay_order_id, 'amount', p.amount, 'quotationNo', p.quotation_no,
    'business', (select coalesce(nullif(btrim(c.company), ''), c.name) from public.customers c where c.id = p.customer_id));
end $$;

-- Tells Accounts and the owner, once, why a client could not pay online. Its own call: quotation_payment_start changed nothing they need.
create or replace function public.quotation_payment_blocked(p_payment uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.quotation_payments; v_name text;
begin
  select * into p from public.quotation_payments where id = p_payment for update;
  if p.id is null or p.last_error is not distinct from left(p_reason, 300) then return; end if;
  update public.quotation_payments set last_error = left(p_reason, 300), updated_at = now() where id = p.id;
  select coalesce(nullif(btrim(c.company), ''), c.name) into v_name from public.customers c where c.id = p.customer_id;
  perform private.notify_accounts('QUOTATION_PAYMENT_ATTENTION', 'A client could not pay online: ' || v_name, format('Quotation %s: %s', p.quotation_no, p_reason), p.customer_id);
  perform private.notify(p.owner_id, 'QUOTATION_PAYMENT_ATTENTION', 'Your client could not pay online: ' || v_name, format('Quotation %s: %s Accounts was told too.', p.quotation_no, p_reason), 'ba_quotation', p.quotation_id);
end $$;

-- Keeps the Razorpay order of an open payment: the first one wins, so two clicks open the same checkout.
create or replace function public.quotation_payment_attach(p_payment uuid, p_order text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_order text;
begin
  if p_order !~ '^order_[A-Za-z0-9]{6,40}$' then raise exception 'VALIDATION_ERROR: Not a Razorpay order.' using errcode = 'P0001'; end if;
  update public.quotation_payments set razorpay_order_id = p_order, updated_at = now() where id = p_payment and status = 'OPEN' and razorpay_order_id is null returning razorpay_order_id into v_order;
  if v_order is not null then
    perform private.qpay_event(p_payment, 'ORDER:' || p_order, 'ORDER_CREATED', 'SERVER', null, null, p_order);
    return v_order;
  end if;
  select razorpay_order_id into v_order from public.quotation_payments where id = p_payment;
  return v_order;
end $$;

-- Is this Razorpay order the one of this proposal link? (before the server asks Razorpay about it)
create or replace function public.quotation_payment_order(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('paymentId', p.id, 'orderId', p.razorpay_order_id, 'amount', p.amount, 'mode', p.mode, 'status', p.status, 'invoiceId', p.invoice_id)
    from public.quotation_payments p join public.quotation_proposals pr on pr.id = p.proposal_id
   where pr.token = p_token and p.status in ('OPEN', 'PAID') order by p.status = 'PAID' desc, p.created_at desc limit 1
$$;

-- ---------------------------------------------------------------------------------------------------------------- Razorpay's answers (service role only)
-- A payment the server has verified as CAPTURED (a signed webhook, or Razorpay's own answer to the server). Idempotent: the same payment again
-- changes nothing. The amount and currency must be the order's; otherwise nothing is marked paid and Accounts is told. A second payment of a
-- quotation that is already paid is recorded for a refund and never booked.
create or replace function public.quotation_payment_captured(p_order text, p_payment text, p_paise bigint, p_currency text, p_method text, p_paid_at timestamptz, p_source text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_payments;
  v_name text;
  v_other public.quotation_payments;
begin
  if coalesce(p_payment, '') !~ '^pay_[A-Za-z0-9]{6,40}$' then raise exception 'VALIDATION_ERROR: Not a Razorpay payment.' using errcode = 'P0001'; end if;
  -- one payment of a proposal at a time
  perform 1 from public.quotation_proposals pr where pr.id = (select x.proposal_id from public.quotation_payments x where x.razorpay_order_id = p_order) for update;
  select * into p from public.quotation_payments where razorpay_order_id = p_order for update;
  if p.id is null then return jsonb_build_object('matched', false); end if;
  if p.status = 'PAID' and p.razorpay_payment_id = p_payment then
    return jsonb_build_object('matched', true, 'paid', true, 'replayed', true, 'paymentId', p.id, 'invoiceId', p.invoice_id, 'booked', p.book_status = 'DONE');
  end if;
  select coalesce(nullif(btrim(c.company), ''), c.name) into v_name from public.customers c where c.id = p.customer_id;
  if p_currency is distinct from 'INR' or p_paise is distinct from (p.amount * 100)::bigint then
    if private.qpay_event(p.id, 'MISMATCH:' || p_payment, 'MISMATCH', p_source, p_payment, p_paise, format('Expected %s INR, received %s %s.', p.amount, round(p_paise / 100.0, 2), p_currency)) then
      perform private.notify_accounts('QUOTATION_PAYMENT_ATTENTION', 'Online payment with a wrong amount: ' || v_name,
        format('Razorpay payment %s for quotation %s is not the amount of the quotation. Nothing was marked paid.', p_payment, p.quotation_no), p.customer_id);
    end if;
    return jsonb_build_object('matched', true, 'paid', false, 'mismatch', true);
  end if;
  select * into v_other from public.quotation_payments x where x.proposal_id = p.proposal_id and x.status = 'PAID' limit 1;
  if v_other.id is not null then
    if private.qpay_event(p.id, 'DUPLICATE:' || p_payment, 'DUPLICATE', p_source, p_payment, p_paise, 'The quotation was already paid with ' || v_other.razorpay_payment_id) then
      if p.status <> 'PAID' then
        update public.quotation_payments set status = 'PAID', razorpay_payment_id = p_payment, method = p_method, paid_at = p_paid_at, book_status = 'DUPLICATE',
               book_error = 'Paid twice: refund this payment in Razorpay.', updated_at = now() where id = p.id;
      end if;
      perform private.notify_accounts('QUOTATION_PAYMENT_ATTENTION', 'Paid twice, refund needed: ' || v_name,
        format('Quotation %s was already paid. Refund Razorpay payment %s (%s).', p.quotation_no, p_payment, private.rupees(p.amount)), p.customer_id);
    end if;
    return jsonb_build_object('matched', true, 'paid', true, 'duplicate', true, 'paymentId', v_other.id, 'invoiceId', v_other.invoice_id, 'booked', v_other.book_status = 'DONE');
  end if;

  update public.quotation_payments set status = 'PAID', razorpay_payment_id = p_payment, method = p_method, paid_at = least(coalesce(p_paid_at, now()), now()), last_state = null, last_error = null,
         book_status = 'PENDING', updated_at = now() where id = p.id;
  perform private.qpay_event(p.id, 'CAPTURED:' || p_payment, 'CAPTURED', p_source, p_payment, p_paise, private.qpay_method(p_method));
  update public.ba_quotations set paid_at = least(coalesce(p_paid_at, now()), now()), updated_at = now() where id = p.quotation_id;
  p := private.qpay_settle(p.id, private.qpay_actor());
  perform private.write_audit('QUOTATION_PAID_ONLINE', 'ba_quotation', p.quotation_id, null, null,
    jsonb_build_object('payment', p.id, 'razorpayPayment', p_payment, 'amount', p.amount, 'mode', p.mode, 'booked', p.book_status, 'invoice', p.invoice_id, 'onboarding', p.onboarding));
  perform private.notify(p.owner_id, 'QUOTATION_PAID', 'Paid online: ' || v_name,
    format('%s paid %s for quotation %s.%s', v_name, private.rupees(p.amount), p.quotation_no,
      case when p.book_status <> 'DONE' then ' Accounts is finishing the invoice.' when p.onboarding = 'STARTED' then ' The invoice was made and onboarding has started.' else ' The invoice was made.' end),
    'ba_quotation', p.quotation_id);
  if p.book_status = 'DONE' then
    perform private.notify_accounts('QUOTATION_PAID', 'Online payment booked: ' || v_name,
      format('%s for quotation %s, Razorpay %s. Invoice %s.%s', private.rupees(p.amount), p.quotation_no, p_payment, (select i.invoice_number from public.member_invoices i where i.id = p.invoice_id),
        case when p.onboarding not in ('STARTED', 'NOT_NEEDED') then ' Onboarding waits: ' || p.onboarding else '' end), p.customer_id);
  end if;
  return jsonb_build_object('matched', true, 'paid', true, 'replayed', false, 'paymentId', p.id, 'invoiceId', p.invoice_id, 'booked', p.book_status = 'DONE');
end $$;

-- An attempt that did not (yet) bring money: waiting at the bank, failed, or closed by the client. A paid quotation is never touched.
create or replace function public.quotation_payment_attempt(p_order text, p_payment text, p_kind text, p_detail text, p_source text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.quotation_payments;
begin
  if p_kind not in ('PENDING', 'FAILED', 'CANCELLED') then raise exception 'VALIDATION_ERROR: Unknown state.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_payments where razorpay_order_id = p_order for update;
  if p.id is null then return jsonb_build_object('matched', false); end if;
  if p.status <> 'OPEN' then return jsonb_build_object('matched', true, 'status', p.status); end if;
  if private.qpay_event(p.id, p_kind || ':' || coalesce(p_payment, p_order || ':' || to_char(date_trunc('minute', now()), 'YYYYMMDDHH24MI')), p_kind, p_source, p_payment, null, p_detail) then
    -- a closed window never hides that money may be on its way
    update public.quotation_payments set last_state = case when p_kind = 'CANCELLED' and last_state = 'PENDING' then last_state else p_kind end,
           last_error = case when p_kind = 'FAILED' then left(p_detail, 300) end, updated_at = now() where id = p.id;
  end if;
  return jsonb_build_object('matched', true, 'status', p.status);
end $$;

-- The scheduled run: open orders to ask Razorpay about (missed webhooks), paid ones still to book, invoices still to deliver.
create or replace function public.quotation_payment_due(p_limit integer default 10) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_check jsonb; v_deliver jsonb; x record;
begin
  for x in select id from public.quotation_payments where status = 'PAID' and book_status in ('PENDING', 'FAILED') and book_attempts < 6
              and updated_at < now() - interval '5 minutes' order by updated_at limit p_limit for update skip locked loop
    perform private.qpay_settle(x.id, private.qpay_actor());
  end loop;
  with due as (select id from public.quotation_payments where status in ('OPEN', 'SUPERSEDED') and razorpay_order_id is not null and created_at > now() - interval '7 days'
                 and coalesce(checked_at, created_at) < now() - case when created_at > now() - interval '2 hours' then interval '5 minutes' else interval '1 hour' end
                order by coalesce(checked_at, created_at) limit p_limit for update skip locked),
       up as (update public.quotation_payments q set checked_at = now() from due where q.id = due.id returning q.razorpay_order_id, q.mode)
  select coalesce(jsonb_agg(jsonb_build_object('orderId', razorpay_order_id, 'mode', mode)), '[]'::jsonb) into v_check from up;
  with due as (select q.id from public.quotation_payments q join public.generated_invoices g on g.invoice_id = q.invoice_id
                where q.book_status = 'DONE' and (g.paid_pdf_status <> 'STORED' or g.paid_email_status <> 'SENT') and q.deliver_attempts < 5
                  and coalesce(q.delivered_try_at, q.paid_at) < now() - interval '10 minutes' order by q.paid_at limit p_limit for update of q skip locked),
       up as (update public.quotation_payments q set deliver_attempts = deliver_attempts + 1, delivered_try_at = now() from due where q.id = due.id returning q.invoice_id)
  select coalesce(jsonb_agg(invoice_id), '[]'::jsonb) into v_deliver from up;
  return jsonb_build_object('check', v_check, 'deliver', v_deliver);
end $$;

-- The invoice steps of an online payment, run by the server as the Accounts member of the settings. Only for invoices of this table.
create or replace function public.quotation_payment_invoice_step(p_invoice uuid, p_step text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_actor uuid := private.qpay_actor();
  r jsonb;
begin
  if not exists (select 1 from public.quotation_payments q where q.invoice_id = p_invoice) then raise exception 'NOT_FOUND: Not an invoice of an online payment.' using errcode = 'P0001'; end if;
  if v_actor is null then raise exception 'CONFLICT: Choose the Accounts member online payments are booked under.' using errcode = 'P0001'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_actor, 'role', 'authenticated')::text, true);
  if nullif(v_sub, '') is not null then perform set_config('request.jwt.claim.sub', v_actor::text, true); end if;
  case p_step
    when 'claim' then r := public.accounts_invoice_claim(p_invoice, 'PAID');
    when 'release' then perform public.accounts_invoice_release(p_invoice, 'PAID');
    when 'pdf' then r := public.accounts_invoice_record_pdf(p_invoice, 'PAID', p ->> 'provider', p ->> 'bucket', p ->> 'path', p ->> 'reference', p ->> 'etag', (p ->> 'size')::integer);
    when 'email' then r := public.accounts_invoice_record_email(p_invoice, 'PAID', p ->> 'outcome', p ->> 'to', p ->> 'messageId', p ->> 'detail');
    when 'failure' then r := public.accounts_invoice_record_failure(p_invoice, 'PAID', p ->> 'step', p ->> 'error');
    when 'detail' then r := public.invoice_detail(p_invoice);
    when 'whatsapp_settings' then r := public.invoice_whatsapp_settings_get();
    when 'whatsapp_request' then r := public.accounts_invoice_whatsapp_request(p_invoice, 'PAID', 'AUTO', false);
    when 'whatsapp_history' then r := public.accounts_invoice_whatsapp_history(p_invoice);
    else raise exception 'VALIDATION_ERROR: Unknown step.' using errcode = 'P0001';
  end case;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  if nullif(v_sub, '') is not null then perform set_config('request.jwt.claim.sub', v_sub, true); end if;
  return r;
end $$;

-- Where the client's paid invoice is stored: only once it is paid and stored, only through the proposal's own link.
create or replace function public.quotation_payment_file(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('provider', g.paid_storage_provider, 'bucket', g.paid_storage_bucket, 'path', g.paid_storage_path, 'number', g.invoice_number)
    from public.quotation_payments p join public.quotation_proposals pr on pr.id = p.proposal_id join public.generated_invoices g on g.invoice_id = p.invoice_id
   where pr.token = p_token and p.status = 'PAID' and p.book_status = 'DONE' and g.paid_pdf_status = 'STORED' and g.cancelled_at is null limit 1
$$;

do $$ declare f text; begin
  foreach f in array array['quotation_payment_state(text)', 'quotation_payment_start(text, integer, jsonb, text)', 'quotation_payment_blocked(uuid, text)', 'quotation_payment_attach(uuid, text)',
    'quotation_payment_order(text)', 'quotation_payment_captured(text, text, bigint, text, text, timestamptz, text)', 'quotation_payment_attempt(text, text, text, text, text)',
    'quotation_payment_due(integer)', 'quotation_payment_invoice_step(uuid, text, jsonb)', 'quotation_payment_file(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------- Accounts > Online Payments
create or replace function public.accounts_quotation_payments(p_filter text default 'ALL', p_offset integer default 0, p_limit integer default 20) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_total integer; v_rows jsonb;
begin
  perform private.require_accounts_staff();
  if p_filter not in ('ALL', 'PAID', 'ATTENTION', 'OPEN') then raise exception 'VALIDATION_ERROR: Unknown filter.' using errcode = 'P0001'; end if;
  with f as (
    select p.*, g.invoice_number, g.paid_pdf_status, g.paid_email_status, g.paid_email_error, g.paid_email_to,
           (select w.status from public.invoice_whatsapp_dispatches w where w.invoice_id = p.invoice_id order by w.created_at desc limit 1) as wa
      from public.quotation_payments p left join public.generated_invoices g on g.invoice_id = p.invoice_id
     where p.status <> 'SUPERSEDED'), k as (
    select * from f where p_filter = 'ALL' or (p_filter = 'PAID' and status = 'PAID') or (p_filter = 'OPEN' and status = 'OPEN')
       or (p_filter = 'ATTENTION' and ((status = 'PAID' and (book_status <> 'DONE' or paid_pdf_status <> 'STORED' or paid_email_status in ('FAILED', 'NOT_SENT') or wa = 'FAILED')) or (status = 'OPEN' and last_error is not null))))
  select (select count(*) from k), coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'quotationNo', x.quotation_no, 'customerId', x.customer_id,
      'customer', (select coalesce(nullif(btrim(c.company), ''), c.name) from public.customers c where c.id = x.customer_id),
      'associate', (select pr.full_name from public.profiles pr where pr.id = x.owner_id), 'amount', x.amount, 'mode', x.mode, 'status', x.status, 'lastState', x.last_state, 'lastError', x.last_error,
      'orderId', x.razorpay_order_id, 'reference', x.razorpay_payment_id, 'method', case when x.method is not null then private.qpay_method(x.method) end, 'paidAt', x.paid_at, 'createdAt', x.created_at,
      'bookStatus', x.book_status, 'bookError', x.book_error, 'onboarding', x.onboarding, 'invoiceId', x.invoice_id, 'invoiceNumber', x.invoice_number,
      'pdf', x.paid_pdf_status, 'email', x.paid_email_status, 'emailError', x.paid_email_error, 'whatsapp', x.wa,
      'events', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'source', e.source, 'detail', e.detail, 'at', e.created_at) order by e.id), '[]'::jsonb) from public.quotation_payment_events e where e.payment_row = x.id)
    ) order by coalesce(x.paid_at, x.created_at) desc)
    from (select * from k order by coalesce(paid_at, created_at) desc offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 100)) x), '[]'::jsonb) into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'items', v_rows);
end $$;

-- Accounts books a payment that could not be booked by itself (after adding the missing address, for example), in their own name.
create or replace function public.accounts_quotation_payment_retry(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.quotation_payments;
begin
  perform private.require_accounts_staff();
  select * into p from public.quotation_payments where id = p_id for update;
  if p.id is null then raise exception 'NOT_FOUND: Payment not found.' using errcode = 'P0001'; end if;
  if p.status <> 'PAID' then raise exception 'CONFLICT: The client has not paid yet.' using errcode = 'P0001'; end if;
  if p.book_status = 'DUPLICATE' then raise exception 'CONFLICT: This quotation was paid twice. Refund this payment in Razorpay.' using errcode = 'P0001'; end if;
  p := private.qpay_settle(p.id, private.my_id());
  return jsonb_build_object('booked', p.book_status = 'DONE', 'error', p.book_error, 'invoiceId', p.invoice_id);
end $$;

create or replace function public.accounts_quotation_payment_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_accounts_staff();
  return (select jsonb_build_object('enabled', s.enabled, 'actorId', s.actor_id, 'ready', private.qpay_actor() is not null, 'canEdit',
      private.is_super_admin() or exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id where p.id = auth.uid() and p.status = 'ACTIVE' and d.slug = 'accounts' and p.role = 'DEPARTMENT_HEAD'),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb) from public.profiles p join public.departments d on d.id = p.department_id where p.status = 'ACTIVE' and d.slug = 'accounts'))
    from public.quotation_payment_settings s where s.id);
end $$;

create or replace function public.accounts_quotation_payment_settings_set(p_enabled boolean, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce((public.accounts_quotation_payment_settings() ->> 'canEdit')::boolean, false) then
    raise exception 'FORBIDDEN: Only the Super Admin or the Accounts Department Head can change this.' using errcode = '42501';
  end if;
  if p_enabled is null then raise exception 'VALIDATION_ERROR: Choose on or off.' using errcode = 'P0001'; end if;
  if p_actor is not null and not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id where p.id = p_actor and p.status = 'ACTIVE' and d.slug = 'accounts') then
    raise exception 'VALIDATION_ERROR: Choose an active member of Accounts.' using errcode = 'P0001';
  end if;
  update public.quotation_payment_settings set enabled = p_enabled, actor_id = p_actor, updated_by = private.my_id(), updated_at = now() where id;
  perform private.write_audit('QUOTATION_PAYMENT_SETTINGS_CHANGED', 'quotation_payment_settings', null, null, null, jsonb_build_object('enabled', p_enabled, 'actor', p_actor));
  return public.accounts_quotation_payment_settings();
end $$;
do $$ declare f text; begin
  foreach f in array array['accounts_quotation_payments(text, integer, integer)', 'accounts_quotation_payment_retry(uuid)', 'accounts_quotation_payment_settings()', 'accounts_quotation_payment_settings_set(boolean, uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;


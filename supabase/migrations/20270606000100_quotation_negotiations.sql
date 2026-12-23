-- Negotiations between the client and the Business Associate (docs/QUOTATION_CART_AND_PROPOSALS.md, "Negotiations").
-- 0. Repair: a negotiation with a price or an added service failed ("Something went wrong") on a database where 20270528000100 was never run:
--    its columns were missing. They are added here again (nothing happens where they exist), with that file's proposal_snapshot (unchanged).
-- 1. One conversation per proposal: public.quotation_negotiations (its status and the client's latest request) and
--    public.quotation_negotiation_messages (every request, message, counteroffer, decision and revision; never changed or deleted).
-- 2. The client's answer (proposal_public_answer) saves the request here in the same transaction; the same request sent twice is saved once.
-- 3. The Business Associate accepts, sends a counteroffer, declines or writes (negotiation_respond). An accepted or counter price publishes a new
--    version on the same link with the agreed total; the quotation itself is not changed and every version stays. Pricing permissions are the
--    existing ones: never below what each line's approved discount limit allows (private.proposal_item_cap); a lower price goes through a
--    revision of the quotation and its usual approval. The agreed price replaces the percentage offer (never both).
-- 4. A revision published on the link (Edit quotation) is recorded in the conversation as the answer.
-- 5. The client is told by the proposal WhatsApp message (same queue, retries and staging guard) for a counteroffer, an acceptance and a refusal.
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000400. The code works before it is run (no Negotiations yet).

alter table public.quotation_proposal_responses add column if not exists addons jsonb;
alter table public.quotation_proposal_responses add column if not exists addons_total numeric(14, 2);
alter table public.quotation_proposal_responses add column if not exists expected_price numeric(14, 2);
alter table public.quotation_proposal_responses add column if not exists offer_pct numeric(5, 2);
alter table public.quotation_proposal_responses add column if not exists offer_discount numeric(14, 2) not null default 0;
alter table public.quotation_proposal_responses add column if not exists payable_total numeric(14, 2);

create or replace function private.proposal_snapshot(p public.quotation_proposals, q public.ba_quotations, p_version integer, p_expires timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', p_version, 'quotationNo', q.quotation_no, 'revision', q.revision,
    'quotationDate', (coalesce(q.finalized_at, now()) at time zone 'Asia/Kolkata')::date,
    'business', (select jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'contactName', split_part(btrim(coalesce(l.name, '')), ' ', 1),
                   'category', nullif(btrim(l.business_category), ''), 'city', nullif(btrim(l.city), ''))
                   from public.customers l where l.id = q.customer_id),
    'theme', p.theme,
    -- only the sections the Business Associate chose to show ("Show in proposal"), never the list of hidden ones
    'insights', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p.insights) e
                  where e.key <> 'hidden' and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? e.key),
    'solutions', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'category', i ->> 'category',
                   'benefit', coalesce(nullif(q.content -> 'serviceDescriptions' ->> (i ->> 'serviceCode'), ''), nullif(i ->> 'description', ''))) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
    'investment', jsonb_build_object(
      -- no package IDs or per-message rates for the client: the sheet's rate column is an internal cost reference
      'lines', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'quantity', (i ->> 'quantity')::numeric, 'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric,
                   'discount', (i ->> 'discount')::numeric, 'gst', (i ->> 'gst')::numeric, 'total', (i ->> 'total')::numeric,
                   'messageType', i ->> 'messageType') order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
      'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxTotal', q.tax_total, 'total', q.total, 'gstApplicable', q.gst_applicable),
    'validUntil', q.valid_until, 'expiresAt', p_expires, 'paymentTerms', q.payment_terms, 'timeline', q.timeline,
    'associate', (select jsonb_build_object('name', b.full_name, 'phone', private.mobile10(b.phone), 'email', b.email) from public.profiles b where b.id = p.owner_id),
    -- the research's problems and the matching Amuwa packages the client may add (20270528000100)
    'offers', private.proposal_offers(p, q))
$$;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;

create table if not exists public.quotation_negotiations (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null unique references public.quotation_proposals (id) on delete cascade,
  quotation_no text not null,
  status text not null default 'NEW_REQUEST' check (status in ('NEW_REQUEST', 'UNDER_REVIEW', 'COUNTER_SENT', 'ACCEPTED', 'DECLINED')),
  -- the client's latest request: the total they expect (GST included), their words and the services they added to the quotation
  expected_amount numeric(14, 2) check (expected_amount is null or (expected_amount > 0 and expected_amount <= 1000000000)),
  client_message text check (client_message is null or length(client_message) <= 2000),
  client_name text check (client_name is null or length(client_name) <= 120),
  addons jsonb not null default '[]'::jsonb check (jsonb_typeof(addons) = 'array'),
  requested_version integer not null,
  requested_at timestamptz not null default now(),
  -- the price on the table: the counteroffer, or what was agreed
  agreed_amount numeric(14, 2),
  -- the client accepted the proposal (the negotiation is over)
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quotation_negotiations_open_idx on public.quotation_negotiations (status, updated_at desc);
alter table public.quotation_negotiations enable row level security;
revoke all on public.quotation_negotiations from public, anon, authenticated;

create table if not exists public.quotation_negotiation_messages (
  seq bigint generated always as identity primary key,
  negotiation_id uuid not null references public.quotation_negotiations (id) on delete cascade,
  side text not null check (side in ('CLIENT', 'ASSOCIATE')),
  kind text not null check (kind in ('REQUEST', 'MESSAGE', 'COUNTER', 'ACCEPT', 'DECLINE', 'REVISION', 'CLIENT_ACCEPT')),
  amount numeric(14, 2),
  body text check (body is null or length(body) <= 2000),
  version integer not null,
  author_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists quotation_negotiation_messages_idx on public.quotation_negotiation_messages (negotiation_id, seq);
alter table public.quotation_negotiation_messages enable row level security;
revoke all on public.quotation_negotiation_messages from public, anon, authenticated;

-- what a WhatsApp message is about (null: the proposal link itself, as before)
alter table public.proposal_whatsapp_dispatches add column if not exists event text;
alter table public.proposal_whatsapp_dispatches add column if not exists amount numeric(14, 2);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.negotiation_say(p_id uuid, p_side text, p_kind text, p_amount numeric, p_body text, p_version integer, p_author uuid)
returns bigint language sql security definer set search_path = '' as $$
  insert into public.quotation_negotiation_messages (negotiation_id, side, kind, amount, body, version, author_id)
  values (p_id, p_side, p_kind, p_amount, nullif(left(btrim(coalesce(p_body, '')), 2000), ''), p_version, p_author) returning seq
$$;
revoke all on function private.negotiation_say(uuid, text, text, numeric, text, integer, uuid) from public, anon, authenticated;

-- What a quotation and the added services save at p_pct on every line whose limit allows it, or (p_pct null) with every line at its own limit.
create or replace function private.proposal_saving(p_quotation uuid, p_addons jsonb, p_pct numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(round(x.base * x.pct / 100, 2) + x.gst - round(x.gst * (100 - x.pct) / 100, 2)), 0)
    from (select l.base, l.gst, case when p_pct is null then coalesce(l.cap, 0) when coalesce(l.cap, 0) >= p_pct then p_pct else 0 end as pct
            from (select (i ->> 'taxable')::numeric as base, coalesce((i ->> 'gst')::numeric, 0) as gst,
                         private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) as cap
                    from public.ba_quotations q, jsonb_array_elements(q.items) i where q.id = p_quotation
                  union all
                  select (a ->> 'price')::numeric, coalesce((a ->> 'gst')::numeric, 0), private.proposal_item_cap(a ->> 'packageId', a ->> 'serviceCode', 0)
                    from jsonb_array_elements(coalesce(p_addons, '[]'::jsonb)) a) l) x
$$;
revoke all on function private.proposal_saving(uuid, jsonb, numeric) from public, anon, authenticated;

-- The figures of a negotiation: the quotation with the services the client added, what the client can pay today (offer or agreed price), and the
-- lowest total the approved discount limits allow.
create or replace function private.negotiation_figures(n public.quotation_negotiations, p public.quotation_proposals)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.quotation_proposal_versions;
  q public.ba_quotations;
  v_gross numeric;
  v_offer jsonb := private.proposal_offer_live(p);
  v_neg numeric;
begin
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  select * into q from public.ba_quotations where id = v.quotation_id;
  v_gross := q.total + (select coalesce(sum((a ->> 'price')::numeric + (a ->> 'gst')::numeric), 0) from jsonb_array_elements(n.addons) a);
  v_neg := (v.snapshot -> 'negotiated' ->> 'total')::numeric;
  return jsonb_build_object('quotationTotal', q.total, 'quoted', v_gross, 'lowest', v_gross - private.proposal_saving(q.id, n.addons, null),
    'offerPct', (v_offer ->> 'pct')::numeric, 'offerUntil', v_offer ->> 'until', 'negotiated', v_neg,
    'payable', coalesce(v_neg, v_gross - case when v_offer is null then 0 else private.proposal_saving(q.id, n.addons, (v_offer ->> 'pct')::numeric) end));
end $$;
revoke all on function private.negotiation_figures(public.quotation_negotiations, public.quotation_proposals) from public, anon, authenticated;

create or replace function private.negotiation_messages(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('seq', m.seq, 'side', m.side, 'kind', m.kind, 'amount', m.amount, 'body', m.body, 'version', m.version, 'at', m.created_at,
           'author', (select b.full_name from public.profiles b where b.id = m.author_id)) order by m.seq), '[]'::jsonb)
    from (select * from public.quotation_negotiation_messages where negotiation_id = p_id order by seq desc limit 100) m
$$;
revoke all on function private.negotiation_messages(uuid) from public, anon, authenticated;

-- What the client's page shows of the conversation (null when there is none)
create or replace function private.negotiation_public(p_proposal uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', n.status, 'closed', n.closed_at is not null, 'expectedAmount', n.expected_amount, 'agreedAmount', n.agreed_amount,
           'messages', private.negotiation_messages(n.id))
    from public.quotation_negotiations n where n.proposal_id = p_proposal
$$;
revoke all on function private.negotiation_public(uuid) from public, anon, authenticated;

-- One row of the Business Associate's list
create or replace function private.negotiation_json(n public.quotation_negotiations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', n.id, 'proposalId', p.id, 'quotationId', p.published_quotation_id, 'quotationNo', n.quotation_no, 'version', p.version, 'token', p.token,
           'status', n.status, 'closed', n.closed_at is not null, 'expired', p.expires_at < now(), 'expiresAt', p.expires_at,
           'expectedAmount', n.expected_amount, 'agreedAmount', n.agreed_amount, 'message', n.client_message,
           'addons', (select coalesce(jsonb_agg(jsonb_build_object('service', a ->> 'service', 'plan', a ->> 'plan', 'price', (a ->> 'price')::numeric, 'gst', (a ->> 'gst')::numeric)), '[]'::jsonb) from jsonb_array_elements(n.addons) a),
           'client', (select jsonb_build_object('name', l.name, 'company', l.company, 'phone', private.lead_wa_number(l.id)) from public.customers l where l.id = p.customer_id),
           'requestedAt', n.requested_at, 'updatedAt', n.updated_at, 'isMine', p.owner_id = private.my_id(),
           'lastSeq', (select max(m.seq) from public.quotation_negotiation_messages m where m.negotiation_id = n.id))
         || private.negotiation_figures(n, p)
    from public.quotation_proposals p where p.id = n.proposal_id
$$;
revoke all on function private.negotiation_json(public.quotation_negotiations) from public, anon, authenticated;

-- Queues the client's WhatsApp message for an answer (one per answer); nothing without a valid number
create or replace function private.negotiation_whatsapp(p public.quotation_proposals, p_event text, p_amount numeric, p_seq bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_num text := private.proposal_number(p);
begin
  if v_num is null then return; end if;
  insert into public.proposal_whatsapp_dispatches (proposal_id, version, dedupe_key, recipient_masked, requested_by, event, amount)
  values (p.id, p.version, 'PROPNEG|' || p.id || '|' || p_seq, left(v_num, 2) || 'XXXXXX' || right(v_num, 2), private.my_id(), p_event, p_amount)
  on conflict (dedupe_key) do nothing;
end $$;
revoke all on function private.negotiation_whatsapp(public.quotation_proposals, text, numeric, bigint) from public, anon, authenticated;

-- The percentage offer does not apply on top of an agreed price
create or replace function private.proposal_offer_live(p public.quotation_proposals)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p.offer_pct is not null and p.offer_until > now()
               and not exists (select 1 from public.quotation_proposal_versions v where v.proposal_id = p.id and v.version = p.version and v.snapshot ? 'negotiated')
              then jsonb_build_object('pct', p.offer_pct, 'until', p.offer_until) end
$$;
revoke all on function private.proposal_offer_live(public.quotation_proposals) from public, anon, authenticated;

-- The client's recommendations (body of 20270604000300), without the services an agreed price already includes
create or replace function private.proposal_client_offers(p public.quotation_proposals, v public.quotation_proposal_versions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(o order by (o ->> 'key')::int) from jsonb_array_elements(
           case when jsonb_array_length(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) > 0 then v.snapshot -> 'offers'
                else coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = v.quotation_id), '[]'::jsonb) end) o
          where (o ->> 'key')::int <= 4
            and not exists (select 1 from jsonb_array_elements(coalesce(v.snapshot -> 'negotiated' -> 'addons', '[]'::jsonb)) a where a ->> 'service' = o ->> 'service')), '[]'::jsonb)
$$;
revoke all on function private.proposal_client_offers(public.quotation_proposals, public.quotation_proposal_versions) from public, anon, authenticated;

-- A new version of a proposal: the same quotation published again keeps the price agreed with the client; a revision of the quotation is the
-- Business Associate's answer to an open negotiation.
create or replace function private.tg_proposal_version_negotiation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o public.quotation_proposal_versions;
  n public.quotation_negotiations;
  v_total numeric;
begin
  if new.snapshot ? 'negotiated' then return new; end if;
  select * into o from public.quotation_proposal_versions where proposal_id = new.proposal_id order by version desc limit 1;
  if o.id is null then return new; end if;
  if o.quotation_id = new.quotation_id then
    if o.snapshot ? 'negotiated' then new.snapshot := new.snapshot || jsonb_build_object('negotiated', o.snapshot -> 'negotiated'); end if;
    return new;
  end if;
  select * into n from public.quotation_negotiations where proposal_id = new.proposal_id and closed_at is null for update;
  if n.id is not null then
    select total into v_total from public.ba_quotations where id = new.quotation_id;
    update public.quotation_negotiations set status = 'COUNTER_SENT', agreed_amount = v_total, addons = '[]'::jsonb, updated_at = now() where id = n.id;
    perform private.negotiation_say(n.id, 'ASSOCIATE', 'REVISION', v_total, 'The quotation was revised.', new.version, private.my_id());
  end if;
  return new;
end $$;
drop trigger if exists quotation_proposal_versions_negotiation on public.quotation_proposal_versions;
create trigger quotation_proposal_versions_negotiation before insert on public.quotation_proposal_versions
  for each row execute function private.tg_proposal_version_negotiation();

-- ---------------------------------------------------------------------------
-- The Business Associate's side
-- ---------------------------------------------------------------------------
create or replace function public.negotiation_list(p_mine boolean default true, p_status text default null, p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  with vis as (
    select n.* from public.quotation_negotiations n join public.quotation_proposals p on p.id = n.proposal_id
     where (p_status is null or n.status = p_status)
       and (p.owner_id = private.my_id() or (not coalesce(p_mine, true) and private.proposal_visible(p))))
  select jsonb_build_object('total', (select count(*) from vis),
    -- waiting for the caller's own answer: the tab's badge
    'pending', (select count(*) from public.quotation_negotiations n join public.quotation_proposals p on p.id = n.proposal_id
                 where p.owner_id = private.my_id() and n.status in ('NEW_REQUEST', 'UNDER_REVIEW')),
    'items', coalesce((select jsonb_agg(private.negotiation_json(x) order by x.status in ('NEW_REQUEST', 'UNDER_REVIEW') desc, x.updated_at desc)
                         from (select * from vis order by status in ('NEW_REQUEST', 'UNDER_REVIEW') desc, updated_at desc
                                offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) x), '[]'::jsonb)) into v;
  return v;
end $$;
revoke all on function public.negotiation_list(boolean, text, integer, integer) from public, anon;
grant execute on function public.negotiation_list(boolean, text, integer, integer) to authenticated;

create or replace function private.negotiation_full(n public.quotation_negotiations)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.negotiation_json(n) || jsonb_build_object('messages', private.negotiation_messages(n.id),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'), 'quantity', (i ->> 'quantity')::numeric,
                'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric, 'total', (i ->> 'total')::numeric) order by (i ->> 'position')::int), '[]'::jsonb)
                from public.quotation_proposals p join public.ba_quotations q on q.id = p.published_quotation_id, jsonb_array_elements(q.items) i where p.id = n.proposal_id),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'revision', (v.snapshot ->> 'revision')::int,
                   'total', coalesce((v.snapshot -> 'negotiated' ->> 'total')::numeric, (v.snapshot -> 'investment' ->> 'total')::numeric), 'agreed', v.snapshot ? 'negotiated', 'publishedAt', v.published_at)
                   order by v.version desc), '[]'::jsonb) from public.quotation_proposal_versions v where v.proposal_id = n.proposal_id),
    'whatsapp', (select jsonb_build_object('status', w.status, 'detail', w.detail, 'recipient', w.recipient_masked, 'updatedAt', w.updated_at)
                   from public.proposal_whatsapp_dispatches w where w.proposal_id = n.proposal_id and w.event is not null order by w.created_at desc limit 1))
$$;
revoke all on function private.negotiation_full(public.quotation_negotiations) from public, anon, authenticated;

create or replace function public.negotiation_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  n public.quotation_negotiations;
  p public.quotation_proposals;
begin
  select * into n from public.quotation_negotiations where id = p_id;
  select * into p from public.quotation_proposals where id = n.proposal_id;
  if p.id is null or not private.proposal_visible(p) then raise exception 'NOT_FOUND: Negotiation not found.' using errcode = 'P0001'; end if;
  return private.negotiation_full(n);
end $$;
revoke all on function public.negotiation_get(uuid) from public, anon;
grant execute on function public.negotiation_get(uuid) to authenticated;

-- The owner opened a new request: it is under review. Anyone else's reading changes nothing.
create or replace function public.negotiation_review(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.negotiation_get(p_id);
  update public.quotation_negotiations n set status = 'UNDER_REVIEW', updated_at = now()
   where n.id = p_id and n.status = 'NEW_REQUEST' and exists (select 1 from public.quotation_proposals p where p.id = n.proposal_id and p.owner_id = private.my_id());
  return public.negotiation_get(p_id);
end $$;
revoke all on function public.negotiation_review(uuid) from public, anon;
grant execute on function public.negotiation_review(uuid) to authenticated;

-- p_seen: the last message the Business Associate saw. A second click, or an answer to something the client has since changed, is refused.
create or replace function public.negotiation_respond(p_id uuid, p_action text, p_amount numeric, p_message text, p_seen bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  n public.quotation_negotiations;
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  q public.ba_quotations;
  f jsonb;
  v_text text := nullif(btrim(coalesce(p_message, '')), '');
  v_amount numeric;
  v_quoted numeric;
  v_lowest numeric;
  v_taxable numeric;
  v_seq bigint;
begin
  select * into n from public.quotation_negotiations where id = p_id;
  if n.id is null then raise exception 'NOT_FOUND: Negotiation not found.' using errcode = 'P0001'; end if;
  -- the proposal's owner only; locks the proposal, as the client's answer does
  p := private.proposal_mine(n.proposal_id);
  select * into n from public.quotation_negotiations where id = p_id for update;
  if p_action not in ('ACCEPT', 'COUNTER', 'DECLINE', 'MESSAGE') then raise exception 'VALIDATION_ERROR: Unknown answer.' using errcode = 'P0001'; end if;
  if length(coalesce(v_text, '')) > 2000 then raise exception 'VALIDATION_ERROR: The message is too long.' using errcode = 'P0001'; end if;
  if p_seen is distinct from (select max(m.seq) from public.quotation_negotiation_messages m where m.negotiation_id = n.id) then
    raise exception 'CONFLICT: This negotiation has a newer message. Look at it before you answer.' using errcode = 'P0001';
  end if;
  if n.closed_at is not null then raise exception 'CONFLICT: The client has already accepted this proposal.' using errcode = 'P0001'; end if;
  if p_action in ('DECLINE', 'MESSAGE') and length(coalesce(v_text, '')) < 3 then
    raise exception 'VALIDATION_ERROR: %', case when p_action = 'DECLINE' then 'Give the client a reason.' else 'Write a message.' end using errcode = 'P0001';
  end if;
  if p_action in ('ACCEPT', 'DECLINE') and n.status not in ('NEW_REQUEST', 'UNDER_REVIEW') then
    raise exception 'CONFLICT: This request has been answered already.' using errcode = 'P0001';
  end if;
  if p_action <> 'MESSAGE' and p.expires_at < now() then
    raise exception 'VALIDATION_ERROR: This proposal has expired. Use Edit quotation to publish a revision with a new validity.' using errcode = 'P0001';
  end if;

  if p_action in ('ACCEPT', 'COUNTER') then
    f := private.negotiation_figures(n, p);
    v_quoted := (f ->> 'quoted')::numeric; v_lowest := (f ->> 'lowest')::numeric;
    if p_action = 'ACCEPT' then
      if n.expected_amount is null then raise exception 'VALIDATION_ERROR: The client named no price. Send a counteroffer instead.' using errcode = 'P0001'; end if;
      v_amount := least(n.expected_amount, v_quoted);
    else
      v_amount := p_amount;
      if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2) then raise exception 'VALIDATION_ERROR: Enter the revised total in rupees.' using errcode = 'P0001'; end if;
      if v_amount > v_quoted then raise exception 'VALIDATION_ERROR: The revised total cannot be above the quotation total of Rs %.', to_char(v_quoted, 'FM999999999990.00') using errcode = 'P0001'; end if;
      if f ->> 'offerPct' is not null and v_amount > (f ->> 'payable')::numeric then
        raise exception 'VALIDATION_ERROR: With the current % %% offer the client already pays Rs %. Enter a lower total.', to_char((f ->> 'offerPct')::numeric, 'FM990.##'), to_char((f ->> 'payable')::numeric, 'FM999999999990.00') using errcode = 'P0001';
      end if;
    end if;
    if v_amount < v_lowest then
      raise exception 'FORBIDDEN: The approved discount limits allow no less than Rs % for this quotation. Send a counteroffer at or above it, or use Edit quotation: a larger discount goes through its usual approval.',
        to_char(v_lowest, 'FM999999999990.00') using errcode = '42501';
    end if;
    select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
    select * into q from public.ba_quotations where id = v.quotation_id;
    if q.status in ('ACCEPTED', 'REJECTED', 'EXPIRED') then raise exception 'CONFLICT: This quotation is %. Use Edit quotation to make a revision.', lower(q.status) using errcode = 'P0001'; end if;
    -- the agreed total keeps the quotation's share of GST
    v_taxable := round(v_amount * (q.taxable_total + (select coalesce(sum((a ->> 'price')::numeric), 0) from jsonb_array_elements(n.addons) a)) / nullif(v_quoted, 0), 2);
    insert into public.quotation_proposal_versions (proposal_id, version, quotation_id, snapshot, expires_at, published_by)
    values (p.id, p.version + 1, v.quotation_id, (v.snapshot - 'negotiated') || jsonb_build_object('version', p.version + 1, 'negotiated',
              jsonb_build_object('total', v_amount, 'was', v_quoted, 'saving', v_quoted - v_amount, 'taxable', v_taxable, 'tax', v_amount - v_taxable,
                'kind', p_action, 'addons', n.addons)), v.expires_at, private.my_id());
    update public.quotation_proposals set version = version + 1, published_at = now(), response = 'NONE', response_version = null, response_quotation_id = null,
           response_note = null, response_at = null, updated_at = now() where id = p.id returning * into p;
  end if;

  v_seq := private.negotiation_say(n.id, 'ASSOCIATE', p_action, v_amount, v_text, p.version, private.my_id());
  update public.quotation_negotiations set updated_at = now(), agreed_amount = coalesce(v_amount, agreed_amount),
         status = case p_action when 'ACCEPT' then 'ACCEPTED' when 'COUNTER' then 'COUNTER_SENT' when 'DECLINE' then 'DECLINED' else status end
   where id = n.id returning * into n;
  if p_action <> 'MESSAGE' then
    perform private.negotiation_whatsapp(p, p_action, v_amount, v_seq);
    perform private.write_audit('NEGOTIATION_' || p_action, 'ba_quotation', p.published_quotation_id, p.department_id, p.team_id,
      jsonb_build_object('negotiation', n.id, 'number', n.quotation_no, 'expected', n.expected_amount, 'quoted', v_quoted, 'amount', v_amount, 'version', p.version));
  end if;
  return private.negotiation_full(n);
end $$;
revoke all on function public.negotiation_respond(uuid, text, numeric, text, bigint) from public, anon;
grant execute on function public.negotiation_respond(uuid, text, numeric, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- The client's side (server only, through the public page's API)
-- ---------------------------------------------------------------------------
-- A message inside a negotiation the client has started
create or replace function public.proposal_public_message(p_token text, p_message text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  n public.quotation_negotiations;
  l public.quotation_negotiation_messages;
  v_text text := btrim(coalesce(p_message, ''));
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token for update;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if length(v_text) < 2 or length(v_text) > 2000 then raise exception 'VALIDATION_ERROR: Write a message of up to 2000 characters.' using errcode = 'P0001'; end if;
  select * into n from public.quotation_negotiations where proposal_id = p.id for update;
  if n.id is null or n.closed_at is not null then raise exception 'CONFLICT: There is no open negotiation on this proposal.' using errcode = 'P0001'; end if;
  select * into l from public.quotation_negotiation_messages where negotiation_id = n.id order by seq desc limit 1;
  -- a double click is one message
  if not (l.side = 'CLIENT' and l.kind = 'MESSAGE' and l.body = v_text and l.created_at > now() - interval '2 minutes') then
    perform private.negotiation_say(n.id, 'CLIENT', 'MESSAGE', null, v_text, p.version, null);
    update public.quotation_negotiations set updated_at = now() where id = n.id;
    perform private.notify_once(p.owner_id, 'NEGOTIATION_MESSAGE',
      left(coalesce((select coalesce(nullif(btrim(c.company), ''), c.name) from public.customers c where c.id = p.customer_id), 'A client') || ' wrote about quotation ' || n.quotation_no, 200),
      left(v_text, 1000), 'ba_quotation', p.published_quotation_id, jsonb_build_object('proposalId', p.id, 'negotiationId', n.id), 'urgent');
  end if;
  return private.negotiation_public(p.id);
end $$;
revoke all on function public.proposal_public_message(text, text) from public, anon, authenticated;
grant execute on function public.proposal_public_message(text, text) to service_role;

-- The client's answer (body of 20270604000300 with the negotiation)
create or replace function public.proposal_public_answer(p_token text, p_version integer, p_kind text, p_name text default null, p_note text default null,
  p_addons integer[] default null, p_expected numeric default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_ids integer[] := coalesce(p_addons, '{}');
  v_lines jsonb;
  v_total numeric(14, 2);
  v_gst boolean;
  v_note text := btrim(coalesce(p_note, ''));
  v_res jsonb;
  v_offer jsonb := null;
  v_pct numeric;
  v_disc numeric(14, 2) := 0;
  v_payable numeric(14, 2);
  v_saving numeric(14, 2) := 0;
  v_neg jsonb;
  v_all jsonb;
  v_asked text := nullif(left(btrim(coalesce(p_note, '')), 2000), '');
  n public.quotation_negotiations;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  -- one answer at a time for a proposal, so a double click cannot be saved twice
  select * into p from public.quotation_proposals where token = p_token for update;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  v_neg := v.snapshot -> 'negotiated';
  select * into n from public.quotation_negotiations where proposal_id = p.id for update;
  if cardinality(v_ids) > 6 or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'VALIDATION_ERROR: Choose each extra service once (at most 6).' using errcode = 'P0001';
  end if;
  if p_expected is not null and (p_kind <> 'CHANGES_REQUESTED' or p_expected <= 0 or p_expected > 1000000000) then
    raise exception 'VALIDATION_ERROR: Enter the price you expect in rupees.' using errcode = 'P0001';
  end if;
  v_gst := coalesce((v.snapshot -> 'investment' ->> 'gstApplicable')::boolean, false);
  -- the offers and prices the client saw in this version; a package or service withdrawn since then can no longer be added
  select jsonb_agg(jsonb_build_object('packageId', o ->> 'packageId', 'serviceCode', o ->> 'serviceCode', 'service', o ->> 'service', 'plan', o ->> 'plan', 'price', (o ->> 'price')::numeric,
           'gst', case when v_gst then round((o ->> 'price')::numeric * coalesce((o ->> 'gstRate')::numeric, 18) / 100, 2) else 0 end))
    into v_lines
    from jsonb_array_elements(private.proposal_client_offers(p, v)) o
   where (o ->> 'key')::int = any (v_ids) and not coalesce((o ->> 'included')::boolean, false) and (o ->> 'price') is not null
     and coalesce(o ->> 'status', 'PRICED') = 'PRICED'
     and case when nullif(o ->> 'packageId', '') is not null
              then exists (select 1 from public.catalog_packages c where c.package_id = o ->> 'packageId' and c.is_active and c.purchasable)
              else exists (select 1 from public.crm_services s where s.code = o ->> 'serviceCode' and s.is_active) end;
  if coalesce(jsonb_array_length(v_lines), 0) <> cardinality(v_ids) then
    raise exception 'VALIDATION_ERROR: One of the chosen services is no longer available. Reload the page and choose again.' using errcode = 'P0001';
  end if;
  -- with an agreed price, the services already in it come first
  v_all := coalesce(v_neg -> 'addons', '[]'::jsonb) || coalesce(v_lines, '[]'::jsonb);
  if p_kind = 'CHANGES_REQUESTED' and p.response = 'CHANGES_REQUESTED' and p.response_version = p.version and n.status in ('NEW_REQUEST', 'UNDER_REVIEW')
     and n.requested_version = p.version and n.expected_amount is not distinct from p_expected and n.client_message is not distinct from v_asked and n.addons = v_all then
    -- the same request sent again: it is saved already
    return jsonb_build_object('response', p.response, 'version', p.version, 'respondedAt', p.response_at, 'duplicate', true, 'negotiation', private.negotiation_public(p.id));
  end if;
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  -- the offer, while it lasts, on every eligible line (a standard price, an approved discount limit at or above the offer, no discount of its own);
  -- GST is charged on the reduced amount. The browser sends no amount.
  v_offer := private.proposal_offer_live(p);
  v_pct := (v_offer ->> 'pct')::numeric;
  -- per eligible line: the discount on its amount before GST, and the GST on the reduced amount (its GST reduced in the same proportion)
  select coalesce(sum(round(x.base * v_pct / 100, 2)), 0), coalesce(sum(round(x.base * v_pct / 100, 2) + x.gst - round(x.gst * (100 - v_pct) / 100, 2)), 0)
    into v_disc, v_saving
    from (select (i ->> 'taxable')::numeric as base, coalesce((i ->> 'gst')::numeric, 0) as gst
            from public.ba_quotations q, jsonb_array_elements(q.items) i
           where q.id = v.quotation_id and v_pct is not null
             and coalesce(private.proposal_item_cap(i ->> 'packageId', i ->> 'serviceCode', (i ->> 'discountPct')::numeric) >= v_pct, false)
          union all
          select (l ->> 'price')::numeric, coalesce((l ->> 'gst')::numeric, 0)
            from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l
           where v_pct is not null and coalesce(private.proposal_item_cap(l ->> 'packageId', l ->> 'serviceCode', 0) >= v_pct, false)) x;
  v_payable := (select q.total from public.ba_quotations q where q.id = v.quotation_id) + v_total - v_saving;
  if v_neg is not null then
    -- the agreed price replaces the percentage offer (never both); a service added on top is at its own price
    v_payable := (v_neg ->> 'total')::numeric + v_total;
    if p_kind = 'ACCEPTED' then
      v_note := btrim(v_note || E'\n' || 'Agreed price: Rs ' || to_char((v_neg ->> 'total')::numeric, 'FM999999999990.00') || ' (before the negotiation Rs '
        || to_char((v_neg ->> 'was')::numeric, 'FM999999999990.00') || '). Payable: Rs ' || to_char(v_payable, 'FM999999999990.00') || '.');
    end if;
  end if;
  if v_disc > 0 then
    v_note := btrim(v_note || E'\n' || 'Offer: ' || to_char(v_pct, 'FM990.##') || ' % until ' || to_char((v_offer ->> 'until')::timestamptz at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI')
      || ', saving Rs ' || to_char(v_disc, 'FM999999999990.00') || ' before GST. Payable: Rs ' || to_char(v_payable, 'FM999999999990.00') || '.');
  end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = v_all,
         addons_total = (select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) from jsonb_array_elements(v_all) l), expected_price = p_expected,
         offer_pct = case when v_disc > 0 then v_pct end, offer_discount = v_disc, payable_total = v_payable
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  -- the conversation (one per proposal): a request opens or re-opens it, an acceptance closes it
  if p_kind = 'CHANGES_REQUESTED' then
    insert into public.quotation_negotiations (proposal_id, quotation_no, status, expected_amount, client_message, client_name, addons, requested_version, requested_at)
    values (p.id, p.quotation_no, 'NEW_REQUEST', p_expected, v_asked, nullif(left(btrim(coalesce(p_name, '')), 120), ''), v_all, p.version, now())
    on conflict (proposal_id) do update set status = 'NEW_REQUEST', expected_amount = excluded.expected_amount, client_message = excluded.client_message,
      client_name = coalesce(excluded.client_name, public.quotation_negotiations.client_name), addons = excluded.addons, requested_version = excluded.requested_version,
      requested_at = now(), closed_at = null, updated_at = now()
    returning * into n;
    perform private.negotiation_say(n.id, 'CLIENT', 'REQUEST', p_expected, v_asked, p.version, null);
  elsif n.id is not null then
    update public.quotation_negotiations set status = 'ACCEPTED', agreed_amount = v_payable, closed_at = now(), updated_at = now() where id = n.id;
    perform private.negotiation_say(n.id, 'CLIENT', 'CLIENT_ACCEPT', v_payable, nullif(btrim(coalesce(p_note, '')), ''), p.version, null);
  end if;
  return v_res || jsonb_build_object('negotiation', private.negotiation_public(p.id)) || jsonb_build_object('addonsTotal', v_total, 'offerDiscount', v_disc, 'payableTotal', v_payable);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

create or replace function public.proposal_public_view(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
  v_offer jsonb;
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
  if p.expires_at < now() then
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
    -- the agreed price of this version (a counteroffer or an accepted request, 20270606000100) without its internal codes, and the conversation
    || jsonb_build_object('negotiated', case when v.snapshot ? 'negotiated' then (v.snapshot -> 'negotiated') || jsonb_build_object('addons',
         (select coalesce(jsonb_agg(a - 'packageId' - 'serviceCode'), '[]'::jsonb) from jsonb_array_elements(v.snapshot -> 'negotiated' -> 'addons') a)) end,
         'negotiation', private.negotiation_public(p.id))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

create or replace function public.proposal_whatsapp_claim(p_limit integer default 5, p_mode text default 'dry_run', p_lease_seconds integer default 300)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x public.proposal_whatsapp_dispatches;
  p public.quotation_proposals;
  v_ids uuid[] := '{}';
  v_why text;
begin
  if p_mode not in ('dry_run', 'live') then raise exception 'VALIDATION_ERROR: Unknown mode.' using errcode = 'P0001'; end if;
  -- a live attempt whose result was never recorded is not repeated (it may have been sent)
  update public.proposal_whatsapp_dispatches
     set status = case when p_mode = 'live' then 'FAILED' else 'PENDING' end,
         detail = case when p_mode = 'live' then 'The result of the last attempt was not recorded. It was not repeated so the client is not sent it twice; use Send again.' else detail end,
         failed_at = case when p_mode = 'live' then now() else failed_at end, locked_until = null, updated_at = now()
   where status = 'PROCESSING' and locked_until < now();
  for x in
    select * from public.proposal_whatsapp_dispatches w
     where w.status in ('PENDING', 'RETRY') and w.next_attempt_at <= now()
     order by w.next_attempt_at, w.created_at
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    select * into p from public.quotation_proposals where id = x.proposal_id;
    v_why := case
      when p.version <> x.version then 'A newer version was published; send that one.'
      when p.expires_at < now() then 'The proposal has expired.'
      when private.proposal_number(p) is null then 'The client has no valid WhatsApp or mobile number.' end;
    if v_why is not null then
      update public.proposal_whatsapp_dispatches set status = 'SKIPPED', detail = v_why, locked_until = null, updated_at = now() where id = x.id;
      continue;
    end if;
    update public.proposal_whatsapp_dispatches set status = 'PROCESSING', attempts = x.attempts + 1,
           locked_until = now() + make_interval(secs => greatest(30, coalesce(p_lease_seconds, 300))), updated_at = now()
     where id = x.id;
    v_ids := v_ids || x.id;
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', w.id, 'attempts', w.attempts, 'proposalId', pp.id, 'version', w.version, 'token', pp.token,
             'customerName', l.name, 'businessName', coalesce(nullif(btrim(l.company), ''), l.name), 'to', '+91' || private.proposal_number(pp),
             'total', q.total, 'quotationNo', q.quotation_no, 'revision', q.revision, 'expiresAt', pp.expires_at,
             'event', w.event, 'amount', w.amount, 'associateName', b.full_name, 'associatePhone', private.mobile10(b.phone)) order by w.created_at)
      from public.proposal_whatsapp_dispatches w
      join public.quotation_proposals pp on pp.id = w.proposal_id
      join public.customers l on l.id = pp.customer_id
      left join public.ba_quotations q on q.id = pp.published_quotation_id
      left join public.profiles b on b.id = pp.owner_id
     where w.id = any (v_ids)), '[]'::jsonb);
end $$;
revoke all on function public.proposal_whatsapp_claim(integer, text, integer) from public, anon, authenticated;
grant execute on function public.proposal_whatsapp_claim(integer, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Requests saved before this migration and still waiting for an answer open their conversation
-- ---------------------------------------------------------------------------
with fresh as (
  insert into public.quotation_negotiations (proposal_id, quotation_no, status, expected_amount, client_message, client_name, addons, requested_version, requested_at, created_at, updated_at)
  select p.id, p.quotation_no, 'NEW_REQUEST', r.expected_price, r.note, r.name, coalesce(r.addons, '[]'::jsonb), r.version, r.created_at, r.created_at, r.created_at
    from public.quotation_proposals p
    join lateral (select x.* from public.quotation_proposal_responses x where x.proposal_id = p.id and x.kind = 'CHANGES_REQUESTED' order by x.created_at desc limit 1) r on true
   where p.response = 'CHANGES_REQUESTED'
  on conflict (proposal_id) do nothing returning id, proposal_id)
insert into public.quotation_negotiation_messages (negotiation_id, side, kind, amount, body, version, created_at)
select f.id, 'CLIENT', 'REQUEST', r.expected_price, r.note, r.version, r.created_at
  from fresh f join public.quotation_proposal_responses r on r.proposal_id = f.proposal_id and r.kind = 'CHANGES_REQUESTED' order by r.created_at;

notify pgrst, 'reload schema';

-- The automatic offer on every proposal (docs/QUOTATION_CART_AND_PROPOSALS.md, "Automatic offer"). On top of 20270604000300. The owner's rule:
-- every product takes the offer, a random 5 to 10 %, valid for 3 days.
-- 1. On the client's first visit to the link the server sets an offer of a random whole 5-10 %, until 23:59 (India time) of the third day after,
--    never beyond the proposal's validity. Once per proposal: it is not renewed after its deadline, and never set after the Business Associate
--    chose an offer or removed it (offer_decided). The Business Associate can still change or remove it.
-- 2. Every product can take an offer up to 10 % without a separate limit (a line with a discount of its own still takes none, so two discounts never
--    stack). An explicit approved limit still applies: a package or service with a limit below the offer is not discounted.
-- 3. The server still computes the amounts and enforces the deadline (unchanged from 20270604000300).
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000300.

alter table public.quotation_proposals add column if not exists offer_decided boolean not null default false;

-- The discount limit for one line or recommendation in an offer: its approved limit, or 10 % when none is set; null when it has its own discount
create or replace function private.proposal_item_cap(p_package text, p_service text, p_line_disc numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when coalesce(p_line_disc, 0) > 0 then null
              else coalesce(nullif(case when nullif(p_package, '') is not null
                     then (select k.max_discount_pct from public.catalog_packages k where k.package_id = p_package and k.is_active)
                     else (select sp.max_discount_pct from public.service_prices sp where sp.service_code = p_service and sp.is_active) end, 0), 10) end
$$;
revoke all on function private.proposal_item_cap(text, text, numeric) from public, anon, authenticated;

-- Starts the automatic offer once; returns the proposal as it is now
create or replace function private.proposal_auto_offer(p public.quotation_proposals)
returns public.quotation_proposals language plpgsql security definer set search_path = '' as $$
declare
  r public.quotation_proposals;
begin
  if p.offer_decided or p.offer_pct is not null or p.version = 0 or (p.expires_at is not null and p.expires_at <= now()) then return p; end if;
  update public.quotation_proposals
     set offer_pct = 5 + floor(random() * 6),
         offer_until = least(coalesce(expires_at, 'infinity'::timestamptz),
                             (((now() at time zone 'Asia/Kolkata')::date + 4)::timestamp at time zone 'Asia/Kolkata') - interval '1 minute'),
         offer_decided = true
   where id = p.id and not offer_decided and offer_pct is null
  returning * into r;
  if found then return r; end if;
  return p;
end $$;
revoke all on function private.proposal_auto_offer(public.quotation_proposals) from public, anon, authenticated;

create or replace function public.proposal_set_offer(p_id uuid, p_pct numeric, p_until timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
  v_info jsonb;
begin
  perform private.require_business_associate();
  perform 1 from public.quotation_proposals where id = p.id for update;
  if coalesce(p_pct, 0) = 0 then
    update public.quotation_proposals set offer_pct = null, offer_until = null, offer_decided = true, updated_at = now() where id = p.id returning * into p;
  else
    if p_pct < 0 or p_pct > 100 or p_pct <> round(p_pct, 2) then raise exception 'VALIDATION_ERROR: Enter the offer as a percentage between 0 and 100.' using errcode = 'P0001'; end if;
    if p_until is null or p_until <= now() then raise exception 'VALIDATION_ERROR: Choose an offer deadline in the future.' using errcode = 'P0001'; end if;
    if p.expires_at is not null and p_until > p.expires_at then
      raise exception 'VALIDATION_ERROR: The offer cannot last beyond the proposal''s validity (%).', to_char(p.expires_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'P0001';
    end if;
    v_info := private.proposal_offer_info(p, p_pct);
    if (v_info ->> 'eligibleLines')::int = 0 then
      raise exception 'FORBIDDEN: No service in this quotation has an approved discount limit of % %% or more (highest allowed: % %%). A larger discount needs its approval first.',
        to_char(p_pct, 'FM990.##'), coalesce(to_char((v_info ->> 'maxPct')::numeric, 'FM990.##'), '0') using errcode = '42501';
    end if;
    update public.quotation_proposals set offer_pct = p_pct, offer_until = p_until, offer_decided = true, updated_at = now() where id = p.id returning * into p;
  end if;
  perform private.write_audit('PROPOSAL_OFFER_SET', 'ba_quotation', p.quotation_id, p.department_id, p.team_id,
    jsonb_build_object('proposal', p.id, 'pct', p.offer_pct, 'until', p.offer_until));
  return private.proposal_offer_info(p, null);
end $$;
revoke all on function public.proposal_set_offer(uuid, numeric, timestamptz) from public, anon;
grant execute on function public.proposal_set_offer(uuid, numeric, timestamptz) to authenticated;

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
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

notify pgrst, 'reload schema';

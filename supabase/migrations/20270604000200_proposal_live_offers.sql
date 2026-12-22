-- The client's recommendations without a re-publish (docs/QUOTATION_CART_AND_PROPOSALS.md, "Default recommendations by industry").
-- A version published with no offers (published before the research arrived, or before 20270604000100's industry defaults) showed an empty
-- "Business problems. Our solutions." until the Business Associate published again. Now such a version reads the live recommendations
-- (private.proposal_offers on the proposal's quotation; prices from the catalogue and the BA's saved selling prices, never the browser).
-- A version published with offers keeps exactly what was published. The page and the answer read the same list, so a client adds what they saw.
-- proposal_public_view (latest 20270528000100) and proposal_public_answer (latest 20270602000100) are redefined in full with that one change.
-- Safe to run twice; paste it whole into the SQL editor. Run after 20270604000100.

create or replace function private.proposal_client_offers(p public.quotation_proposals, v public.quotation_proposal_versions)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when jsonb_array_length(coalesce(v.snapshot -> 'offers', '[]'::jsonb)) > 0 then v.snapshot -> 'offers'
              else coalesce((select private.proposal_offers(p, q) from public.ba_quotations q where q.id = p.quotation_id), '[]'::jsonb) end
$$;
revoke all on function private.proposal_client_offers(public.quotation_proposals, public.quotation_proposal_versions) from public, anon, authenticated;

create or replace function public.proposal_public_view(p_token text, p_count boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
  v public.quotation_proposal_versions;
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
  return v.snapshot || jsonb_build_object('offers', (select coalesce(jsonb_agg(o - 'packageId' - 'serviceCode'), '[]'::jsonb) from jsonb_array_elements(private.proposal_client_offers(p, v)) o))
    || jsonb_build_object('expired', false, 'response', case when p.response_version = p.version then p.response else 'NONE' end,
    'respondedAt', case when p.response_version = p.version then p.response_at end);
end $$;
revoke all on function public.proposal_public_view(text, boolean) from public, anon, authenticated;
grant execute on function public.proposal_public_view(text, boolean) to service_role;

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
begin
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,64}$' then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  select * into p from public.quotation_proposals where token = p_token;
  if p.id is null or p.version = 0 then raise exception 'NOT_FOUND: This proposal link is not valid.' using errcode = 'P0001'; end if;
  if p_version is distinct from p.version then
    raise exception 'CONFLICT: This proposal was updated. Reload the page to see the latest version before answering.' using errcode = 'P0001';
  end if;
  select * into v from public.quotation_proposal_versions where proposal_id = p.id and version = p.version;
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
  select coalesce(sum((l ->> 'price')::numeric + (l ->> 'gst')::numeric), 0) into v_total from jsonb_array_elements(coalesce(v_lines, '[]'::jsonb)) l;
  if cardinality(v_ids) > 0 then
    v_note := btrim(v_note || E'\n' || 'Services added by the client: ' ||
      (select string_agg((l ->> 'service') || coalesce(' (' || (l ->> 'plan') || ')', ''), ', ') from jsonb_array_elements(v_lines) l) ||
      ' (Rs ' || to_char(v_total, 'FM999999999990.00') || case when v_gst then ' with GST' else '' end || ').');
  end if;
  if p_expected is not null then v_note := btrim(v_note || E'\n' || 'Expected price: Rs ' || to_char(p_expected, 'FM999999999990.00') || '.'); end if;
  v_res := public.proposal_public_respond(p_token, p_version, p_kind, p_name, left(v_note, 2000));
  update public.quotation_proposal_responses r set addons = coalesce(v_lines, '[]'::jsonb), addons_total = v_total, expected_price = p_expected
   where r.id = (select x.id from public.quotation_proposal_responses x where x.proposal_id = p.id order by x.created_at desc limit 1);
  return v_res || jsonb_build_object('addonsTotal', v_total);
end $$;
revoke all on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) from public, anon, authenticated;
grant execute on function public.proposal_public_answer(text, integer, text, text, text, integer[], numeric) to service_role;

notify pgrst, 'reload schema';

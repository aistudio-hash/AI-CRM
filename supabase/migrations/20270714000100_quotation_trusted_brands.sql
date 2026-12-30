-- =============================================================================
-- Trusted brands on the client's quotation page (docs/QUOTATION_CART_AND_PROPOSALS.md).
-- One list of brands: name, logo, industries, display status, approval status. Kept by the people who keep the price catalogue
-- (private.can_manage_catalog: Super Admin and the Sales Department Head). A quotation shows a brand only when it is approved, switched on,
-- has a logo and is mapped to the client's industry. Every brand starts "waiting for approval". Safe to run again.
-- Until this is run the page shows the built-in logos, as before.
-- =============================================================================
create table if not exists public.quotation_brands (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  trades text[] not null check (cardinality(trades) between 1 and 12 and trades <@ array['jewellery', 'fashion', 'restaurant', 'bakery', 'healthcare',
    'salon', 'retail', 'education', 'realestate', 'technology', 'manufacturing', 'fitness']::text[]),
  logo_file text check (logo_file ~ '^[a-z0-9-]{1,60}$'),
  logo_data text check (char_length(logo_data) <= 150000 and logo_data ~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'),
  is_shown boolean not null default true,
  approved_at timestamptz,
  approved_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists quotation_brands_name_key on public.quotation_brands (lower(btrim(name)));
alter table public.quotation_brands enable row level security;
revoke all on public.quotation_brands from public, anon, authenticated;

insert into public.quotation_brands (name, trades, logo_file)
select v.name, array[v.trade], v.logo_file
  from (values
    ('Lodha', 'realestate', 'lodha'), ('TigerEye Estate', 'realestate', null), ('Kolte-Patil Developers', 'realestate', 'kolte-patil'),
    ('Lakmé Salon', 'salon', null), ('Karemal Salon', 'salon', null),
    ('PNG Jewellers', 'jewellery', 'png-jewellers'), ('Tanishq', 'jewellery', 'tanishq'), ('Malabar Gold & Diamonds', 'jewellery', 'malabar-gold'),
    ('Maharaja Jewellers', 'jewellery', null), ('Sai Ram Jewellers', 'jewellery', null),
    ('Reliance Trends', 'fashion', 'reliance-trends'), ('Raymond', 'fashion', 'raymond'), ('Cambridge', 'fashion', null), ('Peter England', 'fashion', null),
    ('Urban Gym', 'fitness', null),
    ('J.K. Shah Classes', 'education', 'jk-shah-classes'), ('Bharati Vidyapeeth', 'education', 'bharati-vidyapeeth'), ('Disha Academy', 'education', null)
  ) as v (name, trade, logo_file)
on conflict (lower(btrim(name))) do nothing;

create or replace function private.brand_json(b public.quotation_brands)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'name', b.name, 'trades', to_jsonb(b.trades), 'logo', coalesce(b.logo_data, '/logos/clients/' || b.logo_file || '.png'),
    'show', b.is_shown, 'approved', b.approved_at is not null, 'approvedAt', b.approved_at)
$$;
revoke all on function private.brand_json(public.quotation_brands) from public, anon, authenticated;

create or replace function public.quotation_brands_list()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.can_manage_catalog(), false) then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can manage the trusted brands.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(private.brand_json(b) order by b.trades[1], b.created_at, b.name) from public.quotation_brands b), '[]'::jsonb));
end $$;
revoke all on function public.quotation_brands_list() from public, anon;
grant execute on function public.quotation_brands_list() to authenticated;

-- adds a brand (p_id null) or changes one; a logo that is not sent stays as it is
create or replace function public.quotation_brand_save(p_id uuid, p_brand jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.quotation_brands;
  v_name text := btrim(coalesce(p_brand ->> 'name', ''));
  v_logo text := nullif(p_brand ->> 'logo', '');
  v_approved boolean := coalesce((p_brand ->> 'approved')::boolean, false);
  v_trades text[];
begin
  if not coalesce(private.can_manage_catalog(), false) then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can manage the trusted brands.' using errcode = 'P0001';
  end if;
  if char_length(v_name) not between 2 and 80 then raise exception 'VALIDATION_ERROR: Enter the brand name (2 to 80 letters).' using errcode = 'P0001'; end if;
  select coalesce(array_agg(distinct t), '{}') into v_trades
    from jsonb_array_elements_text(case when jsonb_typeof(p_brand -> 'trades') = 'array' then p_brand -> 'trades' else '[]'::jsonb end) t;
  if cardinality(v_trades) = 0 or not v_trades <@ array['jewellery', 'fashion', 'restaurant', 'bakery', 'healthcare', 'salon', 'retail', 'education',
       'realestate', 'technology', 'manufacturing', 'fitness']::text[] then
    raise exception 'VALIDATION_ERROR: Choose at least one industry.' using errcode = 'P0001';
  end if;
  if v_logo is not null and (char_length(v_logo) > 150000 or v_logo !~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$') then
    raise exception 'VALIDATION_ERROR: The logo must be a PNG, WebP or JPEG image under 100 KB.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.quotation_brands x where lower(btrim(x.name)) = lower(v_name) and x.id is distinct from p_id) then
    raise exception 'CONFLICT: A brand with this name is already in the list.' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.quotation_brands (name, trades, logo_data, is_shown, approved_at, approved_by)
    values (v_name, v_trades, v_logo, coalesce((p_brand ->> 'show')::boolean, true), case when v_approved then now() end, case when v_approved then auth.uid() end)
    returning * into b;
  else
    update public.quotation_brands q set name = v_name, trades = v_trades, logo_data = coalesce(v_logo, q.logo_data),
        is_shown = coalesce((p_brand ->> 'show')::boolean, q.is_shown),
        approved_at = case when v_approved then coalesce(q.approved_at, now()) end,
        approved_by = case when v_approved then coalesce(q.approved_by, auth.uid()) end, updated_at = now()
     where q.id = p_id returning * into b;
    if b.id is null then raise exception 'NOT_FOUND: This brand is no longer in the list.' using errcode = 'P0001'; end if;
  end if;
  if b.approved_at is not null and b.logo_data is null and b.logo_file is null then
    raise exception 'VALIDATION_ERROR: Add the brand''s logo before approving it.' using errcode = 'P0001';
  end if;
  perform private.write_audit(case when p_id is null then 'QUOTATION_BRAND_ADDED' else 'QUOTATION_BRAND_CHANGED' end, 'quotation_brand', b.id, null, null,
    jsonb_build_object('name', b.name, 'trades', to_jsonb(b.trades), 'shown', b.is_shown, 'approved', b.approved_at is not null, 'newLogo', v_logo is not null));
  return private.brand_json(b);
end $$;
revoke all on function public.quotation_brand_save(uuid, jsonb) from public, anon;
grant execute on function public.quotation_brand_save(uuid, jsonb) to authenticated;

create or replace function public.quotation_brand_delete(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.quotation_brands;
begin
  if not coalesce(private.can_manage_catalog(), false) then
    raise exception 'FORBIDDEN: Only the Super Admin or the Sales Department Head can manage the trusted brands.' using errcode = 'P0001';
  end if;
  delete from public.quotation_brands where id = p_id returning * into b;
  if b.id is null then raise exception 'NOT_FOUND: This brand is no longer in the list.' using errcode = 'P0001'; end if;
  perform private.write_audit('QUOTATION_BRAND_REMOVED', 'quotation_brand', b.id, null, null, jsonb_build_object('name', b.name));
  return jsonb_build_object('removed', true);
end $$;
revoke all on function public.quotation_brand_delete(uuid) from public, anon;
grant execute on function public.quotation_brand_delete(uuid) to authenticated;

-- what a quotation page may show for one industry: approved, switched on, with a logo (name and picture only)
create or replace function public.proposal_brands(p_trade text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'logo', coalesce(b.logo_data, '/logos/clients/' || b.logo_file || '.png'))
           order by b.created_at, b.name), '[]'::jsonb)
    from public.quotation_brands b
   where b.approved_at is not null and b.is_shown and (b.logo_data is not null or b.logo_file is not null) and p_trade = any (b.trades)
$$;
revoke all on function public.proposal_brands(text) from public, anon;
grant execute on function public.proposal_brands(text) to authenticated, service_role;

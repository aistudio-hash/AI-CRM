-- =============================================================================
-- The client's own logo on their quotation page. The Business Associate who owns the proposal uploads it; until then the page shows initials.
-- Safe to run twice.
-- =============================================================================
alter table public.quotation_proposals add column if not exists client_logo text;

-- the owner reads and sets it; p_set = false only reads, null with p_set = true removes it
create or replace function public.proposal_client_logo(p_id uuid, p_logo text default null, p_set boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals;
begin
  select * into p from public.quotation_proposals where id = p_id for update;
  if p.id is null then raise exception 'NOT_FOUND: The proposal was not found.' using errcode = 'P0001'; end if;
  if p.owner_id is distinct from private.my_id() then
    raise exception 'FORBIDDEN: Only the Business Associate who prepared this quotation can change its logo.' using errcode = '42501';
  end if;
  if p_set then
    if p_logo is not null and (length(p_logo) > 150000 or p_logo !~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$') then
      raise exception 'VALIDATION_ERROR: The logo must be a PNG, WebP or JPEG image under 100 KB.' using errcode = 'P0001';
    end if;
    update public.quotation_proposals set client_logo = p_logo, updated_at = now() where id = p.id returning * into p;
  end if;
  return jsonb_build_object('logo', p.client_logo);
end $$;
revoke all on function public.proposal_client_logo(uuid, text, boolean) from public, anon;
grant execute on function public.proposal_client_logo(uuid, text, boolean) to authenticated;

-- the client's page, through the server only
create or replace function public.proposal_public_client_logo(p_token text)
returns text language sql stable security definer set search_path = '' as $$
  select client_logo from public.quotation_proposals where token = p_token
$$;
revoke all on function public.proposal_public_client_logo(text) from public, anon, authenticated;
grant execute on function public.proposal_public_client_logo(text) to service_role;

notify pgrst, 'reload schema';

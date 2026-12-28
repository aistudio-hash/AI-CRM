-- =============================================================================
-- Support adds, corrects and removes a client's campaigns on screen. Until now public.service_campaigns (20261101000100) was filled only by
-- the Excel import. The client's Campaigns page already reads this table (client_campaigns()), so what is saved here shows there; it is not
-- changed. Who may do it: private.can_serve_client, the same people who log the client's calendar.
-- Additive and safe to run twice: three new functions, no table, policy or data change.
-- =============================================================================

create or replace function private.service_campaign_json(sc public.service_campaigns)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', sc.id, 'serviceCode', sc.service_code, 'serviceName', (select s.name from public.crm_services s where s.code = sc.service_code),
    'name', sc.name, 'template', sc.template, 'sentOn', sc.sent_on, 'audienceType', sc.audience_type, 'audienceSize', sc.audience_size,
    'sent', sc.sent, 'delivered', sc.delivered, 'read', sc.read, 'replied', sc.replied, 'failed', sc.failed, 'status', sc.status)
$$;
revoke all on function private.service_campaign_json(public.service_campaigns) from public, anon, authenticated;

-- Staff: the client's campaigns, newest first, and the services to choose from.
create or replace function public.client_campaign_list(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_serve_client(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'hasClientLogin', exists (select 1 from public.customer_client_accounts a where a.customer_id = p_customer),
    'services', coalesce((select jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.sort_order, s.name)
                            from public.customer_services cs join public.crm_services s on s.code = cs.service_code
                           where cs.customer_id = p_customer), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(private.service_campaign_json(sc) order by sc.sent_on desc nulls last, sc.created_at desc)
                             from public.service_campaigns sc where sc.customer_id = p_customer), '[]'::jsonb));
end $$;
revoke all on function public.client_campaign_list(uuid) from public, anon;
grant execute on function public.client_campaign_list(uuid) to authenticated;

-- Staff: add a campaign (p_id null) or correct one (p_id set; p_customer is then ignored, the campaign stays with its customer).
create or replace function public.save_client_campaign(p_id uuid, p_customer uuid, p_campaign jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers;
  old public.service_campaigns;
  n public.service_campaigns;
  k text;
  v numeric;
begin
  if p_id is not null then
    select * into old from public.service_campaigns where id = p_id for update;
    if old.id is null or not private.can_serve_client(old.customer_id) then
      raise exception 'NOT_FOUND: Campaign not found.' using errcode = 'P0001';
    end if;
  elsif not private.can_serve_client(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = coalesce(old.customer_id, p_customer);

  n.service_code := private.import_text(p_campaign, 'serviceCode', 60);
  n.name := private.import_text(p_campaign, 'name');
  n.template := private.import_text(p_campaign, 'template');
  n.sent_on := private.import_date(p_campaign, 'sentOn');
  n.audience_type := private.import_text(p_campaign, 'audienceType', 60);
  n.status := private.import_text(p_campaign, 'status', 40);
  foreach k in array array['audienceSize', 'sent', 'delivered', 'read', 'replied', 'failed'] loop
    v := private.import_num(p_campaign, k);
    if v <> trunc(v) or v > 1000000000 then
      raise exception 'VALIDATION_ERROR: Use whole numbers up to 1,000,000,000.' using errcode = 'P0001';
    end if;
  end loop;
  n.audience_size := private.import_num(p_campaign, 'audienceSize');
  n.sent := private.import_num(p_campaign, 'sent');
  n.delivered := private.import_num(p_campaign, 'delivered');
  n.read := private.import_num(p_campaign, 'read');
  n.replied := private.import_num(p_campaign, 'replied');
  n.failed := private.import_num(p_campaign, 'failed');

  if n.name is null then
    raise exception 'VALIDATION_ERROR: Enter the campaign name.' using errcode = 'P0001';
  end if;
  if n.sent_on is null or n.sent_on < date '2015-01-01' or n.sent_on > private.office_today() then
    raise exception 'VALIDATION_ERROR: Choose the day the campaign was sent (today or earlier).' using errcode = 'P0001';
  end if;
  -- an imported campaign may keep a service that is no longer on the customer
  if n.service_code is null or (n.service_code is distinct from old.service_code
     and not exists (select 1 from public.customer_services s where s.customer_id = c.id and s.service_code = n.service_code)) then
    raise exception 'VALIDATION_ERROR: Choose one of the customer''s services.' using errcode = 'P0001';
  end if;
  if greatest(n.delivered, n.read, n.replied, n.failed) > n.sent then
    raise exception 'VALIDATION_ERROR: Delivered, read, replied and failed cannot be more than sent.' using errcode = 'P0001';
  end if;

  begin
    if p_id is null then
      insert into public.service_campaigns (customer_id, service_code, name, template, sent_on, audience_type, audience_size,
                                            sent, delivered, read, replied, failed, status, updated_by)
      values (c.id, n.service_code, n.name, n.template, n.sent_on, n.audience_type, n.audience_size,
              n.sent, n.delivered, n.read, n.replied, n.failed, n.status, (select private.my_id()))
      returning * into n;
    else
      update public.service_campaigns
         set service_code = n.service_code, name = n.name, template = n.template, sent_on = n.sent_on, audience_type = n.audience_type,
             audience_size = n.audience_size, sent = n.sent, delivered = n.delivered, read = n.read, replied = n.replied, failed = n.failed,
             status = n.status, updated_by = (select private.my_id()), updated_at = now()
       where id = p_id returning * into n;
    end if;
  exception when unique_violation then
    -- also what a double click on Save meets
    raise exception 'CONFLICT: This client already has a campaign with this name, service and date. Edit that one instead.' using errcode = 'P0001';
  end;
  perform private.write_audit(case when p_id is null then 'CLIENT_CAMPAIGN_ADDED' else 'CLIENT_CAMPAIGN_UPDATED' end, 'customer', c.id, c.department_id, c.team_id,
    jsonb_build_object('campaign', n.id, 'before', case when p_id is null then null else private.service_campaign_json(old) end, 'after', private.service_campaign_json(n)));
  return private.service_campaign_json(n);
end $$;
revoke all on function public.save_client_campaign(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_client_campaign(uuid, uuid, jsonb) to authenticated;

create or replace function public.delete_client_campaign(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  old public.service_campaigns;
begin
  select * into old from public.service_campaigns where id = p_id for update;
  if old.id is null or not private.can_serve_client(old.customer_id) then
    raise exception 'NOT_FOUND: Campaign not found.' using errcode = 'P0001';
  end if;
  delete from public.service_campaigns where id = p_id;
  perform private.write_audit('CLIENT_CAMPAIGN_DELETED', 'customer', old.customer_id, c.department_id, c.team_id,
    jsonb_build_object('campaign', p_id, 'before', private.service_campaign_json(old)))
    from public.customers c where c.id = old.customer_id;
end $$;
revoke all on function public.delete_client_campaign(uuid) from public, anon;
grant execute on function public.delete_client_campaign(uuid) to authenticated;

notify pgrst, 'reload schema';

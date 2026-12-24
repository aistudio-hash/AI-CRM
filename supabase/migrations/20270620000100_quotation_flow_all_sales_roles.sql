-- =============================================================================
-- The full quotation flow for every authorised Sales role (owner's request, 24 December 2026).
--
-- Until now the web proposal flow (research, editable selling price, one-step Finalise, proposal link) worked for the Business Associate only.
-- Publishing, offers, WhatsApp, tracking and negotiation already belong to whoever OWNS the quotation, so they need no change. This adds what was
-- missing for a Sales Executive, Team Lead, Department Head, CEO and Managing Director:
--   1. Selling price: quotation_save prices like ba_quotation_save (20270526000100): never below the standard price, a discount still needs its approval.
--   2. quotation_finalize_begin: 15 days' validity by default, payment terms no longer mandatory (as ba_quotation_finalize_begin).
--   3. Research belongs to the customer (customer_id) as well as to the Business Associate's contact. A lead without a contact can be researched without
--      making one: only Business Associates hold contacts (20270411000200). When a contact is made later, it gets the research.
--   4. quotation_client / quotation_research_request: the client's details and research for whoever may make a quotation for that client.
-- Who may use a customer is unchanged: private.quotation_can_use_customer and private.can_read_service_prices (never a Telecaller, another team, HR, Accounts).
-- Research stays once per client (ba_research_start) and starts only when a person asks.
--
-- Run by hand in the SQL editor. Safe to run twice. Nothing is deleted. The code works before it is run (the other roles keep the PDF flow until then).
-- Copied from the latest definitions; only what is said above changed.
-- =============================================================================

-- 0. Stops here, changing nothing, when the quotation release of 23 December has not been run
do $$ begin
  if to_regprocedure('private.ba_quote_calc(jsonb, boolean, boolean)') is null or to_regprocedure('private.proposal_auto_offer(public.quotation_proposals)') is null
     or to_regclass('public.quotation_negotiations') is null or to_regclass('public.research_service_map') is null then
    raise exception 'Run supabase/run_these_15_migrations_quotation_appointo_meet.sql first, then this file. Nothing was changed.';
  end if;
end $$;

-- 1. Research by customer -----------------------------------------------------
alter table public.ba_research_jobs add column if not exists customer_id uuid references public.customers(id) on delete cascade;
alter table public.ba_research_reports add column if not exists customer_id uuid references public.customers(id) on delete cascade;
update public.ba_research_jobs j set customer_id = c.lead_id from public.ba_contacts c where j.customer_id is null and c.id = j.contact_id;
update public.ba_research_reports r set customer_id = c.lead_id from public.ba_contacts c where r.customer_id is null and c.id = r.contact_id;
alter table public.ba_research_jobs alter column contact_id drop not null;
alter table public.ba_research_reports alter column contact_id drop not null;
alter table public.ba_research_jobs drop constraint if exists ba_research_jobs_client_check;
alter table public.ba_research_jobs add constraint ba_research_jobs_client_check check (customer_id is not null);
alter table public.ba_research_reports drop constraint if exists ba_research_reports_client_check;
alter table public.ba_research_reports add constraint ba_research_reports_client_check check (customer_id is not null);
create index if not exists ba_research_jobs_customer_idx on public.ba_research_jobs (customer_id, created_at desc);
create index if not exists ba_research_reports_customer_idx on public.ba_research_reports (customer_id, created_at desc);
-- one active job per client, whoever asked
create unique index if not exists ba_research_jobs_one_active_customer on public.ba_research_jobs (customer_id) where status in ('QUEUED', 'IN_PROGRESS');

-- the client and the contact fill each other; a report takes them from its job
create or replace function private.tg_ba_research_client()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'ba_research_reports' and new.customer_id is null then
    new.customer_id := (select j.customer_id from public.ba_research_jobs j where j.id = (to_jsonb(new) ->> 'job_id')::uuid);
  end if;
  if new.customer_id is null then new.customer_id := (select c.lead_id from public.ba_contacts c where c.id = new.contact_id); end if;
  if new.contact_id is null then new.contact_id := (select c.id from public.ba_contacts c where c.lead_id = new.customer_id); end if;
  return new;
end $$;
revoke all on function private.tg_ba_research_client() from public, anon, authenticated;
drop trigger if exists ba_research_jobs_client on public.ba_research_jobs;
create trigger ba_research_jobs_client before insert on public.ba_research_jobs for each row execute function private.tg_ba_research_client();
drop trigger if exists ba_research_reports_client on public.ba_research_reports;
create trigger ba_research_reports_client before insert on public.ba_research_reports for each row execute function private.tg_ba_research_client();

-- a contact made after the research was done gets it
create or replace function private.tg_ba_contact_research()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.ba_research_jobs set contact_id = new.id where customer_id = new.lead_id and contact_id is null;
  update public.ba_research_reports set contact_id = new.id where customer_id = new.lead_id and contact_id is null;
  return null;
end $$;
revoke all on function private.tg_ba_contact_research() from public, anon, authenticated;
drop trigger if exists ba_contacts_research on public.ba_contacts;
create trigger ba_contacts_research after insert on public.ba_contacts for each row execute function private.tg_ba_contact_research();

CREATE OR REPLACE FUNCTION public.ba_research_start(p_job uuid, p_worker text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
begin
  if p_worker = 'n8n' and exists (
    select 1 from public.ba_research_jobs q join public.ba_research_jobs d on d.customer_id = q.customer_id
     where q.id = p_job and d.id <> p_job and d.worker = 'n8n' and d.status in ('COMPLETED', 'PARTIAL')) then
    raise exception 'CONFLICT: This client already has its business research. It is done once per client to save research credit.';
  end if;
  update public.ba_research_jobs set status = 'IN_PROGRESS', started_at = now(), worker = left(p_worker, 80), stage = null, stages_done = '[]'::jsonb
   where id = p_job and status = 'QUEUED' returning * into j;
  if j.id is null then return null; end if;
  select * into c from public.ba_contacts where id = j.contact_id;
  select * into l from public.customers where id = coalesce(j.customer_id, c.lead_id);
  return jsonb_build_object('jobId', j.id, 'contactId', c.id,
    'business', coalesce(nullif(trim(l.company), ''), l.name), 'category', nullif(trim(l.business_category), ''), 'city', nullif(trim(l.city), ''),
    'address', nullif(trim(l.address), ''), 'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''), 'retry', j.retry);
end $function$;

CREATE OR REPLACE FUNCTION public.ba_research_claim(p_worker text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  j public.ba_research_jobs;
  c public.ba_contacts;
  l public.customers;
  prev jsonb;
begin
  select * into j from public.ba_research_jobs
   where status = 'QUEUED' or (status = 'IN_PROGRESS' and started_at < now() - interval '20 minutes' and worker is distinct from 'n8n')
   order by created_at, id limit 1 for update skip locked;
  if j.id is null then return null; end if;
  update public.ba_research_jobs set status = 'IN_PROGRESS', started_at = now(), worker = left(p_worker, 80), stage = null, stages_done = '[]'::jsonb
   where id = j.id returning * into j;
  select * into c from public.ba_contacts where id = j.contact_id;
  select * into l from public.customers where id = coalesce(j.customer_id, c.lead_id);
  if j.retry then
    select report into prev from public.ba_research_reports where customer_id = j.customer_id order by created_at desc, id limit 1;
  end if;
  return jsonb_build_object('jobId', j.id, 'contactId', c.id,
    'business', coalesce(nullif(trim(l.company), ''), l.name), 'category', nullif(trim(l.business_category), ''), 'city', nullif(trim(l.city), ''),
    'address', nullif(trim(l.address), ''), 'phone', nullif(trim(l.phone), ''), 'scopeWebsite', nullif(trim(c.profile ->> 'website'), ''),
    'retry', j.retry, 'previous', prev);
end $function$;

CREATE OR REPLACE FUNCTION private.proposal_candidates(p quotation_proposals, q ba_quotations)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (
    select rep.report from public.ba_research_reports rep
     where rep.customer_id = coalesce(p.customer_id, q.customer_id)
     order by rep.created_at desc limit 1
  ), ctx as (
    select lower(coalesce((select r.report::text from r), '') || ' ' || coalesce(p.insights::text, '')) as said,
           lower(coalesce((select concat_ws(' ', l.business_category, l.company, l.name) from public.customers l where l.id = q.customer_id), '')) as trade
  ), quoted as (
    select lower(btrim(coalesce(c.service_name, i ->> 'name'))) as name, coalesce(c.service_code, i ->> 'serviceCode') as code,
           lower(btrim(regexp_replace(coalesce(c.service_name, i ->> 'name', ''), '\s*(\(|–|-).*$', ''))) as svc
      from jsonb_array_elements(coalesce(q.items, '[]'::jsonb)) i
      left join public.catalog_packages c on c.package_id = i ->> 'packageId'
  ), rec as (
    select distinct on (x ->> 'serviceCode') x ->> 'serviceCode' as code, nullif(btrim(x ->> 'serviceName'), '') as service,
           nullif(btrim(x ->> 'problem'), '') as challenge, nullif(btrim(x ->> 'benefit'), '') as benefit, o.n
      from r, jsonb_array_elements(case when jsonb_typeof(r.report -> 'recommendations') = 'array' then r.report -> 'recommendations' else '[]'::jsonb end) with ordinality o(x, n)
     where coalesce(x ->> 'serviceCode', '') ~ '^[A-Z][A-Z0-9_]{1,59}$' and nullif(btrim(x ->> 'problem'), '') is not null
     order by x ->> 'serviceCode', o.n
  ), research as (
    select rec.n, rec.code as ref, 'RESEARCH' as source, left(rec.challenge, 300) as challenge, left(rec.benefit, 300) as benefit,
           coalesce(pk.service_name, sv.name, rec.service) as service, coalesce(pk.service_code, rec.code) as service_code, pk.package_id,
           coalesce(pk.plan_label, pk.unit_label, sp.unit_label) as plan, left(pk.description, 300) as description,
           case when pk.package_id is not null then 'PACKAGE' when sv.code is not null then 'SERVICE' else 'NONE' end as product,
           case when pk.package_id is not null then pk.price else sp.unit_price end as std,
           coalesce(case when pk.package_id is not null then pk.gst_rate else sp.gst_rate end, 18) as gst_rate
      from rec
      left join public.research_service_map m on m.research_code = rec.code
      left join lateral (
        -- the mapped (or same-code) package: the first with a standard price, else the first in the catalogue's order
        select c.* from public.catalog_packages c
         where (c.service_code = rec.code or c.service_name = m.catalog_service) and c.is_active and c.purchasable and c.category <> 'RECHARGE'
         order by (c.price is not null) desc, c.sort_order, c.price limit 1
      ) pk on true
      left join public.crm_services sv on sv.code = rec.code and sv.is_active
      left join public.service_prices sp on sp.service_code = rec.code and sp.is_active and pk.package_id is null
     -- never a service already in the quotation: by code, by the service itself (its name without plan or duration), or inside a quoted name
     where not exists (select 1 from quoted
                        where quoted.code in (rec.code, pk.service_code)
                           or quoted.svc in (lower(btrim(regexp_replace(pk.service_name, '\s*(\(|–|-).*$', ''))), lower(btrim(regexp_replace(coalesce(sv.name, rec.service, '-'), '\s*(\(|–|-).*$', ''))))
                           or strpos(quoted.name, nullif(lower(btrim(regexp_replace(coalesce(pk.service_name, ''), '\s*(\(|–|-).*$', ''))), '')) > 0
                           or strpos(quoted.name, nullif(lower(btrim(regexp_replace(coalesce(sv.name, rec.service, ''), '\s*(\(|–|-).*$', ''))), '')) > 0)
     order by rec.n limit 6
  ), rules(pattern, kind, test, reason, rank) as (values
    ('^whatsapp api registration', 'quoted', 'whatsapp', 'One-time set-up of your verified WhatsApp Business number.', 1),
    ('^template approval', 'quoted', 'whatsapp', 'Get your campaign templates approved by WhatsApp without the back-and-forth.', 2),
    ('^blue tick', 'quoted', 'whatsapp', 'A verified badge, so customers trust messages from your brand.', 3),
    ('^whatsapp chatbot', 'quoted', 'whatsapp', 'Answers common customer questions instantly, day and night.', 4),
    ('^gold rate automation', 'trade', 'jewel|gold|diamond|ornament', 'Sends today''s gold rate to your customers automatically.', 5),
    ('^bishi automation', 'trade', 'jewel|gold|diamond|ornament', 'Runs reminders and collections for your gold savings scheme.', 6),
    ('^petpooja integration', 'trade', 'restaurant|caf[eé]|food|bakery|sweet|hotel|kitchen|dhaba', 'Connects your Petpooja billing to automatic order updates.', 5),
    ('^booking automation', 'trade', 'salon|spa|beauty|parlou?r|clinic|dental|doctor|physio|gym|fitness|yoga|boutique|tailor|studio|clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic', 'Customers book appointments on WhatsApp and get reminders.', 5),
    -- the default growth opportunities by industry (no research needed; only active catalogue products the quotation does not have)
    ('^aiqr', 'trade', 'jewel|gold|diamond|ornament|silver|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|salon|spa|beauty|parlou?r|makeup|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'One QR for your counter and bills: customers see your offers, pay, save your number and find your store.', 0),
    ('^whatsapp chatbot', 'trade', 'jewel|gold|diamond|ornament|silver|restaurant|caf[eé]|food|bakery|cake|sweet|hotel|kitchen|dhaba|catering|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'Answers customer questions about products, prices and orders on WhatsApp, day and night.', 0),
    ('^sales automation', 'trade', 'salon|spa|beauty|parlou?r|makeup|retail|shop|store|mart|boutique|garment|cloth|fashion|textile|saree|footwear|electronic|furniture|supermarket|grocery|showroom', 'Follows up every enquiry and past customer automatically, so more of them buy again.', 0),
    ('^lead calling automation', 'trade', 'clinic|dental|dentist|doctor|physio|hospital|health|diagnostic|medical|patholog|ayurved|homoeo|homeo|derma|optic', 'Calls every new patient enquiry automatically, so none goes unanswered.', 0),
    ('^shopify integration', 'said', '\mshopify\M', 'Order and delivery updates from your Shopify store, sent automatically.', 7),
    ('^tally integration', 'said', '\mtally\M', 'Sends invoices and payment reminders straight from Tally.', 7),
    ('^crm integration', 'said', '\mcrm\M', 'Connects your messages to the CRM you already use.', 8),
    ('^instagram panel', 'said', '\minstagram\M', 'Answer Instagram messages from the same panel as WhatsApp.', 8),
    ('^lead calling automation', 'said', '\mcall(s|ing)?\M', 'Calls every new lead automatically, so none goes cold.', 9),
    ('^text message \(sms\)', 'said', '\msms\M', 'Reach customers by SMS where WhatsApp is not an option.', 9),
    ('^rcs messaging', 'said', '\mrcs\M', 'Rich, branded messages in the phone''s own messaging app.', 9),
    ('^sales automation', 'said', '\m(follow[- ]?ups?|leads?)\M', 'Follows up every enquiry automatically until it becomes a sale.', 9)
  ), catalogue as (
    -- one package per rule: the first with a standard price, else the first in the catalogue's order (the BA may price it)
    select distinct on (ru.pattern) c.*, ru.reason, ru.rank
      from public.catalog_packages c
      join rules ru on lower(c.service_name) ~ ru.pattern
      cross join ctx
     where c.is_active and c.purchasable and c.category <> 'RECHARGE'
       and case ru.kind when 'quoted' then exists (select 1 from quoted where quoted.name ~ ru.test)
                        when 'trade' then ctx.trade ~ ru.test
                        else ctx.said ~ ru.test end
       and not exists (select 1 from quoted where quoted.code = c.service_code or quoted.svc = lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))
                          or strpos(quoted.name, lower(btrim(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')))) > 0
                          or strpos(regexp_replace(quoted.name, '[^a-z0-9]', '', 'g'), regexp_replace(lower(regexp_replace(c.service_name, '\s*(\(|–|-).*$', '')), '[^a-z0-9]', '', 'g')) > 0)
       and not (lower(c.service_name) ~ 'chatbot' and exists (select 1 from quoted where quoted.name ~ 'chatbot'))
       and not exists (select 1 from research where lower(research.service) = lower(c.service_name))
     order by ru.pattern, ru.rank, (c.price is not null) desc, c.sort_order, c.price
  ), cand as (
    select n, ref, source, challenge, benefit, service, service_code, package_id, plan, description, product, std, gst_rate from research
    union all
    select 100 + row_number() over (order by c.rank, c.sort_order), c.package_id, 'CATALOGUE', '', c.reason, c.service_name, c.service_code, c.package_id,
           coalesce(c.plan_label, c.unit_label), left(c.description, 300), 'PACKAGE', c.price, coalesce(c.gst_rate, 18)
      from catalogue c
  ), priced as (
    select cand.*, coalesce((s ->> 'include')::boolean, true) as include, s ->> 'mode' as mode,
           case when jsonb_typeof(s -> 'price') = 'number' then (s ->> 'price')::numeric end as ap
      from cand left join lateral (select p.recommendation_prices -> cand.ref as s) x on true
  ), eff as (
    select priced.*,
           case when product = 'NONE' or mode = 'REQUEST' then null
                when std is not null then greatest(std, coalesce(ap, std))
                else ap end as price
      from priced
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'ref', ref, 'source', source, 'challenge', challenge, 'benefit', benefit, 'service', service, 'serviceCode', service_code, 'packageId', package_id,
      'plan', plan, 'description', description, 'product', product, 'standardPrice', std, 'gstRate', gst_rate,
      'include', include, 'requestPrice', mode = 'REQUEST', 'associatePrice', ap, 'price', price,
      'status', case when product = 'NONE' then 'NO_PRODUCT' when price is not null then 'PRICED' else 'REQUEST_PRICE' end,
      'priceSource', case when price is null then null when std is not null and price = std then 'STANDARD' else 'ASSOCIATE' end) order by n), '[]'::jsonb)
    from (select * from eff order by n limit 10) e
$function$;

-- 2. The client on the quotation screen ---------------------------------------
create or replace function private.quotation_client_allowed(p_customer uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.can_read_service_prices() and private.quotation_can_use_customer(p_customer), false)
$$;
revoke all on function private.quotation_client_allowed(uuid) from public, anon, authenticated;

create or replace function private.quotation_research(p_customer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'job', (select private.ba_research_job_json(j) from public.ba_research_jobs j where j.customer_id = p_customer order by j.created_at desc, j.id limit 1),
    'report', (select private.ba_research_report_json(r) from public.ba_research_reports r where r.customer_id = p_customer order by r.created_at desc, r.id limit 1))
$$;
revoke all on function private.quotation_research(uuid) from public, anon, authenticated;

-- what the CRM knows about a client the caller may quote for (no notes of the Business Associate, no meeting link), and the saved research
create or replace function public.quotation_client(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  l public.customers;
  c public.ba_contacts;
begin
  if not private.quotation_client_allowed(p_customer) then raise exception 'NOT_FOUND: Client not found.' using errcode = 'P0001'; end if;
  select * into l from public.customers where id = p_customer;
  select * into c from public.ba_contacts where lead_id = l.id;
  return jsonb_build_object('id', l.id, 'name', l.name, 'company', l.company, 'phone', l.phone, 'email', l.email, 'businessCategory', l.business_category,
    'city', l.city, 'address', l.address, 'pincode', l.pincode, 'leadSource', l.lead_source, 'notes', l.notes,
    'requirements', coalesce(nullif(btrim(c.requirements), ''), nullif(btrim(l.requirement), '')),
    'website', nullif(btrim(coalesce(c.profile ->> 'website', c.profile ->> 'websiteUrl', '')), ''),
    'instagram', nullif(btrim(coalesce(c.profile ->> 'instagram', '')), ''),
    'appointment', (select jsonb_build_object('startsAt', d.starts_at, 'status', d.status, 'with', (select p.full_name from public.profiles p where p.id = d.assigned_to))
                      from public.ba_demos d where d.contact_id = c.id order by d.starts_at desc limit 1),
    'research', private.quotation_research(l.id));
end $$;
revoke all on function public.quotation_client(uuid) from public, anon;
grant execute on function public.quotation_client(uuid) to authenticated;

-- "Generate business research" (paid): queues it for a client the caller may quote for; refused while one runs, or when one is saved
create or replace function public.quotation_research_request(p_customer uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  l public.customers;
  j public.ba_research_jobs;
begin
  if not private.quotation_client_allowed(p_customer) then raise exception 'NOT_FOUND: Client not found.' using errcode = 'P0001'; end if;
  select * into l from public.customers where id = p_customer for update;
  if exists (select 1 from public.ba_research_reports r where r.customer_id = l.id) then
    raise exception 'CONFLICT: This client already has its business research.' using errcode = 'P0001';
  end if;
  begin
    insert into public.ba_research_jobs (customer_id, requested_by) values (l.id, private.my_id()) returning * into j;
  exception when unique_violation then
    raise exception 'CONFLICT: Research is already waiting or running for this client.' using errcode = 'P0001';
  end;
  perform private.write_audit('QUOTATION_RESEARCH_REQUESTED', 'customer', l.id, l.department_id, l.team_id, jsonb_build_object('job', j.id));
  return private.ba_research_job_json(j);
end $$;
revoke all on function public.quotation_research_request(uuid) from public, anon;
grant execute on function public.quotation_research_request(uuid) to authenticated;

-- the caller's own request that could not be started (the server calls it when the research service refuses)
create or replace function public.quotation_research_cancel(p_job uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.ba_research_jobs;
begin
  update public.ba_research_jobs set status = 'CANCELLED', finished_at = now()
   where id = p_job and requested_by = private.my_id() and status = 'QUEUED' returning * into j;
  if j.id is null then raise exception 'NOT_FOUND: No research is waiting.' using errcode = 'P0001'; end if;
  return private.ba_research_job_json(j);
end $$;
revoke all on function public.quotation_research_cancel(uuid) from public, anon;
grant execute on function public.quotation_research_cancel(uuid) to authenticated;

-- the screens ask this first: a database without this migration has no such function, and the other roles then keep the PDF flow
create or replace function public.quotation_flow()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('proposalFirst', coalesce(private.can_read_service_prices(), false))
$$;
revoke all on function public.quotation_flow() from public, anon;
grant execute on function public.quotation_flow() to authenticated;

-- 3. Selling price and one-step finalise --------------------------------------
-- false while a package with no standard price has no price typed: such a draft is still saved with its PRICE_PENDING flag and cannot be finalised
create or replace function private.quotation_prices_typed(p_items jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select jsonb_typeof(p_items) is distinct from 'array' or not exists (
    select 1 from jsonb_array_elements(p_items) i join public.catalog_packages k on k.package_id = i ->> 'packageId'
     where k.price is null and (nullif(i ->> 'unitPrice', '') is null or coalesce(i ->> 'pricePending', '') = 'true'))
$$;
revoke all on function private.quotation_prices_typed(jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.quotation_save(p_id uuid, p_customer uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.ba_quotations;
  l public.customers;
  v_calc jsonb;
  v_gst boolean;
  v_content jsonb;
  v_ai boolean;
begin
  if jsonb_typeof(p_data) <> 'object' then raise exception 'VALIDATION_ERROR: The quotation is not valid.' using errcode = 'P0001'; end if;
  if p_id is null then
    select * into l from public.customers where id = p_customer;
    if l.id is null or not private.quotation_can_use_customer(l.id) then
      raise exception 'FORBIDDEN: You can make quotations only for the leads and customers you work on.' using errcode = '42501';
    end if;
  else
    q := private.quotation_mine(p_id);
    if q.status <> 'DRAFT' then raise exception 'CONFLICT: A finalised quotation cannot be changed. Create a new revision instead.' using errcode = 'P0001'; end if;
  end if;
  v_gst := coalesce((p_data ->> 'gstApplicable')::boolean, q.gst_applicable, false);
  v_calc := private.ba_quote_calc(coalesce(p_data -> 'items', q.items), v_gst, private.quotation_prices_typed(coalesce(p_data -> 'items', q.items)));
  v_content := coalesce(p_data -> 'content', q.content, '{}'::jsonb);
  if jsonb_typeof(v_content) <> 'object' or pg_column_size(v_content) > 100000 then raise exception 'VALIDATION_ERROR: The quotation text is too long.' using errcode = 'P0001'; end if;
  v_ai := coalesce((p_data ->> 'aiGenerated')::boolean, false);
  if nullif(p_data ->> 'validityDays', '') is not null and ((p_data ->> 'validityDays')::int < 1 or (p_data ->> 'validityDays')::int > 365) then
    raise exception 'VALIDATION_ERROR: The validity period must be between 1 and 365 days.' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.ba_quotations (quotation_no, contact_id, customer_id, owner_id, department_id, team_id, items, gst_applicable, subtotal, discount_total,
                                      taxable_total, tax_total, total, validity_days, payment_terms, timeline, notes, content, price_flags, ai_generated, ai_model,
                                      ai_generated_at, created_by)
    values ('QT-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.ba_quotation_seq')::text, 5, '0'), null, l.id, private.my_id(),
            l.department_id, l.team_id, v_calc -> 'lines', v_gst,
            (v_calc ->> 'subtotal')::numeric, (v_calc ->> 'discountTotal')::numeric, (v_calc ->> 'taxableTotal')::numeric, (v_calc ->> 'taxTotal')::numeric, (v_calc ->> 'total')::numeric,
            nullif(p_data ->> 'validityDays', '')::int, nullif(btrim(p_data ->> 'paymentTerms'), ''), nullif(btrim(p_data ->> 'timeline'), ''), nullif(btrim(p_data ->> 'notes'), ''),
            v_content, v_calc -> 'flags', v_ai, case when v_ai then p_data ->> 'aiModel' end, case when v_ai then now() end, private.my_id())
    returning * into q;
    perform private.write_audit('QUOTATION_CREATED', 'ba_quotation', q.id, q.department_id, q.team_id, jsonb_build_object('customer', l.id, 'number', q.quotation_no));
  else
    update public.ba_quotations set
      items = v_calc -> 'lines', gst_applicable = v_gst, subtotal = (v_calc ->> 'subtotal')::numeric, discount_total = (v_calc ->> 'discountTotal')::numeric,
      taxable_total = (v_calc ->> 'taxableTotal')::numeric, tax_total = (v_calc ->> 'taxTotal')::numeric, total = (v_calc ->> 'total')::numeric, price_flags = v_calc -> 'flags',
      validity_days = case when p_data ? 'validityDays' then nullif(p_data ->> 'validityDays', '')::int else validity_days end,
      payment_terms = case when p_data ? 'paymentTerms' then nullif(btrim(p_data ->> 'paymentTerms'), '') else payment_terms end,
      timeline = case when p_data ? 'timeline' then nullif(btrim(p_data ->> 'timeline'), '') else timeline end,
      notes = case when p_data ? 'notes' then nullif(btrim(p_data ->> 'notes'), '') else notes end,
      content = v_content,
      ai_generated = ai_generated or v_ai, ai_model = case when v_ai then p_data ->> 'aiModel' else ai_model end, ai_generated_at = case when v_ai then now() else ai_generated_at end,
      reviewed_by = case when v_ai then null else reviewed_by end, reviewed_at = case when v_ai then null else reviewed_at end,
      updated_at = now()
    where id = q.id returning * into q;
  end if;
  if coalesce((p_data ->> 'reviewed')::boolean, false) and q.reviewed_at is null then
    update public.ba_quotations set reviewed_by = private.my_id(), reviewed_at = now() where id = q.id returning * into q;
  end if;
  return private.quotation_full(q);
end $function$;

CREATE OR REPLACE FUNCTION public.quotation_finalize_begin(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.ba_quotations := private.quotation_mine(p_id);
begin
  if q.status <> 'DRAFT' then raise exception 'CONFLICT: This quotation is already finalised.' using errcode = 'P0001'; end if;
  if q.ai_generated and q.reviewed_at is null then raise exception 'VALIDATION_ERROR: Review the AI draft first and confirm that you have checked it.' using errcode = 'P0001'; end if;
  if jsonb_array_length(q.items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service.' using errcode = 'P0001'; end if;
  if q.claim_at is not null and q.claim_at > now() - interval '10 minutes' and q.claim_by is distinct from private.my_id() then
    raise exception 'CONFLICT: This quotation is being finalised.' using errcode = 'P0001';
  end if;
  -- as the Business Associate's (20270526000100): no mandatory validity or payment terms, valid for 15 days unless another period is set
  update public.ba_quotations set claim_by = private.my_id(), claim_at = now(), validity_days = coalesce(validity_days, 15) where id = q.id returning * into q;
  return private.quotation_full(q) || jsonb_build_object('departmentId', q.department_id, 'issuedOn', (now() at time zone 'Asia/Kolkata')::date,
    'pdfPath', format('%s/customers/%s/quotation-%s-r%s.pdf', q.department_id, q.customer_id, q.quotation_no, q.revision));
end $function$;

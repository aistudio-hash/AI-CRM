-- =============================================================================
-- Appointo booking form: the business details (migration 20270502000200). The Telecaller's / Sales Executive's demo form prefills them from the
-- lead (demo_booking_context), saves what is missing (demo_business_details_save: only EMPTY lead fields are filled, nothing is overwritten, no
-- second lead or contact is made), the Business Associate sees them (ba_lead_row) and the existing Business Research start reads them unchanged
-- (ba_research_start: business, category, city, address, website). Own department (dbd). Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo booking form: business details'
reset role;
\i supabase/migrations/20270502000200_demo_business_details.sql
\i supabase/migrations/20270502000200_demo_business_details.sql
\i supabase/migrations/20270502000300_demo_business_name.sql
\i supabase/migrations/20270502000300_demo_business_name.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dbd', 'DBD Business details') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'dbd' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dbd_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dbd') and t.name = 'Sales' $$;
create or replace function test.dbd_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DBD ' || p_name), p_meta);
  end if;
end $$;
select test.dbd_user('dbd_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dbd'), 'provisioned_head_division', 'SALES'));
select test.dbd_user('dbd_tl', jsonb_build_object('provisioned_by', test.id('dbd_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dbd_team()));
select test.dbd_user(n, jsonb_build_object('provisioned_by', test.id('dbd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dbd_team()))
  from unnest(array['dbd_tc', 'dbd_tc2', 'dbd_se', 'dbd_ba', 'dbd_ba2']) n;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dbd%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('dbd_tc'), test.id('dbd_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dbd_ba'), test.id('dbd_ba2'));
-- dbd_se: a Sales Executive = a team member of a Sales team without a sub role

-- a re-run starts clean
set session_replication_role = replica;
delete from ba_research_jobs where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DBD %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DBD %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DBD %');
delete from customers where name like 'DBD %';
set session_replication_role = origin;

insert into customers (name, company, phone, email, city, business_category, address, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DBD Fresh', 'Patil Traders', '+919866600001', null, null, null, null, test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DBD Full', 'Shah Textiles', '+919866600002', 'shah@example.com', 'Pune', 'Fashion & Apparel', 'MG Road', test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DBD SE', null, '+919866600003', null, null, null, null, test.dept('dbd'), test.dbd_team(), test.id('dbd_se'), 'LEAD', 'NEW', 'HOT', 'Field visit'),
  ('DBD BaFill', 'Kale Foods', '+919866600004', null, null, 'Restaurant', null, test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), test.id('dbd_ba'), test.id('dbd_tc') from customers l where l.name in ('DBD Fresh', 'DBD BaFill');
create or replace function test.dbd_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
create or replace function test.dbd_row(p_name text) returns public.customers language sql stable as $$ select c from public.customers c where c.name = p_name $$;
create or replace function test.dbd_contact(p_name text) returns public.ba_contacts language sql stable as $$
  select k from public.ba_contacts k join public.customers l on l.id = k.lead_id where l.name = p_name $$;
create or replace function test.dbd_err(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return null; exception when others then return sqlerrm; end $$;

\echo '   the form is prefilled from the lead'
select test.login('dbd_tc');
select test.check((public.demo_booking_context(test.dbd_lead('DBD Fresh')) -> 'business' ->> 'name') = 'Patil Traders'
                  and (public.demo_booking_context(test.dbd_lead('DBD Fresh')) -> 'business' ->> 'category') is null
                  and (public.demo_booking_context(test.dbd_lead('DBD Fresh')) -> 'business' ->> 'city') is null
                  and (public.demo_booking_context(test.dbd_lead('DBD Fresh')) -> 'business' ->> 'hasContact') = 'true',
  'a lead without category and city is prefilled with what it has; the form asks only for the rest');
select test.check((public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'business' ->> 'category') = 'Fashion & Apparel'
                  and (public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'business' ->> 'city') = 'Pune'
                  and (public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'business' ->> 'address') = 'MG Road'
                  and (public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'business' ->> 'email') = 'shah@example.com',
  'a complete lead is prefilled completely');
select test.check((public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'lead' ->> 'name') = 'DBD Full'
                  and (public.demo_booking_context(test.dbd_lead('DBD Full')) ? 'services') and (public.demo_booking_context(test.dbd_lead('DBD Full')) ? 'upcoming'),
  'the context keeps everything it had');

\echo '   what the form needs is checked in the database too'
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"city":"Pune"}')) like 'VALIDATION_ERROR: Choose the business category%',
  'a missing category is refused');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"category":"Food & Beverage"}')) like 'VALIDATION_ERROR: Enter the city%',
  'a missing city is refused');
select test.check((test.dbd_row('DBD Fresh')).business_category is null and (test.dbd_row('DBD Fresh')).city is null, 'and nothing was half saved');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"category":"Food & Beverage","city":"Pune","website":"not a site"}')) like 'VALIDATION_ERROR%website%',
  'a website that is not an address is refused');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"category":"Food & Beverage","city":"Pune","instagram":"hello there"}')) like 'VALIDATION_ERROR%Instagram%',
  'an Instagram value that is not a handle or link is refused');

\echo '   the Telecaller saves what was missing'
select public.demo_business_details_save(test.dbd_lead('DBD Fresh'),
  '{"category":"Food & Beverage","city":"Pune","address":"Koregaon Park","website":"patil.example.com","instagram":"@patiltraders","requirements":"WhatsApp API for orders"}'::jsonb) as r \gset
select test.check(:'r'::jsonb -> 'saved' @> '["category","city","address","website","instagram","requirements"]'::jsonb and (:'r'::jsonb ->> 'contact') = 'true',
  'category, city, area, website, Instagram and requirements are saved');
select test.check((test.dbd_row('DBD Fresh')).business_category = 'Food & Beverage' and (test.dbd_row('DBD Fresh')).city = 'Pune' and (test.dbd_row('DBD Fresh')).address = 'Koregaon Park',
  'the lead record carries category, city and area');
select test.check((test.dbd_contact('DBD Fresh')).profile ->> 'website' = 'https://patil.example.com'
                  and (test.dbd_contact('DBD Fresh')).profile ->> 'digitalPresence' like '%instagram.com/patiltraders%'
                  and (test.dbd_contact('DBD Fresh')).requirements like '%WhatsApp API for orders%',
  'the Business Associate''s client record carries website, Instagram and requirements');
select test.check((select count(*) from ba_contacts k join customers l on l.id = k.lead_id where l.name = 'DBD Fresh') = 1
                  and (select count(*) from customers where name = 'DBD Fresh') = 1, 'no second lead or contact was made');

\echo '   nothing is overwritten, and a second save adds nothing'
select public.demo_business_details_save(test.dbd_lead('DBD Fresh'),
  '{"category":"Jewellery","city":"Mumbai","address":"Other road","website":"https://other.example.com","instagram":"@patiltraders","requirements":"WhatsApp API for orders"}'::jsonb) as r2 \gset
select test.check((test.dbd_row('DBD Fresh')).business_category = 'Food & Beverage' and (test.dbd_row('DBD Fresh')).city = 'Pune' and (test.dbd_row('DBD Fresh')).address = 'Koregaon Park',
  'what the lead already has is kept');
select test.check(:'r2'::jsonb -> 'kept' @> '["category","city","address","website"]'::jsonb and (test.dbd_contact('DBD Fresh')).profile ->> 'website' = 'https://patil.example.com',
  'the answer says what was kept, and the website the Business Associate has stays');
select test.check((select count(*) from regexp_matches((test.dbd_contact('DBD Fresh')).requirements, 'WhatsApp API for orders', 'g')) = 1
                  and (select count(*) from regexp_matches((test.dbd_contact('DBD Fresh')).profile ->> 'digitalPresence', 'patiltraders', 'g')) = 1,
  'the same requirements and Instagram are never added twice');
select test.check(public.demo_business_details_save(test.dbd_lead('DBD Full'), '{"category":"Jewellery","city":"Mumbai"}'::jsonb) ->> 'contact' = 'false'
                  and (test.dbd_row('DBD Full')).city = 'Pune', 'a complete lead without a Business Associate yet: nothing changes, and no contact is made');
select test.check((select count(*) from ba_contacts k join customers l on l.id = k.lead_id where l.name = 'DBD Full') = 0, 'booking, not this form, creates the contact');

\echo '   who may save'
select test.login('dbd_tc2');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"category":"Food & Beverage","city":"Pune"}')) like 'NOT_FOUND%',
  'another Telecaller cannot save on this Telecaller''s lead');
select test.login('sup_plain');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"category":"Food & Beverage","city":"Pune"}')) like 'FORBIDDEN%',
  'someone who does not book demos is refused');
select test.login('dbd_se');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD Fresh'), '{"category":"Food & Beverage","city":"Pune"}')) like 'NOT_FOUND%',
  'a Sales Executive cannot save on a lead that is not theirs');
select public.demo_business_details_save(test.dbd_lead('DBD SE'), '{"company":"Joshi Steel","category":"Manufacturing","city":"Nashik","address":"MIDC"}'::jsonb) as r3 \gset
select test.check(:'r3'::jsonb -> 'saved' @> '["company","category","city","address"]'::jsonb and (:'r3'::jsonb ->> 'contact') = 'false'
                  and (test.dbd_row('DBD SE')).company = 'Joshi Steel' and (test.dbd_row('DBD SE')).city = 'Nashik',
  'a Sales Executive saves the business details of their own lead');
select test.check((public.demo_booking_context(test.dbd_lead('DBD SE')) -> 'business' ->> 'name') = 'Joshi Steel', 'and the form then shows them');

\echo '   the Business Associate'
select test.login('dbd_ba2');
select test.check(test.dbd_err(format('select public.demo_business_details_save(%L, %L::jsonb)', test.dbd_lead('DBD BaFill'), '{"category":"Restaurant","city":"Pune"}')) is not null,
  'a Business Associate who is not this client''s cannot save');
select test.login('dbd_ba');
select public.demo_business_details_save(test.dbd_lead('DBD BaFill'), '{"category":"Food & Beverage","city":"Satara"}'::jsonb) as r4 \gset
-- (a Business Associate cannot read the lead's own row: the result is checked as the owner)
reset role;
select test.check(:'r4'::jsonb -> 'saved' @> '["city"]'::jsonb and :'r4'::jsonb -> 'kept' @> '["category"]'::jsonb
                  and (test.dbd_row('DBD BaFill')).city = 'Satara' and (test.dbd_row('DBD BaFill')).business_category = 'Restaurant',
  'the client''s Business Associate completes a missing city, and the category already there stays');
select test.login('dbd_ba');
select test.check((select count(*) from jsonb_array_elements(public.ba_assigned_leads() -> 'items') x where x ->> 'clientName' = 'DBD Fresh'
                    and x ->> 'city' = 'Pune' and x ->> 'address' = 'Koregaon Park' and x ->> 'website' = 'https://patil.example.com'
                    and x ->> 'instagram' like '%instagram.com/patiltraders%' and x ->> 'businessCategory' = 'Food & Beverage' and x ->> 'businessName' = 'Patil Traders') = 1,
  'the Business Associate''s lead shows all the details the Telecaller gave');
select test.check((select count(*) from jsonb_array_elements(public.ba_assigned_leads() -> 'items') x where x ->> 'clientName' = 'DBD Fresh' and x ? 'location' and x ? 'requirements' and x ? 'stage') = 1,
  'and keeps everything it had');

select test.check((public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ->> 'city') = 'Pune'
                  and (public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ->> 'businessCategory') = 'Food & Beverage'
                  and (public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ->> 'instagram') like '%instagram.com/patiltraders%'
                  and (public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ->> 'address') = 'Koregaon Park'
                  and (public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) -> 'profile' ->> 'website') = 'https://patil.example.com',
  'the research workspace''s client carries the same city, category, area, website and Instagram the research will use');
select test.check((public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ? 'events') and (public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ? 'demos')
                  and (public.ba_contact_get((test.dbd_contact('DBD Fresh')).id) ? 'quotations'), 'and keeps everything it had');

\echo '   the existing Business Research reads them unchanged'
reset role;
insert into ba_research_jobs (contact_id, requested_by) values ((test.dbd_contact('DBD Fresh')).id, test.id('dbd_ba')) returning id \gset j_
select public.ba_research_start(:'j_id'::uuid, 'n8n') as s \gset
select test.check((:'s'::jsonb ->> 'business') = 'Patil Traders' and (:'s'::jsonb ->> 'category') = 'Food & Beverage' and (:'s'::jsonb ->> 'city') = 'Pune'
                  and (:'s'::jsonb ->> 'address') = 'Koregaon Park' and (:'s'::jsonb ->> 'scopeWebsite') = 'https://patil.example.com',
  'the research start receives the business, category, city, address and website the form collected');
\echo '   a Sales Executive''s whole path: details, the booking makes the contact, details again, the research input'
reset role;
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dbd'), test.dbd_team(), null, test.id('dbd_ba'), test.id('dbd_se') from customers l where l.name = 'DBD SE';
select test.login('dbd_se');
select public.demo_business_details_save(test.dbd_lead('DBD SE'), '{"website":"joshi.example.com","instagram":"@joshisteel","requirements":"Catalogue website"}'::jsonb) as r5 \gset
select test.check(:'r5'::jsonb -> 'saved' @> '["website","instagram","requirements"]'::jsonb and (:'r5'::jsonb ->> 'contact') = 'true', 'after the booking the website, Instagram and requirements reach the Business Associate''s client');
reset role;
select test.check((select count(*) from customers where name = 'DBD SE') = 1 and (select count(*) from ba_contacts k join customers l on l.id = k.lead_id where l.name = 'DBD SE') = 1, 'still one lead and one contact');
insert into ba_research_jobs (contact_id, requested_by) values ((test.dbd_contact('DBD SE')).id, test.id('dbd_ba')) returning id \gset j2_
select public.ba_research_start(:'j2_id'::uuid, 'n8n') as s2 \gset
select test.check((:'s2'::jsonb ->> 'business') = 'Joshi Steel' and (:'s2'::jsonb ->> 'category') = 'Manufacturing' and (:'s2'::jsonb ->> 'city') = 'Nashik'
                  and (:'s2'::jsonb ->> 'address') = 'MIDC' and (:'s2'::jsonb ->> 'scopeWebsite') = 'https://joshi.example.com',
  'the research start receives what a Sales Executive collected, as it does for a Telecaller');
\echo '   the business name is its own field (20270502000300)'
reset role;
select set_config('request.jwt.claims', '', false);
insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source, city, business_category) values
  ('DBD NameCopy', 'DBD NameCopy', '+919866600005', test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'Pune', 'Retail'),
  ('DBD NoCompany', null, '+919866600006', test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial', 'Pune', 'Retail');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dbd'), test.dbd_team(), test.id('dbd_tc'), test.id('dbd_ba'), test.id('dbd_tc') from customers l where l.name = 'DBD NameCopy';
select test.login('dbd_tc');
select test.check((public.demo_booking_context(test.dbd_lead('DBD NameCopy')) -> 'business' ->> 'name') is null
                  and (public.demo_booking_context(test.dbd_lead('DBD NoCompany')) -> 'business' ->> 'name') is null,
  'the customer''s name copied into the company, or no company, gives an EMPTY business name (never the customer''s name)');
select test.check((public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'business' ->> 'name') = 'Shah Textiles'
                  and (public.demo_booking_context(test.dbd_lead('DBD Full')) -> 'lead' ->> 'name') = 'DBD Full',
  'a genuine business name is prefilled, and the customer name stays its own field');
select public.demo_business_details_save(test.dbd_lead('DBD NameCopy'), '{"company":"Kale Foods"}'::jsonb) as r6 \gset
select test.check(:'r6'::jsonb -> 'saved' @> '["company"]'::jsonb and (test.dbd_row('DBD NameCopy')).company = 'Kale Foods' and (test.dbd_row('DBD NameCopy')).name = 'DBD NameCopy',
  'the typed business name replaces the copied one and the customer name is untouched');
select public.demo_business_details_save(test.dbd_lead('DBD Full'), '{"company":"Shah Textiles Pvt Ltd"}'::jsonb) as r7 \gset
select test.check((test.dbd_row('DBD Full')).company = 'Shah Textiles Pvt Ltd' and (test.dbd_row('DBD Full')).name = 'DBD Full', 'a business name the Telecaller corrects is saved');
select public.demo_business_details_save(test.dbd_lead('DBD NoCompany'), '{"company":"Rao Textiles"}'::jsonb) as r8 \gset
select test.check(:'r8'::jsonb -> 'saved' @> '["company"]'::jsonb and (test.dbd_row('DBD NoCompany')).company = 'Rao Textiles', 'an empty business name can be filled');
select test.login('dbd_ba');
select test.check((select count(*) from jsonb_array_elements(public.ba_assigned_leads() -> 'items') x where x ->> 'clientName' = 'DBD NameCopy' and x ->> 'businessName' = 'Kale Foods') = 1,
  'it reflects in the Business Associate''s lead');
reset role;
insert into ba_research_jobs (contact_id, requested_by) values ((test.dbd_contact('DBD NameCopy')).id, test.id('dbd_ba')) returning id \gset j3_
select public.ba_research_start(:'j3_id'::uuid, 'n8n') as s3 \gset
select test.check((:'s3'::jsonb ->> 'business') = 'Kale Foods', 'and in the existing research input');
\echo '--- Appointo booking form business details: done'

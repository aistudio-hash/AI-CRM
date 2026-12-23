-- =============================================================================
-- Sales pipeline Phase 2 (migration 20270528000100): service packages, what a lead is interested in, the pitch history.
-- Synthetic departments only:
--   spi-a: Sales team "Sales One" (tl1 Team Lead; m1, m2 members), Sales team "Sales Two" (tl2; m3), a Support team (sup); Department Head dha
--   spi-b: Sales team (mb); Department Head dhb
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 138. Sales Phase 2: packages, service interests, pitch history'
reset role;
\i supabase/migrations/20270528000100_sales_service_interest_pitch.sql
\i supabase/migrations/20270528000100_sales_service_interest_pitch.sql

delete from service_packages where name like 'SPI %';
delete from customers where department_id in (select id from departments where slug like 'spi-%');
delete from department_access where profile_id in (select id from profiles where email like 'spi.%@example.com');
delete from department_function_owner where department_id in (select id from departments where slug like 'spi-%');
delete from department_operations_owner where department_id in (select id from departments where slug like 'spi-%');
delete from auth.users where email like 'spi.%@example.com';
delete from test.users where name like 'spi\_%';
delete from teams where department_id in (select id from departments where slug like 'spi-%');
delete from departments where slug like 'spi-%';
insert into departments (slug, name) values ('spi-a', 'SPI Alpha'), ('spi-b', 'SPI Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('spi-a', 'Sales One', 'SALES'), ('spi-a', 'Sales Two', 'SALES'), ('spi-a', 'Support', 'SUPPORT'), ('spi-b', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.spiman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'spi.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SPI ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.spiman('spi_dha', 'DEPARTMENT_HEAD', 'spi-a', null, 'SALES');
select test.service(); select test.spiman('spi_dhb', 'DEPARTMENT_HEAD', 'spi-b', null, 'SALES');
select test.service(); select test.spiman('spi_tl1', 'TEAM_HEAD', 'spi-a', 'Sales One');
select test.service(); select test.spiman('spi_tl2', 'TEAM_HEAD', 'spi-a', 'Sales Two');
select test.service(); select test.spiman('spi_m1', 'TEAM_MEMBER', 'spi-a', 'Sales One');
select test.service(); select test.spiman('spi_m2', 'TEAM_MEMBER', 'spi-a', 'Sales One');
select test.service(); select test.spiman('spi_m3', 'TEAM_MEMBER', 'spi-a', 'Sales Two');
select test.service(); select test.spiman('spi_mb', 'TEAM_MEMBER', 'spi-b', 'Sales');
select test.service(); select test.spiman('spi_sup', 'TEAM_MEMBER', 'spi-a', 'Support');
reset role;
select set_config('request.jwt.claims', '', false);

create temp table sp (k text primary key, v uuid);
grant all on sp to authenticated, service_role;

-- two leads of m1 (own services AI_CRM + STARTER_PACKAGE; the second keeps AI_CRM + AI_QR for the conversion checks)
set role authenticated;
select test.login('spi_m1');
insert into sp select 'L1', public.create_lead(jsonb_build_object('ownerId', test.id('spi_m1'), 'name', 'SPI Lead One', 'company', 'SPI Co One', 'phone', '9876540101'), array['AI_CRM', 'STARTER_PACKAGE']);
insert into sp select 'L2', public.create_lead(jsonb_build_object('ownerId', test.id('spi_m1'), 'name', 'SPI Lead Two', 'company', 'SPI Co Two', 'phone', '9876540102'), array['AI_CRM', 'AI_QR']);
reset role;
select test.check((select count(*) = 2 from customers where id in (select v from sp)), 'fixture: two leads of the first member');

\echo '   1. packages: the Managing Director manages, everybody signed in reads'
set role authenticated;
select test.login('sa');
insert into sp select 'P1', public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Basic","defaultPrice":4999,"billingFrequency":"MONTHLY","description":"Basic plan"}');
insert into sp select 'P2', public.service_package_save(null, '{"serviceCode":"AI_QR","name":"SPI QR Pack","defaultPrice":1000}');
insert into sp select 'P3', public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Old","defaultPrice":100,"isActive":false}');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"spi basic"}')$$, 'the same name twice for a service', 'already has a package');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Bad","defaultPrice":10.5}')$$, 'a price with paise is refused', 'whole rupees');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Bad","defaultPrice":-1}')$$, 'a negative price is refused', 'whole rupees');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"NOT_A_SERVICE","name":"SPI Bad"}')$$, 'an unknown service', 'service');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Bad","billingFrequency":"DAILY"}')$$, 'an unknown billing frequency', 'billing frequency');
select test.must_fail($$select public.service_package_save(gen_random_uuid(), '{"name":"SPI Ghost"}')$$, 'an unknown package', 'not found');
select test.check((public.service_packages_list(true) @> '[{"name":"SPI Old","isActive":false}]'::jsonb), 'the Managing Director can list the inactive ones');
select public.service_package_save((select v from sp where k = 'P1'), '{"description":"Basic plan, edited"}');
select test.login('spi_dha');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Nope"}')$$, 'a Department Head cannot manage packages', 'Managing Director');
select test.login('spi_m1');
select test.must_fail($$select public.service_package_save(null, '{"serviceCode":"AI_CRM","name":"SPI Nope"}')$$, 'a member cannot manage packages', 'Managing Director');
select test.check(public.service_packages_list(false) @> '[{"name":"SPI Basic","defaultPrice":4999,"billingFrequency":"MONTHLY","serviceName":"AI CRM"}]'::jsonb
  and not (public.service_packages_list(false) @> '[{"name":"SPI Old"}]'::jsonb), 'a member lists the active packages only');
select test.check(not (public.service_packages_list(true) @> '[{"name":"SPI Old"}]'::jsonb), 'a member asking for the inactive ones still gets the active ones only');
reset role;
select test.check((select description = 'Basic plan, edited' and default_price = 4999 from service_packages where id = (select v from sp where k = 'P1')), 'an edit changes only the keys sent');
set role anon;
select test.must_fail($$select public.service_packages_list(false)$$, 'signed out: refused', 'permission denied');
reset role;

\echo '   2. interests: what the lead has, what Sales adds'
set role authenticated;
select test.login('spi_m1');
select test.check(jsonb_array_length(public.lead_interests((select v from sp where k = 'L1'))) = 2
  and (select bool_and(x ->> 'status' = 'INTERESTED' and x ->> 'statusFrom' = 'LEAD_FORM' and x -> 'price' = 'null'::jsonb)
         from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L1'))) x), 'a new lead lists its services as Interested, from the lead form');
select public.lead_interest_save((select v from sp where k = 'L1'), 'AI_CRM', jsonb_build_object('status', 'QUOTED', 'packageId', (select v from sp where k = 'P1'), 'remarks', 'wants a demo'));
select test.check((select x ->> 'status' = 'QUOTED' and x ->> 'statusFrom' = 'SALES' and x ->> 'packageName' = 'SPI Basic' and (x ->> 'price')::int = 4999
                          and x ->> 'billingFrequency' = 'MONTHLY' and x ->> 'remarks' = 'wants a demo' and x -> 'updatedBy' ->> 'fullName' = 'SPI m1'
                     from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L1'))) x where x ->> 'serviceCode' = 'AI_CRM'),
  'a package fills the price and the billing frequency once; the status is Quoted');
select public.lead_interest_save((select v from sp where k = 'L1'), 'AI_CRM', '{"price":3500,"quantity":2}');
select test.check((select (x ->> 'price')::int = 3500 and (x ->> 'quantity')::int = 2 and x ->> 'status' = 'QUOTED' and x ->> 'packageName' = 'SPI Basic' and x ->> 'remarks' = 'wants a demo'
                     from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L1'))) x where x ->> 'serviceCode' = 'AI_CRM'),
  'a later save changes only the keys sent (the price Sales agreed beats the package default)');
select public.lead_interest_save((select v from sp where k = 'L1'), 'AI_CRM', '{"price":null,"remarks":null,"packageId":null}');
select test.check((select x -> 'price' = 'null'::jsonb and x -> 'remarks' = 'null'::jsonb and x -> 'packageName' = 'null'::jsonb and x ->> 'status' = 'QUOTED'
                     from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L1'))) x where x ->> 'serviceCode' = 'AI_CRM'),
  'a null clears the price, the remarks and the package');
select public.lead_interest_save((select v from sp where k = 'L1'), 'STARTER_PACKAGE', '{"packageName":"Custom starter","billingFrequency":"YEARLY"}');
select test.check((select x ->> 'packageName' = 'Custom starter' and x ->> 'billingFrequency' = 'YEARLY' and x -> 'packageId' = 'null'::jsonb
                     from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L1'))) x where x ->> 'serviceCode' = 'STARTER_PACKAGE'),
  'a package that is not in the catalogue can be typed');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"status":"PURCHASED"}')$$, (select v from sp where k = 'L1')), 'Sales cannot set Purchased', 'Interested or Quoted');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"status":"ACTIVATED"}')$$, (select v from sp where k = 'L1')), 'Sales cannot set Activated', 'Interested or Quoted');
select test.must_fail(format($$select public.lead_interest_save('%s', 'GBP_SETUP', '{"status":"QUOTED"}')$$, (select v from sp where k = 'L1')), 'a service the lead does not have', 'not on the lead');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', jsonb_build_object('packageId', '%s'))$$, (select v from sp where k = 'L1'), (select v from sp where k = 'P2')), 'a package of another service', 'package of this service');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', jsonb_build_object('packageId', '%s'))$$, (select v from sp where k = 'L1'), (select v from sp where k = 'P3')), 'an inactive package', 'package of this service');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"price":10.5}')$$, (select v from sp where k = 'L1')), 'a price with paise', 'whole rupees');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"price":"abc"}')$$, (select v from sp where k = 'L1')), 'a price that is not a number', 'whole rupees');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"quantity":0}')$$, (select v from sp where k = 'L1')), 'a quantity of zero', 'quantity');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', jsonb_build_object('remarks', repeat('x', 2001)))$$, (select v from sp where k = 'L1')), 'remarks that are too long', '2000');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"billingFrequency":"DAILY"}')$$, (select v from sp where k = 'L1')), 'a billing frequency outside the list', 'billing frequency');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '[1]')$$, (select v from sp where k = 'L1')), 'details that are not an object', 'Send the details');
reset role;
select test.check((select count(*) = 2 from customer_services where customer_id = (select v from sp where k = 'L1')), 'the lead''s own list of services is not touched');
select test.check((select count(*) = 4 from customer_activities where customer_id = (select v from sp where k = 'L1') and type = 'INTEREST_SAVED')
              and (select count(*) = 4 from audit_logs where entity_id = (select v from sp where k = 'L1') and action = 'INTEREST_SAVED'), 'every save is in the lead''s activity and in the audit log');

\echo '   3. who may see and change them'
set role authenticated;
select test.login('spi_tl1');
select test.check(jsonb_array_length(public.lead_interests((select v from sp where k = 'L1'))) = 2, 'the Team Lead of the owner reads them');
select public.lead_interest_save((select v from sp where k = 'L1'), 'AI_CRM', '{"status":"INTERESTED"}');
select test.login('spi_dha');
select test.check(jsonb_array_length(public.lead_interests((select v from sp where k = 'L1'))) = 2, 'the Department Head reads them');
select test.login('spi_m2');
select test.must_fail(format($$select public.lead_interests('%s')$$, (select v from sp where k = 'L1')), 'another member of the team: not found', 'not found');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"status":"QUOTED"}')$$, (select v from sp where k = 'L1')), 'another member cannot change them', 'not found');
select test.login('spi_tl2');
select test.must_fail(format($$select public.lead_interests('%s')$$, (select v from sp where k = 'L1')), 'the Team Lead of another team: not found', 'not found');
select test.login('spi_dhb');
select test.must_fail(format($$select public.lead_interests('%s')$$, (select v from sp where k = 'L1')), 'a Department Head of another department: not found', 'not found');
select test.login('spi_sup');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"status":"QUOTED"}')$$, (select v from sp where k = 'L1')), 'a Support member cannot change them', 'not found');
select test.must_fail($$select * from public.lead_service_interests$$, 'the table is not readable directly', 'permission denied');
select test.must_fail($$select * from public.lead_pitch_history$$, 'the pitch table is not readable directly', 'permission denied');
select test.must_fail($$select * from public.service_packages$$, 'the package table is not readable directly', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select public.lead_interests('00000000-0000-0000-0000-000000000000')$$, 'signed out: refused', 'permission denied');
reset role;

\echo '   4. the status follows Accounts and Support'
select test.check((select count(*) = 2 from customer_services where customer_id = (select v from sp where k = 'L2')), 'fixture: the second lead has two services');
update customer_services set activation_confirmed_at = now() where customer_id = (select v from sp where k = 'L2') and service_code = 'AI_QR';
set role authenticated;
select test.login('spi_m1');
select public.lead_interest_save((select v from sp where k = 'L2'), 'AI_CRM', '{"status":"QUOTED"}');
select test.check((select x ->> 'status' = 'QUOTED' from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L2'))) x where x ->> 'serviceCode' = 'AI_CRM')
              and (select x ->> 'status' = 'ACTIVATED' and x ->> 'statusFrom' = 'SUPPORT' from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L2'))) x where x ->> 'serviceCode' = 'AI_QR'),
  'a service Support has activated reads as Activated');
reset role;
update customers set lifecycle_stage = 'ONBOARDING' where id = (select v from sp where k = 'L2');
set role authenticated;
select test.login('spi_m1');
select test.check((select x ->> 'status' = 'PURCHASED' and x ->> 'statusFrom' = 'ACCOUNTS' from jsonb_array_elements(public.lead_interests((select v from sp where k = 'L2'))) x where x ->> 'serviceCode' = 'AI_CRM'),
  'once the lead has passed Accounts its services read as Purchased');
select test.must_fail(format($$select public.lead_interest_save('%s', 'AI_CRM', '{"status":"INTERESTED"}')$$, (select v from sp where k = 'L2')), 'after the conversion Sales cannot change the status', 'follows Accounts');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"customerResponse":"hello"}')$$, (select v from sp where k = 'L2')), 'after the conversion no pitch is added', 'lead or a potential');
reset role;

\echo '   5. the pitch history'
set role authenticated;
select test.login('spi_m1');
select public.lead_pitch_add((select v from sp where k = 'L1'), jsonb_build_object('serviceCode', 'AI_CRM', 'packageName', 'SPI Basic', 'customerResponse', 'Likes it, wants to ask the partner',
  'interestLevel', 'WARM', 'nextAction', 'Call on Monday', 'followUpAt', (now() + interval '3 days')::text, 'quotationStatus', 'SENT', 'demoStatus', 'TO_BE_SCHEDULED',
  'pitchedAt', (now() - interval '2 days')::text));
select public.lead_pitch_add((select v from sp where k = 'L1'), '{"nextAction":"Send the brochure"}');
select test.check((select jsonb_array_length(public.lead_pitches((select v from sp where k = 'L1'))) = 2
                      and public.lead_pitches((select v from sp where k = 'L1')) -> 0 ->> 'nextAction' = 'Send the brochure'
                      and public.lead_pitches((select v from sp where k = 'L1')) -> 1 ->> 'serviceName' = 'AI CRM'
                      and public.lead_pitches((select v from sp where k = 'L1')) -> 1 ->> 'interestLevel' = 'WARM'
                      and public.lead_pitches((select v from sp where k = 'L1')) -> 1 ->> 'quotationStatus' = 'SENT'
                      and public.lead_pitches((select v from sp where k = 'L1')) -> 0 ->> 'demoStatus' = 'NOT_REQUIRED'
                      and public.lead_pitches((select v from sp where k = 'L1')) -> 0 -> 'author' ->> 'fullName' = 'SPI m1'),
  'the pitches come newest first by pitch date, with the author and the defaults');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{}')$$, (select v from sp where k = 'L1')), 'a pitch needs a response or a next action', 'what the customer said');
select test.must_fail(format($$select public.lead_pitch_add('%s', jsonb_build_object('nextAction', 'x', 'pitchedAt', (now() + interval '2 days')::text))$$, (select v from sp where k = 'L1')), 'a pitch in the future', 'future');
select test.must_fail(format($$select public.lead_pitch_add('%s', jsonb_build_object('nextAction', 'x', 'pitchedAt', (now() - interval '400 days')::text))$$, (select v from sp where k = 'L1')), 'a pitch more than a year ago', 'year ago');
select test.must_fail(format($$select public.lead_pitch_add('%s', jsonb_build_object('nextAction', 'x', 'followUpAt', (now() - interval '2 days')::text))$$, (select v from sp where k = 'L1')), 'a follow-up in the past', 'follow-up');
select test.must_fail(format($$select public.lead_pitch_add('%s', jsonb_build_object('nextAction', 'x', 'followUpAt', (now() + interval '500 days')::text))$$, (select v from sp where k = 'L1')), 'a follow-up too far ahead', 'follow-up');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"nextAction":"x","pitchedAt":"not a date"}')$$, (select v from sp where k = 'L1')), 'a date that is not a date', 'valid dates');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"nextAction":"x","interestLevel":"BOILING"}')$$, (select v from sp where k = 'L1')), 'an interest level outside the list', 'Cold, Warm or Hot');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"nextAction":"x","quotationStatus":"MAYBE"}')$$, (select v from sp where k = 'L1')), 'a quotation status outside the list', 'quotation status');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"nextAction":"x","demoStatus":"MAYBE"}')$$, (select v from sp where k = 'L1')), 'a demo status outside the list', 'demo status');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"nextAction":"x","serviceCode":"NOPE"}')$$, (select v from sp where k = 'L1')), 'a service outside the catalogue', 'service');
select test.must_fail(format($$select public.lead_pitch_add('%s', jsonb_build_object('customerResponse', repeat('x', 2001)))$$, (select v from sp where k = 'L1')), 'a response that is too long', '2000');
select test.must_fail(format($$select public.lead_pitch_add('%s', '"text"')$$, (select v from sp where k = 'L1')), 'a pitch that is not an object', 'pitch details');
select test.login('spi_m2');
select test.must_fail(format($$select public.lead_pitches('%s')$$, (select v from sp where k = 'L1')), 'another member cannot read the pitches', 'not found');
select test.must_fail(format($$select public.lead_pitch_add('%s', '{"nextAction":"x"}')$$, (select v from sp where k = 'L1')), 'another member cannot add one', 'not found');
select test.login('spi_dha');
select test.check(jsonb_array_length(public.lead_pitches((select v from sp where k = 'L1'))) = 2, 'the Department Head reads the pitches');
select test.login('spi_dhb');
select test.must_fail(format($$select public.lead_pitches('%s')$$, (select v from sp where k = 'L1')), 'another department cannot read them', 'not found');
select test.login('spi_m1');
select test.must_fail($$update public.lead_pitch_history set customer_response = 'changed'$$, 'a pitch cannot be edited', 'permission denied');
select test.must_fail($$delete from public.lead_pitch_history$$, 'a pitch cannot be deleted', 'permission denied');
reset role;
select test.check((select next_follow_up_at between now() + interval '2 days 23 hours' and now() + interval '3 days 1 hour' from customers where id = (select v from sp where k = 'L1')),
  'a pitch with a follow-up sets the lead''s follow-up date');
select test.check((select count(*) = 2 from customer_activities where customer_id = (select v from sp where k = 'L1') and type = 'PITCH_RECORDED')
              and (select count(*) = 2 from audit_logs where entity_id = (select v from sp where k = 'L1') and action = 'PITCH_RECORDED'), 'every pitch is in the activity and the audit log');
select test.check((select count(*) = 1 from audit_logs where action = 'SERVICE_PACKAGE_SAVED' and (metadata ->> 'name') = 'SPI Basic' and (metadata ->> 'created') = 'true'), 'a new package is in the audit log');

\echo '   6. the migration changed nothing else'
select test.check((select count(*) = 2 from customer_services where customer_id = (select v from sp where k = 'L1')), 'the lead''s services are as they were');
select test.check(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'lead_pitch_history') = false
              and (select relrowsecurity from pg_class where oid = 'public.lead_pitch_history'::regclass), 'the tables have RLS on and no policy: only the functions reach them');

\echo '--- 138. OK'

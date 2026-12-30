-- =============================================================================
-- Packages and prices, follow-ups, three more fields on a lead (migration 20270711000100, docs/LEAD_FOLLOW_UPS.md).
-- Synthetic departments only: sfu-a: Sales One (tl Team Lead; m1, m2 members), Sales Department Head dh; sfu-b: Sales (n1). Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 165. Follow-ups, packages and prices, alternate phone / website / state'
reset role;
-- an earlier test may have put an older create_lead or update_lead back
\i supabase/migrations/20270711000100_packages_follow_ups_lead_fields.sql
delete from public.catalog_packages where package_id like 'SFU%';
delete from customers where department_id in (select id from departments where slug like 'sfu-%');
delete from auth.users where email like 'sfu.%@example.com';
delete from test.users where name like 'sfu\_%';
delete from teams where department_id in (select id from departments where slug like 'sfu-%');
delete from departments where slug like 'sfu-%';
insert into departments (slug, name) values ('sfu-a', 'SFU Alpha'), ('sfu-b', 'SFU Beta');
insert into teams (department_id, name, division) select d.id, t.n, 'SALES'::team_division from departments d join (values ('sfu-a', 'Sales One'), ('sfu-b', 'Sales')) t(s, n) on t.s = d.slug;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.sfuman(p_name text, p_role text, p_dept text, p_team text default null) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sfu.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SFU ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end, 'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', case when p_team is null then 'SALES' end))) $$;
select test.service(); select test.sfuman('sfu_dh', 'DEPARTMENT_HEAD', 'sfu-a');
select test.service(); select test.sfuman('sfu_tl', 'TEAM_HEAD', 'sfu-a', 'Sales One');
select test.service(); select test.sfuman('sfu_m1', 'TEAM_MEMBER', 'sfu-a', 'Sales One');
select test.service(); select test.sfuman('sfu_m2', 'TEAM_MEMBER', 'sfu-a', 'Sales One');
select test.service(); select test.sfuman('sfu_n1', 'TEAM_MEMBER', 'sfu-b', 'Sales');
reset role;
select set_config('request.jwt.claims', '', false);

create or replace function test.sfu(p_name text) returns uuid language sql stable security definer as $$ select id from public.customers where name = 'SFU ' || p_name $$;
-- the follow-ups of a lead as one text: "STATUS PURPOSE", by due date
create or replace function test.sfulist(p_name text) returns text language sql stable security definer as $$
  select coalesce(string_agg(status || ' ' || purpose, ', ' order by due_at, created_at), 'none') from public.lead_follow_ups where customer_id = test.sfu(p_name) $$;
create or replace function test.sfunext(p_name text) returns timestamptz language sql stable security definer as $$ select next_follow_up_at from public.customers where name = 'SFU ' || p_name $$;
create or replace function test.sfuid(p_name text, p_status text default 'PLANNED') returns uuid language sql stable security definer as $$
  select id from public.lead_follow_ups where customer_id = test.sfu(p_name) and status = p_status order by due_at limit 1 $$;
create or replace function test.sfuat(p interval) returns text language sql stable as $$ select to_char((date_trunc('minute', now()) + p) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $$;
create or replace function test.sfulead(p_name text, p_more jsonb default '{}') returns uuid language sql as $$
  select public.create_lead(jsonb_build_object('name', 'SFU ' || p_name, 'company', 'SFU Co ' || p_name, 'phone', '97654' || lpad((abs(hashtext('sfu' || p_name)) % 100000)::text, 5, '0'),
    'leadSource', 'Referral') || p_more, array[(select code from public.crm_services where is_active order by code limit 1)]) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   1. the migration on a database with leads that already have a date'
drop trigger if exists customers_follow_up_ins on public.customers;
drop trigger if exists customers_follow_up_upd on public.customers;
insert into public.customers (owner_id, name, company, phone, lifecycle_stage, lead_status, next_follow_up_at) values (test.id('sfu_m1'), 'SFU Old', 'SFU Co Old', '9765400001', 'LEAD', 'NEW', now() - interval '3 days');
select test.check(test.sfulist('Old') = 'none', '(a lead from before the follow-ups)');
\i supabase/migrations/20270711000100_packages_follow_ups_lead_fields.sql
\i supabase/migrations/20270711000100_packages_follow_ups_lead_fields.sql
select test.check(test.sfulist('Old') = 'PLANNED GENERAL', 'its date becomes one planned follow-up, also when the migration runs twice');
select test.check((select due_at from public.lead_follow_ups where id = test.sfuid('Old')) = test.sfunext('Old'), 'at the same time as before');

\echo '   2. alternate phone, website and state'
set role authenticated;
select test.login('sfu_m1');
select test.sfulead('One', '{"alternatePhone":" 0261 2345678 ","website":"www.example.com","state":"Gujarat"}');
select test.check((select alternate_phone = '0261 2345678' and website = 'www.example.com' and state = 'Gujarat' from public.customers where id = test.sfu('One')), 'Add Lead saves the three fields');
select test.sfulead('Two');
select test.check((select alternate_phone is null and website is null and state is null from public.customers where id = test.sfu('Two')), 'and they are optional: the older form still works');
select public.update_lead(test.sfu('One'), '{"website":"","state":"Goa"}', null);
select test.check((select alternate_phone = '0261 2345678' and website is null and state = 'Goa' from public.customers where id = test.sfu('One')), 'an edit changes only what was sent, and an empty value clears');
select test.must_fail(format($$select public.update_lead('%s', '{"alternatePhone":"call me"}', null)$$, test.sfu('One')), 'a text is not a phone number', 'customers_more_details_check');
select test.login('sfu_m2');
select test.must_fail(format($$select public.update_lead('%s', '{"state":"Delhi"}', null)$$, test.sfu('One')), 'somebody else''s lead cannot be changed', 'NOT_FOUND|not found');

\echo '   3. a date written on the lead is a follow-up'
select test.login('sfu_m1');
select public.update_lead(test.sfu('One'), jsonb_build_object('nextFollowUpAt', test.sfuat('3 days')), null);
select test.check(test.sfulist('One') = 'PLANNED GENERAL', 'a date on the lead form plans a follow-up');
reset role; create temp table sfu_k as select test.sfuid('One') as id; grant select on sfu_k to authenticated; set role authenticated;
select public.update_lead(test.sfu('One'), jsonb_build_object('nextFollowUpAt', test.sfuat('4 days')), null);
select test.check(test.sfulist('One') = 'PLANNED GENERAL' and test.sfuid('One') = (select id from sfu_k), 'another date moves it, it does not add a second one');
select public.update_lead(test.sfu('One'), '{"nextFollowUpAt":null}', null);
select test.check(test.sfulist('One') = 'CANCELLED GENERAL' and test.sfunext('One') is null, 'no date cancels it');
select test.sfulead('Three', jsonb_build_object('nextFollowUpAt', test.sfuat('1 day')));
select test.check(test.sfulist('Three') = 'PLANNED GENERAL', 'a lead added with a date has it from the start');

\echo '   4. plan, change, close and cancel'
select public.lead_follow_up_save(test.sfu('One'), null, jsonb_build_object('dueAt', test.sfuat('5 days'), 'purpose', 'QUOTATION', 'notes', ' Send the price '));
select test.check(test.sfunext('One') = test.sfuat('5 days')::timestamptz, 'a planned follow-up is the lead''s follow-up date');
select public.lead_follow_up_save(test.sfu('One'), null, jsonb_build_object('dueAt', test.sfuat('2 days'), 'purpose', 'DEMO'));
select test.check(test.sfunext('One') = test.sfuat('2 days')::timestamptz, 'an earlier one takes over');
select public.lead_follow_up_save(test.sfu('One'), null, jsonb_build_object('dueAt', test.sfuat('9 days'), 'purpose', 'PAYMENT'));
select test.check(test.sfunext('One') = test.sfuat('2 days')::timestamptz, 'a later one does not');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, jsonb_build_object('dueAt', test.sfuat('9 days'), 'purpose', 'DEMO'))$$, test.sfu('One')), 'the same time twice is refused (a double click)', 'CONFLICT: This lead already has');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, jsonb_build_object('dueAt', test.sfuat('-1 hour'), 'purpose', 'DEMO'))$$, test.sfu('One')), 'a time that has passed is refused', 'from now to a year');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, '{"dueAt":"2099-01-01T10:00:00Z","purpose":"DEMO"}')$$, test.sfu('One')), 'so is one far away', 'from now to a year');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, '{"dueAt":"2027-01-01T10:00","purpose":"DEMO"}')$$, test.sfu('One')), 'a time without its zone is refused, never guessed', 'Enter the date and time');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, jsonb_build_object('dueAt', test.sfuat('6 days'), 'purpose', 'LUNCH'))$$, test.sfu('One')), 'an unknown purpose is refused', 'Choose the purpose');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, jsonb_build_object('dueAt', test.sfuat('6 days')))$$, test.sfu('One')), 'and no purpose', 'Choose the purpose');
select public.lead_follow_up_save(test.sfu('One'), test.sfuid('One'), jsonb_build_object('dueAt', test.sfuat('3 days'), 'notes', 'With the owner'));
select test.check((select x ->> 'purpose' = 'DEMO' and x ->> 'notes' = 'With the owner' from jsonb_array_elements(public.lead_follow_ups_get(test.sfu('One')) -> 'items') x where x ->> 'id' = test.sfuid('One')::text), 'a change keeps what was not sent');
select test.check(test.sfunext('One') = test.sfuat('3 days')::timestamptz, 'and moves the lead''s date');
select test.must_fail(format($$select public.lead_follow_up_save('%s', '%s', jsonb_build_object('dueAt', test.sfuat('5 days')))$$, test.sfu('One'), test.sfuid('One')), 'it cannot be moved onto another one', 'CONFLICT: This lead already has');
select public.lead_follow_up_close(test.sfu('One'), test.sfuid('One'), jsonb_build_object('channel', 'CALL', 'outcome', 'CONNECTED', 'summary', 'Wants the yearly plan',
  'next', jsonb_build_object('dueAt', test.sfuat('1 day'), 'purpose', 'PRICE', 'notes', 'Yearly price')));
select test.check(test.sfulist('One') = 'PLANNED PRICE, DONE DEMO, CANCELLED GENERAL, PLANNED QUOTATION, PLANNED PAYMENT', 'the result closes it and plans the next one', test.sfulist('One'));
select test.check(test.sfunext('One') = test.sfuat('1 day')::timestamptz, 'which is now the lead''s date');
select test.check((public.lead_interactions_get(test.sfu('One')) ->> 'count')::int = 1 and public.lead_interactions_get(test.sfu('One')) -> 'items' -> 0 ->> 'summary' = 'Wants the yearly plan'
  and public.lead_interactions_get(test.sfu('One')) -> 'items' -> 0 ->> 'nextAction' = 'Price discussion: Yearly price', 'what was said is in the contact history, once');
select test.check((select lead_status = 'CONTACTED' from public.customers where id = test.sfu('One')), 'and the New lead is Contacted, as with any contact');
select test.must_fail(format($$select public.lead_follow_up_close('%s', '%s', '{"channel":"CALL","outcome":"CONNECTED","summary":"Again"}')$$, test.sfu('One'), test.sfuid('One', 'DONE')), 'a closed one cannot be closed again', 'already closed');
select test.must_fail(format($$select public.lead_follow_up_save('%s', '%s', '{"notes":"x"}')$$, test.sfu('One'), test.sfuid('One', 'DONE')), 'nor changed', 'already closed');
select test.must_fail(format($$select public.lead_follow_up_close('%s', '%s', '{"channel":"PIGEON","outcome":"CONNECTED","summary":"Hello"}')$$, test.sfu('One'), test.sfuid('One')), 'the contact history''s own checks hold', 'VALIDATION_ERROR');
select test.check(test.sfulist('One') like 'PLANNED PRICE%', 'and a refused result changes nothing');
select public.lead_follow_up_close(test.sfu('One'), test.sfuid('One'), '{"channel":"CALL","outcome":"NO_ANSWER","summary":"Rang twice"}');
select test.check(test.sfulist('One') like 'NO_ANSWER PRICE%' and test.sfunext('One') = test.sfuat('5 days')::timestamptz, 'nobody answered: closed as not reached, and the next planned one takes over');
select public.lead_follow_up_cancel(test.sfu('One'), test.sfuid('One'), 'Sent already');
select public.lead_follow_up_cancel(test.sfu('One'), test.sfuid('One'), null);
select test.check(test.sfunext('One') is null and test.sfulist('One') not like '%PLANNED%', 'when all are cancelled the lead has no date', test.sfulist('One'));

\echo '   5. a contact or a pitch with a next date'
reset role;
-- (yesterday, as time does it: the row and the date together)
select set_config('crm.follow_up_sync', 'on', false);
insert into public.lead_follow_ups (customer_id, due_at, purpose) values (test.sfu('Two'), now() - interval '1 day', 'DEMO');
update public.customers set next_follow_up_at = (select due_at from public.lead_follow_ups where customer_id = test.sfu('Two')) where id = test.sfu('Two');
select set_config('crm.follow_up_sync', '', false);
set role authenticated; select test.login('sfu_m1');
select public.lead_interaction_add(test.sfu('Two'), jsonb_build_object('channel', 'CALL', 'outcome', 'CONNECTED', 'summary', 'Saw the demo', 'nextAction', 'Send the quotation', 'nextActionAt', test.sfuat('2 days')));
select test.check(test.sfulist('Two') = 'DONE DEMO, PLANNED GENERAL', 'a contact with a next date was the overdue follow-up: it is closed and the next one planned', test.sfulist('Two'));
select test.check((select x ->> 'outcome' = 'Saw the demo' from jsonb_array_elements(public.lead_follow_ups_get(test.sfu('Two')) -> 'items') x where x ->> 'status' = 'DONE')
  and public.lead_follow_ups_get(test.sfu('Two')) -> 'items' -> 0 ->> 'notes' = 'Send the quotation', 'with what was said and what comes next');
select public.lead_pitch_add(test.sfu('Two'), jsonb_build_object('customerResponse', 'Later please', 'nextAction', 'Call in a week', 'followUpAt', test.sfuat('7 days')));
select test.check(test.sfulist('Two') = 'DONE DEMO, PLANNED GENERAL' and test.sfunext('Two') = test.sfuat('7 days')::timestamptz, 'a pitch moves a follow-up that was not due yet', test.sfulist('Two'));
select test.check(public.lead_follow_ups_get(test.sfu('Two')) -> 'items' -> 0 ->> 'notes' = 'Call in a week', 'with its next action');

\echo '   6. who sees and changes what'
select test.sfulead('Four', jsonb_build_object('nextFollowUpAt', test.sfuat('2 days')));
select test.login('sfu_m2'); select test.sfulead('Mine', jsonb_build_object('nextFollowUpAt', test.sfuat('2 days')));
select test.login('sfu_n1'); select test.sfulead('Beta', jsonb_build_object('nextFollowUpAt', test.sfuat('2 days')));
create or replace function pg_temp.sees() returns text language sql as $$
  select coalesce(string_agg(replace(x ->> 'leadName', 'SFU ', ''), ',' order by x ->> 'leadName'), '') from (select jsonb_array_elements(public.lead_follow_ups_list(jsonb_build_object('view', v), 1, 100) -> 'items') x
    from unnest(array['OVERDUE', 'TODAY', 'UPCOMING']) v) y where x ->> 'leadName' like 'SFU %' $$;
select test.check(pg_temp.sees() = 'Beta', 'the list: a member sees their own leads'' follow-ups', pg_temp.sees());
select test.login('sfu_m1'); select test.check(pg_temp.sees() = 'Four,Old,Three,Two', '(the other member: theirs)', pg_temp.sees());
select test.login('sfu_tl'); select test.check(pg_temp.sees() = 'Four,Mine,Old,Three,Two', 'a Team Lead: the team''s', pg_temp.sees());
select test.login('sfu_dh'); select test.check(pg_temp.sees() = 'Four,Mine,Old,Three,Two', 'a Department Head: the department''s', pg_temp.sees());
select test.login('sa'); select test.check(pg_temp.sees() = 'Beta,Four,Mine,Old,Three,Two', 'the Managing Director: all', pg_temp.sees());
select test.check(jsonb_array_length(public.lead_follow_ups_list(jsonb_build_object('view', 'UPCOMING', 'departmentId', test.dept('sfu-b'))) -> 'items') = 1, 'of one department when asked');
select test.login('sfu_tl');
select test.check((select count(*) from jsonb_array_elements(public.lead_follow_ups_list('{}') -> 'owners')) = 2
  and (public.lead_follow_ups_list(jsonb_build_object('ownerId', test.id('sfu_m2'))) -> 'counts' ->> 'upcoming')::int = 1
  and (public.lead_follow_ups_list('{}') -> 'counts' ->> 'overdue')::int = 1, 'the counts follow the employee filter');
select test.check((public.lead_follow_ups_list('{"view":"UPCOMING"}', 2, 3) ->> 'total')::int = 4 and jsonb_array_length(public.lead_follow_ups_list('{"view":"UPCOMING"}', 2, 3) -> 'items') = 1, 'pages');
select test.check((public.lead_follow_ups_list('{"view":"CLOSED"}') ->> 'total')::int = 6, 'the closed ones of the last 90 days', public.lead_follow_ups_list('{"view":"CLOSED"}') ->> 'total');
select test.check(jsonb_array_length(public.lead_follow_ups_list('{"view":"CLOSED","purpose":"PRICE"}') -> 'items') = 1, 'by purpose');
select test.must_fail($$select public.lead_follow_ups_list('{"view":"ALL"}')$$, 'an unknown view is refused', 'filters are not valid');
select test.login('sfu_m2');
select test.must_fail(format($$select public.lead_follow_ups_get('%s')$$, test.sfu('One')), 'somebody else''s lead: not found', 'NOT_FOUND');
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, jsonb_build_object('dueAt', test.sfuat('6 days'), 'purpose', 'DEMO'))$$, test.sfu('Two')), 'nor planned on', 'NOT_FOUND');
select test.must_fail(format($$select public.lead_follow_up_close('%s', '%s', '{"channel":"CALL","outcome":"CONNECTED","summary":"Hello"}')$$, test.sfu('Two'), test.sfuid('Two')), 'nor closed', 'NOT_FOUND');
select test.must_fail(format($$select public.lead_follow_up_cancel('%s', '%s')$$, test.sfu('Two'), test.sfuid('Two')), 'nor cancelled', 'NOT_FOUND');
select test.must_fail(format($$select public.lead_follow_up_cancel('%s', '%s')$$, test.sfu('Mine'), test.sfuid('Two')), 'nor through one''s own lead', 'NOT_FOUND: Follow-up');
select test.must_fail($$select * from public.lead_follow_ups$$, 'the table itself is closed', 'permission denied');
select test.must_fail(format($$select private.lead_follow_up_sync('%s')$$, test.sfu('Mine')), 'and the inner functions', 'permission denied');
select test.login('sfu_tl');
select public.lead_follow_up_save(test.sfu('Mine'), null, jsonb_build_object('dueAt', test.sfuat('1 day'), 'purpose', 'CALL_BACK'));
select test.check(test.sfunext('Mine') = test.sfuat('1 day')::timestamptz, 'a Team Lead plans on a lead of the team');
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.lead_follow_ups_list('{}')$$, 'nobody without a sign-in', 'permission denied');
reset role;

\echo '   7. with Accounts, and as a customer'
update public.customers set payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' where id = test.sfu('Four');
set role authenticated; select test.login('sfu_m1');
select test.check(public.lead_follow_ups_get(test.sfu('Four')) ->> 'canEdit' = 'false', 'with Accounts the follow-ups are read only');
select test.must_fail(format($$select public.lead_follow_up_cancel('%s', '%s')$$, test.sfu('Four'), test.sfuid('Four')), 'in the database too', 'with Accounts');
reset role;
update public.customers set payment_workflow = 'NONE', lifecycle_stage = 'CUSTOMER' where id = test.sfu('Four');
set role authenticated; select test.login('sfu_m1');
select test.check(pg_temp.sees() = 'Old,Three,Two', 'a customer''s follow-ups leave the Sales list', pg_temp.sees());
select test.must_fail(format($$select public.lead_follow_up_save('%s', null, jsonb_build_object('dueAt', test.sfuat('6 days'), 'purpose', 'DEMO'))$$, test.sfu('Four')), 'and none is planned on a customer', 'CONFLICT');
reset role;
select test.check((select count(*) from audit_logs where action = 'FOLLOW_UP_PLANNED' and entity_id::text = test.sfu('One')::text) = 3 and (select count(*) from audit_logs where action = 'FOLLOW_UP_CLOSED' and entity_id::text = test.sfu('One')::text) = 4, 'every change is audited');

\echo '   8. packages and prices'
create temp table sfu_s as select code, row_number() over (order by code) as n from public.crm_services where is_active; grant select on sfu_s to authenticated;
create or replace function test.sfupk(p_package text) returns public.service_packages language sql stable security definer as $$ select * from public.service_packages where catalog_package_id = p_package $$;
grant execute on function test.sfupk(text) to authenticated;
set role authenticated; select test.login('sfu_m1');
select test.must_fail($$select public.catalog_package_save(null, '{"serviceName":"SFU Bot","category":"AUTOMATION","plan":"MONTHLY","price":1}')$$, 'an employee cannot add a package', 'FORBIDDEN');
select test.must_fail($$select public.catalog_package_save((select x ->> 'packageId' from jsonb_array_elements(public.catalog_packages_list() -> 'items') x limit 1), '{"price":1}')$$, 'nor change a price', 'FORBIDDEN');
select test.must_fail($$select public.catalog_package_history('SFU-1')$$, 'nor read the price history', 'FORBIDDEN');
select test.login('sfu_tl');
select test.must_fail($$select public.catalog_package_save(null, '{"serviceName":"SFU Bot","category":"AUTOMATION","plan":"MONTHLY","price":1}')$$, 'nor a Team Lead', 'FORBIDDEN');
select test.login('sa');
select test.check(public.catalog_package_save(null, jsonb_build_object('packageId', 'SFU-1', 'serviceName', 'SFU Bot', 'category', 'AUTOMATION', 'plan', 'MONTHLY', 'price', 1000, 'maxDiscountPct', 10,
  'serviceCode', (select code from sfu_s where n = 1), 'description', 'A bot')) ->> 'priceConfirmed' = 'true', 'the Managing Director adds a package with its price');
select test.check((select x ->> 'gstRate' = '18' or (x ->> 'gstRate')::numeric = 18 from jsonb_array_elements(public.catalog_packages_list() -> 'items') x where x ->> 'packageId' = 'SFU-1'), 'GST 18 % unless said otherwise');
select test.check((test.sfupk('SFU-1')).name = 'SFU Bot - Monthly' and (test.sfupk('SFU-1')).default_price = 1000 and (test.sfupk('SFU-1')).billing_frequency = 'MONTHLY' and (test.sfupk('SFU-1')).is_active, 'it can be chosen on Product Pitch at once');
select public.catalog_package_save('SFU-1', '{"price":1200.50,"reason":"New year price"}');
select public.catalog_package_save('SFU-1', '{"description":"A better bot"}');
select test.check(jsonb_array_length(public.catalog_package_history('SFU-1')) = 2 and public.catalog_package_history('SFU-1') -> 0 ->> 'reason' = 'New year price' and public.catalog_package_history('SFU-1') -> 0 ->> 'by' is not null
  and (public.catalog_package_history('SFU-1') #>> '{0,before,price}')::numeric = 1000 and (public.catalog_package_history('SFU-1') #>> '{0,after,price}')::numeric = 1200.5
  and public.catalog_package_history('SFU-1') #> '{1,before}' = 'null'::jsonb, 'the history has who, before, after and why, and only price changes', public.catalog_package_history('SFU-1')::text);
select public.catalog_package_set_price('SFU-1', 1300, 18, 10, true);
select test.check((public.catalog_package_history('SFU-1') #>> '{0,after,price}')::numeric = 1300 and public.catalog_package_history('SFU-1') #>> '{0,reason}' is null, 'the older "Confirm price" is in it too, without the earlier reason');
select test.check((test.sfupk('SFU-1')).default_price = 1300, 'and reaches Product Pitch');
select public.catalog_package_save(null, '{"packageId":"SFU-2","serviceName":"SFU Bot","category":"AUTOMATION","plan":"ANNUAL"}');
select test.check((test.sfupk('SFU-2')).id is null, 'a package without a CRM service is not offered on Product Pitch');
select public.catalog_package_save(null, '{"packageId":"SFU-3","serviceName":"SFU Bot","category":"AUTOMATION","plan":"MONTHLY","price":5}');
select test.check((public.catalog_package_save('SFU-1', jsonb_build_object('serviceCode', (select code from sfu_s where n = 1), 'sameService', true)) ->> 'othersLinked')::int = 2, 'one click links every plan of the same name');
select test.check((test.sfupk('SFU-2')).name = 'SFU Bot - Annual' and (test.sfupk('SFU-3')).name = 'SFU Bot - Monthly (SFU-3)', 'two packages with the same name and plan are told apart by the package ID', (test.sfupk('SFU-3')).name);
select public.catalog_package_save('SFU-1', '{"isActive":false}');
select test.check(not (test.sfupk('SFU-1')).is_active, 'a package not offered any more leaves the pitch list, and is kept');
select public.catalog_package_save('SFU-2', '{"serviceCode":""}');
select test.check(not (test.sfupk('SFU-2')).is_active, 'so does one that is not linked any more');
select test.must_fail($$select public.catalog_package_save(null, '{"packageId":"sfu-1","serviceName":"SFU Copy","category":"AUTOMATION","plan":"MONTHLY"}')$$, 'a package ID is used once, in any case of letters', 'CONFLICT');
select test.must_fail($$select public.catalog_package_save('SFU-9', '{"price":1}')$$, 'an unknown package is not found', 'NOT_FOUND');
select test.must_fail($$select public.catalog_package_save('SFU-1', '{"price":-5}')$$, 'a negative price is refused', 'Enter the price');
select test.must_fail($$select public.catalog_package_save('SFU-1', '{"price":"cheap"}')$$, 'a text price is refused', 'must be numbers');
select test.must_fail($$select public.catalog_package_save('SFU-1', '{"gstRate":101}')$$, 'GST over 100 % is refused', 'GST rate');
select test.must_fail($$select public.catalog_package_save('SFU-1', '{"maxDiscountPct":120}')$$, 'a discount limit over 100 % is refused', 'discount limit');
select test.must_fail($$select public.catalog_package_save('SFU-1', '{"serviceCode":"NO_SUCH"}')$$, 'an unknown service is refused', 'service from the list');
select test.must_fail($$select public.catalog_package_save('SFU-1', '{"category":"NO_SUCH"}')$$, 'an unknown category is refused', 'Choose the category');
select test.must_fail($$select public.catalog_package_save(null, '{"serviceName":"SFU R","category":"RECHARGE","plan":"RECHARGE"}')$$, 'recharges keep coming from the workbook', 'pricing workbook');
select test.check(public.catalog_package_save(null, '{"serviceName":"SFU Auto","category":"ADDON","plan":"ONE_TIME"}') ->> 'packageId' like 'PKG-%', 'a package ID is made when none is given');
reset role;
delete from public.catalog_packages where service_name = 'SFU Auto';
insert into public.catalog_packages (package_id, category, service_name, plan, purchasable, sort_order) values ('SFU-POL', 'AUTOMATION', 'SFU policy', 'MONTHLY', false, 9999);
set role authenticated; select test.login('sa');
select test.must_fail($$select public.catalog_package_save('SFU-POL', '{"price":1}')$$, 'a policy row is not a package', 'pricing policy');
select test.login('sfu_dh');
select test.check(public.catalog_package_save('SFU-3', '{"price":7}') ->> 'packageId' = 'SFU-3', 'the Sales Department Head may, as with the import');
select test.must_fail($$select * from public.catalog_package_changes$$, 'the history table itself is closed', 'permission denied');
reset role;
select test.check((select count(*) from audit_logs where action in ('CATALOG_PACKAGE_ADDED', 'CATALOG_PACKAGE_CHANGED') and metadata ->> 'package' like 'SFU-%') >= 9, 'every change is audited');

\echo '   9. the personal Google Sheet upload fills the three fields'
set role authenticated; select test.login('sfu_m1');
select personal_sheet_connection_create(encode(sha256(convert_to('sfu:m1', 'UTF8')), 'hex'), 'sfum');
reset role; set role service_role; select test.service();
select personal_sheet_apply(encode(sha256(convert_to('sfu:m1', 'UTF8')), 'hex'), md5('sfu1')::uuid, 'Leads', jsonb_build_array(jsonb_build_object('row', 2, 'importKey', 'sfukey000002', 'name', 'SFU Sheet', 'company', 'SFU Co Sheet',
  'phone', '9765400077', 'email', null, 'city', 'Surat', 'leadSource', 'Referral', 'notes', 'State: Gujarat', 'services', '[]'::jsonb, 'assignee', '', 'department', '', 'teamLead', '',
  'details', '{"altPhone":"9765400078","website":"www.example.com","state":"Gujarat"}'::jsonb, 'problem', null, 'raw', '{}'::jsonb)), true, false);
reset role;
select test.check((select alternate_phone = '9765400078' and website = 'www.example.com' and state = 'Gujarat' and notes like '%State: Gujarat%' from public.customers where id = test.sfu('Sheet')), 'an uploaded lead has them, and its notes as before');

delete from public.catalog_packages where package_id like 'SFU%';
drop table sfu_k, sfu_s;
select set_config('request.jwt.claims', '', false);
\echo '--- 165. OK'

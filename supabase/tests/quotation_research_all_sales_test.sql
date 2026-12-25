-- =============================================================================
-- The complete quotation flow for every authorised Sales role (migration 20270616000100): a Sales Team Lead's own lead (no Business Associate contact)
-- gets the client details, one paid research, the edited insights, the cart prices, the final quotation and the published proposal with the research in it;
-- nobody outside the client's scope reads or starts anything; a Business Associate who takes the client later reuses the same research.
-- Uses its own departments (rqa, rqb). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- the complete quotation flow for every Sales role'
reset role;
\i supabase/migrations/20270616000100_quotation_research_all_sales.sql
\i supabase/migrations/20270616000100_quotation_research_all_sales.sql

insert into departments (slug, name) values ('rqa', 'RQA Alpha'), ('rqb', 'RQB Beta') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, x.n, x.v::team_division from departments d cross join (values ('Sales', 'SALES'), ('Sales Two', 'SALES'), ('Support', 'SUPPORT')) x(n, v)
   where d.slug in ('rqa', 'rqb') and not exists (select 1 from teams t where t.department_id = d.id and t.name = x.n);
create or replace function test.rq_team(p_dept text, p_name text) returns uuid language sql stable as $$
  select t.id from public.teams t where t.department_id = test.dept(p_dept) and t.name = p_name $$;
create or replace function test.rq_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'RQ ' || p_name), p_meta);
  end if;
end $$;
select test.rq_user('rq_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('rqa'), 'provisioned_head_division', 'SALES'));
select test.rq_user('rq_dh_b', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('rqb'), 'provisioned_head_division', 'SALES'));
select test.rq_user('rq_tl', jsonb_build_object('provisioned_by', test.id('rq_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.rq_team('rqa', 'Sales')));
select test.rq_user('rq_tl2', jsonb_build_object('provisioned_by', test.id('rq_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.rq_team('rqa', 'Sales Two')));
select test.rq_user('rq_sup', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.rq_team('rqa', 'Support')));
select test.rq_user('rq_se', jsonb_build_object('provisioned_by', test.id('rq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.rq_team('rqa', 'Sales')));
select test.rq_user('rq_tc', jsonb_build_object('provisioned_by', test.id('rq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.rq_team('rqa', 'Sales')));
select test.rq_user('rq_ba', jsonb_build_object('provisioned_by', test.id('rq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.rq_team('rqa', 'Sales')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'rq%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('rq_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('rq_ba');

-- a re-run clears the last run's rows (final ones too: the guard is for the app, not for the test's clean-up)
set session_replication_role = replica;
delete from quotation_proposal_versions where proposal_id in (select id from quotation_proposals where customer_id in (select id from customers where name like 'RQ %'));
delete from quotation_proposals where customer_id in (select id from customers where name like 'RQ %');
delete from ba_quotations where customer_id in (select id from customers where name like 'RQ %');
delete from client_research_insights where customer_id in (select id from customers where name like 'RQ %');
delete from ba_research_reports where customer_id in (select id from customers where name like 'RQ %');
delete from ba_research_jobs where customer_id in (select id from customers where name like 'RQ %');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'RQ %');
delete from ba_contacts where lead_id in (select id from customers where name like 'RQ %');
delete from customers where name like 'RQ %';
delete from catalog_packages where package_id like 'RQT-%';
set session_replication_role = origin;
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, business_category, address, city, pincode, lead_source, requirement, notes)
values ('RQ Lead', 'Lotus Jewellers', 'lotus@example.com', '+919800000101', test.dept('rqa'), test.rq_team('rqa', 'Sales'), test.id('rq_tl'), 'LEAD', 'NEW', 'Jewellery', '12 Market Road', 'Pune', '411001', 'Instagram', 'More walk-ins from WhatsApp', 'Prefers mornings'),
       ('RQ Exec Lead', 'Green Cafe', 'green@example.com', '+919800000102', test.dept('rqa'), test.rq_team('rqa', 'Sales'), test.id('rq_se'), 'LEAD', 'NEW', 'Cafe', null, 'Pune', null, 'Referral', null, null),
       ('RQ Other Lead', 'Far Away Store', 'far@example.com', '+919800000103', test.dept('rqb'), test.rq_team('rqb', 'Sales'), test.id('rq_dh_b'), 'LEAD', 'NEW', null, null, null, null, null, null, null);
insert into catalog_packages (package_id, category, service_name, plan, plan_label, price, gst_rate, sort_order)
values ('RQT-A', 'CHANNEL', 'RQT Panel', 'MONTHLY', 'Monthly', 2000, 18, 1), ('RQT-B', 'CHANNEL', 'RQT Bot', 'MONTHLY', 'Monthly', null, 18, 2);
create or replace function test.rq_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
create temp table rq (k text primary key, v text);
grant all on rq to authenticated;
grant execute on all functions in schema test to anon, authenticated, service_role;
create or replace function test.rq_try(p_user text, p_sql text) returns boolean language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', test.id(p_user), 'role', 'authenticated')::text, true);
  execute p_sql;
  return true;
exception when others then return false;
end $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   who works with the web flow'
select test.check((select bool_and(test.rq_try(u, 'select 1/(quotation_workflow() ->> ''webProposal'')::boolean::int')) from unnest(array['rq_tl', 'rq_dh', 'rq_se', 'rq_ba', 'sa']) u),
  'the Team Lead, Department Head, Sales Executive, Business Associate and the MD get the web flow');
select test.check((select not bool_or(test.rq_try(u, 'select 1/(quotation_workflow() ->> ''webProposal'')::boolean::int')) from unnest(array['rq_tc', 'rq_sup']) u),
  'a Telecaller and a Support lead do not');

\echo '   the client''s details, for the people who may quote them only'
set role authenticated;
select test.login('rq_tl');
select test.check((select c ->> 'company' = 'Lotus Jewellers' and c ->> 'phone' = '+919800000101' and c ->> 'email' = 'lotus@example.com' and c ->> 'industry' = 'Jewellery' and c ->> 'address' = '12 Market Road'
  and c ->> 'city' = 'Pune' and c ->> 'leadSource' = 'Instagram' and c ->> 'requirements' = 'More walk-ins from WhatsApp' and c -> 'appointment' = 'null'::jsonb and c -> 'researchedAt' = 'null'::jsonb
  from quotation_client(test.rq_lead('RQ Lead')) c), 'the Team Lead gets company, contact, industry, address, source and requirements of the lead');
select test.check((quotation_client(test.rq_lead('RQ Exec Lead')) ->> 'company') = 'Green Cafe', 'and of a team member''s lead');
select test.must_fail($$select quotation_client(test.rq_lead('RQ Other Lead'))$$, 'not of another department''s client', 'NOT_FOUND');
select test.must_fail($$select client_research_status(test.rq_lead('RQ Other Lead'))$$, 'nor its research', 'NOT_FOUND');
select test.must_fail($$select client_research_request(test.rq_lead('RQ Other Lead'))$$, 'nor may research be started for it', 'NOT_FOUND');
select test.login('rq_tl2');
select test.must_fail($$select quotation_client(test.rq_lead('RQ Lead'))$$, 'another team''s Team Lead sees nothing of the client', 'NOT_FOUND');
select test.must_fail($$select client_research_request(test.rq_lead('RQ Lead'))$$, 'and starts nothing', 'NOT_FOUND');
select test.login('rq_se');
select test.check((quotation_client(test.rq_lead('RQ Exec Lead')) ->> 'company') = 'Green Cafe', 'a Sales Executive reads their own lead');
select test.must_fail($$select quotation_client(test.rq_lead('RQ Lead'))$$, 'but not the Team Lead''s', 'NOT_FOUND');
select test.login('rq_tc');
select test.must_fail($$select client_research_status(test.rq_lead('RQ Lead'))$$, 'a Telecaller has no research here', 'FORBIDDEN');
select test.login('rq_sup');
select test.must_fail($$select client_research_request(test.rq_lead('RQ Lead'))$$, 'nor has a Support lead', 'FORBIDDEN');

\echo '   research: only by request, once per client'
select test.login('rq_tl');
select test.check((select r -> 'job' = 'null'::jsonb and r -> 'report' = 'null'::jsonb and r ->> 'requirements' = 'More walk-ins from WhatsApp' from client_research_status(test.rq_lead('RQ Lead')) r), 'no research yet');
reset role;
select test.check((select count(*) from ba_research_jobs where customer_id = test.rq_lead('RQ Lead')) = 0, 'reading the client and the status started nothing');
set role authenticated;
select test.login('rq_tl');
select test.must_fail($$select client_research_insights_save(test.rq_lead('RQ Lead'), gen_random_uuid(), '{}')$$, 'there is nothing to edit before the research', 'CONFLICT');
insert into rq select 'job', client_research_request(test.rq_lead('RQ Lead')) ->> 'id';
select test.must_fail($$select client_research_request(test.rq_lead('RQ Lead'))$$, 'a second click starts no second run', 'already waiting or running');
select test.login('rq_dh');
select test.must_fail($$select client_research_request(test.rq_lead('RQ Lead'))$$, 'nor does the Department Head', 'already waiting or running');
reset role;
select test.check((select x ->> 'business' = 'Lotus Jewellers' and x ->> 'category' = 'Jewellery' and x ->> 'city' = 'Pune' and x ->> 'contactId' is null and not (x ? 'phone')
  from ba_research_start((select v::uuid from rq where k = 'job'), 'n8n') x), 'n8n gets the lead''s business details without a Business Associate contact, and no phone number');
set role authenticated;
select test.login('rq_tl');
select test.must_fail($$select client_research_cancel(test.rq_lead('RQ Lead'))$$, 'a paid run that is working is not thrown away', 'still running');
reset role;
update ba_research_jobs set started_at = now() - interval '31 minutes' where id = (select v::uuid from rq where k = 'job');
set role authenticated;
select test.login('rq_tl');
select test.check(client_research_cancel(test.rq_lead('RQ Lead')) ->> 'status' = 'CANCELLED', 'one that never answered can be stopped');
insert into rq select 'job2', client_research_request(test.rq_lead('RQ Lead')) ->> 'id';
reset role;
select ba_research_start((select v::uuid from rq where k = 'job2'), 'n8n');
select test.check(ba_research_finish((select v::uuid from rq where k = 'job2'), 'COMPLETED',
  '{"findings": [], "toConfirm": [], "sources": [], "recommendations": [{"serviceCode": "RQT_X", "serviceName": "RQT Night Desk", "problem": "Nobody answers after hours", "benefit": "Replies at night"}]}'::jsonb, null), 'the report is stored for the client');
set role authenticated;
select test.login('rq_tl');
select test.must_fail($$select client_research_request(test.rq_lead('RQ Lead'))$$, 'a client with research is never researched again', 'already has its business research');
select test.check((select r -> 'report' ->> 'createdAt' is not null and r -> 'insights' = 'null'::jsonb and r -> 'job' ->> 'status' = 'COMPLETED' from client_research_status(test.rq_lead('RQ Lead')) r), 'it is saved with its date');
insert into rq select 'report', client_research_status(test.rq_lead('RQ Lead')) -> 'report' ->> 'id';

\echo '   reviewing and editing the insights'
select test.check((select r -> 'insights' -> 'strengths' ->> 0 = 'Trusted since 1998' and r ->> 'insightsUpdatedBy' = 'RQ rq_tl'
  from client_research_insights_save(test.rq_lead('RQ Lead'), (select v::uuid from rq where k = 'report'), '{"strengths": ["Trusted since 1998"], "overview": "A family jeweller"}') r), 'the Team Lead''s edited points are saved');
select test.must_fail($$select client_research_insights_save(test.rq_lead('RQ Lead'), (select v::uuid from rq where k = 'report'), '{"strengths": "x"}')$$, 'only valid insights', 'VALIDATION_ERROR');
select test.must_fail($$select client_research_insights_save(test.rq_lead('RQ Lead'), gen_random_uuid(), '{}')$$, 'only for the current report', 'CONFLICT');
select test.login('rq_tl2');
select test.must_fail($$select client_research_insights_save(test.rq_lead('RQ Lead'), (select v::uuid from rq where k = 'report'), '{}')$$, 'not by another team', 'NOT_FOUND');
select test.must_fail($$select * from client_research_insights$$, 'the table itself is closed', 'permission denied');
reset role;
select test.check((select report -> 'recommendations' -> 0 ->> 'problem' = 'Nobody answers after hours' from ba_research_reports where id = (select v::uuid from rq where k = 'report')), 'the research report itself is unchanged');

\echo '   the Team Lead''s quotation: cart prices, final without a terms form, published proposal with the research'
set role authenticated;
select test.login('rq_tl');
insert into rq select 'q', quotation_save(null, test.rq_lead('RQ Lead'), '{"items": [{"packageId": "RQT-A", "quantity": 1, "unitPrice": 2500}, {"packageId": "RQT-B", "quantity": 1, "unitPrice": 3000}], "gstApplicable": false}') ->> 'id';
select test.check((select (q ->> 'total')::numeric = 5500 and jsonb_array_length(q -> 'priceFlags') = 0 and not (q ->> 'approvalRequired')::boolean from quotation_get((select v::uuid from rq where k = 'q')) q),
  'sells above the sheet price and prices a package that has none, as on the Business Associate''s page');
select test.must_fail($$select quotation_save(null, test.rq_lead('RQ Lead'), '{"items": [{"packageId": "RQT-A", "quantity": 1, "unitPrice": 1500}]}')$$, 'never below the sheet price', 'cannot be below the standard price');
select test.must_fail($$select quotation_save(null, test.rq_lead('RQ Other Lead'), '{"items": [{"packageId": "RQT-A", "quantity": 1}]}')$$, 'nor for another department''s client', 'FORBIDDEN');
select test.check((select (b ->> 'validityDays')::int = 15 and b ->> 'pdfPath' is not null from quotation_finalize_begin((select v::uuid from rq where k = 'q')) b), 'finalising needs no terms form and gives 15 days');
insert into rq select 'path', format('%s/customers/%s/quotation-%s-r%s.pdf', test.dept('rqa'), test.rq_lead('RQ Lead'), q ->> 'number', q ->> 'revision') from quotation_get((select v::uuid from rq where k = 'q')) q;
select quotation_finalize_record((select v::uuid from rq where k = 'q'), 'ba-documents', (select v from rq where k = 'path'), 'R2', 'ref', null, 100);
insert into rq select 'p', proposal_prepare((select v::uuid from rq where k = 'q'), '{"strengths": ["Trusted since 1998"]}', '{"preset": "jewellery", "primary": "#1a1a2e", "accent": "#d4af37", "background": "#ffffff", "surface": "#ffffff", "text": "#111111", "muted": "#444444", "font": "serif"}', 'PRESET') ->> 'id';
insert into rq select 'token', p ->> 'token' from proposal_publish((select v::uuid from rq where k = 'p')) p;
select test.check((select p ->> 'lifecycle' = 'PUBLISHED' and length(p ->> 'token') >= 32 and p -> 'insights' -> 'strengths' ->> 0 = 'Trusted since 1998' from proposal_get((select v::uuid from rq where k = 'p')) p),
  'publishing gives the link, with the reviewed insights');
reset role;
select test.check((select v::text like '%Trusted since 1998%' and v::text like '%Nobody answers after hours%' from proposal_public_view((select v from rq where k = 'token')) v), 'the client''s page shows the insights and the researched problem');

\echo '   everybody else keeps today''s rules'
select test.login('rq_tl2');
select test.must_fail($$select quotation_get((select v::uuid from rq where k = 'q'))$$, 'another team''s Team Lead cannot open the quotation', 'NOT_FOUND');
select test.login('rq_tc');
select test.must_fail($$select quotation_save(null, test.rq_lead('RQ Lead'), '{"items": [{"packageId": "RQT-A", "quantity": 1}]}')$$, 'a Telecaller still makes no quotation', 'FORBIDDEN');

\echo '   the Business Associate who takes the client reuses the research'
select test.login('sa');   -- a manager hands the lead over
reset role;
update customers set owner_id = test.id('rq_ba') where id = test.rq_lead('RQ Lead');
insert into ba_contacts (lead_id, department_id, team_id, assigned_to, requirements, profile) values (test.rq_lead('RQ Lead'), test.dept('rqa'), test.rq_team('rqa', 'Sales'), test.id('rq_ba'), 'A festive campaign', '{"website": "https://lotus.example.com"}')
  on conflict (lead_id) do update set assigned_to = excluded.assigned_to, requirements = excluded.requirements, profile = excluded.profile;
create or replace function test.rq_contact() returns uuid language sql stable security definer set search_path = '' as $$ select id from public.ba_contacts where lead_id = test.rq_lead('RQ Lead') $$;
grant execute on function test.rq_contact() to authenticated;
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, meeting_link) values (test.rq_contact(), 'Demo', now() + interval '1 day', now() + interval '1 day 1 hour', 'ONLINE', test.id('rq_ba'), 'https://meet.example.com/x');
set role authenticated;
select test.login('rq_ba');
select test.check((ba_research_status(test.rq_contact()) -> 'report' ->> 'id') = (select v from rq where k = 'report'), 'their research page shows the saved report');
insert into rq select 'again', ba_research_request(test.rq_contact()) ->> 'id';
reset role;
select test.must_fail(format('select ba_research_start(%L, ''n8n'')', (select v from rq where k = 'again')), 'and it is never paid for twice', 'once per client');
update ba_research_jobs set status = 'CANCELLED', finished_at = now() where id = (select v::uuid from rq where k = 'again');
set role authenticated;
select test.login('rq_tl');
select test.check((select c -> 'appointment' ->> 'meetingLink' = 'https://meet.example.com/x' and c -> 'appointment' ->> 'with' = 'RQ rq_ba' and c ->> 'website' = 'https://lotus.example.com' and c ->> 'requirements' = 'A festive campaign'
  and c ->> 'researchedAt' is not null from quotation_client(test.rq_lead('RQ Lead')) c), 'the details now include the Appointo demo, the website and the contact''s requirements');

\echo '   a Business Associate''s own research still works, and is the client''s'
select test.login('sa');
reset role;
insert into ba_contacts (lead_id, department_id, team_id, assigned_to) values (test.rq_lead('RQ Exec Lead'), test.dept('rqa'), test.rq_team('rqa', 'Sales'), test.id('rq_ba')) on conflict (lead_id) do nothing;
update customers set owner_id = test.id('rq_ba') where id = test.rq_lead('RQ Exec Lead');
insert into ba_research_jobs (contact_id, requested_by) select id, test.id('rq_ba') from ba_contacts where lead_id = test.rq_lead('RQ Exec Lead');
select test.check((select count(*) from ba_research_jobs where customer_id = test.rq_lead('RQ Exec Lead') and status = 'QUEUED') = 1, 'a job written the earlier way (contact only) belongs to the client');
set role authenticated;
select test.login('rq_tl');
select test.must_fail($$select client_research_request(test.rq_lead('RQ Exec Lead'))$$, 'so nobody starts a second one beside it', 'already waiting or running');
reset role;
update ba_research_jobs set status = 'CANCELLED', finished_at = now() where customer_id = test.rq_lead('RQ Exec Lead');

\echo '   the migration is safe to run twice'
select count(*) as before_reports from ba_research_reports \gset
\i supabase/migrations/20270616000100_quotation_research_all_sales.sql
select test.check((select count(*) from ba_research_reports) = :before_reports and (select count(*) from client_research_insights where customer_id = test.rq_lead('RQ Lead')) = 1, 'running it again changes nothing');

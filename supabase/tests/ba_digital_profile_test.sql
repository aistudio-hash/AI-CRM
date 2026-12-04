-- =============================================================================
-- Business Associate Digital Profile (migration 20270401000200): who may start, store and read a website check, what the check is told
-- about the client (no phone, no e-mail), the website candidates, the stored runs, the daily limit, and that the migration is safe to run twice.
-- Runs after the client research suite (uses its contacts "Hot Customer" and "Second Qualified", assigned to BA Beta).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate: digital profile'
reset role;
delete from public.ba_digital_profile;
delete from public.ba_client_research where contact_id in (test.bac('Hot Customer'), test.bac('Second Qualified'));
update public.customers set city = 'Pune', business_category = 'Bakery' where id = test.lead('Hot Customer');
update public.ba_contacts set profile = profile || '{"website":"hotco.example.com"}'::jsonb where id = test.bac('Hot Customer');
set role authenticated;

\echo '   access'
select test.login('ba_a');
select test.must_fail($$select ba_digital_profile_begin(test.bac('Hot Customer'))$$, 'a Business Associate cannot check another Business Associate''s client', 'not found');
select test.must_fail($$select ba_digital_profile_record(test.bac('Hot Customer'), null, null, '{}'::jsonb, '[]'::jsonb)$$, 'nor store a result against it', 'not found');
select test.login('tc_a');
select test.must_fail($$select ba_digital_profile_begin(test.bac('Hot Customer'))$$, 'a Telecaller cannot start a check', 'FORBIDDEN');
select test.login('sup_plain');
select test.must_fail($$select ba_digital_profile_latest(test.bac('Hot Customer'))$$, 'a Support member cannot read the profile', 'not found');
select test.login('ba_b');
select test.must_fail($$select * from ba_digital_profile$$, 'the stored runs cannot be read directly', 'permission denied');

\echo '   what the check is told'
select test.check((select x ->> 'business' = 'Hot Co' and x ->> 'city' = 'Pune' and x ->> 'scopeWebsite' = 'hotco.example.com'
                     and x -> 'researchWebsite' = 'null'::jsonb and x -> 'researchSources' = '[]'::jsonb from ba_digital_profile_begin(test.bac('Hot Customer')) x),
  'the company, city and the Scope profile website; no research yet');
select test.check((select not (x::text ilike '%9822222221%') and not (x::text ilike '%hot@example.com%') and not (x::text ilike '%1 Main St%') and not (x::text ilike '%Keen%')
                     from ba_digital_profile_begin(test.bac('Hot Customer')) x), 'never the phone number, e-mail address, street address or notes');
reset role;
insert into public.ba_client_research (contact_id, query_key, provider, suggestions, sources, created_by)
values (test.bac('Hot Customer'), 'dp-test', 'TAVILY', '{"summary":"x","fields":{"website":{"value":"https://hotco.example.com","basis":"VERIFIED","sources":[1]}}}'::jsonb,
        '[{"url":"https://hotco.example.com","title":"Hot Co"},{"url":"https://instagram.com/hotco","title":"Instagram"}]'::jsonb, test.id('ba_b'));
set role authenticated;
select test.login('ba_b');
select test.check((select x ->> 'researchWebsite' = 'https://hotco.example.com' and jsonb_array_length(x -> 'researchSources') = 2 from ba_digital_profile_begin(test.bac('Hot Customer')) x),
  'a verified website from the latest research and its sources are offered');
reset role;
update public.ba_client_research set suggestions = jsonb_set(suggestions, '{fields,website,basis}', '"ASSUMPTION"') where query_key = 'dp-test';
set role authenticated;
select test.login('ba_b');
select test.check((select x -> 'researchWebsite' = 'null'::jsonb from ba_digital_profile_begin(test.bac('Hot Customer')) x), 'an assumed website is not offered');

\echo '   storing a run'
select test.must_fail($$select ba_digital_profile_record(test.bac('Hot Customer'), 'https://x.example/', 'OPENAI', '{}'::jsonb, '[]'::jsonb)$$, 'an unknown website source is refused', 'Unknown website source');
select test.must_fail($$select ba_digital_profile_record(test.bac('Hot Customer'), null, null, '[]'::jsonb, '[]'::jsonb)$$, 'an analysis that is not an object is refused', 'not valid');
select test.must_fail($$select ba_digital_profile_record(test.bac('Hot Customer'), null, null, '{}'::jsonb, '{}'::jsonb)$$, 'social links that are not a list are refused', 'not valid');
select test.must_fail($$select ba_digital_profile_record(test.bac('Hot Customer'), null, null, jsonb_build_object('x', repeat('a', 70000)), '[]'::jsonb)$$, 'an oversized result is refused cleanly', 'not valid');
select test.check((select x ->> 'websiteUrl' = 'https://hotco.example.com/' and x ->> 'websiteSource' = 'TYPED' and x -> 'analysis' ->> 'httpStatus' = '200'
                     and jsonb_array_length(x -> 'social') = 1 and x ->> 'contactId' = test.bac('Hot Customer')::text
                     from ba_digital_profile_record(test.bac('Hot Customer'), 'https://hotco.example.com/', 'TYPED', '{"httpStatus":200,"checks":[]}'::jsonb,
                       '[{"platform":"INSTAGRAM","handle":"hotco","url":"https://instagram.com/hotco","source":"WEBSITE","sourceUrl":"https://hotco.example.com/"}]'::jsonb) x),
  'a run is stored with its website, source, checks and social links');
select test.check((ba_digital_profile_latest(test.bac('Hot Customer')) ->> 'websiteUrl') = 'https://hotco.example.com/', 'the last run is read back');
select test.check((select x ->> 'websiteUrl' is null and x ->> 'websiteSource' is null from ba_digital_profile_record(test.bac('Hot Customer'), null, null, '{"checks":[]}'::jsonb, '[]'::jsonb) x),
  'a run with no website known is stored too');
select test.check((ba_digital_profile_latest(test.bac('Hot Customer')) ->> 'websiteUrl') is null, 'the newest run is the one read back');
select test.check(ba_digital_profile_latest(test.bac('Second Qualified')) is null, 'a client never checked has no profile');
reset role;
select test.check((select count(*) from public.ba_digital_profile where contact_id = test.bac('Hot Customer')) = 2, 'earlier runs are kept');
set role authenticated;

\echo '   who reads it'
select test.login('dh_wab');
select test.check((ba_digital_profile_latest(test.bac('Hot Customer')) -> 'analysis' -> 'checks') = '[]'::jsonb, 'the Department Head of the department reads the profile');
select test.must_fail($$select ba_digital_profile_begin(test.bac('Hot Customer'))$$, 'but only the Business Associate starts a check', 'FORBIDDEN');
select test.login('ba_a');
select test.must_fail($$select ba_digital_profile_latest(test.bac('Hot Customer'))$$, 'another Business Associate cannot read it', 'not found');

\echo '   the daily limit'
reset role;
delete from public.ba_digital_profile;
insert into public.ba_digital_profile (contact_id, website_url, analysis, created_by)
select test.bac('Hot Customer'), 'https://x.example/', '{}'::jsonb, test.id('ba_b') from generate_series(1, 49);
set role authenticated;
select test.login('ba_b');
select test.check((ba_digital_profile_begin(test.bac('Second Qualified')) ->> 'business') is not null, 'the 50th check of the day is allowed');
reset role;
insert into public.ba_digital_profile (contact_id, website_url, analysis, created_by) values (test.bac('Hot Customer'), 'https://x.example/', '{}'::jsonb, test.id('ba_b'));
set role authenticated;
select test.login('ba_b');
select test.must_fail($$select ba_digital_profile_begin(test.bac('Second Qualified'))$$, 'the 51st is refused', 'today''s 50 website checks');
select test.check((ba_digital_profile_latest(test.bac('Hot Customer')) ->> 'websiteUrl') = 'https://x.example/', 'a stored result still opens after the limit');

\echo '   the migration is safe to run twice'
reset role;
select count(*) as before_rows from public.ba_digital_profile \gset
\i supabase/migrations/20270401000200_ba_digital_profile.sql
select test.check((select count(*) from public.ba_digital_profile) = :before_rows, 'running the migration again changes nothing');
select test.check((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ba_digital_profile_%') = 3, 'and leaves exactly the three public functions');

delete from public.ba_digital_profile;
delete from public.ba_client_research where query_key = 'dp-test';
update public.ba_contacts set profile = profile - 'website' where id = test.bac('Hot Customer');

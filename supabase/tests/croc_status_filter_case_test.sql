-- =============================================================================
-- The Crocodial calls list's "Crocodial status" filter matches a status in any letter case (migration 20270409000100).
-- Statuses are stored as Crocodial sends them ("Follow-Up") and offered on the screen as stored; the filter used to lower-case the choice
-- and then match nothing. Uses the synthetic data of lead_call_tag_filters_test.sql and the suites before it (leads whose status is "follow-up");
-- their status is changed for this test and restored at the end. Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial status filter: any letter case'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270409000100_croc_status_filter_any_case.sql
\i supabase/migrations/20270409000100_croc_status_filter_any_case.sql

-- before: the statuses are lower case, as the earlier suites left them. Count, per person, the calls of a "follow-up" lead.
create table if not exists test.csf (k text primary key, n integer);
truncate test.csf;
grant select, insert on test.csf to authenticated;
create table if not exists test.csf_links (id uuid primary key);
truncate test.csf_links;
set role authenticated;
select test.login('lf_dh');
insert into test.csf values ('dh', (croc_calls_search('{"crocStatuses":["follow-up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int);
select test.login('lf_sup');
insert into test.csf values ('sup', (croc_calls_search('{"crocStatuses":["follow-up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int);
select test.login('lf_tm2');
insert into test.csf values ('tm2', (croc_calls_search('{"crocStatuses":["follow-up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int);
reset role;
select test.check((select n from test.csf where k = 'dh') >= 1, 'the Department Head has a call of a "follow-up" lead to find');

-- Crocodial writes it "Follow-Up": change exactly those links (restored at the end)
insert into test.csf_links select id from public.crocodial_crm_lead_links where external_status = 'follow-up';
update public.crocodial_crm_lead_links set external_status = 'Follow-Up' where id in (select id from test.csf_links);

set role authenticated;
select test.login('lf_dh');
select test.check((select bool_or(e ->> 'status' = 'Follow-Up') from jsonb_array_elements(public.lead_crocodial_statuses()) e),
  'the filter offers the status as stored ("Follow-Up")');
select test.check((croc_calls_search('{"crocStatuses":["Follow-Up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = (select n from test.csf where k = 'dh'),
  'the offered "Follow-Up" finds the same calls as before (it used to find none)');
select test.check((croc_calls_search('{"crocStatuses":["follow-up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = (select n from test.csf where k = 'dh')
  and (croc_calls_search('{"crocStatuses":["FOLLOW-UP"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = (select n from test.csf where k = 'dh'), 'in any letter case');
select test.check((croc_calls_search('{"crocStatuses":["Follow-Up", "interested"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int
                  = (croc_calls_search('{"crocStatuses":["follow-up", "interested"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int
  and (croc_calls_search('{"crocStatuses":["interested"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int > 0,
  'several statuses (OR), mixed with lower-case ones');
select test.check((croc_calls_search('{"crocStatuses":["Follow"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 0, 'equality, not a partial match');
-- who sees which call is unchanged: each person finds exactly what they found before the change of case
select test.login('lf_sup');
select test.check((croc_calls_search('{"crocStatuses":["Follow-Up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = (select n from test.csf where k = 'sup'),
  'a Support head finds only their own side''s calls, as before');
select test.login('lf_tm2');
select test.check((croc_calls_search('{"crocStatuses":["Follow-Up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = (select n from test.csf where k = 'tm2'),
  'a member of another team finds only their own, as before');
reset role;

update public.crocodial_crm_lead_links set external_status = 'follow-up' where id in (select id from test.csf_links);
drop table test.csf;
drop table test.csf_links;
\echo '=== CROCODIAL STATUS FILTER CASE TESTS PASSED ==='

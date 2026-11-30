-- =============================================================================
-- Tag-based filtering of Leads and Calls (migration 20270322000100). Leads are read AS THE CALLER (the customers RLS decides every row):
-- several tags (OR), Counts as, the original Crocodial status, the tag order / name, the last call; the Crocodial columns answer only for a
-- lead the caller can read. Calls: the Crocodial calls of the people the caller may see, with the linked lead's CURRENT tag, the call's own
-- outcome, unlinked calls, and the same Team Lead / member / Support isolation. Synthetic data (department whatsbox); safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Lead and call tag filters'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270322000100_lead_call_tag_filters.sql
\i supabase/migrations/20270322000100_lead_call_tag_filters.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into teams (department_id, name, division)
  select test.dept('whatsbox'), n, dv::team_division from (values ('LF Sales One', 'SALES'), ('LF Sales Two', 'SALES'), ('LF Support', 'SUPPORT')) v(n, dv)
   where not exists (select 1 from teams t where t.department_id = test.dept('whatsbox') and t.name = v.n);
create or replace function test.lf_team(p_name text) returns uuid language sql stable as $$ select id from public.teams where name = p_name $$;
create or replace function test.lf_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'LF ' || p_name), p_meta);
  end if;
end $$;
select test.lf_user('lf_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('whatsbox'), 'provisioned_head_division', 'SALES'));
select test.lf_user('lf_sup', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('whatsbox'), 'provisioned_head_division', 'SUPPORT'));
select test.lf_user('lf_tl', jsonb_build_object('provisioned_by', test.id('lf_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.lf_team('LF Sales One')));
select test.lf_user('lf_tl2', jsonb_build_object('provisioned_by', test.id('lf_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.lf_team('LF Sales Two')));
select test.lf_user('lf_tm', jsonb_build_object('provisioned_by', test.id('lf_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.lf_team('LF Sales One')));
select test.lf_user('lf_tm2', jsonb_build_object('provisioned_by', test.id('lf_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.lf_team('LF Sales Two')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'lf\_%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('lf_tm');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('lf_tm2');
create or replace function test.lf_tag(p_label text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.lead_tags where label = p_label $$;

-- a clean slate (the connection is deleted with its cascade on, so its mappings, calls and links go with it)
delete from crocodial_connections where name = 'LF account';
delete from crocodial_employee_mappings m where not exists (select 1 from crocodial_connections c where c.id = m.connection_id);
delete from crocodial_ext_calls x where not exists (select 1 from crocodial_connections c where c.id = x.connection_id);
delete from crocodial_ext_leads x where not exists (select 1 from crocodial_connections c where c.id = x.connection_id);
delete from crocodial_crm_lead_links x where not exists (select 1 from crocodial_connections c where c.id = x.connection_id);
delete from crocodial_department_links x where not exists (select 1 from crocodial_connections c where c.id = x.connection_id);
set session_replication_role = replica;
delete from customers where name like 'LF %';
delete from lead_tags where label = 'LF retired';
set session_replication_role = origin;
-- a retired tag, still on a lead (history)
insert into lead_tags (label, colour, stage, scope, sort_order) values ('LF retired', 'slate', 'CONTACTED', 'COMPANY', 90);
-- leads: the Telecaller's 4, the BA's 2
insert into customers (name, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status)
values ('LF A interested', '+919811000001', test.dept('whatsbox'), test.lf_team('LF Sales One'), test.id('lf_tm'), 'LEAD', 'NEW'),
       ('LF B demo done', '+919811000002', test.dept('whatsbox'), test.lf_team('LF Sales One'), test.id('lf_tm'), 'LEAD', 'NEW'),
       ('LF C no response', '+919811000003', test.dept('whatsbox'), test.lf_team('LF Sales One'), test.id('lf_tm'), 'LEAD', 'NEW'),
       ('LF D retired', '+919811000004', test.dept('whatsbox'), test.lf_team('LF Sales One'), test.id('lf_tm'), 'LEAD', 'NEW'),
       ('LF E ready', '+919811000005', test.dept('whatsbox'), test.lf_team('LF Sales Two'), test.id('lf_tm2'), 'LEAD', 'NEW'),
       ('LF F contacted', '+919811000006', test.dept('whatsbox'), test.lf_team('LF Sales Two'), test.id('lf_tm2'), 'LEAD', 'NEW');
create or replace function test.lf_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
update customers set lead_tag_id = test.lf_tag(t) from (values ('LF A interested', 'Interested'), ('LF B demo done', 'Demo done'), ('LF C no response', 'No response / unreachable'),
  ('LF E ready', 'Ready to buy'), ('LF F contacted', 'Contacted')) v(n, t) where customers.name = v.n;
-- the retired tag is set while active, then retired (a lead keeps it)
update customers set lead_tag_id = test.lf_tag('LF retired') where name = 'LF D retired';
update lead_tags set retired_at = now() where label = 'LF retired';

-- Crocodial: one account, both people mapped; Crocodial leads 1..4 linked to CRM leads; lead 9 not linked to any CRM lead
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('whatsbox'), 'SALES', true) on conflict (department_id, division) do update set allowed = true;
insert into crocodial_connections (name, credential_ref, enabled) values ('LF account', 'CROCODIAL_TOKEN_LFTEST', true);
create or replace function test.lf_conn() returns uuid language sql stable security definer set search_path = '' as $$ select id from public.crocodial_connections where name = 'LF account' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
insert into crocodial_department_links (connection_id, department_id, division, enabled) values (test.lf_conn(), test.dept('whatsbox'), 'SALES', true);
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
values (test.lf_conn(), 501, 'tc', test.id('lf_tm'), test.dept('whatsbox'), 'SALES', 'APPROVED', now(), now() - interval '60 days'),
       (test.lf_conn(), 502, 'ba', test.id('lf_tm2'), test.dept('whatsbox'), 'SALES', 'APPROVED', now(), now() - interval '60 days');
insert into crocodial_ext_leads (connection_id, external_id, name, status) values
  (test.lf_conn(), 1, 'A', 'interested'), (test.lf_conn(), 2, 'B', 'demo done'), (test.lf_conn(), 3, 'C', 'follow-up'), (test.lf_conn(), 5, 'E', 'won'),
  (test.lf_conn(), 9, 'Nobody in the CRM', 'lost');
insert into crocodial_crm_lead_links (connection_id, external_lead_id, status, customer_id, external_status, department_id) values
  (test.lf_conn(), 1, 'LINKED', test.lf_lead('LF A interested'), 'interested', test.dept('whatsbox')),
  (test.lf_conn(), 2, 'LINKED', test.lf_lead('LF B demo done'), 'demo done', test.dept('whatsbox')),
  (test.lf_conn(), 3, 'LINKED', test.lf_lead('LF C no response'), 'follow-up', test.dept('whatsbox')),
  (test.lf_conn(), 5, 'LINKED', test.lf_lead('LF E ready'), 'won', test.dept('whatsbox'));
-- calls: the Telecaller calls lead A five times, lead C once, lead 9 (unlinked) once, and lead E (the BA's lead) once; the BA calls lead E twice
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected)
select test.lf_conn(), 1000 + g, 501, 1, '+919811000001', 'A', 'outgoing', now() - make_interval(days => g), 60 * g, g % 2 = 0 from generate_series(1, 5) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected) values
  (test.lf_conn(), 1101, 501, 3, '+919811000003', 'C', 'missed', now() - interval '2 hours', 0, null),
  (test.lf_conn(), 1102, 501, 9, '+919800999999', 'Stranger', 'incoming', now() - interval '3 hours', 40, true),
  (test.lf_conn(), 1103, 501, 5, '+919811000005', 'E', 'outgoing', now() - interval '4 hours', 30, true),
  (test.lf_conn(), 2001, 502, 5, '+919811000005', 'E', 'outgoing', now() - interval '1 day', 500, true),
  (test.lf_conn(), 2002, 502, 5, '+919811000005', 'E', 'outgoing', now() - interval '2 days', 20, false);
create temp table lf (k text primary key, v text);
grant all on lf to authenticated;

\echo '   leads: tags (OR), Counts as, Crocodial status, as the caller'
set role authenticated;
select test.login('lf_dh');
select test.check((select count(*) from customers c where c.name like 'LF %' and c.lead_tag_id in (test.lf_tag('Interested'), test.lf_tag('Demo done'))) = 2,
  'several tags: Interested OR Demo done');
select test.check((select count(*) from customers c where c.name like 'LF %' and c.lead_status = 'CONTACTED') = 3,
  'Counts as Contacted: Contacted, No response / unreachable and the retired Contacted tag (from the tag configuration)');
select test.check((select count(*) from customers c where c.name like 'LF %' and c.lead_tag_id = test.lf_tag('LF retired')) = 1, 'a retired tag''s leads stay reachable (history)');
select test.check((select count(*) from customers c where c.name like 'LF %' and public.crocodial_status(c) = 'follow-up') = 1
  and (select count(*) from customers c where c.name like 'LF %' and c.lead_status = 'CONTACTED' and public.crocodial_status(c) = 'follow-up') = 1,
  'the original Crocodial status tells "follow-up" apart inside Contacted');
select test.check((select count(*) from customers c where c.name like 'LF %' and public.crocodial_status(c) is null) = 2, 'leads not from Crocodial have no Crocodial status');
select test.check((select string_agg(c.name, ',' order by public.lead_tag_order(c), c.name) from customers c where c.name like 'LF %')
  = 'LF F contacted,LF C no response,LF A interested,LF B demo done,LF E ready,LF D retired', 'sorted by the configured tag order');
select test.check((select public.last_call_at(c) from customers c where c.name = 'LF A interested') > now() - interval '2 days', 'the lead''s last Crocodial call');
select test.check(exists (select 1 from jsonb_array_elements(lead_crocodial_statuses()) e where e ->> 'status' = 'follow-up' and (e ->> 'leads')::int >= 1), 'the Crocodial status options of the caller''s leads');
select test.login('lf_tl');
select test.check((select count(*) from customers c where c.name like 'LF %') = 4 and (select count(*) from customers c where c.name = 'LF E ready' and c.lead_tag_id = test.lf_tag('Ready to buy')) = 0,
  'a Team Lead''s tag filter never reaches another team''s leads');
select test.check(not exists (select 1 from jsonb_array_elements(lead_crocodial_statuses()) e where e ->> 'status' = 'won'), 'nor their Crocodial statuses');
select test.login('lf_tm2');
select test.check((select count(*) from customers c where c.name like 'LF %') = 2, 'a member filters only their own leads');
-- someone else's row, taken out of the database and handed to the column directly: it answers nothing
reset role;
create temp table lf_row as select * from customers where name = 'LF A interested';
grant select on lf_row to authenticated;
set role authenticated;
select test.login('lf_tm2');
select test.check((select public.crocodial_status(x) is null and public.last_call_at(x) is null and public.owner_name(x) is null
                     from lf_row r cross join lateral (select jsonb_populate_record(null::public.customers, to_jsonb(r)) as x) y),
  'the Crocodial and owner columns answer only for a lead the caller can read');

\echo '   calls: lead tag, outcome, unlinked, counts, sorting'
select test.login('lf_dh');
insert into lf select 'all', croc_calls_search('{}'::jsonb, 'newest', 0, 100)::text;
select test.check((select (v::jsonb ->> 'total')::int from lf where k = 'all') = 10, 'the head sees every call of the department''s connected people (10)');
select test.check((croc_calls_search(jsonb_build_object('tagIds', jsonb_build_array(test.lf_tag('Interested'))), 'newest', 0, 100) ->> 'total')::int = 5,
  'a lead with five calls: five matching calls (the lead counts once in Leads)');
select test.check((croc_calls_search(jsonb_build_object('tagIds', jsonb_build_array(test.lf_tag('Interested'), test.lf_tag('No response / unreachable'))), 'newest', 0, 100) ->> 'total')::int = 6,
  'several lead tags (OR) never duplicate a call');
select test.check((croc_calls_search('{"stages":["READY_TO_BUY"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 3, 'calls by the lead tag''s Counts as');
select test.check((croc_calls_search('{"linked":"UNLINKED"}'::jsonb, 'newest', 0, 100) -> 'items' -> 0 ->> 'contactName') = 'Stranger'
  and (croc_calls_search('{"linked":"UNLINKED"}'::jsonb, 'newest', 0, 100) -> 'items' -> 0 -> 'leadTag') = 'null'::jsonb,
  'a call with no verified CRM lead is unlinked, with no tag (never guessed)');
select test.check((croc_calls_search('{"crocStatuses":["follow-up"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 1, 'calls by the lead''s original Crocodial status');
select test.check((croc_calls_search('{"callTypes":["missed"]}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 1
  and (croc_calls_search('{"connected":"UNKNOWN"}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 1
  and (croc_calls_search('{"connected":"YES","minSeconds":100}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 3,
  'the call''s own outcome: type, connected, duration');
select test.check((croc_calls_search(jsonb_build_object('tagIds', jsonb_build_array(test.lf_tag('Interested')), 'personIds', jsonb_build_array(test.id('lf_tm')), 'connected', 'YES'), 'newest', 0, 100) ->> 'total')::int = 2,
  'lead tag AND employee AND outcome');
select test.check((croc_calls_search('{}'::jsonb, 'longest', 0, 1) -> 'items' -> 0 ->> 'durationSeconds')::int = 500 and jsonb_array_length(croc_calls_search('{}'::jsonb, 'longest', 0, 1) -> 'items') = 1,
  'sorted in the database before paging (the longest call first, on page 1 of 10)');
select test.check((croc_calls_search('{}'::jsonb, 'longest', 9, 1) -> 'items' -> 0 ->> 'durationSeconds')::int = 0, 'and the shortest on the last page');
-- the lead tag is the lead's CURRENT tag
reset role;
update customers set lead_tag_id = test.lf_tag('Ready to buy') where name = 'LF A interested';
set role authenticated;
select test.login('lf_dh');
select test.check((croc_calls_search(jsonb_build_object('tagIds', jsonb_build_array(test.lf_tag('Ready to buy'))), 'newest', 0, 100) ->> 'total')::int = 8,
  'the Lead tag follows the lead''s current tag (it is not the call''s historical outcome)');

\echo '   calls: who sees what'
select test.login('lf_tl');
select test.check((croc_calls_search('{}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 8, 'a Team Lead sees their team''s calls only');
select test.check((croc_calls_search(jsonb_build_object('personIds', jsonb_build_array(test.id('lf_tm2'))), 'newest', 0, 100) ->> 'total')::int = 0,
  'asking for another team''s person returns nothing');
select test.check((select (e -> 'lead') = 'null'::jsonb and e -> 'leadTag' ->> 'label' = 'Ready to buy' from jsonb_array_elements(croc_calls_search('{}'::jsonb, 'newest', 0, 100) -> 'items') e
                    where e ->> 'contactName' = 'E'), 'a call to another team''s lead shows its tag but not the lead (the Team Lead cannot open it)');
select test.login('lf_tm2');
select test.check((croc_calls_search('{}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 2, 'a member sees their own calls only');
select test.login('lf_sup');
select test.check((croc_calls_search('{}'::jsonb, 'newest', 0, 100) ->> 'total')::int = 0, 'a Support head sees no Sales calls');
select test.must_fail($$select croc_calls_search('{}'::jsonb, 'price', 0, 10)$$, 'an unknown sort is refused', 'Unknown sort');
select test.must_fail($$select croc_calls_search('{"from":"2024-01-01","to":"2026-01-01"}'::jsonb, 'newest', 0, 10)$$, 'a period of up to a year', 'up to a year');
reset role;
\echo '=== ALL LEAD AND CALL TAG FILTER TESTS PASSED ==='

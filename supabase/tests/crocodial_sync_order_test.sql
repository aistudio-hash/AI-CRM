-- =============================================================================
-- Architecture optimisation, part 1 (migration 20270407000100): the connections that are due come back oldest sync first, the hourly tick finds
-- a connection that was stamped a few seconds after the previous tick due (the interval the server now passes), the index on a lead's calls
-- exists under its own name, the exact copy of a constraint's index is gone, and nobody but the server may ask which connections are due.
-- Uses its own connections (removed at the end). Synthetic data only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: sync order, due margin, calls index'
reset role;
\i supabase/migrations/20270407000100_crocodial_sync_order_and_index_cleanup.sql
\i supabase/migrations/20270407000100_crocodial_sync_order_and_index_cleanup.sql

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_ORDERTEST%';
-- created in the order A, B, C
insert into crocodial_connections (name, credential_ref, enabled, created_at) values ('Order A', 'CROCODIAL_TOKEN_ORDERTEST_A', true, now() - interval '3 days') returning id as a \gset
insert into crocodial_connections (name, credential_ref, enabled, created_at) values ('Order B', 'CROCODIAL_TOKEN_ORDERTEST_B', true, now() - interval '2 days') returning id as b \gset
insert into crocodial_connections (name, credential_ref, enabled, created_at) values ('Order C', 'CROCODIAL_TOKEN_ORDERTEST_C', true, now() - interval '1 day') returning id as c \gset
update crocodial_rollout set allowed = true where department_id = test.dept('mpillar') and division = 'SALES';
insert into crocodial_department_links (connection_id, department_id, division, enabled)
select id, test.dept('mpillar'), 'SALES', true from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_ORDERTEST%';
-- A was synced most recently, B longest ago, C never
insert into crocodial_sync_state (connection_id, resource, last_run_at) values
  (:'a', 'leads', now() - interval '2 hours'), (:'a', 'call-logs', now() - interval '2 hours'),
  (:'b', 'leads', now() - interval '9 hours'), (:'b', 'call-logs', now() - interval '8 hours');

\echo '   oldest sync first'
create temp table due_order as
select (x.v ->> 'id')::uuid as id, x.n from jsonb_array_elements(croc_sync_due(interval '60 minutes')) with ordinality x(v, n)
 where (x.v ->> 'id')::uuid in (:'a', :'b', :'c');
select test.check((select count(*) = 3 from due_order), 'all three connections are due');
select test.check((select n from due_order where id = :'c') < (select n from due_order where id = :'b'), 'a connection that was never synced comes first');
select test.check((select n from due_order where id = :'b') < (select n from due_order where id = :'a'), 'then the one whose last sync is oldest, whatever order they were created in');
select test.check((select jsonb_array_length(croc_sync_due(interval '60 minutes', :'a')) = 1), 'Sync now (one connection) still answers that connection');

\echo '   the hourly tick finds the connection due'
-- stamped 20 seconds after the previous hourly tick; the next tick asks 2 seconds after its own start: 59 min 42 s later
update crocodial_sync_state set last_run_at = now() - interval '59 minutes 42 seconds', next_page = null where connection_id = :'a';
select test.check(not exists (select 1 from jsonb_array_elements(croc_sync_due(interval '60 minutes')) x where (x ->> 'id')::uuid = :'a'),
  'with the whole hour as the interval the connection is "not due yet" (the old behaviour: every second tick was skipped)');
select test.check(exists (select 1 from jsonb_array_elements(croc_sync_due(interval '3450 seconds')) x where (x ->> 'id')::uuid = :'a'),
  'with the interval the server passes now (the hour less half a tick) it is due');
update crocodial_sync_state set last_run_at = now() - interval '30 minutes' where connection_id = :'a';
select test.check(not exists (select 1 from jsonb_array_elements(croc_sync_due(interval '3450 seconds')) x where (x ->> 'id')::uuid = :'a'),
  'and a connection synced half an hour ago is still not due');

\echo '   who may ask'
select test.check(not has_function_privilege('authenticated', 'public.croc_sync_due(interval, uuid)', 'execute')
                  and not has_function_privilege('anon', 'public.croc_sync_due(interval, uuid)', 'execute')
                  and has_function_privilege('service_role', 'public.croc_sync_due(interval, uuid)', 'execute'), 'only the server may ask which connections are due');

\echo '   indexes'
select test.check(exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'crocodial_ext_calls_lead_recent'
                             and indexdef like '%(connection_id, lead_ext, call_at DESC) WHERE (lead_ext IS NOT NULL)%'),
  'a lead''s calls, newest first, have their index');
select test.check(not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'crocodial_ext_calls_lead'), 'the old index it replaces is gone');
select test.check(not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'daily_report_revisions_report_idx')
                  and exists (select 1 from pg_constraint where conname = 'daily_report_revisions_source_report_id_revision_key'),
  'the copy of the daily report revisions constraint index is gone; the constraint stays');
select test.check((select count(*) = 3 from pg_indexes where schemaname = 'public'
                    and indexname in ('chat_messages_history_idx', 'customer_documents_customer_idx', 'hr_letter_templates_current_idx')),
  'indexes that only look like copies (another sort direction) are left alone');

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_ORDERTEST%';
drop table due_order;
\echo '=== CROCODIAL SYNC ORDER TESTS PASSED ==='

-- =============================================================================
-- Crocodial "Lead edited" events (migration 20270427000100): only whoever manages the connection creates, sees or removes its link; the
-- database keeps the key's hash, never the key; an unknown or replaced key records nothing; events start at most one read every 20 seconds
-- and none while a lead read is running; an event that arrives during a read is never lost (the next read is handed out); a read completed
-- after the latest event clears it; a switched-off connection keeps its events without reading; only the server may record or take
-- events; creating and removing are audited. Uses its own connection (removed at the end). Synthetic data only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: Lead edited events'
reset role;
\i supabase/migrations/20270427000100_crocodial_lead_events.sql
\i supabase/migrations/20270427000100_crocodial_lead_events.sql

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_LETEST%';
insert into crocodial_connections (name, credential_ref, enabled) values ('Lead events', 'CROCODIAL_TOKEN_LETEST', true) returning id as c \gset
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('wabastore'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled) values (:'c', test.dept('wabastore'), 'SALES', true);
-- the key the server would make, and its hash (the database never sees the key)
\set h1 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
\set h2 bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

\echo '   who may manage the link'
set role authenticated;
select test.login('tm_a');
select test.must_fail(format('select croc_webhook_set(%L, %L, %L)', :'c', :'h1', 'abcd'), 'a team member cannot create the link', 'FORBIDDEN');
select test.must_fail(format('select croc_webhook_status(%L)', :'c'), 'nor see it', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail(format('select croc_webhook_set(%L, %L, %L)', :'c', :'h1', 'abcd'), 'a Department Head who is not its CEO cannot create it', 'FORBIDDEN');
select test.must_fail(format('select croc_webhook_clear(%L)', :'c'), 'nor remove it', 'FORBIDDEN');
select test.login('sa');
select test.check((croc_webhook_status(:'c') ->> 'active')::boolean = false, 'the Managing Director sees it is off');
select test.must_fail(format('select croc_webhook_set(%L, %L, %L)', :'c', 'not-a-hash', 'abcd'), 'a value that is not a SHA-256 is refused', 'VALIDATION_ERROR');
select test.must_fail(format('select croc_webhook_set(%L, %L, %L)', :'c', :'h1', 'ab'), 'a wrong last-4 is refused', 'VALIDATION_ERROR');
select test.check((select (x ->> 'active')::boolean and x ->> 'last4' = 'abcd' and (x ->> 'receivedCount')::int = 0 and (x ->> 'syncable')::boolean
                     from (select croc_webhook_set(:'c', :'h1', 'abcd') as x) s), 'the Managing Director creates the link');
select test.must_fail('select count(*) from crocodial_webhooks', 'nobody signed in reads the table');
select test.must_fail(format('select croc_webhook_receive(%L)', :'h1'), 'a signed-in person cannot record an event');
select test.must_fail('select croc_webhook_take()', 'nor take one');
reset role;
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_WEBHOOK_SET' and entity_id = :'c'), 'creating the link is audited');
select test.check(not has_function_privilege('anon', 'public.croc_webhook_receive(text, text, bigint)', 'execute')
                  and not has_function_privilege('authenticated', 'public.croc_webhook_receive(text, text, bigint)', 'execute')
                  and has_function_privilege('service_role', 'public.croc_webhook_receive(text, text, bigint)', 'execute')
                  and not has_function_privilege('authenticated', 'public.croc_webhook_take(uuid)', 'execute'), 'only the server records and takes events');
select test.check((select token_hash from crocodial_webhooks where connection_id = :'c') = :'h1' and (select token_last4 from crocodial_webhooks where connection_id = :'c') = 'abcd',
  'the database holds the hash and the last 4 characters only');

\echo '   events'
select test.check((croc_webhook_receive(:'h2') ->> 'matched')::boolean = false, 'an unknown key records nothing');
select test.check((croc_webhook_receive('nonsense') ->> 'matched')::boolean = false, 'nor does a malformed one');
select test.check((select (x ->> 'matched')::boolean and (x ->> 'kick')::boolean and (x ->> 'connectionId')::uuid = :'c'
                     from (select croc_webhook_receive(:'h1', 'leads.update', 1201) as x) s), 'the first event starts a read at once');
select test.check((select received_count = 1 and last_event = 'leads.update' and last_lead_ext = 1201 and pending_since is not null
                     from crocodial_webhooks where connection_id = :'c'), 'it is recorded with its name and Crocodial''s lead id');
select test.check((croc_webhook_receive(:'h1', 'leads.update', 1202) ->> 'kick')::boolean = false, 'a second event within 20 seconds starts no second read');
select test.check(croc_webhook_take() = '[]'::jsonb, 'and the scheduled check leaves it to the read just started');
select test.check(croc_webhook_take(:'c') = to_jsonb(array[:'c'::uuid]), 'after that read, the same account is handed out again (an event arrived during it)');

-- a lead read is running (its lease)
insert into crocodial_sync_state (connection_id, resource, running_since, run_started_at, next_page, last_run_at)
values (:'c', 'leads', now(), now(), 1, now())
on conflict (connection_id, resource) do update set running_since = now(), run_started_at = now(), next_page = 1;
update crocodial_webhooks set last_kicked_at = now() - interval '1 minute' where connection_id = :'c';
select test.check((croc_webhook_receive(:'h1', 'leads.update', 1203) ->> 'kick')::boolean = false, 'no read starts while one is running');
select test.check(croc_webhook_take(:'c') = '[]'::jsonb and croc_webhook_take() = '[]'::jsonb, 'nor is one handed out');
-- that read completes; it started BEFORE the last event, so the event still waits
update crocodial_sync_state set running_since = null, next_page = null, run_started_at = now() - interval '5 seconds', last_ok_at = now()
 where connection_id = :'c' and resource = 'leads';
update crocodial_webhooks set pending_since = now() where connection_id = :'c';
select test.check(croc_webhook_take() = to_jsonb(array[:'c'::uuid]), 'an event that arrived during a read is read afterwards (the scheduled check finds it)');
-- a read that started after the latest event and completed covers it
update crocodial_sync_state set run_started_at = now() + interval '1 second', last_ok_at = now() + interval '2 seconds' where connection_id = :'c' and resource = 'leads';
select test.check(croc_webhook_take() = '[]'::jsonb, 'a read completed after the latest event covers it');
select test.check((select pending_since is null from crocodial_webhooks where connection_id = :'c'), 'and clears it');

\echo '   a switched-off connection'
update crocodial_sync_state set run_started_at = now() - interval '1 minute', last_ok_at = now() - interval '50 seconds' where connection_id = :'c' and resource = 'leads';
update crocodial_connections set enabled = false where id = :'c';
update crocodial_webhooks set last_kicked_at = null where connection_id = :'c';
select test.check((select (x ->> 'matched')::boolean and not (x ->> 'kick')::boolean from (select croc_webhook_receive(:'h1', 'leads.update', 1204) as x) s),
  'an event for a switched-off connection is recorded but starts no read');
select test.check(croc_webhook_take() = '[]'::jsonb, 'the scheduled check does not read it');
select test.check((select pending_since is not null from crocodial_webhooks where connection_id = :'c'), 'it stays waiting until the connection is on again');
update crocodial_connections set enabled = true where id = :'c';
select test.check(croc_webhook_take() = to_jsonb(array[:'c'::uuid]), 'and is read once it is');

\echo '   a new link, and turning it off'
set role authenticated;
select test.login('sa');
select test.check((select (x ->> 'receivedCount')::int = 0 and x ->> 'last4' = 'wxyz' from (select croc_webhook_set(:'c', :'h2', 'wxyz') as x) s), 'a new link replaces the old one');
reset role;
select test.check((croc_webhook_receive(:'h1') ->> 'matched')::boolean = false, 'the old URL stops working at once');
select test.check((croc_webhook_receive(:'h2') ->> 'matched')::boolean, 'the new one works');
set role authenticated;
select test.login('sa');
select test.check((croc_webhook_clear(:'c') ->> 'active')::boolean = false, 'turning it off removes the link');
reset role;
select test.check((croc_webhook_receive(:'h2') ->> 'matched')::boolean = false, 'and its URL stops working');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_WEBHOOK_REMOVED' and entity_id = :'c'), 'turning it off is audited');

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_LETEST%';
\echo '=== CROCODIAL LEAD EVENTS TESTS PASSED ==='

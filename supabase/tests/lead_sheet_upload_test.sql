-- =============================================================================
-- Upload Leads from Google Sheets (migration 20270616000100, docs/LEAD_SHEET_UPLOAD.md).
-- A Sales employee connects a sheet; its rows are saved AS them (service role call with the key's hash) by the Excel upload's own function:
-- new leads created, a repeated upload (same import key) creates nothing and returns the same lead, the same phone under a new key is a duplicate,
-- a fixed row is created, the existing owner rule decides who may be given a lead (a sheet's e-mail is a request, never permission), revoked /
-- replaced keys and suspended owners are refused, nobody but the service role can upload, and the tables are not readable.
-- Runs after lead_upload_test.sql (the Wabastore Sales staff of the earlier suites). Own mobile numbers 97212xxxxx.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
reset role;
\i supabase/migrations/20270616000100_lead_sheet_upload.sql
\i supabase/migrations/20270616000100_lead_sheet_upload.sql
\echo '--- upload leads from google sheets'

select test.create_auth_user('lsu_m1', 'lsu.m1@amuwa.com', '{"full_name":"Sheet Member One"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
select test.create_auth_user('lsu_m2', 'lsu.m2@amuwa.com', '{"full_name":"Sheet Member Two"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
delete from lead_sheet_connections where owner_id in (test.id('lsu_m1'), test.id('lsu_m2'), test.id('th_wab'), test.id('sup_plain'));

grant usage on schema test to service_role;
create or replace function test.lsu_svc() returns text language sql stable as $$ select name from public.crm_services where is_active order by sort_order limit 1 $$;
create or replace function test.lsu_count(p_phone text) returns bigint language sql stable security definer set search_path = '' as
  $$ select count(*) from public.customers where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = p_phone $$;
create or replace function test.lsu_owner(p_phone text) returns uuid language sql stable security definer set search_path = '' as
  $$ select owner_id from public.customers where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = p_phone order by created_at limit 1 $$;
create or replace function test.lsu_audit(p_action text) returns bigint language sql stable security definer set search_path = '' as
  $$ select count(*) from public.audit_logs where action = p_action $$;
-- a row as the API sends it after the Excel upload's own checks (prepared), plus the sheet's import key
create or replace function test.lsu_row(p_row int, p_key text, p_name text, p_phone text, p_extra jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('row', p_row, 'importKey', p_key, 'name', p_name, 'company', p_name || ' Co', 'phone', p_phone, 'leadSource', 'Referral',
    'services', jsonb_build_array(test.lsu_svc()), 'assignee', '', 'problem', null, 'raw', jsonb_build_object('name', p_name, 'phone', p_phone)) || p_extra
$$;
grant execute on function test.lsu_svc(), test.lsu_count(text), test.lsu_owner(text), test.lsu_audit(text), test.lsu_row(int, text, text, text, jsonb) to authenticated, service_role;
create temp table ls (k text primary key, v text);
grant all on ls to authenticated, service_role;
insert into ls values ('k1', repeat('a', 64)), ('k2', repeat('b', 64)), ('k3', repeat('c', 64)), ('k4', repeat('d', 64));

-- ---------------------------------------------------------------- who may connect
set role authenticated;
select test.login('sup_plain');
select test.must_fail($$select lead_sheet_connection_create((select v from ls where k = 'k3'), 'cccc')$$, 'a Support member cannot connect a lead sheet', 'Only Sales');
select test.must_fail($$select lead_sheet_connection_get()$$, 'nor read one', 'Only Sales');
select test.login('lsu_m1');
select test.must_fail($$select lead_sheet_connection_create('not-a-hash', 'xx')$$, 'a key that is not a SHA-256 hash is refused', 'could not be made');
select test.check((lead_sheet_connection_create((select v from ls where k = 'k1'), 'aaaa') ->> 'keyHint') = 'aaaa', 'a Sales member connects a sheet');
select test.check((lead_sheet_connection_get() ->> 'status') = 'ACTIVE' and (lead_sheet_connection_get() -> 'totals' ->> 'uploaded')::int = 0, 'and sees it, with nothing uploaded yet');
select test.check(test.lsu_audit('LEAD_SHEET_CONNECTED') >= 1, 'connecting is audited');
select test.must_fail($$select * from lead_sheet_connections$$, 'the connections table cannot be read directly', 'permission denied');
select test.must_fail($$select * from lead_sheet_rows$$, 'nor the row records', 'permission denied');
select test.must_fail($$select * from lead_sheet_runs$$, 'nor the runs', 'permission denied');
select test.must_fail($$select lead_sheet_apply((select v from ls where k = 'k1'), gen_random_uuid(), 'Leads', repeat('e', 64), '[]'::jsonb)$$, 'a signed-in user cannot upload through the sheet function (service role only)', 'permission denied');
select test.must_fail($$select lead_sheet_check((select v from ls where k = 'k1'))$$, 'nor check a key', 'permission denied');
select test.login('lsu_m2');
select test.check(lead_sheet_connection_get() is null, 'another employee does not see it');
select lead_sheet_connection_create((select v from ls where k = 'k2'), 'bbbb');
select test.login('th_wab');
select lead_sheet_connection_create((select v from ls where k = 'k4'), 'dddd');
reset role;

-- ---------------------------------------------------------------- one upload, every kind of row
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.check((lead_sheet_check((select v from ls where k = 'k1')) ->> 'connectedAs') = 'Sheet Member One', 'the key check says who it is connected as');
select test.must_fail($$select lead_sheet_check(repeat('f', 64))$$, 'an unknown key is refused', 'not valid');
select test.must_fail($$select lead_sheet_apply('short', gen_random_uuid(), 'Leads', repeat('e', 64), '[]'::jsonb)$$, 'a malformed key is refused', 'not valid');
select test.must_fail($$select lead_sheet_apply(repeat('f', 64), gen_random_uuid(), 'Leads', repeat('e', 64), jsonb_build_array(test.lsu_row(2, 'keyunknown01', 'Zed', '9721200001')))$$, 'an unknown key cannot upload', 'not valid');
select test.must_fail($$select lead_sheet_apply((select v from ls where k = 'k1'), gen_random_uuid(), 'Leads', repeat('e', 64), '[]'::jsonb)$$, 'no rows is refused', 'Send 1 to 100');
select test.must_fail($$select lead_sheet_apply((select v from ls where k = 'k1'), gen_random_uuid(), 'Leads', repeat('e', 64), (select jsonb_agg(test.lsu_row(g + 1, 'bulkkey' || lpad(g::text, 6, '0'), 'Bulk ' || g, '97212' || lpad(g::text, 5, '0'))) from generate_series(1, 101) g))$$,
  'more than 100 rows in one request is refused', 'Send 1 to 100');
create temp table r1 as select lead_sheet_apply((select v from ls where k = 'k1'), '00000000-0000-4000-8000-0000000000a1', 'Leads', repeat('e', 64), jsonb_build_array(
  test.lsu_row(2, 'keyaaaa00001', 'Asha', '9721200101'),
  test.lsu_row(3, 'keyaaaa00002', 'Twice', '9721200101'),
  test.lsu_row(4, 'keyaaaa00003', 'Bad Phone', '12345', jsonb_build_object('problem', 'Mobile Number: Enter a 10-digit mobile number.')),
  test.lsu_row(5, 'keyaaaa00004', 'Wants Other', '9721200105', jsonb_build_object('assignee', 'lsu.m2@amuwa.com')),
  test.lsu_row(6, 'keyaaaa00005', 'Elsewhere', '9721200106', jsonb_build_object('assignee', 'nobody@amuwa.com')))) as j;
reset role;
create or replace function test.lsu_out(p_row int) returns text language sql stable as $$ select x ->> 'outcome' from r1, jsonb_array_elements(r1.j -> 'results') x where (x ->> 'row')::int = p_row $$;
create or replace function test.lsu_msg(p_row int) returns text language sql stable as $$ select x ->> 'message' from r1, jsonb_array_elements(r1.j -> 'results') x where (x ->> 'row')::int = p_row $$;
grant select on r1 to authenticated, service_role;
grant execute on function test.lsu_out(int), test.lsu_msg(int) to authenticated, service_role;
select test.check(test.lsu_out(2) = 'CREATED' and test.lsu_count('9721200101') = 1 and test.lsu_owner('9721200101') = test.id('lsu_m1'), 'a new row becomes a lead owned by the person who connected the sheet');
select test.check(test.lsu_out(3) = 'DUPLICATE' and test.lsu_msg(3) ilike '%earlier in this file%', 'the same phone twice in the sheet: the second is a duplicate, not created');
select test.check(test.lsu_out(4) = 'INVALID' and test.lsu_msg(4) like 'Mobile Number%', 'a row with a problem is reported with the reason and not created');
select test.check(test.lsu_out(5) = 'INVALID' and test.lsu_msg(5) ilike '%cannot assign%' and test.lsu_count('9721200105') = 0, 'a member cannot give a lead to a colleague by writing their e-mail: the existing owner rule refuses it');
select test.check(test.lsu_out(6) = 'INVALID' and test.lsu_msg(6) ilike '%no active employee%' and test.lsu_count('9721200106') = 0, 'an unknown employee e-mail is refused, never given to somebody else');
select test.check((r1.j -> 'summary' ->> 'created')::int = 1 and (r1.j -> 'summary' ->> 'duplicates')::int = 1 and (r1.j -> 'summary' ->> 'failed')::int = 3, 'the summary counts created, duplicates and failed') from r1;
select test.check((select file_type from lead_upload_batches where uploaded_by = test.id('lsu_m1') order by created_at desc limit 1) = 'SHEET'
  and (select count(*) from customer_activities a join customers c on c.id = a.customer_id where c.phone like '%9721200101' and a.type = 'LEAD_UPLOADED') = 1,
  'the request is recorded as an upload batch of kind SHEET and the lead has its upload note');
select test.check((select lead_upload_batch_id is not null from customers where phone like '%9721200101'), 'the lead carries its Upload Batch ID');
select test.check((select count(*) from lead_sheet_rows r join lead_sheet_connections c on c.id = r.connection_id where c.owner_id = test.id('lsu_m1')) = 5, 'every row has its import record (the idempotency record)');

-- ---------------------------------------------------------------- repeating an upload creates nothing
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
create temp table r2 as select lead_sheet_apply((select v from ls where k = 'k1'), '00000000-0000-4000-8000-0000000000a2', 'Leads', repeat('f', 64), jsonb_build_array(
  test.lsu_row(2, 'keyaaaa00001', 'Asha', '9721200101'),
  test.lsu_row(4, 'keyaaaa00003', 'Bad Phone', '9721200104'),
  test.lsu_row(7, 'keyaaaa00009', 'Same Phone New Key', '9721200101'))) as j;
reset role;
create or replace function test.lsu_out2(p_row int) returns text language sql stable as $$ select x ->> 'outcome' from r2, jsonb_array_elements(r2.j -> 'results') x where (x ->> 'row')::int = p_row $$;
grant select on r2 to authenticated, service_role;
grant execute on function test.lsu_out2(int) to authenticated, service_role;
select test.check(test.lsu_out2(2) = 'ALREADY' and test.lsu_count('9721200101') = 1, 'the same import key again: ALREADY, nothing is created twice');
select test.check((select x ->> 'leadId' from r2, jsonb_array_elements(r2.j -> 'results') x where (x ->> 'row')::int = 2) = (select id::text from customers where phone like '%9721200101'), 'and the same CRM Lead ID comes back');
select test.check(test.lsu_out2(4) = 'CREATED' and test.lsu_count('9721200104') = 1, 'a row that was invalid before and is fixed (same key) is created');
select test.check(test.lsu_out2(7) = 'DUPLICATE' and test.lsu_count('9721200101') = 1, 'the same phone under a new import key is a duplicate of the existing lead');
select test.check((r2.j -> 'summary' ->> 'already')::int = 1 and (r2.j -> 'summary' ->> 'created')::int = 1, 'the summary counts the repeated row separately') from r2;

-- ---------------------------------------------------------------- a Team Lead may give leads to their own members (the existing rule)
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
create temp table r3 as select lead_sheet_apply((select v from ls where k = 'k4'), '00000000-0000-4000-8000-0000000000a3', 'Team', repeat('1', 64), jsonb_build_array(
  test.lsu_row(2, 'keybbbb00001', 'For Member', '9721200201', jsonb_build_object('assignee', 'lsu.m1@amuwa.com')))) as j;
reset role;
select test.check(test.lsu_owner('9721200201') = test.id('lsu_m1'), 'a Team Lead''s sheet can give a lead to their own team member (owner rule allows it)');

-- ---------------------------------------------------------------- totals and history
set role authenticated;
select test.login('lsu_m1');
select test.check((lead_sheet_connection_get() -> 'totals' ->> 'successful')::int = 2 and (lead_sheet_connection_get() -> 'totals' ->> 'duplicates')::int = 2
  and (lead_sheet_connection_get() -> 'totals' ->> 'failed')::int = 3, 'the totals add up across uploads (successful, duplicates, failed)');
select test.check(jsonb_array_length(lead_sheet_connection_get() -> 'history') = 2 and (lead_sheet_connection_get() ->> 'lastUploadAt') is not null, 'the history groups the requests by upload and has the last upload time');

-- ---------------------------------------------------------------- revoked, replaced and inactive
select test.check((lead_sheet_connection_create((select v from ls where k = 'k3'), 'cccc') ->> 'keyHint') = 'cccc', 'a new key replaces the old one');
reset role;
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.must_fail($$select lead_sheet_apply((select v from ls where k = 'k1'), gen_random_uuid(), 'Leads', repeat('e', 64), jsonb_build_array(test.lsu_row(2, 'keyold000001', 'Old Key', '9721200301')))$$, 'the replaced key stops working at once', 'not valid any more');
select test.check(test.lsu_count('9721200301') = 0, 'and nothing was created');
reset role;
set role authenticated;
select test.login('lsu_m1');
select test.check((lead_sheet_connection_revoke() ->> 'revoked')::boolean, 'disconnecting revokes the key');
select test.check(test.lsu_audit('LEAD_SHEET_DISCONNECTED') >= 1, 'and is audited');
reset role;
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.must_fail($$select lead_sheet_apply((select v from ls where k = 'k3'), gen_random_uuid(), 'Leads', repeat('e', 64), jsonb_build_array(test.lsu_row(2, 'keyrev000001', 'Revoked', '9721200302')))$$, 'a disconnected key cannot upload', 'not valid any more');
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('lsu_m2');
set role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.must_fail($$select lead_sheet_apply((select v from ls where k = 'k2'), gen_random_uuid(), 'Leads', repeat('e', 64), jsonb_build_array(test.lsu_row(2, 'keysus000001', 'Suspended', '9721200303')))$$, 'a suspended owner''s sheet cannot upload', 'can no longer sign in');
select test.check(test.lsu_count('9721200303') = 0, 'and nothing was created');
reset role;
update profiles set status = 'ACTIVE' where id = test.id('lsu_m2');
\echo '   ok'

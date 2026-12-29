-- =============================================================================
-- Upload Leads from Google Sheets with a personal connection (migration 20270709000200, docs/PERSONAL_LEAD_SHEET.md).
-- Synthetic departments only:
--   pls-a: Sales team (tl Team Lead; m1, m2 members), a second Sales team (tl2, m3), a Support team (sup); Sales Department Head dh
--   pls-b: Sales team (mb), a department nobody of pls-a may give leads to
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 160. Personal Google Sheet lead upload: who connects, acts as the owner of the key, owner rule, duplicates, retries, preview, history'
reset role;
-- a database that ran the older version (20270616000100_lead_sheet_upload.sql, staging only): the same table names with other columns, a row in
-- them, a history line of the type 'SHEET', and 'GOOGLE_SHEET' no longer allowed. The migration must run there and leave all of it alone.
begin;
do $$ declare f text; begin   -- what 20270709000100 left (back again after the rollback)
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.proname like 'lead\_sheet\_%' loop
    execute 'drop function ' || f;
  end loop;
end $$;
drop table if exists public.lead_sheet_rows, public.lead_sheet_connections;
create table public.lead_sheet_connections (id uuid primary key default gen_random_uuid(), owner_id uuid not null, key_hash text not null unique, key_hint text not null,
  status text not null default 'ACTIVE', created_at timestamptz not null default now(), last_upload_at timestamptz, upload_count integer not null default 0);
create table public.lead_sheet_rows (connection_id uuid not null references public.lead_sheet_connections (id) on delete cascade, import_key text not null, outcome text not null,
  customer_id uuid, batch_id uuid, updated_at timestamptz not null default now(), primary key (connection_id, import_key));
with c as (insert into public.lead_sheet_connections (owner_id, key_hash, key_hint) values (test.id('sa'), repeat('a', 64), 'olde') returning id)
insert into public.lead_sheet_rows (connection_id, import_key, outcome) select id, 'old-row-0001', 'CREATED' from c;
alter table lead_upload_batches drop constraint if exists lead_upload_batches_file_type_check;
alter table lead_upload_batches add constraint lead_upload_batches_file_type_check check (file_type in ('XLSX', 'CSV', 'SHEET')) not valid;
insert into lead_upload_batches (uploaded_by, client_request_id, file_name, file_type, content_hash, total_rows)
  values (test.id('sa'), gen_random_uuid(), 'Google Sheet: PLS old version', 'SHEET', repeat('b', 64), 1);
\i supabase/migrations/20270709000200_personal_sheet_own_names.sql
\i supabase/migrations/20270709000200_personal_sheet_own_names.sql
select test.check((select count(*) from public.lead_sheet_connections c join public.lead_sheet_rows r on r.connection_id = c.id where c.key_hint = 'olde' and r.import_key = 'old-row-0001') = 1
  and (select count(*) from information_schema.columns where table_schema = 'public' and table_name in ('lead_sheet_connections', 'lead_sheet_rows') and column_name in ('last_used_at', 'details')) = 0,
  'a database with the older sheet upload: the migration runs, and the older tables and their rows are untouched');
select test.check((select file_type = 'SHEET' from lead_upload_batches where file_name = 'Google Sheet: PLS old version')
  and (select pg_get_constraintdef(oid) like '%GOOGLE_SHEET%' and convalidated from pg_constraint where conname = 'lead_upload_batches_file_type_check'),
  'and Google Sheet uploads are allowed in the import history again, beside the older kind');
rollback;
\i supabase/migrations/20270709000200_personal_sheet_own_names.sql
\i supabase/migrations/20270709000200_personal_sheet_own_names.sql

delete from lead_upload_batches where department_id in (select id from departments where slug like 'pls-%');
delete from customers where department_id in (select id from departments where slug like 'pls-%');
delete from auth.users where email like 'pls.%@example.com';
delete from test.users where name like 'pls\_%';
delete from teams where department_id in (select id from departments where slug like 'pls-%');
delete from departments where slug like 'pls-%';
insert into departments (slug, name) values ('pls-a', 'PLS Alpha'), ('pls-b', 'PLS Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('pls-a', 'Sales One', 'SALES'), ('pls-a', 'Sales Two', 'SALES'), ('pls-a', 'Support', 'SUPPORT'), ('pls-b', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;

create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.plsman(p_name text, p_role text, p_dept text, p_team text default null) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'pls.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'PLS ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', case when p_team is null then 'SALES' end))) $$;
create or replace function test.plskey(p text) returns text language sql immutable as $$ select encode(sha256(convert_to('pls:' || p, 'UTF8')), 'hex') $$;
-- a row as the API sends it (Add Lead rules already applied)
create or replace function test.plsrow(p_row int, p_key text, p_phone text, p_more jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('row', p_row, 'importKey', p_key, 'name', 'Person ' || p_row, 'company', 'Shop ' || p_row, 'phone', p_phone, 'email', null, 'city', 'Surat',
    'leadSource', 'Referral', 'notes', null, 'services', '[]'::jsonb, 'assignee', '', 'department', '', 'teamLead', '', 'details', '{}'::jsonb, 'problem', null,
    'raw', jsonb_build_object('phone', p_phone)) || p_more $$;
create or replace function test.plsup(p_who text, p_upload text, p_rows jsonb, p_last boolean default true, p_dry boolean default false) returns jsonb language sql as $$
  select public.personal_sheet_apply(test.plskey(p_who), md5('pls' || p_upload)::uuid, 'Leads', p_rows, p_last, p_dry) $$;
create or replace function test.plsr(p_res jsonb, p_row int, p_field text) returns text language sql immutable as $$
  select x ->> p_field from jsonb_array_elements(p_res -> 'results') x where (x ->> 'row')::int = p_row $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.service(); select test.plsman('pls_dh', 'DEPARTMENT_HEAD', 'pls-a');
select test.service(); select test.plsman('pls_tl', 'TEAM_HEAD', 'pls-a', 'Sales One');
select test.service(); select test.plsman('pls_tl2', 'TEAM_HEAD', 'pls-a', 'Sales Two');
select test.service(); select test.plsman('pls_m1', 'TEAM_MEMBER', 'pls-a', 'Sales One');
select test.service(); select test.plsman('pls_m2', 'TEAM_MEMBER', 'pls-a', 'Sales One');
select test.service(); select test.plsman('pls_m3', 'TEAM_MEMBER', 'pls-a', 'Sales Two');
select test.service(); select test.plsman('pls_sup', 'TEAM_MEMBER', 'pls-a', 'Support');
select test.service(); select test.plsman('pls_mb', 'TEAM_MEMBER', 'pls-b', 'Sales');
create temp table px (k text primary key, j jsonb);
grant all on px to authenticated, service_role;

-- ---------------------------------------------------------------- connecting
set role authenticated;
select test.login('pls_sup');
select test.must_fail($$select personal_sheet_connection_create(test.plskey('sup'), 'ssss')$$, 'a Support employee cannot connect a lead sheet', 'FORBIDDEN');
select test.must_fail($$select personal_sheet_status()$$, 'nor see the page', 'FORBIDDEN');
select test.login('pls_m1');
select test.check(personal_sheet_status() -> 'connection' = 'null'::jsonb and personal_sheet_status() -> 'history' = '[]'::jsonb, 'a Sales member starts with no connection and no history');
select test.must_fail($$select personal_sheet_connection_create('not a hash', 'abcd')$$, 'only a hash is accepted, never a key', 'VALIDATION_ERROR');
select test.check(personal_sheet_connection_create(test.plskey('m1'), 'aaaa') -> 'connection' ->> 'keyHint' = 'aaaa', 'a Sales member connects a sheet');
select test.must_fail($$select * from personal_sheet_connections$$, 'the connections table cannot be read', 'permission denied');
select test.must_fail($$select * from personal_sheet_rows$$, 'nor the rows table', 'permission denied');
select test.must_fail($$select test.plsup('m1', 'x', jsonb_build_array(test.plsrow(2, 'keym1000002', '7331000002')))$$, 'a signed-in person cannot call the upload function: only the server can', 'permission denied');
select test.must_fail($$select personal_sheet_check(test.plskey('m1'))$$, 'nor the key check', 'permission denied');
select test.login('pls_tl'); select personal_sheet_connection_create(test.plskey('tl'), 'tttt');
select test.login('pls_dh'); select personal_sheet_connection_create(test.plskey('dh'), 'hhhh');
reset role;
select test.check((select count(*) from audit_logs where action = 'LEAD_SHEET_CONNECTED' and actor_id = test.id('pls_m1')) = 1, 'connecting is audited');

-- ---------------------------------------------------------------- the key
set role service_role; select test.service();
select test.check(personal_sheet_check(test.plskey('m1')) ->> 'connectedAs' = 'PLS m1', 'the key check says whose key it is');
select test.service();
select test.must_fail($$select personal_sheet_check(test.plskey('nobody'))$$, 'an unknown key is refused', 'not valid any more');
select test.must_fail($$select test.plsup('nobody', 'x', jsonb_build_array(test.plsrow(2, 'keyxx000002', '7331000002')))$$, 'and cannot upload', 'not valid any more');
select test.must_fail($$select test.plsup('m1', 'x', '[]'::jsonb)$$, 'no rows is refused', 'Send 1 to 200');
select test.must_fail($$select test.plsup('m1', 'x', (select jsonb_agg(test.plsrow(g, 'keybulk' || lpad(g::text, 5, '0'), '73310' || lpad(g::text, 5, '0'))) from generate_series(2, 202) g))$$, '201 rows are refused', 'Send 1 to 200');
select test.must_fail($$select test.plsup('m1', 'x', jsonb_build_array(test.plsrow(2, 'keym1000002', '7331000002'), test.plsrow(3, 'keym1000002', '7331000003')))$$, 'the same import key twice is refused', 'own row number and import key');

-- ---------------------------------------------------------------- the preview saves nothing
select test.service();
insert into px select 'dry', test.plsup('m1', 'dry', jsonb_build_array(test.plsrow(2, 'keym1000002', '7331000002'), test.plsrow(3, 'keym1000003', '7331000002'),
  test.plsrow(4, 'keym1000004', '12345', '{"problem":"Phone Number: Enter a 10-digit mobile number."}')), false, true);
reset role;
select test.check(test.plsr(j, 2, 'outcome') = 'READY' and test.plsr(j, 2, 'ownerName') = 'PLS m1' and test.plsr(j, 3, 'outcome') = 'DUPLICATE' and test.plsr(j, 4, 'outcome') = 'INVALID',
  'the preview says ready (and for whom), duplicate or invalid for each row') from px where k = 'dry';
select test.check((select count(*) from customers where department_id = test.dept('pls-a')) = 0 and (select count(*) from personal_sheet_rows where owner_id = test.id('pls_m1')) = 0
  and (select count(*) from lead_upload_batches where uploaded_by = test.id('pls_m1')) = 0, 'and saves nothing: no lead, no row, no import');

-- ---------------------------------------------------------------- one click in the sheet = two requests here
set role service_role; select test.service();
insert into px select 'a1', test.plsup('m1', 'a', jsonb_build_array(
  test.plsrow(2, 'keym1000002', '7331000002', '{"notes":"Website: www.shop.example","address":"1 Main Road","details":{"website":"www.shop.example","state":"Gujarat"}}'),
  test.plsrow(3, 'keym1000003', '7331000002'),
  test.plsrow(4, 'keym1000004', '12345', '{"problem":"Phone Number: Enter a 10-digit mobile number."}'),
  test.plsrow(5, 'keym1000005', '7331000005', '{"assignee":"pls.m2@example.com"}'),
  test.plsrow(6, 'keym1000006', '7331000006', '{"assignee":"pls.mb@example.com"}'),
  test.plsrow(7, 'keym1000007', '7331000007', '{"department":"PLS Beta"}'),
  test.plsrow(8, 'keym1000008', '7331000008', '{"department":"pls alpha sales","teamLead":"PLS.TL@example.com"}'),
  test.plsrow(9, 'keym1000009', '7331000009', '{"teamLead":"pls.tl2@example.com"}'),
  test.plsrow(10, 'keym1000010', '7331000010', '{"services":["No such service"]}')), false);
select test.service();
insert into px select 'a2', test.plsup('m1', 'a', jsonb_build_array(test.plsrow(11, 'keym1000011', '7331000011', '{"department":"Sales"}')), true);
reset role;
select test.check(test.plsr(j, 2, 'outcome') = 'CREATED' and test.plsr(j, 2, 'leadCode') like 'CUS-%' and test.plsr(j, 2, 'ownerName') = 'PLS m1', 'a good row becomes a lead; its CRM Lead ID (CUS-...) comes back') from px where k = 'a1';
select test.check((select count(*) from customers c where c.phone like '%7331000002' and c.owner_id = test.id('pls_m1') and c.created_by = test.id('pls_m1') and c.department_id = test.dept('pls-a')
    and c.team_id = test.team('pls-a', 'Sales One') and c.lifecycle_stage = 'LEAD' and c.lead_status = 'NEW' and c.address = '1 Main Road' and c.lead_upload_batch_id is not null) = 1,
  'the lead is the uploader''s: owner, creator, department, team, address and Upload Batch ID');
select test.check((select details ->> 'state' from personal_sheet_rows where owner_id = test.id('pls_m1') and import_key = 'keym1000002') = 'Gujarat', 'the values without a lead column are kept in their own fields too');
select test.check(not exists (select 1 from customer_services s join customers c on c.id = s.customer_id where c.phone like '%7331000002'), 'a row without a service is allowed and invents none');
select test.check(test.plsr(j, 3, 'outcome') = 'DUPLICATE' and test.plsr(j, 3, 'message') like '%earlier in this file%', 'the same phone twice: the second is a duplicate') from px where k = 'a1';
select test.check(test.plsr(j, 4, 'outcome') = 'INVALID' and test.plsr(j, 4, 'message') like 'Phone Number%', 'a wrong row says what to fix') from px where k = 'a1';
select test.check(test.plsr(j, 5, 'outcome') = 'INVALID' and test.plsr(j, 5, 'message') like '%cannot assign%', 'a member cannot give a lead to a colleague by typing an e-mail') from px where k = 'a1';
select test.check(test.plsr(j, 6, 'outcome') = 'INVALID' and test.plsr(j, 6, 'message') like '%no active employee of your department%', 'nor to somebody of another department') from px where k = 'a1';
select test.check(test.plsr(j, 7, 'outcome') = 'INVALID' and test.plsr(j, 7, 'message') like 'Department: this lead goes to PLS Alpha%', 'a Department that is not the owner''s is refused, never followed') from px where k = 'a1';
select test.check(test.plsr(j, 8, 'outcome') = 'CREATED', 'the right Department (any case, with "Sales") and Team Lead are accepted') from px where k = 'a1';
select test.check(test.plsr(j, 9, 'outcome') = 'INVALID' and test.plsr(j, 9, 'message') like 'Assigned Team Lead Email%', 'another team''s Team Lead is refused') from px where k = 'a1';
select test.check(test.plsr(j, 10, 'outcome') = 'INVALID' and test.plsr(j, 10, 'message') like 'Unknown service%', 'an unknown service is refused') from px where k = 'a1';
select test.check((select count(*) from customers where phone ~ '73310000(05|06|07|09|10)$') = 0, 'none of the refused rows became a lead');
select test.check((j -> 'summary') @> '{"created":2,"duplicates":1,"failed":6}', 'the summary counts them') from px where k = 'a1';
select test.check((select count(*) from lead_upload_batches b where b.uploaded_by = test.id('pls_m1')) = 1 and (select b.status = 'COMPLETED' and b.total_rows = 10 and b.created_count = 3 and b.duplicate_count = 1
    and b.invalid_count = 6 and b.failed_count = 0 and b.file_type = 'GOOGLE_SHEET' and b.source = 'GOOGLE_SHEETS' and b.integration_id is null from lead_upload_batches b where b.uploaded_by = test.id('pls_m1')),
  'both requests of one click are one line of the import history');
select test.check((select count(*) from notifications where recipient_id = test.id('pls_tl') and type = 'LEADS_UPLOADED') = 1, 'and the Team Lead gets one summary, not one per request or per lead');
select test.check((select count(*) from audit_logs where action = 'LEAD_UPLOAD_COMPLETED' and actor_id = test.id('pls_m1')) = 1, 'the upload is audited as the person''s own');

-- ---------------------------------------------------------------- retries, repeats, corrections, copies
set role service_role; select test.service();
insert into px select 'replay', test.plsup('m1', 'a', jsonb_build_array(test.plsrow(11, 'keym1000011', '7331000011'), test.plsrow(4, 'keym1000004', '12345')), true);
select test.service();
insert into px select 'again', test.plsup('m1', 'b', jsonb_build_array(
  test.plsrow(2, 'keym1000002', '7331000002'),
  test.plsrow(4, 'keym1000004', '7331000004'),
  test.plsrow(12, 'keym1000012', '7331000002'),
  test.plsrow(13, 'keym1000008', '7331000013')));
reset role;
select test.check(test.plsr(j, 11, 'outcome') = 'CREATED' and test.plsr(j, 11, 'leadCode') like 'CUS-%' and test.plsr(j, 4, 'outcome') = 'INVALID', 'a request sent again (its answer was lost) gets the first answer') from px where k = 'replay';
select test.check((select count(*) from customers where phone like '%7331000011') = 1, 'and creates nothing twice');
select test.check(test.plsr(j, 2, 'outcome') = 'ALREADY' and test.plsr(j, 2, 'leadCode') = (select customer_code from customers where phone like '%7331000002'), 'an uploaded row sent in a later upload: the same lead, nothing new') from px where k = 'again';
select test.check(test.plsr(j, 4, 'outcome') = 'CREATED', 'a corrected row is created') from px where k = 'again';
select test.check(test.plsr(j, 12, 'outcome') = 'DUPLICATE' and test.plsr(j, 12, 'message') like 'Already in the CRM%not changed%', 'the same phone in a new row is a duplicate') from px where k = 'again';
select test.check(test.plsr(j, 13, 'outcome') = 'CREATED' and (select count(*) from customers where phone like '%7331000013') = 1, 'a copy of an uploaded row with another phone is a new lead, not silently skipped') from px where k = 'again';

-- an upload cut short: closed, with its summary, by the next one
set role service_role; select test.service();
select test.plsup('m1', 'cut', jsonb_build_array(test.plsrow(20, 'keym1000020', '7331000020')), false);
reset role;
select test.check((select status from lead_upload_batches where uploaded_by = test.id('pls_m1') order by created_at desc, id limit 1) in ('PROCESSING', 'COMPLETED')
  and (select count(*) from lead_upload_batches where uploaded_by = test.id('pls_m1') and status = 'PROCESSING') = 1, 'an upload that never sent its last request stays open');
set role authenticated; select test.login('pls_m1');
select test.check((select count(*) from jsonb_array_elements(personal_sheet_status() -> 'history') h where h ->> 'status' = 'RUNNING') = 1, 'the page shows it as running');
reset role; set role service_role; select test.service();
select test.plsup('m1', 'next', jsonb_build_array(test.plsrow(21, 'keym1000021', '7331000021')));
reset role;
select test.check((select count(*) from lead_upload_batches where uploaded_by = test.id('pls_m1') and status = 'PROCESSING') = 0, 'the next upload closes it');

-- a lead deleted in the CRM is not added again by an old row
delete from customers where phone like '%7331000021';
set role service_role; select test.service();
insert into px select 'gone', test.plsup('m1', 'gone', jsonb_build_array(test.plsrow(21, 'keym1000021', '7331000021')));
reset role;
select test.check(test.plsr(j, 21, 'outcome') = 'ALREADY' and test.plsr(j, 21, 'message') like '%deleted%' and not exists (select 1 from customers where phone like '%7331000021'), 'a lead deleted in the CRM does not come back from the sheet') from px where k = 'gone';

-- ---------------------------------------------------------------- a Team Lead and a Department Head: the existing owner rule
set role service_role; select test.service();
insert into px select 'tl', test.plsup('tl', 'tl', jsonb_build_array(test.plsrow(2, 'keytl000002', '7331000102', '{"assignee":"pls.m1@example.com"}'),
  test.plsrow(3, 'keytl000003', '7331000103', '{"assignee":"pls.m3@example.com"}'), test.plsrow(4, 'keytl000004', '7331000104')));
select test.service();
insert into px select 'dh', test.plsup('dh', 'dh', jsonb_build_array(test.plsrow(2, 'keydh000002', '7331000202', '{"assignee":"pls.m3@example.com","teamLead":"pls.tl2@example.com"}'),
  test.plsrow(3, 'keydh000003', '7331000203', '{"assignee":"pls.sup@example.com"}'), test.plsrow(4, 'keydh000004', '7331000204'), test.plsrow(5, 'keydh000005', '7331000205', '{"assignee":"pls.mb@example.com"}')));
reset role;
select test.check(test.plsr(j, 2, 'ownerName') = 'PLS m1' and test.plsr(j, 3, 'outcome') = 'INVALID' and test.plsr(j, 4, 'ownerName') = 'PLS tl', 'a Team Lead gives leads to their own members only; an empty e-mail keeps the lead') from px where k = 'tl';
select test.check((select count(*) from notifications where recipient_id = test.id('pls_m1') and type = 'LEADS_UPLOADED') = 1, 'the member who was given a lead is told');
select test.check(test.plsr(j, 2, 'ownerName') = 'PLS m3' and test.plsr(j, 3, 'outcome') = 'INVALID' and test.plsr(j, 4, 'outcome') = 'CREATED' and test.plsr(j, 5, 'outcome') = 'INVALID',
  'a Department Head gives leads to any Sales team of the department, never to Support or another department') from px where k = 'dh';
select test.check((select detail -> 'assignment' ->> 'team_lead_id' from lead_upload_rows r join lead_upload_batches b on b.id = r.batch_id where b.uploaded_by = test.id('pls_dh') and r.row_number = 2) = test.id('pls_tl2')::text,
  'the import history keeps who got the lead and their Team Lead');

-- ---------------------------------------------------------------- the page
set role authenticated;
select test.login('pls_m1');
select test.check(personal_sheet_status() -> 'totals' @> '{"rows":15,"created":7,"duplicates":2,"failed":6}', 'the totals add up over the uploads');
select test.check(personal_sheet_status() ->> 'lastSuccessAt' is not null and personal_sheet_status() -> 'connection' ->> 'lastUsedAt' is not null and jsonb_array_length(personal_sheet_status() -> 'history') = 4, 'with the last successful upload and one line per upload');
select test.login('pls_m2');
select test.check(personal_sheet_status() -> 'totals' ->> 'rows' = '0', 'a colleague sees only their own uploads');

-- ---------------------------------------------------------------- replaced, revoked, suspended, moved out of Sales
select test.login('pls_m1');
select test.check(personal_sheet_connection_create(test.plskey('m1b'), 'bbbb') -> 'totals' ->> 'created' = '7', 'a new key keeps the history');
reset role; set role service_role; select test.service();
select test.must_fail($$select test.plsup('m1', 'old', jsonb_build_array(test.plsrow(30, 'keym1000030', '7331000030')))$$, 'the replaced key stops working at once', 'not valid any more');
insert into px select 'newkey', test.plsup('m1b', 'nk', jsonb_build_array(test.plsrow(2, 'keym1000002', '7331000002')));
reset role;
select test.check(test.plsr(j, 2, 'outcome') = 'ALREADY', 'with the new key an uploaded row is still known') from px where k = 'newkey';
update profiles set status = 'SUSPENDED' where id = test.id('pls_m1');
set role service_role; select test.service();
select test.must_fail($$select test.plsup('m1b', 'sus', jsonb_build_array(test.plsrow(31, 'keym1000031', '7331000031')))$$, 'the key of a suspended employee is refused', 'can no longer sign in');
reset role;
update profiles set status = 'ACTIVE' where id = test.id('pls_m1');
set role authenticated; select test.login('pls_m1');
select test.check((personal_sheet_connection_revoke() ->> 'revoked')::boolean and not (personal_sheet_connection_revoke() ->> 'revoked')::boolean, 'disconnecting works once');
reset role; set role service_role; select test.service();
select test.must_fail($$select test.plsup('m1b', 'rev', jsonb_build_array(test.plsrow(32, 'keym1000032', '7331000032')))$$, 'a disconnected key is refused', 'not valid any more');
reset role;
select test.check((select count(*) from customers where phone ~ '73310000(30|31|32)$') = 0, 'and none of these created a lead');
update teams set division = 'SUPPORT' where id = test.team('pls-a', 'Sales One');
set role service_role; select test.service();
select test.must_fail($$select test.plsup('tl', 'moved', jsonb_build_array(test.plsrow(33, 'keytl000033', '7331000133')))$$, 'a key whose owner no longer works in Sales is refused', 'can no longer upload leads');
reset role;
update teams set division = 'SALES' where id = test.team('pls-a', 'Sales One');
select set_config('request.jwt.claims', '', false), set_config('request.headers', '', false);
\echo '   ok'

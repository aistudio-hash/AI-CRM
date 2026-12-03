-- =============================================================================
-- Crocodial Admin accounts (migration 20270327000100). Runs after crocodial_wabastar_test.sql (uses its people: wb_head, wb_sup_head, wb_tc,
-- wb_ba). Proves: the renamed token settings are applied to the connections that name an old one, keeping their ids, mappings and data (and
-- twice is the same); a token that reads a different account is refused; an account with several branches needs the department link's branch
-- before the link is on or anyone is mapped; the Super Admin overview counts the account's branches, users, leads and calls and flags
-- overlaps; unmapped branches' data reaches no operational screen. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: Admin accounts'
reset role;
select set_config('request.jwt.claims', '', false);

delete from crocodial_connections where credential_ref in ('CROCODIAL_TOKEN_MPILLAR', 'CROCODIAL_TOKEN_DTALK', 'CROCODIAL_TOKEN_WABASTAR',
  'CROCODIAL_TOKEN_RESHMA', 'CROCODIAL_TOKEN_DIVYA', 'CROCODIAL_TOKEN_AARTI') or name like 'AA %';
delete from crocodial_connections where name like 'WB %';   -- the Wabastar suite's connections: their calls would be counted here
delete from crocodial_rollout where department_id = test.dept('wabastar');
create temp table aa (k text primary key, v text);
grant all on aa to authenticated;

\echo '   the renamed server settings are applied, and nothing else changes'
insert into crocodial_connections (name, credential_ref, enabled, timezone, health) values
  ('AA M Pillar', 'CROCODIAL_TOKEN_MPILLAR', true, 'Asia/Kolkata', 'NO_CREDENTIAL'),
  ('AA DTalk', 'CROCODIAL_TOKEN_DTALK', true, 'Asia/Kolkata', 'NO_CREDENTIAL'),
  ('AA Wabastar', 'CROCODIAL_TOKEN_WABASTAR', true, 'Asia/Kolkata', 'OK');
insert into aa select 'mp', id::text from crocodial_connections where name = 'AA M Pillar';
insert into aa select 'dt', id::text from crocodial_connections where name = 'AA DTalk';
insert into aa select 'wb', id::text from crocodial_connections where name = 'AA Wabastar';
select croc_store_directory((select v::uuid from aa where k = 'mp'), '[{"id":7001,"name":"MP user","isActive":true,"branchIds":[7100]}]'::jsonb, '[{"id":7100,"name":"MP branch","status":"active"}]'::jsonb);
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, assigned_to_ext, external_updated_at)
  values ((select v::uuid from aa where k = 'mp'), 1, 'MP lead', '+919860000001', 'New', 7001, now());
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, call_type, call_at, duration_seconds, connected)
  values ((select v::uuid from aa where k = 'mp'), 1, 7001, 'outgoing', now() - interval '1 hour', 30, true);
insert into crocodial_status_mappings (connection_id, external_status, ignored) values ((select v::uuid from aa where k = 'mp'), 'skipme', true);
create temp table aa_data as
  select (select count(*) from crocodial_ext_employees where connection_id = (select v::uuid from aa where k = 'mp')) emps,
         (select count(*) from crocodial_ext_leads where connection_id = (select v::uuid from aa where k = 'mp')) leads,
         (select count(*) from crocodial_ext_calls where connection_id = (select v::uuid from aa where k = 'mp')) calls,
         (select count(*) from crocodial_status_mappings where connection_id = (select v::uuid from aa where k = 'mp')) statuses;
grant select on aa_data to authenticated;
\i supabase/migrations/20270327000100_crocodial_admin_accounts.sql
\i supabase/migrations/20270327000100_crocodial_admin_accounts.sql
select test.check((select credential_ref from crocodial_connections where id = (select v::uuid from aa where k = 'mp')) = 'CROCODIAL_TOKEN_RESHMA'
   and (select credential_ref from crocodial_connections where id = (select v::uuid from aa where k = 'dt')) = 'CROCODIAL_TOKEN_DIVYA'
   and (select credential_ref from crocodial_connections where id = (select v::uuid from aa where k = 'wb')) = 'CROCODIAL_TOKEN_AARTI',
  'M Pillar, DTalk and Wabastar now name RESHMA, DIVYA and AARTI, on the same connection ids');
select test.check((select health from crocodial_connections where id = (select v::uuid from aa where k = 'mp')) = 'UNKNOWN',
  'the old "token missing" health is cleared: the next test or sync decides');
select test.check((select emps = (select count(*) from crocodial_ext_employees where connection_id = (select v::uuid from aa where k = 'mp'))
                      and leads = (select count(*) from crocodial_ext_leads where connection_id = (select v::uuid from aa where k = 'mp'))
                      and calls = (select count(*) from crocodial_ext_calls where connection_id = (select v::uuid from aa where k = 'mp'))
                      and statuses = (select count(*) from crocodial_status_mappings where connection_id = (select v::uuid from aa where k = 'mp')) from aa_data),
  'users, leads, calls and status mappings of the renamed connection are untouched');
select test.check((select count(*) = 3 from audit_logs where action = 'CROCODIAL_CONNECTION_CREDENTIAL_RENAMED' and entity_id in (select v::uuid from aa where k in ('mp', 'dt', 'wb'))),
  'each rename is audited, once (running it twice changes nothing more)');
-- the new name is taken: another connection that still names the old one is left alone
insert into crocodial_connections (name, credential_ref, enabled) values ('AA DTalk again', 'CROCODIAL_TOKEN_DTALK', false);
\i supabase/migrations/20270327000100_crocodial_admin_accounts.sql
select test.check((select credential_ref from crocodial_connections where name = 'AA DTalk again') = 'CROCODIAL_TOKEN_DTALK', 'a second connection is never moved onto a name already in use');
delete from crocodial_connections where name = 'AA DTalk again';

\echo '   a token that reads another account is refused'
select test.must_fail($$select croc_store_directory((select v::uuid from aa where k = 'mp'), '[{"id":7999,"name":"Stranger","isActive":true,"branchIds":[7900]}]'::jsonb, '[{"id":7900,"name":"Other","status":"active"}]'::jsonb)$$,
  'no user and no branch in common', 'different Crocodial account');
select test.check((select count(*) from crocodial_ext_employees where connection_id = (select v::uuid from aa where k = 'mp') and missing_since is null) = 1
   and not exists (select 1 from crocodial_ext_employees where external_id = 7999),
  'and nothing was stored or marked missing');
select croc_store_directory((select v::uuid from aa where k = 'mp'), '[{"id":7001,"name":"MP user renamed","isActive":true,"branchIds":[7100]},{"id":7002,"name":"New hire","isActive":true,"branchIds":[7100]}]'::jsonb,
  '[{"id":7100,"name":"MP branch","status":"active"}]'::jsonb);
select test.check((select count(*) = 2 from crocodial_ext_employees where connection_id = (select v::uuid from aa where k = 'mp') and missing_since is null), 'the same account with new users is accepted');
select croc_store_directory((select v::uuid from aa where k = 'dt'), '[{"id":7500,"name":"First read","isActive":true,"branchIds":[7600]}]'::jsonb, '[{"id":7600,"name":"First","status":"active"}]'::jsonb);
select test.check((select count(*) = 1 from crocodial_ext_employees where connection_id = (select v::uuid from aa where k = 'dt')), 'the first read of a connection is always accepted');

\echo '   an Admin account with several branches: the branch is chosen before a department is switched on or people are mapped'
-- the Admin account of "Aarti": three branches, five users (synthetic ids)
reset role;
select croc_store_directory((select v::uuid from aa where k = 'wb'),
  '[{"id":8201,"name":"AA caller","isActive":true,"branchIds":[8103]},{"id":8202,"name":"AA associate","isActive":true,"branchIds":[8103]},
    {"id":8203,"name":"AA waba store user","isActive":true,"branchIds":[8102]},{"id":8204,"name":"AA whatsbox user","isActive":true,"branchIds":[8101]},
    {"id":8205,"name":"AA two branches","isActive":true,"branchIds":[8101,8102]}]'::jsonb,
  '[{"id":8101,"name":"AA whatsbox","status":"active"},{"id":8102,"name":"AA Waba Store","status":"active"},{"id":8103,"name":"AA Wabastar","status":"active"}]'::jsonb);
update crocodial_connections set health = 'OK', last_success_at = now() where id = (select v::uuid from aa where k = 'wb');
set role authenticated;
select test.login('sa');
select croc_rollout_set(test.dept('wabastar'), 'SALES', true, 'Wabastar Sales');
insert into aa select 'link', croc_department_link_save((select v::uuid from aa where k = 'wb'), test.dept('wabastar'), 'SALES', false) ->> 'id';
select test.must_fail($$select croc_mapping_create((select v::uuid from aa where k = 'wb'), 8201, test.id('wb_tc'), test.dept('wabastar'))$$,
  'no mapping while the link serves no branch', '3 branches');
select test.must_fail($$select croc_department_link_save((select v::uuid from aa where k = 'wb'), test.dept('wabastar'), 'SALES', true)$$,
  'and the link cannot be switched on', '3 branches');
select croc_department_link_branch_set((select v::uuid from aa where k = 'link'), 8103);
select test.must_fail($$select croc_mapping_create((select v::uuid from aa where k = 'wb'), 8203, test.id('wb_tc'), test.dept('wabastar'))$$,
  'a user of another branch of the same account cannot be mapped', 'not in the Crocodial branch');
insert into aa select 'm1', croc_mapping_create((select v::uuid from aa where k = 'wb'), 8201, test.id('wb_tc'), test.dept('wabastar')) ->> 'id';
insert into aa select 'm2', croc_mapping_create((select v::uuid from aa where k = 'wb'), 8202, test.id('wb_ba'), test.dept('wabastar')) ->> 'id';
select croc_mapping_approve((select v::uuid from aa where k = k2)) from (values ('m1'), ('m2')) v(k2);
select croc_department_link_save((select v::uuid from aa where k = 'wb'), test.dept('wabastar'), 'SALES', true);
select test.must_fail($$select croc_department_link_branch_set((select v::uuid from aa where k = 'link'), null)$$, 'a switched-on link cannot go back to every branch', '3 branches');
select test.check((select (m ->> 'branchExternalId')::bigint = 8103 from jsonb_array_elements(croc_admin_overview() -> 'mappings') m where m ->> 'id' = (select v from aa where k = 'm1')),
  'a mapping records its branch');
reset role;
update crocodial_employee_mappings set effective_from = now() - interval '30 days' where connection_id = (select v::uuid from aa where k = 'wb');
-- a one-branch account keeps working with a link that names no branch (the M Pillar / DTalk shape)
select test.check(private.croc_branch_count((select v::uuid from aa where k = 'mp')) = 1 and private.croc_branch_count((select v::uuid from aa where k = 'wb')) = 3, 'branches are counted per account');

\echo '   the overview: branches, users, mapping, leads, calls, overlaps'
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, status, assigned_to_ext, external_updated_at)
select (select v::uuid from aa where k = 'wb'), x.id, 'AA lead ' || x.id, '+91986000' || x.id, 'Fresh', x.ow, now()
  from (values (11, 8201::bigint), (12, 8201::bigint), (13, 8203::bigint), (14, 9999::bigint)) x(id, ow);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, call_type, call_at, duration_seconds, connected)
select (select v::uuid from aa where k = 'wb'), x.id, x.by, 'outgoing', now() - interval '2 hours', 40, true
  from (values (1, 8201::bigint), (2, 8201::bigint), (3, 8201::bigint), (4, 8202::bigint), (5, 8203::bigint), (6, 8203::bigint),
               (7, 9999::bigint), (8, 9999::bigint), (9, 9999::bigint), (10, 9999::bigint)) x(id, by);
-- a second connection reading one of the same users (two tokens of one account)
insert into crocodial_connections (name, credential_ref, enabled) values ('AA Same account', 'CROCODIAL_TOKEN_AA_SAME', false);
select croc_store_directory((select id from crocodial_connections where name = 'AA Same account'), '[{"id":8201,"name":"AA caller","isActive":true,"branchIds":[8103]}]'::jsonb, '[{"id":8103,"name":"AA Wabastar","status":"active"}]'::jsonb);
set role authenticated;
select test.login('sa');
insert into aa select 'acct', (croc_account_overview((select v::uuid from aa where k = 'wb')) -> 'accounts' -> 0)::text;
reset role;
create temp table aa_o as select (v::jsonb) o from aa where k = 'acct';
grant select on aa_o to authenticated;
select test.check((select o -> 'counts' ->> 'branches' = '3' and o -> 'counts' ->> 'mappedBranches' = '1' and o -> 'counts' ->> 'unmappedBranches' = '2'
                      and o -> 'counts' ->> 'employees' = '5' and o -> 'counts' ->> 'mappedEmployees' = '2' and o -> 'counts' ->> 'unmappedEmployees' = '3' from aa_o),
  'branches, mapped and unmapped branches, users, mapped and unmapped users');
select test.check((select o -> 'counts' ->> 'leads' = '4' and o -> 'counts' ->> 'calls' = '10' and o -> 'counts' ->> 'unattributedLeads' = '1' and o -> 'counts' ->> 'unattributedCalls' = '4' from aa_o),
  'synchronised leads and calls, with those of users not in the list counted apart');
select test.check((select b ->> 'employees' = '2' and b ->> 'calls' = '4' and b ->> 'leads' = '2' and b -> 'link' ->> 'departmentName' is not null and (b -> 'link' ->> 'enabled')::boolean
                     from aa_o, jsonb_array_elements(o -> 'branches') b where (b ->> 'id')::bigint = 8103),
  'the mapped branch shows its users, calls, leads and CRM department');
select test.check((select b ->> 'employees' = '2' and b ->> 'calls' = '2' and b ->> 'leads' = '1' and b -> 'link' = 'null'::jsonb
                     from aa_o, jsonb_array_elements(o -> 'branches') b where (b ->> 'id')::bigint = 8102)
   and (select b ->> 'employees' = '2' and b ->> 'calls' = '0' and b -> 'link' = 'null'::jsonb from aa_o, jsonb_array_elements(o -> 'branches') b where (b ->> 'id')::bigint = 8101),
  'unmapped branches show their counts and no department; a user of two branches counts in each');
select test.check((select e ->> 'calls' = '3' and e ->> 'leads' = '2' and e ->> 'mappingStatus' = 'APPROVED' and e ->> 'mappedTo' is not null and e -> 'branchNames' = '["AA Wabastar"]'::jsonb
                     from aa_o, jsonb_array_elements(o -> 'employees') e where (e ->> 'id')::bigint = 8201)
   and (select e ->> 'mappingStatus' is null from aa_o, jsonb_array_elements(o -> 'employees') e where (e ->> 'id')::bigint = 8204),
  'a user shows branch, activity and the mapped CRM person; an unmapped user shows none');
select test.check((select jsonb_array_length(o -> 'overlaps') = 1 and o -> 'overlaps' -> 0 ->> 'name' = 'AA Same account' and o -> 'overlaps' -> 0 ->> 'sharedEmployees' = '1' from aa_o),
  'a second connection that reads the same user is reported as an overlap, not merged');
select test.check((select (o ->> 'managersAvailable')::boolean = false from aa_o), 'managers are reported as not available from the API fields read, never invented');
select test.check(not (select o::text from aa_o) ~* 'token|CROCODIAL_TOKEN', 'the overview carries no token and no token name');

\echo '   who may open it, and what unmapped branches reach'
set role authenticated;
select test.login('wb_head');
select test.must_fail($$select croc_account_overview()$$, 'a Department Head cannot open the account overview', 'FORBIDDEN');
select test.login('wb_tc');
select test.must_fail($$select croc_account_overview()$$, 'nor a Telecaller', 'FORBIDDEN');
select test.login('wb_sup_head');
select test.must_fail($$select croc_account_overview()$$, 'nor Wabastar Support', 'FORBIDDEN');
select test.login('wb_head');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 4, 'the Wabastar Sales head sees only the 4 calls of mapped users: the other branches'' and unattributed calls reach nobody');
select test.login('wb_tc');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 3, 'a mapped user sees only their own calls');
select test.login('wb_sup_head');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 0, 'Wabastar Support sees none');
select test.login('sa');
select test.check(jsonb_array_length(croc_account_overview() -> 'accounts') >= 3, 'the Managing Director sees every account');
reset role;
\echo '=== ALL CROCODIAL ADMIN ACCOUNT TESTS PASSED ==='

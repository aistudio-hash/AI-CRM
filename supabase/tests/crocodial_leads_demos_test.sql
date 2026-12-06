-- =============================================================================
-- Crocodial leads and the owner-login link with history (migrations 20270417000100..200). The "demos from Crocodial" part of the design was
-- left out: staging's Demo Ready hand-over (20270413000100) does that job.
-- docs/superpowers/specs/2026-12-01-crocodial-leads-demos-design.md. Runs after the other Crocodial tests (reuses cr_s1, cr_s2, cr_s3,
-- cr_tl1, cr_tl2, gb_h, sa). Each migration is run twice (safe to re-run).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial leads and owner link'
reset role;
\i supabase/migrations/20270417000100_crocodial_owner_link.sql
\i supabase/migrations/20270417000100_crocodial_owner_link.sql
\i supabase/migrations/20270417000200_crocodial_leads_v2.sql
\i supabase/migrations/20270417000200_crocodial_leads_v2.sql

-- people: two Telecallers (one under each Team Lead) and a Business Associate of M Pillar Sales
do $$
begin
  if not exists (select 1 from test.users where name = 'cd_tc') then
    perform test.create_auth_user('cd_tc', 'cd.tc@amuwa.com', '{"full_name":"CD Telecaller"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
    perform test.create_auth_user('cd_tc2', 'cd.tc2@amuwa.com', '{"full_name":"CD Telecaller Two"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
    perform test.create_auth_user('cd_ba', 'cd.ba@amuwa.com', '{"full_name":"CD Associate"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
  end if;
end $$;
update profiles set status = 'ACTIVE' where id in (test.id('cd_tc'), test.id('cd_tc2'), test.id('cd_ba'), test.id('cr_s2'));
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('cd_tc'), test.id('cd_tc2'));
-- long enough in the company to earn incentives (incentive_start_date)
update profiles set approved_at = now() - interval '400 days' where id in (test.id('cd_tc'), test.id('cd_tc2'), test.id('cd_ba'), test.id('cr_s2'));
delete from employee_personal_details where profile_id in (test.id('cd_tc'), test.id('cd_tc2'), test.id('cd_ba')) and joining_date > current_date - 300;
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('cd_ba');
update profiles set manager_id = test.id('cr_tl1') where id in (test.id('cd_tc'), test.id('cd_ba'));
update profiles set manager_id = test.id('cr_tl2') where id in (test.id('cd_tc2'), test.id('cr_s2'));

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_LDTEST%';
create temp table ld (k text primary key, id uuid);
grant all on ld to authenticated;
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('LD', 'CROCODIAL_TOKEN_LDTEST', true, 'Asia/Kolkata');
insert into ld select 'c1', id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_LDTEST';
update crocodial_rollout set allowed = true where department_id = test.dept('mpillar') and division = 'SALES';
insert into crocodial_department_links (connection_id, department_id, division, enabled) select id, test.dept('mpillar'), 'SALES', true from ld where k = 'c1';
-- 371 and 900 are in the employee list; 340 (the owner login) is not
insert into crocodial_ext_employees (connection_id, external_id, name, is_active) values
  ((select id from ld where k = 'c1'), 371, 'Someone Else', true), ((select id from ld where k = 'c1'), 900, 'Telecaller', true),
  ((select id from ld where k = 'c1'), 901, 'Telecaller Two', true);
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
values ((select id from ld where k = 'c1'), 371, 'Someone Else', test.id('cr_s2'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '30 days', now() - interval '30 days'),
       ((select id from ld where k = 'c1'), 900, 'Telecaller', test.id('cd_tc'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '30 days', now() - interval '30 days'),
       ((select id from ld where k = 'c1'), 901, 'Telecaller Two', test.id('cd_tc2'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '30 days', now() - interval '30 days');
insert into ld select 'm371', id from crocodial_employee_mappings where connection_id = (select id from ld where k = 'c1') and external_employee_id = 371;
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, company, email, status, assigned_to_ext, assigned_to_name, created_by_ext, called,
                                 import_batch_ext, products, deal_value, latest_remark, external_created_at, last_interaction_at) values
  ((select id from ld where k = 'c1'), 1, 'Asha Kulkarni', '+91 98000 10001', 'Asha Foods', 'asha@x.in', 'New', 340, 'Owner', 340, false, null, 'CRM, Website', 5000, null, now(), null),  -- now, not an hour ago: "Today" is India's day, and at 00:30 IST an hour ago is yesterday
  ((select id from ld where k = 'c1'), 2, 'Bharat Joshi', '+919800010002', 'Joshi Steel', null, 'Interested', 340, 'Owner', 340, true, 'B-17', 'CRM', 20000, 'Call back Monday', now() - interval '3 days', now() - interval '1 day'),
  ((select id from ld where k = 'c1'), 3, 'Chitra Nair', '+919800010003', null, null, 'Interested', 340, 'Owner', 340, true, 'B-17', 'Website', null, null, now() - interval '40 days', now() - interval '2 days'),
  ((select id from ld where k = 'c1'), 4, 'Someone Lead', '+919800010004', null, null, 'New', 371, 'Someone Else', 371, false, null, null, null, null, now() - interval '2 days', null),
  ((select id from ld where k = 'c1'), 5, 'Owner Direct', '+919800010005', null, null, 'New', null, null, 340, false, null, null, null, null, now() - interval '2 days', null),
  ((select id from ld where k = 'c1'), 10, 'Demo Client', '+919800010010', 'Demo Co', null, 'Demo Scheduled', 900, 'Telecaller', 900, true, null, 'CRM', null, 'Wants a demo on Friday', now() - interval '5 days', now() - interval '1 day'),
  ((select id from ld where k = 'c1'), 11, 'Second Demo', '+919800010011', 'Second Co', null, 'Demo Scheduled', 340, 'Owner', 340, true, null, null, null, 'Demo please', now() - interval '5 days', now() - interval '1 day');
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, call_type, call_at, duration_seconds, connected) values
  ((select id from ld where k = 'c1'), 1, 340, 2, 'outgoing', now() - interval '2 days', 60, true),
  ((select id from ld where k = 'c1'), 2, 340, 3, 'outgoing', now() - interval '3 days', 0, false),
  ((select id from ld where k = 'c1'), 3, 371, 4, 'outgoing', now() - interval '3 days', 30, true);
insert into crocodial_ext_people_seen (connection_id, external_id, name) values ((select id from ld where k = 'c1'), 340, 'Owner');

-- ---------------------------------------------------------------------------
-- 1. The owner login: found in records, added, the mapping moved with history
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('sa');
create temp table un as select croc_unlisted_users((select id from ld where k = 'c1')) as x;
select test.check((select exists (select 1 from jsonb_array_elements(x) e where (e ->> 'externalId')::bigint = 340 and e ->> 'name' = 'Owner'
                                   and (e -> 'counts' ->> 'calls')::int = 2 and (e -> 'counts' ->> 'leads')::int = 4 and not (e ->> 'added')::boolean) from un),
  'a Crocodial user found in records but not in the employee list is listed with its name and counts');
select test.check((select not exists (select 1 from jsonb_array_elements(x) e where (e ->> 'externalId')::bigint in (371, 900)) from un),
  'listed employees are not in that list');
select test.must_fail($$select croc_mapping_move((select id from ld where k = 'm371'), 340)$$, 'a user not in the list cannot be the target of a move', 'NOT_FOUND');
select test.must_fail($$select croc_unlisted_link((select id from ld where k = 'c1'), 371, null, test.dept('mpillar'))$$, 'a listed user is not added as unlisted', 'CONFLICT');
select test.must_fail($$select croc_unlisted_link((select id from ld where k = 'c1'), 777, null, test.dept('mpillar'))$$, 'a user that appears on no record cannot be added', 'NOT_FOUND');
select test.check((select (croc_unlisted_link((select id from ld where k = 'c1'), 340, null, test.dept('mpillar')) ->> 'added')::boolean),
  'the Super Admin adds the owner login to the list');
create temp table pv as select croc_mapping_move((select id from ld where k = 'm371'), 340) as x;
select test.check((select (x -> 'personBefore' ->> 'calls')::int = 1 and (x -> 'personAfter' ->> 'calls')::int = 2
                      and (x -> 'personAfter' ->> 'connectedCalls')::int = 1 and (x -> 'personAfter' ->> 'leads')::int = 4
                      and not (x ->> 'applied')::boolean from pv), 'the preview shows her counts before and after');
reset role;
select test.check((select status = 'APPROVED' from crocodial_employee_mappings where id = (select id from ld where k = 'm371')), 'the preview changes nothing');
set role authenticated;
select test.login('sa');
select test.must_fail($$select croc_mapping_move((select id from ld where k = 'm371'), 340, 'x', true)$$, 'a move needs a reason', 'VALIDATION_ERROR');
select test.check((select (croc_mapping_move((select id from ld where k = 'm371'), 340, 'User 371 is someone else; her login is the owner login', true) ->> 'applied')::boolean),
  'the move is applied');
reset role;
select test.check((select status = 'REVOKED' and ended_at = effective_from from crocodial_employee_mappings where id = (select id from ld where k = 'm371')),
  'the old mapping ends at its own start: it never covered her');
select test.check((select private.croc_person_at((select id from ld where k = 'c1'), 371, now() - interval '3 days') is null),
  '371''s calls in the period belong to nobody now');
select test.check((select private.croc_person_at((select id from ld where k = 'c1'), 340, now() - interval '3 days') = test.id('cr_s2')),
  'the owner login''s calls in the period are hers');
select test.check((select effective_from = (select effective_from from crocodial_employee_mappings where id = (select id from ld where k = 'm371'))
                     from crocodial_employee_mappings where connection_id = (select id from ld where k = 'c1') and external_employee_id = 340 and status = 'APPROVED'),
  'the new mapping starts where the old one started');
select test.check((select exists (select 1 from audit_logs where action = 'CROCODIAL_MAPPING_MOVED' and metadata ->> 'reason' like 'User 371%')), 'the move is audited with its reason');
update crocodial_ext_employees set missing_since = now() where connection_id = (select id from ld where k = 'c1') and external_id = 340;
select test.check((select missing_since is null from crocodial_ext_employees where connection_id = (select id from ld where k = 'c1') and external_id = 340),
  'the employee refresh never marks an unlisted user missing');
set role authenticated;
select test.login('cr_tl1');
select test.must_fail($$select croc_unlisted_users((select id from ld where k = 'c1'))$$, 'a Team Lead cannot list or link Crocodial users', 'FORBIDDEN');
select test.must_fail($$select croc_mapping_move((select id from ld where k = 'm371'), 340, 'because', true)$$, 'nor move a mapping', 'FORBIDDEN');

-- ---------------------------------------------------------------------------
-- 2. The leads page
-- ---------------------------------------------------------------------------
select test.login('cr_s2');
create temp table lv as select croc_leads_v2('{}') as x;
select test.check((select (x ->> 'enabled')::boolean and (x ->> 'total')::int = 4 from lv), 'Supriya now sees the owner login''s leads (not 371''s)');
select test.check((select x -> 'scopes' = '["MINE"]'::jsonb from lv), 'a member only has "Mine"');
select test.check((select x -> 'items' -> 0 ->> 'phone' = 'XXXXXX0001' and x -> 'items' -> 0 -> 'owner' ->> 'name' = 'CR Supriya' from lv),
  'masked phones, the CRM owner, newest activity first');
select test.check((select (croc_leads_v2('{"search":"joshi"}') ->> 'total')::int = 1 and (croc_leads_v2('{"search":"010-003"}') ->> 'total')::int = 1),
  'search by name or company, and by phone digits');
select test.check((select (croc_leads_v2('{"status":"interested"}') ->> 'total')::int = 2), 'status filter (any case)');
select test.check((select exists (select 1 from jsonb_array_elements(croc_leads_v2('{"status":"interested"}') -> 'statusCounts') s
                                   where s ->> 'status' = 'New' and (s ->> 'count')::int = 1)), 'status chips count over the other filters, not the status');
select test.check((select (croc_leads_v2('{"called":"NOT_CALLED"}') ->> 'total')::int = 1 and (croc_leads_v2('{"called":"CALLED"}') ->> 'total')::int = 3), 'called / not called');
select test.check((select (croc_leads_v2('{"source":"IMPORT"}') ->> 'total')::int = 2 and (croc_leads_v2('{"source":"DIRECT"}') ->> 'total')::int = 2
                      and (croc_leads_v2('{"importBatch":"B-17"}') ->> 'total')::int = 2), 'from an import / direct, and one batch');
select test.check((select (croc_leads_v2('{"product":"website"}') ->> 'total')::int = 2), 'product');
select test.check((select (croc_leads_v2('{"created":"TODAY"}') ->> 'total')::int = 1 and (croc_leads_v2('{"created":"30D"}') ->> 'total')::int = 3), 'creation date');
select test.check((select (croc_leads_v2(jsonb_build_object('created', 'CUSTOM', 'from', current_date - 45, 'to', current_date - 35)) ->> 'total')::int = 1), 'a custom date range');
select test.check((select croc_leads_v2('{"sort":"name","dir":"asc"}') -> 'items' -> 0 ->> 'name' = 'Asha Kulkarni'
                      and croc_leads_v2('{"sort":"dealValue","dir":"desc"}') -> 'items' -> 0 ->> 'name' = 'Bharat Joshi'
                      and croc_leads_v2('{"sort":"calls","dir":"desc"}') -> 'items' -> 0 ->> 'calls' = '1'), 'sorting');
select test.check((select x -> 'importBatches' = '["B-17"]'::jsonb and x -> 'products' ? 'Website' from lv), 'the batch and product lists for the filters');
select test.must_fail($$select croc_leads_v2('{"pageSize":30}')$$, 'page size must be 25, 50 or 100', 'VALIDATION_ERROR');
select test.must_fail($$select croc_leads_v2('{"scope":"TEAM"}')$$, 'a member cannot ask for a team', 'FORBIDDEN');
select test.must_fail($$select croc_leads_v2('{"sort":"evil"}')$$, 'an unknown sort is refused', 'VALIDATION_ERROR');
select test.must_fail($$select croc_leads_v2(jsonb_build_object('profile', test.id('cd_tc')))$$, 'a colleague''s leads are not shown', 'NOT_FOUND');
select test.login('cr_tl2');
select test.check((select (croc_leads_v2('{"scope":"TEAM"}') ->> 'total')::int = 4), 'her Team Lead sees her leads in "My team"');
select test.check((select (croc_leads_v2(jsonb_build_object('profile', test.id('cr_s2'))) ->> 'total')::int = 4), 'and one person''s');
select test.login('cr_tl1');
select test.check((select (croc_leads_v2('{"scope":"TEAM"}') ->> 'total')::int = 1), 'another Team Lead sees only their own people''s leads');
select test.login('gb_h');
select test.check((select (croc_leads_v2('{"scope":"DEPARTMENT"}') ->> 'total')::int = 5 and croc_leads_v2('{"scope":"DEPARTMENT"}') -> 'scopes' ? 'DEPARTMENT'),
  'the Department Head sees the department');
select test.check((select croc_leads_v2('{"scope":"DEPARTMENT"}') -> 'owners' @> jsonb_build_array(jsonb_build_object('id', test.id('cr_s2')), jsonb_build_object('id', test.id('cd_tc')))),
  'with the people to filter by');
reset role;
update crocodial_connections set lead_owner_fallback = true where id = (select id from ld where k = 'c1');
set role authenticated;
select test.login('cr_s2');
select test.check((select (croc_leads_v2('{}') ->> 'total')::int = 5
                      and exists (select 1 from jsonb_array_elements(croc_leads_v2('{}') -> 'items') i where (i ->> 'ownerFromCreator')::boolean)),
  'with the owner fallback on, a lead with no assignee is its creator''s');
reset role;
update crocodial_connections set lead_owner_fallback = false where id = (select id from ld where k = 'c1');
set role anon;
select test.must_fail($$select croc_leads_v2('{}')$$, 'anonymous callers cannot call it', 'permission denied');
reset role;

set role anon;
select test.must_fail($$select croc_leads_v2('{}')$$, 'anonymous callers cannot read the leads page', 'permission denied');
reset role;

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_LDTEST%';
\echo '=== CROCODIAL LEADS AND OWNER LINK TESTS PASSED ==='

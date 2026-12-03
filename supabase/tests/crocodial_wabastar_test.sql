-- =============================================================================
-- Crocodial for Wabastar Sales (configuration only: no migration). Wabastar has its OWN Crocodial account and token, so it is its own
-- connection next to M Pillar's and D Talk's. Wabastar's Sales and Support share ONE department row, so the division (SALES / SUPPORT)
-- is what keeps Support out. Proves: the new connection touches no existing connection, link or mapping; the link serves the Wabastar
-- branch only; Support can't be rolled out, linked or mapped; the branch head gets nothing from Crocodial; who sees whose figures; status
-- mappings, lead import and the calls list are per connection; the same external ids on two accounts never collide. Synthetic data.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: Wabastar Sales'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270307000100_crocodial_ceo_connections.sql
\i supabase/migrations/20270321000100_crocodial_branches.sql

-- Wabastar: two Sales teams and a Support team in the same department row; D Talk and M Pillar: one team each
insert into teams (department_id, name, division)
  select test.dept('wabastar'), n, dv::team_division from (values ('WB Sales One', 'SALES'), ('WB Sales Two', 'SALES'), ('WB Support', 'SUPPORT')) v(n, dv)
   where not exists (select 1 from teams t where t.department_id = test.dept('wabastar') and t.name = v.n);
insert into teams (department_id, name, division)
  select test.dept(s), n, 'SALES' from (values ('mpillar', 'WBX MP Sales'), ('dtalk', 'WBX DT Sales')) v(s, n)
   where not exists (select 1 from teams t where t.name = v.n);
create or replace function test.wb_team(p_name text) returns uuid language sql stable as $$ select id from public.teams where name = p_name $$;
create or replace function test.wb_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'WB ' || p_name), p_meta);
  end if;
end $$;
-- A department has one Sales head and (in the full suite) earlier suites already created Wabastar's heads: use them when they exist,
-- create them otherwise, so this file runs on its own and after every other suite.
insert into test.users (name, id)
select 'wb_head', p.id from profiles p
 where p.department_id = test.dept('wabastar') and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE'
   and exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and s.division = 'SALES')
   and not exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and (s.division is null or s.division <> 'SALES'))
   and not exists (select 1 from test.users u where u.name = 'wb_head')
 order by p.created_at limit 1;
insert into test.users (name, id)
select 'wb_sup_head', p.id from profiles p
 where p.department_id = test.dept('wabastar') and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE'
   and exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and s.division = 'SUPPORT')
   and not exists (select 1 from private.scopes_of(p.id) s where s.department_id = test.dept('wabastar') and (s.division is null or s.division <> 'SUPPORT'))
   and not exists (select 1 from test.users u where u.name = 'wb_sup_head')
 order by p.created_at limit 1;
select test.wb_user('wb_head', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('wabastar'), 'provisioned_head_division', 'SALES'));
select test.wb_user('wb_sup_head', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('wabastar'), 'provisioned_head_division', 'SUPPORT'));
select test.wb_user('wb_tl', jsonb_build_object('provisioned_by', test.id('wb_head'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.wb_team('WB Sales One')));
select test.wb_user('wb_tl2', jsonb_build_object('provisioned_by', test.id('wb_head'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.wb_team('WB Sales Two')));
-- Krishnaveni is the Crocodial branch head; in the CRM she is an ordinary team member
select test.wb_user('wb_krish', jsonb_build_object('provisioned_by', test.id('wb_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.wb_team('WB Sales One')));
select test.wb_user('wb_tc', jsonb_build_object('provisioned_by', test.id('wb_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.wb_team('WB Sales One')));
select test.wb_user('wb_ba', jsonb_build_object('provisioned_by', test.id('wb_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.wb_team('WB Sales Two')));
select test.wb_user('wb_sup_tm', jsonb_build_object('provisioned_by', test.id('wb_sup_head'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.wb_team('WB Support')));
select test.wb_user('wb_mp_tm', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.wb_team('WBX MP Sales')));
select test.wb_user('wb_dt_tm', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.wb_team('WBX DT Sales')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'wb\_%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('wb_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('wb_ba');

-- a clean slate
delete from crocodial_connections where name like 'WB %' or name like 'AA %';   -- (AA: the Admin accounts suite's, whose calls would be counted)
delete from customers where phone like '+9198800000%';
delete from crocodial_rollout where department_id = test.dept('wabastar');
delete from crocodial_refresh_requests where requested_by in (select id from test.users where name like 'wb\_%');   -- a request repeated within 30 s returns the earlier one
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('mpillar'), 'SALES', true), (test.dept('dtalk'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
create temp table wb (k text primary key, v text);
grant all on wb to authenticated;

\echo '   M Pillar and D Talk each have their own account and token; Wabastar is added beside them'
set role authenticated;
select test.login('sa');
insert into wb select 'mp', croc_connection_save('{"name":"WB M Pillar account","credentialRef":"CROCODIAL_TOKEN_WBTEST_MP","enabled":true}'::jsonb) ->> 'id';
insert into wb select 'dt', croc_connection_save('{"name":"WB DTalk account","credentialRef":"CROCODIAL_TOKEN_WBTEST_DT","enabled":true}'::jsonb) ->> 'id';
reset role;
select croc_store_directory((select v::uuid from wb where k = 'mp'), '[{"id":9001,"name":"MP user","isActive":true,"branchIds":[121]}]'::jsonb, '[{"id":121,"name":"M pillar corporation","status":"active"}]'::jsonb);
select croc_store_directory((select v::uuid from wb where k = 'dt'), '[{"id":9001,"name":"DT user","isActive":true,"branchIds":[300]}]'::jsonb, '[{"id":300,"name":"DTalk","status":"active"}]'::jsonb);
set role authenticated;
select test.login('sa');
insert into wb select 'mp_link', croc_department_link_save((select v::uuid from wb where k = 'mp'), test.dept('mpillar'), 'SALES', true) ->> 'id';
insert into wb select 'dt_link', croc_department_link_save((select v::uuid from wb where k = 'dt'), test.dept('dtalk'), 'SALES', true) ->> 'id';
select croc_department_link_branch_set((select v::uuid from wb where k = 'mp_link'), 121);
select croc_department_link_branch_set((select v::uuid from wb where k = 'dt_link'), 300);
insert into wb select 'mp_map', croc_mapping_create((select v::uuid from wb where k = 'mp'), 9001, test.id('wb_mp_tm'), test.dept('mpillar')) ->> 'id';
insert into wb select 'dt_map', croc_mapping_create((select v::uuid from wb where k = 'dt'), 9001, test.id('wb_dt_tm'), test.dept('dtalk')) ->> 'id';
select croc_mapping_approve((select v::uuid from wb where k = k2)) from (values ('mp_map'), ('dt_map')) v(k2);
reset role;
-- the existing connections as they are now (rows, links, mappings), to compare after Wabastar is added
create temp table wb_before as
  select md5(coalesce((select jsonb_agg(to_jsonb(c) - 'updated_at' order by c.id)::text from crocodial_connections c where c.id in (select v::uuid from wb where k in ('mp', 'dt'))), '')
          || coalesce((select jsonb_agg(to_jsonb(l) - 'updated_at' order by l.id)::text from crocodial_department_links l where l.connection_id in (select v::uuid from wb where k in ('mp', 'dt'))), '')
          || coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from crocodial_employee_mappings m where m.connection_id in (select v::uuid from wb where k in ('mp', 'dt'))), '')) h;
grant select on wb_before to authenticated;

\echo '   Wabastar: its own connection, token name and branch'
set role authenticated;
select test.login('sa');
insert into wb select 'wb', croc_connection_save('{"name":"WB Wabastar account","credentialRef":"CROCODIAL_TOKEN_WBTEST_WABASTAR","enabled":true}'::jsonb) ->> 'id';
select test.check((select v from wb where k = 'wb') not in (select v from wb where k in ('mp', 'dt')), 'Wabastar is a new connection, not M Pillar''s or D Talk''s');
select test.must_fail($$select croc_connection_save('{"name":"WB Wabastar again","credentialRef":"CROCODIAL_TOKEN_WBTEST_WABASTAR","enabled":true}'::jsonb)$$,
  'the same token name cannot be used by a second connection', 'already|unique|duplicate|CONFLICT');
reset role;
-- Wabastar's account: branch 700 (Wabastar), whose branch head is Krishnaveni. A user id equal to another account's (9001) is a different person.
select croc_store_directory((select v::uuid from wb where k = 'wb'),
  '[{"id":9001,"name":"KRISHNAVENI YERRAMREDDY","isActive":true,"branchIds":[700]},{"id":9002,"name":"WB caller","isActive":true,"branchIds":[700]},
    {"id":9003,"name":"WB associate","isActive":true,"branchIds":[700]},{"id":9004,"name":"WB support user","isActive":true,"branchIds":[700]},
    {"id":9900,"name":"Other branch user","isActive":true,"branchIds":[701]}]'::jsonb,
  '[{"id":700,"name":"Wabastar","status":"active"},{"id":701,"name":"Wabastar Other","status":"active"}]'::jsonb);
set role authenticated;
select test.login('sa');
-- Wabastar is not allowed in the rollout until the Managing Director allows it (as on the live system)
select test.must_fail($$select croc_department_link_save((select v::uuid from wb where k = 'wb'), test.dept('wabastar'), 'SALES', true)$$, 'Wabastar cannot be linked before the rollout allows it', 'not rolled out');
select croc_rollout_set(test.dept('wabastar'), 'SALES', true, 'Wabastar Sales');
insert into wb select 'wb_link', croc_department_link_save((select v::uuid from wb where k = 'wb'), test.dept('wabastar'), 'SALES', true) ->> 'id';
select test.check((croc_department_link_branch_set((select v::uuid from wb where k = 'wb_link'), 700) ->> 'branchExternalId')::bigint = 700, 'the Wabastar Sales link serves the Wabastar branch by its id');
select test.must_fail($$select croc_department_link_branch_set((select v::uuid from wb where k = 'wb_link'), 121)$$, 'a branch of another account cannot be chosen', 'not in this Crocodial account');
reset role;
select test.check((select h from wb_before) = md5(coalesce((select jsonb_agg(to_jsonb(c) - 'updated_at' order by c.id)::text from crocodial_connections c where c.id in (select v::uuid from wb where k in ('mp', 'dt'))), '')
          || coalesce((select jsonb_agg(to_jsonb(l) - 'updated_at' order by l.id)::text from crocodial_department_links l where l.connection_id in (select v::uuid from wb where k in ('mp', 'dt'))), '')
          || coalesce((select jsonb_agg(to_jsonb(m) order by m.id)::text from crocodial_employee_mappings m where m.connection_id in (select v::uuid from wb where k in ('mp', 'dt'))), '')),
  'adding Wabastar changed nothing of the M Pillar or D Talk connections, links or mappings');

\echo '   Support stays out (Wabastar''s Support is the same department row)'
-- (20270330000100: Support can be configured, but only when the Super Admin allows it: nothing is allowed by default)
select test.check(not exists (select 1 from crocodial_rollout where department_id = test.dept('wabastar') and division = 'SUPPORT' and allowed), 'Crocodial is not rolled out to Wabastar Support unless the Super Admin allows it');
set role authenticated;
select test.login('sa');
select test.must_fail($$select croc_department_link_save((select v::uuid from wb where k = 'wb'), test.dept('wabastar'), 'SUPPORT', true)$$, 'nor Wabastar Support linked to a connection', 'rolled out|check|Sales only');

\echo '   people: by Crocodial user id and a person''s confirmation, never by name; only the Wabastar branch'
select test.must_fail($$select croc_mapping_create((select v::uuid from wb where k = 'wb'), 9900, test.id('wb_tc'), test.dept('wabastar'))$$, 'a user of another branch cannot be mapped', 'not in the Crocodial branch');
select test.must_fail($$select croc_mapping_create((select v::uuid from wb where k = 'wb'), 9004, test.id('wb_sup_tm'), test.dept('wabastar'))$$, 'a Wabastar Support member cannot be mapped', 'not an active member of this department''s Sales');
select test.must_fail($$select croc_mapping_create((select v::uuid from wb where k = 'wb'), 9004, test.id('wb_sup_head'), test.dept('wabastar'))$$, 'nor the Wabastar Support head', 'not an active member of this department''s Sales');
insert into wb select 'm_krish', croc_mapping_create((select v::uuid from wb where k = 'wb'), 9001, test.id('wb_krish'), test.dept('wabastar')) ->> 'id';
insert into wb select 'm_tc', croc_mapping_create((select v::uuid from wb where k = 'wb'), 9002, test.id('wb_tc'), test.dept('wabastar')) ->> 'id';
insert into wb select 'm_ba', croc_mapping_create((select v::uuid from wb where k = 'wb'), 9003, test.id('wb_ba'), test.dept('wabastar')) ->> 'id';
select test.check((select (m ->> 'branchExternalId')::bigint = 700 and m ->> 'branchName' = 'Wabastar' and m ->> 'division' = 'SALES' and m ->> 'status' = 'PENDING'
                          and m ->> 'externalName' = 'KRISHNAVENI YERRAMREDDY' and m -> 'roleSnapshot' ->> 'role' = 'TEAM_MEMBER' and m ? 'lastSyncAt'
                     from jsonb_array_elements(croc_admin_overview() -> 'mappings') m where m ->> 'id' = (select v from wb where k = 'm_krish')),
  'a mapping holds the CRM person, Crocodial user, branch, department, division, role, status and last sync');
select test.must_fail($$select croc_mapping_create((select v::uuid from wb where k = 'wb'), 9001, test.id('wb_ba'), test.dept('wabastar'))$$, 'one Crocodial user maps to one person', 'already has a mapping');
select test.must_fail($$select croc_mapping_create((select v::uuid from wb where k = 'wb'), 9004, test.id('wb_tc'), test.dept('wabastar'))$$, 'and one person to one Crocodial user', 'already has a mapping');
select croc_mapping_approve((select v::uuid from wb where k = k2)) from (values ('m_krish'), ('m_tc'), ('m_ba')) v(k2);
reset role;
-- an earlier start, so the calls below fall inside every mapping
update crocodial_employee_mappings set effective_from = now() - interval '30 days' where connection_id in (select v::uuid from wb where k in ('wb', 'dt'));
select test.check(exists (select 1 from crocodial_employee_mappings where connection_id = (select v::uuid from wb where k = 'mp') and external_employee_id = 9001 and profile_id = test.id('wb_mp_tm'))
   and exists (select 1 from crocodial_employee_mappings where connection_id = (select v::uuid from wb where k = 'dt') and external_employee_id = 9001 and profile_id = test.id('wb_dt_tm')),
  'Crocodial user 9001 of the other accounts stays mapped to their own people: ids are per account');
select test.check(exists (select 1 from audit_logs where action = 'CROCODIAL_DEPARTMENT_LINK_BRANCH_SET' and entity_id = (select v::uuid from wb where k = 'wb_link'))
   and exists (select 1 from audit_logs where action = 'CROCODIAL_MAPPING_APPROVED' and entity_id = (select v::uuid from wb where k = 'm_krish')),
  'the branch choice and the mapping approval are audited');

\echo '   who sees whose Wabastar Sales figures'
create or replace function test.wb_sees(p_viewer text, p_person text) returns boolean language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', test.id(p_viewer), 'role', 'authenticated')::text, false);
  return private.croc_can_view(test.id(p_person), test.dept('wabastar'), 'SALES');
end $$;
select test.check(test.wb_sees('wb_head', 'wb_tc') and test.wb_sees('wb_head', 'wb_ba') and test.wb_sees('wb_head', 'wb_krish'), 'the Wabastar Sales head sees every connected Wabastar Sales person');
select test.check(not test.wb_sees('wb_sup_head', 'wb_tc') and not test.wb_sees('wb_sup_head', 'wb_ba') and not test.wb_sees('wb_sup_tm', 'wb_tc'),
  'Wabastar Support (head or member) sees nobody of Wabastar Sales, though they share the department row');
select test.check(test.wb_sees('wb_tl', 'wb_tc') and not test.wb_sees('wb_tl', 'wb_ba') and not test.wb_sees('wb_tl2', 'wb_tc'), 'a Team Lead sees their own team, not another Team Lead''s');
select test.check(test.wb_sees('wb_tc', 'wb_tc') and not test.wb_sees('wb_tc', 'wb_ba') and not test.wb_sees('wb_ba', 'wb_tc') and not test.wb_sees('wb_ba', 'wb_krish'),
  'a Telecaller and a Business Associate see only themselves');
select test.check(not test.wb_sees('wb_krish', 'wb_tc') and (select role::text from profiles where id = test.id('wb_krish')) = 'TEAM_MEMBER',
  'the Crocodial branch head (Krishnaveni) gets nothing more: her CRM role decides');
select test.check(not test.wb_sees('wb_mp_tm', 'wb_tc') and not test.wb_sees('wb_dt_tm', 'wb_tc'), 'M Pillar and D Talk people see nobody of Wabastar');
select test.check(test.wb_sees('sa', 'wb_tc'), 'the Managing Director sees Wabastar Sales');
set role authenticated;
select test.login('wb_sup_head');
select test.must_fail($$select croc_activity(test.id('wb_tc'))$$, 'Wabastar Support asking for a Wabastar Sales person''s activity gets nothing', 'NOT_FOUND|FORBIDDEN');
select test.login('wb_tl');
select test.must_fail($$select croc_activity(test.id('wb_ba'))$$, 'nor a Team Lead for another team''s person', 'NOT_FOUND|FORBIDDEN');
select test.login('wb_head');
select test.must_fail($$select croc_connection_save('{"name":"WB sneaky","credentialRef":"CROCODIAL_TOKEN_WBTEST_X","enabled":true}'::jsonb)$$, 'a Department Head does not configure the integration', 'FORBIDDEN');
reset role;

\echo '   status mappings are per connection: Wabastar''s do not touch M Pillar''s or D Talk''s'
create temp table wb_tag as
  select (select id from lead_tags where label = 'Interested' and scope = 'COMPANY' and created_by is null limit 1) interested,
         (select id from lead_tags where label = 'Demo done' and scope = 'COMPANY' and created_by is null limit 1) demo,
         (select id from lead_tags where label = 'New' and scope = 'COMPANY' and created_by is null limit 1) fresh;
grant select on wb_tag to authenticated;
set role authenticated;
select test.login('sa');
select croc_status_mapping_tag_set((select v::uuid from wb where k = 'mp'), 'Hot', (select interested from wb_tag), false);
select croc_status_mapping_tag_set((select v::uuid from wb where k = 'dt'), 'Hot', (select fresh from wb_tag), false);
select croc_status_mapping_tag_set((select v::uuid from wb where k = 'wb'), 'Hot', (select demo from wb_tag), false);
select croc_status_mapping_tag_set((select v::uuid from wb where k = 'wb'), 'Skip', null, true);
reset role;
select test.check((select tag_id from crocodial_status_mappings where connection_id = (select v::uuid from wb where k = 'mp') and external_status = 'hot') = (select interested from wb_tag)
   and (select tag_id from crocodial_status_mappings where connection_id = (select v::uuid from wb where k = 'dt') and external_status = 'hot') = (select fresh from wb_tag)
   and (select tag_id from crocodial_status_mappings where connection_id = (select v::uuid from wb where k = 'wb') and external_status = 'hot') = (select demo from wb_tag),
  'the same Crocodial status maps to a different CRM tag on each account, none overwritten');
select test.check((select ignored from crocodial_status_mappings where connection_id = (select v::uuid from wb where k = 'wb') and external_status = 'skip')
   and not exists (select 1 from crocodial_status_mappings where connection_id in (select v::uuid from wb where k in ('mp', 'dt')) and external_status = 'skip'),
  'a status ignored on Wabastar is not ignored on the others');

\echo '   leads: imported per connection, the same external id on two accounts, no duplicates, no client created'
-- Crocodial lead 5001 exists on Wabastar's account AND on D Talk's account (different people, different phones)
insert into customers (owner_id, name, phone, lifecycle_stage, lead_source) values
  (test.id('wb_sup_tm'), 'Wabastar Support Client', '+919880000009', 'CUSTOMER', 'Website');
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, company, status, assigned_to_ext, created_by_ext, external_updated_at)
select c, 5001, nm, ph, 'Co', 'Hot', ow, 1, now() - interval '1 hour'
  from (values ((select v::uuid from wb where k = 'wb'), 'WB Lead One', '+919880000001', 9003::bigint),
               ((select v::uuid from wb where k = 'dt'), 'DT Lead One', '+919880000002', 9001::bigint)) x(c, nm, ph, ow);
insert into crocodial_ext_leads (connection_id, external_id, name, phone_number, company, status, assigned_to_ext, created_by_ext, external_updated_at)
select (select v::uuid from wb where k = 'wb'), x.id, x.nm, x.ph, 'Co', x.st, x.ow, 1, now() - interval '1 hour'
  from (values (5002, 'WB Matches Support Client', '+919880000009', 'Hot', 9003::bigint), (5003, 'WB Unmapped Owner', '+919880000003', 'Hot', 9999::bigint),
               (5004, 'WB Unknown Status', '+919880000004', 'Brand new status', 9003::bigint), (5005, 'WB Ignored Status', '+919880000005', 'Skip', 9003::bigint)) x(id, nm, ph, st, ow);
create temp table wb_cust as select count(*) n from customers;
select croc_lead_import_set((select v::uuid from wb where k = 'wb'), test.dept('wabastar'), 'IMPORT');
select croc_reconcile((select v::uuid from wb where k = 'wb'), 200);
select croc_reconcile((select v::uuid from wb where k = 'wb'), 200);
select test.check((select count(*) from crocodial_crm_lead_links where connection_id = (select v::uuid from wb where k = 'wb')) = 5, 'every Wabastar lead has exactly one link, however often it runs');
select test.check((select c.name = 'WB Lead One' and c.owner_id = test.id('wb_ba') and c.department_id = test.dept('wabastar') and c.lifecycle_stage = 'LEAD' and c.lead_source = 'Crocodial' and c.lead_tag_id = (select demo from wb_tag)
                     from crocodial_crm_lead_links k join customers c on c.id = k.customer_id where k.connection_id = (select v::uuid from wb where k = 'wb') and k.external_lead_id = 5001),
  'a Wabastar lead belongs to the mapped person, in Wabastar, source Crocodial, with the tag of Wabastar''s own status mapping');
select test.check((select count(*) from crocodial_crm_lead_links where connection_id = (select v::uuid from wb where k = 'dt')) = 0
   and not exists (select 1 from customers where name = 'DT Lead One'),
  'the D Talk lead with the same external id was not read, linked or overwritten by a Wabastar run');
select test.check((select status from crocodial_crm_lead_links where connection_id = (select v::uuid from wb where k = 'wb') and external_lead_id = 5003) = 'UNMAPPED_ASSIGNEE',
  'a lead assigned to an unmapped Crocodial user is held, not given to anyone');
select test.check((select k.status = 'PROTECTED' and c.lifecycle_stage = 'CUSTOMER' and c.owner_id = test.id('wb_sup_tm')
                     from crocodial_crm_lead_links k join customers c on c.id = k.customer_id where k.connection_id = (select v::uuid from wb where k = 'wb') and k.external_lead_id = 5002),
  'a lead with the phone of an existing client is only linked for reference: the client is never changed');
select test.check((select lead_tag_id is not distinct from (select fresh from wb_tag) from customers where name = 'WB Unknown Status'),
  'an unknown Crocodial status changes no tag (a new lead keeps the default New tag)');
select test.check((select count(*) from customers) = (select n from wb_cust) + 3 and (select count(*) from customers where lifecycle_stage <> 'LEAD' and lead_source = 'Crocodial') = 0,
  'only leads were created: no customer or client');
select test.check(not exists (select 1 from lead_whatsapp_dispatches d join customers c on c.id = d.customer_id where c.lead_source = 'Crocodial' and c.phone like '+9198800000%'),
  'no welcome WhatsApp is queued for an imported lead');

\echo '   calls: the lead''s current tag, kept apart from the call; unlinked calls get no tag; Support sees none'
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected)
select (select v::uuid from wb where k = 'wb'), x.id, x.by, x.lead, '+919880000001', 'Caller', x.ty, now() - interval '2 hours', x.dur, x.con
  from (values (1, 9003::bigint, 5001::bigint, 'outgoing', 120, true), (2, 9003::bigint, 5001::bigint, 'outgoing', 0, false), (3, 9003::bigint, null::bigint, 'incoming', 30, true),
               (4, 9002::bigint, 5004::bigint, 'outgoing', 60, true)) x(id, by, lead, ty, dur, con);
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, call_type, call_at, duration_seconds, connected)
values ((select v::uuid from wb where k = 'dt'), 1, 9001, 5001, '+919880000002', 'outgoing', now() - interval '2 hours', 50, true);
set role authenticated;
select test.login('wb_head');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 4, 'the Wabastar Sales head sees the four Wabastar calls, and not the D Talk call');
select test.check((select count(*) = 2 from jsonb_array_elements(croc_calls_search(('{"tagIds":["' || (select demo from wb_tag) || '"]}')::jsonb) -> 'items') i where i -> 'leadTag' ->> 'label' = 'Demo done'),
  'filtering calls by tag uses the linked lead''s current tag');
select test.check((select count(*) = 1 from jsonb_array_elements(croc_calls_search('{"linked":"UNLINKED"}'::jsonb) -> 'items') i where (i ->> 'leadTag') is null and (i ->> 'linked')::boolean = false),
  'a call with no linked lead has no tag and is listed as unlinked');
select test.check((select count(*) = 1 from jsonb_array_elements(croc_calls_search(('{"personIds":["' || test.id('wb_tc') || '"]}')::jsonb) -> 'items')), 'the employee filter narrows the calls');
select test.check((croc_calls_search('{}'::jsonb, 'newest', 0, 1) ->> 'total')::int = 4 and jsonb_array_length(croc_calls_search('{}'::jsonb, 'newest', 0, 1) -> 'items') = 1, 'the total ignores the page size');
select test.login('wb_ba');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 3, 'a Business Associate sees only their own calls');
select test.login('wb_tl2');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 3, 'a Team Lead sees their own team''s calls');
select test.login('wb_tl');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 1, 'and not another Team Lead''s');
select test.login('wb_sup_head');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 0, 'Wabastar Support sees no Wabastar Sales call');
select test.login('wb_sup_tm');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 0, 'nor does a Wabastar Support member');
select test.login('wb_dt_tm');
select test.check((croc_calls_search('{}'::jsonb) ->> 'total')::int = 1, 'a D Talk person sees only the D Talk call');
reset role;

\echo '   a Wabastar sync request reaches only the Wabastar connection'
set role authenticated;
select test.login('wb_head');
insert into wb select 'refresh', croc_refresh_request('DEPARTMENT', test.dept('wabastar')) ->> 'id';
reset role;
select test.check((select cardinality(connection_ids) = 1 and connection_ids[1] = (select v::uuid from wb where k = 'wb')
                     from crocodial_refresh_requests where id = (select v::uuid from wb where k = 'refresh')),
  'Sync New Data for the Wabastar department asks only the Wabastar connection to read');
set role authenticated;
select test.login('wb_sup_head');
select test.must_fail($$select croc_refresh_request('DEPARTMENT', test.dept('wabastar'))$$, 'Wabastar Support cannot start a Wabastar Sales sync', 'FORBIDDEN|NOT_FOUND|no one|nobody|No ');
reset role;
\echo '=== ALL CROCODIAL WABASTAR TESTS PASSED ==='

-- =============================================================================
-- Unlinking one Crocodial department link (migration 20270501000400): only the person who may set the link up (the Super Admin for any
-- division; the managing CEO for Sales of a department they run, never a link the MD switched off); refused while the link is on or while
-- people wait / are approved on it. Only the link row goes: the department, the branch, the connection, the rollout, people mappings, calls
-- and every other link stay; the same department can be linked to the branch again. Audited first. Synthetic data only.
-- Uses the CEOs of lead_tags_test.sql: lt_ceo_a = Wabastore + Whatsbox, lt_ceo_b = Whatsbox + Digitree.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: unlinking a department'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270501000400_crocodial_department_link_remove.sql
\i supabase/migrations/20270501000400_crocodial_department_link_remove.sql

update profiles set status = 'ACTIVE', is_operations_head = true where id in (test.id('lt_ceo_a'), test.id('lt_ceo_b'));
delete from operations_head_departments where profile_id in (test.id('lt_ceo_a'), test.id('lt_ceo_b'));
insert into operations_head_departments (profile_id, department_id, division) values
  (test.id('lt_ceo_a'), test.dept('wabastore'), null), (test.id('lt_ceo_a'), test.dept('whatsbox'), null),
  (test.id('lt_ceo_b'), test.dept('whatsbox'), null), (test.id('lt_ceo_b'), test.dept('digitree'), null);

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_ULTEST%';
insert into crocodial_connections (name, credential_ref, enabled) values ('UL Ashwini', 'CROCODIAL_TOKEN_ULTEST_A', true) returning id as c \gset
insert into crocodial_connections (name, credential_ref, enabled) values ('UL CEO', 'CROCODIAL_TOKEN_ULTEST_B', true) returning id as ceo \gset
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('whatsbox'), 'SUPPORT', true), (test.dept('dtalk'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_ext_branches (connection_id, external_id, name, status) values (:'c', 9201, 'UL Support branch', 'active'), (:'c', 9202, 'UL Sales branch', 'active');
-- the mistake (Whatsbox Support, off) and a correct link that must not move (D Talk Sales, on)
insert into crocodial_department_links (connection_id, department_id, division, enabled, branch_external_id)
values (:'c', test.dept('whatsbox'), 'SUPPORT', false, 9201) returning id as wrong \gset
insert into crocodial_department_links (connection_id, department_id, division, enabled, branch_external_id)
values (:'c', test.dept('dtalk'), 'SALES', true, 9202) returning id as dtalk \gset
insert into crocodial_ext_calls (connection_id, external_id, lead_ext, call_type, call_at, duration_seconds, connected)
values (:'c', 9201, 1, 'outgoing', now(), 30, true);
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status)
values (:'c', 9201, 'ul pending', test.id('tm_a'), test.dept('whatsbox'), 'SUPPORT', 'PENDING') returning id as person \gset
-- a CEO's connection: Whatsbox Sales (off) and Wabastore Sales (switched off by the MD)
insert into crocodial_department_links (connection_id, department_id, division, enabled) values (:'ceo', test.dept('whatsbox'), 'SALES', false) returning id as ceo_wbx \gset
insert into crocodial_department_links (connection_id, department_id, division, enabled, md_disabled_at)
values (:'ceo', test.dept('wabastore'), 'SALES', false, now()) returning id as ceo_wab \gset
select count(*) as rollout_before from crocodial_rollout \gset
select count(*) as departments_before from departments \gset

\echo '   who may unlink'
set role authenticated;
select test.login('tm_a');
select test.must_fail(format('select croc_department_link_remove(%L)', :'wrong'), 'a team member cannot unlink', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail(format('select croc_department_link_remove(%L)', :'wrong'), 'nor can a Department Head', 'FORBIDDEN');
select test.login('lt_ceo_a');
select test.must_fail(format('select croc_department_link_remove(%L)', :'wrong'), 'nor a CEO, on a connection they do not manage', 'FORBIDDEN');
select test.login('lt_ceo_b');
select test.must_fail(format('select croc_department_link_remove(%L)', :'ceo_wbx'), 'a CEO who does not run every department of the connection cannot', 'FORBIDDEN');
select test.login('lt_ceo_a');
select test.must_fail(format('select croc_department_link_remove(%L)', :'ceo_wab'), 'the managing CEO cannot lift the MD''s stop by unlinking', 'CONFLICT');
select test.login('sa');
select test.must_fail(format('select croc_department_link_remove(%L)', gen_random_uuid()), 'an unknown link is not found', 'NOT_FOUND');
select test.must_fail(format('select croc_department_link_remove(%L)', :'dtalk'), 'a link that is switched on is refused', 'CONFLICT');

\echo '   nobody waiting or approved is left without a link'
select test.must_fail(format('select croc_department_link_remove(%L)', :'wrong'), 'refused while a person waits for approval on it', 'CONFLICT');
reset role;
update crocodial_employee_mappings set status = 'APPROVED', approved_at = now(), effective_from = now() where id = :'person';
set role authenticated;
select test.login('sa');
select test.must_fail(format('select croc_department_link_remove(%L)', :'wrong'), 'refused while a person is approved on it', 'CONFLICT');
reset role;
update crocodial_employee_mappings set status = 'REVOKED', ended_at = now() where id = :'person';

\echo '   unlinking'
set role authenticated;
select test.login('sa');
select test.check(not exists (select 1 from jsonb_array_elements(croc_department_link_remove(:'wrong') -> 'departmentLinks') x where (x ->> 'id')::uuid = :'wrong'),
  'the Super Admin unlinks Whatsbox Support (off, its person revoked) and the overview no longer lists it');
reset role;
select test.check(not exists (select 1 from crocodial_department_links where id = :'wrong'), 'the link row is gone');
select test.check((select enabled and branch_external_id = 9202 from crocodial_department_links where id = :'dtalk'), 'D Talk Sales is untouched (still on, same branch)');
select test.check(exists (select 1 from crocodial_connections where id = :'c' and enabled and credential_ref = 'CROCODIAL_TOKEN_ULTEST_A')
                  and exists (select 1 from crocodial_ext_branches where connection_id = :'c' and external_id = 9201)
                  and exists (select 1 from crocodial_ext_calls where connection_id = :'c')
                  and exists (select 1 from crocodial_employee_mappings where id = :'person' and status = 'REVOKED'),
  'the connection and its token setting, the branch, the calls and the person''s history are kept');
select test.check((select count(*) from crocodial_rollout) = :rollout_before and (select count(*) from departments) = :departments_before
                  and exists (select 1 from crocodial_rollout where department_id = test.dept('whatsbox') and division = 'SUPPORT' and allowed),
  'the department and the rollout are kept');
select test.check((select metadata ->> 'division' = 'SUPPORT' and (metadata ->> 'branchExternalId')::bigint = 9201 and actor_id = test.id('sa')
                          and metadata -> 'before' ->> 'id' = :'wrong'
                     from audit_logs where action = 'CROCODIAL_DEPARTMENT_LINK_REMOVED' and entity_id = :'wrong'), 'the unlink is audited with who and the link as it was');
select test.check(not has_function_privilege('anon', 'public.croc_department_link_remove(uuid)', 'execute'), 'nobody signed out can call it');

\echo '   linked again, correctly'
set role authenticated;
select test.login('sa');
select (croc_department_link_save(:'c', test.dept('whatsbox'), 'SUPPORT', false) ->> 'id') as relinked \gset
select test.check((croc_department_link_branch_set(:'relinked', 9201) ->> 'branchExternalId')::bigint = 9201,
  'the same department can be linked again, and the branch it used is free for it');
select test.login('lt_ceo_a');
select croc_department_link_remove(:'ceo_wbx');
reset role;
select test.check(not exists (select 1 from crocodial_department_links where id = :'ceo_wbx')
                  and exists (select 1 from crocodial_department_links where id = :'ceo_wab'), 'the managing CEO unlinks a Sales link of theirs; the MD''s stopped link stays');

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_ULTEST%';
\echo '=== CROCODIAL DEPARTMENT LINK REMOVE TESTS PASSED ==='

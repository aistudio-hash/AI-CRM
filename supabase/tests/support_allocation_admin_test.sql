-- =============================================================================
-- Support allocation, step 4 (migration 20270501000500): the Super Admin's mapping screen reads support_mapping_overview() and support_mapping_preview().
-- Both are read-only and Super Admin only. Own synthetic departments: sad-a (Sales), sad-b (Support with a Department Head, Team Lead, Team Member and
-- Technical Consultant), sad-c (Support with one Team Member only), sad-d (a Support team with nobody in it).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 127. Support allocation: the Super Admin mapping screen (overview and preview)'
reset role;

\i supabase/migrations/20270501000500_support_allocation_admin.sql
\i supabase/migrations/20270501000500_support_allocation_admin.sql

delete from test.users where name like 'sad\_%';
insert into public.departments (slug, name) values ('sad-a', 'SAD Alpha'), ('sad-b', 'SAD Beta'), ('sad-c', 'SAD Gamma'), ('sad-d', 'SAD Delta') on conflict do nothing;
insert into public.teams (department_id, name, division) select d.id, 'Sales', 'SALES' from public.departments d where d.slug = 'sad-a';
insert into public.teams (department_id, name, division) select d.id, 'Support', 'SUPPORT' from public.departments d where d.slug in ('sad-b', 'sad-c', 'sad-d');
select test.create_auth_user('sad_dh_a', 'sad.dh.a@amuwa.com', '{"full_name":"SAD DH A"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sad-a')));
select test.create_auth_user('sad_dh_b', 'sad.dh.b@amuwa.com', '{"full_name":"SAD DH B"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('sad-b')));
select test.create_auth_user('sad_tl_b', 'sad.tl.b@amuwa.com', '{"full_name":"SAD TL B"}',
  jsonb_build_object('provisioned_by', test.id('sad_dh_b'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.team('sad-b', 'Support')));
select test.create_auth_user('sad_tm_b', 'sad.tm.b@amuwa.com', '{"full_name":"SAD TM B"}',
  jsonb_build_object('provisioned_by', test.id('sad_tl_b'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sad-b', 'Support')));
select test.create_auth_user('sad_tc_b', 'sad.tc.b@amuwa.com', '{"full_name":"SAD TC B"}',
  jsonb_build_object('provisioned_by', test.id('sad_dh_b'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sad-b', 'Support'), 'provisioned_technical_consultant', true));
select test.create_auth_user('sad_tm_c', 'sad.tm.c@amuwa.com', '{"full_name":"SAD TM C"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sad-c', 'Support')));
select test.create_auth_user('sad_sm_a', 'sad.sm.a@amuwa.com', '{"full_name":"SAD Seller A"}',
  jsonb_build_object('provisioned_by', test.id('sad_dh_a'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('sad-a', 'Sales')));

create temp table sad_j (k text primary key, j jsonb);
grant all on sad_j to authenticated;
create or replace function test.sad_snapshot() returns text language sql stable security definer set search_path = '' as $$
  select md5(coalesce((select string_agg(concat_ws('|', id, sales_department_id, support_department_id, version, effective_from), ';' order by id) from public.department_support_mapping), '')
          || '#' || (select count(*) from public.audit_logs)::text
          || '#' || coalesce((select string_agg(concat_ws('|', id, owner_id, department_id, team_id, lifecycle_stage), ';' order by id) from public.customers), '')
          || '#' || (select count(*) from public.customer_support_assignments)::text || '#' || (select count(*) from public.customer_support_assignment_history)::text)
$$;
grant execute on function test.sad_snapshot() to authenticated;
create temp table sad_snap (k text primary key, v text);
grant all on sad_snap to authenticated;

\echo '   only the Super Admin may read either'
set role authenticated;
select test.login('sad_dh_a'); select test.must_fail($$select public.support_mapping_overview()$$, 'a Department Head cannot read the overview', 'Only the Super Admin');
select test.must_fail($$select public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-b'), null)$$, 'nor the preview', 'Only the Super Admin');
select test.login('sad_tl_b'); select test.must_fail($$select public.support_mapping_overview()$$, 'a Team Lead cannot', 'Only the Super Admin');
select test.login('sad_tm_b'); select test.must_fail($$select public.support_mapping_overview()$$, 'a Team Member cannot', 'Only the Super Admin');
select test.login('acc_m'); select test.must_fail($$select public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-b'), null)$$, 'an Accounts member cannot', 'Only the Super Admin');
reset role;
set role anon;
select test.must_fail($$select public.support_mapping_overview()$$, 'an anonymous caller cannot', 'permission denied');
reset role;

\echo '   the Super Admin maps by hand; a customer is confirmed under the mapping'
select test.sad_snapshot() as s \gset
insert into sad_snap values ('start', :'s');
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sad-a'), test.dept('sad-b'), 'Alpha is served by Beta Support');
reset role;
select pg_sleep(0.05);
create or replace function test.sad_cust() returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform set_config('session_replication_role', 'replica', true);
  insert into public.customers (owner_id, acquired_by, name, company, phone, lifecycle_stage, department_id, team_id, deal_amount, amount_received)
  values (test.id('sad_sm_a'), test.id('sad_sm_a'), 'Client SAD', 'SAD One', '98197' || lpad((random() * 99999)::int::text, 5, '0'), 'CUSTOMER', test.dept('sad-a'), test.team('sad-a', 'Sales'), 1000, 0)
  returning id into v_id;
  insert into public.customer_onboarding (customer_id, stage, started_by, sent_to_accounts_at, accounts_confirmed_at, forwarded_to_support_at)
  values (v_id, 'SETUP', test.id('sad_sm_a'), now(), now(), now());
  perform set_config('session_replication_role', 'origin', true);
  perform private.route_customer_support(v_id);
  return v_id;
end $$;
select test.sad_cust();

\echo '   the overview'
set role authenticated;
select test.login('sa');
insert into sad_j select 'ov1', public.support_mapping_overview();
reset role;
create or replace function test.sad_dep(p_k text, p_list text, p_slug text) returns jsonb language sql stable as $$
  select e from sad_j, jsonb_array_elements(j -> p_list) e where k = p_k and e ->> 'slug' = p_slug
$$;
grant execute on function test.sad_dep(text, text, text) to authenticated;
select test.check(test.sad_dep('ov1', 'salesDepartments', 'sad-a') is not null and test.sad_dep('ov1', 'supportDepartments', 'sad-a') is null,
                  'a Sales department is listed as a Sales department, and not as a Support one');
select test.check(test.sad_dep('ov1', 'supportDepartments', 'sad-b') is not null and test.sad_dep('ov1', 'salesDepartments', 'sad-b') is null, 'a Support department is listed on the Support side only');
select test.check((test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'current' ->> 'supportDepartmentName') = 'SAD Beta'
                  and (test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'current' ->> 'version') = '1'
                  and (test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'current' ->> 'reason') = 'Alpha is served by Beta Support'
                  and (test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'current' ->> 'setBy') is not null
                  and (test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'pending') = 'null'::jsonb,
                  'the mapping in force shows its Support department, version, reason and who set it; nothing is waiting');
select test.check(jsonb_array_length(test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'history') = 1
                  and (test.sad_dep('ov1', 'salesDepartments', 'sad-a') -> 'history' -> 0 ->> 'started') = 'true', 'the history lists the version, started');
select test.check((test.sad_dep('ov1', 'salesDepartments', 'sad-a') ->> 'routedAway') = '1' and (test.sad_dep('ov1', 'salesDepartments', 'sad-a') ->> 'servedByItself') = '0'
                  and (test.sad_dep('ov1', 'supportDepartments', 'sad-b') ->> 'servedFromOthers') = '1',
                  'the counts: one customer routed away from Alpha, one served by Beta from another department');
select test.check((test.sad_dep('ov1', 'supportDepartments', 'sad-b') -> 'staffing') @> '{"departmentHeads":1,"teamLeads":1,"teamMembers":2,"consultants":1}'::jsonb
                  and (test.sad_dep('ov1', 'supportDepartments', 'sad-b') -> 'staffing' ->> 'departmentHead') = 'SAD DH B',
                  'the staffing of a full Support department (Department Head, Team Lead, Team Members, Technical Consultant)');
select test.check((test.sad_dep('ov1', 'supportDepartments', 'sad-c') -> 'staffing') @> '{"departmentHeads":0,"teamLeads":0,"teamMembers":1}'::jsonb
                  and (test.sad_dep('ov1', 'supportDepartments', 'sad-d') -> 'staffing') @> '{"departmentHeads":0,"teamLeads":0,"teamMembers":0,"consultants":0}'::jsonb,
                  'a Support department without a Department Head and Team Lead, and an empty one, show it');

\echo '   a change waiting for its start date'
set role authenticated;
select test.login('sa');
select public.set_support_mapping(test.dept('sad-a'), test.dept('sad-c'), 'Alpha moves to Gamma next week', now() + interval '7 days');
insert into sad_j select 'ov2', public.support_mapping_overview();
reset role;
select test.check((test.sad_dep('ov2', 'salesDepartments', 'sad-a') -> 'current' ->> 'supportDepartmentName') = 'SAD Beta'
                  and (test.sad_dep('ov2', 'salesDepartments', 'sad-a') -> 'pending' ->> 'supportDepartmentName') = 'SAD Gamma'
                  and (test.sad_dep('ov2', 'salesDepartments', 'sad-a') -> 'pending' ->> 'version') = '2',
                  'the mapping in force is unchanged and the waiting change is shown separately');
select test.check(jsonb_array_length(test.sad_dep('ov2', 'salesDepartments', 'sad-a') -> 'history') = 2
                  and (test.sad_dep('ov2', 'salesDepartments', 'sad-a') -> 'history' -> 0 ->> 'started') = 'false'
                  and (test.sad_dep('ov2', 'salesDepartments', 'sad-a') -> 'history' -> 1 ->> 'started') = 'true',
                  'the history lists both versions, newest first, and says which has started');

\echo '   the preview'
set role authenticated;
select test.login('sa');
insert into sad_j select 'pv_c', public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-c'), now() + interval '8 days');
insert into sad_j select 'pv_d', public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-d'), null);
insert into sad_j select 'pv_past', public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-b'), now() - interval '1 hour');
insert into sad_j select 'pv_own', public.support_mapping_preview(test.dept('sad-a'), null, now() + interval '9 days');
insert into sad_j select 'pv_b', public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-b'), now() + interval '2 days');
reset role;
select test.check((select j -> 'servingNow' ->> 'name' = 'SAD Beta' and j -> 'servingAfter' ->> 'name' = 'SAD Gamma' and (j ->> 'canSave') = 'true' and (j ->> 'pendingChangeReplaced') = 'true'
                          and (j ->> 'existingCustomersKept') = '1' and (j ->> 'receivesVia') = 'NOBODY'
                          and exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%already waiting%')
                          and exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%no active Department Head%')
                          and exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%no active Team Lead%')
                     from sad_j where k = 'pv_c'),
                  'a preview says who serves now and after, that a waiting change is replaced, that existing customers are kept and who would receive a new one (nobody, in Gamma)');
select test.check((select (j ->> 'receivesVia') = 'NOBODY' and exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%Nobody active%')
                          and exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%no active Department Head%')
                          and exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%no active Team Lead%')
                     from sad_j where k = 'pv_d'),
                  'an empty Support department is warned about: no Department Head, no Team Lead, nobody active');
select test.check((select (j ->> 'canSave') = 'false' and exists (select 1 from jsonb_array_elements_text(j -> 'problems') w where w like '%cannot be in the past%') from sad_j where k = 'pv_past'),
                  'a start in the past is a problem and the preview cannot be saved');
select test.check((select (j -> 'servingAfter' ->> 'own') = 'true' and j -> 'servingAfter' ->> 'name' = 'SAD Alpha' from sad_j where k = 'pv_own'),
                  'no mapping previews as the Sales department''s own department serving');
select test.check((select (j ->> 'receivesVia') = 'TEAM_LEAD' and (j -> 'staffing' ->> 'teamLeads') = '1' and (j ->> 'canSave') = 'true'
                          and not exists (select 1 from jsonb_array_elements_text(j -> 'warnings') w where w like '%no active%')
                     from sad_j where k = 'pv_b'),
                  'a fully staffed Support department receives via its Team Lead, with no staffing warning');
set role authenticated;
select test.login('sa');
select test.must_fail($$select public.support_mapping_preview(test.id('sa'), test.dept('sad-b'), null)$$, 'an unknown Sales department is refused', 'Sales department not found');
select test.must_fail($$select public.support_mapping_preview(test.dept('sad-a'), test.id('sa'), null)$$, 'an unknown Support department is refused', 'Support department not found');
reset role;

\echo '   reading and previewing change nothing'
select test.check(test.sad_snapshot() <> (select v from sad_snap where k = 'start'), 'sanity: the set calls above did change the mapping (so the next check is meaningful)');
select test.sad_snapshot() as s2 \gset
set role authenticated;
select test.login('sa');
select public.support_mapping_overview();
select public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-d'), null);
select public.support_mapping_preview(test.dept('sad-a'), test.dept('sad-b'), now() - interval '1 day');
reset role;
select test.check(test.sad_snapshot() = :'s2', 'neither the overview nor a preview wrote a mapping, an audit entry, a customer or an assignment');

-- tidy
alter table public.department_support_mapping disable trigger department_support_mapping_guard;
alter table public.audit_logs disable trigger audit_logs_protect;
delete from public.customer_support_assignment_history where customer_id in (select id from public.customers where company = 'SAD One');
delete from public.customer_support_assignments where customer_id in (select id from public.customers where company = 'SAD One');
delete from public.department_support_mapping where sales_department_id in (select id from public.departments where slug like 'sad-%');
delete from public.audit_logs where department_id in (select id from public.departments where slug like 'sad-%') or entity_id in (select id from public.customers where company = 'SAD One')
   or entity_id in (select id from public.departments where slug like 'sad-%');
delete from public.notifications where entity_id in (select id from public.customers where company = 'SAD One');
delete from public.customer_activities where customer_id in (select id from public.customers where company = 'SAD One');
delete from public.customers where company = 'SAD One';
delete from auth.users where email like 'sad.%@amuwa.com';
delete from test.users where name like 'sad\_%';
delete from public.teams where department_id in (select id from public.departments where slug like 'sad-%');
delete from public.departments where slug like 'sad-%';
alter table public.audit_logs enable trigger audit_logs_protect;
alter table public.department_support_mapping enable trigger department_support_mapping_guard;
drop function test.sad_dep(text, text, text), test.sad_snapshot(), test.sad_cust();
\echo '=== SUPPORT ALLOCATION ADMIN TESTS PASSED ==='

-- =============================================================================
-- Attendance: employee work arrangements (migration 20270415000100): who may read and set them, the checks on each arrangement,
-- versions from a date, bulk assignment (dry run, all or nothing, retry), clearing, and the mode the server works out for a day.
-- Reuses rls_test.sql's Super Admin ('sa') and HR Department Head ('hr_head'); makes its own people. Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Attendance: work arrangements'
reset role;
\i supabase/migrations/20270411000100_attendance_office_locations.sql
\i supabase/migrations/20270415000100_attendance_work_arrangements.sql
\i supabase/migrations/20270415000100_attendance_work_arrangements.sql
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.office(p_code text) returns uuid language sql stable security definer set search_path = '' as $$
  select o.id from public.office_locations o where o.code = p_code $$;
-- the versions a person has (the tables are not readable by the signed-in roles)
create or replace function test.policies(p_name text) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.employee_attendance_policies p where p.profile_id = test.id(p_name) $$;
create or replace function test.live_policies(p_name text) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.employee_attendance_policies p where p.profile_id = test.id(p_name) and p.superseded_at is null $$;
create or replace function test.mode(p_name text, p_day date) returns jsonb language sql stable security definer set search_path = '' as $$
  select private.attendance_policy_for(test.id(p_name), p_day) $$;
create or replace function test.row_of(p_list jsonb, p_name text) returns jsonb language sql immutable as $$
  select r from jsonb_array_elements(p_list -> 'rows') r where r ->> 'profileId' = test.id(p_name)::text $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   people and offices'
select test.service();
select test.create_auth_user('wa_hra', 'wa.hra@example.com', '{"full_name":"WA HR Assistant"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('hr', 'General')))
 where test.id('wa_hra') is null;
select test.service();
select test.create_auth_user('wa_rec', 'wa.rec@example.com', '{"full_name":"WA Recruiter"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('hr', 'General')))
 where test.id('wa_rec') is null;
select test.service();
select test.create_auth_user('wa_dhr', 'wa.dhr@example.com', '{"full_name":"WA Department HR"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
 where test.id('wa_dhr') is null;
select test.service();
select test.create_auth_user('wa_e1', 'wa.e1@example.com', '{"full_name":"WA Aarti Office"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
 where test.id('wa_e1') is null;
select test.service();
select test.create_auth_user('wa_e2', 'wa.e2@example.com', '{"full_name":"WA Bina Hybrid"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
 where test.id('wa_e2') is null;
select test.service();
select test.create_auth_user('wa_e3', 'wa.e3@example.com', '{"full_name":"WA Chetan Field"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
 where test.id('wa_e3') is null;
select test.service();
select test.create_auth_user('wa_off', 'wa.off@example.com', '{"full_name":"WA Suspended"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
 where test.id('wa_off') is null;
reset role;
update profiles set status = 'ACTIVE' where id in (test.id('wa_hra'), test.id('wa_rec'), test.id('wa_dhr'), test.id('wa_e1'), test.id('wa_e2'), test.id('wa_e3'));
update profiles set status = 'SUSPENDED' where id = test.id('wa_off');
update profiles set hr_sub_role = 'HR_RECRUITER' where id = test.id('wa_rec');
update profiles set hr_sub_role = 'HR_DEPARTMENT' where id = test.id('wa_dhr');
-- a clean start
delete from employee_attendance_policies where profile_id in (select id from profiles where full_name like 'WA %' or id in (test.id('hr_head')));
delete from attendance_policy_batches where reason like 'WA test%';
delete from office_locations where code like 'TSTWA%';
-- a confirmed, switched-on office and one that is closed, for the mode checks (made directly: the office rules are office_locations_test's)
insert into office_locations (code, name, kind, latitude, longitude, pin_status, pin_method, pin_set_by, pin_set_at, verified_by, verified_at,
    verification_method, verification_note, active)
  values ('TSTWA_ON', 'WA Ready Office', 'OFFICE', 19.0, 73.0, 'VERIFIED', 'MAP_ADJUSTED', test.id('hr_head'), now(), test.id('sa'), now(),
    'MAP_REVIEW', 'checked on the map for the test', true),
         ('TSTWA_TMP', 'WA Temporary Place', 'TEMPORARY', 19.1, 73.1, 'PENDING_VERIFICATION', 'MAP_ADJUSTED', test.id('hr_head'), now(), null, null,
    null, null, false),
         ('TSTWA_OLD', 'WA Closed Office', 'OFFICE', 19.2, 73.2, 'PENDING_VERIFICATION', 'MAP_ADJUSTED', test.id('hr_head'), now(), null, null,
    null, null, false);
update office_locations set effective_from = private.office_today() - 30, effective_to = private.office_today() - 1 where code = 'TSTWA_OLD';
select test.check((select relrowsecurity from pg_class where oid = 'public.employee_attendance_policies'::regclass)
                  and (select relrowsecurity from pg_class where oid = 'public.employee_allowed_offices'::regclass)
                  and (select relrowsecurity from pg_class where oid = 'public.employee_hybrid_days'::regclass)
                  and (select relrowsecurity from pg_class where oid = 'public.attendance_policy_batches'::regclass),
  'the four new tables have row-level security on');

\echo '   who may read'
set role authenticated;
select test.login('wa_hra');
select test.check((select (x -> 'counts' ->> 'total')::int >= 4 and x -> 'counts' ->> 'unconfigured' = x -> 'counts' ->> 'total'
                            and test.row_of(x, 'wa_e1') ->> 'current' is null
                     from (select attendance_policies_list('ALL', null, 'WA ', 200, 0) x) y),
  'an HR assistant lists employees; nobody has an arrangement until HR sets one (nobody is mapped automatically)');
select test.check((select test.row_of(x, 'wa_off') is null and test.row_of(x, 'sa') is null
                     from (select attendance_policies_list('ALL', null, null, 200, 0) x) y),
  'suspended people and the Super Admin are not listed');
select test.check((select jsonb_path_exists(x -> 'offices', '$[*] ? (@.code == "TSTWA_ON" && @.ready == true)')
                      and jsonb_path_exists(x -> 'offices', '$[*] ? (@.code == "ULWE" && @.ready == false)')
                      and not jsonb_path_exists(x -> 'offices', '$[*] ? (@.code == "TSTWA_TMP" || @.code == "TSTWA_OLD")')
                     from (select attendance_policies_list() x) y),
  'the office choices: company offices in use, each marked ready or not (temporary places and closed offices left out)');
select test.must_fail($$select attendance_policies_list('SOMETHING')$$, 'an unknown filter is refused', 'VALIDATION_ERROR');
select test.login('wa_e1');
select test.must_fail($$select attendance_policies_list()$$, 'an ordinary employee cannot list arrangements', 'FORBIDDEN');
select test.must_fail($$select attendance_policy_history(test.id('wa_e2'))$$, 'nor read anyone''s history', 'FORBIDDEN');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'REMOTE', null, null, null, false, private.office_today(), 'my own wish')$$,
  'nor set their own arrangement', 'FORBIDDEN');
select test.login('wa_rec');
select test.must_fail($$select attendance_policies_list()$$, 'an HR recruiter cannot list arrangements', 'FORBIDDEN');
select test.login('wa_dhr');
select test.must_fail($$select attendance_policies_list()$$, 'a Department HR cannot (company HR only, owner Q4)', 'FORBIDDEN');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'REMOTE', null, null, null, false, private.office_today(), 'department hr try')$$,
  'nor set one', 'FORBIDDEN');
reset role;
set role anon;
select test.must_fail($$select attendance_policies_list()$$, 'signed out: refused', 'permission denied');
reset role;
set role authenticated;
select test.login('wa_e1');
select test.must_fail($$select * from employee_attendance_policies$$, 'the policy table cannot be read directly', 'permission denied');
select test.must_fail($$insert into employee_attendance_policies (profile_id, version, arrangement, effective_from, reason)
                         values (test.id('wa_e1'), 99, 'REMOTE', current_date, 'sneaking in')$$, 'nor written directly', 'permission denied');
select test.must_fail($$select * from employee_hybrid_days$$, 'nor the hybrid days', 'permission denied');

\echo '   the checks on each arrangement'
select test.login('wa_hra');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', null, null, null, false, private.office_today(), 'WA test office')$$,
  'an office arrangement needs its office', 'VALIDATION_ERROR: Choose the main office');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'REMOTE', test.office('ULWE'), null, null, false, private.office_today(), 'WA test remote')$$,
  'work from home has no office', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('ULWE'), array[test.office('PUNE')], null, false, private.office_today(), 'WA test extra')$$,
  'one office has no extra offices', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'MULTI_OFFICE', test.office('ULWE'), null, null, false, private.office_today(), 'WA test multi')$$,
  'several offices needs at least one extra office', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'MULTI_OFFICE', test.office('ULWE'), array[test.office('ULWE')], null, false, private.office_today(), 'WA test multi')$$,
  'the main office cannot also be an extra office', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'HYBRID', test.office('ULWE'), null, null, false, private.office_today(), 'WA test hybrid')$$,
  'hybrid needs its weekdays from home', 'VALIDATION_ERROR: Choose the weekdays');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'HYBRID', test.office('ULWE'), null, array[1,2,3,4,5,6,7], false, private.office_today(), 'WA test hybrid')$$,
  'every day from home is not hybrid', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'HYBRID', test.office('ULWE'), null, array[0, 2], false, private.office_today(), 'WA test hybrid')$$,
  'a weekday must be 1 to 7', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('ULWE'), null, array[2], false, private.office_today(), 'WA test days')$$,
  'only hybrid has weekdays from home', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('ULWE'), null, null, true, private.office_today(), 'WA test field')$$,
  'only field staff may punch out away from the office', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('TSTWA_TMP'), null, null, false, private.office_today(), 'WA test temp')$$,
  'a temporary business location is not a workplace', 'VALIDATION_ERROR: Choose an office');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('TSTWA_OLD'), null, null, false, private.office_today(), 'WA test old')$$,
  'nor a closed office', 'VALIDATION_ERROR: Choose an office');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'OFFICE', gen_random_uuid(), null, null, false, private.office_today(), 'WA test ghost')$$,
  'nor an office that does not exist', 'VALIDATION_ERROR: Choose an office');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'EVERYWHERE', null, null, null, false, private.office_today(), 'WA test what')$$,
  'an unknown arrangement is refused', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'REMOTE', null, null, null, false, private.office_today() - 1, 'WA test past')$$,
  'a past start date is refused (past days are not rewritten)', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'REMOTE', null, null, null, false, private.office_today() + 400, 'WA test far')$$,
  'a start date more than a year ahead is refused', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policy_set(test.id('wa_e1'), 'REMOTE', null, null, null, false, private.office_today(), 'no')$$,
  'a reason is required', 'VALIDATION_ERROR: Give a reason');
select test.must_fail($$select attendance_policy_set(test.id('wa_off'), 'REMOTE', null, null, null, false, private.office_today(), 'WA test suspended')$$,
  'a suspended employee is not found', 'NOT_FOUND');
select test.must_fail($$select attendance_policy_set(test.id('sa'), 'REMOTE', null, null, null, false, private.office_today(), 'WA test sa')$$,
  'the Super Admin records no attendance: not found', 'NOT_FOUND');
select test.must_fail($$select attendance_policy_set(test.id('wa_hra'), 'REMOTE', null, null, null, false, private.office_today(), 'WA test self')$$,
  'HR cannot set their own arrangement', 'FORBIDDEN: Another HR member');
select test.check(test.policies('wa_e1') = 0, 'none of the refused calls wrote anything');

\echo '   setting, retrying, versions'
select test.check((select x ->> 'outcome' = 'CREATED' and x #>> '{policy,arrangement}' = 'OFFICE' and x #>> '{policy,version}' = '1'
                          and x #>> '{policy,primaryOffice,code}' = 'TSTWA_ON' and x #>> '{policy,enforcement}' = 'SHADOW'
                          and x #>> '{policy,remoteLocationVerification}' = 'false'
                     from (select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('TSTWA_ON'), null, null, false, private.office_today(),
                             'WA test joins the ready office', '11111111-1111-4111-8111-000000000001') x) y),
  'HR sets "one office" from today: version 1, shadow only, no remote location check');
select test.check((select x ->> 'repeated' = 'true' and x #>> '{policy,version}' = '1'
                     from (select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('TSTWA_ON'), null, null, false, private.office_today(),
                             'WA test joins the ready office', '11111111-1111-4111-8111-000000000001') x) y),
  'a retry with the same request id returns the first version');
select test.check(test.policies('wa_e1') = 1, 'and creates nothing new');
select test.check((select x ->> 'outcome' = 'UNCHANGED'
                     from (select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('TSTWA_ON'), null, null, false, private.office_today(),
                             'WA test same again') x) y),
  'the same arrangement again changes nothing');
select test.check(test.policies('wa_e1') = 1, 'still one version');
select test.check((select x ->> 'outcome' = 'CREATED' and x #>> '{policy,version}' = '2' and x #>> '{policy,effectiveFrom}' = (private.office_today() + 7)::text
                     from (select attendance_policy_set(test.id('wa_e1'), 'MULTI_OFFICE', test.office('TSTWA_ON'), array[test.office('PUNE')], null, false,
                             private.office_today() + 7, 'WA test also Pune from next week') x) y),
  'a change from next week is version 2');
select test.check((select test.row_of(x, 'wa_e1') #>> '{current,arrangement}' = 'OFFICE'
                          and test.row_of(x, 'wa_e1') #>> '{current,effectiveTo}' = (private.office_today() + 6)::text
                          and test.row_of(x, 'wa_e1') #>> '{next,arrangement}' = 'MULTI_OFFICE'
                          and test.row_of(x, 'wa_e1') #>> '{next,extraOffices,0,code}' = 'PUNE'
                     from (select attendance_policies_list('ALL', null, 'WA Aarti', 50, 0) x) y),
  'the list shows today''s arrangement (now ending the day before) and the next one');
-- a replacement before the scheduled one starts: the scheduled one gives way and stays in the history
select test.check((select x #>> '{policy,version}' = '3'
                     from (select attendance_policy_set(test.id('wa_e1'), 'OFFICE', test.office('PUNE'), null, null, false,
                             private.office_today() + 3, 'WA test Pune only from Thursday') x) y),
  'a change that starts before the scheduled one is version 3');
select test.check(test.policies('wa_e1') = 3 and test.live_policies('wa_e1') = 2,
  'the scheduled one is superseded, nothing is deleted');
select test.check((select jsonb_array_length(h) = 3 and h -> 0 ->> 'version' = '3' and h -> 1 ->> 'supersededAt' is not null
                          and h -> 2 ->> 'effectiveTo' = (private.office_today() + 2)::text and h -> 0 #>> '{setBy,name}' = 'WA HR Assistant'
                     from (select attendance_policy_history(test.id('wa_e1')) h) y),
  'the history has every version, newest first, with who set it');
reset role;
select test.check((select count(*) = 3 from audit_logs where action = 'ATTENDANCE_POLICY_SET'
                    and entity_id in (select id from employee_attendance_policies where profile_id = test.id('wa_e1'))),
  'every version is in the audit log');
select test.check((select count(*) = 0 from employee_attendance_policies a join employee_attendance_policies b
                     on a.profile_id = b.profile_id and a.id < b.id and a.superseded_at is null and b.superseded_at is null
                    and daterange(a.effective_from, coalesce(a.effective_to, 'infinity'::date), '[]') && daterange(b.effective_from, coalesce(b.effective_to, 'infinity'::date), '[]')
                  where a.profile_id = test.id('wa_e1')), 'no two live versions overlap');
set role authenticated;
select test.login('wa_hra');

\echo '   hybrid, field, work from home'
select test.check((select x #>> '{policy,arrangement}' = 'HYBRID' and x #> '{policy,remoteDays}' = '[3, 5]'::jsonb
                     from (select attendance_policy_set(test.id('wa_e2'), 'HYBRID', test.office('TSTWA_ON'), null, array[5, 3, 3], false,
                             private.office_today(), 'WA test hybrid Wed and Fri') x) y),
  'hybrid with Wednesday and Friday from home (duplicates removed)');
select test.check((select x #>> '{policy,arrangement}' = 'FIELD' and x #>> '{policy,fieldPunchOutAllowed}' = 'true'
                     from (select attendance_policy_set(test.id('wa_e3'), 'FIELD', test.office('TSTWA_ON'), null, null, true,
                             private.office_today(), 'WA test field executive') x) y),
  'field with a standing field Punch Out (owner Q8)');
select test.login('hr_head');
select test.check((select x #>> '{policy,arrangement}' = 'REMOTE' and x #>> '{policy,primaryOffice}' is null
                     from (select attendance_policy_set(test.id('wa_hra'), 'REMOTE', null, null, null, false, private.office_today(),
                             'WA test HR assistant works from home') x) y),
  'the HR Department Head sets the HR assistant''s arrangement (another HR member)');

\echo '   the mode the server works out for a day'
reset role;
select test.check(test.mode('wa_rec', private.office_today()) ->> 'mode' = 'UNCONFIGURED'
                  and test.mode('wa_rec', private.office_today()) ->> 'reason' = 'NO_ARRANGEMENT',
  'no arrangement: not configured (today''s behaviour, never blocked)');
select test.check((select m ->> 'mode' = 'OFFICE' and m #>> '{offices,0,code}' = 'TSTWA_ON' and m ->> 'enforcement' = 'SHADOW'
                          and (m #>> '{offices,0,radiusM}')::int = 100
                     from (select test.mode('wa_e1', private.office_today()) m) y),
  'one confirmed, switched-on office: office mode with that office''s pin and radius');
select test.check((select m ->> 'mode' = 'UNCONFIGURED' and m ->> 'reason' = 'NO_READY_OFFICE'
                     from (select test.mode('wa_e1', private.office_today() + 3) m) y),
  'from Thursday (Pune, pin not confirmed yet): not configured, so nobody is checked against an unconfirmed pin');
select test.check((select bool_and((test.mode('wa_e2', d::date) ->> 'mode') = case when extract(isodow from d) in (3, 5) then 'REMOTE' else 'OFFICE' end)
                     from generate_series(private.office_today(), private.office_today() + 6, '1 day') d),
  'hybrid: Wednesday and Friday from home, the other days at the office, over a whole week');
select test.check((select m ->> 'mode' = 'OFFICE' and m ->> 'fieldPunchOutAllowed' = 'true' from (select test.mode('wa_e3', private.office_today()) m) y),
  'field staff follow the office rule at their home office unless a field authorisation covers the day (no automatic exemption)');
select test.check((select m ->> 'mode' = 'REMOTE' and m -> 'offices' = '[]'::jsonb from (select test.mode('wa_hra', private.office_today()) m) y),
  'work from home: remote mode, no office');
update office_locations set active = false where code = 'TSTWA_ON';
select test.check(test.mode('wa_e1', private.office_today()) ->> 'mode' = 'UNCONFIGURED',
  'switching the office off makes its people "not configured" again at once');
update office_locations set active = true where code = 'TSTWA_ON';
select test.check(test.mode('wa_e1', private.office_today() - 1) ->> 'mode' = 'UNCONFIGURED', 'a day before the first version: not configured');

\echo '   bulk assignment'
set role authenticated;
select test.login('wa_hra');
select test.must_fail($$select attendance_policies_bulk_set(array[test.id('wa_e1')], 'REMOTE', null, null, null, false, private.office_today(), 'WA test bulk', null, true)$$,
  'a batch needs its id', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policies_bulk_set('{}'::uuid[], 'REMOTE', null, null, null, false, private.office_today(), 'WA test bulk', gen_random_uuid(), true)$$,
  'a batch needs at least one person', 'VALIDATION_ERROR');
select test.must_fail($$select attendance_policies_bulk_set((select array_agg(gen_random_uuid()) from generate_series(1, 501)), 'REMOTE', null, null, null, false,
                         private.office_today(), 'WA test bulk', gen_random_uuid(), true)$$, 'at most 500 people', 'VALIDATION_ERROR');
select test.check((select x ->> 'dryRun' = 'true' and (x ->> 'new')::int = 2 and (x ->> 'unchanged')::int = 1 and (x ->> 'refused')::int = 2
                          and (select r ->> 'problem' from jsonb_array_elements(x -> 'rows') r where r ->> 'profileId' = test.id('wa_off')::text) like 'Not found%'
                          and (select r ->> 'problem' from jsonb_array_elements(x -> 'rows') r where r ->> 'profileId' = test.id('wa_hra')::text) like 'Another HR%'
                          and (select r #>> '{before,arrangement}' from jsonb_array_elements(x -> 'rows') r where r ->> 'profileId' = test.id('wa_e2')::text) = 'HYBRID'
                     from (select attendance_policies_bulk_set(array[test.id('wa_e1'), test.id('wa_e2'), test.id('wa_e3'), test.id('wa_off'), test.id('wa_hra'), test.id('wa_e1')],
                             'FIELD', test.office('TSTWA_ON'), null, null, true, private.office_today(), 'WA test bulk field', gen_random_uuid(), true) x) y),
  'a dry run shows each person: what they have now, new / unchanged / refused and why (duplicates counted once)');
select test.check(test.policies('wa_e1') = 3 and test.policies('wa_e2') = 1, 'a dry run writes nothing');
select test.must_fail($$select attendance_policies_bulk_set(array[test.id('wa_e2'), test.id('wa_off')], 'REMOTE', null, null, null, false,
                         private.office_today(), 'WA test bulk with a bad row', '22222222-2222-4222-8222-000000000009', false)$$,
  'a real batch with one refused person is refused as a whole', 'NOT_FOUND');
select test.check(test.policies('wa_e2') = 1, 'and nothing of it stays');
select test.check((select x ->> 'created' = '2' and x ->> 'unchanged' = '1'
                     from (select attendance_policies_bulk_set(array[test.id('wa_e1'), test.id('wa_e2'), test.id('wa_e3')], 'FIELD', test.office('TSTWA_ON'), null, null, true,
                             private.office_today() + 1, 'WA test bulk field from tomorrow', '22222222-2222-4222-8222-000000000001', false) x) y),
  'a real batch: two new versions; the person who already has it from that day is left as is');
select test.check((select x ->> 'repeated' = 'true' and x ->> 'created' = '2'
                     from (select attendance_policies_bulk_set(array[test.id('wa_e1'), test.id('wa_e2'), test.id('wa_e3')], 'FIELD', test.office('TSTWA_ON'), null, null, true,
                             private.office_today() + 1, 'WA test bulk field from tomorrow', '22222222-2222-4222-8222-000000000001', false) x) y),
  'sending the same batch again returns the first result');
select test.check(test.policies('wa_e2') = 2, 'and writes nothing');
reset role;
select test.check((select count(*) = 1 from audit_logs where action = 'ATTENDANCE_POLICY_BULK_SET' and entity_id = '22222222-2222-4222-8222-000000000001'
                    and created_at >= (select created_at from attendance_policy_batches where id = '22222222-2222-4222-8222-000000000001')),
  'the batch is in the audit log once');
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select attendance_policies_bulk_set(array[test.id('wa_e1')], 'FIELD', test.office('TSTWA_ON'), null, null, true,
                         private.office_today() + 1, 'WA test somebody else''s batch', '22222222-2222-4222-8222-000000000001', false)$$,
  'another person cannot reuse a batch id', 'CONFLICT');
select test.login('wa_rec');
select test.must_fail($$select attendance_policies_bulk_set(array[test.id('wa_e1')], 'REMOTE', null, null, null, false, private.office_today(), 'WA test rec', gen_random_uuid(), true)$$,
  'a recruiter cannot run a bulk assignment', 'FORBIDDEN');

\echo '   clearing'
select test.login('wa_hra');
select test.check((select x ->> 'outcome' = 'CLEARED' from (select attendance_policy_clear(test.id('wa_e2'), private.office_today(), 'WA test back to not configured') x) y),
  'HR clears an arrangement from today');
reset role;
select test.check(test.mode('wa_e2', private.office_today()) ->> 'mode' = 'UNCONFIGURED' and test.mode('wa_e2', private.office_today() + 1) ->> 'mode' = 'UNCONFIGURED'
                  and test.policies('wa_e2') = 2 and test.live_policies('wa_e2') = 0,
  'the person is not configured from today on (the scheduled version too), and both versions stay in the history');
set role authenticated;
select test.login('wa_hra');
select test.check((select x ->> 'outcome' = 'UNCHANGED' from (select attendance_policy_clear(test.id('wa_e2'), private.office_today(), 'WA test again') x) y),
  'clearing again changes nothing');
reset role;
select test.check((select count(*) = 1 from audit_logs where action = 'ATTENDANCE_POLICY_CLEARED' and metadata ->> 'profile' = test.id('wa_e2')::text
                    and created_at >= (select min(created_at) from employee_attendance_policies where profile_id = test.id('wa_e2'))),
  'the clearing is audited once');
set role authenticated;
select test.login('wa_hra');
select test.check((select (x -> 'counts' ->> 'configured')::int >= 3 and test.row_of(x, 'wa_e2') is not null and test.row_of(x, 'wa_e1') is null
                     from (select attendance_policies_list('UNCONFIGURED', null, 'WA ', 200, 0) x) y),
  'the "not configured" filter lists the cleared person and not the configured ones');
select test.check((select (x ->> 'total')::int = 1 and test.row_of(x, 'wa_e3') #>> '{current,arrangement}' = 'FIELD'
                     from (select attendance_policies_list('FIELD', test.dept('wabastore'), 'WA Chetan', 50, 0) x) y),
  'filter by arrangement, department and name');

\echo '   punches are unchanged'
reset role;
select test.check((select prosrc not like '%attendance_policy%' and prosrc not like '%employee_attendance_policies%'
                     from pg_proc where proname = 'attendance_punch_in' and pronamespace = 'public'::regnamespace),
  'Punch In does not read work arrangements yet');
select test.check((select prosrc not like '%attendance_policy%' from pg_proc where proname = 'attendance_punch_out' and pronamespace = 'public'::regnamespace),
  'nor Punch Out');

-- tidy up what this test made
delete from employee_attendance_policies where profile_id in (select id from profiles where full_name like 'WA %');
delete from attendance_policy_batches where reason like 'WA test%';
delete from office_locations where code like 'TSTWA%';

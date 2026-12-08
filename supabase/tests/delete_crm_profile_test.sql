-- =============================================================================
-- Delete CRM Profile (migration 20270418000100): only the Super Admin, the HR members named for Team Members and a Department HR (own department)
-- may delete; the deletion is a soft one (REVOKED + who / when / why), the open work waits in the Reassignment Required queue, history is kept.
-- Runs after rls_test.sql (fixtures: sa, hr_head, dh_wab, th_wab, tm_a ...) on the same database. Synthetic data only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Delete CRM Profile'
reset role;
\i supabase/migrations/20270418000100_delete_crm_profile.sql
\i supabase/migrations/20270418000100_delete_crm_profile.sql
select set_config('request.jwt.claims', '', false);

-- ---------------------------------------------------------------------------
-- Fixtures (names prefixed cdel_ so they never collide with other suites)
-- ---------------------------------------------------------------------------
-- an HR member named for HR > Team Members (the authorised HR), and an HR member who is not on that list
select test.create_auth_user('cdel_hr', 'cdel.hr@amuwa.com', '{"full_name":"Cdel Authorised HR"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('hr', 'General')));
select test.create_auth_user('cdel_hr2', 'cdel.hr2@amuwa.com', '{"full_name":"Cdel Other HR"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('hr', 'General')));
insert into public.hr_intern_managers (profile_id) values (test.id('cdel_hr')) on conflict do nothing;
-- a Department HR of Digitree
select test.create_auth_user('cdel_dhr', 'cdel.dhr@amuwa.com', '{"full_name":"Cdel Digitree HR"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Digitree HR')));
-- earlier suites re-run older migrations that narrow these two checks: put back the latest definitions (20270223000100) before using them
alter table public.employee_personal_details drop constraint if exists employee_personal_details_designation_check;
alter table public.employee_personal_details add constraint employee_personal_details_designation_check
  check (designation in ('Operations Head', 'Department Head', 'Team Lead', 'Team Member', 'HR Assistant', 'HR Recruiter', 'HR Admin Head', 'Department HR'));
alter table public.profiles drop constraint if exists profiles_hr_sub_role_check;
alter table public.profiles add constraint profiles_hr_sub_role_check check (hr_sub_role is null or hr_sub_role in ('HR_ASSISTANT', 'HR_RECRUITER', 'HR_DEPARTMENT'));
insert into public.employee_personal_details (profile_id, designation) values (test.id('cdel_dhr'), 'Department HR')
  on conflict (profile_id) do update set designation = excluded.designation;
-- what the designation trigger does in the latest schema. Older profile triggers that earlier suites re-run (keep_hr_designation,
-- default_dashboard) would clear it, so this one fixture row is written with triggers off
set session_replication_role = replica;
update public.profiles set hr_sub_role = 'HR_DEPARTMENT' where id = test.id('cdel_dhr');
reset session_replication_role;
-- an Operations Head (CEO)
select test.create_auth_user('cdel_ceo', 'cdel.ceo@amuwa.com', '{"full_name":"Cdel Ceo"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('wabastore'),
                     'provisioned_operations_head', true));
update public.profiles set is_operations_head = true where id = test.id('cdel_ceo');
-- the employees to delete
select test.create_auth_user('cdel_w1', 'cdel.w1@amuwa.com', '{"full_name":"Cdel Waba One"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
select test.create_auth_user('cdel_w2', 'cdel.w2@amuwa.com', '{"full_name":"Cdel Waba Two"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
select test.create_auth_user('cdel_d1', 'cdel.d1@amuwa.com', '{"full_name":"Cdel Digi One"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Sales')));
select test.create_auth_user('cdel_d2', 'cdel.d2@amuwa.com', '{"full_name":"Cdel Digi Two"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Sales')));
update public.profiles set "position" = 'Sales Executive' where id = test.id('cdel_w1');
-- by the time this suite runs the Wabastore Sales team has several Team Leads: give both members theirs (th_wab), as a manager would
update public.profiles set manager_id = test.id('th_wab') where id in (test.id('cdel_w1'), test.id('cdel_w2'));

select test.check((select bool_and(status = 'ACTIVE') from public.profiles where id in (test.id('cdel_hr'), test.id('cdel_dhr'), test.id('cdel_ceo'), test.id('cdel_w1'), test.id('cdel_d1'))),
  'fixtures are active accounts');
select test.check(private.crm_delete_authority() is null, 'nobody signed in: no authority');
select test.check((select hr_sub_role = 'HR_DEPARTMENT' and department_id = test.dept('digitree') from public.profiles where id = test.id('cdel_dhr')), 'the Department HR fixture is Digitree''s HR');

-- history and work of the person who will be deleted: an attendance day, an open task, a lead they own
insert into public.attendance_records (profile_id, attendance_date) values (test.id('cdel_w1'), private.hr_today() - 3);
insert into public.work_tasks (department_id, title, assigned_by, assignee_id) values (test.dept('wabastore'), 'Cdel open task', test.id('th_wab'), test.id('cdel_w1'));
insert into public.customers (owner_id, team_id, department_id, name, phone, lifecycle_stage) values
  (test.id('cdel_w1'), test.team('wabastore', 'Sales'), test.dept('wabastore'), 'Cdel Lead Co', '+919800000417', 'LEAD');

-- ---------------------------------------------------------------------------
\echo '--- who may delete'
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('sa');
select test.check((public.crm_delete_access() ->> 'allowed')::boolean and public.crm_delete_access() ->> 'scope' = 'ALL', 'the Super Admin may delete, organisation-wide');
select test.login('cdel_hr');
select test.check((public.crm_delete_access() ->> 'allowed')::boolean and public.crm_delete_access() ->> 'scope' = 'ALL', 'the authorised HR member may delete, company-wide');
select test.login('cdel_dhr');
select test.check(public.crm_delete_access() ->> 'scope' = 'DEPARTMENT' and (public.crm_delete_access() ->> 'departmentId')::uuid = test.dept('digitree'),
  'a Department HR may delete within their own department only');
select test.login('cdel_hr2');
select test.check(not (public.crm_delete_access() ->> 'allowed')::boolean, 'an HR member who is not authorised may not delete');
select test.login('hr_head');
select test.check(not (public.crm_delete_access() ->> 'allowed')::boolean, 'the HR Department Head who is not on the list may not delete');
select test.login('cdel_ceo');
select test.check(not (public.crm_delete_access() ->> 'allowed')::boolean, 'an Operations Head (CEO) may not delete');
select test.login('dh_wab');
select test.check(not (public.crm_delete_access() ->> 'allowed')::boolean, 'a Department Head may not delete');
select test.login('th_wab');
select test.check(not (public.crm_delete_access() ->> 'allowed')::boolean, 'a Team Lead may not delete');
select test.login('tm_a');
select test.check(not (public.crm_delete_access() ->> 'allowed')::boolean, 'a Team Member may not delete');

-- every refused role is refused by the database itself (a direct API call reaches these same functions)
select test.login('cdel_ceo');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Left the company')$$, test.id('cdel_w1')), 'an Operations Head cannot delete a profile', 'FORBIDDEN');
select test.must_fail(format($$select public.crm_profile_delete_preview(%L)$$, test.id('cdel_w1')), 'an Operations Head cannot open the delete preview', 'FORBIDDEN');
select test.must_fail($$select public.crm_deleted_profiles_list('{}')$$, 'an Operations Head cannot list deleted profiles', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Left the company')$$, test.id('cdel_w1')), 'a Department Head cannot delete a member of their department', 'FORBIDDEN');
select test.must_fail($$select public.crm_deleted_profiles_list('{}')$$, 'a Department Head cannot list deleted profiles', 'FORBIDDEN');
select test.login('th_wab');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Left the company')$$, test.id('cdel_w1')), 'a Team Lead cannot delete a member of their team', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Left the company')$$, test.id('cdel_w1')), 'a Team Member cannot delete a colleague', 'FORBIDDEN');
select test.login('cdel_hr2');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Left the company')$$, test.id('cdel_w1')), 'an unauthorised HR member cannot delete', 'FORBIDDEN');
select set_config('request.jwt.claims', '', false);
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Left the company')$$, test.id('cdel_w1')), 'a signed-out caller cannot delete', 'FORBIDDEN');
reset role;
select test.check((select status = 'ACTIVE' and crm_deleted_at is null from public.profiles where id = test.id('cdel_w1')), 'after every refusal the account is unchanged');
set role authenticated;

-- protected profiles and scope
select test.login('cdel_hr');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Testing protection')$$, test.id('sa')), 'HR cannot delete the Managing Director', 'Managing Director');
select test.must_fail(format($$select public.crm_profile_delete_preview(%L)$$, test.id('sa')), 'HR cannot even preview the Managing Director', 'Managing Director');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Testing protection')$$, test.id('cdel_hr')), 'HR cannot delete their own profile', 'own CRM profile');
select test.login('sa');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Testing protection')$$, test.id('sa')), 'the Super Admin cannot delete a Super Admin profile', 'Managing Director');
select test.login('cdel_dhr');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Outside scope')$$, test.id('cdel_w1')), 'a Department HR cannot delete outside their department', 'outside your department');
select test.must_fail(format($$select public.crm_profile_delete_preview(%L)$$, test.id('cdel_w1')), 'a Department HR cannot preview outside their department', 'outside your department');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Outside scope')$$, gen_random_uuid()), 'an unknown profile is not found', 'NOT_FOUND');

-- the reason is mandatory
select test.login('cdel_hr');
select test.must_fail(format($$select public.crm_profile_delete(%L, '   ')$$, test.id('cdel_w1')), 'the reason is mandatory', 'VALIDATION_ERROR');
select test.must_fail(format($$select public.crm_profile_delete(%L, null)$$, test.id('cdel_w1')), 'a missing reason is refused', 'VALIDATION_ERROR');
select test.must_fail(format($$select public.crm_profile_delete(%L, %L)$$, test.id('cdel_w1'), repeat('x', 501)), 'a reason over 500 characters is refused', 'VALIDATION_ERROR');

-- ---------------------------------------------------------------------------
\echo '--- the popup and the deletion (authorised HR)'
-- ---------------------------------------------------------------------------
select test.check((select p ->> 'name' = 'Cdel Waba One' and p ->> 'email' = 'cdel.w1@amuwa.com' and p ->> 'status' = 'ACTIVE' and p ->> 'designation' = 'Sales Executive'
                          and p ->> 'department' is not null and p ->> 'employeeId' like 'EMP-%'
                          and (p -> 'work' ->> 'openTasks')::int = 1 and (p -> 'work' ->> 'leadsOwned')::int = 1
                     from (select public.crm_profile_delete_preview(test.id('cdel_w1')) as p) x),
  'the preview shows name, employee ID, e-mail, department, designation, status and the open work');
select test.check((select r ->> 'status' = 'REVOKED' and (r ->> 'queued')::int = 1 from (select public.crm_profile_delete(test.id('cdel_w1'), '  Resigned;   last day today ') as r) x),
  'the authorised HR member deletes the profile: the account is revoked and the open task is queued');
select test.must_fail(format($$select public.crm_profile_delete(%L, 'Second click')$$, test.id('cdel_w1')), 'a second request deletes nothing more', 'already been deleted');
reset role;
select test.check((select status = 'REVOKED' and crm_deleted_by = test.id('cdel_hr') and crm_deleted_at is not null and crm_deletion_reason = 'Resigned; last day today'
                          and status_changed_by = test.id('cdel_hr')
                     from public.profiles where id = test.id('cdel_w1')), 'who, when and why are stored on the profile (reason trimmed)');
select test.check((select count(*) = 1 from public.audit_logs where action = 'CRM_PROFILE_DELETED' and entity_id = test.id('cdel_w1') and actor_id = test.id('cdel_hr')
                          and metadata ->> 'reason' = 'Resigned; last day today'), 'the deletion is audited once, with the actor and the reason');
-- history and work are kept, and available for reassignment
select test.check((select count(*) = 1 from public.attendance_records where profile_id = test.id('cdel_w1')), 'the attendance history is kept');
select test.check((select count(*) = 1 from public.work_tasks where assignee_id = test.id('cdel_w1') and title = 'Cdel open task'), 'the task is kept (not deleted, not given to anybody)');
select test.check((select count(*) = 1 from public.reassignment_queue where kind = 'TASK' and from_profile = test.id('cdel_w1') and resolved_at is null),
  'the task waits in the Reassignment Required queue');
select test.check((select count(*) = 1 from public.customers where owner_id = test.id('cdel_w1') and name = 'Cdel Lead Co'), 'the lead is kept with its owner history');
select test.check(exists (select 1 from public.notifications where recipient_id = test.id('dh_wab') and type = 'REASSIGNMENT_REQUIRED'),
  'the department''s managers are told about the queued work');

-- the deleted person: no role, no identity, nothing works
set role authenticated;
select test.login('cdel_w1');
select test.check(private.my_role() is null and private.my_id() is null, 'a deleted person has no role in the database, even with an unexpired token');
select test.must_fail($$select public.attendance_punch_in('cdel', null, null, null, null)$$, 'a deleted person cannot punch in');
select test.must_fail($$select public.attendance_punch_out('cdel', null, null, null, null)$$, 'a deleted person cannot punch out');
select test.must_fail($$select public.work_report_submit(gen_random_uuid())$$, 'a deleted person cannot submit a daily report');
select test.check((select count(*) = 0 from public.customers), 'a deleted person sees no customer or lead');
select test.check((select count(*) = 0 from public.work_tasks), 'a deleted person sees no task');
-- out of every active list
select test.login('cdel_hr');
select test.check(not exists (select 1 from jsonb_array_elements(public.hr_team_members_list('{"pageSize":200}') -> 'rows') r where r ->> 'profileId' = test.id('cdel_w1')::text),
  'the deleted person is not in HR Team Members (the active list) and not in its counts');
select test.login('th_wab');
select test.check(position(test.id('cdel_w2')::text in to_jsonb(public.my_team_members())::text) > 0
                  and position(test.id('cdel_w1')::text in to_jsonb(public.my_team_members())::text) = 0,
  'the Team Lead''s roster (task and lead assignment) offers the active colleague and not the deleted person');
-- every active Wabastore Department Head (which of them covers Sales depends on what earlier suites did): the deleted person is offered by none,
-- the active colleague by at least one
reset role;
create temp table cdel_dh_seen (dh uuid, offers_active boolean, offers_deleted boolean);
grant all on cdel_dh_seen to authenticated;
set role authenticated;
do $$
declare
  h uuid;
  v text;
begin
  for h in select p.id from public.profiles p where p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' and p.department_id = test.dept('wabastore') loop
    perform set_config('request.jwt.claims', json_build_object('sub', h, 'role', 'authenticated')::text, false);
    begin
      v := to_jsonb(public.task_direct_assignees())::text;
    exception when others then
      v := '';
    end;
    insert into cdel_dh_seen values (h, position(test.id('cdel_w2')::text in v) > 0, position(test.id('cdel_w1')::text in v) > 0);
  end loop;
end $$;
select test.check((select bool_or(offers_active) and not bool_or(offers_deleted) from cdel_dh_seen),
  'the Department Heads'' task assignment dropdown offers the active colleague and never the deleted person');
-- the head who covers these Sales members works their reassignment below
reset role;
insert into test.users (name, id) select 'cdel_sales_dh', dh from cdel_dh_seen where offers_active order by dh limit 1;
set role authenticated;
select test.login('cdel_sales_dh');
-- the work stays available to the managers: the lead is visible to the Department Head, the queued task is reassigned
select test.check((select count(*) = 1 from public.customers where name = 'Cdel Lead Co'), 'the deleted person''s lead stays visible to the Department Head for reassignment');
select public.reassignment_resolve((select (q ->> 'id')::uuid from jsonb_array_elements(public.reassignment_queue_list()) q
                                     where q ->> 'kind' = 'TASK' and q ->> 'from' = 'Cdel Waba One'), test.id('cdel_w2'));
reset role;
select test.check((select assignee_id = test.id('cdel_w2') from public.work_tasks where title = 'Cdel open task'), 'the Department Head reassigns the queued task to an active colleague');
set role authenticated;

-- ---------------------------------------------------------------------------
\echo '--- Super Admin and Department HR'
-- ---------------------------------------------------------------------------
select test.login('sa');
select test.check((select r ->> 'status' = 'REVOKED' from (select public.crm_profile_delete(test.id('cdel_d1'), 'Contract ended') as r) x),
  'the Super Admin deletes a profile in any department');
select test.login('cdel_dhr');
select test.check((select r ->> 'status' = 'REVOKED' from (select public.crm_profile_delete(test.id('cdel_d2'), 'Absconding') as r) x),
  'a Department HR deletes a member of their own department');

-- the Deleted CRM Profiles list
select test.check((select (l ->> 'total')::int = 2 and not (l -> 'rows')::text like '%' || test.id('cdel_w1') || '%'
                     from (select public.crm_deleted_profiles_list('{}') as l) x), 'a Department HR lists only their department''s deleted profiles');
select test.login('sa');
select test.check((select count(*) = 3 from jsonb_array_elements(public.crm_deleted_profiles_list('{"pageSize":200}') -> 'rows') r
                    where r ->> 'id' in (test.id('cdel_w1')::text, test.id('cdel_d1')::text, test.id('cdel_d2')::text)), 'the Super Admin lists every deleted profile');
select test.check((select r ->> 'deletedBy' = 'Cdel Authorised HR' and r ->> 'reason' = 'Resigned; last day today' and r ->> 'status' = 'REVOKED'
                          and r ->> 'deletedAt' is not null and r ->> 'employeeId' is not null and r ->> 'email' = 'cdel.w1@amuwa.com'
                     from jsonb_array_elements(public.crm_deleted_profiles_list('{"q":"cdel waba one"}') -> 'rows') r),
  'a row shows deleted by, when, the reason, the status and the employee ID (search by name)');
select test.check((select (public.crm_deleted_profiles_list(jsonb_build_object('departmentId', test.dept('digitree'), 'pageSize', 1)) ->> 'total')::int >= 2
                      and jsonb_array_length(public.crm_deleted_profiles_list(jsonb_build_object('departmentId', test.dept('digitree'), 'pageSize', 1)) -> 'rows') = 1),
  'the department filter and the page size work');
select test.check((select count(*) = 0 from jsonb_array_elements(public.crm_deleted_profiles_list('{"pageSize":200}') -> 'rows') r where r ->> 'id' = test.id('cdel_w2')::text),
  'an active employee is not in Deleted CRM Profiles');

-- a deleted profile cannot be restored by the managers who may change a status: only by the Super Admin / authorised HR
select test.login('cdel_sales_dh');
select test.must_fail(format($$select public.set_user_status(%L, 'ACTIVE', 'Restore attempt')$$, test.id('cdel_w1')),
  'the Department Head of the person cannot restore a deleted CRM profile', 'deleted by HR');
select test.login('sa');
select public.set_user_status(test.id('cdel_d1'), 'ACTIVE', 'Rejoined');
reset role;
select test.check((select status = 'ACTIVE' and crm_deleted_at is null and crm_deletion_reason is null from public.profiles where id = test.id('cdel_d1')),
  'the Super Admin restores a deleted profile: active again, the deletion stamp cleared');
select test.check(exists (select 1 from public.audit_logs where action = 'CRM_PROFILE_RESTORED' and entity_id = test.id('cdel_d1') and metadata ->> 'reason' = 'Contract ended'),
  'the restore is audited with the earlier deletion');
select test.check((select status = 'REVOKED' and crm_deleted_at is not null from public.profiles where id = test.id('cdel_w1')), 'the refused restore changed nothing');
set role authenticated;

-- the existing Intern / Employee switch of Team Members still works for the authorised HR member
select test.login('cdel_hr');
select public.hr_intern_set_type(test.id('cdel_w2')::text, 'INTERN');
select test.check((select r ->> 'memberType' = 'INTERN' from jsonb_array_elements(public.hr_team_members_list('{"pageSize":200}') -> 'rows') r where r ->> 'profileId' = test.id('cdel_w2')::text),
  'the member is an Intern after the Intern trigger');
select public.hr_intern_set_type(test.id('cdel_w2')::text, 'EMPLOYEE');
select test.check((select r ->> 'memberType' = 'EMPLOYEE' from jsonb_array_elements(public.hr_team_members_list('{"pageSize":200}') -> 'rows') r where r ->> 'profileId' = test.id('cdel_w2')::text),
  'the Employee trigger still works');

reset role;
select set_config('request.jwt.claims', '', false);
\echo '=== DELETE CRM PROFILE TESTS PASSED ==='

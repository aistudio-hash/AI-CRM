-- =============================================================================
-- Leave: a department's own HR (HR (Digitree)) decides the HR step for that department only (migration 20270623000100).
-- Runs after rls_test.sql. Own departments: dhl-a (with its HR team and an HR person) and dhl-b (another department, with its own HR person).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 147. Leave: the department HR decides the HR step for its own department'
reset role;
-- earlier suites re-run older migrations (hr_designations_test.sql: the designation trigger without Department HR). Load the current definitions of these
-- four functions from their migration; the whole file cannot run again here (later suites leave probation rows its older constraint refuses).
\set fn `sed -n '/^create or replace function private\.designation_problem(/,/^end \$\$;/p' supabase/migrations/20270223000100_department_hr_and_confirmation_email.sql`
:fn
\set fn `sed -n '/^create or replace function private\.tg_designation_sets_hr_sub_role(/,/^end \$\$;/p' supabase/migrations/20270223000100_department_hr_and_confirmation_email.sql`
:fn
\set fn `sed -n '/^create or replace function private\.tg_profile_keeps_hr_designation(/,/^end \$\$;/p' supabase/migrations/20270223000100_department_hr_and_confirmation_email.sql`
:fn
\set fn `sed -n '/^create or replace function private\.tg_profiles_default_dashboard(/,/^end \$\$;/p' supabase/migrations/20270223000100_department_hr_and_confirmation_email.sql`
:fn
\i supabase/migrations/20270623000100_department_hr_leave.sql
\i supabase/migrations/20270623000100_department_hr_leave.sql
select set_config('request.jwt.claims', '', false);
update public.leave_settings set workflow = 'MULTI_LEVEL';
insert into departments (slug, name) values ('dhl-a', 'DHL A'), ('dhl-b', 'DHL B');
insert into teams (department_id, name, division)
select d.id, t.n, t.v::public.team_division from departments d cross join (values ('Support', 'SUPPORT'), ('Dept HR', 'GENERAL')) t (n, v) where d.slug in ('dhl-a', 'dhl-b');
create or replace function test.dhlmk(p_name text, p_role text, p_dept text, p_team text default null, p_by text default 'sa') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'dhl.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'DHL ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id(p_by), 'provisioned_role', p_role,
      'provisioned_department_id', test.dept(p_dept), 'provisioned_team_id', case when p_team is null then null else test.team(p_dept, p_team) end)))
$$;
grant execute on all functions in schema test to anon, authenticated;
select test.dhlmk('dhl_dh', 'DEPARTMENT_HEAD', 'dhl-a');
select test.dhlmk('dhl_l', 'TEAM_HEAD', 'dhl-a', 'Support');
select test.dhlmk('dhl_m', 'TEAM_MEMBER', 'dhl-a', 'Support', 'dhl_l');
select test.dhlmk('dhl_hr', 'TEAM_MEMBER', 'dhl-a', 'Dept HR');
select test.dhlmk('dhl_bdh', 'DEPARTMENT_HEAD', 'dhl-b');
select test.dhlmk('dhl_bl', 'TEAM_HEAD', 'dhl-b', 'Support');
select test.dhlmk('dhl_bhr', 'TEAM_MEMBER', 'dhl-b', 'Dept HR');
reset role;
select set_config('request.jwt.claims', '', false);
insert into employee_personal_details (profile_id, designation) values (test.id('dhl_hr'), 'Department HR'), (test.id('dhl_bhr'), 'Department HR')
on conflict (profile_id) do update set designation = excluded.designation;
select test.check((select count(*) = 2 from profiles where id in (test.id('dhl_hr'), test.id('dhl_bhr')) and hr_sub_role = 'HR_DEPARTMENT'), 'fixture: each department has its own HR');
create temp table dhl (k text primary key, v uuid);
grant all on dhl to authenticated;
create or replace function pg_temp.ask(p_who text, p_key text, p_days int) returns void language plpgsql as $$
begin
  perform test.login(p_who);
  insert into dhl select p_key, (submit_leave_request('FULL_DAY', current_date + p_days, current_date + p_days, null, 'Personal work') ->> 'id')::uuid;
end $$;
create or replace function pg_temp.rid(p_key text) returns uuid language sql as $$ select v from dhl where k = p_key $$;
create or replace function pg_temp.status(p_key text) returns text language sql security definer as $$ select status from public.leave_requests where id = (select v from dhl where k = p_key) $$;
-- the signed-in person's "To review" list holds this request
create or replace function pg_temp.waits(p_key text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(leave_requests_to_review() -> 'awaiting') x where (x ->> 'id')::uuid = pg_temp.rid(p_key))
$$;

set role authenticated;
select pg_temp.ask('dhl_m', 'm', 200);
select pg_temp.ask('dhl_m', 'm2', 210);
select pg_temp.ask('dhl_m', 'm3', 220);
select pg_temp.ask('dhl_l', 'l', 200);
select pg_temp.ask('dhl_dh', 'dh', 200);
select pg_temp.ask('dhl_bl', 'bl', 200);
select pg_temp.ask('dhl_hr', 'own', 200);

\echo '   the order stays: HR comes last'
select test.login('dhl_hr');
select test.check((leave_requests_to_review() ->> 'canReview')::boolean, 'the department HR has the "To review" list');
select test.check(not (leave_requests_to_review() ->> 'canReviewAsHr')::boolean, 'and is still not company-wide HR');
select test.check(not pg_temp.waits('m') and not pg_temp.waits('l'), 'nothing waits for them before the Team Lead and the Department Head decided');
select test.must_fail($$select decide_leave(pg_temp.rid('m'), 'APPROVE', null)$$, 'nor can they approve it early', 'NOT_FOUND');
select test.login('dhl_l');
select decide_leave(pg_temp.rid(k), 'APPROVE', null) from dhl where k in ('m', 'm2', 'm3');
select test.login('dhl_dh');
select decide_leave(pg_temp.rid(k), 'APPROVE', null) from dhl where k in ('m', 'm2', 'm3', 'l');
select test.login('dhl_bdh');
select decide_leave(pg_temp.rid('bl'), 'APPROVE', null);

\echo '   the HR step: their own department'
select test.login('dhl_hr');
select test.check(pg_temp.waits('m') and pg_temp.waits('m2') and pg_temp.waits('l'), 'now the Team Member''s and the Team Lead''s requests wait for the department HR');
select test.must_fail($$select decide_leave(pg_temp.rid('m2'), 'REJECT', '')$$, 'a rejection needs a reason', 'VALIDATION_ERROR');
select test.check((decide_leave(pg_temp.rid('m'), 'APPROVE', null) -> 'hr' ->> 'name') = 'DHL hr' and pg_temp.status('m') = 'APPROVED', 'they give the final approval, in their own name');
select test.check((decide_leave(pg_temp.rid('m2'), 'REJECT', 'Too many people away') ->> 'status') = 'REJECTED_BY_HR', 'they can reject with a reason');
select test.must_fail($$select decide_leave(pg_temp.rid('m'), 'REJECT', 'Changed my mind')$$, 'a decided request is not decided again', 'CONFLICT');
select test.check((select count(*) = 2 from jsonb_array_elements(leave_requests_to_review() -> 'decided')), 'they see the two requests they decided, and no others');

\echo '   refused: another department, the Department Head, their own'
select test.check(not pg_temp.waits('bl') and not pg_temp.waits('dh') and not pg_temp.waits('own'), 'none of these waits for them');
select test.must_fail($$select decide_leave(pg_temp.rid('bl'), 'APPROVE', null)$$, 'another department''s request cannot be decided by its id', 'NOT_FOUND');
select test.must_fail($$select decide_leave(pg_temp.rid('dh'), 'APPROVE', null)$$, 'nor their Department Head''s: the company''s HR decides it', 'NOT_FOUND');
select test.must_fail($$select decide_leave(pg_temp.rid('own'), 'APPROVE', null)$$, 'nor their own', 'FORBIDDEN');
select set_config('request.headers', json_build_object('x-active-department', test.dept('dhl-b'))::text, false);
select test.must_fail($$select decide_leave(pg_temp.rid('bl'), 'APPROVE', null)$$, 'a department header is not a way in', 'NOT_FOUND');
select set_config('request.headers', '', false);
select test.must_fail($$select hr_paid_leave_balances(null)$$, 'the paid leave register stays closed', 'FORBIDDEN');
select test.login('dhl_bhr');
select test.check(pg_temp.waits('bl') and not pg_temp.waits('m3') and not pg_temp.waits('l'), 'the other department''s HR sees its own requests only');
select test.login('dhl_m');
select test.check(not (leave_requests_to_review() ->> 'canReview')::boolean, 'an ordinary Team Member still has no review list');

\echo '   the company HR keeps every department'
select test.login('hr_head');
select test.check(pg_temp.waits('m3') and pg_temp.waits('l') and pg_temp.waits('bl') and pg_temp.waits('dh'), 'the company HR still sees them all, the Department Head''s too');
select test.check((decide_leave(pg_temp.rid('m3'), 'APPROVE', null) ->> 'status') = 'APPROVED', 'and can still decide a request of that department');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('dhl_hr') and entity_id = pg_temp.rid('l') and type = 'LEAVE_AWAITING_HR'), 'the department HR is told when a request reaches them');
select test.check((select count(*) = 0 from notifications where recipient_id = test.id('dhl_hr') and entity_id in (pg_temp.rid('bl'), pg_temp.rid('dh'))), 'and not about another department or the Department Head');

\echo '   losing the designation, or moving away, ends it at once'
update employee_personal_details set designation = 'Team Member' where profile_id = test.id('dhl_hr');
set role authenticated;
select test.login('dhl_hr');
select test.check(not pg_temp.waits('l') and not (leave_requests_to_review() ->> 'canReview')::boolean, 'without the designation nothing waits for them');
select test.must_fail($$select decide_leave(pg_temp.rid('l'), 'APPROVE', null)$$, 'and they can no longer decide', 'NOT_FOUND');
reset role;
select set_config('request.jwt.claims', '', false);
update employee_personal_details set designation = 'Department HR' where profile_id = test.id('dhl_hr');
update profiles set department_id = test.dept('dhl-b'), team_id = test.team('dhl-b', 'Support') where id = test.id('dhl_l');
set role authenticated;
select test.login('dhl_hr');
select test.check(not pg_temp.waits('l'), 'an employee who moved to another department is no longer theirs');
reset role;
select set_config('request.jwt.claims', '', false);

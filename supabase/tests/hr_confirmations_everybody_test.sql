-- Employee Confirmations shows everybody (20270716000100): HR's own row, employees without a record, decided ones, and reopening after a reactivation.
-- Uses the people of hr_review_cycles_test.sql; everything is rolled back.
\set ON_ERROR_STOP 1
\i supabase/migrations/20270716000100_hr_confirmations_everybody.sql
\i supabase/migrations/20270716000100_hr_confirmations_everybody.sql
begin;
create or replace function test.crow(p_name text, p_filters jsonb default '{"type":"PROBATION"}') returns jsonb language sql as
  $$ select r from jsonb_array_elements(hr_reviews_list(p_filters) -> 'rows') r where r ->> 'profileId' = test.id(p_name)::text $$;
create or replace function test.cwithout(p_name text, p_filters jsonb default '{"type":"PROBATION"}') returns jsonb language sql as
  $$ select r from jsonb_array_elements(hr_reviews_list(p_filters) -> 'withoutRecord') r where r ->> 'profileId' = test.id(p_name)::text $$;
grant execute on all functions in schema test to authenticated;
delete from hr_probation_cycles where profile_id in (test.id('rv_hrtm'), test.id('rv_up'), test.id('rv_late'), test.id('rv_gap'));
insert into employee_personal_details (profile_id, joining_date)
  values (test.id('rv_hrtm'), private.hr_today() - 150), (test.id('rv_up'), private.hr_today() - 900), (test.id('rv_gap'), private.hr_today() - 60)
  on conflict (profile_id) do update set joining_date = excluded.joining_date;
delete from employee_personal_details where profile_id = test.id('rv_late');
update hr_employees set joining_date = null where profile_id = test.id('rv_late');

set role authenticated;
select test.login('rv_hrtm');
select test.check(test.cwithout('rv_up') ->> 'reason' = 'JOINED_EARLIER' and test.cwithout('rv_late') ->> 'reason' = 'NO_JOINING_DATE' and test.cwithout('rv_gap') ->> 'reason' = 'NOT_OPENED_YET',
  'HR sees every active employee without a record, with the reason');
select test.check(test.cwithout('rv_left') is null, 'not the ones who left');
select test.check(jsonb_array_length(hr_reviews_list('{"type":"INTERNSHIP"}') -> 'withoutRecord') = 0, 'and not on Internship Reviews');
select test.check(test.cwithout('rv_up', '{"type":"PROBATION","status":"NO_RECORD"}') is not null and jsonb_array_length(hr_reviews_list('{"type":"PROBATION","status":"NO_RECORD"}') -> 'rows') = 0
                  and test.cwithout('rv_up', '{"type":"PROBATION","window":"OVERDUE"}') is null
                  and test.cwithout('rv_up', jsonb_build_object('type', 'PROBATION', 'departmentId', test.dept('wabastore'))) is null, 'the filters apply to them');
reset role;
select private.rv_open_cycles(private.hr_today());
select test.check(not exists (select 1 from hr_probation_cycles where profile_id = test.id('rv_up')), 'no record is created for somebody who joined long ago (so no overdue reminders)');

set role authenticated;
select test.login('rv_hrtm');
select test.check((test.crow('rv_hrtm') ->> 'self')::boolean and test.crow('rv_gap') -> 'self' is null, 'an HR member sees their own confirmation in the list, marked as theirs');
select test.must_fail($$select hr_review_detail(test.cyc('rv_hrtm'))$$, 'they still cannot open it', 'not found');
select test.must_fail($$select hr_review_confirm(test.cyc('rv_hrtm'))$$, 'nor confirm themselves', 'not found');
select test.must_fail($$select hr_confirm_probation(test.cyc('rv_hrtm'))$$, 'nor through the old Confirm', 'forbidden');
select test.must_fail($$select hr_review_extend(test.cyc('rv_hrtm'), 30, null, 'x', null)$$, 'nor extend it', 'not found');
select test.login('rv_gap');
select test.check(jsonb_array_length(hr_reviews_list() -> 'rows') = 0 and jsonb_array_length(hr_reviews_list() -> 'withoutRecord') = 0, 'an employee outside HR still sees nobody, not even themselves');
select test.login('dh_wab');
select test.check(jsonb_array_length(hr_reviews_list() -> 'withoutRecord') = 0, 'nor does a Department Head get the list of the others');
select test.login('rv_recr');
select test.check(jsonb_array_length(hr_reviews_list() -> 'withoutRecord') = 0, 'nor an HR Recruiter');
reset role;

-- deactivated and back: open again; what a person closed stays closed
update hr_probation_cycles set status = 'DISMISSED', decision_note = 'Closed automatically: the employee is no longer active.' where id = test.cyc('rv_gap');
select private.rv_open_cycles(private.hr_today());
select test.check((select status = 'PENDING' and decision_note is null from hr_probation_cycles where id = test.cyc('rv_gap')), 'a reactivated employee''s confirmation is open again');
update hr_probation_cycles set status = 'DISMISSED', decision_note = 'Not needed', approved_by = test.id('rv_hrtm') where id = test.cyc('rv_gap');
select private.rv_open_cycles(private.hr_today());
select test.check((select status = 'DISMISSED' from hr_probation_cycles where id = test.cyc('rv_gap')), 'one that HR closed stays closed');
update profiles set status = 'REVOKED' where id = test.id('rv_gap');
update hr_probation_cycles set approved_by = null, decision_note = 'Closed automatically: the employee is no longer active.' where id = test.cyc('rv_gap');
select private.rv_open_cycles(private.hr_today());
select test.check((select status = 'DISMISSED' from hr_probation_cycles where id = test.cyc('rv_gap')), 'and somebody still inactive stays closed');

-- decided long ago: still listed
update hr_probation_cycles set status = 'APPROVED', approved_by = test.id('rv_hrtm'), approved_at = now() - interval '300 days', updated_at = now() - interval '300 days' where id = test.cyc('rv_hrtm');
select test.as_id((select id from profiles where role = 'SUPER_ADMIN' limit 1));
select test.check(test.crow('rv_hrtm') ->> 'status' = 'APPROVED' and test.cwithout('rv_hrtm') is null, 'a confirmation decided more than 180 days ago stays in the list');
rollback;
\echo '=== HR CONFIRMATIONS EVERYBODY TESTS PASSED ==='

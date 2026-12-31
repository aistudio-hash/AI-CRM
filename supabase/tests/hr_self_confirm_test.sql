-- A named HR member may confirm themselves (20270717000100). Uses the people of hr_review_cycles_test.sql; everything is rolled back.
\set ON_ERROR_STOP 1
\i supabase/migrations/20270717000100_hr_self_confirm.sql
\i supabase/migrations/20270717000100_hr_self_confirm.sql
begin;
delete from hr_probation_cycles where profile_id in (test.id('rv_hrtm'), test.id('rv_up'));
insert into hr_probation_cycles (employee_key, profile_id, employee_name, employee_email, employee_code, department_id, department_name, joining_date, probation_end, original_end, period_months, cycle_type)
  select p.id::text, p.id, p.full_name, p.email, 'EMP-T', p.department_id, 'x', private.hr_today() - 171, private.hr_today() + 11, private.hr_today() + 11, 6, 'PROBATION'
    from profiles p where p.id in (test.id('rv_hrtm'), test.id('rv_up'));
create or replace function test.own() returns jsonb language sql as
  $$ select r from jsonb_array_elements(hr_reviews_list('{"type":"PROBATION"}') -> 'rows') r where (r ->> 'self')::boolean $$;
create or replace function test.mine(p text) returns uuid language sql stable security definer as
  $$ select id from hr_probation_cycles where profile_id = test.id(p) and employee_code = 'EMP-T' $$;
grant execute on all functions in schema test to authenticated;

set role authenticated;
select test.login('rv_hrtm');
select test.must_fail($$select * from hr_self_confirmers$$, 'the list cannot be read', 'permission denied');
select test.must_fail($$insert into hr_self_confirmers values (auth.uid())$$, 'nor can anybody add themselves', 'permission denied');
reset role;
update hr_probation_cycles set probation_end = private.hr_today() + 1 where id in (test.mine('rv_hrtm'), test.mine('rv_up'));
set role authenticated;
select test.check(not (test.own() ->> 'canSelfConfirm')::boolean, 'an HR member who is not named is not offered Confirm on their own row');
select test.must_fail($$select hr_review_confirm(test.mine('rv_hrtm'))$$, 'and is refused', 'not found');
select test.must_fail($$select hr_confirm_probation(test.mine('rv_hrtm'))$$, 'also through the old Confirm', 'forbidden');
reset role;

insert into hr_self_confirmers (profile_id) values (test.id('rv_hrtm')), (test.id('rv_up'));
set role authenticated;
select test.login('rv_up');
select test.must_fail($$select hr_review_confirm(test.mine('rv_up'))$$, 'somebody outside HR cannot, even if named by mistake', 'not found');
select test.login('rv_hrtm');
select test.check((test.own() ->> 'canSelfConfirm')::boolean, 'named and due: Confirm is offered');
reset role;
update hr_probation_cycles set probation_end = private.hr_today() + 11 where id = test.mine('rv_hrtm');
set role authenticated;
select test.must_fail($$select hr_review_confirm(test.mine('rv_hrtm'))$$, 'more than 10 days early: refused', 'not found');
reset role;
update hr_probation_cycles set probation_end = private.hr_today() + 1, status = 'ON_HOLD' where id = test.mine('rv_hrtm');
set role authenticated;
select test.must_fail($$select hr_review_confirm(test.mine('rv_hrtm'))$$, 'put on hold by HR: refused', 'not found');
reset role;
update hr_probation_cycles set status = 'PENDING' where id = test.mine('rv_hrtm');
set role authenticated;
select test.must_fail($$select hr_review_detail(test.mine('rv_hrtm'))$$, 'their own review stays closed to them', 'not found');
select test.must_fail($$select hr_review_extend(test.mine('rv_hrtm'), 30, null, 'More time', null)$$, 'and cannot be extended by them', 'not found');
select test.must_fail($$select hr_review_decide(test.mine('rv_hrtm'), '{"decision":"CONFIRM"}')$$, 'nor decided in the review', 'not found');
select test.check((select j ->> 'status' = 'CONFIRMING' and (j ->> 'self')::boolean and not j ? 'evaluations' from (select hr_review_confirm(test.mine('rv_hrtm')) as j offset 0) x),
  'they confirm themselves; the answer is their row, not the review');
select test.check((hr_review_confirm(test.mine('rv_hrtm')) ->> 'duplicate')::boolean, 'pressed twice: nothing more happens');
reset role;
select test.check((select approved_by = test.id('rv_hrtm') and decision_reason = 'Self-confirmed.' from hr_probation_cycles where id = test.mine('rv_hrtm'))
  and (select count(*) = 1 and bool_and((details ->> 'selfConfirmed')::boolean) from hr_review_decisions where cycle_id = test.mine('rv_hrtm')), 'recorded once, as self-confirmed');
select test.check((select count(*) >= 1 from hr_email_events where cycle_id = test.mine('rv_hrtm') and kind = 'CONFIRMATION_HR' and recipient_email <> (select lower(email) from profiles where id = test.id('rv_hrtm'))),
  'the other HR members are told');
rollback;
\echo '=== HR SELF CONFIRM TESTS PASSED ==='

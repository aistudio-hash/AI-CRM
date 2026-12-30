-- =============================================================================
-- Telecaller weekly performance (20270312000300): call attribution through the mappings, duplicate provider rows, working-day adjusted targets
-- (leave, half day, holiday, midweek joining), missing target / mapping / sync, categories, preliminary -> final, recalculation, the review policy
-- (off by default), automatic review meetings (one per concern), pending scheduling, reports, improvement plans and who sees what (each role's
-- scope: Telecaller, Team Lead, Department Head, CEO, HR), the list filters, target history and the review / plan functions of the API.
-- Dates: the week of Monday 2 Nov 2026 (in the past for the test clock).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 142. Telecaller weekly performance'
reset role;
-- the older migration below knows fewer e-mail kinds: take out what the day-before reminders (20270713000100) queued in other suites
delete from hr_email_events where kind in ('BIRTHDAY_REMINDER_HR', 'ANNIVERSARY_REMINDER_HR');
\i supabase/migrations/20270312000100_employee_review_cycles.sql
-- ... and the HR-only confirmation (20270321000100) that replaces some of those functions, so the latest definitions are tested
\i supabase/migrations/20270321000100_hr_only_employee_confirmation.sql
-- ... and the HR team's Confirm (20270420000100), the latest definition of the confirmation functions
\i supabase/migrations/20270420000100_hr_team_can_confirm_employees.sql
\i supabase/migrations/20270312000200_attendance_statement.sql
\i supabase/migrations/20270312000300_telecaller_performance.sql
\i supabase/migrations/20270312000300_telecaller_performance.sql
-- 10 Dec 2026: the HR Assistant (every HR member who is not a Recruiter) has the HR Head's powers
\i supabase/migrations/20270427000100_hr_assistant_has_hr_head_powers.sql
\i supabase/migrations/20270427000100_hr_assistant_has_hr_head_powers.sql
-- 10 Dec 2026: without an HR Head the HR Assistant is the HR reviewer
\i supabase/migrations/20270428000200_hr_reviewer_without_head.sql
\i supabase/migrations/20270428000200_hr_reviewer_without_head.sql

do $$
begin
  if not exists (select 1 from test.users where name = 'tp_a') then
    perform test.create_auth_user(n, n || '@tp.example', jsonb_build_object('full_name', 'TP ' || upper(replace(n, 'tp_', ''))),
      jsonb_build_object('provisioned_by', test.id('th_wbx'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('whatsbox', 'Sales')))
      from unnest(array['tp_a', 'tp_b', 'tp_c', 'tp_d', 'tp_new']) n;
  end if;
end $$;
update profiles set status = 'ACTIVE', sales_sub_role = 'TELECALLER' where id in (select id from test.users where name like 'tp\_%');
delete from employee_personal_details where profile_id in (select id from test.users where name like 'tp\_%');
insert into employee_personal_details (profile_id, joining_date) select id, date '2026-01-01' from test.users where name in ('tp_a', 'tp_b', 'tp_c', 'tp_d');
insert into employee_personal_details (profile_id, joining_date) values (test.id('tp_new'), date '2026-11-05');   -- joined on the Thursday
-- a re-run starts clean (the review meetings, invitations, reports and plans of an earlier run)
delete from meetings where source_type = 'performance_review'
   and (source_id in (select w.id from telecaller_weekly_performance w where w.profile_id in (select id from test.users where name like 'tp\_%'))
     or not exists (select 1 from telecaller_weekly_performance w where w.id = meetings.source_id));
delete from hr_email_events where kind = 'PERFORMANCE_REVIEW_MEETING' and profile_id in (select id from test.users where name like 'tp\_%');
delete from performance_improvement_plans where profile_id in (select id from test.users where name like 'tp\_%');
delete from performance_review_reports where profile_id in (select id from test.users where name like 'tp\_%');
-- an earlier run that stopped half-way may have left the automatic reviews switched on
update telecaller_review_policy set enabled = false, approved_at = null, approved_by = null where id;
delete from telecaller_weekly_performance where profile_id in (select id from test.users where name like 'tp\_%');
delete from telecaller_targets where department_id = test.dept('whatsbox') or profile_id in (select id from test.users where name like 'tp\_%');
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_TPTEST';
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('TP', 'CROCODIAL_TOKEN_TPTEST', true, 'Asia/Kolkata');
create temp table tpc as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_TPTEST';
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select (select id from tpc), x.ext, x.n, test.id(x.n), test.dept('whatsbox'), 'SALES', 'APPROVED', timestamptz '2026-11-01', timestamptz '2026-11-01'
  from (values (701, 'tp_a'), (702, 'tp_b'), (703, 'tp_new'), (705, 'tp_d')) x(ext, n);
-- tp_c has no mapping. A call by the unmapped Crocodial user 799 is nobody's.
delete from office_holidays where day = date '2026-11-06';
delete from leave_requests where employee_id in (test.id('tp_a'), test.id('tp_b'));
-- tp_b: one full day of approved leave (Tue) and a half day (Wed afternoon); Fri 6 Nov is a holiday for everyone
insert into leave_requests (employee_id, department_id, leave_type, start_date, end_date, half_day_shift, reason, status) values
  (test.id('tp_b'), test.dept('whatsbox'), 'FULL_DAY', date '2026-11-03', date '2026-11-03', null, 'Family function', 'APPROVED'),
  (test.id('tp_b'), test.dept('whatsbox'), 'HALF_DAY', date '2026-11-04', date '2026-11-04', 'AFTERNOON', 'Bank work', 'APPROVED');
insert into office_holidays (day, name) values (date '2026-11-06', 'TP Holiday');
-- calls: tp_a 400 outgoing in the week (300 connected), 5 incoming; one provider call stored once even if read twice (the key is the provider id)
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7000000 + g, 701, '+91 98' || lpad((g % 150)::text, 8, '0'), 'outgoing', timestamptz '2026-11-02 10:30+05:30' + (g % 5) * interval '1 day' + (g % 300) * interval '1 minute',
       case when g <= 300 then 120 else 0 end, g <= 300
  from generate_series(1, 400) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7100000 + g, 701, '+91 99' || lpad(g::text, 8, '0'), 'incoming', timestamptz '2026-11-03 12:00+05:30', 60, true from generate_series(1, 5) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7200000 + g, 702, '+91 97' || lpad(g::text, 8, '0'), 'outgoing', timestamptz '2026-11-02 11:00+05:30', 90, true from generate_series(1, 210) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7300000 + g, 799, '+91 96' || lpad(g::text, 8, '0'), 'outgoing', timestamptz '2026-11-02 11:00+05:30', 90, true from generate_series(1, 50) g;
-- a call that Crocodial no longer returns does not count
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected, missing_since)
values ((select id from tpc), 7400001, 701, '+91 9500000001', 'outgoing', timestamptz '2026-11-02 12:00+05:30', 30, true, now());
-- tp_d: calls, but the call logs were not synchronised after the week
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7500000 + g, 705, '+91 94' || lpad(g::text, 8, '0'), 'outgoing', timestamptz '2026-11-02 11:00+05:30', 90, true from generate_series(1, 20) g;
-- tp_new: 60 calls on Thu and Fri
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7600000 + g, 703, '+91 93' || lpad(g::text, 8, '0'), 'outgoing', timestamptz '2026-11-05 11:00+05:30', 90, true from generate_series(1, 60) g;
delete from crocodial_sync_state where connection_id = (select id from tpc);
insert into crocodial_sync_state (connection_id, resource, last_ok_at, last_run_at) values ((select id from tpc), 'call-logs', timestamptz '2026-11-09 09:00+05:30', now());

create or replace function test.wk(p text) returns public.telecaller_weekly_performance language sql security definer as
  $$ select * from telecaller_weekly_performance where profile_id = test.id(p) and week_start = date '2026-11-02' $$;
create or replace function test.open_plan(p text) returns uuid language sql security definer as
  $$ select id from performance_improvement_plans where profile_id = test.id(p) and status = 'OPEN' limit 1 $$;
-- the weekly run is the service's, with nobody signed in
create or replace function test.tcrun(p date) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', false);
  return tc_weekly_run(p);
end $$;
grant execute on all functions in schema test to authenticated;

\echo '   no target: not evaluated (never low)'
select private.tc_compute_week(test.id('tp_a'), date '2026-11-02');
select test.check((test.wk('tp_a')).category = 'NOT_EVALUATED' and (test.wk('tp_a')).reason = 'No call target configured.', 'without a target the week is "Not evaluated"');

\echo '   targets'
set role authenticated;
select test.login('tm_c');
select test.must_fail($$select tc_target_set(jsonb_build_object('scopeType', 'DEPARTMENT', 'departmentId', test.dept('whatsbox'), 'dailyCalls', 100, 'effectiveFrom', '2026-10-01'))$$,
  'a member cannot set targets', 'FORBIDDEN');
select test.login('dh_wbx');
select test.check(jsonb_array_length(tc_target_set(jsonb_build_object('scopeType', 'DEPARTMENT', 'departmentId', test.dept('whatsbox'), 'dailyCalls', 100, 'effectiveFrom', '2026-10-01'))) >= 1,
  'the Department Head sets the department''s daily target (100 calls)');
select test.check(jsonb_array_length(tc_target_set(jsonb_build_object('scopeType', 'EMPLOYEE', 'profileId', test.id('tp_d'), 'dailyCalls', 50, 'effectiveFrom', '2026-10-01', 'note', 'New process'))) >= 2,
  'and an employee-specific override');
reset role;
select private.tc_compute_week(test.id('tp_a'), date '2026-11-02');
select test.check((test.wk('tp_a')).category = 'NOT_EVALUATED' and (test.wk('tp_a')).status = 'FINAL',
  'a week finalised before the target existed keeps its result: a new target does not rewrite it without an authorised recalculation');
-- the rest of the test: the targets were in place before the week was calculated
delete from telecaller_weekly_performance where week_start = date '2026-11-02';
select private.tc_compute_week(test.id(n), date '2026-11-02') from unnest(array['tp_a', 'tp_b', 'tp_c', 'tp_d', 'tp_new']) n;

\echo '   attribution and counting'
select test.check((test.wk('tp_a')).actual_calls = 400 and (test.wk('tp_a')).connected_calls = 300 and (test.wk('tp_a')).not_connected_calls = 100
                    and (test.wk('tp_a')).incoming_calls = 5 and (test.wk('tp_a')).unique_contacts = 150 and (test.wk('tp_a')).talk_seconds = 36000,
  'only outgoing calls count (400; 300 connected, 100 not); incoming are separate; a call missing at the source is not counted; unique contacts');
select test.check((test.wk('tp_b')).actual_calls = 210, 'each Telecaller gets only the calls of their own mapped Crocodial account');
select test.check(not exists (select 1 from telecaller_weekly_performance w where w.actual_calls = 50 and w.week_start = date '2026-11-02'), 'calls of an unmapped Crocodial user are nobody''s');

\echo '   working-day adjusted targets'
-- Mon-Sat working (6), Fri holiday -> 5 scheduled days
select test.check((test.wk('tp_a')).scheduled_days = 5 and (test.wk('tp_a')).eligible_days = 5 and (test.wk('tp_a')).adjusted_target = 500
                    and (test.wk('tp_a')).achievement = 80.0 and (test.wk('tp_a')).category = 'ON_TRACK',
  'a holiday is not a working day: 5 days x 100 = 500; 400 calls = 80% (on track)');
select test.check((test.wk('tp_b')).eligible_days = 3.5 and (test.wk('tp_b')).adjusted_target = 350 and (test.wk('tp_b')).achievement = 60.0
                    and (test.wk('tp_b')).category = 'LOW_PERFORMANCE',
  'approved leave lowers the target (1 day, and half a day): 3.5 x 100 = 350; 210 calls = 60%');
select test.check((test.wk('tp_new')).eligible_days = 2 and (test.wk('tp_new')).adjusted_target = 200 and (test.wk('tp_new')).achievement = 30.0
                    and (test.wk('tp_new')).category = 'INSUFFICIENT_DATA',
  'a midweek joiner is judged on the days after joining (2 days = 200); below the minimum working days: insufficient data, not low');
select test.check((test.wk('tp_c')).category = 'NOT_EVALUATED' and (test.wk('tp_c')).reason = 'No approved Crocodial mapping for the whole week.', 'no mapping: not evaluated');
select test.check((test.wk('tp_a')).breakdown ->> 'formula' = '100 daily x 5 eligible days', 'the calculation is shown');

\echo '   sync, preliminary and final'
select test.check((test.wk('tp_a')).status = 'FINAL' and (test.wk('tp_a')).data_complete, 'synchronised after the week: FINAL');
-- tp_d's week is calculated (for the first time) while the last call-log read is from before the week ended
delete from telecaller_weekly_performance where profile_id = test.id('tp_d') and week_start = date '2026-11-02';
update crocodial_sync_state set last_ok_at = timestamptz '2026-11-08 12:00+05:30' where connection_id = (select id from tpc);
select private.tc_compute_week(test.id('tp_d'), date '2026-11-02');
select test.check((test.wk('tp_d')).category = 'SYNC_PENDING' and (test.wk('tp_d')).status = 'PRELIMINARY',
  'call logs not synchronised after the week: sync pending, preliminary (never low)');
select test.check((test.wk('tp_a')).status = 'FINAL' and (test.wk('tp_a')).actual_calls = 400, 'a FINAL week is not recalculated by later runs');
update crocodial_sync_state set last_ok_at = timestamptz '2026-11-09 09:00+05:30' where connection_id = (select id from tpc);
-- a late provider row arrives for tp_a after the week was finalised
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, phone_number, call_type, call_at, duration_seconds, connected)
select (select id from tpc), 7700000 + g, 701, '+91 92' || lpad(g::text, 8, '0'), 'outgoing', timestamptz '2026-11-04 15:00+05:30', 60, true from generate_series(1, 100) g;
select private.tc_compute_week(test.id('tp_a'), date '2026-11-02');
select test.check((test.wk('tp_a')).actual_calls = 400, 'late call rows do not change a finalised week by themselves');
set role authenticated;
select test.login('tm_c');
select test.must_fail($$select tc_recalculate((test.wk('tp_a')).id, 'late call logs')$$, 'a member cannot recalculate', 'not found|FORBIDDEN');
select test.login('dh_wbx');
select test.must_fail($$select tc_recalculate((test.wk('tp_a')).id, 'x')$$, 'a reason is required', 'Say why');
select test.check((tc_recalculate((test.wk('tp_a')).id, 'Late call logs from Crocodial') ->> 'actualCalls')::int = 500, 'an authorised recalculation takes the late calls (500 = 100%)');
reset role;
select test.check((select count(*) = 1 and bool_and((before ->> 'actualCalls')::int = 400 and (after ->> 'actualCalls')::int = 500) from telecaller_performance_recalcs
                    where performance_id = (test.wk('tp_a')).id), 'the recalculation is kept with before / after and the reason');
select test.check((test.wk('tp_a')).category = 'TARGET_ACHIEVED' and (test.wk('tp_a')).achievement = 100.0, 'achievement is not capped; 100% = target achieved');

\echo '   reviews: off until approved, then one per concern'
update telecaller_weekly_performance set review_status = 'NONE', meeting_id = null where week_start = date '2026-11-02';
select test.tcrun(date '2026-11-10');
select test.check((test.wk('tp_b')).review_status = 'NONE' and not exists (select 1 from meetings where source_type = 'performance_review'),
  'with the policy not approved, no review meeting is created');
set role authenticated;
select test.login('dh_wbx');
select test.must_fail($$select tc_policy_set('{"enabled":true}')$$, 'a Department Head does not approve the policy', 'FORBIDDEN');
select test.login('hr_head');
select test.must_fail($$select tc_policy_set('{"achievedPct":60,"onTrackPct":80}')$$, 'thresholds must go down', 'must go down');
select test.check((tc_policy_set('{"enabled":true,"reviewBelowPct":70,"minWorkingDays":3,"consecutiveWeeks":1,"inviteTeamLead":true}') ->> 'approved_by')::uuid = test.id('hr_head'),
  'the HR Department Head approves the thresholds and switches the reviews on');
reset role;
delete from meeting_availability where host_id = test.id('hr_head');
select test.tcrun(date '2026-11-10');
select test.check((test.wk('tp_b')).review_status = 'SCHEDULED' and (test.wk('tp_b')).meeting_id is not null and (test.wk('tp_b')).review_reason like 'Achievement 60.0%%',
  'a final week below the threshold gets a review meeting');
select test.check((select m.kind = 'HR_MEETING' and m.host_id = test.id('hr_head') and m.title = 'Performance Review Meeting — TP B' and m.status = 'SCHEDULED'
                      and m.description like '%Adjusted Weekly Target: 350%' and m.description not ilike '%low perform%'
                      and exists (select 1 from meeting_attendees a where a.meeting_id = m.id and a.profile_id = test.id('tp_b') and a.role = 'REQUIRED')
                     from meetings m where m.id = (test.wk('tp_b')).meeting_id),
  'in the existing meetings engine: HR hosts, the Telecaller is required, the figures are in the description, no "low performer" label');
select test.check((select count(*) = 1 from meeting_attendees a join meetings m on m.id = a.meeting_id where m.id = (test.wk('tp_b')).meeting_id and a.role = 'OPTIONAL'
                     and a.profile_id = private.direct_lead_of(test.id('tp_b'))) or private.direct_lead_of(test.id('tp_b')) is null, 'the Team Lead is invited (policy), nobody else');
select test.check((select extract(isodow from (m.starts_at at time zone 'Asia/Kolkata')) between 1 and 6 and m.starts_at > now() from meetings m where m.id = (test.wk('tp_b')).meeting_id),
  'at a future working-day slot');
select test.check((select count(*) >= 1 from notifications where type = 'PERFORMANCE_REVIEW_MEETING' and recipient_id = test.id('tp_b')), 'the Telecaller is notified in the CRM');
select test.check((select count(*) = 1 from hr_email_events where kind = 'PERFORMANCE_REVIEW_MEETING' and recipient_email = 'tp_b@tp.example'), 'and by e-mail (once)');
select test.check((test.wk('tp_a')).review_status = 'NONE' and (test.wk('tp_new')).review_status = 'NONE', 'on target and insufficient data: no review');
select test.check((test.wk('tp_d')).status = 'FINAL' and (test.wk('tp_d')).achievement = 8.0 and (test.wk('tp_d')).review_status = 'SCHEDULED',
  'tp_d''s week was finalised once its call logs arrived (20 of 250 = 8%), and reviewed then');
select test.tcrun(date '2026-11-10');
select test.tcrun(date '2026-11-11');
select test.check((select count(*) = 2 and count(distinct source_id) = 2 from meetings where source_type = 'performance_review'), 'running again never creates a second meeting');

\echo '   no free slot: pending scheduling, then HR schedules; reschedule; cancel'
reset role;
-- tp_d's review starts again from nothing (its meeting removed) to show what happens when no common time is free
delete from meetings where source_type = 'performance_review' and source_id = (test.wk('tp_d')).id;
update telecaller_weekly_performance set review_status = 'NONE', meeting_id = null where id = (test.wk('tp_d')).id;
-- HR is fully booked: no availability windows at all
insert into meeting_availability (host_id, weekday, start_time, end_time) values (test.id('hr_head'), 0, time '06:00', time '06:15') on conflict do nothing;
select test.tcrun(date '2026-11-10');
select test.check((test.wk('tp_d')).review_status = 'PENDING_SCHEDULING' and (test.wk('tp_d')).meeting_id is null, 'no common free time: "pending scheduling", no invented meeting time');
select test.check((select count(*) >= 1 from notifications where type = 'PERFORMANCE_REVIEW_PENDING' and recipient_id = test.id('hr_head')), 'HR is told');
delete from meeting_availability where host_id = test.id('hr_head');
set role authenticated;
select test.login('dh_wbx');
select test.must_fail($$select tc_review_schedule((test.wk('tp_d')).id, now() + interval '2 days')$$, 'only HR schedules the review', 'Only HR');
select test.login('hr_head');
select test.check(tc_review_schedule((test.wk('tp_d')).id, date_trunc('hour', now() + interval '3 days') + interval '11 hours') ->> 'reviewStatus' = 'SCHEDULED', 'HR schedules it');
select test.check((tc_review_schedule((test.wk('tp_d')).id, date_trunc('hour', now() + interval '4 days') + interval '11 hours') -> 'meeting' ->> 'id')::uuid = (test.wk('tp_d')).meeting_id,
  'rescheduling moves the same meeting (no duplicate)');
reset role;
select test.check((select version >= 2 from meetings where id = (test.wk('tp_d')).meeting_id) and exists (select 1 from meeting_events e where e.meeting_id = (test.wk('tp_d')).meeting_id and e.kind = 'RESCHEDULED'),
  'the move is a new version of the meeting, logged');
set role authenticated;
select test.login('hr_head');
select test.check(tc_review_schedule((test.wk('tp_d')).id, null, true) ->> 'reviewStatus' = 'CANCELLED', 'HR can cancel it');
reset role;
select test.check((select status = 'CANCELLED' from meetings where id = (test.wk('tp_d')).meeting_id), 'the meeting is cancelled in the meetings engine');

\echo '   the report and the improvement plan'
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select tc_review_report((test.wk('tp_b')).id, '{"outcome":"IMPROVEMENT_PLAN","fields":{"performanceGap":"Calls 60%","hrObservations":"Needs coaching"}}')$$,
  'an improvement plan needs targets and a deadline', 'improvement plan');
select test.check(jsonb_array_length(tc_review_report((test.wk('tp_b')).id, jsonb_build_object('outcome', 'IMPROVEMENT_PLAN', 'fields', jsonb_build_object('performanceGap', 'Calls at 60% of target',
       'hrObservations', 'Script needs work', 'employeeExplanation', 'Network issues on two days', 'trainingRequirements', 'Call script training'),
       'actionItems', jsonb_build_array(jsonb_build_object('action', 'Script training', 'owner', 'Team Lead', 'due', '2026-11-20')), 'followUpDate', '2026-11-27',
       'plan', jsonb_build_object('targets', '80% of the adjusted target for 3 weeks', 'support', 'Daily coaching', 'startDate', '2026-11-10', 'deadline', '2026-12-04'))) -> 'plans') = 1,
  'HR submits the report; the improvement plan starts');
reset role;
select test.check((test.wk('tp_b')).review_status = 'COMPLETED' and (select status = 'COMPLETED' from meetings where id = (test.wk('tp_b')).meeting_id), 'the review and its meeting are completed');
select test.check(not exists (select 1 from audit_logs where action ilike '%DISCIPLIN%' or action ilike '%TERMINAT%'), 'nothing disciplinary is created');
update telecaller_weekly_performance set review_status = 'NONE' where id = (test.wk('tp_b')).id;
select test.tcrun(date '2026-11-10');
select test.check((test.wk('tp_b')).review_status = 'NONE', 'with an open improvement plan no overlapping automatic review is created');
set role authenticated;
select test.login('hr_head');
select test.check((tc_plan_close(test.open_plan('tp_b'), 'Improved to 85%') -> 'plans' -> 0 ->> 'status') = 'CLOSED',
  'HR closes the plan with remarks');

\echo '   who sees what'
select test.login('tp_b');
select test.check((tc_performance_profile(test.id('tp_b')) ->> 'isSelf')::boolean and jsonb_array_length(tc_performance_profile(test.id('tp_b')) -> 'reports') = 0
                    and jsonb_array_length(tc_performance_profile(test.id('tp_b')) -> 'plans') = 1, 'the Telecaller sees their own figures and plan, not HR''s report notes');
select test.must_fail($$select tc_performance_profile(test.id('tp_a'))$$, 'but not another Telecaller', 'not found');
select test.check(jsonb_array_length(tc_performance_list('{"weekStart":"2026-11-02"}') -> 'rows') = 1, 'their list holds only themselves');
select test.login('dh_wab');
select test.check(jsonb_array_length(tc_performance_list('{"weekStart":"2026-11-02"}') -> 'rows') = 0, 'another department''s head sees none of them');
select test.login('dh_wbx');
select test.check(jsonb_array_length(tc_performance_list('{"weekStart":"2026-11-02"}') -> 'rows') >= 5, 'the Department Head sees their department''s Telecallers');
select test.login('hr_head');
select test.check((select (c ->> 'low')::int >= 1 and (c ->> 'achieved')::int >= 1 and (c ->> 'insufficient')::int >= 2 from (select tc_performance_list('{"weekStart":"2026-11-02"}') -> 'cards' c) x),
  'HR''s cards count the categories');
select test.check((select bool_and(r -> 'unavailable' ? 'dispositions') from jsonb_array_elements(tc_performance_list('{"weekStart":"2026-11-02"}') -> 'rows') r),
  'what Crocodial does not provide is marked unavailable, not zero');
select test.check(jsonb_array_length(tc_targets_list()) >= 1, 'HR sees the call targets');
select test.login('dh_wab');
select test.check(not exists (select 1 from jsonb_array_elements(tc_targets_list()) t where t ->> 'department' = (select name from departments where id = test.dept('whatsbox'))),
  'another department''s head does not see this department''s targets');
select test.login('dh_wbx');
select test.check(exists (select 1 from jsonb_array_elements(tc_targets_list()) t where t ->> 'department' = (select name from departments where id = test.dept('whatsbox'))),
  'the department''s own head does');
select test.login('tp_b');
select test.must_fail($$select tc_targets_list()$$, 'a Telecaller cannot list the targets', 'FORBIDDEN');
select test.check(tc_performance_list('{}') -> 'sync' = '[]'::jsonb, 'a Telecaller does not see the call-log sync errors');
select test.must_fail($$select tc_target_set(jsonb_build_object('scopeType', 'EMPLOYEE', 'profileId', test.id('tp_b'), 'dailyCalls', 1, 'effectiveFrom', '2026-11-30'))$$,
  'a Telecaller cannot change their own target', 'Only the department');
\echo '   scope isolation: Team Lead, Department Head, CEO, the Telecaller'
reset role;
-- tp_s: a Telecaller in a second Whatsbox Sales team (same department, another team; a Telecaller is always in a Sales team);
-- tp_dig: a Telecaller in Digitree (another department)
insert into teams (department_id, name, division) select test.dept('whatsbox'), 'TP Sales Two', 'SALES'
 where not exists (select 1 from teams where department_id = test.dept('whatsbox') and name = 'TP Sales Two');
do $$
begin
  if not exists (select 1 from test.users where name = 'tp_s') then
    perform test.create_auth_user('tp_s', 'tp_s@tp.example', '{"full_name":"TP S"}',
      jsonb_build_object('provisioned_by', test.id('dh_wbx'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('whatsbox', 'TP Sales Two')));
    perform test.create_auth_user('tp_dig', 'tp_dig@tp.example', '{"full_name":"TP Dig"}',
      jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Sales')));
  end if;
  if not exists (select 1 from test.users where name = 'rv_ceo') then
    perform test.create_auth_user('rv_ceo', 'rv.ceo@amuwa.com', '{"full_name":"RV Whatsbox CEO"}', jsonb_build_object('provisioned_by', test.id('sa'),
      'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('whatsbox'), 'provisioned_head_division', 'SALES', 'provisioned_operations_head', true));
  end if;
end $$;
update profiles set team_id = test.team('whatsbox', 'TP Sales Two') where id = test.id('tp_s');
update profiles set status = 'ACTIVE', sales_sub_role = 'TELECALLER' where id in (test.id('tp_s'), test.id('tp_dig'));
select test.check((select count(*) = 2 from profiles where id in (test.id('tp_s'), test.id('tp_dig')) and sales_sub_role = 'TELECALLER'), 'the two extra Telecallers are in Sales teams');
update profiles set status = 'ACTIVE', is_operations_head = true where id = test.id('rv_ceo');
insert into operations_head_departments (profile_id, department_id, division) values (test.id('rv_ceo'), test.dept('whatsbox'), 'SALES') on conflict do nothing;
delete from telecaller_weekly_performance where profile_id in (test.id('tp_s'), test.id('tp_dig'));
insert into telecaller_weekly_performance (profile_id, week_start, week_end, department_id, team_id, status, category, eligible_days, adjusted_target, actual_calls, achievement, finalized_at)
values (test.id('tp_s'), date '2026-11-02', date '2026-11-08', test.dept('whatsbox'), test.team('whatsbox', 'TP Sales Two'), 'FINAL', 'LOW_PERFORMANCE', 5, 500, 200, 40.0, now()),
       (test.id('tp_s'), date '2026-10-26', date '2026-11-01', test.dept('whatsbox'), test.team('whatsbox', 'TP Sales Two'), 'FINAL', 'LOW_PERFORMANCE', 5, 500, 250, 50.0, now()),
       (test.id('tp_dig'), date '2026-11-02', date '2026-11-08', test.dept('digitree'), test.team('digitree', 'Sales'), 'FINAL', 'ON_TRACK', 5, 500, 450, 90.0, now());
create or replace function test.tp_rows(f jsonb default '{"weekStart":"2026-11-02"}') returns text[] language sql as
  $$ select coalesce(array_agg(r ->> 'name' order by r ->> 'name'), '{}') from jsonb_array_elements(public.tc_performance_list(f) -> 'rows') r where r ->> 'name' like 'TP %' $$;
create or replace function test.tp_week(p text, d date) returns uuid language sql security definer as
  $$ select id from telecaller_weekly_performance where profile_id = test.id(p) and week_start = d $$;
grant execute on all functions in schema test to authenticated;
set role authenticated;
select test.login('th_wbx');
select test.check('TP A' = any (test.tp_rows()) and not 'TP S' = any (test.tp_rows()) and not 'TP Dig' = any (test.tp_rows()),
  'a Team Lead sees their own team''s Telecallers, not another team of the same department');
select test.must_fail($$select tc_performance_profile(test.id('tp_s'))$$, 'nor opens another team''s Telecaller', 'NOT_FOUND');
select test.login('th_wab');
select test.check(cardinality(test.tp_rows()) = 0, 'a Team Lead of another department sees none of them');
select test.login('dh_wbx');
select test.check('TP S' = any (test.tp_rows()) and 'TP A' = any (test.tp_rows()) and not 'TP Dig' = any (test.tp_rows()),
  'the Department Head sees every team of their department, not another department');
select test.login('rv_ceo');
select test.check('TP A' = any (test.tp_rows()) and not 'TP Dig' = any (test.tp_rows()), 'the CEO sees the Telecallers in their scope only');
-- Department HR (their department only, read only) is checked in the API test: earlier suites here re-run older migrations whose profile rules
-- clear the Department HR role.
select test.login('tp_a');
select test.check(test.tp_rows() = array['TP A'], 'a Telecaller sees only themselves');
select test.check((tc_my_performance() ->> 'profileId')::uuid = test.id('tp_a') and (tc_my_performance() ->> 'isSelf')::boolean, 'their own dashboard is their own profile');
select test.check(tc_my_performance() ? 'remainingToday' and tc_my_performance() ? 'adjustments' and tc_my_performance() ? 'monthly' and tc_my_performance() ? 'target',
  'with today''s remaining calls, the leave / holiday adjustments, the monthly trend and the target');
select test.check(not exists (select 1 from jsonb_array_elements(tc_my_performance() -> 'adjustments') a where (a ->> 'scheduled')::boolean and a ->> 'leave' is null and a ->> 'holiday' is null),
  'the adjustments list only days off, leave and holidays');
select test.must_fail($$select tc_policy_get()$$, 'a Telecaller does not see the review policy', 'FORBIDDEN');
select test.check(tc_performance_list('{}') -> 'policy' = 'null'::jsonb, 'nor its thresholds in their list');
select test.must_fail($$select tc_targets_list()$$, 'nor the targets', 'FORBIDDEN');
select test.must_fail($$select tc_review_get(test.tp_week('tp_s', date '2026-11-02'))$$, 'nor a colleague''s review', 'NOT_FOUND');
select test.login('tm_c');
select test.must_fail($$select tc_my_performance()$$, 'someone who is not a Telecaller has no own figures', 'NOT_FOUND');

\echo '   list filters: range, campaign, category, meeting status'
select test.login('hr_head');
select test.check(test.tp_rows(('{"from":"2026-10-26","to":"2026-11-08","profileId":"' || test.id('tp_s') || '"}')::jsonb) = array['TP S', 'TP S'],
  'a date range returns every week in it');
select test.check((tc_performance_list('{"from":"2026-10-26","to":"2026-11-08"}') ->> 'from') = '2026-10-26' and (tc_performance_list('{"from":"2026-10-26","to":"2026-11-08"}') ->> 'to') = '2026-11-08',
  'the range is whole weeks, Monday to Sunday');
select test.must_fail($$select tc_performance_list('{"from":"2026-01-05","to":"2026-11-08"}')$$, 'at most 26 weeks', '26 weeks');
select test.must_fail($$select tc_performance_list('{"from":"2026-11-08"}')$$, 'a range needs both dates', 'both');
select test.must_fail($$select tc_performance_list('{"campaign":"Diwali"}')$$, 'calls carry no campaign: the filter is unavailable', 'unavailable');
select test.check((tc_performance_list('{}') -> 'campaign' ->> 'available')::boolean = false, 'and the list says so');
select test.check(test.tp_rows(('{"weekStart":"2026-11-02","category":"ON_TRACK","departmentId":"' || test.dept('digitree') || '"}')::jsonb) = array['TP Dig'], 'category and department filters');
select test.check(test.tp_rows('{"weekStart":"2026-11-02","reviewStatus":"CANCELLED"}') = array['TP D'], 'the meeting status filter');
select test.check((select bool_and(o ->> 'id' is not null) and count(*) >= 2 from jsonb_array_elements(tc_performance_list('{}') -> 'options' -> 'telecallers') o), 'the filter choices are listed');
select test.login('th_wbx');
select test.check(not exists (select 1 from jsonb_array_elements(tc_performance_list('{}') -> 'options' -> 'telecallers') o where o ->> 'name' in ('TP S', 'TP Dig')),
  'and limited to what the caller may see');

\echo '   targets: scope, history, finalised weeks'
reset role;
delete from telecaller_targets where department_id = test.dept('digitree');
set role authenticated;
select test.login('th_wbx');
select test.check(exists (select 1 from jsonb_array_elements(tc_targets_list()) t where (t ->> 'departmentId')::uuid = test.dept('whatsbox') and not (t ->> 'canManage')::boolean),
  'a Team Lead reads their department''s targets (read only)');
select test.login('th_wab');
select test.check(not exists (select 1 from jsonb_array_elements(tc_targets_list()) t where (t ->> 'departmentId')::uuid = test.dept('whatsbox') or t ->> 'employee' like 'TP %'),
  'a Team Lead of another department does not see them');
select test.login('dh_wab');
select test.must_fail($$select tc_target_update((select (t ->> 'id')::uuid from jsonb_array_elements(tc_targets_list()) t limit 1), '{"dailyCalls":1,"effectiveFrom":"2026-12-01"}')$$,
  'nobody changes a target they cannot see', 'NOT_FOUND|null');
reset role;
create or replace function test.tp_dept_target() returns uuid language sql security definer as
  $$ select id from telecaller_targets where scope_type = 'DEPARTMENT' and department_id = test.dept('whatsbox') and effective_to is null $$;
grant execute on function test.tp_dept_target() to authenticated;
set role authenticated;
select test.login('dh_wab');
select test.must_fail($$select tc_target_update(test.tp_dept_target(), '{"dailyCalls":1,"effectiveFrom":"2026-12-01"}')$$, 'another department''s head cannot change it', 'NOT_FOUND');
select test.login('th_wbx');
select test.must_fail($$select tc_target_update(test.tp_dept_target(), '{"dailyCalls":1,"effectiveFrom":"2026-12-01"}')$$, 'nor the Team Lead', 'FORBIDDEN');
select test.login('dh_wbx');
select test.must_fail($$select tc_target_set(jsonb_build_object('scopeType', 'DEPARTMENT', 'departmentId', test.dept('whatsbox'), 'dailyCalls', 80, 'effectiveFrom', '2026-09-01'))$$,
  'a new target cannot replace one that finalised weeks were calculated with', 'CONFLICT');
select test.check((select count(*) = 2 from jsonb_array_elements(tc_target_update(test.tp_dept_target(), '{"dailyCalls":120,"effectiveFrom":"2026-12-01"}')) t
                    where (t ->> 'departmentId')::uuid = test.dept('whatsbox') and t ->> 'scopeType' = 'DEPARTMENT'
                      and ((t ->> 'effectiveTo') = '2026-11-30' and (t ->> 'dailyCalls')::int = 100 or t ->> 'effectiveTo' is null and (t ->> 'dailyCalls')::int = 120)),
  'the Department Head changes the target from a date: the old one ends the day before (history)');
reset role;
select test.check((test.wk('tp_b')).daily_target = 100 and (select daily_calls = 100 from telecaller_targets where id = (test.wk('tp_b')).target_id),
  'finalised weeks keep the target they were calculated with');
select test.check((select count(*) >= 2 from audit_logs where action = 'TELECALLER_TARGET_SET' and department_id = test.dept('whatsbox')), 'target changes are audited');
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select tc_target_set(jsonb_build_object('scopeType', 'TEAM', 'dailyCalls', 80, 'effectiveFrom', '2026-12-01'))$$, 'a team target needs the team', 'VALIDATION_ERROR');

\echo '   policy: management only; switched on only explicitly'
select test.login('th_wbx');
select test.check(not (tc_policy_get() ->> 'canEdit')::boolean, 'a Team Lead reads the policy but cannot change it');
select test.login('hr_head');
select test.check(not (tc_policy_set('{"reviewBelowPct":65}') ->> 'enabled')::boolean, 'a change that does not say "enabled" leaves the automatic reviews off');
select test.must_fail($$select tc_policy_set(jsonb_build_object('enabled', false, 'hrReviewerId', test.id('tp_a')))$$, 'the HR reviewer must be in HR', 'HR reviewer');
select test.check((tc_policy_set('{"enabled":false,"reviewBelowPct":70}') ->> 'review_below_pct')::numeric = 70, 'HR puts the threshold back');

\echo '   recalculation only of a finalised week'
reset role;
select private.tc_compute_week(test.id('tp_a'), private.tc_week_of(private.office_today()));
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select tc_recalculate(test.tp_week('tp_a', private.tc_week_of(private.office_today())), 'Late call logs')$$, 'a preliminary week is not recalculated by hand', 'CONFLICT');
select test.login('dh_wab');
select test.must_fail($$select tc_recalculate(test.tp_week('tp_s', date '2026-11-02'), 'Late call logs')$$, 'out of scope: not found', 'NOT_FOUND');

\echo '   review meetings: list, pending queue, one open review per person, withdraw'
reset role;
update telecaller_weekly_performance set review_status = 'PENDING_SCHEDULING', review_reason = 'Achievement 40%' where id = test.tp_week('tp_s', date '2026-11-02');
set role authenticated;
select test.login('hr_head');
select test.check(exists (select 1 from jsonb_array_elements(tc_reviews_list('{"status":"PENDING_SCHEDULING"}') -> 'rows') r where r ->> 'name' = 'TP S')
                    and not exists (select 1 from jsonb_array_elements(tc_reviews_list('{"status":"PENDING_SCHEDULING"}') -> 'rows') r where r ->> 'reviewStatus' <> 'PENDING_SCHEDULING'),
  'HR''s Pending scheduling queue');
select test.check((tc_reviews_list('{}') -> 'counts' ->> 'pendingScheduling')::int >= 1, 'with the counts');
select test.must_fail($$select tc_reviews_list('{"status":"LATER"}')$$, 'unknown statuses are refused', 'VALIDATION_ERROR');
select test.must_fail($$select tc_review_schedule(test.tp_week('tp_s', date '2026-10-26'), date_trunc('hour', now() + interval '5 days') + interval '11 hours')$$,
  'no second review while one is open for the same Telecaller', 'CONFLICT');
select test.login('th_wbx');
select test.check(exists (select 1 from jsonb_array_elements(tc_reviews_list('{}') -> 'rows') r where r ->> 'name' = 'TP D')
                    and not exists (select 1 from jsonb_array_elements(tc_reviews_list('{}') -> 'rows') r where r ->> 'name' = 'TP S'),
  'a Team Lead sees their team''s reviews only');
select test.check(jsonb_array_length(tc_review_get((test.wk('tp_b')).id) -> 'reports') = 1, 'and the meeting report of their team''s Telecaller');
select test.login('dh_wab');
select test.check(not exists (select 1 from jsonb_array_elements(tc_reviews_list('{}') -> 'rows') r where r ->> 'name' like 'TP %'), 'another department''s head sees none');
select test.must_fail($$select tc_review_get((test.wk('tp_b')).id)$$, 'nor opens one', 'NOT_FOUND');
select test.login('tp_b');
select test.check((select jsonb_array_length(x -> 'reports') = 0 and x -> 'meetingDetail' ->> 'title' = 'Performance Review Meeting — TP B' from (select tc_review_get((test.wk('tp_b')).id) x) y),
  'the Telecaller sees their meeting, never HR''s report');
select test.must_fail($$select tc_review_report((test.wk('tp_b')).id, '{"outcome":"CONCERN_RESOLVED","fields":{"performanceGap":"xxxxx","hrObservations":"xxxxx"}}')$$,
  'a Telecaller cannot write the report', 'FORBIDDEN');
select test.login('hr_head');
select test.check(tc_review_schedule(test.tp_week('tp_s', date '2026-11-02'), null, true, 'Discussed already') ->> 'reviewStatus' = 'CANCELLED', 'HR withdraws a request still waiting for a time');
select test.must_fail($$select tc_review_schedule(test.tp_week('tp_s', date '2026-11-02'), null, true)$$, 'twice is refused', 'CONFLICT');
select test.must_fail($$select tc_review_report(test.tp_week('tp_s', date '2026-10-26'), '{"outcome":"LOW_PERFORMER","fields":{"performanceGap":"xxxxx","hrObservations":"xxxxx"}}')$$,
  'a report needs an open review', 'CONFLICT');

\echo '   improvement plans: create, update, one open per person, close'
select test.must_fail($$select tc_plan_save(jsonb_build_object('profileId', test.id('tp_a'), 'targets', 'Reach 90%', 'startDate', '2026-12-10', 'deadline', '2026-12-01'))$$,
  'the deadline is not before the start', 'deadline');
select test.check((select p -> 'plans' -> 0 ->> 'status' = 'OPEN' and p -> 'plans' -> 0 ->> 'commitments' = 'Call list ready by 10:00'
                     from (select tc_plan_save(jsonb_build_object('profileId', test.id('tp_a'), 'targets', 'Reach 90% of the adjusted target', 'commitments', 'Call list ready by 10:00',
                                                                  'startDate', '2026-11-02', 'deadline', '2026-12-31', 'followUpDate', '2026-12-15')) p) x),
  'HR opens a plan directly (targets, commitments, start, deadline, follow-up)');
select test.must_fail($$select tc_plan_save(jsonb_build_object('profileId', test.id('tp_a'), 'targets', 'Another plan', 'startDate', '2026-11-10', 'deadline', '2026-12-31'))$$,
  'no overlapping plan for the same Telecaller', 'CONFLICT');
select test.check((select jsonb_array_length(p -> 'plans' -> 0 -> 'weeks') >= 1 and p -> 'plans' -> 0 ->> 'support' = 'Daily coaching'
                     from (select tc_plan_save(jsonb_build_object('id', test.open_plan('tp_a'), 'support', 'Daily coaching')) p) x),
  'HR updates it; the plan tracks the weekly results since it started');
select test.check(exists (select 1 from jsonb_array_elements_text(tc_performance_profile(test.id('tp_a')) -> 'followUps') d where d = '2026-12-15')
                    or private.office_today() > date '2026-12-15', 'the follow-up date is on the profile');
select test.login('dh_wbx');
select test.must_fail($$select tc_plan_save(jsonb_build_object('id', test.open_plan('tp_a'), 'support', 'x'))$$, 'a Department Head does not change plans', 'FORBIDDEN');
select test.login('tp_a');
select test.must_fail($$select tc_plan_save(jsonb_build_object('id', test.open_plan('tp_a'), 'commitments', 'none'))$$, 'nor the Telecaller', 'FORBIDDEN');
select test.check((tc_my_performance() -> 'plans' -> 0 ->> 'commitments') = 'Call list ready by 10:00', 'who sees their own plan');
select test.login('dh_wab');
select test.must_fail($$select tc_plan_close(test.open_plan('tp_a'), 'Closed by someone else')$$, 'out of scope: not found', 'NOT_FOUND');
select test.login('hr_head');
select test.check((tc_plan_close(test.open_plan('tp_a'), 'Reached 90% for three weeks') -> 'plans' -> 0 ->> 'status') = 'CLOSED', 'HR closes it');
reset role;
select test.check((select count(*) >= 3 from audit_logs where action in ('IMPROVEMENT_PLAN_CREATED', 'IMPROVEMENT_PLAN_UPDATED', 'IMPROVEMENT_PLAN_CLOSED')
                     and entity_id in (select id from performance_improvement_plans where profile_id = test.id('tp_a'))), 'every plan change is audited');
\echo '   the meeting report: action items and attachments are checked by the database too'
update telecaller_weekly_performance set review_status = 'PENDING_SCHEDULING', review_reason = 'Achievement 50%' where id = test.tp_week('tp_s', date '2026-10-26');
set role authenticated;
select test.login('hr_head');
select test.must_fail($$select tc_review_report(test.tp_week('tp_s', date '2026-10-26'), '{"outcome":"COACHING_REQUIRED","fields":{"performanceGap":"Calls at half","hrObservations":"Needs coaching"},
  "actionItems":[{"action":"Script training","due":"2026-12-10"}]}')$$, 'an action item without the responsible person is refused', 'responsible person');
select test.must_fail($$select tc_review_report(test.tp_week('tp_s', date '2026-10-26'), '{"outcome":"COACHING_REQUIRED","fields":{"performanceGap":"Calls at half","hrObservations":"Needs coaching"},
  "actionItems":[{"action":"Script training","owner":"Team Lead"}]}')$$, 'nor one without a deadline', 'deadline');
select test.must_fail($$select tc_review_report(test.tp_week('tp_s', date '2026-10-26'), '{"outcome":"COACHING_REQUIRED","fields":{"performanceGap":"Calls at half","hrObservations":"Needs coaching",
  "attachments":[{"name":"Notes","url":"http://example.com/notes.pdf"}]}}')$$, 'attachments must be https links', 'https');
select test.check((select jsonb_array_length(x -> 'reports') >= 1 from (select tc_review_report(test.tp_week('tp_s', date '2026-10-26'), '{"outcome":"COACHING_REQUIRED",
  "fields":{"performanceGap":"Calls at half","hrObservations":"Needs coaching","attachments":[{"name":"Notes","url":"https://example.com/notes.pdf"}]},
  "actionItems":[{"action":"Script training","owner":"Team Lead","due":"2026-12-10"}]}') x) y), 'a complete report is saved');
reset role;
delete from telecaller_weekly_performance where profile_id in (test.id('tp_s'), test.id('tp_dig'));
delete from telecaller_targets where department_id = test.dept('whatsbox') and effective_from = date '2026-12-01';
update telecaller_targets set effective_to = null, ended_by = null where department_id = test.dept('whatsbox') and scope_type = 'DEPARTMENT' and effective_to = date '2026-11-30';
reset role;
update telecaller_review_policy set enabled = false, approved_at = null, approved_by = null where id;
delete from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_TPTEST';
delete from office_holidays where day = date '2026-11-06';

\echo '=== TELECALLER PERFORMANCE TESTS PASSED ==='

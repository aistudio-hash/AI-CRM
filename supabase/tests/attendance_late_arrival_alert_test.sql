-- =============================================================================
-- Late Arrival notification (migration 20270506000100): a first Punch In of today at 10:30 India time or later tells the employee's
-- Operations Head, Department Head and HR, once per employee and day, with the delay counted from 10:00. Before 10:30: nothing.
-- The Late marking (20270212000100) is not changed. Own rows are removed at the start and the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Attendance: Late Arrival notification at 10:30 or later'
reset role;
select set_config('request.jwt.claims', '', false);

delete from notifications where type = 'ATTENDANCE_LATE_ARRIVAL';
delete from attendance_late_alerts where profile_id in (select id from test.users where name like 'la\_%');
delete from attendance_records where profile_id in (select id from test.users where name like 'la\_%');
delete from operations_head_departments where profile_id in (select id from test.users where name like 'la\_%');
delete from auth.users where email like 'la.%@example.com';
delete from test.users where name like 'la\_%';
delete from teams where department_id in (select id from departments where slug like 'la-%');
delete from departments where slug like 'la-%';

\i supabase/migrations/20270506000100_attendance_late_arrival_alert.sql
\i supabase/migrations/20270506000100_attendance_late_arrival_alert.sql

\echo '   the rule'
create or replace function test.la_at(p_day date, p_time text) returns timestamptz language sql immutable as $$
  select (p_day + p_time::time) at time zone 'Asia/Kolkata' $$;
select test.check(to_char(private.attendance_reporting_time(), 'HH24:MI') = '10:00', 'the reporting time stays 10:00');
select test.check((select bool_and(private.attendance_late_alert_delay(test.la_at(date '2027-02-03', t)) is not distinct from m)
                     from (values ('09:45', null::int), ('10:00', null), ('10:15', null), ('10:29', null), ('10:29:59', null),
                                  ('10:30', 30), ('10:30:59', 30), ('10:31', 31), ('10:45', 45), ('11:00', 60), ('12:05', 125)) v(t, m)),
  'alert from 10:30:00 (seconds ignored), the delay counted from 10:00: 10:30 = 30, 10:45 = 45, 11:00 = 60');
select test.check(private.attendance_late_alert_delay('2027-02-03 05:00:00+00') = 30 and private.attendance_late_alert_delay('2027-02-03 04:59:59+00') is null,
  'India time (Asia/Kolkata), whatever the server''s time zone');
select test.check(private.attendance_late_minutes(test.la_at(date '2027-02-03', '10:30')) = 0, 'the Late marking is unchanged (still Late only after 10:30)');

\echo '   the people'
insert into departments (slug, name) values ('la-dept', 'LA Sales Dept'), ('la-other', 'LA Other Dept'), ('la-ops', 'LA Ops Home');
insert into teams (department_id, name, division) select d.id, 'LA Sales Team', 'SALES' from departments d where d.slug like 'la-%';
create or replace function test.lamk(p_name text, p_role text, p_dept text, p_team uuid, p_extra jsonb default '{}') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'la.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'LA ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_role = 'DEPARTMENT_HEAD' then test.dept(p_dept) end, 'provisioned_team_id', p_team)) || p_extra) $$;
select test.lamk('la_emp', 'TEAM_MEMBER', null, test.team('la-dept', 'LA Sales Team'));
select test.lamk('la_tl', 'TEAM_HEAD', null, test.team('la-dept', 'LA Sales Team'));
select test.lamk('la_dh', 'DEPARTMENT_HEAD', 'la-dept', null);
select test.lamk('la_dh_other', 'DEPARTMENT_HEAD', 'la-other', null);
select test.lamk('la_ops', 'DEPARTMENT_HEAD', 'la-ops', null, '{"provisioned_head_division":"SALES","provisioned_operations_head":true}');
select test.lamk('la_hr', 'TEAM_MEMBER', null, (select t.id from teams t join departments d on d.id = t.department_id where d.slug = 'hr' order by t.created_at limit 1));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'la\_%');
-- the Operations Head is set up as the Super Admin does it
set role authenticated;
select test.login('sa');
select set_operations_head(test.id('la_ops'), true, 'test');
select operations_head_scope_set(test.id('la_ops'), array[test.dept('la-dept')], array[test.dept('la-dept')]);
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(private.leave_operations_head(test.id('la_emp'), test.dept('la-dept')) = test.id('la_ops'), 'fixture: la_ops is the employee''s Operations Head');

create temp table la_expected as
  select test.id('la_ops') as id, 'OPERATIONS_HEAD' as kind union all select test.id('la_dh'), 'DEPARTMENT_HEAD'
  union all select p.id, 'HR' from profiles p join departments d on d.id = p.department_id
             where d.slug = 'hr' and p.status = 'ACTIVE' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and p.id <> test.id('la_emp')
               and p.id not in (test.id('la_ops'), test.id('la_dh'));
select test.check((select count(*) from la_expected where kind = 'HR') >= 1 and exists (select 1 from la_expected where id = test.id('la_hr')),
  'fixture: HR has staff, including la_hr');
select test.check((select count(*) = (select count(*) from la_expected)
                          and bool_and(exists (select 1 from la_expected x where x.id = r.recipient_id and x.kind = r.recipient_role))
                     from private.attendance_late_alert_recipients(test.id('la_emp')) r),
  'recipients: the Operations Head, the Department Head and HR, from the existing mappings');

\echo '   the eight times'
-- returns 'notifications/delay' for one Punch In of today at p_time
drop function if exists test.la_case(text);
create or replace function test.la_case(p_time text) returns text language plpgsql as $$
declare v_n integer;
begin
  delete from public.notifications where type = 'ATTENDANCE_LATE_ARRIVAL';
  delete from public.attendance_late_alerts where profile_id = test.id('la_emp');
  delete from public.attendance_records where profile_id = test.id('la_emp');
  insert into public.attendance_records (profile_id, attendance_date, punch_in_at)
  values (test.id('la_emp'), private.office_today(), test.la_at(private.office_today(), p_time));
  select count(*) into v_n from public.notifications where type = 'ATTENDANCE_LATE_ARRIVAL';
  return v_n || '/' || coalesce((select delay_minutes::text from public.attendance_late_alerts where profile_id = test.id('la_emp')), '-');
end $$;
select test.check((select bool_and(test.la_case(t) = '0/-') from (values ('09:45'), ('10:00'), ('10:15'), ('10:29'), ('10:29:59')) v(t))
                  and not exists (select 1 from attendance_late_alerts where profile_id = test.id('la_emp')),
  '09:45, 10:00, 10:15, 10:29 (and 10:29:59): no notification');
select test.check((select bool_and(test.la_case(t) = (select count(*) from la_expected) || '/' || m)
                     from (values ('10:30', 30), ('10:31', 31), ('10:45', 45), ('11:00', 60)) v(t, m)),
  '10:30, 10:31, 10:45, 11:00: one notification to each recipient, delay 30 / 31 / 45 / 60 minutes');

\echo '   what it says (11:00)'
select test.la_case('11:00');
select test.check(not exists (select 1 from notifications where type = 'ATTENDANCE_LATE_ARRIVAL'
                                and recipient_id in (test.id('la_emp'), test.id('la_tl'), test.id('la_dh_other'))),
  'not the employee, not the Team Lead, not another department''s head');
select test.check((select bool_and(n.title = 'Late arrival: LA emp'
                                   and n.body like 'LA emp (' || private.employee_code_of(test.id('la_emp')) || ') · LA Sales Dept · Branch: Sales · %'
                                   and n.body like '% · Checked in at 11:00 AM · 1 hour late (reporting time 10:00 AM) · Status: Late Arrival'
                                   and n.body like '%' || to_char(private.office_today(), 'DD Mon YYYY') || '%'
                                   and n.entity_type = 'attendance_late'
                                   and n.data ->> 'status' = 'LATE_ARRIVAL' and (n.data ->> 'delayMinutes')::int = 60
                                   and n.data ->> 'checkInTime' = '11:00 AM' and n.data ->> 'employeeCode' = private.employee_code_of(test.id('la_emp'))
                                   and n.data ->> 'department' = 'LA Sales Dept' and n.data ->> 'branch' = 'Sales'
                                   and n.data ->> 'date' = private.office_today()::text)
                     from notifications n where n.type = 'ATTENDANCE_LATE_ARRIVAL'),
  'name and ID, department, branch, date, check-in time, delay from 10:00, Status: Late Arrival');
select test.check((select data ->> 'recipientRole' from notifications where type = 'ATTENDANCE_LATE_ARRIVAL' and recipient_id = test.id('la_ops')) = 'OPERATIONS_HEAD'
                  and (select data ->> 'recipientRole' from notifications where type = 'ATTENDANCE_LATE_ARRIVAL' and recipient_id = test.id('la_dh')) = 'DEPARTMENT_HEAD'
                  and (select data ->> 'recipientRole' from notifications where type = 'ATTENDANCE_LATE_ARRIVAL' and recipient_id = test.id('la_hr')) = 'HR',
  'each recipient is told in their role');

\echo '   no duplicates'
update notifications set read_at = now() where type = 'ATTENDANCE_LATE_ARRIVAL';
update attendance_records set punch_in_at = test.la_at(private.office_today(), '11:20') where profile_id = test.id('la_emp');
update attendance_records set punch_in_at = null where profile_id = test.id('la_emp');
update attendance_records set punch_in_at = test.la_at(private.office_today(), '11:40') where profile_id = test.id('la_emp');
delete from attendance_records where profile_id = test.id('la_emp');
insert into attendance_records (profile_id, attendance_date, punch_in_at) values (test.id('la_emp'), private.office_today(), test.la_at(private.office_today(), '12:00'));
select test.check((select count(*) = (select count(*) from la_expected) from notifications where type = 'ATTENDANCE_LATE_ARRIVAL')
                  and (select count(*) = 1 from attendance_late_alerts where profile_id = test.id('la_emp')),
  'a corrected time, a second Punch In or a re-created record the same day: nothing more (one alert per employee and day)');

\echo '   only today''s Punch In'
delete from notifications where type = 'ATTENDANCE_LATE_ARRIVAL';
delete from attendance_late_alerts where profile_id = test.id('la_emp');
delete from attendance_records where profile_id = test.id('la_emp');
insert into attendance_records (profile_id, attendance_date, punch_in_at) values (test.id('la_emp'), private.office_today() - 1, test.la_at(private.office_today() - 1, '11:00'));
select test.check(not exists (select 1 from notifications where type = 'ATTENDANCE_LATE_ARRIVAL'), 'a late Punch In recorded for an earlier day: no alert');
delete from attendance_records where profile_id = test.id('la_emp');
insert into attendance_records (profile_id, attendance_date) values (test.id('la_emp'), private.office_today());
update attendance_records set punch_in_at = test.la_at(private.office_today(), '10:30') where profile_id = test.id('la_emp');
select test.check((select count(*) = (select count(*) from la_expected) from notifications where type = 'ATTENDANCE_LATE_ARRIVAL'),
  'a record created first (a leave or a reminder row) and punched in later at 10:30: the alert is sent');
delete from notifications where type = 'ATTENDANCE_LATE_ARRIVAL';
delete from attendance_late_alerts where profile_id = test.id('sa');
delete from attendance_records where profile_id = test.id('sa') and attendance_date = private.office_today();
insert into attendance_records (profile_id, attendance_date, punch_in_at) values (test.id('sa'), private.office_today(), test.la_at(private.office_today(), '11:00'));
select test.check(not exists (select 1 from notifications where type = 'ATTENDANCE_LATE_ARRIVAL'), 'the Super Admin''s own Punch In: no alert');
delete from attendance_records where profile_id = test.id('sa') and attendance_date = private.office_today();

\echo '   the Punch In is never blocked'
alter table attendance_late_alerts add constraint la_break check (delay_minutes < 0) not valid;
delete from attendance_late_alerts where profile_id = test.id('la_emp');
delete from attendance_records where profile_id = test.id('la_emp');
insert into attendance_records (profile_id, attendance_date, punch_in_at) values (test.id('la_emp'), private.office_today(), test.la_at(private.office_today(), '11:00'));
select test.check(exists (select 1 from attendance_records where profile_id = test.id('la_emp') and punch_in_at is not null), 'the alert failing keeps the Punch In');
alter table attendance_late_alerts drop constraint la_break;

\echo '   not reachable from the browser'
set role authenticated;
select test.must_fail($$select * from public.attendance_late_alerts$$, 'the alert log is not readable', 'permission denied');
select test.must_fail($$select private.attendance_late_alert_delay(now())$$, 'the rule is not callable', 'permission denied');
select test.must_fail($$select * from private.attendance_late_alert_recipients(gen_random_uuid())$$, 'the recipients are not callable', 'permission denied');
reset role;

-- clean up
delete from notifications where type = 'ATTENDANCE_LATE_ARRIVAL';
delete from attendance_late_alerts where profile_id in (select id from test.users where name like 'la\_%');
delete from attendance_records where profile_id in (select id from test.users where name like 'la\_%');
delete from operations_head_departments where profile_id in (select id from test.users where name like 'la\_%');
drop table la_expected;

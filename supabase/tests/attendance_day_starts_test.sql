-- =============================================================================
-- "Day starts" is 10:00 for every employee (migration 20270506000200): whatever a person's own Punch In reminder time and whatever the
-- company reminder time, Today's Attendance Overview, Team attendance and the attendance statement show 10:00. The reminders, the
-- reminder preferences and the attendance records are not changed. Own rows are removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Attendance: Day starts 10:00 for everyone'
reset role;
select set_config('request.jwt.claims', '', false);

delete from attendance_reminder_prefs where profile_id in (select id from test.users where name like 'd10\_%');
delete from auth.users where email like 'd10.%@example.com';
delete from test.users where name like 'd10\_%';
delete from teams where department_id in (select id from departments where slug like 'd10-%');
delete from departments where slug like 'd10-%';

insert into departments (slug, name) values ('d10-a', 'D10 Alpha'), ('d10-b', 'D10 Beta');
insert into teams (department_id, name, division) select d.id, 'DS Team', 'SALES' from departments d where d.slug like 'd10-%';
create or replace function test.d10mk(p_name text, p_dept text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'd10.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'D10 ' || substr(p_name, 5)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team(p_dept, 'DS Team'))) $$;
select test.d10mk('d10_early', 'd10-a'), test.d10mk('d10_late', 'd10-b'), test.d10mk('d10_default', 'd10-b');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'd10\_%');
-- personal Punch In reminder times that used to be shown as "Day starts", and a company time other than 10:00
insert into attendance_reminder_prefs (profile_id, punch_in) values (test.id('d10_early'), '09:00'), (test.id('d10_late'), '11:30');
create temp table ds_company as select reminder_punch_in from attendance_settings where id;
update attendance_settings set reminder_punch_in = '09:30' where id;

create temp table ds_before as
  select (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from attendance_records a) as att,
         (select md5(coalesce(string_agg(r::text, '|' order by r.profile_id), '')) from attendance_reminder_prefs r) as prefs;
\i supabase/migrations/20270506000200_attendance_day_starts_1000.sql
\i supabase/migrations/20270506000200_attendance_day_starts_1000.sql
select test.check((select att = (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from attendance_records a)
                          and prefs = (select md5(coalesce(string_agg(r::text, '|' order by r.profile_id), '')) from attendance_reminder_prefs r) from ds_before),
  'running the migration (twice) changes no attendance record and no reminder preference');

\echo '   every screen shows 10:00'
select test.check((select count(*) >= 3 and bool_and(r ->> 'dayStart' = '10:00')
                     from jsonb_array_elements(private.attendance_overview_json(private.office_today(), now()) -> 'rows') r),
  'Today''s Attendance Overview: Day starts 10:00 for every employee (personal 09:00 / 11:30, company 09:30 included)');
select test.check((select count(*) filter (where profile_id in (test.id('d10_early'), test.id('d10_late'), test.id('d10_default'))) = 3
                          and bool_and(day_start = '10:00')
                     from private.attendance_team_rows(private.office_today(), now())),
  'Team attendance: every row starts at 10:00');
select test.check(not exists (select 1 from private.attendance_team_rows(private.office_today() - 7, now()) where day_start <> '10:00'),
  '... on past days too');
select test.check((select count(*) >= 3 and bool_and(day_start = '10:00')
                     from private.att_day_rows(private.office_today() - 2, private.office_today(),
                                               array[test.id('d10_early'), test.id('d10_late'), test.id('d10_default')])),
  'attendance statement: shift start 10:00');

set role authenticated;
select test.login('sa');
select test.check(attendance_statement_options() -> 'shifts' = '["10:00"]'::jsonb, 'attendance statement: the only shift to filter on is 10:00');
reset role;
select set_config('request.jwt.claims', '', false);

\echo '   the reminders are untouched'
select test.check((select punch_in = '09:00' from private.reminder_times(test.id('d10_early')))
                  and (select punch_in = '11:30' from private.reminder_times(test.id('d10_late')))
                  and (select punch_in = '09:30' from private.reminder_times(test.id('d10_default'))),
  'a personal or company Punch In reminder still reminds at its own time');

-- clean up
update attendance_settings set reminder_punch_in = (select reminder_punch_in from ds_company) where id;
delete from attendance_reminder_prefs where profile_id in (select id from test.users where name like 'd10\_%');
drop table ds_company, ds_before;

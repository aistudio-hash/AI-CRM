-- =============================================================================
-- Notice Board delivery and meeting invitations (migration 20270325000100).
--  Notices: a scheduled notice whose time has come reaches its audience when anyone reads the board (not only when the Worker's scheduler
--  runs); an employee added (or moved into the audience) after a notice went out receives it; "Targeted" counts the audience as it is now;
--  nobody outside an audience gets or opens the notice; a retry never notifies twice.
--  Meetings: a Team Lead's / Department Head's meeting reaches the invited employees (calendar, notification), a move and a cancellation
--  reach them too, an unrelated employee sees nothing; "Invite my team / department" returns only the caller's own team / department.
-- Reuses sa (Super Admin), hr_head (HR), dh_wab (Wabastore Department Head), th_wab (Wabastore Sales Team Lead), tm_a / ck_a / ck_b
-- (Wabastore Sales), acc_m (Accounts). Own records: notices 'ND %', meetings 'MD %'.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Notice and meeting delivery (20270325000100)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270325000100_notice_meeting_delivery.sql
\i supabase/migrations/20270325000100_notice_meeting_delivery.sql

update company_notices set status = 'ARCHIVED' where title like 'ND %' and status in ('PUBLISHED', 'SCHEDULED');
delete from meetings where title like 'MD %';
delete from test.users where name in ('nd_new', 'nd_second');
create temp table nd (k text primary key, id uuid);
grant all on nd to authenticated;
-- one request id per form and run, so the file can run again on the same database
create temp table ndk (k text primary key, val text);
insert into ndk select 'run', substr(md5(random()::text), 1, 12);
grant all on ndk to authenticated;
create or replace function test.nd_bells(p_user text, p_notice uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.notifications n where n.recipient_id = test.id(p_user) and n.type = 'COMPANY_NOTICE' and n.entity_id = p_notice $$;
create or replace function test.nd_recipient(p_user text, p_notice uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_notice_recipients r where r.notice_id = p_notice and r.profile_id = test.id(p_user)) $$;
create or replace function test.nd_inbox(p_notice uuid) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(notice_list('INBOX', p_limit => 100) -> 'items') x where (x ->> 'id')::uuid = p_notice) $$;
create or replace function test.nd_meeting_seen(p_meeting uuid) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(mtg_list(now() - interval '1 day', now() + interval '60 days')) x where (x ->> 'id')::uuid = p_meeting) $$;
create or replace function test.nd_mtg_version(p_meeting uuid) returns integer language sql stable security definer set search_path = '' as $$
  select version from public.meetings where id = p_meeting $$;
grant execute on all functions in schema test to anon, authenticated;

-- ---------------------------------------------------------------------------
\echo '   a scheduled notice whose time has come reaches everyone without the scheduler'
set role authenticated;
select test.login('sa');
insert into nd select 'sched', (notice_publish(jsonb_build_object('title', 'ND Holiday on Friday', 'body', 'The office is closed on Friday.', 'audienceType', 'COMPANY',
  'clientRequestId', 'nd-0001-' || (select val from ndk where k = 'run'), 'publishAt', now() + interval '10 minutes')) ->> 'id')::uuid;
select test.check((select notice_receipts((select id from nd where k = 'sched')) ->> 'status') = 'SCHEDULED', 'it is scheduled');
select test.check((select (r ->> 'total')::int = 0 and (r ->> 'expected')::int >= 5 from (select notice_receipts((select id from nd where k = 'sched')) r) s),
  'before it goes out: nobody targeted yet, and the receipts say how many it will reach');
-- its time comes, and the Worker's scheduler is off (SCHEDULED_ENABLED not "true"): nothing calls notice_release_due
reset role;
update company_notices set publish_at = now() - interval '1 minute' where id = (select id from nd where k = 'sched');
select test.check(not test.nd_recipient('tm_a', (select id from nd where k = 'sched')), 'the employee has not received it yet (the old behaviour)');
set role authenticated;
select test.login('tm_a');
select test.check((notice_catch_up() ->> 'released')::int >= 1, 'an employee opening the board releases it');
select test.check(test.nd_inbox((select id from nd where k = 'sched')), 'and sees it in their Notice Board');
select test.check(exists (select 1 from jsonb_array_elements(notice_pending() -> 'items') x where (x ->> 'id')::uuid = (select id from nd where k = 'sched')),
  'and in the popup queue');
reset role;
select test.check((select status = 'PUBLISHED' and released_at is not null from company_notices where id = (select id from nd where k = 'sched')), 'the notice is published');
select test.check(test.nd_bells('tm_a', (select id from nd where k = 'sched')) = 1 and test.nd_bells('acc_m', (select id from nd where k = 'sched')) = 1
                  and test.nd_bells('dh_wab', (select id from nd where k = 'sched')) = 1,
  'every employee of every department is notified once');
select test.check(test.nd_bells('sa', (select id from nd where k = 'sched')) = 0, 'not the publisher');
set role authenticated;
select test.login('acc_m');
select notice_catch_up();
select notice_catch_up();
reset role;
select test.check(test.nd_bells('acc_m', (select id from nd where k = 'sched')) = 1, 'reading again never notifies twice');
select test.check((select count(*) = 1 from company_notices where client_request_id = 'nd-0001-' || (select val from ndk where k = 'run')), 'nor creates a second notice');
set role authenticated;
select test.login('sa');
select test.check((select (r ->> 'total')::int = (r ->> 'expected')::int and (r ->> 'total')::int >= 5 from (select notice_receipts((select id from nd where k = 'sched')) r) s),
  'Targeted now counts everyone the notice is meant for');
select test.login('tm_a');
select notice_open((select id from nd where k = 'sched'));
select notice_acknowledge((select id from nd where k = 'sched'));
select test.login('sa');
select test.check((select (r ->> 'read')::int >= 1 and (r ->> 'acknowledged')::int >= 1 from (select notice_receipts((select id from nd where k = 'sched')) r) s),
  'reading and acknowledging show in the receipts');
reset role;

-- ---------------------------------------------------------------------------
\echo '   a department notice: only that department; a newly added employee of it receives it'
set role authenticated;
select test.login('hr_head');
insert into nd select 'dept', (notice_publish(jsonb_build_object('title', 'ND Wabastore targets', 'body', 'New monthly targets for Wabastore.', 'audienceType', 'DEPARTMENT',
  'departmentIds', jsonb_build_array(test.dept('wabastore')), 'clientRequestId', 'nd-0002-' || (select val from ndk where k = 'run'))) ->> 'id')::uuid;
reset role;
select test.check(test.nd_bells('tm_a', (select id from nd where k = 'dept')) = 1 and test.nd_bells('dh_wab', (select id from nd where k = 'dept')) = 1,
  'HR publishes to Wabastore: its employees are notified');
select test.check(test.nd_bells('acc_m', (select id from nd where k = 'dept')) = 0, 'Accounts is not');
-- a new Wabastore Sales team member joins after the notice went out
do $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
  values (v, 'nd.newjoiner.' || (select val from ndk where k = 'run') || '@amuwa.com', '{"full_name":"ND New Joiner"}', '{"provider":"email","providers":["email"]}');
  update auth.users set raw_app_meta_data = raw_app_meta_data || jsonb_build_object(
    'provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales'))
  where id = v;
  insert into test.users values ('nd_new', v);
end $$;
-- the account is provisioned by a deferred trigger: run it now (inside a transaction too)
set constraints all immediate;
select test.check((select status = 'ACTIVE' and private.base_department(department_id) = test.dept('wabastore') from profiles where id = test.id('nd_new')),
  'the new joiner is an active Wabastore employee');
select test.check(not test.nd_recipient('nd_new', (select id from nd where k = 'dept')), 'who was not there when the notice went out');
set role authenticated;
select test.login('nd_new');
select test.check((notice_catch_up() ->> 'added')::int >= 1, 'opening the board adds them to the live notices addressed to their department');
select test.check(test.nd_inbox((select id from nd where k = 'dept')) and test.nd_inbox((select id from nd where k = 'sched')),
  'they see the department notice and the company notice');
reset role;
select test.check(test.nd_bells('nd_new', (select id from nd where k = 'dept')) = 1, 'with one bell notification');
set role authenticated;
select test.login('acc_m');
select notice_catch_up();
select test.check(not test.nd_inbox((select id from nd where k = 'dept')), 'an Accounts employee still does not receive the Wabastore notice');
select test.must_fail($$select notice_open((select id from nd where k = 'dept'))$$, 'nor open it', 'NOT_FOUND');
reset role;
select test.check(not test.nd_recipient('acc_m', (select id from nd where k = 'dept')), 'and is never made a recipient');
select test.check((select count(*) = 0 from notification_deliveries d where d.tag = 'notice-' || (select id from nd where k = 'dept') and d.profile_id = test.id('acc_m')),
  'nor pushed');

\echo '   selected employees: only them'
set role authenticated;
select test.login('hr_head');
insert into nd select 'emps', (notice_publish(jsonb_build_object('title', 'ND Your documents', 'body', 'Bring your documents.', 'audienceType', 'EMPLOYEES',
  'employeeIds', jsonb_build_array(test.id('ck_a'), test.id('acc_m')), 'clientRequestId', 'nd-0003-' || (select val from ndk where k = 'run'))) ->> 'id')::uuid;
select test.login('ck_b');
select notice_catch_up();
select test.check(not test.nd_inbox((select id from nd where k = 'emps')), 'a colleague who was not selected does not receive it');
select test.login('ck_a');
select test.check(test.nd_inbox((select id from nd where k = 'emps')), 'a selected employee does');
reset role;

\echo '   an expired, archived or deleted notice is never delivered later'
set role authenticated;
select test.login('sa');
insert into nd select 'gone', (notice_publish(jsonb_build_object('title', 'ND Old rule', 'body', 'An old rule.', 'audienceType', 'COMPANY', 'clientRequestId', 'nd-0004-' || (select val from ndk where k = 'run'))) ->> 'id')::uuid;
select notice_delete((select id from nd where k = 'gone'));
reset role;
do $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
  values (v, 'nd.second.' || (select val from ndk where k = 'run') || '@amuwa.com', '{"full_name":"ND Second Joiner"}', '{"provider":"email","providers":["email"]}');
  update auth.users set raw_app_meta_data = raw_app_meta_data || jsonb_build_object(
    'provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales'))
  where id = v;
  insert into test.users values ('nd_second', v);
end $$;
set constraints all immediate;
-- (a second account provisioned in the same minute waits for approval; approved here, as the Super Admin would)
update profiles set status = 'ACTIVE', department_id = test.dept('wabastore'), team_id = test.team('wabastore', 'Sales') where id = test.id('nd_second') and status = 'PENDING';
set role authenticated;
select test.login('nd_second');
select notice_catch_up();
reset role;
select test.check(not test.nd_recipient('nd_second', (select id from nd where k = 'gone')), 'a deleted notice: a later employee is not added');
select test.check((select status = 'DELETED' from company_notices where id = (select id from nd where k = 'gone')), 'and it stays deleted');

\echo '   who may call it'
set role anon;
select set_config('request.jwt.claims', '', false);
select test.must_fail($$select notice_catch_up()$$, 'an anonymous caller cannot', 'permission denied');
reset role;

-- ---------------------------------------------------------------------------
\echo '   a Team Lead schedules a meeting with their team'
set role authenticated;
select test.login('th_wab');
select test.check((select count(*) >= 2 and bool_and(x ->> 'id' <> test.id('th_wab')::text)
                          and bool_or((x ->> 'id')::uuid = test.id('tm_a'))
                     from jsonb_array_elements(mtg_directory_group('TEAM')) x),
  '"Invite my team": the Team Lead''s own team members (not the Team Lead)');
select test.check((select bool_and(private.base_department(p.department_id) = test.dept('wabastore') and p.team_id = (select team_id from profiles where id = test.id('th_wab')))
                     from jsonb_array_elements(mtg_directory_group('TEAM')) x join profiles p on p.id = (x ->> 'id')::uuid),
  'nobody from another team');
select test.must_fail($$select mtg_directory_group('COMPANY')$$, 'only TEAM or DEPARTMENT', 'VALIDATION_ERROR');
insert into nd select 'team', (mtg_create(jsonb_build_object('title', 'MD Sales stand-up', 'kind', 'MEETING', 'mode', 'IN_PERSON', 'location', 'Conference room 2',
  'startsAt', date_trunc('hour', now()) + interval '9 days 10 hours', 'endsAt', date_trunc('hour', now()) + interval '9 days 11 hours',
  'attendeeIds', (select jsonb_agg(x -> 'id') from jsonb_array_elements(mtg_directory_group('TEAM')) x))) ->> 'id')::uuid;
reset role;
select test.check((select count(*) >= 2 from meeting_attendees where meeting_id = (select id from nd where k = 'team') and profile_id is not null),
  'saved with its organiser, time and invited team members');
select test.check((select host_id = test.id('th_wab') and created_by = test.id('th_wab') and status = 'SCHEDULED' and location = 'Conference room 2'
                     from meetings where id = (select id from nd where k = 'team')), 'the organiser, the place and the status are stored');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tm_a') and type = 'MEETING_INVITED' and entity_id = (select id from nd where k = 'team')),
  'the team member gets an in-app notification');
set role authenticated;
select test.login('tm_a');
select test.check(test.nd_meeting_seen((select id from nd where k = 'team')), 'and sees the meeting in their Meetings (next week included)');
select test.check((select x ->> 'title' = 'MD Sales stand-up' and x ->> 'hostName' is not null and x ->> 'status' = 'SCHEDULED' and x ->> 'location' = 'Conference room 2'
                     from jsonb_array_elements(mtg_list(now(), now() + interval '60 days')) x where (x ->> 'id')::uuid = (select id from nd where k = 'team')),
  'with the title, the organiser, the status and the place');
select test.check((mtg_detail((select id from nd where k = 'team')) ->> 'id')::uuid = (select id from nd where k = 'team'), 'and can open it');
select test.login('acc_m');
select test.check(not test.nd_meeting_seen((select id from nd where k = 'team')), 'an employee of an unrelated department does not see it');
select test.must_fail($$select mtg_detail((select id from nd where k = 'team'))$$, 'nor open it', 'NOT_FOUND');
reset role;

\echo '   the organiser moves it, then cancels it: the team is told'
set role authenticated;
select test.login('th_wab');
select mtg_reschedule((select id from nd where k = 'team'), date_trunc('hour', now()) + interval '10 days 15 hours', date_trunc('hour', now()) + interval '10 days 16 hours',
  'Clash with the review', test.nd_mtg_version((select id from nd where k = 'team')));
select test.login('tm_a');
select test.check((select (x ->> 'startsAt')::timestamptz = date_trunc('hour', now()) + interval '10 days 15 hours'
                     from jsonb_array_elements(mtg_list(now(), now() + interval '60 days')) x where (x ->> 'id')::uuid = (select id from nd where k = 'team')),
  'the team member sees the new time');
reset role;
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('tm_a') and entity_id = (select id from nd where k = 'team') and type <> 'MEETING_INVITED'),
  'and is notified of the move');
set role authenticated;
select test.login('th_wab');
select mtg_cancel((select id from nd where k = 'team'), 'Target review moved', test.nd_mtg_version((select id from nd where k = 'team')));
select test.login('tm_a');
select test.check((select x ->> 'status' = 'CANCELLED' from jsonb_array_elements(mtg_list(now(), now() + interval '60 days')) x where (x ->> 'id')::uuid = (select id from nd where k = 'team')),
  'the cancellation shows for the team member');
reset role;
select test.check((select count(*) >= 2 from notifications where recipient_id = test.id('tm_a') and entity_id = (select id from nd where k = 'team') and type <> 'MEETING_INVITED'),
  'and they are notified of it');

\echo '   a Department Head schedules a meeting with their department'
set role authenticated;
select test.login('dh_wab');
select test.check((select count(*) >= 3 and bool_and(private.base_department(p.department_id) = test.dept('wabastore'))
                     from jsonb_array_elements(mtg_directory_group('DEPARTMENT')) x join profiles p on p.id = (x ->> 'id')::uuid),
  '"Invite my department": only Wabastore employees');
insert into nd select 'dept_mtg', (mtg_create(jsonb_build_object('title', 'MD Wabastore monthly review', 'kind', 'MEETING', 'mode', 'ONLINE_LINK', 'meetLink', 'https://meet.example.com/abc',
  'startsAt', date_trunc('hour', now()) + interval '5 days 12 hours', 'endsAt', date_trunc('hour', now()) + interval '5 days 13 hours',
  'attendeeIds', (select jsonb_agg(x -> 'id') from (select x from jsonb_array_elements(mtg_directory_group('DEPARTMENT')) x limit 30) s))) ->> 'id')::uuid;
select test.login('ck_b');
select test.check((select x ->> 'meetLink' = 'https://meet.example.com/abc' from jsonb_array_elements(mtg_list(now(), now() + interval '60 days')) x
                    where (x ->> 'id')::uuid = (select id from nd where k = 'dept_mtg')),
  'a department employee sees it, with the meeting link');
select test.login('acc_m');
select test.check(not test.nd_meeting_seen((select id from nd where k = 'dept_mtg')), 'Accounts does not');
reset role;

\echo '   tidy up'
update company_notices set status = 'ARCHIVED' where title like 'ND %' and status in ('PUBLISHED', 'SCHEDULED');

-- =============================================================================
-- HR's reports to the Super Admin (migration 20270719000100): only the named HR member sends; the Super Admin reads all of them and is told; a
-- sender reads only their own; everybody else is refused; types, size, title and link are checked; a file is not sent before its upload completed;
-- opening marks it as seen once. Own people; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- HR reports to the Super Admin'
reset role;
select set_config('request.jwt.claims', '', false);
delete from auth.users where email like 'hmr.%@example.com';
delete from test.users where name like 'hmr\_%';
create or replace function test.hmrmk(p_name text, p_full text, p_dept text default 'hr') returns uuid language sql as $$
  select test.create_auth_user(p_name, 'hmr.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', p_full),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER',
      'provisioned_team_id', case when p_dept = 'hr' then (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1) else test.team('wabastore', 'Sales') end)) $$;
select test.hmrmk('hmr_simran', 'Simran  KUMARI'), test.hmrmk('hmr_other', 'HMR Other HR'), test.hmrmk('hmr_sales', 'HMR Sales', 'sales');
\i supabase/migrations/20270719000100_hr_reports_to_super_admin.sql
\i supabase/migrations/20270719000100_hr_reports_to_super_admin.sql
create or replace function test.hmrow(p_id text) returns public.hr_md_reports language sql security definer as $$ select * from public.hr_md_reports where id = p_id::uuid $$;
create or replace function test.hmrnotes(p_id text) returns bigint language sql security definer as $$
  select count(*) from public.notifications where entity_type = 'hr_md_report' and entity_id = p_id::uuid and recipient_id = test.id('sa') and type = 'HR_REPORT_TO_MD' $$;
create or replace function test.hmraudit(p_id text) returns bigint language sql security definer as $$
  select count(*) from public.audit_logs where entity_id = p_id::uuid and action = 'HR_REPORT_SENT_TO_MD' $$;
grant execute on all functions in schema test to anon, authenticated;
select test.check((select array_agg(profile_id) from hr_report_senders) = array[test.id('hmr_simran')], 'the migration names the one active HR member called Simran Kumari, once');

set role authenticated;
\echo '   who may send and read'
select test.login('hmr_simran');
select test.check(hr_md_report_access() = '{"canSend": true, "canRead": false}', 'she may send');
select test.login('sa');
select test.check(hr_md_report_access() = '{"canSend": false, "canRead": true}', 'the Super Admin reads');
select test.must_fail($$select hr_md_report_send_link('A title', null, 'https://docs.google.com/spreadsheets/d/x')$$, 'the Super Admin does not send to themselves', 'FORBIDDEN');
select test.login('hmr_other');
select test.check(hr_md_report_access() = '{"canSend": false, "canRead": false}', 'another HR member: neither');
select test.must_fail($$select hr_md_report_send_link('A title', null, 'https://docs.google.com/spreadsheets/d/x')$$, 'another HR member cannot send a link', 'FORBIDDEN');
select test.must_fail($$select hr_md_report_begin_upload('A title', null, 'a.pdf', 'application/pdf', 10)$$, 'nor a file', 'FORBIDDEN');
select test.must_fail($$select hr_md_reports_list()$$, 'nor read the list', 'FORBIDDEN');
select test.login('hmr_sales');
select test.must_fail($$select hr_md_reports_list()$$, 'another department is refused', 'FORBIDDEN');
select test.must_fail($$select hr_md_report_send_link('A title', null, 'https://docs.google.com/spreadsheets/d/x')$$, 'and cannot send', 'FORBIDDEN');

\echo '   what a report may be'
select test.login('hmr_simran');
select test.must_fail($$select hr_md_report_begin_upload('A', null, 'a.pdf', 'application/pdf', 10)$$, 'a title is needed', 'VALIDATION_ERROR');
select test.must_fail($$select hr_md_report_begin_upload('A title', null, 'a.exe', 'application/x-msdownload', 10)$$, 'another type is refused', 'VALIDATION_ERROR');
select test.must_fail($$select hr_md_report_begin_upload('A title', null, 'a.pdf', 'application/pdf', 10485761)$$, 'more than 10 MB is refused', 'VALIDATION_ERROR');
select test.must_fail(format('select hr_md_report_send_link(''A title'', null, %L)', u), 'not a Google link: ' || u, 'VALIDATION_ERROR')
  from unnest(array['http://docs.google.com/x', 'https://docs.google.com.evil.example/x', 'https://evil.example/?https://docs.google.com/x', 'javascript:alert(1)', 'https://docs.google.com@evil.example/x', '']) u;

\echo '   a file'
select set_config('hmr.f', (hr_md_report_begin_upload(' Weekly review ', ' Please read ', 'Week 1 (final).xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 500)).id::text, false);
select test.check((test.hmrow(current_setting('hmr.f'))).status = 'PENDING' and (test.hmrow(current_setting('hmr.f'))).storage_bucket = 'hr-md-reports'
  and test.hmrnotes(current_setting('hmr.f')) = 0 and hr_md_reports_list() ->> 'total' = '0', 'booked, not sent: nobody is told and it is not listed');
select test.login('sa');
select test.must_fail(format('select hr_md_report_open(%L)', current_setting('hmr.f')), 'and the Super Admin cannot open it yet', 'NOT_FOUND');
select test.login('hmr_other');
select test.must_fail(format('select hr_md_report_complete_upload(%L, 500)', current_setting('hmr.f')), 'nobody else completes it', 'FORBIDDEN');
select hr_md_report_abort_upload(current_setting('hmr.f')::uuid);
select test.check((test.hmrow(current_setting('hmr.f'))).status = 'PENDING', 'nor aborts it');
select test.login('hmr_simran');
select hr_md_report_complete_upload(current_setting('hmr.f')::uuid, 600, 'etag');
select hr_md_report_complete_upload(current_setting('hmr.f')::uuid, 600, 'etag');
select test.check((test.hmrow(current_setting('hmr.f'))).status = 'SENT' and (test.hmrow(current_setting('hmr.f'))).size_bytes = 600 and (test.hmrow(current_setting('hmr.f'))).title = 'Weekly review'
  and test.hmrnotes(current_setting('hmr.f')) = 1 and test.hmraudit(current_setting('hmr.f')) = 1, 'sent once, even when the answer was lost and it is completed again: one notification, one audit entry');
select set_config('hmr.g', (hr_md_report_begin_upload('Second', null, 'b.pdf', 'application/pdf', 10)).id::text, false);
select hr_md_report_abort_upload(current_setting('hmr.g')::uuid);
select test.must_fail(format('select hr_md_report_complete_upload(%L, 10)', current_setting('hmr.g')), 'an aborted upload is never sent', 'NOT_FOUND');

\echo '   a Google Sheet'
select set_config('hmr.l', hr_md_report_send_link('Sheet review', null, 'https://docs.google.com/spreadsheets/d/abc/edit?gid=0#gid=0') ->> 'id', false);
select test.check(hr_md_report_send_link('Sheet review', null, 'https://docs.google.com/spreadsheets/d/abc/edit?gid=0#gid=0') ->> 'id' = current_setting('hmr.l')
  and test.hmrnotes(current_setting('hmr.l')) = 1, 'a double press sends it once');
select (hr_md_report_open(current_setting('hmr.l')::uuid)).id is not null;
select test.check((test.hmrow(current_setting('hmr.l'))).seen_at is null and (hr_md_reports_list() ->> 'total')::int = 2, 'the sender sees both and opening their own does not mark it as seen');

\echo '   the Super Admin'
select test.login('sa');
select test.check((hr_md_reports_list() ->> 'total')::int = 2 and (hr_md_reports_list() ->> 'unseen')::int = 2 and jsonb_array_length(hr_md_reports_list(1, 1) -> 'rows') = 1, 'lists them, in pages');
select test.check((hr_md_report_open(current_setting('hmr.l')::uuid)).link_url like 'https://docs.google.com/%' and (test.hmrow(current_setting('hmr.l'))).seen_by = test.id('sa'), 'opening gives the link and marks it as seen');
select test.check((hr_md_reports_list() ->> 'unseen')::int = 1, 'one is still new');
select test.login('hmr_other');
select test.must_fail(format('select hr_md_report_open(%L)', current_setting('hmr.f')), 'another HR member cannot open a report', 'FORBIDDEN');

\echo '   a second sender, and a sender who leaves'
reset role;
insert into hr_report_senders (profile_id) values (test.id('hmr_other')), (test.id('hmr_sales'));
set role authenticated;
select test.login('hmr_other');
select test.check(hr_md_reports_list() ->> 'total' = '0', 'a second sender does not see the first one''s reports');
select test.must_fail(format('select hr_md_report_open(%L)', current_setting('hmr.f')), 'nor opens them', 'NOT_FOUND');
select test.login('hmr_sales');
select test.must_fail($$select hr_md_reports_list()$$, 'somebody outside HR may not send even when named', 'FORBIDDEN');
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('hmr_simran');
set role authenticated;
select test.login('hmr_simran');
select test.must_fail($$select hr_md_reports_list()$$, 'an inactive sender is refused', 'FORBIDDEN');

\echo '   no way around the functions'
select test.must_fail('select * from public.hr_md_reports', 'the reports cannot be read directly', 'permission denied');
select test.must_fail('insert into public.hr_report_senders (profile_id) values (auth.uid())', 'nobody names themselves', 'permission denied');
set role anon;
select test.must_fail('select public.hr_md_report_access()', 'nothing works without signing in', 'permission denied');
reset role;
select set_config('request.jwt.claims', '', false);
delete from notifications where entity_type = 'hr_md_report';
delete from hr_md_reports;
delete from hr_report_senders;
delete from auth.users where email like 'hmr.%@example.com';
delete from test.users where name like 'hmr\_%';
\echo '=== HR REPORTS TO THE SUPER ADMIN TESTS PASSED ==='

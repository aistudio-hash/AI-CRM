-- =============================================================================
-- Editing HR's reports to the Super Admin (migration 20270720000100): the same report changes (no duplicate), only its own sender edits it, a new
-- file counts only after its upload completed, the earlier version is kept and never listed, and the Super Admin sees it as updated.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- HR reports to the Super Admin: editing'
reset role;
select set_config('request.jwt.claims', '', false);
delete from auth.users where email like 'hme.%@example.com';
delete from test.users where name like 'hme\_%';
select test.create_auth_user(n, 'hme.' || n || '@example.com', jsonb_build_object('full_name', n), jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER',
  'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1))) from unnest(array['hme_a', 'hme_b', 'hme_c']) n;
insert into hr_report_senders (profile_id) values (test.id('hme_a')), (test.id('hme_b'));
create or replace function test.hmerow(p_id text) returns public.hr_md_reports language sql security definer as $$ select * from public.hr_md_reports where id = p_id::uuid $$;
create or replace function test.hmenotes(p_id text) returns bigint language sql security definer as $$
  select count(*) from public.notifications where entity_id = p_id::uuid and recipient_id = test.id('sa') and title like 'HR report updated:%' $$;
grant execute on all functions in schema test to anon, authenticated;
set role authenticated;
-- a report sent before the migration is run again below
select test.login('hme_a');
select set_config('hme.f', (hr_md_report_begin_upload('Week 1', 'first', 'w1.pdf', 'application/pdf', 100)).id::text, false);
select hr_md_report_complete_upload(current_setting('hme.f')::uuid, 100, 'e1');
select set_config('hme.l', hr_md_report_send_link('Sheet', null, 'https://docs.google.com/spreadsheets/d/one') ->> 'id', false);
reset role;
\i supabase/migrations/20270720000100_hr_reports_edit.sql
\i supabase/migrations/20270720000100_hr_reports_edit.sql
set role authenticated;
select test.login('sa');
select hr_md_report_open(current_setting('hme.f')::uuid);
select hr_md_report_open(current_setting('hme.l')::uuid);
select test.check((hr_md_reports_list() ->> 'total')::int = 2 and hr_md_reports_list() -> 'rows' -> 0 ->> 'url' is null, 'reports sent before are kept; the link is not in the Super Admin''s list');

\echo '   title, note and link'
select test.login('hme_a');
select test.check(hr_md_report_update(current_setting('hme.l')::uuid, 'Sheet', '  ', 'https://docs.google.com/spreadsheets/d/one') ->> 'updatedAt' is null
  and (test.hmerow(current_setting('hme.l'))).seen_at is not null and test.hmenotes(current_setting('hme.l')) = 0, 'saving without a change changes nothing and tells nobody');
select test.check((hr_md_report_update(current_setting('hme.l')::uuid, ' Sheet two ', 'see tab 2', 'https://docs.google.com/spreadsheets/d/two')) ->> 'url' = 'https://docs.google.com/spreadsheets/d/two', 'the link is changed');
select test.check(r.title = 'Sheet two' and r.note = 'see tab 2' and r.updated_at is not null and r.seen_at is null and test.hmenotes(r.id::text) = 1, 'with the title and the note; it is unseen again and the Super Admin is told')
  from test.hmerow(current_setting('hme.l')) r;
select test.check((hr_md_report_update(current_setting('hme.f')::uuid, 'Week 1 final', null)) ->> 'fileName' = 'w1.pdf', 'a file report keeps its file when only the words change');
select test.must_fail(format('select hr_md_report_update(%L, ''x'', null)', current_setting('hme.f')), 'a title is still needed', 'VALIDATION_ERROR');
select test.must_fail(format('select hr_md_report_update(%L, ''Sheet'', null, ''https://evil.example/x'')', current_setting('hme.l')), 'only a Google link', 'VALIDATION_ERROR');
select test.must_fail(format('select hr_md_report_update(%L, ''Week'', null, ''https://docs.google.com/x'')', current_setting('hme.f')), 'a file does not become a link', 'VALIDATION_ERROR');
select test.must_fail(format('select hr_md_report_begin_replace(%L, ''Sheet'', null, ''a.pdf'', ''application/pdf'', 5)', current_setting('hme.l')), 'nor a link a file', 'VALIDATION_ERROR');

\echo '   a new file'
select set_config('hme.p', (hr_md_report_begin_replace(current_setting('hme.f')::uuid, 'Week 1 v2', 'second', 'w2.csv', 'text/csv', 50)).id::text, false);
select test.check((test.hmerow(current_setting('hme.f'))).file_name = 'w1.pdf' and (test.hmerow(current_setting('hme.f'))).title = 'Week 1 final' and (hr_md_reports_list() ->> 'total')::int = 2,
  'until the upload is complete the report is unchanged and nothing is added');
select hr_md_report_abort_upload(current_setting('hme.p')::uuid);
select test.must_fail(format('select hr_md_report_complete_upload(%L, 50)', current_setting('hme.p')), 'a failed upload never replaces the file', 'NOT_FOUND');
select set_config('hme.p', (hr_md_report_begin_replace(current_setting('hme.f')::uuid, 'Week 1 v2', 'second', 'w2.csv', 'text/csv', 50)).id::text, false);
select set_config('hme.path', (test.hmerow(current_setting('hme.p'))).storage_path, false), set_config('hme.sent', (test.hmerow(current_setting('hme.f'))).sent_at::text, false);
select test.check(hr_md_report_complete_upload(current_setting('hme.p')::uuid, 60, 'e2') ->> 'id' = current_setting('hme.f'), 'the new file goes into the same report');
select test.check(hr_md_report_complete_upload(current_setting('hme.p')::uuid, 60, 'e2') ->> 'id' = current_setting('hme.f'), 'completing it twice gives the same report');
select test.check(r.file_name = 'w2.csv' and r.mime_type = 'text/csv' and r.size_bytes = 60 and r.title = 'Week 1 v2' and r.note = 'second' and r.storage_path = current_setting('hme.path')
  and r.storage_etag = 'e2' and r.sent_at = current_setting('hme.sent')::timestamptz and r.updated_at is not null, 'with its new file, words and "updated", and the same submission date')
  from test.hmerow(current_setting('hme.f')) r;
select test.check(r.status = 'REPLACED' and r.file_name = 'w1.pdf' and r.storage_etag = 'e1' and r.title = 'Week 1 final', 'the earlier version is kept') from test.hmerow(current_setting('hme.p')) r;
select test.check((hr_md_reports_list() ->> 'total')::int = 2 and hr_md_reports_list() -> 'rows' -> 0 ->> 'id' = current_setting('hme.f'), 'no duplicate, and the last edited report is first');
select test.login('sa');
select test.check((hr_md_report_open(current_setting('hme.f')::uuid)).storage_path = current_setting('hme.path') and (hr_md_reports_list() ->> 'total')::int = 2, 'the Super Admin opens the new version');
select test.must_fail(format('select hr_md_report_open(%L)', current_setting('hme.p')), 'the earlier version is not opened as a report', 'NOT_FOUND');

\echo '   who may edit'
select test.must_fail(format('select hr_md_report_update(%L, ''Mine now'', null)', current_setting('hme.f')), 'the Super Admin does not edit', 'FORBIDDEN');
select test.login('hme_b');
select test.must_fail(format('select hr_md_report_update(%L, ''Mine now'', null)', current_setting('hme.f')), 'another sender does not edit it', 'NOT_FOUND');
select test.must_fail(format('select hr_md_report_begin_replace(%L, ''Mine now'', null, ''a.pdf'', ''application/pdf'', 5)', current_setting('hme.f')), 'nor replaces its file', 'NOT_FOUND');
select test.login('hme_c');
select test.must_fail(format('select hr_md_report_update(%L, ''Mine now'', null)', current_setting('hme.f')), 'an HR member who is not a sender is refused', 'FORBIDDEN');
select test.must_fail(format('select hr_md_report_begin_replace(%L, ''Mine now'', null, ''a.pdf'', ''application/pdf'', 5)', current_setting('hme.f')), 'for a file too', 'FORBIDDEN');
select test.must_fail(format('update public.hr_md_reports set title = ''x'' where id = %L', current_setting('hme.f')), 'the table cannot be changed directly', 'permission denied');
set role anon;
select test.must_fail(format('select public.hr_md_report_update(%L, ''Mine now'', null)', current_setting('hme.f')), 'nothing works without signing in', 'permission denied');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check((select count(*) = 2 and bool_and(a.metadata -> 'before' ->> 'title' is not null and a.metadata -> 'after' ->> 'title' is not null) from audit_logs a
  where a.action = 'HR_REPORT_TO_MD_EDITED' and a.entity_id = current_setting('hme.f')::uuid), 'each edit is in the audit log with before and after');
delete from notifications where entity_type = 'hr_md_report';
delete from hr_md_reports;
delete from hr_report_senders;
delete from auth.users where email like 'hme.%@example.com';
delete from test.users where name like 'hme\_%';
\echo '=== HR REPORTS EDIT TESTS PASSED ==='

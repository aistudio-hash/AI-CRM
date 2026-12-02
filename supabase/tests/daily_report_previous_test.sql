-- =============================================================================
-- Daily Report: Previous Reports (migration 20270326000100). The author lists, previews, edits and resubmits their own submitted reports; an
-- edit needs approval again, keeps the earlier version and its approvals, never makes a second report, and sends an already reviewed weekly
-- report back through its approval. Runs last among the report suites; reuses th_wab (Wabastore Sales Team Lead), ai_tl1 / ai_tm1b (AI Studio),
-- hrp_viewer (the HR employee named for AI Studio, from ai_studio_hr_performance_test). Report dates used: 40 to 46 days back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Daily Report: Previous Reports (preview, edit and resubmit, approval at each level)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270326000100_daily_report_previous_reports.sql
\i supabase/migrations/20270326000100_daily_report_previous_reports.sql

create or replace function test.pw(n integer) returns text language sql immutable as $$ select string_agg('word' || g, ' ') from generate_series(1, n) g $$;
create or replace function test.pday(n integer) returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date - n $$;
create table if not exists prv (k text primary key, v uuid);
grant all on prv to authenticated;
create or replace function test.prv(p text) returns uuid language sql stable security definer set search_path = '' as $$ select v from public.prv where k = p $$;
create or replace function test.login_prv(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', test.prv(p), 'role', 'authenticated')::text, false) $$;
create or replace function test.pnotes(p_person uuid, p_type text, p_entity uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p_person and type = p_type and entity_id = p_entity $$;
create or replace function test.stage(p jsonb, p_key text) returns text language sql immutable as $$
  select s ->> 'status' from jsonb_array_elements(p -> 'stages') s where s ->> 'key' = p_key $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
\echo '   work reports (every department except AI Studio)'
-- ---------------------------------------------------------------------------
select test.create_auth_user('prv_m', 'prv.m@amuwa.com', '{"full_name":"PRV Member"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
select test.create_auth_user('prv_o', 'prv.o@amuwa.com', '{"full_name":"PRV Other"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
insert into prv values ('m', test.id('prv_m')), ('o', test.id('prv_o')) on conflict (k) do update set v = excluded.v;
insert into prv select 'lead', private.direct_lead_of(test.id('prv_m')) on conflict (k) do update set v = excluded.v;
insert into prv select 'dh', p.id from public.profiles p, public.profiles m
  where m.id = test.id('prv_m') and p.role = 'DEPARTMENT_HEAD' and p.status = 'ACTIVE' and private.head_covers(p.id, private.base_department(m.department_id), m.team_id)
  order by p.created_at limit 1 on conflict (k) do update set v = excluded.v;
select test.check(test.prv('lead') is not null and test.prv('dh') is not null, 'fixtures: the member has a Team Lead and a Department Head');
delete from public.work_reports where author_id in (test.prv('m'), test.prv('o'));

set role authenticated;
select test.login_prv('m');
-- 1. a new daily report (with an assigned-task list that is empty: a report without tasks)
insert into prv select 'r1', (work_report_save(null, 'Daily report', test.pday(40), 'DAILY', test.pday(40), test.pday(40),
  jsonb_build_object('workCompleted', test.pw(12), 'pendingWork', 'Follow up two customers')) ->> 'id')::uuid on conflict (k) do update set v = excluded.v;
select test.check(work_report_submit(test.prv('r1')) ->> 'status' = 'SUBMITTED', 'the member submits a daily report (no assigned task)');
insert into prv select 'r2', (work_report_save(null, 'Daily report', test.pday(41), 'DAILY', test.pday(41), test.pday(41),
  jsonb_build_object('workCompleted', test.pw(11))) ->> 'id')::uuid on conflict (k) do update set v = excluded.v;
select work_report_submit(test.prv('r2'));
insert into prv select 'draft', (work_report_save(null, 'Daily report', test.pday(42), 'DAILY', test.pday(42), test.pday(42),
  jsonb_build_object('workCompleted', 'short')) ->> 'id')::uuid on conflict (k) do update set v = excluded.v;

-- 2. Previous Reports lists the submitted reports, latest first, never a draft
select test.check((select (p ->> 'total')::int = 2 and p #>> '{items,0,id}' = test.prv('r1')::text and p #>> '{items,1,id}' = test.prv('r2')::text
                     from (select work_reports_previous() p) x), 'Previous Reports lists both submitted reports, latest first, without the draft');
select test.check((select p #>> '{items,0,finalStatus}' = 'PENDING' and test.stage(p -> 'items' -> 0, 'TEAM_LEAD') = 'PENDING'
                     and test.stage(p -> 'items' -> 0, 'DEPARTMENT_HEAD') = 'AWAITING_PREVIOUS' and test.stage(p -> 'items' -> 0, 'OPERATIONS_HEAD') = 'AWAITING_PREVIOUS'
                     and jsonb_array_length(p #> '{items,0,tasks}') = 0 and (p #>> '{items,0,canEdit}')::boolean from (select work_reports_previous() p) x),
  'each level has its own status: Team Lead pending, Department Head and Operations Head waiting for the earlier step');
select test.check((work_reports_previous(test.pday(41), test.pday(41)) ->> 'total')::int = 1, 'the date-range filter');
select test.check((work_reports_previous(null, null, 'APPROVED') ->> 'total')::int = 0 and (work_reports_previous(null, null, 'PENDING') ->> 'total')::int = 2, 'the approval-status filter');
select test.check((work_reports_previous(null, null, null, 'two customers') ->> 'total')::int = 1, 'the search');
select test.check((work_reports_previous(null, null, null, null, 2, 1) #>> '{items,0,id}') = test.prv('r2')::text, 'the pagination');
select test.must_fail($$select work_reports_previous(null, null, 'NOPE')$$, 'an unknown status is refused', 'VALIDATION_ERROR');
select test.must_fail($$select work_reports_previous(test.pday(1), test.pday(5))$$, 'a reversed date range is refused', 'start date is after');

-- 3. preview: the saved data
select test.check((select p ->> 'employeeName' = 'PRV Member' and p ->> 'department' is not null and p ->> 'pendingWork' = 'Follow up two customers'
                     and p ->> 'workCompleted' = test.pw(12) and p ->> 'firstSubmittedAt' is not null and p ->> 'lastEditedAt' is null
                     and p ->> 'reportDate' = test.pday(40)::text from (select work_report_previous_get(test.prv('r1')) p) x),
  'the preview shows the saved report: employee, department, date, the three fields, the original submission time');
select test.must_fail($$select work_report_previous_get(test.prv('draft'))$$, 'a draft is not a previous report', 'NOT_FOUND');

-- 15. nobody edits or previews another employee's report
select test.login_prv('o');
select test.must_fail($$select work_report_previous_get(test.prv('r1'))$$, 'another employee cannot preview it', 'NOT_FOUND');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(15), null, null, null)$$, 'another employee cannot edit it', 'NOT_FOUND');
select test.check((work_reports_previous() ->> 'total')::int = 0, 'and does not see it in their own list');
select test.login_uuid(test.prv('lead'));
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(15), null, null, null)$$, 'the Team Lead cannot edit it through this function either', 'NOT_FOUND');

-- 4. editing a pending report: one report, a new version, still with the Team Lead
select test.login_prv('m');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(9), null, null, null)$$, 'Work Completed below 10 words is refused', 'at least 10 words');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(151), null, null, null)$$, 'Work Completed above 150 words is refused', 'at most 150 words');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(12), test.pw(151), null, null)$$, 'Work Pending above its limit is refused', 'Work Pending can have at most');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(12), null, test.pw(51), null)$$, 'an Additional Note above 50 words is refused', 'Additional Note can have at most 50');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(12), 'Follow up two customers', null, null)$$, 'an edit that changes nothing is refused', 'Nothing was changed');
select test.must_fail($$select work_report_edit_resubmit(test.prv('r1'), test.pw(13), null, null, 7)$$, 'a stale version is refused (concurrent edit)', 'changed while you were editing');
select test.check((select p ->> 'revision' = '2' and p ->> 'finalStatus' = 'RESUBMITTED' and test.stage(p, 'TEAM_LEAD') = 'RESUBMITTED' and p ->> 'lastEditedAt' is not null
                     and p ->> 'reportDate' = test.pday(40)::text and jsonb_array_length(p -> 'revisions') = 1
                     from (select work_report_edit_resubmit(test.prv('r1'), test.pw(13), 'Follow up three customers', 'Edited note', 1) p) x),
  'the member edits a pending report: version 2, Resubmitted to the Team Lead, the report date kept, version 1 kept');
reset role;
select test.check((select count(*) = 1 from public.work_reports where author_id = test.prv('m') and report_date = test.pday(40)), 'no second report is made');
select test.check((select status = 'SUBMITTED' and tl_status = 'PENDING' and team_lead_id = test.prv('lead') and edit_count = 1 and first_submitted_at < submitted_at
                     from public.work_reports where id = test.prv('r1')), 'it waits for the Team Lead; the original submission time is kept');
select test.check(test.pnotes(test.prv('lead'), 'REPORT_EDITED_RESUBMITTED', test.prv('r1')) = 1, 'the Team Lead is notified that the report was modified');

-- 5 / 7 / 8 / 9. an approved report is edited: the approvals are reset, the Team Lead approves again, the status follows
set role authenticated;
select test.login_uuid(test.prv('lead'));
select test.check((select count(*) = 1 from jsonb_array_elements(work_reports_inbox('SUBMITTED') -> 'items') i where i ->> 'id' = test.prv('r1')::text),
  'the edited report is in the Team Lead''s reports awaiting approval');
select test.check((work_report_review(test.prv('r1'), 'APPROVED', null) ->> 'status') = 'PENDING_DEPARTMENT_HEAD', 'the Team Lead approves the edited report');
select test.login_uuid(test.prv('dh'));
select test.check((work_report_review(test.prv('r1'), 'APPROVED', null) ->> 'status') = 'APPROVED', 'the Department Head approves it: fully approved');
select test.login_prv('m');
select test.check((select p ->> 'finalStatus' = 'APPROVED' and test.stage(p, 'TEAM_LEAD') = 'APPROVED' and test.stage(p, 'DEPARTMENT_HEAD') = 'APPROVED'
                     from (select work_report_previous_get(test.prv('r1')) p) x), 'the member sees Approved at the Team Lead and the Department Head');
-- a weekly report already approved for that day (inserted directly: its own suites test the weekly cycle)
reset role;
insert into public.work_report_packages (department_id, division, period_type, period_start, period_end, status, submitted_by, submitted_by_name, oh_reviewer_id, oh_reviewer_name, oh_reviewed_at, sent_to_hr_at, title)
select r.department_id, private.report_division(r), 'WEEKLY', test.pday(40), test.pday(40), 'SENT_TO_HR', test.prv('dh'), 'PRV DH', test.prv('dh'), 'PRV OH', now(), now(), 'PRV week'
  from public.work_reports r where r.id = test.prv('r1')
on conflict do nothing;
insert into prv select 'pkg', k.id from public.work_report_packages k, public.work_reports r
 where r.id = test.prv('r1') and k.department_id = r.department_id and k.period_start = test.pday(40) and k.period_end = test.pday(40)
on conflict (k) do update set v = excluded.v;
set role authenticated;
select test.login_prv('m');
select test.check(test.stage(work_report_previous_get(test.prv('r1')), 'OPERATIONS_HEAD') = 'APPROVED', '10. the Operations Head''s weekly review is shown from the weekly report');
select test.check((select p ->> 'revision' = '3' and test.stage(p, 'TEAM_LEAD') = 'RESUBMITTED' and test.stage(p, 'DEPARTMENT_HEAD') = 'AWAITING_PREVIOUS'
                     and test.stage(p, 'OPERATIONS_HEAD') = 'RETURNED' and jsonb_array_length(p -> 'revisions') = 2
                     and (select v ->> 'finalStatus' = 'APPROVED' and test.stage(v, 'TEAM_LEAD') = 'APPROVED' from jsonb_array_elements(p -> 'revisions') v where v ->> 'revision' = '2')
                     from (select work_report_edit_resubmit(test.prv('r1'), test.pw(14), null, null, 2) p) x),
  'the member edits the APPROVED report: the approval does not carry over; the approved version 2 and its approvals are kept');
reset role;
select test.check((select status = 'SUBMITTED' and tl_status = 'PENDING' and dh_status is null and tl_reviewer_id is null from public.work_reports where id = test.prv('r1')),
  'the current version is Pending Team Lead Approval again');
select test.check((select status = 'REVISION_REQUIRED' and daily_edit_flagged_at is not null from public.work_report_packages where id = test.prv('pkg')),
  'the weekly report that covered the day goes back to the Department Head for revision and reapproval');
select test.check((select count(*) = 1 from public.work_report_package_events where package_id = test.prv('pkg') and action = 'REVISION_REQUESTED'), 'and that step is in its history');
select test.check(test.pnotes(test.prv('dh'), 'REPORT_WEEKLY_DAILY_EDITED', test.prv('pkg')) = 1, 'the Department Head is told');
select test.check(test.pnotes(test.prv('dh'), 'REPORT_EDITED_APPROVAL_RESET', test.prv('r1')) = 1, 'the Department Head who approved it is told the approval no longer applies');
select test.check((select count(*) = 2 from public.daily_report_revisions where source = 'WORK_REPORT' and report_id = test.prv('r1')), '14. two earlier versions are kept');
select test.check((select count(*) >= 2 from public.work_report_events where report_id = test.prv('r1') and action = 'APPROVED'), '14. the earlier approvals stay in the history');
select test.check((select count(*) = 1 from public.audit_logs where entity_id = test.prv('r1') and action = 'WORK_REPORT_EDITED_RESUBMITTED' and (metadata ->> 'weeklyFlagged')::boolean), 'the edit is audited');

-- 6. a returned and a rejected report are edited and resubmitted
set role authenticated;
select test.login_uuid(test.prv('lead'));
select work_report_review(test.prv('r2'), 'REVISION_REQUIRED', 'Name the customers');
select test.login_prv('m');
select test.check((select p ->> 'finalStatus' = 'RETURNED' and test.stage(p, 'TEAM_LEAD') = 'RETURNED'
                     and (select s ->> 'comment' from jsonb_array_elements(p -> 'stages') s where s ->> 'key' = 'TEAM_LEAD') = 'Name the customers'
                     from (select work_report_previous_get(test.prv('r2')) p) x), 'a returned report shows Returned and the Team Lead''s remarks');
select test.check(work_report_edit_resubmit(test.prv('r2'), test.pw(16), null, null, null) ->> 'status' = 'SUBMITTED', 'the member edits and resubmits the returned report');
select test.login_uuid(test.prv('lead'));
select work_report_review(test.prv('r2'), 'REJECTED', 'Wrong day');
select test.login_prv('m');
select test.check((work_reports_previous(null, null, 'REJECTED') ->> 'total')::int = 1, 'a rejected report is listed as Rejected');
select test.check(work_report_edit_resubmit(test.prv('r2'), test.pw(17), null, null, null) ->> 'status' = 'SUBMITTED', 'the member edits and resubmits the rejected report');
select test.must_fail($$select work_report_edit_resubmit(test.prv('draft'), test.pw(17), null, null, null)$$, 'a draft is not edited here', 'still a draft');
reset role;
select test.check((select count(*) = 3 from public.work_reports where author_id = test.prv('m')), '13. still one report per day (two submitted and the draft)');

-- ---------------------------------------------------------------------------
\echo '   AI Studio: Team Member -> Team Lead -> HR'
-- ---------------------------------------------------------------------------
delete from public.ai_studio_daily_reports where report_date between test.pday(46) and test.pday(43) and author_id in (test.id('ai_tm1b'), test.id('ai_tl1'));
set role authenticated;
select test.login('ai_tm1b');
insert into prv select 'a1', (ai_studio_daily_report_save(null, test.pday(44), '{}'::uuid[], test.pw(12), 'Pending things', null, null, null, true, null, null) ->> 'id')::uuid
  on conflict (k) do update set v = excluded.v;
select test.check((select p ->> 'finalStatus' = 'PENDING' and test.stage(p, 'TEAM_LEAD') = 'PENDING' and test.stage(p, 'DEPARTMENT_HEAD') = 'NOT_APPLICABLE'
                     and test.stage(p, 'HR') = 'AWAITING_PREVIOUS' from (select ai_studio_report_previous_get(test.prv('a1')) p) x),
  '11. an AI Studio member''s report: Team Lead pending, HR after approval, no Department Head step');
select test.check((ai_studio_reports_previous() ->> 'total')::int >= 1 and (ai_studio_reports_previous(test.pday(44), test.pday(44)) #>> '{items,0,id}') = test.prv('a1')::text,
  'it is in the member''s Previous Reports');
select test.login('ai_tl1');
select ai_studio_report_review(test.prv('a1'), 'APPROVE', null);
select test.login('ai_tm1b');
select test.check((select p ->> 'finalStatus' = 'APPROVED' and test.stage(p, 'TEAM_LEAD') = 'APPROVED' and test.stage(p, 'HR') = 'FORWARDED'
                     from (select ai_studio_report_previous_get(test.prv('a1')) p) x), 'approved by the Team Lead and forwarded to HR');
select test.check((select p ->> 'revision' = '2' and test.stage(p, 'TEAM_LEAD') = 'RESUBMITTED' and test.stage(p, 'HR') = 'AWAITING_PREVIOUS' and jsonb_array_length(p -> 'revisions') = 1
                     from (select ai_studio_report_edit_resubmit(test.prv('a1'), test.pw(13), null, 'An AI note', 1) p) x),
  'the member edits the approved AI Studio report: back to the Team Lead, HR waits for the new approval');
reset role;
select test.check((select status = 'PENDING_TL_APPROVAL' and tl_reviewed_at is null and hr_sent_revision = 1 and edit_count = 1 from public.ai_studio_daily_reports where id = test.prv('a1')),
  'the current version is Pending Team Lead Approval; HR keeps version 1');
select test.check(test.pnotes(test.id('ai_tl1'), 'AI_STUDIO_REPORT_EDITED', test.prv('a1')) = 1, 'the Team Lead is notified');
select test.check(test.pnotes(test.id('hrp_viewer'), 'AI_STUDIO_REPORT_EDITED_HR', test.prv('a1')) = 1, 'the named HR employee is told a version they had was edited');
select test.check((select changes ? 'workCompleted' and changes ? 'remarks' from public.ai_studio_report_events where report_id = test.prv('a1') and action = 'RESUBMITTED' order by seq desc limit 1),
  'the history step lists the changed fields');
set role authenticated;
select test.login('ai_tl1');
select test.check((select count(*) = 1 from jsonb_array_elements(ai_studio_reports_page('team', null, 'PENDING_TL_APPROVAL', null, null, test.pday(44), test.pday(44), 1, 10) -> 'items') i
                    where i ->> 'id' = test.prv('a1')::text), 'the edited report is awaiting the Team Lead''s approval');
select ai_studio_report_review(test.prv('a1'), 'APPROVE', null);
reset role;
select test.check((select hr_sent_revision = 2 from public.ai_studio_daily_reports where id = test.prv('a1')) and
                  (select count(*) = 2 from public.ai_studio_report_hr_sends where report_id = test.prv('a1')), 'once approved again, version 2 goes to HR (both sends kept)');
set role authenticated;
select test.login('ai_tl1');
select test.must_fail($$select ai_studio_report_edit_resubmit(test.prv('a1'), test.pw(15), null, null, null)$$, 'the Team Lead cannot edit the member''s report here', 'NOT_FOUND');
select test.must_fail($$select ai_studio_report_previous_get(test.prv('a1'))$$, 'nor preview it as a previous report', 'NOT_FOUND');
-- a Team Lead's own report: the separate workflow (to the Department Head) is kept
insert into prv select 'a2', (ai_studio_daily_report_save(null, test.pday(45), '{}'::uuid[], test.pw(12), null, null, null, null, true, null, null) ->> 'id')::uuid
  on conflict (k) do update set v = excluded.v;
select test.check((select test.stage(p, 'TEAM_LEAD') = 'NOT_APPLICABLE' and test.stage(p, 'DEPARTMENT_HEAD') = 'PENDING'
                     from (select ai_studio_report_previous_get(test.prv('a2')) p) x), 'a Team Lead''s own AI Studio report goes to the Department Head (no Team Lead step)');
select test.check((ai_studio_report_edit_resubmit(test.prv('a2'), test.pw(14), null, null, null) ->> 'status') = 'PENDING_DH_APPROVAL', 'and an edit sends it back to the Department Head');
reset role;
select test.check((select count(*) = 1 from public.ai_studio_daily_reports where author_id = test.id('ai_tl1') and report_date = test.pday(45)), 'no duplicate AI Studio report');
select test.check(not exists (select 1 from information_schema.role_table_grants where table_name = 'daily_report_revisions' and grantee in ('anon', 'authenticated')),
  'the revisions table is not readable directly');

update public.profiles set status = 'SUSPENDED' where id in (test.prv('m'), test.prv('o'));
select set_config('request.jwt.claims', '', false);
\echo '=== DAILY REPORT PREVIOUS REPORTS TESTS PASSED ==='

-- =============================================================================
-- Amuwa Design Studio weekly reports (migration 20270327000100): the Department Head's weekly view built from the daily reports, missing days,
-- the Team Lead's own reports, forwarding to HR / the Super Admin (saved, notified, no duplicates), the recipients' review, and nobody else.
-- Creates its own people: a Design Studio Department Head, Team Lead and two Team Members, another department's Department Head, two HR members
-- (one named), and uses sa (Super Admin). Report dates: the week of 21 to 15 days back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Amuwa Design Studio weekly reports'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270327000100_design_studio_weekly_reports.sql
\i supabase/migrations/20270327000100_design_studio_weekly_reports.sql

create or replace function test.dw(n integer) returns text language sql immutable as $$ select string_agg('word' || g, ' ') from generate_series(1, n) g $$;
-- the Monday of the week three weeks back, and its days
create or replace function test.dmon() returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date - 21 - (extract(isodow from (now() at time zone 'Asia/Kolkata')::date - 21)::int - 1) $$;
create table if not exists dsw (k text primary key, v uuid);
grant all on dsw to authenticated;
create or replace function test.dsw(p text) returns uuid language sql stable security definer set search_path = '' as $$ select v from public.dsw where k = p $$;
create or replace function test.as_dsw(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', test.dsw(p), 'role', 'authenticated')::text, false) $$;
create or replace function test.dnotes(p_person uuid, p_type text) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p_person and type = p_type $$;
create or replace function test.dsw_report(p_date date, p_text text) returns uuid language sql as $$
  select (work_report_submit((work_report_save(null, 'Daily report', p_date, 'DAILY', p_date, p_date, jsonb_build_object('workCompleted', p_text, 'pendingWork', 'Finish the banner', 'remarks', 'Client call at 4')) ->> 'id')::uuid) ->> 'id')::uuid $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- people (created like any login, then placed: the department, team and roles are what the functions read)
select test.create_auth_user(k, k || '@dsw.test', json_build_object('full_name', n)::jsonb, '{}')
  from (values ('dsw_dh', 'Mansi Head'), ('dsw_tl', 'Tara Lead'), ('dsw_m1', 'Mira Member'), ('dsw_m2', 'Manu Member'),
               ('dsw_hr1', 'Payal Hr'), ('dsw_hr2', 'Harsh Hr')) v (k, n)
 where not exists (select 1 from auth.users u where u.email = k || '@dsw.test');
insert into dsw select k, test.id(k) from unnest(array['dsw_dh', 'dsw_tl', 'dsw_m1', 'dsw_m2', 'dsw_hr1', 'dsw_hr2']) k on conflict (k) do update set v = excluded.v;
-- one Department Head per department (a suspended one counts too): an earlier suite's Design Studio head, when there is one, is this suite's head
insert into dsw select 'dsw_dh', p.id from public.profiles p
 where p.role = 'DEPARTMENT_HEAD' and p.department_id = test.dept('designstudio') and p.status not in ('REVOKED', 'REJECTED') and p.id <> test.id('dsw_dh')
 order by p.created_at limit 1
on conflict (k) do update set v = excluded.v;
update public.profiles set full_name = 'Mansi Head' where id = test.dsw('dsw_dh');
-- another department's Department Head: Wabastore's (one head per department)
insert into dsw values ('odh', test.id('dh_wab')) on conflict (k) do update set v = excluded.v;
insert into dsw values ('sa', test.id('sa')), ('team', test.team('designstudio', 'General')) on conflict (k) do update set v = excluded.v;
-- this suite's own records only, so it can run again on the same database
delete from public.work_reports where author_id in (select v from dsw where k like 'dsw_%');
delete from public.dsw_forwards where sent_by = test.dsw('dsw_dh');
-- the migration names an active HR member called Payal Chinchghare when an earlier suite made one: start with nobody named
select test.check(not exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                               where d.slug = 'hr' and p.status = 'ACTIVE' and p.full_name = 'Payal Chinchghare' and p.role <> 'SUPER_ADMIN'
                                 and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')
                  or (select count(*) from public.profiles p join public.departments d on d.id = p.department_id
                       where d.slug = 'hr' and p.status = 'ACTIVE' and p.full_name = 'Payal Chinchghare') <> 1
                  or exists (select 1 from public.dsw_hr_recipients r join public.profiles p on p.id = r.profile_id where p.full_name = 'Payal Chinchghare'),
  'the migration names Payal Chinchghare as the HR recipient when exactly one active HR member has that name');
delete from public.dsw_hr_recipients;
delete from public.notifications where recipient_id in (select v from dsw where k like 'dsw_%') or (recipient_id = test.dsw('sa') and type like 'DSW_%');
-- other Design Studio people from earlier suites stay out of the way (one Department Head per department; the counts below)
update public.profiles set status = 'SUSPENDED' where private.base_department(department_id) = test.dept('designstudio') and id not in (select v from dsw);
update public.profiles set status = 'ACTIVE', department_id = test.dept('designstudio'), role = 'DEPARTMENT_HEAD', team_id = null, "position" = 'Department Head',
       approved_at = now() - interval '90 days' where id = test.dsw('dsw_dh');
update public.profiles set status = 'ACTIVE', department_id = test.dept('designstudio'), role = 'TEAM_HEAD', team_id = test.dsw('team'), "position" = 'Design Lead',
       approved_at = now() - interval '90 days' where id = test.dsw('dsw_tl');
update public.profiles set status = 'ACTIVE', department_id = test.dept('designstudio'), role = 'TEAM_MEMBER', team_id = test.dsw('team'), manager_id = test.dsw('dsw_tl'),
       "position" = 'Graphic Designer', approved_at = now() - interval '90 days' where id in (test.dsw('dsw_m1'), test.dsw('dsw_m2'));
update public.profiles set status = 'ACTIVE', department_id = test.dept('hr'), role = 'TEAM_MEMBER', team_id = (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)
 where id in (test.dsw('dsw_hr1'), test.dsw('dsw_hr2'));
-- they joined long ago (a separate statement: activating an account stamps approved_at with the activation time)
update public.profiles set approved_at = now() - interval '90 days' where id in (test.dsw('dsw_dh'), test.dsw('dsw_tl'), test.dsw('dsw_m1'), test.dsw('dsw_m2'));
select test.check(private.direct_lead_of(test.dsw('dsw_m1')) = test.dsw('dsw_tl'), 'fixtures: a Design Studio team with a Team Lead and two members');

\echo '   the daily reports of the week (one member misses days, the Team Lead reports too)'
set role authenticated;
select test.as_dsw('dsw_m1');
insert into dsw select 'm1d1', test.dsw_report(test.dmon(), 'Designed the brochure cover for the Shah account and sent two options') on conflict (k) do update set v = excluded.v;
insert into dsw select 'm1d2', test.dsw_report(test.dmon() + 1, 'Revised the brochure cover after the client feedback and exported the print files') on conflict (k) do update set v = excluded.v;
select test.as_dsw('dsw_m2');
insert into dsw select 'm2d1', test.dsw_report(test.dmon() + 2, 'Prepared three social media posts for the launch campaign and the captions') on conflict (k) do update set v = excluded.v;
select test.as_dsw('dsw_tl');
insert into dsw select 'tld1', test.dsw_report(test.dmon(), 'Reviewed the team''s brochure drafts and planned the launch campaign with the client') on conflict (k) do update set v = excluded.v;
select test.as_dsw('dsw_tl');
select work_report_review(test.dsw('m1d1'), 'APPROVED', null);
select work_report_review(test.dsw('m2d1'), 'REVISION_REQUIRED', 'Add the post sizes');
reset role;

\echo '   the Department Head''s weekly view'
set role authenticated;
select test.as_dsw('dsw_dh');
select test.check((select (w -> 'summary' ->> 'employees')::int = 3 and (w -> 'summary' ->> 'teamLeads')::int = 1 and (w -> 'summary' ->> 'submitted')::int = 4
                     and (w -> 'summary' ->> 'approved')::int = 1 and (w -> 'summary' ->> 'returned')::int = 1 and (w -> 'summary' ->> 'pending')::int = 2
                     and w ->> 'department' = 'Amuwa Design Studio' and w -> 'departmentHeads' ? 'Mansi Head'
                     from (select dsw_weekly(test.dmon(), test.dmon() + 6) w) x),
  'the week: three people (the Team Lead included), four reports, one approved, one returned, two pending');
select test.check((select (p ->> 'submittedDays')::int = 2 and (p ->> 'missingDays')::int = 4 and p ->> 'submission' = 'PARTIAL' and p ->> 'approval' = 'PENDING'
                     and p ->> 'lead' = 'Tara Lead' and p ->> 'team' = 'General' and p ->> 'designation' = 'Graphic Designer'
                     and jsonb_array_length(p -> 'days') = 2 and p #>> '{days,0,workCompleted}' like 'Designed the brochure cover%' and p #>> '{days,0,pendingWork}' = 'Finish the banner'
                     and p #>> '{days,0,remarks}' = 'Client call at 4' and p #>> '{days,0,approval}' = 'APPROVED'
                     from jsonb_array_elements(dsw_weekly(test.dmon(), test.dmon() + 6) -> 'people') p where p ->> 'id' = test.dsw('dsw_m1')::text),
  'a member: the days are consolidated from the daily reports (no new text), the missing working days are counted as missing, not as work');
select test.check((select p ->> 'kind' = 'TEAM_LEAD' and p ->> 'approvalLevel' = 'DEPARTMENT_HEAD' and (p ->> 'submittedDays')::int = 1
                     from jsonb_array_elements(dsw_weekly(test.dmon(), test.dmon() + 6) -> 'people') p where p ->> 'id' = test.dsw('dsw_tl')::text),
  'the Team Lead''s own reports are in the week too');
select test.check((select p ->> 'approval' = 'RETURNED' from jsonb_array_elements(dsw_weekly(test.dmon(), test.dmon() + 6) -> 'people') p where p ->> 'id' = test.dsw('dsw_m2')::text),
  'a returned report reads Returned');
select test.check((select jsonb_array_length(w -> 'teams') = 1 and w #>> '{teams,0,team}' = 'General' and w -> 'teams' -> 0 -> 'leads' ? 'Tara Lead'
                     from (select dsw_report('TEAM', test.dsw('team'), test.dmon(), test.dmon() + 6) w) x), 'the team report');
select test.check((dsw_report('INDIVIDUAL', test.dsw('dsw_m1'), test.dmon(), test.dmon() + 6) ->> 'subjectName') = 'Mira Member', 'the individual report');
select test.must_fail($$select dsw_report('INDIVIDUAL', test.dsw('odh'), test.dmon(), test.dmon() + 6)$$, 'another department''s employee is not found', 'NOT_FOUND');
select test.must_fail($$select dsw_weekly(test.dmon(), test.dmon() + 40)$$, 'at most 31 days', 'at most 31 days');
select test.must_fail($$select dsw_weekly(test.dmon() + 3, test.dmon())$$, 'a reversed range is refused', 'start date is after');

\echo '   nobody else reads the weekly view'
select test.as_dsw('dsw_tl');
select test.must_fail($$select dsw_weekly(test.dmon(), test.dmon() + 6)$$, 'a Team Lead of the department cannot', 'FORBIDDEN');
select test.as_dsw('dsw_m1');
select test.must_fail($$select dsw_report('DEPARTMENT', null, test.dmon(), test.dmon() + 6)$$, 'a Team Member cannot', 'FORBIDDEN');
select test.as_dsw('odh');
select test.must_fail($$select dsw_weekly(test.dmon(), test.dmon() + 6)$$, 'another department''s Department Head cannot', 'FORBIDDEN');
select test.check(not (dsw_access() ->> 'head')::boolean, 'and is not offered the page');
select test.as_dsw('dsw_hr1');
select test.must_fail($$select dsw_weekly(test.dmon(), test.dmon() + 6)$$, 'HR cannot read the live view', 'FORBIDDEN');
select test.as_dsw('dsw_dh');
select test.check((dsw_access() ->> 'head')::boolean, 'the Design Studio Department Head is offered the page');

\echo '   forwarding'
select test.must_fail($$select dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['HR'], gen_random_uuid())$$, 'no HR member named yet: a clear message', 'No HR member is named');
select test.as_dsw('dsw_hr1');
select test.must_fail($$select dsw_hr_recipient_set(test.dsw('dsw_hr1'), true)$$, 'only the Super Admin names the HR recipient', 'FORBIDDEN');
select test.as_dsw('sa');
select test.check(jsonb_array_length(dsw_hr_recipient_set(test.dsw('dsw_hr1'), true) -> 'recipients') >= 1, 'the Super Admin names an HR member');
select test.must_fail($$select dsw_hr_recipient_set(test.dsw('dsw_m1'), true)$$, 'only an HR member can be named', 'active HR member');
select test.as_dsw('dsw_dh');
insert into dsw select 'req1', gen_random_uuid() on conflict (k) do update set v = excluded.v;
insert into dsw select 'f1', (dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['HR', 'SUPER_ADMIN'], test.dsw('req1')) #>> '{forward,id}')::uuid
  on conflict (k) do update set v = excluded.v;
select test.check(test.dsw('f1') is not null, 'Send to Both: the department report is forwarded');
select test.check((select (r ->> 'repeated')::boolean and r #>> '{forward,id}' = test.dsw('f1')::text from (select dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['HR', 'SUPER_ADMIN'], test.dsw('req1')) r) x),
  'the same request again (double click) returns the same forward');
select test.must_fail($$select dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['HR'], gen_random_uuid())$$, 'sending the unchanged report to HR again is refused', 'already sent to HR');
select test.check((select jsonb_array_length(w -> 'forwards') = 1 and jsonb_array_length(w #> '{forwards,0,targets}') = 2
                     from (select dsw_weekly(test.dmon(), test.dmon() + 6) w) x), 'the Department Head sees the forwarding status with both recipients');
reset role;
select test.check((select count(*) = 1 and bool_and(content ? 'people' and sent_by = test.dsw('dsw_dh') and period_start = test.dmon()) from public.dsw_forwards where id = test.dsw('f1')),
  'the report is saved with the sender, the week and the content');
select test.check(test.dnotes(test.dsw('dsw_hr1'), 'DSW_WEEKLY_REPORT_RECEIVED') = 1 and test.dnotes(test.dsw('sa'), 'DSW_WEEKLY_REPORT_RECEIVED') >= 1
                  and test.dnotes(test.dsw('dsw_hr2'), 'DSW_WEEKLY_REPORT_RECEIVED') = 0, 'the named HR member and the Super Admin are notified; the other HR member is not');
-- the report changes (the Team Lead approves a report): it may be sent again, as a new version
set role authenticated;
select test.as_dsw('dsw_tl');
select work_report_review(test.dsw('m1d2'), 'APPROVED', null);
select test.as_dsw('dsw_dh');
select test.check((select r #>> '{forward,version}' = '2' and jsonb_array_length(r -> 'skipped') = 0
                     from (select dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['HR'], gen_random_uuid()) r) x),
  'after a change the report can be sent again: version 2');
insert into dsw select 'f3', (dsw_forward('INDIVIDUAL', test.dsw('dsw_m1'), test.dmon(), test.dmon() + 6, array['SUPER_ADMIN'], gen_random_uuid()) #>> '{forward,id}')::uuid
  on conflict (k) do update set v = excluded.v;
insert into dsw select 'f4', (dsw_forward('TEAM', test.dsw('team'), test.dmon(), test.dmon() + 6, array['HR'], gen_random_uuid()) #>> '{forward,id}')::uuid
  on conflict (k) do update set v = excluded.v;
select test.check(test.dsw('f3') is not null and test.dsw('f4') is not null, 'Send to Superadmin (an individual report) and Send to HR (a team report)');
select test.must_fail($$select dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['NOBODY'], gen_random_uuid())$$, 'an unknown recipient is refused', 'Choose HR');
select test.as_dsw('dsw_tl');
select test.must_fail($$select dsw_forward('DEPARTMENT', null, test.dmon(), test.dmon() + 6, array['HR'], gen_random_uuid())$$, 'a Team Lead cannot forward', 'FORBIDDEN');

\echo '   the recipients'
select test.as_dsw('dsw_hr1');
select test.check((select (l ->> 'total')::int = 3 and not exists (select 1 from jsonb_array_elements(l -> 'items') i where i ->> 'id' = test.dsw('f3')::text)
                     from (select dsw_forwards_list() l) x), 'HR lists the three reports sent to HR, not the one sent only to the Super Admin');
select test.check((select g ->> 'subjectName' = 'Amuwa Design Studio' and g -> 'content' ? 'people' and jsonb_array_length(g -> 'targets') = 1 and g #>> '{targets,0,target}' = 'HR'
                     from (select dsw_forward_get(test.dsw('f1')) g) x), 'HR opens the saved department report and sees only its own recipient row');
select test.must_fail($$select dsw_forward_get(test.dsw('f3'))$$, 'HR cannot open a report sent only to the Super Admin', 'NOT_FOUND');
select test.check((dsw_forwards_list(null, null, 'TEAM') ->> 'total')::int = 1 and (dsw_forwards_list(test.dmon(), test.dmon() + 6) ->> 'total')::int = 3
                  and (dsw_forwards_list(test.dmon() + 30, test.dmon() + 36) ->> 'total')::int = 0, 'the type and week filters');
select test.check((dsw_forward_review(test.dsw('f1'), 'Looks complete', true) #>> '{targets,0,reviewStatus}') = 'REVIEWED', 'HR adds remarks and marks it reviewed');
select test.check((dsw_forwards_list(null, null, null, 'REVIEWED') ->> 'total')::int = 1 and (dsw_forwards_list(null, null, null, 'PENDING') ->> 'total')::int = 2, 'the review-status filter');
select test.as_dsw('dsw_hr2');
select test.must_fail($$select dsw_forwards_list()$$, 'an HR member who is not named cannot list them', 'FORBIDDEN');
select test.must_fail($$select dsw_forward_get(test.dsw('f1'))$$, 'nor open one', 'NOT_FOUND');
select test.as_dsw('odh');
select test.must_fail($$select dsw_forward_get(test.dsw('f1'))$$, 'another department''s head cannot open it', 'FORBIDDEN|NOT_FOUND');
select test.as_dsw('sa');
select test.check((select (l ->> 'total')::int = 2 from (select dsw_forwards_list() l) x), 'the Super Admin lists the two reports sent to the Super Admin');
select test.check((dsw_forward_review(test.dsw('f3'), 'Please add the client names', false) #>> '{targets,0,reviewStatus}') = 'PENDING', 'the Super Admin adds a remark without closing it');
select test.check((dsw_forward_review(test.dsw('f3'), null, true) #>> '{targets,0,reviewStatus}') = 'REVIEWED', '... then marks it reviewed');
select test.must_fail($$select dsw_forward_review(test.dsw('f4'), 'x', true)$$, 'the Super Admin cannot review a report sent only to HR', 'NOT_FOUND');
select test.as_dsw('dsw_dh');
select test.check((select count(*) = 4 from jsonb_array_elements(dsw_forwards_list() -> 'items')), 'the Department Head sees every report they sent (history)');
select test.check((select t ->> 'remarks' = 'Looks complete' and t ->> 'reviewedBy' = 'Payal Hr'
                     from jsonb_array_elements(dsw_forward_get(test.dsw('f1')) -> 'targets') t where t ->> 'target' = 'HR'), 'and HR''s remarks and review');
reset role;
select test.check(test.dnotes(test.dsw('dsw_dh'), 'DSW_WEEKLY_REPORT_REVIEWED') = 3, 'the Department Head is notified of each review / remark');
select test.check((select count(*) >= 4 from public.audit_logs where action = 'DSW_WEEKLY_REPORT_FORWARDED' and department_id = test.dept('designstudio')), 'every forward is audited');
select test.check((select count(*) = 4 from public.work_reports where author_id in (test.dsw('dsw_m1'), test.dsw('dsw_m2'), test.dsw('dsw_tl'))), 'the daily reports are unchanged (nothing copied or deleted)');
select test.check(not exists (select 1 from information_schema.role_table_grants where table_name in ('dsw_forwards', 'dsw_forward_targets', 'dsw_hr_recipients') and grantee in ('anon', 'authenticated')),
  'no direct table access');

update public.profiles set status = 'SUSPENDED' where id in (select v from dsw where k like 'dsw_%') and status = 'ACTIVE';
select set_config('request.jwt.claims', '', false);
\echo '=== DESIGN STUDIO WEEKLY REPORTS TESTS PASSED ==='

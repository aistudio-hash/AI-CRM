-- =============================================================================
-- Crocodial activity reports (migration 20270502000100): an Operations Head / Department Head prepares a report of the Crocodial activity under them
-- and sends it to HR; HR reads it. Proves: the figures (and that the screen's numbers are the existing dashboard's numbers), Sales and Support kept
-- apart (a number called by both sides counts once in each, never merged), the filters, who may prepare / send / read (Team Lead, Team Member, HR,
-- another department's head, signed out), the duplicate refusal and the retry, the HR notification, the audit, and the HR inbox scope (central HR
-- reads everything, a Department HR only their own department, the submitter their own history).
-- Runs after rls_test.sql (reuses sa, hr_head); creates its own people and data and removes the Crocodial data at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial activity reports'
reset role;
-- the latest definitions of the Crocodial figures this migration reads (other tests re-apply older ones)
\i supabase/migrations/20270117000200_crocodial_field_alignment.sql
\i supabase/migrations/20270416000100_crocodial_telecaller_demos.sql
\i supabase/migrations/20270502000100_crocodial_activity_reports.sql
\i supabase/migrations/20270502000100_crocodial_activity_reports.sql
-- HR's direct access (20270503000100) moves the report builder into a shared core: the heads' answers below must not change
\i supabase/migrations/20270503000100_crocodial_hr_activity.sql
\i supabase/migrations/20270503000100_crocodial_hr_activity.sql
-- the job role (20270602000100) goes on top of the older definitions re-applied above
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270602000100_sales_job_roles.sql
\i supabase/migrations/20270608000100_job_role_choice.sql
-- Support's "Customers Approached" (20270603000100) on top of that
\i supabase/migrations/20270603000100_crocodial_support_customers_approached.sql
\i supabase/migrations/20270603000100_crocodial_support_customers_approached.sql

delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_RRTEST%';
delete from croc_activity_reports;
delete from notifications where type = 'CROC_ACTIVITY_REPORT_RECEIVED';
-- the audit log is append-only: count against what is there already, so the file can be run again
create temp table rr_audit0 as select action, count(*) as n from audit_logs where action like 'CROC_ACTIVITY_REPORT%' group by 1;
grant all on rr_audit0 to authenticated;
create function pg_temp.audit_n(p_action text) returns bigint language sql as $$ select (select count(*) from audit_logs where action = p_action) - coalesce((select n from rr_audit0 where action = p_action), 0) $$;

-- each head gets a home department of their own (one head per department); what they may report on comes from their department access / OH assignments
insert into departments (slug, name) values ('rr-home-mp', 'RR Home MPillar'), ('rr-home-oh', 'RR Home Operations') on conflict (slug) do nothing;
-- the other Crocodial accounts of this database stay out of the way while this file runs (switched on again at the end)
create temp table rr_off as select id from crocodial_connections where enabled and credential_ref not like 'CROCODIAL_TOKEN_RRTEST%';
update crocodial_connections set enabled = false where id in (select id from rr_off);

-- people ---------------------------------------------------------------------------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from test.users where name = 'rr_tl') then
    perform test.create_auth_user('rr_dh_mp', 'rr.dh.mp@amuwa.com', '{"full_name":"RR Head MPillar"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('rr-home-mp')));
    perform test.create_auth_user('rr_oh', 'rr.oh@amuwa.com', '{"full_name":"RR Operations Head"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('rr-home-oh')));
    perform test.create_auth_user('rr_tl', 'rr.tl@amuwa.com', '{"full_name":"RR Lead"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.team('mpillar', 'Sales')));
    perform test.create_auth_user('rr_s1', 'rr.s1@amuwa.com', '{"full_name":"RR Anita"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
    perform test.create_auth_user('rr_s2', 'rr.s2@amuwa.com', '{"full_name":"RR Bharat"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
    perform test.create_auth_user('rr_s3', 'rr.s3@amuwa.com', '{"full_name":"RR Chetan"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Sales')));
    perform test.create_auth_user('rr_p1', 'rr.p1@amuwa.com', '{"full_name":"RR Deepa"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Support')));
    perform test.create_auth_user('rr_d1', 'rr.d1@amuwa.com', '{"full_name":"RR Esha"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Sales')));
    perform test.create_auth_user('rr_dhr', 'rr.dhr@amuwa.com', '{"full_name":"RR Digitree HR"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('digitree', 'Digitree HR')));
    perform test.create_auth_user('rr_hr2', 'rr.hr2@amuwa.com', '{"full_name":"RR HR Assistant"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)));
    perform test.create_auth_user('rr_rec', 'rr.rec@amuwa.com', '{"full_name":"RR Recruiter"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', (select t.id from teams t where t.department_id = test.dept('hr') order by t.created_at limit 1)));
  end if;
end $$;
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'rr\_%');
update profiles set is_operations_head = true where id = test.id('rr_oh');
-- a department's own HR (department_hr_scope reads this flag). Set directly, without the profile triggers: other files re-apply older versions of
-- the trigger that derives it from the designation, and what is tested here is who may read the reports, not how the designation is given
set session_replication_role = replica;
update profiles set hr_sub_role = 'HR_DEPARTMENT' where id = test.id('rr_dhr');
set session_replication_role = origin;
update profiles set hr_sub_role = 'HR_RECRUITER' where id = test.id('rr_rec');
update profiles set manager_id = test.id('rr_tl') where id in (test.id('rr_s1'), test.id('rr_s2'), test.id('rr_s3'));
-- (other files have already made M Pillar's head: the one-head-per-side trigger is not what this file tests, so the scope rows are written without it)
set session_replication_role = replica;
delete from department_access where profile_id = test.id('rr_dh_mp');
insert into department_access (profile_id, department_id, division) values
  (test.id('rr_dh_mp'), test.dept('mpillar'), 'SALES'), (test.id('rr_dh_mp'), test.dept('mpillar'), 'SUPPORT');
delete from operations_head_departments where profile_id = test.id('rr_oh');
insert into operations_head_departments (profile_id, department_id, division) values (test.id('rr_oh'), test.dept('mpillar'), null), (test.id('rr_oh'), test.dept('digitree'), null);
set session_replication_role = origin;

-- Crocodial data: one account for M Pillar (both sides) and Digitree Sales; a second account that has never been synced ----------------------------
create temp table rr (k text primary key, id uuid);
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('RR one', 'CROCODIAL_TOKEN_RRTEST', true, 'Asia/Kolkata'), ('RR never synced', 'CROCODIAL_TOKEN_RRTEST_B', true, 'Asia/Kolkata');
insert into rr select 'c1', id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_RRTEST';
insert into rr select 'c2', id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_RRTEST_B';
insert into crocodial_rollout (department_id, division, allowed) values (test.dept('mpillar'), 'SALES', true), (test.dept('mpillar'), 'SUPPORT', true), (test.dept('digitree'), 'SALES', true)
  on conflict (department_id, division) do update set allowed = true;
insert into crocodial_department_links (connection_id, department_id, division, enabled)
select (select id from rr where k = 'c1'), d, v, true from (values (test.dept('mpillar'), 'SALES'), (test.dept('mpillar'), 'SUPPORT'), (test.dept('digitree'), 'SALES')) x(d, v);
insert into crocodial_department_links (connection_id, department_id, division, enabled) values ((select id from rr where k = 'c2'), test.dept('mpillar'), 'SALES', true);
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from) values
  ((select id from rr where k = 'c1'), 4138, 'anita', test.id('rr_s1'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '60 days', now() - interval '60 days'),
  ((select id from rr where k = 'c1'), 371, 'bharat', test.id('rr_s2'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '60 days', now() - interval '60 days'),
  ((select id from rr where k = 'c1'), 800, 'lead', test.id('rr_tl'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '60 days', now() - interval '60 days'),
  ((select id from rr where k = 'c1'), 500, 'deepa', test.id('rr_p1'), test.dept('mpillar'), 'SUPPORT', 'APPROVED', now() - interval '60 days', now() - interval '60 days'),
  ((select id from rr where k = 'c1'), 700, 'esha', test.id('rr_d1'), test.dept('digitree'), 'SALES', 'APPROVED', now() - interval '60 days', now() - interval '60 days'),
  ((select id from rr where k = 'c2'), 55, 'chetan', test.id('rr_s3'), test.dept('mpillar'), 'SALES', 'APPROVED', now() - interval '1 day', now() - interval '1 day');
insert into crocodial_sync_state (connection_id, resource, checkpoint, last_full_at, last_ok_at)
select (select id from rr where k = 'c1'), r, now(), now(), now() - interval '2 hours' from unnest(array['leads', 'call-logs', 'followups', 'remarks']) r;

-- numbers: A is called by Anita, Bharat AND Deepa (Support); B, C only Anita; D only Bharat; E only Deepa; F Esha; G the Team Lead
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, call_type, call_at, duration_seconds, connected, phone_number) values
  ((select id from rr where k = 'c1'), 1, 4138, 11, 'outgoing', now() - interval '1 day', 60, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 2, 4138, 11, 'outgoing', now() - interval '1 day', 40, true, '9811111111'),
  ((select id from rr where k = 'c1'), 3, 4138, 12, 'outgoing', now() - interval '2 days', 0, false, '+919822222222'),
  ((select id from rr where k = 'c1'), 4, 4138, 13, 'outgoing', now() - interval '2 days', 0, null, '+919833333333'),
  ((select id from rr where k = 'c1'), 5, 4138, 11, 'incoming', now() - interval '1 day', 20, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 6, 4138, null, 'missed', now() - interval '1 day', 0, false, null),
  ((select id from rr where k = 'c1'), 7, 371, 14, 'outgoing', now() - interval '1 day', 120, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 8, 371, 15, 'outgoing', now() - interval '1 day', 30, true, '+919844444444'),
  ((select id from rr where k = 'c1'), 9, 371, 15, 'outgoing', now() - interval '3 days', 0, false, '+919844444444'),
  ((select id from rr where k = 'c1'), 10, 800, 16, 'outgoing', now() - interval '1 day', 20, true, '+919877777777'),
  ((select id from rr where k = 'c1'), 11, 500, 21, 'outgoing', now() - interval '1 day', 90, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 12, 500, 22, 'outgoing', now() - interval '2 days', 0, false, '+919855555555'),
  ((select id from rr where k = 'c1'), 13, 700, 31, 'outgoing', now() - interval '1 day', 10, true, '+919866666666'),
  -- not the report's: 40 days ago, and a user nobody maps (never attributed to anyone)
  ((select id from rr where k = 'c1'), 14, 4138, 11, 'outgoing', now() - interval '40 days', 99, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 15, 9999, 77, 'outgoing', now() - interval '1 day', 500, true, '+919899999999');
insert into crocodial_ext_followups (connection_id, external_id, created_by_ext, lead_ext, note, scheduled_at, done, external_created_at) values
  ((select id from rr where k = 'c1'), 1, 4138, 11, 'sent the price list', now() - interval '2 days', true, now() - interval '3 days'),
  ((select id from rr where k = 'c1'), 2, 4138, 12, 'call back', now() - interval '1 day', false, now() - interval '3 days'),
  ((select id from rr where k = 'c1'), 3, 4138, 11, 'demo', now() + interval '2 days', false, now() - interval '1 day'),
  ((select id from rr where k = 'c1'), 4, 500, 21, 'ticket', now() - interval '1 day', true, now() - interval '2 days');

create temp table rq (k text primary key, v jsonb);
grant all on rq to authenticated;
create temp table today as select (now() at time zone 'Asia/Kolkata')::date as d;
grant all on today to authenticated;

-- 1. who may open what -----------------------------------------------------------------------------------------------------------------------------
\echo '   access'
set role authenticated;
select test.login('rr_dh_mp');
select test.check((public.croc_report_access() ->> 'submit')::boolean and not (public.croc_report_access() ->> 'read')::boolean, 'a Department Head can prepare and send, and does not get HR''s inbox');
select test.login('rr_oh');
select test.check((public.croc_report_access() ->> 'submit')::boolean, 'an Operations Head can prepare and send');
select test.login('hr_head');
select test.check(not (public.croc_report_access() ->> 'submit')::boolean and (public.croc_report_access() ->> 'read')::boolean and public.croc_report_access() ->> 'scope' = 'ALL', 'HR reads every department''s reports and cannot send');
select test.login('rr_hr2');
select test.check((public.croc_report_access() ->> 'read')::boolean and public.croc_report_access() ->> 'scope' = 'ALL', 'every HR member who is not a Recruiter reads every report');
select test.login('rr_rec');
select test.check(not (public.croc_report_access() ->> 'read')::boolean and not (public.croc_report_access() ->> 'submit')::boolean, 'an HR Recruiter has nothing here');
select test.login('rr_dhr');
select test.check((public.croc_report_access() ->> 'read')::boolean and public.croc_report_access() ->> 'scope' = 'DEPARTMENT', 'a Department HR reads, for their own department only');
select test.login('rr_tl');
select test.check(not (public.croc_report_access() ->> 'submit')::boolean and not (public.croc_report_access() ->> 'read')::boolean, 'a Team Lead has neither');
select test.login('rr_s1');
select test.check(not (public.croc_report_access() ->> 'submit')::boolean and not (public.croc_report_access() ->> 'read')::boolean, 'a Team Member has neither');
select test.login('sa');
select test.check((public.croc_report_access() ->> 'read')::boolean, 'the Super Admin reads');

-- 2. the report -------------------------------------------------------------------------------------------------------------------------------------
\echo '   the report'
select test.login('rr_dh_mp');
insert into rq select 'mp', public.croc_report_build((select d - 6 from today), (select d from today), test.dept('mpillar'));
select test.login('rr_oh');
insert into rq select 'oh', public.croc_report_build((select d - 6 from today), (select d from today));
insert into rq select 'dg', public.croc_report_build((select d - 6 from today), (select d from today), test.dept('digitree'));
select test.login('rr_dh_mp');
insert into rq select 'mp_all', public.croc_report_build((select d - 6 from today), (select d from today));
reset role;
select test.check((select jsonb_array_length(v -> 'sections') = 2 and (v -> 'sections' -> 0 ->> 'division') = 'SALES' and (v -> 'sections' -> 1 ->> 'division') = 'SUPPORT' from rq where k = 'mp'),
  'M Pillar has a Sales and a Support section, kept apart');
select test.check((select jsonb_array_length(v -> 'sections' -> 0 -> 'people') = 4 from rq where k = 'mp'), 'the Sales section lists its four people (one not synced yet)');
select test.check((select (s -> 'totals' ->> 'made')::int = 8 and (s -> 'totals' ->> 'connected')::int = 5 and (s -> 'totals' ->> 'notConnected')::int = 2
                          and (s -> 'totals' ->> 'unknownStatus')::int = 1 and (s -> 'totals' ->> 'talkSeconds')::int = 270 and (s -> 'totals' ->> 'connectRate')::numeric = 62.5
                     from (select v -> 'sections' -> 0 as s from rq where k = 'mp') x),
  'Sales: 8 made, 5 connected, 2 not connected, 1 of unknown status, 270 s talk time, 62.5 % (the 40-day-old call and the unmapped user are not counted)');
select test.check((select (s -> 'totals' ->> 'uniqueNumbers')::int = 5 from (select v -> 'sections' -> 0 as s from rq where k = 'mp') x),
  'Sales: five different numbers were dialled; number A, called by Anita (in two formats) and Bharat, counts once');
select test.check((select (s -> 'totals' ->> 'made')::int = 2 and (s -> 'totals' ->> 'connected')::int = 1 and (s -> 'totals' ->> 'uniqueNumbers')::int = 2
                          and (s -> 'totals' ->> 'talkSeconds')::int = 90 and (s -> 'totals' ->> 'connectRate')::numeric = 50.0
                     from (select v -> 'sections' -> 1 as s from rq where k = 'mp') x),
  'Support is its own section: Deepa''s number A counts in Support too, and is not merged with Sales');
select test.check((select (p -> 'followups' ->> 'scheduled')::int = 2 and (p -> 'followups' ->> 'completed')::int = 1 and (p -> 'followups' ->> 'pending')::int = 1 and (p -> 'followups' ->> 'overdue')::int = 1
                     from (select p from rq, jsonb_array_elements(v -> 'sections' -> 0 -> 'people') p where k = 'mp' and p ->> 'name' = 'RR Anita') x),
  'follow-ups, as on the dashboard: 2 scheduled in the period (the one due in two days is outside it), 1 completed, 1 pending, 1 overdue');
select test.check((select (s ->> 'unavailable')::int = 1 and (p ->> 'available')::boolean = false and p -> 'calls' = 'null'::jsonb and p -> 'followups' = 'null'::jsonb
                     from (select v -> 'sections' -> 0 as s from rq where k = 'mp') x, jsonb_array_elements(x.s -> 'people') p where p ->> 'name' = 'RR Chetan'),
  'a person never synced is "not available" (no figures, not zeros) and left out of the totals');
select test.check((select s ->> 'lastSyncAt' is not null and (s ->> 'lastSyncAt')::timestamptz < now() - interval '1 hour' and v ->> 'timezone' = 'Asia/Kolkata' and length(s ->> 'dataHash') = 32
                     from (select v, v -> 'sections' -> 0 as s from rq where k = 'mp') x),
  'the last synchronisation time, the India time zone and the figures'' hash are in the report');
select test.check((select (v -> 'caller' ->> 'designation') = 'DH' from rq where k = 'mp') and (select (v -> 'caller' ->> 'designation') = 'OH' from rq where k = 'oh'), 'the report says who prepared it: DH or OH');
select test.check((select string_agg(distinct s ->> 'departmentName' || '/' || (s ->> 'division'), ',' order by s ->> 'departmentName' || '/' || (s ->> 'division'))
                     from rq, jsonb_array_elements(v -> 'sections') s where k = 'oh') = 'Digitree Infotech/SALES,M Pillar Corporation/SALES,M Pillar Corporation/SUPPORT',
  'the Operations Head gets every department assigned to them, one section per side');
select test.check((select jsonb_array_length(v -> 'sections') = 2 and not exists (select 1 from jsonb_array_elements(v -> 'sections') s where s ->> 'departmentName' <> 'M Pillar Corporation') from rq where k = 'mp_all'),
  'a Department Head gets only their own department, even though Digitree has Crocodial data too');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and v -> 'sections' -> 0 ->> 'departmentName' = 'Digitree Infotech' from rq where k = 'dg'), 'an Operations Head can narrow the report to one of their departments');

\echo '   the screen and the report show the same figures as the existing dashboard'
set role authenticated;
select test.login('rr_dh_mp');
create temp table ta as select croc_team_activity((select d - 6 from today), (select d from today), test.dept('mpillar')) as x;
select test.login('rr_oh');
create temp table tb as select croc_team_activity((select d - 6 from today), (select d from today), test.dept('digitree')) as x;
reset role;
select test.check((select (select sum((s -> 'totals' ->> 'made')::int) from jsonb_array_elements(r.v -> 'sections') s) = (ta.x -> 'totals' ->> 'made')::int
                          and (select sum((s -> 'totals' ->> 'connected')::int) from jsonb_array_elements(r.v -> 'sections') s) = (ta.x -> 'totals' ->> 'connected')::int
                          and (select sum((s -> 'totals' ->> 'talkSeconds')::int) from jsonb_array_elements(r.v -> 'sections') s) = (ta.x -> 'totals' ->> 'talkSeconds')::int
                          and (select sum((s -> 'totals' ->> 'notConnected')::int) from jsonb_array_elements(r.v -> 'sections') s) = (ta.x -> 'totals' ->> 'notConnected')::int
                     from rq r, ta where r.k = 'mp'),
  'the two sections add up to the dashboard''s department total (made, connected, not connected, talk time)');
select test.check((select (select count(*) from jsonb_array_elements(r.v -> 'sections') s, jsonb_array_elements(s -> 'people') p
                            join jsonb_array_elements(ta.x -> 'people') q on q ->> 'profileId' = p ->> 'profileId'
                           where (p -> 'calls') is not null and (p -> 'calls' ->> 'made') = (q -> 'calls' ->> 'made') and (p -> 'calls' ->> 'connected') = (q -> 'calls' ->> 'connected')
                             and (p -> 'calls' ->> 'notConnected') = (q -> 'calls' ->> 'notConnected') and (p -> 'calls' ->> 'talkSeconds') = (q -> 'calls' ->> 'talkSeconds')
                             and (p -> 'calls' ->> 'uniqueNumbers') = (q -> 'calls' ->> 'uniqueNumbers')
                             and (p -> 'calls' ->> 'incoming') = (q -> 'calls' ->> 'incoming') and (p -> 'calls' ->> 'missed') = (q -> 'calls' ->> 'missed')
                             and (p -> 'followups' ->> 'scheduled') = (q -> 'followups' ->> 'scheduled') and (p -> 'followups' ->> 'completed') = (q -> 'followups' ->> 'completed')
                             and (p -> 'followups' ->> 'overdue') = (q -> 'followups' ->> 'overdue') and (p -> 'followups' ->> 'completionRate') is not distinct from (q -> 'followups' ->> 'completionRate')
                             and (p -> 'lastSyncAt') = (q -> 'lastSyncAt') and (p ->> 'stale') = (q ->> 'stale')) = 4
                     from rq r, ta where r.k = 'mp'),
  'each person''s figures are exactly the dashboard''s (calls, unique numbers, incoming / missed, follow-ups, last synchronisation, freshness)');
select test.check((select (select count(*) from jsonb_array_elements(r.v -> 'sections' -> 0 -> 'people') p where not (p ->> 'available')::boolean) = (select count(*) from jsonb_array_elements(ta.x -> 'people') q where not (q ->> 'available')::boolean and q ->> 'name' in ('RR Chetan'))
                     from rq r, ta where r.k = 'mp'), 'and the people the dashboard calls "not available" are the report''s');
select test.check((select (s -> 'totals' ->> 'made') = (tb.x -> 'totals' ->> 'made') and (s -> 'totals' ->> 'connected') = (tb.x -> 'totals' ->> 'connected')
                          and (s -> 'totals' ->> 'uniqueNumbers') = (tb.x -> 'totals' ->> 'uniqueNumbers') and (s -> 'totals' ->> 'connectRate') = (tb.x -> 'totals' ->> 'connectRate')
                          and (s -> 'totals' ->> 'talkSeconds') = (tb.x -> 'totals' ->> 'talkSeconds')
                     from (select v -> 'sections' -> 0 as s from rq where k = 'dg') d, tb),
  'a one-side department: the report''s totals equal the dashboard''s, rate and unique numbers included');

-- 3. the filters -----------------------------------------------------------------------------------------------------------------------------------
\echo '   the filters'
set role authenticated;
select test.login('rr_oh');
insert into rq select 'f_sales', public.croc_report_build((select d - 6 from today), (select d from today), null, 'SALES');
insert into rq select 'f_support', public.croc_report_build((select d - 6 from today), (select d from today), null, 'SUPPORT');
insert into rq select 'f_tl', public.croc_report_build((select d - 6 from today), (select d from today), test.dept('mpillar'), null, 'TEAM_HEAD');
insert into rq select 'f_one', public.croc_report_build((select d - 6 from today), (select d from today), null, null, null, test.id('rr_s2'));
insert into rq select 'f_day', public.croc_report_build((select d - 1 from today), (select d - 1 from today), test.dept('mpillar'), 'SALES');
insert into rq select 'f_none', public.croc_report_build((select d - 6 from today), (select d from today), null, null, 'DEPARTMENT_HEAD');
reset role;
select test.check((select (select count(*) from jsonb_array_elements(v -> 'sections') s where s ->> 'division' = 'SUPPORT') = 0 and jsonb_array_length(v -> 'sections') = 2 from rq where k = 'f_sales'), 'Division = Sales leaves out every Support section');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and v -> 'sections' -> 0 ->> 'division' = 'SUPPORT' from rq where k = 'f_support'), 'Division = Support leaves out every Sales section');
select test.check((select jsonb_array_length(v -> 'sections' -> 0 -> 'people') = 1 and v -> 'sections' -> 0 -> 'people' -> 0 ->> 'name' = 'RR Lead' from rq where k = 'f_tl'), 'Designation = Team Lead lists only the Team Lead');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and jsonb_array_length(v -> 'sections' -> 0 -> 'people') = 1 and (v -> 'sections' -> 0 -> 'totals' ->> 'made')::int = 3 from rq where k = 'f_one'), 'an employee filter reports on that person alone');
select test.check((select (v -> 'sections' -> 0 -> 'totals' ->> 'made')::int = 5 and v ->> 'from' = v ->> 'to' from rq where k = 'f_day'), 'one day (yesterday): only that day''s calls');
select test.check((select jsonb_array_length(v -> 'sections') = 0 and not (v ->> 'hasData')::boolean from rq where k = 'f_none'), 'no Department Head is mapped: an empty report, said so (not made-up zeros)');
set role authenticated;
select test.login('rr_oh');
select test.must_fail($$select public.croc_report_build(current_date, current_date - 3)$$, 'a start date after the end date is refused', 'start date is after');
select test.must_fail($$select public.croc_report_build(current_date - 200, current_date)$$, 'more than 93 days is refused', 'at most 93 days');
select test.must_fail($$select public.croc_report_build(null, null, null, 'GENERAL')$$, 'only Sales or Support', 'Sales or Support');
select test.must_fail($$select public.croc_report_build(null, null, null, null, 'CEO')$$, 'only the three designations', 'Department Head, Team Lead or Team Member');

-- 4. who may prepare -------------------------------------------------------------------------------------------------------------------------------
\echo '   who may prepare'
select test.login('rr_tl');
select test.must_fail($$select public.croc_report_build()$$, 'a Team Lead cannot prepare a report', 'FORBIDDEN');
select test.login('rr_s1');
select test.must_fail($$select public.croc_report_build()$$, 'a Team Member cannot prepare a report', 'FORBIDDEN');
select test.login('hr_head');
select test.must_fail($$select public.croc_report_build()$$, 'HR cannot prepare a report', 'FORBIDDEN');
select test.login('sa');
select test.must_fail($$select public.croc_report_build()$$, 'nor can the Super Admin (the spec''s senders are the heads)', 'FORBIDDEN');
-- a head of another department sees none of M Pillar, whatever id the browser sends
select test.login('dh_wab');
select test.check((select jsonb_array_length(public.croc_report_build(null, null, test.dept('mpillar')) -> 'sections') = 0), 'another department''s head asking for M Pillar gets nothing');
select test.check((select jsonb_array_length(public.croc_report_build(null, null, null, null, null, test.id('rr_s1')) -> 'sections') = 0), 'nor for one of M Pillar''s people by id');
-- a head covering only Sales sees no Support
reset role;
delete from department_access where profile_id = test.id('rr_dh_mp') and division = 'SUPPORT';
set role authenticated;
select test.login('rr_dh_mp');
select test.check((select jsonb_array_length(s) = 1 and s -> 0 ->> 'division' = 'SALES' from (select public.croc_report_build(null, null, test.dept('mpillar')) -> 'sections' as s) x), 'a Sales head gets the Sales section only');
reset role;
set session_replication_role = replica;
insert into department_access (profile_id, department_id, division) values (test.id('rr_dh_mp'), test.dept('mpillar'), 'SUPPORT');
set session_replication_role = origin;
set role anon;
select test.must_fail($$select public.croc_report_build()$$, 'signed out: refused', 'permission denied');
select test.must_fail($$select public.croc_reports_list()$$, 'signed out: no list', 'permission denied');
select test.must_fail($$select public.croc_report_get(gen_random_uuid())$$, 'signed out: no report', 'permission denied');
reset role;

-- 5. send to HR -------------------------------------------------------------------------------------------------------------------------------------
\echo '   send to HR'
create temp table rf as select gen_random_uuid() as req1, gen_random_uuid() as req2, gen_random_uuid() as req3, gen_random_uuid() as req4;
grant all on rf to authenticated;
create or replace function pg_temp.file(p_name text) returns jsonb language sql as $$
  select jsonb_build_object('fileName', p_name, 'provider', 'SUPABASE', 'bucket', 'hr-documents', 'path', 'crocodial-reports/test/' || gen_random_uuid() || '.pdf',
                            'reference', 'ref', 'etag', 'etag', 'size', 2048, 'sha256', repeat('ab', 32)) $$;
grant execute on function pg_temp.file(text) to authenticated;
set role authenticated;
select test.login('rr_dh_mp');
insert into rq select 'sub1', public.croc_report_submit((select d - 6 from today), (select d from today), test.dept('mpillar'), 'SALES', null, null, 'Last 7 Days',
  (select req1 from rf), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp'), pg_temp.file('Crocodial-Activity-M-Pillar-Sales.pdf'));
reset role;
select test.check((select (v -> 'report' ->> 'division') = 'SALES' and v -> 'report' ->> 'department' = 'M Pillar Corporation' and v -> 'report' ->> 'submittedBy' = 'RR Head MPillar'
                          and v -> 'report' ->> 'submittedDesignation' = 'DH' and (v ->> 'repeated')::boolean = false and (v ->> 'notified')::int >= 2 from rq where k = 'sub1'),
  'sent: the report is recorded with its department, side and sender, and HR was told');
select test.check((select count(*) >= 2 from notifications where type = 'CROC_ACTIVITY_REPORT_RECEIVED' and recipient_id in (test.id('hr_head'), test.id('rr_hr2'))), 'central HR members got a notification');
select test.check((select count(*) = 0 from notifications where type = 'CROC_ACTIVITY_REPORT_RECEIVED' and recipient_id in (test.id('rr_rec'), test.id('rr_s1'), test.id('rr_dhr'))),
  'a Recruiter, an employee and another department''s HR were not told (M Pillar report)');
select test.check(pg_temp.audit_n('CROC_ACTIVITY_REPORT_SUBMITTED') = 1, 'the submission is in the audit log');
select test.check((select content -> 'people' -> 0 ->> 'name' is not null and (summary -> 'totals' ->> 'made')::int = 8 from croc_activity_reports limit 1), 'the figures sent are saved with the report');
set role authenticated;
select test.login('rr_dh_mp');
-- a retry of the same request: the same report, nothing more is sent
insert into rq select 'sub1b', public.croc_report_submit((select d - 6 from today), (select d from today), test.dept('mpillar'), 'SALES', null, null, 'Last 7 Days',
  (select req1 from rf), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp'), pg_temp.file('x.pdf'));
reset role;
select test.check((select (v ->> 'repeated')::boolean and v -> 'report' ->> 'id' = (select v -> 'report' ->> 'id' from rq where k = 'sub1') from rq where k = 'sub1b') and (select count(*) = 1 from croc_activity_reports),
  'a double click or a retry returns the same report and creates no second one');
set role authenticated;
select test.login('rr_dh_mp');
-- the same report again with a new request id: refused as a duplicate
select test.must_fail(format($$select public.croc_report_submit(%L, %L, %L, 'SALES', null, null, 'Last 7 Days', %L, %L, pg_temp.file('y.pdf'))$$,
  (select d - 6 from today), (select d from today), test.dept('mpillar'), (select req2 from rf), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp')),
  'the same report is not sent twice', 'already sent to HR');
select test.must_fail(format($$select public.croc_report_submit(%L, %L, %L, 'SALES', null, null, null, %L, 'abcdefabcdefabcdefabcdefabcdefab', pg_temp.file('y.pdf'))$$,
  (select d - 6 from today), (select d from today), test.dept('mpillar'), (select req2 from rf)), 'figures that changed since the PDF was drawn are refused', 'figures changed');
select test.must_fail(format($$select public.croc_report_submit(%L, %L, %L, 'SALES', null, null, null, %L, %L, jsonb_build_object('fileName', 'a.pdf', 'bucket', 'customer-documents', 'path', 'crocodial-reports/x.pdf', 'size', 10, 'sha256', repeat('ab', 32)))$$,
  (select d - 6 from today), (select d from today), test.dept('mpillar'), (select req3 from rf), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp')),
  'a file that is not in the private reports store is refused', 'not stored');
select test.must_fail(format($$select public.croc_report_submit(%L, %L, %L, 'SALES', null, null, null, %L, %L, pg_temp.file('z.pdf'))$$,
  (select d - 6 from today), (select d from today), test.dept('digitree'), (select req3 from rf), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp')),
  'a department outside the sender''s scope has nothing to send', 'no Crocodial activity');
select test.must_fail(format($$select public.croc_report_submit(%L, %L, null, 'SALES', null, null, null, %L, %L, pg_temp.file('z.pdf'))$$,
  (select d - 6 from today), (select d from today), (select req3 from rf), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp')), 'a report covers one department', 'one department');
-- Support is a different report: it can be sent on its own
insert into rq select 'sub2', public.croc_report_submit((select d - 6 from today), (select d from today), test.dept('mpillar'), 'SUPPORT', null, null, 'Last 7 Days',
  (select req3 from rf), (select v -> 'sections' -> 1 ->> 'dataHash' from rq where k = 'mp'), pg_temp.file('Crocodial-Activity-M-Pillar-Support.pdf'));
-- an Operations Head sends the Digitree report; a section with nobody synced yet cannot be sent
select test.login('rr_oh');
insert into rq select 'sub3', public.croc_report_submit((select d - 6 from today), (select d from today), test.dept('digitree'), 'SALES', null, null, 'Last 7 Days',
  (select req4 from rf), (select s ->> 'dataHash' from rq, jsonb_array_elements(v -> 'sections') s where k = 'oh' and s ->> 'departmentName' = 'Digitree Infotech'), pg_temp.file('Crocodial-Activity-Digitree-Sales.pdf'));
-- a head who is not allowed
select test.login('rr_tl');
select test.must_fail(format($$select public.croc_report_submit(%L, %L, %L, 'SALES', null, null, null, gen_random_uuid(), repeat('a', 32), pg_temp.file('t.pdf'))$$,
  (select d - 6 from today), (select d from today), test.dept('mpillar')), 'a Team Lead cannot send', 'FORBIDDEN');
reset role;
select test.check((select v -> 'report' ->> 'submittedDesignation' = 'OH' from rq where k = 'sub3'), 'an Operations Head''s report says OH');
select test.check((select count(*) = 3 from croc_activity_reports), 'three reports are on record (two for M Pillar, one for Digitree), one per side');
select test.check((select count(*) = 1 from notifications where type = 'CROC_ACTIVITY_REPORT_RECEIVED' and recipient_id = test.id('hr_head') and entity_id = (select (v -> 'report' ->> 'id')::uuid from rq where k = 'sub1')),
  'HR got exactly one notification for the first report (the retry sent none)');
select test.check((select count(*) = 1 from notifications where type = 'CROC_ACTIVITY_REPORT_RECEIVED' and recipient_id = test.id('rr_dhr')), 'Digitree''s own HR was told about the Digitree report, and only that one');
-- new data arrives: the same filters are a new report (the history keeps both)
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, call_type, call_at, duration_seconds, connected, phone_number)
values ((select id from rr where k = 'c1'), 99, 4138, 11, 'outgoing', now() - interval '1 hour', 15, true, '+919811111111');
set role authenticated;
select test.login('rr_dh_mp');
insert into rq select 'mp2', public.croc_report_build((select d - 6 from today), (select d from today), test.dept('mpillar'));
reset role;
select test.check((select v -> 'sections' -> 0 -> 'alreadySent' = 'null'::jsonb and v -> 'sections' -> 1 -> 'alreadySent' ->> 'id' is not null from rq where k = 'mp2'),
  'after new calls the Sales report is new again (not "already sent"); the unchanged Support report still says it was sent');
set role authenticated;
select test.login('rr_dh_mp');
insert into rq select 'sub4', public.croc_report_submit((select d - 6 from today), (select d from today), test.dept('mpillar'), 'SALES', null, null, 'Last 7 Days',
  gen_random_uuid(), (select v -> 'sections' -> 0 ->> 'dataHash' from rq where k = 'mp2'), pg_temp.file('Crocodial-Activity-M-Pillar-Sales-2.pdf'));
reset role;
select test.check((select count(*) = 4 from croc_activity_reports), 'both versions are kept in the history');

-- 6. HR reads ----------------------------------------------------------------------------------------------------------------------------------------
\echo '   HR reads'
set role authenticated;
select test.login('hr_head');
insert into rq select 'l_all', public.croc_reports_list();
insert into rq select 'l_sales', public.croc_reports_list(null, 'SALES');
insert into rq select 'l_support', public.croc_reports_list(null, 'SUPPORT');
insert into rq select 'l_dg', public.croc_reports_list(test.dept('digitree'));
insert into rq select 'l_by', public.croc_reports_list(null, null, test.id('rr_oh'));
insert into rq select 'l_q', public.croc_reports_list(null, null, null, null, null, 'pillar');
insert into rq select 'l_q3', public.croc_reports_list(null, null, null, null, null, 'support');
insert into rq select 'l_q4', public.croc_reports_list(null, null, null, null, null, '%');
insert into rq select 'l_q2', public.croc_reports_list(null, null, null, null, null, 'operations');
insert into rq select 'l_per_in', public.croc_reports_list(null, null, null, (select d - 3 from today), (select d from today));
insert into rq select 'l_per_out', public.croc_reports_list(null, null, null, (select d - 60 from today), (select d - 30 from today));
insert into rq select 'l_pg', public.croc_reports_list(null, null, null, null, null, null, false, 2, 3);
insert into rq select 'f', public.croc_report_filters();
reset role;
select test.check((select (v ->> 'total')::int = 4 from rq where k = 'l_all'), 'HR sees all four reports');
select test.check((select (v ->> 'total')::int = 3 from rq where k = 'l_sales') and (select (v ->> 'total')::int = 1 from rq where k = 'l_support'), 'filter by Sales / Support');
select test.check((select (v ->> 'total')::int = 1 and v -> 'items' -> 0 ->> 'department' = 'Digitree Infotech' from rq where k = 'l_dg'), 'filter by department');
select test.check((select (v ->> 'total')::int = 1 and v -> 'items' -> 0 ->> 'submittedBy' = 'RR Operations Head' from rq where k = 'l_by'), 'filter by the employee who submitted');
select test.check((select (v ->> 'total')::int = 3 from rq where k = 'l_q'), 'search by department text finds the three M Pillar reports');
select test.check((select (v ->> 'total')::int = 1 from rq where k = 'l_q3'), 'search "support" finds the Support report (side and file name)');
select test.check((select (v ->> 'total')::int = 0 from rq where k = 'l_q4'), 'a % in the search is text, not a wildcard');
select test.check((select (v ->> 'total')::int = 1 from rq where k = 'l_q2'), 'search by the sender''s name');
select test.check((select (v ->> 'total')::int = 4 from rq where k = 'l_per_in') and (select (v ->> 'total')::int = 0 from rq where k = 'l_per_out'), 'filter by reporting period (overlap)');
select test.check((select (v ->> 'total')::int = 4 and jsonb_array_length(v -> 'items') = 1 and (v ->> 'page')::int = 2 from rq where k = 'l_pg'), 'paging: page 2 of size 3 holds the fourth report, the total is exact');
select test.check((select jsonb_array_length(v -> 'departments') = 2 and jsonb_array_length(v -> 'submitters') = 2 from rq where k = 'f'), 'the filter choices are the departments and senders that have reports');
select test.check((select v -> 'items' -> 0 ->> 'submittedAt' >= v -> 'items' -> 1 ->> 'submittedAt' from rq where k = 'l_all'), 'newest first');
select test.check((select not (v -> 'items' -> 0 ? 'content') from rq where k = 'l_all'), 'the list never carries the saved figures');

\echo '   who may read'
set role authenticated;
select test.login('rr_dhr');
insert into rq select 'd_all', public.croc_reports_list();
insert into rq select 'd_f', public.croc_report_filters();
reset role;
select test.check((select (v ->> 'total')::int = 1 and v -> 'items' -> 0 ->> 'department' = 'Digitree Infotech' from rq where k = 'd_all'), 'a Department HR sees only their department''s report');
select test.check((select jsonb_array_length(v -> 'departments') = 1 from rq where k = 'd_f'), 'and only their department in the filter choices');
set role authenticated;
select test.login('rr_dhr');
select test.must_fail(format($$select public.croc_report_get(%L)$$, (select v -> 'report' ->> 'id' from rq where k = 'sub1')), 'a Department HR cannot open another department''s report', 'NOT_FOUND');
select test.check((select public.croc_report_get((select (v -> 'report' ->> 'id')::uuid from rq where k = 'sub3'), 'VIEW') #>> '{storage,bucket}' = 'hr-documents'), 'but opens their own department''s');
select test.login('rr_rec');
select test.must_fail($$select public.croc_reports_list()$$, 'an HR Recruiter cannot list', 'FORBIDDEN');
select test.must_fail(format($$select public.croc_report_get(%L)$$, (select v -> 'report' ->> 'id' from rq where k = 'sub1')), 'nor open', 'NOT_FOUND');
select test.login('rr_s1');
select test.must_fail($$select public.croc_reports_list()$$, 'an employee cannot list', 'FORBIDDEN');
select test.must_fail(format($$select public.croc_report_get(%L)$$, (select v -> 'report' ->> 'id' from rq where k = 'sub1')), 'nor open a report by id', 'NOT_FOUND');
select test.login('rr_tl');
select test.must_fail($$select public.croc_reports_list()$$, 'a Team Lead cannot list', 'FORBIDDEN');
select test.login('dh_wab');
select test.must_fail(format($$select public.croc_report_get(%L)$$, (select v -> 'report' ->> 'id' from rq where k = 'sub1')), 'a head of another department cannot open M Pillar''s report', 'NOT_FOUND');
select test.check((select (public.croc_reports_list(null, null, null, null, null, null, true) ->> 'total')::int = 0), 'and their own history is empty');
select test.must_fail($$select public.croc_report_filters()$$, 'a head has no HR inbox filters', 'FORBIDDEN');
select test.login('rr_dh_mp');
select test.check((select (public.croc_reports_list(null, null, null, null, null, null, true) ->> 'total')::int = 3), 'a sender sees their own history (3 reports)');
select test.check((select (public.croc_reports_list() ->> 'total')::int = 3), 'and the plain list shows only their own too, never HR''s inbox');
select test.check((select public.croc_report_get((select (v -> 'report' ->> 'id')::uuid from rq where k = 'sub1')) ->> 'fileName') = 'Crocodial-Activity-M-Pillar-Sales.pdf', 'a sender opens their own report');
select test.login('rr_oh');
select test.must_fail(format($$select public.croc_report_get(%L)$$, (select v -> 'report' ->> 'id' from rq where k = 'sub1')), 'an Operations Head cannot open a report sent by another head', 'NOT_FOUND');
select test.login('hr_head');
select test.check((select public.croc_report_get((select (v -> 'report' ->> 'id')::uuid from rq where k = 'sub1'), 'DOWNLOAD') #>> '{storage,path}') like 'crocodial-reports/%', 'HR opens any report (with where the private file is)');
select test.must_fail(format($$select public.croc_report_get(%L, 'DELETE')$$, (select v -> 'report' ->> 'id' from rq where k = 'sub1')), 'only view or download', 'view or download');
select test.must_fail($$select * from public.croc_activity_reports$$, 'the table itself is closed to everyone but the functions', 'permission denied');
select test.login('sa');
select test.check((select (public.croc_reports_list() ->> 'total')::int = 4), 'the Super Admin reads everything');
reset role;
select test.check(pg_temp.audit_n('CROC_ACTIVITY_REPORT_DOWNLOAD') = 1 and pg_temp.audit_n('CROC_ACTIVITY_REPORT_VIEW') >= 2, 'opening and downloading are audited');


-- 7. HR reads the activity directly (20270503000100): no report has to be sent -----------------------------------------------------------------------
\echo '   HR reads the activity directly'
set role authenticated;
select test.login('hr_head');
insert into rq select 'hr_all', public.croc_hr_activity((select d - 6 from today), (select d from today));
insert into rq select 'hr_opts', public.croc_hr_options();
insert into rq select 'hr_emp', public.croc_hr_employee_activity(test.id('rr_s1'), (select d - 6 from today), (select d from today));
insert into rq select 'hr_emp3', public.croc_hr_employee_activity(test.id('rr_s1'), (select d - 6 from today), (select d from today), 3, 0);
insert into rq select 'hr_emp_na', public.croc_hr_employee_activity(test.id('rr_s3'), (select d - 6 from today), (select d from today));
insert into rq select 'hr_dsg', public.croc_hr_activity((select d - 6 from today), (select d from today), null, null, 'TEAM_HEAD');
select test.login('rr_dhr');
insert into rq select 'hr_dept', public.croc_hr_activity((select d - 6 from today), (select d from today));
insert into rq select 'hr_dept_emp', public.croc_hr_employee_activity(test.id('rr_d1'), (select d - 6 from today), (select d from today));
select test.login('rr_dh_mp');
insert into rq select 'mp_after', public.croc_report_build((select d - 6 from today), (select d from today), test.dept('mpillar'));
reset role;
select test.check((select string_agg(s ->> 'departmentName' || '/' || (s ->> 'division'), ',' order by s ->> 'departmentName' || '/' || (s ->> 'division'))
                     from rq, jsonb_array_elements(v -> 'sections') s where k = 'hr_all') = 'Digitree Infotech/SALES,M Pillar Corporation/SALES,M Pillar Corporation/SUPPORT',
  'HR sees every department, Sales and Support as separate sections, without anything having been sent');
select test.check((select (v -> 'caller' ->> 'designation') = 'HR' from rq where k = 'hr_all'), 'and the report says it was read by HR');
select test.check((select jsonb_array_length(v -> 'departments') = 2 from rq where k = 'hr_opts'), 'the department choices are those with connected employees');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and v -> 'sections' -> 0 -> 'people' -> 0 ->> 'name' = 'RR Lead' from rq where k = 'hr_dsg'), 'the designation filter works for HR');
select test.check((select (a -> 'totals') = (b -> 'totals') and jsonb_array_length(a -> 'people') = jsonb_array_length(b -> 'people')
                          and (select jsonb_agg(p -> 'calls' order by p ->> 'name') from jsonb_array_elements(a -> 'people') p) = (select jsonb_agg(p -> 'calls' order by p ->> 'name') from jsonb_array_elements(b -> 'people') p)
                     from (select s as a from rq, jsonb_array_elements(v -> 'sections') s where k = 'hr_all' and s ->> 'departmentName' = 'M Pillar Corporation' and s ->> 'division' = 'SALES') x,
                          (select s as b from rq, jsonb_array_elements(v -> 'sections') s where k = 'mp_after' and s ->> 'division' = 'SALES') y),
  'HR''s figures for a department and side are exactly the head''s (totals and every person''s calls)');
select test.check((select jsonb_array_length(v -> 'sections') = 2 from rq where k = 'mp_after'), 'the head''s report is unchanged by the shared builder');
select test.check((select jsonb_array_length(v -> 'sections') = 1 and v -> 'sections' -> 0 ->> 'departmentName' = 'Digitree Infotech' from rq where k = 'hr_dept'), 'a Department HR sees only their own department');
select test.check((select (v -> 'person' ->> 'name') = 'RR Esha' from rq where k = 'hr_dept_emp'), 'and can open one of its employees');
select test.check((select (v -> 'calls' ->> 'total')::int = 7 and jsonb_array_length(v -> 'calls' -> 'items') = 7 and (v -> 'person' -> 'calls' ->> 'made')::int + (v -> 'person' -> 'calls' ->> 'incoming')::int + (v -> 'person' -> 'calls' ->> 'missed')::int = 7
                     from rq where k = 'hr_emp'), 'one employee: every call of the period is listed, and they are the report''s outgoing + incoming + missed calls');
select test.check((select (v -> 'calls' -> 'items' -> 0 ->> 'callAt') = (v -> 'person' ->> 'lastActivityAt') and (v -> 'calls' -> 'items' -> 0 ->> 'callAt') >= (v -> 'calls' -> 'items' -> 1 ->> 'callAt')
                          and not exists (select 1 from jsonb_array_elements(v -> 'calls' -> 'items') c where c ->> 'phone' is not null and c ->> 'phone' !~ '^XXXXXX[0-9]{4}$')
                     from rq where k = 'hr_emp'), 'newest first, the first one is the activity date, and phone numbers are masked');
select test.check((select exists (select 1 from jsonb_array_elements(v -> 'calls' -> 'items') c where c ->> 'type' = 'outgoing' and c -> 'connected' = 'true'::jsonb and (c ->> 'durationSeconds')::int = 60)
                          and exists (select 1 from jsonb_array_elements(v -> 'calls' -> 'items') c where c -> 'connected' = 'null'::jsonb) from rq where k = 'hr_emp'),
  'each call has its type, duration and status (connected / not connected / unknown)');
select test.check((select (v -> 'followups' ->> 'total')::int = 2 and (v -> 'followups' ->> 'total')::int = (v -> 'person' -> 'followups' ->> 'scheduled')::int from rq where k = 'hr_emp'), 'the follow-ups listed are the follow-ups counted');
select test.check((select (v -> 'calls' ->> 'total')::int = 7 and jsonb_array_length(v -> 'calls' -> 'items') = 3 from rq where k = 'hr_emp3'), 'the call log pages (3 of 7), the total stays exact');
select test.check((select not (v -> 'person' ->> 'available')::boolean and (v -> 'calls' ->> 'total')::int = 0 and jsonb_array_length(v -> 'calls' -> 'items') = 0 from rq where k = 'hr_emp_na'), 'an employee whose data was never read has no call log (not made-up zeros)');
set role authenticated;
select test.login('rr_dhr');
select test.must_fail(format($$select public.croc_hr_employee_activity(%L, current_date - 6, current_date)$$, test.id('rr_s1')), 'a Department HR cannot open another department''s employee', 'NOT_FOUND');
select test.login('hr_head');
select test.must_fail(format($$select public.croc_hr_employee_activity(%L, current_date - 6, current_date)$$, test.id('rr_hr2')), 'nor someone who is not connected to Crocodial', 'NOT_FOUND');
select test.must_fail($$select public.croc_hr_activity(current_date, current_date - 3)$$, 'a start date after the end date is refused', 'start date is after');
select test.must_fail($$select public.croc_hr_activity(current_date - 200, current_date)$$, 'more than 93 days is refused', 'at most 93 days');
select test.login('rr_dh_mp');
select test.must_fail($$select public.croc_hr_activity()$$, 'a Department Head does not get HR''s direct access', 'FORBIDDEN');
select test.must_fail($$select public.croc_hr_options()$$, 'nor the department choices', 'FORBIDDEN');
select test.login('rr_rec');
select test.must_fail($$select public.croc_hr_activity()$$, 'an HR Recruiter is refused', 'FORBIDDEN');
select test.login('rr_s1');
select test.must_fail($$select public.croc_hr_activity()$$, 'an employee is refused', 'FORBIDDEN');
select test.must_fail(format($$select public.croc_hr_employee_activity(%L)$$, test.id('rr_s1')), 'and cannot open even their own call log this way', 'FORBIDDEN');
set role anon;
select test.must_fail($$select public.croc_hr_activity()$$, 'signed out: refused', 'permission denied');
reset role;

-- the signed-out role and the table's grants ---------------------------------------------------------------------------------------------------------
select test.check(not has_table_privilege('authenticated', 'public.croc_activity_reports', 'select') and not has_table_privilege('anon', 'public.croc_activity_reports', 'select'),
  'nobody reads the reports table directly');
select test.check(not has_function_privilege('anon', 'public.croc_report_build(date, date, uuid, text, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.croc_report_submit(date, date, uuid, text, text, uuid, text, uuid, text, jsonb)', 'execute'), 'signed-out visitors cannot run the report functions');

-- Support: Customers Approached (20270603000100) ---------------------------------------------------------------------------------------------------------
\echo '   Support: customers approached'
-- before any Crocodial lead of the account is linked to the CRM the figure is not available: null (N/A on the screen), never 0
select test.check((select p -> 'calls' -> 'customersApproached' = 'null'::jsonb and s -> 'totals' -> 'customersApproached' = 'null'::jsonb
                     from rq, jsonb_array_elements(v -> 'sections') s, jsonb_array_elements(s -> 'people') p
                    where k = 'hr_all' and s ->> 'division' = 'SUPPORT' and p ->> 'name' = 'RR Deepa'), 'Customers Approached is N/A (null), not 0, while no lead is linked to the CRM');
-- a second Support employee, added with no configuration of the report: only the usual Crocodial mapping
do $$ begin
  if not exists (select 1 from test.users where name = 'rr_p2') then
    perform test.create_auth_user('rr_p2', 'rr.p2@amuwa.com', '{"full_name":"RR Farah"}', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('mpillar', 'Support')));
  end if;
end $$;
update profiles set status = 'ACTIVE' where id = test.id('rr_p2');
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from) values
  ((select id from rr where k = 'c1'), 501, 'farah', test.id('rr_p2'), test.dept('mpillar'), 'SUPPORT', 'APPROVED', now() - interval '60 days', now() - interval '60 days');
-- four CRM customers; Crocodial leads 21 and 23 are the same customer A, 22 is B, 25 is C, 24 is D (reached only by a missed call), 26 is linked to nobody
create temp table rr_cust as select row_number() over (order by id) as n, id from (select id from customers order by id limit 4) c;
select test.check((select count(*) = 4 from rr_cust), 'the suite has four customers to link');
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status)
select (select id from rr where k = 'c1'), l, (select id from rr_cust where n = c), 'LINKED' from (values (21, 1), (23, 1), (22, 2), (25, 3), (24, 4)) x(l, c);
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status) values ((select id from rr where k = 'c1'), 26, null, 'PENDING_LINK');
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, call_type, call_at, duration_seconds, connected, phone_number) values
  -- Deepa (already: lead 21 outgoing, lead 22 outgoing): calls customer A again and takes a call from C
  ((select id from rr where k = 'c1'), 16, 500, 21, 'outgoing', now() - interval '2 days', 45, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 17, 500, 25, 'incoming', now() - interval '1 day', 30, true, '+919812121212'),
  -- Farah: A twice (through two different Crocodial leads), D only by a missed call, and a lead linked to nobody
  ((select id from rr where k = 'c1'), 18, 501, 21, 'outgoing', now() - interval '1 day', 50, true, '+919811111111'),
  ((select id from rr where k = 'c1'), 19, 501, 23, 'incoming', now() - interval '1 day', 25, true, '+919813131313'),
  ((select id from rr where k = 'c1'), 20, 501, 24, 'missed', now() - interval '1 day', 0, false, '+919814141414'),
  ((select id from rr where k = 'c1'), 21, 501, 26, 'outgoing', now() - interval '1 day', 0, false, '+919815151515');
set role authenticated;
select test.login('hr_head');
insert into rq select 'sup_all', public.croc_hr_activity((select d - 6 from today), (select d from today), test.dept('mpillar'), 'SUPPORT');
insert into rq select 'sup_p1', public.croc_hr_employee_activity(test.id('rr_p1'), (select d - 6 from today), (select d from today));
insert into rq select 'sup_p2', public.croc_hr_employee_activity(test.id('rr_p2'), (select d - 6 from today), (select d from today));
insert into rq select 'sup_p2_day', public.croc_hr_employee_activity(test.id('rr_p2'), ((now() - interval '1 day') at time zone 'Asia/Kolkata')::date, ((now() - interval '1 day') at time zone 'Asia/Kolkata')::date);
insert into rq select 'sup_sales', public.croc_hr_activity((select d - 6 from today), (select d from today), test.dept('mpillar'), 'SALES');
select test.login('rr_dhr');
select test.must_fail(format($$select public.croc_hr_employee_activity(%L, current_date - 6, current_date)$$, test.id('rr_p2')), 'a Department HR of another department cannot open the new Support employee', 'NOT_FOUND');
reset role;
select test.check((select string_agg(p ->> 'name', ',' order by p ->> 'name') = 'RR Deepa,RR Farah' from rq, jsonb_array_elements(v -> 'sections' -> 0 -> 'people') p where k = 'sup_all'),
  'a newly mapped Support employee is in HR''s Support report with no configuration');
select test.check((select (v -> 'person' -> 'calls' ->> 'customersApproached')::int = 3 and (v -> 'person' -> 'calls' ->> 'uniqueNumbers')::int = 2 from rq where k = 'sup_p1'),
  'Deepa: customers A, B and C once each (A called twice), kept apart from unique numbers (2)');
select test.check((select (v -> 'person' -> 'calls' ->> 'customersApproached')::int = 1 and (v -> 'person' -> 'calls' ->> 'incoming')::int = 1 and (v -> 'person' -> 'calls' ->> 'missed')::int = 1
                          and (v -> 'person' -> 'calls' ->> 'made')::int = 2 from rq where k = 'sup_p2'),
  'Farah: customer A once though reached through two leads; a missed call and an unlinked lead are not customers approached');
select test.check((select (v -> 'sections' -> 0 -> 'totals' ->> 'customersApproached')::int = 3 from rq where k = 'sup_all'), 'the department total counts customer A once across the two employees (3, not 4)');
select test.check((select (v -> 'person' -> 'calls' ->> 'customersApproached')::int = 1 from rq where k = 'sup_p2_day'), 'one date''s figure (the weekly report reads each date this way)');
select test.check((select bool_and(p -> 'calls' ->> 'customersApproached' = '0') from rq, jsonb_array_elements(v -> 'sections' -> 0 -> 'people') p where k = 'sup_sales' and (p ->> 'available')::boolean),
  'once the account links leads, an employee who approached no linked customer has a real 0');
select test.check((select v -> 'sections' -> 0 ->> 'dataHash' = s ->> 'dataHash' from rq, (select s from rq, jsonb_array_elements(v -> 'sections') s where k = 'hr_all' and s ->> 'division' = 'SALES' and s ->> 'departmentName' = 'M Pillar Corporation') x
                    where k = 'sup_sales'), 'the data hash does not move with the new figure (a report already sent is still recognised)');

-- clean up what this file created (the people stay, as in the other suites) --------------------------------------------------------------------------
delete from croc_activity_reports;
delete from notifications where type = 'CROC_ACTIVITY_REPORT_RECEIVED';
delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_RRTEST%';
delete from operations_head_departments where profile_id = test.id('rr_oh');
update crocodial_connections set enabled = true where id in (select id from rr_off);
\echo '=== CROCODIAL ACTIVITY REPORT TESTS PASSED ==='

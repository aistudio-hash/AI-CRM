-- =============================================================================
-- AI Studio developer management, Phase 8c (migration 20270414002500): My Performance for AI Studio's Team Members (plan §20; D12).
--  - a Team Member reads their own APPROVED records only (not pending, not returned, not someone else's, not another department's);
--  - they acknowledge one, or ask for a correction with remarks; one answer per version; the same answer again is done once;
--  - the answer is in the record's history and the audit trail; a correction asked for tells the reviewer;
--  - a record changed afterwards (a new version) is asked again;
--  - Team Leads, the Department Head, the Managing Director and other departments are refused; nothing else about performance changes.
-- Own people and records; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 8c: My Performance'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414002500_ai_studio_my_performance.sql
\i supabase/migrations/20270414002500_ai_studio_my_performance.sql

delete from performance_records where subject_id in (select id from profiles where email like 'mp.%@example.com');
delete from auth.users where email like 'mp.%@example.com';
delete from test.users where name like 'mp\_%';

create or replace function test.mpmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'mp.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'MP ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.mpmk('mp_lead', 'TEAM_HEAD'), test.mpmk('mp_mem', 'TEAM_MEMBER'), test.mpmk('mp_mem2', 'TEAM_MEMBER');
update profiles set manager_id = test.id('mp_lead') where id in (test.id('mp_mem'), test.id('mp_mem2'));

-- the member's records: two approved, one pending, one returned; the second member's approved record; the lead's own approved record
insert into performance_records (subject_id, subject_role, department_id, team_id, period_start, period_end, metrics, score, status, version, reviewed_by, reviewed_by_name, reviewed_at, review_remarks, rating)
select test.id(x.who), x.role, p.department_id, p.team_id, x.ps, x.pe,
       jsonb_build_object('parts', jsonb_build_array(jsonb_build_object('key', 'completion', 'label', 'Task completion', 'weight', 35, 'value', 80)),
                          'tasks', jsonb_build_object('total', 5, 'completed', 4), 'reports', jsonb_build_object('submitted', 20, 'approved', 18)),
       x.score, x.status, 1, test.id('mp_lead'), 'MP Lead', now() - interval '1 day', x.remarks, x.rating
  from (values ('mp_mem', 'TEAM_MEMBER', date '2026-10-01', date '2026-10-31', 78.5, 'APPROVED', 'Good month.', 4),
               ('mp_mem', 'TEAM_MEMBER', date '2026-09-01', date '2026-09-30', 70.0, 'APPROVED', 'Steady.', 3),
               ('mp_mem', 'TEAM_MEMBER', date '2026-11-01', date '2026-11-30', 60.0, 'PENDING', null, null),
               ('mp_mem', 'TEAM_MEMBER', date '2026-08-01', date '2026-08-31', 50.0, 'RETURNED', 'Check the figures.', null),
               ('mp_mem2', 'TEAM_MEMBER', date '2026-10-01', date '2026-10-31', 90.0, 'APPROVED', 'Excellent.', 5),
               ('mp_lead', 'TEAM_HEAD', date '2026-10-01', date '2026-10-31', 85.0, 'APPROVED', 'Fine.', 4)) x(who, role, ps, pe, score, status, remarks, rating)
  join profiles p on p.id = test.id(x.who);

create or replace function test.mprec(p_who text, p_start date) returns uuid language sql security definer as $$
  select id from public.performance_records where subject_id = test.id(p_who) and period_start = p_start $$;
create or replace function test.mpmine() returns text language sql as $$
  select coalesce(string_agg(x ->> 'periodStart', ',' order by x ->> 'periodStart'), '') from jsonb_array_elements(ai_studio_my_performance() -> 'records') x $$;
create or replace function test.mpone(p_start date) returns jsonb language sql as $$
  select x from jsonb_array_elements(ai_studio_my_performance() -> 'records') x where x ->> 'periodStart' = p_start::text $$;
create or replace function test.mphist(p_record uuid, p_action text) returns integer language sql security definer as $$
  select count(*)::integer from public.performance_record_history where record_id = p_record and action = p_action $$;
create or replace function test.mptold(p_who text, p_record uuid) returns integer language sql security definer as $$
  select count(*)::integer from public.notifications where recipient_id = test.id(p_who) and type = 'REPORT_PERFORMANCE_CORRECTION_ASKED' and entity_id = p_record $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   a Team Member reads their own approved records'
select test.login('mp_mem');
select test.check(test.mpmine() = '2026-09-01,2026-10-01', 'only their approved records (not pending, not returned, not another member''s)');
select test.check((test.mpone('2026-10-01') ->> 'score')::numeric = 78.5 and (test.mpone('2026-10-01') ->> 'rating')::int = 4
                  and test.mpone('2026-10-01') ->> 'remarks' = 'Good month.' and test.mpone('2026-10-01') ->> 'reviewedByName' = 'MP Lead'
                  and jsonb_array_length(test.mpone('2026-10-01') -> 'parts') = 1 and test.mpone('2026-10-01') -> 'answer' = 'null'::jsonb,
                  'the score, the rating, the remarks, who reviewed it, the figures; not answered yet');

\echo '   acknowledge, or ask for a correction'
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L)', test.mprec('mp_mem', '2026-10-01'), 'LIKED'), 'acknowledge or correction only', 'VALIDATION_ERROR');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L, %L)', test.mprec('mp_mem', '2026-10-01'), 'CORRECTION_REQUESTED', 'wrong'),
                      'a correction says what (10 characters or more)', 'Say what should be corrected');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L, null, 7)', test.mprec('mp_mem', '2026-10-01'), 'ACKNOWLEDGED'),
                      'an answer to a version that is not the record''s', 'CONFLICT');
select test.check((ai_studio_performance_acknowledge(test.mprec('mp_mem', '2026-10-01'), 'ACKNOWLEDGED', null, 1) ->> 'decision') = 'ACKNOWLEDGED', 'acknowledged');
select test.check((ai_studio_performance_acknowledge(test.mprec('mp_mem', '2026-10-01'), 'acknowledged') ->> 'duplicate')::boolean, 'the same answer again is done once');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L, %L)', test.mprec('mp_mem', '2026-10-01'), 'CORRECTION_REQUESTED', 'The September tasks are counted twice.'),
                      'one answer per version', 'already answered');
select test.check(test.mpone('2026-10-01') -> 'answer' ->> 'decision' = 'ACKNOWLEDGED', 'the answer is shown with the record');
select test.check((ai_studio_performance_acknowledge(test.mprec('mp_mem', '2026-09-01'), 'CORRECTION_REQUESTED', '  Two tasks were reassigned to me late.  ') ->> 'remarks')
                  = 'Two tasks were reassigned to me late.', 'a correction asked for, with the remarks trimmed');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L)', test.mprec('mp_mem', '2026-11-01'), 'ACKNOWLEDGED'), 'not a pending record', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L)', test.mprec('mp_mem', '2026-08-01'), 'ACKNOWLEDGED'), 'not a returned record', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L)', test.mprec('mp_mem2', '2026-10-01'), 'ACKNOWLEDGED'), 'not someone else''s record', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L)', test.mprec('mp_lead', '2026-10-01'), 'ACKNOWLEDGED'), 'not the Team Lead''s record', 'NOT_FOUND');

\echo '   the history, the audit trail, the reviewer told'
reset role;
select test.check(test.mphist(test.mprec('mp_mem', '2026-10-01'), 'ACKNOWLEDGED') = 1 and test.mphist(test.mprec('mp_mem', '2026-09-01'), 'CORRECTION_REQUESTED') = 1,
                  'each answer is one history line of the record');
select test.check((select count(*) = 2 from audit_logs where entity_id in (test.mprec('mp_mem', '2026-10-01'), test.mprec('mp_mem', '2026-09-01'))
                     and action in ('AI_STUDIO_PERFORMANCE_ACKNOWLEDGED', 'AI_STUDIO_PERFORMANCE_CORRECTION_REQUESTED')), 'and one audit entry');
select test.check(test.mptold('mp_lead', test.mprec('mp_mem', '2026-09-01')) = 1 and test.mptold('mp_lead', test.mprec('mp_mem', '2026-10-01')) = 0,
                  'the reviewer is told of the correction asked for (not of an acknowledgement)');
select test.check((select status = 'APPROVED' and score = 70.0 and rating = 3 and version = 1 from performance_records where id = test.mprec('mp_mem', '2026-09-01')),
                  'the record itself is unchanged (the reviewer corrects it with the existing functions)');
select test.login('mp_lead');
select test.check((select count(*) = 1 from jsonb_array_elements(performance_record_history(test.mprec('mp_mem', '2026-09-01'))) h
                    where h ->> 'action' = 'CORRECTION_REQUESTED' and h ->> 'remarks' = 'Two tasks were reassigned to me late.' and h ->> 'by' = 'MP Mem'),
                  'the reviewer reads the request in the record''s history');

\echo '   a record changed afterwards is asked again'
reset role;
update performance_records set version = 2, rating = 4, review_remarks = 'Corrected: the late tasks are left out.' where id = test.mprec('mp_mem', '2026-09-01');
select test.login('mp_mem');
select test.check(test.mpone('2026-09-01') -> 'answer' = 'null'::jsonb and (test.mpone('2026-09-01') ->> 'earlierAnswers')::int = 1
                  and test.mpone('2026-09-01') ->> 'remarks' = 'Corrected: the late tasks are left out.', 'the new version waits for an answer; the earlier one is counted');
select test.check((ai_studio_performance_acknowledge(test.mprec('mp_mem', '2026-09-01'), 'ACKNOWLEDGED', 'Thanks.', 2) ->> 'version')::int = 2, 'and is acknowledged');

\echo '   who may not'
select test.login('mp_lead');
select test.must_fail($$select ai_studio_my_performance()$$, 'not a Team Lead (the decision names the members)', 'FORBIDDEN');
select test.must_fail(format('select ai_studio_performance_acknowledge(%L, %L)', test.mprec('mp_lead', '2026-10-01'), 'ACKNOWLEDGED'), 'a Team Lead does not answer here', 'FORBIDDEN');
select test.login('sa');
select test.must_fail($$select ai_studio_my_performance()$$, 'not the Managing Director', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail($$select ai_studio_my_performance()$$, 'not another department''s member', 'FORBIDDEN');

\echo '   other departments and the tables unchanged'
reset role;
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_performance_answers', 'select')
                  and not has_table_privilege('authenticated', 'public.performance_records', 'insert'), 'the answers are read through the functions only');
select test.check(not has_function_privilege('anon', 'public.ai_studio_performance_acknowledge(uuid, text, text, integer)', 'execute')
                  and has_function_privilege('authenticated', 'public.ai_studio_my_performance()', 'execute'), 'for signed-in people (the function decides)');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
delete from performance_records where subject_id in (select id from profiles where email like 'mp.%@example.com');
delete from auth.users where email like 'mp.%@example.com';
delete from test.users where name like 'mp\_%';
\echo '=== AI STUDIO PHASE 8C MY PERFORMANCE TESTS PASSED ==='

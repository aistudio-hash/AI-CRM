-- =============================================================================
-- The audit viewer no longer depends on table grants, and a change of Meta Verifier / role switches the dashboard (20270417000100).
-- Runs after meta_verifier_test.sql (same database, its Wabastore people: sa, dh_wab, th_wab, tm_a, sup_plain). That test and
-- login_location_test re-apply older migrations, so this one applies 20270417000100 again (twice: safe to run twice).
-- Everything after that runs in a transaction that is rolled back: later tests see the people exactly as they were.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 142. Audit viewer for the Managing Director; Meta Verifier and role changes switch the dashboard'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270417000100_audit_viewer_and_support_positions.sql
\i supabase/migrations/20270417000100_audit_viewer_and_support_positions.sql

begin;
\echo '   the viewer answers exactly what row-level security lets each manager read'
set local role authenticated;
select test.login('sa');
select test.check((select (audit_log_search(null, null, null, null, null, null, 1, 100) ->> 'total')::bigint = (select count(*) from audit_logs)),
  'the Managing Director reads every line');
select test.login('dh_wab');
select test.check((select (audit_log_search(null, null, null, null, null, null, 1, 100) ->> 'total')::bigint = (select count(*) from audit_logs)
                          and (select count(*) from audit_logs) > 0),
  'a Department Head reads the same lines as row-level security shows them');
select test.login('th_wab');
select test.check((select (audit_log_search(null, null, null, null, null, null, 1, 100) ->> 'total')::bigint = (select count(*) from audit_logs)),
  'a Team Lead too');
select test.check((select count(*) = jsonb_array_length(audit_log_actions()) from (select distinct action from audit_logs) t),
  'and the list of event types is the Team Lead''s own');
select test.login('tm_a');
select test.must_fail($$select audit_log_search()$$, 'a Team Member is still refused, with the reason', 'Only managers');
select test.must_fail($$select audit_log_actions()$$, 'also for the event types', 'Only managers');

\echo '   a database whose grants differ (the live failure) still serves the Managing Director'
reset role;
revoke select on public.audit_logs from authenticated;
revoke select on public.audit_log_locations from authenticated;
revoke execute on function private.audit_ip(bigint) from authenticated;
set local role authenticated;
select test.login('sa');
select test.must_fail($$select count(*) from audit_logs$$, 'reading the table directly is now refused (as on the live database)', 'permission denied');
select test.check((select (audit_log_search(null, null, null, null, null, null, 1, 5) ->> 'total')::bigint > 0
                          and jsonb_array_length(audit_log_actions()) > 0),
  'the Managing Director still opens the audit log and its event types');
select test.check((select jsonb_array_length(audit_log_search(null, null, null, null, null, null, 1, 5) -> 'items') = 5), 'in pages');
select test.login('dh_wab');
select test.check((select not exists (select 1 from jsonb_array_elements(audit_log_search(null, null, null, null, null, null, 1, 100) -> 'items') i
                                       where (i ->> 'departmentId')::uuid is distinct from test.dept('wabastore')
                                          or i ->> 'ip' is not null or i -> 'location' <> 'null'::jsonb)),
  'a Department Head still reads only their department, with no address or place');
reset role;
grant select on public.audit_log_locations to authenticated;
grant execute on function private.audit_ip(bigint) to authenticated;

\echo '   Meta Verifier: the person is told, so their open dashboard switches'
set local role authenticated;
select test.login('sa');
select set_meta_verifier(test.id('sup_plain'), true);
reset role;
select test.check((select default_dashboard = 'meta-verifier' from profiles where id = test.id('sup_plain')), 'a Meta Verifier opens the Meta Verifier dashboard');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('sup_plain') and type = 'ROLE_CHANGED'
                    and body like 'You are now a Meta Verifier%'), 'and is told (the app reloads their profile on it)');
set local role authenticated;
select test.login('sa');
select set_meta_verifier(test.id('sup_plain'), true);
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('sup_plain') and type = 'ROLE_CHANGED'
                    and body like 'You are now a Meta Verifier%'), 'setting it again tells nobody twice');

\echo '   a Meta Verifier made Team Lead opens the Team Lead dashboard; made Meta Verifier again, the Meta Verifier one; nothing is lost'
create temp table sp_before on commit drop as
  select (select count(*) from customers where owner_id = test.id('sup_plain')) as customers,
         (select count(*) from audit_logs where entity_id = test.id('sup_plain')) as audit,
         p.team_id, p.manager_id from profiles p where p.id = test.id('sup_plain');
grant select on sp_before to authenticated;
set local role authenticated;
select test.login('sa');
select staff_change_placement(test.id('sup_plain'), 'TEAM_HEAD', null, (select team_id from sp_before));
reset role;
select test.check((select role = 'TEAM_HEAD' and not is_meta_verifier and default_dashboard = 'support-lead' from profiles where id = test.id('sup_plain')),
  'as Team Lead they are no longer a Meta Verifier and open the Support Team Lead dashboard');
set local role authenticated;
select test.login('sa');
select staff_change_placement(test.id('sup_plain'), 'TEAM_MEMBER', null, (select team_id from sp_before), (select manager_id from sp_before));
select set_meta_verifier(test.id('sup_plain'), true);
reset role;
select test.check((select role = 'TEAM_MEMBER' and is_meta_verifier and default_dashboard = 'meta-verifier' and team_id = (select team_id from sp_before)
                     from profiles where id = test.id('sup_plain')), 'made Meta Verifier again, they open the Meta Verifier dashboard in their team');
select test.check((select count(*) from customers where owner_id = test.id('sup_plain')) = (select customers from sp_before)
                  and (select count(*) from audit_logs where entity_id = test.id('sup_plain')) > (select audit from sp_before),
  'their customers stay with them and every change is added to the audit log');
rollback;
select set_config('request.jwt.claims', '', false);

\echo '=== AUDIT VIEWER AND SUPPORT POSITION TESTS PASSED ==='

-- The Business Associate's Daily Demo Report (20270611000100): what is stored when the daily report is submitted, that it stays as sent, that notes
-- which were missing arrive later, one report per day, the figures, and who may read it. Uses the people of employee_performance_test.sql.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Daily Demo Report'
reset role;
-- earlier tests of the suite re-run older migrations: the current daily report functions again
\i supabase/migrations/20270416000100_daily_reports_repair.sql
\i supabase/migrations/20270611000100_ba_daily_demo_reports.sql
\i supabase/migrations/20270611000100_ba_daily_demo_reports.sql

create or replace function pg_temp.clean() returns void language plpgsql as $$ begin
  set session_replication_role = replica;
  delete from public.ba_demo_reports where report_id in (select id from public.work_reports where title like 'BDR %');
  delete from public.work_report_events where report_id in (select id from public.work_reports where title like 'BDR %');
  delete from public.work_reports where title like 'BDR %';
  delete from public.demo_meeting_notes where demo_id in (select id from public.ba_demos where title like 'BDR %');
  delete from public.ba_quotations where quotation_no = 'BDR-Q1';
  delete from public.ba_demos where title like 'BDR %';
  delete from public.ba_contacts where lead_id in (select id from public.customers where name = 'BDR Client');
  delete from public.customers where name = 'BDR Client';
  set session_replication_role = origin;
end $$;
select pg_temp.clean();
-- 45 days ago, so that no other test's rows are in the figures
create temp table k as select (now() at time zone 'Asia/Kolkata')::date - 45 as d, null::uuid as r;
grant select, update on k to authenticated;
set session_replication_role = replica;
insert into public.customers (owner_id, team_id, department_id, name, company, phone, lifecycle_stage) values (test.id('pf_ba'), test.team('mpillar', 'Sales'), test.dept('mpillar'), 'BDR Client', 'BDR Jewellers', '9899200009', 'LEAD');
insert into public.ba_contacts (lead_id, department_id, team_id, assigned_to, assigned_at) select id, test.dept('mpillar'), test.team('mpillar', 'Sales'), test.id('pf_ba'), now() - interval '70 days' from public.customers where name = 'BDR Client';
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, no_show, created_by)
select c.id, v.t, (k.d + v.h) at time zone 'Asia/Kolkata', (k.d + v.h + interval '30 minutes') at time zone 'Asia/Kolkata', 'ONLINE', test.id('pf_ba'), v.st, v.ns, test.id('pf_ba')
  from k, (values ('BDR one', interval '10 hours', 'COMPLETED', null), ('BDR two', interval '12 hours', 'COMPLETED', null), ('BDR gone', interval '14 hours', 'CANCELLED', 'CLIENT'),
                  ('BDR other day', interval '34 hours', 'COMPLETED', null)) v(t, h, st, ns), public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'BDR Client';
insert into public.demo_meeting_notes (demo_id, sync_status, original_text, extracted, duration_seconds, actual_start, actual_end)
select id, 'SYNCED', 'ORIGINAL', '{"summary":"They want loyalty offers.","discussion":"Prices.","requirements":"WhatsApp messages.","actionItems":"Send a quotation."}', 1740, starts_at, ends_at from public.ba_demos where title = 'BDR one';
insert into public.demo_meeting_notes (demo_id, sync_status) select id, 'AWAITING_NOTES' from public.ba_demos where title = 'BDR two';
insert into public.ba_quotations (quotation_no, contact_id, customer_id, status, items, total, owner_id, created_by, sent_by, sent_at)
select 'BDR-Q1', c.id, c.lead_id, 'SENT', '[]'::jsonb, 25000, test.id('pf_ba'), test.id('pf_ba'), test.id('pf_ba'), (k.d + interval '15 hours') at time zone 'Asia/Kolkata' from k, public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'BDR Client';
set session_replication_role = origin;

\echo '   before it is sent'
set role authenticated;
select test.login('pf_ba');
create temp table live as select public.ba_demo_report(d, d) as v from k;
select test.check((select jsonb_array_length(v -> 'demos') = 3 and (v ->> 'canSend')::boolean and not (v ->> 'asSent')::boolean and v ->> 'reportId' is null from live), 'every demo of that day, and only of that day');
select test.check((select s ->> 'demosScheduled' = '3' and s ->> 'demosConducted' = '2' and s ->> 'demosMissed' = '1' and s ->> 'durationSeconds' = '1740' and s ->> 'proposalsSent' = '1' and (s ->> 'amountProposed')::numeric = 25000 and s ->> 'amountReceived' = '0'
  from (select v -> 'summary' as s from live) x), 'the figures: scheduled, conducted, missed, duration, proposals and amounts');
select test.check((select v -> 'demos' -> 0 ->> 'discussion' = 'Prices.' and not v -> 'demos' -> 0 ? 'documentUrl' and v -> 'demos' -> 1 ->> 'syncStatus' = 'AWAITING_NOTES' and v -> 'demos' -> 2 ->> 'noShow' = 'CLIENT' from live), 'the complete notes beside each demo; a missing one is awaited');
select test.check((select jsonb_array_length(public.ba_demo_report(d, d + 1) -> 'demos') = 4 and not (public.ba_demo_report(d, d + 1) ->> 'canSend')::boolean from k), 'a period shows all its demos and cannot be sent');
select test.must_fail($$select public.ba_demo_report(current_date, current_date - 1)$$, 'an end before the start is refused', 'end date');
select test.must_fail($$select public.ba_demo_report(current_date - 200, current_date)$$, 'a period over 93 days is refused', '93 days');

\echo '   sent'
select public.demo_notes_save((live.v -> 'demos' -> 0 ->> 'demoId')::uuid, '{"summary":"Corrected before sending."}') is not null as saved from live \gset
update k set r = (public.work_report_save(null, 'BDR report', d, 'DAILY', d, d, '{"workCompleted":"Daily demo report with two demos conducted and one missed on this day."}') ->> 'id')::uuid;
select test.must_fail($$select public.ba_demo_report_get((select r from k))$$, 'a draft is not a submitted report', 'NOT_FOUND');
select public.work_report_submit(r) is not null as sent from k \gset
create temp table sent as select public.ba_demo_report(d, d) as v from k;
select test.check((select (v ->> 'asSent')::boolean and not (v ->> 'canSend')::boolean and v ->> 'submittedAt' is not null and v -> 'demos' -> 0 ->> 'summary' = 'Corrected before sending.' from sent), 'the report holds the notes as corrected, and says it was sent');
select test.must_fail($$select public.work_report_submit((select r from k))$$, 'it cannot be sent twice', 'already submitted');
select test.must_fail($$select public.work_report_save(null, 'BDR second', d, 'DAILY', d, d, '{}') from k$$, 'nor a second one for the same day', 'already submitted');

\echo '   afterwards'
select public.demo_notes_save((v -> 'demos' -> 0 ->> 'demoId')::uuid, '{"summary":"Changed after sending."}') is not null as saved from sent \gset
reset role;
update public.demo_meeting_notes set sync_status = 'SYNCED', original_text = 'LATE', extracted = '{"summary":"The late notes."}', duration_seconds = 600 where demo_id = (select id from public.ba_demos where title = 'BDR two');
set session_replication_role = replica;
update public.ba_demos set status = 'CANCELLED' where title = 'BDR one';
set session_replication_role = origin;
set role authenticated;
select test.login('pf_dh');
create temp table seen as select public.ba_demo_report_get(r) as v from k;
select test.check((select v -> 'demos' -> 0 ->> 'summary' = 'Corrected before sending.' and v -> 'demos' -> 0 ->> 'demoStatus' = 'COMPLETED' and not v -> 'demos' -> 0 ? 'notesAddedLater' from seen), 'the Department Head reads it as it was sent, whatever changed since');
select test.check((select v -> 'demos' -> 1 ->> 'summary' = 'The late notes.' and (v -> 'demos' -> 1 ->> 'notesAddedLater')::boolean and v -> 'summary' ->> 'durationSeconds' = '2340' and v -> 'summary' ->> 'demosConducted' = '2' from seen), 'the notes that were missing are there now, with their duration');

\echo '   who may read'
select test.login('pf_tl');
select test.check(public.ba_demo_report_get(r) -> 'demos' -> 0 ->> 'summary' = 'Corrected before sending.', 'the Team Lead reads it') from k;
select test.login('hr_head');
select test.check(public.ba_demo_report_get(r) -> 'demos' -> 0 ->> 'discussion' is not distinct from 'Prices.', 'HR reads it with the notes, without waiting for a weekly report') from k;
select test.check((public.perf_demo_reports(d, d, null, test.id('pf_ba')) ->> 'total')::int = 1 and public.perf_demo_reports(d, d) -> 'items' @> jsonb_build_array(jsonb_build_object('reportId', r)), 'and finds it in Employee Performance') from k;
select test.login('dh_wab');
select test.must_fail($$select public.ba_demo_report_get((select r from k))$$, 'another department''s head does not', 'NOT_FOUND');
select test.check((public.perf_demo_reports(d, d, null, test.id('pf_ba')) ->> 'total')::int = 0, 'nor finds it') from k;
select test.login('pf_tc');
select test.must_fail($$select public.ba_demo_report_get((select r from k))$$, 'a Telecaller does not', 'NOT_FOUND');
select test.must_fail($$select public.ba_demo_report()$$, 'and has no such report', 'Business Associates');
select test.check((public.perf_demo_reports(d, d) ->> 'total')::int = 0, 'nor a list of them') from k;
select test.login('client_a');
select test.must_fail($$select public.ba_demo_report_get((select r from k))$$, 'a client never does', 'NOT_FOUND');
select test.must_fail($$select * from public.ba_demo_reports$$, 'nobody reads the table itself', 'permission denied');
set role anon;
select test.must_fail($$select public.ba_demo_report()$$, 'signed out: refused', 'permission denied');

\echo '   sent back'
reset role;
set session_replication_role = replica;
update public.ba_demos set status = 'COMPLETED' where title = 'BDR one';
update public.work_reports set status = 'REVISION_REQUIRED', review_comment = 'Add the price.' where id = (select r from k);
set session_replication_role = origin;
set role authenticated;
select test.login('pf_ba');
select test.check((x ->> 'canSend')::boolean and x ->> 'reviewComment' = 'Add the price.' and x -> 'demos' -> 0 ->> 'summary' = 'Changed after sending.', 'a report sent back can be corrected') from (select public.ba_demo_report(d, d) as x from k) q;
select public.work_report_submit(r) is not null as sent from k \gset
select test.check(public.ba_demo_report(d, d) -> 'demos' -> 0 ->> 'summary' = 'Changed after sending.', 'and sending it again stores the corrected notes') from k;
reset role;
select test.check((select count(*) = 1 from public.ba_demo_reports where report_id = (select r from k)), 'still one stored report');
delete from public.notifications where entity_id = (select r from k);
select pg_temp.clean();
\echo '=== DAILY DEMO REPORT TESTS PASSED ==='

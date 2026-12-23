-- Business Associate demo reports without submission (20270612000100), only of demos that took place (20270613000100): always live, corrections and late notes included, a meeting Google saw counts without a
-- recorded outcome, duplicates once, India days, the two totals, the filters and paging, and who may read them. Uses the people of employee_performance_test.sql.
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Business Associate demo reports (automatic)'
reset role;
-- earlier tests of the suite re-run older migrations: the current functions again
\i supabase/migrations/20270416000100_daily_reports_repair.sql
\i supabase/migrations/20270611000100_ba_daily_demo_reports.sql
\i supabase/migrations/20270612000100_ba_demo_reports_automatic.sql
\i supabase/migrations/20270612000100_ba_demo_reports_automatic.sql
\i supabase/migrations/20270613000100_ba_demo_reports_conducted_only.sql
\i supabase/migrations/20270613000100_ba_demo_reports_conducted_only.sql

create or replace function pg_temp.clean() returns void language plpgsql as $$ begin
  set session_replication_role = replica;
  delete from public.ba_demo_reports where report_id in (select id from public.work_reports where title like 'BAR %');
  delete from public.work_report_events where report_id in (select id from public.work_reports where title like 'BAR %');
  delete from public.work_reports where title like 'BAR %';
  delete from public.demo_meeting_notes where demo_id in (select id from public.ba_demos where title like 'BAR %');
  delete from public.ba_quotations where quotation_no = 'BAR-Q1';
  delete from public.ba_contact_events where contact_id in (select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name like 'BAR %');
  delete from public.ba_demos where title like 'BAR %';
  delete from public.ba_contacts where lead_id in (select id from public.customers where name like 'BAR %');
  delete from public.customers where name like 'BAR %';
  set session_replication_role = origin;
end $$;
select pg_temp.clean();
-- 50 days ago, so that no other test's rows are in the figures
create temp table k as select (now() at time zone 'Asia/Kolkata')::date - 50 as d;
grant select on k to authenticated;
set session_replication_role = replica;
insert into public.customers (owner_id, team_id, department_id, name, company, phone, lifecycle_stage)
select test.id('pf_ba'), test.team('mpillar', 'Sales'), test.dept('mpillar'), v.n, v.c, v.p, 'LEAD' from (values ('BAR Mayuri', 'BAR Jewellers', '9899200011'), ('BAR Bella', 'BAR Cafe', '9899200012'), ('BAR Late', 'BAR Midnight', '9899200013')) v(n, c, p);
insert into public.ba_contacts (lead_id, department_id, team_id, assigned_to, assigned_at) select l.id, test.dept('mpillar'), test.team('mpillar', 'Sales'), test.id('pf_ba'), (k.d + interval '9 hours') at time zone 'Asia/Kolkata' from public.customers l, k where l.name like 'BAR %';
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, status, no_show, started_at, ended_at, created_by)
select c.id, v.t, (k.d + v.h) at time zone 'Asia/Kolkata', (k.d + v.h + interval '30 minutes') at time zone 'Asia/Kolkata', 'ONLINE', test.id('pf_ba'), v.st, v.ns,
       case when v.t = 'BAR tapped' then (k.d + v.h) at time zone 'Asia/Kolkata' end, case when v.t = 'BAR tapped' then (k.d + v.h + interval '10 minutes') at time zone 'Asia/Kolkata' end, test.id('pf_ba')
  from k, (values ('BAR Mayuri', 'BAR synced', interval '17 hours', 'COMPLETED', null),
                  -- never tapped Start: the CRM marked "BA did not start", but Google saw the meeting
                  ('BAR Bella', 'BAR held', interval '18 hours', 'SCHEDULED', 'BA'),
                  -- the same client twice at the same moment
                  ('BAR Bella', 'BAR twice', interval '18 hours', 'SCHEDULED', null),
                  -- cancelled, because the client was booked again on that day
                  ('BAR Mayuri', 'BAR moved', interval '11 hours', 'CANCELLED', null),
                  -- the client did not come
                  ('BAR Late', 'BAR nobody', interval '12 hours', 'CANCELLED', 'CLIENT'),
                  -- Start and End tapped in Appointo, no Google record
                  ('BAR Late', 'BAR tapped', interval '13 hours', 'COMPLETED', null),
                  -- 00:30 in India on the next day is still the evening of this day in UTC
                  ('BAR Late', 'BAR next day', interval '24 hours 30 minutes', 'COMPLETED', null)) v(l, t, h, st, ns)
  join public.customers l on l.name = v.l join public.ba_contacts c on c.lead_id = l.id;
insert into public.demo_meeting_notes (demo_id, sync_status, original_text, extracted, duration_seconds, actual_start, actual_end, document_url)
select id, 'SYNCED', 'ORIGINAL', '{"summary":"They want loyalty offers.","discussion":"Prices.","requirements":"WhatsApp messages.","actionItems":"Send a quotation."}', 1740, starts_at + interval '34 minutes', ends_at + interval '33 minutes', 'https://docs.google.com/document/d/bar/edit' from public.ba_demos where title = 'BAR synced';
insert into public.demo_meeting_notes (demo_id, sync_status, duration_seconds, actual_start, actual_end) select id, 'AWAITING_NOTES', 300, starts_at, starts_at + interval '5 minutes' from public.ba_demos where title = 'BAR held';
insert into public.ba_quotations (quotation_no, contact_id, customer_id, status, items, total, owner_id, created_by, sent_by, sent_at)
select 'BAR-Q1', c.id, c.lead_id, 'SENT', '[]'::jsonb, 25000, test.id('pf_ba'), test.id('pf_ba'), test.id('pf_ba'), (k.d + interval '19 hours') at time zone 'Asia/Kolkata' from k, public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = 'BAR Mayuri';
set session_replication_role = origin;

\echo '   the Business Associate''s own report'
set role authenticated;
select test.login('pf_ba');
create temp table own as select public.ba_demo_report(d, d) as v from k;
grant select on own to authenticated;
select test.check((select jsonb_array_length(v -> 'demos') = 3 and (select string_agg(x ->> 'businessName', ',' order by n) from jsonb_array_elements(v -> 'demos') with ordinality z(x, n)) = 'BAR Midnight,BAR Jewellers,BAR Cafe' from own),
  'only the demos that took place, in their order: not the client who did not come, the cancelled booking or the second booking; the 00:30 demo is on its own Indian day');
select test.check((select s ->> 'demosConducted' = '3' and s ->> 'demosMissed' = '0' and s ->> 'durationSeconds' = '2640' from (select v -> 'summary' as s from own) q),
  'a meeting Google saw is conducted without a recorded outcome; the duration is Google''s, else Start to End');
select test.check((select not (v -> 'summary') ?| array['connectedCalls', 'leads', 'amountProposed'] and (private_perf ->> 'amountProposed')::numeric = 25000 from own, lateral (select e -> 'metrics' as private_perf from k, jsonb_array_elements(public.perf_report(d, d, null, 'BUSINESS_ASSOCIATE', test.id('pf_ba')) -> 'sections') s, jsonb_array_elements(s -> 'employees') e) q), 'only the two totals; Employee Performance still has the others');
reset role;
select test.check((select count(*) = 7 and count(*) filter (where status = 'CANCELLED') = 2 and count(*) filter (where no_show is not null) = 2 from public.ba_demos where title like 'BAR %'), 'every missed and cancelled demo is still in Appointo, unchanged');
set role authenticated;
select test.login('pf_ba');
select test.check((select x ->> 'documentUrl' like 'https://docs.google.com/%' and x ->> 'day' = (select d::text from k) and (x ->> 'heldAt')::timestamptz = (select (d + interval '17 hours 34 minutes') at time zone 'Asia/Kolkata' from k) from own, jsonb_array_elements(v -> 'demos') x where x ->> 'businessName' = 'BAR Jewellers'), 'the real start time, the Indian day and the link to the original document');
select test.check((select x ->> 'demoStatus' = 'SCHEDULED' and (x ->> 'conducted')::boolean and x ->> 'syncStatus' = 'AWAITING_NOTES' from own, jsonb_array_elements(v -> 'demos') x where x ->> 'businessName' = 'BAR Cafe'), 'the demo''s own status is untouched (completing it pays incentives)');
select test.check((select not (v ->> 'canSend')::boolean and v ->> 'submittedAt' is null and v ->> 'google' is not null from own), 'nothing to send');
select test.must_fail($$select public.ba_demo_report(current_date, current_date - 1)$$, 'an end before the start is refused', 'end date');
select test.must_fail($$select public.ba_demo_report(current_date - 200, current_date)$$, 'a period over 93 days is refused', '93 days');

\echo '   HR sees it without any submission, and as it is now'
reset role;
select test.check(not exists (select 1 from public.work_reports r, k where r.author_id = test.id('pf_ba') and r.report_date = k.d), 'no daily report was submitted');
set role authenticated;
select test.login('hr_head');
create temp table hr as select public.ba_demo_reports(d, d, null, test.id('pf_ba')) as v from k;
select test.check((select v ->> 'total' = '3' and v -> 'totals' ->> 'demosConducted' = '3' and v -> 'associates' -> 0 ->> 'name' = 'PF Associate' and v -> 'associates' -> 0 ->> 'teamId' is not null and v -> 'associates' -> 0 -> 'summary' ->> 'durationSeconds' = v -> 'totals' ->> 'durationSeconds' from hr), 'the same demos and totals for HR');
select test.check((select x ->> 'summary' = 'They want loyalty offers.' and not x ? 'documentUrl' from hr, jsonb_array_elements(v -> 'items') x where x ->> 'businessName' = 'BAR Jewellers'), 'with the notes; the Google link stays with the Business Associate');
select test.login('pf_ba');
select public.demo_notes_save((x ->> 'demoId')::uuid, '{"summary":"Corrected by me."}') is not null as saved from own, jsonb_array_elements(v -> 'demos') x where x ->> 'businessName' = 'BAR Jewellers' \gset
reset role;
update public.demo_meeting_notes set sync_status = 'SYNCED', original_text = 'LATE', extracted = '{"summary":"The late notes."}', duration_seconds = 600 where demo_id = (select id from public.ba_demos where title = 'BAR held');
set role authenticated;
select test.login('hr_head');
select test.check((select bool_or(x ->> 'summary' = 'Corrected by me.') and bool_or(x ->> 'summary' = 'The late notes.') from k, jsonb_array_elements(public.ba_demo_reports(d, d, null, test.id('pf_ba')) -> 'items') x), 'a correction and notes that arrive later are there at once');

\echo '   filters and paging'
select test.check((select v ->> 'total' = '1' and (v ->> 'clientOnly')::boolean and v -> 'items' -> 0 ->> 'businessName' = 'BAR Cafe' and not v -> 'totals' ? 'leads' and v -> 'totals' ->> 'demosConducted' = '1' and jsonb_array_length(v -> 'associates') = 1 from (select public.ba_demo_reports(d, d, null, null, 'bar caf') as v from k) q), 'by client or company: that client''s demos, and no figures that are not the client''s');
select test.check((select public.ba_demo_reports(d, d, null, null, '100%') ->> 'total' = '0' from k), 'a % in the search is only a character');
select test.check((select public.ba_demo_reports(d, d, test.dept('mpillar'), null) ->> 'total' = '3' and public.ba_demo_reports(d, d, test.dept('wabastore'), test.id('pf_ba')) ->> 'total' = '0' from k), 'by department');
select test.check((select a -> 'items' -> 0 ->> 'demoId' <> b -> 'items' -> 0 ->> 'demoId' and jsonb_array_length(b -> 'items') = 1 and b ->> 'total' = '4' and a -> 'items' -> 0 ->> 'day' = (d + 1)::text
  from (select d, public.ba_demo_reports(d, d + 1, null, test.id('pf_ba'), null, 1, 0) as a, public.ba_demo_reports(d, d + 1, null, test.id('pf_ba'), null, 1, 1) as b from k) q), 'pages hold different demos, the latest day first');
select test.must_fail($$select public.ba_demo_reports(current_date, current_date - 1)$$, 'HR: an end before the start is refused', 'end date');
select test.must_fail($$select public.ba_demo_reports(current_date - 200, current_date)$$, 'HR: a period over 93 days is refused', '93 days');

select test.check((select v ->> 'total' = '0' and jsonb_array_length(v -> 'associates') = 0 from (select public.ba_demo_reports(d, d, null, null, 'BAR Nobody') as v from k) q), 'a client nobody met is not found');

\echo '   who may read'
select test.login('pf_tl');
select test.check((select public.ba_demo_reports(d, d, null, test.id('pf_ba')) ->> 'total' = '3' from k), 'the Team Lead of this Business Associate');
select test.login('pf_ba');
select test.check((select v ->> 'total' = '3' and jsonb_array_length(v -> 'associates') = 1 from (select public.ba_demo_reports(d, d) as v from k) q), 'a Business Associate only themselves');
select test.login('dh_wab');
select test.check((select v ->> 'total' = '0' and jsonb_array_length(v -> 'associates') = 0 from (select public.ba_demo_reports(d, d, null, test.id('pf_ba')) as v from k) q), 'another department''s head: nothing');
select test.login('pf_tc');
select test.check((select v ->> 'total' = '0' and jsonb_array_length(v -> 'associates') = 0 from (select public.ba_demo_reports(d, d) as v from k) q), 'a Telecaller: nothing');
select test.must_fail($$select public.ba_demo_report()$$, 'and has no report of their own', 'Business Associates');
select test.login('client_a');
select test.must_fail($$select public.ba_demo_reports(current_date, current_date)$$, 'a client is refused', 'FORBIDDEN');
set role anon;
select test.must_fail($$select public.ba_demo_reports(current_date, current_date)$$, 'signed out: refused', 'permission denied');
reset role;
select pg_temp.clean();
\echo '=== BUSINESS ASSOCIATE DEMO REPORTS TESTS PASSED ==='

-- =============================================================================
-- The work report, the follow-up and Google Sheets reports, the follow-up reminders (migration 20270713000100, docs/SALES_PIPELINE_REPORTS.md, docs/LEAD_FOLLOW_UPS.md).
-- Synthetic departments only: sar-a: Sales One (tl Team Lead; m1, m2 members), Support (sup), Sales Department Head dh; sar-b: Sales (n1), Head dhb. Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 166. Work report, follow-up completion, Google Sheets imports, follow-up reminders'
reset role;
-- an earlier test may have put an older report back
\i supabase/migrations/20270713000100_activity_report_follow_up_reminders.sql
\i supabase/migrations/20270713000100_activity_report_follow_up_reminders.sql
-- the latest report function: the one above belongs to the score as it was before the contact history counted in it (from 1 January 2027)
\i supabase/migrations/20270715000100_score_contact_history_follow_ups.sql
delete from customers where department_id in (select id from departments where slug like 'sar-%');
delete from lead_upload_batches where department_id in (select id from departments where slug like 'sar-%');
delete from auth.users where email like 'sar.%@example.com';
delete from test.users where name like 'sar\_%';
delete from teams where department_id in (select id from departments where slug like 'sar-%');
delete from departments where slug like 'sar-%';
insert into departments (slug, name) values ('sar-a', 'SAR Alpha'), ('sar-b', 'SAR Beta');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('sar-a', 'Sales One', 'SALES'), ('sar-a', 'Support', 'SUPPORT'), ('sar-b', 'Sales', 'SALES')) t(s, n, dv) on t.s = d.slug;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.sarman(p_name text, p_role text, p_dept text, p_team text default null) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sar.' || substr(p_name, 5) || '@example.com', jsonb_build_object('full_name', 'SAR ' || substr(p_name, 5)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end, 'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', case when p_team is null then 'SALES' end))) $$;
select test.service(); select test.sarman('sar_dh', 'DEPARTMENT_HEAD', 'sar-a');
select test.service(); select test.sarman('sar_dhb', 'DEPARTMENT_HEAD', 'sar-b');
select test.service(); select test.sarman('sar_tl', 'TEAM_HEAD', 'sar-a', 'Sales One');
select test.service(); select test.sarman('sar_m1', 'TEAM_MEMBER', 'sar-a', 'Sales One');
select test.service(); select test.sarman('sar_m2', 'TEAM_MEMBER', 'sar-a', 'Sales One');
select test.service(); select test.sarman('sar_sup', 'TEAM_MEMBER', 'sar-a', 'Support');
select test.service(); select test.sarman('sar_n1', 'TEAM_MEMBER', 'sar-b', 'Sales');
reset role;
select set_config('request.jwt.claims', '', false);

create or replace function test.sar(p_name text) returns uuid language sql stable security definer as $$ select id from public.customers where name = 'SAR ' || p_name $$;
create or replace function test.sarlead(p_name text) returns uuid language sql as $$
  select public.create_lead(jsonb_build_object('name', 'SAR ' || p_name, 'company', 'SAR Co ' || p_name, 'phone', '97653' || lpad((abs(hashtext('sar' || p_name)) % 100000)::text, 5, '0'),
    'leadSource', 'Referral'), array[(select code from public.crm_services where is_active order by code limit 1)]) $$;
create or replace function test.sarrep(p_report text, p_more jsonb default '{}') returns jsonb language sql as $$ select public.sales_pipeline_report(p_report, p_more) $$;
create or replace function test.sarrow(p_rep jsonb, p_who text) returns jsonb language sql as $$ select r from jsonb_array_elements(p_rep -> 'rows') r where r ->> 'name' = 'SAR ' || p_who $$;
create or replace function test.sarnames(p_rep jsonb) returns text language sql as $$ select coalesce(string_agg(r ->> 'name', ', ' order by r ->> 'name'), 'nobody') from jsonb_array_elements(p_rep -> 'rows') r $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   1. work done: leads from the own Google Sheet, contacts, calls, a pitch, a lost lead'
set role authenticated; select test.login('sar_m1');
select personal_sheet_connection_create(encode(sha256(convert_to('sar:m1', 'UTF8')), 'hex'), 'sarm');
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"uploaded":0,"assigned":0,"contacted":0,"calls":0,"pitched":0,"demosScheduled":0,"demosCompleted":0,"quotations":0,"won":0,"lost":0,"conversionPct":null,"revenue":0}',
  'nothing done yet: zeros, and no conversion rate');
reset role; set role service_role; select test.service();
select personal_sheet_apply(encode(sha256(convert_to('sar:m1', 'UTF8')), 'hex'), md5('sar1')::uuid, 'Leads', (select jsonb_agg(jsonb_build_object('row', 1 + n, 'importKey', 'sarkey00000' || n, 'name', 'SAR S' || n,
  'company', 'SAR Co S' || n, 'phone', '976540110' || n, 'email', null, 'city', 'Surat', 'leadSource', 'Referral', 'notes', null, 'services', '[]'::jsonb, 'assignee', '', 'department', '', 'teamLead', '',
  'problem', null, 'raw', '{}'::jsonb)) from generate_series(1, 3) n), true, false);
reset role; set role authenticated; select test.login('sar_m1');
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"uploaded":3,"assigned":3,"contacted":0}', 'three leads uploaded from the Google Sheet: uploaded and assigned');
select public.lead_interaction_add(test.sar('S1'), '{"channel":"CALL","outcome":"NO_ANSWER","summary":"Rang twice"}');
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"contacted":0,"calls":0}', 'a call nobody answered is not a contact and not a completed call');
select public.lead_interaction_add(test.sar('S1'), '{"channel":"CALL","outcome":"CONNECTED","summary":"Asked for the price"}');
select public.lead_interaction_add(test.sar('S1'), '{"channel":"CALL","outcome":"CONNECTED","summary":"Called again"}');
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"contacted":1,"calls":2}', 'two completed calls with one lead: one lead contacted, two calls');
select public.lead_pitch_add(test.sar('S1'), jsonb_build_object('serviceCode', (select code from public.crm_services where is_active order by code limit 1), 'customerResponse', 'Likes the idea a lot'));
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"contacted":1,"pitched":1}', 'a pitch to the same lead does not count the lead a second time');
select public.lead_interaction_add(test.sar('S2'), '{"channel":"WHATSAPP","outcome":"REPLIED","summary":"Wants a brochure"}');
select public.lead_stage_set(test.sar('S2'), 'LOST', 'NOT_NOW', 'Next year');
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"contacted":2,"calls":2,"lost":1,"won":0}' and (test.sarrow(test.sarrep('ACTIVITY'), 'm1') ->> 'conversionPct')::numeric = 0, 'a WhatsApp reply is a contact but no call; the lost lead counts');
select test.login('sar_m2');
select test.sarlead('Two');
select public.lead_interaction_add(test.sar('Two'), '{"channel":"CALL","outcome":"CONNECTED","summary":"Talked"}');

reset role;
-- a Sales Executive books a demo for a colleague to give: work of both, one demo in the totals
insert into public.ba_contacts (lead_id, department_id, assigned_to) select c.id, c.department_id, test.id('sar_tl') from public.customers c where c.id = test.sar('S3');
insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, assigned_to, created_by, booked_by, booked_via)
  select b.id, 'SAR demo', now() + interval '40 days', now() + interval '40 days 1 hour', 'ONLINE', test.id('sar_tl'), test.id('sar_m1'), test.id('sar_m1'), 'PIPELINE' from public.ba_contacts b where b.lead_id = test.sar('S3');
set role authenticated; select test.login('sar_dh');
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"demosScheduled":1,"demosCompleted":0}' and test.sarrow(test.sarrep('ACTIVITY'), 'tl') @> '{"demosScheduled":1,"demosCompleted":0}'
  and test.sarrep('ACTIVITY') -> 'totals' @> '{"demosScheduled":1,"demosCompleted":0}', 'a demo booked now for later counts for who booked and who gives it, and once in the totals');
reset role;
update public.ba_demos set starts_at = now() - interval '2 seconds', ends_at = now() - interval '1 second', status = 'COMPLETED', authorised_person_attended = true where title = 'SAR demo';
set role authenticated;
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"demosScheduled":1,"demosCompleted":1}' and test.sarrep('ACTIVITY') -> 'totals' @> '{"demosScheduled":1,"demosCompleted":1}', 'given: completed for both, once in the totals');
reset role;
update public.ba_demos set status = 'CANCELLED' where title = 'SAR demo';
set role authenticated;
select test.check(test.sarrow(test.sarrep('ACTIVITY'), 'm1') @> '{"demosScheduled":0,"demosCompleted":0}', 'a cancelled demo counts for nobody');
select test.login('sar_m2');

\echo '   2. who sees whose work'
select test.check(test.sarnames(test.sarrep('ACTIVITY')) = 'SAR m2', 'an employee sees the own row only');
select test.check(test.sarnames(test.sarrep('ACTIVITY', jsonb_build_object('ownerId', test.id('sar_m1')))) = 'nobody', 'and asking for a colleague shows nobody');
select test.login('sar_tl');
select test.check(test.sarnames(test.sarrep('ACTIVITY')) = 'SAR m1, SAR m2, SAR tl', 'a Team Lead: the team and the own work');
select test.login('sar_dh');
select test.check(test.sarnames(test.sarrep('ACTIVITY')) = 'SAR m1, SAR m2, SAR tl', 'the Department Head: the Sales people of the department, not Support');
select test.check(test.sarrep('ACTIVITY') -> 'totals' @> '{"uploaded":3,"contacted":3,"calls":3,"lost":1,"won":0,"revenue":0}', 'the totals add the people up');
select test.check(test.sarnames(test.sarrep('ACTIVITY', jsonb_build_object('departmentId', test.dept('sar-b')))) = 'nobody', 'another department''s work stays closed, whatever department is asked for');
select test.login('sar_dhb');
select test.check(test.sarnames(test.sarrep('ACTIVITY')) = 'SAR n1', 'the other department''s head sees the other department');
select test.login('sar_sup');
select test.check(test.sarnames(test.sarrep('ACTIVITY')) = 'nobody', 'Support has no row in the Sales work report');
select test.login('sa');
select test.check(test.sarnames(test.sarrep('ACTIVITY', jsonb_build_object('departmentId', test.dept('sar-a')))) = 'SAR m1, SAR m2, SAR tl', 'the Managing Director, for one department');
reset role; select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select public.sales_pipeline_report('ACTIVITY')$$, 'signed out: refused', 'permission denied');
reset role; set role authenticated; select test.login('sar_dh');
select test.must_fail($$select private.sales_activity_report('{}')$$, 'the part behind the report cannot be called directly', 'permission denied');

\echo '   3. the period'
select test.check(test.sarrep('ACTIVITY') ->> 'from' = to_char(date_trunc('month', now() at time zone 'Asia/Kolkata'), 'YYYY-MM-DD') and test.sarrep('ACTIVITY') ->> 'to' = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'),
  'no dates: this month so far');
select test.check(test.sarrow(test.sarrep('ACTIVITY', '{"createdFrom":"2026-01-01","createdTo":"2026-01-31"}'), 'm1') @> '{"uploaded":0,"assigned":0,"contacted":0,"lost":0}', 'an earlier month has none of today''s work');
select test.check(test.sarrep('ACTIVITY', '{"createdTo":"2099-01-01"}') ->> 'to' = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), 'a last day in the future is today');
select test.must_fail($$select test.sarrep('ACTIVITY', '{"createdFrom":"2026-02-01","createdTo":"2026-01-01"}')$$, 'the first day after the last day is refused', 'VALIDATION_ERROR');
select test.must_fail($$select test.sarrep('ACTIVITY', '{"createdFrom":"2020-01-01"}')$$, 'more than a year is refused', 'at most one year');

\echo '   4. Sheets imports: an employee''s own Google Sheet'
select test.check(test.sarrep('IMPORTS') -> 'totals' @> '{"imports":1,"rows":3,"created":3}' and test.sarrep('IMPORTS') -> 'rows' -> 0 @> '{"integration":"SAR m1 (own Google Sheet)","department":"SAR Alpha","created":3}',
  'the Department Head sees the upload, with whose sheet it was');
select test.login('sar_dhb');
select test.check((test.sarrep('IMPORTS') -> 'totals' ->> 'imports')::integer = 0, 'the other department does not');
select test.login('sar_m1');
select test.check((test.sarrep('IMPORTS') ->> 'restricted')::boolean, 'and an employee has no import history, as before');
reset role;
insert into lead_upload_batches (uploaded_by, department_id, client_request_id, file_name, file_type, content_hash, total_rows, status, created_count) values
  (test.id('sar_m1'), test.dept('sar-a'), md5('sarfile')::uuid, 'SAR file.xlsx', 'XLSX', md5('sarfile'), 5, 'COMPLETED', 4);
set role authenticated; select test.login('sar_dh');
select test.check((test.sarrep('IMPORTS') -> 'totals' ->> 'imports')::integer = 1 and (test.sarrow(test.sarrep('ACTIVITY'), 'm1') ->> 'uploaded')::integer = 7,
  'an uploaded file is not a Google Sheets import, but its leads count as uploaded');

\echo '   5. follow-up completion reads the follow-ups'
select test.login('sar_m2');
select test.sarlead('F' || n) from generate_series(1, 6) n;
select test.sarlead('P');
reset role;
insert into lead_follow_ups (customer_id, due_at, status, outcome, closed_at, created_by, created_at) values
  (test.sar('F1'), now() - interval '2 days', 'DONE', 'Reached', now() - interval '2 days', test.id('sar_m2'), now() - interval '4 days'),
  (test.sar('F2'), now() - interval '2 days', 'NO_ANSWER', 'Not reached', now() - interval '2 days', test.id('sar_m2'), now() - interval '4 days'),
  (test.sar('F3'), now() - interval '2 days', 'CANCELLED', null, now() - interval '3 days', test.id('sar_m2'), now() - interval '4 days'),
  (test.sar('F4'), now() - interval '1 day', 'PLANNED', null, null, test.id('sar_m2'), now() - interval '4 days'),
  (test.sar('F5'), now() + interval '3 days', 'PLANNED', null, null, test.id('sar_m2'), now() - interval '4 days');
set role authenticated; select test.login('sar_m2');
select test.check(test.sarrow(test.sarrep('FOLLOW_UPS'), 'm2') @> '{"planned":5,"completed":2,"closed":1,"missed":1,"upcoming":1}' and (test.sarrow(test.sarrep('FOLLOW_UPS'), 'm2') ->> 'completionPct')::numeric = 66.7,
  'reached and not reached are completed, cancelled is closed, a date that passed is missed');
select public.lead_pitch_add(test.sar('F6'), jsonb_build_object('serviceCode', (select code from public.crm_services where is_active order by code limit 1), 'customerResponse', 'Think about it',
  'nextAction', 'Call again', 'followUpAt', to_char((now() + interval '2 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
select test.check(test.sarrow(test.sarrep('FOLLOW_UPS'), 'm2') @> '{"planned":6,"upcoming":2}', 'a date that comes with a pitch is one follow-up, not two');
reset role;
insert into lead_pitch_history (customer_id, pitched_at, next_action, customer_response, follow_up_at, created_by, created_at) values
  (test.sar('P'), '2026-01-05', 'Call back', 'Later', '2026-01-08 11:00+05:30', test.id('sar_m2'), '2026-01-05'),
  (test.sar('P'), '2026-01-09', null, 'Still thinking', null, test.id('sar_m2'), '2026-01-09');
set role authenticated; select test.login('sar_m2');
select test.check(test.sarrow(test.sarrep('FOLLOW_UPS'), 'm2') @> '{"planned":7,"completed":3}', 'a pitch date from before there was a follow-ups list still counts');
select test.check(test.sarrow(test.sarrep('FOLLOW_UPS', '{"followUpFrom":"2026-01-01","followUpTo":"2026-01-31"}'), 'm2') @> '{"planned":1,"completed":1}', 'the follow-up dates narrow both');

\echo '   6. reminders: when a follow-up is due'
reset role;
delete from lead_follow_ups where customer_id in (select id from customers where name like 'SAR %');
delete from notifications where recipient_id in (test.id('sar_m1'), test.id('sar_m2'), test.id('sar_tl'));
-- the follow-ups other tests left count as told, so that the numbers below are about these people only
update lead_follow_ups set reminded_for = due_at where status = 'PLANNED';
-- a Wednesday of a later week, 15:00 in India
create temp table sar_t as select ((date_trunc('week', now() at time zone 'Asia/Kolkata') + interval '9 days 15 hours') at time zone 'Asia/Kolkata') as at;
grant select on sar_t to service_role;
create or replace function test.sarat(p interval) returns timestamptz language sql stable as $$ select at + p from sar_t $$;
create or replace function test.sarrun(p interval) returns jsonb language sql as $$ select public.lead_follow_ups_remind(test.sarat(p)) $$;
create or replace function test.sarplan(p_lead text, p interval, p_purpose text default 'CALL_BACK', p_notes text default null) returns void language sql as $$
  insert into public.lead_follow_ups (customer_id, due_at, purpose, notes, created_by) values (test.sar(p_lead), test.sarat(p), p_purpose, p_notes, (select owner_id from public.customers where id = test.sar(p_lead))) $$;
create or replace function test.sarnotes(p_who text, p_type text default 'LEAD_FOLLOW_UP_DUE') returns integer language sql as $$
  select count(*)::integer from public.notifications where recipient_id = test.id('sar_' || p_who) and type = p_type $$;
insert into push_subscriptions (profile_id, endpoint, p256dh, auth, label) select test.id('sar_m1'), 'https://push.example.com/sar-m1', repeat('p', 88), repeat('a', 24), 'SAR phone';
select test.sarplan('S1', '3 minutes', 'CALL_BACK', 'Ask about the budget');
select test.check(test.sarrun('-10 minutes') @> '{"due":0}' and test.sarnotes('m1') = 0, 'too early: nothing');
select test.check(test.sarrun('0') @> '{"due":1}' and test.sarnotes('m1') = 1, 'its time has come: the owner is told');
select test.check((select title = 'Follow-up due: SAR Co S1 (3:03 pm)' and body = 'Call back: Ask about the budget' and entity_type = 'customer' and entity_id = test.sar('S1') from notifications where recipient_id = test.id('sar_m1') and type = 'LEAD_FOLLOW_UP_DUE'),
  'with the business, the time, the purpose and the notes, and it is about that lead');
select test.check((select count(*) = 1 and bool_and(d.kind = 'FOLLOW_UP' and d.status = 'PENDING' and d.body !~ 'budget') from notification_deliveries d where d.profile_id = test.id('sar_m1')), 'one push for the phone, without the notes');
select test.check(test.sarrun('5 minutes') @> '{"due":0}' and test.sarnotes('m1') = 1, 'the next runs do not repeat it');
update lead_follow_ups set due_at = test.sarat('1 hour') where customer_id = test.sar('S1') and status = 'PLANNED';
select test.check(test.sarrun('1 hour') @> '{"due":1}' and test.sarnotes('m1') = 2, 'moved to another time: told again at that time');
select test.sarplan('F' || n, make_interval(hours => 2, mins => n)) from generate_series(1, 4) n;
select test.check(test.sarrun('2 hours 4 minutes') @> '{"due":1}' and test.sarnotes('m2') = 1, 'four at the same time: one notice');
select test.check((select title = '4 follow-ups are due' and body like 'SAR Co F1 (5:01 pm), SAR Co F2 (5:02 pm), SAR Co F3 (5:03 pm) and 1 more.%' and entity_id is null from notifications where recipient_id = test.id('sar_m2') and type = 'LEAD_FOLLOW_UP_DUE'),
  'with the first three names');
select test.sarplan('F5', '7 hours');
select test.check(test.sarrun('7 hours') @> '{"skipped":"OUTSIDE_HOURS"}' and test.sarnotes('m2') = 1, 'at 10 in the evening nobody is disturbed');
select test.check(test.sarrun('17 hours') @> '{"due":1}' and test.sarnotes('m2') = 2, 'and at 8 in the morning it is told');
select test.sarplan('F6', '-20 hours');
select test.check(test.sarrun('0') @> '{"due":0}', 'nothing for a date long past: the first run does not send the old ones');

\echo '   7. reminders: what is not reminded'
delete from lead_follow_ups where customer_id in (select id from customers where name like 'SAR %');
select test.sarplan('S1', '0'); select test.sarplan('S2', '0'); select test.sarplan('F1', '0');
update lead_follow_ups set status = 'DONE', closed_at = now() where customer_id = test.sar('S1');
update profiles set status = 'SUSPENDED' where id = test.id('sar_m2');
select test.check(test.sarrun('0') @> '{"due":0}', 'not a closed one, not one of a lost lead, not of a person who is not active');
update profiles set status = 'ACTIVE' where id = test.id('sar_m2');
set role authenticated; select test.login('sar_dh');
select test.must_fail($$select public.lead_follow_ups_remind()$$, 'a signed-in person cannot start the reminders', 'permission denied');
reset role;

\echo '   8. reminders: the overdue ones, once a day'
delete from lead_follow_ups where customer_id in (select id from customers where name like 'SAR %');
delete from notifications where recipient_id in (test.id('sar_m1'), test.id('sar_m2'));
select test.sarplan('F1', '-3 days'); select test.sarplan('F2', '-1 day'); select test.sarplan('F3', '-4 hours');
select test.check(test.sarrun('-330 minutes') @> '{"overdue":0}', 'not before 10');
select test.check((test.sarrun('-295 minutes') ->> 'overdue')::integer >= 1 and test.sarnotes('m2', 'LEAD_FOLLOW_UPS_OVERDUE') = 1, 'after 10 the owner is told');
select test.check((select title = '2 follow-ups are overdue' and body like 'The oldest was due on %' from notifications where recipient_id = test.id('sar_m2') and type = 'LEAD_FOLLOW_UPS_OVERDUE'), 'how many are left from the days before: today''s are not counted');
select test.sarrun('-290 minutes'); select test.sarrun('-210 minutes');
select test.check(test.sarnotes('m2', 'LEAD_FOLLOW_UPS_OVERDUE') = 1, 'once that day');
select test.sarrun('19 hours 10 minutes');
select test.check(test.sarnotes('m2', 'LEAD_FOLLOW_UPS_OVERDUE') = 2, 'and once the next day');
select test.sarrun('91 hours 10 minutes');
select test.check(test.sarnotes('m2', 'LEAD_FOLLOW_UPS_OVERDUE') = 2, 'not on a Sunday');
select test.check(test.sarnotes('m1', 'LEAD_FOLLOW_UPS_OVERDUE') = 0, 'nothing for a person with none');

delete from notification_deliveries where kind = 'FOLLOW_UP';
delete from push_subscriptions where endpoint like 'https://push.example.com/sar-%';
delete from lead_follow_ups where customer_id in (select id from customers where name like 'SAR %');
drop table sar_t;
select set_config('request.jwt.claims', '', false);
\echo '--- 166. OK'

-- =============================================================================
-- DEMO_SCHEDULED (migration 20270625000100): a Telecaller's new demo queues exactly one event in the booking's own transaction; nothing for a
-- refused booking, a repeated request, another booker, a reschedule, a reassignment or a cancellation. The worker gets the database's own records;
-- outcomes, retries and permissions. Two departments (dse, dse2). Synthetic data, nothing is sent.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- DEMO_SCHEDULED event'
reset role;
\i supabase/migrations/20270625000100_demo_scheduled_event.sql
\i supabase/migrations/20270625000100_demo_scheduled_event.sql

insert into departments (slug, name) values ('dse', 'DSE One'), ('dse2', 'DSE Two') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug in ('dse', 'dse2') and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dse_team(p_slug text) returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) and t.name = 'Sales' $$;
create or replace function test.dse_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DSE ' || p_name), p_meta);
  end if;
end $$;
select test.dse_user(s || '_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept(s), 'provisioned_head_division', 'SALES')) from unnest(array['dse', 'dse2']) s;
select test.dse_user(s || '_tl', jsonb_build_object('provisioned_by', test.id(s || '_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dse_team(s))) from unnest(array['dse', 'dse2']) s;
select test.dse_user(s || r, jsonb_build_object('provisioned_by', test.id(s || '_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dse_team(s)))
  from unnest(array['dse', 'dse2']) s, unnest(array['_tc', '_ba', '_se']) r;
select test.dse_user('dse_ba2', jsonb_build_object('provisioned_by', test.id('dse_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dse_team('dse')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dse%');
update profiles set sales_sub_role = 'TELECALLER', phone = '+919800000001' where id in (test.id('dse_tc'), test.id('dse2_tc'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate', phone = '+919800000002' where id in (test.id('dse_ba'), test.id('dse_ba2'), test.id('dse2_ba'));

set session_replication_role = replica;
create temp table dse_old as select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'DSE %';
delete from demo_events where demo_id in (select id from dse_old);
delete from demo_allocations where demo_id in (select id from dse_old);
delete from ba_demo_events where demo_id in (select id from dse_old);
delete from meetings where host_id in (select id from test.users where name like 'dse%');
delete from ba_demos where id in (select id from dse_old);
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DSE %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DSE %');
delete from customers where name like 'DSE %';
delete from notifications where recipient_id in (select id from test.users where name like 'dse%');
set session_replication_role = origin;
-- events other suites' bookings left behind are not this suite's
update demo_events set status = 'FAILED', error = 'other suite' where status <> 'SENT';

select code as svc from crm_services where is_active order by sort_order limit 1 \gset
insert into ba_product_skills (ba_id, service_code, active) select id, :'svc', true from test.users where name in ('dse_ba', 'dse_ba2', 'dse2_ba') on conflict (ba_id, service_code) do update set active = true;
insert into staff_locale (profile_id, languages, timezone) select id, '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata' from test.users where name in ('dse_ba', 'dse_ba2', 'dse2_ba')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) select id, 10, 0 from test.users where name in ('dse_ba', 'dse_ba2', 'dse2_ba')
  on conflict (ba_id) do update set max_demos_per_day = 10, min_gap_minutes = 0;
update demo_settings set min_notice_minutes = 30, slot_grid_minutes = 15, search_horizon_days = 14 where id;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'svc', 45, 15) on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;

insert into customers (name, company, phone, email, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source)
  select 'DSE ' || n, n || ' Traders', ph, em, test.dept(s), test.dse_team(s), test.id(s || o), 'LEAD', 'NEW', 'HOT', 'Crocodial'
    from (values ('Ravi', '+919844400001', 'ravi@example.com', 'dse', '_tc'), ('Asha', '09844400002', null, 'dse2', '_tc'), ('Omar', '+971 50-123 4567', null, 'dse', '_tc'),
                 ('NoNumber', '12345', null, 'dse', '_tc'), ('Exec', '+919844400005', null, 'dse', '_se'), ('Refused', '+919844400006', null, 'dse', '_tc'),
                 ('Fail', '+919844400007', null, 'dse', '_tc'), ('Cancel', '+919844400008', null, 'dse', '_tc'), ('Undone', '+919844400009', null, 'dse', '_tc'), ('Fault', '+919844400010', null, 'dse', '_tc'),
                 ('One', '+919844400011', null, 'dse2', '_tc'), ('Late', '+919844400012', null, 'dse2', '_tc'), ('Before', '+919844400013', null, 'dse2', '_tc'), ('Broken', '+919844400014', null, 'dse2', '_tc'), ('Other', '+919844400015', null, 'dse2', '_se')) v(n, ph, em, s, o);
create or replace function test.dse_lead(p text) returns uuid language sql stable security definer as $$ select id from public.customers where name = 'DSE ' || p $$;
create or replace function test.dse_at(p_hhmm text) returns timestamptz language sql stable security definer as $$
  select (d::date::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' from generate_series(current_date + 2, current_date + 13, interval '1 day') d
   where extract(dow from d) between 1 and 5 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d limit 1 $$;
create or replace function test.dse_events(p text) returns setof public.demo_events language sql stable security definer as $$
  select e.* from public.demo_events e join public.ba_demos d on d.id = e.demo_id join public.ba_contacts c on c.id = d.contact_id where c.lead_id = test.dse_lead(p) $$;
create or replace function test.dse_job(p_jobs jsonb, p text) returns jsonb language sql stable as $$
  select j from jsonb_array_elements(p_jobs) j where j -> 'customer' ->> 'name' = 'DSE ' || p $$;
grant usage on schema test to service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
grant select on all tables in schema test to service_role, authenticated;

\echo '   a Telecaller''s booking: the demo, its Business Associate and one event'
reset role; select test.login('dse_tc'); set role authenticated;
select demo_book_for_ba(test.dse_lead('Ravi'), :'svc', 'hi', 'Asia/Dubai', test.dse_at('11:00'), 'key-dse-ravi-1', test.id('dse_ba'), '{}'::jsonb,
  E'Customer requirements: A menu\nTelecaller remarks: Call first\nAdditional notes: Two people') ->> 'id' as ravi \gset
select test.check((demo_book_for_ba(test.dse_lead('Ravi'), :'svc', 'hi', 'Asia/Dubai', test.dse_at('11:00'), 'key-dse-ravi-1', test.id('dse_ba')) ->> 'repeated')::boolean, 'the same request again returns the same demo');
select test.must_fail(format('select demo_book_for_ba(test.dse_lead(''Ravi''), %L, ''hi'', ''Asia/Dubai'', test.dse_at(''15:00''), ''key-dse-ravi-2'', %L::uuid)', :'svc', test.id('dse_ba')), 'a second demo for the lead is refused', 'already has a demo');
select test.must_fail(format('select demo_book_for_ba(test.dse_lead(''Refused''), %L, ''hi'', ''Nowhere/Zone'', test.dse_at(''15:00''), ''key-dse-refused'', %L::uuid)', :'svc', test.id('dse_ba')), 'a booking without a valid time zone is refused', 'time zone');
select test.must_fail('select * from demo_events', 'nobody reads the events table directly');
select test.must_fail('select demo_event_claim(5)', 'a person cannot claim events');
select test.must_fail(format('select demo_event_finish(%L::uuid, 1, ''SENT'')', :'ravi'), 'or mark one sent');
select demo_book(test.dse_lead('Omar'), :'svc', 'hi', 'Asia/Dubai', test.dse_at('12:00'), 'key-dse-omar-1') ->> 'id' as omar \gset
select demo_book(test.dse_lead('NoNumber'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('13:00'), 'key-dse-nonum-1') ->> 'id' as nonum \gset
select demo_book_for_ba(test.dse_lead('Fail'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('14:00'), 'key-dse-fail-1', test.id('dse_ba')) ->> 'id' as fail \gset
select demo_book_for_ba(test.dse_lead('Cancel'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('15:00'), 'key-dse-cancel-1', test.id('dse_ba')) ->> 'id' as cancel \gset
begin;
select demo_book_for_ba(test.dse_lead('Undone'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('16:00'), 'key-dse-undone-1', test.id('dse_ba')) ->> 'id' as undone \gset
rollback;
reset role; select test.login('dse2_tc'); set role authenticated;
select demo_book(test.dse_lead('Asha'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('11:00'), 'key-dse-asha-1') ->> 'id' as asha \gset
reset role; select test.login('dse_se'); set role authenticated;
select demo_book_for_ba(test.dse_lead('Exec'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('17:00'), 'key-dse-exec-1', test.id('dse_ba')) ->> 'id' as exec \gset
reset role;
select test.check((select assigned_to = test.id('dse_ba') and booked_by = test.id('dse_tc') and status = 'SCHEDULED' from ba_demos where id = :'ravi'), 'the demo is saved with its Business Associate and Telecaller');
select test.check((select count(*) = 1 and bool_and(status = 'PENDING' and attempts = 0 and event_type = 'DEMO_SCHEDULED') from test.dse_events('Ravi')), 'one event waits, though the request came twice');
select test.check((select count(*) from test.dse_events('Refused')) = 0 and (select count(*) from test.dse_events('Undone')) = 0, 'a refused or rolled-back booking has no event');
select test.check((select count(*) from ba_demos where id = :'exec') = 1 and (select count(*) from test.dse_events('Exec')) = 0, 'a Sales Executive''s booking has none: only a Telecaller''s');

\echo '   moving, reassigning, editing or cancelling adds nothing'
update ba_demos set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day', status = 'RESCHEDULED' where id = :'omar';
update ba_demos set assigned_to = test.id('dse_ba2') where id = :'omar';
update ba_demos set status = 'CANCELLED' where id = :'cancel';
select test.check((select count(*) from test.dse_events('Omar')) = 1 and (select count(*) from test.dse_events('Cancel')) = 1, 'still one event each');

\echo '   the worker gets the records of the database'
set role service_role;
select demo_event_claim(20) as jobs \gset
select test.check(demo_event_claim(20) = '[]'::jsonb, 'a second run at the same time claims nothing');
reset role;
select test.check((select j -> 'customer' ->> 'phone' = '+919844400001' and j -> 'customer' ->> 'company' = 'Ravi Traders' and j -> 'customer' ->> 'email' = 'ravi@example.com'
    and j -> 'customer' ->> 'id' = test.dse_lead('Ravi')::text and j -> 'demo' ->> 'id' = :'ravi' and j -> 'demo' ->> 'timezone' = 'Asia/Dubai' and j -> 'demo' ->> 'language' = 'hi'
    and (j -> 'demo' ->> 'startsAt')::timestamptz = test.dse_at('11:00') and (j -> 'demo' ->> 'endsAt')::timestamptz = test.dse_at('11:45') and j -> 'demo' ->> 'note' like '%Call first%'
    and j -> 'telecaller' ->> 'id' = test.id('dse_tc')::text and j -> 'telecaller' ->> 'phone' = '+919800000001'
    and j -> 'businessAssociate' ->> 'id' = test.id('dse_ba')::text and j -> 'businessAssociate' ->> 'name' = 'DSE dse_ba' and j -> 'department' ->> 'name' = 'DSE One' and (j ->> 'attempt')::int = 1
  from test.dse_job(:'jobs'::jsonb, 'Ravi') j), 'customer, demo, time zone, language, Telecaller, Business Associate and department');
select test.check((select j -> 'department' ->> 'name' = 'DSE Two' and j -> 'businessAssociate' ->> 'id' = test.id('dse2_ba')::text and j -> 'customer' ->> 'phone' = '+919844400002' from test.dse_job(:'jobs'::jsonb, 'Asha') j),
  'another Sales department: its own Business Associate, and the number in international form');
select test.check((select j -> 'customer' ->> 'phone' = '+971501234567' and j -> 'businessAssociate' ->> 'id' = test.id('dse_ba2')::text and j -> 'demo' ->> 'status' = 'RESCHEDULED' from test.dse_job(:'jobs'::jsonb, 'Omar') j),
  'a client abroad, moved and reassigned before it went: the records as they are now');
select test.check((select status = 'FAILED' and error like '%no valid%' from test.dse_events('NoNumber')) and (select status = 'FAILED' and error like '%no longer%' from test.dse_events('Cancel')),
  'no number, or cancelled first: not sent, with the reason');
select test.check((select count(*) = 0 from information_schema.columns where table_name = 'demo_events' and column_name ~ 'phone|name|email|payload|url'), 'the log keeps no personal data and no address');

\echo '   outcomes'
select id as ev_ravi from test.dse_events('Ravi') \gset
select id as ev_fail from test.dse_events('Fail') \gset
select id as ev_asha from test.dse_events('Asha') \gset
-- one at a time below: Omar's is done, Asha's attempt keeps its lease until its own check
select demo_event_finish((select id from test.dse_events('Omar')), 1, 'SENT', 200);
update demo_events set locked_until = now() + interval '1 day' where id = :'ev_asha';
set role service_role;
select test.check(demo_event_finish(:'ev_ravi', 1, 'SENT', 200) ->> 'status' = 'SENT', 'accepted: SENT');
select test.must_fail(format('select demo_event_finish(%L::uuid, 1, ''FAILED'')', :'ev_ravi'), 'a second result for it is refused', 'CONFLICT');
select test.check(demo_event_finish(:'ev_fail', 1, 'RETRY', 503, 'busy') ->> 'status' = 'PENDING', 'a busy webhook: waits to be tried again');
select test.check(demo_event_claim(20, now() + interval '4 minutes') = '[]'::jsonb, 'not before its time');
select test.check((demo_event_claim(20, now() + interval '6 minutes') -> 0 ->> 'id') = :'ev_fail', 'then again, with the same event id');
select test.must_fail(format('select demo_event_finish(%L::uuid, 1, ''SENT'', 200)', :'ev_fail'), 'the late result of the first attempt does not count for the second', 'CONFLICT');
select demo_event_finish(:'ev_fail', 2, 'RETRY', null, 'timeout', now() + interval '6 minutes');
reset role;
select test.check((select next_attempt_at - (now() + interval '6 minutes') between interval '14 minutes' and interval '15 minutes 5 seconds' from demo_events where id = :'ev_fail'), 'each wait is longer');
update demo_events set attempts = 4, next_attempt_at = now() where id = :'ev_fail';
set role service_role;
select demo_event_claim(20);
select test.check(demo_event_finish(:'ev_fail', 5, 'RETRY', 503, 'busy') ->> 'status' = 'FAILED', 'the fifth failure is final: never tried forever');
reset role;
update demo_events set locked_until = now() - interval '1 minute' where id = :'ev_asha';
set role service_role;
select test.check((demo_event_claim(20) -> 0 ->> 'id') = :'ev_asha', 'an attempt whose result was lost is taken up again');
select test.check(demo_event_finish(:'ev_asha', 2, 'FAILED', 400, 'refused') ->> 'status' = 'FAILED', 'a refusal (4xx) is final at once');
reset role;
select test.check((select count(*) = 2 from notifications where type = 'DEMO_WHATSAPP_FAILED' and entity_id = :'fail' and recipient_id in (test.id('dse_ba'), test.id('dse_tc'))), 'the Business Associate and the Telecaller are told');
select test.check((select status = 'SCHEDULED' from ba_demos where id = :'fail'), 'and the demo stands');

\echo '   who sees it and who may send it again'
reset role; select test.login('dse_tc'); set role authenticated;
select test.check(demo_event_for_demo(:'fail') ->> 'status' = 'FAILED' and not (demo_event_for_demo(:'fail') ->> 'canRetry')::boolean, 'the Telecaller sees the state');
select test.must_fail(format('select demo_event_retry(%L::uuid)', :'fail'), 'but cannot send it again', 'FORBIDDEN');
reset role; select test.login('dse2_ba'); set role authenticated;
select test.must_fail(format('select demo_event_for_demo(%L::uuid)', :'fail'), 'another department does not see it', 'FORBIDDEN');
select test.must_fail(format('select demo_event_retry(%L::uuid)', :'fail'), 'nor send it', 'FORBIDDEN');
reset role; select test.login('dse_ba'); set role authenticated;
select test.must_fail(format('select demo_event_retry(%L::uuid)', :'ravi'), 'a sent event is not sent again', 'already sent');
select test.check(demo_event_retry(:'fail') ->> 'status' = 'PENDING' and demo_event_retry(:'fail') ->> 'status' = 'PENDING', 'the Business Associate sends it again; a double click changes nothing');
reset role;
select test.check((select count(*) = 1 and bool_and(id = :'ev_fail' and attempts = 0) from test.dse_events('Fail')), 'the same event, never a second one');
update demo_events set queued_at = now() - interval '25 hours' where id = :'ev_fail';
set role service_role;
select test.check(demo_event_claim(20) = '[]'::jsonb, 'an event older than a day is not announced');
reset role;
select test.check((select status = 'FAILED' and error like 'Not sent within a day%' from test.dse_events('Fail')), 'and says so');

\echo '   a fault in the queue never undoes a booking'
begin;
alter table demo_events add constraint dse_fault check (status <> 'PENDING') not valid;
reset role; select test.login('dse_tc'); set role authenticated;
select demo_book_for_ba(test.dse_lead('Fault'), :'svc', 'hi', 'Asia/Kolkata', test.dse_at('16:00'), 'key-dse-fault-1', test.id('dse_ba2')) ->> 'id' as fault \gset
reset role;
select test.check((select count(*) from ba_demos where id = :'fault') = 1 and (select count(*) from test.dse_events('Fault')) = 0, 'the demo is booked all the same');
rollback;
\echo '   one confirmation: the CRM''s own booking message stands down, its later messages do not'
update demo_whatsapp_settings set enabled = true, booked_approved = true, rescheduled_approved = true, cancelled_approved = true where id;
update demo_whatsapp_dispatches set status = 'SUPERSEDED' where status in ('PENDING', 'RETRY', 'PROCESSING');
create or replace function test.dse_wa(p text) returns setof public.demo_whatsapp_dispatches language sql stable security definer as $$
  select w.* from public.demo_whatsapp_dispatches w join public.ba_demos d on d.id = w.demo_id join public.ba_contacts c on c.id = d.contact_id
   where c.lead_id = test.dse_lead(p) and w.status <> 'SUPERSEDED' order by w.created_at desc limit 1 $$;
create or replace function test.dse_book(p text, p_hhmm text) returns uuid language sql as $$
  select (demo_book(test.dse_lead(p), (select service_code from ba_product_skills where ba_id = test.id('dse2_ba') and active limit 1), 'hi', 'Asia/Kolkata', test.dse_at(p_hhmm), 'key-dse-x-' || p) ->> 'id')::uuid $$;
create or replace function test.dse_link(p_demo uuid, p_link text) returns void language sql as $$
  update public.meetings set meet_link = p_link, google_sync_status = 'SYNCED' where source_type = 'ba_demo' and source_id = p_demo $$;
select test.login('dse2_tc');
select test.dse_book('One', '12:00') as one \gset
select test.dse_book('Late', '13:00') as late \gset
select test.dse_book('Before', '14:00') as before \gset
select test.dse_book('Broken', '15:00') as broken \gset
select test.login('dse2_se');
select test.dse_book('Other', '16:00') as other \gset
-- Google is making One's link (its Business Associate is connected); the others have no Google
update meetings set google_sync_status = 'PENDING' where source_type = 'ba_demo' and source_id = :'one';
select test.dse_link(:'before', 'https://meet.google.com/bef-aaaa-one');
select test.dse_link(:'broken', 'https://meet.google.com/bro-aaaa-one');
select test.dse_link(:'other', 'https://meet.google.com/oth-aaaa-one');
update demo_whatsapp_dispatches set status = 'ACCEPTED' where demo_id = :'before';
set role service_role;
select demo_event_claim(20) as two \gset
reset role;
select test.check(test.dse_job(:'two'::jsonb, 'One') is null and (select status = 'PENDING' and attempts = 0 and next_attempt_at > now() from test.dse_events('One')), 'the event waits while Google makes the Meet link');
select test.check(test.dse_job(:'two'::jsonb, 'Late') is not null, 'without a connected Google there is nothing to wait for');
select test.check(test.dse_job(:'two'::jsonb, 'Before') is null and (select status = 'FAILED' and error like '%already told%' from test.dse_events('Before')), 'a client the CRM told before the webhook was set up is not told again');
select test.dse_link(:'one', 'https://meet.google.com/one-aaaa-one');
set role service_role;
select demo_event_take_over();
reset role;
select test.check((select status = 'PENDING' and next_attempt_at > now() from test.dse_wa('One')) and (select status = 'PENDING' and next_attempt_at > now() from test.dse_wa('Broken')), 'the CRM''s own confirmation waits while the event is on its way');
update demo_events set next_attempt_at = now() where demo_id = :'one';
update demo_whatsapp_dispatches set next_attempt_at = now() where demo_id in (:'one', :'broken');
set role service_role;
select demo_event_claim(20) as three \gset
select test.check(test.dse_job(:'three'::jsonb, 'One') -> 'demo' ->> 'meetLink' = 'https://meet.google.com/one-aaaa-one', 'and the event goes with the link');
select demo_event_finish((select id from test.dse_events('One')), 1, 'SENT', 200);
select demo_event_finish((select id from test.dse_events('Late')), 1, 'SENT', 200);
select demo_event_finish((select id from test.dse_events('Broken')), 1, 'FAILED', 400, 'refused');
reset role;
select test.dse_link(:'late', 'https://meet.google.com/lat-aaaa-one');
set role service_role;
select demo_event_take_over();
select demo_whatsapp_claim(20, 'live') as own \gset
reset role;
select test.check((select count(*) = 1 and bool_and(j ->> 'demoId' = :'other' and j ->> 'kind' = 'BOOKED') from jsonb_array_elements(:'own'::jsonb) j), 'only the Sales Executive''s demo still gets the CRM''s own confirmation');
select test.check((select status = 'SKIPPED' and detail like 'AUTOMATION: %' from test.dse_wa('One')), 'the Telecaller''s is not needed');
select test.check((select status = 'SKIPPED' and detail like '%Share the link%' from test.dse_wa('Late')) and (select count(*) = 2 from notifications where type = 'DEMO_WHATSAPP_FAILED' and entity_id = :'late'),
  'a link that came after the event: no second confirmation, and the people are told to share it');
select test.check((select status = 'SKIPPED' and detail like '%could not be sent%' from test.dse_wa('Broken')), 'a failed event does not set off the CRM''s own message');
update ba_demos set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day', status = 'RESCHEDULED' where id = :'one';
set role service_role;
select demo_event_take_over();
select test.check(demo_whatsapp_claim(20, 'live') -> 0 ->> 'kind' = 'RESCHEDULED', 'a demo moved later: the CRM''s own "moved" message goes');
select demo_whatsapp_finish((select id from test.dse_wa('One')), 'ACCEPTED');
reset role;
update ba_demos set status = 'CANCELLED' where id = :'one';
set role service_role;
select test.check(demo_whatsapp_claim(20, 'live') -> 0 ->> 'kind' = 'CANCELLED', 'and the "cancelled" one');
reset role;
select test.login('dse2_ba');
select demo_whatsapp_retry(:'broken');
set role service_role;
select demo_event_take_over();
select test.check(demo_whatsapp_claim(20, 'live') -> 0 ->> 'demoId' = :'broken', 'a message somebody asks for with "Send again" always goes');
reset role;
update demo_whatsapp_dispatches set status = 'SUPERSEDED' where status in ('PENDING', 'RETRY', 'PROCESSING');
update demo_whatsapp_settings set enabled = false, booked_approved = false, rescheduled_approved = false, cancelled_approved = false where id;
drop table dse_old;
-- these people are not left in the staff lists of the suites after this one (sales_motivation_summaries_test reads the first page of a list);
-- the top of this file makes them active again
update profiles set status = 'SUSPENDED' where id in (select id from test.users where name like 'dse%');
\echo 'DEMO_SCHEDULED CHECKS PASSED'

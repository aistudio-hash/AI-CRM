-- =============================================================================
-- Telecaller <-> Business Associate synchronisation (migration 20270327000100; design docs/superpowers/specs/2026-12-02-telecaller-ba-sync-design.md):
-- the link, the automatic hand-over (one contact per lead, no duplicates), the demo workflow status kept equal to the one real demo,
-- the Telecaller's notifications, the metrics of both dashboards, and who may not see any of it.
-- Own department (tba) and people; synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 160. Telecaller <-> Business Associate synchronisation'
reset role;
\i supabase/migrations/20270327000100_telecaller_ba_sync.sql
\i supabase/migrations/20270327000100_telecaller_ba_sync.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('tba', 'TBA Sync') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'tba' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.tba_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('tba') and t.name = 'Sales' $$;
create or replace function test.tba_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'TBA ' || p_name), p_meta);
  end if;
end $$;
select test.tba_user('tba_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('tba'), 'provisioned_head_division', 'SALES'));
select test.tba_user('tba_tl', jsonb_build_object('provisioned_by', test.id('tba_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.tba_team()));
select test.tba_user('tba_tc', jsonb_build_object('provisioned_by', test.id('tba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.tba_team()));
select test.tba_user('tba_tc2', jsonb_build_object('provisioned_by', test.id('tba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.tba_team()));
select test.tba_user('tba_ba', jsonb_build_object('provisioned_by', test.id('tba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.tba_team()));
select test.tba_user('tba_ba2', jsonb_build_object('provisioned_by', test.id('tba_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.tba_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'tba%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('tba_tc'), test.id('tba_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('tba_ba'), test.id('tba_ba2'));
-- a clean slate for a rerun
set session_replication_role = replica;
delete from notifications where recipient_id in (select id from test.users where name like 'tba%');
delete from meetings where host_id in (select id from test.users where name like 'tba_ba%');
delete from ba_demos where assigned_to in (select id from test.users where name like 'tba_ba%');
delete from ba_contacts where lead_id in (select id from customers where name like 'TBA %');
delete from customers where name like 'TBA %';
delete from telecaller_ba_links where telecaller_id in (select id from test.users where name like 'tba%');
set session_replication_role = origin;
select code as tba_svc from crm_services where is_active order by sort_order limit 1 \gset
create or replace function test.tba_contact(p_name text) returns uuid language sql stable security definer set search_path = '' as
  $$ select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
create or replace function test.tba_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
create or replace function test.tba_notes(p_who text, p_type text) returns integer language sql stable security definer set search_path = '' as
  $$ select count(*)::int from public.notifications where recipient_id = test.id(p_who) and type = p_type $$;
create or replace function test.tba_note_body(p_who text, p_type text) returns text language sql stable security definer set search_path = '' as
  $$ select body from public.notifications where recipient_id = test.id(p_who) and type = p_type order by created_at desc limit 1 $$;
grant execute on function test.tba_contact(text), test.tba_lead(text), test.tba_notes(text, text), test.tba_note_body(text, text) to authenticated;
set role authenticated;

\echo '   the link'
select test.login('tba_tc');
select test.must_fail($$select telecaller_ba_link_set(test.id('tba_tc'), test.id('tba_ba'))$$, 'a Telecaller cannot link themselves', 'FORBIDDEN');
select test.login('tba_ba');
select test.must_fail($$select telecaller_ba_link_set(test.id('tba_tc'), test.id('tba_ba'))$$, 'a Business Associate cannot set a link', 'FORBIDDEN');
select test.login('tba_dh');
select test.must_fail($$select telecaller_ba_link_set(test.id('tba_ba'), test.id('tba_ba2'))$$, 'the person linked must be a Telecaller', 'Telecaller');
select test.must_fail($$select telecaller_ba_link_set(test.id('tba_tc'), test.id('tba_tc2'))$$, 'the person linked to must be a Business Associate', 'Business Associate');
select test.must_fail($$select telecaller_ba_link_set(test.id('tba_tc'), test.id('ba_x'))$$, 'a Business Associate of another department is refused', 'same department');
select test.check((telecaller_ba_link_set(test.id('tba_tc'), test.id('tba_ba')) ->> 'baId')::uuid = test.id('tba_ba'), 'the Department Head links the Telecaller to a Business Associate');
select test.check((telecaller_ba_link_set(test.id('tba_tc'), test.id('tba_ba')) ->> 'baId')::uuid = test.id('tba_ba'), 'linking again changes nothing (safe to repeat)');
select test.check(jsonb_array_length(telecaller_ba_links_list()) = 1, 'the Department Head sees the link');
select test.login('tba_tc');
select test.check(jsonb_array_length(telecaller_ba_links_list()) = 1, 'the Telecaller sees their own link');
select test.login('tba_tc2');
select test.check(jsonb_array_length(telecaller_ba_links_list()) = 0, 'another Telecaller sees none');
select test.login('tba_ba2');
select test.check(jsonb_array_length(telecaller_ba_links_list()) = 0, 'an unrelated Business Associate sees none');

\echo '   a lead is handed over automatically, once'
select test.login('tba_tc');
select telecaller_lead_save(null, jsonb_build_object('name', 'TBA Hot Lead', 'company', 'TBA Sweets', 'phone', '9811000001', 'email', 'tba1@example.com', 'address', '5 MG Road', 'city', 'Pune',
  'leadSource', 'Cold Call', 'notes', 'Wants a website and WhatsApp'), array[:'tba_svc'], 'HOT', 'INTERESTED');
select test.check((select count(*) from (select 1 from telecaller_leads_list() ) x) >= 0, 'the Telecaller list still works');
select test.login('tba_ba');
select test.check((ba_assigned_leads() ->> 'total')::int = 1, 'the Business Associate has the lead');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'clientName') = 'TBA Hot Lead' and (ba_assigned_leads() -> 'items' -> 0 ->> 'businessName') = 'TBA Sweets'
  and (ba_assigned_leads() -> 'items' -> 0 ->> 'phone') = '9811000001' and (ba_assigned_leads() -> 'items' -> 0 ->> 'email') = 'tba1@example.com', 'name, business, number and e-mail are on the BA row');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'location') like '%Pune%' and (ba_assigned_leads() -> 'items' -> 0 ->> 'callRemarks') = 'Wants a website and WhatsApp'
  and jsonb_array_length(ba_assigned_leads() -> 'items' -> 0 -> 'interestedServices') = 1, 'location, call remarks and interested services are on the BA row');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'leadTemperature') = 'HOT' and (ba_assigned_leads() -> 'items' -> 0 -> 'sourceTelecaller' ->> 'name') = 'TBA tba_tc'
  and (ba_assigned_leads() -> 'items' -> 0 -> 'assignedBa' ->> 'name') = 'TBA tba_ba', 'qualification, source Telecaller and assigned BA are on the BA row');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'lastUpdated') is not null and (ba_assigned_leads() -> 'items' -> 0 ->> 'demoStatus') is null, 'a last-updated time, and no demo status yet');
select test.check(test.tba_notes('tba_ba', 'BA_NEW_LEAD') = 1 and test.tba_note_body('tba_ba', 'BA_NEW_LEAD') = 'New Hot Lead received from TBA tba_tc.', 'the BA is told once: "New Hot Lead received from <Telecaller>."');
select test.login('tba_tc');
-- the same lead again (a retry / double click) and a change of qualification: still one lead, one contact
select telecaller_lead_save(test.tba_lead('TBA Hot Lead'), jsonb_build_object('name', 'TBA Hot Lead', 'company', 'TBA Sweets', 'phone', '9811000001'), array[:'tba_svc'], 'HOT', 'INTERESTED');
select test.check(test.tba_notes('tba_ba', 'BA_NEW_LEAD') = 1 and test.tba_notes('tba_ba', 'BA_LEAD_QUALIFICATION') = 0, 'saving the same lead again does not notify again');
select telecaller_lead_save(test.tba_lead('TBA Hot Lead'), jsonb_build_object('name', 'TBA Hot Lead', 'company', 'TBA Sweets', 'phone', '9811000001'), array[:'tba_svc'], 'COLD', 'INTERESTED');
select telecaller_lead_save(test.tba_lead('TBA Hot Lead'), jsonb_build_object('name', 'TBA Hot Lead', 'company', 'TBA Sweets', 'phone', '9811000001'), array[:'tba_svc'], 'WARM', 'INTERESTED');
select telecaller_lead_save(test.tba_lead('TBA Hot Lead'), jsonb_build_object('name', 'TBA Hot Lead', 'company', 'TBA Sweets', 'phone', '9811000001'), array[:'tba_svc'], 'HOT', 'INTERESTED');
reset role;
select test.check((select count(*) from ba_contacts c join customers l on l.id = c.lead_id where l.name = 'TBA Hot Lead') = 1 and (select count(*) from customers where name = 'TBA Hot Lead') = 1,
  'Cold -> Mediocre -> Hot makes no second lead and no second contact');
select test.check(test.tba_notes('tba_ba', 'BA_LEAD_QUALIFICATION') = 3, 'each real change of qualification notifies the BA once (3 changes, 3 notifications)');
set role authenticated;
select test.login('tba_ba');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'leadTemperature') = 'HOT', 'the BA sees the latest qualification');
select test.check((ba_assigned_leads(null, 'HOT') ->> 'total')::int = 1 and (ba_assigned_leads(null, 'COLD') ->> 'total')::int = 0, 'the qualification filter works');

\echo '   a Telecaller without a link is not handed over'
select test.login('tba_tc2');
select telecaller_lead_save(null, jsonb_build_object('name', 'TBA Unlinked Lead', 'company', 'TBA Other', 'phone', '9811000002', 'leadSource', 'Cold Call'), array[:'tba_svc'], 'HOT', 'PENDING');
select test.login('tba_ba');
select test.check((ba_assigned_leads() ->> 'total')::int = 1, 'an unlinked Telecaller''s lead does not reach the BA by itself (Convert still works)');

\echo '   the Telecaller asks for a demo'
select test.login('tba_tc');
select test.check((telecaller_lead_demo_required(test.tba_lead('TBA Hot Lead'), true, 'Client wants to see the shop module') ->> 'demoStatus') = 'DEMO_REQUIRED', 'Demo Required is stored on the lead');
select test.login('tba_ba');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_REQUIRED' and (ba_assigned_leads() -> 'items' -> 0 ->> 'demoRequired') = 'true', 'the BA sees Demo Required straight away');
select test.check(test.tba_notes('tba_ba', 'BA_DEMO_REQUIRED') = 1 and test.tba_note_body('tba_ba', 'BA_DEMO_REQUIRED') = 'New Hot Lead received from TBA tba_tc. Demo coordination required.',
  'the BA is told: "New Hot Lead received from <Telecaller>. Demo coordination required."');
select test.login('tba_tc');
select telecaller_lead_demo_required(test.tba_lead('TBA Hot Lead'), true, null);
select test.check(test.tba_notes('tba_ba', 'BA_DEMO_REQUIRED') = 1, 'asking again does not notify again');
select test.login('tba_tc2');
select test.must_fail($$select telecaller_lead_demo_required(test.tba_lead('TBA Hot Lead'), true, null)$$, 'another Telecaller cannot ask for a demo on this lead', 'NOT_FOUND');

\echo '   metrics before scheduling'
select test.login('tba_ba');
select test.check((ba_dashboard_metrics() ->> 'totalAssignedLeads')::int = 1 and (ba_dashboard_metrics() ->> 'hotLeads')::int = 1 and (ba_dashboard_metrics() ->> 'pendingDemos')::int = 1
  and (ba_dashboard_metrics() ->> 'upcomingDemos')::int = 0 and (ba_dashboard_metrics() ->> 'completedDemos')::int = 0, 'BA cards: 1 lead, 1 hot, 1 pending demo, nothing upcoming or completed');
select test.login('tba_tc');
select test.check((telecaller_demo_metrics() ->> 'myDemos')::int = 1 and (telecaller_demo_metrics() ->> 'demosRequired')::int = 1 and (telecaller_demo_metrics() ->> 'totalLeads')::int = 1, 'Telecaller cards: 1 lead, 1 demo, 1 waiting for the BA');
select test.check((telecaller_demos_list() ->> 'total')::int = 1 and (telecaller_demos_list() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_REQUIRED', 'My Demos lists it with the same status');

\echo '   the BA coordinates: pending, proposed'
select test.login('tba_ba');
select test.must_fail($$select ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'DEMO_COMPLETED')$$, 'the BA cannot set a status that only a real demo sets', 'Choose Pending');
select test.must_fail($$select ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'DEMO_CONFIRMED')$$, 'a demo is confirmed only after it is scheduled', 'Schedule the demo first');
select test.check((ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'DEMO_PROPOSED', 'Proposed Thursday 4 pm') ->> 'demoStatus') = 'DEMO_PROPOSED', 'the BA proposes a time');
select test.login('tba_tc');
select test.check((telecaller_demos_list() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_PROPOSED' and test.tba_notes('tba_tc', 'TC_DEMO_STATUS') = 1, 'the Telecaller sees Proposed and is told once');

\echo '   the BA schedules the demo'
select test.login('tba_ba');
-- a working day (Mon-Sat, no office holiday) 2 or more days ahead at a time inside the default working hours: the BA's own demo form checks
-- availability like a booking (Appointo V1, migration 20270422000100), so a demo at "now() + 2 days" depended on the time the suite ran
reset role;
create or replace function test.work_at(p_n integer, p_hhmm text) returns timestamptz language sql stable security definer set search_path = '' as $$
  select (d::date::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' from generate_series(current_date + 2, current_date + 30, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset p_n limit 1 $$;
grant execute on function test.work_at(integer, text) to anon, authenticated, service_role;
set role authenticated;
create temp table t_demo as select (ba_demo_save(null, test.tba_contact('TBA Hot Lead'), jsonb_build_object('title', 'TBA product demo', 'startsAt', test.work_at(0, '11:00')::text,
  'endsAt', (test.work_at(0, '11:00') + interval '1 hour')::text, 'mode', 'ONLINE', 'location', 'Google Meet', 'meetingLink', 'https://meet.google.com/abc-defg-hij')) ->> 'id')::uuid as id;
grant select on t_demo to authenticated;
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_SCHEDULED', 'scheduling moves the lead to Demo Scheduled on the BA side');
select test.check((ba_assigned_leads() -> 'items' -> 0 -> 'demo' ->> 'meetingLink') = 'https://meet.google.com/abc-defg-hij' and (ba_assigned_leads() -> 'items' -> 0 -> 'demo' ->> 'startsAt') is not null, 'the demo date, time and Meet link are on the row');
select test.login('tba_tc');
select test.check((telecaller_demos_list() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_SCHEDULED' and (telecaller_demos_list() -> 'items' -> 0 -> 'demo' ->> 'id') = (select id::text from t_demo), 'the Telecaller sees Demo Scheduled for the same demo record');
select test.check(test.tba_notes('tba_tc', 'TC_DEMO_SCHEDULED') = 1 and test.tba_note_body('tba_tc', 'TC_DEMO_SCHEDULED') like 'TBA Hot Lead: demo scheduled for %', 'the Telecaller is notified of the schedule');
select test.login('tba_ba');
select test.check((ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'DEMO_CONFIRMED') ->> 'demoStatus') = 'DEMO_CONFIRMED', 'the BA confirms the scheduled demo');
select test.must_fail($$select ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'DEMO_PENDING')$$, 'a scheduled demo is moved or cancelled, not set back to pending', 'scheduled demo');
select test.check((ba_dashboard_metrics() ->> 'upcomingDemos')::int = 1 and (ba_dashboard_metrics() ->> 'pendingDemos')::int = 0, 'BA cards: one upcoming demo, none pending');

\echo '   reschedule'
select test.check((ba_demo_save((select id from t_demo), null, jsonb_build_object('startsAt', test.work_at(1, '11:00')::text, 'endsAt', (test.work_at(1, '11:00') + interval '1 hour')::text)) ->> 'status') = 'RESCHEDULED', 'the BA reschedules');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_RESCHEDULED', 'the BA row shows Rescheduled');
select test.login('tba_tc');
select test.check((telecaller_demos_list() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_RESCHEDULED'
  and ((telecaller_demos_list() -> 'items' -> 0 -> 'demo' ->> 'startsAt')::timestamptz - now()) between interval '2 days 23 hours' and interval '3 days 1 hour', 'the Telecaller sees Rescheduled with the new date and time');
select test.check(test.tba_notes('tba_tc', 'TC_DEMO_RESCHEDULED') = 1, 'the Telecaller is notified of the reschedule');

\echo '   the BA adds a summary, completes the demo'
select test.login('tba_ba');
select test.must_fail($$select ba_demo_summary_add((select id from t_demo), '   ')$$, 'an empty summary is refused', 'Write the demo summary');
select test.check((ba_demo_summary_add((select id from t_demo), 'Client liked the order screen.') ->> 'feedback') like '%Client liked the order screen.%', 'the summary is saved on the demo');
reset role;
update ba_demos set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = (select id from t_demo);
set role authenticated;
select test.login('tba_ba');
select test.check((ba_demo_status((select id from t_demo), 'COMPLETED', 'Went well', 'Send the quotation') ->> 'status') = 'COMPLETED', 'the BA completes the demo');
select test.check((ba_assigned_leads() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_COMPLETED', 'the BA row shows Completed');
select test.check((ba_dashboard_metrics() ->> 'completedDemos')::int = 1 and (ba_dashboard_metrics() ->> 'upcomingDemos')::int = 0, 'BA cards: one completed demo');
select test.login('tba_tc');
select test.check((telecaller_demos_list() -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_COMPLETED' and test.tba_notes('tba_tc', 'TC_DEMO_COMPLETED') = 1, 'the Telecaller sees Completed and is notified once');
select test.check((telecaller_demo_metrics() ->> 'demosCompleted')::int = 1, 'Telecaller cards: one completed demo');
reset role;
select test.check((select count(*) from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name = 'TBA Hot Lead') = 1, 'still exactly one demo record for the lead (no copy per dashboard)');
select test.check(test.tba_notes('tba_tc', 'TC_DEMO_RESCHEDULED') = 1 and test.tba_notes('tba_tc', 'TC_DEMO_SCHEDULED') = 1, 'no notification was repeated');
set role authenticated;

\echo '   a second lead: demo cancelled'
select test.login('tba_tc');
select telecaller_lead_save(null, jsonb_build_object('name', 'TBA Cancel Lead', 'company', 'TBA Cancel Co', 'phone', '9811000003', 'leadSource', 'Cold Call'), array[:'tba_svc'], 'WARM', 'INTERESTED');
select telecaller_lead_demo_required(test.tba_lead('TBA Cancel Lead'), true, null);
select test.login('tba_ba');
select test.check((ba_assigned_leads() ->> 'total')::int = 2 and (ba_dashboard_metrics() ->> 'mediocreLeads')::int = 1 and (ba_dashboard_metrics() ->> 'hotLeads')::int = 1, 'BA cards: 2 leads, 1 hot, 1 mediocre');
create temp table t_demo2 as select (ba_demo_save(null, test.tba_contact('TBA Cancel Lead'), jsonb_build_object('title', 'TBA second demo', 'startsAt', test.work_at(3, '11:00')::text,
  'endsAt', (test.work_at(3, '11:00') + interval '1 hour')::text, 'mode', 'ONLINE', 'location', 'Google Meet')) ->> 'id')::uuid as id;
grant select on t_demo2 to authenticated;
select test.check((ba_demo_status((select id from t_demo2), 'CANCELLED', null, null) ->> 'status') = 'CANCELLED', 'the BA cancels the second demo');
select test.check((ba_dashboard_metrics() ->> 'cancelledDemos')::int = 1 and (ba_dashboard_metrics() ->> 'completedDemos')::int = 1, 'BA cards: 1 completed, 1 cancelled');
select test.login('tba_tc');
select test.check((select x ->> 'demoStatus' from jsonb_array_elements(telecaller_demos_list(null, 'Cancel') -> 'items') x limit 1) = 'DEMO_CANCELLED' and test.tba_notes('tba_tc', 'TC_DEMO_CANCELLED') = 1, 'the Telecaller sees Cancelled and is notified');
select test.check((telecaller_demo_metrics() ->> 'myDemos')::int = 2 and (telecaller_demo_metrics() ->> 'demosCancelled')::int = 1, 'Telecaller cards: 2 demos, 1 cancelled');

\echo '   the cards and the tables agree'
select test.login('tba_ba');
select test.check((ba_dashboard_metrics() ->> 'totalAssignedLeads')::int = (ba_assigned_leads() ->> 'total')::int
  and (ba_dashboard_metrics() ->> 'totalAssignedLeads')::int = (ba_assigned_leads(null, 'HOT') ->> 'total')::int + (ba_assigned_leads(null, 'WARM') ->> 'total')::int + (ba_assigned_leads(null, 'COLD') ->> 'total')::int,
  'Total = Hot + Mediocre + Cold = the table total');
select test.check((ba_assigned_leads(null, null, null, true) ->> 'total')::int = 2, 'Demo Management lists the two leads that have a demo status');
select test.check((ba_assigned_leads(null, null, 'DEMO_COMPLETED') ->> 'total')::int = 1 and (ba_assigned_leads() -> 'demoStatusCounts' ->> 'DEMO_CANCELLED')::int = 1, 'the demo-status filter and its counts');

\echo '   follow-ups'
select test.check((ba_contact_update(test.tba_contact('TBA Hot Lead'), jsonb_build_object('nextFollowUp', (current_date + 1)::text)) ->> 'nextFollowUp') = (current_date + 1)::text, 'the BA schedules a follow-up');
select test.check((ba_assigned_leads(null, 'HOT') -> 'items' -> 0 ->> 'followUpDate') = (current_date + 1)::text, 'the follow-up date is on the row');
select test.check((ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'FOLLOW_UP_REQUIRED', 'Send the quotation') ->> 'demoStatus') = 'FOLLOW_UP_REQUIRED', 'Follow-up Required is set after a completed demo');
select test.check((ba_dashboard_metrics() ->> 'pendingFollowUps')::int = 1, 'BA cards: one pending follow-up');
select test.check((ba_contact_touch(test.tba_contact('TBA Hot Lead'), 'CALL', 'Spoke to the owner') ->> 'channel') = 'CALL', 'Contact client is recorded');
select test.must_fail($$select ba_contact_touch(test.tba_contact('TBA Hot Lead'), 'FAX')$$, 'only call, e-mail or WhatsApp', 'how you contacted');

\echo '   who may not see any of it'
select test.login('tba_ba2');
select test.check((ba_assigned_leads() ->> 'total')::int = 0 and (ba_dashboard_metrics() ->> 'totalAssignedLeads')::int = 0, 'another Business Associate has no leads and zero cards');
select test.must_fail($$select ba_demo_status_set(test.tba_contact('TBA Hot Lead'), 'FOLLOW_UP_REQUIRED')$$, 'nor can they change this lead''s demo status', 'NOT_FOUND');
select test.must_fail($$select ba_demo_summary_add((select id from t_demo), 'x')$$, 'nor add to its demo', 'NOT_FOUND');
select test.must_fail($$select ba_contact_touch(test.tba_contact('TBA Hot Lead'), 'CALL')$$, 'nor log contact on it', 'NOT_FOUND');
select test.check((select count(*) from ba_contacts) = 0 and (select count(*) from ba_demos) = 0, 'and the tables show them nothing (RLS)');
select test.login('tba_tc2');
select test.check((telecaller_demos_list() ->> 'total')::int = 0 and (telecaller_demo_metrics() ->> 'myDemos')::int = 0, 'another Telecaller sees none of these demos');
select test.must_fail($$select ba_assigned_leads()$$, 'a Telecaller cannot open the BA list', 'FORBIDDEN');
select test.must_fail($$select ba_dashboard_metrics()$$, 'nor the BA cards', 'FORBIDDEN');
select test.login('tba_ba');
select test.must_fail($$select telecaller_demos_list()$$, 'a Business Associate cannot open the Telecaller list', 'FORBIDDEN');
select test.must_fail($$select telecaller_demo_metrics()$$, 'nor the Telecaller cards', 'FORBIDDEN');
select test.login('sup_plain');
select test.must_fail($$select ba_assigned_leads()$$, 'a Support member cannot open the BA list', 'FORBIDDEN');
select test.must_fail($$select telecaller_demos_list()$$, 'nor the Telecaller list', 'FORBIDDEN');
select test.login('tba_dh');
select test.check((select count(*) from ba_contacts where assigned_to = test.id('tba_ba')) = 2, 'the Department Head can still read the department''s contacts');

\echo '   withdrawing a request'
select test.login('tba_tc');
select telecaller_lead_save(null, jsonb_build_object('name', 'TBA Withdraw Lead', 'company', 'TBA W', 'phone', '9811000004', 'leadSource', 'Cold Call'), array[:'tba_svc'], 'HOT', 'INTERESTED');
select telecaller_lead_demo_required(test.tba_lead('TBA Withdraw Lead'), true, null);
select test.check((telecaller_lead_demo_required(test.tba_lead('TBA Withdraw Lead'), false) ->> 'demoStatus') is null, 'a Telecaller can withdraw a request the BA has not touched');
select test.login('tba_ba');
select ba_demo_status_set(test.tba_contact('TBA Cancel Lead'), 'DEMO_PENDING');
select test.login('tba_tc');
select test.must_fail($$select telecaller_lead_demo_required(test.tba_lead('TBA Cancel Lead'), false)$$, 'but not once the BA has started on it', 'already started');
\echo '   review findings: a repeated request is told again, Confirmed survives, a withdrawal restores the last status'
select test.login('tba_tc');
-- request -> withdraw -> request again: the Business Associate is told each time (the earlier notification's key must not swallow the second)
select test.check(test.tba_notes('tba_ba', 'BA_DEMO_REQUIRED') = 3, 'before: the Hot, Cancel and Withdraw leads each asked once (3 notifications)');
select telecaller_lead_demo_required(test.tba_lead('TBA Withdraw Lead'), true, null);
select test.check(test.tba_notes('tba_ba', 'BA_DEMO_REQUIRED') = 4, 'a request after a withdrawal tells the Business Associate again (4)');
-- a lead whose last demo was completed: asking again then withdrawing returns it to Completed, not to nothing
select telecaller_lead_demo_required(test.tba_lead('TBA Hot Lead'), true, null);
select test.check((telecaller_demos_list(null, 'Hot Lead') -> 'items' -> 0 ->> 'demoStatus') = 'DEMO_REQUIRED', 'a new request after a completed demo is Demo Required again');
select test.check(test.tba_notes('tba_ba', 'BA_DEMO_REQUIRED') = 5, 'and tells the Business Associate (a new request after a finished demo is not swallowed)');
select test.check((telecaller_lead_demo_required(test.tba_lead('TBA Hot Lead'), false) ->> 'demoStatus') = 'DEMO_COMPLETED', 'withdrawing it restores Demo Completed instead of dropping the lead from My Demos');
select test.login('tba_tc');
select telecaller_lead_save(null, jsonb_build_object('name', 'TBA Confirm Lead', 'company', 'TBA Confirm Co', 'phone', '9811000005', 'leadSource', 'Cold Call'), array[:'tba_svc'], 'HOT', 'INTERESTED');
select telecaller_lead_demo_required(test.tba_lead('TBA Confirm Lead'), true, null);
select test.login('tba_ba');
create temp table t_demo3 as select (ba_demo_save(null, test.tba_contact('TBA Confirm Lead'), jsonb_build_object('title', 'TBA third demo', 'startsAt', test.work_at(4, '11:00')::text,
  'endsAt', (test.work_at(4, '11:00') + interval '1 hour')::text, 'mode', 'ONLINE', 'location', 'Google Meet')) ->> 'id')::uuid as id;
grant select on t_demo3 to authenticated;
select ba_demo_status_set(test.tba_contact('TBA Confirm Lead'), 'DEMO_CONFIRMED');
reset role;
-- the demo runtime marks a Business Associate no-show: that is not a new state of the lead
update ba_demos set no_show = 'BA' where id = (select id from t_demo3);
select test.check((select demo_status from ba_contacts where id = test.tba_contact('TBA Confirm Lead')) = 'DEMO_CONFIRMED', 'a runtime flag on a confirmed demo does not turn Confirmed back into Scheduled');
select test.check(test.tba_notes('tba_tc', 'TC_DEMO_CANCELLED') = 1 and test.tba_notes('tba_tc', 'TC_DEMO_NO_SHOW') = 0, 'and sends the Telecaller nothing');
set role authenticated;
\echo '=== TELECALLER / BUSINESS ASSOCIATE SYNC CHECKS PASSED ==='
reset role;

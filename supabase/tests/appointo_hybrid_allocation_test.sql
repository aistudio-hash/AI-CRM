-- =============================================================================
-- Appointo V1 (migration 20270422000100, docs/superpowers/specs/2026-12-08-appointo-design.md): the hybrid allocation (the relationship
-- Business Associate, the presenter, the lead owner and the booker stay separate), the mandatory eligibility on every path (booking,
-- re-match, the legacy BA form, a hand-over reassignment), buffers of existing demos, the idempotency key bound to its lead, an interpreter
-- only when confirmed, the presenter's scoped read access, the presenter shown to the booker and the creator, and Crocodial call-only
-- imports waking the BA's pages. Every refusal for somebody outside the scope. Own departments (apt, apt2). Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Appointo V1: hybrid allocation'
reset role;
\i supabase/migrations/20270422000100_appointo_hybrid_allocation.sql
\i supabase/migrations/20270422000100_appointo_hybrid_allocation.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('apt', 'APT Appointo'), ('apt2', 'APT Other') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug in ('apt', 'apt2') and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.apt_team(p_slug text default 'apt') returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) and t.name = 'Sales' $$;
create or replace function test.apt_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'APT ' || p_name), p_meta);
  end if;
end $$;
select test.apt_user('apt_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('apt'), 'provisioned_head_division', 'SALES'));
select test.apt_user('apt_dh2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('apt2'), 'provisioned_head_division', 'SALES'));
select test.apt_user('apt_tl', jsonb_build_object('provisioned_by', test.id('apt_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.apt_team()));
select test.apt_user('apt_tl2', jsonb_build_object('provisioned_by', test.id('apt_dh2'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.apt_team('apt2')));
select test.apt_user('apt_tc', jsonb_build_object('provisioned_by', test.id('apt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.apt_team()));
select test.apt_user('apt_se', jsonb_build_object('provisioned_by', test.id('apt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.apt_team()));
select test.apt_user('apt_ba1', jsonb_build_object('provisioned_by', test.id('apt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.apt_team()));
select test.apt_user('apt_ba2', jsonb_build_object('provisioned_by', test.id('apt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.apt_team()));
select test.apt_user('apt_ba3', jsonb_build_object('provisioned_by', test.id('apt_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.apt_team()));
select test.apt_user('apt_bax', jsonb_build_object('provisioned_by', test.id('apt_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.apt_team('apt2')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'apt%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('apt_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate'
 where id in (test.id('apt_ba1'), test.id('apt_ba2'), test.id('apt_ba3'), test.id('apt_bax'));

-- a clean slate (earlier runs)
set session_replication_role = replica;
delete from demo_allocations where lead_id in (select id from customers where name like 'APT %');
delete from ba_demo_events where demo_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'APT %');
delete from meetings where host_id in (select id from test.users where name like 'apt_%');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'APT %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'APT %');
delete from ba_contacts where lead_id in (select id from customers where name like 'APT %');
delete from crocodial_crm_lead_links where customer_id in (select id from customers where name like 'APT %');
delete from field_visit_lead_routes where lead_id in (select id from customers where name like 'APT %');
delete from customers where name like 'APT %';
delete from ba_availability_blocks where ba_id in (select id from test.users where name like 'apt_ba%');
delete from meeting_availability where host_id in (select id from test.users where name like 'apt_ba%');
delete from leave_requests where employee_id in (select id from test.users where name like 'apt_ba%');
delete from notifications where recipient_id in (select id from test.users where name like 'apt%');
set session_replication_role = origin;

select code as apt_svc from crm_services where is_active order by sort_order limit 1 \gset
-- ba1 and ba2 demo the product; ba3 is a Business Associate without it; bax is in another department
insert into ba_product_skills (ba_id, service_code, active) values (test.id('apt_ba1'), :'apt_svc', true), (test.id('apt_ba2'), :'apt_svc', true), (test.id('apt_bax'), :'apt_svc', true)
  on conflict (ba_id, service_code) do update set active = true;
update ba_product_skills set active = false where ba_id = test.id('apt_ba3');
insert into staff_locale (profile_id, languages, timezone) values
  (test.id('apt_ba1'), '[{"code":"hi","level":"WORKING"},{"code":"en","level":"FLUENT"}]', 'Asia/Kolkata'),
  (test.id('apt_ba2'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'),
  (test.id('apt_ba3'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata'),
  (test.id('apt_bax'), '[{"code":"hi","level":"NATIVE"}]', 'Asia/Kolkata')
  on conflict (profile_id) do update set languages = excluded.languages, timezone = excluded.timezone;
insert into ba_capacity (ba_id, max_demos_per_day, min_gap_minutes) values (test.id('apt_ba1'), 6, 0), (test.id('apt_ba2'), 6, 0), (test.id('apt_ba3'), 6, 0), (test.id('apt_bax'), 6, 0)
  on conflict (ba_id) do update set max_demos_per_day = 6, min_gap_minutes = 0;
update demo_settings set min_notice_minutes = 30, slot_grid_minutes = 15, search_horizon_days = 14 where id;
insert into demo_product_settings (service_code, duration_minutes, buffer_minutes) values (:'apt_svc', 45, 15)
  on conflict (service_code) do update set duration_minutes = 45, buffer_minutes = 15;

insert into customers (name, company, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, business_category, lead_source) values
  ('APT SE Held', 'Rao Traders', '+919822200001', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'WARM', 'Hardware', 'Crocodial'),
  ('APT Unskilled Held', 'Pillai Paints', '+919822200002', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'WARM', 'Paints', 'Crocodial'),
  ('APT New', 'Nair Bakery', '+919822200003', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'HOT', 'Bakery', 'Crocodial'),
  ('APT Handed Over', 'Bose Textiles', '+919822200004', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'HOT', 'Textiles', 'Crocodial'),
  ('APT Returning', 'Das Electricals', '+919822200005', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'HOT', 'Electricals', 'Crocodial'),
  ('APT Returning Busy', 'Sen Pharma', '+919822200006', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'HOT', 'Pharmacy', 'Crocodial'),
  ('APT Tamil', 'Raman Silks', '+919822200007', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'WARM', 'Textiles', 'Crocodial'),
  ('APT Legacy', 'Ghosh Foods', '+919822200008', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'WARM', 'Food', 'Crocodial'),
  ('APT Reassign', 'Kapoor Autos', '+919822200009', test.dept('apt'), test.apt_team(), test.id('apt_tc'), 'LEAD', 'NEW', 'WARM', 'Auto', 'Crocodial');
create or replace function test.apt_lead(p_name text) returns uuid language sql stable as $$ select id from public.customers where name = p_name $$;
create or replace function test.apt_contact(p_name text) returns uuid language sql stable as $$
  select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
-- the hand-overs that already exist (as the hand-over functions leave them): a Sales Executive holding an old one, a BA without the
-- product, a BA with no completed demo yet, and two returning clients of ba1
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
select l.id, test.dept('apt'), test.apt_team(), test.id('apt_tc'), x.holder, test.id('apt_tc')
  from (values ('APT SE Held', test.id('apt_se')), ('APT Unskilled Held', test.id('apt_ba3')), ('APT Handed Over', test.id('apt_ba1')),
               ('APT Returning', test.id('apt_ba1')), ('APT Returning Busy', test.id('apt_ba1')), ('APT Legacy', test.id('apt_ba1')),
               ('APT Reassign', test.id('apt_ba1'))) x(name, holder)
  join customers l on l.name = x.name;
-- a working day 2 to 9 days ahead (Mon-Sat, no holiday), the next ones, and a Sunday
create or replace function test.apt_day(p_n integer default 0) returns date language sql stable as $$
  select d::date from generate_series(current_date + 2, current_date + 16, interval '1 day') d
   where extract(dow from d) between 1 and 6 and not exists (select 1 from public.office_holidays h where h.day = d::date) order by d offset p_n limit 1 $$;
create or replace function test.apt_at(p_hhmm text, p_n integer default 0) returns timestamptz language sql stable as $$
  select (test.apt_day(p_n)::text || ' ' || p_hhmm)::timestamp at time zone 'Asia/Kolkata' $$;
create or replace function test.apt_sunday() returns date language sql stable as $$
  select d::date from generate_series(current_date + 2, current_date + 9, interval '1 day') d where extract(dow from d) = 0 limit 1 $$;
-- the returning clients' earlier completed demos (with ba1, last month)
set session_replication_role = replica;
insert into ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by, service_code)
select test.apt_contact(n), 'Earlier demo', now() - interval '30 days', now() - interval '30 days' + interval '45 minutes', 'ONLINE', 'Google Meet',
       test.id('apt_ba1'), 'COMPLETED', test.id('apt_ba1'), :'apt_svc'
  from unnest(array['APT Returning', 'APT Returning Busy']) n;
set session_replication_role = origin;
create temp table apt (k text primary key, v text);
grant all on apt to authenticated;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   eligibility is mandatory: a holder who is not a qualified Business Associate is never the presenter'
select test.login('apt_tc');
select test.check(not (demo_candidate_ids(test.apt_lead('APT SE Held'), :'apt_svc', 'hi') ? test.id('apt_se')::text),
  'a Sales Executive holding an old hand-over is not a candidate');
select test.check(demo_candidate_ids(test.apt_lead('APT SE Held'), :'apt_svc', 'hi') ? test.id('apt_ba2')::text,
  'the department''s qualified Business Associates are');
select test.check(not (demo_candidate_ids(test.apt_lead('APT Unskilled Held'), :'apt_svc', 'hi') ? test.id('apt_ba3')::text),
  'a Business Associate without the product is not a candidate, even for their own client');
select test.check(not (demo_candidate_ids(test.apt_lead('APT New'), :'apt_svc', 'hi') ? test.id('apt_bax')::text),
  'nor a Business Associate of another department');
insert into apt select 'se', demo_book(test.apt_lead('APT SE Held'), :'apt_svc', 'hi', 'Asia/Kolkata', test.apt_at('11:00'), 'key-apt-se-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from apt where k = 'se') = test.id('apt_ba2')::text,
  'the demo of a lead held by a Sales Executive goes to the best Business Associate');
reset role;
select test.check((select assigned_to from ba_contacts where id = test.apt_contact('APT SE Held')) = test.id('apt_se'),
  'the hand-over is not moved by booking (the manager reassigns it explicitly)');
select test.check((select owner_id from customers where id = test.apt_lead('APT SE Held')) = test.id('apt_tc'), 'the lead owner is unchanged');

\echo '   a new lead: the best eligible BA presents and becomes the relationship'
select test.login('apt_tc');
insert into apt select 'new', demo_book(test.apt_lead('APT New'), :'apt_svc', 'hi', 'Asia/Kolkata', test.apt_at('12:00'), 'key-apt-new-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from apt where k = 'new') = test.id('apt_ba2')::text, 'the native speaker presents');
reset role;
select test.check((select assigned_to from ba_contacts where id = test.apt_contact('APT New')) = test.id('apt_ba2'), 'and becomes the client''s Business Associate');

\echo '   handed over, no demo yet: the pool is ranked, the relationship stays'
select test.login('apt_tc');
insert into apt select 'ho', demo_book(test.apt_lead('APT Handed Over'), :'apt_svc', 'hi', 'Asia/Kolkata', test.apt_at('15:00'), 'key-apt-ho-00001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from apt where k = 'ho') = test.id('apt_ba2')::text,
  'the first demo is not pinned to the handed-over BA: the native speaker presents');
select test.check((demo_allocation_get((select (v::jsonb ->> 'id')::uuid from apt where k = 'ho')) ->> 'reason') ~ 'keeps the client',
  'the reason says the presenter presents for the relationship BA, who keeps the client');
reset role;
select test.check((select assigned_to from ba_contacts where id = test.apt_contact('APT Handed Over')) = test.id('apt_ba1'), 'the relationship BA is unchanged');
select test.check((select owner_id from customers where id = test.apt_lead('APT Handed Over')) = test.id('apt_tc'), 'the lead owner is unchanged');
select test.check(exists (select 1 from notifications n where n.recipient_id = test.id('apt_ba1') and n.type = 'BA_DEMO_PRESENTED_BY_OTHER'),
  'the relationship BA is told who presents their client''s demo');

\echo '   a returning client: their Business Associate is preferred; when busy another presents'
select test.login('apt_tc');
insert into apt select 'ret', demo_book(test.apt_lead('APT Returning'), :'apt_svc', 'hi', 'Asia/Kolkata', test.apt_at('11:00', 1), 'key-apt-ret-0001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from apt where k = 'ret') = test.id('apt_ba1')::text,
  'the relationship BA (working Hindi) is preferred over a native speaker for a returning client');
select test.check((demo_allocation_get((select (v::jsonb ->> 'id')::uuid from apt where k = 'ret')) ->> 'reason') ~ 'returning client',
  'and the reason says so');
reset role;
insert into ba_availability_blocks (ba_id, kind, starts_at, ends_at, note) values (test.id('apt_ba1'), 'BLOCKED', test.apt_at('14:00', 1), test.apt_at('16:00', 1), 'APT block');
select test.login('apt_tc');
insert into apt select 'retb', demo_book(test.apt_lead('APT Returning Busy'), :'apt_svc', 'hi', 'Asia/Kolkata', test.apt_at('14:30', 1), 'key-apt-retb-001')::text;
select test.check((select v::jsonb -> 'businessAssociate' ->> 'id' from apt where k = 'retb') = test.id('apt_ba2')::text,
  'the relationship BA is blocked: another qualified BA presents at the requested time');
reset role;
select test.check((select assigned_to from ba_contacts where id = test.apt_contact('APT Returning Busy')) = test.id('apt_ba1'),
  'presenting does not move the relationship');

\echo '   buffers: a demo never starts inside the previous demo''s buffer'
reset role;
-- ba2 presents APT New at 12:00-12:45 (buffer 15 min): 12:45 is inside the buffer, 13:00 is free; 11:15 ends before 12:00 (its own buffer to 12:15 overlaps)
select test.check(not private.demo_ba_free(test.id('apt_ba2'), test.apt_at('12:45'), test.apt_at('13:45')), 'the minutes right after a demo are its buffer');
select test.check(private.demo_ba_free(test.id('apt_ba2'), test.apt_at('13:00'), test.apt_at('14:00')), 'after the buffer the BA is free');

\echo '   booking: the key belongs to its lead; an interpreter only when the booker confirms'
select test.login('apt_tc');
select test.must_fail(format('select demo_book(test.apt_lead(''APT Tamil''), %L, ''hi'', ''Asia/Kolkata'', test.apt_at(''16:00'', 2), ''key-apt-new-0001'')', :'apt_svc'),
  'a key already used for another lead is refused, not answered with the other lead''s demo', 'key was used');
-- only ba1 speaks English: when ba1 is busy the time is refused; it is never given to a non-speaker with the booker as an unconfirmed interpreter
select test.must_fail(format('select demo_book(test.apt_lead(''APT Tamil''), %L, ''en'', ''Asia/Kolkata'', test.apt_at(''16:00'', 2), ''key-apt-en-00001'', %L::jsonb)', :'apt_svc',
  jsonb_build_object(test.id('apt_ba1')::text, jsonb_build_array(jsonb_build_object('start', test.apt_at('15:00', 2), 'end', test.apt_at('18:00', 2))))),
  'the only speaker is busy: the time is refused, not given to a non-speaker with an interpreter', 'just taken');
select test.must_fail(format('select demo_book(test.apt_lead(''APT Tamil''), %L, ''ta'', ''Asia/Kolkata'', test.apt_at(''16:00'', 2), ''key-apt-ta-00001'')', :'apt_svc'),
  'nobody speaks Tamil: not booked unless an interpreter is confirmed', 'interpret');
insert into apt select 'ta', demo_book(test.apt_lead('APT Tamil'), :'apt_svc', 'ta', 'Asia/Kolkata', test.apt_at('16:00', 2), 'key-apt-ta-00002', '{}'::jsonb, null, true)::text;
select test.check((select v::jsonb -> 'interpreter' ->> 'id' from apt where k = 'ta') = test.id('apt_tc')::text, 'with the booker''s confirmation the booker interprets');

\echo '   the legacy Business Associate form checks the same availability'
select test.login('apt_ba1');
select test.must_fail(format($q$select ba_demo_save(null, test.apt_contact('APT Legacy'), jsonb_build_object('title', 'Legacy demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', %L, 'endsAt', %L))$q$, (test.apt_sunday()::text || ' 11:00')::timestamp at time zone 'Asia/Kolkata', (test.apt_sunday()::text || ' 11:45')::timestamp at time zone 'Asia/Kolkata'),
  'a Sunday (outside the working hours) is refused', 'not available');
select test.must_fail(format($q$select ba_demo_save(null, test.apt_contact('APT Legacy'), jsonb_build_object('title', 'Legacy demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', %L, 'endsAt', %L))$q$, test.apt_at('14:30', 1), test.apt_at('15:15', 1)), 'a blocked time is refused', 'not available');
select test.must_fail(format($q$select ba_demo_save(null, test.apt_contact('APT Legacy'), jsonb_build_object('title', 'Legacy demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', %L, 'endsAt', %L))$q$, test.apt_at('11:30', 1), test.apt_at('12:00', 1)), 'a time overlapping the BA''s booked demo is refused', 'already have a demo');
select test.must_fail(format($q$select ba_demo_save(null, test.apt_contact('APT Legacy'), jsonb_build_object('title', 'Legacy demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', %L, 'endsAt', %L))$q$, test.apt_at('11:50', 1), test.apt_at('12:20', 1)), 'a time inside the buffer after the BA''s booked demo is refused', 'not available');
insert into apt select 'leg', ba_demo_save(null, test.apt_contact('APT Legacy'), jsonb_build_object('title', 'Legacy demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', test.apt_at('10:00', 3), 'endsAt', test.apt_at('10:45', 3)))::text;
select test.check((select v::jsonb ->> 'id' from apt where k = 'leg') is not null, 'a free time inside the working hours is accepted');
select test.check((ba_demo_save((select (v::jsonb ->> 'id')::uuid from apt where k = 'leg'), null, jsonb_build_object('title', 'Legacy demo (renamed)')) ->> 'title') = 'Legacy demo (renamed)',
  'changing a demo without moving it is accepted');
select test.login('apt_se');
select test.must_fail($$select ba_demo_save(null, test.apt_contact('APT SE Held'), jsonb_build_object('title', 'SE demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', test.apt_at('10:00', 4), 'endsAt', test.apt_at('10:45', 4)))$$, 'a Sales Executive holding an old hand-over cannot give a demo', 'Only Business Associates');

\echo '   the presenter reads the client they present, read only and for a limited time'
select test.login('apt_ba2');
select test.check((ba_contact_get(test.apt_contact('APT Handed Over')) ->> 'presenterOnly')::boolean, 'the presenter opens the client (presenter view)');
select test.check(ba_contact_get(test.apt_contact('APT Handed Over')) -> 'quotations' = '[]'::jsonb, 'without the relationship BA''s quotations');
select test.check((ba_contact_crocodial(test.apt_contact('APT Handed Over')) ->> 'linked') is not null, 'and the client''s call history');
select test.check(ba_research_status(test.apt_contact('APT Handed Over')) is not null, 'and the business research');
select test.must_fail($$select ba_contact_update(test.apt_contact('APT Handed Over'), '{"requirements":"changed by the presenter"}'::jsonb)$$,
  'the presenter does not change the client', 'not found');
select test.must_fail($$select ba_contact_get(test.apt_contact('APT Legacy'))$$, 'nor opens another client of the relationship BA', 'not found');
select test.login('apt_ba1');
select test.check((ba_contact_get(test.apt_contact('APT Handed Over')) ->> 'presenterOnly')::boolean is not true, 'the relationship BA keeps the full view');
select test.login('apt_bax');
select test.must_fail($$select ba_contact_crocodial(test.apt_contact('APT Handed Over'))$$, 'a Business Associate of another department is refused', 'not found');
reset role;
set session_replication_role = replica;
update ba_demos set status = 'COMPLETED', starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '45 minutes'
 where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ho');
set session_replication_role = origin;
select test.login('apt_ba2');
select test.check((ba_contact_get(test.apt_contact('APT Handed Over')) ->> 'presenterOnly')::boolean, 'after the demo the presenter still reads the client, for the follow-up');
reset role;
set session_replication_role = replica;
update ba_demos set status = 'CANCELLED' where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ho');
set session_replication_role = origin;
select test.login('apt_ba2');
select test.must_fail($$select ba_contact_get(test.apt_contact('APT Handed Over'))$$, 'a cancelled demo gives the presenter nothing', 'not found');
reset role;
set session_replication_role = replica;
update ba_demos set status = 'COMPLETED', starts_at = now() - interval '20 days', ends_at = now() - interval '20 days' + interval '45 minutes'
 where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ho');
set session_replication_role = origin;
select test.login('apt_ba2');
select test.must_fail($$select ba_contact_get(test.apt_contact('APT Handed Over'))$$, 'two weeks after the demo the presenter''s access has ended', 'not found');
-- a reassignment after a demo ends the follow-up access of whoever gave it (here the client's former holder, who presented it themselves)
reset role;
set session_replication_role = replica;
update ba_demos set status = 'COMPLETED', starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '45 minutes', assigned_to = test.id('apt_ba1')
 where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ho');
set session_replication_role = origin;
select test.login('apt_dh');
select ba_contact_reassign(test.apt_contact('APT Handed Over'), test.id('apt_ba2'));
select test.login('apt_ba1');
select test.must_fail($$select ba_contact_get(test.apt_contact('APT Handed Over'))$$, 'after a reassignment the former holder no longer reads the client through the demo they gave', 'not found');
reset role;
set session_replication_role = replica;
update ba_contacts set assigned_to = test.id('apt_ba1'), team_id = (select team_id from profiles where id = test.id('apt_ba1')) where id = test.apt_contact('APT Handed Over');
update ba_demos set starts_at = now() - interval '20 days', ends_at = now() - interval '20 days' + interval '45 minutes', assigned_to = test.id('apt_ba2')
 where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ho');
set session_replication_role = origin;

\echo '   the booker and the creator see who presents'
select test.login('apt_tc');
select test.check((select i -> 'demo' -> 'presenter' ->> 'id' from jsonb_array_elements(telecaller_demos_list(null, 'Raman', 1, 20) -> 'items') i) = test.id('apt_ba1')::text
                  or (select i -> 'demo' -> 'presenter' ->> 'id' from jsonb_array_elements(telecaller_demos_list(null, 'Raman', 1, 20) -> 'items') i) = test.id('apt_ba2')::text,
  'the Telecaller''s My appointments carries the presenter');
select test.check((select i -> 'demo' -> 'presenter' ->> 'id' from jsonb_array_elements(telecaller_demos_list(null, 'Sen Pharma', 1, 20) -> 'items') i) = test.id('apt_ba2')::text
                  and (select i -> 'businessAssociate' ->> 'id' from jsonb_array_elements(telecaller_demos_list(null, 'Sen Pharma', 1, 20) -> 'items') i) = test.id('apt_ba1')::text,
  'presenter and relationship BA are both shown when they differ');

\echo '   reassigning the hand-over moves only the demos the old holder presents, and only when the new one is free'
reset role;
-- APT Reassign: ba1 presents at 11:00 on day 4 (legacy form); ba2 is blocked then. APT Returning Busy (presented by ba2) is the alternate's.
select test.login('apt_ba1');
insert into apt select 'ra', ba_demo_save(null, test.apt_contact('APT Reassign'), jsonb_build_object('title', 'Reassign demo', 'mode', 'ONLINE', 'location', 'Google Meet',
  'startsAt', test.apt_at('11:00', 4), 'endsAt', test.apt_at('11:45', 4)))::text;
reset role;
insert into ba_availability_blocks (ba_id, kind, starts_at, ends_at, note) values (test.id('apt_ba2'), 'BLOCKED', test.apt_at('10:30', 4), test.apt_at('12:30', 4), 'APT block');
select test.login('apt_dh');
select test.check((ba_contact_reassign(test.apt_contact('APT Reassign'), test.id('apt_ba2'), 'testing') ->> 'demosKept')::int = 1,
  'the new holder is busy: the demo stays with its presenter and the result says so');
reset role;
select test.check((select assigned_to from ba_demos where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ra')) = test.id('apt_ba1'), 'the demo was not moved onto a busy BA');
select test.check(exists (select 1 from ba_demo_events e where e.demo_id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'ra') and e.kind = 'REASSIGN_KEPT'), 'the exception is recorded');
select test.check((select assigned_to from ba_contacts where id = test.apt_contact('APT Reassign')) = test.id('apt_ba2'), 'the hand-over itself moved');
delete from ba_availability_blocks where ba_id = test.id('apt_ba2') and note = 'APT block' and starts_at = test.apt_at('10:30', 4);
select test.login('apt_dh');
select ba_contact_reassign(test.apt_contact('APT Returning Busy'), test.id('apt_ba3'), 'testing');
reset role;
select test.check((select assigned_to from ba_demos where id = (select (v::jsonb ->> 'id')::uuid from apt where k = 'retb')) = test.id('apt_ba2'),
  'a demo an alternate presents is not moved by reassigning the relationship');
select test.login('apt_dh2');
select test.must_fail($$select ba_contact_reassign(test.apt_contact('APT Reassign'), test.id('apt_bax'), null)$$, 'another department''s head cannot reassign', 'not found');

\echo '   a Crocodial call-only import wakes the pages of the client''s Business Associate'
reset role;
insert into crocodial_connections (name) select 'APT connection' where not exists (select 1 from crocodial_connections where name = 'APT connection');
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status)
select (select id from crocodial_connections where name = 'APT connection'), 990001, test.apt_lead('APT Legacy'), 'LINKED';
update ba_contacts set updated_at = now() - interval '1 day' where lead_id in (test.apt_lead('APT Legacy'), test.apt_lead('APT New'));
insert into crocodial_ext_calls (connection_id, external_id, lead_ext, call_type, call_at, duration_seconds, connected)
values ((select id from crocodial_connections where name = 'APT connection'), 99000101, 990001, 'outgoing', now(), 60, true)
on conflict (connection_id, external_id) do update set duration_seconds = 61;
select test.check((select updated_at from ba_contacts where lead_id = test.apt_lead('APT Legacy')) > now() - interval '1 minute', 'the linked client''s hand-over is touched (Realtime)');
select test.check((select updated_at from ba_contacts where lead_id = test.apt_lead('APT New')) < now() - interval '1 hour', 'no other client is touched');

\echo '=== APPOINTO HYBRID ALLOCATION TESTS PASSED ==='

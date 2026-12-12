-- =============================================================================
-- Telecaller hand-over details (migration 20270425000100; docs/BA_TELECALLER_INTEGRATION.md Part 2, P2 to P4):
-- the lead's city and type of business come back to the Telecaller, and once a lead is with a Business Associate its Telecaller can add
-- the website, Instagram link and requirements the BA's research reads, without replacing what the BA wrote.
-- Own department (thd) and people; synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 161. Telecaller hand-over details'
reset role;
\i supabase/migrations/20270425000100_telecaller_handover_details.sql
\i supabase/migrations/20270425000100_telecaller_handover_details.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('thd', 'THD Details') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'thd' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.thd_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('thd') and t.name = 'Sales' $$;
create or replace function test.thd_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'THD ' || p_name), p_meta);
  end if;
end $$;
select test.thd_user('thd_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('thd'), 'provisioned_head_division', 'SALES'));
select test.thd_user('thd_tl', jsonb_build_object('provisioned_by', test.id('thd_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.thd_team()));
select test.thd_user('thd_tc', jsonb_build_object('provisioned_by', test.id('thd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.thd_team()));
select test.thd_user('thd_tc2', jsonb_build_object('provisioned_by', test.id('thd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.thd_team()));
select test.thd_user('thd_ba', jsonb_build_object('provisioned_by', test.id('thd_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.thd_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'thd%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('thd_tc'), test.id('thd_tc2'));
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('thd_ba');
-- a clean slate for a rerun
set session_replication_role = replica;
delete from notifications where recipient_id in (select id from test.users where name like 'thd%');
delete from ba_contacts where lead_id in (select id from customers where name like 'THD %');
delete from customers where name like 'THD %';
delete from telecaller_ba_links where telecaller_id in (select id from test.users where name like 'thd%');
set session_replication_role = origin;
select code as thd_svc from crm_services where is_active order by sort_order limit 1 \gset
create or replace function test.thd_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
create or replace function test.thd_contact(p_name text) returns public.ba_contacts language sql stable security definer set search_path = '' as
  $$ select c.* from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
create or replace function test.thd_notes(p_who text, p_type text) returns integer language sql stable security definer set search_path = '' as
  $$ select count(*)::int from public.notifications where recipient_id = test.id(p_who) and type = p_type $$;
grant execute on function test.thd_lead(text), test.thd_contact(text), test.thd_notes(text, text) to authenticated;
set role authenticated;
select test.login('thd_dh');
select telecaller_ba_link_set(test.id('thd_tc'), test.id('thd_ba'));

\echo '   city and type of business come back with the lead'
select test.login('thd_tc');
select test.check((telecaller_lead_save(null, jsonb_build_object('name', 'THD Sweets Lead', 'company', 'THD Sweets', 'phone', '9822000001', 'city', 'Pune',
  'businessCategory', 'Restaurant / Food', 'leadSource', 'Cold Call'), array[:'thd_svc'], 'HOT', 'INTERESTED') ->> 'city') = 'Pune', 'a new lead returns its city');
select test.check((telecaller_lead_get(test.thd_lead('THD Sweets Lead')) ->> 'businessCategory') = 'Restaurant / Food', 'and its type of business');
select test.check((telecaller_lead_save(test.thd_lead('THD Sweets Lead'), jsonb_build_object('city', 'Mumbai'), null, 'HOT', 'INTERESTED') ->> 'city') = 'Mumbai'
  and (telecaller_lead_get(test.thd_lead('THD Sweets Lead')) ->> 'businessCategory') = 'Restaurant / Food', 'an edit of the city keeps the type of business');
select test.check(telecaller_lead_get(test.thd_lead('THD Sweets Lead')) -> 'converted' is not null, 'the linked Telecaller''s lead is already with the Business Associate');

\echo '   the Business Associate''s own profile and requirements'
select test.login('thd_ba');
select ba_contact_update((test.thd_contact('THD Sweets Lead')).id, jsonb_build_object('profile', jsonb_build_object('industry', 'Sweets'), 'requirements', 'Wants online orders'));

\echo '   the Telecaller adds the website, Instagram link and requirements'
select test.login('thd_tc');
select test.check((telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), 'https://thdsweets.example', 'https://instagram.com/thdsweets', 'Needs a catalogue on WhatsApp') -> 'saved')
  = '["website", "instagram", "requirements"]'::jsonb, 'all three are saved');
reset role;
select test.check((test.thd_contact('THD Sweets Lead')).profile ->> 'website' = 'https://thdsweets.example', 'the website is in the BA client''s profile, where the research reads it');
select test.check((test.thd_contact('THD Sweets Lead')).profile ->> 'industry' = 'Sweets', 'the BA''s other profile fields stay');
select test.check((test.thd_contact('THD Sweets Lead')).profile ->> 'digitalPresence' = 'Instagram: https://instagram.com/thdsweets', 'the Instagram link is in the digital presence');
select test.check((test.thd_contact('THD Sweets Lead')).requirements like 'Wants online orders%From THD thd_tc (Telecaller): Needs a catalogue on WhatsApp', 'the requirements are added after the BA''s own');
select test.check(test.thd_notes('thd_ba', 'BA_CONTACT_DETAILS_ADDED') = 1, 'the Business Associate is told once');
select test.check((select count(*) from ba_contact_events where contact_id = (test.thd_contact('THD Sweets Lead')).id and kind = 'REQUIREMENTS' and note like 'THD thd_tc added%') = 1, 'and the client''s history says who added what');
select test.check((select stage from ba_contacts where id = (test.thd_contact('THD Sweets Lead')).id) = (test.thd_contact('THD Sweets Lead')).stage, 'the stage is not touched');
set role authenticated;

\echo '   sending the same again changes nothing; the Business Associate''s website stays'
select test.login('thd_tc');
select test.check((telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), 'https://thdsweets.example/', '@thdsweets', 'Needs a catalogue on WhatsApp') -> 'saved') = '[]'::jsonb,
  'a retry saves nothing twice');
select test.check((telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), 'https://other.example', null, null) -> 'kept') = '["website"]'::jsonb,
  'a different website does not replace the one the client already has');
reset role;
select test.check((test.thd_contact('THD Sweets Lead')).profile ->> 'website' = 'https://thdsweets.example', 'the website is unchanged');
select test.check(test.thd_notes('thd_ba', 'BA_CONTACT_DETAILS_ADDED') = 1, 'and the Business Associate is not told again');
set role authenticated;

\echo '   refusals'
select test.must_fail($$select telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'))$$, 'nothing to send is refused', 'VALIDATION_ERROR');
select test.must_fail($$select telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), 'not a website')$$, 'a website that is not an address is refused', 'full address');
select test.must_fail($$select telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), null, 'https://example.com/thd')$$, 'an Instagram link must be instagram.com', 'Instagram');
select test.login('thd_tc2');
select test.must_fail($$select telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), 'https://x.example')$$, 'another Telecaller''s lead is not found', 'NOT_FOUND');
select telecaller_lead_save(null, jsonb_build_object('name', 'THD Unlinked Lead', 'company', 'THD Unlinked', 'phone', '9822000002', 'leadSource', 'Cold Call'), array[:'thd_svc'], 'COLD', 'CONTACTED');
select test.must_fail($$select telecaller_lead_handover_details(test.thd_lead('THD Unlinked Lead'), 'https://x.example')$$, 'a lead not yet handed over is refused', 'Hand this lead over');
select test.login('thd_ba');
select test.must_fail($$select telecaller_lead_handover_details(test.thd_lead('THD Sweets Lead'), 'https://x.example')$$, 'a Business Associate cannot use the Telecaller''s function', 'FORBIDDEN');
\echo '=== TELECALLER HAND-OVER DETAILS CHECKS PASSED ==='
reset role;

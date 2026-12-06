-- =============================================================================
-- Hand-overs go to Business Associates only (migration 20270411000200; design
-- docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.5).
-- A Sales Executive (Sales Team Member with no Sales role) is no longer picked, offered, linked or accepted as the person a
-- Telecaller hand-over goes to; they keep the Business Associate functions on what they already hold, and managers see those
-- hand-overs to move them. Unified (International / Reseller) members keep today's rule.
-- Own departments (bhe, bhe-s, bhe-u) and people; synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 170. Hand-overs go to Business Associates only'
reset role;
\i supabase/migrations/20270411000200_ba_handover_business_associates_only.sql
\i supabase/migrations/20270411000200_ba_handover_business_associates_only.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('bhe', 'BHE Sales'), ('bhe-s', 'BHE Support') on conflict (slug) do nothing;
insert into departments (slug, name, unified_sales_support) values ('bhe-u', 'BHE Unified', true) on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, x.name, x.division::team_division from departments d,
         (values ('bhe', 'Sales One', 'SALES'), ('bhe', 'Sales Two', 'SALES'), ('bhe-s', 'Support', 'SUPPORT'), ('bhe-u', 'Unified', 'GENERAL')) x(slug, name, division)
   where d.slug = x.slug and not exists (select 1 from teams t where t.department_id = d.id and t.name = x.name);
create or replace function test.bhe_team(p_slug text, p_name text) returns uuid language sql stable as
  $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) and t.name = p_name $$;
create or replace function test.bhe_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'BHE ' || p_name), p_meta);
  end if;
end $$;
select test.bhe_user('bhe_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('bhe'), 'provisioned_head_division', 'SALES'));
select test.bhe_user('bhe_tl', jsonb_build_object('provisioned_by', test.id('bhe_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.bhe_team('bhe', 'Sales One')));
select test.bhe_user('bhe_tl2', jsonb_build_object('provisioned_by', test.id('bhe_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.bhe_team('bhe', 'Sales Two')));
select test.bhe_user('bhe_tc', jsonb_build_object('provisioned_by', test.id('bhe_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.bhe_team('bhe', 'Sales One')));
select test.bhe_user('bhe_ba', jsonb_build_object('provisioned_by', test.id('bhe_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.bhe_team('bhe', 'Sales One')));
select test.bhe_user('bhe_se', jsonb_build_object('provisioned_by', test.id('bhe_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.bhe_team('bhe', 'Sales One')));
select test.bhe_user('bhe_se2', jsonb_build_object('provisioned_by', test.id('bhe_tl2'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.bhe_team('bhe', 'Sales Two')));
select test.bhe_user('bhe_sup', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('bhe-s'), 'provisioned_head_division', 'SUPPORT'));
select test.bhe_user('bhe_um', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.bhe_team('bhe-u', 'Unified')));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'bhe%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('bhe_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id = test.id('bhe_ba');
-- a clean slate for a rerun
set session_replication_role = replica;
delete from notifications where recipient_id in (select id from test.users where name like 'bhe%');
delete from ba_contacts where lead_id in (select id from customers where name like 'BHE %');
delete from customers where name like 'BHE %';
delete from telecaller_ba_links where telecaller_id in (select id from test.users where name like 'bhe%');
set session_replication_role = origin;
select code as bhe_svc from crm_services where is_active order by sort_order limit 1 \gset
create or replace function test.bhe_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
create or replace function test.bhe_contact(p_name text) returns uuid language sql stable security definer set search_path = '' as
  $$ select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
grant execute on function test.bhe_lead(text), test.bhe_contact(text) to authenticated;

\echo '   who can receive a hand-over'
select test.check(private.ba_handover_eligible(test.id('bhe_ba')), 'a Business Associate can receive hand-overs');
select test.check(not private.ba_handover_eligible(test.id('bhe_se')), 'a Sales Executive cannot');
select test.check(not private.ba_handover_eligible(test.id('bhe_tc')), 'a Telecaller cannot');
select test.check(private.ba_handover_eligible(test.id('bhe_um')), 'a member of a unified (International / Reseller) team still can');
select test.check(private.ba_eligible(test.id('bhe_se')), 'a Sales Executive keeps the Business Associate functions (ba_eligible is unchanged)');

\echo '   the Telecaller hands over'
set role authenticated;
select test.login('bhe_tc');
select telecaller_lead_save(null, jsonb_build_object('name', 'BHE One', 'company', 'BHE One Co', 'phone', '9812000001', 'leadSource', 'Referral'), array[:'bhe_svc'], 'HOT', 'INTERESTED');
select telecaller_lead_save(null, jsonb_build_object('name', 'BHE Two', 'company', 'BHE Two Co', 'phone', '9812000002', 'leadSource', 'Referral'), array[:'bhe_svc'], 'HOT', 'INTERESTED');
select telecaller_lead_save(null, jsonb_build_object('name', 'BHE Held', 'company', 'BHE Held Co', 'phone', '9812000003', 'leadSource', 'Referral'), array[:'bhe_svc'], 'HOT', 'INTERESTED');
select telecaller_lead_save(null, jsonb_build_object('name', 'BHE Done', 'company', 'BHE Done Co', 'phone', '9812000004', 'leadSource', 'Referral'), array[:'bhe_svc'], 'HOT', 'INTERESTED');
select telecaller_lead_save(null, jsonb_build_object('name', 'BHE Other', 'company', 'BHE Other Co', 'phone', '9812000005', 'leadSource', 'Referral'), array[:'bhe_svc'], 'HOT', 'INTERESTED');
select test.must_fail($$select telecaller_lead_convert(test.bhe_lead('BHE One'), test.id('bhe_se'), null)$$, 'a Telecaller cannot hand a lead to a Sales Executive', 'Business Associate');
select test.check((telecaller_lead_convert(test.bhe_lead('BHE Two'), null, null) ->> 'assignedTo')::uuid = test.id('bhe_ba'), 'without a choice the Business Associate gets it');
select test.check(not exists (select 1 from jsonb_array_elements(ba_assignees()) x where (x ->> 'id')::uuid = test.id('bhe_se')), 'the Telecaller''s list of people to hand to leaves Sales Executives out');
select test.check(exists (select 1 from jsonb_array_elements(ba_assignees()) x where (x ->> 'id')::uuid = test.id('bhe_ba')), 'and keeps the Business Associate');

\echo '   links'
select test.login('bhe_dh');
select test.must_fail($$select telecaller_ba_link_set(test.id('bhe_tc'), test.id('bhe_se'))$$, 'a Telecaller cannot be linked to a Sales Executive', 'Business Associate');
reset role;
-- a link made under the old rule
insert into telecaller_ba_links (telecaller_id, ba_id, department_id, set_by) values (test.id('bhe_tc'), test.id('bhe_se'), test.dept('bhe'), test.id('bhe_dh'))
  on conflict (telecaller_id) do update set ba_id = excluded.ba_id;
select test.check(private.ba_pick_for(test.id('bhe_tc'), false) is null, 'an old link to a Sales Executive is no longer used');
select test.check(private.ba_pick_for(test.id('bhe_tc'), true) = test.id('bhe_ba'), 'with a fallback the department''s Business Associate is picked instead');
delete from telecaller_ba_links where telecaller_id = test.id('bhe_tc');

\echo '   hand-overs a Sales Executive already holds'
-- made under the old rule: one open in team one, one completed, one open in team two
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by, stage)
values (test.bhe_lead('BHE Held'), test.dept('bhe'), test.bhe_team('bhe', 'Sales One'), test.id('bhe_tc'), test.id('bhe_se'), test.id('bhe_tc'), 'NEW'),
       (test.bhe_lead('BHE Done'), test.dept('bhe'), test.bhe_team('bhe', 'Sales One'), test.id('bhe_tc'), test.id('bhe_se'), test.id('bhe_tc'), 'COMPLETED'),
       (test.bhe_lead('BHE Other'), test.dept('bhe'), test.bhe_team('bhe', 'Sales Two'), test.id('bhe_tc'), test.id('bhe_se2'), test.id('bhe_tc'), 'IN_PROGRESS');
set role authenticated;
select test.login('bhe_se');
select test.check((ba_contacts_list() ->> 'total')::int = 2, 'the Sales Executive still sees the hand-overs they hold');
select test.check((ba_contact_update(test.bhe_contact('BHE Held'), '{"requirements":"Needs a catalogue"}') ->> 'requirements') = 'Needs a catalogue', 'and still works them');
select test.must_fail($$select ba_contacts_held_by_sales_executives()$$, 'a Sales Executive cannot list held hand-overs', 'FORBIDDEN');
select test.login('bhe_tc');
select test.must_fail($$select ba_contacts_held_by_sales_executives()$$, 'nor can a Telecaller', 'FORBIDDEN');
select test.login('bhe_ba');
select test.must_fail($$select ba_contacts_held_by_sales_executives()$$, 'nor a Business Associate', 'FORBIDDEN');
select test.login('bhe_sup');
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 0, 'a head of another department sees none');
select test.login('bhe_tl');
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 1, 'a Team Lead sees only their team''s open one');
select test.check(exists (select 1 from jsonb_array_elements(ba_assignees()) x where (x ->> 'id')::uuid = test.id('bhe_ba')), 'a Team Lead can list their team''s Business Associates to reassign to');
select test.check(not exists (select 1 from jsonb_array_elements(ba_assignees()) x where (x ->> 'id')::uuid = test.id('bhe_se')), 'but not a Sales Executive');
select test.login('bhe_tl2');
select test.check(jsonb_array_length(ba_assignees()) = 0, 'a Team Lead whose team has no Business Associate gets nobody');
select test.login('bhe_dh');
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 2, 'the Department Head sees both open ones of the department, not the completed one');
select test.check((select x ->> 'holderName' from jsonb_array_elements(ba_contacts_held_by_sales_executives()) x where x ->> 'leadName' = 'BHE Held') = 'BHE bhe_se',
  'each row names the holder and the lead');
select test.must_fail($$select ba_contact_reassign(test.bhe_contact('BHE Held'), test.id('bhe_se2'), null)$$, 'a hand-over cannot be reassigned to a Sales Executive', 'Business Associate');
select test.check((ba_contact_reassign(test.bhe_contact('BHE Held'), test.id('bhe_ba'), 'Sales Executives no longer give demos') ->> 'assignedTo')::uuid = test.id('bhe_ba'),
  'the Department Head moves it to a Business Associate');
select test.check(jsonb_array_length(ba_contacts_held_by_sales_executives()) = 1, 'and it leaves the list');
reset role;

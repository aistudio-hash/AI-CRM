-- =============================================================================
-- Quick field lead capture and CEO field-lead assignment (migration 20270412000100; design
-- docs/superpowers/specs/2026-12-06-field-lead-quick-capture-design.md).
-- Field staff save a lead with name, business, mobile, a photo of the card or banner and the location (or why there is none); no service
-- needed until Potential. The CEO assigns field leads to Telecallers in the Sales departments they run. Own departments (fq, fq2, fqs);
-- synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 171. Quick field lead capture and CEO field-lead assignment'
reset role;
\i supabase/migrations/20270412000100_field_lead_quick_capture_and_ceo_assign.sql
\i supabase/migrations/20270412000100_field_lead_quick_capture_and_ceo_assign.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('fq', 'FQ Sales'), ('fq2', 'FQ Other'), ('fqs', 'FQ Support') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, x.name, x.division::team_division from departments d,
         (values ('fq', 'Sales', 'SALES'), ('fq2', 'Sales', 'SALES'), ('fqs', 'Support', 'SUPPORT')) x(slug, name, division)
   where d.slug = x.slug and not exists (select 1 from teams t where t.department_id = d.id and t.name = x.name);
create or replace function test.fq_team(p_slug text) returns uuid language sql stable as
  $$ select t.id from public.teams t where t.department_id = test.dept(p_slug) order by t.name limit 1 $$;
create or replace function test.fq_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'FQ ' || p_name), p_meta);
  end if;
end $$;
select test.fq_user('fq_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('fq'), 'provisioned_head_division', 'SALES'));
select test.fq_user('fq_tl', jsonb_build_object('provisioned_by', test.id('fq_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.fq_team('fq')));
select test.fq_user('fq_se', jsonb_build_object('provisioned_by', test.id('fq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.fq_team('fq')));
select test.fq_user('fq_se2', jsonb_build_object('provisioned_by', test.id('fq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.fq_team('fq')));
select test.fq_user('fq_tc', jsonb_build_object('provisioned_by', test.id('fq_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.fq_team('fq')));
select test.fq_user('fq_tc2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.fq_team('fq2')));
select test.fq_user('fq_sup', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.fq_team('fqs')));
-- the CEOs: one runs FQ Sales (Sales function), one runs only FQ Other, one runs FQ Sales as its Support CEO
select test.fq_user('fq_ceo', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('fq2'), 'provisioned_operations_head', true));
select test.fq_user('fq_ceo2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('fq2'), 'provisioned_operations_head', true));
select test.fq_user('fq_ceo_sup', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('fq2'), 'provisioned_operations_head', true));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'fq%');
update profiles set sales_sub_role = 'TELECALLER' where id in (test.id('fq_tc'), test.id('fq_tc2'));
update profiles set is_operations_head = true where id in (test.id('fq_ceo'), test.id('fq_ceo2'), test.id('fq_ceo_sup'));
insert into operations_head_departments (profile_id, department_id, division) values
  (test.id('fq_ceo'), test.dept('fq'), 'SALES'), (test.id('fq_ceo2'), test.dept('fq2'), 'SALES'), (test.id('fq_ceo_sup'), test.dept('fq'), 'SUPPORT')
  on conflict (profile_id, department_id) do update set division = excluded.division;
-- a clean slate for a rerun
set session_replication_role = replica;
delete from notifications where recipient_id in (select id from test.users where name like 'fq%');
delete from field_lead_captures where lead_id in (select id from customers where name like 'FQ %');
delete from field_lead_photos where uploader_id in (select id from test.users where name like 'fq%');
delete from field_visit_lead_routes where lead_id in (select id from customers where name like 'FQ %');
delete from lead_create_requests where created_by in (select id from test.users where name like 'fq%');
delete from customers where name like 'FQ %';
set session_replication_role = origin;
select code as fq_svc from crm_services where is_active order by sort_order limit 1 \gset
create or replace function test.fq_lead(p_name text) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.customers where name = p_name $$;
grant execute on function test.fq_lead(text) to authenticated;
set role authenticated;

\echo '   a photo first'
select test.login('fq_se');
select (field_lead_photo_begin('card.jpg', 'image/jpeg', 120000)).id as fq_p1 \gset
select test.must_fail($$select field_lead_photo_begin('card.gif', 'image/gif', 1000)$$, 'only PNG, JPEG or WebP photos', 'PNG, JPEG or WebP');
select test.must_fail($$select field_lead_photo_begin('big.jpg', 'image/jpeg', 6000000)$$, 'at most 5 MB', '5 MB');
select test.must_fail(format($$select field_lead_quick_create('{"name":"FQ Ravi","company":"FQ Ravi Sweets","phone":"9813000001"}', null, gen_random_uuid(), %L, '{"status":"CAPTURED","latitude":18.52,"longitude":73.85,"accuracyM":20}')$$, :'fq_p1'),
  'a photo that has not finished uploading cannot be used', 'photo');
select field_lead_photo_complete(:'fq_p1', 120000, 'etag-1');

\echo '   the quick lead'
select gen_random_uuid() as fq_req \gset
select test.must_fail(format($$select field_lead_quick_create('{"company":"FQ Co","phone":"9813000001"}', null, gen_random_uuid(), %L, '{"status":"UNAVAILABLE","reason":"denied"}')$$, :'fq_p1'), 'the customer name is required', 'name');
select test.must_fail(format($$select field_lead_quick_create('{"name":"FQ Ravi","phone":"9813000001"}', null, gen_random_uuid(), %L, '{"status":"UNAVAILABLE","reason":"denied"}')$$, :'fq_p1'), 'the business name is required', 'business');
select test.must_fail(format($$select field_lead_quick_create('{"name":"FQ Ravi","company":"FQ Ravi Sweets"}', null, gen_random_uuid(), %L, '{"status":"UNAVAILABLE","reason":"denied"}')$$, :'fq_p1'), 'the mobile number is required', 'mobile');
select test.must_fail($$select field_lead_quick_create('{"name":"FQ Ravi","company":"FQ Ravi Sweets","phone":"9813000001"}', null, gen_random_uuid(), null, '{"status":"UNAVAILABLE","reason":"denied"}')$$, 'the photo is required', 'photo');
select test.must_fail(format($$select field_lead_quick_create('{"name":"FQ Ravi","company":"FQ Ravi Sweets","phone":"9813000001"}', null, gen_random_uuid(), %L, null)$$, :'fq_p1'), 'the location (or why there is none) is required', 'location');
select test.check((field_lead_quick_create('{"name":"FQ Ravi","company":"FQ Ravi Sweets","phone":"9813000001","notes":"Met at the shop"}', null, :'fq_req', :'fq_p1',
  '{"status":"CAPTURED","latitude":18.52,"longitude":73.85,"accuracyM":20}') ->> 'existing') = 'false', 'a Sales Executive saves a lead with name, business, mobile, photo and location, without a service');
select test.check((field_lead_quick_create('{"name":"FQ Ravi","company":"FQ Ravi Sweets","phone":"9813000001"}', null, :'fq_req', :'fq_p1',
  '{"status":"CAPTURED","latitude":18.52,"longitude":73.85,"accuracyM":20}') ->> 'existing') = 'true', 'the same request again (a retry, a double tap) returns the same lead');
reset role;
select test.check((select count(*) = 1 from customers where name = 'FQ Ravi'), 'only one lead exists');
select test.check((select lead_source = 'Field visit' and created_by = test.id('fq_se') and owner_id = test.id('fq_se') and lifecycle_stage = 'LEAD' from customers where name = 'FQ Ravi'),
  'the source is Field visit; the creator and owner are the Sales Executive');
select test.check((select status = 'PENDING' from field_visit_lead_routes where lead_id = test.fq_lead('FQ Ravi')), 'it waits in the Pending Assignment queue');
select test.check((select location_status = 'CAPTURED' and latitude = 18.52 and photo_id = :'fq_p1' from field_lead_captures where lead_id = test.fq_lead('FQ Ravi')), 'its photo and location are kept with it');
set role authenticated;
select test.login('fq_se');
select (field_lead_photo_begin('banner.jpg', 'image/jpeg', 90000)).id as fq_p2 \gset
select field_lead_photo_complete(:'fq_p2', 90000, null);
select test.must_fail(format($$select field_lead_quick_create('{"name":"FQ Other","company":"FQ Other Co","phone":"9813000002"}', null, gen_random_uuid(), %L, '{"status":"UNAVAILABLE","reason":"denied"}')$$, :'fq_p1'),
  'a photo belongs to one lead only', 'photo');
select test.check((field_lead_quick_create('{"name":"FQ Asha","company":"FQ Asha Stores","phone":"9813000003"}', array[:'fq_svc'], gen_random_uuid(), :'fq_p2',
  '{"status":"UNAVAILABLE","reason":"The location permission was refused"}') ->> 'existing') = 'false', 'without a location the lead still saves, marked "not available" with the reason');
reset role;
select test.check((select location_status = 'UNAVAILABLE' and latitude is null and location_note = 'The location permission was refused' from field_lead_captures where lead_id = test.fq_lead('FQ Asha')), 'the reason is kept');
set role authenticated;
select test.login('fq_se2');
select test.must_fail(format($$select field_lead_quick_create('{"name":"FQ Steal","company":"FQ Steal Co","phone":"9813000004"}', null, gen_random_uuid(), %L, '{"status":"UNAVAILABLE","reason":"x"}')$$, :'fq_p2'),
  'another person cannot use someone else''s photo', 'photo');
select test.login('fq_tl');
select test.must_fail($$select field_lead_photo_begin('card.jpg', 'image/jpeg', 1000)$$, 'a Team Lead is not field staff', 'FORBIDDEN');
select test.login('fq_sup');
select test.must_fail($$select field_lead_photo_begin('card.jpg', 'image/jpeg', 1000)$$, 'nor is a Support member', 'FORBIDDEN');

\echo '   no Potential without a service'
select test.login('fq_se');
select test.must_fail(format($$select move_customer_to_potential(%L, 5000, current_date + 7)$$, test.fq_lead('FQ Ravi')), 'a quick lead without a service cannot move to Potential', 'service');

\echo '   leads I added'
select test.check((field_lead_my_added('ALL', 1, 20) ->> 'total')::int = 2 and (field_lead_my_added('PENDING', 1, 20) ->> 'total')::int = 2, 'the Sales Executive sees the two leads they added, both waiting');
select test.login('fq_se2');
select test.check((field_lead_my_added('ALL', 1, 20) ->> 'total')::int = 0, 'another person sees none of them');

\echo '   the CEO assigns'
select test.login('fq_ceo');
select test.check((field_visit_lead_queue('PENDING', null, 1, 20) ->> 'total')::int = 2, 'the CEO who runs FQ Sales sees its waiting field leads');
select test.check(exists (select 1 from jsonb_array_elements(field_visit_lead_telecallers(test.fq_lead('FQ Ravi'))) x where (x ->> 'id')::uuid = test.id('fq_tc')), 'and the department''s Telecallers');
select test.check(not exists (select 1 from jsonb_array_elements(field_visit_lead_telecallers(test.fq_lead('FQ Ravi'))) x where (x ->> 'id')::uuid = test.id('fq_tc2')), 'not another department''s');
select test.must_fail(format($$select field_visit_lead_assign(%L, %L, null)$$, test.fq_lead('FQ Ravi'), test.id('fq_tc2')), 'the CEO cannot give it to another department''s Telecaller', 'Telecaller');
select test.check((field_visit_lead_assign(test.fq_lead('FQ Ravi'), test.id('fq_tc'), 'Call before noon') ->> 'changed') = 'true', 'the CEO assigns it to a Telecaller of the department');
reset role;
select test.check((select owner_id = test.id('fq_tc') and created_by = test.id('fq_se') from customers where name = 'FQ Ravi'), 'the Telecaller owns it; the Sales Executive stays its creator');
select test.check((select assigned_by = test.id('fq_ceo') from field_visit_lead_routes where lead_id = test.fq_lead('FQ Ravi')), 'the route records who assigned it');
select test.check(exists (select 1 from audit_logs where action = 'FIELD_VISIT_LEAD_ASSIGNED_TO_TELECALLER' and entity_id = test.fq_lead('FQ Ravi')), 'and it is audited');
set role authenticated;
select test.login('fq_ceo2');
select test.check((field_visit_lead_queue('ALL', null, 1, 20) ->> 'total')::int = 0, 'a CEO who does not run FQ Sales sees none of its leads');
select test.must_fail(format($$select field_visit_lead_assign(%L, %L, null)$$, test.fq_lead('FQ Asha'), test.id('fq_tc')), 'and cannot assign them', 'not found');
select test.login('fq_ceo_sup');
select test.check((field_visit_lead_queue('ALL', null, 1, 20) ->> 'total')::int = 0, 'a CEO who runs FQ Sales only as its Support CEO sees none');
select test.login('fq_dh');
select test.check((field_visit_lead_queue('ALL', null, 1, 20) ->> 'total')::int = 2, 'the Department Head still sees both (one assigned, one waiting)');
select test.check((field_visit_lead_assign(test.fq_lead('FQ Asha'), test.id('fq_tc'), null) ->> 'changed') = 'true', 'and still assigns');
select test.login('fq_tl');
select test.must_fail($$select field_visit_lead_queue('ALL', null, 1, 20)$$, 'a Team Lead still cannot', 'FORBIDDEN');
select test.login('fq_se');
select test.check((field_lead_my_added('ASSIGNED', 1, 20) ->> 'total')::int = 2, 'the creator sees both assigned now');

\echo '   the photo'
select test.check((field_lead_photo_download(test.fq_lead('FQ Ravi'))).id = :'fq_p1', 'the creator opens the photo');
select test.login('fq_ceo');
select test.check((field_lead_photo_download(test.fq_lead('FQ Ravi'))).id = :'fq_p1', 'the CEO who runs the department opens it');
select test.login('fq_tc');
select test.check((field_lead_photo_download(test.fq_lead('FQ Ravi'))).id = :'fq_p1', 'the Telecaller who owns the lead opens it');
select test.login('fq_se2');
select test.must_fail(format($$select field_lead_photo_download(%L)$$, test.fq_lead('FQ Ravi')), 'another Sales Executive cannot', 'not found');
select test.login('fq_ceo2');
select test.must_fail(format($$select field_lead_photo_download(%L)$$, test.fq_lead('FQ Ravi')), 'nor a CEO of another department', 'not found');
reset role;
select test.check(exists (select 1 from audit_logs where action = 'FIELD_LEAD_PHOTO_VIEWED' and entity_id = test.fq_lead('FQ Ravi')), 'viewing the photo is audited');

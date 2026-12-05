-- =============================================================================
-- SALES-009 (one visit in progress per employee) and SALES-006 (location + photo before a visit is completed), migration 20270404000100.
-- Reuses the Sales suite users (sh_ba, sh_tc, th_wab, tm_a, ba_x). Runs after the Field Visit suites.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- SALES-009 / SALES-006: one active visit, and the proof of a visit'
reset role;
\i supabase/migrations/20270404000100_field_visit_single_active_and_proof.sql
\i supabase/migrations/20270404000100_field_visit_single_active_and_proof.sql
delete from customers where name like 'FVP %';
update profiles set manager_id = test.id('th_wab') where id = test.id('sh_ba');
create temp table fvp (k text primary key, v uuid);
grant all on fvp to authenticated;
create or replace function test.fvp_photo(p_visit uuid) returns uuid language plpgsql as $$
declare r public.lead_visit_photos;
begin
  r := public.field_visit_photo_begin(p_visit, 'proof.jpg', 'image/jpeg', 80000);
  perform public.field_visit_photo_complete(r.id, 80000, 'etag');
  return r.id;
end $$;
grant execute on function test.fvp_photo(uuid) to authenticated;

\echo '   the index and the migration run twice'
select test.check(exists (select 1 from pg_indexes where indexname = 'lead_visits_one_in_progress'), 'the one-in-progress index exists');
select test.check((select public = false from storage.buckets where id = 'field-visit-photos') is not false, 'the photo bucket is private');

set role authenticated;
select test.login('sh_ba');
insert into fvp select 'lead1', create_lead('{"name":"FVP Shop One","company":"FVP One Co","phone":"9811466601","leadSource":"Walk-in"}'::jsonb, test.svcs(1));
insert into fvp select 'lead2', create_lead('{"name":"FVP Shop Two","company":"FVP Two Co","phone":"9811466602","leadSource":"Walk-in"}'::jsonb, test.svcs(1));
insert into fvp select 'v1', (field_visit_schedule((select v from fvp where k = 'lead1'), test.today(), null, 'MG Road', 'First') ->> 'id')::uuid;
insert into fvp select 'v2', (field_visit_schedule((select v from fvp where k = 'lead2'), test.today(), null, 'FC Road', 'Second') ->> 'id')::uuid;
insert into fvp select 'v3', (field_visit_schedule((select v from fvp where k = 'lead2'), test.today() + 1, null, 'FC Road', 'Third') ->> 'id')::uuid;

\echo '   SALES-009: only one visit in progress'
select test.check((field_visit_start((select v from fvp where k = 'v1'), 18.5, 73.8, 10) ->> 'status') = 'IN_PROGRESS', 'the first visit starts');
select test.must_fail($$select field_visit_start((select v from fvp where k = 'v2'), 18.5, 73.8, 10)$$, 'a second visit cannot be started while one is in progress', 'already have a visit in progress');
select test.must_fail($$select field_visit_start((select v from fvp where k = 'v2'))$$, 'not even without a location', 'already have a visit in progress');
select test.check((field_visit_start((select v from fvp where k = 'v1'), 1, 1, 1) ->> 'checkinLat')::numeric = 18.5, 'starting the same visit again (a double click or a refresh) changes nothing');
select test.check((select count(*) = 1 from jsonb_array_elements(field_visit_list('OPEN', 'SCHEDULED') -> 'items') x where x ->> 'id' = (select v::text from fvp where k = 'v2')), 'the refused visit is still scheduled');
reset role;
select test.must_fail($$update lead_visits set status = 'IN_PROGRESS' where id = (select v from fvp where k = 'v2')$$, 'the database itself refuses a second visit in progress, whatever the caller', 'lead_visits_one_in_progress');
set role authenticated;
select test.login('sh_tc');
insert into fvp select 'lead_tc', create_lead('{"name":"FVP Shop Tc","company":"FVP Tc Co","phone":"9811466603","leadSource":"Walk-in"}'::jsonb, test.svcs(1));
insert into fvp select 'v_tc', (field_visit_schedule((select v from fvp where k = 'lead_tc'), test.today(), null, 'JM Road', 'Telecaller visit') ->> 'id')::uuid;
select test.check((field_visit_start((select v from fvp where k = 'v_tc'), 18.4, 73.7, 10) ->> 'status') = 'IN_PROGRESS', 'another employee is not blocked by it (the rule is per employee)');
select test.login('sh_ba');
select test.check((field_visit_cancel((select v from fvp where k = 'v1'), 'Plan changed') ->> 'status') = 'CANCELLED', 'cancelling the visit in progress frees the employee');
select test.check((field_visit_start((select v from fvp where k = 'v2'), 18.6, 73.9, 10) ->> 'status') = 'IN_PROGRESS', 'so the next visit can start');

\echo '   SALES-006: the proof of a visit'
select test.must_fail($$select field_visit_photo_begin((select v from fvp where k = 'v3'), 'a.jpg', 'image/jpeg', 1000)$$, 'a photo cannot be added to a visit that has not started', 'in progress');
select test.must_fail($$select field_visit_photo_begin((select v from fvp where k = 'v2'), 'a.pdf', 'application/pdf', 1000)$$, 'only images are accepted', 'PNG, JPEG or WebP');
select test.must_fail($$select field_visit_photo_begin((select v from fvp where k = 'v2'), 'a.jpg', 'image/jpeg', 6000000)$$, 'a photo over 5 MB is refused', '5 MB');
select test.must_fail($$select field_visit_photo_begin((select v from fvp where k = 'v2'), 'a.jpg', 'image/jpeg', 0)$$, 'an empty photo is refused', '5 MB');
select test.login('sh_tc');
select test.must_fail($$select field_visit_photo_begin((select v from fvp where k = 'v2'), 'a.jpg', 'image/jpeg', 1000)$$, 'nobody can add a photo to another person''s visit', 'not found');
select test.must_fail($$select field_visit_record_location((select v from fvp where k = 'v2'), 18.5, 73.8, 5)$$, 'nor a location', 'not found');
select test.login('tm_a');
select test.must_fail($$select field_visit_complete((select v from fvp where k = 'v2'), 'COMPLETED', 'x', null, null, null, null)$$, 'nor complete it', 'not found');
select test.login('sh_ba');
select test.must_fail($$select field_visit_complete((select v from fvp where k = 'v2'), 'COMPLETED', 'Met them', null, null, null, null)$$, 'no photo: the visit cannot be completed (even with the location)', 'Upload a photo');
select test.check((select count(*) = 1 from jsonb_array_elements(field_visit_list('OPEN', 'IN_PROGRESS') -> 'items') x where x ->> 'id' = (select v::text from fvp where k = 'v2')), 'it stays in progress, as a draft');
-- a photo that was booked but never finished uploading is not proof
select field_visit_photo_begin((select v from fvp where k = 'v2'), 'half.jpg', 'image/jpeg', 5000);
select test.must_fail($$select field_visit_complete((select v from fvp where k = 'v2'), 'COMPLETED', 'Met them', null, null, null, null)$$, 'an upload that did not finish does not count', 'Upload a photo');
insert into fvp select 'photo', test.fvp_photo((select v from fvp where k = 'v2'));
select test.check((select jsonb_array_length(x -> 'photos') = 1 from jsonb_array_elements(field_visit_list('OPEN', 'IN_PROGRESS') -> 'items') x where x ->> 'id' = (select v::text from fvp where k = 'v2')), 'the visit lists its finished photo only');
select test.check((field_visit_complete((select v from fvp where k = 'v2'), 'COMPLETED', 'Met them', null, null, null, null) ->> 'status') = 'COMPLETED', 'with the location and a photo the visit is completed');
select test.check((field_visit_start((select v from fvp where k = 'v3'), 18.5, 73.8, 10) ->> 'status') = 'IN_PROGRESS', 'a completed visit does not block the next one');
select test.must_fail($$select field_visit_complete((select v from fvp where k = 'v3'), 'COMPLETED', 'x', null, null, null, null)$$, 'the next visit needs its own photo', 'Upload a photo');
select test.check((select count(*) = 5 from (select test.fvp_photo((select v from fvp where k = 'v3')) from generate_series(1, 5)) s), 'five photos can be added');
select test.must_fail($$select field_visit_photo_begin((select v from fvp where k = 'v3'), 'six.jpg', 'image/jpeg', 1000)$$, 'but not a sixth', 'at most 5');

\echo '   a late location is not a check-in position (incentives pay on the check-in position)'
select test.login('sh_ba');
insert into fvp select 'lead3', create_lead('{"name":"FVP Shop Three","company":"FVP Three Co","phone":"9811466604","leadSource":"Walk-in"}'::jsonb, test.svcs(1));
insert into fvp select 'v4', (field_visit_schedule((select v from fvp where k = 'lead3'), test.today(), null, 'Road 4', 'Late location') ->> 'id')::uuid;
select field_visit_cancel((select v from fvp where k = 'v3'), 'free the employee');
select field_visit_start((select v from fvp where k = 'v4'));
select field_visit_record_location((select v from fvp where k = 'v4'), 18.7, 73.7, 30);
select test.fvp_photo((select v from fvp where k = 'v4'));
select test.check((field_visit_complete((select v from fvp where k = 'v4'), 'COMPLETED', 'Done', null, null, null, null) ->> 'status') = 'COMPLETED', 'a visit started without a location is completed once the location is added');
reset role;
select test.check((select not gps_captured and checkin_lat is null and proof_lat = 18.7 and proof_at is not null from lead_visits where id = (select v from fvp where k = 'v4')), 'the late position is kept apart from the check-in position');
select test.check((select count(*) = 0 from earnings e where e.event_ref = 'VISIT:' || (select v::text from fvp where k = 'v4')), 'and no visit incentive is earned for it');
set role authenticated;

\echo '   who may open a photo'
select test.check((field_visit_photo_download((select v from fvp where k = 'photo'))).file_name = 'proof.jpg', 'the employee opens their own photo');
select test.login('th_wab');
select test.check((field_visit_photo_download((select v from fvp where k = 'photo'))).file_name = 'proof.jpg', 'their Team Lead opens it too');
select test.login('sh_tc');
select test.must_fail($$select field_visit_photo_download((select v from fvp where k = 'photo'))$$, 'a colleague cannot open it', 'not found');
select test.login('ba_x');
select test.must_fail($$select field_visit_photo_download((select v from fvp where k = 'photo'))$$, 'nor another department', 'not found');
select test.must_fail($$select * from lead_visit_photos$$, 'the table has no direct access', 'permission denied');
reset role;
select test.check((select count(*) >= 2 from audit_logs where action = 'FIELD_VISIT_PHOTO_VIEWED'), 'opening a photo is audited');
select test.check((select count(*) = 0 from lead_visit_photos where status = 'READY' and storage_path not like (visit_id::text || '/%')), 'every photo is stored under its own visit');
delete from customers where name like 'FVP %';

-- =============================================================================
-- Attendance: office locations, pins confirmed by a second person, the distance rule (migration 20270411000100).
-- Reuses rls_test.sql's Super Admin ('sa') and HR Department Head ('hr_head'); makes its own HR assistant, recruiter and Sales member.
-- Safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Attendance: office locations and the geofence rule'
reset role;
-- the migration runs twice without error and without duplicating anything
\i supabase/migrations/20270411000100_attendance_office_locations.sql
\i supabase/migrations/20270411000100_attendance_office_locations.sql
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
-- an office's id for the tests (the table itself is not readable by the signed-in roles)
create or replace function test.office(p_code text) returns uuid language sql stable security definer set search_path = '' as $$
  select o.id from public.office_locations o where o.code = p_code $$;
create or replace function test.hist_count(p_code text, p_action text) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.office_location_history h join public.office_locations o on o.id = h.office_id where o.code = p_code and h.action = p_action $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

select test.check((select count(*) = 2 from office_locations where code in ('ULWE', 'PUNE')), 'the two offices are seeded once');
select test.check((select bool_and(pin_status = 'PENDING_VERIFICATION' and pin_method = 'PUBLIC_LISTING' and not active and pin_set_by is null
                                   and latitude is not null and verified_at is null)
                     from office_locations where code in ('ULWE', 'PUNE')), 'the seeded pins wait for confirmation and the offices are off');
select test.check((select count(*) = 1 from office_location_history h join office_locations o on o.id = h.office_id where o.code = 'ULWE'),
  'one history row per seeded office, even after running the migration twice');
select test.check((select geofence_mode = 'OFF' from attendance_settings), 'the geofence switch starts OFF');

\echo '   distance (haversine) and the verdict'
select test.check(private.geo_distance_m(18.975002, 73.028838, 18.975002, 73.028838) = 0, 'the same point is 0 m away');
-- one thousandth of a degree of latitude is about 111.2 m everywhere
select test.check(private.geo_distance_m(18.975, 73.0288, 18.976, 73.0288) between 111.0 and 111.4, '0.001 degree of latitude is about 111 m');
-- the two public listings of each office: 30 m and 15 m apart
select test.check(round(private.geo_distance_m(18.9750022, 73.0288381, 18.9747738, 73.0286948)) = 30, 'the two Ulwe listings are 30 m apart');
select test.check(round(private.geo_distance_m(18.703407, 73.686188, 18.703521, 73.686108)) = 15, 'the two Pune listings are 15 m apart');
select test.check(private.geo_distance_m(null, 73.0, 18.0, 73.0) is null, 'no distance without both points');
select test.check(private.geofence_verdict(20, 15, 100, 50) = 'WITHIN', '20 m away, accuracy 15 m: within');
select test.check(private.geofence_verdict(60, 40, 100, 50) = 'WITHIN', 'the exact boundary (60 + 40 = 100) is within');
select test.check(private.geofence_verdict(60, 45, 100, 50) = 'UNCERTAIN', '60 m away, accuracy 45 m: uncertain (could be 105 m)');
select test.check(private.geofence_verdict(160, 30, 100, 50) = 'OUTSIDE', '160 m away, accuracy 30 m: outside');
select test.check(private.geofence_verdict(10, 65, 100, 50) = 'LOW_ACCURACY', 'accuracy worse than 50 m: too imprecise to decide');
select test.check(private.geofence_verdict(400, 80, 100, 50) = 'OUTSIDE', 'clearly outside even with a poor reading');
select test.check(private.geofence_verdict(101, 0, 100, 50) = 'UNCERTAIN' or private.geofence_verdict(101, 0, 100, 50) = 'OUTSIDE',
  '101 m with a perfect reading is not within');
select test.check(private.geofence_verdict(101, 0, 100, 50) = 'OUTSIDE', '101 m with a perfect reading is outside');

\echo '   people'
select test.service();
select test.create_auth_user('ofc_hra', 'ofc.hra@example.com', '{"full_name":"OFC HR Assistant"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('hr', 'General')))
 where test.id('ofc_hra') is null;
select test.service();
select test.create_auth_user('ofc_rec', 'ofc.rec@example.com', '{"full_name":"OFC Recruiter"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('hr', 'General')))
 where test.id('ofc_rec') is null;
select test.service();
select test.create_auth_user('ofc_tm', 'ofc.tm@example.com', '{"full_name":"OFC Sales Member"}',
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
 where test.id('ofc_tm') is null;
reset role;
update profiles set status = 'ACTIVE' where id in (test.id('ofc_hra'), test.id('ofc_rec'), test.id('ofc_tm'));
update profiles set hr_sub_role = 'HR_RECRUITER' where id = test.id('ofc_rec');
-- a clean start for the offices this test makes
delete from office_locations where code like 'TST%';

\echo '   who may read'
set role authenticated;
select test.login('ofc_hra');
select test.check((select (x ->> 'canManage')::boolean = false and jsonb_array_length(x -> 'offices') >= 2 and x ->> 'geofenceMode' = 'OFF'
                     from (select office_locations_list() x) y), 'an HR assistant sees the offices but cannot change them');
select test.login('ofc_tm');
select test.must_fail($$select office_locations_list()$$, 'an ordinary employee cannot list offices', 'FORBIDDEN');
select test.must_fail($$select office_location_history(test.office('ULWE'))$$, 'nor read their history', 'FORBIDDEN');
select test.login('ofc_rec');
select test.must_fail($$select office_locations_list()$$, 'an HR recruiter cannot list offices', 'FORBIDDEN');
reset role;
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select test.must_fail($$select office_locations_list()$$, 'a visitor cannot list offices', 'permission denied');
reset role;
set role authenticated;
select test.must_fail($$select * from office_locations$$, 'the table cannot be read directly', 'permission denied');
select test.must_fail($$insert into office_locations (code, name) values ('TSTX', 'Direct insert')$$, 'nor written directly', 'permission denied');
select test.must_fail($$select * from office_location_history$$, 'nor the history', 'permission denied');

\echo '   who may write'
select test.login('ofc_hra');
select test.must_fail($$select office_location_save(null, 'TSTA', 'Test office', 'Somewhere', 'OFFICE', 100, 50, 30, null, null)$$,
  'an HR assistant cannot add an office', 'FORBIDDEN');
select test.must_fail($$select office_location_set_pin(test.office('ULWE'), 18.9, 73.0, 10, 'ON_SITE_CAPTURE', null)$$,
  'nor set a pin', 'FORBIDDEN');
select test.must_fail($$select office_location_verify(test.office('ULWE'), 'MAP_REVIEW', null, null, null, 'checked on the map')$$,
  'nor confirm one', 'FORBIDDEN');
select test.must_fail($$select office_location_set_active(test.office('ULWE'), true, 'switch it on')$$,
  'nor switch an office on', 'FORBIDDEN');
select test.login('ofc_tm');
select test.must_fail($$select office_location_save(null, 'TSTA', 'Test office', 'Somewhere', 'OFFICE', 100, 50, 30, null, null)$$,
  'an ordinary employee cannot add an office', 'FORBIDDEN');

\echo '   adding an office and checking its fields'
select test.login('hr_head');
select test.must_fail($$select office_location_save(null, 'tst a', 'Test office', '', 'OFFICE', 100, 50, 30, null, null)$$, 'a code with a space is refused', 'office code');
select test.must_fail($$select office_location_save(null, 'TSTA', 'T', '', 'OFFICE', 100, 50, 30, null, null)$$, 'a one-letter name is refused', 'office name');
select test.must_fail($$select office_location_save(null, 'TSTA', 'Test office', '', 'OFFICE', 10, 50, 30, null, null)$$, 'a 10 m radius is refused', 'radius');
select test.must_fail($$select office_location_save(null, 'TSTA', 'Test office', '', 'OFFICE', 100, 300, 30, null, null)$$, 'a 300 m uncertainty is refused', 'uncertainty');
select test.must_fail($$select office_location_save(null, 'TSTA', 'Test office', '', 'OFFICE', 100, 50, 60, null, null)$$,
  'a preferred accuracy above the uncertainty is refused', 'preferred accuracy');
select test.must_fail($$select office_location_save(null, 'TSTA', 'Test office', '', 'OFFICE', 100, 50, 30, '2027-02-01', '2027-01-01')$$,
  'an end date before the start is refused', 'end date');
select test.must_fail($$select office_location_save(null, 'ULWE', 'Another Ulwe', '', 'OFFICE', 100, 50, 30, null, null)$$, 'a code that exists is refused', 'already exists');
select test.check((select x ->> 'code' = 'TSTA' and x ->> 'pinStatus' = 'UNSET' and (x ->> 'active')::boolean = false and (x ->> 'radiusM')::int = 100
                     from (select office_location_save(null, 'tsta', 'Test office A', 'Plot 1, Test Road', 'OFFICE', 100, 50, 30, null, null) x) y),
  'the HR head adds an office (code upper-cased), with no pin, switched off');
select test.must_fail($$select office_location_set_active(test.office('TSTA'), true, 'switch it on')$$,
  'an office without a confirmed pin cannot be switched on', 'Confirm the map pin');
select test.must_fail($$select office_location_verify(test.office('TSTA'), 'MAP_REVIEW', null, null, null, 'checked on the map')$$,
  'a pin that does not exist cannot be confirmed', 'Set the map pin');
select test.must_fail($$select office_location_test(test.office('TSTA'), 18.9, 73.0, 10)$$,
  'nothing to test against without a pin', 'no map pin');
select test.must_fail($$select office_location_save(test.office('TSTA'), 'TSTB', 'Test office A', '', 'OFFICE', 100, 50, 30, null, null)$$,
  'the code cannot be changed', 'cannot be changed');

\echo '   setting the pin'
select test.must_fail($$select office_location_set_pin(test.office('TSTA'), 18.9, 73.0, 35, 'ON_SITE_CAPTURE', null)$$,
  'an on-site pin needs readings within 20 m', 'within 20 m');
select test.must_fail($$select office_location_set_pin(test.office('TSTA'), 0, 0, 5, 'ON_SITE_CAPTURE', null)$$,
  'the 0,0 position is refused', 'not valid');
select test.must_fail($$select office_location_set_pin(test.office('TSTA'), 95, 73.0, 5, 'ON_SITE_CAPTURE', null)$$,
  'impossible coordinates are refused', 'not valid');
select test.must_fail($$select office_location_set_pin(test.office('TSTA'), 18.9, 73.0, null, 'MAP_ADJUSTED', 'x')$$,
  'a map pin needs a note saying where it comes from', 'where this pin comes from');
select test.must_fail($$select office_location_set_pin(test.office('TSTA'), 18.9, 73.0, 5, 'GUESS', null)$$,
  'an unknown method is refused', 'how the pin was set');
select test.check((select x ->> 'pinStatus' = 'PENDING_VERIFICATION' and (x ->> 'latitude')::numeric = 18.950001 and (x ->> 'pinAccuracyM')::int = 12
                          and x ->> 'pinMethod' = 'ON_SITE_CAPTURE' and x -> 'pinSetBy' ->> 'id' = test.id('hr_head')::text
                     from (select office_location_set_pin(test.office('TSTA'), 18.9500012, 73.0300014, 12, 'ON_SITE_CAPTURE', null) x) y),
  'the HR head captures the pin on site (rounded to 6 decimals); it now waits for confirmation');
select test.check(test.hist_count('TSTA', 'PIN_SET') = 1,
  'the pin change is in the history');
select office_location_set_pin(test.office('TSTA'), 18.9500012, 73.0300014, 12, 'ON_SITE_CAPTURE', null);
select test.check(test.hist_count('TSTA', 'PIN_SET') = 1,
  'the same pin again (double click) changes nothing');
select test.must_fail($$select office_location_verify(test.office('TSTA'), 'MAP_REVIEW', null, null, null, 'I checked it myself')$$,
  'the person who set the pin cannot confirm it', 'cannot confirm it');

\echo '   testing a location against the pin (writes nothing)'
reset role;
create temp table ofc_hist as select count(*) n from office_location_history;
grant all on ofc_hist to authenticated;
set role authenticated;
select test.login('ofc_hra');
-- 0.0005 degree of latitude north of the pin: about 56 m
select test.check((select x ->> 'verdict' = 'WITHIN' and (x ->> 'distanceM')::int = 56
                     from (select office_location_test(test.office('TSTA'), 18.9505012, 73.0300014, 20) x) y),
  'an HR assistant tests a reading 56 m from the pin with 20 m accuracy: within');
select test.check((select x ->> 'verdict' = 'UNCERTAIN'
                     from (select office_location_test(test.office('TSTA'), 18.9505012, 73.0300014, 48) x) y),
  'the same place with 48 m accuracy: uncertain');
select test.check((select x ->> 'verdict' = 'OUTSIDE'
                     from (select office_location_test(test.office('TSTA'), 18.9520012, 73.0300014, 10) x) y),
  'about 222 m away: outside');
select test.must_fail($$select office_location_test(test.office('TSTA'), 18.95, 73.03, null)$$,
  'a test needs the reading''s accuracy', 'accuracy is required');
reset role;
select test.check((select n from ofc_hist) = (select count(*) from office_location_history), 'testing a location stores nothing');
drop table ofc_hist;

\echo '   confirming the pin (a second person)'
set role authenticated;
select test.login('sa');
select test.must_fail($$select office_location_verify(test.office('TSTA'), 'ON_SITE', 18.9520012, 73.0300014, 10, null)$$,
  'an on-site confirmation from 222 m away is refused', 'not inside the office radius');
select test.must_fail($$select office_location_verify(test.office('TSTA'), 'ON_SITE', 18.9505012, 73.0300014, 48, null)$$,
  'and one whose uncertainty crosses the boundary', 'not inside the office radius');
select test.must_fail($$select office_location_verify(test.office('TSTA'), 'MAP_REVIEW', null, null, null, 'ok')$$,
  'a map review needs a real note', 'at least 10 characters');
select test.check((select x ->> 'pinStatus' = 'VERIFIED' and x ->> 'verificationMethod' = 'ON_SITE' and (x ->> 'verificationDistanceM')::int = 22
                          and (x ->> 'verificationAccuracyM')::int = 8 and x -> 'verifiedBy' ->> 'id' = test.id('sa')::text
                     from (select office_location_verify(test.office('TSTA'), 'ON_SITE', 18.9502012, 73.0300014, 8, 'At the front desk') x) y),
  'the Super Admin confirms it on site, 22 m from the pin with 8 m accuracy');
select test.check((select x ->> 'pinStatus' = 'VERIFIED'
                     from (select office_location_verify(test.office('TSTA'), 'ON_SITE', 18.9502012, 73.0300014, 8, null) x) y),
  'confirming again changes nothing');
select test.check(test.hist_count('TSTA', 'VERIFIED') = 1,
  'one confirmation in the history');

\echo '   switching on and off'
select test.must_fail($$select office_location_set_active(test.office('TSTA'), true, 'ok')$$, 'switching on needs a reason', 'reason');
select test.check((select (x ->> 'active')::boolean from (select office_location_set_active(test.office('TSTA'), true, 'Pin confirmed on site') x) y),
  'a confirmed office can be switched on');
select test.check((select (x ->> 'active')::boolean from (select office_location_set_active(test.office('TSTA'), true, 'Pin confirmed on site') x) y),
  'switching it on twice is the same');
select test.check(test.hist_count('TSTA', 'ACTIVATED') = 1,
  'one activation in the history');

\echo '   changes that need a new confirmation'
select test.login('hr_head');
select test.check((select x ->> 'pinStatus' = 'VERIFIED' and (x ->> 'active')::boolean and x ->> 'name' = 'Test office A (renamed)'
                     from (select office_location_save(test.office('TSTA'), 'TSTA', 'Test office A (renamed)', 'Plot 1, Test Road', 'OFFICE', 100, 50, 30, null, null) x) y),
  'renaming keeps the confirmation and the office on');
select test.check((select x ->> 'pinStatus' = 'PENDING_VERIFICATION' and not (x ->> 'active')::boolean and x -> 'verifiedBy' = 'null'::jsonb
                     from (select office_location_save(test.office('TSTA'), 'TSTA', 'Test office A (renamed)', 'Plot 1, Test Road', 'OFFICE', 150, 50, 30, null, null) x) y),
  'a wider radius needs a new confirmation and switches the office off');
select test.login('sa');
select office_location_verify(test.office('TSTA'), 'MAP_REVIEW', null, null, null, 'Pin sits on the building on the map');
select office_location_set_active(test.office('TSTA'), true, 'Confirmed again after the radius change');
reset role;
select test.check((select (x ->> 'active')::boolean and x ->> 'pinStatus' = 'VERIFIED' and x ->> 'verificationMethod' = 'MAP_REVIEW'
                     from (select private.office_json(o) x from office_locations o where o.code = 'TSTA') y), 'confirmed by map review and back on');
set role authenticated;
select test.login('sa');
select test.check((select x ->> 'pinStatus' = 'PENDING_VERIFICATION' and not (x ->> 'active')::boolean and x -> 'pinSetBy' ->> 'id' = test.id('sa')::text
                     from (select office_location_set_pin(test.office('TSTA'), 18.9501012, 73.0301014, null, 'MAP_ADJUSTED', 'Moved to the main entrance') x) y),
  'moving the pin needs a new confirmation and switches the office off');
select test.must_fail($$select office_location_verify(test.office('TSTA'), 'MAP_REVIEW', null, null, null, 'Checked by the same person')$$,
  'now the Super Admin set the pin, so the Super Admin cannot confirm it', 'cannot confirm it');
select test.login('hr_head');
select test.check((select office_location_verify(test.office('TSTA'), 'MAP_REVIEW', null, null, null, 'Entrance matches the map') ->> 'pinStatus') = 'VERIFIED',
  'the HR head can');
select test.check((select not (x ->> 'active')::boolean from (select office_location_set_active(test.office('TSTA'), false, 'Office closed for renovation') x) y),
  'an office can be switched off with a reason');

\echo '   a seeded office: anyone authorised confirms it (nobody set it in the CRM)'
select test.check((select office_location_verify(test.office('PUNE'), 'MAP_REVIEW', null, null, null, 'Listing pin matches NV Business Centre on the map') ->> 'pinStatus') = 'VERIFIED',
  'the HR head confirms the Pune pin by map review');
reset role;
select test.check((select h.changed_by = test.id('hr_head') and h.after ->> 'pinStatus' = 'VERIFIED'
                     from office_location_history h join office_locations o on o.id = h.office_id where o.code = 'PUNE' and h.action = 'VERIFIED' order by h.id desc limit 1),
  'the history says who confirmed it');
select test.check((select count(*) >= 1 from audit_logs where action = 'OFFICE_LOCATION_VERIFIED' and actor_id = test.id('hr_head')),
  'the confirmation is in the audit log');
-- the next run starts from the seeded state again
update office_locations set pin_status = 'PENDING_VERIFICATION', verified_by = null, verified_at = null, verification_method = null,
       verification_note = null, active = false where code = 'PUNE';

\echo '   history'
set role authenticated;
select test.login('ofc_hra');
select test.check((select jsonb_array_length(office_location_history(test.office('TSTA'))) >= 7),
  'HR reads the full history of an office');
select test.must_fail($$select office_location_history(gen_random_uuid())$$, 'an unknown office is not found', 'NOT_FOUND');

\echo '   Punch In / Punch Out are unchanged'
reset role;
select test.check((select prosrc not like '%office_locations%' from pg_proc where proname = 'attendance_punch_in' and pronamespace = 'public'::regnamespace),
  'Punch In does not read the offices yet');
select test.check((select prosrc not like '%office_locations%' from pg_proc where proname = 'attendance_punch_out' and pronamespace = 'public'::regnamespace),
  'nor Punch Out');
delete from office_locations where code like 'TST%';
reset role;

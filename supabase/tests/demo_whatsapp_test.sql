-- =============================================================================
-- Demo WhatsApp (migration 20270429000200): the lead gets one message when the demo is booked and has its Meet link, one when it moves, one
-- when it is cancelled after they were told; never before the link exists, never twice. Own department (dwa). Synthetic data, no message sent.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Demo WhatsApp'
reset role;
\i supabase/migrations/20270429000100_demo_meet_on_ba_calendar.sql
\i supabase/migrations/20270429000200_demo_whatsapp.sql
\i supabase/migrations/20270429000200_demo_whatsapp.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

insert into departments (slug, name) values ('dwa', 'DWA Demo WhatsApp') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, 'Sales', 'SALES'::team_division from departments d where d.slug = 'dwa' and not exists (select 1 from teams t where t.department_id = d.id and t.name = 'Sales');
create or replace function test.dwa_team() returns uuid language sql stable as $$ select t.id from public.teams t where t.department_id = test.dept('dwa') and t.name = 'Sales' $$;
create or replace function test.dwa_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'DWA ' || p_name), p_meta);
  end if;
end $$;
select test.dwa_user('dwa_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('dwa'), 'provisioned_head_division', 'SALES'));
select test.dwa_user('dwa_tl', jsonb_build_object('provisioned_by', test.id('dwa_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.dwa_team()));
select test.dwa_user('dwa_tc', jsonb_build_object('provisioned_by', test.id('dwa_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dwa_team()));
select test.dwa_user('dwa_ba1', jsonb_build_object('provisioned_by', test.id('dwa_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dwa_team()));
select test.dwa_user('dwa_ba2', jsonb_build_object('provisioned_by', test.id('dwa_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.dwa_team()));
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'dwa%');
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('dwa_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE', default_dashboard = 'business-associate' where id in (test.id('dwa_ba1'), test.id('dwa_ba2'));

-- a re-run starts clean
set session_replication_role = replica;
delete from notifications where recipient_id in (select id from test.users where name like 'dwa%') and type = 'DEMO_WHATSAPP_FAILED';
delete from meetings where source_type = 'ba_demo' and source_id in (select d.id from ba_demos d join ba_contacts c on c.id = d.contact_id join customers l on l.id = c.lead_id where l.name like 'DWA %');
delete from ba_demos where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DWA %');
delete from ba_contact_events where contact_id in (select c.id from ba_contacts c join customers l on l.id = c.lead_id where l.name like 'DWA %');
delete from ba_contacts where lead_id in (select id from customers where name like 'DWA %');
delete from customers where name like 'DWA %';
set session_replication_role = origin;
update demo_whatsapp_settings set enabled = false, booked_approved = false, rescheduled_approved = false, cancelled_approved = false where id;

insert into customers (name, company, phone, email, department_id, team_id, owner_id, lifecycle_stage, lead_status, lead_temperature, lead_source) values
  ('DWA Ravi', 'Ravi Traders', '+919855500001', null, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DWA Asha', 'Asha Foods', '+919855500002', null, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DWA Off', 'Off Co', '+919855500003', null, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DWA Shop', 'Shop Co', '+919855500004', null, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DWA NoNumber', 'No Number Co', '12345', null, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial'),
  ('DWA Back', 'Back Co', '+919855500006', null, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), 'LEAD', 'NEW', 'HOT', 'Crocodial');
insert into ba_contacts (lead_id, department_id, team_id, telecaller_id, assigned_to, assigned_by)
  select l.id, test.dept('dwa'), test.dwa_team(), test.id('dwa_tc'), test.id('dwa_ba1'), test.id('dwa_tc') from customers l where l.name like 'DWA %';
create or replace function test.dwa_contact(p_name text) returns uuid language sql stable as $$
  select c.id from public.ba_contacts c join public.customers l on l.id = c.lead_id where l.name = p_name $$;
create or replace function test.dwa_book(p_name text, p_days integer, p_mode text default 'ONLINE') returns uuid language sql as $$
  insert into public.ba_demos (contact_id, title, starts_at, ends_at, mode, location, assigned_to, status, created_by, booked_by)
  values (test.dwa_contact(p_name), 'Demo', date_trunc('hour', now()) + make_interval(days => p_days), date_trunc('hour', now()) + make_interval(days => p_days) + interval '45 minutes',
          p_mode, case when p_mode = 'ONLINE' then 'Google Meet' else 'Their shop' end, test.id('dwa_ba1'), 'SCHEDULED', test.id('dwa_tc'), test.id('dwa_tc'))
  returning id $$;
-- Google gives the demo its Meet link (what the sync does)
create or replace function test.dwa_link(p_demo uuid, p_link text) returns void language sql as $$
  update public.meetings set meet_link = p_link where source_type = 'ba_demo' and source_id = p_demo $$;
create or replace function test.dwa_rows(p_demo uuid, p_status text default null) returns bigint language sql stable as $$
  select count(*) from public.demo_whatsapp_dispatches where demo_id = p_demo and (p_status is null or status = p_status) $$;
create or replace function test.dwa_claim(p_mode text default 'dry_run') returns jsonb language sql as $$
  select public.demo_whatsapp_claim(20, p_mode) $$;
create or replace function test.dwa_job(p_jobs jsonb, p_demo uuid) returns jsonb language sql stable as $$
  select j from jsonb_array_elements(p_jobs) j where (j ->> 'demoId')::uuid = p_demo limit 1 $$;
create temp table dwa (k text primary key, id uuid);
create temp table dwa_jobs (n serial, jobs jsonb);
grant select on dwa to authenticated;

\echo '   switched off: nothing is queued'
insert into dwa values ('off', test.dwa_book('DWA Off', 3));
select test.dwa_link((select id from dwa where k = 'off'), 'https://meet.google.com/off-link-aaa');
select test.check(test.dwa_rows((select id from dwa where k = 'off')) = 0, 'with the setting off, a booked demo with a link queues no message');

update demo_whatsapp_settings set enabled = true where id;

\echo '   booked: nothing before the link, one message once it exists'
insert into dwa values ('ravi', test.dwa_book('DWA Ravi', 3));
select test.check(test.dwa_rows((select id from dwa where k = 'ravi')) = 0, 'no message before the Meet link exists');
select test.dwa_link((select id from dwa where k = 'ravi'), 'https://meet.google.com/rav-iiii-one');
select test.check(test.dwa_rows((select id from dwa where k = 'ravi'), 'PENDING') = 1, 'the link arrives: one message is queued');
update ba_demos set title = 'Demo again' where id = (select id from dwa where k = 'ravi');
update ba_demos set status = 'SCHEDULED' where id = (select id from dwa where k = 'ravi');
select test.dwa_link((select id from dwa where k = 'ravi'), 'https://meet.google.com/rav-iiii-one');
select test.check(test.dwa_rows((select id from dwa where k = 'ravi')) = 1, 'saving the demo again or the same link again adds nothing');
select test.check((select recipient_masked = '+91XXXXXX0001' from demo_whatsapp_dispatches where demo_id = (select id from dwa where k = 'ravi')), 'the number is kept masked');

\echo '   moved twice before it went: only the latest goes, as BOOKED'
insert into dwa values ('asha', test.dwa_book('DWA Asha', 4));
select test.dwa_link((select id from dwa where k = 'asha'), 'https://meet.google.com/ash-aaaa-one');
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = (select id from dwa where k = 'asha');
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = (select id from dwa where k = 'asha');
select test.check(test.dwa_rows((select id from dwa where k = 'asha'), 'PENDING') = 1 and test.dwa_rows((select id from dwa where k = 'asha'), 'SUPERSEDED') = 2,
  'the older messages are replaced, one is waiting');

\echo '   in person, and a lead without a valid number'
insert into dwa values ('shop', test.dwa_book('DWA Shop', 3, 'IN_PERSON'));
select test.check(test.dwa_rows((select id from dwa where k = 'shop')) = 0, 'an in-person demo queues no WhatsApp');
insert into dwa values ('nonum', test.dwa_book('DWA NoNumber', 3));
select test.dwa_link((select id from dwa where k = 'nonum'), 'https://meet.google.com/non-umbe-rrr');

\echo '   the worker claims (test run)'
insert into dwa_jobs (jobs) select test.dwa_claim('dry_run');
select test.check((select test.dwa_job(jobs, (select id from dwa where k = 'ravi')) ->> 'kind' = 'BOOKED' from dwa_jobs where n = 1), 'the first message is BOOKED');
select test.check((select j ->> 'to' = '+919855500001' and j ->> 'meetLink' = 'https://meet.google.com/rav-iiii-one' and j ->> 'leadName' = 'DWA Ravi'
                          and j ->> 'baName' = 'DWA dwa_ba1' and j ->> 'timezone' = 'Asia/Kolkata' and j -> 'template' ->> 'name' = 'demo_confirmation_ba'
                     from (select test.dwa_job(jobs, (select id from dwa where k = 'ravi')) j from dwa_jobs where n = 1) z),
  'the job has the number, the link, the client, the BA, the time zone and the booked template');
select test.check((select (j ->> 'startsAt')::timestamptz = (select starts_at from ba_demos where id = (select id from dwa where k = 'asha')) and j ->> 'kind' = 'BOOKED'
                     from (select test.dwa_job(jobs, (select id from dwa where k = 'asha')) j from dwa_jobs where n = 1) z),
  'the demo moved twice goes once, as BOOKED, with the latest time');
select test.check((select status = 'SKIPPED' and detail like 'NO_VALID_NUMBER%' from demo_whatsapp_dispatches where demo_id = (select id from dwa where k = 'nonum')),
  'a client without a valid mobile number is skipped, with the reason');
select test.check((select count(*) = 2 from notifications where type = 'DEMO_WHATSAPP_FAILED' and entity_id = (select id from dwa where k = 'nonum')
                     and recipient_id in (test.id('dwa_ba1'), test.id('dwa_tc'))),
  'and the BA and the Telecaller are told to share the link themselves');
select demo_whatsapp_finish((test.dwa_job(jobs, (select id from dwa where k = 'ravi')) ->> 'id')::uuid, 'DRY_RUN') from dwa_jobs where n = 1;
select demo_whatsapp_finish((test.dwa_job(jobs, (select id from dwa where k = 'asha')) ->> 'id')::uuid, 'ACCEPTED', null, 200, 'wamid.asha1') from dwa_jobs where n = 1;
select test.check(jsonb_array_length(test.dwa_claim('dry_run')) = 0, 'nothing is claimed twice');

\echo '   a new time after the client was told: RESCHEDULED'
update ba_demos set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = (select id from dwa where k = 'asha');
insert into dwa_jobs (jobs) select test.dwa_claim('live');
select test.check(jsonb_array_length((select jobs from dwa_jobs where n = 2)) = 0, 'live: nothing goes while the template is not approved');
select test.check((select next_attempt_at > now() + interval '14 minutes' from demo_whatsapp_dispatches where demo_id = (select id from dwa where k = 'asha') and status = 'PENDING'),
  'and the waiting message steps aside for 15 minutes (it never blocks messages whose template is approved)');
update demo_whatsapp_dispatches set next_attempt_at = now() where demo_id = (select id from dwa where k = 'asha') and status = 'PENDING';
update demo_whatsapp_settings set booked_approved = true, rescheduled_approved = true, cancelled_approved = true where id;
insert into dwa_jobs (jobs) select test.dwa_claim('live');
select test.check((select test.dwa_job(jobs, (select id from dwa where k = 'asha')) ->> 'kind' = 'RESCHEDULED'
                          and test.dwa_job(jobs, (select id from dwa where k = 'asha')) -> 'template' ->> 'name' = 'amuwa_demo_rescheduled' from dwa_jobs where n = 3),
  'the move is RESCHEDULED, with its template');
select demo_whatsapp_finish((test.dwa_job(jobs, (select id from dwa where k = 'asha')) ->> 'id')::uuid, 'ACCEPTED', null, 200, 'wamid.asha2') from dwa_jobs where n = 3;
select test.check((demo_whatsapp_status_update('wamid.asha2', 'DELIVERED') ->> 'status') = 'DELIVERED', 'the delivery report moves it to DELIVERED');
select test.check((demo_whatsapp_status_update('wamid.asha2', 'DELIVERED') ->> 'ignored')::boolean, 'a repeated report changes nothing');

\echo '   another Business Associate at the same time with a new link: RESCHEDULED'
update ba_demos set assigned_to = test.id('dwa_ba2') where id = (select id from dwa where k = 'asha');
select test.dwa_link((select id from dwa where k = 'asha'), 'https://meet.google.com/ash-aaaa-two');
insert into dwa_jobs (jobs) select test.dwa_claim('live');
select test.check((select j ->> 'kind' = 'RESCHEDULED' and j ->> 'meetLink' = 'https://meet.google.com/ash-aaaa-two' and j ->> 'baName' = 'DWA dwa_ba2'
                     from (select test.dwa_job(jobs, (select id from dwa where k = 'asha')) j from dwa_jobs where n = 4) z),
  'the new BA and the new link go to the client as RESCHEDULED');
select demo_whatsapp_finish((test.dwa_job(jobs, (select id from dwa where k = 'asha')) ->> 'id')::uuid, 'ACCEPTED', null, 200, 'wamid.asha3') from dwa_jobs where n = 4;

\echo '   cancelled'
update ba_demos set status = 'CANCELLED' where id = (select id from dwa where k = 'asha');
insert into dwa_jobs (jobs) select test.dwa_claim('live');
select test.check((select j ->> 'kind' = 'CANCELLED' and j ->> 'meetLink' is null and j -> 'template' ->> 'name' = 'amuwa_demo_cancelled'
                     from (select test.dwa_job(jobs, (select id from dwa where k = 'asha')) j from dwa_jobs where n = 5) z),
  'cancelled after the client was told: CANCELLED');
select demo_whatsapp_finish((test.dwa_job(jobs, (select id from dwa where k = 'asha')) ->> 'id')::uuid, 'ACCEPTED', null, 200, 'wamid.asha4') from dwa_jobs where n = 5;
update ba_demos set status = 'CANCELLED' where id = (select id from dwa where k = 'asha');
select test.check(test.dwa_rows((select id from dwa where k = 'asha'), 'PENDING') = 0, 'saving the cancelled demo again adds nothing');
-- Ravi was told only in a test run: a live cancellation is skipped, a test-run one goes
update ba_demos set status = 'CANCELLED' where id = (select id from dwa where k = 'ravi');
insert into dwa_jobs (jobs) select test.dwa_claim('live');
select test.check((select status = 'SKIPPED' and kind = 'CANCELLED' from demo_whatsapp_dispatches where demo_id = (select id from dwa where k = 'ravi') and intent = 'CANCEL'),
  'live: a cancellation for a client who was never really told is skipped');
update demo_whatsapp_dispatches set status = 'PENDING', kind = null, detail = null where demo_id = (select id from dwa where k = 'ravi') and intent = 'CANCEL';
insert into dwa_jobs (jobs) select test.dwa_claim('dry_run');
select test.check((select test.dwa_job(jobs, (select id from dwa where k = 'ravi')) ->> 'kind' = 'CANCELLED' from dwa_jobs where n = 7),
  'test run: a test-run announcement counts, so the cancellation is exercised');
select demo_whatsapp_finish((test.dwa_job(jobs, (select id from dwa where k = 'ravi')) ->> 'id')::uuid, 'DRY_RUN') from dwa_jobs where n = 7;

\echo '   a message that cannot be sent: retries, then FAILED and the BA and the Telecaller are told once'
insert into dwa values ('fail', test.dwa_book('DWA Off', 5));
select test.dwa_link((select id from dwa where k = 'fail'), 'https://meet.google.com/fai-llll-one');
do $$
declare v_id uuid; r jsonb;
begin
  for i in 1..3 loop
    update public.demo_whatsapp_dispatches set next_attempt_at = now() where demo_id = (select id from dwa where k = 'fail') and status in ('PENDING', 'RETRY');
    v_id := (test.dwa_job(test.dwa_claim('live'), (select id from dwa where k = 'fail')) ->> 'id')::uuid;
    r := public.demo_whatsapp_finish(v_id, 'RETRY', 'Provider unavailable', 503);
  end loop;
  perform test.check(r ->> 'status' = 'FAILED', 'the third failed attempt is FAILED');
end $$;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('dwa_ba1') and type = 'DEMO_WHATSAPP_FAILED' and entity_id = (select id from dwa where k = 'fail')), 'the presenting BA is told once');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('dwa_tc') and type = 'DEMO_WHATSAPP_FAILED' and entity_id = (select id from dwa where k = 'fail')), 'the Telecaller is told once');

\echo '   who may see the status, and who may send it again'
set role authenticated;
select test.login('dwa_tc');
select test.check((demo_whatsapp_for_demo((select id from dwa where k = 'fail')) -> 'whatsapp' ->> 'status') = 'FAILED', 'the Telecaller sees the status');
select test.check((demo_whatsapp_for_demo((select id from dwa where k = 'fail')) -> 'email' ->> 'status') = 'NOT_AVAILABLE', 'no e-mail address: e-mail is Not available, not failed');
select test.check(not (demo_whatsapp_for_demo((select id from dwa where k = 'fail')) -> 'whatsapp' ->> 'canRetry')::boolean, 'the Telecaller is not offered Send again');
select test.must_fail(format('select demo_whatsapp_retry(%L)', (select id from dwa where k = 'fail')), 'the Telecaller cannot send it again', 'FORBIDDEN');
select test.login('dwa_ba2');
select test.must_fail(format('select demo_whatsapp_for_demo(%L)', (select id from dwa where k = 'fail')), 'another BA cannot see it', 'FORBIDDEN');
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, false);
select test.must_fail(format('select demo_whatsapp_for_demo(%L)', (select id from dwa where k = 'fail')), 'a client or an outsider cannot see it', 'FORBIDDEN');
select test.login('dwa_ba1');
select test.must_fail($$select demo_whatsapp_settings_save('{"enabled":true}'::jsonb)$$, 'a BA cannot change the settings', 'FORBIDDEN');
select test.must_fail($$select demo_whatsapp_settings_get()$$, 'nor read them', 'FORBIDDEN');
select test.check((demo_whatsapp_retry((select id from dwa where k = 'fail')) -> 'whatsapp' ->> 'status') = 'PENDING', 'the presenting BA sends it again');
select test.check((demo_whatsapp_retry((select id from dwa where k = 'fail')) ->> 'replayed')::boolean, 'a double click does not queue it twice');
select test.login('sa');
select test.check((demo_whatsapp_settings_get() -> 'booked' ->> 'templateName') = 'demo_confirmation_ba', 'the Super Admin reads the settings');
select test.check((demo_whatsapp_settings_save('{"enabled":true,"booked":{"templateName":"demo_confirmation_ba_v2","templateLanguage":"en","templateApproved":true},"rescheduled":{"templateName":"amuwa_demo_rescheduled","templateLanguage":"en","templateApproved":true},"cancelled":{"templateName":"amuwa_demo_cancelled","templateLanguage":"en","templateApproved":true}}'::jsonb) -> 'booked' ->> 'templateApproved')::boolean = false,
  'a renamed template loses its approval');
select test.must_fail($$select demo_whatsapp_settings_save('{"enabled":true,"booked":{"templateName":"Bad Name!"},"rescheduled":{},"cancelled":{}}'::jsonb)$$, 'a template name is checked', 'lower case');
reset role;

\echo '   moved and moved back'
insert into dwa values ('back', test.dwa_book('DWA Back', 4));
select test.dwa_link((select id from dwa where k = 'back'), 'https://meet.google.com/bac-kkkk-one');
update demo_whatsapp_dispatches set status = 'ACCEPTED', accepted_at = now() where demo_id = (select id from dwa where k = 'back') and status = 'PENDING';
select starts_at as dwa_back_at from ba_demos where id = (select id from dwa where k = 'back') \gset
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = (select id from dwa where k = 'back');
update ba_demos set starts_at = starts_at - interval '1 hour', ends_at = ends_at - interval '1 hour' where id = (select id from dwa where k = 'back');
select test.check(test.dwa_rows((select id from dwa where k = 'back'), 'PENDING') = 0,
  'moved back before the change went out: nothing to send (the client already has that time)');
update ba_demos set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = (select id from dwa where k = 'back');
update demo_whatsapp_dispatches set status = 'ACCEPTED', accepted_at = now() where demo_id = (select id from dwa where k = 'back') and status = 'PENDING';
update ba_demos set starts_at = starts_at - interval '1 hour', ends_at = ends_at - interval '1 hour' where id = (select id from dwa where k = 'back');
select test.check((select count(*) = 1 from demo_whatsapp_dispatches where demo_id = (select id from dwa where k = 'back') and status = 'PENDING' and starts_at = :'dwa_back_at'),
  'moved back after the new time was sent: the first time is sent again');

\echo '   a live attempt whose result was lost is not repeated, and the BA is told'
update demo_whatsapp_dispatches set status = 'PROCESSING', locked_until = now() - interval '1 minute'
 where demo_id = (select id from dwa where k = 'back') and status = 'PENDING';
delete from notifications where type = 'DEMO_WHATSAPP_FAILED' and entity_id = (select id from dwa where k = 'back');
select demo_whatsapp_claim(1, 'live', 300, now());
select test.check((select count(*) = 1 from demo_whatsapp_dispatches where demo_id = (select id from dwa where k = 'back') and status = 'FAILED' and detail like 'The result of the last attempt%'),
  'it is FAILED, not sent twice');
select test.check((select count(*) = 1 from notifications where type = 'DEMO_WHATSAPP_FAILED' and entity_id = (select id from dwa where k = 'back') and recipient_id = test.id('dwa_ba1')),
  'and the presenting BA is told');

\echo '   the migration again changes nothing'
select count(*) as dwa_rows from demo_whatsapp_dispatches \gset
\i supabase/migrations/20270429000200_demo_whatsapp.sql
select test.check((select count(*) = :dwa_rows from demo_whatsapp_dispatches), 'running the migration again adds nothing');
select test.check((select booked_template = 'demo_confirmation_ba_v2' from demo_whatsapp_settings where id), 'and keeps the saved settings');
update demo_whatsapp_settings set enabled = false, booked_template = 'demo_confirmation_ba', booked_approved = false, rescheduled_approved = false, cancelled_approved = false where id;

\echo '--- Demo WhatsApp: done'

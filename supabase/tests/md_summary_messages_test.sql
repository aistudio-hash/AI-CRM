-- =============================================================================
-- Each submitted or amended meeting summary reaches the Managing Director by WhatsApp (20270418000100).
-- Runs after md_meeting_summary_test.sql (same database): reuses the meeting-summary people (ms_*), sa and the helpers test.ms*.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 303. Meeting summaries to the Managing Director by WhatsApp'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270418000100_md_meeting_summary_whatsapp.sql
\i supabase/migrations/20270418000100_md_meeting_summary_whatsapp.sql

delete from notifications where entity_id in (select id from meetings where title like 'MDM %');
delete from meetings where title like 'MDM %';
delete from meeting_summary_md_dispatches;
update meeting_summary_md_settings set whatsapp_enabled = true, template_name = null, template_language = 'en', template_approved = false;
update profiles set phone = '98765 43210' where id = test.id('sa');
create or replace function test.mdm_count(p_title text) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.meeting_summary_md_dispatches d join public.meetings m on m.id = d.meeting_id where m.title = p_title $$;
create or replace function test.mdm_sas() returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE' $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   a submitted summary queues one WhatsApp for each Managing Director, and no e-mail'
select test.msmeet('MDM team review', 'ms_tls', array['ms_m1']);
set role authenticated;
select test.login('ms_tls');
select mms_confirm_attendance(test.msid('MDM team review'), test.ids(array['ms_tls', 'ms_m1']));
select mms_save(test.msid('MDM team review'), test.msbody(test.id('ms_m1')), false, test.msver('MDM team review'));
reset role;
select test.check(test.mdm_count('MDM team review') = 0, 'a draft sends nothing');
set role authenticated;
select test.login('ms_tls');
select mms_save(test.msid('MDM team review'), test.msbody(test.id('ms_m1')), true, test.msver('MDM team review'));
reset role;
select test.check(test.mdm_count('MDM team review') = test.mdm_sas() and test.mdm_count('MDM team review') > 0,
  'submitted: one WhatsApp per active Managing Director');
select test.check((select bool_and(d.channel = 'WHATSAPP') from meeting_summary_md_dispatches d), 'WhatsApp only: no e-mail is queued');
select test.must_fail($$insert into meeting_summary_md_dispatches (revision_id, summary_id, meeting_id, recipient_id, channel, dedupe_key)
                        select d.revision_id, d.summary_id, d.meeting_id, d.recipient_id, 'EMAIL', 'x' from meeting_summary_md_dispatches d limit 1$$,
  'the outbox refuses any other channel', 'check constraint');
select test.check((select bool_and(d.recipient_id in (select id from profiles where role = 'SUPER_ADMIN')) from meeting_summary_md_dispatches d),
  'only Managing Directors are queued');

\echo '   an amendment queues it again, once'
set role authenticated;
select test.login('ms_tls');
select mms_save(test.msid('MDM team review'), test.msbody(test.id('ms_m1'), '{"nextSteps": "Track the daily review for three weeks."}'), true,
                test.msver('MDM team review'), 'Three weeks instead of two.');
reset role;
select test.check(test.mdm_count('MDM team review') = 2 * test.mdm_sas(), 'amended: the message of the new revision is queued too');
select test.check((select count(*) = count(distinct dedupe_key) from meeting_summary_md_dispatches), 'never twice for the same revision');

\echo '   a summary the Managing Director writes is not sent to themselves'
select test.msmeet('MDM by the MD', 'sa', array['ms_m1']);
set role authenticated;
select test.login('sa');
select mms_confirm_attendance(test.msid('MDM by the MD'), test.ids(array['sa', 'ms_m1']));
select mms_save(test.msid('MDM by the MD'), test.msbody(test.id('ms_m1')), true, test.msver('MDM by the MD'));
reset role;
select test.check((select count(*) = 0 from meeting_summary_md_dispatches d join meetings m on m.id = d.meeting_id
                    where m.title = 'MDM by the MD' and d.recipient_id = test.id('sa')), 'nothing to the writer');

\echo '   the server claims what is due, with what the message needs'
delete from meeting_summary_md_dispatches d using meetings m where m.id = d.meeting_id and m.title = 'MDM by the MD';
delete from meeting_summary_md_dispatches where recipient_id <> test.id('sa');
set role service_role;
create temp table mdj as select jsonb_array_elements(mms_md_claim(20, 'dry_run')) as j;
reset role;
grant select on mdj to authenticated, service_role;
select test.check((select count(*) = 2 from mdj), 'the dry run claims the two messages (submitted, amended)');
select test.check((select bool_and(j ->> 'to' = '+919876543210' and j ->> 'channel' = 'WHATSAPP') from mdj),
  'to the mobile number (+91) on the Managing Director''s profile');
select test.check((select count(*) = 1 from mdj where j ->> 'kind' = 'REVISED' and j ->> 'changeNote' = 'Three weeks instead of two.')
                  and (select count(*) = 1 from mdj where j ->> 'kind' = 'SUBMITTED'),
  'each message is about its own revision');
select test.check((select bool_and(j -> 'meeting' ->> 'title' = 'MDM team review' and j -> 'writer' ->> 'name' = 'MS tls'
                     and jsonb_array_length(j -> 'summary' -> 'decisions') = 1 and jsonb_array_length(j -> 'summary' -> 'actions') = 1) from mdj),
  'with the meeting, the writer and the counts of decisions and action items');
select test.check((select count(*) = 2 from meeting_summary_md_dispatches where status = 'PROCESSING' and attempts = 1), 'claimed rows are held');
set role service_role;
select test.check((select jsonb_array_length(mms_md_claim(20, 'dry_run')) = 0), 'and not handed out twice');
select mms_md_finish((j ->> 'id')::uuid, 'SENT', null, 202, 'wamid.1') from mdj where j ->> 'kind' = 'SUBMITTED';
select mms_md_finish((j ->> 'id')::uuid, 'RETRY', 'Provider busy') from mdj where j ->> 'kind' = 'REVISED';
reset role;
select test.check((select count(*) = 1 from meeting_summary_md_dispatches where status = 'SENT' and sent_at is not null and provider_ref = 'wamid.1'),
  'a sent message is recorded with the provider''s reference');
select test.check((select count(*) = 1 from audit_logs where action = 'MEETING_SUMMARY_MD_WHATSAPP_SENT' and entity_id = test.msid('MDM team review')), 'and audited');
select test.check((select count(*) = 1 from meeting_summary_md_dispatches where status = 'RETRY' and next_attempt_at > now() + interval '9 minutes'),
  'a busy provider is tried again ten minutes later');
set role service_role;
select test.must_fail($$select mms_md_finish((select (j ->> 'id')::uuid from mdj where j ->> 'kind' = 'SUBMITTED'), 'SENT')$$,
  'a finished message cannot be finished again', 'CONFLICT');

\echo '   retries end after the third attempt'
reset role;
update meeting_summary_md_dispatches set next_attempt_at = now() - interval '1 minute' where status = 'RETRY';
set role service_role;
select mms_md_finish((x ->> 'id')::uuid, 'RETRY', 'Provider busy') from jsonb_array_elements(mms_md_claim(20, 'dry_run')) x;
reset role;
update meeting_summary_md_dispatches set next_attempt_at = now() - interval '1 minute' where status = 'RETRY';
set role service_role;
select mms_md_finish((x ->> 'id')::uuid, 'RETRY', 'Provider busy') from jsonb_array_elements(mms_md_claim(20, 'dry_run')) x;
reset role;
select test.check((select count(*) = 1 from meeting_summary_md_dispatches where status = 'FAILED' and attempts = 3), 'the third failure is final');

\echo '   live: waits for an approved template; a missing number is not sent; an unrecorded attempt is not repeated'
update meeting_summary_md_dispatches set status = 'PENDING', attempts = 0, locked_until = null, next_attempt_at = now();
set role service_role;
select test.check((select jsonb_array_length(mms_md_claim(20, 'live')) = 0), 'without an approved template nothing is claimed');
reset role;
select test.check((select count(*) = 2 from meeting_summary_md_dispatches where status = 'PENDING'), 'the messages wait, nothing is lost');
update meeting_summary_md_settings set template_name = 'meeting_summary_md', template_approved = true;
set role service_role;
select test.check((select jsonb_array_length(mms_md_claim(1, 'live')) = 1), 'approved: it is claimed');
reset role;
update meeting_summary_md_dispatches set locked_until = now() - interval '1 minute' where status = 'PROCESSING';
update profiles set phone = null where id = test.id('sa');
set role service_role;
select test.check((select jsonb_array_length(mms_md_claim(20, 'live')) = 0), 'the profile has no mobile number: not sent');
reset role;
select test.check((select count(*) = 1 from meeting_summary_md_dispatches where status = 'FAILED' and detail like '%not recorded%'),
  'a live attempt whose result was never recorded is not repeated (it may have been sent)');
select test.check((select count(*) = 1 from meeting_summary_md_dispatches where status = 'SKIPPED' and detail like '%mobile%'), 'and the reason is recorded');
update profiles set phone = '98765 43210' where id = test.id('sa');

\echo '   settings: the Managing Director only'
set role authenticated;
select test.login('sa');
select test.check((select (mms_md_settings() ->> 'mobile') = '9876543210' and jsonb_array_length(mms_md_settings() -> 'recent') >= 2
                          and not (mms_md_settings() ? 'email') and not (mms_md_settings() ? 'emailEnabled')),
  'the Managing Director sees where the messages go and the last ones (no e-mail settings)');
select test.check((select not (j ->> 'whatsappEnabled')::boolean and (j ->> 'templateApproved')::boolean
                     from (select mms_md_set_settings(false, 'meeting_summary_md', 'en', true) as j) x), 'and changes the settings');
select test.must_fail($$select mms_md_set_settings(true, 'Bad Name!', 'en', true)$$, 'a template name as in Wabastore', 'VALIDATION_ERROR');
select test.must_fail($$select mms_md_set_settings(true, null, 'en', true)$$, 'approved needs a name', 'VALIDATION_ERROR');
select test.login('ms_ops');
select test.must_fail($$select mms_md_settings()$$, 'a CEO cannot read them', 'FORBIDDEN');
select test.must_fail($$select mms_md_set_settings(true, null, 'en', false)$$, 'nor change them', 'FORBIDDEN');
select test.login('ms_tls');
select test.must_fail($$select mms_md_claim(5, 'dry_run')$$, 'a signed-in person cannot claim messages', 'permission denied');
select test.must_fail($$select count(*) from meeting_summary_md_dispatches$$, 'nor read the outbox', 'permission denied');

\echo '   switched off: the messages are not sent, and say why'
reset role;
select test.msmeet('MDM switched off', 'ms_tls', array['ms_m1']);
set role authenticated;
select test.login('ms_tls');
select mms_confirm_attendance(test.msid('MDM switched off'), test.ids(array['ms_tls', 'ms_m1']));
select mms_save(test.msid('MDM switched off'), test.msbody(test.id('ms_m1')), true, test.msver('MDM switched off'));
reset role;
set role service_role;
select mms_md_claim(20, 'dry_run');
reset role;
select test.check((select count(*) = test.mdm_sas() from meeting_summary_md_dispatches d join meetings m on m.id = d.meeting_id
                    where m.title = 'MDM switched off' and d.status = 'SKIPPED' and d.detail like '%switched off%'),
  'with WhatsApp switched off, nothing is sent');
update meeting_summary_md_settings set whatsapp_enabled = true, template_name = null, template_approved = false;
select set_config('request.jwt.claims', '', false);

\echo '=== MEETING SUMMARY TO THE MANAGING DIRECTOR TESTS PASSED ==='

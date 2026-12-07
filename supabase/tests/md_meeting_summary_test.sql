-- =============================================================================
-- Meetings with the Managing Director: the employee who asked for the meeting is its host for the summary (20270416000100).
-- Runs after meeting_summaries_test.sql and reuses its people (ms_*) and helpers. That test re-applies 20270124000200, so this one
-- applies 20270416000100 again (twice: safe to run twice).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 141. Meetings with the Managing Director: the requester confirms attendance and writes the summary'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270416000100_md_meeting_requester_host.sql
\i supabase/migrations/20270416000100_md_meeting_requester_host.sql

delete from notifications where entity_id in (select id from meetings where title like 'MD %');
delete from meetings where title like 'MD %';

-- a Meeting with the Managing Director that took place: the Super Admin hosts it (their time), p_requester asked for it
create or replace function test.mdmeet(p_title text, p_requester text, p_invited text[], p_ago integer default 2)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v uuid;
  n text;
begin
  insert into public.meetings (kind, title, description, host_id, created_by, starts_at, ends_at, status, booked_via, google_sync_status)
  values ('CEO_MEETING', p_title, 'Agenda of ' || p_title, test.id('sa'), test.id(p_requester), now() - make_interval(hours => p_ago),
          now() - make_interval(hours => p_ago) + interval '15 minutes', 'SCHEDULED', 'STAFF', 'SKIPPED')
  returning id into v;
  foreach n in array p_invited loop
    insert into public.meeting_attendees (meeting_id, profile_id, role, response) values (v, test.id(n), 'REQUIRED', 'ACCEPTED');
  end loop;
  return v;
end $$;
grant execute on all functions in schema test to anon, authenticated;

select test.mdmeet('MD sales review', 'ms_m1', array['ms_tls']);
select test.mdmeet('MD not attended', 'ms_m1', array['ms_tls']);
select test.mdmeet('MD mark done', 'ms_m2', array[]::text[]);
select test.mdmeet('MD reminder', 'ms_m3', array[]::text[]);
select test.check((select count(*) = 4 from meeting_summaries s join meetings m on m.id = s.meeting_id where m.title like 'MD %'),
  'a Meeting with the Managing Director now gets its (pending) summary row');
select test.check((test.mssum('MD sales review')).scope_department_id = test.dept('ms-a'),
  'the pending summary belongs to the requester''s department, not the Super Admin''s');

\echo '   the requester is the host on the summary screens and the only one who confirms attendance'
set role authenticated;
select test.login('ms_m1');
select test.check((select (j -> 'can' ->> 'confirmAttendance')::boolean and j -> 'meeting' -> 'host' ->> 'id' = test.id('ms_m1')::text
                     and j -> 'meeting' -> 'with' ->> 'id' = test.id('sa')::text
                   from (select mms_get(test.msid('MD sales review')) as j) x),
  'the requester sees Confirm attendance, is named host, and the Managing Director is "with"');
select test.check((select count(*) = 1 from jsonb_array_elements(mms_list('MINE', 'ALL') -> 'items') i
                    where i ->> 'meetingId' = test.msid('MD sales review')::text and i ->> 'hostName' = 'MS m1' and (i ->> 'awaitingAttendance')::boolean),
  'it is in the requester''s own summaries list, with the requester as host');
select test.login('sa');
select test.check(not (mms_get(test.msid('MD sales review')) -> 'can' ->> 'confirmAttendance')::boolean,
  'the Super Admin is not asked to confirm attendance any more');
select test.must_fail($$select mms_confirm_attendance(test.msid('MD sales review'), test.ids(array['sa', 'ms_m1']))$$,
  'and cannot', 'FORBIDDEN');
select test.login('ms_tls');
select test.must_fail($$select mms_confirm_attendance(test.msid('MD sales review'), test.ids(array['sa', 'ms_m1']))$$,
  'an invited Team Lead cannot either', 'FORBIDDEN');

\echo '   the requester writes the summary even though the Super Admin attended'
select test.login('ms_m1');
select mms_confirm_attendance(test.msid('MD sales review'), test.ids(array['sa', 'ms_m1', 'ms_tls']));
select test.check((test.mssum('MD sales review')).owner_id = test.id('ms_m1') and (test.mssum('MD sales review')).owner_method = 'CREATOR',
  'the requester is responsible for the summary, not the Super Admin');
reset role;
-- (nobody is notified about their own action: the requester confirmed attendance, so no "summary pending" notice to themselves)
select test.check((select count(*) = 0 from notifications where recipient_id = test.id('sa') and type = 'MEETING_SUMMARY_PENDING'
                    and entity_id = test.msid('MD sales review')), 'the Super Admin is not told to write it');
set role authenticated;
select test.login('ms_m1');
select mms_save(test.msid('MD sales review'), test.msbody(test.id('ms_m1')), true, test.msver('MD sales review'));
reset role;
select test.check((test.mssum('MD sales review')).status = 'SUBMITTED' and (select status = 'COMPLETED' from meetings where id = test.msid('MD sales review')),
  'submitting the summary completes the meeting (the Managing Director guard lets the requester do only that)');
set role authenticated;
select test.login('sa');
select test.check((mms_get(test.msid('MD sales review')) -> 'summary' ->> 'canRead')::boolean, 'the Super Admin reads the submitted summary');

\echo '   the guard still keeps every other change with the Super Admin'
reset role;
select test.login('ms_m1');
select test.must_fail($$update meetings set status = 'CANCELLED' where id = test.msid('MD not attended')$$,
  'the requester cannot cancel a scheduled meeting with the Managing Director', 'FORBIDDEN');
select test.must_fail($$update meetings set status = 'COMPLETED', starts_at = starts_at + interval '1 minute' where id = test.msid('MD not attended')$$,
  'nor complete it while moving its time', 'FORBIDDEN');
select set_config('request.jwt.claims', '', false);

\echo '   the requester did not attend: the usual rule (here the Super Admin, the host)'
set role authenticated;
select test.login('ms_m1');
select mms_confirm_attendance(test.msid('MD not attended'), test.ids(array['sa', 'ms_tls']));
select test.check((test.mssum('MD not attended')).owner_id = test.id('sa'), 'without the requester the most senior leader who attended writes it');

\echo '   the Super Admin may still mark a meeting with them done; a team meeting still waits for its summary'
select test.login('sa');
select mtg_complete(test.msid('MD mark done'));
reset role;
select test.check((select status = 'COMPLETED' from meetings where id = test.msid('MD mark done')), 'the Super Admin marked it done without the summary');
select test.msmeet('MD team meeting', 'ms_tls', array['ms_m1']);
set role authenticated;
select test.login('ms_tls');
select test.must_fail($$select mtg_complete(test.msid('MD team meeting'))$$, 'a team meeting is still completed by its summary only', 'CONFLICT');

\echo '   reminders go to the requester, not the Super Admin'
reset role;
select set_config('request.jwt.claims', '', false);
select mms_sweep();
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('ms_m3') and type = 'MEETING_SUMMARY_ATTENDANCE'
                    and entity_id = test.msid('MD reminder')), 'the requester is asked to confirm who attended');
select test.check((select count(*) = 0 from notifications where recipient_id = test.id('sa') and type = 'MEETING_SUMMARY_ATTENDANCE'
                    and entity_id = test.msid('MD reminder')), 'the Super Admin is not');

\echo '   other meetings are unchanged'
select test.check(not private.mms_eligible((select m from meetings m where m.title = 'MS J appointment')), 'an appointment still has no summary');
select test.check(private.mms_organises((select m from meetings m where m.title = 'MS A weekly'), test.id('ms_dhs'))
                  and not private.mms_organises((select m from meetings m where m.title = 'MS A weekly'), test.id('ms_m1')),
  'a team meeting is still organised by its host');

\echo '=== MANAGING DIRECTOR MEETING SUMMARY TESTS PASSED ==='

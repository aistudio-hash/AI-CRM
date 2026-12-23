-- =============================================================================
-- Interview times, back and forth (migration 20270501000300): the candidate proposes one time, HR accepts it or proposes another, the candidate
-- accepts or proposes another, until a time is agreed; the agreed time is the ordinary interview. The gate (interview stage, passed assessment,
-- one interview per round), the time rules, who may do what, and that nothing leaks between candidates or Recruiters.
-- Runs after recruiter_workflow_test.sql (same database): reuses its users rr_rec1 (the Recruiter of the vacancy), rr_rec2 (another Recruiter),
-- rr_asst (HR Assistant), tm_a (another department) and its candidates rr.c1 / rr.c2. Every date is computed from today, so the test never goes
-- stale. Cleans up after itself.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Interview time proposals: the gate, the rules, both sides, nobody else'
reset role;
\i supabase/migrations/20270501000300_career_interview_proposals.sql
\i supabase/migrations/20270501000300_career_interview_proposals.sql

-- one interview per round (20270608000400), also twice: a new time replaces the booked one
\i supabase/migrations/20270608000400_interview_one_per_round.sql
\i supabase/migrations/20270608000400_interview_one_per_round.sql

-- a working day, India time, p_days days from today (a Sunday moves to Monday)
create function pg_temp.slot(p_days integer, p_hour integer, p_minute integer default 0) returns timestamptz language plpgsql as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date + p_days;
begin
  while extract(isodow from d) = 7 loop d := d + 1; end loop;
  return (d + make_interval(hours => p_hour, mins => p_minute)) at time zone 'Asia/Kolkata';
end $$;
-- the first Sunday at least 3 days ahead (always within 9 days)
create function pg_temp.sunday() returns timestamptz language plpgsql as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date + 3;
begin
  while extract(isodow from d) <> 7 loop d := d + 1; end loop;
  return (d + interval '11 hours') at time zone 'Asia/Kolkata';
end $$;
grant execute on function pg_temp.slot(integer, integer, integer), pg_temp.sunday() to authenticated, service_role;

create temp table ip (k text primary key, v uuid);
grant all on ip to authenticated, service_role;
insert into ip select 'app', a.id from career_applications a join auth.users u on u.id = a.applicant_id join career_postings j on j.id = a.posting_id
  where u.email = 'rr.c2@example.com' and j.title = 'RR Backend A';
insert into ip select 'cand', applicant_id from career_applications where id = (select v from ip where k = 'app');
insert into ip select 'other', id from auth.users where email = 'rr.c1@example.com';
insert into ip select 'post', posting_id from career_applications where id = (select v from ip where k = 'app');
insert into ip select 'otherapp', (select a.id from career_applications a where a.applicant_id = (select v from ip where k = 'other') order by a.created_at limit 1);
select test.check((select count(*) = 5 from ip where v is not null), 'fixture: a candidate, their application to Recruiter 1''s vacancy, another candidate');
-- remember the fixture, then set it up: interview stage, no required assessment (checked separately below), nothing scheduled or proposed
create temp table ip_orig as select a.id, a.stage, j.required_steps from career_applications a join career_postings j on j.id = a.posting_id where a.id = (select v from ip where k = 'app');
update career_applications set stage = 'INTERVIEW' where id = (select v from ip where k = 'app');
update career_postings set required_steps = '{}' where id = (select v from ip where k = 'post');
delete from career_interview_proposals where application_id = (select v from ip where k = 'app');
update career_interviews set status = 'CANCELLED' where application_id = (select v from ip where k = 'app') and status = 'SCHEDULED';
create temp table ipp (k text primary key, v uuid);
grant all on ipp to authenticated, service_role;

-- ------------------------------------------------------------------ the candidate proposes one time
\echo '   the candidate proposes one time'
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select (x -> 'applications' -> 0 ->> 'canPropose')::boolean from (select career_interview_proposals() x) y), 'at the interview stage the candidate may propose a time');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 9, 30))$$, 'before 10:00 is refused', 'between 10:00 and 18:00');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 18, 0))$$, 'from 18:00 is refused', 'between 10:00 and 18:00');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.sunday())$$, 'a Sunday is refused', 'Monday to Saturday');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), now() + interval '3 hours')$$, 'less than 24 hours ahead is refused', 'at least 24 hours');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), now() + interval '20 days')$$, 'more than 14 days ahead is refused', 'within the next 14 days');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), null)$$, 'a time is required', 'Choose a date and time');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 11), repeat('x', 501))$$, 'the note is limited', 'under 500');
select test.must_fail($$select career_interview_propose(gen_random_uuid(), pg_temp.slot(4, 11))$$, 'an unknown application is not found', 'NOT_FOUND');
select test.must_fail($$select career_interview_propose((select v from ip where k = 'otherapp'), pg_temp.slot(4, 11))$$,
  'someone else''s application is not found', 'NOT_FOUND');
insert into ipp select 'p1', (career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 11), 'Mornings suit me') ->> 'id')::uuid;
reset role;
select test.check((select p.side = 'CANDIDATE' and p.status = 'PENDING' and p.note = 'Mornings suit me' and p.round = 'HR' from career_interview_proposals p where p.id = (select v from ipp where k = 'p1')),
  'the proposal is saved as the candidate''s, waiting, with the note');
set role authenticated;
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(5, 11))$$, 'one proposal waits at a time', 'already waiting');
select test.check((select (x -> 'applications' -> 0 ->> 'canPropose')::boolean = false and x -> 'applications' -> 0 ->> 'awaiting' = 'HR'
                          and jsonb_array_length(x -> 'items') = 1 and x -> 'items' -> 0 ->> 'awaiting' = 'HR'
                     from (select career_interview_proposals() x) y), 'the candidate sees it waiting for HR, and may not propose another');
select test.check((career_interview_reply((select v from ipp where k = 'p1'), 'WITHDRAW', null, 'I will send another time') ->> 'status') = 'WITHDRAWN', 'the candidate can withdraw their own proposal');
insert into ipp select 'p2', (career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 11, 30)) ->> 'id')::uuid;

-- ------------------------------------------------------------------ nobody else
\echo '   nobody else reads or answers it'
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'other'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_interview_reply((select v from ipp where k = 'p2'), 'WITHDRAW')$$, 'another candidate cannot answer it', 'NOT_FOUND');
select test.check((select jsonb_array_length(x -> 'items') = 0 from (select career_interview_proposals() x) y), 'another candidate sees none of it');
select test.must_fail($$select count(*) from career_interview_proposals$$, 'the table cannot be read directly', 'permission denied');
reset role;
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select test.must_fail($$select career_interview_proposals()$$, 'a visitor cannot use the candidate functions', 'permission denied');
select test.must_fail($$select recruiter_interview_requests()$$, 'nor the Recruiter ones', 'permission denied');
reset role;
set role authenticated;
select test.login('tm_a');
select test.must_fail($$select recruiter_interview_requests()$$, 'another department cannot list the requests', 'FORBIDDEN');
select test.must_fail($$select recruiter_interview_proposals((select v from ip where k = 'app'))$$, 'nor read one application''s proposals', 'FORBIDDEN');
select test.login('rr_rec2');
select test.must_fail($$select recruiter_interview_proposals((select v from ip where k = 'app'))$$, 'another Recruiter cannot read it', 'NOT_FOUND');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'DECLINE', '{"note":"No thanks"}')$$, 'nor answer it', 'NOT_FOUND');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 12), 'location', 'Pune'))$$, 'nor propose a time on it', 'NOT_FOUND');
select test.check((select jsonb_array_length(recruiter_interview_requests() -> 'items') = 0), 'another Recruiter''s request list does not show it');

-- ------------------------------------------------------------------ HR answers, and proposes another time
\echo '   the Recruiter of the vacancy answers: another time, and the back and forth'
select test.login('rr_rec1');
select test.check((select count(*) = 1 and bool_and(i ->> 'awaiting' = 'HR' and i ->> 'candidate' is not null and i ->> 'vacancy' = 'RR Backend A')
                     from jsonb_array_elements(recruiter_interview_requests() -> 'items') i where (i ->> 'id')::uuid = (select v from ipp where k = 'p2')),
  'the Recruiter sees the request with the candidate and the vacancy, waiting for HR');
select test.check((select (x ->> 'canPropose')::boolean = false and jsonb_array_length(x -> 'items') = 2 from (select recruiter_interview_proposals((select v from ip where k = 'app')) x) y),
  'and the thread: the withdrawn one and the waiting one');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'ACCEPT', '{}')$$, 'accepting needs a place or link', 'where or how');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'DECLINE', '{}')$$, 'declining needs a reason', 'Write why');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'COUNTER', jsonb_build_object('startsAt', now() + interval '10 minutes', 'location', 'Pune office'))$$, 'another time must be at least an hour ahead', 'at least 1 hour');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'COUNTER', jsonb_build_object('startsAt', pg_temp.sunday(), 'location', 'Pune office'))$$, 'another time cannot be a Sunday', 'Monday to Saturday');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'MAYBE', '{}')$$, 'an unknown action is refused', 'Choose accept');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'WITHDRAW', '{}')$$, 'HR cannot withdraw the candidate''s proposal', 'only withdraw a time you proposed');
insert into ipp select 'p3', (recruiter_interview_reply((select v from ipp where k = 'p2'), 'COUNTER', jsonb_build_object('startsAt', pg_temp.slot(5, 15), 'location', 'Pune office', 'mode', 'IN_PERSON', 'note', 'The afternoon works for us')) ->> 'id')::uuid;
reset role;
select test.check((select (select status from career_interview_proposals where id = (select v from ipp where k = 'p2')) = 'COUNTERED'
                      and p.side = 'HR' and p.status = 'PENDING' and p.location = 'Pune office' and p.mode = 'IN_PERSON'
                     from career_interview_proposals p where p.id = (select v from ipp where k = 'p3')),
  'HR''s other time is the new waiting proposal; the candidate''s was answered (countered)');
set role authenticated;
select test.login('rr_rec1');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p3'), 'ACCEPT', '{"location":"x"}')$$, 'HR cannot accept their own proposal', 'your own proposal');
select test.must_fail($$select recruiter_interview_reply((select v from ipp where k = 'p2'), 'DECLINE', '{"note":"late"}')$$, 'an answered proposal cannot be answered again', 'already been answered');

\echo '   the candidate proposes another time, HR accepts: it becomes the interview'
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select x -> 'applications' -> 0 ->> 'awaiting' = 'CANDIDATE' from (select career_interview_proposals() x) y), 'the candidate sees HR''s proposal waiting for them');
select test.must_fail($$select career_interview_reply((select v from ipp where k = 'p3'), 'COUNTER', pg_temp.sunday())$$, 'their other time follows the same rules (no Sunday)', 'Monday to Saturday');
insert into ipp select 'p4', (career_interview_reply((select v from ipp where k = 'p3'), 'COUNTER', pg_temp.slot(6, 16), 'Afternoon is better for me') ->> 'id')::uuid;
select test.must_fail($$select career_interview_reply((select v from ipp where k = 'p4'), 'ACCEPT')$$, 'the candidate cannot accept their own proposal', 'your own proposal');
select test.login('rr_rec1');
select test.check((recruiter_interview_reply((select v from ipp where k = 'p4'), 'ACCEPT', jsonb_build_object('location', 'Zoom: link sent by mail', 'mode', 'VIDEO')) ->> 'status') = 'ACCEPTED', 'HR accepts the candidate''s other time');
reset role;
select test.check((select i.scheduled_at = p.starts_at and i.status = 'SCHEDULED' and i.booked_by = 'HR' and i.mode = 'VIDEO' and i.location = 'Zoom: link sent by mail' and i.round = 'HR'
                          and p.status = 'ACCEPTED' and p.interview_id = i.id
                     from career_interview_proposals p join career_interviews i on i.id = p.interview_id where p.id = (select v from ipp where k = 'p4')),
  'the accepted time is now the ordinary scheduled interview (booked by HR) and the proposal points at it');
select test.check((select count(*) >= 1 from notifications where type = 'RECRUITER_INTERVIEW_BOOKED' and recipient_id = test.id('rr_rec1')), 'the Recruiter is told the interview is booked (the existing notice)');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((select (x -> 'applications' -> 0 ->> 'canPropose')::boolean and x -> 'applications' -> 0 ->> 'awaiting' is null from (select career_interview_proposals() x) y), 'once scheduled nothing waits, and the candidate may still ask for another time');

\echo '   one interview per round: a new time replaces the booked one'
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(6, 16))$$, 'the booked time itself is not another time', 'already booked for this time');
insert into ipp select 'm1', (career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(8, 11), 'I have an exam that day') ->> 'id')::uuid;
reset role;
select test.check((select count(*) = 1 and bool_and(scheduled_at = pg_temp.slot(6, 16)) from career_interviews where application_id = (select v from ip where k = 'app') and status = 'SCHEDULED'), 'while the request waits the booked interview stays');
select test.check((select round = 'HR' and mode = 'VIDEO' and location = 'Zoom: link sent by mail' from career_interview_proposals where id = (select v from ipp where k = 'm1')), 'the request carries the booked round, place and mode');
select test.check((select count(*) = 1 from notifications where type = 'RECRUITER_INTERVIEW_PROPOSED' and title like 'Asked to move the interview%' and entity_id = (select v from ip where k = 'app')), 'HR is told the candidate asks to move it');
set role authenticated;
select test.login('rr_rec1');
select recruiter_interview_reply((select v from ipp where k = 'm1'), 'ACCEPT', '{"location":"Zoom: new link","mode":"VIDEO"}');
select test.must_fail($$select recruiter_interview_save((select v from ip where k = 'app'), jsonb_build_object('action', 'SCHEDULE', 'round', 'HR', 'scheduledAt', pg_temp.slot(9, 11), 'location', 'Pune office'))$$,
  'scheduling the same round twice is refused', 'Use Reschedule');
select recruiter_interview_save((select v from ip where k = 'app'), jsonb_build_object('action', 'SCHEDULE', 'round', 'DEPARTMENT_HEAD', 'scheduledAt', pg_temp.slot(9, 12), 'location', 'Pune office'));
reset role;
select test.check((select count(*) = 1 and bool_and(scheduled_at = pg_temp.slot(8, 11) and rescheduled_from is not null) from career_interviews where application_id = (select v from ip where k = 'app') and round = 'HR' and status = 'SCHEDULED'),
  'after HR accepts there is one HR interview, at the new time, pointing at the one it replaced');
select test.check((select count(*) = 1 from career_interviews where application_id = (select v from ip where k = 'app') and round = 'DEPARTMENT_HEAD' and status = 'SCHEDULED'), 'another round is a separate interview');
-- a past interview nobody recorded does not count beside the new time either
update career_interviews set scheduled_at = now() - interval '1 hour' where application_id = (select v from ip where k = 'app') and round = 'HR' and status = 'SCHEDULED';
set role authenticated;
insert into ipp select 'm2', (recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('round', 'HR', 'startsAt', pg_temp.slot(7, 15), 'location', 'Pune office')) ->> 'id')::uuid;
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select career_interview_reply((select v from ipp where k = 'm2'), 'ACCEPT');
reset role;
select test.check((select count(*) = 1 from career_interviews where application_id = (select v from ip where k = 'app') and round = 'HR' and status = 'SCHEDULED'), 'a missed interview is replaced by the newly agreed time');
begin;
update career_mail_jobs set status = 'SENT' where status = 'PENDING' and event_id not in (select id from career_events where application_id = (select v from ip where k = 'app') order by created_at desc limit 1);
select test.check((select bool_and((x ->> 'at')::timestamptz = pg_temp.slot(7, 15)) and count(*) = 1 from jsonb_array_elements(career_mail_claim(false)) x), 'the e-mail about the interview carries its time');
rollback;

\echo '   HR proposes a time, the candidate declines, HR proposes another, the candidate accepts'
reset role;
update career_interviews set status = 'CANCELLED' where application_id = (select v from ip where k = 'app') and status = 'SCHEDULED';
set role authenticated;
select test.login('rr_asst');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 12)))$$, 'HR must say where or how', 'where or how');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 12), 'location', 'Pune', 'round', 'BOARD'))$$, 'the round must be a real one', 'interview round');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 12), 'location', 'Pune', 'mode', 'TELEPATHY'))$$, 'the mode must be a real one', 'interview mode');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 9), 'location', 'Pune'))$$, 'HR''s time follows the hours too', 'between 10:00 and 18:00');
insert into ipp select 'p5', (recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('round', 'HR', 'startsAt', pg_temp.slot(5, 12), 'location', 'Pune office', 'mode', 'IN_PERSON', 'note', 'Please bring an ID'))->> 'id')::uuid;
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(6, 12), 'location', 'Pune'))$$, 'HR cannot propose while a time waits', 'already waiting');
select test.check((select count(*) = 1 from jsonb_array_elements(recruiter_interview_requests() -> 'items') i where (i ->> 'id')::uuid = (select v from ipp where k = 'p5') and i ->> 'awaiting' = 'CANDIDATE'),
  'the HR Assistant sees every proposal; this one waits for the candidate');
reset role;
select test.check((select count(*) >= 1 from career_events where application_id = (select v from ip where k = 'app') and kind = 'CAREER_INTERVIEW_UPDATED' and detail ->> 'status' = 'PROPOSED'),
  'the candidate is told through the existing interview update (which is also e-mailed)');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((career_interview_reply((select v from ipp where k = 'p5'), 'DECLINE', null, 'I cannot come at noon') ->> 'status') = 'DECLINED', 'the candidate can decline with a reason');
select test.login('rr_rec1');
insert into ipp select 'p6', (recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(6, 11), 'location', 'Pune office', 'mode', 'IN_PERSON')) ->> 'id')::uuid;
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((career_interview_reply((select v from ipp where k = 'p6'), 'ACCEPT') ->> 'status') = 'ACCEPTED', 'the candidate accepts HR''s other time');
reset role;
select test.check((select i.scheduled_at = p.starts_at and i.booked_by = 'CANDIDATE' and i.location = 'Pune office' and i.mode = 'IN_PERSON' and p.interview_id = i.id and i.status = 'SCHEDULED'
                     from career_interview_proposals p join career_interviews i on i.id = p.interview_id where p.id = (select v from ipp where k = 'p6')),
  'it is the ordinary scheduled interview, booked by the candidate, with HR''s place and mode');
select test.check((select count(*) = 1 from career_interviews where application_id = (select v from ip where k = 'app') and status = 'SCHEDULED'), 'exactly one interview is scheduled');

\echo '   a direct booking by HR closes the waiting proposal'
update career_interviews set status = 'CANCELLED' where application_id = (select v from ip where k = 'app') and status = 'SCHEDULED';
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
insert into ipp select 'p7', (career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(7, 11)) ->> 'id')::uuid;
select test.login('rr_rec1');
select recruiter_interview_save((select v from ip where k = 'app'), jsonb_build_object('action', 'SCHEDULE', 'round', 'HR', 'scheduledAt', pg_temp.slot(8, 11), 'location', 'Pune office'));
reset role;
select test.check((select status = 'CANCELLED' and reply_reason = 'An interview was scheduled directly.' from career_interview_proposals where id = (select v from ipp where k = 'p7')),
  'scheduling directly (the existing screen) closes the proposal that was waiting');
update career_interviews set status = 'CANCELLED' where application_id = (select v from ip where k = 'app') and status = 'SCHEDULED';

-- ------------------------------------------------------------------ the gate and the limit
\echo '   the gate and the limit'
update career_applications set stage = 'ASSESSMENT' where id = (select v from ip where k = 'app');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 11))$$, 'before the interview stage the candidate cannot propose', 'interview stage');
select test.check((select jsonb_array_length(x -> 'applications') = 0 from (select career_interview_proposals() x) y), 'and is not offered the option');
select test.login('rr_rec1');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 12), 'location', 'Pune'))$$, 'HR cannot propose before the interview stage either', 'interview stage');
reset role;
update career_applications set stage = 'INTERVIEW' where id = (select v from ip where k = 'app');
update career_postings set required_steps = array['ASSESSMENT'] where id = (select v from ip where k = 'post');
update career_attempts set passed = false where application_id = (select v from ip where k = 'app');
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 11))$$, 'a vacancy that requires a passed assessment keeps the gate shut', 'passed assessment');
reset role;
update career_postings set required_steps = '{}' where id = (select v from ip where k = 'post');
-- ten proposals have been made: no more (HR schedules directly)
insert into career_interview_proposals (application_id, side, proposed_by, starts_at, status)
  select (select v from ip where k = 'app'), 'CANDIDATE', (select v from ip where k = 'cand'), pg_temp.slot(4, 11), 'WITHDRAWN' from generate_series(1, 10);
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from ip where k = 'cand'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select career_interview_propose((select v from ip where k = 'app'), pg_temp.slot(4, 11))$$, 'after ten proposals the candidate is asked to wait for HR', 'too many proposals');
select test.login('rr_rec1');
select test.must_fail($$select recruiter_interview_propose((select v from ip where k = 'app'), jsonb_build_object('startsAt', pg_temp.slot(5, 12), 'location', 'Pune'))$$, 'and HR is told to schedule directly', 'Schedule the interview directly');
reset role;

-- ------------------------------------------------------------------ the notices
\echo '   the notices'
select test.check((select count(*) >= 2 from notifications where type = 'RECRUITER_INTERVIEW_PROPOSED' and recipient_id = test.id('rr_rec1')),
  'the Recruiter was told about the candidate''s proposals');

-- ------------------------------------------------------------------ clean up
delete from career_interview_proposals where application_id = (select v from ip where k = 'app');
delete from career_interviews where application_id = (select v from ip where k = 'app');
update career_applications set stage = (select stage from ip_orig) where id = (select v from ip where k = 'app');
update career_postings set required_steps = (select required_steps from ip_orig) where id = (select v from ip where k = 'post');
\echo '   ok: interview time proposals'

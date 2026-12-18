-- =============================================================================
-- Talent pool (migration 20270504000150): a candidate joins or leaves on their own row only; every HR staff member reads the pool, nobody
-- else does; the daily run e-mails a match once per vacancy, at most 3 per week, never for a role already applied to, never from hobbies,
-- and stops when the candidate leaves.
-- Runs after recruiter_workflow_test.sql (same database): reuses its users rr_rec1 (Recruiter), rr_asst (HR Assistant), tm_a (another
-- department) and its candidates rr.c1 / rr.c2. Cleans up after itself.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Talent pool: own choice only, HR staff only, matching, the weekly limit, leaving'
reset role;
\i supabase/migrations/20270504000150_career_talent_pool.sql
\i supabase/migrations/20270504000150_career_talent_pool.sql
-- that re-run brings back the older function bodies: apply the newer migration (kinds of work, 20270509000200) over them again
\i supabase/migrations/20270509000200_career_talent_kinds.sql

create temp table tp (k text primary key, v uuid);
grant all on tp to authenticated, service_role;
insert into tp select 'c1', id from auth.users where email = 'rr.c1@example.com';
insert into tp select 'c2', id from auth.users where email = 'rr.c2@example.com';
insert into tp select 'applied', (select a.posting_id from career_applications a where a.applicant_id = (select v from tp where k = 'c1') order by a.created_at limit 1);
select test.check((select count(*) = 3 from tp where v is not null), 'fixture: two candidates and a vacancy candidate 1 applied for');
create temp table tp_orig as select id, skills from career_applicants where id in (select v from tp where k in ('c1', 'c2'));
create temp table tp_post as select id, skills, title, published_at from career_postings where id = (select v from tp where k = 'applied');
update career_applicants set skills = 'Canva, MS Excel', talent_pool_at = null, talent_pool_left_at = null where id = (select v from tp where k = 'c1');
update career_applicants set skills = '', talent_pool_at = null, talent_pool_left_at = null where id = (select v from tp where k = 'c2');
-- vacancies published today (the department is HR; the triggers set the code and the published date)
insert into hr_positions (title, department_id, is_open) select t, (select id from departments where slug = 'hr' and facet_of is null), true
  from unnest(array['TP Designer', 'TP Excel Intern', 'TP Canva Artist']) t on conflict do nothing;
insert into career_postings (position_id, title, description, location, employment_type, vacancy_status, skills, team)
  select p.id, p.title, 'A test vacancy for the talent pool test.', 'Pune', case when p.title = 'TP Excel Intern' then 'INTERNSHIP' else 'FULL_TIME' end, 'OPEN',
         case when p.title = 'TP Excel Intern' then 'Excel' when p.title = 'TP Designer' then 'Photoshop' else 'Canva' end, 'Design'
    from hr_positions p where p.title like 'TP %' and not exists (select 1 from career_postings j where j.title = p.title);
-- the vacancy candidate 1 already applied for also asks for Canva and is new: it must still not be sent to them
update career_postings set skills = 'Canva', published_at = now() where id = (select v from tp where k = 'applied');
insert into tp select 'designer', id from career_postings where title = 'TP Designer';
-- a ready resume for each candidate
insert into career_files (applicant_id, file_name, size_bytes, status, storage_provider, storage_path)
  select v, 'pool.pdf', 1000, 'READY', 'SUPABASE', v::text || '/tp-pool.pdf' from tp where k in ('c1', 'c2');
insert into tp select 'file1', id from career_files where storage_path = (select v from tp where k = 'c1')::text || '/tp-pool.pdf';
insert into tp select 'file2', id from career_files where storage_path = (select v from tp where k = 'c2')::text || '/tp-pool.pdf';

-- ------------------------------------------------------------------ the candidate's own choice
\echo '   the candidate joins on their own row'
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tp where k = 'c1'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((career_talent_pool() ->> 'member')::boolean = false, 'not a member before joining');
select test.must_fail($$select career_talent_pool_set('{"join": "yes"}')$$, 'join must be true or false', 'join or leave');
select test.must_fail($$select career_talent_pool_set(jsonb_build_object('join', true, 'hobbies', repeat('x', 501)))$$, 'hobbies are limited', 'under 500');
select test.must_fail($$select career_talent_pool_set('{"join": true, "jobType": "CEO"}')$$, 'the job type is one of three', 'full time, internship or either');
select test.check((select (x ->> 'member')::boolean and x ->> 'interests' = 'graphic design' and x ->> 'hobbies' = 'cricket, canva' and x ->> 'jobType' = 'FULL_TIME'
                  from (select career_talent_pool_set('{"join": true, "interests": "graphic design", "hobbies": "cricket, canva", "jobType": "FULL_TIME"}') x) y),
  'joining saves the interests, the hobbies and the job type');
select test.check((select (x ->> 'member')::boolean from (select career_talent_pool_set('{"join": true}') x) y), 'joining again changes nothing');
reset role;
select test.check((select talent_interests = 'graphic design' from career_applicants where id = (select v from tp where k = 'c1')), 'and keeps what was saved');
select test.check((select talent_pool_at is null from career_applicants where id = (select v from tp where k = 'c2')), 'the other candidate is untouched');
-- candidate 2 joins with hobbies that name a skill, and no skills or interests: hobbies must never match
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tp where k = 'c2'), 'role', 'authenticated')::text, false);
set role authenticated;
select career_talent_pool_set('{"join": true, "hobbies": "canva, photoshop", "jobType": "ANY"}');
reset role;

-- ------------------------------------------------------------------ who reads the pool
\echo '   HR staff read the pool; nobody else'
select test.login('tm_a');
select test.must_fail($$select recruiter_talent_pool()$$, 'staff outside HR are refused', 'FORBIDDEN');
select test.must_fail($$select recruiter_talent_resume((select v from tp where k = 'file1'))$$, 'and cannot open a resume', 'FORBIDDEN');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tp where k = 'c2'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select recruiter_talent_pool()$$, 'a candidate cannot read the pool', 'FORBIDDEN');
reset role;
select test.login('rr_rec1');
select test.check((select x -> 'items' @> jsonb_build_array(jsonb_build_object('id', (select v from tp where k = 'c1'), 'interests', 'graphic design', 'hobbies', 'cricket, canva'))
                   from (select recruiter_talent_pool() x) y), 'a Recruiter sees the candidate with interests and hobbies');
select test.check((select not (x -> 'items' -> 0 ? 'phone') and not (x -> 'items' -> 0 ? 'email') from (select recruiter_talent_pool() x) y), 'the list holds no phone or e-mail');
select test.check((select (x ->> 'total')::int = 1 from (select recruiter_talent_pool('cricket') x) y), 'the search finds hobbies too');
select test.check((recruiter_talent_resume((select v from tp where k = 'file1')) ->> 'id')::uuid = (select v from tp where k = 'file1'), 'the Recruiter can open a member''s resume');
select test.must_fail($$select recruiter_talent_resume(gen_random_uuid())$$, 'an unknown file is not found', 'NOT_FOUND');
select test.login('rr_asst');
select test.check((select (x ->> 'total')::int >= 2 from (select recruiter_talent_pool() x) y), 'the HR Assistant sees the pool too');
reset role;

-- ------------------------------------------------------------------ the daily run
\echo '   the daily run'
select test.check((career_talent_match_run() ->> 'alerts')::int >= 1, 'the run sends alerts');
select test.check((select count(*) = 1 from career_talent_alerts where applicant_id = (select v from tp where k = 'c1') and posting_id = (select id from career_postings where title = 'TP Canva Artist')),
  'a skill (Canva) matches');
select test.check((select count(*) = 1 from career_talent_alerts where applicant_id = (select v from tp where k = 'c1') and posting_id = (select v from tp where k = 'designer')),
  'an interest matches the start of a word (design -> Designer)');
select test.check((select count(*) = 0 from career_talent_alerts where posting_id = (select id from career_postings where title = 'TP Excel Intern')),
  'a different job type is not sent (they asked for full time)');
select test.check((select count(*) = 0 from career_talent_alerts where posting_id = (select v from tp where k = 'applied') and applicant_id = (select v from tp where k = 'c1')),
  'a role they already applied for is not sent');
select test.check((select count(*) = 0 from career_talent_alerts where applicant_id = (select v from tp where k = 'c2')), 'hobbies never match');
select test.check((select count(*) = 2 from career_talent_alerts where applicant_id = (select v from tp where k = 'c1')), 'so far: two alerts');
-- three more matching roles are published: only one more is sent this week (3 a week)
insert into hr_positions (title, department_id, is_open) select t, (select id from departments where slug = 'hr' and facet_of is null), true
  from unnest(array['TP Canva Lead', 'TP Canva Editor', 'TP Canva Maker']) t on conflict do nothing;
insert into career_postings (position_id, title, description, location, employment_type, vacancy_status, skills, team)
  select p.id, p.title, 'A test vacancy for the talent pool test.', 'Pune', 'FULL_TIME', 'OPEN', 'Canva', 'Design'
    from hr_positions p where p.title in ('TP Canva Lead', 'TP Canva Editor', 'TP Canva Maker') and not exists (select 1 from career_postings j where j.title = p.title);
select test.check((career_talent_match_run() ->> 'alerts')::int = 1, 'three new matches, but only one more alert this week');
select test.check((select count(*) = 3 from career_talent_alerts where applicant_id = (select v from tp where k = 'c1') and created_at > now() - interval '7 days'),
  'at most 3 alerts a week, however many roles match');
select test.check((select bool_and(e.kind = 'CAREER_NEW_ROLE' and e.detail ? 'title') and bool_and(m.recipient = 'rr.c1@example.com' and m.status = 'PENDING')
                   from career_talent_alerts t join career_events e on e.id = t.event_id join career_mail_jobs m on m.event_id = e.id
                   where t.applicant_id = (select v from tp where k = 'c1')), 'each alert is an Updates note and an e-mail waiting to be sent');
select test.check((career_talent_match_run() ->> 'alerts')::int = 0, 'running again sends nothing more this week');
begin;
-- (inside a transaction that is rolled back: other tests' waiting e-mails are set aside so ours are among the 10 the sender takes)
update career_mail_jobs set status = 'SENT' where status = 'PENDING' and event_id not in (select event_id from career_talent_alerts where event_id is not null);
select test.check((select bool_or(x ->> 'kind' = 'CAREER_NEW_ROLE' and x ? 'title' and x ? 'postingId') from jsonb_array_elements(career_mail_claim(false)) x),
  'the e-mail sender learns that it is a new-role alert and its title');
rollback;
-- a week later the limit opens again
update career_talent_alerts set created_at = now() - interval '8 days' where applicant_id = (select v from tp where k = 'c1');
select test.check((career_talent_match_run() ->> 'alerts')::int >= 1, 'a week later the remaining matches are sent');
select test.check((select count(*) = 0 from (select posting_id from career_talent_alerts where applicant_id = (select v from tp where k = 'c1') group by posting_id having count(*) > 1) d),
  'never twice for the same vacancy');

-- ------------------------------------------------------------------ leaving
\echo '   leaving stops everything'
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tp where k = 'c1'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((career_talent_pool_set('{"join": false}') ->> 'member')::boolean = false, 'the candidate can leave');
reset role;
select test.login('rr_rec1');
select test.check((select not (x -> 'items' @> jsonb_build_array(jsonb_build_object('id', (select v from tp where k = 'c1')))) from (select recruiter_talent_pool() x) y), 'after leaving they are not in HR''s list');
select test.must_fail($$select recruiter_talent_resume((select v from tp where k = 'file1'))$$, 'and their resume cannot be opened from the pool', 'NOT_FOUND');
reset role;
update career_talent_alerts set created_at = now() - interval '30 days' where applicant_id = (select v from tp where k = 'c1');
insert into hr_positions (title, department_id, is_open) values ('TP Canva Late', (select id from departments where slug = 'hr' and facet_of is null), true) on conflict do nothing;
insert into career_postings (position_id, title, description, location, employment_type, vacancy_status, skills)
  select id, title, 'A test vacancy for the talent pool test.', 'Pune', 'FULL_TIME', 'OPEN', 'Canva' from hr_positions where title = 'TP Canva Late'
   and not exists (select 1 from career_postings where title = 'TP Canva Late');
select career_talent_match_run();
select test.check((select count(*) = 0 from career_talent_alerts where applicant_id = (select v from tp where k = 'c1') and posting_id = (select id from career_postings where title = 'TP Canva Late')),
  'after leaving no more alerts are sent');

-- ------------------------------------------------------------------ clean up
create temp table tp_events as select event_id from career_talent_alerts where applicant_id in (select v from tp where k in ('c1', 'c2'));
delete from career_talent_alerts where applicant_id in (select v from tp where k in ('c1', 'c2'));
delete from career_mail_jobs where event_id in (select event_id from tp_events);
delete from career_events where id in (select event_id from tp_events);
delete from career_files where id in (select v from tp where k in ('file1', 'file2'));
delete from career_postings where title like 'TP %';
delete from hr_positions where title like 'TP %';
update career_postings p set skills = o.skills, published_at = o.published_at from tp_post o where p.id = o.id;
update career_applicants a set skills = o.skills, talent_pool_at = null, talent_pool_left_at = null, talent_interests = '', talent_hobbies = '', talent_job_type = 'ANY'
  from tp_orig o where a.id = o.id;
\echo '   ok: talent pool'

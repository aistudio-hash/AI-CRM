-- =============================================================================
-- Talent pool kinds of work (migration 20270509000200): a candidate picks up to 3 kinds of work on their own row only; HR staff filter the
-- Talent Pool by kind ('NONE' = not chosen) and nobody else can; the daily run also matches a chosen kind to a vacancy's title or team;
-- the old two-argument call of the HR list still works. Runs after career_talent_pool_test.sql (same database): reuses its users rr_rec1
-- (Recruiter) and tm_a (another department) and the candidates rr.c1 / rr.c2. Cleans up after itself.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Talent pool kinds: own choice only, up to 3 from the list, HR filter, matching, old call'
reset role;
\i supabase/migrations/20270509000200_career_talent_kinds.sql
\i supabase/migrations/20270509000200_career_talent_kinds.sql

create temp table tk (k text primary key, v uuid);
grant all on tk to authenticated, service_role;
insert into tk select 'c1', id from auth.users where email = 'rr.c1@example.com';
insert into tk select 'c2', id from auth.users where email = 'rr.c2@example.com';
select test.check((select count(*) = 2 from tk where v is not null), 'fixture: two candidates');
create temp table tk_orig as select id, skills from career_applicants where id in (select v from tk);
update career_applicants set skills = '', talent_pool_at = null, talent_pool_left_at = null, talent_interests = '', talent_hobbies = '', talent_job_type = 'ANY', talent_kinds = '{}'
  where id in (select v from tk);

-- ------------------------------------------------------------------ the candidate's own choice
\echo '   the candidate chooses kinds on their own row'
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tk where k = 'c1'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.check((career_talent_pool() -> 'kinds') = '[]'::jsonb, 'no kinds before choosing');
select test.must_fail($$select career_talent_pool_set('{"join": true, "kinds": "SALES"}')$$, 'kinds must be a list', 'kinds of work from the list');
select test.must_fail($$select career_talent_pool_set('{"join": true, "kinds": ["PILOT"]}')$$, 'a kind outside the list is refused', 'kinds of work from the list');
select test.must_fail($$select career_talent_pool_set('{"join": true, "kinds": ["sales"]}')$$, 'the kinds are upper case', 'kinds of work from the list');
select test.must_fail($$select career_talent_pool_set('{"join": true, "kinds": [1, null]}')$$, 'numbers and nulls are refused', 'kinds of work from the list');
select test.must_fail($$select career_talent_pool_set('{"join": true, "kinds": ["SALES", "TECH", "DESIGN", "HR"]}')$$, 'at most 3 kinds', 'up to 3');
select test.check((career_talent_pool() -> 'kinds') = '[]'::jsonb, 'a refused choice saves nothing');
select test.check((select x -> 'kinds' = '["SALES", "TECH"]'::jsonb and (x ->> 'member')::boolean
                  from (select career_talent_pool_set('{"join": true, "kinds": ["TECH", "SALES", "TECH"]}') x) y),
  'joining saves the kinds (a repeated kind counts once)');
select test.check((select x -> 'kinds' = '["SALES", "TECH"]'::jsonb from (select career_talent_pool_set('{"join": true, "interests": "billing"}') x) y),
  'saving without kinds keeps the kinds');
select test.check((select x -> 'kinds' = '["MARKETING"]'::jsonb from (select career_talent_pool_set('{"join": true, "kinds": ["MARKETING"]}') x) y), 'the kinds can be changed');
reset role;
select test.check((select talent_kinds = array['MARKETING'] from career_applicants where id = (select v from tk where k = 'c1')), 'saved in the applicant row');
select test.check((select talent_kinds = '{}' from career_applicants where id = (select v from tk where k = 'c2')), 'the other candidate is untouched');
-- the table itself refuses what the function refuses
select test.must_fail($$update career_applicants set talent_kinds = array['PILOT'] where id = (select v from tk where k = 'c1')$$, 'the table refuses an unknown kind', 'career_applicants_talent_kinds_check');
select test.must_fail($$update career_applicants set talent_kinds = array['SALES','TECH','DESIGN','HR'] where id = (select v from tk where k = 'c1')$$, 'and more than 3', 'career_applicants_talent_kinds_check');
-- candidate 1 sets SALES and TECH; candidate 2 joins without kinds
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tk where k = 'c1'), 'role', 'authenticated')::text, false);
set role authenticated;
select career_talent_pool_set('{"join": true, "kinds": ["SALES", "TECH"]}');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tk where k = 'c2'), 'role', 'authenticated')::text, false);
set role authenticated;
select career_talent_pool_set('{"join": true, "hobbies": "cricket"}');
select test.check((career_talent_pool() -> 'kinds') = '[]'::jsonb, 'a member who never chose has no kinds (shown as Not chosen)');
reset role;

-- ------------------------------------------------------------------ HR filters by kind
\echo '   HR staff filter the pool by kind; nobody else can'
select test.login('tm_a');
select test.must_fail($$select recruiter_talent_pool(null, 1, 'SALES')$$, 'staff outside HR are refused', 'FORBIDDEN');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('sub', (select v from tk where k = 'c2'), 'role', 'authenticated')::text, false);
set role authenticated;
select test.must_fail($$select recruiter_talent_pool(null, 1, 'SALES')$$, 'a candidate cannot read the pool by kind', 'FORBIDDEN');
reset role;
select test.login('rr_rec1');
select test.must_fail($$select recruiter_talent_pool(null, 1, 'PILOT')$$, 'an unknown kind filter is refused', 'kind of work from the list');
select test.check((select x -> 'items' @> jsonb_build_array(jsonb_build_object('id', (select v from tk where k = 'c1'), 'kinds', jsonb_build_array('SALES', 'TECH')))
                   from (select recruiter_talent_pool() x) y), 'HR sees each member''s kinds');
select test.check((select (x ->> 'total')::int = 1 and x -> 'items' -> 0 ->> 'id' = (select v::text from tk where k = 'c1') from (select recruiter_talent_pool(null, 1, 'SALES') x) y),
  'the Sales filter shows only the candidate who chose Sales');
select test.check((select (x ->> 'total')::int = 1 and x -> 'items' -> 0 ->> 'id' = (select v::text from tk where k = 'c1') from (select recruiter_talent_pool(null, 1, 'TECH') x) y),
  'a candidate shows under each of their kinds');
select test.check((select (x ->> 'total')::int = 0 from (select recruiter_talent_pool(null, 1, 'DESIGN') x) y), 'a kind nobody chose shows nobody');
select test.check((select x -> 'items' @> jsonb_build_array(jsonb_build_object('id', (select v from tk where k = 'c2')))
                          and not (x -> 'items' @> jsonb_build_array(jsonb_build_object('id', (select v from tk where k = 'c1'))))
                   from (select recruiter_talent_pool(null, 1, 'NONE') x) y), 'Not chosen shows the member who chose nothing and not the one who did');
select test.check((select (x -> 'kindCounts' ->> 'SALES')::int = 1 and (x -> 'kindCounts' ->> 'TECH')::int = 1 and (x -> 'kindCounts' ->> 'DESIGN')::int = 0
                          and (x -> 'kindCounts' ->> 'NONE')::int >= 1 from (select recruiter_talent_pool() x) y), 'the counts for the filter buttons');
select test.check((select (x ->> 'total')::int = 1 from (select recruiter_talent_pool('cricket', 1, 'NONE') x) y), 'the search and the kind filter work together');
select test.check((select (x ->> 'total')::int = 0 from (select recruiter_talent_pool('cricket', 1, 'SALES') x) y), 'and narrow each other');
select test.check((select (x ->> 'total')::int >= 1 and jsonb_typeof(x -> 'items') = 'array' from (select recruiter_talent_pool('cricket', 1) x) y), 'the old two-argument call still works');
select test.check((select jsonb_typeof(x -> 'items') = 'array' from (select recruiter_talent_pool() x) y), 'and so does the call without arguments');
reset role;

-- ------------------------------------------------------------------ the daily run uses the kinds
\echo '   the daily run matches a chosen kind'
insert into hr_positions (title, department_id, is_open) select t, (select id from departments where slug = 'hr' and facet_of is null), true
  from unnest(array['TK Sales Executive', 'TK Finance Clerk']) t on conflict do nothing;
insert into career_postings (position_id, title, description, location, employment_type, vacancy_status, skills, team)
  select p.id, p.title, 'A test vacancy for the talent pool kinds test.', 'Pune', 'FULL_TIME', 'OPEN', '', case when p.title = 'TK Sales Executive' then 'Sales' else 'Accounts' end
    from hr_positions p where p.title like 'TK %' and not exists (select 1 from career_postings j where j.title = p.title);
select test.check((career_talent_match_run() ->> 'alerts')::int >= 1, 'the run sends alerts');
select test.check((select count(*) = 1 from career_talent_alerts where applicant_id = (select v from tk where k = 'c1') and posting_id = (select id from career_postings where title = 'TK Sales Executive')),
  'a candidate who chose Sales is sent a Sales vacancy (no skills or typed interests needed)');
select test.check((select count(*) = 0 from career_talent_alerts where applicant_id = (select v from tk where k = 'c1') and posting_id = (select id from career_postings where title = 'TK Finance Clerk')),
  'but not an Accounts vacancy');
select test.check((select count(*) = 0 from career_talent_alerts where applicant_id = (select v from tk where k = 'c2')), 'a member who chose nothing is sent nothing');
-- a candidate who chose only Other matches nothing by kind
update career_applicants set talent_kinds = array['OTHER'] where id = (select v from tk where k = 'c2');
update career_talent_alerts set created_at = now() - interval '30 days' where applicant_id = (select v from tk where k = 'c1');
select career_talent_match_run();
select test.check((select count(*) = 0 from career_talent_alerts where applicant_id = (select v from tk where k = 'c2')), 'Other matches nothing by itself');
-- a candidate who left is not matched
update career_applicants set talent_pool_left_at = now(), talent_kinds = array['ACCOUNTS'] where id = (select v from tk where k = 'c2');
select career_talent_match_run();
select test.check((select count(*) = 0 from career_talent_alerts where applicant_id = (select v from tk where k = 'c2')), 'after leaving, a kind is no longer matched');
select test.check((select private.talent_kind_words(array['HR', 'OTHER', 'SALES']) @> array['recruit', 'hr', 'sales']), 'the words each kind looks for');
select test.check((select private.talent_kind_words(null) = '{}'::text[]), 'no kinds, no words');

-- ------------------------------------------------------------------ clean up
create temp table tk_events as select event_id from career_talent_alerts where applicant_id in (select v from tk);
delete from career_talent_alerts where applicant_id in (select v from tk);
delete from career_mail_jobs where event_id in (select event_id from tk_events);
delete from career_events where id in (select event_id from tk_events);
delete from career_postings where title like 'TK %';
delete from hr_positions where title like 'TK %';
update career_applicants a set skills = o.skills, talent_pool_at = null, talent_pool_left_at = null, talent_interests = '', talent_hobbies = '', talent_job_type = 'ANY', talent_kinds = '{}'
  from tk_orig o where a.id = o.id;
\echo '   ok: talent pool kinds'

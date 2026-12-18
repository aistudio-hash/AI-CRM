-- =============================================================================
-- Careers welcome WhatsApp (migration 20270523000100): one queue row per candidate account, the phone and name are cleaned, the server claims and
-- finishes messages (retries after 10 and 30 minutes, FAILED after the third, a lost live attempt never repeated), and only the server (service role)
-- can touch any of it. Nothing is sent: the "provider" is whatever the test records through career_welcome_finish.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- careers welcome WhatsApp'
reset role;
select set_config('request.jwt.claims', '', false);
-- a clean start when the suite is run twice on the same database
delete from career_welcome_whatsapp;
delete from auth.users where email like 'cw.%@example.com';
delete from test.users where name like 'cw\_%';

grant usage on schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.create_auth_user('cw_a', 'cw.a@example.com', '{"candidate_portal":true,"full_name":"cw a"}', '{}'),
       test.create_auth_user('cw_b', 'cw.b@example.com', '{"candidate_portal":true,"full_name":"cw b"}', '{}'),
       test.create_auth_user('cw_c', 'cw.c@example.com', '{"candidate_portal":true,"full_name":"cw c"}', '{}'),
       test.create_auth_user('cw_d', 'cw.d@example.com', '{"candidate_portal":true,"full_name":"cw d"}', '{}');

-- the ids, readable by the roles the test switches to (test.users is not)
create temp table cwids as select name, id from test.users where name like 'cw\_%';
grant select on cwids to anon, authenticated, service_role;
create or replace function pg_temp.u(p text) returns uuid language sql as $$ select id from cwids where name = p $$;

-- ---------------------------------------------------------------- the queue: one row per account, cleaned name and number
set role service_role;
select test.check(career_welcome_enqueue(pg_temp.u('cw_a'), 'priya sharma', '+91 98200 00123'), 'queued: the first time for an account');
select test.check(not career_welcome_enqueue(pg_temp.u('cw_a'), 'Someone Else', '9820000999'), 'asking again for the same account adds nothing (one welcome per candidate, ever)');
reset role;
select test.check((select count(*) = 1 and bool_and(first_name = 'Priya' and phone = '9820000123' and status = 'PENDING' and attempts = 0)
                     from career_welcome_whatsapp where user_id = pg_temp.u('cw_a')),
  'a name typed in lower case gets a capital letter; the first name only; the +91 and the spaces are removed; it waits as PENDING');
set role service_role;
select test.check(career_welcome_enqueue(pg_temp.u('cw_b'), 'McDonald Xavier', '919820000456'), 'a number written 91 plus ten digits is accepted');
select test.check(career_welcome_enqueue(pg_temp.u('cw_c'), '   ', '9820000789'), 'an empty name does not stop it (the message then says Hi There)');
select test.check(not career_welcome_enqueue(pg_temp.u('cw_d'), 'Dev', '1234567890'), 'a number that is not an Indian mobile is refused (nothing queued)');
select test.check(not career_welcome_enqueue(pg_temp.u('cw_d'), 'Dev', 'abc'), 'text instead of a number is refused');
select test.check(not career_welcome_enqueue(null, 'Dev', '9820000321'), 'no account: nothing queued');
reset role;
select test.check((select first_name = 'McDonald' from career_welcome_whatsapp where user_id = pg_temp.u('cw_b')), 'a name with capitals is kept as typed');
select test.check((select count(*) = 0 from career_welcome_whatsapp where user_id = pg_temp.u('cw_d')), 'the refused numbers left no row');
select test.check((select count(*) = 3 from career_welcome_whatsapp), 'three candidates are waiting');

-- ---------------------------------------------------------------- claim: dry run marks them PROCESSING with a lease; a second claim finds nothing
set role service_role;
create temp table cw (k text primary key, v jsonb);
grant all on cw to service_role;
insert into cw values ('c1', career_welcome_claim(5, 'dry_run'));
select test.check((select jsonb_array_length(v) = 3 from cw where k = 'c1'), 'the claim returns the three waiting messages');
select test.check((select v -> 0 ->> 'firstName' = 'Priya' and v -> 0 ->> 'to' = '+919820000123' and (v -> 0 ->> 'attempts')::int = 1 from cw where k = 'c1'),
  'each carries the first name, the number as +91 plus ten digits, and the attempt count');
select test.check(jsonb_array_length(career_welcome_claim(5, 'dry_run')) = 0, 'a second claim finds nothing: they are leased');
select test.must_fail($$select career_welcome_claim(5, 'maybe')$$, 'an unknown mode is refused', 'VALIDATION_ERROR');

-- ---------------------------------------------------------------- finish
create or replace function pg_temp.fin(p_who text, p_outcome text, p_detail text default null, p_ref text default null) returns jsonb language sql as $$
  select career_welcome_finish((select id from public.career_welcome_whatsapp where user_id = pg_temp.u(p_who)), p_outcome, p_detail, null, p_ref) $$;
select test.check(pg_temp.fin('cw_a', 'ACCEPTED', 'ok', 'careers-welcome:x') ->> 'status' = 'ACCEPTED', 'accepted');
select test.check(pg_temp.fin('cw_b', 'DRY_RUN', 'Dry run - not sent') ->> 'status' = 'DRY_RUN', 'a dry run is final: it is not sent later when the mode changes');
select test.must_fail($$select pg_temp.fin('cw_a', 'ACCEPTED')$$, 'a message that is not being processed cannot be finished again', 'CONFLICT');
select test.must_fail($$select pg_temp.fin('cw_c', 'DELIVERED')$$, 'an unknown outcome is refused', 'VALIDATION_ERROR');
reset role;
select test.check((select status = 'ACCEPTED' and accepted_at is not null and provider_ref = 'careers-welcome:x' and detail is null and locked_until is null from career_welcome_whatsapp where user_id = pg_temp.u('cw_a')),
  'accepted keeps the provider reference and the time, and clears the lease');

-- ---------------------------------------------------------------- retries: +10 minutes, +30 minutes, then FAILED on the third
set role service_role;
select test.check(pg_temp.fin('cw_c', 'RETRY', 'busy') ->> 'status' = 'RETRY', 'a busy automation: RETRY');
reset role;
select test.check((select next_attempt_at between now() + interval '9 minutes' and now() + interval '11 minutes' from career_welcome_whatsapp where user_id = pg_temp.u('cw_c')), 'the first retry is in about 10 minutes');
set role service_role;
select test.check(jsonb_array_length(career_welcome_claim(5, 'live')) = 0, 'before it is due, a claim does not return it');
reset role;
update career_welcome_whatsapp set next_attempt_at = now() where user_id = pg_temp.u('cw_c');
set role service_role;
select test.check((career_welcome_claim(5, 'live') -> 0 ->> 'attempts')::int = 2, 'when due it is claimed again (attempt 2)');
select test.check(pg_temp.fin('cw_c', 'RETRY', 'busy') ->> 'status' = 'RETRY', 'attempt 2 busy: RETRY again');
reset role;
select test.check((select next_attempt_at between now() + interval '29 minutes' and now() + interval '31 minutes' from career_welcome_whatsapp where user_id = pg_temp.u('cw_c')), 'the second retry is in about 30 minutes');
update career_welcome_whatsapp set next_attempt_at = now() where user_id = pg_temp.u('cw_c');
set role service_role;
select test.check((career_welcome_claim(5, 'live') -> 0 ->> 'attempts')::int = 3, 'attempt 3');
select test.check(pg_temp.fin('cw_c', 'RETRY', 'busy') ->> 'status' = 'FAILED', 'a third busy answer is FAILED, never tried forever');
reset role;
select test.check((select status = 'FAILED' and failed_at is not null and detail = 'busy' from career_welcome_whatsapp where user_id = pg_temp.u('cw_c')), 'failed keeps the reason');

-- ---------------------------------------------------------------- a lost attempt: live never repeats it, dry run simply asks again
set role service_role;
select test.check(career_welcome_enqueue(pg_temp.u('cw_d'), 'Dev', '9820000321'), 'one more candidate');
select test.check(jsonb_array_length(career_welcome_claim(5, 'live')) = 1, 'claimed live (the server then stops before it records the answer)');
reset role;
update career_welcome_whatsapp set locked_until = now() - interval '1 minute' where user_id = pg_temp.u('cw_d');
set role service_role;
select test.check(jsonb_array_length(career_welcome_claim(5, 'live')) = 0, 'live: the lost attempt is not claimed again');
reset role;
select test.check((select status = 'FAILED' and detail like 'The result of the last attempt was not recorded%' from career_welcome_whatsapp where user_id = pg_temp.u('cw_d')),
  'live: it is FAILED with the reason, so the candidate is never sent it twice');
update career_welcome_whatsapp set status = 'PROCESSING', locked_until = now() - interval '1 minute', failed_at = null, detail = null where user_id = pg_temp.u('cw_d');
set role service_role;
select test.check(jsonb_array_length(career_welcome_claim(5, 'dry_run')) = 1, 'dry run: the same lost attempt is simply asked again');
reset role;

-- ---------------------------------------------------------------- only the server may touch any of it
set role authenticated;
select test.login('sa');
select test.must_fail($$select * from public.career_welcome_whatsapp$$, 'a signed-in person (even the Super Admin) cannot read the queue', 'permission denied');
select test.must_fail($$select career_welcome_enqueue(pg_temp.u('cw_a'), 'X', '9820000123')$$, 'a signed-in person cannot queue a welcome', 'permission denied');
select test.must_fail($$select career_welcome_claim(5, 'dry_run')$$, 'a signed-in person cannot claim', 'permission denied');
select test.must_fail($$select career_welcome_finish(gen_random_uuid(), 'ACCEPTED')$$, 'a signed-in person cannot finish', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select career_welcome_claim(5, 'dry_run')$$, 'an anonymous visitor cannot claim', 'permission denied');
select test.must_fail($$select * from public.career_welcome_whatsapp$$, 'an anonymous visitor cannot read the queue', 'permission denied');
reset role;
select test.check((select relrowsecurity from pg_class where oid = 'public.career_welcome_whatsapp'::regclass), 'row-level security is on');

-- ---------------------------------------------------------------- the phone number leaves with the account
delete from auth.users where id = pg_temp.u('cw_a');
select test.check((select count(*) = 0 from career_welcome_whatsapp where first_name = 'Priya'), 'deleting the sign-in account deletes its queue row (the number is not kept)');

-- tidy up
delete from career_welcome_whatsapp;
delete from auth.users where email like 'cw.%@example.com';
delete from test.users where name like 'cw\_%';

\echo '=== CAREERS WELCOME WHATSAPP TESTS PASSED ==='

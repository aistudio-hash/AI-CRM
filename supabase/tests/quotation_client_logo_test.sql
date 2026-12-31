-- =============================================================================
-- The client's logo on the quotation page (20270715000100). Runs after quotation_brands_test.sql. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 155. The client''s logo on the quotation page'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270715000100_proposal_client_logo.sql
\i supabase/migrations/20270715000100_proposal_client_logo.sql
select test.login('sq_ba');
select id as pid, token as ptok from quotation_proposals where owner_id = private.my_id() order by created_at limit 1 \gset
select set_config('request.jwt.claims', '', false);
select test.check(proposal_public_client_logo(:'ptok') is null, 'no logo until one is uploaded');
set role authenticated;
select test.login('sq_dh');
select test.must_fail(format('select proposal_client_logo(%L, null, true)', :'pid'), 'only the owner changes the logo, not the head', 'FORBIDDEN');
select test.must_fail(format('select proposal_public_client_logo(%L)', :'ptok'), 'the public read is for the server only', 'permission denied');
select test.login('sq_ba');
select test.must_fail(format('select proposal_client_logo(%L, %L, true)', :'pid', 'https://example.com/x.png'), 'no outside image link', 'VALIDATION_ERROR');
select test.check(proposal_client_logo(:'pid', 'data:image/png;base64,iVBORw0KGgo=', true) ->> 'logo' like 'data:image/png;%', 'the owner uploads it');
reset role;
select test.check(proposal_public_client_logo(:'ptok') like 'data:image/png;%', 'the client''s page gets it');
set role authenticated;
select test.login('sq_ba');
select test.check(proposal_client_logo(:'pid', null, true) ->> 'logo' is null, 'and the owner removes it');
reset role;
select set_config('request.jwt.claims', '', false);

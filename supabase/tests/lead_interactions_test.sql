-- =============================================================================
-- Contact history of a lead (migration 20270618000100, docs/LEAD_WORKSPACE.md): the person who works on a lead logs each contact; the timeline, the lead status,
-- the sales stage and the next follow-up follow it; the count and last contact come from the records; nobody outside the lead's scope can read or log, and the
-- table cannot be touched directly. Runs after lead_sales_stage_test.sql (the Wabastore Sales staff of the earlier suites).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
reset role;
\i supabase/migrations/20270618000100_lead_interactions.sql
\i supabase/migrations/20270618000100_lead_interactions.sql
\echo '--- lead contact history'

select test.create_auth_user('lli_m1', 'lli.m1@amuwa.com', '{"full_name":"Contact Member One"}',
  jsonb_build_object('provisioned_by', test.id('th_wab'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')));
create temp table lli (k text primary key, v text);
grant all on lli to authenticated;
create or replace function test.lli_id() returns uuid language sql stable as $$ select v::uuid from lli where k = 'lead' $$;
create or replace function test.lli_row(p_id uuid) returns public.customers language sql stable security definer set search_path = '' as $$ select c from public.customers c where id = p_id $$;
create or replace function test.lli_acts(p_id uuid, p_type text) returns bigint language sql stable security definer set search_path = '' as
  $$ select count(*) from public.customer_activities where customer_id = p_id and type = p_type $$;
grant execute on function test.lli_id(), test.lli_row(uuid), test.lli_acts(uuid, text) to authenticated;

set role authenticated;
select test.login('lli_m1');
insert into lli select 'lead', create_lead('{"name":"Contact Lead","company":"Contact Lead Co","phone":"9721400001","leadSource":"Referral"}', array['AI_CALLING'])::text;
select test.check((lead_interactions_get(test.lli_id()) ->> 'count')::int = 0 and (lead_interactions_get(test.lli_id()) ->> 'lastContactedAt') is null, 'a new lead has no contacts');
select test.check((lead_interactions_get(test.lli_id()) ->> 'canLog')::boolean, 'its owner may log one');

-- ---------------------------------------------------------------- validation
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"PIGEON","outcome":"CONNECTED","summary":"Spoke"}')$$, 'an unknown channel is refused', 'how you contacted');
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"LOVELY","summary":"Spoke"}')$$, 'an unknown outcome is refused', 'what happened');
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"CONNECTED","summary":"  "}')$$, 'a contact needs a note', 'Write what happened');
select test.must_fail($$select lead_interaction_add(test.lli_id(), jsonb_build_object('channel','CALL','outcome','CONNECTED','summary',repeat('x',2001)))$$, 'a note over 2000 characters is refused', 'too long');
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"CALL_BACK_LATER","summary":"Asked to call back","nextActionAt":"2020-01-01T10:00:00Z"}')$$, 'a next action in the past is refused', 'in the future');
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"CALL_BACK_LATER","summary":"Asked to call back","nextActionAt":"tomorrow"}')$$, 'an unreadable date is refused', 'date and time');
select test.check((lead_interactions_get(test.lli_id()) ->> 'count')::int = 0, 'nothing was saved by the refused ones');

-- ---------------------------------------------------------------- an unanswered call changes nothing but the history
select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"NO_ANSWER","summary":"Rang twice, no answer"}');
select test.check((test.lli_row(test.lli_id())).lead_status = 'NEW' and (test.lli_row(test.lli_id())).sales_stage = 'NEW', 'an unanswered call leaves the lead NEW');
select test.check(test.lli_acts(test.lli_id(), 'CONTACT_LOGGED') = 1, 'and is on the timeline');

-- ---------------------------------------------------------------- a connected call moves it, with the next action
select lead_interaction_add(test.lli_id(), jsonb_build_object('channel','CALL','outcome','CONNECTED','summary','Explained AI Calling, wants a demo',
  'requirements','Calls in Hindi and Gujarati','objections','Price','nextAction','Send the demo link','nextActionAt', (now() + interval '2 days')::text));
select test.check((test.lli_row(test.lli_id())).lead_status = 'CONTACTED', 'a connected call moves a NEW lead to CONTACTED');
select test.check((test.lli_row(test.lli_id())).sales_stage = 'CONTACTED', 'and the sales stage follows');
select test.check((test.lli_row(test.lli_id())).next_follow_up_at > now() + interval '1 day', 'the next action date becomes the next follow-up');
select test.check((lead_interactions_get(test.lli_id()) ->> 'count')::int = 2 and (lead_interactions_get(test.lli_id()) ->> 'lastContactedAt') is not null, 'the count and the last contact come from the records');
select test.check((lead_interactions_get(test.lli_id()) -> 'items' -> 0 ->> 'outcome') = 'CONNECTED' and (lead_interactions_get(test.lli_id()) -> 'items' -> 0 ->> 'by') = 'Contact Member One'
  and (lead_interactions_get(test.lli_id()) -> 'items' -> 0 ->> 'objections') = 'Price' and (lead_interactions_get(test.lli_id()) -> 'items' -> 1 ->> 'outcome') = 'NO_ANSWER', 'newest first, with who logged it and the notes');
select update_lead(test.lli_id(), '{"leadStatus":"INTERESTED"}');
select lead_interaction_add(test.lli_id(), '{"channel":"WHATSAPP","outcome":"MESSAGE_SENT","summary":"Sent the brochure"}');
select test.check((test.lli_row(test.lli_id())).lead_status = 'INTERESTED', 'a later message does not change the status');

-- ---------------------------------------------------------------- who may read or log
select test.login('sup_plain');
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"CONNECTED","summary":"Not my lead"}')$$, 'a Support member cannot log a contact', 'Customer not found');
select test.must_fail($$select lead_interactions_get(test.lli_id())$$, 'nor read the history', 'Customer not found');
select test.must_fail($$select * from lead_interactions$$, 'the table cannot be read directly', 'permission denied');
select test.must_fail($$insert into lead_interactions (customer_id, channel, outcome, summary) values (test.lli_id(), 'CALL', 'CONNECTED', 'sneaky')$$, 'nor written directly', 'permission denied');
select test.login('th_wab');
select test.check((lead_interactions_get(test.lli_id()) ->> 'count')::int = 3, 'the Team Lead of the owner reads it');
select test.check(not (select (private.can_access_customer(test.lli_id()))) or (lead_interactions_get(test.lli_id()) ->> 'canLog')::boolean, 'and canLog says what the database allows them');

-- ---------------------------------------------------------------- past the lead stage
reset role;
update public.customers set lifecycle_stage = 'CUSTOMER' where id = test.lli_id();
set role authenticated;
select test.login('lli_m1');
select test.must_fail($$select lead_interaction_add(test.lli_id(), '{"channel":"CALL","outcome":"CONNECTED","summary":"Hello customer"}')$$, 'a customer has no sales contact log', 'This is a customer now');
select test.check((lead_interactions_get(test.lli_id()) ->> 'count')::int = 3 and not (lead_interactions_get(test.lli_id()) ->> 'canLog')::boolean, 'but the history stays readable and canLog is false');
\echo '   ok'

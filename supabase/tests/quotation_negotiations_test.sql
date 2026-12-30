-- =============================================================================
-- Negotiations (migration 20270607000200). Runs after quotation_proposals_test.sql (its departments and people). A negotiation on a database without the
-- 20270528000100 columns (the cause of "Something went wrong"), the whole cycle (request, review, counteroffer, message, refusal, acceptance, the client's
-- acceptance), the pricing limits, duplicates, stale answers, and who may read or answer. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 151. Negotiations'
reset role;
-- the earlier test re-ran older migrations that define some of the same functions
\i supabase/migrations/20270607000200_quotation_negotiations.sql
set session_replication_role = replica;
delete from quotation_proposals where customer_id in (select id from customers where name = 'QN Lead');
-- with triggers off nothing cascades: the rows of deleted proposals go too
delete from proposal_whatsapp_dispatches w where not exists (select 1 from quotation_proposals p where p.id = w.proposal_id);
delete from quotation_proposal_versions v where not exists (select 1 from quotation_proposals p where p.id = v.proposal_id);
delete from quotation_proposal_responses r where not exists (select 1 from quotation_proposals p where p.id = r.proposal_id);
delete from quotation_negotiations n where not exists (select 1 from quotation_proposals p where p.id = n.proposal_id);
delete from quotation_negotiation_messages m where not exists (select 1 from quotation_negotiations n where n.id = m.negotiation_id);
delete from ba_quotations where customer_id in (select id from customers where name = 'QN Lead');
delete from customers where name = 'QN Lead';
set session_replication_role = origin;
insert into customers (name, company, email, phone, department_id, team_id, owner_id, lifecycle_stage, lead_status, business_category, city)
values ('QN Lead', 'Negotiation Jewellers', null, '+919811111177', test.dept('sqt'), test.sq_team('sqt'), test.id('sq_ba'), 'LEAD', 'NEW', 'Jewellery', 'Pune');
create temp table if not exists qn (k text primary key, v text);
delete from qn;
grant all on qn to authenticated, service_role;
create or replace function test.qn(p_k text) returns uuid language sql stable as $$ select v::uuid from qn where k = p_k $$;
create or replace function test.qntok() returns text language sql stable as $$ select v from qn where k = 'tok' $$;
create or replace function test.qnseq() returns bigint language sql stable security definer as $$ select max(seq) from public.quotation_negotiation_messages where negotiation_id = (select id from public.quotation_negotiations where proposal_id = test.qn('p')) $$;
create or replace function test.qnver() returns integer language sql stable security definer as $$ select version from public.quotation_proposals where id = test.qn('p') $$;
grant usage on schema test to authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
update catalog_packages set max_discount_pct = 20 where package_id = 'WP-API-A01';

set role authenticated;
select test.login('sq_ba');
insert into qn select 'q', quotation_save(null, test.sq_lead('QN Lead'), jsonb_build_object('gstApplicable', true, 'validityDays', 15, 'paymentTerms', '100% advance',
  'items', jsonb_build_array(jsonb_build_object('packageId', 'WP-API-A01', 'quantity', 1)))) ->> 'id';
insert into qn select 'p', proposal_prepare(test.qn('q'), '{"overview":"A jeweller in Pune"}'::jsonb,
  '{"preset":"jewellery","primary":"#7A1F2B","accent":"#C9A227","background":"#FFFBF5","surface":"#FFFFFF","text":"#2A1A14","muted":"#6B5A50","font":"serif"}'::jsonb, 'PRESET') ->> 'id';
select quotation_finalize_begin(test.qn('q'));
select quotation_finalize_record(test.qn('q'), 'ba-documents', test.sq_pdf_path(test.qn('q')), 'R2', 'r', 'e', 10);
select proposal_publish(test.qn('p'));
reset role;
insert into qn select 'tok', token from quotation_proposals where id = test.qn('p');
-- the total is Rs 2,000 + 18 % = 2,360; no percentage offer to begin with
update quotation_proposals set offer_decided = true where id = test.qn('p');

\echo '   the cause of "Something went wrong": the 20270528000100 columns were missing; the migration repairs them'
begin;
alter table quotation_proposal_responses drop column expected_price, drop column addons, drop column addons_total;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select test.must_fail($$select proposal_public_answer(test.qntok(), 1, 'CHANGES_REQUESTED', 'Ravi', 'Lower please', null, 2000)$$, 'without them a negotiation with a price fails with an unnamed database error', 'does not exist');
select test.check((select count(*) = 0 from quotation_negotiations where proposal_id = test.qn('p')), 'and nothing is half saved');
\i supabase/migrations/20270607000200_quotation_negotiations.sql
\i supabase/migrations/20270607000200_quotation_negotiations.sql
select test.check((proposal_public_answer(test.qntok(), 1, 'CHANGES_REQUESTED', 'Ravi', 'Lower please', null, 2000) ->> 'response') = 'CHANGES_REQUESTED', 'after the migration (run twice) the same request is saved');
rollback;

\echo '   the client asks: a price alone is enough, sent twice it is saved once'
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select x ->> 'response' = 'CHANGES_REQUESTED' and x -> 'negotiation' ->> 'status' = 'NEW_REQUEST' and jsonb_array_length(x -> 'negotiation' -> 'messages') = 1
                   from proposal_public_answer(test.qntok(), 1, 'CHANGES_REQUESTED', 'Ravi', null, null, 2000) x), 'an expected price without a message is saved');
select test.check((select (x ->> 'duplicate')::boolean and jsonb_array_length(x -> 'negotiation' -> 'messages') = 1
                   from proposal_public_answer(test.qntok(), 1, 'CHANGES_REQUESTED', 'Ravi', null, null, 2000) x), 'the same request again is one request');
reset role;
insert into qn select 'n', id from quotation_negotiations where proposal_id = test.qn('p');
select test.check((select count(*) = 1 from quotation_proposal_responses where proposal_id = test.qn('p')) and
                  (select count(*) = 1 from notifications where recipient_id = test.id('sq_ba') and type = 'PROPOSAL_CHANGES_REQUESTED' and entity_id = test.qn('q')), 'one response, one notification to the Business Associate');
select test.check((select sales_stage = 'NEGOTIATION' from customers where name = 'QN Lead'), 'and the lead moved to Negotiation by itself (20270710000100)');

\echo '   the Business Associate: the list, the badge, the figures'
set role authenticated;
select test.login('sq_ba');
select test.check((select (x ->> 'pending')::int >= 1 and exists (select 1 from jsonb_array_elements(x -> 'items') i where i ->> 'id' = test.qn('n')::text and i ->> 'status' = 'NEW_REQUEST'
                      and (i ->> 'quoted')::numeric = 2360 and (i ->> 'expectedAmount')::numeric = 2000 and (i ->> 'lowest')::numeric = 1888 and i -> 'client' ->> 'phone' = '9811111177')
                   from negotiation_list() x), 'the request is in the list with the quoted and expected amounts and the lowest allowed total (20 % limit)');
select test.check(negotiation_get(test.qn('n')) ->> 'status' = 'NEW_REQUEST' and negotiation_review(test.qn('n')) ->> 'status' = 'UNDER_REVIEW', 'opening it puts it under review');
select test.login('sq_tm');
select test.must_fail($$select negotiation_get(test.qn('n'))$$, 'another sales person cannot read it', 'NOT_FOUND');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'ACCEPT', null, null, test.qnseq())$$, 'nor answer it', 'NOT_FOUND');
select test.check((select (x ->> 'pending')::int = 0 and not exists (select 1 from jsonb_array_elements(x -> 'items') i where i ->> 'id' = test.qn('n')::text) from negotiation_list(false) x), 'nor see it in a list');
select test.login('sq_dh');
select test.check((select x ->> 'isMine' = 'false' from negotiation_get(test.qn('n')) x), 'the Department Head reads it');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'COUNTER', 2100, null, test.qnseq())$$, 'but only the owner answers', 'FORBIDDEN');
select test.must_fail($$select * from quotation_negotiations$$, 'the table is not readable directly', 'permission denied');
select test.must_fail($$select proposal_public_message(test.qntok(), 'hello')$$, 'the client''s function is not open to a signed-in user', 'permission denied');
reset role;
set role anon;
select test.must_fail($$select negotiation_list()$$, 'nor the list to anon', 'permission denied');
reset role;

\echo '   a counteroffer: within the pricing limits, on the same link'
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'COUNTER', 1800, null, test.qnseq())$$, 'a total below the approved limits is refused', 'no less than Rs 1888.00');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'COUNTER', 2500, null, test.qnseq())$$, 'a total above the quotation is refused', 'above the quotation');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'COUNTER', null, null, test.qnseq())$$, 'a counteroffer needs an amount', 'revised total');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'DECLINE', null, '', test.qnseq())$$, 'a refusal needs a reason', 'reason');
insert into qn select 'seen', test.qnseq()::text;
select test.check((select x ->> 'status' = 'COUNTER_SENT' and (x ->> 'version')::int = 2 and (x ->> 'negotiated')::numeric = 2124 and (x ->> 'quotationTotal')::numeric = 2360 and x -> 'whatsapp' ->> 'status' = 'PENDING'
                      and jsonb_array_length(x -> 'versions') = 2
                   from negotiation_respond(test.qn('n'), 'COUNTER', 2124, 'Our best for the monthly plan', (select v::bigint from qn where k = 'seen')) x), 'the counteroffer publishes version 2, keeps version 1 and queues the client''s WhatsApp');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'COUNTER', 2124, 'Our best for the monthly plan', (select v::bigint from qn where k = 'seen'))$$, 'a second click sends nothing', 'newer message');
reset role;
select test.check((select token = test.qntok() from quotation_proposals where id = test.qn('p')) and (select total = 2360 and status = 'SENT' from ba_quotations where id = test.qn('q')), 'the link is the same and the original quotation is unchanged');
select test.check((select count(*) = 1 from audit_logs where action = 'NEGOTIATION_COUNTER' and entity_id = test.qn('q')), 'the price change is audited');
update quotation_proposals set offer_pct = 5, offer_until = now() + interval '1 day' where id = test.qn('p');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select (v -> 'negotiated' ->> 'total')::numeric = 2124 and (v -> 'negotiated' ->> 'taxable')::numeric = 1800 and (v -> 'negotiated' ->> 'tax')::numeric = 324 and v -> 'offer' = 'null'::jsonb
                      and v ->> 'response' = 'NONE' and v -> 'negotiation' ->> 'status' = 'COUNTER_SENT' and v -> 'negotiation' -> 'messages' -> 1 ->> 'body' = 'Our best for the monthly plan'
                   from proposal_public_view(test.qntok()) v), 'the client sees the revised total with its GST, the message, and no percentage offer on top');
select test.check((select not (v::text ~* 'lowest|serviceCode|packageId|author_id|owner') from proposal_public_view(test.qntok(), false) v), 'but not the lowest price or an internal code');
select test.must_fail($$select proposal_public_answer(test.qntok(), 1, 'ACCEPTED', 'Ravi')$$, 'a page still showing the old price cannot accept', 'updated');
select test.check((select x ->> 'event' = 'COUNTER' and (x ->> 'amount')::numeric = 2124 and x ->> 'to' = '+919811111177' from jsonb_array_elements(proposal_whatsapp_claim(20, 'dry_run')) x where x ->> 'proposalId' = test.qn('p')::text), 'the WhatsApp message carries the counteroffer');

\echo '   messages, negotiating again, a refusal'
select test.check((select jsonb_array_length(x -> 'messages') = 3 from proposal_public_message(test.qntok(), 'Can setup be included?') x), 'the client writes back');
select test.check((select jsonb_array_length(x -> 'messages') = 3 from proposal_public_message(test.qntok(), 'Can setup be included?') x), 'a double click is one message');
select test.check((select x -> 'negotiation' ->> 'status' = 'NEW_REQUEST' from proposal_public_answer(test.qntok(), 2, 'CHANGES_REQUESTED', 'Ravi', 'A little lower', null, 1500) x), 'the client negotiates again in the same conversation');
reset role;
select test.check((select count(*) = 1 from quotation_negotiations where proposal_id = test.qn('p')), 'one conversation per proposal');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('sq_ba') and type = 'NEGOTIATION_MESSAGE' and entity_id = test.qn('q')), 'the Business Associate is notified of the message');
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'ACCEPT', null, null, test.qnseq())$$, 'a request below the limits cannot be accepted', 'no less than Rs 1888.00');
select test.check((select x ->> 'status' = 'UNDER_REVIEW' or x ->> 'status' = 'NEW_REQUEST' from negotiation_respond(test.qn('n'), 'MESSAGE', null, 'Setup is included.', test.qnseq()) x), 'a message leaves the request open');
select test.check((select x ->> 'status' = 'DECLINED' and (x ->> 'version')::int = 2 and (x ->> 'negotiated')::numeric = 2124 from negotiation_respond(test.qn('n'), 'DECLINE', null, 'We cannot go below our last price', test.qnseq()) x), 'declined with a reason: the last offered price stays');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'DECLINE', null, 'again', test.qnseq())$$, 'an answered request is not declined twice', 'answered already');

\echo '   accepted by the Business Associate, then by the client'
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select proposal_public_answer(test.qntok(), 2, 'CHANGES_REQUESTED', 'Ravi', 'Two thousand and we start today', null, 2000);
reset role;
set role authenticated;
select test.login('sq_ba');
select test.check((select x ->> 'status' = 'ACCEPTED' and (x ->> 'version')::int = 3 and (x ->> 'negotiated')::numeric = 2000 and not (x ->> 'closed')::boolean from negotiation_respond(test.qn('n'), 'ACCEPT', null, null, test.qnseq()) x), 'accepted: version 3 at the client''s price');
-- publishing the same quotation again (edited insights) does not lose the agreed price
select proposal_publish(test.qn('p'));
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select test.check((select (v -> 'negotiated' ->> 'total')::numeric = 2000 and (v ->> 'version')::int = 4 from proposal_public_view(test.qntok(), false) v), 'publishing the same quotation again keeps the agreed price');
select test.check((select (x ->> 'payableTotal')::numeric = 2000 and (x -> 'negotiation' ->> 'closed')::boolean from proposal_public_answer(test.qntok(), 4, 'ACCEPTED', 'Ravi') x), 'the client accepts and pays the agreed Rs 2,000');
select test.must_fail($$select proposal_public_message(test.qntok(), 'one more thing')$$, 'the conversation is closed', 'no open negotiation');
reset role;
select test.check((select status = 'ACCEPTED' and outcome_note ~ 'Agreed price: Rs 2000.00' and total = 2360 from ba_quotations where id = test.qn('q'))
              and (select payable_total = 2000 from quotation_proposal_responses where proposal_id = test.qn('p') and kind = 'ACCEPTED'), 'the quotation records the agreed price and stays as it was made');
set role authenticated;
select test.login('sq_ba');
select test.must_fail($$select negotiation_respond(test.qn('n'), 'MESSAGE', null, 'hello', test.qnseq())$$, 'nothing more to answer after the acceptance', 'already accepted');

\echo '   Edit quotation: a published revision answers the negotiation'
reset role;
update quotation_negotiations set closed_at = null, status = 'UNDER_REVIEW' where id = test.qn('n');
set role authenticated;
select test.login('sq_ba');
insert into qn select 'q2', quotation_revise(test.qn('q')) ->> 'id';
select quotation_finalize_begin(test.qn('q2'));
select quotation_finalize_record(test.qn('q2'), 'ba-documents', test.sq_pdf_path(test.qn('q2')), 'R2', 'r', 'e', 10);
select proposal_prepare(test.qn('q2'));
select proposal_publish(test.qn('p'));
select test.check((select x ->> 'status' = 'COUNTER_SENT' and x ->> 'negotiated' is null and x -> 'messages' -> -1 ->> 'kind' = 'REVISION' and x ->> 'quotationId' = test.qn('q2')::text from negotiation_get(test.qn('n')) x), 'the revision is in the conversation and replaces the earlier price');
reset role;
update catalog_packages set max_discount_pct = null where package_id = 'WP-API-A01';
\echo '=== NEGOTIATION TESTS PASSED ==='

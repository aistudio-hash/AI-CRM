-- =============================================================================
-- Sales performance: the contact history and the follow-ups list in the score (migration 20270715000100). One transaction that is rolled back, March 2026, facts written
-- straight into their tables. The rule starts on 1 January 2027; here the start is moved to 10 March 2026, so that one month shows both sides of it.
--   hcs-a: "HCS One" (Team Lead hc_tl; Sales Executives hc_ex, hc_ex2; Business Associate hc_ba)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 167. Sales performance: contact history and follow-ups list'
reset role;
select set_config('request.jwt.claims', '', false);
begin;
-- the score as it was before this migration
\i supabase/migrations/20270706000100_sales_performance_team_leads.sql
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.hid(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
insert into departments (slug, name) values ('hcs-a', 'HCS Alpha');
insert into teams (department_id, name, division) values (test.hid('hcs-a'), 'HCS One', 'SALES');
create or replace function test.hcman(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'hcs.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'HCS ' || substr(p_name, 4)),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('hcs-a', 'HCS One'))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.hcman('hc_tl', 'TEAM_HEAD');
select test.service(); select test.hcman(n, 'TEAM_MEMBER') from unnest(array['hc_ex', 'hc_ex2', 'hc_ba']) n;
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id = test.id('hc_ba');
update profiles set approved_at = '2025-12-01', created_at = '2025-12-01' where email like 'hcs.%@example.com';
delete from sales_performance_policies; insert into sales_performance_policies (effective_from) values ('2000-01-01');
delete from sales_motivation_targets;
insert into sales_motivation_targets (sales_role, metric, monthly_value, effective_from) values ('SALES_EXECUTIVE', 'LEADS_CONTACTED', 12, '2026-01-01');

create temp table s (k text primary key, id uuid default gen_random_uuid(), who text not null default 'hc_ex', stage text not null default 'LEAD');
insert into s (k) select 'H' || n from generate_series(1, 8) n;
insert into s (k) select 'F' || n from generate_series(1, 13) n;
insert into s (k, who) select 'C' || n, 'hc_ba' from generate_series(1, 6) n;
update s set stage = 'LOST' where k = 'F5';
update s set who = 'hc_ex2' where k in ('F11', 'F12');
create or replace function test.hl(p text) returns uuid language sql as $$ select id from s where k = p $$;
create or replace function test.hat(p text) returns timestamptz language sql immutable as $$ select ('2026-03-' || p || '+05:30')::timestamptz $$;
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage, lead_status, created_at, stage_changed_at)
  select s.id, test.id(who), test.team('hcs-a', 'HCS One'), test.hid('hcs-a'), 'HCS ' || k, case k when 'H8' then '+91 97222 00003' when 'H3' then '9722200003' else '97223' || lpad((row_number() over (order by k))::text, 5, '0') end,
         stage, 'CONTACTED', '2026-02-01', case k when 'F5' then test.hat('12 09:00') else '2026-02-01' end from s;

-- ---- contacts written down ----
insert into lead_interactions (customer_id, created_by, channel, outcome, summary, occurred_at)
  select test.hl(v.k), test.id(v.who), v.ch, v.oc, 'what was said', test.hat(v.t) from (values
    ('H1', 'hc_ex', 'CALL', 'CONNECTED', '12 10:00'), ('H1', 'hc_ex', 'CALL', 'CONNECTED', '13 10:00'),   -- one lead twice
    ('H2', 'hc_ex', 'WHATSAPP', 'REPLIED', '12 10:00'), ('H3', 'hc_ex', 'MEETING', 'MET', '13 10:00'), ('H8', 'hc_ex', 'VISIT', 'MET', '14 10:00'),   -- H3 and H8: one phone number
    ('H4', 'hc_ex', 'CALL', 'NO_ANSWER', '12 10:00'), ('H4', 'hc_ex', 'CALL', 'BUSY', '12 10:01'), ('H4', 'hc_ex', 'CALL', 'NOT_REACHABLE', '12 10:02'),
    ('H4', 'hc_ex', 'CALL', 'WRONG_NUMBER', '12 10:03'), ('H4', 'hc_ex', 'CALL', 'CALL_BACK_LATER', '12 10:04'), ('H4', 'hc_ex', 'EMAIL', 'MESSAGE_SENT', '12 10:05'),
    ('H5', 'hc_ex', 'CALL', 'CONNECTED', '09 23:59'),                                                     -- a minute before the rule starts
    ('H6', 'hc_ex', 'CALL', 'CONNECTED', '12 10:00'), ('H7', 'hc_ex2', 'CALL', 'CONNECTED', '12 10:00')) v(k, who, ch, oc, t);
insert into lead_pitch_history (customer_id, created_by, created_at, pitched_at, service_code, customer_response, next_action, follow_up_at) values
  (test.hl('H6'), test.id('hc_ex'), test.hat('12 11:00'), test.hat('12 11:00'), 'AI_CALLING', null, 'send the price', null),
  (test.hl('F7'), test.id('hc_ex'), test.hat('02 11:00'), test.hat('02 11:00'), 'AI_CALLING', null, 'call', test.hat('08 11:00')),      -- due before the rule starts: the pitch's date, as until now
  (test.hl('F8'), test.id('hc_ex'), test.hat('03 11:00'), test.hat('03 11:00'), 'AI_CALLING', null, 'call', test.hat('20 11:00'));      -- due after: the list has it

-- ---- follow-ups of the list ----
insert into lead_follow_ups (customer_id, due_at, status, outcome, created_by, created_at, closed_by, closed_at)
  select test.hl(v.k), test.hat(v.due), v.st, 'x', test.id(v.who), test.hat('05 10:00'), test.id('hc_ex'), test.hat(v.closed) from (values
    ('F1', '12 11:00', 'DONE', 'hc_ex', '12 23:59'), ('F2', '12 11:00', 'NO_ANSWER', 'hc_ex', '13 00:01'),      -- the same day; the day after
    ('F3', '12 11:00', 'PLANNED', 'hc_ex', null), ('F4', '12 11:00', 'CANCELLED', 'hc_ex', '12 10:00'),
    ('F5', '12 11:00', 'PLANNED', 'hc_ex', null), ('F6', '12 11:00', 'PLANNED', 'hc_ex', null),                 -- lost that morning; with Accounts
    ('F7', '08 11:00', 'PLANNED', 'hc_ex', null), ('F8', '20 11:00', 'DONE', 'hc_ex', '19 10:00'),
    ('F9', '16 11:00', 'DONE', 'hc_tl', '16 12:00'), ('F10', '16 11:00', 'PLANNED', null, null),                 -- planned by the Team Lead; from an import
    ('F11', '16 11:00', 'PLANNED', 'hc_ex', null), ('F12', '16 11:00', 'PLANNED', null, null),                  -- the lead moved before the day; after it
    ('F13', '16 11:00', 'PLANNED', 'hc_ex', null),
    ('C1', '16 11:00', 'PLANNED', null, null), ('C2', '16 11:00', 'DONE', null, '16 12:00'), ('C3', '16 11:00', 'PLANNED', null, null),
    ('C4', '16 11:00', 'PLANNED', null, null), ('C5', '16 11:00', 'DONE', null, '17 12:00'), ('C6', '16 11:00', 'PLANNED', 'hc_ba', null)) v(k, due, st, who, closed);
insert into payment_requests (customer_id, status, agreed_amount, requested_by, requested_at) values
  (test.hl('F6'), 'PENDING', 1000, test.id('hc_ex'), test.hat('11 10:00')), (test.hl('F13'), 'RETURNED', 1000, test.id('hc_ex'), test.hat('11 10:00'));
insert into lead_owner_history (customer_id, owner_id, previous_owner_id, assigned_at) values
  (test.hl('F11'), test.id('hc_ex'), null, '2026-02-01'), (test.hl('F11'), test.id('hc_ex2'), test.id('hc_ex'), test.hat('10 10:00')),
  (test.hl('F12'), test.id('hc_ex'), null, '2026-02-01'), (test.hl('F12'), test.id('hc_ex2'), test.id('hc_ex'), test.hat('20 10:00'));

-- ---- Crocodial: follow-ups it copied to the lead (C1 to C5) ----
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('HCS', 'CROCODIAL_TOKEN_HCSTEST', true, 'Asia/Kolkata');
create temp table sx as select id from crocodial_connections where credential_ref = 'CROCODIAL_TOKEN_HCSTEST';
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
  select id, 5, 'hc', test.id('hc_ba'), test.hid('hcs-a'), 'SALES', 'APPROVED', '2026-01-01', '2026-01-01' from sx;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status) select sx.id, n, test.hl('C' || n), 'LINKED' from sx, generate_series(1, 5) n;
insert into crocodial_ext_followups (connection_id, external_id, created_by_ext, lead_ext, scheduled_at, done, completed_at, missing_since)
  select sx.id, n, 5, n, test.hat('16 11:00'), n = 3, case when n = 3 then test.hat('16 15:00') end, case when n in (4, 5) then now() end from sx, generate_series(1, 5) n;   -- 4 and 5 were deleted in Crocodial
set session_replication_role = origin;

create or replace function test.hfs(p_who text, p_keys text[], p_from date default '2026-03-01', p_to date default '2026-03-31') returns text language sql as $$
  select string_agg(coalesce((f.figures ->> k)::numeric::text, '-'), ' ' order by n) from private.sp_figures(array[test.id(p_who)], p_from, p_to) f, unnest(p_keys) with ordinality u(k, n) $$;
create or replace function test.hall() returns jsonb language sql as $$
  select jsonb_object_agg(f.profile_id, f.figures) from private.sp_figures(array(select id from public.profiles where role in ('TEAM_MEMBER', 'TEAM_HEAD')), '2026-03-01', '2026-03-31') f $$;
create temp table before as select test.hall() as f, private.sp_evaluate(array[test.id('hc_ex')], 'MONTH', '2026-03-01', '2026-03-31')::text as e;

\echo '   1. before the start nothing changes'
\i supabase/migrations/20270715000100_score_contact_history_follow_ups.sql
select test.check(private.sp_records_from() = date '2027-01-01', 'the rule starts on 1 January 2027', private.sp_records_from());
select test.check(test.hall() = b.f, 'March 2026: every figure of everybody is what it was', (select count(*) from jsonb_object_keys(b.f))) from before b;
select test.check(test.hfs('hc_ex', array['leadsContacted', 'conversations', 'followUpsDue', 'followUpsDone']) = '3 0 2 0', 'a contact or a follow-up of the list counts for nothing there, a pitch and its date do',
  test.hfs('hc_ex', array['leadsContacted', 'conversations', 'followUpsDue', 'followUpsDone']));

\echo '   2. from the start: contacts'
create or replace function private.sp_records_from() returns date language sql immutable set search_path = '' as $$ select date '2026-03-10' $$;
select test.check(test.hfs('hc_ex', array['leadsContacted', 'conversations']) = '6 4', 'Connected, Replied and Met count, each lead and phone number once, also with a pitch (two more leads only have a pitch); not reached, a message sent, the minute before the start and somebody else''s do not',
  test.hfs('hc_ex', array['leadsContacted', 'conversations']));
select test.check(test.hfs('hc_ex2', array['leadsContacted']) = '1', 'the contact belongs to who wrote it, whoever has the lead', test.hfs('hc_ex2', array['leadsContacted']));
select test.check(test.hfs('hc_ex', array['callsMade', 'callsConnected']) = '- -', 'a call typed in is no call of the call target: those come from Crocodial only', test.hfs('hc_ex', array['callsMade', 'callsConnected']));
select test.check(test.hfs('hc_ex', array['leadsContacted'], '2026-03-01', '2026-03-09') = '2' and test.hfs('hc_ex', array['leadsContacted'], '2026-03-13', '2026-03-13') = '2', 'each on the day it was written', test.hfs('hc_ex', array['leadsContacted'], '2026-03-13', '2026-03-13'));

\echo '   3. from the start: follow-ups'
select test.check(test.hfs('hc_ex', array['followUpsDue', 'followUpsDone', 'followUpsOnTime', 'followUpsOverdue']) = '9 4 3 5',
  'done with a result, late the day after, missed without one; not a cancelled one, not of a lead lost or with Accounts; a pitch''s date once', test.hfs('hc_ex', array['followUpsDue', 'followUpsDone', 'followUpsOnTime', 'followUpsOverdue']));
select test.check(test.hfs('hc_ex', array['followUpsDue', 'followUpsOverdue'], '2026-03-01', '2026-03-09') = '1 1', 'due before the start: the pitch''s date only', test.hfs('hc_ex', array['followUpsDue', 'followUpsOverdue'], '2026-03-01', '2026-03-09'));
select test.check(test.hfs('hc_ex2', array['followUpsDue', 'followUpsDone']) = '1 0', 'a lead given away before the day takes its follow-up along; one given away later does not', test.hfs('hc_ex2', array['followUpsDue', 'followUpsDone']));
select test.check(test.hfs('hc_tl', array['followUpsDue']) = '0', 'what a Team Lead plans on a member''s lead is the member''s', test.hfs('hc_tl', array['followUpsDue']));
select test.check(test.hfs('hc_ba', array['followUpsDue', 'followUpsDone', 'followUpsOnTime']) = '5 3 2',
  'a follow-up that Crocodial copied to the lead is one follow-up, done when either says so; one deleted in Crocodial is not missed', test.hfs('hc_ba', array['followUpsDue', 'followUpsDone', 'followUpsOnTime']));
select test.check((select sum((f.figures ->> 'followUpsDue')::int) = 15 from private.sp_figures(array[test.id('hc_ex'), test.id('hc_ex2'), test.id('hc_tl'), test.id('hc_ba')], '2026-03-01', '2026-03-31') f),
  'asked for together, each follow-up belongs to one person', 0);

\echo '   4. the points, the report, permissions'
select test.check((select c ->> 'points' from jsonb_array_elements(e.j -> 'categories') c where c ->> 'key' = 'LEAD_CONTACT')::numeric = 7.5, 'six of twelve leads: half of the 15 points', e.j -> 'categories')
  from (select to_jsonb(x) as j from private.sp_evaluate(array[test.id('hc_ex')], 'MONTH', '2026-03-01', '2026-03-31') x) e;
set role authenticated; select test.login('hc_ex');
select test.check((r ->> 'contacted')::int = 7 and (r ->> 'calls')::int = 4, 'the Work done report has the six of the score and the one from before the start, none twice, and the calls written down', r)
  from jsonb_array_elements(sales_pipeline_report('ACTIVITY', '{"createdFrom":"2026-03-01","createdTo":"2026-03-31"}') -> 'rows') r;
reset role; select set_config('request.jwt.claims', '', false);
select test.check(not has_function_privilege(u, f, 'execute'), u || ' cannot call ' || f, 0) from unnest(array['anon', 'authenticated']) u,
  unnest(array['private.sp_records_from()', 'private.sp_figures(uuid[], date, date)', 'private.sales_activity_report(jsonb)']) f;
rollback;
-- as the live database will have it
\i supabase/migrations/20270715000100_score_contact_history_follow_ups.sql
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SCORE: CONTACT HISTORY AND FOLLOW-UPS TESTS PASSED ==='

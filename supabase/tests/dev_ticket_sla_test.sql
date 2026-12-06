-- =============================================================================
-- Developer tickets: reply targets and their escalation (Phase 3c, migration 20270412000900, docs/BUG_SHARED_TRACKING.md).
--  - the clock counts 10:00 to 19:00 India time on working days only (holidays and Sundays not), Urgent every day when chosen;
--  - a reply to the reporter or a status change stops the reply clock; an internal note acknowledges only; the reporter's own
--    follow-up stops nothing; time in Needs information is waiting for the reporter, not counted against the resolution target;
--  - the team reads the clock on the list and the ticket, the reporter never; tickets from before the targets were switched on have none;
--  - the Managing Director changes the targets and hours (audited, checked), developers read them, anyone else gets nothing;
--  - the 5-minute run (service role only) tells the lead and the primary contact once, and the Managing Director a count once per ticket,
--    never a title or a reference (D8).
-- Ticket and event times are set by hand (the history is append-only, so as the superuser with triggers off) to make the clock exact.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Developer ticket reply targets (Phase 3c)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270412000900_dev_ticket_sla.sql
\i supabase/migrations/20270412000900_dev_ticket_sla.sql
-- own people and tickets (removed first, so the file can be run again on the same database); the settings back to the start
delete from dev_bugs where title like 'SL %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'sl.%@example.com');
delete from notifications where type = 'DEV_BUG_SLA_ESCALATED' and recipient_id = test.id('sa');
delete from auth.users where email like 'sl.%@example.com';
delete from test.users where name like 'sl\_%';
delete from office_holidays where name = 'SL test holiday';
update dev_bug_sla_settings set coverage_start = '10:00', coverage_end = '19:00', urgent_all_days = false, enabled = true, started_at = '2026-11-01 00:00+05:30';
update dev_bug_sla_targets t set response_minutes = v.r, resolution_minutes = null, escalate_after_minutes = v.e
  from (values ('URGENT', 15, 30), ('HIGH', 60, 120), ('MEDIUM', 240, 480), ('LOW', 540, 1080), ('FEATURE_REQUEST', 1080, 2160)) v (k, r, e) where t.target_key = v.k;

create or replace function test.slmk(p_name text, p_role text, p_team text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sl.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SL ' || initcap(replace(substr(p_name, 4), '_', ' '))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
                       'provisioned_team_id', case when p_team = 'ai-studio' then test.team('ai-studio', 'AI Studio Team') else test.team('wabastore', 'Sales') end)) $$;
select test.slmk('sl_lead', 'TEAM_HEAD', 'ai-studio'), test.slmk('sl_dev', 'TEAM_MEMBER', 'ai-studio'), test.slmk('sl_rep', 'TEAM_MEMBER', 'sales'),
       test.slmk('sl_mem', 'TEAM_MEMBER', 'ai-studio');
insert into dev_team_members (profile_id, is_lead) values (test.id('sl_lead'), true), (test.id('sl_dev'), false)
  on conflict (profile_id) do update set is_lead = excluded.is_lead;
create or replace function test.slbug(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.dev_bugs where title = p_title $$;
create or replace function test.slref(p_title text) returns text language sql stable security definer set search_path = '' as $$
  select reference from public.dev_bugs where title = p_title $$;
-- the clock of a ticket at a moment (as the superuser)
create or replace function test.slsla(p_title text, p_at timestamptz) returns jsonb language sql stable security definer set search_path = '' as $$
  select private.dev_bug_sla(b, p_at, true) from public.dev_bugs b where b.title = p_title $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the clock'
select test.check(private.dev_bug_working_minutes('2026-11-30 09:00+05:30', '2026-11-30 11:30+05:30') = 90, 'before 10:00 does not count (Monday 09:00 to 11:30 is 90 minutes)');
select test.check(private.dev_bug_working_minutes('2026-11-28 18:00+05:30', '2026-11-30 10:30+05:30') = 90, 'Saturday 18:00 to Monday 10:30: an hour on Saturday, none on Sunday, half an hour on Monday');
select test.check(private.dev_bug_working_minutes('2026-11-28 18:00+05:30', '2026-11-30 10:30+05:30', true) = 90 + 540, 'counted every day, Sunday is a whole day');
select test.check(private.dev_bug_working_minutes('2026-11-30 19:30+05:30', '2026-12-01 09:59+05:30') = 0, 'the night counts nothing');
select test.check(private.dev_bug_working_minutes('2026-11-30 12:00+05:30', '2026-11-30 11:00+05:30') = 0 and private.dev_bug_working_minutes(null, now()) = 0,
  'a backwards or missing span counts nothing');
insert into office_holidays (day, name) values ('2031-03-04', 'SL test holiday') on conflict (day) do nothing;
select test.check(private.dev_bug_working_minutes('2031-03-03 18:00+05:30', '2031-03-05 11:00+05:30') = 60 + 60, 'a holiday counts nothing');
delete from office_holidays where name = 'SL test holiday';
select test.check(private.dev_bug_sla_state(40, 60, false) = 'MET' and private.dev_bug_sla_state(61, 60, false) = 'MISSED'
                  and private.dev_bug_sla_state(10, 60, true) = 'DUE' and private.dev_bug_sla_state(45, 60, true) = 'DUE_SOON'
                  and private.dev_bug_sla_state(61, 60, true) = 'OVERDUE' and private.dev_bug_sla_state(10, null, true) = 'NONE', 'the states');

-- tickets, raised on Monday 30 November 2026 at 10:00 (set by hand)
set role authenticated;
select test.login('sl_rep');
select bug_report(jsonb_build_object('title', 'SL Reply in time', 'description', 'The totals on the report page are wrong.', 'clientRequestId', 'sl-key-0001', 'priority', 'HIGH'));
select bug_report(jsonb_build_object('title', 'SL Only a note', 'description', 'The search box forgets what was typed.', 'clientRequestId', 'sl-key-0002', 'priority', 'HIGH'));
select bug_report(jsonb_build_object('title', 'SL Urgent no reply', 'description', 'Nobody can sign in from the office.', 'clientRequestId', 'sl-key-0003', 'priority', 'URGENT'));
select bug_report(jsonb_build_object('title', 'SL Feature idea', 'description', 'A dark theme for the dashboard please.', 'clientRequestId', 'sl-key-0004',
                                     'priority', 'URGENT', 'category', 'FEATURE_REQUEST'));
select bug_report(jsonb_build_object('title', 'SL Old ticket', 'description', 'Something from before the targets.', 'clientRequestId', 'sl-key-0005', 'priority', 'LOW'));
reset role;
set session_replication_role = replica;
update dev_bugs set created_at = '2026-11-30 10:00+05:30' where title like 'SL %' and title <> 'SL Old ticket';
update dev_bugs set created_at = '2026-10-01 10:00+05:30' where title = 'SL Old ticket';
update dev_bug_events e set created_at = b.created_at from dev_bugs b where b.id = e.bug_id and b.title like 'SL %';
set session_replication_role = origin;

\echo '   the reply clock'
select test.check((select v ->> 'targetKey' = 'HIGH' and (v ->> 'responseTargetMinutes')::int = 60 and (v ->> 'responseMinutes')::int = 30 and v ->> 'responseState' = 'DUE'
                     from test.slsla('SL Reply in time', '2026-11-30 10:30+05:30') v), 'half an hour in: due');
select test.check((select v ->> 'responseState' = 'DUE_SOON' from test.slsla('SL Reply in time', '2026-11-30 10:45+05:30') v), 'three quarters gone: due soon');
select test.check((select v ->> 'responseState' = 'OVERDUE' and (v ->> 'responseMinutes')::int = 90 from test.slsla('SL Reply in time', '2026-11-30 11:30+05:30') v),
  'past the hour: overdue');
select test.check((select (v ->> 'responseMinutes')::int = 540 from test.slsla('SL Reply in time', '2026-11-30 22:00+05:30') v), 'the evening is not counted');
select test.check((select v ->> 'targetKey' = 'FEATURE_REQUEST' and (v ->> 'responseTargetMinutes')::int = 1080 from test.slsla('SL Feature idea', '2026-11-30 11:00+05:30') v),
  'a feature request has its own target, whatever its priority');
select test.check(test.slsla('SL Old ticket', '2026-11-30 11:00+05:30') is null, 'a ticket from before the targets were switched on is not measured');

-- the reporter's own follow-up stops nothing; an internal note acknowledges; a reply stops the clock
set role authenticated;
select test.login('sl_rep');
select bug_my_follow_up(test.slbug('SL Reply in time'), 'Any news on this one?');
select test.login('sl_dev');
select bug_dev_comment(test.slbug('SL Only a note'), 'Looking at the search box now.');
select bug_dev_comment(test.slbug('SL Reply in time'), 'Seen it.');
select bug_dev_reply(test.slbug('SL Reply in time'), 'We are on it: which report page?');
select bug_dev_add_update(test.slbug('SL Reply in time'), 'Reading the totals query.', 'IN_PROGRESS', 20, null, null, 'sl-upd-0001');
reset role;
set session_replication_role = replica;
update dev_bug_events e set created_at = '2026-11-30 10:20+05:30' from dev_bugs b where b.id = e.bug_id and b.title = 'SL Reply in time' and e.created_at > '2026-12-01' and e.kind = 'MESSAGE' and e.data ->> 'from' = 'REPORTER';
update dev_bug_events e set created_at = '2026-11-30 10:25+05:30' from dev_bugs b where b.id = e.bug_id and b.title in ('SL Reply in time', 'SL Only a note') and e.created_at > '2026-12-01' and e.kind = 'COMMENT';
update dev_bug_events e set created_at = '2026-11-30 10:40+05:30' from dev_bugs b where b.id = e.bug_id and b.title = 'SL Reply in time' and e.created_at > '2026-12-01' and e.kind = 'MESSAGE' and e.data ->> 'from' = 'DEVELOPER';
update dev_bug_events e set created_at = '2026-11-30 11:10+05:30' from dev_bugs b where b.id = e.bug_id and b.title = 'SL Reply in time' and e.created_at > '2026-12-01' and e.kind in ('PROGRESS', 'STATUS');
set session_replication_role = origin;
select test.check((select v ->> 'responseState' = 'MET' and (v ->> 'responseMinutes')::int = 40 and (v ->> 'firstResponseAt')::timestamptz = '2026-11-30 10:40+05:30'
                          and (v ->> 'acknowledgedAt')::timestamptz = '2026-11-30 10:25+05:30' and (v ->> 'acknowledgeMinutes')::int = 25
                          and (v ->> 'investigationAt')::timestamptz = '2026-11-30 11:10+05:30' and (v ->> 'investigationMinutes')::int = 70
                     from test.slsla('SL Reply in time', '2026-11-30 15:00+05:30') v),
  'a reply 40 minutes in meets the hour; the note acknowledged it at 25 minutes; the progress update started the investigation; the reporter''s follow-up stopped nothing');
select test.check((select v ->> 'responseState' = 'OVERDUE' and v ->> 'firstResponseAt' is null and (v ->> 'acknowledgedAt')::timestamptz = '2026-11-30 10:25+05:30'
                     from test.slsla('SL Only a note', '2026-11-30 12:00+05:30') v), 'an internal note acknowledges but is no reply');
select test.check((select v ->> 'responseState' = 'MET' from test.slsla('SL Reply in time', '2026-11-30 10:41+05:30') v)
                  and (select v ->> 'responseState' = 'DUE' from test.slsla('SL Reply in time', '2026-11-30 10:35+05:30') v),
  'measured as at a moment: before the reply it was still running');

\echo '   waiting for the reporter and the resolution target'
update dev_bug_sla_targets set resolution_minutes = 600 where target_key = 'HIGH';
set role authenticated;
select test.login('sl_dev');
select bug_dev_reply(test.slbug('SL Reply in time'), 'Please send a screenshot of the totals.', true);
select test.login('sl_rep');
select bug_my_follow_up(test.slbug('SL Reply in time'), 'Here it is: the discount line is missing.');
reset role;
-- asked at 12:00, answered at 14:00 (the follow-up moves it out of Needs information)
set session_replication_role = replica;
update dev_bug_events e set created_at = '2026-11-30 12:00+05:30' from dev_bugs b
 where b.id = e.bug_id and b.title = 'SL Reply in time' and e.created_at > '2026-12-01' and (e.data ->> 'to' = 'NEEDS_INFO' or (e.kind = 'MESSAGE' and e.data ->> 'from' = 'DEVELOPER'));
update dev_bug_events e set created_at = '2026-11-30 14:00+05:30' from dev_bugs b where b.id = e.bug_id and b.title = 'SL Reply in time' and e.created_at > '2026-12-01';
set session_replication_role = origin;
select test.check((select status <> 'NEEDS_INFO' from dev_bugs where title = 'SL Reply in time'), 'the reporter''s answer took it out of Needs information');
select test.check((select (v ->> 'waitingMinutes')::int = 120 and (v ->> 'resolutionTargetMinutes')::int = 600 and (v ->> 'resolutionMinutes')::int = 300 - 120
                          and v ->> 'resolutionState' = 'DUE'
                     from test.slsla('SL Reply in time', '2026-11-30 15:00+05:30') v),
  'two hours waiting for the reporter are not counted against the resolution target (5 hours open, 3 counted)');
select test.check((select v ->> 'resolutionState' = 'OVERDUE' from test.slsla('SL Reply in time', '2026-12-01 18:00+05:30') v), 'past 10 working hours: overdue');
update dev_bug_sla_targets set resolution_minutes = null where target_key = 'HIGH';
select test.check((select v ->> 'resolutionState' = 'NONE' from test.slsla('SL Reply in time', '2026-11-30 15:00+05:30') v), 'no resolution target: nothing measured (D6)');

\echo '   who reads the clock'
set role authenticated;
select test.login('sl_dev');
select test.check((select x -> 'sla' ->> 'targetKey' = 'URGENT' and x -> 'sla' ? 'responseState'
                     from jsonb_array_elements(bug_dev_list(null, null, 'SL Urgent no reply') -> 'items') x), 'a developer''s list shows the reply clock');
select test.check((select v -> 'sla' ->> 'targetKey' = 'HIGH' and v -> 'sla' ? 'waitingMinutes' from bug_dev_detail(test.slbug('SL Reply in time')) v),
  'a developer''s ticket shows every measure');
select test.check((select x -> 'sla' = 'null'::jsonb from jsonb_array_elements(bug_dev_list(null, null, 'SL Old ticket') -> 'items') x),
  'an old ticket shows no clock');
select test.login('sl_rep');
select test.check((select bool_and(not (x ? 'sla') or x -> 'sla' = 'null'::jsonb) from jsonb_array_elements(bug_my_list()) x where x ->> 'title' like 'SL %'),
  'the reporter''s list has no clock');
select test.check((select not (v ? 'sla') or v -> 'sla' = 'null'::jsonb from bug_my_detail(test.slbug('SL Reply in time')) v), 'the reporter''s ticket has no clock');

\echo '   the settings'
select test.check(bug_sla_settings() is null, 'someone outside the Developers team reads no settings');
select test.must_fail($$select bug_sla_settings_save('{"enabled": false}'::jsonb)$$, 'a reporter cannot change them', 'FORBIDDEN');
select test.login('sl_mem');
select test.check(bug_sla_settings() is null, 'an AI Studio member outside the Developers team reads none');
select test.login('sl_dev');
select test.check((select v ->> 'coverageStart' = '10:00' and v ->> 'coverageEnd' = '19:00' and not (v ->> 'canEdit')::boolean
                          and jsonb_array_length(v -> 'targets') = 5 and v -> 'targets' -> 0 ->> 'targetKey' = 'URGENT'
                          and (v -> 'targets' -> 0 ->> 'responseMinutes')::int = 15 and (v -> 'targets' -> 4 ->> 'responseMinutes')::int = 1080
                          and v -> 'summary' ? 'pastReplyTarget'
                     from bug_sla_settings() v), 'a developer reads the targets (Urgent first) and the counts, and cannot change them');
select test.must_fail($$select bug_sla_settings_save('{"enabled": false}'::jsonb)$$, 'a developer cannot change them', 'FORBIDDEN');
select test.login('sl_lead');
select test.must_fail($$select bug_sla_settings_save('{"enabled": false}'::jsonb)$$, 'the developer-team lead cannot change them either', 'FORBIDDEN');
select test.login('sa');
select test.check((select (v ->> 'canEdit')::boolean and v -> 'summary' ? 'open' and not (v::text like '%SL Urgent%') and not (v::text like '%BUG-%')
                     from bug_sla_settings() v), 'the Managing Director reads the targets and counts, never a title or reference (D8)');
select test.must_fail($$select bug_sla_settings_save('{"coverageStart": "9am"}'::jsonb)$$, 'hours as HH:MM', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"coverageStart": "18:30"}'::jsonb)$$, 'the hours must last at least an hour', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"enabled": "yes"}'::jsonb)$$, 'a yes / no must be one', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "SOON", "responseMinutes": 10}]}'::jsonb)$$, 'an unknown priority', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "HIGH", "responseMinutes": 10}, {"targetKey": "HIGH", "responseMinutes": 20}]}'::jsonb)$$,
  'a priority twice', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "HIGH", "responseMinutes": 1.5}]}'::jsonb)$$, 'whole minutes', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "HIGH", "responseMinutes": 0}]}'::jsonb)$$, 'at least a minute', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "HIGH"}]}'::jsonb)$$, 'a reply target is needed', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "HIGH", "responseMinutes": 60, "escalateAfterMinutes": 30}]}'::jsonb)$$,
  'the Managing Director is told after the reply target, not before', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('{"targets": [{"targetKey": "HIGH", "responseMinutes": 60, "resolutionMinutes": 30}]}'::jsonb)$$,
  'a resolution target shorter than the reply target', 'VALIDATION_ERROR');
select test.must_fail($$select bug_sla_settings_save('[]'::jsonb)$$, 'settings are an object', 'VALIDATION_ERROR');
select test.check((select (v ->> 'coverageStart') = '09:30' and (v -> 'targets' -> 1 ->> 'responseMinutes')::int = 45 and v -> 'targets' -> 1 -> 'escalateAfterMinutes' = 'null'::jsonb
                          and (v -> 'targets' -> 1 ->> 'resolutionMinutes')::int = 900 and (v -> 'targets' -> 0 ->> 'responseMinutes')::int = 15
                          and (v ->> 'urgentAllDays')::boolean and v ->> 'updatedByName' is not null
                     from bug_sla_settings_save('{"coverageStart": "09:30", "urgentAllDays": true,
                                                  "targets": [{"targetKey": "HIGH", "responseMinutes": 45, "resolutionMinutes": 900, "escalateAfterMinutes": null}]}'::jsonb) v),
  'the Managing Director changes the hours and one target; the others stay');
reset role;
select test.check((select a.metadata -> 'before' ->> 'coverageStart' = '10:00' and a.metadata -> 'after' ->> 'coverageStart' = '09:30'
                          and (a.metadata -> 'before' -> 'targets' -> 'HIGH' ->> 'response')::int = 60 and (a.metadata -> 'after' -> 'targets' -> 'HIGH' ->> 'response')::int = 45
                          and a.actor_id = test.id('sa')
                     from audit_logs a where a.action = 'DEV_BUG_SLA_SETTINGS' order by a.created_at desc limit 1), 'the change is audited with before and after');
select test.check(private.dev_bug_working_minutes('2026-11-30 09:00+05:30', '2026-11-30 11:30+05:30') = 120, 'the new hours are what the clock counts');
-- back to the start
update dev_bug_sla_settings set coverage_start = '10:00', urgent_all_days = false;
update dev_bug_sla_targets set response_minutes = 60, resolution_minutes = null, escalate_after_minutes = 120 where target_key = 'HIGH';
set role authenticated;
select test.login('sa');
select bug_sla_settings_save('{"enabled": false}'::jsonb);
reset role;
update dev_bug_sla_settings set started_at = '2026-11-01 00:00+05:30';
set role authenticated;
select test.login('sa');
select test.check((select (v ->> 'enabled')::boolean and (v ->> 'startedAt')::timestamptz > now() - interval '1 minute' from bug_sla_settings_save('{"enabled": true}'::jsonb) v),
  'switching escalation back on measures tickets raised from then on');
reset role;
update dev_bug_sla_settings set started_at = '2026-11-01 00:00+05:30';

\echo '   escalation'
set role authenticated;
select test.login('sl_dev');
select test.must_fail($$select dev_bug_sla_run(now())$$, 'a signed-in person cannot run the escalation', 'permission denied');
reset role;
-- the primary contact of the urgent ticket is the developer
update dev_bugs set assigned_to = test.id('sl_dev') where title = 'SL Urgent no reply';
select set_config('request.jwt.claims', '', false); -- the 5-minute run has nobody signed in
set role service_role;
select dev_bug_sla_run('2026-11-30 10:10+05:30');
reset role;
select test.check(not exists (select 1 from dev_bug_sla_escalations where bug_id = test.slbug('SL Urgent no reply')), 'ten minutes in, nothing is late');
select set_config('request.jwt.claims', '', false); -- the 5-minute run has nobody signed in
set role service_role;
select (dev_bug_sla_run('2026-11-30 10:20+05:30') ->> 'replyMissed') as sl_missed \gset
reset role;
select test.check(:'sl_missed'::int >= 1 and exists (select 1 from dev_bug_sla_escalations where bug_id = test.slbug('SL Urgent no reply') and threshold = 'RESPONSE'),
  'twenty minutes in, the urgent ticket is late');
select test.check(not exists (select 1 from dev_bug_sla_escalations where bug_id in (test.slbug('SL Reply in time'), test.slbug('SL Feature idea'), test.slbug('SL Old ticket'))),
  'an answered ticket, a feature request within its two days and an old ticket are not');
select test.check((select count(*) = 1 from notifications n where n.recipient_id = test.id('sl_lead') and n.type = 'DEV_BUG_SLA_ESCALATED'
                     and n.entity_id = test.slbug('SL Urgent no reply') and n.title like '%' || test.slref('SL Urgent no reply') and n.priority = 'urgent'),
  'the developer-team lead is told, urgently, with the reference');
select test.check((select count(*) = 1 from notifications n where n.recipient_id = test.id('sl_dev') and n.type = 'DEV_BUG_SLA_ESCALATED'
                     and n.entity_id = test.slbug('SL Urgent no reply')), 'and the primary contact');
select test.check(not exists (select 1 from notifications n where n.recipient_id = test.id('sl_rep') and n.type = 'DEV_BUG_SLA_ESCALATED'), 'the reporter is not');
select test.check(not exists (select 1 from notifications n where n.recipient_id = test.id('sa') and n.type = 'DEV_BUG_SLA_ESCALATED'), 'nor yet the Managing Director');
select test.check(exists (select 1 from audit_logs a where a.action = 'DEV_BUG_SLA_ESCALATED' and a.entity_id = test.slbug('SL Urgent no reply')
                            and a.metadata ->> 'threshold' = 'RESPONSE'), 'audited');
select set_config('request.jwt.claims', '', false); -- the 5-minute run has nobody signed in
set role service_role;
select dev_bug_sla_run('2026-11-30 10:25+05:30');
reset role;
select test.check((select count(*) = 1 from dev_bug_sla_escalations where bug_id = test.slbug('SL Urgent no reply'))
                  and (select count(*) = 1 from notifications n where n.recipient_id = test.id('sl_lead') and n.entity_id = test.slbug('SL Urgent no reply')
                         and n.type = 'DEV_BUG_SLA_ESCALATED'), 'a second run tells nobody again');
select set_config('request.jwt.claims', '', false); -- the 5-minute run has nobody signed in
set role service_role;
select dev_bug_sla_run('2026-11-30 10:35+05:30');
select dev_bug_sla_run('2026-11-30 10:40+05:30');
reset role;
select test.check((select count(*) = 1 and bool_and(n.entity_id is null and n.entity_type = 'dev_bug_sla' and (n.data ->> 'count')::int >= 1
                                                   and n.body not like '%BUG-%' and n.body not like '%SL %' and n.title not like '%BUG-%')
                     from notifications n where n.recipient_id = test.id('sa') and n.type = 'DEV_BUG_SLA_ESCALATED'),
  'past thirty minutes the Managing Director is told how many, once, never which (D8)');
select test.check((select count(*) = 2 from dev_bug_sla_escalations where bug_id = test.slbug('SL Urgent no reply')), 'each threshold once');
-- at 10:45 the urgent ticket is escalated and "SL Reply in time" was answered at 10:40: neither is looked at again
select set_config('request.jwt.claims', '', false); -- the 5-minute run has nobody signed in
set role service_role;
select (dev_bug_sla_run('2026-11-30 10:45+05:30') ->> 'checked') as sl_checked \gset
reset role;
select test.check(:'sl_checked'::int = (select count(*) from dev_bugs where created_at >= '2026-11-01' and created_at <= '2026-11-30 10:45+05:30'
                                          and status in ('PENDING', 'UNDER_REVIEW', 'IN_PROGRESS', 'TESTING', 'NEEDS_INFO')) - 2,
  'answered and escalated tickets are not checked again (they never crowd out new ones)');
-- the team reads it on the ticket; the counts
set role authenticated;
select test.login('sl_dev');
select test.check((select (v -> 'sla' ->> 'escalated')::boolean from bug_dev_detail(test.slbug('SL Urgent no reply')) v), 'the ticket says it was escalated');
select test.check((select (v -> 'summary' ->> 'pastReplyTarget')::int >= 1 and (v -> 'summary' ->> 'escalated')::int >= 1 from bug_sla_settings() v), 'counted');
select (bug_sla_settings() -> 'summary' ->> 'pastReplyTarget') as sl_late \gset
select bug_dev_reply(test.slbug('SL Urgent no reply'), 'Looking at the sign-in now.');
select test.check((bug_sla_settings() -> 'summary' ->> 'pastReplyTarget')::int = :'sl_late'::int - 1, 'once answered it is no longer counted');
reset role;
-- switched off: nothing runs
update dev_bug_sla_settings set enabled = false;
select set_config('request.jwt.claims', '', false); -- the 5-minute run has nobody signed in
set role service_role;
select (dev_bug_sla_run('2026-11-30 18:00+05:30') ->> 'enabled') as sl_on \gset
reset role;
select test.check(not :'sl_on'::boolean, 'switched off, the run does nothing');
update dev_bug_sla_settings set enabled = true;
-- an anonymous caller reads nothing
set role anon;
select test.must_fail($$select bug_sla_settings()$$, 'an anonymous caller cannot read the settings', 'permission denied');
reset role;
select test.check(not has_table_privilege('authenticated', 'public.dev_bug_sla_targets', 'select')
                  and not has_table_privilege('authenticated', 'public.dev_bug_sla_settings', 'select')
                  and not has_table_privilege('authenticated', 'public.dev_bug_sla_escalations', 'select'), 'no direct access to the tables');
select test.check(not has_function_privilege('authenticated', 'private.dev_bug_sla(public.dev_bugs, timestamptz, boolean)', 'execute'), 'nor to the clock');
-- the Super Admin still has no Bugs section (D8)
set role authenticated;
select test.login('sa');
select test.must_fail($$select bug_dev_detail(test.slbug('SL Urgent no reply'))$$, 'the Managing Director still opens no ticket', 'FORBIDDEN');
reset role;

\echo '=== DEVELOPER TICKET SLA TESTS PASSED ==='

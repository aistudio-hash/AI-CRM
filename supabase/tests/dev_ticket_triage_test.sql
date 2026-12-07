-- =============================================================================
-- Developer tickets: the details, triage, duplicates and reopening (Phase 3a, migration 20270414000600, docs/AI_STUDIO.md).
--  - Raise an Issue takes the new categories and optional details (application, module, page, expected / actual, effect on work, device,
--    browser, system, where, extra notes); the old form (no details) still works;
--  - only the Team Lead of the Developers team triages a ticket and marks it a duplicate (D10), on the version the screen loaded;
--  - a duplicate points at the original (never at another duplicate); the reporter reads the original's reference and status, never the
--    team's internal triage;
--  - a Closed, Rejected or Duplicate ticket is reopened by the lead only; every reopening is counted.
-- The migration is applied again here (older bug tests re-apply their own migrations, which puts older function definitions back), so this
-- file always tests the new definitions, and applying it twice is proved safe.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Developer tickets: details, triage, duplicates, reopening (Phase 3a)'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414000600_dev_ticket_triage.sql
\i supabase/migrations/20270414000600_dev_ticket_triage.sql
-- own people, projects and tickets (removed first, so the file can be run again on the same database)
delete from dev_bugs where title like 'TT %';
delete from ai_studio_projects where name like 'TT %';
delete from dev_team_members where profile_id in (select id from profiles where email like 'tt.%@example.com');
delete from auth.users where email like 'tt.%@example.com';
delete from test.users where name like 'tt\_%';
select test.create_auth_user(u, e, jsonb_build_object('full_name', n),
  jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.team('wabastore', 'Sales')))
  from (values
    ('tt_lead', 'tt.lead@example.com', 'TT Lead Dev'),
    ('tt_dev', 'tt.dev@example.com', 'TT Dev'),
    ('tt_rep', 'tt.reporter@example.com', 'TT Reporter'),
    ('tt_out', 'tt.outsider@example.com', 'TT Outsider')
  ) v(u, e, n);
insert into public.dev_team_members (profile_id, is_lead) values (test.id('tt_lead'), true), (test.id('tt_dev'), false)
  on conflict (profile_id) do update set is_lead = excluded.is_lead;
insert into ai_studio_projects (name, code, status) values ('TT App', 'TTA', 'ACTIVE'), ('TT Old', 'TTO', 'ARCHIVED');
create or replace function test.ttbug(p_title text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.dev_bugs where title = p_title $$;
create or replace function test.ttref(p_title text) returns text language sql stable security definer set search_path = '' as $$
  select reference from public.dev_bugs where title = p_title $$;
create or replace function test.ttver(p_title text) returns integer language sql stable security definer set search_path = '' as $$
  select version from public.dev_bugs where title = p_title $$;
create or replace function test.ttproj(p_name text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.ai_studio_projects where name = p_name $$;
create or replace function test.ttrow(p_title text) returns public.dev_bugs language sql stable security definer set search_path = '' as $$
  select * from public.dev_bugs where title = p_title $$;
grant execute on all functions in schema test to anon, authenticated;

\echo '   the form: new categories and the optional details'
set role authenticated;
select test.login('tt_rep');
select test.check((select jsonb_agg(x ->> 'name') @> '["TT App"]'::jsonb and not jsonb_agg(x ->> 'name') @> '["TT Old"]'::jsonb
                     from jsonb_array_elements(bug_projects()) x), 'any employee lists the applications to choose from (not an archived one)');
select test.check((bug_report(jsonb_build_object('title', 'TT Password reset link leaks the e-mail', 'description', 'The reset page shows the e-mail of another account in the address.',
                    'clientRequestId', 'tt-key-0001', 'category', 'SECURITY', 'priority', 'HIGH',
                    'projectId', test.ttproj('TT App'), 'module', ' Login ', 'affectedUrl', 'https://test.example.com/reset?x=1',
                    'expectedBehaviour', 'Only my own e-mail.', 'actualBehaviour', 'Another person''s e-mail.', 'businessImpact', 'BLOCKS_WORK',
                    'device', 'Computer', 'browser', 'Chrome 131', 'os', 'Windows', 'environment', 'TESTING', 'extraNotes', 'Happens every time.')) ->> 'status') = 'PENDING',
  'a Security ticket with every detail is sent');
reset role;
select test.check((select category = 'SECURITY' and project_id = test.ttproj('TT App') and module = 'Login' and affected_url = 'https://test.example.com/reset?x=1'
                          and expected_behaviour = 'Only my own e-mail.' and actual_behaviour = 'Another person''s e-mail.' and business_impact = 'BLOCKS_WORK'
                          and device = 'Computer' and browser = 'Chrome 131' and os = 'Windows' and environment = 'TESTING' and extra_notes = 'Happens every time.'
                          and triaged_at is null and reopen_count = 0 and duplicate_of is null
                     from dev_bugs where title = 'TT Password reset link leaks the e-mail'), 'every detail is stored (trimmed), untriaged, never reopened');
set role authenticated;
select test.login('tt_rep');
select test.check((bug_report(jsonb_build_object('title', 'TT Export to Excel is empty', 'description', 'The Excel export of the Leads report has headers only.',
                    'clientRequestId', 'tt-key-0002', 'category', 'BUG', 'priority', 'MEDIUM')) ->> 'status') = 'PENDING', 'the old form (no details) still works');
select test.check((bug_report(jsonb_build_object('title', 'TT Leads export has no rows', 'description', 'Exporting Leads to Excel gives an empty sheet.',
                    'clientRequestId', 'tt-key-0003', 'category', 'INTEGRATION', 'priority', 'LOW')) ->> 'status') = 'PENDING', 'a second report of the same problem');
select test.check((bug_report(jsonb_build_object('title', 'TT Excel export blank', 'description', 'The Excel file from the Leads page is blank again.',
                    'clientRequestId', 'tt-key-0004', 'category', 'UI_UX', 'priority', 'LOW')) ->> 'status') = 'PENDING', 'and a third');
select test.check((bug_report(jsonb_build_object('title', 'TT Need a VPN account', 'description', 'Please create a VPN account for the new laptop.',
                    'clientRequestId', 'tt-key-0005', 'category', 'TECH_ASSISTANCE', 'priority', 'LOW')) ->> 'status') = 'PENDING', 'a Technical help ticket');
select test.must_fail($$select bug_report(jsonb_build_object('title', 'TT Archived app', 'description', 'A ticket about an archived application.', 'clientRequestId', 'tt-key-0010',
                    'projectId', test.ttproj('TT Old')))$$, 'an archived application is refused', 'Choose the application from the list');
select test.must_fail($$select bug_report(jsonb_build_object('title', 'TT Bad app', 'description', 'A ticket about an unknown application.', 'clientRequestId', 'tt-key-0011',
                    'projectId', gen_random_uuid()))$$, 'an unknown application is refused', 'Choose the application from the list');
select test.must_fail($$select bug_report(jsonb_build_object('title', 'TT Bad category', 'description', 'A ticket with an unknown category.', 'clientRequestId', 'tt-key-0012',
                    'category', 'HACKING'))$$, 'an unknown category is refused', 'Choose a category');
select test.must_fail($$select bug_report(jsonb_build_object('title', 'TT Bad impact', 'description', 'A ticket with an unknown impact.', 'clientRequestId', 'tt-key-0013',
                    'businessImpact', 'TOTAL'))$$, 'an unknown effect on work is refused', 'how it affects your work');
select test.must_fail($$select bug_report(jsonb_build_object('title', 'TT Bad place', 'description', 'A ticket with an unknown place.', 'clientRequestId', 'tt-key-0014',
                    'environment', 'MARS'))$$, 'an unknown place is refused', 'Choose where it happened');
select test.must_fail($$select bug_report(jsonb_build_object('title', 'TT Long module', 'description', 'A ticket with a long module name.', 'clientRequestId', 'tt-key-0015',
                    'module', repeat('m', 121)))$$, 'a module of 121 characters is refused', 'at most 120 characters');
reset role;
select test.check(not exists (select 1 from dev_bugs where title in ('TT Archived app', 'TT Bad app', 'TT Bad category', 'TT Bad impact', 'TT Bad place', 'TT Long module')),
  'no refused ticket was stored');

\echo '   the reporter reads the details, not the triage'
set role authenticated;
select test.login('tt_rep');
select test.check((select v ->> 'module' = 'Login' and v ->> 'projectName' = 'TT App' and v ->> 'environment' = 'TESTING' and (v ->> 'reopenCount')::int = 0
                          and v -> 'triagedAt' = 'null'::jsonb and v -> 'triagedByName' = 'null'::jsonb and v -> 'duplicates' = '[]'::jsonb
                     from (select bug_my_detail(test.ttbug('TT Password reset link leaks the e-mail')) as v) x), 'the reporter''s ticket shows their details');
select test.check(not exists (select 1 from jsonb_array_elements(bug_my_list()) x where x ? 'triaged'), 'their list does not say whether it was triaged');

\echo '   the triage queue'
select test.login('tt_dev');
select test.check((select array_agg(x ->> 'title' order by o) filter (where x ->> 'title' like 'TT %')
                          = array['TT Password reset link leaks the e-mail', 'TT Export to Excel is empty', 'TT Leads export has no rows', 'TT Excel export blank', 'TT Need a VPN account']
                     from jsonb_array_elements(bug_dev_list(p_status => 'UNTRIAGED', p_limit => 100) -> 'items') with ordinality t(x, o)),
  'every developer sees the To triage list, the oldest first');
select test.check((select (v -> 'counts' ->> 'UNTRIAGED')::int >= 5 and (v -> 'counts') ? 'DUPLICATE' from (select bug_dev_list() as v) x), 'with its count, and a Duplicates count');
select test.check((select (x ->> 'triaged')::boolean = false and x ->> 'projectName' = 'TT App' and x ->> 'businessImpact' = 'BLOCKS_WORK'
                     from jsonb_array_elements(bug_dev_list(p_limit => 100) -> 'items') x where x ->> 'title' = 'TT Password reset link leaks the e-mail'),
  'the row says it is not triaged, and shows the application and the effect on work');
select test.must_fail($$select bug_dev_list(p_status => 'SOMETHING')$$, 'an unknown filter is refused', 'Unknown status');

\echo '   only the Team Lead triages'
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"BUG","priority":"HIGH"}'::jsonb, null)$$,
  'a developer who is not the lead cannot triage', 'Only the Team Lead');
select test.login('tt_rep');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"BUG","priority":"HIGH"}'::jsonb, null)$$,
  'nor the reporter', 'Developers team only');
select test.login('tt_out');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"BUG","priority":"HIGH"}'::jsonb, null)$$,
  'nor another employee', 'Developers team only');
select test.login('sa');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"BUG","priority":"HIGH"}'::jsonb, null)$$,
  'nor the Super Admin (no Bugs section)', 'Developers team only');
select test.login('tt_lead');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"WHATEVER","priority":"HIGH"}'::jsonb, null)$$, 'an unknown category is refused', 'Choose a category');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"BUG","priority":"NOW"}'::jsonb, null)$$, 'an unknown priority is refused', 'Choose a priority');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), jsonb_build_object('category', 'BUG', 'priority', 'HIGH', 'projectId', gen_random_uuid()), null)$$,
  'an unknown application is refused', 'Choose the application from the list');
select test.must_fail($$select bug_triage(test.ttbug('TT Export to Excel is empty'), '{"category":"BUG","priority":"HIGH"}'::jsonb, test.ttver('TT Export to Excel is empty') + 5)$$,
  'a triage made on an out-of-date screen is refused', 'Somebody changed this ticket');
select test.check((select (v ->> 'changed')::boolean and v ->> 'category' = 'INTEGRATION' and v ->> 'priority' = 'URGENT' and v ->> 'projectName' = 'TT App'
                          and v ->> 'module' = 'Leads' and v ->> 'businessImpact' = 'SLOWS_WORK' and v ->> 'triagedByName' = 'TT Lead Dev' and v ->> 'triagedAt' is not null
                     from (select bug_triage(test.ttbug('TT Export to Excel is empty'),
                                             jsonb_build_object('category', 'INTEGRATION', 'priority', 'URGENT', 'projectId', test.ttproj('TT App'), 'module', 'Leads',
                                                                'businessImpact', 'SLOWS_WORK', 'note', 'Same as the Leads export work'),
                                             test.ttver('TT Export to Excel is empty')) as v) x),
  'the lead triages it: category, priority, application, module, effect on work, and who and when');
select test.check((select (v ->> 'changed')::boolean = false from (select bug_triage(test.ttbug('TT Export to Excel is empty'),
                          jsonb_build_object('category', 'INTEGRATION', 'priority', 'URGENT', 'projectId', test.ttproj('TT App'), 'module', 'Leads', 'businessImpact', 'SLOWS_WORK'), null) as v) x),
  'the same triage again (a double click) changes nothing');
reset role;
select test.check((select version = 2 from dev_bugs where title = 'TT Export to Excel is empty'), 'the version counted the triage once');
select test.check((select count(*) = 1 and bool_and(e.visibility = 'DEV') and bool_and(e.note = 'Same as the Leads export work')
                          and bool_and(e.data -> 'changes' -> 'priority' ->> 'to' = 'URGENT' and e.data -> 'changes' -> 'category' ->> 'from' = 'BUG')
                     from dev_bug_events e where e.bug_id = test.ttbug('TT Export to Excel is empty') and e.kind = 'TRIAGED'),
  'one internal TRIAGED entry with what changed and the note');
select test.check(exists (select 1 from audit_logs where action = 'DEV_BUG_TRIAGED' and entity_id = test.ttbug('TT Export to Excel is empty')), 'the triage is audited');
set role authenticated;
select test.login('tt_rep');
select test.check(not exists (select 1 from jsonb_array_elements(bug_my_detail(test.ttbug('TT Export to Excel is empty')) -> 'history') h where h ->> 'kind' = 'TRIAGED'),
  'the reporter does not read the internal triage entry');
select test.check((select v ->> 'priority' = 'URGENT' and v -> 'triagedAt' = 'null'::jsonb from (select bug_my_detail(test.ttbug('TT Export to Excel is empty')) as v) x),
  'but reads the new priority');
select test.login('tt_dev');
select test.check(not exists (select 1 from jsonb_array_elements(bug_dev_list(p_status => 'UNTRIAGED', p_limit => 100) -> 'items') x where x ->> 'title' = 'TT Export to Excel is empty'),
  'a triaged ticket leaves the To triage list');
select test.check(exists (select 1 from jsonb_array_elements(bug_dev_detail(test.ttbug('TT Export to Excel is empty')) -> 'history') h where h ->> 'kind' = 'TRIAGED'),
  'the team reads the triage in the history');

\echo '   duplicates'
select test.must_fail(format($$select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), %L, null, null)$$, test.ttref('TT Export to Excel is empty')),
  'a developer who is not the lead cannot mark a duplicate', 'Only the Team Lead');
select test.login('tt_rep');
select test.must_fail(format($$select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), %L, null, null)$$, test.ttref('TT Export to Excel is empty')),
  'nor the reporter', 'Developers team only');
select test.login('tt_lead');
select test.must_fail($$select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), 'BUG-1999-99999', null, null)$$, 'an unknown reference is refused', 'not found');
select test.must_fail(format($$select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), %L, null, null)$$, test.ttref('TT Leads export has no rows')),
  'a ticket is not a duplicate of itself', 'duplicate of itself');
select test.must_fail(format($$select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), %L, null, 99)$$, test.ttref('TT Export to Excel is empty')),
  'marking from an out-of-date screen is refused', 'Somebody changed this ticket');
select test.check((select (v ->> 'changed')::boolean and v ->> 'status' = 'DUPLICATE' and v -> 'duplicateOf' ->> 'reference' = test.ttref('TT Export to Excel is empty')
                          and v ->> 'resolutionNote' = 'Duplicate of ' || test.ttref('TT Export to Excel is empty') || '. Tracked on the first report.'
                     from (select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), lower(test.ttref('TT Export to Excel is empty')), 'Tracked on the first report.',
                                                     test.ttver('TT Leads export has no rows')) as v) x),
  'the lead marks the second report a duplicate of the first (by its reference, any letter case)');
select test.check((select (v ->> 'changed')::boolean = false from (select bug_mark_duplicate(test.ttbug('TT Leads export has no rows'), test.ttref('TT Export to Excel is empty'), null, null) as v) x),
  'the same again (a double click) changes nothing');
select test.check((select v -> 'duplicateOf' ->> 'id' = test.ttbug('TT Export to Excel is empty')::text from (select bug_mark_duplicate(
                          test.ttbug('TT Excel export blank'), test.ttref('TT Leads export has no rows'), null, null) as v) x),
  'a duplicate of a duplicate points at the original');
select test.must_fail(format($$select bug_mark_duplicate(test.ttbug('TT Export to Excel is empty'), %L, null, null)$$, test.ttref('TT Need a VPN account')),
  'a ticket that others duplicate cannot become a duplicate itself', 'Other tickets are duplicates of this one');
select test.check((select jsonb_array_length(v -> 'duplicates') = 2 from (select bug_dev_detail(test.ttbug('TT Export to Excel is empty')) as v) x), 'the original lists its two duplicates');
select test.check((select count(*) = 2 from jsonb_array_elements(bug_dev_list(p_status => 'DUPLICATE', p_limit => 100) -> 'items') x where x ->> 'title' like 'TT %'),
  'the Duplicates list has both');
select test.check((select x ->> 'duplicateOfReference' = test.ttref('TT Export to Excel is empty') from jsonb_array_elements(bug_dev_list(p_limit => 100) -> 'items') x where x ->> 'title' = 'TT Excel export blank'),
  'the row names the original');
select test.check(not exists (select 1 from jsonb_array_elements(bug_dev_list(p_status => 'UNTRIAGED', p_limit => 100) -> 'items') x where x ->> 'title' in ('TT Leads export has no rows', 'TT Excel export blank')),
  'a duplicate is not waiting for triage');
reset role;
select test.check((select count(*) = 2 from notifications where type = 'DEV_BUG_STATUS' and recipient_id = test.id('tt_rep') and title like '%is a duplicate of ' || test.ttref('TT Export to Excel is empty')),
  'the reporter is told twice (one per duplicate)');
select test.check((select count(*) = 2 from audit_logs where action = 'DEV_BUG_DUPLICATE' and entity_id in (test.ttbug('TT Leads export has no rows'), test.ttbug('TT Excel export blank'))),
  'each is audited');
set role authenticated;
select test.login('tt_rep');
select test.check((select v ->> 'status' = 'DUPLICATE' and v -> 'duplicateOf' ->> 'reference' = test.ttref('TT Export to Excel is empty')
                          and v -> 'duplicateOf' ->> 'status' = 'PENDING' and v -> 'duplicateOf' -> 'id' = 'null'::jsonb
                     from (select bug_my_detail(test.ttbug('TT Leads export has no rows')) as v) x),
  'the reporter reads the original''s reference and status (not its id)');
select test.check((select count(*) = 2 from jsonb_array_elements(bug_my_list(p_status => 'DUPLICATE')) x), 'and finds them under Duplicate');
select test.check((select count(*) = 0 from jsonb_array_elements(bug_my_list(p_status => 'OPEN')) x where x ->> 'status' = 'DUPLICATE'), 'a duplicate is not open');

\echo '   reopening: the lead only, and counted'
select test.login('tt_dev');
select test.must_fail($$select bug_dev_add_update(test.ttbug('TT Leads export has no rows'), 'It is a different problem after all', 'IN_PROGRESS', 10, null, null, 'tt-up-0001')$$,
  'a developer cannot reopen a duplicate', 'Only the Team Lead of the Developers team reopens a');
select test.must_fail($$select bug_dev_set_status(test.ttbug('TT Leads export has no rows'), 'PENDING', null, null)$$,
  'not through the status button either', 'Only the Team Lead of the Developers team reopens a');
select test.must_fail($$select bug_dev_reply(test.ttbug('TT Leads export has no rows'), 'Can you send a screenshot?', true)$$,
  'nor by asking the reporter for information', 'only the Team Lead of the Developers team reopens it');
select test.check((bug_dev_add_update(test.ttbug('TT Leads export has no rows'), 'Checked: same cause as the original', null, null, null, null, 'tt-up-0002') ->> 'status') = 'DUPLICATE',
  'a note that keeps the status is fine');
select test.check((bug_dev_reply(test.ttbug('TT Leads export has no rows'), 'We are fixing it on the first report.', false) ->> 'status') = 'DUPLICATE',
  'and so is a plain reply');
select test.login('tt_lead');
select test.check((select v ->> 'status' = 'IN_PROGRESS' and (v ->> 'reopenCount')::int = 1 and v -> 'duplicateOf' = 'null'::jsonb
                     from (select bug_dev_add_update(test.ttbug('TT Leads export has no rows'), 'Different cause: the date filter', 'IN_PROGRESS', 10, null,
                                                     test.ttver('TT Leads export has no rows'), 'tt-up-0003') as v) x),
  'the lead reopens it: In Progress, reopened once, no longer a duplicate');
select test.check((select h -> 'data' ->> 'reopened' = 'true' from jsonb_array_elements(bug_dev_detail(test.ttbug('TT Leads export has no rows')) -> 'history') h
                    where h ->> 'kind' = 'STATUS' order by (h ->> 'id')::bigint desc limit 1), 'the status entry says it was reopened');
select test.check((select jsonb_array_length(v -> 'duplicates') = 1 from (select bug_dev_detail(test.ttbug('TT Export to Excel is empty')) as v) x), 'the original has one duplicate left');
-- the lead asks the reporter of a duplicate for information: reopened too
select test.check((select v ->> 'status' = 'NEEDS_INFO' and (v ->> 'reopenCount')::int = 1 and v -> 'duplicateOf' = 'null'::jsonb
                     from (select bug_dev_reply(test.ttbug('TT Excel export blank'), 'Which page exactly?', true) as v) x),
  'the lead asking for information on a duplicate reopens it (counted)');
-- resolved, then the reporter says it still happens: counted
select test.check((bug_dev_add_update(test.ttbug('TT Need a VPN account'), 'Created the account', 'RESOLVED', 100, 'The VPN account is ready; the details are in your e-mail.',
                    null, 'tt-up-0004') ->> 'status') = 'RESOLVED', 'the lead resolves a ticket');
select test.login('tt_rep');
select test.check((select v ->> 'status' = 'IN_PROGRESS' and (v ->> 'reopenCount')::int = 1
                     from (select bug_my_follow_up(test.ttbug('TT Need a VPN account'), 'The account does not log in.', null) as v) x),
  'the reporter''s follow-up reopens it, and it is counted');
select test.login('tt_lead');
select test.check((bug_dev_add_update(test.ttbug('TT Need a VPN account'), 'Reset the password', 'RESOLVED', 100, 'Reset the password; it logs in now.', null, 'tt-up-0005') ->> 'status') = 'RESOLVED',
  'resolved again');
select test.check((bug_dev_add_update(test.ttbug('TT Need a VPN account'), 'Confirmed with the reporter', 'CLOSED', 100, null, null, 'tt-up-0006') ->> 'status') = 'CLOSED', 'and closed');
select test.must_fail(format($$select bug_mark_duplicate(test.ttbug('TT Need a VPN account'), %L, null, null)$$, test.ttref('TT Export to Excel is empty')),
  'a closed ticket is not marked a duplicate', 'This ticket is closed');
select test.login('tt_dev');
select test.must_fail($$select bug_dev_add_update(test.ttbug('TT Need a VPN account'), 'Reopening it', 'IN_PROGRESS', 50, null, null, 'tt-up-0007')$$,
  'a developer cannot reopen a closed ticket', 'reopens a Closed ticket');
select test.login('tt_lead');
select test.check((select (v ->> 'reopenCount')::int = 2 from (select bug_dev_add_update(test.ttbug('TT Need a VPN account'), 'The account was removed by the VPN clean-up', 'IN_PROGRESS', 50, null, null, 'tt-up-0008') as v) x),
  'the lead can, and it is counted again (twice now)');

\echo '   outside the team'
select test.login('tt_out');
select test.must_fail($$select bug_mark_duplicate(test.ttbug('TT Need a VPN account'), 'BUG-1999-00001', null, null)$$, 'another employee cannot mark duplicates', 'Developers team only');
select test.check(not exists (select 1 from dev_bugs where title like 'TT %'), 'and reads no ticket directly (row level security)');
select test.must_fail($$update dev_bugs set triaged_at = now() where title like 'TT %'$$, 'nobody triages past the functions', 'permission denied');
select test.login('tt_lead');
select test.must_fail($$update dev_bugs set duplicate_of = null, reopen_count = 0 where title like 'TT %'$$, 'not even the lead', 'permission denied');
reset role;
select set_config('request.jwt.claims', '', false);
set role anon;
select test.must_fail($$select bug_projects()$$, 'the applications are not listed without signing in', 'permission denied');
reset role;

\echo '   the table'
select test.check(exists (select 1 from pg_constraint where conname = 'dev_bugs_status_check' and pg_get_constraintdef(oid) like '%DUPLICATE%')
                  and exists (select 1 from pg_constraint where conname = 'dev_bugs_category_check' and pg_get_constraintdef(oid) like '%TECH_ASSISTANCE%'),
  'the new status and categories are enforced by the table');
select test.must_fail($$insert into public.dev_bugs (reference, reporter_id, reporter_name, title, description, client_request_id, business_impact)
                        values ('TT-X', test.id('tt_rep'), 'x', 'TT bad impact', 'a description long enough', 'tt-key-9999', 'HUGE')$$,
  'an unknown effect on work is refused by the table too', 'dev_bugs_ticket_fields_check');

\echo '=== DEVELOPER TICKETS PHASE 3A TRIAGE TESTS PASSED ==='

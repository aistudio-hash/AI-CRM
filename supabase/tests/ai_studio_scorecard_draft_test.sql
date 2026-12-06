-- =============================================================================
-- AI Studio developer management, Phase 8b (migration 20270414002400): the draft scorecard policy and its side-by-side preview (plan §20; D7).
--  - version 1 is the brief's weights as a draft; the current automatic score is untouched;
--  - only the Managing Director changes the draft (weights that add up to 100, the team target, a note; an old revision is refused; audited);
--  - the preview: each category from what is recorded, "no data" left out and re-weighted; cancelled tasks left out;
--  - who reads it: a Team Lead (their members only), the Managing Director (all, or one Team Lead's); not a member, not another department;
--  - the period; privileges.
-- Own people, project and tasks; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 8b: the draft scorecard policy'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414002400_ai_studio_scorecard_draft.sql
\i supabase/migrations/20270414002400_ai_studio_scorecard_draft.sql

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_tasks where title like 'SC %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'SC %');
delete from ai_studio_projects where name like 'SC %';
delete from auth.users where email like 'sc.%@example.com';
delete from test.users where name like 'sc\_%';
select set_config('ai_studio.task_cancel', '', false);
-- the draft as the migration seeds it (another test may have changed it)
update ai_studio_scorecard_policies set weights = '{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}',
       rubric = '{"teamTargetPer30Days": 8}' where version = 1;

create or replace function test.scmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'sc.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'SC ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.scmk('sc_lead', 'TEAM_HEAD'), test.scmk('sc_mem', 'TEAM_MEMBER'), test.scmk('sc_lead2', 'TEAM_HEAD'), test.scmk('sc_mem2', 'TEAM_MEMBER');
update profiles set manager_id = test.id('sc_lead') where id = test.id('sc_mem');
update profiles set manager_id = test.id('sc_lead2') where id = test.id('sc_mem2');
insert into ai_studio_projects (name, code, lead_id) values ('SC Project', 'SCP', test.id('sc_lead'));

create or replace function test.scid(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.scrow(p_name text, p_from date default current_date - 6, p_lead uuid default null) returns jsonb language sql as $$
  select x from jsonb_array_elements(ai_studio_scorecard_preview(p_from, (now() at time zone 'Asia/Kolkata')::date, p_lead) -> 'people') x
   where x ->> 'profileId' = test.id(p_name)::text $$;
create or replace function test.scnames(p_lead uuid default null) returns text language sql as $$
  select coalesce(string_agg(x ->> 'name', ',' order by x ->> 'name'), '')
    from jsonb_array_elements(ai_studio_scorecard_preview(current_date - 6, (now() at time zone 'Asia/Kolkata')::date, p_lead) -> 'people') x
   where x ->> 'name' like 'SC %' $$;
create or replace function test.scsave(p_weights jsonb, p_target integer default 8, p_rev integer default null) returns jsonb language sql as $$
  select ai_studio_scorecard_policy_save(p_weights, p_target, 'A test draft', p_rev) $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- the member's work this week: one completed on time, one late (with code review in two rounds and QA), one reopened, one cancelled;
-- a review the member made on another member's task
insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, due_date, created_at, completed_at, reopen_count)
select p.id, t.title, 'FEATURE', 'DONE', 'HIGH', test.id('sc_lead'), test.id(t.who), 'COMPLETED', 100, t.due, now() - interval '5 days', now() - interval '1 day', t.reopened
  from ai_studio_projects p,
       (values ('SC On time', 'sc_mem', current_date + 3, 0), ('SC Late', 'sc_mem', current_date - 4, 0), ('SC Reopened', 'sc_mem', null::date, 1),
               ('SC Other', 'sc_mem2', current_date + 3, 0)) t(title, who, due, reopened)
 where p.name = 'SC Project';
insert into ai_studio_tasks (project_id, title, task_type, dev_stage, priority, assigned_by, assignee_id, status, progress, due_date, created_at, completed_at,
                             cancelled_at, cancelled_by, cancel_reason)
select p.id, 'SC Cancelled', 'FEATURE', 'CANCELLED', 'HIGH', test.id('sc_lead'), test.id('sc_mem'), 'CANCELLED', 0, current_date - 3, now() - interval '5 days', null,
       now() - interval '2 days', test.id('sc_lead'), 'Dropped'
  from ai_studio_projects p where p.name = 'SC Project';
insert into ai_studio_task_reviews (task_id, kind, round, submitted_by, submitted_at, reviewer_id, decision, decided_at)
values (test.scid('SC On time'), 'CODE', 1, test.id('sc_mem'), now() - interval '4 days', test.id('sc_lead'), 'CHANGES_REQUESTED', now() - interval '3 days'),
       (test.scid('SC On time'), 'CODE', 2, test.id('sc_mem'), now() - interval '3 days', test.id('sc_lead'), 'APPROVED', now() - interval '2 days'),
       (test.scid('SC Late'), 'CODE', 1, test.id('sc_mem'), now() - interval '4 days', test.id('sc_lead'), 'APPROVED', now() - interval '3 days'),
       (test.scid('SC Late'), 'QA', 1, test.id('sc_mem'), now() - interval '3 days', test.id('sc_lead'), 'APPROVED', now() - interval '2 days'),
       (test.scid('SC Other'), 'CODE', 1, test.id('sc_mem2'), now() - interval '3 days', test.id('sc_mem'), 'APPROVED', now() - interval '2 days');

\echo '   the policy: a draft, the brief''s weights'
select test.login('sc_lead');
select test.check((select x ->> 'status' = 'DRAFT' and (x -> 'weights' ->> 'delivery')::int = 25 and (x -> 'weights' ->> 'quality')::int = 25
                          and (x -> 'weights' ->> 'testing')::int = 20 and (x -> 'weights' ->> 'team')::int = 10 and (x -> 'rubric' ->> 'teamTargetPer30Days')::int = 8
                     from jsonb_array_elements(ai_studio_scorecard_policies() -> 'policies') x where (x ->> 'version')::int = 1),
                  'version 1 is a draft with the brief''s weights');
select test.check(jsonb_array_length(ai_studio_scorecard_policies() -> 'categories') = 6 and (ai_studio_scorecard_policies() ->> 'canEdit')::boolean is false,
                  'six categories; a Team Lead reads them and may not change them');
select test.must_fail($$select test.scsave('{"delivery": 30, "quality": 20, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}')$$,
                      'a Team Lead does not change the draft', 'FORBIDDEN');
select test.login('sc_mem');
select test.must_fail($$select ai_studio_scorecard_policies()$$, 'a member does not read the policy', 'FORBIDDEN|not allowed|AI Studio');

\echo '   the Managing Director changes the draft'
select test.login('sa');
select test.check((ai_studio_scorecard_policies() ->> 'canEdit')::boolean, 'the Managing Director may change the draft');
select test.must_fail($$select test.scsave('{"delivery": 30, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}')$$,
                      'the weights add up to 100', 'add up to 100 \(now 105\)');
select test.must_fail($$select test.scsave('{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10}')$$, 'all six categories', 'each of the six');
select test.must_fail($$select test.scsave('{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "speed": 10}')$$, 'no other category', 'each of the six');
select test.must_fail($$select test.scsave('{"delivery": 25.5, "quality": 24.5, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}')$$, 'whole numbers', 'whole number');
select test.must_fail($$select test.scsave('{"delivery": "25", "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}')$$, 'numbers, not text', 'each of the six');
select test.must_fail($$select test.scsave('{"delivery": 110, "quality": -10, "testing": 0, "ownership": 0, "team": 0, "documentation": 0}')$$, 'from 0 to 100', 'whole number from 0 to 100');
select test.must_fail($$select test.scsave('{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}', 0)$$, 'a team target of at least 1', 'team contribution target');
select test.check((test.scsave('{"delivery": 30, "quality": 20, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}', 6) ->> 'revision')::int >= 2,
                  'the draft is saved');
select test.must_fail($$select test.scsave('{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}', 8, 1)$$,
                      'an old revision is refused', 'CONFLICT');
reset role;
select test.check((select count(*) >= 1 from audit_logs where action = 'AI_STUDIO_SCORECARD_DRAFT_SAVED' and metadata -> 'weights' ->> 'delivery' = '30'
                     and actor_id = test.id('sa') and created_at > now() - interval '1 minute'), 'the change is audited');
select test.check((select status = 'DRAFT' and approved_at is null from ai_studio_scorecard_policies where version = 1), 'it stays a draft (nothing is approved here)');
update ai_studio_scorecard_policies set weights = '{"delivery": 25, "quality": 25, "testing": 20, "ownership": 10, "team": 10, "documentation": 10}',
       rubric = '{"teamTargetPer30Days": 8}' where version = 1;

\echo '   the preview: the categories from what is recorded'
select test.login('sc_lead');
select test.check(test.scnames() = 'SC Mem', 'a Team Lead previews the members they lead only');
select test.check((test.scrow('sc_mem') -> 'values' ->> 'delivery')::numeric = 50, 'delivery: one on time, one late (the reopened one has no deadline; the cancelled one is left out)');
select test.check((test.scrow('sc_mem') -> 'evidence' -> 'quality' ->> 'codeApprovals')::int = 2 and (test.scrow('sc_mem') -> 'evidence' -> 'quality' ->> 'firstRoundApprovals')::int = 1
                  and (test.scrow('sc_mem') -> 'evidence' -> 'quality' ->> 'neverReopened')::int = 2 and (test.scrow('sc_mem') -> 'evidence' -> 'quality' ->> 'completed')::int = 3
                  and (test.scrow('sc_mem') -> 'values' ->> 'quality')::numeric = 58.4,
                  'quality: half approved in the first round, two of three never reopened (58.4)');
select test.check((test.scrow('sc_mem') -> 'values' ->> 'testing')::numeric = 100, 'testing: QA approved in the first round');
select test.check((test.scrow('sc_mem') -> 'values' ->> 'ownership')::numeric = 100 and (test.scrow('sc_mem') -> 'evidence' -> 'ownership' ->> 'changesRequested')::int = 1,
                  'ownership: the change asked for was followed by a new round');
select test.check((test.scrow('sc_mem') -> 'evidence' -> 'team' ->> 'reviews')::int = 1 and (test.scrow('sc_mem') -> 'evidence' -> 'team' ->> 'target')::numeric = 1.9
                  and (test.scrow('sc_mem') -> 'values' ->> 'team')::numeric = 52.6,
                  'team contribution: one review of another member''s task against 8 per 30 days for 7 days');
select test.check((test.scrow('sc_mem') -> 'values' ->> 'documentation')::numeric = 0, 'documentation: no daily report on days with work open');
select test.check((test.scrow('sc_mem') ->> 'draftScore')::numeric = 62.4, 'the draft score: the weighted categories (62.4)');
select test.check(test.scrow('sc_mem') ? 'currentScore' and (test.scrow('sc_mem') ->> 'currentScore') is not null, 'next to the current automatic score');
select test.check((test.scrow('sc_mem', current_date) -> 'values' ->> 'delivery') is null and (test.scrow('sc_mem', current_date) -> 'values' ->> 'team') is null,
                  'a day with nothing recorded: no data, not zero');

\echo '   no data is left out and the weights re-balanced'
select test.check(private.perf2_score('[{"weight": 25, "value": 50}, {"weight": 25, "value": null}, {"weight": 50, "value": 100}]') = 83.3,
                  'a category without data does not count as zero');

\echo '   who reads it'
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 6, current_date, test.id('sc_lead2'))$$, 'not another Team Lead''s team', 'NOT_FOUND');
select test.login('sc_lead2');
select test.check(test.scnames() = 'SC Mem2', 'the other Team Lead previews their own member');
select test.login('sc_mem');
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 6, current_date)$$, 'not a member', 'FORBIDDEN');
select test.login('tm_a');
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 6, current_date)$$, 'not another department''s member', 'FORBIDDEN');
select test.must_fail($$select ai_studio_scorecard_policies()$$, 'nor its policy', 'FORBIDDEN');
select test.login('sa');
select test.check(test.scnames() = 'SC Mem,SC Mem2', 'the Managing Director previews every member');
select test.check(test.scnames(test.id('sc_lead2')) = 'SC Mem2', 'or one Team Lead''s members');
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 6, current_date, test.id('sc_mem'))$$, 'a member is not a team', 'NOT_FOUND');
select test.must_fail($$select ai_studio_scorecard_preview(current_date, current_date - 1)$$, 'the period starts before it ends', 'start on or before');
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 100, current_date)$$, 'at most 93 days', '93 days');
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 1, current_date + 1)$$, 'not in the future', 'future');
select test.must_fail($$select ai_studio_scorecard_preview(current_date - 6, current_date, null, 99)$$, 'an unknown policy version', 'NOT_FOUND');

\echo '   the current score is unchanged'
reset role;
select test.check((select count(*) = 0 from pg_proc where proname = 'perf2_member_ai' and prosrc like '%scorecard%'), 'the current automatic score does not read the policy');
select test.check(not has_table_privilege('authenticated', 'public.ai_studio_scorecard_policies', 'select')
                  and not has_table_privilege('anon', 'public.ai_studio_scorecard_policies', 'select'), 'the table is read through the functions only');
select test.check(not has_function_privilege('anon', 'public.ai_studio_scorecard_preview(date, date, uuid, integer)', 'execute')
                  and has_function_privilege('authenticated', 'public.ai_studio_scorecard_preview(date, date, uuid, integer)', 'execute')
                  and not has_function_privilege('authenticated', 'private.ai_studio_scorecard_member(uuid, date, date, integer)', 'execute'),
                  'for signed-in people (the function decides); the helper is not callable');

\echo '   cleanup'
reset role;
select set_config('request.jwt.claims', '', false);
select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_task_reviews where task_id in (select id from ai_studio_tasks where title like 'SC %');
delete from ai_studio_tasks where title like 'SC %';
delete from ai_studio_projects where name like 'SC %';
delete from auth.users where email like 'sc.%@example.com';
delete from test.users where name like 'sc\_%';
select set_config('ai_studio.task_cancel', '', false);
\echo '=== AI STUDIO PHASE 8B SCORECARD DRAFT TESTS PASSED ==='

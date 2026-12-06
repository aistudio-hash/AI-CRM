-- =============================================================================
-- AI Studio developer management, Phase 10b (migration 20270414002900): the knowledge base and learnings (plan §26).
--  - the seeded links to the repository's documents; a link is a web address or a repository path, never both, never neither;
--  - anyone in AI Studio adds; the author changes or archives their own, a Team Lead or the Managing Director any; nothing is deleted;
--  - an entry with a project only for the people who see that project; search and category filters; pages;
--  - a learning: required fields, on a task one is on (it takes the task's project), the same request key once, a stale version refused;
--  - another department is refused.
-- Own people, project and entries; removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 10b: knowledge base and learnings'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270414002900_ai_studio_knowledge.sql
\i supabase/migrations/20270414002900_ai_studio_knowledge.sql

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_learnings where title like 'KB %';
delete from ai_studio_kb_links where title like 'KB %';
delete from ai_studio_tasks where title like 'KB %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'KB %');
delete from ai_studio_projects where name like 'KB %';
delete from auth.users where email like 'kb.%@example.com';
delete from test.users where name like 'kb\_%';
select set_config('ai_studio.task_cancel', '', false);

create or replace function test.kbmk(p_name text, p_role text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'kb.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'KB ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team('ai-studio', 'AI Studio Team'))) $$;
select test.kbmk('kb_lead', 'TEAM_HEAD'), test.kbmk('kb_mem', 'TEAM_MEMBER'), test.kbmk('kb_two', 'TEAM_MEMBER'), test.kbmk('kb_out', 'TEAM_MEMBER');
update profiles set manager_id = test.id('kb_lead') where id in (test.id('kb_mem'), test.id('kb_two'), test.id('kb_out'));
insert into ai_studio_projects (name, code) values ('KB Project', 'KBP');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'KB Project' and u.name in ('kb_lead', 'kb_mem', 'kb_two');
create or replace function test.kbproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'KB Project' $$;
create or replace function test.kbtask(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_tasks where title = p_title $$;
create or replace function test.kblink(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_kb_links where title = p_title $$;
create or replace function test.kbrow(p_title text) returns jsonb language sql security definer as $$
  select to_jsonb(l) from public.ai_studio_learnings l where l.title = p_title $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
set role authenticated;
select test.login('kb_lead');
select ai_studio_task_create(jsonb_build_object('projectId', test.kbproj(), 'assigneeId', test.id('kb_mem'), 'title', 'KB Fix the login', 'taskType', 'BUG_FIX'));

\echo '   the seeded links'
select test.login('kb_out');
select test.check((ai_studio_kb_list(null, 'AGENT_INSTRUCTIONS') -> 'items') @> '[{"repoPath": "AGENTS.md", "seeded": true, "canChange": false}]',
                  'AGENTS.md is in the knowledge base, as a repository path');
select test.check((ai_studio_kb_list('database') -> 'items') @> '[{"repoPath": "docs/engineering/DATABASE_GUIDE.md"}]', 'searched by its words');
select test.check((ai_studio_kb_list(null, null, null, 0, 5) ->> 'total')::int >= 21 and jsonb_array_length(ai_studio_kb_list(null, null, null, 0, 5) -> 'items') = 5
                  and (ai_studio_kb_list(null, null, null, 0, 5) ->> 'nextOffset')::int = 5, 'read a page at a time');
select test.must_fail('select ai_studio_kb_list(null, ''POEMS'')', 'one of the categories', 'categories');
select test.check((ai_studio_kb_list(p_id => ((ai_studio_kb_list('database') -> 'items' -> 0 ->> 'id')::uuid)) ->> 'total')::int = 1, 'one link by its id');

\echo '   links: added, changed, archived'
select test.login('kb_mem');
select ai_studio_kb_save(null, jsonb_build_object('title', 'KB Staging login page', 'category', 'RUNBOOKS', 'url', 'https://test.example.com/login',
                                                  'description', 'Where the testers log in', 'projectId', test.kbproj()));
select ai_studio_kb_save(null, '{"title": "KB Lead runbook", "category": "RUNBOOKS", "repoPath": "docs/engineering/INFRASTRUCTURE_GUIDE.md"}');
select test.check((ai_studio_kb_list('KB Staging') -> 'items') @> '[{"project": "KB Project", "canChange": true, "createdBy": "KB Mem"}]', 'a member adds a link to their project');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB both", "category": "GUIDES", "url": "https://a.example", "repoPath": "a.md"}'')',
                      'a web address or a path, not both', 'either a web address or a path');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB none", "category": "GUIDES"}'')', 'and not neither', 'either a web address or a path');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB js", "category": "GUIDES", "url": "javascript:alert(1)"}'')', 'only http(s)', 'http');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB up", "category": "GUIDES", "repoPath": "../secrets.env"}'')', 'no path out of the repository', 'top of the repository');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB abs", "category": "GUIDES", "repoPath": "/etc/passwd"}'')', 'no absolute path', 'top of the repository');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB", "category": "GUIDES", "repoPath": "a.md"}'')', 'a title', 'title');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB extra", "category": "GUIDES", "repoPath": "a.md", "body": "a copy"}'')', 'no other field', 'does not know');
select test.must_fail(format('select ai_studio_kb_save(null, %L)', jsonb_build_object('title', 'KB long', 'category', 'GUIDES', 'repoPath', 'a.md', 'description', repeat('d', 1001))),
                      'a description of at most 1000 characters', 'too long');

select test.login('kb_out');
select test.check(not ((ai_studio_kb_list('KB ') -> 'items') @> '[{"title": "KB Staging login page"}]')
                  and (ai_studio_kb_list('KB ') -> 'items') @> '[{"title": "KB Lead runbook", "canChange": false}]',
                  'a project''s link only for the people who see the project; one without a project for everyone');
select test.must_fail(format('select ai_studio_kb_save(null, %L)', jsonb_build_object('title', 'KB not mine', 'category', 'GUIDES', 'repoPath', 'a.md', 'projectId', test.kbproj())),
                      'not on a project one does not see', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_kb_save(%L, %L)', test.kblink('KB Lead runbook'), '{"title": "KB Taken over", "category": "GUIDES", "repoPath": "a.md"}'),
                      'another member does not change someone''s link', 'FORBIDDEN');
select test.must_fail(format('select ai_studio_kb_archive(%L)', test.kblink('KB Staging login page')), 'nor archives a link of a project they do not see', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_kb_save(%L, %L)', (select x ->> 'id' from jsonb_array_elements(ai_studio_kb_list(null, 'AGENT_INSTRUCTIONS') -> 'items') x where x ->> 'repoPath' = 'AGENTS.md'),
                      '{"title": "KB Taken over", "category": "GUIDES", "repoPath": "a.md"}'), 'a member does not change a seeded link (it has no author)', 'FORBIDDEN');
select test.must_fail(format('select ai_studio_kb_archive(%L)', (select x ->> 'id' from jsonb_array_elements(ai_studio_kb_list(null, 'AGENT_INSTRUCTIONS') -> 'items') x where x ->> 'repoPath' = 'AGENTS.md')),
                      'nor archives it', 'FORBIDDEN');
select test.login('kb_mem');
select ai_studio_kb_save(test.kblink('KB Lead runbook'), '{"title": "KB Lead runbook", "category": "RUNBOOKS", "repoPath": "docs/engineering/INFRASTRUCTURE_GUIDE.md", "description": "Outages"}');
select test.check((ai_studio_kb_list('KB Lead') -> 'items' -> 0 ->> 'description') = 'Outages', 'the author changes their link');
select test.login('kb_lead');
select ai_studio_kb_archive(test.kblink('KB Lead runbook'));
select test.check(not ((ai_studio_kb_list('KB ') -> 'items') @> '[{"title": "KB Lead runbook"}]'), 'a Team Lead archives any link: no longer listed');
reset role;
select test.check(exists (select 1 from ai_studio_kb_links where title = 'KB Lead runbook' and archived_at is not null and archived_by = test.id('kb_lead')),
                  'archived, not deleted');
set role authenticated;
select test.login('kb_lead');
select test.must_fail(format('select ai_studio_kb_save(%L, %L)', test.kblink('KB Lead runbook'), '{"title": "KB again", "category": "GUIDES", "repoPath": "a.md"}'),
                      'an archived link does not change', 'NOT_FOUND');

\echo '   learnings'
select test.login('kb_mem');
select test.check(not (ai_studio_learning_save(null, jsonb_build_object('title', 'KB Login loop on Safari', 'taskId', test.kbtask('KB Fix the login'),
          'problem', 'Safari kept the old session cookie and looped.', 'rootCause', 'The cookie had no SameSite.', 'solution', 'Set SameSite=Lax on the session cookie.',
          'lessons', 'Test the login on Safari.', 'tests', '  '), 'kb-req-0001') ->> 'duplicate')::boolean, 'a member writes a learning on their task');
select test.check(test.kbrow('KB Login loop on Safari') ->> 'project_id' = test.kbproj()::text and test.kbrow('KB Login loop on Safari') ->> 'tests' is null,
                  'it takes the task''s project; an empty field is left empty');
select test.check((ai_studio_learning_save(null, '{"title": "KB anything", "problem": "anything here", "solution": "anything here"}', 'kb-req-0001') ->> 'duplicate')::boolean
                  and (ai_studio_learnings_list('KB ') ->> 'total')::int = 1, 'the same request key: written once');
select test.check((ai_studio_learnings_list(null, null, test.kbtask('KB Fix the login')) -> 'items') @> '[{"title": "KB Login loop on Safari", "taskKey": "KBP-0001"}]',
                  'listed for its task');
select test.check((ai_studio_learnings_list('samesite') ->> 'total')::int = 1, 'searched by its words');
select test.check(ai_studio_learning_get((test.kbrow('KB Login loop on Safari') ->> 'id')::uuid) ->> 'rootCause' = 'The cookie had no SameSite.'
                  and not (ai_studio_learning_get((test.kbrow('KB Login loop on Safari') ->> 'id')::uuid) ? 'tests'), 'read in full');
select test.must_fail('select ai_studio_learning_save(null, ''{"title": "KB short", "problem": "short", "solution": "A real solution here."}'')', 'a problem', 'problem');
select test.must_fail('select ai_studio_learning_save(null, ''{"title": "KB no solution", "problem": "A real problem here."}'')', 'a solution', 'solution');
select test.must_fail('select ai_studio_learning_save(null, ''{"title": "KB x", "problem": "A real problem here.", "solution": "A real solution here.", "reasoning": "x"}'')',
                      'no other field', 'does not know');
select ai_studio_learning_save(null, '{"title": "KB Everyone learning", "problem": "Builds were slow for all.", "solution": "Cache the dependencies."}');

select test.login('kb_out');
select test.check((ai_studio_learnings_list('KB ') -> 'items') @> '[{"title": "KB Everyone learning"}]'
                  and not ((ai_studio_learnings_list('KB ') -> 'items') @> '[{"title": "KB Login loop on Safari"}]'), 'a project''s learning only for the people who see it');
select test.must_fail(format('select ai_studio_learning_get(%L)', test.kbrow('KB Login loop on Safari') ->> 'id'), 'not read by id either', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_learning_save(null, %L)', jsonb_build_object('title', 'KB Not my task', 'taskId', test.kbtask('KB Fix the login'),
                      'problem', 'A real problem here.', 'solution', 'A real solution here.')), 'not on a task one is not on', 'NOT_FOUND');
select test.must_fail(format('select ai_studio_learning_save(%L, %L)', test.kbrow('KB Everyone learning') ->> 'id',
                      '{"title": "KB Everyone learning", "problem": "Builds were slow for all.", "solution": "Taken over."}'), 'another member does not change it', 'FORBIDDEN');

select test.login('kb_mem');
select ai_studio_learning_save((test.kbrow('KB Everyone learning') ->> 'id')::uuid,
                               '{"title": "KB Everyone learning", "problem": "Builds were slow for all.", "solution": "Cache the dependencies and the build.", "version": 1}');
select test.check(test.kbrow('KB Everyone learning') ->> 'version' = '2', 'the author changes it (version 2)');
select test.must_fail(format('select ai_studio_learning_save(%L, %L)', test.kbrow('KB Everyone learning') ->> 'id',
                      '{"title": "KB Everyone learning", "problem": "Builds were slow for all.", "solution": "An old screen.", "version": 1}'), 'a stale version', 'CONFLICT');
select test.login('kb_lead');
select ai_studio_learning_archive((test.kbrow('KB Everyone learning') ->> 'id')::uuid);
select test.check(not ((ai_studio_learnings_list('KB ') -> 'items') @> '[{"title": "KB Everyone learning"}]') and test.kbrow('KB Everyone learning') ->> 'archived_at' is not null,
                  'a Team Lead archives it: kept, no longer listed');
select test.login('sa');
select test.check((ai_studio_learnings_list('KB ') -> 'items') @> '[{"title": "KB Login loop on Safari", "canChange": true}]', 'the Managing Director reads and may change every learning');

\echo '   another department'
select test.login('tm_a');
select test.must_fail('select ai_studio_kb_list()', 'no link list', 'FORBIDDEN');
select test.must_fail('select ai_studio_learnings_list()', 'no learning list', 'FORBIDDEN');
select test.must_fail('select ai_studio_kb_save(null, ''{"title": "KB other", "category": "GUIDES", "repoPath": "a.md"}'')', 'no link added', 'FORBIDDEN');

reset role;
select set_config('request.jwt.claims', '', false);
select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_learnings where title like 'KB %';
delete from ai_studio_kb_links where title like 'KB %';
delete from notifications where entity_id in (select id from ai_studio_tasks where title like 'KB %');
delete from ai_studio_tasks where title like 'KB %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'KB %');
delete from ai_studio_projects where name like 'KB %';
delete from auth.users where email like 'kb.%@example.com';
delete from test.users where name like 'kb\_%';
select set_config('ai_studio.task_cancel', '', false);
drop function test.kbmk(text, text);
drop function test.kbproj();
drop function test.kbtask(text);
drop function test.kblink(text);
drop function test.kbrow(text);

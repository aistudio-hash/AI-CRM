-- =============================================================================
-- AI Studio developer management, Phase 10c (migration 20270415003000): the knowledge base in the CRM's global search (plan §26).
--  - an AI Studio person finds the knowledge base's documents (title, description, path) and learnings (title, problem, solution, task key);
--  - every word must match; a "%" or "_" in a word is taken literally;
--  - an entry of a project only for the people who see that project; nothing archived;
--  - another department gets no knowledge base group at all (and no error); the other groups are as before;
--  - results carry a kind and an id, never an address.
-- Own people, project and entries (another department is the fixtures' Sales member); removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- AI Studio Phase 10c: the knowledge base in global search'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270415003000_ai_studio_knowledge_search.sql
\i supabase/migrations/20270415003000_ai_studio_knowledge_search.sql

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_learnings where title like 'KS %';
delete from ai_studio_kb_links where title like 'KS %';
delete from ai_studio_tasks where title like 'KS %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'KS %');
delete from ai_studio_projects where name like 'KS %';
delete from auth.users where email like 'ks.%@example.com';
delete from test.users where name like 'ks\_%';
select set_config('ai_studio.task_cancel', '', false);

create or replace function test.ksmk(p_name text, p_role text, p_team text, p_team_name text) returns uuid language sql as $$
  select test.create_auth_user(p_name, 'ks.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'KS ' || initcap(substr(p_name, 4))),
    jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role, 'provisioned_team_id', test.team(p_team, p_team_name))) $$;
select test.ksmk('ks_lead', 'TEAM_HEAD', 'ai-studio', 'AI Studio Team'), test.ksmk('ks_mem', 'TEAM_MEMBER', 'ai-studio', 'AI Studio Team'),
       test.ksmk('ks_out', 'TEAM_MEMBER', 'ai-studio', 'AI Studio Team');
update profiles set manager_id = test.id('ks_lead') where id in (test.id('ks_mem'), test.id('ks_out'));
insert into ai_studio_projects (name, code) values ('KS Project', 'KSP');
insert into ai_studio_project_members (project_id, profile_id)
select p.id, u.id from ai_studio_projects p, test.users u where p.name = 'KS Project' and u.name in ('ks_lead', 'ks_mem');
create or replace function test.ksproj() returns uuid language sql security definer as $$ select id from public.ai_studio_projects where name = 'KS Project' $$;
create or replace function test.kslink(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_kb_links where title = p_title $$;
create or replace function test.kslearning(p_title text) returns uuid language sql security definer as $$ select id from public.ai_studio_learnings where title = p_title $$;
-- the items of one group of a search, and the types of every group
create or replace function test.ksgroup(p_q text, p_type text) returns jsonb language sql as $$
  select coalesce((select g -> 'items' from jsonb_array_elements(public.global_search(p_q, 5) -> 'groups') g where g ->> 'type' = p_type), '[]'::jsonb) $$;
create or replace function test.kstypes(p_q text) returns text[] language sql as $$
  select coalesce(array_agg(g ->> 'type'), '{}') from jsonb_array_elements(public.global_search(p_q, 5) -> 'groups') g $$;
grant execute on all functions in schema test to anon, authenticated, service_role;
set role authenticated;

select test.login('ks_lead');
select ai_studio_task_create(jsonb_build_object('projectId', test.ksproj(), 'assigneeId', test.id('ks_mem'), 'title', 'KS Quokka checkout', 'taskType', 'BUG_FIX'));
select ai_studio_kb_save(null, jsonb_build_object('title', 'KS Quokka staging runbook', 'category', 'RUNBOOKS', 'url', 'https://test.example.com/quokka',
                                                  'description', 'How the zebrafinch build is checked'));
select ai_studio_kb_save(null, jsonb_build_object('title', 'KS Quokka project guide', 'category', 'GUIDES', 'repoPath', 'docs/quokka/PROJECT.md',
                                                  'projectId', test.ksproj()));
select ai_studio_kb_save(null, jsonb_build_object('title', 'KS Quokka old notes', 'category', 'GUIDES', 'repoPath', 'docs/quokka/OLD.md'));
select ai_studio_kb_archive(test.kslink('KS Quokka old notes'));
select ai_studio_kb_save(null, jsonb_build_object('title', 'KS Literal 100%_done', 'category', 'GUIDES', 'repoPath', 'docs/quokka/PERCENT.md'));
select ai_studio_learning_save(null, jsonb_build_object('title', 'KS Quokka cookie loop', 'projectId', test.ksproj(),
  'problem', 'The pangolinpay session cookie was lost.', 'solution', 'Set SameSite=Lax on the cookie.'), null);
select ai_studio_learning_save(null, jsonb_build_object('title', 'KS Quokka general lesson',
  'problem', 'Retries made duplicate rows.', 'solution', 'Use a request key on every write.'), null);
select ai_studio_learning_save(null, jsonb_build_object('title', 'KS Quokka archived lesson',
  'problem', 'An old problem of the quokka.', 'solution', 'An old solution of the quokka.'), null);
select ai_studio_learning_archive(test.kslearning('KS Quokka archived lesson'));

\echo '   a member of the project finds documents and learnings'
select test.login('ks_mem');
select test.check(test.ksgroup('quokka', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka staging runbook')),
                                                                                   jsonb_build_object('id', test.kslink('KS Quokka project guide'))),
                  'documents by their title, the project''s too');
select test.check(test.ksgroup('quokka', 'ai_studio_learning') @> jsonb_build_array(jsonb_build_object('id', test.kslearning('KS Quokka cookie loop')),
                                                                                        jsonb_build_object('id', test.kslearning('KS Quokka general lesson'))),
                  'learnings by their title, the project''s too');
select test.check(test.ksgroup('zebrafinch', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka staging runbook'))),
                  'a document by its description');
select test.check(test.ksgroup('docs/quokka/project', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka project guide'))),
                  'a document by its path');
select test.check(test.ksgroup('pangolinpay', 'ai_studio_learning') @> jsonb_build_array(jsonb_build_object('id', test.kslearning('KS Quokka cookie loop'))),
                  'a learning by its problem');
select test.check(jsonb_array_length(test.ksgroup('quokka pangolinpay', 'ai_studio_learning')) = 1
                  and jsonb_array_length(test.ksgroup('quokka nosuchword', 'ai_studio_learning')) = 0, 'every word must match');
select test.check(not test.ksgroup('quokka', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka old notes')))
                  and not test.ksgroup('quokka', 'ai_studio_learning') @> jsonb_build_array(jsonb_build_object('id', test.kslearning('KS Quokka archived lesson'))),
                  'nothing archived');
select test.check(jsonb_array_length(test.ksgroup('100%_d', 'ai_studio_doc')) = 1 and jsonb_array_length(test.ksgroup('10__', 'ai_studio_doc')) = 0,
                  'a % or _ in the search is taken literally');
select test.check((select bool_and(i ? 'id' and i ? 'title' and not i ? 'url' and not i ? 'repoPath' and i ->> 'type' = 'ai_studio_doc')
                     from jsonb_array_elements(test.ksgroup('quokka', 'ai_studio_doc')) i), 'a document result is a kind and an id, never its address');
select test.check((test.ksgroup('quokka', 'ai_studio_learning') -> 0 ->> 'subtitle') like 'Learning%', 'a learning says it is one');
select test.check(test.kstypes('quokka') @> array['ai_studio_task', 'ai_studio_doc', 'ai_studio_learning']
                  and array_position(test.kstypes('quokka'), 'ai_studio_task') < array_position(test.kstypes('quokka'), 'ai_studio_doc'),
                  'the knowledge base comes after the other AI Studio groups');
select test.check((select (g ->> 'hasMore')::boolean and jsonb_array_length(g -> 'items') = 1
                     from jsonb_array_elements(public.global_search('quokka', 1) -> 'groups') g where g ->> 'type' = 'ai_studio_doc'), 'the limit and "more"');

\echo '   someone outside the project'
select test.login('ks_out');
select test.check(test.ksgroup('quokka', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka staging runbook')))
                  and not test.ksgroup('quokka', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka project guide'))),
                  'the general document, not the project''s');
select test.check(test.ksgroup('quokka', 'ai_studio_learning') @> jsonb_build_array(jsonb_build_object('id', test.kslearning('KS Quokka general lesson')))
                  and not test.ksgroup('quokka', 'ai_studio_learning') @> jsonb_build_array(jsonb_build_object('id', test.kslearning('KS Quokka cookie loop'))),
                  'the general learning, not the project''s');

\echo '   another department'
select test.login('tm_a');   -- Sales
select test.check(not (test.kstypes('quokka') && array['ai_studio_doc', 'ai_studio_learning']), 'no knowledge base group');
select test.check(public.global_search('quokka', 5) ? 'groups', 'and the search still answers');
select test.check(private.search_ai_studio_knowledge('quokka', array['quokka'], 5) = '{"docs": [], "learnings": []}'::jsonb, 'the helper gives nothing');

\echo '   the Managing Director'
select test.login('sa');
select test.check(test.ksgroup('quokka', 'ai_studio_doc') @> jsonb_build_array(jsonb_build_object('id', test.kslink('KS Quokka project guide'))),
                  'every project''s documents');

\echo '   not signed in'
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(private.search_ai_studio_knowledge('quokka', array['quokka'], 5) = '{"docs": [], "learnings": []}'::jsonb, 'nothing without a person');

select set_config('ai_studio.task_cancel', 'on', false);
delete from ai_studio_learnings where title like 'KS %';
delete from ai_studio_kb_links where title like 'KS %';
delete from ai_studio_tasks where title like 'KS %';
delete from ai_studio_project_members where project_id in (select id from ai_studio_projects where name like 'KS %');
delete from ai_studio_projects where name like 'KS %';
delete from auth.users where email like 'ks.%@example.com';
delete from test.users where name like 'ks\_%';
select set_config('ai_studio.task_cancel', '', false);
drop function test.ksmk(text, text, text, text);
drop function test.ksproj();
drop function test.kslink(text);
drop function test.kslearning(text);
drop function test.ksgroup(text, text);
drop function test.kstypes(text);
\echo '   AI Studio Phase 10c: knowledge base search checks passed'

-- Times of AI Studio's screens' database functions at the scale of scripts/perf/seed-ai-studio.sql (plan §27), as a Team Member, a Team Lead
-- and the Managing Director (the Super Admin of the test schema), each signed in as the API signs them in (role authenticated, their claims).
-- Each call runs once to warm the cache, then three times; the best of the three is reported, with the size of the answer.
-- Scratch database only. Usage: psql -d <scratch db> -f scripts/perf/measure-ai-studio.sql
\set ON_ERROR_STOP 1
\set QUIET 1
reset role;
select set_config('request.jwt.claims', '', false);
create or replace function test.ld_time(p_sql text) returns table (ms numeric, bytes integer) language plpgsql as $$
declare v_t timestamptz; v_best numeric := null; v_out jsonb;
begin
  execute p_sql into v_out;                       -- warm
  for i in 1..3 loop
    v_t := clock_timestamp();
    execute p_sql into v_out;
    v_best := least(coalesce(v_best, 1e9), extract(epoch from clock_timestamp() - v_t) * 1000);
  end loop;
  return query select round(v_best, 1), length(v_out::text);
end $$;
-- a project of the signed-in person (the first, by name), and an open task of it
create or replace function test.ldproj() returns uuid language sql security definer as $$
  select p.id from public.ai_studio_projects p where p.name like 'Load %'
   order by exists (select 1 from public.ai_studio_project_members m where m.project_id = p.id and m.profile_id = auth.uid()) desc, p.name limit 1 $$;
create or replace function test.ldtask() returns uuid language sql security definer as $$
  select t.id from public.ai_studio_tasks t where t.project_id = test.ldproj() and t.task_number = 2490 $$;
grant execute on all functions in schema test to authenticated;
create temporary table ld_result (who text, what text, ms numeric, bytes integer);
grant all on ld_result to authenticated;

set role authenticated;
-- the screens, and the call each makes (the same arguments as the API sends)
create temporary view ld_calls as
select * from (values
  ('Home', 'select to_jsonb(public.ai_studio_home())', 'ML'),
  ('Deadlines', 'select to_jsonb(public.ai_studio_deadlines())', 'ML'),
  ('My Tasks (page 1)', 'select to_jsonb(public.ai_studio_tasks_page(''mine'', null, null, null, 1, 25, null))', 'ML'),
  ('Team tasks (page 1)', 'select to_jsonb(public.ai_studio_tasks_page(''team'', null, null, null, 1, 25, null))', 'LD'),
  ('Projects', 'select to_jsonb(public.ai_studio_projects_list())', 'MLD'),
  ('Board of a project', 'select to_jsonb(public.ai_studio_board(test.ldproj(), ''{}''::jsonb))', 'MLD'),
  ('Task window', 'select to_jsonb(public.ai_studio_task_get(test.ldtask()))', 'LD'),
  ('Overview', 'select to_jsonb(public.ai_studio_overview())', 'LD'),
  ('People', 'select to_jsonb(public.ai_studio_people())', 'LD'),
  ('Command Centre', 'select to_jsonb(public.ai_studio_command_centre())', 'D'),
  ('Project view', 'select to_jsonb(public.ai_studio_project_view(test.ldproj()))', 'D'),
  ('Work summary, a project, 30 days', 'select to_jsonb(public.ai_studio_work_summary_period(''PROJECT'', test.ldproj(), current_date - 30, current_date))', 'LD'),
  ('Knowledge base (first page)', 'select to_jsonb(public.ai_studio_kb_list(null, null, null, 0, 30, null))', 'MLD'),
  ('Knowledge base, a search', 'select to_jsonb(public.ai_studio_kb_list(''deploy'', null, null, 0, 30, null))', 'MLD'),
  ('Learnings (first page)', 'select to_jsonb(public.ai_studio_learnings_list(null, null, null, 0, 20))', 'MLD'),
  ('Global search "invoice"', 'select to_jsonb(public.global_search(''invoice'', 5))', 'MLD'),
  ('Global search "load guide deploy"', 'select to_jsonb(public.global_search(''load guide deploy'', 5))', 'MLD')
) v(what, sql, roles);

select test.login('ld_mem01');
insert into ld_result select 'Team Member', c.what, r.ms, r.bytes from ld_calls c, lateral test.ld_time(c.sql) r where c.roles like '%M%';
select test.login('ld_lead1');
insert into ld_result select 'Team Lead', c.what, r.ms, r.bytes from ld_calls c, lateral test.ld_time(c.sql) r where c.roles like '%L%';
select test.login('sa');
insert into ld_result select 'Managing Director', c.what, r.ms, r.bytes from ld_calls c, lateral test.ld_time(c.sql) r where c.roles like '%D%';
reset role;
\pset format aligned
\pset footer off
\o
select who, what, ms, bytes from ld_result order by case who when 'Team Member' then 1 when 'Team Lead' then 2 else 3 end, what;
drop function test.ld_time(text);
drop function test.ldproj();
drop function test.ldtask();

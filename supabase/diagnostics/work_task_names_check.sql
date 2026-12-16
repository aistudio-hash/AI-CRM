-- Task screens showing "Unknown" (migration 20270509000200). READ ONLY: run it in the Supabase SQL editor of the environment; it changes nothing.

-- 1. is the migration run? (both must be true; before it the screens name only the people `profiles` lists for the signed-in person)
select to_regprocedure('public.work_task_people()') is not null as public_function_exists,
       to_regprocedure('private.work_task_people(uuid[])') is not null as helper_exists;

-- 2. a task pointing at a profile that does not exist: must be 0 (both columns are NOT NULL foreign keys), so "Unknown" is never a broken record
select count(*) filter (where p1.id is null) as tasks_with_missing_assignee,
       count(*) filter (where p2.id is null) as tasks_with_missing_assigner
  from public.work_tasks t
  left join public.profiles p1 on p1.id = t.assignee_id
  left join public.profiles p2 on p2.id = t.assigned_by;

-- 3. where "Unknown" came from: tasks whose assignee now belongs to another department than the task (the person moved; the task stayed), by department
select d.name as task_department, count(*) as tasks, count(distinct t.assignee_id) as people
  from public.work_tasks t
  join public.profiles p on p.id = t.assignee_id
  join public.departments d on d.id = t.department_id
 where p.department_id is distinct from t.department_id
 group by d.name order by tasks desc;

-- 4. tasks an Operations Head gave to a Department Head of a department other than the Operations Head's own
select count(*) as operations_head_tasks_to_other_departments
  from public.work_tasks t
  join public.profiles oh on oh.id = t.assigned_by and oh.is_operations_head
  join public.profiles dh on dh.id = t.assignee_id and dh.role = 'DEPARTMENT_HEAD'
 where dh.department_id is distinct from oh.department_id;

-- 5. "403 Forbidden" from POST /rest/v1/rpc/work_task_people: the grants the call needs. PostgREST answers 403 for SQLSTATE 42501 (permission denied);
--    404 means the function is not there (migration not run); 401 means no valid sign-in. Every column here must be true.
select has_schema_privilege('authenticated', 'private', 'USAGE')                                          as authenticated_can_use_private_schema,
       has_function_privilege('authenticated', 'public.work_task_people()', 'EXECUTE')                    as authenticated_can_run_public_function,
       has_function_privilege('authenticated', 'private.work_task_people(uuid[])', 'EXECUTE')             as authenticated_can_run_helper,
       not has_function_privilege('anon', 'public.work_task_people()', 'EXECUTE')                         as anon_refused,
       has_table_privilege('authenticated', 'public.work_tasks', 'SELECT')                                as authenticated_can_read_work_tasks,
       -- the helper runs as its owner: the owner must be able to run the helpers it calls and read the tables
       has_function_privilege(p.proowner, 'private.can_view_profile(uuid, public.app_role, uuid, uuid)', 'EXECUTE')  as owner_can_run_can_view_profile,
       has_function_privilege(p.proowner, 'private.can_view_work_task(uuid)', 'EXECUTE')                  as owner_can_run_can_view_work_task,
       has_table_privilege(p.proowner, 'public.profiles', 'SELECT')                                       as owner_can_read_profiles,
       has_table_privilege(p.proowner, 'public.work_task_updates', 'SELECT')                              as owner_can_read_work_task_updates,
       pg_get_userbyid(p.proowner) as helper_owner, p.prosecdef as helper_is_security_definer, p.proconfig as helper_search_path
  from pg_proc p where p.oid = to_regprocedure('private.work_task_people(uuid[])');

-- 6. run the call exactly as PostgREST does (role authenticated + the person's sign-in) and show the real PostgreSQL error, if any. Nothing is written: the
--    role and the claims are local to this block. It tries one active Super Admin and one active Department Head and prints the SQLSTATE and message
--    (and a count, never names) as NOTICE lines: open the "Messages / Notices" part of the result.
do $$
declare r record; n int; v_state text; v_msg text; v_ctx text;
begin
  for r in (select * from (select distinct on (role) role, id from public.profiles where status = 'ACTIVE' and role in ('SUPER_ADMIN', 'DEPARTMENT_HEAD') order by role, id) x) loop
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated')::text, true);
      set local role authenticated;
      select count(*) into n from public.work_task_people();
      reset role;
      raise notice '% : OK, % people returned', r.role, n;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_ctx = pg_exception_context;
      reset role;
      raise notice '% : FAILED  SQLSTATE % - % [%]', r.role, v_state, v_msg, v_ctx;
    end;
  end loop;
end $$;

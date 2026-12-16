-- Task screens showing "Unknown" (migration 20270509000100). READ ONLY: run it in the Supabase SQL editor of the environment; it changes nothing.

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

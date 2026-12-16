-- Task screens: show the real name of everybody who appears on a task the signed-in person may read.
--
-- THE PROBLEM. The task screens fetch `profiles` with the signed-in person's row-level security and look each assignee / assigner / update author
-- up in that list. `work_tasks_select` and `private.can_view_profile` follow different scopes:
--   * a task is readable when it is assigned to or by the caller, is in the caller's chain, or belongs to the caller's department / function;
--   * a profile is readable only inside the caller's ACTIVE department (a Department Head or an Operations Head), or the caller's own team.
-- So an Operations Head reads the task they gave a Department Head of ANOTHER department, but not that head's profile; the Department Head reads
-- "Assigned by <Operations Head>" the same way; and an employee who changed team after a task was made stays on it. The name lookup found
-- nobody and the screens printed "Unknown". (The Daily Reports panel was right all along: public.employee_daily_reports reads the profile on the server.)
--
-- THE FIX. NEW functions only; no table, column, policy, trigger or existing function is created, changed or dropped, and nothing is deleted. Row-level
-- security on `profiles` is NOT widened: the screens still list "people" from `profiles` exactly as before (pickers, teams, counts). This adds a separate
-- name directory: the people on the tasks (and task updates) the caller can already read, with the same few columns the screens use (name, role, team,
-- department, status, job title). No e-mail, phone, address or document. Nobody is revealed who is not already named by a task the caller may open.
--
--   public.work_task_people()                  SECURITY INVOKER. Takes the caller's newest 1000 readable tasks (the very list the screens load; the table's
--                                              row-level security decides which) and asks the helper below for their people.
--   private.work_task_people(uuid[])           SECURITY DEFINER. Returns the assignees, assigners and update authors of those tasks who are either readable by
--                                              the caller already (private.can_view_profile) or sit on a task the caller may read (private.can_view_work_task),
--                                              so it is safe even if it were called with ids the caller made up.
--
-- The code works before this migration is run (the screens keep using `profiles` alone and ask again quietly), and the migration works with the old code.
-- Safe to run twice (create or replace + revoke / grant). Paste it as one script in the Supabase SQL editor.

create or replace function private.work_task_people(p_tasks uuid[])
returns table (id uuid, full_name text, role public.app_role, team_id uuid, department_id uuid, status public.account_status, "position" text)
language sql stable security definer set search_path = '' as $$
  -- every (person, task) pair of the asked tasks: who it is assigned to, who assigned it, who wrote an update on it
  with t as (
    select w.id, w.assignee_id, w.assigned_by from public.work_tasks w where w.id = any (coalesce(p_tasks, '{}'::uuid[]))
  ), pair as (
    select t.assignee_id as person_id, t.id as task_id from t
    union all select t.assigned_by, t.id from t
    union all select u.author_id, u.task_id from public.work_task_updates u where u.task_id in (select t.id from t) and u.author_id is not null
  )
  select p.id, p.full_name, p.role, p.team_id, p.department_id, p.status, p."position"
    from public.profiles p
   where p.id in (select pr.person_id from pair pr)
     -- a person the caller may already read anyway (the cheap check, once per person) ...
     and (private.can_view_profile(p.id, p.role, p.department_id, p.team_id)
          -- ... or one who is on a task the caller may read (checked per task only for the people the first rule did not cover, and it stops at the
          -- first such task: checking all 1000 tasks one by one took seconds for an Operations Head)
          or exists (select 1 from pair pr where pr.person_id = p.id and private.can_view_work_task(pr.task_id)))
$$;
revoke all on function private.work_task_people(uuid[]) from public, anon;
grant execute on function private.work_task_people(uuid[]) to authenticated;

create or replace function public.work_task_people()
returns table (id uuid, full_name text, role public.app_role, team_id uuid, department_id uuid, status public.account_status, "position" text)
language sql stable security invoker set search_path = '' as $$
  select * from private.work_task_people(array(
    select w.id from (select t.id from public.work_tasks t order by t.created_at desc limit 1000) w))
$$;
revoke all on function public.work_task_people() from public, anon;
grant execute on function public.work_task_people() to authenticated;

notify pgrst, 'reload schema';

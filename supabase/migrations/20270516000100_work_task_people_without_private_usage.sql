-- work_task_people: make the call work on a database where the signed-in role cannot use schema `private`.
--
-- THE PROBLEM. POST /rest/v1/rpc/work_task_people answered 403 `42501 permission denied for schema private` on the live database (read-only check
-- supabase/diagnostics/work_task_names_check.sql, section 5: authenticated_can_use_private_schema = false). public.work_task_people() (migration
-- 20270509000200) is SECURITY INVOKER and called private.work_task_people(uuid[]) directly, so PostgreSQL had to look the name up in schema `private` AS the
-- signed-in person, who has no USAGE on it there. (The repository grants that USAGE in 20261006000200, and the policies and SECURITY DEFINER functions never
-- needed it, so nothing else noticed the difference.) The screens kept working, because the call is a quiet extra one, but the names stayed "Unknown".
--
-- THE FIX. The caller never has to reach schema `private`: a SECURITY DEFINER function in `public` (it runs as its owner, who owns `private`) does that.
--   public.work_task_people_for(uuid[])  NEW, SECURITY DEFINER, search_path ''. A thin door to private.work_task_people(uuid[]), whose own checks decide
--                                         what comes back: a person is returned only if the caller may already read that profile, or the person is on a
--                                         task the caller may read. Made-up ids return nothing (tested). Same few columns, no e-mail or phone.
--   public.work_task_people()            REPLACED (same name, same result columns), still SECURITY INVOKER: it takes the caller's newest 1000 tasks that
--                                         row-level security lets them read and hands them to work_task_people_for. The front end is unchanged.
-- Nothing is granted on schema `private`, no policy or table changes, nothing is deleted. Works with the old code and with or without the grant.
-- Safe to run twice. Paste it as one script in the Supabase SQL editor. Run 20270509000200 first (it creates the private helper this calls).

create or replace function public.work_task_people_for(p_tasks uuid[])
returns table (id uuid, full_name text, role public.app_role, team_id uuid, department_id uuid, status public.account_status, "position" text)
language sql stable security definer set search_path = '' as $$
  select * from private.work_task_people(p_tasks)
$$;
revoke all on function public.work_task_people_for(uuid[]) from public, anon;
grant execute on function public.work_task_people_for(uuid[]) to authenticated;

create or replace function public.work_task_people()
returns table (id uuid, full_name text, role public.app_role, team_id uuid, department_id uuid, status public.account_status, "position" text)
language sql stable security invoker set search_path = '' as $$
  select * from public.work_task_people_for(array(
    select w.id from (select t.id from public.work_tasks t order by t.created_at desc limit 1000) w))
$$;
revoke all on function public.work_task_people() from public, anon;
grant execute on function public.work_task_people() to authenticated;

notify pgrst, 'reload schema';

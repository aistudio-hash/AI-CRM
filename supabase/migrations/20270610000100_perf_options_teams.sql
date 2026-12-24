-- HR > Employee Performance: the employee list (perf_options_all, 20270526000100) also names each person's team, so the team-wise PDF of the demo
-- meeting notes release (20270608000100, which added it to the older perf_options) is offered. Two added keys; who is listed does not change.
-- Run after 20270526000100_employee_performance_any_role.sql. Safe to run twice. The code works before it is run (no team-wise button).
do $$ begin
  if to_regprocedure('private.perf_people(uuid, uuid)') is null then
    raise exception 'Run 20270526000100_employee_performance_any_role.sql first, then this file again.';
  end if;
end $$;

create or replace function public.perf_options_all()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  return (
    with r as (select x.*, p.team_id from private.perf_people(null, null) x join public.profiles p on p.id = x.profile_id)
    select jsonb_build_object(
      'departments', coalesce((select jsonb_agg(jsonb_build_object('id', department_id, 'name', department_name) order by department_name)
                                 from (select distinct department_id, department_name from r where department_id is not null) g), '[]'::jsonb),
      'employees', coalesce((select jsonb_agg(jsonb_build_object('id', profile_id, 'name', full_name, 'departmentId', department_id,
                                                                 'departmentName', department_name, 'designation', designation, 'teamId', team_id, 'teamName', team_name) order by full_name) from r), '[]'::jsonb))
  );
end $$;
revoke all on function public.perf_options_all() from public, anon;
grant execute on function public.perf_options_all() to authenticated;

notify pgrst, 'reload schema';

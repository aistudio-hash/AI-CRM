-- =============================================================================
-- AI Studio: workload and capacity (Phase 4c of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §11.3)
--
--  * ai_studio_capacity(window): per person, the open work (by stage, overdue, blocked, on hold), the next deadlines, the remaining
--    estimated effort of the tasks due by the end of the window (estimate × (1 − progress), tasks without an estimate counted, never
--    guessed), and the capacity of the window: working days (private.office_working_day) from today, minus approved leave (a half day
--    counts half), × the hours of a working day.
--  * The load is judged only when at least 70% of the tasks due in the window carry an estimate: "over" when the estimated effort alone
--    is more than the capacity, "may be over" when it would be with the unestimated tasks counted at the average estimate; otherwise
--    "not enough estimates". Never task counts alone.
--  * Who sees whom (plan §18): a Team Member themselves; a Team Lead themselves and their team's members (the counts include every open
--    task of theirs, also tasks other Team Leads gave them; the deadlines listed are only tasks the Team Lead may open); the Managing
--    Director and the Department Head every active Team Lead and Team Member of AI Studio.
--  * ai_studio_workload_settings: the hours of a working day (default 7), changed by the Managing Director only, audited.
-- Read only apart from the setting: no change to any existing table or function. The code works before this migration runs (the function is
-- missing: the card is not shown) and the migration with the old code. Safe to run twice.
--
-- Rollback (only if nothing relies on it): drop function if exists public.ai_studio_capacity(jsonb), public.ai_studio_workload_settings_save(numeric),
--   private.ai_studio_capacity_person(uuid, date, date, numeric); drop table if exists public.ai_studio_workload_settings;
-- =============================================================================

create table if not exists public.ai_studio_workload_settings (
  id boolean primary key default true check (id),
  hours_per_day numeric(3,1) not null default 7 check (hours_per_day between 1 and 12),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.ai_studio_workload_settings enable row level security;
revoke all on public.ai_studio_workload_settings from public, anon, authenticated;
insert into public.ai_studio_workload_settings (id) values (true) on conflict (id) do nothing;

-- one person's work and capacity in the window [p_from, p_to] (the capacity counts from today: the days gone are gone)
create or replace function private.ai_studio_capacity_person(p_person uuid, p_from date, p_to date, p_hours numeric)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := private.ai_studio_today();
  v_start date := greatest(p_from, private.ai_studio_today());
  v_days integer := 0;
  v_leave numeric := 0;
  v_capacity numeric;
  v_due integer;
  v_estimated integer;
  v_effort numeric;
  v_avg numeric;
  v_high numeric;
  v_load text;
  d date;
begin
  if v_start <= p_to then
    for d in select g::date from generate_series(v_start, p_to, interval '1 day') g loop
      if private.office_working_day(d) then
        v_days := v_days + 1;
        v_leave := v_leave + coalesce((select max(case when l.leave_type = 'HALF_DAY' then 0.5 else 1 end) from public.leave_requests l
                                        where l.employee_id = p_person and l.status = 'APPROVED' and d between l.start_date and l.end_date), 0);
      end if;
    end loop;
  end if;
  v_capacity := round(greatest(v_days - v_leave, 0) * p_hours, 1);

  -- the open tasks due by the end of the window (overdue ones included): the effort the window must hold
  select count(*), count(*) filter (where t.estimate_hours is not null),
         coalesce(sum(t.estimate_hours * (100 - least(greatest(t.progress, 0), 100)) / 100.0) filter (where t.estimate_hours is not null), 0),
         avg(t.estimate_hours * (100 - least(greatest(t.progress, 0), 100)) / 100.0) filter (where t.estimate_hours is not null)
    into v_due, v_estimated, v_effort, v_avg
    from public.ai_studio_tasks t
   where t.assignee_id = p_person and t.status <> 'COMPLETED' and t.dev_stage is distinct from 'CANCELLED'
     and t.due_date is not null and t.due_date <= p_to;
  v_high := v_effort + (v_due - v_estimated) * coalesce(v_avg, 0);
  v_load := case when v_due = 0 then 'NONE'
                 when v_estimated * 10 < v_due * 7 then 'UNKNOWN'
                 when v_effort > v_capacity then 'OVER'
                 when v_high > v_capacity then 'MAYBE_OVER'
                 else 'OK' end;

  return (
    select jsonb_build_object(
      'open', count(*),
      'stages', coalesce((select jsonb_object_agg(s.dev_stage, s.n) from (
                  select coalesce(x.dev_stage, 'ASSIGNED') dev_stage, count(*) n from public.ai_studio_tasks x
                   where x.assignee_id = p_person and x.status <> 'COMPLETED' and x.dev_stage is distinct from 'CANCELLED' group by 1) s), '{}'::jsonb),
      'overdue', count(*) filter (where t.due_date < v_today),
      'onHold', count(*) filter (where t.status = 'ON_HOLD'),
      'blocked', count(*) filter (where exists (select 1 from public.ai_studio_task_blockers b where b.task_id = t.id and b.resolved_at is null)),
      'undated', count(*) filter (where t.due_date is null),
      'remainingHours', round(coalesce(sum(t.estimate_hours * (100 - least(greatest(t.progress, 0), 100)) / 100.0), 0), 1),
      'dueInWindow', v_due,
      'unestimated', v_due - v_estimated,
      'estimatedShare', case when v_due = 0 then null else round(100.0 * v_estimated / v_due) end,
      'effortHours', round(v_effort, 1),
      'effortHighHours', round(v_high, 1),
      'workingDays', v_days,
      'leaveDays', v_leave,
      'capacityHours', v_capacity,
      'load', v_load,
      -- the next deadlines the caller may open (the others are in the counts only)
      'nextDeadlines', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'taskKey', n.task_key, 'title', n.title, 'dueDate', n.due_date,
                                                                    'devStage', n.dev_stage, 'overdue', n.due_date < v_today) order by n.due_date, n.id)
                                   from (select y.* from public.ai_studio_tasks y
                                          where y.assignee_id = p_person and y.status <> 'COMPLETED' and y.dev_stage is distinct from 'CANCELLED'
                                            and y.due_date is not null and private.ai_studio_can_see_task(y)
                                          order by y.due_date, y.id limit 3) n), '[]'::jsonb))
      from public.ai_studio_tasks t
     where t.assignee_id = p_person and t.status <> 'COMPLETED' and t.dev_stage is distinct from 'CANCELLED'
  );
end $$;
revoke all on function private.ai_studio_capacity_person(uuid, date, date, numeric) from public, anon, authenticated;

create or replace function public.ai_studio_capacity(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_p jsonb := coalesce(p, '{}'::jsonb);
  v_today date := private.ai_studio_today();
  v_from date;
  v_to date;
  v_hours numeric;
begin
  if jsonb_typeof(v_p) <> 'object' then raise exception 'VALIDATION_ERROR: The window is malformed.' using errcode = 'P0001'; end if;
  begin
    v_from := coalesce(nullif(v_p->>'from', '')::date, v_today);
    v_to := coalesce(nullif(v_p->>'to', '')::date, v_from + 13);
  exception when others then
    raise exception 'VALIDATION_ERROR: Give the window as two dates (YYYY-MM-DD).' using errcode = 'P0001';
  end;
  if v_to < v_from then raise exception 'VALIDATION_ERROR: The window ends on or after its start.' using errcode = 'P0001'; end if;
  if v_to - v_from > 62 then raise exception 'VALIDATION_ERROR: The window is at most 9 weeks.' using errcode = 'P0001'; end if;
  select s.hours_per_day into v_hours from public.ai_studio_workload_settings s where s.id;
  v_hours := coalesce(v_hours, 7);

  return jsonb_build_object(
    'from', v_from, 'to', v_to, 'hoursPerDay', v_hours, 'canEditSettings', v_role = 'ADMIN',
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.full_name, 'role', q.role, 'self', q.id = v_me,
                                          'team', case when q.role = 'TEAM_MEMBER' then private.ai_studio_team_label(private.direct_lead_of(q.id)) end)
                       || private.ai_studio_capacity_person(q.id, v_from, v_to, v_hours)
                       order by q.id <> v_me, q.role = 'TEAM_MEMBER', q.full_name)
        from public.profiles q
       where q.status = 'ACTIVE'
         and (q.id = v_me
              or (v_role in ('ADMIN', 'HEAD') and q.department_id = private.ai_studio_department() and q.role in ('TEAM_HEAD', 'TEAM_MEMBER'))
              -- a Team Lead's members (private.direct_lead_of for AI Studio, written out: no function call per profile)
              or (v_role = 'LEAD' and q.role = 'TEAM_MEMBER' and q.department_id = private.ai_studio_department() and q.manager_id = v_me
                  and q.team_id is not null and q.team_id is not distinct from (select l.team_id from public.profiles l where l.id = v_me and l.role = 'TEAM_HEAD')))
         -- the Managing Director and the Department Head are not developers: listed only when they have open tasks of their own
         and (q.role in ('TEAM_HEAD', 'TEAM_MEMBER')
              or exists (select 1 from public.ai_studio_tasks t where t.assignee_id = q.id and t.status <> 'COMPLETED'))), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_capacity(jsonb) from public, anon;
grant execute on function public.ai_studio_capacity(jsonb) to authenticated;

create or replace function public.ai_studio_workload_settings_save(p_hours numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_before numeric;
begin
  perform private.ai_studio_require(array['ADMIN']);
  if p_hours is null or p_hours < 1 or p_hours > 12 or p_hours * 2 <> trunc(p_hours * 2) then
    raise exception 'VALIDATION_ERROR: A working day has 1 to 12 hours, in half hours.' using errcode = 'P0001';
  end if;
  insert into public.ai_studio_workload_settings (id) values (true) on conflict (id) do nothing;
  select hours_per_day into v_before from public.ai_studio_workload_settings where id for update;
  if v_before is distinct from p_hours then
    update public.ai_studio_workload_settings set hours_per_day = p_hours, updated_by = auth.uid(), updated_at = now() where id;
    perform private.write_audit('AI_STUDIO_WORKLOAD_SETTINGS_CHANGED', 'ai_studio_workload_settings', null, private.ai_studio_department(), null,
      jsonb_build_object('before', jsonb_build_object('hoursPerDay', v_before), 'after', jsonb_build_object('hoursPerDay', p_hours)));
  end if;
  return jsonb_build_object('hoursPerDay', p_hours);
end $$;
revoke all on function public.ai_studio_workload_settings_save(numeric) from public, anon;
grant execute on function public.ai_studio_workload_settings_save(numeric) to authenticated;

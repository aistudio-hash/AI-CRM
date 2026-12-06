-- =============================================================================
-- AI Studio developer management, Phase 1b: the Home page of a Team Member and a Team Lead
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §5.2, §5.3).
-- Run after 20270410000100_ai_studio_dev_audit_fixes.sql. Safe to run twice; no table, column or data is added, changed or deleted: one read-only
-- function. The app works before it is run (the Home page then shows the earlier Overview).
--
-- public.ai_studio_home(): one call, for the signed-in AI Studio Team Member or Team Lead only (their own work; a Team Lead also their team's
-- waiting work). The Managing Director / Department Head keep the department Overview (their Command Centre is a later phase).
--
--   nextUp      the one task to work on next, with the reason. The rule (fixed, explained on screen): not on hold and not completed; overdue first,
--               then due today, then priority (Urgent, High, Medium, Low), then in progress before not started, then the most advanced, then the
--               nearest deadline, then the oldest.
--   counts      dueToday, overdue, onHold, inProgress, notStarted, completedThisWeek (Monday to today, India time)
--   lists       up to five tasks each for overdue, dueToday, onHold (the cards open the full list)
--   dailyReport today's status (null = not started), how many were returned to the person, the last submitted date
--   tickets     the person's own open bug reports (Raise an Issue) and how many wait for their answer (Pending Information)
--   team        (Team Lead) their team's overdue and on-hold tasks, daily reports waiting for them, last week's weekly report status
--
-- Rollback: drop function if exists public.ai_studio_home();
-- =============================================================================

create or replace function public.ai_studio_home()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_dept uuid := private.ai_studio_department();
  v_today date := private.ai_studio_today();
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_next public.ai_studio_tasks;
  v_team uuid[];
  v_out jsonb;
begin
  -- the next task, by the rule above (the person's own open tasks only; the assignee index serves it)
  select t.* into v_next
    from public.ai_studio_tasks t
   where t.assignee_id = v_me and t.status in ('ASSIGNED', 'IN_PROGRESS')
   order by (t.due_date is not null and t.due_date < v_today) desc,
            (t.due_date = v_today) desc nulls last,
            case t.priority when 'URGENT' then 0 when 'HIGH' then 1 when 'MEDIUM' then 2 else 3 end,
            (t.status = 'IN_PROGRESS') desc,
            t.progress desc,
            t.due_date nulls last,
            t.created_at
   limit 1;

  v_out := jsonb_build_object(
    'role', v_role,
    'today', v_today,
    'nextUp', case when v_next.id is null then null else private.ai_studio_task_row(v_next) || jsonb_build_object('reason',
      case
        when v_next.due_date < v_today then
          case when v_today - v_next.due_date = 1 then 'Overdue by 1 day' else format('Overdue by %s days', v_today - v_next.due_date) end
        when v_next.due_date = v_today then 'Due today'
        when v_next.priority in ('URGENT', 'HIGH') then initcap(v_next.priority) || ' priority'
        when v_next.status = 'IN_PROGRESS' then format('In progress, %s%% done', v_next.progress)
        when v_next.due_date is not null then 'Due on ' || to_char(v_next.due_date, 'FMDD Mon')
        else 'Next in your list' end) end,
    'counts', (select jsonb_build_object(
                 'dueToday', count(*) filter (where t.status <> 'COMPLETED' and t.due_date = v_today),
                 'overdue', count(*) filter (where t.status <> 'COMPLETED' and t.due_date < v_today),
                 'onHold', count(*) filter (where t.status = 'ON_HOLD'),
                 'inProgress', count(*) filter (where t.status = 'IN_PROGRESS'),
                 'notStarted', count(*) filter (where t.status = 'ASSIGNED'),
                 'completedThisWeek', count(*) filter (where t.status = 'COMPLETED' and (t.completed_at at time zone 'Asia/Kolkata')::date >= v_week))
                 from public.ai_studio_tasks t where t.assignee_id = v_me),
    'lists', jsonb_build_object(
      'overdue', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.due_date, x.created_at)
                             from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status <> 'COMPLETED' and t.due_date < v_today
                                    order by t.due_date, t.created_at limit 5) x), '[]'::jsonb),
      'dueToday', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.created_at)
                              from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status <> 'COMPLETED' and t.due_date = v_today
                                     order by t.created_at limit 5) x), '[]'::jsonb),
      'onHold', coalesce((select jsonb_agg(private.ai_studio_task_row(x) order by x.updated_at desc)
                            from (select t.* from public.ai_studio_tasks t where t.assignee_id = v_me and t.status = 'ON_HOLD'
                                   order by t.updated_at desc limit 5) x), '[]'::jsonb)),
    'dailyReport', jsonb_build_object(
      'todayStatus', (select r.status from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = v_today order by r.updated_at desc limit 1),
      'returned', (select count(*) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH')),
      'lastSubmittedDate', (select max(r.report_date) from public.ai_studio_daily_reports r where r.author_id = v_me and r.status <> 'DRAFT')),
    'tickets', (select jsonb_build_object('open', count(*) filter (where private.dev_bug_open(b.status)), 'needsMyAnswer', count(*) filter (where b.status = 'NEEDS_INFO'))
                  from public.dev_bugs b where b.reporter_id = v_me));

  if v_role = 'LEAD' then
    -- the Team Lead's own Team Members first (a few AI Studio profiles), then their tasks through the assignee index: no per-task function call
    select coalesce(array_agg(p.id), '{}') into v_team from public.profiles p
     where p.department_id = v_dept and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and private.direct_lead_of(p.id) = v_me;
    v_out := v_out || jsonb_build_object('team', jsonb_build_object(
      'members', cardinality(v_team),
      'overdue', (select count(*) from public.ai_studio_tasks t where t.assignee_id = any (v_team) and t.status <> 'COMPLETED' and t.due_date < v_today),
      'onHold', (select count(*) from public.ai_studio_tasks t where t.assignee_id = any (v_team) and t.status = 'ON_HOLD'),
      'reportsToReview', (select count(*) from public.ai_studio_daily_reports r where r.status = 'PENDING_TL_APPROVAL' and private.ai_studio_report_lead(r) = v_me),
      'lastWeekStart', v_week - 7,
      'lastWeekStatus', (select w.status from public.ai_studio_weekly_reports w where w.lead_id = v_me and w.week_start = v_week - 7)));
  end if;
  return v_out;
end $$;
revoke all on function public.ai_studio_home() from public, anon;
grant execute on function public.ai_studio_home() to authenticated;

notify pgrst, 'reload schema';

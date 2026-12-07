-- AI Studio developer management, Phase 7d: work summaries for a period (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §19;
-- D1: the daily and weekly reports and their approval chain are unchanged; D8: tickets as counts only).
--
-- A read-only summary of the work recorded in a period, for one person, a Team Lead's team, or a project, built in one query from what is
-- already recorded: the daily reports (how many were submitted, approved, returned, rejected, waiting), the task history (the work entries of
-- the kinds a daily report shows, Phase 7a, by kind; the tasks worked on; those of other people helped on, Phase 7b), the tasks completed,
-- and the ticket progress updates (Phase 7c; counts only, never a reference). Nothing is stored; nothing is scored. Approved weekly reports
-- keep their own frozen figures.
--
-- Who may read (the database decides; anything else is "not found", so nobody learns who exists):
--   a person:  the person; their Team Lead; the Department Head and the Managing Director (AI Studio's people only)
--   a team:    a Team Lead, their own team (themselves and the members they lead); the Department Head and the Managing Director, any team
--   a project: a Team Lead on the project or its lead; the Department Head and the Managing Director. A Team Member reads their own summary only.
-- The period: at most 93 days, not in the future (Indian dates).
--
-- Added: public.ai_studio_work_summary_period(p_scope, p_id, p_from, p_to). Safe to run twice (create or replace). No data is changed.
-- Rollback: drop function public.ai_studio_work_summary_period(text, uuid, date, date).

create or replace function public.ai_studio_work_summary_period(p_scope text, p_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_scope text := upper(btrim(coalesce(p_scope, '')));
  v_dept uuid := private.ai_studio_department();
  v_id uuid;
  v_project uuid;
  v_title text;
  v_people uuid[];
  v_start timestamptz;
  v_end timestamptz;
  v_rows jsonb;
begin
  if v_scope not in ('PERSON', 'TEAM', 'PROJECT') then
    raise exception 'VALIDATION_ERROR: Choose a person, a team or a project.' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null then raise exception 'VALIDATION_ERROR: Choose the period.' using errcode = 'P0001'; end if;
  if p_from > p_to then raise exception 'VALIDATION_ERROR: The period must start on or before its end.' using errcode = 'P0001'; end if;
  if p_to > private.ai_studio_today() then raise exception 'VALIDATION_ERROR: The period cannot end in the future.' using errcode = 'P0001'; end if;
  if p_to - p_from > 92 then raise exception 'VALIDATION_ERROR: A summary covers at most 93 days.' using errcode = 'P0001'; end if;
  v_start := p_from::timestamp at time zone 'Asia/Kolkata';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';

  if v_scope = 'PERSON' then
    v_id := coalesce(p_id, v_me);
    if not (v_id = v_me
            or (v_role in ('ADMIN', 'HEAD') and exists (select 1 from public.profiles p where p.id = v_id and p.department_id = v_dept))
            or (v_role = 'LEAD' and private.direct_lead_of(v_id) = v_me)) then
      raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
    end if;
    select p.full_name into v_title from public.profiles p where p.id = v_id;
    v_people := array[v_id];
  elsif v_scope = 'TEAM' then
    if v_role = 'MEMBER' then raise exception 'FORBIDDEN: A team''s summary is for its Team Lead, the Department Head and the Managing Director.' using errcode = '42501'; end if;
    v_id := coalesce(p_id, v_me);
    if (v_role = 'LEAD' and v_id <> v_me)
       or not exists (select 1 from public.profiles p where p.id = v_id and p.department_id = v_dept and p.role = 'TEAM_HEAD' and p.status in ('ACTIVE', 'SUSPENDED')) then
      raise exception 'NOT_FOUND: Team not found.' using errcode = 'P0001';
    end if;
    select p.full_name into v_title from public.profiles p where p.id = v_id;
    -- the Team Lead, then the members they lead (the people of AI Studio only: a bounded list)
    v_people := array[v_id] || array(select p.id from public.profiles p
                                      where p.department_id = v_dept and p.role = 'TEAM_MEMBER' and p.status in ('ACTIVE', 'SUSPENDED')
                                        and private.direct_lead_of(p.id) = v_id order by p.full_name);
  else
    if v_role = 'MEMBER' then raise exception 'FORBIDDEN: A project''s summary is for its Team Leads, the Department Head and the Managing Director.' using errcode = '42501'; end if;
    select pr.id, pr.name into v_project, v_title from public.ai_studio_projects pr where pr.id = p_id;
    if v_project is null
       or (v_role = 'LEAD' and not exists (select 1 from public.ai_studio_project_members m where m.project_id = v_project and m.profile_id = v_me)
                           and not exists (select 1 from public.ai_studio_projects pr where pr.id = v_project and pr.lead_id = v_me)) then
      raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001';
    end if;
    -- the people of the project, and anyone who recorded work on its tasks in the period
    v_people := array(select x.id from (
        select m.profile_id as id from public.ai_studio_project_members m where m.project_id = v_project
        union
        select u.author_id from public.ai_studio_task_updates u join public.ai_studio_tasks t on t.id = u.task_id
         where t.project_id = v_project and u.created_at >= v_start and u.created_at < v_end and u.author_id is not null
           and u.kind = any (private.ai_studio_report_entry_kinds())) x
      join public.profiles p on p.id = x.id order by p.full_name);
    v_id := v_project;
  end if;

  with ent as (
    -- the work entries of the period (a project's: on its tasks only)
    select u.author_id, u.kind, u.task_id, t.assignee_id
      from public.ai_studio_task_updates u join public.ai_studio_tasks t on t.id = u.task_id
     where u.author_id = any (v_people) and u.created_at >= v_start and u.created_at < v_end
       and u.kind = any (private.ai_studio_report_entry_kinds())
       and (v_project is null or t.project_id = v_project)
  ), per as (
    select p.id, p.full_name, o.ord,
      (select count(*) from ent e where e.author_id = p.id) as entries,
      (select coalesce(jsonb_object_agg(k.kind, k.n), '{}'::jsonb) from (select e.kind, count(*) n from ent e where e.author_id = p.id group by e.kind) k) as by_kind,
      (select count(distinct e.task_id) from ent e where e.author_id = p.id) as tasks_worked,
      (select count(distinct e.task_id) from ent e where e.author_id = p.id and e.assignee_id is distinct from p.id) as helped,
      (select count(*) from public.ai_studio_tasks t where t.assignee_id = p.id and t.status = 'COMPLETED'
          and t.completed_at >= v_start and t.completed_at < v_end and (v_project is null or t.project_id = v_project)) as completed,
      -- the reports and the tickets are the person's, not a project's
      case when v_project is null then (
        select jsonb_build_object(
          'submitted', count(*) filter (where r.status <> 'DRAFT'),
          'approved', count(*) filter (where r.status = 'APPROVED'),
          'waiting', count(*) filter (where r.status in ('SUBMITTED', 'PENDING_TL_APPROVAL', 'PENDING_DH_APPROVAL')),
          'returned', count(*) filter (where r.status in ('RETURNED_BY_TL', 'RETURNED_BY_DH')),
          'rejected', count(*) filter (where r.status = 'REJECTED'),
          'days', count(distinct r.report_date) filter (where r.status <> 'DRAFT'))
          from public.ai_studio_daily_reports r where r.author_id = p.id and r.report_date between p_from and p_to) end as reports,
      case when v_project is null then (select count(*) from public.dev_bug_events b
                                          where b.actor_id = p.id and b.kind = 'PROGRESS' and b.created_at >= v_start and b.created_at < v_end) end as ticket_updates,
      case when v_project is null then (select count(distinct b.bug_id) from public.dev_bug_events b
                                          where b.actor_id = p.id and b.kind = 'PROGRESS' and b.created_at >= v_start and b.created_at < v_end) end as tickets
      from unnest(v_people) with ordinality as o(id, ord) join public.profiles p on p.id = o.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'profileId', x.id, 'name', x.full_name, 'entries', x.entries, 'byKind', x.by_kind, 'tasksWorked', x.tasks_worked, 'helpedTasks', x.helped,
           'completed', x.completed, 'reports', x.reports, 'ticketUpdates', x.ticket_updates, 'tickets', x.tickets) order by x.ord), '[]'::jsonb)
    into v_rows from per x;

  return jsonb_build_object(
    'scope', v_scope, 'id', v_id, 'title', v_title, 'from', p_from, 'to', p_to,
    'people', v_rows,
    'totals', jsonb_build_object(
      'people', jsonb_array_length(v_rows),
      'entries', (select coalesce(sum((r ->> 'entries')::integer), 0) from jsonb_array_elements(v_rows) r),
      'completed', (select coalesce(sum((r ->> 'completed')::integer), 0) from jsonb_array_elements(v_rows) r),
      'tasksWorked', (select count(distinct e.task_id) from public.ai_studio_task_updates e join public.ai_studio_tasks t on t.id = e.task_id
                       where e.author_id = any (v_people) and e.created_at >= v_start and e.created_at < v_end
                         and e.kind = any (private.ai_studio_report_entry_kinds()) and (v_project is null or t.project_id = v_project)),
      'byKind', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
                  select kv.key k, sum(kv.value::integer) n from jsonb_array_elements(v_rows) r, jsonb_each_text(r -> 'byKind') kv group by kv.key) s),
      'approvedReports', case when v_project is null then (select coalesce(sum((r -> 'reports' ->> 'approved')::integer), 0) from jsonb_array_elements(v_rows) r) end,
      'ticketUpdates', case when v_project is null then (select coalesce(sum((r ->> 'ticketUpdates')::integer), 0) from jsonb_array_elements(v_rows) r) end));
end $$;
revoke all on function public.ai_studio_work_summary_period(text, uuid, date, date) from public, anon;
grant execute on function public.ai_studio_work_summary_period(text, uuid, date, date) to authenticated;

notify pgrst, 'reload schema';

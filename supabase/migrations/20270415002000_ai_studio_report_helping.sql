-- AI Studio developer management, Phase 7b: the daily report includes the work the person recorded on OTHER people's tasks that day
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §19; the owner's decision D1: the approval chain is kept as it is).
--
-- Since Phases 2 to 6 people record work on tasks that are not theirs: a contribution note (2c), a code review decision (5a), a test
-- result (5b), a QA decision or a completion approval (5d). Phase 7a showed every kind of work, but only on the person's own tasks, so a
-- reviewer's day of reviews could not be reported. Now:
--   * the form also offers each task of someone else on which the person recorded work that day (and may still open: private.ai_studio_on_task, which includes the people on the task), marked "Helping";
--     a task of someone else without such an entry is not offered (nothing is added that was not recorded);
--   * the report shows the person's own entries only, as before (author = the person), labelled with their kind (7a);
--   * a task the person was helping on never counts as completed, in progress or on hold in the report's summary: those are the assignee's;
--     the summary counts it as "helping";
--   * a submitted report keeps, per task, whether it was the person's own or one they helped on (ai_studio_report_tasks.role), so a later
--     reassignment does not change it. Every report made before this migration has only own tasks ('OWN', the column's default).
--
-- Added: ai_studio_report_tasks.role ('OWN' / 'HELPING', default 'OWN'); index ai_studio_task_updates_author_at_idx (author, time: the
-- entries of a person and day of every kind; the older index covers progress entries only); private.ai_studio_helped_tasks.
-- Changed (each a copy of its latest definition with only the marked lines changed):
--   private.ai_studio_checked_tasks (20270219000100): a helped task may be chosen
--   private.ai_studio_report_work (20270415001900): "helping" and "assigneeName" per task; a helped task has no completion of its own
--   private.ai_studio_work_summary (20270415001900): own tasks only in completed / inProgress / onHold / withoutUpdate; "helping" added
--   private.ai_studio_report_row (20270219000100): "completed" counts own tasks only
--   public.ai_studio_daily_report_options (20270415001900): helped tasks offered, with "helping" and "assigneeName"
--   public.ai_studio_daily_report_save (20270415001900): stores each task's role
-- Unchanged: the approval chain, the word limits, who reads a report, which entries are the person's work (7a), the "your tasks were
-- updated" check (the preview and the submission still use the same list).
--
-- Safe to run twice: add column / create index if not exists, create or replace only. No data is changed.
--
-- Rollback: run the six functions above again from their migrations (20270219000100 for checked_tasks and report_row, 20270415001900 for
-- the others); drop function private.ai_studio_helped_tasks(uuid, date). The column and the index can stay.

alter table public.ai_studio_report_tasks add column if not exists role text not null default 'OWN';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ai_studio_report_tasks_role_check') then
    alter table public.ai_studio_report_tasks add constraint ai_studio_report_tasks_role_check check (role in ('OWN', 'HELPING'));
  end if;
end $$;

create index if not exists ai_studio_task_updates_author_at_idx on public.ai_studio_task_updates (author_id, created_at);

-- the tasks of someone else on which p_author recorded work on p_date (Indian time); the caller's visibility is checked by the callers
create or replace function private.ai_studio_helped_tasks(p_author uuid, p_date date)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct u.task_id), '{}'::uuid[])
    from public.ai_studio_task_updates u
    join public.ai_studio_tasks t on t.id = u.task_id
   where u.author_id = p_author
     and u.created_at >= (p_date::timestamp at time zone 'Asia/Kolkata') and u.created_at < ((p_date + 1)::timestamp at time zone 'Asia/Kolkata')
     and u.kind = any (private.ai_studio_report_entry_kinds())
     and t.assignee_id is distinct from p_author
$$;
revoke all on function private.ai_studio_helped_tasks(uuid, date) from public, anon;
grant execute on function private.ai_studio_helped_tasks(uuid, date) to authenticated, service_role;

-- 20270219000100, also accepting a task the person helped on that day and may still open (20270415002000)
create or replace function private.ai_studio_checked_tasks(p_tasks uuid[], p_author uuid, p_date date)
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[] := coalesce((select array_agg(x order by o) from (select x, min(o) as o from unnest(coalesce(p_tasks, '{}'::uuid[])) with ordinality as u(x, o) where x is not null group by x) d), '{}'::uuid[]);
  -- the helped tasks the caller may still open (evaluated once, never per row of the task table)
  v_helped uuid[] := array(select x.id from public.ai_studio_tasks x where x.id = any (private.ai_studio_helped_tasks(p_author, p_date)) and private.ai_studio_on_task(x));
begin
  if cardinality(v_ids) > 30 then raise exception 'VALIDATION_ERROR: A daily report can have at most 30 tasks.' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(v_ids) x where not exists (
      select 1 from public.ai_studio_tasks t
       where t.id = x and (private.ai_studio_eligible_task(t, p_author, p_date)
                           -- 20270415002000: a task of someone else the person recorded work on that day
                           or t.id = any (v_helped)))) then
    raise exception 'VALIDATION_ERROR: Choose tasks that were assigned to you and open on the report date, or that you worked on that day.' using errcode = 'P0001';
  end if;
  return v_ids;
end $$;
revoke all on function private.ai_studio_checked_tasks(uuid[], uuid, date) from public, anon;
grant execute on function private.ai_studio_checked_tasks(uuid[], uuid, date) to authenticated, service_role;

-- 20270415001900, with each task's role (20270415002000)
create or replace function private.ai_studio_report_work(p_report uuid, p_author uuid, p_date date, p_tasks uuid[], p_frozen boolean, p_until timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with sel as (
    select t.*, x.ord,
           -- 20270415002000: a submitted report keeps the role it was submitted with; otherwise the person's own task or one they helped on
           case when p_frozen then coalesce((select rt.role from public.ai_studio_report_tasks rt where rt.report_id = p_report and rt.task_id = t.id), 'OWN')
                when t.assignee_id = p_author then 'OWN' else 'HELPING' end as report_role
      from unnest(coalesce(p_tasks, '{}'::uuid[])) with ordinality as x(id, ord) join public.ai_studio_tasks t on t.id = x.id
  ), ent as (
    select u.* from sel s join public.ai_studio_task_updates u on u.task_id = s.id
     where case when p_frozen then exists (select 1 from public.ai_studio_report_task_updates ru where ru.report_id = p_report and ru.update_id = u.id)
                else u.kind = any (private.ai_studio_report_entry_kinds()) and u.author_id = p_author and (u.created_at at time zone 'Asia/Kolkata')::date = p_date and u.created_at <= p_until end
  )
  select coalesce(jsonb_agg(q.item order by q.pname, q.ord), '[]'::jsonb) from (
    select s.ord, pr.name as pname, jsonb_build_object(
      'taskId', s.id, 'title', s.title, 'description', s.description, 'priority', s.priority,
      'projectId', s.project_id, 'projectName', pr.name,
      'assignedById', s.assigned_by, 'assignedByName', b.full_name, 'assignedAt', s.created_at, 'dueDate', s.due_date,
      'crossTeam', private.ai_studio_cross_team(s.assigned_by, p_author),
      -- 20270415002000: a task of someone else the person helped on, and whose task it is
      'helping', s.report_role = 'HELPING', 'assigneeName', asg.full_name,
      'entries', coalesce(e.entries, '[]'::jsonb),
      'noUpdate', e.entries is null,
      -- the state the day ended with (the last entry of the day, else the task's state at the end of that day)
      'status', coalesce(lst.status, st.status, 'ASSIGNED'), 'progress', coalesce(lst.progress, st.progress, 0),
      'progressBefore', bef.progress,
      -- 20270415002000: completing someone else's task (an approval) is not the person's own completion
      'completedAt', case when s.report_role = 'OWN' then dn.created_at end,
      'links', coalesce(lk.links, '[]'::jsonb),
      'currentStatus', s.status, 'currentProgress', s.progress) as item
      from sel s
      join public.ai_studio_projects pr on pr.id = s.project_id
      left join public.profiles b on b.id = s.assigned_by
      left join public.profiles asg on asg.id = s.assignee_id
      left join lateral (select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'status', x.status, 'progress', x.progress, 'note', x.note,
                                                    'kind', x.kind, 'stageFrom', x.stage_from, 'stageTo', x.stage_to) order by x.seq) as entries
                           from ent x where x.task_id = s.id) e on true
      left join lateral (select x.status, x.progress, x.seq from ent x where x.task_id = s.id order by x.seq desc limit 1) lst on true
      left join lateral (select x.created_at from ent x where x.task_id = s.id and x.status = 'COMPLETED' order by x.seq desc limit 1) dn on true
      left join lateral (select u.status, u.progress from public.ai_studio_task_updates u
                          where u.task_id = s.id and (u.created_at at time zone 'Asia/Kolkata')::date <= p_date and u.created_at <= p_until
                          order by u.seq desc limit 1) st on true
      left join lateral (select u.progress from public.ai_studio_task_updates u
                          where u.task_id = s.id and (u.created_at at time zone 'Asia/Kolkata')::date < p_date order by u.seq desc limit 1) bef on true
      -- the links in effect at the day's last entry (each list is stored once, when it changes)
      left join lateral (select u.links from public.ai_studio_task_updates u
                          where u.task_id = s.id and u.links is not null and u.seq <= lst.seq order by u.seq desc limit 1) lk on true
  ) q
$$;
revoke all on function private.ai_studio_report_work(uuid, uuid, date, uuid[], boolean, timestamptz) from public, anon;
grant execute on function private.ai_studio_report_work(uuid, uuid, date, uuid[], boolean, timestamptz) to authenticated, service_role;

-- 20270415001900, counting the person's own tasks in completed / in progress / on hold / without update, and the helped ones apart (20270415002000)
create or replace function private.ai_studio_work_summary(p_work jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'projects', (select count(distinct w ->> 'projectId') from jsonb_array_elements(p_work) w),
    'tasks', jsonb_array_length(p_work),
    'completed', (select count(*) from jsonb_array_elements(p_work) w where w ->> 'completedAt' is not null and not coalesce((w ->> 'helping')::boolean, false)),
    'inProgress', (select count(*) from jsonb_array_elements(p_work) w where w ->> 'completedAt' is null and w ->> 'status' = 'IN_PROGRESS' and not coalesce((w ->> 'helping')::boolean, false)),
    'onHold', (select count(*) from jsonb_array_elements(p_work) w where w ->> 'completedAt' is null and w ->> 'status' = 'ON_HOLD' and not coalesce((w ->> 'helping')::boolean, false)),
    'crossTeam', (select count(*) from jsonb_array_elements(p_work) w where (w ->> 'crossTeam')::boolean),
    'updates', (select coalesce(sum(jsonb_array_length(w -> 'entries')), 0) from jsonb_array_elements(p_work) w),
    'links', (select count(distinct l #>> '{}') from jsonb_array_elements(p_work) w, jsonb_array_elements(w -> 'links') l),
    'withoutUpdate', (select count(*) from jsonb_array_elements(p_work) w where (w ->> 'noUpdate')::boolean and not coalesce((w ->> 'helping')::boolean, false)),
    -- 20270415001900: the entries by kind (an entry of an older report without a kind is a progress update)
    'byKind', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select coalesce(e ->> 'kind', 'PROGRESS') k, count(*) n
                 from jsonb_array_elements(p_work) w, jsonb_array_elements(w -> 'entries') e group by 1) x),
    -- 20270415002000: the tasks of other people the person helped on
    'helping', (select count(*) from jsonb_array_elements(p_work) w where coalesce((w ->> 'helping')::boolean, false)))
$$;
revoke all on function private.ai_studio_work_summary(jsonb) from public, anon;
grant execute on function private.ai_studio_work_summary(jsonb) to authenticated, service_role;

-- 20270219000100, "completed" counting the person's own tasks only (20270415002000)
create or replace function private.ai_studio_report_row(r public.ai_studio_daily_reports)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'authorId', r.author_id, 'authorName', r.author_name, 'authorRole', r.author_role,
    'kind', case when r.project_id is null then 'DAILY' else 'SINGLE' end,
    'projectId', r.project_id, 'projectName', pr.name, 'taskId', r.task_id, 'taskTitle', k.title,
    'reportDate', r.report_date, 'status', r.status, 'revision', r.revision,
    'leadId', private.ai_studio_report_lead(r), 'leadName', (select l.full_name from public.profiles l where l.id = private.ai_studio_report_lead(r)),
    'teamName', (select tm.name from public.profiles a join public.teams tm on tm.id = a.team_id where a.id = r.author_id),
    'submittedAt', r.submitted_at, 'approvedAt', r.approved_at, 'updatedAt', r.updated_at,
    -- (20270302000100) when it reached HR's AI Studio Performance (null = not sent), and the Team Lead's approval time
    'sentToHrAt', r.hr_sent_at, 'tlReviewedAt', r.tl_reviewed_at,
    'counts', case when r.project_id is null then (
      select jsonb_build_object(
        'projects', count(distinct t.project_id), 'tasks', count(*),
        'completed', count(*) filter (where rt.role = 'OWN'
                                        and exists (select 1 from public.ai_studio_report_task_updates ru join public.ai_studio_task_updates u on u.id = ru.update_id
                                                     where ru.report_id = r.id and ru.task_id = t.id and u.status = 'COMPLETED')),
        'crossTeam', count(*) filter (where private.ai_studio_cross_team(t.assigned_by, r.author_id)))
        from public.ai_studio_report_tasks rt join public.ai_studio_tasks t on t.id = rt.task_id where rt.report_id = r.id) end,
    'hasBlockers', nullif(btrim(coalesce(r.blockers, '')), '') is not null
                   or exists (select 1 from public.ai_studio_report_task_updates ru join public.ai_studio_task_updates u on u.id = ru.update_id
                                join public.ai_studio_report_tasks rt on rt.report_id = ru.report_id and rt.task_id = ru.task_id
                               where ru.report_id = r.id and u.status = 'ON_HOLD' and rt.role = 'OWN'))
    from (select 1) one
    left join public.ai_studio_projects pr on pr.id = r.project_id
    left join public.ai_studio_tasks k on k.id = r.task_id
$$;
revoke all on function private.ai_studio_report_row(public.ai_studio_daily_reports) from public, anon;
grant execute on function private.ai_studio_report_row(public.ai_studio_daily_reports) to authenticated, service_role;

-- 20270415001900, also offering the tasks of others the person worked on that day (20270415002000)
create or replace function public.ai_studio_daily_report_options(p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_helped uuid[];
begin
  perform private.ai_studio_require(array['LEAD', 'MEMBER']);
  perform private.ai_studio_check_date(p_date);
  -- the tasks of others the person worked on that day and may still open (evaluated once, never per row of the task table)
  v_helped := array(select x.id from public.ai_studio_tasks x where x.id = any (private.ai_studio_helped_tasks(v_me, p_date)) and private.ai_studio_on_task(x));
  return jsonb_build_object(
    'date', p_date,
    'existingReportId', (select r.id from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = p_date and r.project_id is null),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'projectId', t.project_id, 'projectName', pr.name, 'status', t.status, 'progress', t.progress,
        'crossTeam', private.ai_studio_cross_team(t.assigned_by, v_me), 'assignedByName', b.full_name,
        'updatesOnDate', (select count(*) from public.ai_studio_task_updates u where u.task_id = t.id and u.kind = any (private.ai_studio_report_entry_kinds()) and u.author_id = v_me
                             and (u.created_at at time zone 'Asia/Kolkata')::date = p_date),
        -- 20270415002000: someone else's task the person worked on that day, and whose it is
        'helping', t.assignee_id is distinct from v_me, 'assigneeName', a.full_name)
        order by pr.name, (t.assignee_id is distinct from v_me), (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
      from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id
      left join public.profiles b on b.id = t.assigned_by left join public.profiles a on a.id = t.assignee_id
      where private.ai_studio_eligible_task(t, v_me, p_date)
         or t.id = any (v_helped)), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_daily_report_options(date) from public, anon;
grant execute on function public.ai_studio_daily_report_options(date) to authenticated;

-- 20270415001900, storing whether each task is the person's own or one they helped on (20270415002000)
create or replace function public.ai_studio_daily_report_save(
  p_id uuid, p_date date, p_tasks uuid[], p_work_completed text, p_pending_work text, p_blockers text, p_tomorrow_plan text, p_remarks text,
  p_submit boolean default false, p_expected uuid[] default null, p_description text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  v_completed text := nullif(btrim(coalesce(p_work_completed, '')), '');
  v_pending text := nullif(btrim(coalesce(p_pending_work, '')), '');
  v_blockers text := nullif(btrim(coalesce(p_blockers, '')), '');
  v_tomorrow text := nullif(btrim(coalesce(p_tomorrow_plan, '')), '');
  v_remarks text := nullif(btrim(coalesce(p_remarks, '')), '');
  -- (20270302000100) the Daily Work Description: 10-150 words to submit (also checked by a trigger on every submission)
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_ids uuid[];
  v_updates uuid[];
  me public.profiles;
  r public.ai_studio_daily_reports;
  v_lead uuid;
  v_from text;
  v_action text;
  v_work jsonb;
  v_sum jsonb;
  v_body text;
begin
  select * into me from public.profiles where id = v_me;
  perform private.ai_studio_check_date(p_date);
  if greatest(length(coalesce(v_completed, '')), length(coalesce(v_pending, '')), length(coalesce(v_blockers, '')), length(coalesce(v_tomorrow, '')), length(coalesce(v_remarks, ''))) > 4000 then
    raise exception 'VALIDATION_ERROR: Each part of the report can have at most 4000 characters.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_description, '')) > 2000 then
    raise exception 'VALIDATION_ERROR: The daily work description can have at most 150 words.' using errcode = 'P0001';
  end if;
  -- (20270308000100) the form has three fields: Work Completed (150 words), Work Pending (100), Additional Note (50); the description is no longer asked for
  if p_submit then perform private.report_word_limits(v_completed, v_pending, v_remarks); end if;
  v_ids := private.ai_studio_checked_tasks(p_tasks, v_me, p_date);
  -- the entries the report would reference: my entries of that day on the chosen tasks (20270415001900: every kind of work, not only progress)
  select coalesce(array_agg(u.id order by u.seq), '{}'::uuid[]) into v_updates
    from public.ai_studio_task_updates u
   where u.task_id = any (v_ids) and u.kind = any (private.ai_studio_report_entry_kinds()) and u.author_id = v_me and (u.created_at at time zone 'Asia/Kolkata')::date = p_date;
  if p_submit and v_completed is null and cardinality(v_updates) = 0 then
    raise exception 'VALIDATION_ERROR: Select a task with work recorded on this date, or describe the work you completed.' using errcode = 'P0001';
  end if;

  if p_id is null then
    if exists (select 1 from public.ai_studio_daily_reports x where x.author_id = v_me and x.report_date = p_date and x.project_id is null) then
      raise exception 'CONFLICT: You already have a daily report for %. Open it from My Daily Reports.', to_char(p_date, 'DD Mon YYYY') using errcode = 'P0001';
    end if;
    begin
      insert into public.ai_studio_daily_reports (author_id, author_name, author_role, project_id, task_id, report_date, work_completed, pending_work, blockers, tomorrow_plan, remarks, work_description, status)
      values (v_me, me.full_name, v_role, null, null, p_date, v_completed, v_pending, v_blockers, v_tomorrow, v_remarks, v_description, 'DRAFT') returning * into r;
    exception when unique_violation then
      raise exception 'CONFLICT: You already have a daily report for %. Open it from My Daily Reports.', to_char(p_date, 'DD Mon YYYY') using errcode = 'P0001';
    end;
    perform private.ai_studio_event(r, 'CREATED', null, null, null);
    v_from := 'DRAFT';
  else
    select * into r from public.ai_studio_daily_reports where id = p_id for update;
    if r.id is null or r.author_id <> v_me then raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001'; end if;
    if r.project_id is not null then raise exception 'CONFLICT: This is an older single-task report; edit it with its own form.' using errcode = 'P0001'; end if;
    if r.status not in ('DRAFT', 'RETURNED_BY_TL', 'RETURNED_BY_DH') then
      raise exception 'CONFLICT: This report was already submitted and can no longer be changed.' using errcode = 'P0001';
    end if;
    begin
      update public.ai_studio_daily_reports
         set report_date = p_date, work_completed = v_completed, pending_work = v_pending, blockers = v_blockers, tomorrow_plan = v_tomorrow, remarks = v_remarks,
             work_description = v_description
       where id = r.id returning * into r;
    exception when unique_violation then
      raise exception 'CONFLICT: You already have a daily report for %. Open it from My Daily Reports.', to_char(p_date, 'DD Mon YYYY') using errcode = 'P0001';
    end;
    v_from := r.status;
  end if;

  -- the chosen tasks (only references); 20270415002000: with whether each is the person's own task or one they helped on
  delete from public.ai_studio_report_tasks where report_id = r.id and not (task_id = any (v_ids));
  insert into public.ai_studio_report_tasks (report_id, task_id, position, role)
  select r.id, u.x, u.o::smallint, case when t.assignee_id = v_me then 'OWN' else 'HELPING' end
    from unnest(v_ids) with ordinality as u(x, o) join public.ai_studio_tasks t on t.id = u.x
  on conflict (report_id, task_id) do update set position = excluded.position, role = excluded.role;

  if p_submit then
    if p_expected is not null and not (p_expected @> v_updates and v_updates @> p_expected) then
      raise exception 'CONFLICT: Your tasks were updated while you were preparing this report. Review the refreshed report and submit again.' using errcode = 'P0001';
    end if;
    -- fix the report's content: exactly these history entries
    delete from public.ai_studio_report_task_updates where report_id = r.id;
    insert into public.ai_studio_report_task_updates (report_id, task_id, update_id)
    select r.id, u.task_id, u.id from public.ai_studio_task_updates u where u.id = any (v_updates);

    if v_role = 'MEMBER' then v_lead := private.direct_lead_of(v_me); end if;
    v_action := case when v_from in ('RETURNED_BY_TL', 'RETURNED_BY_DH') then 'RESUBMITTED' else 'SUBMITTED' end;
    update public.ai_studio_daily_reports
       set status = case when v_lead is not null then 'PENDING_TL_APPROVAL' else 'PENDING_DH_APPROVAL' end,
           lead_id = v_lead, lead_name = (select l.full_name from public.profiles l where l.id = v_lead),
           revision = case when v_action = 'RESUBMITTED' then revision + 1 else revision end,
           tl_reviewed_by = null, tl_reviewed_at = null, tl_comment = null, dh_reviewed_by = null, dh_reviewed_at = null, dh_comment = null,
           submitted_at = now(), approved_at = null
     where id = r.id returning * into r;
    perform private.ai_studio_event(r, v_action, null, v_from, case when v_role = 'MEMBER' and v_lead is null then 'No Team Lead is assigned: sent straight to the Department Head.' end);
    v_work := private.ai_studio_report_work_of(r);
    v_sum := private.ai_studio_work_summary(v_work);
    perform private.write_audit('AI_STUDIO_REPORT_' || v_action, 'ai_studio_report', r.id, me.department_id, me.team_id,
      jsonb_build_object('date', r.report_date, 'revision', r.revision, 'tasks', to_jsonb(v_ids), 'updates', to_jsonb(v_updates)));
    v_body := format('%s · %s project%s · %s task%s · %s completed%s%s', to_char(r.report_date, 'DD Mon YYYY'),
      v_sum ->> 'projects', case when (v_sum ->> 'projects')::int = 1 then '' else 's' end,
      v_sum ->> 'tasks', case when (v_sum ->> 'tasks')::int = 1 then '' else 's' end, v_sum ->> 'completed',
      case when v_blockers is not null or (v_sum ->> 'onHold')::int > 0 then ' · blockers reported' else '' end,
      case when v_action = 'RESUBMITTED' then ' · resubmitted' else '' end);
    if v_lead is not null then
      perform private.notify(v_lead, 'AI_STUDIO_REPORT_SUBMITTED', format('Daily report submitted: %s', me.full_name), v_body, 'ai_studio_report', r.id);
    else
      perform private.notify(h, 'AI_STUDIO_REPORT_PENDING_HEAD', format('Daily report submitted: %s', me.full_name),
        format('%s · %s', case when v_role = 'MEMBER' then 'No Team Lead assigned' else 'Team Lead' end, v_body), 'ai_studio_report', r.id) from private.ai_studio_head_ids() h;
    end if;
  end if;
  return private.ai_studio_report_detail(r);
end $$;
revoke all on function public.ai_studio_daily_report_save(uuid, date, uuid[], text, text, text, text, text, boolean, uuid[], text) from public, anon;
grant execute on function public.ai_studio_daily_report_save(uuid, date, uuid[], text, text, text, text, text, boolean, uuid[], text) to authenticated;

notify pgrst, 'reload schema';

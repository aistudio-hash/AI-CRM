-- =============================================================================
-- AI Studio: the simple daily report, and HR's Daily Report Reviews.
--   1. A submitted report keeps the deadline, progress and status its tasks had at that moment (ai_studio_report_tasks).
--   2. ai_studio_daily_report_submit: the selected tasks' progress and the report are saved together, in one transaction.
--   3. HR's reviews of a report: added by the HR employees the Super Admin named (and the Super Admin), never changed or deleted.
--   4. ai_studio_hr_assign: the same people give an AI Studio employee a task (title, description, deadline).
-- Only adds. No task, deadline, progress, stage, review, test or sign-off record is changed or removed. Safe to run twice.
-- =============================================================================

-- ---- 1. what the tasks looked like when the report was submitted ----
alter table public.ai_studio_report_tasks add column if not exists due_date date;
alter table public.ai_studio_report_tasks add column if not exists progress smallint;
alter table public.ai_studio_report_tasks add column if not exists task_status text;
alter table public.ai_studio_report_tasks add column if not exists snapshot_at timestamptz;

create or replace function private.tg_ai_studio_report_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.ai_studio_report_tasks rt
     set due_date = t.due_date, progress = t.progress, task_status = t.status, snapshot_at = now()
    from public.ai_studio_tasks t
   where rt.report_id = new.id and t.id = rt.task_id;
  return null;
end $$;
revoke all on function private.tg_ai_studio_report_snapshot() from public, anon, authenticated;
-- a submission only: correcting the text of a report HR already has (ai_studio_report_edit_resubmit) keeps the first figures
drop trigger if exists ai_studio_report_snapshot on public.ai_studio_daily_reports;
create trigger ai_studio_report_snapshot after update of status on public.ai_studio_daily_reports
  for each row when (old.status in ('DRAFT', 'RETURNED_BY_TL', 'RETURNED_BY_DH') and new.status not in ('DRAFT', 'RETURNED_BY_TL', 'RETURNED_BY_DH', 'REJECTED_BY_TL'))
  execute function private.tg_ai_studio_report_snapshot();

-- the reports submitted before this migration: today's deadline is the only one known, and it is kept from now on (their progress is read from the task's history of that day)
update public.ai_studio_report_tasks rt set due_date = t.due_date, snapshot_at = now()
  from public.ai_studio_tasks t, public.ai_studio_daily_reports r
 where t.id = rt.task_id and r.id = rt.report_id and rt.snapshot_at is null and r.status not in ('DRAFT', 'RETURNED_BY_TL', 'RETURNED_BY_DH');

-- 20270302000100, with the deadline, the assignment date and the figures of the submission (20270620000100)
create or replace function private.ai_studio_hr_tasks(r public.ai_studio_daily_reports)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if r.project_id is null then
    return coalesce((select jsonb_agg(jsonb_build_object('taskId', w ->> 'taskId', 'title', w ->> 'title', 'projectId', w ->> 'projectId', 'projectName', w ->> 'projectName',
                                                         'status', coalesce(rt.task_status, w ->> 'status'), 'progress', coalesce(rt.progress::int, (w ->> 'progress')::int),
                                                         'completed', w ->> 'completedAt' is not null or (rt.role = 'OWN' and coalesce(rt.task_status, '') = 'COMPLETED'),
                                                         'notes', (select coalesce(jsonb_agg(e ->> 'note'), '[]'::jsonb) from jsonb_array_elements(w -> 'entries') e where e ->> 'note' is not null),
                                                         'dueDate', case when rt.snapshot_at is not null then rt.due_date else (w ->> 'dueDate')::date end,
                                                         'assignedAt', w ->> 'assignedAt') order by o)
                       from jsonb_array_elements(private.ai_studio_report_work_of(r)) with ordinality as x(w, o)
                       left join public.ai_studio_report_tasks rt on rt.report_id = r.id and rt.task_id = (w ->> 'taskId')::uuid), '[]'::jsonb);
  end if;
  return jsonb_build_array(jsonb_build_object('taskId', r.task_id, 'title', coalesce((select t.title from public.ai_studio_tasks t where t.id = r.task_id), 'No specific task'),
    'projectId', r.project_id, 'projectName', (select p.name from public.ai_studio_projects p where p.id = r.project_id),
    'status', (select t.status from public.ai_studio_tasks t where t.id = r.task_id), 'progress', (select t.progress from public.ai_studio_tasks t where t.id = r.task_id),
    'completed', coalesce((select t.status = 'COMPLETED' from public.ai_studio_tasks t where t.id = r.task_id), false), 'notes', '[]'::jsonb,
    'dueDate', (select t.due_date from public.ai_studio_tasks t where t.id = r.task_id), 'assignedAt', (select t.created_at from public.ai_studio_tasks t where t.id = r.task_id)));
end $$;
revoke all on function private.ai_studio_hr_tasks(public.ai_studio_daily_reports) from public, anon;
grant execute on function private.ai_studio_hr_tasks(public.ai_studio_daily_reports) to authenticated, service_role;

-- ---- 3. HR's reviews ----
create table if not exists public.ai_studio_report_reviews (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.ai_studio_daily_reports(id) on delete cascade,
  reviewer_id uuid references public.profiles(id) on delete set null,
  reviewer_name text not null,
  note text not null check (length(btrim(note)) between 1 and 2000),
  client_request_id text not null check (client_request_id ~ '^[A-Za-z0-9_-]{8,80}$'),
  created_at timestamptz not null default now()
);
create index if not exists ai_studio_report_reviews_report_idx on public.ai_studio_report_reviews (report_id, created_at);
create unique index if not exists ai_studio_report_reviews_request_uidx on public.ai_studio_report_reviews (reviewer_id, client_request_id);
alter table public.ai_studio_report_reviews enable row level security;
revoke all on public.ai_studio_report_reviews from public, anon, authenticated;

create or replace function private.ai_studio_report_reviews_json(p_report uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'reportId', v.report_id, 'reviewerName', v.reviewer_name, 'note', v.note, 'createdAt', v.created_at)
                            order by v.created_at, v.id), '[]'::jsonb)
    from public.ai_studio_report_reviews v where v.report_id = p_report
$$;
revoke all on function private.ai_studio_report_reviews_json(uuid) from public, anon, authenticated;

create or replace function public.ai_studio_report_review_add(p_report uuid, p_note text, p_request text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_name text;
  v_rows integer;
  r public.ai_studio_daily_reports;
begin
  if not private.ai_studio_hr_access() then
    raise exception 'FORBIDDEN: Only the HR employees the Super Admin named, and the Super Admin, can review AI Studio daily reports.' using errcode = '42501';
  end if;
  if v_note is null then raise exception 'VALIDATION_ERROR: Write the review.' using errcode = 'P0001'; end if;
  if length(v_note) > 2000 then raise exception 'VALIDATION_ERROR: The review can have at most 2000 characters.' using errcode = 'P0001'; end if;
  if coalesce(p_request, '') !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  select * into r from public.ai_studio_daily_reports where id = p_report;
  if r.id is null or r.status = 'DRAFT' then raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001'; end if;
  select full_name into v_name from public.profiles where id = v_me;
  -- a second click (or a retry) with the same key adds nothing
  insert into public.ai_studio_report_reviews (report_id, reviewer_id, reviewer_name, note, client_request_id) values (r.id, v_me, v_name, v_note, p_request)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  if v_rows > 0 then
    perform private.write_audit('AI_STUDIO_REPORT_HR_REVIEWED', 'ai_studio_report', r.id, null, null, jsonb_build_object('author', r.author_id, 'date', r.report_date, 'note', v_note));
    if r.author_id <> v_me then
      perform private.notify(r.author_id, 'AI_STUDIO_REPORT_HR_REVIEW', format('HR reviewed your daily report of %s', to_char(r.report_date, 'DD Mon YYYY')),
        format('%s: %s', v_name, left(v_note, 200)), 'ai_studio_report', r.id);
    end if;
  end if;
  return private.ai_studio_report_reviews_json(r.id);
end $$;
revoke all on function public.ai_studio_report_review_add(uuid, text, text) from public, anon;
grant execute on function public.ai_studio_report_review_add(uuid, text, text) to authenticated;

-- HR's page: the same period as AI Studio Performance (which checks the caller and the dates), with the submission times and the reviews
create or replace function public.ai_studio_hr_report_reviews(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  j jsonb := public.ai_studio_hr_performance(p_from, p_to);
begin
  return j || jsonb_build_object(
    'submittedAt', coalesce((select jsonb_object_agg(r.id, r.submitted_at) from public.ai_studio_daily_reports r
       where r.status <> 'DRAFT' and r.report_date between (j ->> 'from')::date and (j ->> 'to')::date), '{}'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'reportId', v.report_id, 'reviewerName', v.reviewer_name, 'note', v.note, 'createdAt', v.created_at)
                                          order by v.created_at, v.id)
        from public.ai_studio_report_reviews v join public.ai_studio_daily_reports r on r.id = v.report_id
       where r.report_date between (j ->> 'from')::date and (j ->> 'to')::date), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_hr_report_reviews(date, date) from public, anon;
grant execute on function public.ai_studio_hr_report_reviews(date, date) to authenticated;

-- 20270415002100, with HR's reviews and the figures of the submission (20270620000100)
create or replace function private.ai_studio_report_detail(r public.ai_studio_daily_reports)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_work jsonb;
begin
  if r.project_id is null then v_work := private.ai_studio_report_work_of(r); end if;
  return private.ai_studio_report_row(r) || jsonb_build_object(
    'workCompleted', r.work_completed, 'workInProgress', r.work_in_progress, 'pendingWork', r.pending_work, 'blockers', r.blockers, 'remarks', r.remarks,
    'tomorrowPlan', r.tomorrow_plan,
    'workDescription', r.work_description, 'descriptionRequired', r.description_required,
    'authorDesignation', case r.author_role when 'LEAD' then 'Team Lead' else 'Team Member' end,
    'tlComment', r.tl_comment, 'tlReviewedAt', r.tl_reviewed_at, 'tlReviewerName', (select p.full_name from public.profiles p where p.id = r.tl_reviewed_by),
    'dhComment', r.dh_comment, 'dhReviewedAt', r.dh_reviewed_at, 'dhReviewerName', (select p.full_name from public.profiles p where p.id = r.dh_reviewed_by),
    'canEdit', r.author_id = auth.uid() and r.status in ('DRAFT', 'RETURNED_BY_TL', 'RETURNED_BY_DH'),
    -- (20270302000100) a Team Lead may reject a Team Member's report at their step (final; a return is for corrections)
    'canReject', r.status = 'PENDING_TL_APPROVAL' and private.ai_studio_can_review(r),
    'canReview', private.ai_studio_can_review(r),
    'canLeadEdit', r.status = 'PENDING_TL_APPROVAL' and private.ai_studio_can_review(r),
    'reviewStage', case when r.status = 'PENDING_TL_APPROVAL' then 'TEAM_LEAD' when r.status = 'PENDING_DH_APPROVAL' then 'DEPARTMENT_HEAD' end,
    'frozen', private.ai_studio_report_frozen(r),
    'work', v_work,
    'summary', case when v_work is not null then private.ai_studio_work_summary(v_work) end,
    -- 20270415002100: the ticket work of a consolidated report, as the reader may read it (a developer: references and notes; anyone else: counts)
    'tickets', case when r.project_id is null then private.ai_studio_report_tickets_view(
                 private.ai_studio_report_ticket_events(r.id, r.author_id, r.report_date, private.ai_studio_report_frozen(r),
                                                        case when private.ai_studio_report_frozen(r) then coalesce(r.submitted_at, now()) else now() end)) end,
    -- 20270620000100: the tasks with the deadline and progress of the submission, and HR's reviews (only for the author and for HR)
    'reportTasks', private.ai_studio_hr_tasks(r),
    'hrReviews', case when r.author_id = auth.uid() or private.ai_studio_hr_access() then private.ai_studio_report_reviews_json(r.id) end,
    -- (20270302000100) with "Sent to HR" (its own record), in time order
    'history', coalesce((select jsonb_agg(h.item order by h.at, h.seq) from (
        select e.created_at as at, e.seq, jsonb_build_object('id', e.id, 'action', e.action, 'stage', e.stage, 'fromStatus', e.from_status, 'toStatus', e.to_status,
                                                               'comment', e.comment, 'actorName', e.actor_name, 'actorRole', e.actor_role, 'revision', e.revision,
                                                               'createdAt', e.created_at, 'changes', e.changes) as item
          from public.ai_studio_report_events e where e.report_id = r.id
        union all
        select s.sent_at, null::bigint, jsonb_build_object('id', r.id::text || ':hr:' || s.revision, 'action', 'SENT_TO_HR', 'stage', null, 'fromStatus', null, 'toStatus', s.status,
                                       'comment', 'Sent to HR (AI Studio Performance).', 'actorName', 'AI CRM', 'actorRole', null, 'revision', s.revision,
                                       'createdAt', s.sent_at, 'changes', null)
          from public.ai_studio_report_hr_sends s where s.report_id = r.id) h), '[]'::jsonb));
end $$;
revoke all on function private.ai_studio_report_detail(public.ai_studio_daily_reports) from public, anon;
grant execute on function private.ai_studio_report_detail(public.ai_studio_daily_reports) to authenticated, service_role;

-- 20270415002100, with each task's deadline (20270620000100)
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
    -- 20270620000100: the report updates the progress of the selected tasks (ai_studio_daily_report_submit)
    'progressInForm', true,
    'existingReportId', (select r.id from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = p_date and r.project_id is null),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'projectId', t.project_id, 'projectName', pr.name, 'status', t.status, 'progress', t.progress,
        'crossTeam', private.ai_studio_cross_team(t.assigned_by, v_me), 'assignedByName', b.full_name,
        'updatesOnDate', (select count(*) from public.ai_studio_task_updates u where u.task_id = t.id and u.kind = any (private.ai_studio_report_entry_kinds()) and u.author_id = v_me
                             and (u.created_at at time zone 'Asia/Kolkata')::date = p_date),
        -- 20270415002000: someone else's task the person worked on that day, and whose it is
        'helping', t.assignee_id is distinct from v_me, 'assigneeName', a.full_name,
        -- 20270620000100: the deadline and the assignment date of the task itself
        'dueDate', t.due_date, 'assignedAt', t.created_at)
        order by pr.name, (t.assignee_id is distinct from v_me), (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
      from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id
      left join public.profiles b on b.id = t.assigned_by left join public.profiles a on a.id = t.assignee_id
      where private.ai_studio_eligible_task(t, v_me, p_date)
         or t.id = any (v_helped)), '[]'::jsonb),
    -- 20270415002100: the person's ticket updates of that day (they join the report by themselves; the form shows them in the preview)
    'ticketUpdatesOnDate', jsonb_array_length(private.ai_studio_report_ticket_events(null, v_me, p_date, false, now())));
end $$;
revoke all on function public.ai_studio_daily_report_options(date) from public, anon;
grant execute on function public.ai_studio_daily_report_options(date) to authenticated;

-- ---- 2. the report and the progress of its tasks, together ----
create or replace function public.ai_studio_daily_report_submit(
  p_id uuid, p_date date, p_tasks uuid[], p_work_completed text, p_pending_work text, p_blockers text, p_tomorrow_plan text, p_remarks text, p_description text, p_progress jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_lead uuid;
  v_name text;
  x record;
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['LEAD', 'MEMBER']);
  if jsonb_typeof(coalesce(p_progress, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_progress, '[]'::jsonb)) > 30
     or exists (select 1 from jsonb_array_elements(p_progress) e where jsonb_typeof(e) <> 'object' or coalesce(e ->> 'progress', '') !~ '^[0-9]{1,3}$'
                 or coalesce(e ->> 'taskId', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
    raise exception 'VALIDATION_ERROR: The task progress is malformed.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_progress) e where (e ->> 'progress')::int > 100) then
    raise exception 'VALIDATION_ERROR: Progress must be between 0 and 100.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_progress) e where not ((e ->> 'taskId')::uuid = any (coalesce(p_tasks, '{}'::uuid[])))) then
    raise exception 'VALIDATION_ERROR: Update the progress of the selected tasks only.' using errcode = 'P0001';
  end if;
  -- everything the report itself refuses (a second report, a short text, a task that is not theirs) also undoes the progress: one transaction
  for x in select (e ->> 'taskId')::uuid as id, max((e ->> 'progress')::int) as progress from jsonb_array_elements(p_progress) e group by 1 order by 1 loop
    select * into t from public.ai_studio_tasks where id = x.id for update;
    if t.id is null or t.assignee_id is distinct from v_me then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
    continue when t.progress = x.progress;
    if x.progress < 100 then
      perform public.ai_studio_task_update(t.id, 'IN_PROGRESS', x.progress, null);
    elsif t.task_type is null then
      perform public.ai_studio_task_update(t.id, 'COMPLETED', 100, left(btrim(coalesce(p_work_completed, '')), 2000));
    else
      -- a development task is closed through its own sign-off, which the report neither asks for nor skips: 100% is recorded and the Team Lead is told
      if t.status in ('COMPLETED', 'CANCELLED') then raise exception 'CONFLICT: "%" is already closed.', t.title using errcode = 'P0001'; end if;
      update public.ai_studio_tasks set status = 'IN_PROGRESS', progress = 100, started_at = coalesce(started_at, now()), last_update_at = now() where id = t.id returning * into t;
      select full_name into v_name from public.profiles where id = v_me;
      insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress) values (t.id, v_me, v_name, 'PROGRESS', t.status, t.progress);
      v_lead := private.direct_lead_of(v_me);
      perform private.notify(n, 'AI_STUDIO_TASK_UPDATED', format('%s finished: %s', v_name, t.title), '100% · ready for its sign-off', 'ai_studio_task', t.id)
        from (select distinct u from unnest(array[t.assigned_by, v_lead]) u where u is not null and u <> v_me) q(n);
    end if;
  end loop;
  return public.ai_studio_daily_report_save(p_id, p_date, p_tasks, p_work_completed, p_pending_work, p_blockers, p_tomorrow_plan, p_remarks, true, null, p_description);
end $$;
revoke all on function public.ai_studio_daily_report_submit(uuid, date, uuid[], text, text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.ai_studio_daily_report_submit(uuid, date, uuid[], text, text, text, text, text, text, jsonb) to authenticated;

-- ---- 4. HR gives an AI Studio employee a task ----
create or replace function public.ai_studio_hr_assign(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_desc text := nullif(btrim(coalesce(p ->> 'description', '')), '');
  v_req text := coalesce(p ->> 'clientRequestId', '');
  v_due date;
  v_by text;
  v_lead uuid;
  v_project uuid;
  a public.profiles;
  t public.ai_studio_tasks;
begin
  if not private.ai_studio_hr_access() then
    raise exception 'FORBIDDEN: Only the HR employees the Super Admin named, and the Super Admin, can assign tasks here.' using errcode = '42501';
  end if;
  if v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if length(v_title) < 1 or length(v_title) > 200 then raise exception 'VALIDATION_ERROR: Enter the task title (up to 200 characters).' using errcode = 'P0001'; end if;
  if length(coalesce(v_desc, '')) > 4000 then raise exception 'VALIDATION_ERROR: The description can have at most 4000 characters.' using errcode = 'P0001'; end if;
  begin v_due := nullif(p ->> 'dueDate', '')::date; exception when others then raise exception 'VALIDATION_ERROR: Enter the deadline as a date.' using errcode = 'P0001'; end;
  if v_due is null then raise exception 'VALIDATION_ERROR: Choose the deadline.' using errcode = 'P0001'; end if;
  if v_due < private.ai_studio_today() then raise exception 'VALIDATION_ERROR: The deadline cannot be in the past.' using errcode = 'P0001'; end if;
  begin select * into a from public.profiles where id = nullif(p ->> 'assigneeId', '')::uuid; exception when invalid_text_representation then a := null; end;
  if a.id is null or a.status <> 'ACTIVE' or a.department_id is distinct from private.ai_studio_department() or a.role not in ('TEAM_HEAD', 'TEAM_MEMBER') then
    raise exception 'VALIDATION_ERROR: Choose an active Team Lead or Team Member of AI Studio.' using errcode = 'P0001';
  end if;
  -- a second click (or a retry) with the same key returns the first task
  perform pg_advisory_xact_lock(hashtextextended('ai_studio_task_create:' || v_me::text || ':' || v_req, 0));
  select * into t from public.ai_studio_tasks where assigned_by = v_me and client_request_id = v_req;
  if t.id is not null then return jsonb_build_object('id', t.id, 'title', t.title, 'dueDate', t.due_date, 'duplicate', true); end if;

  -- every task belongs to a project: HR's tasks are kept in one of their own, so nobody is added to a development project
  insert into public.ai_studio_projects (name, description, created_by) values ('HR Tasks', 'Tasks given by HR from Daily Report Reviews.', v_me) on conflict do nothing;
  select id into v_project from public.ai_studio_projects where lower(btrim(name)) = 'hr tasks';
  v_lead := case when a.role = 'TEAM_MEMBER' then private.direct_lead_of(a.id) end;
  insert into public.ai_studio_tasks (project_id, title, description, assigned_by, assignee_id, due_date, assignee_lead_id, assignee_team_id, client_request_id)
  values (v_project, v_title, v_desc, v_me, a.id, v_due, v_lead, a.team_id, v_req) returning * into t;
  select full_name into v_by from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, details)
  values (t.id, v_me, v_by, 'ASSIGNED', 'ASSIGNED', 0, jsonb_build_object('assignmentType', t.assignment_type, 'assignee', a.full_name,
          'assigneeTeam', private.ai_studio_team_label(v_lead), 'priority', t.priority, 'dueDate', t.due_date));
  perform private.write_audit('AI_STUDIO_TASK_ASSIGNED', 'ai_studio_task', t.id, a.department_id, a.team_id,
    jsonb_build_object('assignee', a.id, 'project', v_project, 'title', v_title, 'assignmentType', t.assignment_type, 'assigneeLead', v_lead, 'by', 'HR'));
  perform private.notify(a.id, 'AI_STUDIO_TASK_ASSIGNED', format('New task: %s', v_title), format('Assigned by %s (HR) · due %s', v_by, to_char(v_due, 'DD Mon')), 'ai_studio_task', t.id);
  if v_lead is not null then
    perform private.notify(v_lead, 'AI_STUDIO_TASK_ASSIGNED_TEAM', format('%s got a task: %s', a.full_name, v_title), format('Assigned by %s (HR)', v_by), 'ai_studio_task', t.id);
  end if;
  return jsonb_build_object('id', t.id, 'title', t.title, 'dueDate', t.due_date, 'duplicate', false);
end $$;
revoke all on function public.ai_studio_hr_assign(jsonb) from public, anon;
grant execute on function public.ai_studio_hr_assign(jsonb) to authenticated;

notify pgrst, 'reload schema';

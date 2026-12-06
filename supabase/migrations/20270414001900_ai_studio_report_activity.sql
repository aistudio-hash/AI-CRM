-- AI Studio developer management, Phase 7a: the daily report shows every kind of work recorded on the person's tasks, each labelled
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §19; the owner's decision D1: the approval chain is kept as it is).
--
-- Until now a consolidated daily report (20270219000100) referenced only the person's PROGRESS entries of the day. Since Phases 2 to 6 much
-- of the work is recorded as other history entries: stage moves, code review submissions, test results, QA decisions, blockers raised and
-- resolved, handovers, reopening, contributions. They now appear in the report's work in the same way, each with its kind, so a review is
-- never shown as finished code. Nothing is added that was not recorded, and the entries stay the person's own (author = the person).
--
-- Changed (each is a copy of its latest definition with only the marked lines changed):
--   private.ai_studio_report_work (20270219000100): the kinds of a draft's entries; each entry carries its kind and stages
--   private.ai_studio_work_summary (20270219000100): "byKind" added (every earlier key unchanged)
--   public.ai_studio_daily_report_options (20270219000100): "updatesOnDate" counts the same kinds
--   public.ai_studio_daily_report_save (20270308000100): the entries a submitted report references are the same kinds
-- Unchanged: a submitted report shows exactly the entries it referenced when submitted (an older report: progress entries only); the
-- approval chain, the word limits, who reads.
--
-- The preview and the submission use the same list (private.ai_studio_report_entry_kinds), so the "your tasks were updated" check keeps
-- comparing like with like. Safe to run twice: create or replace only. No data is changed.
--
-- Rollback: run the four functions above again from their migrations (20270219000100, then 20270308000100); drop
-- private.ai_studio_report_entry_kinds().

-- the kinds of history entry that are work for the daily report (not: ASSIGNED, EDITED, REASSIGNED, CANCELLED, which record changes to
-- the task rather than work on it)
create or replace function private.ai_studio_report_entry_kinds()
returns text[] language sql immutable set search_path = '' as $$
  select array['PROGRESS', 'STAGE', 'REVIEW', 'TEST', 'QA', 'BLOCKER', 'HANDOVER', 'REOPENED', 'CONTRIBUTION']
$$;
revoke all on function private.ai_studio_report_entry_kinds() from public, anon;
grant execute on function private.ai_studio_report_entry_kinds() to authenticated, service_role;

-- 20270219000100, changed where it reads the entries (20270414001900)
create or replace function private.ai_studio_report_work(p_report uuid, p_author uuid, p_date date, p_tasks uuid[], p_frozen boolean, p_until timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with sel as (
    select t.*, x.ord from unnest(coalesce(p_tasks, '{}'::uuid[])) with ordinality as x(id, ord) join public.ai_studio_tasks t on t.id = x.id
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
      'entries', coalesce(e.entries, '[]'::jsonb),
      'noUpdate', e.entries is null,
      -- the state the day ended with (the last entry of the day, else the task's state at the end of that day)
      'status', coalesce(lst.status, st.status, 'ASSIGNED'), 'progress', coalesce(lst.progress, st.progress, 0),
      'progressBefore', bef.progress,
      'completedAt', dn.created_at,
      'links', coalesce(lk.links, '[]'::jsonb),
      'currentStatus', s.status, 'currentProgress', s.progress) as item
      from sel s
      join public.ai_studio_projects pr on pr.id = s.project_id
      left join public.profiles b on b.id = s.assigned_by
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

-- 20270219000100, with "byKind" (20270414001900)
create or replace function private.ai_studio_work_summary(p_work jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'projects', (select count(distinct w ->> 'projectId') from jsonb_array_elements(p_work) w),
    'tasks', jsonb_array_length(p_work),
    'completed', (select count(*) from jsonb_array_elements(p_work) w where w ->> 'completedAt' is not null),
    'inProgress', (select count(*) from jsonb_array_elements(p_work) w where w ->> 'completedAt' is null and w ->> 'status' = 'IN_PROGRESS'),
    'onHold', (select count(*) from jsonb_array_elements(p_work) w where w ->> 'completedAt' is null and w ->> 'status' = 'ON_HOLD'),
    'crossTeam', (select count(*) from jsonb_array_elements(p_work) w where (w ->> 'crossTeam')::boolean),
    'updates', (select coalesce(sum(jsonb_array_length(w -> 'entries')), 0) from jsonb_array_elements(p_work) w),
    'links', (select count(distinct l #>> '{}') from jsonb_array_elements(p_work) w, jsonb_array_elements(w -> 'links') l),
    'withoutUpdate', (select count(*) from jsonb_array_elements(p_work) w where (w ->> 'noUpdate')::boolean),
    -- 20270414001900: the entries by kind (an entry of an older report without a kind is a progress update)
    'byKind', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select coalesce(e ->> 'kind', 'PROGRESS') k, count(*) n
                 from jsonb_array_elements(p_work) w, jsonb_array_elements(w -> 'entries') e group by 1) x))
$$;
revoke all on function private.ai_studio_work_summary(jsonb) from public, anon;
grant execute on function private.ai_studio_work_summary(jsonb) to authenticated, service_role;

-- 20270219000100, counting every kind (20270414001900)
create or replace function public.ai_studio_daily_report_options(p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform private.ai_studio_require(array['LEAD', 'MEMBER']);
  perform private.ai_studio_check_date(p_date);
  return jsonb_build_object(
    'date', p_date,
    'existingReportId', (select r.id from public.ai_studio_daily_reports r where r.author_id = v_me and r.report_date = p_date and r.project_id is null),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'projectId', t.project_id, 'projectName', pr.name, 'status', t.status, 'progress', t.progress,
        'crossTeam', private.ai_studio_cross_team(t.assigned_by, v_me), 'assignedByName', b.full_name,
        'updatesOnDate', (select count(*) from public.ai_studio_task_updates u where u.task_id = t.id and u.kind = any (private.ai_studio_report_entry_kinds()) and u.author_id = v_me
                             and (u.created_at at time zone 'Asia/Kolkata')::date = p_date))
        order by pr.name, (t.status = 'COMPLETED'), t.due_date nulls last, t.created_at desc)
      from public.ai_studio_tasks t join public.ai_studio_projects pr on pr.id = t.project_id left join public.profiles b on b.id = t.assigned_by
      where private.ai_studio_eligible_task(t, v_me, p_date)), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_daily_report_options(date) from public, anon;
grant execute on function public.ai_studio_daily_report_options(date) to authenticated;

-- 20270308000100, referencing every kind (20270414001900)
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
  -- the entries the report would reference: my entries of that day on the chosen tasks (20270414001900: every kind of work, not only progress)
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

  -- the chosen tasks (only references)
  delete from public.ai_studio_report_tasks where report_id = r.id and not (task_id = any (v_ids));
  insert into public.ai_studio_report_tasks (report_id, task_id, position)
  select r.id, x, o::smallint from unnest(v_ids) with ordinality as u(x, o)
  on conflict (report_id, task_id) do update set position = excluded.position;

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

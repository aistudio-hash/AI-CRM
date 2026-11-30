-- =============================================================================
-- Daily Report: Submit works again, Work Pending up to 150 words (docs/DAILY_REPORT_FIELDS.md, "Submit fix"). Run after 20270318000100.
-- Safe to run twice; no temp tables; nothing is deleted; no column changes meaning; existing reports are not changed.
--
-- The bug: the Daily Report form of the Reports menu always CREATES a report and then submits it. Submit saves the draft first, so a submission that
-- was refused (no Team Lead yet, a network error, the page closed) or a "Save as draft" left a draft for that date. When the person opened the form
-- again (a new page, the next login) every Submit was refused with "You already have a report for this date", so Submit never worked again.
--
-- 1. public.work_report_save: a new report for a date where the author's own DRAFT already exists continues that draft (it is updated, never
--    duplicated). Two saves at once (a double click, a network retry) are serialised by an advisory lock on the author and the date, so only one
--    report is ever made. A report for that date that is already submitted, approved or sent back gets a clear message instead.
-- 2. private.report_word_max: Work Pending can have up to 150 words (was 100), for every department's daily report. Work Completed stays 10 to 150
--    words and the Additional Note 50 words.
-- 3. private.clean_task_report: the Additional Note of a work report is limited in words (50), not also to 500 characters (a 50-word note with
--    long words was refused although its counter was green). Each field stays under 4000 characters.
-- 4. public.work_reports_context: a Team Member's form names the Team Lead the report really goes to (private.direct_lead_of, the same as
--    work_report_submit), not every Team Lead of the team, so a member without an assigned Team Lead is told so before submitting.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Saving a work report continues the author's own draft for that date
-- ---------------------------------------------------------------------------
-- (copy of 20261221000100, changed where marked 20270319000100)
create or replace function public.work_report_save(
  p_id uuid, p_title text, p_report_date date, p_period_type text, p_period_start date, p_period_end date, p_content jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.profiles;
  r public.work_reports;
  v_kind text := private.report_kind_of(private.report_level());
  v_title text := btrim(coalesce(p_title, ''));
  v_content jsonb;
  v_today date := private.office_today();
  v_status_label text;
begin
  if v_kind is null then
    raise exception 'FORBIDDEN: Reports are written by team members, team leads and department heads.' using errcode = '42501';
  end if;
  select * into a from public.profiles where id = auth.uid();
  if length(v_title) < 3 or length(v_title) > 200 then
    raise exception 'VALIDATION_ERROR: Enter a report title (3 to 200 characters).' using errcode = 'P0001';
  end if;
  if p_report_date is null then
    raise exception 'VALIDATION_ERROR: Choose the report date.' using errcode = 'P0001';
  end if;
  -- a daily report: the report date (today by default; up to 60 days back, never a future day)
  if p_report_date > v_today + 1 then
    raise exception 'VALIDATION_ERROR: The report date cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_report_date < v_today - 60 then
    raise exception 'VALIDATION_ERROR: Choose a report date within the last 60 days.' using errcode = 'P0001';
  end if;

  if p_id is null then
    -- (20270319000100) one report per person and day, even with two saves at the same moment (a double click, a retried request)
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('work_report:' || a.id::text || ':' || p_report_date::text, 0));
    select * into r from public.work_reports
     where author_id = a.id and report_date = p_report_date and status <> 'REJECTED'
     order by created_at desc limit 1 for update;
    if r.id is not null then
      if r.status = 'DRAFT' then
        -- (20270319000100) the author's own draft for that date (saved earlier, or left by a submission that was refused): continue it
        p_id := r.id;
      elsif r.status = 'REVISION_REQUIRED' then
        raise exception 'CONFLICT: Your report for % was sent back for revision. Open it from My Reports, correct it and resubmit it.',
          to_char(p_report_date, 'DD Mon YYYY') using errcode = 'P0001';
      else
        v_status_label := case r.status when 'APPROVED' then 'it is approved' when 'SUBMITTED' then 'it is waiting for approval'
                                        else 'it was already submitted' end;
        raise exception 'CONFLICT: You already submitted your report for % (%). Open it from My Reports.',
          to_char(p_report_date, 'DD Mon YYYY'), v_status_label using errcode = 'P0001';
      end if;
    end if;
  end if;

  if p_id is null then
    v_content := private.clean_task_report(p_content, null);
    insert into public.work_reports (kind, author_id, author_name, author_designation, department_id, team_id, title, report_date,
                                     period_type, period_start, period_end, content)
    values (v_kind, a.id, a.full_name, nullif(a."position", ''), private.base_department(a.department_id),
            case when v_kind = 'DEPARTMENT_HEAD' then null else a.team_id end,
            v_title, p_report_date, 'DAILY', p_report_date, p_report_date, v_content)
    returning * into r;
    perform private.report_event(r.id, 'CREATED', null, 'DRAFT', null, r.revision);
  else
    select * into r from public.work_reports where id = p_id and author_id = auth.uid() for update;
    if r.id is null then
      raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
    end if;
    if r.status not in ('DRAFT', 'REVISION_REQUIRED') then
      raise exception 'CONFLICT: This report was already submitted and cannot be edited.' using errcode = 'P0001';
    end if;
    if p_report_date <> r.report_date then
      -- (20270319000100) moving a report to another date takes the same lock as a new report on that date
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('work_report:' || a.id::text || ':' || p_report_date::text, 0));
      if private.report_date_taken(a.id, p_report_date, r.id) then
        raise exception 'CONFLICT: You already have a report for this date. Open it from My Reports.' using errcode = 'P0001';
      end if;
    end if;
    v_content := private.clean_task_report(p_content, r.content);
    update public.work_reports
       set title = v_title, report_date = p_report_date, period_type = 'DAILY',
           period_start = p_report_date, period_end = p_report_date, content = v_content, updated_at = now()
     where id = p_id returning * into r;
  end if;
  return private.report_json(r, true);
end $$;
revoke all on function public.work_report_save(uuid, text, date, text, date, date, jsonb) from public, anon;
grant execute on function public.work_report_save(uuid, text, date, text, date, date, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Work Pending: up to 150 words, every department
-- ---------------------------------------------------------------------------
-- (copy of 20270312000100, changed where marked 20270319000100)
create or replace function private.report_word_max(p_completed text, p_pending text, p_note text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  n integer;
begin
  n := private.word_count(p_completed);
  if n > 150 then raise exception 'VALIDATION_ERROR: Work Completed can have at most 150 words (now %).', n using errcode = 'P0001'; end if;
  n := private.word_count(p_pending);
  if n > 150 then raise exception 'VALIDATION_ERROR: Work Pending can have at most 150 words (now %).', n using errcode = 'P0001'; end if;  -- (20270319000100) was 100
  n := private.word_count(p_note);
  if n > 50 then raise exception 'VALIDATION_ERROR: The Additional Note can have at most 50 words (now %).', n using errcode = 'P0001'; end if;
end $$;
revoke all on function private.report_word_max(text, text, text) from public, anon;
grant execute on function private.report_word_max(text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The work report's Additional Note: 50 words (no separate 500-character limit)
-- ---------------------------------------------------------------------------
-- (copy of 20270312000100, changed where marked 20270319000100)
create or replace function private.clean_task_report(p_content jsonb, p_old jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_assigned uuid[] := '{}';
  v_completed uuid[] := '{}';
  v_item jsonb;
  v_id uuid;
  v_key text;
  v_a jsonb;
  v_c jsonb;
  v_bad text;
  v_remarks text;
  v_work text;
  v_pending text;
  v_out jsonb := '{}'::jsonb;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    p_content := '{}'::jsonb;
  end if;
  foreach v_key in array array['assignedTasks', 'completedTasks'] loop
    if jsonb_typeof(p_content -> v_key) = 'array' then
      for v_item in select * from jsonb_array_elements(p_content -> v_key) loop
        begin
          v_id := case when jsonb_typeof(v_item) = 'object' then (v_item ->> 'id')::uuid else (v_item #>> '{}')::uuid end;
        exception when others then
          raise exception 'VALIDATION_ERROR: Choose the tasks from your task list.' using errcode = 'P0001';
        end;
        if v_key = 'assignedTasks' then
          if not (v_id = any(v_assigned)) then v_assigned := v_assigned || v_id; end if;
        else
          if not (v_id = any(v_completed)) then v_completed := v_completed || v_id; end if;
        end if;
      end loop;
    elsif p_content -> v_key is not null and jsonb_typeof(p_content -> v_key) <> 'null' then
      raise exception 'VALIDATION_ERROR: Choose the tasks from your task list.' using errcode = 'P0001';
    end if;
  end loop;
  if coalesce(array_length(v_assigned, 1), 0) > 100 or coalesce(array_length(v_completed, 1), 0) > 100 then
    raise exception 'VALIDATION_ERROR: Choose at most 100 tasks.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_assigned) t (id) where not exists (select 1 from public.work_tasks w where w.id = t.id and w.assignee_id = auth.uid())) then
    raise exception 'VALIDATION_ERROR: You can only report on tasks that were assigned to you.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_completed) c (id) where not (c.id = any(v_assigned))) then
    raise exception 'VALIDATION_ERROR: A completed task must be one of your assigned tasks.' using errcode = 'P0001';
  end if;
  select w.title into v_bad from public.work_tasks w where w.id = any(v_completed) and w.status <> 'COMPLETED' order by w.title limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_ERROR: "%" is not marked completed in your tasks yet. Update the task first.', left(v_bad, 80) using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title, 'status', w.status, 'priority', w.priority, 'dueDate', w.due_date) order by w.created_at, w.id), '[]'::jsonb)
    into v_a from public.work_tasks w where w.id = any(v_assigned);
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title, 'status', w.status, 'completedAt', w.completed_at) order by w.created_at, w.id), '[]'::jsonb)
    into v_c from public.work_tasks w where w.id = any(v_completed);
  v_remarks := nullif(btrim(coalesce(p_content ->> 'remarks', '')), '');
  -- (20270319000100) the note is limited to 50 words (private.report_word_max below), and like the other fields to 4000 characters
  if v_remarks is not null and length(v_remarks) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep each field under 4000 characters.' using errcode = 'P0001';
  end if;
  -- (20270312000100) the daily report's three fields: Work Completed, Work Pending, Additional Note (remarks), each within its word limit on every save
  -- (Work Completed's minimum is checked on submission, so a draft may be short)
  v_work := nullif(btrim(coalesce(p_content ->> 'workCompleted', '')), '');
  v_pending := nullif(btrim(coalesce(p_content ->> 'pendingWork', '')), '');
  if length(coalesce(v_work, '')) > 4000 or length(coalesce(v_pending, '')) > 4000 then
    raise exception 'VALIDATION_ERROR: Keep each field under 4000 characters.' using errcode = 'P0001';
  end if;
  perform private.report_word_max(v_work, v_pending, v_remarks);
  -- the sections of an older long-form report stay as they were
  if p_old is not null and jsonb_typeof(p_old) = 'object' then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_out from jsonb_each(p_old) e (k, v)
     where k not in ('assignedTasks', 'completedTasks', 'remarks', 'workCompleted', 'pendingWork');  -- (20270312000100) the form sends these two now
  end if;
  v_out := v_out || jsonb_build_object('assignedTasks', v_a, 'completedTasks', v_c);
  if v_remarks is not null then
    v_out := v_out || jsonb_build_object('remarks', v_remarks);
  end if;
  if v_work is not null then v_out := v_out || jsonb_build_object('workCompleted', v_work); end if;      -- (20270312000100)
  if v_pending is not null then v_out := v_out || jsonb_build_object('pendingWork', v_pending); end if;
  return v_out;
end $$;
revoke all on function private.clean_task_report(jsonb, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The form names the reviewer the report really goes to
-- ---------------------------------------------------------------------------
-- (copy of 20261230000200, changed where marked 20270319000100)
create or replace function public.work_reports_context()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_level text := private.report_level();
  v_kind text := private.report_kind_of(private.report_level());
  me public.profiles;
  v_pending int := 0;
  v_member_pending int := 0;
  v_revision int := 0;
  v_weekly int := 0;
  v_to jsonb := '[]'::jsonb;
begin
  if v_level is null then
    raise exception 'FORBIDDEN: Reports are not available for this account.' using errcode = '42501';
  end if;
  select * into me from public.profiles where id = auth.uid();
  if v_kind is not null then
    select count(*) into v_revision from public.work_reports x where x.author_id = me.id and x.status = 'REVISION_REQUIRED';
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name), '[]'::jsonb) into v_to
      from public.profiles p
     -- (20270319000100) a Team Member's report goes to their own Team Lead only (private.direct_lead_of, as work_report_submit routes it): the form
     -- named every Team Lead of the team, and said nothing when a team with two leads had none set for the member, whose Submit was then refused
     where (v_kind = 'MEMBER' and p.id = private.direct_lead_of(me.id))
        or p.id in (select private.report_reviewer_ids(v_kind, private.base_department(me.department_id), me.team_id) where v_kind not in ('DEPARTMENT_HEAD', 'MEMBER'))
        or p.id in (select private.head_report_reviewer_ids(a.department_id, a.head_division) from private.assigner_department(null) a where v_kind = 'DEPARTMENT_HEAD');
  end if;
  if v_level = 'TEAM_LEAD' then
    select count(*) into v_pending from public.work_reports x where x.kind = 'MEMBER' and x.team_id = me.team_id and x.status in ('SUBMITTED', 'UNDER_REVIEW');
  elsif v_level = 'DEPARTMENT_HEAD' then
    select count(*) into v_pending from public.work_reports x where x.kind = 'TEAM_LEAD' and x.department_id = private.base_department(me.department_id)
       and x.status in ('SUBMITTED', 'UNDER_REVIEW') and private.head_covers(me.id, x.department_id, x.team_id);
    select count(*) into v_member_pending from public.work_reports x where x.kind = 'MEMBER' and x.department_id = private.base_department(me.department_id)
       and x.status = 'PENDING_DEPARTMENT_HEAD' and x.tl_status = 'APPROVED' and private.head_covers(me.id, x.department_id, x.team_id);
    -- a weekly report the Operations Head sent back
    select count(*) into v_weekly from public.work_report_packages k where k.status = 'REVISION_REQUIRED' and me.id in (select private.weekly_scope_heads(k.department_id, k.division));
  elsif v_level in ('OPERATIONS_HEAD', 'SUPER_ADMIN') then
    select count(*) into v_pending from public.work_reports x where x.kind = 'DEPARTMENT_HEAD' and x.status in ('SUBMITTED', 'UNDER_REVIEW')
       and (v_level = 'SUPER_ADMIN' or me.id in (select private.report_oh_ids(x)));
    select count(*) into v_weekly from public.work_report_packages k where k.status = 'PENDING_OPERATIONS_HEAD'
       and (v_level = 'SUPER_ADMIN' or me.id in (select private.weekly_reviewer_ids(k.department_id, k.division)));
  end if;
  return jsonb_build_object('level', v_level, 'canWrite', v_kind is not null, 'reportsTo', v_to,
    'pendingReview', v_pending + v_member_pending, 'pendingLeadReports', v_pending, 'pendingMemberApprovals', v_member_pending,
    'weeklyPending', v_weekly, 'needsRevision', v_revision, 'badge', v_pending + v_member_pending + v_revision + v_weekly,
    'team', (select t.name from public.teams t where t.id = me.team_id), 'name', me.full_name);
end $$;
revoke all on function public.work_reports_context() from public, anon;
grant execute on function public.work_reports_context() to authenticated;

notify pgrst, 'reload schema';

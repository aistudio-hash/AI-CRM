-- AI Studio developer management, Phase 7c: the daily report includes the person's ticket work of the day
-- (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §19; the owner's decisions D1, the approval chain is kept, and D8, the Managing
-- Director reads counts only, never ticket titles or references).
--
-- A developer records the work on a ticket of the Developers team as a progress update (dev_bug_events, kind PROGRESS, written by
-- bug_progress_add). Until now that work never reached their daily report. Now:
--   * the person's own ticket progress updates of the report day join the report by themselves (nothing to pick; they are the person's work
--     and nobody else's); the form shows them in the preview;
--   * who reads what: a reader who is on the Developers team (private.is_developer, the rule of the Bugs section) reads each update's ticket
--     reference, the status it moved to and the person's own note; every other reader (a Team Lead who is not a developer, the Managing
--     Director, HR) reads only how many updates on how many tickets. Nothing else of a ticket is shown: not its title, not its reporter, not
--     other people's comments;
--   * the submitted report references exactly the updates shown (ai_studio_report_ticket_events) and the "your tasks were updated" check
--     covers them too: each update gets a stable identifier (dev_bug_events.uid) that the preview lists with the task entries.
--
-- Added: dev_bug_events.uid (a random identifier per row, filled for every row; nothing else of a row changes), the indexes
-- dev_bug_events_uid_uidx and dev_bug_events_actor_progress_idx (a person's progress updates by time); the table
-- ai_studio_report_ticket_events (row-level security on, no grants: read only through the functions below);
-- private.ai_studio_report_ticket_events, private.ai_studio_report_tickets_view.
-- Changed (each a copy of its latest definition with only the marked lines changed):
--   public.ai_studio_daily_report_preview (20270219000100): "tickets"; the ticket updates' identifiers in "updateIds"
--   public.ai_studio_daily_report_options (20270415002000): "ticketUpdatesOnDate"
--   public.ai_studio_daily_report_save (20270415002000): references the ticket updates, compares them, a report of ticket work only may be submitted
--   private.ai_studio_report_detail (20270302000100): "tickets", as the reader may read them
-- Unchanged: the approval chain, the word limits, who reads a report, the Bugs section and its rules.
--
-- Safe to run twice: add column / create ... if not exists, create or replace only. No data is changed or deleted (the new column is filled
-- with new random identifiers). Adding the column rewrites dev_bug_events once (a short lock; the table holds the tickets' history).
--
-- Rollback: run the four functions above again from their migrations; drop the two new functions and the table
-- ai_studio_report_ticket_events (it only holds references). The column and the indexes can stay.

alter table public.dev_bug_events add column if not exists uid uuid not null default gen_random_uuid();
create unique index if not exists dev_bug_events_uid_uidx on public.dev_bug_events (uid);
create index if not exists dev_bug_events_actor_progress_idx on public.dev_bug_events (actor_id, created_at) where kind = 'PROGRESS';

create table if not exists public.ai_studio_report_ticket_events (
  report_id uuid not null references public.ai_studio_daily_reports (id) on delete cascade,
  event_id bigint not null references public.dev_bug_events (id) on delete cascade,
  primary key (report_id, event_id)
);
create index if not exists ai_studio_report_ticket_events_event_idx on public.ai_studio_report_ticket_events (event_id);
alter table public.ai_studio_report_ticket_events enable row level security;
revoke all on public.ai_studio_report_ticket_events from public, anon, authenticated;

-- the ticket updates of a report: the ones it references once submitted, else the person's progress updates of that day (Indian time) up to p_until.
-- Everything is returned here; what a reader may read is decided by private.ai_studio_report_tickets_view.
create or replace function private.ai_studio_report_ticket_events(p_report uuid, p_author uuid, p_date date, p_frozen boolean, p_until timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.uid, 'at', e.created_at, 'bugId', b.id, 'reference', b.reference, 'note', e.note,
           'statusFrom', e.data ->> 'statusFrom', 'statusTo', e.data ->> 'statusTo', 'progress', (e.data ->> 'progressTo')::integer) order by e.id), '[]'::jsonb)
    from public.dev_bug_events e join public.dev_bugs b on b.id = e.bug_id
   where case when p_frozen then exists (select 1 from public.ai_studio_report_ticket_events re where re.report_id = p_report and re.event_id = e.id)
              else e.actor_id = p_author and e.kind = 'PROGRESS'
                   and e.created_at >= (p_date::timestamp at time zone 'Asia/Kolkata') and e.created_at < ((p_date + 1)::timestamp at time zone 'Asia/Kolkata')
                   and e.created_at <= p_until end
$$;
revoke all on function private.ai_studio_report_ticket_events(uuid, uuid, date, boolean, timestamptz) from public, anon;
grant execute on function private.ai_studio_report_ticket_events(uuid, uuid, date, boolean, timestamptz) to authenticated, service_role;

-- what the caller may read of them: a developer (the Bugs section's rule) the reference, the status and the note; anyone else the counts (D8)
create or replace function private.ai_studio_report_tickets_view(p_events jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'updates', jsonb_array_length(p_events),
    'tickets', (select count(distinct x ->> 'bugId') from jsonb_array_elements(p_events) x),
    'visible', private.is_developer(auth.uid()),
    'entries', case when private.is_developer(auth.uid()) then
                 coalesce((select jsonb_agg(x - 'bugId' order by o) from jsonb_array_elements(p_events) with ordinality a(x, o)), '[]'::jsonb)
               else '[]'::jsonb end)
$$;
revoke all on function private.ai_studio_report_tickets_view(jsonb) from public, anon;
grant execute on function private.ai_studio_report_tickets_view(jsonb) to authenticated, service_role;

-- 20270219000100, with the person's ticket updates of the day (20270415002100)
create or replace function public.ai_studio_daily_report_preview(p_date date, p_tasks uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_ids uuid[];
  v_work jsonb;
  v_tickets jsonb;
begin
  perform private.ai_studio_require(array['LEAD', 'MEMBER']);
  perform private.ai_studio_check_date(p_date);
  v_ids := private.ai_studio_checked_tasks(p_tasks, v_me, p_date);
  v_work := private.ai_studio_report_work(null, v_me, p_date, v_ids, false, now());
  v_tickets := private.ai_studio_report_ticket_events(null, v_me, p_date, false, now());
  return jsonb_build_object('date', p_date, 'work', v_work, 'summary', private.ai_studio_work_summary(v_work),
    'tickets', private.ai_studio_report_tickets_view(v_tickets),
    -- what the submission compares: the task entries, then the ticket updates (20270415002100)
    'updateIds', coalesce((select jsonb_agg(e ->> 'id') from jsonb_array_elements(v_work) w, jsonb_array_elements(w -> 'entries') e), '[]'::jsonb)
                 || coalesce((select jsonb_agg(x ->> 'id') from jsonb_array_elements(v_tickets) x), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_daily_report_preview(date, uuid[]) from public, anon;
grant execute on function public.ai_studio_daily_report_preview(date, uuid[]) to authenticated;

-- 20270415002000, with the count of the person's ticket updates of that day (20270415002100)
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
         or t.id = any (v_helped)), '[]'::jsonb),
    -- 20270415002100: the person's ticket updates of that day (they join the report by themselves; the form shows them in the preview)
    'ticketUpdatesOnDate', jsonb_array_length(private.ai_studio_report_ticket_events(null, v_me, p_date, false, now())));
end $$;
revoke all on function public.ai_studio_daily_report_options(date) from public, anon;
grant execute on function public.ai_studio_daily_report_options(date) to authenticated;

-- 20270415002000, with the person's ticket updates of the day (20270415002100)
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
  -- 20270415002100: the person's ticket updates of that day
  v_tickets jsonb;
  v_ticket_uids uuid[];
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
  v_tickets := private.ai_studio_report_ticket_events(null, v_me, p_date, false, now());
  v_ticket_uids := array(select (x ->> 'id')::uuid from jsonb_array_elements(v_tickets) x);
  if p_submit and v_completed is null and cardinality(v_updates) = 0 and cardinality(v_ticket_uids) = 0 then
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
    -- 20270415002100: the entries shown in the preview are the task entries and the ticket updates
    if p_expected is not null and not (p_expected @> (v_updates || v_ticket_uids) and (v_updates || v_ticket_uids) @> p_expected) then
      raise exception 'CONFLICT: Your tasks were updated while you were preparing this report. Review the refreshed report and submit again.' using errcode = 'P0001';
    end if;
    -- fix the report's content: exactly these history entries
    delete from public.ai_studio_report_task_updates where report_id = r.id;
    insert into public.ai_studio_report_task_updates (report_id, task_id, update_id)
    select r.id, u.task_id, u.id from public.ai_studio_task_updates u where u.id = any (v_updates);
    -- 20270415002100: and exactly these ticket updates
    delete from public.ai_studio_report_ticket_events where report_id = r.id;
    insert into public.ai_studio_report_ticket_events (report_id, event_id)
    select r.id, e.id from public.dev_bug_events e where e.uid = any (v_ticket_uids)
    on conflict do nothing;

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
      jsonb_build_object('date', r.report_date, 'revision', r.revision, 'tasks', to_jsonb(v_ids), 'updates', to_jsonb(v_updates), 'ticketUpdates', cardinality(v_ticket_uids)));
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

-- 20270302000100, with the report's ticket work (20270415002100)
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

notify pgrst, 'reload schema';

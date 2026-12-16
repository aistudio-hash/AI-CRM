-- =============================================================================
-- AI Studio daily reports go straight to HR (Payal and Simran). AI Studio only: no other department's reporting changes.
-- Run after 20270505000300. Additive and safe to run twice; no temporary tables; nothing is deleted; no column changes meaning.
--
-- 1. HR viewers: Payal Chinchghare and Simran Kumari are named in ai_studio_hr_viewers (each only when exactly one active HR member has that
--    name, so nobody else is added by mistake). The Super Admin can still add or remove viewers on the page as before.
-- 2. A Team Lead's own daily report no longer waits for the Department Head: on submission it is final (APPROVED, approved at submission) and
--    reaches HR at once. Team Lead reports that were waiting for the Department Head become final the same way (history, events kept).
-- 3. A Team Member's report reaches HR at submission (no longer after the Team Lead's approval). The Team Lead keeps seeing and (optionally)
--    reviewing it; the Department Head and the Super Admin keep seeing every report. One report row; nothing is copied per HR person.
-- 4. HR's list (ai_studio_hr_performance) shows every submitted AI Studio report, historical ones included, with its status.
-- =============================================================================

-- 1. both HRs
do $$
declare
  v_name text;
  v_ids uuid[];
begin
  foreach v_name in array array['payal chinchghare', 'simran kumari'] loop
    select array_agg(p.id) into v_ids
      from public.profiles p
     where p.status = 'ACTIVE' and p.role <> 'SUPER_ADMIN' and private.is_hr_staff_profile(p.id)
       and lower(regexp_replace(btrim(coalesce(p.full_name, '')), '\s+', ' ', 'g')) = v_name;
    if coalesce(array_length(v_ids, 1), 0) = 1 then
      insert into public.ai_studio_hr_viewers (profile_id) values (v_ids[1]) on conflict (profile_id) do nothing;
    else
      raise notice 'AI Studio HR reports: % active HR member(s) named %; nobody was added. The Super Admin names the HR viewer.', coalesce(array_length(v_ids, 1), 0), v_name;
    end if;
  end loop;
end $$;

-- 2 and 3. copy of 20270308000100_daily_report_three_fields.sql, changed where marked (20270506000100)
create or replace function private.tg_ai_studio_report_flow()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_pending constant text[] := array['PENDING_TL_APPROVAL', 'PENDING_DH_APPROVAL'];
  v_submitted boolean := new.status = any (v_pending) and (tg_op = 'INSERT' or not (old.status = any (v_pending)));
  v_forward boolean := false;
begin
  if v_submitted and new.description_required and new.project_id is null then
    perform private.ai_studio_check_description(new.work_description);
  end if;
  if new.field_word_limits and new.project_id is null and new.status <> 'DRAFT'
     and (v_submitted or (tg_op = 'UPDATE' and (new.work_completed, new.pending_work, new.remarks) is distinct from (old.work_completed, old.pending_work, old.remarks))) then
    perform private.report_word_limits(new.work_completed, new.pending_work, new.remarks);
  end if;
  if tg_op = 'UPDATE' then
    -- (20270506000100) every submission reaches HR at once, a Team Member's and a Team Lead's; a later approval of an older revision still sends it
    v_forward := v_submitted
              or (new.author_role = 'MEMBER' and ((old.status = 'PENDING_TL_APPROVAL' and new.status in ('PENDING_DH_APPROVAL', 'APPROVED'))
                  or (old.status = 'PENDING_DH_APPROVAL' and new.status = 'APPROVED' and new.tl_reviewed_at is null)));
  end if;
  -- (20270506000100) a Team Lead's own report needs no Department Head approval: final on submission
  if v_submitted and new.author_role = 'LEAD' and new.status = 'PENDING_DH_APPROVAL' then
    new.status := 'APPROVED';
    new.approved_at := now();
  end if;
  if v_submitted and auth.uid() = new.author_id then
    perform private.ai_studio_self_notice(new.author_id, 'AI_STUDIO_REPORT_SUBMITTED_OK', 'Daily report submitted successfully',
      format('%s · sent to HR%s', to_char(new.report_date, 'DD Mon YYYY'),
             case when new.status = 'PENDING_TL_APPROVAL' then ' · your Team Lead can also see it' else '' end), new.id);
  end if;
  if v_forward and new.hr_sent_revision is distinct from new.revision then
    new.hr_sent_at := now();
    new.hr_sent_revision := new.revision;
  end if;
  return new;
end $$;
revoke all on function private.tg_ai_studio_report_flow() from public, anon, authenticated;
drop trigger if exists ai_studio_report_flow on public.ai_studio_daily_reports;
create trigger ai_studio_report_flow before insert or update of status, work_completed, pending_work, remarks on public.ai_studio_daily_reports
  for each row execute function private.tg_ai_studio_report_flow();

-- Team Lead reports still waiting for the Department Head: final now, at their submission time (rows, history and HR sends are kept)
update public.ai_studio_daily_reports
   set status = 'APPROVED', approved_at = coalesce(approved_at, submitted_at, now())
 where author_role = 'LEAD' and status = 'PENDING_DH_APPROVAL';

-- 4. copy of 20270302000100_ai_studio_hr_performance.sql, changed where marked (20270506000100)
create or replace function public.ai_studio_hr_performance(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_to date := coalesce(p_to, private.ai_studio_today());
  v_from date := coalesce(p_from, coalesce(p_to, private.ai_studio_today()) - 29);
  v_dept uuid := private.ai_studio_department();
  v_members jsonb;
  v_leads jsonb;
begin
  if not private.ai_studio_hr_access() then
    raise exception 'FORBIDDEN: AI Studio Performance is open to the HR employees the Super Admin named, and to the Super Admin.' using errcode = '42501';
  end if;
  if v_from > v_to then raise exception 'VALIDATION_ERROR: The start date is after the end date.' using errcode = 'P0001'; end if;
  if v_to - v_from > 92 then raise exception 'VALIDATION_ERROR: Choose a period of at most 93 days.' using errcode = 'P0001'; end if;

  -- the Team Members' reports HR has: sent to HR and still approved (a report returned later by the Department Head is not shown as approved)
  with mr as (
    select r.* from public.ai_studio_daily_reports r
     where r.author_role = 'MEMBER' and r.status <> 'DRAFT' -- (20270506000100) every submitted report, from submission, historical ones too
       and r.report_date between v_from and v_to
  ), x as (
    select r.*, coalesce(r.tl_reviewed_by, r.lead_id) as lead, private.ai_studio_hr_tasks(r::public.ai_studio_daily_reports) as tasks from mr r
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'reportDate', x.report_date, 'memberId', x.author_id, 'memberName', x.author_name,
           'leadId', x.lead, 'leadName', (select l.full_name from public.profiles l where l.id = x.lead), 'teamName', private.ai_studio_team_label(x.lead),
           'tasks', x.tasks,
           'projectIds', (select coalesce(jsonb_agg(distinct t ->> 'projectId'), '[]'::jsonb) from jsonb_array_elements(x.tasks) t where t ->> 'projectId' is not null),
           'description', x.work_description, 'workCompleted', x.work_completed, 'pendingWork', x.pending_work, 'blockers', x.blockers, 'remarks', x.remarks,
           'status', x.status, 'approvalStatus', x.status,
           'approvedBy', (select p.full_name from public.profiles p where p.id = coalesce(x.tl_reviewed_by, x.dh_reviewed_by)),
           'approvedAt', coalesce(x.tl_reviewed_at, x.dh_reviewed_at), 'sentToHrAt', x.hr_sent_at, 'revision', x.revision,
           'completedTasks', (select count(*) from jsonb_array_elements(x.tasks) t where (t ->> 'completed')::boolean),
           'pendingTasks', (select count(*) from jsonb_array_elements(x.tasks) t where not (t ->> 'completed')::boolean))
         order by x.report_date desc, x.author_name), '[]'::jsonb)
    into v_members from x;

  -- the Team Leads' own reports (their team report) with their team's day built from the APPROVED member reports only
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'reportDate', r.report_date, 'leadId', r.author_id, 'leadName', r.author_name, 'teamName', private.ai_studio_team_label(r.author_id),
           'status', r.status, 'sentToHrAt', r.hr_sent_at,
           'description', r.work_description, 'workCompleted', r.work_completed, 'pendingWork', r.pending_work, 'blockers', r.blockers, 'remarks', r.remarks,
           'tasks', private.ai_studio_hr_tasks(r),
           'teamMembers', (select count(*) from public.profiles m where m.status = 'ACTIVE' and m.role = 'TEAM_MEMBER' and m.department_id = v_dept
                             and private.direct_lead_of(m.id) = r.author_id),
           'approvedMemberReports', (select count(*) from jsonb_array_elements(v_members) a where a ->> 'leadId' = r.author_id::text and a ->> 'reportDate' = r.report_date::text),
           'completedTasks', (select coalesce(sum((a ->> 'completedTasks')::int), 0) from jsonb_array_elements(v_members) a
                                where a ->> 'leadId' = r.author_id::text and a ->> 'reportDate' = r.report_date::text),
           'pendingTasks', (select coalesce(sum((a ->> 'pendingTasks')::int), 0) from jsonb_array_elements(v_members) a
                              where a ->> 'leadId' = r.author_id::text and a ->> 'reportDate' = r.report_date::text),
           'projectIds', (select coalesce(jsonb_agg(distinct t ->> 'projectId'), '[]'::jsonb) from jsonb_array_elements(private.ai_studio_hr_tasks(r)) t where t ->> 'projectId' is not null))
         order by r.report_date desc, r.author_name), '[]'::jsonb)
    into v_leads
    from public.ai_studio_daily_reports r
   where r.author_role = 'LEAD' and r.status <> 'DRAFT' and r.report_date between v_from and v_to;

  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    -- teams: every active AI Studio Team Lead with the members who report to them; members without a Team Lead form their own group
    'teams', coalesce((select jsonb_agg(t order by t ->> 'teamName') from (
        select jsonb_build_object('leadId', l.id, 'leadName', l.full_name, 'teamName', private.ai_studio_team_label(l.id),
          'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name) order by pr.name)
                                  from public.ai_studio_project_members pm join public.ai_studio_projects pr on pr.id = pm.project_id where pm.profile_id = l.id), '[]'::jsonb),
          'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.full_name,
                         'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name) order by pr.name)
                                                 from public.ai_studio_project_members pm join public.ai_studio_projects pr on pr.id = pm.project_id where pm.profile_id = m.id), '[]'::jsonb))
                         order by m.full_name)
                       from public.profiles m where m.status = 'ACTIVE' and m.role = 'TEAM_MEMBER' and m.department_id = v_dept and private.direct_lead_of(m.id) = l.id), '[]'::jsonb)) as t
          from public.profiles l where l.status = 'ACTIVE' and l.role = 'TEAM_HEAD' and l.department_id = v_dept
        union all
        select jsonb_build_object('leadId', null, 'leadName', null, 'teamName', private.ai_studio_team_label(null), 'projects', '[]'::jsonb,
          'members', jsonb_agg(jsonb_build_object('id', m.id, 'name', m.full_name,
                         'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name) order by pr.name)
                                                 from public.ai_studio_project_members pm join public.ai_studio_projects pr on pr.id = pm.project_id where pm.profile_id = m.id), '[]'::jsonb))
                         order by m.full_name))
          from public.profiles m where m.status = 'ACTIVE' and m.role = 'TEAM_MEMBER' and m.department_id = v_dept and private.direct_lead_of(m.id) is null
        having count(*) > 0) q), '[]'::jsonb),
    -- projects: who works on each (the Team Leads on it, and every assigned member with their Team Lead)
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'status', pr.status,
          'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'role', case p.role when 'TEAM_HEAD' then 'LEAD' else 'MEMBER' end,
                                   'leadId', case when p.role = 'TEAM_HEAD' then p.id else private.direct_lead_of(p.id) end) order by p.role desc, p.full_name)
                                from public.ai_studio_project_members pm join public.profiles p on p.id = pm.profile_id
                               where pm.project_id = pr.id and p.status = 'ACTIVE' and p.role in ('TEAM_HEAD', 'TEAM_MEMBER')), '[]'::jsonb))
        order by pr.name) from public.ai_studio_projects pr where pr.status <> 'ARCHIVED'), '[]'::jsonb),
    'memberReports', v_members,
    'leadReports', v_leads);
end $$;
revoke all on function public.ai_studio_hr_performance(date, date) from public, anon;
grant execute on function public.ai_studio_hr_performance(date, date) to authenticated;

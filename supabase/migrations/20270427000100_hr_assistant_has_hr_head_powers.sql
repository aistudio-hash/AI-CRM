-- =============================================================================
-- The HR Assistant does everything the HR Head does (owner decision, 10 Dec 2026). The HR Head role stays in the system, unused for now.
--
-- "HR leadership" (private.is_hr_leadership) was the Super Admin or the Department Head of HR. It is now the Super Admin or ANY active member of
-- the HR department who is not an HR Recruiter (Department Head, Team Lead or Team Member; Operations Heads homed in HR excluded). Everything that
-- already asked private.is_hr_leadership() follows: allocating vacancies, company-wide recruitment views, correcting a final decision, HR
-- designations, letter and offer templates, paid-leave settings, office locations.
-- The few functions that named "the Department Head of HR" themselves are changed the same way, and nothing else in them:
--   private.rv_can_decide, private.rv_can_decide_exception, private.can_confirm_probation  (Extend / Not confirm / Hold, internship decisions,
--     exceptions, closing a confirmation)
--   private.tc_can_manage                                                                 (telecaller performance settings)
--   public.hr_career_training                                                             (final placement approval after training)
--   private.notify_hr_leadership, private.tg_application_notify_recruiter,
--   public.recruitment_email_finish                                                       (who is told: vacancy waiting, new application, failed e-mail)
-- Kept on purpose:
--   * nobody (except the Super Admin) changes their own HR designation (public.set_hr_sub_role);
--   * nobody decides their own confirmation (unchanged self-check in the review functions);
--   * HR Recruiters stay out of the HR pages; Super Admin-only actions stay Super Admin-only;
--   * the automatic choice of ONE HR reviewer for a review cycle (private.rv_assign / rv_tell / tc_hr_reviewer, tc_weekly_run) is unchanged.
-- Safe to run twice. Works with the old code (no API change).
-- =============================================================================

-- private.is_hr_leadership: latest definition from 20261222000100_hr_recruiter_role.sql; every non-Recruiter member of HR
create or replace function private.is_hr_leadership()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_super_admin() or exists (select 1 from public.profiles p join public.departments d on d.id = p.department_id
                  where p.id = auth.uid() and p.status = 'ACTIVE' and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and not p.is_operations_head and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') and d.slug = 'hr')
$$;
revoke all on function private.is_hr_leadership() from public, anon;
grant execute on function private.is_hr_leadership() to authenticated, service_role;

-- public.set_hr_sub_role: latest definition from 20261222000500_hr_department_designations.sql; HR changes designations, never their own
create or replace function public.set_hr_sub_role(p_profile uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.profiles;
  v_slug text;
begin
  if not private.is_hr_leadership() then
    raise exception 'FORBIDDEN: Only the Super Admin or HR can change an HR designation.' using errcode = '42501';
  end if;
  if p_profile = auth.uid() and not private.is_super_admin() then
    raise exception 'FORBIDDEN: You cannot change your own HR designation.' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('HR_ASSISTANT', 'HR_RECRUITER') then
    raise exception 'VALIDATION_ERROR: Choose HR Assistant or HR Recruiter.' using errcode = 'P0001';
  end if;
  select * into t from public.profiles where id = p_profile;
  if t.id is null then
    raise exception 'NOT_FOUND: Person not found.' using errcode = 'P0001';
  end if;
  select slug into v_slug from public.departments where id = t.department_id;
  if v_slug is distinct from 'hr' or t.role is distinct from 'TEAM_MEMBER' then
    raise exception 'VALIDATION_ERROR: HR Assistant and HR Recruiter are designations of Team Members of the HR department.' using errcode = 'P0001';
  end if;
  -- the designation record and the sub-role always agree (the trigger above keeps the profile in step)
  update public.employee_personal_details set designation = case p_role when 'HR_RECRUITER' then 'HR Recruiter' else 'HR Assistant' end, updated_at = now() where profile_id = t.id;
  update public.profiles set hr_sub_role = p_role where id = t.id returning * into t;
  perform private.write_audit('HR_SUB_ROLE_SET', 'profile', t.id, t.department_id, t.team_id, jsonb_build_object('hrSubRole', p_role));
  return jsonb_build_object('id', t.id, 'hrSubRole', t.hr_sub_role, 'defaultDashboard', t.default_dashboard);
end $$;
revoke all on function public.set_hr_sub_role(uuid, text) from public, anon;
grant execute on function public.set_hr_sub_role(uuid, text) to authenticated;

-- private.rv_can_decide: latest definition from 20270312000100_employee_review_cycles.sql; plus HR
create or replace function private.rv_can_decide(c public.hr_probation_cycles)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(c.profile_id is distinct from auth.uid() and (
    private.is_super_admin()
    or private.is_hr_leadership()
    or exists (select 1 from public.profiles me join public.departments d on d.id = me.department_id
                where me.id = auth.uid() and me.status = 'ACTIVE' and d.slug = 'hr' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD'))
    or (c.department_id is not null and c.department_id = private.department_hr_scope())), false)
$$;
revoke all on function private.rv_can_decide(public.hr_probation_cycles) from public, anon, authenticated;

-- private.rv_can_decide_exception: latest definition from 20270312000100_employee_review_cycles.sql; plus HR
create or replace function private.rv_can_decide_exception()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_super_admin() or private.is_hr_leadership() or exists (
    select 1 from public.profiles me join public.departments d on d.id = me.department_id
     where me.id = auth.uid() and me.status = 'ACTIVE' and d.slug = 'hr' and me.role = 'DEPARTMENT_HEAD')
$$;
revoke all on function private.rv_can_decide_exception() from public, anon, authenticated;

-- private.can_confirm_probation: latest definition from 20270223000100_department_hr_and_confirmation_email.sql; plus HR (never their own)
create or replace function private.can_confirm_probation(p_cycle uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.hr_probation_cycles c
     where c.id = p_cycle
       and (private.is_super_admin() or (
         c.profile_id is distinct from auth.uid() and (
           private.is_hr_leadership() or exists (
             select 1 from public.profiles me join public.departments d on d.id = me.department_id
              where me.id = auth.uid() and me.status = 'ACTIVE'
                and ((d.slug = 'hr' and me.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD'))
                  or (me.role = 'DEPARTMENT_HEAD' and me.department_id = c.department_id)))
           or (c.department_id is not null and c.department_id = private.department_hr_scope()))))
  )
$$;
revoke all on function private.can_confirm_probation(uuid) from public, anon;
grant execute on function private.can_confirm_probation(uuid) to authenticated, service_role;

-- private.tc_can_manage: latest definition from 20270312000300_telecaller_performance.sql; plus HR
create or replace function private.tc_can_manage(p_department uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.is_super_admin() or private.is_hr_leadership() or exists (
    select 1 from public.profiles me left join public.departments d on d.id = me.department_id
     where me.id = auth.uid() and me.status = 'ACTIVE' and me.role = 'DEPARTMENT_HEAD'
       and (d.slug = 'hr'
         or (not me.is_operations_head and p_department is not null and private.head_covers(me.id, private.base_department(p_department), null))
         or (me.is_operations_head and p_department is not null and private.scope_covers(me.id, p_department, 'SALES')))), false)
$$;
revoke all on function private.tc_can_manage(uuid) from public, anon, authenticated;

-- public.hr_career_training: latest definition from 20261220030000_candidate_joining_training.sql; HR approves final placement
create or replace function public.hr_career_training(p_application uuid,p_program uuid default null,p_complete boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.career_applications; p public.hr_training_programs; e public.hr_training_enrollments;
begin
 perform private.hr_require_staff();
 select * into c from public.career_applications where id=p_application for update;
 if c.id is null then raise exception 'NOT_FOUND: Application not found.'; end if;
 if p_complete then
  if c.stage='COMPLETED' then return jsonb_build_object('application_id',c.id,'enrollment_id',c.training_enrollment_id); end if;
  select * into e from public.hr_training_enrollments where id=c.training_enrollment_id for update;
  if c.stage<>'TRAINING' or e.status<>'COMPLETED' or not exists(select 1 from public.hr_training_day_reports where enrollment_id=e.id and day_no=3 and assessment_result='PASS') then raise exception 'CONFLICT: Complete all training days and pass the final assessment first.'; end if;
  if (select count(distinct training_day) from public.career_attempts where training_enrollment_id=e.id and passed=true)<>3 then raise exception 'CONFLICT: Pass the online assessment for all three training days first.'; end if;
  if not (private.my_role() in ('SUPER_ADMIN','DEPARTMENT_HEAD','TEAM_HEAD') or private.is_hr_leadership()) then raise exception 'FORBIDDEN: HR must approve final placement.'; end if;
  update public.career_applications set stage='COMPLETED',version=version+1,updated_at=now() where id=c.id;
  perform private.career_event(c.applicant_id,c.id,'CAREER_PLACEMENT_APPROVED',jsonb_build_object('enrollment_id',e.id));
  perform private.rec_event(c.hr_candidate_id,'PLACEMENT','Training complete; HR approved department placement. Staff activation is a separate authorized process.');
 elsif p_program is not null then
  if c.stage='TRAINING' and exists(select 1 from public.hr_training_enrollments where id=c.training_enrollment_id and program_id=p_program) then return jsonb_build_object('application_id',c.id,'enrollment_id',c.training_enrollment_id); end if;
  if c.stage not in ('JOINING','TRAINING') or not exists(select 1 from public.career_offers where application_id=c.id and status='ACCEPTED') then raise exception 'CONFLICT: An accepted offer is required before training.'; end if;
  if exists(select 1 from public.career_documents where application_id=c.id and status<>'APPROVED') then raise exception 'CONFLICT: Verify every requested document first.'; end if;
  select * into p from public.hr_training_programs where id=p_program and not is_cancelled;
  if p.id is null then raise exception 'NOT_FOUND: Active training program not found.'; end if;
  insert into public.hr_training_enrollments(program_id,employee_key,employee_name,department_name,designation,enrolled_by,candidate_application_id)
   values(p.id,'CANDIDATE:'||c.id::text,c.snapshot#>>'{profile,name}',null,c.snapshot#>>'{job,title}',private.my_id(),c.id)
   on conflict(program_id,employee_key) do nothing;
  select * into e from public.hr_training_enrollments where program_id=p.id and candidate_application_id=c.id;
  update public.career_applications set training_enrollment_id=e.id,stage='TRAINING',version=version+1,updated_at=now() where id=c.id;
  perform private.career_event(c.applicant_id,c.id,'CAREER_TRAINING_ENROLLED',jsonb_build_object('enrollment_id',e.id));
 end if;
 return jsonb_build_object('application_id',c.id,'enrollment_id',e.id);
end $$;
revoke all on function public.hr_career_training(uuid,uuid,boolean) from public,anon;
grant execute on function public.hr_career_training(uuid,uuid,boolean) to authenticated;

-- private.notify_hr_leadership: latest definition from 20261227000200_recruiter_vacancy_management.sql; HR is told
create or replace function private.notify_hr_leadership(p_type text, p_title text, p_body text, p_entity_id uuid)
returns void language sql security definer set search_path = '' as $$
  select private.notify(l.id, p_type, p_title, p_body, 'career_posting', p_entity_id)
    from public.profiles l
   where l.status = 'ACTIVE' and l.id is distinct from auth.uid()
     and (l.role = 'SUPER_ADMIN' or (coalesce(l.hr_sub_role, '') <> 'HR_RECRUITER' and not l.is_operations_head and l.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER')
                                     and exists (select 1 from public.departments d where d.id = l.department_id and d.slug = 'hr')))
$$;
revoke all on function private.notify_hr_leadership(text, text, text, uuid) from public, anon, authenticated;

-- private.tg_application_notify_recruiter: latest definition from 20261222000300_recruiter_workspace.sql; HR is told
create or replace function private.tg_application_notify_recruiter()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_to uuid;
  v_title text;
  v_name text;
  r record;
begin
  select coalesce(hc.owner_id, j.responsible_id), j.title, ap.name into v_to, v_title, v_name
    from public.career_postings j join public.career_applicants ap on ap.id = new.applicant_id left join public.hr_candidates hc on hc.id = new.hr_candidate_id where j.id = new.posting_id;
  if v_to is not null then
    perform private.notify(v_to, 'RECRUITER_NEW_APPLICATION', format('New application: %s', coalesce(nullif(v_name, ''), 'candidate')), format('Applied for %s.', v_title), 'career_application', new.id);
  else
    for r in select p.id from public.profiles p where p.status = 'ACTIVE' and (p.role = 'SUPER_ADMIN' or (coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and not p.is_operations_head and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') and exists (select 1 from public.departments d where d.id = p.department_id and d.slug = 'hr'))) loop
      perform private.notify(r.id, 'RECRUITER_NEW_APPLICATION', format('New application (no recruiter yet): %s', coalesce(nullif(v_name, ''), 'candidate')), format('Applied for %s. Allocate the vacancy to a recruiter.', v_title), 'career_application', new.id);
    end loop;
  end if;
  insert into public.recruiter_stage_history (application_id, previous_status, new_status, updated_by_name, comment) values (new.id, null, 'NEW_APPLICATION', 'Candidate', 'Application submitted through the candidate portal');
  return new;
end $$;
revoke all on function private.tg_application_notify_recruiter() from public, anon, authenticated;

-- public.recruitment_email_finish: latest definition from 20261222000200_recruitment_decision_email.sql; HR is told
create or replace function public.recruitment_email_finish(p_id uuid, p_outcome text, p_detail text default null, p_response_code integer default null, p_provider_ref text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.recruitment_decision_emails;
  v_status text;
  r record;
begin
  if p_outcome not in ('SENT', 'SKIPPED', 'FAILED', 'RETRY', 'DRY_RUN') then
    raise exception 'VALIDATION_ERROR: Unknown outcome.' using errcode = 'P0001';
  end if;
  select * into e from public.recruitment_decision_emails where id = p_id for update;
  if e.id is null or e.status <> 'PROCESSING' then
    raise exception 'CONFLICT: This e-mail is not being sent.' using errcode = 'P0001';
  end if;
  v_status := case p_outcome when 'RETRY' then case when e.attempts >= 5 then 'FAILED' else 'RETRYING' end else p_outcome end;
  update public.recruitment_decision_emails
     set status = v_status,
         last_error = case when v_status in ('SENT', 'DRY_RUN') then null else left(p_detail, 500) end,
         response_code = p_response_code,
         provider_ref = coalesce(left(p_provider_ref, 200), provider_ref),
         provider_status = case when v_status = 'SENT' then 'ACCEPTED' when v_status = 'FAILED' and p_response_code between 400 and 499 then 'REJECTED' else provider_status end,
         locked_until = null,
         sent_at = case when v_status = 'SENT' then now() else sent_at end,
         next_attempt_at = case when v_status = 'RETRYING' then now() + (array[5, 15, 60, 240])[least(e.attempts, 4)] * interval '1 minute' else next_attempt_at end,
         updated_at = now()
   where id = p_id returning * into e;
  insert into public.recruitment_decision_email_attempts (email_id, attempt_no, outcome, detail, response_code)
  values (e.id, e.attempts, p_outcome, left(p_detail, 500), p_response_code);
  if v_status in ('SENT', 'FAILED') then
    perform private.write_audit(case when v_status = 'SENT' then 'RECRUITMENT_EMAIL_SENT' else 'RECRUITMENT_EMAIL_FAILED' end, 'career_application', e.application_id, null, null,
      jsonb_build_object('type', e.email_type, 'attempts', e.attempts));
  end if;
  if v_status = 'FAILED' or (v_status = 'SKIPPED' and coalesce(p_detail, '') ilike '%e-mail address%') then
    for r in select p.id from public.profiles p where p.status = 'ACTIVE' and (p.role = 'SUPER_ADMIN'
              or (coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER' and not p.is_operations_head and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') and exists (select 1 from public.departments d where d.id = p.department_id and d.slug = 'hr'))) loop
      perform private.notify(r.id, 'RECRUITMENT_EMAIL_FAILED', 'A candidate e-mail could not be delivered',
        'A selection or rejection e-mail needs technical review. The decision itself is unchanged.', 'career_application', e.application_id, '{}'::jsonb, 'urgent');
    end loop;
  end if;
  return jsonb_build_object('id', e.id, 'status', e.status, 'attempts', e.attempts, 'nextAttemptAt', e.next_attempt_at);
end $$;
revoke all on function public.recruitment_email_finish(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.recruitment_email_finish(uuid, text, text, integer, text) to service_role;

notify pgrst, 'reload schema';

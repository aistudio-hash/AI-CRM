-- HR staff (the HR Assistant / Member): (1) release and withdraw offers themselves (an HR head is no longer needed), and (2) a selection or rejection made from the
-- Candidate portal screen is the same act as a Recruiter's: one decision record, one decision e-mail, the candidate's confirmation status. The decision logic
-- moves unchanged into private.recruiter_decide_core, which public.recruiter_decide (20261222000300) now calls after its own access check.
-- Safe to run twice. Nothing else changes: correcting a decision, allocating vacancies and final placement stay with HR leadership.

create or replace function private.recruiter_decide_core(p_application uuid, p_decision text, p_category text default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.career_applications;
  j public.career_postings;
  d public.recruiter_decisions;
  me public.profiles;
  v_before text;
  v_selected integer;
  v_missing text[] := '{}';
  v_filled boolean := false;
  v_dept text;
  v_title text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_decision not in ('SELECTED', 'REJECTED') then
    raise exception 'VALIDATION_ERROR: Choose selected or rejected.' using errcode = 'P0001';
  end if;
  if p_category is not null and p_category not in ('SKILLS_MISMATCH', 'EXPERIENCE', 'ASSESSMENT', 'INTERVIEW', 'NOT_INTERESTED', 'POSITION_FILLED', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose a rejection category.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_reason, '')) > 1000 then
    raise exception 'VALIDATION_ERROR: Keep the reason under 1000 characters.' using errcode = 'P0001';
  end if;
  if p_decision = 'REJECTED' and p_category is null and v_reason is null then
    raise exception 'VALIDATION_ERROR: Choose a rejection category or write the reason.' using errcode = 'P0001';
  end if;
  select * into a from public.career_applications where id = p_application for update;
  select * into j from public.career_postings where id = a.posting_id for update;
  select * into me from public.profiles where id = auth.uid();
  -- the same decision again: the one already recorded, no second e-mail
  select * into d from public.recruiter_decisions where application_id = a.id and is_current;
  if d.id is not null then
    if d.decision = p_decision then
      return jsonb_build_object('id', d.id, 'decision', d.decision, 'decidedAt', d.decided_at, 'alreadyRecorded', true);
    end if;
    raise exception 'CONFLICT: A decision was already recorded for this application. Only HR leadership can correct it.' using errcode = 'P0001';
  end if;
  if a.stage in ('WITHDRAWN', 'JOINING', 'TRAINING', 'COMPLETED') then
    raise exception 'CONFLICT: This application can no longer be decided.' using errcode = 'P0001';
  end if;
  if (a.stage = 'REJECTED' and p_decision = 'SELECTED') or (a.stage = 'SELECTED' and p_decision = 'REJECTED') then
    raise exception 'CONFLICT: This application is already %. Only HR leadership can correct it.', lower(a.stage) using errcode = 'P0001';
  end if;
  v_before := private.recruiter_stage_of(a.id);
  if p_decision = 'SELECTED' then
    if 'CALL' = any (j.required_steps) and not exists (select 1 from private.recruiter_calls_of(a.id) c where true and c.called_at is not null and c.outcome in ('ANSWERED', 'INTERESTED')) then v_missing := array_append(v_missing, 'a completed call'); end if;
    if 'ASSESSMENT' = any (j.required_steps) and not exists (select 1 from public.career_attempts t where t.application_id = a.id and t.passed) then v_missing := array_append(v_missing, 'a passed assessment'); end if;
    if 'INTERVIEW' = any (j.required_steps) and not exists (select 1 from public.career_interviews i where i.application_id = a.id and i.status = 'COMPLETED' and i.recommendation in ('PROCEED', 'SHORTLIST')) then v_missing := array_append(v_missing, 'a completed interview'); end if;
    if array_length(v_missing, 1) > 0 then
      raise exception 'CONFLICT: This vacancy requires %.', array_to_string(v_missing, ', ') using errcode = 'P0001';
    end if;
    select count(*) into v_selected from public.career_applications z where z.posting_id = j.id and z.id <> a.id and z.stage in ('SELECTED', 'JOINING', 'TRAINING', 'COMPLETED');
    if v_selected >= j.openings then
      raise exception 'CONFLICT: All % position% of this vacancy are already filled.', j.openings, case when j.openings = 1 then '' else 's' end using errcode = 'P0001';
    end if;
  end if;
  select pos.title, dep.name into v_title, v_dept from public.hr_positions pos left join public.departments dep on dep.id = pos.department_id where pos.id = j.position_id;
  insert into public.recruiter_decisions (application_id, seq, decision, reason_category, reason, decided_by, decided_by_name, posting_id, position_title, department_name)
  values (a.id, coalesce((select max(seq) from public.recruiter_decisions where application_id = a.id), 0) + 1, p_decision, p_category, v_reason, me.id, me.full_name, j.id, coalesce(j.title, v_title), v_dept)
  returning * into d;
  update public.career_applications set stage = p_decision, version = version + 1, updated_at = now() where id = a.id;
  -- a kind that does not queue the generic portal e-mail: the candidate gets exactly one message, the decision e-mail below
  perform private.career_event(a.applicant_id, a.id, 'CAREER_DECISION_RECORDED', jsonb_build_object('decision', p_decision));
  perform private.rec_event(a.hr_candidate_id, 'DECISION', format('Final decision: %s', p_decision), jsonb_build_object('applicationId', a.id));
  if p_decision = 'SELECTED' then
    update public.hr_candidates set confirmation_status = 'OFFER_PENDING', confirmation_date = private.hr_today(), updated_at = now() where id = a.hr_candidate_id and confirmation_status = 'NOT_STARTED';
  end if;
  update public.recruiter_applications set selection_review_at = null, updated_at = now() where application_id = a.id;
  perform private.recruiter_log(a.id, v_before, coalesce(v_reason, p_category));
  perform private.write_audit('RECRUITER_DECISION', 'career_application', a.id, null, null, jsonb_build_object('decision', p_decision, 'category', p_category, 'seq', d.seq));
  -- the e-mail is queued in this same transaction; the server sends it afterwards
  perform private.recruitment_email_queue(d.id, 'DECISION_RECORDED');
  -- the last position taken: the vacancy is filled (not closed: closing is a separate, authorised step)
  if p_decision = 'SELECTED' then
    select count(*) into v_selected from public.career_applications z where z.posting_id = j.id and z.stage in ('SELECTED', 'JOINING', 'TRAINING', 'COMPLETED');
    if v_selected >= j.openings and j.vacancy_status in ('OPEN', 'ON_HOLD') then
      update public.career_postings set vacancy_status = 'FILLED', status_note = 'All positions are filled. Ready for closure.', version = version + 1, updated_at = now() where id = j.id;
      v_filled := true;
      perform private.notify(x.id, 'RECRUITER_VACANCY_FILLED', format('Vacancy filled: %s', j.title), 'All positions are filled. The vacancy is ready for closure.', 'career_posting', j.id)
        from public.profiles x where x.status = 'ACTIVE' and (x.id = j.responsible_id or x.role = 'SUPER_ADMIN' or (x.role = 'DEPARTMENT_HEAD' and exists (select 1 from public.departments dd where dd.id = x.department_id and dd.slug = 'hr')));
    end if;
  end if;
  return jsonb_build_object('id', d.id, 'decision', d.decision, 'decidedAt', d.decided_at, 'alreadyRecorded', false, 'vacancyFilled', v_filled);
end $$;
revoke all on function private.recruiter_decide_core(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.recruiter_decide(p_application uuid, p_decision text, p_category text default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.recruiter_assert_access(p_application);
  return private.recruiter_decide_core(p_application, p_decision, p_category, p_reason);
end $$;
revoke all on function public.recruiter_decide(uuid, text, text, text) from public, anon;
grant execute on function public.recruiter_decide(uuid, text, text, text) to authenticated;

-- public.hr_career_stage: latest definition from 20261220020000_candidate_assessments_workflow.sql plus the selection / rejection branch
create or replace function public.hr_career_stage(p_application uuid,p_stage text,p_version integer,p_message text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.career_applications;
begin
 perform private.hr_require_staff();
 select * into c from public.career_applications where id=p_application for update;
 if c.id is null then raise exception 'NOT_FOUND: Application not found.'; end if;
 if c.version is distinct from p_version then raise exception 'CONFLICT: Application changed. Reload first.'; end if;
 if p_stage not in ('SCREENING','INTERVIEW','SELECTED','ON_HOLD','REJECTED') or c.stage in ('WITHDRAWN','REJECTED','JOINING','TRAINING','COMPLETED') then raise exception 'CONFLICT: This transition is not permitted.'; end if;
 if not ((c.stage='SUBMITTED' and p_stage in ('SCREENING','ON_HOLD','REJECTED'))
   or (c.stage='SCREENING' and p_stage in ('ON_HOLD','REJECTED'))
   or (c.stage='ASSESSMENT' and p_stage in ('INTERVIEW','ON_HOLD','REJECTED'))
   or (c.stage='INTERVIEW' and p_stage in ('SELECTED','ON_HOLD','REJECTED'))
   or (c.stage='ON_HOLD' and p_stage in ('SCREENING','INTERVIEW','REJECTED'))
   or (c.stage='SELECTED' and p_stage in ('ON_HOLD','REJECTED'))) then raise exception 'CONFLICT: This recruitment stage cannot be skipped or moved backwards.'; end if;
 if p_stage='INTERVIEW' and not exists(select 1 from public.career_attempts where application_id=c.id and passed=true) then raise exception 'CONFLICT: A passed assessment is required before interviews.'; end if;
 if p_stage='SELECTED' and (c.stage<>'INTERVIEW' or (select count(distinct round) from public.career_interviews where application_id=c.id and status='COMPLETED' and recommendation='PROCEED' and round in ('HR','DEPARTMENT_HEAD'))<2) then raise exception 'CONFLICT: Complete the HR and Department Head interviews before selection.'; end if;
 if length(coalesce(p_message,''))>1000 then raise exception 'VALIDATION_ERROR: Message is too long.'; end if;
 -- Selecting or rejecting is the same act whoever does it: the one decision record, the one decision e-mail and the candidate's confirmation status
 -- (private.recruiter_decide_core, also used by a Recruiter). The stricter of the two sets of conditions applies. The message below stays the
 -- candidate-visible note; a rejection from here has the category OTHER and no internal reason.
 if p_stage in ('SELECTED','REJECTED') then
  perform private.recruiter_decide_core(c.id,p_stage,case when p_stage='REJECTED' then 'OTHER' end,null);
  update public.career_applications set candidate_message=nullif(btrim(p_message),'') where id=c.id;
  return;
 end if;
 update public.career_applications set stage=p_stage,candidate_message=nullif(btrim(p_message),''),version=version+1,updated_at=now() where id=c.id;
 perform private.career_event(c.applicant_id,c.id,'CAREER_STAGE_CHANGED',jsonb_build_object('before',c.stage,'after',p_stage));
 perform private.rec_event(c.hr_candidate_id,'PORTAL_STAGE',format('Portal application: %s',p_stage));
end $$;
revoke all on function public.hr_career_stage(uuid,text,integer,text) from public,anon;
grant execute on function public.hr_career_stage(uuid,text,integer,text) to authenticated;

-- public.hr_career_offer: latest definition from 20261220030000_candidate_joining_training.sql without the head-only check on release / withdraw
create or replace function public.hr_career_offer(p_application uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.career_applications; o public.career_offers;
begin
 perform private.hr_require_staff();
 select * into c from public.career_applications where id=p_application for update;
 if c.id is null then raise exception 'NOT_FOUND: Application not found.'; end if;
 if c.stage<>'SELECTED' then raise exception 'CONFLICT: Select the candidate before preparing an offer.'; end if;
 if p_data->>'id' is null then
  if length(btrim(coalesce(p_data->>'title',''))) not between 2 and 160 or length(btrim(coalesce(p_data->>'terms',''))) not between 20 and 15000 or (p_data->>'expires_at')::timestamptz is null or (p_data->>'expires_at')::timestamptz<=now() or nullif(p_data->>'joining_date','') is null then raise exception 'VALIDATION_ERROR: Complete the offer title, terms, joining date and future expiry.'; end if;
  insert into public.career_offers(application_id,title,terms,expires_at,joining_date)
   values(c.id,p_data->>'title',p_data->>'terms',(p_data->>'expires_at')::timestamptz,(p_data->>'joining_date')::date) returning * into o;
 else
  select * into o from public.career_offers where id=(p_data->>'id')::uuid and application_id=c.id for update;
  if o.id is null then raise exception 'NOT_FOUND: Offer not found.'; end if;
  if o.version is distinct from (p_data->>'version')::integer then raise exception 'CONFLICT: Offer changed. Reload first.'; end if;
  -- HR staff (the HR Assistant) release and withdraw offers: private.hr_require_staff() above is the check (an HR Recruiter or anyone outside HR is refused)
  if p_data->>'action'='RELEASE' and o.status='DRAFT' and o.expires_at>now() then
   update public.career_offers set status='RELEASED',released_at=now(),released_by=private.my_id(),version=version+1 where id=o.id returning * into o;
  elsif p_data->>'action'='WITHDRAW' and o.status in ('DRAFT','RELEASED') then
   update public.career_offers set status='WITHDRAWN',version=version+1 where id=o.id returning * into o;
  else raise exception 'CONFLICT: This offer can no longer be released or withdrawn.'; end if;
 end if;
 perform private.career_event(c.applicant_id,c.id,'CAREER_OFFER_UPDATED',jsonb_build_object('offer_id',o.id,'status',o.status));
 perform private.rec_event(c.hr_candidate_id,'OFFER',format('Portal offer: %s',o.status));
 return to_jsonb(o);
end $$;
revoke all on function public.hr_career_offer(uuid,jsonb) from public,anon;
grant execute on function public.hr_career_offer(uuid,jsonb) to authenticated;
notify pgrst, 'reload schema';

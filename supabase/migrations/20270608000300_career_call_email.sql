-- =============================================================================
-- The candidate is e-mailed when HR schedules a call (owner request, 23 Dec 2026). A call was the one step they were not told about, and the
-- candidate portal has no page for calls, so this e-mail carries the date and time itself.
--
-- 1. A trigger on hr_candidate_calls records the career event CAREER_CALL_SCHEDULED for a future call of a portal application. HR's own candidates
--    without a portal application are left alone, and so is a call that is only recorded afterwards.
-- 2. private.career_event (latest body: 20270606000200) e-mails that kind too.
-- 3. public.career_mail_claim (latest body: 20270606000200) also returns `at`, the time of the call, for this kind only.
--
-- HR's note on the call is never in the event or the e-mail. Calls scheduled before this is run send nothing. Safe to run twice; older code sends
-- the general "there is an update" words.
-- =============================================================================
create or replace function private.career_event(p_applicant uuid,p_application uuid,p_kind text,p_detail jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare eid uuid; recipient text;
begin
 insert into public.career_events(applicant_id,application_id,actor_auth_id,kind,detail) values(p_applicant,p_application,auth.uid(),p_kind,p_detail) returning id into eid;
 perform private.write_audit(p_kind,'career_application',p_application,null,null,jsonb_build_object('actor_auth_id',auth.uid(),'applicant_id',p_applicant,'changes',p_detail));
 if p_kind in ('CAREER_APPLICATION_SUBMITTED','CAREER_TEST_INVITED','CAREER_STAGE_CHANGED','CAREER_INTERVIEW_UPDATED','CAREER_DOCUMENT_UPDATED','CAREER_TRAINING_ENROLLED','CAREER_TRAINING_TEST_INVITED','CAREER_PLACEMENT_APPROVED',
   'CAREER_WELCOME','CAREER_CALL_SCHEDULED','CAREER_TEST_SUBMITTED','CAREER_VOICE_TEST_REQUESTED','CAREER_VOICE_TEST_SUBMITTED')
  or (p_kind='CAREER_OFFER_UPDATED' and p_detail->>'status' in ('RELEASED','WITHDRAWN')) then
  select email into recipient from auth.users where id=p_applicant and email_confirmed_at is not null;
  if recipient is not null then insert into public.career_mail_jobs(event_id,applicant_id,recipient) values(eid,p_applicant,recipient) on conflict(event_id) do nothing; end if;
 end if;
end $$;
revoke all on function private.career_event(uuid,uuid,text,jsonb) from public,anon,authenticated;

create or replace function public.career_mail_claim(p_live boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 -- A worker that died after sending has an ambiguous delivery outcome. Do not resend automatically.
 update public.career_mail_jobs set status='FAILED',finished_at=now() where status='SENDING' and claimed_at<now()-interval '10 minutes';
 with next as (select id from public.career_mail_jobs where status='PENDING' order by id limit 10 for update skip locked),
 claimed as (update public.career_mail_jobs j set status=case when p_live then 'SENDING' else 'DRY_RUN' end,claimed_at=now() from next where j.id=next.id returning j.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'recipient',c.recipient,'kind',e.kind,
          'step',case e.kind when 'CAREER_STAGE_CHANGED' then e.detail->>'after' when 'CAREER_INTERVIEW_UPDATED' then e.detail->>'status' end,
          'title',case when e.kind='CAREER_NEW_ROLE' then e.detail->>'title' end,
          'postingId',case when e.kind='CAREER_NEW_ROLE' then e.detail->>'posting_id' end,
          'name',coalesce(nullif(btrim(ap.name),''),u.raw_user_meta_data->>'name'),'role',a.snapshot#>>'{job,title}','at',case when e.kind='CAREER_CALL_SCHEDULED' then e.detail->>'at' end)),'[]')
   into result from claimed c left join public.career_events e on e.id=c.event_id left join public.career_applications a on a.id=e.application_id
        left join public.career_applicants ap on ap.id=c.applicant_id left join auth.users u on u.id=c.applicant_id;
 return result;
end $$;
revoke all on function public.career_mail_claim(boolean) from public,anon,authenticated;
grant execute on function public.career_mail_claim(boolean) to service_role;

create or replace function private.tg_career_call_scheduled()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_applicant uuid;
begin
  select a.applicant_id into v_applicant from public.career_applications a where a.id = new.application_id;
  if v_applicant is not null then
    perform private.career_event(v_applicant, new.application_id, 'CAREER_CALL_SCHEDULED', jsonb_build_object('call_id', new.id, 'at', new.scheduled_at));
  end if;
  return null;
end $$;
revoke all on function private.tg_career_call_scheduled() from public, anon, authenticated;
drop trigger if exists career_call_scheduled on public.hr_candidate_calls;
create trigger career_call_scheduled after insert on public.hr_candidate_calls
  for each row when (new.application_id is not null and new.called_at is null and new.scheduled_at > now())
  execute function private.tg_career_call_scheduled();

notify pgrst, 'reload schema';

-- =============================================================================
-- An e-mail for every step of an application (owner request, 23 Dec 2026): "the candidates need to get an update mail for everything from
-- screening to test to selection".
--
-- 1. private.career_event decides which career events are e-mailed. This is its latest body (20261220030000) with three kinds added:
--    CAREER_TEST_SUBMITTED, CAREER_VOICE_TEST_REQUESTED and CAREER_VOICE_TEST_SUBMITTED. Until now these were only shown in the portal.
--    Selection and rejection are still not in the list on purpose: they have their own letter (recruitment_decision_emails).
-- 2. public.career_mail_claim (latest body: 20270504000150) also returns `step`: the new stage of a stage change, or the status of an
--    interview, so the message can say "being reviewed", "on hold", "booked" or "cancelled" instead of "something changed"; and the
--    candidate's `name` and the `role` applied for, for "Dear Yash" and "your application for the role of ...". Only the server calls it.
-- 3. A welcome e-mail on sign-up: private.career_me_id (latest body: 20261229000100) makes the candidate's row on their first signed-in request,
--    which the sign-up page does at once. When it really made the row it now records CAREER_WELCOME, so there is exactly one per account and
--    none for candidates who already have a row. public.career_notifications (latest body: 20261220030000) leaves it out of the portal's
--    updates, which would show it as "a new update on your application".
--
-- No score, result, reason or note leaves the database: `step` is one of the fixed stage / status words, for these two kinds only.
-- Only events recorded after this is run are added; nothing older is e-mailed. Safe to run twice. Older code ignores `step` and sends the
-- new kinds with the general "there is an update" words; newer code without this migration keeps today's words.
-- =============================================================================
create or replace function private.career_event(p_applicant uuid,p_application uuid,p_kind text,p_detail jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare eid uuid; recipient text;
begin
 insert into public.career_events(applicant_id,application_id,actor_auth_id,kind,detail) values(p_applicant,p_application,auth.uid(),p_kind,p_detail) returning id into eid;
 perform private.write_audit(p_kind,'career_application',p_application,null,null,jsonb_build_object('actor_auth_id',auth.uid(),'applicant_id',p_applicant,'changes',p_detail));
 if p_kind in ('CAREER_APPLICATION_SUBMITTED','CAREER_TEST_INVITED','CAREER_STAGE_CHANGED','CAREER_INTERVIEW_UPDATED','CAREER_DOCUMENT_UPDATED','CAREER_TRAINING_ENROLLED','CAREER_TRAINING_TEST_INVITED','CAREER_PLACEMENT_APPROVED',
   'CAREER_WELCOME','CAREER_TEST_SUBMITTED','CAREER_VOICE_TEST_REQUESTED','CAREER_VOICE_TEST_SUBMITTED')
  or (p_kind='CAREER_OFFER_UPDATED' and p_detail->>'status' in ('RELEASED','WITHDRAWN')) then
  select email into recipient from auth.users where id=p_applicant and email_confirmed_at is not null;
  if recipient is not null then insert into public.career_mail_jobs(event_id,applicant_id,recipient) values(eid,p_applicant,recipient) on conflict(event_id) do nothing; end if;
 end if;
end $$;
revoke all on function private.career_event(uuid,uuid,text,jsonb) from public,anon,authenticated;

create or replace function private.career_me_id()
returns uuid language plpgsql security definer set search_path = '' as $$
declare u auth.users;
begin
  select * into u from auth.users where id=auth.uid();
  if u.id is null then raise exception 'FORBIDDEN: Sign in to your candidate account.'; end if;
  if not exists(select 1 from public.career_applicants where id=u.id) then
    if u.raw_user_meta_data ->> 'candidate_portal' is distinct from 'true' then
      raise exception 'FORBIDDEN: This account is not registered for the candidate portal.';
    end if;
    insert into public.career_applicants(id) values(u.id) on conflict do nothing;
    -- two first requests at once: only the one that made the row says welcome
    if found then perform private.career_event(u.id,null,'CAREER_WELCOME','{}'::jsonb); end if;
  end if;
  return u.id;
end $$;
revoke all on function private.career_me_id() from public,anon,authenticated;

create or replace function public.career_notifications()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid:=private.career_me_id();
begin
 return coalesce((select jsonb_agg(to_jsonb(x)) from (select id,application_id,kind,created_at from public.career_events where applicant_id=me
   and kind not in ('CANDIDATE_PROFILE_UPDATED','CAREER_WELCOME') and not (kind='CAREER_OFFER_UPDATED' and detail->>'status'='DRAFT') order by created_at desc limit 100) x),'[]');
end $$;
revoke all on function public.career_notifications() from public,anon;
grant execute on function public.career_notifications() to authenticated;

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
          'name',coalesce(nullif(btrim(ap.name),''),u.raw_user_meta_data->>'name'),'role',a.snapshot#>>'{job,title}')),'[]')
   into result from claimed c left join public.career_events e on e.id=c.event_id left join public.career_applications a on a.id=e.application_id
        left join public.career_applicants ap on ap.id=c.applicant_id left join auth.users u on u.id=c.applicant_id;
 return result;
end $$;
revoke all on function public.career_mail_claim(boolean) from public,anon,authenticated;
grant execute on function public.career_mail_claim(boolean) to service_role;

notify pgrst, 'reload schema';

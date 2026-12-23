-- =============================================================================
-- One interview per round (owner request, 23 Dec 2026): a newly agreed time counted as a second interview beside the one already booked.
--
-- 1. private.career_interview_book: the time HR and the candidate agree on REPLACES the interview booked for the same round (cancelled, and the
--    new one points back at it), as the Reschedule button already did. Other rounds are not touched.
-- 2. A second booking for a round that is still booked is refused (trigger, so both HR screens follow it): use Reschedule, or record the result.
--    Saving the very same time twice is still harmless.
-- 3. private.interview_gate_problem no longer refuses a proposal while an interview is booked: the candidate may ask for another time, and the
--    booked one stays until a new time is agreed. public.career_interview_propose carries the booked round, place and mode into the request.
--
-- 4. public.career_mail_claim (latest body: 20270608000300) also returns the time of an interview, so the e-mail can name the day and the time. Two
--    e-mails with the same subject were shown by Gmail as one conversation.
--
-- Latest bodies of the first three functions: 20270501000300. Existing interviews are not changed. Safe to run twice; works with the old code.
-- =============================================================================
create or replace function private.interview_gate_problem(a public.career_applications)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  j public.career_postings;
begin
  if a.stage <> 'INTERVIEW' then
    return 'CONFLICT: Interview times can be arranged once the application is at the interview stage.';
  end if;
  select * into j from public.career_postings where id = a.posting_id;
  if 'ASSESSMENT' = any (j.required_steps) and not exists (select 1 from public.career_attempts t where t.application_id = a.id and t.passed) then
    return 'CONFLICT: This vacancy requires a passed assessment before interviews.';
  end if;
  return null;
end $$;
revoke all on function private.interview_gate_problem(public.career_applications) from public, anon, authenticated;

create or replace function private.career_interview_book(a public.career_applications, p_round text, p_when timestamptz, p_location text, p_mode text, p_booked_by text)
returns public.career_interviews language plpgsql security definer set search_path = '' as $$
declare
  n public.career_interviews;
  v_old uuid;
begin
  -- the agreed time replaces what was booked for the same round, exactly as Reschedule does (the old row stays as history)
  select i.id into v_old from public.career_interviews i where i.application_id = a.id and i.round = p_round and i.status = 'SCHEDULED' order by i.scheduled_at desc limit 1;
  update public.career_interviews set status = 'CANCELLED', version = version + 1 where application_id = a.id and round = p_round and status = 'SCHEDULED';
  insert into public.career_interviews (application_id, round, scheduled_at, location, mode, booked_by, rescheduled_from, recorded_by)
  values (a.id, p_round, p_when, p_location, p_mode, p_booked_by, v_old, case when p_booked_by = 'HR' then auth.uid() else null end)
  on conflict (application_id, round, scheduled_at) where status <> 'CANCELLED' do nothing
  returning * into n;
  if n.id is null then
    raise exception 'CONFLICT: An interview already exists for this round and time.' using errcode = 'P0001';
  end if;
  perform private.career_event(a.applicant_id, a.id, 'CAREER_INTERVIEW_UPDATED', jsonb_build_object('interview_id', n.id, 'status', n.status));
  return n;
end $$;
revoke all on function private.career_interview_book(public.career_applications, text, timestamptz, text, text, text) from public, anon, authenticated;

create or replace function public.career_interview_propose(p_application uuid, p_starts_at timestamptz, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  a public.career_applications;
  p public.career_interview_proposals;
  b public.career_interviews;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_problem text;
begin
  select * into a from public.career_applications where id = p_application and applicant_id = me for update;
  if a.id is null then raise exception 'NOT_FOUND: Application not found.' using errcode = 'P0001'; end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the note under 500 characters.' using errcode = 'P0001'; end if;
  v_problem := private.interview_gate_problem(a);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
  if exists (select 1 from public.career_interview_proposals x where x.application_id = a.id and x.status = 'PENDING') then
    raise exception 'CONFLICT: A time is already waiting for an answer.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.career_interview_proposals x where x.application_id = a.id) >= 10 then
    raise exception 'CONFLICT: There have been too many proposals. HR will contact you to fix a time.' using errcode = 'P0001';
  end if;
  v_problem := private.interview_time_problem(p_starts_at, 24);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
  -- asking to move a booked interview: the same round, place and mode (the one still to come first, otherwise the latest without a result)
  select * into b from public.career_interviews i where i.application_id = a.id and i.status = 'SCHEDULED' order by i.scheduled_at > now() desc, abs(extract(epoch from i.scheduled_at - now())) limit 1;
  if b.scheduled_at = p_starts_at then raise exception 'VALIDATION_ERROR: Your interview is already booked for this time.' using errcode = 'P0001'; end if;
  insert into public.career_interview_proposals (application_id, side, proposed_by, starts_at, round, location, mode, note)
  values (a.id, 'CANDIDATE', me, p_starts_at, coalesce(b.round, 'HR'), b.location, b.mode, v_note) returning * into p;
  perform private.career_interview_notify_hr(a, case when b.id is null then 'Interview time proposed' else 'Asked to move the interview' end, p.starts_at);
  return private.interview_proposal_json(p);
end $$;
revoke all on function public.career_interview_propose(uuid, timestamptz, text) from public, anon;
grant execute on function public.career_interview_propose(uuid, timestamptz, text) to authenticated;

create or replace function private.tg_interview_one_per_round()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'SCHEDULED' and exists (select 1 from public.career_interviews i
       where i.application_id = new.application_id and i.round = new.round and i.status = 'SCHEDULED' and i.scheduled_at <> new.scheduled_at) then
    raise exception 'CONFLICT: This round already has an interview booked. Use Reschedule to change its time, or record its result first.' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function private.tg_interview_one_per_round() from public, anon, authenticated;
drop trigger if exists career_interviews_one_per_round on public.career_interviews;
create trigger career_interviews_one_per_round before insert on public.career_interviews for each row execute function private.tg_interview_one_per_round();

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
          'name',coalesce(nullif(btrim(ap.name),''),u.raw_user_meta_data->>'name'),'role',a.snapshot#>>'{job,title}','at',case when e.kind='CAREER_CALL_SCHEDULED' then e.detail->>'at'
                 when e.kind='CAREER_INTERVIEW_UPDATED' then coalesce(e.detail->>'starts_at',(select to_jsonb(i.scheduled_at)#>>'{}' from public.career_interviews i where i.id=(e.detail->>'interview_id')::uuid)) end)),'[]')
   into result from claimed c left join public.career_events e on e.id=c.event_id left join public.career_applications a on a.id=e.application_id
        left join public.career_applicants ap on ap.id=c.applicant_id left join auth.users u on u.id=c.applicant_id;
 return result;
end $$;
revoke all on function public.career_mail_claim(boolean) from public,anon,authenticated;
grant execute on function public.career_mail_claim(boolean) to service_role;

notify pgrst, 'reload schema';

-- =============================================================================
-- Interview times, back and forth (owner decision, 11 Dec 2026): the candidate proposes ONE time, HR accepts it or proposes another, the
-- candidate accepts or proposes another, and so on until a time is agreed. The agreed time becomes the ordinary interview
-- (public.career_interviews, booked_by = who booked it), so Interview Management, reminders and results work as before.
--
-- Gate (enforced here, not in the screen): the application must be at the INTERVIEW stage (it is moved there once the test is passed and
-- screening is done), a vacancy that requires an assessment needs a passed one, and no interview may already be scheduled.
-- Times: Monday to Saturday, starting 10:00 to 17:59 India time, within the next 14 days; at least 24 hours ahead when the candidate
-- proposes, at least 1 hour ahead when HR proposes. At most 10 proposals per application (then HR schedules directly).
-- One proposal waits at a time. A direct booking by HR closes the waiting proposal.
--
-- Who: the candidate for their own application; the Recruiter for their own vacancies; HR staff (the HR Assistant) for every application
-- (private.recruiter_assert_access). Everyone else is refused.
-- The candidate is told through the existing event kind CAREER_INTERVIEW_UPDATED (it is also e-mailed); HR through the CRM notifications.
--
-- Safe to run twice. The code works before it is run (the new screens ask for functions that do not exist yet and show nothing).
-- =============================================================================

create table if not exists public.career_interview_proposals (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.career_applications (id),
  -- who proposed this time
  side text not null check (side in ('CANDIDATE', 'HR')),
  proposed_by uuid not null,
  starts_at timestamptz not null,
  round text not null default 'HR' check (round in ('HR', 'DEPARTMENT_HEAD', 'MANAGEMENT')),
  location text,
  mode text check (mode is null or mode in ('IN_PERSON', 'PHONE', 'VIDEO', 'OTHER')),
  note text,
  status text not null default 'PENDING' check (status in ('PENDING', 'ACCEPTED', 'COUNTERED', 'DECLINED', 'WITHDRAWN', 'CANCELLED')),
  reply_reason text,
  responded_by uuid,
  responded_at timestamptz,
  interview_id uuid references public.career_interviews (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists career_interview_proposals_one_pending_idx on public.career_interview_proposals (application_id) where status = 'PENDING';
create index if not exists career_interview_proposals_app_idx on public.career_interview_proposals (application_id, created_at);
alter table public.career_interview_proposals enable row level security;
revoke all on public.career_interview_proposals from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Rules shared by both sides
-- ---------------------------------------------------------------------------
create or replace function private.interview_time_problem(p_when timestamptz, p_min_hours integer)
returns text language sql stable set search_path = '' as $$
  select case
    when p_when is null then 'VALIDATION_ERROR: Choose a date and time.'
    when p_when < now() + make_interval(hours => p_min_hours)
      then 'VALIDATION_ERROR: Choose a time at least ' || case when p_min_hours = 1 then '1 hour' else p_min_hours || ' hours' end || ' from now.'
    when p_when > now() + interval '14 days' then 'VALIDATION_ERROR: Choose a time within the next 14 days.'
    when extract(isodow from p_when at time zone 'Asia/Kolkata') = 7 then 'VALIDATION_ERROR: Interviews are held Monday to Saturday.'
    when (p_when at time zone 'Asia/Kolkata')::time < time '10:00' or (p_when at time zone 'Asia/Kolkata')::time >= time '18:00'
      then 'VALIDATION_ERROR: Interviews start between 10:00 and 18:00 (India time).'
  end
$$;
revoke all on function private.interview_time_problem(timestamptz, integer) from public, anon, authenticated;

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
  if exists (select 1 from public.career_interviews i where i.application_id = a.id and i.status = 'SCHEDULED' and i.scheduled_at > now()) then
    return 'CONFLICT: An interview is already scheduled for this application.';
  end if;
  return null;
end $$;
revoke all on function private.interview_gate_problem(public.career_applications) from public, anon, authenticated;

-- may a new proposal be made now: the gate is open, nothing waits, and fewer than 10 have been made
create or replace function private.interview_can_propose(a public.career_applications)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.interview_gate_problem(a) is null
     and not exists (select 1 from public.career_interview_proposals p where p.application_id = a.id and p.status = 'PENDING')
     and (select count(*) from public.career_interview_proposals p where p.application_id = a.id) < 10
$$;
revoke all on function private.interview_can_propose(public.career_applications) from public, anon, authenticated;

create or replace function private.interview_proposal_json(p public.career_interview_proposals)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'applicationId', p.application_id, 'side', p.side, 'startsAt', p.starts_at, 'round', p.round, 'location', p.location,
           'mode', p.mode, 'note', p.note, 'status', p.status, 'reason', p.reply_reason, 'respondedAt', p.responded_at, 'interviewId', p.interview_id,
           'createdAt', p.created_at,
           -- the side that has to answer a waiting proposal
           'awaiting', case when p.status = 'PENDING' then case p.side when 'CANDIDATE' then 'HR' else 'CANDIDATE' end else null end)
$$;
revoke all on function private.interview_proposal_json(public.career_interview_proposals) from public, anon, authenticated;

-- the agreed time becomes the ordinary interview
create or replace function private.career_interview_book(a public.career_applications, p_round text, p_when timestamptz, p_location text, p_mode text, p_booked_by text)
returns public.career_interviews language plpgsql security definer set search_path = '' as $$
declare
  n public.career_interviews;
begin
  insert into public.career_interviews (application_id, round, scheduled_at, location, mode, booked_by, recorded_by)
  values (a.id, p_round, p_when, p_location, p_mode, p_booked_by, case when p_booked_by = 'HR' then auth.uid() else null end)
  on conflict (application_id, round, scheduled_at) where status <> 'CANCELLED' do nothing
  returning * into n;
  if n.id is null then
    raise exception 'CONFLICT: An interview already exists for this round and time.' using errcode = 'P0001';
  end if;
  perform private.career_event(a.applicant_id, a.id, 'CAREER_INTERVIEW_UPDATED', jsonb_build_object('interview_id', n.id, 'status', n.status));
  return n;
end $$;
revoke all on function private.career_interview_book(public.career_applications, text, timestamptz, text, text, text) from public, anon, authenticated;

-- tells the Recruiter responsible for the vacancy (or, when there is none, HR leadership)
create or replace function private.career_interview_notify_hr(a public.career_applications, p_title text, p_when timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_to uuid;
  v_name text;
  v_body text := to_char(p_when at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') || ' (India time)';
begin
  select coalesce(hc.owner_id, j.responsible_id), ap.name into v_to, v_name
    from public.career_postings j join public.career_applicants ap on ap.id = a.applicant_id left join public.hr_candidates hc on hc.id = a.hr_candidate_id
   where j.id = a.posting_id;
  if v_to is not null then
    perform private.notify(v_to, 'RECRUITER_INTERVIEW_PROPOSED', p_title || ': ' || coalesce(nullif(v_name, ''), 'candidate'), v_body, 'career_application', a.id);
  else
    perform private.notify_hr_leadership('RECRUITER_INTERVIEW_PROPOSED', p_title || ': ' || coalesce(nullif(v_name, ''), 'candidate'), v_body, a.posting_id);
  end if;
end $$;
revoke all on function private.career_interview_notify_hr(public.career_applications, text, timestamptz) from public, anon, authenticated;

-- a direct booking (by HR, through the existing screen) closes the proposal that is waiting
create or replace function private.tg_interview_cancel_proposals()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.career_interview_proposals set status = 'CANCELLED', reply_reason = 'An interview was scheduled directly.', responded_at = now()
   where application_id = new.application_id and status = 'PENDING';
  return new;
end $$;
revoke all on function private.tg_interview_cancel_proposals() from public, anon, authenticated;
drop trigger if exists career_interviews_cancel_proposals on public.career_interviews;
create trigger career_interviews_cancel_proposals after insert on public.career_interviews for each row execute function private.tg_interview_cancel_proposals();

-- ---------------------------------------------------------------------------
-- The candidate's side
-- ---------------------------------------------------------------------------
create or replace function public.career_interview_proposals()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
begin
  return jsonb_build_object(
    'applications', coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.id, 'vacancy', j.title, 'stage', a.stage, 'canPropose', private.interview_can_propose(a),
                'awaiting', (select case p.side when 'CANDIDATE' then 'HR' else 'CANDIDATE' end from public.career_interview_proposals p where p.application_id = a.id and p.status = 'PENDING'))
                order by a.created_at desc)
              from public.career_applications a join public.career_postings j on j.id = a.posting_id where a.applicant_id = me and a.stage = 'INTERVIEW'), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(private.interview_proposal_json(p) order by p.created_at)
              from public.career_interview_proposals p join public.career_applications a on a.id = p.application_id where a.applicant_id = me), '[]'::jsonb));
end $$;
revoke all on function public.career_interview_proposals() from public, anon;
grant execute on function public.career_interview_proposals() to authenticated;

create or replace function public.career_interview_propose(p_application uuid, p_starts_at timestamptz, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  a public.career_applications;
  p public.career_interview_proposals;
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
  insert into public.career_interview_proposals (application_id, side, proposed_by, starts_at, note) values (a.id, 'CANDIDATE', me, p_starts_at, v_note) returning * into p;
  perform private.career_interview_notify_hr(a, 'Interview time proposed', p.starts_at);
  return private.interview_proposal_json(p);
end $$;
revoke all on function public.career_interview_propose(uuid, timestamptz, text) from public, anon;
grant execute on function public.career_interview_propose(uuid, timestamptz, text) to authenticated;

-- action ACCEPT | COUNTER | DECLINE (HR's proposal), WITHDRAW (the candidate's own waiting proposal)
create or replace function public.career_interview_reply(p_proposal uuid, p_action text, p_starts_at timestamptz default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  pr public.career_interview_proposals;
  a public.career_applications;
  n public.career_interviews;
  np public.career_interview_proposals;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_problem text;
begin
  select * into pr from public.career_interview_proposals where id = p_proposal for update;
  if pr.id is not null then select * into a from public.career_applications where id = pr.application_id and applicant_id = me for update; end if;
  if pr.id is null or a.id is null then raise exception 'NOT_FOUND: Proposal not found.' using errcode = 'P0001'; end if;
  if p_action is null or p_action not in ('ACCEPT', 'COUNTER', 'DECLINE', 'WITHDRAW') then
    raise exception 'VALIDATION_ERROR: Choose accept, propose another time, decline or withdraw.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the note under 500 characters.' using errcode = 'P0001'; end if;
  if pr.status <> 'PENDING' then raise exception 'CONFLICT: This proposal has already been answered.' using errcode = 'P0001'; end if;

  if p_action = 'WITHDRAW' then
    if pr.side <> 'CANDIDATE' then raise exception 'CONFLICT: You can only withdraw your own proposal.' using errcode = 'P0001'; end if;
    update public.career_interview_proposals set status = 'WITHDRAWN', responded_by = me, responded_at = now(), reply_reason = v_note where id = pr.id returning * into pr;
    return private.interview_proposal_json(pr);
  end if;

  if pr.side <> 'HR' then raise exception 'CONFLICT: This is your own proposal. Wait for HR, or withdraw it.' using errcode = 'P0001'; end if;
  v_problem := private.interview_gate_problem(a);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;

  if p_action = 'ACCEPT' then
    if pr.starts_at < now() then raise exception 'CONFLICT: This time has passed. Ask HR for another.' using errcode = 'P0001'; end if;
    update public.career_interview_proposals set status = 'ACCEPTED', responded_by = me, responded_at = now() where id = pr.id returning * into pr;
    n := private.career_interview_book(a, pr.round, pr.starts_at, coalesce(pr.location, 'To be shared by HR'), pr.mode, 'CANDIDATE');
    update public.career_interview_proposals set interview_id = n.id where id = pr.id returning * into pr;
  elsif p_action = 'COUNTER' then
    v_problem := private.interview_time_problem(p_starts_at, 24);
    if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
    if (select count(*) from public.career_interview_proposals x where x.application_id = a.id) >= 10 then
      raise exception 'CONFLICT: There have been too many proposals. HR will contact you to fix a time.' using errcode = 'P0001';
    end if;
    update public.career_interview_proposals set status = 'COUNTERED', responded_by = me, responded_at = now(), reply_reason = v_note where id = pr.id;
    insert into public.career_interview_proposals (application_id, side, proposed_by, starts_at, round, location, mode, note)
    values (a.id, 'CANDIDATE', me, p_starts_at, pr.round, pr.location, pr.mode, v_note) returning * into np;
    perform private.career_interview_notify_hr(a, 'Another interview time proposed', np.starts_at);
    return private.interview_proposal_json(np);
  else
    update public.career_interview_proposals set status = 'DECLINED', responded_by = me, responded_at = now(), reply_reason = v_note where id = pr.id returning * into pr;
    perform private.career_interview_notify_hr(a, 'Interview time declined', pr.starts_at);
  end if;
  return private.interview_proposal_json(pr);
end $$;
revoke all on function public.career_interview_reply(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.career_interview_reply(uuid, text, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The Recruiter's and HR's side (the same access rule as the rest of the Recruiter workspace)
-- ---------------------------------------------------------------------------
create or replace function public.recruiter_interview_proposals(p_application uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  a public.career_applications;
begin
  perform private.recruiter_assert_access(p_application);
  select * into a from public.career_applications where id = p_application;
  return jsonb_build_object('applicationId', a.id, 'stage', a.stage, 'canPropose', private.interview_can_propose(a),
    'items', coalesce((select jsonb_agg(private.interview_proposal_json(p) order by p.created_at) from public.career_interview_proposals p where p.application_id = a.id), '[]'::jsonb));
end $$;
revoke all on function public.recruiter_interview_proposals(uuid) from public, anon;
grant execute on function public.recruiter_interview_proposals(uuid) to authenticated;

-- every proposal still waiting, for the applications this person may work on: who has to answer is in 'awaiting'
create or replace function public.recruiter_interview_requests()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.recruiter_require();
  return jsonb_build_object('items', coalesce((select jsonb_agg(x order by x ->> 'createdAt') from (
    select private.interview_proposal_json(p) || jsonb_build_object('candidate', r.name, 'vacancy', r.vacancy_title) as x
      from public.career_interview_proposals p join public.career_applications a on a.id = p.application_id and a.stage = 'INTERVIEW'
      join private.recruiter_rows() r on r.application_id = a.id
     where p.status = 'PENDING') q), '[]'::jsonb));
end $$;
revoke all on function public.recruiter_interview_requests() from public, anon;
grant execute on function public.recruiter_interview_requests() to authenticated;

-- HR proposes a time: data = { round, startsAt, location, mode?, note? }
create or replace function public.recruiter_interview_propose(p_application uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.career_applications;
  p public.career_interview_proposals;
  v_round text := coalesce(nullif(p_data ->> 'round', ''), 'HR');
  v_when timestamptz := nullif(p_data ->> 'startsAt', '')::timestamptz;
  v_location text := nullif(btrim(coalesce(p_data ->> 'location', '')), '');
  v_mode text := nullif(p_data ->> 'mode', '');
  v_note text := nullif(btrim(coalesce(p_data ->> 'note', '')), '');
  v_problem text;
begin
  perform private.recruiter_assert_access(p_application);
  select * into a from public.career_applications where id = p_application for update;
  if v_round not in ('HR', 'DEPARTMENT_HEAD', 'MANAGEMENT') then raise exception 'VALIDATION_ERROR: Choose the interview round.' using errcode = 'P0001'; end if;
  if v_location is null or length(v_location) > 1000 then raise exception 'VALIDATION_ERROR: Enter where or how the interview takes place.' using errcode = 'P0001'; end if;
  if v_mode is not null and v_mode not in ('IN_PERSON', 'PHONE', 'VIDEO', 'OTHER') then raise exception 'VALIDATION_ERROR: Choose the interview mode.' using errcode = 'P0001'; end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the note under 500 characters.' using errcode = 'P0001'; end if;
  v_problem := private.interview_gate_problem(a);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
  if exists (select 1 from public.career_interview_proposals x where x.application_id = a.id and x.status = 'PENDING') then
    raise exception 'CONFLICT: A time is already waiting for an answer.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.career_interview_proposals x where x.application_id = a.id) >= 10 then
    raise exception 'CONFLICT: There have been too many proposals. Schedule the interview directly.' using errcode = 'P0001';
  end if;
  v_problem := private.interview_time_problem(v_when, 1);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
  insert into public.career_interview_proposals (application_id, side, proposed_by, starts_at, round, location, mode, note)
  values (a.id, 'HR', auth.uid(), v_when, v_round, v_location, v_mode, v_note) returning * into p;
  perform private.career_event(a.applicant_id, a.id, 'CAREER_INTERVIEW_UPDATED', jsonb_build_object('proposal_id', p.id, 'status', 'PROPOSED', 'starts_at', p.starts_at));
  return private.interview_proposal_json(p);
end $$;
revoke all on function public.recruiter_interview_propose(uuid, jsonb) from public, anon;
grant execute on function public.recruiter_interview_propose(uuid, jsonb) to authenticated;

-- action ACCEPT | COUNTER | DECLINE (the candidate's proposal), WITHDRAW (HR's own waiting proposal)
-- data: ACCEPT { round, location, mode? }  COUNTER { startsAt, round?, location?, mode?, note? }  DECLINE { note }  WITHDRAW { note? }
create or replace function public.recruiter_interview_reply(p_proposal uuid, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pr public.career_interview_proposals;
  a public.career_applications;
  n public.career_interviews;
  np public.career_interview_proposals;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_round text;
  v_location text;
  v_mode text;
  v_when timestamptz;
  v_note text := nullif(btrim(coalesce(d ->> 'note', '')), '');
  v_problem text;
begin
  select * into pr from public.career_interview_proposals where id = p_proposal for update;
  if pr.id is null then raise exception 'NOT_FOUND: Proposal not found.' using errcode = 'P0001'; end if;
  perform private.recruiter_assert_access(pr.application_id);
  select * into a from public.career_applications where id = pr.application_id for update;
  if p_action is null or p_action not in ('ACCEPT', 'COUNTER', 'DECLINE', 'WITHDRAW') then
    raise exception 'VALIDATION_ERROR: Choose accept, propose another time, decline or withdraw.' using errcode = 'P0001';
  end if;
  if length(coalesce(v_note, '')) > 500 then raise exception 'VALIDATION_ERROR: Keep the note under 500 characters.' using errcode = 'P0001'; end if;
  if pr.status <> 'PENDING' then raise exception 'CONFLICT: This proposal has already been answered.' using errcode = 'P0001'; end if;

  if p_action = 'WITHDRAW' then
    if pr.side <> 'HR' then raise exception 'CONFLICT: You can only withdraw a time you proposed.' using errcode = 'P0001'; end if;
    update public.career_interview_proposals set status = 'WITHDRAWN', responded_by = auth.uid(), responded_at = now(), reply_reason = v_note where id = pr.id returning * into pr;
    perform private.career_event(a.applicant_id, a.id, 'CAREER_INTERVIEW_UPDATED', jsonb_build_object('proposal_id', pr.id, 'status', 'WITHDRAWN'));
    return private.interview_proposal_json(pr);
  end if;

  if pr.side <> 'CANDIDATE' then raise exception 'CONFLICT: This is your own proposal. Wait for the candidate, or withdraw it.' using errcode = 'P0001'; end if;
  v_problem := private.interview_gate_problem(a);
  if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
  v_round := coalesce(nullif(d ->> 'round', ''), pr.round, 'HR');
  v_location := nullif(btrim(coalesce(d ->> 'location', '')), '');
  v_mode := coalesce(nullif(d ->> 'mode', ''), pr.mode);
  if v_round not in ('HR', 'DEPARTMENT_HEAD', 'MANAGEMENT') then raise exception 'VALIDATION_ERROR: Choose the interview round.' using errcode = 'P0001'; end if;
  if v_mode is not null and v_mode not in ('IN_PERSON', 'PHONE', 'VIDEO', 'OTHER') then raise exception 'VALIDATION_ERROR: Choose the interview mode.' using errcode = 'P0001'; end if;

  if p_action = 'ACCEPT' then
    if v_location is null or length(v_location) > 1000 then raise exception 'VALIDATION_ERROR: Enter where or how the interview takes place.' using errcode = 'P0001'; end if;
    if pr.starts_at < now() then raise exception 'CONFLICT: This time has passed. Ask the candidate for another.' using errcode = 'P0001'; end if;
    update public.career_interview_proposals set status = 'ACCEPTED', responded_by = auth.uid(), responded_at = now(), round = v_round, location = v_location, mode = v_mode where id = pr.id returning * into pr;
    n := private.career_interview_book(a, v_round, pr.starts_at, v_location, v_mode, 'HR');
    update public.career_interview_proposals set interview_id = n.id where id = pr.id returning * into pr;
  elsif p_action = 'COUNTER' then
    v_when := nullif(d ->> 'startsAt', '')::timestamptz;
    v_location := coalesce(v_location, pr.location);
    if v_location is null or length(v_location) > 1000 then raise exception 'VALIDATION_ERROR: Enter where or how the interview takes place.' using errcode = 'P0001'; end if;
    v_problem := private.interview_time_problem(v_when, 1);
    if v_problem is not null then raise exception '%', v_problem using errcode = 'P0001'; end if;
    if (select count(*) from public.career_interview_proposals x where x.application_id = a.id) >= 10 then
      raise exception 'CONFLICT: There have been too many proposals. Schedule the interview directly.' using errcode = 'P0001';
    end if;
    update public.career_interview_proposals set status = 'COUNTERED', responded_by = auth.uid(), responded_at = now(), reply_reason = v_note where id = pr.id;
    insert into public.career_interview_proposals (application_id, side, proposed_by, starts_at, round, location, mode, note)
    values (a.id, 'HR', auth.uid(), v_when, v_round, v_location, v_mode, v_note) returning * into np;
    perform private.career_event(a.applicant_id, a.id, 'CAREER_INTERVIEW_UPDATED', jsonb_build_object('proposal_id', np.id, 'status', 'PROPOSED', 'starts_at', np.starts_at));
    return private.interview_proposal_json(np);
  else
    if v_note is null or length(v_note) < 3 then raise exception 'VALIDATION_ERROR: Write why, so the candidate can suggest another time.' using errcode = 'P0001'; end if;
    update public.career_interview_proposals set status = 'DECLINED', responded_by = auth.uid(), responded_at = now(), reply_reason = v_note where id = pr.id returning * into pr;
    perform private.career_event(a.applicant_id, a.id, 'CAREER_INTERVIEW_UPDATED', jsonb_build_object('proposal_id', pr.id, 'status', 'DECLINED'));
  end if;
  return private.interview_proposal_json(pr);
end $$;
revoke all on function public.recruiter_interview_reply(uuid, text, jsonb) from public, anon;
grant execute on function public.recruiter_interview_reply(uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

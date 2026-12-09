-- HR can see how a portal test went: warnings (leaving full screen / switching tab), how it ended (candidate pressed Submit, time ran out, or the
-- third warning submitted it) and which questions were answered wrongly. Read-only for HR; safe to run twice; old code ignores the new column.

alter table public.career_attempts add column if not exists submit_reason text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'career_attempts_submit_reason_check') then
    alter table public.career_attempts add constraint career_attempts_submit_reason_check check (submit_reason is null or submit_reason in ('WARNINGS'));
  end if;
end $$;

-- career_assessment_flag (20270424000200) again, with one addition: the attempt is marked as submitted by the warning limit before it is finished.
create or replace function public.career_assessment_flag(p_id uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  a public.career_attempts;
  v_limit constant integer := 3;
  v_n integer;
begin
  if p_kind not in ('LEFT_FULLSCREEN', 'TAB_HIDDEN', 'WINDOW_BLUR', 'NO_FULLSCREEN', 'BLOCKED_KEY') then
    raise exception 'VALIDATION_ERROR: Unknown test event.' using errcode = 'P0001';
  end if;
  select x.* into a from public.career_attempts x join public.career_applications c on c.id = x.application_id
   where x.id = p_id and c.applicant_id = me for update of x;
  if a.id is null then raise exception 'NOT_FOUND: Assessment not found.' using errcode = 'P0001'; end if;
  if a.started_at is null or a.submitted_at is not null then
    return jsonb_build_object('warnings', jsonb_array_length(a.integrity_events), 'limit', v_limit, 'submitted', a.submitted_at is not null);
  end if;
  if jsonb_array_length(a.integrity_events) > 0
     and (a.integrity_events -> -1 ->> 'at')::timestamptz > clock_timestamp() - interval '3 seconds' then
    return jsonb_build_object('warnings', jsonb_array_length(a.integrity_events), 'limit', v_limit, 'submitted', false);
  end if;
  update public.career_attempts
     set integrity_events = integrity_events || jsonb_build_array(jsonb_build_object('kind', p_kind, 'at', clock_timestamp()))
   where id = a.id returning jsonb_array_length(integrity_events) into v_n;
  if v_n >= v_limit then
    update public.career_attempts set submit_reason = 'WARNINGS' where id = a.id;
    perform private.career_finish(a.id);
  end if;
  return jsonb_build_object('warnings', v_n, 'limit', v_limit, 'submitted', v_n >= v_limit);
end $$;
revoke all on function public.career_assessment_flag(uuid, text) from public, anon;
grant execute on function public.career_assessment_flag(uuid, text) to authenticated;

-- One application's tests, for the HR candidate profile. Same access rule as the rest of the profile (the responsible Recruiter, or HR leadership).
create or replace function public.recruiter_assessment_review(p_application uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.recruiter_assert_access(p_application);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'attemptId', a.id, 'title', t.title, 'startedAt', a.started_at, 'submittedAt', a.submitted_at, 'score', a.score, 'passed', a.passed,
      'passPercent', t.pass_percent, 'questionCount', jsonb_array_length(t.questions),
      'warnings', jsonb_array_length(a.integrity_events),
      'events', a.integrity_events,
      'submittedBy', case when a.submitted_at is null then null
                          when a.submit_reason = 'WARNINGS' then 'WARNINGS'
                          when a.deadline is not null and a.submitted_at >= a.deadline then 'TIME_UP'
                          else 'MANUAL' end,
      'answers', case when a.submitted_at is null then '[]'::jsonb else (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'number', q.ord, 'prompt', q.value ->> 'prompt', 'options', q.value -> 'options',
                 'correct', (q.value ->> 'correct')::integer,
                 'chosen', case when a.answers ? ((q.ord - 1)::text) then (a.answers ->> ((q.ord - 1)::text))::integer end,
                 'isCorrect', coalesce((a.answers ->> ((q.ord - 1)::text))::integer = (q.value ->> 'correct')::integer, false)) order by q.ord), '[]'::jsonb)
          from jsonb_array_elements(t.questions) with ordinality q(value, ord)) end
    ) order by a.started_at desc)
    from public.career_attempts a join public.career_tests t on t.id = a.test_id
   where a.application_id = p_application and a.started_at is not null), '[]'::jsonb);
end $$;
revoke all on function public.recruiter_assessment_review(uuid) from public, anon;
grant execute on function public.recruiter_assessment_review(uuid) to authenticated;
notify pgrst, 'reload schema';

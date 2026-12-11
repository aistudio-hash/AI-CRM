-- Locked test page: the second warning (not the third) submits the test. career_assessment_flag as in 20270424000300, with the limit at 2.
-- Safe to run twice. The careers site shows the same number (src/components/TestRunner.tsx WARNING_LIMIT) and the HR review (TestReview.tsx) too.
-- A test already running with 2 or more warnings is submitted by its next event.

create or replace function public.career_assessment_flag(p_id uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  a public.career_attempts;
  v_limit constant integer := 2;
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
notify pgrst, 'reload schema';

-- Locked test page: the careers site reports when a candidate leaves full screen or switches tab/window during a test. The server counts them,
-- keeps the list for HR, and submits the test itself once the allowed number of warnings is used up. A browser cannot stop a second screen or a
-- screenshot; this records and limits what it can see. Safe to run twice; old code ignores the new column.

alter table public.career_attempts add column if not exists integrity_events jsonb not null default '[]'::jsonb;

create or replace function public.career_assessment_flag(p_id uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.career_me_id();
  a public.career_attempts;
  v_limit constant integer := 3;
  v_n integer;
begin
  if p_kind not in ('LEFT_FULLSCREEN', 'TAB_HIDDEN', 'WINDOW_BLUR', 'NO_FULLSCREEN') then
    raise exception 'VALIDATION_ERROR: Unknown test event.' using errcode = 'P0001';
  end if;
  select x.* into a from public.career_attempts x join public.career_applications c on c.id = x.application_id
   where x.id = p_id and c.applicant_id = me for update of x;
  if a.id is null then raise exception 'NOT_FOUND: Assessment not found.' using errcode = 'P0001'; end if;
  if a.started_at is null or a.submitted_at is not null then
    return jsonb_build_object('warnings', jsonb_array_length(a.integrity_events), 'limit', v_limit, 'submitted', a.submitted_at is not null);
  end if;
  -- a flood of events from one window counts once per few seconds
  if jsonb_array_length(a.integrity_events) > 0
     and (a.integrity_events -> -1 ->> 'at')::timestamptz > clock_timestamp() - interval '3 seconds' then
    return jsonb_build_object('warnings', jsonb_array_length(a.integrity_events), 'limit', v_limit, 'submitted', false);
  end if;
  update public.career_attempts
     set integrity_events = integrity_events || jsonb_build_array(jsonb_build_object('kind', p_kind, 'at', clock_timestamp()))
   where id = a.id returning jsonb_array_length(integrity_events) into v_n;
  if v_n >= v_limit then perform private.career_finish(a.id); end if;
  return jsonb_build_object('warnings', v_n, 'limit', v_limit, 'submitted', v_n >= v_limit);
end $$;
revoke all on function public.career_assessment_flag(uuid, text) from public, anon;
grant execute on function public.career_assessment_flag(uuid, text) to authenticated;
notify pgrst, 'reload schema';

-- =============================================================================
-- Sales performance evaluation, stage 7: the motivation notices that did not exist yet (docs/SALES_PERFORMANCE.md, stage 7).
-- Needs 20270617000100 (motivation) and 20270629000100 (stored reports). Safe to run twice; changes no existing function or table and deletes nothing.
--
-- Already there, and unchanged: 50%, 80% and the whole daily target for calls and demos, the monthly revenue target, all follow-ups done, the evening reminder,
-- the weekly and monthly summaries. New:
--  1. MONTHLY TARGETS of the other parts of the score (leads contacted, follow-ups, demos, leads pitched, quotations, customers won): a notice at 80% and at 100%.
--     The number is the monthly target as it was set (department before role), so nobody is congratulated early because a target began in the middle of the month.
--  2. PERSONAL BEST: the score of the week or month that just ended is higher than every earlier one.
--  3. BETTER THAN THE WEEK BEFORE: at least 1 point. A lower score is never mentioned.
-- Scores are read from the stored reports, never calculated again. Every notice goes through private.sm_emit: the motivation switch, the quiet hours, the daily limit
-- and the push setting apply, and only a person's own numbers are in it. No points are given and nothing here touches salary, wallet or incentives.
-- =============================================================================
do $$ begin
  if to_regprocedure('private.sm_demo_target_row(uuid, date)') is null or to_regprocedure('private.sp_report_store(uuid[], text, date, date)') is null then
    raise exception 'PREREQUISITE_MISSING: run 20270617000100, 20270618000100, 20270619000100 and 20270629000100 (supabase/migrations) first. Nothing was changed.';
  end if;
end $$;

-- What was looked at: MONTH_TARGETS, once an hour in the running month; WEEK_SCORE and MONTH_SCORE, once for each period that ended
create table if not exists public.sales_performance_notice_checks (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('MONTH_TARGETS', 'WEEK_SCORE', 'MONTH_SCORE')),
  from_day date not null,
  checked_at timestamptz not null default now(),
  outcome text not null check (outcome in ('NOTICE', 'NOTHING_DUE', 'FAILED')),
  primary key (profile_id, kind, from_day)
);
alter table public.sales_performance_notice_checks enable row level security;
revoke all on public.sales_performance_notice_checks from public, anon, authenticated;

-- "1 demo completed", "16 demos completed"
create or replace function private.sp_done_text(p_metric text, n numeric)
returns text language sql immutable set search_path = '' as $$
  select trim_scale(n)::text || ' ' || case p_metric
    when 'LEADS_CONTACTED' then case when n = 1 then 'lead contacted' else 'leads contacted' end
    when 'FOLLOW_UPS' then case when n = 1 then 'follow-up done' else 'follow-ups done' end
    when 'DEMOS_COMPLETED' then case when n = 1 then 'demo completed' else 'demos completed' end
    when 'LEADS_PITCHED' then case when n = 1 then 'lead pitched' else 'leads pitched' end
    when 'QUOTATIONS' then case when n = 1 then 'quotation sent' else 'quotations sent' end
    when 'CONVERSIONS' then case when n = 1 then 'customer won' else 'customers won' end end
$$;
revoke all on function private.sp_done_text(text, numeric) from public, anon, authenticated;

-- Has the person had as many notices today as the settings allow? The same count as private.sm_emit, which would use such a notice up without showing it. The ones here
-- come once a month or once a week, so they wait for the next day instead.
create or replace function private.sp_notices_full(p_profile uuid, p_day date, p_cap integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select count(*) >= p_cap from public.sales_motivation_events e where e.profile_id = p_profile and e.status = 'SENT' and e.day = p_day and e.kind <> 'TARGET_SET'
$$;
revoke all on function private.sp_notices_full(uuid, date, integer) from public, anon, authenticated;

-- The monthly targets of these people (one call: the figures cost the same for one person as for many). One notice for a person in one check, the best news first;
-- the next one follows at the next check. Returns the number of notices.
create or replace function private.sp_month_target_notices(p_people uuid[], p_at timestamptz)
returns integer language plpgsql security definer set search_path = '' set jit = off as $$
declare
  v_day date := private.sm_day(p_at);
  v_from date := date_trunc('month', private.sm_day(p_at)::timestamp)::date;
  v_key text := to_char(private.sm_day(p_at), 'YYYYMM');
  n integer := 0;
  v_note uuid;
  r record;
begin
  for r in
    with fig as materialized (select f.profile_id as id, private.sm_role_of(f.profile_id) as role, f.figures as fg from private.sp_figures(p_people, v_from, v_day) f),
    reached as (
      select f.id, z.metric, (f.fg ->> z.fig)::numeric as done, private.sp_target(f.id, f.role, z.metric, v_day, 'MONTH') as target
        from fig f cross join (values ('LEADS_CONTACTED', 'leadsContacted'), ('FOLLOW_UPS', 'followUpsDone'), ('DEMOS_COMPLETED', 'demosCompleted'), ('LEADS_PITCHED', 'leadsPitched'),
                                      ('QUOTATIONS', 'quotationsSent'), ('CONVERSIONS', 'conversions')) z(metric, fig)
       where f.role is not null
         -- a demo target of the person, team or department is a daily one and replaces the role's number, as in the score
         and not (z.metric = 'DEMOS_COMPLETED' and f.role = 'BUSINESS_ASSOCIATE' and (private.sm_demo_target_row(f.id, v_day)).id is not null)),
    due as (
      select q.*, q.done >= q.target as whole from reached q
       where q.target > 0 and q.done * 100 >= q.target * 80
         and not exists (select 1 from public.sales_motivation_events e where e.dedupe_key = 'PT100:' || q.id || ':' || v_key || ':' || q.metric)
         and (q.done >= q.target or not exists (select 1 from public.sales_motivation_events e where e.dedupe_key = 'PT80:' || q.id || ':' || v_key || ':' || q.metric)))
    select distinct on (d.id) d.* from due d order by d.id, d.whole desc, d.done / d.target desc, d.metric
  loop
    if r.whole then
      v_note := private.sm_emit(r.id, 'MONTH_TARGET_DONE', 'ACHIEVEMENT', r.metric, v_day, 'PT100:' || r.id || ':' || v_key || ':' || r.metric, 'Monthly target reached',
        'Congratulations! ' || private.sp_done_text(r.metric, r.done) || ' this month: you reached your target of ' || trim_scale(r.target) || '.', 0, null, p_at);
    else
      v_note := private.sm_emit(r.id, 'MONTH_TARGET_80', 'TARGET', r.metric, v_day, 'PT80:' || r.id || ':' || v_key || ':' || r.metric, 'Close to your monthly target',
        private.sp_done_text(r.metric, r.done) || ' this month, ' || floor(r.done * 100 / r.target) || '% of your target of ' || trim_scale(r.target) || '. Almost there!', 0, null, p_at);
    end if;
    if v_note is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function private.sp_month_target_notices(uuid[], timestamptz) from public, anon, authenticated;

-- What the report of a week or month that is over is worth telling: the personal best, else (a week) better than the week before, else nothing.
-- Compared with reports in force (a correction counts), with a rating, and made in the same Sales role.
create or replace function private.sp_score_notice(p_report uuid)
returns table (kind text, title text, body text) language plpgsql stable security definer set search_path = '' as $$
declare
  r public.sales_performance_reports;
  v_score numeric;
  v_best numeric;
  v_count integer;
  v_before numeric;
  v_week boolean;
begin
  select * into r from public.sales_performance_reports x where x.id = p_report and x.superseded_at is null;
  if r.id is null or r.kind not in ('WEEK', 'MONTH') or r.score is null or r.rating = 'NOT_ENOUGH_DATA' then return; end if;
  v_week := r.kind = 'WEEK';
  v_score := trim_scale(round(r.score, 1));
  select max(trim_scale(round(x.score, 1))), count(*), max(trim_scale(round(x.score, 1))) filter (where x.from_day = r.from_day - 7) into v_best, v_count, v_before
    from public.sales_performance_reports x
   where x.profile_id = r.profile_id and x.kind = r.kind and x.from_day < r.from_day and x.superseded_at is null and x.sales_role = r.sales_role
     and x.score is not null and x.rating <> 'NOT_ENOUGH_DATA';
  -- "best" means something only after a few: 3 earlier weeks, 2 earlier months
  if v_count >= (case when v_week then 3 else 2 end) and v_score > v_best then
    kind := 'PERSONAL_BEST';
    title := case when v_week then 'Your best week so far' else 'Your best month so far' end;
    body := 'Your performance score ' || case when v_week then 'last week' else 'in ' || to_char(r.from_day, 'FMMonth YYYY') end || ' was ' || v_score
            || ', the highest of your ' || (v_count + 1) || case when v_week then ' weeks' else ' months' end || '. Congratulations!';
    return next;
  elsif v_week and v_score >= v_before + 1 then
    kind := 'SCORE_UP';
    title := 'Better than the week before';
    body := 'Your performance score last week was ' || v_score || ', up from ' || v_before || ' the week before. Keep it up!';
    return next;
  end if;
end $$;
revoke all on function private.sp_score_notice(uuid) from public, anon, authenticated;

-- Called by the server's 5-minute run. A bounded number of people each time; the next run goes on.
create or replace function public.sales_performance_notices_run(p_now timestamptz default now(), p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = '' set jit = off as $$
declare
  s public.sales_motivation_settings := private.sm_settings();
  v_day date := private.sm_day(p_now);
  v_month date := date_trunc('month', private.sm_day(p_now)::timestamp)::date;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_out jsonb := '{"targets": 0, "scores": 0, "failed": 0}';
  v_targets integer := 0;
  v_scores integer := 0;
  v_failed integer := 0;
  v_ids uuid[];
  v_id uuid;
  v_note uuid;
  v_outcome text;
  r record;
  t record;
begin
  if not s.enabled then return v_out || '{"skipped": "DISABLED"}'; end if;
  if private.sm_is_quiet(p_now) then return v_out || '{"skipped": "QUIET_HOURS"}'; end if;
  if not pg_try_advisory_xact_lock(hashtext('sales_performance_notices_run')) then return v_out || '{"skipped": "BUSY"}'; end if;

  -- ---- the scores of the week and month that ended, from 11:00 (after the summary and the morning message) and until 3 days later. With the switch of the summaries
  if s.summaries_enabled and (p_now at time zone 'Asia/Kolkata')::time >= time '11:00' then
    for r in
      select q.id, q.profile_id, q.kind, q.from_day from public.sales_performance_reports q
       where q.superseded_at is null and q.to_day between v_day - 3 and v_day - 1
         and (q.kind = 'WEEK' and q.from_day = date_trunc('week', v_day::timestamp)::date - 7 or q.kind = 'MONTH' and q.from_day = (v_month - interval '1 month')::date)
         and not exists (select 1 from public.sales_performance_notice_checks c where c.profile_id = q.profile_id and c.kind = q.kind || '_SCORE' and c.from_day = q.from_day)
         and not private.sp_notices_full(q.profile_id, v_day, s.daily_cap)
       order by q.kind, q.profile_id limit v_limit
    loop
      v_outcome := 'NOTHING_DUE';
      begin
        for t in select * from private.sp_score_notice(r.id) loop
          v_note := private.sm_emit(r.profile_id, t.kind, 'ACHIEVEMENT', 'SCORE', v_day, 'PS:' || r.profile_id || ':' || r.kind || ':' || r.from_day, t.title, t.body, 0, null, p_now);
          v_outcome := 'NOTICE';
          if v_note is not null then v_scores := v_scores + 1; end if;
        end loop;
      exception when others then
        v_outcome := 'FAILED';
        v_failed := v_failed + 1;
        insert into public.audit_logs (action, entity_type, entity_id, metadata)
        values ('SP_ERROR', 'sales_performance', r.profile_id, jsonb_build_object('job', 'SCORE_NOTICE', 'kind', r.kind, 'from', r.from_day, 'error', left(sqlerrm, 300)));
      end;
      insert into public.sales_performance_notice_checks (profile_id, kind, from_day, checked_at, outcome) values (r.profile_id, r.kind || '_SCORE', r.from_day, p_now, v_outcome) on conflict do nothing;
    end loop;
  end if;

  -- ---- the monthly targets: whoever has one and was not looked at in the last hour (a failure: in the last day) ------------------------------------------------
  select array_agg(x.id) into v_ids from (
    select p.id from public.profiles p join public.teams m on m.id = p.team_id and m.department_id = p.department_id and m.division = 'SALES'
      left join public.sales_performance_notice_checks c on c.profile_id = p.id and c.kind = 'MONTH_TARGETS' and c.from_day = v_month
     where p.status = 'ACTIVE' and p.role = 'TEAM_MEMBER' and private.sm_role_of(p.id) is not null
       and (c.checked_at is null or c.checked_at <= p_now - case when c.outcome = 'FAILED' then interval '1 day' else interval '1 hour' end)
       and exists (select 1 from public.sales_motivation_targets g where g.sales_role = private.sm_role_of(p.id) and g.monthly_value is not null
                      and g.metric in ('LEADS_CONTACTED', 'FOLLOW_UPS', 'DEMOS_COMPLETED', 'LEADS_PITCHED', 'QUOTATIONS', 'CONVERSIONS')
                      and g.effective_from <= v_day and (g.effective_to is null or g.effective_to >= v_day))
       and not private.sp_notices_full(p.id, v_day, s.daily_cap)
     order by c.checked_at nulls first, p.id limit v_limit) x;
  if v_ids is not null then
    v_outcome := 'NOTHING_DUE';
    begin
      v_targets := private.sp_month_target_notices(v_ids, p_now);
      insert into public.sales_performance_notice_checks as k (profile_id, kind, from_day, checked_at, outcome) select u, 'MONTH_TARGETS', v_month, p_now, 'NOTHING_DUE' from unnest(v_ids) u
        on conflict (profile_id, kind, from_day) do update set checked_at = excluded.checked_at, outcome = excluded.outcome;
    exception when others then      -- one by one, so that one person's data does not keep everybody else's notice away
      v_targets := 0;
      foreach v_id in array v_ids loop
        v_outcome := 'NOTHING_DUE';
        begin
          v_targets := v_targets + private.sp_month_target_notices(array[v_id], p_now);
        exception when others then
          v_outcome := 'FAILED';
          v_failed := v_failed + 1;
          insert into public.audit_logs (action, entity_type, entity_id, metadata)
          values ('SP_ERROR', 'sales_performance', v_id, jsonb_build_object('job', 'MONTH_TARGETS', 'from', v_month, 'error', left(sqlerrm, 300)));
        end;
        insert into public.sales_performance_notice_checks as k (profile_id, kind, from_day, checked_at, outcome) values (v_id, 'MONTH_TARGETS', v_month, p_now, v_outcome)
          on conflict (profile_id, kind, from_day) do update set checked_at = excluded.checked_at, outcome = excluded.outcome;
      end loop;
    end;
  end if;
  return jsonb_build_object('targets', v_targets, 'scores', v_scores, 'failed', v_failed);
end $$;
revoke all on function public.sales_performance_notices_run(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.sales_performance_notices_run(timestamptz, integer) to service_role;

notify pgrst, 'reload schema';

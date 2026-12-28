-- =============================================================================
-- Sales performance evaluation: the weekly and the monthly report is sent to HR by itself (docs/SALES_PERFORMANCE.md, "The report for HR").
-- Needs 20270629000100 (stored reports). Safe to run twice; changes no figure, score or report and deletes nothing.
--
-- Until now HR had to open the Sales performance screen. Now everybody in HR who may read these reports gets a notice with the report in short, and a push on their devices,
-- on the first working day after a week or month is over, from 10:00. The notice opens the whole report of that week or month.
-- Who: central HR (not a Recruiter) about everybody, a department's own HR about their department: the same people and the same scope as private.perf_visible on the screen.
-- =============================================================================
do $$ begin
  if to_regprocedure('public.sales_performance_reports_run(timestamptz, integer, integer)') is null then
    raise exception 'PREREQUISITE_MISSING: run supabase/migrations/20270629000100_sales_performance_reports.sql first. Nothing was changed.';
  end if;
end $$;

-- who was sent which report; one row each, so nobody gets it twice
create table if not exists public.sales_performance_hr_sends (
  kind text not null check (kind in ('WEEK', 'MONTH')),
  from_day date not null,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  outcome text not null check (outcome in ('SENT', 'FAILED')),
  sent_at timestamptz not null default now(),
  primary key (recipient_id, kind, from_day)
);
alter table public.sales_performance_hr_sends enable row level security;
revoke all on public.sales_performance_hr_sends from public, anon, authenticated;

alter table public.notification_deliveries drop constraint if exists notification_deliveries_kind_check;
alter table public.notification_deliveries add constraint notification_deliveries_kind_check
  check (kind in ('ATTENDANCE_REMINDER', 'TEST', 'SA_ATTENDANCE', 'COMPANY_NOTICE', 'MEETING', 'SALES_MOTIVATION', 'HR_REPORT'));

-- HR, and whom the report is about: null = everybody, else that department only
create or replace function private.sp_hr_recipients()
returns table (profile_id uuid, scope_department uuid) language sql stable security definer set search_path = '' as $$
  select p.id, case when d.slug <> 'hr' then private.base_department(p.department_id) end
    from public.profiles p join public.departments d on d.id = p.department_id
   where p.status = 'ACTIVE'
     and ((d.slug = 'hr' and p.role in ('DEPARTMENT_HEAD', 'TEAM_HEAD', 'TEAM_MEMBER') and not coalesce(p.is_operations_head, false) and coalesce(p.hr_sub_role, '') <> 'HR_RECRUITER')
       or (d.slug not in ('hr', 'accounts') and p.role = 'TEAM_MEMBER' and p.hr_sub_role = 'HR_DEPARTMENT'))
$$;
revoke all on function private.sp_hr_recipients() from public, anon, authenticated;

-- "Asha One (91.5), Binod Two (80) and 3 more"
create or replace function private.sp_name_list(p_names text[], p_most integer)
returns text language sql immutable set search_path = '' as $$
  select array_to_string(p_names[1:p_most], ', ') || case when cardinality(p_names) > p_most then ' and ' || (cardinality(p_names) - p_most) || ' more' else '' end
$$;
revoke all on function private.sp_name_list(text[], integer) from public, anon, authenticated;

-- The report in short, from the stored reports in force. No row when there is nobody in the scope. push: without a name, because it shows on a locked phone
create or replace function private.sp_hr_report_text(p_kind text, p_from date, p_department uuid)
returns table (title text, body text, push text) language plpgsql stable security definer set search_path = '' as $$
declare
  v_run public.sales_performance_runs;
  v_people integer;
  v_rated integer;
  v_avg numeric;
  v_ratings text;
  v_best text[];
  v_low text[];
  v_failed integer;
begin
  select * into v_run from public.sales_performance_runs r where r.kind = p_kind and r.from_day = p_from and r.finished_at is not null and not r.skipped;
  if v_run.kind is null then return; end if;
  with q as (
    select p.full_name || ' (' || trim_scale(round(r.score, 1)) || ')' as who, p.full_name as name, r.score, r.rating, r.score is not null and r.rating <> 'NOT_ENOUGH_DATA' as rated
      from public.sales_performance_reports r join public.profiles p on p.id = r.profile_id
     where r.kind = p_kind and r.from_day = p_from and r.superseded_at is null and (p_department is null or private.base_department(r.department_id) = p_department))
  select count(*), count(*) filter (where q.rated), trim_scale(round(avg(q.score) filter (where q.rated), 1)),
         array_agg(q.who order by q.score desc, q.name) filter (where q.rated and q.rating in ('OUTSTANDING', 'EXCELLENT', 'GOOD')),
         array_agg(q.who order by q.score, q.name) filter (where q.rated and q.rating in ('NEEDS_IMPROVEMENT', 'REQUIRES_ATTENTION'))
    into v_people, v_rated, v_avg, v_best, v_low from q;
  if v_people = 0 then return; end if;
  select string_agg(z.label || ' ' || c.n, ', ' order by z.o) into v_ratings
    from (values (1, 'OUTSTANDING', 'Outstanding'), (2, 'EXCELLENT', 'Excellent'), (3, 'GOOD', 'Good'), (4, 'NEEDS_IMPROVEMENT', 'Needs improvement'), (5, 'REQUIRES_ATTENTION', 'Requires attention')) z(o, rating, label)
    join (select r.rating, count(*) as n from public.sales_performance_reports r where r.kind = p_kind and r.from_day = p_from and r.superseded_at is null and r.score is not null
             and (p_department is null or private.base_department(r.department_id) = p_department) group by r.rating) c on c.rating = z.rating;
  select count(*) into v_failed from public.profiles p
   where p.id = any (v_run.failed) and (p_department is null or private.base_department(p.department_id) = p_department)
     and not exists (select 1 from public.sales_performance_reports r where r.profile_id = p.id and r.kind = p_kind and r.from_day = p_from);

  title := case when p_kind = 'WEEK' then 'Weekly sales performance report: ' || to_char(p_from, 'FMDD Mon') || ' to ' || to_char(v_run.to_day, 'FMDD Mon YYYY')
                else 'Monthly sales performance report: ' || to_char(p_from, 'FMMonth YYYY') end;
  push := case when v_people = 1 then '1 person' else v_people || ' people' end || case when v_rated > 0 then ', average score ' || v_avg || ' of 100' else ', nobody with a rating yet' end || '.';
  body := push || coalesce(' Ratings: ' || v_ratings || '.', '')
    || coalesce(' Highest: ' || private.sp_name_list(v_best, 3) || '.', '')
    || coalesce(' Need attention: ' || private.sp_name_list(v_low, 10) || '.', '')
    || case when v_people > v_rated and v_rated > 0 then ' Not enough data for a rating: ' || (v_people - v_rated) || '.' else '' end
    || case when v_failed > 0 then ' Reports that could not be made: ' || v_failed || '.' else '' end
    || ' Open this notice for the whole report.';
  push := push || ' Tap to open the report.';
  return next;
end $$;
revoke all on function private.sp_hr_report_text(text, date, uuid) from public, anon, authenticated;

-- Called by the server's 5-minute run, after the reports are stored. A report is sent for a week after its period ended at most, so nothing old arrives when this is run first
create or replace function public.sales_performance_hr_report_run(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_day date := private.sm_day(p_now);
  v_time time := (p_now at time zone 'Asia/Kolkata')::time;
  v_sent integer := 0;
  v_failed integer := 0;
  r record;
  t record;
begin
  if v_time < time '10:00' or v_time >= time '20:00' then return '{"sent": 0, "failed": 0, "skipped": "NOT_NOW"}'; end if;
  if not private.office_working_day(v_day) then return '{"sent": 0, "failed": 0, "skipped": "NOT_A_WORKING_DAY"}'; end if;
  if not pg_try_advisory_xact_lock(hashtext('sales_performance_hr_report_run')) then return '{"sent": 0, "failed": 0, "skipped": "BUSY"}'; end if;
  for r in
    select q.kind, q.from_day, q.to_day, h.profile_id, h.scope_department
      from public.sales_performance_runs q cross join private.sp_hr_recipients() h
     where q.kind in ('WEEK', 'MONTH') and q.finished_at is not null and not q.skipped and q.to_day between v_day - 7 and v_day - 1
       and not exists (select 1 from public.sales_performance_hr_sends s where s.recipient_id = h.profile_id and s.kind = q.kind and s.from_day = q.from_day
                          and (s.outcome = 'SENT' or s.sent_at > p_now - interval '1 day'))        -- a failure is tried again the next day
     order by q.to_day, q.kind desc, h.profile_id
  loop
    begin
      for t in select * from private.sp_hr_report_text(r.kind, r.from_day, r.scope_department) loop
        perform private.notify(r.profile_id, 'SALES_PERFORMANCE_REPORT', t.title, left(t.body, 2000), 'sales_performance_report', null::uuid,
          jsonb_build_object('reportKind', r.kind, 'reportFrom', r.from_day));
        insert into public.notification_deliveries (kind, profile_id, subscription_id, device_label, title, body, tag, url, expires_at, next_attempt_at)
        select 'HR_REPORT', r.profile_id, d.id, d.label, left(t.title, 120), left(t.push, 300), 'sales-report-' || r.kind || '-' || r.from_day,
               '/?open=sales-report&kind=' || r.kind || '&from=' || r.from_day, now() + interval '24 hours', now()
          from (select x.id, x.label from public.push_subscriptions x where x.profile_id = r.profile_id and x.active order by x.created_at desc limit 10) d;
        insert into public.sales_performance_hr_sends as k (kind, from_day, recipient_id, outcome, sent_at) values (r.kind, r.from_day, r.profile_id, 'SENT', p_now)
          on conflict (recipient_id, kind, from_day) do update set outcome = 'SENT', sent_at = excluded.sent_at;
        v_sent := v_sent + 1;
      end loop;
    exception when others then        -- one person's failure keeps nobody else's report away
      v_failed := v_failed + 1;
      insert into public.sales_performance_hr_sends as k (kind, from_day, recipient_id, outcome, sent_at) values (r.kind, r.from_day, r.profile_id, 'FAILED', p_now)
        on conflict (recipient_id, kind, from_day) do update set sent_at = excluded.sent_at;
      insert into public.audit_logs (action, entity_type, entity_id, metadata)
      values ('SP_ERROR', 'sales_performance', r.profile_id, jsonb_build_object('job', 'HR_REPORT', 'kind', r.kind, 'from', r.from_day, 'error', left(sqlerrm, 300)));
    end;
  end loop;
  return jsonb_build_object('sent', v_sent, 'failed', v_failed);
end $$;
revoke all on function public.sales_performance_hr_report_run(timestamptz) from public, anon, authenticated;
grant execute on function public.sales_performance_hr_report_run(timestamptz) to service_role;

notify pgrst, 'reload schema';

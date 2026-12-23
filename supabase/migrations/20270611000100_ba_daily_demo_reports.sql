-- =============================================================================
-- Business Associate: the automatic Daily Demo Report (docs/DEMO_MEETING_NOTES.md, "Daily Demo Report").
--
-- The report is the person's ordinary daily report (work_reports): same submission, one per person and day, same reviewers, notifications and audit.
-- What is new: at the moment it is submitted, the day's demos with their meeting notes and the figures are stored with it (ba_demo_reports), so a
-- later correction or sync never changes what was sent. Only a demo that had NO notes when it was sent shows them once they exist.
--
-- The figures are those of HR's Employee Performance (private.perf_employee), so the two can never disagree.
-- Who: the author; whoever may read the daily report (private.can_view_report); HR and management as in Employee Performance (private.perf_visible).
-- Nothing is deleted or changed in existing data. Safe to run twice. Run after 20270608000100_demo_meeting_notes.sql.
-- =============================================================================
do $$ begin
  if to_regclass('public.demo_meeting_notes') is null then
    raise exception 'Run 20270608000100_demo_meeting_notes.sql first, then this file again.';
  end if;
end $$;

create table if not exists public.ba_demo_reports (
  report_id uuid primary key references public.work_reports (id) on delete cascade,
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  demos jsonb not null check (jsonb_typeof(demos) = 'array'),
  sent_at timestamptz not null default now()
);
alter table public.ba_demo_reports enable row level security;
revoke all on public.ba_demo_reports from public, anon, authenticated;

-- every demo of the period, whatever became of it, with its notes (at most 300)
create or replace function private.ba_demo_rows(p_ba uuid, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg((private.demo_notes_row(d) - 'documentUrl') || jsonb_build_object('noShow', d.no_show) order by d.starts_at, d.id), '[]'::jsonb)
    from (select x.* from public.ba_demos x where x.assigned_to = p_ba
             and x.starts_at >= p_from::timestamp at time zone 'Asia/Kolkata' and x.starts_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata'
           order by x.starts_at, x.id limit 300) d
$$;
revoke all on function private.ba_demo_rows(uuid, date, date) from public, anon, authenticated;

-- conducted = the demo is recorded as Completed (as in Employee Performance); a client who did not come is a cancelled demo with no_show
create or replace function private.ba_demo_summary(p_ba uuid, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('demosScheduled', x.total, 'demosConducted', x.done, 'durationSeconds', x.secs, 'demosMissed', x.missed,
      'proposalsSent', f.v -> 'proposalsSent', 'amountProposed', f.v -> 'amountProposed', 'amountReceived', f.v -> 'amountReceived', 'followUps', f.v -> 'followUps')
    from (select count(*) as total, count(*) filter (where d.status = 'COMPLETED') as done,
                 coalesce(sum(n.duration_seconds) filter (where d.status = 'COMPLETED'), 0) as secs,
                 count(*) filter (where d.status = 'CANCELLED' or (d.no_show is not null and d.status <> 'COMPLETED')) as missed
            from public.ba_demos d left join public.demo_meeting_notes n on n.demo_id = d.id
           where d.assigned_to = p_ba
             and d.starts_at >= p_from::timestamp at time zone 'Asia/Kolkata' and d.starts_at < (p_to + 1)::timestamp at time zone 'Asia/Kolkata') x,
         (select private.perf_employee(p_ba, 'BUSINESS_ASSOCIATE', p_from, p_to) as v) f
$$;
revoke all on function private.ba_demo_summary(uuid, date, date) from public, anon, authenticated;

create or replace function private.ba_demo_has_notes(p_demo jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_demo ->> 'summary', p_demo ->> 'requirements', p_demo ->> 'discussion', p_demo ->> 'actionItems', p_demo ->> 'followUp') is not null
$$;
revoke all on function private.ba_demo_has_notes(jsonb) from public, anon, authenticated;

-- What was sent. A demo without notes at that moment shows today's state of its notes; everything else is exactly as it was sent
create or replace function private.ba_demo_sent_rows(p_demos jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(case when private.ba_demo_has_notes(s.v) or live.v is null then s.v
      else s.v || jsonb_build_object('summary', live.v -> 'summary', 'requirements', live.v -> 'requirements', 'discussion', live.v -> 'discussion',
        'actionItems', live.v -> 'actionItems', 'followUp', live.v -> 'followUp', 'source', live.v -> 'source', 'edited', live.v -> 'edited',
        'syncStatus', live.v -> 'syncStatus', 'syncNote', live.v -> 'syncNote',
        'actualStart', coalesce(s.v ->> 'actualStart', live.v ->> 'actualStart'), 'actualEnd', coalesce(s.v ->> 'actualEnd', live.v ->> 'actualEnd'),
        'durationSeconds', coalesce((s.v ->> 'durationSeconds')::integer, (live.v ->> 'durationSeconds')::integer),
        'notesAddedLater', private.ba_demo_has_notes(live.v)) end order by s.n), '[]'::jsonb)
    from jsonb_array_elements(p_demos) with ordinality s(v, n)
    left join lateral (select private.demo_notes_row(d) as v from public.ba_demos d
                        where d.id = (s.v ->> 'demoId')::uuid and not private.ba_demo_has_notes(s.v)) live on true
$$;
revoke all on function private.ba_demo_sent_rows(jsonb) from public, anon, authenticated;

-- one report, as sent; a daily report sent before this existed shows the day's demos as they are now
create or replace function private.ba_demo_report_json(r public.work_reports)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.ba_demo_reports;
  v_demos jsonb;
begin
  select * into s from public.ba_demo_reports x where x.report_id = r.id;
  v_demos := case when s.report_id is null then private.ba_demo_rows(r.author_id, r.report_date, r.report_date) else private.ba_demo_sent_rows(s.demos) end;
  return jsonb_build_object('reportId', r.id, 'from', r.report_date, 'to', r.report_date, 'status', r.status,
    'submittedAt', coalesce(r.first_submitted_at, r.submitted_at), 'reviewComment', r.review_comment,
    'associate', jsonb_build_object('id', r.author_id, 'name', r.author_name), 'asSent', s.report_id is not null, 'demos', v_demos,
    'summary', case when s.report_id is null then private.ba_demo_summary(r.author_id, r.report_date, r.report_date)
      -- a duration Google gave later belongs to the notes that came later
      else s.summary || jsonb_build_object('durationSeconds', (select coalesce(sum((v ->> 'durationSeconds')::integer), 0) from jsonb_array_elements(v_demos) v where v ->> 'demoStatus' = 'COMPLETED')) end);
end $$;
revoke all on function private.ba_demo_report_json(public.work_reports) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Submitting: whichever form sent the daily report, the demos and notes are stored with it, in the same transaction
-- ---------------------------------------------------------------------------
create or replace function private.ba_demo_report_store()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.profiles p where p.id = new.author_id and p.sales_sub_role = 'BUSINESS_ASSOCIATE') then
    insert into public.ba_demo_reports (report_id, summary, demos)
    values (new.id, private.ba_demo_summary(new.author_id, new.report_date, new.report_date), private.ba_demo_rows(new.author_id, new.report_date, new.report_date))
    on conflict (report_id) do update set summary = excluded.summary, demos = excluded.demos, sent_at = now();
  end if;
  return null;
end $$;
revoke all on function private.ba_demo_report_store() from public, anon, authenticated;
drop trigger if exists ba_demo_report_store on public.work_reports;
create trigger ba_demo_report_store after update of status on public.work_reports for each row
  when (new.kind = 'MEMBER' and old.status in ('DRAFT', 'REVISION_REQUIRED') and new.status in ('SUBMITTED', 'PENDING_DEPARTMENT_HEAD'))
  execute function private.ba_demo_report_store();

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------
-- The caller's own demos and figures of a day or a period. One day that was already sent: as it was sent.
create or replace function public.ba_demo_report(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date := coalesce(p_from, v_today);
  v_to date := coalesce(p_to, v_from);
  r public.work_reports;
begin
  perform private.require_business_associate();
  if v_to < v_from then raise exception 'VALIDATION_ERROR: The end date is before the start date.' using errcode = 'P0001'; end if;
  if v_to - v_from > 92 then raise exception 'VALIDATION_ERROR: Choose a period of at most 93 days.' using errcode = 'P0001'; end if;
  if v_from = v_to then
    select * into r from public.work_reports x where x.author_id = me and x.report_date = v_from and x.status <> 'REJECTED' order by x.created_at desc limit 1;
    if r.id is not null and r.status not in ('DRAFT', 'REVISION_REQUIRED') then
      return private.ba_demo_report_json(r) || jsonb_build_object('google', private.demo_notes_google(me), 'canSend', false);
    end if;
  end if;
  return jsonb_build_object('reportId', r.id, 'from', v_from, 'to', v_to, 'status', r.status, 'submittedAt', null, 'reviewComment', r.review_comment,
    'associate', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = me), 'asSent', false,
    'summary', private.ba_demo_summary(me, v_from, v_to), 'demos', private.ba_demo_rows(me, v_from, v_to),
    'google', private.demo_notes_google(me), 'canSend', v_from = v_to and v_from <= v_today and v_from >= v_today - 60);
end $$;
revoke all on function public.ba_demo_report(date, date) from public, anon;
grant execute on function public.ba_demo_report(date, date) to authenticated;

-- a submitted report, for whoever may read it; null when its author is not a Business Associate
create or replace function public.ba_demo_report_get(p_report uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r public.work_reports;
begin
  select * into r from public.work_reports where id = p_report;
  if private.my_id() is null or r.id is null or r.status = 'DRAFT' or not (private.can_view_report(r) or private.perf_visible(r.author_id, r.department_id)) then
    raise exception 'NOT_FOUND: Report not found.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.ba_demo_reports s where s.report_id = r.id)
     and not exists (select 1 from public.profiles p where p.id = r.author_id and p.sales_sub_role = 'BUSINESS_ASSOCIATE') then
    return null;
  end if;
  return private.ba_demo_report_json(r);
end $$;
revoke all on function public.ba_demo_report_get(uuid) from public, anon;
grant execute on function public.ba_demo_report_get(uuid) to authenticated;

-- HR > Employee Performance: the submitted reports of the Business Associates the caller may see there, latest first, at most 50
create or replace function public.perf_demo_reports(p_from date, p_to date, p_department uuid default null, p_profile uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_people uuid[];
begin
  if private.my_id() is null then raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501'; end if;
  select coalesce(array_agg(x.profile_id), '{}') into v_people from private.perf_roster(p_department, 'BUSINESS_ASSOCIATE', p_profile) x;
  return (
    with x as (select w.id, w.report_date, w.author_name, count(*) over () as n from public.work_reports w
                where w.author_id = any (v_people) and w.report_date between p_from and p_to and w.status not in ('DRAFT', 'REVISION_REQUIRED', 'REJECTED')
                order by w.report_date desc, w.author_name, w.id limit 50)
    select jsonb_build_object('total', coalesce(max(x.n), 0),
      'items', coalesce(jsonb_agg(private.ba_demo_report_json(w) order by x.report_date desc, x.author_name, x.id), '[]'::jsonb))
      from x join public.work_reports w on w.id = x.id);
end $$;
revoke all on function public.perf_demo_reports(date, date, uuid, uuid) from public, anon;
grant execute on function public.perf_demo_reports(date, date, uuid, uuid) to authenticated;

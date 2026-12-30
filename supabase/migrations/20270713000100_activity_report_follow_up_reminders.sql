-- =============================================================================
-- Google Sheets and the Sales pipeline, last stage: reports and reminders (docs/SALES_PIPELINE_REPORTS.md, docs/LEAD_FOLLOW_UPS.md)
--
-- 1. A tenth pipeline report, ACTIVITY: per employee, the work done in a period: leads uploaded, assigned and contacted, calls, products pitched, demos, quotations, won, lost,
--    conversion and revenue. The figures of the Sales performance evaluation (private.sp_figures) are read, not worked out a second time;
--    uploads, the contact history and the demos somebody booked for a colleague are counted here, because the evaluation does not have them.
-- 2. The report "Follow-up completion" reads the follow-ups of the leads (20270711000100); it read only the pitch history.
-- 3. The report "Sheets imports" also lists what employees uploaded from their own Google Sheet (20270709000100); it listed only the department keys.
-- 4. A reminder of a planned follow-up when it is due, and one notice a day about the overdue ones (public.lead_follow_ups_remind, called by the 5-minute run).
--
-- Adds one nullable column, one index and one allowed push kind. No lead, follow-up or notification is changed or deleted; no score changes. Safe to run twice; no temporary tables.
-- Needs 20270606000100, 20270625000100 to 20270703000100 (Sales performance), 20270707000100, 20270709000100 and 20270711000100. The older code works after it.
-- =============================================================================

-- ---- 1. the work done by each employee ----
create or replace function private.sales_activity_report(p_filters jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  v_today date := private.sm_day(now());
  v_to date := least(coalesce(nullif(p_filters ->> 'createdTo', '')::date, v_today), v_today);
  v_from date := coalesce(nullif(p_filters ->> 'createdFrom', '')::date, date_trunc('month', v_to)::date);
  v_dept uuid := nullif(p_filters ->> 'departmentId', '')::uuid;
  v_owner uuid := nullif(p_filters ->> 'ownerId', '')::uuid;
  v_start timestamptz := v_from::timestamp at time zone 'Asia/Kolkata';
  v_end timestamptz := (v_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_ids uuid[];
begin
  if v_from > v_to then raise exception 'VALIDATION_ERROR: The first day must not be after the last day or in the future.' using errcode = 'P0001'; end if;
  if v_to - v_from > 366 then raise exception 'VALIDATION_ERROR: Choose at most one year.' using errcode = 'P0001'; end if;
  -- the people of the Sales teams whose performance the caller may see: the same rule as the Sales performance page
  select coalesce(array_agg(p.id), '{}') into v_ids
    from public.profiles p join public.teams t on t.id = p.team_id and t.division = 'SALES'
   where p.status = 'ACTIVE' and p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and (v_owner is null or p.id = v_owner)
     and (v_dept is null or private.base_department(p.department_id) = private.base_department(v_dept)) and private.perf_visible(p.id, p.department_id);

  return (
    with up as (
      select b.uploaded_by as pid, sum(b.created_count) as n from public.lead_upload_batches b
       where b.uploaded_by = any (v_ids) and b.created_at >= v_start and b.created_at < v_end group by 1),
    -- the contact history of a lead (20270707000100) is not part of the evaluation: what is written only there is added here, each lead once
    logged as materialized (
      select i.created_by as pid, i.customer_id, private.croc_number_key(c.phone) as phone, count(*) filter (where i.channel = 'CALL' and i.outcome = 'CONNECTED') as calls
        from public.lead_interactions i join public.customers c on c.id = i.customer_id
       where i.created_by = any (v_ids) and i.occurred_at >= v_start and i.occurred_at < v_end and i.outcome in ('CONNECTED', 'REPLIED', 'MET') group by 1, 2, 3),
    dialled as materialized (
      select distinct w.pid, private.croc_number_key(k.phone_number) as phone from (select distinct pid from logged) w cross join lateral private.croc_person_calls(w.pid, v_start, v_end) k
       where k.call_type = 'outgoing' and k.connected),
    more as (
      select l.pid, sum(l.calls) as calls, count(distinct coalesce(l.phone, l.customer_id::text)) filter (where
               not exists (select 1 from dialled d where d.pid = l.pid and d.phone = l.phone)
           and not exists (select 1 from public.lead_pitch_history h where h.customer_id = l.customer_id and h.created_by = l.pid and h.created_at >= v_start and h.created_at < v_end)
           and not exists (select 1 from public.lead_conversations n where n.customer_id = l.customer_id and n.created_by = l.pid and n.source = 'MANUAL' and n.created_at >= v_start and n.created_at < v_end)
           and not exists (select 1 from public.lead_visits v where v.lead_id = l.customer_id and v.employee_id = l.pid and v.status in ('COMPLETED', 'FOLLOW_UP_REQUIRED')
                              and v.completed_at >= v_start and v.completed_at < v_end)
           and not exists (select 1 from public.ba_contacts b join public.ba_contact_events e on e.contact_id = b.id
                            where b.lead_id = l.customer_id and e.actor_id = l.pid and e.kind = 'CONTACT' and e.created_at >= v_start and e.created_at < v_end)
           and not exists (select 1 from public.ba_contacts b join public.ba_demos d on d.contact_id = b.id
                            where b.lead_id = l.customer_id and d.assigned_to = l.pid and d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null
                              and d.starts_at >= v_start and d.starts_at < v_end)) as leads
        from logged l group by l.pid),
    -- demos: booked in the period, and held in the period; of the person who gave it, who booked it (a Sales Executive books for a Business Associate; the evaluation does not count that) or whose lead it was as the Telecaller
    demos as materialized (
      select distinct w.pid, d.id, d.created_at >= v_start and d.created_at < v_end as booked,
             d.status = 'COMPLETED' and d.authorised_person_attended and d.no_show is null and d.starts_at >= v_start and d.starts_at < v_end as given
        from public.ba_demos d join public.ba_contacts b on b.id = d.contact_id
        cross join lateral (values (d.assigned_to), (d.booked_by), (b.telecaller_id)) w (pid)
       where ((d.created_at >= v_start and d.created_at < v_end) or (d.starts_at >= v_start and d.starts_at < v_end)) and d.status <> 'CANCELLED' and w.pid = any (v_ids)),
    shown as (select d.pid, (count(*) filter (where d.booked))::integer as n, (count(*) filter (where d.given))::integer as given from demos d group by d.pid),
    r as materialized (
      select p.id, p.full_name, t.name as team, coalesce(u.n, 0) as uploaded, (f.figures ->> 'leadsAssigned')::integer as assigned,
             (f.figures ->> 'leadsContacted')::integer + coalesce(m.leads, 0) as contacted, coalesce((f.figures ->> 'callsConnected')::integer, m.calls, 0) as calls,
             (f.figures ->> 'productsPitched')::integer as pitched, coalesce(s.n, 0) as demos, coalesce(s.given, 0) as demos_done,
             (f.figures ->> 'quotationsCreated')::integer as quotations, (f.figures ->> 'conversions')::integer as won, (f.figures ->> 'leadsLost')::integer as lost,
             (f.figures ->> 'conversionRate')::numeric as rate, (f.figures ->> 'verifiedRevenue')::numeric as revenue
        from private.sp_figures(v_ids, v_from, v_to) f join public.profiles p on p.id = f.profile_id join public.teams t on t.id = p.team_id
        left join up u on u.pid = p.id left join more m on m.pid = p.id left join shown s on s.pid = p.id)
    select jsonb_build_object('report', 'ACTIVITY', 'restricted', false, 'from', v_from, 'to', v_to,
      'rows', coalesce((select jsonb_agg(jsonb_build_object('key', r.id, 'name', r.full_name, 'team', r.team, 'uploaded', r.uploaded, 'assigned', r.assigned, 'contacted', r.contacted, 'calls', r.calls,
                 'pitched', r.pitched, 'demosScheduled', r.demos, 'demosCompleted', r.demos_done, 'quotations', r.quotations, 'won', r.won, 'lost', r.lost, 'conversionPct', r.rate, 'revenue', r.revenue)
                 order by r.won desc, r.contacted desc, lower(r.full_name), r.id) from r), '[]'::jsonb),
      -- a sale or a demo that two people worked on counts for each of them, and once here
      'totals', (select jsonb_build_object('uploaded', coalesce(sum(r.uploaded), 0), 'assigned', coalesce(sum(r.assigned), 0), 'contacted', coalesce(sum(r.contacted), 0), 'calls', coalesce(sum(r.calls), 0),
                          'pitched', coalesce(sum(r.pitched), 0), 'demosScheduled', (select count(distinct d.id) from demos d where d.booked), 'demosCompleted', (select count(distinct d.id) from demos d where d.given),
                          'quotations', coalesce(sum(r.quotations), 0), 'lost', coalesce(sum(r.lost), 0)) from r)
             || (select jsonb_build_object('won', coalesce(sum(s.step), 0), 'revenue', coalesce(sum(s.amount), 0)) from private.sp_sales(v_from, v_to) s where s.people && v_ids)));
end $$;
revoke all on function private.sales_activity_report(jsonb) from public, anon, authenticated;

-- ---- 2. and 3. the reports (all of 20270606000100, with ACTIVITY, the follow-ups list and the employees' own Google Sheets) ----
create or replace function public.sales_pipeline_report(p_report text, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_filters jsonb := coalesce(p_filters, '{}'::jsonb);
  v_report text := upper(btrim(coalesce(p_report, '')));
  v_role text := (select private.my_role())::text;
  v_dept uuid := (select private.my_department_id());
  v_from date := nullif(coalesce(p_filters, '{}'::jsonb) ->> 'followUpFrom', '')::date;
  v_to date := nullif(coalesce(p_filters, '{}'::jsonb) ->> 'followUpTo', '')::date;
  v_created_from date := nullif(coalesce(p_filters, '{}'::jsonb) ->> 'createdFrom', '')::date;
  v_created_to date := nullif(coalesce(p_filters, '{}'::jsonb) ->> 'createdTo', '')::date;
  v_dept_filter uuid := nullif(coalesce(p_filters, '{}'::jsonb) ->> 'departmentId', '')::uuid;
  v_out jsonb;
begin
  if private.my_id() is null then
    raise exception 'FORBIDDEN: Sign in to see the reports.' using errcode = '42501';
  end if;
  if jsonb_typeof(v_filters) <> 'object' then
    raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = 'P0001';
  end if;
  if v_report not in ('CONVERSION_EMPLOYEE', 'CONVERSION_DEPARTMENT', 'CONVERSION_CEO', 'SERVICES', 'PACKAGES', 'FOLLOW_UPS', 'LOST', 'SOURCES', 'IMPORTS', 'ACTIVITY') then
    raise exception 'VALIDATION_ERROR: Choose one of the reports in the list.' using errcode = 'P0001';
  end if;

  -- ---- the work done by each employee in a period (20270713000100) ----
  if v_report = 'ACTIVITY' then return private.sales_activity_report(v_filters); end if;

  -- ---- conversion: leads, open, won, lost and the two rates, per employee, per department or per CEO ----
  if v_report in ('CONVERSION_EMPLOYEE', 'CONVERSION_DEPARTMENT', 'CONVERSION_CEO') then
    -- the CEO view crosses departments: only the Managing Director sees it (a CEO's own lead scope is the home department)
    if v_report = 'CONVERSION_CEO' and v_role <> 'SUPER_ADMIN' then
      return jsonb_build_object('report', v_report, 'restricted', true, 'rows', '[]'::jsonb,
        'totals', jsonb_build_object('total', 0, 'open', 0, 'won', 0, 'lost', 0, 'wonAmount', 0, 'conversionPct', null, 'winRatePct', null));
    end if;
    with rows as materialized (select id, owner_id, department_id, stage, deal_amount from private.sales_pipeline_rows(v_filters)),
    ceos as (
      select p.id, p.full_name from public.profiles p
       where v_report = 'CONVERSION_CEO' and p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD' and p.is_operations_head
    ),
    -- (CEO, department) pairs: few of them, so the scope function runs per pair, never per lead
    dept_ceo as (
      select c.id as ceo_id, d.department_id
        from ceos c cross join (select distinct department_id from rows) d
       where private.scope_covers(c.id, d.department_id, 'SALES')
    ),
    keyed as (
      select r.owner_id as k, r.stage, r.deal_amount from rows r where v_report = 'CONVERSION_EMPLOYEE'
      union all select r.department_id, r.stage, r.deal_amount from rows r where v_report = 'CONVERSION_DEPARTMENT'
      union all select dc.ceo_id, r.stage, r.deal_amount from rows r join dept_ceo dc on dc.department_id = r.department_id where v_report = 'CONVERSION_CEO'
      union all select null::uuid, r.stage, r.deal_amount from rows r
       where v_report = 'CONVERSION_CEO' and not exists (select 1 from dept_ceo dc where dc.department_id = r.department_id)
    ),
    agg as (
      select k, count(*) as total, count(*) filter (where stage = 'WON') as won, count(*) filter (where stage = 'LOST') as lost,
             coalesce(sum(deal_amount) filter (where stage = 'WON'), 0) as won_amount
        from keyed group by k
    )
    select jsonb_build_object(
      'report', v_report, 'restricted', false,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'key', a.k,
                 'name', case v_report when 'CONVERSION_DEPARTMENT' then coalesce(dp.name, 'No department')
                                       when 'CONVERSION_CEO' then coalesce(pe.full_name, 'No CEO assigned')
                                       else coalesce(pe.full_name, 'Not assigned') end,
                 'departments', case when v_report = 'CONVERSION_CEO' and a.k is not null
                                     then (select coalesce(jsonb_agg(d2.name order by d2.name), '[]'::jsonb) from dept_ceo x join public.departments d2 on d2.id = x.department_id where x.ceo_id = a.k) end,
                 'total', a.total, 'open', a.total - a.won - a.lost, 'won', a.won, 'lost', a.lost, 'wonAmount', a.won_amount,
                 'conversionPct', round(100.0 * a.won / nullif(a.total, 0), 1), 'winRatePct', round(100.0 * a.won / nullif(a.won + a.lost, 0), 1))
               order by a.total desc, coalesce(pe.full_name, dp.name))
          from (select * from agg order by total desc limit 200) a
          left join public.profiles pe on pe.id = a.k and v_report <> 'CONVERSION_DEPARTMENT'
          left join public.departments dp on dp.id = a.k and v_report = 'CONVERSION_DEPARTMENT'), '[]'::jsonb),
      -- the totals come from the leads themselves: with several CEOs over one department the rows can add up to more
      'totals', (select jsonb_build_object('total', count(*), 'open', count(*) filter (where stage not in ('WON', 'LOST')), 'won', count(*) filter (where stage = 'WON'),
                         'lost', count(*) filter (where stage = 'LOST'), 'wonAmount', coalesce(sum(deal_amount) filter (where stage = 'WON'), 0),
                         'conversionPct', round(100.0 * count(*) filter (where stage = 'WON') / nullif(count(*), 0), 1),
                         'winRatePct', round(100.0 * count(*) filter (where stage = 'WON') / nullif(count(*) filter (where stage in ('WON', 'LOST')), 0), 1))
                   from rows)
    ) into v_out;
    return v_out;
  end if;

  -- ---- service-wise interest and package-wise sales (the interests of the leads in scope) ----
  if v_report in ('SERVICES', 'PACKAGES') then
    with rows as materialized (select id, stage from private.sales_pipeline_rows(v_filters)),
    -- a lead's services are its customer_services; a saved interest adds the status, package and price (Interested until Sales says Quoted), as public.lead_interests reads them
    i as (
      select r.id, r.stage, cs.service_code, coalesce(s.status, 'INTERESTED') as status, s.package_id, s.package_name, s.price * coalesce(s.quantity, 1) as value
        from rows r
        join public.customer_services cs on cs.customer_id = r.id
        left join public.lead_service_interests s on s.customer_id = r.id and s.service_code = cs.service_code
    )
    select case when v_report = 'SERVICES' then
      jsonb_build_object('report', v_report, 'restricted', false,
        'leadsWithInterest', (select count(distinct id) from i),
        'rows', coalesce((
          select jsonb_agg(jsonb_build_object('serviceCode', g.service_code, 'name', coalesce(sv.name, g.service_code), 'leads', g.leads, 'interested', g.interested,
                   'quoted', g.quoted, 'won', g.won, 'lost', g.lost, 'conversionPct', round(100.0 * g.won / nullif(g.leads, 0), 1)) order by g.leads desc, coalesce(sv.name, g.service_code))
            from (select service_code, count(*) as leads, count(*) filter (where status = 'INTERESTED') as interested, count(*) filter (where status = 'QUOTED') as quoted,
                         count(*) filter (where stage = 'WON') as won, count(*) filter (where stage = 'LOST') as lost
                    from i group by service_code) g
            left join public.crm_services sv on sv.code = g.service_code), '[]'::jsonb))
    else
      jsonb_build_object('report', v_report, 'restricted', false,
        'rows', coalesce((
          select jsonb_agg(jsonb_build_object('serviceCode', g.service_code, 'serviceName', coalesce(sv.name, g.service_code), 'packageId', g.package_id,
                   'packageName', coalesce(sp.name, g.package_name, 'No package chosen'), 'leads', g.leads, 'quoted', g.quoted, 'wonLeads', g.won_leads,
                   'quotedValue', g.quoted_value, 'wonValue', g.won_value)
                   order by g.won_value desc, g.leads desc, coalesce(sv.name, g.service_code), coalesce(sp.name, g.package_name, ''))
            from (select service_code, package_id, package_name, count(*) as leads, count(*) filter (where status = 'QUOTED') as quoted,
                         count(*) filter (where stage = 'WON') as won_leads,
                         coalesce(sum(value) filter (where status = 'QUOTED'), 0) as quoted_value, coalesce(sum(value) filter (where stage = 'WON'), 0) as won_value
                    from i group by service_code, package_id, package_name) g
            left join public.crm_services sv on sv.code = g.service_code
            left join public.service_packages sp on sp.id = g.package_id), '[]'::jsonb))
    end into v_out;
    return v_out;
  end if;

  -- ---- follow-up completion: the follow-ups of the leads (lead_follow_ups, 20270711000100) and, from before there was that list, the dates written in the pitch history ----
  -- COMPLETED: a result was written (reached or not), or, for an old pitch date, a later entry followed. CLOSED: cancelled, or the lead is Won or Lost now (nothing left to do).
  -- MISSED: still planned, the lead is open and the date has passed. UPCOMING: not yet due. The follow-up date filters narrow the dates of the follow-ups (not the lead's own date).
  if v_report = 'FOLLOW_UPS' then
    with rows as materialized (select id, owner_id, stage from private.sales_pipeline_rows(v_filters - 'followUpFrom' - 'followUpTo')),
    since as (select coalesce(min(f.created_at), 'infinity'::timestamptz) as at from public.lead_follow_ups f),
    pitch as (
      select r.owner_id, r.stage, h.customer_id, h.created_at, h.follow_up_at,
             exists (select 1 from public.lead_pitch_history l where l.customer_id = h.customer_id and l.created_at > h.created_at) as done
        from public.lead_pitch_history h join rows r on r.id = h.customer_id
       where h.follow_up_at is not null
    ),
    e as (
      select r.owner_id, f.due_at as follow_up_at,
             case when f.status in ('DONE', 'NO_ANSWER') then 'COMPLETED' when f.status = 'CANCELLED' or r.stage in ('WON', 'LOST') then 'CLOSED' when f.due_at < now() then 'MISSED' else 'UPCOMING' end as outcome
        from public.lead_follow_ups f join rows r on r.id = f.customer_id
      union all
      -- a pitch date is left out when the lead's follow-ups already hold it: the same time, or a date that was open when that list began (it may have been moved since)
      select p.owner_id, p.follow_up_at, case when p.done then 'COMPLETED' when p.stage in ('WON', 'LOST') then 'CLOSED' when p.follow_up_at < now() then 'MISSED' else 'UPCOMING' end
        from pitch p cross join since s
       where not exists (select 1 from public.lead_follow_ups f where f.customer_id = p.customer_id and (f.due_at = p.follow_up_at or not p.done or p.created_at >= s.at))
    ),
    c as (
      select e.owner_id, e.outcome from e
       where (v_from is null or e.follow_up_at >= (v_from::timestamp at time zone 'Asia/Kolkata')) and (v_to is null or e.follow_up_at < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata'))
    ),
    agg as (
      select owner_id, count(*) as planned, count(*) filter (where outcome = 'COMPLETED') as completed, count(*) filter (where outcome = 'MISSED') as missed,
             count(*) filter (where outcome = 'UPCOMING') as upcoming, count(*) filter (where outcome = 'CLOSED') as closed
        from c group by owner_id
    )
    select jsonb_build_object('report', v_report, 'restricted', false,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object('key', a.owner_id, 'name', coalesce(p.full_name, 'Not assigned'), 'planned', a.planned, 'completed', a.completed, 'missed', a.missed,
                 'upcoming', a.upcoming, 'closed', a.closed, 'completionPct', round(100.0 * a.completed / nullif(a.completed + a.missed, 0), 1))
               order by a.planned desc, coalesce(p.full_name, ''))
          from (select * from agg order by planned desc limit 200) a left join public.profiles p on p.id = a.owner_id), '[]'::jsonb),
      'totals', (select jsonb_build_object('planned', count(*), 'completed', count(*) filter (where outcome = 'COMPLETED'), 'missed', count(*) filter (where outcome = 'MISSED'),
                         'upcoming', count(*) filter (where outcome = 'UPCOMING'), 'closed', count(*) filter (where outcome = 'CLOSED'),
                         'completionPct', round(100.0 * count(*) filter (where outcome = 'COMPLETED') / nullif(count(*) filter (where outcome in ('COMPLETED', 'MISSED')), 0), 1))
                   from c)) into v_out;
    return v_out;
  end if;

  -- ---- lost lead reasons: the reason of the latest move to Lost of every lost lead in scope ----
  if v_report = 'LOST' then
    with rows as materialized (select id from private.sales_pipeline_rows(v_filters || jsonb_build_object('saleStatus', 'LOST'))),
    l as (
      select r.id, (select h.reason_code from public.lead_stage_history h where h.customer_id = r.id and h.to_stage = 'LOST' order by h.changed_at desc, h.id limit 1) as reason
        from rows r
    ),
    g as (select reason, count(*) as n from l group by reason)
    select jsonb_build_object('report', v_report, 'restricted', false, 'total', coalesce((select sum(n) from g), 0),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object('code', g.reason, 'label', coalesce(lr.label, 'Not recorded'), 'count', g.n,
                 'pct', round(100.0 * g.n / nullif((select sum(n) from g), 0), 1)) order by g.n desc, coalesce(lr.label, 'zzz'))
          from g left join public.lead_lost_reasons lr on lr.code = g.reason), '[]'::jsonb)) into v_out;
    return v_out;
  end if;

  -- ---- lead source performance ----
  if v_report = 'SOURCES' then
    with rows as materialized (select coalesce(nullif(btrim(lead_source), ''), 'Not recorded') as source, stage, deal_amount from private.sales_pipeline_rows(v_filters))
    select jsonb_build_object('report', v_report, 'restricted', false,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object('source', g.source, 'total', g.total, 'open', g.total - g.won - g.lost, 'won', g.won, 'lost', g.lost, 'wonAmount', g.won_amount,
                 'conversionPct', round(100.0 * g.won / nullif(g.total, 0), 1), 'winRatePct', round(100.0 * g.won / nullif(g.won + g.lost, 0), 1)) order by g.total desc, g.source)
          from (select source, count(*) as total, count(*) filter (where stage = 'WON') as won, count(*) filter (where stage = 'LOST') as lost,
                       coalesce(sum(deal_amount) filter (where stage = 'WON'), 0) as won_amount from rows group by source) g), '[]'::jsonb)) into v_out;
    return v_out;
  end if;

  -- ---- Google Sheets import history: the Managing Director sees every import, a Department Head those of the department; nobody else ----
  -- (what a batch holds: counts and the file name; the rows with their values stay on the Sales Automation screen)
  if v_report = 'IMPORTS' then
    if v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD') then
      return jsonb_build_object('report', v_report, 'restricted', true, 'rows', '[]'::jsonb,
        'totals', jsonb_build_object('imports', 0, 'rows', 0, 'created', 0, 'duplicates', 0, 'invalid', 0, 'failed', 0));
    end if;
    with b as materialized (
      select x.* from public.lead_upload_batches x
       where (x.integration_id is not null or x.source = 'GOOGLE_SHEETS')          -- a department's key, or an employee's own Google Sheet (20270709000100)
         and (v_role = 'SUPER_ADMIN' or x.department_id = v_dept)
         and (v_dept_filter is null or x.department_id = v_dept_filter)
         and (v_created_from is null or x.created_at >= (v_created_from::timestamp at time zone 'Asia/Kolkata'))
         and (v_created_to is null or x.created_at < ((v_created_to + 1)::timestamp at time zone 'Asia/Kolkata'))
    )
    select jsonb_build_object('report', v_report, 'restricted', false,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object('id', t.id, 'createdAt', t.created_at, 'completedAt', t.completed_at, 'fileName', t.file_name, 'status', t.status,
                 'integration', coalesce(ig.name, u.full_name || ' (own Google Sheet)'), 'department', dp.name, 'totalRows', t.total_rows, 'created', t.created_count, 'duplicates', t.duplicate_count,
                 'invalid', t.invalid_count, 'failed', t.failed_count) order by t.created_at desc, t.id)
          from (select * from b order by created_at desc, id limit 50) t
          left join public.sales_automation_integrations ig on ig.id = t.integration_id
          left join public.profiles u on u.id = t.uploaded_by and t.integration_id is null
          left join public.departments dp on dp.id = t.department_id), '[]'::jsonb),
      'totals', (select jsonb_build_object('imports', count(*), 'rows', coalesce(sum(total_rows), 0), 'created', coalesce(sum(created_count), 0),
                         'duplicates', coalesce(sum(duplicate_count), 0), 'invalid', coalesce(sum(invalid_count), 0), 'failed', coalesce(sum(failed_count), 0)) from b)) into v_out;
    return v_out;
  end if;

  return null;
end $$;
revoke all on function public.sales_pipeline_report(text, jsonb) from public, anon;
grant execute on function public.sales_pipeline_report(text, jsonb) to authenticated;

-- ---- 4. reminders of follow-ups ----
alter table public.lead_follow_ups add column if not exists reminded_for timestamptz;      -- the due time that was reminded of: a follow-up moved to another time is reminded again
create index if not exists lead_follow_ups_due_idx on public.lead_follow_ups (due_at) where status = 'PLANNED';

alter table public.notification_deliveries drop constraint if exists notification_deliveries_kind_check;
alter table public.notification_deliveries add constraint notification_deliveries_kind_check
  check (kind in ('ATTENDANCE_REMINDER', 'TEST', 'SA_ATTENDANCE', 'COMPANY_NOTICE', 'MEETING', 'SALES_MOTIVATION', 'HR_REPORT', 'FOLLOW_UP'));

-- The 5-minute run calls this. The person is the owner of the lead, as in the follow-ups list.
--   due: a follow-up whose time has come (up to 5 minutes ahead), once; 8:00 to 21:00, so one of the evening is told in the morning. Nothing older than 12 hours: the
--        first run after this migration does not send the past. Several at once are one notice.
--   overdue: from 10:00 to 12:00 of a working day, one notice a day with the number of follow-ups left from the days before.
create or replace function public.lead_follow_ups_remind(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_local timestamp := p_now at time zone 'Asia/Kolkata';
  v_hour integer := extract(hour from v_local)::integer;
  v_due integer := 0;
  v_overdue integer := 0;
  v_note uuid;
  r record;
begin
  if v_hour < 8 or v_hour >= 21 then return jsonb_build_object('due', 0, 'overdue', 0, 'skipped', 'OUTSIDE_HOURS'); end if;

  for r in
    with told as (
      update public.lead_follow_ups f set reminded_for = f.due_at from public.customers c join public.profiles p on p.id = c.owner_id and p.status = 'ACTIVE'
       where c.id = f.customer_id and c.lifecycle_stage in ('LEAD', 'POTENTIAL') and f.status = 'PLANNED' and f.reminded_for is distinct from f.due_at
         and f.due_at > p_now - interval '12 hours' and f.due_at <= p_now + interval '5 minutes'
      returning c.owner_id, c.id as lead, coalesce(nullif(btrim(c.company), ''), c.name) as who, f.due_at, private.follow_up_purpose_label(f.purpose) as purpose, f.notes)
    select t.owner_id, count(*)::integer as n, (array_agg(t.lead order by t.due_at, t.lead))[1] as lead, min(t.purpose) as purpose, min(t.notes) as notes, min(t.due_at) as due_at,
           array_agg(t.who || ' (' || btrim(to_char(t.due_at at time zone 'Asia/Kolkata', 'FMHH12:MI am')) || ')' order by t.due_at, t.lead) as names
      from told t group by t.owner_id
  loop
    insert into public.notifications (recipient_id, type, title, body, entity_type, entity_id, data)
    values (r.owner_id, 'LEAD_FOLLOW_UP_DUE',
            case when r.n = 1 then left('Follow-up due: ' || r.names[1], 200) else r.n || ' follow-ups are due' end,
            case when r.n = 1 then left(r.purpose || coalesce(': ' || nullif(btrim(r.notes), ''), ''), 500)
                 else left(array_to_string(r.names[1:3], ', '), 400) || case when r.n > 3 then ' and ' || (r.n - 3) || ' more' else '' end || '. They are in Leads, Follow-ups.' end,
            case when r.n = 1 then 'customer' end, case when r.n = 1 then r.lead end, jsonb_build_object('followUps', r.n))
    returning id into v_note;
    v_due := v_due + 1;
    -- the person's devices: the purpose and the time, never the notes
    insert into public.notification_deliveries (kind, profile_id, subscription_id, device_label, title, body, tag, url, expires_at, next_attempt_at, notification_id)
    select 'FOLLOW_UP', r.owner_id, d.id, d.label, case when r.n = 1 then left('Follow-up due: ' || r.names[1], 120) else r.n || ' follow-ups are due' end,
           case when r.n = 1 then r.purpose else 'Open Amuwa CRM to see them.' end, 'follow-up-' || v_note, '/', now() + interval '3 hours', now(), v_note
      from (select x.id, x.label from public.push_subscriptions x where x.profile_id = r.owner_id and x.active order by x.created_at desc limit 10) d;
  end loop;

  if v_hour in (10, 11) and private.office_working_day(v_local::date) then
    for r in
      select c.owner_id, count(*)::integer as n, min(f.due_at) as oldest from public.lead_follow_ups f join public.customers c on c.id = f.customer_id
        join public.profiles p on p.id = c.owner_id and p.status = 'ACTIVE'
       where f.status = 'PLANNED' and f.due_at < (v_local::date::timestamp at time zone 'Asia/Kolkata') and c.lifecycle_stage in ('LEAD', 'POTENTIAL')
       group by c.owner_id
    loop
      insert into public.notifications (recipient_id, type, title, body, data)
      values (r.owner_id, 'LEAD_FOLLOW_UPS_OVERDUE', r.n || case when r.n = 1 then ' follow-up is overdue' else ' follow-ups are overdue' end,
              'The oldest was due on ' || to_char(r.oldest at time zone 'Asia/Kolkata', 'FMDD Mon') || '. Add the result or a new date in Leads, Follow-ups.',
              jsonb_build_object('dedupeKey', 'FUO|' || v_local::date, 'followUps', r.n))
      on conflict (recipient_id, (data ->> 'dedupeKey')) where data ? 'dedupeKey' do nothing;
      if found then v_overdue := v_overdue + 1; end if;
    end loop;
  end if;
  return jsonb_build_object('due', v_due, 'overdue', v_overdue);
end $$;
revoke all on function public.lead_follow_ups_remind(timestamptz) from public, anon, authenticated;
grant execute on function public.lead_follow_ups_remind(timestamptz) to service_role;

notify pgrst, 'reload schema';

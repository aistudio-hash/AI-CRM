-- =============================================================================
-- Sales pipeline, Phase 4b: the reports (docs/SALES_PIPELINE_REPORTS.md, plan: docs/SALES_PIPELINE_PLAN.md)
--
-- One read-only function, public.sales_pipeline_report(report, filters), answers the nine reports of the specification (Part 7):
--   CONVERSION_EMPLOYEE, CONVERSION_DEPARTMENT, CONVERSION_CEO   lead conversion per employee / department / CEO
--   SERVICES        service-wise interest          PACKAGES   package-wise sales
--   FOLLOW_UPS      follow-up completion           LOST       lost lead reasons
--   SOURCES         lead source performance        IMPORTS    Google Sheets import history
--
-- It reads the same scoped rows as the pipeline board (private.sales_pipeline_rows, Phase 4a), so a report shows exactly the leads that the caller
-- may open and the same filters apply (department, employee, Team Lead, status, source, service, package, created and follow-up dates, sale status).
-- Won counts only customers Sales acquired, as on the board (the rows function leaves out the customers Support imported).
--
-- Nothing is written, no table or column or existing function changes. Safe to run twice; no temporary tables.
-- Needs 20270527000100 (Sheets upload), 20270528000100 (interests, pitch history), 20270529000100 (stages, lost reasons), 20270604000100 (the rows function).
-- =============================================================================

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
  if v_report not in ('CONVERSION_EMPLOYEE', 'CONVERSION_DEPARTMENT', 'CONVERSION_CEO', 'SERVICES', 'PACKAGES', 'FOLLOW_UPS', 'LOST', 'SOURCES', 'IMPORTS') then
    raise exception 'VALIDATION_ERROR: Choose one of the reports in the list.' using errcode = 'P0001';
  end if;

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

  -- ---- follow-up completion: every follow-up date written in the pitch history, and whether the next entry followed ----
  -- COMPLETED: a later entry exists on the lead. CLOSED: no later entry, but the lead is Won or Lost now (nothing left to do).
  -- MISSED: no later entry, the lead is still open and the date has passed. UPCOMING: not yet due. The follow-up date filters narrow the dates of these entries.
  if v_report = 'FOLLOW_UPS' then
    with rows as materialized (select id, owner_id, stage from private.sales_pipeline_rows(v_filters - 'followUpFrom' - 'followUpTo')),
    e as (
      select r.owner_id, r.stage, h.follow_up_at,
             exists (select 1 from public.lead_pitch_history l where l.customer_id = h.customer_id and l.created_at > h.created_at) as done
        from public.lead_pitch_history h join rows r on r.id = h.customer_id
       where h.follow_up_at is not null
         and (v_from is null or h.follow_up_at >= (v_from::timestamp at time zone 'Asia/Kolkata'))
         and (v_to is null or h.follow_up_at < ((v_to + 1)::timestamp at time zone 'Asia/Kolkata'))
    ),
    c as (
      select owner_id, case when done then 'COMPLETED' when stage in ('WON', 'LOST') then 'CLOSED' when follow_up_at < now() then 'MISSED' else 'UPCOMING' end as outcome from e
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
       where x.integration_id is not null
         and (v_role = 'SUPER_ADMIN' or x.department_id = v_dept)
         and (v_dept_filter is null or x.department_id = v_dept_filter)
         and (v_created_from is null or x.created_at >= (v_created_from::timestamp at time zone 'Asia/Kolkata'))
         and (v_created_to is null or x.created_at < ((v_created_to + 1)::timestamp at time zone 'Asia/Kolkata'))
    )
    select jsonb_build_object('report', v_report, 'restricted', false,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object('id', t.id, 'createdAt', t.created_at, 'completedAt', t.completed_at, 'fileName', t.file_name, 'status', t.status,
                 'integration', ig.name, 'department', dp.name, 'totalRows', t.total_rows, 'created', t.created_count, 'duplicates', t.duplicate_count,
                 'invalid', t.invalid_count, 'failed', t.failed_count) order by t.created_at desc, t.id)
          from (select * from b order by created_at desc, id limit 50) t
          left join public.sales_automation_integrations ig on ig.id = t.integration_id
          left join public.departments dp on dp.id = t.department_id), '[]'::jsonb),
      'totals', (select jsonb_build_object('imports', count(*), 'rows', coalesce(sum(total_rows), 0), 'created', coalesce(sum(created_count), 0),
                         'duplicates', coalesce(sum(duplicate_count), 0), 'invalid', coalesce(sum(invalid_count), 0), 'failed', coalesce(sum(failed_count), 0)) from b)) into v_out;
    return v_out;
  end if;

  return null;
end $$;
revoke all on function public.sales_pipeline_report(text, jsonb) from public, anon;
grant execute on function public.sales_pipeline_report(text, jsonb) to authenticated;

notify pgrst, 'reload schema';

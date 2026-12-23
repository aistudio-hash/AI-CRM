-- Sales pipeline, Phase 4a: the pipeline overview and the stage board (docs/SALES_PIPELINE_BOARD.md).
--
-- Two read functions over the sales stage of Phase 3 (20270529000100):
--   public.sales_pipeline_overview(filters)   the count of leads per stage, the follow-ups due, and the same counts per employee and per department
--   public.sales_pipeline_leads(filters, stage, page, page_size)   the leads of one stage (a Kanban column) or of all, newest change first, paged
-- Both read through ONE private row source that applies the caller's scope exactly as private.can_access_customer does (written on the row, set
-- based, as customer_pipeline_counts does: the caller's role, team and id are looked up once, not once per customer).
-- Nothing is written, no table or column is added, no existing function is changed. Safe to run twice.
--
-- Won counts only customers that Sales acquired (customers.acquisition_division = 'SALES', or not recorded: the rule revenue attribution uses for
-- a first sale), so customers imported by Support do not read as sales won.

-- ---------------------------------------------------------------------------
-- 1. The row source: the leads the caller may see, with their stage, after the filters
-- ---------------------------------------------------------------------------
create or replace function private.sales_pipeline_rows(p_filters jsonb)
returns table (
  id uuid, name text, company text, owner_id uuid, department_id uuid, team_id uuid, lifecycle_stage text, stage text, lead_status text,
  lead_source text, next_follow_up_at timestamptz, created_at timestamptz, stage_changed_at timestamptz, deal_amount numeric
)
language sql stable security definer set search_path = '' as $$
  with f as (
    select
      nullif(p_filters ->> 'departmentId', '')::uuid as department_id,
      nullif(p_filters ->> 'ownerId', '')::uuid as owner_id,
      nullif(p_filters ->> 'teamLeadId', '')::uuid as team_lead_id,
      nullif(p_filters ->> 'leadStatus', '') as lead_status,
      nullif(p_filters ->> 'source', '') as source,
      nullif(p_filters ->> 'serviceCode', '') as service_code,
      nullif(p_filters ->> 'packageId', '')::uuid as package_id,
      nullif(p_filters ->> 'createdFrom', '')::date as created_from,
      nullif(p_filters ->> 'createdTo', '')::date as created_to,
      nullif(p_filters ->> 'followUpFrom', '')::date as follow_up_from,
      nullif(p_filters ->> 'followUpTo', '')::date as follow_up_to,
      nullif(p_filters ->> 'saleStatus', '') as sale_status,
      nullif(p_filters ->> 'stage', '') as stage
  ), me as (
    select (select private.my_role()) as role, (select private.my_department_id()) as dept, (select private.my_team_id()) as team, (select private.my_id()) as id
  ), led as (
    -- the people whose direct lead is the Team Lead asked for, and that Team Lead (looked up once)
    select m.id from public.profiles m, f
     where f.team_lead_id is not null and (m.id = f.team_lead_id or (m.role = 'TEAM_MEMBER' and m.team_id is not null and private.direct_lead_of(m.id) is not distinct from f.team_lead_id))
  ), r as (
    select c.id, c.name, c.company, c.owner_id, c.department_id, c.team_id, c.lifecycle_stage, c.lead_status, c.lead_source, c.next_follow_up_at, c.created_at,
           c.stage_changed_at, c.deal_amount,
           private.sales_stage_of(c.lifecycle_stage, c.lead_status, c.sales_stage, o.role::text) as stage
      from public.customers c
      join me on true
      join f on true
      left join public.profiles o on o.id = c.owner_id
     where c.lifecycle_stage in ('LEAD', 'POTENTIAL', 'LOST', 'ONBOARDING', 'CUSTOMER')
       and (c.lifecycle_stage not in ('ONBOARDING', 'CUSTOMER') or coalesce(c.acquisition_division, 'SALES') = 'SALES')
       -- the same rule as private.can_access_customer(c.id), on the row
       and (me.role = 'SUPER_ADMIN'
         or (me.role = 'DEPARTMENT_HEAD' and c.department_id = me.dept)
         or (me.role = 'TEAM_HEAD' and c.team_id = me.team and (c.owner_id is null or c.owner_id = me.id or c.owner_id in (select private.led_owner_ids())))
         or (me.role = 'TEAM_MEMBER' and c.owner_id = me.id))
       and (f.department_id is null or c.department_id = f.department_id)
       and (f.owner_id is null or c.owner_id = f.owner_id)
       and (f.team_lead_id is null or c.owner_id in (select led.id from led))
       and (f.lead_status is null or c.lead_status = f.lead_status)
       and (f.source is null or c.lead_source = f.source)
       and (f.service_code is null or exists (select 1 from public.customer_services s where s.customer_id = c.id and s.service_code = f.service_code))
       and (f.package_id is null or exists (select 1 from public.lead_service_interests i where i.customer_id = c.id and i.package_id = f.package_id))
       and (f.created_from is null or c.created_at >= (f.created_from::timestamp at time zone 'Asia/Kolkata'))
       and (f.created_to is null or c.created_at < ((f.created_to + 1)::timestamp at time zone 'Asia/Kolkata'))
       and (f.follow_up_from is null or c.next_follow_up_at >= (f.follow_up_from::timestamp at time zone 'Asia/Kolkata'))
       and (f.follow_up_to is null or c.next_follow_up_at < ((f.follow_up_to + 1)::timestamp at time zone 'Asia/Kolkata'))
  )
  select r.id, r.name, r.company, r.owner_id, r.department_id, r.team_id, r.lifecycle_stage, r.stage, r.lead_status, r.lead_source, r.next_follow_up_at,
         r.created_at, r.stage_changed_at, r.deal_amount
    from r, f
   where (f.stage is null or r.stage = f.stage)
     and (f.sale_status is null
          or (f.sale_status = 'WON' and r.stage = 'WON')
          or (f.sale_status = 'LOST' and r.stage = 'LOST')
          or (f.sale_status = 'OPEN' and r.stage not in ('WON', 'LOST')))
$$;
revoke all on function private.sales_pipeline_rows(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The overview: counts per stage, follow-ups due, per employee and per department
-- ---------------------------------------------------------------------------
create or replace function public.sales_pipeline_overview(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_filters jsonb := coalesce(p_filters, '{}'::jsonb);
  v_out jsonb;
begin
  if private.my_id() is null then
    raise exception 'FORBIDDEN: Sign in to see the pipeline.' using errcode = '42501';
  end if;
  if jsonb_typeof(v_filters) <> 'object' then
    raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = 'P0001';
  end if;
  with rows as materialized (select * from private.sales_pipeline_rows(v_filters)),
  -- one pass over the rows: the count per (employee, department, stage) and how many of those are follow-ups that are due
  grp as (
    select owner_id, department_id, stage, count(*) as n,
           count(*) filter (where stage not in ('WON', 'LOST') and next_follow_up_at <= now()) as due
      from rows group by owner_id, department_id, stage
  ),
  by_stage as (select stage, sum(n) as n from grp group by stage),
  by_owner as (
    select owner_id, sum(n) as total, sum(n) filter (where stage = 'WON') as won, sum(n) filter (where stage = 'LOST') as lost,
           sum(due) as due, jsonb_object_agg(stage, n) as stages
      from (select owner_id, stage, sum(n) as n, sum(due) as due from grp group by owner_id, stage) x group by owner_id
  ),
  by_dept as (
    select department_id, sum(n) as total, sum(n) filter (where stage = 'WON') as won, sum(n) filter (where stage = 'LOST') as lost,
           jsonb_object_agg(stage, n) as stages
      from (select department_id, stage, sum(n) as n from grp group by department_id, stage) x group by department_id
  )
  select jsonb_build_object(
    'total', coalesce((select sum(n) from by_stage), 0),
    'stages', coalesce((select jsonb_object_agg(stage, n) from by_stage), '{}'::jsonb),
    'followUpsDue', coalesce((select sum(due) from grp), 0),
    'byEmployee', coalesce((
      select jsonb_agg(jsonb_build_object('ownerId', e.owner_id, 'fullName', p.full_name, 'total', e.total, 'won', coalesce(e.won, 0), 'lost', coalesce(e.lost, 0),
                                           'followUpsDue', e.due, 'stages', e.stages) order by e.total desc, p.full_name)
        from (select * from by_owner order by total desc limit 200) e
        left join public.profiles p on p.id = e.owner_id), '[]'::jsonb),
    'byDepartment', coalesce((
      select jsonb_agg(jsonb_build_object('departmentId', d.department_id, 'name', dp.name, 'total', d.total, 'won', coalesce(d.won, 0), 'lost', coalesce(d.lost, 0),
                                           'stages', d.stages) order by d.total desc, dp.name)
        from by_dept d join public.departments dp on dp.id = d.department_id), '[]'::jsonb)
  ) into v_out;
  return v_out;
end $$;
revoke all on function public.sales_pipeline_overview(jsonb) from public, anon;
grant execute on function public.sales_pipeline_overview(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The leads of one stage (a Kanban column) or of all, newest change first
-- ---------------------------------------------------------------------------
create or replace function public.sales_pipeline_leads(p_filters jsonb default '{}'::jsonb, p_page integer default 1, p_page_size integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_filters jsonb := coalesce(p_filters, '{}'::jsonb);
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_size integer := least(greatest(coalesce(p_page_size, 25), 1), 100);
  v_total bigint;
  v_items jsonb;
begin
  if private.my_id() is null then
    raise exception 'FORBIDDEN: Sign in to see the pipeline.' using errcode = '42501';
  end if;
  if jsonb_typeof(v_filters) <> 'object' then
    raise exception 'VALIDATION_ERROR: The filters are not valid.' using errcode = 'P0001';
  end if;
  select count(*) into v_total from private.sales_pipeline_rows(v_filters);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'name', s.name, 'company', s.company, 'lifecycleStage', s.lifecycle_stage, 'stage', s.stage, 'leadStatus', s.lead_status, 'source', s.lead_source,
           'owner', case when s.owner_id is null then null else jsonb_build_object('id', s.owner_id, 'fullName', p.full_name) end,
           'department', dp.name, 'nextFollowUpAt', s.next_follow_up_at, 'dealAmount', s.deal_amount, 'createdAt', s.created_at,
           'stageChangedAt', s.stage_changed_at,
           'services', coalesce((select jsonb_agg(sv.service_code order by sv.service_code) from public.customer_services sv where sv.customer_id = s.id), '[]'::jsonb))
         order by s.stage_changed_at desc, s.id), '[]'::jsonb)
    into v_items
    from (select * from private.sales_pipeline_rows(v_filters) order by stage_changed_at desc, id limit v_size offset (v_page - 1) * v_size) s
    left join public.profiles p on p.id = s.owner_id
    left join public.departments dp on dp.id = s.department_id;
  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;
revoke all on function public.sales_pipeline_leads(jsonb, integer, integer) from public, anon;
grant execute on function public.sales_pipeline_leads(jsonb, integer, integer) to authenticated;

notify pgrst, 'reload schema';

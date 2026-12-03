-- =============================================================================
-- Department Head -> Leads: "canceling statement due to statement timeout" (docs/HEAD_LEADS_SPEED.md).
-- Run after 20270323000100_accounts_desk.sql. Safe to run twice. Same results as before: no data, no rule and no permission changes.
--
--   Why it timed out (public.head_lead_list, 20270125000100):
--     1. The department's leads (private.head_leads) were read FOUR times for one page: once for the summary, once for the sources, once for the count
--        and once for the list, each time through a SECURITY DEFINER function that is never merged into the query.
--     2. Each read called private.sales_scope_team(team_id) once per CUSTOMER ROW (a function that looks up the head's active division each time).
--     3. Each already-converted customer (onboarding / customer) ran a lookup in customer_activities for "was this once a lead the CRM recorded"
--        with no index for it: it read all of that customer's activity rows.
--     A department with a few thousand customers and their activity history needs far more than the 8 seconds the database allows a request.
--
--   What changes:
--     * partial index customer_activities (customer_id) where type = 'LEAD_CREATED': the lookup in (3) becomes one index probe;
--     * private.head_leads / private.head_customers decide the team scope ONCE PER TEAM (a handful) instead of once per customer, with the very same function;
--     * public.head_lead_list reads the department's leads once (one materialised set) and builds the summary, the sources, the count and the page from it.
--   The answer has the same shape and the same numbers (docs/HEAD_LEADS_SPEED.md and supabase/tests/head_leads_speed_test.sql prove it against the old rules).
-- =============================================================================

-- (3) "was this customer once a lead the CRM recorded?": an index of only those rows
create index if not exists customer_activities_lead_created_idx on public.customer_activities (customer_id) where type = 'LEAD_CREATED';

-- (2) the team scope is the same function, asked once per team: a customer with no team is in scope, as before (sales_scope_team(null) is true)
create or replace function private.head_leads(p_dept uuid)
returns setof public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where c.department_id = p_dept
     and (c.team_id is null or c.team_id in (select t.id from public.teams t where private.sales_scope_team(t.id)))
     and (c.lifecycle_stage in ('LEAD', 'POTENTIAL', 'LOST')
          or (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and exists (select 1 from public.customer_activities a where a.customer_id = c.id and a.type = 'LEAD_CREATED')))
$$;

create or replace function private.head_customers(p_dept uuid)
returns setof public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where c.department_id = p_dept
     and (c.lifecycle_stage = 'CUSTOMER'
          or (c.lifecycle_stage = 'ONBOARDING' and exists (select 1 from public.customer_onboarding o where o.customer_id = c.id and o.forwarded_to_support_at is not null)))
     and ((c.team_id is null or c.team_id in (select t.id from public.teams t where private.sales_scope_team(t.id)))
          or (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(private.active_head_division(), 'SUPPORT') = 'SUPPORT' and private.customer_handed_over(c.id)))
$$;

-- (1) one read of the department's leads for the whole page
create or replace function public.head_lead_list(
  p_search text default null, p_status text default null, p_source text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid := private.head_dept();
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_source text := nullif(btrim(coalesce(p_source, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  if v_status is not null and v_status not in ('NEW', 'IN_PROGRESS', 'CONVERTED', 'LOST') then
    raise exception 'VALIDATION_ERROR: Choose New, In progress, Converted or Lost.' using errcode = 'P0001';
  end if;
  with l as materialized (
    select c.id, c.customer_code, c.name, c.company, c.phone, c.email, c.city, c.lifecycle_stage, c.lead_status, c.lead_source, c.next_follow_up_at,
           c.expected_budget, c.owner_id, c.created_at, c.search_text,
           private.head_lead_state(c.lifecycle_stage, c.lead_status) as st,
           coalesce(nullif(btrim(c.lead_source), ''), 'Not recorded') as src
      from private.head_leads(v_dept) c
  ), f as (
    select * from l
     where (v_status is null or l.st = v_status)
       and (v_source is null or l.src = v_source)
       and (v_term is null or l.search_text ilike '%' || v_term || '%' or lower(coalesce(l.customer_code, '')) like '%' || v_term || '%')
  ), page as (
    select * from f order by f.created_at desc limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'summary', (select jsonb_build_object('total', count(*), 'new', count(*) filter (where st = 'NEW'), 'inProgress', count(*) filter (where st = 'IN_PROGRESS'),
                                          'converted', count(*) filter (where st = 'CONVERTED'), 'lost', count(*) filter (where st = 'LOST')) from l),
    'sources', (select coalesce(jsonb_agg(jsonb_build_object('source', s.src, 'count', s.n) order by s.n desc, s.src), '[]'::jsonb)
                  from (select l.src, count(*) as n from l group by l.src) s),
    'total', (select count(*) from f),
    'items', (select coalesce(jsonb_agg(x.item order by x.created_at desc), '[]'::jsonb) from (
                select p.created_at, jsonb_build_object(
                         'id', p.id, 'code', p.customer_code, 'name', p.name, 'company', p.company, 'phone', p.phone, 'email', p.email, 'city', p.city,
                         'state', p.st, 'stage', p.lifecycle_stage, 'leadStatus', p.lead_status,
                         'source', nullif(btrim(p.lead_source), ''), 'nextFollowUpAt', p.next_follow_up_at, 'expectedBudget', p.expected_budget,
                         'owner', (select jsonb_build_object('id', pr.id, 'name', pr.full_name) from public.profiles pr where pr.id = p.owner_id),
                         'services', (select coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.sort_order), '[]'::jsonb)
                                        from public.customer_services cs join public.crm_services s on s.code = cs.service_code where cs.customer_id = p.id),
                         'createdAt', p.created_at) as item
                  from page p) x))
    into v_result;
  return v_result;
end $$;

revoke all on function public.head_lead_list(text, text, text, integer, integer) from public, anon;
grant execute on function public.head_lead_list(text, text, text, integer, integer) to authenticated;

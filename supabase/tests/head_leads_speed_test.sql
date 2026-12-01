-- =============================================================================
-- Department Head -> Leads no longer times out (migration 20270324000100, docs/HEAD_LEADS_SPEED.md).
-- The new head_leads / head_customers / head_lead_list must give EXACTLY the answers of the old ones (kept below, copied from 20270125000100, as
-- test.old_*) for every head, filter, search and page. Runs after department_head_dashboard_test.sql and reuses its fixtures: department wkr-a with the
-- Sales head wkr_dhs and the Support head wkr_dhp, the Sales member wkr_tms; department wkr-b with its head wkr_dhb.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 172. Department Head leads: same answers, one read'
reset role;
\i supabase/migrations/20270324000100_head_leads_speed.sql
\i supabase/migrations/20270324000100_head_leads_speed.sql
select set_config('request.jwt.claims', '', false);

-- the OLD definitions, verbatim (renamed test.old_*): the reference the new ones are compared with
create or replace function test.old_head_leads(p_dept uuid)
returns setof public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where c.department_id = p_dept and private.sales_scope_team(c.team_id)
     and (c.lifecycle_stage in ('LEAD', 'POTENTIAL', 'LOST')
          or (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and exists (select 1 from public.customer_activities a where a.customer_id = c.id and a.type = 'LEAD_CREATED')))
$$;

create or replace function test.old_head_customers(p_dept uuid)
returns setof public.customers language sql stable security definer set search_path = '' as $$
  select c.* from public.customers c
   where c.department_id = p_dept
     and (c.lifecycle_stage = 'CUSTOMER'
          or (c.lifecycle_stage = 'ONBOARDING' and exists (select 1 from public.customer_onboarding o where o.customer_id = c.id and o.forwarded_to_support_at is not null)))
     and (private.sales_scope_team(c.team_id)
          or (c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and coalesce(private.active_head_division(), 'SUPPORT') = 'SUPPORT' and private.customer_handed_over(c.id)))
$$;

create or replace function test.old_head_lead_list(
  p_search text default null, p_status text default null, p_source text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_dept uuid := private.head_dept();
  v_status text := nullif(upper(btrim(coalesce(p_status, ''))), '');
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_source text := nullif(btrim(coalesce(p_source, '')), '');
  v_summary jsonb; v_sources jsonb; v_total integer; v_items jsonb;
begin
  if v_status is not null and v_status not in ('NEW', 'IN_PROGRESS', 'CONVERTED', 'LOST') then
    raise exception 'VALIDATION_ERROR: Choose New, In progress, Converted or Lost.' using errcode = 'P0001';
  end if;
  select jsonb_build_object('total', count(*), 'new', count(*) filter (where s = 'NEW'), 'inProgress', count(*) filter (where s = 'IN_PROGRESS'),
                            'converted', count(*) filter (where s = 'CONVERTED'), 'lost', count(*) filter (where s = 'LOST'))
    into v_summary from (select private.head_lead_state(c.lifecycle_stage, c.lead_status) as s from test.old_head_leads(v_dept) c) x;
  select coalesce(jsonb_agg(jsonb_build_object('source', s.src, 'count', s.n) order by s.n desc, s.src), '[]'::jsonb) into v_sources
    from (select coalesce(nullif(btrim(c.lead_source), ''), 'Not recorded') as src, count(*) as n from test.old_head_leads(v_dept) c group by 1) s;
  select count(*) into v_total from test.old_head_leads(v_dept) c
   where (v_status is null or private.head_lead_state(c.lifecycle_stage, c.lead_status) = v_status)
     and (v_source is null or coalesce(nullif(btrim(c.lead_source), ''), 'Not recorded') = v_source)
     and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%');
  select coalesce(jsonb_agg(x.item order by x.created_at desc), '[]'::jsonb) into v_items from (
    select c.created_at, jsonb_build_object(
             'id', c.id, 'code', c.customer_code, 'name', c.name, 'company', c.company, 'phone', c.phone, 'email', c.email, 'city', c.city,
             'state', private.head_lead_state(c.lifecycle_stage, c.lead_status), 'stage', c.lifecycle_stage, 'leadStatus', c.lead_status,
             'source', nullif(btrim(c.lead_source), ''), 'nextFollowUpAt', c.next_follow_up_at, 'expectedBudget', c.expected_budget,
             'owner', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = c.owner_id),
             'services', (select coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) order by s.sort_order), '[]'::jsonb)
                            from public.customer_services cs join public.crm_services s on s.code = cs.service_code where cs.customer_id = c.id),
             'createdAt', c.created_at) as item
      from test.old_head_leads(v_dept) c
     where (v_status is null or private.head_lead_state(c.lifecycle_stage, c.lead_status) = v_status)
       and (v_source is null or coalesce(nullif(btrim(c.lead_source), ''), 'Not recorded') = v_source)
       and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
     order by c.created_at desc
     limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x;
  return jsonb_build_object('summary', v_summary, 'sources', v_sources, 'total', v_total, 'items', v_items);
end $$;

grant execute on all functions in schema test to anon, authenticated, service_role;
create or replace function test.hls_ids_equal() returns boolean language sql security definer set search_path = '' as $$
  select (select coalesce(array_agg(c.id order by c.id), '{}') from private.head_leads(private.head_dept()) c)
       = (select coalesce(array_agg(c.id order by c.id), '{}') from test.old_head_leads(private.head_dept()) c)
     and (select coalesce(array_agg(c.id order by c.id), '{}') from private.head_customers(private.head_dept()) c)
       = (select coalesce(array_agg(c.id order by c.id), '{}') from test.old_head_customers(private.head_dept()) c) $$;
grant execute on function test.hls_ids_equal() to anon, authenticated, service_role;

-- a clean slate (re-runnable) and the data: leads in every stage, converted ones with and without a recorded lead, Support-team rows, no-team rows, another department
delete from customer_activities where customer_id in (select id from customers where name like 'HLS %');
delete from customers where name like 'HLS %';
set session_replication_role = replica;
insert into customers (owner_id, team_id, department_id, name, company, phone, lifecycle_stage, lead_status, lead_source, created_at)
select test.id('wkr_tms'), t.team, dd.dept, 'HLS ' || t.n, 'HLS Co ' || t.n, '92000' || lpad(t.i::text, 5, '0'), t.stage, t.lstatus, t.src, now() - (t.i || ' hours')::interval
  from (
    select * from (values
      (1, 'A1', 'LEAD', 'NEW', 'Instagram', test.team('wkr-a', 'Sales'), 'a'), (2, 'A2', 'LEAD', 'NEW', 'Instagram', test.team('wkr-a', 'Sales'), 'a'),
      (3, 'A3', 'LEAD', 'NEW', null, test.team('wkr-a', 'Sales'), 'a'), (4, 'A4', 'LEAD', 'CONTACTED', 'Website', test.team('wkr-a', 'Sales'), 'a'),
      (5, 'A5', 'LEAD', 'CONTACTED', 'Website', test.team('wkr-a', 'Sales'), 'a'), (6, 'A6', 'LEAD', 'INTERESTED', 'Referral', test.team('wkr-a', 'Sales'), 'a'),
      (7, 'A7', 'POTENTIAL', 'INTERESTED', 'Referral', test.team('wkr-a', 'Sales'), 'a'), (8, 'A8', 'POTENTIAL', 'INTERESTED', 'Website', test.team('wkr-a', 'Sales'), 'a'),
      (9, 'A9', 'LOST', 'NOT_INTERESTED', 'Instagram', test.team('wkr-a', 'Sales'), 'a'), (10, 'A10', 'LOST', 'NOT_INTERESTED', 'Website', test.team('wkr-a', 'Sales'), 'a'),
      (11, 'A11', 'CUSTOMER', 'INTERESTED', 'Website', test.team('wkr-a', 'Sales'), 'a'),     -- once a recorded lead
      (12, 'A12', 'CUSTOMER', 'INTERESTED', 'Referral', test.team('wkr-a', 'Sales'), 'a'),   -- once a recorded lead
      (13, 'A13', 'CUSTOMER', 'INTERESTED', 'Referral', test.team('wkr-a', 'Sales'), 'a'),   -- never a lead: not listed
      (14, 'A14', 'ONBOARDING', 'INTERESTED', 'Instagram', test.team('wkr-a', 'Sales'), 'a'), -- once a recorded lead
      (15, 'A15', 'ONBOARDING', 'INTERESTED', 'Instagram', test.team('wkr-a', 'Sales'), 'a'), -- never a lead: not listed
      (16, 'S1', 'LEAD', 'NEW', 'Website', test.team('wkr-a', 'Support'), 'a'), (17, 'S2', 'LEAD', 'CONTACTED', 'Website', test.team('wkr-a', 'Support'), 'a'),
      (18, 'S3', 'LOST', 'NOT_INTERESTED', 'Website', test.team('wkr-a', 'Support'), 'a'),
      (19, 'N1', 'LEAD', 'NEW', 'Website', null::uuid, 'a'), (20, 'N2', 'POTENTIAL', 'INTERESTED', null, null::uuid, 'a'),
      (21, 'B1', 'LEAD', 'NEW', 'Website', test.team('wkr-b', 'Sales'), 'b'), (22, 'B2', 'LEAD', 'CONTACTED', 'Instagram', test.team('wkr-b', 'Sales'), 'b')
    ) as v (i, n, stage, lstatus, src, team, d)
  ) t join lateral (select id as dept from departments where slug = 'wkr-' || t.d) dd on true;
reset session_replication_role;
insert into customer_activities (customer_id, type, note) select c.id, 'LEAD_CREATED', 'created as a lead' from customers c where c.name in ('HLS A11', 'HLS A12', 'HLS A14');
insert into customer_activities (customer_id, type, note) select c.id, 'CALL_LOGGED', 'a call' from customers c, generate_series(1, 5) where c.name like 'HLS %';

\echo '   the index and the single read'
select test.check(exists (select 1 from pg_indexes where indexname = 'customer_activities_lead_created_idx' and indexdef like '%WHERE%LEAD_CREATED%'), 'a partial index serves the "once a recorded lead" lookup');
select test.check((length(lower(pg_get_functiondef('public.head_lead_list(text, text, text, integer, integer)'::regprocedure))) - length(replace(lower(pg_get_functiondef('public.head_lead_list(text, text, text, integer, integer)'::regprocedure)), 'private.head_leads(', ''))) / length('private.head_leads(') = 1,
  'head_lead_list reads the department''s leads once (it used to read them four times)');
select test.check(position('private.sales_scope_team(c.team_id)' in pg_get_functiondef('private.head_leads(uuid)'::regprocedure)) = 0 and position('private.sales_scope_team(t.id)' in pg_get_functiondef('private.head_leads(uuid)'::regprocedure)) > 0,
  'the team scope is decided once per team, not once per customer');

\echo '   the same answers as before, for every head'
set role authenticated;
select test.login('wkr_dhs');
select test.check(test.hls_ids_equal(), 'wkr_dhs: the leads and the customers of the department are the same rows as before');
select test.check(public.head_lead_list(null, null, null, 50, 0) = test.old_head_lead_list(null, null, null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (all)');
select test.check(public.head_lead_list(null, 'NEW', null, 50, 0) = test.old_head_lead_list(null, 'NEW', null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (New)');
select test.check(public.head_lead_list(null, 'IN_PROGRESS', null, 50, 0) = test.old_head_lead_list(null, 'IN_PROGRESS', null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (In progress)');
select test.check(public.head_lead_list(null, 'CONVERTED', null, 50, 0) = test.old_head_lead_list(null, 'CONVERTED', null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (Converted)');
select test.check(public.head_lead_list(null, 'LOST', null, 50, 0) = test.old_head_lead_list(null, 'LOST', null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (Lost)');
select test.check(public.head_lead_list('hls', null, null, 50, 0) = test.old_head_lead_list('hls', null, null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (search hls)');
select test.check(public.head_lead_list('hls a1', null, null, 50, 0) = test.old_head_lead_list('hls a1', null, null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (search hls a1)');
select test.check(public.head_lead_list('HLS Co 11', null, null, 50, 0) = test.old_head_lead_list('HLS Co 11', null, null, 50, 0), 'wkr_dhs: the leads page is identical to the old one (search by company)');
select test.check(public.head_lead_list(null, null, 'Website', 50, 0) = test.old_head_lead_list(null, null, 'Website', 50, 0), 'wkr_dhs: the leads page is identical to the old one (source Website)');
select test.check(public.head_lead_list(null, null, 'Not recorded', 50, 0) = test.old_head_lead_list(null, null, 'Not recorded', 50, 0), 'wkr_dhs: the leads page is identical to the old one (source not recorded)');
select test.check(public.head_lead_list('hls', 'IN_PROGRESS', 'Referral', 50, 0) = test.old_head_lead_list('hls', 'IN_PROGRESS', 'Referral', 50, 0), 'wkr_dhs: the leads page is identical to the old one (search + status + source)');
select test.check(public.head_lead_list('hls', null, null, 3, 0) = test.old_head_lead_list('hls', null, null, 3, 0), 'wkr_dhs: the leads page is identical to the old one (page 1 of 3)');
select test.check(public.head_lead_list('hls', null, null, 3, 3) = test.old_head_lead_list('hls', null, null, 3, 3), 'wkr_dhs: the leads page is identical to the old one (page 2 of 3)');
select test.check(public.head_lead_list('hls', null, null, 3, 6) = test.old_head_lead_list('hls', null, null, 3, 6), 'wkr_dhs: the leads page is identical to the old one (page 3 of 3)');
select test.check(public.head_lead_list(null, null, null, 500, 0) = test.old_head_lead_list(null, null, null, 500, 0), 'wkr_dhs: the leads page is identical to the old one (limit above the cap)');
select test.check(public.head_lead_list(null, null, null, 0, -5) = test.old_head_lead_list(null, null, null, 0, -5), 'wkr_dhs: the leads page is identical to the old one (limit and offset below the floor)');
select test.must_fail($$select public.head_lead_list(null, 'BOGUS')$$, 'wkr_dhs: an unknown status is refused as before', 'Choose New, In progress, Converted or Lost');
select test.login('wkr_dhp');
select test.check(test.hls_ids_equal(), 'wkr_dhp: the leads and the customers of the department are the same rows as before');
select test.check(public.head_lead_list(null, null, null, 50, 0) = test.old_head_lead_list(null, null, null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (all)');
select test.check(public.head_lead_list(null, 'NEW', null, 50, 0) = test.old_head_lead_list(null, 'NEW', null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (New)');
select test.check(public.head_lead_list(null, 'IN_PROGRESS', null, 50, 0) = test.old_head_lead_list(null, 'IN_PROGRESS', null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (In progress)');
select test.check(public.head_lead_list(null, 'CONVERTED', null, 50, 0) = test.old_head_lead_list(null, 'CONVERTED', null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (Converted)');
select test.check(public.head_lead_list(null, 'LOST', null, 50, 0) = test.old_head_lead_list(null, 'LOST', null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (Lost)');
select test.check(public.head_lead_list('hls', null, null, 50, 0) = test.old_head_lead_list('hls', null, null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (search hls)');
select test.check(public.head_lead_list('hls a1', null, null, 50, 0) = test.old_head_lead_list('hls a1', null, null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (search hls a1)');
select test.check(public.head_lead_list('HLS Co 11', null, null, 50, 0) = test.old_head_lead_list('HLS Co 11', null, null, 50, 0), 'wkr_dhp: the leads page is identical to the old one (search by company)');
select test.check(public.head_lead_list(null, null, 'Website', 50, 0) = test.old_head_lead_list(null, null, 'Website', 50, 0), 'wkr_dhp: the leads page is identical to the old one (source Website)');
select test.check(public.head_lead_list(null, null, 'Not recorded', 50, 0) = test.old_head_lead_list(null, null, 'Not recorded', 50, 0), 'wkr_dhp: the leads page is identical to the old one (source not recorded)');
select test.check(public.head_lead_list('hls', 'IN_PROGRESS', 'Referral', 50, 0) = test.old_head_lead_list('hls', 'IN_PROGRESS', 'Referral', 50, 0), 'wkr_dhp: the leads page is identical to the old one (search + status + source)');
select test.check(public.head_lead_list('hls', null, null, 3, 0) = test.old_head_lead_list('hls', null, null, 3, 0), 'wkr_dhp: the leads page is identical to the old one (page 1 of 3)');
select test.check(public.head_lead_list('hls', null, null, 3, 3) = test.old_head_lead_list('hls', null, null, 3, 3), 'wkr_dhp: the leads page is identical to the old one (page 2 of 3)');
select test.check(public.head_lead_list('hls', null, null, 3, 6) = test.old_head_lead_list('hls', null, null, 3, 6), 'wkr_dhp: the leads page is identical to the old one (page 3 of 3)');
select test.check(public.head_lead_list(null, null, null, 500, 0) = test.old_head_lead_list(null, null, null, 500, 0), 'wkr_dhp: the leads page is identical to the old one (limit above the cap)');
select test.check(public.head_lead_list(null, null, null, 0, -5) = test.old_head_lead_list(null, null, null, 0, -5), 'wkr_dhp: the leads page is identical to the old one (limit and offset below the floor)');
select test.must_fail($$select public.head_lead_list(null, 'BOGUS')$$, 'wkr_dhp: an unknown status is refused as before', 'Choose New, In progress, Converted or Lost');
select test.login('wkr_dhb');
select test.check(test.hls_ids_equal(), 'wkr_dhb: the leads and the customers of the department are the same rows as before');
select test.check(public.head_lead_list(null, null, null, 50, 0) = test.old_head_lead_list(null, null, null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (all)');
select test.check(public.head_lead_list(null, 'NEW', null, 50, 0) = test.old_head_lead_list(null, 'NEW', null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (New)');
select test.check(public.head_lead_list(null, 'IN_PROGRESS', null, 50, 0) = test.old_head_lead_list(null, 'IN_PROGRESS', null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (In progress)');
select test.check(public.head_lead_list(null, 'CONVERTED', null, 50, 0) = test.old_head_lead_list(null, 'CONVERTED', null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (Converted)');
select test.check(public.head_lead_list(null, 'LOST', null, 50, 0) = test.old_head_lead_list(null, 'LOST', null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (Lost)');
select test.check(public.head_lead_list('hls', null, null, 50, 0) = test.old_head_lead_list('hls', null, null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (search hls)');
select test.check(public.head_lead_list('hls a1', null, null, 50, 0) = test.old_head_lead_list('hls a1', null, null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (search hls a1)');
select test.check(public.head_lead_list('HLS Co 11', null, null, 50, 0) = test.old_head_lead_list('HLS Co 11', null, null, 50, 0), 'wkr_dhb: the leads page is identical to the old one (search by company)');
select test.check(public.head_lead_list(null, null, 'Website', 50, 0) = test.old_head_lead_list(null, null, 'Website', 50, 0), 'wkr_dhb: the leads page is identical to the old one (source Website)');
select test.check(public.head_lead_list(null, null, 'Not recorded', 50, 0) = test.old_head_lead_list(null, null, 'Not recorded', 50, 0), 'wkr_dhb: the leads page is identical to the old one (source not recorded)');
select test.check(public.head_lead_list('hls', 'IN_PROGRESS', 'Referral', 50, 0) = test.old_head_lead_list('hls', 'IN_PROGRESS', 'Referral', 50, 0), 'wkr_dhb: the leads page is identical to the old one (search + status + source)');
select test.check(public.head_lead_list('hls', null, null, 3, 0) = test.old_head_lead_list('hls', null, null, 3, 0), 'wkr_dhb: the leads page is identical to the old one (page 1 of 3)');
select test.check(public.head_lead_list('hls', null, null, 3, 3) = test.old_head_lead_list('hls', null, null, 3, 3), 'wkr_dhb: the leads page is identical to the old one (page 2 of 3)');
select test.check(public.head_lead_list('hls', null, null, 3, 6) = test.old_head_lead_list('hls', null, null, 3, 6), 'wkr_dhb: the leads page is identical to the old one (page 3 of 3)');
select test.check(public.head_lead_list(null, null, null, 500, 0) = test.old_head_lead_list(null, null, null, 500, 0), 'wkr_dhb: the leads page is identical to the old one (limit above the cap)');
select test.check(public.head_lead_list(null, null, null, 0, -5) = test.old_head_lead_list(null, null, null, 0, -5), 'wkr_dhb: the leads page is identical to the old one (limit and offset below the floor)');
select test.must_fail($$select public.head_lead_list(null, 'BOGUS')$$, 'wkr_dhb: an unknown status is refused as before', 'Choose New, In progress, Converted or Lost');

\echo '   what the lists contain'
select test.login('wkr_dhs');
select test.check((select (v -> 'total')::int = 15 from (select public.head_lead_list('hls', null, null, 50, 0) v) q), 'the Sales head: the Sales-team leads, potential, lost, the converted ones that were once a recorded lead, and the no-team ones');
select test.check((select (v -> 'summary' ->> 'converted')::int >= 3 from (select public.head_lead_list('hls', null, null, 50, 0) v) q), 'converted customers appear only if they were once a lead the CRM recorded');
select test.check(not exists (select 1 from jsonb_array_elements(public.head_lead_list('hls', null, null, 50, 0) -> 'items') i where i ->> 'name' in ('HLS A13', 'HLS A15')), 'a customer that was never a lead is not listed');
select test.check(not exists (select 1 from jsonb_array_elements(public.head_lead_list('hls', null, null, 50, 0) -> 'items') i where i ->> 'name' like 'HLS S%' or i ->> 'name' like 'HLS B%'), 'the Sales head sees no Support-team row and nothing of the other department');
select test.login('wkr_dhp');
select test.check((select (v -> 'total')::int = 5 from (select public.head_lead_list('hls', null, null, 50, 0) v) q), 'the Support head: the Support-team rows and the no-team ones');
select test.check(not exists (select 1 from jsonb_array_elements(public.head_lead_list('hls', null, null, 50, 0) -> 'items') i where i ->> 'name' like 'HLS A%' or i ->> 'name' like 'HLS B%'), 'and none of the Sales team''s');
select test.login('wkr_dhb');
select test.check(not exists (select 1 from jsonb_array_elements(public.head_lead_list('hls', null, null, 50, 0) -> 'items') i where i ->> 'name' not like 'HLS B%'), 'the other department''s head sees only its own');
select test.login('wkr_tms');
select test.must_fail($$select public.head_lead_list()$$, 'a Team Member still cannot call it', 'FORBIDDEN');
reset role;

-- =============================================================================
-- Lead tag counts in one query (migration 20270410000100, API-02). public.lead_tag_counts runs AS THE CALLER: row security decides what
-- is counted, so every persona gets the counts of exactly the leads it can read (the same number its own query of customers gives).
-- Filters are passed as values, never written into the SQL; queue filters, too many tags and a missing stage are refused; anon cannot
-- call it. The numbers against the list itself, filter by filter: supabase/tests/api_integration.test.ts ("lead tag counts").
-- Runs late in the suite (on the leads every earlier test left); reads only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Lead tag counts in one query'
reset role;
select set_config('request.jwt.claims', '', false);
-- safe to run twice
\i supabase/migrations/20270410000100_lead_tag_counts_grouped.sql
\i supabase/migrations/20270410000100_lead_tag_counts_grouped.sql

-- every tag in use on a lead (at most 60, as the API sends)
create or replace function test.ltc_tags() returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(t), '{}') from (select distinct lead_tag_id t from public.customers where lead_tag_id is not null order by 1 limit 60) x $$;
-- the same counts from the caller's own query of customers (row security applies to it as well)
create or replace function test.ltc_ref(p_tags uuid[], p_where text default 'true') returns jsonb language plpgsql stable as $$
declare v jsonb;
begin
  execute 'select coalesce(jsonb_object_agg(lead_tag_id, n), ''{}''::jsonb) from (select c.lead_tag_id, count(*) n from public.customers c
            where c.lifecycle_stage = ''LEAD'' and c.lead_tag_id = any ($1) and c.payment_workflow <> ''PENDING_PAYMENT_CONFIRMATION'' and '
          || p_where || ' group by 1) x' into v using p_tags;
  return v;
end $$;
create or replace function test.ltc_total(p jsonb) returns bigint language sql immutable as $$
  select coalesce(sum(value::bigint), 0) from jsonb_each_text(p) $$;
grant execute on all functions in schema test to anon, authenticated;

select test.check(cardinality(test.ltc_tags()) > 1, 'fixtures: leads with several different tags');

\echo '   each persona counts the leads it can read, no more'
create temp table ltc_seen (who text primary key, total bigint);
grant all on ltc_seen to authenticated;
do $$
declare
  who text;
  got jsonb;
  want jsonb;
begin
  foreach who in array array['sa', 'dh_wab', 'dh_wbx', 'th_wab', 'tm_a', 'tm_c', 'lf_dh', 'lf_tm'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', test.id(who), 'role', 'authenticated')::text, false);
    set local role authenticated;
    got := public.lead_tag_counts(test.ltc_tags(), '{"stage": "LEAD"}');
    want := test.ltc_ref(test.ltc_tags());
    reset role;
    perform test.check(got = want, format('%s: the counts are those of the leads %s can read (%s leads)%s', who, who, test.ltc_total(want),
      case when got = want then '' else format(' got %s, want %s', got, want) end));
    insert into ltc_seen values (who, test.ltc_total(got));
  end loop;
end $$;
select set_config('request.jwt.claims', '', false);
select test.check((select total from ltc_seen where who = 'sa') > (select total from ltc_seen where who = 'tm_a')
                  and (select total from ltc_seen where who = 'tm_a') > 0,
  'row security applies: a Team Member counts fewer leads than the Super Admin, and not none');

\echo '   filters'
set role authenticated;
select test.login('tm_a');
select test.check(public.lead_tag_counts(test.ltc_tags(), jsonb_build_object('stage', 'LEAD', 'mineId', test.id('tm_a')))
                  = test.ltc_ref(test.ltc_tags(), format('c.owner_id = %L', test.id('tm_a'))), 'mine: the caller''s own leads');
select test.check(public.lead_tag_counts(test.ltc_tags(), '{"stage": "LEAD", "accounts": "WITH_ACCOUNTS"}')
                  = (select coalesce(jsonb_object_agg(lead_tag_id, n), '{}') from (select lead_tag_id, count(*) n from public.customers
                      where lifecycle_stage = 'LEAD' and lead_tag_id = any (test.ltc_tags()) and payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' group by 1) x),
  'with Accounts: only the leads waiting for payment confirmation');
select test.check(public.lead_tag_counts(test.ltc_tags(), '{"stage": "LEAD", "teamIds": []}') = '{}'::jsonb, 'a division with no team: nothing');
select test.check(public.lead_tag_counts(test.ltc_tags(), '{"stage": "POTENTIAL"}')
                  = (select coalesce(jsonb_object_agg(lead_tag_id, n), '{}') from (select lead_tag_id, count(*) n from public.customers
                      where lifecycle_stage = 'POTENTIAL' and lead_tag_id = any (test.ltc_tags()) group by 1) x),
  'another stage (Potential): no Accounts rule outside Leads');
-- values are parameters: a search for SQL text finds nothing and changes nothing
select test.check(public.lead_tag_counts(test.ltc_tags(), jsonb_build_object('stage', 'LEAD', 'searchPattern', '%''; delete from public.customers; --%',
                    'source', ''' or 1=1 --', 'crocStatuses', jsonb_build_array(''') or (''1''=''1'))) = '{}'::jsonb,
  'filter values are passed as values, never as SQL');
select test.check(public.lead_tag_counts('{}', '{"stage": "LEAD"}') = '{}'::jsonb, 'no tag: nothing to count');
select test.must_fail($$select public.lead_tag_counts(array(select gen_random_uuid() from generate_series(1, 61)), '{"stage": "LEAD"}')$$,
  'more than 60 tags at once are refused', 'at most 60 tags');
select test.must_fail($$select public.lead_tag_counts(test.ltc_tags(), '{}')$$, 'the stage is required', 'Choose the pipeline stage');
select test.must_fail($$select public.lead_tag_counts(test.ltc_tags(), '[]')$$, 'the filters are an object', 'Choose the pipeline stage');
select test.must_fail($$select public.lead_tag_counts(test.ltc_tags(), '{"stage": "ONBOARDING", "onboarding": "GET_STARTED"}')$$,
  'a queue filter is refused (the API counts those tag by tag)', 'not counted here');
reset role;
select test.check((select count(*) from public.customers) > 0, 'the customers are all still there');
set role anon;
select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.lead_tag_counts(test.ltc_tags(), '{"stage": "LEAD"}')$$, 'anon cannot call it', 'permission denied');
reset role;
select test.check(not has_function_privilege('anon', 'public.lead_tag_counts(uuid[], jsonb)', 'execute')
                  and has_function_privilege('authenticated', 'public.lead_tag_counts(uuid[], jsonb)', 'execute'),
  'executable by signed-in users only');
select test.check((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.lead_tag_counts(uuid[], jsonb)'::regprocedure),
  'it runs as the caller (not security definer), with an empty search_path');
drop table ltc_seen;
\echo '=== LEAD TAG COUNTS TESTS PASSED ==='

-- =============================================================================
-- Sales performance evaluation stage 6 (migration 20270630000100): the managers' overview and the targets to read. What the older list checked (who sees whom, sales counted
-- once, stored periods) is in sales_performance_score_test.sql and sales_performance_reports_test.sql; the last part here compares the two on the same data.
-- Everything happens in one transaction that is rolled back. March 2026, facts written straight into their tables.
--   mgr-a: "MGR One" (Team Lead zm_tl; Telecaller zm_tc; Business Associate zm_ba; Sales Executive zm_ex), "MGR Two" (Team Lead zm_tl2; zm_ba2), Support (zm_sup); Head zm_dh; its own HR zm_dhr
--   mgr-b: "MGR Three" (zm_bab); Head zm_dhb; zm_ceo (at home in mgr-c) manages both departments; zm_hr: HR Assistant
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 156. Sales performance stage 6: the managers'' overview'
reset role;
select set_config('request.jwt.claims', '', false);
\i supabase/migrations/20270630000100_sales_performance_managers.sql
\i supabase/migrations/20270630000100_sales_performance_managers.sql
begin;
create or replace function test.check(p_ok boolean, p_name text, p_seen anyelement) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'TEST FAILED: % (saw: %)', p_name, p_seen; end if;
  raise notice 'ok - %', p_name;
end $$;
create or replace function test.service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role":"service_role"}', false) $$;
create or replace function test.mid(p text) returns uuid language sql security definer as $$ select id from public.departments where slug = p $$;
insert into departments (slug, name) values ('mgr-a', 'MGR Alpha'), ('mgr-b', 'MGR Beta'), ('mgr-c', 'MGR Gamma');
insert into teams (department_id, name, division) select d.id, t.n, t.dv::team_division from departments d
  join (values ('mgr-a', 'MGR One', 'SALES'), ('mgr-a', 'MGR Two', 'SALES'), ('mgr-a', 'MGR Support', 'SUPPORT'), ('mgr-b', 'MGR Three', 'SALES'), ('mgr-a', 'MGR HR', 'GENERAL'), ('hr', 'MGR HR People', 'GENERAL')) t(s, n, dv) on t.s = d.slug;
create or replace function test.mgrman(p_name text, p_role text, p_dept text, p_team text default null, p_division text default null)
returns uuid language sql as $$
  select test.create_auth_user(p_name, 'mgr.' || substr(p_name, 4) || '@example.com', jsonb_build_object('full_name', 'MGR ' || substr(p_name, 4)),
    jsonb_strip_nulls(jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', p_role,
      'provisioned_department_id', case when p_team is null then test.dept(p_dept) end,
      'provisioned_team_id', case when p_team is not null then test.team(p_dept, p_team) end,
      'provisioned_head_division', p_division))) $$;
grant usage on schema test to anon, authenticated, service_role;
grant select on all tables in schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
select test.service(); select test.mgrman('zm_dh', 'DEPARTMENT_HEAD', 'mgr-a', null, 'SALES');
select test.service(); select test.mgrman('zm_dhb', 'DEPARTMENT_HEAD', 'mgr-b', null, 'SALES');
select test.service(); select test.mgrman('zm_ceo', 'DEPARTMENT_HEAD', 'mgr-c', null, 'SALES');
select test.service(); select test.mgrman('zm_tl', 'TEAM_HEAD', 'mgr-a', 'MGR One');
select test.service(); select test.mgrman('zm_tl2', 'TEAM_HEAD', 'mgr-a', 'MGR Two');
select test.service(); select test.mgrman(n, 'TEAM_MEMBER', 'mgr-a', 'MGR One') from unnest(array['zm_tc', 'zm_ba', 'zm_ex', 'zm_hr', 'zm_dhr']) n;
select test.service(); select test.mgrman('zm_ba2', 'TEAM_MEMBER', 'mgr-a', 'MGR Two');
select test.service(); select test.mgrman('zm_sup', 'TEAM_MEMBER', 'mgr-a', 'MGR Support');
select test.service(); select test.mgrman('zm_bab', 'TEAM_MEMBER', 'mgr-b', 'MGR Three');
reset role; select set_config('request.jwt.claims', '', false);

set session_replication_role = replica;
update profiles set approved_at = '2025-12-01', created_at = '2025-12-01' where email like 'mgr.%@example.com';
update profiles set sales_sub_role = 'TELECALLER' where id = test.id('zm_tc');
update profiles set sales_sub_role = 'BUSINESS_ASSOCIATE' where id in (test.id('zm_ba'), test.id('zm_ba2'), test.id('zm_bab'));
update profiles set department_id = test.mid('hr'), team_id = test.team('hr', 'MGR HR People'), manager_id = null where id = test.id('zm_hr');
update profiles set hr_sub_role = 'HR_DEPARTMENT', team_id = test.team('mgr-a', 'MGR HR'), manager_id = null where id = test.id('zm_dhr');
delete from department_access where profile_id = test.id('zm_ceo');
insert into department_access (profile_id, department_id, division) values (test.id('zm_ceo'), test.mid('mgr-a'), 'SALES'), (test.id('zm_ceo'), test.mid('mgr-b'), 'SALES');
delete from sales_performance_policies; insert into sales_performance_policies (effective_from) values ('2000-01-01');
delete from sales_motivation_targets; delete from sales_motivation_demo_targets; delete from telecaller_targets;
delete from sales_performance_reports; delete from sales_performance_runs;
insert into sales_motivation_targets (sales_role, metric, department_id, daily_value, weekly_value, monthly_value, effective_from, effective_to) values
  ('BUSINESS_ASSOCIATE', 'CONVERSIONS', null, null, null, 2, '2026-01-01', null),
  ('BUSINESS_ASSOCIATE', 'REVENUE', null, null, null, 100000, '2026-01-01', null),
  ('BUSINESS_ASSOCIATE', 'REVENUE', test.mid('mgr-b'), null, null, 400000, '2026-01-01', null),
  ('SALES_EXECUTIVE', 'CONVERSIONS', null, null, null, 9, '2026-01-01', '2026-02-28');
create temp table s (k text primary key, id uuid default gen_random_uuid(), p uuid default gen_random_uuid());
insert into s (k) values ('S1'), ('S2'), ('S3');
insert into customers (id, owner_id, team_id, department_id, name, phone, lifecycle_stage, lead_status, created_at, stage_changed_at)
  select s.id, test.id('zm_ba'), test.team('mgr-a', 'MGR One'), test.mid('mgr-a'), 'MGR ' || k, '981330000' || right(k, 1), 'CUSTOMER', 'CONTACTED', '2026-02-01', '2026-03-10 12:00+05:30' from s;
create or replace function test.msale(k text, p_amount numeric, p_at timestamptz, p_who text, p_team text, p_tc boolean) returns void language plpgsql as $$ begin
  insert into customer_payments (id, customer_id, payment_type, amount, status, source, recorded_by, recorded_at, verified_at) select s.p, s.id, 'PART', p_amount, 'VERIFIED', 'SALES', test.id(p_who), p_at, p_at from s where s.k = msale.k;
  insert into revenue_attributions (order_key, customer_id, division, department_id, source) select 'SALE:' || s.id, s.id, 'SALES', private.revenue_department(test.mid('mgr-a'), 'SALES'), 'ACQUISITION' from s where s.k = msale.k;
  insert into sales_performance_credits (payment_source, payment_id, kind, customer_id, amount, division, department_id, day, occurred_at, closer_id, closer_role, closer_department_id, closer_team_id,
      telecaller_id, telecaller_department_id, telecaller_team_id)
    select 'CUSTOMER_PAYMENT', s.p, 'VERIFIED', s.id, p_amount, 'SALES', private.revenue_department(test.mid('mgr-a'), 'SALES'), private.sm_day(p_at), p_at, test.id(p_who), 'BUSINESS_ASSOCIATE', test.mid('mgr-a'),
      test.team('mgr-a', p_team), case when p_tc then test.id('zm_tc') end, case when p_tc then test.mid('mgr-a') end, case when p_tc then test.team('mgr-a', 'MGR One') end from s where s.k = msale.k;
end $$;
-- ba: 1 of 2 sales, half the revenue. ba2: everything reached; the second of the sales came from the Telecaller of the other team
select test.msale('S1', 50000, '2026-03-10 12:00+05:30', 'zm_ba', 'MGR One', true);
select test.msale('S2', 120000, '2026-03-12 12:00+05:30', 'zm_ba2', 'MGR Two', false);
select test.msale('S3', 10000, '2026-03-13 12:00+05:30', 'zm_ba2', 'MGR Two', true);
set session_replication_role = origin;

create or replace function test.mo(p_extra text default '') returns jsonb language plpgsql as $$ declare r jsonb; begin
  execute 'select public.sales_performance_overview(p_kind => ''MONTH'', p_day => ''2026-03-15'', p_page_size => 100' || p_extra || ')' into r; return r; end $$;
create or replace function test.mnames(p jsonb) returns text language sql as $$ select coalesce(string_agg(replace(i #>> '{employee,name}', 'MGR ', ''), ' ' order by n), '-') from jsonb_array_elements(p -> 'items') with ordinality x(i, n) where i #>> '{employee,name}' like 'MGR %' $$;
create or replace function test.mdep(p text) returns text language sql as $$ select format(', p_department => %L', test.mid(p)) $$;
-- "people belowTarget conversions revenue" of the lines of one kind
create or replace function test.mlines(p jsonb, p_kind text, p_name text) returns text language sql as $$
  select coalesce(string_agg(concat_ws(' ', replace(l ->> p_name, 'MGR ', ''), l ->> 'people', l ->> 'belowTarget', coalesce(trim_scale((l ->> 'averageScore')::numeric)::text, '-'), l ->> 'conversions', trim_scale((l ->> 'verifiedRevenue')::numeric)), ', ' order by l ->> p_name), '-')
    from jsonb_array_elements(p -> p_kind) l where p_name = 'salesRole' or l ->> p_name like 'MGR %' $$;
grant execute on all functions in schema test to anon, authenticated, service_role;

\echo '   1. who is below a target'
set role authenticated; select test.login('zm_dh');
select test.check(test.mnames(test.mo()) = 'ba2 ba ex tc', 'a Department Head: the department, the best score first, without a rating last', test.mnames(test.mo()));
select test.check((select jsonb_object_agg(replace(i #>> '{employee,name}', 'MGR ', ''), i -> 'below') from jsonb_array_elements(test.mo() -> 'items') i) = '{"ba": ["CONVERSIONS", "REVENUE"], "ba2": [], "ex": [], "tc": []}',
  'below: the parts whose target is not reached; no target is not "below"', test.mo() -> 'items');
select test.check(test.mnames(test.mo(', p_show => ''BELOW_TARGET''')) = 'ba' and test.mnames(test.mo(', p_show => ''outstanding''')) = 'ba2' and test.mnames(test.mo(', p_show => ''NOT_ENOUGH_DATA''')) = 'ex tc' and test.mnames(test.mo(', p_show => ''GOOD''')) = '-',
  'the people below a target, or of one rating', test.mnames(test.mo(', p_show => ''BELOW_TARGET''')));
select test.check((test.mo(', p_show => ''BELOW_TARGET''') ->> 'total')::int = 1 and test.mo(', p_show => ''BELOW_TARGET''') -> 'totals' = test.mo() -> 'totals' and test.mo(', p_show => ''GOOD''') ->> 'total' = '0' and (test.mo() ->> 'total')::int = 4,
  'the pages follow the choice, the totals stay those of everybody', test.mo(', p_show => ''BELOW_TARGET''') -> 'totals');
select test.check((test.mo() #>> '{totals,belowTarget}')::int = 1 and test.mo() #> '{totals,targets}' = '{"CONVERSIONS": {"met": 1, "of": 2}, "REVENUE": {"met": 1, "of": 2}}', 'how many reach the target of each part, of those it applies to', test.mo() -> 'totals');
select test.must_fail($$select test.mo(', p_show => ''EVERYTHING''')$$, 'an unknown choice', 'VALIDATION_ERROR: Choose whom');

\echo '   2. departments, teams and roles side by side'
select test.check(test.mlines(test.mo(), 'teams', 'teamName') = 'One 3 1 50 2 60000, Two 1 0 100 2 130000', 'teams: a sale two teams share counts in both', test.mlines(test.mo(), 'teams', 'teamName'));
select test.check((test.mo() #>> '{totals,conversions}')::int = 3 and (test.mo() #>> '{totals,verifiedRevenue}')::numeric = 180000, 'and once in the total', test.mo() -> 'totals');
select test.check(test.mlines(test.mo(), 'departments', 'departmentName') = 'Alpha 4 1 75 3 180000', 'a department: each sale once', test.mlines(test.mo(), 'departments', 'departmentName'));
select test.check(test.mlines(test.mo(), 'roles', 'salesRole') = 'BUSINESS_ASSOCIATE 2 1 75 3 180000, SALES_EXECUTIVE 1 0 - 0 0, TELECALLER 1 0 - 2 60000', 'roles: each with the sales of its people', test.mlines(test.mo(), 'roles', 'salesRole'));
select test.check((select l -> 'targets' from jsonb_array_elements(test.mo() -> 'teams') l where l ->> 'teamName' = 'MGR Two') = '{"CONVERSIONS": {"met": 1, "of": 1}, "REVENUE": {"met": 1, "of": 1}}'
  and (select l -> 'targets' from jsonb_array_elements(test.mo() -> 'roles') l where l ->> 'salesRole' = 'TELECALLER') = '{}', 'with the targets reached; none where nothing applies', test.mo() -> 'teams');
select test.check(test.mlines(test.mo(format(', p_team => %L', test.team('mgr-a', 'MGR Two'))), 'teams', 'teamName') = 'Two 1 0 100 2 130000' and (test.mo(format(', p_team => %L', test.team('mgr-a', 'MGR Two'))) #>> '{totals,verifiedRevenue}')::numeric = 130000
  and jsonb_array_length(test.mo(format(', p_team => %L', test.team('mgr-a', 'MGR Two'))) #> '{options,teams}') = 2, 'one team: its own line; the choices stay', test.mo(format(', p_team => %L', test.team('mgr-a', 'MGR Two'))) -> 'options');
select test.check(test.mlines(test.mo(test.mdep('mgr-b')), 'departments', 'departmentName') = '-' and test.mlines(test.mo(), 'departments', 'departmentName') not like '%Beta%' and (test.mo(test.mdep('mgr-b')) #>> '{totals,conversions}')::int = 0, 'nothing of another department', 0);

\echo '   3. who sees what'
select test.check(test.mo() ->> 'scope' = 'DEPARTMENT' and test.mo() ->> 'canCorrect' = 'false' and (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(test.mo() #> '{options,departments}') x) = 'MGR Alpha'
  and (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(test.mo() #> '{options,teams}') x) = 'MGR One, MGR Two', 'a Department Head chooses among their own teams, not the Support team', test.mo() -> 'options');
select test.login('zm_tl');
select test.check(test.mnames(test.mo()) = 'ba ex tc' and test.mo() ->> 'scope' = 'TEAM' and test.mo() -> 'options' = '{"departments": [], "teams": []}' and test.mlines(test.mo(), 'teams', 'teamName') = 'One 3 1 50 2 60000', 'a Team Lead: their team, nothing to choose', test.mo() -> 'teams');
select test.check(test.mnames(test.mo(format(', p_team => %L', test.team('mgr-a', 'MGR Two')))) = '-' and test.mo(format(', p_team => %L', test.team('mgr-a', 'MGR Two'))) -> 'teams' = '[]', 'not the other team, whatever is asked for', 0);
select test.login('zm_ceo');
select test.check(test.mnames(test.mo(', p_sort => ''NAME''')) = 'ba ba2 bab ex tc' and test.mlines(test.mo(), 'departments', 'departmentName') = 'Alpha 4 1 75 3 180000, Beta 1 1 0 0 0' and test.mo() ->> 'scope' = 'DEPARTMENT', 'a CEO compares the departments they manage', test.mlines(test.mo(), 'departments', 'departmentName'));
select test.login('zm_dhb'); select test.check(test.mnames(test.mo()) = 'bab', 'the other Department Head: the other department', test.mnames(test.mo()));
select test.login('sa');
select test.check(test.mnames(test.mo(test.mdep('mgr-a') || ', p_sort => ''NAME''')) = 'ba ba2 ex tc' and test.mnames(test.mo(test.mdep('mgr-b'))) = 'bab' and test.mo() ->> 'scope' = 'COMPANY' and (test.mo() ->> 'canCorrect')::boolean, 'the Managing Director everybody, and may correct', test.mo() ->> 'scope');
create temp table j as select test.mo(test.mdep('mgr-a')) - 'generatedAt' - 'canCorrect' as sa; grant select on j to authenticated;
select test.login('zm_hr'); select test.check(test.mo(test.mdep('mgr-a')) - 'generatedAt' - 'canCorrect' = (select sa from j) and test.mo() ->> 'canCorrect' = 'false', 'an HR Assistant reads the same people and the same totals, and corrects nothing', test.mo(test.mdep('mgr-a')) -> 'totals');
select test.login('zm_dhr'); select test.check(test.mnames(test.mo(', p_sort => ''NAME''')) = 'ba ba2 ex tc' and (test.mo() #>> '{totals,verifiedRevenue}')::numeric = 180000 and test.mo() ->> 'scope' = 'DEPARTMENT' and test.mlines(test.mo(), 'departments', 'departmentName') = 'Alpha 4 1 75 3 180000',
  'the HR of a department: that department', test.mo() -> 'totals');
select test.login('zm_ba'); select test.check(test.mnames(test.mo()) = 'ba' and test.mo() ->> 'scope' = 'SELF' and (test.mo() #>> '{totals,verifiedRevenue}')::numeric = 50000 and test.mo() -> 'options' = '{"departments": [], "teams": []}', 'an employee only themselves', test.mo() -> 'totals');
select test.login('zm_sup'); select test.check((test.mo() ->> 'total')::int = 0 and test.mo() -> 'departments' = '[]' and (test.mo() #>> '{totals,people}')::int = 0, 'Support nobody', test.mo());
select test.login('acc_m'); select test.check((test.mo() ->> 'total')::int = 0 and (test.mo() #>> '{totals,conversions}')::int = 0, 'Accounts nobody', test.mo() -> 'totals');

\echo '   4. the targets, to read'
select test.login('zm_ceo');
select test.check((select string_agg(concat_ws(' ', t ->> 'salesRole', t ->> 'metric', coalesce(t ->> 'departmentName', 'all'), trim_scale((t ->> 'monthly')::numeric)), ', ') from jsonb_array_elements(public.sales_performance_targets() -> 'targets') t)
  = 'BUSINESS_ASSOCIATE CONVERSIONS all 2, BUSINESS_ASSOCIATE REVENUE all 100000, BUSINESS_ASSOCIATE REVENUE MGR Beta 400000', 'a CEO: the general targets and those of the departments they manage; not one that has ended', public.sales_performance_targets() -> 'targets');
select test.check((public.sales_performance_targets() #>> '{policy,weights,revenue}')::numeric = 25 and not public.sales_performance_targets() -> 'policy' ? 'setBy' and public.sales_performance_targets() ->> 'canEdit' = 'false', 'with the weights and rating limits', public.sales_performance_targets() -> 'policy');
select test.login('zm_dh'); select test.check(jsonb_array_length(public.sales_performance_targets() -> 'targets') = 2 and (select string_agg(d ->> 'name', ',') from jsonb_array_elements(public.sales_performance_targets() -> 'departments') d) = 'MGR Alpha', 'a Department Head: nothing of another department', public.sales_performance_targets());
select test.login('zm_tl'); select test.check(jsonb_array_length(public.sales_performance_targets() -> 'targets') = 2, 'a Team Lead: those of their department', public.sales_performance_targets() -> 'targets');
select test.login('zm_hr'); select test.check(jsonb_array_length(public.sales_performance_targets() -> 'targets') = 3, 'HR: all', 0);
select test.login('zm_dhr'); select test.check(jsonb_array_length(public.sales_performance_targets() -> 'targets') = 2, 'the HR of a department: its own', 0);
select test.login('sa'); select test.check((public.sales_performance_targets() ->> 'canEdit')::boolean, 'the Managing Director may change them', 0);
select test.login('zm_ba'); select test.must_fail($$select public.sales_performance_targets()$$, 'an employee: refused', 'FORBIDDEN');
select test.login('zm_sup'); select test.must_fail($$select public.sales_performance_targets()$$, 'Support: refused', 'FORBIDDEN');
select test.login('acc_m'); select test.must_fail($$select public.sales_performance_targets()$$, 'Accounts: refused', 'FORBIDDEN');
reset role; set role anon; select set_config('request.jwt.claims', '', false);
select test.must_fail($$select public.sales_performance_overview()$$, 'a signed-out caller: no overview', 'permission denied');
select test.must_fail($$select public.sales_performance_targets()$$, 'and no targets', 'permission denied');
reset role;
select test.check((select string_agg(f.proname, ', ') from pg_proc f join pg_namespace n on n.oid = f.pronamespace where n.nspname = 'private' and f.proname in ('sp_below', 'sp_scope')
    and (has_function_privilege('authenticated', f.oid, 'execute') or has_function_privilege('anon', f.oid, 'execute'))) is null, 'the private functions belong to the server', 0);

\echo '   5. a stored month, and the same answers as the older list'
select test.check(private.sp_report_store((select array_agg(p.id) from profiles p where p.email like 'mgr.%' and private.sm_role_of(p.id) is not null), 'MONTH', '2026-03-01', '2026-03-31') is not null, 'March is stored', 0);
insert into sales_performance_runs (kind, from_day, to_day, finished_at) values ('MONTH', '2026-03-01', '2026-03-31', now());
set role authenticated; select test.login('zm_dh');
select test.check((test.mo() ->> 'stored')::boolean and test.mlines(test.mo(), 'teams', 'teamName') = 'One 3 1 50 2 60000, Two 1 0 100 2 130000' and test.mnames(test.mo(', p_show => ''BELOW_TARGET''')) = 'ba' and test.mo() #>> '{items,0,report,version}' = '1',
  'the stored month gives the same lines', test.mlines(test.mo(), 'teams', 'teamName'));
reset role; set session_replication_role = replica; update departments set name = 'MGR Alpha renamed' where slug = 'mgr-a'; set session_replication_role = origin;
set role authenticated;
select test.check(test.mo() #>> '{departments,0,departmentName}' = 'MGR Alpha' and jsonb_array_length(test.mo() -> 'departments') = 1, 'with the names of that time', test.mo() -> 'departments');
reset role; select set_config('request.jwt.claims', '', false);
rollback;
begin;
-- the older function as stage 4 left it, for this comparison only
\i supabase/migrations/20270629000100_sales_performance_reports.sql
create or replace function test.old_new(p_kind text, p_sort text, p_role text) returns text language plpgsql as $$
declare a jsonb; b jsonb; begin
  a := public.sales_performance_list(p_kind => p_kind, p_sort => p_sort, p_role => p_role, p_page_size => 100);
  b := public.sales_performance_overview(p_kind => p_kind, p_sort => p_sort, p_role => p_role, p_page_size => 100);
  if a - 'items' - 'totals' - 'teams' - 'generatedAt' <> (b - array['items', 'totals', 'teams', 'generatedAt', 'scope', 'canCorrect', 'departments', 'roles', 'options']) then return 'head'; end if;
  if a -> 'items' <> (select coalesce(jsonb_agg(i - 'below' order by n), '[]') from jsonb_array_elements(b -> 'items') with ordinality x(i, n)) then return 'items'; end if;
  if a -> 'totals' <> (b -> 'totals') - array['belowTarget', 'targets'] then return 'totals'; end if;
  if (select jsonb_agg(t - 'conversions' - 'verifiedRevenue' - 'amountCollected' - 'amountReversed' order by t ->> 'teamId') from jsonb_array_elements(a -> 'teams') t)
     is distinct from (select jsonb_agg(t - array['conversions', 'verifiedRevenue', 'amountCollected', 'amountReversed', 'belowTarget', 'targets', 'rated'] order by t ->> 'teamId') from jsonb_array_elements(b -> 'teams') t) then return 'teams'; end if;
  return 'same ' || (a ->> 'total'); end $$;
grant execute on all functions in schema test to authenticated;
set role authenticated; select test.login('sa');
select test.check(bool_and(x like 'same %') and max(x) <> 'same 0', 'the older list and the overview agree on people, order, scores and totals', string_agg(x, ', '))
  from (select test.old_new(k, s, r) as x from unnest(array['MONTH', 'WEEK']) k, unnest(array['SCORE', 'LOWEST', 'NAME', 'REVENUE']) s, unnest(array[null, 'TELECALLER']) r) y;
reset role; select set_config('request.jwt.claims', '', false);
rollback;
reset role; select set_config('request.jwt.claims', '', false);
\echo '=== SALES PERFORMANCE MANAGER TESTS PASSED ==='

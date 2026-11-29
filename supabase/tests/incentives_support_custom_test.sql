-- =============================================================================
-- Support incentives and MD-defined (custom) incentives (migration 20270314000100; design
-- docs/superpowers/specs/2026-11-29-incentives-support-and-custom-design.md):
--   * the Support chain (Team Member -> Support Team Lead -> Support Department Head -> Operations Head) and the Sales chain unchanged;
--   * Support / Custom rules and the pass-down;
--   * custom claims: the employee claims, the CEO (Operations Head) of their department approves, each level is credited its share.
-- Uses its own departments (isc, isc2, isc3) so the other suites' changes to Wabastore cannot affect it. Synthetic data; safe to run again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- 148. Support and custom incentives'
reset role;
\i supabase/migrations/20270314000100_incentives_support_custom.sql
\i supabase/migrations/20270314000100_incentives_support_custom.sql
grant execute on all functions in schema test to anon, authenticated, service_role;

-- departments: isc (CEO + Sales head + Support head + Support lead + Support member), isc2 (another CEO), isc3 (no CEO)
insert into departments (slug, name) values ('isc', 'ISC Alpha'), ('isc2', 'ISC Beta'), ('isc3', 'ISC Gamma') on conflict (slug) do nothing;
insert into teams (department_id, name, division)
  select d.id, x.name, x.division::team_division from departments d cross join (values ('Sales', 'SALES'), ('Support', 'SUPPORT')) x(name, division)
   where d.slug in ('isc', 'isc2', 'isc3') and not exists (select 1 from teams t where t.department_id = d.id and t.name = x.name);
create or replace function test.isc_team(p_dept text, p_name text) returns uuid language sql stable as $$
  select t.id from public.teams t where t.department_id = test.dept(p_dept) and t.name = p_name $$;
create or replace function test.isc_user(p_name text, p_meta jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from test.users where name = p_name) then
    perform test.create_auth_user(p_name, replace(p_name, '_', '.') || '@example.com', jsonb_build_object('full_name', 'ISC ' || p_name), p_meta);
  end if;
end $$;
select test.isc_user('isc_oh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('isc'), 'provisioned_operations_head', true));
select test.isc_user('isc_oh2', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('isc2'), 'provisioned_operations_head', true));
select test.isc_user('isc_sales_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('isc'), 'provisioned_head_division', 'SALES'));
select test.isc_user('isc_sup_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('isc'), 'provisioned_head_division', 'SUPPORT'));
select test.isc_user('isc_sup_tl', jsonb_build_object('provisioned_by', test.id('isc_sup_dh'), 'provisioned_role', 'TEAM_HEAD', 'provisioned_team_id', test.isc_team('isc', 'Support')));
select test.isc_user('isc_sup_tm', jsonb_build_object('provisioned_by', test.id('isc_sup_tl'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.isc_team('isc', 'Support')));
select test.isc_user('isc_sales_tm', jsonb_build_object('provisioned_by', test.id('isc_sales_dh'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.isc_team('isc', 'Sales')));
select test.isc_user('isc3_dh', jsonb_build_object('provisioned_by', test.id('sa'), 'provisioned_role', 'DEPARTMENT_HEAD', 'provisioned_department_id', test.dept('isc3'), 'provisioned_head_division', 'SUPPORT'));
select test.isc_user('isc3_tm', jsonb_build_object('provisioned_by', test.id('isc3_dh'), 'provisioned_role', 'TEAM_MEMBER', 'provisioned_team_id', test.isc_team('isc3', 'Support')));
-- each CEO owns exactly their own department; isc3 has none
insert into department_operations_owner (department_id, operations_head_id) values (test.dept('isc'), test.id('isc_oh')), (test.dept('isc2'), test.id('isc_oh2'))
  on conflict (department_id) do update set operations_head_id = excluded.operations_head_id;
delete from department_operations_owner where department_id = test.dept('isc3');
update profiles set status = 'ACTIVE' where id in (select id from test.users where name like 'isc%');
-- everyone joined long ago (the start period is tested by the Sales suite)
insert into employee_personal_details (profile_id, joining_date)
  select id, date '2026-01-01' from test.users where name like 'isc%'
  on conflict (profile_id) do update set joining_date = excluded.joining_date;
-- a clean slate for this suite
delete from notifications where type like 'INCENTIVE_CLAIM_%' and recipient_id in (select id from test.users where name like 'isc%');
delete from incentive_claims where rule_id in (select id from incentive_rules where name like 'ISC %');
delete from earnings where rule_id in (select id from incentive_rules where name like 'ISC %');
delete from incentive_allocations where rule_id in (select id from incentive_rules where name like 'ISC %');
delete from incentive_rules where name like 'ISC %';

\echo '   the Support chain'
select test.check((select array_agg(level order by ord) = array['TEAM_MEMBER', 'TEAM_HEAD', 'DEPARTMENT_HEAD', 'OPERATIONS_HEAD']
                   from private.incentive_chain_for(test.id('isc_sup_tm'), 'SUPPORT')),
  'support chain: member -> support lead -> support head -> CEO');
select test.check((select profile_id = test.id('isc_sup_dh') from private.incentive_chain_for(test.id('isc_sup_tm'), 'SUPPORT') where level = 'DEPARTMENT_HEAD'),
  'the Department Head in the support chain is the Support head, not the Sales head');
select test.check((select profile_id = test.id('isc_sales_dh') from private.incentive_chain_for(test.id('isc_sales_tm'), 'SALES') where level = 'DEPARTMENT_HEAD'),
  'the sales chain still uses the Sales head');
select test.check((select coalesce(array_agg(profile_id order by ord), '{}') from private.incentive_chain(test.id('isc_sales_tm')))
                = (select coalesce(array_agg(profile_id order by ord), '{}') from private.incentive_chain_for(test.id('isc_sales_tm'), 'SALES')),
  'incentive_chain (one argument) is the sales chain, unchanged');
select test.check((select array_agg(level order by ord) = array['TEAM_MEMBER', 'DEPARTMENT_HEAD'] from private.incentive_chain_for(test.id('isc3_tm'), 'SUPPORT')),
  'a department without a CEO and without a team lead: the missing levels are left out');
select test.check((select count(*) = 0 from private.incentive_chain_for(test.id('isc_sales_tm'), 'SUPPORT'))
                  and (select count(*) = 0 from private.incentive_chain_for(test.id('isc_sales_dh'), 'SUPPORT')),
  'Sales people (a Sales team member, the Sales head) have no Support chain');
select test.check((select count(*) = 1 from private.incentive_reports_for(test.id('isc_sup_dh'), 'SUPPORT') where profile_id = test.id('isc_sup_tl')),
  'the Support head passes down to the Support team lead');
select test.check((select count(*) = 1 from private.incentive_reports_for(test.id('isc_oh'), 'SUPPORT') where profile_id = test.id('isc_sup_dh'))
                  and (select count(*) = 0 from private.incentive_reports_for(test.id('isc_oh'), 'SUPPORT') where profile_id = test.id('isc_sales_dh')),
  'the CEO passes Support amounts to the Support head only');

\echo '   rule kinds'
select test.must_fail(format($$insert into incentive_rules (name, event_type, department_function, service_code, amount, scope_type, scope_value, active_from)
  values ('ISC sup sale', 'SALE_PAID', 'SUPPORT', %L, 10, 'OPERATIONS_HEAD', %L, current_date)$$,
  (select code from crm_services where is_active order by sort_order limit 1), test.id('isc_oh')), 'support rules are custom only', 'check');
select test.must_fail($$insert into incentive_rules (name, event_type, department_function, amount, scope_type, scope_value, active_from)
  values ('ISC custom person', 'CUSTOM', 'SALES', 10, 'PERSON', test.id('isc_sales_tm')::text, current_date)$$, 'a custom rule goes to a CEO (the cascade)', 'check');
select test.check((select count(*) = 0 from incentive_rules where event_type = 'SALE_PAID' and (service_code is null or scope_type <> 'OPERATIONS_HEAD')),
  'existing sales rules still have a product and a CEO');

\echo '   Support and custom rules, and the pass-down'
create temp table isc (k text primary key, v text);
grant all on isc to authenticated;
set role authenticated;
select test.login('sa');
insert into isc select 'sup', incentive_rule_create(jsonb_build_object('name', 'ISC Upsell closed', 'eventType', 'CUSTOM', 'departmentFunction', 'SUPPORT',
  'description', 'An add-on sold to an existing client', 'amount', 300, 'scopeType', 'OPERATIONS_HEAD', 'scopeValue', test.id('isc_oh')));
reset role;
select test.check((select department_function = 'SUPPORT' and event_type = 'CUSTOM' and description = 'An add-on sold to an existing client' and service_code is null
                   from incentive_rules where id = (select v::uuid from isc where k = 'sup')), 'the MD creates a Support custom rule for a CEO');
set role authenticated;
select test.login('sa');
select test.must_fail(format($$select incentive_rule_create(jsonb_build_object('name', 'ISC bad', 'eventType', 'SALE_PAID', 'departmentFunction', 'SUPPORT',
  'serviceCode', %L, 'amount', 10, 'scopeType', 'OPERATIONS_HEAD', 'scopeValue', %L))$$, (select code from crm_services where is_active order by sort_order limit 1), test.id('isc_oh')),
  'a Support rule must be custom', 'VALIDATION_ERROR');
select test.must_fail($$select incentive_rule_create(jsonb_build_object('name', 'ISC bad', 'eventType', 'CUSTOM', 'amount', 10, 'scopeType', 'PERSON', 'scopeValue', test.id('isc_sup_tm')))$$,
  'a custom rule needs the CEO it is given to', 'VALIDATION_ERROR');
select test.must_fail($$select incentive_rule_create(jsonb_build_object('name', 'ISC bad', 'eventType', 'CUSTOM', 'departmentFunction', 'NONE', 'amount', 10, 'scopeType', 'OPERATIONS_HEAD', 'scopeValue', test.id('isc_oh')))$$,
  'an unknown side is refused', 'VALIDATION_ERROR');
insert into isc select 'salescustom', incentive_rule_create(jsonb_build_object('name', 'ISC Five-star review', 'eventType', 'CUSTOM',
  'amount', 100, 'scopeType', 'OPERATIONS_HEAD', 'scopeValue', test.id('isc_oh')));
reset role;
select test.check((select department_function = 'SALES' from incentive_rules where id = (select v::uuid from isc where k = 'salescustom')),
  'a custom rule without a side is a Sales rule');
set role authenticated;
select test.login('isc_oh');
select test.check((select (incentive_allocation_set((select v::uuid from isc where k = 'sup'), test.id('isc_sup_dh'), 200) ->> 'ok')::boolean), 'the CEO passes 200 to the Support head');
select test.must_fail($$select incentive_allocation_set((select v::uuid from isc where k = 'sup'), test.id('isc_sup_dh'), 400)$$, 'never more than the CEO holds', 'VALIDATION_ERROR');
select test.must_fail($$select incentive_allocation_set((select v::uuid from isc where k = 'sup'), test.id('isc_sales_dh'), 50)$$,
  'a Support rule is not passed to the Sales head', 'FORBIDDEN');
select test.login('isc_sup_dh');
select test.check((select (incentive_allocation_set((select v::uuid from isc where k = 'sup'), test.id('isc_sup_tl'), 120) ->> 'ok')::boolean), 'the Support head passes 120 to the Support lead');
select test.login('isc_sup_tl');
select test.check((select (incentive_allocation_set((select v::uuid from isc where k = 'sup'), test.id('isc_sup_tm'), 50) ->> 'ok')::boolean), 'the Support lead passes 50 to the member');
select test.login('isc_sales_dh');
select test.must_fail($$select incentive_allocation_set((select v::uuid from isc where k = 'sup'), test.id('isc_sup_tl'), 10)$$, 'the Sales head cannot pass Support amounts', 'FORBIDDEN');
select test.login('isc_sup_dh');
select test.check((select (x ->> 'myAmount')::numeric = 200 and (x ->> 'kept')::numeric = 80 and x ->> 'departmentFunction' = 'SUPPORT' and x ->> 'description' is not null
                   from jsonb_array_elements(incentive_setup_for('SUPPORT') -> 'rules') x where x ->> 'id' = (select v from isc where k = 'sup')),
  'the Support head sees the rule: holds 200, keeps 80');
select test.check((select incentive_setup_for('SUPPORT') ->> 'function' = 'SUPPORT'), 'the setup says which side it shows');
select test.check((select count(*) = 0 from jsonb_array_elements(incentive_setup() -> 'rules') x where x ->> 'id' = (select v from isc where k = 'sup')),
  'the Sales setup (no argument, as today) does not show Support rules');
select test.login('isc_oh');
select test.check((select (incentive_setup_for('SUPPORT') ->> 'canDecideClaims')::boolean), 'a CEO can decide claims');
select test.login('isc_sup_dh');
select test.check((select not (incentive_setup_for('SUPPORT') ->> 'canDecideClaims')::boolean), 'a Department Head cannot');
-- changing the amount replaces the rule: it stays a Support custom rule with its description, and the amounts passed down carry over
select test.login('sa');
insert into isc select 'sup2', (incentive_rule_update((select v::uuid from isc where k = 'sup'), jsonb_build_object('amount', 350)) ->> 'id');
reset role;
select test.check((select department_function = 'SUPPORT' and event_type = 'CUSTOM' and description = 'An add-on sold to an existing client' and amount = 350
                   from incentive_rules where id = (select v::uuid from isc where k = 'sup2')), 'a replaced Support rule stays a Support custom rule');
select test.check((select amount = 200 from incentive_allocations where rule_id = (select v::uuid from isc where k = 'sup2') and recipient_id = test.id('isc_sup_dh')),
  'and the amounts passed down carry over');
set role authenticated;
select test.login('sa');
select test.check((select (incentive_rule_update((select v::uuid from isc where k = 'sup2'), jsonb_build_object('description', 'Any add-on')) ->> 'description') = 'Any add-on'),
  'the description can be changed without replacing the rule');
reset role;

\echo '   claims: the employee claims, the CEO of their department decides, each level is credited its share'
-- the rule in force is 'sup2' (CEO 350 -> Support head 200 -> Support lead 120 -> member 50)
set role authenticated;
select test.login('isc_sup_tm');
select test.check((select count(*) = 1 from jsonb_array_elements(incentive_claimable_rules()) x
                   where x ->> 'ruleId' = (select v from isc where k = 'sup2') and (x ->> 'myAmount')::numeric = 50), 'the member can claim the Support rule: 50 per approved claim');
select test.login('isc_sales_tm');
select test.check((select count(*) = 0 from jsonb_array_elements(incentive_claimable_rules()) x where x ->> 'ruleId' = (select v from isc where k = 'sup2')),
  'a Sales member cannot claim a Support rule');
select test.login('isc_sup_tm');
insert into isc select 'c1', incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'Sold the CRM add-on to Neha Jewellers',
  'occurredOn', current_date)) ->> 'id';
select test.check((select count(*) = 1 from jsonb_array_elements(incentive_claims_mine()) x where x ->> 'id' = (select v from isc where k = 'c1') and x ->> 'status' = 'PENDING'),
  'the claim is waiting');
select test.must_fail($$select incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'Sold the CRM add-on to Neha Jewellers', 'occurredOn', current_date))$$,
  'the same claim twice is refused', 'CONFLICT');
select test.must_fail($$select incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'Tomorrow''s work', 'occurredOn', current_date + 1))$$,
  'a date in the future is refused', 'VALIDATION_ERROR');
select test.must_fail($$select incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', '   ', 'occurredOn', current_date))$$,
  'a claim needs a note', 'VALIDATION_ERROR');
select test.must_fail($$select incentive_claim_decide((select v::uuid from isc where k = 'c1'), true, null)$$, 'nobody decides their own claim', 'FORBIDDEN');
select test.login('isc_sup_dh');
select test.must_fail($$select incentive_claim_decide((select v::uuid from isc where k = 'c1'), true, null)$$, 'the Department Head does not decide (the CEO does)', 'FORBIDDEN');
select test.login('isc_oh2');
select test.must_fail($$select incentive_claim_decide((select v::uuid from isc where k = 'c1'), true, null)$$, 'another department''s CEO cannot decide it', 'FORBIDDEN');
select test.check((select (incentive_claims_to_decide('PENDING', 0, 10) ->> 'total')::int = 0), 'and does not see it');
select test.login('isc_oh');
select test.check((select (x ->> 'total')::int >= 1 and exists (select 1 from jsonb_array_elements(x -> 'items') i where i ->> 'id' = (select v from isc where k = 'c1')
                   and i -> 'claimant' ->> 'name' is not null and i -> 'rule' ->> 'name' = 'ISC Upsell closed')
                   from incentive_claims_to_decide('PENDING', 0, 10) x), 'the CEO sees the claim waiting for them');
select test.must_fail($$select incentive_claim_decide((select v::uuid from isc where k = 'c1'), false, '  ')$$, 'a rejection needs a note', 'VALIDATION_ERROR');
select test.check((select incentive_claim_decide((select v::uuid from isc where k = 'c1'), true, 'Well done') ->> 'status' = 'APPROVED'), 'the CEO approves');
select test.must_fail($$select incentive_claim_decide((select v::uuid from isc where k = 'c1'), true, null)$$, 'deciding again is refused (one approval, one payment)', 'CONFLICT');
select test.must_fail($$select incentive_claim_decide((select v::uuid from isc where k = 'c1'), false, 'changed my mind')$$, 'and so is rejecting after approval', 'CONFLICT');
reset role;
select test.check((select coalesce(jsonb_object_agg(u.name, e.amount order by u.name), '{}') = '{"isc_oh": 150, "isc_sup_dh": 80, "isc_sup_tl": 70, "isc_sup_tm": 50}'::jsonb
                   from earnings e join test.users u on u.id = e.profile_id
                  where e.event_ref = 'CLAIM:' || (select v from isc where k = 'c1') and e.status = 'EARNED'),
  'each level is credited its share: member 50, lead 70, head 80, CEO 150 (350 in all)');
select test.check((select bool_and(event_type = 'CUSTOM' and rule_id = (select v::uuid from isc where k = 'sup2')) and count(*) filter (where role = 'CLOSER' and profile_id = test.id('isc_sup_tm')) = 1
                   from earnings where event_ref = 'CLAIM:' || (select v from isc where k = 'c1')), 'as custom earnings of the rule; the claimant is the closer');
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('isc_sup_tm') and type = 'INCENTIVE_CLAIM_DECIDED'), 'the member is told');
select test.check((select count(*) >= 1 from notifications where recipient_id = test.id('isc_oh') and type = 'INCENTIVE_CLAIM_SUBMITTED'), 'the CEO was told about the claim');
select test.check((select count(*) = 1 from audit_logs where action = 'INCENTIVE_CLAIM_APPROVED' and entity_id = (select v::uuid from isc where k = 'c1')), 'the approval is audited');

\echo '   withdrawing and rejecting'
set role authenticated;
select test.login('isc_sup_tm');
insert into isc select 'c2', incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'Second add-on', 'occurredOn', current_date)) ->> 'id';
select test.login('isc_sup_tl');
select test.must_fail($$select incentive_claim_withdraw((select v::uuid from isc where k = 'c2'))$$, 'nobody withdraws someone else''s claim', 'FORBIDDEN|NOT_FOUND');
select test.login('isc_sup_tm');
select test.check((select incentive_claim_withdraw((select v::uuid from isc where k = 'c2')) ->> 'status' = 'WITHDRAWN'), 'the member withdraws their waiting claim');
insert into isc select 'c3', incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'Third add-on', 'occurredOn', current_date)) ->> 'id';
select test.login('isc_oh');
select test.check((select incentive_claim_decide((select v::uuid from isc where k = 'c3'), false, 'No proof attached') ->> 'status' = 'REJECTED'), 'the CEO rejects with a note');
reset role;
select test.check((select count(*) = 0 from earnings where event_ref = 'CLAIM:' || (select v from isc where k = 'c3')), 'a rejected claim pays nothing');

\echo '   a suspended person in the chain, and a rule ended after the claim'
set role authenticated;
select test.login('isc_sup_tm');
insert into isc select 'c4', incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'Fourth add-on', 'occurredOn', current_date)) ->> 'id';
reset role;
update profiles set status = 'SUSPENDED' where id = test.id('isc_sup_tl');
update incentive_rules set ended_at = now() where id = (select v::uuid from isc where k = 'sup2');
set role authenticated;
select test.login('isc_sup_tm');
select test.must_fail($$select incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'sup2'), 'note', 'After the end', 'occurredOn', current_date))$$,
  'a new claim on an ended rule is refused', 'VALIDATION_ERROR|FORBIDDEN');
select test.login('isc_oh');
select test.check((select incentive_claim_decide((select v::uuid from isc where k = 'c4'), true, null) ->> 'status' = 'APPROVED'),
  'a claim made while the rule was in force can still be approved after it ends');
reset role;
select test.check((select count(*) = 0 from earnings where event_ref = 'CLAIM:' || (select v from isc where k = 'c4') and profile_id = test.id('isc_sup_tl'))
                  and (select count(*) = 3 from earnings where event_ref = 'CLAIM:' || (select v from isc where k = 'c4')),
  'the suspended lead is not credited; the member, the head and the CEO are');
update profiles set status = 'ACTIVE' where id = test.id('isc_sup_tl');

\echo '   a department without a CEO: the MD decides'
set role authenticated;
select test.login('sa');
insert into isc select 'r3', incentive_rule_create(jsonb_build_object('name', 'ISC Gamma reward', 'eventType', 'CUSTOM', 'departmentFunction', 'SUPPORT',
  'amount', 40, 'scopeType', 'OPERATIONS_HEAD', 'scopeValue', test.id('isc_oh')));
reset role;
-- isc3 has no CEO, so nobody in it can reach a rule through the cascade: the MD's own pass-down is not possible either; the claim path is
-- therefore tested on a person whose chain does reach a CEO. What matters here: isc3's people see nothing to claim, nobody can claim for them.
set role authenticated;
select test.login('isc3_tm');
select test.check((select jsonb_array_length(incentive_claimable_rules()) = 0), 'people in a department without a CEO have nothing to claim');

\echo '   the monthly cap'
select test.login('sa');
insert into isc select 'capped', incentive_rule_create(jsonb_build_object('name', 'ISC Capped', 'eventType', 'CUSTOM', 'departmentFunction', 'SUPPORT',
  'amount', 100, 'monthlyCap', 60, 'scopeType', 'OPERATIONS_HEAD', 'scopeValue', test.id('isc_oh')));
select test.login('isc_oh');
select incentive_allocation_set((select v::uuid from isc where k = 'capped'), test.id('isc_sup_dh'), 100);
select test.login('isc_sup_dh');
select incentive_allocation_set((select v::uuid from isc where k = 'capped'), test.id('isc_sup_tl'), 100);
select test.login('isc_sup_tl');
select incentive_allocation_set((select v::uuid from isc where k = 'capped'), test.id('isc_sup_tm'), 50);
select test.login('isc_sup_tm');
insert into isc select 'k1', incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'capped'), 'note', 'Capped one', 'occurredOn', current_date)) ->> 'id';
insert into isc select 'k2', incentive_claim_submit(jsonb_build_object('ruleId', (select v from isc where k = 'capped'), 'note', 'Capped two', 'occurredOn', current_date)) ->> 'id';
select test.login('isc_oh');
select incentive_claim_decide((select v::uuid from isc where k = 'k1'), true, null);
select incentive_claim_decide((select v::uuid from isc where k = 'k2'), true, null);
reset role;
select test.check((select sum(amount) = 60 from earnings where profile_id = test.id('isc_sup_tm') and event_ref in ('CLAIM:' || (select v from isc where k = 'k1'), 'CLAIM:' || (select v from isc where k = 'k2'))),
  'the member gets 50 then 10: the monthly cap of 60');
select test.check((select sum(amount) = 100 from earnings where profile_id = test.id('isc_sup_tl') and event_ref in ('CLAIM:' || (select v from isc where k = 'k1'), 'CLAIM:' || (select v from isc where k = 'k2'))),
  'the lead above still gets their full share (50 each)');

\echo '   revoking an approval (MD only)'
set role authenticated;
select test.login('isc_oh');
select test.must_fail($$select incentive_claim_revoke((select v::uuid from isc where k = 'c1'), 'Mistake')$$, 'only the MD revokes', 'FORBIDDEN');
select test.login('sa');
select test.check((select incentive_claim_revoke((select v::uuid from isc where k = 'c1'), 'Paid twice by mistake') ->> 'status' = 'REVOKED'), 'the MD revokes an approved claim');
reset role;
select test.check((select bool_and(status = 'REVERSED') and count(*) = 4 from earnings where event_ref = 'CLAIM:' || (select v from isc where k = 'c1')),
  'every share of it is reversed (the wallet shows the reversal)');
reset role;
select coalesce(sum(amount), 0) as isc_earned from earnings where profile_id = test.id('isc_sup_tm') and status = 'EARNED' \gset
-- the wallet is behind its PIN: a fresh PIN for the member (as the Wallet suite does)
delete from wallet_unlocks where profile_id = test.id('isc_sup_tm');
delete from wallet_pins where profile_id = test.id('isc_sup_tm');
set role authenticated;
-- a sign-in session (the access token's session_id), which the PIN unlocks
select set_config('request.jwt.claims', json_build_object('sub', test.id('isc_sup_tm'), 'role', 'authenticated', 'session_id', 'isc-session')::text, false);
select wallet_pin_set('4829', '4829');
select wallet_pin_unlock('4829');
select test.check((select (wallet_summary() ->> 'balance')::numeric = :isc_earned), 'the member''s wallet balance is what they were credited (the revoked claim excluded)');
select test.check((select count(*) >= 1 from jsonb_array_elements(wallet_transactions(null, null, null, 50, 0) -> 'items') t where t ->> 'description' like 'ISC Upsell closed%'),
  'the wallet lists the claim''s credit under the rule''s name');
reset role;

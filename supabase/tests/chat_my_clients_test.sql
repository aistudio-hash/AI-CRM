-- =============================================================================
-- The staff list of client chats without per-customer function calls (migration 20270413000100, DB-11): public.chat_my_clients answers
-- exactly as before; so does public.chat_review_list (the previous body is kept as test.old_chat_review_list), for every Department Head
-- per department and the Super Admin, several pages and searches. The previous body (20261230000500) is kept below as test.old_chat_my_clients; it calls private.support_member_of,
-- support_lead_of, meta_done and client_group_member customer by customer, so the comparison also fails if those rules later change in a
-- way the new function does not follow.
-- Both are called, with no search, with a search and with a search that finds nothing, for every person of the departments with
-- onboarding or active customers (one Department Head per department), the Super Admin and a sample of other departments, on the data
-- the suites left plus onboarding records, client chats and support groups this test adds (all rolled back). The list's order is fully
-- defined only up to equal names and times; the comparison is exact, and the data has no such ties within one person's list.
-- Runs at the end of the suite on purpose.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Chat: the staff list of client chats and the review list answer exactly as before'
reset role;
select set_config('request.jwt.claims', '', false);
-- safe to run twice
\i supabase/migrations/20270413000100_chat_my_clients_set_based.sql
\i supabase/migrations/20270413000100_chat_my_clients_set_based.sql

-- the previous body (20261230000500_client_support_groups.sql), unchanged
create or replace function test.old_chat_my_clients(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
begin
  if me is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(row order by sort_at desc nulls last, name) from (
      select t.name, t.sort_at, jsonb_build_object(
        'customerId', t.id, 'name', t.name, 'business', t.business, 'code', t.code, 'channel', t.channel,
        'conversationId', t.conv_id, 'lastMessageAt', t.sort_at, 'lastMessagePreview', t.preview,
        'unread', case when t.conv_id is null then 0 else private.chat_unread(t.conv_id, me, 0) end,
        'hasLogin', t.has_login, 'role', t.role, 'groupName', t.group_name) as row
      from (
        select c.id, c.name, coalesce(nullif(btrim(c.company), ''), c.name) as business, c.customer_code as code, 'RM'::text as channel,
               cv.id as conv_id, cv.last_message_at as sort_at, cv.last_message_preview as preview,
               exists (select 1 from public.customer_client_accounts ca where ca.customer_id = c.id) as has_login,
               case when me = private.support_member_of(c.id) then 'Relationship Manager' else 'Team Lead' end as role, cv.group_name
          from public.customers c
          left join public.chat_conversations cv on cv.kind = 'CLIENT' and cv.customer_id = c.id and cv.channel = 'RM'
         where c.department_id = private.my_department_id()
           and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
           and (me = private.support_member_of(c.id) or me = private.support_lead_of(c.id))
           and private.meta_done(c.id)
           and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
        union all
        select c.id, c.name, coalesce(nullif(btrim(c.company), ''), c.name), c.customer_code, 'META',
               cv.id, cv.last_message_at, cv.last_message_preview,
               exists (select 1 from public.customer_client_accounts ca where ca.customer_id = c.id),
               'Meta Verifier', null::text
          from public.customers c
          join public.customer_onboarding o on o.customer_id = c.id and o.meta_verifier_id = me
          left join public.chat_conversations cv on cv.kind = 'CLIENT' and cv.customer_id = c.id and cv.channel = 'META'
         where (c.department_id = private.my_department_id() or private.verifier_covers(me, c.department_id))
           and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
           and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
        union all
        -- a client support group this person was added to (not assigned to the customer)
        select c.id, c.name, coalesce(nullif(btrim(c.company), ''), c.name), c.customer_code, 'RM',
               cv.id, cv.last_message_at, cv.last_message_preview,
               exists (select 1 from public.customer_client_accounts ca where ca.customer_id = c.id),
               'Support group', cv.group_name
          from public.chat_conversations cv
          join public.customers c on c.id = cv.customer_id
         where cv.kind = 'CLIENT' and cv.channel = 'RM' and private.client_group_member(cv.id, me)
           and me is distinct from private.support_member_of(c.id) and me is distinct from private.support_lead_of(c.id)
           and private.meta_done(c.id)
           and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
        order by sort_at desc nulls last, name limit 200) t) x), '[]'::jsonb);
end $$;
grant execute on function test.old_chat_my_clients(text) to authenticated;

-- the previous review list (20261108000100_chat.sql), unchanged
create or replace function test.old_chat_review_list(p_search text default null, p_limit integer default 30, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_total integer;
  v_items jsonb;
begin
  if me is null or private.my_role() not in ('DEPARTMENT_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only a Department Head can review client conversations.' using errcode = '42501';
  end if;
  with scope as (
    select cv.id, cv.last_message_at from public.chat_conversations cv join public.customers c on c.id = cv.customer_id
     where cv.kind = 'CLIENT' and cv.last_seq > 0 and private.chat_can_review(c.id)
       and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')),
  pg as (
    select s.last_message_at, s.id from scope s order by s.last_message_at desc nulls last
     limit least(greatest(coalesce(p_limit, 30), 1), 100) offset greatest(coalesce(p_offset, 0), 0))
  select (select count(*) from scope),
         coalesce((select jsonb_agg(private.chat_conversation_json(cv, false) order by pg.last_message_at desc nulls last)
                     from pg join public.chat_conversations cv on cv.id = pg.id), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
grant execute on function test.old_chat_review_list(text, integer, integer) to authenticated;

begin;
-- ---- more client chats (rolled back at the end). Triggers off: this only shapes data, the functions under test only read it.
set local session_replication_role = replica;
-- onboarding records for 40 customers that have none, naming people of the customer's department (any role, active or not): the
-- Support member on two in three, a lead on one in two, a Meta verifier on one in two; some completed, some confirmed by Accounts
insert into public.customer_onboarding (customer_id, team_member_id, team_lead_id, meta_verifier_id, onboarding_completed_at, accounts_confirmed_at,
                                        meta_status, meta_completed_at)
select x.id,
       case when x.n % 3 <> 0 then (select p.id from public.profiles p where p.department_id = x.department_id and p.role in ('TEAM_MEMBER', 'TEAM_HEAD')
                                     order by md5(p.id::text || x.id::text || 'm') limit 1) end,
       case when x.n % 2 = 0 then (select p.id from public.profiles p where p.department_id = x.department_id and p.role in ('TEAM_HEAD', 'TEAM_MEMBER')
                                    order by md5(p.id::text || x.id::text || 'l') limit 1) end,
       case when x.n % 2 = 1 then (select p.id from public.profiles p where p.department_id = x.department_id
                                    order by md5(p.id::text || x.id::text || 'v') limit 1) end,
       case when x.n % 5 = 0 then now() end,
       case when x.n % 3 <> 1 then now() end,
       case when x.n % 4 = 0 then 'COMPLETED' else 'PENDING' end,
       case when x.n % 4 = 0 then now() end
  from (select c.id, c.department_id, row_number() over (order by md5(c.id::text)) n from public.customers c
         where c.department_id is not null and not exists (select 1 from public.customer_onboarding o where o.customer_id = c.id)
         order by md5(c.id::text) limit 40) x;
-- a Relationship Manager chat for every customer with an onboarding record, for 20 others and for the customers of departments where
-- Sales and Support are one team; a Meta chat where a verifier is named; one in ten has no message yet. (Kept to about a hundred chats:
-- the old body costs about 3 ms per chat for each person.)
insert into public.chat_conversations (kind, customer_id, channel, last_seq, last_message_at, last_message_preview)
select 'CLIENT', x.id, ch, case when abs(hashtext(x.id::text || ch)) % 10 = 0 then 0 else 4 end,
       now() - (abs(hashtext(x.id::text || ch)) % 1000000) * interval '1 second', 'cmc test'
  from (select o.customer_id id, o.meta_verifier_id from public.customer_onboarding o
        union
        (select c.id, null from public.customers c where c.department_id is not null order by md5(c.id::text || 'chat') limit 20)
        union
        select c.id, null from public.customers c join public.departments d on d.id = c.department_id and d.unified_sales_support) x
  cross join lateral (select 'RM' ch union all select 'META' where x.meta_verifier_id is not null) chs
on conflict (customer_id, channel) where kind = 'CLIENT' do nothing;
-- four messages each: client, staff, client (deleted in one chat in three), staff
insert into public.chat_messages (conversation_id, seq, sender_id, sender_kind, sender_name, body, deleted_at)
select c.id, s, case when s % 2 = 0 then (select p.id from public.profiles p order by md5(p.id::text || c.id::text) limit 1) end,
       case when s % 2 = 1 then 'CLIENT' else 'STAFF' end, 'Test', 'cmc test ' || s,
       case when s = 3 and abs(hashtext(c.id::text)) % 3 = 0 then now() end
  from public.chat_conversations c cross join generate_series(1, 4) s
 where c.last_message_preview = 'cmc test' and c.last_seq = 4;
-- read up to message 2 by a third of the people of the customer's department
insert into public.chat_read_state (conversation_id, user_id, last_read_seq)
select c.id, p.id, 2 from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
  join public.profiles p on p.department_id = cu.department_id
 where c.last_message_preview = 'cmc test' and abs(hashtext(c.id::text || p.id::text)) % 3 = 0
on conflict do nothing;
-- client support groups on one Relationship Manager chat in four: two people of the department (eligible or not), one of them gone
insert into public.chat_members (conversation_id, profile_id, role, left_at)
select c.id, p.id, 'MEMBER', case when p.r = 2 and abs(hashtext(c.id::text)) % 2 = 0 then now() end
  from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
  cross join lateral (select q.id, row_number() over (order by md5(q.id::text || c.id::text)) r from public.profiles q
                       where q.department_id = cu.department_id order by md5(q.id::text || c.id::text) limit 2) p
 where c.last_message_preview = 'cmc test' and c.channel = 'RM' and abs(hashtext(c.id::text || 'g')) % 4 = 0
on conflict do nothing;
-- support groups that include the customer's own Support member or lead (they see the chat as theirs, not as a group)
insert into public.chat_members (conversation_id, profile_id, role)
select c.id, x.who, 'MEMBER'
  from public.chat_conversations c join public.customer_onboarding o on o.customer_id = c.customer_id
  cross join lateral (values (o.team_member_id), (o.team_lead_id)) x(who)
 where c.last_message_preview = 'cmc test' and c.channel = 'RM' and x.who is not null and abs(hashtext(c.id::text || 'own')) % 3 = 0
on conflict do nothing;
set local session_replication_role = origin;

select test.check((select count(*) from public.chat_members m join public.chat_conversations c on c.id = m.conversation_id
                    where c.kind = 'CLIENT' and m.left_at is null) >= 10, 'fixtures: client support groups');

create temp table cmc_seen (who uuid, q text, got jsonb, want jsonb) on commit drop;
create or replace function test.cmc_people() returns setof uuid language sql stable as $$
  with depts as (select distinct department_id from public.customers where lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and department_id is not null),
  people as (select p.*, row_number() over (partition by p.role, p.department_id order by p.id) r from public.profiles p where p.status = 'ACTIVE')
  select id from people p
   where (p.department_id in (select department_id from depts) and (p.role <> 'DEPARTMENT_HEAD' or p.r = 1))
      or p.role = 'SUPER_ADMIN'
      or (p.r = 1 and p.department_id not in (select department_id from depts) and abs(hashtext(p.id::text)) % 8 = 0)
      -- every Meta verifier named anywhere (their list reaches other departments)
      or p.id in (select meta_verifier_id from public.customer_onboarding) $$;
do $$
declare
  who uuid;
  q text;
  got jsonb;
  want jsonb;
begin
  for who in select test.cmc_people() loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    foreach q in array array[null, 'a', 'zz-nothing-matches'] loop
      set local role authenticated;
      got := public.chat_my_clients(q);
      want := test.old_chat_my_clients(q);
      reset role;
      insert into cmc_seen values (who, q, got, want);
    end loop;
  end loop;
  perform set_config('request.jwt.claims', '', true);
end $$;
create or replace function test.cmc_differ() returns text language sql stable as $$
  select coalesce(string_agg(format('%s (search %s) got %s want %s', who, coalesce(q, 'none'), left(got::text, 300), left(want::text, 300)), '; '), '')
    from (select * from cmc_seen where got is distinct from want limit 2) d $$;
select test.check(test.cmc_differ() = '', format('the same list for all %s people, three searches each %s',
  (select count(distinct who) from cmc_seen), test.cmc_differ()));
select test.check((select count(*) from cmc_seen where q is null and want @> '[{"role": "Relationship Manager"}]') >= 3, 'Relationship Managers with their customers');
select test.check((select count(*) from cmc_seen where q is null and want @> '[{"role": "Team Lead"}]') >= 2, 'Team Leads with their members'' customers');
select test.check((select count(*) from cmc_seen where q is null and want @> '[{"role": "Meta Verifier"}]') >= 2, 'Meta verifiers with their customers');
select test.check((select count(*) from cmc_seen where q is null and want @> '[{"role": "Support group"}]') >= 1, 'support group members');
select test.check((select count(*) from cmc_seen where q is null and jsonb_array_length(want) = 0) >= 1, 'people with nobody to chat with');
select test.check((select count(*) from cmc_seen where q = 'a' and jsonb_array_length(want) > 0
                     and jsonb_array_length(want) < (select jsonb_array_length(n.want) from cmc_seen n where n.who = cmc_seen.who and n.q is null)) >= 1,
  'a search narrows the list');
select test.check((select count(*) from cmc_seen where want @> '[{"unread": 1}]' or want @> '[{"unread": 2}]') >= 1, 'unread counts in the list');

\echo '   the review list of Department Heads and the Super Admin'
-- (the chats added above have distinct last message times: the old body left the order of equal times undefined, the new one orders
-- them by id)
create temp table crl_seen (who uuid, args text, got jsonb, want jsonb) on commit drop;
do $$
declare
  who uuid;
  a record;
  got jsonb;
  want jsonb;
begin
  for who in select id from (select p.id, row_number() over (partition by p.department_id order by p.id) r from public.profiles p
                               where p.status = 'ACTIVE' and p.role = 'DEPARTMENT_HEAD') x where r = 1
             union all select id from public.profiles where role = 'SUPER_ADMIN' and status = 'ACTIVE' loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    for a in select * from (values (null::text, 30, 0), (null, 5, 5), (null, 500, 0), ('a', 30, 0), ('zz-nothing-matches', 30, 0)) v(q, l, o) loop
      set local role authenticated;
      got := public.chat_review_list(a.q, a.l, a.o);
      want := test.old_chat_review_list(a.q, a.l, a.o);
      reset role;
      insert into crl_seen values (who, format('%s/%s/%s', a.q, a.l, a.o), got, want);
    end loop;
  end loop;
  perform set_config('request.jwt.claims', '', true);
end $$;
select test.check((select count(*) from crl_seen where got is distinct from want) = 0,
  format('the same review list for %s heads, five pages and searches each%s', (select count(distinct who) from crl_seen),
         coalesce((select format(': %s (%s) got %s want %s', who, args, left(got::text, 200), left(want::text, 200)) from crl_seen where got is distinct from want limit 1), '')));
select test.check((select count(*) from crl_seen where (want ->> 'total')::int > 0) >= 3, 'heads with chats to review');
select test.check((select count(distinct want ->> 'total') from crl_seen where args = '/30/0') >= 3, 'different heads, different totals');
rollback;

\echo '   who may call it'
-- a client login and a person who is no longer active are refused by both
do $$
declare
  who uuid;
  n integer := 0;
begin
  for who in (select auth_user_id from public.customer_client_accounts where auth_user_id is not null limit 2)
             union all (select id from public.profiles where status <> 'ACTIVE' limit 2) loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin
      perform public.chat_my_clients(null);
      raise exception 'TEST FAILED: % was not refused', who;
    exception when insufficient_privilege then n := n + 1;
    end;
    begin
      perform test.old_chat_my_clients(null);
      raise exception 'TEST FAILED: the old body did not refuse %', who;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.chat_review_list(null, 30, 0);
      raise exception 'TEST FAILED: % could open the review list', who;
    exception when insufficient_privilege then n := n + 1;
    end;
    reset role;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform test.check(n >= 4, format('client logins and inactive people are refused, as before (%s)', n));
end $$;
set role authenticated;
select test.login('tm_a');
select test.must_fail($q$select public.chat_review_list(null, 30, 0)$q$, 'a Team Member cannot open the review list', 'Only a Department Head');
select test.must_fail($q$select test.old_chat_review_list(null, 30, 0)$q$, 'nor could they before', 'Only a Department Head');
reset role;
select set_config('request.jwt.claims', '', false);
select test.check(not has_function_privilege('anon', 'public.chat_my_clients(text)', 'execute')
                  and has_function_privilege('authenticated', 'public.chat_my_clients(text)', 'execute')
                  and not has_function_privilege('anon', 'public.chat_review_list(text, integer, integer)', 'execute')
                  and has_function_privilege('authenticated', 'public.chat_review_list(text, integer, integer)', 'execute'),
  'executable by signed-in users only');
select test.check((select count(*) from public.chat_conversations where last_message_preview = 'cmc test') = 0, 'the test chats were rolled back');
\echo '=== CHAT MY CLIENTS TESTS PASSED ==='

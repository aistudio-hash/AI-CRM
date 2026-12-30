-- =============================================================================
-- The chat badge without an access check per client chat (migration 20270412000100, DB-09): public.chat_unread_summary answers exactly as
-- before. The previous body (20261209000200) is kept below as test.old_chat_unread_summary; it asks private.chat_access chat by chat, so
-- the comparison also fails if those access rules later change in a way the new function does not follow.
-- Both are called for the people and client logins the suites have created (below: who, and why not all), on the chats the suites left plus client chats this
-- test adds for about a hundred customers (onboarding records naming members, leads and verifiers, active or not, of the customer's
-- department; Meta verification chats; client support groups; read and deleted messages), with the shared Support desk on and off.
-- Runs at the end of the suite on purpose. Everything it adds is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Chat badge: the set-based unread summary answers exactly as before'
reset role;
select set_config('request.jwt.claims', '', false);
-- safe to run twice
\i supabase/migrations/20270412000100_chat_unread_summary_set_based.sql
\i supabase/migrations/20270412000100_chat_unread_summary_set_based.sql

-- the previous body (20261209000200_client_stage_chat.sql), unchanged
create or replace function test.old_chat_unread_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_client uuid := private.my_client_customer();
  v_internal integer := 0;
  v_clients integer := 0;
  v_review integer := 0;
begin
  if v_client is not null then
    select coalesce(sum(private.chat_unread(c.id, me, 0)), 0) into v_clients
      from public.chat_conversations c where c.kind = 'CLIENT' and c.customer_id = v_client and private.chat_access(c.id) = 'CLIENT';
    return jsonb_build_object('total', v_clients, 'internal', 0, 'clients', v_clients, 'review', 0);
  end if;
  if private.my_id() is null then
    return jsonb_build_object('total', 0, 'internal', 0, 'clients', 0, 'review', 0);
  end if;
  select coalesce(sum(private.chat_unread(m.conversation_id, me, m.visible_from_seq)), 0) into v_internal
    from public.chat_members m where m.profile_id = me and m.left_at is null;
  select coalesce(sum(private.chat_unread(c.id, me, 0)), 0) into v_clients
    from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
   where c.kind = 'CLIENT' and c.last_seq > 0 and cu.department_id = private.my_department_id()
     and private.chat_access(c.id) = 'STAFF';
  if private.my_role() in ('DEPARTMENT_HEAD', 'SUPER_ADMIN') then
    select coalesce(sum(private.chat_unread(c.id, me, 0)), 0) into v_review
      from public.chat_conversations c where c.kind = 'CLIENT' and c.last_seq > 0 and private.chat_access(c.id) = 'REVIEWER';
  end if;
  return jsonb_build_object('total', v_internal + v_clients, 'internal', v_internal, 'clients', v_clients, 'review', v_review);
end $$;
grant execute on function test.old_chat_unread_summary() to authenticated;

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
select 'CLIENT', x.id, ch, case when abs(hashtext(x.id::text || ch)) % 10 = 0 then 0 else 4 end, now(), 'cus test'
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
       case when s % 2 = 1 then 'CLIENT' else 'STAFF' end, 'Test', 'cus test ' || s,
       case when s = 3 and abs(hashtext(c.id::text)) % 3 = 0 then now() end
  from public.chat_conversations c cross join generate_series(1, 4) s
 where c.last_message_preview = 'cus test' and c.last_seq = 4;
-- read up to message 2 by a third of the people of the customer's department
insert into public.chat_read_state (conversation_id, user_id, last_read_seq)
select c.id, p.id, 2 from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
  join public.profiles p on p.department_id = cu.department_id
 where c.last_message_preview = 'cus test' and abs(hashtext(c.id::text || p.id::text)) % 3 = 0
on conflict do nothing;
-- client support groups on one Relationship Manager chat in four: two people of the department (eligible or not), one of them gone
insert into public.chat_members (conversation_id, profile_id, role, left_at)
select c.id, p.id, 'MEMBER', case when p.r = 2 and abs(hashtext(c.id::text)) % 2 = 0 then now() end
  from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
  cross join lateral (select q.id, row_number() over (order by md5(q.id::text || c.id::text)) r from public.profiles q
                       where q.department_id = cu.department_id order by md5(q.id::text || c.id::text) limit 2) p
 where c.last_message_preview = 'cus test' and c.channel = 'RM' and abs(hashtext(c.id::text || 'g')) % 4 = 0
on conflict do nothing;
set local session_replication_role = origin;
analyze;   -- the rows above are new: without statistics the previous body takes minutes longer
-- the previous body asks this for one chat after another. Saying that it is expensive makes the planner look at the department first, always (a near tie
-- otherwise: 1 or 4 minutes for this file). It changes the order of the filters, not an answer; rolled back below.
alter function private.chat_access(uuid) cost 10000;

select test.check((select count(*) from public.chat_conversations where kind = 'CLIENT' and last_seq > 0) >= 60,
  'fixtures: client chats with messages');

-- ---- both answers, person by person. Everybody whose answer can hold client chats: every person of a department with a client chat
-- (one Department Head per department: their answer depends only on the department, and each of them reads every chat), the Super Admin,
-- a sample of people without a client chat in their department, every client login, and people who are no longer active.
create temp table cus_seen (round text, who uuid, got jsonb, want jsonb) on commit drop;
create or replace function test.cus_people(p_staff_only boolean) returns setof uuid language sql stable as $$
  with chat_depts as (select distinct cu.department_id from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
                       where c.kind = 'CLIENT' and c.last_seq > 0),
  people as (select p.*, row_number() over (partition by p.role, p.department_id order by p.id) r from public.profiles p)
  select id from people p
   where case when p_staff_only then p.role in ('TEAM_MEMBER', 'TEAM_HEAD') and p.department_id in (select department_id from chat_depts)
              else (p.department_id in (select department_id from chat_depts) and (p.role <> 'DEPARTMENT_HEAD' or p.r = 1))
                   or p.role = 'SUPER_ADMIN' or (p.status <> 'ACTIVE' and p.r = 1)
                   or (p.r = 1 and p.department_id not in (select department_id from chat_depts) and abs(hashtext(p.id::text)) % 8 = 0) end
  union
  select auth_user_id from public.customer_client_accounts where auth_user_id is not null and not p_staff_only $$;
create or replace function test.cus_round(p_round text, p_staff_only boolean) returns void language plpgsql as $$
declare
  who uuid;
  got jsonb;
  want jsonb;
begin
  for who in select test.cus_people(p_staff_only) loop
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
    set local role authenticated;
    got := public.chat_unread_summary();
    want := test.old_chat_unread_summary();
    reset role;
    insert into cus_seen values (p_round, who, got, want);
  end loop;
  perform set_config('request.jwt.claims', '', true);
end $$;
create or replace function test.cus_differ(p_round text) returns text language sql stable as $$
  select coalesce(string_agg(format('%s got %s want %s', who, got, want), '; '), '') from (select * from cus_seen where round = p_round and got <> want limit 3) d $$;

\echo '   the shared Support desk on'
update public.access_settings set support_desk_department_wide = true;
select test.cus_round('desk on', false);
select test.check(test.cus_differ('desk on') = '', format('the same answer for all %s people and client logins %s',
  (select count(*) from cus_seen where round = 'desk on'), test.cus_differ('desk on')));
select test.check((select count(*) from cus_seen where round = 'desk on' and (want ->> 'clients')::int > 0
                     and who in (select id from public.profiles)) >= 5, 'employees with unread client chats');
select test.check((select count(*) from cus_seen where round = 'desk on' and (want ->> 'review')::int > 0) >= 2, 'heads with chats to review');
select test.check((select count(*) from cus_seen where round = 'desk on' and (want ->> 'internal')::int > 0) >= 2, 'people with unread internal chats');
select test.check((select count(*) from cus_seen where round = 'desk on' and (want ->> 'clients')::int > 0
                     and who in (select auth_user_id from public.customer_client_accounts)) >= 1, 'a client login with unread messages');
select test.check((select count(distinct want ->> 'clients') from cus_seen where round = 'desk on') >= 4, 'different people, different numbers');

\echo '   the shared Support desk off: only the named member, lead, verifier and support group'
update public.access_settings set support_desk_department_wide = false;
select test.cus_round('desk off', true);
select test.check(test.cus_differ('desk off') = '', format('the same answer for all %s Team Members and Team Heads %s',
  (select count(*) from cus_seen where round = 'desk off'), test.cus_differ('desk off')));
select test.check((select count(*) from cus_seen where round = 'desk off' and (want ->> 'clients')::int > 0
                     and who in (select id from public.profiles)) >= 5, 'employees still reach the chats they are named on');
select test.check((select count(*) from cus_seen n join cus_seen f on f.who = n.who and f.round = 'desk off'
                    where n.round = 'desk on' and (n.want ->> 'clients')::int > (f.want ->> 'clients')::int) >= 1,
  'the shared desk made a difference somewhere (the two rounds test different things)');
rollback;

\echo '   who may call it'
select test.check(not has_function_privilege('anon', 'public.chat_unread_summary()', 'execute')
                  and has_function_privilege('authenticated', 'public.chat_unread_summary()', 'execute'),
  'executable by signed-in users only');
set role authenticated;
select set_config('request.jwt.claims', '', false);
select test.check(public.chat_unread_summary() = '{"total": 0, "review": 0, "clients": 0, "internal": 0}'::jsonb, 'no signed-in person: zeros');
reset role;
select test.check((select count(*) from public.chat_conversations where last_message_preview = 'cus test') = 0, 'the test chats were rolled back');
\echo '=== CHAT UNREAD SUMMARY TESTS PASSED ==='

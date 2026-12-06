-- Load test data for the chat badge (public.chat_unread_summary, DB-09): a Relationship Manager chat for 12,000 customers and a Meta
-- verification chat for 1,500 of them, 20 messages each (270,000 messages), read up to some point by the staff who handle them, and 300
-- internal chats (direct and group) with 30 messages each among the test people. Run AFTER supabase/tests/rls_test.sql and
-- scripts/perf/seed-customers.sql. For a scratch database only. See docs/architecture/PERFORMANCE_BASELINE.md.
-- Usage: psql -d <scratch db> -f scripts/perf/seed-chat.sql   (run once; it removes its own earlier rows first)
set session_replication_role = replica;
delete from public.chat_messages where body like 'Load chat %';
delete from public.chat_members where conversation_id in (select id from public.chat_conversations where last_message_preview = 'Load chat');
delete from public.chat_read_state where conversation_id in (select id from public.chat_conversations where last_message_preview = 'Load chat');
delete from public.chat_conversations where last_message_preview = 'Load chat';

-- client chats: customers and onboarding customers of both departments, newest first (those are the ones that chat)
with picked as (
  select c.id, row_number() over (order by c.created_at desc, c.id) n
    from public.customers c where c.lifecycle_stage in ('CUSTOMER', 'ONBOARDING')
   order by c.created_at desc, c.id limit 12000)
insert into public.chat_conversations (kind, customer_id, channel, last_seq, last_message_at, last_message_preview, last_sender_name)
select 'CLIENT', id, 'RM', 20, now() - (n || ' minutes')::interval, 'Load chat', 'Load' from picked
union all
select 'CLIENT', id, 'META', 20, now() - (n || ' minutes')::interval, 'Load chat', 'Load' from picked where n <= 1500;

-- internal chats: 150 direct chats between two people and 150 groups of five
with people as (select id, row_number() over (order by id) n, count(*) over () k from public.profiles where status = 'ACTIVE'),
pairs as (
  select a.id a, b.id b, row_number() over (order by a.n, b.n) g from people a join people b on b.n > a.n),
direct as (
  insert into public.chat_conversations (kind, direct_key, last_seq, last_message_at, last_message_preview, last_sender_name)
  select 'DIRECT', least(a, b)::text || ':' || greatest(a, b)::text, 30, now() - (g || ' hours')::interval, 'Load chat', 'Load'
    from pairs where g <= 150 returning id, direct_key)
insert into public.chat_members (conversation_id, profile_id, role)
select d.id, split_part(d.direct_key, ':', s)::uuid, 'MEMBER' from direct d, generate_series(1, 2) s;

with grp as (
  insert into public.chat_conversations (kind, title, last_seq, last_message_at, last_message_preview, last_sender_name)
  select 'GROUP', 'Load group ' || g, 30, now() - (g || ' hours')::interval, 'Load chat', 'Load' from generate_series(1, 150) g
  returning id, title),
people as (select id, row_number() over (order by id) - 1 n, count(*) over () k from public.profiles where status = 'ACTIVE')
insert into public.chat_members (conversation_id, profile_id, role)
select g.id, p.id, case when s = 0 then 'ADMIN' else 'MEMBER' end
  from grp g cross join generate_series(0, 4) s
  join people p on p.n = (split_part(g.title, ' ', 3)::int * 7 + s * 3) % p.k
on conflict do nothing;

-- messages: client chats alternate client and staff; internal chats come from their members
insert into public.chat_messages (conversation_id, seq, sender_kind, sender_name, body, created_at)
select c.id, s, case when s % 2 = 1 then 'CLIENT' else 'STAFF' end, 'Load', 'Load chat message ' || s,
       c.last_message_at - ((c.last_seq - s) || ' minutes')::interval
  from public.chat_conversations c, generate_series(1, 20) s
 where c.kind = 'CLIENT' and c.last_message_preview = 'Load chat';
insert into public.chat_messages (conversation_id, seq, sender_id, sender_kind, sender_name, body, created_at)
select c.id, s, (select m.profile_id from public.chat_members m where m.conversation_id = c.id order by m.profile_id offset (s % 2) limit 1),
       'STAFF', 'Load', 'Load chat message ' || s, c.last_message_at - ((c.last_seq - s) || ' minutes')::interval
  from public.chat_conversations c, generate_series(1, 30) s
 where c.kind <> 'CLIENT' and c.last_message_preview = 'Load chat';

-- read state: every active person has read two thirds of the client chats of their department up to message 10..19, and every member
-- has read their internal chats up to message 20..29 (the rest is unread, as on a working day)
insert into public.chat_read_state (conversation_id, user_id, last_read_seq, last_delivered_seq)
select c.id, p.id, 10 + abs(hashtext(c.id::text || p.id::text)) % 10, 20
  from public.chat_conversations c join public.customers cu on cu.id = c.customer_id
  join public.profiles p on p.department_id = cu.department_id and p.status = 'ACTIVE'
 where c.kind = 'CLIENT' and c.last_message_preview = 'Load chat' and abs(hashtext(c.id::text || p.id::text)) % 3 <> 0
on conflict do nothing;
insert into public.chat_read_state (conversation_id, user_id, last_read_seq, last_delivered_seq)
select m.conversation_id, m.profile_id, 20 + abs(hashtext(m.conversation_id::text || m.profile_id::text)) % 10, 30
  from public.chat_members m join public.chat_conversations c on c.id = m.conversation_id and c.last_message_preview = 'Load chat'
on conflict do nothing;
set session_replication_role = origin;
analyze public.chat_conversations;
analyze public.chat_messages;
analyze public.chat_members;
analyze public.chat_read_state;
select kind, channel, count(*) from public.chat_conversations where last_message_preview = 'Load chat' group by 1, 2 order by 1, 2;
select count(*) as messages from public.chat_messages where body like 'Load chat %';

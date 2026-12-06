-- =============================================================================
-- Architecture optimisation, part 2 (migration 20270407000200): the faster Crocodial calls list gives the SAME answer as the function it replaces.
-- The previous body (from 20270402000100) is kept below as test.old_croc_calls_search, with only the new last tie-break (connection) added, and
-- compared with public.croc_calls_search for several people, every sort and many filter combinations: the whole JSON must be identical
-- (total, period, the rows, their order, the lead and tag shown or hidden). Also: a person still sees only the calls they may see, and the
-- fast path does not read the leads of calls it does not show. Uses its own connections (removed at the end). Synthetic data only.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Crocodial: the faster calls list answers exactly as before'
reset role;
\i supabase/migrations/20270407000200_croc_calls_search_fast_path.sql
\i supabase/migrations/20270407000200_croc_calls_search_fast_path.sql

create or replace function test.old_croc_calls_search(p_filter jsonb default '{}'::jsonb, p_sort text default 'newest', p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_from timestamptz := coalesce((f ->> 'from')::date, (now() at time zone 'Asia/Kolkata')::date - 29)::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (coalesce((f ->> 'to')::date, (now() at time zone 'Asia/Kolkata')::date) + 1)::timestamp at time zone 'Asia/Kolkata';
  v_people uuid[] := case when jsonb_typeof(f -> 'personIds') = 'array' then array(select jsonb_array_elements_text(f -> 'personIds')::uuid) end;
  v_tags uuid[] := case when jsonb_typeof(f -> 'tagIds') = 'array' then array(select jsonb_array_elements_text(f -> 'tagIds')::uuid) end;
  v_stages text[] := case when jsonb_typeof(f -> 'stages') = 'array' then array(select jsonb_array_elements_text(f -> 'stages')) end;
  v_statuses text[] := case when jsonb_typeof(f -> 'crocStatuses') = 'array' then array(select lower(jsonb_array_elements_text(f -> 'crocStatuses'))) end;
  v_conn uuid := nullif(f ->> 'connectionId', '')::uuid;
  v_branch bigint := nullif(f ->> 'branchId', '')::bigint;
  v_division text := nullif(f ->> 'division', '');
  v_types text[] := case when jsonb_typeof(f -> 'callTypes') = 'array' then array(select jsonb_array_elements_text(f -> 'callTypes')) end;
  v_total integer;
  v_items jsonb;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN: Sign in.' using errcode = '42501'; end if;
  if v_to - v_from > interval '370 days' or v_to <= v_from then raise exception 'VALIDATION_ERROR: Choose a period of up to a year.' using errcode = '22023'; end if;
  if p_sort not in ('newest', 'oldest', 'longest', 'shortest', 'person', 'tagOrder', 'tagName') then
    raise exception 'VALIDATION_ERROR: Unknown sort.' using errcode = '22023';
  end if;
  with people as (
    -- every mapping (current or ended) of a person the caller may see: the same rule as every Crocodial screen
    select m.profile_id, m.connection_id, m.external_employee_id, m.effective_from, m.ended_at, p.full_name, m.department_id, m.branch_external_id, m.division
      from public.crocodial_employee_mappings m join public.profiles p on p.id = m.profile_id
     where m.status in ('APPROVED', 'REVOKED') and m.effective_from is not null
       and (v_people is null or m.profile_id = any (v_people))
       and (f ->> 'departmentId' is null or m.department_id::text = f ->> 'departmentId')
       and (v_conn is null or m.connection_id = v_conn)
       and (v_branch is null or m.branch_external_id = v_branch)
       and (v_division is null or m.division = v_division)
       and private.croc_can_view(m.profile_id, m.department_id, m.division)),
  calls as (
    select x.connection_id, x.external_id, x.call_at, x.call_type, x.connected, x.duration_seconds, x.contact_name, x.phone_number, x.lead_ext,
           pe.profile_id, pe.full_name,
           lk.customer_id, coalesce(lk.external_status, el.status) as croc_status,
           cu.lead_tag_id, t.label as tag_label, t.colour as tag_colour, t.stage as tag_stage, t.retired_at is not null as tag_retired, t.sort_order as tag_sort,
           cu.name as customer_name
      from people pe
      join public.crocodial_ext_calls x on x.connection_id = pe.connection_id and x.called_by_ext = pe.external_employee_id
       and x.missing_since is null and x.call_at >= greatest(pe.effective_from, v_from) and x.call_at < least(coalesce(pe.ended_at, 'infinity'::timestamptz), v_to)
      left join public.crocodial_ext_leads el on el.connection_id = x.connection_id and el.external_id = x.lead_ext
      -- a verified link only (connection + Crocodial lead id); a call without one is "unlinked", never guessed from a name or number
      left join public.crocodial_crm_lead_links lk on lk.connection_id = x.connection_id and lk.external_lead_id = x.lead_ext and lk.customer_id is not null
      left join public.customers cu on cu.id = lk.customer_id
      left join public.lead_tags t on t.id = cu.lead_tag_id),
  matched as (
    select * from calls c
     where (v_tags is null or c.lead_tag_id = any (v_tags))
       and (v_stages is null or c.tag_stage = any (v_stages))
       and (v_statuses is null or c.croc_status = any (v_statuses))
       and (f ->> 'linked' is null or (f ->> 'linked' = 'LINKED') = (c.customer_id is not null))
       and (v_types is null or c.call_type = any (v_types))
       and (f ->> 'connected' is null or (f ->> 'connected' = 'YES' and c.connected) or (f ->> 'connected' = 'NO' and c.connected = false)
            or (f ->> 'connected' = 'UNKNOWN' and c.connected is null))
       and (f ->> 'minSeconds' is null or coalesce(c.duration_seconds, 0) >= (f ->> 'minSeconds')::int)
       and (f ->> 'maxSeconds' is null or coalesce(c.duration_seconds, 0) <= (f ->> 'maxSeconds')::int))
  select (select count(*) from matched),
         coalesce((select jsonb_agg(jsonb_build_object(
             'id', m.connection_id || ':' || m.external_id, 'callAt', m.call_at, 'callType', m.call_type, 'connected', m.connected, 'durationSeconds', m.duration_seconds,
             'contactName', m.contact_name, 'phone', private.croc_mask(m.phone_number),
             'person', jsonb_build_object('id', m.profile_id, 'name', m.full_name),
             'linked', m.customer_id is not null,
             -- the lead's name and id only for a lead the caller may open
             'lead', case when m.customer_id is not null and private.can_access_customer(m.customer_id) then jsonb_build_object('id', m.customer_id, 'name', m.customer_name) end,
             'leadTag', case when m.lead_tag_id is not null then jsonb_build_object('id', m.lead_tag_id, 'label', m.tag_label, 'colour', m.tag_colour, 'stage', m.tag_stage, 'retired', m.tag_retired) end,
             'crocodialStatus', m.croc_status)
             order by
               case when p_sort = 'oldest' then m.call_at end asc,
               case when p_sort = 'longest' then coalesce(m.duration_seconds, 0) end desc,
               case when p_sort = 'shortest' then coalesce(m.duration_seconds, 0) end asc,
               case when p_sort = 'person' then lower(m.full_name) end asc,
               case when p_sort = 'tagOrder' then m.tag_sort end asc nulls last,
               case when p_sort in ('tagOrder', 'tagName') then lower(m.tag_label) end asc nulls last,
               m.call_at desc, m.external_id desc, m.connection_id)
           from (select * from matched mm
                  order by
                    case when p_sort = 'oldest' then mm.call_at end asc,
                    case when p_sort = 'longest' then coalesce(mm.duration_seconds, 0) end desc,
                    case when p_sort = 'shortest' then coalesce(mm.duration_seconds, 0) end asc,
                    case when p_sort = 'person' then lower(mm.full_name) end asc,
                    case when p_sort = 'tagOrder' then mm.tag_sort end asc nulls last,
                    case when p_sort in ('tagOrder', 'tagName') then lower(mm.tag_label) end asc nulls last,
                    mm.call_at desc, mm.external_id desc, mm.connection_id
                 offset greatest(coalesce(p_offset, 0), 0) limit least(greatest(coalesce(p_limit, 20), 1), 100)) m), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'from', (v_from at time zone 'Asia/Kolkata')::date, 'to', ((v_to at time zone 'Asia/Kolkata')::date - 1), 'items', v_items);
end $$;
grant execute on function test.old_croc_calls_search(jsonb, text, integer, integer) to authenticated;

-- two connections; six people mapped on the first (one of them only until 10 days ago, then again on the second), 900 calls over 60 days,
-- 120 Crocodial leads, 40 of them linked to CRM customers, three of those customers tagged
delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_FASTTEST%';
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('Fast A', 'CROCODIAL_TOKEN_FASTTEST_A', true, 'Asia/Kolkata') returning id as ca \gset
insert into crocodial_connections (name, credential_ref, enabled, timezone) values ('Fast B', 'CROCODIAL_TOKEN_FASTTEST_B', true, 'Asia/Kolkata') returning id as cb \gset
create temp table fast_people as
select p.id, p.department_id, row_number() over (order by p.id) as n from profiles p
 where p.id in (test.id('tm_a'), test.id('tm_b'), test.id('th_wab'), test.id('dh_wab'), test.id('tm_c'), test.id('sa')) and p.department_id is not null;
create temp table fast_tagged as select id, lead_tag_id from customers order by id limit 3;
grant select on fast_people, fast_tagged to authenticated;
set session_replication_role = replica;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from, ended_at)
select :'ca', 500 + n, 'Fast ' || n, id, department_id, 'SALES', case when n = 1 then 'REVOKED' else 'APPROVED' end, now() - interval '90 days', now() - interval '90 days',
       case when n = 1 then now() - interval '10 days' end from fast_people;
insert into crocodial_employee_mappings (connection_id, external_employee_id, external_name, profile_id, department_id, division, status, approved_at, effective_from)
select :'cb', 700 + n, 'Fast again ' || n, id, department_id, 'SALES', 'APPROVED', now() - interval '10 days', now() - interval '10 days' from fast_people where n = 1;
insert into crocodial_ext_leads (connection_id, external_id, name, status, assigned_to_ext)
select c, g, 'Fast lead ' || g, (array['new', 'Interested', 'callback', null])[1 + g % 4], 501 + g % 6 from (values (:'ca'::uuid), (:'cb'::uuid)) v(c), generate_series(1, 120) g;
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected, missing_since)
select :'ca', g, 501 + g % 7, case when g % 4 = 0 then null else 1 + g % 120 end, case when g % 9 = 0 then null else '+9198000' || lpad(g::text, 5, '0') end,
       case when g % 5 = 0 then null else 'Contact ' || g end, (array['outgoing', 'incoming', 'missed'])[1 + g % 3],
       -- several calls share a minute, and a duration, so every tie-break is exercised
       date_trunc('minute', now()) - ((g / 3) * 97 || ' minutes')::interval, case when g % 11 = 0 then null else (g * 13) % 240 end,
       case when g % 7 = 0 then null else g % 3 <> 0 end, case when g % 50 = 0 then now() end
  from generate_series(1, 900) g;
-- the second connection: the SAME Crocodial ids and times as some calls of the first (a tie only the connection can break)
insert into crocodial_ext_calls (connection_id, external_id, called_by_ext, lead_ext, phone_number, contact_name, call_type, call_at, duration_seconds, connected)
select :'cb', g, 701, 1 + g % 120, '+9197000' || lpad(g::text, 5, '0'), 'Other ' || g, 'outgoing', date_trunc('minute', now()) - ((g / 3) * 97 || ' minutes')::interval, (g * 13) % 240, true
  from generate_series(1, 60) g;
insert into crocodial_crm_lead_links (connection_id, external_lead_id, customer_id, status, department_id, external_status)
select :'ca', g, case when g % 5 = 0 then null else (select id from customers order by id offset (g % (select count(*) from customers)) limit 1) end,
       case when g % 5 = 0 then 'UNMAPPED_ASSIGNEE' else 'LINKED' end, (select id from departments order by slug limit 1), case when g % 2 = 0 then 'interested' end
  from generate_series(1, 50) g;
update customers set lead_tag_id = (select id from lead_tags order by sort_order, id limit 1) where id in (select id from fast_tagged);
set session_replication_role = origin;
analyze crocodial_ext_calls;

-- every sort x a set of filters (with and without something that belongs to the lead) x two pages (a whole page, a small window deeper in the
-- list), as four different people
create temp table fast_cases as
select s.sort, f.filter, o.off, o.lim
  from unnest(array['newest', 'oldest', 'longest', 'shortest', 'person', 'tagOrder', 'tagName']) s(sort),
       (values ('{}'::jsonb),
               (jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 59)::text)),
               (jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 6)::text, 'to', ((now() at time zone 'Asia/Kolkata')::date - 1)::text)),
               ('{"callTypes":["outgoing"]}'), ('{"callTypes":["incoming","missed"],"connected":"NO"}'), ('{"connected":"YES"}'), ('{"connected":"UNKNOWN"}'),
               ('{"minSeconds":"60"}'), ('{"minSeconds":"30","maxSeconds":"120"}'), ('{"maxSeconds":"0"}'),
               (jsonb_build_object('connectionId', :'ca')), (jsonb_build_object('connectionId', :'cb')), ('{"division":"SALES"}'), ('{"division":"SUPPORT"}'),
               (jsonb_build_object('personIds', jsonb_build_array(test.id('tm_a'), test.id('th_wab')))),
               (jsonb_build_object('departmentId', test.dept('wabastore'))),
               ('{"linked":"LINKED"}'), ('{"linked":"UNLINKED"}'), ('{"crocStatuses":["Interested","new"]}'), ('{"stages":["NEW"]}'),
               (jsonb_build_object('tagIds', jsonb_build_array((select id from lead_tags order by sort_order, id limit 1)))),
               ('{"linked":"LINKED","connected":"YES","callTypes":["outgoing"]}')) f(filter),
       (values (0, 100), (7, 3)) o(off, lim);
grant select on fast_cases to authenticated;
create temp table fast_result (who text, cases int, differ int, rows_seen bigint, most int);
grant all on fast_result to authenticated;

set role authenticated;
select test.login('sa');
insert into fast_result select 'sa', count(*), count(*) filter (where o is distinct from n), sum(jsonb_array_length(n -> 'items')), max((n ->> 'total')::int)
  from (select test.old_croc_calls_search(filter, sort, off, lim) o, public.croc_calls_search(filter, sort, off, lim) n from fast_cases) x;
select test.login('dh_wab');
insert into fast_result select 'dh_wab', count(*), count(*) filter (where o is distinct from n), sum(jsonb_array_length(n -> 'items')), max((n ->> 'total')::int)
  from (select test.old_croc_calls_search(filter, sort, off, lim) o, public.croc_calls_search(filter, sort, off, lim) n from fast_cases) x;
select test.login('th_wab');
insert into fast_result select 'th_wab', count(*), count(*) filter (where o is distinct from n), sum(jsonb_array_length(n -> 'items')), max((n ->> 'total')::int)
  from (select test.old_croc_calls_search(filter, sort, off, lim) o, public.croc_calls_search(filter, sort, off, lim) n from fast_cases) x;
select test.login('tm_a');
insert into fast_result select 'tm_a', count(*), count(*) filter (where o is distinct from n), sum(jsonb_array_length(n -> 'items')), max((n ->> 'total')::int)
  from (select test.old_croc_calls_search(filter, sort, off, lim) o, public.croc_calls_search(filter, sort, off, lim) n from fast_cases) x;
reset role;

select test.check((select count(*) = 4 and min(cases) = 7 * 22 * 2 from fast_result), 'every sort, 22 filter sets and 2 pages were compared for four people (308 requests each)');
select test.check((select sum(differ) = 0 from fast_result), 'the new function answers every one of them exactly as the previous one');
select test.check((select bool_and(rows_seen > 0) from fast_result), 'and the comparison was about real rows for each person');
select test.check((select most from fast_result where who = 'sa') > (select most from fast_result where who = 'tm_a')
                  and (select most from fast_result where who = 'tm_a') > 0, 'the Super Admin still sees more calls than a Team Member, who sees only their own');

\echo '   what is shown, and to whom'
set role authenticated;
select test.login('tm_a');
create temp table fast_mine as select public.croc_calls_search(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 59)::text), 'newest', 0, 100) as r;
reset role;
select test.check((select bool_and(x -> 'person' ->> 'id' = test.id('tm_a')::text) and count(*) > 0 from fast_mine, jsonb_array_elements(r -> 'items') x), 'a Team Member''s list holds only their own calls');
select test.check((select bool_and(x ->> 'phone' is null or x ->> 'phone' ~ '^XXXXXX[0-9]{4}$') from fast_mine, jsonb_array_elements(r -> 'items') x), 'numbers stay masked');
set role authenticated;
select test.login('sa');
create temp table fast_all as select public.croc_calls_search(jsonb_build_object('from', ((now() at time zone 'Asia/Kolkata')::date - 59)::text, 'connectionId', :'ca'), 'newest', 0, 100) as r;
reset role;
select test.check((select count(*) filter (where (x ->> 'linked')::boolean) > 0 and count(*) filter (where not (x ->> 'linked')::boolean) > 0
                     from fast_all, jsonb_array_elements(r -> 'items') x), 'linked and unlinked calls are both told apart on the page');
select test.check((select count(*) filter (where x -> 'leadTag' ->> 'id' is not null) > 0 from fast_all, jsonb_array_elements(r -> 'items') x), 'a tagged lead''s tag is shown');
select test.check((select (r ->> 'total')::int = (select count(*) from crocodial_ext_calls c join crocodial_employee_mappings m on m.connection_id = c.connection_id and m.external_employee_id = c.called_by_ext
                                                   where c.connection_id = :'ca' and c.missing_since is null and c.call_at >= greatest(m.effective_from, ((now() at time zone 'Asia/Kolkata')::date - 59)::timestamp at time zone 'Asia/Kolkata')
                                                     and c.call_at < coalesce(m.ended_at, 'infinity')) from fast_all),
  'the total is the exact number of calls of mapped people in the period (a call marked missing, or after a mapping ended, is not counted)');
select test.check((select prosrc like '%v_by_lead%' and prosrc like '%from page m%' from pg_proc where oid = 'public.croc_calls_search(jsonb, text, integer, integer)'::regprocedure),
  'the lead, link, customer and tag are looked up for the page only when nothing about the lead is filtered or sorted');
select test.check(not has_function_privilege('anon', 'public.croc_calls_search(jsonb, text, integer, integer)', 'execute')
                  and has_function_privilege('authenticated', 'public.croc_calls_search(jsonb, text, integer, integer)', 'execute'), 'signed-in people only');

set session_replication_role = replica;
update customers c set lead_tag_id = t.lead_tag_id from fast_tagged t where t.id = c.id;
set session_replication_role = origin;
delete from crocodial_connections where credential_ref like 'CROCODIAL_TOKEN_FASTTEST%';
drop function test.old_croc_calls_search(jsonb, text, integer, integer);
drop table fast_people, fast_tagged, fast_cases, fast_result, fast_mine, fast_all;
\echo '=== CROCODIAL CALLS FAST PATH TESTS PASSED ==='

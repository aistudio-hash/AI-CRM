-- =============================================================================
-- The staff list of client chats and the review list without per-customer function calls (DB-11,
-- docs/architecture/ARCHITECTURE_AUDIT.md). Additive, safe to run twice, no table, policy or data change. Same answer as before for every caller (supabase/tests/chat_my_clients_test.sql keeps the
-- old body and compares, person by person, with and without a search).
--
-- public.chat_my_clients (GET /chat/my-clients: the client chats of a Relationship Manager, Team Lead, Meta verifier or support group
-- member) asked private.support_member_of and support_lead_of, and then private.meta_done, for every onboarding and active customer of the
-- caller's department, whether or not it had a chat; and asked private.client_group_member for every client chat of the company. Measured
-- on a scratch database (64,414 such customers in the department, scripts/perf/seed-chat.sql): 155 s for a Support Team Member, 167 s for
-- a Support Team Head.
--
-- Now, as in public.chat_unread_summary (20270412000100):
--   * the customer's Support member and lead come from one join of the customers with their onboarding records, as
--     private.support_member_of and support_lead_of compute them (the member: the one named on the onboarding record, else the owner when
--     the customer's team is a Support or unified team; the lead: the one named there, else the member's direct lead,
--     private.direct_lead_of, worked out once for the people the caller leads; its last fall-back is the member themself);
--   * "Meta verification done" is asked (private.meta_done) only for customers inside the onboarding journey (private.client_facts,
--     `applies`); outside it, it is true;
--   * the support groups start from the caller's own memberships; private.client_group_member still decides;
--   * "has a client login" and the unread count are worked out for the 200 rows returned only.
-- The Meta verifier part is unchanged. The test compares this function with the old body, which calls the per-customer functions: a later
-- change to those rules that this function does not follow fails it.
-- Also public.chat_review_list (below): the caller's role and department read once instead of once per chat.
-- =============================================================================

create or replace function public.chat_my_clients(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_dept uuid;
  v_leads uuid[] := '{}';
  v_support_teams uuid[];
begin
  if me is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  v_dept := private.my_department_id();
  -- the people whose direct lead the caller is: private.direct_lead_of names a Team Head, the member's manager or (with no manager) the
  -- only Team Head of the member's team
  if private.my_role() = 'TEAM_HEAD' then
    select coalesce(array_agg(p.id), '{}') into v_leads
      from public.profiles p
     where p.role = 'TEAM_MEMBER' and p.team_id is not null
       and (p.manager_id = me or p.team_id = (select t.team_id from public.profiles t where t.id = me))
       and private.direct_lead_of(p.id) = me;
  end if;
  -- the teams whose owner is the customer's Support member when the onboarding record names none (as in private.support_member_of)
  select coalesce(array_agg(t.id), '{}') into v_support_teams from public.teams t where t.division = 'SUPPORT' or private.team_unified(t.id);

  return coalesce((
    select jsonb_agg(row order by sort_at desc nulls last, name) from (
      select t.name, t.sort_at, jsonb_build_object(
        'customerId', t.id, 'name', t.name, 'business', t.business, 'code', t.code, 'channel', t.channel,
        'conversationId', t.conv_id, 'lastMessageAt', t.sort_at, 'lastMessagePreview', t.preview,
        'unread', case when t.conv_id is null then 0 else private.chat_unread(t.conv_id, me, 0) end,
        'hasLogin', exists (select 1 from public.customer_client_accounts ca where ca.customer_id = t.id),
        'role', t.role, 'groupName', t.group_name) as row
      from (
        -- the customers the caller is the Support member or lead of
        select k.id, k.name, coalesce(nullif(btrim(k.company), ''), k.name) as business, k.customer_code as code, 'RM'::text as channel,
               cv.id as conv_id, cv.last_message_at as sort_at, cv.last_message_preview as preview,
               case when me = k.member then 'Relationship Manager' else 'Team Lead' end as role, cv.group_name
          from (
            select c.id, c.name, c.company, c.customer_code, o.team_lead_id,
                   coalesce(o.team_member_id, case when c.team_id = any (v_support_teams) then c.owner_id end) as member,
                   case when o.customer_id is not null
                        then o.onboarding_completed_at is null and (c.lifecycle_stage <> 'CUSTOMER' or o.accounts_confirmed_at is not null)
                        else c.lifecycle_stage <> 'CUSTOMER' end as in_journey
              from public.customers c
              left join public.customer_onboarding o on o.customer_id = c.id
             where c.department_id = v_dept
               and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
               and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
          ) k
          left join public.chat_conversations cv on cv.kind = 'CLIENT' and cv.customer_id = k.id and cv.channel = 'RM'
         where case when me = k.member or coalesce(me = k.team_lead_id, k.member = any (v_leads))
                    then case when k.in_journey then private.meta_done(k.id) else true end
                    else false end
        union all
        select c.id, c.name, coalesce(nullif(btrim(c.company), ''), c.name), c.customer_code, 'META',
               cv.id, cv.last_message_at, cv.last_message_preview,
               'Meta Verifier', null::text
          from public.customers c
          join public.customer_onboarding o on o.customer_id = c.id and o.meta_verifier_id = me
          left join public.chat_conversations cv on cv.kind = 'CLIENT' and cv.customer_id = c.id and cv.channel = 'META'
         where (c.department_id = v_dept or private.verifier_covers(me, c.department_id))
           and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
           and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
        union all
        -- a client support group this person was added to (not assigned to the customer)
        select g.id, g.name, coalesce(nullif(btrim(g.company), ''), g.name), g.customer_code, 'RM',
               g.conv_id, g.last_message_at, g.last_message_preview,
               'Support group', g.group_name
          from (
            select c.id, c.name, c.company, c.customer_code, cv.id as conv_id, cv.last_message_at, cv.last_message_preview, cv.group_name,
                   o.team_lead_id,
                   coalesce(o.team_member_id, case when c.team_id = any (v_support_teams) then c.owner_id end) as member,
                   case when o.customer_id is not null
                        then o.onboarding_completed_at is null and (c.lifecycle_stage <> 'CUSTOMER' or o.accounts_confirmed_at is not null)
                        else c.lifecycle_stage <> 'CUSTOMER' end as in_journey
              from public.chat_members m
              join public.chat_conversations cv on cv.id = m.conversation_id and cv.kind = 'CLIENT' and cv.channel = 'RM'
              join public.customers c on c.id = cv.customer_id
              left join public.customer_onboarding o on o.customer_id = c.id
             where m.profile_id = me and m.left_at is null
               and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
          ) g
         where private.client_group_member(g.conv_id, me)
           -- not the customer's Support member or lead (they see it above)
           and me is distinct from g.member and not coalesce(me = g.team_lead_id, g.member = any (v_leads), false)
           and case when g.in_journey then private.meta_done(g.id) else true end
        order by sort_at desc nulls last, name limit 200) t) x), '[]'::jsonb);
end $$;
revoke all on function public.chat_my_clients(text) from public, anon;
grant execute on function public.chat_my_clients(text) to authenticated;

-- The review list of a Department Head or the Super Admin (GET /chat/review) asked private.chat_can_review for every client chat, and each
-- call looked up the caller's role and department again (private.my_role, private.my_department_id with its scopes): 13 to 15 s for a
-- Department Head at 12,599 chats on the same data. The caller is the same for the whole call: read once, and the same rule
-- (private.chat_can_review: the Super Admin, or a Department Head for customers of their department) applied to every chat. One change:
-- chats with the same last message time now come in a fixed order (by id); before, their order was undefined, so a page could repeat or
-- skip one of them. After: 250 to 400 ms on the same data.
create or replace function public.chat_review_list(p_search text default null, p_limit integer default 30, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := private.my_id();
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_role text := private.my_role();
  v_dept uuid;
  v_total integer;
  v_items jsonb;
begin
  if me is null or v_role not in ('DEPARTMENT_HEAD', 'SUPER_ADMIN') then
    raise exception 'FORBIDDEN: Only a Department Head can review client conversations.' using errcode = '42501';
  end if;
  v_dept := private.my_department_id();
  with scope as (
    select cv.id, cv.last_message_at from public.chat_conversations cv join public.customers c on c.id = cv.customer_id
     where cv.kind = 'CLIENT' and cv.last_seq > 0
       -- private.chat_can_review
       and (v_role = 'SUPER_ADMIN' or (v_role = 'DEPARTMENT_HEAD' and c.department_id = v_dept))
       and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')),
  pg as (
    -- the chat id breaks ties between chats with the same last message time, so pages neither repeat nor skip a chat
    select s.last_message_at, s.id from scope s order by s.last_message_at desc nulls last, s.id
     limit least(greatest(coalesce(p_limit, 30), 1), 100) offset greatest(coalesce(p_offset, 0), 0))
  select (select count(*) from scope),
         coalesce((select jsonb_agg(private.chat_conversation_json(cv, false) order by pg.last_message_at desc nulls last, pg.id)
                     from pg join public.chat_conversations cv on cv.id = pg.id), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'items', v_items);
end $$;
revoke all on function public.chat_review_list(text, integer, integer) from public, anon;
grant execute on function public.chat_review_list(text, integer, integer) to authenticated;

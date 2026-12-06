-- =============================================================================
-- The chat badge without an access check per client chat (DB-09, docs/architecture/ARCHITECTURE_AUDIT.md). Additive, safe to run twice,
-- no table, policy or data change. Same answer as before for every caller (supabase/tests/chat_unread_summary_test.sql keeps the old body
-- and compares, person by person).
--
-- public.chat_unread_summary() runs on every sign-in and after every chat change, for everybody. For employees it called
-- private.chat_access once per client chat of their department (and, for a Department Head or the Super Admin, once more per client chat
-- of the company). Each call worked out again who the caller is (role, department, scopes, Support desk) and who the customer's Support
-- member, lead and Meta verifier are, and for most Relationship Manager chats the whole onboarding state (private.client_facts):
-- about 3 ms a chat. Measured on a scratch database with 13,500 client chats (scripts/perf/seed-chat.sql): 72 s per call for a
-- Department Head, over 30 s even for a Sales Team Member who sees none of them; after, 0.06 to 0.6 s for every role
-- (docs/architecture/PERFORMANCE_BASELINE.md §3.6).
--
-- Now the caller's facts are read once per call, and the access rule is worked out for all the chats in one query:
--   * the customer's Support member, lead and Meta verifier come from one join of the customers with their onboarding records, as
--     private.support_member_of, support_lead_of and meta_verifier_of compute them (the member: the one named on the onboarding record,
--     else the owner when the customer's team is a Support or unified team; the lead: the one named there, else the member's direct lead,
--     private.direct_lead_of, worked out once for the people the caller leads; the verifier: the one named there);
--   * a client support group is asked (private.client_group_member) only where the caller has a membership row; the shared Support desk
--     depends on the caller only, read once;
--   * "Meta verification done" can only be false while the customer is in the onboarding journey (private.client_facts, `applies`); for a
--     customer outside it the answer is true without reading the onboarding state; inside it private.meta_done is asked.
-- What decides access is unchanged: private.chat_access still answers for one chat everywhere else. The test compares this function with
-- the old body, which asks private.chat_access chat by chat: a later change to those rules that this function does not follow fails it.
-- =============================================================================

create or replace function public.chat_unread_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  v_client uuid := private.my_client_customer();
  v_internal integer := 0;
  v_clients integer := 0;
  v_review integer := 0;
  v_role text;
  v_dept uuid;
  v_sa boolean;
  v_reviewer boolean;
  v_shared boolean;
  v_leads uuid[];
  v_support_teams uuid[];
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

  -- the caller, once (private.chat_access asked these for every chat)
  v_role := private.my_role();
  v_dept := private.my_department_id();
  v_sa := coalesce(v_role = 'SUPER_ADMIN', false);
  v_reviewer := v_role in ('DEPARTMENT_HEAD', 'SUPER_ADMIN');
  v_shared := coalesce(private.support_desk_department_wide() and private.is_support_staff(), false);
  -- the people whose direct lead the caller is. private.direct_lead_of names a Team Head: the member's manager, or (with no manager) the
  -- only Team Head of the member's team. So only a Team Head is asked, and only about the people they manage or share a team with.
  v_leads := '{}';
  if v_role = 'TEAM_HEAD' then
    select coalesce(array_agg(p.id), '{}') into v_leads
      from public.profiles p
     where p.role = 'TEAM_MEMBER' and p.team_id is not null
       and (p.manager_id = me or p.team_id = (select t.team_id from public.profiles t where t.id = me))
       and private.direct_lead_of(p.id) = me;
  end if;
  -- the teams whose owner is the customer's Support member when the onboarding record names none (as in private.support_member_of)
  select coalesce(array_agg(t.id), '{}') into v_support_teams from public.teams t where t.division = 'SUPPORT' or private.team_unified(t.id);

  with conv as (
    select c.id, c.channel, cu.id as customer_id, cu.department_id, cu.lifecycle_stage, o.meta_verifier_id, o.team_lead_id,
           -- the customer's Support member (private.support_member_of)
           coalesce(o.team_member_id, case when cu.team_id = any (v_support_teams) then cu.owner_id end) as member,
           -- private.client_facts `applies`: outside the onboarding journey, Meta verification counts as done
           case when o.customer_id is not null
                then o.onboarding_completed_at is null and (cu.lifecycle_stage <> 'CUSTOMER' or o.accounts_confirmed_at is not null)
                else cu.lifecycle_stage <> 'CUSTOMER' end as in_journey
      from public.chat_conversations c
      join public.customers cu on cu.id = c.customer_id
      left join public.customer_onboarding o on o.customer_id = cu.id
     where c.kind = 'CLIENT' and c.last_seq > 0 and (v_sa or cu.department_id = v_dept)
  ), staff as (
    -- private.chat_access = 'STAFF'. The caller is the Support member, or the Support lead (private.support_lead_of: the lead named on the
    -- onboarding record, else the member's direct lead; its last fall-back is the member themself), or the Meta verifier
    -- (private.meta_verifier_of: the one named on the onboarding record, when active; the caller is active)
    select x.id, x.department_id, coalesce(case
             when x.channel = 'META' then
               me = x.member or me = x.meta_verifier_id or coalesce(me = x.team_lead_id, x.member = any (v_leads))
             when me = x.member or coalesce(me = x.team_lead_id, x.member = any (v_leads))
                  or (exists (select 1 from public.chat_members m where m.conversation_id = x.id and m.profile_id = me and m.left_at is null)
                      and private.client_group_member(x.id, me))
                  or (v_shared and x.department_id = v_dept and x.lifecycle_stage = 'CUSTOMER') then
               case when x.in_journey then private.meta_done(x.customer_id) else true end
             else false end, false) as is_staff
      from conv x
  ), access as (
    select s.id, s.department_id,
           case when s.is_staff then 'STAFF'
                -- private.chat_can_review
                when v_sa or (v_role = 'DEPARTMENT_HEAD' and s.department_id = v_dept) then 'REVIEWER' end as access
      from staff s
  )
  select coalesce(sum(private.chat_unread(a.id, me, 0)) filter (where a.access = 'STAFF' and a.department_id = v_dept), 0),
         coalesce(sum(private.chat_unread(a.id, me, 0)) filter (where a.access = 'REVIEWER' and v_reviewer), 0)
    into v_clients, v_review
    from access a where a.access = 'STAFF' and a.department_id = v_dept or a.access = 'REVIEWER' and v_reviewer;
  return jsonb_build_object('total', v_internal + v_clients, 'internal', v_internal, 'clients', v_clients, 'review', v_review);
end $$;
revoke all on function public.chat_unread_summary() from public, anon;
grant execute on function public.chat_unread_summary() to authenticated;

-- =============================================================================
-- Support allocation, step 3b: tickets, the Support desk, client chat and service set-up follow the assignment
--
-- After step 3a, a customer served by another Support department is handed over and reviewed there. This migration makes the work that comes AFTER
-- the hand-over follow the same assignment (public.customer_support_assignments.support_department_id; no assignment = the customer's own
-- department, exactly as before):
--
--   1. Tickets: a ticket raised by the client portal is created in the SERVING Support department (support_tickets.department_id), so the serving
--      Department Head and Team Lead see it, escalation reaches them and the existing ticket checks (can_manage_ticket, support_tickets_select,
--      ticket_department_head) work unchanged. client_ticket_owner picks the fallback team of the serving department. Existing tickets are not changed.
--   2. Follow-ups: the Technical Consultant follow-up scheduled after verification is created in the serving department (its assignee is picked there).
--   3. private.can_view_customer (used by staff-created tickets): the serving Department Head can see the customer; the desk branch uses the serving department.
--   4. Relationship Manager chat (chat_my_clients): the RM / Team Lead branch matches on the serving department.
--   5. Client activity and service set-up (can_serve_client, may_set_service_setup): the serving department's people act; the Sales-side Department Head
--      keeps no act right on a customer routed away from them.
--   6. head_customer_tickets: the serving Department Head reads the customer's tickets as well as the Sales-side one.
--   7. The Support desk (shared_support_ok, chat_desk_clients, policy customers_select_support) matches on the serving department.
--      support_desk_department_wide is NOT touched: it stays off, so the desk shows nothing today.
--
-- WHAT IT DOES NOT DO: no customer, team, owner or facet column is written; no backfill; no screens. Reports and dashboards that count a customer by its
-- own department (Sales side) are unchanged on purpose. A Sales-side Department Head no longer sees NEW tickets of a customer routed away from them
-- (their tickets carry the serving department); this is listed as an open question in docs/SUPPORT_ALLOCATION.md.
-- Needs 20270429000300_support_allocation_access.sql. Safe to run twice.
-- =============================================================================

do $$ begin
  if to_regprocedure('private.support_department_has_lead(uuid)') is null then
    raise exception 'Run 20270429000100, 20270429000200 and 20270429000300 (support allocation) first.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- Helpers and functions, each patched from its live definition (the serving department replaces the customer's own department on the Support side)
-- ---------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_view_customer(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c
    where c.id = p_customer and (
      private.my_role() = 'SUPER_ADMIN'
      or (private.my_role() = 'DEPARTMENT_HEAD' and (c.department_id = private.my_department_id() or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id()))
      or (private.my_role() = 'TEAM_HEAD' and private.lead_sees(c.team_id, c.owner_id))
      or (private.my_role() = 'TEAM_MEMBER' and c.owner_id = private.my_id())
      or (private.support_desk_department_wide() and private.is_support_staff() and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id() and c.lifecycle_stage = 'CUSTOMER'
            -- never in a unified department: there every person sees their own records and their Team Lead's / Head's scope only
            and not private.dept_is_unified(coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id)))))
$function$;

CREATE OR REPLACE FUNCTION private.shared_support_ok(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    private.support_desk_department_wide() and private.is_support_staff()
    and exists (select 1 from public.customers c
                 where c.id = p_customer and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id() and c.lifecycle_stage = 'CUSTOMER'), false)
$function$;

CREATE OR REPLACE FUNCTION public.chat_desk_clients(p_search text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := private.my_id();
  v_term text := nullif(lower(btrim(coalesce(p_search, ''))), '');
begin
  if me is null then
    raise exception 'FORBIDDEN: Sign in again.' using errcode = '42501';
  end if;
  if not private.is_support_staff() or not private.support_desk_department_wide() then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(x.row order by x.sort_at desc nulls last, x.name) from (
      select t.name, t.sort_at, jsonb_build_object(
        'customerId', t.id, 'name', t.name, 'business', t.business, 'code', t.code, 'channel', 'RM',
        'conversationId', t.conv_id, 'lastMessageAt', t.sort_at, 'lastMessagePreview', t.preview, 'lastSenderName', t.last_sender,
        'unread', case when t.conv_id is null then 0 else private.chat_unread(t.conv_id, me, 0) end,
        'awaitingReply', coalesce(t.last_kind = 'CLIENT', false),
        'hasLogin', t.has_login, 'role', t.role, 'groupName', null,
        'rm', case when t.rm_id is null then null else jsonb_build_object('id', t.rm_id, 'name', t.rm_name) end,
        'handler', private.handling_json(t.handling_by, t.handling_at), 'shared', true) as row
      from (
        select c.id, c.name, coalesce(nullif(btrim(c.company), ''), c.name) as business, c.customer_code as code,
               cv.id as conv_id, cv.last_message_at as sort_at, cv.last_message_preview as preview, cv.last_sender_name as last_sender,
               cv.handling_by, cv.handling_at,
               (select m.sender_kind from public.chat_messages m where m.conversation_id = cv.id and m.deleted_at is null order by m.seq desc limit 1) as last_kind,
               exists (select 1 from public.customer_client_accounts ca where ca.customer_id = c.id) as has_login,
               case when me = private.support_member_of(c.id) then 'Relationship Manager' when me = private.support_lead_of(c.id) then 'Team Lead' else 'Support desk' end as role,
               private.support_member_of(c.id) as rm_id, (select p.full_name from public.profiles p where p.id = private.support_member_of(c.id)) as rm_name
          from public.customers c
          left join public.chat_conversations cv on cv.kind = 'CLIENT' and cv.customer_id = c.id and cv.channel = 'RM'
         where coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id() and c.lifecycle_stage = 'CUSTOMER'
           and private.shared_support_ok(c.id) and private.meta_done(c.id)
           and (v_term is null or c.search_text ilike '%' || v_term || '%' or lower(coalesce(c.customer_code, '')) like '%' || v_term || '%')
         order by cv.last_message_at desc nulls last, c.name limit 300) t) x), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.chat_my_clients(p_search text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
         where coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id()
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
end $function$;

CREATE OR REPLACE FUNCTION private.can_serve_client(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select private.is_super_admin()
        or (private.my_role() = 'DEPARTMENT_HEAD' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id())
        or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()
        or exists (select 1 from public.customer_onboarding o
                    where o.customer_id = c.id and (o.team_member_id = (select private.my_id()) or o.team_lead_id = (select private.my_id())))
        or exists (select 1 from public.customer_services s join public.profiles p on p.id = (select private.my_id()) and p.status = 'ACTIVE'
                    where s.customer_id = c.id and s.delivery_department_id is not null and s.delivery_department_id = p.department_id)
      from public.customers c where c.id = p_customer), false)
$function$;

CREATE OR REPLACE FUNCTION private.may_set_service_setup(p_customer uuid, p_service text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select private.is_super_admin()
        or (private.my_role() = 'DEPARTMENT_HEAD' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id())
        or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()
        or (select private.my_id()) in (private.support_member_of(c.id), private.support_lead_of(c.id))
        or exists (select 1 from public.crm_services s join public.profiles p on p.department_id = s.delivery_department_id
                    where s.code = p_service and p.id = (select private.my_id()) and p.status = 'ACTIVE')
      from public.customers c where c.id = p_customer), false)
$function$;

CREATE OR REPLACE FUNCTION public.head_customer_tickets(p_customer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role public.app_role := private.my_role();
begin
  if v_role is null or v_role not in ('SUPER_ADMIN', 'DEPARTMENT_HEAD') then
    raise exception 'FORBIDDEN: Only a Department Head can see this.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer and (v_role = 'SUPER_ADMIN' or (c.department_id = private.my_department_id() or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id()))) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'ticketNo', t.ticket_no, 'subject', t.subject, 'status', t.status, 'priority', t.priority, 'category', t.category,
      'raisedByClient', t.created_by is null, 'createdAt', t.created_at, 'resolvedAt', t.resolved_at,
      'assignee', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p where p.id = t.assignee_id),
      -- the Team Lead the client was passed to; without one, the lead of the ticket's team
      'teamLead', (select jsonb_build_object('id', p.id, 'name', p.full_name) from public.profiles p
                    where p.status = 'ACTIVE' and (p.id = (select o.team_lead_id from public.customer_onboarding o where o.customer_id = t.customer_id)
                                                   or (p.role = 'TEAM_HEAD' and p.team_id = t.team_id))
                    order by (p.id = (select o.team_lead_id from public.customer_onboarding o where o.customer_id = t.customer_id)) desc, p.created_at limit 1),
      'serviceName', (select s.name from public.crm_services s where s.code = t.service_code)) order by t.created_at desc)
    from public.support_tickets t where t.customer_id = p_customer), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION private.client_ticket_owner(p_customer uuid, OUT o_team uuid, OUT o_assignee uuid, OUT o_lead uuid)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dept uuid;
begin
  select coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) into v_dept from public.customers c where c.id = p_customer;
  -- only people who are still active
  select p.id into o_lead from public.profiles p where p.id = private.support_lead_of(p_customer) and p.status = 'ACTIVE';
  select p.id into o_assignee from public.profiles p where p.id = private.support_member_of(p_customer) and p.status = 'ACTIVE';
  o_team := coalesce(
    (select p.team_id from public.profiles p where p.id = o_lead),
    (select p.team_id from public.profiles p where p.id = o_assignee),
    (select t.id from public.teams t where t.department_id = v_dept and t.division = 'SUPPORT' order by t.created_at limit 1));
end $function$;

CREATE OR REPLACE FUNCTION private.open_client_create_ticket(p_subject text, p_description text, p_category text DEFAULT 'GENERAL'::text, p_service text DEFAULT NULL::text, p_attachments uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_customer uuid := private.require_client();
  c public.customers;
  v_serving uuid;                                -- the department that serves this customer (its Support assignment, else its own)
  t public.support_tickets;
  v_team uuid;
  v_assignee uuid;
  v_lead uuid;
  v_subject text := btrim(coalesce(p_subject, ''));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_upd uuid;
begin
  if length(v_subject) < 3 or length(v_subject) > 200 then
    raise exception 'VALIDATION_ERROR: Enter a subject (3 to 200 characters).' using errcode = 'P0001';
  end if;
  if v_desc is null or length(v_desc) < 5 or length(v_desc) > 4000 then
    raise exception 'VALIDATION_ERROR: Describe the problem (5 to 4000 characters).' using errcode = 'P0001';
  end if;
  if coalesce(p_category, 'GENERAL') not in ('GENERAL', 'BILLING', 'TECHNICAL', 'ONBOARDING', 'COMPLAINT', 'SERVICE_REQUEST', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Unknown category.' using errcode = 'P0001';
  end if;
  if p_service is not null and not exists (select 1 from public.customer_services cs where cs.customer_id = v_customer and cs.service_code = p_service) then
    raise exception 'VALIDATION_ERROR: Choose one of your own services.' using errcode = 'P0001';
  end if;
  -- one request at a time per customer, so two identical submissions cannot both pass the check below
  perform pg_advisory_xact_lock(hashtextextended('client_ticket:' || v_customer::text, 0));
  select * into t from public.support_tickets x
   where x.customer_id = v_customer and x.created_by is null and x.subject = v_subject and x.description = v_desc
     and x.status not in ('RESOLVED', 'CLOSED') and x.created_at > now() - interval '10 minutes'
   order by x.created_at desc limit 1;
  if t.id is not null then
    return private.client_ticket_json(t);
  end if;
  if (select count(*) from public.support_tickets x where x.customer_id = v_customer and x.created_at > now() - interval '1 day') >= 10 then
    raise exception 'VALIDATION_ERROR: Too many tickets today. Please reply to an open ticket or try again tomorrow.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = v_customer;
  select a.support_department_id into v_serving from public.customer_support_assignments a where a.customer_id = v_customer;
  v_serving := coalesce(v_serving, c.department_id);
  select o.o_team, o.o_assignee, o.o_lead into v_team, v_assignee, v_lead from private.client_ticket_owner(v_customer) o;
  insert into public.support_tickets (customer_id, department_id, team_id, subject, description, category, priority, service_code, created_by, assignee_id)
  values (v_customer, v_serving, v_team, v_subject, v_desc, coalesce(p_category, 'GENERAL'), 'MEDIUM', p_service, null, v_assignee)
  returning * into t;
  insert into public.support_ticket_updates (ticket_id, author_id, kind, to_status, note, client_author)
  values (t.id, null, 'CREATED', 'OPEN', v_desc, true)
  returning id into v_upd;
  perform private.ticket_attach(t.id, v_upd, p_attachments, v_customer, true);
  if v_assignee is not null then
    insert into public.support_ticket_updates (ticket_id, author_id, kind, note, client_author, assignee_id)
    values (t.id, null, 'ASSIGNED', 'Assigned to ' || (select full_name from public.profiles where id = v_assignee) || ' (the client''s Relationship Manager)', false, v_assignee);
  elsif t.escalated_to is not null then
    insert into public.support_ticket_updates (ticket_id, author_id, kind, note, client_author, assignee_id)
    values (t.id, null, 'ASSIGNED', format('No Relationship Manager yet: with %s %s',
              case t.escalation_level when 'TL' then 'Team Lead' else 'Department Head' end,
              (select full_name from public.profiles where id = t.escalated_to)), false, t.escalated_to);
  end if;
  perform private.client_notify(v_customer, 'TICKET_CREATED', format('Ticket %s created', t.ticket_no), v_subject, 'ticket', t.id, format('TKT|created|%s', t.id));
  perform private.log_customer_activity(v_customer, 'CLIENT_TICKET', format('Client raised ticket %s: %s', t.ticket_no, v_subject));
  perform private.write_audit('CLIENT_TICKET_CREATED', 'support_ticket', t.id, c.department_id, v_team,
    jsonb_build_object('ticket_no', t.ticket_no, 'customer_id', v_customer, 'assignee', v_assignee, 'level', t.escalation_level));
  -- the RM, their lead (or the team's leads while nobody is assigned), whoever it starts with, and the Department Head
  perform private.notify(r.id, 'TICKET_FROM_CLIENT', format('New client ticket %s: %s', t.ticket_no, v_subject), left(v_desc, 300), 'support_ticket', t.id)
    from (select v_assignee as id where v_assignee is not null
          union
          select t.escalated_to where t.escalated_to is not null
          union
          select p.id from public.profiles p
           where p.status = 'ACTIVE'
             and ((p.role = 'TEAM_HEAD' and (p.id = v_lead or (v_lead is null and p.team_id = v_team)))
                  or (p.role = 'DEPARTMENT_HEAD' and p.department_id = v_serving))) r;
  return private.client_ticket_json(t);
end $function$;

CREATE OR REPLACE FUNCTION private.schedule_tc_followup(p_customer uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.customers;
  v_days integer;
  v_id uuid;
  v_to uuid;
  v_dept uuid;                                   -- the department that serves the customer: its Support assignment, else its own
begin
  select * into v from public.customers where id = p_customer;
  if v.id is null or v.lifecycle_stage not in ('ONBOARDING', 'CUSTOMER') or v.department_id is null then
    return;
  end if;
  select a.support_department_id into v_dept from public.customer_support_assignments a where a.customer_id = p_customer;
  v_dept := coalesce(v_dept, v.department_id);
  select w.tc_followup_delay_days into v_days from public.workflow_settings w where w.id;
  insert into public.tc_followups (customer_id, department_id, assigned_to, status, reason, eligible_at, due_at)
  values (p_customer, v_dept, private.pick_consultant(v_dept),
          case when v_days is null then 'AWAITING_CONFIGURATION' else 'SCHEDULED' end, left(p_reason, 500), now(),
          case when v_days is null then null else now() + make_interval(days => v_days) end)
  on conflict (customer_id) where status in ('AWAITING_CONFIGURATION', 'SCHEDULED', 'DUE') do nothing
  returning id, assigned_to into v_id, v_to;
  if v_id is null then
    return;                                                     -- already scheduled: nothing is created or notified twice
  end if;
  perform private.log_customer_activity(p_customer, 'TC_FOLLOWUP_SCHEDULED',
    case when v_days is null then 'Technical Consultant follow-up waits for the delay to be set' else format('Technical Consultant follow-up scheduled in %s day(s)', v_days) end);
  perform private.write_audit('TC_FOLLOWUP_SCHEDULED', 'customer', p_customer, v.department_id, v.team_id, jsonb_build_object('followup_id', v_id, 'delay_days', v_days));
  if v_to is not null then
    perform private.notify(v_to, 'TC_FOLLOWUP_SCHEDULED', format('Consultation follow-up: %s', coalesce(v.company, v.name)),
      case when v_days is null then 'The customer was verified. The follow-up will get its date when the delay is set.'
           else format('The customer was verified. Contact them for the consultation in %s day(s).', v_days) end,
      'customer', p_customer);
  end if;
end $function$;

-- ---------------------------------------------------------------------------------------------------------------------------------------------
-- The Support desk policy (only matters while support_desk_department_wide is on). Set helpers keep it free of per-row function calls.
-- ---------------------------------------------------------------------------------------------------------------------------------------------
drop policy if exists customers_select_support on public.customers;
create policy customers_select_support on public.customers for select to authenticated
  using ((select private.support_desk_department_wide())
         and (select private.is_support_staff())
         and lifecycle_stage = 'CUSTOMER'
         and ((department_id = (select private.my_department_id())
               and id not in (select private.support_routed_away_customer_ids((select private.my_department_id()))))
              or id in (select private.support_assigned_customer_ids((select private.my_department_id()))))
         and not private.dept_is_unified(department_id));

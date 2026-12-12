-- =============================================================================
-- Support allocation, step 3a of 4: the Support department that serves a customer can ACT on it (onboarding verification and the hand-over chain)
-- =============================================================================
-- WHY: step 2 records, at the Accounts confirmation, which Support department serves a customer (customer_support_assignments.support_department_id; the mapping the
--   Super Admin entered by hand). But every Support-side check in the verification and hand-over chain still compared the CUSTOMER'S OWN department with the person's
--   department, so the people of a mapped Support department (for example a new Wabatree team serving Digitree's customers) could be notified but could not act.
--
-- WHAT THIS MIGRATION CHANGES (each tested; a customer WITHOUT an assignment, or served by its own department, behaves exactly as before):
--   1. private.support_assigned_customer_ids(dept) / private.support_routed_away_customer_ids(dept): two small set-returning helpers (indexed, one evaluation per
--      query, never per row) for the row level security policies below. "Assigned" = served by dept but sold by another department; "routed away" = sold by dept and
--      served by another department.
--   2. Nine consultant / verification helpers (can_review_onboarding, can_view_onboarding_review, can_consult_customer, can_correct_onboarding_item,
--      tc_owns_onboarding_item, can_write_consultant_notes, can_read_consultant_notes, can_manage_addons, wf_can_tc): the Support-side comparison "customer's department =
--      my department" now compares the customer's ASSIGNED Support department (its own department when it has no assignment). Their latest definitions are copied
--      unchanged except for that comparison; the Meta Verifier scope check is untouched. For the two read-only helpers a Department Head of the customer's own
--      (Sales) department can still see it; for the acting helpers only the Support department's people can act.
--   3. send_to_department_head, pass_to_team_lead, assign_to_team_member: the Department Head and Team Lead are those of the ASSIGNED Support department. NEW: when the
--      Support department has no active Support Team Lead, its Department Head may assign the customer to themselves or to an active Team Member of that department
--      (nobody else gets this right; with a Team Lead present the Department Head must still pass it to the Team Lead). Passing and assigning also update the
--      customer's Support assignment (team, lead, member) and write a history row.
--   4. Policies customers_select_review and customers_select_dh_handover: the Support department's consultants, Team Leads and Department Head can read a customer
--      assigned to them; the customer's own (Sales-side) Support people no longer see a customer routed away from them in these two Support queues. Nothing else
--      about who can read a customer changes (the owner, the Sales hierarchy, Accounts, the hand-over assignees keep their existing policies).
--
-- WHAT IT DOES NOT DO (step 3b and later): tickets, the Support desk, client chat, member dashboards, client activity, invoices, service set-up and follow-ups still
--   use the customer's own department; no backfill of customers confirmed before step 2; no screens. support_desk_department_wide is untouched (still off).
-- Needs 20270429000200_support_allocation_routing.sql. Safe to run twice.
-- =============================================================================

do $$ begin
  if to_regprocedure('private.route_customer_support(uuid)') is null then
    raise exception 'Run 20270429000100_support_allocation_schema.sql and 20270429000200_support_allocation_routing.sql first.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Set-returning helpers for the policies (SECURITY DEFINER: the policy runs as the caller, who has no grant on the assignment table)
-- ---------------------------------------------------------------------------
create or replace function private.support_assigned_customer_ids(p_department uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.customer_id from public.customer_support_assignments a
   where p_department is not null and a.support_department_id = p_department and a.status = 'ACTIVE'
     and a.sales_department_id is distinct from a.support_department_id
$$;
create or replace function private.support_routed_away_customer_ids(p_department uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.customer_id from public.customer_support_assignments a
   where p_department is not null and a.sales_department_id = p_department and a.status = 'ACTIVE'
     and a.support_department_id is distinct from a.sales_department_id
$$;
revoke all on function private.support_assigned_customer_ids(uuid), private.support_routed_away_customer_ids(uuid) from public, anon;
grant execute on function private.support_assigned_customer_ids(uuid), private.support_routed_away_customer_ids(uuid) to authenticated, service_role;

-- does the Support department have an active Support Team Lead? (decides whether its Department Head may assign directly)
create or replace function private.support_department_has_lead(p_department uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
                  where p.department_id = p_department and p.role = 'TEAM_HEAD' and p.status = 'ACTIVE')
$$;
revoke all on function private.support_department_has_lead(uuid) from public, anon;
grant execute on function private.support_department_has_lead(uuid) to authenticated, service_role;

-- the customer's Support assignment follows the hand-over (team, lead, member) and keeps a history row; nothing happens for a customer without an assignment
create or replace function private.record_support_handover(p_customer uuid, p_lead uuid, p_member uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.customer_support_assignments;
  v_team uuid;
begin
  select * into a from public.customer_support_assignments where customer_id = p_customer for update;
  if not found then return; end if;
  v_team := coalesce((select p.team_id from public.profiles p where p.id = p_member), (select p.team_id from public.profiles p where p.id = p_lead), a.support_team_id);
  if (a.support_team_id, a.support_lead_id, a.support_member_id) is not distinct from (v_team, p_lead, p_member) then return; end if;
  update public.customer_support_assignments set support_team_id = v_team, support_lead_id = p_lead, support_member_id = p_member where customer_id = p_customer;
  insert into public.customer_support_assignment_history
    (customer_id, previous_department_id, new_department_id, previous_team_id, new_team_id, previous_lead_id, new_lead_id, previous_member_id, new_member_id,
     mapping_id, source, reason, changed_by)
  values (p_customer, a.support_department_id, a.support_department_id, a.support_team_id, v_team, a.support_lead_id, p_lead, a.support_member_id, p_member,
          a.mapping_id, 'HANDOVER', left(p_reason, 1000), (select private.my_id()));
end $$;
revoke all on function private.record_support_handover(uuid, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The consultant / verification helpers: latest definitions, with the Support-side department comparison on the ASSIGNED Support department
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_review_onboarding(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c
    where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
      and private.onboarding_forwarded(c.id)
      -- once handed over to the Department Head the verification is closed
      and not exists (select 1 from public.customer_onboarding o where o.customer_id = c.id and o.handover_stage <> 'CONSULTANT')
      and (private.my_role() = 'SUPER_ADMIN'
        or (private.my_role() = 'DEPARTMENT_HEAD' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id())
        or (private.onboarding_route(c.id) = 'META' and private.in_verifier_scope(c.department_id))
        or (private.onboarding_route(c.id) <> 'META' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id())))
$function$;


CREATE OR REPLACE FUNCTION private.can_view_onboarding_review(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c
    join public.customer_onboarding o on o.customer_id = c.id
    where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
      and o.with_consultant
      and (private.my_role() = 'SUPER_ADMIN'
        or (private.my_role() = 'DEPARTMENT_HEAD' and (c.department_id = private.my_department_id() or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id()))
        or (private.onboarding_route(c.id) = 'META' and private.in_verifier_scope(c.department_id))
        or (coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id() and private.consult_visible(c.id))
        or private.handover_recipient(c.id)))
  or private.delivery_recipient(p_customer)
$function$;


CREATE OR REPLACE FUNCTION private.can_consult_customer(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c join public.customer_onboarding o on o.customer_id = c.id
    where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and o.forwarded_to_support_at is not null
      and (private.my_role() = 'SUPER_ADMIN'
        or (private.my_role() = 'DEPARTMENT_HEAD' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id())
        or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()))
$function$;


CREATE OR REPLACE FUNCTION private.can_correct_onboarding_item(p_customer uuid, p_item text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_item <> 'INVOICE'
     and private.can_review_onboarding(p_customer)
     and exists (select 1 from public.customers c where c.id = p_customer and c.lifecycle_stage = 'ONBOARDING'
                  and case when private.onboarding_route(c.id) = 'META' then private.in_verifier_scope(c.department_id) else coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id() end)
     and (exists (select 1 from private.customer_items(p_customer) i where i.code = p_item)
          or exists (select 1 from private.customer_optional_items(p_customer) i where i.code = p_item))
$function$;


CREATE OR REPLACE FUNCTION private.tc_owns_onboarding_item(p_customer uuid, p_item text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.onboarding_route(p_customer) = 'META'
     and exists (select 1 from public.customers c where c.id = p_customer and c.lifecycle_stage = 'ONBOARDING'
                    and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()
                    and private.onboarding_forwarded(c.id)
                    and not exists (select 1 from public.customer_onboarding o where o.customer_id = c.id and (o.handover_stage <> 'CONSULTANT' or o.returned_at is not null)))
     and exists (select 1 from public.profiles me where me.id = auth.uid() and me.is_technical_consultant)
     and not coalesce((select i.always_required from public.onboarding_items i where i.code = p_item), true)
     and exists (select 1 from public.onboarding_item_services m join public.customer_services cs on cs.service_code = m.service_code and cs.customer_id = p_customer
                  join public.crm_services s on s.code = m.service_code
                  where m.item_code = p_item and s.requires_technical_consultant and not s.requires_meta_verification and not s.meta_verifier_onboarding)
     and not exists (select 1 from public.onboarding_item_services m join public.customer_services cs on cs.service_code = m.service_code and cs.customer_id = p_customer
                      join public.crm_services s on s.code = m.service_code
                      where m.item_code = p_item and (s.requires_meta_verification or s.meta_verifier_onboarding))
$function$;


CREATE OR REPLACE FUNCTION private.can_write_consultant_notes(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c
    where c.id = p_customer and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()
      and private.can_view_onboarding_review(p_customer))
$function$;


CREATE OR REPLACE FUNCTION private.can_read_consultant_notes(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c
    where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
      and (private.my_role() = 'SUPER_ADMIN'
        or (private.my_role() = 'DEPARTMENT_HEAD' and (c.department_id = private.my_department_id() or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id()))
        or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()))
$function$;


CREATE OR REPLACE FUNCTION private.can_manage_addons(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (exists (select 1 from public.customers c where c.id = p_customer and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id())
          and private.can_consult_customer(p_customer))
      or (exists (select 1 from public.customers c
                   where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
                     and (coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()
                          or (private.my_role() = 'DEPARTMENT_HEAD' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id())
                          or private.my_role() = 'SUPER_ADMIN'))
          and exists (select 1 from public.service_requests r where r.customer_id = p_customer and r.status in ('REQUESTED', 'IN_REVIEW', 'IN_ADDON_WORKFLOW')))
$function$;


CREATE OR REPLACE FUNCTION private.wf_can_tc(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.customers c join public.customer_onboarding o on o.customer_id = c.id
     where c.id = p_customer and c.lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and o.with_consultant
       and (private.my_role() = 'SUPER_ADMIN'
         or (private.my_role() = 'DEPARTMENT_HEAD' and coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_department_id())
         or coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = c.id), c.department_id) = private.my_support_department_id()))
$function$;

-- ---------------------------------------------------------------------------
-- 3. The hand-over chain: the Department Head and Team Lead of the ASSIGNED Support department
-- ---------------------------------------------------------------------------
create or replace function public.send_to_department_head(p_customer uuid, p_note text DEFAULT NULL::text)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v public.customers;
  o public.customer_onboarding;
  v_note text := left(nullif(trim(coalesce(p_note, '')), ''), 1000);
  v_head uuid;
  v_count integer := 0;
  v_meta boolean;
  v_support uuid;
begin
  if not private.can_review_onboarding(p_customer) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into v from public.customers where id = p_customer for update;
  select * into o from public.customer_onboarding where customer_id = p_customer for update;
  if v.lifecycle_stage <> 'ONBOARDING' then
    raise exception 'CONFLICT: This customer is not in onboarding.' using errcode = 'P0001';
  end if;
  if o.handover_stage <> 'CONSULTANT' then
    raise exception 'CONFLICT: Already sent to the Department Head.' using errcode = 'P0001';
  end if;
  if o.returned_at is not null or o.review_state <> 'VERIFIED' then
    raise exception 'VALIDATION_ERROR: Authorize every document and detail first (including the WABA ID where it applies).' using errcode = 'P0001';
  end if;
  v_meta := private.onboarding_route(p_customer) = 'META';
  -- the Relationship Manager takes over only after Meta verification (the onboarding journey)
  if private.meta_required(p_customer) and o.meta_status <> 'COMPLETED' and o.meta_completed_at is null then
    raise exception 'VALIDATION_ERROR: Complete the Meta verification first. The Relationship Manager takes over only after it.' using errcode = 'P0001';
  end if;
  -- the Support department that serves this customer: its assignment, else its own department (as before)
  v_support := coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = p_customer), v.department_id);

  for v_head in
    select id from public.profiles where role = 'DEPARTMENT_HEAD' and status = 'ACTIVE' and department_id = v_support
  loop
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then
    raise exception 'CONFLICT: This department has no active Department Head to send the customer to.' using errcode = 'P0001';
  end if;

  update public.customer_onboarding
     set handover_stage = 'DEPARTMENT_HEAD', stage = 'HANDOVER', to_department_head_at = now(),
         to_department_head_by = (select private.my_id()), handover_note = v_note
   where customer_id = p_customer;
  perform private.log_customer_activity(p_customer, 'SENT_TO_DEPARTMENT_HEAD', 'Verified and sent to the Department Head' || coalesce(' · ' || v_note, ''));
  perform private.write_audit('HANDOVER_TO_DEPARTMENT_HEAD', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('note', v_note, 'route', case when v_meta then 'META' else 'TECHNICAL' end, 'support_department_id', v_support));
  -- the Technical Consultant's consultation follows some days later (a persistent follow-up; the delay is a setting)
  if v_meta then
    perform private.schedule_tc_followup(p_customer, 'The Meta Verifier verified the customer and handed it over. Contact the customer for the consultation and any add-on services.');
  end if;

  for v_head in
    select id from public.profiles where role = 'DEPARTMENT_HEAD' and status = 'ACTIVE' and department_id = v_support
  loop
    perform private.notify(v_head, 'HANDOVER_TO_DEPARTMENT_HEAD', format('New client to assign: %s', coalesce(v.company, v.name)),
      coalesce(v_note, case when v_meta then 'The Meta Verifier verified everything.' else 'The Technical Consultant verified everything.' end), 'customer', p_customer);
  end loop;
  perform private.notify(v.owner_id, 'HANDOVER_TO_DEPARTMENT_HEAD', format('Verified: %s', coalesce(v.company, v.name)),
    case when v_meta then 'The Meta Verifier verified the customer and sent it to the Department Head.' else 'The Technical Consultant verified the customer and sent it to the Department Head.' end, 'customer', p_customer);
end $function$;

create or replace function public.pass_to_team_lead(p_customer uuid, p_team_lead uuid, p_note text DEFAULT NULL::text)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v public.customers;
  o public.customer_onboarding;
  v_note text := left(nullif(trim(coalesce(p_note, '')), ''), 1000);
  v_support uuid;
begin
  select * into v from public.customers where id = p_customer for update;
  v_support := coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = p_customer), v.department_id);
  if v.id is null or not (private.is_super_admin()
       or (private.my_role() = 'DEPARTMENT_HEAD' and v_support = private.my_department_id())) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into o from public.customer_onboarding where customer_id = p_customer for update;
  if o.customer_id is null or o.handover_stage not in ('DEPARTMENT_HEAD', 'TEAM_LEAD') then
    raise exception 'CONFLICT: This customer is not waiting to be passed to a Team Lead.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles p
                  join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
                  where p.id = p_team_lead and p.role = 'TEAM_HEAD'
                    and p.status = 'ACTIVE' and p.department_id = v_support) then
    raise exception 'VALIDATION_ERROR: Choose an active Support Team Lead of this department.' using errcode = 'P0001';
  end if;

  update public.customer_onboarding
     set handover_stage = 'TEAM_LEAD', team_lead_id = p_team_lead, passed_to_team_lead_at = now(),
         passed_to_team_lead_by = (select private.my_id()), team_member_id = null, assigned_to_member_at = null,
         assigned_to_member_by = null, handover_note = coalesce(v_note, handover_note)
   where customer_id = p_customer;
  perform private.record_support_handover(p_customer, p_team_lead, null, 'Passed to a Team Lead by the Department Head');
  perform private.log_customer_activity(p_customer, 'PASSED_TO_TEAM_LEAD',
    format('Passed to Team Lead %s', (select full_name from public.profiles where id = p_team_lead)) || coalesce(' · ' || v_note, ''));
  perform private.write_audit('HANDOVER_TO_TEAM_LEAD', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('team_lead', p_team_lead, 'note', v_note, 'support_department_id', v_support));
  perform private.notify(p_team_lead, 'HANDOVER_TO_TEAM_LEAD', format('New client for your team: %s', coalesce(v.company, v.name)),
    coalesce(v_note, 'The Department Head passed this client to you. Keep it or assign it to a team member.'), 'customer', p_customer);
end $function$;

create or replace function public.assign_to_team_member(p_customer uuid, p_member uuid, p_note text DEFAULT NULL::text)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v public.customers;
  o public.customer_onboarding;
  v_note text := left(nullif(trim(coalesce(p_note, '')), ''), 1000);
  v_lead_team uuid;
  v_name text;
  v_support uuid;
  v_by_head boolean := false;
begin
  select * into o from public.customer_onboarding where customer_id = p_customer for update;
  if o.customer_id is null then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into v from public.customers where id = p_customer for update;
  v_support := coalesce((select a.support_department_id from public.customer_support_assignments a where a.customer_id = p_customer), v.department_id);
  -- (null-safe: with no Team Lead chosen yet, "team_lead_id = me" is null, and "not (false or null)" would skip this whole check)
  if not (private.is_super_admin() or coalesce(o.team_lead_id = (select private.my_id()), false)) then
    -- NEW: the Department Head of the Support department, only while that department has no Support Team Lead and none was chosen for this customer
    if private.my_role() = 'DEPARTMENT_HEAD' and v_support = private.my_department_id() and o.team_lead_id is null
       and not private.support_department_has_lead(v_support) then
      v_by_head := true;
    else
      raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
    end if;
  end if;
  if o.handover_stage not in ('TEAM_LEAD', 'TEAM_MEMBER') and not (v_by_head and o.handover_stage = 'DEPARTMENT_HEAD') then
    raise exception 'CONFLICT: This customer has not been passed to a Team Lead yet.' using errcode = 'P0001';
  end if;
  if v_by_head then
    -- the Department Head keeps it, or gives it to an active Team Member of the Support department
    if not (p_member = (select private.my_id())
            or exists (select 1 from public.profiles p join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
                        where p.id = p_member and p.role = 'TEAM_MEMBER' and p.status = 'ACTIVE' and p.department_id = v_support)) then
      raise exception 'VALIDATION_ERROR: Choose yourself or an active Support Team Member of this department.' using errcode = 'P0001';
    end if;
  else
    select p.team_id into v_lead_team from public.profiles p
      join public.teams t on t.id = p.team_id and (t.division = 'SUPPORT' or private.team_unified(t.id))
     where p.id = o.team_lead_id;
    if v_lead_team is null then
      raise exception 'CONFLICT: Only a Support Team Lead can assign this client.' using errcode = 'P0001';
    end if;
    if not (p_member = o.team_lead_id
            -- a Team Lead gives a client only to their OWN Team Members (the direct lead), not to another lead's people on the same team
            or exists (select 1 from public.profiles p where p.id = p_member and p.role = 'TEAM_MEMBER'
                        and p.status = 'ACTIVE' and p.team_id = v_lead_team and private.direct_lead_of(p.id) = o.team_lead_id)) then
      raise exception 'VALIDATION_ERROR: Choose an active Team Member of your team.' using errcode = 'P0001';
    end if;
  end if;
  if o.handover_stage = 'TEAM_MEMBER' and o.team_member_id = p_member then
    raise exception 'CONFLICT: The customer is already assigned to this person.' using errcode = 'P0001';
  end if;

  update public.customer_onboarding
     set handover_stage = 'TEAM_MEMBER', team_member_id = p_member, assigned_to_member_at = now(),
         assigned_to_member_by = (select private.my_id()), handover_note = coalesce(v_note, handover_note)
   where customer_id = p_customer;
  perform private.record_support_handover(p_customer, o.team_lead_id, p_member,
    case when v_by_head then 'Assigned by the Department Head (no Team Lead in the department)' else 'Assigned by the Team Lead' end);
  select full_name into v_name from public.profiles where id = p_member;
  perform private.log_customer_activity(p_customer, 'ASSIGNED_TO_TEAM_MEMBER',
    case when p_member = o.team_lead_id then format('Kept by Team Lead %s', v_name) else format('Assigned to %s', v_name) end
    || coalesce(' · ' || v_note, ''));
  perform private.write_audit('HANDOVER_TO_TEAM_MEMBER', 'customer', p_customer, v.department_id, v.team_id,
    jsonb_build_object('team_member', p_member, 'kept_by_lead', p_member = o.team_lead_id, 'note', v_note,
                       'by_department_head', v_by_head, 'support_department_id', v_support));
  perform private.notify(p_member, 'HANDOVER_TO_TEAM_MEMBER', format('New client assigned to you: %s', coalesce(v.company, v.name)),
    coalesce(v_note, case when v_by_head then 'Your Department Head assigned this client to you.' else 'Your Team Lead assigned this client to you.' end), 'customer', p_customer);
end $function$;

-- ---------------------------------------------------------------------------
-- 4. Policies: the Support department of a customer reads it; the customer's own Support people no longer see what was routed away from them in these queues
-- ---------------------------------------------------------------------------
drop policy if exists customers_select_review on public.customers;
create policy customers_select_review on public.customers for select to authenticated using (
  lifecycle_stage in ('ONBOARDING', 'CUSTOMER') and private.onboarding_with_consultant(id)
  and ((private.onboarding_route(id) = 'META' and private.in_verifier_scope(department_id))
    or (department_id = (select private.my_support_department_id()) and private.consult_visible(id)
        and id not in (select private.support_routed_away_customer_ids((select private.my_support_department_id()))))
    or (id in (select private.support_assigned_customer_ids((select private.my_support_department_id()))) and private.consult_visible(id))));

drop policy if exists customers_select_dh_handover on public.customers;
create policy customers_select_dh_handover on public.customers for select to authenticated
  using ((select private.my_role()) = 'DEPARTMENT_HEAD'
         and lifecycle_stage in ('ONBOARDING', 'CUSTOMER')
         and coalesce((select private.active_head_division()), 'SUPPORT') = 'SUPPORT'
         and private.customer_handed_over(id)
         and ((department_id = (select private.my_department_id())
               and id not in (select private.support_routed_away_customer_ids((select private.my_department_id()))))
              or id in (select private.support_assigned_customer_ids((select private.my_department_id())))));

-- Employee transfer, part 3: "Reassign work" (Super Admin). See docs/EMPLOYEE_TRANSFER.md.
--
-- WHY: part 1 (20270503000100_employee_transfer.sql) refuses to transfer a person who still owns customers, looks after customers (Support Team Member, Team Lead,
-- Meta verifier) or has open tickets, because a customer follows its owner and nothing may move silently. This migration adds the separate, explicit step that
-- clears those holdings: the Super Admin looks at what the person holds, chooses an eligible colleague for each kind of work, and gives a reason.
--
-- WHAT THIS ADDS (additive: no existing function is changed except reassignment_resolve, which gains two branches and keeps every old one word for word):
--   * the Reassignment Required queue accepts two more kinds: CUSTOMER_OWNER and TICKET;
--   * private.work_item_apply: the one place that checks and applies a single item (a customer's Support Team Member / Team Lead / Meta verifier / owner, a ticket);
--   * public.employee_reassign_work_impact(person): what the person holds (counts, the first items) and the colleagues who could take it (the offboarding candidates);
--   * public.employee_reassign_work(person, per-kind colleague, reason, confirm): ONE transaction. An item whose chosen colleague cannot take it, or whose kind has no
--     colleague chosen, goes to the Reassignment Required queue and STAYS with the person until a manager resolves it. Nothing is picked automatically.
--   * public.reassignment_resolve also resolves the two new kinds (the colleague is checked by the same rules).
-- RULES (decision of the owner, 2026-12): an owner changes only to a colleague of the SAME team as the customer, so the customer's team and department do not change
-- and revenue attribution (customers.acquisition_department_id) is never touched; Accounts' payment owner is a different field and is not touched either.
-- Super Admin only, enforced here. Run after 20270503000100_employee_transfer.sql. Safe to run again.

alter table public.reassignment_queue drop constraint if exists reassignment_queue_kind_check;
alter table public.reassignment_queue add constraint reassignment_queue_kind_check
  check (kind in ('CUSTOMER_MEMBER', 'CUSTOMER_LEAD', 'CUSTOMER_VERIFIER', 'MEMBER_LEAD', 'TASK', 'DEPARTMENT_HEAD', 'CUSTOMER_OWNER', 'TICKET'));

-- ---------------------------------------------------------------------------
-- One item: check the colleague, apply the move. Returns null when applied, or the reason it could not be (nothing is changed then).
-- p_department is the department the colleague must belong to for Support work and tickets (the department the person works in).
-- ---------------------------------------------------------------------------
create or replace function private.work_item_apply(p_kind text, p_entity uuid, p_to uuid, p_department uuid, p_by uuid, p_from_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r public.profiles;
  c public.customers;
  k public.support_tickets;
  v_support boolean;
  v_name text;
begin
  select * into r from public.profiles where id = p_to and status = 'ACTIVE';
  if r.id is null then return 'Choose an active colleague.'; end if;
  v_support := exists (select 1 from public.teams tm where tm.id = r.team_id and tm.division = 'SUPPORT');

  if p_kind = 'TICKET' then
    select * into k from public.support_tickets where id = p_entity for update;
    if k.id is null or k.status not in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED') then return 'The ticket is no longer open.'; end if;
    if r.role not in ('TEAM_MEMBER', 'TEAM_HEAD') or not v_support or r.department_id is distinct from p_department then
      return 'Choose a Support colleague of the same department for the tickets.';
    end if;
    update public.support_tickets set assignee_id = r.id, team_id = r.team_id, department_id = r.department_id where id = k.id;
    insert into public.support_ticket_updates (ticket_id, author_id, kind, assignee_id, note)
    values (k.id, p_by, 'ASSIGNED', r.id, left(format('Reassigned from %s: the employee is moving to another department.', p_from_name), 4000));
    perform private.write_audit('TICKET_ASSIGNED', 'support_ticket', k.id, r.department_id, r.team_id,
      jsonb_build_object('ticket_no', k.ticket_no, 'from', k.assignee_id, 'to', r.id, 'reason', 'EMPLOYEE_WORK_REASSIGNED'));
    perform private.notify(r.id, 'TICKET_ASSIGNED', format('Ticket %s: %s', k.ticket_no, k.subject),
      format('Reassigned to you: %s is moving to another department.', p_from_name), 'support_ticket', k.id);
    return null;
  end if;

  select * into c from public.customers where id = p_entity;
  if c.id is null then return 'The customer was not found.'; end if;
  v_name := coalesce(c.company, c.name);

  if p_kind = 'CUSTOMER_MEMBER' then
    if r.role <> 'TEAM_MEMBER' or not v_support or r.department_id is distinct from p_department then return 'Choose a Support Team Member of the same department.'; end if;
    update public.customer_onboarding set team_member_id = r.id, assigned_to_member_at = now(), assigned_to_member_by = p_by where customer_id = c.id;
    perform private.log_customer_activity(c.id, 'ASSIGNED_TO_TEAM_MEMBER', format('Reassigned from %s to %s (%s is moving to another department)', p_from_name, r.full_name, p_from_name));
    perform private.notify(r.id, 'HANDOVER_TO_TEAM_MEMBER', format('Client reassigned to you: %s', v_name), format('%s is moving to another department; you now look after this client.', p_from_name), 'customer', c.id);
  elsif p_kind = 'CUSTOMER_LEAD' then
    if r.role <> 'TEAM_HEAD' or not v_support or r.department_id is distinct from p_department then return 'Choose a Support Team Lead of the same department.'; end if;
    update public.customer_onboarding set team_lead_id = r.id where customer_id = c.id;
    perform private.log_customer_activity(c.id, 'HANDOVER', format('Team Lead changed from %s to %s (%s is moving to another department)', p_from_name, r.full_name, p_from_name));
    perform private.notify(r.id, 'HANDOVER_TO_TEAM_LEAD', format('Client reassigned to you: %s', v_name), format('%s is moving to another department; you are now the Team Lead of this client.', p_from_name), 'customer', c.id);
  elsif p_kind = 'CUSTOMER_VERIFIER' then
    if r.role <> 'TEAM_MEMBER' or not private.is_verifier_for(r.id, c.id) then return 'Choose a verifier who covers this customer''s department.'; end if;
    update public.customer_onboarding set meta_verifier_id = r.id, meta_verifier_assigned_at = now(), meta_verifier_assigned_by = p_by where customer_id = c.id;
    perform private.notify(r.id, 'META_VERIFIER_ASSIGNED', format('New Meta verification: %s', v_name), format('%s is moving to another department; you are now the verifier of this client.', p_from_name), 'customer', c.id);
  elsif p_kind = 'CUSTOMER_OWNER' then
    -- the customer's team and department follow its owner, so the new owner must be in the customer's own team: nothing about the customer's placement changes
    if r.role not in ('TEAM_MEMBER', 'TEAM_HEAD') or r.team_id is null or r.team_id is distinct from c.team_id then
      return 'Choose a colleague of the customer''s own team as the new owner (the customer''s team and department must not change).';
    end if;
    update public.customers set owner_id = r.id where id = c.id;
    perform private.log_customer_activity(c.id, 'OWNER_CHANGED', format('Owner changed from %s to %s (%s is moving to another department)', p_from_name, r.full_name, p_from_name));
    perform private.notify(r.id, 'REASSIGNED_TO_YOU', format('Customer reassigned to you: %s', v_name), format('%s is moving to another department; you now own this customer.', p_from_name), 'customer', c.id);
  else
    return 'Unknown kind of work.';
  end if;
  return null;
end $$;
revoke all on function private.work_item_apply(text, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the person holds, and who could take it (read-only)
-- ---------------------------------------------------------------------------
create or replace function public.employee_reassign_work_impact(p_profile uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.profiles;
  s jsonb;
begin
  perform private.employee_transfer_admin();
  select * into t from public.profiles where id = p_profile;
  if t.id is null or t.role = 'SUPER_ADMIN' then
    raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001';
  end if;
  s := private.offboarding_scan(t.id);
  return jsonb_build_object(
    'employee', jsonb_build_object('id', t.id, 'name', t.full_name, 'role', t.role, 'status', t.status,
                                   'department', (select d.name from public.departments d where d.id = t.department_id),
                                   'team', (select x.name from public.teams x where x.id = t.team_id)),
    'counts', jsonb_build_object(
      'customersOwned', jsonb_array_length(s -> 'customersOwned'), 'customersAsMember', jsonb_array_length(s -> 'customersAsMember'),
      'customersAsLead', jsonb_array_length(s -> 'customersAsLead'), 'customersAsVerifier', jsonb_array_length(s -> 'customersAsVerifier'),
      'openTickets', (select count(*) from public.support_tickets k where k.assignee_id = t.id and k.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED'))),
    'items', jsonb_build_object(
      'customersOwned', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', coalesce(c.company, c.name))), '[]'::jsonb)
                           from (select c0.id, c0.company, c0.name from public.customers c0 where c0.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersOwned') j) order by coalesce(c0.company, c0.name) limit 100) c),
      'customersAsMember', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', coalesce(c.company, c.name))), '[]'::jsonb)
                              from (select c0.id, c0.company, c0.name from public.customers c0 where c0.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsMember') j) order by coalesce(c0.company, c0.name) limit 100) c),
      'customersAsLead', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', coalesce(c.company, c.name))), '[]'::jsonb)
                            from (select c0.id, c0.company, c0.name from public.customers c0 where c0.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsLead') j) order by coalesce(c0.company, c0.name) limit 100) c),
      'customersAsVerifier', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', coalesce(c.company, c.name))), '[]'::jsonb)
                                from (select c0.id, c0.company, c0.name from public.customers c0 where c0.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsVerifier') j) order by coalesce(c0.company, c0.name) limit 100) c),
      'openTickets', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'label', format('%s: %s', k.ticket_no, k.subject))), '[]'::jsonb)
                        from (select k0.id, k0.ticket_no, k0.subject from public.support_tickets k0 where k0.assignee_id = t.id and k0.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED') order by k0.ticket_no limit 100) k)),
    'waitingInQueue', (select count(*) from public.reassignment_queue q where q.from_profile = t.id and q.resolved_at is null),
    'candidates', case when t.status = 'ACTIVE' and t.role <> 'DEPARTMENT_HEAD' then private.offboarding_candidates(t.id) else '[]'::jsonb end,
    'canReassign', t.status = 'ACTIVE');
end $$;
revoke all on function public.employee_reassign_work_impact(uuid) from public, anon;
grant execute on function public.employee_reassign_work_impact(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The reassignment: one transaction
-- ---------------------------------------------------------------------------
create or replace function public.employee_reassign_work(
  p_profile uuid, p_to_member uuid default null, p_to_lead uuid default null, p_to_verifier uuid default null,
  p_to_owner uuid default null, p_to_tickets uuid default null, p_reason text default null, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.employee_transfer_admin();
  t public.profiles;
  v_reason text := left(nullif(btrim(coalesce(p_reason, '')), ''), 500);
  v_cand jsonb;
  s jsonb;
  x record;
  v_pick uuid;
  v_err text;
  v_moved jsonb := jsonb_build_object('owner', 0, 'member', 0, 'lead', 0, 'verifier', 0, 'tickets', 0);
  v_queued integer := 0;
  v_after jsonb;
  h record;
begin
  if p_confirm is not true then
    raise exception 'VALIDATION_ERROR: Confirm the reassignment after checking the summary.' using errcode = 'P0001';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'VALIDATION_ERROR: Give the reason for reassigning this work.' using errcode = 'P0001';
  end if;
  select * into t from public.profiles where id = p_profile for update;
  if t.id is null or t.role = 'SUPER_ADMIN' then
    raise exception 'NOT_FOUND: Employee not found.' using errcode = 'P0001';
  end if;
  if t.status <> 'ACTIVE' then
    raise exception 'CONFLICT: Only the work of an active employee is reassigned here. For someone who is leaving the company use Offboard.' using errcode = 'P0001';
  end if;
  -- every chosen colleague must be one the offboarding would allow (the same kind of colleague; never an automatic pick)
  v_cand := private.offboarding_candidates(t.id);
  for v_pick in select u from unnest(array[p_to_member, p_to_lead, p_to_verifier, p_to_owner, p_to_tickets]) u where u is not null loop
    if not exists (select 1 from jsonb_array_elements(v_cand) c where (c ->> 'id')::uuid = v_pick) then
      raise exception 'VALIDATION_ERROR: Choose an active colleague who can take this work (the list in the summary).' using errcode = 'P0001';
    end if;
  end loop;
  s := private.offboarding_scan(t.id);

  for x in
    select 'CUSTOMER_OWNER' as kind, 'owner' as key, c.id as entity, c.department_id as dept, c.team_id as team, coalesce(c.company, c.name) as label, p_to_owner as pick
      from public.customers c where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersOwned') j)
    union all
    select 'CUSTOMER_MEMBER', 'member', c.id, t.department_id, t.team_id, coalesce(c.company, c.name), p_to_member
      from public.customers c where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsMember') j)
    union all
    select 'CUSTOMER_LEAD', 'lead', c.id, t.department_id, t.team_id, coalesce(c.company, c.name), p_to_lead
      from public.customers c where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsLead') j)
    union all
    select 'CUSTOMER_VERIFIER', 'verifier', c.id, c.department_id, c.team_id, coalesce(c.company, c.name), p_to_verifier
      from public.customers c where c.id in (select (j)::uuid from jsonb_array_elements_text(s -> 'customersAsVerifier') j)
    union all
    select 'TICKET', 'tickets', k.id, t.department_id, t.team_id, format('%s: %s', k.ticket_no, k.subject), p_to_tickets
      from public.support_tickets k where k.assignee_id = t.id and k.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED')
  loop
    v_err := case when x.pick is null then 'No colleague was chosen for this kind of work.'
                  else private.work_item_apply(x.kind, x.entity, x.pick, t.department_id, v_admin, t.full_name) end;
    if v_err is null then
      v_moved := jsonb_set(v_moved, array[x.key], to_jsonb((v_moved ->> x.key)::int + 1));
      -- an item that was waiting in the queue is no longer waiting
      update public.reassignment_queue set resolved_at = now(), resolved_by = v_admin, resolved_to = x.pick
       where kind = x.kind and entity_id = x.entity and resolved_at is null;
    else
      perform private.queue_reassignment(x.kind, x.entity, x.dept, x.team, t.id, x.label, left(format('Transfer: %s', v_reason), 500));
      v_queued := v_queued + 1;
    end if;
  end loop;

  s := private.offboarding_scan(t.id);
  v_after := jsonb_build_object(
    'customersOwned', jsonb_array_length(s -> 'customersOwned'), 'customersAsMember', jsonb_array_length(s -> 'customersAsMember'),
    'customersAsLead', jsonb_array_length(s -> 'customersAsLead'), 'customersAsVerifier', jsonb_array_length(s -> 'customersAsVerifier'),
    'openTickets', (select count(*) from public.support_tickets k where k.assignee_id = t.id and k.status in ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'ESCALATED')));
  perform private.write_audit('EMPLOYEE_WORK_REASSIGNED', 'profile', t.id, t.department_id, t.team_id,
    jsonb_build_object('reason', v_reason, 'moved', v_moved, 'queued', v_queued, 'remaining', v_after,
      'to', jsonb_strip_nulls(jsonb_build_object('owner', p_to_owner, 'member', p_to_member, 'lead', p_to_lead, 'verifier', p_to_verifier, 'tickets', p_to_tickets))));
  if v_queued > 0 then
    for h in select m.id from public.profiles m where m.status = 'ACTIVE' and m.id <> t.id and (
               (m.role = 'DEPARTMENT_HEAD' and m.department_id is not distinct from t.department_id) or m.id = private.owner_of_department(private.base_department(t.department_id))) loop
      perform private.notify(h.id, 'REASSIGNMENT_REQUIRED', format('Reassignment required: %s', t.full_name),
        format('%s item%s waiting in the Reassignment Required queue.', v_queued, case when v_queued = 1 then ' is' else 's are' end), 'profile', t.id);
    end loop;
  end if;
  return jsonb_build_object('moved', v_moved, 'queued', v_queued, 'remaining', v_after,
    'stillBlocks', (v_after ->> 'customersOwned')::int + (v_after ->> 'customersAsMember')::int + (v_after ->> 'customersAsLead')::int
                   + (v_after ->> 'customersAsVerifier')::int + (v_after ->> 'openTickets')::int > 0);
end $$;
revoke all on function public.employee_reassign_work(uuid, uuid, uuid, uuid, uuid, uuid, text, boolean) from public, anon;
grant execute on function public.employee_reassign_work(uuid, uuid, uuid, uuid, uuid, uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- The queue also resolves the two new kinds. Every old branch is the 20261223000400 body, unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.reassignment_resolve(p_item uuid, p_to uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q public.reassignment_queue;
  r public.profiles;
  c public.customers;
  v_err text;
begin
  select * into q from public.reassignment_queue where id = p_item and resolved_at is null for update;
  if q.id is null or not private.may_work_reassignment(q.department_id) then
    raise exception 'NOT_FOUND: Item not found.' using errcode = 'P0001';
  end if;
  if q.kind = 'DEPARTMENT_HEAD' then
    -- resolved by the Super Admin / Operations Head once the department has a head again (create or assign one first)
    if not exists (select 1 from public.profiles h where h.role = 'DEPARTMENT_HEAD' and h.status = 'ACTIVE' and h.department_id = q.department_id) then
      raise exception 'CONFLICT: The department has no active Department Head yet.' using errcode = 'P0001';
    end if;
  else
    select * into r from public.profiles where id = p_to and status = 'ACTIVE';
    if r.id is null then
      raise exception 'VALIDATION_ERROR: Choose an active colleague.' using errcode = 'P0001';
    end if;
    if q.kind in ('CUSTOMER_MEMBER', 'CUSTOMER_LEAD', 'CUSTOMER_VERIFIER') then
      select * into c from public.customers where id = q.entity_id;
      if c.id is null or c.department_id is distinct from r.department_id and not (q.kind = 'CUSTOMER_VERIFIER' and private.is_verifier_for(r.id, c.id)) then
        raise exception 'VALIDATION_ERROR: Choose a colleague of the customer''s department.' using errcode = 'P0001';
      end if;
      -- a client is looked after by the Support team: a Sales colleague of the same department is not eligible
      if q.kind in ('CUSTOMER_MEMBER', 'CUSTOMER_LEAD') and not exists (select 1 from public.teams tm where tm.id = r.team_id and tm.division = 'SUPPORT') then
        raise exception 'VALIDATION_ERROR: Choose a colleague of the Support team.' using errcode = 'P0001';
      end if;
      if q.kind = 'CUSTOMER_MEMBER' then
        if r.role <> 'TEAM_MEMBER' then raise exception 'VALIDATION_ERROR: Choose a Team Member.' using errcode = 'P0001'; end if;
        update public.customer_onboarding set team_member_id = r.id, assigned_to_member_at = now(), assigned_to_member_by = (select private.my_id()) where customer_id = c.id;
      elsif q.kind = 'CUSTOMER_LEAD' then
        if r.role <> 'TEAM_HEAD' then raise exception 'VALIDATION_ERROR: Choose a Team Lead.' using errcode = 'P0001'; end if;
        update public.customer_onboarding set team_lead_id = r.id where customer_id = c.id;
      else
        if not private.is_verifier_for(r.id, c.id) then raise exception 'VALIDATION_ERROR: Choose a verifier who covers this customer''s department.' using errcode = 'P0001'; end if;
        update public.customer_onboarding set meta_verifier_id = r.id, meta_verifier_assigned_at = now(), meta_verifier_assigned_by = (select private.my_id()) where customer_id = c.id;
      end if;
      perform private.notify(r.id, 'REASSIGNED_TO_YOU', format('Client reassigned to you: %s', coalesce(c.company, c.name)), 'A manager assigned this client to you.', 'customer', c.id);
    elsif q.kind = 'MEMBER_LEAD' then
      perform public.assign_direct_lead(q.entity_id, r.id);
    elsif q.kind in ('CUSTOMER_OWNER', 'TICKET') then
      -- the same checks as the direct reassignment; for a ticket the queue's department is the department the person worked in
      v_err := private.work_item_apply(q.kind, q.entity_id, r.id, q.department_id, (select private.my_id()),
                                       coalesce((select p.full_name from public.profiles p where p.id = q.from_profile), 'a former colleague'));
      if v_err is not null then
        raise exception 'VALIDATION_ERROR: %', v_err using errcode = 'P0001';
      end if;
    else
      update public.work_tasks set assignee_id = r.id, updated_at = now() where id = q.entity_id;
      perform private.notify(r.id, 'TASK_ASSIGNED', format('Task reassigned to you: %s', q.label), 'A manager assigned this task to you.', 'work_task', q.entity_id);
    end if;
  end if;
  update public.reassignment_queue set resolved_at = now(), resolved_by = (select private.my_id()), resolved_to = p_to where id = q.id;
  perform private.write_audit('REASSIGNMENT_RESOLVED', 'profile', coalesce(q.from_profile, q.entity_id), q.department_id, q.team_id,
    jsonb_build_object('kind', q.kind, 'entity', q.entity_id, 'to', p_to));
  return jsonb_build_object('resolved', q.id, 'to', p_to);
end $$;
revoke all on function public.reassignment_resolve(uuid, uuid) from public, anon;
grant execute on function public.reassignment_resolve(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';

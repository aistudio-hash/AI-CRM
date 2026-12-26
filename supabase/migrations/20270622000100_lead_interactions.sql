-- =============================================================================
-- Contact history of a lead (docs/LEAD_WORKSPACE.md; PR 3 of the plan in
-- docs/superpowers/specs/2026-12-24-sheets-lead-upload-sales-workspace-plan.md).
--
-- Every attempt to reach a lead: the channel, what happened (outcome), what was discussed, what the customer needs and objects to, and the next action.
-- ADDITIVE: one table and two functions; nothing existing is changed. The contact count and the last contact are worked out from this table (no counters to keep
-- in step). Append-only: a wrong entry is answered by a new one, so the history stays honest. Safe to run twice.
-- =============================================================================

create table if not exists public.lead_interactions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  channel text not null check (channel in ('CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'VISIT', 'OTHER')),
  outcome text not null check (outcome in ('CONNECTED', 'NO_ANSWER', 'BUSY', 'NOT_REACHABLE', 'CALL_BACK_LATER', 'WRONG_NUMBER', 'MESSAGE_SENT', 'REPLIED', 'MET')),
  summary text not null check (length(summary) between 3 and 2000),
  requirements text check (requirements is null or length(requirements) <= 2000),
  objections text check (objections is null or length(objections) <= 2000),
  next_action text check (next_action is null or length(next_action) <= 500),
  next_action_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  occurred_at timestamptz not null default now()
);
create index if not exists lead_interactions_customer_idx on public.lead_interactions (customer_id, occurred_at desc);
alter table public.lead_interactions enable row level security;
revoke all on table public.lead_interactions from public, anon, authenticated;   -- read and written only through the functions below

-- Log one contact. SECURITY DEFINER: the caller must be allowed to work on the customer (the check the move to Potential uses), otherwise NOT_FOUND.
-- Side effects, all by existing columns: the timeline gets an entry; a connected contact moves a NEW lead to CONTACTED (the stage follows); a next-action date
-- becomes the lead's next follow-up.
create or replace function public.lead_interaction_add(p_lead uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers := private.lock_accessible_customer(p_lead);
  v_channel text := upper(btrim(coalesce(p ->> 'channel', '')));
  v_outcome text := upper(btrim(coalesce(p ->> 'outcome', '')));
  v_summary text := nullif(btrim(coalesce(p ->> 'summary', '')), '');
  v_req text := nullif(btrim(coalesce(p ->> 'requirements', '')), '');
  v_obj text := nullif(btrim(coalesce(p ->> 'objections', '')), '');
  v_next text := nullif(btrim(coalesce(p ->> 'nextAction', '')), '');
  v_next_at timestamptz;
  v_id uuid;
begin
  if c.lifecycle_stage = 'CUSTOMER' then
    raise exception 'CONFLICT: This is a customer now. Contacts with customers are recorded by their support tickets.' using errcode = 'P0001';
  end if;
  if c.payment_workflow = 'PENDING_PAYMENT_CONFIRMATION' then
    raise exception 'CONFLICT: This lead is with Accounts for payment confirmation.' using errcode = 'P0001';
  end if;
  if v_channel not in ('CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'VISIT', 'OTHER') then
    raise exception 'VALIDATION_ERROR: Choose how you contacted the lead.' using errcode = 'P0001';
  end if;
  if v_outcome not in ('CONNECTED', 'NO_ANSWER', 'BUSY', 'NOT_REACHABLE', 'CALL_BACK_LATER', 'WRONG_NUMBER', 'MESSAGE_SENT', 'REPLIED', 'MET') then
    raise exception 'VALIDATION_ERROR: Choose what happened.' using errcode = 'P0001';
  end if;
  if v_summary is null or length(v_summary) < 3 then
    raise exception 'VALIDATION_ERROR: Write what happened or was discussed.' using errcode = 'P0001';
  end if;
  if length(v_summary) > 2000 or length(coalesce(v_req, '')) > 2000 or length(coalesce(v_obj, '')) > 2000 or length(coalesce(v_next, '')) > 500 then
    raise exception 'VALIDATION_ERROR: One of the notes is too long.' using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p ->> 'nextActionAt', '')), '') is not null then
    begin
      -- (Postgres also reads words such as 'tomorrow' and 'infinity' as dates: only a written date and time is accepted)
      if (p ->> 'nextActionAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}' then raise exception 'bad date'; end if;
      v_next_at := (p ->> 'nextActionAt')::timestamptz;
    exception when others then
      raise exception 'VALIDATION_ERROR: Enter the next action date and time.' using errcode = 'P0001';
    end;
    if v_next_at < now() - interval '5 minutes' then
      raise exception 'VALIDATION_ERROR: The next action must be in the future.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.lead_interactions (customer_id, channel, outcome, summary, requirements, objections, next_action, next_action_at, created_by)
  values (p_lead, v_channel, v_outcome, v_summary, v_req, v_obj, v_next, v_next_at, private.my_id())
  returning id into v_id;

  perform private.log_customer_activity(p_lead, 'CONTACT_LOGGED',
    initcap(lower(v_channel)) || ' · ' || initcap(replace(lower(v_outcome), '_', ' ')) || ': ' || left(v_summary, 200));

  if v_outcome in ('CONNECTED', 'REPLIED', 'MET') and c.lifecycle_stage = 'LEAD' and c.lead_status = 'NEW' then
    update public.customers set lead_status = 'CONTACTED' where id = p_lead;   -- the sales stage follows (customers_sales_stage)
  end if;
  if v_next_at is not null and c.lifecycle_stage in ('LEAD', 'POTENTIAL') then
    update public.customers set next_follow_up_at = v_next_at where id = p_lead;
  end if;
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.lead_interaction_add(uuid, jsonb) from public, anon;
grant execute on function public.lead_interaction_add(uuid, jsonb) to authenticated;

-- The contact history of a lead (newest first) with the count and the last contact. Only for a customer the caller may see.
create or replace function public.lead_interactions_get(p_lead uuid, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  c public.customers;
begin
  if not private.can_view_customer(p_lead) then
    raise exception 'NOT_FOUND: Customer not found.' using errcode = 'P0001';
  end if;
  select * into c from public.customers where id = p_lead;
  return jsonb_build_object(
    'canLog', c.lifecycle_stage <> 'CUSTOMER' and c.payment_workflow <> 'PENDING_PAYMENT_CONFIRMATION' and private.can_access_customer(p_lead),
    'count', (select count(*) from public.lead_interactions where customer_id = p_lead),
    'lastContactedAt', (select max(occurred_at) from public.lead_interactions where customer_id = p_lead),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'channel', i.channel, 'outcome', i.outcome, 'summary', i.summary, 'requirements', i.requirements,
                                          'objections', i.objections, 'nextAction', i.next_action, 'nextActionAt', i.next_action_at,
                                          'by', p.full_name, 'at', i.occurred_at) order by i.occurred_at desc)
        from (select * from public.lead_interactions where customer_id = p_lead order by occurred_at desc limit v_limit) i
        left join public.profiles p on p.id = i.created_by), '[]'::jsonb));
end $$;
revoke all on function public.lead_interactions_get(uuid, integer) from public, anon;
grant execute on function public.lead_interactions_get(uuid, integer) to authenticated;

notify pgrst, 'reload schema';

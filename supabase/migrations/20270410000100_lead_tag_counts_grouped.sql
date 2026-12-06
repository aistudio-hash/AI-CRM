-- =============================================================================
-- Lead tag counts in one query (API-02, docs/architecture/ARCHITECTURE_AUDIT.md). Additive, safe to run twice, no table, policy or data change.
--
-- Opening the tag filter of the Leads list asks how many of the caller's leads carry each tag, with the list's other filters applied. Until
-- now the API answered with one count query per tag (up to 60 at once, each read as the caller under row security). This function gives
-- the same numbers from one query grouped by tag.
--
-- It runs as the CALLER (security invoker): row security on customers, customer_services and the Crocodial computed columns decides what is
-- counted, exactly as for the list. It decides nothing about who may see what; it only filters and counts.
--
-- p carries the list's filters, already normalised by the API (server/repositories/PipelineRepository.ts, tagCountFilters): the same
-- values the list query uses (the search pattern, the India-day timestamps, today's date, the division's team ids). Filters of the
-- onboarding / consultant / hand-over queues are not handled here: for those the API keeps counting tag by tag.
-- The predicates are added only for the filters given and the values are passed as parameters (never written into the SQL text).
-- Until this migration runs, the API counts tag by tag as before.
-- =============================================================================

create or replace function public.lead_tag_counts(p_tags uuid[], p jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_sql text;
  v_out jsonb;
begin
  if p_tags is null or cardinality(p_tags) = 0 then return '{}'::jsonb; end if;
  if cardinality(p_tags) > 60 then raise exception 'VALIDATION_ERROR: Count at most 60 tags at once.'; end if;
  if p is null or jsonb_typeof(p) <> 'object' or coalesce(p ->> 'stage', '') = '' then
    raise exception 'VALIDATION_ERROR: Choose the pipeline stage.';
  end if;
  if p ?| array['onboarding', 'review', 'forwarded', 'intake', 'addons', 'handover', 'handoverMine'] then
    raise exception 'VALIDATION_ERROR: These filters are not counted here.';
  end if;

  v_sql := 'select c.lead_tag_id, count(*) as n from public.customers c where c.lead_tag_id = any ($1) and c.lifecycle_stage = ($2 ->> ''stage'')';
  if p ? 'mineId' then v_sql := v_sql || ' and c.owner_id = ($2 ->> ''mineId'')::uuid'; end if;
  if p ? 'ownerId' then v_sql := v_sql || ' and c.owner_id = ($2 ->> ''ownerId'')::uuid'; end if;
  if p ? 'teamIds' then
    v_sql := v_sql || ' and c.team_id = any (array(select jsonb_array_elements_text($2 -> ''teamIds''))::uuid[])';
  elsif p ? 'departmentId' then
    v_sql := v_sql || ' and c.department_id = ($2 ->> ''departmentId'')::uuid';
  end if;
  if p ? 'searchPattern' then v_sql := v_sql || ' and c.search_text ilike ($2 ->> ''searchPattern'')'; end if;
  if p ? 'service' then
    v_sql := v_sql || ' and exists (select 1 from public.customer_services s where s.customer_id = c.id and s.service_code = ($2 ->> ''service''))';
  end if;
  if p ? 'source' then v_sql := v_sql || ' and c.lead_source = ($2 ->> ''source'')'; end if;
  if p ? 'leadStatus' then v_sql := v_sql || ' and c.lead_status = ($2 ->> ''leadStatus'')'; end if;
  if p ? 'leadStatuses' then
    v_sql := v_sql || ' and c.lead_status = any (array(select jsonb_array_elements_text($2 -> ''leadStatuses'')))';
  end if;
  if p ? 'crocStatuses' then
    v_sql := v_sql || ' and public.crocodial_status(c) = any (array(select jsonb_array_elements_text($2 -> ''crocStatuses'')))';
  end if;
  if p ? 'crocConnectionId' then v_sql := v_sql || ' and public.crocodial_connection(c) = ($2 ->> ''crocConnectionId'')::uuid'; end if;
  if p ? 'crocBranchId' then v_sql := v_sql || ' and public.crocodial_branch(c) = ($2 ->> ''crocBranchId'')::bigint'; end if;
  if p ? 'createdFrom' then v_sql := v_sql || ' and c.created_at >= ($2 ->> ''createdFrom'')::timestamptz'; end if;
  if p ? 'createdTo' then v_sql := v_sql || ' and c.created_at < ($2 ->> ''createdTo'')::timestamptz'; end if;
  if p ? 'teamId' then v_sql := v_sql || ' and c.team_id = ($2 ->> ''teamId'')::uuid'; end if;
  if (p ->> 'noFollowUp')::boolean then v_sql := v_sql || ' and c.next_follow_up_at is null'; end if;
  if p ? 'followUpFrom' then v_sql := v_sql || ' and c.next_follow_up_at >= ($2 ->> ''followUpFrom'')::timestamptz'; end if;
  if p ? 'followUpTo' then v_sql := v_sql || ' and c.next_follow_up_at < ($2 ->> ''followUpTo'')::timestamptz'; end if;
  -- the same predicates as the list (and customer_pipeline_counts); `today` is the day the API uses for the list
  case p ->> 'payment'
    when 'AWAITING' then v_sql := v_sql || ' and c.fully_paid = false and c.amount_received = 0 and c.payment_due_date >= ($2 ->> ''today'')::date';
    when 'PART_PAID' then v_sql := v_sql || ' and c.fully_paid = false and c.amount_received > 0 and c.payment_due_date >= ($2 ->> ''today'')::date';
    when 'OVERDUE' then v_sql := v_sql || ' and c.fully_paid = false and c.payment_due_date < ($2 ->> ''today'')::date';
    when 'PAID' then v_sql := v_sql || ' and c.fully_paid = true';
    else null;
  end case;
  -- Leads: those with Accounts for payment confirmation are a tab of their own (`<>` leaves out an empty workflow, as the list does)
  if p ->> 'stage' = 'LEAD' then
    if p ->> 'accounts' = 'WITH_ACCOUNTS' then
      v_sql := v_sql || ' and c.payment_workflow = ''PENDING_PAYMENT_CONFIRMATION''';
    else
      v_sql := v_sql || ' and c.payment_workflow <> ''PENDING_PAYMENT_CONFIRMATION''';
      if p ->> 'accounts' = 'RETURNED' then v_sql := v_sql || ' and c.payment_workflow = ''RETURNED_FROM_ACCOUNTS'''; end if;
    end if;
  end if;

  execute 'select coalesce(jsonb_object_agg(t.lead_tag_id, t.n), ''{}''::jsonb) from (' || v_sql || ' group by c.lead_tag_id) t'
    into v_out using p_tags, p;
  return v_out;
end $$;
revoke all on function public.lead_tag_counts(uuid[], jsonb) from public, anon;
grant execute on function public.lead_tag_counts(uuid[], jsonb) to authenticated;

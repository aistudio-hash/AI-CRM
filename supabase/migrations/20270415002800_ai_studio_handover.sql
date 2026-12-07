-- AI Studio developer management, Phase 10a: the session handover on a task (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §25).
--
-- When a developer (or the AI agent they work with) stops part-way, they leave a handover on the task: a HANDOVER entry of the task's
-- history (the kind exists since 20270414000300; nothing wrote it until now) with structured fields: the agent used, the plan, a summary,
-- what is done, what is pending, the files, the decisions, the tests run and their results, the blockers, the next step and links.
-- It shows in the task's history and, as a "Handover", in the person's daily report (20270415001900 already reads that kind).
--   * public.ai_studio_task_handover(task, handover, request key): by someone working on the task (private.ai_studio_can_work_on: the
--     assignee, a contributor, reviewer or QA on it, or someone who may change it); not on a completed task (nor a cancelled one: the
--     guard of 20270415002300). A summary (10 to 2000 characters) and the next step (3 to 1000) are required; every other field is
--     optional and at most 2000 characters (the agent 100); at most 10 links (http or https). Nothing else is accepted. The same request
--     key again returns the first one. The assignee is told when someone else leaves it.
-- The prompt generator of §25 needs nothing from the database (it is filled in the browser from the task the reader already sees).
--
-- Added: the function. Safe to run twice ("create or replace"). No data is changed or deleted. Rollback: drop the function.

create or replace function public.ai_studio_task_handover(p_task uuid, p_handover jsonb, p_client_request_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_h jsonb := coalesce(p_handover, '{}'::jsonb);
  v_req text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_val text;
  v_max integer;
  v_links jsonb := '[]'::jsonb;
  v_link jsonb;
  t public.ai_studio_tasks;
  v_name text;
  v_id uuid;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_h) <> 'object' then raise exception 'VALIDATION_ERROR: The handover is malformed.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if v_req is not null then
    select u.id into v_id from public.ai_studio_task_updates u where u.task_id = t.id and u.author_id = v_me and u.client_request_id = v_req;
    if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  if t.status = 'COMPLETED' then raise exception 'CONFLICT: A completed task cannot change.' using errcode = 'P0001'; end if;
  if t.status = 'CANCELLED' then raise exception 'CONFLICT: A cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_work_on(t) then raise exception 'FORBIDDEN: Only the people working on this task leave a handover on it.' using errcode = '42501'; end if;

  for v_key in select jsonb_object_keys(v_h) loop
    if v_key not in ('agent', 'plan', 'summary', 'done', 'pending', 'files', 'decisions', 'tests', 'blockers', 'nextStep', 'links') then
      raise exception 'VALIDATION_ERROR: The handover has a field it does not know (%).', left(v_key, 40) using errcode = 'P0001';
    end if;
    if v_key = 'links' then continue; end if;
    if jsonb_typeof(v_h -> v_key) not in ('string', 'null') then
      raise exception 'VALIDATION_ERROR: Write the % as text.', v_key using errcode = 'P0001';
    end if;
    v_val := nullif(btrim(coalesce(v_h ->> v_key, '')), '');
    v_max := case v_key when 'agent' then 100 when 'nextStep' then 1000 else 2000 end;
    if v_val is not null and length(v_val) > v_max then
      raise exception 'VALIDATION_ERROR: The % is too long (at most % characters).', v_key, v_max using errcode = 'P0001';
    end if;
    if v_val is not null then v_out := v_out || jsonb_build_object(v_key, v_val); end if;
  end loop;
  if length(coalesce(v_out ->> 'summary', '')) < 10 then
    raise exception 'VALIDATION_ERROR: Write a summary of the session (10 to 2000 characters).' using errcode = 'P0001';
  end if;
  if length(coalesce(v_out ->> 'nextStep', '')) < 3 then
    raise exception 'VALIDATION_ERROR: Write the exact next step (3 to 1000 characters).' using errcode = 'P0001';
  end if;
  if v_h ? 'links' and jsonb_typeof(v_h -> 'links') <> 'null' then
    if jsonb_typeof(v_h -> 'links') <> 'array' or jsonb_array_length(v_h -> 'links') > 10 then
      raise exception 'VALIDATION_ERROR: Give at most 10 links.' using errcode = 'P0001';
    end if;
    for v_link in select x from jsonb_array_elements(v_h -> 'links') x loop
      if jsonb_typeof(v_link) <> 'string' or not private.ai_studio_url_ok(btrim(v_link #>> '{}')) then
        raise exception 'VALIDATION_ERROR: Each link starts with http:// or https:// (at most 500 characters).' using errcode = 'P0001';
      end if;
      v_links := v_links || to_jsonb(btrim(v_link #>> '{}'));
    end loop;
    if jsonb_array_length(v_links) > 0 then v_out := v_out || jsonb_build_object('links', v_links); end if;
  end if;

  select full_name into v_name from public.profiles where id = v_me;
  insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, client_request_id, details)
  values (t.id, v_me, v_name, 'HANDOVER', t.status, t.progress, v_out ->> 'summary', v_req, v_out)
  returning id into v_id;
  if t.assignee_id is not null and t.assignee_id <> v_me then
    perform private.notify(t.assignee_id, 'AI_STUDIO_TASK_NOTE', format('Handover on %s', t.title), format('%s: %s', v_name, left(v_out ->> 'nextStep', 200)), 'ai_studio_task', t.id);
  end if;
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;
revoke all on function public.ai_studio_task_handover(uuid, jsonb, text) from public, anon;
grant execute on function public.ai_studio_task_handover(uuid, jsonb, text) to authenticated;

notify pgrst, 'reload schema';

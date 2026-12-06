-- AI Studio developer management, Phase 10c: the knowledge base in the CRM's global search (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §26).
--
--   * private.search_ai_studio_knowledge(query, words, limit): the knowledge base's documents and learnings that match every word of the search
--     (title, description, path or address of a document; title, problem, solution, lessons of a learning), with the knowledge base's own
--     rules (20270414002900): only for AI Studio's people; an entry of a project only for the people who see that project; nothing archived.
--     Anyone else gets nothing (not an error: global search is used by every department).
--   * public.global_search: its latest definition (20270221000100_ai_studio_cross_team.sql) copied unchanged, with two groups added at the end:
--     ai_studio_doc and ai_studio_learning. Every other group, its order and its checks are as before.
-- Results carry a kind and an id only; the browser opens them on the Knowledge Base page (a document's address is never taken from search).
--
-- Needs 20270414002900 (the two tables). Added: the helper. Redefined: global_search. Safe to run twice. No data is changed.
-- Rollback: run global_search again from 20270221000100_ai_studio_cross_team.sql, then drop the helper.

create or replace function private.search_ai_studio_knowledge(p_q text, p_tokens text[], p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_role();
  v_seen uuid[];
  v_pats text[];
  v_docs jsonb;
  v_learnings jsonb;
begin
  if auth.uid() is null or v_role is null or coalesce(array_length(p_tokens, 1), 0) = 0 then
    return jsonb_build_object('docs', '[]'::jsonb, 'learnings', '[]'::jsonb);
  end if;
  v_seen := private.ai_studio_seen_projects();
  -- every word must be found; the wildcards of "like" in a word are taken literally
  v_pats := array(select '%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%' from unnest(p_tokens) t);
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id') filter (where (x ->> 'score')::int > 0), '[]'::jsonb) into v_docs
    from (select jsonb_build_object('type', 'ai_studio_doc', 'id', k.id, 'title', k.title,
                   'subtitle', concat_ws(' · ', 'Knowledge base', pr.name),
                   'meta', initcap(lower(replace(k.category, '_', ' '))),
                   'score', greatest(private.search_score(k.title, concat_ws(' ', k.title, k.description, k.repo_path, k.url), p_q, p_tokens), 1)) as x
            from public.ai_studio_kb_links k left join public.ai_studio_projects pr on pr.id = k.project_id
           where k.archived_at is null
             and (k.project_id is null or v_seen is null or k.project_id = any (v_seen))
             and lower(concat_ws(' ', k.title, k.description, k.repo_path, k.url)) like all (v_pats)
           order by k.title limit 100) s;
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id') filter (where (x ->> 'score')::int > 0), '[]'::jsonb) into v_learnings
    from (select jsonb_build_object('type', 'ai_studio_learning', 'id', l.id, 'title', l.title,
                   'subtitle', concat_ws(' · ', 'Learning', t.task_key, pr.name),
                   'score', greatest(private.search_score(l.title, concat_ws(' ', l.title, l.problem, l.solution, l.lessons, t.task_key), p_q, p_tokens), 1)) as x
            from public.ai_studio_learnings l left join public.ai_studio_projects pr on pr.id = l.project_id left join public.ai_studio_tasks t on t.id = l.task_id
           where l.archived_at is null
             and (l.project_id is null or v_seen is null or l.project_id = any (v_seen))
             and lower(concat_ws(' ', l.title, l.problem, l.solution, l.lessons, t.task_key)) like all (v_pats)
           order by l.created_at desc limit 100) s;
  return jsonb_build_object('docs', (select coalesce(jsonb_agg(v), '[]'::jsonb) from (select v from jsonb_array_elements(v_docs) with ordinality a(v, n) where n <= p_limit) z),
                            'learnings', (select coalesce(jsonb_agg(v), '[]'::jsonb) from (select v from jsonb_array_elements(v_learnings) with ordinality a(v, n) where n <= p_limit) z));
end $$;
revoke all on function private.search_ai_studio_knowledge(text, text[], integer) from public, anon;
grant execute on function private.search_ai_studio_knowledge(text, text[], integer) to authenticated;

-- ---------------------------------------------------------------------------
-- global_search: 20270221000100 with the two knowledge base groups (11, 12) added
-- ---------------------------------------------------------------------------
create or replace function public.global_search(p_query text, p_limit integer default 5)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_q text := lower(btrim(regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')));
  v_tokens text[];
  v_digits text;
  v_lim integer := least(greatest(coalesce(p_limit, 5), 1), 20);
  v_role text;
  v_my_dept uuid;
  v_emp jsonb;
  v_cust jsonb;
  v_lead jsonb;
  v_tic jsonb;
  v_dep jsonb;
  v_mtg jsonb;
  v_not jsonb;
  v_cust_ids uuid[];
  v_tic_ids uuid[];
  v_emp_ids uuid[];
  v_active boolean;
  v_ai jsonb;
  v_kb jsonb;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN: Sign in first.' using errcode = '42501';
  end if;
  select c.o_role, c.o_department, coalesce(c.o_active, false) into v_role, v_my_dept, v_active from private.search_caller() c;
  if not coalesce(v_active, false) then
    raise exception 'FORBIDDEN: Your account is not active.' using errcode = '42501';
  end if;
  -- The close-spelling threshold for the trigram "<%" operator, for this transaction only (the helpers below run inside it). It is set here and
  -- not with a function-level "set pg_trgm.word_similarity_threshold" clause: the Supabase SQL editor runs as a role that is not a superuser,
  -- and PostgreSQL refuses that clause from such a role when the pg_trgm library is not yet loaded in the session ("permission denied to set
  -- parameter"), so the migration could not be pasted there.
  perform set_config('pg_trgm.word_similarity_threshold', '0.5', true);
  -- punctuation other than what names, codes, e-mails and numbers use is ignored; at most 100 characters
  v_q := left(btrim(regexp_replace(v_q, '[^[:alnum:]@.+_\- ]', ' ', 'g')), 100);
  v_q := btrim(regexp_replace(v_q, '\s+', ' ', 'g'));
  if length(v_q) < 2 then
    return jsonb_build_object('query', v_q, 'groups', '[]'::jsonb);
  end if;
  v_tokens := array(select t from unnest(string_to_array(v_q, ' ')) t where t <> '' limit 6);
  -- the first word filters through the indexes: a word with digits (an id, a number) first, then the longest; every word must match
  v_tokens := array(select t from unnest(v_tokens) t order by (t ~ '[0-9]') desc, length(t) desc, t);
  v_digits := case when length(private.search_digits(v_q)) >= 4 and v_q ~ '^[0-9+() .\-]+$' then private.search_digits(v_q) end;

  -- the candidates first, as values: the row-level policies then run only on those rows (an id list is a plain, leakproof comparison that
  -- the primary key serves; a function call in the same place would make PostgreSQL apply every policy to every row first)
  v_cust_ids := private.search_customer_candidates(v_q, v_tokens, v_digits, 600);
  v_tic_ids := private.search_ticket_candidates(v_q, v_tokens, 600);
  v_emp_ids := private.search_profile_candidates(v_q, v_tokens, v_digits, 600);

  -- employees (profiles: row-level rule private.can_view_profile)
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id'), '[]'::jsonb) into v_emp
    from (select jsonb_build_object('type', 'employee', 'id', p.id, 'title', p.full_name,
                   'subtitle', concat_ws(' · ', nullif(p.position, ''), d.name),
                   'meta', case when p.status <> 'ACTIVE' then initcap(lower(p.status::text)) end,
                   'score', greatest(private.search_score(p.full_name, concat_ws(' ', p.full_name, p.email, p.position, d.name), v_q, v_tokens),
                                     case when v_digits is not null and private.search_digits(p.phone) like '%' || v_digits || '%' then 75 else 0 end,
                                     case when p.id::text = v_q then 100 else 0 end)) as x
            from public.profiles p
            left join public.departments d on d.id = p.department_id
           where p.id = any(v_emp_ids)
           limit 300) s
   where (x ->> 'score')::int > 0;


  -- customers and leads (customers: the customer row-level policies)
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id') filter (where x ->> 'type' = 'customer'), '[]'::jsonb),
         coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id') filter (where x ->> 'type' = 'lead'), '[]'::jsonb)
    into v_cust, v_lead
    from (select jsonb_build_object('type', case when c.lifecycle_stage = 'LEAD' then 'lead' else 'customer' end, 'id', c.id,
                   'title', coalesce(nullif(c.company, ''), c.name),
                   'subtitle', concat_ws(' · ', case when nullif(c.company, '') is not null then c.name end, c.customer_code, d.name),
                   'meta', initcap(lower(c.status::text)),
                   'score', greatest(private.search_score(coalesce(nullif(c.company, ''), c.name), concat_ws(' ', c.search_text, c.customer_code, d.name), v_q, v_tokens),
                                     private.search_score(c.name, c.name, v_q, v_tokens),
                                     case when lower(coalesce(c.customer_code, '')) = v_q then 100 else 0 end,
                                     case when v_digits is not null and private.search_digits(c.phone) like '%' || v_digits || '%' then 75 else 0 end)) as x
            from public.customers c
            left join public.departments d on d.id = c.department_id
           where c.id = any(v_cust_ids)
           limit 400) s
   where (x ->> 'score')::int > 0;

  -- support tickets (support_tickets: the ticket row-level policies)
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id'), '[]'::jsonb) into v_tic
    from (select jsonb_build_object('type', 'ticket', 'id', t.id, 'title', t.subject,
                   'subtitle', concat_ws(' · ', t.ticket_no, initcap(lower(replace(t.status::text, '_', ' ')))),
                   'meta', initcap(lower(t.priority::text)),
                   'score', greatest(private.search_score(t.subject, concat_ws(' ', t.subject, t.ticket_no, t.category), v_q, v_tokens),
                                     case when lower(coalesce(t.ticket_no, '')) = v_q or lower(coalesce(t.ticket_no, '')) like '%-' || v_q then 100 else 0 end)) as x
            from public.support_tickets t
           where t.id = any(v_tic_ids)
           order by t.created_at desc
           limit 300) s
   where (x ->> 'score')::int > 0;

  -- departments: the Managing Director all, a head / CEO their scopes, others their own
  select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'title', x ->> 'id'), '[]'::jsonb) into v_dep
    from (select jsonb_build_object('type', 'department', 'id', d.id, 'title', d.name,
                   'subtitle', (select string_agg(h.full_name, ', ' order by h.full_name) from public.profiles h
                                 where h.department_id = d.id and h.role = 'DEPARTMENT_HEAD' and h.status = 'ACTIVE'),
                   'score', private.search_score(d.name, concat_ws(' ', d.name, d.slug), v_q, v_tokens)) as x
            from public.departments d
           where (v_role = 'SUPER_ADMIN'
                  or d.id = v_my_dept
                  or (v_role = 'DEPARTMENT_HEAD' and exists (select 1 from private.scopes_of(auth.uid()) s where s.department_id = d.id)))
             and (lower(d.name) like '%' || v_tokens[1] || '%' or lower(coalesce(d.slug, '')) like '%' || v_tokens[1] || '%'
                  or (length(v_q) >= 4 and extensions.similarity(lower(d.name), v_q) >= 0.45))) s
   where (x ->> 'score')::int > 0;

  v_mtg := private.search_meetings(v_q, v_tokens, v_lim + 1);
  v_not := private.search_notices(v_q, v_tokens, v_lim + 1);
  -- AI Studio tasks, projects and daily reports, with the AI Studio pages' own checks
  v_ai := private.search_ai_studio(v_q, v_tokens, v_lim + 1);
  -- (20270414003000) the AI Studio knowledge base: documents and learnings, with the knowledge base's own checks
  v_kb := private.search_ai_studio_knowledge(v_q, v_tokens, v_lim + 1);

  return jsonb_build_object('query', v_q, 'groups', (
    select coalesce(jsonb_agg(jsonb_build_object('type', g.type, 'items', (select coalesce(jsonb_agg(e), '[]'::jsonb) from (select e from jsonb_array_elements(g.items) with ordinality a(e, n) where n <= v_lim) z),
                                                 'hasMore', jsonb_array_length(g.items) > v_lim) order by g.ord), '[]'::jsonb)
      from (values (1, 'employee', v_emp), (2, 'customer', v_cust), (3, 'lead', v_lead), (4, 'meeting', v_mtg), (5, 'ticket', v_tic),
                   (6, 'department', v_dep), (7, 'notice', v_not), (8, 'ai_studio_task', v_ai -> 'tasks'), (9, 'ai_studio_project', v_ai -> 'projects'),
                   (10, 'ai_studio_report', v_ai -> 'reports'), (11, 'ai_studio_doc', v_kb -> 'docs'), (12, 'ai_studio_learning', v_kb -> 'learnings')) g(ord, type, items)
     where jsonb_array_length(g.items) > 0));
end $$;
revoke all on function public.global_search(text, integer) from public, anon;
grant execute on function public.global_search(text, integer) to authenticated, service_role;

notify pgrst, 'reload schema';

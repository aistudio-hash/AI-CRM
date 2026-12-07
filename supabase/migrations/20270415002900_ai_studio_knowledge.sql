-- AI Studio developer management, Phase 10b: the knowledge base and learnings (docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §26).
--
--   * ai_studio_kb_links: a link to a document (a web address, or a path in the repository opened on GitHub), with a category, an optional
--     project and a description. Links, not copies: the repository's documents stay the source. Seeded with the canonical documents.
--   * ai_studio_learnings: what was learned on a piece of work (problem, root cause, solution, files, decisions, lessons, prevention, tests,
--     limitations), optionally linked to a task. The task window offers one when a Large / Complex task or a bug fix is done (not required).
--   * Reading (any AI Studio role): an entry without a project is for everyone in AI Studio; one with a project for the people who see that
--     project (private.ai_studio_sees_project: the Managing Director, the Department Head, its members, its lead, its assignees).
--   * Writing: anyone in AI Studio adds (on a project they see; a learning on a task they are on); the author changes or archives their own,
--     a Team Lead, the Department Head and the Managing Director any. Nothing is deleted: an entry is archived.
--   * public.ai_studio_kb_list(query, category, project, offset, limit, id), public.ai_studio_kb_save(id, link), public.ai_studio_kb_archive(id);
--     public.ai_studio_learnings_list(query, project, task, offset, limit), public.ai_studio_learning_get(id),
--     public.ai_studio_learning_save(id, learning, request key), public.ai_studio_learning_archive(id).
-- The global search section of §26 is left for a later step (global_search is shared by every page).
--
-- Added: two tables (RLS on, no grants: read and written only through the functions), their indexes, the functions, the seed links.
-- Safe to run twice. No existing data is changed or deleted. Rollback: drop the functions and the two tables.

create table if not exists public.ai_studio_kb_links (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 200),
  category text not null check (category in ('PROJECT_DOCS', 'ARCHITECTURE', 'CODING_STANDARDS', 'DATABASE', 'SECURITY', 'TESTING', 'TROUBLESHOOTING',
                                             'KNOWN_ISSUES', 'ADRS', 'GUIDES', 'RUNBOOKS', 'LEARNINGS', 'AGENT_INSTRUCTIONS')),
  project_id uuid references public.ai_studio_projects(id) on delete set null,
  url text check (url is null or (char_length(url) <= 500 and url ~* '^https?://[^\s<>"]+$')),
  repo_path text check (repo_path is null or (char_length(repo_path) <= 300 and repo_path ~ '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*/?$' and repo_path !~ '(^|/)\.\.(/|$)')),
  description text check (description is null or char_length(description) <= 1000),
  seed_key text unique,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.profiles(id) on delete set null,
  constraint ai_studio_kb_links_target check ((url is null) <> (repo_path is null))
);
alter table public.ai_studio_kb_links enable row level security;
revoke all on table public.ai_studio_kb_links from public, anon, authenticated;
create index if not exists ai_studio_kb_links_open_idx on public.ai_studio_kb_links (category, title) where archived_at is null;
create index if not exists ai_studio_kb_links_project_idx on public.ai_studio_kb_links (project_id) where archived_at is null;

create table if not exists public.ai_studio_learnings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 5 and 200),
  project_id uuid references public.ai_studio_projects(id) on delete set null,
  task_id uuid references public.ai_studio_tasks(id) on delete set null,
  problem text not null check (char_length(problem) between 10 and 4000),
  root_cause text check (root_cause is null or char_length(root_cause) <= 4000),
  solution text not null check (char_length(solution) between 10 and 4000),
  files text check (files is null or char_length(files) <= 4000),
  decisions text check (decisions is null or char_length(decisions) <= 4000),
  lessons text check (lessons is null or char_length(lessons) <= 4000),
  prevention text check (prevention is null or char_length(prevention) <= 4000),
  tests text check (tests is null or char_length(tests) <= 4000),
  limitations text check (limitations is null or char_length(limitations) <= 4000),
  client_request_id text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.profiles(id) on delete set null,
  version integer not null default 1
);
alter table public.ai_studio_learnings enable row level security;
revoke all on table public.ai_studio_learnings from public, anon, authenticated;
create unique index if not exists ai_studio_learnings_request_idx on public.ai_studio_learnings (created_by, client_request_id) where client_request_id is not null;
create index if not exists ai_studio_learnings_open_idx on public.ai_studio_learnings (created_at desc) where archived_at is null;
create index if not exists ai_studio_learnings_task_idx on public.ai_studio_learnings (task_id) where task_id is not null;
create index if not exists ai_studio_learnings_project_idx on public.ai_studio_learnings (project_id) where project_id is not null;

-- the canonical documents of the repository (links to them; their text stays in the repository)
insert into public.ai_studio_kb_links (seed_key, title, category, repo_path, description)
select v.k, v.t, v.c, v.p, v.d from (values
  ('agents', 'Rules for AI coding agents (AGENTS.md)', 'AGENT_INSTRUCTIONS', 'AGENTS.md', 'The canonical rules every coding agent follows in this repository.'),
  ('claude', 'CLAUDE.md', 'AGENT_INSTRUCTIONS', 'CLAUDE.md', 'Points Claude Code to AGENTS.md.'),
  ('eng-readme', 'Engineering guides: where to start', 'GUIDES', 'docs/engineering/README.md', 'Which guide to read for which task.'),
  ('project-context', 'Project context', 'PROJECT_DOCS', 'docs/engineering/PROJECT_CONTEXT.md', 'What the system is, and what is verified about it.'),
  ('architecture-map', 'Architecture map', 'ARCHITECTURE', 'docs/engineering/ARCHITECTURE_MAP.md', 'Where each part of the system lives.'),
  ('code-patterns', 'Code patterns', 'CODING_STANDARDS', 'docs/engineering/CODE_PATTERNS.md', 'How a screen and an API endpoint are written here.'),
  ('database-guide', 'Database guide', 'DATABASE', 'docs/engineering/DATABASE_GUIDE.md', 'Migrations, functions, and what makes the database slow.'),
  ('security-guide', 'Security guide', 'SECURITY', 'docs/engineering/SECURITY_GUIDE.md', 'Row-level security, security definer functions, secrets.'),
  ('testing-guide', 'Testing guide', 'TESTING', 'docs/engineering/TESTING_GUIDE.md', 'Setting up and running the test suites; what a change must test.'),
  ('testing-env', 'The testing environment', 'TESTING', 'docs/TESTING_ENVIRONMENT.md', 'staging, test.amuwacorporation.com and the release to main.'),
  ('performance-guide', 'Performance guide', 'GUIDES', 'docs/engineering/PERFORMANCE_GUIDE.md', 'Measurements and what to do about something slow.'),
  ('business-rules', 'Business rules', 'PROJECT_DOCS', 'docs/engineering/BUSINESS_RULES.md', 'Roles, scopes and the business workflows.'),
  ('role-matrix', 'Role and permission matrix', 'SECURITY', 'docs/ROLE_AND_PERMISSION_MATRIX.md', 'Who may see and do what.'),
  ('infrastructure', 'Infrastructure guide', 'RUNBOOKS', 'docs/engineering/INFRASTRUCTURE_GUIDE.md', 'The server, outages, backups and deployments.'),
  ('dev-workflow', 'Development workflow', 'GUIDES', 'docs/engineering/DEVELOPMENT_WORKFLOW.md', 'The ten steps, the self-review and the hand-over note.'),
  ('learnings', 'Engineering learnings', 'LEARNINGS', 'docs/engineering/ENGINEERING_LEARNINGS.md', 'Traps and causes found before.'),
  ('crocodial', 'Crocodial guide', 'GUIDES', 'docs/engineering/CROCODIAL_GUIDE.md', 'The calling integration.'),
  ('adrs', 'Architecture decision records', 'ADRS', 'docs/architecture/decisions/', 'Why earlier design choices were made.'),
  ('audit', 'Architecture audit and open problems', 'KNOWN_ISSUES', 'docs/architecture/ARCHITECTURE_AUDIT.md', 'The register of known open problems.'),
  ('ai-studio', 'AI Studio', 'PROJECT_DOCS', 'docs/AI_STUDIO.md', 'How the AI Studio workspace works.'),
  ('ai-studio-plan', 'AI Studio developer management plan', 'ARCHITECTURE', 'docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md', 'The plan and the owner''s decisions.')
) v(k, t, c, p, d)
on conflict (seed_key) do nothing;

-- the projects the caller sees, once per call (not per entry)
create or replace function private.ai_studio_seen_projects()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select case when coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD'), false) then null
              else coalesce((select array_agg(p.id) from public.ai_studio_projects p where private.ai_studio_sees_project(p.id)), '{}') end
$$;
revoke all on function private.ai_studio_seen_projects() from public, anon;
grant execute on function private.ai_studio_seen_projects() to authenticated;

-- a free text field of an entry: trimmed, empty is null, at most p_max characters
create or replace function private.ai_studio_kb_text(p jsonb, p_key text, p_max integer, p_label text)
returns text language plpgsql immutable set search_path = '' as $$
declare v text;
begin
  if p ? p_key and jsonb_typeof(p -> p_key) not in ('string', 'null') then
    raise exception 'VALIDATION_ERROR: Write the % as text.', p_label using errcode = 'P0001';
  end if;
  v := nullif(btrim(coalesce(p ->> p_key, '')), '');
  if char_length(v) > p_max then raise exception 'VALIDATION_ERROR: The % is too long (at most % characters).', p_label, p_max using errcode = 'P0001'; end if;
  return v;
end $$;
revoke all on function private.ai_studio_kb_text(jsonb, text, integer, text) from public, anon;
grant execute on function private.ai_studio_kb_text(jsonb, text, integer, text) to authenticated;

-- a search text: at most 100 characters, the wildcards of "like" taken literally
create or replace function private.ai_studio_kb_pattern(p_query text)
returns text language sql immutable set search_path = '' as $$
  select case when nullif(btrim(coalesce(p_query, '')), '') is null then null
              else '%' || replace(replace(replace(left(btrim(p_query), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%' end
$$;
revoke all on function private.ai_studio_kb_pattern(text) from public, anon;
grant execute on function private.ai_studio_kb_pattern(text) to authenticated;

-- ---------------------------------------------------------------------------
-- links
-- ---------------------------------------------------------------------------
-- (an earlier draft of this migration had no p_id; dropping it keeps one function)
drop function if exists public.ai_studio_kb_list(text, text, uuid, integer, integer);
create or replace function public.ai_studio_kb_list(p_query text default null, p_category text default null, p_project uuid default null,
                                                    p_offset integer default 0, p_limit integer default 30, p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_seen uuid[] := private.ai_studio_seen_projects();
  v_pat text := private.ai_studio_kb_pattern(p_query);
  v_off integer := greatest(coalesce(p_offset, 0), 0);
  v_lim integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_total integer;
  v_items jsonb;
begin
  if v_off > 10000 then raise exception 'VALIDATION_ERROR: The position is out of range.' using errcode = 'P0001'; end if;
  if p_category is not null and p_category not in ('PROJECT_DOCS', 'ARCHITECTURE', 'CODING_STANDARDS', 'DATABASE', 'SECURITY', 'TESTING', 'TROUBLESHOOTING',
                                                   'KNOWN_ISSUES', 'ADRS', 'GUIDES', 'RUNBOOKS', 'LEARNINGS', 'AGENT_INSTRUCTIONS') then
    raise exception 'VALIDATION_ERROR: Choose one of the categories.' using errcode = 'P0001';
  end if;
  with f as (
    select k.* from public.ai_studio_kb_links k
     where k.archived_at is null
       and (k.project_id is null or v_seen is null or k.project_id = any (v_seen))
       and (p_category is null or k.category = p_category)
       and (p_project is null or k.project_id = p_project)
       and (p_id is null or k.id = p_id)
       and (v_pat is null or k.title ilike v_pat or k.description ilike v_pat or k.repo_path ilike v_pat or k.url ilike v_pat)
  )
  select (select count(*) from f),
         coalesce((select jsonb_agg(jsonb_build_object(
           'id', x.id, 'title', x.title, 'category', x.category, 'url', x.url, 'repoPath', x.repo_path, 'description', x.description,
           'projectId', x.project_id, 'project', pr.name, 'seeded', x.seed_key is not null,
           'createdBy', cb.full_name, 'updatedAt', x.updated_at,
           'canChange', coalesce(v_role in ('ADMIN', 'HEAD', 'LEAD') or x.created_by = auth.uid(), false)) order by x.category, lower(x.title), x.id)
           from (select * from f order by f.category, lower(f.title), f.id offset v_off limit v_lim) x
           left join public.ai_studio_projects pr on pr.id = x.project_id
           left join public.profiles cb on cb.id = x.created_by), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'offset', v_off, 'items', v_items,
                            'nextOffset', case when v_off + v_lim < v_total then v_off + v_lim end);
end $$;
revoke all on function public.ai_studio_kb_list(text, text, uuid, integer, integer, uuid) from public, anon;
grant execute on function public.ai_studio_kb_list(text, text, uuid, integer, integer, uuid) to authenticated;

create or replace function public.ai_studio_kb_save(p_id uuid, p_link jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  p jsonb := coalesce(p_link, '{}'::jsonb);
  k public.ai_studio_kb_links;
  v_key text;
  v_title text;
  v_cat text;
  v_url text;
  v_path text;
  v_desc text;
  v_project uuid;
  v_id uuid;
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: The link is malformed.' using errcode = 'P0001'; end if;
  for v_key in select jsonb_object_keys(p) loop
    if v_key not in ('title', 'category', 'url', 'repoPath', 'description', 'projectId') then
      raise exception 'VALIDATION_ERROR: The link has a field it does not know (%).', v_key using errcode = 'P0001';
    end if;
  end loop;
  v_title := private.ai_studio_kb_text(p, 'title', 200, 'title');
  if char_length(coalesce(v_title, '')) < 3 then raise exception 'VALIDATION_ERROR: Give the link a title (3 to 200 characters).' using errcode = 'P0001'; end if;
  v_cat := p ->> 'category';
  if v_cat is null or v_cat not in ('PROJECT_DOCS', 'ARCHITECTURE', 'CODING_STANDARDS', 'DATABASE', 'SECURITY', 'TESTING', 'TROUBLESHOOTING',
                                    'KNOWN_ISSUES', 'ADRS', 'GUIDES', 'RUNBOOKS', 'LEARNINGS', 'AGENT_INSTRUCTIONS') then
    raise exception 'VALIDATION_ERROR: Choose one of the categories.' using errcode = 'P0001';
  end if;
  v_url := private.ai_studio_kb_text(p, 'url', 500, 'web address');
  v_path := private.ai_studio_kb_text(p, 'repoPath', 300, 'repository path');
  if (v_url is null) = (v_path is null) then
    raise exception 'VALIDATION_ERROR: Give either a web address or a path in the repository.' using errcode = 'P0001';
  end if;
  if v_url is not null and not private.ai_studio_url_ok(v_url) then
    raise exception 'VALIDATION_ERROR: The web address starts with http:// or https:// (at most 500 characters).' using errcode = 'P0001';
  end if;
  if v_path is not null and (v_path !~ '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*/?$' or v_path ~ '(^|/)\.\.(/|$)') then
    raise exception 'VALIDATION_ERROR: Write the path from the top of the repository, like docs/engineering/DATABASE_GUIDE.md.' using errcode = 'P0001';
  end if;
  v_desc := private.ai_studio_kb_text(p, 'description', 1000, 'description');
  if nullif(p ->> 'projectId', '') is not null then
    begin v_project := (p ->> 'projectId')::uuid;
    exception when invalid_text_representation then raise exception 'VALIDATION_ERROR: The project is malformed.' using errcode = 'P0001'; end;
    if not exists (select 1 from public.ai_studio_projects pr where pr.id = v_project) or not private.ai_studio_sees_project(v_project) then
      raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001';
    end if;
  end if;

  if p_id is null then
    insert into public.ai_studio_kb_links (title, category, project_id, url, repo_path, description, created_by, updated_by)
    values (v_title, v_cat, v_project, v_url, v_path, v_desc, v_me, v_me) returning id into v_id;
    return jsonb_build_object('id', v_id, 'created', true);
  end if;
  select * into k from public.ai_studio_kb_links where id = p_id and archived_at is null for update;
  if k.id is null or (k.project_id is not null and not private.ai_studio_sees_project(k.project_id)) then
    raise exception 'NOT_FOUND: Link not found.' using errcode = 'P0001';
  end if;
  if not coalesce(v_role in ('ADMIN', 'HEAD', 'LEAD') or k.created_by = v_me, false) then
    raise exception 'FORBIDDEN: Only the person who added this link, a Team Lead or the Managing Director changes it.' using errcode = '42501';
  end if;
  update public.ai_studio_kb_links
     set title = v_title, category = v_cat, project_id = v_project, url = v_url, repo_path = v_path, description = v_desc, updated_by = v_me, updated_at = now()
   where id = k.id;
  return jsonb_build_object('id', k.id, 'created', false);
end $$;
revoke all on function public.ai_studio_kb_save(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_kb_save(uuid, jsonb) to authenticated;

create or replace function public.ai_studio_kb_archive(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  k public.ai_studio_kb_links;
begin
  select * into k from public.ai_studio_kb_links where id = p_id for update;
  if k.id is null or (k.project_id is not null and not private.ai_studio_sees_project(k.project_id)) then
    raise exception 'NOT_FOUND: Link not found.' using errcode = 'P0001';
  end if;
  if not coalesce(v_role in ('ADMIN', 'HEAD', 'LEAD') or k.created_by = auth.uid(), false) then
    raise exception 'FORBIDDEN: Only the person who added this link, a Team Lead or the Managing Director removes it.' using errcode = '42501';
  end if;
  if k.archived_at is null then
    update public.ai_studio_kb_links set archived_at = now(), archived_by = auth.uid() where id = k.id;
  end if;
  return jsonb_build_object('id', k.id, 'archived', true);
end $$;
revoke all on function public.ai_studio_kb_archive(uuid) from public, anon;
grant execute on function public.ai_studio_kb_archive(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- learnings
-- ---------------------------------------------------------------------------
create or replace function private.ai_studio_learning_json(l public.ai_studio_learnings, p_full boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', l.id, 'title', l.title, 'projectId', l.project_id, 'project', pr.name, 'taskId', l.task_id, 'taskKey', t.task_key, 'taskTitle', t.title,
    'problem', case when p_full then l.problem else left(l.problem, 300) end,
    'createdBy', cb.full_name, 'createdAt', l.created_at, 'updatedAt', l.updated_at, 'version', l.version,
    'canChange', coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD', 'LEAD') or l.created_by = auth.uid(), false))
    || case when p_full then jsonb_strip_nulls(jsonb_build_object(
         'rootCause', l.root_cause, 'solution', l.solution, 'files', l.files, 'decisions', l.decisions, 'lessons', l.lessons,
         'prevention', l.prevention, 'tests', l.tests, 'limitations', l.limitations)) else '{}'::jsonb end
  from (select 1) one
  left join public.ai_studio_projects pr on pr.id = l.project_id
  left join public.ai_studio_tasks t on t.id = l.task_id
  left join public.profiles cb on cb.id = l.created_by
$$;
revoke all on function private.ai_studio_learning_json(public.ai_studio_learnings, boolean) from public, anon;
grant execute on function private.ai_studio_learning_json(public.ai_studio_learnings, boolean) to authenticated;

create or replace function public.ai_studio_learnings_list(p_query text default null, p_project uuid default null, p_task uuid default null,
                                                           p_offset integer default 0, p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_seen uuid[];
  v_pat text := private.ai_studio_kb_pattern(p_query);
  v_off integer := greatest(coalesce(p_offset, 0), 0);
  v_lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_total integer;
  v_items jsonb;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_seen := private.ai_studio_seen_projects();
  if v_off > 10000 then raise exception 'VALIDATION_ERROR: The position is out of range.' using errcode = 'P0001'; end if;
  with f as (
    select l.* from public.ai_studio_learnings l
     where l.archived_at is null
       and (l.project_id is null or v_seen is null or l.project_id = any (v_seen))
       and (p_project is null or l.project_id = p_project)
       and (p_task is null or l.task_id = p_task)
       and (v_pat is null or l.title ilike v_pat or l.problem ilike v_pat or l.solution ilike v_pat or l.lessons ilike v_pat or l.root_cause ilike v_pat)
  )
  select (select count(*) from f),
         coalesce((select jsonb_agg(private.ai_studio_learning_json(x, false) order by x.created_at desc, x.id)
                     from (select * from f order by f.created_at desc, f.id offset v_off limit v_lim) x), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'offset', v_off, 'items', v_items,
                            'nextOffset', case when v_off + v_lim < v_total then v_off + v_lim end);
end $$;
revoke all on function public.ai_studio_learnings_list(text, uuid, uuid, integer, integer) from public, anon;
grant execute on function public.ai_studio_learnings_list(text, uuid, uuid, integer, integer) to authenticated;

create or replace function public.ai_studio_learning_get(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l public.ai_studio_learnings;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into l from public.ai_studio_learnings where id = p_id and archived_at is null;
  if l.id is null or (l.project_id is not null and not private.ai_studio_sees_project(l.project_id)) then
    raise exception 'NOT_FOUND: Learning not found.' using errcode = 'P0001';
  end if;
  return private.ai_studio_learning_json(l, true);
end $$;
revoke all on function public.ai_studio_learning_get(uuid) from public, anon;
grant execute on function public.ai_studio_learning_get(uuid) to authenticated;

create or replace function public.ai_studio_learning_save(p_id uuid, p_learning jsonb, p_client_request_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_me uuid := auth.uid();
  p jsonb := coalesce(p_learning, '{}'::jsonb);
  v_req text := nullif(btrim(coalesce(p_client_request_id, '')), '');
  v_key text;
  v_title text;
  v_problem text;
  v_solution text;
  v_task uuid;
  v_project uuid;
  v_version integer;
  t public.ai_studio_tasks;
  l public.ai_studio_learnings;
  v_id uuid;
begin
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: The learning is malformed.' using errcode = 'P0001'; end if;
  for v_key in select jsonb_object_keys(p) loop
    if v_key not in ('title', 'projectId', 'taskId', 'problem', 'rootCause', 'solution', 'files', 'decisions', 'lessons', 'prevention', 'tests',
                     'limitations', 'version') then
      raise exception 'VALIDATION_ERROR: The learning has a field it does not know (%).', v_key using errcode = 'P0001';
    end if;
  end loop;
  if p_id is null and v_req is not null then
    select id into v_id from public.ai_studio_learnings where created_by = v_me and client_request_id = v_req;
    if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  v_title := private.ai_studio_kb_text(p, 'title', 200, 'title');
  if char_length(coalesce(v_title, '')) < 5 then raise exception 'VALIDATION_ERROR: Give the learning a title (5 to 200 characters).' using errcode = 'P0001'; end if;
  v_problem := private.ai_studio_kb_text(p, 'problem', 4000, 'problem');
  if char_length(coalesce(v_problem, '')) < 10 then raise exception 'VALIDATION_ERROR: Describe the problem (10 to 4000 characters).' using errcode = 'P0001'; end if;
  v_solution := private.ai_studio_kb_text(p, 'solution', 4000, 'solution');
  if char_length(coalesce(v_solution, '')) < 10 then raise exception 'VALIDATION_ERROR: Describe the solution (10 to 4000 characters).' using errcode = 'P0001'; end if;
  if nullif(p ->> 'taskId', '') is not null then
    begin v_task := (p ->> 'taskId')::uuid;
    exception when invalid_text_representation then raise exception 'VALIDATION_ERROR: The task is malformed.' using errcode = 'P0001'; end;
    select * into t from public.ai_studio_tasks where id = v_task;
    if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
    v_project := t.project_id;  -- a learning on a task belongs to the task's project
  elsif nullif(p ->> 'projectId', '') is not null then
    begin v_project := (p ->> 'projectId')::uuid;
    exception when invalid_text_representation then raise exception 'VALIDATION_ERROR: The project is malformed.' using errcode = 'P0001'; end;
    if not exists (select 1 from public.ai_studio_projects pr where pr.id = v_project) or not private.ai_studio_sees_project(v_project) then
      raise exception 'NOT_FOUND: Project not found.' using errcode = 'P0001';
    end if;
  end if;

  if p_id is null then
    insert into public.ai_studio_learnings (title, project_id, task_id, problem, root_cause, solution, files, decisions, lessons, prevention, tests, limitations,
                                            client_request_id, created_by, updated_by)
    values (v_title, v_project, v_task, v_problem, private.ai_studio_kb_text(p, 'rootCause', 4000, 'root cause'), v_solution,
            private.ai_studio_kb_text(p, 'files', 4000, 'files'), private.ai_studio_kb_text(p, 'decisions', 4000, 'decisions'),
            private.ai_studio_kb_text(p, 'lessons', 4000, 'lessons'), private.ai_studio_kb_text(p, 'prevention', 4000, 'prevention'),
            private.ai_studio_kb_text(p, 'tests', 4000, 'tests'), private.ai_studio_kb_text(p, 'limitations', 4000, 'limitations'),
            v_req, v_me, v_me)
    on conflict (created_by, client_request_id) where client_request_id is not null do nothing
    returning id into v_id;
    if v_id is null then  -- the same request at the same moment
      select id into v_id from public.ai_studio_learnings where created_by = v_me and client_request_id = v_req;
      return jsonb_build_object('id', v_id, 'duplicate', true);
    end if;
    return jsonb_build_object('id', v_id, 'duplicate', false, 'version', 1);
  end if;

  select * into l from public.ai_studio_learnings where id = p_id and archived_at is null for update;
  if l.id is null or (l.project_id is not null and not private.ai_studio_sees_project(l.project_id)) then
    raise exception 'NOT_FOUND: Learning not found.' using errcode = 'P0001';
  end if;
  if not coalesce(v_role in ('ADMIN', 'HEAD', 'LEAD') or l.created_by = v_me, false) then
    raise exception 'FORBIDDEN: Only the person who wrote this learning, a Team Lead or the Managing Director changes it.' using errcode = '42501';
  end if;
  if p ? 'version' then
    begin v_version := (p ->> 'version')::integer;
    exception when invalid_text_representation then raise exception 'VALIDATION_ERROR: The version is malformed.' using errcode = 'P0001'; end;
    if v_version is distinct from l.version then
      raise exception 'CONFLICT: Someone changed this learning since you opened it. Open it again.' using errcode = 'P0001';
    end if;
  end if;
  update public.ai_studio_learnings
     set title = v_title, project_id = v_project, task_id = v_task, problem = v_problem,
         root_cause = private.ai_studio_kb_text(p, 'rootCause', 4000, 'root cause'), solution = v_solution,
         files = private.ai_studio_kb_text(p, 'files', 4000, 'files'), decisions = private.ai_studio_kb_text(p, 'decisions', 4000, 'decisions'),
         lessons = private.ai_studio_kb_text(p, 'lessons', 4000, 'lessons'), prevention = private.ai_studio_kb_text(p, 'prevention', 4000, 'prevention'),
         tests = private.ai_studio_kb_text(p, 'tests', 4000, 'tests'), limitations = private.ai_studio_kb_text(p, 'limitations', 4000, 'limitations'),
         updated_by = v_me, updated_at = now(), version = l.version + 1
   where id = l.id;
  return jsonb_build_object('id', l.id, 'duplicate', false, 'version', l.version + 1);
end $$;
revoke all on function public.ai_studio_learning_save(uuid, jsonb, text) from public, anon;
grant execute on function public.ai_studio_learning_save(uuid, jsonb, text) to authenticated;

create or replace function public.ai_studio_learning_archive(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role text := private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  l public.ai_studio_learnings;
begin
  select * into l from public.ai_studio_learnings where id = p_id for update;
  if l.id is null or (l.project_id is not null and not private.ai_studio_sees_project(l.project_id)) then
    raise exception 'NOT_FOUND: Learning not found.' using errcode = 'P0001';
  end if;
  if not coalesce(v_role in ('ADMIN', 'HEAD', 'LEAD') or l.created_by = auth.uid(), false) then
    raise exception 'FORBIDDEN: Only the person who wrote this learning, a Team Lead or the Managing Director removes it.' using errcode = '42501';
  end if;
  if l.archived_at is null then
    update public.ai_studio_learnings set archived_at = now(), archived_by = auth.uid() where id = l.id;
  end if;
  return jsonb_build_object('id', l.id, 'archived', true);
end $$;
revoke all on function public.ai_studio_learning_archive(uuid) from public, anon;
grant execute on function public.ai_studio_learning_archive(uuid) to authenticated;

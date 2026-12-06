-- =============================================================================
-- AI Studio: test cases, test runs and test templates (Phase 5b of docs/architecture/AI_STUDIO_DEVELOPER_MANAGEMENT_PLAN.md §16.1 to §16.3;
-- the brief's "Testing and QA workspace", "QA checklist templates" and "Manual test evidence"; owner's decision D4: no new QA role, the QA
-- reviewer is the person named QA on the task, 20270412000500).
--
--  * ai_studio_test_cases: the test plan of a task. A title, the steps, the expected result, whether it is required. Written by the assignee,
--    the people who may edit the task and the QA reviewer on it, by hand, from a template or from the task's acceptance criteria. A case that
--    was run keeps its words (what was tested stays what was written); it can only be removed, with a reason, by the people who may edit the
--    task or the QA reviewer, never by the assignee alone. A removed case stays readable. Nothing is deleted.
--  * ai_studio_test_runs (append-only): one result of a case, or of the whole task (a suite run from a terminal). In progress, Passed, Failed,
--    Blocked, Not applicable ("Not tested" is a case without a run). What was seen, the environment, what failed, the reason, the command,
--    the suite, the counts as typed (never filled in, never computed), an excerpt of the output, links. Recorded by the people working on the
--    task. The source is set here, never sent: "Verified by QA" when the QA reviewer on the task records it, otherwise "Developer-submitted".
--    A case's result is its latest run; the earlier runs are its retest history. A failed or blocked result by someone else tells the assignee.
--  * ai_studio_test_templates: the five lists of the brief (Feature, Bug fix, Database change, Security change, Infrastructure change), seeded
--    once and kept when edited; the Managing Director adds, edits and switches templates off. Nothing is deleted.
--  Evidence files (the brief's screenshots and attachments) come with Phase 5c; the QA decision, the completion approval and the definition
--  of done with Phase 5d. Nothing here moves a task or calls anything outside the database.
-- New tables and functions only; no existing function is changed. The code works before this runs (the task window shows no test section, the
-- writes answer that testing is not switched on) and this runs under the older code (nothing reads the new tables). Safe to run twice.
--
-- Rollback (only if nothing was recorded yet):
--   drop function if exists public.ai_studio_task_tests(uuid), public.ai_studio_test_case_add(uuid, jsonb),
--     public.ai_studio_test_case_update(uuid, jsonb), public.ai_studio_test_case_remove(uuid, text), public.ai_studio_test_cases_from_template(uuid, uuid),
--     public.ai_studio_test_cases_from_criteria(uuid), public.ai_studio_test_run_record(uuid, jsonb), public.ai_studio_test_templates(),
--     public.ai_studio_test_template_save(uuid, jsonb), private.ai_studio_tests_json(public.ai_studio_tasks), private.ai_studio_can_plan_tests(public.ai_studio_tasks),
--     private.ai_studio_task_open(public.ai_studio_tasks), private.ai_studio_test_case_insert(public.ai_studio_tasks, text, text, text, boolean, text, uuid),
--     private.ai_studio_test_template_json(public.ai_studio_test_templates), private.ai_studio_test_items(jsonb);
--   the tables can stay.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables (RLS on, no grants: read and written only through the functions below)
-- ---------------------------------------------------------------------------
create table if not exists public.ai_studio_test_templates (
  id uuid primary key default gen_random_uuid(),
  -- the five seeded lists keep their key when renamed, so running this again never adds them twice
  seed_key text unique,
  name text not null check (length(btrim(name)) between 1 and 100),
  task_types text[] not null default '{}'::text[],
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 30),
  active boolean not null default true,
  version integer not null default 1 check (version >= 1),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create unique index if not exists ai_studio_test_templates_name_uidx on public.ai_studio_test_templates (lower(btrim(name)));
alter table public.ai_studio_test_templates enable row level security;
revoke all on public.ai_studio_test_templates from public, anon, authenticated;

create table if not exists public.ai_studio_test_cases (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  position integer not null default 0,
  title text not null check (length(btrim(title)) between 3 and 200),
  steps text check (steps is null or length(steps) <= 2000),
  expected_result text check (expected_result is null or length(expected_result) <= 2000),
  required boolean not null default true,
  source text not null default 'MANUAL' check (source in ('MANUAL', 'TEMPLATE', 'ACCEPTANCE')),
  template_id uuid references public.ai_studio_test_templates (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references public.profiles (id) on delete set null,
  removed_reason text check (removed_reason is null or length(removed_reason) <= 500)
);
create index if not exists ai_studio_test_cases_task_idx on public.ai_studio_test_cases (task_id, position);
-- one case of a title on a task: a double click, a template applied twice or a criterion offered twice adds it once
create unique index if not exists ai_studio_test_cases_title_uidx on public.ai_studio_test_cases (task_id, lower(btrim(title))) where removed_at is null;
alter table public.ai_studio_test_cases enable row level security;
revoke all on public.ai_studio_test_cases from public, anon, authenticated;

create table if not exists public.ai_studio_test_runs (
  id uuid primary key default gen_random_uuid(),
  -- two runs of one request share a timestamp: a case's latest run is the highest seq
  seq bigint generated always as identity,
  task_id uuid not null references public.ai_studio_tasks (id) on delete cascade,
  case_id uuid references public.ai_studio_test_cases (id) on delete cascade,
  result text not null check (result in ('IN_PROGRESS', 'PASSED', 'FAILED', 'BLOCKED', 'NOT_APPLICABLE')),
  actual_result text check (actual_result is null or length(actual_result) <= 4000),
  environment text check (environment is null or length(environment) <= 100),
  failure_details text check (failure_details is null or length(failure_details) <= 4000),
  reason text check (reason is null or length(reason) <= 2000),
  notes text check (notes is null or length(notes) <= 2000),
  evidence_source text not null check (evidence_source in ('DEVELOPER_SUBMITTED', 'QA_VERIFIED')),
  command text check (command is null or length(command) <= 500),
  suite text check (suite is null or length(suite) <= 200),
  tests_total integer check (tests_total is null or tests_total between 0 and 1000000),
  tests_passed integer check (tests_passed is null or tests_passed between 0 and 1000000),
  tests_failed integer check (tests_failed is null or tests_failed between 0 and 1000000),
  output_excerpt text check (output_excerpt is null or length(output_excerpt) <= 4000),
  links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 5),
  tester_id uuid references public.profiles (id) on delete set null,
  run_at timestamptz not null default now(),
  client_request_id text check (client_request_id is null or client_request_id ~ '^[A-Za-z0-9_-]{8,80}$')
);
create index if not exists ai_studio_test_runs_task_idx on public.ai_studio_test_runs (task_id, seq desc);
create index if not exists ai_studio_test_runs_case_idx on public.ai_studio_test_runs (case_id, seq desc) where case_id is not null;
create unique index if not exists ai_studio_test_runs_request_uidx on public.ai_studio_test_runs (task_id, tester_id, client_request_id)
  where client_request_id is not null;
alter table public.ai_studio_test_runs enable row level security;
revoke all on public.ai_studio_test_runs from public, anon, authenticated;
-- a recorded result is never changed or deleted by anyone signed in (a deleted task still removes its runs)
drop trigger if exists ai_studio_test_runs_append_only on public.ai_studio_test_runs;
create trigger ai_studio_test_runs_append_only before update or delete on public.ai_studio_test_runs
  for each row execute function private.tg_append_only();

-- the brief's five lists. A template the Managing Director has changed is kept.
insert into public.ai_studio_test_templates (seed_key, name, task_types, items)
select v.k, v.n, v.t, (select jsonb_agg(jsonb_build_object('title', x, 'required', true) order by o) from unnest(v.i) with ordinality u(x, o))
  from (values
    ('FEATURE', 'Feature development', array['FEATURE', 'IMPROVEMENT', 'UI_UX'],
     array['Business requirements verified', 'Acceptance criteria verified', 'Frontend functionality tested', 'Backend functionality tested',
           'Error handling verified', 'Loading and empty states verified', 'Mobile responsiveness tested', 'Permissions tested',
           'Regression testing completed']),
    ('BUG_FIX', 'Bug fix', array['BUG_FIX'],
     array['Original issue reproduced', 'Root cause identified', 'Fix implemented', 'Original issue retested', 'Related workflows verified',
           'Regression risk assessed']),
    ('DATABASE', 'Database change', array[]::text[],
     array['Existing schema reviewed', 'Migration tested in an isolated environment', 'Existing data preserved', 'RLS and permissions verified',
           'Query performance evaluated', 'Rollback procedure documented']),
    ('SECURITY', 'Security change', array['SECURITY'],
     array['Unauthorised access tests', 'Cross-department isolation', 'Role-based permissions', 'Input validation', 'Sensitive information protection']),
    ('INFRASTRUCTURE', 'Infrastructure change', array['INFRASTRUCTURE'],
     array['Change plan', 'Risk assessment', 'Backup requirements', 'Rollback procedure', 'Service health verification'])
  ) v(k, n, t, i)
on conflict (seed_key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- a task still being worked on: not completed, not done, not cancelled
create or replace function private.ai_studio_task_open(t public.ai_studio_tasks)
returns boolean language sql immutable set search_path = '' as $$
  select t.status <> 'COMPLETED' and t.dev_stage not in ('DONE', 'CANCELLED')
$$;
revoke all on function private.ai_studio_task_open(public.ai_studio_tasks) from public, anon, authenticated;

-- who writes the test plan: the assignee, the people who may edit the task, the QA reviewer on it
create or replace function private.ai_studio_can_plan_tests(t public.ai_studio_tasks)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.ai_studio_role() in ('ADMIN', 'HEAD', 'LEAD', 'MEMBER')
     and (t.assignee_id = auth.uid()
          or private.ai_studio_can_edit_task(t)
          or exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid() and p.role = 'QA')), false)
$$;
revoke all on function private.ai_studio_can_plan_tests(public.ai_studio_tasks) from public, anon, authenticated;

-- a template's items as sent: [{ title, required }], 1 to 30, each title 3 to 200 characters, each once
create or replace function private.ai_studio_test_items(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_x jsonb;
  v_title text;
  v_seen text[] := '{}'::text[];
begin
  if p is null or jsonb_typeof(p) <> 'array' then raise exception 'VALIDATION_ERROR: Send the template''s items as a list.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p) = 0 or jsonb_array_length(p) > 30 then raise exception 'VALIDATION_ERROR: A template has 1 to 30 items.' using errcode = 'P0001'; end if;
  for v_x in select x from jsonb_array_elements(p) x loop
    v_title := nullif(btrim(case jsonb_typeof(v_x) when 'string' then v_x #>> '{}' when 'object' then v_x ->> 'title' end), '');
    if v_title is null or length(v_title) < 3 or length(v_title) > 200 then
      raise exception 'VALIDATION_ERROR: Each item has a title of 3 to 200 characters.' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_x) = 'object' and v_x ? 'required' and jsonb_typeof(v_x -> 'required') not in ('boolean', 'null') then
      raise exception 'VALIDATION_ERROR: Say whether an item is required as true or false.' using errcode = 'P0001';
    end if;
    continue when lower(v_title) = any (v_seen);
    v_seen := v_seen || lower(v_title);
    v_out := v_out || jsonb_build_array(jsonb_build_object('title', v_title,
      'required', coalesce(case when jsonb_typeof(v_x) = 'object' and jsonb_typeof(v_x -> 'required') = 'boolean' then (v_x ->> 'required')::boolean end, true)));
  end loop;
  return v_out;
end $$;
revoke all on function private.ai_studio_test_items(jsonb) from public, anon, authenticated;

create or replace function private.ai_studio_test_template_json(x public.ai_studio_test_templates)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'name', x.name, 'taskTypes', to_jsonb(x.task_types), 'items', x.items, 'active', x.active,
                            'version', x.version, 'seeded', x.seed_key is not null, 'updatedAt', x.updated_at,
                            'updatedByName', (select full_name from public.profiles where id = x.updated_by))
$$;
revoke all on function private.ai_studio_test_template_json(public.ai_studio_test_templates) from public, anon, authenticated;

-- adds one case unless an open case of the title is there already; returns the case's id, and whether it was added
create or replace function private.ai_studio_test_case_insert(t public.ai_studio_tasks, p_title text, p_steps text, p_expected text, p_required boolean,
                                                               p_source text, p_template uuid)
returns table (case_id uuid, added boolean) language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select c.id into v_id from public.ai_studio_test_cases c where c.task_id = t.id and c.removed_at is null and lower(btrim(c.title)) = lower(btrim(p_title));
  if v_id is not null then return query select v_id, false; return; end if;
  if (select count(*) from public.ai_studio_test_cases c where c.task_id = t.id and c.removed_at is null) >= 100 then
    raise exception 'VALIDATION_ERROR: A task has at most 100 test cases.' using errcode = 'P0001';
  end if;
  insert into public.ai_studio_test_cases (task_id, position, title, steps, expected_result, required, source, template_id, created_by)
  values (t.id, coalesce((select max(c.position) + 1 from public.ai_studio_test_cases c where c.task_id = t.id), 0), btrim(p_title), p_steps, p_expected,
          coalesce(p_required, true), p_source, p_template, auth.uid())
  returning id into v_id;
  return query select v_id, true;
end $$;
revoke all on function private.ai_studio_test_case_insert(public.ai_studio_tasks, text, text, text, boolean, text, uuid) from public, anon, authenticated;

-- the test section of the task window, for the caller (the caller may open the task: checked by the callers)
create or replace function private.ai_studio_tests_json(t public.ai_studio_tasks)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_open boolean := private.ai_studio_task_open(t);
  v_plan boolean := private.ai_studio_task_open(t) and private.ai_studio_can_plan_tests(t);
  v_lead boolean := private.ai_studio_can_edit_task(t)
                    or exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid() and p.role = 'QA');
  v_run boolean := private.ai_studio_task_open(t) and private.ai_studio_can_work_on(t);
  v_cases jsonb;
  v_summary jsonb;
begin
  with c as (
    select c.*, l.id as run_id, l.result, l.evidence_source, l.run_at, l.tester_id,
           (select count(*) from public.ai_studio_test_runs r2 where r2.case_id = c.id) as run_count
      from public.ai_studio_test_cases c
      left join lateral (select r.* from public.ai_studio_test_runs r where r.case_id = c.id order by r.seq desc limit 1) l on true
     where c.task_id = t.id and c.removed_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'position', c.position, 'title', c.title, 'steps', c.steps, 'expectedResult', c.expected_result, 'required', c.required,
           'source', c.source, 'templateName', (select x.name from public.ai_studio_test_templates x where x.id = c.template_id),
           'createdByName', (select full_name from public.profiles where id = c.created_by), 'createdAt', c.created_at,
           'result', coalesce(c.result, 'NOT_TESTED'), 'latestRunId', c.run_id, 'latestSource', c.evidence_source, 'latestRunAt', c.run_at,
           'latestTesterName', (select full_name from public.profiles where id = c.tester_id), 'runCount', c.run_count,
           'canEdit', v_plan and c.run_count = 0,
           'canRemove', v_plan and (c.run_count = 0 or v_lead)) order by c.position, c.created_at), '[]'::jsonb),
         jsonb_build_object(
           'total', count(*), 'required', count(*) filter (where c.required),
           'passed', count(*) filter (where c.result = 'PASSED'), 'failed', count(*) filter (where c.result = 'FAILED'),
           'blocked', count(*) filter (where c.result = 'BLOCKED'), 'notApplicable', count(*) filter (where c.result = 'NOT_APPLICABLE'),
           'inProgress', count(*) filter (where c.result = 'IN_PROGRESS'), 'notTested', count(*) filter (where c.result is null),
           'requiredOpen', count(*) filter (where c.required and coalesce(c.result, '') not in ('PASSED', 'NOT_APPLICABLE')))
    into v_cases, v_summary
    from c;
  return jsonb_build_object(
    'taskId', t.id, 'devStage', t.dev_stage, 'taskType', t.task_type, 'open', v_open,
    'canPlan', v_plan, 'canRun', v_run,
    'qaPeople', coalesce((select jsonb_agg(jsonb_build_object('id', p.profile_id, 'name', pf.full_name) order by pf.full_name)
                            from public.ai_studio_task_people p join public.profiles pf on pf.id = p.profile_id
                           where p.task_id = t.id and p.role = 'QA'), '[]'::jsonb),
    'iAmQa', exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid() and p.role = 'QA'),
    'hasCriteria', coalesce(jsonb_array_length(t.acceptance_criteria), 0) > 0,
    'summary', v_summary,
    'cases', v_cases,
    'removedCases', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'removedAt', c.removed_at, 'reason', c.removed_reason,
                                                                  'removedByName', (select full_name from public.profiles where id = c.removed_by))
                                               order by c.removed_at desc)
                                from public.ai_studio_test_cases c where c.task_id = t.id and c.removed_at is not null), '[]'::jsonb),
    'runCount', (select count(*) from public.ai_studio_test_runs r where r.task_id = t.id),
    -- the latest 200 results, newest first: the retest history of every case and the runs of the whole task
    'runs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'caseId', r.case_id, 'caseTitle', c.title, 'result', r.result, 'actualResult', r.actual_result, 'environment', r.environment,
        'failureDetails', r.failure_details, 'reason', r.reason, 'notes', r.notes, 'evidenceSource', r.evidence_source,
        'command', r.command, 'suite', r.suite, 'testsTotal', r.tests_total, 'testsPassed', r.tests_passed, 'testsFailed', r.tests_failed,
        'outputExcerpt', r.output_excerpt, 'links', r.links, 'testerId', r.tester_id, 'testerName', pf.full_name, 'runAt', r.run_at) order by r.seq desc)
        from (select * from public.ai_studio_test_runs r0 where r0.task_id = t.id order by r0.seq desc limit 200) r
        left join public.ai_studio_test_cases c on c.id = r.case_id
        left join public.profiles pf on pf.id = r.tester_id), '[]'::jsonb));
end $$;
revoke all on function private.ai_studio_tests_json(public.ai_studio_tasks) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Reading the tests of a task
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_task_tests(p_task uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  return private.ai_studio_tests_json(t);
end $$;
revoke all on function public.ai_studio_task_tests(uuid) from public, anon;
grant execute on function public.ai_studio_task_tests(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The test plan: cases by hand, from a template, from the acceptance criteria
-- ---------------------------------------------------------------------------
-- p: { title, steps?, expectedResult?, required? }
create or replace function public.ai_studio_test_case_add(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
  v_title text;
  v_steps text;
  v_expected text;
  v_added boolean;
  v_id uuid;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the test case as an object.' using errcode = 'P0001'; end if;
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan_tests(t) then
    raise exception 'FORBIDDEN: The assignee, the Team Lead who gave the task and its QA reviewer write its test cases.' using errcode = '42501';
  end if;
  v_title := nullif(btrim(coalesce(p ->> 'title', '')), '');
  if v_title is null or length(v_title) < 3 or length(v_title) > 200 then
    raise exception 'VALIDATION_ERROR: Give the test case a title (3 to 200 characters).' using errcode = 'P0001';
  end if;
  v_steps := nullif(btrim(coalesce(p ->> 'steps', '')), '');
  v_expected := nullif(btrim(coalesce(p ->> 'expectedResult', '')), '');
  if greatest(length(v_steps), length(v_expected)) > 2000 then
    raise exception 'VALIDATION_ERROR: The steps and the expected result can have at most 2000 characters each.' using errcode = 'P0001';
  end if;
  if p ? 'required' and jsonb_typeof(p -> 'required') not in ('boolean', 'null') then
    raise exception 'VALIDATION_ERROR: Say whether the case is required as true or false.' using errcode = 'P0001';
  end if;
  select x.case_id, x.added into v_id, v_added
    from private.ai_studio_test_case_insert(t, v_title, v_steps, v_expected, coalesce((p ->> 'required')::boolean, true), 'MANUAL', null) x;
  return private.ai_studio_tests_json(t) || jsonb_build_object('caseId', v_id, 'duplicate', not v_added);
end $$;
revoke all on function public.ai_studio_test_case_add(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_test_case_add(uuid, jsonb) to authenticated;

-- p: { title?, steps?, expectedResult?, required? }: a key that is absent stays as it is. Only a case that was never run.
create or replace function public.ai_studio_test_case_update(p_case uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ai_studio_test_cases;
  t public.ai_studio_tasks;
  k text;
  v_title text;
  v_steps text;
  v_expected text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the changes as an object.' using errcode = 'P0001'; end if;
  for k in select * from jsonb_object_keys(p) loop
    if k not in ('title', 'steps', 'expectedResult', 'required') then
      raise exception 'VALIDATION_ERROR: Change the title, the steps, the expected result or whether it is required.' using errcode = 'P0001';
    end if;
  end loop;
  select * into c from public.ai_studio_test_cases where id = p_case;
  select * into t from public.ai_studio_tasks where id = c.task_id for update;
  if c.id is null or t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Test case not found.' using errcode = 'P0001'; end if;
  select * into c from public.ai_studio_test_cases where id = p_case for update;
  if c.removed_at is not null then raise exception 'CONFLICT: This test case was removed.' using errcode = 'P0001'; end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan_tests(t) then
    raise exception 'FORBIDDEN: The assignee, the Team Lead who gave the task and its QA reviewer write its test cases.' using errcode = '42501';
  end if;
  if exists (select 1 from public.ai_studio_test_runs r where r.case_id = c.id) then
    raise exception 'CONFLICT: This case was already run: it stays as it was tested. Add a new case instead.' using errcode = 'P0001';
  end if;
  v_title := case when p ? 'title' then nullif(btrim(coalesce(p ->> 'title', '')), '') else c.title end;
  if v_title is null or length(v_title) < 3 or length(v_title) > 200 then
    raise exception 'VALIDATION_ERROR: Give the test case a title (3 to 200 characters).' using errcode = 'P0001';
  end if;
  v_steps := case when p ? 'steps' then nullif(btrim(coalesce(p ->> 'steps', '')), '') else c.steps end;
  v_expected := case when p ? 'expectedResult' then nullif(btrim(coalesce(p ->> 'expectedResult', '')), '') else c.expected_result end;
  if greatest(length(v_steps), length(v_expected)) > 2000 then
    raise exception 'VALIDATION_ERROR: The steps and the expected result can have at most 2000 characters each.' using errcode = 'P0001';
  end if;
  if p ? 'required' and jsonb_typeof(p -> 'required') <> 'boolean' then
    raise exception 'VALIDATION_ERROR: Say whether the case is required as true or false.' using errcode = 'P0001';
  end if;
  if lower(v_title) <> lower(c.title) and exists (select 1 from public.ai_studio_test_cases x where x.task_id = t.id and x.removed_at is null
                                                    and x.id <> c.id and lower(btrim(x.title)) = lower(v_title)) then
    raise exception 'CONFLICT: This task already has a test case with that title.' using errcode = 'P0001';
  end if;
  update public.ai_studio_test_cases
     set title = v_title, steps = v_steps, expected_result = v_expected,
         required = case when p ? 'required' then (p ->> 'required')::boolean else required end, updated_at = now()
   where id = c.id;
  return private.ai_studio_tests_json(t);
end $$;
revoke all on function public.ai_studio_test_case_update(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_test_case_update(uuid, jsonb) to authenticated;

-- a case leaves the plan and stays readable. One that was run: only the people who may edit the task or its QA reviewer, with a reason.
create or replace function public.ai_studio_test_case_remove(p_case uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.ai_studio_test_cases;
  t public.ai_studio_tasks;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_runs integer;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into c from public.ai_studio_test_cases where id = p_case;
  select * into t from public.ai_studio_tasks where id = c.task_id for update;
  if c.id is null or t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Test case not found.' using errcode = 'P0001'; end if;
  select * into c from public.ai_studio_test_cases where id = p_case for update;
  -- removing it again (a double click) answers as the first time did
  if c.removed_at is not null then return private.ai_studio_tests_json(t) || jsonb_build_object('duplicate', true); end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan_tests(t) then
    raise exception 'FORBIDDEN: The assignee, the Team Lead who gave the task and its QA reviewer write its test cases.' using errcode = '42501';
  end if;
  select count(*) into v_runs from public.ai_studio_test_runs r where r.case_id = c.id;
  if v_runs > 0 then
    if not (private.ai_studio_can_edit_task(t)
            or exists (select 1 from public.ai_studio_task_people p where p.task_id = t.id and p.profile_id = auth.uid() and p.role = 'QA')) then
      raise exception 'FORBIDDEN: A case that was run is removed by the Team Lead who gave the task or its QA reviewer.' using errcode = '42501';
    end if;
    if v_reason is null or length(v_reason) < 3 then
      raise exception 'VALIDATION_ERROR: Say why a case that was run leaves the plan (at least 3 characters).' using errcode = 'P0001';
    end if;
  end if;
  if length(v_reason) > 500 then raise exception 'VALIDATION_ERROR: The reason can have at most 500 characters.' using errcode = 'P0001'; end if;
  update public.ai_studio_test_cases set removed_at = now(), removed_by = auth.uid(), removed_reason = v_reason where id = c.id;
  perform private.write_audit('AI_STUDIO_TEST_CASE_REMOVED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('caseId', c.id, 'title', c.title, 'required', c.required, 'runs', v_runs, 'reason', v_reason));
  return private.ai_studio_tests_json(t) || jsonb_build_object('duplicate', false);
end $$;
revoke all on function public.ai_studio_test_case_remove(uuid, text) from public, anon;
grant execute on function public.ai_studio_test_case_remove(uuid, text) to authenticated;

-- the items of a template become cases (an item already on the task is not added again)
create or replace function public.ai_studio_test_cases_from_template(p_task uuid, p_template uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
  x public.ai_studio_test_templates;
  v_item jsonb;
  v_n integer := 0;
  v_added boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan_tests(t) then
    raise exception 'FORBIDDEN: The assignee, the Team Lead who gave the task and its QA reviewer write its test cases.' using errcode = '42501';
  end if;
  select * into x from public.ai_studio_test_templates where id = p_template;
  if x.id is null or not x.active then raise exception 'NOT_FOUND: Template not found.' using errcode = 'P0001'; end if;
  for v_item in select i from jsonb_array_elements(x.items) i loop
    select a.added into v_added
      from private.ai_studio_test_case_insert(t, v_item ->> 'title', null, null, coalesce((v_item ->> 'required')::boolean, true), 'TEMPLATE', x.id) a;
    if v_added then v_n := v_n + 1; end if;
  end loop;
  return private.ai_studio_tests_json(t) || jsonb_build_object('added', v_n);
end $$;
revoke all on function public.ai_studio_test_cases_from_template(uuid, uuid) from public, anon;
grant execute on function public.ai_studio_test_cases_from_template(uuid, uuid) to authenticated;

-- each acceptance criterion of the task becomes a required case (one already there is not added again)
create or replace function public.ai_studio_test_cases_from_criteria(p_task uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.ai_studio_tasks;
  v_item jsonb;
  v_text text;
  v_n integer := 0;
  v_added boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_plan_tests(t) then
    raise exception 'FORBIDDEN: The assignee, the Team Lead who gave the task and its QA reviewer write its test cases.' using errcode = '42501';
  end if;
  if coalesce(jsonb_array_length(t.acceptance_criteria), 0) = 0 then
    raise exception 'VALIDATION_ERROR: This task has no acceptance criteria. Add them to the task first.' using errcode = 'P0001';
  end if;
  for v_item in select i from jsonb_array_elements(t.acceptance_criteria) i loop
    v_text := nullif(btrim(case jsonb_typeof(v_item) when 'string' then v_item #>> '{}' when 'object' then v_item ->> 'text' end), '');
    continue when v_text is null or length(v_text) < 3;
    select a.added into v_added
      from private.ai_studio_test_case_insert(t, left(v_text, 200), null, case when length(v_text) > 200 then v_text end, true, 'ACCEPTANCE', null) a;
    if v_added then v_n := v_n + 1; end if;
  end loop;
  return private.ai_studio_tests_json(t) || jsonb_build_object('added', v_n);
end $$;
revoke all on function public.ai_studio_test_cases_from_criteria(uuid) from public, anon;
grant execute on function public.ai_studio_test_cases_from_criteria(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Recording a result (the people working on the task)
-- ---------------------------------------------------------------------------
-- p: { caseId? (none: a run of the whole task), result, actualResult?, environment?, failureDetails?, reason?, notes?, command?, suite?,
--      testsTotal?, testsPassed?, testsFailed?, outputExcerpt?, links?: [url], clientRequestId? }. The source is decided here, never sent.
create or replace function public.ai_studio_test_run_record(p_task uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  t public.ai_studio_tasks;
  c public.ai_studio_test_cases;
  r public.ai_studio_test_runs;
  k text;
  v_req text;
  v_case uuid;
  v_result text;
  v_actual text;
  v_env text;
  v_fail text;
  v_reason text;
  v_notes text;
  v_cmd text;
  v_suite text;
  v_out text;
  v_total integer;
  v_pass integer;
  v_failn integer;
  v_links jsonb := '[]'::jsonb;
  v_x jsonb;
  v_source text;
  v_name text;
  v_what text;
  v_label text;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the result as an object.' using errcode = 'P0001'; end if;
  for k in select * from jsonb_object_keys(p) loop
    if k not in ('caseId', 'result', 'actualResult', 'environment', 'failureDetails', 'reason', 'notes', 'command', 'suite',
                 'testsTotal', 'testsPassed', 'testsFailed', 'outputExcerpt', 'links', 'clientRequestId') then
      raise exception 'VALIDATION_ERROR: % is not part of a test result.', k using errcode = 'P0001';
    end if;
  end loop;
  v_req := nullif(btrim(coalesce(p ->> 'clientRequestId', '')), '');
  if v_req is not null and v_req !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'VALIDATION_ERROR: The request key is malformed.' using errcode = 'P0001'; end if;
  if p ? 'caseId' and jsonb_typeof(p -> 'caseId') not in ('string', 'null') then raise exception 'VALIDATION_ERROR: The test case is its id.' using errcode = 'P0001'; end if;
  begin
    v_case := nullif(btrim(coalesce(p ->> 'caseId', '')), '')::uuid;
  exception when invalid_text_representation then
    raise exception 'VALIDATION_ERROR: The test case is its id.' using errcode = 'P0001';
  end;

  select * into t from public.ai_studio_tasks where id = p_task for update;
  if t.id is null or not private.ai_studio_on_task(t) then raise exception 'NOT_FOUND: Task not found.' using errcode = 'P0001'; end if;
  -- the same request again (a double click, a retry after a lost answer): recorded once
  if v_req is not null and exists (select 1 from public.ai_studio_test_runs x where x.task_id = t.id and x.tester_id = v_me and x.client_request_id = v_req) then
    return private.ai_studio_tests_json(t) || jsonb_build_object('duplicate', true);
  end if;
  if not private.ai_studio_task_open(t) then raise exception 'CONFLICT: A finished or cancelled task cannot change.' using errcode = 'P0001'; end if;
  if not private.ai_studio_can_work_on(t) then
    raise exception 'FORBIDDEN: Only the people working on this task record its test results.' using errcode = '42501';
  end if;
  if v_case is not null then
    select * into c from public.ai_studio_test_cases where id = v_case and task_id = t.id;
    if c.id is null then raise exception 'NOT_FOUND: Test case not found.' using errcode = 'P0001'; end if;
    if c.removed_at is not null then raise exception 'CONFLICT: This test case was removed from the plan.' using errcode = 'P0001'; end if;
  end if;

  v_result := upper(nullif(btrim(coalesce(p ->> 'result', '')), ''));
  if v_result is null or v_result not in ('IN_PROGRESS', 'PASSED', 'FAILED', 'BLOCKED', 'NOT_APPLICABLE') then
    raise exception 'VALIDATION_ERROR: Choose the result: in progress, passed, failed, blocked or not applicable.' using errcode = 'P0001';
  end if;
  v_actual := nullif(btrim(coalesce(p ->> 'actualResult', '')), '');
  v_env := nullif(btrim(coalesce(p ->> 'environment', '')), '');
  v_fail := nullif(btrim(coalesce(p ->> 'failureDetails', '')), '');
  v_reason := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  v_notes := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_cmd := nullif(btrim(coalesce(p ->> 'command', '')), '');
  v_suite := nullif(btrim(coalesce(p ->> 'suite', '')), '');
  -- the output is kept as pasted, only its outer blank lines trimmed
  v_out := nullif(btrim(coalesce(p ->> 'outputExcerpt', ''), E' \n\r\t'), '');
  if length(v_env) > 100 then raise exception 'VALIDATION_ERROR: The environment can have at most 100 characters.' using errcode = 'P0001'; end if;
  if length(v_cmd) > 500 then raise exception 'VALIDATION_ERROR: The command can have at most 500 characters.' using errcode = 'P0001'; end if;
  if length(v_suite) > 200 then raise exception 'VALIDATION_ERROR: The suite can have at most 200 characters.' using errcode = 'P0001'; end if;
  if greatest(length(v_actual), length(v_fail), length(v_out)) > 4000 then
    raise exception 'VALIDATION_ERROR: The actual result, the failure details and the output can have at most 4000 characters each.' using errcode = 'P0001';
  end if;
  if greatest(length(v_reason), length(v_notes)) > 2000 then
    raise exception 'VALIDATION_ERROR: The reason and the notes can have at most 2000 characters each.' using errcode = 'P0001';
  end if;
  if v_result = 'FAILED' and coalesce(length(v_fail), 0) < 3 and coalesce(length(v_actual), 0) < 3 then
    raise exception 'VALIDATION_ERROR: Say what failed (the failure details or the actual result).' using errcode = 'P0001';
  end if;
  if v_result = 'BLOCKED' and coalesce(length(v_reason), 0) < 3 then
    raise exception 'VALIDATION_ERROR: Say what blocks the test (at least 3 characters).' using errcode = 'P0001';
  end if;
  if v_result = 'NOT_APPLICABLE' then
    if c.id is null then raise exception 'VALIDATION_ERROR: Not applicable is a result of a test case, not of the whole task.' using errcode = 'P0001'; end if;
    if c.required and coalesce(length(v_reason), 0) < 3 then
      raise exception 'VALIDATION_ERROR: Say why a required case does not apply (at least 3 characters).' using errcode = 'P0001';
    end if;
  end if;
  -- the counts are what the person typed, when they know them: never filled in here
  foreach k in array array['testsTotal', 'testsPassed', 'testsFailed'] loop
    if p ? k and jsonb_typeof(p -> k) <> 'null'
       and (jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric <> trunc((p ->> k)::numeric) or (p ->> k)::numeric not between 0 and 1000000) then
      raise exception 'VALIDATION_ERROR: The number of tests is a whole number from 0 to 1000000.' using errcode = 'P0001';
    end if;
  end loop;
  v_total := (p ->> 'testsTotal')::integer;
  v_pass := (p ->> 'testsPassed')::integer;
  v_failn := (p ->> 'testsFailed')::integer;
  if v_total is not null and coalesce(v_pass, 0) + coalesce(v_failn, 0) > v_total then
    raise exception 'VALIDATION_ERROR: Passed and failed tests add up to more than the total.' using errcode = 'P0001';
  end if;
  if p ? 'links' and jsonb_typeof(p -> 'links') <> 'null' then
    if jsonb_typeof(p -> 'links') <> 'array' then raise exception 'VALIDATION_ERROR: Send the links as a list.' using errcode = 'P0001'; end if;
    if jsonb_array_length(p -> 'links') > 5 then raise exception 'VALIDATION_ERROR: At most 5 links.' using errcode = 'P0001'; end if;
    for v_x in select x from jsonb_array_elements(p -> 'links') x loop
      if jsonb_typeof(v_x) <> 'string' or not private.ai_studio_review_url_ok(btrim(v_x #>> '{}')) then
        raise exception 'VALIDATION_ERROR: A link must start with http:// or https://.' using errcode = 'P0001';
      end if;
      if not v_links @> jsonb_build_array(btrim(v_x #>> '{}')) then v_links := v_links || jsonb_build_array(btrim(v_x #>> '{}')); end if;
    end loop;
  end if;

  -- "Verified by QA" only when the QA reviewer on the task records it; everybody else's result is developer-submitted
  v_source := case when exists (select 1 from public.ai_studio_task_people p2 where p2.task_id = t.id and p2.profile_id = v_me and p2.role = 'QA')
                    and t.assignee_id is distinct from v_me
                   then 'QA_VERIFIED' else 'DEVELOPER_SUBMITTED' end;
  insert into public.ai_studio_test_runs (task_id, case_id, result, actual_result, environment, failure_details, reason, notes, evidence_source,
                                          command, suite, tests_total, tests_passed, tests_failed, output_excerpt, links, tester_id, client_request_id)
  values (t.id, c.id, v_result, v_actual, v_env, v_fail, v_reason, v_notes, v_source, v_cmd, v_suite, v_total, v_pass, v_failn, v_out, v_links, v_me, v_req)
  returning * into r;

  select full_name into v_name from public.profiles where id = v_me;
  v_what := case when c.id is not null then format('"%s"', c.title) else coalesce(v_suite, 'the whole task') end;
  v_label := case v_result when 'IN_PROGRESS' then 'in progress' when 'PASSED' then 'passed' when 'FAILED' then 'failed' when 'BLOCKED' then 'blocked'
                           else 'not applicable' end;
  perform private.write_audit('AI_STUDIO_TEST_RESULT_RECORDED', 'ai_studio_task', t.id, private.ai_studio_department(), null,
    jsonb_build_object('runId', r.id, 'caseId', c.id, 'result', v_result, 'evidenceSource', v_source, 'previous',
                       (select x.result from public.ai_studio_test_runs x where x.case_id = c.id and x.seq < r.seq order by x.seq desc limit 1)));
  -- a failed or blocked test changes the course of the task: it goes in the history, and the assignee is told when someone else found it
  if v_result in ('FAILED', 'BLOCKED') then
    insert into public.ai_studio_task_updates (task_id, author_id, author_name, kind, status, progress, note, details)
    values (t.id, v_me, v_name, 'TEST', t.status, t.progress,
            left(format('Test %s: %s. %s', v_what, v_label, coalesce(v_fail, v_actual, v_reason)), 2000),
            jsonb_build_object('runId', r.id, 'caseId', c.id, 'result', v_result, 'evidenceSource', v_source));
    if t.assignee_id is not null and t.assignee_id is distinct from v_me then
      perform private.notify(t.assignee_id, case v_result when 'FAILED' then 'AI_STUDIO_TEST_FAILED' else 'AI_STUDIO_TEST_BLOCKED' end,
        format('Test %s: %s', v_label, t.title), left(format('%s recorded %s as %s.', v_name, v_what, v_label), 500), 'ai_studio_task', t.id);
    end if;
  end if;
  return private.ai_studio_tests_json(t) || jsonb_build_object('duplicate', false, 'runId', r.id);
end $$;
revoke all on function public.ai_studio_test_run_record(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_test_run_record(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Templates: everyone in AI Studio reads the active ones; the Managing Director keeps them
-- ---------------------------------------------------------------------------
create or replace function public.ai_studio_test_templates()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin boolean;
begin
  perform private.ai_studio_require(array['ADMIN', 'HEAD', 'LEAD', 'MEMBER']);
  v_admin := private.ai_studio_role() = 'ADMIN';
  return jsonb_build_object('canEdit', v_admin,
    'templates', coalesce((select jsonb_agg(private.ai_studio_test_template_json(x) order by x.active desc, lower(x.name))
                             from public.ai_studio_test_templates x where x.active or v_admin), '[]'::jsonb));
end $$;
revoke all on function public.ai_studio_test_templates() from public, anon;
grant execute on function public.ai_studio_test_templates() to authenticated;

-- p_id null: a new template. p: { name, taskTypes?, items, active?, expectedVersion? }; when editing, a key that is absent stays as it is.
create or replace function public.ai_studio_test_template_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.ai_studio_test_templates;
  x public.ai_studio_test_templates;
  k text;
  v_name text;
  v_types text[];
  v_items jsonb;
  v_active boolean;
  v_t text;
begin
  perform private.ai_studio_require(array['ADMIN']);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: Send the template as an object.' using errcode = 'P0001'; end if;
  for k in select * from jsonb_object_keys(p) loop
    if k not in ('name', 'taskTypes', 'items', 'active', 'expectedVersion') then
      raise exception 'VALIDATION_ERROR: % is not part of a template.', k using errcode = 'P0001';
    end if;
  end loop;
  if p ? 'expectedVersion' and jsonb_typeof(p -> 'expectedVersion') not in ('number', 'null') then
    raise exception 'VALIDATION_ERROR: The version is a number.' using errcode = 'P0001';
  end if;
  if p_id is not null then
    select * into o from public.ai_studio_test_templates where id = p_id for update;
    if o.id is null then raise exception 'NOT_FOUND: Template not found.' using errcode = 'P0001'; end if;
    if (p ->> 'expectedVersion') is not null and (p ->> 'expectedVersion')::integer <> o.version then
      raise exception 'CONFLICT: Someone changed this template while you were looking at it. Load the latest version and try again.' using errcode = 'P0001';
    end if;
  elsif not (p ? 'name' and p ? 'items') then
    raise exception 'VALIDATION_ERROR: A new template has a name and its items.' using errcode = 'P0001';
  end if;
  v_name := case when p ? 'name' then nullif(btrim(coalesce(p ->> 'name', '')), '') else o.name end;
  if v_name is null or length(v_name) > 100 then raise exception 'VALIDATION_ERROR: Give the template a name (1 to 100 characters).' using errcode = 'P0001'; end if;
  if exists (select 1 from public.ai_studio_test_templates y where lower(btrim(y.name)) = lower(v_name) and y.id is distinct from p_id) then
    raise exception 'CONFLICT: A template with this name already exists.' using errcode = 'P0001';
  end if;
  v_items := case when p ? 'items' then private.ai_studio_test_items(p -> 'items') else o.items end;
  if p ? 'taskTypes' and jsonb_typeof(p -> 'taskTypes') <> 'null' then
    if jsonb_typeof(p -> 'taskTypes') <> 'array' then raise exception 'VALIDATION_ERROR: Send the task types as a list.' using errcode = 'P0001'; end if;
    v_types := '{}'::text[];
    for v_t in select jsonb_array_elements_text(p -> 'taskTypes') loop
      if not exists (select 1 from public.ai_studio_task_type_rules r where r.task_type = v_t) then
        raise exception 'VALIDATION_ERROR: Unknown task type %.', v_t using errcode = 'P0001';
      end if;
      if not v_t = any (v_types) then v_types := v_types || v_t; end if;
    end loop;
  else
    v_types := case when p ? 'taskTypes' or p_id is null then '{}'::text[] else o.task_types end;
  end if;
  if p ? 'active' and jsonb_typeof(p -> 'active') <> 'boolean' then
    raise exception 'VALIDATION_ERROR: Say whether the template is in use as true or false.' using errcode = 'P0001';
  end if;
  v_active := case when p ? 'active' then (p ->> 'active')::boolean else coalesce(o.active, true) end;

  if p_id is null then
    insert into public.ai_studio_test_templates (name, task_types, items, active, created_by, updated_by)
    values (v_name, v_types, v_items, v_active, auth.uid(), auth.uid()) returning * into x;
  else
    if (o.name, o.task_types, o.items, o.active) is not distinct from (v_name, v_types, v_items, v_active) then
      return private.ai_studio_test_template_json(o);
    end if;
    update public.ai_studio_test_templates
       set name = v_name, task_types = v_types, items = v_items, active = v_active, version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = o.id returning * into x;
  end if;
  perform private.write_audit('AI_STUDIO_TEST_TEMPLATE_SAVED', 'ai_studio_test_template', x.id, private.ai_studio_department(), null,
    jsonb_build_object('created', p_id is null,
                       'from', case when p_id is not null then jsonb_build_object('name', o.name, 'taskTypes', to_jsonb(o.task_types), 'items', o.items, 'active', o.active) end,
                       'to', jsonb_build_object('name', x.name, 'taskTypes', to_jsonb(x.task_types), 'items', x.items, 'active', x.active)));
  return private.ai_studio_test_template_json(x);
end $$;
revoke all on function public.ai_studio_test_template_save(uuid, jsonb) from public, anon;
grant execute on function public.ai_studio_test_template_save(uuid, jsonb) to authenticated;

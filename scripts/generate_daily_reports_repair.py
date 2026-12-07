#!/usr/bin/env python3
"""Generate supabase/migrations/20270416000100_daily_reports_repair.sql.

Why: the Daily Reports screens call ~30 database functions built up by 15 migrations (20261213000100 ... 20270401000100). A database that
missed one of them answers "This feature needs a database update" (PGRST202 / 42883 / 42P01). Re-running the old files in order is not
safe today: older files overwrite helpers that later, unrelated migrations replaced (for example private.scopes_of), and some of their data
backfills would now change valid reports. This script reads a scratch database that has every migration applied (the state `main`
defines) and writes ONE idempotent repair migration with the latest definition of every Daily Reports object:

  * report-owned tables, columns, constraints, indexes, triggers, RLS policies and grants: created when missing, brought to the latest form;
  * report-owned functions (latest definition in a report migration): create or replace, with stale overloads dropped;
  * shared helpers of other modules: created only when missing, never replaced (other modules keep their own version);
  * shared tables / columns of other modules: checked first; when one is missing the script stops and names the migration to run.

Usage (local scratch PostgreSQL with every migration applied, see supabase/tests/run.sh):
  PGHOST=localhost PGUSER=postgres PGPASSWORD=... python3 scripts/generate_daily_reports_repair.py full_db > supabase/migrations/20270416000100_daily_reports_repair.sql
"""
import glob
import os
import re
import subprocess
import sys

DB = sys.argv[1] if len(sys.argv) > 1 else 'full_db'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIG_DIR = os.path.join(ROOT, 'supabase', 'migrations')
OUT_NAME = '20270416000100_daily_reports_repair.sql'

# The public functions the Daily Reports screens call (server/repositories/WorkReportRepository.ts, PreviousReportRepository.ts).
ROOTS = [
    'work_reports_context', 'work_reports_mine', 'work_report_get', 'work_report_save', 'work_report_submit', 'work_report_delete_draft',
    'work_reports_inbox', 'work_reports_member_approvals', 'work_reports_my_tasks', 'work_report_review', 'daily_reports_hierarchy',
    'daily_report_view', 'work_reports_team_box', 'work_reports_department', 'work_report_package_submit', 'operations_people_daily',
    'work_reports_operations', 'work_reports_operations_department', 'work_reports_daily_summary', 'work_reports_weekly',
    'work_report_weekly_save', 'work_reports_weekly_board', 'work_reports_weekly_pending', 'weekly_report_routing_review',
    'work_report_weekly_review', 'work_reports_previous', 'work_report_previous_get', 'work_report_edit_resubmit',
    'ai_studio_reports_previous', 'ai_studio_report_previous_get', 'ai_studio_report_edit_resubmit',
]

# The migrations that make up the Daily Reports module. A function whose latest definition is in one of them is report-owned.
REPORT_MIGRATIONS = {
    '20261213000100_work_reports.sql', '20261217000100_reports_two_level_approval.sql', '20261221000100_reports_standard_form.sql',
    '20261221000200_reports_weekly_cycle.sql', '20261223000100_team_lead_ownership.sql', '20261230000200_weekly_report_operations_routing.sql',
    '20261230000300_task_hierarchy.sql', '20270217000100_weekly_report_direct_to_hr.sql', '20270308000100_daily_report_three_fields.sql',
    '20270308000100_report_hierarchy.sql', '20270312000100_daily_report_form.sql', '20270319000100_daily_report_submit_fix.sql',
    '20270326000100_daily_report_previous_reports.sql', '20270401000100_daily_report_direct_visibility.sql',
}
# Functions in report migrations that belong to other modules (they are only created when missing).
NOT_OWNED = {'private.direct_lead_of', 'private.hr_reviewer_ids', 'private.is_hr_reviewer'}

OWNED_TABLES = ['work_reports', 'work_report_events', 'work_report_packages', 'work_report_package_events', 'work_report_signals',
                'daily_report_revisions', 'report_settings']
# Columns the module adds to another module's table (20270326000100: AI Studio's own Previous Reports).
FOREIGN_COLUMNS = {'ai_studio_daily_reports': ['first_submitted_at', 'last_edited_at', 'edit_count']}
FOREIGN_INDEXES = {'ai_studio_daily_reports': ['ai_studio_daily_reports_author_date_idx']}
FOREIGN_TRIGGERS = {'ai_studio_daily_reports': ['ai_studio_daily_reports_first_submitted']}


def q(sql):
    env = dict(os.environ)
    # an empty search_path makes every definition below name its schema (public.profiles, private.x), whatever the target's search_path
    env['PGOPTIONS'] = '-c search_path='
    out = subprocess.run(['psql', '-X', '-d', DB, '-At', '-F', '\x1f', '-R', '\x1e', '-v', 'ON_ERROR_STOP=1', '-c', sql],
                         capture_output=True, text=True, env=env)
    if out.returncode:
        sys.exit(out.stderr)
    text = out.stdout[:-1] if out.stdout.endswith('\n') else out.stdout
    return [r.split('\x1f') for r in text.split('\x1e') if r != '']


def lit(s):
    return "'" + s.replace("'", "''") + "'"


def dollar(body, tag='repair'):
    t = tag
    while f'${t}$' in body:
        t += 'x'
    return f'${t}${body}${t}$'


mig_files = sorted(os.path.basename(f) for f in glob.glob(os.path.join(MIG_DIR, '*.sql')) if not f.endswith(OUT_NAME))
mig_text = {f: open(os.path.join(MIG_DIR, f)).read() for f in mig_files}


def latest_file(pattern):
    hits = [f for f in mig_files if re.search(pattern, mig_text[f], re.I)]
    return hits[-1] if hits else None


def first_file(pattern):
    hits = [f for f in mig_files if re.search(pattern, mig_text[f], re.I)]
    return hits[0] if hits else None


# ---------------------------------------------------------------------------------------------------------------------------- catalog
funcs = {}  # oid -> dict
for oid, ns, name, src, sig, lang, result, args in q("""
    select p.oid, n.nspname, p.proname, p.prosrc, p.oid::regprocedure::text, l.lanname, pg_get_function_result(p.oid), pg_get_function_arguments(p.oid)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
     where n.nspname in ('public', 'private') and p.prokind = 'f'"""):
    funcs[oid] = dict(oid=oid, ns=ns, name=name, src=src, sig=sig, lang=lang, result=result, args=args, key=f'{ns}.{name}')
by_key = {}
for f in funcs.values():
    by_key.setdefault(f['key'], []).append(f)
rels = {f'{a}.{b}' for a, b in q("""select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                     where n.nspname in ('public', 'private') and c.relkind in ('r', 'v', 'm', 'p')""")}

all_tables = OWNED_TABLES + list(FOREIGN_COLUMNS)
trig_rows = q(f"""select c.relname, t.tgname, pg_get_triggerdef(t.oid), t.tgfoid from pg_trigger t join pg_class c on c.oid = t.tgrelid
                   join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and not t.tgisinternal and c.relname in ({','.join(lit(t) for t in all_tables)}) order by 1, 2""")
triggers = [r for r in trig_rows if r[0] in OWNED_TABLES or r[1] in FOREIGN_TRIGGERS.get(r[0], [])]

# dependency closure from the roots and the trigger functions
seen, tables_used, stack = set(), set(), [f'public.{r}' for r in ROOTS] + [funcs[t[3]]['key'] for t in triggers]
for r in ROOTS:
    if f'public.{r}' not in by_key:
        sys.exit(f'missing root function public.{r} in {DB}')
while stack:
    k = stack.pop()
    if k in seen:
        continue
    seen.add(k)
    for f in by_key.get(k, []):
        for ns, n in set(re.findall(r'\b(public|private)\.([a-z_0-9]+)', f['src'])):
            kk = f'{ns}.{n}'
            if kk in by_key and kk not in seen:
                stack.append(kk)
            elif kk in rels:
                tables_used.add(n)


def owner_file(key):
    ns, n = key.split('.')
    return latest_file(r'function\s+' + ns + r'\.' + n + r'\s*\(')


def defined_in_report(key):
    ns, n = key.split('.')
    return any(re.search(r'function\s+' + ns + r'\.' + n + r'\s*\(', mig_text[f], re.I) for f in REPORT_MIGRATIONS if f in mig_text)


owned, shared = [], []
for k in sorted(seen):
    # report-owned: defined by a report migration (its latest definition on main is used, even if a later migration of another feature changed it)
    (owned if defined_in_report(k) and k not in NOT_OWNED else shared).append(k)

# order: SQL-language functions are checked when created, so a function comes after the functions and tables its body names
order, done = [], set()


def visit(k, path=()):
    if k in done or k in path:
        return
    for f in by_key[k]:
        for ns, n in set(re.findall(r'\b(public|private)\.([a-z_0-9]+)', f['src'])):
            kk = f'{ns}.{n}'
            if kk in seen and kk != k:
                visit(kk, path + (k,))
    done.add(k)
    order.append(k)


for k in sorted(seen):
    visit(k)

shared_tables = sorted(t for t in tables_used if t not in OWNED_TABLES and t not in FOREIGN_COLUMNS) + list(FOREIGN_COLUMNS)

# shared columns the module's functions name (a missing one fails at run time): checked in the preflight
col_rows = q(f"""select c.table_name, c.column_name from information_schema.columns c
                  where c.table_schema = 'public' and c.table_name in ({','.join(lit(t) for t in shared_tables)}) order by 1, ordinal_position""")
all_src = '\n'.join(f['src'] for k in seen for f in by_key[k])
pre_cols = []
for t, c in col_rows:
    if t in FOREIGN_COLUMNS and c in FOREIGN_COLUMNS[t]:
        continue
    if not re.search(r'\.' + re.escape(c) + r'\b', all_src):
        continue
    f2 = first_file(r'alter\s+table\s+(if\s+exists\s+)?(only\s+)?public\.' + re.escape(t) + r'\b[^;]*?add\s+column\s+(if\s+not\s+exists\s+)?' + re.escape(c) + r'\b')
    if f2 is None:
        continue  # an original column of the table (created with it): the table check covers it
    pre_cols.append((t, c, f2))
pre_tables = [(t, first_file(r'create\s+table\s+(if\s+not\s+exists\s+)?public\.' + t + r'\b')) for t in shared_tables]

# ---------------------------------------------------------------------------------------------------------------------------- tables
def table_columns(t):
    return q(f"""select a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, coalesce(pg_get_expr(d.adbin, d.adrelid), ''), a.attidentity, a.attgenerated
                   from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
                  where a.attrelid = 'public.{t}'::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum""")


def col_ddl(c, typ, notnull, default, ident, gen, for_add=False):
    s = f'{c} {typ}'
    if gen == 's':
        return s + f' generated always as ({default}) stored'
    if ident == 'a':
        s += ' generated always as identity'
    elif ident == 'd':
        s += ' generated by default as identity'
    elif default:
        s += f' default {default}'
    if notnull == 't' and (not for_add or default or ident):
        s += ' not null'
    return s


def constraints(t):
    return q(f"""select conname, contype, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.{t}'::regclass order by contype <> 'p', conname""")


out = []
w = out.append
w(f"""-- =============================================================================
-- Daily Reports: repair a database that missed one or more of the Daily Reports migrations (safe to run twice; nothing is deleted).
--
-- Symptom: Operations Head (and Department Head / Team Lead) -> Daily Reports -> Department Reports shows
--   "This feature needs a database update that has not been applied yet. Ask an administrator to run the latest migrations."
-- Cause: the screens (merged to main with PR #391) call public.daily_reports_hierarchy, public.daily_report_view and the Previous Reports
--   functions, created by 20270401000100_daily_report_direct_visibility.sql and 20270326000100_daily_report_previous_reports.sql. A database
--   that has not run them answers PGRST202 ("Could not find the function public.daily_reports_hierarchy(...) in the schema cache"), which the
--   API maps to the message above (server/http/errors.ts). 20270401000100 also stops on purpose when an earlier report migration is missing.
-- This file brings every Daily Reports object to the definition on main in one run, whatever subset of the report migrations was run before:
--   * report tables (work_reports, work_report_events, work_report_packages, work_report_package_events, work_report_signals,
--     daily_report_revisions, report_settings): created when missing; missing columns, constraints, indexes, triggers, RLS policies and
--     grants added. Existing rows are kept; the one-time backfills of 20261217000100 / 20261221000100 run only when their columns are new here.
--   * report functions ({len(owned)}): the latest definition (create or replace); out-of-date overloads of the same names are dropped.
--   * helpers of other modules ({len(shared)}): created only if missing, never replaced.
--   * tables and columns of other modules that the reports read: checked first; if one is missing nothing is changed and the error names the
--     migration file to run first.
-- Visibility rules (unchanged, enforced in the database): a submitted daily report is visible at once, without any approval, to the author's
--   Team Lead, the Department Head(s) of the department and the Operations Head(s) of that department; an Operations Head sees only the
--   departments assigned to them; AI Studio keeps its own reports and hierarchy. RLS stays on; nothing is granted to anon.
-- Generated from the migrations on main by scripts/generate_daily_reports_repair.py (do not edit by hand: regenerate).
-- =============================================================================

begin;
-- only warnings and the repair's own notices are shown (not one "already exists, skipping" line per column)
set local client_min_messages = warning;

-- 0. Preflight: other modules' tables and columns the reports read. Nothing is changed if one is missing.
do $$
declare
  v_missing text[] := '{{}}';
  v_row record;
begin
  for v_row in
    select * from (values""")
vals = [f"      ('table', {lit(t)}, null::text, {lit(f or 'unknown')})" for t, f in pre_tables]
vals += [f"      ('column', {lit(t)}, {lit(c)}, {lit(f)})" for t, c, f in pre_cols]
w(',\n'.join(vals))
w("""    ) as x(kind, tbl, col, file)
  loop
    if (v_row.kind = 'table' and to_regclass('public.' || v_row.tbl) is null)
       or (v_row.kind = 'column' and to_regclass('public.' || v_row.tbl) is not null
           and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = v_row.tbl and column_name = v_row.col)) then
      v_missing := array_append(v_missing, v_row.file || ' (' || v_row.tbl || coalesce('.' || v_row.col, '') || ')');
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    raise exception 'Daily Reports repair stopped before changing anything: run these migrations first, in order, then run this file again: %',
      (select string_agg(m, ', ' order by m) from (select distinct unnest(v_missing) as m) d);
  end if;
end $$;
""")

# 1. tables, columns and the one-time backfills
w('-- 1. Report tables and columns (latest form). The one-time backfills of earlier migrations run only when their columns are added here.')
w('do $$\ndeclare\n  v_had_tl_status boolean := exists (select 1 from information_schema.columns where table_schema = \'public\' and table_name = \'work_reports\' and column_name = \'tl_status\');')
w("  v_had_report_settings boolean := to_regclass('public.report_settings') is not null;\nbegin")
for t in OWNED_TABLES:
    cols = table_columns(t)
    cons = constraints(t)
    pk = [c for c in cons if c[1] == 'p']
    body = ',\n'.join(['    ' + col_ddl(*c) for c in cols] + [f'    constraint {c[0]} {c[2]}' for c in pk])
    w(f'  create table if not exists public.{t} (\n{body}\n  );')
    for c in cols:
        w(f'  alter table public.{t} add column if not exists {col_ddl(*c, for_add=True)};')
for t, cl in FOREIGN_COLUMNS.items():
    for c in table_columns(t):
        if c[0] in cl:
            w(f'  alter table public.{t} add column if not exists {col_ddl(*c, for_add=True)};')
w("""  -- 20261217000100: Team Member reports written before the two-level review keep the Team Lead's decision as the first-stage decision.
  if not v_had_tl_status then
    update public.work_reports r set
      tl_status = case r.status when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' when 'REVISION_REQUIRED' then 'REVISION_REQUIRED' else 'PENDING' end,
      tl_reviewer_id = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by end,
      tl_reviewer_name = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by_name end,
      tl_reviewed_at = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_at end,
      tl_comment = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.review_comment end,
      team_lead_id = coalesce(r.team_lead_id, r.reviewed_by),
      team_lead_name = coalesce(r.team_lead_name, r.reviewed_by_name),
      decision_stage = case when r.status in ('REJECTED', 'REVISION_REQUIRED') then 'TEAM_LEAD' end,
      dh_status = case when r.status = 'APPROVED' then 'PENDING' end,
      status = case when r.status = 'APPROVED' then 'PENDING_DEPARTMENT_HEAD' else r.status end
     where r.kind = 'MEMBER' and r.status <> 'DRAFT' and r.tl_status is null;
  end if;
  -- 20261221000100: a Team Lead's single-stage decision becomes its Department Head decision.
  if not v_had_report_settings then
    update public.work_reports r set
      dh_status = case r.status when 'APPROVED' then 'APPROVED' when 'REJECTED' then 'REJECTED' when 'REVISION_REQUIRED' then 'REVISION_REQUIRED' else 'PENDING' end,
      dh_reviewer_id = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by end,
      dh_reviewer_name = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_by_name end,
      dh_reviewed_at = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.reviewed_at end,
      dh_comment = case when r.status in ('APPROVED', 'REJECTED', 'REVISION_REQUIRED') then r.review_comment end
     where r.kind = 'TEAM_LEAD' and r.status <> 'DRAFT' and r.dh_status is null;
  end if;
end $$;
insert into public.report_settings (id) values (true) on conflict (id) do nothing;
""")

# 2. constraints: added when missing, replaced when their definition differs; existing rows are checked separately so old data never blocks the run
w("-- 2. Constraints: added when missing, replaced when different. Added NOT VALID, then validated; a row that breaks one only gives a notice.")
w("do $$\ndeclare\n  v record;\n  v_path text := current_setting('search_path');\nbegin\n  -- compare and add with fully qualified names, as they were generated\n  perform set_config('search_path', '', true);\n  for v in select * from (values")
cvals = []
for t in OWNED_TABLES:
    for name, typ, d in constraints(t):
        if typ == 'p':
            continue
        cvals.append(f'    ({lit(t)}, {lit(name)}, {lit(typ)}, {lit(d)})')
for t in FOREIGN_COLUMNS:
    for name, typ, d in constraints(t):
        if typ == 'c' and any(re.search(r'\b' + c + r'\b', d) for c in FOREIGN_COLUMNS[t]):
            cvals.append(f'    ({lit(t)}, {lit(name)}, {lit(typ)}, {lit(d)})')
w(',\n'.join(cvals))
w("""  ) as c(tbl, name, typ, def)
  loop
    if exists (select 1 from pg_constraint k where k.conrelid = ('public.' || v.tbl)::regclass and k.conname = v.name and pg_get_constraintdef(k.oid) = v.def) then
      continue;
    end if;
    execute format('alter table public.%I drop constraint if exists %I', v.tbl, v.name);
    if v.typ = 'u' then
      begin
        execute format('alter table public.%I add constraint %I %s', v.tbl, v.name, v.def);
      exception when unique_violation then
        raise warning 'Daily Reports repair: % on % not added: existing rows repeat the same values (nothing was changed).', v.name, v.tbl;
      end;
    else
      execute format('alter table public.%I add constraint %I %s not valid', v.tbl, v.name, v.def);
      begin
        execute format('alter table public.%I validate constraint %I', v.tbl, v.name);
      exception when check_violation or foreign_key_violation then
        raise warning 'Daily Reports repair: % on % applies to new rows only: some existing rows do not meet it (they were kept as they are).', v.name, v.tbl;
      end;
    end if;
  end loop;
  perform set_config('search_path', v_path, true);
end $$;
""")

# 3. indexes
w('-- 3. Indexes')
idx = q(f"""select c.relname, i.relname, pg_get_indexdef(i.oid), x.indisunique from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class c on c.oid = x.indrelid
             join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and (c.relname in ({','.join(lit(t) for t in OWNED_TABLES)})
                   or i.relname in ({','.join(lit(i) for l in FOREIGN_INDEXES.values() for i in l)}))
              and not exists (select 1 from pg_constraint k where k.conindid = i.oid) order by 1, 2""")
for t, name, d, uniq in idx:
    stmt = re.sub(r'^CREATE (UNIQUE )?INDEX ', lambda m: f'CREATE {m.group(1) or ""}INDEX IF NOT EXISTS ', d)
    if uniq == 't':
        w(f"do $$ begin\n  execute {lit(stmt)};\nexception when unique_violation then\n  raise warning 'Daily Reports repair: index {name} not added: existing rows repeat the same values (nothing was changed).';\nend $$;")
    else:
        w(stmt + ';')
w('')

# 4. functions
w('-- 4. Functions. Out-of-date overloads and versions whose arguments or result changed are dropped first, so create or replace succeeds.')
w("do $$\ndeclare\n  v record;\n  v_path text := current_setting('search_path');\nbegin\n  perform set_config('search_path', '', true);  -- compare with schema-qualified type names, as generated\n  for v in")
w('    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace')
w('      join (values')
fv = []
for k in owned:
    for f in by_key[k]:
        fv.append(f"        ({lit(f['ns'])}, {lit(f['name'])}, {lit(f['sig'])}, {lit(f['args'])}, {lit(f['result'])})")
w(',\n'.join(fv))
w("""      ) as w(ns, name, sig, args, result) on w.ns = n.nspname and w.name = p.proname
     where p.prokind = 'f'
     group by p.oid
    having not bool_or(p.oid::regprocedure::text = w.sig and pg_get_function_arguments(p.oid) = w.args and pg_get_function_result(p.oid) = w.result)
  loop
    execute format('drop function %s', v.sig);
  end loop;
  perform set_config('search_path', v_path, true);
end $$;
-- the bodies are checked when they run (as pg_dump does): some overloads call each other
set local check_function_bodies = off;
""")


def acl_sql(f):
    rows = q(f"""select coalesce(r.rolname, 'public'), a.privilege_type from pg_proc p, aclexplode(p.proacl) a left join pg_roles r on r.oid = a.grantee
                  where p.oid = {f['oid']} and coalesce(r.rolname, 'public') <> (select rolname from pg_roles where oid = p.proowner)""")
    acl = q(f"select proacl is null from pg_proc where oid = {f['oid']}")[0][0] == 't'
    s = '' if acl else f"revoke all on function {f['sig']} from public, anon, authenticated;\n"
    for role, priv in rows:
        if role in ('anon',):
            continue
        s += f"grant {priv.lower()} on function {f['sig']} to {role};\n"
    return s


n_shared = n_owned = 0
for k in order:
    for f in sorted(by_key[k], key=lambda x: x['sig']):
        d = q(f"select pg_get_functiondef({f['oid']})")[0][0].rstrip()
        if k in owned:
            n_owned += 1
            w(d + ';')
            w(acl_sql(f))
        else:
            n_shared += 1
            ddl = d + ';\n' + acl_sql(f)
            w(f"-- {f['sig']}: another module's helper (latest: {owner_file(k)}); created only if missing")
            w(f"do $$ begin\n  if to_regprocedure({lit(f['sig'])}) is null then\n    execute {dollar(ddl, 'fn')};\n  end if;\nend $$;\n")

# 5. triggers
w('set local check_function_bodies = on;\n')
w('-- 5. Triggers')
for t, name, d, foid in triggers:
    w(f'drop trigger if exists {name} on public.{t};')
    w(d + ';')
w('')

# 6. RLS, policies and grants
w('-- 6. Row level security (always on), policies and grants: as on main. Nothing is granted to anon.')
for t in OWNED_TABLES:
    w(f'alter table public.{t} enable row level security;')
    for name, cmd, roles, using, check, perm in q(f"""select policyname, cmd, array_to_string(roles, ', '), coalesce(qual, ''), coalesce(with_check, ''), permissive
                                                       from pg_policies where schemaname = 'public' and tablename = '{t}' order by 1"""):
        s = f'drop policy if exists {name} on public.{t};\ncreate policy {name} on public.{t} as {perm.lower()} for {cmd.lower()} to {roles}'
        if using:
            s += f' using ({using})'
        if check:
            s += f' with check ({check})'
        w(s + ';')
    w(f'revoke all on public.{t} from public, anon, authenticated;')
    for role, privs in q(f"""select r.rolname, string_agg(a.privilege_type, ', ' order by a.privilege_type) from pg_class c, aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
                              where c.oid = 'public.{t}'::regclass and r.rolname in ('authenticated', 'service_role') group by 1 order by 1"""):
        w(f'grant {privs.lower()} on public.{t} to {role};')
    seq = q(f"select pg_get_serial_sequence('public.{t}', a.attname) from pg_attribute a where a.attrelid = 'public.{t}'::regclass and a.attnum > 0 and pg_get_serial_sequence('public.{t}', a.attname) is not null")
    for (s,) in seq:
        for role, privs in q(f"""select r.rolname, string_agg(a.privilege_type, ', ' order by a.privilege_type) from pg_class c, aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
                                  where c.oid = '{s}'::regclass and r.rolname in ('authenticated', 'service_role') group by 1 order by 1"""):
            w(f'grant {privs.lower()} on sequence {s} to {role};')
w('')
w("""commit;

-- 7. Make the API see the new functions at once (PostgREST schema cache).
notify pgrst, 'reload schema';
""")
sys.stdout.write('\n'.join(out))
sys.stderr.write(f'owned functions: {n_owned}, shared helpers: {n_shared}, tables: {len(OWNED_TABLES)}, preflight: {len(pre_tables)} tables / {len(pre_cols)} columns\n')

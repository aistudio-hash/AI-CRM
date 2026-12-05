-- =============================================================================
-- Whole-schema security guard (docs/architecture/ARCHITECTURE_AUDIT.md §4). Three properties the December 2026 audit found true of all
-- 376 tables and about 1,560 privileged functions, kept true from now on: a migration that forgets one fails here by name.
--   1. every table of the public schema has row-level security switched on;
--   2. no policy lets everybody through (USING true / WITH CHECK true);
--   3. every SECURITY DEFINER function of the public and private schemas pins its search_path.
-- (That signed-out visitors can call only three functions and hold no table privilege is checked in security_test.sql.)
-- Runs right after the migrations (supabase/tests/run.sh), before other suites create scratch tables of their own. It creates one probe table,
-- policy and function to prove the guard notices them, and removes them again.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- Security: whole-schema guard'
reset role;

select test.check(
  (select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  'every public table has row-level security on' || coalesce(' (missing on: ' || (
     select string_agg(c.relname, ', ' order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity) || ')', ''));

select test.check(
  (select count(*) = 0 from pg_policies where schemaname = 'public' and (btrim(coalesce(qual, '')) = 'true' or btrim(coalesce(with_check, '')) = 'true')),
  'no policy lets everybody through' || coalesce(' (open: ' || (
     select string_agg(tablename || '.' || policyname, ', ' order by tablename, policyname) from pg_policies
      where schemaname = 'public' and (btrim(coalesce(qual, '')) = 'true' or btrim(coalesce(with_check, '')) = 'true')) || ')', ''));

select test.check(
  (select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')),
  'every SECURITY DEFINER function pins its search_path' || coalesce(' (missing on: ' || (
     select string_agg(n.nspname || '.' || p.proname, ', ' order by 1) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosecdef
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')) || ')', ''));

-- the guard itself notices a table without row security, an open policy and a definer function with no search_path
create table public.guard_probe (id int);
create function public.guard_probe_fn() returns int language sql security definer as $$ select 1 $$;
select test.check((select count(*) = 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  'the guard sees a table created without row-level security');
alter table public.guard_probe enable row level security;
create policy guard_probe_open on public.guard_probe for select using (true);
select test.check((select count(*) = 1 from pg_policies where schemaname = 'public' and btrim(coalesce(qual, '')) = 'true'), 'and a policy that lets everybody through');
select test.check((select count(*) = 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
                     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c where c like 'search_path=%')), 'and a definer function with no search_path');
drop function public.guard_probe_fn();
drop table public.guard_probe;
\echo '=== SCHEMA SECURITY GUARD PASSED ==='

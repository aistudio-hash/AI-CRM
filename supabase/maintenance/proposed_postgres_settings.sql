-- =============================================================================
-- PROPOSED PostgreSQL settings for the self-hosted database on the Contabo server (4 vCPU, 8 GB RAM, NVMe, shared with the whole
-- Supabase stack). NOT APPLIED ANYWHERE. Do not run this file as a whole.
--
-- The reasoning, cost, risk and check for every line is in docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md §3. This file is that
-- table as statements, so an approved group can be applied exactly as reviewed. Rules:
--   1. First run block 2 of supabase/maintenance/performance_diagnostics.sql and KEEP THE OUTPUT: it is the "before", and the rollback.
--   2. Take a backup, and apply ONE group at a time, in a quiet hour, with the owner's approval for that group.
--   3. Run it as the database superuser (in psql on the server, or Studio's SQL editor connected as supabase_admin / postgres).
--      ALTER SYSTEM cannot run inside a transaction block: run the statements of a group one by one.
--   4. Groups A to D take effect with a reload (no restart, nobody is disconnected). Group E needs a RESTART of the database container
--      (a short outage): plan it separately.
--   5. Watch for a day before the next group. To undo a line:  alter system reset <name>;  select pg_reload_conf();
-- The values assume the memory budget of §2 of that document. If the server report shows less free memory than assumed, lower
-- shared_buffers (group E) before anything else.
-- =============================================================================

-- ---- Group A: planner, for NVMe storage (reload) ---------------------------------------------------------------------------------
-- alter system set random_page_cost = 1.1;
-- alter system set effective_io_concurrency = 200;
-- alter system set effective_cache_size = '3GB';
-- alter system set jit = off;
-- select pg_reload_conf();
-- check: select name, setting from pg_settings where name in ('random_page_cost', 'effective_io_concurrency', 'effective_cache_size', 'jit');

-- ---- Group B: memory per query and for maintenance (reload) ----------------------------------------------------------------------
-- alter system set work_mem = '8MB';
-- alter system set maintenance_work_mem = '256MB';
-- alter system set autovacuum_work_mem = '128MB';
-- select pg_reload_conf();

-- ---- Group C: write-ahead log, checkpoints, vacuum pace (reload) -----------------------------------------------------------------
-- alter system set max_wal_size = '2GB';
-- alter system set min_wal_size = '512MB';
-- alter system set checkpoint_timeout = '15min';
-- alter system set checkpoint_completion_target = 0.9;
-- alter system set autovacuum_vacuum_cost_limit = 800;
-- alter system set max_parallel_workers = 2;
-- alter system set max_parallel_workers_per_gather = 1;
-- alter system set max_parallel_maintenance_workers = 1;
-- select pg_reload_conf();

-- ---- Group D: time limits and logging (reload; the role settings apply to new connections) ---------------------------------------
-- alter system set idle_in_transaction_session_timeout = '60s';
-- alter system set log_min_duration_statement = '1000ms';
-- alter system set log_lock_waits = on;
-- alter system set log_checkpoints = on;
-- alter system set log_autovacuum_min_duration = '1000ms';
-- alter system set track_io_timing = on;
-- select pg_reload_conf();
-- Per role, ONLY where block 3 of the diagnostics shows the limit is missing (Supabase's image normally sets the first two already):
-- alter role authenticated set statement_timeout = '8s';
-- alter role anon set statement_timeout = '3s';
-- alter role service_role set statement_timeout = '60s';
-- alter role authenticated set lock_timeout = '5s';
-- then make PostgREST take new connections:  notify pgrst, 'reload config';

-- ---- Group E: needs a RESTART of the database container ---------------------------------------------------------------------------
-- alter system set shared_buffers = '1536MB';        -- '1GB' if the server report shows less than 2 GB available
-- alter system set autovacuum_max_workers = 2;
-- (restart the db container in a maintenance window; then: select name, setting, unit, pending_restart from pg_settings where name in ('shared_buffers', 'autovacuum_max_workers');)

-- ---- Group F: per-table vacuum thresholds (a migration, prepared only after block 13 of the diagnostics shows which tables need it) --
-- alter table public.crocodial_ext_calls set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
-- alter table public.crocodial_ext_leads set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
-- alter table public.crocodial_crm_lead_links set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
-- alter table public.customers set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
-- alter table public.notifications set (autovacuum_vacuum_scale_factor = 0.05, autovacuum_analyze_scale_factor = 0.02);
-- undo: alter table ... reset (autovacuum_vacuum_scale_factor, autovacuum_analyze_scale_factor);

-- Deliberately NOT proposed: synchronous_commit = off (risks the last moments of committed payments in a crash), a higher
-- max_connections (the pools are what to size, §4), huge_pages, and any setting copied from a tuning guide for a dedicated database server.
select 'This file is a proposal: every statement in it is commented out on purpose.' as note;

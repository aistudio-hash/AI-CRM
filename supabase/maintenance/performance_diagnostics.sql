-- =============================================================================
-- READ-ONLY performance and configuration snapshot of the self-hosted database (docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md).
-- Run it in Studio's SQL editor (or psql), one numbered block at a time, during a normal working hour. Every block only SELECTs from
-- PostgreSQL's own statistics views: it changes nothing, takes no lock that blocks anybody, and returns settings, counts, sizes and query
-- TEXT with its values replaced by $1, $2 (pg_stat_statements never stores the values). Paste the RESULTS back.
-- supabase/maintenance/usage_report.sql covers sizes, unused indexes and growth; this file covers settings, load, locks and slow queries.
-- =============================================================================

-- 1. Version, uptime and when the statistics were last reset (how long the numbers below have been collecting)
select version(), pg_postmaster_start_time() as started, now() - pg_postmaster_start_time() as uptime,
       (select stats_reset from pg_stat_database where datname = current_database()) as stats_since;

-- 2. The settings the tuning proposal is about: current value, where it comes from, and whether a change needs a restart
select name, setting, unit, source, context, pending_restart
  from pg_settings
 where name in ('shared_buffers', 'effective_cache_size', 'work_mem', 'maintenance_work_mem', 'max_connections', 'superuser_reserved_connections',
                'random_page_cost', 'effective_io_concurrency', 'wal_buffers', 'max_wal_size', 'min_wal_size', 'checkpoint_timeout',
                'checkpoint_completion_target', 'autovacuum', 'autovacuum_max_workers', 'autovacuum_naptime', 'autovacuum_vacuum_scale_factor',
                'autovacuum_analyze_scale_factor', 'autovacuum_vacuum_cost_limit', 'default_statistics_target', 'max_worker_processes',
                'max_parallel_workers', 'max_parallel_workers_per_gather', 'max_parallel_maintenance_workers', 'statement_timeout', 'lock_timeout',
                'idle_in_transaction_session_timeout', 'log_min_duration_statement', 'shared_preload_libraries', 'wal_level', 'archive_mode',
                'synchronous_commit', 'huge_pages', 'jit', 'track_io_timing', 'temp_file_limit', 'log_lock_waits', 'log_checkpoints',
                'log_autovacuum_min_duration', 'password_encryption', 'ssl', 'listen_addresses')
 order by name;

-- 3. Time limits set per role (the API's own roles: authenticator, authenticated, anon, service_role)
select r.rolname, s.setconfig
  from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
 where s.setconfig is not null order by r.rolname;

-- 4. Connections right now, against the limit: by role, application and state
select (select setting::int from pg_settings where name = 'max_connections') as max_connections,
       count(*) as total, count(*) filter (where state = 'active') as active, count(*) filter (where state = 'idle') as idle,
       count(*) filter (where state like 'idle in transaction%') as idle_in_transaction, count(*) filter (where wait_event_type = 'Lock') as waiting_for_lock
  from pg_stat_activity where backend_type = 'client backend';
select usename, application_name, state, count(*), max(now() - state_change) as longest_in_state
  from pg_stat_activity where backend_type = 'client backend'
 group by 1, 2, 3 order by count(*) desc;

-- 5. Long transactions and statements (anything open for more than a minute holds back vacuum; text shortened)
select pid, usename, application_name, state, now() - xact_start as transaction_age, now() - query_start as statement_age, wait_event_type, wait_event,
       left(query, 160) as query
  from pg_stat_activity
 where backend_type = 'client backend' and xact_start is not null and now() - xact_start > interval '1 minute'
 order by xact_start;

-- 6. Who is waiting for whom (empty is the normal answer)
select blocked.pid as blocked_pid, now() - blocked.query_start as waiting_for, left(blocked.query, 120) as blocked_query,
       blocking.pid as blocking_pid, blocking.state as blocking_state, left(blocking.query, 120) as blocking_query
  from pg_stat_activity blocked
  join lateral unnest(pg_blocking_pids(blocked.pid)) b(pid) on true
  join pg_stat_activity blocking on blocking.pid = b.pid;

-- 7. The database as a whole: cache hit ratio, temporary files (sorts that did not fit work_mem), deadlocks, rollbacks
select numbackends, xact_commit, xact_rollback, round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) as cache_hit_pct,
       tup_returned, tup_fetched, tup_inserted, tup_updated, tup_deleted, temp_files, pg_size_pretty(temp_bytes) as temp_written, deadlocks,
       blk_read_time, blk_write_time
  from pg_stat_database where datname = current_database();

-- 8. Checkpoints and background writing (many "requested" checkpoints against "timed" ones means max_wal_size is too small)
--    PostgreSQL 15 / 16: this view. PostgreSQL 17+: use `select * from pg_stat_checkpointer;` instead.
select checkpoints_timed, checkpoints_req, checkpoint_write_time, checkpoint_sync_time, buffers_checkpoint, buffers_clean, buffers_backend, maxwritten_clean, stats_reset
  from pg_stat_bgwriter;

-- 9. Write-ahead log on disk, replication slots that hold it back, and archiving
select pg_size_pretty(sum(size)) as wal_on_disk, count(*) as files from pg_ls_waldir();
select slot_name, slot_type, active, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) as wal_held_back from pg_replication_slots;
select archived_count, last_archived_time, failed_count, last_failed_time from pg_stat_archiver;

-- 10. The 25 statements that used the most database time (needs pg_stat_statements, which Supabase's image loads; if it is "not found", write
--     extensions.pg_stat_statements in blocks 10 and 11)
select round(total_exec_time::numeric) as total_ms, calls, round(mean_exec_time::numeric, 1) as mean_ms, round(max_exec_time::numeric) as max_ms,
       round(100.0 * total_exec_time / sum(total_exec_time) over (), 1) as pct_of_time, rows,
       shared_blks_hit, shared_blks_read, temp_blks_written, (select rolname from pg_roles where oid = userid) as role, left(query, 200) as query
  from pg_stat_statements
 order by total_exec_time desc limit 25;

-- 11. The 25 slowest statements on average that ran at least 20 times
select round(mean_exec_time::numeric, 1) as mean_ms, round(max_exec_time::numeric) as max_ms, calls, rows, (select rolname from pg_roles where oid = userid) as role,
       left(query, 200) as query
  from pg_stat_statements where calls >= 20
 order by mean_exec_time desc limit 25;

-- 12. Tables read row by row most often (a large table with many sequential reads and few index reads is a missing-index candidate)
select relname, seq_scan, seq_tup_read, idx_scan, n_live_tup, case when seq_scan > 0 then seq_tup_read / seq_scan end as rows_per_seq_scan
  from pg_stat_user_tables where schemaname in ('public', 'private')
 order by seq_tup_read desc limit 25;

-- 13. Vacuum: dead rows, the last vacuum / analyze of each busy table, and how often rows change
select relname, n_live_tup, n_dead_tup, round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) as dead_pct,
       n_tup_ins, n_tup_upd, n_tup_hot_upd, n_tup_del, last_autovacuum, last_autoanalyze, autovacuum_count, autoanalyze_count
  from pg_stat_user_tables where schemaname in ('public', 'private', 'auth', 'realtime')
 order by n_dead_tup desc limit 25;

-- 14. Transaction id age (wraparound distance: anything near 200,000,000 makes autovacuum work hard; far below is healthy)
select datname, age(datfrozenxid) as xid_age from pg_database order by 2 desc;

-- 15. Realtime: the publication's tables and the subscriptions the database checks every change against
select count(*) as published_tables from pg_publication_tables where pubname = 'supabase_realtime';
select count(*) as subscriptions from realtime.subscription;

-- 16. Scheduled jobs inside the database (pg_cron), if it is installed: what runs and how the last runs went
select jobid, schedule, left(command, 100) as command, active from cron.job order by jobid;
select jobid, status, count(*), max(end_time) as last_end, max(end_time - start_time) as longest
  from cron.job_run_details where start_time > now() - interval '2 days' group by 1, 2 order by 1, 2;

-- 17. Crocodial sync: how far apart the runs of each connection really are (the gap should be the configured interval, 60 minutes by default)
select c.name, r.finished_at, r.finished_at - lag(r.finished_at) over (partition by r.connection_id order by r.finished_at) as since_previous_run
  from public.crocodial_sync_runs r join public.crocodial_connections c on c.id = r.connection_id
 where r.finished_at > now() - interval '2 days'
 order by c.name, r.finished_at desc;
select c.name, s.resource, s.last_run_at, s.last_ok_at, s.last_full_at, s.next_page, s.running_since
  from public.crocodial_sync_state s join public.crocodial_connections c on c.id = s.connection_id order by 1, 2;

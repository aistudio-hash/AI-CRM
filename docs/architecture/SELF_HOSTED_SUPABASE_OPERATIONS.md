# Self-hosted Supabase on the Contabo server: audit plan, tuning, connections, backups, monitoring

The server: Contabo Cloud VPS Plus 4, AMD EPYC, **4 vCPU, 8 GB RAM, 150 GB NVMe**, 500 Mbit/s, 5 snapshots, serving
`https://supabase.amuwacorporation.com`. The CRM's Worker runs on Cloudflare and reaches it over HTTPS.

**Status of this document.** The server was not reachable from the audit environment and no SSH access was provided, so **nothing here
was observed on the server and nothing was changed**. Section 1 gives the two read-only snapshots that replace the assumptions below
with facts. Every proposed setting says "current value: to be read" for that reason. Nothing in this document should be applied
without the owner's explicit approval, a fresh backup and the rollback written next to each item.

`docs/SELF_HOSTING_SUPABASE.md` is the earlier migration plan; it was written for a larger plan (6 vCPU, 12 GB). Its security and
backup rules still apply; its sizing does not.

## 1. Collect the facts first (read-only, about 15 minutes)

| What | How | Gives |
| --- | --- | --- |
| Server | `bash scripts/ops/contabo-readonly-diagnostics.sh > server-report.txt 2>&1` on the host | OS, uptime and restarts, memory and swap, CPU steal and I/O wait, disk space and latency, listening ports, firewall, SSH settings, pending security updates, every container with image version, restarts, health, limits, ports and current CPU / memory, log sizes, the TLS certificate's expiry |
| Database | `supabase/maintenance/performance_diagnostics.sql`, block by block, in Studio's SQL editor during a working hour | every setting discussed in §3 with its current value, per-role time limits, connections by role and state, long transactions, lock waits, cache hit ratio, temporary files, checkpoints, WAL size and replication slots, the top statements by total and by mean time, sequential scans, dead rows and vacuum history, transaction id age, Realtime subscriptions, pg_cron jobs, the real gaps between Crocodial syncs |
| Sizes and unused indexes | `supabase/maintenance/usage_report.sql` (already in the repository) | table and index sizes, indexes with zero scans |

Both scripts only read. Neither prints a key, password or environment variable. Look through the output before sending it: it contains
host names and container names.

## 2. Memory budget for an 8 GB server that runs the whole stack

PostgreSQL does not own this machine. The figures below are **typical** resident sizes of a default Supabase Docker stack, used only to
show the shape of the budget; replace each with the `docker stats` line from the server report.

| Consumer | Typical | Note |
| --- | ---: | --- |
| Operating system, Docker, reverse proxy | 0.5 GB | |
| Kong | 0.3 GB | |
| Realtime | 0.3 GB | grows with subscriptions |
| Supavisor (pooler) | 0.3 GB | |
| Studio + postgres-meta | 0.4 GB | only needed while an administrator uses it |
| Analytics (Logflare) + Vector | 0.8 to 1.2 GB | the heaviest optional service |
| Auth, PostgREST, Storage, imgproxy, edge runtime | 0.5 GB | |
| **Everything except PostgreSQL** | **about 3.1 to 3.5 GB** | |
| PostgreSQL `shared_buffers` | 1.5 GB | §3 |
| PostgreSQL backends (about 40 × 10 to 15 MB) | 0.4 to 0.6 GB | grows with connections, which is why §4 caps them |
| Query work memory in use at once | 0.2 to 0.4 GB | `work_mem` × concurrent sort / hash nodes |
| Maintenance (one autovacuum or index build) | 0.25 GB | |
| **PostgreSQL in total** | **about 2.4 to 2.8 GB** | |
| Left for the filesystem cache and spikes | about 1.7 to 2.5 GB | must not go to zero: backups, a sync and a spike can coincide |

Consequences:

- `shared_buffers` at the textbook "25% of RAM" (2 GB) is the ceiling here, not the starting point, because a third of the RAM belongs
  to other containers.
- Services that are not used are the cheapest memory to get back. **Verify use before stopping anything**:
  - Storage and imgproxy: the CRM stores files in R2; Supabase Storage is only the fallback driver. Check `STORAGE_PROVIDER` and the `R2_*` values on the Worker
    and whether any bucket holds objects.
  - Edge functions: none are in the repository.
  - Analytics (Logflare) and Vector: only feed Studio's log pages.
  - Studio and postgres-meta: needed for the SQL editor, which is how migrations are run. Keep, but never expose publicly.
- Give each container a memory limit so one of them cannot take the database down with it, and make sure PostgreSQL is the last
  process the kernel would kill.

## 3. PostgreSQL settings: proposal

For each setting: the direction, why, the cost, the risk, whether it needs a restart, how to check it worked, and how to undo it. The
"current" column is filled from block 2 of the diagnostics. **Apply none of this without approval**; apply one group at a time, during a
quiet hour, after a backup, and watch for a day before the next.

The same proposal as statements, grouped and commented out, ready to be applied one approved group at a time:
`supabase/maintenance/proposed_postgres_settings.sql`. An example of the container-side settings (memory limits, log rotation, ports bound to
the machine itself, PostgREST's pool) is in `docs/architecture/examples/docker-compose.override.example.yml`.

How to apply on the Supabase Docker stack: add the settings to the database service's `command:` (`-c name=value`) or a mounted
`postgresql.conf` include, never by editing files inside the container (they are lost on re-create). `alter system` also works and is
recorded in `postgresql.auto.conf` on the data volume; undo with `alter system reset <name>; select pg_reload_conf();`.

### 3.1 Memory

| Setting | Current | Proposed | Why | Cost and risk | Restart | Check | Undo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `shared_buffers` | to be read (the image's default is often 128 MB to 1 GB) | **1.5 GB** (1 GB if the report shows under 2 GB free) | the working set of a database this size fits; a larger value only takes memory from the other containers and the file cache | too high → swapping, which is far worse than a small cache | **yes** | block 7 cache hit ratio stays above 99%; `free -m` shows no swap growth | previous value, restart |
| `effective_cache_size` | to be read | **3 GB** | tells the planner how much the OS cache plus shared buffers hold; it allocates nothing | none (planner hint) | reload | plans for the lists in block 10 keep using indexes | previous value, reload |
| `work_mem` | to be read (default 4 MB) | **8 MB** globally | the list functions sort and hash a few hundred thousand rows; 4 MB spills to disk (visible as `temp_files` in block 7). Every sort node of every concurrent query can use this much, so it is kept small | 40 connections × 2 nodes × 8 MB = 0.64 GB worst case, inside the budget | reload | `temp_files` / `temp_bytes` in block 7 stop growing during working hours | previous value, reload |
| `maintenance_work_mem` | to be read (default 64 MB) | **256 MB** | faster vacuum and index builds | one maintenance job at a time uses it; with `autovacuum_max_workers` 2 the worst case is 512 MB unless `autovacuum_work_mem` is set | reload | autovacuum durations in the log | previous value, reload |
| `autovacuum_work_mem` | to be read (default -1) | **128 MB** | caps what each autovacuum worker may take | none | reload | | reset, reload |
| `huge_pages` | to be read | leave `try` | not worth the operational risk at 1.5 GB | | | | |

### 3.2 Planner (NVMe)

| Setting | Current | Proposed | Why | Risk | Restart | Check | Undo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `random_page_cost` | to be read (default 4.0) | **1.1** | the default assumes spinning disks; on NVMe it makes the planner avoid index scans it should use. The calls list in `PERFORMANCE_BASELINE.md` §3.1 is an example of a query where the planner preferred reading a whole table | plans change; a few may get worse | reload | compare block 10 mean times a day before and after | previous value, reload |
| `effective_io_concurrency` | to be read (default 1) | **200** | NVMe can serve many reads at once (bitmap heap scans) | none | reload | | previous value, reload |
| `default_statistics_target` | to be read (default 100) | leave 100 | no evidence of bad estimates from coarse statistics; raise per column only where a plan proves it | | | | |
| `jit` | to be read (default on) | **off** | JIT compilation costs tens of milliseconds per query and only pays off for long analytical queries; this workload is thousands of short function calls | none for this workload | reload | mean time of the shortest frequent statements in block 11 | `on`, reload |

### 3.3 Write-ahead log and checkpoints

| Setting | Current | Proposed | Why | Cost and risk | Restart | Check | Undo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `max_wal_size` | to be read (default 1 GB) | **2 GB** | fewer forced checkpoints during a Crocodial sync or an import; forced checkpoints are the classic cause of periodic stalls | up to 2 GB more disk for WAL; slightly longer crash recovery | reload | block 8: `checkpoints_req` stays small against `checkpoints_timed` | previous value, reload |
| `min_wal_size` | to be read (default 80 MB) | **512 MB** | recycles WAL files instead of creating them | 0.5 GB disk | reload | | previous value, reload |
| `checkpoint_timeout` | to be read (default 5 min) | **15 min** | spreads checkpoint writes; fewer full-page images | longer crash recovery (a minute or two) | reload | block 8 | previous value, reload |
| `checkpoint_completion_target` | to be read (default 0.9) | **0.9** | keep | | | | |
| `wal_buffers` | to be read (default -1 = auto) | leave auto | auto gives 1/32 of shared buffers, up to 16 MB | | | | |
| `wal_level`, `archive_mode` | to be read | decided by the backup design in §6 | point-in-time recovery needs archiving | | **yes** | | |
| `synchronous_commit` | to be read (default on) | **leave on** | turning it off risks losing the last moments of committed work in a crash; this database holds payments and invoices | | | | |

### 3.4 Connections and workers

| Setting | Current | Proposed | Why | Risk | Restart | Check | Undo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `max_connections` | to be read (Supabase's default is 100) | **keep at or below 100**; do not raise | each backend costs memory and a 4-core machine cannot run more than a handful of queries at once anyway; the pooler and PostgREST's own pool are what should be sized (§4) | raising it invites the memory exhaustion that froze the hosted project (`docs/OUTAGES.md`) | **yes** | block 4 | previous value, restart |
| `max_worker_processes` | to be read (default 8) | leave (extensions such as pg_cron and pg_net need slots) | | | | | |
| `max_parallel_workers` | to be read (default 8) | **2** | with 4 cores shared by eight services, parallel queries should never take the whole machine | large reports get slower | reload | CPU during reports | previous value, reload |
| `max_parallel_workers_per_gather` | to be read (default 2) | **1** | one helper per query; the interactive workload gains nothing from more | same | reload | | previous value, reload |
| `max_parallel_maintenance_workers` | to be read (default 2) | **1** | index builds leave cores for users | slower index builds | reload | | previous value, reload |

### 3.5 Autovacuum

| Setting | Current | Proposed | Why | Risk | Restart | Check | Undo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `autovacuum` | to be read | **on** (never off) | | | | block 13 | |
| `autovacuum_max_workers` | to be read (default 3) | **2** | two workers are enough for this size and leave cores free | a backlog on a very busy day | **yes** | block 13: `dead_pct` stays low | previous value, restart |
| `autovacuum_naptime` | to be read (default 1 min) | leave | | | | | |
| `autovacuum_vacuum_scale_factor` | to be read (default 0.2) | leave globally; **0.05 per table** on the tables that are updated in place: `customers`, `notifications`, `support_tickets`, `crocodial_ext_leads`, `crocodial_ext_calls`, `crocodial_crm_lead_links`, `automation_jobs` | 20% of a multi-million-row call table is hundreds of thousands of dead rows before vacuum starts | slightly more vacuum I/O | no (`alter table ... set (...)`) | block 13 | `alter table ... reset (...)` |
| `autovacuum_analyze_scale_factor` | to be read (default 0.1) | **0.02 per table** on the same tables | fresh statistics keep the plans stable as the tables grow | | no | `last_autoanalyze` in block 13 | reset |
| `autovacuum_vacuum_cost_limit` | to be read (default -1 → 200) | **800** | NVMe can take faster vacuum; the default throttle is from the spinning-disk era | more I/O while vacuum runs | reload | disk latency in the server report during a vacuum | previous value, reload |

The per-table storage settings are a migration (they run `alter table`); they would be prepared as one only after block 13 shows which
tables really accumulate dead rows.

### 3.6 Time limits and logging

| Setting | Current | Proposed | Why | Risk | Restart | Check | Undo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `statement_timeout` (per role) | to be read from block 3. Supabase's image sets 8 s for `authenticated` and 3 s for `anon`; **confirm these exist on the self-hosted roles** | `authenticated` **8 s**, `anon` **3 s**, `service_role` **60 s** (the sync and the dispatchers), no global limit | one runaway list query must not hold a connection for minutes. The API already gives up after 20 s (`server/db/supabase.ts`), but the database keeps working unless it has its own limit | a legitimate long report is cancelled: the calls list over a full year is the closest case today (3 to 4.4 s on the benchmark) | no (`alter role ... set`; new connections) | block 3; errors named "statement timeout" in the Worker log | `alter role ... reset statement_timeout` |
| `lock_timeout` | to be read | **5 s** for `authenticated` | a request waiting on a lock fails quickly with a clear error instead of queueing behind a migration | a write that would have succeeded after a longer wait fails and must be retried | no | | reset |
| `idle_in_transaction_session_timeout` | to be read (default 0 = never) | **60 s** | an abandoned open transaction blocks vacuum and holds locks; PostgREST never leaves one, so anything idle in a transaction is a tool or a stuck job | a person working in psql with an open transaction is disconnected after a minute | reload | block 5 stays empty | 0, reload |
| `log_min_duration_statement` | to be read | **1000 ms** | every statement over a second is in the log with its text | log volume if many are slow; start at 1000, lower to 500 when the log is quiet | reload | container log | -1, reload |
| `log_lock_waits`, `log_checkpoints`, `log_autovacuum_min_duration` | to be read | **on**, **on**, **1000 ms** | the three logs that explain a stall after the fact | a few lines per event | reload | | previous values |
| `track_io_timing` | to be read | **on** | fills the read / write time columns of `pg_stat_statements` and block 7; cheap on a modern kernel | negligible | reload | block 7 | off |

Docker log rotation must be on (`max-size`, `max-file`) before raising any logging, or the disk fills (the server report shows it).

## 4. Database connections

**How the application connects (code).** The Worker never opens a PostgreSQL connection. Every database call is an HTTPS request to
Kong → PostgREST, which keeps its own pool of connections to PostgreSQL. So the things to size are PostgREST's pool and the other
services' pools, not the Worker. **Cloudflare Hyperdrive would not help**: it pools direct Postgres connections from a Worker, and this
application makes none. It would only become relevant if the data layer were rewritten to speak SQL from the Worker, which is not
proposed.

Typical default pools of the Supabase stack (to be confirmed from the compose file):

| Client | Typical default | Proposed budget |
| --- | ---: | ---: |
| PostgREST (`PGRST_DB_POOL`) | 10 | **20 to 25**: this is every interactive request of every user. On 4 cores, more than about 20 queries at once only queue inside the CPU instead of inside PostgREST, where queueing is cheap. Set `PGRST_DB_POOL_ACQUISITION_TIMEOUT` to 10 s so a saturated pool answers "busy" quickly |
| Auth (GoTrue) | 10 | 10 |
| Realtime | 5 to 10, plus one replication slot | 10 |
| Storage | 10 to 20 | 5 if Storage is only the fallback driver |
| Supavisor (pooler) | its own server-side pool | only what administrative tools and the nightly `pg_dump` need: 5 |
| postgres-meta / Studio | up to 10 | 5 |
| pg_cron, pg_net, autovacuum, superuser reserve | | 10 |
| **Total** | | **about 65 to 70 of `max_connections` = 100** |

What to check in the diagnostics (block 4): the peak number of `authenticator` connections that are **active** at once. If it sits at
PostgREST's pool size during working hours, requests are queueing there and the pool (not `max_connections`) is the limit. If it is
far below, connections are not the bottleneck and nothing should be raised.

Scheduled work shares the same pool as people. To keep it from crowding them out:

- The Crocodial sync now reads at most two accounts at once (`CONNECTION_CONCURRENCY` in `server/crocodial/sync.ts`); each account uses
  one database call at a time, so the sync holds at most two connections.
- The dispatchers run their steps one after another (`server/app.ts:318-385`): one connection.
- The nightly `pg_dump` uses one connection for its whole run; schedule it away from the 03:30 and 05:00 UTC dispatches.

## 5. Network path

What every database call from the Worker passes through: DNS → TLS to `supabase.amuwacorporation.com` → reverse proxy → Kong → PostgREST
→ PostgreSQL, and back. Per call that is one HTTPS request; the Worker's runtime reuses connections to the same host, so the TLS
handshake is not paid on every call (to be confirmed with the `health/database` timings in `PERFORMANCE_BASELINE.md` §5).

To verify, not assume:

| Question | How to answer it |
| --- | --- |
| Where is the server? | the Contabo panel. Every round trip pays the distance between the Cloudflare location the Worker runs in and this data centre |
| Where does the Worker run? | by default, in the Cloudflare location nearest the **user** (India). If the server is in Europe, each of the 25 to 30 round trips of a sign-in crosses continents. **Smart Placement** (a free Worker setting, `"placement": { "mode": "smart" }` in `wrangler.jsonc`) moves the Worker next to the origin it talks to most, so a request crosses the distance once instead of once per database call. This is the single setting most likely to matter if the server is not in India; it should be tried on the staging Worker first and judged by the access log's timings |
| Is the origin reachable without Cloudflare? | if `supabase.amuwacorporation.com` is proxied (orange cloud), the firewall should accept ports 80 / 443 **only from Cloudflare's address ranges**, or anyone who learns the server's address bypasses the WAF and rate limits. Websockets (Realtime) and long uploads work through the proxy; authenticated API responses must never be cached (they are sent `no-store` by the API; add a cache rule that bypasses cache for the whole host to be safe) |
| How long does each hop take? | on the server: `curl -w` timings against `http://127.0.0.1:8000/rest/v1/` (Kong) with the anon key give the gateway + PostgREST + database share; the Worker's `health/database` gives the total; the difference is the network |

Moving the database server to another region is **not** proposed: it needs a cost analysis, a migration plan and approval. Smart
Placement is the reversible thing to try first.

## 6. Backups and recovery

Self-hosting means nobody else has a copy.

**What exists (code):** `.github/workflows/db-backup.yml` runs `pg_dump` nightly at 01:47 IST and uploads an encrypted file to a
private R2 bucket. **Not verified:** that its `SUPABASE_DB_URL` secret points at the self-hosted database, that the last runs succeeded,
and that a restore was ever done. A Contabo snapshot is a convenience for undoing a bad server change; it is on the same provider, is
not transaction-consistent for a running database unless taken with the database stopped, and five of them are not a retention policy.

**Proposed targets** (to be agreed): lose at most **24 hours** of data now (RPO), **15 minutes** once WAL archiving is on; be working
again within **4 hours** (RTO) on a fresh server.

| Layer | What | Where | Keep |
| --- | --- | --- | --- |
| 1. Nightly logical dump (exists) | the whole database including the `auth` and `storage` schemas, roles and functions (`pg_dump -Fc`), encrypted | R2 bucket used only for backups, with its own key | 30 daily, 12 monthly |
| 2. Continuous (to add) | pgBackRest or WAL-G: a weekly full, daily differential and the write-ahead log every few minutes | the same R2 bucket | 14 days of point-in-time recovery |
| 3. Files | the R2 document bucket: turn on object versioning or a scheduled copy to a second bucket | R2 | 30 days of versions |
| 4. Configuration | `docker-compose.yml`, the proxy configuration, `kong.yml`, the list of image versions | a private repository | every change |
| 5. Secrets needed to restore | `.env` of the stack (JWT secret, keys, database password), the backup passphrase, the R2 backup key | a password manager, two people | current + previous |

The JWT secret matters: a restore onto a server with a different secret signs everyone out and breaks the anon and service keys the
Worker holds.

**Restore drill (in isolation, never over production).** On a scratch server or a local Docker stack:

1. Start an empty Supabase stack of the **same image versions**.
2. `pg_restore --no-owner` the latest dump into it (roles first), as `docs/SELF_HOSTING_SUPABASE.md` §6 describes for the migration.
3. Check: row counts of `auth.users`, `profiles`, `customers`, `customer_payments`, `generated_invoices`, `attendance_records`; the three triggers
   on `auth.users`; `select count(*) from pg_policies` (143 today); the Realtime publication's tables (38).
4. Point a local build of the CRM at it; sign in as one user of each role; open a customer, an invoice PDF and a document link.
5. Write down how long it took: that is the measured RTO.

Do it once now and then monthly. A backup that was never restored is not known to work.

**Alert and automated drill (added in batch 4).** `.github/workflows/db-backup-verify.yml` checks every morning that the newest object in
the backup bucket is younger than 26 hours, and every Sunday downloads it, decrypts it and restores it into a throw-away PostgreSQL that
exists only for that run, where `scripts/ops/restore-drill.sh` checks what came back (tables, functions and policies against the backup's
own list, row-level security, sign-in accounts, a Super Admin, the triggers on `auth.users`, how old the newest row is). Set the
repository variable `SUPABASE_POSTGRES_IMAGE` to the server's database image so the drill restores into the same PostgreSQL. The script
can also be run by hand against any scratch server. It does not replace opening the CRM against a restored copy (steps 4 and 5 above)
once in a while, and it does nothing while GitHub Actions is refusing jobs (OPS-04 in the audit).

## 7. Single points of failure

Production depends on one server. **This setup is not highly available and should not be described as such.** What fails and what
happens:

| Failure | Effect | Recovery today | Cheap improvement |
| --- | --- | --- | --- |
| A container crashes | that service is down | Docker restart policy, if set (the server report shows it) | `restart: unless-stopped` and health checks on every service |
| PostgreSQL crash or OOM kill | everything down for the recovery time | automatic restart and WAL replay | memory limits on the other containers; the budget of §2 |
| Server reboot | everything down until Docker starts | automatic if Docker and the stack start on boot | verify once with a planned reboot (approval) |
| Disk full | writes fail, then PostgreSQL stops | manual | log rotation, the disk alert of §8, WAL size limits |
| Disk or server lost | total outage | restore to a new server from R2: hours | the restore drill; keep the compose and proxy configuration in a repository |
| Provider or network outage | total outage | wait or restore elsewhere | the same drill, on a server at another provider |
| DNS or certificate expiry | API unreachable | manual | certificate expiry alert; auto-renewal checked |
| A bad migration | wrong data or errors | manual fix; restore to a point in time is not possible today | layer 2 of §6 |
| Crocodial unavailable | sync pauses; the CRM keeps showing synced data with its last-sync time | automatic on the next run | none needed |

A standby server with streaming replication would remove the largest item, at roughly the price of a second server and the work to
operate failover. It is a business decision about how many hours of outage per year are acceptable, not something the measurements
justify yet.

## 8. Monitoring

Keep the monitoring off the server where possible: a monitor that lives on the machine cannot report that the machine is gone.

| What | Tool | Where it runs | Alert when |
| --- | --- | --- | --- |
| The CRM answers | an uptime check on `https://crm.amuwacorporation.com/api/v1/health/database` every minute (the route already exists and caches for 10 s) | outside (UptimeRobot, Better Stack or Cloudflare Health Checks) | 2 failures in a row |
| The Supabase endpoint answers | an uptime check on `https://supabase.amuwacorporation.com/auth/v1/health` | outside | 2 failures in a row |
| TLS certificate | the same uptime service | outside | under 14 days left |
| CPU, steal, memory, swap, disk, disk latency, container restarts | **Netdata** (one agent, about 100 to 150 MB) or the lighter `node_exporter` + `cAdvisor` scraped by a Prometheus that lives elsewhere | agent on the server, storage and alerting elsewhere | disk over 80%; memory available under 10% for 10 minutes; any swap-in rate; steal over 10% for 10 minutes; a container restarting |
| PostgreSQL | `postgres_exporter` (about 30 MB) or Netdata's Postgres collector | agent on the server | connections over 80% of the limit; a transaction open over 5 minutes; a lock wait over 30 s; replication slot lag over 1 GB; dead rows over 20% on a large table |
| Backups | a scheduled check of the newest object in the backup bucket | GitHub Action | older than 26 hours |
| API errors and slow routes | the Worker's JSON access log (Cloudflare Workers Logs, already on) and Sentry in the browser | Cloudflare | error rate over 2% for 5 minutes; P95 over 2 s for 10 minutes |
| Crocodial sync | the health and last-sync fields the CRM already keeps (`croc_connection_health`) | the CRM (Super Admin → Crocodial Integration) | a connection not synced for 3 hours |

A full Prometheus + Grafana stack **on** this server is not recommended: together they take 0.5 to 1 GB of the memory §2 is trying to
protect. Netdata alone, or exporters scraped from outside, give the same alerts for a fraction.

Structured logs and request ids already exist: every API request has an id that is forwarded to PostgREST (`X-Request-Id`), written to
the access log and to audit rows. Missing: an error reporter on the Worker (API-08 in the audit).

## 9. Server and proxy security checklist

To be ticked from the server report; each change needs approval and a way back in (a second SSH session kept open, Contabo's console).

- [ ] Only 22, 80 and 443 face the internet. PostgreSQL (5432), the pooler (6543), Kong (8000 / 8443), Studio and the analytics port are
      bound to `127.0.0.1` in the compose file. Docker publishes ports past `ufw`, so the compose binding and Contabo's network
      firewall are what count. Confirm from another machine with a port scan of the server's address.
- [ ] 80 / 443 accept only Cloudflare's address ranges, if the host is proxied (§5).
- [ ] Studio is not reachable publicly: the proxy passes only `/auth/v1`, `/rest/v1`, `/realtime/v1`, `/storage/v1` (and
      `/functions/v1` if used). Reach Studio through an SSH tunnel or Cloudflare Access.
- [ ] SSH: keys only, no root login, fail2ban or equivalent.
- [ ] Unattended security upgrades on; a monthly window for image upgrades, after a backup, rehearsed on a copy first. Pin image
      versions; never track `latest`.
- [ ] Sign-up closed in the Auth container (`DISABLE_SIGNUP=true`, phone and anonymous sign-in off): the anon key is public by design.
- [ ] Docker log rotation on for every container.
- [ ] The default dashboard username and password, and every example secret from the Supabase `.env.example`, were replaced.
- [ ] The service-role key and the JWT secret exist only on the server and in the Worker's secrets.

## 10. Maintenance schedule (proposed)

| When | What |
| --- | --- |
| Daily (a glance) | uptime monitor, backup alert |
| Weekly | disk and memory trend; block 13 (dead rows) and block 5 (long transactions) |
| Monthly | restore drill; blocks 10 to 12 (top statements, sequential scans); unused indexes from `usage_report.sql`; operating system and image upgrades after a backup |
| Quarterly | review retention of the append-only tables; review the settings of §3 against the statistics |
| Never without approval | `VACUUM FULL`, `REINDEX` without `CONCURRENTLY`, dropping an index that statistics have not shown unused for 30 days, restarting containers in working hours |

Non-blocking forms to prefer: `create index concurrently` (run on its own, outside the SQL editor's transaction), `reindex index
concurrently`, plain `vacuum (analyze)`, `alter table ... add constraint ... not valid` followed by `validate constraint`.

## 11. When to buy a bigger server

Not now, and not on the evidence available: the hosted project's whole workload was about 4% of one core (`docs/OUTAGES.md`), and that
project froze from running out of **memory** on a 1 GB instance, which this server has eight times over. Upgrade only if, **after** the
code and configuration work, the monitoring shows one of:

| Signal | Sustained for | What to upgrade |
| --- | --- | --- |
| Memory available under 10%, or any steady swap-in, with unused services already off | days | RAM |
| CPU over 70% in working hours, or steal over 10% | days | vCPUs, or a different host if it is steal |
| Disk latency over 10 ms with `iowait` over 10% | days | a plan with faster or dedicated storage |
| Disk over 70% after log rotation and retention | | storage |

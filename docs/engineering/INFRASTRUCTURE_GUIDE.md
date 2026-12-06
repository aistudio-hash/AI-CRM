# Infrastructure guide: production safety, environments, troubleshooting

What an agent may and may not do to running systems, and how to diagnose problems without making them worse. The server plan
(memory budget, PostgreSQL settings, connections, backups, monitoring) is `docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md`.

## 1. What runs where

| | Where | Changed by |
| --- | --- | --- |
| Screens, API, cron | Cloudflare Worker `ai-crm` (live) and `ai-crm-staging` (testing) | a merge to `main` / `staging` builds and deploys automatically |
| Database, Auth, Realtime, the API gateway | the self-hosted Supabase stack on the Contabo server | a person with server access |
| Schema and functions | PostgreSQL | **by hand**: a migration pasted into the SQL editor by the owner |
| Files | Cloudflare R2 | the application |
| Settings and secrets | Cloudflare (Worker variables and secrets) | the owner, in the dashboard |
| Backups | GitHub Actions → R2 | scheduled |

A merged pull request therefore changes the code within minutes and the database not at all until somebody runs its migration.

## 2. Never without the owner's explicit approval

An agent prepares, proves on a scratch database, and documents. It does **not** do any of these, and a go-ahead given for one does
not carry over to the next:

- run a migration, or any writing SQL, on the production or testing database;
- delete data, drop a column, or run `VACUUM FULL` / a blocking `REINDEX`;
- change PostgreSQL, Docker, proxy, firewall or SSH configuration on the server;
- restart or re-create a container;
- change Supabase Auth settings (sign-up, hooks, password rules, JWT lifetime);
- rotate or change a secret, key, token or password;
- deploy to production, or change a production Worker setting;
- upgrade the server or the Supabase images;
- run a load test against anything but a local stack or the confirmed-isolated testing environment;
- send a real e-mail, WhatsApp message or push to a customer or employee.

For anything on this list, the proposal states: the evidence, the expected benefit, the risk, the downtime, the backup needed first,
how to check it worked, and how to undo it. `docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md` §3 is the model.

## 3. Before testing against a deployed system

1. Which database does it use? The testing Worker is documented to have its own database, Auth and secrets
   (`docs/TESTING_ENVIRONMENT.md`); this was **not verified** against the live settings. Confirm before creating records or loading it.
2. Are its outbound messages in test mode (`AUTOMATION_MODE`, the staging catch-all)? `GET /api/v1/health` shows the environment.
3. Is the testing database on the same server as production? Then a load test loads production too: run it out of hours and watch
   production's `GET /api/v1/health/database`.

When in doubt, use a local stack ([TESTING_GUIDE.md](TESTING_GUIDE.md) §2). Most questions can be answered there.

## 4. The server in brief

4 vCPU, 8 GB RAM, 150 GB NVMe, shared by PostgreSQL and every other Supabase container (owner's statement). What is **not known**
from the repository: the containers and their versions, the gateway in use, the PostgreSQL settings, the connection pool sizes, the
firewall, the data centre. Do not write any of them down as fact. To learn them, the owner runs (both read-only, neither prints a secret):

```bash
bash scripts/ops/contabo-readonly-diagnostics.sh > server-report.txt 2>&1     # on the server
# and, block by block in Studio's SQL editor:  supabase/maintenance/performance_diagnostics.sql
```

Sizing rules that follow from the machine:

- Advice written for a dedicated database server with 32 GB or more does not apply. `shared_buffers` here is about 1.5 GB, not "25% of RAM".
- Connections are scarce: do not propose raising `max_connections`; size PostgREST's pool to the cores.
- At most one heavy job at a time (a sync, a backup, a restore drill, a load test).
- No upgrade is recommended on the evidence so far; `SELF_HOSTED_SUPABASE_OPERATIONS.md` §11 lists the signals that would justify one.

The proposed settings exist as statements, all commented out, in `supabase/maintenance/proposed_postgres_settings.sql`, and a
container example in `docs/architecture/examples/docker-compose.override.example.yml` (written without seeing the server's compose file).

## 5. Sign-in and Auth on a self-hosted stack

- Auth e-mails (password links, confirmations) are sent by the CRM through a hook
  (`GOTRUE_HOOK_SEND_EMAIL_*` in the Auth container → `/api/v1/internal/auth/email-hook`). If links stop arriving, check the hook's
  secret matches `SUPABASE_AUTH_HOOK_SECRET` on the Worker before anything else.
- Public sign-up must be closed in the Auth container (`DISABLE_SIGNUP=true`): the anon key is public by design.
- The JWT secret signs every session and the anon and service keys the Worker holds. Changing it signs everyone out and breaks the
  Worker until its keys are replaced; a restore onto a server with a different secret does the same. Never rotate it casually.
- The API refuses a suspended account on the next request (`api_session` reads the status every time); the Auth user is also banned.

## 6. Troubleshooting

Start from the symptom; find the layer before changing anything.

| Symptom | Look at | Likely cause |
| --- | --- | --- |
| Many screens: "The CRM is busy right now. Please try again" | `GET /api/v1/health/database`; the Worker log for 503s; on the database, block 4 and 5 of `performance_diagnostics.sql` | one slow request type holding PostgREST's connections ([ENGINEERING_LEARNINGS.md](ENGINEERING_LEARNINGS.md) L-01); or the server short of memory |
| One screen: "canceling statement due to statement timeout" | which function the screen calls; time it on scale data | per-row work in that function ([DATABASE_GUIDE.md](DATABASE_GUIDE.md) §5) |
| A function or column "does not exist" / "Could not find the function ... in the schema cache" | `supabase/maintenance/verify_production_migrations.sql` | the migration was not run on that database |
| Everybody signed out at once; token refresh fails | the Auth container; the server's memory and swap | the server stalled (`docs/OUTAGES.md`), or the JWT secret changed |
| A user "cannot see" a record that exists | their role, status, department, team, side, direct Team Lead ([BUSINESS_RULES.md](BUSINESS_RULES.md) §2 and §3) | scope, almost never a bug in the screen |
| Works on the testing site, not on live (or the reverse) | which migrations ran where; Worker variables | a migration or a setting missing on one side |
| Inbound leads stopped | the Worker log for 503 from `/api/webhook` | `WEBHOOK_SECRET` not set, or a sender not sending it |
| E-mail or WhatsApp not going out | `SCHEDULED_ENABLED`, `AUTOMATION_MODE`; `automation_jobs` | scheduled work off, or the mode is not `live` |
| Crocodial data is old | Super Admin → Crocodial Integration → connection health; block 17 of the diagnostics | a refused token; the sync switched off; a lease held after a crash (released after 10 minutes) |
| Push reminders not arriving | Attendance → Notification Health; `notification_deliveries` | the device's subscription expired; VAPID keys |
| "Something went wrong" flash after a release | `src/lib/chunkReload.ts`, `docs/ERROR_MONITORING.md` | a tab holding the previous build; it reloads itself once |
| All CI checks "failed" within seconds, no logs | the check run's annotations | the GitHub account's billing or spending limit, not the code |
| A page of a dashboard shows "Loading" forever | the browser console, the network tab | a chunk failed to download; reload |

Read-only tools: `GET /api/v1/health`, `GET /api/v1/health/database`; `supabase/maintenance/usage_report.sql`,
`performance_diagnostics.sql`, `verify_production_migrations.sql`; the Worker's JSON access log (one line per request, with the
request id that also appears in audit rows). In the browser: `localStorage.setItem('crm.apiDebug', '1')` then `crmApiReport()`.

## 7. Backups and recovery

- Nightly logical dump (public, private and auth schemas), encrypted, to R2: `.github/workflows/db-backup.yml`.
- Checked by `.github/workflows/db-backup-verify.yml`: every day "is there one from the last 26 hours", every Sunday a restore into a
  throw-away database with `scripts/ops/restore-drill.sh`.
- Contabo snapshots are not a database backup.
- **Not verified**: that the backup's secrets point at the self-hosted database, that recent runs succeeded, and that a full restore
  with the application opened against it was ever done. In December 2026 GitHub Actions was refusing every job, the backup included.
- Recovery never restores over the live database: restore to a new one, check it, then switch.
- Rollback of code: Cloudflare → the Worker → Deployments → roll back. Rollback of a migration: the note at the top of the file;
  none of the migrations of this initiative changes data.

Targets, proposals and the restore steps: `SELF_HOSTED_SUPABASE_OPERATIONS.md` §6. Single points of failure: §7. Production depends on
one server; do not describe it as highly available.

## 8. Cloudflare

- `wrangler.jsonc` holds only what is the same for every deployment; everything else is a dashboard variable or secret, kept across
  deploys (`keep_vars`). A new setting is documented in `.env.example` (a test enforces it).
- Smart Placement is on for the **testing** Worker only, to be judged from access-log timings
  (`docs/architecture/IMPLEMENTATION_PROGRESS.md`, batch 3). Production gets it only after that comparison and approval.
- Hyperdrive, KV, Durable Objects and Queues are not used and not needed by anything measured
  ([ADR-0003](../architecture/decisions/0003-no-new-infrastructure.md)).
- Authenticated API responses are never cached at the edge; hashed static files are.

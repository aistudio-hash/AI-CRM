# Running the CRM on a Contabo VPS (Phase 1: the website, the API, the scheduled jobs and the files)

The CRM can run as one Docker setup on a Contabo VPS instead of a Cloudflare Worker. **The database, the logins and the realtime stay on
Supabase** (moving them is a separate, later phase and is not part of this document).

```
visitors ──HTTPS──> Caddy (ports 80/443, certificates) ──> app (Node.js: website + API + schedules) ──> Supabase (database, login, realtime)
                          └─(optional)──> MinIO (the files, instead of Cloudflare R2)
```

Everything is in `deploy/contabo/`: `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `.env.example`, and the server itself
(`server.ts`, `main.ts`, `files.ts`, `scheduler.ts`). The server **reuses `worker/index.ts`'s request handler**, so the API, the security headers,
the staging guard and the single-page-app fallback are the same code the Cloudflare Worker and the tests run.

## What is the same, what is different

| | Cloudflare Worker | Contabo |
| --- | --- | --- |
| Website files (`dist/`) | Cloudflare static assets + `public/_headers` | `deploy/contabo/files.ts`, same headers and caching |
| API (`/api/v1`, `/api/proxy`, `/api/webhook`) | `worker/index.ts` | the same `handleRequest` |
| Scheduled jobs | 3 crons in `wrangler.jsonc` | `deploy/contabo/scheduler.ts`: 03:30 and 05:00 UTC automations, reminders every 5 minutes (still off until `SCHEDULED_ENABLED=true`) |
| Caller's address | `cf-connecting-ip` set by Cloudflare | `X-Forwarded-For` set by Caddy (`TRUST_PROXY_HEADERS=true`) |
| Caller's country / city (sign-in place) | from Cloudflare | **not available**: shown as "unavailable" (or set `GEOIP_PROVIDER` + `GEOIP_API_KEY`) |
| Flood limit | Cloudflare `FLOOD_LIMITER` | the in-memory limiter of `server/security/abuse.ts` (one server) |
| E-mail over SMTP | Cloudflare TCP sockets | plain Node `nodemailer` |
| HTTPS, DDoS protection, CDN | Cloudflare | Caddy gets the certificates; **no DDoS protection or CDN** unless you keep Cloudflare in front (see step 3) |
| Scaling, restarts, patching | Cloudflare | **you**: one server, one copy of the app |

**Run exactly one copy of `app`.** Every copy runs every schedule, so a second one would send each reminder twice.

## What you need

* A Contabo VPS: Ubuntu 22.04 / 24.04, **at least 4 vCPU and 8 GB RAM**, a location close to your users (Singapore for India), root or sudo access.
* The domain for the CRM, and where its DNS is managed.
* Every setting of the live Worker (Cloudflare → the Worker → Settings → Variables and Secrets). **Cloudflare never shows a secret's value again.**
  Take them from where you saved them (Supabase dashboard, your password manager, the e-mail / WhatsApp providers). A secret you cannot find
  has to be made again (a new `CRON_SECRET` is easy; a new `SUPABASE_AUTH_HOOK_SECRET` must also be set in the Supabase Send Email hook).
* The GitHub repository (the Contabo server only needs to read it: a deploy key or a token with read access).

## Step by step

### 1. Prepare the server (once)

```bash
adduser deploy && usermod -aG sudo deploy        # then log in as deploy with your SSH key
sudo nano /etc/ssh/sshd_config                   # PermitRootLogin no, PasswordAuthentication no, then: sudo systemctl restart ssh
sudo apt update && sudo apt -y upgrade
sudo apt -y install ufw fail2ban unattended-upgrades git
sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw --force enable
curl -fsSL https://get.docker.com | sudo sh && sudo usermod -aG docker deploy   # log out and in again
```

Port 3000 is deliberately **not** opened: only Caddy, inside Docker, may reach the CRM (it is what lets the CRM believe the address Caddy
forwards). Never publish it.

### 2. Get the code and the settings

```bash
git clone https://github.com/<owner>/AI-CRM.git ~/crm && cd ~/crm/deploy/contabo
cp .env.example .env && nano .env
```

Fill in `.env` (see the comments in it): `CRM_DOMAIN`, `ACME_EMAIL`, the two `VITE_SUPABASE_*` build values, and **every** server setting the Worker has.
Keep `SCHEDULED_ENABLED=false` for now. `chmod 600 .env`.

### 3. Point a test address at the server first

Add a DNS record for a **test** name (for example `crm2.yourdomain.com`) → the server's IP, **DNS only** (grey cloud if the DNS is on Cloudflare; the
orange cloud would hide the visitors' real address and block Caddy's certificate request). Put that name in `CRM_DOMAIN` and `APP_URL`, then:

```bash
docker compose up -d --build        # the first build takes several minutes
docker compose ps                   # app should become "healthy"
docker compose logs -f app caddy    # Ctrl+C to leave
```

Open `https://crm2.yourdomain.com`. Check, with a real login: the sign-in, a page of each role you use, a file **upload and download**, and
that a change made here shows on the live site (they share one database, so test with harmless data).

### 4. Files (optional; skip to keep Cloudflare R2 for now)

Keeping R2 needs nothing: put the Worker's `R2_*` values in `.env`. To move the files to this server:

1. In `.env`: `FILES_DOMAIN=files.yourdomain.com` (DNS record → this server, DNS only), `MINIO_ROOT_USER`, a long random `MINIO_ROOT_PASSWORD`,
   `R2_BUCKET=crm-files`, `R2_ENDPOINT=https://files.yourdomain.com`, `R2_ACCESS_KEY_ID` = the `MINIO_ROOT_USER`, `R2_SECRET_ACCESS_KEY` = the `MINIO_ROOT_PASSWORD`.
2. In `Caddyfile`, remove the `# ` of the three `{$FILES_DOMAIN}` lines.
3. `docker compose --profile files up -d` (creates the private bucket once).
4. Copy the existing files (run from any computer with [rclone](https://rclone.org), after `rclone config` for the two remotes):

   ```bash
   rclone sync r2:<R2 bucket> minio:crm-files --progress
   ```

   The CRM has **one** set of `R2_*` settings, and it reads every stored file from whatever they point at. So copy **all** the files first, run the
   same `rclone sync` once more right before the switch (to catch files uploaded meanwhile), and only then change `R2_*` to the MinIO values. Until
   then keep the Worker's R2 values in `.env`. After the switch, upload one new file and open one old and one new file of each kind.

The browser uploads and downloads straight from `FILES_DOMAIN` with short-lived signed links, so that address must be reachable by everybody who uses the CRM.

### 5. Cut over (a quiet hour; plan about 30 minutes)

1. Tell the team. Make sure step 3 passed.
2. Set `CRM_DOMAIN` and `APP_URL` in `.env` to the **real** CRM address, `docker compose up -d --build` (the certificate is requested when the
   DNS points here, so do the next point first, or accept a short wait).
3. Lower the DNS TTL a day before; at the cut-over change the CRM's DNS record to this server's IP (DNS only).
4. **Turn the schedules over together** (so nothing runs twice or not at all): on Cloudflare set the Worker variable `SCHEDULED_ENABLED` to `false`,
   then here set `SCHEDULED_ENABLED=true` in `.env` and `docker compose up -d`. Watch `docker compose logs app` at the next 5-minute mark for `[cron] attendance reminders`.
5. Check sign-in, a file upload, and the Supabase **Send Email hook** URL (Authentication → Hooks) and any **webhook** address (WhatsApp / Wabastore / Bolify /
   Razorpay / Google redirect URI) that named the old address: they keep working only if the CRM's address did not change.
6. Keep the Cloudflare Worker deployed (not deleted) for a week.

**Roll back:** point the DNS back at Cloudflare, set `SCHEDULED_ENABLED=true` on the Worker and `false` here. Nothing else was changed.

### 6. Updating the CRM later

```bash
cd ~/crm && git pull && cd deploy/contabo && docker compose up -d --build     # a few seconds of downtime while the app restarts
```

To go back to an earlier version: `git checkout <earlier commit>` and run the same `docker compose up -d --build`.
Database migrations are still run by pasting them into the Supabase SQL editor, as before.

### 7. Backups (yours to keep running)

* The database is on Supabase: nothing changes (`.github/workflows/db-backup.yml` keeps working).
* A Contabo VPS **does not back itself up**. If the files are on MinIO, copy them to a second place every night (another bucket or provider), for example
  `rclone sync minio:crm-files b2:crm-files-backup`, and test a restore once. Keep `.env` in a password manager.
* Keep `docker compose logs` small: the compose file already rotates them (5 × 20 MB).

## Checks that ran, and what could not be checked here

Ran (`npm run typecheck`, `npm run build`, `supabase/tests/contabo_server.test.ts`, which `npm run test:unit` runs):
the three schedules and that a job runs once per minute and survives a failure; the static-file rules (no path can leave `dist/`, the headers of
`public/_headers`, a folder redirects to its trailing slash, 304, HEAD); the request flow (files first, then the API, then the app's own
screens, a missing `/assets` file stays a 404); the real bundled server answering `/`, a built asset, `/sw.js`, `/documentation`, `/api/v1/health`
and a 404 on a built copy of the frontend; `docker compose config` accepts the setup, publishes only Caddy's ports 80 / 443, and refuses to start
without `VITE_SUPABASE_URL`.

**Not checked** (no Docker daemon, no Contabo server and no live Supabase were available to the author): the Docker image build, Caddy getting a
certificate, a real sign-in, the scheduled jobs against the live database, and the MinIO storage. The MinIO image tags in `docker-compose.yml`
are a best guess and may need updating (`MINIO_IMAGE`, `MC_IMAGE` in `.env`); upload signing uses the region name `auto` (`server/storage/sigv4.ts`),
so after enabling MinIO **upload and open a file first** before moving real data. Do step 3 (the test address) before touching the live address.

# Self-hosted GitHub Actions runner for `ci.yml`

*Status: **`ci.yml` is ready for it (6 Dec 2026); the runner is not installed**. The architecture, the reasons and the approvals it needs are in
[`docs/architecture/CI_AND_TESTING_ARCHITECTURE.md`](../architecture/CI_AND_TESTING_ARCHITECTURE.md). Installing a runner is
infrastructure work: the owner approves it (`AGENTS.md` §0.3, §9).*

What this machine is for: running the four CI jobs of `ci.yml` (typecheck and build, the database suite, the API and Worker suites, the
unit and browser tests) for the private repository `aistudio-hash/AI-CRM`. Nothing else.

## 1. Rules that come before any command

1. **Never on the production server** (the Contabo machine that runs Supabase), and never on a machine that holds production access.
2. **No credential on it:** no Supabase keys or database URLs, no Cloudflare or R2 tokens, no SSH keys to any server, no `.env` with real
   values, no logged-in browser. CI does not need any: `ci.yml` reads no secret.
3. **It runs code from any branch** that is pushed to the repository, by a person or a coding agent. Treat it as a machine that runs
   untrusted code: dedicated to CI, unprivileged user, outbound-only network.
4. **Registered to this one repository**, with the label `ai-crm-ci`.
5. Only `ci.yml` uses it. The backup and research workflows stay on GitHub's runners because they carry secrets.

Version numbers, download addresses and checksums of the runner change: always copy them from GitHub's own page (§4.1), not from here.

## 2. Machine

| | Minimum | Comfortable (two jobs at once) |
| --- | --- | --- |
| CPU | 4 vCPU (x86-64) | 4 to 8 vCPU |
| Memory | 6 GB | 8 GB or more |
| Disk | 30 GB SSD | 60 GB SSD (Docker images, npm cache, Chromium, the work folder) |
| OS | Ubuntu 24.04 LTS (server or WSL2) | |
| Network | outbound HTTPS to github.com and its download hosts, the npm registry, Docker Hub; **no inbound port** besides SSH for its administrator | |

## 3. Option B: a separate Linux server or VM (recommended)

As the administrator (a sudo user that is **not** the runner):

```bash
sudo apt-get update && sudo apt-get -y full-upgrade
sudo apt-get install -y unattended-upgrades ufw git curl jq xz-utils ca-certificates postgresql-client
sudo dpkg-reconfigure -plow unattended-upgrades          # automatic security updates
```

Firewall: nothing comes in except SSH from the administrator's address; everything the runner does is outbound.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from <administrator's IP address> to any port 22 proto tcp
sudo ufw enable
```

SSH: key-only (`PasswordAuthentication no`, `PermitRootLogin no` in `/etc/ssh/sshd_config`, then `sudo systemctl reload ssh`).

Docker Engine, from Docker's own repository (follow docs.docker.com → "Install Docker Engine on Ubuntu"; it is needed for the
`postgres:16` service container each database job starts).

The runner's user, without sudo, allowed to use Docker:

```bash
sudo adduser --disabled-password --gecos "" runner
sudo usermod -aG docker runner        # membership of the docker group is root-equivalent on this machine: one more reason it is dedicated
```

Chromium's system libraries for the browser tests (once; the browser itself is downloaded by the job, and the runner has no sudo to
install them itself). This needs Node.js 22 for the administrator (from nodejs.org or its package repository; the jobs bring their own
Node through `actions/setup-node`):

```bash
sudo npx --yes playwright@1.63.0 install-deps chromium
```

Continue with §5.

## 4. Option C: the Windows computer, with WSL2

Acceptable as a start. Weaker than option B: the same hardware holds personal data, and the runner only works while the computer is on
and awake (a queued job waits; GitHub cancels it after 24 hours).

### 4.1 A dedicated Ubuntu distribution

In PowerShell as administrator (Windows 10 22H2 or Windows 11):

```powershell
wsl --install -d Ubuntu-24.04
```

Create a user when asked (this is the administrator inside WSL). Use this distribution **only** for CI.

### 4.2 Lock it down (inside WSL, as that user)

`/etc/wsl.conf`, so branch code cannot read the Windows drives or start Windows programs, and so systemd runs the runner service:

```ini
[boot]
systemd=true

[automount]
enabled=false

[interop]
enabled=false
appendWindowsPath=false
```

Then in PowerShell: `wsl --shutdown`, and open the distribution again. Check: `ls /mnt/c` shows nothing; `cmd.exe` is not found.

Limit what it may take from the computer: `%UserProfile%\.wslconfig` on Windows:

```ini
[wsl2]
memory=8GB
processors=4
```

Keep the computer from sleeping while CI is expected to run (Windows power settings), and keep the distribution running (an open WSL
window, or a scheduled task at log-on that starts `wsl -d Ubuntu-24.04`). How WSL shuts an idle distribution down depends on the
Windows and WSL version: check that the runner shows "Idle" on GitHub an hour after the last window was closed.

### 4.3 Then

The same commands as option B from "sudo apt-get update" onwards, except the firewall (Windows' firewall applies; WSL needs no inbound
port at all) and SSH (not needed). Docker: Docker Engine inside the distribution (as in option B), not Docker Desktop, so the CI
distribution does not share Docker with anything else on the computer.

## 5. Register the runner (both options)

### 5.1 On GitHub (the owner)

Repository → **Settings → Actions → Runners → New self-hosted runner** → Linux, x64. The page shows the download, the checksum check and
a registration token valid for one hour. Before registering, in **Settings → Actions → General**:

- **Fork pull request workflows in private repositories:** leave unchecked.
- **Actions permissions:** allow actions created by GitHub only (`ci.yml` uses `actions/checkout`, `actions/setup-node`, `actions/cache`).
- **Workflow permissions:** read repository contents.

### 5.2 On the machine, as `runner`

```bash
sudo -iu runner
mkdir actions-runner && cd actions-runner
# the download and checksum lines exactly as GitHub's page shows them, then:
./config.sh --url https://github.com/aistudio-hash/AI-CRM --token <the token from the page> \
  --name ai-crm-ci-1 --labels ai-crm-ci --work _work --unattended
exit
```

As the administrator, run it as a service under the `runner` user:

```bash
cd /home/runner/actions-runner
sudo ./svc.sh install runner
sudo ./svc.sh start
sudo ./svc.sh status
```

GitHub's runner page should show `ai-crm-ci-1` with labels `self-hosted`, `Linux`, `X64`, `ai-crm-ci`, status Idle.

A second instance on the same machine (two jobs at once): repeat §5.2 in a folder `actions-runner-2` with `--name ai-crm-ci-2`.
`ci.yml` gives every database job its own container on its own port once M2 of the proposal is in.

### 5.3 Send CI to it

Only once the workflow change M1 is on the branch the pull requests are based on (`staging`): **Settings → Secrets and variables → Actions → Variables → New repository variable**,
`CI_RUNS_ON` = `["self-hosted","linux","x64","ai-crm-ci"]`. Then re-run the checks of an open pull request from its page.

## 6. Check it

- A pull request's four checks run on `ai-crm-ci-1` (the job log's first lines name the runner) and pass as they do locally.
- `docker ps` on the machine is empty between jobs (service containers are removed after each job).
- The database jobs pass `supabase/tests/test_db_guard.sh`: their PostgreSQL is the job's own container on `localhost`. A machine that
  already runs a PostgreSQL of its own does not matter: each job gets a free port.
- Nothing in `/home/runner` contains a secret: `grep -rIl "service_role\|SUPABASE_\|BEGIN OPENSSH" /home/runner 2>/dev/null` finds nothing
  outside the repository's own test fixtures.

## 7. Upkeep

| How often | What |
| --- | --- |
| automatic | the runner updates itself; Ubuntu installs security updates |
| weekly | `docker system prune -af --filter "until=168h"` and `df -h` (a full disk fails jobs); a cron job of the administrator can do both |
| monthly | `sudo apt-get full-upgrade`, reboot; check the runner is Idle afterwards |
| when someone leaves the project or a token leaks | remove the runner on GitHub and register a new one (registration tokens expire after an hour; the runner's own credentials are in `.credentials`, readable by `runner` only) |

## 8. Remove it (rollback)

1. Delete the repository variable `CI_RUNS_ON`: CI goes back to GitHub's runners at once.
2. On the machine: `cd /home/runner/actions-runner && sudo ./svc.sh stop && sudo ./svc.sh uninstall`, then as `runner`:
   `./config.sh remove --token <a removal token from the runner's page on GitHub>`.
3. On GitHub, the runner disappears from Settings → Actions → Runners (or remove it there).
4. Wipe the machine or delete the WSL distribution (`wsl --unregister Ubuntu-24.04`). Nothing on it is needed: no state, no secret.

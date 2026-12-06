#!/usr/bin/env bash
# Read-only health snapshot of the self-hosted Supabase server (Contabo Cloud VPS Plus 4: 4 vCPU, 8 GB RAM, 150 GB NVMe).
# It changes nothing: no restart, no setting, no file outside the report it prints. It never prints environment variables, keys or passwords.
# Run on the server as a user that may use Docker:   bash contabo-readonly-diagnostics.sh > server-report.txt 2>&1
# Then send server-report.txt back (look through it first: it holds host names and container names, no secrets).
# See docs/architecture/SELF_HOSTED_SUPABASE_OPERATIONS.md for how each section is read.
set -u
section() { printf '\n===== %s =====\n' "$1"; }

section "system"
uname -srm; (lsb_release -ds 2>/dev/null || grep PRETTY_NAME /etc/os-release); uptime; nproc
section "last boots"
(last -x reboot shutdown 2>/dev/null | head -8) || true
section "memory (MB)"
free -m
section "swap and memory pressure"
swapon --show 2>/dev/null || true
grep -E 'pswpin|pswpout|oom_kill' /proc/vmstat 2>/dev/null || true
cat /proc/pressure/memory /proc/pressure/cpu /proc/pressure/io 2>/dev/null || true
section "cpu, steal and io wait (5 samples, 2 s apart): columns st = stolen by the host, wa = waiting for disk"
vmstat 2 5
section "disk space"
df -h -x tmpfs -x devtmpfs -x overlay
section "disk latency (needs sysstat; skipped when it is not installed)"
(command -v iostat >/dev/null && iostat -dx 2 3) || echo "iostat not installed (apt install sysstat would add it; not done by this script)"
section "listening ports (what faces the network: 0.0.0.0 or [::] means every address)"
(ss -tlnp 2>/dev/null || netstat -tlnp 2>/dev/null) | awk '{print $1, $4, $5, $NF}' | sort -u
section "firewall"
(command -v ufw >/dev/null && ufw status verbose 2>/dev/null) || echo "ufw not available to this user"
section "ssh settings that matter (values only)"
(sshd -T 2>/dev/null | grep -Ei '^(permitrootlogin|passwordauthentication|pubkeyauthentication|port) ') || echo "sshd -T needs root; skipped"
section "pending security updates"
(apt list --upgradable 2>/dev/null | grep -ci security) || true
section "docker"
docker version --format 'client {{.Client.Version}} / server {{.Server.Version}}' 2>/dev/null
docker system df 2>/dev/null
section "containers: image, state, restarts, health"
docker ps -a --format '{{.Names}}' 2>/dev/null | while read -r n; do
  docker inspect --format '{{.Name}} | {{.Config.Image}} | {{.State.Status}} | restarts={{.RestartCount}} | started={{.State.StartedAt}} | health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} | mem_limit={{.HostConfig.Memory}} | cpus={{.HostConfig.NanoCpus}} | restart_policy={{.HostConfig.RestartPolicy.Name}} | log={{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}}' "$n"
done
section "containers: published ports"
docker ps --format '{{.Names}}: {{.Ports}}' 2>/dev/null
section "containers: cpu and memory right now"
docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}\t{{.BlockIO}}\t{{.PIDs}}' 2>/dev/null
section "container log sizes on disk"
(du -sh /var/lib/docker/containers/*/*-json.log 2>/dev/null | sort -h | tail -8) || echo "needs root; skipped"
section "tls certificate of the public endpoint"
host="${SUPABASE_HOST:-supabase.amuwacorporation.com}"
(echo | timeout 10 openssl s_client -servername "$host" -connect "$host:443" 2>/dev/null | openssl x509 -noout -subject -issuer -dates) || echo "could not read the certificate of $host"
section "end"
date -u

#!/usr/bin/env bash
#
# Bring the whole MES stack up in one Podman pod (one shared network namespace).
#
# Usage, from the docker/ directory:
#
#   ./pod-up.sh          # build what changed, create the pod, start everything
#   ./pod-down.sh        # tear the pod down (state volumes kept)
#
# The pod members share one network namespace, so only the pod publishes ports
# and service names resolve through each container's /etc/hosts entry — which is
# why every container keeps its Compose service name. The script sources the
# same docker/.env Compose reads, starts services in dependency order with real
# waits, runs the one-time Garage key step, and finishes with the verification
# drill. Nothing here replaces the Compose bring-up; it is the equivalent path
# for hosts whose runtime cannot create bridge networks.
set -euo pipefail

cd "$(dirname "$0")"

POD=mes

# Ports published on the pod. A pod member cannot publish its own; in one
# namespace only one process can bind a given port, and the web client owns
# 3000 — hence Grafana's move to 3002 below.
POD_PORTS=(8080:80 5432:5432 3900:3900 3903:3903 1025:1025 8025:8025 127.0.0.1:9090:9090)

# Images are referenced by their fully qualified names: an unqualified
# short-name makes a TTY-less podman try to resolve a registry.
PG_IMAGE=docker.io/library/postgres:18-alpine
GARAGE_IMAGE=docker.io/dxflrs/garage:v2.4.1
MAILPIT_IMAGE=docker.io/axllent/mailpit:latest
EXPORTER_IMAGE=docker.io/prometheuscommunity/postgres-exporter:v0.19.1
CADVISOR_IMAGE=gcr.io/cadvisor/cadvisor:v0.52.0
GRAFANA_IMAGE=docker.io/grafana/grafana:13.2.6
PROMETHEUS_IMAGE=docker.io/prom/prometheus:v3.16.0-busybox
CADDY_IMAGE=docker.io/library/caddy:2
BACKEND_IMAGE=docker.io/library/mes-backend:latest
FRONTEND_IMAGE=docker.io/library/mes-frontend:latest
MCP_IMAGE=docker.io/library/mes-mcp:latest

log() { printf '\n== %s\n' "$*"; }
die() {
	printf 'pod-up: %s\n' "$*" >&2
	exit 1
}

# --- 0. Preconditions ---------------------------------------------------------

command -v podman >/dev/null 2>&1 || die "podman is not on PATH."
[ -f .env ] || die "docker/.env is missing. Copy .env.example to .env and fill in the secrets (see .env.example)."

# Load .env without shell expansion: values here can contain `$` (a bcrypt
# hash is `$2a$10$...`), and a plain `. ./.env` would expand it into a broken
# value — the same trap as the runbook's old `set -a; . ./.env` line.
load_env() { # file
	local line key value
	while IFS= read -r line || [ -n "$line" ]; do
		case "$line" in \#* | '') continue ;; esac
		key=${line%%=*}
		value=${line#*=}
		key=${key//[[:space:]]/}
		case "$key" in '' | *[!A-Za-z0-9_]*) continue ;; esac
		# Strip one layer of surrounding quotes without interpreting them.
		value=${value%\"}
		value=${value#\"}
		value=${value%\'}
		value=${value#\'}
		# The real environment wins over .env, as it does under Compose.
		export "$key=${!key-$value}"
	done <"$1"
}

load_env .env

# A newline before the sourced banner keeps the output readable.
printf 'pod-up: bringing up the %s pod from %s\n' "$POD" "$PWD"

if podman pod exists "$POD" 2>/dev/null; then
	die "a pod named '$POD' already exists. Tear it down first (./pod-down.sh) or inspect it (podman pod ps)."
fi

# A pod can silently end up sharing the host's network namespace when bridge
# creation fails; a bound port here means that (or another service) owns it.
# Bash pattern matching, not a pipe: a closed pipe (SIGPIPE) under pipefail
# would turn the check into a silent pass.
listen=$(ss -ltn 2>/dev/null || true)
for mapping in "${POD_PORTS[@]}"; do
	port=${mapping%%:*}
	case " $listen " in
	*" $port "*)
		die "host port $port is already bound. In one namespace only one process can bind a port; free it (ss -ltnp | grep $port) or stop the service holding it."
		;;
	esac
done

# Namespace-specific defaults: the web client owns 3000 inside the namespace,
# so Grafana moves to 3002 and Caddy proxies to the pod's name.
export GRAFANA_HTTP_PORT="${GRAFANA_HTTP_PORT:-3002}"
export GRAFANA_UPSTREAM="${GRAFANA_UPSTREAM:-grafana:3002}"
export MES_FRONTEND_UPSTREAM="${MES_FRONTEND_UPSTREAM:-$POD:3000}"

trap 'printf "\npod-up: failed at step %s — the pod is left running for inspection; ./pod-down.sh removes it.\n" "$STEP" >&2' ERR

# --- 1. Images -----------------------------------------------------------------

STEP=images

# An image is rebuilt when it is missing or older than any file in its build
# context (node_modules excluded — it is generated, not source).
# An image is rebuilt when it is missing or older than any file its build can
# actually see — the Dockerfile and the paths each image COPYs. Generated trees
# that never reach the image (node_modules, .next, test-results) do not count:
# they would force a rebuild on every run.
newest_mtime() { # find paths and predicates...
	find "$@" -type f -printf '%T@\n' 2>/dev/null | sort -rn | sed -n '1p' | cut -d. -f1
}

build_image() { # tag dockerfile context find-args...
	local tag=$1 dockerfile=$2 context=$3
	shift 3
	local ctx_mtime labels
	ctx_mtime=$(newest_mtime "$@")
	# Freshness is stamped into the image itself as a label rather than read off
	# the image's Created time: a fully cached build re-commits the same image
	# id with its original timestamp, so Created never advances after a
	# formatter rewrites mtimes, and a time comparison would rebuild forever.
	if [ -n "$ctx_mtime" ] && podman image exists "$tag" 2>/dev/null; then
		labels=$(podman image inspect "$tag" --format '{{.Config.Labels}}' 2>/dev/null || true)
		# The map prints values space-separated, so the stamp ends at a space
		# or the map's closing bracket — match either.
		case "$labels" in
		*"mes.pod.inputs-mtime:${ctx_mtime} "* | *"mes.pod.inputs-mtime:${ctx_mtime}]"*)
			log "using existing image $tag"
			return
			;;
		esac
	fi
	if [ -n "$ctx_mtime" ]; then
		log "building $tag (inputs newer than the image's stamp)"
	else
		log "building $tag (not present)"
	fi
	podman build --label "mes.pod.inputs-mtime=${ctx_mtime}" \
		-f "$dockerfile" -t "$tag" "$context" >/dev/null
}

NO_GENERATED=(-not -path '*/node_modules/*' -not -path '*/.next/*' -not -path '*/test-results/*' -not -path '*/playwright-report/*' -not -path '*/.playwright-mcp/*')
build_image "$BACKEND_IMAGE" backend/Dockerfile ../backend \
	../backend/package.json ../backend/bun.lock ../backend/src ../backend/drizzle \
	backend/Dockerfile -not -path '*/node_modules/*'
build_image "$FRONTEND_IMAGE" frontend/Dockerfile ../frontend \
	../frontend frontend/Dockerfile "${NO_GENERATED[@]}"
build_image "$MCP_IMAGE" mcp/Dockerfile ../mcp \
	../mcp/package.json ../mcp/bun.lock ../mcp/src ../mcp/README.md \
	mcp/Dockerfile -not -path '*/node_modules/*'

# --- 2. Pod --------------------------------------------------------------------

STEP=pod

log "creating pod $POD with published ports ${POD_PORTS[*]}"
podman pod create --name "$POD" \
	-p "${POD_PORTS[0]}" -p "${POD_PORTS[1]}" -p "${POD_PORTS[2]}" \
	-p "${POD_PORTS[3]}" -p "${POD_PORTS[4]}" -p "${POD_PORTS[5]}" \
	-p "${POD_PORTS[6]}" >/dev/null

# --- 3. State services ----------------------------------------------------------

STEP=state-services

log "starting postgres, garage, mailpit"
podman run -d --pod "$POD" --name postgres --restart unless-stopped \
	-e POSTGRES_USER=mes -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" -e POSTGRES_DB=mes \
	-v mes_pgdata:/var/lib/postgresql "$PG_IMAGE" >/dev/null
podman run -d --pod "$POD" --name garage --restart unless-stopped \
	-e GARAGE_RPC_SECRET="$GARAGE_RPC_SECRET" \
	-e GARAGE_ADMIN_TOKEN="$GARAGE_ADMIN_TOKEN" \
	-e GARAGE_METRICS_TOKEN="${GARAGE_METRICS_TOKEN:-}" \
	-v "$PWD/garage.toml:/etc/garage.toml:ro" \
	-v "$PWD/volumes/garage/meta:/var/lib/garage/meta" \
	-v "$PWD/volumes/garage/data:/var/lib/garage/data" \
	"$GARAGE_IMAGE" >/dev/null
podman run -d --pod "$POD" --name mailpit --restart unless-stopped \
	-e MP_MAX_MESSAGES=500 -v mes_mailpit-data:/data \
	"$MAILPIT_IMAGE" >/dev/null

log "waiting for postgres to accept connections"
# A fresh (purged) volume makes PostgreSQL run its init process first, which
# takes about a minute before the server accepts connections — wait well past it.
pg_ready=""
for i in $(seq 1 60); do
	if out=$(podman exec postgres pg_isready -U mes -d mes 2>&1); then
		pg_ready="yes"
		break
	fi
	[ $((i % 10)) -eq 0 ] && printf 'postgres not ready yet (attempt %s/60): %s\n' "$i" "$out" >&2
	sleep 3
done
[ -n "$pg_ready" ] || die "postgres did not become ready (podman logs postgres)."

# --- 4. Object store keys ---------------------------------------------------------

STEP=garage-keys

# The tracked script is runtime-agnostic: with COMPOSE=podman it talks to the
# Garage CLI through podman exec. It prints the key for docker/.env.
log "provisioning Garage (layout, bucket, key)"
COMPOSE=podman ./init-garage.sh

# --- 5. Application -----------------------------------------------------------------

STEP=application

log "starting backend (waits for its /health)"
podman run -d --pod "$POD" --name backend --restart unless-stopped \
	-e NODE_ENV=production -e BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" \
	-e BETTER_AUTH_URL="$MES_PUBLIC_ORIGIN" -e MES_WEB_ORIGIN="$MES_PUBLIC_ORIGIN" \
	-e MES_API_PORT=3001 \
	-e MES_DATABASE_URL="postgres://mes:$POSTGRES_PASSWORD@postgres:5432/mes" \
	-e MES_EXPORT_DIR=/app/backend/data/exports \
	-e S3_ENDPOINT=http://garage:3900 -e S3_REGION=garage -e S3_BUCKET="$S3_BUCKET" \
	-e S3_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-}" -e S3_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:-}" \
	-e MES_SMTP_URL="${MES_SMTP_URL:-smtp://mailpit:1025}" \
	-e MES_RESET_EMAIL_FROM="${MES_RESET_EMAIL_FROM:-no-reply@mes.local}" \
	-e TELEGRAM_BOT_ENABLED="${TELEGRAM_BOT_ENABLED:-false}" \
	-e TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}" \
	-e TELEGRAM_AI_BASE_URL="${TELEGRAM_AI_BASE_URL:-}" \
	-e TELEGRAM_AI_API_KEY="${TELEGRAM_AI_API_KEY:-}" \
	-e TELEGRAM_AI_MODEL="${TELEGRAM_AI_MODEL:-}" \
	-v mes_backend-data:/app/backend/data/exports \
	"$BACKEND_IMAGE" >/dev/null

for _ in $(seq 1 60); do
	if podman exec backend bun -e \
		"fetch('http://127.0.0.1:3001/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
		>/dev/null 2>&1; then
		break
	fi
	sleep 2
done
podman exec backend bun -e \
	"fetch('http://127.0.0.1:3001/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
	>/dev/null 2>&1 ||
	die "the API did not become healthy (podman logs backend). Its S3 keys come from docker/.env — see init-garage.sh output above."

log "starting frontend"
podman run -d --pod "$POD" --name frontend --restart unless-stopped \
	-e MES_API_URL=http://backend:3001 \
	"$FRONTEND_IMAGE" >/dev/null

# --- 6. Monitoring -----------------------------------------------------------------

STEP=monitoring

log "starting postgres_exporter, cadvisor, grafana, prometheus"
podman run -d --pod "$POD" --name postgres_exporter --restart unless-stopped \
	-e DATA_SOURCE_NAME="postgresql://mes:$POSTGRES_PASSWORD@postgres:5432/mes?sslmode=disable" \
	"$EXPORTER_IMAGE" >/dev/null
podman run -d --pod "$POD" --name cadvisor --restart unless-stopped \
	-v /:/rootfs:ro -v /sys:/sys:ro -v /var/lib/containers:/var/lib/containers:ro \
	"$CADVISOR_IMAGE" >/dev/null
podman run -d --pod "$POD" --name grafana --restart unless-stopped \
	-e GF_SECURITY_ADMIN_USER="${GRAFANA_ADMIN_USER:-admin}" \
	-e GF_SECURITY_ADMIN_PASSWORD="$GRAFANA_ADMIN_PASSWORD" \
	-e GF_AUTH_ANONYMOUS_ENABLED=false -e GF_USERS_ALLOW_SIGN_UP=false \
	-e GF_SERVER_ROOT_URL="$MES_PUBLIC_ORIGIN/grafana" \
	-e GF_SERVER_HTTP_PORT="$GRAFANA_HTTP_PORT" \
	-v mes_grafana-data:/var/lib/grafana \
	-v "$PWD/grafana/provisioning:/etc/grafana/provisioning:ro" \
	-v "$PWD/grafana/dashboards:/var/lib/grafana/dashboards:ro" \
	"$GRAFANA_IMAGE" >/dev/null
# The token file lives in the container's own /tmp from the environment, read by
# prometheus.yml through authorization.credentials_file.
podman run -d --pod "$POD" --name prometheus --restart unless-stopped \
	--entrypoint /bin/sh \
	-e GARAGE_METRICS_TOKEN="${GARAGE_METRICS_TOKEN:-}" \
	-v "$PWD/prometheus.yml:/etc/prometheus/prometheus.yml:ro" \
	-v mes_prometheus-data:/prometheus \
	"$PROMETHEUS_IMAGE" \
	-c 'umask 077; printf "%s" "$GARAGE_METRICS_TOKEN" > /tmp/garage-metrics-token; \
	   exec /bin/prometheus --config.file=/etc/prometheus/prometheus.yml \
	   --storage.tsdb.path=/prometheus --storage.tsdb.retention.time=15d \
	   --web.listen-address=0.0.0.0:9090' >/dev/null

log "starting caddy (the origin)"
podman run -d --pod "$POD" --name caddy --restart unless-stopped \
	-e GRAFANA_BASIC_AUTH_USER="$GRAFANA_BASIC_AUTH_USER" \
	-e GRAFANA_BASIC_AUTH_HASH="$GRAFANA_BASIC_AUTH_HASH" \
	-e GRAFANA_UPSTREAM="$GRAFANA_UPSTREAM" \
	-e MES_FRONTEND_UPSTREAM="$MES_FRONTEND_UPSTREAM" \
	-v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" \
	-v mes_caddy-data:/data -v mes_caddy-config:/config \
	"$CADDY_IMAGE" >/dev/null

# --- 7. MCP service -----------------------------------------------------------------

STEP=mcp

# No credential is baked in: it comes from the environment like every other
# service, and a missing one makes the service fail loudly at startup (see its
# configuration contract) rather than run anonymously. No port is published —
# a client on this host connects over stdio through podman exec.
#
# The member itself runs an idle keeper, not the server: a detached stdio server
# gets EOF on its stdin the moment nothing is attached and exits cleanly, which
# --restart would turn into a restart loop. Each `podman exec -i mcp bun run
# start` starts one server for one client session against the container's own
# environment — which carries the credential from docker/.env.
log "starting the MCP bug-report service"
podman run -d --pod "$POD" --name mcp --restart unless-stopped \
	-e MES_API_URL="${MES_MCP_API_URL:-http://backend:3001}" \
	-e MES_AGENT_TOKEN="${MES_AGENT_TOKEN:-}" \
	--entrypoint /bin/sh "$MCP_IMAGE" \
	-c 'exec sleep infinity' >/dev/null

# --- 8. Prometheus /etc/hosts timing ----------------------------------------------

STEP=fixups

# A container that started before its targets appeared can miss the pod's
# /etc/hosts entries; one restart after everything is up settles it. A target
# Prometheus has not scraped yet is not reported at all, so wait until every
# configured job has reported before judging any target down.
prom_expected_jobs() {
	podman exec prometheus sh -c "grep -c 'job_name:' /etc/prometheus/prometheus.yml" 2>/dev/null ||
		echo 4
}
# On a rootless runtime cadvisor cannot watch /sys/fs/cgroup and keeps
# restarting — the documented limitation. It is not an /etc/hosts timing
# problem, so it must not drive the restart below, and its staying down is
# expected rather than a stack fault.
EXPECTED_JOBS=$(prom_expected_jobs)
KNOWN_DOWN=0
if [ "$(podman info --format '{{.Host.Security.Rootless}}' 2>/dev/null || echo false)" = "true" ] &&
	podman exec prometheus sh -c "grep -q 'job_name: cadvisor' /etc/prometheus/prometheus.yml" 2>/dev/null; then
	EXPECTED_JOBS=$((EXPECTED_JOBS - 1))
	KNOWN_DOWN=1
fi
prom_wait_reporting() { # seconds: every job reported (scraped at least once)
	local reported
	for _ in $(seq 1 "$1"); do
		prom_targets=$(curl -s 'http://127.0.0.1:9090/api/v1/targets' 2>/dev/null || true)
		reported=$(printf '%s\n' "$prom_targets" | grep -o '"health":"' | wc -l || true)
		[ "${reported:-0}" -ge "${EXPECTED_JOBS:-4}" ] && return 0
		sleep 5
	done
}
prom_wait_settled() { # seconds: every job reported and the up count stable
	local reported up prev=-1
	for _ in $(seq 1 "$1"); do
		prom_targets=$(curl -s 'http://127.0.0.1:9090/api/v1/targets' 2>/dev/null || true)
		reported=$(printf '%s\n' "$prom_targets" | grep -o '"health":"' | wc -l || true)
		up=$(printf '%s\n' "$prom_targets" | grep -o '"health":"up"' | wc -l || true)
		# Two agreeing samples: right after a restart every target reads
		# "unknown" for one scrape, which is not a reason to restart again.
		if [ "${reported:-0}" -ge "${EXPECTED_JOBS:-4}" ] && [ "${up:-0}" -eq "$prev" ]; then
			return 0
		fi
		prev=${up:-0}
		sleep 5
	done
}
# Read the settled state before judging.
prom_wait_settled 12
prom_up_count() { printf '%s\n' "$prom_targets" | grep -o '"health":"up"' | wc -l || true; }
if [ "$(prom_up_count)" -lt "${EXPECTED_JOBS:-4}" ]; then
	log "restarting prometheus (some targets not up yet)"
	podman restart prometheus >/dev/null
	prom_wait_settled 12
else
	log "prometheus has scraped every target"
fi

# --- 9. Verification drill ------------------------------------------------------------

STEP=drill

log "drill: the origin, the guarded monitoring path, the metrics targets"

origin=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8080/" || true)
[ "$origin" = "200" ] || [ "$origin" = "307" ] ||
	die "the origin did not answer (got '${origin:-no answer}'); see podman logs caddy backend frontend."

grafana=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8080/grafana/" || true)
[ "$grafana" = "401" ] ||
	printf 'warning: /grafana/ answered %s (expected 401 behind basic auth)\n' "${grafana:-no answer}"

# Metrics targets: wait until the scrapes settle (every job reported and at
# least one up — an immediate count reads partial or pre-scrape), then count.
prom_wait_settled 24
up=$(printf '%s\n' "$prom_targets" | grep -o '"health":"up"' | wc -l || true)
down=$(printf '%s\n' "$prom_targets" | grep -oE '"health":"(down|unknown)"' | wc -l || true)
printf 'prometheus targets: %s up, %s not up\n' "${up:-0}" "${down:-0}"

mcp_state=$(podman inspect mcp --format '{{.State.Status}}' 2>/dev/null || true)
[ "$mcp_state" = "running" ] ||
	die "the MCP member is not running (podman logs mcp)."

# A target that is still not up is a visible warning, not a silent pass. The
# known-down allowance covers cadvisor on a rootless runtime (it cannot watch
# /sys/fs/cgroup and keeps restarting — a documented limitation).
if [ "${down:-0}" -gt "$KNOWN_DOWN" ]; then
	printf 'warning: %s metrics target(s) not up beyond the known limitation (podman restart prometheus, or check the service)\n' "$((down - KNOWN_DOWN))"
elif [ "${down:-0}" -gt 0 ]; then
	printf 'note: cadvisor is down — the documented rootless limitation (it cannot watch /sys/fs/cgroup)\n'
fi

trap - ERR
printf '\npod-up: the %s pod is up.\n' "$POD"
cat <<EOF

  app         http://localhost:8080
  grafana     http://localhost:8080/grafana/  (basic auth, then the admin sign-in)
  mailpit     http://localhost:8025
  agent (MCP) podman exec -i mcp bun run start   (credential from docker/.env)
  drill       done above; teardown with ./pod-down.sh
EOF
#!/usr/bin/env bash
#
# Bring a MES stack up in one Podman pod (one shared network namespace).
#
# Usage, from the docker/ directory:
#
#   ./pod-up.sh              # production: full stack as pod mes-prod
#   ./pod-up.sh --env prod   # same
#   ./pod-up.sh --env dev    # development: dependency services only, pod mes-dev
#   ./pod-down.sh [--env prod|dev] [--purge]
#
# Environments:
#
#   prod  The full stack — postgres, garage, mailpit, backend, frontend,
#         postgres_exporter, cadvisor, grafana, prometheus, caddy, mcp — from
#         docker/.env.prod (or the legacy docker/.env, with a warning).
#         Published on 8080/5432/3900/3903/1025/8025/127.0.0.1:9090.
#
#   dev   Only the backing services a host-run checkout needs — postgres,
#         garage, mailpit, postgres_exporter, grafana, prometheus — from
#         docker/.env.dev. The API, web client and MCP service run on the
#         host (bun run dev / bun run test), not in the pod. Published on
#         5433/3901/3904/1026/8026, grafana on 3002, prometheus on
#         127.0.0.1:9091. State lives in mes-dev-* volumes and
#         docker/volumes/garage-dev/.
#
# The full runbook for both environments is docs/DEPLOYMENT.md.
#
# In one namespace only the pod publishes ports and service names resolve via
# each container's /etc/hosts entry — which is why the pod members keep the
# Compose service names. The dev pod uses mes-dev-* member names (unique on
# the host alongside a running prod pod) and aliases the service names to
# 127.0.0.1 in every member via --add-host, which resolves identically inside
# the shared namespace.
set -euo pipefail

cd "$(dirname "$0")"

usage() {
	printf 'usage: pod-up.sh [--env dev|prod]\n' >&2
	exit 2
}

ENV_NAME=prod
while [ $# -gt 0 ]; do
	case "$1" in
	--env)
		[ $# -ge 2 ] || usage
		ENV_NAME="$2"
		shift 2
		;;
	--env=*)
		ENV_NAME="${1#--env=}"
		shift
		;;
	*) usage ;;
	esac
done
case "$ENV_NAME" in
dev | prod) ;;
*) usage ;;
esac

if [ "$ENV_NAME" = dev ]; then
	POD=mes-dev
	ENV_FILE=.env.dev
	PG_PORT=5433 GARAGE_API_PORT=3901 GARAGE_ADMIN_PORT=3904
	SMTP_PORT=1026 MAILPIT_UI_PORT=8026 GRAFANA_PORT=3002 PROM_PORT=9091
	POD_PORTS=(5433:5432 3901:3900 3904:3903 1026:1025 8026:8025 3002:3002 127.0.0.1:9091:9090)
	GARAGE_DIR=volumes/garage-dev
	PG_VOLUME=mes-dev-pgdata
	MAILPIT_VOLUME=mes-dev-mailpit-data
	PROMETHEUS_VOLUME=mes-dev-prometheus-data
	GRAFANA_VOLUME=mes-dev-grafana-data
	MEMPREFIX=mes-dev-
else
	POD=mes-prod
	# .env.prod is the documented production file; the legacy docker/.env is
	# still honoured with a warning so existing checkouts keep working.
	if [ -f .env.prod ]; then
		ENV_FILE=.env.prod
	elif [ -f .env ]; then
		ENV_FILE=.env
		printf 'pod-up: warning: using legacy docker/.env; prefer docker/.env.prod (see docs/DEPLOYMENT.md)\n' >&2
	else
		ENV_FILE=.env.prod
	fi
	POD_PORTS=(8080:80 5432:5432 3900:3900 3903:3903 1025:1025 8025:8025 127.0.0.1:9090:9090)
	GARAGE_DIR=volumes/garage
	PG_VOLUME=mes_pgdata
	MAILPIT_VOLUME=mes_mailpit-data
	PROMETHEUS_VOLUME=mes_prometheus-data
	GRAFANA_VOLUME=mes_grafana-data
	MEMPREFIX=""
fi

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
[ -f "$ENV_FILE" ] || die "$ENV_FILE is missing. Copy the matching example ($([ "$ENV_NAME" = dev ] && printf '.env.dev.example' || printf '.env.example')) and fill in the secrets (see docs/DEPLOYMENT.md)."

# Load the env file without shell expansion: values here can contain `$` (a
# bcrypt hash is `$2a$10$...`), and a plain `. ./.env` would expand it into a
# broken value — the same trap as the runbook's old `set -a; . ./.env` line.
load_env() { # file
	local line key value
	while IFS= read -r line || [ -n "$line" ]; do
		case "$line" in
		\#* | '') continue ;;
		esac
		key=${line%%=*}
		value=${line#*=}
		key=${key//[[:space:]]/}
		case "$key" in '' | *[!A-Za-z0-9_]*) continue ;; esac
		# Strip one layer of surrounding quotes without interpreting them.
		value=${value%\"}
		value=${value#\"}
		value=${value%\'}
		value=${value#\'}
		# The real environment wins over the file, as it does under Compose.
		export "$key=${!key-$value}"
	done <"$1"
}

load_env "$ENV_FILE"
printf 'pod-up: bringing up the %s environment (pod %s) from %s\n' "$ENV_NAME" "$POD" "$ENV_FILE"

# A pod can silently share the host's network namespace when bridge creation
# fails; a bound port here means that (or another service) owns it.
# Bash pattern matching, not a pipe: a closed pipe (SIGPIPE) under pipefail
# would turn the check into a silent pass. In the dev environment all dev
# ports are checked; in prod, the production ports.
listen=$(ss -ltn 2>/dev/null || true)
for mapping in "${POD_PORTS[@]}"; do
	port=${mapping%%:*}
	case " $listen " in
	*" $port "*)
		die "host port $port is already bound. In one namespace only one process can bind a port; free it (ss -ltnp | grep $port) or stop the service holding it."
		;;
	esac
done

if [ "$ENV_NAME" = prod ] && podman pod exists mes 2>/dev/null; then
	die "the legacy 'mes' pod exists. This release renames the production pod to 'mes-prod'.
       Migrate once with:  podman pod rm -f mes
       (state volumes are kept), then re-run ./pod-up.sh --env prod."
fi

if podman pod exists "$POD" 2>/dev/null; then
	die "a pod named '$POD' already exists. Tear it down first (./pod-down.sh --env $ENV_NAME) or inspect it (podman pod ps)."
fi

# Namespace-specific defaults: the web client owns 3000 inside the production
# namespace, so Grafana moves to 3002 and Caddy proxies to the pod's name.
# The dev environment has no proxy; Grafana binds 3002 directly.
if [ "$ENV_NAME" = prod ]; then
	export GRAFANA_HTTP_PORT="${GRAFANA_HTTP_PORT:-3002}"
	export GRAFANA_UPSTREAM="${GRAFANA_UPSTREAM:-grafana:3002}"
	export MES_FRONTEND_UPSTREAM="${MES_FRONTEND_UPSTREAM:-$POD:3000}"
fi

# The dev Garage directories are created as container_file_t via a :Z relabel
# on the mount below; on SELinux hosts a plain user_home_t directory is not
# writable by the container even though it is writable by the host user.
if [ "$ENV_NAME" = dev ]; then
	mkdir -p "$GARAGE_DIR/meta" "$GARAGE_DIR/data"
	GARAGE_MOUNT_OPT=":Z"
else
	GARAGE_MOUNT_OPT=""
fi

trap 'printf "\npod-up: failed at step %s — the pod is left running for inspection; ./pod-down.sh --env '"$ENV_NAME"' removes it.\n" "$STEP" >&2' ERR

# --- 1. Images (production only) -----------------------------------------------

if [ "$ENV_NAME" = prod ]; then
	STEP=images

	# An image is rebuilt when it is missing or older than any file its build
	# can actually see — the Dockerfile and the paths each image COPYs. Generated
	# trees that never reach the image (node_modules, .next, test-results) do not
	# count: they would force a rebuild on every run.
	newest_mtime() { # find paths and predicates...
		find "$@" -type f -printf '%T@\n' 2>/dev/null | sort -rn | sed -n '1p' | cut -d. -f1
	}

	build_image() { # tag dockerfile context [find-args...] [-- build-args...]
		local tag=$1 dockerfile=$2 context=$3
		shift 3
		local ctx_mtime labels arg seen_sep=0
		local -a find_args=() build_args=()
		# Everything after a literal `--` is a podman build argument — for
		# images that take build-time configuration, like the web client's
		# inlined NEXT_PUBLIC_* values; everything before it is a freshness
		# input for newest_mtime.
		for arg in "$@"; do
			if [ "$arg" = "--" ]; then
				seen_sep=1
				continue
			fi
			if [ "$seen_sep" = 0 ]; then find_args+=("$arg"); else build_args+=("$arg"); fi
		done
		ctx_mtime=$(newest_mtime ${find_args[@]+"${find_args[@]}"})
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
		podman build ${build_args[@]+"${build_args[@]}"} --label "mes.pod.inputs-mtime=${ctx_mtime}" \
			-f "$dockerfile" -t "$tag" "$context" >/dev/null
	}

	NO_GENERATED=(-not -path '*/node_modules/*' -not -path '*/.next/*' -not -path '*/test-results/*' -not -path '*/playwright-report/*' -not -path '*/.playwright-mcp/*')
	build_image "$BACKEND_IMAGE" backend/Dockerfile ../backend \
		../backend/package.json ../backend/bun.lock ../backend/src ../backend/drizzle \
		backend/Dockerfile -not -path '*/node_modules/*'
	build_image "$FRONTEND_IMAGE" frontend/Dockerfile ../frontend \
		../frontend frontend/Dockerfile "${NO_GENERATED[@]}" -- \
		--build-arg "NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN=${TELEGRAM_WEB_ORIGIN:-}"
	build_image "$MCP_IMAGE" mcp/Dockerfile ../mcp \
		../mcp/package.json ../mcp/bun.lock ../mcp/src ../mcp/README.md \
		mcp/Dockerfile -not -path '*/node_modules/*'
fi

# --- 2. Pod --------------------------------------------------------------------

STEP=pod

log "creating pod $POD with published ports ${POD_PORTS[*]}"
POD_CREATE_ARGS=()
for mapping in "${POD_PORTS[@]}"; do
	POD_CREATE_ARGS+=(-p "$mapping")
done

# The dev pod runs its members under mes-dev-* names so it can coexist with
# the prod pod on the host. The unprefixed service names the configs
# reference (prometheus targets, the Grafana datasource) are aliased to
# 127.0.0.1 at the POD level — network config lives on the pod, not on the
# members, and inside one netns the loopback alias is always correct.
if [ "$ENV_NAME" = dev ]; then
	POD_CREATE_ARGS+=(--add-host postgres:127.0.0.1 --add-host garage:127.0.0.1
		--add-host mailpit:127.0.0.1 --add-host postgres_exporter:127.0.0.1
		--add-host prometheus:127.0.0.1 --add-host grafana:127.0.0.1)
fi
podman pod create --name "$POD" "${POD_CREATE_ARGS[@]}" >/dev/null

# --- 3. State services ----------------------------------------------------------

STEP=state-services

log "starting postgres, garage, mailpit"
podman run -d --pod "$POD" --name "${MEMPREFIX}postgres" --restart unless-stopped \
	-e POSTGRES_USER=mes -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" -e POSTGRES_DB=mes \
	-v "$PG_VOLUME":/var/lib/postgresql "$PG_IMAGE" >/dev/null
podman run -d --pod "$POD" --name "${MEMPREFIX}garage" --restart unless-stopped \
	-e GARAGE_RPC_SECRET="$GARAGE_RPC_SECRET" \
	-e GARAGE_ADMIN_TOKEN="$GARAGE_ADMIN_TOKEN" \
	-e GARAGE_METRICS_TOKEN="${GARAGE_METRICS_TOKEN:-}" \
	-v "$PWD/garage.toml:/etc/garage.toml:ro" \
	-v "$PWD/$GARAGE_DIR/meta:/var/lib/garage/meta$GARAGE_MOUNT_OPT" \
	-v "$PWD/$GARAGE_DIR/data:/var/lib/garage/data$GARAGE_MOUNT_OPT" \
	"$GARAGE_IMAGE" >/dev/null
podman run -d --pod "$POD" --name "${MEMPREFIX}mailpit" --restart unless-stopped \
	-e MP_MAX_MESSAGES=500 -v "$MAILPIT_VOLUME":/data \
	"$MAILPIT_IMAGE" >/dev/null

log "waiting for postgres to accept connections"
# A fresh (purged) volume makes PostgreSQL run its init process first, which
# takes about a minute before the server accepts connections — wait well past it.
pg_ready=""
for i in $(seq 1 60); do
	if out=$(podman exec "${MEMPREFIX}postgres" pg_isready -U mes -d mes 2>&1); then
		pg_ready="yes"
		break
	fi
	[ $((i % 10)) -eq 0 ] && printf 'postgres not ready yet (attempt %s/60): %s\n' "$i" "$out" >&2
	sleep 3
done
[ -n "$pg_ready" ] || die "postgres did not become ready (podman logs ${MEMPREFIX}postgres)."

# --- 4. Object store keys -------------------------------------------------------

STEP=garage-keys

# The tracked script is runtime-agnostic: with COMPOSE=podman it talks to the
# Garage CLI through podman exec. It prints the key for the environment's env
# file (docker/.env.prod / docker/.env for prod, or backend/.env for dev).
log "provisioning Garage (layout, bucket, key) [$ENV_NAME]"
COMPOSE=podman ./init-garage.sh --env "$ENV_NAME"

# --- 5. Application (production only) -------------------------------------------

if [ "$ENV_NAME" = prod ]; then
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
		die "the API did not become healthy (podman logs backend). Its S3 keys come from the environment file — see init-garage.sh output above."

	log "starting frontend"
	podman run -d --pod "$POD" --name frontend --restart unless-stopped \
		-e MES_API_URL=http://backend:3001 \
		"$FRONTEND_IMAGE" >/dev/null
fi

# --- 6. Monitoring --------------------------------------------------------------

STEP=monitoring

if [ "$ENV_NAME" = prod ]; then
	log "starting postgres_exporter, cadvisor, grafana, prometheus"
else
	log "starting postgres_exporter, grafana, prometheus"
fi
podman run -d --pod "$POD" --name "${MEMPREFIX}postgres_exporter" --restart unless-stopped \
	-e DATA_SOURCE_NAME="postgresql://mes:$POSTGRES_PASSWORD@postgres:5432/mes?sslmode=disable" \
	"$EXPORTER_IMAGE" >/dev/null
if [ "$ENV_NAME" = prod ]; then
	podman run -d --pod "$POD" --name cadvisor --restart unless-stopped \
		-v /:/rootfs:ro -v /sys:/sys:ro -v /var/lib/containers:/var/lib/containers:ro \
		"$CADVISOR_IMAGE" >/dev/null
fi

GRAFANA_ENV=(-e GF_SECURITY_ADMIN_USER="${GRAFANA_ADMIN_USER:-admin}"
	-e GF_SECURITY_ADMIN_PASSWORD="$GRAFANA_ADMIN_PASSWORD"
	-e GF_AUTH_ANONYMOUS_ENABLED=false -e GF_USERS_ALLOW_SIGN_UP=false)
if [ "$ENV_NAME" = prod ]; then
	GRAFANA_ENV+=(-e GF_SERVER_ROOT_URL="$MES_PUBLIC_ORIGIN/grafana"
		-e GF_SERVER_HTTP_PORT="$GRAFANA_HTTP_PORT")
else
	# No proxy in front: Grafana serves at / on its own port with its own sign-in.
	GRAFANA_ENV+=(-e GF_SERVER_ROOT_URL="http://localhost:$GRAFANA_PORT"
		-e GF_SERVER_HTTP_PORT="$GRAFANA_PORT")
fi
podman run -d --pod "$POD" --name "${MEMPREFIX}grafana" --restart unless-stopped \
	"${GRAFANA_ENV[@]}" \
	-v "$GRAFANA_VOLUME":/var/lib/grafana \
	-v "$PWD/grafana/provisioning:/etc/grafana/provisioning:ro" \
	-v "$PWD/grafana/dashboards:/var/lib/grafana/dashboards:ro" \
	"$GRAFANA_IMAGE" >/dev/null

# The token file lives in the container's own /tmp from the environment, read by
# prometheus's config through authorization.credentials_file.
PROM_CONFIG=prometheus.yml
[ "$ENV_NAME" = dev ] && PROM_CONFIG=prometheus.dev.yml
podman run -d --pod "$POD" --name "${MEMPREFIX}prometheus" --restart unless-stopped \
	--entrypoint /bin/sh \
	-e GARAGE_METRICS_TOKEN="${GARAGE_METRICS_TOKEN:-}" \
	-v "$PWD/$PROM_CONFIG:/etc/prometheus/prometheus.yml:ro,Z" \
	-v "$PROMETHEUS_VOLUME":/prometheus \
	"$PROMETHEUS_IMAGE" \
	-c 'umask 077; printf "%s" "$GARAGE_METRICS_TOKEN" > /tmp/garage-metrics-token; \
	   exec /bin/prometheus --config.file=/etc/prometheus/prometheus.yml \
	   --storage.tsdb.path=/prometheus --storage.tsdb.retention.time=15d \
	   --web.listen-address=0.0.0.0:9090' >/dev/null

if [ "$ENV_NAME" = prod ]; then
	STEP=caddy

	log "starting caddy (the origin)"
	podman run -d --pod "$POD" --name caddy --restart unless-stopped \
		-e GRAFANA_BASIC_AUTH_USER="$GRAFANA_BASIC_AUTH_USER" \
		-e GRAFANA_BASIC_AUTH_HASH="$GRAFANA_BASIC_AUTH_HASH" \
		-e GRAFANA_UPSTREAM="$GRAFANA_UPSTREAM" \
		-e MES_FRONTEND_UPSTREAM="$MES_FRONTEND_UPSTREAM" \
		-e TELEGRAM_WEB_ORIGIN="${TELEGRAM_WEB_ORIGIN:-}" \
		-e TELEGRAM_WEB_HOST="${TELEGRAM_WEB_HOST:-telegram-web.mes.local}" \
		-e MES_PUBLIC_ORIGIN="${MES_PUBLIC_ORIGIN:-http://localhost:8080}" \
		-e MES_PUBLIC_DOMAIN="${MES_PUBLIC_DOMAIN:-localhost}" \
		-v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" \
		-v mes_caddy-data:/data -v mes_caddy-config:/config \
		"$CADDY_IMAGE" >/dev/null

	# --- 7. MCP service (production only) ------------------------------------------

	STEP=mcp

	# No credential is baked in: it comes from the environment like every other
	# service, and a missing one makes the service fail loudly at startup (see its
	# configuration contract) rather than run anonymously. No port is published —
	# a client on this host connects over stdio through podman exec.
	#
	# The member itself runs an idle keeper, not the server: a detached stdio
	# server gets EOF on its stdin the moment nothing is attached and exits
	# cleanly, which --restart would turn into a restart loop. Each
	# `podman exec -i mcp bun run start` starts one server for one client session
	# against the container's own environment — which carries the credential
	# from the environment file.
	log "starting the MCP bug-report service"
	podman run -d --pod "$POD" --name mcp --restart unless-stopped \
		-e MES_API_URL="${MES_MCP_API_URL:-http://backend:3001}" \
		-e MES_AGENT_TOKEN="${MES_AGENT_TOKEN:-}" \
		--entrypoint /bin/sh "$MCP_IMAGE" \
		-c 'exec sleep infinity' >/dev/null
fi

# --- 8. Prometheus /etc/hosts timing ----------------------------------------------

STEP=fixups

# A container that started before its targets appeared can miss the pod's
# /etc/hosts entries; one restart after everything is up settles it. A target
# Prometheus has not scraped yet is not reported at all, so wait until every
# configured job has reported before judging any target down.
prom_expected_jobs() {
	podman exec "${MEMPREFIX}prometheus" sh -c "grep -c 'job_name:' /etc/prometheus/prometheus.yml" 2>/dev/null ||
		echo 4
}
# On a rootless runtime cadvisor cannot watch /sys/fs/cgroup and keeps
# restarting — the documented limitation. It is not an /etc/hosts timing
# problem, so it must not drive the restart below, and its staying down is
# expected rather than a stack fault. Dev has no cadvisor at all.
EXPECTED_JOBS=$(prom_expected_jobs)
KNOWN_DOWN=0
if [ "$ENV_NAME" = prod ] &&
	[ "$(podman info --format '{{.Host.Security.Rootless}}' 2>/dev/null || echo false)" = "true" ] &&
	podman exec "${MEMPREFIX}prometheus" sh -c "grep -q 'job_name: cadvisor' /etc/prometheus/prometheus.yml" 2>/dev/null; then
	EXPECTED_JOBS=$((EXPECTED_JOBS - 1))
	KNOWN_DOWN=1
fi
PROM_URL="http://127.0.0.1:${PROM_PORT:-9090}"
[ "$ENV_NAME" = dev ] && PROM_URL="http://127.0.0.1:9091"
prom_wait_reporting() { # seconds: every job reported (scraped at least once)
	local reported
	for _ in $(seq 1 "$1"); do
		prom_targets=$(curl -s "$PROM_URL/api/v1/targets" 2>/dev/null || true)
		reported=$(printf '%s\n' "$prom_targets" | grep -o '"health":"' | wc -l || true)
		[ "${reported:-0}" -ge "${EXPECTED_JOBS:-4}" ] && return 0
		sleep 5
	done
}
prom_wait_settled() { # seconds: every job reported and the up count stable
	local reported up prev=-1
	for _ in $(seq 1 "$1"); do
		prom_targets=$(curl -s "$PROM_URL/api/v1/targets" 2>/dev/null || true)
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
	podman restart "${MEMPREFIX}prometheus" >/dev/null
	prom_wait_settled 12
else
	log "prometheus has scraped every target"
fi

# --- 9. Verification drill ------------------------------------------------------------

STEP=drill

if [ "$ENV_NAME" = prod ]; then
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
else
	log "drill: the dev dependencies (postgres, Garage, Mailpit)"

	# PostgreSQL is known-good here (the readiness gate above enforced it);
	# check the remaining dependencies a host-run backend needs.
	fail=0

	garage_code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3901/" || true)
	case "$garage_code" in
	2* | 3* | 4*) printf 'garage S3: OK (answered %s on 127.0.0.1:3901)\n' "$garage_code" ;;
	*)
		printf 'dev dependency check FAILED: garage S3 did not answer on 127.0.0.1:3901 (got %s)\n' "${garage_code:-no answer}" >&2
		fail=1
		;;
	esac

	mailpit_code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8026/" || true)
	case "$mailpit_code" in
	2* | 3*) printf 'mailpit: OK (answered %s on 127.0.0.1:8026)\n' "$mailpit_code" ;;
	*)
		printf 'dev dependency check FAILED: mailpit did not answer on 127.0.0.1:8026 (got %s)\n' "${mailpit_code:-no answer}" >&2
		fail=1
		;;
	esac

	[ "$fail" -eq 0 ] || die "the dev environment is not whole — see the messages above."
fi

trap - ERR
printf '\npod-up: the %s environment is up (pod %s).\n' "$ENV_NAME" "$POD"
if [ "$ENV_NAME" = dev ]; then
	cat <<EOF

  dependencies:
    postgres    127.0.0.1:5433   (MES_DATABASE_URL=postgres://mes:<password>@localhost:5433/mes)
    garage S3   http://localhost:3901 (admin :3904) — init-garage.sh already provisioned the bucket and key
    mailpit     smtp 127.0.0.1:1026 · ui http://localhost:8026
    grafana     http://localhost:3002 (admin sign-in from .env.dev)
    prometheus  http://127.0.0.1:9091

  host-run toolchain (from the repo root):
    set MES_DATABASE_URL / MES_TEST_DATABASE_URL in backend/.env to the URLs above
    cd backend && bun run db:migrate && bun run db:seed   # demo data (development only)
    cd backend && bun run test                             # backend suite
EOF
else
	cat <<EOF

  app         http://localhost:8080
  grafana     http://localhost:8080/grafana/  (basic auth, then the admin sign-in)
  mailpit     http://localhost:8025
  agent (MCP) podman exec -i mcp bun run start   (credential from the environment file)
  drill       done above; teardown with ./pod-down.sh [--purge]
EOF
fi

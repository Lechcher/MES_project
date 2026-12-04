#!/usr/bin/env bash
#
# Tear the MES pod down.
#
# Usage, from the docker/ directory:
#
#   ./pod-down.sh            # remove the pod, keep the state volumes
#   ./pod-down.sh --purge    # also remove the state volumes
#
# State lives in named volumes (mes_pgdata, mes_backend-data, mes_mailpit-data,
# mes_caddy-data, mes_caddy-config, mes_prometheus-data, mes_grafana-data) that
# match the Compose project's, so the default keeps them: a later pod-up.sh or
# docker compose up -d reuses the same database, exports, mail, and dashboards.
set -euo pipefail

cd "$(dirname "$0")"

PURGE=false
for arg in "$@"; do
	case "$arg" in
	--purge) PURGE=true ;;
	*) printf 'pod-down: unknown argument %s (usage: ./pod-down.sh [--purge])\n' "$arg" >&2; exit 2 ;;
	esac
done

VOLUMES=(
	mes_pgdata
	mes_backend-data
	mes_mailpit-data
	mes_caddy-data
	mes_caddy-config
	mes_prometheus-data
	mes_grafana-data
)

if ! podman pod exists mes 2>/dev/null; then
	printf 'pod-down: no pod named mes is running.\n'
else
	printf 'pod-down: removing pod mes...\n'
	podman pod rm -f mes >/dev/null
fi

if [ "$PURGE" = true ]; then
	for v in "${VOLUMES[@]}"; do
		if podman volume exists "$v" 2>/dev/null; then
			podman volume rm "$v" >/dev/null
			printf 'pod-down: removed volume %s\n' "$v"
		fi
	done
	printf 'pod-down: done (state purged).\n'
else
	kept=()
	for v in "${VOLUMES[@]}"; do
		podman volume exists "$v" 2>/dev/null && kept+=("$v")
	done
	if [ ${#kept[@]} -gt 0 ]; then
		printf 'pod-down: done (state kept: %s). Re-run with --purge to remove it.\n' "${kept[*]}"
	else
		printf 'pod-down: done (no state volumes to keep).\n'
	fi
fi
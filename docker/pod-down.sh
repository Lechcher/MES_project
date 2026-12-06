#!/usr/bin/env bash
#
# Tear down a MES pod.
#
# Usage, from the docker/ directory:
#
#   ./pod-down.sh                    # production pod (mes-prod), keep state volumes
#   ./pod-down.sh --env prod         # same
#   ./pod-down.sh --purge            # remove the prod pod and its state volumes
#   ./pod-down.sh --env dev          # remove the dev pod, keep mes-dev-* volumes
#   ./pod-down.sh --env dev --purge  # also remove the dev volumes and garage-dev directory
#
# Production state lives in named volumes (mes_pgdata, mes_backend-data,
# mes_mailpit-data, mes_caddy-data, mes_caddy-config, mes_prometheus-data,
# mes_grafana-data) and docker/volumes/garage/ — none of them is touched unless
# --purge is given, and even then the Garage directory is kept. The dev
# environment's state (mes-dev-* volumes and docker/volumes/garage-dev/) is
# removed entirely by --env dev --purge; the dev environment is disposable by
# design.
set -euo pipefail

cd "$(dirname "$0")"

ENV_NAME=prod
PURGE=false
while [ $# -gt 0 ]; do
	case "$1" in
	--env)
		[ $# -ge 2 ] || { printf 'pod-down: --env requires dev|prod\n' >&2; exit 2; }
		ENV_NAME="$2"
		shift 2
		;;
	--env=*)
		ENV_NAME="${1#--env=}"
		shift
		;;
	--purge)
		PURGE=true
		shift
		;;
	*)
		printf 'pod-down: unknown argument %s (usage: ./pod-down.sh [--env prod|dev] [--purge])\n' "$1" >&2
		exit 2
		;;
	esac
done
case "$ENV_NAME" in
dev | prod) ;;
*) printf 'pod-down: unknown environment %s (expected dev or prod)\n' "$ENV_NAME" >&2; exit 2 ;;
esac

if [ "$ENV_NAME" = dev ]; then
	POD=mes-dev
	VOLUMES=(mes-dev-pgdata mes-dev-mailpit-data mes-dev-prometheus-data mes-dev-grafana-data)
	GARAGE_DIR=volumes/garage-dev
else
	POD=mes-prod
	VOLUMES=(
		mes_pgdata
		mes_backend-data
		mes_mailpit-data
		mes_caddy-data
		mes_caddy-config
		mes_prometheus-data
		mes_grafana-data
	)
	GARAGE_DIR=""
fi

if ! podman pod exists "$POD" 2>/dev/null; then
	printf 'pod-down: no pod named %s exists.\n' "$POD"
else
	printf 'pod-down: removing pod %s...\n' "$POD"
	podman pod rm -f "$POD" >/dev/null
fi

if [ "$ENV_NAME" = prod ] && podman pod exists mes 2>/dev/null; then
	printf 'pod-down: note — the legacy "mes" pod from before the rename also exists; remove it with: podman pod rm -f mes\n' >&2
fi

if [ "$PURGE" = true ]; then
	for v in "${VOLUMES[@]}"; do
		if podman volume exists "$v" 2>/dev/null; then
			podman volume rm "$v" >/dev/null
			printf 'pod-down: removed volume %s\n' "$v"
		fi
	done
	if [ -n "$GARAGE_DIR" ] && [ -d "$GARAGE_DIR" ]; then
		rm -rf -- "$GARAGE_DIR"
		printf 'pod-down: removed %s\n' "$GARAGE_DIR"
	fi
	printf 'pod-down: done (%s state purged).\n' "$ENV_NAME"
else
	kept=()
	for v in "${VOLUMES[@]}"; do
		podman volume exists "$v" 2>/dev/null && kept+=("$v")
	done
	if [ "${#kept[@]}" -gt 0 ]; then
		printf 'pod-down: done (state kept: %s). Re-run with --purge to remove it.\n' "${kept[*]}"
	else
		printf 'pod-down: done (no state volumes to keep).\n'
	fi
fi

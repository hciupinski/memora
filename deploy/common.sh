#!/bin/sh
set -eu
DEPLOY_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH='' cd -- "$DEPLOY_DIR/.." && pwd)
cd "$DEPLOY_DIR"
ENV_FILE=${MEMORA_ENV_FILE:-.env.production}
[ -f "$ENV_FILE" ] || {
	echo 'Missing production environment file' >&2
	exit 1
}
# Limit passwords to URI-safe hex and reject sample values without printing secrets.
for name in POSTGRES_ADMIN_PASSWORD APP_DB_PASSWORD; do
	value=$(sed -n "s/^${name}=//p" "$ENV_FILE")
	case "$value" in *[!a-fA-F0-9]* | '')
		echo "$name must be random hexadecimal" >&2
		exit 1
		;;
	esac
	[ "${#value}" -ge 32 ] || {
		echo "$name must be at least 32 characters" >&2
		exit 1
	}
done
origin=$(sed -n 's/^APP_ORIGIN=//p' "$ENV_FILE")
printf '%s' "$origin" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$' || {
	echo 'APP_ORIGIN must be an exact HTTPS origin' >&2
	exit 1
}
hash=$(sed -n "s/^OWNER_PASSWORD_HASH=['\"]\{0,1\}\([^'\"]*\)['\"]\{0,1\}$/\1/p" "$ENV_FILE")
printf '%s' "$hash" | grep -Eq '^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$' || {
	echo 'Set OWNER_PASSWORD_HASH to a generated scrypt hash' >&2
	exit 1
}
if [ -z "${MEMORA_IMAGE:-}" ] && [ -f "$ROOT_DIR/.deploy-state/current" ]; then MEMORA_IMAGE=$(cat "$ROOT_DIR/.deploy-state/current"); fi
export MEMORA_IMAGE="${MEMORA_IMAGE:-placeholder.invalid/memora@sha256:0000000000000000000000000000000000000000000000000000000000000000}"
compose() { docker compose --env-file "$ENV_FILE" -f compose.yaml "$@"; }

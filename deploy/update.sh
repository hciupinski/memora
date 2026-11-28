#!/bin/sh
set -eu
# shellcheck source=deploy/common.sh
. "$(dirname "$0")/common.sh"
image=${1:-}
case "$image" in *@sha256:*) digest=${image##*@sha256:} ;; *)
	echo 'Pass an immutable image reference ending in @sha256:<64 hex>' >&2
	exit 1
	;;
esac
case "$digest" in *[!a-f0-9]* | '')
	echo 'Invalid digest' >&2
	exit 1
	;;
esac
[ "${#digest}" -eq 64 ] || {
	echo 'Invalid digest length' >&2
	exit 1
}
export MEMORA_IMAGE="$image"
compose config --quiet
compose pull app
compose up -d --wait postgres
# Stop writers before the backup and migration. On failure the app remains stopped for recovery.
compose stop app
"$DEPLOY_DIR/backup.sh"
compose run --rm --no-deps app node scripts/db-migrate.mjs
mkdir -p "$ROOT_DIR/.deploy-state"
chmod 700 "$ROOT_DIR/.deploy-state"
compose up -d --wait app
if [ -f "$ROOT_DIR/.deploy-state/current" ]; then cp "$ROOT_DIR/.deploy-state/current" "$ROOT_DIR/.deploy-state/previous"; fi
printf '%s\n' "$image" >"$ROOT_DIR/.deploy-state/current.tmp"
mv "$ROOT_DIR/.deploy-state/current.tmp" "$ROOT_DIR/.deploy-state/current"
printf '%s\n' 'Update healthy'

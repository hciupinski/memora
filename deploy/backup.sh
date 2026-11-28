#!/bin/sh
set -eu
# shellcheck source=deploy/common.sh
. "$(dirname "$0")/common.sh"
umask 077
mkdir -p "$ROOT_DIR/backups"
chmod 700 "$ROOT_DIR/backups"
file="$ROOT_DIR/backups/memora-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump"
tmp="$file.tmp"
trap 'rm -f "$tmp"' EXIT HUP INT TERM
compose exec -T postgres pg_dump -U memora_admin -d memora -Fc >"$tmp"
[ -s "$tmp" ] || {
	echo 'Backup is empty' >&2
	exit 1
}
mv "$tmp" "$file"
chmod 600 "$file"
trap - EXIT HUP INT TERM
printf '%s\n' "$file"

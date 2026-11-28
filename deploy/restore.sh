#!/bin/sh
set -eu
# shellcheck source=deploy/common.sh
. "$(dirname "$0")/common.sh"
if [ "${1:-}" != '--confirm' ] || [ ! -f "${2:-}" ]; then
	echo 'Usage: restore.sh --confirm /path/to/backup.dump (target database must be empty)' >&2
	exit 1
fi
backup=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
compose up -d --wait postgres
compose stop app
count=$(compose exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")
[ "$count" = 0 ] || {
	echo 'Restore refused: target database is not empty. Restore into an empty database after preserving its existing data.' >&2
	exit 1
}
compose exec -T postgres pg_restore -U memora_admin -d memora --no-owner --role=memora_app --single-transaction --exit-on-error <"$backup"
echo 'Restore complete; start a schema-compatible application image.'

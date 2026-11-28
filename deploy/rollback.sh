#!/bin/sh
set -eu
# shellcheck source=deploy/common.sh
. "$(dirname "$0")/common.sh"
[ "${1:-}" = '--schema-compatible' ] || {
	echo 'Confirm the previous image supports the current schema with --schema-compatible; database downgrades are never automatic.' >&2
	exit 1
}
[ -f "$ROOT_DIR/.deploy-state/previous" ] || {
	echo 'No previous image recorded' >&2
	exit 1
}
image=$(cat "$ROOT_DIR/.deploy-state/previous")
exec "$DEPLOY_DIR/update.sh" "$image"

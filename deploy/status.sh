#!/bin/sh
set -eu
# shellcheck source=deploy/common.sh
. "$(dirname "$0")/common.sh"
if [ -f "$ROOT_DIR/.deploy-state/current" ]; then
	MEMORA_IMAGE=$(cat "$ROOT_DIR/.deploy-state/current")
	export MEMORA_IMAGE
fi
compose ps

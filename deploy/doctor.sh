#!/bin/sh
set -eu
# shellcheck source=deploy/common.sh
. "$(dirname "$0")/common.sh"
printf '%s\n' 'Legacy source deployment status:'
compose ps

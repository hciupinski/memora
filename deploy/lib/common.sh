#!/usr/bin/env bash
# shellcheck disable=SC2015 # Guard clauses deliberately fail closed.
set -euo pipefail
die() {
	printf '%s\n' "$*" >&2
	exit 1
}
prepare_root() {
	[[ $ROOT == /* && $ROOT != / && ! -L $ROOT ]] || die 'Invalid installation root'
	[[ $ROOT != *'/../'* && $ROOT != */.. && $ROOT != *'/./'* && $ROOT != */. && $ROOT != *'//'* ]] || die 'Installation root must be canonical'
	local component root_part=
	local -a root_components
	IFS=/ read -r -a root_components <<<"${ROOT#/}"
	for component in "${root_components[@]}"; do
		root_part="$root_part/$component"
		[[ ! -L $root_part && (! -e $root_part || -d $root_part) ]] || die 'Unsafe installation path'
	done
	if [[ ! -e $ROOT ]]; then mkdir -p -- "$ROOT"; fi
	[[ -d $ROOT && -O $ROOT ]] || die 'Installation root is not owned by this user'
	[[ -z $(find "$ROOT" -type l -print -quit) ]] || die 'Symlink in installation directory'
	local entry
	for entry in state bin releases backups; do [[ ! -e $ROOT/$entry || (-d $ROOT/$entry && -O $ROOT/$entry) ]] || die 'Unsafe installation directory'; done
	for entry in .env .env.tmp owner-password.txt owner-password.txt.tmp state/lock state/deployment.json state/deployment.json.tmp state/pending.json state/pending.json.tmp; do
		[[ ! -e $ROOT/$entry || (-f $ROOT/$entry && -O $ROOT/$entry) ]] || die 'Unsafe installation file'
	done
	if [[ ! -d $ROOT/state ]]; then mkdir -m 700 "$ROOT/state"; fi
	chmod 700 "$ROOT" "$ROOT/state"
}
lock() {
	[[ -d $ROOT/state && ! -L $ROOT/state && ! -L $ROOT/state/lock ]] || die 'Invalid lock path'
	if [[ ! /dev/fd/9 -ef $ROOT/state/lock ]]; then exec 9>"$ROOT/state/lock"; fi
	flock -n 9 || die 'Another operation is running'
}
load_state() {
	[[ -f $ROOT/state/deployment.json && ! -L $ROOT/state/deployment.json && -f $ROOT/.env && ! -L $ROOT/.env ]] || die 'Managed installation state or configuration missing'
	project=$(jq -er '.project | select(test("^[a-z0-9][a-z0-9_-]*$"))' "$ROOT/state/deployment.json") || die 'Invalid project state'
	current=$(jq -er '.current.version | select(test("^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$"))' "$ROOT/state/deployment.json") || die 'Invalid version state'
	image=$(jq -er '.current.image | select(test("^ghcr\\.io/[a-z0-9_.-]+/[a-z0-9_.-]+@sha256:[0-9a-f]{64}$"))' "$ROOT/state/deployment.json") || die 'Invalid image state'
	validate_env "$ROOT/.env"
}
canonical_origin() {
	local origin=$1 scheme host port octet label
	local -a labels
	[[ $origin =~ ^(https?)://([a-z0-9.-]+|\[[0-9a-f:]+\])(:([0-9]{1,5}))?$ ]] || return 1
	scheme=${BASH_REMATCH[1]}
	host=${BASH_REMATCH[2]}
	port=${BASH_REMATCH[4]}
	if [[ -n $port ]]; then
		[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && ((10#$port <= 65535)) || return 1
		[[ ! ($scheme == http && $port == 80) && ! ($scheme == https && $port == 443) ]] || return 1
	fi
	[[ $host != .* && $host != *..* && $host != -* ]] || return 1
	if [[ $host == \[* ]]; then
		[[ $host == '[::1]' ]] || return 1
	elif [[ $host =~ ^[0-9.]+$ ]]; then
		[[ $host =~ ^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$ ]] || return 1
		for octet in "${BASH_REMATCH[@]:1}"; do ((10#$octet <= 255)) || return 1; done
	else
		IFS=. read -r -a labels <<<"$host"
		for label in "${labels[@]}"; do [[ ${#label} -le 63 && $label =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || return 1; done
		[[ ! $label =~ ^[0-9]+$ && ! $label =~ ^0x[0-9a-f]*$ ]] || return 1
	fi
	[[ $scheme != http || $host == localhost || $host == 127.0.0.1 || $host == '[::1]' ]]
}
validate_env() {
	local f=$1 key value config_origin='' config_bind=''
	[[ $(wc -l <"$f") -eq 9 ]] || die 'Invalid configuration'
	while IFS='=' read -r key value; do
		case $key in
		POSTGRES_ADMIN_PASSWORD | APP_DB_PASSWORD) [[ $value =~ ^[a-fA-F0-9]{32,128}$ ]] || die 'Invalid database secret' ;;
		OWNER_PASSWORD_HASH) [[ $value =~ ^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$ ]] || die 'Invalid owner hash' ;;
		APP_ORIGIN)
			canonical_origin "$value" || die 'Invalid canonical origin'
			config_origin=$value
			;;
		APP_BIND_ADDRESS)
			[[ $value =~ ^[A-Za-z0-9:.]+$ ]] || die 'Invalid bind address'
			config_bind=$value
			;;
		APP_PORT) [[ $value =~ ^[0-9]{1,5}$ ]] && ((10#$value > 0 && 10#$value <= 65535)) || die 'Invalid port' ;;
		VAPID_SUBJECT) [[ -z $value || $value =~ ^mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ || $value =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] || die 'Invalid VAPID subject' ;;
		VAPID_PUBLIC_KEY | VAPID_PRIVATE_KEY) [[ $value =~ ^[A-Za-z0-9_-]*$ ]] || die 'Invalid VAPID key' ;;
		*) die 'Unexpected configuration key' ;;
		esac
	done <"$f"
	if [[ $config_origin == http://* && ! $config_origin =~ ^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$ ]]; then die 'HTTP origin requires loopback'; fi
	if [[ $config_bind != 127.0.0.1 && $config_bind != ::1 && $config_origin != https://* ]]; then die 'Non-loopback binding requires HTTPS'; fi
	for key in POSTGRES_ADMIN_PASSWORD APP_DB_PASSWORD OWNER_PASSWORD_HASH APP_ORIGIN APP_BIND_ADDRESS APP_PORT VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do [[ $(grep -c "^$key=" "$f") == 1 ]] || die 'Duplicate or missing configuration key'; done
}
docker() {
	local name
	local -a forwarded=()
	for name in PATH HOME DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH DOCKER_API_VERSION SSH_AUTH_SOCK XDG_RUNTIME_DIR MEMORA_IMAGE; do
		if [[ ${!name+x} ]]; then forwarded+=("$name=${!name}"); fi
	done
	env -i "${forwarded[@]}" docker "$@"
}
compose() {
	MEMORA_IMAGE="$image" docker compose --project-name "$project" --env-file "$ROOT/.env" -f "$ROOT/releases/$current/compose.yaml" "$@"
}
atomic_json() {
	local target=$1 tmp
	shift
	[[ ! -L $target ]] || die 'Unsafe state file'
	tmp=$(mktemp "${target}.XXXXXX") || die 'Cannot create state file'
	if ! jq -n "$@" >"$tmp"; then
		rm -f -- "$tmp"
		die 'Cannot write state file'
	fi
	chmod 600 "$tmp"
	mv -f -- "$tmp" "$target"
}
require_safe() { [[ ! -e $ROOT/state/pending.json ]] || die 'An interrupted operation requires recovery; inspect state/pending.json before starting.'; }

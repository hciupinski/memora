#!/usr/bin/env bash
# shellcheck disable=SC2016,SC2015 # jq and container shell expressions are intentionally literal; guards fail closed.
set -euo pipefail
print_ready() {
	local ready_origin
	ready_origin=$(sed -n 's/^APP_ORIGIN=//p' "$ROOT/.env")
	printf 'Open: %s\nManage: %s/bin/memora --help\n' "$ready_origin" "$ROOT"
	if [[ -f $ROOT/owner-password.txt && ! -L $ROOT/owner-password.txt ]]; then printf 'Record and remove the one-time password file: %s/owner-password.txt\n' "$ROOT"; fi
}
ensure_initial_role() {
	local status expected_volume role tables db_owner schema_owner
	[[ $project =~ ^memora[0-9a-f]{12}$ ]] || die 'Unexpected fresh installation project'
	jq -e --arg v "$current" --arg p "$project" '.operation == "install" and .phase == "initializing" and .target == $v and .project == $p' "$ROOT/state/pending.json" >/dev/null || die 'Fresh installation journal is invalid'
	expected_volume=${project}_postgres-data
	[[ $(jq -r .volume "$ROOT/state/deployment.json") == "$expected_volume" ]] || die 'Fresh installation volume identity mismatch'
	[[ $(docker volume inspect "$expected_volume" --format '{{ index .Labels "com.docker.compose.project" }}:{{ index .Labels "com.docker.compose.volume" }}') == "$project:postgres-data" ]] || die 'Fresh installation volume ownership mismatch'
	status=$(compose exec -T postgres psql -U memora_admin -d memora -Atc "SELECT (EXISTS (SELECT 1 FROM pg_roles WHERE rolname='memora_app'))::int, (SELECT count(*) FROM pg_tables WHERE schemaname='public'), (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()), (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='public')") || die 'Cannot inspect initial database'
	IFS='|' read -r role tables db_owner schema_owner <<<"$status"
	[[ $role =~ ^[01]$ && $tables =~ ^[0-9]+$ ]] || die 'Unexpected initial database status'
	if [[ $role == 0 ]]; then
		[[ $tables == 0 ]] || die 'Initial app role is missing but database contains tables; manual recovery required'
		compose exec -T postgres sh /docker-entrypoint-initdb.d/10-memora.sh || die 'Initial database role repair failed; data retained'
	elif [[ $db_owner != memora_app || $schema_owner != memora_app ]]; then
		[[ $tables == 0 && ($db_owner == memora_admin || $db_owner == memora_app) && ($schema_owner == memora_admin || $schema_owner == memora_app || $schema_owner == pg_database_owner) ]] || die 'Initial database ownership is unexpected; manual recovery required'
		compose exec -T postgres sh -c 'PGPASSWORD="$APP_DB_PASSWORD" psql -h 127.0.0.1 -U memora_app -d memora -Atc "SELECT 1"' >/dev/null || die 'Initial app credentials do not match; manual recovery required'
		compose exec -T postgres psql -U memora_admin -d memora -v ON_ERROR_STOP=1 -c 'BEGIN; ALTER DATABASE memora OWNER TO memora_app; ALTER SCHEMA public OWNER TO memora_app; COMMIT;' >/dev/null || die 'Initial database ownership repair failed'
	fi
}
finish_fresh_install() {
	compose config --quiet || die 'Install configuration failed; rerun the same installer and assets after correcting it'
	compose up -d --wait postgres || die 'PostgreSQL initialization failed; rerun the same installer and assets to resume'
	ensure_initial_role
	compose run --rm --no-deps app node scripts/db-migrate.mjs || die 'Migration failed; rerun the same installer and assets to resume'
	compose run --rm --no-deps app node scripts/db-migrate.mjs --check || die 'Migration ledger check failed; data retained for recovery'
	if ! compose up -d --wait app; then
		compose stop app || :
		die 'Application readiness failed; rerun the same installer and assets to resume'
	fi
}
install_release() {
	local dir='' release='' manifest='' bind='' port='' origin='' password='' subject='' legacy_dir='' legacy_project='' arg
	while (($#)); do
		arg=$1
		shift
		(($#)) || die 'Missing install option'
		case $arg in --install-dir) dir=$1 ;; --release-dir) release=$1 ;; --manifest) manifest=$1 ;; --bind-address) bind=$1 ;; --port) port=$1 ;; --origin) origin=$1 ;; --password-file) password=$1 ;; --vapid-subject) subject=$1 ;; --legacy-dir) legacy_dir=$1 ;; --legacy-project) legacy_project=$1 ;; *) die 'Invalid install option' ;; esac
		shift
	done
	[[ -z $subject || $subject =~ ^mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ || $subject =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] || die 'Invalid VAPID subject'
	ROOT=$dir
	export ROOT
	local version image_ref project_name volume hash admin app vapid public private secret_tmp env_tmp
	version=$(jq -er .version "$manifest")
	image_ref=$(jq -er .image "$manifest")
	if [[ -n $legacy_dir || -n $legacy_project ]]; then
		[[ $legacy_project =~ ^[a-z0-9][a-z0-9_-]*$ && -n $legacy_dir ]] || die 'Invalid legacy project or source'
		adopt_legacy "$dir" "$release" "$manifest" "$legacy_dir" "$legacy_project"
		return
	fi
	if [[ -e $ROOT && ! -f $ROOT/state/deployment.json && ! -f $ROOT/state/pending.json && -n $(ls -A "$ROOT") ]]; then die 'Refusing existing installation destination'; fi
	prepare_root
	lock
	trap '[[ -z ${MEMORA_OPERATION_TMP:-} ]] || rm -f -- "$MEMORA_OPERATION_TMP"' EXIT
	if [[ -f $ROOT/state/deployment.json ]]; then
		load_state
		[[ $current == "$version" && $image == "$image_ref" ]] || die 'Existing installation targets another release'
		if [[ -e $ROOT/state/pending.json ]]; then
			jq -e --arg v "$version" '.operation == "install" and .target == $v and .phase == "initializing"' "$ROOT/state/pending.json" >/dev/null || die 'A different operation needs recovery'
			finish_fresh_install
			rm "$ROOT/state/pending.json"
		else compose up -d --wait; fi
		print_ready
		return
	fi
	[[ $(docker version --format '{{.Server.Version}}' | cut -d. -f1) -ge 28 ]] || die 'Docker Engine 28 or newer is required'
	case $(docker info --format '{{.Architecture}}') in x86_64 | amd64 | aarch64 | arm64) ;; *) die 'Unsupported Docker daemon architecture' ;; esac
	docker pull "$image_ref" >/dev/null
	if [[ -f $ROOT/state/pending.json ]]; then
		jq -e --arg v "$version" --arg i "$image_ref" '.operation == "install" and .target == $v and .image == $i and .phase == "initializing" and (.project | test("^memora[0-9a-f]{12}$"))' "$ROOT/state/pending.json" >/dev/null || die 'Invalid or different pending installation'
		project_name=$(jq -r .project "$ROOT/state/pending.json")
		volume=${project_name}_postgres-data
	else
		project_name=memora$(openssl rand -hex 6)
		volume=${project_name}_postgres-data
		[[ -z $(docker volume ls -q --filter "name=^${volume}$") ]] || die 'Generated volume already exists'
		atomic_json "$ROOT/state/pending.json" --arg v "$version" --arg i "$image_ref" --arg p "$project_name" '{operation:"install",target:$v,image:$i,project:$p,phase:"initializing"}'
	fi
	if [[ ! -f $ROOT/.env ]]; then
		if [[ -n $password ]]; then [[ -f $password && ! -L $password ]] || die 'Password file not found'; else
			if [[ ! -f $ROOT/owner-password.txt ]]; then
				secret_tmp=$(mktemp "$ROOT/.owner-password.XXXXXX")
				MEMORA_OPERATION_TMP=$secret_tmp
				openssl rand -base64 24 >"$secret_tmp"
				chmod 600 "$secret_tmp"
				mv "$secret_tmp" "$ROOT/owner-password.txt"
				MEMORA_OPERATION_TMP=
			fi
			password=$ROOT/owner-password.txt
			printf 'One-time owner password saved to %s/owner-password.txt\n' "$ROOT"
		fi
		hash=$(docker run --rm -i --entrypoint node "$image_ref" scripts/credentials.mjs password-stdin <"$password") || die 'Could not generate owner hash'
		[[ $hash =~ ^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$ ]] || die 'Invalid credential helper response'
		vapid=$(docker run --rm --entrypoint node "$image_ref" scripts/vapid.mjs) || die 'Could not generate VAPID keys'
		public=$(printf '%s\n' "$vapid" | sed -n 's/^VAPID_PUBLIC_KEY=//p')
		private=$(printf '%s\n' "$vapid" | sed -n 's/^VAPID_PRIVATE_KEY=//p')
		admin=$(openssl rand -hex 32)
		app=$(openssl rand -hex 32)
		mkdir -p "$ROOT/releases/$version" "$ROOT/state" "$ROOT/bin" "$ROOT/backups"
		chmod 700 "$ROOT" "$ROOT/state" "$ROOT/backups"
		cp -R "$release/." "$ROOT/releases/$version/"
		chmod 755 "$ROOT/releases/$version/init-db.sh"
		cp "$manifest" "$ROOT/releases/$version/release-manifest.json"
		env_tmp=$(mktemp "$ROOT/.env.XXXXXX")
		MEMORA_OPERATION_TMP=$env_tmp
		printf 'POSTGRES_ADMIN_PASSWORD=%s\nAPP_DB_PASSWORD=%s\nOWNER_PASSWORD_HASH=%s\nAPP_ORIGIN=%s\nAPP_BIND_ADDRESS=%s\nAPP_PORT=%s\nVAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\nVAPID_SUBJECT=%s\n' "$admin" "$app" "$hash" "$origin" "$bind" "$port" "$public" "$private" "$subject" >"$env_tmp"
		validate_env "$env_tmp"
		chmod 600 "$env_tmp"
		mv "$env_tmp" "$ROOT/.env"
		MEMORA_OPERATION_TMP=
	fi
	mkdir -p "$ROOT/releases/$version" "$ROOT/bin" "$ROOT/backups"
	chmod 700 "$ROOT/backups"
	cp -R "$release/." "$ROOT/releases/$version/"
	chmod 755 "$ROOT/releases/$version/init-db.sh"
	cp "$manifest" "$ROOT/releases/$version/release-manifest.json"
	validate_env "$ROOT/.env"
	cp "$release/memora" "$ROOT/bin/memora"
	chmod 700 "$ROOT/bin/memora"
	atomic_json "$ROOT/state/deployment.json" --arg v "$version" --arg i "$image_ref" --arg p "$project_name" --arg vol "$volume" '{schemaVersion:1,project:$p,volume:$vol,current:{version:$v,image:$i},previous:null}'
	load_state
	finish_fresh_install
	rm "$ROOT/state/pending.json"
	printf 'Installed %s\n' "$version"
	print_ready
}
doctor() {
	printf 'Project: %s\nRelease: %s\n' "$project" "$current"
	compose ps
	[[ ! -e $ROOT/state/pending.json ]] || printf '%s\n' 'Recovery required: pending operation exists'
}
backup() {
	local work destination retain='' candidate name count=0 protected=''
	if (($#)); then
		[[ $# == 2 && $1 == --retain && $2 =~ ^[1-9][0-9]{0,3}$ ]] || die 'Retention must be a count from 1 to 9999'
		retain=$2
	fi
	mkdir -p "$ROOT/backups"
	chmod 700 "$ROOT/backups"
	work=$(mktemp -d "$ROOT/backups/.pending.XXXXXXXX")
	if ! compose exec -T postgres pg_dump -U memora_admin -d memora -Fc >"$work/database.dump" || [[ ! -s $work/database.dump ]]; then
		rm -rf -- "$work"
		die 'Database backup failed'
	fi
	if ! compose exec -T postgres pg_restore --list <"$work/database.dump" >/dev/null; then
		rm -rf -- "$work"
		die 'Database backup verification failed'
	fi
	cp "$ROOT/.env" "$work/.env"
	cp "$ROOT/state/deployment.json" "$work/deployment.json"
	cp "$ROOT/releases/$current/release-manifest.json" "$work/release-manifest.json"
	local member
	for member in memora compose.yaml .env.production.example init-db.sh common.sh update.sh rollback.sh backup.sh restore.sh status.sh doctor.sh lib/common.sh lib/release.sh lib/operations.sh; do
		[[ -f $ROOT/releases/$current/$member && ! -L $ROOT/releases/$current/$member ]] || die 'Release recovery file missing or unsafe'
	done
	(cd "$ROOT/releases/$current" && tar -czf "$work/release.tar.gz" memora compose.yaml .env.production.example init-db.sh common.sh update.sh rollback.sh backup.sh restore.sh status.sh doctor.sh lib/common.sh lib/release.sh lib/operations.sh)
	(cd "$work" && sha256sum database.dump .env deployment.json release-manifest.json release.tar.gz >checksums.sha256)
	chmod 600 "$work"/* "$work/.env"
	destination="$ROOT/backups/$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 6)"
	mv "$work" "$destination"
	if [[ -n $retain ]]; then
		protected=$(jq -r '.current.checkpoint // empty, .previous.checkpoint // empty' "$ROOT/state/deployment.json")
		if [[ -f $ROOT/state/pending.json ]]; then protected="$protected"$'\n'$(jq -r '.checkpoint // empty' "$ROOT/state/pending.json"); fi
		while IFS= read -r candidate; do
			name=${candidate##*/}
			[[ $name =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}$ && -d $candidate && ! -L $candidate ]] || continue
			count=$((count + 1))
			((count > retain)) || continue
			if printf '%s\n' "$protected" | grep -Fxq "$candidate"; then continue; fi
			rm -rf -- "$candidate"
		done < <(find "$ROOT/backups" -mindepth 1 -maxdepth 1 -type d -print | LC_ALL=C sort -r)
	fi
	printf '%s\n' "$destination"
}
restore() {
	local target='' port='' origin='' bind=127.0.0.1 source='' verified_manifest='' confirm=0 arg f rv ri rp volume old_root=$ROOT old_current=$current old_image=$image old_project=$project listing path_part component source_origin trusted_stage=${restore_verified_stage:-}
	while (($#)); do
		arg=$1
		shift
		case $arg in
		--confirm) confirm=1 ;;
		--into | --port | --origin | --bind-address | --verified-manifest)
			(($#)) || die 'Missing restore option'
			case $arg in --into) target=$1 ;; --port) port=$1 ;; --origin) origin=$1 ;; --bind-address) bind=$1 ;; --verified-manifest) verified_manifest=$1 ;; esac
			shift
			;;
		--help)
			echo 'Usage: memora restore --confirm --into NEW_ABSOLUTE_DIRECTORY --port PORT [--origin ORIGIN] [--bind-address ADDRESS] BACKUP_DIRECTORY'
			return
			;;
		-*) die 'Unknown restore option' ;;
		*)
			[[ -z $source ]] || die 'Too many backup paths'
			source=$arg
			;;
		esac
	done
	[[ $confirm == 1 && -n $target && -n $source ]] || die 'Restore requires --confirm, --into, --port and backup directory'
	[[ $target == /* && $target != / && $target != *'/../'* && $target != */.. && $target != *'/./'* && $target != */. && $target != *'//'* ]] || die 'Invalid restore destination'
	[[ ! -e $target && ! -L $target ]] || die 'Restore destination already exists'
	path_part=
	IFS=/ read -r -a components <<<"${target#/}"
	for component in "${components[@]}"; do
		path_part="$path_part/$component"
		[[ ! -L $path_part ]] || die 'Restore destination contains a symlink'
	done
	[[ $port =~ ^[0-9]{1,5}$ ]] && ((10#$port > 0 && 10#$port <= 65535)) || die 'Invalid restore port'
	[[ -d $source && ! -L $source ]] || die 'Invalid backup directory'
	for f in database.dump .env deployment.json release-manifest.json release.tar.gz checksums.sha256; do [[ -f $source/$f && ! -L $source/$f ]] || die 'Backup file missing or unsafe'; done
	(cd "$source" && sha256sum database.dump .env deployment.json release-manifest.json release.tar.gz | cmp -s checksums.sha256 -) || die 'Backup checksum verification failed'
	[[ -z $trusted_stage || -n $verified_manifest ]] || die 'Offline restore requires a verified release manifest'
	if [[ -n $verified_manifest ]]; then
		[[ -f $verified_manifest && ! -L $verified_manifest ]] || die 'Verified release manifest is missing'
		cmp -s <(jq -S . "$verified_manifest") <(jq -S . "$source/release-manifest.json") || die 'Backup does not match the verified release manifest'
	fi
	validate_env "$source/.env"
	source_origin=$(sed -n 's/^APP_ORIGIN=//p' "$source/.env")
	if [[ -z $origin ]]; then
		if [[ $source_origin == http://* ]]; then if ((10#$port == 80)); then origin=http://localhost; else origin="http://localhost:$port"; fi; else origin=$source_origin; fi
	fi
	[[ $origin =~ ^https?://([a-z0-9.-]+|\[[0-9a-f:]+\])(:[0-9]{1,5})?$ && $bind =~ ^[A-Za-z0-9:.]+$ ]] || die 'Invalid restore origin or binding'
	if [[ $bind != 127.0.0.1 && $bind != ::1 && $origin != https://* ]]; then die 'Non-loopback restore binding requires HTTPS'; fi
	rv=$(jq -er '.current.version | select(test("^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$"))' "$source/deployment.json") || die 'Invalid backup version'
	ri=$(jq -er '.current.image | select(test("^ghcr\\.io/[a-z0-9_.-]+/[a-z0-9_.-]+@sha256:[0-9a-f]{64}$"))' "$source/deployment.json") || die 'Invalid backup image'
	jq -e --arg v "$rv" --arg i "$ri" '.schemaVersion == 1 and .version == $v and .image == $i and .database.postgresMajor == 19' "$source/release-manifest.json" >/dev/null || die 'Backup release metadata mismatch'
	listing=$(mktemp -d)
	MEMORA_RESTORE_STAGE=$listing
	trap '[[ -z ${MEMORA_RESTORE_STAGE:-} ]] || rm -rf -- "$MEMORA_RESTORE_STAGE"' EXIT
	sed -e "s|^APP_PORT=.*|APP_PORT=$port|" -e "s|^APP_ORIGIN=.*|APP_ORIGIN=$origin|" -e "s|^APP_BIND_ADDRESS=.*|APP_BIND_ADDRESS=$bind|" "$source/.env" >"$listing/restore.env"
	validate_env "$listing/restore.env"
	if [[ -z $trusted_stage ]]; then
		[[ $(wc -c <"$source/release.tar.gz") -le 52428800 ]] || die 'Backup release archive exceeds compressed size limit'
		if ! gzip -cd "$source/release.tar.gz" | head -c 20971521 >"$listing/release.tar"; then die 'Backup release archive exceeds limit or is corrupt'; fi
		[[ $(wc -c <"$listing/release.tar") -le 20971520 ]] || die 'Backup release archive exceeds expanded size limit'
		printf '%s\n' .env.production.example backup.sh common.sh compose.yaml doctor.sh init-db.sh lib/common.sh lib/operations.sh lib/release.sh memora restore.sh rollback.sh status.sh update.sh >"$listing/expected"
		tar --quoting-style=escape -tf "$listing/release.tar" | LC_ALL=C sort >"$listing/actual"
		cmp -s "$listing/expected" "$listing/actual" || die 'Unsafe backup release archive'
		[[ $(tar --quoting-style=escape -tvf "$listing/release.tar" | cut -c1 | LC_ALL=C sort -u) == '-' ]] || die 'Unsafe backup release member type'
	else
		[[ -d $trusted_stage && ! -L $trusted_stage && -d $trusted_stage/lib && ! -L $trusted_stage/lib ]] || die 'Invalid verified release staging directory'
		for f in memora compose.yaml .env.production.example init-db.sh common.sh update.sh rollback.sh backup.sh restore.sh status.sh doctor.sh lib/common.sh lib/release.sh lib/operations.sh; do
			[[ -f $trusted_stage/$f && ! -L $trusted_stage/$f ]] || die 'Missing verified release tooling'
		done
	fi
	docker pull "$ri" >/dev/null
	rp=memora$(openssl rand -hex 6)
	volume=${rp}_postgres-data
	[[ -z $(docker volume ls -q --filter "name=^${volume}$") ]] || die 'Restore volume already exists'
	mkdir -m 700 "$target"
	mkdir -m 700 "$target/state" "$target/releases" "$target/bin" "$target/backups"
	mkdir -m 700 "$target/releases/$rv"
	exec 8>"$target/state/lock"
	flock -n 8 || die 'Restore target is locked'
	if [[ -n $trusted_stage ]]; then
		mkdir "$target/releases/$rv/lib"
		for f in memora compose.yaml .env.production.example init-db.sh common.sh update.sh rollback.sh backup.sh restore.sh status.sh doctor.sh lib/common.sh lib/release.sh lib/operations.sh; do cp "$trusted_stage/$f" "$target/releases/$rv/$f"; done
	else
		tar -xf "$listing/release.tar" -C "$target/releases/$rv" --no-same-owner --no-same-permissions
	fi
	chmod 755 "$target/releases/$rv/init-db.sh"
	cp "$source/release-manifest.json" "$target/releases/$rv/release-manifest.json"
	cp "$listing/restore.env" "$target/.env"
	chmod 600 "$target/.env"
	cp "$target/releases/$rv/memora" "$target/bin/memora"
	chmod 700 "$target/bin/memora" "$target/releases/$rv/memora"
	ROOT=$target
	current=$rv
	image=$ri
	project=$rp
	atomic_json "$ROOT/state/pending.json" --arg v "$rv" '{operation:"restore",target:$v,phase:"restoring"}'
	atomic_json "$ROOT/state/deployment.json" --arg v "$rv" --arg i "$ri" --arg p "$rp" --arg vol "$volume" '{schemaVersion:1,project:$p,volume:$vol,current:{version:$v,image:$i},previous:null}'
	compose config --quiet
	compose up -d --wait postgres
	[[ $(compose exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]] || die 'Restore target database is not empty'
	compose exec -T postgres pg_restore -U memora_admin -d memora --no-owner --role=memora_app --single-transaction --exit-on-error <"$source/database.dump"
	compose run --rm --no-deps app node scripts/db-migrate.mjs --check
	compose up -d --wait app
	rm "$ROOT/state/pending.json"
	ROOT=$old_root
	current=$old_current
	image=$old_image
	project=$old_project
	rm -rf -- "$listing"
	MEMORA_RESTORE_STAGE=
	trap - EXIT
	printf 'Restored into %s\n' "$target"
}
producer() {
	[[ $# -ge 2 && $# -le 3 ]] || die 'Usage: memora producer create ID [read,publish,notify] | revoke ID'
	case $1 in create)
		[[ $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$ && $2 != owner ]] || die 'Invalid producer ID'
		[[ $# == 2 || $3 =~ ^(read|publish|notify)(,(read|publish|notify))*$ ]] || die 'Invalid scopes'
		;;
	revoke) [[ $# == 2 && $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$ && $2 != owner ]] || die 'Invalid producer ID' ;; *) die 'Invalid producer action' ;; esac
	compose run --rm --no-deps app node scripts/credentials.mjs "$@"
}
uninstall() {
	if [[ $# == 0 ]]; then
		compose down
		printf '%s\n' 'Containers removed; configuration, backups and database volume retained.'
		return
	fi
	[[ $# == 2 && $1 == --purge && $2 == --confirm ]] || die 'Purge requires --purge --confirm'
	require_safe
	[[ $ROOT == /* && $ROOT != / && ! -L $ROOT && -O $ROOT ]] || die 'Unsafe installation root'
	local expected volume_labels entry
	expected=${project}_postgres-data
	[[ $(jq -r .volume "$ROOT/state/deployment.json") == "$expected" ]] || die 'Recorded volume does not match project'
	volume_labels=$(docker volume inspect "$expected" --format '{{ index .Labels "com.docker.compose.project" }}:{{ index .Labels "com.docker.compose.volume" }}') || die 'Cannot inspect owned volume'
	[[ $volume_labels == "$project:postgres-data" ]] || die 'Volume ownership does not match installation'
	for entry in "$ROOT"/* "$ROOT"/.[!.]* "$ROOT"/..?*; do
		[[ -e $entry || -L $entry ]] || continue
		case ${entry##*/} in .env | bin | state | releases | backups | owner-password.txt) ;; *) die 'Unexpected installation contents; purge refused' ;; esac
		[[ ! -L $entry ]] || die 'Symlink in installation root; purge refused'
	done
	compose down --volumes --remove-orphans
	docker volume inspect "$expected" >/dev/null 2>&1 && die 'Volume removal failed'
	rm -rf -- "${ROOT:?}/bin" "${ROOT:?}/state" "${ROOT:?}/releases" "${ROOT:?}/backups"
	rm -f -- "$ROOT/.env" "$ROOT/owner-password.txt"
	rmdir "$ROOT" || die 'Installation directory could not be removed'
	printf '%s\n' 'Installation and its database volume were removed.'
}

adopt_legacy() {
	local target=$1 release=$2 manifest=$3 source=$4 legacy_project=$5 version image_ref env_file app_id pg_id info old_image binding host_ip host_port volume server_num
	local key value admin='' app_password='' owner='' origin='' pub='' priv='' subject='' checkpoint checkpoint_work phase metadata source_part component ledger expected count env_tmp claim
	[[ $source == /* && -d $source/deploy && ! -L $source && ! -L $source/deploy ]] || die 'Invalid legacy source directory'
	source_part=
	IFS=/ read -r -a components <<<"${source#/}"
	for component in "${components[@]}"; do
		source_part="$source_part/$component"
		[[ ! -L $source_part ]] || die 'Legacy source path contains a symlink'
	done
	[[ -O $source ]] || die 'Legacy source directory is not owned by this user'
	[[ ! -L $source/.deploy-state ]] || die 'Unsafe legacy lock directory'
	if [[ ! -e $source/.deploy-state ]]; then mkdir -m 700 "$source/.deploy-state"; fi
	[[ -d $source/.deploy-state && -O $source/.deploy-state && ! -L $source/.deploy-state/adopt-$legacy_project.lock ]] || die 'Unsafe legacy lock path'
	exec 8>"$source/.deploy-state/adopt-$legacy_project.lock"
	flock -n 8 || die 'Another adoption is using this legacy project'
	env_file=$source/deploy/.env.production
	[[ -f $env_file && ! -L $env_file && -f $source/deploy/compose.yaml && ! -L $source/deploy/compose.yaml && -f $source/deploy/init-db.sh && ! -L $source/deploy/init-db.sh ]] || die 'Legacy deployment files missing or unsafe'
	version=$(jq -er .version "$manifest")
	image_ref=$(jq -er .image "$manifest")
	[[ $target == /* && $target != / && $target != *'/../'* && $target != */.. && $target != *'/./'* && $target != */. && $target != *'//'* ]] || die 'Invalid legacy installation target'
	source_part=
	IFS=/ read -r -a components <<<"${target#/}"
	for component in "${components[@]}"; do
		source_part="$source_part/$component"
		[[ ! -L $source_part ]] || die 'Legacy installation target contains a symlink'
	done
	claim="$source/.deploy-state/adopt-$legacy_project.json"
	[[ ! -L $claim ]] || die 'Unsafe legacy adoption claim'
	if [[ -e $claim ]]; then
		[[ -f $claim && -O $claim ]] || die 'Unsafe legacy adoption claim'
		jq -e --arg t "$target" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" '.target == $t and .version == $v and .image == $i and .project == $p' "$claim" >/dev/null || die 'Legacy project is claimed by another installation; resume the original target'
	fi
	if [[ -e $target ]]; then
		[[ -d $target && -O $target && -z $(find "$target" -type l -print -quit) ]] || die 'Unsafe legacy installation target'
		if [[ -n $(ls -A "$target") ]]; then
			if [[ -f $target/state/pending.json ]]; then
				jq -e --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" '.operation == "legacy-adoption" and .target == $v and .image == $i and .project == $p' "$target/state/pending.json" >/dev/null || die 'Refusing foreign installation destination'
			elif [[ -f $target/state/deployment.json ]]; then
				jq -e --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" '.current.version == $v and .current.image == $i and .legacy.project == $p' "$target/state/deployment.json" >/dev/null || die 'Refusing foreign installation destination'
			else die 'Refusing foreign installation destination'; fi
		fi
	fi
	ROOT=$target
	export ROOT
	if [[ -e $ROOT && ! -f $ROOT/state/pending.json && ! -f $ROOT/state/deployment.json && -n $(ls -A "$ROOT") ]]; then die 'Refusing existing installation destination'; fi
	prepare_root
	lock
	if [[ ! -e $claim ]]; then
		atomic_json "$claim" --arg t "$target" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" '{schemaVersion:1,target:$t,version:$v,image:$i,project:$p}'
	fi
	trap '[[ -z ${MEMORA_OPERATION_TMP:-} ]] || rm -f -- "$MEMORA_OPERATION_TMP"' EXIT
	if [[ -f $ROOT/state/deployment.json && ! -f $ROOT/state/pending.json ]]; then
		load_state
		[[ $current == "$version" && $image == "$image_ref" && $(jq -r '.legacy.project // ""' "$ROOT/state/deployment.json") == "$legacy_project" ]] || die 'Existing managed installation differs from legacy request'
		compose up -d --wait
		print_ready
		return
	fi
	if [[ -f $ROOT/state/pending.json ]]; then
		jq -e --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" '.operation == "legacy-adoption" and .target == $v and .image == $i and .project == $p and (.phase == "checkpoint" or .phase == "migrating")' "$ROOT/state/pending.json" >/dev/null || die 'Another installation operation needs recovery'
		phase=$(jq -r .phase "$ROOT/state/pending.json")
	else
		phase=checkpoint
		atomic_json "$ROOT/state/pending.json" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" '{operation:"legacy-adoption",target:$v,image:$i,project:$p,phase:"checkpoint",checkpoint:"",legacyImage:""}'
	fi
	if [[ $phase == checkpoint && -f $ROOT/state/pending.json ]]; then
		checkpoint="$ROOT/backups/legacy-$legacy_project"
		if [[ -d $checkpoint && ! -L $checkpoint && -f $checkpoint/checksums.sha256 ]] && (cd "$checkpoint" && sha256sum database.dump legacy-image.tar legacy.env compose.yaml init-db.sh metadata.json | cmp -s checksums.sha256 -); then
			old_image=$(jq -er .legacyImage "$ROOT/state/pending.json")
			atomic_json "$ROOT/state/pending.json" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" --arg checkpoint "$checkpoint" --arg old "$old_image" '{operation:"legacy-adoption",target:$v,image:$i,project:$p,phase:"migrating",checkpoint:$checkpoint,legacyImage:$old}'
			phase=migrating
		fi
	fi
	if [[ $phase == checkpoint ]]; then
		# Parse only the legacy format's fixed keys; never evaluate its dotenv file.
		while IFS='=' read -r key value || [[ -n $key ]]; do
			[[ -n $key && $key != \#* ]] || continue
			case $key in
			POSTGRES_ADMIN_PASSWORD) admin=$value ;; APP_DB_PASSWORD) app_password=$value ;;
			OWNER_PASSWORD_HASH) owner=$value ;; APP_ORIGIN) origin=$value ;;
			VAPID_PUBLIC_KEY) pub=$value ;; VAPID_PRIVATE_KEY) priv=$value ;; VAPID_SUBJECT) subject=$value ;;
			*) die 'Unsupported legacy environment key' ;;
			esac
		done <"$env_file"
		for key in POSTGRES_ADMIN_PASSWORD APP_DB_PASSWORD OWNER_PASSWORD_HASH APP_ORIGIN; do [[ $(grep -c "^$key=" "$env_file") == 1 ]] || die 'Missing or duplicate legacy configuration key'; done
		for key in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT; do [[ $(grep -c "^$key=" "$env_file" || :) -le 1 ]] || die 'Duplicate legacy configuration key'; done
		if [[ $owner == \'*\' && ${#owner} -gt 1 ]]; then owner=${owner:1:${#owner}-2}; fi
		app_id=$(docker ps -aq --filter "label=com.docker.compose.project=$legacy_project" --filter 'label=com.docker.compose.service=app')
		pg_id=$(docker ps -aq --filter "label=com.docker.compose.project=$legacy_project" --filter 'label=com.docker.compose.service=postgres')
		[[ $app_id =~ ^[a-f0-9]{12,64}$ && $pg_id =~ ^[a-f0-9]{12,64}$ ]] || die 'Expected one app and one PostgreSQL container in the legacy project'
		info=$(docker inspect "$app_id")
		[[ $(jq -r '.[0].Config.Labels["com.docker.compose.project.working_dir"] // ""' <<<"$info") == "$source/deploy" && $(jq -r '.[0].Config.Labels["com.docker.compose.project.config_files"] // ""' <<<"$info") == "$source/deploy/compose.yaml" ]] || die 'Legacy app is managed by a different Compose source'
		old_image=$(jq -er '.[0].Image | select(test("^sha256:[a-f0-9]{64}$"))' <<<"$info") || die 'Invalid legacy local image ID'
		[[ $(jq -r '.[0].Config.Env[] | select(startswith("OWNER_PASSWORD_HASH=")) | ltrimstr("OWNER_PASSWORD_HASH=")' <<<"$info") == "$owner" ]] || die 'Legacy owner configuration differs from running app'
		[[ $(jq -r '.[0].Config.Env[] | select(startswith("APP_ORIGIN=")) | ltrimstr("APP_ORIGIN=")' <<<"$info") == "$origin" ]] || die 'Legacy origin differs from running app'
		[[ $(jq -r '.[0].Config.Env[] | select(startswith("VAPID_PUBLIC_KEY=")) | ltrimstr("VAPID_PUBLIC_KEY=")' <<<"$info") == "$pub" && $(jq -r '.[0].Config.Env[] | select(startswith("VAPID_PRIVATE_KEY=")) | ltrimstr("VAPID_PRIVATE_KEY=")' <<<"$info") == "$priv" && $(jq -r '.[0].Config.Env[] | select(startswith("VAPID_SUBJECT=")) | ltrimstr("VAPID_SUBJECT=")' <<<"$info") == "$subject" ]] || die 'Legacy push configuration differs from running app'
		[[ $(jq -r '.[0].Config.Env[] | select(startswith("DATABASE_URL=")) | ltrimstr("DATABASE_URL=")' <<<"$info") == "postgres://memora_app:$app_password@postgres:5432/memora" ]] || die 'Legacy app database configuration differs'
		binding=$(jq -er '.[0].HostConfig.PortBindings["3000/tcp"] | select(length == 1) | .[0] | [.HostIp,.HostPort] | join(" ")' <<<"$info") || die 'Cannot determine legacy app binding'
		read -r host_ip host_port <<<"$binding"
		[[ $host_ip =~ ^[0-9a-fA-F:.]+$ && $host_port =~ ^[0-9]{1,5}$ ]] && ((10#$host_port > 0 && 10#$host_port <= 65535)) || die 'Invalid legacy app binding'
		info=$(docker inspect "$pg_id")
		[[ $(jq -r '.[0].Config.Labels["com.docker.compose.project.working_dir"] // ""' <<<"$info") == "$source/deploy" && $(jq -r '.[0].Config.Labels["com.docker.compose.project.config_files"] // ""' <<<"$info") == "$source/deploy/compose.yaml" ]] || die 'Legacy PostgreSQL is managed by a different Compose source'
		[[ $(jq -r '.[0].Config.Env[] | select(startswith("POSTGRES_PASSWORD=")) | ltrimstr("POSTGRES_PASSWORD=")' <<<"$info") == "$admin" && $(jq -r '.[0].Config.Env[] | select(startswith("APP_DB_PASSWORD=")) | ltrimstr("APP_DB_PASSWORD=")' <<<"$info") == "$app_password" ]] || die 'Legacy PostgreSQL configuration differs'
		volume=$(jq -er '[.[0].Mounts[] | select(.Destination == "/var/lib/postgresql" and .Type == "volume") | .Name] | select(length == 1) | .[0]' <<<"$info") || die 'Cannot identify legacy PostgreSQL volume'
		[[ $volume == "${legacy_project}_postgres-data" ]] || die 'Legacy PostgreSQL volume identity mismatch'
		[[ $(docker volume inspect "$volume" --format '{{ index .Labels "com.docker.compose.project" }}:{{ index .Labels "com.docker.compose.volume" }}') == "$legacy_project:postgres-data" ]] || die 'Legacy PostgreSQL volume ownership mismatch'
		server_num=$(docker exec "$pg_id" psql -U memora_admin -d memora -Atc 'SHOW server_version_num')
		[[ $server_num =~ ^[0-9]+$ ]] && ((server_num >= 190000 && server_num < 200000)) || die 'Legacy PostgreSQL must be version 19'
		ledger=$(docker exec "$pg_id" psql -U memora_admin -d memora -Atc 'SELECT name FROM schema_migrations ORDER BY name') || die 'Cannot inspect legacy migration ledger'
		count=$(printf '%s\n' "$ledger" | awk 'NF { n++ } END { print n+0 }')
		((count > 0)) || die 'Legacy migration ledger is empty'
		expected=$(jq -r '.database.migrations[]' "$manifest" | head -n "$count")
		[[ $ledger == "$expected" ]] || die 'Legacy migration ledger is incompatible with target release'
		mkdir -p "$ROOT/releases/$version" "$ROOT/bin" "$ROOT/backups"
		chmod 700 "$ROOT/backups"
		env_tmp=$(mktemp "$ROOT/.env.XXXXXX")
		MEMORA_OPERATION_TMP=$env_tmp
		printf 'POSTGRES_ADMIN_PASSWORD=%s\nAPP_DB_PASSWORD=%s\nOWNER_PASSWORD_HASH=%s\nAPP_ORIGIN=%s\nAPP_BIND_ADDRESS=%s\nAPP_PORT=%s\nVAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\nVAPID_SUBJECT=%s\n' "$admin" "$app_password" "$owner" "$origin" "$host_ip" "$host_port" "$pub" "$priv" "$subject" >"$env_tmp"
		validate_env "$env_tmp"
		chmod 600 "$env_tmp"
		mv "$env_tmp" "$ROOT/.env"
		MEMORA_OPERATION_TMP=
		cp -R "$release/." "$ROOT/releases/$version/"
		chmod 755 "$ROOT/releases/$version/init-db.sh"
		cp "$manifest" "$ROOT/releases/$version/release-manifest.json"
		cp "$release/memora" "$ROOT/bin/memora"
		chmod 700 "$ROOT/bin/memora" "$ROOT/releases/$version/memora"
		docker pull "$image_ref" >/dev/null
		project=$legacy_project
		current=$version
		image=$image_ref
		compose config --quiet || die 'Candidate Compose configuration is invalid'
		checkpoint="$ROOT/backups/legacy-$legacy_project"
		[[ ! -e $checkpoint && ! -L $checkpoint ]] || die 'Legacy checkpoint already exists without a completed journal'
		checkpoint_work="$ROOT/backups/.legacy-$legacy_project.pending"
		[[ ! -L $checkpoint_work ]] || die 'Unsafe legacy checkpoint staging path'
		if [[ -d $checkpoint_work ]]; then rm -rf -- "$checkpoint_work"; fi
		atomic_json "$ROOT/state/pending.json" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" --arg checkpoint "$checkpoint" --arg old "$old_image" '{operation:"legacy-adoption",target:$v,image:$i,project:$p,phase:"checkpoint",checkpoint:$checkpoint,legacyImage:$old}'
		docker stop "$app_id" >/dev/null || die 'Could not stop legacy app before checkpoint'
		mkdir -m 700 "$checkpoint_work"
		if ! docker exec "$pg_id" pg_dump -U memora_admin -d memora -Fc >"$checkpoint_work/database.dump" || [[ ! -s $checkpoint_work/database.dump ]]; then die 'Legacy checkpoint failed; application remains stopped'; fi
		docker exec -i "$pg_id" pg_restore --list <"$checkpoint_work/database.dump" >/dev/null || die 'Legacy checkpoint verification failed; application remains stopped'
		docker image save -o "$checkpoint_work/legacy-image.tar" "$old_image" || die 'Legacy image export failed; application remains stopped'
		cp "$env_file" "$checkpoint_work/legacy.env"
		cp "$source/deploy/compose.yaml" "$checkpoint_work/compose.yaml"
		cp "$source/deploy/init-db.sh" "$checkpoint_work/init-db.sh"
		atomic_json "$checkpoint_work/metadata.json" --arg project "$legacy_project" --arg volume "$volume" --arg image "$old_image" '{schemaVersion:1,project:$project,volume:$volume,image:$image,postgresMajor:19}'
		(cd "$checkpoint_work" && sha256sum database.dump legacy-image.tar legacy.env compose.yaml init-db.sh metadata.json >checksums.sha256)
		chmod 600 "$checkpoint_work"/*
		mv "$checkpoint_work" "$checkpoint"
		atomic_json "$ROOT/state/pending.json" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" --arg checkpoint "$checkpoint" --arg old "$old_image" '{operation:"legacy-adoption",target:$v,image:$i,project:$p,phase:"migrating",checkpoint:$checkpoint,legacyImage:$old}'
	fi
	checkpoint=$(jq -er .checkpoint "$ROOT/state/pending.json")
	old_image=$(jq -er .legacyImage "$ROOT/state/pending.json")
	[[ $checkpoint == "$ROOT/backups/legacy-$legacy_project" && -d $checkpoint && ! -L $checkpoint && $old_image =~ ^sha256:[a-f0-9]{64}$ ]] || die 'Invalid legacy checkpoint'
	(cd "$checkpoint" && sha256sum database.dump legacy-image.tar legacy.env compose.yaml init-db.sh metadata.json | cmp -s checksums.sha256 -) || die 'Legacy checkpoint integrity check failed'
	volume=${legacy_project}_postgres-data
	pg_id=$(docker ps -aq --filter "label=com.docker.compose.project=$legacy_project" --filter 'label=com.docker.compose.service=postgres')
	[[ $pg_id =~ ^[a-f0-9]{12,64}$ ]] || die 'Legacy PostgreSQL container is missing or ambiguous'
	app_id=$(docker ps -aq --filter "label=com.docker.compose.project=$legacy_project" --filter 'label=com.docker.compose.service=app')
	[[ $app_id =~ ^[a-f0-9]{12,64}$ ]] || die 'Legacy application container is missing or ambiguous'
	info=$(docker inspect "$app_id")
	source_part=$(jq -r '.[0].Config.Labels["com.docker.compose.project.working_dir"] // ""' <<<"$info")
	component=$(jq -r '.[0].Config.Labels["com.docker.compose.project.config_files"] // ""' <<<"$info")
	[[ ($source_part == "$source/deploy" && $component == "$source/deploy/compose.yaml") || ($source_part == "$ROOT/releases/$version" && $component == "$ROOT/releases/$version/compose.yaml") ]] || die 'Application Compose source changed during adoption'
	info=$(docker inspect "$pg_id")
	source_part=$(jq -r '.[0].Config.Labels["com.docker.compose.project.working_dir"] // ""' <<<"$info")
	component=$(jq -r '.[0].Config.Labels["com.docker.compose.project.config_files"] // ""' <<<"$info")
	[[ ($source_part == "$source/deploy" && $component == "$source/deploy/compose.yaml") || ($source_part == "$ROOT/releases/$version" && $component == "$ROOT/releases/$version/compose.yaml") ]] || die 'PostgreSQL Compose source changed during adoption'
	[[ $(jq -r '[.[0].Mounts[] | select(.Destination == "/var/lib/postgresql" and .Type == "volume") | .Name] | if length == 1 then .[0] else "" end' <<<"$info") == "$volume" ]] || die 'Legacy PostgreSQL volume changed during adoption'
	[[ $(docker volume inspect "$volume" --format '{{ index .Labels "com.docker.compose.project" }}:{{ index .Labels "com.docker.compose.volume" }}') == "$legacy_project:postgres-data" ]] || die 'Legacy PostgreSQL volume ownership changed'
	server_num=$(docker exec "$pg_id" psql -U memora_admin -d memora -Atc 'SHOW server_version_num')
	[[ $server_num =~ ^[0-9]+$ ]] && ((server_num >= 190000 && server_num < 200000)) || die 'Legacy PostgreSQL must be version 19'
	metadata=$(jq -n --arg p "$legacy_project" --arg vol "$volume" --arg old "$old_image" --arg checkpoint "$checkpoint" '{project:$p,volume:$vol,image:$old,checkpoint:$checkpoint}')
	atomic_json "$ROOT/state/deployment.json" --arg v "$version" --arg i "$image_ref" --arg p "$legacy_project" --arg vol "$volume" --argjson legacy "$metadata" '{schemaVersion:1,project:$p,volume:$vol,current:{version:$v,image:$i},previous:null,legacy:$legacy}'
	load_state
	compose config --quiet
	compose up -d --wait postgres
	compose run --rm --no-deps app node scripts/db-migrate.mjs || die 'Legacy migration failed; application remains stopped and checkpoint retained'
	compose run --rm --no-deps app node scripts/db-migrate.mjs --check || die 'Legacy schema check failed; application remains stopped and checkpoint retained'
	if ! compose up -d --wait app; then
		compose stop app || :
		die 'Legacy migration readiness failed; checkpoint retained'
	fi
	rm "$ROOT/state/pending.json"
	printf 'Legacy project %s adopted; checkpoint: %s\n' "$legacy_project" "$checkpoint"
	print_ready
}

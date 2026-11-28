#!/usr/bin/env bash
# Candidate selection deliberately changes Compose globals only in subshells.
# shellcheck disable=SC2030,SC2031
set -euo pipefail
valid_version() { [[ $1 =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; }
version_compare() {
	valid_version "$1" && valid_version "$2" || return 1
	local left right i
	local -a a b
	IFS=. read -r -a a <<<"${1#v}"
	IFS=. read -r -a b <<<"${2#v}"
	for i in 0 1 2; do
		left=${a[$i]} right=${b[$i]}
		if ((${#left} > ${#right})); then
			echo 1
			return
		fi
		if ((${#left} < ${#right})); then
			echo -1
			return
		fi
		if [[ $left > $right ]]; then
			echo 1
			return
		fi
		if [[ $left < $right ]]; then
			echo -1
			return
		fi
	done
	echo 0
}
check_upgrade_policy() {
	local installed=$1 target=$2 minimum=$3
	[[ $(version_compare "$target" "$installed") == 1 ]] || return 1
	if [[ $minimum != null ]]; then
		[[ $(version_compare "$installed" "$minimum") != -1 ]] || return 1
	fi
}
inventory_extends() {
	jq -e --slurpfile prior "$1" '.database.migrations as $next | $prior[0].database.migrations as $old | ($old | type == "array" and length > 0) and ($next | type == "array") and ($next[0:($old | length)] == $old)' "$2" >/dev/null
}
preflight_update() {
	local prior=$1 candidate=$2 target=$3 target_image=$4 available database_bytes
	available=$(df -Pk "$ROOT" | awk 'NR == 2 {print $4}') || return 1
	[[ $available =~ ^[0-9]+$ ]] || return 1
	database_bytes=$(compose exec -T postgres psql -U memora_admin -d memora -Atc 'SELECT pg_database_size(current_database())') || return 1
	[[ $database_bytes =~ ^[0-9]+$ ]] || return 1
	awk -v available="$available" -v db="$database_bytes" 'BEGIN {exit !(available * 1024 >= db + 2147483648)}' || return 1
	inventory_extends "$prior" "$candidate" || return 1
	compose run --rm --no-deps app node scripts/db-migrate.mjs --check >/dev/null || return 1
	(
		current=$target image=$target_image
		compose config --quiet
	) || return 1
}
validate_release_manifest() {
	local file=$1 version=$2 repo=$3
	jq -e --arg v "$version" --arg r "$repo" '
    .schemaVersion == 1 and .version == $v and .repository == $r and .channel == "stable" and
    (.commit | type == "string" and test("^[0-9a-f]{40}$")) and
    (.image | type == "string" and startswith("ghcr.io/" + ($r | ascii_downcase) + "@sha256:") and test("^ghcr\\.io/[a-z0-9_.-]+/[a-z0-9_.-]+@sha256:[0-9a-f]{64}$")) and
    .architectures == ["amd64", "arm64"] and .bundle.name == "memora-deploy.tar.gz" and .bundle.version == 1 and
    (.bundle.sha256 | type == "string" and test("^[0-9a-f]{64}$")) and .database.postgresMajor == 19 and
    (.database.migrations | type == "array" and length > 0 and length == (unique | length) and . == sort and all(.[]; type == "string" and test("^[0-9]{3}_[a-z0-9_]+\\.sql$"))) and
    (.database.rollbackCompatibleFrom | type == "array" and length == (unique | length) and all(.[]; type == "string" and test("^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$"))) and
    (.minimumUpgradeVersion == null or (.minimumUpgradeVersion | type == "string" and test("^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$")))' "$file" >/dev/null
}
verify_bundle() (
	local archive=$1 expected=$2 destination=$3 actual listing types work size expanded
	[[ -f $archive && ! -L $archive && ! -e $destination && $expected =~ ^[0-9a-f]{64}$ ]] || return 1
	(($(wc -c <"$archive") <= 52428800)) || return 1
	actual=$(sha256sum "$archive") || return 1
	[[ ${actual%% *} == "$expected" ]] || return 1
	work=$(mktemp -d "${TMPDIR:-/tmp}/memora-archive.XXXXXXXX") || return 1
	# Capture the private path before the local scope ends.
	# shellcheck disable=SC2064
	trap "rm -rf -- $(printf '%q' "$work")" EXIT
	# Bound the gzip stream before allowing tar to inspect or extract it.
	if ! gzip -dc "$archive" | head -c 22020097 >"$work/bundle.tar"; then return 1; fi
	size=$(wc -c <"$work/bundle.tar")
	((size <= 22020096)) || return 1
	archive_tar() {
		if tar --version 2>/dev/null | head -1 | grep -q 'GNU tar'; then tar --quoting-style=escape "$@"; else tar "$@"; fi
	}
	listing=$(archive_tar -tf "$work/bundle.tar" | LC_ALL=C sort) || return 1
	[[ $listing == $'.env.production.example\nbackup.sh\ncommon.sh\ncompose.yaml\ndoctor.sh\ninit-db.sh\nlib/common.sh\nlib/operations.sh\nlib/release.sh\nmemora\nrestore.sh\nrollback.sh\nstatus.sh\nupdate.sh' ]] || return 1
	types=$(archive_tar -tvf "$work/bundle.tar" | cut -c1 | LC_ALL=C sort -u) || return 1
	[[ $types == '-' ]] || return 1
	expanded=$(tar -xOf "$work/bundle.tar" | wc -c) || return 1
	((expanded <= 20971520)) || return 1
	mkdir -m 700 "$destination" || return 1
	tar -xf "$work/bundle.tar" -C "$destination" --no-same-owner --no-same-permissions || return 1
	chmod u+x "$destination/memora" "$destination/"*.sh
	chmod 755 "$destination/init-db.sh"
)
release_repository() {
	local repository manifest
	manifest=$ROOT/releases/$current/release-manifest.json
	[[ -f $manifest && ! -L $manifest && ! -L $ROOT/releases/$current ]] || return 1
	repository=$(jq -er '.repository | strings' "$ROOT/releases/$current/release-manifest.json") || return 1
	[[ $repository =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && $repository != *..* ]] || return 1
	validate_release_manifest "$manifest" "$current" "$repository" || return 1
	jq -e --arg image "$image" '.image == $image' "$manifest" >/dev/null || return 1
	printf '%s\n' "$repository"
}
release_download() {
	local url=$1 destination=$2 final
	final=$(curl -q --fail --silent --show-error --proto '=https' --proto-redir '=https' --location --max-redirs 5 --max-time 120 --max-filesize 52428800 --write-out '%{url_effective}' "$url" -o "$destination") || return 1
	[[ $final =~ ^https://(github\.com|release-assets\.githubusercontent\.com|objects\.githubusercontent\.com)/ ]] || return 1
}
discover_release() {
	local repo=$1 installed=$2 file=$3 page candidate best found=0
	best=$installed
	for page in {1..10}; do
		curl -q --fail --silent --show-error --proto '=https' --max-time 30 --max-filesize 5242880 -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$repo/releases?per_page=100&page=$page" -o "$file" || return 1
		jq -e 'type == "array"' "$file" >/dev/null || return 1
		while IFS= read -r candidate; do
			if valid_version "$candidate" && [[ $(version_compare "$candidate" "$best") == 1 ]]; then
				best=$candidate
				found=1
			fi
		done < <(jq -r '.[] | select(.draft == false and .prerelease == false and ([.assets[].name] | index("release-manifest.json") != null and index("memora-deploy.tar.gz") != null)) | .tag_name' "$file")
		[[ $(jq 'length' "$file") == 100 ]] || break
	done
	[[ $page != 10 || $(jq 'length' "$file") != 100 ]] || return 1
	if ((found)); then
		printf '%s\n' "$best" || true
	fi
}
write_update_journal() {
	local target=$1 target_image=$2 phase=$3 checkpoint=$4
	# jq variables are expanded by jq, not the shell.
	# shellcheck disable=SC2016
	atomic_json "$ROOT/state/pending.json" --arg target "$target" --arg image "$target_image" --arg phase "$phase" --arg checkpoint "$checkpoint" '{operation:"update",target:$target,image:$image,phase:$phase,checkpoint:$checkpoint}'
}
candidate_failed() {
	local message=$1
	if ! compose stop app; then
		die "$message; stopping the candidate failed; manual intervention required"
	fi
	die "$message; candidate stopped; recovery required"
}
candidate_ready() {
	compose run --rm --no-deps app node scripts/db-migrate.mjs --check || candidate_failed 'Candidate ledger check failed'
	compose up -d --wait app || candidate_failed 'Candidate failed readiness'
}
ensure_release_image() {
	local reference=$1 pending=$2
	docker pull "$reference" >/dev/null && return 0
	[[ $pending == yes ]] && docker image inspect "$reference" >/dev/null 2>&1
}
valid_update_checkpoint() {
	local path=$1 name file
	[[ $path == "$ROOT/backups/"* ]] || return 1
	name=${path#"$ROOT/backups/"}
	[[ $name =~ ^[A-Za-z0-9._-]+$ && $name != *..* && -d $path && ! -L $path ]] || return 1
	for file in database.dump .env deployment.json release-manifest.json release.tar.gz checksums.sha256; do
		[[ -f $path/$file && ! -L $path/$file ]] || return 1
	done
	(cd "$path" && sha256sum database.dump .env deployment.json release-manifest.json release.tar.gz | cmp -s checksums.sha256 -)
}
update_command() (
	local target='' assets='' repo stage manifest bundle target_image minimum phase checkpoint='' old_current pending_target saved_manifest
	if [[ ${1:-} == --help ]]; then
		printf '%s\n' 'Usage: memora update [--check | VERSION [--assets-dir PATH]]'
		return
	fi
	repo=$(release_repository) || die 'Invalid installed release source'
	if [[ -e $ROOT/state/pending.json || -L $ROOT/state/pending.json ]]; then
		[[ -f $ROOT/state/pending.json && ! -L $ROOT/state/pending.json ]] || die 'Invalid pending journal'
	fi
	stage=$(mktemp -d "$ROOT/state/.release.XXXXXXXX") || die 'Cannot create release staging directory'
	# Capture the private path before the local scope ends.
	# shellcheck disable=SC2064
	trap "rm -rf -- $(printf '%q' "$stage")" EXIT
	trap 'exit 130' INT
	trap 'exit 143' TERM
	if [[ ${1:-} == --check ]]; then
		[[ $# == 1 ]] || die 'Invalid update arguments'
		require_safe
		target=$(discover_release "$repo" "$current" "$stage/releases.json") || die 'Release discovery unavailable'
		if [[ -n $target ]]; then printf 'Published stable release: %s\n' "$target"; else echo 'No newer stable release found'; fi
		return
	fi
	if [[ $# -gt 0 && $1 != --assets-dir ]]; then
		target=$1
		shift
	fi
	if [[ $# -gt 0 ]]; then
		[[ $# == 2 && $1 == --assets-dir ]] || die 'Invalid update arguments'
		assets=$2
	fi
	[[ -n $target ]] || target=$(discover_release "$repo" "$current" "$stage/releases.json") || die 'Release discovery unavailable'
	if [[ $target == "$current" && -e $ROOT/state/pending.json ]]; then
		jq -e --arg target "$target" --arg image "$image" '.operation == "update" and .target == $target and .image == $image and .phase == "ready"' "$ROOT/state/pending.json" >/dev/null || die 'An interrupted operation requires recovery'
		checkpoint=$(jq -er '.checkpoint | strings' "$ROOT/state/pending.json") || die 'Missing update checkpoint'
		valid_update_checkpoint "$checkpoint" || die 'Invalid update checkpoint'
		candidate_ready
		rm "$ROOT/state/pending.json"
		echo 'Completed interrupted update'
		return
	fi
	if [[ -z $target || $target == "$current" ]]; then
		[[ ! -e $ROOT/state/pending.json ]] || die 'An interrupted operation requires recovery'
		echo 'Already on the selected release'
		return
	fi
	valid_version "$target" || die 'Invalid target version'
	if [[ -e $ROOT/state/pending.json ]]; then
		pending_target=$(jq -er 'select(.operation == "update") | .target' "$ROOT/state/pending.json") || die 'Another operation requires recovery'
		[[ $pending_target == "$target" ]] || die 'Resume the same update target first'
	fi
	manifest=$stage/release-manifest.json bundle=$stage/memora-deploy.tar.gz
	if [[ -n $assets ]]; then
		[[ -f $assets/release-manifest.json && ! -L $assets/release-manifest.json && -f $assets/memora-deploy.tar.gz && ! -L $assets/memora-deploy.tar.gz ]] || die 'Release assets missing'
		(($(wc -c <"$assets/release-manifest.json") <= 1048576 && $(wc -c <"$assets/memora-deploy.tar.gz") <= 52428800)) || die 'Release assets exceed size limits'
		cp -- "$assets/release-manifest.json" "$manifest"
		cp -- "$assets/memora-deploy.tar.gz" "$bundle"
	else
		release_download "https://github.com/$repo/releases/download/$target/release-manifest.json" "$manifest" || die 'Cannot obtain release manifest'
		release_download "https://github.com/$repo/releases/download/$target/memora-deploy.tar.gz" "$bundle" || die 'Cannot obtain release bundle'
	fi
	validate_release_manifest "$manifest" "$target" "$repo" || die 'Invalid release manifest'
	minimum=$(jq -r .minimumUpgradeVersion "$manifest")
	check_upgrade_policy "$current" "$target" "$minimum" || die 'Release is older or requires a newer installed version'
	target_image=$(jq -r .image "$manifest")
	verify_bundle "$bundle" "$(jq -r .bundle.sha256 "$manifest")" "$stage/bundle" || die 'Invalid release bundle'
	if [[ -e $ROOT/state/pending.json ]]; then pending_target=yes; else pending_target=no; fi
	ensure_release_image "$target_image" "$pending_target" || die 'Cannot pull release image'
	cp "$manifest" "$stage/bundle/release-manifest.json"
	if [[ -e $ROOT/releases/$target ]]; then
		[[ -d $ROOT/releases/$target && ! -L $ROOT/releases/$target ]] || die 'Invalid staged release path'
		[[ -z $(find "$ROOT/releases/$target" -type l -print -quit) ]] || die 'Staged release contains a symlink'
		[[ $(cd "$ROOT/releases/$target" && find . -type f -print | LC_ALL=C sort) == "$(cd "$stage/bundle" && find . -type f -print | LC_ALL=C sort)" ]] || die 'Existing target release has unexpected files'
		while IFS= read -r saved_manifest; do
			if [[ ! -f $ROOT/releases/$target/$saved_manifest || -L $ROOT/releases/$target/$saved_manifest ]] || ! cmp -s "$stage/bundle/$saved_manifest" "$ROOT/releases/$target/$saved_manifest"; then
				die 'Existing target release differs from verified bundle'
			fi
		done < <(cd "$stage/bundle" && find . -type f -print | sed 's|^./||')
	else
		mv "$stage/bundle" "$ROOT/releases/$target"
	fi
	# The database container reads this public script as a different UID.
	chmod 755 "$ROOT/releases/$target/init-db.sh"
	old_current=$current
	if [[ -e $ROOT/state/pending.json ]]; then
		[[ $(jq -r .image "$ROOT/state/pending.json") == "$target_image" ]] || die 'Pending image differs from verified release'
		phase=$(jq -r .phase "$ROOT/state/pending.json")
		checkpoint=$(jq -r '.checkpoint // ""' "$ROOT/state/pending.json")
		[[ $phase == prepared || $phase == stopped || $phase == migrating || $phase == ready ]] || die 'Unknown update phase'
	else
		preflight_update "$ROOT/releases/$current/release-manifest.json" "$ROOT/releases/$target/release-manifest.json" "$target" "$target_image" || die 'Update preflight failed: check disk space, migration history, ledger and candidate Compose configuration'
		phase=prepared
		write_update_journal "$target" "$target_image" "$phase" ''
	fi
	if [[ $phase == prepared ]]; then
		compose stop app || die 'Could not stop application; update remains pending'
		phase=stopped
		write_update_journal "$target" "$target_image" "$phase" ''
	fi
	if [[ $phase == stopped ]]; then
		checkpoint=$(backup) || die 'Backup failed; application remains stopped'
		[[ $checkpoint == "$ROOT/backups/"* && -d $checkpoint && ! -L $checkpoint ]] || die 'Invalid update checkpoint'
		phase=migrating
		write_update_journal "$target" "$target_image" "$phase" "$checkpoint"
	fi
	valid_update_checkpoint "$checkpoint" || die 'Invalid update checkpoint'
	current=$target image=$target_image
	if [[ $phase == migrating ]]; then
		compose stop app || die 'Could not stop candidate before migration; recovery required'
		compose run --rm --no-deps app node scripts/db-migrate.mjs || die 'Migration failed; application remains stopped and checkpoint retained'
		candidate_ready
		phase=ready
		write_update_journal "$target" "$target_image" "$phase" "$checkpoint"
	else
		candidate_ready
	fi
	jq --arg version "$target" --arg image "$target_image" --arg checkpoint "$checkpoint" '.previous = (.current + {checkpoint:$checkpoint}) | .current = {version:$version,image:$image}' "$ROOT/state/deployment.json" >"$stage/state.json"
	chmod 600 "$stage/state.json"
	mv "$stage/state.json" "$ROOT/state/deployment.json"
	rm "$ROOT/state/pending.json"
	printf 'Updated %s to %s\n' "$old_current" "$target"
)
swap_rollback_state() { jq '.current as $old | .current = .previous | .previous = $old' "$1"; }
rollback() {
	local previous previous_image previous_migrations current_migrations original_current original_image stage phase repo
	[[ $# == 0 ]] || die 'Usage: memora rollback'
	if [[ -e $ROOT/state/pending.json || -L $ROOT/state/pending.json ]]; then
		[[ -f $ROOT/state/pending.json && ! -L $ROOT/state/pending.json ]] || die 'Invalid pending journal'
		jq -e '.operation == "rollback" and (.phase == "stopping" or .phase == "ready")' "$ROOT/state/pending.json" >/dev/null || die 'Another operation requires recovery'
		if jq -e --arg target "$current" --arg image "$image" '.target == $target and .image == $image and .phase == "ready"' "$ROOT/state/pending.json" >/dev/null; then
			candidate_ready
			rm "$ROOT/state/pending.json"
			echo 'Completed interrupted rollback'
			return
		fi
	fi
	previous=$(jq -er '.previous.version | strings' "$ROOT/state/deployment.json") || die 'No previous release'
	valid_version "$previous" || die 'Invalid previous release'
	[[ -f $ROOT/releases/$previous/release-manifest.json && ! -L $ROOT/releases/$previous/release-manifest.json ]] || die 'Previous release missing'
	previous_migrations=$(jq -c '.database.migrations' "$ROOT/releases/$previous/release-manifest.json")
	current_migrations=$(jq -c '.database.migrations' "$ROOT/releases/$current/release-manifest.json")
	[[ $previous_migrations == "$current_migrations" && $previous_migrations != null ]] || die 'Rollback refused: migration ledger changed; restore the checkpoint to an isolated installation'
	jq -e --arg previous "$previous" '.database.rollbackCompatibleFrom | index($previous) != null' "$ROOT/releases/$current/release-manifest.json" >/dev/null || die 'Rollback is not declared compatible'
	previous_image=$(jq -er '.previous.image | strings' "$ROOT/state/deployment.json") || die 'Invalid previous image'
	[[ $previous_image =~ ^ghcr\.io/[a-z0-9_.-]+/[a-z0-9_.-]+@sha256:[a-f0-9]{64}$ ]] || die 'Invalid previous image'
	repo=$(release_repository) || die 'Invalid current release identity'
	validate_release_manifest "$ROOT/releases/$previous/release-manifest.json" "$previous" "$repo" || die 'Invalid previous release identity'
	jq -e --arg image "$previous_image" '.image == $image' "$ROOT/releases/$previous/release-manifest.json" >/dev/null || die 'Previous release image does not match state'
	if [[ -e $ROOT/state/pending.json ]]; then
		jq -e --arg target "$previous" --arg image "$previous_image" '.target == $target and .image == $image' "$ROOT/state/pending.json" >/dev/null || die 'Pending rollback targets a different release'
		phase=$(jq -r .phase "$ROOT/state/pending.json")
	else
		phase=stopping
	fi
	docker pull "$previous_image" >/dev/null || die 'Cannot pull previous image'
	original_current=$current original_image=$image
	current=$previous image=$previous_image
	if ! compose run --rm --no-deps app node scripts/db-migrate.mjs --check; then
		if [[ -e $ROOT/state/pending.json ]]; then candidate_failed 'Previous image does not accept the live migration ledger'; fi
		die 'Previous image does not accept the live migration ledger'
	fi
	current=$original_current image=$original_image
	if [[ ! -e $ROOT/state/pending.json ]]; then
		# shellcheck disable=SC2016
		atomic_json "$ROOT/state/pending.json" --arg target "$previous" --arg image "$previous_image" '{operation:"rollback",target:$target,image:$image,phase:"stopping"}'
	fi
	if [[ $phase == stopping ]]; then compose stop app || die 'Could not stop application; recovery required'; fi
	current=$previous image=$previous_image
	compose up -d --wait app || candidate_failed 'Rollback failed readiness'
	# shellcheck disable=SC2016
	atomic_json "$ROOT/state/pending.json" --arg target "$previous" --arg image "$previous_image" '{operation:"rollback",target:$target,image:$image,phase:"ready"}'
	stage=$(mktemp "$ROOT/state/.rollback.XXXXXXXX")
	swap_rollback_state "$ROOT/state/deployment.json" >"$stage"
	chmod 600 "$stage"
	mv "$stage" "$ROOT/state/deployment.json"
	rm "$ROOT/state/pending.json"
	printf 'Rolled back to %s\n' "$previous"
}

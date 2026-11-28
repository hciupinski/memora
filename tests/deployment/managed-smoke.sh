#!/usr/bin/env bash
set -euo pipefail
umask 077
image=${MEMORA_TEST_IMAGE:?Set MEMORA_TEST_IMAGE to a locally built test image}
candidate_image="memora-partial-smoke-$(openssl rand -hex 6):local"
version=v$(node -p 'require("./package.json").version')
read -r candidate_version partial_version < <(node -e 'const v = process.argv[1].match(/^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/); if (!v) process.exit(1); const p=BigInt(v[3]); console.log("v"+v[1]+"."+v[2]+"."+(p+1n)+" v"+v[1]+"."+v[2]+"."+(p+2n))' "$version")
real_docker=$(command -v docker)
temp_base=${TMPDIR:-/tmp}
work=$(mktemp -d "${temp_base%/}/memora-managed.XXXXXXXX")
mkdir "$work/bin"
# Map only the synthetic image reference to the locally built image; all Compose
# operations, PostgreSQL traffic, migrations and health checks remain real.
cat >"$work/bin/docker" <<WRAPPER
#!/usr/bin/env bash
set -euo pipefail
args=()
for arg in "\$@"; do
  if [[ \$arg == ghcr.io/example/memora@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc ]]; then arg='$candidate_image'; elif [[ \$arg == ghcr.io/example/memora@sha256:* ]]; then arg='$image'; fi
  args+=("\$arg")
done
if [[ \${args[0]} == pull && ( \${args[1]} == '$image' || \${args[1]} == '$candidate_image' ) ]]; then exit 0; fi
if [[ \${args[0]} == compose ]]; then
  if [[ " \${args[*]} " == *'/releases/${partial_version}/compose.yaml'* ]]; then export MEMORA_IMAGE='$candidate_image'; else export MEMORA_IMAGE='$image'; fi
  if [[ -f '$work/fail-ready' && " \${args[*]} " == *'/releases/${candidate_version}/compose.yaml'* && " \${args[*]} " == *' up -d --wait app '* ]]; then
    rm -f '$work/fail-ready'; echo 'Synthetic candidate readiness failure' >&2; exit 1
  fi
fi
exec '$real_docker' "\${args[@]}"
WRAPPER
chmod 700 "$work/bin/docker"
export PATH="$work/bin:$PATH"
source_dir=$work/source
target_dir=$work/restored
cleanup() {
	status=$?
	for dir in "$source_dir" "$target_dir"; do
		if [[ -f $dir/state/deployment.json ]]; then
			project=$(jq -er '.project | select(test("^memora[0-9a-f]{12}$"))' "$dir/state/deployment.json") || {
				status=1
				continue
			}
			version=$(jq -er .current.version "$dir/state/deployment.json") || {
				status=1
				continue
			}
			if [[ $status != 0 ]]; then
				MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$dir/.env" -f "$dir/releases/$version/compose.yaml" logs --tail=60 postgres >&2 || :
				MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$dir/.env" -f "$dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT rolname FROM pg_roles WHERE rolname='memora_app'" >&2 || :
			fi
			MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$dir/.env" -f "$dir/releases/$version/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
			if docker volume inspect "${project}_postgres-data" >/dev/null 2>&1; then
				echo 'Disposable volume cleanup failed' >&2
				status=1
			fi
		fi
	done
	docker image rm "$candidate_image" >/dev/null 2>&1 || :
	rm -rf "$work"
	exit "$status"
}
trap cleanup EXIT
port1=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
port2=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
printf '%s\n' '{"spdxVersion":"SPDX-2.3"}' >"$work/sbom.json"
node scripts/release/cli.mjs assets "$work/assets" "$version" 0000000000000000000000000000000000000000 example/memora sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa "$work/sbom.json"
# Build a second complete bundle from an isolated source copy, including an
# explicit rollback-compatible policy. Both synthetic digests map to one local image.
mkdir "$work/next-source"
cp -R deploy scripts migrations package.json release-policy.json "$work/next-source/"
node -e 'const fs=require("fs");const p=process.argv[1];const v=JSON.parse(fs.readFileSync(p));v.version=process.argv[2].slice(1);fs.writeFileSync(p,JSON.stringify(v));' "$work/next-source/package.json" "$candidate_version"
printf '{"minimumUpgradeVersion":"%s","rollbackCompatibleFrom":["%s"]}\n' "$version" "$version" >"$work/next-source/release-policy.json"
(cd "$work/next-source" && node scripts/release/cli.mjs assets "$work/assets-next" "$candidate_version" 1111111111111111111111111111111111111111 example/memora sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb "$work/sbom.json")
printf '%s' 'synthetic smoke password 123' >"$work/password"
printf '%s' '{"password":"synthetic smoke password 123"}' >"$work/login.json"
bash "$work/assets/install.sh" --install-dir "$source_dir" --assets-dir "$work/assets" --bind-address 127.0.0.1 --port "$port1" --origin "http://localhost:$port1" --password-file "$work/password" --non-interactive
curl -fsS -c "$work/cookies" -H "Origin: http://localhost:$port1" -H 'Content-Type: application/json' --data-binary "@$work/login.json" "http://localhost:$port1/api/auth/login" >/dev/null
if [[ ${MEMORA_SMOKE_QUICK:-0} == 1 ]]; then
	[[ $(docker image inspect --format '{{.Architecture}}' "$image") == amd64 ]]
	[[ $(docker run --rm --entrypoint node "$image" -p process.arch) == x64 ]]
	printf '%s' 'synthetic smoke password 123' | docker run --rm -i --entrypoint node "$image" scripts/credentials.mjs password-stdin | grep -Eq '^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$'
	docker run --rm --entrypoint node "$image" scripts/vapid.mjs | grep -q '^VAPID_PUBLIC_KEY='
	curl -fsS "http://localhost:$port1/api/health" | jq -e '.status == "ok"' >/dev/null
	curl -fsS -b "$work/cookies" "http://localhost:$port1/api/auth/session" | jq -e '.authenticated == true' >/dev/null
	echo 'Emulated AMD64 startup, authentication, readiness and credential helpers succeeded.'
	exit 0
fi
cp "$source_dir/.env" "$work/original.env"
cp "$source_dir/state/deployment.json" "$work/original-state.json"
# Re-run the same installer to verify idempotent preservation of secrets and identity.
bash "$work/assets/install.sh" --install-dir "$source_dir" --assets-dir "$work/assets" --bind-address 127.0.0.1 --port "$port1" --origin "http://localhost:$port1" --password-file "$work/password" --non-interactive
cmp -s "$work/original.env" "$source_dir/.env"
[[ $(jq -r .project "$source_dir/state/deployment.json") == "$(jq -r .project "$work/original-state.json")" ]]
[[ $(jq -r .volume "$source_dir/state/deployment.json") == "$(jq -r .volume "$work/original-state.json")" ]]
project=$(jq -r .project "$source_dir/state/deployment.json")
MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$source_dir/.env" -f "$source_dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
INSERT INTO push_subscriptions(endpoint,subscription) VALUES ('https://synthetic.invalid/smoke','{"synthetic":true}');
SQL
"$source_dir/bin/memora" producer create smoke-producer >"$work/producer-token"
token=$(sed -n 's/^Bearer token (shown once): //p' "$work/producer-token")
[[ -n $token ]]
jq 'walk(if type == "string" and . == "reading-list" then "smoke-surface" else . end)' examples/publication.json >"$work/publication.json"
curl -fsS -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -H 'Idempotency-Key: managed-smoke-publication' --data-binary "@$work/publication.json" "http://localhost:$port1/api/v1/surfaces" | jq -e '.surface.id == "smoke-surface"' >/dev/null
check_surface() {
	curl -fsS -H "Authorization: Bearer $token" "http://localhost:$1/api/v1/surfaces/smoke-surface" | jq -e '.surface.id == "smoke-surface" and .surface.revision == 1 and (.surface.components | length > 0)' >/dev/null
}
check_surface "$port1"
# Inject one failed candidate readiness command, then resume the same target.
touch "$work/fail-ready"
if "$source_dir/bin/memora" update "$candidate_version" --assets-dir "$work/assets-next"; then
	echo 'Expected synthetic readiness failure' >&2
	exit 1
fi
jq -e --arg target "$candidate_version" '.operation == "update" and .target == $target and .phase == "migrating"' "$source_dir/state/pending.json" >/dev/null
"$source_dir/bin/memora" update "$candidate_version" --assets-dir "$work/assets-next"
[[ $(jq -r .current.version "$source_dir/state/deployment.json") == "$candidate_version" ]]
"$source_dir/bin/memora" update "$candidate_version" --assets-dir "$work/assets-next" | grep -q 'Already on the selected release'
cmp -s "$work/original.env" "$source_dir/.env"
[[ $(jq -r .volume "$source_dir/state/deployment.json") == "$(jq -r .volume "$work/original-state.json")" ]]
check_surface "$port1"
curl -fsS -b "$work/cookies" "http://localhost:$port1/api/auth/session" | jq -e '.authenticated == true' >/dev/null
# Reject incompatible ledgers before stopping the running candidate.
cp "$source_dir/releases/${candidate_version}/release-manifest.json" "$work/current-manifest.json"
jq '.database.migrations += ["999_synthetic.sql"]' "$work/current-manifest.json" >"$source_dir/releases/${candidate_version}/release-manifest.json"
if "$source_dir/bin/memora" rollback; then
	echo 'Expected incompatible ledger refusal' >&2
	exit 1
fi
curl -fsS "http://localhost:$port1/api/health" >/dev/null
cp "$work/current-manifest.json" "$source_dir/releases/${candidate_version}/release-manifest.json"
"$source_dir/bin/memora" rollback
[[ $(jq -r .current.version "$source_dir/state/deployment.json") == "$version" ]]
cmp -s "$work/original.env" "$source_dir/.env"
[[ $(jq -r .volume "$source_dir/state/deployment.json") == "$(jq -r .volume "$work/original-state.json")" ]]
check_surface "$port1"
curl -fsS -b "$work/cookies" "http://localhost:$port1/api/auth/session" | jq -e '.authenticated == true' >/dev/null
backup=$("$source_dir/bin/memora" backup)
# Simulate a backup whose checksum file was recomputed by an attacker. The
# release manifest remains untouched, while the bundled tooling is untrusted.
hostile_backup="$work/altered-backup"
cp -R "$backup" "$hostile_backup"
mkdir "$work/altered-release"
tar -xzf "$hostile_backup/release.tar.gz" -C "$work/altered-release"
awk '/^services:$/ { print; print "  backup_injected:"; print "    image: example.invalid/never-run:synthetic"; next } { print }' "$work/altered-release/compose.yaml" >"$work/altered-compose"
mv "$work/altered-compose" "$work/altered-release/compose.yaml"
{
	head -n 1 "$work/altered-release/memora"
	printf 'touch %q\n' "$work/backup-script-executed"
	tail -n +2 "$work/altered-release/memora"
} >"$work/altered-launcher"
mv "$work/altered-launcher" "$work/altered-release/memora"
(cd "$work/altered-release" && tar -czf "$hostile_backup/release.tar.gz" memora compose.yaml .env.production.example init-db.sh common.sh update.sh rollback.sh backup.sh restore.sh status.sh doctor.sh lib/common.sh lib/release.sh lib/operations.sh)
(cd "$hostile_backup" && sha256sum database.dump .env deployment.json release-manifest.json release.tar.gz >checksums.sha256)
# Fresh-host bootstrap uses only the copied backup and the verified installer.
# Stop the source project before invoking it, so no source database is available.
"$source_dir/bin/memora" stop
bash "$work/assets/install.sh" --restore-from "$hostile_backup" --install-dir "$target_dir" --assets-dir "$work/assets" --port "$port2"
# Every executable/Compose byte must match the verified downloaded bundle,
# not the independently checksummed backup archive.
for member in memora compose.yaml .env.production.example init-db.sh common.sh update.sh rollback.sh backup.sh restore.sh status.sh doctor.sh lib/common.sh lib/release.sh lib/operations.sh; do
	cmp -s "$source_dir/releases/$version/$member" "$target_dir/releases/$version/$member" || {
		echo "Restored tooling differs from verified release: $member" >&2
		exit 1
	}
done
[[ ! -e $work/backup-script-executed ]]
if grep -q 'backup_injected' "$target_dir/releases/$version/compose.yaml"; then
	echo 'Untrusted backup service was restored' >&2
	exit 1
fi
for key in OWNER_PASSWORD_HASH VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY APP_DB_PASSWORD POSTGRES_ADMIN_PASSWORD; do
	[[ $(sed -n "s/^$key=//p" "$source_dir/.env") == "$(sed -n "s/^$key=//p" "$target_dir/.env")" ]] || {
		echo "$key was not preserved" >&2
		exit 1
	}
done
project=$(jq -r .project "$target_dir/state/deployment.json")
count=$(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$target_dir/.env" -f "$target_dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM credentials WHERE id='smoke-producer'")
[[ $count == 1 ]]
count=$(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$target_dir/.env" -f "$target_dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT (SELECT count(*) FROM surfaces WHERE id='smoke-surface') + (SELECT count(*) FROM push_subscriptions WHERE endpoint='https://synthetic.invalid/smoke')")
[[ $count == 2 ]]
curl -fsS -b "$work/cookies" "http://localhost:$port2/api/auth/session" | jq -e '.authenticated == true' >/dev/null
curl -fsS -H "Origin: http://localhost:$port2" -H 'Content-Type: application/json' --data-binary "@$work/login.json" "http://localhost:$port2/api/auth/login" | jq -e '.authenticated == true' >/dev/null
check_surface "$port2"
"$source_dir/bin/memora" start
[[ $(sed -n "s/^APP_ORIGIN=//p" "$target_dir/.env") == "http://localhost:$port2" ]]
"$target_dir/bin/memora" uninstall --purge --confirm
[[ ! -e $work/backup-script-executed ]]
[[ ! -e $target_dir ]]
curl -fsS -b "$work/cookies" "http://localhost:$port1/api/auth/session" | jq -e '.authenticated == true' >/dev/null
# The derivative image adds one successful expansion followed by an invalid migration.
mkdir "$work/partial-image"
printf 'CREATE TABLE synthetic_expansion (id integer);\n' >"$work/partial-image/003_test_expand.sql"
printf 'THIS IS NOT VALID SQL;\n' >"$work/partial-image/004_test_failure.sql"
chmod 644 "$work/partial-image/003_test_expand.sql" "$work/partial-image/004_test_failure.sql"
printf 'FROM %s\nCOPY 003_test_expand.sql 004_test_failure.sql /app/migrations/\n' "$image" >"$work/partial-image/Dockerfile"
docker build -t "$candidate_image" "$work/partial-image" >/dev/null
cp "$work/partial-image/003_test_expand.sql" "$work/partial-image/004_test_failure.sql" "$work/next-source/migrations/"
node -e 'const fs=require("fs");const p=process.argv[1];const v=JSON.parse(fs.readFileSync(p));v.version=process.argv[2].slice(1);fs.writeFileSync(p,JSON.stringify(v));' "$work/next-source/package.json" "$partial_version"
printf '{"minimumUpgradeVersion":"%s","rollbackCompatibleFrom":[]}\n' "$version" >"$work/next-source/release-policy.json"
(cd "$work/next-source" && node scripts/release/cli.mjs assets "$work/assets-partial" "$partial_version" 2222222222222222222222222222222222222222 example/memora sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc "$work/sbom.json")
if "$source_dir/bin/memora" update "$partial_version" --assets-dir "$work/assets-partial"; then
	echo 'Expected partial migration failure' >&2
	exit 1
fi
jq -e --arg target "$partial_version" '.operation == "update" and .target == $target and .phase == "migrating"' "$source_dir/state/pending.json" >/dev/null
checkpoint=$(jq -er .checkpoint "$source_dir/state/pending.json")
[[ -d $checkpoint && ! -L $checkpoint ]]
project=$(jq -r .project "$source_dir/state/deployment.json")
ledger=$(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$source_dir/.env" -f "$source_dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT string_agg(name,',' ORDER BY name) FROM schema_migrations")
if [[ $ledger != '001_initial.sql,002_surface_ids.sql,003_test_expand.sql' ]]; then
	echo 'Unexpected partial migration ledger' >&2
	exit 1
fi
[[ -z $(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$source_dir/.env" -f "$source_dir/releases/$version/compose.yaml" ps --status running --services app) ]]
"$source_dir/bin/memora" restore --confirm --into "$target_dir" --port "$port2" "$checkpoint"
check_surface "$port2"
curl -fsS -b "$work/cookies" "http://localhost:$port2/api/auth/session" | jq -e '.authenticated == true' >/dev/null
restored_project=$(jq -r .project "$target_dir/state/deployment.json")
restored_ledger=$(MEMORA_IMAGE=$image docker compose --project-name "$restored_project" --env-file "$target_dir/.env" -f "$target_dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT string_agg(name,',' ORDER BY name) FROM schema_migrations")
[[ $restored_ledger == '001_initial.sql,002_surface_ids.sql' ]]
[[ $(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$source_dir/.env" -f "$source_dir/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT string_agg(name,',' ORDER BY name) FROM schema_migrations") == "$ledger" ]]
"$target_dir/bin/memora" uninstall --purge --confirm
printf '%s\n' 'Managed install/retry, simulated readiness failure/resume, update/no-op, incompatible rollback refusal, compatible rollback, authentication and data preservation, backup, isolated restore, partial migration failure and checkpoint recovery, and targeted purge succeeded.'

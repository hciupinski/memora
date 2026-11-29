#!/usr/bin/env bash
# shellcheck disable=SC2016 # Database shell expands its own secret environment.
set -euo pipefail
umask 077
image=${MEMORA_TEST_IMAGE:?Set MEMORA_TEST_IMAGE to a locally built test image}
real_docker=$(command -v docker)
temp_base=${TMPDIR:-/tmp}
work=$(mktemp -d "${temp_base%/}/memora-legacy.XXXXXXXX")
mkdir -p "$work/bin" "$work/legacy/deploy"
cat >"$work/bin/docker" <<WRAPPER
#!/usr/bin/env bash
# shellcheck disable=SC2016 # Database shell expands its own secret environment.
set -euo pipefail
args=()
for arg in "\$@"; do
  if [[ \$arg == ghcr.io/example/memora@sha256:* ]]; then arg='$image'; fi
  args+=("\$arg")
done
if [[ \${args[0]} == pull && \${args[1]} == '$image' ]]; then exit 0; fi
if [[ -f '$work/fail-migration' && " \${args[*]} " == *' scripts/db-migrate.mjs '* ]]; then rm '$work/fail-migration'; exit 1; fi
if [[ \${args[0]} == compose && \${MEMORA_IMAGE:-} == ghcr.io/example/memora@sha256:* ]]; then export MEMORA_IMAGE='$image'; fi
exec '$real_docker' "\${args[@]}"
WRAPPER
chmod 700 "$work/bin/docker"
export PATH="$work/bin:$PATH"
project=memoralegacy$(openssl rand -hex 6)
recovery_project=memorarecovery$(openssl rand -hex 6)
target=$work/managed
cleanup() {
	status=$?
	if [[ -f $target/state/deployment.json ]]; then
		version=$(jq -r .current.version "$target/state/deployment.json")
		MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$target/.env" -f "$target/releases/$version/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
	elif [[ -f $work/legacy/deploy/.env.production ]]; then
		MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$work/legacy/deploy/.env.production" -f "$work/legacy/deploy/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
	fi
	if [[ -f $work/recovery/legacy.env ]]; then
		MEMORA_IMAGE=$image docker compose --project-name "$recovery_project" --env-file "$work/recovery/legacy.env" -f "$work/recovery/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
		if docker volume inspect "${recovery_project}_postgres-data" >/dev/null 2>&1; then
			echo 'Recovery volume cleanup failed' >&2
			status=1
		fi
	fi
	if docker volume inspect "${project}_postgres-data" >/dev/null 2>&1; then
		echo 'Disposable legacy volume cleanup failed' >&2
		status=1
	fi
	rm -rf "$work"
	exit "$status"
}
trap cleanup EXIT
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
sed "s/127.0.0.1:3000:3000/127.0.0.1:$port:3000/" tests/deployment/fixtures/legacy/compose.yaml >"$work/legacy/deploy/compose.yaml"
cp tests/deployment/fixtures/legacy/init-db.sh "$work/legacy/deploy/init-db.sh"
chmod 755 "$work/legacy/deploy/init-db.sh"
printf '%s' 'synthetic legacy password 123' >"$work/password"
hash=$(docker run --rm -i --entrypoint node "$image" scripts/credentials.mjs password-stdin <"$work/password")
vapid=$(docker run --rm --entrypoint node "$image" scripts/vapid.mjs)
pub=$(printf '%s\n' "$vapid" | sed -n 's/^VAPID_PUBLIC_KEY=//p')
priv=$(printf '%s\n' "$vapid" | sed -n 's/^VAPID_PRIVATE_KEY=//p')
printf 'POSTGRES_ADMIN_PASSWORD=%s\nAPP_DB_PASSWORD=%s\nAPP_ORIGIN=http://localhost:%s\nOWNER_PASSWORD_HASH=%s\nVAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\nVAPID_SUBJECT=\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 16)" "$port" "$hash" "$pub" "$priv" >"$work/legacy/deploy/.env.production"
c() { MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$work/legacy/deploy/.env.production" -f "$work/legacy/deploy/compose.yaml" "$@"; }
c up -d --wait postgres
ready=0
for _ in {1..30}; do
	if c exec -T postgres sh -c 'PGPASSWORD="$APP_DB_PASSWORD" psql -h 127.0.0.1 -U memora_app -d memora -Atc "SELECT 1"' >/dev/null 2>&1; then
		ready=1
		break
	fi
	sleep 1
done
[[ $ready == 1 ]] || {
	echo 'Legacy PostgreSQL never became ready for app login' >&2
	exit 1
}
c run --rm --no-deps app node scripts/db-migrate.mjs
c up -d --wait app
[[ $(c port app 3000) == "127.0.0.1:$port" ]] || {
	echo 'Legacy fixture did not bind the selected loopback port' >&2
	exit 1
}
c run --rm --no-deps app node scripts/credentials.mjs create legacy-producer >/dev/null
version=v$(node -p 'require("./package.json").version')
printf '%s\n' '{"spdxVersion":"SPDX-2.3"}' >"$work/sbom.json"
node scripts/release/cli.mjs assets "$work/assets" "$version" 0000000000000000000000000000000000000000 example/memora sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa "$work/sbom.json"
touch "$work/fail-migration"
if bash "$work/assets/install.sh" --install-dir "$target" --assets-dir "$work/assets" --migrate-from "$work/legacy" --project-name "$project" --non-interactive; then
	echo 'Expected injected migration failure' >&2
	exit 1
fi
[[ $(jq -r .phase "$target/state/pending.json") == migrating ]]
if bash "$work/assets/install.sh" --install-dir "$work/interloper" --assets-dir "$work/assets" --migrate-from "$work/legacy" --project-name "$project" --non-interactive; then
	echo 'Second target accepted an interrupted adoption' >&2
	exit 1
fi
[[ $(jq -r .phase "$target/state/pending.json") == migrating ]]
[[ $(docker volume inspect "${project}_postgres-data" --format '{{.Name}}') == "${project}_postgres-data" ]]
bash "$work/assets/install.sh" --install-dir "$target" --assets-dir "$work/assets" --migrate-from "$work/legacy" --project-name "$project" --non-interactive
[[ $(jq -r .project "$target/state/deployment.json") == "$project" ]]
[[ $(jq -r .volume "$target/state/deployment.json") == "${project}_postgres-data" ]]
[[ $(sed -n 's/^APP_PORT=//p' "$target/.env") == "$port" ]]
[[ $(sed -n 's/^APP_ORIGIN=//p' "$target/.env") == "http://localhost:$port" ]]
[[ $(jq -r .legacy.image "$target/state/deployment.json") == "$(docker image inspect "$image" --format '{{.Id}}')" ]]
checkpoint=$(jq -r .legacy.checkpoint "$target/state/deployment.json")
[[ -s $checkpoint/legacy-image.tar && -s $checkpoint/database.dump ]]
count=$(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$target/.env" -f "$target/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM credentials WHERE id='legacy-producer'")
[[ $count == 1 ]]
if bash "$work/assets/install.sh" --install-dir "$work/second" --assets-dir "$work/assets" --migrate-from "$work/legacy" --project-name "$project" --non-interactive; then
	echo 'Second adoption of an already managed project was incorrectly accepted' >&2
	exit 1
fi
[[ $(docker volume inspect "${project}_postgres-data" --format '{{.Name}}') == "${project}_postgres-data" ]]
count=$(MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$target/.env" -f "$target/releases/$version/compose.yaml" exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM credentials WHERE id='legacy-producer'")
[[ $count == 1 ]]
# Exercise the distinct legacy checkpoint recovery layout on a new project.
(cd "$checkpoint" && sha256sum -c checksums.sha256 >/dev/null)
docker image load -i "$checkpoint/legacy-image.tar" >/dev/null
recovery_port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
mkdir "$work/recovery"
sed "s/127.0.0.1:$port:3000/127.0.0.1:$recovery_port:3000/" "$checkpoint/compose.yaml" >"$work/recovery/compose.yaml"
sed "s|^APP_ORIGIN=.*|APP_ORIGIN=http://localhost:$recovery_port|" "$checkpoint/legacy.env" >"$work/recovery/legacy.env"
cp "$checkpoint/init-db.sh" "$work/recovery/init-db.sh"
chmod 755 "$work/recovery/init-db.sh"
old_image=$(jq -r .image "$checkpoint/metadata.json")
r() { MEMORA_IMAGE=$old_image docker compose --project-name "$recovery_project" --env-file "$work/recovery/legacy.env" -f "$work/recovery/compose.yaml" "$@"; }
r up -d --wait postgres
ready=0
for _ in {1..30}; do
	if r exec -T postgres sh -c 'PGPASSWORD="$APP_DB_PASSWORD" psql -h 127.0.0.1 -U memora_app -d memora -Atc "SELECT 1"' >/dev/null 2>&1; then
		ready=1
		break
	fi
	sleep 1
done
[[ $ready == 1 ]]
[[ $(r exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]]
r exec -T postgres pg_restore -U memora_admin -d memora --no-owner --role=memora_app --single-transaction --exit-on-error <"$checkpoint/database.dump"
r run --rm --no-deps app node scripts/db-migrate.mjs --check
r up -d --wait app
printf '%s' '{"password":"synthetic legacy password 123"}' >"$work/login.json"
curl -fsS -H "Origin: http://localhost:$recovery_port" -H 'Content-Type: application/json' --data-binary "@$work/login.json" "http://localhost:$recovery_port/api/auth/login" | jq -e '.authenticated == true' >/dev/null
[[ $(r exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM credentials WHERE id='legacy-producer'") == 1 ]]
printf '%s\n' 'Legacy adoption, interruption recovery, second-target refusal and isolated local-image checkpoint recovery succeeded.'

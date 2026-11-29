#!/usr/bin/env bash
set -euo pipefail
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/memora-smoke.XXXXXXXX")
suffix=$(openssl rand -hex 6)
p1=memorasmokea$suffix
p2=memorasmokeb$suffix
image=${MEMORA_TEST_IMAGE:?Set MEMORA_TEST_IMAGE to a locally built disposable test image}
cleanup() {
	status=$?
	if [[ -f $work/env ]]; then
		MEMORA_IMAGE=$image docker compose --project-name "$p1" --env-file "$work/env" -f "$work/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
		MEMORA_IMAGE=$image docker compose --project-name "$p2" --env-file "$work/env" -f "$work/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
		if docker volume inspect "${p1}_postgres-data" >/dev/null 2>&1 || docker volume inspect "${p2}_postgres-data" >/dev/null 2>&1; then
			echo 'Disposable volume cleanup failed' >&2
			status=1
		fi
	fi
	rm -rf "$work"
	exit "$status"
}
trap cleanup EXIT
cp deploy/compose.yaml deploy/init-db.sh "$work/"
chmod 755 "$work/init-db.sh"
password=$(openssl rand -base64 24)
hash=$(printf '%s' "$password" | docker run --rm -i --entrypoint node "$image" scripts/credentials.mjs password-stdin)
pub=
priv=
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
printf 'POSTGRES_ADMIN_PASSWORD=%s\nAPP_DB_PASSWORD=%s\nOWNER_PASSWORD_HASH=%s\nAPP_ORIGIN=http://localhost:%s\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=%s\nVAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$hash" "$port" "$port" "$pub" "$priv" >"$work/env"
c1() { MEMORA_IMAGE=$image docker compose --project-name "$p1" --env-file "$work/env" -f "$work/compose.yaml" "$@"; }
c2() { MEMORA_IMAGE=$image docker compose --project-name "$p2" --env-file "$work/env" -f "$work/compose.yaml" "$@"; }
c1 up -d --wait postgres
c1 run --rm --no-deps app node scripts/db-migrate.mjs
c1 run --rm --no-deps app node scripts/db-migrate.mjs --check
c1 up -d --wait app
c1 run --rm --no-deps app node scripts/credentials.mjs create smoke-producer >/dev/null
c1 exec -T postgres pg_dump -U memora_admin -d memora -Fc >"$work/database.dump"
c1 exec -T postgres pg_restore --list <"$work/database.dump" >/dev/null
c2 up -d --wait postgres
count=$(c2 exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")
[[ $count == 0 ]]
c2 exec -T postgres pg_restore -U memora_admin -d memora --no-owner --role=memora_app --single-transaction --exit-on-error <"$work/database.dump"
c2 run --rm --no-deps app node scripts/db-migrate.mjs --check
count=$(c2 exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM credentials WHERE id='smoke-producer'")
[[ $count == 1 ]]
[[ $(docker volume inspect "${p1}_postgres-data" --format '{{.Name}}') == "${p1}_postgres-data" ]]
[[ $(docker volume inspect "${p2}_postgres-data" --format '{{.Name}}') == "${p2}_postgres-data" ]]
printf 'Disposable Compose smoke succeeded: migration, app readiness, producer data, dump and isolated restore, exact volume names.\n'

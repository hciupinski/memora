#!/usr/bin/env bash
set -euo pipefail
umask 077
image=${MEMORA_TEST_IMAGE:?Set MEMORA_TEST_IMAGE to a locally built test image}
bootstrap_case=${MEMORA_BOOTSTRAP_CASE:-missing-role}
case $bootstrap_case in missing-role | ownership) ;; *)
	echo 'Invalid bootstrap case' >&2
	exit 1
	;;
esac
real_docker=$(command -v docker)
temp_base=${TMPDIR:-/tmp}
work=$(mktemp -d "${temp_base%/}/memora-bootstrap.XXXXXXXX")
mkdir "$work/bin"
cat >"$work/bin/docker" <<WRAPPER
#!/usr/bin/env bash
set -euo pipefail
args=()
for arg in "\$@"; do if [[ \$arg == ghcr.io/example/memora@sha256:* ]]; then arg='$image'; fi; args+=("\$arg"); done
if [[ \${args[0]} == pull && \${args[1]} == '$image' ]]; then exit 0; fi
if [[ \${args[0]} == compose ]]; then
 export MEMORA_IMAGE='$image'
 if [[ -f '$work/inject' && " \${args[*]} " == *' up -d --wait postgres '* ]]; then
  rm '$work/inject'
  '$real_docker' "\${args[@]}"
  prefix=(); for arg in "\${args[@]}"; do [[ \$arg == up ]] && break; prefix+=("\$arg"); done
  sql='ALTER DATABASE memora OWNER TO memora_admin; ALTER SCHEMA public OWNER TO memora_admin;'
  if [[ '$bootstrap_case' == missing-role ]]; then sql="\$sql DROP ROLE memora_app;"; fi
  '$real_docker' "\${prefix[@]}" exec -T postgres psql -U memora_admin -d memora -v ON_ERROR_STOP=1 -c "\$sql" >/dev/null
  echo 'Injected partial bootstrap' >&2; exit 1
 fi
fi
exec '$real_docker' "\${args[@]}"
WRAPPER
chmod 700 "$work/bin/docker"
export PATH="$work/bin:$PATH"
target=$work/managed
cleanup() {
	status=$?
	if [[ -f $target/state/deployment.json ]]; then
		project=$(jq -er '.project | select(test("^memora[0-9a-f]{12}$"))' "$target/state/deployment.json") || status=1
		version=$(jq -r .current.version "$target/state/deployment.json")
		MEMORA_IMAGE=$image docker compose --project-name "$project" --env-file "$target/.env" -f "$target/releases/$version/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || status=1
		if docker volume inspect "${project}_postgres-data" >/dev/null 2>&1; then status=1; fi
	fi
	rm -rf "$work"
	exit "$status"
}
trap cleanup EXIT
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
version=v$(node -p 'require("./package.json").version')
printf '%s\n' '{"spdxVersion":"SPDX-2.3"}' >"$work/sbom.json"
node scripts/release/cli.mjs assets "$work/assets" "$version" 0000000000000000000000000000000000000000 example/memora sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa "$work/sbom.json"
printf '%s' 'synthetic bootstrap password 123' >"$work/password"
touch "$work/inject"
if bash "$work/assets/install.sh" --install-dir "$target" --assets-dir "$work/assets" --port "$port" --password-file "$work/password" --non-interactive; then
	echo 'Expected injected bootstrap failure' >&2
	exit 1
fi
cp "$target/.env" "$work/initial.env"
cp "$target/state/deployment.json" "$work/initial.json"
bash "$work/assets/install.sh" --install-dir "$target" --assets-dir "$work/assets" --port "$port" --password-file "$work/password" --non-interactive
cmp -s "$work/initial.env" "$target/.env"
[[ $(jq -r .volume "$target/state/deployment.json") == "$(jq -r .volume "$work/initial.json")" ]]
printf '%s\n' "Fresh partial bootstrap ($bootstrap_case) repaired with identical secrets and volume."

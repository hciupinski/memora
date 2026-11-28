#!/usr/bin/env bash
set -euo pipefail
umask 077
source_repo='@MEMORA_RELEASE_SOURCE@'
source_version='@MEMORA_RELEASE_VERSION@'
repo=$source_repo version=$source_version dir=/opt/memora assets='' bind=127.0.0.1 port=3000 origin='' password_file='' subject='' legacy_dir='' legacy_project='' restore_from='' connectivity_set=0 port_set=0 bind_set=0 origin_set=0 dir_set=0
usage() { printf '%s\n' 'Usage: install.sh --version vX.Y.Z --repository OWNER/REPO [--install-dir PATH] [--assets-dir PATH] [--bind-address IP] [--port PORT] [--origin ORIGIN] [--password-file PATH|--password-stdin|--non-interactive] [--vapid-subject SUBJECT] [--migrate-from SOURCE --project-name PROJECT | --restore-from BACKUP --port PORT]'; }
password_stdin=0 non_interactive=0
while (($#)); do
	case "$1" in
	--help | -h)
		usage
		exit 0
		;;
	--password-stdin)
		password_stdin=1
		shift
		;;
	--non-interactive)
		non_interactive=1
		shift
		;;
	--version | --repository | --install-dir | --assets-dir | --bind-address | --port | --origin | --password-file | --vapid-subject | --migrate-from | --project-name | --restore-from)
		(($# >= 2)) || {
			echo 'Missing option value' >&2
			exit 1
		}
		case "$1" in --version) version=$2 ;; --repository) repo=$2 ;; --install-dir)
			dir=$2
			dir_set=1
			;;
		--assets-dir) assets=$2 ;; --bind-address)
			bind=$2
			bind_set=1
			connectivity_set=1
			;;
		--port)
			port=$2
			port_set=1
			connectivity_set=1
			;;
		--origin)
			origin=$2
			origin_set=1
			connectivity_set=1
			;;
		--password-file) password_file=$2 ;; --vapid-subject) subject=$2 ;; --migrate-from) legacy_dir=$2 ;; --project-name) legacy_project=$2 ;; --restore-from) restore_from=$2 ;; esac
		shift 2
		;;
	*)
		echo 'Unknown option' >&2
		exit 1
		;;
	esac
done
if [[ -n $restore_from ]]; then
	[[ $port_set == 1 && $dir_set == 1 ]] || {
		echo 'Offline restore requires an explicit --install-dir and --port' >&2
		exit 1
	}
	[[ $restore_from == /* && -d $restore_from && ! -L $restore_from ]] || {
		echo 'Restore backup must be an existing absolute directory' >&2
		exit 1
	}
	[[ -z $legacy_dir && -z $legacy_project && -z $password_file && $password_stdin == 0 && -z $subject ]] || {
		echo 'Restore preserves credentials and cannot be combined with migration or password options' >&2
		exit 1
	}
fi
if [[ -n $legacy_dir || -n $legacy_project ]]; then
	[[ -n $legacy_dir && -n $legacy_project ]] || {
		echo 'Both --migrate-from and --project-name are required for legacy migration' >&2
		exit 1
	}
	[[ $legacy_dir == /* && -d $legacy_dir && ! -L $legacy_dir ]] || {
		echo 'Legacy source must be an existing absolute directory' >&2
		exit 1
	}
	[[ $legacy_project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || {
		echo 'Invalid legacy project name' >&2
		exit 1
	}
	[[ $connectivity_set == 0 && -z $password_file && $password_stdin == 0 && -z $subject ]] || {
		echo 'Legacy migration preserves connectivity and credentials; do not supply overrides' >&2
		exit 1
	}
fi
if [[ -z $origin ]]; then if [[ $port == 80 ]]; then origin=http://localhost; else origin="http://localhost:$port"; fi; fi
[[ $version =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || {
	echo 'Invalid release version' >&2
	exit 1
}
[[ $repo =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && $repo != *..* ]] || {
	echo 'Invalid repository' >&2
	exit 1
}
if ! { [[ $source_repo == @* || $source_repo == "$repo" ]] && [[ $source_version == @* || $source_version == "$version" ]]; }; then
	echo 'Installer is pinned to a different release' >&2
	exit 1
fi
[[ $dir == /* && $dir != / && $dir != *'/../'* && $dir != */.. && $dir != *'/./'* && $dir != */. && $dir != *'//'* ]] || {
	echo 'Install directory must be an absolute canonical path' >&2
	exit 1
}
path_part=
IFS=/ read -r -a components <<<"${dir#/}"
for component in "${components[@]}"; do
	path_part="$path_part/$component"
	[[ ! -L $path_part ]] || {
		echo 'Install directory path contains a symlink' >&2
		exit 1
	}
done
if [[ -e $dir && ! -f $dir/state/deployment.json && ! -f $dir/state/pending.json && -n $(ls -A "$dir") ]]; then
	echo 'Refusing existing foreign installation destination' >&2
	exit 1
fi
if ! [[ $port =~ ^[1-9][0-9]{0,4}$ ]] || ((10#$port > 65535)); then
	echo 'Invalid port' >&2
	exit 1
fi
[[ $bind =~ ^[A-Za-z0-9:.]+$ && $origin =~ ^(https?)://([a-z0-9.-]+|\[[0-9a-f:]+\])(:([0-9]{1,5}))?$ ]] || {
	echo 'Invalid bind address or origin' >&2
	exit 1
}
origin_scheme=${BASH_REMATCH[1]}
origin_host=${BASH_REMATCH[2]}
origin_port=${BASH_REMATCH[4]}
if [[ -n $origin_port ]]; then
	if ! [[ $origin_port =~ ^[1-9][0-9]{0,4}$ ]] || ((10#$origin_port > 65535)); then
		echo 'Invalid canonical origin port' >&2
		exit 1
	fi
	[[ ! ($origin_scheme == http && $origin_port == 80) && ! ($origin_scheme == https && $origin_port == 443) ]] || {
		echo 'Default origin port must be omitted' >&2
		exit 1
	}
fi
[[ $origin_host != .* && $origin_host != *..* && $origin_host != -* ]] || {
	echo 'Invalid canonical origin host' >&2
	exit 1
}
# Restrict literals to canonical dotted IPv4 and [::1]; other deployments can use a DNS name.
if [[ $origin_host == \[* ]]; then
	[[ $origin_host == '[::1]' ]] || {
		echo 'Origin IPv6 literal must be [::1]; use a DNS name for other hosts' >&2
		exit 1
	}
elif [[ $origin_host =~ ^[0-9.]+$ ]]; then
	[[ $origin_host =~ ^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$ ]] || {
		echo 'Invalid canonical IPv4 origin' >&2
		exit 1
	}
	for octet in "${BASH_REMATCH[@]:1}"; do ((10#$octet <= 255)) || {
		echo 'Invalid canonical IPv4 origin' >&2
		exit 1
	}; done
else
	IFS=. read -r -a labels <<<"$origin_host"
	for label in "${labels[@]}"; do
		[[ ${#label} -le 63 && $label =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || {
			echo 'Invalid canonical origin hostname' >&2
			exit 1
		}
	done
	last_label=${labels[${#labels[@]} - 1]}
	if [[ $last_label =~ ^([0-9]+|0x[0-9a-f]*)$ ]]; then
		echo 'Invalid canonical origin hostname' >&2
		exit 1
	fi
fi
if [[ $bind != 127.0.0.1 && $bind != ::1 && $origin != https://* && (-z $restore_from || $origin_set == 1) ]]; then
	echo 'Non-loopback binding requires HTTPS origin' >&2
	exit 1
fi
if [[ $origin == http://* && ! $origin =~ ^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$ ]]; then
	echo 'HTTP origin requires loopback' >&2
	exit 1
fi
for tool in jq curl openssl flock docker tar gzip sha256sum df ss; do command -v "$tool" >/dev/null || {
	echo "Missing required tool: $tool" >&2
	exit 1
}; done

[[ $(uname -s) == Linux ]] || {
	echo 'Managed installation requires Linux; use the manual Compose path on Docker Desktop' >&2
	exit 1
}
case $(uname -m) in x86_64 | aarch64 | arm64) ;; *)
	echo 'Unsupported CPU architecture; use a 64-bit AMD64 or ARM64 host' >&2
	exit 1
	;;
esac
[[ $(tar --version 2>/dev/null) == *'GNU tar'* ]] || {
	echo 'GNU tar is required' >&2
	exit 1
}
compose_version=$(docker compose version --short 2>/dev/null) || {
	echo 'Docker Compose v2 is required' >&2
	exit 1
}
[[ $compose_version =~ ^v?2\.[0-9]+(\.[0-9]+)?([+-][A-Za-z0-9.-]+)?$ ]] || {
	echo 'Docker Compose v2 is required' >&2
	exit 1
}
docker info >/dev/null 2>&1 || {
	echo 'Docker daemon is unavailable; check Docker access and permissions' >&2
	exit 1
}
engine_version=$(docker version --format '{{.Server.Version}}' 2>/dev/null) || {
	echo 'Cannot determine Docker Engine version' >&2
	exit 1
}
if ! [[ $engine_version =~ ^([0-9]{1,3})\.[0-9]+\.[0-9]+ ]] || ((10#${BASH_REMATCH[1]} < 28)); then
	echo 'Docker Engine 28 or newer is required for loopback port isolation' >&2
	exit 1
fi
[[ -z $password_file || $password_stdin == 0 ]] || {
	echo 'Choose one password input' >&2
	exit 1
}
if [[ ! -f $dir/state/deployment.json && ! -f $dir/state/pending.json ]]; then
	probe=$dir
	while [[ ! -e $probe ]]; do probe=$(dirname -- "$probe"); done
	available=$(df -Pk "$probe" | awk 'NR == 2 {print $4}')
	[[ $available =~ ^[0-9]+$ ]] || {
		echo 'Could not determine free disk space' >&2
		exit 1
	}
	((available >= 2097152)) || {
		echo 'At least 2 GiB free disk space is required' >&2
		exit 1
	}
	sockets=$(ss -H -ltn) || {
		echo 'Could not inspect listening ports' >&2
		exit 1
	}
	if [[ -z $legacy_dir ]] && printf '%s\n' "$sockets" | awk '{print $4}' | grep -Eq "(^|:|\])${port}$"; then
		echo 'Application port is already in use' >&2
		exit 1
	fi
fi
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [[ $password_stdin == 1 ]]; then
	head -c 4097 >"$stage/password"
	[[ $(wc -c <"$stage/password") -le 4096 ]] || {
		echo 'Password input exceeds 4096 bytes' >&2
		exit 1
	}
	password_file=$stage/password
elif [[ -z $restore_from && -z $legacy_dir && -z $password_file && $non_interactive == 0 ]]; then
	[[ -t 0 ]] || {
		echo 'Use --password-stdin, --password-file or --non-interactive when no terminal is available' >&2
		exit 1
	}
	read -r -s -p 'Owner password (blank generates a one-time password): ' owner_password
	printf '\n' >&2
	if [[ -n $owner_password ]]; then
		printf '%s' "$owner_password" >"$stage/password"
		password_file=$stage/password
	fi
	unset owner_password
fi
for file in release-manifest.json memora-deploy.tar.gz; do
	if [[ $file == release-manifest.json ]]; then max_bytes=1048576; else max_bytes=52428800; fi
	if [[ -n $assets ]]; then
		source_file=$assets/$file
		[[ -f $source_file && ! -L $source_file ]] || {
			echo "Release asset must be a regular non-symlink file: $file" >&2
			exit 1
		}
		size=$(wc -c <"$source_file")
		((size <= max_bytes)) || {
			echo "Release asset exceeds size limit: $file" >&2
			exit 1
		}
		cp -- "$source_file" "$stage/$file" || {
			echo "Cannot copy release asset: $file" >&2
			exit 1
		}
	else
		curl -q --fail --silent --show-error --proto '=https' --proto-redir '=https' --location --max-time 120 --max-filesize "$max_bytes" "https://github.com/$repo/releases/download/$version/$file" -o "$stage/$file" || {
			echo "Cannot download release asset: $file" >&2
			exit 1
		}
	fi
	size=$(wc -c <"$stage/$file")
	((size <= max_bytes)) || {
		echo "Release asset exceeds size limit: $file" >&2
		exit 1
	}
done
jq -e --arg v "$version" --arg r "$repo" '
 .schemaVersion == 1 and .version == $v and .repository == $r and .channel == "stable" and
 (.commit | test("^[0-9a-f]{40}$")) and (.image | test("^ghcr\\.io/[a-z0-9_.-]+/[a-z0-9_.-]+@sha256:[0-9a-f]{64}$")) and (.image | startswith("ghcr.io/" + ($r | ascii_downcase) + "@sha256:")) and
 .architectures == ["amd64","arm64"] and .bundle.name == "memora-deploy.tar.gz" and .bundle.version == 1 and
 (.bundle.sha256 | test("^[0-9a-f]{64}$")) and .database.postgresMajor == 19 and
 (.database.migrations | type == "array" and length > 0 and length == (unique | length) and all(.[]; type == "string" and test("^[0-9]{3}_[a-z0-9_]+\\.sql$"))) and
 (.database.rollbackCompatibleFrom | type == "array" and length == (unique | length) and all(.[]; type == "string" and test("^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$"))) and
 (.minimumUpgradeVersion == null or (.minimumUpgradeVersion | test("^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$")))' "$stage/release-manifest.json" >/dev/null || {
	echo 'Invalid release manifest' >&2
	exit 1
}
if [[ -n $restore_from ]]; then
	[[ -f $restore_from/release-manifest.json && ! -L $restore_from/release-manifest.json ]] || {
		echo 'Restore backup release manifest is missing or unsafe' >&2
		exit 1
	}
	cmp -s "$stage/release-manifest.json" "$restore_from/release-manifest.json" || {
		echo 'Restore backup release manifest does not match verified installer release' >&2
		exit 1
	}
fi
expected=$(jq -r .bundle.sha256 "$stage/release-manifest.json")
actual=$(sha256sum "$stage/memora-deploy.tar.gz")
[[ ${actual%% *} == "$expected" ]] || {
	echo 'Bundle checksum mismatch' >&2
	exit 1
}
# Limit gzip expansion before any archive parser reads untrusted metadata.
set +e
gzip -dc "$stage/memora-deploy.tar.gz" | head -c 22020097 >"$stage/bundle.tar"
decompression_status=("${PIPESTATUS[@]}")
set -e
expanded=$(wc -c <"$stage/bundle.tar")
((expanded <= 22020096)) || {
	echo 'Archive expands beyond the 21 MiB limit' >&2
	exit 1
}
((decompression_status[0] == 0 && decompression_status[1] == 0)) || {
	echo 'Invalid or truncated compressed archive' >&2
	exit 1
}
cat >"$stage/expected" <<'LIST'
.env.production.example
backup.sh
common.sh
compose.yaml
doctor.sh
init-db.sh
lib/common.sh
lib/operations.sh
lib/release.sh
memora
restore.sh
rollback.sh
status.sh
update.sh
LIST
tar --quoting-style=escape -tf "$stage/bundle.tar" | LC_ALL=C sort >"$stage/list"
cmp -s "$stage/expected" "$stage/list" || {
	echo 'Unsafe or unexpected archive members' >&2
	exit 1
}
[[ $(tar --quoting-style=escape -tvf "$stage/bundle.tar" | cut -c1 | LC_ALL=C sort -u) == '-' ]] || {
	echo 'Archive contains non-regular members' >&2
	exit 1
}
mkdir "$stage/bundle"
tar -xf "$stage/bundle.tar" -C "$stage/bundle" --no-same-owner --no-same-permissions
chmod u+x "$stage/bundle/memora" "$stage/bundle/"*.sh
if [[ -n $restore_from ]]; then
	set -- --confirm --into "$dir" --port "$port"
	if [[ $origin_set == 1 ]]; then set -- "$@" --origin "$origin"; fi
	if [[ $bind_set == 1 ]]; then set -- "$@" --bind-address "$bind"; fi
	"$stage/bundle/memora" _restore-offline "$@" --verified-manifest "$stage/release-manifest.json" "$restore_from"
	exit
fi
if [[ -n $legacy_dir ]]; then set -- --legacy-dir "$legacy_dir" --legacy-project "$legacy_project"; else set --; fi
"$stage/bundle/memora" _install "$@" --install-dir "$dir" --release-dir "$stage/bundle" --manifest "$stage/release-manifest.json" --bind-address "$bind" --port "$port" --origin "$origin" --password-file "$password_file" --vapid-subject "$subject"

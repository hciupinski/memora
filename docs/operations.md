# Operations

The release repository is `hciupinski/memora` and the container image is `ghcr.io/hciupinski/memora`. Replace `OWNER/REPO` and `vX.Y.Z` in examples with a published release before using them. See [verification](verification.md) for the executed lifecycle checks and their limits.

## Installation and connectivity

Managed installation requires 64-bit AMD64 or ARM64 Linux, Docker Engine 28 or later, Docker Compose v2, Bash, curl, jq, OpenSSL, flock, GNU tar, gzip, sha256sum, df and ss. On Debian or Ubuntu, common distribution package names for the non-Docker tools include `bash`, `curl`, `jq`, `openssl`, `util-linux` (for `flock`), `tar`, `gzip`, `coreutils` (for `sha256sum` and `df`) and `iproute2` (for `ss`). Install a supported Docker Engine and Compose v2 using the host distribution or Docker’s instructions. The current user needs permission to operate Docker and write the installation directory. The default is `/opt/memora`; choose an absolute `--install-dir` if it is not writable. The installer does not elevate privileges. It checks available space and listener state before a new installation.

For example, download `v0.0.1` with `gh release download v0.0.1 --repo hciupinski/memora --pattern "*"` and verify the installer, manifest and bundle **before** executing them, following [release verification](releases.md). After verification, this example uses the downloaded local assets:

```sh
bash install.sh --install-dir /absolute/path/to/memora --assets-dir "$PWD"
```

The generated installer is pinned to its release repository and version. `--repository OWNER/REPO` and `--version vX.Y.Z` must match those embedded values; `--assets-dir` permits verified local release files, including private releases downloaded with `gh`. A private GHCR image also requires Docker authentication, for example using a read-only token through `docker login ghcr.io --password-stdin`.

`--bind-address`, `--port` and `--origin` configure the host binding, host port and canonical browser origin. Defaults are `127.0.0.1`, `3000` and `http://localhost:3000`; a different port changes the default local origin accordingly, with `:80` omitted as the canonical HTTP default. The installer accepts DNS names, canonical dotted IPv4 addresses and `[::1]` as origin hosts; use a DNS name for other IPv6 hosts. Explicit default origin ports `:80` and `:443` are rejected. The application still listens on port 3000 inside its container. PostgreSQL has no published host port. Non-loopback binding requires an HTTPS origin, and HTTP origins are restricted to loopback. The browser must use the exact configured origin, including any non-default port. The administrator is responsible for access controls and external HTTPS; Memora does not install or configure a network provider, DNS, proxy, certificates or firewall. HTTPS and a supported browser context are needed for remote secure cookies and Web Push.

Use one of `--password-file PATH`, `--password-stdin`, or `--non-interactive` for unattended installation. Otherwise an interactive password is requested when a terminal is available; the installer can generate a one-time password when no password is supplied. Record it securely and remove `owner-password.txt` when present. The installer generates independent database credentials and VAPID keys. Optional `--vapid-subject mailto:ADDRESS` or an HTTPS contact URI enables the contact setting; keep the private key secret. See `bash install.sh --help` for the exact options. Never place real credentials in the repository.

## Management, update and recovery

Use the installed path, for example `/absolute/path/to/memora/bin/memora`:

```sh
memora status
memora version
memora doctor
memora logs
memora start                 # also stop and restart
memora producer create producer-id read,publish,notify
memora producer revoke producer-id
memora update --check
memora update vX.Y.Z
memora backup
memora backup --retain 5
memora rollback
```

Here `memora` stands for that installed executable, or a shell alias pointing to it. Producer tokens are shown once; store them securely. A retention count is 1–9999; protected update checkpoints are retained even when older than the requested count.

Update discovery contacts the configured GitHub repository only when requested, ignores draft and prerelease entries, and selects stable versions with release assets. Discovery does not authenticate to the GitHub API; for a private release, download the verified assets using an authorized client and specify an explicit version with `--assets-dir`. An explicit version avoids discovery. The updater validates release metadata, downloads or reads a bundle, checks its contents, pulls the immutable image, checks the current migration ledger, candidate Compose configuration and available disk before stopping the app. Disk preflight requires free space on the installation filesystem at least equal to the database size plus 2 GiB; Docker's storage may be on a different filesystem and needs separate capacity. It stops writers, makes a checkpoint, migrates, checks the new ledger and health, then switches the managed state. Configuration and the database volume are preserved.

If an update is interrupted, consult `memora doctor` and the private `state/pending.json`. Retry the same version; do not start a different update or remove the checkpoint. For offline recovery, provide the same independently verified assets with `memora update vX.Y.Z --assets-dir /absolute/path/to/assets`; a previously cached image at the exact digest can be used if a pull fails. The updater does not automatically reuse an unverified staged bundle. A failed migration or health check can leave the app stopped and the journal and checkpoint in place. A failed candidate-stop operation requires manual intervention.

`memora rollback` is an application rollback only. The current release must explicitly declare the previous release compatible, and both releases and the live database must have the same migration ledger. It pulls the previous immutable image before switching, so registry access is required even when that image is cached. It does not reverse database migrations. If the ledger changed, use a verified pre-upgrade checkpoint to restore an isolated installation instead of starting an older image against the current database. No automatic operation overwrites the active database with old data.

A backup contains a PostgreSQL dump, configuration, release and deployment metadata and checksums. It includes secrets and private application data. Restore only a backup from a trusted source: its checksums detect corruption but do not authenticate its contents, and the managed restore path uses operational files in that backup. Encrypt off-host copies and test restoration. To restore an ordinary managed backup into a **new** directory, project and empty volume on a compatible Docker host:

```sh
memora restore --confirm --into /absolute/new/memora --port 3100 \
  --origin https://new.example.invalid /absolute/path/to/backup-directory
```

The example origin is a placeholder. Omit `--origin` to preserve an existing HTTPS origin, or use the selected localhost port when the original was local HTTP. Restore binds to loopback by default, even if the source bound externally; use `--bind-address ADDRESS` explicitly for another binding and an HTTPS origin. A failed restore may leave its separate target and volume for inspection; do not assume it was removed or overwrite the original. The exact image and PostgreSQL major must be available. Restore preserves database contents, owner and database credentials and VAPID keys; it validates checksums and the migration ledger. Verify the new instance and keep the old volume until recovery is confirmed. Changing origin can require reauthentication and new browser push subscriptions. Transfer backup files securely, and do not treat IndexedDB caches as database backups.

On a replacement Linux host without an existing managed installation, obtain and independently verify the installer and assets for the **same release recorded in the backup**. With that verified asset directory as the current directory, the fresh-host entry point is:

```sh
bash install.sh --assets-dir "$PWD" --restore-from /absolute/path/to/backup-directory \
  --install-dir /absolute/new/memora --port 3100
```

`--origin` and `--bind-address` can be supplied when needed; the default binding is loopback. The installer requires the backup and verified release manifest to match, uses tooling from the independently verified release bundle, and preserves the backup's credentials. The backup data and configuration still need to come from a trusted source; its local checksums do not authenticate them. Do not supply password or legacy migration options. The exact image must be available to Docker. A disposable ARM64 fresh-host-style restore was tested with the source app and database stopped; the source was restarted only after the separate recovery was verified.

For an optional encrypted off-host copy, one approach uses GnuPG installed separately on both hosts. The following example operates on your own trusted backup directory and prompts interactively for a passphrase; it does not put that passphrase in command arguments:

```sh
backup=/absolute/path/to/backup-directory
umask 077
tar -C "$backup" -cf - database.dump .env deployment.json release-manifest.json release.tar.gz checksums.sha256 | \
  gpg --symmetric --cipher-algo AES256 --output memora-backup.tar.gpg
```

Transfer the encrypted file securely and convey the passphrase separately. On the destination, decrypt only a backup from a trusted source into a new private directory. Inspect the archive's member list before extraction; it should contain exactly the six files named above.

```sh
recovered=/absolute/new/private-backup
umask 077
mkdir -m 700 "$recovered"
gpg --decrypt --output "$recovered/backup.tar" memora-backup.tar.gpg
tar -tf "$recovered/backup.tar"
tar -xf "$recovered/backup.tar" -C "$recovered"
rm "$recovered/backup.tar"
(cd "$recovered" && sha256sum -c checksums.sha256)
```

Then use the managed `restore` command or the verified-installer fresh-host path above with `$recovered`. Treat the extracted files as secrets and remove the recovery copy securely when no longer needed. Encryption is optional; key management, safe transfer and backup retention remain the administrator's responsibility.

`memora uninstall` removes the containers and preserves the database volume, configuration and backups. `memora uninstall --purge --confirm` deletes the managed installation and its owned database volume and backups; make and verify an off-host backup first. It refuses unexpected installation contents or mismatched volume ownership.

## Existing source-built installations

The installer exposes `--migrate-from /absolute/source/root --project-name ACTUAL_COMPOSE_PROJECT`, paired with the normal release and destination options. For example, after downloading and independently verifying an unpublished-example release:

```sh
bash install.sh --install-dir /absolute/new/memora --assets-dir "$PWD" \
  --migrate-from /absolute/source/root --project-name ACTUAL_COMPOSE_PROJECT --non-interactive
```

Replace the paths and project name with the existing installation details. It inspects the legacy project, database volume and existing binding, preserves credentials and origin, and checkpoints the old local image and database before adoption. Do not pass new connectivity, password or VAPID overrides when adopting. A local disposable ARM64 adoption smoke test exercised a source-built local image and existing volume, a failed migration and same-target retry, second-target refusal, and separate checkpoint recovery. It used a synthetic registry mapping and Linux-utility shims. Do not migrate important data until this path and an independent recovery have been verified for your installation.

After successful adoption, use the new managed launcher; do not use the legacy deployment scripts against the adopted project. The legacy checkpoint is distinct from a managed backup and cannot be passed to `memora restore`. It contains `legacy-image.tar`, `legacy.env`, `compose.yaml`, `init-db.sh`, a PostgreSQL dump, metadata and checksums. Protect and encrypt transfers of these files. The following recovery procedure uses a **different, empty** project and volume. Keep the original volume intact throughout. It assumes the compatible legacy image and checkpoint are available on a Docker host with Bash, Compose, jq and sha256sum.

```sh
# Replace both absolute paths with a trusted checkpoint and a new private directory.
checkpoint=/absolute/path/to/legacy-checkpoint
recovery=/absolute/path/to/new-legacy-recovery
(cd "$checkpoint" && sha256sum -c checksums.sha256)
docker image load -i "$checkpoint/legacy-image.tar"
legacy_image=$(jq -er .image "$checkpoint/metadata.json")
docker image inspect "$legacy_image" >/dev/null
umask 077
mkdir -m 700 "$recovery"
cp "$checkpoint/compose.yaml" "$checkpoint/init-db.sh" "$checkpoint/legacy.env" "$recovery/"
chmod 755 "$recovery/init-db.sh"
chmod 600 "$recovery/legacy.env"
```

Before continuing, privately edit the copied `compose.yaml` host binding and `legacy.env` `APP_ORIGIN` as needed for the recovery host. Choose an unused loopback port and an origin matching how you will sign in; do not print the environment file. Use a unique project name that is not already in use; the example generates one and refuses an existing volume. The administrator must separately provide any HTTPS access for the selected origin.

```sh
recovery_project="memora-recovery-$(openssl rand -hex 6)"
if docker volume inspect "${recovery_project}_postgres-data" >/dev/null 2>&1; then
  echo 'Recovery volume already exists; stop' >&2; exit 1
fi
legacy_compose() {
  MEMORA_IMAGE="$legacy_image" docker compose --project-name "$recovery_project" \
    --env-file "$recovery/legacy.env" -f "$recovery/compose.yaml" "$@"
}
legacy_compose up -d --wait postgres
# Ensure initial role setup has completed before restoring.
legacy_compose exec -T postgres sh -c 'PGPASSWORD="$APP_DB_PASSWORD" psql -h 127.0.0.1 -U memora_app -d memora -Atc "SELECT 1"' >/dev/null
[ "$(legacy_compose exec -T postgres psql -U memora_admin -d memora -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" = 0 ] || { echo 'Target database is not empty; stop' >&2; exit 1; }
legacy_compose exec -T postgres pg_restore -U memora_admin -d memora \
  --no-owner --role=memora_app --single-transaction --exit-on-error < "$checkpoint/database.dump"
legacy_compose run --rm --no-deps app node -e 'const fs=require("node:fs"); console.log(fs.readdirSync("migrations").filter(n=>n.endsWith(".sql")).sort().join("\n"))' > "$recovery/expected-ledger"
legacy_compose exec -T postgres psql -U memora_admin -d memora -Atc 'SELECT name FROM schema_migrations ORDER BY name' > "$recovery/actual-ledger"
[ -s "$recovery/expected-ledger" ] && cmp -s "$recovery/expected-ledger" "$recovery/actual-ledger" || { echo 'Migration ledger differs; stop' >&2; exit 1; }
legacy_compose up -d --wait app
```

Wait and retry the role-login check if PostgreSQL is still initializing; stop if it never succeeds. The ledger comparison reads migration filenames from the retained image and the restored database without invoking its migration command. Older images may ignore an unrecognized `--check` argument and apply migrations, so do not use that flag unless the image is known to support it. Verify the original owner login, representative surfaces and producer access before changing traffic. Checksums detect corruption; they do not establish who supplied the checkpoint. Never restore into the original database or discard it before recovery is verified.

## Manual Compose on Linux and Docker Desktop

The managed installer requires Linux and GNU/Linux utilities. For Docker Desktop on macOS or Windows, the following manual path uses a Bash-compatible shell, Docker Compose v2, `jq`, OpenSSL and the verified release assets. Windows users can use a suitable Linux shell environment with Docker Desktop integration. The following is an **example**, not a published release. First follow [release verification](releases.md), including attestation verification of the manifest and bundle, in the asset directory. Only extract a bundle you have independently verified.

```sh
umask 077
mkdir -m 700 "$HOME/memora-manual"
tar -xzf memora-deploy.tar.gz -C "$HOME/memora-manual"
export MEMORA_IMAGE="$(jq -er .image release-manifest.json)"
cd "$HOME/memora-manual"
chmod 755 init-db.sh
docker pull "$MEMORA_IMAGE"
read -r -s -p 'Owner password (at least 12 characters): ' owner_password
printf '\n'
owner_hash=$(printf '%s' "$owner_password" | docker run --rm -i --entrypoint node "$MEMORA_IMAGE" scripts/credentials.mjs password-stdin)
unset owner_password
admin_password=$(openssl rand -hex 32)
app_password=$(openssl rand -hex 32)
printf 'POSTGRES_ADMIN_PASSWORD=%s\nAPP_DB_PASSWORD=%s\nOWNER_PASSWORD_HASH=%s\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\n' "$admin_password" "$app_password" "$owner_hash" > .env.production
unset admin_password app_password owner_hash
docker run --rm --entrypoint node "$MEMORA_IMAGE" scripts/vapid.mjs >> .env.production
printf 'VAPID_SUBJECT=\n' >> .env.production
chmod 600 .env.production
unset POSTGRES_ADMIN_PASSWORD APP_DB_PASSWORD OWNER_PASSWORD_HASH APP_ORIGIN APP_BIND_ADDRESS APP_PORT VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
docker compose --project-name memora-manual --env-file .env.production -f compose.yaml config --quiet
docker compose --project-name memora-manual --env-file .env.production -f compose.yaml up -d --wait postgres
docker compose --project-name memora-manual --env-file .env.production -f compose.yaml run --rm --no-deps app node scripts/db-migrate.mjs
docker compose --project-name memora-manual --env-file .env.production -f compose.yaml run --rm --no-deps app node scripts/db-migrate.mjs --check
docker compose --project-name memora-manual --env-file .env.production -f compose.yaml up -d --wait app
```

Open `http://localhost:3000` on the Docker host. Store `.env.production` and the volume securely; this manual path does not create managed CLI state or implement managed updates, backup retention or restore. For later Compose commands, export the same immutable `MEMORA_IMAGE` from the verified manifest. Compose gives shell environment values precedence over the environment file; clear conflicting application and Compose variables before each manual operation. Set an optional VAPID subject in the private environment file before starting if push is required. Docker Desktop uses a VM: check host loopback publishing, file sharing, available disk, data persistence and backups on the target platform. Use Docker Engine 28 or newer for the documented loopback isolation behavior. This manual sequence has not been separately validated on Docker Desktop or Windows.

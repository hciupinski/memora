import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  cpSync,
  existsSync,
  chmodSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';

const installer = resolve('deploy/install.sh');
const cli = resolve('deploy/memora');
function run(command, args, options = {}) {
  return spawnSync('bash', [command, ...args], { encoding: 'utf8', ...options });
}
test('installer rejects malformed version before touching destination', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-installer-'));
  const result = run(installer, [
    '--version',
    'v1.2.3;touch-pwned',
    '--repository',
    'owner/repo',
    '--install-dir',
    join(root, 'install'),
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /version/i);
  assert.throws(() => readFileSync(join(root, 'install')));
});
test('installer refuses a populated foreign destination without altering it', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-foreign-'));
  mkdirSync(join(root, 'install'));
  writeFileSync(join(root, 'install', 'precious'), 'keep');
  const result = run(installer, [
    '--version',
    'v1.2.3',
    '--repository',
    'owner/repo',
    '--install-dir',
    join(root, 'install'),
  ]);
  assert.notEqual(result.status, 0);
  assert.equal(readFileSync(join(root, 'install', 'precious'), 'utf8'), 'keep');
  assert.match(result.stderr, /existing|destination|install/i);
});
test('management help exposes safe recovery commands', () => {
  const result = run(cli, ['--help']);
  assert.equal(result.status, 0);
  for (const word of ['update', 'rollback', 'backup', 'restore', 'uninstall'])
    assert.match(result.stdout, new RegExp(word));
});
test('installer rejects deceptive loopback HTTP origins before Docker access', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-origin-'));
  const result = run(installer, [
    '--version',
    'v1.2.3',
    '--repository',
    'owner/repo',
    '--install-dir',
    join(root, 'install'),
    '--origin',
    'http://localhost.attacker.example',
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /origin|loopback/i);
});
test('compose defaults to loopback and keeps database unexposed', () => {
  const config = readFileSync(resolve('deploy/compose.yaml'), 'utf8');
  assert.match(config, /APP_BIND_ADDRESS/);
  assert.match(config, /APP_PORT/);
  assert.doesNotMatch(config.split('  app:')[0], /ports:/);
});
test('backup creates a private recovery set with configuration and database dump', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-backup-'));
  const bin = join(root, 'mock-bin');
  mkdirSync(bin);
  mkdirSync(join(root, 'state'));
  mkdirSync(join(root, 'releases'));
  mkdirSync(join(root, 'releases', 'v1.2.3'));
  mkdirSync(join(root, 'backups'));
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memoratest',
      volume: 'memoratest_postgres-data',
      current: { version: 'v1.2.3', image },
      previous: null,
    }),
  );
  writeFileSync(
    join(root, '.env'),
    `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`,
  );
  cpSync(resolve('deploy'), join(root, 'releases', 'v1.2.3'), { recursive: true });
  writeFileSync(join(root, 'releases', 'v1.2.3', 'release-manifest.json'), '{}');
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(
    join(bin, 'docker'),
    '#!/bin/sh\ncase "$*" in *pg_dump*) printf fake-dump;; *pg_restore*) cat >/dev/null;; esac\n',
    { mode: 0o755 },
  );
  const checkpoint = join(root, 'backups', '20200101T000000Z-aaaaaaaaaaaa');
  mkdirSync(checkpoint);
  const statePath = join(root, 'state', 'deployment.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  state.previous = { checkpoint };
  writeFileSync(statePath, JSON.stringify(state));
  const result = run(cli, ['backup', '--retain', '1'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MEMORA_INSTALL_DIR: root },
  });
  assert.equal(result.status, 0, result.stderr);
  const backup = result.stdout.trim();
  assert.equal(readFileSync(join(backup, 'database.dump'), 'utf8'), 'fake-dump');
  assert.ok(existsSync(checkpoint), 'retention must preserve previous checkpoint');
  assert.equal(
    readFileSync(join(backup, '.env'), 'utf8'),
    readFileSync(join(root, '.env'), 'utf8'),
  );
  assert.ok(readFileSync(join(backup, 'checksums.sha256'), 'utf8').includes('release.tar.gz'));
  assert.ok(readFileSync(join(backup, 'release.tar.gz')).length > 0);
});
test('stable launcher rejects hostile version before dispatch', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-dispatch-'));
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'state'));
  writeFileSync(join(root, 'bin', 'memora'), readFileSync(cli));
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({ current: { version: '../../outside' } }),
  );
  const result = run(join(root, 'bin', 'memora'), ['status']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid|state/i);
});
test('interrupted install retries without regenerating owner or database secrets', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-retry-'));
  const root = join(base, 'install'),
    bin = join(base, 'bin');
  mkdirSync(bin);
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  const manifest = join(base, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ version: 'v1.2.3', image }));
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(
    join(bin, 'docker'),
    `#!/bin/sh\ncase "$*" in\n *'version --format'*) echo 28.0.0;;\n *'info --format'*) echo amd64;;\n *'volume inspect'*) name="$3"; echo "\${name%_postgres-data}:postgres-data";;\n *psql*) echo '1|0|memora_app|memora_app';;\n *password-stdin*) echo scrypt:${'c'.repeat(32)}:${'d'.repeat(128)};;\n *vapid.mjs*) printf 'VAPID_PUBLIC_KEY=abc\\nVAPID_PRIVATE_KEY=def\\n';;\n *db-migrate.mjs*) if [ ! -e '${base}/ready' ]; then exit 1; fi;;\n esac\n`,
    { mode: 0o755 },
  );
  const release = join(base, 'bundle');
  cpSync(resolve('deploy'), release, { recursive: true });
  chmodSync(join(release, 'init-db.sh'), 0o700);
  const args = [
    '_install',
    '--install-dir',
    root,
    '--release-dir',
    release,
    '--manifest',
    manifest,
    '--bind-address',
    '127.0.0.1',
    '--port',
    '3000',
    '--origin',
    'http://localhost:3000',
    '--password-file',
    '',
    '--vapid-subject',
    '',
  ];
  const options = { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } };
  const first = run(cli, args, options);
  assert.notEqual(first.status, 0);
  assert.notEqual(
    statSync(join(root, 'releases', 'v1.2.3', 'init-db.sh')).mode & 0o004,
    0,
    'PostgreSQL user must be able to read initialization script',
  );
  const env = readFileSync(join(root, '.env'), 'utf8');
  const password = readFileSync(join(root, 'owner-password.txt'), 'utf8');
  writeFileSync(join(base, 'ready'), '');
  const second = run(cli, args, options);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(readFileSync(join(root, '.env'), 'utf8'), env);
  assert.equal(readFileSync(join(root, 'owner-password.txt'), 'utf8'), password);
});
test('default uninstall removes containers without deleting volumes', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-uninstall-'));
  const bin = join(root, 'mock-bin');
  mkdirSync(bin);
  mkdirSync(join(root, 'state'));
  mkdirSync(join(root, 'releases'));
  mkdirSync(join(root, 'releases', 'v1.2.3'));
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memoratest',
      volume: 'memoratest_postgres-data',
      current: { version: 'v1.2.3', image },
      previous: null,
    }),
  );
  writeFileSync(
    join(root, '.env'),
    `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`,
  );
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\nprintf '%s\\n' "$*" > '${root}/docker-args'\n`, {
    mode: 0o755,
  });
  const result = run(cli, ['uninstall'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MEMORA_INSTALL_DIR: root },
  });
  assert.equal(result.status, 0, result.stderr);
  const args = readFileSync(join(root, 'docker-args'), 'utf8');
  assert.match(args, / down/);
  assert.doesNotMatch(args, /--volumes| -v(?:\s|$)/);
  assert.ok(readFileSync(join(root, '.env'), 'utf8').includes('OWNER_PASSWORD_HASH'));
});
test('configuration accepts a safe VAPID contact and rejects shell interpolation', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-config-'));
  const path = join(root, 'env');
  const content = `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=mailto:ops@example.org\n`;
  writeFileSync(path, content);
  const validate = () =>
    spawnSync(
      'bash',
      ['-c', 'source "$1"; validate_env "$2"', 'bash', resolve('deploy/lib/common.sh'), path],
      { encoding: 'utf8' },
    );
  assert.equal(validate().status, 0);
  writeFileSync(path, content.replace('mailto:ops@example.org', '$(touch /tmp/nope)'));
  assert.notEqual(validate().status, 0);
});
test('restore refuses to overwrite an existing destination', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-restore-'));
  const root = join(base, 'source'),
    bin = join(base, 'bin'),
    target = join(base, 'occupied');
  mkdirSync(root);
  mkdirSync(bin);
  mkdirSync(target);
  mkdirSync(join(root, 'state'));
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memoratest',
      volume: 'memoratest_postgres-data',
      current: { version: 'v1.2.3', image },
      previous: null,
    }),
  );
  writeFileSync(
    join(root, '.env'),
    `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`,
  );
  writeFileSync(join(target, 'precious'), 'keep');
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const result = run(
    cli,
    ['restore', '--confirm', '--into', target, '--port', '45678', join(base, 'backup')],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MEMORA_INSTALL_DIR: root } },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /destination|exists/i);
  assert.equal(readFileSync(join(target, 'precious'), 'utf8'), 'keep');
});
test('configuration rejects public HTTP and insecure non-loopback bindings', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-config-'));
  const path = join(root, 'env');
  const content = `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`;
  const validate = () =>
    spawnSync(
      'bash',
      ['-c', 'source "$1"; validate_env "$2"', 'bash', resolve('deploy/lib/common.sh'), path],
      { encoding: 'utf8' },
    );
  writeFileSync(path, content.replace('localhost:3000', 'localhost.evil:3000'));
  assert.notEqual(validate().status, 0);
  writeFileSync(path, content.replace('APP_BIND_ADDRESS=127.0.0.1', 'APP_BIND_ADDRESS=0.0.0.0'));
  assert.notEqual(validate().status, 0);
});
test('purge refuses to run without explicit confirmation', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-purge-'));
  const bin = join(root, 'mock-bin');
  mkdirSync(bin);
  mkdirSync(join(root, 'state'));
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memoratest',
      volume: 'memoratest_postgres-data',
      current: { version: 'v1.2.3', image },
      previous: null,
    }),
  );
  writeFileSync(
    join(root, '.env'),
    `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`,
  );
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const result = run(cli, ['uninstall', '--purge'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MEMORA_INSTALL_DIR: root },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /confirm/i);
  assert.ok(readFileSync(join(root, '.env')));
});
test('backup rejects an invalid retention count before calling Docker', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-retain-'));
  const bin = join(root, 'mock-bin');
  mkdirSync(bin);
  mkdirSync(join(root, 'state'));
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memoratest',
      volume: 'memoratest_postgres-data',
      current: { version: 'v1.2.3', image },
      previous: null,
    }),
  );
  writeFileSync(
    join(root, '.env'),
    `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`,
  );
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const result = run(cli, ['backup', '--retain', '0'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MEMORA_INSTALL_DIR: root },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /retention/i);
});
test('mutating commands reload deployment state after acquiring the operation lock', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-lock-'));
  const bin = join(root, 'mock-bin');
  mkdirSync(bin);
  mkdirSync(join(root, 'state'));
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, 'releases'));
  for (const version of ['v1.2.3', 'v1.2.4'])
    cpSync(resolve('deploy'), join(root, 'releases', version), { recursive: true });
  writeFileSync(join(root, 'bin', 'memora'), readFileSync(cli), { mode: 0o755 });
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  const state = join(root, 'state', 'deployment.json');
  writeFileSync(
    state,
    JSON.stringify({
      project: 'memoratest',
      volume: 'memoratest_postgres-data',
      current: { version: 'v1.2.3', image },
      previous: null,
    }),
  );
  writeFileSync(
    join(root, '.env'),
    `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`,
  );
  writeFileSync(
    join(bin, 'flock'),
    `#!/bin/sh\nif [ "$1" = -n ]; then jq '.current.version="v1.2.4"' '${state}' > '${state}.tmp' && mv '${state}.tmp' '${state}'; fi\nexit 0\n`,
    { mode: 0o755 },
  );
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\nprintf '%s\\n' "$*" > '${root}/docker-args'\n`, {
    mode: 0o755,
  });
  const result = run(join(root, 'bin', 'memora'), ['stop'], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(join(root, 'docker-args'), 'utf8'), /releases\/v1\.2\.4\/compose.yaml/);
});
test('legacy adoption rejects invalid project identity before touching the destination', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-legacy-'));
  const root = join(base, 'managed');
  const manifest = join(base, 'manifest.json');
  writeFileSync(
    manifest,
    JSON.stringify({ version: 'v1.2.3', image: `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}` }),
  );
  const result = run(cli, [
    '_install',
    '--install-dir',
    root,
    '--release-dir',
    resolve('deploy'),
    '--manifest',
    manifest,
    '--bind-address',
    '127.0.0.1',
    '--port',
    '3000',
    '--origin',
    'http://localhost:3000',
    '--password-file',
    '',
    '--vapid-subject',
    '',
    '--legacy-dir',
    base,
    '--legacy-project',
    '../bad',
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /project/i);
  assert.equal(existsSync(root), false);
});
test('installation refuses a symlinked state directory before changing its target', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-state-link-'));
  const root = join(base, 'install');
  const outside = join(base, 'outside');
  const bin = join(base, 'bin');
  mkdirSync(root);
  mkdirSync(outside);
  mkdirSync(bin);
  chmodSync(outside, 0o755);
  symlinkSync(outside, join(root, 'state'));
  writeFileSync(join(outside, 'pending.json'), '{}');
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const manifest = join(base, 'manifest.json');
  writeFileSync(
    manifest,
    JSON.stringify({ version: 'v1.2.3', image: `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}` }),
  );
  const result = run(
    cli,
    [
      '_install',
      '--install-dir',
      root,
      '--release-dir',
      resolve('deploy'),
      '--manifest',
      manifest,
      '--bind-address',
      '127.0.0.1',
      '--port',
      '3000',
      '--origin',
      'http://localhost:3000',
      '--password-file',
      '',
      '--vapid-subject',
      '',
    ],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
  );
  assert.notEqual(result.status, 0);
  assert.equal(statSync(outside).mode & 0o777, 0o755);
});
for (const name of ['.env.tmp', 'owner-password.txt.tmp']) {
  test(`installation refuses a symlinked ${name} without modifying its target`, () => {
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-secret-link-'));
    const root = join(base, 'install');
    const outside = join(base, 'outside');
    const bin = join(base, 'bin');
    mkdirSync(root);
    mkdirSync(join(root, 'state'));
    mkdirSync(bin);
    writeFileSync(outside, 'untouched');
    symlinkSync(outside, join(root, name));
    writeFileSync(join(root, 'state', 'pending.json'), '{}');
    writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const manifest = join(base, 'manifest.json');
    writeFileSync(
      manifest,
      JSON.stringify({ version: 'v1.2.3', image: `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}` }),
    );
    const result = run(
      cli,
      [
        '_install',
        '--install-dir',
        root,
        '--release-dir',
        resolve('deploy'),
        '--manifest',
        manifest,
        '--bind-address',
        '127.0.0.1',
        '--port',
        '3000',
        '--origin',
        'http://localhost:3000',
        '--password-file',
        '',
        '--vapid-subject',
        '',
      ],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
    );
    assert.notEqual(result.status, 0);
    assert.equal(readFileSync(outside, 'utf8'), 'untouched');
  });
}
test('restore rejects oversized expanded archive before creating a destination', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-bomb-'));
  const root = join(base, 'source');
  const backup = join(base, 'backup');
  const bin = join(base, 'bin');
  mkdirSync(root);
  mkdirSync(join(root, 'state'));
  mkdirSync(backup);
  mkdirSync(bin);
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  const state = JSON.stringify({
    project: 'memoratest',
    volume: 'memoratest_postgres-data',
    current: { version: 'v1.2.3', image },
    previous: null,
  });
  const env = `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`;
  writeFileSync(join(root, 'state', 'deployment.json'), state);
  writeFileSync(join(root, '.env'), env);
  const files = {
    'database.dump': Buffer.from('dump'),
    '.env': Buffer.from(env),
    'deployment.json': Buffer.from(state),
    'release-manifest.json': Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        version: 'v1.2.3',
        image,
        database: { postgresMajor: 19 },
      }),
    ),
    'release.tar.gz': gzipSync(Buffer.alloc(20 * 1024 * 1024 + 1)),
  };
  for (const [name, data] of Object.entries(files)) writeFileSync(join(backup, name), data);
  writeFileSync(
    join(backup, 'checksums.sha256'),
    Object.entries(files)
      .map(([name, data]) => `${createHash('sha256').update(data).digest('hex')}  ${name}\n`)
      .join(''),
  );
  const target = join(base, 'target');
  const result = run(cli, ['restore', '--confirm', '--into', target, '--port', '45678', backup], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MEMORA_INSTALL_DIR: root },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /limit|exceeds/i);
  assert.equal(existsSync(target), false);
});
test('fresh pending install repairs a missing app role only when database is empty', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-role-'));
  mkdirSync(join(root, 'state'));
  writeFileSync(
    join(root, 'state', 'pending.json'),
    JSON.stringify({
      operation: 'install',
      target: 'v1.2.3',
      phase: 'initializing',
      project: 'memora123456abcdef',
    }),
  );
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memora123456abcdef',
      volume: 'memora123456abcdef_postgres-data',
      current: { version: 'v1.2.3' },
    }),
  );
  const script = `source "$1"; source "$2"; ROOT="$3"; project=memora123456abcdef; current=v1.2.3; docker() { printf 'memora123456abcdef:postgres-data\\n'; }; compose() { case "$*" in *psql*) printf '0|0|memora_admin|memora_admin\\n';; *10-memora.sh*) printf repaired > "$ROOT/repaired";; esac; }; ensure_initial_role`;
  const result = spawnSync(
    'bash',
    [
      '-c',
      script,
      'bash',
      resolve('deploy/lib/common.sh'),
      resolve('deploy/lib/operations.sh'),
      root,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, 'repaired'), 'utf8'), 'repaired');
});
test('fresh pending install refuses missing role when tables already exist', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-role-'));
  mkdirSync(join(root, 'state'));
  writeFileSync(
    join(root, 'state', 'pending.json'),
    JSON.stringify({
      operation: 'install',
      target: 'v1.2.3',
      phase: 'initializing',
      project: 'memora123456abcdef',
    }),
  );
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memora123456abcdef',
      volume: 'memora123456abcdef_postgres-data',
      current: { version: 'v1.2.3' },
    }),
  );
  const script = `source "$1"; source "$2"; ROOT="$3"; project=memora123456abcdef; current=v1.2.3; docker() { printf 'memora123456abcdef:postgres-data\\n'; }; compose() { case "$*" in *psql*) printf '0|1|memora_admin|memora_admin\\n';; *10-memora.sh*) printf unsafe > "$ROOT/unsafe";; esac; }; ensure_initial_role`;
  const result = spawnSync(
    'bash',
    [
      '-c',
      script,
      'bash',
      resolve('deploy/lib/common.sh'),
      resolve('deploy/lib/operations.sh'),
      root,
    ],
    { encoding: 'utf8' },
  );
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(root, 'unsafe')), false);
});
test(
  'concurrent legacy adoption fails before creating another installation',
  { skip: spawnSync('flock', ['--version']).error ? 'requires real flock' : false },
  async () => {
    const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-concurrent-'));
    const source = join(base, 'source');
    const target = join(base, 'target');
    mkdirSync(source);
    mkdirSync(join(source, 'deploy'));
    mkdirSync(join(source, '.deploy-state'));
    const sentinel = join(base, 'ready');
    const lock = join(source, '.deploy-state', 'adopt-memora.lock');
    const holder = spawn(
      'flock',
      ['-x', lock, 'sh', '-c', 'printf ready > "$1"; read line', 'sh', sentinel],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    try {
      for (let attempt = 0; attempt < 100 && !existsSync(sentinel); attempt++) await delay(20);
      assert.ok(existsSync(sentinel), 'lock holder must start');
      const manifest = join(base, 'manifest.json');
      writeFileSync(
        manifest,
        JSON.stringify({ version: 'v1.2.3', image: `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}` }),
      );
      const result = run(cli, [
        '_install',
        '--install-dir',
        target,
        '--release-dir',
        resolve('deploy'),
        '--manifest',
        manifest,
        '--bind-address',
        '127.0.0.1',
        '--port',
        '3000',
        '--origin',
        'http://localhost:3000',
        '--password-file',
        '',
        '--vapid-subject',
        '',
        '--legacy-dir',
        source,
        '--legacy-project',
        'memora',
      ]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /another adoption/i);
      assert.equal(existsSync(target), false);
    } finally {
      holder.stdin.end('\n');
    }
  },
);
test('Docker inspection and Compose share explicit context and TLS settings without Compose overrides', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-docker-env-'));
  const bin = join(base, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'docker'),
    `#!/bin/sh\nprintf '%s|%s|%s|%s|%s\\n' "\${DOCKER_CONTEXT-unset}" "\${DOCKER_HOST-unset}" "\${DOCKER_TLS_VERIFY-unset}" "\${DOCKER_CERT_PATH-unset}" "\${COMPOSE_PROJECT_NAME-unset}" >> '${base}/observed'\n`,
    { mode: 0o755 },
  );
  const script =
    'source "$1"; ROOT="$2"; current=v1.2.3; project=memora; image=synthetic; docker inspect example; compose ps';
  const result = spawnSync('bash', ['-c', script, 'bash', resolve('deploy/lib/common.sh'), base], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      DOCKER_CONTEXT: 'remote-context',
      DOCKER_HOST: 'tcp://ignored:2376',
      DOCKER_TLS_VERIFY: '1',
      DOCKER_CERT_PATH: '/private/certs',
      COMPOSE_PROJECT_NAME: 'hostile',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(base, 'observed'), 'utf8').trim().split('\n'), [
    'remote-context|tcp://ignored:2376|1|/private/certs|unset',
    'remote-context|tcp://ignored:2376|1|/private/certs|unset',
  ]);
});
test('fresh pending install repairs partial ownership without resetting an existing role password', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-owner-'));
  mkdirSync(join(root, 'state'));
  writeFileSync(
    join(root, 'state', 'pending.json'),
    JSON.stringify({
      operation: 'install',
      target: 'v1.2.3',
      phase: 'initializing',
      project: 'memora123456abcdef',
    }),
  );
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memora123456abcdef',
      volume: 'memora123456abcdef_postgres-data',
      current: { version: 'v1.2.3' },
    }),
  );
  const script = `source "$1"; source "$2"; ROOT="$3"; project=memora123456abcdef; current=v1.2.3; docker() { printf 'memora123456abcdef:postgres-data\\n'; }; compose() { case "$*" in *'pg_roles'*) printf '1|0|memora_admin|memora_admin\\n';; *'ALTER DATABASE'*) printf repaired > "$ROOT/repaired";; *'10-memora.sh'*) printf unsafe > "$ROOT/unsafe";; esac; }; ensure_initial_role`;
  const result = spawnSync(
    'bash',
    [
      '-c',
      script,
      'bash',
      resolve('deploy/lib/common.sh'),
      resolve('deploy/lib/operations.sh'),
      root,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, 'repaired'), 'utf8'), 'repaired');
  assert.equal(existsSync(join(root, 'unsafe')), false);
});
test('offline restore installs verified staged tooling even when backup tooling is replaced', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-offline-'));
  const backup = join(base, 'backup');
  const bin = join(base, 'bin');
  mkdirSync(backup);
  mkdirSync(bin);
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  const state = JSON.stringify({
    project: 'memoraold',
    volume: 'memoraold_postgres-data',
    current: { version: 'v1.2.3', image },
    previous: null,
  });
  const manifest = JSON.stringify({
    schemaVersion: 1,
    version: 'v1.2.3',
    image,
    database: { postgresMajor: 19 },
  });
  const env = `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`;
  const files = {
    'database.dump': Buffer.from('dump'),
    '.env': Buffer.from(env),
    'deployment.json': Buffer.from(state),
    'release-manifest.json': Buffer.from(manifest),
    'release.tar.gz': gzipSync('replaced attacker-controlled tooling'),
  };
  for (const [name, data] of Object.entries(files)) writeFileSync(join(backup, name), data);
  writeFileSync(
    join(backup, 'checksums.sha256'),
    Object.entries(files)
      .map(([name, data]) => `${createHash('sha256').update(data).digest('hex')}  ${name}\n`)
      .join(''),
  );
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\ncase "$*" in *"psql"*) echo 0;; esac\nexit 0\n', {
    mode: 0o755,
  });
  const target = join(base, 'target');
  const result = run(
    cli,
    [
      '_restore-offline',
      '--confirm',
      '--into',
      target,
      '--port',
      '45678',
      '--verified-manifest',
      join(backup, 'release-manifest.json'),
      backup,
    ],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(target, 'releases', 'v1.2.3', 'compose.yaml'), 'utf8'),
    readFileSync(resolve('deploy/compose.yaml'), 'utf8'),
  );
});
test('fresh bootstrap repairs default pg_database_owner schema without resetting credentials', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-pgowner-'));
  mkdirSync(join(root, 'state'));
  writeFileSync(
    join(root, 'state', 'pending.json'),
    JSON.stringify({
      operation: 'install',
      target: 'v1.2.3',
      phase: 'initializing',
      project: 'memora123456abcdef',
    }),
  );
  writeFileSync(
    join(root, 'state', 'deployment.json'),
    JSON.stringify({
      project: 'memora123456abcdef',
      volume: 'memora123456abcdef_postgres-data',
      current: { version: 'v1.2.3' },
    }),
  );
  const script = `source "$1"; source "$2"; ROOT="$3"; project=memora123456abcdef; current=v1.2.3; docker() { printf 'memora123456abcdef:postgres-data\\n'; }; compose() { case "$*" in *'pg_roles'*) printf '1|0|memora_admin|pg_database_owner\\n';; *'ALTER DATABASE'*) printf repaired > "$ROOT/repaired";; *'10-memora.sh'*) printf unsafe > "$ROOT/unsafe";; esac; }; ensure_initial_role`;
  const result = spawnSync(
    'bash',
    [
      '-c',
      script,
      'bash',
      resolve('deploy/lib/common.sh'),
      resolve('deploy/lib/operations.sh'),
      root,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, 'repaired'), 'utf8'), 'repaired');
  assert.equal(existsSync(join(root, 'unsafe')), false);
});
test('legacy adoption does not claim a foreign occupied destination', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-claim-'));
  const source = join(base, 'source');
  const root = join(base, 'foreign');
  const bin = join(base, 'bin');
  mkdirSync(source);
  mkdirSync(join(source, 'deploy'));
  mkdirSync(root);
  mkdirSync(bin);
  for (const name of ['.env.production', 'compose.yaml', 'init-db.sh'])
    writeFileSync(join(source, 'deploy', name), 'fixture');
  writeFileSync(join(root, 'precious'), 'keep');
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const manifest = join(base, 'manifest.json');
  writeFileSync(
    manifest,
    JSON.stringify({ version: 'v1.2.3', image: `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}` }),
  );
  const result = run(
    cli,
    [
      '_install',
      '--install-dir',
      root,
      '--release-dir',
      resolve('deploy'),
      '--manifest',
      manifest,
      '--bind-address',
      '127.0.0.1',
      '--port',
      '3000',
      '--origin',
      'http://localhost:3000',
      '--password-file',
      '',
      '--vapid-subject',
      '',
      '--legacy-dir',
      source,
      '--legacy-project',
      'memora',
    ],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
  );
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(join(source, '.deploy-state', 'adopt-memora.json')), false);
  assert.equal(readFileSync(join(root, 'precious'), 'utf8'), 'keep');
  const next = join(base, 'new-target');
  const retry = run(
    cli,
    [
      '_install',
      '--install-dir',
      next,
      '--release-dir',
      resolve('deploy'),
      '--manifest',
      manifest,
      '--bind-address',
      '127.0.0.1',
      '--port',
      '3000',
      '--origin',
      'http://localhost:3000',
      '--password-file',
      '',
      '--vapid-subject',
      '',
      '--legacy-dir',
      source,
      '--legacy-project',
      'memora',
    ],
    { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
  );
  assert.notEqual(retry.status, 0);
  assert.equal(
    JSON.parse(readFileSync(join(source, '.deploy-state', 'adopt-memora.json'), 'utf8')).target,
    next,
  );
});
test('configuration rejects noncanonical origins', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'memora-canonical-'));
  const path = join(root, 'env');
  const base = `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=ORIGIN\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`;
  for (const origin of [
    'http://localhost:80',
    'https://example.com:443',
    'http://127.000.0.1',
    'https://[:::1]',
    'https://0x7f000001',
    'https://0x',
    'https://example.1',
  ]) {
    writeFileSync(path, base.replace('=ORIGIN', `=${origin}`));
    const result = spawnSync(
      'bash',
      ['-c', 'source "$1"; validate_env "$2"', 'bash', resolve('deploy/lib/common.sh'), path],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0, origin);
  }
});
test('offline restore refuses noncanonical origins before creating target or pulling images', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-origin-restore-'));
  const backup = join(base, 'backup');
  const bin = join(base, 'bin');
  mkdirSync(backup);
  mkdirSync(bin);
  const image = `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}`;
  const state = JSON.stringify({ current: { version: 'v1.2.3', image } });
  const manifest = JSON.stringify({
    schemaVersion: 1,
    version: 'v1.2.3',
    image,
    database: { postgresMajor: 19 },
  });
  const env = `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(64)}\nAPP_DB_PASSWORD=${'b'.repeat(64)}\nOWNER_PASSWORD_HASH=scrypt:${'c'.repeat(32)}:${'d'.repeat(128)}\nAPP_ORIGIN=http://localhost:3000\nAPP_BIND_ADDRESS=127.0.0.1\nAPP_PORT=3000\nVAPID_PUBLIC_KEY=abc\nVAPID_PRIVATE_KEY=def\nVAPID_SUBJECT=\n`;
  const files = {
    'database.dump': Buffer.from('dump'),
    '.env': Buffer.from(env),
    'deployment.json': Buffer.from(state),
    'release-manifest.json': Buffer.from(manifest),
    'release.tar.gz': gzipSync('fixture'),
  };
  for (const [name, data] of Object.entries(files)) writeFileSync(join(backup, name), data);
  writeFileSync(
    join(backup, 'checksums.sha256'),
    Object.entries(files)
      .map(([name, data]) => `${createHash('sha256').update(data).digest('hex')}  ${name}\n`)
      .join(''),
  );
  writeFileSync(
    join(bin, 'docker'),
    `#!/bin/sh\nprintf called > '${base}/docker-called'\nexit 1\n`,
    { mode: 0o755 },
  );
  for (const [index, origin] of [
    'http://localhost:80',
    'https://example.com:443',
    'http://127.000.0.1',
    'https://[:::1]',
    'https://0x7f000001',
    'https://0x',
    'https://example.1',
  ].entries()) {
    const target = join(base, `target-${index}`);
    const result = run(
      cli,
      [
        '_restore-offline',
        '--confirm',
        '--into',
        target,
        '--port',
        '45678',
        '--origin',
        origin,
        '--verified-manifest',
        join(backup, 'release-manifest.json'),
        backup,
      ],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
    );
    assert.notEqual(result.status, 0, origin);
    assert.equal(existsSync(target), false);
    assert.equal(existsSync(join(base, 'docker-called')), false);
  }
});
test('legacy adoption does not claim an unusable destination ancestor', () => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'memora-parent-'));
  const source = join(base, 'source');
  const bin = join(base, 'bin');
  const ancestor = join(base, 'file');
  mkdirSync(source);
  mkdirSync(join(source, 'deploy'));
  mkdirSync(bin);
  for (const name of ['.env.production', 'compose.yaml', 'init-db.sh'])
    writeFileSync(join(source, 'deploy', name), 'fixture');
  writeFileSync(ancestor, 'keep');
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const manifest = join(base, 'manifest.json');
  writeFileSync(
    manifest,
    JSON.stringify({ version: 'v1.2.3', image: `ghcr.io/owner/repo@sha256:${'a'.repeat(64)}` }),
  );
  const invoke = (target) =>
    run(
      cli,
      [
        '_install',
        '--install-dir',
        target,
        '--release-dir',
        resolve('deploy'),
        '--manifest',
        manifest,
        '--bind-address',
        '127.0.0.1',
        '--port',
        '3000',
        '--origin',
        'http://localhost:3000',
        '--password-file',
        '',
        '--vapid-subject',
        '',
        '--legacy-dir',
        source,
        '--legacy-project',
        'memora',
      ],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
    );
  assert.notEqual(invoke(join(ancestor, 'target')).status, 0);
  assert.equal(existsSync(join(source, '.deploy-state', 'adopt-memora.json')), false);
  assert.equal(readFileSync(ancestor, 'utf8'), 'keep');
  const valid = join(base, 'valid');
  assert.notEqual(invoke(valid).status, 0);
  assert.equal(
    JSON.parse(readFileSync(join(source, '.deploy-state', 'adopt-memora.json'), 'utf8')).target,
    valid,
  );
});
test('canonical checker accepts normal DNS and canonical IPv4 origins', () => {
  for (const origin of ['https://example.org', 'https://192.0.2.1', 'http://127.0.0.1:3000']) {
    const result = spawnSync(
      'bash',
      ['-c', 'source "$1"; canonical_origin "$2"', 'bash', resolve('deploy/lib/common.sh'), origin],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, origin);
  }
});

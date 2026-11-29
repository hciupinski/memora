import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  readdirSync,
  truncateSync,
  symlinkSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createArchive } from '../../scripts/release/archive.mjs';
import { bundleFiles } from '../../scripts/release/assets.mjs';

const repo = process.cwd();
function fixture() {
  const root = mkdtempSync(
    `${process.platform === 'darwin' ? '/private/tmp' : '/tmp'}/memora-installer-test-`,
  );
  const bin = `${root}/bin`,
    assets = `${root}/assets`,
    temp = `${root}/temp`,
    dir = `${root}/install`;
  for (const path of [bin, assets, temp]) mkdirSync(path);
  const executable = (name, code) =>
    writeFileSync(`${bin}/${name}`, `#!/bin/bash\n${code}\n`, { mode: 0o755 });
  executable('uname', 'case "$1" in -s) echo Linux;; -m) echo "${TEST_ARCH:-x86_64}";; esac');
  executable('flock', 'exit 0');
  executable('ss', 'printf "%s\\n" "${TEST_SOCKETS:-}"');
  executable(
    'df',
    'printf "Filesystem 1024-blocks Used Available Capacity Mounted\\nx 9999999 0 %s 0%% /\\n" "${TEST_DISK:-9000000}"',
  );
  executable(
    'docker',
    'case "$*" in "compose version --short") echo "${TEST_COMPOSE_VERSION:-2.30.0}";; info) exit "${TEST_DOCKER_INFO:-0}";; version*) echo "${TEST_DOCKER_VERSION:-28.0.0}";; *) exit 0;; esac',
  );
  // The macOS shim adapts GNU options; Linux delegates to GNU tar unchanged.
  const realTar = spawnSync('sh', ['-c', 'command -v tar'], { encoding: 'utf8' }).stdout.trim();
  executable(
    'tar',
    `${process.platform === 'darwin' ? 'if [ "$1" = --version ]; then echo "tar (GNU tar) test shim"; exit; fi\n' : `if [ "$1" = --version ]; then exec ${realTar} "$@"; fi\n`}printf invoked > "$INSTALL_LOG.tar"\n${process.platform === 'darwin' ? 'if [ "$1" = --quoting-style=escape ]; then shift; fi\n' : ''}exec ${realTar} "$@"`,
  );
  const files = bundleFiles.map((name) => ({
    name,
    bytes: Buffer.from(
      name === 'memora' ? '#!/bin/sh\nprintf called > "$INSTALL_LOG"\n' : 'fixture',
    ),
    mode: 0o644,
  }));
  function setBundle(bytes, digest = createHash('sha256').update(bytes).digest('hex')) {
    writeFileSync(`${assets}/memora-deploy.tar.gz`, bytes);
    writeFileSync(
      `${assets}/release-manifest.json`,
      JSON.stringify({
        schemaVersion: 1,
        version: 'v1.0.0',
        channel: 'stable',
        commit: 'a'.repeat(40),
        repository: 'owner/repo',
        image: `ghcr.io/owner/repo@sha256:${'b'.repeat(64)}`,
        architectures: ['amd64', 'arm64'],
        bundle: { name: 'memora-deploy.tar.gz', version: 1, sha256: digest },
        minimumUpgradeVersion: null,
        database: {
          postgresMajor: 19,
          migrations: ['001_initial.sql'],
          rollbackCompatibleFrom: [],
        },
      }),
    );
  }
  setBundle(createArchive(files));
  function run(env = {}, args = [], input = undefined) {
    return spawnSync(
      'bash',
      [
        `${repo}/deploy/install.sh`,
        '--version',
        'v1.0.0',
        '--repository',
        'owner/repo',
        '--install-dir',
        dir,
        '--assets-dir',
        assets,
        '--non-interactive',
        ...args,
      ],
      {
        encoding: 'utf8',
        timeout: 4000,
        input,
        env: {
          ...process.env,
          PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
          TMPDIR: temp,
          INSTALL_LOG: `${root}/called`,
          ...env,
        },
      },
    );
  }
  return {
    root,
    bin,
    assets,
    temp,
    dir,
    files,
    setBundle,
    run,
    close: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('installer preflight rejects unsupported architecture and Compose v1', () => {
  const f = fixture();
  try {
    assert.match(f.run({ TEST_ARCH: 'i386' }).stderr, /architecture/i);
    assert.match(f.run({ TEST_COMPOSE_VERSION: '1.29.0' }).stderr, /compose/i);
    assert.match(f.run({ TEST_DOCKER_VERSION: '27.5.0' }).stderr, /Docker.*28/i);
  } finally {
    f.close();
  }
});

test('preflight fails on missing Docker, unavailable daemon, low disk and occupied port', () => {
  const f = fixture();
  try {
    rmSync(`${f.bin}/docker`);
    symlinkSync('/bin/bash', `${f.bin}/bash`);
    for (const tool of ['jq', 'curl', 'openssl'])
      writeFileSync(`${f.bin}/${tool}`, '#!/bin/bash\nexit 0\n', { mode: 0o755 });
    const result = f.run({ PATH: f.bin });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing required tool: docker/i);
  } finally {
    f.close();
  }
  const g = fixture();
  try {
    assert.match(g.run({ TEST_DOCKER_INFO: '1' }).stderr, /daemon.*unavailable/i);
    assert.match(g.run({ TEST_DISK: '42' }).stderr, /2 GiB/i);
    assert.match(
      g.run({ TEST_SOCKETS: 'LISTEN 0 128 127.0.0.1:3000 0.0.0.0:*' }).stderr,
      /port.*use/i,
    );
  } finally {
    g.close();
  }
});

test('verified local bundle reaches the installer and existing foreign directories are refused', () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readdirSync(f.root).includes('called'), true, JSON.stringify(result));
    assert.equal(readFileSync(`${f.root}/called`, 'utf8'), 'called');
    assert.deepEqual(readdirSync(f.temp), []);
    mkdirSync(f.dir);
    writeFileSync(`${f.dir}/foreign`, 'leave intact');
    const refused = f.run();
    assert.match(refused.stderr, /foreign installation/i);
    assert.equal(readFileSync(`${f.dir}/foreign`, 'utf8'), 'leave intact');
    rmSync(f.dir, { recursive: true });
    assert.equal(f.run().status, 0);
  } finally {
    f.close();
  }
});

test('rejects digest mismatches, unexpected members, traversal, symlinks, duplicates and truncated archives', () => {
  const f = fixture();
  try {
    const valid = createArchive(f.files);
    f.setBundle(valid, '0'.repeat(64));
    assert.match(f.run().stderr, /checksum mismatch/i);
    const badExtra = createArchive([
      ...f.files,
      { name: 'unexpected', bytes: Buffer.from('x'), mode: 0o644 },
    ]);
    const mutateHeader = (name, type) => {
      const bytes = gunzipSync(valid);
      if (name) {
        bytes.fill(0, 0, 100);
        bytes.write(name, 0, 'ascii');
      }
      if (type) bytes.write(type, 156, 'ascii');
      bytes.fill(32, 148, 156);
      const checksum = bytes
        .subarray(0, 512)
        .reduce((sum, byte) => sum + byte, 0)
        .toString(8)
        .padStart(7, '0');
      bytes.write(checksum, 148, 7, 'ascii');
      return gzipSync(bytes);
    };
    const raw = gunzipSync(valid);
    const firstLength = parseInt(raw.toString('ascii', 124, 135).replace(/\0.*$/, '').trim(), 8);
    const firstEntry = raw.subarray(0, 512 + Math.ceil(firstLength / 512) * 512);
    const duplicate = gzipSync(
      Buffer.concat([raw.subarray(0, raw.length - 1024), firstEntry, Buffer.alloc(1024)]),
    );
    for (const archive of [
      badExtra,
      mutateHeader('../escape'),
      mutateHeader(null, '2'),
      duplicate,
      valid.subarray(0, valid.length - 8),
    ]) {
      f.setBundle(archive);
      const result = f.run();
      assert.notEqual(result.status, 0, 'unsafe archive must fail');
      assert.deepEqual(readdirSync(f.temp), []);
    }
  } finally {
    f.close();
  }
});

test('rejects excessive expanded content and cleans the stage on interruption', () => {
  const f = fixture();
  try {
    const oversized = f.files.map((entry) =>
      entry.name === 'backup.sh' ? { ...entry, bytes: Buffer.alloc(21 * 1024 * 1024) } : entry,
    );
    f.setBundle(createArchive(oversized));
    assert.match(f.run().stderr, /expands beyond/i);
    assert.equal(
      readdirSync(f.root).includes('called.tar'),
      false,
      'oversized gzip must be rejected before tar parses it',
    );
    assert.deepEqual(readdirSync(f.temp), []);
    const interrupted = f.files.map((entry) =>
      entry.name === 'memora'
        ? { ...entry, bytes: Buffer.from('#!/bin/sh\nkill -TERM "$PPID"\n') }
        : entry,
    );
    f.setBundle(createArchive(interrupted));
    const result = f.run();
    assert.equal(result.status, 143);
    assert.deepEqual(readdirSync(f.temp), []);
  } finally {
    f.close();
  }
});

test(
  'the operation lock rejects a second real flock holder',
  { skip: process.platform !== 'linux' },
  () => {
    const f = fixture();
    try {
      mkdirSync(`${f.dir}/state`, { recursive: true });
      const lockPath = `${f.dir}/state/lock`;
      const result = spawnSync(
        'flock',
        [
          lockPath,
          'bash',
          '-c',
          'source "$1/deploy/lib/common.sh"; ROOT=$2; lock',
          'bash',
          repo,
          f.dir,
        ],
        { encoding: 'utf8' },
      );
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /another operation is running/i);
      assert.equal(spawnSync('flock', ['-n', lockPath, 'true']).status, 0);
    } finally {
      f.close();
    }
  },
);

test('canonical origin ports and bounded password stdin are validated before installation', () => {
  const f = fixture();
  try {
    for (const origin of [
      'https://example.test:65536',
      'https://example.test:443',
      'http://localhost:80',
      'http://localhost:00080',
      'https://Example.test',
    ]) {
      const result = f.run({}, ['--origin', origin]);
      assert.notEqual(result.status, 0, `noncanonical origin ${origin}`);
      assert.match(result.stderr, /origin/i);
    }
    const result = f.run({}, ['--password-stdin'], 'x'.repeat(4097));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /password input exceeds/i);
    assert.deepEqual(readdirSync(f.temp), []);
  } finally {
    f.close();
  }
});

test('legacy import requires explicit paired source and project and preserves its connectivity', () => {
  const f = fixture();
  try {
    const source = `${f.root}/legacy`;
    mkdirSync(source);
    assert.match(f.run({}, ['--migrate-from', source]).stderr, /project/i);
    assert.match(f.run({}, ['--project-name', 'legacy']).stderr, /migrate/i);
    assert.match(
      f.run({}, ['--migrate-from', source, '--project-name', 'legacy', '--port', '3333']).stderr,
      /preserv|connectivity/i,
    );
    const entries = f.files.map((entry) =>
      entry.name === 'memora'
        ? { ...entry, bytes: Buffer.from('#!/bin/sh\nprintf "%s\\n" "$@" > "$INSTALL_LOG"\n') }
        : entry,
    );
    f.setBundle(createArchive(entries));
    const result = f.run({ TEST_SOCKETS: 'LISTEN 0 128 127.0.0.1:3000 0.0.0.0:*' }, [
      '--migrate-from',
      source,
      '--project-name',
      'legacy',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      readFileSync(`${f.root}/called`, 'utf8'),
      /--legacy-dir\n.*legacy\n--legacy-project\nlegacy\n/,
    );
  } finally {
    f.close();
  }
});

test('password stdin is passed through a private temporary file and removed afterward', () => {
  const f = fixture();
  try {
    const script =
      '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = --password-file ]; then shift; mode=$(ls -ld "$1"); case "$mode" in -rw-------*) ;; *) exit 2;; esac; [ "$(cat "$1")" = "synthetic passphrase" ] || exit 3; printf private > "$INSTALL_LOG"; fi; shift; done\n';
    f.setBundle(
      createArchive(
        f.files.map((entry) =>
          entry.name === 'memora' ? { ...entry, bytes: Buffer.from(script) } : entry,
        ),
      ),
    );
    const result = f.run({}, ['--password-stdin'], 'synthetic passphrase');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(`${f.root}/called`, 'utf8'), 'private');
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic passphrase/);
    assert.deepEqual(readdirSync(f.temp), []);
    assert.match(
      f.run({}, ['--password-stdin', '--password-file', '/tmp/password']).stderr,
      /choose one password/i,
    );
  } finally {
    f.close();
  }
});

test('local assets reject symlinks, FIFOs and oversized manifest before copying', () => {
  for (const kind of ['symlink', 'fifo', 'oversized']) {
    const f = fixture();
    try {
      const manifest = `${f.assets}/release-manifest.json`;
      if (kind === 'oversized') {
        writeFileSync(manifest, Buffer.alloc(1024 * 1024 + 1));
      } else {
        rmSync(manifest);
        const result =
          kind === 'symlink'
            ? spawnSync('ln', ['-s', `${f.root}/external`, manifest])
            : spawnSync('mkfifo', [manifest]);
        assert.equal(result.status, 0);
      }
      assert.match(f.run().stderr, kind === 'oversized' ? /size|large/i : /regular|asset/i);
      assert.deepEqual(readdirSync(f.temp), []);
    } finally {
      f.close();
    }
  }
});

test('port 80 derives the canonical HTTP origin and malformed IPv6 is refused', () => {
  const f = fixture();
  try {
    const entries = f.files.map((entry) =>
      entry.name === 'memora'
        ? { ...entry, bytes: Buffer.from('#!/bin/sh\nprintf "%s\\n" "$@" > "$INSTALL_LOG"\n') }
        : entry,
    );
    f.setBundle(createArchive(entries));
    const result = f.run({}, ['--port', '80']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(`${f.root}/called`, 'utf8'), /--origin\nhttp:\/\/localhost\n/);
    for (const origin of [
      'https://[:::]',
      'https://127.1',
      'https://127.000.0.1',
      'https://0x7f000001',
      'https://0x',
      'https://example.1',
    ]) {
      const invalid = f.run({}, ['--origin', origin]);
      assert.notEqual(invalid.status, 0);
      assert.match(invalid.stderr, /origin/i);
      assert.equal(readdirSync(f.root).includes('install'), false);
    }
  } finally {
    f.close();
  }
});

test('offline restore requires an explicit port and matching verified release before dispatch', () => {
  const f = fixture();
  try {
    const backup = `${f.root}/backup`;
    mkdirSync(backup);
    const script = '#!/bin/sh\nprintf "%s\\n" "$@" > "$INSTALL_LOG"\n';
    f.setBundle(
      createArchive(
        f.files.map((entry) =>
          entry.name === 'memora' ? { ...entry, bytes: Buffer.from(script) } : entry,
        ),
      ),
    );
    writeFileSync(
      `${backup}/release-manifest.json`,
      readFileSync(`${f.assets}/release-manifest.json`),
    );
    assert.match(f.run({}, ['--restore-from', backup]).stderr, /port/i);
    assert.match(
      f.run({}, ['--restore-from', backup, '--port', '4200', '--password-stdin']).stderr,
      /restore|password/i,
    );
    const result = f.run({}, ['--restore-from', backup, '--port', '4200']);
    assert.equal(result.status, 0, result.stderr);
    const args = readFileSync(`${f.root}/called`, 'utf8');
    assert.match(args, /_restore-offline\n--confirm\n--into\n/);
    assert.match(args, /--port\n4200\n/);
    assert.doesNotMatch(args, /--origin|--bind-address|--password-file/);
    rmSync(`${f.root}/called`);
    writeFileSync(`${backup}/release-manifest.json`, '{}');
    assert.match(
      f.run({}, ['--restore-from', backup, '--port', '4200']).stderr,
      /manifest|release/i,
    );
    assert.equal(readdirSync(f.root).includes('called'), false);
  } finally {
    f.close();
  }
});

test('local compressed bundle exceeding 50 MiB is rejected before copy', () => {
  const f = fixture();
  try {
    truncateSync(`${f.assets}/memora-deploy.tar.gz`, 52428801);
    assert.match(f.run().stderr, /size|large/i);
    assert.deepEqual(readdirSync(f.temp), []);
  } finally {
    f.close();
  }
});

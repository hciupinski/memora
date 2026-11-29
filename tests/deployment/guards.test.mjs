import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('pinned installer rejects mismatched repository or version before Docker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memora-pins-'));
  try {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const marker = join(dir, 'docker-called');
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\ntouch "$MARKER"\n', { mode: 0o755 });
    const installer = join(dir, 'install.sh');
    writeFileSync(
      installer,
      readFileSync('deploy/install.sh', 'utf8')
        .replace('@MEMORA_RELEASE_SOURCE@', 'owner/repo')
        .replace('@MEMORA_RELEASE_VERSION@', 'v1.0.0'),
    );
    for (const [repo, version] of [
      ['other/repo', 'v1.0.0'],
      ['owner/repo', 'v1.0.1'],
    ]) {
      const result = spawnSync('bash', [installer, '--repository', repo, '--version', version], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, MARKER: marker },
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /pinned to a different release/);
      assert.equal(existsSync(marker), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy restore rejects missing confirmation or backup before Compose', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memora-restore-guard-'));
  try {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const marker = join(dir, 'docker-called');
    writeFileSync(join(bin, 'docker'), '#!/bin/sh\ntouch "$MARKER"\n', { mode: 0o755 });
    const envFile = join(dir, 'env');
    writeFileSync(
      envFile,
      `POSTGRES_ADMIN_PASSWORD=${'a'.repeat(32)}\nAPP_DB_PASSWORD=${'b'.repeat(32)}\nAPP_ORIGIN=https://example.com\nOWNER_PASSWORD_HASH=scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}\n`,
    );
    const backup = join(dir, 'backup.dump');
    writeFileSync(backup, 'fixture');
    for (const args of [[backup], ['--confirm', join(dir, 'missing')]]) {
      const result = spawnSync('sh', [resolve('deploy/restore.sh'), ...args], {
        encoding: 'utf8',
        env: {
          ...process.env,
          MEMORA_ENV_FILE: envFile,
          PATH: `${bin}:/usr/bin:/bin`,
          MARKER: marker,
        },
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Usage: restore/);
      assert.equal(existsSync(marker), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release discovery returns success and no output when no newer release exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'memora-discovery-empty-'));
  try {
    writeFileSync(
      join(dir, 'api.json'),
      JSON.stringify([
        {
          tag_name: 'v1.0.0',
          draft: false,
          prerelease: false,
          assets: [{ name: 'release-manifest.json' }, { name: 'memora-deploy.tar.gz' }],
        },
      ]),
    );
    const script =
      'source deploy/lib/release.sh; curl(){ local prev= arg; for arg in "$@"; do if [[ $prev == -o ]]; then cp "$DIR/api.json" "$arg"; return; fi; prev=$arg; done; return 1; }; discover_release owner/repo v1.0.0 "$DIR/out.json"';
    const result = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { ...process.env, DIR: dir },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

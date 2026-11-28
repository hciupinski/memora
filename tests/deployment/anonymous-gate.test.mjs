import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';

function runGate(succeedOn) {
  const root = mkdtempSync(join(tmpdir(), 'memora-anonymous-gate-'));
  try {
    const bin = join(root, 'bin');
    const credentials = join(root, 'credentials');
    mkdirSync(bin);
    mkdirSync(credentials);
    writeFileSync(join(root, 'count'), '');
    writeFileSync(join(credentials, 'config.json'), '{"auths":{"ghcr.io":{"auth":"private"}}}');
    writeFileSync(
      join(bin, 'docker'),
      `#!/bin/sh
[ "$1" = manifest ] && [ "$2" = inspect ] || exit 9
[ "$3" = "ghcr.io/hciupinski/memora@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" ] || exit 9
[ -z "$DOCKER_AUTH_CONFIG" ] || exit 9
[ -d "$DOCKER_CONFIG" ] || exit 9
[ "$(cat "$DOCKER_CONFIG/config.json")" = '{"auths":{"ghcr.io":{}}}' ] || exit 9
[ "$(ls -A "$DOCKER_CONFIG")" = config.json ] || exit 9
printf x >> "$TEST_COUNT"
[ "$(wc -c < "$TEST_COUNT" | tr -d ' ')" -ge "$SUCCEED_ON" ]
`,
      { mode: 0o755 },
    );
    const result = spawnSync(
      'node',
      [
        'scripts/release/anonymous-gate.mjs',
        'ghcr.io/hciupinski/memora',
        `sha256:${'a'.repeat(64)}`,
        '3',
        '0',
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}${delimiter}${process.env.PATH}`,
          DOCKER_CONFIG: credentials,
          DOCKER_AUTH_CONFIG: '{"auths":{"ghcr.io":{"auth":"private"}}}',
          TEST_COUNT: join(root, 'count'),
          SUCCEED_ON: String(succeedOn),
        },
      },
    );
    return {
      ...result,
      attempts: readFileSync(join(root, 'count'), 'utf8').length,
      credentials: readFileSync(join(credentials, 'config.json'), 'utf8'),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('anonymous gate retries until the exact digest is publicly readable without credentials', () => {
  const result = runGate(2);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.attempts, 2);
  assert.match(result.credentials, /private/);
});

test('anonymous gate fails after bounded retries when the digest stays private', () => {
  const result = runGate(4);
  assert.notEqual(result.status, 0);
  assert.equal(result.attempts, 3);
  assert.match(result.stderr, /public/i);
});

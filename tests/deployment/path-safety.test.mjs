import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('deployment fixtures accept temporary paths containing shell metacharacters', () => {
  const base = mkdtempSync(join(tmpdir(), 'memora-quoted-path-'));
  try {
    const path = join(base, "space ' and $() directory");
    mkdirSync(path);
    const env = { ...process.env, TMPDIR: path };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(
      process.execPath,
      [
        '--test',
        '--test-name-pattern=^(default uninstall|interrupted install|mutating commands reload|Docker inspection and Compose|offline restore refuses noncanonical)',
        'tests/deployment/operations.test.mjs',
      ],
      { env, encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

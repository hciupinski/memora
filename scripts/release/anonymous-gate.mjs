import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [image, digest, attemptsArg = '30', delayArg = '15000'] = process.argv.slice(2);
const attempts = Number(attemptsArg);
const delay = Number(delayArg);
if (
  !/^ghcr\.io\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/.test(image || '') ||
  !/^sha256:[a-f0-9]{64}$/.test(digest || '') ||
  !Number.isInteger(attempts) ||
  attempts < 1 ||
  attempts > 30 ||
  !Number.isInteger(delay) ||
  delay < 0 ||
  delay > 15000
) {
  throw new Error('Invalid anonymous gate arguments');
}

const config = mkdtempSync(join(tmpdir(), 'memora-docker-anonymous-'));
try {
  // A nonempty auths entry prevents Docker CLI from discovering native credential helpers.
  writeFileSync(join(config, 'config.json'), '{"auths":{"ghcr.io":{}}}', { mode: 0o600 });
  console.error(
    `Checking anonymous access to ${image}@${digest}. If this is the first publication, set the GHCR package visibility to Public.`,
  );
  for (let i = 1; i <= attempts; i++) {
    const result = spawnSync('docker', ['manifest', 'inspect', `${image}@${digest}`], {
      env: { ...process.env, DOCKER_CONFIG: config, DOCKER_AUTH_CONFIG: '' },
      stdio: 'ignore',
      timeout: 5000,
      killSignal: 'SIGKILL',
    });
    if (result.status === 0) {
      console.log('Exact image digest is anonymously readable.');
      process.exitCode = 0;
      break;
    }
    console.error(`Anonymous access unavailable (${i}/${attempts}).`);
    if (i === attempts) {
      console.error('Timed out waiting for public GHCR access; no release draft was created.');
      process.exitCode = 1;
    } else {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
    }
  }
} finally {
  rmSync(config, { recursive: true, force: true });
}

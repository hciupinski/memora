import { expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

it('runs the bundled VAPID helper with the production Node ESM loader', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.vapid-test-'));
  try {
    const output = join(dir, 'vapid.mjs');
    await build({
      entryPoints: ['scripts/vapid.ts'],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      logLevel: 'silent',
    });
    const result = execFileSync(process.execPath, [output], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(result).toMatch(/^VAPID_PUBLIC_KEY=[A-Za-z0-9_-]+\nVAPID_PRIVATE_KEY=[A-Za-z0-9_-]+\n$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

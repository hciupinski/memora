import { build } from 'esbuild';
import { readFile, mkdir, cp } from 'node:fs/promises';
import { writeServiceWorker } from './build-service-worker.mjs';
import { retainNotices } from './retain-notices.mjs';

await writeServiceWorker((await readFile('.next/BUILD_ID', 'utf8')).trim());
await mkdir('.next/standalone/public', { recursive: true });
await cp('public', '.next/standalone/public', { recursive: true });
await cp('.next/static', '.next/standalone/.next/static', { recursive: true });
await cp('migrations', '.next/standalone/migrations', { recursive: true });
await build({
  entryPoints: [
    'scripts/db-migrate.ts',
    'scripts/credentials.ts',
    'scripts/seed.ts',
    'scripts/vapid.ts',
  ],
  outdir: '.next/standalone/scripts',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  target: 'node24',
});
await retainNotices();

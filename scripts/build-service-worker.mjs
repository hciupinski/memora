import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function writeServiceWorker(buildId) {
  const template = await readFile('src/client/service-worker.js', 'utf8');
  if (!template.includes('__MEMORA_BUILD_ID__'))
    throw new Error('Missing service worker version marker');
  if (!/^[A-Za-z0-9_-]+$/.test(buildId)) throw new Error('Invalid build id');
  await writeFile('public/sw.js', template.replaceAll('__MEMORA_BUILD_ID__', buildId));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeServiceWorker(`dev-${Date.now()}`);
}

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createArchive } from './archive.mjs';
import { makeManifest } from './manifest.mjs';

export const bundleFiles = [
  'memora',
  'compose.yaml',
  '.env.production.example',
  'init-db.sh',
  'common.sh',
  'update.sh',
  'rollback.sh',
  'backup.sh',
  'restore.sh',
  'status.sh',
  'doctor.sh',
  'lib/common.sh',
  'lib/release.sh',
  'lib/operations.sh',
];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

async function readRegular(root, path) {
  const parts = path.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const stat = await lstat(join(root, ...parts.slice(0, i)));
    if (stat.isSymbolicLink() || (i < parts.length ? !stat.isDirectory() : !stat.isFile()))
      throw new Error(`Invalid file: ${path}`);
  }
  return readFile(join(root, path));
}

export async function createRelease({
  root,
  output,
  version,
  commit,
  repository,
  imageDigest,
  sbom,
  minimumUpgradeVersion = null,
  rollbackCompatibleFrom = [],
}) {
  const packageJson = JSON.parse(await readRegular(root, 'package.json'));
  if (`v${packageJson.version}` !== version) throw new Error('Tag must match package version');
  // Validate metadata before creating output or rendering scripts.
  const migrations = (await readdir(join(root, 'migrations')))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  makeManifest({
    version,
    commit,
    repository,
    imageDigest,
    bundleSha256: '0'.repeat(64),
    migrations,
    minimumUpgradeVersion,
    rollbackCompatibleFrom,
  });
  const spdx = JSON.parse(sbom.toString('utf8'));
  if (typeof spdx.spdxVersion !== 'string' || !spdx.spdxVersion.startsWith('SPDX-'))
    throw new Error('Expected SPDX SBOM');
  const files = [];
  for (const name of bundleFiles)
    files.push({
      name,
      bytes: await readRegular(join(root, 'deploy'), name),
      mode: name.endsWith('.sh') || name === 'memora' ? 0o755 : 0o644,
    });
  const archive = createArchive(files);
  const manifest = makeManifest({
    version,
    commit,
    repository,
    imageDigest,
    bundleSha256: sha256(archive),
    migrations,
    minimumUpgradeVersion,
    rollbackCompatibleFrom,
  });
  const template = (await readRegular(root, 'deploy/install.sh')).toString('utf8');
  if (
    !template.includes('@MEMORA_RELEASE_SOURCE@') ||
    !template.includes('@MEMORA_RELEASE_VERSION@')
  )
    throw new Error('Missing installer placeholders');
  const installer = template
    .replaceAll('@MEMORA_RELEASE_SOURCE@', repository)
    .replaceAll('@MEMORA_RELEASE_VERSION@', version);
  const artifacts = new Map([
    ['install.sh', Buffer.from(installer)],
    ['memora', files.find((file) => file.name === 'memora').bytes],
    ['compose.yaml', files.find((file) => file.name === 'compose.yaml').bytes],
    ['memora-deploy.tar.gz', archive],
    ['release-manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)],
    ['sbom.spdx.json', sbom],
  ]);
  const checksums = [...artifacts].map(([name, bytes]) => `${sha256(bytes)}  ${name}\n`).join('');
  artifacts.set('checksums.sha256', Buffer.from(checksums));
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of artifacts)
    await writeFile(join(output, name), bytes, {
      mode: name === 'install.sh' || name === 'memora' ? 0o755 : 0o644,
      flag: 'wx',
    });
}

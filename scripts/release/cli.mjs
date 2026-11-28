import { readFile } from 'node:fs/promises';
import { createRelease } from './assets.mjs';
import { makeManifest } from './manifest.mjs';
import { runnableDigest, validateIndex } from './index.mjs';
import { parseReleasePolicy } from './policy.mjs';

const [command, ...args] = process.argv.slice(2);
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
if (command === 'preflight') {
  const [version, commit, repository] = args;
  const pkg = await json('package.json');
  if (`v${pkg.version}` !== version) throw new Error('Tag must match package version');
  parseReleasePolicy(await json('release-policy.json'), version);
  makeManifest({
    version,
    commit,
    repository,
    imageDigest: `sha256:${'0'.repeat(64)}`,
    bundleSha256: '0'.repeat(64),
    migrations: ['001_test.sql'],
    minimumUpgradeVersion: null,
    rollbackCompatibleFrom: [],
  });
} else if (command === 'validate-index') {
  const [amdFile, armFile, indexFile] = args;
  const amd = runnableDigest(await json(amdFile), 'amd64');
  const arm = runnableDigest(await json(armFile), 'arm64');
  validateIndex(await json(indexFile), amd, arm);
} else if (command === 'assets') {
  const [output, version, commit, repository, imageDigest, sbomPath] = args;
  const policy = parseReleasePolicy(await json('release-policy.json'), version);
  await createRelease({
    ...policy,
    root: '.',
    output,
    version,
    commit,
    repository,
    imageDigest,
    sbom: await readFile(sbomPath),
  });
} else {
  throw new Error('Expected preflight, validate-index or assets');
}

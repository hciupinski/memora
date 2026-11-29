import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeManifest } from '../../scripts/release/manifest.mjs';

const valid = {
  version: 'v1.2.3',
  commit: 'a'.repeat(40),
  repository: 'Example/Memora',
  imageDigest: `sha256:${'b'.repeat(64)}`,
  bundleSha256: 'c'.repeat(64),
  migrations: ['001_initial.sql', '002_surface_ids.sql'],
  minimumUpgradeVersion: 'v1.0.0',
  rollbackCompatibleFrom: ['v1.1.0'],
};

test('produces the immutable release contract', () => {
  assert.deepEqual(makeManifest(valid), {
    schemaVersion: 1,
    version: 'v1.2.3',
    channel: 'stable',
    commit: valid.commit,
    repository: valid.repository,
    image: `ghcr.io/example/memora@${valid.imageDigest}`,
    architectures: ['amd64', 'arm64'],
    bundle: { name: 'memora-deploy.tar.gz', version: 1, sha256: valid.bundleSha256 },
    minimumUpgradeVersion: 'v1.0.0',
    database: {
      postgresMajor: 19,
      migrations: valid.migrations,
      rollbackCompatibleFrom: ['v1.1.0'],
    },
  });
});

test('rejects malformed or inconsistent immutable metadata', () => {
  for (const change of [
    { version: 'v1.2.3-rc.1' },
    { version: 'v01.2.3' },
    { commit: 'main' },
    { repository: 'owner/../../evil' },
    { repository: 'owner/repo..name' },
    { imageDigest: `sha256:${'G'.repeat(64)}` },
    { bundleSha256: 'x' },
    { minimumUpgradeVersion: 'v2.0.0' },
    { rollbackCompatibleFrom: ['v1.2.4'] },
    { migrations: ['../bad.sql'] },
    { migrations: ['001_initial.sql', '001_initial.sql'] },
  ])
    assert.throws(() => makeManifest({ ...valid, ...change }));
});

test('deployment archives are deterministic and reject unsafe paths', async () => {
  const { createArchive } = await import('../../scripts/release/archive.mjs');
  const files = [
    { name: 'compose.yaml', bytes: Buffer.from('services: {}\n'), mode: 0o644 },
    { name: 'memora', bytes: Buffer.from('#!/bin/sh\n'), mode: 0o755 },
  ];
  assert.deepEqual(createArchive(files), createArchive(files));
  assert.throws(() => createArchive([{ ...files[0], name: '../outside' }]));
  assert.throws(() => createArchive([files[0], files[0]]));
});

test('index must contain exactly the two scanned runnable manifests', async () => {
  const { validateIndex } = await import('../../scripts/release/index.mjs');
  const item = (arch, digest) => ({ digest, platform: { os: 'linux', architecture: arch } });
  const amd = `sha256:${'a'.repeat(64)}`;
  const arm = `sha256:${'b'.repeat(64)}`;
  const index = {
    manifests: [
      item('amd64', amd),
      item('arm64', arm),
      { digest: `sha256:${'c'.repeat(64)}`, platform: { os: 'unknown', architecture: 'unknown' } },
    ],
  };
  assert.doesNotThrow(() => validateIndex(index, amd, arm));
  assert.throws(() => validateIndex(index, arm, amd));
  assert.throws(() =>
    validateIndex({ manifests: [...index.manifests, item('amd64', amd)] }, amd, arm),
  );
  assert.throws(() => validateIndex({ manifests: [item('amd64', amd)] }, amd, arm));
  assert.throws(() =>
    validateIndex({ manifests: [...index.manifests, item('s390x', arm)] }, amd, arm),
  );
});

test('release artifacts are reproducible and omit unlisted deployment files', async () => {
  const { mkdtemp, mkdir, writeFile, readFile, readdir, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { gunzipSync } = await import('node:zlib');
  const { createRelease, bundleFiles } = await import('../../scripts/release/assets.mjs');
  const root = await mkdtemp(join(tmpdir(), 'memora-release-test-'));
  try {
    await mkdir(join(root, 'deploy', 'lib'), { recursive: true });
    await mkdir(join(root, 'migrations'));
    await writeFile(join(root, 'package.json'), '{"version":"1.2.3"}');
    await writeFile(join(root, 'migrations', '001_initial.sql'), '-- migration');
    for (const file of bundleFiles)
      await writeFile(join(root, 'deploy', file), `content ${file}\n`);
    await writeFile(join(root, 'deploy', 'unlisted-secret'), 'never in archive');
    await writeFile(
      join(root, 'deploy', 'install.sh'),
      '# @MEMORA_RELEASE_SOURCE@ @MEMORA_RELEASE_VERSION@\n',
    );
    const options = {
      root,
      version: 'v1.2.3',
      commit: valid.commit,
      repository: valid.repository,
      imageDigest: valid.imageDigest,
      sbom: Buffer.from('{"spdxVersion":"SPDX-2.3"}'),
      minimumUpgradeVersion: 'v1.0.0',
      rollbackCompatibleFrom: ['v1.1.0'],
    };
    await createRelease({ ...options, output: join(root, 'out1') });
    await createRelease({ ...options, output: join(root, 'out2') });
    for (const name of await readdir(join(root, 'out1')))
      assert.deepEqual(
        await readFile(join(root, 'out1', name)),
        await readFile(join(root, 'out2', name)),
      );
    const archive = gunzipSync(await readFile(join(root, 'out1', 'memora-deploy.tar.gz')));
    assert.equal(archive.includes(Buffer.from('never in archive')), false);
    const manifest = JSON.parse(
      await readFile(join(root, 'out1', 'release-manifest.json'), 'utf8'),
    );
    assert.equal(manifest.minimumUpgradeVersion, 'v1.0.0');
    assert.deepEqual(manifest.database.rollbackCompatibleFrom, ['v1.1.0']);
    assert.match(
      await readFile(join(root, 'out1', 'install.sh'), 'utf8'),
      /Example\/Memora v1\.2\.3/,
    );
    await assert.rejects(
      createRelease({ ...options, version: 'v9.9.9', output: join(root, 'out3') }),
    );
    await rm(join(root, 'deploy', bundleFiles[0]));
    await assert.rejects(createRelease({ ...options, output: join(root, 'out4') }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('release policy is explicit and cannot claim future or malformed compatibility', async () => {
  const { parseReleasePolicy } = await import('../../scripts/release/policy.mjs');
  assert.deepEqual(
    parseReleasePolicy({ minimumUpgradeVersion: null, rollbackCompatibleFrom: [] }, 'v1.2.3'),
    { minimumUpgradeVersion: null, rollbackCompatibleFrom: [] },
  );
  assert.throws(() => parseReleasePolicy({}, 'v1.2.3'));
  assert.throws(() =>
    parseReleasePolicy({ minimumUpgradeVersion: 'v1.3.0', rollbackCompatibleFrom: [] }, 'v1.2.3'),
  );
  assert.throws(() =>
    parseReleasePolicy(
      { minimumUpgradeVersion: null, rollbackCompatibleFrom: [], extra: true },
      'v1.2.3',
    ),
  );
});

test('draft verification resolves the release by ID, not the published-only tag endpoint', async () => {
  const { readFile } = await import('node:fs/promises');
  const workflow = await readFile('.github/workflows/release.yml', 'utf8');
  assert.match(workflow, /gh release view "\$VERSION" --json databaseId/);
  assert.match(workflow, /repos\/\$GH_REPO\/releases\/\$release_id/);
  assert.doesNotMatch(workflow, /repos\/\$GH_REPO\/releases\/tags\//);
});

test('tag digest inspection consumes the producer output and keeps the first digest', async () => {
  const { readFile } = await import('node:fs/promises');
  const { spawnSync } = await import('node:child_process');
  const workflow = await readFile('.github/workflows/release.yml', 'utf8');
  const expression = workflow.match(/awk '([^']+)'/);
  assert.ok(expression, 'workflow must extract a digest');
  const script = `set -e -o pipefail
producer() { printf 'Digest: sha256:first\\n'; head -c 1048576 /dev/zero | tr '\\000' x; printf '\\nDigest: sha256:second\\n'; }
result=$(producer | awk '${expression[1]}')
[[ $result == sha256:first ]]`;
  const result = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

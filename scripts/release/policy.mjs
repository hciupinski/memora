import { makeManifest } from './manifest.mjs';

export function parseReleasePolicy(policy, version) {
  if (
    !policy ||
    typeof policy !== 'object' ||
    Array.isArray(policy) ||
    Object.keys(policy).sort().join(',') !== 'minimumUpgradeVersion,rollbackCompatibleFrom'
  )
    throw new Error('Invalid release policy fields');
  makeManifest({
    version,
    commit: '0'.repeat(40),
    repository: 'example/memora',
    imageDigest: `sha256:${'0'.repeat(64)}`,
    bundleSha256: '0'.repeat(64),
    migrations: ['001_initial.sql'],
    ...policy,
  });
  return policy;
}

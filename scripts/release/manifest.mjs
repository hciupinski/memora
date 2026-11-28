const versionPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const digestPattern = /^[a-f0-9]{64}$/;

function versionParts(value) {
  const match = typeof value === 'string' && versionPattern.exec(value);
  if (!match) throw new Error(`Invalid stable version: ${String(value)}`);
  return match.slice(1).map(BigInt);
}

function noLaterThan(candidate, current) {
  const parts = versionParts(candidate);
  const limit = versionParts(current);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== limit[i]) return parts[i] < limit[i];
  }
  return true;
}

export function makeManifest(input) {
  versionParts(input.version);
  if (!/^[a-f0-9]{40}$/.test(input.commit)) throw new Error('Invalid commit');
  if (
    !/^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(
      input.repository,
    ) ||
    input.repository.includes('..')
  )
    throw new Error('Invalid repository');
  if (!/^sha256:[a-f0-9]{64}$/.test(input.imageDigest)) throw new Error('Invalid image digest');
  if (!digestPattern.test(input.bundleSha256)) throw new Error('Invalid bundle digest');
  if (
    input.minimumUpgradeVersion !== null &&
    !noLaterThan(input.minimumUpgradeVersion, input.version)
  )
    throw new Error('Minimum upgrade version exceeds release version');
  if (
    !Array.isArray(input.rollbackCompatibleFrom) ||
    new Set(input.rollbackCompatibleFrom).size !== input.rollbackCompatibleFrom.length ||
    input.rollbackCompatibleFrom.some((v) => !noLaterThan(v, input.version))
  )
    throw new Error('Invalid rollback compatibility');
  if (
    !Array.isArray(input.migrations) ||
    input.migrations.length === 0 ||
    input.migrations.some(
      (name) => typeof name !== 'string' || !/^\d+_[a-z0-9_]+\.sql$/.test(name),
    ) ||
    input.migrations.some((name, i) => i > 0 && name <= input.migrations[i - 1])
  )
    throw new Error('Invalid ordered migrations');
  return {
    schemaVersion: 1,
    version: input.version,
    channel: 'stable',
    commit: input.commit,
    repository: input.repository,
    image: `ghcr.io/${input.repository.toLowerCase()}@${input.imageDigest}`,
    architectures: ['amd64', 'arm64'],
    bundle: { name: 'memora-deploy.tar.gz', version: 1, sha256: input.bundleSha256 },
    minimumUpgradeVersion: input.minimumUpgradeVersion,
    database: {
      postgresMajor: 19,
      migrations: input.migrations,
      rollbackCompatibleFrom: input.rollbackCompatibleFrom,
    },
  };
}

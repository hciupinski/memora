const digestPattern = /^sha256:[a-f0-9]{64}$/;

export function runnableDigest(index, architecture) {
  if (!Array.isArray(index.manifests)) throw new Error('Expected an OCI index');
  const manifests = index.manifests.filter(
    (entry) => entry.platform?.os === 'linux' && entry.platform?.architecture === architecture,
  );
  if (manifests.length !== 1 || !digestPattern.test(manifests[0].digest))
    throw new Error(`Invalid ${architecture} staging index`);
  return manifests[0].digest;
}

export function validateIndex(index, amd64, arm64) {
  if (!digestPattern.test(amd64) || !digestPattern.test(arm64) || !Array.isArray(index.manifests))
    throw new Error('Invalid index');
  const runnable = index.manifests.filter(
    (entry) => !(entry.platform?.os === 'unknown' && entry.platform?.architecture === 'unknown'),
  );
  if (
    runnable.length !== 2 ||
    runnableDigest({ manifests: runnable }, 'amd64') !== amd64 ||
    runnableDigest({ manifests: runnable }, 'arm64') !== arm64
  )
    throw new Error('Final index does not match scanned images');
}

import { checkMigrationLedger } from './migrations';

function stableVersion(value: string): bigint[] | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  return match ? match.slice(1).map(BigInt) : null;
}
export function compareStableVersions(a: string, b: string): number | null {
  const left = stableVersion(a);
  const right = stableVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}
export const readiness = checkMigrationLedger;
export function systemInfo() {
  return {
    version: process.env.MEMORA_VERSION || 'development',
    channel: process.env.MEMORA_CHANNEL || 'development',
    commit: process.env.MEMORA_COMMIT || 'unknown',
    health: 'ready',
    updateCommand: 'memora update',
  };
}
export async function checkForUpdate(
  version: string,
  source: string,
  fetcher: typeof fetch = fetch,
) {
  if (!source) return { status: 'disabled' as const };
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source) ||
    source.split('/').some((part) => part === '.' || part === '..')
  )
    return { status: 'disabled' as const };
  if (!stableVersion(version)) return { status: 'unknown' as const };
  try {
    const response = await fetcher(`https://api.github.com/repos/${source}/releases?per_page=100`, {
      headers: { Accept: 'application/vnd.github+json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || Number(response.headers.get('content-length') || 0) > 2_000_000)
      throw new Error();
    if (!response.body) throw new Error();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2_000_000) throw new Error();
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const releases: unknown = JSON.parse(text);
    if (!Array.isArray(releases)) throw new Error();
    const tags = releases
      .filter(
        (release) =>
          release &&
          release.draft === false &&
          release.prerelease === false &&
          typeof release.tag_name === 'string' &&
          stableVersion(release.tag_name) &&
          Array.isArray(release.assets) &&
          ['release-manifest.json', 'memora-deploy.tar.gz'].every((name) =>
            release.assets.some(
              (asset: unknown) =>
                asset && typeof asset === 'object' && 'name' in asset && asset.name === name,
            ),
          ),
      )
      .map((release) => release.tag_name as string);
    tags.sort((a, b) => compareStableVersions(b, a) ?? 0);
    const latest = tags[0];
    if (!latest) return { status: 'unknown' as const };
    return {
      status:
        (compareStableVersions(latest, version) ?? 0) > 0
          ? ('available' as const)
          : ('current' as const),
      version: latest,
      notesUrl: `https://github.com/${source}/releases/tag/${encodeURIComponent(latest)}`,
    };
  } catch {
    return { status: 'unavailable' as const };
  }
}

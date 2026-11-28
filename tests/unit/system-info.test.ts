import { describe, expect, it, vi } from 'vitest';
import { checkForUpdate, compareStableVersions } from '../../src/server/system-info';

describe('stable release discovery', () => {
  it('compares numeric semver components and rejects prereleases', () => {
    expect(compareStableVersions('v1.10.0', 'v1.9.9')).toBe(1);
    expect(compareStableVersions('v1.0.0-beta.1', 'v1.0.0')).toBeNull();
    expect(compareStableVersions('v01.0.0', 'v1.0.0')).toBeNull();
  });
  it('is disabled without a release source and makes no request', async () => {
    const fetcher = vi.fn();
    expect(await checkForUpdate('v1.0.0', '', fetcher)).toMatchObject({ status: 'disabled' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('checks only the fixed GitHub API and ignores prereleases', async () => {
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      void input;
      return new Response(
        JSON.stringify([
          { tag_name: 'v2.0.0-beta.1', draft: false, prerelease: true },
          {
            tag_name: 'v1.10.0',
            draft: false,
            prerelease: false,
            assets: [{ name: 'release-manifest.json' }, { name: 'memora-deploy.tar.gz' }],
          },
          { tag_name: 'v3.0.0', draft: false, prerelease: false, assets: [] },
          {
            tag_name: 'v1.9.0',
            draft: false,
            prerelease: false,
            assets: [{ name: 'release-manifest.json' }, { name: 'memora-deploy.tar.gz' }],
          },
        ]),
      );
    });
    expect(await checkForUpdate('v1.9.0', 'owner/repo', fetcher)).toMatchObject({
      status: 'available',
      version: 'v1.10.0',
    });
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.github.com/repos/owner/repo/releases?per_page=100',
    );
  });
  it('fails closed on network errors and oversized release responses', async () => {
    expect(
      await checkForUpdate('v1.0.0', 'owner/repo', async () => {
        throw new Error('offline or redirect');
      }),
    ).toEqual({ status: 'unavailable' });
    expect(
      await checkForUpdate('v1.0.0', 'owner/repo', async () => new Response('x'.repeat(2_000_001))),
    ).toEqual({ status: 'unavailable' });
    const fetcher = vi.fn();
    expect(await checkForUpdate('v1.0.0', '../repo', fetcher)).toEqual({ status: 'disabled' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

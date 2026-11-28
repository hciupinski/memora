import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { retainNotices } from '../../scripts/retain-notices.mjs';

it('copies only notices from the exact traced package and records its metadata', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'memora-notices-'));
  try {
    const relative = 'node_modules/example';
    const source = path.join(root, relative);
    const target = path.join(root, '.next/standalone', relative);
    await mkdir(source, { recursive: true });
    await mkdir(target, { recursive: true });
    const metadata = JSON.stringify({
      name: 'example',
      version: '1.2.3',
      license: 'MIT',
      repository: 'https://example.test/repo',
    });
    for (const directory of [source, target])
      await writeFile(path.join(directory, 'package.json'), metadata);
    await writeFile(path.join(source, 'LICENSE'), 'license text');
    await writeFile(path.join(source, 'NOTICE'), 'notice text');
    await writeFile(path.join(source, 'README.md'), 'readme text');
    await writeFile(path.join(source, '.env'), 'do not copy');
    await writeFile(path.join(source, 'index.js'), 'do not copy');
    await mkdir(path.join(source, 'licenses'));
    await writeFile(path.join(source, 'licenses', 'MIT.txt'), 'nested license');
    for (const file of [
      'THIRD_PARTY_NOTICES.md',
      'src/components/ui/LICENSE',
      'src/a2ui/schemas/LICENSE',
    ]) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), 'upstream notice');
    }
    await retainNotices({ projectRoot: root, standaloneRoot: path.join(root, '.next/standalone') });
    expect(await readFile(path.join(target, 'LICENSE'), 'utf8')).toBe('license text');
    expect(await readFile(path.join(target, 'NOTICE'), 'utf8')).toBe('notice text');
    expect(await readFile(path.join(target, 'README.md'), 'utf8')).toBe('readme text');
    expect(
      await readFile(
        path.join(root, '.next/standalone/third-party/src/a2ui/schemas/LICENSE'),
        'utf8',
      ),
    ).toBe('upstream notice');
    expect(await readFile(path.join(target, 'licenses', 'MIT.txt'), 'utf8')).toBe('nested license');
    await expect(readFile(path.join(target, '.env'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(path.join(target, 'index.js'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      JSON.parse(
        await readFile(path.join(root, '.next/standalone/third-party/dependencies.json'), 'utf8'),
      ),
    ).toEqual([
      {
        name: 'example',
        version: '1.2.3',
        license: 'MIT',
        repository: 'https://example.test/repo',
        homepage: null,
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

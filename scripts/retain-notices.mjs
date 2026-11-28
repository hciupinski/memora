import { readdir, readFile, mkdir, copyFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const noticeFile = /^(?:licen[cs]e|copying|notice|authors|readme)/i;
const noticeDirectory = /^(?:licen[cs]es?|third[-_ ]party[-_ ]licen[cs]es?)$/i;
const documentFile =
  /^(?!\.)(?:[^/]+\.(?:txt|md|markdown|html?|rst|csv|json|spdx)|licen[cs]e[^/]*|copying[^/]*|notice[^/]*)$/i;
const maxSize = 4 * 1024 * 1024;

async function copyDocument(source, target) {
  const info = await stat(source);
  if (!info.isFile() || info.size > maxSize)
    throw new Error(`Invalid or oversized notice file: ${source}`);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(source, target);
}
async function copyNoticeDirectory(source, target, depth = 0, budget = { entries: 0 }) {
  if (depth > 6) throw new Error(`Notice directory exceeds depth limit: ${source}`);
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (++budget.entries > 2000) throw new Error(`Notice directory exceeds entry limit: ${source}`);
    if (entry.isDirectory())
      await copyNoticeDirectory(
        path.join(source, entry.name),
        path.join(target, entry.name),
        depth + 1,
        budget,
      );
    else if (entry.isFile() && documentFile.test(entry.name))
      await copyDocument(path.join(source, entry.name), path.join(target, entry.name));
  }
}
async function findPackages(directory, visit) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) await findPackages(child, visit);
    else if (entry.isFile() && entry.name === 'package.json') await visit(directory, child);
  }
}

/** Retain the notices for the exact packages selected by Next's standalone trace. */
export async function retainNotices({
  projectRoot = process.cwd(),
  standaloneRoot = path.join(projectRoot, '.next/standalone'),
} = {}) {
  const traced = path.join(standaloneRoot, 'node_modules');
  const original = path.join(projectRoot, 'node_modules');
  const dependencies = new Map();
  await findPackages(traced, async (target, manifestFile) => {
    const metadata = JSON.parse(await readFile(manifestFile, 'utf8'));
    if (typeof metadata.name !== 'string') return;
    const source = path.join(original, path.relative(traced, target));
    const sourceMetadata = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
    if (sourceMetadata.name !== metadata.name || sourceMetadata.version !== metadata.version)
      throw new Error(`Traced dependency does not match original: ${metadata.name}`);
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        ((noticeFile.test(entry.name) &&
          !/\.(?:js|mjs|cjs|ts|tsx|jsx|sh|exe|bin)$/i.test(entry.name)) ||
          (metadata.name.startsWith('@img/sharp-libvips-') && entry.name === 'versions.json'))
      )
        await copyDocument(path.join(source, entry.name), path.join(target, entry.name));
      else if (entry.isDirectory() && noticeDirectory.test(entry.name))
        await copyNoticeDirectory(path.join(source, entry.name), path.join(target, entry.name));
    }
    dependencies.set(`${metadata.name}@${metadata.version ?? ''}`, {
      name: metadata.name,
      version: metadata.version ?? null,
      license: metadata.license ?? null,
      repository: metadata.repository ?? null,
      homepage: metadata.homepage ?? null,
    });
  });
  const destination = path.join(standaloneRoot, 'third-party');
  await mkdir(destination, { recursive: true });
  const entries = [...dependencies.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || (a.version ?? '').localeCompare(b.version ?? ''),
  );
  await writeFile(
    path.join(destination, 'dependencies.json'),
    `${JSON.stringify(entries, null, 2)}\n`,
  );
  for (const file of [
    'THIRD_PARTY_NOTICES.md',
    'src/components/ui/LICENSE',
    'src/a2ui/schemas/LICENSE',
  ])
    await copyDocument(path.join(projectRoot, file), path.join(destination, file));
}

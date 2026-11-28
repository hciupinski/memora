import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const rules = {
  'src/core': [/react|next|pg|dexie|web-push/, /(?:server|client|components|application|a2ui)\//],
  'src/a2ui': [/next|pg|dexie|web-push/, /(?:server|client|components)\//],
  'src/application': [/react|next|pg|dexie/, /(?:server|client|components)\//],
  'src/client': [/\bpg\b|web-push|node:/, /(?:server|application)\//],
  'src/components': [/\bpg\b|web-push|node:/, /(?:server|application)\//],
};
const violations = [];
async function inspect(directory, forbidden) {
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await inspect(filename, forbidden);
    else if (/\.[cm]?[jt]sx?$/.test(filename)) {
      const content = await readFile(filename, 'utf8');
      for (const match of content.matchAll(
        /(?:from\s*|import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/g,
      )) {
        if (forbidden.some((expression) => expression.test(match[1])))
          violations.push(`${filename}: ${match[1]}`);
      }
      if (/dangerouslySetInnerHTML|\beval\s*\(|new Function\s*\(/.test(content))
        violations.push(`${filename}: executable content`);
    }
  }
}
for (const [directory, forbidden] of Object.entries(rules)) await inspect(directory, forbidden);
if (violations.length) {
  console.error(violations.join('\n'));
  process.exitCode = 1;
} else console.log('Architecture boundaries verified.');

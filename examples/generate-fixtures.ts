import { writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { demoPublications, demoDataUpdate, demoStructureUpdate } from './surfaces';
for (const [name, value] of Object.entries({
  publication: demoPublications[0],
  'data-update': demoDataUpdate,
  'structure-update': demoStructureUpdate,
})) {
  const file = new URL(`./${name}.json`, import.meta.url);
  const options = await resolveConfig(file.pathname);
  writeFileSync(file, await format(JSON.stringify(value), { ...options, parser: 'json' }));
}

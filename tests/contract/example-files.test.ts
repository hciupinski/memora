import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { demoPublications, demoDataUpdate, demoStructureUpdate } from '../../examples/surfaces';
import { applyMessages, parseMessages } from '../../src/a2ui/adapter';
it('keeps runnable JSON fixtures aligned with the seed example and valid updates', () => {
  const read = (name: string) => JSON.parse(readFileSync(`examples/${name}.json`, 'utf8'));
  const publication = read('publication');
  expect(publication).toEqual(demoPublications[0]);
  expect(read('data-update')).toEqual(demoDataUpdate);
  expect(read('structure-update')).toEqual(demoStructureUpdate);
  let state = applyMessages(null, parseMessages(publication.messages), publication.id);
  for (const name of ['data-update', 'structure-update'])
    state = applyMessages(state, parseMessages(read(name).messages), publication.id);
  expect(state?.dataModel.value).toBe('4 titles');
  expect(state?.components.find((c) => c.id === 'heading')?.component).toBe('Heading');
});

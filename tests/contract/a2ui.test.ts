import { describe, expect, it } from 'vitest';
import { applyMessages, parseMessages } from '../../src/a2ui/adapter';
import { CATALOG_ID, componentDefinitions } from '../../src/a2ui/catalog';
import { demoPublications } from '../../examples/surfaces';

describe('A2UI 1.0 publication contract', () => {
  it('accepts each discovery example and synthetic publication', () => {
    for (const [component, definition] of Object.entries(componentDefinitions)) {
      const wire = [
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'contract',
            catalogId: CATALOG_ID,
            components: [{ id: 'root', component, ...definition.example }],
          },
        },
      ];
      expect(applyMessages(null, parseMessages(wire), 'contract')?.components[0].component).toBe(
        component,
      );
    }
    for (const example of demoPublications)
      expect(applyMessages(null, parseMessages(example.messages), example.id)).not.toBeNull();
  });
  it('rejects unsupported versions, components and extra message fields', () => {
    const create = (component: string) => ({
      surfaceId: 'contract',
      catalogId: CATALOG_ID,
      components: [{ id: 'root', component }],
    });
    for (const message of [
      { version: '0.9', createSurface: create('Column') },
      { version: '1.0', createSurface: create('Unknown') },
      { version: '1.0', createSurface: create('Column'), extra: true },
    ])
      expect(() => parseMessages([message])).toThrow();
  });
});
it('rejects negative pie values that cannot represent proportions', () => {
  const wire = [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'contract',
        catalogId: CATALOG_ID,
        components: [{ id: 'root', component: 'PieChart', points: [{ label: 'A', value: -1 }] }],
      },
    },
  ];
  expect(() => applyMessages(null, parseMessages(wire), 'contract')).toThrow();
});

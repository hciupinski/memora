import { describe, expect, it } from 'vitest';
import { applyMessages, parseMessages, restoreMessages } from '../../src/a2ui/adapter';
import { CATALOG_ID } from '../../src/a2ui/catalog';

const create = [
  {
    version: '1.0',
    createSurface: {
      surfaceId: 'demo',
      catalogId: CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['text'] },
        { id: 'text', component: 'Text', text: { '@path': '/title' } },
      ],
      dataModel: { title: 'Before' },
    },
  },
];

describe('A2UI lifecycle', () => {
  it('updates data without replacing components and restores the latest content', () => {
    const initial = applyMessages(null, parseMessages(create), 'demo')!;
    const updated = applyMessages(
      initial,
      parseMessages([
        { version: '1.0', updateDataModel: { surfaceId: 'demo', path: '/title', value: 'After' } },
      ]),
      'demo',
    )!;
    expect(updated.components).toEqual(initial.components);
    expect(initial.dataModel.title).toBe('Before');
    expect(updated.dataModel.title).toBe('After');
    expect(applyMessages(null, restoreMessages(updated, 'demo'), 'demo')).toEqual(updated);
  });
  it('rejects invalid topology and bound data atomically', () => {
    const initial = applyMessages(null, parseMessages(create), 'demo')!;
    expect(() =>
      applyMessages(
        initial,
        parseMessages([
          { version: '1.0', updateDataModel: { surfaceId: 'demo', path: '/title', value: 42 } },
        ]),
        'demo',
      ),
    ).toThrow();
    expect(() =>
      applyMessages(
        initial,
        parseMessages([
          {
            version: '1.0',
            updateComponents: {
              surfaceId: 'demo',
              components: [{ id: 'root', component: 'Column', children: ['missing'] }],
            },
          },
        ]),
        'demo',
      ),
    ).toThrow();
    expect(initial.dataModel.title).toBe('Before');
  });
  it('rejects unsupported functions and pollution paths', () => {
    expect(() => parseMessages([{ version: '1.0', callRendererFunction: {} }])).toThrow();
    expect(() =>
      applyMessages(
        null,
        parseMessages([
          {
            version: '1.0',
            createSurface: {
              surfaceId: 'demo',
              catalogId: CATALOG_ID,
              components: [{ id: 'root', component: 'Text', text: { '@call': 'evil' } }],
            },
          },
        ]),
        'demo',
      ),
    ).toThrow();
    const initial = applyMessages(null, parseMessages(create), 'demo')!;
    expect(() =>
      applyMessages(
        initial,
        parseMessages([
          {
            version: '1.0',
            updateDataModel: { surfaceId: 'demo', path: '/__proto__/x', value: 1 },
          },
        ]),
        'demo',
      ),
    ).toThrow();
  });
});

it('rejects unknown leaf children and cyclic graphs', () => {
  for (const components of [
    [{ id: 'root', component: 'Text', text: 'x', children: [] }],
    [
      { id: 'root', component: 'Column', children: ['a'] },
      { id: 'a', component: 'Column', children: ['root'] },
    ],
  ])
    expect(() =>
      applyMessages(
        null,
        parseMessages([
          {
            version: '1.0',
            createSurface: { surfaceId: 'demo', catalogId: CATALOG_ID, components },
          },
        ]),
        'demo',
      ),
    ).toThrow();
});
it('supports root replacement and deleting a non-bound key', () => {
  const initial = applyMessages(null, parseMessages(create), 'demo')!;
  const root = applyMessages(
    initial,
    parseMessages([
      {
        version: '1.0',
        updateDataModel: { surfaceId: 'demo', value: { title: 'New', extra: 'x' } },
      },
    ]),
    'demo',
  )!;
  const updated = applyMessages(
    root,
    parseMessages([
      { version: '1.0', updateDataModel: { surfaceId: 'demo', path: '/extra', value: null } },
    ]),
    'demo',
  )!;
  expect(updated.dataModel).toEqual({ title: 'New' });
});
it('rejects missing bindings and unsafe data properties', () => {
  const missing = structuredClone(create);
  missing[0].createSurface.dataModel = { title: undefined as unknown as string };
  expect(() => applyMessages(null, parseMessages(missing), 'demo')).toThrow();
  const unsafe = JSON.parse(
    '{"version":"1.0","updateDataModel":{"surfaceId":"demo","value":{"__proto__":{"x":1}}}}',
  );
  expect(() => parseMessages([unsafe])).toThrow();
});

it('accepts every published component example', async () => {
  const { componentDefinitions } = await import('../../src/a2ui/catalog');
  for (const [component, definition] of Object.entries(componentDefinitions)) {
    const message = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'demo',
          catalogId: CATALOG_ID,
          components: [{ id: 'root', component, ...definition.example }],
        },
      },
    ];
    expect(() => applyMessages(null, parseMessages(message), 'demo'), component).not.toThrow();
  }
});
it('updates an array element and clears the root model with null', () => {
  const init = [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'demo',
        catalogId: CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'static' }],
        dataModel: { values: ['a', 'b'] },
      },
    },
  ];
  const initial = applyMessages(null, parseMessages(init), 'demo')!;
  const changed = applyMessages(
    initial,
    parseMessages([
      { version: '1.0', updateDataModel: { surfaceId: 'demo', path: '/values/1', value: 'c' } },
    ]),
    'demo',
  )!;
  expect(changed.dataModel.values).toEqual(['a', 'c']);
  expect(
    applyMessages(
      changed,
      parseMessages([{ version: '1.0', updateDataModel: { surfaceId: 'demo', value: null } }]),
      'demo',
    )!.dataModel,
  ).toEqual({});
});

it('rejects repeated collection and text expansion beyond the render budget', () => {
  const branches = Array.from({ length: 30 }, (_, i) => ({
    id: `branch${i}`,
    component: 'Column',
    children: ['leaf'],
  }));
  for (const leaf of [
    { id: 'leaf', component: 'DataTable', columns: ['A'], rows: { '@path': '/rows' } },
    { id: 'leaf', component: 'Text', text: { '@path': '/long' } },
  ]) {
    const wire = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'demo',
          catalogId: CATALOG_ID,
          components: [
            { id: 'root', component: 'Column', children: branches.map((x) => x.id) },
            ...branches,
            leaf,
          ],
          dataModel: {
            rows: Array.from({ length: 100 }, () => Array(20).fill('cell')),
            long: 'x'.repeat(10000),
          },
        },
      },
    ];
    expect(() => applyMessages(null, parseMessages(wire), 'demo')).toThrow();
  }
});
it('creates dense arrays for numeric paths and leaves missing null deletes untouched', () => {
  const initial = applyMessages(
    null,
    parseMessages([
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'demo',
          catalogId: CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: 'static' }],
        },
      },
    ]),
    'demo',
  )!;
  const update = (path: string, value: unknown) =>
    parseMessages([{ version: '1.0', updateDataModel: { surfaceId: 'demo', path, value } }]);
  expect(applyMessages(initial, update('/missing/deep', null), 'demo')!.dataModel).toEqual({});
  expect(applyMessages(initial, update('/rows/0/name', 'A'), 'demo')!.dataModel).toEqual({
    rows: [{ name: 'A' }],
  });
  expect(() => applyMessages(initial, update('/rows/2/name', 'A'), 'demo')).toThrow();
});

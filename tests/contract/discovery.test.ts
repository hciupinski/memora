import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020';
import Parser from '@apidevtools/swagger-parser';
import { openapi } from '../../src/server/openapi';
import { CATALOG_ID } from '../../src/a2ui/catalog';
import { applyMessages, parseMessages, validateSnapshot } from '../../src/a2ui/adapter';
import { demoPublications } from '../../examples/surfaces';

describe('machine-readable publication contract', () => {
  it('passes an OpenAPI document validator', async () => {
    await expect(
      Parser.validate(
        structuredClone(openapi) as unknown as Parameters<typeof Parser.validate>[0],
        { resolve: { external: false } },
      ),
    ).resolves.toBeDefined();
  });
  it('describes actual snapshots and all editable metadata', () => {
    const publication = demoPublications[0];
    const state = applyMessages(null, parseMessages(publication.messages), publication.id)!;
    const snapshot = {
      ...state,
      id: publication.id,
      name: publication.name,
      description: publication.description,
      tags: publication.tags,
      pinned: false,
      producerId: 'test',
      revision: 1,
      protocolVersion: '1.0',
      catalogVersion: '1.0.0',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    for (const invalid of [
      { id: 'invalid id' },
      { name: ' '.repeat(4) },
      { tags: Array(21).fill('x') },
      { description: 'x'.repeat(1001) },
    ])
      expect(() => validateSnapshot({ ...snapshot, ...invalid })).toThrow();
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    expect(ajv.validate(openapi.components.schemas.Surface, snapshot)).toBe(true);
    expect(openapi.components.schemas.Surface.properties.catalogId.const).toBe(CATALOG_ID);
    const patch = openapi.paths['/api/v1/surfaces/{id}'].patch;
    expect(patch.security).toEqual([{ session: [] }]);
    const requestSchema = patch.requestBody!.content['application/json'].schema as {
      properties: Record<string, unknown>;
    };
    expect(Object.keys(requestSchema.properties)).toEqual(
      expect.arrayContaining(['expectedRevision', 'name', 'description', 'tags', 'pinned']),
    );
    expect(openapi.paths['/api/v1/surfaces/revisions']).toBeDefined();
  });
});

import { PUBLICATION_LIMITS } from '../core/publication';
import { CATALOG_ID, LIMITS, PROTOCOL_VERSION } from '../a2ui/catalog';
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const content = (schema: object) => ({ 'application/json': { schema } });
const response = (description: string, schema: object) => ({
  description,
  content: content(schema),
});
const object = <T extends object>(properties: T, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const str = { type: 'string' };
const idSchema = {
  type: 'string',
  pattern: '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$',
  maxLength: PUBLICATION_LIMITS.id,
};
const metadata = {
  name: { type: 'string', minLength: 1, maxLength: PUBLICATION_LIMITS.name },
  description: { type: 'string', maxLength: PUBLICATION_LIMITS.description },
  tags: {
    type: 'array',
    maxItems: PUBLICATION_LIMITS.tags,
    items: { type: 'string', maxLength: PUBLICATION_LIMITS.tag },
  },
  pinned: { type: 'boolean' },
};
const revision = { type: 'integer', minimum: 1 };
const messages = { type: 'array', minItems: 1, maxItems: LIMITS.messages, items: ref('Message') };
const surface = object(
  {
    id: idSchema,
    ...metadata,
    catalogId: { const: CATALOG_ID },
    catalogVersion: { const: '1.0.0' },
    protocolVersion: { const: PROTOCOL_VERSION },
    revision,
    producerId: str,
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    components: { type: 'array', items: { type: 'object' } },
    dataModel: { type: 'object' },
  },
  [
    'id',
    'name',
    'description',
    'tags',
    'pinned',
    'catalogId',
    'catalogVersion',
    'protocolVersion',
    'revision',
    'producerId',
    'createdAt',
    'updatedAt',
    'components',
    'dataModel',
  ],
);
const ok = object({ ok: { const: true } }, ['ok']);
const error = response('Structured error', ref('Error'));
const param = (
  name: string,
  location: 'path' | 'header',
  schema: object = str,
  required = true,
) => ({ name, in: location, required, schema });
const pathId = param('id', 'path', idSchema);
const key = param('Idempotency-Key', 'header', { type: 'string', minLength: 8, maxLength: 128 });
function op(
  summary: string,
  options: {
    request?: object;
    params?: object[];
    public?: boolean;
    owner?: boolean;
    result?: object;
    created?: boolean;
    stream?: boolean;
  } = {},
) {
  return {
    summary,
    ...(options.public ? { security: [] } : options.owner ? { security: [{ session: [] }] } : {}),
    ...(options.params ? { parameters: options.params } : {}),
    ...(options.request
      ? { requestBody: { required: true, content: content(options.request) } }
      : {}),
    responses: {
      [options.created ? '201' : '200']: options.stream
        ? {
            description: 'SSE stream; reconcile on every connection',
            content: { 'text/event-stream': { schema: str } },
          }
        : response('Success', options.result ?? ok),
      '400': error,
      '401': error,
      '403': error,
      '404': error,
      '409': error,
      '413': error,
      '429': error,
      '503': error,
    },
  };
}
const snapshotEnvelope = object({ surface: ref('Surface') }, ['surface']);
const listEnvelope = object({ surfaces: { type: 'array', items: ref('Surface') } }, ['surfaces']);
const mutationResult = {
  oneOf: [snapshotEnvelope, object({ deleted: { const: true } }, ['deleted'])],
};
const auth = object({ authenticated: { type: 'boolean' } }, ['authenticated']);
const preference = object({ notificationsEnabled: { type: 'boolean' } }, ['notificationsEnabled']);
const catalog = object(
  { id: { const: CATALOG_ID }, schema: { type: 'object' }, components: { type: 'object' } },
  ['id', 'schema', 'components'],
);
export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Memora API',
    version: '1.0.0',
    description:
      'Cookie-authenticated mutations, including login and logout, require Origin exactly matching APP_ORIGIN. Bearer requests require the relevant scope. Validation checks complete new surfaces only.',
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer' },
      session: { type: 'apiKey', in: 'cookie', name: 'memora_session' },
    },
    schemas: {
      Surface: surface,
      Message: {
        $ref: 'https://a2ui.org/specification/v1_0/agent_to_renderer.json',
        description:
          'Official A2UI envelope; Memora accepts only createSurface, updateComponents, updateDataModel, deleteSurface and its documented restricted catalog profile.',
      },
      Error: object({ error: object({ code: str, message: str }, ['code', 'message']) }, ['error']),
    },
  },
  security: [{ bearerAuth: [] }, { session: [] }],
  paths: {
    '/api/health': {
      get: op('Health', { public: true, result: object({ status: { const: 'ok' } }, ['status']) }),
    },
    '/api/v1/system': {
      get: op('Owner system information', {
        owner: true,
        result: object(
          { version: str, channel: str, commit: str, health: str, updateCommand: str },
          ['version', 'channel', 'commit', 'health', 'updateCommand'],
        ),
      }),
    },
    '/api/v1/system/update-check': {
      post: op('Check GitHub for stable releases', {
        owner: true,
        result: object({ status: str, version: str, notesUrl: str }, ['status']),
      }),
    },
    '/api/auth/login': {
      post: op('Start owner session', {
        public: true,
        request: object({ password: { type: 'string', maxLength: 1024 } }, ['password']),
        result: auth,
      }),
    },
    '/api/auth/session': { get: op('Check owner session', { public: true, result: auth }) },
    '/api/auth/logout': { post: op('End owner session', { owner: true, result: auth }) },
    '/api/v1/manifest': {
      get: op('Discover protocol and profile', {
        result: object(
          {
            protocolVersion: { const: PROTOCOL_VERSION },
            catalogs: { type: 'array', items: str },
            a2uiRendererCapabilities: { type: 'object' },
            limits: { type: 'object' },
            profile: { type: 'object' },
            actions: { type: 'array', items: str },
          },
          [
            'protocolVersion',
            'catalogs',
            'a2uiRendererCapabilities',
            'limits',
            'profile',
            'actions',
          ],
        ),
      }),
    },
    '/api/v1/catalogs': {
      get: op('List catalogs', {
        result: object({ catalogs: { type: 'array', items: object({ id: str }, ['id']) } }, [
          'catalogs',
        ]),
      }),
    },
    '/api/v1/catalogs/{id}': {
      get: op('Get catalog', { params: [param('id', 'path')], result: catalog }),
    },
    '/api/v1/schemas': {
      get: op('Get official message, common and catalog schemas', {
        result: object(
          {
            catalog: { type: 'object' },
            agentToRenderer: { type: 'object' },
            commonTypes: { type: 'object' },
          },
          ['catalog', 'agentToRenderer', 'commonTypes'],
        ),
      }),
    },
    '/api/v1/examples': {
      get: op('Get synthetic examples', {
        result: object({ examples: { type: 'array', items: { type: 'object' } } }, ['examples']),
      }),
    },
    '/api/v1/openapi': { get: op('Get OpenAPI document', { result: { type: 'object' } }) },
    '/api/v1/validate': {
      post: op('Validate complete new publication', {
        request: object({ surfaceId: idSchema, messages }, ['surfaceId', 'messages']),
        result: object({ valid: { const: true } }, ['valid']),
      }),
    },
    '/api/v1/surfaces': {
      get: op('List accessible snapshots', { result: listEnvelope }),
      post: op('Create surface', {
        created: true,
        params: [key],
        request: object({ id: idSchema, ...metadata, messages }, ['id', 'name', 'messages']),
        result: snapshotEnvelope,
      }),
    },
    '/api/v1/surfaces/revisions': {
      get: op('List accessible revision index', {
        result: object(
          {
            surfaces: {
              type: 'array',
              items: object({ id: idSchema, revision }, ['id', 'revision']),
            },
          },
          ['surfaces'],
        ),
      }),
    },
    '/api/v1/surfaces/{id}': {
      get: op('Get surface', { params: [pathId], result: snapshotEnvelope }),
      patch: op('Update metadata', {
        owner: true,
        params: [pathId, key],
        request: object({ expectedRevision: revision, ...metadata }, ['expectedRevision']),
        result: snapshotEnvelope,
      }),
      delete: op('Delete surface', {
        params: [
          pathId,
          key,
          param('If-Match', 'header', { type: 'string', pattern: '^"?[1-9][0-9]*"?$' }),
        ],
        result: object({ deleted: { const: true } }, ['deleted']),
      }),
    },
    '/api/v1/surfaces/{id}/messages': {
      post: op('Apply messages', {
        params: [pathId, key],
        request: object({ expectedRevision: revision, messages }, ['expectedRevision', 'messages']),
        result: mutationResult,
      }),
    },
    '/api/v1/events': {
      get: op('Stream events', {
        params: [param('Last-Event-ID', 'header', str, false)],
        stream: true,
      }),
    },
    '/api/v1/push/config': {
      get: op('Get push configuration', {
        owner: true,
        result: object({ publicKey: str, enabled: { type: 'boolean' } }, ['publicKey', 'enabled']),
      }),
    },
    '/api/v1/push/subscriptions': {
      post: op('Register push subscription', {
        owner: true,
        request: object(
          {
            subscription: object(
              {
                endpoint: { type: 'string', format: 'uri' },
                keys: object({ p256dh: str, auth: str }, ['p256dh', 'auth']),
              },
              ['endpoint', 'keys'],
            ),
          },
          ['subscription'],
        ),
      }),
      delete: op('Remove subscription', {
        owner: true,
        request: object({ endpoint: { type: 'string', format: 'uri' } }, ['endpoint']),
      }),
    },
    '/api/v1/preferences': {
      get: op('Get preferences', { owner: true, result: preference }),
      patch: op('Set preferences', { owner: true, request: preference, result: preference }),
    },
    '/api/v1/notifications': {
      post: op('Send privacy-preserving notification', {
        request: object({ surfaceId: idSchema, title: str, body: str }, ['surfaceId']),
      }),
    },
  },
};

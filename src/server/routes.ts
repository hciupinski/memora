import { authenticate, rateLimit, requireOwner, requireScope } from './auth';
import { body, errorResponse, fail, HttpError, json } from './http';
import {
  allowedPushEndpoint,
  checkOrigin,
  hashToken,
  randomToken,
  sessionCookie,
  canonicalOrigin,
  verifyPassword,
} from './security';
import { database } from './db';
import { getSurface, listSurfaces, listRevisions, mutate } from './surfaces';
import { parseMessages, applyMessages } from '../a2ui/adapter';
import {
  CATALOG_ID,
  catalogSchema,
  componentDefinitions,
  LIMITS,
  PROTOCOL_VERSION,
} from '../a2ui/catalog';
import { demoPublications } from '../../examples/surfaces';
import { sendNotification, setVapidDetails } from 'web-push';
import { openapi } from './openapi';
import { validSurfaceId } from '../application/publication';
import agentSchema from '../a2ui/schemas/agent_to_renderer.json';
import commonSchema from '../a2ui/schemas/common_types.json';
import { transaction } from './db';
import { checkForUpdate, readiness, systemInfo } from './system-info';

function csrf(request: Request) {
  if (!checkOrigin(request.headers.get('origin'), process.env.APP_ORIGIN))
    fail(403, 'origin', 'Origin rejected');
}
function pushConfig() {
  return {
    publicKey: process.env.VAPID_PUBLIC_KEY ?? '',
    enabled: Boolean(
      process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT,
    ),
  };
}
async function notify(surfaceId: string) {
  const config = pushConfig();
  if (!config.enabled) return;
  const pref = await database().query(
    'SELECT notifications_enabled FROM preferences WHERE id=true',
  );
  if (!pref.rows[0]?.notifications_enabled) return;
  setVapidDetails(process.env.VAPID_SUBJECT!, config.publicKey, process.env.VAPID_PRIVATE_KEY!);
  const subscriptions = await database().query(
    'SELECT endpoint, subscription FROM push_subscriptions',
  );
  await Promise.allSettled(
    subscriptions.rows.map(async (row) => {
      if (!allowedPushEndpoint(row.endpoint)) return;
      try {
        await sendNotification(
          row.subscription,
          JSON.stringify({
            title: 'Memora',
            body: 'A surface was updated',
            url: `/?surface=${encodeURIComponent(surfaceId)}`,
          }),
          { TTL: 60, timeout: 5000 },
        );
      } catch (e: unknown) {
        if ([404, 410].includes((e as { statusCode?: number }).statusCode ?? 0))
          await database().query('DELETE FROM push_subscriptions WHERE endpoint=$1', [
            row.endpoint,
          ]);
      }
    }),
  );
}
// A single Node instance is the deployment model; bounds apply per instance.
const activeStreams = new Map<string, number>();
const MAX_STREAMS_PER_PRINCIPAL = 4;
const MAX_STREAMS = 100;
async function stream(
  request: Request,
  principal: Awaited<ReturnType<typeof authenticate>>,
): Promise<Response> {
  const key = `${principal.kind}:${principal.id}`;
  if (
    (activeStreams.get(key) ?? 0) >= MAX_STREAMS_PER_PRINCIPAL ||
    [...activeStreams.values()].reduce((a, b) => a + b, 0) >= MAX_STREAMS
  )
    return fail(429, 'stream_limit', 'Too many event streams');
  activeStreams.set(key, (activeStreams.get(key) ?? 0) + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const count = (activeStreams.get(key) ?? 1) - 1;
    if (count) activeStreams.set(key, count);
    else activeStreams.delete(key);
  };
  let cursor: number;
  try {
    const supplied = request.headers.get('last-event-id');
    const result = await database().query('SELECT COALESCE(max(id),0)::text AS id FROM events');
    const highWater = Number(result.rows[0].id);
    cursor =
      supplied !== null && /^\d+$/.test(supplied) && Number.isSafeInteger(Number(supplied))
        ? Math.min(Number(supplied), highWater)
        : highWater;
  } catch (error) {
    release();
    throw error;
  }
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lifetime: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const eventStream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const close = () => {
          if (closed) return;
          closed = true;
          if (timer) clearTimeout(timer);
          if (lifetime) clearTimeout(lifetime);
          release();
          try {
            controller.close();
          } catch {
            /* Already closed. */
          }
        };
        controller.enqueue(encoder.encode('event: reconcile\ndata: {}\n\n'));
        const tick = async () => {
          if (closed) return;
          try {
            await authenticate(request);
            if (closed) return;
            if ((controller.desiredSize ?? 0) <= 0) {
              close();
              return;
            }
            const q =
              principal.kind === 'owner'
                ? await database().query(
                    'SELECT id,surface_id,revision,type FROM events WHERE id>$1 ORDER BY id LIMIT 100',
                    [cursor],
                  )
                : await database().query(
                    'SELECT id,surface_id,revision,type FROM events WHERE id>$1 AND producer_id=$2 ORDER BY id LIMIT 100',
                    [cursor, principal.id],
                  );
            if (closed) return;
            for (const row of q.rows) {
              cursor = Number(row.id);
              controller.enqueue(
                encoder.encode(
                  `id: ${row.id}\ndata: ${JSON.stringify({ id: String(row.id), surfaceId: row.surface_id, revision: row.revision, type: row.type })}\n\n`,
                ),
              );
            }
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
            timer = setTimeout(tick, 3000);
          } catch {
            close();
          }
        };
        lifetime = setTimeout(close, 5 * 60 * 1000);
        request.signal.addEventListener('abort', close, { once: true });
        if (request.signal.aborted) close();
        else void tick();
      },
      cancel() {
        closed = true;
        if (timer) clearTimeout(timer);
        if (lifetime) clearTimeout(lifetime);
        release();
      },
    },
    { highWaterMark: 128 },
  );
  return new Response(eventStream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
export async function handle(request: Request): Promise<Response> {
  try {
    canonicalOrigin(process.env.APP_ORIGIN);
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    if (path === '/api/health' && method === 'GET') {
      try {
        await readiness();
        return json({ status: 'ok' });
      } catch {
        return json({ status: 'unavailable' }, 503);
      }
    }
    if (path === '/api/auth/login' && method === 'POST') {
      csrf(request);
      await rateLimit('login', 10);
      const { value } = await body(request, 4096);
      if (
        typeof value.password !== 'string' ||
        value.password.length > 1024 ||
        !process.env.OWNER_PASSWORD_HASH ||
        !(await verifyPassword(value.password, process.env.OWNER_PASSWORD_HASH))
      )
        return fail(401, 'unauthorized', 'Invalid credentials');
      const token = randomToken();
      await database().query(
        "INSERT INTO sessions(token_hash,expires_at) VALUES($1,now()+interval '7 days')",
        [hashToken(token)],
      );
      return json({ authenticated: true }, 200, {
        'Set-Cookie': sessionCookie(token, 604800, process.env.APP_ORIGIN),
      });
    }
    if (path === '/api/auth/session' && method === 'GET') {
      try {
        const p = await authenticate(request);
        return json({ authenticated: p.kind === 'owner' });
      } catch (error) {
        if (error instanceof HttpError && error.status === 401)
          return json({ authenticated: false });
        return json(
          { error: { code: 'unavailable', message: 'Session service unavailable' } },
          503,
        );
      }
    }
    const principal = await authenticate(request);
    await rateLimit(`principal:${principal.kind}:${principal.id}`, 300);
    if (path === '/api/auth/logout' && method === 'POST') {
      requireOwner(principal);
      const token = /(?:^|;\s*)memora_session=([A-Za-z0-9_-]+)/.exec(
        request.headers.get('cookie') || '',
      )?.[1];
      if (token)
        await database().query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(token)]);
      return json({ authenticated: false }, 200, {
        'Set-Cookie': sessionCookie('', 0, process.env.APP_ORIGIN),
      });
    }
    if (path === '/api/v1/system' && method === 'GET') {
      requireOwner(principal);
      await readiness();
      return json(systemInfo());
    }
    if (path === '/api/v1/system/update-check' && method === 'POST') {
      requireOwner(principal);
      return json(
        await checkForUpdate(
          process.env.MEMORA_VERSION || '',
          process.env.MEMORA_RELEASE_SOURCE || '',
        ),
      );
    }
    if (path === '/api/v1/events' && method === 'GET') {
      requireScope(principal, 'read');
      return await stream(request, principal);
    }
    if (path === '/api/v1/push/config' && method === 'GET') {
      requireOwner(principal);
      return json(pushConfig());
    }
    if (path === '/api/v1/preferences') {
      requireOwner(principal);
      if (method === 'GET') {
        const q = await database().query(
          'SELECT notifications_enabled FROM preferences WHERE id=true',
        );
        return json({ notificationsEnabled: q.rows[0]?.notifications_enabled ?? false });
      }
      if (method === 'PATCH') {
        const { value } = await body(request);
        if (typeof value.notificationsEnabled !== 'boolean')
          return fail(400, 'invalid_preferences', 'Expected notificationsEnabled');
        await database().query(
          'INSERT INTO preferences(id,notifications_enabled) VALUES(true,$1) ON CONFLICT(id) DO UPDATE SET notifications_enabled=$1',
          [value.notificationsEnabled],
        );
        return json({ notificationsEnabled: value.notificationsEnabled });
      }
    }
    if (path === '/api/v1/push/subscriptions') {
      requireOwner(principal);
      const { value } = await body(request, 16384);
      if (method === 'POST') {
        const subscription = value.subscription as
          { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
        if (
          !subscription ||
          typeof subscription.endpoint !== 'string' ||
          !allowedPushEndpoint(subscription.endpoint) ||
          typeof subscription.keys?.p256dh !== 'string' ||
          typeof subscription.keys?.auth !== 'string' ||
          subscription.endpoint.length > 2048 ||
          subscription.keys.p256dh.length > 256 ||
          subscription.keys.auth.length > 256
        )
          return fail(400, 'invalid_subscription', 'Invalid push subscription');
        await transaction(async (client) => {
          await client.query("SELECT pg_advisory_xact_lock(hashtext('memora-push-subscriptions'))");
          const count = await client.query(
            'SELECT count(*)::int AS count FROM push_subscriptions WHERE endpoint<>$1',
            [subscription.endpoint],
          );
          if (count.rows[0].count >= 20)
            return fail(409, 'subscription_limit', 'Subscription limit reached');
          await client.query(
            'INSERT INTO push_subscriptions(endpoint,subscription) VALUES($1,$2) ON CONFLICT(endpoint) DO UPDATE SET subscription=$2',
            [subscription.endpoint, subscription],
          );
        });
        return json({ ok: true });
      }
      if (method === 'DELETE') {
        if (typeof value.endpoint !== 'string')
          return fail(400, 'invalid_subscription', 'Invalid endpoint');
        await database().query('DELETE FROM push_subscriptions WHERE endpoint=$1', [
          value.endpoint,
        ]);
        return json({ ok: true });
      }
    }
    if (path === '/api/v1/notifications' && method === 'POST') {
      requireScope(principal, 'notify');
      const { value } = await body(request);
      if (typeof value.surfaceId !== 'string')
        return fail(400, 'invalid_surface', 'Surface required');
      await getSurface(principal, value.surfaceId);
      await notify(value.surfaceId);
      return json({ ok: true });
    }
    requireScope(principal, method === 'GET' || path === '/api/v1/validate' ? 'read' : 'publish');
    if (method === 'GET') {
      if (path === '/api/v1/manifest')
        return json({
          protocolVersion: PROTOCOL_VERSION,
          a2uiRendererCapabilities: { '1.0': { supportedCatalogIds: [CATALOG_ID] } },
          profile: {
            validation:
              'A new publication must produce a complete rooted surface; updates validate against persisted state.',
            lifecycle: ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'],
            restrictions: [
              'Every component must be reachable from root',
              'Data model root must be an object',
              'No templates, functions, remote resources, arbitrary actions or catalog overrides',
              'Bindings use absolute JSON Pointers',
              'Deleted surface identifiers cannot be reused',
            ],
            validateEndpoint: 'Validates a complete new publication only.',
          },
          catalogs: [CATALOG_ID],
          limits: LIMITS,
          actions: [],
        });
      if (path === '/api/v1/catalogs') return json({ catalogs: [{ id: CATALOG_ID }] });
      if (path.startsWith('/api/v1/catalogs/')) {
        if (decodeURIComponent(path.slice('/api/v1/catalogs/'.length)) !== CATALOG_ID)
          return fail(404, 'not_found', 'Catalog not found');
        return json({ id: CATALOG_ID, schema: catalogSchema, components: componentDefinitions });
      }
      if (path === '/api/v1/schemas')
        return json({
          catalog: catalogSchema,
          agentToRenderer: agentSchema,
          commonTypes: commonSchema,
        });
      if (path === '/api/v1/examples') return json({ examples: demoPublications });
      if (path === '/api/v1/openapi') return json(openapi);
      if (path === '/api/v1/surfaces') return json({ surfaces: await listSurfaces(principal) });
      if (path === '/api/v1/surfaces/revisions')
        return json({ surfaces: await listRevisions(principal) });
      const match = /^\/api\/v1\/surfaces\/([^/]+)$/.exec(path);
      if (match)
        return json({ surface: await getSurface(principal, decodeURIComponent(match[1])) });
    }
    if (path === '/api/v1/validate' && method === 'POST') {
      const { value } = await body(request);
      if (!validSurfaceId(value.surfaceId))
        return fail(400, 'invalid_id', 'Surface identifier required');
      try {
        const result = applyMessages(null, parseMessages(value.messages), value.surfaceId);
        if (!result) throw new Error('No surface');
        return json({ valid: true });
      } catch {
        return fail(400, 'invalid_messages', 'Invalid A2UI messages');
      }
    }
    const match = /^\/api\/v1\/surfaces(?:\/([^/]+)(\/messages)?)?$/.exec(path);
    if (
      match &&
      ((method === 'POST' && (!match[1] || match[2])) ||
        (['PATCH', 'DELETE'].includes(method) && match[1] && !match[2]))
    ) {
      if (method === 'PATCH') requireOwner(principal);
      let value: Record<string, unknown>;
      let raw: string;
      if (method === 'DELETE') {
        const revision = request.headers.get('if-match')?.replace(/^"|"$/g, '');
        value = { expectedRevision: Number(revision) };
        raw = revision ?? '';
      } else ({ value, raw } = await body(request));
      const result = await mutate(
        principal,
        method,
        path,
        request.headers.get('idempotency-key'),
        raw,
        value,
        match[1] ? decodeURIComponent(match[1]) : undefined,
      );
      if (method !== 'DELETE' && !result.replay) {
        const surfaceId = match[1] ? decodeURIComponent(match[1]) : value.id;
        if (typeof surfaceId === 'string') await notify(surfaceId).catch(() => undefined);
      }
      return json(result.response, result.status);
    }
    return fail(404, 'not_found', 'Endpoint not found');
  } catch (error) {
    return errorResponse(error);
  }
}

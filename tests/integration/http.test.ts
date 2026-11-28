import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { database } from '../../src/server/db';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { demoPublications } from '../../examples/surfaces';
import { handle } from '../../src/server/routes';
import { hashPassword, hashToken } from '../../src/server/security';
const url = process.env.TEST_DATABASE_URL;
const token = 'test-token-012345678901234567890123456789';
const other = 'other-token-01234567890123456789012345678';
const origin = 'http://localhost:3000';
const call = (
  path: string,
  method = 'GET',
  value?: unknown,
  credential = token,
  headers: Record<string, string> = {},
) =>
  handle(
    new Request(origin + path, {
      method,
      headers: {
        authorization: `Bearer ${credential}`,
        ...(value === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    }),
  );
describe.skipIf(!url)('HTTP and PostgreSQL integration', () => {
  let pool: Pool;
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.APP_ORIGIN = origin;
    process.env.OWNER_PASSWORD_HASH = await hashPassword('test password longer than twelve');
    pool = new Pool({ connectionString: url });
    await pool.query(await readFile('migrations/001_initial.sql', 'utf8'));
    await pool.query(await readFile('migrations/002_surface_ids.sql', 'utf8'));
    await pool.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    await pool.query(
      "INSERT INTO schema_migrations(name) VALUES ('001_initial.sql'), ('002_surface_ids.sql') ON CONFLICT DO NOTHING",
    );
    await pool.query("DELETE FROM credentials WHERE id IN ('http-producer','http-other')");
    await pool.query("DELETE FROM surfaces WHERE id='http-surface'");
    await pool.query("DELETE FROM surface_ids WHERE id='http-surface'");
    await pool.query(
      "DELETE FROM idempotency WHERE principal_id IN ('producer:http-producer','producer:http-other')",
    );
    await pool.query('INSERT INTO credentials(id,token_hash,scopes) VALUES($1,$2,$3),($4,$5,$3)', [
      'http-producer',
      hashToken(token),
      ['read', 'publish', 'notify'],
      'http-other',
      hashToken(other),
    ]);
  });
  afterAll(async () => {
    await pool?.end();
  });
  it('authenticates, rejects cross-origin login, and revokes sessions', async () => {
    const bad = await handle(
      new Request(origin + '/api/auth/login', {
        method: 'POST',
        headers: { origin: 'https://evil.test', 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'test password longer than twelve' }),
      }),
    );
    expect(bad.status).toBe(403);
    const login = await handle(
      new Request(origin + '/api/auth/login', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'test password longer than twelve' }),
      }),
    );
    expect(login.status).toBe(200);
    expect(login.headers.get('set-cookie')).not.toContain('Secure');
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    expect((await call('/api/v1/system')).status).toBe(403);
    expect(
      (
        await handle(
          new Request(origin + '/api/v1/system/update-check', {
            method: 'POST',
            headers: { cookie },
          }),
        )
      ).status,
    ).toBe(403);
    const updates = await handle(
      new Request(origin + '/api/v1/system/update-check', {
        method: 'POST',
        headers: { cookie, origin },
      }),
    );
    expect(await updates.json()).toEqual({ status: 'disabled' });
    const session = await handle(
      new Request(origin + '/api/auth/session', { headers: { cookie } }),
    );
    expect(await session.json()).toEqual({ authenticated: true });
    const query = vi
      .spyOn(database(), 'query')
      .mockRejectedValueOnce(new Error('database offline') as never);
    const unavailable = await handle(
      new Request(origin + '/api/auth/session', { headers: { cookie } }),
    );
    expect(unavailable.status).toBe(503);
    query.mockRestore();
    const pref = await handle(
      new Request(origin + '/api/v1/preferences', {
        method: 'PATCH',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ notificationsEnabled: true }),
      }),
    );
    expect(pref.status).toBe(200);
    const endpoint = 'https://fcm.googleapis.com/fcm/send/synthetic';
    const subscribe = await handle(
      new Request(origin + '/api/v1/push/subscriptions', {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({
          subscription: { endpoint, keys: { p256dh: 'synthetic', auth: 'synthetic' } },
        }),
      }),
    );
    expect(subscribe.status).toBe(200);
    const remove = await handle(
      new Request(origin + '/api/v1/push/subscriptions', {
        method: 'DELETE',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      }),
    );
    expect(remove.status).toBe(200);
    const logout = await handle(
      new Request(origin + '/api/auth/logout', { method: 'POST', headers: { cookie, origin } }),
    );
    expect(logout.status).toBe(200);
    const expired = await handle(
      new Request(origin + '/api/auth/session', { headers: { cookie } }),
    );
    expect(await expired.json()).toEqual({ authenticated: false });
  });
  it('reports unavailable when a required migration is missing', async () => {
    await pool.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    await pool.query(
      "INSERT INTO schema_migrations(name) VALUES ('001_initial.sql'), ('002_surface_ids.sql') ON CONFLICT DO NOTHING",
    );
    expect((await handle(new Request(origin + '/api/health'))).status).toBe(200);
    await pool.query(
      "INSERT INTO schema_migrations(name) VALUES ('999_future.sql') ON CONFLICT DO NOTHING",
    );
    try {
      expect((await handle(new Request(origin + '/api/health'))).status).toBe(503);
    } finally {
      await pool.query("DELETE FROM schema_migrations WHERE name='999_future.sql'");
    }
    await pool.query("DELETE FROM schema_migrations WHERE name='002_surface_ids.sql'");
    try {
      expect((await handle(new Request(origin + '/api/health'))).status).toBe(503);
    } finally {
      await pool.query(
        "INSERT INTO schema_migrations(name) VALUES ('002_surface_ids.sql') ON CONFLICT DO NOTHING",
      );
    }
  });
  it('enforces producer isolation, atomic invalid updates and body-bound replay', async () => {
    const original = demoPublications[0];
    const manifest = await (await call('/api/v1/manifest')).json();
    expect(manifest.a2uiRendererCapabilities['1.0'].supportedCatalogIds).toEqual([
      'urn:memora:catalog:1.0.0',
    ]);
    expect(manifest.profile.validateEndpoint).toContain('complete new');
    const discovery = await (await call('/api/v1/openapi')).json();
    expect(discovery.paths['/api/v1/surfaces/{id}'].patch.security).toEqual([{ session: [] }]);
    expect(
      (await call('/api/v1/validate', 'POST', { surfaceId: 'invalid id', messages: [] })).status,
    ).toBe(400);
    const sample = {
      ...original,
      id: 'http-surface',
      messages: JSON.parse(
        JSON.stringify(original.messages).replaceAll(original.id, 'http-surface'),
      ),
    };
    const created = await call('/api/v1/surfaces', 'POST', sample, token, {
      'Idempotency-Key': 'http-create-key',
    });
    expect(created.status).toBe(201);
    expect(
      (
        await call('/api/v1/surfaces', 'POST', sample, token, {
          'Idempotency-Key': 'http-create-key',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await call('/api/v1/surfaces', 'POST', { ...sample, name: 'changed' }, token, {
          'Idempotency-Key': 'http-create-key',
        })
      ).status,
    ).toBe(409);
    expect((await call('/api/v1/surfaces/http-surface', 'GET', undefined, other)).status).toBe(404);
    expect(
      (
        await call('/api/v1/surfaces/http-surface', 'DELETE', undefined, other, {
          'Idempotency-Key': 'other-delete-key',
          'If-Match': '1',
        })
      ).status,
    ).toBe(404);
    expect(
      (await call('/api/v1/notifications', 'POST', { surfaceId: 'http-surface' }, other)).status,
    ).toBe(404);
    expect(
      (
        await call(
          '/api/v1/surfaces/http-surface/messages',
          'POST',
          { expectedRevision: 1, messages: [{ bad: true }] },
          token,
          { 'Idempotency-Key': 'http-invalid-key' },
        )
      ).status,
    ).toBe(400);
    const restored = await call('/api/v1/surfaces/http-surface');
    const before = (await restored.json()).surface;
    expect(before.revision).toBe(1);
    const dataUpdate = {
      expectedRevision: 1,
      messages: [
        {
          version: '1.0',
          updateDataModel: { surfaceId: 'http-surface', path: '/value', value: 'Updated' },
        },
      ],
    };
    const updated = await call(
      '/api/v1/surfaces/http-surface/messages',
      'POST',
      dataUpdate,
      token,
      { 'Idempotency-Key': 'http-update-key' },
    );
    expect(updated.status).toBe(200);
    const latest = (await updated.json()).surface;
    expect(latest.revision).toBe(2);
    expect(latest.components).toEqual(before.components);
    expect(latest.dataModel.value).toBe('Updated');
    const futureStream = await call('/api/v1/events', 'GET', undefined, token, {
      'Last-Event-ID': '9007199254740991',
    });
    const futureReader = futureStream.body!.getReader();
    await futureReader.read();
    await futureReader.read();
    const futureId = `after-restore-${crypto.randomUUID()}`;
    const restoredSample = {
      ...original,
      id: futureId,
      messages: JSON.parse(JSON.stringify(original.messages).replaceAll(original.id, futureId)),
    };
    expect(
      (
        await call('/api/v1/surfaces', 'POST', restoredSample, token, {
          'Idempotency-Key': `future-${futureId}`,
        })
      ).status,
    ).toBe(201);
    const postRestoreEvent = await futureReader.read();
    expect(new TextDecoder().decode(postRestoreEvent.value)).toContain(futureId);
    await futureReader.cancel();
    const index = await call('/api/v1/surfaces/revisions');
    expect((await index.json()).surfaces).toContainEqual({ id: 'http-surface', revision: 2 });
    const privateIndex = await call('/api/v1/surfaces/revisions', 'GET', undefined, other);
    expect((await privateIndex.json()).surfaces).not.toContainEqual({
      id: 'http-surface',
      revision: 2,
    });
    const streams = await Promise.all(Array.from({ length: 4 }, () => call('/api/v1/events')));
    expect(streams.map((x) => x.status)).toEqual([200, 200, 200, 200]);
    expect((await call('/api/v1/events')).status).toBe(429);
    const freshReader = streams[0].body!.getReader();
    const freshFirst = await freshReader.read();
    const freshSecond = await freshReader.read();
    expect(
      new TextDecoder().decode(freshFirst.value) + new TextDecoder().decode(freshSecond.value),
    ).not.toContain('http-surface');
    await freshReader.cancel();
    await Promise.all(streams.slice(1).map((x) => x.body!.cancel()));
    const stream = await call('/api/v1/events', 'GET', undefined, token, { 'Last-Event-ID': '0' });
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    const chunk1 = await reader.read();
    const chunk2 = await reader.read();
    const events = new TextDecoder().decode(chunk1.value) + new TextDecoder().decode(chunk2.value);
    expect(events).toContain('http-surface');
    const last = await pool.query(
      "SELECT max(id)::text AS id FROM events WHERE surface_id='http-surface'",
    );
    await reader.cancel();
    const reconnect = await call('/api/v1/events', 'GET', undefined, other, {
      'Last-Event-ID': last.rows[0].id,
    });
    const otherReader = reconnect.body!.getReader();
    const a = await otherReader.read();
    const b = await otherReader.read();
    expect(new TextDecoder().decode(a.value) + new TextDecoder().decode(b.value)).not.toContain(
      'http-surface',
    );
    await otherReader.cancel();
    const deleted = await call(
      '/api/v1/surfaces/http-surface/messages',
      'POST',
      {
        expectedRevision: 2,
        messages: [{ version: '1.0', deleteSurface: { surfaceId: 'http-surface' } }],
      },
      token,
      { 'Idempotency-Key': 'http-delete-msg' },
    );
    expect(deleted.status).toBe(200);
    expect((await call('/api/v1/surfaces/http-surface')).status).toBe(404);
    const live = await call('/api/v1/events');
    const liveReader = live.body!.getReader();
    await liveReader.read();
    await liveReader.read();
    await pool.query("UPDATE credentials SET revoked_at=now() WHERE id='http-producer'");
    let liveResult = await liveReader.read();
    while (!liveResult.done) liveResult = await liveReader.read();
    expect(liveResult.done).toBe(true);
    expect((await call('/api/v1/surfaces')).status).toBe(401);
  });
});

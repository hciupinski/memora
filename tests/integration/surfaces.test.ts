import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { demoPublications } from '../../examples/surfaces';
import { mutate, getSurface } from '../../src/server/surfaces';
const url = process.env.TEST_DATABASE_URL;
const owner = {
  id: 'owner',
  kind: 'owner' as const,
  scopes: ['read', 'publish', 'notify'] as ('read' | 'publish' | 'notify')[],
};
const producer = {
  id: 'test-producer',
  kind: 'producer' as const,
  scopes: ['read', 'publish'] as ('read' | 'publish' | 'notify')[],
};
const other = { ...producer, id: 'other-producer' };
describe.skipIf(!url)('PostgreSQL surface transactions', () => {
  let pool: Pool;
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    pool = new Pool({ connectionString: url });
    await pool.query(await readFile('migrations/001_initial.sql', 'utf8'));
    await pool.query(await readFile('migrations/002_surface_ids.sql', 'utf8'));
    await pool.query(
      "DELETE FROM idempotency WHERE principal_id IN ('producer:test-producer','producer:other-producer','owner:owner')",
    );
    await pool.query(
      "DELETE FROM surface_ids WHERE id IN ('integration-surface','event-order-surface')",
    );
    await pool.query(
      "DELETE FROM surfaces WHERE producer_id IN ('test-producer','other-producer')",
    );
  });
  afterAll(async () => {
    await pool?.end();
    const { database } = await import('../../src/server/db');
    await database().end();
  });
  it('isolates producers and atomically enforces revision and body-bound idempotency', async () => {
    const original = demoPublications[0];
    const sample = {
      ...original,
      id: 'integration-surface',
      messages: JSON.parse(
        JSON.stringify(original.messages).replaceAll(original.id, 'integration-surface'),
      ),
    };
    const raw = JSON.stringify(sample);
    const first = await mutate(
      producer,
      'POST',
      '/api/v1/surfaces',
      'test-create-key',
      raw,
      sample,
    );
    expect(first.status).toBe(201);
    expect(
      (await mutate(producer, 'POST', '/api/v1/surfaces', 'test-create-key', raw, sample)).response,
    ).toEqual(first.response);
    await expect(
      mutate(producer, 'POST', '/api/v1/surfaces', 'test-create-key', raw + ' ', sample),
    ).rejects.toMatchObject({ status: 409 });
    await expect(getSurface(other, sample.id)).rejects.toMatchObject({ code: 'not_found' });
    expect((await getSurface(owner, sample.id)).revision).toBe(1);
    const update = { expectedRevision: 1, name: 'Renamed' };
    const writes = await Promise.allSettled(
      ['race-key-1', 'race-key-2'].map((key) =>
        mutate(
          owner,
          'PATCH',
          `/api/v1/surfaces/${sample.id}`,
          key,
          JSON.stringify(update),
          update,
          sample.id,
        ),
      ),
    );
    expect(writes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(writes.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await getSurface(owner, sample.id)).revision).toBe(2);
  });
  it('serializes event allocation across independent transactions until commit', async () => {
    const client = await pool.connect();
    await client.query('BEGIN');
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('memora-events'))");
      const low = await client.query(
        "INSERT INTO events(surface_id,producer_id,revision,type,actor_id) VALUES('delayed-event','test-producer',1,'updated','producer:test-producer') RETURNING id",
      );
      const original = demoPublications[0];
      const sample = {
        ...original,
        id: 'event-order-surface',
        messages: JSON.parse(
          JSON.stringify(original.messages).replaceAll(original.id, 'event-order-surface'),
        ),
      };
      await pool.query("DELETE FROM surfaces WHERE id='event-order-surface'");
      await pool.query(
        "DELETE FROM idempotency WHERE principal_id='producer:test-producer' AND key='event-order-key'",
      );
      let finished = false;
      const later = mutate(
        producer,
        'POST',
        '/api/v1/surfaces',
        'event-order-key',
        JSON.stringify(sample),
        sample,
      ).then((result) => {
        finished = true;
        return result;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(finished).toBe(false);
      await client.query('COMMIT');
      await later;
      const high = await pool.query(
        "SELECT id FROM events WHERE surface_id='event-order-surface' ORDER BY id DESC LIMIT 1",
      );
      expect(BigInt(high.rows[0].id)).toBeGreaterThan(BigInt(low.rows[0].id));
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
  it('never reuses a deleted surface id for a different producer', async () => {
    const original = demoPublications[0];
    const id = `aba-${crypto.randomUUID()}`;
    const sample = {
      ...original,
      id,
      messages: JSON.parse(JSON.stringify(original.messages).replaceAll(original.id, id)),
    };
    await mutate(
      producer,
      'POST',
      '/api/v1/surfaces',
      `create-${id}`,
      JSON.stringify(sample),
      sample,
    );
    await mutate(
      owner,
      'DELETE',
      `/api/v1/surfaces/${id}`,
      `delete-${id}`,
      '1',
      { expectedRevision: 1 },
      id,
    );
    await expect(
      mutate(other, 'POST', '/api/v1/surfaces', `replace-${id}`, JSON.stringify(sample), sample),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      mutate(
        owner,
        'PATCH',
        `/api/v1/surfaces/${id}`,
        `stale-${id}`,
        '{}',
        { expectedRevision: 1, name: 'stale' },
        id,
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      mutate(
        owner,
        'DELETE',
        `/api/v1/surfaces/${id}`,
        `stale-delete-${id}`,
        '1',
        { expectedRevision: 1 },
        id,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});

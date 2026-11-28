import { createHash } from 'node:crypto';
import type { Principal, SurfaceSnapshot } from '../core/types';
import { applyMessages, parseMessages, validateSnapshot } from '../a2ui/adapter';
import { CATALOG_ID } from '../a2ui/catalog';
import { database, transaction } from './db';
import { fail } from './http';
import type { PoolClient } from 'pg';
import {
  validSurfaceId,
  publicationMetadata,
  authorizeSurface,
  checkRevision,
} from '../application/publication';

function content(previous: SurfaceSnapshot | null, input: unknown, id: string) {
  try {
    return applyMessages(previous, parseMessages(input), id);
  } catch {
    return fail(400, 'invalid_messages', 'Invalid A2UI messages');
  }
}
export async function listSurfaces(p: Principal): Promise<SurfaceSnapshot[]> {
  const q =
    p.kind === 'owner'
      ? await database().query('SELECT snapshot FROM surfaces ORDER BY updated_at DESC')
      : await database().query(
          'SELECT snapshot FROM surfaces WHERE producer_id=$1 ORDER BY updated_at DESC',
          [p.id],
        );
  return q.rows.map((r) => validateSnapshot(r.snapshot));
}
export async function listRevisions(p: Principal): Promise<{ id: string; revision: number }[]> {
  const q =
    p.kind === 'owner'
      ? await database().query('SELECT id,revision FROM surfaces ORDER BY id')
      : await database().query(
          'SELECT id,revision FROM surfaces WHERE producer_id=$1 ORDER BY id',
          [p.id],
        );
  return q.rows.map((r) => ({ id: r.id as string, revision: r.revision as number }));
}
export async function getSurface(p: Principal, id: string): Promise<SurfaceSnapshot> {
  const q = await database().query('SELECT snapshot FROM surfaces WHERE id=$1', [id]);
  if (!q.rows.length) return fail(404, 'not_found', 'Surface not found');
  const snapshot = validateSnapshot(q.rows[0].snapshot);
  authorizeSurface(p, snapshot);
  return snapshot;
}
export async function mutate(
  p: Principal,
  method: string,
  path: string,
  key: string | null,
  raw: string,
  input: Record<string, unknown>,
  id?: string,
): Promise<{ status: number; response: unknown; replay?: boolean }> {
  if (!key || !/^[\x21-\x7e]{8,128}$/.test(key))
    return fail(400, 'idempotency_key', 'A valid Idempotency-Key is required');
  const hash = createHash('sha256')
    .update(method + '\n' + path + '\n' + raw)
    .digest('hex');
  return transaction(async (client: PoolClient) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      p.kind + ':' + p.id + ':' + key,
    ]);
    const prior = await client.query(
      'SELECT request_hash,status,response FROM idempotency WHERE principal_id=$1 AND key=$2',
      [p.kind + ':' + p.id, key],
    );
    if (prior.rows.length) {
      if (prior.rows[0].request_hash !== hash)
        return fail(409, 'idempotency_conflict', 'Idempotency key already used');
      return { status: prior.rows[0].status, response: prior.rows[0].response, replay: true };
    }
    let result: { status: number; response: unknown };
    if (!id) {
      if (!validSurfaceId(input.id)) return fail(400, 'invalid_id', 'Invalid surface identifier');
      const claimed = await client.query(
        'INSERT INTO surface_ids(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',
        [input.id],
      );
      if (!claimed.rowCount) return fail(409, 'exists', 'Surface identifier is already reserved');
      const now = new Date().toISOString();
      const data = content(null, input.messages, input.id);
      if (!data) return fail(400, 'invalid_messages', 'Messages must create a surface');
      const snapshot = validateSnapshot({
        ...data,
        ...publicationMetadata(input),
        id: input.id,
        protocolVersion: '1.0',
        catalogId: CATALOG_ID,
        catalogVersion: '1.0.0',
        revision: 1,
        producerId: p.id,
        createdAt: now,
        updatedAt: now,
      });
      try {
        await client.query(
          'INSERT INTO surfaces(id,producer_id,revision,snapshot) VALUES($1,$2,1,$3)',
          [snapshot.id, p.id, snapshot],
        );
      } catch (e: unknown) {
        if ((e as { code?: string }).code === '23505')
          return fail(409, 'exists', 'Surface already exists');
        throw e;
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtext('memora-events'))");
      await client.query(
        "INSERT INTO events(surface_id,producer_id,revision,type,actor_id) VALUES($1,$2,1,'updated',$3)",
        [snapshot.id, p.id, p.kind + ':' + p.id],
      );
      result = { status: 201, response: { surface: snapshot } };
    } else {
      if (!validSurfaceId(id)) return fail(404, 'not_found', 'Surface not found');
      const q = await client.query('SELECT snapshot FROM surfaces WHERE id=$1 FOR UPDATE', [id]);
      if (!q.rows.length) return fail(404, 'not_found', 'Surface not found');
      const old = validateSnapshot(q.rows[0].snapshot);
      authorizeSurface(p, old);
      checkRevision(input.expectedRevision, old.revision);
      const revision = old.revision + 1;
      const nextContent =
        method !== 'DELETE' && path.endsWith('/messages') ? content(old, input.messages, id) : old;
      if (method === 'DELETE' || nextContent === null) {
        await client.query('DELETE FROM surfaces WHERE id=$1', [id]);
        await client.query("SELECT pg_advisory_xact_lock(hashtext('memora-events'))");
        await client.query(
          "INSERT INTO events(surface_id,producer_id,revision,type,actor_id) VALUES($1,$2,$3,'deleted',$4)",
          [id, old.producerId, revision, p.kind + ':' + p.id],
        );
        result = { status: 200, response: { deleted: true } };
      } else {
        const next = validateSnapshot({
          ...old,
          ...nextContent,
          ...(method === 'PATCH' ? publicationMetadata(input, old) : {}),
          revision,
          updatedAt: new Date().toISOString(),
        });
        await client.query(
          'UPDATE surfaces SET revision=$2,snapshot=$3,updated_at=now() WHERE id=$1',
          [id, revision, next],
        );
        await client.query("SELECT pg_advisory_xact_lock(hashtext('memora-events'))");
        await client.query(
          "INSERT INTO events(surface_id,producer_id,revision,type,actor_id) VALUES($1,$2,$3,'updated',$4)",
          [id, old.producerId, revision, p.kind + ':' + p.id],
        );
        result = { status: 200, response: { surface: next } };
      }
    }
    await client.query(
      'INSERT INTO idempotency(principal_id,key,request_hash,status,response) VALUES($1,$2,$3,$4,$5)',
      [p.kind + ':' + p.id, key, hash, result.status, result.response],
    );
    return result;
  });
}

import { readFile, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { demoPublications } from '../../examples/surfaces';
export const token = 'memora_e2e_producer_token_1234567890';
export const otherToken = 'memora_e2e_other_token_123456789000';
export default async function setup() {
  const url =
    process.env.E2E_DATABASE_URL || 'postgres://memora:development-only@127.0.0.1:54329/memora_e2e';
  if (!new URL(url).pathname.toLowerCase().includes('e2e'))
    throw new Error('E2E_DATABASE_URL must name a dedicated database containing e2e');
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const file of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
      await pool.query(await readFile(`migrations/${file}`, 'utf8'));
      await pool.query('INSERT INTO schema_migrations(name) VALUES ($1) ON CONFLICT DO NOTHING', [
        file,
      ]);
    }
    await pool.query(
      'TRUNCATE credentials, sessions, surfaces, surface_ids, events, idempotency, rate_limits, push_subscriptions, preferences RESTART IDENTITY',
    );
    for (const [id, value] of [
      ['e2e-producer', token],
      ['e2e-other', otherToken],
    ])
      await pool.query('INSERT INTO credentials(id, token_hash, scopes) VALUES ($1,$2,$3)', [
        id,
        createHash('sha256').update(value).digest('hex'),
        ['read', 'publish'],
      ]);
  } finally {
    await pool.end();
  }
  const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:3100';
  const health = await fetch(`${base}/api/health`);
  if (!health.ok) throw new Error(`Packaged application readiness failed: ${health.status}`);
  for (const original of demoPublications) {
    const id = `e2e-${original.id}`;
    const publication = {
      ...original,
      id,
      messages: JSON.parse(JSON.stringify(original.messages).replaceAll(original.id, id)),
    };
    const result = await fetch(`${base}/api/v1/surfaces`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify(publication),
    });
    if (!result.ok)
      throw new Error(`Seeding ${id} failed: ${result.status} ${await result.text()}`);
  }
}

import { database } from '../src/server/db';
if (!process.argv.includes('--confirm'))
  throw new Error('Pass --confirm to delete all Memora database data');
if (process.env.NODE_ENV === 'production')
  throw new Error('Database reset is disabled in production');
const db = database();
try {
  await db.query(
    'DROP TABLE IF EXISTS surface_ids, schema_migrations, credentials, sessions, surfaces, events, idempotency, rate_limits, push_subscriptions, preferences CASCADE',
  );
  console.log('Database reset');
} finally {
  await db.end();
}

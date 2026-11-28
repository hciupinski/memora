import { readdir, readFile } from 'node:fs/promises';
import { database } from '../src/server/db';
import { checkMigrationLedger } from '../src/server/migrations';
const db = database();
try {
  if (process.argv.slice(2).length) {
    if (process.argv.slice(2).join(' ') !== '--check')
      throw new Error('Usage: db-migrate [--check]');
    await checkMigrationLedger();
    console.log('Migration ledger matches');
  } else {
    await db.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const name of (await readdir('migrations')).filter((n) => n.endsWith('.sql')).sort()) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext('memora-migrations'))");
        const seen = await client.query('SELECT 1 FROM schema_migrations WHERE name=$1', [name]);
        if (!seen.rowCount) {
          await client.query(await readFile(`migrations/${name}`, 'utf8'));
          await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [name]);
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
    console.log('Migrations applied');
  }
} finally {
  await db.end();
}

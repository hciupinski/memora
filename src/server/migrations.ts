import { readdir } from 'node:fs/promises';
import { database } from './db';

export function sameMigrationLedger(expected: string[], applied: string[]): boolean {
  const names = new Set(applied);
  return (
    expected.length > 0 &&
    expected.length === applied.length &&
    expected.every((name) => names.has(name))
  );
}
export async function checkMigrationLedger(): Promise<void> {
  const expected = (await readdir('migrations')).filter((name) => name.endsWith('.sql'));
  const result = await database().query('SELECT name FROM schema_migrations');
  if (
    !sameMigrationLedger(
      expected,
      result.rows.map((row) => row.name),
    )
  )
    throw new Error('Database migration ledger does not match this release');
}

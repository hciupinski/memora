import { expect, it } from 'vitest';
import { sameMigrationLedger } from '../../src/server/migrations';

it('requires exactly the expected migration ledger, regardless of order', () => {
  expect(sameMigrationLedger(['001.sql', '002.sql'], ['002.sql', '001.sql'])).toBe(true);
  expect(sameMigrationLedger(['001.sql', '002.sql'], ['001.sql'])).toBe(false);
  expect(sameMigrationLedger(['001.sql'], ['001.sql', '999.sql'])).toBe(false);
});

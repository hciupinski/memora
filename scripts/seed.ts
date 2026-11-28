import { demoPublications } from '../examples/surfaces';
import { mutate } from '../src/server/surfaces';
import { database } from '../src/server/db';
if (process.env.NODE_ENV === 'production') throw new Error('Seed is disabled in production');
try {
  for (const publication of demoPublications) {
    const existing = await database().query('SELECT 1 FROM surfaces WHERE id=$1', [publication.id]);
    if (!existing.rowCount)
      await mutate(
        { id: 'owner', kind: 'owner', scopes: ['read', 'publish', 'notify'] },
        'POST',
        '/api/v1/surfaces',
        `seed-${publication.id}`,
        JSON.stringify(publication),
        publication,
      );
  }
  console.log('Synthetic demo surfaces seeded');
} finally {
  await database().end();
}

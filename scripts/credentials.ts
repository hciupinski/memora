import { database } from '../src/server/db';
import { hashPassword, hashToken, randomToken } from '../src/server/security';
const [action, id, scopesArg] = process.argv.slice(2);
if (action === 'password' || action === 'password-stdin') {
  let password = process.env.MEMORA_NEW_PASSWORD;
  if (action === 'password-stdin') {
    if (id || scopesArg) throw new Error('password-stdin accepts no arguments');
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.from(chunk));
      if (chunks.reduce((size, part) => size + part.length, 0) > 4096)
        throw new Error('Password input too long');
    }
    password = Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\r?\n$/, '');
  }
  if (!password || password.length < 12 || password.length > 1024)
    throw new Error('Password must contain between 12 and 1024 characters');
  console.log(await hashPassword(password));
} else if (action === 'sessions-revoke') {
  const db = database();
  try {
    await db.query('DELETE FROM sessions');
    console.log('All owner sessions revoked');
  } finally {
    await db.end();
  }
} else if (action === 'create' || action === 'revoke') {
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) || id === 'owner')
    throw new Error('Provide a valid producer id');
  const db = database();
  try {
    if (action === 'create') {
      const scopes = (scopesArg || 'read,publish').split(',');
      if (!scopes.length || scopes.some((s) => !['read', 'publish', 'notify'].includes(s)))
        throw new Error('Scopes must be read,publish,notify');
      const token = randomToken();
      await db.query('INSERT INTO credentials(id,token_hash,scopes) VALUES($1,$2,$3)', [
        id,
        hashToken(token),
        scopes,
      ]);
      console.log(`Bearer token (shown once): ${token}`);
    } else {
      const result = await db.query(
        'UPDATE credentials SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL',
        [id],
      );
      if (!result.rowCount) throw new Error('Active credential not found');
      console.log('Credential revoked');
    }
  } finally {
    await db.end();
  }
} else
  throw new Error(
    'Usage: credentials password | password-stdin | sessions-revoke | create <producer-id> [read,publish,notify] | revoke <producer-id>',
  );

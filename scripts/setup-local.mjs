import { readFile, writeFile, access } from 'node:fs/promises';
import { scryptSync, randomBytes } from 'node:crypto';

try {
  await access('.env');
  console.log('.env already exists; leaving it unchanged.');
} catch {
  const password = 'memora-development-only';
  const salt = randomBytes(16).toString('hex');
  const hash = `scrypt:${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
  const template = await readFile('.env.example', 'utf8');
  await writeFile('.env', template.replace('OWNER_PASSWORD_HASH=', `OWNER_PASSWORD_HASH=${hash}`), {
    mode: 0o600,
  });
  console.log(
    'Created local .env. Local demo password: memora-development-only. Never use this in production.',
  );
}

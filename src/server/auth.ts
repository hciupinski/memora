import type { Principal } from '../core/types';
import { database } from './db';
import { checkOrigin, hashToken } from './security';
import { fail } from './http';
export async function authenticate(request: Request): Promise<Principal> {
  const authorization = request.headers.get('authorization');
  if (authorization) {
    const match = /^Bearer ([A-Za-z0-9_-]{32,})$/.exec(authorization);
    if (!match) return fail(401, 'unauthorized', 'Authentication required');
    const result = await database().query(
      'SELECT id, scopes FROM credentials WHERE token_hash=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())',
      [hashToken(match[1])],
    );
    if (!result.rows.length) return fail(401, 'unauthorized', 'Authentication required');
    return { id: result.rows[0].id, kind: 'producer', scopes: result.rows[0].scopes };
  }
  const token = /(?:^|;\s*)memora_session=([A-Za-z0-9_-]+)/.exec(
    request.headers.get('cookie') || '',
  )?.[1];
  if (!token) return fail(401, 'unauthorized', 'Authentication required');
  const result = await database().query(
    'SELECT 1 FROM sessions WHERE token_hash=$1 AND expires_at>now()',
    [hashToken(token)],
  );
  if (!result.rows.length) return fail(401, 'unauthorized', 'Authentication required');
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
    !checkOrigin(request.headers.get('origin'), process.env.APP_ORIGIN)
  )
    return fail(403, 'origin', 'Origin rejected');
  return { id: 'owner', kind: 'owner', scopes: ['read', 'publish', 'notify'] };
}
export function requireScope(principal: Principal, scope: 'read' | 'publish' | 'notify') {
  if (!principal.scopes.includes(scope)) fail(403, 'forbidden', 'Insufficient scope');
}
export function requireOwner(principal: Principal) {
  if (principal.kind !== 'owner') fail(403, 'forbidden', 'Owner access required');
}
export async function rateLimit(key: string, maximum: number): Promise<void> {
  const result = await database().query(
    `INSERT INTO rate_limits(key,count,window_start) VALUES($1,1,now()) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.window_start < now()-interval '1 minute' THEN 1 ELSE rate_limits.count+1 END, window_start=CASE WHEN rate_limits.window_start < now()-interval '1 minute' THEN now() ELSE rate_limits.window_start END RETURNING count`,
    [key],
  );
  if (Math.random() < 0.001) {
    await database().query("DELETE FROM rate_limits WHERE window_start < now()-interval '1 day'");
    await database().query('DELETE FROM sessions WHERE expires_at < now()');
    await database().query("DELETE FROM events WHERE created_at < now()-interval '30 days'");
    await database().query("DELETE FROM idempotency WHERE created_at < now()-interval '30 days'");
  }
  if (result.rows[0].count > maximum) fail(429, 'rate_limited', 'Too many requests');
}

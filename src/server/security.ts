import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCallback);
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, salt, hex, extra] = encoded.split(':');
  if (
    algorithm !== 'scrypt' ||
    !salt ||
    !hex ||
    extra ||
    !/^[a-f0-9]{32}$/.test(salt) ||
    !/^[a-f0-9]{128}$/.test(hex)
  )
    return false;
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  return timingSafeEqual(actual, Buffer.from(hex, 'hex'));
}
export function canonicalOrigin(configured: string | undefined): string {
  if (!configured) throw new Error('APP_ORIGIN is required');
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('Invalid APP_ORIGIN');
  }
  if (
    url.origin !== configured ||
    url.username ||
    url.password ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('Invalid APP_ORIGIN');
  return configured;
}
export function sessionCookie(
  token: string,
  maxAge: number,
  configured: string | undefined,
): string {
  const secure = canonicalOrigin(configured).startsWith('https:');
  return `memora_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
export function checkOrigin(origin: string | null, configured: string | undefined): boolean {
  if (!origin || !configured) return false;
  try {
    return canonicalOrigin(configured) === origin;
  } catch {
    return false;
  }
}
export function allowedPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname === 'fcm.googleapis.com' ||
        url.hostname === 'updates.push.services.mozilla.com' ||
        url.hostname.endsWith('.push.apple.com') ||
        url.hostname === 'push.apple.com')
    );
  } catch {
    return false;
  }
}

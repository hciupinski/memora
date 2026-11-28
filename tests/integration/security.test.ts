import { body } from '../../src/server/http';
import { describe, expect, it } from 'vitest';
import {
  allowedPushEndpoint,
  verifyPassword,
  hashPassword,
  checkOrigin,
} from '../../src/server/security';

describe('security boundaries', () => {
  it('accepts only known HTTPS push services', () => {
    expect(allowedPushEndpoint('https://fcm.googleapis.com/fcm/send/test')).toBe(true);
    expect(allowedPushEndpoint('https://fcm.googleapis.com.attacker.test/x')).toBe(false);
    expect(allowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(allowedPushEndpoint('https://user@fcm.googleapis.com/x')).toBe(false);
  });
  it('hashes passwords with a salt and verifies them', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
  });
  it('requires an exact configured origin for cookie mutations', () => {
    expect(checkOrigin('https://example.test', 'https://example.test')).toBe(true);
    expect(checkOrigin('https://evil.test', 'https://example.test')).toBe(false);
    expect(checkOrigin(null, 'https://example.test')).toBe(false);
  });
  it('rejects invalid UTF-8 as a bad request', async () => {
    const request = new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new Uint8Array([0xff]),
    });
    await expect(body(request)).rejects.toMatchObject({ status: 400 });
  });
  it('rejects strings PostgreSQL JSONB cannot store', async () => {
    for (const raw of ['{"value":"\\u0000"}', '{"value":"\\ud800"}']) {
      const request = new Request('http://localhost/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: raw,
      });
      await expect(body(request)).rejects.toMatchObject({ status: 400 });
    }
  });
});

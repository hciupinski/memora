import { describe, expect, it } from 'vitest';
import { canonicalOrigin, sessionCookie } from '../../src/server/security';

describe('production origin and cookies', () => {
  it('accepts HTTPS and exact loopback HTTP origins only', () => {
    for (const origin of [
      'https://example.com',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://[::1]:3000',
    ])
      expect(canonicalOrigin(origin)).toBe(origin);
    for (const origin of [
      'http://example.com',
      'http://localhost.evil.test',
      'http://127.0.0.2',
      'https://example.com/path',
      'https://user@example.com',
    ])
      expect(() => canonicalOrigin(origin)).toThrow();
  });
  it('uses Secure for HTTPS independently of request headers', () => {
    expect(sessionCookie('token', 60, 'https://example.com')).toContain('; Secure');
    expect(sessionCookie('token', 60, 'http://localhost:3000')).not.toContain('; Secure');
  });
});

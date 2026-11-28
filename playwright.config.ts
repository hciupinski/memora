import { defineConfig, devices } from '@playwright/test';
import { scryptSync } from 'node:crypto';
const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3100';
const database =
  process.env.E2E_DATABASE_URL || 'postgres://memora:development-only@127.0.0.1:54329/memora_e2e';
const salt = '1234567890abcdef1234567890abcdef';
const passwordHash = `scrypt:${salt}:${scryptSync('memora-e2e-password-only', salt, 64).toString('hex')}`;
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/setup.ts',
  timeout: 60000,
  expect: { timeout: 10000 },
  workers: 1,
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'node .next/standalone/server.js',
        url: `${baseURL}/api/auth/session`,
        timeout: 60000,
        reuseExistingServer: false,
        env: {
          DATABASE_URL: database,
          OWNER_PASSWORD_HASH: passwordHash,
          APP_ORIGIN: baseURL,
          NODE_ENV: 'production',
          HOSTNAME: '127.0.0.1',
          PORT: '3100',
        },
      },
});

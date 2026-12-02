import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { demoPublications } from '../../examples/surfaces';
import { token, otherToken } from './setup';

test.beforeEach(async () => {
  const url =
    process.env.E2E_DATABASE_URL || 'postgres://memora:development-only@127.0.0.1:54329/memora_e2e';
  if (!new URL(url).pathname.toLowerCase().includes('e2e'))
    throw new Error('E2E database required');
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query("DELETE FROM rate_limits WHERE key='login'");
  } finally {
    await pool.end();
  }
});

const password = 'memora-e2e-password-only';
const headers = (bearer = token) => ({
  Authorization: `Bearer ${bearer}`,
  'Idempotency-Key': randomUUID(),
});
async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your home' })).toBeVisible();
}
async function publish(request: APIRequestContext) {
  const original = demoPublications[0];
  const id = `e2e-${randomUUID()}`;
  const body = {
    ...original,
    id,
    name: `Test ${id}`,
    tags: ['Unique'],
    messages: JSON.parse(JSON.stringify(original.messages).replaceAll(original.id, id)),
  };
  const response = await request.post('/api/v1/surfaces', { headers: headers(), data: body });
  expect(response.status()).toBe(201);
  return { id, name: body.name };
}
async function update(request: APIRequestContext, id: string, revision: number, value: string) {
  const response = await request.post(`/api/v1/surfaces/${id}/messages`, {
    headers: headers(),
    data: {
      expectedRevision: revision,
      messages: [{ version: '1.0', updateDataModel: { surfaceId: id, path: '/value', value } }],
    },
  });
  expect(response.status()).toBe(200);
  return (await response.json()).surface;
}

test('publication, live updates, offline recovery, navigation and logout', async ({
  page,
  context,
  request,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      /content security policy|refused to execute/i.test(message.text())
    )
      errors.push(message.text());
  });
  const { id, name } = await publish(request);
  await login(page);
  await page.getByRole('button', { name: 'Channels', exact: true }).first().click();
  await page.getByPlaceholder('Search your workspace...').fill(name);
  const card = page.getByRole('button', { name: new RegExp(name) });
  await expect(card).toBeVisible();
  await page.getByLabel('Filter by tag').selectOption('Unique');
  await card.click();
  await expect(page.getByText('3 titles')).toBeVisible();
  await page.getByRole('button', { name: 'Pin surface' }).click();
  await expect(page.getByRole('button', { name: 'Unpin surface' })).toBeVisible();
  const before = (
    await (await request.get(`/api/v1/surfaces/${id}`, { headers: headers() })).json()
  ).surface;
  const first = await update(request, id, 2, '9 titles');
  await expect(page.getByText('9 titles')).toBeVisible({ timeout: 15000 });
  expect(first.components).toEqual(before.components);
  await page.goto(`/?surface=${id}`);
  await expect(page.getByText('9 titles')).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByText('9 titles')).toBeVisible();
  expect(errors).toEqual([]);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/Offline/).first()).toBeVisible();
  await expect(page.getByText('9 titles')).toBeVisible();
  await update(request, id, 3, '12 titles');
  await context.setOffline(false);
  await expect(page.getByText('12 titles')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Delete surface' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('12 titles')).toBeVisible();
  await page.getByRole('button', { name: 'Delete surface' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete surface' }).click();
  await expect(page.getByText('12 titles')).not.toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Use dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  expect(
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('memora-owner-cache');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      return await new Promise<number>((resolve, reject) => {
        const r = db.transaction('surfaces').objectStore('surfaces').count();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }),
  ).toBe(0);
  test.info().annotations.push({ type: 'browser', description: info.project.name });
});

test('rejects unauthorized and unsafe publications', async ({ request }) => {
  const { id } = await publish(request);
  expect((await request.get('/api/v1/surfaces')).status()).toBe(401);
  expect(
    (await request.get(`/api/v1/surfaces/${id}`, { headers: headers(otherToken) })).status(),
  ).toBe(404);
  const bad = await request.post(`/api/v1/surfaces/${id}/messages`, {
    headers: headers(),
    data: {
      expectedRevision: 1,
      messages: [
        {
          version: '1.0',
          updateDataModel: { surfaceId: id, path: '/__proto__/polluted', value: true },
        },
      ],
    },
  });
  expect(bad.status()).toBe(400);
  expect(
    (await (await request.get(`/api/v1/surfaces/${id}`, { headers: headers() })).json()).surface
      .revision,
  ).toBe(1);
  expect(
    (
      await request.delete(`/api/v1/surfaces/${id}`, { headers: { ...headers(), 'If-Match': '1' } })
    ).status(),
  ).toBe(200);
});

test('workspace screenshots and mobile layout', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Capture each layout once.');
  await login(page);
  await expect(page.getByText('Reading list').first()).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/workspace-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).last()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'docs/screenshots/workspace-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Settings', exact: true }).last().click();
  await page.getByRole('button', { name: 'Use dark mode' }).click();
  await page.getByRole('button', { name: 'Home', exact: true }).last().click();
  await page.screenshot({ path: info.outputPath('workspace-mobile-dark.png'), fullPage: true });
});

test.describe('cross-tab session invalidation', () => {
  test.use({ serviceWorkers: 'block' });

  test('shows the trusted cached workspace while session validation is delayed', async ({
    page,
  }) => {
    await login(page);
    await expect(page.getByText('Workspace synced')).toBeVisible();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    await page.route('**/api/auth/session', async (route) => {
      const response = await route.fetch();
      started();
      await gate;
      await route.fulfill({ response });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await requested;
    await expect(page.getByRole('heading', { name: 'Your home' })).toBeVisible({
      timeout: 5000,
    });
    await expect(page.getByText(/Checking your session/)).toBeVisible();
    release();
    await expect(page.getByText('Workspace synced')).toBeVisible();
  });
  test('logout in another tab invalidates a pending sync and clears its cache', async ({
    page,
    context,
  }) => {
    await login(page);
    const other = await context.newPage();
    await other.goto('/');
    await expect(other.getByRole('heading', { name: 'Your home' })).toBeVisible();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    await other.route('**/api/v1/surfaces/revisions', async (route) => {
      const response = await route.fetch();
      started();
      await gate;
      await route.fulfill({ response });
    });
    await other.getByRole('button', { name: 'Refresh workspace' }).click();
    await requested;
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(other.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
    release();
    await expect(other.getByRole('heading', { name: 'Your home' })).not.toBeVisible();
    expect(
      await other.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
          const r = indexedDB.open('memora-owner-cache');
          r.onsuccess = () => resolve(r.result);
        });
        return new Promise<number>((resolve) => {
          const r = db.transaction('surfaces').objectStore('surfaces').count();
          r.onsuccess = () => resolve(r.result);
        });
      }),
    ).toBe(0);
  });
});

test('expired session is cleared on reconciliation', async ({ page, context }) => {
  await login(page);
  await context.clearCookies();
  const loginHeading = page.getByRole('heading', { name: 'Welcome back.' });
  let refreshTriggered = false;
  await expect(async () => {
    if (await loginHeading.isVisible()) return;
    if (!refreshTriggered) {
      await page.getByRole('button', { name: 'Refresh workspace' }).click({ timeout: 1_000 });
      refreshTriggered = true;
    }
    await expect(loginHeading).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await expect(loginHeading).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your home' })).not.toBeVisible();
  expect(
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('memora-owner-cache');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      return new Promise<number>((resolve, reject) => {
        const r = db.transaction('surfaces').objectStore('surfaces').count();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }),
  ).toBe(0);
});

test('an installed replacement worker activates and reloads an open client', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'Service-worker upgrade regression runs in Chromium');
  const { readFile, writeFile } = await import('node:fs/promises');
  const workerPath = '.next/standalone/public/sw.js';
  const original = await readFile(workerPath, 'utf8');
  const marker = `memora-shell-e2e-upgrade-${Date.now()}`;
  try {
    await login(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Your home' })).toBeVisible();
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await writeFile(
      workerPath,
      original.replace(/memora-shell-[^']+/, marker) + '\n// e2e replacement\n',
    );
    expect(
      await (await page.request.get('/sw.js', { headers: { 'cache-control': 'no-cache' } })).text(),
    ).toContain(marker);
    const navigation = page.waitForEvent('framenavigated', {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 8000,
    });
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
    await expect
      .poll(() => page.evaluate(() => caches.keys()), { timeout: 10000 })
      .toContain(marker);
    await navigation;
    await expect(page.getByRole('heading', { name: 'Your home' })).toBeVisible();
  } finally {
    await writeFile(workerPath, original);
  }
});

test('update discovery runs only when the owner requests it', async ({ page }) => {
  let checks = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/system/update-check') checks++;
  });
  await login(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await expect(page.getByText(/Channel:/)).toBeVisible();
  expect(checks).toBe(0);
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Update checks are disabled' }),
  ).toBeVisible();
  expect(checks).toBe(1);
});

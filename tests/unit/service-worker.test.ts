import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

it('keeps the installed shell intact while a new build is fetched and its install fails', async () => {
  const source = await readFile('src/client/service-worker.js', 'utf8');
  const handlers: Record<string, (event: unknown) => void> = {};
  const oldShell = {
    text: async () => '<script src="/_next/static/new.js"></script>',
    clone() {
      return this;
    },
    ok: true,
    status: 200,
  };
  let overwritten = false;
  let skipped = false;
  const cache = {
    addAll: async (paths: string[]) => {
      if (paths.includes('/_next/static/new.js')) throw new Error('asset unavailable');
    },
    match: async () => oldShell,
    put: async () => {
      overwritten = true;
    },
  };
  const self = {
    location: { origin: 'https://memora.test' },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      handlers[type] = listener;
    },
    clients: { claim() {} },
    skipWaiting: () => {
      skipped = true;
    },
  };
  const caches = { open: async () => cache, match: async () => oldShell, keys: async () => [] };
  let status = 200;
  vm.runInNewContext(source, {
    self,
    caches,
    URL,
    fetch: async () => ({ ...oldShell, status, ok: status === 200 }),
  });
  let navigation!: Promise<unknown>;
  handlers.fetch({
    request: { method: 'GET', mode: 'navigate', url: 'https://memora.test/' },
    respondWith: (promise: Promise<unknown>) => {
      navigation = promise;
    },
  });
  await navigation;
  expect(overwritten).toBe(false);
  status = 503;
  handlers.fetch({
    request: { method: 'GET', mode: 'navigate', url: 'https://memora.test/' },
    respondWith: (promise: Promise<unknown>) => {
      navigation = promise;
    },
  });
  expect(await navigation).toBe(oldShell);
  let install!: Promise<unknown>;
  handlers.install({
    waitUntil: (promise: Promise<unknown>) => {
      install = promise;
    },
  });
  await expect(install).rejects.toThrow('asset unavailable');
  expect(skipped).toBe(false);
  expect(await caches.match()).toBe(oldShell);
});

it('activates a completely cached upgrade and reloads existing windows', async () => {
  const source = await readFile('src/client/service-worker.js', 'utf8');
  const handlers: Record<string, (event: unknown) => void> = {};
  const entries = new Map<string, unknown>();
  const cache = {
    addAll: async () => {},
    match: async (path: string) =>
      path === '/'
        ? { text: async () => '<script src="/_next/static/new.js"></script>' }
        : entries.get(path),
    put: async (path: string, value: unknown) => {
      entries.set(path, value);
    },
  };
  let skipped = false;
  let navigated = '';
  const self = {
    location: { origin: 'https://memora.test' },
    registration: { active: {} },
    Response,
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      handlers[type] = listener;
    },
    skipWaiting: async () => {
      skipped = true;
    },
    clients: {
      claim: async () => {},
      matchAll: async () => [
        {
          url: 'https://memora.test/?surface=one',
          navigate: (url: string) => {
            navigated = url;
            return new Promise(() => {});
          },
        },
      ],
    },
  };
  const caches = { open: async () => cache, keys: async () => [], delete: async () => true };
  vm.runInNewContext(source, { self, caches, URL, Response });
  let completion!: Promise<unknown>;
  handlers.install({
    waitUntil: (promise: Promise<unknown>) => {
      completion = promise;
    },
  });
  await completion;
  expect(skipped).toBe(true);
  handlers.activate({
    waitUntil: (promise: Promise<unknown>) => {
      completion = promise;
    },
  });
  await completion;
  expect(navigated).toBe('https://memora.test/?surface=one');
});

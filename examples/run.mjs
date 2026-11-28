#!/usr/bin/env node
// Run with MEMORA_URL and MEMORA_TOKEN set to a producer with publish/read/notify scopes.
// This creates and then deletes a synthetic surface and sends one notification request.
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const base = (process.env.MEMORA_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const token = process.env.MEMORA_TOKEN;
if (!token)
  throw new Error('Set MEMORA_TOKEN to a producer token with read, publish and notify scopes.');
const fixture = async (name) =>
  JSON.parse(await readFile(new URL(`./${name}.json`, import.meta.url), 'utf8'));
const publication = await fixture('publication');
const id = `example-${randomUUID()}`;
publication.id = id;
publication.messages[0].createSurface.surfaceId = id;
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
async function request(path, { method = 'GET', body, revision } = {}) {
  const result = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...headers,
      ...(method !== 'GET' ? { 'Idempotency-Key': randomUUID() } : {}),
      ...(revision !== undefined ? { 'If-Match': String(revision) } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: result.status, body: await result.json() };
}
function requireSuccess(result) {
  if (result.status < 200 || result.status >= 300)
    throw new Error(`HTTP ${result.status}: ${JSON.stringify(result.body.error)}`);
  return result.body;
}
const endpoint = `/api/v1/surfaces/${id}`;
let revision = requireSuccess(
  await request('/api/v1/surfaces', { method: 'POST', body: publication }),
).surface.revision;
console.log('Created', id, 'revision', revision);
async function update(name, expectedRevision) {
  const data = await fixture(name);
  for (const message of data.messages) {
    const operation = message.updateDataModel ?? message.updateComponents;
    operation.surfaceId = id;
  }
  return request(`${endpoint}/messages`, { method: 'POST', body: { ...data, expectedRevision } });
}
revision = requireSuccess(await update('data-update', revision)).surface.revision;
console.log('Updated data; revision', revision);
const conflict = await update('structure-update', revision - 1);
if (conflict.status !== 409 || conflict.body.error?.code !== 'revision_conflict')
  throw new Error('Expected a revision conflict');
console.log('Stale update rejected; fetching the current revision before retrying.');
revision = requireSuccess(await request(endpoint)).surface.revision;
revision = requireSuccess(await update('structure-update', revision)).surface.revision;
console.log('Updated structure; revision', revision);
requireSuccess(await request('/api/v1/notifications', { method: 'POST', body: { surfaceId: id } }));
console.log('Notification requested (delivery depends on subscriptions and preferences).');
requireSuccess(await request(endpoint, { method: 'DELETE', revision }));
console.log('Deleted example surface.');

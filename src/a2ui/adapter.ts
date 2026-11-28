import { validSurfaceId, validPublicationMetadata } from '../core/publication';
import * as validators from './validators.generated';
import type {
  Component,
  JsonObject,
  JsonValue,
  SurfaceContent,
  SurfaceSnapshot,
} from '../core/types';
import {
  CATALOG_ID,
  componentDefinitions,
  LIMITS,
  PROTOCOL_VERSION,
  type ComponentName,
} from './catalog';

export type Message = Record<string, unknown>;
const validateEnvelope = validators.envelope;
const literalValidators = Object.fromEntries(
  Object.entries(componentDefinitions).map(([name, def]) => [
    name,
    Object.fromEntries(
      Object.keys(def.properties).map((key) => [
        key,
        validators[`${name}_${key}` as keyof typeof validators],
      ]),
    ),
  ]),
);
const fail = (message: string): never => {
  throw new Error(`Invalid A2UI: ${message}`);
};
const object = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
function budget(input: unknown) {
  let nodes = 0,
    keys = 0;
  const walk = (value: unknown, depth: number) => {
    if (++nodes > LIMITS.nodes || depth > LIMITS.depth) fail('value too complex');
    if (typeof value === 'string' && value.length > LIMITS.string) fail('string too long');
    if (typeof value === 'number' && !Number.isFinite(value)) fail('non-finite number');
    if (Array.isArray(value)) {
      if (value.length > LIMITS.array) fail('array too large');
      value.forEach((v) => walk(v, depth + 1));
    } else if (object(value)) {
      const entries = Object.entries(value);
      keys += entries.length;
      if (keys > LIMITS.keys) fail('too many keys');
      for (const [key, v] of entries) {
        if (forbidden.has(key)) fail('unsafe key');
        walk(v, depth + 1);
      }
    } else if (value !== null && !['string', 'number', 'boolean'].includes(typeof value))
      fail('non-JSON value');
  };
  walk(input, 0);
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > LIMITS.bytes)
    fail('document too large');
}
function pointer(path: string): string[] {
  if (path === '' || path === '/') return [];
  if (!path.startsWith('/') || /~(?![01])/u.test(path)) fail('invalid JSON pointer');
  const parts = path
    .slice(1)
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (parts.some((p) => forbidden.has(p))) fail('unsafe path');
  return parts;
}
export function resolveBinding(value: unknown, data: JsonObject): unknown {
  if (!object(value) || !('@path' in value)) return value;
  if (Object.keys(value).length !== 1 || typeof value['@path'] !== 'string')
    fail('invalid binding');
  let current: unknown = data;
  for (const part of pointer(value['@path'] as string)) {
    if ((!object(current) && !Array.isArray(current)) || !Object.hasOwn(current, part))
      fail('missing binding');
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
function validateContent(content: SurfaceContent) {
  budget(content);
  if (
    content.catalogId !== CATALOG_ID ||
    !object(content.dataModel) ||
    !Array.isArray(content.components) ||
    content.components.length > LIMITS.components
  )
    fail('invalid content');
  const byId = new Map<string, Component>();
  for (const c of content.components) {
    if (
      !object(c) ||
      typeof c.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(c.id) ||
      byId.has(c.id)
    )
      fail('invalid or duplicate component ID');
    // Validate component definitions using the original A2UI component schema.
    const probe = {
      version: PROTOCOL_VERSION,
      updateComponents: { surfaceId: 'validation', components: [c] },
    };
    if (!validateEnvelope(probe)) fail('invalid component');
    if (Object.keys(c).some((k) => k.startsWith('@'))) fail('component extensions unsupported');
    const validators = literalValidators[c.component as ComponentName];
    if (!validators) fail('unknown component');
    for (const [key, value] of Object.entries(c)) {
      if (key === 'id' || key === 'component' || key === 'children') continue;
      const validator = validators[key];
      if (!validator || !validator(resolveBinding(value, content.dataModel)))
        fail(`invalid ${c.component}.${key}`);
    }
    byId.set(c.id, c);
  }
  if (!byId.has('root')) fail('missing root');
  const visiting = new Set<string>(),
    reached = new Set<string>();
  let visits = 0,
    renderNodes = 0,
    renderTextBytes = 0;
  // Charge bound data for every occurrence, including repeated descendants.
  const charge = (value: unknown) => {
    renderNodes += 4;
    if (typeof value === 'string')
      renderTextBytes += 4 * new TextEncoder().encode(value).byteLength;
    if (renderNodes > LIMITS.renderNodes || renderTextBytes > LIMITS.renderTextBytes)
      fail('render budget exceeded');
    if (Array.isArray(value)) value.forEach(charge);
    else if (object(value)) Object.values(value).forEach(charge);
  };
  const visit = (id: string, depth: number) => {
    if (++visits > LIMITS.nodes || depth > LIMITS.depth || visiting.has(id))
      fail('invalid component graph');
    const c = byId.get(id);
    if (!c) return fail('dangling component');
    renderNodes += 4;
    if (renderNodes > LIMITS.renderNodes) fail('render budget exceeded');
    visiting.add(id);
    reached.add(id);
    for (const [key, value] of Object.entries(c)) {
      if (key !== 'id' && key !== 'component' && key !== 'children')
        charge(resolveBinding(value, content.dataModel));
    }
    if (Array.isArray(c.children))
      for (const child of c.children) visit(child as string, depth + 1);
    visiting.delete(id);
  };
  visit('root', 0);
  if (reached.size !== byId.size) fail('orphan component');
}
export function parseMessages(input: unknown): Message[] {
  budget(input);
  if (!Array.isArray(input) || !input.length || input.length > LIMITS.messages)
    fail('expected message array');
  for (const msg of input as unknown[]) {
    if (!validateEnvelope(msg)) fail('invalid message envelope');
    if (
      !object(msg) ||
      !['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'].some(
        (k) => k in msg,
      )
    )
      fail('unsupported message');
    if (object(msg) && 'createSurface' in msg) {
      const create = msg.createSurface as Record<string, unknown>;
      if (create.catalogId !== CATALOG_ID || 'metadata' in create || create.sendDataModel)
        fail('unsupported surface options');
    }
  }
  return structuredClone(input) as Message[];
}
export function applyMessages(
  previous: SurfaceContent | null,
  messages: readonly Message[],
  surfaceId: string,
): SurfaceContent | null {
  // Re-validate at the trust boundary, including callers bypassing parseMessages.
  const checked = parseMessages(messages);
  let state = previous ? structuredClone(previous) : null;
  if (state) validateContent(state);
  for (const msg of checked) {
    const kind = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'].find(
      (k) => k in msg,
    )!;
    const payload = msg[kind] as Record<string, unknown>;
    if (payload.surfaceId !== surfaceId) fail('surface ID mismatch');
    if (kind === 'createSurface') {
      if (state) fail('surface already exists');
      state = {
        catalogId: CATALOG_ID,
        components: (payload.components ?? []) as Component[],
        dataModel: (payload.dataModel ?? {}) as JsonObject,
      };
    } else if (kind === 'deleteSurface') {
      if (!state) fail('surface missing');
      state = null;
    } else {
      if (!state) return fail('surface missing');
      if (kind === 'updateComponents') {
        const seen = new Set<string>();
        for (const c of payload.components as Component[]) {
          if (seen.has(c.id)) fail('duplicate component');
          seen.add(c.id);
          const index = state.components.findIndex((existing) => existing.id === c.id);
          if (index < 0) state.components.push(c);
          else state.components[index] = c;
        }
      } else {
        const parts = pointer((payload.path as string | undefined) ?? '/');
        const value = payload.value as JsonValue;
        if (!parts.length) {
          if (value === null) state.dataModel = {};
          else {
            if (!object(value)) fail('root data model must be an object');
            state.dataModel = value as JsonObject;
          }
        } else {
          // Deleting a missing location is a no-op; do not create intermediate containers.
          if (value === null) {
            let cursor: unknown = state.dataModel;
            let exists = true;
            for (const part of parts) {
              if ((!object(cursor) && !Array.isArray(cursor)) || !Object.hasOwn(cursor, part)) {
                exists = false;
                break;
              }
              cursor = (cursor as Record<string, unknown>)[part];
            }
            if (!exists) continue;
          }
          const numeric = (part: string) => /^(0|[1-9]\d*)$/.test(part);
          let target: Record<string, unknown> | unknown[] = state.dataModel;
          for (let i = 0; i < parts.length - 1; i++) {
            const part = parts[i];
            const nextPart = parts[i + 1];
            if (Array.isArray(target)) {
              const index = Number(part);
              if (!numeric(part) || index > target.length || index >= LIMITS.array)
                fail('sparse array updates unsupported');
              if (index === target.length || target[index] === null)
                target[index] = numeric(nextPart) ? [] : {};
              const next: unknown = target[index];
              if (!object(next) && !Array.isArray(next)) fail('path parent is not a container');
              target = next as Record<string, unknown> | unknown[];
            } else {
              if (!Object.hasOwn(target, part) || target[part] === null)
                target[part] = numeric(nextPart) ? [] : {};
              const next: unknown = target[part];
              if (!object(next) && !Array.isArray(next)) fail('path parent is not a container');
              target = next as Record<string, unknown> | unknown[];
            }
          }
          const key = parts[parts.length - 1];
          if (Array.isArray(target)) {
            const index = Number(key);
            if (!numeric(key) || index > target.length || index >= LIMITS.array || value === null)
              fail('sparse array updates unsupported');
            target[index] = value;
          } else if (value === null) delete target[key];
          else target[key] = value;
        }
      }
    }
  }
  if (state) validateContent(state);
  return state;
}
export function restoreMessages(content: SurfaceContent, surfaceId: string): Message[] {
  validateContent(content);
  return [
    {
      version: PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: content.catalogId,
        components: structuredClone(content.components),
        dataModel: structuredClone(content.dataModel),
      },
    },
  ];
}
export function validateSnapshot(input: unknown): SurfaceSnapshot {
  budget(input);
  if (!object(input)) return fail('invalid snapshot');
  const s = input as unknown as SurfaceSnapshot;
  if (
    !validSurfaceId(s.id) ||
    !validPublicationMetadata(s) ||
    s.protocolVersion !== PROTOCOL_VERSION ||
    s.catalogVersion !== '1.0.0' ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 1 ||
    typeof s.producerId !== 'string' ||
    typeof s.createdAt !== 'string' ||
    typeof s.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(s.createdAt)) ||
    !Number.isFinite(Date.parse(s.updatedAt)) ||
    !s.id ||
    !s.producerId
  )
    fail('invalid snapshot metadata');
  validateContent(s);
  return structuredClone(s);
}

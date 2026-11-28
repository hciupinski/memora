import type { SurfaceSnapshot } from '../core/types';
import { validateSnapshot } from '../a2ui/adapter';
import { planRevisionChanges, type SurfaceRevision } from './sync';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
    cache: 'no-store',
  });
  if (!response.ok) {
    let message = 'Something went wrong. Please try again.';
    try {
      message = (await response.json()).error?.message || message;
    } catch {
      /* Keep the generic error for non-JSON responses. */
    }
    throw new ApiError(message, response.status);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
export async function fetchSurfaces(
  current: readonly SurfaceSnapshot[],
): Promise<SurfaceSnapshot[]> {
  const result = await request<{ surfaces: unknown[] }>('/api/v1/surfaces/revisions');
  if (!Array.isArray(result.surfaces)) throw new Error('Invalid revision index');
  const ids = new Set<string>();
  const index = result.surfaces.map((value): SurfaceRevision => {
    if (!value || typeof value !== 'object') throw new Error('Invalid revision index');
    const item = value as Record<string, unknown>;
    if (
      typeof item.id !== 'string' ||
      !item.id ||
      !Number.isSafeInteger(item.revision) ||
      (item.revision as number) < 1 ||
      ids.has(item.id)
    )
      throw new Error('Invalid revision index');
    ids.add(item.id);
    return { id: item.id, revision: item.revision as number };
  });
  const plan = planRevisionChanges(current, index);
  const changed = await Promise.all(
    plan.fetch.map(async (item) => {
      const response = await request<{ surface: unknown }>(
        `/api/v1/surfaces/${encodeURIComponent(item.id)}`,
      );
      const snapshot = validateSnapshot(response.surface);
      if (snapshot.id !== item.id || snapshot.revision < item.revision)
        throw new Error('Surface changed during synchronization');
      return snapshot;
    }),
  );
  return [...plan.retained, ...changed];
}
export const mutationHeaders = () => ({ 'Idempotency-Key': crypto.randomUUID() });

import type { SurfaceEvent, SurfaceSnapshot } from '../core/types';

export function shouldReconcileEvent(
  event: SurfaceEvent,
  surfaces: readonly SurfaceSnapshot[],
): boolean {
  const current = surfaces.find((surface) => surface.id === event.surfaceId);
  return event.type === 'deleted'
    ? !!current && event.revision >= current.revision
    : !current || event.revision > current.revision;
}
export function sortSurfaces(surfaces: readonly SurfaceSnapshot[]): SurfaceSnapshot[] {
  return [...surfaces].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
}

export interface SurfaceRevision {
  id: string;
  revision: number;
}
export function planRevisionChanges(
  current: readonly SurfaceSnapshot[],
  index: readonly SurfaceRevision[],
) {
  const byId = new Map(current.map((item) => [item.id, item]));
  const retained: SurfaceSnapshot[] = [];
  const fetch: SurfaceRevision[] = [];
  for (const item of index) {
    const local = byId.get(item.id);
    if (local && local.revision === item.revision) retained.push(local);
    else fetch.push(item);
  }
  return { retained, fetch };
}

/** Collapse concurrent requests to one active and at most one pending pass. */
export function createReconcileQueue() {
  let running: Promise<void> | undefined;
  let pending: (() => Promise<void>) | undefined;
  return (task: () => Promise<void>) => {
    pending = task;
    if (!running) {
      running = (async () => {
        while (pending) {
          const next = pending;
          pending = undefined;
          await next();
        }
      })().finally(() => {
        running = undefined;
      });
    }
    return running;
  };
}

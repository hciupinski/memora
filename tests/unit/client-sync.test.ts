import { describe, expect, it } from 'vitest';
import {
  createReconcileQueue,
  planRevisionChanges,
  shouldReconcileEvent,
  sortSurfaces,
} from '../../src/client/sync';
import type { SurfaceSnapshot } from '../../src/core/types';

const surface = (id: string, revision: number, pinned = false): SurfaceSnapshot => ({
  id,
  revision,
  pinned,
  name: id,
  description: '',
  tags: [],
  protocolVersion: '1.0',
  catalogVersion: '1.0.0',
  catalogId: 'test',
  components: [],
  dataModel: {},
  producerId: 'owner',
  createdAt: '2024-01-01',
  updatedAt: `2024-01-0${revision}`,
});
describe('workspace synchronization', () => {
  it('ignores duplicate and older update events but reconciles deletes', () => {
    expect(
      shouldReconcileEvent({ id: 'e', surfaceId: 'a', revision: 2, type: 'updated' }, [
        surface('a', 2),
      ]),
    ).toBe(false);
    expect(
      shouldReconcileEvent({ id: 'e', surfaceId: 'a', revision: 1, type: 'updated' }, [
        surface('a', 2),
      ]),
    ).toBe(false);
    expect(
      shouldReconcileEvent({ id: 'e', surfaceId: 'a', revision: 3, type: 'updated' }, [
        surface('a', 2),
      ]),
    ).toBe(true);
    expect(
      shouldReconcileEvent({ id: 'e', surfaceId: 'a', revision: 3, type: 'deleted' }, [
        surface('a', 2),
      ]),
    ).toBe(true);
  });
  it('sorts pinned surfaces first and then by freshness without mutating input', () => {
    const input = [surface('a', 2), surface('b', 1, true), surface('c', 3)];
    expect(sortSurfaces(input).map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(input[0].id).toBe('a');
  });
});

it('serializes reconciliation so a slow earlier response cannot overwrite a newer one', async () => {
  const queue = createReconcileQueue();
  let release!: () => void;
  const firstResponse = new Promise<void>((resolve) => {
    release = resolve;
  });
  const applied: number[] = [];
  const first = queue(async () => {
    await firstResponse;
    applied.push(1);
  });
  const second = queue(async () => {
    applied.push(2);
  });
  await Promise.resolve();
  expect(applied).toEqual([]);
  release();
  await Promise.all([first, second]);
  expect(applied).toEqual([1, 2]);
});

it('fetches only missing or changed revisions and drops deleted local surfaces', () => {
  const plan = planRevisionChanges(
    [surface('same', 2), surface('changed', 1), surface('deleted', 1)],
    [
      { id: 'same', revision: 2 },
      { id: 'changed', revision: 3 },
      { id: 'new', revision: 1 },
    ],
  );
  expect(plan.retained.map((item) => item.id)).toEqual(['same']);
  expect(plan.fetch.map((item) => item.id)).toEqual(['changed', 'new']);
});
it('coalesces an event burst into one active and one trailing reconciliation', async () => {
  const queue = createReconcileQueue();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const task = async () => {
    calls++;
    if (calls === 1) await gate;
  };
  const first = queue(task);
  await Promise.resolve();
  const rest = Array.from({ length: 20 }, () => queue(task));
  release();
  await Promise.all([first, ...rest]);
  expect(calls).toBe(2);
});

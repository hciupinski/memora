import Dexie, { type Table } from 'dexie';
import type { SurfaceSnapshot } from '../core/types';

class WorkspaceCache extends Dexie {
  surfaces!: Table<SurfaceSnapshot, string>;
  state!: Table<{ key: string; value: string }, string>;
  constructor() {
    super('memora-owner-cache');
    this.version(1).stores({ surfaces: 'id', state: 'key' });
  }
}
const db = new WorkspaceCache();
export const cache = {
  async read() {
    return db.surfaces.toArray();
  },
  async trusted() {
    return (await db.state.get('owner'))?.value === 'authenticated';
  },
  async lastSynced() {
    return (await db.state.get('syncedAt'))?.value ?? null;
  },
  async generation() {
    return (await db.state.get('generation'))?.value ?? '0';
  },
  async commit(surfaces: SurfaceSnapshot[], expectedGeneration: string) {
    return db.transaction('rw', db.surfaces, db.state, async () => {
      const generation = (await db.state.get('generation'))?.value ?? '0';
      if (generation !== expectedGeneration) return false;
      await db.surfaces.clear();
      await db.surfaces.bulkPut(surfaces);
      await db.state.bulkPut([
        { key: 'owner', value: 'authenticated' },
        { key: 'syncedAt', value: new Date().toISOString() },
      ]);
      return true;
    });
  },
  async revoke() {
    await db.transaction('rw', db.surfaces, db.state, async () => {
      const generation = (await db.state.get('generation'))?.value ?? '0';
      await db.surfaces.clear();
      await db.state.clear();
      await db.state.put({ key: 'generation', value: String(Number(generation) + 1) });
    });
  },
};

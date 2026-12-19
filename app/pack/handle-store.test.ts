import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createHandleStore } from './handle-store';
import { deferredRecords, folder, memoryMarker } from './store-testing';

const A = folder('A');
const B = folder('B');

describe('createHandleStore: the last call wins, whatever order the writes land in', () => {
  it('save then forget: forgotten, even when the save lands after the forget', async () => {
    const records = deferredRecords();
    const store = createHandleStore(records, memoryMarker());
    const saved = store.save(A);
    const forgotten = store.forget();
    records.pending[1]?.land();
    records.pending[0]?.land();
    await Promise.all([saved, forgotten]);
    expect(await store.load()).toBeUndefined();
  });

  it('save then forget: forgotten, even when the forget never lands (the page was reloaded first)', async () => {
    const records = deferredRecords();
    const store = createHandleStore(records, memoryMarker());
    const saved = store.save(A);
    records.pending[0]?.land();
    await saved;
    void store.forget();
    records.pending[0]?.drop();
    expect(await store.load()).toBeUndefined();
  });

  it('forget then save: the new folder is stored, even when the forget lands after the save', async () => {
    const records = deferredRecords();
    const store = createHandleStore(records, memoryMarker());
    const saved = store.save(A);
    records.pending[0]?.land();
    await saved;
    const forgotten = store.forget();
    const savedB = store.save(B);
    records.pending[1]?.land();
    records.pending[0]?.land();
    await Promise.all([forgotten, savedB]);
    expect(await store.load()).toBe(B);
  });

  it('never reads back an older folder: random calls, landing orders and lost writes', async () => {
    const folders = [folder('F0'), folder('F1'), folder('F2')];
    // Each call: a folder index to save, or -1 to forget. Each step lands (or drops) one pending write.
    const call = fc.integer({ min: -1, max: folders.length - 1 });
    const step = fc.record({ pick: fc.nat(), drop: fc.boolean() });
    await fc.assert(
      fc.property(fc.array(fc.tuple(call, fc.array(step, { maxLength: 3 })), { minLength: 1, maxLength: 12 }), fc.array(fc.nat()), async (calls, tail) => {
        const records = deferredRecords();
        const store = createHandleStore(records, memoryMarker());
        // The last call: its folder (undefined for a forget), its write, and whether that write was lost.
        const last: { target: FileSystemDirectoryHandle | undefined; write: unknown; lost: boolean } = { target: undefined, write: undefined, lost: false };
        const settle = (pickIndex: number, drop: boolean): void => {
          const w = records.pending[pickIndex % records.pending.length];
          if (!w) return;
          if (drop) {
            if (w === last.write) last.lost = true;
            w.drop();
          } else w.land();
        };
        for (const [c, steps] of calls) {
          const target = c >= 0 ? folders[c] : undefined;
          void (target ? store.save(target) : store.forget());
          last.target = target;
          last.write = records.pending.at(-1);
          last.lost = false;
          for (const s of steps) if (records.pending.length > 0) settle(s.pick, s.drop);
        }
        for (const t of tail) if (records.pending.length > 0) settle(t, false);
        while (records.pending.length > 0) settle(0, false);
        const loaded = await store.load();
        if (!last.lost) expect(loaded).toBe(last.target);
        // A lost last write may leave nothing, never an older folder.
        else expect(loaded === undefined || loaded === last.target).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});

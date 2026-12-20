import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PackSession } from '../../src/pack/session';
import type { PackSource } from '../../src/pack/source';
import { PROJECT_BASE, treeSource } from '../../src/pack/testing';
import { createPackActions, type FolderAccess } from './controller';
import { createHandleStore, type HandleStore } from './handle-store';
import { deferredRecords, folder, memoryMarker } from './store-testing';

/** Lets every pending promise chain run (the in-memory sources answer within microtasks). */
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve: (v: T) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const PROJECTS = ['A', 'B', 'C'];

/** Folder access over named stand-in handles: A, B, C are projects, Docs is not, anything in `gone` cannot be read. */
function access(overrides: Partial<FolderAccess> = {}): FolderAccess & { next: (h: FileSystemDirectoryHandle) => void; gone: Set<string> } {
  let picked: FileSystemDirectoryHandle | undefined;
  const gone = new Set<string>();
  const sourceOf = (h: FileSystemDirectoryHandle): PackSource => {
    const base = treeSource(PROJECTS.includes(h.name) ? [...PROJECT_BASE] : ['notes.txt'], h.name);
    return {
      ...base,
      checkRoot: () => (gone.has(h.name) ? Promise.reject(new DOMException('gone', 'NotFoundError')) : base.checkRoot()),
      exists: (p) => (gone.has(h.name) ? Promise.resolve(false) : base.exists(p)),
    };
  };
  return {
    canPick: true,
    pickDirectory: () => Promise.resolve(picked),
    queryPermission: () => Promise.resolve('granted'),
    requestPermission: () => Promise.resolve('granted'),
    sourceOf,
    targetOf: () => undefined,
    next: (h) => { picked = h; },
    gone,
    ...overrides,
  };
}

function setup(fsOverrides: Partial<FolderAccess> = {}, records = deferredRecords(), store?: HandleStore) {
  const session = new PackSession({ status: 'restoring' }, { pause: () => Promise.resolve() });
  const handles = store ?? createHandleStore(records, memoryMarker());
  const fs = access(fsOverrides);
  return { session, records, handles, fs, actions: createPackActions(session, handles, fs) };
}

const landAll = (records: ReturnType<typeof deferredRecords>, order: 'fifo' | 'lifo'): void => {
  while (records.pending.length > 0) (order === 'fifo' ? records.pending[0] : records.pending.at(-1))?.land();
};

describe('createPackActions: the stored folder follows the last user intent', () => {
  it('(a) open then close at once: forgotten, even when the save lands after the forget', async () => {
    const { actions, records, handles, fs, session } = setup();
    fs.next(folder('A'));
    void actions.pickFolder();
    await settle();
    expect(session.getState().status).toBe('open');
    void actions.close();
    await settle();
    landAll(records, 'lifo');
    await settle();
    expect(await handles.load()).toBeUndefined();
    expect(session.getState()).toEqual({ status: 'empty', notice: null });
  });

  it('(b) a restore overtaken by a pick never writes for the stale request; the picked folder is stored', async () => {
    const records = deferredRecords();
    const permission = deferred<PermissionState>();
    const handles = createHandleStore(records, memoryMarker());
    // Seed: A is the remembered folder.
    const seeded = handles.save(folder('A'));
    landAll(records, 'fifo');
    await seeded;
    const { actions, fs, session } = setup({ queryPermission: () => permission.promise }, records, handles);
    void actions.restore();
    await settle();
    fs.next(folder('B'));
    void actions.pickFolder();
    await settle();
    expect(records.pending).toHaveLength(1);
    permission.resolve('granted');
    await settle();
    expect(records.pending).toHaveLength(1);
    landAll(records, 'fifo');
    await settle();
    expect(await handles.load()).toEqual(folder('B'));
    const state = session.getState();
    expect(state.status === 'open' && state.source.name).toBe('B');
  });

  it('(c) close then pick at once: the new folder is stored, even when the forget lands after the save', async () => {
    const { actions, records, handles, fs } = setup();
    fs.next(folder('A'));
    void actions.pickFolder();
    await settle();
    landAll(records, 'fifo');
    void actions.close();
    await settle();
    fs.next(folder('B'));
    void actions.pickFolder();
    await settle();
    landAll(records, 'lifo');
    await settle();
    expect(await handles.load()).toEqual(folder('B'));
  });

  it('property: random picks, refusals and closes, writes landing in any order, end with the last intent stored', async () => {
    type Op = { kind: 'pick'; name: string } | { kind: 'close' } | { kind: 'land'; at: number };
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.constantFrom('A', 'B', 'C', 'Docs').map((name) => ({ kind: 'pick' as const, name })),
      fc.constant({ kind: 'close' as const }),
      fc.nat().map((at) => ({ kind: 'land' as const, at })),
    );
    await fc.assert(
      fc.property(fc.array(op, { minLength: 1, maxLength: 14 }), fc.array(fc.nat()), async (ops, tail) => {
        const { actions, records, handles, fs } = setup();
        let expected: string | undefined;
        for (const o of ops) {
          if (o.kind === 'land') {
            records.pending[o.at % Math.max(records.pending.length, 1)]?.land();
          } else if (o.kind === 'close') {
            void actions.close();
            expected = undefined;
          } else {
            fs.next(folder(o.name));
            void actions.pickFolder();
            // A refused folder forgets the stored one, as before.
            expected = PROJECTS.includes(o.name) ? o.name : undefined;
          }
          await settle();
        }
        for (const t of tail) records.pending[t % Math.max(records.pending.length, 1)]?.land();
        landAll(records, 'fifo');
        await settle();
        expect((await handles.load())?.name).toBe(expected);
      }),
      { numRuns: 150 },
    );
  }, 30_000);
});

describe('createPackActions: an unreadable remembered folder is kept', () => {
  it('reports it unreachable, writes nothing, and the retry opens it once it is back', async () => {
    const records = deferredRecords();
    const handles = createHandleStore(records, memoryMarker());
    const seeded = handles.save(folder('A'));
    landAll(records, 'fifo');
    await seeded;
    const { actions, fs, session } = setup({}, records, handles);
    fs.gone.add('A');
    await actions.restore();
    expect(session.getState()).toMatchObject({ status: 'unreachable', name: 'A' });
    expect(records.pending).toHaveLength(0);
    expect(await handles.load()).toEqual(folder('A'));

    fs.gone.delete('A');
    void actions.reopen();
    await settle();
    expect(session.getState().status).toBe('open');
    landAll(records, 'fifo');
    await settle();
    expect(await handles.load()).toEqual(folder('A'));
  });
});

describe('createPackActions: failures are shown, never left as unhandled rejections', () => {
  it('a picker error other than a cancel (picker already open) becomes a notice', async () => {
    const { actions, session } = setup({ pickDirectory: () => Promise.reject(new DOMException('File picker already active.', 'NotAllowedError')) });
    await expect(actions.pickFolder()).resolves.toBeUndefined();
    expect(session.getState()).toEqual({
      status: 'empty',
      notice: { kind: 'failed', step: 'picker', detail: 'File picker already active.' },
    });
  });

  it('a second click while the picker is open is ignored, the first pick still opens', async () => {
    const picked = deferred<FileSystemDirectoryHandle | undefined>();
    let calls = 0;
    const { actions, session } = setup({ pickDirectory: () => { calls++; return picked.promise; } });
    const first = actions.pickFolder();
    await actions.pickFolder();
    expect(calls).toBe(1);
    picked.resolve(folder('A'));
    await settle();
    void first;
    expect(session.getState().status).toBe('open');
  });

  it('a failed save keeps the pack open and says the folder will not be remembered', async () => {
    const failing: HandleStore = {
      load: () => Promise.resolve(undefined),
      save: () => Promise.reject(new Error('quota exceeded')),
      forget: () => Promise.resolve(),
    };
    const { actions, fs, session } = setup({}, deferredRecords(), failing);
    fs.next(folder('A'));
    await expect(actions.pickFolder()).resolves.toBeUndefined();
    const state = session.getState();
    expect(state.status).toBe('open');
    expect(state.status === 'open' && state.warning).toEqual({ kind: 'not-remembered', detail: 'quota exceeded' });
  });

  it('a failed forget on close says the folder may come back', async () => {
    const failing: HandleStore = {
      load: () => Promise.resolve(undefined),
      save: () => Promise.resolve(),
      forget: () => Promise.reject(new Error('storage disabled')),
    };
    const { actions, fs, session } = setup({}, deferredRecords(), failing);
    fs.next(folder('A'));
    await actions.pickFolder();
    await expect(actions.close()).resolves.toBeUndefined();
    expect(session.getState()).toEqual({
      status: 'empty',
      notice: { kind: 'failed', step: 'forget', detail: 'storage disabled' },
    });
  });
});

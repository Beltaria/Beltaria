import { describe, expect, it } from 'vitest';
import { createPackWriter } from '../../src/pack/write';
import { decode, fakeLock, text } from '../../src/pack/write-testing';
import { directorySource, directoryTarget } from './fs-access';

const ORES = 'src/main/resources/ores.yml';

interface FakeNode {
  readonly dirs: Map<string, FakeNode>;
  readonly files: Map<string, Uint8Array<ArrayBuffer>>;
}

interface FakeOptions {
  permission?: PermissionState;
  /** Makes the stream's write reject (disk full). */
  failStreamWrite?: boolean;
}

interface Fake {
  readonly root: FileSystemDirectoryHandle;
  readonly node: FakeNode;
  readonly permissionModes: string[];
  readonly aborted: string[];
  /** Every handle call, in order: `dir:name:create`, `file:name:create`. */
  readonly calls: string[];
  /** The Web Locks stand-in shared by every writer over this fake (one origin). */
  readonly locks: LockManager;
  /** Lock names requested, in order. */
  readonly lockNames: string[];
  /** For each stream close (the moment bytes land), whether the lock was held. */
  readonly closesUnderLock: boolean[];
  /** Set to true to mimic the picked folder being moved or deleted: every handle call throws NotFoundError. */
  removed: boolean;
}

const notFound = (): DOMException => new DOMException('A requested file or directory could not be found.', 'NotFoundError');
const mismatch = (): DOMException => new DOMException('The path supplied exists, but was not an entry of requested type.', 'TypeMismatchError');

/**
 * A directory handle with the behaviour Chromium shows: `create` makes a missing entry, a name held by
 * the other kind throws TypeMismatchError, and a writable stream lands its bytes only on close().
 */
function fake(initial: Record<string, string>, options: FakeOptions = {}): Fake {
  const node: FakeNode = { dirs: new Map(), files: new Map() };
  for (const [p, s] of Object.entries(initial)) {
    const parts = p.split('/');
    const name = parts.pop() ?? '';
    let n = node;
    for (const seg of parts) {
      let next = n.dirs.get(seg);
      if (!next) { next = { dirs: new Map(), files: new Map() }; n.dirs.set(seg, next); }
      n = next;
    }
    n.files.set(name, text(s));
  }
  const permissionModes: string[] = [];
  const aborted: string[] = [];
  const calls: string[] = [];
  const lockNames: string[] = [];
  const closesUnderLock: boolean[] = [];
  const lock = fakeLock();
  // Only `request(name, callback)` is used by the adapter.
  const locks = {
    request: (lockName: string, callback: (l: Lock | null) => unknown) => {
      lockNames.push(lockName);
      return lock.exclusive(() => Promise.resolve(callback(null)));
    },
  } as unknown as LockManager;

  const dirHandle = (name: string, n: FakeNode): FileSystemDirectoryHandle => {
    const handle = {
      name,
      kind: 'directory' as const,
      requestPermission: ({ mode }: { mode: string }) => {
        permissionModes.push(mode);
        return Promise.resolve(options.permission ?? 'granted');
      },
      getDirectoryHandle: (s: string, o?: { create?: boolean }) => {
        calls.push(`dir:${s}:${String(o?.create ?? false)}`);
        if (result.removed) return Promise.reject(notFound());
        if (n.files.has(s)) return Promise.reject(mismatch());
        let child = n.dirs.get(s);
        if (!child) {
          if (!o?.create) return Promise.reject(notFound());
          child = { dirs: new Map(), files: new Map() };
          n.dirs.set(s, child);
        }
        return Promise.resolve(dirHandle(s, child));
      },
      getFileHandle: (s: string, o?: { create?: boolean }) => {
        calls.push(`file:${s}:${String(o?.create ?? false)}`);
        if (result.removed) return Promise.reject(notFound());
        if (n.dirs.has(s)) return Promise.reject(mismatch());
        if (!n.files.has(s)) {
          if (!o?.create) return Promise.reject(notFound());
          n.files.set(s, new Uint8Array());
        }
        return Promise.resolve({
          name: s,
          kind: 'file',
          getFile: () => Promise.resolve(new Blob([n.files.get(s) ?? new Uint8Array()])),
          createWritable: () => {
            let swap = new Uint8Array();
            return Promise.resolve({
              write: (b: Uint8Array) => {
                if (options.failStreamWrite) return Promise.reject(new DOMException('Disk full', 'QuotaExceededError'));
                swap = b.slice();
                return Promise.resolve();
              },
              close: () => { closesUnderLock.push(lock.held); n.files.set(s, swap); return Promise.resolve(); },
              abort: () => { aborted.push(s); return Promise.resolve(); },
            });
          },
        });
      },
      values: () => {
        const entries = [...n.dirs.keys()].map((k) => ({ name: k, kind: 'directory' })).concat([...n.files.keys()].map((k) => ({ name: k, kind: 'file' })));
        let i = 0;
        const it = {
          next: () => {
            if (result.removed) return Promise.reject(notFound());
            return Promise.resolve(i < entries.length ? { done: false, value: entries[i++] } : { done: true, value: undefined });
          },
          [Symbol.asyncIterator]: () => it,
        };
        return it;
      },
    };
    return handle as unknown as FileSystemDirectoryHandle;
  };

  const result: Fake = { root: dirHandle('BeltariaContent', node), node, permissionModes, aborted, calls, locks, lockNames, closesUnderLock, removed: false };
  return result;
}

const read = (node: FakeNode, path: string): string | undefined => {
  const parts = path.split('/');
  const name = parts.pop() ?? '';
  let n: FakeNode | undefined = node;
  for (const s of parts) n = n?.dirs.get(s);
  const b = n?.files.get(name);
  return b && decode(b);
};

const writerOver = (f: Fake) => createPackWriter(directorySource(f.root), directoryTarget(f.root, f.locks));

describe('directoryTarget: the origin-wide lock and the read-only fallback', () => {
  it('lands every byte while holding the lock named beltaria-pack-write', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    await writer.load('new.yml');
    const report = await writer.write([{ path: ORES, bytes: text('v2') }, { path: 'new.yml', bytes: text('n') }]);
    expect(report.results.map((r) => r.outcome)).toEqual(['written', 'written']);
    expect(f.lockNames).toEqual(['beltaria-pack-write', 'beltaria-pack-write']);
    expect(f.closesUnderLock).toEqual([true, true]);
  });

  it('two writers over one folder (two tabs) racing: one written, the other refused as changed', async () => {
    const f = fake({ [ORES]: 'v1' });
    const tabA = writerOver(f);
    const tabB = writerOver(f);
    await tabA.load(ORES);
    await tabB.load(ORES);
    const [a, b] = await Promise.all([
      tabA.write([{ path: ORES, bytes: text('from A') }]),
      tabB.write([{ path: ORES, bytes: text('from B') }]),
    ]);
    expect([a.results[0], b.results[0]]).toMatchObject([
      { outcome: 'written' },
      { outcome: 'refused', reason: 'changed' },
    ]);
    expect(read(f.node, ORES)).toBe('from A');
  });

  it('without Web Locks there is no target: the writer is read-only and asks no permission', async () => {
    const f = fake({ [ORES]: 'v1' });
    const target = directoryTarget(f.root, undefined);
    expect(target).toBeUndefined();
    const writer = createPackWriter(directorySource(f.root), target);
    expect(writer.writable).toBe(false);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'read-only' }]);
    expect(f.permissionModes).toEqual([]);
    expect(read(f.node, ORES)).toBe('v1');
  });
});

describe('directorySource + writer: the picked folder is moved or deleted', () => {
  it('load rejects with root-unreadable instead of reporting the file absent', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    f.removed = true;
    await expect(writer.load(ORES)).rejects.toMatchObject({ name: 'PackError', code: 'root-unreadable' });
    expect(writer.recorded(ORES)).toBeUndefined();
  });

  it('a write after the folder was removed is refused as folder-unreadable and asks no handle with create', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    await writer.load('new.yml');
    f.removed = true;
    const report = await writer.write([{ path: ORES, bytes: text('v2') }, { path: 'new.yml', bytes: text('n') }]);
    expect(report.results).toMatchObject([
      { outcome: 'refused', reason: 'folder-unreadable' },
      { outcome: 'refused', reason: 'folder-unreadable' },
    ]);
    expect(f.calls.filter((c) => c.endsWith(':true'))).toEqual([]);
  });
});

describe('directoryTarget: writing through a FileSystemDirectoryHandle', () => {
  it('replaces a loaded file, asking readwrite permission only at the write', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect(f.permissionModes).toEqual([]);
    const report = await writer.write([{ path: ORES, bytes: text('v2') }]);
    expect(report.results).toEqual([{ path: ORES, outcome: 'written' }]);
    expect(f.permissionModes).toEqual(['readwrite']);
    expect(read(f.node, ORES)).toBe('v2');
  });

  it('creates a new file and its missing folders with getDirectoryHandle/getFileHandle({ create: true })', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    const glyph = 'pack-src/glyphs/star/texture.png';
    expect(await writer.load(glyph)).toEqual({ kind: 'absent' });
    expect((await writer.write([{ path: glyph, bytes: text('png') }])).results[0]?.outcome).toBe('written');
    expect(read(f.node, glyph)).toBe('png');
    expect(f.calls).toEqual(expect.arrayContaining(['dir:pack-src:true', 'dir:glyphs:true', 'dir:star:true', 'file:texture.png:true']));
  });

  it('a refused permission writes nothing and asks no handle with create', async () => {
    const f = fake({ [ORES]: 'v1' }, { permission: 'denied' });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'permission-denied' }]);
    expect(read(f.node, ORES)).toBe('v1');
    expect(f.calls.filter((c) => c.endsWith(':true'))).toEqual([]);
  });

  it('a dismissed prompt ("prompt" after the request) is a refusal too', async () => {
    const f = fake({ [ORES]: 'v1' }, { permission: 'prompt' });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'permission-denied' }]);
  });

  it('a stream write that fails is aborted (the old content stays) and the result is unknown', async () => {
    const f = fake({ [ORES]: 'v1' }, { failStreamWrite: true });
    const writer = writerOver(f);
    await writer.load(ORES);
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([
      { outcome: 'unknown', cause: 'write-failed', detail: 'Disk full' },
    ]);
    expect(f.aborted).toEqual(['ores.yml']);
    expect(read(f.node, ORES)).toBe('v1');
  });

  it('a file standing where a folder must be created makes the result unknown, never an exception', async () => {
    const f = fake({ [ORES]: 'v1', 'pack-src': 'a file' });
    const writer = writerOver(f);
    await writer.load('pack-src/pack.json');
    expect((await writer.write([{ path: 'pack-src/pack.json', bytes: text('{}') }])).results).toMatchObject([
      { outcome: 'unknown', cause: 'write-failed' },
    ]);
  });

  it('a file changed on disk since load is refused before any handle is asked with create', async () => {
    const f = fake({ [ORES]: 'v1' });
    const writer = writerOver(f);
    await writer.load(ORES);
    f.node.dirs.get('src')?.dirs.get('main')?.dirs.get('resources')?.files.set('ores.yml', text('edited'));
    expect((await writer.write([{ path: ORES, bytes: text('v2') }])).results).toMatchObject([{ outcome: 'refused', reason: 'changed' }]);
    expect(f.calls.filter((c) => c.endsWith(':true'))).toEqual([]);
    expect(read(f.node, ORES)).toBe('edited');
  });
});

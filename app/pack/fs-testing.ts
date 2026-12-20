// Test stand-ins for the File System Access API: a directory handle that behaves like Chromium's, and the
// Web Locks stand-in shared by every writer over it (one origin). Used by fs-write.test.ts and
// controller-write.test.ts; never imported by the application.
import { decode, fakeLock, text } from '../../src/pack/write-testing';

export interface FakeNode {
  readonly dirs: Map<string, FakeNode>;
  readonly files: Map<string, Uint8Array<ArrayBuffer>>;
}

export interface FakeOptions {
  permission?: PermissionState;
  /** Makes the stream's write reject (disk full). */
  failStreamWrite?: boolean;
  /** Called when a stream closes, just before its bytes land (another program racing the write). */
  beforeClose?: (name: string) => void;
}

export interface Fake {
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
export function fake(initial: Record<string, string>, options: FakeOptions = {}, name = 'BeltariaContent'): Fake {
  const node: FakeNode = { dirs: new Map(), files: new Map() };
  for (const [p, s] of Object.entries(initial)) {
    const parts = p.split('/');
    const fileName = parts.pop() ?? '';
    let n = node;
    for (const seg of parts) {
      let next = n.dirs.get(seg);
      if (!next) { next = { dirs: new Map(), files: new Map() }; n.dirs.set(seg, next); }
      n = next;
    }
    n.files.set(fileName, text(s));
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

  const dirHandle = (dirName: string, n: FakeNode): FileSystemDirectoryHandle => {
    const handle = {
      name: dirName,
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
              close: () => {
                options.beforeClose?.(s);
                closesUnderLock.push(lock.held);
                n.files.set(s, swap);
                return Promise.resolve();
              },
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

  const result: Fake = { root: dirHandle(name, node), node, permissionModes, aborted, calls, locks, lockNames, closesUnderLock, removed: false };
  return result;
}

/** The text of the file at `path` in the fake, or undefined when there is none. */
export const read = (node: FakeNode, path: string): string | undefined => {
  const parts = path.split('/');
  const fileName = parts.pop() ?? '';
  let n: FakeNode | undefined = node;
  for (const s of parts) n = n?.dirs.get(s);
  const b = n?.files.get(fileName);
  return b && decode(b);
};

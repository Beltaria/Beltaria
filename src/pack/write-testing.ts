// Test helpers: an in-memory folder that can be read and written, with hooks to inject other writers and
// failures at each step of a write. Imported by tests only, never by the application.
import { PackError, type DirEntry, type PackSource } from './source';
import type { WriteTarget } from './write';

export const text = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);
export const decode = (b: Uint8Array): string => new TextDecoder().decode(b);

export interface ReadLogEntry {
  readonly path: string;
  /** The bytes returned, or undefined when the read found no file. */
  readonly bytes: Uint8Array | undefined;
}

export interface FakeFolderHooks {
  /** Answer of the permission request (or a rejection, to mimic a missing user gesture). */
  permission?: (() => Promise<PermissionState>) | undefined;
  /** Runs inside writeFile, before any byte lands: another writer racing the Studio. */
  beforeWrite?: ((path: string) => Promise<void> | void) | undefined;
  /** Runs once the bytes landed, before writeFile resolves: another writer before the read-back. */
  afterWrite?: ((path: string) => Promise<void> | void) | undefined;
  /** When it returns true for a path, writeFile lands only the first half of the bytes, then rejects. */
  failMidway?: ((path: string) => boolean) | undefined;
  /** When it returns true for a path, readFile rejects with an I/O error. */
  failRead?: ((path: string) => boolean) | undefined;
  /** Runs synchronously when readFile finds no file, before it rejects: another writer right after. */
  onReadMiss?: ((path: string) => void) | undefined;
  /** Runs synchronously just before the bytes land (nothing can run between it and the landing). */
  landing?: ((path: string, bytes: Uint8Array) => void) | undefined;
  /**
   * The opened folder was moved, deleted or its drive unplugged. Behaves like Chromium: every entry under
   * it reads as not found, `exists` is false, `checkRoot` rejects with `root-unreadable`, and writeFile
   * rejects with NotFoundError.
   */
  rootUnreadable?: boolean | undefined;
  /** When it returns true, the lock request rejects before running its task (lock manager unavailable). */
  failLock?: (() => boolean) | undefined;
}

/**
 * A FIFO mutex standing for the origin-wide Web Lock: every writer built over the same FakeFolder shares
 * it, as every tab of one origin shares a lock name. Released when the task settles, like Web Locks.
 */
export interface FakeLock {
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  /** Whether a task holds the lock now. */
  readonly held: boolean;
  /** How many tasks were granted the lock. */
  readonly granted: number;
}

export function fakeLock(fail: () => boolean = () => false): FakeLock {
  let tail: Promise<unknown> = Promise.resolve();
  let held = false;
  let granted = 0;
  return {
    exclusive<T>(task: () => Promise<T>): Promise<T> {
      if (fail()) return Promise.reject(new DOMException('The lock manager is not available', 'InvalidStateError'));
      const run = tail.then(async () => {
        held = true;
        granted++;
        try {
          return await task();
        } finally {
          held = false;
        }
      });
      tail = run.then(() => undefined, () => undefined);
      return run;
    },
    get held() { return held; },
    get granted() { return granted; },
  };
}

export interface FakeFolder {
  /** The folder content, by path: tests read and change it directly (another program). */
  readonly files: Map<string, Uint8Array>;
  readonly source: PackSource;
  /** The target every writer of this folder uses; its `exclusive` is `lock`. */
  readonly target: WriteTarget;
  readonly lock: FakeLock;
  readonly hooks: FakeFolderHooks;
  /** Raw paths passed to writeFile, in call order. */
  readonly writes: string[];
  readonly reads: ReadLogEntry[];
  permissionRequests: number;
}

const isFolder = (files: Map<string, Uint8Array>, path: string): boolean =>
  path === '' || [...files.keys()].some((k) => k.startsWith(`${path}/`));

/** A writable in-memory folder holding `initial` (path to text). */
export function fakeFolder(initial: Record<string, string> = {}, name = 'BeltariaContent'): FakeFolder {
  const files = new Map<string, Uint8Array>(Object.entries(initial).map(([p, s]) => [p, text(s)]));
  const hooks: FakeFolderHooks = {};
  const writes: string[] = [];
  const reads: ReadLogEntry[] = [];
  const lock = fakeLock(() => hooks.failLock?.() ?? false);
  const gone = (): boolean => hooks.rootUnreadable === true;

  const source: PackSource = {
    name,
    list: (path) => {
      if (gone() || !isFolder(files, path)) return Promise.resolve(undefined);
      const prefix = path === '' ? '' : `${path}/`;
      const entries = new Map<string, DirEntry['kind']>();
      for (const k of files.keys()) {
        if (!k.startsWith(prefix)) continue;
        const [first = '', ...rest] = k.slice(prefix.length).split('/');
        entries.set(first, rest.length > 0 ? 'directory' : 'file');
      }
      return Promise.resolve([...entries].map(([n, kind]) => ({ name: n, kind })));
    },
    readFile: (path) => {
      if (hooks.failRead?.(path)) return Promise.reject(new Error(`I/O error reading ${path}`));
      const bytes = gone() ? undefined : files.get(path);
      reads.push({ path, bytes: bytes?.slice() });
      if (!bytes) {
        hooks.onReadMiss?.(path);
        return Promise.reject(new PackError('not-found', 'No such file in the folder', path));
      }
      return Promise.resolve(bytes.slice());
    },
    exists: (path) => Promise.resolve(!gone() && (files.has(path) || isFolder(files, path))),
    checkRoot: () =>
      gone() ? Promise.reject(new PackError('root-unreadable', 'Cannot read the opened folder: it was moved or deleted')) : Promise.resolve(),
  };

  const folder: FakeFolder = {
    files,
    source,
    lock,
    hooks,
    writes,
    reads,
    permissionRequests: 0,
    target: {
      requestWrite: () => {
        folder.permissionRequests++;
        return hooks.permission ? hooks.permission() : Promise.resolve('granted');
      },
      exclusive: (task) => lock.exclusive(task),
      writeFile: async (path, bytes) => {
        writes.push(path);
        await hooks.beforeWrite?.(path);
        if (gone()) throw new DOMException('A requested file or directory could not be found.', 'NotFoundError');
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) {
          if (files.has(parts.slice(0, i).join('/'))) throw new Error(`A file blocks the folder of ${path}`);
        }
        if (isFolder(files, path)) throw new Error(`A folder has the name ${path}`);
        if (hooks.failMidway?.(path)) {
          files.set(path, bytes.slice(0, Math.floor(bytes.length / 2)));
          throw new Error(`Disk full while writing ${path}`);
        }
        hooks.landing?.(path, bytes);
        files.set(path, bytes.slice());
        await hooks.afterWrite?.(path);
      },
    },
  };
  return folder;
}

/** A gate: calls wait until `open()` is called. */
export function gate(): { wait: () => Promise<void>; open: () => void } {
  let release: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => { release = resolve; });
  return { wait: () => opened, open: () => { release(); } };
}

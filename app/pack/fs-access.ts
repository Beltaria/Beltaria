// File System Access API (Chrome, Edge): the picked folder as a PackSource, and the permission calls the
// DOM typings do not declare yet.
import { PackError, type DirEntry, type PackSource } from '../../src/pack/source';
import type { WriteTarget } from '../../src/pack/write';

type PermissionMode = 'read' | 'readwrite';

interface PermissionCapable {
  queryPermission(options: { mode: PermissionMode }): Promise<PermissionState>;
  requestPermission(options: { mode: PermissionMode }): Promise<PermissionState>;
}

interface PickerWindow {
  showDirectoryPicker(options?: { id?: string; mode?: PermissionMode }): Promise<FileSystemDirectoryHandle>;
}

/**
 * The folder is opened for reading; write permission is asked only by `directoryTarget`, at the click
 * that writes.
 */
const MODE: PermissionMode = 'read';

export const canPickDirectory = (): boolean => 'showDirectoryPicker' in window;

/** Opens the system folder picker; resolves undefined when the user cancels it. */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    return await (window as unknown as PickerWindow).showDirectoryPicker({ id: 'beltaria-content', mode: MODE });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return undefined;
    throw e;
  }
}

export const queryPermission = (handle: FileSystemDirectoryHandle): Promise<PermissionState> =>
  (handle as unknown as PermissionCapable).queryPermission({ mode: MODE });

/** Must run inside a user gesture (a click). */
export const requestPermission = (handle: FileSystemDirectoryHandle): Promise<PermissionState> =>
  (handle as unknown as PermissionCapable).requestPermission({ mode: MODE });

const isMissing = (e: unknown): boolean =>
  e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');

/** Adapter over a picked directory: each call walks from the root handle, so nothing else is ever opened. */
export function directorySource(root: FileSystemDirectoryHandle): PackSource {
  const segments = (path: string): string[] => path.split('/').filter((s) => s !== '');

  const dirAt = async (path: string): Promise<FileSystemDirectoryHandle | undefined> => {
    let dir = root;
    try {
      for (const s of segments(path)) dir = await dir.getDirectoryHandle(s);
      return dir;
    } catch (e) {
      if (isMissing(e)) return undefined;
      throw e;
    }
  };

  const fileAt = async (path: string): Promise<FileSystemFileHandle | undefined> => {
    const parts = segments(path);
    const name = parts.pop();
    if (name === undefined) return undefined;
    const dir = await dirAt(parts.join('/'));
    if (!dir) return undefined;
    try {
      return await dir.getFileHandle(name);
    } catch (e) {
      if (isMissing(e)) return undefined;
      throw e;
    }
  };

  return {
    name: root.name,
    list: async (path) => {
      const dir = await dirAt(path);
      if (!dir) return undefined;
      const entries: DirEntry[] = [];
      for await (const handle of dir.values()) entries.push({ name: handle.name, kind: handle.kind });
      return entries;
    },
    readFile: async (path) => {
      const handle = await fileAt(path);
      if (!handle) throw new PackError('not-found', 'No such file in the folder', path);
      return new Uint8Array(await (await handle.getFile()).arrayBuffer());
    },
    exists: async (path) => (await fileAt(path)) !== undefined || (await dirAt(path)) !== undefined,
    // dirAt maps NotFoundError to "absent" at every level, and Chromium also throws NotFoundError under a
    // folder that was deleted or moved: only a read of the root itself tells the two apart. Any failure
    // here, NotFoundError included, means the folder cannot be read, never that it holds nothing.
    checkRoot: async () => {
      try {
        // One entry is enough to prove the folder is readable; the iterator is then left to the GC.
        await root.values().next();
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        throw new PackError('root-unreadable', `Cannot read the opened folder: ${reason}`);
      }
    },
  };
}

/** One name for the whole origin: every tab of the Studio, whatever folder it opened, takes this lock. */
const WRITE_LOCK = 'beltaria-pack-write';

/**
 * The browser's Web Locks, or undefined where they do not exist (an insecure context, an old browser).
 * Every Chromium that has showDirectoryPicker has them in a secure context.
 */
export const webLocks = (): LockManager | undefined =>
  typeof navigator === 'object' && 'locks' in navigator ? navigator.locks : undefined;

/**
 * Write adapter over a picked directory (see src/pack/write.ts for the protocol around it), or undefined
 * when `locks` is undefined. That is where the "no unlocked fallback" decision lives: without Web Locks two
 * tabs could overwrite each other, so the folder gets no target and its writer is read-only. Callers pass
 * `webLocks()`; tests pass a stand-in.
 *
 * Each write walks from the root handle by the segments of an already checked SafePath, creating missing
 * folders. In Chromium a writable stream writes to a temporary file that replaces the real one only on
 * `close()`; a failure before that is cancelled with `abort()`. The writer still treats any rejection as
 * "state unknown": a created folder or an empty new file may remain.
 */
export function directoryTarget(root: FileSystemDirectoryHandle, locks: LockManager | undefined): WriteTarget | undefined {
  if (locks === undefined) return undefined;
  return {
    // Must run inside the click that writes: requestPermission needs a user gesture.
    requestWrite: () => (root as unknown as PermissionCapable).requestPermission({ mode: 'readwrite' }),
    // Web Locks release the lock when the callback's promise settles, fulfilled or rejected.
    exclusive: async (task) => await locks.request(WRITE_LOCK, () => task()),
    writeFile: async (path, bytes) => {
      const parts = path.split('/');
      const name = parts.pop() ?? '';
      let dir = root;
      for (const s of parts) dir = await dir.getDirectoryHandle(s, { create: true });
      const file = await dir.getFileHandle(name, { create: true });
      const stream = await file.createWritable();
      try {
        await stream.write(bytes);
      } catch (e) {
        try {
          await stream.abort();
        } catch (abortError) {
          throw new AggregateError([e, abortError], `Writing "${path}" failed and could not be cancelled`, { cause: abortError });
        }
        throw e;
      }
      await stream.close();
    },
  };
}

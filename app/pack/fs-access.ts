// File System Access API (Chrome, Edge): the picked folder as a PackSource, and the permission calls the
// DOM typings do not declare yet.
import { PackError, type DirEntry, type PackSource } from '../../src/pack/source';

type PermissionMode = 'read' | 'readwrite';

interface PermissionCapable {
  queryPermission(options: { mode: PermissionMode }): Promise<PermissionState>;
  requestPermission(options: { mode: PermissionMode }): Promise<PermissionState>;
}

interface PickerWindow {
  showDirectoryPicker(options?: { id?: string; mode?: PermissionMode }): Promise<FileSystemDirectoryHandle>;
}

/** Read access is all this step needs. */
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

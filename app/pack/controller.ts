import { sourceFromFolderFiles, sourceFromZip } from '../../src/pack/memory-source';
import { detailOf, PackSession, type PackRequest } from '../../src/pack/session';
import type { PackSource } from '../../src/pack/source';
import type { HandleStore } from './handle-store';

/** The user actions on the pack, bound to one session (Facade over the session, the picker and the store). */
export interface PackActions {
  /** Whether the browser can open a folder directly (else: import a folder or a zip). */
  readonly canPick: boolean;
  pickFolder(): Promise<void>;
  /** Retries the folder on offer (permission prompt, or a folder that could not be read); call from a click. */
  reopen(): Promise<void>;
  importFolder(files: readonly File[]): Promise<void>;
  importZip(file: File): Promise<void>;
  /** Closes the pack and forgets the remembered folder. */
  close(): Promise<void>;
  /** On start: reopens the remembered folder silently when permission is still granted. */
  restore(): Promise<void>;
}

/** The folder picker and the file system calls the actions use (fs-access.ts in the application). */
export interface FolderAccess {
  readonly canPick: boolean;
  /** Resolves undefined when the user cancels the picker. */
  pickDirectory(): Promise<FileSystemDirectoryHandle | undefined>;
  queryPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState>;
  /** Must run inside a user gesture. */
  requestPermission(handle: FileSystemDirectoryHandle): Promise<PermissionState>;
  sourceOf(handle: FileSystemDirectoryHandle): PackSource;
}

/**
 * Synchronization story. Writers of the remembered folder: pick and change (save on open, forget on a
 * refused folder), restore and retry (save again on open, forget on a refused folder), close (forget).
 * Each store call is made synchronously right after checking that its request is still the session's
 * newest (no await in between), so a superseded request never writes and the calls reach the store in
 * the order of the user's intents; the store makes the last call win whatever order its writes land in
 * (handle-store.ts). An unreadable folder makes no call: the remembered one is kept. All of it runs on
 * the one UI thread; `offered` and `picking` are only touched between awaits, under the same check.
 */
export function createPackActions(session: PackSession, handles: HandleStore, fs: FolderAccess): PackActions {
  /** The folder the reopen button retries: the remembered one, or the one that could not be read. */
  let offered: FileSystemDirectoryHandle | undefined;
  /** The system picker is open: a second click (double click) would only fail with NotAllowedError. */
  let picking = false;

  const openFolder = async (request: PackRequest, handle: FileSystemDirectoryHandle): Promise<void> => {
    const outcome = await session.open(request, fs.sourceOf(handle), 'folder');
    if (request.signal.aborted) return;
    if (outcome === 'open') {
      offered = handle;
      try {
        await handles.save(handle);
      } catch (e) {
        session.warnNotRemembered(request, e);
      }
    } else if (outcome === 'refused') {
      offered = undefined;
      try {
        await handles.forget();
      } catch (e) {
        session.showEmpty(request, { kind: 'failed', step: 'forget', detail: detailOf(e) });
      }
    } else if (outcome === 'unreachable') {
      offered = handle;
    }
  };

  const importWith = async (name: string, build: () => Promise<PackSource>): Promise<void> => {
    const request = session.begin();
    try {
      await session.open(request, await build(), 'import');
    } catch (e) {
      session.fail(request, name, e);
    }
  };

  return {
    canPick: fs.canPick,

    pickFolder: async () => {
      if (picking) return;
      picking = true;
      let handle: FileSystemDirectoryHandle | undefined;
      try {
        handle = await fs.pickDirectory();
      } catch (e) {
        session.showEmpty(session.begin(), { kind: 'failed', step: 'picker', detail: detailOf(e) });
        return;
      } finally {
        picking = false;
      }
      if (!handle) return;
      await openFolder(session.begin(), handle);
    },

    reopen: async () => {
      const handle = offered;
      if (!handle) return;
      const request = session.begin();
      let permission: PermissionState;
      try {
        permission = await fs.requestPermission(handle);
      } catch (e) {
        session.unreachable(request, handle.name, e);
        return;
      }
      if (permission === 'granted') await openFolder(request, handle);
      else session.offerReopen(request, handle.name);
    },

    importFolder: (files) =>
      importWith(files[0]?.webkitRelativePath.split('/')[0] ?? 'dossier', () =>
        Promise.resolve(
          sourceFromFolderFiles(
            files.map((f) => ({ path: f.webkitRelativePath, read: async () => new Uint8Array(await f.arrayBuffer()) })),
          ),
        ),
      ),

    importZip: (file) => importWith(file.name, async () => sourceFromZip(file.name, new Uint8Array(await file.arrayBuffer()))),

    close: async () => {
      const request = session.begin();
      session.showEmpty(request);
      offered = undefined;
      if (!fs.canPick) return;
      try {
        await handles.forget();
      } catch (e) {
        session.showEmpty(request, { kind: 'failed', step: 'forget', detail: detailOf(e) });
      }
    },

    restore: async () => {
      const request = session.begin();
      if (!fs.canPick) {
        session.showEmpty(request);
        return;
      }
      let handle: FileSystemDirectoryHandle | undefined;
      try {
        handle = await handles.load();
      } catch (e) {
        session.fail(request, 'dossier mémorisé', e);
        return;
      }
      if (request.signal.aborted) return;
      if (!handle) {
        session.showEmpty(request);
        return;
      }
      offered = handle;
      let permission: PermissionState;
      try {
        permission = await fs.queryPermission(handle);
      } catch (e) {
        session.unreachable(request, handle.name, e);
        return;
      }
      if (permission === 'granted') await openFolder(request, handle);
      else session.offerReopen(request, handle.name);
    },
  };
}

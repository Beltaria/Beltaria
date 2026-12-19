// Test helpers for the remembered-folder store. Imported by tests only, never by the application.
import type { FolderRecords, IntentMarker, StoredFolder } from './handle-store';

/** A stand-in directory handle: only its name is read outside the file system adapter. */
export const folder = (name: string): FileSystemDirectoryHandle => ({ name, kind: 'directory' }) as unknown as FileSystemDirectoryHandle;

/** One record write waiting to land: `land()` applies it now, `drop()` loses it (the page was unloaded first). */
export interface PendingWrite {
  land(): void;
  drop(): void;
}

/**
 * Records whose writes land only when the test says so, in any order, or never: the pessimistic model
 * of the database (a write may land after a newer one, or be lost to an unload). `update` applies its
 * decision against the record as it is when the write lands, as a read-write transaction does.
 */
export function deferredRecords(initial?: StoredFolder): FolderRecords & { readonly pending: PendingWrite[]; value(): StoredFolder | undefined } {
  let value = initial;
  const pending: PendingWrite[] = [];
  return {
    pending,
    value: () => value,
    read: () => Promise.resolve(value),
    update: (decide) =>
      new Promise<void>((resolve) => {
        const write: PendingWrite = {
          land: () => {
            pending.splice(pending.indexOf(write), 1);
            const next = decide(value);
            if (next !== 'keep') value = next ?? undefined;
            resolve();
          },
          drop: () => { pending.splice(pending.indexOf(write), 1); },
        };
        pending.push(write);
      }),
  };
}

/** The synchronous intent marker (localStorage in the application). */
export function memoryMarker(initial: string | null = null): IntentMarker {
  let token = initial;
  return { get: () => token, set: (t) => { token = t; } };
}

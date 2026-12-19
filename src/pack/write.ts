/*
 * Write side of pack access: the only code that changes files in the opened folder.
 *
 * Synchronization story.
 *
 * The opened folder is shared mutable state. Its writers in production, and what stops each:
 *   a. this writer's own calls (one PackWriter per opened folder in a tab): every load and write runs
 *      through a single FIFO queue (Active Object style serialization). A write starts only once the
 *      previous load or write has finished, so an older Studio write never lands after a newer one, and
 *      the records are only touched by the task that holds the queue;
 *   b. other tabs or windows of the Studio on the same folder (same origin): each file's re-read, write
 *      and read-back (steps 2 and 3 below) run while holding one origin-wide Web Lock, `WriteTarget.
 *      exclusive` (name `beltaria-pack-write`). A second tab therefore re-reads only after the first tab's
 *      bytes landed and were read back: it sees them, differs from its own record, and is refused as
 *      `changed`. Two tabs can never both report "written" over the same base. There is no unlocked
 *      fallback: a WriteTarget cannot exist without its lock, and where the browser has no Web Locks the
 *      adapter gives no target, so the folder is read-only (app/pack/fs-access.ts, `directoryTarget`);
 *   c. every other program (a text or image editor, git checkouts and pulls, a sync or backup tool, the
 *      file manager): none of them takes that lock, and the File System Access API offers none on the real
 *      file, so nothing here can exclude them. Against them the protocol is optimistic concurrency control
 *      with a compare step, below; it also detects any change a tab makes outside the lock (a load).
 *
 * Queue and lock compose in that order: a write call first waits for its turn in this writer's queue, then
 * takes the lock once per file, for that file's steps 2 and 3 only. Per file, not per call, because each
 * file is compared and reported on its own (no promise spans files), so holding the lock across a whole
 * batch would only make the other tab wait longer for no guarantee. The single lock name makes the order
 * queue then lock the same in every tab, and no task waits for a queue while holding the lock: no
 * deadlock. The lock is released when the task settles, whatever its outcome (Web Locks semantics).
 *
 * The protocol, per file:
 *   1. `load` records the bytes the file held when it was read (or that it was absent);
 *   2. at the user's click, `write` reads the file again and refuses when it differs from that record
 *      (changed, appeared, vanished): nothing is written;
 *   3. otherwise it writes, then reads the file back and compares it with what was written.
 * A Chromium folder that was moved or deleted answers every entry as not found. So wherever a read finds
 * no file (load, step 2, the read-back), the root is checked (`PackSource.checkRoot`) before that absence
 * is believed: `load` then rejects with `root-unreadable`, step 2 refuses with `folder-unreadable` without
 * writing, and the read-back ends "unknown" (`read-back-failed`): the bytes may have landed before the
 * folder went away, so nothing can honestly be said about the file.
 *
 * The window that stays open concerns other programs only (c): between the re-read of step 2 and the
 * moment the new content replaces the file in step 3 (in Chromium, the close of the writable stream). A
 * change another program makes inside that window is overwritten without notice; it lasts as long as one
 * write of one file. A change made after the write and before the read-back is noticed: the result is
 * "unknown". The user is told, per file, "written", "refused" with the reason (nothing was written to
 * that file), or "unknown": the file may hold the new content, the old one, a partial one or another
 * program's; nothing is retried or restored automatically, and that file must be loaded again (and
 * checked by the user) before the Studio writes it again.
 *
 * Rules held here: nothing writes unless `write` is called (the screens call it from a click only); no
 * network request; paths are checked with `parseWritePath` before any handle or permission is asked for;
 * a read-only source refuses every write with a typed result.
 */
import { PackError, type PackSource } from './source';
import { parseWritePath, type SafePath } from './write-path';

/** Write access to the opened folder (Adapter pattern, the counterpart of PackSource). */
export interface WriteTarget {
  /**
   * Asks for permission to write. Called synchronously at the start of `PackWriter.write`, so inside the
   * click that asked for the write (a permission prompt needs that user gesture).
   */
  requestWrite(): Promise<PermissionState>;
  /**
   * Runs `task` while holding the origin-wide write lock shared by every tab of the Studio, and releases
   * it when the task settles, fulfilled or rejected. Rejects without running `task` when the lock cannot
   * be requested.
   */
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  /**
   * Replaces the whole content of the file at `path` with `bytes`, creating the file and its parent
   * folders when needed. A rejection means the state of the file is unknown.
   */
  writeFile(path: SafePath, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
}

/** What the Studio recorded about one file when it last read or wrote it. */
export type Loaded =
  | { readonly kind: 'file'; readonly bytes: Uint8Array }
  | { readonly kind: 'absent' };

/** The record of a file whose last write ended "unknown": it must be loaded again. */
export type Recorded = Loaded | { readonly kind: 'unknown' };

export interface FileChange {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export type RefusalReason =
  /** The path is unsafe (see parseWritePath); no handle was asked for. */
  | 'bad-path'
  /**
   * The writer has no WriteTarget: the folder was imported (folder upload or zip), or the browser has no
   * Web Locks to keep two tabs from overwriting each other.
   */
  | 'read-only'
  /** The origin-wide write lock could not be requested; nothing was read again nor written. */
  | 'lock-unavailable'
  /** The opened folder itself cannot be read any more (moved, deleted, drive unplugged). */
  | 'folder-unreadable'
  /** The user (or the browser) did not grant write permission. */
  | 'permission-denied'
  /** The file was never loaded by this writer: there is nothing to compare with. */
  | 'not-loaded'
  /** The last write of this file ended "unknown": it must be loaded again first. */
  | 'state-unknown'
  /** The file holds other bytes than the ones loaded (or a folder now has its name). */
  | 'changed'
  /** The file was absent when loaded and now exists. */
  | 'appeared'
  /** The file was loaded and is now gone. */
  | 'vanished'
  /** The file could not be read again before writing. */
  | 'unreadable';

export type UnknownCause = 'write-failed' | 'read-back-failed' | 'read-back-differs';

export type FileResult =
  | { readonly path: string; readonly outcome: 'written' }
  | { readonly path: string; readonly outcome: 'refused'; readonly reason: RefusalReason; readonly detail: string }
  | { readonly path: string; readonly outcome: 'unknown'; readonly cause: UnknownCause; readonly detail: string };

/** One result per change, in the order of the changes. */
export interface WriteReport {
  readonly results: readonly FileResult[];
}

export interface PackWriter {
  /** False without a WriteTarget (imported folder, no Web Locks): every write is refused with `read-only`. */
  readonly writable: boolean;
  /**
   * Reads the file at `path` and records it as the base of the next write. Resolves with the bytes, or
   * `absent` when no file has this name (a file to create). Rejects with a PackError: `bad-path` for an
   * unsafe path, `unreadable` when a folder has this name, `root-unreadable` when the opened folder itself
   * cannot be read (nothing is recorded then), or the source's own read error.
   */
  load(path: string): Promise<Loaded>;
  /**
   * Writes `changes`, each file on its own (see the synchronization story above). Never rejects: every
   * failure is a result. Must only be called from a user action.
   */
  write(changes: readonly FileChange[]): Promise<WriteReport>;
  /** What is recorded for `path` (a copy), or undefined when it was never loaded. */
  recorded(path: string): Recorded | undefined;
}

type Snapshot = Loaded | { readonly kind: 'folder' };

const detailOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const copyOf = (r: Recorded): Recorded => (r.kind === 'file' ? { kind: 'file', bytes: r.bytes.slice() } : r);

/**
 * The write side over `source` (reads) and `target` (writes); `target` undefined for a read-only source.
 * One writer per opened folder: its records are only meaningful for that folder.
 */
export function createPackWriter(source: PackSource, target: WriteTarget | undefined): PackWriter {
  const records = new Map<string, Recorded>();
  let tail: Promise<unknown> = Promise.resolve();

  /** Runs `task` after every task queued before it (FIFO). The caller gets the task's own outcome. */
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    // The queue only orders tasks: a failed task is reported to its caller through `run`.
    tail = run.then(() => undefined, () => undefined);
    return run;
  };

  /**
   * Reads what is at `path` now: bytes, absent, or a folder with that name. An absence is only returned
   * once the root was proven readable (a removed folder answers every entry as not found); otherwise it
   * rejects with the `root-unreadable` PackError of `checkRoot`.
   *
   * After a not-found read, `list` only tells a folder from anything else. Asking `exists` there would be
   * a second read of the same name: a file another writer creates between the two reads would be taken
   * for a folder. With `list`, such a file reads as absent, which was true at the first read, and the
   * compare step of the next write notices it.
   */
  const snapshot = async (path: SafePath): Promise<Snapshot> => {
    try {
      return { kind: 'file', bytes: await source.readFile(path) };
    } catch (e) {
      if (!(e instanceof PackError && e.code === 'not-found')) throw e;
      if ((await source.list(path)) !== undefined) return { kind: 'folder' };
      await source.checkRoot();
      return { kind: 'absent' };
    }
  };

  const isRootUnreadable = (e: unknown): boolean => e instanceof PackError && e.code === 'root-unreadable';

  /** Why the file now differs from what was loaded, or null when it does not. */
  const difference = (base: Loaded, now: Snapshot): RefusalReason | null => {
    if (base.kind === 'absent') return now.kind === 'absent' ? null : 'appeared';
    if (now.kind === 'absent') return 'vanished';
    if (now.kind === 'folder') return 'changed';
    return sameBytes(base.bytes, now.bytes) ? null : 'changed';
  };

  const refused = (path: string, reason: RefusalReason, detail: string): FileResult => ({ path, outcome: 'refused', reason, detail });

  const unknown = (path: SafePath, cause: UnknownCause, detail: string): FileResult => {
    records.set(path, { kind: 'unknown' });
    return { path, outcome: 'unknown', cause, detail };
  };

  /** Steps 2 and 3 for one file; runs inside the queue and the lock, after permission was granted. */
  const writeOne = async (w: WriteTarget, path: SafePath, bytes: Uint8Array<ArrayBuffer>): Promise<FileResult> => {
    const base = records.get(path);
    if (base === undefined) return refused(path, 'not-loaded', 'The file was not loaded before this write');
    if (base.kind === 'unknown') return refused(path, 'state-unknown', 'The last write of this file ended in an unknown state');
    let now: Snapshot;
    try {
      now = await snapshot(path);
    } catch (e) {
      if (isRootUnreadable(e)) return refused(path, 'folder-unreadable', detailOf(e));
      return refused(path, 'unreadable', `Cannot read the file again before writing: ${detailOf(e)}`);
    }
    const reason = difference(base, now);
    if (reason !== null) return refused(path, reason, 'The file changed since it was loaded');
    try {
      await w.writeFile(path, bytes);
    } catch (e) {
      return unknown(path, 'write-failed', detailOf(e));
    }
    let back: Snapshot;
    try {
      back = await snapshot(path);
    } catch (e) {
      return unknown(path, 'read-back-failed', detailOf(e));
    }
    if (back.kind !== 'file' || !sameBytes(back.bytes, bytes)) {
      return unknown(path, 'read-back-differs', 'The file read back does not hold the bytes written');
    }
    records.set(path, { kind: 'file', bytes });
    return { path, outcome: 'written' };
  };

  /** `writeOne` while holding the origin-wide lock (writer b of the synchronization story). */
  const lockedWriteOne = async (w: WriteTarget, path: SafePath, bytes: Uint8Array<ArrayBuffer>): Promise<FileResult> => {
    // An object, so TypeScript does not narrow the flag to its initial value across the callback.
    const task = { started: false };
    try {
      return await w.exclusive(() => {
        task.started = true;
        return writeOne(w, path, bytes);
      });
    } catch (e) {
      // writeOne turns every failure into a result, so a rejection comes from the lock. Before the task
      // ran nothing was touched; after it, its effect is unknown.
      return task.started ? unknown(path, 'write-failed', detailOf(e)) : refused(path, 'lock-unavailable', `Cannot take the write lock: ${detailOf(e)}`);
    }
  };

  return {
    writable: target !== undefined,

    load: (path) => {
      const parsed = parseWritePath(path);
      if (!parsed.ok) return Promise.reject(new PackError('bad-path', `Refused path: ${parsed.problem}`, path));
      const safe = parsed.path;
      return enqueue(async () => {
        const now = await snapshot(safe);
        if (now.kind === 'folder') throw new PackError('unreadable', 'A folder has this name, not a file', path);
        records.set(safe, now);
        return now.kind === 'file' ? { kind: 'file', bytes: now.bytes.slice() } : now;
      });
    },

    write: (changes) => {
      // Synchronous part, inside the click: check every path, copy the bytes (the caller may reuse its
      // buffers), and ask for permission before any await so the browser still sees the user gesture.
      const items = changes.map((c) => ({ change: c, parsed: parseWritePath(c.path), bytes: c.bytes.slice() }));
      const anyValid = items.some((i) => i.parsed.ok);
      const permission: Promise<{ granted: boolean; detail: string }> | undefined =
        target !== undefined && anyValid
          ? target.requestWrite().then(
              (state) => ({ granted: state === 'granted', detail: `Write permission: ${state}` }),
              (e: unknown) => ({ granted: false, detail: `Write permission could not be asked: ${detailOf(e)}` }),
            )
          : undefined;

      return enqueue(async () => {
        const granted = permission === undefined ? undefined : await permission;
        const results: FileResult[] = [];
        for (const { change, parsed, bytes } of items) {
          if (!parsed.ok) results.push(refused(change.path, 'bad-path', `Refused path: ${parsed.problem}`));
          else if (target === undefined) results.push(refused(change.path, 'read-only', 'The folder was imported and cannot be written'));
          else if (granted === undefined || !granted.granted) results.push(refused(change.path, 'permission-denied', granted?.detail ?? 'No permission'));
          else results.push(await lockedWriteOne(target, parsed.path, bytes));
        }
        return { results };
      });
    },

    recorded: (path) => {
      const r = records.get(path);
      return r && copyOf(r);
    },
  };
}

const REFUSAL_TEXT: Record<RefusalReason, string> = {
  'bad-path': "Ce chemin n'est pas accepté : il doit rester dans le dossier ouvert. Rien n'a été écrit.",
  'read-only':
    "Ce dossier est ouvert en lecture seule : il a été importé, ou ce navigateur ne permet pas d'empêcher deux onglets d'écrire en même temps. Rien n'a été écrit.",
  'lock-unavailable': "Le Studio n'a pas pu se réserver l'écriture du dossier face à ses autres onglets. Rien n'a été écrit, réessayez.",
  'folder-unreadable':
    "Le dossier ouvert ne peut plus être lu : il a peut-être été déplacé, supprimé, ou son disque débranché. Rien n'a été écrit, rouvrez le dossier.",
  'permission-denied': "L'autorisation d'écrire dans le dossier n'a pas été accordée. Rien n'a été écrit.",
  'not-loaded': "Ce fichier n'a pas été lu avant la modification. Rien n'a été écrit.",
  'state-unknown': "La dernière écriture de ce fichier n'a pas pu être vérifiée. Rechargez-le avant de l'écrire à nouveau. Rien n'a été écrit.",
  changed: "Ce fichier a été modifié par un autre programme ou un autre onglet du Studio depuis son ouverture. Rien n'a été écrit, rechargez-le.",
  appeared: "Un fichier de ce nom a été créé par un autre programme ou un autre onglet du Studio entre-temps. Rien n'a été écrit, rechargez-le.",
  vanished: "Ce fichier a été supprimé ou déplacé par un autre programme depuis son ouverture. Rien n'a été écrit.",
  unreadable: "Ce fichier n'a pas pu être relu juste avant l'écriture. Rien n'a été écrit.",
};

const UNKNOWN_TEXT =
  "L'écriture n'a pas pu être vérifiée : le fichier peut contenir la nouvelle version, l'ancienne, une version partielle ou celle d'un autre programme. Vérifiez-le, puis rechargez-le avant de l'écrire à nouveau.";

/** The sentence shown to the user for one result, in French. */
export function explainResult(result: FileResult): string {
  switch (result.outcome) {
    case 'written':
      return 'Le fichier a été écrit et relu à l’identique.';
    case 'refused':
      return REFUSAL_TEXT[result.reason];
    case 'unknown':
      return UNKNOWN_TEXT;
  }
}

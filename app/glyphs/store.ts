// The app-level store of the icon screen (Observer pattern: the screen subscribes and re-renders on
// every change). It owns the one current Workspace; the pure operations live in workspace.ts.
//
// Synchronization story. Everything runs on the one UI thread; the writers of `state` are this class's
// methods only: the loads (loadFiles, loadPack: picks, drops, the demo, the client font, the opened
// pack, and the Grades tab's "Envoyer dans l'onglet Icônes", a sendFiles of the badge's pieces with the
// status label 'Grades'; the tab keeps no copy of them), clear/closePack/followPack (followPack is
// called by the pack session's subscription in main.tsx, from any screen), and the edits (rename, remove, replace, say). The screens call these, never write.
// - Newest load wins: every load and clear calls `begin()`, which aborts the running load. An aborted
//   load writes nothing more; the check and the write are never separated by an await.
// - A load commits on top of `state.workspace` as it is when it finishes (edits made meanwhile are kept).
//   loadPack therefore writes the new pack's empty base (`pack` = its name, client font kept) into the
//   state synchronously when its read starts, in the same step as `begin()`: a load that supersedes the
//   read commits on top of that empty base, never on top of the previous pack.
// - `packRead` tells the truth about the folder read: 'reading' from that step on, 'done' when it
//   committed, 'failed' when it threw, and 'cancelled' at the very `begin()` that supersedes it (a drop,
//   a pick, a client font, the demo). A Grades send never cancels it: sendFiles waits for the read to
//   settle, then loads on top of it, unless a newer load, clear or send started meanwhile (then the
//   send writes nothing). A send commits its pieces in one write or not at all (store.test.ts property:
//   random orders with sends). clear/closePack set it to null. Pack
//   icons are on screen only while it is 'done'; closePack removes everything added on top of a pack,
//   whether its read landed.
// - Who may start a pack read, and when. A read wipes what was added on top, so it only ever starts on
//   one of two paths. The automatic read: the icon screen calls loadPack(open source) each time it mounts
//   (and on every new pack-session state); it reads a source once, the first time this store sees it
//   (`packSource` differs), and every later call with that source is a no-op whatever `packRead` is, so
//   a trip to another screen never removes the user's icons. Every later read of the same source is an
//   explicit click on "Relire le dossier" (`again`). closePack/followPack forget the source, so a
//   folder opened again after a close is read automatically once more.
import type { PackSource } from '../../src/pack/source';
import { isAbort, readOffered, readPack, type Forced, type LoadContext, type OfferedFile } from './loader';
import {
  commitBatch,
  EMPTY_WORKSPACE,
  removeIcon,
  renameIcon,
  renameRefused,
  replaceWithRefused,
  type CommitSummary,
  type Decoded,
  type LoadedBatch,
  type Workspace,
} from './workspace';

export type Tone = 'ok' | 'warn' | 'error';

export interface StatusLine {
  readonly text: string;
  readonly tone: Tone;
}

export interface Loading {
  readonly label: string;
  readonly done: number;
  readonly total: number;
}

/** Where the read of the opened pack folder stands (see the story at the top). */
export interface PackRead {
  /** The pack folder's name; always equal to `workspace.pack`. */
  readonly name: string;
  readonly status: 'reading' | 'done' | 'cancelled' | 'failed';
}

export interface GlyphState {
  readonly workspace: Workspace;
  readonly loading: Loading | null;
  readonly status: StatusLine | null;
  /** The last read of the opened pack folder, or null when the screen holds no pack. */
  readonly packRead: PackRead | null;
}

/** What a load ended with: committed, or replaced by a newer one (nothing written). */
export type LoadOutcome = 'done' | 'superseded' | 'failed';

export interface GlyphStoreDeps {
  readonly decode: (bytes: Uint8Array) => Promise<Decoded>;
  /** Yields to the page between images. */
  readonly pause: () => Promise<void>;
}

/** The status line after a commit, in the old page's words. */
export function describeCommit(label: string, s: CommitSummary): StatusLine {
  const parts: string[] = [];
  if (s.icons) parts.push(String(s.icons) + ' icône(s)');
  if (s.chars) parts.push('chars.json');
  if (s.pack) parts.push('pack.json');
  if (s.ascii) parts.push('ascii.png (texte exact)');
  if (s.vanilla) parts.push('glyph_sizes.bin du client');
  if (s.ignored) parts.push(String(s.ignored) + ' fichier(s) ignoré(s)');
  const problems = [...s.problems, ...s.refused.map((r) => r.message), ...(s.charsRefused ? [s.charsRefused] : [])];
  const head = parts.length ? label + ' : ' + parts.join(', ') : label + ' : aucun fichier reconnu.';
  return { text: [head, ...problems].join(' · '), tone: problems.length ? 'warn' : parts.length ? 'ok' : 'warn' };
}

/**
 * Newest load wins: every load (a pack, a pick, a drop, the demo) calls `begin()`, which aborts the
 * running load's AbortController and hands out a fresh signal. The loader stops at its next checkpoint
 * once aborted, and every state write made for a load first checks its signal. All of it runs on the one
 * UI thread and the check and the write are never separated by an await, so an older load can never
 * land after a newer one. Edits made while a load runs (rename, remove) are kept: a load commits on top
 * of the workspace as it is when it finishes, not as it was when it started.
 */
export class GlyphStore {
  private state: GlyphState = { workspace: EMPTY_WORKSPACE, loading: null, status: null, packRead: null };
  private readonly listeners = new Set<(state: GlyphState) => void>();
  private current = new AbortController();
  private packSource: PackSource | null = null;
  /** Bumped by every `begin()`: tells a waiting send whether another load started while it waited. */
  private generation = 0;
  /** The running pack read's outcome, while `packRead` is 'reading' (run() never rejects). */
  private packRun: Promise<LoadOutcome> | null = null;
  /** Bumped by every send: a send that waited for the pack read only goes on if it is still the newest. */
  private sendTicket = 0;

  constructor(private readonly deps: GlyphStoreDeps) {}

  getState(): GlyphState {
    return this.state;
  }

  subscribe(listener: (state: GlyphState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: GlyphState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  private begin(): AbortSignal {
    this.current.abort(new DOMException('A newer load replaced this one', 'AbortError'));
    this.current = new AbortController();
    this.generation++;
    // The pack read this supersedes will not land: say so now, not when the read reaches its next
    // checkpoint. Every caller writes (and notifies) the state right after, in the same step.
    const read = this.state.packRead;
    if (read?.status === 'reading') this.state = { ...this.state, packRead: { ...read, status: 'cancelled' } };
    return this.current.signal;
  }

  /**
   * Runs one load. `packName` marks the read of an opened pack folder: its empty base is written at the
   * start (see the story at the top), and `packRead` follows the read.
   */
  private async run(label: string, read: (ctx: LoadContext) => Promise<LoadedBatch>, packName: string | null = null): Promise<LoadOutcome> {
    const signal = this.begin();
    // A call, so that TypeScript does not narrow `signal.aborted` across the awaits below.
    const superseded = () => signal.aborted;
    const packRead = (status: PackRead['status']): PackRead | null => (packName === null ? this.state.packRead : { name: packName, status });
    const start: GlyphState = packName === null
      ? this.state
      : { ...this.state, workspace: { ...this.emptyKeepingClientFont(), pack: packName }, packRead: packRead('reading') };
    this.set({ ...start, loading: { label, done: 0, total: 0 } });
    const ctx: LoadContext = {
      decode: this.deps.decode,
      signal,
      pause: this.deps.pause,
      progress: (done, total) => {
        if (!superseded()) this.set({ ...this.state, loading: { label, done, total } });
      },
    };
    try {
      const batch = await read(ctx);
      if (superseded()) return 'superseded';
      const { workspace, summary } = commitBatch(this.state.workspace, batch);
      this.set({ workspace, loading: null, status: describeCommit(label, summary), packRead: packRead('done') });
      return 'done';
    } catch (e) {
      if (superseded() || isAbort(e)) return 'superseded';
      this.set({ ...this.state, loading: null, status: { text: label + ' : ' + (e instanceof Error ? e.message : String(e)), tone: 'error' }, packRead: packRead('failed') });
      return 'failed';
    }
  }

  /** Files picked or dropped, added to what is there. */
  loadFiles(files: readonly OfferedFile[], forced: Forced = 'auto', label = 'Fichiers'): Promise<LoadOutcome> {
    return this.run(label, (ctx) => readOffered(files, forced, ctx));
  }

  /**
   * The opened pack. A read starts over from the pack's empty base (what was added on top goes with it).
   * Without `again`, only a source this store does not hold yet is read (see the story at the top): the
   * same source is never read again on its own, whatever its read became (running, done, cancelled,
   * failed or cleared), and the call changes nothing. `again` is the "Relire le dossier" button.
   */
  loadPack(source: PackSource, again = false): Promise<LoadOutcome> {
    if (!again && source === this.packSource) return Promise.resolve('done');
    this.packSource = source;
    const run = this.run('Dossier « ' + source.name + ' »', (ctx) => readPack(source, ctx), source.name);
    this.packRun = run;
    return run;
  }

  /**
   * Whether the workspace stands on a full read of `source`: this store read that very source and the
   * read committed ('done'), so the memory file it holds (or its absence) is the folder's. False while
   * the read runs, after it was cancelled (a drop, a pick), failed or cleared, and for any other source.
   * Export writes chars.json only when this holds (app/export/files.ts).
   */
  readLanded(source: PackSource | null): boolean {
    return source !== null && source === this.packSource && this.state.packRead?.status === 'done';
  }

  /**
   * The Grades tab's "Envoyer dans l'onglet Icônes": the badge's pieces, added like a drop, except that it
   * never cancels the read of the opened pack. While that read runs, the send waits for it to settle and
   * then loads on top of it; if any other load, clear or send starts meanwhile (a newer request), the
   * send ends 'superseded' and writes nothing, as a superseded load would: newest wins, as for loads.
   * Otherwise it is `loadFiles`. Same thread story as the loads: the checks after the await and the
   * loadFiles call (whose `begin()` runs before its first await) are not separated by any await.
   */
  async sendFiles(files: readonly OfferedFile[], label = 'Grades'): Promise<LoadOutcome> {
    const ticket = ++this.sendTicket;
    const read = this.state.packRead?.status === 'reading' ? this.packRun : null;
    if (read !== null) {
      const waitedFrom = this.generation;
      await read;
      if (this.generation !== waitedFrom || ticket !== this.sendTicket) return 'superseded';
    }
    return this.loadFiles(files, 'auto', label);
  }

  /**
   * The opened pack as the pack session reports it, followed from any screen (main.tsx subscribes): a
   * workspace built on a pack that is no longer the open one goes at once, so no screen ever shows it
   * beside another folder's name. The read itself starts when the icon screen asks for it (loadPack).
   */
  followPack(open: PackSource | null): void {
    if (open !== this.packSource) this.closePack();
  }

  /** The pack was closed: what the screen holds on top of it goes, and a running load is cancelled. */
  closePack(): void {
    if (this.packSource === null) return;
    this.packSource = null;
    this.clear();
  }

  /** Empties the screen (the client font stays: it is not part of any pack) and cancels a running load. */
  clear(): void {
    this.begin();
    this.set({ workspace: this.emptyKeepingClientFont(), loading: null, status: null, packRead: null });
  }

  private emptyKeepingClientFont(): Workspace {
    const { ascii, vanilla } = this.state.workspace;
    return { ...EMPTY_WORKSPACE, ascii, vanilla };
  }

  private edit(result: { readonly workspace: Workspace } | { readonly error: string }): string | null {
    if ('error' in result) {
      this.set({ ...this.state, status: { text: result.error, tone: 'error' } });
      return result.error;
    }
    this.set({ ...this.state, workspace: result.workspace, status: null });
    return null;
  }

  /** Renames a placed icon; returns the French reason when refused. */
  rename(key: number, id: string): string | null {
    return this.edit(renameIcon(this.state.workspace, key, id.trim()));
  }

  /** Renames a refused icon, bringing it back when the new id is accepted. */
  renameRefused(key: number, id: string): string | null {
    return this.edit(renameRefused(this.state.workspace, key, id.trim()));
  }

  /** Puts a refused duplicate in the place of the icon that holds its id. */
  replaceWith(key: number): string | null {
    return this.edit(replaceWithRefused(this.state.workspace, key));
  }

  remove(key: number): void {
    this.set({ ...this.state, workspace: removeIcon(this.state.workspace, key), status: null });
  }

  say(status: StatusLine): void {
    this.set({ ...this.state, status });
  }
}

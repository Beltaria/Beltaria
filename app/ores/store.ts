// The app-level store of the ore screen (Observer pattern: the screen subscribes and re-renders on
// every change). It owns the one ores.yml text being edited and what was read of the pack; the rules
// live in src/rules/ores, the screen-boundary checks in boundary.ts.
//
// Synchronization story. Everything runs on the one UI thread; the writers of `state` are this class's
// methods only: the loads (loadFiles, loadYml, loadPack: picks, drops, the opened folder), the
// clears (clear, closePack, followPack; followPack is called by the pack session's subscription in
// main.tsx, from any screen), the text edits (mutate, addOre, removeSelected, renameSelected,
// replaceMinimal, setText, newFile, example, reset) and the view-only writes (select, say). The screen
// calls these, never writes.
// - Newest action wins: every load, clear and text edit calls `begin()`, which aborts the running load.
//   An aborted load writes nothing more; the check and the write are never separated by an await. A
//   text edit cancels a running load because the load would replace the text and lose the edit. A
//   refused edit, `select` and `say` change no text and cancel nothing.
// - A load commits on top of the state as it is when it finishes. loadPack writes the folder's empty
//   base (no text, no pack data) synchronously when its read starts, in the same step as `begin()`:
//   whatever supersedes the read starts from that empty base, never from the previous folder.
// - `packRead` tells the truth about the folder read: 'reading' from that step on, 'done' when it
//   committed, 'failed' when it threw, 'cancelled' at the very `begin()` that supersedes it, and
//   'replaced' once other files, a new file or the example took the place of what it read (edits of
//   the folder's text keep 'done'). clear/closePack set it to null. The folder's ores.yml is on screen only once it is 'done', under
//   that folder's name; closePack removes everything, whether the read landed or not.
// - Who may start a folder read, and when. A read replaces the text, so it starts on one of two paths
//   only. The automatic read: the screen calls loadPack(open source) each time it mounts (and on every
//   new pack-session state); it reads a source once, the first time this store sees it (`packSource`
//   differs), and every later call with that source is a no-op whatever `packRead` is, so a trip to
//   another screen never reads the folder again nor loses an edit. Every later read of the same source
//   is an explicit click on "Relire le dossier" (`again`). closePack/followPack forget the source, so a
//   folder opened again after a close is read automatically once more.
import { appendOre, EditError, rawIds, rawOre, removeOre, renameOre, setOre } from '../../src/rules/ores/edit';
import { checkRename, cloneRaw, MINIMAL_ORE, NEW_FILE_TEXT, NEW_ORE_ID, newOre, uniqueId } from '../../src/rules/ores/form';
import { validate } from '../../src/rules/ores/validate';
import type { Validation } from '../../src/rules/ores/validate';
import { isMap } from '../../src/rules/ores/values';
import type { PackSource } from '../../src/pack/source';
import type { Decoded } from '../glyphs/workspace';
import { isAbort } from '../glyphs/loader';
import type { LoadContext, OfferedFile } from '../glyphs/loader';
import { editProblem, reservedIdProblem } from './boundary';
import type { Change } from './boundary';
import { EXAMPLE_TEXT } from './example';
import { EMPTY_PACK, readFolder, readOffered } from './loader';
import type { OreBatch, PackData } from './loader';
import { editFailed, EXAMPLE_NOTE, idTaken, NEW_FILE_NOTE, NO_SELECTION, oreAdded, oreRemoved, RESET_NOTE, textChosen } from './wording';
import type { Note } from './wording';

/** The ores.yml being edited. `text` null: no file yet. */
export interface OreDoc {
  readonly text: string | null;
  /** The text as loaded, for the diff and "Revenir au fichier chargé". */
  readonly original: string | null;
  readonly fileName: string;
  readonly sel: string | null;
}

export interface Loading {
  readonly label: string;
  readonly done: number;
  readonly total: number;
}

/** Where the read of the opened folder stands (see the story at the top). */
export interface PackRead {
  readonly name: string;
  /** 'replaced': read, then replaced on screen by other files, a new file or the example. */
  readonly status: 'reading' | 'done' | 'cancelled' | 'failed' | 'replaced';
}

export interface OreState {
  readonly doc: OreDoc;
  /** The verdict on `doc.text`, null when there is no text. */
  readonly res: Validation | null;
  readonly pack: PackData;
  /** Notes of the last load. */
  readonly notes: readonly Note[];
  /** Result of the last action. */
  readonly actionMsg: Note | null;
  readonly loading: Loading | null;
  readonly packRead: PackRead | null;
}

export type LoadOutcome = 'done' | 'superseded' | 'failed';

export interface OreStoreDeps {
  readonly decode: (bytes: Uint8Array) => Promise<Decoded>;
  readonly pause: () => Promise<void>;
}

export const EMPTY_DOC: OreDoc = Object.freeze({ text: null, original: null, fileName: 'ores.yml', sel: null });
const EMPTY_STATE: OreState = Object.freeze({ doc: EMPTY_DOC, res: null, pack: EMPTY_PACK, notes: [], actionMsg: null, loading: null, packRead: null });

const baseName = (path: string): string => path.split('/').pop() ?? path;
const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A loaded text: selection kept when the id is still there, else the first entry. */
function loadedDoc(text: string, name: string, sel: string | null): OreDoc {
  const ids = rawIds(text);
  return { text, original: text, fileName: baseName(name), sel: sel !== null && ids.includes(sel) ? sel : (ids[0] ?? null) };
}

/** An edit result: the new text, or the refusal shown instead (the text stays as it was). */
type Edited = { readonly doc: OreDoc; readonly msg: Note | null } | { readonly refused: Note };

export class OreStore {
  private state: OreState = EMPTY_STATE;
  private readonly listeners = new Set<(state: OreState) => void>();
  private current = new AbortController();
  private packSource: PackSource | null = null;

  constructor(private readonly deps: OreStoreDeps) {}

  getState(): OreState {
    return this.state;
  }

  subscribe(listener: (state: OreState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: OreState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  /** State with a new document; the verdict follows the text. */
  private withDoc(base: OreState, doc: OreDoc): OreState {
    const res = doc.text === base.doc.text && base.res ? base.res : doc.text === null ? null : validate(doc.text);
    const ids = doc.text !== null ? rawIds(doc.text) : [];
    const sel = doc.sel !== null && ids.includes(doc.sel) ? doc.sel : (ids[0] ?? null);
    return { ...base, doc: { ...doc, sel }, res };
  }

  private begin(): AbortSignal {
    this.current.abort(new DOMException('A newer action replaced this load', 'AbortError'));
    this.current = new AbortController();
    // The folder read this supersedes will not land: say so now. Every caller writes (and notifies)
    // the state right after, in the same step.
    const read = this.state.packRead;
    if (read?.status === 'reading') this.state = { ...this.state, packRead: { ...read, status: 'cancelled' } };
    return this.current.signal;
  }

  /** `packRead` once something else replaced the folder's text or pack data. */
  private replacedRead(): PackRead | null {
    const read = this.state.packRead;
    return read?.status === 'done' ? { ...read, status: 'replaced' } : read;
  }

  private async run(label: string, read: (ctx: LoadContext) => Promise<OreBatch>, commit: (state: OreState, batch: OreBatch) => OreState, packName: string | null = null): Promise<LoadOutcome> {
    const signal = this.begin();
    // A call, so that TypeScript does not narrow `signal.aborted` across the awaits below.
    const superseded = () => signal.aborted;
    // A load of other files that lands replaces what the folder read had put on screen.
    const packRead = (status: PackRead['status']): PackRead | null =>
      packName !== null ? { name: packName, status } : status === 'done' ? this.replacedRead() : this.state.packRead;
    const start: OreState = packName === null ? this.state : { ...EMPTY_STATE, packRead: packRead('reading') };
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
      this.set({ ...commit(this.state, batch), loading: null, packRead: packRead('done') });
      return 'done';
    } catch (e) {
      if (superseded() || isAbort(e)) return 'superseded';
      this.set({ ...this.state, loading: null, actionMsg: { kind: 'error', text: label + ' : ' + detail(e) }, packRead: packRead('failed') });
      return 'failed';
    }
  }

  /** Picked or dropped files, folders or .zip archives (the old page's loadFiles). */
  loadFiles(files: readonly OfferedFile[], label = 'Fichiers'): Promise<LoadOutcome> {
    return this.run(label, (ctx) => readOffered(files, ctx), (s, b) => this.commit(s, b));
  }

  /**
   * One ores.yml on its own: the text is replaced, the pack data kept. A pick sets the notes to
   * "<name> chargé." as the old page did; a dropped file leaves them.
   */
  loadYml(file: OfferedFile, picked: boolean): Promise<LoadOutcome> {
    let text = '';
    return this.run(file.name, async (ctx) => {
      text = new TextDecoder().decode(await file.read());
      ctx.progress(1, 1);
      return { pack: this.state.pack, yml: null, notes: [] };
    }, (s) => {
      const base = picked ? { ...s, notes: [{ kind: 'ok' as const, text: textChosen(file.name) }] } : s;
      return { ...this.withDoc(base, loadedDoc(text, file.name, s.doc.sel)), actionMsg: null };
    });
  }

  /** A whole batch: pack data and notes replaced; the text replaced only when the batch holds an ores.yml. */
  private commit(state: OreState, batch: OreBatch): OreState {
    const base: OreState = { ...state, pack: batch.pack, notes: batch.notes };
    if (!batch.yml) return base;
    return { ...this.withDoc(base, loadedDoc(batch.yml.text, batch.yml.path, state.doc.sel)), actionMsg: null };
  }

  /**
   * The opened folder. A read starts over from the empty base. Without `again`, only a source this
   * store does not hold yet is read (see the story at the top); `again` is "Relire le dossier".
   */
  loadPack(source: PackSource, again = false): Promise<LoadOutcome> {
    if (!again && source === this.packSource) return Promise.resolve('done');
    this.packSource = source;
    return this.run('Dossier « ' + source.name + ' »', (ctx) => readFolder(source, ctx), (s, b) => this.commit(s, b), source.name);
  }

  /** The open folder as the pack session reports it, followed from any screen (main.tsx subscribes). */
  followPack(open: PackSource | null): void {
    if (open !== this.packSource) this.closePack();
  }

  /** The folder was closed: everything on screen goes, and a running load is cancelled. */
  closePack(): void {
    if (this.packSource === null) return;
    this.packSource = null;
    this.clear();
  }

  /** Empties the screen and cancels a running load. */
  clear(): void {
    this.begin();
    this.set(EMPTY_STATE);
  }

  // ---------- Text edits (each cancels a running load: see the story) ----------

  /** A refused edit changes no text and cancels nothing; an accepted one cancels a running load. */
  private edit(compute: (doc: OreDoc, res: Validation | null) => Edited): void {
    const r = compute(this.state.doc, this.state.res);
    if ('refused' in r) {
      this.set({ ...this.state, actionMsg: r.refused });
      return;
    }
    this.begin();
    this.set({ ...this.withDoc(this.state, r.doc), actionMsg: r.msg, loading: null });
  }

  /** The text a line edit produced, or the refusal: an EditError, or a text that would not read back. */
  private static checked(before: string, write: () => string, change: Change): { text: string } | { refused: Note } {
    let after: string;
    try {
      after = write();
    } catch (e) {
      if (e instanceof EditError) return { refused: { kind: 'error', text: editFailed(e.message) } };
      throw e;
    }
    const problem = editProblem(before, after, change);
    return problem === null ? { text: after } : { refused: { kind: 'error', text: problem } };
  }

  /** Changes the selected entry through the form: `fn` gets a copy of its raw value and returns the new one. */
  mutate(fn: (raw: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>): void {
    this.edit((doc) => {
      if (doc.text === null || doc.sel === null) return { refused: { kind: 'error', text: NO_SELECTION } };
      const { text, sel } = doc;
      const raw = rawOre(text, sel);
      const next = fn(isMap(raw) ? (cloneRaw(raw) as Record<string, unknown>) : {});
      const r = OreStore.checked(text, () => setOre(text, sel, next), { kind: 'set', id: sel, raw: next });
      return 'refused' in r ? r : { doc: { ...doc, text: r.text }, msg: null };
    });
  }

  addOre(): void {
    this.edit((doc, res) => {
      const text = doc.text ?? '';
      const original = doc.text === null ? '' : doc.original;
      const { raw, freeHost } = newOre((res ?? validate(text)).hostsUsed);
      const id = uniqueId(rawIds(text), NEW_ORE_ID);
      const r = OreStore.checked(text, () => appendOre(text, id, raw), { kind: 'set', id, raw });
      return 'refused' in r ? r : { doc: { ...doc, text: r.text, original, sel: id }, msg: { kind: 'ok', text: oreAdded(id, freeHost) } };
    });
  }

  removeSelected(): void {
    this.edit((doc) => {
      if (doc.text === null || doc.sel === null) return { refused: { kind: 'error', text: NO_SELECTION } };
      const { text, sel } = doc;
      const r = OreStore.checked(text, () => removeOre(text, sel), { kind: 'remove', id: sel });
      return 'refused' in r ? r : { doc: { ...doc, text: r.text, sel: null }, msg: { kind: 'ok', text: oreRemoved(sel) } };
    });
  }

  /** Renames the selected entry; an unchanged or empty id does nothing, as on the old page. */
  renameSelected(wanted: string): void {
    const { text, sel } = this.state.doc;
    if (text === null) return;
    const check = checkRename(rawIds(text), sel, wanted);
    if (check.result === 'unchanged' || sel === null) return;
    this.edit((doc) => {
      if (check.result === 'exists') return { refused: { kind: 'error', text: idTaken(check.id) } };
      const reserved = reservedIdProblem(check.id);
      if (reserved) return { refused: { kind: 'error', text: 'Renommage refusé : ' + reserved + '.' } };
      const r = OreStore.checked(text, () => renameOre(text, sel, check.id), { kind: 'rename', id: sel, to: check.id });
      return 'refused' in r ? r : { doc: { ...doc, text: r.text, sel: check.id }, msg: null };
    });
  }

  /** Replaces an entry that is not a map by the minimal block. */
  replaceMinimal(): void {
    this.edit((doc) => {
      if (doc.text === null || doc.sel === null) return { refused: { kind: 'error', text: NO_SELECTION } };
      const { text, sel } = doc;
      const raw = { ...MINIMAL_ORE };
      const r = OreStore.checked(text, () => appendOre(removeOre(text, sel), sel, raw), { kind: 'set', id: sel, raw });
      return 'refused' in r ? r : { doc: { ...doc, text: r.text }, msg: null };
    });
  }

  /** Text typed in the output area (LF); CRLF files keep their line ends. */
  setText(typed: string): void {
    this.edit((doc) => {
      const crlf = doc.text !== null && /\r\n/.test(doc.text);
      return { doc: { ...doc, text: crlf ? typed.replace(/\r?\n/g, '\r\n') : typed, original: doc.text === null ? '' : doc.original }, msg: this.state.actionMsg };
    });
  }

  private replaceText(text: string, note: string): void {
    this.begin();
    const base: OreState = { ...this.state, notes: [{ kind: 'ok', text: note }], packRead: this.replacedRead() };
    this.set({ ...this.withDoc(base, loadedDoc(text, 'ores.yml', this.state.doc.sel)), actionMsg: null, loading: null });
  }

  newFile(): void {
    this.replaceText(NEW_FILE_TEXT, NEW_FILE_NOTE);
  }

  example(): void {
    this.replaceText(EXAMPLE_TEXT, EXAMPLE_NOTE);
  }

  /** Back to the text as loaded. */
  reset(): void {
    this.edit((doc) => (doc.original === null ? { doc, msg: null } : { doc: { ...doc, text: doc.original }, msg: { kind: 'ok', text: RESET_NOTE } }));
  }

  /** Selects an entry (no text change, nothing cancelled). */
  select(id: string): void {
    this.set(this.withDoc(this.state, { ...this.state.doc, sel: id }));
  }

  /** A message from the screen (copy done, copy refused by the browser). */
  say(msg: Note): void {
    this.set({ ...this.state, actionMsg: msg });
  }
}

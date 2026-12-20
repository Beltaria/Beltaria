// The app-level store of the Menus screen (Observer pattern: the screen subscribes and re-renders on
// every change). It owns the config.yml, lang.yml and items.yml texts read from the opened folder or
// from picked files, and the edits made to them; the menu rules live in src/rules/menus.
//
// Synchronization story. Everything runs on the one UI thread; the writers of `state` are this class's
// methods only: the loads (loadPack for the opened folder, loadFiles for picks and drops), the clears
// (closePack, followPack; followPack is called by the pack session's subscription in main.tsx, from any
// screen), the text edits (setRows, setSlot, the button edits, setTitle, reset) and the view-only writes
// (selectMenu, selectButton, say). The screen calls these, never writes.
// - Newest action wins: every load, clear and accepted text edit calls `begin()`, which aborts the
//   running load. An aborted load writes nothing more: after each await it checks its own signal, and
//   that check and its write are never separated by an await, so an older read never lands after a
//   newer action. A text edit cancels a running load because the load would replace the text and lose
//   the edit. A refused edit and the view-only writes cancel nothing.
// - A folder change cancels what came from the previous folder: loadPack writes the folder's empty
//   base (no file) synchronously, in the same step as `begin()`, so whatever comes next starts from
//   that base, never from the previous folder; closePack empties everything the same way.
// - `packRead` tells the truth about the folder read: 'reading' from that step on, 'done' when it
//   committed, 'failed' when it threw, 'cancelled' at the very `begin()` that supersedes it, 'replaced'
//   once picked files took the place of what it read (edits keep 'done'); closePack sets it to null.
// - A folder is read automatically once: the screen calls loadPack(open source) at each mount; a source
//   this store already holds is not read again (a trip to another screen keeps the edits). "Relire le
//   dossier" passes `again`. closePack/followPack forget the source.
import type { PackSource } from '../../src/pack/source';
import { addAction, addButton, removeAction, removeButton, setActionCommand, setButtonName, setButtonSlot, setRows, setSlot } from '../../src/rules/menus/edit';
import type { Edited, RawMap } from '../../src/rules/menus/edit';
import { TITLE_MAX } from '../../src/rules/menus/model';
import type { MenuKey } from '../../src/rules/menus/model';
import { entryCount, menuView } from '../../src/rules/menus/view';
import type { MenuContext, MenuView } from '../../src/rules/menus/view';
import { writeMenu, writeTitle } from '../../src/rules/menus/write';
import { EditError } from '../../src/rules/ores/edit';
import { hasOwn, isMap } from '../../src/rules/ores/values';
import { isAbort } from '../glyphs/loader';
import type { OfferedFile } from '../glyphs/loader';
import { decodeFile, FILE_NAMES, fileOf, FOLDER_PATHS, MENU_FILES, parsed } from './files';
import type { MenuFile } from './files';

export type NoteKind = 'ok' | 'warn' | 'error';

export interface Note {
  readonly kind: NoteKind;
  readonly text: string;
}

/** One yml text: `original` as loaded, for the diff and "Revenir aux fichiers chargés". */
export interface Doc {
  readonly text: string;
  readonly original: string;
  readonly name: string;
}

export interface PackRead {
  readonly name: string;
  readonly status: 'reading' | 'done' | 'cancelled' | 'failed' | 'replaced';
}

export interface MenuState {
  readonly docs: Readonly<Record<MenuFile, Doc | null>>;
  /** Notes of the last load. */
  readonly notes: readonly Note[];
  /** Result of the last action. */
  readonly notice: Note | null;
  readonly menu: MenuKey;
  /** Index of the added button being edited. */
  readonly button: number;
  /** Label of the running load, or null. */
  readonly loading: string | null;
  readonly packRead: PackRead | null;
  /**
   * Files the opened folder reported absent: the only case where an edit may start a new file. A file
   * never read (nothing picked) or refused at load is not absent, so an edit would replace the real one.
   */
  readonly absent: readonly MenuFile[];
}

export type LoadOutcome = 'done' | 'superseded' | 'failed';

const NO_DOCS: Readonly<Record<MenuFile, Doc | null>> = Object.freeze({ config: null, lang: null, items: null });
const EMPTY_STATE: MenuState = Object.freeze({ docs: NO_DOCS, notes: [], notice: null, menu: 'wings', button: 0, loading: null, packRead: null, absent: [] });

/** At most this many ignored names are listed in the note of a drop. */
const LISTED_IGNORED = 5;

const NOT_READ_CONFIG = 'config.yml n’est pas lu : choisis-le ou ouvre le dossier.';
const NOT_READ_LANG = 'lang.yml n’est pas lu : choisis-le ou ouvre le dossier.';

const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Whether a dropped file's path ends with the file's place in the content project. */
const atOwnPlace = (path: string, f: MenuFile): boolean => path === FOLDER_PATHS[f] || path.endsWith('/' + FOLDER_PATHS[f]);

/** What the rules need from the files: number of entries, items.yml ids, lang.yml (null: not read). */
export function contextOf(docs: MenuState['docs'], key: MenuKey): { config: Readonly<Record<string, unknown>> | null; ctx: MenuContext } {
  const config = parsed(docs.config?.text ?? null);
  const lang = parsed(docs.lang?.text ?? null);
  const itemsData = parsed(docs.items?.text ?? null);
  const items = itemsData ? new Set(Object.keys(itemsData)) : null;
  return { config, ctx: { entryCount: entryCount(config, key), items, lang } };
}

/** The menu's own map in config.yml ({} when absent), or the reason it cannot be edited. */
export function rawMenu(config: Readonly<Record<string, unknown>> | null, key: MenuKey): RawMap | string {
  if (config === null) return {};
  const menus = hasOwn(config, 'menus') ? config['menus'] : undefined;
  if (menus === undefined || menus === null) return {};
  if (!isMap(menus)) return 'menus n’est pas un bloc dans config.yml : corrige-le à la main avant de régler un menu';
  const m = hasOwn(menus, key) ? menus[key] : undefined;
  if (m === undefined || m === null) return {};
  if (!isMap(m)) return `menus.${key} n’est pas un bloc dans config.yml : corrige-le à la main avant de le régler`;
  return m;
}

export class MenuStore {
  private state: MenuState = EMPTY_STATE;
  private readonly listeners = new Set<(state: MenuState) => void>();
  private current = new AbortController();
  private packSource: PackSource | null = null;

  getState(): MenuState {
    return this.state;
  }

  subscribe(listener: (state: MenuState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: MenuState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  private begin(): AbortSignal {
    this.current.abort(new DOMException('A newer action replaced this load', 'AbortError'));
    this.current = new AbortController();
    const read = this.state.packRead;
    if (read?.status === 'reading') this.state = { ...this.state, packRead: { ...read, status: 'cancelled' } };
    return this.current.signal;
  }

  // ---------- Loads ----------

  /**
   * The opened folder. A read starts over from the empty base. Without `again`, only a source this
   * store does not hold yet is read (see the story at the top); `again` is "Relire le dossier".
   */
  async loadPack(source: PackSource, again = false): Promise<LoadOutcome> {
    if (!again && source === this.packSource) return 'done';
    this.packSource = source;
    const signal = this.begin();
    const superseded = () => signal.aborted;
    const name = source.name;
    this.set({ ...EMPTY_STATE, menu: this.state.menu, loading: 'Dossier « ' + name + ' »', packRead: { name, status: 'reading' } });
    const docs: Record<MenuFile, Doc | null> = { config: null, lang: null, items: null };
    const notes: Note[] = [];
    const absent: MenuFile[] = [];
    try {
      for (const f of MENU_FILES) {
        const file = FILE_NAMES[f];
        const path = FOLDER_PATHS[f];
        const there = await source.exists(path);
        if (superseded()) return 'superseded';
        if (!there) {
          notes.push({ kind: 'warn', text: absentNote(f) });
          absent.push(f);
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = await source.readFile(path);
        } catch (e) {
          if (superseded() || isAbort(e)) return 'superseded';
          notes.push({ kind: 'error', text: `${file} : lecture impossible, il n’est pas lu (${detail(e)}).` });
          continue;
        }
        if (superseded()) return 'superseded';
        const d = decodeFile(file, bytes);
        if (d.ok) docs[f] = { text: d.text, original: d.text, name: file };
        else notes.push({ kind: 'error', text: d.problem });
      }
    } catch (e) {
      if (superseded() || isAbort(e)) return 'superseded';
      this.set({ ...this.state, loading: null, notice: { kind: 'error', text: `Dossier « ${name} » : lecture impossible (${detail(e)}).` }, packRead: { name, status: 'failed' } });
      return 'failed';
    }
    if (superseded()) return 'superseded';
    const read = MENU_FILES.filter((f) => docs[f] !== null).map((f) => FILE_NAMES[f]);
    if (read.length > 0) notes.unshift({ kind: 'ok', text: `Lu dans le dossier : ${read.join(', ')}.` });
    this.set({ ...this.state, docs, notes, notice: null, loading: null, packRead: { name, status: 'done' }, absent });
    return 'done';
  }

  /**
   * Picked or dropped files: config.yml, lang.yml and items.yml replace their text, the rest is named
   * and ignored. A drop passes the promise of its folder walk, so it takes its turn (`begin()`) at the
   * drop itself: an action made during the walk supersedes it.
   */
  async loadFiles(offered: readonly OfferedFile[] | Promise<readonly OfferedFile[]>): Promise<LoadOutcome> {
    const signal = this.begin();
    const superseded = () => signal.aborted;
    this.set({ ...this.state, loading: 'Fichiers' });
    let files: readonly OfferedFile[];
    try {
      files = await offered;
    } catch (e) {
      if (superseded()) return 'superseded';
      this.set({ ...this.state, loading: null, notice: { kind: 'error', text: `Dépôt illisible : ${detail(e)}.` } });
      return 'failed';
    }
    if (superseded()) return 'superseded';
    if (files.length === 0) {
      this.set({ ...this.state, loading: null, notice: { kind: 'warn', text: 'Aucun fichier reçu : rien n’est chargé.' } });
      return 'failed';
    }
    const found: Partial<Record<MenuFile, Doc>> = {};
    const foundAt: Partial<Record<MenuFile, string>> = {};
    const notes: Note[] = [];
    const ignored: string[] = [];
    const doubled = new Set<MenuFile>();
    for (const file of files) {
      const f = fileOf(file.name);
      if (f === null) {
        ignored.push(file.name);
        continue;
      }
      // Several files of one name in a dropped folder (a build copy, say): the one at the project's
      // own place wins, else the first one met; a note names the one read.
      const held = foundAt[f];
      if (held !== undefined) {
        doubled.add(f);
        // `name` is the base name; the folder path of a dropped file is in `path`.
        if (atOwnPlace(held, f) || !atOwnPlace(file.path, f)) continue;
      }
      let bytes: Uint8Array;
      try {
        bytes = await file.read();
      } catch (e) {
        if (superseded() || isAbort(e)) return 'superseded';
        notes.push({ kind: 'error', text: `${FILE_NAMES[f]} : lecture impossible, il n’est pas lu (${detail(e)}).` });
        continue;
      }
      if (superseded()) return 'superseded';
      const d = decodeFile(FILE_NAMES[f], bytes);
      if (d.ok) {
        found[f] = { text: d.text, original: d.text, name: FILE_NAMES[f] };
        foundAt[f] = file.path;
      } else notes.push({ kind: 'error', text: d.problem });
    }
    if (superseded()) return 'superseded';
    const took = MENU_FILES.filter((f) => found[f] !== undefined);
    if (took.length > 0) notes.unshift({ kind: 'ok', text: `Chargé : ${took.map((f) => FILE_NAMES[f]).join(', ')}.` });
    for (const f of MENU_FILES) {
      const at = foundAt[f];
      if (doubled.has(f) && at !== undefined) notes.push({ kind: 'warn', text: `Plusieurs ${FILE_NAMES[f]} dans le dépôt : seul « ${at} » est lu.` });
    }
    if (ignored.length > 0) {
      const listed = ignored.slice(0, LISTED_IGNORED).join(', ') + (ignored.length > LISTED_IGNORED ? ` et ${String(ignored.length - LISTED_IGNORED)} autre(s)` : '');
      notes.push({ kind: 'warn', text: `Ignoré : ${listed}. Seuls config.yml, lang.yml et items.yml sont lus ici.` });
    }
    const docs = { ...this.state.docs, ...found };
    const read = this.state.packRead;
    const packRead = took.length > 0 && read?.status === 'done' ? { ...read, status: 'replaced' as const } : read;
    // A new config.yml may hold fewer buttons: the selection starts over at the first one.
    const button = found.config !== undefined ? 0 : this.state.button;
    this.set({ ...this.state, docs, notes, notice: null, loading: null, packRead, button });
    return took.length > 0 || notes.length === 0 ? 'done' : 'failed';
  }

  /** The open folder as the pack session reports it, followed from any screen (main.tsx subscribes). */
  followPack(open: PackSource | null): void {
    if (open !== this.packSource) this.closePack();
  }

  /** The folder was closed: everything that came from it goes, and a running load is cancelled. */
  closePack(): void {
    if (this.packSource === null) return;
    this.packSource = null;
    this.begin();
    this.set({ ...EMPTY_STATE, menu: this.state.menu });
  }

  // ---------- Text edits ----------

  private refuse(text: string): void {
    this.set({ ...this.state, notice: { kind: 'error', text } });
  }

  /**
   * Whether an edit may write this file: it is held, or the opened folder reported it absent. Else an edit
   * would start a file from nothing and offer it as a replacement of the real one (never read, or refused
   * at load).
   */
  private mayStart(f: 'config' | 'lang'): boolean {
    return this.state.docs[f] !== null || this.state.absent.includes(f);
  }

  /** The current menu's view, its raw map and the config text, or null after a refusal. */
  private menuNow(): { view: MenuView; raw: RawMap; text: string } | null {
    const { docs, menu } = this.state;
    const { config, ctx } = contextOf(docs, menu);
    const raw = rawMenu(config, menu);
    if (typeof raw === 'string') {
      this.refuse('Modification refusée : ' + raw + '.');
      return null;
    }
    return { view: menuView(config, menu, ctx), raw, text: docs.config?.text ?? '' };
  }

  /** Runs a menu edit; `button` picks the button to show after it from the new menu. */
  private editMenu(fn: (menu: RawMap, view: MenuView) => Edited, button?: (menu: RawMap) => number): void {
    if (!this.mayStart('config')) {
      this.refuse(NOT_READ_CONFIG);
      return;
    }
    const now = this.menuNow();
    if (!now) return;
    const r = fn(now.raw, now.view);
    if (!r.ok) {
      // Every reason of the edit rules is a full French sentence, its final stop included.
      this.refuse('Modification refusée : ' + r.reason);
      return;
    }
    let text: string;
    try {
      text = writeMenu(now.text, this.state.menu, r.menu);
    } catch (e) {
      if (e instanceof EditError) {
        this.refuse('Modification refusée : ' + e.message);
        return;
      }
      throw e;
    }
    this.begin();
    const doc = this.state.docs.config ?? { text: '', original: '', name: 'config.yml' };
    this.set({
      ...this.state,
      docs: { ...this.state.docs, config: { ...doc, text } },
      notice: null,
      loading: null,
      button: button ? button(r.menu) : this.state.button,
    });
  }

  setRows(rows: number | 'auto'): void {
    this.editMenu((m, v) => setRows(m, v, rows));
  }

  setSlot(field: string, slot: number): void {
    this.editMenu((m, v) => setSlot(m, v, field, slot));
  }

  addButton(): void {
    this.editMenu((m, v) => addButton(m, v), (m) => Math.max(0, buttonCount(m) - 1));
  }

  removeButton(): void {
    const i = this.state.button;
    this.editMenu((m) => removeButton(m, i), (m) => Math.max(0, Math.min(i, buttonCount(m) - 1)));
  }

  setButtonSlot(slot: number): void {
    const i = this.state.button;
    this.editMenu((m) => setButtonSlot(m, i, slot));
  }

  setButtonName(name: string): void {
    const i = this.state.button;
    this.editMenu((m) => setButtonName(m, i, name));
  }

  addAction(): void {
    const i = this.state.button;
    this.editMenu((m) => addAction(m, i));
  }

  setActionCommand(action: number, command: string): void {
    const i = this.state.button;
    this.editMenu((m) => setActionCommand(m, i, action, command));
  }

  removeAction(action: number): void {
    const i = this.state.button;
    this.editMenu((m) => removeAction(m, i, action));
  }

  /** The menu's title in lang.yml; an empty title removes the key, the default title then applies. */
  setTitle(title: string): void {
    const key = this.state.menu;
    if (title.length > TITLE_MAX) {
      this.refuse(`Titre refusé : ${String(title.length)} caractères, ${String(TITLE_MAX)} au plus, codes couleur compris.`);
      return;
    }
    if (!this.mayStart('lang')) {
      this.refuse(NOT_READ_LANG);
      return;
    }
    const doc = this.state.docs.lang ?? { text: '', original: '', name: 'lang.yml' };
    let text: string;
    try {
      text = writeTitle(doc.text, key, title === '' ? null : title);
    } catch (e) {
      if (e instanceof EditError) {
        this.refuse('Titre refusé : ' + e.message);
        return;
      }
      throw e;
    }
    if (text === doc.text && this.state.docs.lang !== null) return;
    this.begin();
    this.set({ ...this.state, docs: { ...this.state.docs, lang: { ...doc, text } }, notice: null, loading: null });
  }

  /** Back to the texts as loaded; a text started by an edit (empty original) goes. */
  reset(): void {
    this.begin();
    const back = (d: Doc | null): Doc | null => (d === null || d.original === '' ? null : { ...d, text: d.original });
    const docs = { config: back(this.state.docs.config), lang: back(this.state.docs.lang), items: back(this.state.docs.items) };
    this.set({ ...this.state, docs, notice: { kind: 'ok', text: 'Retour aux fichiers chargés.' }, loading: null, button: 0 });
  }

  // ---------- View-only writes ----------

  selectMenu(key: MenuKey): void {
    if (key === this.state.menu) return;
    this.set({ ...this.state, menu: key, button: 0, notice: null });
  }

  selectButton(index: number): void {
    this.set({ ...this.state, button: Math.max(0, Math.floor(index)) });
  }

  /** A message from the screen (copy done, copy refused by the browser, download started). */
  say(note: Note): void {
    this.set({ ...this.state, notice: note });
  }
}

const buttonCount = (m: RawMap): number => {
  const b = hasOwn(m, 'buttons') ? m['buttons'] : undefined;
  return Array.isArray(b) ? b.length : 0;
};

function absentNote(f: MenuFile): string {
  if (f === 'config') return 'config.yml absent du dossier : les réglages partiront d’un fichier vide.';
  if (f === 'lang') return 'lang.yml absent du dossier : les titres par défaut s’appliquent, les clés de message ne sont pas vérifiées.';
  return 'items.yml absent du dossier : les icônes content-id ne sont pas vérifiées.';
}

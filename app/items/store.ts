// The app-level store of the Items screen (Observer pattern: the screen subscribes and re-renders on
// every change). It owns the loaded files, their index, the open entry with its edits and history, and
// the view settings; the pure parts live in files.ts, selection.ts, compute.ts, edits.ts, gesture.ts.
//
// Synchronization story. Everything runs on the one UI thread; the writers of `state` are this class's
// methods only: the loads (loadPack for the opened folder, loadFiles for picks and drops), select (an
// entry of the list), clear/closePack/followPack (followPack is called by the pack session's
// subscription in main.tsx, from any screen), the edits (components, shift, turn, reset, undo/redo,
// gestures, relabel) and the view settings (context, handle, mannequin, armor, skin, voxel viewer). The
// screen calls these, never writes. The 3D view only reads a state handed to it.
// - Newest load wins. A load replaces everything (as the legacy page did); it calls `begin()`, which
//   aborts the running load, entry read, armor read and skin read, and hands out a fresh signal. Every
//   async step checks its signal right after each await and writes nothing once aborted; the check and
//   the write are never separated by an await, so an older read can never land after a newer one.
// - Folder data shows only under that folder's name, once its read finished. loadPack writes the empty
//   state with `packRead` = { name, 'reading' } synchronously, in the same step as `begin()`; files
//   appear only in the commit that sets it to 'done' ('failed' when the read threw, 'cancelled' at the
//   `begin()` that supersedes it). A pick or a drop clears `packRead`: its files are not the folder's.
// - The automatic read runs once per source: the screen calls loadPack(open source) on every mount and
//   pack-session change; only a source this store does not hold yet is read, so leaving the screen and
//   coming back never re-reads and never loses edits (the store outlives the screen). A later read of
//   the same source is the explicit "Relire le dossier" button (`again`). Opening a folder again, even
//   the same one after a drop, is no remount: the pack session writes 'indexing' before 'open', so
//   followPack(null) forgets the source first and the screen's next loadPack reads it.
// - closePack (and followPack with another source or none) forgets the source; when the state came from
//   that folder (`origin` = 'pack') everything read from it goes at once, and a running read is
//   cancelled. Picked files and the view settings are not the folder's and stay.
// - Edits are synchronous and act on the state as it is: an edit while an entry is being read is
//   dropped with the rest when the read lands (the legacy page reset the entry on every selection).
import type { JsonObject, Vec3 } from '../../src/rules/items/common';
import type { PackSource } from '../../src/pack/source';
import type { Context, Transform } from '../../src/rules/items/constants';
import { commit, newHistory, redo, undo, type History } from '../../src/rules/items/editor-state';
import type { GizmoOp } from '../../src/rules/items/gizmo';
import { armorProblem, convertSkin, type RgbaImage } from '../../src/rules/items/pixels';
import { compute, type Computed } from './compute';
import { editAxis, editComponent, editShift, editShiftAxis, editTurnText, slotOf, toggleComponent, type Edit } from './edits';
import { checkpoint, firstEntry, indexFiles, isAbort, offeredFiles, packFolderFiles, type FileMap, type Indexed, type OfferedFile } from './files';
import { axisOp, gestureEdit, gestureStart, type ActiveMode, type AxisName, type Gesture } from './gesture';
import { idProblem } from './boundary';
import { loadSelection, type Decode, type Selection } from './selection';
import { gizmoBlocked, loadMessages, type GizmoMode, type Msg, type SlotComp } from './wording';
import { loadVoxel, type VoxelSet } from './voxel';

export interface PackRead {
  readonly name: string;
  readonly status: 'reading' | 'done' | 'cancelled' | 'failed';
}

export interface ArmorView {
  /** The pack's set name, or 'couches chargées' for picked layers. */
  readonly name: string;
  readonly layer1: RgbaImage;
  readonly layer2: RgbaImage;
}

export type Pose = 'debout' | 'bras';

export interface ItemState {
  readonly origin: 'pack' | 'files' | null;
  readonly packRead: PackRead | null;
  readonly loading: string | null;
  readonly files: FileMap;
  readonly indexed: Indexed | null;
  readonly loadMsgs: readonly Msg[];
  readonly selection: Selection | null;
  readonly entry: JsonObject;
  readonly history: History;
  readonly computed: Computed | null;
  /** The last action's message (a refusal, an undo…). */
  readonly action: Msg | null;
  readonly ctx: Context;
  readonly gizmoMode: GizmoMode;
  readonly snap: boolean;
  readonly uniform: boolean;
  readonly showPlayer: boolean;
  readonly showItem: boolean;
  readonly animate: boolean;
  readonly pose: Pose;
  readonly armor: ArmorView | null;
  readonly armorMsg: Msg | null;
  /** The custom skin (64 × 64, converted), null = the default mannequin. */
  readonly skin: RgbaImage | null;
  readonly skinMsg: Msg | null;
  readonly voxel: VoxelSet | null;
  readonly voxelMsg: Msg | null;
}

export type LoadOutcome = 'done' | 'superseded' | 'failed';

const EMPTY_FILES: FileMap = new Map();

const VIEW_DEFAULTS = {
  ctx: 'thirdperson',
  gizmoMode: 'translate',
  snap: false,
  uniform: true,
  showPlayer: true,
  showItem: true,
  animate: true,
  pose: 'debout',
} as const;

function emptyState(): ItemState {
  return {
    origin: null, packRead: null, loading: null, files: EMPTY_FILES, indexed: null, loadMsgs: [],
    selection: null, entry: {}, history: newHistory({}), computed: null, action: null,
    ...VIEW_DEFAULTS,
    armor: null, armorMsg: null, skin: null, skinMsg: null, voxel: null, voxelMsg: null,
  };
}

/** What the store needs from the page: an image decoder that throws a French message on failure. */
export interface ItemStoreDeps {
  readonly decode: Decode;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class ItemStore {
  private state: ItemState = emptyState();
  private readonly listeners = new Set<(state: ItemState) => void>();
  private current = new AbortController();
  private entryCtl = new AbortController();
  private armorCtl = new AbortController();
  private skinCtl = new AbortController();
  private voxelCtl = new AbortController();
  private packSource: PackSource | null = null;
  private gesture: Gesture | null = null;

  constructor(private readonly deps: ItemStoreDeps) {}

  getState(): ItemState {
    return this.state;
  }

  subscribe(listener: (state: ItemState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: ItemState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  private static renew(c: AbortController): AbortController {
    c.abort(new DOMException('A newer load replaced this one', 'AbortError'));
    return new AbortController();
  }

  /** Aborts every running read of the loaded files and hands out a fresh signal (see the story). */
  private begin(): AbortSignal {
    this.current = ItemStore.renew(this.current);
    this.entryCtl = ItemStore.renew(this.entryCtl);
    this.armorCtl = ItemStore.renew(this.armorCtl);
    this.gesture = null;
    const read = this.state.packRead;
    if (read?.status === 'reading') this.state = { ...this.state, packRead: { ...read, status: 'cancelled' } };
    return this.current.signal;
  }

  /** The state without anything read from files; the view settings, skin and voxel viewer stay. */
  private bare(): ItemState {
    const s = this.state;
    return { ...emptyState(), ctx: s.ctx, gizmoMode: s.gizmoMode, snap: s.snap, uniform: s.uniform, showPlayer: s.showPlayer, showItem: s.showItem, animate: s.animate, pose: s.pose, skin: s.skin, skinMsg: s.skinMsg, voxel: s.voxel, voxelMsg: s.voxelMsg };
  }

  private async run(label: string, read: (signal: AbortSignal) => Promise<FileMap>, packName: string | null): Promise<LoadOutcome> {
    const signal = this.begin();
    const superseded = () => signal.aborted;
    const origin = packName === null ? 'files' : 'pack';
    const packRead = (status: PackRead['status']): PackRead | null => (packName === null ? null : { name: packName, status });
    this.set({ ...this.bare(), origin, packRead: packRead('reading'), loading: label });
    try {
      const files = await read(signal);
      checkpoint(signal);
      const indexed = await indexFiles(files, signal);
      const first = firstEntry(indexed.entries);
      const selection = first ? await loadSelection(files, indexed, first, this.deps.decode, signal) : null;
      if (superseded()) return 'superseded';
      const looseId = indexed.entries.find((e) => e.loose)?.id ?? null;
      this.set({ ...this.withSelection({ ...this.state, files, indexed, loadMsgs: loadMessages(indexed, looseId) }, selection), loading: null, packRead: packRead('done') });
      return 'done';
    } catch (e) {
      if (superseded() || isAbort(e)) return 'superseded';
      this.set({ ...this.state, loading: null, packRead: packRead('failed'), loadMsgs: [{ tone: 'err', text: `${label} : ${errText(e)}` }] });
      return 'failed';
    }
  }

  private withSelection(s: ItemState, selection: Selection | null): ItemState {
    const entry = selection ? selection.original : {};
    return { ...s, selection, entry, history: newHistory(entry), computed: selection && s.indexed ? compute(s.indexed, selection, entry) : null, action: null };
  }

  /** Picked or dropped files (a .zip unfolded): they replace what the screen holds. */
  loadFiles(files: readonly OfferedFile[], label = 'Fichiers'): Promise<LoadOutcome> {
    // packSource stays: the folder was read once already, a remount must not read it over the drop.
    return this.run(label, (signal) => offeredFiles(files, signal), null);
  }

  /** The opened folder's pack-src/: read once per source, again only with `again` (see the story). */
  loadPack(source: PackSource, again = false): Promise<LoadOutcome> {
    if (!again && source === this.packSource) return Promise.resolve('done');
    this.packSource = source;
    return this.run(`Dossier « ${source.name} »`, (signal) => packFolderFiles(source, signal), source.name);
  }

  /** The opened pack as the pack session reports it: what came from another folder goes at once. */
  followPack(open: PackSource | null): void {
    if (open !== this.packSource) this.closePack();
  }

  /** The folder was closed: what was read from it goes, a running read is cancelled. */
  closePack(): void {
    if (this.packSource === null) return;
    this.packSource = null;
    if (this.state.origin === 'pack') this.clear();
  }

  /** Empties what was read from files and cancels every running read. */
  clear(): void {
    this.begin();
    this.set(this.bare());
  }

  /** Opens another entry of the list; its edits start from pack.json again. */
  async select(key: string): Promise<LoadOutcome> {
    const s0 = this.state;
    const e = s0.indexed?.entries.find((x) => x.key === key);
    if (!s0.indexed || !e) throw new Error(`entrée inconnue : ${key}`);
    this.entryCtl = ItemStore.renew(this.entryCtl);
    this.gesture = null;
    const signal = this.entryCtl.signal;
    const { files, indexed } = s0;
    try {
      const selection = await loadSelection(files, indexed, e, this.deps.decode, signal);
      if (signal.aborted || this.state.indexed !== indexed) return 'superseded';
      this.set(this.withSelection(this.state, selection));
      return 'done';
    } catch (err) {
      if (signal.aborted || isAbort(err) || this.state.indexed !== indexed) return 'superseded';
      this.set({ ...this.state, action: { tone: 'err', text: `${key} : ${errText(err)}` } });
      return 'failed';
    }
  }

  /** Loose files: the category and id they belong to (an id that cannot be used is refused). */
  relabel(category: string, id: string): Promise<LoadOutcome> {
    const s = this.state;
    const loose = s.indexed?.entries.find((e) => e.loose);
    if (!s.indexed || !loose) return Promise.resolve('failed');
    const trimmed = id.trim();
    const problem = idProblem(trimmed);
    if (problem !== null) {
      this.set({ ...s, action: { tone: 'err', text: problem } });
      return Promise.resolve('failed');
    }
    const sec = s.indexed.pack?.[category];
    const declared = sec !== null && typeof sec === 'object' && !Array.isArray(sec) && Object.prototype.hasOwnProperty.call(sec, trimmed);
    const relabelled = { ...loose, category, id: trimmed, declared };
    const indexed: Indexed = { ...s.indexed, entries: s.indexed.entries.map((e) => (e === loose ? relabelled : e)) };
    this.set({ ...s, indexed });
    return this.select(loose.key);
  }

  // ---- edits ---------------------------------------------------------------------------------

  private applyEdit(r: Edit, live: boolean): Edit {
    const s = this.state;
    if (!s.selection || !s.indexed) return { ok: false, error: 'aucune entrée chargée' };
    if (!r.ok) {
      this.set({ ...s, action: { tone: 'err', text: r.error } });
      return r;
    }
    const computed = compute(s.indexed, s.selection, r.entry);
    this.set({ ...s, entry: r.entry, computed, action: null, history: live ? s.history : commit(s.history, r.entry) });
    return r;
  }

  /** The final transform of a context as drawn now (the starting value of a ticked component). */
  finalTransform(ctx: Context): Transform {
    const d = this.state.computed?.build.merged?.display[ctx];
    return d ?? { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
  }

  setComponent(ctx: Context, comp: SlotComp, value: unknown, live = false): Edit {
    return this.applyEdit(editComponent(this.state.entry, ctx, comp, value), live);
  }

  toggleComponent(ctx: Context, comp: SlotComp, on: boolean): Edit {
    return this.applyEdit(toggleComponent(this.state.entry, ctx, comp, on, this.finalTransform(ctx)), false);
  }

  setAxis(ctx: Context, comp: 'rotation' | 'translation' | 'scale' | 'turn', axis: number, value: number, live = false): Edit {
    return this.applyEdit(editAxis(this.state.entry, ctx, comp, axis, value, this.state.uniform), live);
  }

  setTurnText(ctx: Context, text: string): Edit {
    return this.applyEdit(editTurnText(this.state.entry, ctx, text), false);
  }

  toggleShift(on: boolean): Edit {
    return this.applyEdit(editShift(this.state.entry, on ? [0, 0, 0] : null), false);
  }

  setShiftAxis(axis: number, value: number, live = false): Edit {
    return this.applyEdit(editShiftAxis(this.state.entry, axis, value), live);
  }

  /** The end of a continuous gesture (slider released, handle let go): one history step. */
  commitLive(): void {
    const s = this.state;
    const history = commit(s.history, s.entry);
    if (history !== s.history) this.set({ ...s, history });
  }

  /** A refused value typed by the user, in French. */
  say(msg: Msg | null): void {
    this.set({ ...this.state, action: msg });
  }

  reset(): void {
    const s = this.state;
    if (!s.selection || !s.indexed) return;
    const entry = s.selection.original;
    this.set({ ...s, entry, computed: compute(s.indexed, s.selection, entry), history: commit(s.history, entry), action: { tone: 'ok', text: 'Entrée remise comme dans le pack.json chargé.' } });
  }

  private travel(back: boolean): boolean {
    const s = this.state;
    if (!s.selection || !s.indexed) return false;
    this.gesture = null;
    const t = back ? undo(s.history, s.entry) : redo(s.history, s.entry);
    if (!t.moved) {
      this.set({ ...s, history: t.history });
      return false;
    }
    const entry = t.entry as JsonObject;
    this.set({ ...s, entry, history: t.history, computed: compute(s.indexed, s.selection, entry), action: { tone: 'ok', text: back ? 'Modification annulée.' : 'Modification rétablie.' } });
    return true;
  }

  undo(): boolean {
    return this.travel(true);
  }

  redo(): boolean {
    return this.travel(false);
  }

  // ---- handle --------------------------------------------------------------------------------

  /** Why the handle is unavailable in a mode ('' = available). */
  blocked(mode: GizmoMode = this.state.gizmoMode): string {
    const s = this.state;
    if (!s.selection) return '';
    return gizmoBlocked(mode, { computed: s.computed, ctx: s.ctx, showItem: s.showItem, slot: slotOf(s.entry, s.ctx) });
  }

  /** Starts a gesture in the current mode; null (with the reason said) when the handle is unavailable. */
  beginGesture(): Gesture | null {
    const s = this.state;
    const mode = s.gizmoMode;
    if (mode === 'off' || !s.computed || !s.selection || !s.computed.build.merged) return null;
    const why = this.blocked(mode);
    if (why) {
      this.say({ tone: 'err', text: why });
      return null;
    }
    this.gesture = gestureStart(mode, s.ctx, s.computed, s.entry, s.selection.category);
    return this.gesture;
  }

  /** One step of the running gesture, measured from its start (live: no history step). */
  moveGesture(op: GizmoOp, snap: boolean): Edit | null {
    const g = this.gesture;
    if (!g) return null;
    const e = gestureEdit(g, op, snap);
    return e.kind === 'shift' ? this.setShiftAxisAll(e.value) : this.setComponent(g.ctx, e.comp, e.value, true);
  }

  /** A drag of the running gesture: `amount` along one handle axis, measured from the gesture's start. */
  moveAlong(axis: AxisName, amount: number, uniform: boolean, snap: boolean): Edit | null {
    const g = this.gesture;
    if (!g) return null;
    const op = axisOp(g, axis, amount, uniform);
    return op ? this.moveGesture(op, snap) : null;
  }

  private setShiftAxisAll(value: number[]): Edit {
    return this.applyEdit(editShift(this.state.entry, value), true);
  }

  endGesture(): void {
    if (!this.gesture) return;
    this.gesture = null;
    this.commitLive();
  }

  gestureRunning(): boolean {
    return this.gesture !== null;
  }

  /** A whole gesture at once (keyboard step): start, one manipulation, one history step. */
  gestureOnce(build: (g: Gesture) => GizmoOp | null, snap: boolean): Edit | null {
    const g = this.beginGesture();
    if (!g) return null;
    const op = build(g);
    const r = op ? this.moveGesture(op, snap) : null;
    this.endGesture();
    return r;
  }

  // ---- view settings -------------------------------------------------------------------------

  private view(patch: Partial<Pick<ItemState, 'ctx' | 'gizmoMode' | 'snap' | 'uniform' | 'showPlayer' | 'showItem' | 'animate' | 'pose'>>): void {
    this.gesture = null;
    this.set({ ...this.state, ...patch });
  }

  setCtx(ctx: Context): void {
    this.view({ ctx });
  }

  setGizmoMode(gizmoMode: GizmoMode): void {
    this.view({ gizmoMode });
  }

  setSnap(snap: boolean): void {
    this.view({ snap });
  }

  setUniform(uniform: boolean): void {
    this.view({ uniform });
  }

  setShowPlayer(showPlayer: boolean): void {
    this.view({ showPlayer });
  }

  setShowItem(showItem: boolean): void {
    this.view({ showItem });
  }

  setAnimate(animate: boolean): void {
    this.view({ animate });
  }

  setPose(pose: Pose): void {
    this.view({ pose });
  }

  // ---- armor, skin, voxel --------------------------------------------------------------------

  private armorMessage(name: string, l1: RgbaImage, l2: RgbaImage): Msg | null {
    const p = [armorProblem(l1.width, l1.height, 'layer_1'), armorProblem(l2.width, l2.height, 'layer_2')].filter((x) => x !== null);
    return p.length ? { tone: 'warn', text: `${name} : ${p.map((x) => x.text).join(' ; ')}` } : null;
  }

  /** An armor set of the loaded files ('' = none). */
  async setArmor(name: string): Promise<LoadOutcome> {
    this.armorCtl = ItemStore.renew(this.armorCtl);
    const signal = this.armorCtl.signal;
    if (name === '') {
      this.set({ ...this.state, armor: null, armorMsg: null });
      return 'done';
    }
    const { files, indexed } = this.state;
    const set = indexed?.armorSets.find((a) => a.name === name);
    if (!set) throw new Error(`armure inconnue : ${name}`);
    if (set.problem || !set.l1 || !set.l2) {
      this.set({ ...this.state, armor: null, armorMsg: { tone: 'err', text: `${name} : ${set.problem} ; BeltariaContent refuserait ce set.` } });
      return 'failed';
    }
    try {
      const read = async (path: string): Promise<RgbaImage> => {
        const f = files.get(path);
        if (!f) throw new Error(`${path} absente`);
        return this.deps.decode(await f.read());
      };
      const layer1 = await read(set.l1);
      checkpoint(signal);
      const layer2 = set.l2 === set.l1 ? layer1 : await read(set.l2);
      checkpoint(signal);
      this.set({ ...this.state, armor: { name, layer1, layer2 }, armorMsg: this.armorMessage(name, layer1, layer2) });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.set({ ...this.state, armor: null, armorMsg: { tone: 'err', text: `${name} : ${errText(e)}` } });
      return 'failed';
    }
  }

  /** Armor layers picked by hand: a name with layer_2 is layer 2, the other is layer 1; one file is both. */
  async loadArmorFiles(picked: readonly OfferedFile[]): Promise<LoadOutcome> {
    this.armorCtl = ItemStore.renew(this.armorCtl);
    const signal = this.armorCtl.signal;
    const name = 'couches chargées';
    try {
      const f2 = picked.find((f) => /layer_2/i.test(f.name));
      const f1 = picked.find((f) => /layer_1/i.test(f.name)) ?? picked.find((f) => f !== f2);
      const first = f1 ?? f2;
      if (!first) return 'failed';
      const layer1 = await this.deps.decode(await first.read());
      checkpoint(signal);
      const layer2 = f2 && f2 !== first ? await this.deps.decode(await f2.read()) : layer1;
      checkpoint(signal);
      this.set({ ...this.state, armor: { name, layer1, layer2 }, armorMsg: this.armorMessage(name, layer1, layer2) });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.set({ ...this.state, armorMsg: { tone: 'err', text: `Couches d’armure : ${errText(e)}` } });
      return 'failed';
    }
  }

  /** A skin file (64 × 64, or 64 × 32 converted); null = back to the default mannequin. */
  async loadSkin(file: OfferedFile | null): Promise<LoadOutcome> {
    this.skinCtl = ItemStore.renew(this.skinCtl);
    const signal = this.skinCtl.signal;
    if (!file) {
      this.set({ ...this.state, skin: null, skinMsg: null });
      return 'done';
    }
    try {
      const img = await this.deps.decode(await file.read());
      checkpoint(signal);
      this.set({ ...this.state, skin: convertSkin(img), skinMsg: null });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.set({ ...this.state, skinMsg: { tone: 'err', text: `Peau ${file.name} : ${errText(e)}` } });
      return 'failed';
    }
  }

  /** The voxel viewer's images (one spritesheet, or a sequence of frames). */
  async loadVoxel(picked: readonly OfferedFile[]): Promise<LoadOutcome> {
    this.voxelCtl = ItemStore.renew(this.voxelCtl);
    const signal = this.voxelCtl.signal;
    try {
      const voxel = await loadVoxel(picked, this.deps.decode, signal);
      if (signal.aborted) return 'superseded';
      this.set({ ...this.state, voxel, voxelMsg: null });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.set({ ...this.state, voxelMsg: { tone: 'err', text: errText(e) } });
      return 'failed';
    }
  }
}

export type { ActiveMode, Gesture, Vec3 };

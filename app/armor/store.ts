// The app-level store of the armour screen (Observer pattern: the screen subscribes and re-renders on
// every change). It holds one armour set (its layer files and icons), the set list of the opened pack,
// and the recolour tool's state (fusion.ts holds its pure transitions).
//
// Synchronization story. Everything runs on the one UI thread; image decoding runs off it
// (createImageBitmap, injected as `decode`) and comes back through awaits. The writers of `state` are this
// class's methods only:
// - the set loads: loadPack (automatic read of the opened folder, or "Relire le dossier"), loadPackSet (a
//   set picked in the pack's list), loadSetFiles (picked or dropped files, folders, zips), loadLayer (one
//   layer slot);
// - the recolour loads: loadFusionArmor, loadFusionIngot, and useSetLayer (synchronous: pixels already
//   decoded);
// - followPack/closePack, called by the pack session's subscription in main.tsx from any screen, and clear;
// - the edits (setTypedId, the recolour options and sliders, reset, the name menu).
// The screens call these, never write.
// - Lanes, newest wins in each: 'set' (the set loads that replace the whole set), one lane per layer slot,
//   'armor' and 'ingot'. Every load calls `begin(lane)`, which aborts the running load of that lane; a
//   'set' load also aborts the slot lanes and a slot load aborts the 'set' lane (both write the set's
//   files: the newer one wins). An aborted load writes nothing more; its check and its write are never
//   separated by an await.
// - The pack read writes the pack's empty base (no set, empty list, `packRead` 'reading', pack-derived
//   recolour images gone) synchronously in the step that starts it. `packRead` is 'reading' then 'done',
//   'failed', or 'cancelled' at the very `begin()` of a set-writing load that supersedes it. Data from a
//   folder (set.fromPack, fusion images fromPack, packSets) is only written by a read of that folder that
//   finished, under that folder's name, so it is on screen only while `packRead` is 'done' for it.
// - Who reads a folder, and when: the screen calls loadPack(open source) each time it mounts; a source is
//   read once, the first time this store sees it, and every later call with it is a no-op, so leaving the
//   screen and coming back never reads it again nor loses an edit. A new read of the same source is an
//   explicit click ("Relire le dossier", `again`). closePack/followPack forget the source and remove what
//   came from it (a set read from it, pack-derived recolour images); what the user dropped stays.
import type { PackSource } from '../../src/pack/source';
import { uploadRejectionText, validLayerSize } from '../../src/rules/armor/armor-set';
import { ADJUSTMENT_RANGES, type Adjustments } from '../../src/rules/fusion/adjust';
import { isDownloadChoice } from '../../src/rules/fusion/names';
import type { Pixels } from '../../src/rules/fusion/palette';
import type { TransferMode } from '../../src/rules/fusion/transfer';
import { isAbort, type OfferedFile } from '../glyphs/loader';
import { setIdOf } from './boundary';
import * as F from './fusion';
import { listPackSets, readOfferedSet, readPackSet, type Decode, type LoadedSet, type SetFile } from './loader';
import { imageUnreadable, READ_FAILED, setLoadFailed } from './wording';

export type Slot = '1' | '2' | 'both';
export const SLOT_FILE: Readonly<Record<Slot, string>> = Object.freeze({ '1': 'layer_1.png', '2': 'layer_2.png', both: 'layer.png' });

export interface ArmorSetState {
  /** The set id as typed (the rules read it trimmed). */
  readonly typedId: string;
  readonly files: ReadonlyMap<string, SetFile>;
  readonly itemIcons: ReadonlyMap<string, Uint8Array>;
  readonly otherSets: readonly string[];
  /** A refused upload, per slot (the slot's previous file stays). */
  readonly slotErrors: Readonly<Partial<Record<Slot, string>>>;
  /** A set load that failed (a bad zip), shown in the summary. */
  readonly notice: string | null;
  /** Read from the opened pack folder (goes when it closes). */
  readonly fromPack: boolean;
}

export const EMPTY_SET: ArmorSetState = Object.freeze({
  typedId: '', files: new Map(), itemIcons: new Map(), otherSets: [], slotErrors: {}, notice: null, fromPack: false,
});

export interface PackRead {
  readonly name: string;
  readonly status: 'reading' | 'done' | 'cancelled' | 'failed';
  readonly error?: string;
}

export interface ArmorState {
  readonly set: ArmorSetState;
  /** The set folders of the opened pack, once its read finished. */
  readonly packSets: readonly string[];
  readonly packRead: PackRead | null;
  /** The labels of the loads running, by lane. */
  readonly loading: Readonly<Partial<Record<Lane, string>>>;
  readonly fusion: F.FusionState;
}

export type Lane = 'set' | 'slot1' | 'slot2' | 'slotboth' | 'armor' | 'ingot';
export type LoadOutcome = 'done' | 'superseded' | 'failed';

const SLOT_LANES: readonly Lane[] = ['slot1', 'slot2', 'slotboth'];
const laneOf = (slot: Slot): Lane => (slot === '1' ? 'slot1' : slot === '2' ? 'slot2' : 'slotboth');
const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A copy of `record` without `keys`. */
function without<K extends string, V>(record: Readonly<Partial<Record<K, V>>>, keys: readonly K[]): Partial<Record<K, V>> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => !keys.includes(k as K))) as Partial<Record<K, V>>;
}

export const EMPTY_STATE: ArmorState = Object.freeze({ set: EMPTY_SET, packSets: [], packRead: null, loading: {}, fusion: F.EMPTY_FUSION });

export interface ArmorStoreDeps {
  readonly decode: Decode;
}

export class ArmorStore {
  private state: ArmorState = EMPTY_STATE;
  private readonly listeners = new Set<(state: ArmorState) => void>();
  private readonly lanes = new Map<Lane, AbortController>();
  private packSource: PackSource | null = null;
  /** Whether the load running in the 'set' lane reads the opened folder (closePack aborts only that). */
  private setLaneReadsPack = false;

  constructor(private readonly deps: ArmorStoreDeps) {}

  getState(): ArmorState {
    return this.state;
  }

  subscribe(listener: (state: ArmorState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: ArmorState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  private abort(lane: Lane): void {
    this.lanes.get(lane)?.abort(new DOMException('A newer load replaced this one', 'AbortError'));
    this.lanes.delete(lane);
  }

  /**
   * Aborts what `lane` supersedes and hands out a fresh signal. A set-writing load also cancels the pack
   * read (said at once, not at the read's next checkpoint) and clears the loading labels it aborted. The
   * caller writes the state right after, in the same step.
   */
  private begin(lane: Lane, readsPack = false): AbortSignal {
    const writesSet = lane === 'set' || SLOT_LANES.includes(lane);
    const aborted: Lane[] = lane === 'set' ? ['set', ...SLOT_LANES] : writesSet ? [lane, 'set'] : [lane];
    for (const l of aborted) this.abort(l);
    const controller = new AbortController();
    this.lanes.set(lane, controller);
    if (lane === 'set') this.setLaneReadsPack = readsPack;
    const loading = without(this.state.loading, aborted);
    const read = this.state.packRead;
    const packRead = writesSet && read?.status === 'reading' ? { ...read, status: 'cancelled' as const } : read;
    this.state = { ...this.state, loading, packRead };
    return controller.signal;
  }

  /** Commits a load that was not superseded (its caller checked its signal in the same step). */
  private finish(lane: Lane, next: Omit<ArmorState, 'loading'>): void {
    this.lanes.delete(lane);
    this.set({ ...next, loading: without(this.state.loading, [lane]) });
  }

  private loadingWith(lane: Lane, label: string): ArmorState['loading'] {
    return { ...this.state.loading, [lane]: label };
  }

  /** A loaded set replaces the current one; a set found without an id keeps the id typed so far. */
  private setFrom(loaded: LoadedSet, fromPack: boolean): ArmorSetState {
    return { ...EMPTY_SET, typedId: loaded.setId || this.state.set.typedId, files: loaded.files, itemIcons: loaded.itemIcons, otherSets: loaded.otherSets, fromPack };
  }

  /**
   * The opened pack. Without `again`, only a source this store does not hold yet is read (see the story at
   * the top); `again` is "Relire le dossier". The read lists pack-src/armor/<set>/ and loads the first set.
   */
  async loadPack(source: PackSource, again = false): Promise<LoadOutcome> {
    if (!again && source === this.packSource) return 'done';
    this.packSource = source;
    const signal = this.begin('set', true);
    const superseded = () => signal.aborted;
    const name = source.name;
    this.set({
      ...this.state,
      set: this.state.set.fromPack ? EMPTY_SET : this.state.set,
      packSets: [],
      packRead: { name, status: 'reading' },
      fusion: F.withoutPack(this.state.fusion),
      loading: this.loadingWith('set', name),
    });
    try {
      const sets = await listPackSets(source, signal);
      const first = sets[0];
      const loaded = first === undefined ? null : await readPackSet(source, first, this.deps.decode, signal);
      if (superseded()) return 'superseded';
      // A pack without sets leaves a set the user dropped in place.
      this.finish('set', {
        ...this.state,
        set: loaded ? this.setFrom(loaded, true) : this.state.set,
        packSets: sets,
        packRead: { name, status: 'done' },
      });
      return 'done';
    } catch (e) {
      if (superseded() || isAbort(e)) return 'superseded';
      this.finish('set', { ...this.state, packRead: { name, status: 'failed', error: READ_FAILED(name, detail(e)) } });
      return 'failed';
    }
  }

  /** A set picked in the opened pack's list (the pack's read must have finished). */
  async loadPackSet(setId: string): Promise<LoadOutcome> {
    const source = this.packSource;
    const read = this.state.packRead;
    if (source === null || read?.status !== 'done' || read.name !== source.name || !this.state.packSets.includes(setId)) return 'failed';
    const signal = this.begin('set', true);
    this.set({ ...this.state, loading: this.loadingWith('set', setId) });
    try {
      const loaded = await readPackSet(source, setId, this.deps.decode, signal);
      if (signal.aborted) return 'superseded';
      // The folder may have been closed meanwhile: closePack aborts this lane, so reaching here means it is still open.
      this.finish('set', { ...this.state, set: this.setFrom(loaded, true) });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.finish('set', { ...this.state, set: { ...this.state.set, notice: setLoadFailed(detail(e)) } });
      return 'failed';
    }
  }

  /** Picked or dropped files, a folder or zips: they replace the set. */
  async loadSetFiles(files: readonly OfferedFile[]): Promise<LoadOutcome> {
    const signal = this.begin('set');
    this.set({ ...this.state, loading: this.loadingWith('set', files[0]?.name ?? '') });
    try {
      const loaded = await readOfferedSet(files, setIdOf(this.state.set.typedId), this.deps.decode, signal);
      if (signal.aborted) return 'superseded';
      this.finish('set', { ...this.state, set: this.setFrom(loaded, false) });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.finish('set', { ...this.state, set: { ...this.state.set, notice: setLoadFailed(detail(e)) } });
      return 'failed';
    }
  }

  /** One layer for a slot: an unreadable image or a bad size is refused, the slot's previous file stays. */
  async loadLayer(slot: Slot, file: OfferedFile): Promise<LoadOutcome> {
    const lane = laneOf(slot);
    const signal = this.begin(lane);
    // A call, so that TypeScript does not narrow `signal.aborted` across the awaits below.
    const superseded = () => signal.aborted;
    this.set({ ...this.state, loading: this.loadingWith(lane, file.name) });
    const refuse = (text: string): LoadOutcome => {
      this.finish(lane, { ...this.state, set: { ...this.state.set, slotErrors: { ...this.state.set.slotErrors, [slot]: text } } });
      return 'failed';
    };
    let bytes: Uint8Array;
    let image: Pixels;
    try {
      bytes = await file.read();
      if (superseded()) return 'superseded';
      image = await this.deps.decode(bytes);
    } catch (e) {
      if (superseded() || isAbort(e)) return 'superseded';
      return refuse(uploadRejectionText(file.name, null));
    }
    if (superseded()) return 'superseded';
    if (!validLayerSize(image.width, image.height)) return refuse(uploadRejectionText(file.name, { width: image.width, height: image.height }));
    const files = new Map(this.state.set.files);
    files.set(SLOT_FILE[slot], { bytes, image, label: file.name });
    const slotErrors = without(this.state.set.slotErrors, [slot]);
    this.finish(lane, { ...this.state, set: { ...this.state.set, files, slotErrors, notice: null } });
    return 'done';
  }

  private async loadFusion(lane: 'armor' | 'ingot', file: OfferedFile, apply: (s: F.FusionState, img: F.FusionImage) => F.FusionState): Promise<LoadOutcome> {
    const signal = this.begin(lane);
    this.set({ ...this.state, loading: this.loadingWith(lane, file.name), fusion: { ...this.state.fusion, badge: 'busy' } });
    try {
      const image = await this.deps.decode(await file.read());
      if (signal.aborted) return 'superseded';
      const next = apply(this.state.fusion, { name: file.name, image, fromPack: false });
      // The "busy" badge set at the start of the read ends here: ready with a result, waiting without one.
      this.finish(lane, { ...this.state, fusion: { ...next, badge: next.result ? 'ready' : 'idle' } });
      return 'done';
    } catch (e) {
      if (signal.aborted || isAbort(e)) return 'superseded';
      this.finish(lane, { ...this.state, fusion: { ...this.state.fusion, badge: 'invalid', notice: imageUnreadable(file.name) } });
      return 'failed';
    }
  }

  loadFusionArmor(file: OfferedFile): Promise<LoadOutcome> {
    return this.loadFusion('armor', file, F.withArmor);
  }

  loadFusionIngot(file: OfferedFile): Promise<LoadOutcome> {
    return this.loadFusion('ingot', file, F.withIngot);
  }

  /** Recolours one layer of the set (already decoded): cancels a running armour load. */
  useSetLayer(name: string): boolean {
    const file = this.state.set.files.get(name);
    if (!file?.image) return false;
    this.abort('armor');
    const next = F.withArmor(this.state.fusion, { name, image: file.image, fromPack: this.state.set.fromPack });
    // The cancelled armour load never ends the "busy" badge it set: end it here, as that load would have,
    // unless an ingot read is still running (its own end sets the badge).
    const badge = this.lanes.has('ingot') ? 'busy' : next.result ? 'ready' : 'idle';
    this.set({ ...this.state, loading: without(this.state.loading, ['armor']), fusion: { ...next, badge } });
    return true;
  }

  /**
   * The opened pack as the pack session reports it, followed from any screen (main.tsx subscribes): what
   * came from a folder that is no longer the open one goes at once. The read starts when the screen asks.
   */
  followPack(open: PackSource | null): void {
    if (open !== this.packSource) this.closePack();
  }

  /** The folder was closed: what came from it goes, a running pack read is cancelled. */
  closePack(): void {
    if (this.packSource === null) return;
    this.packSource = null;
    const fromPackSet = this.state.set.fromPack;
    // A running read of the folder is aborted (it would land without its folder); a drop or an upload
    // the user started goes on and lands on what stays.
    const readsPack = this.setLaneReadsPack && this.lanes.has('set');
    if (readsPack) this.abort('set');
    const loading = readsPack ? without(this.state.loading, ['set']) : this.state.loading;
    this.set({
      ...this.state,
      set: fromPackSet ? EMPTY_SET : this.state.set,
      packSets: [],
      packRead: null,
      loading,
      fusion: F.withoutPack(this.state.fusion),
    });
  }

  /** Typing the id re-runs the checks: the summary shows them again in place of the last notice. */
  setTypedId(typed: string): void {
    this.set({ ...this.state, set: { ...this.state.set, typedId: typed, notice: null } });
  }

  /** The set export failed (the rules refused it): the summary says why. */
  sayExportError(text: string): void {
    this.set({ ...this.state, set: { ...this.state.set, notice: text } });
  }

  private fusion(next: F.FusionState): void {
    if (next !== this.state.fusion) this.set({ ...this.state, fusion: next });
  }

  setMode(mode: TransferMode): void { this.fusion(F.withMode(this.state.fusion, mode)); }
  setNormalize(on: boolean): void { this.fusion(F.withNormalize(this.state.fusion, on)); }
  setInvert(on: boolean): void { this.fusion(F.withInvert(this.state.fusion, on)); }
  toggleSwatch(index: number): void { this.fusion(F.withSwatchToggled(this.state.fusion, index)); }
  enableAll(): void { this.fusion(F.withAllEnabled(this.state.fusion)); }
  /** A slider value: a value that is not a number is ignored, others are rounded into the slider's range. */
  setAdjustment(key: keyof Adjustments, value: number): void {
    if (!Number.isFinite(value)) return;
    const [min, max] = ADJUSTMENT_RANGES[key];
    this.fusion(F.withAdjustment(this.state.fusion, key, Math.min(max, Math.max(min, Math.round(value)))));
  }
  resetFusion(): void { this.fusion(F.reset(this.state.fusion)); }

  /** The name menu; a value outside the menu (a forged option) is ignored. */
  setChoice(value: string): void {
    if (isDownloadChoice(value)) this.fusion(F.withChoice(this.state.fusion, value));
  }
}

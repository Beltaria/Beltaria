// The app-level store of the sprites screen (Observer pattern: the screen subscribes and re-renders on
// every change). Three independent jobs, one slice each: the animation forge, GIF to strip, and the
// animated-texture checker. Every output is a download through `deps.save`; nothing is written anywhere.
//
// Synchronization story. Everything runs on the one UI thread; the only writer of `state` is `set()`,
// called by this class's methods and by nothing else. Those methods are called by the screen's event
// handlers (picks, drops, paste, typing, buttons), by the async continuations of this store's own loads,
// and by the forge preview's unmount cleanup (`forgePlayback`). The players never write here per frame.
// - Newest load wins, per slot: the forge import, the GIF load, the GIF conversion and the checker load
//   each own an AbortController. Starting one aborts the previous one of the same slot (`begin`); an
//   aborted load writes nothing more, and its check (`stale(signal)`) and its write are never separated
//   by an await. Loading the demo item aborts a running forge import (the click is newer). Loading a new
//   GIF also aborts its running conversion; a GIF sent to the checker aborts the checker's running load.
// - A load commits on top of the slice as it is when it finishes: edits made meanwhile are kept. The
//   GIF id and size follow the new GIF only if they still hold what they held when its load started.
//   A checker category change during a load does not reload the previous files (that would cancel
//   the newer drop): the running load reads the category when it commits.
// - Proved by app/sprites/store.test.ts (fast-check scheduler over random action and completion orders).
// - The store lives as long as the app (created in main.tsx): leaving the screen and coming back keeps
//   the work, and a load still running when the screen unmounts finishes into the store.
// - Derived data is cached by identity (dirty flag): the forge frames are recomputed only when the item,
//   the settings or the targeted colours change, never per render or per animation frame.
import { rgbToHex } from '../../src/core/colour';
import { GifError, parseGif, decodeGifFrame, type ParsedGif } from '../../src/core/gif';
import {
  applyPreset,
  autoSelectHeadColors,
  DEFAULT_EFFECTS,
  extractPalette,
  generateFrames,
  selectAllButOutline,
  type EffectSettings,
  type ForgeResult,
  type PaletteColour,
} from '../../src/rules/textures/effects';
import { demoItem, demoItemName, type DemoItem } from '../../src/rules/textures/demo';
import { fromDelays, type McmetaObject } from '../../src/rules/textures/mcmeta';
import {
  baseName,
  effectiveNameMode,
  forgeExportNames,
  gifExportNames,
  idAfterCategoryChange,
  itemNameFromFile,
  sanitizeId,
  type ExportNames,
} from '../../src/rules/textures/names';
import { frameGeometry, gifToStrip, type FrameMode, type GifFrame, type RgbaImage } from '../../src/rules/textures/strip';
import { NOTHING_TO_VERIFY, pickVerifyFiles, validateMcmeta, withImageStatus, type McmetaReport } from '../../src/rules/textures/validate';
import { pageZip, textureEntryZip } from '../../src/rules/textures/zip';
import {
  entryProblemText,
  fileSizeProblem,
  imageSizeProblem,
  LIMITS,
  mcmetaText,
  pngSize,
  stripSizeProblem,
} from './boundary';
import { WORDS } from './wording';

export type Tab = 'forge' | 'gif' | 'verify' | 'palette';
export type Tone = 'info' | 'ok' | 'warn' | 'error';

export interface Notice {
  readonly tone: Tone;
  readonly text: string;
}

/** A file handed to the store by the screen: its name, browser type, size, and a reader. */
export interface OfferedFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  read(): Promise<Uint8Array>;
}

export interface ForgeState {
  readonly image: RgbaImage;
  readonly itemName: string;
  readonly palette: ReadonlyMap<string, PaletteColour>;
  readonly targeted: ReadonlySet<string>;
  readonly settings: EffectSettings;
  readonly cat: string;
  readonly id: string;
  /** The id was typed (or cleared by choosing ores/): it no longer follows the item name. */
  readonly idTouched: boolean;
  readonly nameMode: string;
  readonly n: string;
  /** Where the preview stood when it last paused or unmounted. */
  readonly playing: boolean;
  readonly frame: number;
  readonly loading: boolean;
  readonly notices: readonly Notice[];
  /** View options of the preview ("Voir masque", "Repères frames"), kept with the work. */
  readonly showMask: boolean;
  readonly guides: boolean;
}

export interface DecodedGif {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly GifFrame[];
}

export interface GifState {
  /** The last picked file, shown even when it could not be read. */
  readonly fileName: string | null;
  /** The name without its extension, used by the "<gif>_spritesheet.png" name. */
  readonly base: string;
  readonly decoded: DecodedGif | null;
  readonly wText: string;
  readonly hText: string;
  readonly mode: FrameMode;
  readonly interpolate: boolean;
  readonly cat: string;
  readonly id: string;
  readonly nameMode: string;
  readonly n: string;
  /** The last converted strip, kept until the next GIF (as the old page did). */
  readonly result: { readonly png: Uint8Array; readonly width: number; readonly height: number } | null;
  readonly loading: boolean;
  readonly converting: boolean;
  readonly error: string | null;
}

export interface VerifyFiles {
  readonly pngName?: string | undefined;
  readonly png?: Uint8Array | undefined;
  readonly mcmetaName?: string | undefined;
  readonly mcmetaText: string | null;
}

export interface VerifyState {
  readonly cat: string;
  readonly files: VerifyFiles | null;
  readonly image: RgbaImage | null;
  readonly report: McmetaReport | null;
  /** The summary line when the last drop held nothing to check, or a refusal; null to show the report's own. */
  readonly message: string | null;
  readonly loading: boolean;
}

export interface SpritesState {
  readonly tab: Tab;
  readonly forge: ForgeState;
  readonly gif: GifState;
  readonly verify: VerifyState;
}

export interface SpritesDeps {
  /** Decodes an image file to RGBA (any browser format), checking its size before drawing it. */
  readImage(bytes: Uint8Array, type: string, maxSide: number): Promise<ImageRead>;
  /** Decodes a PNG to RGBA as the checker reads it, checking its decoded size before drawing it. */
  readPng(bytes: Uint8Array, maxSide: number, maxPixels: number): Promise<ImageRead>;
  /** Encodes RGBA to PNG bytes; null when the browser refuses (canvas too large). */
  encodePng(img: RgbaImage): Promise<Uint8Array | null>;
  /** One macrotask between two GIF frames, so the page stays responsive. */
  pause(): Promise<void>;
  save(bytes: Uint8Array | string, name: string, type: string): void;
  copy(text: string): Promise<void>;
  random(): number;
}

export type ImageRead =
  | { readonly kind: 'ok'; readonly image: RgbaImage }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'too-large'; readonly width: number; readonly height: number };

type Slot ='forgeImport' | 'gifLoad' | 'gifConvert' | 'verifyLoad';

function forgeFor(image: RgbaImage, itemName: string, prev: ForgeState | null): ForgeState {
  const palette = extractPalette(image);
  const base: ForgeState = prev ?? {
    image, itemName, palette, targeted: new Set(), settings: DEFAULT_EFFECTS,
    cat: 'items', id: '', idTouched: false, nameMode: 'texture', n: '1', playing: true, frame: 0, loading: false, notices: [],
    showMask: false, guides: true,
  };
  const next = { ...base, image, itemName, palette, targeted: autoSelectHeadColors(palette), frame: 0 };
  return followId(next);
}

/** The id follows the item name until typed, except for ores/ (a host block is chosen). */
function followId(f: ForgeState): ForgeState {
  return !f.idTouched && f.cat !== 'ores' ? { ...f, id: sanitizeId(f.itemName) } : f;
}

export const INITIAL_GIF: GifState = Object.freeze({
  fileName: null, base: 'spritesheet', decoded: null, wText: '', hText: '', mode: 'free', interpolate: false,
  cat: 'items', id: '', nameMode: 'texture', n: '1', result: null, loading: false, converting: false, error: null,
});

export const INITIAL_VERIFY: VerifyState = Object.freeze({ cat: '', files: null, image: null, report: null, message: null, loading: false });

export function initialState(): SpritesState {
  return { tab: 'forge', forge: forgeFor(demoItem('pickaxe'), demoItemName('pickaxe'), null), gif: INITIAL_GIF, verify: INITIAL_VERIFY };
}

/** Read through a call so the compiler does not narrow `aborted` across an await (another writer flips it). */
function stale(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** The GIF limits of the boundary, in the decoder's terms. */
const GIF_LIMITS = { maxSide: LIMITS.gifMaxSide, maxFrames: LIMITS.gifMaxFrames, maxPixels: LIMITS.gifMaxPixels };

export class SpritesStore {
  private state: SpritesState = initialState();
  private readonly listeners = new Set<(s: SpritesState) => void>();
  private readonly running = new Map<Slot, AbortController>();
  private cache: { image: RgbaImage; settings: EffectSettings; targeted: ReadonlySet<string>; result: ForgeResult } | null = null;

  constructor(private readonly deps: SpritesDeps) {}

  getState(): SpritesState {
    return this.state;
  }

  subscribe(fn: (s: SpritesState) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private set(next: SpritesState): void {
    this.state = next;
    for (const fn of this.listeners) fn(next);
  }

  private forge(patch: Partial<ForgeState>): void {
    this.set({ ...this.state, forge: { ...this.state.forge, ...patch } });
  }

  private gif(patch: Partial<GifState>): void {
    this.set({ ...this.state, gif: { ...this.state.gif, ...patch } });
  }

  private verify(patch: Partial<VerifyState>): void {
    this.set({ ...this.state, verify: { ...this.state.verify, ...patch } });
  }

  private begin(slot: Slot): AbortSignal {
    this.running.get(slot)?.abort();
    const c = new AbortController();
    this.running.set(slot, c);
    return c.signal;
  }

  private cancel(slot: Slot): void {
    this.running.get(slot)?.abort();
    this.running.delete(slot);
  }

  setTab(tab: Tab): void {
    if (tab !== this.state.tab) this.set({ ...this.state, tab });
  }

  /* ------------------------------------------------------------ forge */

  /** The frames and strip of the current settings, recomputed only when one of their inputs changed. */
  forgeResult(): ForgeResult {
    const f = this.state.forge;
    const c = this.cache;
    if (c && c.image === f.image && c.settings === f.settings && c.targeted === f.targeted) return c.result;
    const result = generateFrames(f.image, f.settings, f.targeted);
    this.cache = { image: f.image, settings: f.settings, targeted: f.targeted, result };
    return result;
  }

  forgeNames(): ExportNames {
    const f = this.state.forge;
    return forgeExportNames(f.cat, effectiveNameMode(f.cat, f.nameMode), f.n, f.itemName);
  }

  forgeMcmetaText(): string {
    const s = this.state.forge.settings;
    return mcmetaText({ animation: { frametime: s.frameTimeTicks, interpolate: s.interpolateMcmeta } }, true);
  }

  loadDemo(kind: DemoItem): void {
    this.cancel('forgeImport');
    const f = forgeFor(demoItem(kind), demoItemName(kind), this.state.forge);
    this.set({ ...this.state, forge: { ...f, loading: false, notices: [{ tone: 'info', text: WORDS.demoLoaded(kind) }] } });
  }

  async importImage(file: OfferedFile): Promise<void> {
    const signal = this.begin('forgeImport');
    if (!file.type.startsWith('image/')) { this.forge({ loading: false, notices: [{ tone: 'warn', text: WORDS.notAnImage }] }); return; }
    const tooBig = fileSizeProblem(file.name, file.size);
    if (tooBig) { this.forge({ loading: false, notices: [{ tone: 'error', text: tooBig }] }); return; }
    this.forge({ loading: true });
    let read: ImageRead;
    try {
      const bytes = await file.read();
      if (stale(signal)) return;
      const head = pngSize(bytes);
      read = head && imageSizeProblem(file.name, head.width, head.height, LIMITS.forgeMaxSide)
        ? { kind: 'too-large', width: head.width, height: head.height }
        : await this.deps.readImage(bytes, file.type, LIMITS.forgeMaxSide);
    } catch (e) {
      if (stale(signal)) return;
      this.forge({ loading: false, notices: [{ tone: 'warn', text: WORDS.fileUnreadable + ' (' + String(e) + ')' }] });
      return;
    }
    if (stale(signal)) return;
    if (read.kind !== 'ok') {
      const text = read.kind === 'too-large'
        ? (imageSizeProblem(file.name, read.width, read.height, LIMITS.forgeMaxSide) ?? '')
        : read.kind === 'empty' ? WORDS.noSize : WORDS.imageUnreadable;
      this.forge({ loading: false, notices: [{ tone: read.kind === 'too-large' ? 'error' : 'warn', text }] });
      return;
    }
    const img = read.image;
    const f = forgeFor(img, itemNameFromFile(file.name), this.state.forge);
    const notices: Notice[] = [{ tone: 'ok', text: WORDS.imported(img.width, img.height, f.settings.frameCount) }];
    if (img.width !== img.height) notices.push({ tone: 'warn', text: WORDS.importedNonSquare(img.width, img.height) });
    this.set({ ...this.state, forge: { ...f, loading: false, notices } });
  }

  setSettings(patch: Partial<EffectSettings>): void {
    this.forge({ settings: { ...this.state.forge.settings, ...patch } });
  }

  applyPreset(id: string): void {
    this.forge({ settings: applyPreset(this.state.forge.settings, id), notices: [{ tone: 'ok', text: WORDS.presetApplied }] });
  }

  newSeed(): void {
    this.forge({ settings: { ...this.state.forge.settings, randomSeed: Math.floor(this.deps.random() * 999999) }, notices: [{ tone: 'info', text: WORDS.newSeed }] });
  }

  toggleColour(hex: string): void {
    const t = new Set(this.state.forge.targeted);
    if (t.has(hex)) t.delete(hex);
    else t.add(hex);
    this.forge({ targeted: t });
  }

  /** A family chip: every colour of the family on when one is off, otherwise all off. */
  toggleFamily(familyId: string): void {
    const f = this.state.forge;
    const hexes = [...f.palette.values()].filter((c) => c.family.id === familyId).map((c) => c.hex);
    const allOn = hexes.every((h) => f.targeted.has(h));
    const t = new Set(f.targeted);
    for (const h of hexes) { if (allOn) t.delete(h); else t.add(h); }
    this.forge({ targeted: t });
  }

  targetAll(): void {
    const f = this.state.forge;
    this.forge({ targeted: new Set([...f.targeted, ...f.palette.keys()]) });
  }

  targetAllButOutline(): void {
    this.forge({ targeted: selectAllButOutline(this.state.forge.palette) });
  }

  /** A click on the preview: a visible pixel switches to colour mode and toggles its colour. */
  pickPixel(x: number, y: number): void {
    const f = this.state.forge;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= f.image.width || y >= f.image.height) return;
    const i = (y * f.image.width + x) * 4;
    const d = f.image.data;
    if ((d[i + 3] as number) < 16) return;
    const hex = rgbToHex(d[i] as number, d[i + 1] as number, d[i + 2] as number);
    const t = new Set(f.targeted);
    if (t.has(hex)) t.delete(hex);
    else t.add(hex);
    this.forge({ targeted: t, settings: f.settings.maskMode === 'color' ? f.settings : { ...f.settings, maskMode: 'color' } });
  }

  setForgeCategory(cat: string): void {
    const f = this.state.forge;
    const after = idAfterCategoryChange(cat, f.id);
    this.forge(followId({ ...f, cat, id: after.id, idTouched: f.idTouched || after.cleared, nameMode: effectiveNameMode(cat, f.nameMode) }));
  }

  setForgeId(id: string): void {
    this.forge({ id, idTouched: true });
  }

  setForgeNameMode(mode: string): void {
    this.forge({ nameMode: effectiveNameMode(this.state.forge.cat, mode) });
  }

  setForgeNumber(n: string): void {
    this.forge({ n });
  }

  setForgeView(view: { readonly showMask?: boolean; readonly guides?: boolean }): void {
    this.forge(view);
  }

  /** Written by the preview at pause, step, scrub and unmount; never per frame. */
  forgePlayback(playing: boolean, frame: number): void {
    const f = this.state.forge;
    if (f.playing !== playing || f.frame !== frame) this.forge({ playing, frame });
  }

  async exportForgePng(): Promise<void> {
    const names = this.forgeNames();
    const strip = this.forgeResult().strip;
    const big = stripSizeProblem(strip.width, strip.height);
    if (big) { this.forge({ notices: [{ tone: 'warn', text: WORDS.forgeTooBig(strip.width, strip.height) }] }); return; }
    if (!names.png) { this.forge({ notices: [{ tone: 'warn', text: WORDS.badNumber }] }); return; }
    const png = await this.encodeForNotice(strip);
    if (png === undefined) return;
    if (!png) { this.forge({ notices: [{ tone: 'warn', text: WORDS.forgeTooBig(strip.width, strip.height) }] }); return; }
    this.deps.save(png, names.png, 'image/png');
    this.forge({ notices: [{ tone: 'ok', text: WORDS.pngSaved(names.png, strip.width, strip.height) }] });
  }

  exportForgeMcmeta(): void {
    const names = this.forgeNames();
    if (!names.mcmeta) { this.forge({ notices: [{ tone: 'warn', text: WORDS.badNumber }] }); return; }
    this.deps.save(this.forgeMcmetaText(), names.mcmeta, 'application/json');
    this.forge({ notices: [{ tone: 'ok', text: WORDS.mcmetaSaved(names.mcmeta) }] });
  }

  async copyForgeMcmeta(): Promise<void> {
    try {
      await this.deps.copy(this.forgeMcmetaText());
      this.forge({ notices: [{ tone: 'ok', text: WORDS.copied }] });
    } catch (e) {
      this.forge({ notices: [{ tone: 'error', text: WORDS.copyFailed + ' (' + String(e) + ')' }] });
    }
  }

  /** Encodes the strip; a failure is shown as a notice with its cause and gives undefined. */
  private async encodeForNotice(strip: RgbaImage): Promise<Uint8Array | null | undefined> {
    try {
      return await this.deps.encodePng(strip);
    } catch (e) {
      this.forge({ notices: [{ tone: 'error', text: WORDS.stripFailed + ' (' + String(e) + ')' }] });
      return undefined;
    }
  }

  async exportForgeZip(): Promise<void> {
    const f = this.state.forge;
    const id = f.id.trim();
    const names = this.forgeNames();
    const err = entryProblemText(f.cat, id, names);
    if (err || !names.bc) { this.forge({ notices: [{ tone: 'warn', text: err ?? WORDS.nothingToExport }] }); return; }
    const strip = this.forgeResult().strip;
    const text = this.forgeMcmetaText();
    const png = stripSizeProblem(strip.width, strip.height) ? null : await this.encodeForNotice(strip);
    if (png === undefined) return;
    if (!png) { this.forge({ notices: [{ tone: 'warn', text: WORDS.forgeZipTooBig }] }); return; }
    const z = textureEntryZip(f.cat, id, names.bc, png, text);
    this.deps.save(pageZip(z.entries), z.fileName, 'application/zip');
    this.forge({ notices: [{ tone: 'ok', text: WORDS.zipSaved(z.fileName, f.cat, id, names.bc) }] });
  }

  /* ------------------------------------------------------------ GIF */

  async loadGif(file: OfferedFile): Promise<void> {
    const signal = this.begin('gifLoad');
    this.cancel('gifConvert');
    const base = baseName(file.name);
    this.gif({ fileName: file.name, base, decoded: null, result: null, loading: true, converting: false, error: null });
    // The fields the decode fills in follow the GIF only if nobody typed in them meanwhile.
    const atStart = this.state.gif;
    const fail = (text: string): void => { if (!stale(signal)) this.gif({ decoded: null, loading: false, error: text }); };
    const tooBig = fileSizeProblem(file.name, file.size);
    if (tooBig) { fail(tooBig); return; }
    let parsed: ParsedGif;
    const frames: GifFrame[] = [];
    try {
      const bytes = await file.read();
      if (stale(signal)) return;
      parsed = parseGif(bytes, GIF_LIMITS);
      for (let i = 0; i < parsed.frames.length; i++) {
        frames.push(decodeGifFrame(parsed, i));
        await this.deps.pause();
        if (stale(signal)) return;
      }
    } catch (e) {
      if (e instanceof GifError) fail(e.kind === 'too-large' ? 'Erreur : ' + e.message : WORDS.gifUnreadable);
      else fail(WORDS.gifUnreadable + ' (' + String(e) + ')');
      return;
    }
    if (stale(signal)) return;
    const g = this.state.gif;
    this.gif({
      decoded: { width: parsed.width, height: parsed.height, frames },
      wText: g.wText === atStart.wText ? String(parsed.width) : g.wText,
      hText: g.hText === atStart.hText ? String(parsed.height) : g.hText,
      id: g.id === atStart.id && g.cat !== 'ores' ? sanitizeId(base) : g.id,
      loading: false, error: null,
    });
  }

  setGifSize(wText: string, hText: string): void {
    this.gif({ wText, hText });
  }

  setGifMode(mode: FrameMode): void {
    this.gif({ mode });
  }

  setGifInterpolate(interpolate: boolean): void {
    this.gif({ interpolate });
  }

  setGifCategory(cat: string): void {
    this.gif({ cat, nameMode: effectiveNameMode(cat, this.state.gif.nameMode) });
  }

  setGifId(id: string): void {
    this.gif({ id });
  }

  setGifNameMode(mode: string): void {
    this.gif({ nameMode: effectiveNameMode(this.state.gif.cat, mode) });
  }

  setGifNumber(n: string): void {
    this.gif({ n });
  }

  gifNames(): ExportNames {
    const g = this.state.gif;
    return gifExportNames(g.cat, effectiveNameMode(g.cat, g.nameMode), g.n, g.base);
  }

  gifMcmeta(): McmetaObject | null {
    const d = this.state.gif.decoded;
    return d && d.frames.length ? fromDelays(d.frames.map((f) => f.delay), this.state.gif.interpolate) : null;
  }

  gifMcmetaText(): string | null {
    const o = this.gifMcmeta();
    return o ? mcmetaText(o, false) : null;
  }

  async convertGif(): Promise<void> {
    const g = this.state.gif;
    const d = g.decoded;
    if (!d || d.frames.length === 0) return;
    const signal = this.begin('gifConvert');
    const geo = frameGeometry(g.wText, g.hText, g.mode, d.width, d.height);
    const outW = geo.frameW, outH = geo.frameH * d.frames.length;
    const big = stripSizeProblem(outW, outH);
    if (big) { this.gif({ error: big, converting: false }); return; }
    this.gif({ converting: true });
    let png: Uint8Array | null;
    try {
      png = await this.deps.encodePng(gifToStrip(d.frames, d.width, d.height, geo));
    } catch (e) {
      if (!stale(signal)) this.gif({ converting: false, error: WORDS.stripFailed + ' (' + String(e) + ')' });
      return;
    }
    if (stale(signal)) return;
    if (!png) { this.gif({ converting: false, error: `Erreur : SpriteSheet trop grand (${String(outW)}x${String(outH)} px). Réduisez la taille.` }); return; }
    this.gif({ converting: false, error: null, result: { png, width: outW, height: outH } });
  }

  saveGifPng(): void {
    const r = this.state.gif.result;
    if (r) this.deps.save(r.png, this.gifNames().png ?? 'texture.png', 'image/png');
  }

  saveGifMcmeta(): void {
    const names = this.gifNames();
    const text = this.gifMcmetaText();
    if (text && names.mcmeta) this.deps.save(text, names.mcmeta, 'application/json');
  }

  gifEntryProblem(): string | null {
    const g = this.state.gif;
    return entryProblemText(g.cat, g.id.trim(), this.gifNames());
  }

  saveGifZip(): void {
    const g = this.state.gif;
    const names = this.gifNames();
    const text = this.gifMcmetaText();
    if (!g.result || this.gifEntryProblem() || !names.bc || text === null) return;
    const z = textureEntryZip(g.cat, g.id.trim(), names.bc, g.result.png, text);
    this.deps.save(pageZip(z.entries), z.fileName, 'application/zip');
  }

  /** "Vérifier ce résultat": the strip and its .mcmeta go to the checker, which becomes the open tab. */
  async verifyGifResult(): Promise<void> {
    const r = this.state.gif.result;
    if (!r) return;
    const names = this.gifNames();
    const name = names.bc ?? names.png ?? 'texture.png';
    this.setTab('verify');
    await this.loadVerify({ pngName: name, png: r.png, mcmetaName: name + '.mcmeta', mcmetaText: this.gifMcmetaText() });
  }

  /* ------------------------------------------------------------ checker */

  /** Dropped or picked files: the first .png and the first .mcmeta. */
  async verifyFiles(files: readonly OfferedFile[]): Promise<void> {
    const pick = pickVerifyFiles(files.map((f) => f.name));
    const png = files[pick.png];
    const meta = files[pick.mcmeta];
    if (!png && !meta) { this.begin('verifyLoad'); this.verify({ message: NOTHING_TO_VERIFY, loading: false }); return; }
    for (const f of [png, meta]) {
      const p = f ? fileSizeProblem(f.name, f.size) : null;
      if (p) { this.begin('verifyLoad'); this.verify({ message: '❌ ' + p, loading: false }); return; }
    }
    if (meta && meta.size > LIMITS.mcmetaMaxBytes) {
      this.begin('verifyLoad');
      this.verify({ message: WORDS.mcmetaTooBig(meta.name), loading: false });
      return;
    }
    const signal = this.begin('verifyLoad');
    this.verify({ loading: true });
    let files2: VerifyFiles;
    try {
      const [pngBytes, metaBytes] = await Promise.all([png?.read(), meta?.read()]);
      files2 = { pngName: png?.name, png: pngBytes, mcmetaName: meta?.name, mcmetaText: metaBytes ? new TextDecoder().decode(metaBytes) : null };
    } catch (e) {
      if (!stale(signal)) this.verify({ loading: false, message: '❌ ' + WORDS.fileUnreadable + ' (' + String(e) + ')' });
      return;
    }
    if (stale(signal)) return;
    await this.check(files2, signal);
  }

  async loadVerify(files: VerifyFiles): Promise<void> {
    const signal = this.begin('verifyLoad');
    this.verify({ loading: true });
    await this.check(files, signal);
  }

  /**
   * The category is read when a check commits. While a load runs, that newer load will use it; checking
   * the previous files again would cancel the newer drop and show the older one.
   */
  setVerifyCategory(cat: string): void {
    this.verify({ cat });
    const v = this.state.verify;
    if (v.files && !v.loading) void this.loadVerify(v.files);
  }

  private async check(files: VerifyFiles, signal: AbortSignal): Promise<void> {
    let image: RgbaImage | null = null;
    if (files.png) {
      const head = pngSize(files.png);
      const big = head ? imageSizeProblem(files.pngName ?? 'PNG', head.width, head.height, LIMITS.verifyMaxSide, LIMITS.verifyMaxPixels) : null;
      if (big) { this.verify({ loading: false, message: '❌ ' + big }); return; }
      // A file the browser cannot decode is reported "image illisible" by withImageStatus, as on the
      // old page; one that decodes over the limits (not a PNG header, so not caught above) is refused
      // with the same message; any other failure is shown with its cause.
      let read: ImageRead;
      try {
        read = await this.deps.readPng(files.png, LIMITS.verifyMaxSide, LIMITS.verifyMaxPixels);
      } catch (e) {
        if (!stale(signal)) this.verify({ loading: false, message: '❌ ' + WORDS.imageUnreadable + ' (' + String(e) + ')' });
        return;
      }
      if (stale(signal)) return;
      if (read.kind === 'too-large') {
        const decodedBig = imageSizeProblem(files.pngName ?? 'PNG', read.width, read.height, LIMITS.verifyMaxSide, LIMITS.verifyMaxPixels);
        this.verify({ loading: false, message: '❌ ' + (decodedBig ?? '') });
        return;
      }
      image = read.kind === 'ok' ? read.image : null;
    }
    const report = withImageStatus(
      validateMcmeta({
        pngName: files.pngName, mcmetaName: files.mcmetaName, mcmetaText: files.mcmetaText,
        width: image?.width ?? 0, height: image?.height ?? 0, category: this.state.verify.cat,
      }),
      { name: files.pngName, given: files.png !== undefined, readable: image !== null },
    );
    this.verify({ files, image, report, message: null, loading: false });
  }
}

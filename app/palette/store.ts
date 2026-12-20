// The app-level store of the Palette tab (Observer pattern: the tab subscribes and re-renders on every
// change). It holds one palette session (the immutable state machine of src/rules/palette/session.ts)
// plus what the screen around it needs: the loads in flight, the last message, the tolerance slider,
// the blink option and the download name choice. The only output is a PNG download through `deps.save`.
//
// Synchronization story. Everything runs on the one UI thread; the only writer of `state` is `set()`,
// called by this class's methods and by nothing else. Those methods are called by the tab's event
// handlers (picks, drops, paste, clicks, sliders, the compare button) and by the async continuations
// of this store's own imports and download.
// - Newest load wins, per slot: image 1 and image 2 each own an AbortController. Starting an import
//   aborts the previous one of the same slot (`begin`); an aborted import writes nothing more, and its
//   check (`stale(signal)`) and its write are never separated by an await. "Recharger la démo" and
//   "Démo 3 passes" replace both images, so they abort both imports (the click is newer).
// - An import commits on top of the session as it is when it finishes: edits made meanwhile (the
//   other image, sliders, applied steps) are kept, exactly as if the file had been picked then.
// - The download reads the result when clicked; the encoding is async, and the file saved is the
//   one of the click even if the session changed meanwhile (the page saved synchronously).
// - Proved by app/palette/store.test.ts (fast-check scheduler over random action and completion orders).
// - The store lives as long as the app (created in main.tsx): leaving the tab or the screen and coming
//   back keeps the work, and an import still running when the screen unmounts finishes into the store.
import type { RgbaImage } from '../../src/rules/textures/strip';
import { TOASTS, type Toast, warn } from '../../src/rules/palette/labels';
import { fileTypeRefusal, imageRefusal, sizeRefusal, SLIDERS } from '../../src/rules/palette/limits';
import { downloadNameOption } from '../../src/rules/palette/names';
import {
  addCustom2, customColourRefusal, download, EMPTY_SESSION, importImage, loadDemo, reloadDemo, runThreePassDemo, type PaletteSession, type Step,
} from '../../src/rules/palette/session';
import { fileSizeProblem, pngSize } from '../sprites/boundary';
import type { OfferedFile } from '../sprites/store';

/** What the browser decoder gives back for an image file. */
export type Decoded =
  | { readonly kind: 'ok'; readonly image: RgbaImage }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'refused'; readonly width: number; readonly height: number };

export interface PaletteDeps {
  /** Decodes an image file to RGBA as the old page did, refusing (before drawing) what `sizeRefusal` refuses. */
  decode(bytes: Uint8Array, type: string): Promise<Decoded>;
  /** Encodes RGBA to PNG bytes as the old page exported them; null when the browser refuses. */
  encodePng(img: RgbaImage): Promise<Uint8Array | null>;
  save(bytes: Uint8Array, name: string, type: string): void;
}

/** The last message, with a counter so the same text said twice is announced twice. */
export interface PaletteNotice extends Toast {
  readonly seq: number;
}

export interface PaletteState {
  readonly session: PaletteSession;
  readonly loading1: boolean;
  readonly loading2: boolean;
  readonly notice: PaletteNotice | null;
  /** "Tolérance" of the image 1 pipette (0 to 45). */
  readonly tolerance: number;
  /** "Clignoter la sélection" on the image 1 canvas. */
  readonly blink: boolean;
  /** The download name select: 'original' or 'dims'. */
  readonly nameChoice: string;
}

type Slot = 1 | 2;

/** The Studio's message when the browser refuses to encode the result (the page had no such case). */
export const ENCODE_REFUSED = 'PNG non exporté : le navigateur refuse ce canevas.';

/** Read through a call so the compiler does not narrow `aborted` across an await (another writer flips it). */
function stale(signal: AbortSignal): boolean {
  return signal.aborted;
}

export function initialPaletteState(): PaletteState {
  const session = loadDemo(EMPTY_SESSION);
  return { session, loading1: false, loading2: false, notice: null, tolerance: SLIDERS.tolerance.value, blink: false, nameChoice: downloadNameOption(null).value };
}

export class PaletteStore {
  private state: PaletteState = initialPaletteState();
  private readonly listeners = new Set<(s: PaletteState) => void>();
  private readonly running = new Map<Slot, AbortController>();
  private seq = 0;

  constructor(private readonly deps: PaletteDeps) {}

  getState(): PaletteState {
    return this.state;
  }

  subscribe(fn: (s: PaletteState) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private set(next: PaletteState): void {
    this.state = next;
    for (const fn of this.listeners) fn(next);
  }

  private notice(toast: Toast | null): PaletteNotice | null {
    if (!toast) return this.state.notice;
    this.seq += 1;
    return { ...toast, seq: this.seq };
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

  private loading(slot: Slot, on: boolean, toast: Toast | null = null): void {
    const patch = slot === 1 ? { loading1: on } : { loading2: on };
    this.set({ ...this.state, ...patch, notice: this.notice(toast) });
  }

  /** A transition without a message (selection, settings, zoom, compare). */
  update(fn: (s: PaletteSession) => PaletteSession): void {
    const session = fn(this.state.session);
    if (session !== this.state.session) this.set({ ...this.state, session });
  }

  /** A transition with the page's message (apply, undo, reset, manual mode). */
  step(fn: (s: PaletteSession) => Step): void {
    const { session, toast } = fn(this.state.session);
    this.set({ ...this.state, session, notice: this.notice(toast) });
  }

  reloadDemo(): void {
    this.cancel(1);
    this.cancel(2);
    this.afterImage1(reloadDemo(this.state.session), { loading1: false, loading2: false });
  }

  threePassDemo(): void {
    this.cancel(1);
    this.cancel(2);
    this.afterImage1(runThreePassDemo(this.state.session), { loading1: false, loading2: false });
  }

  /** "+ Couleur": refused with a warning when palette 2 is full (seed limit). */
  addCustomColour(value: string): void {
    const refusal = customColourRefusal(this.state.session, value);
    if (refusal) { this.set({ ...this.state, notice: this.notice(warn(refusal)) }); return; }
    this.update((s) => addCustom2(s, value));
  }

  setTolerance(v: number): void {
    const t = Math.min(SLIDERS.tolerance.max, Math.max(SLIDERS.tolerance.min, Math.round(v) || 0));
    if (t !== this.state.tolerance) this.set({ ...this.state, tolerance: t });
  }

  setBlink(on: boolean): void {
    if (on !== this.state.blink) this.set({ ...this.state, blink: on });
  }

  setNameChoice(choice: string): void {
    if (choice !== this.state.nameChoice) this.set({ ...this.state, nameChoice: choice });
  }

  /** Image 1 replaced (import, demo, three passes): the name select is reset from its file name, as on the page. */
  private afterImage1(st: Step, patch: Partial<PaletteState>): void {
    const nameChoice = downloadNameOption(st.session.fileName1).value;
    this.set({ ...this.state, ...patch, session: st.session, nameChoice, notice: this.notice(st.toast) });
  }

  /**
   * A picked, dropped or pasted file for image 1 or 2. Refusals, in order: not an image (the page's),
   * over 32 MiB (the Studio's file limit), a PNG header over the page's size limit (checked before
   * decoding), then the decoder's own refusals and the session's seed limit for image 2.
   */
  async importImage(slot: Slot, file: OfferedFile): Promise<void> {
    const signal = this.begin(slot);
    const typeRefusal = fileTypeRefusal(file.type);
    if (typeRefusal) { this.loading(slot, false, warn(typeRefusal)); return; }
    const tooHeavy = fileSizeProblem(file.name, file.size);
    if (tooHeavy) { this.loading(slot, false, warn(tooHeavy)); return; }
    this.loading(slot, true);
    let decoded: Decoded;
    try {
      const bytes = await file.read();
      if (stale(signal)) return;
      const head = pngSize(bytes);
      decoded = head && sizeRefusal(head.width, head.height) !== null
        ? { kind: 'refused', width: head.width, height: head.height }
        : await this.deps.decode(bytes, file.type);
    } catch {
      if (stale(signal)) return;
      this.loading(slot, false, warn(TOASTS.readError));
      return;
    }
    if (stale(signal)) return;
    if (decoded.kind === 'unreadable') { this.loading(slot, false, warn(TOASTS.decodeError)); return; }
    if (decoded.kind === 'refused') { this.loading(slot, false, warn(sizeRefusal(decoded.width, decoded.height) ?? TOASTS.decodeError)); return; }
    const bad = imageRefusal(decoded.image);
    if (bad) { this.loading(slot, false, warn(bad)); return; }
    const st = importImage(this.state.session, slot, file.name, decoded.image);
    const patch = slot === 1 ? { loading1: false } : { loading2: false };
    if (slot === 1) this.afterImage1(st, patch);
    else this.set({ ...this.state, ...patch, session: st.session, notice: this.notice(st.toast) });
  }

  /** "Télécharger PNG": the result of the click, encoded, then saved under the chosen name. */
  async download(): Promise<void> {
    const s = this.state.session;
    const out = download(s, this.state.nameChoice);
    if (!out || !s.result) return;
    const png = await this.deps.encodePng(s.result);
    if (!png) { this.set({ ...this.state, notice: this.notice(warn(ENCODE_REFUSED)) }); return; }
    this.deps.save(png, out.name, 'image/png');
    this.set({ ...this.state, notice: this.notice(out.toast) });
  }
}

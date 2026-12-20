// The app-level store of the Sons screen (Observer pattern: the screen subscribes and re-renders on
// every change). It owns the pack's sound list as read from the opened folder, the sound being worked
// on (a pack sound or an import, decoded to mono samples at 44.1 kHz), its retouches, its entry, and
// the converted file. The rules live in src/rules/sounds; the browser parts (decoding, encoding,
// download, clipboard) come in through `deps`. Nothing is written into the folder: the output is a
// download and a line to copy.
//
// Synchronization story. Everything runs on the one UI thread; the only writer of `state` is `set()`,
// called by this class's methods. They are called by the screen's handlers (picks, drops, clicks,
// typing), by the pack session's subscription in main.tsx (followPack, from any screen) and by the
// async continuations of this store's own jobs. Three jobs, each with its own AbortController:
// - The folder read (loadPack). Newest wins: a new read aborts the running one. loadPack writes
//   `packRead` = 'reading' and an empty list in the same step as its abort; the list appears only in the
//   commit that sets 'done'. One automatic read per source: a source the store already holds is not read
//   again (a trip to another screen keeps everything); "Relire le dossier" (`again`) reads it again.
// - The sound load (select a pack sound, importFile). Newest wins: each one aborts the running sound
//   load, and its result lands only if its signal is still live, checked in the same step as the write,
//   never across an await. It leaves the conversion of the sound on screen running: a load that fails
//   keeps that sound, which must still end converted; a load that lands starts a new conversion in the
//   same write as the new sound, which aborts the older one.
// - The conversion (retouch, then encode). Every change of the sound or of a retouch starts a new one,
//   which aborts the previous; the older encoder result, if it finishes later, is dropped.
// A folder change (followPack with another source or none, closePack, and a new read of the folder)
// cancels everything that came from the previous folder: its read, a pack sound being loaded, the pack
// sound on screen and its conversion. An imported sound is not the folder's and stays.
import type { PackSource } from '../../src/pack/source';
import { downmix, IMPORT_DEFAULT, isNeutral, NEUTRAL, processSound, retouchProblem, SAMPLE_RATE, type Retouch } from '../../src/rules/sounds/dsp';
import { DEFAULT_CATEGORY, suggestName, type Category } from '../../src/rules/sounds/names';
import { checkEntry, checkPackOgg, settingLine, type Entry, type EntryCheck, type Listing } from '../../src/rules/sounds/pack';
import { lengthProblem, nameSizeProblem, probeImport } from '../../src/rules/sounds/probe';
import { isAbort } from '../glyphs/loader';
import { readSoundsFolder, soundFilePath } from './loader';
import { WORDS } from './wording';

export type Tone = 'info' | 'ok' | 'warn' | 'error';
export interface Notice { readonly tone: Tone; readonly text: string }

/** A file handed over by the screen: its name, its size (known before reading) and a reader. */
export interface SoundFile {
  readonly name: string;
  readonly size: number;
  read(): Promise<Uint8Array>;
}

export interface PackRead {
  readonly name: string;
  readonly status: 'reading' | 'done' | 'failed';
  readonly error?: string;
}

/** The sound being worked on, decoded to mono at the pack's rate. */
export interface Current {
  readonly origin: 'pack' | 'import';
  readonly name: string;
  /** Path under `sounds/` for a pack sound. */
  readonly path: string | null;
  readonly samples: Float32Array;
  /** True for a pack sound the build accepts as it is: with no retouch, its file stays. */
  readonly accepted: boolean;
  /** Size of the file it came from. */
  readonly bytes: number;
  /** Format, channels and rate of the file it came from. */
  readonly source: { readonly format: string; readonly channels: number; readonly rate: number };
}

/** The converted file, or why there is none. `samples` is what is heard. */
export type Render =
  | { readonly status: 'none' }
  | { readonly status: 'same'; readonly samples: Float32Array }
  | { readonly status: 'working'; readonly samples: Float32Array }
  | { readonly status: 'done'; readonly samples: Float32Array; readonly ogg: Uint8Array }
  | { readonly status: 'refused'; readonly problem: string; readonly samples?: Float32Array };

export interface SoundsState {
  readonly packRead: PackRead | null;
  readonly listing: Listing | null;
  readonly selected: string | null;
  /** Name of the sound being read and decoded, null when none. */
  readonly loadingSound: string | null;
  readonly current: Current | null;
  /** Incremented each time `current` is replaced by a load: the identity of the sound on screen. */
  readonly loadId: number;
  readonly retouch: Retouch;
  readonly entry: Entry;
  readonly render: Render;
  readonly message: Notice | null;
}

export interface SoundsDeps {
  /** Decodes a file to its channels resampled to `SAMPLE_RATE`; rejects when the browser cannot. */
  readonly decode: (bytes: Uint8Array, signal: AbortSignal) => Promise<Float32Array[]>;
  /** Encodes mono samples to Ogg Vorbis. */
  readonly encode: (samples: Float32Array, rate: number, signal: AbortSignal) => Promise<Uint8Array>;
  readonly save: (bytes: Uint8Array, name: string, type: string) => void;
  readonly copy: (text: string) => Promise<void>;
}

export type Outcome = 'done' | 'superseded' | 'failed';

const EMPTY_ENTRY: Entry = Object.freeze({ folder: '', file: '', category: DEFAULT_CATEGORY });
const EMPTY: SoundsState = Object.freeze({
  packRead: null, listing: null, selected: null, loadingSound: null, current: null, loadId: 0,
  retouch: NEUTRAL, entry: EMPTY_ENTRY, render: { status: 'none' as const }, message: null,
});

const detail = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const FORMAT: Readonly<Record<string, string>> = { wav: 'WAV', mp3: 'MP3', ogg: 'Ogg' };

/** Read through a call so the compiler does not narrow `aborted` across an await (a newer action flips it). */
function stale(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** The samples heard: the retouched ones when there are, else the sound as loaded. */
export function heard(s: SoundsState): Float32Array | null {
  const r = s.render;
  if (r.status === 'same' || r.status === 'working' || r.status === 'done') return r.samples;
  if (r.status === 'refused' && r.samples) return r.samples;
  return s.current?.samples ?? null;
}

/** The entry checked against the pack as read. */
export function entryCheck(s: SoundsState): EntryCheck {
  return checkEntry(s.entry, s.listing, s.current?.origin === 'pack' ? s.current.path : null);
}

export class SoundsStore {
  private state: SoundsState = EMPTY;
  private readonly listeners = new Set<(state: SoundsState) => void>();
  private packCtl = new AbortController();
  private soundCtl = new AbortController();
  private renderCtl = new AbortController();
  /** True while the running sound load reads a pack sound (a folder change cancels it). */
  private soundFromPack = false;
  private packSource: PackSource | null = null;

  constructor(private readonly deps: SoundsDeps) {}

  getState(): SoundsState {
    return this.state;
  }

  subscribe(listener: (state: SoundsState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: SoundsState): void {
    this.state = next;
    for (const l of this.listeners) l(next);
  }

  private static renew(ctl: AbortController): AbortController {
    ctl.abort(new DOMException('A newer action replaced this one', 'AbortError'));
    return new AbortController();
  }

  /** Drops what came from the folder: a pack sound being loaded, the pack sound on screen, its conversion. */
  private dropPackSound(base: SoundsState): SoundsState {
    let next = { ...base, selected: null };
    if (this.soundFromPack) {
      this.soundCtl = SoundsStore.renew(this.soundCtl);
      this.soundFromPack = false;
      next = { ...next, loadingSound: null };
    }
    if (base.current?.origin === 'pack') {
      this.renderCtl = SoundsStore.renew(this.renderCtl);
      next = { ...next, current: null, retouch: NEUTRAL, entry: EMPTY_ENTRY, render: { status: 'none' } };
    }
    return next;
  }

  /** Reads the opened folder's sounds: once per source, or again on "Relire le dossier". */
  async loadPack(source: PackSource, again = false): Promise<Outcome> {
    if (!again && source === this.packSource) return 'done';
    this.packSource = source;
    this.packCtl = SoundsStore.renew(this.packCtl);
    const signal = this.packCtl.signal;
    const name = source.name;
    this.set({ ...this.dropPackSound(this.state), listing: null, packRead: { name, status: 'reading' } });
    try {
      const listing = await readSoundsFolder(source, signal);
      if (stale(signal)) return 'superseded';
      this.set({ ...this.state, listing, packRead: { name, status: 'done' } });
      return 'done';
    } catch (e) {
      if (stale(signal) || isAbort(e)) return 'superseded';
      this.set({ ...this.state, packRead: { name, status: 'failed', error: detail(e) } });
      return 'failed';
    }
  }

  /** The opened pack as the pack session reports it: what came from another folder goes at once. */
  followPack(open: PackSource | null): void {
    if (open !== this.packSource) this.closePack();
  }

  /** The folder was closed: its list and its sound go, a running read is cancelled; an import stays. */
  closePack(): void {
    if (this.packSource === null) return;
    this.packSource = null;
    this.packCtl = SoundsStore.renew(this.packCtl);
    this.set({ ...this.dropPackSound(this.state), listing: null, packRead: null });
  }

  /** Opens a sound of the list: read from the folder, decoded, then heard and retouched. */
  async select(path: string): Promise<Outcome> {
    const source = this.packSource;
    const listed = this.state.listing?.sounds.find((s) => s.path === path);
    if (!source || !listed) return 'failed';
    const signal = this.beginSound(true);
    const name = path.split('/').pop() ?? path;
    this.set({ ...this.state, selected: path, loadingSound: name, message: null });
    try {
      const bytes = await source.readFile(soundFilePath(path));
      if (stale(signal)) return 'superseded';
      const tooBig = nameSizeProblem(name, bytes.length);
      if (tooBig) return this.soundFailed(signal, tooBig);
      const head = checkPackOgg(bytes);
      const headSeconds = head.info?.seconds ?? null;
      const tooLong = headSeconds === null ? null : lengthProblem(name, headSeconds);
      if (tooLong) return this.soundFailed(signal, tooLong);
      if (headSeconds === null) {
        // Not Ogg Vorbis (a renamed mp3, wav or Opus file): bound its length before decoding, as an import does.
        const probe = probeImport(name, bytes);
        if (!probe.ok) return this.soundFailed(signal, probe.problem);
      }
      const channels = await this.deps.decode(bytes, signal);
      if (stale(signal)) return 'superseded';
      const samples = downmix(channels);
      const decodedTooLong =lengthProblem(name, samples.length / SAMPLE_RATE);
      if (decodedTooLong) return this.soundFailed(signal, decodedTooLong);
      const id = listed.path.slice(0, -'.ogg'.length).split('/');
      const current: Current = {
        origin: 'pack', name, path, samples, accepted: head.problems.length === 0, bytes: bytes.length,
        source: { format: 'Ogg Vorbis', channels: head.info?.channels ?? channels.length, rate: head.info?.rate ?? SAMPLE_RATE },
      };
      this.soundFromPack = false;
      void this.convertWith({
        ...this.state, loadingSound: null, current, loadId: this.state.loadId + 1, retouch: NEUTRAL,
        entry: { folder: id.slice(0, -1).join('/'), file: id.at(-1) ?? '', category: listed.category },
      });
      return 'done';
    } catch (e) {
      if (stale(signal) || isAbort(e)) return 'superseded';
      return this.soundFailed(signal, WORDS.decodeFailed(name));
    }
  }

  /** Imports a dropped or picked sound: bounded, probed, decoded, downmixed, then converted. */
  async importFile(file: SoundFile): Promise<Outcome> {
    const signal = this.beginSound(false);
    this.set({ ...this.state, loadingSound: file.name, message: null });
    const early = nameSizeProblem(file.name, file.size);
    if (early) return this.soundFailed(signal, early);
    try {
      let bytes: Uint8Array;
      try {
        bytes = await file.read();
      } catch (e) {
        if (stale(signal)) return 'superseded';
        return this.soundFailed(signal, WORDS.readFileFailed(file.name, detail(e)));
      }
      if (stale(signal)) return 'superseded';
      const probe = probeImport(file.name, bytes);
      if (!probe.ok) return this.soundFailed(signal, probe.problem);
      const channels = await this.deps.decode(bytes, signal);
      if (stale(signal)) return 'superseded';
      const samples = downmix(channels);
      const tooLong = lengthProblem(file.name, samples.length / SAMPLE_RATE);
      if (tooLong) return this.soundFailed(signal, tooLong);
      const current: Current = {
        origin: 'import', name: file.name, path: null, samples, accepted: false, bytes: bytes.length,
        source: { format: FORMAT[probe.probe.format] ?? probe.probe.format, channels: probe.probe.channels, rate: probe.probe.rate },
      };
      void this.convertWith({
        ...this.state, selected: null, loadingSound: null, current, loadId: this.state.loadId + 1, retouch: IMPORT_DEFAULT,
        entry: { folder: this.state.entry.folder, file: suggestName(file.name), category: this.state.entry.category },
        message: { tone: 'ok', text: WORDS.imported(file.name) },
      });
      return 'done';
    } catch (e) {
      if (stale(signal) || isAbort(e)) return 'superseded';
      return this.soundFailed(signal, WORDS.decodeFailed(file.name));
    }
  }

  /**
   * Starts a sound load. The conversion of the sound on screen keeps running: the load may fail, and that
   * sound then stays; the new sound renews the conversion only when it lands (convertWith).
   */
  private beginSound(fromPack: boolean): AbortSignal {
    this.soundCtl = SoundsStore.renew(this.soundCtl);
    this.soundFromPack = fromPack;
    return this.soundCtl.signal;
  }

  /** A load failed: the sound on screen stays, and so does its highlight in the list. */
  private soundFailed(signal: AbortSignal, text: string): Outcome {
    if (signal.aborted) return 'superseded';
    this.soundFromPack = false;
    const cur = this.state.current;
    this.set({ ...this.state, selected: cur?.origin === 'pack' ? cur.path : null, loadingSound: null, message: { tone: 'error', text } });
    return 'failed';
  }

  /** Changes retouches; the file is converted again. */
  setRetouch(change: Partial<Retouch>): void {
    if (!this.state.current) return;
    void this.convertWith({ ...this.state, retouch: { ...this.state.retouch, ...change } });
  }

  /** Changes the entry (folder, file name, slider); nothing is converted again. */
  setEntry(change: Partial<Entry>): void {
    this.set({ ...this.state, entry: { ...this.state.entry, ...change } });
  }

  setCategory(category: Category): void {
    this.setEntry({ category });
  }

  /**
   * Writes `next` with the start of its conversion in the same step (the sound, its retouches and what
   * is heard always agree), then encodes; the newest conversion wins.
   */
  private convertWith(next: SoundsState): Promise<Outcome> {
    this.renderCtl = SoundsStore.renew(this.renderCtl);
    const signal = this.renderCtl.signal;
    const cur = next.current;
    if (!cur) { this.set({ ...next, render: { status: 'none' } }); return Promise.resolve('failed'); }
    const problem = retouchProblem(next.retouch, cur.samples.length / SAMPLE_RATE);
    if (problem) { this.set({ ...next, render: { status: 'refused', problem } }); return Promise.resolve('failed'); }
    if (cur.accepted && isNeutral(next.retouch)) { this.set({ ...next, render: { status: 'same', samples: cur.samples } }); return Promise.resolve('done'); }
    const samples = processSound(cur.samples, SAMPLE_RATE, next.retouch);
    if (samples.length === 0) { this.set({ ...next, render: { status: 'refused', problem: WORDS.muted } }); return Promise.resolve('failed'); }
    this.set({ ...next, render: { status: 'working', samples } });
    return this.encode(samples, signal);
  }

  private async encode(samples: Float32Array, signal: AbortSignal): Promise<Outcome> {
    try {
      const ogg = await this.deps.encode(samples, SAMPLE_RATE, signal);
      if (stale(signal)) return 'superseded';
      const check = checkPackOgg(ogg);
      const refusal = check.problems[0];
      if (refusal !== undefined) { this.set({ ...this.state, render: { status: 'refused', problem: WORDS.outputRefused(refusal), samples } }); return 'failed'; }
      this.set({ ...this.state, render: { status: 'done', samples, ogg } });
      return 'done';
    } catch (e) {
      if (stale(signal) || isAbort(e)) return 'superseded';
      this.set({ ...this.state, render: { status: 'refused', problem: WORDS.encodeFailed(detail(e)), samples } });
      return 'failed';
    }
  }

  /** Hands the converted file over as a download named after the entry. */
  download(): void {
    const s = this.state;
    if (s.render.status !== 'done') return;
    const check = entryCheck(s);
    const where = check.path ?? `${suggestName(s.current?.name ?? 'son')}.ogg`;
    const name = where.split('/').pop() ?? where;
    this.deps.save(s.render.ogg, name, 'audio/ogg');
    this.set({ ...this.state, message: { tone: 'ok', text: WORDS.downloaded(name, where) } });
  }

  /** Copies a text (the play name, the pack.json line) and says whether it worked. */
  async copy(text: string): Promise<void> {
    try {
      await this.deps.copy(text);
      this.set({ ...this.state, message: { tone: 'ok', text: WORDS.copied } });
    } catch {
      this.set({ ...this.state, message: { tone: 'error', text: WORDS.copyFailed } });
    }
  }

  /** The pack.json line of the entry, null while a name is refused. */
  settingText(): string | null {
    const check = entryCheck(this.state);
    return check.id === null ? null : settingLine(check.id, this.state.entry.category);
  }
}

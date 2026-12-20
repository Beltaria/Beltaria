// The sounds store's synchronization story (see store.ts): newest folder read, newest sound load and
// newest conversion win; a folder change cancels what came from the previous folder; an import stays.
// Example tests with a gated decoder and encoder finishing out of order, the import boundary, then a
// property test over random action orders.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMemorySource } from '../../src/pack/memory-source';
import type { PackSource } from '../../src/pack/source';
import { IMPORT_DEFAULT, NEUTRAL, SAMPLE_RATE } from '../../src/rules/sounds/dsp';
import { scanOgg } from '../../src/rules/sounds/ogg';
import { IMPORT_LIMITS, readWav, sniff } from '../../src/rules/sounds/probe';
import { vorbisFile, wavFile } from '../../src/rules/testing/sound-fixtures';
import { entryCheck, heard, SoundsStore, type SoundFile, type SoundsDeps, type SoundsState } from './store';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });
/** Samples per decoded sound: 0.1 s. */
const N = SAMPLE_RATE / 10;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

/** The tag a test file carries: the stream serial of an Ogg file, the rate above 8000 of a WAV file. */
function tagOf(bytes: Uint8Array): number {
  if (sniff(bytes) === 'ogg') return scanOgg(bytes).first?.serial ?? -1;
  const wav = readWav(bytes);
  return typeof wav === 'string' ? -1 : wav.rate - 8000;
}

/** The tag carried by samples: their count above N (no retouch of these tests changes a length). */
const sampleTag = (s: Float32Array | null): number | null => (s && s.length > 0 ? s.length - N : null);
const decoded = (tag: number): Float32Array => new Float32Array(N + tag).fill(tag === 0 ? 0 : 0.5);

/**
 * A decoder and an encoder whose calls can be held (Deferred pattern): each tag has a FIFO of gates and
 * a call of that tag waits on the next one. A decoded sound is N + tag samples (silent for tag 0); the
 * encoder writes an Ogg Vorbis header whose serial is the tag of the samples. Tags 90 and above fail.
 */
function gated() {
  const queues = new Map<string, (Promise<void> | undefined)[]>();
  const queue = (key: string): (Promise<void> | undefined)[] => {
    let q = queues.get(key);
    if (!q) { q = []; queues.set(key, q); }
    return q;
  };
  const saved: { name: string; bytes: Uint8Array }[] = [];
  const copied: string[] = [];
  let copyFails = false;
  const deps: SoundsDeps = {
    decode: async (bytes) => {
      const tag = tagOf(bytes);
      await queue(`d${String(tag)}`).shift();
      if (tag >= 90) throw new Error('decode failed');
      return [decoded(tag), decoded(tag)];
    },
    encode: async (samples) => {
      const tag = sampleTag(samples) ?? 0;
      await queue(`e${String(tag)}`).shift();
      return vorbisFile(1, SAMPLE_RATE, samples.length, { serial: tag });
    },
    save: (bytes, name) => { saved.push({ name, bytes }); },
    copy: (text) => { if (copyFails) return Promise.reject(new Error('denied')); copied.push(text); return Promise.resolve(); },
  };
  return {
    deps, saved, copied,
    failCopy: () => { copyFails = true; },
    hold: (kind: 'd' | 'e', tag: number): (() => void) => { const d = deferred(); queue(kind + String(tag)).push(d.promise); return d.resolve; },
    pass: (kind: 'd' | 'e', tag: number): void => { queue(kind + String(tag)).push(undefined); },
  };
}

/** A folder holding sounds a.ogg and b/c.ogg tagged 10k+1 and 10k+2; its pack.json read waits on `gate`. */
function folder(name: string, k: number, gate?: Promise<void>): PackSource {
  return createMemorySource(name, [
    { path: 'pack-src/pack.json', read: async () => { await gate; return enc(JSON.stringify({ sounds: { 'b.c': { category: 'hostile' } } })); } },
    { path: 'pack-src/sounds/a.ogg', read: () => Promise.resolve(vorbisFile(1, 44_100, N, { serial: 10 * k + 1 })) },
    { path: 'pack-src/sounds/b/c.ogg', read: () => Promise.resolve(vorbisFile(1, 44_100, N, { serial: 10 * k + 2 })) },
  ]);
}

const wavOf = (tag: number): Uint8Array => wavFile([new Float32Array(800).fill(0.5)], 8000 + tag);
const soundFile = (name: string, bytes: Uint8Array, size = bytes.length): SoundFile & { reads: number } => {
  const f = { name, size, reads: 0, read: () => { f.reads++; return Promise.resolve(bytes); } };
  return f;
};

const paths = (s: SoundsState): string[] | null => s.listing?.sounds.map((x) => x.path) ?? null;

describe('SoundsStore: folder reads', () => {
  it('lists the folder once per source; "Relire" reads it again', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const src = folder('F', 1);
    await store.loadPack(src);
    const s = store.getState();
    expect(s.packRead).toEqual({ name: 'F', status: 'done' });
    expect(paths(s)).toEqual(['a.ogg', 'b/c.ogg']);
    expect(s.listing?.sounds[1]?.category).toBe('hostile');
    await store.loadPack(src);
    expect(store.getState().listing).toBe(s.listing);
    await store.loadPack(src, true);
    expect(store.getState().listing).not.toBe(s.listing);
  });

  it('a newer folder read cancels an older one still running', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const slow = deferred();
    const a = store.loadPack(folder('A', 1, slow.promise));
    const b = store.loadPack(folder('B', 2));
    expect(await b).toBe('done');
    slow.resolve();
    expect(await a).toBe('superseded');
    expect(store.getState().packRead).toEqual({ name: 'B', status: 'done' });
  });

  it('closing the folder during its read leaves nothing of it', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const slow = deferred();
    const src = folder('A', 1, slow.promise);
    const a = store.loadPack(src);
    expect(store.getState().packRead?.status).toBe('reading');
    store.followPack(null);
    slow.resolve();
    expect(await a).toBe('superseded');
    expect(store.getState().listing).toBeNull();
    expect(store.getState().packRead).toBeNull();
  });

  it('a read that throws says so under the folder name', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const broken: PackSource = { ...folder('X', 1), list: () => Promise.reject(new Error('gone')) };
    expect(await store.loadPack(broken)).toBe('failed');
    expect(store.getState().packRead).toEqual({ name: 'X', status: 'failed', error: 'gone' });
  });
});

describe('SoundsStore: sound loads, the newest wins', () => {
  it('a slow select(A) that lands after a fast select(B) is dropped', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.loadPack(folder('F', 1));
    const release = g.hold('d', 11);
    const a = store.select('a.ogg');
    await settle();
    expect(await store.select('b/c.ogg')).toBe('done');
    release();
    expect(await a).toBe('superseded');
    await settle();
    const s = store.getState();
    expect(s.selected).toBe('b/c.ogg');
    expect(sampleTag(s.current?.samples ?? null)).toBe(12);
    expect(s.entry).toEqual({ folder: 'b', file: 'c', category: 'hostile' });
    expect(s.render.status).toBe('same');
  });

  it('a slow import dropped by a newer select never lands, and the reverse', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.loadPack(folder('F', 1));
    let release = g.hold('d', 50);
    const imp = store.importFile(soundFile('cri.wav', wavOf(50)));
    await settle();
    await store.select('a.ogg');
    release();
    expect(await imp).toBe('superseded');
    expect(store.getState().current?.origin).toBe('pack');

    release = g.hold('d', 12);
    const sel = store.select('b/c.ogg');
    await settle();
    g.pass('e', 51);
    expect(await store.importFile(soundFile('Cri Fort.wav', wavOf(51)))).toBe('done');
    release();
    expect(await sel).toBe('superseded');
    await settle();
    const s = store.getState();
    expect(s.current?.origin).toBe('import');
    expect(s.selected).toBeNull();
    expect(s.entry.file).toBe('cri_fort');
    expect(s.retouch).toEqual(IMPORT_DEFAULT);
  });

  it('a folder change cancels a pack sound being loaded and drops the pack sound, but keeps an import', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const f = folder('F', 1);
    await store.loadPack(f);
    const release = g.hold('d', 11);
    const sel = store.select('a.ogg');
    await settle();
    store.followPack(folder('G', 2));
    release();
    expect(await sel).toBe('superseded');
    expect(store.getState().current).toBeNull();
    expect(store.getState().loadingSound).toBeNull();

    await store.loadPack(f);
    await store.select('a.ogg');
    expect(store.getState().current?.origin).toBe('pack');
    store.closePack();
    expect(store.getState().current).toBeNull();

    await store.importFile(soundFile('x.wav', wavOf(52)));
    await settle();
    store.followPack(null);
    expect(store.getState().current?.origin).toBe('import');
  });

  it('an import on screen stays when the folder changes while a pack sound is still loading', async () => {
    // Shrunk counterexample of the random-orders property (seed 738454857): import 50, open F1, select
    // a.ogg slowly, then open another folder before the pack sound lands.
    const g = gated();
    const store = new SoundsStore(g.deps);
    g.pass('d', 50); g.pass('e', 50);
    await store.importFile(soundFile('s50.wav', wavOf(50)));
    await settle();
    const f = folder('F1', 1);
    store.followPack(f);
    await store.loadPack(f);
    const release = g.hold('d', 11);
    g.pass('e', 11);
    const sel = store.select('a.ogg');
    await settle();
    store.followPack(folder('F1s', 1));
    void store.loadPack(folder('F1s', 1));
    release();
    expect(await sel).toBe('superseded');
    expect(sampleTag(store.getState().current?.samples ?? null)).toBe(50);
    expect(store.getState().current?.origin).toBe('import');
    expect(store.getState().loadingSound).toBeNull();
  });
});

describe('SoundsStore: conversions, the newest wins', () => {
  it('an older encoder result that finishes later is dropped', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.loadPack(folder('F', 1));
    await store.select('a.ogg');
    const first = g.hold('e', 11);
    store.setRetouch({ fadeOut: 0.01 });
    expect(store.getState().render.status).toBe('working');
    g.pass('e', 11);
    store.setRetouch({ fadeOut: 0.02 });
    await settle();
    first();
    await settle();
    const s = store.getState();
    expect(s.render.status).toBe('done');
    expect(s.retouch.fadeOut).toBe(0.02);
    // The fade of 0.02 s (882 samples), not 0.01 s (441): 800 samples from the end is already fading.
    const samples = heard(s);
    expect(samples?.[samples.length - 800]).toBeCloseTo(0.5 * (881 - 82) / 882, 3);
  });

  it('refuses retouches that take the whole sound, and a sound that ends up muted', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.loadPack(folder('F', 1));
    await store.select('a.ogg');
    store.setRetouch({ trimStart: 0.06, trimEnd: 0.06 });
    expect(store.getState().render).toMatchObject({ status: 'refused', problem: expect.stringContaining('prennent tout le son') as string });
    store.setRetouch({ trimStart: Number.NaN, trimEnd: 0 });
    expect(store.getState().render).toMatchObject({ status: 'refused', problem: expect.stringContaining('Couper le début') as string });
    // Tag 0: silence, which the silence removal empties.
    g.pass('d', 0);
    await store.importFile(soundFile('vide.wav', wavOf(0)));
    expect(store.getState().render).toMatchObject({ status: 'refused', problem: expect.stringContaining('muet') as string });
  });

  it('a pack sound with no retouch keeps its file; the download takes the entry name', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.loadPack(folder('F', 1));
    await store.select('b/c.ogg');
    store.download();
    expect(g.saved).toEqual([]);
    g.pass('e', 12);
    store.setRetouch({ normalise: true });
    await settle();
    store.setEntry({ folder: 'gob', file: 'roar' });
    store.download();
    expect(g.saved.map((x) => x.name)).toEqual(['roar.ogg']);
    expect(store.getState().message?.text).toBe('roar.ogg téléchargé : posez-le dans sounds/gob/roar.ogg du pack.');
    expect(store.settingText()).toBe('"sounds": { "gob.roar": { "category": "hostile" } }');
    store.setEntry({ file: 'Roar' });
    expect(store.settingText()).toBeNull();
    expect(entryCheck(store.getState()).problems[0]).toContain('minuscules');
  });

  it('copy says whether it worked', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.copy('beltaria.a');
    expect(g.copied).toEqual(['beltaria.a']);
    expect(store.getState().message).toEqual({ tone: 'ok', text: 'Copié.' });
    g.failCopy();
    await store.copy('x');
    expect(store.getState().message?.tone).toBe('error');
  });
});

describe('SoundsStore: the import boundary', () => {
  it('refuses by name and size before reading a byte', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const big = soundFile('gros.wav', new Uint8Array(4), IMPORT_LIMITS.maxBytes + 1);
    expect(await store.importFile(big)).toBe('failed');
    expect(big.reads).toBe(0);
    expect(store.getState().message?.text).toContain('« gros.wav »');
    const flac = soundFile('a.flac', new Uint8Array(4));
    await store.importFile(flac);
    expect(flac.reads).toBe(0);
    expect(store.getState().message?.text).toBe('« a.flac » : seuls les fichiers .ogg, .mp3 et .wav sont acceptés.');
  });

  it('refuses unknown content and too long files before decoding, and says when decoding fails', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.importFile(soundFile('faux.mp3', enc('hello')));
    expect(store.getState().message?.text).toBe("« faux.mp3 » : ni Ogg, ni MP3, ni WAV d'après son contenu.");
    await store.importFile(soundFile('long.ogg', vorbisFile(1, 8000, 8000 * 400, { serial: 1 })));
    expect(store.getState().message?.text).toContain('au-delà de la limite de 300 s');
    g.pass('d', 95);
    await store.importFile(soundFile('casse.wav', wavOf(95)));
    expect(store.getState().message?.text).toContain('« casse.wav » : le navigateur ne sait pas décoder');
    expect(store.getState().current).toBeNull();
    expect(store.getState().loadingSound).toBeNull();
  });

  it('a file that fails to read is named in the message', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    await store.importFile({ name: 'a.wav', size: 10, read: () => Promise.reject(new Error('NotReadableError')) });
    expect(store.getState().message?.text).toBe('« a.wav » : lecture impossible, NotReadableError');
  });

  it('a load that fails while the sound on screen converts leaves that conversion to finish', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    g.pass('d', 40);
    const release = g.hold('e', 40);
    await store.importFile(soundFile('a.wav', wavOf(40)));
    expect(store.getState().render.status).toBe('working');
    await store.importFile(soundFile('notes.txt', enc('x')));
    g.pass('d', 95);
    await store.importFile(soundFile('casse.wav', wavOf(95)));
    release();
    await settle();
    const s = store.getState();
    expect(s.current?.name).toBe('a.wav');
    expect(s.render.status).toBe('done');
    expect(s.message?.text).toContain('« casse.wav » : le navigateur ne sait pas décoder');
  });

  it('a failed select gives the highlight back to the sound on screen', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    const src = createMemorySource('F', [
      { path: 'pack-src/sounds/a.ogg', read: () => Promise.resolve(vorbisFile(1, 44_100, N, { serial: 11 })) },
      { path: 'pack-src/sounds/z.ogg', read: () => Promise.resolve(vorbisFile(1, 44_100, N, { serial: 95 })) },
    ]);
    store.followPack(src);
    await store.loadPack(src);
    g.pass('d', 11);
    g.pass('e', 11);
    await store.select('a.ogg');
    g.pass('d', 95);
    expect(await store.select('z.ogg')).toBe('failed');
    expect(store.getState().selected).toBe('a.ogg');
    expect(store.getState().current?.path).toBe('a.ogg');
  });

  it('a pack file that is not Ogg Vorbis is bounded before decoding, as an import is', async () => {
    const g = gated();
    let decodes = 0;
    const store = new SoundsStore({ ...g.deps, decode: (b, s) => { decodes++; return g.deps.decode(b, s); } });
    const src = createMemorySource('F', [
      { path: 'pack-src/sounds/long.ogg', read: () => Promise.resolve(wavFile([new Float32Array(8000 * 301)], 8000)) },
    ]);
    store.followPack(src);
    await store.loadPack(src);
    expect(await store.select('long.ogg')).toBe('failed');
    expect(store.getState().message?.text).toBe('« long.ogg » : 301 s, au-delà de la limite de 300 s.');
    expect(decodes).toBe(0);
    expect(store.getState().current).toBeNull();
  });

  it('every sound that lands gets a new loadId, even the same file again', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    g.pass('d', 40); g.pass('e', 40); g.pass('d', 40); g.pass('e', 40);
    const f = soundFile('a.wav', wavOf(40));
    await store.importFile(f);
    const first = store.getState().loadId;
    await store.importFile(f);
    expect(store.getState().loadId).toBe(first + 1);
  });

  it('a decoded sound longer than the limit is refused even when its header claimed less', async () => {
    const g = gated();
    const long: SoundsDeps = { ...g.deps, decode: () => Promise.resolve([new Float32Array(SAMPLE_RATE * (IMPORT_LIMITS.maxSeconds + 1))]) };
    const store = new SoundsStore(long);
    expect(await store.importFile(soundFile('court.wav', wavOf(1)))).toBe('failed');
    expect(store.getState().message?.text).toBe('« court.wav » : 301 s, au-delà de la limite de 300 s.');
    expect(store.getState().current).toBeNull();
  });

  it('an import converts with the pack defaults and downmixes', async () => {
    const g = gated();
    const store = new SoundsStore(g.deps);
    g.pass('d', 40);
    g.pass('e', 40);
    await store.importFile(soundFile('voix.wav', wavOf(40)));
    await settle();
    const s = store.getState();
    expect(s.current?.source).toEqual({ format: 'WAV', channels: 1, rate: 8040 });
    expect(s.render.status).toBe('done');
    expect(s.retouch).toEqual(IMPORT_DEFAULT);
    expect(s.retouch).not.toEqual(NEUTRAL);
  });
});

type Action =
  | { readonly kind: 'open'; readonly folder: number; readonly slow: boolean }
  | { readonly kind: 'close' }
  | { readonly kind: 'reread' }
  | { readonly kind: 'remount' }
  | { readonly kind: 'select'; readonly which: number; readonly slow: boolean }
  | { readonly kind: 'import'; readonly tag: number; readonly slow: boolean }
  | { readonly kind: 'badImport'; readonly refused: boolean; readonly slow: boolean }
  | { readonly kind: 'retouch'; readonly fade: number; readonly slow: boolean }
  | { readonly kind: 'release' }
  | { readonly kind: 'settle' };

const action: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ kind: fc.constant('open' as const), folder: fc.integer({ min: 1, max: 3 }), slow: fc.boolean() }),
  fc.constant({ kind: 'close' as const }),
  fc.constant({ kind: 'reread' as const }),
  fc.constant({ kind: 'remount' as const }),
  fc.record({ kind: fc.constant('select' as const), which: fc.integer({ min: 0, max: 1 }), slow: fc.boolean() }),
  fc.record({ kind: fc.constant('import' as const), tag: fc.integer({ min: 50, max: 52 }), slow: fc.boolean() }),
  // A load that fails: a file refused by its name before reading, or one the decoder cannot read.
  fc.record({ kind: fc.constant('badImport' as const), refused: fc.boolean(), slow: fc.boolean() }),
  fc.record({ kind: fc.constant('retouch' as const), fade: fc.integer({ min: 0, max: 4 }), slow: fc.boolean() }),
  fc.constant({ kind: 'release' as const }),
  fc.constant({ kind: 'settle' as const }),
);

describe('SoundsStore under random action orders', () => {
  it('ends with the newest folder, sound and retouch, and never shows an older result', async () => {
    await fc.assert(fc.property(fc.array(action, { maxLength: 25 }), async (actions) => {
      const g = gated();
      const store = new SoundsStore(g.deps);
      const gates: (() => void)[] = [];
      const sources = new Map<string, { src: PackSource; k: number }>();
      let open: { src: PackSource; k: number } | null = null;
      let expectedFolder: number | null = null; // k of the folder whose list must show
      // Tag of the sound that must be current; 'any' after a failed load, which keeps whichever sound
      // had landed when it began (an older load still running is cancelled by it).
      let expectedSound: number | null | 'any' = null;
      let expectedFade = 0;
      const imported = new Set<number>(); // tags of every import issued
      const importFade = new Map<number, number>(); // fade last set while that import was the expected sound
      const slowOrNot = (kind: 'd' | 'e', tag: number, slow: boolean): void => {
        if (slow) gates.push(g.hold(kind, tag));
        else g.pass(kind, tag);
      };
      /** A load that replaced the folder's state drops the pack sound expected. */
      const folderStep = (run: () => unknown): void => {
        const before = store.getState().packRead;
        void run();
        if (store.getState().packRead !== before && typeof expectedSound === 'number' && expectedSound < 50) {
          // A pack sound that landed is dropped; one still loading is cancelled and the imported sound
          // already on screen stays. So what is left is nothing, or an import issued earlier.
          const left = sampleTag(store.getState().current?.samples ?? null);
          expect(left === null || imported.has(left)).toBe(true);
          expectedSound = left;
          if (left === null) expectedFade = 0;
          else expectedFade = importFade.get(left) ?? 0;
        }
      };
      const check = (s: SoundsState): void => {
        // The list shown is the read folder's, only once read, under its name.
        if (s.listing) expect(s.packRead?.status).toBe('done');
        if (s.packRead?.status === 'reading') expect(s.listing).toBeNull();
        // What is heard always belongs to the current sound.
        const cur = sampleTag(s.current?.samples ?? null);
        const h = sampleTag(heard(s));
        if (h !== null && cur !== null && s.current && s.current.samples.length > 0) expect(h).toBe(cur);
        if (s.render.status === 'done') expect(scanOgg(s.render.ogg).first?.serial).toBe(cur);
        // A pack sound on screen comes from the listed folder.
        if (s.current?.origin === 'pack') expect(s.listing).not.toBeNull();
      };
      store.subscribe(check);
      for (const a of actions) {
        if (a.kind === 'open') {
          const name = `F${String(a.folder)}${a.slow ? 's' : ''}`;
          let entry = sources.get(name);
          if (!entry) {
            const d = a.slow ? deferred() : null;
            if (d) gates.push(d.resolve);
            entry = { src: folder(name, a.folder, d?.promise), k: a.folder };
            sources.set(name, entry);
          }
          if (entry !== open) {
            open = entry;
            const src = entry.src;
            folderStep(() => { store.followPack(src); });
            expectedFolder = entry.k;
            folderStep(() => store.loadPack(src));
          }
        } else if (a.kind === 'close') {
          if (open) { open = null; expectedFolder = null; folderStep(() => { store.followPack(null); }); }
        } else if (a.kind === 'reread') {
          if (open) { const src = open.src; folderStep(() => store.loadPack(src, true)); }
        } else if (a.kind === 'remount') {
          if (open) { const src = open.src; folderStep(() => store.loadPack(src)); }
        } else if (a.kind === 'select') {
          const s = store.getState();
          const listed = s.listing?.sounds[a.which];
          if (listed && open && s.packRead?.status === 'done') {
            const tag = 10 * open.k + 1 + a.which;
            slowOrNot('d', tag, a.slow);
            g.pass('e', tag);
            expectedSound = tag;
            expectedFade = 0;
            void store.select(listed.path);
          }
        } else if (a.kind === 'import') {
          slowOrNot('d', a.tag, a.slow);
          g.pass('e', a.tag);
          expectedSound = a.tag;
          expectedFade = 0;
          imported.add(a.tag);
          importFade.set(a.tag, 0);
          void store.importFile(soundFile(`s${String(a.tag)}.wav`, wavOf(a.tag)));
        } else if (a.kind === 'badImport') {
          if (!a.refused) slowOrNot('d', 95, a.slow);
          expectedSound = 'any';
          void store.importFile(a.refused ? soundFile('notes.txt', enc('x')) : soundFile('casse.wav', wavOf(95)));
        } else if (a.kind === 'retouch') {
          const s = store.getState();
          if (s.current && s.loadingSound === null && typeof expectedSound === 'number' && expectedSound === sampleTag(s.current.samples)) {
            slowOrNot('e', expectedSound, a.slow);
            expectedFade = a.fade / 100;
            if (imported.has(expectedSound)) importFade.set(expectedSound, expectedFade);
            store.setRetouch({ fadeOut: expectedFade });
          }
        } else if (a.kind === 'release') {
          gates.shift()?.();
        } else {
          await settle();
        }
        check(store.getState());
      }
      for (const release of gates) release();
      for (let i = 0; i < 4; i++) await settle();
      // Encodes started by the last conversions were let through above; free any still waiting.
      const s = store.getState();
      check(s);
      expect(s.loadingSound).toBeNull();
      if (expectedFolder === null) expect(s.listing).toBeNull();
      else expect(s.packRead).toEqual({ name: expect.stringMatching(new RegExp(`^F${String(expectedFolder)}s?$`)) as string, status: 'done' });
      if (expectedSound !== 'any') expect(sampleTag(s.current?.samples ?? null)).toBe(expectedSound);
      if (s.current) {
        if (expectedSound !== 'any') expect(s.retouch.fadeOut).toBe(expectedFade);
        // Whatever loads failed meanwhile, the sound on screen always ends converted (never stuck).
        expect(['same', 'done']).toContain(s.render.status);
      }
    }), { numRuns: 150 });
  }, 60_000);
});

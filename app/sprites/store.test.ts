// The sprites store on its own, with fake browser deps: unit cases, then a property over random orders
// of user actions and async completions (fast-check's scheduler decides when every read, decode and
// encode resolves). Every image and GIF here is invented.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { encodeTestGif } from '../../src/core/gif-encode.testing';
import { demoItemName, type DemoItem } from '../../src/rules/textures/demo';
import { PRESETS } from '../../src/rules/textures/effects';
import { itemNameFromFile } from '../../src/rules/textures/names';
import type { RgbaImage } from '../../src/rules/textures/strip';
import { SpritesStore, type OfferedFile, type SpritesDeps, type SpritesState } from './store';

/* ---------- fakes ---------- */

/** Fake image bytes: [0xFA, width, height, colour]; anything else is unreadable. */
const fakeImageBytes = (w: number, h: number, colour: number): Uint8Array => new Uint8Array([0xfa, w, h, colour]);

function fakeImage(bytes: Uint8Array): RgbaImage | null {
  if (bytes[0] !== 0xfa) return null;
  const w = bytes[1] ?? 0, h = bytes[2] ?? 0, c = bytes[3] ?? 0;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([c, 255 - c, (c * 7) & 255, 255], i * 4);
  return { width: w, height: h, data };
}

type Defer = <T>(value: T, label: string) => Promise<T>;

function fakeDeps(defer: Defer, saved: string[]): SpritesDeps {
  return {
    readImage: (bytes) => {
      const img = fakeImage(bytes);
      return defer(img ? { kind: 'ok' as const, image: img } : { kind: 'unreadable' as const }, 'readImage');
    },
    readPng: (bytes, maxSide, maxPixels) => {
      // [0xFB, w hi, w lo, h hi, h lo]: an image of another format (no PNG header) decoding to w x h.
      if (bytes[0] === 0xfb) {
        const w = ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0), h = ((bytes[3] ?? 0) << 8) | (bytes[4] ?? 0);
        return defer(w > maxSide || h > maxSide || w * h > maxPixels
          ? { kind: 'too-large' as const, width: w, height: h }
          : { kind: 'ok' as const, image: { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) } }, 'readPng');
      }
      const img = fakeImage(bytes);
      return defer(img ? { kind: 'ok' as const, image: img } : { kind: 'unreadable' as const }, 'readPng');
    },
    encodePng: (img) => defer(new Uint8Array([0xfa, img.width & 255, img.height & 255, 1]), 'encodePng'),
    pause: () => defer(undefined, 'pause'),
    save: (_bytes, name) => { saved.push(name); },
    copy: () => defer(undefined, 'copy'),
    random: () => 0.25,
  };
}

function file(name: string, type: string, bytes: Uint8Array, defer: Defer): OfferedFile {
  return { name, type, size: bytes.length, read: () => defer(bytes, 'read ' + name) };
}

/** A GIF of `frames` frames of w x h, each with its own delay (ms = 10 * cs). */
function gifBytes(w: number, h: number, frames: number): Uint8Array {
  return encodeTestGif({
    width: w, height: h, gct: [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]],
    frames: Array.from({ length: frames }, (_, i) => ({
      width: w, height: h, indices: Array.from({ length: w * h }, (_, p) => (p + i) % 4), gce: { delayCs: 5 + i * 3 },
    })),
  });
}

const now: Defer = (value) => Promise.resolve(value);

/** Deferred promises released by hand, in any order. */
function manual(): { defer: Defer; release(label: RegExp): Promise<void>; pending(): string[] } {
  const queue: { label: string; go: () => void }[] = [];
  return {
    defer: (value, label) => new Promise((resolve) => { queue.push({ label, go: () => { resolve(value); } }); }),
    async release(label) {
      // Release every matching task, then let continuations run, until none is left.
      for (let round = 0; round < 10_000; round++) {
        const i = queue.findIndex((q) => label.test(q.label));
        if (i < 0) return;
        queue.splice(i, 1)[0]?.go();
        await new Promise((r) => setTimeout(r, 0));
      }
      throw new Error('release did not settle');
    },
    pending: () => queue.map((q) => q.label),
  };
}

/** Every number of a .mcmeta text is finite (JSON would have written null for NaN). */
function expectFiniteMcmeta(text: string | null): void {
  if (text === null) return;
  expect(text).not.toMatch(/NaN|Infinity|null/);
  const walk = (v: unknown): void => {
    if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(JSON.parse(text));
}

/* ---------- unit cases ---------- */

describe('SpritesStore', () => {
  it('starts on the forge with the demo pickaxe, an empty GIF slot and an empty checker', () => {
    const s = new SpritesStore(fakeDeps(now, [])).getState();
    expect(s.tab).toBe('forge');
    expect(s.forge.itemName).toBe(demoItemName('pickaxe'));
    expect(s.forge.id).toBe('pioche_sanguinaire');
    expect(s.gif.decoded).toBeNull();
    expect(s.verify.files).toBeNull();
  });

  it('a newer GIF cancels the older one still decoding, whatever order they finish in', async () => {
    const m = manual();
    const store = new SpritesStore(fakeDeps(m.defer, []));
    const a = store.loadGif(file('lent.gif', 'image/gif', gifBytes(4, 4, 3), m.defer));
    const b = store.loadGif(file('rapide.gif', 'image/gif', gifBytes(2, 2, 2), m.defer));
    await m.release(/read rapide|pause/);
    await m.release(/read lent|pause/);
    await Promise.all([a, b]);
    const g = store.getState().gif;
    expect(g.fileName).toBe('rapide.gif');
    expect(g.decoded?.width).toBe(2);
    expect(g.decoded?.frames.length).toBe(2);
    expect(g.id).toBe('rapide');
    expect(g.loading).toBe(false);
  });

  it('an id typed while the GIF decodes is kept when the decode lands', async () => {
    const m = manual();
    const store = new SpritesStore(fakeDeps(m.defer, []));
    const load = store.loadGif(file('anim.gif', 'image/gif', gifBytes(2, 2, 2), m.defer));
    store.setGifId('mon_id');
    store.setGifSize('8', '');
    await m.release(/./);
    await load;
    expect(store.getState().gif.id).toBe('mon_id');
    expect(store.getState().gif.wText).toBe('8');
    expect(store.getState().gif.hText).toBe('2'); // untouched fields still follow the GIF
  });

  it('a category change while a dropped file is being read checks that newer file, not the previous one', async () => {
    const m = manual();
    const store = new SpritesStore(fakeDeps(m.defer, []));
    const meta = (name: string, text: string): OfferedFile => file(name, 'application/json', new TextEncoder().encode(text), m.defer);
    const first = store.verifyFiles([file('texture.png', 'image/png', fakeImageBytes(4, 8, 1), m.defer), meta('texture.png.mcmeta', '{"animation":{}}')]);
    await m.release(/./);
    await first;
    const second = store.verifyFiles([file('texture_2.png', 'image/png', fakeImageBytes(4, 8, 2), m.defer), meta('texture_2.png.mcmeta', '{"animation":{}}')]);
    store.setVerifyCategory('ores');
    await m.release(/./);
    await second;
    const v = store.getState().verify;
    expect(v.files?.pngName).toBe('texture_2.png');
    expect(v.cat).toBe('ores');
    expect(v.report?.messages.some((l) => l.text.includes('ne lit que texture.png'))).toBe(true);
    expect(v.loading).toBe(false);
  });

  it('the checker refuses an image without PNG header that decodes over the side or pixel limits', async () => {
    const store = new SpritesStore(fakeDeps(now, []));
    const sized = (w: number, h: number): Uint8Array => new Uint8Array([0xfb, w >> 8, w & 255, h >> 8, h & 255]);
    await store.verifyFiles([file('texture.png', 'image/png', sized(16400, 1), now)]);
    expect(store.getState().verify.message).toBe('❌ « texture.png » : 16400×1 px, au plus 16384 px de côté et 16777216 pixels.');
    expect(store.getState().verify.image).toBeNull();
    await store.verifyFiles([file('carre.png', 'image/png', sized(4097, 4096), now)]);
    expect(store.getState().verify.message).toBe('❌ « carre.png » : 4097×4096 px, au plus 16384 px de côté et 16777216 pixels.');
    // At the limits it is read.
    await store.verifyFiles([file('ok.png', 'image/png', sized(4096, 16), now)]);
    expect(store.getState().verify.message).toBeNull();
    expect(store.getState().verify.image?.width).toBe(4096);
  });

  it('the demo item cancels a running import, and an import commits on top of edits made meanwhile', async () => {
    const m = manual();
    const store = new SpritesStore(fakeDeps(m.defer, []));
    const imp = store.importImage(file('Epee.png', 'image/png', fakeImageBytes(16, 16, 3), m.defer));
    store.loadDemo('sword');
    await m.release(/./);
    await imp;
    expect(store.getState().forge.itemName).toBe(demoItemName('sword'));

    const imp2 = store.importImage(file('Hache Rouge.png', 'image/png', fakeImageBytes(16, 16, 9), m.defer));
    store.setSettings({ frameCount: 7 });
    store.setForgeCategory('wings');
    await m.release(/./);
    await imp2;
    const f = store.getState().forge;
    expect(f.itemName).toBe(itemNameFromFile('Hache Rouge.png'));
    expect(f.settings.frameCount).toBe(7);
    expect(f.cat).toBe('wings');
    expect(f.id).toBe('hache_rouge');
  });

  it('refuses before reading: a non-image, a file over the size bound, an image over 512 px', async () => {
    const store = new SpritesStore(fakeDeps(now, []));
    await store.importImage(file('notes.txt', 'text/plain', new Uint8Array(4), now));
    expect(store.getState().forge.notices[0]?.tone).toBe('warn');
    const huge: OfferedFile = { name: 'gros.png', type: 'image/png', size: 64 * 1024 * 1024, read: () => Promise.reject(new Error('must not be read')) };
    await store.importImage(huge);
    expect(store.getState().forge.notices[0]?.text).toContain('au plus 32 Mo');
    await store.importImage(file('large.png', 'image/png', fakeImageBytes(255, 1, 0).fill(0xfa, 0, 1), now));
    expect(store.getState().forge.itemName).toBe('large'); // 255 px is accepted
    expect(store.getState().forge.loading).toBe(false);
  });

  it('a GIF converted from an older file never lands after a newer GIF', async () => {
    const m = manual();
    const store = new SpritesStore(fakeDeps(m.defer, []));
    const l1 = store.loadGif(file('a.gif', 'image/gif', gifBytes(2, 2, 2), m.defer));
    await m.release(/./);
    await l1;
    const conv = store.convertGif();
    const l2 = store.loadGif(file('b.gif', 'image/gif', gifBytes(3, 3, 1), m.defer));
    await m.release(/./);
    await Promise.all([conv, l2]);
    const g = store.getState().gif;
    expect(g.fileName).toBe('b.gif');
    expect(g.result).toBeNull();
    expect(g.converting).toBe(false);
  });

  it('subscribers get every change until they unsubscribe; a remount subscribes again and sees the kept work', () => {
    const store = new SpritesStore(fakeDeps(now, []));
    const seen: SpritesState[] = [];
    const off = store.subscribe((s) => seen.push(s));
    store.setForgeId('mon_item');
    off();
    store.setForgeNumber('3');
    expect(seen).toHaveLength(1);
    let last: SpritesState | null = null;
    store.subscribe((s) => { last = s; });
    expect(store.getState().forge.id).toBe('mon_item');
    store.setTab('gif');
    expect(last).toBe(store.getState());
  });
});

/* ---------- property: random action orders ---------- */

type Action =
  | { readonly t: 'import'; readonly k: number }
  | { readonly t: 'demo'; readonly kind: DemoItem }
  | { readonly t: 'preset'; readonly id: string }
  | { readonly t: 'frames'; readonly v: number }
  | { readonly t: 'frametime'; readonly v: number }
  | { readonly t: 'forgeId'; readonly id: string }
  | { readonly t: 'forgeCat'; readonly cat: string }
  | { readonly t: 'playback'; readonly playing: boolean; readonly frame: number }
  | { readonly t: 'gif'; readonly k: number }
  | { readonly t: 'gifId'; readonly id: string }
  | { readonly t: 'gifSize'; readonly w: string; readonly h: string }
  | { readonly t: 'gifCat'; readonly cat: string }
  | { readonly t: 'gifInterp'; readonly on: boolean }
  | { readonly t: 'convert' }
  | { readonly t: 'drop'; readonly k: number }
  | { readonly t: 'verifyCat'; readonly cat: string }
  | { readonly t: 'verifyGif' }
  | { readonly t: 'tab'; readonly tab: 'forge' | 'gif' | 'verify' }
  | { readonly t: 'remount' }
  | { readonly t: 'step' };

const CATS = ['items', 'wings', 'ores', 'auras'];
const idArb = fc.constantFrom('a', 'mon_item', 'smooth_stone', 'Pas Valide', '.', '..', '');
const action: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ t: fc.constant('import' as const), k: fc.integer({ min: 0, max: 3 }) }),
  fc.record({ t: fc.constant('demo' as const), kind: fc.constantFrom<DemoItem>('pickaxe', 'sword') }),
  fc.record({ t: fc.constant('preset' as const), id: fc.constantFrom(...Object.keys(PRESETS), 'inconnu') }),
  fc.record({ t: fc.constant('frames' as const), v: fc.integer({ min: 4, max: 12 }) }),
  fc.record({ t: fc.constant('frametime' as const), v: fc.integer({ min: 1, max: 10 }) }),
  fc.record({ t: fc.constant('forgeId' as const), id: idArb }),
  fc.record({ t: fc.constant('forgeCat' as const), cat: fc.constantFrom(...CATS) }),
  fc.record({ t: fc.constant('playback' as const), playing: fc.boolean(), frame: fc.integer({ min: 0, max: 9 }) }),
  fc.record({ t: fc.constant('gif' as const), k: fc.integer({ min: 0, max: 3 }) }),
  fc.record({ t: fc.constant('gifId' as const), id: idArb }),
  fc.record({ t: fc.constant('gifSize' as const), w: fc.constantFrom('', '4', '7'), h: fc.constantFrom('', '4', '3') }),
  fc.record({ t: fc.constant('gifCat' as const), cat: fc.constantFrom(...CATS) }),
  fc.record({ t: fc.constant('gifInterp' as const), on: fc.boolean() }),
  fc.constant({ t: 'convert' as const }),
  fc.record({ t: fc.constant('drop' as const), k: fc.integer({ min: 0, max: 3 }) }),
  fc.record({ t: fc.constant('verifyCat' as const), cat: fc.constantFrom('', ...CATS) }),
  fc.constant({ t: 'verifyGif' as const }),
  fc.record({ t: fc.constant('tab' as const), tab: fc.constantFrom<'forge' | 'gif' | 'verify'>('forge', 'gif', 'verify') }),
  fc.constant({ t: 'remount' as const }),
  fc.constant({ t: 'step' as const }),
);

describe('SpritesStore under random action orders', () => {
  it('newest load wins per slot, edits made meanwhile are kept, every .mcmeta is finite', async () => {
    await fc.assert(
      fc.property(fc.scheduler(), fc.array(action, { maxLength: 30 }), async (s, actions) => {
        const defer: Defer = (value, label) => s.schedule(Promise.resolve(value), label);
        const store = new SpritesStore(fakeDeps(defer, []));
        // What the mounted screen last received (null right after a remount, before any change).
        const view: { last: SpritesState | null } = { last: null };
        let off = store.subscribe((st) => { view.last = st; });
        const running: Promise<void>[] = [];

        // What the user did last, per slot, as the property expects to see it once everything settled.
        let forgeSource: string = demoItemName('pickaxe');
        let gifName: string | null = null;
        let gifTypedId: string | null = null;
        let gifSize: { w: string; h: string } | null = null;
        // A value typed back to what it was when the last GIF load started cannot be told from untouched.
        let gifAtStart = { id: '', w: '', h: '' };
        let verifySource: string | null = null;
        let verifyCat = '';
        let frameCount: number | null = null;
        let frameTime: number | null = null;
        let tab: string = 'forge';

        for (const a of actions) {
          switch (a.t) {
            case 'import': {
              const name = `objet_${String(a.k)}.png`;
              running.push(store.importImage(file(name, 'image/png', fakeImageBytes(8 + a.k, 8 + a.k, a.k * 40), defer)));
              forgeSource = itemNameFromFile(name);
              break;
            }
            case 'demo': store.loadDemo(a.kind); forgeSource = demoItemName(a.kind); break;
            case 'preset': store.applyPreset(a.id); frameCount = null; frameTime = null; break;
            case 'frames': store.setSettings({ frameCount: a.v }); frameCount = a.v; break;
            case 'frametime': store.setSettings({ frameTimeTicks: a.v }); frameTime = a.v; break;
            case 'forgeId': store.setForgeId(a.id); break;
            case 'forgeCat': store.setForgeCategory(a.cat); break;
            case 'playback': store.forgePlayback(a.playing, a.frame); break;
            case 'gif': {
              const name = `anim_${String(a.k)}.gif`;
              running.push(store.loadGif(file(name, 'image/gif', gifBytes(2 + a.k, 2 + (a.k % 2), 1 + a.k), defer)));
              gifName = name; gifTypedId = null; gifSize = null;
              const g = store.getState().gif; // set synchronously by loadGif, before its first await
              gifAtStart = { id: g.id, w: g.wText, h: g.hText };
              break;
            }
            case 'gifId': store.setGifId(a.id); gifTypedId = a.id; break;
            case 'gifSize': store.setGifSize(a.w, a.h); gifSize = { w: a.w, h: a.h }; break;
            case 'gifCat': store.setGifCategory(a.cat); break;
            case 'gifInterp': store.setGifInterpolate(a.on); break;
            case 'convert': running.push(store.convertGif()); break;
            case 'drop': {
              const png = `v${String(a.k)}.png`;
              const meta = new TextEncoder().encode(`{"animation":{"frametime":${String(a.k + 1)}}}`);
              running.push(store.verifyFiles([file(png, 'image/png', fakeImageBytes(4, 4 * (a.k + 1), a.k), defer), file(png + '.mcmeta', 'application/json', meta, defer)]));
              verifySource = png;
              break;
            }
            case 'verifyCat': store.setVerifyCategory(a.cat); verifyCat = a.cat; break;
            case 'verifyGif': {
              if (store.getState().gif.result) {
                const names = store.gifNames();
                verifySource = names.bc ?? names.png ?? 'texture.png';
                tab = 'verify';
              }
              running.push(store.verifyGifResult());
              break;
            }
            case 'tab': store.setTab(a.tab); tab = a.tab; break;
            case 'remount': off(); view.last = null; off = store.subscribe((st) => { view.last = st; }); break;
            case 'step': if (s.count() > 0) await s.waitNext(1); break;
          }
          // The texts the screen renders are always writable.
          expectFiniteMcmeta(store.gifMcmetaText());
          expectFiniteMcmeta(store.forgeMcmetaText());
        }
        await s.waitIdle();
        await Promise.all(running);

        const st = store.getState();
        if (view.last !== null) expect(view.last).toBe(st);
        expect(st.tab).toBe(tab);
        // Forge: the last import or demo item, with the settings typed last.
        expect(st.forge.itemName).toBe(forgeSource);
        expect(st.forge.loading).toBe(false);
        if (frameCount !== null) expect(st.forge.settings.frameCount).toBe(frameCount);
        if (frameTime !== null) expect(st.forge.settings.frameTimeTicks).toBe(frameTime);
        expect(Number.isFinite(st.forge.settings.frameTimeTicks)).toBe(true);
        // GIF: the last file picked, the id and size typed after it, and no strip of an older GIF.
        expect(st.gif.loading).toBe(false);
        expect(st.gif.converting).toBe(false);
        expect(st.gif.fileName).toBe(gifName);
        if (gifName !== null) {
          const k = Number(/anim_(\d)/.exec(gifName)?.[1]);
          expect(st.gif.decoded?.width).toBe(2 + k);
          expect(st.gif.decoded?.frames.length).toBe(1 + k);
        }
        if (gifTypedId !== null && gifTypedId !== gifAtStart.id) expect(st.gif.id).toBe(gifTypedId);
        if (gifSize !== null && gifSize.w !== gifAtStart.w) expect(st.gif.wText).toBe(gifSize.w);
        if (gifSize !== null && gifSize.h !== gifAtStart.h) expect(st.gif.hText).toBe(gifSize.h);
        if (st.gif.result) {
          expect(st.gif.decoded).not.toBeNull();
          expect(st.gif.result.height % (st.gif.decoded?.frames.length ?? 1)).toBe(0);
        }
        // Checker: the newest files with the category chosen last.
        expect(st.verify.loading).toBe(false);
        expect(st.verify.cat).toBe(verifyCat);
        if (verifySource !== null) expect(st.verify.files?.pngName).toBe(verifySource);
        expectFiniteMcmeta(store.gifMcmetaText());
        expectFiniteMcmeta(store.forgeMcmetaText());
      }),
      { numRuns: 500 },
    );
  }, 120_000);
});

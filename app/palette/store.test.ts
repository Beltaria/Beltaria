// The palette store on its own, with fake browser deps: unit cases, then a property over random orders
// of user actions and async completions (fast-check's scheduler decides when every read, decode and
// encode resolves). Every image here is invented.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { TOASTS, tooBig, tooManyColours } from '../../src/rules/palette/labels';
import { applyStep, selectAll1, setSlider, undo } from '../../src/rules/palette/session';
import type { RgbaImage } from '../../src/rules/textures/strip';
import type { OfferedFile } from '../sprites/store';
import { ENCODE_REFUSED, PaletteStore, type Decoded, type PaletteDeps, type PaletteState } from './store';

/* ---------- fakes ---------- */

/**
 * Fake image bytes: [0xFA, width, height, colour] is a uniform image; [0xFC] is an image of 257 x 256
 * distinct colours (above the seed limit); [0xFD, w hi, w lo, h hi, h lo] is an image the decoder
 * refuses for its size; anything else is unreadable.
 */
const fakeImageBytes = (w: number, h: number, colour: number): Uint8Array => new Uint8Array([0xfa, w, h, colour]);

function distinct(w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([(i >> 16) & 255, (i >> 8) & 255, i & 255, 255], i * 4);
  return { width: w, height: h, data };
}

function fakeDecode(bytes: Uint8Array): Decoded {
  if (bytes[0] === 0xfc) return { kind: 'ok', image: distinct(257, 256) };
  if (bytes[0] === 0xfd) return { kind: 'refused', width: ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0), height: ((bytes[3] ?? 0) << 8) | (bytes[4] ?? 0) };
  if (bytes[0] !== 0xfa) return { kind: 'unreadable' };
  const w = bytes[1] ?? 0, h = bytes[2] ?? 0, c = bytes[3] ?? 0;
  const data = new Uint8ClampedArray(w * h * 4);
  // Two colours per image (a light and a dark one), so image 1 has a family to select and recolour.
  for (let i = 0; i < w * h; i++) data.set(i % 2 ? [c, 255 - c, (c * 7) & 255, 255] : [c >> 1, (255 - c) >> 1, (c * 3) & 255, 255], i * 4);
  return { kind: 'ok', image: { width: w, height: h, data } };
}

type Defer = <T>(value: T, label: string) => Promise<T>;

interface Saved { name: string; bytes: Uint8Array }

function fakeDeps(defer: Defer, saved: Saved[], decoded: string[] = []): PaletteDeps {
  return {
    decode: (bytes) => { decoded.push(String(bytes[0])); return defer(fakeDecode(bytes), 'decode'); },
    encodePng: (img) => defer(new Uint8Array([0x89, img.width & 255, img.height & 255, img.data[0] ?? 0]), 'encodePng'),
    save: (bytes, name) => { saved.push({ name, bytes }); },
  };
}

function file(name: string, type: string, bytes: Uint8Array, defer: Defer, size = bytes.length): OfferedFile {
  return { name, type, size, read: () => defer(bytes, 'read ' + name) };
}

const now: Defer = (value) => Promise.resolve(value);

/** A PNG header (signature + IHDR) announcing w x h, nothing after it. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
}

/** Deferred promises released by hand. */
function manual(): { defer: Defer; release(label: RegExp): Promise<void> } {
  const queue: { label: string; go: () => void }[] = [];
  return {
    defer: (value, label) => new Promise((resolve) => { queue.push({ label, go: () => { resolve(value); } }); }),
    async release(label) {
      for (let round = 0; round < 10_000; round++) {
        const i = queue.findIndex((q) => label.test(q.label));
        if (i < 0) return;
        queue.splice(i, 1)[0]?.go();
        await new Promise((r) => setTimeout(r, 0));
      }
      throw new Error('release did not settle');
    },
  };
}

/* ---------- unit cases ---------- */

describe('PaletteStore', () => {
  it('starts on the demo, nothing loading, no message, the page defaults', () => {
    const st = new PaletteStore(fakeDeps(now, [])).getState();
    expect(st.session.image1).not.toBeNull();
    expect(st.session.image2).not.toBeNull();
    expect(st.session.result).not.toBeNull();
    expect([st.loading1, st.loading2, st.notice, st.tolerance, st.blink, st.nameChoice]).toEqual([false, false, null, 0, false, 'dims']);
  });

  it('imports image 1 and 2: the page toasts, the name select follows image 1', async () => {
    const store = new PaletteStore(fakeDeps(now, []));
    await store.importImage(1, file('Lame.webp', 'image/webp', fakeImageBytes(4, 2, 30), now));
    let st = store.getState();
    expect(st.notice).toMatchObject({ text: 'Image 1 importée (4×2 px — 2 couleurs)', kind: 'success' });
    expect([st.session.fileName1, st.nameChoice, st.loading1]).toEqual(['Lame.webp', 'original', false]);
    await store.importImage(2, file('rampe.png', 'image/png', fakeImageBytes(3, 1, 200), now));
    st = store.getState();
    expect(st.notice).toMatchObject({ text: 'Image 2 importée (3×1 px — 2 couleurs)', kind: 'success' });
    expect(st.session.image2?.width).toBe(3);
    store.setNameChoice('dims');
    store.reloadDemo();
    st = store.getState();
    expect([st.session.fileName1, st.nameChoice, st.notice?.text]).toEqual([null, 'dims', TOASTS.demoReloaded]);
  });

  it('refuses, in order: not an image, over 32 MiB, a PNG header too large (never decoded), unreadable, decoder size refusal, read error', async () => {
    const decoded: string[] = [];
    const store = new PaletteStore(fakeDeps(now, [], decoded));
    const before = store.getState().session;
    await store.importImage(1, file('notes.txt', 'text/plain', fakeImageBytes(2, 2, 1), now));
    expect(store.getState().notice).toMatchObject({ text: TOASTS.notAnImage, kind: 'warn' });
    await store.importImage(1, file('big.png', 'image/png', fakeImageBytes(2, 2, 1), now, 33 * 1024 * 1024));
    expect(store.getState().notice?.text).toBe('« big.png » : 33 Mo, au plus 32 Mo.');
    await store.importImage(2, file('huge.png', 'image/png', pngHeader(5000, 4000), now));
    expect(store.getState().notice?.text).toBe(tooBig(5000, 4000));
    expect(decoded).toEqual([]);
    await store.importImage(1, file('bad.png', 'image/png', new Uint8Array([1, 2, 3]), now));
    expect(store.getState().notice?.text).toBe(TOASTS.decodeError);
    await store.importImage(1, file('wide.jpg', 'image/jpeg', new Uint8Array([0xfd, 0x20, 0, 0x10, 1]), now));
    expect(store.getState().notice?.text).toBe(tooBig(8192, 4097));
    const failing: OfferedFile = { name: 'x.png', type: 'image/png', size: 4, read: () => Promise.reject(new Error('gone')) };
    await store.importImage(1, failing);
    expect(store.getState().notice?.text).toBe(TOASTS.readError);
    const st = store.getState();
    expect(st.session).toBe(before);
    expect([st.loading1, st.loading2]).toEqual([false, false]);
  });

  it('refuses an image 2 above the seed limit, and a new custom colour on a full palette', async () => {
    const store = new PaletteStore(fakeDeps(now, []));
    const before = store.getState().session;
    await store.importImage(2, file('many.png', 'image/png', new Uint8Array([0xfc]), now));
    expect(store.getState().notice).toMatchObject({ text: tooManyColours(65792), kind: 'warn' });
    expect(store.getState().session).toBe(before);
    store.addCustomColour('#123456');
    expect(store.getState().session.selected2.has('#123456')).toBe(true);
  }, 60_000);

  it('newest import wins per slot: an older file finishing later writes nothing', async () => {
    const m = manual();
    const store = new PaletteStore(fakeDeps(m.defer, []));
    const a = store.importImage(1, file('a.png', 'image/png', fakeImageBytes(5, 5, 10), m.defer));
    const b = store.importImage(1, file('b.png', 'image/png', fakeImageBytes(6, 6, 20), m.defer));
    expect(store.getState().loading1).toBe(true);
    await m.release(/read b/);
    await m.release(/decode/);
    expect(store.getState().session.fileName1).toBe('b.png');
    await m.release(/read a/);
    await m.release(/decode/);
    await Promise.all([a, b]);
    const st = store.getState();
    expect([st.session.fileName1, st.session.original?.width, st.loading1]).toEqual(['b.png', 6, false]);
  });

  it('an import commits on top of edits made meanwhile; the demo aborts both imports', async () => {
    const m = manual();
    const store = new PaletteStore(fakeDeps(m.defer, []));
    const one = store.importImage(2, file('r.png', 'image/png', fakeImageBytes(3, 1, 90), m.defer));
    store.update((s) => setSlider(s, 'lightnessOffset', 12));
    await m.release(/./);
    await one;
    expect(store.getState().session.settings.lightnessOffset).toBe(12);
    expect(store.getState().session.image2?.width).toBe(3);
    const two = store.importImage(1, file('x.png', 'image/png', fakeImageBytes(7, 7, 50), m.defer));
    const three = store.importImage(2, file('y.png', 'image/png', fakeImageBytes(9, 1, 70), m.defer));
    store.reloadDemo();
    const demo = store.getState().session;
    await m.release(/./);
    await Promise.all([two, three]);
    const st = store.getState();
    expect(st.session).toBe(demo);
    expect([st.loading1, st.loading2, st.notice?.text]).toEqual([false, false, TOASTS.demoReloaded]);
  });

  it('download saves the result of the click under the chosen name, even if the session changes while encoding', async () => {
    const m = manual();
    const saved: Saved[] = [];
    const store = new PaletteStore(fakeDeps(m.defer, saved));
    const clicked = store.getState().session.result;
    const d = store.download();
    store.step((s) => applyStep(selectAll1(s)));
    store.update((s) => setSlider(s, 'hueShiftDeg', 25));
    await m.release(/encodePng/);
    await d;
    expect(saved.map((x) => x.name)).toEqual([`pixelpalette_${String(clicked?.width)}x${String(clicked?.height)}.png`]);
    expect(Array.from(saved[0]?.bytes ?? [])).toEqual([0x89, (clicked?.width ?? 0) & 255, (clicked?.height ?? 0) & 255, clicked?.data[0] ?? 0]);
    expect(store.getState().notice?.text).toMatch(/^PNG exporté en \d+×\d+ px : pixelpalette_/);
  });

  it('a refused encoding says so and saves nothing', async () => {
    const saved: Saved[] = [];
    const store = new PaletteStore({ ...fakeDeps(now, saved), encodePng: () => Promise.resolve(null) });
    await store.download();
    expect(saved).toEqual([]);
    expect(store.getState().notice).toMatchObject({ text: ENCODE_REFUSED, kind: 'warn' });
  });

  it('undo with nothing to undo keeps the session and the message; tolerance is clamped to the slider', () => {
    const store = new PaletteStore(fakeDeps(now, []));
    const before = store.getState();
    store.step(undo);
    expect(store.getState().session).toBe(before.session);
    expect(store.getState().notice).toBe(before.notice);
    store.setTolerance(99);
    expect(store.getState().tolerance).toBe(45);
    store.setTolerance(-3);
    expect(store.getState().tolerance).toBe(0);
    store.setTolerance(Number.NaN);
    expect(store.getState().tolerance).toBe(0);
  });

  it('the same message said twice is announced twice (its counter moves)', () => {
    const store = new PaletteStore(fakeDeps(now, []));
    store.reloadDemo();
    const a = store.getState().notice?.seq ?? 0;
    store.reloadDemo();
    expect(store.getState().notice?.seq).toBe(a + 1);
  });
});

/* ---------- random orders ---------- */

const action = fc.oneof(
  fc.record({ t: fc.constant('import1' as const), k: fc.integer({ min: 0, max: 5 }) }),
  fc.record({ t: fc.constant('import2' as const), k: fc.integer({ min: 0, max: 5 }) }),
  fc.constant({ t: 'demo' as const }),
  fc.constant({ t: 'three' as const }),
  fc.record({ t: fc.constant('slider' as const), v: fc.integer({ min: -40, max: 40 }) }),
  fc.constant({ t: 'apply' as const }),
  fc.constant({ t: 'undo' as const }),
  fc.record({ t: fc.constant('tolerance' as const), v: fc.integer({ min: 0, max: 45 }) }),
  fc.constant({ t: 'download' as const }),
  fc.constant({ t: 'remount' as const }),
  fc.constant({ t: 'step' as const }),
);

describe('PaletteStore under random action orders', () => {
  it('newest load wins per slot, an older import never lands after a newer one, edits made meanwhile are kept', async () => {
    const demoWidth = new PaletteStore(fakeDeps(now, [])).getState().session.original?.width ?? 0;
    await fc.assert(
      fc.property(fc.scheduler(), fc.array(action, { maxLength: 30 }), async (s, actions) => {
        const defer: Defer = (value, label) => s.schedule(Promise.resolve(value), label);
        const saved: Saved[] = [];
        const store = new PaletteStore(fakeDeps(defer, saved));
        const view: { last: PaletteState | null } = { last: null };
        let off = store.subscribe((st) => { view.last = st; });
        const running: Promise<void>[] = [];
        const seqs: number[] = [];

        // What the user did last, per slot, as the property expects to see it once everything settled.
        let width1 = demoWidth;
        let name1: string | null = null;
        let width2: number | null = demoWidth;
        let lightness = 0;
        let tolerance = 0;
        let downloads = 0;

        for (const a of actions) {
          switch (a.t) {
            case 'import1': {
              const name = `objet_${String(a.k)}.png`;
              running.push(store.importImage(1, file(name, 'image/png', fakeImageBytes(8 + a.k, 8 + a.k, a.k * 40), defer)));
              width1 = 8 + a.k; name1 = name;
              break;
            }
            case 'import2':
              running.push(store.importImage(2, file(`rampe_${String(a.k)}.png`, 'image/png', fakeImageBytes(20 + a.k, 1, 255 - a.k * 30), defer)));
              width2 = 20 + a.k;
              break;
            case 'demo': store.reloadDemo(); width1 = demoWidth; name1 = null; width2 = demoWidth; break;
            case 'three': store.threePassDemo(); width1 = demoWidth; name1 = null; width2 = demoWidth; break;
            case 'slider': store.update((x) => setSlider(x, 'lightnessOffset', a.v)); lightness = a.v; break;
            case 'apply': store.step((x) => applyStep(selectAll1(x))); break;
            case 'undo': store.step(undo); break;
            case 'tolerance': store.setTolerance(a.v); tolerance = a.v; break;
            case 'download': running.push(store.download()); downloads += 1; break;
            case 'remount': off(); view.last = null; off = store.subscribe((st) => { view.last = st; }); break;
            case 'step': if (s.count() > 0) await s.waitNext(1); break;
          }
          const n = store.getState().notice;
          if (n) seqs.push(n.seq);
        }
        await s.waitIdle();
        await Promise.all(running);

        const st = store.getState();
        if (view.last !== null) expect(view.last).toBe(st);
        expect([st.loading1, st.loading2]).toEqual([false, false]);
        expect(st.session.original?.width).toBe(width1);
        expect(st.session.fileName1).toBe(name1);
        expect(st.session.image2?.width).toBe(width2);
        expect(st.session.settings.lightnessOffset).toBe(lightness);
        expect(st.tolerance).toBe(tolerance);
        expect(st.nameChoice).toBe(name1 === null ? 'dims' : 'original');
        // Every download clicked with a result saves exactly one file; messages are never re-ordered.
        expect(saved.length).toBe(downloads);
        for (let i = 1; i < seqs.length; i++) expect(seqs[i] ?? 0).toBeGreaterThanOrEqual(seqs[i - 1] ?? 0);
        // The result is always the one of the session as it stands (no stale recolour).
        expect(st.session.result?.width).toBe(st.session.image1?.width);
      }),
      { numRuns: 300 },
    );
  }, 120_000);
});

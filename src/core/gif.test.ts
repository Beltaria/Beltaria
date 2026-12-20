import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { decodeGifFrame, GifError, parseGif, type GifLimits } from './gif';
import { encodeTestGif, type TestGif } from './gif-encode.testing';

const LIMITS: GifLimits = { maxSide: 2048, maxFrames: 512, maxPixels: 16_000_000 };
const PAL: [number, number, number][] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];

function decodeAll(bytes: Uint8Array, limits = LIMITS) {
  const gif = parseGif(bytes, limits);
  return gif.frames.map((_, i) => decodeGifFrame(gif, i));
}

describe('parseGif / decodeGifFrame', () => {
  it('decodes indices, delays, disposal and the transparent index', () => {
    const bytes = encodeTestGif({
      width: 2, height: 2, gct: PAL,
      frames: [
        { width: 2, height: 2, indices: [0, 1, 2, 3], gce: { delayCs: 7, disposal: 2, transparent: 3 } },
        { left: 1, top: 1, width: 1, height: 1, indices: [1], gce: { delayCs: 0 } },
      ],
    });
    const [a, b] = decodeAll(bytes);
    expect(a).toBeDefined();
    expect(Array.from(a?.patch ?? [])).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 0]);
    expect(a?.delay).toBe(70);
    expect(a?.disposalType).toBe(2);
    expect(b?.delay).toBe(100); // 0 cs reads as 10 cs
    expect([b?.left, b?.top, b?.width, b?.height]).toEqual([1, 1, 1, 1]);
  });

  it('gives NaN delay and disposal 0 to a frame without control block', () => {
    const [f] = decodeAll(encodeTestGif({ width: 1, height: 1, gct: PAL, frames: [{ width: 1, height: 1, indices: [2] }] }));
    expect(f?.delay).toBeNaN();
    expect(f?.disposalType).toBe(0);
    expect(Array.from(f?.patch ?? [])).toEqual([0, 0, 255, 255]);
  });

  it('uses the local table over the global one and reads missing entries as black', () => {
    const [f] = decodeAll(encodeTestGif({
      width: 2, height: 1, gct: PAL,
      frames: [{ width: 2, height: 1, lct: [[9, 8, 7]], minCodeSize: 2, indices: [0, 3] }],
    }));
    // A 1-entry table is written as 2 entries; index 3 is past it.
    expect(Array.from(f?.patch ?? [])).toEqual([9, 8, 7, 255, 0, 0, 0, 255]);
  });

  it('puts interlaced rows back in order', () => {
    const h = 11, w = 3;
    const indices = Array.from({ length: w * h }, (_, i) => Math.floor(i / w) % 4);
    const [f] = decodeAll(encodeTestGif({ width: w, height: h, gct: PAL, frames: [{ width: w, height: h, indices, interlaced: true }] }));
    for (let y = 0; y < h; y++) expect(f?.patch[(y * w) * 4]).toBe(PAL[y % 4]?.[0]);
  });

  it('skips application and comment extensions', () => {
    const app = [0x21, 0xff, 11, ...'NETSCAPE2.0'.split('').map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0];
    const comment = [0x21, 0xfe, 2, 65, 66, 0];
    const frames = decodeAll(encodeTestGif({
      width: 1, height: 1, gct: PAL, head: app,
      frames: [
        { width: 1, height: 1, indices: [1], gce: { delayCs: 5 }, between: comment },
        { width: 1, height: 1, indices: [3], before: comment, gce: { delayCs: 6 } },
      ],
    }));
    expect(frames.map((f) => f.delay)).toEqual([50, 60]);
  });

  it('stops at an unknown extension label and keeps the frames read before it, as the old page', () => {
    // The old library's frame loop ends when a round reads nothing: everything after is ignored.
    const unknown = [0x21, 0x99, 1, 5, 0];
    const frames = decodeAll(encodeTestGif({
      width: 1, height: 1, gct: PAL,
      frames: [
        { width: 1, height: 1, indices: [1], gce: { delayCs: 5 } },
        { width: 1, height: 1, indices: [3], before: unknown, gce: { delayCs: 6 } },
      ],
    }));
    expect(frames.map((f) => f.delay)).toEqual([50]);
    // Unknown label before any frame: nothing read, refused like the old page ("Aucune frame décodée").
    expect(() => decodeAll(encodeTestGif({
      width: 1, height: 1, gct: PAL, head: unknown, frames: [{ width: 1, height: 1, indices: [1] }],
    }))).toThrow(/aucune frame/);
  });

  // 1×1 frame whose LZW data is: clear (4), then code 6 = clear + 2, a slot never filled (the old
  // library's undefined pixel), then end (5); 3-bit codes, LSB first.
  const undefinedPixelGif = (transparent: number | null): Uint8Array => Uint8Array.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x81, 0, 0,
    ...PAL.flat(),
    ...(transparent === null ? [] : [0x21, 0xf9, 4, 1, 0, 0, transparent, 0]),
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0,
    2, 2, 4 | (6 << 3) | ((5 << 6) & 0xff), 5 >> 2, 0,
    0x3b,
  ]);

  it('gives an undefined LZW pixel alpha 0 in a frame without transparent index (old undefined !== undefined)', () => {
    const [f] = decodeAll(undefinedPixelGif(null));
    expect(Array.from(f?.patch ?? [])).toEqual([0, 0, 0, 0]);
  });

  it('gives an undefined LZW pixel opaque black in a frame with a transparent index', () => {
    const [f] = decodeAll(undefinedPixelGif(1));
    expect(Array.from(f?.patch ?? [])).toEqual([0, 0, 0, 255]);
  });

  it('round-trips random images through real LZW (dictionary growth and clear codes)', async () => {
    await fc.assert(fc.property(
      fc.integer({ min: 1, max: 80 }), fc.integer({ min: 1, max: 80 }), fc.integer({ min: 1, max: 8 }), fc.boolean(), fc.integer(),
      (w, h, bits, interlaced, seed) => {
        const colours = 1 << bits;
        const pal = Array.from({ length: colours }, (_, i) => [i, 255 - i, (i * 7) & 255] as [number, number, number]);
        let s = seed >>> 0;
        const indices = Array.from({ length: w * h }, () => { s = (s * 1103515245 + 12345) >>> 0; return (s >>> 16) % colours; });
        const [f] = decodeAll(encodeTestGif({ width: w, height: h, gct: pal, frames: [{ width: w, height: h, indices, interlaced }] }));
        for (let p = 0; p < w * h; p++) {
          const c = pal[indices[p] as number];
          if (f?.patch[p * 4] !== c?.[0] || f?.patch[p * 4 + 1] !== c?.[1]) return false;
        }
        return true;
      },
    ), { numRuns: 60 });
  });

  it('reads bytes past the end of the data as 0 (index 0 pixels)', () => {
    const bytes = encodeTestGif({ width: 4, height: 1, gct: PAL, frames: [{ width: 4, height: 1, indices: [2, 2, 2, 2] }] });
    // Cut the image data: keep header, table, descriptor, min code size, first sub-block byte count 1 and one byte.
    const descriptorAt = bytes.indexOf(0x2c);
    const cut = Uint8Array.from([...bytes.subarray(0, descriptorAt + 11), 1, 0x04 | (2 << 3), 0, 0x3b]);
    const [f] = decodeAll(cut);
    // Pixel 0 is index 2 (blue, red channel 0); the zero bits after it decode as index 0 (red).
    expect(Array.from(f?.patch ?? []).filter((_, i) => i % 4 === 0)).toEqual([0, 255, 255, 255]);
  });
});

describe('refusals', () => {
  const one = (g: Partial<TestGif> = {}): Uint8Array =>
    encodeTestGif({ width: 1, height: 1, gct: PAL, frames: [{ width: 1, height: 1, indices: [0] }], ...g });

  it('refuses what is not a GIF, an empty screen, no frame and cut headers', () => {
    expect(() => parseGif(new TextEncoder().encode('PNG...'), LIMITS)).toThrow(GifError);
    expect(() => parseGif(one({ width: 0 }), LIMITS)).toThrow(/vide/);
    expect(() => parseGif(one({ frames: [] }), LIMITS)).toThrow(/aucune frame/);
    const full = one();
    for (let n = 0; n < 13 + 12; n++) expect(() => parseGif(full.subarray(0, n), LIMITS)).toThrow(GifError);
  });

  it('refuses sizes, frame counts and pixel totals over the limits, before decompressing', () => {
    expect(() => parseGif(one({ width: 3000, height: 1 }), LIMITS)).toThrow(/trop grand/);
    const frames = Array.from({ length: 6 }, () => ({ width: 1, height: 1, indices: [0] }));
    expect(() => parseGif(one({ frames }), { ...LIMITS, maxFrames: 5 })).toThrow(/trop long/);
    expect(() => parseGif(one({ width: 10, height: 10, frames }), { ...LIMITS, maxPixels: 500 })).toThrow(/trop lourd/);
    const big = { width: 3000, height: 1, indices: [0] };
    expect(() => parseGif(one({ frames: [big] }), LIMITS)).toThrow(/au plus 2048/);
  });

  it('refuses a minimum code size above 11 and a frame without any colour table', () => {
    expect(() => parseGif(one({ frames: [{ width: 1, height: 1, indices: [0], minCodeSize: 12 }] }), LIMITS)).toThrow(/LZW/);
    const noTable = encodeTestGif({ width: 1, height: 1, frames: [{ width: 1, height: 1, indices: [0], minCodeSize: 2 }] });
    const gif = parseGif(noTable, LIMITS);
    expect(() => decodeGifFrame(gif, 0)).toThrow(/table/);
  });

  it('refuses a plain-text extension as unreadable, as the old page (its library threw on it)', () => {
    const text = [0x21, 0x01, 12, ...Array.from({ length: 12 }, () => 0), 2, 72, 105, 0];
    for (const g of [
      { frames: [{ width: 1, height: 1, indices: [0], before: text }] },
      { frames: [{ width: 1, height: 1, indices: [0] }, { width: 1, height: 1, indices: [1], before: text }] },
      { head: text },
    ]) {
      let err: unknown = null;
      try { parseGif(one(g), LIMITS); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(GifError);
      expect((err as GifError).kind).toBe('unreadable');
    }
  });

  it('ends on a first code after clear that is not a literal (was a self-referencing entry, an endless loop)', async () => {
    // Regression: min code size 2, LZW bytes 52,52,86 = clear (4), then 6 (not a literal), then 6 again.
    // The old decoder accepted the 6 as first code and wrote prefix[6] = 6, so the chain walk never ended.
    const bytes = Uint8Array.from([
      71, 73, 70, 56, 57, 122, 3, 0, 2, 0, 129, 210, 0, 255, 0, 0, 0, 255, 0, 0, 0, 136, 255, 255, 0, 33, 249, 4, 0, 4,
      0, 0, 0, 44, 0, 0, 0, 0, 3, 0, 2, 0, 0, 2, 3, 52, 52, 86, 0, 70,
    ]);
    // The decode runs in a worker with a deadline, so the old code fails the test instead of freezing the
    // suite. gif.ts is transpiled on the fly (no build step, and it uses parameter properties).
    // The repo has no @types/node, so the two Node modules used here are typed by hand.
    const nodeFs = 'node:fs', nodeWorkers = 'node:worker_threads';
    const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync: (url: URL, enc: 'utf8') => string };
    const { Worker } = (await import(/* @vite-ignore */ nodeWorkers)) as {
      Worker: new (code: string, opts: { eval: true; workerData: unknown }) => {
        once: (ev: 'message' | 'error', fn: (v: never) => void) => void;
        terminate: () => Promise<number>;
      };
    };
    const js = ts.transpileModule(readFileSync(new URL('./gif.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const script = `
      const { parentPort, workerData } = require('node:worker_threads');
      const m = { exports: {} };
      new Function('module', 'exports', workerData.js)(m, m.exports);
      const gif = m.exports.parseGif(workerData.bytes, workerData.limits);
      const f = m.exports.decodeGifFrame(gif, 0);
      parentPort.postMessage({ width: f.width, height: f.height, patch: Array.from(f.patch) });
    `;
    const worker = new Worker(script, { eval: true, workerData: { js, bytes, limits: { maxSide: 64, maxFrames: 8, maxPixels: 4096 } } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        new Promise<{ width: number; height: number; patch: number[] }>((resolve, reject) => {
          worker.once('message', resolve);
          worker.once('error', reject);
        }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error('decode did not end in 5 s')); }, 5000); }),
      ]);
      // The decode ends. The non-literal first code gives an undefined pixel (alpha 0, as in the tests
      // above); its entry now points at literal 0 instead of itself.
      expect(result.width).toBe(3);
      expect(result.height).toBe(2);
      expect(result.patch).toEqual([0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 136, 255, 255, 255, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
    } finally {
      clearTimeout(timer);
      await worker.terminate();
    }
  });

  it('keeps the old output for a first code equal to the next free slot that is followed by valid codes', () => {
    // Same 3x2 frame as the hang reproducer, LZW bytes 116,174,0 = clear, 6 (undefined pixel, becomes the
    // old code), 1, 7 (the slot just filled), end. The old page and decoder gave index 1 at pixels 2-3.
    const bytes = Uint8Array.from([
      71, 73, 70, 56, 57, 122, 3, 0, 2, 0, 129, 210, 0, 255, 0, 0, 0, 255, 0, 0, 0, 136, 255, 255, 0, 33, 249, 4, 0, 4,
      0, 0, 0, 44, 0, 0, 0, 0, 3, 0, 2, 0, 0, 2, 3, 116, 174, 0, 0, 70,
    ]);
    const [f] = decodeAll(bytes, { maxSide: 64, maxFrames: 8, maxPixels: 4096 });
    expect(Array.from(f?.patch ?? [])).toEqual([0, 0, 0, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
  });

  it('never throws anything but GifError on random bytes, and always ends', async () => {
    const base = encodeTestGif({ width: 3, height: 2, gct: PAL, frames: [{ width: 3, height: 2, indices: [0, 1, 2, 3, 0, 1], gce: { delayCs: 4 } }] });
    await fc.assert(fc.property(fc.array(fc.tuple(fc.nat(base.length - 1), fc.nat(255)), { maxLength: 8 }), (edits) => {
      const b = Uint8Array.from(base);
      for (const [at, v] of edits) b[at] = v;
      try {
        decodeAll(b, { maxSide: 64, maxFrames: 8, maxPixels: 4096 });
      } catch (e) {
        if (!(e instanceof GifError)) throw e;
      }
    }), { numRuns: 300 });
  });
});

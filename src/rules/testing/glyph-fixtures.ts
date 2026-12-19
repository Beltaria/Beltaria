// Synthetic fixtures for the icon rule tests: images, width tables, and fast-check generators.
// Imported by tests only. Nothing here comes from a real pack.
import * as fc from 'fast-check';
import { crc32 } from '../../core/crc32';
import type { Atlas, RgbaImage } from '../glyphs/atlas';

/**
 * Length and CRC-32 of a byte buffer: a page is 262144 bytes, and comparing element arrays of that size
 * made each generated case take seconds. A CRC collision between two differing pages is not a realistic risk here.
 */
export function digest(bytes: Uint8Array | Uint8ClampedArray): string {
  const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return String(bytes.length) + ':' + crc32(view).toString(16);
}
import type { Run } from '../glyphs/chars';
import type { LegacyGlyphLogic } from './legacy-glyphs';

export const RED = 0xffff0000 | 0;
export const BLUE = 0xff0000ff | 0;

export interface MutableImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export function blank(w: number, h: number): MutableImage {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
}

export function setRGB(img: MutableImage, x: number, y: number, argb: number): void {
  const i = (y * img.width + x) * 4;
  img.data[i] = (argb >>> 16) & 255;
  img.data[i + 1] = (argb >>> 8) & 255;
  img.data[i + 2] = argb & 255;
  img.data[i + 3] = (argb >>> 24) & 255;
}

export function filled(w: number, h: number, argb: number): MutableImage {
  const img = blank(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setRGB(img, x, y, argb);
  return img;
}

/** A width table where every entry is a non-zero, recognisable byte. */
export function vanilla(): Uint8Array {
  const v = new Uint8Array(65536);
  for (let c = 0; c < 65536; c++) v[c] = ((c * 7 + 3) % 255) + 1;
  return v;
}

/** Plain object from a map, for the legacy code (which takes objects keyed by id). */
export function obj<V>(m: ReadonlyMap<string, V>): Record<string, V> {
  const o: Record<string, V> = {};
  for (const [k, v] of m) Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  return o;
}

/** Plain object copy of a legacy null-prototype map, own keys only. */
export function plain(o: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (o === null || typeof o !== 'object') return out;
  for (const k of Object.keys(o)) {
    Object.defineProperty(out, k, { value: (o as Record<string, unknown>)[k], enumerable: true, writable: true, configurable: true });
  }
  return out;
}

/** What a call produced: its value, or the class and message of what it threw. */
export type Outcome<T> = { readonly ok: T } | { readonly error: string; readonly message: string };

/** Runs `fn`; rule refusals of both sides map to 'rule' so the two can be compared. */
export function outcome<T>(fn: () => T): Outcome<T> {
  try {
    return { ok: fn() };
  } catch (e) {
    const err = e as Error;
    const error = err.name === 'IllegalArgumentException' || err.name === 'GlyphRuleError' ? 'rule' : err.name;
    return { error, message: err.message };
  }
}

/** Comparable view of a port atlas. */
export function atlasView(a: Atlas): unknown {
  return {
    sizesNull: a.sizes === null,
    files: a.files.map((f) =>
      'page' in f
        ? { path: f.path, side: f.page.side, dim: f.page.dim, page: f.page.page, cells: f.page.cells, data: digest(f.page.data) }
        : { path: f.path, sizes: digest(f.sizes) },
    ),
  };
}

interface LegacyPage {
  side: number;
  dim: number;
  page: number;
  cells: unknown[];
  data: Uint8ClampedArray;
}

/** Comparable view of a legacy atlas ({files: [[path, value]], sizes, pages}). */
export function legacyAtlasView(a: { files: [string, LegacyPage | Uint8Array][]; sizes: Uint8Array | null }): unknown {
  return {
    sizesNull: a.sizes === null,
    files: a.files.map(([path, v]) =>
      v instanceof Uint8Array
        ? { path, sizes: digest(v) }
        : { path, side: v.side, dim: v.dim, page: v.page, cells: v.cells, data: digest(v.data) },
    ),
  };
}

/** Runs as the legacy code returns them, as a map. */
export function legacyRuns(o: unknown): Map<string, Run> {
  return new Map(Object.entries(plain(o)) as [string, Run][]);
}

/** Deterministic pixel bytes from a seed (xorshift), so generated images stay small to describe. */
function noise(seed: number, n: number): number[] {
  let s = seed | 1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out.push(s & 255);
  }
  return out;
}

/** An image of `width` x `height`: columns listed in `opaque` get a non-zero alpha somewhere. */
export function bandImage(width: number, height: number, opaque: ReadonlySet<number>, seed: number): MutableImage {
  const img = blank(width, height);
  const rgb = noise(seed, 3);
  for (let x = 0; x < width; x++) {
    if (!opaque.has(x)) continue;
    const y = (x * 7 + seed) % height;
    const i = (Math.abs(y) * width + x) * 4;
    img.data[i] = rgb[0] ?? 0;
    img.data[i + 1] = rgb[1] ?? 0;
    img.data[i + 2] = rgb[2] ?? 0;
    img.data[i + 3] = 1 + ((seed + x) & 0xfe);
  }
  return img;
}

/** Heights the builder accepts, plus refused ones. */
export const heightArb = fc.constantFrom(8, 16, 32, 64, 8, 16, 16, 9, 12);

/** A small icon image: accepted or refused height, transparent margins, sometimes blank (too-wide cases are unit tests). */
export const imageArb: fc.Arbitrary<MutableImage> = fc
  .record({
    height: heightArb,
    cellsWide: fc.integer({ min: 1, max: 4 }),
    from: fc.nat({ max: 40 }),
    span: fc.nat({ max: 70 }),
    seed: fc.integer({ min: 1, max: 0x7fffffff }),
  })
  .map(({ height, cellsWide, from, span, seed }) => {
    const width = Math.max(1, Math.min(height * cellsWide, 120));
    const opaque = new Set<number>();
    for (let x = from; x < Math.min(width, from + span); x++) if ((x + seed) % 5 !== 0 || x === from) opaque.add(x);
    return bandImage(width, height, opaque, seed);
  });

/** Ids, mostly valid, some refused, some colliding with object built-ins. */
export const idArb = fc.oneof(
  fc.constantFrom('vip', 'admin', 'aaa', 'elite', 'mvp', 'or_left', 'or_1', 'raw_x', 'Bad', '__proto__', 'constructor', 'a.b-c_1', 'toString'),
  fc.stringMatching(/^[a-z0-9_.-]{1,6}$/),
);

/** A legacy image object with the same bytes (the legacy code mutates nothing, but keep inputs separate). */
export function legacyImage(img: RgbaImage | null): unknown {
  return img === null ? null : { width: img.width, height: img.height, data: Uint8ClampedArray.from(img.data) };
}

export type { LegacyGlyphLogic };

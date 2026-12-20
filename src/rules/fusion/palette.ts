// The ingot's exact palette, as the current fusion page extracts it: the opaque colours (alpha >= 128),
// or every visible colour when none is opaque enough, merged by Oklab distance only beyond 24 colours,
// sorted dark to light.
import { rgbToHex, rgbToOklab } from './color';

/** Pixels as the canvas hands them out: row-major RGBA bytes. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface PaletteColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** Oklab L, a, b. */
  readonly L: number;
  readonly a: number;
  readonly b_: number;
  readonly hex: string;
  /** Pixels of the ingot this colour stands for (merged colours add up). */
  readonly count: number;
}

/** Palettes of more unique colours than this are merged by perceptual distance. */
export const EXACT_COLOR_LIMIT = 24;
const OPAQUE_ALPHA = 128;
const FIRST_THRESHOLD = 0.035;
const LAST_THRESHOLD = 0.085;
const THRESHOLD_STEP = 0.01;

function countColors(data: Uint8ClampedArray, keep: (alpha: number) => boolean): Map<number, number> {
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    if (keep(data[i + 3] ?? 0)) {
      const key = ((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** Greedy clustering by frequency: each colour joins the first cluster whose head is within `threshold`. */
function cluster(byFreq: readonly PaletteColor[], threshold: number): PaletteColor[] {
  const clusters: PaletteColor[] = [];
  for (const c of byFreq) {
    const i = clusters.findIndex((cl) => Math.hypot(c.L - cl.L, c.a - cl.a, c.b_ - cl.b_) <= threshold);
    const head = clusters[i];
    if (head) clusters[i] = { ...head, count: head.count + c.count };
    else clusters.push(c);
  }
  return clusters;
}

/**
 * Flips the swatch at `index` in `enabled`. The last active colour cannot be excluded: the same array
 * comes back. An index outside the palette also changes nothing.
 */
export function toggleSwatch(enabled: readonly boolean[], index: number): readonly boolean[] {
  const current = enabled[index];
  if (current === undefined) return enabled;
  if (current && enabled.filter(Boolean).length <= 1) return enabled;
  return enabled.map((on, i) => (i === index ? !on : on));
}

/** The enabled colours, in palette order. */
export const activeColors = (palette: readonly PaletteColor[], enabled: readonly boolean[]): PaletteColor[] =>
  palette.filter((_, i) => enabled[i] === true);

/**
 * The palette of `image`. An image with no visible pixel gives an empty list (the page then clears its
 * palette without a word; the screen says so instead, see the screen boundary).
 */
export function extractPalette(image: Pixels): PaletteColor[] {
  let counts = countColors(image.data, (a) => a >= OPAQUE_ALPHA);
  if (counts.size === 0) counts = countColors(image.data, (a) => a > 0);
  if (counts.size === 0) return [];
  const unique: PaletteColor[] = [];
  counts.forEach((count, key) => {
    const r = (key >> 16) & 255;
    const g = (key >> 8) & 255;
    const b = key & 255;
    const [L, a, b_] = rgbToOklab(r, g, b);
    unique.push({ r, g, b, L, a, b_, hex: rgbToHex(r, g, b), count });
  });
  let palette = unique;
  if (unique.length > EXACT_COLOR_LIMIT) {
    const byFreq = [...unique].sort((x, y) => y.count - x.count);
    let threshold = FIRST_THRESHOLD;
    let clusters: PaletteColor[] = [];
    // The page steps the threshold in floating point: 0.035, 0.045, ... while it stays <= 0.085.
    while (threshold <= LAST_THRESHOLD) {
      clusters = cluster(byFreq, threshold);
      if (clusters.length <= EXACT_COLOR_LIMIT) break;
      threshold += THRESHOLD_STEP;
    }
    palette = clusters;
  }
  return palette.sort((x, y) => x.L - y.L || y.count - x.count);
}

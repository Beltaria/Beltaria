// Palette transfer of the fusion page: every visible pixel of the armour takes a colour of the ingot's
// active palette chosen by Oklab lightness. Three modes: the nearest exact colour ("palette"), the same
// colour proportions as the ingot ("quantile"), or a blend along the palette ("smooth"). Only RGB is
// written; alpha is kept. Lightness is stored as float32 and its range taken from the float64 values,
// as the page does: both matter for ties and are pinned by the parity tests.
import { oklabToRgb, rgbToOklab, type Triple } from './color';
import type { PaletteColor, Pixels } from './palette';

export type TransferMode = 'palette' | 'quantile' | 'smooth';
export const TRANSFER_MODES: readonly TransferMode[] = Object.freeze(['palette', 'quantile', 'smooth'] as const);

export interface TransferOptions {
  readonly mode: TransferMode;
  /** "Adapter la plage": stretch the armour's lightness range onto the palette's (ignored by quantile). */
  readonly normalize: boolean;
  /** "Inverser sombre/clair". */
  readonly invert: boolean;
}

export interface RampStop {
  readonly L: number;
  readonly a: number;
  readonly b_: number;
  readonly weight: number;
}

const RAMP_EPS = 0.008;

/** Merges stops of nearly equal lightness (weighted by pixel count) so the ramp strictly increases. */
export function buildSmoothRamp(palette: readonly PaletteColor[]): RampStop[] {
  const ramp: { L: number; a: number; b_: number; weight: number }[] = [];
  for (const c of palette) {
    const last = ramp[ramp.length - 1];
    if (last && Math.abs(c.L - last.L) < RAMP_EPS) {
      const total = last.weight + c.count;
      last.L = (last.L * last.weight + c.L * c.count) / total;
      last.a = (last.a * last.weight + c.a * c.count) / total;
      last.b_ = (last.b_ * last.weight + c.b_ * c.count) / total;
      last.weight = total;
    } else {
      ramp.push({ L: c.L, a: c.a, b_: c.b_, weight: c.count });
    }
  }
  return ramp;
}

/** The colour at `targetL` on the ramp: clamped at both ends, linear in Oklab in between. */
export function sampleSmoothRamp(ramp: readonly RampStop[], targetL: number): Triple {
  const first = ramp[0];
  const last = ramp[ramp.length - 1];
  if (!first || !last) throw new Error('Empty colour ramp');
  if (ramp.length === 1 || targetL <= first.L) return oklabToRgb(first.L, first.a, first.b_);
  if (targetL >= last.L) return oklabToRgb(last.L, last.a, last.b_);
  for (let i = 0; i < ramp.length - 1; i++) {
    const c0 = ramp[i] as RampStop;
    const c1 = ramp[i + 1] as RampStop;
    if (targetL >= c0.L && targetL <= c1.L) {
      const span = c1.L - c0.L;
      const f = span > 1e-6 ? (targetL - c0.L) / span : 0;
      return oklabToRgb(c0.L + (c1.L - c0.L) * f, c0.a + (c1.a - c0.a) * f, c0.b_ + (c1.b_ - c0.b_) * f);
    }
  }
  return oklabToRgb(last.L, last.a, last.b_);
}

/** The palette colour closest in lightness; within 1e-6 the more frequent one wins. */
export function nearestByLightness(palette: readonly PaletteColor[], targetL: number): PaletteColor {
  let best = palette[0];
  if (!best) throw new Error('Empty palette');
  let bestDist = Math.abs(best.L - targetL);
  for (let i = 1; i < palette.length; i++) {
    const c = palette[i] as PaletteColor;
    const dist = Math.abs(c.L - targetL);
    if (dist < bestDist - 1e-6 || (Math.abs(dist - bestDist) <= 1e-6 && c.count > best.count)) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

/**
 * Recolours `source` with `active` (the enabled palette colours, dark to light). Returns a new image
 * of the same size; transparent pixels (alpha 0) are copied untouched. `active` must not be empty.
 */
export function transferPalette(source: Pixels, active: readonly PaletteColor[], options: TransferOptions): Pixels {
  const first = active[0];
  const lastColor = active[active.length - 1];
  if (!first || !lastColor) throw new Error('No active colour to transfer');
  const { width, height } = source;
  const src = source.data;
  const dst = new Uint8ClampedArray(src);
  const pixelL = new Float32Array(width * height);
  const opaque: number[] = [];
  let minL1 = Infinity;
  let maxL1 = -Infinity;
  for (let p = 0, i = 0; i < src.length; p++, i += 4) {
    if ((src[i + 3] ?? 0) > 0) {
      const L = rgbToOklab(src[i] ?? 0, src[i + 1] ?? 0, src[i + 2] ?? 0)[0];
      pixelL[p] = L;
      opaque.push(p);
      if (L < minL1) minL1 = L;
      if (L > maxL1) maxL1 = L;
    }
  }
  const minL2 = first.L;
  const maxL2 = lastColor.L;
  const range1 = maxL1 - minL1;
  const range2 = maxL2 - minL2;
  const paint = (p: number, r: number, g: number, b: number): void => {
    dst[p * 4] = r;
    dst[p * 4 + 1] = g;
    dst[p * 4 + 2] = b;
  };
  const lightness = (p: number): number => pixelL[p] ?? 0;

  if (options.mode === 'quantile' && opaque.length > 0) {
    const sorted = [...opaque].sort((x, y) => lightness(x) - lightness(y));
    const total = sorted.length;
    const ordered = options.invert ? [...active].reverse() : active;
    const totalWeight = ordered.reduce((s, c) => s + c.count, 0);
    const cdf: number[] = [];
    let acc = 0;
    for (const c of ordered) {
      acc += c.count / totalWeight;
      cdf.push(acc);
    }
    let idx = 0;
    while (idx < total) {
      const refL = lightness(sorted[idx] as number);
      let end = idx + 1;
      while (end < total && Math.abs(lightness(sorted[end] as number) - refL) < 1e-5) end++;
      // Median rank of this lightness level in [0, 1].
      const rank = ((idx + end - 1) / 2 + 0.5) / total;
      let chosen = ordered[ordered.length - 1] as PaletteColor;
      for (let k = 0; k < cdf.length; k++) {
        if (rank <= (cdf[k] as number) + 1e-9) {
          chosen = ordered[k] as PaletteColor;
          break;
        }
      }
      for (let j = idx; j < end; j++) paint(sorted[j] as number, chosen.r, chosen.g, chosen.b);
      idx = end;
    }
  } else {
    const ramp = options.mode === 'smooth' ? buildSmoothRamp(active) : null;
    for (const p of opaque) {
      const L1 = lightness(p);
      let targetL: number;
      if (options.normalize) {
        let t = range1 > 1e-5 ? (L1 - minL1) / range1 : 0.5;
        if (options.invert) t = 1 - t;
        targetL = minL2 + t * range2;
      } else {
        targetL = options.invert ? minL2 + maxL2 - L1 : L1;
      }
      if (ramp) {
        const [r, g, b] = sampleSmoothRamp(ramp, targetL);
        paint(p, r, g, b);
      } else {
        const c = nearestByLightness(active, targetL);
        paint(p, c.r, c.g, c.b);
      }
    }
  }
  return { width, height, data: dst };
}

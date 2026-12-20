// The manual adjustments of the fusion page, applied after the palette transfer: hue, saturation and
// lightness shifted in HSL, then contrast around 128. Stored through a Uint8ClampedArray like the page's
// ImageData, so values are clamped and rounded half to even.
import { hslToRgb, rgbToHsl } from './color';
import type { Pixels } from './palette';

export interface Adjustments {
  /** Degrees, -180..180. */
  readonly hue: number;
  /** Percent, -100..100. */
  readonly sat: number;
  readonly bri: number;
  readonly con: number;
}

export const NO_ADJUSTMENTS: Adjustments = Object.freeze({ hue: 0, sat: 0, bri: 0, con: 0 });

export const ADJUSTMENT_RANGES: Readonly<Record<keyof Adjustments, readonly [number, number]>> = Object.freeze({
  hue: [-180, 180],
  sat: [-100, 100],
  bri: [-100, 100],
  con: [-100, 100],
});

export const isNeutral = (a: Adjustments): boolean => a.hue === 0 && a.sat === 0 && a.bri === 0 && a.con === 0;

/** The contrast factor of the page: 259(c+255) / (255(259-c)). */
export const contrastFactor = (c: number): number => (259 * (c + 255)) / (255 * (259 - c));

/**
 * The adjusted image. With every value at 0 the base itself is returned (bit-exact, same object), as
 * the page keeps the exact palette colours. Pixels of alpha 0 are never touched.
 */
export function applyAdjustments(base: Pixels, adj: Adjustments): Pixels {
  if (isNeutral(adj)) return base;
  const hOffset = adj.hue / 360;
  const sOffset = adj.sat / 100;
  const lOffset = adj.bri / 100;
  const factor = contrastFactor(adj.con);
  const d = new Uint8ClampedArray(base.data);
  for (let i = 0; i < d.length; i += 4) {
    if ((d[i + 3] ?? 0) > 0) {
      let [h, s, l] = rgbToHsl(d[i] ?? 0, d[i + 1] ?? 0, d[i + 2] ?? 0);
      h = (h + hOffset) % 1;
      if (h < 0) h += 1;
      s = Math.max(0, Math.min(1, s + sOffset));
      l = Math.max(0, Math.min(1, l + lOffset));
      const [r, g, b] = hslToRgb(h, s, l);
      d[i] = Math.max(0, Math.min(255, factor * (r - 128) + 128));
      d[i + 1] = Math.max(0, Math.min(255, factor * (g - 128) + 128));
      d[i + 2] = Math.max(0, Math.min(255, factor * (b - 128) + 128));
    }
  }
  return { width: base.width, height: base.height, data: d };
}

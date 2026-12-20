// Colour variation engine of the palette page: the colours selected on image 1 are re-coloured
// along the ramp of the colours chosen on image 2 (sorted by L*), keeping their relief.
import { clamp, hexToRgb, hslToRgb, labToRgb, rgbToHex, rgbToHsl, rgbToLab, type Hsl, type Lab } from '../../core/colour';
import type { Palette } from './extract';
import type { Selection } from './select';

export type MappingMode = 'preserve_contrast' | 'source_range' | 'uniform';

export interface MappingSettings {
  /** The mode select's value; any value other than the two named modes maps L* around 50. */
  readonly mappingMode: string;
  readonly invertGradient: boolean;
  /** L* offset added at the end (slider, default 0). */
  readonly lightnessOffset: number;
  /** HSL saturation offset (slider, default 0). */
  readonly saturationOffset: number;
  /** Contrast in percent (slider, default 100). */
  readonly contrastScale: number;
  /** Hue shift in degrees between shadow and light (slider, default 6). */
  readonly hueShiftDeg: number;
}

export const DEFAULT_SETTINGS: MappingSettings = {
  mappingMode: 'preserve_contrast',
  invertGradient: false,
  lightnessOffset: 0,
  saturationOffset: 0,
  contrastScale: 100,
  hueShiftDeg: 6,
};

/** A colour of the target ramp. */
export interface Seed {
  readonly hex: string;
  readonly hsl: Hsl;
  readonly lab: Lab;
}

/** Source hex to forced target value (the mapping table's colour inputs, upper-cased). */
export type Overrides = ReadonlyMap<string, string>;

/**
 * The target ramp: the image 2 selection in its order (a key missing from the palette is parsed
 * from the hex); with nothing selected, the palette's vivid colours (L* > 14 and S > 18) or, if
 * none, all of it. Sorted by L* ascending (stable), reversed when the gradient is inverted.
 */
export function activeSeeds(palette2: Palette, selected2: Selection, invertGradient: boolean): Seed[] {
  let seeds: Seed[] = [...selected2].map((hex) => {
    const known = palette2.get(hex);
    if (known) return known;
    const { r, g, b } = hexToRgb(hex);
    return { hex, hsl: rgbToHsl(r, g, b), lab: rgbToLab(r, g, b) };
  });
  if (seeds.length === 0 && palette2.size > 0) {
    const all = [...palette2.values()];
    const vibrant = all.filter((c) => c.lab.L > 14 && c.hsl.s > 18);
    seeds = vibrant.length > 0 ? vibrant : all;
  }
  seeds.sort((a, b) => a.lab.L - b.lab.L);
  if (invertGradient) seeds.reverse();
  return seeds;
}

interface Sample {
  readonly hsl: Hsl;
  readonly lab: Lab;
}

/**
 * Source hex to target hex for every selected image 1 colour present in its palette, in L* order of
 * the sources. Identical to the page, except the seeds' L* bounds: the page spreads them into
 * Math.min(...)/Math.max(...), which throws RangeError beyond the engine's argument limit; the port
 * reads them with a loop (same values, any size). Cost is linear in the seeds: the session keeps
 * them at most MAX_SEEDS (see `importImage`).
 */
export function computeMapping(
  palette1: Palette,
  selected1: Selection,
  palette2: Palette,
  selected2: Selection,
  settings: MappingSettings,
  overrides: Overrides,
): Map<string, string> {
  const mapping = new Map<string, string>();
  if (selected1.size === 0) return mapping;
  const srcColors = [...selected1].flatMap((hex) => {
    const c = palette1.get(hex);
    return c ? [c] : [];
  });
  srcColors.sort((a, b) => a.lab.L - b.lab.L);
  const N = srcColors.length;
  const first = srcColors[0];
  const last = srcColors[N - 1];
  if (!first || !last) return mapping;

  const targetSeeds = activeSeeds(palette2, selected2, settings.invertGradient);
  const M = targetSeeds.length;
  const seed0 = targetSeeds[0];
  if (!seed0) return mapping;

  const minL1 = first.lab.L;
  const maxL1 = last.lab.L;
  const spanL1 = Math.max(1, maxL1 - minL1);
  const midL1 = (minL1 + maxL1) / 2;
  // The page spreads the seeds into Math.min/Math.max, which throws RangeError past the engine's
  // argument limit (JSC 65536, V8 near 123k); a loop reads the same bounds at any size.
  let minL2 = Infinity;
  let maxL2 = -Infinity;
  for (const c of targetSeeds) {
    if (c.lab.L < minL2) minL2 = c.lab.L;
    if (c.lab.L > maxL2) maxL2 = c.lab.L;
  }

  const sampleRamp = (tIn: number): Sample => {
    const t = clamp(tIn, 0, 1);
    if (M === 1) return seed0;
    const scaled = t * (M - 1);
    const idx = Math.min(M - 2, Math.floor(scaled));
    const frac = scaled - idx;
    const cA = targetSeeds[idx] ?? seed0;
    const cB = targetSeeds[idx + 1] ?? seed0;
    const L = cA.lab.L + (cB.lab.L - cA.lab.L) * frac;
    const a = cA.lab.a + (cB.lab.a - cA.lab.a) * frac;
    const b = cA.lab.b + (cB.lab.b - cA.lab.b) * frac;
    const rgbLab = labToRgb(L, a, b);
    const hslLab = rgbToHsl(rgbLab.r, rgbLab.g, rgbLab.b);
    const expectedSat = cA.hsl.s + (cB.hsl.s - cA.hsl.s) * frac;
    const finalSat = Math.max(hslLab.s, expectedSat * 0.92);
    const rgbFinal = hslToRgb(hslLab.h, finalSat, hslLab.l);
    return { hsl: rgbToHsl(rgbFinal.r, rgbFinal.g, rgbFinal.b), lab: rgbToLab(rgbFinal.r, rgbFinal.g, rgbFinal.b) };
  };

  srcColors.forEach((srcCol, index) => {
    const forced = overrides.get(srcCol.hex);
    if (forced !== undefined) {
      mapping.set(srcCol.hex, forced);
      return;
    }
    const relativePos = N === 1 ? 0.5 : (srcCol.lab.L - minL1) / spanL1;
    const uniformPos = N === 1 ? 0.5 : index / (N - 1);
    const t = settings.mappingMode === 'uniform' ? uniformPos : relativePos;
    const sampled = sampleRamp(t);
    const contrastFactor = settings.contrastScale / 100;
    let targetL: number;
    if (M === 1) {
      targetL = clamp(sampled.lab.L + (srcCol.lab.L - midL1) * contrastFactor, 6, 95);
    } else if (settings.mappingMode === 'preserve_contrast') {
      const rampSpan = Math.max(24, maxL2 - minL2);
      const rampMid = (minL2 + maxL2) / 2;
      const centeredT = (relativePos - 0.5) * contrastFactor;
      const dir = settings.invertGradient ? -1 : 1;
      targetL = rampMid + dir * centeredT * rampSpan;
    } else if (settings.mappingMode === 'source_range') {
      const mid2 = (minL2 + maxL2) / 2;
      targetL = mid2 + (sampled.lab.L - mid2) * contrastFactor;
    } else {
      targetL = 50 + (sampled.lab.L - 50) * contrastFactor;
    }
    targetL = clamp(targetL + settings.lightnessOffset, 3, 98);
    const baseRgb = labToRgb(targetL, sampled.lab.a, sampled.lab.b);
    const baseHsl = rgbToHsl(baseRgb.r, baseRgb.g, baseRgb.b);
    const shiftFactor = (t - 0.5) * 2;
    const shiftedHue = (sampled.hsl.h + shiftFactor * settings.hueShiftDeg + 360) % 360;
    const bellCurve = 1 - 0.22 * Math.pow(shiftFactor, 2);
    const targetSat = clamp(sampled.hsl.s * bellCurve + settings.saturationOffset, 0, 100);
    const finalRgb = hslToRgb(shiftedHue, targetSat, baseHsl.l);
    mapping.set(srcCol.hex, rgbToHex(finalRgb.r, finalRgb.g, finalRgb.b));
  });
  return mapping;
}

/**
 * Largest ramp the port accepts: image 2's palette (`importImage`, `addCustom2`) and
 * `computeMappingBounded`. Not an engine limit any more (the bounds are read by a loop): it keeps
 * every ramp transition, the swatch list and the mapping cost bounded.
 */
export const MAX_SEEDS = 65536;

/**
 * Boundary for untrusted input: refuses (null) when the ramp could hold more than MAX_SEEDS colours
 * (the selection, or the whole palette when nothing is selected: an accepted 4096x4096 image can
 * hold millions of colours); otherwise exactly `computeMapping`.
 */
export function computeMappingBounded(
  palette1: Palette,
  selected1: Selection,
  palette2: Palette,
  selected2: Selection,
  settings: MappingSettings,
  overrides: Overrides,
): Map<string, string> | null {
  const seedCount = selected2.size > 0 ? selected2.size : palette2.size;
  if (seedCount > MAX_SEEDS) return null;
  return computeMapping(palette1, selected1, palette2, selected2, settings, overrides);
}

/** CSS background of the ramp preview bar, as the page writes it. */
export function gradientPreview(seeds: readonly Seed[]): string {
  const c = seeds[0];
  if (!c) return '#0f172a';
  if (seeds.length === 1) {
    const dark = hslToRgb(c.hsl.h, c.hsl.s, Math.max(10, c.hsl.l - 25));
    const light = hslToRgb(c.hsl.h, c.hsl.s, Math.min(92, c.hsl.l + 25));
    return `linear-gradient(90deg, ${rgbToHex(dark.r, dark.g, dark.b)}, ${c.hex}, ${rgbToHex(light.r, light.g, light.b)})`;
  }
  const stops = seeds.map((s, idx) => `${s.hex} ${String(Math.round((idx / (seeds.length - 1)) * 100))}%`).join(', ');
  return `linear-gradient(90deg, ${stops})`;
}

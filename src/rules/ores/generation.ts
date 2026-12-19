// What follows exactly from the server's vein placement for one set of vein settings. The number
// of blocks placed depends on the rock met and on chunk-edge clipping: it is NOT computed here.
import type { Veins } from './config';

export interface GenerationStats {
  /** Expected veins per chunk: whole part + chance of one more (decimal part). */
  readonly expected: number;
  readonly whole: number;
  readonly frac: number;
  /** Share of chunks that get at least one vein. */
  readonly chunksWithVein: number;
  /** "One chunk in N" when below one vein per chunk; null otherwise. */
  readonly oneIn: number | null;
  /** Vein centre heights [min, max]. */
  readonly centre: readonly [number, number];
  readonly layers: number;
  /** Vein centres per layer and per chunk (uniform draw). */
  readonly perLayer: number;
  /** Worst-case bounds of the cells a vein can touch. */
  readonly blocksY: readonly [number, number];
}

export function generationStats(v: Pick<Veins, 'veinsPerChunk' | 'veinSize' | 'minY' | 'maxY'>): GenerationStats {
  const vpc = v.veinsPerChunk;
  const whole = Math.floor(vpc);
  const frac = vpc - whole;
  const layers = v.maxY - v.minY + 1;
  // Width < (sin + 1) * size/16 + 1 <= size/8 + 1; a step's y lies in [centre - 2, centre];
  // a cell is taken when |y_cell + 0.5 - y| < width/2.
  const wMax = v.veinSize / 8 + 1;
  const lo = Math.max(0, Math.floor(v.minY - 2 - 0.5 - wMax / 2) + 1);
  const hi = Math.min(255, Math.ceil(v.maxY - 0.5 + wMax / 2) - 1);
  return {
    expected: vpc,
    whole,
    frac,
    chunksWithVein: vpc >= 1 ? 1 : vpc,
    oneIn: vpc > 0 && vpc < 1 ? 1 / vpc : null,
    centre: [v.minY, v.maxY],
    layers,
    perLayer: layers > 0 ? vpc / layers : 0,
    blocksY: [lo, hi],
  };
}

/** Rounds to `digits` decimals (default 3) and writes a French decimal comma. */
export function formatNumber(v: number, digits = 3): string {
  const f = Math.pow(10, digits);
  return String(Math.round(v * f) / f).replace('.', ',');
}

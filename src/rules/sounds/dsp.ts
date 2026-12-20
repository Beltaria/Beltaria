// The retouches of a sound, on mono samples in [-1, 1], as pure functions that never change their input.
// The order is the pack's conversion order: cut the start and the end, remove the silence at both ends,
// bring the loudness to the pack's level, then fade out.
//
// Loudness is measured as ITU-R BS.1770 / EBU R128 integrated loudness (K-weighting, 400 ms blocks with
// 75 % overlap, absolute gate at -70 LUFS, relative gate at -10 LU). The pack aims every sound at
// -20 LUFS, the level of the game's own creature sounds; a sound shorter than one block is measured as
// one block of its own length.

/** The rate every pack sound is converted to. */
export const SAMPLE_RATE = 44_100;
/** The loudness every pack sound is brought to. */
export const TARGET_LUFS = -20;
/** A gain never pushes a peak above this (dBFS): the encoder must not clip. */
export const PEAK_CEILING_DB = -1;
/** Below this level (dBFS) a sample counts as silence when the ends are trimmed. */
export const SILENCE_DB = -50;

export interface Retouch {
  /** Seconds cut at the start. */
  readonly trimStart: number;
  /** Seconds cut at the end. */
  readonly trimEnd: number;
  /** Seconds of linear fade at the end, after the other retouches. */
  readonly fadeOut: number;
  readonly removeSilence: boolean;
  readonly normalise: boolean;
}

export const NEUTRAL: Retouch = Object.freeze({ trimStart: 0, trimEnd: 0, fadeOut: 0, removeSilence: false, normalise: false });
/** What an import starts with: the pack's own conversion (silence removed, loudness brought to level). */
export const IMPORT_DEFAULT: Retouch = Object.freeze({ ...NEUTRAL, removeSilence: true, normalise: true });

export const isNeutral = (r: Retouch): boolean =>
  r.trimStart === 0 && r.trimEnd === 0 && r.fadeOut === 0 && !r.removeSilence && !r.normalise;

const seconds = (n: number): string => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });

/** The refusal of a set of retouches for a sound of `length` seconds; null when they apply. */
export function retouchProblem(r: Retouch, length: number): string | null {
  for (const [label, value] of [['Couper le début', r.trimStart], ['Couper la fin', r.trimEnd], ['Fondu de sortie', r.fadeOut]] as const) {
    if (!Number.isFinite(value) || value < 0) return `${label} : un nombre de secondes positif ou nul est attendu.`;
  }
  const left = length - r.trimStart - r.trimEnd;
  if (left <= 0) return `Les deux coupes (${seconds(r.trimStart + r.trimEnd)} s) prennent tout le son (${seconds(length)} s).`;
  if (r.fadeOut > left) return `Fondu de sortie : ${seconds(r.fadeOut)} s, plus long que ce qui reste du son (${seconds(left)} s).`;
  return null;
}

/** A seconds field as typed: French or English decimal mark, empty means 0. NaN when it is not a number. */
export function parseSeconds(text: string): number {
  const t = text.trim().replace(',', '.');
  if (t === '') return 0;
  return /^\d+(\.\d*)?$|^\.\d+$/.test(t) ? Number(t) : Number.NaN;
}

/** The channels averaged into one. */
export function downmix(channels: readonly Float32Array[]): Float32Array {
  const first = channels[0];
  if (!first) return new Float32Array(0);
  if (channels.length === 1) return first.slice();
  const out = new Float32Array(first.length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + (ch[i] ?? 0);
  const k = 1 / channels.length;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * k;
  return out;
}

/** The samples without `start` seconds at the start and `end` at the end. */
export function trim(samples: Float32Array, rate: number, start: number, end: number): Float32Array {
  const from = Math.min(samples.length, Math.round(start * rate));
  const to = Math.max(from, samples.length - Math.round(end * rate));
  return samples.slice(from, to);
}

/** The samples between the first and the last one louder than `db` dBFS; empty when all are quieter. */
export function trimSilence(samples: Float32Array, db = SILENCE_DB): Float32Array {
  const threshold = 10 ** (db / 20);
  let first = 0;
  while (first < samples.length && Math.abs(samples[first] ?? 0) <= threshold) first++;
  let last = samples.length - 1;
  while (last >= first && Math.abs(samples[last] ?? 0) <= threshold) last--;
  return samples.slice(first, last + 1);
}

interface Biquad { readonly b0: number; readonly b1: number; readonly b2: number; readonly a1: number; readonly a2: number }

/** The two K-weighting filters of BS.1770 at any sample rate (as computed by libebur128). */
export function kWeighting(rate: number): readonly [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const gain = 3.999843853973347;
  let q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / rate);
  const vh = 10 ** (gain / 20);
  const vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const shelf: Biquad = { b0: (vh + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - vh)) / a0, b2: (vh - (vb * k) / q + k * k) / a0, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  f0 = 38.13547087602444;
  q = 0.5003270373238773;
  k = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + k / q + k * k;
  const highPass: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  return [shelf, highPass];
}

function filter(input: Float32Array | Float64Array, f: Biquad): Float64Array {
  const out = new Float64Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i] ?? 0;
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

const lufs = (meanSquare: number): number => -0.691 + 10 * Math.log10(meanSquare);

/** Integrated loudness in LUFS of mono samples; -Infinity for silence or nothing. */
export function loudness(samples: Float32Array, rate: number): number {
  if (samples.length === 0) return Number.NEGATIVE_INFINITY;
  const [shelf, highPass] = kWeighting(rate);
  const weighted = filter(filter(samples, shelf), highPass);
  // Prefix sums of squares: each block's mean square in O(1).
  const sums = new Float64Array(weighted.length + 1);
  for (let i = 0; i < weighted.length; i++) sums[i + 1] = (sums[i] ?? 0) + (weighted[i] ?? 0) ** 2;
  const block = Math.round(0.4 * rate);
  const step = Math.round(0.1 * rate);
  const blocks: number[] = [];
  if (weighted.length < block) blocks.push((sums[weighted.length] ?? 0) / weighted.length);
  else for (let s = 0; s + block <= weighted.length; s += step) blocks.push(((sums[s + block] ?? 0) - (sums[s] ?? 0)) / block);
  const loud = blocks.filter((ms) => ms > 0 && lufs(ms) > -70);
  if (loud.length === 0) return Number.NEGATIVE_INFINITY;
  const relative = lufs(loud.reduce((a, b) => a + b, 0) / loud.length) - 10;
  const kept = loud.filter((ms) => lufs(ms) > relative);
  return lufs(kept.reduce((a, b) => a + b, 0) / kept.length);
}

export const peak = (samples: Float32Array): number => {
  let p = 0;
  for (const x of samples) p = Math.max(p, Math.abs(x));
  return p;
};

/** The gain (linear) that brings the samples to `target` LUFS without a peak above the ceiling; 1 for silence. */
export function normaliseGain(samples: Float32Array, rate: number, target = TARGET_LUFS): number {
  const level = loudness(samples, rate);
  const top = peak(samples);
  if (!Number.isFinite(level) || top === 0) return 1;
  return Math.min(10 ** ((target - level) / 20), 10 ** (PEAK_CEILING_DB / 20) / top);
}

export function applyGain(samples: Float32Array, gain: number): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = (samples[i] ?? 0) * gain;
  return out;
}

/** A linear fade to silence over the last `seconds` (clamped to the length). */
export function fadeOut(samples: Float32Array, rate: number, seconds: number): Float32Array {
  const out = samples.slice();
  const n = Math.min(out.length, Math.round(seconds * rate));
  for (let i = 0; i < n; i++) {
    const at = out.length - n + i;
    out[at] = (out[at] ?? 0) * ((n - 1 - i) / n);
  }
  return out;
}

/** Every retouch in the pack's order. The input is never changed. */
export function processSound(samples: Float32Array, rate: number, r: Retouch): Float32Array {
  let out = trim(samples, rate, r.trimStart, r.trimEnd);
  if (r.removeSilence) out = trimSilence(out);
  if (r.normalise) out = applyGain(out, normaliseGain(out, rate));
  if (r.fadeOut > 0) out = fadeOut(out, rate, r.fadeOut);
  return out;
}

/** The loudest sample of each of `bars` equal slices, for the waveform. */
export function peaks(samples: Float32Array, bars: number): number[] {
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    const from = Math.floor((b * samples.length) / bars);
    const to = Math.max(from + 1, Math.floor(((b + 1) * samples.length) / bars));
    let p = 0;
    for (let i = from; i < to && i < samples.length; i++) p = Math.max(p, Math.abs(samples[i] ?? 0));
    out.push(p);
  }
  return out;
}

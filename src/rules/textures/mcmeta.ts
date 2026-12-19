// Writing a .png.mcmeta: from GIF frame delays (GIF page) and from the forge's settings.

/** Minecraft ticks are 50 ms. */
export const TICK_MS = 50;

/**
 * GIF delay in ms (as the GIF decoder gives it: hundredths x 10) to ticks: rounded to hundredths,
 * then to 5-hundredth ticks, at least 1. A non-numeric delay counts as 0.
 */
export function ticksFromDelayMs(ms: number): number {
  const cs = Math.round((ms || 0) / 10);
  return Math.max(1, Math.round(cs / 5));
}

export interface McmetaFrame {
  readonly index: number;
  readonly time: number;
}

export interface McmetaAnimation {
  readonly frametime?: number;
  readonly frames?: readonly McmetaFrame[];
  readonly interpolate?: true;
}

export interface McmetaObject {
  readonly animation: McmetaAnimation;
}

export class McmetaError extends Error {
  override readonly name = 'McmetaError';
}

/** Equal delays give `frametime`, varying delays give `frames: [{index, time}]`; interpolate only when set. */
export function fromDelays(delaysMs: readonly number[], interpolate: boolean): McmetaObject {
  if (delaysMs.length === 0) throw new McmetaError("Aucune frame : impossible d'écrire le .mcmeta.");
  const ticks = delaysMs.map((d) => ticksFromDelayMs(d));
  const first = ticks[0] as number;
  const base: McmetaAnimation = ticks.every((t) => t === first)
    ? { frametime: first }
    : { frames: ticks.map((time, index) => ({ index, time })) };
  return { animation: interpolate ? { ...base, interpolate: true } : base };
}

/** Compact writing, as the pack's own .mcmeta files. */
export function stringifyCompact(obj: McmetaObject): string {
  return JSON.stringify(obj);
}

/** The forge's .mcmeta: pretty-printed (2 spaces), `interpolate` always written, true or false. */
export function forgeMcmeta(frametime: number, interpolate: boolean): string {
  return JSON.stringify({ animation: { frametime, interpolate } }, null, 2);
}

/** How the GIF delays were converted, for the line under the .mcmeta (data; `delayInfoText` phrases it). */
export type DelayInfo =
  | { readonly kind: 'same'; readonly cs: number; readonly ticks: number }
  | { readonly kind: 'varying'; readonly cs: readonly number[]; readonly ticks: readonly number[] };

/** Null when there are no frames. Hundredths are rounded from the raw delay, without the NaN guard. */
export function delayInfo(delaysMs: readonly number[]): DelayInfo | null {
  if (delaysMs.length === 0) return null;
  const cs = delaysMs.map((d) => Math.round(d / 10));
  const ticks = delaysMs.map((d) => ticksFromDelayMs(d));
  const t0 = ticks[0] as number;
  return ticks.every((t) => t === t0) ? { kind: 'same', cs: cs[0] as number, ticks: t0 } : { kind: 'varying', cs, ticks };
}

export function delayInfoText(info: DelayInfo): string {
  return info.kind === 'same'
    ? `Délais du GIF : ${String(info.cs)} cs par frame → frametime ${String(info.ticks)} (${String(info.ticks * TICK_MS)} ms, arrondi au tick de 50 ms).`
    : `Délais variables (${info.cs.join(', ')} cs) → frames [{index, time}] en ticks : ${info.ticks.join(', ')}.`;
}

/** The forge's speed label: frames per second, one decimal. */
export function framesPerSecond(frametimeTicks: number): number {
  return Math.round((20 / frametimeTicks) * 10) / 10;
}

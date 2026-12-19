// Tick-by-tick playback of an animated texture as the 1.8.9 client runs it, and its interpolation
// blend. The state is an immutable value: `playerTick` returns the next one (no hidden counters).
import type { SequenceStep } from './validate';

export interface PlayerState {
  /** Position in the sequence. */
  readonly step: number;
  /** Ticks spent on the current step. */
  readonly tick: number;
}

export interface PlayerView {
  readonly step: number;
  /** Frame shown. */
  readonly index: number;
  /** Frame that follows. */
  readonly next: number;
  /** Weight of the shown frame: 1 without interpolation, otherwise 1 - tick / time. */
  readonly d0: number;
  readonly tick: number;
}

export class PlayerError extends Error {
  override readonly name = 'PlayerError';
}

export const PLAYER_START: PlayerState = Object.freeze({ step: 0, tick: 0 });

function checkSequence(sequence: readonly SequenceStep[]): void {
  if (sequence.length === 0) throw new PlayerError('Séquence vide.');
}

function stepAt(sequence: readonly SequenceStep[], i: number): SequenceStep {
  const st = sequence[i];
  if (!st) throw new PlayerError(`Étape ${String(i)} hors de la séquence (${String(sequence.length)} étapes).`);
  return st;
}

export function playerView(sequence: readonly SequenceStep[], interpolate: boolean, state: PlayerState): PlayerView {
  checkSequence(sequence);
  const step = stepAt(sequence, state.step);
  const next = stepAt(sequence, (state.step + 1) % sequence.length);
  const d0 = interpolate && state.tick > 0 && next.index !== step.index ? 1 - state.tick / step.time : 1;
  return { step: state.step, index: step.index, next: next.index, d0, tick: state.tick };
}

/** One tick: the step moves on once its time is reached (a time of 0 or less moves on every tick). */
export function playerTick(sequence: readonly SequenceStep[], state: PlayerState): PlayerState {
  checkSequence(sequence);
  const tick = state.tick + 1;
  if (tick >= stepAt(sequence, state.step).time) return { step: (state.step + 1) % sequence.length, tick: 0 };
  return { step: state.step, tick };
}

/**
 * Interpolated frame: RGB weighted (truncated), alpha of the shown frame. Both frames are RGBA of the
 * same length; a mismatch is refused rather than read past the end.
 */
export function blend(cur: Uint8ClampedArray, nxt: Uint8ClampedArray, d0: number): Uint8ClampedArray {
  if (cur.length !== nxt.length || cur.length % 4 !== 0) {
    throw new PlayerError(`Frames de tailles différentes : ${String(cur.length)} et ${String(nxt.length)} octets.`);
  }
  const out = new Uint8ClampedArray(cur.length);
  for (let i = 0; i < cur.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.trunc((cur[i + c] as number) * d0 + (nxt[i + c] as number) * (1 - d0));
    out[i + 3] = cur[i + 3] as number;
  }
  return out;
}

/** "étape 1/4 · frame 0 · tick 1 · mélange 50 % vers 1". */
export function frameLabel(view: PlayerView, length: number): string {
  const base = `étape ${String(view.step + 1)}/${String(length)} · frame ${String(view.index)} · tick ${String(view.tick)}`;
  return base + (view.d0 < 1 ? ` · mélange ${String(Math.round((1 - view.d0) * 100))} % vers ${String(view.next)}` : '');
}

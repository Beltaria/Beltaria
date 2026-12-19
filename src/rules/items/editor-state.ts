// Editor rules with no DOM: slider limits (the plugin's own), snapping, the 4-decimal rounding of
// values written by gestures, number parsing, and the undo/redo history (Memento pattern).
import { LIMITS } from './constants';
import { boundsOf } from './fit';
import type { Model } from './constants';
import type { Vec3 } from './common';

export interface Limit {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/** Slider bounds = the plugin's limits; shift's bounds are computed per entry (see shiftLimits). */
export const EDIT_LIMITS = Object.freeze({
  rotation: { min: -180, max: 180, step: 0.5 },
  translation: { min: -LIMITS.MAX_TRANSLATION, max: LIMITS.MAX_TRANSLATION, step: 0.05 },
  scale: { min: 0.05, max: LIMITS.MAX_SCALE, step: 0.01 },
  fit: { min: 0.25, max: LIMITS.MAX_FIT, step: 0.25 },
  turn: { min: -180, max: 180, step: 0.5 },
  shift: { step: 0.05 },
} as const);

export const SNAP = Object.freeze({ translation: 0.25, rotationDeg: 15, scale: 0.05, shift: 0.25 });

/** Values written by sliders and gestures: 4 decimals, -0 as 0. */
export function round4(v: number): number {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
}

/** A typed field's number: comma or dot, leading number only (parseFloat); null when not finite. */
export function readNum(text: string): number | null {
  const v = parseFloat(text.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** Outside the plugin's limits (1e-9 tolerance): shown as refused, never clamped silently. */
export function outOfLimits(lim: { readonly min?: number | null; readonly max: number }, v: number): boolean {
  return lim.min != null && (v < lim.min - 1e-9 || v > lim.max + 1e-9);
}

export interface ShiftLimit extends Limit {
  /** True when the bounds come from the model (every element corner stays in [-16 ; 32]). */
  readonly bc: boolean;
}

/** Per-axis shift bounds: every element corner stays in [-16 ; 32], rounded to the step. */
export function shiftLimits(model: Pick<Model, 'elements'> | null): readonly [ShiftLimit, ShiftLimit, ShiftLimit] {
  const step = EDIT_LIMITS.shift.step;
  const fallback: ShiftLimit = { min: -16, max: 16, step, bc: false };
  if (!model) return [fallback, fallback, fallback];
  const b = boundsOf(model.elements);
  const axis = (i: 0 | 1 | 2): ShiftLimit => {
    const min = round4(Math.ceil((LIMITS.MIN_COORDINATE - b.min[i]) / step - 1e-9) * step);
    const max = round4(Math.floor((LIMITS.MAX_COORDINATE - b.max[i]) / step + 1e-9) * step);
    return min <= max ? { min, max, step, bc: true } : fallback;
  };
  return [axis(0), axis(1), axis(2)];
}

/** Snapping during a gesture: an axis that did not move (within 1e-7) keeps its start value. */
export function snapChanged(v: readonly number[], start: readonly number[], step: number, min?: number | null): number[] {
  return v.map((x, i) => {
    const s0 = start[i] as number;
    if (Math.abs(x - s0) < 1e-7) return s0;
    const s = Math.round(x / step) * step;
    return min != null ? Math.max(min, s) : s;
  });
}

/** A turn value as text: "0, 0, -45" or "0, 90, 0 ; 0, 0, -45"; '' when not a list. */
export function turnText(t: unknown): string {
  if (!Array.isArray(t)) return '';
  if (Array.isArray(t[0])) return (t as unknown[][]).map((x) => x.join(', ')).join(' ; ');
  return t.join(', ');
}

/** A pixel size for the screen: 2 decimals, comma separator. */
export function fmtPx(v: number): string {
  return String(Math.round(v * 100) / 100).replace('.', ',');
}

export const HIST_MAX = 200;

/** Undo/redo snapshots of an entry (Memento pattern): JSON texts, immutable. */
export interface History {
  readonly undo: readonly string[];
  readonly redo: readonly string[];
  readonly committed: string;
}

export function newHistory(entry: unknown): History {
  return { undo: [], redo: [], committed: JSON.stringify(entry) };
}

/** Records the entry when it changed since the last commit; the oldest snapshot goes past HIST_MAX. */
export function commit(h: History, entry: unknown): History {
  const now = JSON.stringify(entry);
  if (now === h.committed) return h;
  const undo = [...h.undo, h.committed];
  if (undo.length > HIST_MAX) undo.shift();
  return { undo, redo: [], committed: now };
}

export interface Travel {
  readonly history: History;
  /** The entry to show, null when there was nothing to undo or redo. */
  readonly entry: unknown;
  readonly moved: boolean;
}

function travel(h0: History, entry: unknown, back: boolean): Travel {
  // A gesture in progress is committed first.
  const h = commit(h0, entry);
  const from = back ? h.undo : h.redo;
  const to = back ? h.redo : h.undo;
  const last = from[from.length - 1];
  if (last === undefined) return { history: h, entry: null, moved: false };
  const rest = from.slice(0, -1);
  const pushed = [...to, h.committed];
  const history: History = back ? { undo: rest, redo: pushed, committed: last } : { undo: pushed, redo: rest, committed: last };
  return { history, entry: JSON.parse(last) as unknown, moved: true };
}

export function undo(h: History, entry: unknown): Travel {
  return travel(h, entry, true);
}

export function redo(h: History, entry: unknown): Travel {
  return travel(h, entry, false);
}

/** Where an item lands in the inventory square, in screen pixels (from a bounding box). */
export function guiBox(b: { readonly min: Vec3; readonly max: Vec3 }): { readonly w: number; readonly h: number; readonly cx: number; readonly cy: number } {
  return { w: b.max[0] - b.min[0], h: b.max[1] - b.min[1], cx: (b.min[0] + b.max[0]) / 2, cy: (b.min[1] + b.max[1]) / 2 };
}

/** Points measured for a flat item in the inventory: the item's thin slab. */
export const FLAT_GUI_POINTS: readonly Vec3[] = Object.freeze([
  [0, 0, 7.5 / 16],
  [1, 1, 8.5 / 16],
]);

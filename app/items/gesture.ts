// The handle's gestures, pure: a gesture is measured from its start (never by increments, so nothing
// drifts) and turned into JSON values by the exact inverse of the render chain (gizmoInverse), then
// rounded to 4 decimals and snapped when the magnet is on. Pointer drags, keyboard steps and the
// simulated gestures of the tests all go through gestureEdit.
import type { JsonObject, Vec3 } from '../../src/rules/items/common';
import type { Context, Transform } from '../../src/rules/items/constants';
import { round4, SNAP, snapChanged } from '../../src/rules/items/editor-state';
import { currentDisplay } from '../../src/rules/items/folder';
import { gizmoFrame, gizmoInverse, type GizmoFrame, type GizmoOp } from '../../src/rules/items/gizmo';
import { apply, headSupport, sceneMatrix, type ContextOptions } from '../../src/rules/items/render-chain';
import { identityT } from '../../src/rules/items/vanilla';
import type { Computed } from './compute';
import type { GizmoMode } from './wording';

export type ActiveMode = Exclude<GizmoMode, 'off'>;
export type AxisName = 'X' | 'Y' | 'Z';
export const AXES: readonly AxisName[] = ['X', 'Y', 'Z'];

export interface Gesture {
  readonly mode: ActiveMode;
  readonly ctx: Context;
  readonly t: Transform;
  readonly opts: ContextOptions;
  readonly turns: readonly Vec3[];
  readonly shift: Vec3;
  readonly frame: GizmoFrame;
}

const copyT = (t: Transform): Transform => ({ rotation: [...t.rotation], translation: [...t.translation], scale: [...t.scale] });

/** What a gesture starts from: the context's final transform as drawn, its pivots, the entry's shift. */
export function gestureStart(mode: ActiveMode, ctx: Context, computed: Computed, entry: JsonObject, category: string): Gesture {
  const cd = currentDisplay(computed.build, false);
  const t = cd ? copyT(cd.display[ctx]) : identityT();
  const opts: ContextOptions = { gui3d: cd ? cd.gui3d : true, support: headSupport(category), age: 0 };
  const turns = computed.build.entry?.fits.slots[ctx]?.turns ?? [];
  const s = entry.shift;
  const shift: Vec3 = Array.isArray(s) && s.length === 3 && s.every((x) => typeof x === 'number') ? [s[0] as number, s[1] as number, s[2] as number] : [0, 0, 0];
  return { mode, ctx, t, opts, turns, shift, frame: gizmoFrame(ctx, t, opts) };
}

/** The handle's axes in the scene: those of the JSON translation, or of the rotated model. */
export function axisOf(g: Pick<Gesture, 'mode' | 'frame'>, axis: AxisName): Vec3 {
  const m = g.mode === 'translate' ? g.frame.item : g.frame.model;
  const k = AXES.indexOf(axis);
  return [m[0][k] ?? 0, m[1][k] ?? 0, m[2][k] ?? 0];
}

/** Where the handle sits: the model's pivot, or the centre of the shifted geometry for shift. */
export function anchorOf(mode: GizmoMode, ctx: Context, t: Transform, opts: ContextOptions, bounds: { readonly min: Vec3; readonly max: Vec3 } | null): Vec3 {
  if (mode === 'shift' && bounds) return apply(sceneMatrix(ctx, t, opts), [0, 1, 2].map((i) => ((bounds.min[i] ?? 0) + (bounds.max[i] ?? 0)) / 32));
  return gizmoFrame(ctx, t, opts).anchor;
}

export type GestureEdit =
  | { readonly kind: 'shift'; readonly value: number[] }
  | { readonly kind: 'component'; readonly comp: 'translation' | 'rotation' | 'scale'; readonly value: number[] };

/** The values a manipulation (from the gesture's start) writes. */
export function gestureEdit(g: Gesture, op: GizmoOp, snap: boolean): GestureEdit {
  const res = gizmoInverse(g.ctx, g.t, g.opts, op, g.turns);
  if (g.mode === 'shift') {
    if (!('shift' in res)) throw new Error('shift gesture without a shift result');
    let v = g.shift.map((s, i) => s + (res.shift[i] ?? 0));
    if (snap) v = snapChanged(v, g.shift, SNAP.shift);
    return { kind: 'shift', value: v.map(round4) };
  }
  if ('shift' in res) throw new Error(`${g.mode} gesture with a shift result`);
  if (g.mode === 'translate') {
    let v: readonly number[] = res.translation;
    if (snap) v = snapChanged(v, g.t.translation, SNAP.translation);
    return { kind: 'component', comp: 'translation', value: v.map(round4) };
  }
  if (g.mode === 'rotate') {
    const v = g.turns.length && res.contextRotation ? res.contextRotation : res.rotation;
    return { kind: 'component', comp: 'rotation', value: v.map(round4) };
  }
  let v: readonly number[] = res.scale;
  if (snap) v = snapChanged(v, g.t.scale, SNAP.scale, SNAP.scale);
  return { kind: 'component', comp: 'scale', value: v.map(round4) };
}

/** Uniform scale takes the factor that moved most; a flipped or null factor is ignored (null). */
export function scaleFactor(f: Vec3, uniform: boolean): Vec3 | null {
  let out = f;
  if (uniform) {
    const k = [0, 1, 2].reduce((a, i) => (Math.abs((f[i] ?? 1) - 1) > Math.abs((f[a] ?? 1) - 1) ? i : a), 0);
    const v = f[k] ?? 1;
    out = [v, v, v];
  }
  return out.every((x) => x > 0) ? out : null;
}

export const snapAngle = (deg: number, snap: boolean): number => (snap ? Math.round(deg / SNAP.rotationDeg) * SNAP.rotationDeg : deg);

/** A manipulation of `amount` along one handle axis: scene units (translate, shift), degrees (rotate), factor − 1 (scale). */
export function axisOp(g: Gesture, axis: AxisName, amount: number, uniform: boolean): GizmoOp | null {
  const a = axisOf(g, axis);
  switch (g.mode) {
    case 'translate':
    case 'shift':
      return { mode: g.mode, world: [a[0] * amount, a[1] * amount, a[2] * amount] };
    case 'rotate':
      return { mode: 'rotate', axis: a, angle: amount };
    case 'scale': {
      const k = AXES.indexOf(axis);
      const f: Vec3 = [k === 0 ? 1 + amount : 1, k === 1 ? 1 + amount : 1, k === 2 ? 1 + amount : 1];
      const factor = scaleFactor(f, uniform);
      return factor ? { mode: 'scale', factor } : null;
    }
  }
}

/** One keyboard step along an axis: a magnet step of the mode (1/4 unit, 15°, +0.05 of scale, 1/4 px). */
export function keyStep(g: Gesture, axis: AxisName, dir: 1 | -1, uniform: boolean): GizmoOp | null {
  switch (g.mode) {
    case 'translate':
      return axisOp(g, axis, dir * SNAP.translation * g.frame.unit, uniform);
    case 'shift':
      return axisOp(g, axis, dir * SNAP.shift * g.frame.shiftUnit, uniform);
    case 'rotate':
      return axisOp(g, axis, dir * SNAP.rotationDeg, uniform);
    case 'scale': {
      const s = g.t.scale[AXES.indexOf(axis)] ?? 1;
      return axisOp(g, axis, (dir * SNAP.scale) / (s || 1), uniform);
    }
  }
}

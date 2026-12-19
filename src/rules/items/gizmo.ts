// Direct manipulation: the exact inverse of the render chain. A model point p (blocks, 0..1 for
// 0..16 px) is drawn at
//   W(p) = P . ( c(t)/16 + Rot(r) . S(s) . Rr . p ),   Rr = renderItemMatrix (x0.5 then -0.5)
// with P = scenePrefix (affine), c = the translation and Rot = Ry . Rx . Rz. The anchor
// A = W(0.5, 0.5, 0.5) = P . c/16 is the client's pivot for rotation and scale. With L the linear
// part of P:
//   translate: dW = L . dc / 16          =>  dc = 16 . L^-1 . dW
//   rotate:    W' - A = Q . (W - A)      =>  Rot(r') = L^-1 . Q . L . Rot(r)
//   scale:     factors in the model's axes around A  =>  s' = s o f
//   shift:     the geometry moves by ds px  =>  dW = Lm . ds / 16, Lm = linear part of sceneMatrix
import { fail, vec3, type Mat3, type Mat4, type Vec3 } from './common';
import type { Transform } from './constants';
import { Rot } from './fit';
import { apply, sceneMatrix, scenePrefix, type ContextOptions } from './render-chain';

/** The 3x3 linear part of a column-major 4x4 matrix, as rows. */
export function lin3(m: Mat4): Mat3 {
  const g = (k: number): number => m[k] as number;
  return [
    [g(0), g(4), g(8)],
    [g(1), g(5), g(9)],
    [g(2), g(6), g(10)],
  ];
}

export function det3(a: Mat3): number {
  return a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
}

export function inv3(a: Mat3): Mat3 {
  const d = det3(a);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-12) fail('matrice non inversible : manipulation impossible dans ce contexte');
  const c = (r1: 0 | 1 | 2, c1: 0 | 1 | 2, r2: 0 | 1 | 2, c2: 0 | 1 | 2): number => a[r1][c1] * a[r2][c2] - a[r1][c2] * a[r2][c1];
  return [
    [c(1, 1, 2, 2) / d, -c(0, 1, 2, 2) / d, c(0, 1, 1, 2) / d],
    [-c(1, 0, 2, 2) / d, c(0, 0, 2, 2) / d, -c(0, 0, 1, 2) / d],
    [c(1, 0, 2, 1) / d, -c(0, 0, 2, 1) / d, c(0, 0, 1, 1) / d],
  ];
}

export function mul3v(a: Mat3, v: Vec3): Vec3 {
  return vec3((i) => a[i][0] * v[0] + a[i][1] * v[1] + a[i][2] * v[2]);
}

export function transpose3(a: Mat3): Mat3 {
  const col = (i: 0 | 1 | 2): Vec3 => [a[0][i], a[1][i], a[2][i]];
  return [col(0), col(1), col(2)];
}

/** Rotation about an axis (unit or not) by an angle in degrees, 3x3 (Rodrigues, glRotatef's sense). */
export function axisAngle3(axis: Vec3, deg: number): Mat3 {
  const n = Math.hypot(axis[0], axis[1], axis[2]);
  if (!(n > 0)) fail('axe de rotation nul');
  const x = axis[0] / n;
  const y = axis[1] / n;
  const z = axis[2] / n;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

/** Ry . Rx . Rz decomposition, without the thousandth rounding of the written angles. */
export function eulerExact(m: Mat3): Vec3 {
  const x = Math.asin(Math.max(-1, Math.min(1, -m[1][2])));
  let y: number;
  let z: number;
  if (Math.abs(Math.cos(x)) < 1e-9) {
    z = 0;
    y = x > 0 ? Math.atan2(m[0][1], m[0][0]) : Math.atan2(-m[0][1], m[0][0]);
  } else {
    y = Math.atan2(m[0][2], m[2][2]);
    z = Math.atan2(m[1][0], m[1][1]);
  }
  const deg = (v: number): number => {
    const d = (v * 180) / Math.PI;
    return Object.is(d, -0) ? 0 : d;
  };
  return [deg(x), deg(y), deg(z)];
}

/** Orthonormal frame (columns) of a similarity, flipped on one axis if it reverses orientation. */
export function orthoFrame(a: Mat3): Mat3 {
  const cols = ([0, 1, 2] as const).map((j): Vec3 => {
    const v: Vec3 = [a[0][j], a[1][j], a[2][j]];
    const n = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  });
  let c0 = cols[0] as Vec3;
  const c1 = cols[1] as Vec3;
  const c2 = cols[2] as Vec3;
  if (det3(a) < 0) c0 = [-c0[0], -c0[1], -c0[2]];
  return [
    [c0[0], c1[0], c2[0]],
    [c0[1], c1[1], c2[1]],
    [c0[2], c1[2], c2[2]],
  ];
}

export interface GizmoFrame {
  readonly anchor: Vec3;
  /** Axes of the JSON translation. */
  readonly item: Mat3;
  /** Axes of the model after rotation: those of scale, shift and rotation. */
  readonly model: Mat3;
  /** Blocks per JSON translation unit. */
  readonly unit: number;
  /** Blocks per shift pixel. */
  readonly shiftUnit: number;
}

/** Anchor and frames of the handle. */
export function gizmoFrame(ctx: string, t: Transform, opts?: ContextOptions | null): GizmoFrame {
  const P = scenePrefix(ctx, t, opts);
  const L = lin3(P);
  const W = lin3(sceneMatrix(ctx, t, opts));
  return {
    anchor: apply(sceneMatrix(ctx, t, opts), [0.5, 0.5, 0.5]),
    item: orthoFrame(L),
    model: orthoFrame(Rot.multiply(L, Rot.matrix(t.rotation))),
    unit: Math.cbrt(Math.abs(det3(L))) / 16,
    shiftUnit: Math.cbrt(Math.abs(det3(W))) / 16,
  };
}

export type GizmoOp =
  | { readonly mode: 'translate'; readonly world: Vec3 }
  | { readonly mode: 'rotate'; readonly matrix: Mat3 }
  | { readonly mode: 'rotate'; readonly matrix?: undefined; readonly axis: Vec3; readonly angle: number }
  | { readonly mode: 'scale'; readonly factor: Vec3 }
  | { readonly mode: 'shift'; readonly world: Vec3 };

export interface GizmoTransform {
  readonly rotation: Vec3;
  readonly translation: Vec3;
  readonly scale: Vec3;
  /** With turns: the context rotation that, composed with the pivots, gives the wanted final rotation. */
  readonly contextRotation?: Vec3;
}

export type GizmoResult = GizmoTransform | { readonly shift: Vec3 };

/**
 * Exact inverse of the render chain for a manipulation in the scene. Values are not rounded.
 * `turns`: the context's pivots; the context rotation is then returned too.
 */
export function gizmoInverse(ctx: string, t: Transform, opts: ContextOptions | null | undefined, op: GizmoOp | null | undefined, turns?: readonly Vec3[] | null): GizmoResult {
  const L = lin3(scenePrefix(ctx, t, opts));
  const base: GizmoTransform = { rotation: [...t.rotation], translation: [...t.translation], scale: [...t.scale] };
  // The legacy message prints `op && op.mode`: "null" for a null op.
  const mode: unknown = op ? op.mode : op;
  switch (op?.mode) {
    case 'translate': {
      const d = mul3v(inv3(L), op.world);
      return { ...base, translation: vec3((i) => t.translation[i] + 16 * d[i]) };
    }
    case 'rotate': {
      const Q = op.matrix ?? axisAngle3(op.axis, op.angle);
      const finalRot = Rot.multiply(Rot.multiply(inv3(L), Rot.multiply(Q, L)), Rot.matrix(t.rotation));
      let contextRotation: Vec3 | undefined;
      if (turns?.length) {
        let turned = Rot.identity();
        for (const tr of turns) turned = Rot.multiply(Rot.matrix(tr), turned);
        contextRotation = eulerExact(Rot.multiply(finalRot, transpose3(turned)));
      }
      const rotation = eulerExact(finalRot);
      return contextRotation ? { ...base, contextRotation, rotation } : { ...base, rotation };
    }
    case 'scale':
      return { ...base, scale: vec3((i) => t.scale[i] * op.factor[i]) };
    case 'shift': {
      const d = mul3v(inv3(lin3(sceneMatrix(ctx, t, opts))), op.world);
      return { shift: vec3((i) => 16 * d[i]) };
    }
    default:
      return fail(`manipulation inconnue : ${String(mode)}`);
  }
}

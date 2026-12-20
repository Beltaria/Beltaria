// 4 × 4 matrices of the preview, column-major like the shared render chain and WebGL. Every function
// writes into a caller-owned Float32Array: the render loop allocates nothing per frame (each caller keeps
// its scratch arrays for its whole life).
import type { Mat4 } from '../../../src/rules/items/common';

export type M4 = Float32Array;

export const newM4 = (): M4 => identity(new Float32Array(16));

export function identity(out: M4): M4 {
  out.fill(0);
  out[0] = out[5] = out[10] = out[15] = 1;
  return out;
}

/** out = a · b (out may be a or b). */
export function multiply(out: M4, a: ArrayLike<number>, b: ArrayLike<number>): M4 {
  const a00 = a[0] ?? 0, a01 = a[1] ?? 0, a02 = a[2] ?? 0, a03 = a[3] ?? 0;
  const a10 = a[4] ?? 0, a11 = a[5] ?? 0, a12 = a[6] ?? 0, a13 = a[7] ?? 0;
  const a20 = a[8] ?? 0, a21 = a[9] ?? 0, a22 = a[10] ?? 0, a23 = a[11] ?? 0;
  const a30 = a[12] ?? 0, a31 = a[13] ?? 0, a32 = a[14] ?? 0, a33 = a[15] ?? 0;
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4] ?? 0, b1 = b[c * 4 + 1] ?? 0, b2 = b[c * 4 + 2] ?? 0, b3 = b[c * 4 + 3] ?? 0;
    out[c * 4] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    out[c * 4 + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    out[c * 4 + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    out[c * 4 + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }
  return out;
}

export function copy(out: M4, m: Mat4 | ArrayLike<number>): M4 {
  for (let i = 0; i < 16; i++) out[i] = m[i] ?? 0;
  return out;
}

export function perspective(out: M4, fovDeg: number, aspect: number, near: number, far: number): M4 {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

export function ortho(out: M4, l: number, r: number, b: number, t: number, n: number, f: number): M4 {
  out.fill(0);
  out[0] = 2 / (r - l);
  out[5] = 2 / (t - b);
  out[10] = -2 / (f - n);
  out[12] = -(r + l) / (r - l);
  out[13] = -(t + b) / (t - b);
  out[14] = -(f + n) / (f - n);
  out[15] = 1;
  return out;
}

/** View matrix of a camera at `eye` looking at `target`, Y up. */
export function lookAt(out: M4, ex: number, ey: number, ez: number, tx: number, ty: number, tz: number): M4 {
  let zx = ex - tx, zy = ey - ty, zz = ez - tz;
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  // x = up × z
  let xx = zz, xy = 0, xz = -zx;
  len = Math.hypot(xx, xy, xz);
  if (len < 1e-9) {
    xx = 1; xz = 0; len = 1;
  }
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

/**
 * The ground item at `age` ticks from its matrix at age 0: the client raises it by sin(age / 10) × 0.1
 * + 0.1 and spins it by age / 20 radians around Y. A Y translation commutes with a Y rotation, so
 * M(age) = T(0, bob − 0.1, 0) · Ry(spin) · M(0), written in place.
 */
export function groundAt(out: M4, base: ArrayLike<number>, age: number): M4 {
  const bob = Math.sin(age / 10) * 0.1;
  const a = age / 20;
  const c = Math.cos(a), s = Math.sin(a);
  for (let col = 0; col < 4; col++) {
    const x = base[col * 4] ?? 0, y = base[col * 4 + 1] ?? 0, z = base[col * 4 + 2] ?? 0, w = base[col * 4 + 3] ?? 0;
    out[col * 4] = c * x + s * z;
    out[col * 4 + 1] = y + bob * w;
    out[col * 4 + 2] = -s * x + c * z;
    out[col * 4 + 3] = w;
  }
  return out;
}

/** A point through a matrix, perspective divide included, into `out` (x, y, z, w before divide). */
export function project(out: Float32Array, m: ArrayLike<number>, x: number, y: number, z: number): Float32Array {
  const px = (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0);
  const py = (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
  const pz = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0);
  const pw = (m[3] ?? 0) * x + (m[7] ?? 0) * y + (m[11] ?? 0) * z + (m[15] ?? 0);
  out[0] = px / pw;
  out[1] = py / pw;
  out[2] = pz / pw;
  out[3] = pw;
  return out;
}

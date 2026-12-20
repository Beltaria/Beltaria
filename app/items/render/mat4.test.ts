// The preview's 4 × 4 matrices (column-major, written in place): identity, product, projections, the
// camera, the ground item's bob and spin. Examples, then algebraic properties.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { copy, groundAt, identity, lookAt, multiply, newM4, ortho, perspective, project } from './mat4';

const m4 = fc.array(fc.double({ min: -10, max: 10, noNaN: true }), { minLength: 16, maxLength: 16 }).map((a) => Float32Array.from(a));
const close = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-3): void => {
  for (let i = 0; i < 16; i++) expect(Math.abs((a[i] ?? 0) - (b[i] ?? 0))).toBeLessThan(eps);
};
const apply = (m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] => {
  const out = project(new Float32Array(4), m, x, y, z);
  return [out[0] ?? NaN, out[1] ?? NaN, out[2] ?? NaN];
};

describe('mat4', () => {
  it('newM4 is the identity, and identity resets a used matrix', () => {
    expect(Array.from(newM4())).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const m = Float32Array.from({ length: 16 }, (_, i) => i);
    expect(identity(m)).toBe(m);
    expect(Array.from(m)).toEqual(Array.from(newM4()));
  });

  it('multiply composes column-major: (T · S) scales then moves', () => {
    const t = newM4(); t[12] = 3; t[13] = -2; t[14] = 1;
    const s = newM4(); s[0] = 2; s[5] = 4; s[10] = 0.5;
    expect(apply(multiply(newM4(), t, s), 1, 1, 2)).toEqual([5, 2, 2]);
  });

  it('multiply may write into one of its inputs', () => {
    const a = newM4(); a[12] = 1;
    const b = newM4(); b[0] = 2;
    const expected = multiply(newM4(), a, b);
    expect(Array.from(multiply(a, a, b))).toEqual(Array.from(expected));
  });

  it('property: identity is neutral and the product is associative', async () => {
    await fc.assert(fc.property(m4, m4, m4, (a, b, c) => {
      close(multiply(newM4(), newM4(), a), a, 1e-6);
      close(multiply(newM4(), a, newM4()), a, 1e-6);
      const left = multiply(newM4(), multiply(newM4(), a, b), c);
      const right = multiply(newM4(), a, multiply(newM4(), b, c));
      // float32 rounding grows with the size of the terms summed: bound by the largest possible term
      const big = (m: Float32Array): number => Math.max(1, ...Array.from(m, Math.abs));
      close(left, right, 1e-5 * 16 * big(a) * big(b) * big(c));
    }));
  });

  it('copy takes 16 numbers, missing ones as 0', () => {
    const out = copy(new Float32Array(16), [1, 2, 3]);
    expect(Array.from(out)).toEqual([1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('ortho maps its box onto the clip cube', () => {
    const m = ortho(newM4(), -2, 6, -1, 3, -10, 10);
    expect(apply(m, -2, -1, 0).slice(0, 2)).toEqual([-1, -1]);
    expect(apply(m, 6, 3, 0).slice(0, 2)).toEqual([1, 1]);
    expect(apply(m, 0, 0, -10)[2]).toBeCloseTo(1, 6);
  });

  it('perspective puts the near plane at -1 and the far plane at +1', () => {
    const m = perspective(newM4(), 70, 16 / 9, 0.01, 100);
    expect(apply(m, 0, 0, -0.01)[2]).toBeCloseTo(-1, 4);
    expect(apply(m, 0, 0, -100)[2]).toBeCloseTo(1, 4);
    // a point on the top edge of the field of view
    expect(apply(m, 0, Math.tan((35 * Math.PI) / 180), -1)[1]).toBeCloseTo(1, 5);
  });

  it('lookAt sends the target in front of the camera and the eye to the origin', () => {
    const v = lookAt(newM4(), 2, 1, 3, 0, 0.5, 0);
    expect(apply(v, 2, 1, 3).map((x) => Math.abs(x) < 1e-6 ? 0 : x)).toEqual([0, 0, 0]);
    const t = apply(v, 0, 0.5, 0);
    expect(t[0]).toBeCloseTo(0, 6);
    expect(t[1]).toBeCloseTo(0, 6);
    expect(t[2]).toBeCloseTo(-Math.hypot(2, 0.5, 3), 5);
  });

  it('lookAt straight down still gives a valid view (no NaN)', () => {
    const v = lookAt(newM4(), 0, 5, 0, 0, 0, 0);
    expect(Array.from(v).every(Number.isFinite)).toBe(true);
    expect(apply(v, 0, 0, 0)[2]).toBeCloseTo(-5, 6);
  });

  it('property: lookAt is a rigid motion (distances kept)', async () => {
    const coord = fc.double({ min: -5, max: 5, noNaN: true });
    await fc.assert(fc.property(coord, coord, coord, coord, coord, coord, (ex, ey, ez, px, py, pz) => {
      fc.pre(Math.hypot(ex, ey, ez) > 0.1);
      const v = lookAt(newM4(), ex, ey, ez, 0, 0, 0);
      const p = apply(v, px, py, pz);
      expect(Math.hypot(...p)).toBeCloseTo(Math.hypot(px - ex, py - ey, pz - ez), 3);
    }));
  });

  it('groundAt at age 0 is the base matrix; it bobs by sin(age/10) × 0.1 and spins by age/20', () => {
    const base = newM4(); base[12] = 0.5; base[13] = 0.25;
    close(groundAt(newM4(), base, 0), base, 1e-7);
    const age = 15.7;
    const m = groundAt(newM4(), base, age);
    const p = apply(m, 0, 0, 0);
    const a = age / 20;
    expect(p[0]).toBeCloseTo(Math.cos(a) * 0.5, 5);
    expect(p[1]).toBeCloseTo(0.25 + Math.sin(age / 10) * 0.1, 5);
    expect(p[2]).toBeCloseTo(-Math.sin(a) * 0.5, 5);
  });

  it('property: groundAt keeps the height of every point above the bob', async () => {
    await fc.assert(fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (age, x, z) => {
      const base = newM4(); base[12] = x; base[14] = z;
      const p = apply(groundAt(newM4(), base, age), 0, 0, 0);
      expect(p[1]).toBeCloseTo(Math.sin(age / 10) * 0.1, 5);
      expect(Math.hypot(p[0], p[2])).toBeCloseTo(Math.hypot(x, z), 5);
    }));
  });
});

// Baking a model's elements into quads the way the 1.8.9 client does: vertices per face direction,
// element rotation with optional rescale, UVs turned by the face rotation.
import { at, type Mat4, type Vec3 } from './common';
import type { Element, ElementRotation, FaceDirection } from './constants';
import { apply } from './render-chain';

type Corner = readonly ['W' | 'E', 'D' | 'U', 'N' | 'S'];

/** Vertices per face: W/E = from.x/to.x, D/U = y, N/S = z. */
export const FACE_VERTS: Readonly<Record<FaceDirection, readonly Corner[]>> = Object.freeze({
  down: [['W', 'D', 'S'], ['W', 'D', 'N'], ['E', 'D', 'N'], ['E', 'D', 'S']],
  up: [['W', 'U', 'N'], ['W', 'U', 'S'], ['E', 'U', 'S'], ['E', 'U', 'N']],
  north: [['E', 'U', 'N'], ['E', 'D', 'N'], ['W', 'D', 'N'], ['W', 'U', 'N']],
  south: [['W', 'U', 'S'], ['W', 'D', 'S'], ['E', 'D', 'S'], ['E', 'U', 'S']],
  west: [['W', 'U', 'N'], ['W', 'D', 'N'], ['W', 'D', 'S'], ['W', 'U', 'S']],
  east: [['E', 'U', 'S'], ['E', 'D', 'S'], ['E', 'D', 'N'], ['E', 'U', 'N']],
});

const f = Math.fround;
/** Rescale factors of a 22.5 and a 45 degree element rotation, as floats. */
export const SCALE_22_5 = f(1 / f(Math.cos(0.39269909262657166)) - 1);
export const SCALE_45 = f(1 / f(Math.cos(Math.PI / 4)) - 1);

/** An element rotation applied to a point (blocks); the origin is in pixels. */
export function rotatePart(p: Vec3, rot: ElementRotation | null): Vec3 {
  if (!rot) return p;
  const o: Vec3 = [rot.origin[0] * 0.0625, rot.origin[1] * 0.0625, rot.origin[2] * 0.0625];
  const a = (rot.angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const v: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  let r: Vec3;
  let k: Vec3;
  if (rot.axis === 'x') {
    r = [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]];
    k = [0, 1, 1];
  } else if (rot.axis === 'y') {
    r = [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
    k = [1, 0, 1];
  } else {
    r = [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
    k = [1, 1, 0];
  }
  if (rot.rescale) {
    const sc = Math.abs(rot.angle) === 22.5 ? SCALE_22_5 : SCALE_45;
    k = [k[0] * sc + 1, k[1] * sc + 1, k[2] * sc + 1];
  } else k = [1, 1, 1];
  return [r[0] * k[0] + o[0], r[1] * k[1] + o[1], r[2] * k[2] + o[2]];
}

export interface BakedQuad {
  /** The face's texture reference (#name). */
  readonly texture: string;
  readonly face: FaceDirection;
  /** Four vertices in blocks. */
  readonly pos: readonly Vec3[];
  /** Four UVs, 0..1, v downwards. */
  readonly uv: readonly (readonly [number, number])[];
}

/** A model's baked quads. */
export function bakeQuads(elements: readonly Element[]): BakedQuad[] {
  const quads: BakedQuad[] = [];
  elements.forEach((el) => {
    const P = { W: el.from[0] / 16, D: el.from[1] / 16, N: el.from[2] / 16, E: el.to[0] / 16, U: el.to[1] / 16, S: el.to[2] / 16 };
    (Object.keys(el.faces) as FaceDirection[]).forEach((dir) => {
      const face = el.faces[dir];
      if (!face) return;
      const pos = FACE_VERTS[dir].map(([x, y, z]) => rotatePart([P[x], P[y], P[z]], el.rotation));
      const uv = [0, 1, 2, 3].map((i): [number, number] => {
        // A face rotation that is not a multiple of 90 gives a fractional j: the "else" corners, as in the legacy page.
        const j = (i + face.rotation / 90) % 4;
        const u = j === 0 || j === 1 ? face.uv[0] : face.uv[2];
        const v = j === 0 || j === 3 ? face.uv[1] : face.uv[3];
        return [u / 16, v / 16];
      });
      quads.push({ texture: face.texture, face: dir, pos, uv });
    });
  });
  return quads;
}

/** Bounding box of points transformed by m. */
export function bbox(m: Mat4, points: readonly Vec3[]): { readonly min: Vec3; readonly max: Vec3 } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  points.forEach((p) => {
    const q = apply(m, p);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(at(min, i), at(q, i));
      max[i] = Math.max(at(max, i), at(q, i));
    }
  });
  return { min: [at(min, 0), at(min, 1), at(min, 2)], max: [at(max, 0), at(max, 1), at(max, 2)] };
}

export function quadPoints(quads: readonly { readonly pos: readonly Vec3[] }[]): Vec3[] {
  return quads.flatMap((q) => q.pos);
}
